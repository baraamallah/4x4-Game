import type RAPIER_NS from '@dimforge/rapier3d-compat';
import type {
  DriverInputs,
  SurfaceMaterial,
  TransmissionMode,
  VehiclePhysicsState,
  VehicleSpec,
} from './types';
import {
  BRIDGE_CONFIG,
  DYNAMIC_PROP_SPAWNS,
  JUMP_RAMPS,
  PLAYABLE_RADIUS,
  SURFACE_PHYSICS,
  TERRAIN_CHUNK_GRID,
  TERRAIN_SEGMENTS_PER_CHUNK,
  WATER_LEVEL,
  WORLD_HALF_SIZE,
  getBiomeAt,
  getGroundHeight,
  getSurfaceMaterialAt,
  getTerrainHeight,
  getWorldObstacles,
} from './terrain';
import {
  applyDamageAndImpact,
  getEngineTorqueCurve,
  rotateVecByQuat,
  type RecoveryTargetCollider,
  type RemoteVehicleCollider,
} from './physics';

type RapierModule = typeof RAPIER_NS;

// Structural Rapier interfaces so shared suspension/rigid-body helpers work seamlessly
// with BOTH @react-three/rapier's useRapier() context AND standalone @dimforge/rapier3d-compat.
export interface RapierVec3Like {
  x: number;
  y: number;
  z: number;
}

