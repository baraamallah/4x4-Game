import * as THREE from 'three';
import type { VehicleId, VehiclePhysicsState, VehicleSpec } from './types';
import { VEHICLE_SPECS } from './vehicles';
import { createNameplateTexture, type ProceduralTextureSet } from './textures';

export interface VehicleVisualRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  wheelPivots: THREE.Group[]; // 4 steering/suspension knuckles (FL, FR, RL, RR)
  wheelMeshes: THREE.Group[]; // 4 rotating tire+rim groups
  suspensionStruts: THREE.Mesh[]; // 4 coilover springs scaling with travel
  controlArms: THREE.Mesh[]; // 4 articulated suspension A-arms pivoting with travel
  boostFlames: THREE.Mesh[]; // subtle exhaust boost glow cones
  headlightMat: THREE.MeshStandardMaterial;
  brakeLightMat: THREE.MeshStandardMaterial;
  headlightSpotL: THREE.SpotLight | null;
  headlightSpotR: THREE.SpotLight | null;
  headlightBeams: THREE.Mesh[];
  contactShadow: THREE.Mesh;
  winchLine: THREE.Line;
  winchGeom: THREE.BufferGeometry;
  spec: VehicleSpec;
  dispose: () => void;
}

function buildWheelAssembly(
  spec: VehicleSpec,
  textures: ProceduralTextureSet,
  isLeft: boolean
): THREE.Group {
  const wheelGroup = new THREE.Group();
  const r = spec.wheelRadius;
  const w = spec.wheelWidth;

  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x1e201e,
    roughness: 0.9,
    metalness: 0.05,
    bumpMap: textures.tireTreadBump,
    bumpScale: 0.045,
  });
  const tireGeo = new THREE.CylinderGeometry(r, r, w, 24);
  tireGeo.rotateZ(Math.PI / 2);
  const tire = new THREE.Mesh(tireGeo, tireMat);
  tire.castShadow = true;
  tire.receiveShadow = true;
  wheelGroup.add(tire);

  const sidewallGeo = new THREE.TorusGeometry(r * 0.78, w * 0.14, 8, 20);
  sidewallGeo.rotateY(Math.PI / 2);
  const sidewallL = new THREE.Mesh(sidewallGeo, tireMat);
  sidewallL.position.x = isLeft ? -w * 0.36 : w * 0.36;
  wheelGroup.add(sidewallL);

  const rimColor =
    spec.id === 'rally'
      ? 0xe2b13c
      : spec.id === 'crawler' || spec.id === 'baja'
        ? 0xd4a448
        : 0x7d8487;
  const rimMat = new THREE.MeshStandardMaterial({
    color: rimColor,
    roughness: 0.26,
    metalness: 0.86,
  });
  const rimGeo = new THREE.CylinderGeometry(r * 0.58, r * 0.58, w * 1.02, 16);
  rimGeo.rotateZ(Math.PI / 2);
  const rim = new THREE.Mesh(rimGeo, rimMat);
  wheelGroup.add(rim);

  const hubMat = new THREE.MeshStandardMaterial({
    color: 0x202325,
    roughness: 0.42,
    metalness: 0.72,
  });
  const hubGeo = new THREE.CylinderGeometry(r * 0.22, r * 0.22, w * 1.08, 12);
  hubGeo.rotateZ(Math.PI / 2);
  const hub = new THREE.Mesh(hubGeo, hubMat);
  wheelGroup.add(hub);

  const spokeGeo = new THREE.BoxGeometry(w * 1.05, r * 0.94, r * 0.13);
  for (let s = 0; s < 3; s++) {
    const spoke = new THREE.Mesh(spokeGeo, spec.id === 'rally' ? rimMat : hubMat);
    spoke.rotation.x = (s * Math.PI) / 3;
    wheelGroup.add(spoke);
  }

  return wheelGroup;
}

