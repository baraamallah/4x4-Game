'use client';

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import { Physics } from '@react-three/rapier';
import type {
  GameMode,
  GamePhase,
  GameSettings,
  HudTelemetry,
  RoomStatePayload,
  RunSummary,
  VehicleId,
  WeatherType,
} from '@/lib/game/types';
import { VEHICLE_SPECS } from '@/lib/game/vehicles';
import { WORLD_HALF_SIZE } from '@/lib/game/terrain';
import { createInitialModeProgress } from '@/lib/game/modes';
import type { EngineCallbacks } from '@/lib/game/engine';
import { MultiplayerClient } from '@/lib/game/multiplayerClient';
import RapierPhysicsScene, { type OffroadSceneHandle } from './RapierPhysicsScene';
import TitleOverlay from './TitleOverlay';
import HudOverlay from './HudOverlay';
import LobbyModal from './LobbyModal';
import PauseModal from './PauseModal';
import ResultModal from './ResultModal';

const INITIAL_SETTINGS: GameSettings = {
  quality: 'high',
  fov: 68,
  transmission: 'auto',
  muted: false,
  timeOfDay: 15.8, // Golden afternoon light on Mt. Ridgeline
  dayNightCycle: true,
  weather: 'clear',
};

const INITIAL_TELEMETRY: HudTelemetry = {
  speedKmh: 0,
  topSpeedRecordKmh: 0,
  vehicleTopSpeedKmh: VEHICLE_SPECS.pickup.topSpeedKmh,
  rpm: VEHICLE_SPECS.pickup.idleRpm,
  maxRpm: VEHICLE_SPECS.pickup.maxRpm,
  gear: 1,
  awd: true,
  lowRange: false,
  diffLock: false,
  headlights: false,
  handbrake: false,
  boostActive: false,
  boostChargePct: 100,
  wheelCompressions: [0.35, 0.35, 0.35, 0.35],
  winchActive: false,
  winchAvailable: false,
  winchLabel: '',
  fuelPct: 100,
  conditionPct: 100,
  biome: 'forest',
  surface: 'dirt',
  cameraMode: 'chase',
  timeOfDay: INITIAL_SETTINGS.timeOfDay,
  rapierReady: false,
  isFlipped: false,
  x: 0,
  y: 2,
  z: 6,
  headingRad: -0.22,
  modeProgress: createInitialModeProgress('free_roam', null),
  nextWaypoint: null,
  remotePlayers: [],
};

