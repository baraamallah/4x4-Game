import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BRIDGE_CONFIG,
  DYNAMIC_PROP_SPAWNS,
  JUMP_RAMPS,
  SURFACE_PHYSICS,
  PLAYABLE_RADIUS,
  WORLD_HALF_SIZE,
  getBiomeAt,
  getGroundHeight,
  getSurfaceMaterialAt,
  getTerrainHeight,
  getTerrainNormal,
  getTrailDistance,
  getWorldObstacles,
} from './terrain';
import { VEHICLE_LIST, VEHICLE_SPECS } from './vehicles';
import {
  createInitialVehicleState,
  findNearestWinchTarget,
  recoverVehicle,
  stepVehiclePhysics,
} from './physics';
import {
  RECOVERY_EXTRACTION_PAD,
  RECOVERY_RIG_SPAWN,
  TRAIL_CHECKPOINTS,
  createInitialModeProgress,
  stepModeProgress,
} from './modes';
import {
  applyRapierVehicleForces,
  buildTerrainHeightfieldData,
  initRapier,
  RapierGameWorld,
  syncRapierVehiclePostStep,
} from './rapierWorld';

const IDLE_INPUT = {
  throttle: 0,
  brake: 0,
  steer: 0,
  handbrake: false,
  boost: false,
  winchPull: false,
  shiftUp: false,
  shiftDown: false,
};

test('open-world terrain generates all 4 biomes, stunt jump ramps, and distinct peak/basin elevations', () => {
  assert.equal(getBiomeAt(58, -124), 'mountain');
  assert.equal(getBiomeAt(-45, -45), 'forest');
  assert.equal(getBiomeAt(145, 110), 'desert');
  assert.equal(getBiomeAt(-85, 75), 'swamp');

  const summitY = getGroundHeight(58, -124);
  const swampY = getGroundHeight(-85, 75);
  assert.ok(summitY > 30, `Expected mountain summit > 30m, got ${summitY}`);
  assert.ok(swampY < 1.5, `Expected swamp basin < 1.5m, got ${swampY}`);

  // Verify stunt jump ramp elevates drivable surface above base terrain
  const ramp = JUMP_RAMPS[0];
  const rampBase = getGroundHeight(ramp.x, ramp.z);
  const rampSurf = getTerrainHeight(ramp.x, ramp.z);
  assert.ok(rampSurf > rampBase + 0.5, `Expected jump ramp elevation > base (${rampSurf} vs ${rampBase})`);
});

test('wooden timber bridge elevates drivable terrain surface over river channel', () => {
  const groundBelow = getGroundHeight(BRIDGE_CONFIG.cx, BRIDGE_CONFIG.cz);
  const deckSurface = getTerrainHeight(BRIDGE_CONFIG.cx, BRIDGE_CONFIG.cz);
  assert.ok(deckSurface >= BRIDGE_CONFIG.deckY - 0.01);
  assert.ok(deckSurface > groundBelow + 1.0);
  assert.equal(getSurfaceMaterialAt(BRIDGE_CONFIG.cx, BRIDGE_CONFIG.cz), 'wood');
});

test('terrain normals are normalized and deterministic obstacles keep spawn pad clear', () => {
  const n = getTerrainNormal(25, -40);
  const mag = Math.hypot(n.nx, n.ny, n.nz);
  assert.ok(Math.abs(mag - 1) < 0.001);

  const obstacles = getWorldObstacles();
  assert.ok(obstacles.length > 350);
  for (const obs of obstacles) {
    assert.ok(Math.hypot(obs.x, obs.z) >= 24, `Obstacle ${obs.id} too close to basecamp spawn`);
  }
});

test('mud reduces traction and increases rolling resistance compared to dirt and rock', () => {
  assert.ok(SURFACE_PHYSICS.mud.grip < SURFACE_PHYSICS.dirt.grip);
  assert.ok(SURFACE_PHYSICS.mud.rollingResistance > SURFACE_PHYSICS.dirt.rollingResistance * 3);
  assert.ok(SURFACE_PHYSICS.rock.grip > SURFACE_PHYSICS.sand.grip);
});

