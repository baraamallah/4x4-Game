'use client';

import { useState } from 'react';
import { X, Copy, Check, Users, LogOut, Play } from 'lucide-react';
import type { GameMode, RoomStatePayload, VehicleId, WeatherType } from '@/lib/game/types';
import { VEHICLE_SPECS } from '@/lib/game/vehicles';

interface LobbyModalProps {
  isOpen: boolean;
  connected: boolean;
  room: RoomStatePayload | null;
  username: string;
  vehicleId: VehicleId;
  mode: GameMode;
  weather: WeatherType;
  onUsernameChange: (name: string) => void;
  onCreateRoom: (username: string) => Promise<{ ok: boolean; error?: string }>;
  onJoinRoom: (code: string, username: string) => Promise<{ ok: boolean; error?: string }>;
  onLeaveRoom: () => void;
  onChangeWeather: (weather: WeatherType) => void;
  onEnterWorld: () => void;
  onClose: () => void;
}

export default function LobbyModal({
  isOpen,
  connected,
  room,
  username,
  vehicleId,
  weather,
  onUsernameChange,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onChangeWeather,
  onEnterWorld,
  onClose,
}: LobbyModalProps) {
  const [joinCode, setJoinCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const handleCreate = async () => {
    const trimmed = username.trim();
    if (!trimmed) {
      setErrorMsg('Please enter a driver name before creating a room.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    const res = await onCreateRoom(trimmed);
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Could not create multiplayer room.');
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = username.trim();
    const code = joinCode.trim().toUpperCase();
    if (!trimmed) {
      setErrorMsg('Please enter a driver name first.');
      return;
    }
    if (code.length < 4) {
      setErrorMsg('Enter the 5-character room code shared by the host.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    const res = await onJoinRoom(code, trimmed);
    setBusy(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Unable to join that room.');
    }
  };

  const handleCopyCode = () => {
    if (!room) return;
    navigator.clipboard?.writeText(room.code).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lobby-title"
    >
      <div className="w-full max-w-[500px] border border-[#f2efe8]/20 bg-[#161916] p-6 text-[#f2efe8] shadow-2xl">
        <div className="mb-5 flex items-center justify-between border-b border-[#f2efe8]/12 pb-3.5">
          <div className="flex items-center gap-2.5">
            <Users className="h-5 w-5 text-[#e2922c]" />
            <h2 id="lobby-title" className="font-display text-lg font-bold tracking-wide">
              Multiplayer Convoy Lobby
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close multiplayer lobby"
            className="flex h-8 w-8 items-center justify-center border border-[#f2efe8]/15 text-[#c7c2b4] hover:border-[#f2efe8]/40 hover:text-[#f2efe8]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!room ? (
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="driver-name-input" className="text-xs font-medium text-[#b7b2a4]">
                Driver Callsign
              </label>
              <input
                id="driver-name-input"
                type="text"
                value={username}
                maxLength={18}
                onChange={(e) => onUsernameChange(e.target.value)}
                placeholder="e.g. TrailBlazer"
                className="h-10 border border-[#f2efe8]/20 bg-[#101210] px-3 text-sm text-[#f2efe8] outline-none focus:border-[#e2922c]"
              />
              <span className="text-[11px] text-[#8f8b7f]">
                Selected vehicle: {VEHICLE_SPECS[vehicleId].name} · Server:{' '}
                {connected ? 'Connected' : 'Ready'}
              </span>
            </div>

            {errorMsg && (
              <p role="alert" className="border border-[#d9534f]/50 bg-[#2a1514] px-3 py-2 text-xs text-[#f5b4b1]">
                {errorMsg}
              </p>
            )}

            <div className="flex flex-col gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleCreate}
                className="flex h-11 w-full items-center justify-center bg-[#e2922c] px-4 font-display text-sm font-bold tracking-wide text-[#131512] hover:bg-[#ef9f39] disabled:opacity-50"
              >
                {busy ? 'Creating Room...' : 'Create Private Room'}
              </button>
            </div>

            <div className="border-t border-[#f2efe8]/12 pt-4">
              <form onSubmit={handleJoin} className="flex flex-col gap-2">
                <label htmlFor="room-code-input" className="text-xs font-medium text-[#b7b2a4]">
                  Join Existing Room by Code
                </label>
                <div className="flex gap-2">
                  <input
                    id="room-code-input"
                    type="text"
                    value={joinCode}
                    maxLength={6}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    placeholder="ROOM CODE"
                    className="h-10 flex-1 border border-[#f2efe8]/20 bg-[#101210] px-3 font-mono text-sm tracking-widest uppercase text-[#f2efe8] outline-none focus:border-[#e2922c]"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="h-10 border border-[#f2efe8]/25 bg-[#242823] px-5 text-sm font-semibold text-[#f2efe8] hover:border-[#e2922c] disabled:opacity-50"
                  >
                    Join Room
                  </button>
                </div>
              </form>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            {/* Active Room Header & Shareable Code */}
            <div className="flex items-center justify-between border border-[#f2efe8]/15 bg-[#101210] px-4 py-3">
              <div>
                <div className="text-[11px] text-[#9b9689]">Room Code</div>
                <div
                  data-testid="room-code-display"
                  className="font-mono text-2xl font-bold tracking-[0.2em] text-[#e2922c]"
                >
                  {room.code}
                </div>
              </div>
              <button
                type="button"
                onClick={handleCopyCode}
                className="flex items-center gap-1.5 border border-[#f2efe8]/20 bg-[#1e221e] px-3 py-2 text-xs font-medium text-[#f2efe8] hover:border-[#e2922c]"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-[#5bb87c]" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copied ? 'Copied' : 'Copy Code'}</span>
              </button>
            </div>

            {/* Connected Drivers List (2-4 Slots) */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-xs text-[#a9a496]">
                <span>Convoy Drivers</span>
                <span className="font-mono tabular-nums">{room.players.length} / 4</span>
              </div>
              <div className="divide-y divide-[#f2efe8]/10 border border-[#f2efe8]/12 bg-[#111411]">
                {room.players.map((p) => (
                  <div key={p.id} className="flex items-center justify-between px-3.5 py-2.5 text-sm">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-[#f2efe8]">{p.username}</span>
                      {p.isHost && <span className="text-[11px] text-[#e2922c]">· Host</span>}
                    </div>
                    <span className="text-xs text-[#a9a496]">
                      {VEHICLE_SPECS[p.vehicleId]?.name ?? p.vehicleId}
                    </span>
                  </div>
                ))}
                {Array.from({ length: Math.max(0, 4 - room.players.length) }).map((_, idx) => (
                  <div
                    key={`empty-${idx}`}
                    className="flex items-center justify-between px-3.5 py-2.5 text-xs text-[#6f6c63]"
                  >
                    <span>Open Convoy Slot</span>
                    <span>Share code {room.code}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Shared Weather Sync */}
            <div className="flex items-center justify-between border-t border-[#f2efe8]/12 pt-3">
              <span className="text-xs text-[#a9a496]">Shared Room Weather</span>
              <div className="flex gap-1">
                {(['clear', 'overcast', 'rain'] as WeatherType[]).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => onChangeWeather(w)}
                    className={`border px-2.5 py-1 text-xs capitalize ${
                      weather === w
                        ? 'border-[#e2922c] bg-[#2a241b] text-[#e2922c]'
                        : 'border-[#f2efe8]/15 bg-[#101210] text-[#b7b2a4] hover:text-[#f2efe8]'
                    }`}
                  >
                    {w}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={onLeaveRoom}
                className="flex h-11 items-center justify-center gap-1.5 border border-[#f2efe8]/20 bg-[#1c1f1c] px-4 text-xs font-semibold text-[#d4cfc2] hover:border-[#d9534f] hover:text-[#f5b4b1]"
              >
                <LogOut className="h-4 w-4" />
                <span>Leave</span>
              </button>
              <button
                type="button"
                onClick={onEnterWorld}
                className="flex h-11 flex-1 items-center justify-center gap-2 bg-[#e2922c] px-4 font-display text-sm font-bold tracking-wide text-[#131512] hover:bg-[#ef9f39]"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>Enter World</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
