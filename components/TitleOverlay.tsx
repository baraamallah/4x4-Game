'use client';

import { Users, Play } from 'lucide-react';
import type { GameMode, RoomStatePayload, VehicleId } from '@/lib/game/types';
import { VEHICLE_LIST, VEHICLE_SPECS } from '@/lib/game/vehicles';
import { WORLD_HALF_SIZE } from '@/lib/game/terrain';

interface TitleOverlayProps {
  selectedVehicle: VehicleId;
  selectedMode: GameMode;
  activeRoom: RoomStatePayload | null;
  ready: boolean;
  graphicsUnavailable: boolean;
  onSelectVehicle: (id: VehicleId) => void;
  onSelectMode: (mode: GameMode) => void;
  onStartSolo: () => void;
  onOpenLobby: () => void;
}

const MODE_OPTIONS: { id: GameMode; label: string; detail: string }[] = [
  { id: 'free_roam', label: 'Free Roam', detail: `${WORLD_HALF_SIZE * 2}m map & Salt Flats` },
  { id: 'trail_challenge', label: 'Trail Challenge', detail: '8 timed checkpoints' },
  { id: 'hill_climb', label: 'Hill Climb', detail: 'Mt. Ridgeline ascent' },
  { id: 'recovery', label: 'Recovery', detail: 'Swamp winch rescue' },
];