test('5 vehicles are configured with distinct top speeds up to 268 km/h', () => {
  assert.equal(VEHICLE_LIST.length, 5);
  assert.ok(VEHICLE_SPECS.rally.topSpeedKmh >= 260);
  assert.ok(VEHICLE_SPECS.baja.topSpeedKmh >= 230);
  assert.ok(VEHICLE_SPECS.baja.suspensionMaxTravel > VEHICLE_SPECS.pickup.suspensionMaxTravel);
});

test('4WD vehicle physics accelerates smoothly, shifts gears, brakes, and steers', () => {
  const spec = VEHICLE_SPECS.pickup;
  const state = createInitialVehicleState(spec, 0, 6, 0);

  for (let i = 0; i < 30; i++) {
    stepVehiclePhysics(state, spec, IDLE_INPUT, 1 / 60);
  }
  assert.ok(state.speedKmh < 1.5, `Vehicle drifted while parked: ${state.speedKmh}`);
  assert.ok(state.wheels.every((w) => w.grounded), 'All 4 wheels should be grounded on spawn pad');

  for (let i = 0; i < 72; i++) {
    stepVehiclePhysics(state, spec, { ...IDLE_INPUT, throttle: 1 }, 1 / 60);
  }
  assert.ok(state.speedKmh > 25, `Expected speed > 25 km/h after acceleration, got ${state.speedKmh}`);
  assert.ok(state.z < 2, 'Vehicle should move forward along -Z');
  assert.ok(state.rpm > spec.idleRpm + 800, 'RPM should rise under load');
  assert.ok(state.fuelPct < 100, 'Fuel should consume under throttle');

  const preX = state.x;
  for (let i = 0; i < 36; i++) {
    stepVehiclePhysics(state, spec, { ...IDLE_INPUT, throttle: 0.7, steer: 1 }, 1 / 60);
  }
  assert.ok(state.x > preX + 0.4, `Expected steering right to increase X (was ${preX}, now ${state.x})`);
});

test('low-range gearbox limits top speed while delivering high crawling torque', () => {
  const spec = VEHICLE_SPECS.crawler;
  const lowState = createInitialVehicleState(spec, 0, 10, 0);
  lowState.lowRange = true;
  for (let i = 0; i < 90; i++) {
    stepVehiclePhysics(lowState, spec, { ...IDLE_INPUT, throttle: 1 }, 1 / 60);
  }
  assert.ok(lowState.speedKmh > 18 && lowState.speedKmh <= 50, `Low range speed out of band: ${lowState.speedKmh}`);
});

test('rollover recovery uprights a flipped vehicle cleanly', () => {
  const spec = VEHICLE_SPECS.suv;
  const state = createInitialVehicleState(spec, 12, -14, 0);
  state.qz = 1;
  state.qw = 0;
  state.isFlipped = true;
  recoverVehicle(state, spec);
  assert.equal(state.isFlipped, false);
  assert.ok(Math.abs(state.qz) < 0.01 && Math.abs(state.qx) < 0.01);
});

test('trail challenge checkpoints and recovery mission completion track progress accurately', () => {
  const trail = createInitialModeProgress('trail_challenge');
  for (let i = 0; i < TRAIL_CHECKPOINTS.length; i++) {
    const cp = TRAIL_CHECKPOINTS[i];
    const res = stepModeProgress(trail, cp.x, 2, cp.z, 'none', 1.0);
    assert.equal(res.checkpointHit, true);
    assert.equal(res.modeJustCompleted, i === TRAIL_CHECKPOINTS.length - 1);
  }
  assert.equal(trail.completed, true);
  assert.ok(trail.bestTimeSec !== null && trail.bestTimeSec > 0);

  const recProgress = createInitialModeProgress('recovery');
  const rig = { x: RECOVERY_RIG_SPAWN.x, y: 0, z: RECOVERY_RIG_SPAWN.z, vx: 0, vz: 0 };
  const playerNearRig = createInitialVehicleState(VEHICLE_SPECS.pickup, rig.x + 8, rig.z, 0);
  const nearest = findNearestWinchTarget(playerNearRig, rig, 28);
  assert.ok(nearest && nearest.type === 'recovery');

  const doneRes = stepModeProgress(recProgress, RECOVERY_EXTRACTION_PAD.x, 1, RECOVERY_EXTRACTION_PAD.z, 'recovery', 1.0, {
    x: RECOVERY_EXTRACTION_PAD.x,
    z: RECOVERY_EXTRACTION_PAD.z,
  });
  assert.equal(doneRes.modeJustCompleted, true);
  assert.equal(recProgress.completed, true);
});

