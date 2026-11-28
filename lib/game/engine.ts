import * as THREE from 'three';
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
} from './types';
import { VEHICLE_SPECS } from './vehicles';
import { getTerrainHeight } from './terrain';
import {
  createInitialVehicleState,
  findNearestWinchTarget,
  getHeadingFromQuat,
  recoverVehicle,
  stepVehiclePhysics,
  type RecoveryTargetCollider,
  type RemoteVehicleCollider,
} from './physics';
import {
  RECOVERY_RIG_SPAWN,
  createInitialModeProgress,
  getActiveWaypoint,
  getModeSpawn,
  stepModeProgress,
} from './modes';
import { createProceduralTextures, type ProceduralTextureSet } from './textures';
import {
  createVehicleVisualRig,
  syncVehicleRigToState,
  type VehicleVisualRig,
} from './vehicleMesh';
import { createWorldVisuals, type WorldVisuals } from './worldMesh';
import { OffroadEffectsSystem } from './particles';
import { OffroadAudioEngine } from './audio';
import { initRapier, RapierGameWorld } from './rapierWorld';

export const TIME_OF_DAY_PRESETS: { label: string; hour: number }[] = [
  { label: 'Dawn', hour: 6.25 },
  { label: 'Noon', hour: 12.5 },
  { label: 'Golden', hour: 16.5 },
  { label: 'Dusk', hour: 19.25 },
  { label: 'Night', hour: 22.5 },
];

