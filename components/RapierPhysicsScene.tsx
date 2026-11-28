'use client';

import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import {
  BallCollider,
  CuboidCollider,
  CylinderCollider,
  HeightfieldCollider,
  RigidBody,
  useAfterPhysicsStep,
  useBeforePhysicsStep,
  useRapier,
  type CollisionEnterPayload,
  type RapierCollider,
  type RapierRigidBody,
} from '@react-three/rapier';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type {
  CameraMode,
  DriverInputs,
  GameMode,
  GamePhase,
  GameSettings,
  HudTelemetry,
  ModeProgress,
  PlayerNetState,
  RemotePlayerMinimap,
  RunSummary,
  VehicleId,
  VehiclePhysicsState,
} from '@/lib/game/types';
import { VEHICLE_SPECS } from '@/lib/game/vehicles';
import {
  BRIDGE_CONFIG,
  DYNAMIC_PROP_SPAWNS,
  JUMP_RAMPS,
  WORLD_HALF_SIZE,
  getGroundHeight,
  getTerrainHeight,
  getWorldObstacles,
} from '@/lib/game/terrain';
import {
  applyDamageAndImpact,
  createInitialVehicleState,
  findNearestWinchTarget,
  getHeadingFromQuat,
  recoverVehicle,
  stepVehiclePhysics,
  type RecoveryTargetCollider,
  type RemoteVehicleCollider,
} from '@/lib/game/physics';
import {
  RECOVERY_RIG_SPAWN,
  createInitialModeProgress,
  getActiveWaypoint,
  getModeSpawn,
  stepModeProgress,
} from '@/lib/game/modes';
import { createProceduralTextures, type ProceduralTextureSet } from '@/lib/game/textures';
import {
  createVehicleVisualRig,
  syncVehicleRigToState,
  type VehicleVisualRig,
} from '@/lib/game/vehicleMesh';
import { createWorldVisuals, type WorldVisuals } from '@/lib/game/worldMesh';
import { OffroadEffectsSystem } from '@/lib/game/particles';
import { OffroadAudioEngine } from '@/lib/game/audio';
import { TIME_OF_DAY_PRESETS, type EngineCallbacks } from '@/lib/game/engine';
import {
  applyRapierVehicleForces,
  buildTerrainHeightfieldData,
  syncRapierVehiclePostStep,
  type DynamicPropTransform,
  type VehiclePreStepResult,
} from '@/lib/game/rapierWorld';

export interface OffroadSceneHandle {
  setPhase: (next: GamePhase) => void;
  startSession: (mode: GameMode, vehicleId: VehicleId) => void;
  setVehicle: (nextId: VehicleId) => void;
  setGameMode: (mode: GameMode) => void;
  resetModeAndVehicle: (mode: GameMode) => void;
  updateSettings: (partial: Partial<GameSettings>) => void;
  cycleTimeOfDay: () => void;
  cycleCamera: () => void;
  toggleHeadlights: () => void;
  toggleAwd: () => void;
  toggleLowRange: () => void;
  toggleDiffLock: () => void;
  toggleMute: () => void;
  toggleWinch: () => void;
  recoverLocalVehicle: () => void;
  upsertRemotePlayer: (net: PlayerNetState) => void;
  removeRemotePlayer: (playerId: string) => void;
  clearRemotePlayers: () => void;
  applyRemoteCollisionImpulse: (ix: number, iz: number) => void;
}

export interface RapierPhysicsSceneProps {
  initialSettings: GameSettings;
  isSoftwareGl: boolean;
  callbacks: EngineCallbacks;
  onReady?: () => void;
}

interface RemoteVisualEntity {
  id: string;
  username: string;
  vehicleId: VehicleId;
  rig: VehicleVisualRig;
  target: PlayerNetState;
  curPos: THREE.Vector3;
  curQuat: THREE.Quaternion;
  curSteer: number;
  curSpin: number;
  curComps: [number, number, number, number];
}

// Pre-allocated scratch math helpers at module scope (zero GC in render loop)
const _vFwd = new THREE.Vector3();
const _vRight = new THREE.Vector3();
const _vUp = new THREE.Vector3();
const _vCamDesired = new THREE.Vector3();
const _vCamLook = new THREE.Vector3();
const _vQuat = new THREE.Quaternion();
const _vTargetQuat = new THREE.Quaternion();
const _vTargetPos = new THREE.Vector3();

const PARKED_IDLE_INPUTS: DriverInputs = {
  throttle: 0,
  brake: 0,
  steer: 0,
  handbrake: true,
  boost: false,
  winchPull: false,
  shiftUp: false,
  shiftDown: false,
};

function settleInitialState(state: VehiclePhysicsState, vehicleId: VehicleId): void {
  const spec = VEHICLE_SPECS[vehicleId];
  for (let i = 0; i < 24; i++) {
    stepVehiclePhysics(state, spec, PARKED_IDLE_INPUTS, 1 / 60, 'auto');
  }
  state.brakingLights = false;
  state.handbrake = false;
  state.topSpeedRecordKmh = 0;
}

interface TerrainAndWorldCollidersProps {
  propBodiesRef: React.MutableRefObject<Map<string, { kind: 'barrel' | 'crate'; body: RapierRigidBody }>>;
  propColliderHandlesRef: React.MutableRefObject<Set<number>>;
}

