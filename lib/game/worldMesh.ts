import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import type { GraphicsQuality, SurfaceMaterial, WeatherType } from './types';
import {
  BRIDGE_CONFIG,
  DYNAMIC_PROP_SPAWNS,
  JUMP_RAMPS,
  TERRAIN_CHUNK_GRID,
  TERRAIN_SEGMENTS_PER_CHUNK,
  WATER_LEVEL,
  WINCH_ANCHORS,
  WORLD_HALF_SIZE,
  getGroundHeight,
  getSaltFlatsInfluence,
  getSpeedwayDistance,
  getSurfaceMaterialAt,
  getWorldObstacles,
} from './terrain';
import type { DynamicPropTransform } from './rapierWorld';
import { RECOVERY_EXTRACTION_PAD } from './modes';
import type { ProceduralTextureSet } from './textures';

export interface WorldVisuals {
  group: THREE.Group;
  sky: Sky;
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  fog: THREE.FogExp2;
  waterMaterial: THREE.ShaderMaterial;
  checkpointBeacon: THREE.Group;
  extractionPad: THREE.Group;
  rainPoints: THREE.Points;
  syncDynamicProps: (transforms: DynamicPropTransform[]) => void;
  updateEnvironment: (
    timeOfDay: number,
    weather: WeatherType,
    playerX: number,
    playerZ: number,
    elapsed: number,
    dt: number,
    quality: GraphicsQuality,
    isSoftwareGl: boolean
  ) => void;
  dispose: () => void;
}

const SURFACE_COLORS: Record<SurfaceMaterial, [number, number, number]> = {
  grass: [0.22, 0.31, 0.16],
  dirt: [0.36, 0.27, 0.18],
  mud: [0.16, 0.12, 0.08],
  rock: [0.32, 0.31, 0.29],
  sand: [0.62, 0.48, 0.3],
  water: [0.12, 0.11, 0.09],
  wood: [0.36, 0.25, 0.16],
};

function buildTerrainChunks(textures: ProceduralTextureSet): THREE.Group {
  const terrainGroup = new THREE.Group();
  const chunkGrid = TERRAIN_CHUNK_GRID;
  const fullSize = WORLD_HALF_SIZE * 2;
  const chunkSize = fullSize / chunkGrid;
  const segsPerChunk = TERRAIN_SEGMENTS_PER_CHUNK;

  const terrainMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.terrainAlbedo,
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02,
    envMapIntensity: 0.22,
    bumpMap: textures.terrainBump,
    bumpScale: 0.28,
    roughnessMap: textures.terrainRoughness,
  });

  const color = new THREE.Color();

  for (let cz = 0; cz < chunkGrid; cz++) {
    for (let cx = 0; cx < chunkGrid; cx++) {
      const originX = -WORLD_HALF_SIZE + cx * chunkSize;
      const originZ = -WORLD_HALF_SIZE + cz * chunkSize;

      const geo = new THREE.PlaneGeometry(chunkSize, chunkSize, segsPerChunk, segsPerChunk);
      geo.rotateX(-Math.PI / 2);

      const pos = geo.attributes.position as THREE.BufferAttribute;
      const uv = geo.attributes.uv as THREE.BufferAttribute;
      const colors = new Float32Array(pos.count * 3);

      for (let i = 0; i < pos.count; i++) {
        const lx = pos.getX(i);
        const lz = pos.getZ(i);
        const wx = originX + chunkSize * 0.5 + lx;
        const wz = originZ + chunkSize * 0.5 + lz;
        const wy = getGroundHeight(wx, wz);
        pos.setY(i, wy);
        uv.setXY(i, wx / chunkSize, -wz / chunkSize);

        const surf = getSurfaceMaterialAt(wx, wz, wy);
        const base = SURFACE_COLORS[surf];
        const microVar =
          0.86 +
          0.26 *
            (0.5 + 0.5 * Math.sin(wx * 0.17 + Math.cos(wz * 0.13)) * Math.cos(wz * 0.19 - wx * 0.07));

        const saltT = getSaltFlatsInfluence(wx, wz);
        const speedDist = getSpeedwayDistance(wx, wz);

        if (wy > 32) {
          const snowT = Math.min(1, (wy - 32) / 11);
          color.setRGB(
            base[0] * (1 - snowT) + 0.72 * snowT,
            base[1] * (1 - snowT) + 0.75 * snowT,
            base[2] * (1 - snowT) + 0.78 * snowT,
            THREE.SRGBColorSpace
          );
        } else if (saltT > 0.25) {
          // Sunlit alkali salt-flats crust in SE desert
          const k = Math.min(1, (saltT - 0.25) / 0.55);
          color.setRGB(
            (base[0] * (1 - k) + 0.72 * k) * microVar,
            (base[1] * (1 - k) + 0.67 * k) * microVar,
            (base[2] * (1 - k) + 0.58 * k) * microVar,
            THREE.SRGBColorSpace
          );
        } else if (speedDist < 6.4 && wy > WATER_LEVEL) {
          // Packed ochre high-speed dirt highway
          color.setRGB(0.46 * microVar, 0.34 * microVar, 0.22 * microVar, THREE.SRGBColorSpace);
        } else {
          color.setRGB(
            base[0] * microVar,
            base[1] * microVar,
            base[2] * microVar,
            THREE.SRGBColorSpace
          );
        }
        colors[i * 3] = color.r;
        colors[i * 3 + 1] = color.g;
        colors[i * 3 + 2] = color.b;
      }

      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.computeVertexNormals();
      const normals = geo.attributes.normal as THREE.BufferAttribute;
      const normal = new THREE.Vector3();
      const step = chunkSize / segsPerChunk;
      const stride = segsPerChunk + 1;
      for (let i = 0; i < pos.count; i++) {
        const row = Math.floor(i / stride);
        const col = i % stride;
        if (row > 0 && row < segsPerChunk && col > 0 && col < segsPerChunk) continue;
        const x = originX + col * step;
        const z = originZ + row * step;
        normal.set(
          getGroundHeight(x - step, z) - getGroundHeight(x + step, z),
          2 * step,
          getGroundHeight(x, z - step) - getGroundHeight(x, z + step)
        ).normalize();
        normals.setXYZ(i, normal.x, normal.y, normal.z);
      }
      geo.computeBoundingSphere();

      const chunkMesh = new THREE.Mesh(geo, terrainMat);
      chunkMesh.position.set(originX + chunkSize * 0.5, 0, originZ + chunkSize * 0.5);
      chunkMesh.receiveShadow = true;
      terrainGroup.add(chunkMesh);
    }
  }

  return terrainGroup;
}