export function createVehicleVisualRig(
  vehicleId: VehicleId,
  textures: ProceduralTextureSet,
  options: {
    isPlayer: boolean;
    isSoftwareGl: boolean;
    nameplate?: string;
    paintOverride?: number;
  }
): VehicleVisualRig {
  const spec = VEHICLE_SPECS[vehicleId];
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const paintMat = new THREE.MeshPhysicalMaterial({
    color: options.paintOverride ?? spec.paintColor,
    roughness: vehicleId === 'rally' || vehicleId === 'baja' ? 0.24 : 0.32,
    metalness: 0.45,
    clearcoat: 0.88,
    clearcoatRoughness: 0.14,
  });

  const stripeMat = new THREE.MeshPhysicalMaterial({
    color: spec.accentColor,
    roughness: 0.28,
    metalness: 0.35,
    clearcoat: 0.7,
  });

  const matteTrimMat = new THREE.MeshStandardMaterial({
    color: 0x202320,
    roughness: 0.82,
    metalness: 0.18,
  });

  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x2f3335,
    roughness: 0.38,
    metalness: 0.82,
    bumpMap: textures.metalBump,
    bumpScale: 0.012,
  });

  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xc8cfd2,
    roughness: 0.18,
    metalness: 0.94,
  });

  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x162226,
    roughness: 0.08,
    metalness: 0.15,
    clearcoat: 1.0,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
  });

  const interiorMat = new THREE.MeshStandardMaterial({
    color: 0x1a1c1a,
    roughness: 0.86,
    metalness: 0.1,
  });

  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xf4f0dd,
    emissive: 0xffe8b5,
    emissiveIntensity: 0.18,
    roughness: 0.15,
    metalness: 0.1,
  });

  const brakeLightMat = new THREE.MeshStandardMaterial({
    color: 0x7a1212,
    emissive: 0xff2218,
    emissiveIntensity: 0.22,
    roughness: 0.2,
    metalness: 0.1,
  });

  const amberMat = new THREE.MeshStandardMaterial({
    color: 0xd9841a,
    emissive: 0xd9841a,
    emissiveIntensity: 0.25,
    roughness: 0.35,
    metalness: 0.2,
  });

  const addBox = (
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  const makeTube = (a: [number, number, number], b: [number, number, number], radius = 0.048, mat = steelMat) => {
    const va = new THREE.Vector3(...a);
    const vb = new THREE.Vector3(...b);
    const dir = vb.clone().sub(va);
    const len = dir.length();
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 8), mat);
    mesh.position.copy(va).addScaledVector(dir, 0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    mesh.castShadow = true;
    bodyGroup.add(mesh);
    return mesh;
  };

  // Heavy-duty steel ladder frame chassis underneath
  addBox(bodyGroup, spec.trackWidth * 0.54, 0.2, spec.wheelbase * 1.2, 0, -0.05, 0, steelMat);
  addBox(bodyGroup, spec.trackWidth * 0.48, 0.1, 0.72, 0, -0.02, -spec.wheelbase * 0.64, chromeMat, 0.45);

  let headlightZ = -spec.wheelbase * 0.72;
  let headlightY = 0.45;
  let headlightX = spec.trackWidth * 0.36;
  let exhaustPositions: [number, number, number][] = [[0.68, -0.02, spec.wheelbase * 0.78]];

  if (vehicleId === 'pickup') {
    // 1. Heavy-Duty 4x4 Pickup Truck (Titan F-450)
    addBox(bodyGroup, 1.98, 0.64, 1.85, 0, 0.38, -1.42, paintMat);
    addBox(bodyGroup, 1.92, 0.62, 1.72, 0, 0.38, 0.22, paintMat);
    addBox(bodyGroup, 1.96, 0.16, 1.78, 0, 0.14, 1.86, matteTrimMat);
    addBox(bodyGroup, 0.14, 0.56, 1.82, -0.91, 0.42, 1.86, paintMat);
    addBox(bodyGroup, 0.14, 0.56, 1.82, 0.91, 0.42, 1.86, paintMat);
    addBox(bodyGroup, 1.94, 0.56, 0.14, 0, 0.42, 2.71, paintMat);
    const bedSpare = buildWheelAssembly(spec, textures, true);
    bedSpare.scale.setScalar(0.82);
    bedSpare.rotation.z = Math.PI / 2;
    bedSpare.position.set(0, 0.4, 1.78);
    bodyGroup.add(bedSpare);

    addBox(bodyGroup, 1.78, 0.12, 1.56, 0, 1.28, 0.22, paintMat);
    addBox(bodyGroup, 0.1, 0.68, 0.1, -0.82, 0.96, -0.44, paintMat, 0.28);
    addBox(bodyGroup, 0.1, 0.68, 0.1, 0.82, 0.96, -0.44, paintMat, 0.28);
    addBox(bodyGroup, 0.1, 0.64, 0.12, -0.82, 0.96, 0.94, paintMat);
    addBox(bodyGroup, 0.1, 0.64, 0.12, 0.82, 0.96, 0.94, paintMat);
    addBox(bodyGroup, 1.58, 0.62, 0.05, 0, 0.98, -0.46, glassMat, 0.28);
    addBox(bodyGroup, 1.58, 0.56, 0.05, 0, 0.96, 0.96, glassMat);
    addBox(bodyGroup, 1.62, 0.28, 0.42, 0, 0.72, -0.34, interiorMat);
    const wheelRing = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.025, 8, 18), matteTrimMat);
    wheelRing.position.set(-0.44, 0.84, -0.14);
    wheelRing.rotation.x = -0.35;
    bodyGroup.add(wheelRing);

    addBox(bodyGroup, 2.08, 0.34, 0.26, 0, 0.16, -2.38, steelMat);
    addBox(bodyGroup, 1.22, 0.44, 0.12, 0, 0.52, -2.42, steelMat);
    addBox(bodyGroup, 1.4, 0.42, 0.08, 0, 0.44, -2.34, matteTrimMat);
    addBox(bodyGroup, 0.44, 0.22, 0.22, 0, 0.28, -2.46, chromeMat);
    addBox(bodyGroup, 2.06, 0.26, 0.2, 0, 0.16, 2.8, steelMat);
    addBox(bodyGroup, 2.16, 0.16, 1.15, 0, 0.26, -spec.wheelbase * 0.5, matteTrimMat);
    addBox(bodyGroup, 2.16, 0.16, 1.15, 0, 0.26, spec.wheelbase * 0.5, matteTrimMat);
    addBox(bodyGroup, 0.12, 0.96, 0.12, 0.96, 0.94, -0.45, matteTrimMat);
    addBox(bodyGroup, 1.38, 0.1, 0.12, 0, 1.38, -0.42, steelMat);
    addBox(bodyGroup, 1.28, 0.07, 0.04, 0, 1.38, -0.48, headlightMat);
    addBox(bodyGroup, 0.09, 0.62, 0.09, -0.82, 0.98, 1.16, steelMat);
    addBox(bodyGroup, 0.09, 0.62, 0.09, 0.82, 0.98, 1.16, steelMat);
    addBox(bodyGroup, 1.72, 0.09, 0.09, 0, 1.26, 1.16, steelMat);
    addBox(bodyGroup, 0.24, 0.16, 0.1, -1.08, 0.86, -0.32, matteTrimMat);
    addBox(bodyGroup, 0.24, 0.16, 0.1, 1.08, 0.86, -0.32, matteTrimMat);
    addBox(bodyGroup, 0.38, 0.34, 0.05, -0.88, -0.02, 2.34, matteTrimMat);
    addBox(bodyGroup, 0.38, 0.34, 0.05, 0.88, -0.02, 2.34, matteTrimMat);
    addBox(bodyGroup, 0.12, 0.12, 0.56, 0.68, -0.02, 2.68, chromeMat);
    addBox(bodyGroup, 0.1, 0.14, 0.16, -0.58, 0.14, -2.52, amberMat);
    addBox(bodyGroup, 0.1, 0.14, 0.16, 0.58, 0.14, -2.52, amberMat);
    addBox(bodyGroup, 1.32, 0.06, 0.1, 0, 0.48, -2.37, chromeMat);

    headlightZ = -2.36;
    headlightY = 0.52;
    headlightX = 0.72;
    exhaustPositions = [[0.68, -0.02, 2.98]];
    addBox(bodyGroup, 0.34, 0.18, 0.08, -headlightX, headlightY, headlightZ, headlightMat);
    addBox(bodyGroup, 0.34, 0.18, 0.08, headlightX, headlightY, headlightZ, headlightMat);
    addBox(bodyGroup, 0.22, 0.34, 0.08, -0.84, 0.48, 2.79, brakeLightMat);
    addBox(bodyGroup, 0.22, 0.34, 0.08, 0.84, 0.48, 2.79, brakeLightMat);
  } else if (vehicleId === 'suv') {
    // 2. Lifted Expedition SUV (Nomad Trail 4x4)
    addBox(bodyGroup, 1.9, 0.62, 4.18, 0, 0.36, 0.06, paintMat);
    addBox(bodyGroup, 1.76, 0.12, 2.48, 0, 1.24, 0.44, paintMat);
    addBox(bodyGroup, 1.15, 0.12, 1.32, 0, 0.7, -1.25, paintMat);
    addBox(bodyGroup, 0.1, 0.62, 0.1, -0.82, 0.94, -0.68, paintMat, 0.24);
    addBox(bodyGroup, 0.1, 0.62, 0.1, 0.82, 0.94, -0.68, paintMat, 0.24);
    addBox(bodyGroup, 0.1, 0.6, 0.14, -0.82, 0.94, 0.45, paintMat);
    addBox(bodyGroup, 0.1, 0.6, 0.14, 0.82, 0.94, 0.45, paintMat);
    addBox(bodyGroup, 0.1, 0.6, 0.18, -0.82, 0.94, 1.62, paintMat);
    addBox(bodyGroup, 0.1, 0.6, 0.18, 0.82, 0.94, 1.62, paintMat);
    addBox(bodyGroup, 1.56, 0.58, 0.05, 0, 0.95, -0.7, glassMat, 0.24);
    addBox(bodyGroup, 1.56, 0.56, 0.05, 0, 0.94, 1.68, glassMat);
    addBox(bodyGroup, 1.58, 0.26, 0.4, 0, 0.7, -0.56, interiorMat);
    const wheelRing = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.024, 8, 18), matteTrimMat);
    wheelRing.position.set(-0.42, 0.82, -0.36);
    wheelRing.rotation.x = -0.32;
    bodyGroup.add(wheelRing);

    addBox(bodyGroup, 1.62, 0.08, 2.25, 0, 1.34, 0.46, steelMat);
    addBox(bodyGroup, 0.86, 0.24, 0.96, -0.25, 1.48, 0.86, matteTrimMat);
    addBox(bodyGroup, 0.36, 0.07, 1.05, 0.48, 1.4, 0.72, amberMat);
    const rearSpare = buildWheelAssembly(spec, textures, true);
    rearSpare.scale.setScalar(0.84);
    rearSpare.rotation.y = Math.PI / 2;
    rearSpare.position.set(0, 0.62, 2.26);
    bodyGroup.add(rearSpare);

    addBox(bodyGroup, 1.98, 0.3, 0.28, 0, 0.16, -2.08, steelMat);
    addBox(bodyGroup, 1.96, 0.26, 0.22, 0, 0.16, 2.18, steelMat);
    addBox(bodyGroup, 2.08, 0.16, 1.08, 0, 0.24, -spec.wheelbase * 0.5, matteTrimMat);
    addBox(bodyGroup, 2.08, 0.16, 1.08, 0, 0.24, spec.wheelbase * 0.5, matteTrimMat);
    addBox(bodyGroup, 1.32, 0.38, 0.08, 0, 0.42, -2.04, matteTrimMat);

    headlightZ = -2.06;
    headlightY = 0.48;
    headlightX = 0.68;
    exhaustPositions = [[0.62, 0.04, 2.34]];
    addBox(bodyGroup, 0.3, 0.18, 0.08, -headlightX, headlightY, headlightZ, headlightMat);
    addBox(bodyGroup, 0.3, 0.18, 0.08, headlightX, headlightY, headlightZ, headlightMat);
    addBox(bodyGroup, 0.2, 0.34, 0.08, -0.82, 0.48, 2.18, brakeLightMat);
    addBox(bodyGroup, 0.2, 0.34, 0.08, 0.82, 0.48, 2.18, brakeLightMat);
  } else if (vehicleId === 'crawler') {
    // 3. Dedicated Rock-Crawling Buggy (Apex Crawler)
    addBox(bodyGroup, 1.18, 0.42, 1.46, 0, 0.34, -0.98, paintMat);
    addBox(bodyGroup, 1.42, 0.34, 1.85, 0, 0.22, 0.26, paintMat);
    addBox(bodyGroup, 0.96, 0.46, 0.94, 0, 0.42, 1.36, steelMat);
    addBox(bodyGroup, 0.92, 0.42, 0.12, 0, 0.68, 1.72, chromeMat, -0.35);
    const pipeGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.85, 10);
    const pipeL = new THREE.Mesh(pipeGeo, chromeMat);
    pipeL.position.set(-0.42, 0.72, 1.48);
    pipeL.rotation.x = 0.35;
    bodyGroup.add(pipeL);
    const pipeR = new THREE.Mesh(pipeGeo, chromeMat);
    pipeR.position.set(0.42, 0.72, 1.48);
    pipeR.rotation.x = 0.35;
    bodyGroup.add(pipeR);

    addBox(bodyGroup, 0.46, 0.68, 0.42, -0.34, 0.56, 0.46, interiorMat);
    addBox(bodyGroup, 0.46, 0.68, 0.42, 0.34, 0.56, 0.46, interiorMat);
    addBox(bodyGroup, 1.24, 0.24, 0.34, 0, 0.56, -0.26, interiorMat);
    const wheelRing = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.024, 8, 16), amberMat);
    wheelRing.position.set(-0.34, 0.72, -0.06);
    wheelRing.rotation.x = -0.3;
    bodyGroup.add(wheelRing);

    makeTube([-0.68, 0.36, -0.52], [-0.56, 1.28, -0.05]);
    makeTube([0.68, 0.36, -0.52], [0.56, 1.28, -0.05]);
    makeTube([-0.56, 1.28, -0.05], [-0.56, 1.26, 0.88]);
    makeTube([0.56, 1.28, -0.05], [0.56, 1.26, 0.88]);
    makeTube([-0.56, 1.28, -0.05], [0.56, 1.28, -0.05]);
    makeTube([-0.56, 1.26, 0.88], [0.56, 1.26, 0.88]);
    makeTube([-0.56, 1.26, 0.88], [-0.58, 0.42, 1.72]);
    makeTube([0.56, 1.26, 0.88], [0.58, 0.42, 1.72]);
    makeTube([-0.55, 0.28, -1.68], [0, 0.78, -2.02]);
    makeTube([0.55, 0.28, -1.68], [0, 0.78, -2.02]);
    addBox(bodyGroup, 1.12, 0.04, 0.92, 0, 1.3, 0.42, paintMat);

    headlightZ = -1.72;
    headlightY = 0.44;
    headlightX = 0.42;
    exhaustPositions = [
      [-0.42, 1.08, 1.66],
      [0.42, 1.08, 1.66],
    ];
    addBox(bodyGroup, 0.22, 0.14, 0.08, -headlightX, headlightY, headlightZ, headlightMat);
    addBox(bodyGroup, 0.22, 0.14, 0.08, headlightX, headlightY, headlightZ, headlightMat);
    addBox(bodyGroup, 0.18, 0.14, 0.08, -0.52, 0.52, 1.84, brakeLightMat);
    addBox(bodyGroup, 0.18, 0.14, 0.08, 0.52, 0.52, 1.84, brakeLightMat);
  } else if (vehicleId === 'baja') {
    // 4. Baja Trophy V8 — Long-Travel Desert Trophy Truck (238 km/h)
    // Wide flared desert fenders + sloped racing hood
    addBox(bodyGroup, 2.26, 0.52, 1.92, 0, 0.36, -1.36, paintMat); // Wide front clip
    addBox(bodyGroup, 1.26, 0.14, 1.36, 0, 0.66, -1.24, matteTrimMat); // Louvered V8 hood scoop
    addBox(bodyGroup, 2.08, 0.56, 1.62, 0, 0.36, 0.18, paintMat); // Wide racing cab
    // Racing accent stripes along hood & flanks
    addBox(bodyGroup, 0.34, 0.04, 1.88, 0, 0.64, -1.35, stripeMat);
    addBox(bodyGroup, 2.3, 0.12, 1.66, 0, 0.44, 0.18, stripeMat);
    // Flared trophy bedsides (open center tube bed)
    addBox(bodyGroup, 0.28, 0.52, 1.82, -1.0, 0.38, 1.66, paintMat);
    addBox(bodyGroup, 0.28, 0.52, 1.82, 1.0, 0.38, 1.66, paintMat);
    addBox(bodyGroup, 1.72, 0.12, 1.76, 0, 0.08, 1.64, steelMat);

    // Aerodynamic sloped cab roof, pillars & racing windshield
    addBox(bodyGroup, 1.68, 0.1, 1.34, 0, 1.18, 0.18, paintMat);
    addBox(bodyGroup, 0.09, 0.64, 0.1, -0.78, 0.9, -0.44, paintMat, 0.36);
    addBox(bodyGroup, 0.09, 0.64, 0.1, 0.78, 0.9, -0.44, paintMat, 0.36);
    addBox(bodyGroup, 0.09, 0.58, 0.1, -0.78, 0.88, 0.8, paintMat);
    addBox(bodyGroup, 0.09, 0.58, 0.1, 0.78, 0.88, 0.8, paintMat);
    addBox(bodyGroup, 1.5, 0.58, 0.05, 0, 0.9, -0.46, glassMat, 0.36);
    // Dashboard & steering wheel
    addBox(bodyGroup, 1.5, 0.24, 0.38, 0, 0.66, -0.32, interiorMat);
    const wheelRing = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.022, 8, 18), stripeMat);
    wheelRing.position.set(-0.4, 0.78, -0.14);
    wheelRing.rotation.x = -0.32;
    bodyGroup.add(wheelRing);

    // Tubular rear desert chase rack + dual angled spare tires!
    makeTube([-0.74, 1.16, 0.84], [-0.74, 0.58, 2.38], 0.046);
    makeTube([0.74, 1.16, 0.84], [0.74, 0.58, 2.38], 0.046);
    makeTube([-0.74, 0.88, 1.62], [0.74, 0.88, 1.62], 0.042);
    makeTube([-0.74, 0.58, 2.38], [0.74, 0.58, 2.38], 0.045);

    const spareL = buildWheelAssembly(spec, textures, true);
    spareL.scale.setScalar(0.76);
    spareL.rotation.set(0.42, 0, Math.PI / 2);
    spareL.position.set(-0.4, 0.52, 1.82);
    bodyGroup.add(spareL);
    const spareR = buildWheelAssembly(spec, textures, false);
    spareR.scale.setScalar(0.76);
    spareR.rotation.set(0.42, 0, Math.PI / 2);
    spareR.position.set(0.4, 0.52, 1.82);
    bodyGroup.add(spareR);

    // Roof LED pod bar & tubular desert skid bumper
    addBox(bodyGroup, 1.44, 0.12, 0.14, 0, 1.28, -0.38, steelMat);
    addBox(bodyGroup, 1.34, 0.08, 0.05, 0, 1.28, -0.45, headlightMat);
    makeTube([-0.96, 0.14, -2.32], [0.96, 0.14, -2.32], 0.055);
    makeTube([-0.68, 0.44, -2.38], [0.68, 0.44, -2.38], 0.045);
    makeTube([-0.96, 0.14, -2.32], [-0.68, 0.44, -2.38], 0.045);
    makeTube([0.96, 0.14, -2.32], [0.68, 0.44, -2.38], 0.045);
    addBox(bodyGroup, 1.44, 0.34, 0.08, 0, 0.38, -2.31, matteTrimMat);

    // Twin chrome exhausts
    addBox(bodyGroup, 0.12, 0.12, 0.42, -0.62, 0.08, 2.52, chromeMat);
    addBox(bodyGroup, 0.12, 0.12, 0.42, 0.62, 0.08, 2.52, chromeMat);
    exhaustPositions = [
      [-0.62, 0.08, 2.74],
      [0.62, 0.08, 2.74],
    ];

    headlightZ = -2.32;
    headlightY = 0.46;
    headlightX = 0.82;
    addBox(bodyGroup, 0.34, 0.15, 0.08, -headlightX, headlightY, headlightZ, headlightMat);
    addBox(bodyGroup, 0.34, 0.15, 0.08, headlightX, headlightY, headlightZ, headlightMat);
    // Rear amber chase bar + brake lights
    addBox(bodyGroup, 1.38, 0.08, 0.07, 0, 1.15, 0.86, amberMat);
    addBox(bodyGroup, 0.24, 0.22, 0.08, -0.96, 0.44, 2.58, brakeLightMat);
    addBox(bodyGroup, 0.24, 0.22, 0.08, 0.96, 0.44, 2.58, brakeLightMat);
  } else {
    // 5. Stratos Rally 4×4 — Twin-Turbo Group-B AWD Dirt Machine (268 km/h)
    // Low-slung widebody rally hull
    addBox(bodyGroup, 1.94, 0.48, 3.88, 0, 0.28, 0.02, paintMat);
    // Aggressive boxy Group-B widebody fender flares
    addBox(bodyGroup, 2.14, 0.36, 1.1, 0, 0.24, -spec.wheelbase * 0.5, paintMat);
    addBox(bodyGroup, 2.14, 0.38, 1.18, 0, 0.26, spec.wheelbase * 0.5, paintMat);
    // Gold rally livery side stripes & hood vents
    addBox(bodyGroup, 2.0, 0.1, 3.62, 0, 0.22, 0.02, stripeMat);
    addBox(bodyGroup, 0.92, 0.06, 0.55, 0, 0.54, -1.24, matteTrimMat);
    // Sloped rally cabin & roofline
    addBox(bodyGroup, 1.62, 0.09, 1.62, 0, 1.04, 0.18, paintMat);
    // Roof air intake scoop
    addBox(bodyGroup, 0.42, 0.12, 0.52, 0, 1.12, -0.14, stripeMat);
    addBox(bodyGroup, 0.36, 0.07, 0.06, 0, 1.12, -0.41, matteTrimMat);
    // Pillars & raked glass
    addBox(bodyGroup, 0.08, 0.56, 0.09, -0.74, 0.78, -0.56, paintMat, 0.42);
    addBox(bodyGroup, 0.08, 0.56, 0.09, 0.74, 0.78, -0.56, paintMat, 0.42);
    addBox(bodyGroup, 0.09, 0.56, 0.16, -0.74, 0.78, 1.08, paintMat, -0.32);
    addBox(bodyGroup, 0.09, 0.56, 0.16, 0.74, 0.78, 1.08, paintMat, -0.32);
    addBox(bodyGroup, 1.44, 0.54, 0.04, 0, 0.79, -0.58, glassMat, 0.42);
    addBox(bodyGroup, 1.44, 0.52, 0.04, 0, 0.79, 1.1, glassMat, -0.32);
    // Rally cockpit dash & steering wheel
    addBox(bodyGroup, 1.44, 0.22, 0.36, 0, 0.56, -0.42, interiorMat);
    const wheelRing = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.022, 8, 18), stripeMat);
    wheelRing.position.set(-0.38, 0.68, -0.22);
    wheelRing.rotation.x = -0.32;
    bodyGroup.add(wheelRing);

    // High-downforce twin-blade rear WRC rally wing!
    addBox(bodyGroup, 0.08, 0.44, 0.28, -0.72, 0.86, 1.76, paintMat);
    addBox(bodyGroup, 0.08, 0.44, 0.28, 0.72, 0.86, 1.76, paintMat);
    addBox(bodyGroup, 1.88, 0.06, 0.34, 0, 1.06, 1.8, paintMat, 0.12);
    addBox(bodyGroup, 1.74, 0.05, 0.22, 0, 0.82, 1.78, stripeMat, 0.08);
    // Front splitter & rear aero diffuser
    addBox(bodyGroup, 2.02, 0.1, 0.32, 0, 0.04, -1.98, matteTrimMat);
    addBox(bodyGroup, 1.76, 0.18, 0.26, 0, 0.06, 1.94, matteTrimMat);
    // Red rally mudflaps
    addBox(bodyGroup, 0.36, 0.28, 0.04, -0.84, 0.0, 1.86, stripeMat);
    addBox(bodyGroup, 0.36, 0.28, 0.04, 0.84, 0.0, 1.86, stripeMat);

    // Quad rally front fog lamps on bumper pod
    const fogGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.08, 12);
    fogGeo.rotateX(Math.PI / 2);
    for (const fx of [-0.42, -0.15, 0.15, 0.42]) {
      const fog = new THREE.Mesh(fogGeo, headlightMat);
      fog.position.set(fx, 0.42, -1.97);
      bodyGroup.add(fog);
    }

    // Twin titanium center-offset exhausts
    addBox(bodyGroup, 0.12, 0.1, 0.38, -0.38, 0.04, 2.02, chromeMat);
    addBox(bodyGroup, 0.12, 0.1, 0.38, 0.38, 0.04, 2.02, chromeMat);
    exhaustPositions = [
      [-0.38, 0.04, 2.22],
      [0.38, 0.04, 2.22],
    ];

    headlightZ = -1.94;
    headlightY = 0.38;
    headlightX = 0.76;
    addBox(bodyGroup, 0.32, 0.14, 0.08, -headlightX, headlightY, headlightZ, headlightMat);
    addBox(bodyGroup, 0.32, 0.14, 0.08, headlightX, headlightY, headlightZ, headlightMat);
    addBox(bodyGroup, 0.42, 0.16, 0.08, -0.68, 0.38, 1.98, brakeLightMat);
    addBox(bodyGroup, 0.42, 0.16, 0.08, 0.68, 0.38, 1.98, brakeLightMat);
  }

  // Subtle exhaust boost flames (visible only when turbo boost is active)
  const boostFlames: THREE.Mesh[] = [];
  const flameGeo = new THREE.ConeGeometry(0.11, 0.68, 10);
  flameGeo.rotateX(Math.PI / 2);
  flameGeo.translate(0, 0, 0.34);
  const flameMat = new THREE.MeshBasicMaterial({
    color: 0xff9a2e,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  for (const [ex, ey, ez] of exhaustPositions) {
    const flame = new THREE.Mesh(flameGeo, flameMat);
    flame.position.set(ex, ey, ez);
    flame.visible = false;
    bodyGroup.add(flame);
    boostFlames.push(flame);
  }

  // Real vehicle headlights (SpotLights on GPU + visible light beam cones for everyone in multiplayer)
  let headlightSpotL: THREE.SpotLight | null = null;
  let headlightSpotR: THREE.SpotLight | null = null;
  const headlightBeams: THREE.Mesh[] = [];

  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xfff3d4,
    transparent: true,
    opacity: 0.14,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const beamGeo = new THREE.ConeGeometry(2.4, 16, 14, 1, true);
  beamGeo.translate(0, -8, 0);
  beamGeo.rotateX(Math.PI / 2);

  for (const side of [-1, 1]) {
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(side * headlightX, headlightY, headlightZ - 0.1);
    beam.rotation.x = 0.09;
    beam.visible = false;
    bodyGroup.add(beam);
    headlightBeams.push(beam);
  }

  if (options.isPlayer && !options.isSoftwareGl) {
    const makeSpot = (side: number) => {
      const spot = new THREE.SpotLight(0xfff1d6, 0, 64, Math.PI / 4.4, 0.5, 1.2);
      spot.position.set(side * headlightX, headlightY, headlightZ - 0.15);
      spot.target.position.set(side * headlightX * 0.55, -1.8, headlightZ - 26);
      bodyGroup.add(spot);
      bodyGroup.add(spot.target);
      return spot;
    };
    headlightSpotL = makeSpot(-1);
    headlightSpotR = makeSpot(1);
  }

  // 4 Articulated Wheels, Telescoping Coilover Suspension Struts & Pivoting Lower Control Arms
  const wheelPivots: THREE.Group[] = [];
  const wheelMeshes: THREE.Group[] = [];
  const suspensionStruts: THREE.Mesh[] = [];
  const controlArms: THREE.Mesh[] = [];
  const halfTrack = spec.trackWidth * 0.5;
  const halfBase = spec.wheelbase * 0.5;
  const wheelCoords: [number, number][] = [
    [-halfTrack, -halfBase],
    [halfTrack, -halfBase],
    [-halfTrack, halfBase],
    [halfTrack, halfBase],
  ];

  const strutColor =
    vehicleId === 'baja'
      ? 0xe83b24
      : vehicleId === 'rally'
        ? 0xe2b13c
        : vehicleId === 'crawler'
          ? 0xd94826
          : 0xd4a448;
  const strutMat = new THREE.MeshStandardMaterial({
    color: strutColor,
    roughness: 0.32,
    metalness: 0.72,
  });
  const strutGeo = new THREE.CylinderGeometry(0.068, 0.068, 1, 8);
  const armGeo = new THREE.BoxGeometry(halfTrack * 0.62, 0.075, 0.14);

  for (let i = 0; i < 4; i++) {
    const [wx, wz] = wheelCoords[i];
    const pivot = new THREE.Group();
    pivot.position.set(wx, -0.32, wz);
    bodyGroup.add(pivot);

    const wMesh = buildWheelAssembly(spec, textures, wx < 0);
    pivot.add(wMesh);

    const strut = new THREE.Mesh(strutGeo, strutMat);
    strut.position.set(wx * 0.82, -0.05, wz);
    bodyGroup.add(strut);

    const arm = new THREE.Mesh(armGeo, steelMat);
    arm.position.set(wx * 0.54, -0.22, wz);
    bodyGroup.add(arm);

    wheelPivots.push(pivot);
    wheelMeshes.push(wMesh);
    suspensionStruts.push(strut);
    controlArms.push(arm);
  }

  // Soft radial contact shadow disc grounded underneath vehicle
  const shadowGeo = new THREE.PlaneGeometry(spec.trackWidth * 1.48, spec.wheelbase * 1.62);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: textures.contactShadow,
    transparent: true,
    opacity: 0.56,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.position.y = -0.7;
  root.add(contactShadow);

  // Remote multiplayer floating username nameplate
  if (options.nameplate) {
    const plateTex = createNameplateTexture(options.nameplate);
    const plateMat = new THREE.SpriteMaterial({ map: plateTex, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(plateMat);
    sprite.position.set(0, 2.35, 0);
    sprite.scale.set(2.4, 0.6, 1);
    bodyGroup.add(sprite);
  }

  // Steel winch tow cable
  const winchGeom = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0, -1),
  ]);
  const winchMat = new THREE.LineBasicMaterial({ color: 0xe2922c, linewidth: 2 });
  const winchLine = new THREE.Line(winchGeom, winchMat);
  winchLine.visible = false;
  winchLine.frustumCulled = false;

  const dispose = () => {
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Sprite) {
        obj.geometry?.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material?.dispose();
      }
    });
    winchGeom.dispose();
    winchMat.dispose();
  };

  return {
    root,
    bodyGroup,
    wheelPivots,
    wheelMeshes,
    suspensionStruts,
    controlArms,
    boostFlames,
    headlightMat,
    brakeLightMat,
    headlightSpotL,
    headlightSpotR,
    headlightBeams,
    contactShadow,
    winchLine,
    winchGeom,
    spec,
    dispose,
  };
}

