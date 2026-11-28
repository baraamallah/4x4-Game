'use client';

import { useState } from 'react';
import { Play, RotateCcw, Home, Sliders, Keyboard } from 'lucide-react';
import type {
  GameSettings,
  GraphicsQuality,
  TransmissionMode,
  VehicleId,
  WeatherType,
} from '@/lib/game/types';
import { VEHICLE_LIST } from '@/lib/game/vehicles';
import { TIME_OF_DAY_PRESETS } from '@/lib/game/engine';

interface PauseModalProps {
  isOpen: boolean;
  settings: GameSettings;
  vehicleId: VehicleId;
  onResume: () => void;
  onRecover: () => void;
  onRestartMode: () => void;
  onChangeVehicle: (id: VehicleId) => void;
  onUpdateSettings: (partial: Partial<GameSettings>) => void;
  onReturnToTitle: () => void;
}

export default function PauseModal({
  isOpen,
  settings,
  vehicleId,
  onResume,
  onRecover,
  onRestartMode,
  onChangeVehicle,
  onUpdateSettings,
  onReturnToTitle,
}: PauseModalProps) {
  const [tab, setTab] = useState<'settings' | 'controls'>('settings');

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/72 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pause-modal-title"
    >
      <div className="w-full max-w-[580px] border border-[#f2efe8]/20 bg-[#161916] p-6 text-[#f2efe8] shadow-2xl">
        <div className="mb-4 flex items-center justify-between border-b border-[#f2efe8]/12 pb-3">
          <h2 id="pause-modal-title" className="font-display text-xl font-bold tracking-wide">
            Paused
          </h2>
          <div className="flex gap-1">
            <button
              type="button"
              onClick={() => setTab('settings')}
              className={`flex items-center gap-1.5 border px-3 py-1.5 text-xs font-medium ${
                tab === 'settings'
                  ? 'border-[#e2922c] bg-[#2a2318] text-[#e2922c]'
                  : 'border-[#f2efe8]/15 bg-[#111411] text-[#b7b2a4] hover:text-[#f2efe8]'
              }`}
            >
              <Sliders className="h-3.5 w-3.5" />
              <span>Settings</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('controls')}
              className={`flex items-center gap-1.5 border px-3 py-1.5 text-xs font-medium ${
                tab === 'controls'
                  ? 'border-[#e2922c] bg-[#2a2318] text-[#e2922c]'
                  : 'border-[#f2efe8]/15 bg-[#111411] text-[#b7b2a4] hover:text-[#f2efe8]'
              }`}
            >
              <Keyboard className="h-3.5 w-3.5" />
              <span>Controls</span>
            </button>
          </div>
        </div>

        {tab === 'settings' ? (
          <div className="flex flex-col gap-3.5 text-xs">
            {/* Switch Vehicle (all 5 vehicles) */}
            <div className="flex flex-col gap-1.5">
              <span className="font-medium text-[#a9a496]">Active Vehicle</span>
              <div className="grid grid-cols-5 gap-1">
                {VEHICLE_LIST.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => onChangeVehicle(v.id)}
                    className={`flex flex-col border px-2 py-1.5 text-left font-medium ${
                      vehicleId === v.id
                        ? 'border-[#e2922c] bg-[#272117] text-[#f2efe8]'
                        : 'border-[#f2efe8]/15 bg-[#111411] text-[#b7b2a4] hover:text-[#f2efe8]'
                    }`}
                  >
                    <span className="truncate text-[11px]">{v.shortName}</span>
                    <span className="font-mono text-[10px] text-[#9b9689]">{v.topSpeedKmh}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Graphics Quality */}
            <div className="flex items-center justify-between gap-4">
              <span className="font-medium text-[#a9a496]">Graphics Quality</span>
              <div className="flex gap-1">
                {(['low', 'medium', 'high', 'ultra'] as GraphicsQuality[]).map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => onUpdateSettings({ quality: q })}
                    className={`border px-2.5 py-1.5 capitalize ${
                      settings.quality === q
                        ? 'border-[#e2922c] bg-[#2a2318] text-[#e2922c]'
                        : 'border-[#f2efe8]/15 bg-[#111411] text-[#b7b2a4] hover:text-[#f2efe8]'
                    }`}
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>

            {/* Transmission Mode */}
            <div className="flex items-center justify-between gap-4">
              <span className="font-medium text-[#a9a496]">Transmission</span>
              <div className="flex gap-1">
                {(['auto', 'manual'] as TransmissionMode[]).map((tr) => (
                  <button
                    key={tr}
                    type="button"
                    onClick={() => onUpdateSettings({ transmission: tr })}
                    className={`border px-3 py-1.5 capitalize ${
                      settings.transmission === tr
                        ? 'border-[#e2922c] bg-[#2a2318] text-[#e2922c]'
                        : 'border-[#f2efe8]/15 bg-[#111411] text-[#b7b2a4] hover:text-[#f2efe8]'
                    }`}
                  >
                    {tr === 'auto' ? 'Automatic' : 'Manual (Q/E)'}
                  </button>
                ))}
              </div>
            </div>

            {/* Weather */}
            <div className="flex items-center justify-between gap-4">
              <span className="font-medium text-[#a9a496]">Weather</span>
              <div className="flex gap-1">
                {(['clear', 'overcast', 'rain'] as WeatherType[]).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => onUpdateSettings({ weather: w })}
                    className={`border px-3 py-1.5 capitalize ${
                      settings.weather === w
                        ? 'border-[#e2922c] bg-[#2a2318] text-[#e2922c]'
                        : 'border-[#f2efe8]/15 bg-[#111411] text-[#b7b2a4] hover:text-[#f2efe8]'
                    }`}
                  >
                    {w}
                  </button>
                ))}
              </div>
            </div>

            {/* Field of View */}
            <div className="flex flex-col gap-1">
              <div className="flex justify-between text-[#a9a496]">
                <label htmlFor="fov-slider">Camera Field of View</label>
                <span className="font-mono tabular-nums text-[#f2efe8]">{settings.fov}°</span>
              </div>
              <input
                id="fov-slider"
                type="range"
                min={55}
                max={95}
                step={1}
                value={settings.fov}
                onChange={(e) => onUpdateSettings({ fov: Number(e.target.value) })}
                className="sim-range w-full"
              />
            </div>

            {/* Time of Day + Quick Presets */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-[#a9a496]">
                <label htmlFor="time-slider">Time of Day</label>
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1.5 text-[11px] text-[#c7c2b4]">
                    <input
                      type="checkbox"
                      checked={settings.dayNightCycle}
                      onChange={(e) => onUpdateSettings({ dayNightCycle: e.target.checked })}
                    />
                    <span>Cycle</span>
                  </label>
                  <span className="font-mono tabular-nums text-[#f2efe8]">
                    {String(Math.floor(settings.timeOfDay)).padStart(2, '0')}:
                    {String(Math.floor((settings.timeOfDay % 1) * 60)).padStart(2, '0')}
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-5 gap-1">
                {TIME_OF_DAY_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => onUpdateSettings({ timeOfDay: preset.hour })}
                    className={`border px-2 py-1 text-[11px] ${
                      Math.abs(settings.timeOfDay - preset.hour) < 1.1
                        ? 'border-[#e2922c] bg-[#2a2318] text-[#e2922c]'
                        : 'border-[#f2efe8]/15 bg-[#111411] text-[#b7b2a4] hover:text-[#f2efe8]'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <input
                id="time-slider"
                type="range"
                min={0}
                max={23.9}
                step={0.1}
                value={settings.timeOfDay}
                onChange={(e) => onUpdateSettings({ timeOfDay: Number(e.target.value) })}
                className="sim-range w-full"
              />
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-x-6 gap-y-2 border border-[#f2efe8]/12 bg-[#111411] p-4 text-xs">
            {[
              ['W / S or Arrows', 'Accelerate / Brake & Reverse'],
              ['A / D or Arrows', 'Steer Left / Right'],
              ['Shift / B', 'Turbo Overdrive Boost'],
              ['Space', 'Handbrake'],
              ['C', 'Switch Camera (Chase / Hood / Interior / Free)'],
              ['N', 'Cycle Time of Day (Dawn → Night)'],
              ['F', 'Toggle 4WD / 2WD'],
              ['G', 'Toggle Low-Range Gearbox'],
              ['V', 'Toggle Differential Lock'],
              ['L', 'Toggle Headlights'],
              ['T / Y', 'Attach Winch / Reel Cable'],
              ['Q / E', 'Shift Down / Up (Manual)'],
              ['R', 'Recover Upright Vehicle'],
              ['Esc / M', 'Pause Menu / Mute Audio'],
            ].map(([key, action]) => (
              <div key={key} className="flex items-baseline justify-between gap-2 border-b border-[#f2efe8]/8 pb-1.5">
                <span className="font-mono font-bold text-[#e2922c] whitespace-nowrap">{key}</span>
                <span className="text-right text-[#c7c2b4]">{action}</span>
              </div>
            ))}
          </div>
        )}

        {/* Action Footer */}
        <div className="mt-5 flex flex-wrap gap-2 border-t border-[#f2efe8]/12 pt-4">
          <button
            type="button"
            onClick={onResume}
            className="flex h-10 flex-1 items-center justify-center gap-2 bg-[#e2922c] px-4 font-display text-sm font-bold text-[#131512] hover:bg-[#ef9f39]"
          >
            <Play className="h-4 w-4 fill-current" />
            <span>Resume</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onRecover();
              onResume();
            }}
            className="flex h-10 items-center justify-center gap-1.5 border border-[#f2efe8]/20 bg-[#1d211d] px-3.5 text-xs font-semibold text-[#f2efe8] hover:border-[#e2922c]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Recover</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onRestartMode();
              onResume();
            }}
            className="flex h-10 items-center justify-center border border-[#f2efe8]/20 bg-[#1d211d] px-3.5 text-xs font-semibold text-[#f2efe8] hover:border-[#e2922c]"
          >
            Restart Mode
          </button>
          <button
            type="button"
            onClick={onReturnToTitle}
            className="flex h-10 items-center justify-center gap-1.5 border border-[#f2efe8]/20 bg-[#1d211d] px-3.5 text-xs font-semibold text-[#c7c2b4] hover:border-[#f2efe8]/45 hover:text-[#f2efe8]"
          >
            <Home className="h-3.5 w-3.5" />
            <span>Title</span>
          </button>
        </div>
      </div>
    </div>
  );
}