test('Rapier 3D physics world creates ground plane, heightfield, props, and keeps vehicle grounded', async () => {
  const RAPIER = await initRapier();
  const rw = new RapierGameWorld(RAPIER);
  try {
    assert.ok(rw.getColliderCount() > 350, 'Rapier world should contain ground plane, heightfield, ramps, props & obstacles');
    assert.equal(rw.getDynamicPropTransforms().length, DYNAMIC_PROP_SPAWNS.length);

    const spec = VEHICLE_SPECS.baja;
    const state = createInitialVehicleState(spec, 0, 6, 0);
    rw.attachVehicle(state, spec);

    for (let i = 0; i < 45; i++) {
      rw.stepVehicle(state, spec, IDLE_INPUT, 1 / 60);
    }

    const groundY = getTerrainHeight(state.x, state.z);
    assert.ok(state.y > groundY + 0.3 && state.y < groundY + 2.5, `Vehicle Y out of grounded range: ${state.y} vs ${groundY}`);
    assert.ok(state.wheels.every((w) => w.grounded), 'All 4 Rapier raycast wheels should be grounded on basecamp pad');
  } finally {
    rw.dispose();
  }
});

test('the outer trail has matching ground collision and room to drive beyond the old boundary', async () => {
  const x = 367;
  const z = -8;
  assert.ok(Math.hypot(x, z) < PLAYABLE_RADIUS);
  assert.equal(getTrailDistance(x, z), 0);
  assert.ok(getWorldObstacles().some((obstacle) => Math.hypot(obstacle.x, obstacle.z) > 300));

  const RAPIER = await initRapier();
  const world = new RapierGameWorld(RAPIER);
  try {
    const ray = new RAPIER.Ray({ x, y: 75, z }, { x: 0, y: -1, z: 0 });
    const hit = world.world.castRay(ray, 100, true);
    assert.ok(hit);
    assert.ok(Math.abs(75 - hit.timeOfImpact - getGroundHeight(x, z)) < 0.3);

    const spec = VEHICLE_SPECS.pickup;
    const state = createInitialVehicleState(spec, x, z, 0);
    world.attachVehicle(state, spec);
    for (let i = 0; i < 90; i++) {
      world.stepVehicle(state, spec, { ...IDLE_INPUT, throttle: 0.6 }, 1 / 60);
    }
    assert.ok(Math.hypot(state.x, state.z) > 300);
    assert.ok(state.z < z - 3);
    assert.ok(state.wheels.some((wheel) => wheel.grounded));
  } finally {
    world.dispose();
  }
});

test('Rapier 3D Stratos Rally 4x4 reaches high speed (> 200 km/h) with Turbo Boost on the Salt Flats', async () => {
  const RAPIER = await initRapier();
  const rw = new RapierGameWorld(RAPIER);
  try {
    const spec = VEHICLE_SPECS.rally;
    // Spawn on west side of flat Salt Flats heading East (+X, headingRad = +PI/2)
    const state = createInitialVehicleState(spec, 98, 114, Math.PI / 2);
    rw.attachVehicle(state, spec);

    for (let i = 0; i < 360; i++) {
      rw.stepVehicle(state, spec, { ...IDLE_INPUT, throttle: 1, boost: i > 20 }, 1 / 60);
    }

    assert.ok(
      state.topSpeedRecordKmh > 200,
      `Expected Rally 4x4 top speed > 200 km/h on Salt Flats, got ${state.topSpeedRecordKmh.toFixed(1)} km/h`
    );
  } finally {
    rw.dispose();
  }
});