const _winchPos = new THREE.Vector3();

export function syncVehicleRigToState(
  rig: VehicleVisualRig,
  state: VehiclePhysicsState,
  groundYAtCenter: number
): void {
  rig.root.position.set(state.x, state.y, state.z);
  rig.bodyGroup.quaternion.set(state.qx, state.qy, state.qz, state.qw);

  // Ground contact shadow flush on terrain directly below chassis
  rig.contactShadow.position.set(0, groundYAtCenter - state.y + 0.04, 0);
  const heading = Math.atan2(
    2 * (state.qw * state.qy + state.qx * state.qz),
    1 - 2 * (state.qy * state.qy + state.qz * state.qz)
  );
  rig.contactShadow.rotation.y = heading;

  // Independent steering, wheel rotation, telescoping coilover struts & pivoting lower control arms
  for (let i = 0; i < 4; i++) {
    const w = state.wheels[i];
    const pivot = rig.wheelPivots[i];
    const mesh = rig.wheelMeshes[i];
    const strut = rig.suspensionStruts[i];
    const arm = rig.controlArms[i];

    const yOffset = -0.18 - w.suspensionLength;
    pivot.position.set(w.localX, yOffset, w.localZ);
    pivot.rotation.y = w.steerAngle;
    mesh.rotation.x = -w.spinAngle;

    const strutLen = Math.max(0.22, w.suspensionLength + 0.18);
    strut.scale.set(1, strutLen, 1);
    strut.position.set(w.localX * 0.82, -0.08 - strutLen * 0.45, w.localZ);

    // Lower control arm links inner chassis frame (-0.18) to outer wheel hub (yOffset)
    const innerX = Math.sign(w.localX) * Math.abs(w.localX) * 0.28;
    const outerX = w.localX * 0.88;
    const dx = outerX - innerX;
    const dy = yOffset - -0.14;
    arm.position.set((innerX + outerX) * 0.5, (-0.14 + yOffset) * 0.5, w.localZ);
    arm.rotation.z = Math.atan2(dy, dx);
  }

  // Turbo boost exhaust glow
  for (let i = 0; i < rig.boostFlames.length; i++) {
    const flame = rig.boostFlames[i];
    flame.visible = state.boostActive;
    if (state.boostActive) {
      const flicker = 0.85 + Math.sin(performance.now() * 0.045 + i * 2) * 0.25;
      flame.scale.set(1, 1, flicker);
    }
  }

  // Headlights & brake lights
  rig.headlightMat.emissiveIntensity = state.headlights ? 2.8 : 0.14;
  rig.brakeLightMat.emissiveIntensity = state.brakingLights ? 2.8 : 0.24;
  for (const beam of rig.headlightBeams) {
    beam.visible = state.headlights;
  }
  if (rig.headlightSpotL && rig.headlightSpotR) {
    const intensity = state.headlights ? 85 : 0;
    rig.headlightSpotL.intensity = intensity;
    rig.headlightSpotR.intensity = intensity;
  }

  // Winch cable geometry update
  if (state.winchActive) {
    rig.winchLine.visible = true;
    _winchPos.set(0, 0.28, -rig.spec.wheelbase * 0.72).applyQuaternion(rig.bodyGroup.quaternion);
    const posAttr = rig.winchGeom.getAttribute('position') as THREE.BufferAttribute;
    posAttr.setXYZ(0, state.x + _winchPos.x, state.y + _winchPos.y, state.z + _winchPos.z);
    posAttr.setXYZ(1, state.winchTargetX, state.winchTargetY, state.winchTargetZ);
    posAttr.needsUpdate = true;
  } else {
    rig.winchLine.visible = false;
  }
}
