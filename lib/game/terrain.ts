import type { BiomeType, SurfaceMaterial } from './types';

export const WORLD_HALF_SIZE = 448;
export const PLAYABLE_RADIUS = 412;
export const TERRAIN_CHUNK_GRID = 8;
export const TERRAIN_SEGMENTS_PER_CHUNK = 32;
export const WATER_LEVEL = -0.35;

// Bridge across forest river channel
export const BRIDGE_CONFIG = {
  cx: -14,
  cz: -40,
  halfWidth: 3.4,
  halfLength: 10.5,
  deckY: 1.28,
};

// Stunt jump ramps along speedway & near basecamp (used by terrain height, visual meshes, and Rapier colliders)
export interface JumpRampDef {
  id: string;
  x: number;
  z: number;
  headingRad: number; // Direction of launch (+0 = -Z, +PI/2 = +X)
  halfWidth: number;
  length: number;
  height: number;
  label: string;
}

export const JUMP_RAMPS: JumpRampDef[] = [
  {
    id: 'ramp-basecamp',
    x: 24,
    z: -10,
    headingRad: 0.72,
    halfWidth: 3.4,
    length: 11.0,
    height: 2.35,
    label: 'Basecamp Launch',
  },
  {
    id: 'ramp-saltflats-east',
    x: 132,
    z: 88,
    headingRad: 1.48,
    halfWidth: 4.5,
    length: 14.0,
    height: 3.1,
    label: 'Salt Flats Mega Ramp',
  },
  {
    id: 'ramp-desert-south',
    x: 84,
    z: 146,
    headingRad: -1.65,
    halfWidth: 4.2,
    length: 12.5,
    height: 2.7,
    label: 'Canyon Kicker',
  },
];

// Dynamic knockable Rapier physics props (barrels & supply crates near basecamp, outpost & speedway)
export interface DynamicPropDef {
  id: string;
  kind: 'barrel' | 'crate';
  x: number;
  z: number;
  color: number;
}

export const DYNAMIC_PROP_SPAWNS: DynamicPropDef[] = [
  // Basecamp outpost cluster (visible on launch!)
  { id: 'prop-1', kind: 'barrel', x: -11.5, z: 3.5, color: 0xc84326 },
  { id: 'prop-2', kind: 'barrel', x: -10.6, z: 4.4, color: 0xd89c2a },
  { id: 'prop-3', kind: 'barrel', x: -11.8, z: 5.1, color: 0xc84326 },
  { id: 'prop-4', kind: 'crate', x: -13.2, z: 7.4, color: 0x7a5938 },
  { id: 'prop-5', kind: 'crate', x: -12.1, z: 8.6, color: 0x8a643d },
  // Right edge of basecamp near suspension test pad
  { id: 'prop-6', kind: 'barrel', x: 11.2, z: -2.0, color: 0xd89c2a },
  { id: 'prop-7', kind: 'barrel', x: 12.1, z: -1.2, color: 0xc84326 },
  { id: 'prop-8', kind: 'crate', x: 13.4, z: -3.2, color: 0x7a5938 },
  // Trailhead gate markers
  { id: 'prop-9', kind: 'barrel', x: -8.6, z: -16.8, color: 0xd89c2a },
  { id: 'prop-10', kind: 'barrel', x: -19.2, z: -16.8, color: 0xc84326 },
  // Speedway & Salt Flats gate crates
  { id: 'prop-11', kind: 'barrel', x: 56.0, z: 22.0, color: 0xc84326 },
  { id: 'prop-12', kind: 'crate', x: 57.4, z: 23.2, color: 0x8a643d },
  { id: 'prop-13', kind: 'barrel', x: 116.0, z: 82.0, color: 0xd89c2a },
  { id: 'prop-14', kind: 'barrel', x: 117.0, z: 83.4, color: 0xc84326 },
];

export interface StaticObstacle {
  id: string;
  kind: 'tree' | 'rock' | 'mesa' | 'anchor';
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
  scale: number;
  rotationY: number;
  biome: BiomeType;
  tint: number;
}

export interface WinchAnchor {
  id: string;
  x: number;
  y: number;
  z: number;
  label: string;
}