export interface EngineCallbacks {
  onTelemetry: (telemetry: HudTelemetry) => void;
  onPhaseChange: (phase: GamePhase) => void;
  onRunComplete: (summary: RunSummary) => void;
  onEmitNetState: (state: Omit<PlayerNetState, 'id' | 'username' | 'vehicleId' | 'timestamp'>) => void;
  onEmitCollision: (targetId: string, ix: number, iz: number) => void;
  onTimeOfDayChange?: (hour: number) => void;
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

// Scratch math objects at module scope (zero GC in render loop)
const _vFwd = new THREE.Vector3();
const _vRight = new THREE.Vector3();
const _vUp = new THREE.Vector3();
const _vCamDesired = new THREE.Vector3();
const _vCamLook = new THREE.Vector3();
const _vQuat = new THREE.Quaternion();
const _vTargetQuat = new THREE.Quaternion();
const _vTargetPos = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class OffroadGameEngine {
  private container: HTMLDivElement;
  private callbacks: EngineCallbacks;
  private isSoftwareGl: boolean;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private textures: ProceduralTextureSet;
  private world: WorldVisuals;
  private effects: OffroadEffectsSystem;
  private audio: OffroadAudioEngine;
  private rapierWorld: RapierGameWorld | null = null;
  private rapierReady = false;

  private phase: GamePhase = 'title';
  private vehicleId: VehicleId = 'pickup';
  private mode: GameMode = 'free_roam';
  private settings: GameSettings;
  private cameraMode: CameraMode = 'chase';

  private vehicleState: VehiclePhysicsState;
  private playerRig: VehicleVisualRig;

  // Recovery mission stranded rig
  private recoveryRigState: RecoveryTargetCollider;
  private recoveryRigMesh: VehicleVisualRig;

  // Remote multiplayer vehicles
  private remoteEntities = new Map<string, RemoteVisualEntity>();

  // Mode progress & best times
  private modeProgress: ModeProgress;
  private bestTimes: Partial<Record<GameMode, number>> = {};

  // Input hub
  private keysHeld = new Set<string>();
  private shiftUpQueued = false;
  private shiftDownQueued = false;
  private freeLookYaw = 0;
  private freeLookPitch = 0.24;
  private draggingLook = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // Camera & juice state
  private camPos = new THREE.Vector3(6, 5, 16);
  private camLook = new THREE.Vector3(0, 2.2, 6);
  private camTrauma = 0;
  private hitstopTimer = 0;

  // Loop timers
  private frameId = 0;
  private disposed = false;
  private lastTimeMs = 0;
  private elapsedSec = 0;
  private hudEmitAccum = 0;
  private netEmitAccum = 0;

  constructor(
    container: HTMLDivElement,
    initialSettings: GameSettings,
    callbacks: EngineCallbacks
  ) {
    this.container = container;
    this.settings = { ...initialSettings };
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.96;
    this.applyQualityToRenderer();
    this.renderer.setSize(width, height);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    // Mandatory studio environment map for crisp metallic/clearcoat reflections without washing out matte terrain
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.45;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(this.settings.fov, width / height, 0.15, 780);

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.textures = createProceduralTextures(maxAniso);
    this.world = createWorldVisuals(this.scene, this.textures, this.isSoftwareGl);
    this.effects = new OffroadEffectsSystem(this.scene, this.textures);
    this.audio = new OffroadAudioEngine();
    this.audio.setMuted(this.settings.muted);

    // Spawn player vehicle on scenic overlook pad & settle springs flush with ground
    const spawn = getModeSpawn(this.mode);
    this.vehicleState = createInitialVehicleState(
      VEHICLE_SPECS[this.vehicleId],
      spawn.x,
      spawn.z,
      spawn.headingRad
    );
    this.settleVehicle();
    this.playerRig = createVehicleVisualRig(this.vehicleId, this.textures, {
      isPlayer: true,
      isSoftwareGl: this.isSoftwareGl,
    });
    this.scene.add(this.playerRig.root);
    this.scene.add(this.playerRig.winchLine);

    // Stranded rig in swamp for Recovery Mission
    this.recoveryRigState = {
      x: RECOVERY_RIG_SPAWN.x,
      y: getTerrainHeight(RECOVERY_RIG_SPAWN.x, RECOVERY_RIG_SPAWN.z) + 0.52,
      z: RECOVERY_RIG_SPAWN.z,
      vx: 0,
      vz: 0,
    };
    this.recoveryRigMesh = createVehicleVisualRig('suv', this.textures, {
      isPlayer: false,
      isSoftwareGl: this.isSoftwareGl,
      paintOverride: 0xc29336,
      nameplate: 'STRANDED 4×4',
    });
    this.recoveryRigMesh.root.visible = false;
    this.scene.add(this.recoveryRigMesh.root);

    this.modeProgress = createInitialModeProgress(this.mode, null);
    this.snapCameraToCurrentMode();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Asynchronously initialize real Rapier 3D WASM physics world (ground plane, heightfield, ramps, props & vehicle body)
    initRapier()
      .then((RAPIER) => {
        if (this.disposed) return;
        const rw = new RapierGameWorld(RAPIER);
        rw.attachVehicle(this.vehicleState, VEHICLE_SPECS[this.vehicleId]);
        this.rapierWorld = rw;
        this.rapierReady = true;
        this.world.syncDynamicProps(rw.getDynamicPropTransforms());
        this.emitHudTelemetry();
      })
      .catch(() => {
        // Fallback analytic physics stays seamlessly active if WASM fails to load
        this.rapierReady = false;
      });

    this.bindEvents();
    this.lastTimeMs = performance.now();
    this.scheduleNextFrame();
  }

  private applyQualityToRenderer(): void {
    const q = this.settings.quality;
    if (this.isSoftwareGl) {
      this.renderer.setPixelRatio(1);
      this.renderer.shadowMap.enabled = false;
    } else {
      const pr = q === 'ultra' ? Math.min(window.devicePixelRatio, 2) : q === 'high' ? 1.5 : q === 'medium' ? 1.2 : 1;
      this.renderer.setPixelRatio(pr);
      this.renderer.shadowMap.enabled = q !== 'low';
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
  }

  private onContextLost = (e: Event): void => {
    e.preventDefault();
  };

  private onResize = (): void => {
    if (this.disposed) return;
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  };

  private onWindowBlur = (): void => {
    this.keysHeld.clear();
    this.draggingLook = false;
  };

  private onVisibilityChange = (): void => {
    if (document.hidden) {
      this.keysHeld.clear();
      this.draggingLook = false;
    }
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (this.phase === 'playing') {
      this.audio.unlock();
      if (this.cameraMode === 'freelook') {
        this.draggingLook = true;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
      }
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.draggingLook) return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.freeLookYaw -= dx * 0.006;
    this.freeLookPitch = THREE.MathUtils.clamp(this.freeLookPitch + dy * 0.005, 0.05, 1.15);
  };

  private onPointerUp = (): void => {
    this.draggingLook = false;
  };

  private isTypingInInput(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.isTypingInInput(e.target)) return;
    const code = e.code;

    if (this.phase === 'playing') {
      if (
        code === 'Space' ||
        code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight'
      ) {
        e.preventDefault();
      }
      this.audio.unlock();
    }

    const wasHeld = this.keysHeld.has(code);
    this.keysHeld.add(code);

    if (wasHeld) return; // edge-triggered actions only fire once per press

    if (code === 'Escape' || code === 'KeyP') {
      if (this.phase === 'playing') {
        this.setPhase('paused');
      } else if (this.phase === 'paused') {
        this.setPhase('playing');
      }
      return;
    }

    if (this.phase !== 'playing') return;

    if (code === 'KeyC') this.cycleCamera();
    else if (code === 'KeyL') this.toggleHeadlights();
    else if (code === 'KeyF') this.toggleAwd();
    else if (code === 'KeyG') this.toggleLowRange();
    else if (code === 'KeyV') this.toggleDiffLock();
    else if (code === 'KeyT') this.toggleWinch();
    else if (code === 'KeyR') this.recoverLocalVehicle();
    else if (code === 'KeyM') this.toggleMute();
    else if (code === 'KeyN') this.cycleTimeOfDay();
    else if (code === 'KeyE') this.shiftUpQueued = true;
    else if (code === 'KeyQ') this.shiftDownQueued = true;
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keysHeld.delete(e.code);
  };

  // Public API for React GameShell
  public setPhase(next: GamePhase): void {
    this.phase = next;
    document.body.dataset.state = next;
    this.keysHeld.clear();
    this.draggingLook = false;

    if (next === 'playing') {
      this.audio.unlock();
      this.audio.setPaused(false);
    } else {
      this.audio.setPaused(true);
    }
    this.callbacks.onPhaseChange(next);
    this.emitHudTelemetry();
  }

  public startSession(mode: GameMode, vehicleId: VehicleId): void {
    this.mode = mode;
    if (vehicleId !== this.vehicleId) {
      this.setVehicle(vehicleId);
    }
    this.resetModeAndVehicle(mode);
    this.setPhase('playing');
    this.snapCameraToCurrentMode();
  }

  public setVehicle(nextId: VehicleId): void {
    if (nextId === this.vehicleId) return;
    this.vehicleId = nextId;

    const prevX = this.vehicleState.x;
    const prevZ = this.vehicleState.z;
    const prevHeading = getHeadingFromQuat(
      this.vehicleState.qx,
      this.vehicleState.qy,
      this.vehicleState.qz,
      this.vehicleState.qw
    );

    this.scene.remove(this.playerRig.root);
    this.scene.remove(this.playerRig.winchLine);
    this.playerRig.dispose();

    this.vehicleState = createInitialVehicleState(
      VEHICLE_SPECS[nextId],
      prevX,
      prevZ,
      prevHeading
    );
    this.settleVehicle();
    this.rapierWorld?.attachVehicle(this.vehicleState, VEHICLE_SPECS[nextId]);
    this.playerRig = createVehicleVisualRig(nextId, this.textures, {
      isPlayer: true,
      isSoftwareGl: this.isSoftwareGl,
    });
    this.scene.add(this.playerRig.root);
    this.scene.add(this.playerRig.winchLine);
    syncVehicleRigToState(
      this.playerRig,
      this.vehicleState,
      getTerrainHeight(this.vehicleState.x, this.vehicleState.z)
    );
    this.emitHudTelemetry();
  }

  private settleVehicle(): void {
    const idleInputs: DriverInputs = {
      throttle: 0,
      brake: 0,
      steer: 0,
      handbrake: true,
      boost: false,
      winchPull: false,
      shiftUp: false,
      shiftDown: false,
    };
    const spec = VEHICLE_SPECS[this.vehicleId];
    for (let i = 0; i < 24; i++) {
      stepVehiclePhysics(this.vehicleState, spec, idleInputs, 1 / 60, 'auto');
    }
    this.vehicleState.brakingLights = false;
    this.vehicleState.handbrake = false;
    this.vehicleState.topSpeedRecordKmh = 0;
  }

  public setGameMode(mode: GameMode): void {
    this.mode = mode;
    this.resetModeAndVehicle(mode);
    this.emitHudTelemetry();
  }

  public resetModeAndVehicle(mode: GameMode): void {
    this.mode = mode;
    const spawn = getModeSpawn(mode);
    this.vehicleState = createInitialVehicleState(
      VEHICLE_SPECS[this.vehicleId],
      spawn.x,
      spawn.z,
      spawn.headingRad
    );
    this.settleVehicle();
    this.rapierWorld?.attachVehicle(this.vehicleState, VEHICLE_SPECS[this.vehicleId]);
    this.modeProgress = createInitialModeProgress(mode, this.bestTimes[mode] ?? null);

    // Reset stranded recovery rig
    this.recoveryRigState = {
      x: RECOVERY_RIG_SPAWN.x,
      y: getTerrainHeight(RECOVERY_RIG_SPAWN.x, RECOVERY_RIG_SPAWN.z) + 0.52,
      z: RECOVERY_RIG_SPAWN.z,
      vx: 0,
      vz: 0,
    };
    this.recoveryRigMesh.root.visible = mode === 'recovery';
    this.world.extractionPad.visible = mode === 'recovery';
    this.updateRecoveryRigVisual();

    syncVehicleRigToState(
      this.playerRig,
      this.vehicleState,
      getTerrainHeight(this.vehicleState.x, this.vehicleState.z)
    );
    this.updateCheckpointVisual();
  }

  public updateSettings(partial: Partial<GameSettings>): void {
    this.settings = { ...this.settings, ...partial };
    this.applyQualityToRenderer();
    this.camera.fov = this.settings.fov;
    this.camera.updateProjectionMatrix();
    this.audio.setMuted(this.settings.muted);
    this.emitHudTelemetry();
  }

  public cycleTimeOfDay(): void {
    const cur = this.settings.timeOfDay;
    let nextPreset = TIME_OF_DAY_PRESETS[0];
    for (let i = 0; i < TIME_OF_DAY_PRESETS.length; i++) {
      if (TIME_OF_DAY_PRESETS[i].hour > cur + 0.6) {
        nextPreset = TIME_OF_DAY_PRESETS[i];
        break;
      }
    }
    this.settings.timeOfDay = nextPreset.hour;
    // Automatically illuminate headlights at Dusk/Night so dark trails stay readable
    if (nextPreset.hour >= 19 || nextPreset.hour < 6.5) {
      this.vehicleState.headlights = true;
    }
    this.callbacks.onTimeOfDayChange?.(nextPreset.hour);
    this.emitHudTelemetry();
  }

  public cycleCamera(): void {
    const order: CameraMode[] = ['chase', 'hood', 'interior', 'freelook'];
    const nextIdx = (order.indexOf(this.cameraMode) + 1) % order.length;
    this.cameraMode = order[nextIdx];
    this.freeLookYaw = 0;
    this.freeLookPitch = 0.24;
    this.emitHudTelemetry();
  }

  public toggleHeadlights(): void {
    this.vehicleState.headlights = !this.vehicleState.headlights;
    this.emitHudTelemetry();
  }

  public toggleAwd(): void {
    this.vehicleState.awd = !this.vehicleState.awd;
    this.emitHudTelemetry();
  }

  public toggleLowRange(): void {
    this.vehicleState.lowRange = !this.vehicleState.lowRange;
    this.emitHudTelemetry();
  }

  public toggleDiffLock(): void {
    this.vehicleState.diffLock = !this.vehicleState.diffLock;
    this.emitHudTelemetry();
  }

  public toggleMute(): void {
    this.settings.muted = !this.settings.muted;
    this.audio.setMuted(this.settings.muted);
    this.emitHudTelemetry();
  }

  public toggleWinch(): void {
    if (this.vehicleState.winchActive) {
      this.vehicleState.winchActive = false;
      this.vehicleState.winchTargetType = 'none';
      this.emitHudTelemetry();
      return;
    }
    const target = findNearestWinchTarget(
      this.vehicleState,
      this.mode === 'recovery' ? this.recoveryRigState : null,
      28
    );
    if (target) {
      this.vehicleState.winchActive = true;
      this.vehicleState.winchTargetX = target.x;
      this.vehicleState.winchTargetY = target.y;
      this.vehicleState.winchTargetZ = target.z;
      this.vehicleState.winchTargetType = target.type;
      this.vehicleState.winchLength = target.dist;
      this.audio.playGearShift();
      this.emitHudTelemetry();
    }
  }

  public recoverLocalVehicle(): void {
    recoverVehicle(this.vehicleState, VEHICLE_SPECS[this.vehicleId]);
    this.rapierWorld?.syncBodyFromState(this.vehicleState);
    if (this.mode === 'trail_challenge' || this.mode === 'hill_climb') {
      this.modeProgress.penalties += 1;
    }
    if (this.vehicleState.fuelPct < 15) this.vehicleState.fuelPct = 35;
    this.emitHudTelemetry();
  }

  // Multiplayer Remote Vehicle Handlers
  public upsertRemotePlayer(net: PlayerNetState): void {
    let entity = this.remoteEntities.get(net.id);
    if (entity && entity.vehicleId !== net.vehicleId) {
      this.scene.remove(entity.rig.root);
      this.scene.remove(entity.rig.winchLine);
      entity.rig.dispose();
      this.remoteEntities.delete(net.id);
      entity = undefined;
    }

    if (!entity) {
      const rig = createVehicleVisualRig(net.vehicleId, this.textures, {
        isPlayer: false,
        isSoftwareGl: this.isSoftwareGl,
        nameplate: net.username,
      });
      this.scene.add(rig.root);
      this.scene.add(rig.winchLine);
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
      this.remoteEntities.set(net.id, entity);
    } else {
      entity.target = net;
      entity.username = net.username;
    }
  }

  public removeRemotePlayer(playerId: string): void {
    const entity = this.remoteEntities.get(playerId);
    if (!entity) return;
    this.scene.remove(entity.rig.root);
    this.scene.remove(entity.rig.winchLine);
    entity.rig.dispose();
    this.remoteEntities.delete(playerId);
  }

  public clearRemotePlayers(): void {
    for (const id of Array.from(this.remoteEntities.keys())) {
      this.removeRemotePlayer(id);
    }
  }

  public applyRemoteCollisionImpulse(ix: number, iz: number): void {
    if (this.rapierWorld) {
      this.rapierWorld.applyImpulseToVehicle(ix, 0, iz);
    } else {
      this.vehicleState.vx += ix;
      this.vehicleState.vz += iz;
    }
    this.camTrauma = Math.min(1, this.camTrauma + 0.55);
    this.audio.playImpact(Math.hypot(ix, iz));
  }

  private sampleInputs(): DriverInputs {
    let throttle = this.keysHeld.has('KeyW') || this.keysHeld.has('ArrowUp') ? 1 : 0;
    let brake = this.keysHeld.has('KeyS') || this.keysHeld.has('ArrowDown') ? 1 : 0;
    let steer = 0;
    if (this.keysHeld.has('KeyA') || this.keysHeld.has('ArrowLeft')) steer -= 1;
    if (this.keysHeld.has('KeyD') || this.keysHeld.has('ArrowRight')) steer += 1;
    let handbrake = this.keysHeld.has('Space');
    const shiftHeld = this.keysHeld.has('ShiftLeft') || this.keysHeld.has('ShiftRight');
    const winchPull = this.keysHeld.has('KeyY') || (shiftHeld && this.vehicleState.winchActive);
    let boost = this.keysHeld.has('KeyB') || (shiftHeld && !this.vehicleState.winchActive);

    // Optional Gamepad API polling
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

    const shiftUp = this.shiftUpQueued;
    const shiftDown = this.shiftDownQueued;
    this.shiftUpQueued = false;
    this.shiftDownQueued = false;

    return { throttle, brake, steer, handbrake, boost, winchPull, shiftUp, shiftDown };
  }

  private updateRecoveryRig(dt: number): void {
    if (this.mode !== 'recovery') return;
    const r = this.recoveryRigState;
    r.x += r.vx * dt;
    r.z += r.vz * dt;
    // Heavy mud resistance slows stranded vehicle naturally when tow rope goes slack
    const damp = Math.exp(-3.4 * dt);
    r.vx *= damp;
    r.vz *= damp;
    r.y = getTerrainHeight(r.x, r.z) + 0.56;
    this.updateRecoveryRigVisual();
  }

  private updateRecoveryRigVisual(): void {
    const r = this.recoveryRigState;
    this.recoveryRigMesh.root.position.set(r.x, r.y, r.z);
    // Tilt slightly as if stuck in swamp mud
    this.recoveryRigMesh.bodyGroup.rotation.set(0.08, 0.72, -0.14);
    this.recoveryRigMesh.contactShadow.position.set(0, -0.5, 0);
  }

  private updateCheckpointVisual(): void {
    const wp = getActiveWaypoint(
      this.modeProgress,
      this.mode === 'recovery' ? this.recoveryRigState : undefined
    );
    if (!wp || this.mode === 'free_roam') {
      this.world.checkpointBeacon.visible = false;
      return;
    }
    const gy = getTerrainHeight(wp.x, wp.z);
    this.world.checkpointBeacon.position.set(wp.x, gy, wp.z);
    this.world.checkpointBeacon.visible = true;
  }

  private updateRemoteEntities(dt: number): void {
    const alpha = 1 - Math.exp(-12 * dt);
    for (const entity of this.remoteEntities.values()) {
      const t = entity.target;
      // Dead-reckon slightly along velocity for ultra-smooth multiplayer feel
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
  }

  private snapCameraToCurrentMode(): void {
    const s = this.vehicleState;
    _vQuat.set(s.qx, s.qy, s.qz, s.qw);
    _vFwd.set(0, 0, -1).applyQuaternion(_vQuat);

    if (this.phase === 'title') {
      this.camPos.set(s.x - 4.2, s.y + 2.35, s.z + 6.8);
      this.camLook.set(s.x - 1.4, s.y + 0.9, s.z - 2.0);
    } else {
      this.camPos.set(s.x - _vFwd.x * 7.8, s.y + 3.2, s.z - _vFwd.z * 7.8);
      this.camLook.set(s.x + _vFwd.x * 4.5, s.y + 1.1, s.z + _vFwd.z * 4.5);
    }
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
  }

  private updateCamera(dt: number): void {
    const s = this.vehicleState;
    _vQuat.set(s.qx, s.qy, s.qz, s.qw);
    _vFwd.set(0, 0, -1).applyQuaternion(_vQuat);
    _vRight.set(1, 0, 0).applyQuaternion(_vQuat);
    _vUp.set(0, 1, 0).applyQuaternion(_vQuat);

    if (this.phase === 'title') {
      // Atmospheric slow scenic hero showcase framing vehicle on right-center & Mt. Ridgeline vista behind
      const angle = 0.58 + Math.sin(this.elapsedSec * 0.22) * 0.34;
      const dist = 7.6;
      _vCamDesired.set(
        s.x - Math.sin(angle) * dist,
        s.y + 2.15 + Math.sin(this.elapsedSec * 0.3) * 0.18,
        s.z + Math.cos(angle) * dist
      );
      // Offset look target slightly left so the vehicle rests gracefully on the center-right (clear left third for title)
      _vCamLook.set(s.x - 1.55, s.y + 0.85, s.z - 0.8);
      const damp = 1 - Math.exp(-3.5 * dt);
      this.camPos.lerp(_vCamDesired, damp);
      this.camLook.lerp(_vCamLook, damp);
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);
      return;
    }

    // Gameplay camera modes
    const damp = 1 - Math.exp(-8.5 * dt);

    if (this.cameraMode === 'chase') {
      // Flatten forward vector slightly so chase cam stays steady over bumps
      const flatFwdX = _vFwd.x;
      const flatFwdZ = _vFwd.z;
      const fl = Math.hypot(flatFwdX, flatFwdZ) || 1;
      const fx = flatFwdX / fl;
      const fz = flatFwdZ / fl;

      const speedPullback = Math.min(1.6, s.speedKmh * 0.022);
      const dist = 7.4 + speedPullback;
      _vCamDesired.set(s.x - fx * dist, s.y + 3.05, s.z - fz * dist);

      // Terrain collision avoidance so chase camera never clips beneath hills
      const camGroundY = getTerrainHeight(_vCamDesired.x, _vCamDesired.z);
      if (_vCamDesired.y < camGroundY + 1.35) {
        _vCamDesired.y = camGroundY + 1.35;
      }

      _vCamLook.set(s.x + fx * 4.5, s.y + 1.15, s.z + fz * 4.5);
      this.camPos.lerp(_vCamDesired, damp);
      this.camLook.lerp(_vCamLook, 1 - Math.exp(-12 * dt));
    } else if (this.cameraMode === 'hood') {
      _vCamDesired
        .set(s.x, s.y, s.z)
        .addScaledVector(_vUp, 1.32)
        .addScaledVector(_vFwd, 0.35);
      _vCamLook
        .set(s.x, s.y, s.z)
        .addScaledVector(_vUp, 1.1)
        .addScaledVector(_vFwd, 18);
      this.camPos.copy(_vCamDesired);
      this.camLook.copy(_vCamLook);
    } else if (this.cameraMode === 'interior') {
      const driverX = this.vehicleId === 'crawler' ? -0.34 : -0.44;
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
      this.camPos.copy(_vCamDesired);
      this.camLook.copy(_vCamLook);
    } else {
      // Free-look orbit camera
      const dist = 8.4;
      const cosP = Math.cos(this.freeLookPitch);
      _vCamDesired.set(
        s.x + Math.sin(this.freeLookYaw) * cosP * dist,
        s.y + 1.2 + Math.sin(this.freeLookPitch) * dist,
        s.z + Math.cos(this.freeLookYaw) * cosP * dist
      );
      const camGroundY = getTerrainHeight(_vCamDesired.x, _vCamDesired.z);
      if (_vCamDesired.y < camGroundY + 1.0) _vCamDesired.y = camGroundY + 1.0;
      _vCamLook.set(s.x, s.y + 0.9, s.z);
      this.camPos.lerp(_vCamDesired, damp);
      this.camLook.lerp(_vCamLook, damp);
    }

    // Rocky surface micro-shake & impact trauma decay
    if (s.dominantSurface === 'rock' && s.speedKmh > 12) {
      this.camTrauma = Math.min(0.32, this.camTrauma + dt * 0.45);
    }
    this.camTrauma = Math.max(0, this.camTrauma - dt * 1.45);
    const shake = this.camTrauma * this.camTrauma;

    this.camera.position.set(
      this.camPos.x + (Math.random() - 0.5) * shake * 0.42,
      this.camPos.y + (Math.random() - 0.5) * shake * 0.34,
      this.camPos.z + (Math.random() - 0.5) * shake * 0.42
    );
    this.camera.lookAt(this.camLook);

    // Dynamic FOV kick at high speed & turbo boost surge
    const boostFov = s.boostActive ? 5.5 : 0;
    const targetFov = this.settings.fov + Math.min(14, s.speedKmh * 0.068) + boostFov;
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 6);
      this.camera.updateProjectionMatrix();
    }
  }

  private emitHudTelemetry(): void {
    const s = this.vehicleState;
    const spec = VEHICLE_SPECS[this.vehicleId];
    const heading = getHeadingFromQuat(s.qx, s.qy, s.qz, s.qw);
    const winchCand = findNearestWinchTarget(
      s,
      this.mode === 'recovery' ? this.recoveryRigState : null,
      28
    );
    const wp = getActiveWaypoint(
      this.modeProgress,
      this.mode === 'recovery' ? this.recoveryRigState : undefined
    );

    const remotes: RemotePlayerMinimap[] = [];
    for (const ent of this.remoteEntities.values()) {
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

    this.callbacks.onTelemetry({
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
      cameraMode: this.cameraMode,
      timeOfDay: this.settings.timeOfDay,
      rapierReady: this.rapierReady,
      isFlipped: s.isFlipped,
      x: s.x,
      y: s.y,
      z: s.z,
      headingRad: heading,
      modeProgress: { ...this.modeProgress },
      nextWaypoint: wp ? { x: wp.x, z: wp.z, label: wp.label } : null,
      remotePlayers: remotes,
    });
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (status === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private scheduleNextFrame(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  }

  private tick = (): void => {
    if (this.disposed) return;

    const now = performance.now();
    const rawDt = (now - this.lastTimeMs) / 1000;
    this.lastTimeMs = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05); // clamp dt <= 50ms
    this.elapsedSec += dt;

    // Optional day/night progression
    if (this.settings.dayNightCycle && this.phase === 'playing') {
      this.settings.timeOfDay = (this.settings.timeOfDay + dt * 0.032) % 24;
    }

    // Active gameplay simulation
    if (this.phase === 'playing') {
      if (this.hitstopTimer > 0) {
        this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
      } else {
        const inputs = this.sampleInputs();
        const remoteColliders: RemoteVehicleCollider[] = [];
        for (const ent of this.remoteEntities.values()) {
          remoteColliders.push({
            id: ent.id,
            x: ent.curPos.x,
            y: ent.curPos.y,
            z: ent.curPos.z,
            radius: 1.55,
          });
        }

        const prevVx = this.vehicleState.vx;
        const prevVz = this.vehicleState.vz;

        if (this.rapierWorld) {
          this.rapierWorld.stepVehicle(
            this.vehicleState,
            VEHICLE_SPECS[this.vehicleId],
            inputs,
            dt,
            this.settings.transmission,
            remoteColliders,
            this.mode === 'recovery' ? this.recoveryRigState : null
          );
          this.world.syncDynamicProps(this.rapierWorld.getDynamicPropTransforms());
        } else {
          stepVehiclePhysics(
            this.vehicleState,
            VEHICLE_SPECS[this.vehicleId],
            inputs,
            dt,
            this.settings.transmission,
            remoteColliders,
            this.mode === 'recovery' ? this.recoveryRigState : null
          );
        }

        // Relay collision impulse to remote player if we bumped one
        for (const rc of remoteColliders) {
          const dist = Math.hypot(this.vehicleState.x - rc.x, this.vehicleState.z - rc.z);
          if (dist < 3.1 && this.vehicleState.lastImpactMagnitude > 2.2) {
            const dx = rc.x - this.vehicleState.x;
            const dz = rc.z - this.vehicleState.z;
            const l = Math.hypot(dx, dz) || 1;
            const push = Math.min(8, Math.hypot(prevVx, prevVz) * 0.65);
            this.callbacks.onEmitCollision(rc.id, (dx / l) * push, (dz / l) * push);
          }
        }

        if (this.vehicleState.lastImpactMagnitude > 5.5) {
          this.camTrauma = Math.min(1, this.camTrauma + 0.65);
          this.hitstopTimer = 0.04;
        } else if (this.vehicleState.lastImpactMagnitude > 2.4) {
          this.camTrauma = Math.min(0.65, this.camTrauma + 0.3);
        }

        this.updateRecoveryRig(dt);

        // Advance game mode checkpoints / summit / recovery check
        const modeRes = stepModeProgress(
          this.modeProgress,
          this.vehicleState.x,
          this.vehicleState.y,
          this.vehicleState.z,
          this.vehicleState.winchTargetType,
          dt,
          this.mode === 'recovery' ? this.recoveryRigState : undefined
        );

        if (modeRes.checkpointHit) {
          this.audio.playCheckpointChime(false);
          this.updateCheckpointVisual();
        }
        if (modeRes.modeJustCompleted) {
          this.audio.playCheckpointChime(true);
          if (this.modeProgress.bestTimeSec !== null) {
            this.bestTimes[this.mode] = this.modeProgress.bestTimeSec;
          }
          this.updateCheckpointVisual();
          const spec = VEHICLE_SPECS[this.vehicleId];
          const titles: Record<GameMode, string> = {
            free_roam: 'Session Complete',
            trail_challenge: 'Trail Circuit Complete',
            hill_climb: 'Mt. Ridgeline Conquered',
            recovery: 'Vehicle Extracted Safely',
          };
          this.setPhase('gameover');
          this.callbacks.onRunComplete({
            mode: this.mode,
            vehicleName: spec.name,
            elapsedSec: this.modeProgress.elapsedSec,
            penalties: this.modeProgress.penalties,
            conditionPct: Math.round(this.vehicleState.conditionPct),
            bestTimeSec: this.modeProgress.bestTimeSec,
            outcomeTitle: titles[this.mode],
          });
        }
      }

      const heading = getHeadingFromQuat(
        this.vehicleState.qx,
        this.vehicleState.qy,
        this.vehicleState.qz,
        this.vehicleState.qw
      );
      this.effects.update(this.vehicleState, heading, dt);
      this.audio.update(
        this.vehicleState,
        this.settings.weather,
        this.cameraMode === 'interior',
        dt
      );
    }

    // Sync local & remote visuals
    syncVehicleRigToState(
      this.playerRig,
      this.vehicleState,
      getTerrainHeight(this.vehicleState.x, this.vehicleState.z)
    );
    this.updateRemoteEntities(dt);

    // Update sky, sun, fog, water shader & rain
    this.world.updateEnvironment(
      this.settings.timeOfDay,
      this.settings.weather,
      this.vehicleState.x,
      this.vehicleState.z,
      this.elapsedSec,
      dt,
      this.settings.quality,
      this.isSoftwareGl
    );

    // Update camera smoothly
    this.updateCamera(dt);

    // Render frame
    this.renderer.render(this.scene, this.camera);

    // Throttled HUD telemetry (~12Hz) & Multiplayer state emission (20Hz)
    this.hudEmitAccum += dt;
    if (this.hudEmitAccum >= 0.085) {
      this.hudEmitAccum = 0;
      this.emitHudTelemetry();
    }

    this.netEmitAccum += dt;
    if (this.netEmitAccum >= 0.05 && this.phase === 'playing') {
      this.netEmitAccum = 0;
      const s = this.vehicleState;
      this.callbacks.onEmitNetState({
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

    this.scheduleNextFrame();
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);

    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);

    this.clearRemotePlayers();
    this.rapierWorld?.dispose();
    this.rapierWorld = null;
    this.playerRig.dispose();
    this.recoveryRigMesh.dispose();
    this.world.dispose();
    this.effects.dispose(this.scene);
    this.audio.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