export interface RapierQuatLike {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface RapierColliderLike {
  handle: number;
}

export interface RapierRigidBodyLike {
  translation(): RapierVec3Like;
  rotation(): RapierQuatLike;
  linvel(): RapierVec3Like;
  angvel(): RapierVec3Like;
  mass(): number;
  resetForces(wakeUp: boolean): void;
  resetTorques(wakeUp: boolean): void;
  addForce(force: RapierVec3Like, wakeUp: boolean): void;
  addTorque(torque: RapierVec3Like, wakeUp: boolean): void;
  setTranslation(pos: RapierVec3Like, wakeUp: boolean): void;
  setRotation(rot: RapierQuatLike, wakeUp: boolean): void;
  setLinvel(vel: RapierVec3Like, wakeUp: boolean): void;
  setAngvel(vel: RapierVec3Like, wakeUp: boolean): void;
  applyImpulse(impulse: RapierVec3Like, wakeUp: boolean): void;
}

export interface RapierRayHitLike {
  timeOfImpact: number;
}

export interface RapierWorldLike {
  castRay: (...args: any[]) => RapierRayHitLike | null;
}

export interface RapierModuleLike {
  Ray: new (origin: RapierVec3Like, dir: RapierVec3Like) => any;
}

export interface TerrainHeightfieldData {
  nrows: number;
  ncols: number;
  heights: number[];
  scale: { x: number; y: number; z: number };
}

const TERRAIN_SEGMENTS = TERRAIN_CHUNK_GRID * TERRAIN_SEGMENTS_PER_CHUNK;

export function buildTerrainHeightfieldData(
  nrows = TERRAIN_SEGMENTS,
  ncols = TERRAIN_SEGMENTS
): TerrainHeightfieldData {
  const fullSpan = WORLD_HALF_SIZE * 2;
  const heights = new Array<number>((nrows + 1) * (ncols + 1));
  // Rapier heightfield column-major indexing: col -> X, row -> Z
  for (let col = 0; col <= ncols; col++) {
    const wx = -WORLD_HALF_SIZE + (col / ncols) * fullSpan;
    for (let row = 0; row <= nrows; row++) {
      const wz = -WORLD_HALF_SIZE + (row / nrows) * fullSpan;
      heights[col * (nrows + 1) + row] = getGroundHeight(wx, wz);
    }
  }
  return {
    nrows,
    ncols,
    heights,
    scale: { x: fullSpan, y: 1.0, z: fullSpan },
  };
}

let rapierPromise: Promise<RapierModule> | null = null;

export async function initRapier(): Promise<RapierModule> {
  if (!rapierPromise) {
    rapierPromise = import('@dimforge/rapier3d-compat').then(async (mod) => {
      await mod.init();
      return mod;
    });
  }
  return rapierPromise;
}

export interface DynamicPropTransform {
  id: string;
  kind: 'barrel' | 'crate';
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
}

interface DynamicPropEntry {
  id: string;
  kind: 'barrel' | 'crate';
  body: RAPIER_NS.RigidBody;
  colliderHandle: number;
}

export const RAPIER_GRAVITY = 9.81;

export interface VehiclePreStepResult {
  groundedCount: number;
  effectiveThrottle: number;
  lateralSpeed: number;
  surfaceCounts: Partial<Record<SurfaceMaterial, number>>;
}

/**
 * Computes and applies 4-wheel Rapier raycast suspension, progressive coilover bump-stops,
 * anti-roll bars, surface-aware tire forces, water buoyancy, high-speed aero downforce,
 * turbo boost overdrive, and winch cable tension onto any Rapier RigidBody.
 * Shared by @react-three/rapier (useBeforePhysicsStep) and standalone RapierGameWorld.
 */
export function applyRapierVehicleForces(
  world: RapierWorldLike,
  rapier: RapierModuleLike,
  body: RapierRigidBodyLike,
  vehicleCollider: RapierColliderLike | null,
  propColliderHandles: ReadonlySet<number>,
  state: VehiclePhysicsState,
  spec: VehicleSpec,
  inputs: DriverInputs,
  dt: number,
  transmission: TransmissionMode = 'auto',
  recoveryRig?: RecoveryTargetCollider | null
): VehiclePreStepResult {
  const tr = body.translation();
  const rot = body.rotation();
  const lv = body.linvel();
  const av = body.angvel();

  state.x = tr.x;
  state.y = tr.y;
  state.z = tr.z;
  state.qx = rot.x;
  state.qy = rot.y;
  state.qz = rot.z;
  state.qw = rot.w;
  state.vx = lv.x;
  state.vy = lv.y;
  state.vz = lv.z;
  state.wx = av.x;
  state.wy = av.y;
  state.wz = av.z;

  const mass = body.mass() || spec.massKg;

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

  // Speed-sensitive steering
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

  // Turbo boost overdrive
  const wantsBoost =
    inputs.boost && !state.winchActive && !state.lowRange && effectiveThrottle > 0.25 && state.gear >= 1;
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

  // Reset accumulated external forces/torques on Rapier RigidBody (Rapier applies gravity itself)
  body.resetForces(true);
  body.resetTorques(true);

  let fx = 0;
  let fy = 0;
  let fz = 0;
  let tx = 0;
  let ty = 0;
  let tz = 0;

  const prevCompressions = state.wheels.map((w) => w.compression);
  let groundedCount = 0;
  const surfaceCounts: Partial<Record<SurfaceMaterial, number>> = {};
  const wheelNormalLoads = [0, 0, 0, 0];

  // 4-Wheel Rapier Raycast Suspension against Heightfield + Bridge + Ramps + Ground Plane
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

    const maxRay = spec.suspensionRestLength + spec.wheelRadius;
    const rayHeadroom = 0.35;
    const rayOrigin = {
      x: mountX + up.x * rayHeadroom,
      y: mountY + up.y * rayHeadroom,
      z: mountZ + up.z * rayHeadroom,
    };
    const rayDir = {
      x: -up.x * 0.65,
      y: -(up.y * 0.65 + 0.35),
      z: -up.z * 0.65,
    };
    const rLen = Math.hypot(rayDir.x, rayDir.y, rayDir.z) || 1;
    rayDir.x /= rLen;
    rayDir.y /= rLen;
    rayDir.z /= rLen;

    const ray = new rapier.Ray(rayOrigin, rayDir);
    const hit = world.castRay(
      ray,
      maxRay + rayHeadroom,
      true,
      undefined,
      undefined,
      vehicleCollider ?? undefined,
      body,
      (col: RapierColliderLike) => !propColliderHandles.has(col.handle)
    );

    // Blend Rapier raycast hit with analytic terrain height for zero-seam stability on 4m heightfield cells
    let groundY = getTerrainHeight(mountX, mountZ) - w.sinkDepth;
    let heightAboveGround = mountY - groundY;
    if (hit !== null) {
      const rapierDist = hit.timeOfImpact - rayHeadroom + w.sinkDepth;
      const rapierGroundY = mountY - rapierDist;
      if (rapierGroundY > groundY - 0.18 && rapierGroundY < groundY + 4.5) {
        groundY = Math.max(groundY, rapierGroundY);
        heightAboveGround = mountY - groundY;
      }
    }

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

      // Progressive bypass coilover spring + bump stop + asymmetric damping
      const damperCoeff = compVel >= 0 ? spec.damperCompression : spec.damperRebound;
      const progressiveBoost =
        normComp > 0.72 ? Math.pow((normComp - 0.72) / 0.28, 2) * spec.springStiffness * 0.55 : 0;
      let springForce = spec.springStiffness * compressionDist + progressiveBoost + damperCoeff * compVel;

      if (heightAboveGround < spec.wheelRadius + (spec.suspensionRestLength - spec.suspensionMaxTravel)) {
        const penetration =
          spec.wheelRadius + (spec.suspensionRestLength - spec.suspensionMaxTravel) - heightAboveGround;
        springForce += penetration * spec.springStiffness * 3.2;
      }

      springForce = Math.max(0, Math.min(mass * RAPIER_GRAVITY * 3.6, springForce));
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

  // Anti-roll bars (front & rear axles)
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

  // Tire longitudinal & lateral forces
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
    fy += Math.min(mass * RAPIER_GRAVITY * 0.55, waterDepth * mass * 2.8);
  }