const TerrainAndWorldColliders = memo(function TerrainAndWorldColliders({
  propBodiesRef,
  propColliderHandlesRef,
}: TerrainAndWorldCollidersProps) {
  const hfData = useMemo(() => buildTerrainHeightfieldData(140, 140), []);
  const obstacles = useMemo(() => getWorldObstacles(), []);

  const rampSpecs = useMemo(
    () =>
      JUMP_RAMPS.map((r) => {
        const baseH = getGroundHeight(r.x, r.z);
        const slopeAngle = Math.atan2(r.height, r.length);
        const rampLen = Math.hypot(r.length, r.height);
        const hy = -r.headingRad * 0.5;
        const sy = Math.sin(hy);
        const cy = Math.cos(hy);
        const hx = slopeAngle * 0.5;
        const sx = Math.sin(hx);
        const cx = Math.cos(hx);
        return {
          id: r.id,
          args: [r.halfWidth, 0.22, rampLen * 0.5] as [number, number, number],
          position: [r.x, baseH + r.height * 0.45 - 0.16, r.z] as [number, number, number],
          quaternion: new THREE.Quaternion(cy * sx, sy * cx, -sy * sx, cy * cx),
        };
      }),
    []
  );

  const dynamicPropSpecs = useMemo(
    () =>
      DYNAMIC_PROP_SPAWNS.map((p) => {
        const gy = getTerrainHeight(p.x, p.z);
        const halfH = p.kind === 'barrel' ? 0.58 : 0.54;
        return {
          ...p,
          halfH,
          position: [p.x, gy + halfH + 0.06, p.z] as [number, number, number],
        };
      }),
    []
  );

  return (
    <>
      {/* 1. Base Safety Ground Plane Collider */}
      <RigidBody type="fixed" name="ground-plane" colliders={false} friction={0.9} restitution={0.05}>
        <CuboidCollider
          args={[WORLD_HALF_SIZE + 60, 0.5, WORLD_HALF_SIZE + 60]}
          position={[0, -4.5, 0]}
          friction={0.9}
          restitution={0.05}
        />
      </RigidBody>

      {/* 2. 560m x 560m Open-World Terrain Heightfield Collider */}
      <RigidBody type="fixed" name="terrain-heightfield" colliders={false} friction={0.85} restitution={0.05}>
        <HeightfieldCollider
          args={[hfData.nrows, hfData.ncols, hfData.heights, hfData.scale]}
          friction={0.85}
          restitution={0.05}
        />
      </RigidBody>

      {/* 3. Wooden Forest Bridge Deck & Approach Ramp Colliders */}
      <RigidBody type="fixed" name="forest-bridge" colliders={false} friction={0.95}>
        <CuboidCollider
          args={[BRIDGE_CONFIG.halfWidth, 0.16, BRIDGE_CONFIG.halfLength - 1.2]}
          position={[BRIDGE_CONFIG.cx, BRIDGE_CONFIG.deckY - 0.16, BRIDGE_CONFIG.cz]}
          friction={0.95}
        />
        <CuboidCollider
          args={[BRIDGE_CONFIG.halfWidth, 0.15, 2.2]}
          position={[BRIDGE_CONFIG.cx, BRIDGE_CONFIG.deckY - 0.52, BRIDGE_CONFIG.cz - (BRIDGE_CONFIG.halfLength + 0.6)]}
          rotation={[-0.19, 0, 0]}
          friction={0.95}
        />
        <CuboidCollider
          args={[BRIDGE_CONFIG.halfWidth, 0.15, 2.2]}
          position={[BRIDGE_CONFIG.cx, BRIDGE_CONFIG.deckY - 0.52, BRIDGE_CONFIG.cz + (BRIDGE_CONFIG.halfLength + 0.6)]}
          rotation={[0.19, 0, 0]}
          friction={0.95}
        />
      </RigidBody>

      {/* 4. Stunt Jump Ramp Colliders */}
      <RigidBody type="fixed" name="jump-ramps" colliders={false} friction={0.95}>
        {rampSpecs.map((r) => (
          <CuboidCollider
            key={r.id}
            args={r.args}
            position={r.position}
            quaternion={r.quaternion}
            friction={0.95}
          />
        ))}
      </RigidBody>

      {/* 5. Static World Obstacles (Trees, Boulders, Sandstone Mesas) */}
      <RigidBody type="fixed" name="world-obstacles" colliders={false}>
        {obstacles.map((obs) => {
          if (obs.kind === 'tree') {
            return (
              <CylinderCollider
                key={obs.id}
                args={[obs.height * 0.45, Math.max(0.28, obs.radius)]}
                position={[obs.x, obs.y + obs.height * 0.45, obs.z]}
                friction={0.5}
                restitution={0.2}
              />
            );
          }
          if (obs.kind === 'rock') {
            return (
              <BallCollider
                key={obs.id}
                args={[obs.radius * 0.88]}
                position={[obs.x, obs.y + obs.scale * 0.32, obs.z]}
                friction={0.75}
                restitution={0.18}
              />
            );
          }
          return (
            <CylinderCollider
              key={obs.id}
              args={[obs.height * 0.5, obs.radius]}
              position={[obs.x, obs.y + obs.height * 0.5, obs.z]}
              friction={0.8}
              restitution={0.15}
            />
          );
        })}
      </RigidBody>

      {/* 6. Dynamic Knockable Rapier Physics Props (Oil Barrels & Supply Crates) */}
      {dynamicPropSpecs.map((p) => (
        <RigidBody
          key={p.id}
          name={p.id}
          type="dynamic"
          colliders={false}
          position={p.position}
          linearDamping={0.2}
          angularDamping={0.3}
          userData={{ isDynamicProp: true, propId: p.id }}
          ref={(rb) => {
            if (rb) {
              propBodiesRef.current.set(p.id, { kind: p.kind, body: rb });
            } else {
              propBodiesRef.current.delete(p.id);
            }
          }}
        >
          {p.kind === 'barrel' ? (
            <CylinderCollider
              args={[p.halfH, 0.38]}
              density={0.28}
              restitution={0.4}
              friction={0.55}
              ref={(col) => {
                if (col) propColliderHandlesRef.current.add(col.handle);
              }}
            />
          ) : (
            <CuboidCollider
              args={[0.52, p.halfH, 0.52]}
              density={0.26}
              restitution={0.3}
              friction={0.6}
              ref={(col) => {
                if (col) propColliderHandlesRef.current.add(col.handle);
              }}
            />
          )}
        </RigidBody>
      ))}
    </>
  );
});

const SoftwareGlRenderPacer = memo(function SoftwareGlRenderPacer() {
  const timerRef = useRef<number | null>(null);
  const pendingRef = useRef(false);
  const disposedRef = useRef(false);

  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      pendingRef.current = false;
    };
  }, []);

  // Priority 1 executes AFTER priority 0 (Physics + scene updates), renders the frame,
  // then places WebGL fenceSync AFTER gl.render() so software WebGL finishes drawing cleanly.
  useFrame((state) => {
    state.gl.render(state.scene, state.camera);
    if (pendingRef.current || disposedRef.current) return;
    pendingRef.current = true;
    const context = state.gl.getContext() as WebGL2RenderingContext;
    const sync = context.fenceSync ? context.fenceSync(context.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
    context.flush();
    const poll = () => {
      if (disposedRef.current) {
        if (sync) context.deleteSync(sync);
        pendingRef.current = false;
        return;
      }
      const status = sync && context.getSyncParameter(sync, context.SYNC_STATUS);
      if (status === context.UNSIGNALED) {
        timerRef.current = window.setTimeout(poll, 5);
      } else {
        if (sync) context.deleteSync(sync);
        timerRef.current = window.setTimeout(() => {
          pendingRef.current = false;
          if (!disposedRef.current) state.invalidate();
        }, 80);
      }
    };
    timerRef.current = window.setTimeout(poll, 5);
  }, 1);

  return null;
});

