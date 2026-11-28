'use client';

import { Trophy, Play, Compass, Home } from 'lucide-react';
import type { RunSummary } from '@/lib/game/types';

interface ResultModalProps {
  summary: RunSummary | null;
  onPlayAgain: () => void;
  onFreeRoam: () => void;
  onReturnToTitle: () => void;
}

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const tenth = Math.floor((sec % 1) * 10);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${tenth}`;
}

export default function ResultModal({
  summary,
  onPlayAgain,
  onFreeRoam,
  onReturnToTitle,
}: ResultModalProps) {
  if (!summary) return null;

  const finalTime = summary.elapsedSec + summary.penalties * 5;

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="result-modal-title"
    >
      <div className="w-full max-w-[460px] border border-[#e2922c]/50 bg-[#161916] p-6 text-[#f2efe8] shadow-2xl">
        <div className="mb-4 flex items-center gap-3 border-b border-[#f2efe8]/12 pb-3.5">
          <Trophy className="h-6 w-6 text-[#e2922c]" />
          <div>
            <h2 id="result-modal-title" className="font-display text-xl font-bold tracking-wide">
              {summary.outcomeTitle}
            </h2>
            <p className="text-xs text-[#a9a496]">{summary.vehicleName}</p>
          </div>
        </div>

        <div className="mb-6 grid grid-cols-3 gap-2">
          <div className="border border-[#f2efe8]/12 bg-[#111411] p-3">
            <div className="text-[11px] text-[#9b9689]">Final Time</div>
            <div className="mt-1 font-mono text-lg font-bold tabular-nums text-[#e2922c]">
              {formatTime(finalTime)}
            </div>
          </div>
          <div className="border border-[#f2efe8]/12 bg-[#111411] p-3">
            <div className="text-[11px] text-[#9b9689]">Penalties</div>
            <div className="mt-1 font-mono text-lg font-bold tabular-nums text-[#f2efe8]">
              {summary.penalties > 0 ? `+${summary.penalties * 5}s` : 'None'}
            </div>
          </div>
          <div className="border border-[#f2efe8]/12 bg-[#111411] p-3">
            <div className="text-[11px] text-[#9b9689]">Condition</div>
            <div className="mt-1 font-mono text-lg font-bold tabular-nums text-[#5bb87c]">
              {summary.conditionPct}%
            </div>
          </div>
        </div>

        {summary.bestTimeSec !== null && (
          <p className="mb-5 text-center font-mono text-xs tabular-nums text-[#b7b2a4]">
            Session Best: <strong className="text-[#f2efe8]">{formatTime(summary.bestTimeSec)}</strong>
          </p>
        )}

        <div className="flex flex-col gap-2">
          <button
            type="button"
            data-start="true"
            onClick={onPlayAgain}
            className="flex h-11 w-full items-center justify-center gap-2 bg-[#e2922c] px-4 font-display text-sm font-bold text-[#131512] hover:bg-[#ef9f39]"
          >
            <Play className="h-4 w-4 fill-current" />
            <span>Drive Again</span>
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onFreeRoam}
              className="flex h-10 items-center justify-center gap-1.5 border border-[#f2efe8]/20 bg-[#1d211d] px-3 text-xs font-semibold text-[#f2efe8] hover:border-[#e2922c]"
            >
              <Compass className="h-3.5 w-3.5 text-[#e2922c]" />
              <span>Free Roam</span>
            </button>
            <button
              type="button"
              onClick={onReturnToTitle}
              className="flex h-10 items-center justify-center gap-1.5 border border-[#f2efe8]/20 bg-[#1d211d] px-3 text-xs font-semibold text-[#c7c2b4] hover:border-[#f2efe8]/45 hover:text-[#f2efe8]"
            >
              <Home className="h-3.5 w-3.5" />
              <span>Title Screen</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