  // High-speed aero drag & downforce
  const speedSq = state.vx * state.vx + state.vy * state.vy + state.vz * state.vz;
  const speed = Math.sqrt(speedSq);
  const aeroDrag = 0.2 * speed;
  fx -= state.vx * aeroDrag;
  fy -= state.vy * aeroDrag;
  fz -= state.vz * aeroDrag;
  if (groundedCount > 0 && speed > 15) {
    fy -= speedSq * spec.downforceCoeff * 1.15;
  }

  // Turbo boost direct thrust
  if (state.boostActive && groundedCount >= 2) {
    const boostForce = mass * 10.5;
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

  // Subtle rotational damping torque so chassis stays planted like a heavy 4x4
  const rotDamp = groundedCount > 0 ? 1.85 : 0.45;
  tx -= state.wx * mass * rotDamp;
  ty -= state.wy * mass * 1.45;
  tz -= state.wz * mass * rotDamp;

  body.addForce({ x: fx, y: fy, z: fz }, true);
  body.addTorque({ x: tx, y: ty, z: tz }, true);

  return {
    groundedCount,
    effectiveThrottle,
    lateralSpeed,
    surfaceCounts,
  };
}

/**
 * Synchronizes post-step Rapier RigidBody transform/velocity back into VehiclePhysicsState,
 * enforcing per-vehicle top speed, remote peer collisions, playable perimeter, and rollover check.
 * Shared by @react-three/rapier (useAfterPhysicsStep) and standalone RapierGameWorld.
 */
export function syncRapierVehiclePostStep(
  body: RapierRigidBodyLike,
  state: VehiclePhysicsState,
  spec: VehicleSpec,
  preStep: VehiclePreStepResult,
  dt: number,
  remoteVehicles: RemoteVehicleCollider[] = []
): void {
  const nextTr = body.translation();
  const nextRot = body.rotation();
  const nextLv = body.linvel();
  let nextVx = nextLv.x;
  const nextVy = nextLv.y;
  let nextVz = nextLv.z;
  const nextAv = body.angvel();

  let nextX = nextTr.x;
  const nextY = nextTr.y;
  let nextZ = nextTr.z;

  // Top speed cap
  const topMs = (spec.topSpeedKmh / 3.6) * (state.boostActive ? 1.14 : 1.0);
  const maxSpeedMs = state.lowRange ? 13.5 : topMs;
  const horizSpeed = Math.hypot(nextVx, nextVz);
  let velChanged = false;
  let posChanged = false;
  if (horizSpeed > maxSpeedMs) {
    const ratio = maxSpeedMs / horizSpeed;
    nextVx *= ratio;
    nextVz *= ratio;
    velChanged = true;
  }

  // Remote multiplayer vehicle collisions
  const vehicleRadius = Math.max(spec.trackWidth, spec.wheelbase) * 0.44;
  for (let i = 0; i < remoteVehicles.length; i++) {
    const rv = remoteVehicles[i];
    const dx = nextX - rv.x;
    const dz = nextZ - rv.z;
    const dy = Math.abs(nextY - rv.y);
    const minDist = vehicleRadius + rv.radius;
    const distSq = dx * dx + dz * dz;
    if (dy < 2.2 && distSq < minDist * minDist && distSq > 0.0001) {
      const dist = Math.sqrt(distSq);
      const nx = dx / dist;
      const nz = dz / dist;
      const overlap = (minDist - dist) * 0.6;
      nextX += nx * overlap;
      nextZ += nz * overlap;
      posChanged = true;
      const vn = nextVx * nx + nextVz * nz;
      if (vn < 0) {
        const impactSpeed = -vn;
        nextVx -= 1.35 * vn * nx;
        nextVz -= 1.35 * vn * nz;
        velChanged = true;
        if (impactSpeed > 2.2) {
          applyDamageAndImpact(state, impactSpeed * 0.85);
        }
      }
    }
  }

  // Playable perimeter guard
  const radial = Math.hypot(nextX, nextZ);
  if (radial > PLAYABLE_RADIUS) {
    const nx = -nextX / radial;
    const nz = -nextZ / radial;
    nextX = -nx * PLAYABLE_RADIUS;
    nextZ = -nz * PLAYABLE_RADIUS;
    posChanged = true;
    const vn = nextVx * nx + nextVz * nz;
    if (vn < 0) {
      nextVx -= 1.2 * vn * nx;
      nextVz -= 1.2 * vn * nz;
      velChanged = true;
    }
  }

  // Near-zero parked anti-creep damp
  if (
    preStep.groundedCount >= 2 &&
    preStep.effectiveThrottle < 0.02 &&
    Math.abs(preStep.lateralSpeed) < 0.08 &&
    horizSpeed < 0.14
  ) {
    nextVx *= Math.exp(-5 * dt);
    nextVz *= Math.exp(-5 * dt);
    velChanged = true;
  }

  if (posChanged) {
    body.setTranslation({ x: nextX, y: nextY, z: nextZ }, true);
  }
  if (velChanged) {
    body.setLinvel({ x: nextVx, y: nextVy, z: nextVz }, true);
  }

  state.x = nextX;
  state.y = nextY;
  state.z = nextZ;
  state.qx = nextRot.x;
  state.qy = nextRot.y;
  state.qz = nextRot.z;
  state.qw = nextRot.w;
  state.vx = nextVx;
  state.vy = nextVy;
  state.vz = nextVz;
  state.wx = nextAv.x;
  state.wy = nextAv.y;
  state.wz = nextAv.z;
  state.speedKmh = Math.hypot(nextVx, nextVz) * 3.6;
  if (state.speedKmh > state.topSpeedRecordKmh) {
    state.topSpeedRecordKmh = state.speedKmh;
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
  (Object.keys(preStep.surfaceCounts) as SurfaceMaterial[]).forEach((k) => {
    const c = preStep.surfaceCounts[k] || 0;
    if (c > bestCount) {
      bestCount = c;
      bestSurf = k;
    }
  });
  state.dominantSurface = bestSurf;
}

export class RapierGameWorld {
  public readonly RAPIER: RapierModule;
  public readonly world: RAPIER_NS.World;
  public readonly eventQueue: RAPIER_NS.EventQueue;

  private groundPlaneCollider: RAPIER_NS.Collider;
  private terrainCollider: RAPIER_NS.Collider;
  private vehicleBody: RAPIER_NS.RigidBody | null = null;
  private vehicleCollider: RAPIER_NS.Collider | null = null;
  private propColliderHandles = new Set<number>();
  private dynamicProps: DynamicPropEntry[] = [];
  private disposed = false;

  constructor(RAPIER: RapierModule) {
    this.RAPIER = RAPIER;
    this.world = new RAPIER.World({ x: 0, y: -RAPIER_GRAVITY, z: 0 });
    this.eventQueue = new RAPIER.EventQueue(true);

    // 1. Base Ground Plane collider
    const groundPlaneDesc = RAPIER.ColliderDesc.cuboid(WORLD_HALF_SIZE + 60, 0.5, WORLD_HALF_SIZE + 60)
      .setTranslation(0, -4.5, 0)
      .setFriction(0.9)
      .setRestitution(0.05);
    this.groundPlaneCollider = this.world.createCollider(groundPlaneDesc);

    // 2. Terrain heightfield collider covering the open world
    const hf = buildTerrainHeightfieldData();
    const hfDesc = RAPIER.ColliderDesc.heightfield(
      hf.nrows,
      hf.ncols,
      new Float32Array(hf.heights),
      hf.scale
    )
      .setFriction(0.85)
      .setRestitution(0.05);
    this.terrainCollider = this.world.createCollider(hfDesc);

    // 3. Wooden Forest Bridge deck + approach ramp colliders
    this.buildBridgeColliders();

    // 4. Stunt Jump Ramp sloped cuboid colliders
    this.buildJumpRampColliders();

    // 5. Static World Obstacle colliders (trees, boulders, sandstone mesas)
    this.buildStaticObstacleColliders();

    // 6. Dynamic knockable Rapier physics props (barrels & supply crates)
    this.buildDynamicProps();

    // Prime broadphase & query pipeline immediately so castRay works on frame 0
    this.world.step(this.eventQueue);
  }

  private buildBridgeColliders(): void {
    const { RAPIER } = this;
    const { cx, cz, halfWidth, halfLength, deckY } = BRIDGE_CONFIG;

    const deckDesc = RAPIER.ColliderDesc.cuboid(halfWidth, 0.16, halfLength - 1.2)
      .setTranslation(cx, deckY - 0.16, cz)
      .setFriction(0.95);
    this.world.createCollider(deckDesc);

    for (const dir of [-1, 1]) {
      const tilt = dir * 0.19;
      const halfTilt = tilt * 0.5;
      const rampDesc = RAPIER.ColliderDesc.cuboid(halfWidth, 0.15, 2.2)
        .setTranslation(cx, deckY - 0.52, cz + dir * (halfLength + 0.6))
        .setRotation({ x: Math.sin(halfTilt), y: 0, z: 0, w: Math.cos(halfTilt) })
        .setFriction(0.95);
      this.world.createCollider(rampDesc);
    }
  }

  private buildJumpRampColliders(): void {
    const { RAPIER } = this;
    for (const r of JUMP_RAMPS) {
      const baseH = getGroundHeight(r.x, r.z);
      const slopeAngle = Math.atan2(r.height, r.length);
      const rampLen = Math.hypot(r.length, r.height);
      const hy = -r.headingRad * 0.5;
      const sy = Math.sin(hy);
      const cy = Math.cos(hy);
      const hx = slopeAngle * 0.5;
      const sx = Math.sin(hx);
      const cx = Math.cos(hx);
      const qx = cy * sx;
      const qy = sy * cx;
      const qz = -sy * sx;
      const qw = cy * cx;

      const colDesc = RAPIER.ColliderDesc.cuboid(r.halfWidth, 0.22, rampLen * 0.5)
        .setTranslation(r.x, baseH + r.height * 0.45 - 0.16, r.z)
        .setRotation({ x: qx, y: qy, z: qz, w: qw })
        .setFriction(0.95);
      this.world.createCollider(colDesc);
    }
  }

  private buildStaticObstacleColliders(): void {
    const { RAPIER } = this;
    const obstacles = getWorldObstacles();
    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      if (obs.kind === 'tree') {
        const cDesc = RAPIER.ColliderDesc.cylinder(obs.height * 0.45, Math.max(0.28, obs.radius))
          .setTranslation(obs.x, obs.y + obs.height * 0.45, obs.z)
          .setFriction(0.5)
          .setRestitution(0.2);
        this.world.createCollider(cDesc);
      } else if (obs.kind === 'rock') {
        const cDesc = RAPIER.ColliderDesc.ball(obs.radius * 0.88)
          .setTranslation(obs.x, obs.y + obs.scale * 0.32, obs.z)
          .setFriction(0.75)
          .setRestitution(0.18);
        this.world.createCollider(cDesc);
      } else if (obs.kind === 'mesa') {
        const cDesc = RAPIER.ColliderDesc.cylinder(obs.height * 0.5, obs.radius)
          .setTranslation(obs.x, obs.y + obs.height * 0.5, obs.z)
          .setFriction(0.8)
          .setRestitution(0.15);
        this.world.createCollider(cDesc);
      }
    }
  }

  private buildDynamicProps(): void {
    const { RAPIER } = this;
    for (const p of DYNAMIC_PROP_SPAWNS) {
      const gy = getTerrainHeight(p.x, p.z);
      const halfH = p.kind === 'barrel' ? 0.58 : 0.54;
      const rbDesc = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(p.x, gy + halfH + 0.06, p.z)
        .setLinearDamping(0.2)
        .setAngularDamping(0.3);
      const body = this.world.createRigidBody(rbDesc);

      const colDesc =
        p.kind === 'barrel'
          ? RAPIER.ColliderDesc.cylinder(halfH, 0.38).setDensity(0.28).setRestitution(0.4).setFriction(0.55)
          : RAPIER.ColliderDesc.cuboid(0.52, halfH, 0.52)
              .setDensity(0.26)
              .setRestitution(0.3)
              .setFriction(0.6);
      const col = this.world.createCollider(colDesc, body);
      this.propColliderHandles.add(col.handle);
      this.dynamicProps.push({
        id: p.id,
        kind: p.kind,
        body,
        colliderHandle: col.handle,
      });
    }
  }

  public getColliderCount(): number {
    return this.world.colliders.len();
  }

  public getRigidBodyCount(): number {
    return this.world.bodies.len();
  }

  public getDynamicPropTransforms(): DynamicPropTransform[] {
    const out: DynamicPropTransform[] = [];
    for (let i = 0; i < this.dynamicProps.length; i++) {
      const entry = this.dynamicProps[i];
      const t = entry.body.translation();
      const r = entry.body.rotation();
      out.push({
        id: entry.id,
        kind: entry.kind,
        x: t.x,
        y: t.y,
        z: t.z,
        qx: r.x,
        qy: r.y,
        qz: r.z,
        qw: r.w,
      });
    }
    return out;
  }

  public attachVehicle(state: VehiclePhysicsState, spec: VehicleSpec): void {
    if (this.vehicleBody) {
      this.world.removeRigidBody(this.vehicleBody);
      this.vehicleBody = null;
      this.vehicleCollider = null;
    }

    const { RAPIER } = this;
    const rbDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(state.x, state.y, state.z)
      .setRotation({ x: state.qx, y: state.qy, z: state.qz, w: state.qw })
      .setLinvel(state.vx, state.vy, state.vz)
      .setAngvel({ x: state.wx, y: state.wy, z: state.wz })
      .setLinearDamping(0.06)
      .setAngularDamping(0.55)
      .setCanSleep(false);

    const body = this.world.createRigidBody(rbDesc);

    const hx = spec.trackWidth * 0.44;
    const hy = 0.42;
    const hz = spec.wheelbase * 0.62;
    const volume = Math.max(0.5, 8 * hx * hy * hz);
    const density = spec.massKg / volume;

    const colDesc = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
      .setTranslation(0, 0.14, 0)
      .setDensity(density)
      .setFriction(0.32)
      .setRestitution(0.18)
      .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);

    const collider = this.world.createCollider(colDesc, body);
    this.vehicleBody = body;
    this.vehicleCollider = collider;
  }