function buildWoodenBridge(
  textures: ProceduralTextureSet,
  nightGlowMaterials: THREE.MeshStandardMaterial[]
): THREE.Group {
  const bridge = new THREE.Group();
  const { cx, cz, halfWidth, halfLength, deckY } = BRIDGE_CONFIG;

  const woodMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.woodAlbedo,
    bumpMap: textures.woodBump,
    bumpScale: 0.06,
    roughness: 0.84,
    metalness: 0.04,
  });

  const darkTimberMat = new THREE.MeshStandardMaterial({
    color: 0x3b2c1e,
    roughness: 0.9,
    metalness: 0.04,
  });

  const lanternMat = new THREE.MeshStandardMaterial({
    color: 0xffe4a8,
    emissive: 0xffa63d,
    emissiveIntensity: 0.25,
    roughness: 0.3,
  });
  nightGlowMaterials.push(lanternMat);

  const deckGeo = new THREE.BoxGeometry(halfWidth * 2, 0.28, halfLength * 2 - 2.6);
  const deck = new THREE.Mesh(deckGeo, woodMat);
  deck.position.set(cx, deckY - 0.14, cz);
  deck.receiveShadow = true;
  deck.castShadow = true;
  bridge.add(deck);

  const rampLen = 4.2;
  for (const dir of [-1, 1]) {
    const ramp = new THREE.Mesh(new THREE.BoxGeometry(halfWidth * 2, 0.26, rampLen), woodMat);
    ramp.position.set(cx, deckY - 0.52, cz + dir * (halfLength + 0.6));
    ramp.rotation.x = dir * 0.19;
    ramp.receiveShadow = true;
    ramp.castShadow = true;
    bridge.add(ramp);
  }

  const pilingGeo = new THREE.CylinderGeometry(0.24, 0.28, 3.6, 8);
  const postGeo = new THREE.BoxGeometry(0.18, 0.92, 0.18);
  const lanternGeo = new THREE.BoxGeometry(0.24, 0.24, 0.24);
  for (let i = -3; i <= 3; i++) {
    const zPos = cz + i * 2.9;
    for (const side of [-1, 1]) {
      const piling = new THREE.Mesh(pilingGeo, darkTimberMat);
      piling.position.set(cx + side * (halfWidth - 0.35), deckY - 1.9, zPos);
      piling.castShadow = true;
      bridge.add(piling);

      const post = new THREE.Mesh(postGeo, darkTimberMat);
      post.position.set(cx + side * (halfWidth - 0.15), deckY + 0.42, zPos);
      post.castShadow = true;
      bridge.add(post);

      if (Math.abs(i) === 3) {
        const lantern = new THREE.Mesh(lanternGeo, lanternMat);
        lantern.position.set(cx + side * (halfWidth - 0.15), deckY + 1.0, zPos);
        bridge.add(lantern);
      }
    }
  }

  const railGeo = new THREE.BoxGeometry(0.14, 0.16, halfLength * 1.9);
  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(railGeo, woodMat);
    rail.position.set(cx + side * (halfWidth - 0.15), deckY + 0.78, cz);
    rail.castShadow = true;
    bridge.add(rail);
  }

  return bridge;
}

