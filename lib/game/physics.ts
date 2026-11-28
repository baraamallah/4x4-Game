import type {
  DriverInputs,
  SurfaceMaterial,
  TransmissionMode,
  VehiclePhysicsState,
  VehicleSpec,
  WheelRuntimeState,
} from './types';
import {
  PLAYABLE_RADIUS,
  SURFACE_PHYSICS,
  WATER_LEVEL,
  WINCH_ANCHORS,
  getBiomeAt,
  getSurfaceMaterialAt,
  getTerrainHeight,
  getWorldObstacles,
} from './terrain';

const GRAVITY = 9.81;

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

// Pure quaternion / vector helpers (zero THREE dependency so server & node:test run fast)
export function rotateVecByQuat(
  vx: number,
  vy: number,
  vz: number,
  qx: number,
  qy: number,
  qz: number,
  qw: number
): Vec3 {
  const ix = qw * vx + qy * vz - qz * vy;
  const iy = qw * vy + qz * vx - qx * vz;
  const iz = qw * vz + qx * vy - qy * vx;
  const iw = -qx * vx - qy * vy - qz * vz;

  return {
    x: ix * qw + iw * -qx + iy * -qz - iz * -qy,
    y: iy * qw + iw * -qy + iz * -qx - ix * -qz,
    z: iz * qw + iw * -qz + ix * -qy - iy * -qx,
  };
}

function normalizeQuat(s: VehiclePhysicsState): void {
  const len = Math.hypot(s.qx, s.qy, s.qz, s.qw) || 1;
  s.qx /= len;
  s.qy /= len;
  s.qz /= len;
  s.qw /= len;
}

export function getHeadingFromQuat(qx: number, qy: number, qz: number, qw: number): number {
  const fwd = rotateVecByQuat(0, 0, -1, qx, qy, qz, qw);
  return Math.atan2(fwd.x, -fwd.z);
}

export function createInitialVehicleState(
  spec: VehicleSpec,
  spawnX = 0,
  spawnZ = 0,
  headingRad = 0
): VehiclePhysicsState {
  const groundY = getTerrainHeight(spawnX, spawnZ);
  // Match physics wheel mount offset (-0.18) so tires rest flush on terrain with zero clipping
  const startY = groundY + spec.wheelRadius + spec.suspensionRestLength * 0.68 + 0.18;

  // Yaw quaternion around Y axis (headingRad=0 faces -Z)
  const halfYaw = -headingRad * 0.5;
  const qy = Math.sin(halfYaw);
  const qw = Math.cos(halfYaw);

  const halfTrack = spec.trackWidth * 0.5;
  const halfBase = spec.wheelbase * 0.5;

  const makeWheel = (
    id: 'FL' | 'FR' | 'RL' | 'RR',
    localX: number,
    localZ: number,
    isFront: boolean
  ): WheelRuntimeState => ({
    id,
    localX,
    localZ,
    isFront,
    compression: 0.35,
    suspensionLength: spec.suspensionRestLength * 0.65,
    grounded: true,
    spinAngle: 0,
    angularVel: 0,
    steerAngle: 0,
    slipRatio: 0,
    surface: getSurfaceMaterialAt(spawnX, spawnZ),
    worldX: spawnX + localX,
    worldY: groundY + spec.wheelRadius,
    worldZ: spawnZ + localZ,
    sinkDepth: 0,
  });

  return {
    x: spawnX,
    y: startY,
    z: spawnZ,
    vx: 0,
    vy: 0,
    vz: 0,
    qx: 0,
    qy,
    qz: 0,
    qw,
    wx: 0,
    wy: 0,
    wz: 0,
    speedKmh: 0,
    topSpeedRecordKmh: 0,
    forwardSpeedMs: 0,
    rpm: spec.idleRpm,
    gear: 1,
    throttle: 0,
    brake: 0,
    steerInput: 0,
    handbrake: false,
    boostActive: false,
    boostChargePct: 100,
    awd: true,
    lowRange: false,
    diffLock: false,
    headlights: false,
    brakingLights: false,
    fuelPct: 100,
    conditionPct: 100,
    chassisDamage: 0,
    suspensionDamage: 0,
    engineDamage: 0,
    flippedTimer: 0,
    isFlipped: false,
    inWaterDepth: 0,
    dominantSurface: getSurfaceMaterialAt(spawnX, spawnZ),
    biome: getBiomeAt(spawnX, spawnZ),
    wheels: [
      makeWheel('FL', -halfTrack, -halfBase, true),
      makeWheel('FR', halfTrack, -halfBase, true),
      makeWheel('RL', -halfTrack, halfBase, false),
      makeWheel('RR', halfTrack, halfBase, false),
    ],
    winchActive: false,
    winchTargetX: 0,
    winchTargetY: 0,
    winchTargetZ: 0,
    winchTargetType: 'none',
    winchLength: 0,
    lastImpactMagnitude: 0,
  };
}

