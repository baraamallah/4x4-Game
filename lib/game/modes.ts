import type { GameMode, ModeProgress } from './types';
import { getTerrainHeight } from './terrain';

export interface WaypointDef {
  x: number;
  z: number;
  radius: number;
  label: string;
}

// Trail Challenge: 8 scenic checkpoints looping across Forest Bridge -> Mountain Foothills -> Desert Dunes -> Swamp Crossing -> Basecamp Finish
export const TRAIL_CHECKPOINTS: WaypointDef[] = [
  { x: -14, z: -26, radius: 7.5, label: 'Timber Bridge Approach' },
  { x: -14, z: -56, radius: 7.5, label: 'North Pine Crossing' },
  { x: 26, z: -52, radius: 8.0, label: 'Granite Foothills' },
  { x: 58, z: -78, radius: 8.0, label: 'Ridgeline Switchback' },
  { x: 64, z: 18, radius: 8.5, label: 'Red Mesa Gateway' },
  { x: 96, z: 66, radius: 8.5, label: 'Sandstone Dune Crest' },
  { x: -38, z: 42, radius: 8.5, label: 'Cypress Bog Ford' },
  { x: 0, z: 2, radius: 8.0, label: 'Basecamp Finish' },
];

// Hill Climb: Start at mountain trailhead, climb to Mt. Ridgeline Summit
export const HILL_CLIMB_START = { x: 8, z: -18, headingRad: 0.65 };
export const HILL_CLIMB_CHECKPOINTS: WaypointDef[] = [
  { x: 28, z: -34, radius: 8.5, label: 'Lower Ridge Gate' },
  { x: 58, z: -60, radius: 8.5, label: 'Boulder Switchback' },
  { x: 68, z: -88, radius: 8.5, label: 'Cliffside Traverse' },
  { x: 42, z: -106, radius: 8.5, label: 'Upper Hairpin' },
  { x: 58, z: -124, radius: 9.0, label: 'Mt. Ridgeline Summit' },
];

// Recovery Mission: Stranded 4x4 bogged down in Swamp basin, tow to Dry Extraction Pad
export const RECOVERY_RIG_SPAWN = { x: -76, z: 68 };
export const RECOVERY_EXTRACTION_PAD = { x: -18, z: 18, radius: 11.5, label: 'Dry Extraction Pad' };

export function getModeSpawn(mode: GameMode): { x: number; z: number; headingRad: number } {
  switch (mode) {
    case 'hill_climb':
      return HILL_CLIMB_START;
    case 'trail_challenge':
      return { x: -12, z: -4, headingRad: -0.1 };
    case 'recovery':
      return { x: -24, z: 20, headingRad: -2.25 }; // facing SW toward Swamp bog
    case 'free_roam':
    default:
      return { x: 0, z: 6, headingRad: -0.22 }; // scenic overlook facing bridge & Mt. Ridgeline
  }
}

export function createInitialModeProgress(mode: GameMode, bestTimeSec: number | null = null): ModeProgress {
  const summitY = getTerrainHeight(58, -124);
  const startPos = getModeSpawn(mode);
  const startAlt = getTerrainHeight(startPos.x, startPos.z);

  return {
    mode,
    elapsedSec: 0,
    penalties: 0,
    checkpointIndex: 0,
    totalCheckpoints:
      mode === 'trail_challenge'
        ? TRAIL_CHECKPOINTS.length
        : mode === 'hill_climb'
          ? HILL_CLIMB_CHECKPOINTS.length
          : 0,
    altitudeM: startAlt,
    targetAltitudeM: summitY,
    recoveryAttached: false,
    recoveryDistanceM: Math.hypot(
      RECOVERY_RIG_SPAWN.x - RECOVERY_EXTRACTION_PAD.x,
      RECOVERY_RIG_SPAWN.z - RECOVERY_EXTRACTION_PAD.z
    ),
    completed: false,
    bestTimeSec,
  };
}

export function getActiveWaypoint(
  progress: ModeProgress,
  recoveryRigPos?: { x: number; z: number }
): { x: number; z: number; label: string; radius: number } | null {
  if (progress.completed) return null;

  if (progress.mode === 'trail_challenge') {
    const cp = TRAIL_CHECKPOINTS[progress.checkpointIndex];
    return cp ? { x: cp.x, z: cp.z, label: cp.label, radius: cp.radius } : null;
  }

  if (progress.mode === 'hill_climb') {
    const cp = HILL_CLIMB_CHECKPOINTS[progress.checkpointIndex];
    return cp ? { x: cp.x, z: cp.z, label: cp.label, radius: cp.radius } : null;
  }

  if (progress.mode === 'recovery') {
    if (!progress.recoveryAttached && recoveryRigPos) {
      return {
        x: recoveryRigPos.x,
        z: recoveryRigPos.z,
        label: 'Attach Winch [T] to Stranded 4×4',
        radius: 10,
      };
    }
    return {
      x: RECOVERY_EXTRACTION_PAD.x,
      z: RECOVERY_EXTRACTION_PAD.z,
      label: RECOVERY_EXTRACTION_PAD.label,
      radius: RECOVERY_EXTRACTION_PAD.radius,
    };
  }

  return null;
}

export function stepModeProgress(
  progress: ModeProgress,
  playerX: number,
  playerY: number,
  playerZ: number,
  winchTargetType: 'anchor' | 'recovery' | 'none',
  dt: number,
  recoveryRigPos?: { x: number; z: number }
): { checkpointHit: boolean; modeJustCompleted: boolean } {
  if (progress.completed) {
    return { checkpointHit: false, modeJustCompleted: false };
  }

  progress.elapsedSec += dt;
  progress.altitudeM = playerY;

  let checkpointHit = false;
  let modeJustCompleted = false;

  if (progress.mode === 'trail_challenge') {
    const cp = TRAIL_CHECKPOINTS[progress.checkpointIndex];
    if (cp && Math.hypot(playerX - cp.x, playerZ - cp.z) <= cp.radius) {
      progress.checkpointIndex += 1;
      checkpointHit = true;
      if (progress.checkpointIndex >= TRAIL_CHECKPOINTS.length) {
        progress.completed = true;
        modeJustCompleted = true;
      }
    }
  } else if (progress.mode === 'hill_climb') {
    const cp = HILL_CLIMB_CHECKPOINTS[progress.checkpointIndex];
    if (cp && Math.hypot(playerX - cp.x, playerZ - cp.z) <= cp.radius) {
      progress.checkpointIndex += 1;
      checkpointHit = true;
      if (progress.checkpointIndex >= HILL_CLIMB_CHECKPOINTS.length) {
        progress.completed = true;
        modeJustCompleted = true;
      }
    }
  } else if (progress.mode === 'recovery' && recoveryRigPos) {
    progress.recoveryAttached = winchTargetType === 'recovery';
    const rigDistToPad = Math.hypot(
      recoveryRigPos.x - RECOVERY_EXTRACTION_PAD.x,
      recoveryRigPos.z - RECOVERY_EXTRACTION_PAD.z
    );
    progress.recoveryDistanceM = rigDistToPad;
    if (rigDistToPad <= RECOVERY_EXTRACTION_PAD.radius) {
      progress.completed = true;
      modeJustCompleted = true;
    }
  }

  if (modeJustCompleted) {
    const finalScoreTime = progress.elapsedSec + progress.penalties * 5;
    if (progress.bestTimeSec === null || finalScoreTime < progress.bestTimeSec) {
      progress.bestTimeSec = finalScoreTime;
    }
  }

  return { checkpointHit, modeJustCompleted };
}