function buildJumpRamps(textures: ProceduralTextureSet): THREE.Group {
  const group = new THREE.Group();

  const deckMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.woodAlbedo,
    bumpMap: textures.woodBump,
    bumpScale: 0.05,
    roughness: 0.82,
    metalness: 0.08,
  });
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x303436,
    roughness: 0.48,
    metalness: 0.76,
  });
  const lipMat = new THREE.MeshStandardMaterial({
    color: 0xe2922c,
    emissive: 0xe2922c,
    emissiveIntensity: 0.35,
    roughness: 0.4,
  });

  for (const r of JUMP_RAMPS) {
    const rampGroup = new THREE.Group();
    const baseH = getGroundHeight(r.x, r.z);
    rampGroup.position.set(r.x, baseH, r.z);
    // Align local -Z with launch heading
    rampGroup.rotation.y = -r.headingRad;

    const slopeAngle = Math.atan2(r.height, r.length);
    const slantLen = Math.hypot(r.length, r.height);

    // Main sloped ramp deck
    const deck = new THREE.Mesh(new THREE.BoxGeometry(r.halfWidth * 2, 0.24, slantLen), deckMat);
    deck.position.set(0, r.height * 0.48, 0);
    deck.rotation.x = slopeAngle;
    deck.castShadow = true;
    deck.receiveShadow = true;
    rampGroup.add(deck);

    // Bright amber safety launch lip at top edge
    const lip = new THREE.Mesh(new THREE.BoxGeometry(r.halfWidth * 2.04, 0.18, 0.42), lipMat);
    lip.position.set(0, r.height - 0.06, -r.length * 0.5 + 0.16);
    rampGroup.add(lip);

    // Steel truss support legs under launch lip
    for (const sx of [-r.halfWidth + 0.35, 0, r.halfWidth - 0.35]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.24, r.height + 0.8, 0.24), frameMat);
      leg.position.set(sx, r.height * 0.5 - 0.35, -r.length * 0.44);
      leg.castShadow = true;
      rampGroup.add(leg);
    }

    // Side steel curbs
    for (const side of [-1, 1]) {
      const curb = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.34, slantLen), frameMat);
      curb.position.set(side * (r.halfWidth - 0.08), r.height * 0.52 + 0.1, 0);
      curb.rotation.x = slopeAngle;
      rampGroup.add(curb);
    }

    group.add(rampGroup);
  }

  return group;
}

function buildBasecampOutpost(
  textures: ProceduralTextureSet,
  nightGlowMaterials: THREE.MeshStandardMaterial[]
): { group: THREE.Group; beaconMat: THREE.MeshStandardMaterial } {
  const group = new THREE.Group();
  const ox = -22;
  const oz = 14;
  const oy = getGroundHeight(ox, oz);
  group.position.set(ox, oy, oz);
  group.rotation.y = 0.28;

  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x34383a,
    roughness: 0.45,
    metalness: 0.78,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0x5d4433,
    roughness: 0.72,
    metalness: 0.35,
  });
  const concreteMat = new THREE.MeshStandardMaterial({
    color: 0x6b6962,
    roughness: 0.92,
    metalness: 0.05,
  });
  const tankMat = new THREE.MeshStandardMaterial({
    color: 0xb83e26,
    roughness: 0.42,
    metalness: 0.48,
  });
  const whiteMat = new THREE.MeshStandardMaterial({
    color: 0xe6e2d8,
    roughness: 0.65,
    metalness: 0.12,
  });
  const lampMat = new THREE.MeshStandardMaterial({
    color: 0xfff0c4,
    emissive: 0xffb24c,
    emissiveIntensity: 0.3,
    roughness: 0.2,
  });
  nightGlowMaterials.push(lampMat);

  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xff3b26,
    emissive: 0xff2b18,
    emissiveIntensity: 1.5,
    roughness: 0.2,
  });

  // Concrete garage pad
  const pad = new THREE.Mesh(new THREE.BoxGeometry(11.5, 0.28, 8.2), concreteMat);
  pad.position.set(0, 0.1, 0);
  pad.receiveShadow = true;
  group.add(pad);

  // Open steel service bay shelter (6 columns + pitched corrugated roof)
  const colGeo = new THREE.BoxGeometry(0.26, 4.4, 0.26);
  for (const cx of [-5.2, 0, 5.2]) {
    for (const cz of [-3.6, 3.6]) {
      const col = new THREE.Mesh(colGeo, steelMat);
      col.position.set(cx, 2.25, cz);
      col.castShadow = true;
      group.add(col);
    }
  }
  const roof = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.24, 8.8), roofMat);
  roof.position.set(0, 4.55, 0);
  roof.rotation.x = 0.08;
  roof.castShadow = true;
  roof.receiveShadow = true;
  group.add(roof);

  // Warm overhead work lights under shelter roof
  for (const lx of [-3.0, 3.0]) {
    const bulb = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.12, 0.35), lampMat);
    bulb.position.set(lx, 4.3, 0);
    group.add(bulb);
  }

  // Twin industrial diesel fuel tanks beside garage
  const tankGeo = new THREE.CylinderGeometry(1.05, 1.05, 4.2, 14);
  tankGeo.rotateZ(Math.PI / 2);
  for (let i = 0; i < 2; i++) {
    const tank = new THREE.Mesh(tankGeo, i === 0 ? tankMat : whiteMat);
    tank.position.set(8.4, 1.35, -1.6 + i * 2.8);
    tank.castShadow = true;
    tank.receiveShadow = true;
    group.add(tank);
  }

  // Tall red and white radio tower landmark
  const towerGroup = new THREE.Group();
  towerGroup.position.set(-8.6, 0, -4.4);
  const segH = 4.2;
  for (let s = 0; s < 6; s++) {
    const radiusTop = Math.max(0.28, 1.35 - (s + 1) * 0.17);
    const radiusBot = Math.max(0.32, 1.35 - s * 0.17);
    const seg = new THREE.Mesh(
      new THREE.CylinderGeometry(radiusTop, radiusBot, segH, 4, 1, true),
      s % 2 === 0 ? tankMat : whiteMat
    );
    seg.position.y = segH * 0.5 + s * segH;
    seg.castShadow = true;
    towerGroup.add(seg);
  }
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.12, 4.5, 6), steelMat);
  antenna.position.y = 6 * segH + 2.2;
  towerGroup.add(antenna);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.34, 10, 10), beaconMat);
  beacon.position.y = 6 * segH + 4.5;
  towerGroup.add(beacon);
  group.add(towerGroup);

  // Wooden fuel station sign beam using procedural wood texture
  const woodSign = new THREE.Mesh(
    new THREE.BoxGeometry(5.8, 0.72, 0.2),
    new THREE.MeshStandardMaterial({ map: textures.woodAlbedo, roughness: 0.8 })
  );
  woodSign.position.set(0, 4.15, -4.45);
  group.add(woodSign);

  return { group, beaconMat };
}