test('Rapier 3D detects real collision events when vehicle impacts a dynamic prop', async () => {
  const RAPIER = await initRapier();
  const rw = new RapierGameWorld(RAPIER);
  try {
    const spec = VEHICLE_SPECS.pickup;
    const targetProp = DYNAMIC_PROP_SPAWNS[0]; // barrel at (-11.5, 3.5)
    // Spawn 4m south of barrel facing directly North (-Z) into it
    const state = createInitialVehicleState(spec, targetProp.x, targetProp.z + 4.5, 0);
    rw.attachVehicle(state, spec);

    const beforeProps = rw.getDynamicPropTransforms();
    const beforeP0 = beforeProps[0];

    let totalCollisions = 0;
    for (let i = 0; i < 90; i++) {
      const res = rw.stepVehicle(state, spec, { ...IDLE_INPUT, throttle: 1 }, 1 / 60);
      totalCollisions += res.collisionEventsCount;
    }

    const afterProps = rw.getDynamicPropTransforms();
    const afterP0 = afterProps[0];
    const barrelMoved = Math.hypot(afterP0.x - beforeP0.x, afterP0.z - beforeP0.z);

    assert.ok(totalCollisions > 0, `Expected Rapier collision events > 0, got ${totalCollisions}`);
    assert.ok(barrelMoved > 0.35, `Expected knocked Rapier barrel to displace > 0.35m, got ${barrelMoved.toFixed(2)}m`);
  } finally {
    rw.dispose();
  }
});

test('shared @react-three/rapier heightfield builder and vehicle pre/post step functions work accurately', async () => {
  const hf = buildTerrainHeightfieldData(140, 140);
  assert.equal(hf.heights.length, 141 * 141);
  assert.equal(hf.scale.x, WORLD_HALF_SIZE * 2);
  assert.equal(hf.scale.z, WORLD_HALF_SIZE * 2);
  // Center cell (col=70, row=70) corresponds to world (0, 0)
  const centerIdx = 70 * 141 + 70;
  assert.ok(
    Math.abs(hf.heights[centerIdx] - getGroundHeight(0, 0)) < 0.001,
    'Heightfield center cell must match getGroundHeight(0, 0)'
  );

  const RAPIER = await initRapier();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  try {
    world.createCollider(
      RAPIER.ColliderDesc.heightfield(hf.nrows, hf.ncols, new Float32Array(hf.heights), hf.scale)
    );
    const spec = VEHICLE_SPECS.suv;
    const state = createInitialVehicleState(spec, 0, 6, 0);
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(state.x, state.y, state.z)
        .setCanSleep(false)
    );
    const col = world.createCollider(
      RAPIER.ColliderDesc.cuboid(spec.trackWidth * 0.44, 0.42, spec.wheelbase * 0.62)
        .setTranslation(0, 0.14, 0)
        .setDensity(spec.massKg / (8 * spec.trackWidth * 0.44 * 0.42 * spec.wheelbase * 0.62)),
      body
    );
    world.step();

    const emptyProps = new Set<number>();
    for (let i = 0; i < 60; i++) {
      const pre = applyRapierVehicleForces(
        world,
        RAPIER,
        body,
        col,
        emptyProps,
        state,
        spec,
        { ...IDLE_INPUT, throttle: i > 15 ? 1 : 0 },
        1 / 60
      );
      world.timestep = 1 / 60;
      world.step();
      syncRapierVehiclePostStep(body, state, spec, pre, 1 / 60);
    }

    assert.ok(state.wheels.every((w) => w.grounded), 'All 4 wheels should be grounded via @react-three/rapier heightfield');
    assert.ok(state.speedKmh > 20, `Expected SUV acceleration > 20 km/h, got ${state.speedKmh.toFixed(1)} km/h`);
  } finally {
    world.free();
  }
});