const emptySubscribe = () => () => {};
function useIsClient(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

function detectWebGL(): 'hardware' | 'software' | 'unavailable' {
  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return 'unavailable';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu) ? 'software' : 'hardware';
  } catch {
    return 'unavailable';
  } finally {
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

export default function GameShell() {
  const isClient = useIsClient();
  const graphics = useMemo(() => (isClient ? detectWebGL() : null), [isClient]);
  const isSoftwareGl = graphics === 'software';

  const sceneRef = useRef<OffroadSceneHandle | null>(null);
  const mpRef = useRef<MultiplayerClient | null>(null);
  const autostartAppliedRef = useRef(false);

  const [phase, setPhase] = useState<GamePhase>('title');
  const [vehicleId, setVehicleId] = useState<VehicleId>('pickup');
  const [mode, setMode] = useState<GameMode>('free_roam');
  const [settings, setSettings] = useState<GameSettings>(INITIAL_SETTINGS);
  const renderDpr: number | [number, number] = isSoftwareGl || settings.quality === 'low'
    ? 1
    : settings.quality === 'ultra'
      ? 2.5
      : settings.quality === 'high'
        ? [1.5, 2]
        : 1.2;
  const [telemetry, setTelemetry] = useState<HudTelemetry>(INITIAL_TELEMETRY);
  const [summary, setSummary] = useState<RunSummary | null>(null);

  // Multiplayer UI state
  const [lobbyOpen, setLobbyOpen] = useState(false);
  const [mpConnected, setMpConnected] = useState(false);
  const [room, setRoom] = useState<RoomStatePayload | null>(null);
  const [username, setUsername] = useState('TrailDriver');

  // Keep latest mode/vehicle/lobbyOpen in refs so callbacks never become stale
  const stateRefs = useRef({ phase, vehicleId, mode, lobbyOpen, settings });
  useEffect(() => {
    stateRefs.current = { phase, vehicleId, mode, lobbyOpen, settings };
  }, [phase, vehicleId, mode, lobbyOpen, settings]);

  // Mount Socket.IO multiplayer client ONCE
  useEffect(() => {
    const mp = new MultiplayerClient({
      onConnectionChange: (connected) => setMpConnected(connected),
      onRoomUpdated: (updatedRoom) => {
        setRoom(updatedRoom);
        if (updatedRoom) {
          const environment = { weather: updatedRoom.weather, timeOfDay: updatedRoom.timeOfDay };
          setSettings((prev) => ({ ...prev, ...environment }));
          sceneRef.current?.updateSettings(environment);
        } else {
          sceneRef.current?.clearRemotePlayers();
        }
      },
      onRemoteState: (remoteState) => {
        sceneRef.current?.upsertRemotePlayer(remoteState);
      },
      onRemoteLeft: (playerId) => {
        sceneRef.current?.removeRemotePlayer(playerId);
      },
      onCollisionImpulse: (ix, iz) => {
        sceneRef.current?.applyRemoteCollisionImpulse(ix, iz);
      },
    });
    mpRef.current = mp;
    document.body.dataset.state = 'title';

    return () => {
      mp.dispose();
      mpRef.current = null;
    };
  }, []);

  // Stable callback object passed into @react-three/rapier scene so HUD renders never remount Physics
  const sceneCallbacks = useMemo<EngineCallbacks>(
    () => ({
      onTelemetry: (nextTel) => setTelemetry(nextTel),
      onPhaseChange: (nextPhase) => setPhase(nextPhase),
      onRunComplete: (runSummary) => setSummary(runSummary),
      onEmitNetState: (netState) => mpRef.current?.sendPlayerState(netState),
      onEmitCollision: (targetId, ix, iz) => mpRef.current?.sendCollision(targetId, ix, iz),
      onTimeOfDayChange: (hour) => {
        setSettings((prev) => ({ ...prev, timeOfDay: hour }));
        mpRef.current?.syncEnvironment({ timeOfDay: hour });
      },
    }),
    []
  );

  // Support ?autostart=1&mode=...&vehicle=... once @react-three/rapier Physics scene is ready
  const handleSceneReady = useCallback(() => {
    if (autostartAppliedRef.current) return;
    autostartAppliedRef.current = true;
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      const requestedMode = params.get('mode') as GameMode | null;
      const startMode: GameMode =
        requestedMode && ['free_roam', 'trail_challenge', 'hill_climb', 'recovery'].includes(requestedMode)
          ? requestedMode
          : 'free_roam';
      const requestedVehicle = params.get('vehicle') as VehicleId | null;
      const startVehicle: VehicleId =
        requestedVehicle && ['pickup', 'suv', 'crawler', 'baja', 'rally'].includes(requestedVehicle)
          ? requestedVehicle
          : 'pickup';
      sceneRef.current?.startSession(startMode, startVehicle);
      setMode(startMode);
      setVehicleId(startVehicle);
    }
  }, []);

  const handleStartDriving = useCallback(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    setLobbyOpen(false);
    setSummary(null);
    const { mode: curMode, vehicleId: curVehicle } = stateRefs.current;
    (document.activeElement as HTMLElement | null)?.blur?.();
    scene.startSession(curMode, curVehicle);
  }, []);

  // Title-screen Enter / Space start handshake
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const { phase: curPhase, lobbyOpen: isLobby } = stateRefs.current;
      if (e.repeat || curPhase !== 'title' || isLobby) return;
      if (e.target instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'BUTTON'].includes(e.target.tagName)) {
        return;
      }
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        handleStartDriving();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleStartDriving]);

  const handleSelectVehicle = useCallback((id: VehicleId) => {
    setVehicleId(id);
    sceneRef.current?.setVehicle(id);
    mpRef.current?.syncVehicle(id);
  }, []);

  const handleSelectMode = useCallback((nextMode: GameMode) => {
    setMode(nextMode);
    sceneRef.current?.setGameMode(nextMode);
    mpRef.current?.syncEnvironment({ mode: nextMode });
  }, []);

  const handleUpdateSettings = useCallback((partial: Partial<GameSettings>) => {
    setSettings((prev) => ({ ...prev, ...partial }));
    sceneRef.current?.updateSettings(partial);
    if (partial.weather !== undefined || partial.timeOfDay !== undefined) {
      mpRef.current?.syncEnvironment({
        weather: partial.weather,
        timeOfDay: partial.timeOfDay,
      });
    }
  }, []);

  const handleCycleWeather = useCallback(() => {
    const order: WeatherType[] = ['clear', 'overcast', 'rain'];
    const cur = stateRefs.current.settings.weather;
    const next = order[(order.indexOf(cur) + 1) % order.length];
    handleUpdateSettings({ weather: next });
  }, [handleUpdateSettings]);

  const handleCreateRoom = useCallback(async (name: string) => {
    const mp = mpRef.current;
    if (!mp) return { ok: false, error: 'Multiplayer client unavailable.' };
    const { vehicleId: vId, mode: curMode, settings: curSet } = stateRefs.current;
    const res = await mp.createRoom({
      username: name,
      vehicleId: vId,
      mode: curMode,
      timeOfDay: curSet.timeOfDay,
      weather: curSet.weather,
    });
    return { ok: res.ok, error: res.error };
  }, []);

  const handleJoinRoom = useCallback(async (code: string, name: string) => {
    const mp = mpRef.current;
    if (!mp) return { ok: false, error: 'Multiplayer client unavailable.' };
    const res = await mp.joinRoom({
      code,
      username: name,
      vehicleId: stateRefs.current.vehicleId,
    });
    if (res.ok && res.room) {
      setMode(res.room.mode);
      sceneRef.current?.setGameMode(res.room.mode);
    }
    return { ok: res.ok, error: res.error };
  }, []);

  const handleLeaveRoom = useCallback(() => {
    mpRef.current?.leaveRoom();
    sceneRef.current?.clearRemotePlayers();
  }, []);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#111311]">
      {/* Full-Bleed React Three Fiber Canvas with @react-three/rapier Physics Provider */}
      <div
        data-testid="webgl-canvas-mount"
        className="fixed inset-0 h-full w-full"
      >
        {graphics && graphics !== 'unavailable' && (
          <Canvas
            frameloop={isSoftwareGl ? 'demand' : 'always'}
            dpr={renderDpr}
            shadows={!isSoftwareGl && settings.quality !== 'low' ? 'percentage' : false}
            gl={{
              antialias: !isSoftwareGl,
              powerPreference: 'high-performance',
              toneMapping: THREE.ACESFilmicToneMapping,
              toneMappingExposure: 0.96,
            }}
            camera={{
              fov: INITIAL_SETTINGS.fov,
              near: 0.15,
              far: WORLD_HALF_SIZE * 3,
              position: [6, 5, 16],
            }}
          >
            <Suspense fallback={null}>
              <Physics
                gravity={[0, -9.81, 0]}
                colliders={false}
                timeStep={1 / 60}
                interpolate={false}
                paused={phase === 'paused' || phase === 'gameover'}
              >
                <RapierPhysicsScene
                  ref={sceneRef}
                  initialSettings={INITIAL_SETTINGS}
                  isSoftwareGl={isSoftwareGl}
                  callbacks={sceneCallbacks}
                  onReady={handleSceneReady}
                />
              </Physics>
            </Suspense>
          </Canvas>
        )}
      </div>

      {/* Title Screen Overlay */}
      {phase === 'title' && (
        <TitleOverlay
          selectedVehicle={vehicleId}
          selectedMode={mode}
          activeRoom={room}
          ready={telemetry.rapierReady}
          graphicsUnavailable={graphics === 'unavailable'}
          onSelectVehicle={handleSelectVehicle}
          onSelectMode={handleSelectMode}
          onStartSolo={handleStartDriving}
          onOpenLobby={() => {
            mpRef.current?.connect();
            setLobbyOpen(true);
          }}
        />
      )}

      {/* Active Driving Simulator HUD */}
      {phase === 'playing' && (
        <HudOverlay
          telemetry={telemetry}
          settings={settings}
          room={room}
          onCycleCamera={() => sceneRef.current?.cycleCamera()}
          onToggleAwd={() => sceneRef.current?.toggleAwd()}
          onToggleLowRange={() => sceneRef.current?.toggleLowRange()}
          onToggleDiffLock={() => sceneRef.current?.toggleDiffLock()}
          onToggleHeadlights={() => sceneRef.current?.toggleHeadlights()}
          onToggleWinch={() => sceneRef.current?.toggleWinch()}
          onRecover={() => sceneRef.current?.recoverLocalVehicle()}
          onToggleMute={() => handleUpdateSettings({ muted: !settings.muted })}
          onCycleWeather={handleCycleWeather}
          onCycleTimeOfDay={() => sceneRef.current?.cycleTimeOfDay()}
          onOpenPause={() => sceneRef.current?.setPhase('paused')}
          onOpenLobby={() => {
            mpRef.current?.connect();
            setLobbyOpen(true);
          }}
        />
      )}

      {/* Pause & Settings Modal */}
      <PauseModal
        isOpen={phase === 'paused'}
        settings={settings}
        vehicleId={vehicleId}
        onResume={() => sceneRef.current?.setPhase('playing')}
        onRecover={() => sceneRef.current?.recoverLocalVehicle()}
        onRestartMode={() => sceneRef.current?.resetModeAndVehicle(mode)}
        onChangeVehicle={handleSelectVehicle}
        onUpdateSettings={handleUpdateSettings}
        onReturnToTitle={() => {
          setSummary(null);
          sceneRef.current?.resetModeAndVehicle(mode);
          sceneRef.current?.setPhase('title');
        }}
      />

      {/* Challenge Complete / Victory Summary Modal */}
      {phase === 'gameover' && (
        <ResultModal
          summary={summary}
          onPlayAgain={() => {
            setSummary(null);
            sceneRef.current?.startSession(mode, vehicleId);
          }}
          onFreeRoam={() => {
            setSummary(null);
            setMode('free_roam');
            sceneRef.current?.startSession('free_roam', vehicleId);
          }}
          onReturnToTitle={() => {
            setSummary(null);
            sceneRef.current?.resetModeAndVehicle(mode);
            sceneRef.current?.setPhase('title');
          }}
        />
      )}

      {/* Multiplayer Lobby Modal (accessible from Title or Active HUD) */}
      <LobbyModal
        isOpen={lobbyOpen}
        connected={mpConnected}
        room={room}
        username={username}
        vehicleId={vehicleId}
        mode={mode}
        weather={settings.weather}
        onUsernameChange={setUsername}
        onCreateRoom={handleCreateRoom}
        onJoinRoom={handleJoinRoom}
        onLeaveRoom={handleLeaveRoom}
        onChangeWeather={(w) => handleUpdateSettings({ weather: w })}
        onEnterWorld={() => {
          setLobbyOpen(false);
          if (phase !== 'playing') {
            handleStartDriving();
          }
        }}
        onClose={() => setLobbyOpen(false)}
      />
    </main>
  );
}
