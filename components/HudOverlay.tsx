'use client';

import {
  Camera,
  Volume2,
  VolumeX,
  Pause,
  Users,
  CloudRain,
  Sun,
  Moon,
  Sunrise,
  Cloud,
  RotateCcw,
  Zap,
} from 'lucide-react';
import type {
  GameSettings,
  HudTelemetry,
  RoomStatePayload,
  WeatherType,
} from '@/lib/game/types';
import Minimap from './Minimap';

interface HudOverlayProps {
  telemetry: HudTelemetry;
  settings: GameSettings;
  room: RoomStatePayload | null;
  onCycleCamera: () => void;
  onToggleAwd: () => void;
  onToggleLowRange: () => void;
  onToggleDiffLock: () => void;
  onToggleHeadlights: () => void;
  onToggleWinch: () => void;
  onRecover: () => void;
  onToggleMute: () => void;
  onCycleWeather: () => void;
  onCycleTimeOfDay: () => void;
  onOpenPause: () => void;
  onOpenLobby: () => void;
}

function formatTimer(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const tenth = Math.floor((sec % 1) * 10);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${tenth}`;
}

function formatClock(hourVal: number): { clock: string; label: string; isNight: boolean; isDawnDusk: boolean } {
  const norm = ((hourVal % 24) + 24) % 24;
  const h = Math.floor(norm);
  const m = Math.floor((norm - h) * 60);
  const clock = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  if (norm >= 20 || norm < 5.2) return { clock, label: 'Night', isNight: true, isDawnDusk: false };
  if (norm < 8.5) return { clock, label: 'Dawn', isNight: false, isDawnDusk: true };
  if (norm < 15.2) return { clock, label: 'Noon', isNight: false, isDawnDusk: false };
  if (norm < 18.2) return { clock, label: 'Golden', isNight: false, isDawnDusk: true };
  return { clock, label: 'Dusk', isNight: false, isDawnDusk: true };
}

export default function HudOverlay({
  telemetry,
  settings,
  room,
  onCycleCamera,
  onToggleAwd,
  onToggleLowRange,
  onToggleDiffLock,
  onToggleHeadlights,
  onToggleWinch,
  onRecover,
  onToggleMute,
  onCycleWeather,
  onCycleTimeOfDay,
  onOpenPause,
  onOpenLobby,
}: HudOverlayProps) {
  const gearLabel =
    telemetry.gear === -1 ? 'R' : telemetry.gear === 0 ? 'N' : String(telemetry.gear);

  const rpmRatio = Math.max(0, Math.min(1, telemetry.rpm / telemetry.maxRpm));
  const arcTotal = 215;
  const arcOffset = arcTotal * (1 - rpmRatio);

  const distToWp = telemetry.nextWaypoint
    ? Math.round(
        Math.hypot(telemetry.nextWaypoint.x - telemetry.x, telemetry.nextWaypoint.z - telemetry.z)
      )
    : null;

  const WeatherIcon =
    settings.weather === 'rain' ? CloudRain : settings.weather === 'overcast' ? Cloud : Sun;

  const weatherLabels: Record<WeatherType, string> = {
    clear: 'Clear',
    overcast: 'Overcast',
    rain: 'Storm',
  };

  const clockInfo = formatClock(telemetry.timeOfDay);
  const TimeIcon = clockInfo.isNight ? Moon : clockInfo.isDawnDusk ? Sunrise : Sun;

  const mp = telemetry.modeProgress;
  const wheelLabels = ['FL', 'FR', 'RL', 'RR'] as const;

  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-4 sm:p-5">
      {/* Top Row: Minimap (left) | Mode Objective (center) | Utility Controls (right) */}
      <div className="flex items-start justify-between gap-4">
        {/* Top-Left: Terrain Minimap + Biome/Surface Readout */}
        <div className="flex flex-col gap-1.5">
          <Minimap
            x={telemetry.x}
            z={telemetry.z}
            headingRad={telemetry.headingRad}
            nextWaypoint={telemetry.nextWaypoint}
            remotePlayers={telemetry.remotePlayers}
          />
          <div className="flex items-center gap-2 border border-[#f2efe8]/14 bg-[#141714]/90 px-2.5 py-1 text-xs text-[#d9d4c7]">
            <span className="capitalize font-semibold text-[#f2efe8]">{telemetry.biome}</span>
            <span aria-hidden="true" className="text-[#8a867b]">·</span>
            <span className="capitalize text-[#e2922c]">{telemetry.surface}</span>
            <span aria-hidden="true" className="text-[#8a867b]">·</span>
            <span className="font-mono tabular-nums text-[#b7b2a4]">{Math.round(telemetry.y)}m</span>
          </div>
        </div>

        {/* Top-Center: Active Challenge / Objective Telemetry (hidden in Free Roam) */}
        {mp.mode !== 'free_roam' && (
          <div
            data-testid="mode-hud"
            className="flex flex-col items-center border border-[#f2efe8]/16 bg-[#141714]/92 px-5 py-2 text-center shadow-lg"
          >
            <div className="flex items-center gap-4 font-mono text-sm tabular-nums text-[#f2efe8]">
              {mp.mode === 'trail_challenge' && (
                <span>
                  CP <strong className="text-[#e2922c]">{Math.min(mp.checkpointIndex + 1, mp.totalCheckpoints)}/{mp.totalCheckpoints}</strong>
                </span>
              )}
              {mp.mode === 'hill_climb' && (
                <span>
                  ALT <strong className="text-[#e2922c]">{Math.round(mp.altitudeM)}m</strong> / {Math.round(mp.targetAltitudeM)}m
                </span>
              )}
              {mp.mode === 'recovery' && (
                <span>
                  {mp.recoveryAttached ? (
                    <strong className="text-[#5bb87c]">TOWING RIG · {Math.round(mp.recoveryDistanceM)}m TO PAD</strong>
                  ) : (
                    <strong className="text-[#e2922c]">LOCATE STRANDED 4×4</strong>
                  )}
                </span>
              )}
              <span aria-hidden="true" className="text-[#6f6c63]">|</span>
              <span>{formatTimer(mp.elapsedSec)}</span>
              {mp.penalties > 0 && (
                <>
                  <span aria-hidden="true" className="text-[#6f6c63]">|</span>
                  <span className="text-[#e0635a]">+{mp.penalties * 5}s</span>
                </>
              )}
            </div>
            {telemetry.nextWaypoint && distToWp !== null && (
              <div className="mt-0.5 text-xs text-[#c7c2b4]">
                {telemetry.nextWaypoint.label} ·{' '}
                <span className="font-mono tabular-nums text-[#f2efe8]">{distToWp}m</span>
              </div>
            )}
          </div>
        )}

        {/* Top-Right: Compact Utility Icon Buttons (Clock/Time, Camera, Weather, Room, Audio, Pause) */}
        <div className="pointer-events-auto flex flex-col items-end gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              tabIndex={-1}
              data-testid="hud-time-btn"
              onClick={(e) => {
                e.currentTarget.blur();
                onCycleTimeOfDay();
              }}
              aria-label={`Time of day: ${clockInfo.clock} ${clockInfo.label}`}
              title="Cycle Time of Day (N)"
              className="flex h-9 items-center gap-1.5 border border-[#f2efe8]/18 bg-[#141714]/92 px-2.5 text-xs font-medium text-[#f2efe8] hover:border-[#e2922c]"
            >
              <TimeIcon className="h-3.5 w-3.5 text-[#e2922c]" />
              <span className="font-mono tabular-nums whitespace-nowrap">{clockInfo.clock}</span>
              <span className="text-[#b7b2a4] whitespace-nowrap">{clockInfo.label}</span>
            </button>

            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onCycleCamera();
              }}
              aria-label={`Camera view: ${telemetry.cameraMode}`}
              title="Cycle Camera (C)"
              className="flex h-9 items-center gap-1.5 border border-[#f2efe8]/18 bg-[#141714]/92 px-2.5 text-xs font-medium text-[#f2efe8] hover:border-[#e2922c]"
            >
              <Camera className="h-3.5 w-3.5 text-[#e2922c]" />
              <span className="capitalize whitespace-nowrap">{telemetry.cameraMode}</span>
            </button>

            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onCycleWeather();
              }}
              aria-label={`Weather: ${weatherLabels[settings.weather]}`}
              title="Cycle Weather"
              className="flex h-9 items-center gap-1.5 border border-[#f2efe8]/18 bg-[#141714]/92 px-2.5 text-xs font-medium text-[#f2efe8] hover:border-[#e2922c]"
            >
              <WeatherIcon className="h-3.5 w-3.5 text-[#e2922c]" />
              <span className="whitespace-nowrap">{weatherLabels[settings.weather]}</span>
            </button>

            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onOpenLobby();
              }}
              aria-label="Multiplayer room"
              title="Multiplayer Room"
              className="flex h-9 items-center gap-1.5 border border-[#f2efe8]/18 bg-[#141714]/92 px-2.5 text-xs font-medium text-[#f2efe8] hover:border-[#e2922c]"
            >
              <Users className="h-3.5 w-3.5 text-[#e2922c]" />
              <span className="font-mono tabular-nums whitespace-nowrap">
                {room ? `${room.code} (${room.players.length}/4)` : 'Solo'}
              </span>
            </button>

            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleMute();
              }}
              aria-label={settings.muted ? 'Unmute audio' : 'Mute audio'}
              title="Toggle Mute (M)"
              className="flex h-9 w-9 items-center justify-center border border-[#f2efe8]/18 bg-[#141714]/92 text-[#f2efe8] hover:border-[#e2922c]"
            >
              {settings.muted ? <VolumeX className="h-4 w-4 text-[#b7b2a4]" /> : <Volume2 className="h-4 w-4" />}
            </button>

            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onOpenPause();
              }}
              aria-label="Pause and settings"
              title="Pause (Esc)"
              className="flex h-9 w-9 items-center justify-center border border-[#f2efe8]/18 bg-[#141714]/92 text-[#f2efe8] hover:border-[#e2922c]"
            >
              <Pause className="h-4 w-4" />
            </button>
          </div>

          {room && room.players.length > 0 && (
            <div className="border border-[#f2efe8]/14 bg-[#141714]/90 px-3 py-1.5 text-xs text-[#c7c2b4]">
              <div className="mb-1 text-[10px] font-semibold tracking-wider text-[#9b9689] uppercase">
                Convoy · {room.code}
              </div>
              <div className="flex flex-col gap-0.5">
                {room.players.map((p) => (
                  <div key={p.id} className="flex items-center justify-between gap-4">
                    <span className="text-[#f2efe8]">{p.username}</span>
                    <span className="text-[11px] text-[#9b9689] capitalize">{p.vehicleId}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Row: Contextual Prompts (left) | Rugged Instrument Cluster (right) */}
      <div className="flex items-end justify-between gap-4">
        <div className="pointer-events-auto flex flex-col gap-2 pl-11">
          {telemetry.isFlipped && (
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onRecover();
              }}
              className="flex items-center gap-2 border border-[#e0635a] bg-[#2a1514]/95 px-3.5 py-2 text-xs font-semibold text-[#f7c9c6] hover:bg-[#3a1c1a]"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Vehicle Rolled Over — Press R to Recover</span>
            </button>
          )}

          {(telemetry.winchAvailable || telemetry.winchActive) && (
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleWinch();
              }}
              className={`border px-3.5 py-2 text-left text-xs font-semibold ${
                telemetry.winchActive
                  ? 'border-[#e2922c] bg-[#291f13]/95 text-[#f2efe8]'
                  : 'border-[#f2efe8]/25 bg-[#141714]/92 text-[#d9d4c7] hover:border-[#e2922c]'
              }`}
            >
              {telemetry.winchActive
                ? 'Winch Attached — Hold Shift/Y to Reel · Press T to Detach'
                : `Winch Available (${telemetry.winchLabel}) — Press T to Attach`}
            </button>
          )}
        </div>

        {/* Bottom-Right: Live 4-Wheel Suspension Travel + Drivetrain/Boost + Tachometer/Speedometer */}
        <div className="pointer-events-auto flex items-end gap-2">
          {/* Compact 4-Wheel Suspension Travel Monitor */}
          <div
            data-testid="suspension-monitor"
            className="hidden flex-col justify-between border border-[#f2efe8]/16 bg-[#141714]/94 px-2.5 py-2 sm:flex"
            style={{ height: 140 }}
          >
            <span className="font-mono text-[9px] font-bold tracking-wider text-[#9b9689] uppercase text-center">
              SUSP
            </span>
            <div className="flex items-end gap-1.5 pt-1">
              {wheelLabels.map((lbl, idx) => {
                const pct = Math.round(Math.max(4, Math.min(100, telemetry.wheelCompressions[idx] * 100)));
                const highLoad = pct > 76;
                return (
                  <div key={lbl} className="flex flex-col items-center gap-1">
                    <div className="relative h-[82px] w-2.5 bg-[#262a25]">
                      <div
                        className={`absolute inset-x-0 bottom-0 transition-[height] duration-75 ${
                          highLoad ? 'bg-[#e0635a]' : 'bg-[#e2922c]'
                        }`}
                        style={{ height: `${pct}%` }}
                      />
                    </div>
                    <span className="font-mono text-[9px] text-[#a9a496]">{lbl}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Drivetrain Switches + Boost / Fuel / Condition Bars */}
          <div className="flex flex-col gap-1.5 border border-[#f2efe8]/16 bg-[#141714]/94 p-2.5">
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onToggleAwd();
                }}
                aria-label="Toggle 4WD mode"
                className={`border px-2 py-1 font-mono text-[11px] font-bold tracking-wide whitespace-nowrap ${
                  telemetry.awd
                    ? 'border-[#e2922c] bg-[#2c2114] text-[#e2922c]'
                    : 'border-[#f2efe8]/15 bg-[#1a1d1a] text-[#8d897f]'
                }`}
              >
                {telemetry.awd ? '4WD [F]' : '2WD [F]'}
              </button>

              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onToggleLowRange();
                }}
                aria-label="Toggle low-range gearbox"
                className={`border px-2 py-1 font-mono text-[11px] font-bold tracking-wide whitespace-nowrap ${
                  telemetry.lowRange
                    ? 'border-[#e2922c] bg-[#2c2114] text-[#e2922c]'
                    : 'border-[#f2efe8]/15 bg-[#1a1d1a] text-[#8d897f]'
                }`}
              >
                {telemetry.lowRange ? 'LOW [G]' : 'HIGH [G]'}
              </button>

              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onToggleDiffLock();
                }}
                aria-label="Toggle differential lock"
                className={`border px-2 py-1 font-mono text-[11px] font-bold tracking-wide whitespace-nowrap ${
                  telemetry.diffLock || telemetry.lowRange
                    ? 'border-[#e2922c] bg-[#2c2114] text-[#e2922c]'
                    : 'border-[#f2efe8]/15 bg-[#1a1d1a] text-[#8d897f]'
                }`}
              >
                DIFF [V]
              </button>

              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onToggleHeadlights();
                }}
                aria-label="Toggle headlights"
                className={`border px-2 py-1 font-mono text-[11px] font-bold tracking-wide whitespace-nowrap ${
                  telemetry.headlights
                    ? 'border-[#f2d68a] bg-[#2a2719] text-[#f2d68a]'
                    : 'border-[#f2efe8]/15 bg-[#1a1d1a] text-[#8d897f]'
                }`}
              >
                LAMP [L]
              </button>
            </div>

            {/* Boost, Fuel & Vehicle Condition Bars */}
            <div className="flex flex-col gap-1 pt-0.5">
              <div className="flex flex-col gap-0.5">
                <div className="flex items-center justify-between font-mono text-[10px] tabular-nums text-[#a9a496]">
                  <span className="flex items-center gap-1">
                    <Zap className={`h-2.5 w-2.5 ${telemetry.boostActive ? 'text-[#f4b942]' : 'text-[#9b9689]'}`} />
                    <span>BOOST [B]</span>
                  </span>
                  <span className={telemetry.boostActive ? 'text-[#f4b942] font-bold' : 'text-[#f2efe8]'}>
                    {telemetry.boostChargePct}%
                  </span>
                </div>
                <div className="h-1.5 w-full bg-[#262a25]">
                  <div
                    className={telemetry.boostActive ? 'h-full bg-[#f4b942]' : 'h-full bg-[#4da8c9]'}
                    style={{ width: `${telemetry.boostChargePct}%` }}
                  />
                </div>
              </div>

              <div className="flex flex-col gap-0.5">
                <div className="flex justify-between font-mono text-[10px] tabular-nums text-[#a9a496]">
                  <span>FUEL</span>
                  <span className={telemetry.fuelPct < 20 ? 'text-[#e0635a]' : 'text-[#f2efe8]'}>
                    {telemetry.fuelPct}%
                  </span>
                </div>
                <div className="h-1.5 w-full bg-[#262a25]">
                  <div
                    className={telemetry.fuelPct < 20 ? 'h-full bg-[#e0635a]' : 'h-full bg-[#d8a142]'}
                    style={{ width: `${telemetry.fuelPct}%` }}
                  />
                </div>
              </div>

              <div className="flex flex-col gap-0.5">
                <div className="flex justify-between font-mono text-[10px] tabular-nums text-[#a9a496]">
                  <span>CONDITION</span>
                  <span className={telemetry.conditionPct < 45 ? 'text-[#e0635a]' : 'text-[#f2efe8]'}>
                    {telemetry.conditionPct}%
                  </span>
                </div>
                <div className="h-1.5 w-full bg-[#262a25]">
                  <div
                    className={telemetry.conditionPct < 45 ? 'h-full bg-[#e0635a]' : 'h-full bg-[#5bb87c]'}
                    style={{ width: `${telemetry.conditionPct}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Analog-Style SVG Tachometer + Digital Speedometer, Peak Top Speed & Gear Gauge */}
          <div
            data-testid="speedometer-cluster"
            className="relative flex h-[140px] w-[150px] flex-col items-center justify-center border border-[#f2efe8]/18 bg-[#141714]/94"
          >
            <svg viewBox="0 0 130 120" className="h-[118px] w-[130px]" aria-hidden="true">
              <path
                d="M 22 96 A 50 50 0 1 1 108 96"
                fill="none"
                stroke="#2a2e29"
                strokeWidth="8"
                strokeLinecap="butt"
              />
              <path
                d="M 103 45 A 50 50 0 0 1 108 96"
                fill="none"
                stroke="#7a2420"
                strokeWidth="8"
                strokeLinecap="butt"
              />
              <path
                d="M 22 96 A 50 50 0 1 1 108 96"
                fill="none"
                stroke={telemetry.boostActive ? '#f4b942' : rpmRatio > 0.84 ? '#e05246' : '#e2922c'}
                strokeWidth="8"
                strokeDasharray={arcTotal}
                strokeDashoffset={arcOffset}
                strokeLinecap="butt"
              />
            </svg>

            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center pt-1.5">
              <span
                data-testid="hud-speed"
                className="font-display text-3xl font-bold leading-none tabular-nums text-[#f2efe8]"
              >
                {telemetry.speedKmh}
              </span>
              <span className="mt-0.5 font-mono text-[9px] tracking-widest text-[#9b9689]">
                KM/H · MAX {telemetry.topSpeedRecordKmh}
              </span>
              <div className="mt-1.5 flex items-center gap-2 font-mono text-xs tabular-nums">
                <span className="border border-[#e2922c]/60 bg-[#261e12] px-1.5 py-0.5 font-bold text-[#e2922c]">
                  {gearLabel}
                </span>
                <span className="text-[11px] text-[#b7b2a4]">{telemetry.rpm}</span>
              </div>
            </div>
            {telemetry.handbrake && (
              <span className="absolute bottom-1 right-1.5 font-mono text-[9px] font-bold text-[#e0635a]">
                BRK
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