function buildWaterSurface(): { mesh: THREE.Mesh; material: THREE.ShaderMaterial } {
  const geo = new THREE.PlaneGeometry(WORLD_HALF_SIZE * 1.92, WORLD_HALF_SIZE * 1.92, 1, 1);
  geo.rotateX(-Math.PI / 2);

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.5, 0.6, 0.4).normalize() },
      uSunColor: { value: new THREE.Color(0xfff1d2) },
      uSkyColor: { value: new THREE.Color(0x6e98ba) },
      uDeepColor: { value: new THREE.Color(0x1b2d28) },
      uFogColor: { value: new THREE.Color(0x9fb5c2) },
      uFogDensity: { value: 0.0032 },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyColor;
      uniform vec3 uDeepColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec3 vWorldPos;

      void main() {
        vec2 p = vWorldPos.xz;
        float w1 = sin(p.x * 0.55 + uTime * 1.45 + cos(p.y * 0.35)) * 0.5;
        float w2 = cos(p.y * 0.72 - uTime * 1.15 + sin(p.x * 0.42)) * 0.5;
        vec3 normal = normalize(vec3((w1 + w2) * 0.08, 1.0, (w2 - w1) * 0.08));

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(dot(viewDir, normal), 0.0), 3.0);
        vec3 col = mix(uDeepColor, uSkyColor * 0.85, clamp(0.18 + fresnel * 0.72, 0.0, 1.0));

        vec3 halfVec = normalize(uSunDir + viewDir);
        float spec = pow(max(dot(normal, halfVec), 0.0), 64.0) * 0.9;
        col += uSunColor * spec;

        float dist = length(cameraPosition - vWorldPos);
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(col, 0.78);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, material);
  mesh.position.y = WATER_LEVEL;
  return { mesh, material };
}

function buildNightSky(): { stars: THREE.Points; starMat: THREE.PointsMaterial; moon: THREE.Mesh } {
  const starCount = 850;
  const positions = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(0.12 + Math.random() * 0.88); // upper hemisphere only
    const r = 460;
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.cos(phi);
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const starMat = new THREE.PointsMaterial({
    color: 0xe8eef8,
    size: 2.2,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
  });
  const stars = new THREE.Points(starGeo, starMat);
  stars.frustumCulled = false;

  const moonMat = new THREE.MeshBasicMaterial({
    color: 0xe6ecf5,
    transparent: true,
    opacity: 0,
    fog: false,
  });
  const moon = new THREE.Mesh(new THREE.SphereGeometry(14, 16, 16), moonMat);
  moon.position.set(-180, 210, -240);

  return { stars, starMat, moon };
}