// Deterministic 2D hash & smooth value noise (no external dependencies, identical on server & client)
function hash2(ix: number, iz: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function noise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);

  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export function fbm2D(x: number, z: number, octaves = 4): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    value += amp * (noise2D(x * freq, z * freq) * 2 - 1);
    norm += amp;
    amp *= 0.5;
    freq *= 2.04;
  }
  return value / norm;
}

// Signed biome weights [mountain, forest, desert, swamp] summing to 1
export function getBiomeWeights(x: number, z: number): {
  mountain: number;
  forest: number;
  desert: number;
  swamp: number;
} {
  const wx = x + fbm2D(x * 0.011, z * 0.011, 2) * 18;
  const wz = z + fbm2D(x * 0.011 + 41.3, z * 0.011 - 19.7, 2) * 18;

  const north = smoothstep(-24, -58, wz); // negative Z is North (Mountain & Forest)
  const south = smoothstep(10, 50, wz); // positive Z is South (Desert & Swamp)
  const east = smoothstep(-10, 44, wx); // positive X is East (Mountain & Desert)
  const west = smoothstep(15, -44, wx); // negative X is West (Forest & Swamp)

  let mountain = north * (0.35 + 0.65 * east) + smoothstep(70, 130, -wz) * 0.65;
  let forest = (1 - south * 0.85) * (0.45 + 0.55 * west) * (1 - mountain * 0.65);
  let desert = south * (0.25 + 0.75 * east) + smoothstep(38, 105, wx) * (1 - north) * 0.72;
  let swamp = south * (0.3 + 0.7 * west) + smoothstep(-30, -96, wx) * smoothstep(-10, 48, wz) * 0.62;

  const sum = mountain + forest + desert + swamp + 0.0001;
  mountain /= sum;
  forest /= sum;
  desert /= sum;
  swamp /= sum;

  return { mountain, forest, desert, swamp };
}

export function getBiomeAt(x: number, z: number): BiomeType {
  const w = getBiomeWeights(x, z);
  if (w.mountain >= w.forest && w.mountain >= w.desert && w.mountain >= w.swamp) return 'mountain';
  if (w.desert >= w.forest && w.desert >= w.swamp) return 'desert';
  if (w.swamp >= w.forest) return 'swamp';
  return 'forest';
}

// Distance to winding forest river channel (runs East-West around z ≈ -40 on west side, curving into swamp)
export function getRiverDistance(x: number, z: number): number {
  const riverZ =
    -40 +
    Math.sin(x * 0.028) * 9 +
    smoothstep(-8, -125, x) * 16 +
    smoothstep(10, 75, x) * -20;

  const branchX = -26 - Math.max(0, z + 38) * 0.48 + Math.sin(z * 0.045) * 10;
  const distMain = Math.abs(z - riverZ);
  const distBranch = z > -42 && z < 165 ? Math.abs(x - branchX) : 999;

  return Math.min(distMain, distBranch);
}

// Desert Salt-Flats high-speed basin centered at (148, 114) for 240-268 km/h runs
export function getSaltFlatsInfluence(x: number, z: number): number {
  const dx = (x - 148) / 76;
  const dz = (z - 114) / 62;
  const d = Math.hypot(dx, dz);
  return 1 - smoothstep(0.58, 1.05, d);
}

// Mountain summit peaks
function getMountainPeakInfluence(x: number, z: number): number {
  const dx = x - 58;
  const dz = z - -124;
  const d = Math.hypot(dx, dz);
  return Math.exp(-(d * d) / (82 * 82));
}

function getSecondaryPeakInfluence(x: number, z: number): number {
  const dx = x - -86;
  const dz = z - -146;
  const d = Math.hypot(dx, dz);
  return Math.exp(-(d * d) / (72 * 72));
}

function getFarRidgePeakInfluence(x: number, z: number): number {
  const dx = x - 156;
  const dz = z - -132;
  const d = Math.hypot(dx, dz);
  return Math.exp(-(d * d) / (68 * 68));
}

function distToSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const lenSq = vx * vx + vz * vz;
  const t = lenSq > 0 ? Math.max(0, Math.min(1, (wx * vx + wz * vz) / lenSq)) : 0;
  return Math.hypot(px - (ax + vx * t), pz - (az + vz * t));
}

// High-speed sweeping desert highway / straightaway loop for top-speed testing
export function getSpeedwayDistance(x: number, z: number): number {
  let dist = 999;
  const pts: [number, number][] = [
    [12, 10],
    [62, 24],
    [130, 62],
    [194, 110],
    [164, 178],
    [82, 152],
    [22, 92],
    [12, 10],
  ];
  for (let i = 0; i < pts.length - 1; i++) {
    const d = distToSegment(x, z, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
    if (d < dist) dist = d;
  }
  return dist;
}

const OUTER_TRAIL: [number, number][] = [
  [-88, -10], [-176, -75], [-255, -108], [-310, -175], [-238, -274],
  [-105, -323], [30, -346], [168, -303], [273, -240], [344, -148],
  [367, -8], [345, 98], [282, 158], [194, 110],
];

// Main trail network distance for smoother drivable off-road tracks
export function getTrailDistance(x: number, z: number): number {
  // 1. Central staging pad at (0, 0)
  const padDist = Math.max(0, Math.hypot(x, z) - 20);

  // 2. North-South forest & bridge road (x ≈ -14 from z = 14 to z = -110)
  const bridgeRoadX = -14 + Math.sin((z + 40) * 0.03) * 4 * smoothstep(10, 42, Math.abs(z + 40));
  const distBridgeRoad = z > -115 && z < 28 ? Math.abs(x - bridgeRoadX) : 999;

  // 3. Mountain climb trail curving up to Mt. Ridgeline peak (58, -124) and east overlook
  let distMtnTrail = 999;
  const mtnPts: [number, number][] = [
    [0, 0],
    [20, -24],
    [52, -52],
    [72, -84],
    [40, -102],
    [58, -124],
    [108, -118],
  ];
  for (let i = 0; i < mtnPts.length - 1; i++) {
    const d = distToSegment(x, z, mtnPts[i][0], mtnPts[i][1], mtnPts[i + 1][0], mtnPts[i + 1][1]);
    if (d < distMtnTrail) distMtnTrail = d;
  }

  // 4. Desert High-Speed Speedway loop
  const distSpeedway = getSpeedwayDistance(x, z);

  // 5. Swamp trail loop
  let distSwampTrail = 999;
  const swampPts: [number, number][] = [
    [0, 0],
    [-38, 32],
    [-86, 76],
    [-144, 110],
    [-148, 42],
    [-88, -10],
    [-14, -18],
  ];
  for (let i = 0; i < swampPts.length - 1; i++) {
    const d = distToSegment(
      x,
      z,
      swampPts[i][0],
      swampPts[i][1],
      swampPts[i + 1][0],
      swampPts[i + 1][1]
    );
    if (d < distSwampTrail) distSwampTrail = d;
  }

  let outerDist = 999;
  for (let i = 1; i < OUTER_TRAIL.length; i++) {
    const [ax, az] = OUTER_TRAIL[i - 1];
    const [bx, bz] = OUTER_TRAIL[i];
    outerDist = Math.min(outerDist, distToSegment(x, z, ax, az, bx, bz));
  }

  return Math.min(padDist, distBridgeRoad, distMtnTrail, distSpeedway, distSwampTrail, outerDist);
}

export function isOnBridge(x: number, z: number): boolean {
  return (
    Math.abs(x - BRIDGE_CONFIG.cx) <= BRIDGE_CONFIG.halfWidth &&
    Math.abs(z - BRIDGE_CONFIG.cz) <= BRIDGE_CONFIG.halfLength
  );
}

// Compute exact elevation added by any stunt jump ramp at (x, z)
export function getJumpRampElevation(x: number, z: number): number | null {
  for (let i = 0; i < JUMP_RAMPS.length; i++) {
    const r = JUMP_RAMPS[i];
    const dx = x - r.x;
    const dz = z - r.z;
    // Transform into ramp local frame where -Z_local is forward launch direction
    const cosH = Math.cos(r.headingRad);
    const sinH = Math.sin(r.headingRad);
    // Heading 0 faces -Z; heading +PI/2 faces +X
    const fwd = dx * sinH - dz * cosH; // -length/2 (entry) -> +length/2 (launch lip)
    const side = dx * cosH + dz * sinH;

    if (Math.abs(side) <= r.halfWidth && fwd >= -r.length * 0.5 && fwd <= r.length * 0.5) {
      const t = (fwd + r.length * 0.5) / r.length; // 0 at entry, 1 at lip
      // Smooth concave launch curve for clean air without nose-digging
      const baseH = getGroundHeight(r.x, r.z);
      return baseH + r.height * (0.28 * t + 0.72 * t * t);
    }
  }
  return null;
}

// Raw ground height excluding wooden bridge deck & jump ramps (used for terrain mesh & Rapier heightfield)
export function getGroundHeight(x: number, z: number): number {
  const w = getBiomeWeights(x, z);

  const macro = fbm2D(x * 0.0078, z * 0.0078, 4);
  const medium = fbm2D(x * 0.03 + 12.1, z * 0.03 - 8.4, 3);
  const micro = fbm2D(x * 0.11 - 3.7, z * 0.11 + 5.2, 2);

  const mtnPeak = getMountainPeakInfluence(x, z);
  const secPeak = getSecondaryPeakInfluence(x, z);
  const farPeak = getFarRidgePeakInfluence(x, z);
  const northRidge = 1 - smoothstep(0, 125, Math.hypot(x - 55, z + 323));
  const westRidge = 1 - smoothstep(0, 90, Math.hypot(x + 232, z + 232));
  const mountainH =
    3.5 +
    mtnPeak * 41.0 +
    secPeak * 29.0 +
    farPeak * 34.0 +
    northRidge * 36 +
    westRidge * 29 +
    Math.abs(macro) * 10.0 +
    medium * 2.8 +
    micro * 0.42;

  const forestH = 1.6 + macro * 4.4 + medium * 1.15 + micro * 0.22;

  const duneWave = Math.sin(x * 0.068 + z * 0.042 + macro * 2.2);
  const desertH = 2.1 + macro * 4.8 + duneWave * 2.2 + Math.abs(medium) * 1.0 + micro * 0.14;

  const swampH = -0.95 + macro * 1.1 + medium * 0.65 + micro * 0.18;

  let h =
    w.mountain * mountainH +
    w.forest * forestH +
    w.desert * desertH +
    w.swamp * swampH;

  // Carve river channel smoothly
  const riverDist = getRiverDistance(x, z);
  const riverCarve = 1 - smoothstep(3.5, 13.5, riverDist);
  if (riverCarve > 0) {
    const riverbedY = -1.35 + micro * 0.16;
    h = h * (1 - riverCarve) + riverbedY * riverCarve;
  }

  // Smooth Salt-Flats high-speed plateau in SE Desert for 250+ km/h runs
  const saltT = getSaltFlatsInfluence(x, z);
  if (saltT > 0) {
    const saltY = 2.05 + micro * 0.03;
    h = h * (1 - saltT) + saltY * saltT;
  }

  // Flatten central basecamp valley pad around (0, 0) & outpost (-22, 12)
  const spawnDist = Math.hypot(x, z);
  const spawnFlat = 1 - smoothstep(18, 38, spawnDist);
  if (spawnFlat > 0) {
    const padY = 1.65 + micro * 0.05;
    h = h * (1 - spawnFlat) + padY * spawnFlat;
  }

  // Suspension Articulation Test Course (staggered smooth whoops/moguls near Basecamp at x ∈ [18, 44], z ∈ [4, 18])
  if (x > 16 && x < 48 && z > 2 && z < 20) {
    const maskX = smoothstep(16, 20, x) * (1 - smoothstep(44, 48, x));
    const maskZ = smoothstep(2, 5, z) * (1 - smoothstep(17, 20, z));
    const whoops = Math.sin(x * 0.85) * Math.cos(z * 0.62) * 0.56;
    h += whoops * maskX * maskZ;
  }

  // Smooth high-speed dirt highway corridor
  const speedwayDist = getSpeedwayDistance(x, z);
  const speedwaySmooth = 1 - smoothstep(5.5, 11.5, speedwayDist);
  if (speedwaySmooth > 0 && riverCarve < 0.2) {
    const targetSpeedH = 1.95 + macro * 1.4;
    h = h * (1 - speedwaySmooth * 0.72) + targetSpeedH * (speedwaySmooth * 0.72);
  }

  // Slightly smooth established off-road trails
  const trailDist = getTrailDistance(x, z);
  const trailSmooth = 1 - smoothstep(2.8, 6.5, trailDist);
  if (trailSmooth > 0 && riverCarve < 0.25) {
    h -= micro * 0.22 * trailSmooth;
  }

  // Natural perimeter canyon/mountain rim walls outside PLAYABLE_RADIUS
  const radial = Math.hypot(x, z);
  const rimT = smoothstep(PLAYABLE_RADIUS - 10, WORLD_HALF_SIZE - 2, radial);
  if (rimT > 0) {
    h += rimT * rimT * (32 + Math.abs(macro) * 18);
  }

  return h;
}

// Effective drivable surface height (includes wooden bridge deck + stunt jump ramps)
export function getTerrainHeight(x: number, z: number): number {
  let surfaceY = getGroundHeight(x, z);

  // Wooden forest river bridge deck & approach ramps
  const dx = Math.abs(x - BRIDGE_CONFIG.cx);
  const dz = Math.abs(z - BRIDGE_CONFIG.cz);
  if (dx <= BRIDGE_CONFIG.halfWidth) {
    if (dz <= BRIDGE_CONFIG.halfLength - 2.2) {
      surfaceY = Math.max(surfaceY, BRIDGE_CONFIG.deckY);
    } else if (dz <= BRIDGE_CONFIG.halfLength + 2.8) {
      const rampT =
        1 -
        smoothstep(BRIDGE_CONFIG.halfLength - 2.2, BRIDGE_CONFIG.halfLength + 2.8, dz);
      const deckH = surfaceY + (BRIDGE_CONFIG.deckY - surfaceY) * rampT;
      surfaceY = Math.max(surfaceY, deckH);
    }
  }

  // Stunt jump ramps
  const jumpH = getJumpRampElevation(x, z);
  if (jumpH !== null && jumpH > surfaceY) {
    surfaceY = jumpH;
  }

  return surfaceY;
}

export function getTerrainNormal(x: number, z: number): { nx: number; ny: number; nz: number } {
  const eps = 0.5;
  const hL = getTerrainHeight(x - eps, z);
  const hR = getTerrainHeight(x + eps, z);
  const hD = getTerrainHeight(x, z - eps);
  const hU = getTerrainHeight(x, z + eps);

  const nx = hL - hR;
  const ny = 2 * eps;
  const nz = hD - hU;
  const len = Math.hypot(nx, ny, nz) || 1;
  return { nx: nx / len, ny: ny / len, nz: nz / len };
}

export function getSurfaceMaterialAt(x: number, z: number, groundHeight?: number): SurfaceMaterial {
  if (isOnBridge(x, z)) return 'wood';
  if (getJumpRampElevation(x, z) !== null) return 'wood';

  const h = groundHeight ?? getGroundHeight(x, z);
  if (h < WATER_LEVEL - 0.05) return 'water';

  // High-speed Salt Flats & Dirt Speedway give crisp high-traction dirt/packed-alkali grip
  if (getSaltFlatsInfluence(x, z) > 0.45) return 'dirt';
  if (getSpeedwayDistance(x, z) < 6.4) return 'dirt';

  const biome = getBiomeAt(x, z);
  const trailDist = getTrailDistance(x, z);
  const n = getTerrainNormal(x, z);
  const slope = 1 - n.ny;

  const riverDist = getRiverDistance(x, z);
  if (biome === 'swamp' && h < 0.75) return 'mud';
  if (riverDist < 9.5 && h < 0.9) return 'mud';
  if (biome === 'forest' && trailDist < 4.5 && noise2D(x * 0.08, z * 0.08) > 0.62) return 'mud';

  if (slope > 0.16 || (biome === 'mountain' && h > 13.5)) return 'rock';
  if (trailDist < 4.5) return 'dirt';

  if (biome === 'desert') return 'sand';
  if (biome === 'mountain') return 'rock';
  if (biome === 'swamp') return 'mud';
  return 'grass';
}

export interface SurfacePhysicsProps {
  grip: number;
  rollingResistance: number;
  sinkDepthMax: number;
  lateralGrip: number;
}

export const SURFACE_PHYSICS: Record<SurfaceMaterial, SurfacePhysicsProps> = {
  wood: { grip: 1.08, rollingResistance: 0.012, sinkDepthMax: 0.0, lateralGrip: 1.1 },
  rock: { grip: 1.1, rollingResistance: 0.018, sinkDepthMax: 0.0, lateralGrip: 1.06 },
  dirt: { grip: 0.98, rollingResistance: 0.022, sinkDepthMax: 0.02, lateralGrip: 0.95 },
  grass: { grip: 0.9, rollingResistance: 0.032, sinkDepthMax: 0.025, lateralGrip: 0.88 },
  sand: { grip: 0.76, rollingResistance: 0.058, sinkDepthMax: 0.08, lateralGrip: 0.72 },
  mud: { grip: 0.45, rollingResistance: 0.145, sinkDepthMax: 0.18, lateralGrip: 0.44 },
  water: { grip: 0.54, rollingResistance: 0.125, sinkDepthMax: 0.13, lateralGrip: 0.54 },
};

// Strategic winch anchor posts across tough climbs, river crossings, and swamp bogs
export const WINCH_ANCHORS: WinchAnchor[] = [
  { id: 'wa-1', x: -24, y: 0, z: -26, label: 'Riverbank Post' },
  { id: 'wa-2', x: -6, y: 0, z: -56, label: 'North Bridge Post' },
  { id: 'wa-3', x: 26, y: 0, z: -34, label: 'Foothill Anchor' },
  { id: 'wa-4', x: 56, y: 0, z: -58, label: 'Switchback #1 Anchor' },
  { id: 'wa-5', x: 66, y: 0, z: -88, label: 'Switchback #2 Anchor' },
  { id: 'wa-6', x: 46, y: 0, z: -108, label: 'Ridge Crest Anchor' },
  { id: 'wa-7', x: 58, y: 0, z: -126, label: 'Summit Anchor' },
  { id: 'wa-8', x: -34, y: 0, z: 26, label: 'Marsh Entry Post' },
  { id: 'wa-9', x: -58, y: 0, z: 54, label: 'Bog Stump' },
  { id: 'wa-10', x: -82, y: 0, z: 70, label: 'Swamp Basin Post' },
  { id: 'wa-11', x: -104, y: 0, z: 52, label: 'Cypress Winch Post' },
  { id: 'wa-12', x: -88, y: 0, z: 24, label: 'West Crossing Post' },
  { id: 'wa-13', x: 54, y: 0, z: 32, label: 'Dune Gate Post' },
  { id: 'wa-14', x: 96, y: 0, z: 72, label: 'Sandstone Anchor' },
  { id: 'wa-15', x: -136, y: 0, z: 96, label: 'Deep Delta Post' },
  { id: 'wa-16', x: 112, y: 0, z: -116, label: 'East Ridge Anchor' },
].map((a) => ({ ...a, y: getGroundHeight(a.x, a.z) + 1.1 }));

let cachedObstacles: StaticObstacle[] | null = null;

function isNearJumpRamp(x: number, z: number, pad = 12): boolean {
  for (const r of JUMP_RAMPS) {
    if (Math.hypot(x - r.x, z - r.z) < r.length * 0.7 + pad) return true;
  }
  return false;
}

// Deterministic generation of trees, rocks, and desert mesas across the open world
export function getWorldObstacles(): StaticObstacle[] {
  if (cachedObstacles) return cachedObstacles;
  const list: StaticObstacle[] = [];

  let seed = 48271;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // 1. Forest & Mountain Foothill Pine Trees
  let treeCount = 0;
  for (let attempts = 0; attempts < 4200 && treeCount < 620; attempts++) {
    const x = (rand() * 2 - 1) * PLAYABLE_RADIUS;
    const z = (rand() * 2 - 1) * PLAYABLE_RADIUS;
    if (Math.hypot(x, z) < 28) continue; // Keep basecamp & outpost clear
    if (Math.hypot(x - 32, z - 11) < 18) continue; // Keep suspension test pad clear
    if (Math.hypot(x + 22, z - 14) < 18) continue; // Keep outpost clear
    if (Math.hypot(x, z) > PLAYABLE_RADIUS - 8) continue;
    if (getTrailDistance(x, z) < 8.4) continue;
    if (getSpeedwayDistance(x, z) < 12.5) continue;
    if (getSaltFlatsInfluence(x, z) > 0.15) continue;
    if (isNearJumpRamp(x, z)) continue;
    if (isOnBridge(x, z) || getRiverDistance(x, z) < 7.0) continue;

    const biome = getBiomeAt(x, z);
    if (biome === 'desert') continue;

    const h = getGroundHeight(x, z);
    if (h < WATER_LEVEL + 0.1 || h > 25) continue;
    if (biome === 'swamp' && rand() > 0.36) continue;
    if (biome === 'mountain' && h > 16 && rand() > 0.35) continue;

    const scale = 0.8 + rand() * 0.58;
    list.push({
      id: `tree-${treeCount}`,
      kind: 'tree',
      x,
      y: h,
      z,
      radius: 0.45 * scale,
      height: 8.5 * scale,
      scale,
      rotationY: rand() * Math.PI * 2,
      biome,
      tint: rand(),
    });
    treeCount++;
  }

  // 2. Boulders & Rock Outcrops
  let rockCount = 0;
  for (let attempts = 0; attempts < 3500 && rockCount < 420; attempts++) {
    const x = (rand() * 2 - 1) * PLAYABLE_RADIUS;
    const z = (rand() * 2 - 1) * PLAYABLE_RADIUS;
    if (Math.hypot(x, z) < 26) continue;
    if (Math.hypot(x - 32, z - 11) < 18) continue;
    if (Math.hypot(x + 22, z - 14) < 18) continue;
    if (Math.hypot(x, z) > PLAYABLE_RADIUS - 6) continue;
    if (getTrailDistance(x, z) < 6.4) continue;
    if (getSpeedwayDistance(x, z) < 12.0) continue;
    if (getSaltFlatsInfluence(x, z) > 0.18) continue;
    if (isNearJumpRamp(x, z)) continue;
    if (isOnBridge(x, z)) continue;

    const biome = getBiomeAt(x, z);
    const h = getGroundHeight(x, z);
    if (h < WATER_LEVEL - 0.3) continue;
    if (biome === 'forest' && rand() > 0.44) continue;

    const scale = biome === 'mountain' ? 0.95 + rand() * 1.7 : 0.75 + rand() * 1.25;
    list.push({
      id: `rock-${rockCount}`,
      kind: 'rock',
      x,
      y: h,
      z,
      radius: 1.05 * scale,
      height: 1.3 * scale,
      scale,
      rotationY: rand() * Math.PI * 2,
      biome,
      tint: rand(),
    });
    rockCount++;
  }

  // 3. Desert Sandstone Monoliths / Mesas framing the Salt Flats & Desert Speedway
  const mesaCoords: [number, number, number][] = [
    [118, 34, 7.6],
    [212, 72, 9.6],
    [216, 152, 10.2],
    [104, 198, 8.8],
    [164, 12, 6.8],
    [42, 168, 7.2],
    [194, -22, 8.4],
    [315, 177, 11.2],
    [273, 245, 9.4],
    [383, 48, 8.7],
  ];
  mesaCoords.forEach(([x, z, scale], idx) => {
    const h = getGroundHeight(x, z);
    list.push({
      id: `mesa-${idx}`,
      kind: 'mesa',
      x,
      y: h - 0.5,
      z,
      radius: scale * 0.92,
      height: scale * 2.1,
      scale,
      rotationY: idx * 1.1,
      biome: 'desert',
      tint: (idx % 3) * 0.33,
    });
  });

  cachedObstacles = list;
  return list;
}