  public syncBodyFromState(state: VehiclePhysicsState): void {
    if (!this.vehicleBody) return;
    this.vehicleBody.setTranslation({ x: state.x, y: state.y, z: state.z }, true);
    this.vehicleBody.setRotation({ x: state.qx, y: state.qy, z: state.qz, w: state.qw }, true);
    this.vehicleBody.setLinvel({ x: state.vx, y: state.vy, z: state.vz }, true);
    this.vehicleBody.setAngvel({ x: state.wx, y: state.wy, z: state.wz }, true);
    this.vehicleBody.resetForces(true);
    this.vehicleBody.resetTorques(true);
  }

  public applyImpulseToVehicle(ix: number, iy: number, iz: number): void {
    if (!this.vehicleBody) return;
    const mass = this.vehicleBody.mass();
    this.vehicleBody.applyImpulse({ x: ix * mass, y: iy * mass, z: iz * mass }, true);
  }

  public stepVehicle(
    state: VehiclePhysicsState,
    spec: VehicleSpec,
    inputs: DriverInputs,
    dt: number,
    transmission: TransmissionMode = 'auto',
    remoteVehicles: RemoteVehicleCollider[] = [],
    recoveryRig?: RecoveryTargetCollider | null
  ): { collisionEventsCount: number } {
    if (this.disposed) return { collisionEventsCount: 0 };
    if (!this.vehicleBody) {
      this.attachVehicle(state, spec);
    }

    state.lastImpactMagnitude = 0;

    if (transmission === 'manual') {
      if (inputs.shiftUp && state.gear < spec.gearRatios.length) {
        state.gear += 1;
      }
      if (inputs.shiftDown && state.gear > -1) {
        state.gear -= 1;
      }
    }

    const maxSubDt = 1 / 60;
    const steps = Math.max(1, Math.min(4, Math.ceil(dt / maxSubDt)));
    const h = dt / steps;
    let totalCollisionEvents = 0;

    for (let s = 0; s < steps; s++) {
      const preStep = applyRapierVehicleForces(
        this.world,
        this.RAPIER,
        this.vehicleBody!,
        this.vehicleCollider,
        this.propColliderHandles,
        state,
        spec,
        inputs,
        h,
        transmission,
        recoveryRig
      );

      this.world.timestep = h;
      this.world.step(this.eventQueue);

      const vehicleHandle = this.vehicleCollider?.handle ?? -1;
      this.eventQueue.drainCollisionEvents((h1, h2, started) => {
        if (!started) return;
        if (h1 === vehicleHandle || h2 === vehicleHandle) {
          totalCollisionEvents++;
          const other = h1 === vehicleHandle ? h2 : h1;
          const isProp = this.propColliderHandles.has(other);
          const relSpeed = Math.hypot(state.vx, state.vy, state.vz);
          if (isProp) {
            state.lastImpactMagnitude = Math.max(state.lastImpactMagnitude, Math.min(3.2, relSpeed * 0.32));
          } else if (relSpeed > 4.2) {
            applyDamageAndImpact(state, relSpeed * 0.55);
          }
        }
      });

      syncRapierVehiclePostStep(this.vehicleBody!, state, spec, preStep, h, remoteVehicles);
    }

    return { collisionEventsCount: totalCollisionEvents };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.eventQueue.free();
    this.world.free();
  }
}