function buildDynamicPropMeshes(textures: ProceduralTextureSet): Map<string, THREE.Mesh> {
  const map = new Map<string, THREE.Mesh>();
  const barrelGeo = new THREE.CylinderGeometry(0.38, 0.38, 1.16, 14);
  const crateGeo = new THREE.BoxGeometry(1.04, 1.08, 1.04);

  for (const p of DYNAMIC_PROP_SPAWNS) {
    const gy = getGroundHeight(p.x, p.z);
    const halfH = p.kind === 'barrel' ? 0.58 : 0.54;
    const mat =
      p.kind === 'barrel'
        ? new THREE.MeshStandardMaterial({
            color: p.color,
            roughness: 0.42,
            metalness: 0.58,
            bumpMap: textures.metalBump,
            bumpScale: 0.015,
          })
        : new THREE.MeshStandardMaterial({
            color: p.color,
            map: textures.woodAlbedo,
            bumpMap: textures.woodBump,
            bumpScale: 0.04,
            roughness: 0.85,
            metalness: 0.05,
          });
    const mesh = new THREE.Mesh(p.kind === 'barrel' ? barrelGeo : crateGeo, mat);
    mesh.position.set(p.x, gy + halfH + 0.04, p.z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    map.set(p.id, mesh);
  }
  return map;
}

function buildInstancedEnvironment(): THREE.Group {
  const envGroup = new THREE.Group();
  const obstacles = getWorldObstacles();

  const trees = obstacles.filter((o) => o.kind === 'tree');
  const rocks = obstacles.filter((o) => o.kind === 'rock');
  const mesas = obstacles.filter((o) => o.kind === 'mesa');

  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();

  // 1. Composite Instanced Pine Trees
  if (trees.length > 0) {
    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.34, 3.2, 7);
    trunkGeo.translate(0, 1.6, 0);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x453222, roughness: 0.92, metalness: 0.02 });
    const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, trees.length);
    trunkInst.castShadow = true;
    trunkInst.receiveShadow = true;

    const foliageMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.9,
      metalness: 0.02,
      envMapIntensity: 0.2,
      flatShading: true,
    });

    const tier1Geo = new THREE.ConeGeometry(2.35, 3.4, 7);
    tier1Geo.translate(0, 3.6, 0);
    const tier2Geo = new THREE.ConeGeometry(1.85, 3.1, 7);
    tier2Geo.translate(0, 5.5, 0);
    const tier3Geo = new THREE.ConeGeometry(1.18, 2.7, 7);
    tier3Geo.translate(0, 7.2, 0);

    const t1Inst = new THREE.InstancedMesh(tier1Geo, foliageMat, trees.length);
    const t2Inst = new THREE.InstancedMesh(tier2Geo, foliageMat, trees.length);
    const t3Inst = new THREE.InstancedMesh(tier3Geo, foliageMat, trees.length);
    t1Inst.castShadow = true;
    t2Inst.castShadow = true;
    t3Inst.castShadow = true;

    trees.forEach((tree, i) => {
      dummy.position.set(tree.x, tree.y - 0.15, tree.z);
      dummy.rotation.set(0, tree.rotationY, 0);
      dummy.scale.set(tree.scale, tree.scale * (0.92 + tree.tint * 0.22), tree.scale);
      dummy.updateMatrix();

      trunkInst.setMatrixAt(i, dummy.matrix);
      t1Inst.setMatrixAt(i, dummy.matrix);
      t2Inst.setMatrixAt(i, dummy.matrix);
      t3Inst.setMatrixAt(i, dummy.matrix);

      if (tree.biome === 'swamp') {
        tmpColor.setRGB(
          0.18 + tree.tint * 0.05,
          0.23 + tree.tint * 0.06,
          0.14,
          THREE.SRGBColorSpace
        );
      } else {
        tmpColor.setRGB(
          0.11 + tree.tint * 0.07,
          0.23 + tree.tint * 0.09,
          0.11 + tree.tint * 0.05,
          THREE.SRGBColorSpace
        );
      }
      t1Inst.setColorAt(i, tmpColor);
      t2Inst.setColorAt(i, tmpColor);
      t3Inst.setColorAt(i, tmpColor);
    });

    [trunkInst, t1Inst, t2Inst, t3Inst].forEach((inst) => {
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.computeBoundingSphere();
      envGroup.add(inst);
    });
  }

  // 2. Sculpted Instanced Boulders
  if (rocks.length > 0) {
    const rockGeo = new THREE.DodecahedronGeometry(1.15, 1);
    const rPos = rockGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < rPos.count; i++) {
      const vx = rPos.getX(i);
      const vy = rPos.getY(i);
      const vz = rPos.getZ(i);
      const n = 0.84 + 0.28 * Math.sin(vx * 2.7 + vy * 1.9) * Math.cos(vz * 2.3);
      rPos.setXYZ(i, vx * n, vy * n * 0.76, vz * n);
    }
    rockGeo.computeVertexNormals();

    const rockMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.9,
      metalness: 0.04,
      envMapIntensity: 0.25,
      flatShading: true,
    });
    const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rocks.length);
    rockInst.castShadow = true;
    rockInst.receiveShadow = true;

    rocks.forEach((rock, i) => {
      dummy.position.set(rock.x, rock.y + rock.scale * 0.35, rock.z);
      dummy.rotation.set(rock.tint * 0.6, rock.rotationY, (1 - rock.tint) * 0.4);
      dummy.scale.set(rock.scale * 1.15, rock.scale * 0.85, rock.scale);
      dummy.updateMatrix();
      rockInst.setMatrixAt(i, dummy.matrix);

      if (rock.biome === 'desert') {
        tmpColor.setRGB(
          0.54 + rock.tint * 0.1,
          0.31 + rock.tint * 0.07,
          0.2,
          THREE.SRGBColorSpace
        );
      } else if (rock.biome === 'swamp') {
        tmpColor.setRGB(
          0.23 + rock.tint * 0.06,
          0.27 + rock.tint * 0.06,
          0.2,
          THREE.SRGBColorSpace
        );
      } else {
        const g = 0.31 + rock.tint * 0.13;
        tmpColor.setRGB(g, g * 0.98, g * 0.95, THREE.SRGBColorSpace);
      }
      rockInst.setColorAt(i, tmpColor);
    });
    rockInst.instanceMatrix.needsUpdate = true;
    if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
    rockInst.computeBoundingSphere();
    envGroup.add(rockInst);
  }

  // 3. Desert Sandstone Mesas
  if (mesas.length > 0) {
    const mesaMat = new THREE.MeshStandardMaterial({
      color: 0x9e5938,
      roughness: 0.9,
      metalness: 0.04,
      flatShading: true,
    });
    mesas.forEach((m) => {
      const mGroup = new THREE.Group();
      mGroup.position.set(m.x, m.y, m.z);
      mGroup.rotation.y = m.rotationY;

      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(m.scale * 0.78, m.scale * 1.12, m.scale * 1.1, 7),
        mesaMat
      );
      base.position.y = m.scale * 0.55;
      base.castShadow = true;
      base.receiveShadow = true;
      mGroup.add(base);

      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(m.scale * 0.68, m.scale * 0.74, m.scale * 0.75, 7),
        mesaMat
      );
      cap.position.y = m.scale * 1.42;
      cap.castShadow = true;
      mGroup.add(cap);

      envGroup.add(mGroup);
    });
  }

  // 4. Winch Anchor Timber Posts with Amber Reflective Band
  const postMat = new THREE.MeshStandardMaterial({ color: 0x4d3826, roughness: 0.88 });
  const bandMat = new THREE.MeshStandardMaterial({
    color: 0xe2922c,
    emissive: 0xe2922c,
    emissiveIntensity: 0.35,
    roughness: 0.4,
  });
  const postGeo = new THREE.CylinderGeometry(0.18, 0.22, 2.2, 8);
  const bandGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.28, 8);

  WINCH_ANCHORS.forEach((anchor) => {
    const g = new THREE.Group();
    const gy = getGroundHeight(anchor.x, anchor.z);
    g.position.set(anchor.x, gy, anchor.z);
    const post = new THREE.Mesh(postGeo, postMat);
    post.position.y = 0.95;
    post.castShadow = true;
    g.add(post);
    const band = new THREE.Mesh(bandGeo, bandMat);
    band.position.y = 1.65;
    g.add(band);
    envGroup.add(g);
  });

  // 5. Basecamp Trailhead Arch & Signpost Landmark near (-14, -18)
  const archGroup = new THREE.Group();
  const archY = getGroundHeight(-14, -18);
  archGroup.position.set(-14, archY, -18);
  const poleGeo = new THREE.CylinderGeometry(0.16, 0.18, 5.2, 8);
  const beamGeo = new THREE.BoxGeometry(8.6, 0.42, 0.32);
  const poleL = new THREE.Mesh(poleGeo, postMat);
  poleL.position.set(-4.1, 2.5, 0);
  poleL.castShadow = true;
  const poleR = new THREE.Mesh(poleGeo, postMat);
  poleR.position.set(4.1, 2.5, 0);
  poleR.castShadow = true;
  const cross = new THREE.Mesh(beamGeo, postMat);
  cross.position.set(0, 4.9, 0);
  cross.castShadow = true;
  const signStripe = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.16, 0.36), bandMat);
  signStripe.position.set(0, 4.9, 0);
  archGroup.add(poleL, poleR, cross, signStripe);
  envGroup.add(archGroup);

  // 6. Speedway Start Banner Arch heading East toward Desert Salt Flats (52, 20)
  const speedArch = new THREE.Group();
  const sy = getGroundHeight(52, 20);
  speedArch.position.set(52, sy, 20);
  speedArch.rotation.y = -1.2;
  const sPoleL = new THREE.Mesh(poleGeo, postMat);
  sPoleL.position.set(-5.8, 2.5, 0);
  const sPoleR = new THREE.Mesh(poleGeo, postMat);
  sPoleR.position.set(5.8, 2.5, 0);
  const sCross = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.48, 0.32), postMat);
  sCross.position.set(0, 4.9, 0);
  const sStripe = new THREE.Mesh(new THREE.BoxGeometry(10.6, 0.2, 0.36), bandMat);
  sStripe.position.set(0, 4.9, 0);
  speedArch.add(sPoleL, sPoleR, sCross, sStripe);
  envGroup.add(speedArch);

  return envGroup;
}