const RapierPhysicsScene = forwardRef<OffroadSceneHandle, RapierPhysicsSceneProps>(
  function RapierPhysicsScene({ initialSettings, isSoftwareGl, callbacks, onReady }, ref) {
    const { scene, gl, invalidate } = useThree();
    const getThree = useThree((s) => s.get);
    const { rapier } = useRapier();

    const callbacksRef = useRef(callbacks);
    useEffect(() => {
      callbacksRef.current = callbacks;
    }, [callbacks]);

    const onReadyRef = useRef(onReady);
    useEffect(() => {
      onReadyRef.current = onReady;
    }, [onReady]);

    // Refs for @react-three/rapier player rigid body, collider, and dynamic prop rigid bodies
    const vehicleBodyRef = useRef<RapierRigidBody | null>(null);
    const vehicleColliderRef = useRef<RapierCollider | null>(null);
    const propBodiesRef = useRef(new Map<string, { kind: 'barrel' | 'crate'; body: RapierRigidBody }>());
    const propColliderHandlesRef = useRef(new Set<number>());

    // Core simulation & visual refs (mutated inside physics/render loops with zero 60Hz React renders)
    const phaseRef = useRef<GamePhase>('title');
    const vehicleIdRef = useRef<VehicleId>('pickup');
    const modeRef = useRef<GameMode>('free_roam');
    const settingsRef = useRef<GameSettings>({ ...initialSettings });
    const cameraModeRef = useRef<CameraMode>('chase');

    const initialSpawnState = useMemo(() => {
      const spawn = getModeSpawn('free_roam');
      const st = createInitialVehicleState(VEHICLE_SPECS.pickup, spawn.x, spawn.z, spawn.headingRad);
      settleInitialState(st, 'pickup');
      return st;
    }, []);
    const vehicleStateRef = useRef<VehiclePhysicsState>(initialSpawnState);

    // Active vehicle React state (only updates when player swaps vehicle so RigidBody collider remounts cleanly)
    const [activeVehicleId, setActiveVehicleId] = useState<VehicleId>('pickup');
    const [bodyMountKey, setBodyMountKey] = useState(0);
    const [mountPose, setMountPose] = useState<{ pos: [number, number, number]; quat: THREE.Quaternion }>(() => ({
      pos: [initialSpawnState.x, initialSpawnState.y, initialSpawnState.z],
      quat: new THREE.Quaternion(
        initialSpawnState.qx,
        initialSpawnState.qy,
        initialSpawnState.qz,
        initialSpawnState.qw
      ),
    }));

    // Visual subsystem refs
    const texturesRef = useRef<ProceduralTextureSet | null>(null);
    const worldVisualsRef = useRef<WorldVisuals | null>(null);
    const playerRigRef = useRef<VehicleVisualRig | null>(null);
    const recoveryRigMeshRef = useRef<VehicleVisualRig | null>(null);
    const effectsRef = useRef<OffroadEffectsSystem | null>(null);
    const audioRef = useRef<OffroadAudioEngine | null>(null);
    const remoteEntitiesRef = useRef(new Map<string, RemoteVisualEntity>());

    const recoveryRigStateRef = useRef<RecoveryTargetCollider>({
      x: RECOVERY_RIG_SPAWN.x,
      y: getTerrainHeight(RECOVERY_RIG_SPAWN.x, RECOVERY_RIG_SPAWN.z) + 0.52,
      z: RECOVERY_RIG_SPAWN.z,
      vx: 0,
      vz: 0,
    });
    const modeProgressRef = useRef<ModeProgress>(createInitialModeProgress('free_roam', null));
    const bestTimesRef = useRef<Partial<Record<GameMode, number>>>({});

    // Input & camera refs
    const keysHeldRef = useRef(new Set<string>());
    const shiftUpQueuedRef = useRef(false);
    const shiftDownQueuedRef = useRef(false);
    const freeLookYawRef = useRef(0);
    const freeLookPitchRef = useRef(0.24);
    const draggingLookRef = useRef(false);
    const lastPointerRef = useRef({ x: 0, y: 0 });

    const camPosRef = useRef(new THREE.Vector3(6, 5, 16));
    const camLookRef = useRef(new THREE.Vector3(0, 2.2, 6));
    const camTraumaRef = useRef(0);
    const hitstopTimerRef = useRef(0);
    const elapsedSecRef = useRef(0);
    const hudEmitAccumRef = useRef(0);
    const netEmitAccumRef = useRef(0);
    const lastPreStepRef = useRef<VehiclePreStepResult | null>(null);
    const stepInputsRef = useRef<DriverInputs>(PARKED_IDLE_INPUTS);
    const preStepVelRef = useRef({ vx: 0, vz: 0 });
    const disposedRef = useRef(false);

    // Sync Rapier RigidBody directly from VehiclePhysicsState (used on recover/reset/spawn)
    const syncRapierBodyFromState = useCallback((state: VehiclePhysicsState) => {
      const body = vehicleBodyRef.current;
      if (!body) return;
      body.setTranslation({ x: state.x, y: state.y, z: state.z }, true);
      body.setRotation({ x: state.qx, y: state.qy, z: state.qz, w: state.qw }, true);
      body.setLinvel({ x: state.vx, y: state.vy, z: state.vz }, true);
      body.setAngvel({ x: state.wx, y: state.wy, z: state.wz }, true);
      body.resetForces(true);
      body.resetTorques(true);
    }, []);

    const updateRecoveryRigVisual = useCallback(() => {
      const rigMesh = recoveryRigMeshRef.current;
      if (!rigMesh) return;
      const r = recoveryRigStateRef.current;
      rigMesh.root.position.set(r.x, r.y, r.z);
      rigMesh.bodyGroup.rotation.set(0.08, 0.72, -0.14);
      rigMesh.contactShadow.position.set(0, -0.5, 0);
    }, []);

    const updateCheckpointVisual = useCallback(() => {
      const worldVis = worldVisualsRef.current;
      if (!worldVis) return;
      const wp = getActiveWaypoint(
        modeProgressRef.current,
        modeRef.current === 'recovery' ? recoveryRigStateRef.current : undefined
      );
      if (!wp || modeRef.current === 'free_roam') {
        worldVis.checkpointBeacon.visible = false;
        return;
      }
      const gy = getTerrainHeight(wp.x, wp.z);
      worldVis.checkpointBeacon.position.set(wp.x, gy, wp.z);
      worldVis.checkpointBeacon.visible = true;
    }, []);

    const snapCameraToCurrentMode = useCallback(() => {
      const { camera: activeCam } = getThree();
      const s = vehicleStateRef.current;
      _vQuat.set(s.qx, s.qy, s.qz, s.qw);
      _vFwd.set(0, 0, -1).applyQuaternion(_vQuat);

      if (phaseRef.current === 'title') {
        camPosRef.current.set(s.x - 4.2, s.y + 2.35, s.z + 6.8);
        camLookRef.current.set(s.x - 1.4, s.y + 0.9, s.z - 2.0);
      } else {
        camPosRef.current.set(s.x - _vFwd.x * 7.8, s.y + 3.2, s.z - _vFwd.z * 7.8);
        camLookRef.current.set(s.x + _vFwd.x * 4.5, s.y + 1.1, s.z + _vFwd.z * 4.5);
      }
      activeCam.position.copy(camPosRef.current);
      activeCam.lookAt(camLookRef.current);
    }, [getThree]);

    const emitHudTelemetry = useCallback(() => {
      const s = vehicleStateRef.current;
      const spec = VEHICLE_SPECS[vehicleIdRef.current];
      const heading = getHeadingFromQuat(s.qx, s.qy, s.qz, s.qw);
      const winchCand = findNearestWinchTarget(
        s,
        modeRef.current === 'recovery' ? recoveryRigStateRef.current : null,
        28
      );
      const wp = getActiveWaypoint(
        modeProgressRef.current,
        modeRef.current === 'recovery' ? recoveryRigStateRef.current : undefined
      );

      const remotes: RemotePlayerMinimap[] = [];
      for (const ent of remoteEntitiesRef.current.values()) {
        remotes.push({
          id: ent.id,
          username: ent.username,
          vehicleId: ent.vehicleId,
          x: ent.curPos.x,
          z: ent.curPos.z,
          headingRad: getHeadingFromQuat(
            ent.curQuat.x,
            ent.curQuat.y,
            ent.curQuat.z,
            ent.curQuat.w
          ),
        });
      }

      callbacksRef.current.onTelemetry({
        speedKmh: Math.round(s.speedKmh),
        topSpeedRecordKmh: Math.round(s.topSpeedRecordKmh),
        vehicleTopSpeedKmh: spec.topSpeedKmh,
        rpm: Math.round(s.rpm),
        maxRpm: spec.maxRpm,
        gear: s.gear,
        awd: s.awd,
        lowRange: s.lowRange,
        diffLock: s.diffLock,
        headlights: s.headlights,
        handbrake: s.handbrake,
        boostActive: s.boostActive,
        boostChargePct: Math.round(s.boostChargePct),
        wheelCompressions: [
          s.wheels[0].compression,
          s.wheels[1].compression,
          s.wheels[2].compression,
          s.wheels[3].compression,
        ],
        winchActive: s.winchActive,
        winchAvailable: Boolean(winchCand),
        winchLabel: winchCand ? winchCand.label : '',
        fuelPct: Math.round(s.fuelPct),
        conditionPct: Math.round(s.conditionPct),
        biome: s.biome,
        surface: s.dominantSurface,
        cameraMode: cameraModeRef.current,
        timeOfDay: settingsRef.current.timeOfDay,
        rapierReady: true,
        isFlipped: s.isFlipped,
        x: s.x,
        y: s.y,
        z: s.z,
        headingRad: heading,
        modeProgress: { ...modeProgressRef.current },
        nextWaypoint: wp ? { x: wp.x, z: wp.z, label: wp.label } : null,
        remotePlayers: remotes,
      });
    }, []);

    const applyQualityToRenderer = useCallback(() => {
      const { gl: renderer } = getThree();
      const q = settingsRef.current.quality;
      if (isSoftwareGl) {
        renderer.setPixelRatio(1);
        renderer.shadowMap.enabled = false;
      } else {
        const pr =
          q === 'ultra'
            ? Math.min(window.devicePixelRatio, 2)
            : q === 'high'
              ? 1.5
              : q === 'medium'
                ? 1.2
                : 1;
        renderer.setPixelRatio(pr);
        renderer.shadowMap.enabled = q !== 'low';
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      }
    }, [getThree, isSoftwareGl]);

    // One-time Three.js visual scene setup (RoomEnvironment, world chunks, vehicles, particles, audio)
    useEffect(() => {
      disposedRef.current = false;
      document.body.dataset.physics = 'react-three-rapier';

      const { gl: renderer, scene: activeScene, camera: activeCamera } = getThree();
      const remoteEntities = remoteEntitiesRef.current;

      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 0.96;
      applyQualityToRenderer();

      const pmrem = new THREE.PMREMGenerator(renderer);
      const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
      activeScene.environment = envRT.texture;
      activeScene.environmentIntensity = 0.45;
      pmrem.dispose();

      const maxAniso = renderer.capabilities.getMaxAnisotropy();
      const textures = createProceduralTextures(maxAniso);
      const worldVis = createWorldVisuals(activeScene, textures, isSoftwareGl);
      const effects = new OffroadEffectsSystem(activeScene, textures);
      const audio = new OffroadAudioEngine();
      audio.setMuted(settingsRef.current.muted);

      const playerRig = createVehicleVisualRig(vehicleIdRef.current, textures, {
        isPlayer: true,
        isSoftwareGl,
      });
      activeScene.add(playerRig.root);
      activeScene.add(playerRig.winchLine);
      syncVehicleRigToState(
        playerRig,
        vehicleStateRef.current,
        getTerrainHeight(vehicleStateRef.current.x, vehicleStateRef.current.z)
      );

      const recoveryMesh = createVehicleVisualRig('suv', textures, {
        isPlayer: false,
        isSoftwareGl,
        paintOverride: 0xc29336,
        nameplate: 'STRANDED 4×4',
      });
      recoveryMesh.root.visible = false;
      activeScene.add(recoveryMesh.root);

      texturesRef.current = textures;
      worldVisualsRef.current = worldVis;
      playerRigRef.current = playerRig;
      recoveryRigMeshRef.current = recoveryMesh;
      effectsRef.current = effects;
      audioRef.current = audio;

      snapCameraToCurrentMode();
      if (!isSoftwareGl) {
        renderer.compile(activeScene, activeCamera);
      }

      emitHudTelemetry();
      onReadyRef.current?.();
      if (isSoftwareGl) {
        invalidate();
      }

      return () => {
        disposedRef.current = true;

        for (const ent of remoteEntities.values()) {
          activeScene.remove(ent.rig.root);
          activeScene.remove(ent.rig.winchLine);
          ent.rig.dispose();
        }
        remoteEntities.clear();

        if (playerRigRef.current) {
          activeScene.remove(playerRigRef.current.root);
          activeScene.remove(playerRigRef.current.winchLine);
          playerRigRef.current.dispose();
          playerRigRef.current = null;
        }
        if (recoveryRigMeshRef.current) {
          activeScene.remove(recoveryRigMeshRef.current.root);
          recoveryRigMeshRef.current.dispose();
          recoveryRigMeshRef.current = null;
        }
        worldVisualsRef.current?.dispose();
        worldVisualsRef.current = null;
        effectsRef.current?.dispose(activeScene);
        effectsRef.current = null;
        audioRef.current?.dispose();
        audioRef.current = null;
        envRT.dispose();
        activeScene.environment = null;
      };
    }, [applyQualityToRenderer, emitHudTelemetry, getThree, invalidate, isSoftwareGl, snapCameraToCurrentMode]);

    // Imperative controller actions
    const setPhaseAction = useCallback(
      (next: GamePhase) => {
        phaseRef.current = next;
        document.body.dataset.state = next;
        keysHeldRef.current.clear();
        draggingLookRef.current = false;

        if (next === 'playing') {
          audioRef.current?.unlock();
          audioRef.current?.setPaused(false);
        } else {
          audioRef.current?.setPaused(true);
        }
        callbacksRef.current.onPhaseChange(next);
        emitHudTelemetry();
        if (isSoftwareGl) invalidate();
      },
      [emitHudTelemetry, invalidate, isSoftwareGl]
    );

    const setVehicleAction = useCallback(
      (nextId: VehicleId) => {
        if (nextId === vehicleIdRef.current) return;
        vehicleIdRef.current = nextId;

        const prev = vehicleStateRef.current;
        const prevHeading = getHeadingFromQuat(prev.qx, prev.qy, prev.qz, prev.qw);
        const nextState = createInitialVehicleState(VEHICLE_SPECS[nextId], prev.x, prev.z, prevHeading);
        settleInitialState(nextState, nextId);
        vehicleStateRef.current = nextState;

        const textures = texturesRef.current;
        if (textures) {
          if (playerRigRef.current) {
            scene.remove(playerRigRef.current.root);
            scene.remove(playerRigRef.current.winchLine);
            playerRigRef.current.dispose();
          }
          const nextRig = createVehicleVisualRig(nextId, textures, {
            isPlayer: true,
            isSoftwareGl,
          });
          scene.add(nextRig.root);
          scene.add(nextRig.winchLine);
          syncVehicleRigToState(nextRig, nextState, getTerrainHeight(nextState.x, nextState.z));
          playerRigRef.current = nextRig;
        }

        setActiveVehicleId(nextId);
        setMountPose({
          pos: [nextState.x, nextState.y, nextState.z],
          quat: new THREE.Quaternion(nextState.qx, nextState.qy, nextState.qz, nextState.qw),
        });
        setBodyMountKey((k) => k + 1);
        emitHudTelemetry();
        if (isSoftwareGl) invalidate();
      },
      [emitHudTelemetry, invalidate, isSoftwareGl, scene]
    );

    const resetModeAndVehicleAction = useCallback(
      (mode: GameMode) => {
        modeRef.current = mode;
        const spawn = getModeSpawn(mode);
        const nextState = createInitialVehicleState(
          VEHICLE_SPECS[vehicleIdRef.current],
          spawn.x,
          spawn.z,
          spawn.headingRad
        );
        settleInitialState(nextState, vehicleIdRef.current);
        vehicleStateRef.current = nextState;
        syncRapierBodyFromState(nextState);

        modeProgressRef.current = createInitialModeProgress(mode, bestTimesRef.current[mode] ?? null);

        recoveryRigStateRef.current = {
          x: RECOVERY_RIG_SPAWN.x,
          y: getTerrainHeight(RECOVERY_RIG_SPAWN.x, RECOVERY_RIG_SPAWN.z) + 0.52,
          z: RECOVERY_RIG_SPAWN.z,
          vx: 0,
          vz: 0,
        };
        if (recoveryRigMeshRef.current) {
          recoveryRigMeshRef.current.root.visible = mode === 'recovery';
        }
        if (worldVisualsRef.current) {
          worldVisualsRef.current.extractionPad.visible = mode === 'recovery';
        }
        updateRecoveryRigVisual();

        if (playerRigRef.current) {
          syncVehicleRigToState(
            playerRigRef.current,
            nextState,
            getTerrainHeight(nextState.x, nextState.z)
          );
        }
        updateCheckpointVisual();
        if (isSoftwareGl) invalidate();
      },
      [invalidate, isSoftwareGl, syncRapierBodyFromState, updateCheckpointVisual, updateRecoveryRigVisual]
    );

    const startSessionAction = useCallback(
      (mode: GameMode, vehicleId: VehicleId) => {
        modeRef.current = mode;
        if (vehicleId !== vehicleIdRef.current) {
          setVehicleAction(vehicleId);
        }
        resetModeAndVehicleAction(mode);
        setPhaseAction('playing');
        snapCameraToCurrentMode();
      },
      [resetModeAndVehicleAction, setPhaseAction, setVehicleAction, snapCameraToCurrentMode]
    );

    const cycleTimeOfDayAction = useCallback(() => {
      const cur = settingsRef.current.timeOfDay;
      let nextPreset = TIME_OF_DAY_PRESETS[0];
      for (let i = 0; i < TIME_OF_DAY_PRESETS.length; i++) {
        if (TIME_OF_DAY_PRESETS[i].hour > cur + 0.6) {
          nextPreset = TIME_OF_DAY_PRESETS[i];
          break;
        }
      }
      settingsRef.current.timeOfDay = nextPreset.hour;
      if (nextPreset.hour >= 19 || nextPreset.hour < 6.5) {
        vehicleStateRef.current.headlights = true;
      }
      callbacksRef.current.onTimeOfDayChange?.(nextPreset.hour);
      emitHudTelemetry();
      if (isSoftwareGl) invalidate();
    }, [emitHudTelemetry, invalidate, isSoftwareGl]);

    const cycleCameraAction = useCallback(() => {
      const order: CameraMode[] = ['chase', 'hood', 'interior', 'freelook'];
      const nextIdx = (order.indexOf(cameraModeRef.current) + 1) % order.length;
      cameraModeRef.current = order[nextIdx];
      freeLookYawRef.current = 0;
      freeLookPitchRef.current = 0.24;
      emitHudTelemetry();
      if (isSoftwareGl) invalidate();
    }, [emitHudTelemetry, invalidate, isSoftwareGl]);

    const toggleHeadlightsAction = useCallback(() => {
      vehicleStateRef.current.headlights = !vehicleStateRef.current.headlights;
      emitHudTelemetry();
    }, [emitHudTelemetry]);

    const toggleAwdAction = useCallback(() => {
      vehicleStateRef.current.awd = !vehicleStateRef.current.awd;
      emitHudTelemetry();
    }, [emitHudTelemetry]);

    const toggleLowRangeAction = useCallback(() => {
      vehicleStateRef.current.lowRange = !vehicleStateRef.current.lowRange;
      emitHudTelemetry();
    }, [emitHudTelemetry]);

    const toggleDiffLockAction = useCallback(() => {
      vehicleStateRef.current.diffLock = !vehicleStateRef.current.diffLock;
      emitHudTelemetry();
    }, [emitHudTelemetry]);

    const toggleMuteAction = useCallback(() => {
      settingsRef.current.muted = !settingsRef.current.muted;
      audioRef.current?.setMuted(settingsRef.current.muted);
      emitHudTelemetry();
    }, [emitHudTelemetry]);

    const toggleWinchAction = useCallback(() => {
      const s = vehicleStateRef.current;
      if (s.winchActive) {
        s.winchActive = false;
        s.winchTargetType = 'none';
        emitHudTelemetry();
        return;
      }
      const target = findNearestWinchTarget(
        s,
        modeRef.current === 'recovery' ? recoveryRigStateRef.current : null,
        28
      );
      if (target) {
        s.winchActive = true;
        s.winchTargetX = target.x;
        s.winchTargetY = target.y;
        s.winchTargetZ = target.z;
        s.winchTargetType = target.type;
        s.winchLength = target.dist;
        audioRef.current?.playGearShift();
        emitHudTelemetry();
      }
    }, [emitHudTelemetry]);

    const recoverLocalVehicleAction = useCallback(() => {
      const s = vehicleStateRef.current;
      recoverVehicle(s, VEHICLE_SPECS[vehicleIdRef.current]);
      syncRapierBodyFromState(s);
      if (modeRef.current === 'trail_challenge' || modeRef.current === 'hill_climb') {
        modeProgressRef.current.penalties += 1;
      }
      if (s.fuelPct < 15) s.fuelPct = 35;
      emitHudTelemetry();
    }, [emitHudTelemetry, syncRapierBodyFromState]);

    const removeRemotePlayerAction = useCallback(
      (playerId: string) => {
        const ent = remoteEntitiesRef.current.get(playerId);
        if (!ent) return;
        scene.remove(ent.rig.root);
        scene.remove(ent.rig.winchLine);
        ent.rig.dispose();
        remoteEntitiesRef.current.delete(playerId);
      },
      [scene]
    );

    useImperativeHandle(
      ref,
      () => ({
        setPhase: setPhaseAction,
        startSession: startSessionAction,
        setVehicle: setVehicleAction,
        setGameMode: (mode) => {
          resetModeAndVehicleAction(mode);
          emitHudTelemetry();
        },
        resetModeAndVehicle: resetModeAndVehicleAction,
        updateSettings: (partial) => {
          settingsRef.current = { ...settingsRef.current, ...partial };
          applyQualityToRenderer();
          const { camera: activeCam } = getThree();
          if (activeCam instanceof THREE.PerspectiveCamera) {
            activeCam.fov = settingsRef.current.fov;
            activeCam.updateProjectionMatrix();
          }
          audioRef.current?.setMuted(settingsRef.current.muted);
          emitHudTelemetry();
          if (isSoftwareGl) invalidate();
        },
        cycleTimeOfDay: cycleTimeOfDayAction,
        cycleCamera: cycleCameraAction,
        toggleHeadlights: toggleHeadlightsAction,
        toggleAwd: toggleAwdAction,
        toggleLowRange: toggleLowRangeAction,
        toggleDiffLock: toggleDiffLockAction,
        toggleMute: toggleMuteAction,
        toggleWinch: toggleWinchAction,
        recoverLocalVehicle: recoverLocalVehicleAction,
        upsertRemotePlayer: (net) => {
          const textures = texturesRef.current;
          if (!textures) return;
          let entity = remoteEntitiesRef.current.get(net.id);
          if (entity && entity.vehicleId !== net.vehicleId) {
            removeRemotePlayerAction(net.id);
            entity = undefined;
          }
          if (!entity) {
            const rig = createVehicleVisualRig(net.vehicleId, textures, {
              isPlayer: false,
              isSoftwareGl,
              nameplate: net.username,
            });
            scene.add(rig.root);
            scene.add(rig.winchLine);
            entity = {
              id: net.id,
              username: net.username,
              vehicleId: net.vehicleId,
              rig,
              target: net,
              curPos: new THREE.Vector3(net.x, net.y, net.z),
              curQuat: new THREE.Quaternion(net.qx, net.qy, net.qz, net.qw),
              curSteer: net.steerAngle,
              curSpin: net.wheelSpin,
              curComps: [...net.wheelCompressions],
            };
            remoteEntitiesRef.current.set(net.id, entity);
          } else {
            entity.target = net;
            entity.username = net.username;
          }
        },
        removeRemotePlayer: removeRemotePlayerAction,
        clearRemotePlayers: () => {
          for (const id of Array.from(remoteEntitiesRef.current.keys())) {
            removeRemotePlayerAction(id);
          }
        },
        applyRemoteCollisionImpulse: (ix, iz) => {
          const body = vehicleBodyRef.current;
          if (body) {
            const m = body.mass();
            body.applyImpulse({ x: ix * m, y: 0, z: iz * m }, true);
          } else {
            vehicleStateRef.current.vx += ix;
            vehicleStateRef.current.vz += iz;
          }
          camTraumaRef.current = Math.min(1, camTraumaRef.current + 0.55);
          audioRef.current?.playImpact(Math.hypot(ix, iz));
        },
      }),
      [
        applyQualityToRenderer,
        cycleCameraAction,
        cycleTimeOfDayAction,
        emitHudTelemetry,
        getThree,
        invalidate,
        isSoftwareGl,
        recoverLocalVehicleAction,
        removeRemotePlayerAction,
        resetModeAndVehicleAction,
        scene,
        setPhaseAction,
        setVehicleAction,
        startSessionAction,
        toggleAwdAction,
        toggleDiffLockAction,
        toggleHeadlightsAction,
        toggleLowRangeAction,
        toggleMuteAction,
        toggleWinchAction,
      ]
    );

    // Keyboard & free-look pointer bindings
    useEffect(() => {
      const isTyping = (target: EventTarget | null) => {
        if (!(target instanceof HTMLElement)) return false;
        const tag = target.tagName;
        return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
      };

      const onKeyDown = (e: KeyboardEvent) => {
        if (isTyping(e.target)) return;
        const code = e.code;

        if (phaseRef.current === 'playing') {
          if (
            code === 'Space' ||
            code === 'ArrowUp' ||
            code === 'ArrowDown' ||
            code === 'ArrowLeft' ||
            code === 'ArrowRight'
          ) {
            e.preventDefault();
          }
          audioRef.current?.unlock();
        }

        const wasHeld = keysHeldRef.current.has(code);
        keysHeldRef.current.add(code);
        if (wasHeld) return;

        if (code === 'Escape' || code === 'KeyP') {
          if (phaseRef.current === 'playing') setPhaseAction('paused');
          else if (phaseRef.current === 'paused') setPhaseAction('playing');
          return;
        }

        if (phaseRef.current !== 'playing') return;

        if (code === 'KeyC') cycleCameraAction();
        else if (code === 'KeyL') toggleHeadlightsAction();
        else if (code === 'KeyF') toggleAwdAction();
        else if (code === 'KeyG') toggleLowRangeAction();
        else if (code === 'KeyV') toggleDiffLockAction();
        else if (code === 'KeyT') toggleWinchAction();
        else if (code === 'KeyR') recoverLocalVehicleAction();
        else if (code === 'KeyM') toggleMuteAction();
        else if (code === 'KeyN') cycleTimeOfDayAction();
        else if (code === 'KeyE') shiftUpQueuedRef.current = true;
        else if (code === 'KeyQ') shiftDownQueuedRef.current = true;
      };

      const onKeyUp = (e: KeyboardEvent) => {
        keysHeldRef.current.delete(e.code);
      };

      const onBlur = () => {
        keysHeldRef.current.clear();
        draggingLookRef.current = false;
      };

      const onVisibilityChange = () => {
        if (document.hidden) {
          keysHeldRef.current.clear();
          draggingLookRef.current = false;
        }
      };

      const dom = gl.domElement;
      const onPointerDown = (e: PointerEvent) => {
        if (phaseRef.current === 'playing') {
          audioRef.current?.unlock();
          if (cameraModeRef.current === 'freelook') {
            draggingLookRef.current = true;
            lastPointerRef.current = { x: e.clientX, y: e.clientY };
          }
        }
      };

      const onPointerMove = (e: PointerEvent) => {
        if (!draggingLookRef.current) return;
        const dx = e.clientX - lastPointerRef.current.x;
        const dy = e.clientY - lastPointerRef.current.y;
        lastPointerRef.current = { x: e.clientX, y: e.clientY };
        freeLookYawRef.current -= dx * 0.006;
        freeLookPitchRef.current = THREE.MathUtils.clamp(freeLookPitchRef.current + dy * 0.005, 0.05, 1.15);
      };

      const onPointerUp = () => {
        draggingLookRef.current = false;
      };

      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', onBlur);
      document.addEventListener('visibilitychange', onVisibilityChange);
      dom.addEventListener('pointerdown', onPointerDown);
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);

      return () => {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
        window.removeEventListener('blur', onBlur);
        document.removeEventListener('visibilitychange', onVisibilityChange);
        dom.removeEventListener('pointerdown', onPointerDown);
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
      };
    }, [
      cycleCameraAction,
      cycleTimeOfDayAction,
      gl.domElement,
      recoverLocalVehicleAction,
      setPhaseAction,
      toggleAwdAction,
      toggleDiffLockAction,
      toggleHeadlightsAction,
      toggleLowRangeAction,
      toggleMuteAction,
      toggleWinchAction,
    ]);

    const sampleInputs = useCallback((): DriverInputs => {
      const held = keysHeldRef.current;
      let throttle = held.has('KeyW') || held.has('ArrowUp') ? 1 : 0;
      let brake = held.has('KeyS') || held.has('ArrowDown') ? 1 : 0;
      let steer = 0;
      if (held.has('KeyA') || held.has('ArrowLeft')) steer -= 1;
      if (held.has('KeyD') || held.has('ArrowRight')) steer += 1;
      let handbrake = held.has('Space');
      const shiftHeld = held.has('ShiftLeft') || held.has('ShiftRight');
      const winchPull = held.has('KeyY') || (shiftHeld && vehicleStateRef.current.winchActive);
      let boost = held.has('KeyB') || (shiftHeld && !vehicleStateRef.current.winchActive);

      const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
      const pad = pads?.[0];
      if (pad) {
        const axisX = Math.abs(pad.axes[0] || 0) > 0.12 ? pad.axes[0] : 0;
        if (axisX !== 0) steer = Math.max(-1, Math.min(1, axisX));
        const rt = pad.buttons[7]?.value || 0;
        const lt = pad.buttons[6]?.value || 0;
        if (rt > 0.08) throttle = Math.max(throttle, rt);
        if (lt > 0.08) brake = Math.max(brake, lt);
        if (pad.buttons[0]?.pressed || pad.buttons[1]?.pressed) handbrake = true;
        if (pad.buttons[2]?.pressed || pad.buttons[5]?.pressed) boost = true;
      }

      const shiftUp = shiftUpQueuedRef.current;
      const shiftDown = shiftDownQueuedRef.current;
      shiftUpQueuedRef.current = false;
      shiftDownQueuedRef.current = false;

      return { throttle, brake, steer, handbrake, boost, winchPull, shiftUp, shiftDown };
    }, []);

    // Native @react-three/rapier collision handler for vehicle chassis vs terrain obstacles & dynamic props
    const handleVehicleCollision = useCallback((payload: CollisionEnterPayload) => {
      if (phaseRef.current !== 'playing') return;
      const s = vehicleStateRef.current;
      const isProp = Boolean(payload.other.rigidBodyObject?.userData?.isDynamicProp);
      const relSpeed = Math.hypot(s.vx, s.vy, s.vz);
      if (isProp) {
        s.lastImpactMagnitude = Math.max(s.lastImpactMagnitude, Math.min(3.2, relSpeed * 0.32));
      } else if (relSpeed > 4.2) {
        applyDamageAndImpact(s, relSpeed * 0.55);
      }
    }, []);

    // @react-three/rapier Pre-Physics Step: 4-wheel raycast suspension, tire grip, aero, boost & winch forces
    useBeforePhysicsStep((rapierWorld) => {
      const body = vehicleBodyRef.current;
      if (!body) return;
      const curPhase = phaseRef.current;
      if (curPhase !== 'playing' && curPhase !== 'title') return;
      if (curPhase === 'playing' && hitstopTimerRef.current > 0) return;

      const s = vehicleStateRef.current;
      const spec = VEHICLE_SPECS[vehicleIdRef.current];
      const stepDt = Math.min(Math.max(rapierWorld.timestep || 1 / 60, 0.004), 1 / 30);

      const inputs = curPhase === 'playing' ? sampleInputs() : PARKED_IDLE_INPUTS;
      stepInputsRef.current = inputs;
      preStepVelRef.current = { vx: s.vx, vz: s.vz };

      if (curPhase === 'playing' && settingsRef.current.transmission === 'manual') {
        if (inputs.shiftUp && s.gear < spec.gearRatios.length) s.gear += 1;
        if (inputs.shiftDown && s.gear > -1) s.gear -= 1;
      }

      lastPreStepRef.current = applyRapierVehicleForces(
        rapierWorld,
        rapier,
        body,
        vehicleColliderRef.current,
        propColliderHandlesRef.current,
        s,
        spec,
        inputs,
        stepDt,
        settingsRef.current.transmission,
        curPhase === 'playing' && modeRef.current === 'recovery' ? recoveryRigStateRef.current : null
      );
    });

    // @react-three/rapier Post-Physics Step: read Rapier body back, top-speed cap, remote collisions & rollover check
    useAfterPhysicsStep((rapierWorld) => {
      const body = vehicleBodyRef.current;
      const preStep = lastPreStepRef.current;
      if (!body || !preStep) return;
      const curPhase = phaseRef.current;
      if (curPhase !== 'playing' && curPhase !== 'title') return;

      const s = vehicleStateRef.current;
      const spec = VEHICLE_SPECS[vehicleIdRef.current];
      const stepDt = Math.min(Math.max(rapierWorld.timestep || 1 / 60, 0.004), 1 / 30);

      const remoteColliders: RemoteVehicleCollider[] = [];
      for (const ent of remoteEntitiesRef.current.values()) {
        remoteColliders.push({
          id: ent.id,
          x: ent.curPos.x,
          y: ent.curPos.y,
          z: ent.curPos.z,
          radius: 1.55,
        });
      }

      syncRapierVehiclePostStep(body, s, spec, preStep, stepDt, remoteColliders);

      if (curPhase === 'title') {
        s.brakingLights = false;
        s.handbrake = false;
        s.topSpeedRecordKmh = 0;
        return;
      }

      // Relay collision impulse to remote peer if we bumped one
      for (const rc of remoteColliders) {
        const dist = Math.hypot(s.x - rc.x, s.z - rc.z);
        if (dist < 3.1 && s.lastImpactMagnitude > 2.2) {
          const dx = rc.x - s.x;
          const dz = rc.z - s.z;
          const l = Math.hypot(dx, dz) || 1;
          const push = Math.min(8, Math.hypot(preStepVelRef.current.vx, preStepVelRef.current.vz) * 0.65);
          callbacksRef.current.onEmitCollision(rc.id, (dx / l) * push, (dz / l) * push);
        }
      }
    });

    // Per-frame visual sync, camera, environment, particles, audio & HUD/Net emission
    useFrame((frameState, rawDelta) => {
      if (disposedRef.current) return;
      const activeCam = frameState.camera;

      const dt = Math.min(Math.max(rawDelta, 0.001), 0.05);
      elapsedSecRef.current += dt;

      const curPhase = phaseRef.current;
      const s = vehicleStateRef.current;

      if (settingsRef.current.dayNightCycle && curPhase === 'playing') {
        settingsRef.current.timeOfDay = (settingsRef.current.timeOfDay + dt * 0.032) % 24;
      }

      if (curPhase === 'playing') {
        if (hitstopTimerRef.current > 0) {
          hitstopTimerRef.current = Math.max(0, hitstopTimerRef.current - dt);
        } else {
          if (s.lastImpactMagnitude > 5.5) {
            camTraumaRef.current = Math.min(1, camTraumaRef.current + 0.65);
            hitstopTimerRef.current = 0.04;
          } else if (s.lastImpactMagnitude > 2.4) {
            camTraumaRef.current = Math.min(0.65, camTraumaRef.current + 0.3);
          }
          s.lastImpactMagnitude = 0;

          if (modeRef.current === 'recovery') {
            const r = recoveryRigStateRef.current;
            r.x += r.vx * dt;
            r.z += r.vz * dt;
            const damp = Math.exp(-3.4 * dt);
            r.vx *= damp;
            r.vz *= damp;
            r.y = getTerrainHeight(r.x, r.z) + 0.56;
            updateRecoveryRigVisual();
          }

          const modeRes = stepModeProgress(
            modeProgressRef.current,
            s.x,
            s.y,
            s.z,
            s.winchTargetType,
            dt,
            modeRef.current === 'recovery' ? recoveryRigStateRef.current : undefined
          );
          if (modeRes.checkpointHit) {
            audioRef.current?.playCheckpointChime(false);
            updateCheckpointVisual();
          }
          if (modeRes.modeJustCompleted) {
            audioRef.current?.playCheckpointChime(true);
            if (modeProgressRef.current.bestTimeSec !== null) {
              bestTimesRef.current[modeRef.current] = modeProgressRef.current.bestTimeSec;
            }
            updateCheckpointVisual();
            const spec = VEHICLE_SPECS[vehicleIdRef.current];
            const titles: Record<GameMode, string> = {
              free_roam: 'Session Complete',
              trail_challenge: 'Trail Circuit Complete',
              hill_climb: 'Mt. Ridgeline Conquered',
              recovery: 'Vehicle Extracted Safely',
            };
            setPhaseAction('gameover');
            callbacksRef.current.onRunComplete({
              mode: modeRef.current,
              vehicleName: spec.name,
              elapsedSec: modeProgressRef.current.elapsedSec,
              penalties: modeProgressRef.current.penalties,
              conditionPct: Math.round(s.conditionPct),
              bestTimeSec: modeProgressRef.current.bestTimeSec,
              outcomeTitle: titles[modeRef.current],
            });
          }
        }

        const heading = getHeadingFromQuat(s.qx, s.qy, s.qz, s.qw);
        effectsRef.current?.update(s, heading, dt);
        audioRef.current?.update(s, settingsRef.current.weather, cameraModeRef.current === 'interior', dt);
      }

      // Sync dynamic knockable Rapier props from @react-three/rapier RigidBodies -> 3D world meshes
      if (worldVisualsRef.current && propBodiesRef.current.size > 0) {
        const propTransforms: DynamicPropTransform[] = [];
        for (const [id, entry] of propBodiesRef.current.entries()) {
          const t = entry.body.translation();
          const r = entry.body.rotation();
          propTransforms.push({
            id,
            kind: entry.kind,
            x: t.x,
            y: t.y,
            z: t.z,
            qx: r.x,
            qy: r.y,
            qz: r.z,
            qw: r.w,
          });
        }
        worldVisualsRef.current.syncDynamicProps(propTransforms);
      }

      // Sync player visual rig (body, suspension arms, coilovers, rotating/steering wheels, lights, boost flames)
      if (playerRigRef.current) {
        syncVehicleRigToState(playerRigRef.current, s, getTerrainHeight(s.x, s.z));
      }

      // Smoothly interpolate remote multiplayer vehicles
      const alpha = 1 - Math.exp(-12 * dt);
      for (const entity of remoteEntitiesRef.current.values()) {
        const t = entity.target;
        const ageSec = Math.min(0.25, Math.max(0, (Date.now() - t.timestamp) / 1000));
        _vTargetPos.set(t.x + t.vx * ageSec * 0.5, t.y + t.vy * ageSec * 0.2, t.z + t.vz * ageSec * 0.5);
        entity.curPos.lerp(_vTargetPos, alpha);
        _vTargetQuat.set(t.qx, t.qy, t.qz, t.qw).normalize();
        entity.curQuat.slerp(_vTargetQuat, alpha);
        entity.curSteer += (t.steerAngle - entity.curSteer) * alpha;
        entity.curSpin += (t.wheelSpin - entity.curSpin) * alpha;

        entity.rig.root.position.copy(entity.curPos);
        entity.rig.bodyGroup.quaternion.copy(entity.curQuat);
        const gy = getTerrainHeight(entity.curPos.x, entity.curPos.z);
        entity.rig.contactShadow.position.set(0, gy - entity.curPos.y + 0.04, 0);

        for (let i = 0; i < 4; i++) {
          entity.curComps[i] += (t.wheelCompressions[i] - entity.curComps[i]) * alpha;
          const spec = entity.rig.spec;
          const suspLen = spec.suspensionRestLength - entity.curComps[i] * spec.suspensionMaxTravel;
          const pivot = entity.rig.wheelPivots[i];
          const halfTrack = spec.trackWidth * 0.5;
          const halfBase = spec.wheelbase * 0.5;
          const lx = i % 2 === 0 ? -halfTrack : halfTrack;
          const lz = i < 2 ? -halfBase : halfBase;
          pivot.position.set(lx, -0.18 - suspLen, lz);
          pivot.rotation.y = i < 2 ? entity.curSteer : 0;
          entity.rig.wheelMeshes[i].rotation.x = -entity.curSpin;
        }

        entity.rig.headlightMat.emissiveIntensity = t.headlights ? 2.6 : 0.14;
        entity.rig.brakeLightMat.emissiveIntensity = t.brakingLights ? 2.8 : 0.24;
        for (const b of entity.rig.headlightBeams) b.visible = t.headlights;

        if (t.winchActive && t.winchTarget) {
          entity.rig.winchLine.visible = true;
          const attr = entity.rig.winchGeom.getAttribute('position') as THREE.BufferAttribute;
          attr.setXYZ(0, entity.curPos.x, entity.curPos.y + 0.3, entity.curPos.z);
          attr.setXYZ(1, t.winchTarget[0], t.winchTarget[1], t.winchTarget[2]);
          attr.needsUpdate = true;
        } else {
          entity.rig.winchLine.visible = false;
        }
      }

      // Update sky, sun, stars, lanterns, fog, water & weather
      worldVisualsRef.current?.updateEnvironment(
        settingsRef.current.timeOfDay,
        settingsRef.current.weather,
        s.x,
        s.z,
        elapsedSecRef.current,
        dt,
        settingsRef.current.quality,
        isSoftwareGl
      );

      // Update camera smoothly
      _vQuat.set(s.qx, s.qy, s.qz, s.qw);
      _vFwd.set(0, 0, -1).applyQuaternion(_vQuat);
      _vRight.set(1, 0, 0).applyQuaternion(_vQuat);
      _vUp.set(0, 1, 0).applyQuaternion(_vQuat);

      if (curPhase === 'title') {
        const angle = 0.58 + Math.sin(elapsedSecRef.current * 0.22) * 0.34;
        const dist = 7.6;
        _vCamDesired.set(
          s.x - Math.sin(angle) * dist,
          s.y + 2.15 + Math.sin(elapsedSecRef.current * 0.3) * 0.18,
          s.z + Math.cos(angle) * dist
        );
        _vCamLook.set(s.x - 1.55, s.y + 0.85, s.z - 0.8);
        const damp = 1 - Math.exp(-3.5 * dt);
        camPosRef.current.lerp(_vCamDesired, damp);
        camLookRef.current.lerp(_vCamLook, damp);
        activeCam.position.copy(camPosRef.current);
        activeCam.lookAt(camLookRef.current);
      } else {
        const damp = 1 - Math.exp(-8.5 * dt);
        if (cameraModeRef.current === 'chase') {
          const fl = Math.hypot(_vFwd.x, _vFwd.z) || 1;
          const fx = _vFwd.x / fl;
          const fz = _vFwd.z / fl;
          const dist = 7.4 + Math.min(1.6, s.speedKmh * 0.022);
          _vCamDesired.set(s.x - fx * dist, s.y + 3.05, s.z - fz * dist);
          const camGroundY = getTerrainHeight(_vCamDesired.x, _vCamDesired.z);
          if (_vCamDesired.y < camGroundY + 1.35) _vCamDesired.y = camGroundY + 1.35;
          _vCamLook.set(s.x + fx * 4.5, s.y + 1.15, s.z + fz * 4.5);
          camPosRef.current.lerp(_vCamDesired, damp);
          camLookRef.current.lerp(_vCamLook, 1 - Math.exp(-12 * dt));
        } else if (cameraModeRef.current === 'hood') {
          _vCamDesired.set(s.x, s.y, s.z).addScaledVector(_vUp, 1.32).addScaledVector(_vFwd, 0.35);
          _vCamLook.set(s.x, s.y, s.z).addScaledVector(_vUp, 1.1).addScaledVector(_vFwd, 18);
          camPosRef.current.copy(_vCamDesired);
          camLookRef.current.copy(_vCamLook);
        } else if (cameraModeRef.current === 'interior') {
          const driverX = vehicleIdRef.current === 'crawler' ? -0.34 : -0.44;
          _vCamDesired
            .set(s.x, s.y, s.z)
            .addScaledVector(_vRight, driverX)
            .addScaledVector(_vUp, 1.12)
            .addScaledVector(_vFwd, -0.05);
          _vCamLook
            .set(s.x, s.y, s.z)
            .addScaledVector(_vRight, driverX * 0.6)
            .addScaledVector(_vUp, 1.02)
            .addScaledVector(_vFwd, 16);
          camPosRef.current.copy(_vCamDesired);
          camLookRef.current.copy(_vCamLook);
        } else {
          const dist = 8.4;
          const cosP = Math.cos(freeLookPitchRef.current);
          _vCamDesired.set(
            s.x + Math.sin(freeLookYawRef.current) * cosP * dist,
            s.y + 1.2 + Math.sin(freeLookPitchRef.current) * dist,
            s.z + Math.cos(freeLookYawRef.current) * cosP * dist
          );
          const camGroundY = getTerrainHeight(_vCamDesired.x, _vCamDesired.z);
          if (_vCamDesired.y < camGroundY + 1.0) _vCamDesired.y = camGroundY + 1.0;
          _vCamLook.set(s.x, s.y + 0.9, s.z);
          camPosRef.current.lerp(_vCamDesired, damp);
          camLookRef.current.lerp(_vCamLook, damp);
        }

        if (s.dominantSurface === 'rock' && s.speedKmh > 12) {
          camTraumaRef.current = Math.min(0.32, camTraumaRef.current + dt * 0.45);
        }
        camTraumaRef.current = Math.max(0, camTraumaRef.current - dt * 1.45);
        const shake = camTraumaRef.current * camTraumaRef.current;

        activeCam.position.set(
          camPosRef.current.x + (Math.random() - 0.5) * shake * 0.42,
          camPosRef.current.y + (Math.random() - 0.5) * shake * 0.34,
          camPosRef.current.z + (Math.random() - 0.5) * shake * 0.42
        );
        activeCam.lookAt(camLookRef.current);

        if (activeCam instanceof THREE.PerspectiveCamera) {
          const boostFov = s.boostActive ? 5.5 : 0;
          const targetFov = settingsRef.current.fov + Math.min(14, s.speedKmh * 0.068) + boostFov;
          if (Math.abs(activeCam.fov - targetFov) > 0.05) {
            activeCam.fov += (targetFov - activeCam.fov) * Math.min(1, dt * 6);
            activeCam.updateProjectionMatrix();
          }
        }
      }

      // Throttled HUD telemetry (~12Hz)
      hudEmitAccumRef.current += dt;
      if (hudEmitAccumRef.current >= 0.085) {
        hudEmitAccumRef.current = 0;
        emitHudTelemetry();
      }

      // Throttled Multiplayer state emission (20Hz)
      netEmitAccumRef.current += dt;
      if (netEmitAccumRef.current >= 0.05 && curPhase === 'playing') {
        netEmitAccumRef.current = 0;
        callbacksRef.current.onEmitNetState({
          x: s.x,
          y: s.y,
          z: s.z,
          vx: s.vx,
          vy: s.vy,
          vz: s.vz,
          qx: s.qx,
          qy: s.qy,
          qz: s.qz,
          qw: s.qw,
          steerAngle: s.wheels[0].steerAngle,
          wheelSpin: s.wheels[0].spinAngle,
          wheelCompressions: [
            s.wheels[0].compression,
            s.wheels[1].compression,
            s.wheels[2].compression,
            s.wheels[3].compression,
          ],
          headlights: s.headlights,
          brakingLights: s.brakingLights,
          speedKmh: s.speedKmh,
          winchActive: s.winchActive,
          winchTarget: s.winchActive ? [s.winchTargetX, s.winchTargetY, s.winchTargetZ] : null,
        });
      }
    });

    // Compute player chassis collider dimensions for current vehicle spec
    const activeSpec = VEHICLE_SPECS[activeVehicleId];
    const hx = activeSpec.trackWidth * 0.44;
    const hy = 0.42;
    const hz = activeSpec.wheelbase * 0.62;
    const density = activeSpec.massKg / Math.max(0.5, 8 * hx * hy * hz);

    return (
      <>
        {isSoftwareGl && <SoftwareGlRenderPacer />}

        <TerrainAndWorldColliders
          propBodiesRef={propBodiesRef}
          propColliderHandlesRef={propColliderHandlesRef}
        />

        {/* Authoritative Player Vehicle Rapier RigidBody & Chassis Collider */}
        <RigidBody
          key={`${activeVehicleId}-${bodyMountKey}`}
          ref={vehicleBodyRef}
          name="player-vehicle"
          type="dynamic"
          colliders={false}
          position={mountPose.pos}
          quaternion={mountPose.quat}
          canSleep={false}
          linearDamping={0.06}
          angularDamping={0.55}
          onCollisionEnter={handleVehicleCollision}
        >
          <CuboidCollider
            ref={vehicleColliderRef}
            args={[hx, hy, hz]}
            position={[0, 0.14, 0]}
            density={density}
            friction={0.32}
            restitution={0.18}
          />
        </RigidBody>
      </>
    );
  }
);

export default RapierPhysicsScene;
