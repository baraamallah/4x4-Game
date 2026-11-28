'use client';

import { useEffect, useRef } from 'react';
import type { RemotePlayerMinimap } from '@/lib/game/types';
import {
  WORLD_HALF_SIZE,
  getBiomeAt,
  getGroundHeight,
  getRiverDistance,
  getSaltFlatsInfluence,
  getSpeedwayDistance,
  getTrailDistance,
  WATER_LEVEL,
} from '@/lib/game/terrain';

interface MinimapProps {
  x: number;
  z: number;
  headingRad: number;
  nextWaypoint: { x: number; z: number; label: string } | null;
  remotePlayers: RemotePlayerMinimap[];
}

const SIZE = 148;
const MAP_RESOLUTION = SIZE * 2;

export default function Minimap({
  x,
  z,
  headingRad,
  nextWaypoint,
  remotePlayers,
}: MinimapProps) {
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Pre-render static biome & trail terrain map once
  useEffect(() => {
    const canvas = bgCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = ctx.createImageData(MAP_RESOLUTION, MAP_RESOLUTION);
    for (let py = 0; py < MAP_RESOLUTION; py++) {
      for (let px = 0; px < MAP_RESOLUTION; px++) {
        const wx = ((px / MAP_RESOLUTION) * 2 - 1) * WORLD_HALF_SIZE;
        const wz = ((py / MAP_RESOLUTION) * 2 - 1) * WORLD_HALF_SIZE;
        const h = getGroundHeight(wx, wz);
        const biome = getBiomeAt(wx, wz);
        const trail = getTrailDistance(wx, wz);
        const river = getRiverDistance(wx, wz);

        let r = 46;
        let g = 60;
        let b = 42;

        if (h < WATER_LEVEL || river < 4.5) {
          r = 35;
          g = 66;
          b = 76;
        } else if (biome === 'mountain') {
          const shade = Math.min(48, Math.max(0, h * 1.1));
          r = 84 + shade;
          g = 83 + shade;
          b = 80 + shade;
        } else if (biome === 'desert') {
          r = 138;
          g = 108;
          b = 70;
        } else if (biome === 'swamp') {
          r = 46;
          g = 52;
          b = 38;
        } else {
          r = 48;
          g = 72;
          b = 44;
        }

        const saltT = getSaltFlatsInfluence(wx, wz);
        const speedD = getSpeedwayDistance(wx, wz);

        if (saltT > 0.35 && h >= WATER_LEVEL) {
          r = 186;
          g = 175;
          b = 152;
        } else if (speedD < 6.4 && h >= WATER_LEVEL) {
          r = 166;
          g = 132;
          b = 92;
        } else if (trail < 4.2 && h >= WATER_LEVEL) {
          r = Math.round(r * 0.55 + 150 * 0.45);
          g = Math.round(g * 0.55 + 126 * 0.45);
          b = Math.round(b * 0.55 + 94 * 0.45);
        }

        const idx = (py * MAP_RESOLUTION + px) * 4;
        img.data[idx] = Math.min(255, r);
        img.data[idx + 1] = Math.min(255, g);
        img.data[idx + 2] = Math.min(255, b);
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    ctx.setTransform(2, 0, 0, 2, 0, 0);

    // Subtle compass letters on terrain canvas
    ctx.fillStyle = 'rgba(242, 239, 232, 0.72)';
    ctx.font = 'bold 9px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('N', SIZE / 2, 11);
    ctx.fillText('S', SIZE / 2, SIZE - 4);
    ctx.fillText('W', 8, SIZE / 2 + 3);
    ctx.fillText('E', SIZE - 8, SIZE / 2 + 3);
  }, []);

  // Draw live player, remotes & waypoint markers
  useEffect(() => {
    const canvas = overlayCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, SIZE, SIZE);

    const toMap = (wx: number, wz: number): [number, number] => [
      ((wx / WORLD_HALF_SIZE + 1) * 0.5) * SIZE,
      ((wz / WORLD_HALF_SIZE + 1) * 0.5) * SIZE,
    ];

    // Active checkpoint / recovery target beacon
    if (nextWaypoint) {
      const [tx, ty] = toMap(nextWaypoint.x, nextWaypoint.z);
      ctx.beginPath();
      ctx.arc(tx, ty, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(226, 146, 44, 0.35)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(tx, ty, 3, 0, Math.PI * 2);
      ctx.fillStyle = '#e2922c';
      ctx.fill();
      ctx.strokeStyle = '#111311';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    // Remote multiplayer vehicles
    for (const rp of remotePlayers) {
      const [rx, ry] = toMap(rp.x, rp.z);
      ctx.beginPath();
      ctx.arc(rx, ry, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = '#5bb8d4';
      ctx.fill();
      ctx.strokeStyle = '#111311';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    // Local player directional chevron
    const [px, py] = toMap(x, z);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(headingRad);
    ctx.beginPath();
    ctx.moveTo(0, -6.5);
    ctx.lineTo(4.6, 5);
    ctx.lineTo(0, 2.6);
    ctx.lineTo(-4.6, 5);
    ctx.closePath();
    ctx.fillStyle = '#f2efe8';
    ctx.fill();
    ctx.strokeStyle = '#111311';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.restore();
  }, [x, z, headingRad, nextWaypoint, remotePlayers]);

  return (
    <div
      className="relative overflow-hidden border border-[#f2efe8]/20 bg-[#141714] shadow-lg"
      style={{ width: SIZE, height: SIZE }}
      aria-label="Terrain minimap"
    >
      <canvas ref={bgCanvasRef} width={MAP_RESOLUTION} height={MAP_RESOLUTION} className="block h-full w-full" />
      <canvas
        ref={overlayCanvasRef}
        width={MAP_RESOLUTION}
        height={MAP_RESOLUTION}
        className="pointer-events-none absolute inset-0 block h-full w-full"
      />
    </div>
  );
}