export default function TitleOverlay({
  selectedVehicle,
  selectedMode,
  activeRoom,
  ready,
  graphicsUnavailable,
  onSelectVehicle,
  onSelectMode,
  onStartSolo,
  onOpenLobby,
}: TitleOverlayProps) {
  const currentSpec = VEHICLE_SPECS[selectedVehicle];

  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between">
      {/* Measured contrast scrim on left third only, leaving 3D vehicle & mountain vista crisp on center-right */}
      <div
        className="pointer-events-none absolute inset-y-0 left-0 w-[570px] max-w-[92vw]"
        style={{
          background:
            'linear-gradient(90deg, rgba(14,16,14,0.93) 0%, rgba(14,16,14,0.78) 64%, rgba(14,16,14,0) 100%)',
        }}
      />

      {/* Left-third Title Lockup & Launch Controls */}
      <div className="pointer-events-auto relative z-10 flex w-full max-w-[456px] flex-col gap-4 px-7 pt-7 sm:px-9 sm:pt-8">
        {/* Bespoke inline SVG off-road crest & wordmark lockup */}
        <div className="flex flex-col gap-1">
          <svg
            viewBox="0 0 340 72"
            className="h-[60px] w-[295px] max-w-full"
            role="img"
            aria-label="Ridgeline 4x4"
          >
            <path
              d="M4 22 L28 6 L44 17 L64 3 L88 22"
              fill="none"
              stroke="#e2922c"
              strokeWidth="2.5"
              strokeLinejoin="miter"
            />
            <line x1="96" y1="15" x2="332" y2="15" stroke="#f2efe8" strokeOpacity="0.22" strokeWidth="1" />
            <text
              x="4"
              y="58"
              fill="#f2efe8"
              fontFamily="var(--font-display), sans-serif"
              fontWeight="700"
              fontSize="40"
              letterSpacing="2.5"
            >
              RIDGELINE
            </text>
            <rect x="242" y="27" width="84" height="33" fill="#e2922c" />
            <text
              x="284"
              y="51"
              textAnchor="middle"
              fill="#141614"
              fontFamily="var(--font-display), sans-serif"
              fontWeight="700"
              fontSize="24"
              letterSpacing="1"
            >
              4×4
            </text>
          </svg>
          <p className="text-xs text-[#c7c2b4]">
            Rapier 3D off-road simulator · 5 vehicles · Open-world trails &amp; Salt Flats
          </p>
        </div>

        {/* 5-Vehicle Garage Selection */}
        <section aria-label="Select off-road vehicle" className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between text-xs font-medium text-[#a9a496]">
            <span>Vehicle Garage ({VEHICLE_LIST.length})</span>
            <span className="font-mono tabular-nums text-[#e2922c]">
              {currentSpec.category} · {currentSpec.topSpeedKmh} km/h
            </span>
          </div>
          <div className="grid grid-cols-5 gap-1">
            {VEHICLE_LIST.map((v) => {
              const active = v.id === selectedVehicle;
              return (
                <button
                  key={v.id}
                  type="button"
                  data-vehicle={v.id}
                  onClick={() => onSelectVehicle(v.id)}
                  className={`flex flex-col items-start gap-1 border px-2 py-2 text-left transition-colors ${
                    active
                      ? 'border-[#e2922c] bg-[#242822] text-[#f2efe8]'
                      : 'border-[#f2efe8]/15 bg-[#151815]/90 text-[#b7b2a4] hover:border-[#f2efe8]/35 hover:text-[#f2efe8]'
                  }`}
                >
                  <span className="flex w-full items-center gap-1 text-[11px] font-semibold">
                    <span
                      className="inline-block h-2 w-2 shrink-0 border border-black/40"
                      style={{ backgroundColor: v.paintHex }}
                    />
                    <span className="truncate">{v.shortName}</span>
                  </span>
                  <span className="font-mono text-[10px] tabular-nums text-[#9b9689] whitespace-nowrap">
                    {v.topSpeedKmh} km/h
                  </span>
                </button>
              );
            })}
          </div>

          {/* Compact Vehicle Spec Strip */}
          <div className="border border-[#f2efe8]/12 bg-[#161916]/95 px-3 py-2.5">
            <div className="mb-1.5 flex items-baseline justify-between gap-2">
              <span className="font-display text-sm font-semibold text-[#f2efe8]">
                {currentSpec.name}
              </span>
              <span className="font-mono text-[11px] tabular-nums text-[#a9a496] whitespace-nowrap">
                {currentSpec.massKg} kg · {currentSpec.maxTorqueNm} Nm · {currentSpec.topSpeedKmh} km/h
              </span>
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[11px]">
              {(
                [
                  ['Torque', currentSpec.stats.torque],
                  ['Suspension', currentSpec.stats.suspension],
                  ['Mud Grip', currentSpec.stats.mudGrip],
                  ['Top Speed', currentSpec.stats.topSpeed],
                ] as const
              ).map(([label, val]) => (
                <div key={label} className="flex flex-col gap-0.5">
                  <div className="flex justify-between text-[#a9a496]">
                    <span>{label}</span>
                    <span className="font-mono tabular-nums text-[#f2efe8]">{val}</span>
                  </div>
                  <div className="h-1 w-full bg-[#2a2e29]">
                    <div className="h-full bg-[#e2922c]" style={{ width: `${val}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Game Mode Selection */}
        <section aria-label="Select game mode" className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-[#a9a496]">Mode</span>
          <div className="grid grid-cols-2 gap-1.5">
            {MODE_OPTIONS.map((m) => {
              const active = m.id === selectedMode;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onSelectMode(m.id)}
                  className={`flex flex-col items-start border px-3 py-2 text-left transition-colors ${
                    active
                      ? 'border-[#e2922c] bg-[#222520] text-[#f2efe8]'
                      : 'border-[#f2efe8]/15 bg-[#151815]/90 text-[#b7b2a4] hover:border-[#f2efe8]/35 hover:text-[#f2efe8]'
                  }`}
                >
                  <span className="text-xs font-semibold whitespace-nowrap">{m.label}</span>
                  <span className="text-[11px] text-[#9b9689]">{m.detail}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Primary Launch Actions */}
        <div className="flex flex-col gap-2 pt-0.5">
          <button
            type="button"
            data-start="true"
            disabled={!ready}
            onClick={onStartSolo}
            className="flex h-11 w-full items-center justify-center gap-2.5 bg-[#e2922c] px-5 font-display text-base font-bold tracking-wide text-[#131512] transition-colors hover:bg-[#ef9f39] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f2efe8] disabled:opacity-60"
          >
            <Play className="h-4 w-4 fill-current" />
            <span>{graphicsUnavailable ? 'WebGL 2 required' : !ready ? 'Loading terrain…' : activeRoom ? `Drive in Room ${activeRoom.code}` : 'Start Driving'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenLobby}
            className="flex h-10 w-full items-center justify-center gap-2 border border-[#f2efe8]/25 bg-[#181b18]/95 px-5 text-sm font-semibold text-[#f2efe8] transition-colors hover:border-[#e2922c] hover:bg-[#222621]"
          >
            <Users className="h-4 w-4 text-[#e2922c]" />
            <span>
              {activeRoom
                ? `Multiplayer Room (${activeRoom.players.length}/4)`
                : 'Multiplayer Lobby (2–4 Players)'}
            </span>
          </button>
        </div>
      </div>

      {/* Single flat borderless control-hint line at bottom safe margin */}
      <div
        className="relative z-10 px-14 pb-4 pt-6 sm:px-16"
        style={{
          background: 'linear-gradient(0deg, rgba(12,14,12,0.82) 0%, rgba(12,14,12,0) 100%)',
        }}
      >
        <p className="font-mono text-xs tracking-wide text-[#e8e3d6]/90 drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)]">
          WASD Drive · Shift/B Boost · Space Handbrake · C Camera · N Time · F 4WD · G Low-Range · L Lights · T Winch · R Recover · Esc Pause
        </p>
      </div>
    </div>
  );
}