export function recoverVehicle(state: VehiclePhysicsState, spec: VehicleSpec): void {
  const heading = getHeadingFromQuat(state.qx, state.qy, state.qz, state.qw);
  const dist = Math.hypot(state.x, state.z);
  if (dist > PLAYABLE_RADIUS - 10) {
    const scale = (PLAYABLE_RADIUS - 14) / dist;
    state.x *= scale;
    state.z *= scale;
  }
  const groundY = getTerrainHeight(state.x, state.z);
  state.y = groundY + spec.wheelRadius + spec.suspensionRestLength * 0.72 + 0.3;
  state.vx = 0;
  state.vy = 0;
  state.vz = 0;
  state.wx = 0;
  state.wy = 0;
  state.wz = 0;
  const halfYaw = -heading * 0.5;
  state.qx = 0;
  state.qy = Math.sin(halfYaw);
  state.qz = 0;
  state.qw = Math.cos(halfYaw);
  state.flippedTimer = 0;
  state.isFlipped = false;
  state.winchActive = false;
  state.winchTargetType = 'none';
  state.boostActive = false;
}

export interface RemoteVehicleCollider {
  id: string;
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface RecoveryTargetCollider {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
}

export function findNearestWinchTarget(
  state: VehiclePhysicsState,
  recoveryRig?: RecoveryTargetCollider | null,
  maxDist = 28
): { x: number; y: number; z: number; type: 'anchor' | 'recovery'; label: string; dist: number } | null {
  let best: { x: number; y: number; z: number; type: 'anchor' | 'recovery'; label: string; dist: number } | null =
    null;

  if (recoveryRig) {
    const d = Math.hypot(recoveryRig.x - state.x, recoveryRig.z - state.z);
    if (d <= maxDist) {
      best = {
        x: recoveryRig.x,
        y: recoveryRig.y + 0.85,
        z: recoveryRig.z,
        type: 'recovery',
        label: 'Stranded 4×4 Rig',
        dist: d,
      };
    }
  }

  for (const anchor of WINCH_ANCHORS) {
    const d = Math.hypot(anchor.x - state.x, anchor.z - state.z);
    if (d <= maxDist && (!best || d < best.dist)) {
      best = {
        x: anchor.x,
        y: anchor.y,
        z: anchor.z,
        type: 'anchor',
        label: anchor.label,
        dist: d,
      };
    }
  }

  return best;
}

export function getEngineTorqueCurve(rpmNorm: number): number {
  if (rpmNorm < 0.15) return 0.78 + rpmNorm * 1.4;
  if (rpmNorm < 0.72) return 0.96 + Math.sin(((rpmNorm - 0.15) / 0.57) * Math.PI) * 0.12;
  return Math.max(0.7, 1.02 - (rpmNorm - 0.72) * 0.95);
}

export function applyDamageAndImpact(state: VehiclePhysicsState, impactSpeedMs: number): void {
  state.lastImpactMagnitude = Math.max(state.lastImpactMagnitude, impactSpeedMs);
  const dmg = Math.max(0, (impactSpeedMs - 2.6) * 1.25);
  state.chassisDamage = Math.min(100, state.chassisDamage + dmg);
  state.suspensionDamage = Math.min(100, state.suspensionDamage + dmg * 0.45);
  state.engineDamage = Math.min(100, state.engineDamage + dmg * 0.3);
  state.conditionPct = Math.max(
    10,
    100 - (state.chassisDamage * 0.5 + state.suspensionDamage * 0.3 + state.engineDamage * 0.2)
  );
}

export function stepVehiclePhysics(
  state: VehiclePhysicsState,
  spec: VehicleSpec,
  inputs: DriverInputs,
  dt: number,
  transmission: TransmissionMode = 'auto',
  remoteVehicles: RemoteVehicleCollider[] = [],
  recoveryRig?: RecoveryTargetCollider | null
): void {
  state.lastImpactMagnitude = 0;

  const maxSubDt = 1 / 90;
  const steps = Math.max(1, Math.min(6, Math.ceil(dt / maxSubDt)));
  const h = dt / steps;

  if (transmission === 'manual') {
    if (inputs.shiftUp && state.gear < spec.gearRatios.length) {
      state.gear += 1;
    }
    if (inputs.shiftDown && state.gear > -1) {
      state.gear -= 1;
    }
  }

  for (let s = 0; s < steps; s++) {
    stepSingleSubstep(state, spec, inputs, h, transmission, remoteVehicles, recoveryRig);
  }
}

function stepSingleSubstep(
  state: VehiclePhysicsState,
  spec: VehicleSpec,
  inputs: DriverInputs,
  dt: number,
  transmission: TransmissionMode,
  remoteVehicles: RemoteVehicleCollider[],
  recoveryRig?: RecoveryTargetCollider | null
): void {
  const mass = spec.massKg;
  const Ix = mass * (spec.wheelbase * spec.wheelbase + 1.2) * 0.16;
  const Iy = mass * (spec.trackWidth * spec.trackWidth + spec.wheelbase * spec.wheelbase) * 0.14;
  const Iz = mass * (spec.trackWidth * spec.trackWidth + 1.2) * 0.18;

  const right = rotateVecByQuat(1, 0, 0, state.qx, state.qy, state.qz, state.qw);
  const up = rotateVecByQuat(0, 1, 0, state.qx, state.qy, state.qz, state.qw);
  const forward = rotateVecByQuat(0, 0, -1, state.qx, state.qy, state.qz, state.qw);

  const forwardSpeed = state.vx * forward.x + state.vy * forward.y + state.vz * forward.z;
  const lateralSpeed = state.vx * right.x + state.vy * right.y + state.vz * right.z;
  state.forwardSpeedMs = forwardSpeed;
  state.speedKmh = Math.hypot(state.vx, state.vz) * 3.6;
  if (state.speedKmh > state.topSpeedRecordKmh) {
    state.topSpeedRecordKmh = state.speedKmh;
  }

  // Smooth high-speed steering authority so 240+ km/h stays composed and stable
  const speedSteerScale = 1 / (1 + Math.abs(forwardSpeed) * 0.056);
  const targetSteer = -inputs.steer * spec.maxSteerRad * speedSteerScale;
  state.steerInput += (targetSteer - state.steerInput) * Math.min(1, dt * 11);

  let effectiveThrottle = inputs.throttle;
  let effectiveBrake = inputs.brake;

  if (transmission === 'auto') {
    if (inputs.brake > 0.1 && forwardSpeed < 0.75 && inputs.throttle < 0.1) {
      state.gear = -1;
      effectiveThrottle = inputs.brake;
      effectiveBrake = 0;
    } else if (inputs.throttle > 0.1 && state.gear === -1 && forwardSpeed > -0.75) {
      state.gear = 1;
      effectiveThrottle = inputs.throttle;
      effectiveBrake = 0;
    } else if (state.gear === -1 && inputs.throttle > 0.1 && forwardSpeed <= -0.75) {
      effectiveThrottle = 0;
      effectiveBrake = inputs.throttle;
    } else if (state.gear <= 0) {
      state.gear = 1;
    }
  } else if (state.gear === 0) {
    effectiveThrottle = 0;
  }

  // Turbo Boost / Overdrive handling
  const wantsBoost = inputs.boost && !state.winchActive && !state.lowRange && effectiveThrottle > 0.25 && state.gear >= 1;
  if (wantsBoost && state.boostChargePct > 2) {
    state.boostActive = true;
    state.boostChargePct = Math.max(0, state.boostChargePct - dt * 22);
  } else {
    state.boostActive = false;
    state.boostChargePct = Math.min(100, state.boostChargePct + dt * 11);
  }

  const hasFuel = state.fuelPct > 0.05;
  const conditionMult = 0.65 + 0.35 * (state.conditionPct / 100);
  const boostTorqueScale = state.boostActive ? spec.boostMultiplier : 1.0;
  const engineOutputScale = (hasFuel ? 1.0 : 0.25) * conditionMult * boostTorqueScale;

  state.throttle = effectiveThrottle;
  state.brake = effectiveBrake;
  state.handbrake = inputs.handbrake;
  state.brakingLights = effectiveBrake > 0.08 || inputs.handbrake;

  const gearRatio =
    state.gear === -1
      ? spec.reverseRatio
      : state.gear === 0
        ? 0
        : spec.gearRatios[Math.max(0, Math.min(spec.gearRatios.length - 1, state.gear - 1))];

  const lowMult = state.lowRange ? spec.lowRangeMultiplier : 1.0;
  const totalRatio = gearRatio * spec.finalDrive * lowMult;

  const drivenWheelOmega = state.awd
    ? (state.wheels[0].angularVel +
        state.wheels[1].angularVel +
        state.wheels[2].angularVel +
        state.wheels[3].angularVel) *
      0.25
    : (state.wheels[2].angularVel + state.wheels[3].angularVel) * 0.5;

  const wheelSpeedRpm = Math.abs(drivenWheelOmega) * (60 / (2 * Math.PI)) * totalRatio * 0.68;
  const targetRpm =
    state.gear === 0
      ? spec.idleRpm + effectiveThrottle * (spec.maxRpm - spec.idleRpm) * 0.85
      : Math.max(
          spec.idleRpm + effectiveThrottle * 700,
          Math.min(spec.maxRpm, wheelSpeedRpm + effectiveThrottle * 620)
        );

  state.rpm += (targetRpm - state.rpm) * Math.min(1, dt * 10);

  if (transmission === 'auto' && state.gear >= 1) {
    const shiftUpRpm = state.lowRange ? spec.maxRpm * 0.86 : spec.maxRpm * 0.84;
    const shiftDownRpm = spec.maxRpm * 0.36;
    if (state.rpm > shiftUpRpm && state.gear < spec.gearRatios.length && effectiveThrottle > 0.2) {
      state.gear += 1;
    } else if (state.rpm < shiftDownRpm && state.gear > 1) {
      state.gear -= 1;
    }
  }

  if (effectiveThrottle > 0.05 && state.fuelPct > 0) {
    const consumption = (0.04 + effectiveThrottle * 0.13 * (state.boostActive ? 1.45 : 1.0)) * dt;
    state.fuelPct = Math.max(0, state.fuelPct - consumption);
  }

  const rpmNorm = Math.max(0, Math.min(1, (state.rpm - spec.idleRpm) / (spec.maxRpm - spec.idleRpm)));
  const torqueCurve = getEngineTorqueCurve(rpmNorm);
  const driveSign = state.gear === -1 ? -1 : state.gear === 0 ? 0 : 1;
  // Scale high-gear torque smoothly so Baja & Rally pull hard all the way to 238–268 km/h
  const highGearAssist = state.gear >= 3 ? 1 + (state.gear - 2) * 0.34 : 1.0;
  const totalWheelTorque =
    driveSign *
    effectiveThrottle *
    spec.maxTorqueNm *
    torqueCurve *
    totalRatio *
    0.98 *
    highGearAssist *
    engineOutputScale;

  let fx = 0;
  let fy = -mass * GRAVITY;
  let fz = 0;
  let tx = 0;
  let ty = 0;
  let tz = 0;

  const prevCompressions = state.wheels.map((w) => w.compression);
  let groundedCount = 0;
  const surfaceCounts: Partial<Record<SurfaceMaterial, number>> = {};
  const wheelNormalLoads = [0, 0, 0, 0];

  for (let i = 0; i < 4; i++) {
    const w = state.wheels[i];
    w.steerAngle = w.isFront ? state.steerInput : 0;

    const rel = rotateVecByQuat(w.localX, -0.18, w.localZ, state.qx, state.qy, state.qz, state.qw);
    const mountX = state.x + rel.x;
    const mountY = state.y + rel.y;
    const mountZ = state.z + rel.z;

    const surface = getSurfaceMaterialAt(mountX, mountZ);
    w.surface = surface;
    surfaceCounts[surface] = (surfaceCounts[surface] || 0) + 1;
    const surfProps = SURFACE_PHYSICS[surface];

    const targetSink =
      surfProps.sinkDepthMax *
      Math.max(0.35, Math.min(1.0, 0.55 + Math.abs(w.slipRatio) * 0.45)) *
      (1.15 - spec.mudClearance * 0.55);
    w.sinkDepth += (targetSink - w.sinkDepth) * Math.min(1, dt * 3.5);

    const groundY = getTerrainHeight(mountX, mountZ) - w.sinkDepth;

    const maxRay = spec.suspensionRestLength + spec.wheelRadius;
    const heightAboveGround = mountY - groundY;

    if (heightAboveGround < maxRay && up.y > 0.2) {
      w.grounded = true;
      groundedCount++;

      const suspLen = Math.max(
        spec.suspensionRestLength - spec.suspensionMaxTravel,
        heightAboveGround - spec.wheelRadius
      );
      const compressionDist = Math.max(0, spec.suspensionRestLength - suspLen);
      const normComp = Math.max(0, Math.min(1, compressionDist / spec.suspensionMaxTravel));
      const compVel = ((normComp - prevCompressions[i]) * spec.suspensionMaxTravel) / dt;

      w.suspensionLength = suspLen;
      w.compression = normComp;
      w.worldX = mountX;
      w.worldY = groundY + spec.wheelRadius;
      w.worldZ = mountZ;

      // Progressive bypass coilover spring + quadratic bump-stop above 75% travel
      const damperCoeff = compVel >= 0 ? spec.damperCompression : spec.damperRebound;
      const progressiveBoost = normComp > 0.72 ? Math.pow((normComp - 0.72) / 0.28, 2) * spec.springStiffness * 0.52 : 0;
      let springForce = spec.springStiffness * compressionDist + progressiveBoost + damperCoeff * compVel;

      if (heightAboveGround < spec.wheelRadius + (spec.suspensionRestLength - spec.suspensionMaxTravel)) {
        const penetration =
          spec.wheelRadius + (spec.suspensionRestLength - spec.suspensionMaxTravel) - heightAboveGround;
        springForce += penetration * spec.springStiffness * 3.2;
      }

      springForce = Math.max(0, Math.min(mass * GRAVITY * 3.6, springForce));
      wheelNormalLoads[i] = springForce;

      const sux = up.x * 0.72;
      const suy = up.y * 0.72 + 0.28;
      const suz = up.z * 0.72;
      const sfX = sux * springForce;
      const sfY = suy * springForce;
      const sfZ = suz * springForce;

      fx += sfX;
      fy += sfY;
      fz += sfZ;

      tx += rel.y * sfZ - rel.z * sfY;
      ty += rel.z * sfX - rel.x * sfZ;
      tz += rel.x * sfY - rel.y * sfX;
    } else {
      w.grounded = false;
      w.compression = Math.max(0, w.compression - dt * 4);
      w.suspensionLength = spec.suspensionRestLength;
      w.worldX = mountX - up.x * spec.suspensionRestLength;
      w.worldY = mountY - up.y * spec.suspensionRestLength;
      w.worldZ = mountZ - up.z * spec.suspensionRestLength;
    }
  }

  // Anti-roll bars
  const applyAntiRoll = (leftIdx: number, rightIdx: number) => {
    const wL = state.wheels[leftIdx];
    const wR = state.wheels[rightIdx];
    const diff = (wL.compression - wR.compression) * spec.suspensionMaxTravel;
    const arbForce = diff * spec.antiRollStiffness;
    if (wL.grounded) {
      const relL = rotateVecByQuat(wL.localX, -0.18, wL.localZ, state.qx, state.qy, state.qz, state.qw);
      tx += relL.y * (up.z * arbForce) - relL.z * (up.y * arbForce);
      tz += relL.x * (up.y * arbForce) - relL.y * (up.x * arbForce);
    }
    if (wR.grounded) {
      const relR = rotateVecByQuat(wR.localX, -0.18, wR.localZ, state.qx, state.qy, state.qz, state.qw);
      const f = -arbForce;
      tx += relR.y * (up.z * f) - relR.z * (up.y * f);
      tz += relR.x * (up.y * f) - relR.y * (up.x * f);
    }
  };
  applyAntiRoll(0, 1);
  applyAntiRoll(2, 3);

  const drivenCount = state.awd ? 4 : 2;
  for (let i = 0; i < 4; i++) {
    const w = state.wheels[i];
    const isDriven = state.awd || !w.isFront;
    const surfProps = SURFACE_PHYSICS[w.surface];

    if (!w.grounded) {
      if (isDriven && Math.abs(totalWheelTorque) > 10) {
        w.angularVel += (totalWheelTorque / (drivenCount * 45)) * dt;
      } else {
        w.angularVel *= Math.max(0, 1 - dt * 2.5);
      }
      w.angularVel = Math.max(-130, Math.min(130, w.angularVel));
      w.spinAngle += w.angularVel * dt;
      w.slipRatio = 0;
      continue;
    }

    const normalLoad = wheelNormalLoads[i];
    const rel = rotateVecByQuat(w.localX, -0.32, w.localZ, state.qx, state.qy, state.qz, state.qw);

    const pvx = state.vx + (state.wy * rel.z - state.wz * rel.y);
    const pvy = state.vy + (state.wz * rel.x - state.wx * rel.z);
    const pvz = state.vz + (state.wx * rel.y - state.wy * rel.x);

    const cosS = Math.cos(w.steerAngle);
    const sinS = Math.sin(w.steerAngle);
    const wfX = forward.x * cosS - right.x * sinS;
    const wfY = forward.y * cosS - right.y * sinS;
    const wfZ = forward.z * cosS - right.z * sinS;

    const wrX = right.x * cosS + forward.x * sinS;
    const wrY = right.y * cosS + forward.y * sinS;
    const wrZ = right.z * cosS + forward.z * sinS;

    const vLong = pvx * wfX + pvy * wfY + pvz * wfZ;
    const vLat = pvx * wrX + pvy * wrY + pvz * wrZ;

    const diffBoost = state.diffLock || state.lowRange ? 1.18 : 1.0;
    const muLong = surfProps.grip * spec.tireGripMultiplier * diffBoost;
    const muLat = surfProps.lateralGrip * spec.tireGripMultiplier * (inputs.handbrake && !w.isFront ? 0.28 : 1.0);

    let reqLongForce = 0;
    if (isDriven) {
      reqLongForce += totalWheelTorque / (drivenCount * spec.wheelRadius);
    }

    const brakePower = spec.massKg * 5.6;
    if (effectiveBrake > 0.02) {
      if (Math.abs(vLong) > 0.15) {
        reqLongForce -= Math.sign(vLong) * effectiveBrake * brakePower;
      } else {
        reqLongForce -= vLong * mass * 2.5 * effectiveBrake;
      }
    }
    if (inputs.handbrake && !w.isFront) {
      if (Math.abs(vLong) > 0.12) {
        reqLongForce -= Math.sign(vLong) * brakePower * 1.35;
      } else {
        reqLongForce -= vLong * mass * 4.5;
      }
    }

    const cappedSpeed = Math.sign(vLong) * Math.min(16, Math.abs(vLong));
    const rollResist = -cappedSpeed * normalLoad * surfProps.rollingResistance * 0.22;
    reqLongForce += rollResist;

    const maxLongF = normalLoad * muLong * 1.24;
    const clampedLongF = Math.max(-maxLongF, Math.min(maxLongF, reqLongForce));

    const excessForce = reqLongForce - clampedLongF;
    const targetOmega =
      inputs.handbrake && !w.isFront
        ? 0
        : vLong / spec.wheelRadius + (excessForce / Math.max(600, normalLoad)) * 10.5;
    w.angularVel += (targetOmega - w.angularVel) * Math.min(1, dt * 16);
    w.spinAngle += w.angularVel * dt;
    w.slipRatio = Math.max(
      -1,
      Math.min(1, (w.angularVel * spec.wheelRadius - vLong) / Math.max(2.5, Math.abs(vLong) + 2.5))
    );

    const maxLatF = normalLoad * muLat * 1.28;
    const rawLatF = -vLat * normalLoad * 1.5;
    const clampedLatF = Math.max(-maxLatF, Math.min(maxLatF, rawLatF));

    const tfX = wfX * clampedLongF + wrX * clampedLatF;
    const tfY = wfY * clampedLongF + wrY * clampedLatF;
    const tfZ = wfZ * clampedLongF + wrZ * clampedLatF;

    fx += tfX;
    fy += tfY;
    fz += tfZ;

    const rx = rel.x;
    const ry = rel.y * 0.42;
    const rz = rel.z;
    tx += ry * tfZ - rz * tfY;
    ty += rz * tfX - rx * tfZ;
    tz += rx * tfY - ry * tfX;
  }

  // Water buoyancy & hydrodynamic drag
  const waterDepth = Math.max(0, WATER_LEVEL - (state.y - spec.wheelRadius * 0.9));
  state.inWaterDepth = waterDepth;
  if (waterDepth > 0.05) {
    const dragFactor = Math.min(1.5, waterDepth * 1.45);
    fx -= state.vx * mass * dragFactor * 0.85;
    fz -= state.vz * mass * dragFactor * 0.85;
    fy += Math.min(mass * GRAVITY * 0.55, waterDepth * mass * 2.8);
  }

  // High-speed aerodynamic drag + downforce planting chassis at 150-268 km/h
  const speedSq = state.vx * state.vx + state.vy * state.vy + state.vz * state.vz;
  const speed = Math.sqrt(speedSq);
  const aeroDrag = 0.2 * speed;
  fx -= state.vx * aeroDrag;
  fy -= state.vy * aeroDrag;
  fz -= state.vz * aeroDrag;
  if (groundedCount > 0 && speed > 15) {
    fy -= speedSq * spec.downforceCoeff * 1.15;
  }

  // Direct turbo overdrive thrust when boost is active and wheels are grounded
  if (state.boostActive && groundedCount >= 2) {
    const boostForce = mass * 7.8;
    fx += forward.x * boostForce;
    fy += forward.y * boostForce * 0.25;
    fz += forward.z * boostForce;
  }

  // Winch cable physics
  if (state.winchActive) {
    if (state.winchTargetType === 'recovery' && recoveryRig) {
      state.winchTargetX = recoveryRig.x;
      state.winchTargetY = recoveryRig.y + 0.85;
      state.winchTargetZ = recoveryRig.z;
    }

    const dx = state.winchTargetX - state.x;
    const dy = state.winchTargetY - state.y;
    const dz = state.winchTargetZ - state.z;
    const dist = Math.hypot(dx, dy, dz) || 0.01;
    state.winchLength = dist;

    if (state.winchTargetType === 'anchor') {
      if (inputs.winchPull || dist > 3.2) {
        const pullStrength = inputs.winchPull ? mass * 8.8 : mass * 2.6;
        fx += (dx / dist) * pullStrength;
        fy += Math.max(0, (dy / dist) * pullStrength * 0.45);
        fz += (dz / dist) * pullStrength;
      }
      if (dist < 2.8) {
        state.winchActive = false;
        state.winchTargetType = 'none';
      }
    } else if (state.winchTargetType === 'recovery' && recoveryRig) {
      const ropeRest = 7.2;
      if (dist > ropeRest) {
        const stretch = Math.min(10, dist - ropeRest);
        const tension = stretch * 5200;
        const nx = dx / dist;
        const nz = dz / dist;
        fx += nx * tension * 0.34;
        fz += nz * tension * 0.34;
        recoveryRig.vx -= nx * (tension / 1900) * dt;
        recoveryRig.vz -= nz * (tension / 1900) * dt;
      }
      if (inputs.winchPull && dist > 4.2) {
        const nx = dx / dist;
        const nz = dz / dist;
        recoveryRig.vx -= nx * 4.5 * dt;
        recoveryRig.vz -= nz * 4.5 * dt;
      }
    }
  }

  // Integrate linear velocity
  state.vx += (fx / mass) * dt;
  state.vy += (fy / mass) * dt;
  state.vz += (fz / mass) * dt;

  // Per-vehicle top speed cap (boost raises ceiling by +14%)
  const topMs = (spec.topSpeedKmh / 3.6) * (state.boostActive ? 1.14 : 1.0);
  const maxSpeedMs = state.lowRange ? 13.5 : topMs;
  const horizSpeed = Math.hypot(state.vx, state.vz);
  if (horizSpeed > maxSpeedMs) {
    const ratio = maxSpeedMs / horizSpeed;
    state.vx *= ratio;
    state.vz *= ratio;
  }

  // Integrate angular velocity
  const localTx = tx * right.x + ty * right.y + tz * right.z;
  const localTy = tx * up.x + ty * up.y + tz * up.z;
  const localTz = tx * forward.x + ty * forward.y + tz * forward.z;

  const dWxLocal = (localTx / Ix) * dt;
  const dWyLocal = (localTy / Iy) * dt;
  const dWzLocal = (localTz / Iz) * dt;

  state.wx += right.x * dWxLocal + up.x * dWyLocal + forward.x * dWzLocal;
  state.wy += right.y * dWxLocal + up.y * dWyLocal + forward.y * dWzLocal;
  state.wz += right.z * dWxLocal + up.z * dWyLocal + forward.z * dWzLocal;

  const angDamp = groundedCount > 0 ? Math.exp(-3.6 * dt) : Math.exp(-1.2 * dt);
  state.wx *= angDamp;
  state.wy *= Math.exp(-3.0 * dt);
  state.wz *= angDamp;

  state.x += state.vx * dt;
  state.y += state.vy * dt;
  state.z += state.vz * dt;

  const dqx = 0.5 * (state.wx * state.qw + state.wy * state.qz - state.wz * state.qy) * dt;
  const dqy = 0.5 * (state.wy * state.qw + state.wz * state.qx - state.wx * state.qz) * dt;
  const dqz = 0.5 * (state.wz * state.qw + state.wx * state.qy - state.wy * state.qx) * dt;
  const dqw = 0.5 * (-state.wx * state.qx - state.wy * state.qy - state.wz * state.qz) * dt;
  state.qx += dqx;
  state.qy += dqy;
  state.qz += dqz;
  state.qw += dqw;
  normalizeQuat(state);

  // Chassis belly/roof terrain collision guard
  const centerGroundY = getTerrainHeight(state.x, state.z);
  const minChassisY = centerGroundY + (up.y < 0.35 ? 0.68 : 0.44);
  if (state.y < minChassisY) {
    const impactVy = Math.abs(state.vy);
    state.y = minChassisY;
    if (state.vy < 0) state.vy = -state.vy * 0.14;
    if (impactVy > 5.0) {
      applyDamageAndImpact(state, impactVy * 0.65);
    }
    if (up.y < 0.35) {
      state.vx *= Math.exp(-3.5 * dt);
      state.vz *= Math.exp(-3.5 * dt);
    }
  }

  // Static obstacle collisions
  const vehicleRadius = Math.max(spec.trackWidth, spec.wheelbase) * 0.44;
  const obstacles = getWorldObstacles();
  for (let i = 0; i < obstacles.length; i++) {
    const obs = obstacles[i];
    const dx = state.x - obs.x;
    const dz = state.z - obs.z;
    const minDist = vehicleRadius + obs.radius;
    const distSq = dx * dx + dz * dz;
    if (distSq < minDist * minDist && distSq > 0.0001) {
      if (state.y - 0.5 < obs.y + obs.height) {
        const dist = Math.sqrt(distSq);
        const nx = dx / dist;
        const nz = dz / dist;
        const overlap = minDist - dist;

        state.x += nx * overlap;
        state.z += nz * overlap;

        const vn = state.vx * nx + state.vz * nz;
        if (vn < 0) {
          const impactSpeed = -vn;
          const restitution = 0.25;
          state.vx -= (1 + restitution) * vn * nx;
          state.vz -= (1 + restitution) * vn * nz;
          state.vx *= 0.88;
          state.vz *= 0.88;
          state.wy += (nx * forward.z - nz * forward.x) * Math.min(2.2, impactSpeed * 0.18);

          if (impactSpeed > 2.5) {
            applyDamageAndImpact(state, impactSpeed);
          }
        }
      }
    }
  }

  // Remote multiplayer vehicle collisions
  for (let i = 0; i < remoteVehicles.length; i++) {
    const rv = remoteVehicles[i];
    const dx = state.x - rv.x;
    const dz = state.z - rv.z;
    const dy = Math.abs(state.y - rv.y);
    const minDist = vehicleRadius + rv.radius;
    const distSq = dx * dx + dz * dz;
    if (dy < 2.2 && distSq < minDist * minDist && distSq > 0.0001) {
      const dist = Math.sqrt(distSq);
      const nx = dx / dist;
      const nz = dz / dist;
      const overlap = (minDist - dist) * 0.6;
      state.x += nx * overlap;
      state.z += nz * overlap;
      const vn = state.vx * nx + state.vz * nz;
      if (vn < 0) {
        const impactSpeed = -vn;
        state.vx -= 1.35 * vn * nx;
        state.vz -= 1.35 * vn * nz;
        if (impactSpeed > 2.2) {
          applyDamageAndImpact(state, impactSpeed * 0.85);
        }
      }
    }
  }

  // Boundary clamp
  const radial = Math.hypot(state.x, state.z);
  if (radial > PLAYABLE_RADIUS) {
    const nx = -state.x / radial;
    const nz = -state.z / radial;
    state.x = -nx * PLAYABLE_RADIUS;
    state.z = -nz * PLAYABLE_RADIUS;
    const vn = state.vx * nx + state.vz * nz;
    if (vn < 0) {
      state.vx -= 1.2 * vn * nx;
      state.vz -= 1.2 * vn * nz;
    }
  }

  // Rollover detection
  const newUp = rotateVecByQuat(0, 1, 0, state.qx, state.qy, state.qz, state.qw);
  if (newUp.y < 0.36 && Math.hypot(state.vx, state.vz) < 2.2) {
    state.flippedTimer += dt;
    if (state.flippedTimer > 1.8) {
      state.isFlipped = true;
    }
  } else {
    state.flippedTimer = Math.max(0, state.flippedTimer - dt * 2);
    if (newUp.y > 0.5) state.isFlipped = false;
  }

  // Update biome & dominant surface
  state.biome = getBiomeAt(state.x, state.z);
  let bestSurf: SurfaceMaterial = state.dominantSurface;
  let bestCount = -1;
  (Object.keys(surfaceCounts) as SurfaceMaterial[]).forEach((k) => {
    const c = surfaceCounts[k] || 0;
    if (c > bestCount) {
      bestCount = c;
      bestSurf = k;
    }
  });
  state.dominantSurface = bestSurf;

  if (groundedCount >= 2 && effectiveThrottle < 0.02 && Math.abs(lateralSpeed) < 0.08 && state.speedKmh < 0.4) {
    state.vx *= Math.exp(-4 * dt);
    state.vz *= Math.exp(-4 * dt);
  }
}