function buildCheckpointBeacon(): THREE.Group {
  const g = new THREE.Group();
  const ringGeo = new THREE.TorusGeometry(4.4, 0.16, 8, 28);
  ringGeo.rotateX(Math.PI / 2);
  const ringMat = new THREE.MeshStandardMaterial({
    color: 0xe2922c,
    emissive: 0xe2922c,
    emissiveIntensity: 1.4,
    roughness: 0.3,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = 0.45;
  g.add(ring);

  const beamGeo = new THREE.CylinderGeometry(0.65, 3.8, 24, 14, 1, true);
  beamGeo.translate(0, 12, 0);
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xf4a83a,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  g.add(new THREE.Mesh(beamGeo, beamMat));
  g.visible = false;
  return g;
}

function buildExtractionPad(): THREE.Group {
  const g = new THREE.Group();
  const y = getGroundHeight(RECOVERY_EXTRACTION_PAD.x, RECOVERY_EXTRACTION_PAD.z);
  g.position.set(RECOVERY_EXTRACTION_PAD.x, y + 0.08, RECOVERY_EXTRACTION_PAD.z);

  const ringGeo = new THREE.RingGeometry(
    RECOVERY_EXTRACTION_PAD.radius - 0.6,
    RECOVERY_EXTRACTION_PAD.radius,
    32
  );
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x4ca66b,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  g.add(new THREE.Mesh(ringGeo, ringMat));
  g.visible = false;
  return g;
}

function buildRainSystem(): THREE.Points {
  const count = 900;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() - 0.5) * 65;
    positions[i * 3 + 1] = Math.random() * 28;
    positions[i * 3 + 2] = (Math.random() - 0.5) * 65;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({
    color: 0xcbd9e6,
    size: 0.22,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.visible = false;
  return pts;
}

export function createWorldVisuals(
  scene: THREE.Scene,
  textures: ProceduralTextureSet,
  isSoftwareGl: boolean
): WorldVisuals {
  const group = new THREE.Group();
  scene.add(group);

  const sky = new Sky();
  sky.scale.setScalar(1200);
  scene.add(sky);

  const fog = new THREE.FogExp2(0x9fb5c2, 0.0028);
  scene.fog = fog;
  scene.background = new THREE.Color(0x9fb5c2);

  const sunLight = new THREE.DirectionalLight(0xfff1d8, 2.3);
  sunLight.position.set(60, 85, 45);
  sunLight.castShadow = !isSoftwareGl;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 5;
  sunLight.shadow.camera.far = 220;
  const d = 62;
  sunLight.shadow.camera.left = -d;
  sunLight.shadow.camera.right = d;
  sunLight.shadow.camera.top = d;
  sunLight.shadow.camera.bottom = -d;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.03;
  scene.add(sunLight);
  scene.add(sunLight.target);

  const hemiLight = new THREE.HemisphereLight(0x88b4d8, 0x5c4732, 0.85);
  scene.add(hemiLight);

  const nightGlowMaterials: THREE.MeshStandardMaterial[] = [];

  const terrainChunks = buildTerrainChunks(textures);
  const bridge = buildWoodenBridge(textures, nightGlowMaterials);
  const jumpRamps = buildJumpRamps(textures);
  const outpost = buildBasecampOutpost(textures, nightGlowMaterials);
  const water = buildWaterSurface();
  const nightSky = buildNightSky();
  const envObjects = buildInstancedEnvironment();
  const dynamicPropMeshes = buildDynamicPropMeshes(textures);
  const checkpointBeacon = buildCheckpointBeacon();
  const extractionPad = buildExtractionPad();
  const rainPoints = buildRainSystem();

  group.add(
    terrainChunks,
    bridge,
    jumpRamps,
    outpost.group,
    water.mesh,
    nightSky.stars,
    nightSky.moon,
    envObjects,
    checkpointBeacon,
    extractionPad,
    rainPoints
  );
  for (const propMesh of dynamicPropMeshes.values()) {
    group.add(propMesh);
  }

  const sunVec = new THREE.Vector3();
  const skyColor = new THREE.Color();
  const sunColor = new THREE.Color();
  const fogColor = new THREE.Color();

  const syncDynamicProps = (transforms: DynamicPropTransform[]) => {
    for (let i = 0; i < transforms.length; i++) {
      const t = transforms[i];
      const mesh = dynamicPropMeshes.get(t.id);
      if (!mesh) continue;
      mesh.position.set(t.x, t.y, t.z);
      mesh.quaternion.set(t.qx, t.qy, t.qz, t.qw);
    }
  };

  const updateEnvironment = (
    timeOfDay: number,
    weather: WeatherType,
    playerX: number,
    playerZ: number,
    elapsed: number,
    dt: number,
    quality: GraphicsQuality,
    softGl: boolean
  ) => {
    const dayAngle = ((timeOfDay - 6) / 24) * Math.PI * 2;
    const elevation = Math.sin(dayAngle);
    const azimuth = Math.cos(dayAngle);

    const clampedElev = Math.max(-0.22, elevation);
    sunVec.set(azimuth * 0.72, clampedElev, 0.55).normalize();

    const skyUniforms = sky.material.uniforms;
    skyUniforms['sunPosition'].value.copy(sunVec);
    skyUniforms['turbidity'].value = weather === 'rain' ? 12 : weather === 'overcast' ? 9 : 4.2;
    skyUniforms['rayleigh'].value = weather === 'clear' ? 1.85 : 0.75;
    skyUniforms['mieCoefficient'].value = 0.005;
    skyUniforms['mieDirectionalG'].value = 0.82;

    const daylight = THREE.MathUtils.clamp((elevation + 0.14) / 0.55, 0, 1);
    const golden = Math.max(0, 1 - Math.abs(THREE.MathUtils.clamp(elevation, -0.05, 0.45) - 0.14) / 0.34);
    const nightness = THREE.MathUtils.clamp(1 - daylight * 1.45, 0, 1);
    const weatherDim = weather === 'rain' ? 0.52 : weather === 'overcast' ? 0.72 : 1.0;

    if (daylight > 0.05) {
      sunColor.setRGB(
        1.0,
        THREE.MathUtils.lerp(0.66, 0.94, THREE.MathUtils.clamp(1 - golden * 0.72, 0, 1)),
        THREE.MathUtils.lerp(0.45, 0.85, THREE.MathUtils.clamp(1 - golden * 0.82, 0, 1))
      );
      sunLight.intensity = (0.3 + daylight * 1.55) * weatherDim;
    } else {
      sunColor.setHex(0x6c88b2);
      sunLight.intensity = 0.42;
    }
    sunLight.color.copy(sunColor);

    sunLight.position.set(
      playerX + sunVec.x * 80,
      Math.max(18, sunVec.y * 100),
      playerZ + sunVec.z * 80
    );
    sunLight.target.position.set(playerX, 0, playerZ);
    sunLight.castShadow = !softGl && quality !== 'low';

    if (weather === 'rain') {
      skyColor.setRGB(
        THREE.MathUtils.lerp(0.06, 0.34, daylight),
        THREE.MathUtils.lerp(0.08, 0.4, daylight),
        THREE.MathUtils.lerp(0.14, 0.45, daylight),
        THREE.SRGBColorSpace
      );
      fogColor.copy(skyColor);
      fog.density = 0.0058;
    } else if (weather === 'overcast') {
      skyColor.setRGB(
        THREE.MathUtils.lerp(0.07, 0.5, daylight),
        THREE.MathUtils.lerp(0.09, 0.55, daylight),
        THREE.MathUtils.lerp(0.15, 0.59, daylight),
        THREE.SRGBColorSpace
      );
      fogColor.copy(skyColor);
      fog.density = 0.0038;
    } else {
      skyColor.setRGB(
        THREE.MathUtils.lerp(0.05, 0.52, daylight) + golden * 0.18 * Math.max(0.25, daylight),
        THREE.MathUtils.lerp(0.08, 0.63, daylight) + golden * 0.07 * Math.max(0.25, daylight),
        THREE.MathUtils.lerp(0.15, 0.74, daylight),
        THREE.SRGBColorSpace
      );
      fogColor.copy(skyColor);
      fog.density = quality === 'low' ? 0.0038 : 0.00165;
    }

    hemiLight.color.copy(skyColor);
    hemiLight.intensity = (0.26 + daylight * 0.5) * (weather === 'rain' ? 0.78 : 1.0);
    fog.color.copy(fogColor);
    (scene.background as THREE.Color).copy(fogColor);

    // Night starfield & moon fade in smoothly at dusk/night
    const starVis = weather === 'clear' ? nightness : nightness * 0.2;
    nightSky.stars.visible = starVis > 0.02;
    nightSky.starMat.opacity = starVis * 0.92;
    nightSky.stars.position.set(playerX, 0, playerZ);
    nightSky.moon.visible = starVis > 0.05;
    (nightSky.moon.material as THREE.MeshBasicMaterial).opacity = starVis * 0.88;
    nightSky.moon.position.set(playerX - 180, 210, playerZ - 240);

    // Outpost & bridge lanterns brighten warmly at dusk and night
    const lanternIntensity = 0.25 + nightness * 2.8;
    for (let i = 0; i < nightGlowMaterials.length; i++) {
      nightGlowMaterials[i].emissiveIntensity = lanternIntensity;
    }
    // Radio tower aviation strobe blink
    outpost.beaconMat.emissiveIntensity = Math.sin(elapsed * 3.8) > 0.15 ? 2.6 : 0.35;

    // Sync water shader uniforms
    water.material.uniforms.uTime.value = elapsed;
    water.material.uniforms.uSunDir.value.copy(sunVec);
    water.material.uniforms.uSunColor.value.copy(sunColor);
    water.material.uniforms.uSkyColor.value.copy(skyColor);
    water.material.uniforms.uFogColor.value.copy(fogColor);
    water.material.uniforms.uFogDensity.value = fog.density;

    // Animate rain streaks around player
    rainPoints.visible = weather === 'rain';
    if (rainPoints.visible) {
      rainPoints.position.set(playerX, 0, playerZ);
      const pos = rainPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        let ry = pos.getY(i) - dt * 26;
        if (ry < -1) ry = 26;
        pos.setY(i, ry);
      }
      pos.needsUpdate = true;
    }

    if (checkpointBeacon.visible) {
      checkpointBeacon.rotation.y = elapsed * 0.9;
    }
  };

  const dispose = () => {
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
        obj.geometry?.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material?.dispose();
      }
    });
    sky.geometry.dispose();
    sky.material.dispose();
    sunLight.shadow.dispose();
    scene.remove(group);
    scene.remove(sky);
    scene.remove(sunLight);
    scene.remove(sunLight.target);
    scene.remove(hemiLight);
  };

  return {
    group,
    sky,
    sunLight,
    hemiLight,
    fog,
    waterMaterial: water.material,
    checkpointBeacon,
    extractionPad,
    rainPoints,
    syncDynamicProps,
    updateEnvironment,
    dispose,
  };
}
