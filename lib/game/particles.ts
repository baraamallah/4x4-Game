import * as THREE from 'three';
import type { SurfaceMaterial, VehiclePhysicsState } from './types';
import { getTerrainHeight, getTerrainNormal } from './terrain';
import type { ProceduralTextureSet } from './textures';

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  baseScale: number;
}

const MAX_PARTICLES = 180;
const MAX_TRACKS = 140;

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _up = new THREE.Vector3(0, 1, 0);
const _normal = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _yawQuat = new THREE.Quaternion();

export class OffroadEffectsSystem {
  private particleMesh: THREE.InstancedMesh;
  private particles: ParticleSlot[] = [];
  private particleCursor = 0;

  private trackMesh: THREE.InstancedMesh;
  private trackCursor = 0;
  private lastTrackPos: [number, number][] = [
    [999, 999],
    [999, 999],
    [999, 999],
    [999, 999],
  ];
  private spawnTimer = 0;

  constructor(scene: THREE.Scene, textures: ProceduralTextureSet) {
    // Pooled dust / mud / water splash puffs
    const pGeo = new THREE.IcosahedronGeometry(0.32, 0);
    const pMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.95,
      metalness: 0.0,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    this.particleMesh = new THREE.InstancedMesh(pGeo, pMat, MAX_PARTICLES);
    this.particleMesh.frustumCulled = false;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: -999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        maxAge: 1,
        baseScale: 1,
      });
      _dummy.position.set(0, -999, 0);
      _dummy.scale.setScalar(0.001);
      _dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, _dummy.matrix);
      this.particleMesh.setColorAt(i, _color.setHex(0xb39a76));
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    scene.add(this.particleMesh);

    // Ring-buffered temporary tire track decals flush on terrain
    const tGeo = new THREE.PlaneGeometry(0.46, 0.95);
    tGeo.rotateX(-Math.PI / 2);
    const tMat = new THREE.MeshBasicMaterial({
      map: textures.tireTrack,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.trackMesh = new THREE.InstancedMesh(tGeo, tMat, MAX_TRACKS);
    this.trackMesh.frustumCulled = false;
    for (let i = 0; i < MAX_TRACKS; i++) {
      _dummy.position.set(0, -999, 0);
      _dummy.scale.setScalar(0.001);
      _dummy.updateMatrix();
      this.trackMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.trackMesh.instanceMatrix.needsUpdate = true;
    scene.add(this.trackMesh);
  }

  private emitParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    surface: SurfaceMaterial
  ): void {
    const idx = this.particleCursor;
    this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
    const p = this.particles[idx];
    p.active = true;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.age = 0;
    p.maxAge = surface === 'water' || surface === 'mud' ? 0.55 + Math.random() * 0.35 : 0.9 + Math.random() * 0.5;
    p.baseScale = surface === 'mud' ? 0.55 : surface === 'water' ? 0.85 : 0.95;

    if (surface === 'mud') _color.setHex(0x3a2a1c);
    else if (surface === 'water') _color.setHex(0xd6e6ec);
    else if (surface === 'sand') _color.setHex(0xc8a46c);
    else if (surface === 'rock') _color.setHex(0x8e8b84);
    else _color.setHex(0x9a8262);

    this.particleMesh.setColorAt(idx, _color);
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
  }

  private placeTrack(x: number, z: number, headingRad: number, surface: SurfaceMaterial): void {
    if (surface === 'rock' || surface === 'wood' || surface === 'water') return;
    const idx = this.trackCursor;
    this.trackCursor = (this.trackCursor + 1) % MAX_TRACKS;

    const gy = getTerrainHeight(x, z);
    const n = getTerrainNormal(x, z);
    _normal.set(n.nx, n.ny, n.nz);
    _quat.setFromUnitVectors(_up, _normal);
    _yawQuat.setFromAxisAngle(_up, -headingRad);
    _quat.multiply(_yawQuat);

    _dummy.position.set(x, gy + 0.035, z);
    _dummy.quaternion.copy(_quat);
    _dummy.scale.set(surface === 'mud' ? 1.25 : 1.0, 1, 1);
    _dummy.updateMatrix();
    this.trackMesh.setMatrixAt(idx, _dummy.matrix);
    this.trackMesh.instanceMatrix.needsUpdate = true;
  }

  public update(state: VehiclePhysicsState, headingRad: number, dt: number): void {
    this.spawnTimer += dt;
    const emitNow = this.spawnTimer >= 0.045;
    if (emitNow) this.spawnTimer = 0;

    // Emit particles & tracks per grounded wheel
    for (let i = 0; i < 4; i++) {
      const w = state.wheels[i];
      if (!w.grounded) continue;

      const wheelSpeed = Math.abs(w.angularVel * 0.52);
      const slipEnergy = Math.abs(w.slipRatio) * 8 + state.speedKmh * 0.14;

      if (emitNow && (wheelSpeed > 2.2 || slipEnergy > 2.5)) {
        const count = w.surface === 'mud' || w.surface === 'water' ? 2 : 1;
        for (let c = 0; c < count; c++) {
          this.emitParticle(
            w.worldX + (Math.random() - 0.5) * 0.3,
            w.worldY - 0.35,
            w.worldZ + (Math.random() - 0.5) * 0.3,
            -state.vx * 0.25 + (Math.random() - 0.5) * 2.1,
            1.2 + Math.random() * (w.surface === 'mud' || w.surface === 'water' ? 3.2 : 1.6),
            -state.vz * 0.25 + (Math.random() - 0.5) * 2.1,
            w.surface
          );
        }
      }

      // Drop temporary tire tracks every 0.85m traveled
      const [lx, lz] = this.lastTrackPos[i];
      if (Math.hypot(w.worldX - lx, w.worldZ - lz) >= 0.88) {
        this.lastTrackPos[i] = [w.worldX, w.worldZ];
        this.placeTrack(w.worldX, w.worldZ, headingRad + w.steerAngle, w.surface);
      }
    }

    // Advance active particles in-place (zero allocations)
    let dirty = false;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      dirty = true;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        _dummy.position.set(0, -999, 0);
        _dummy.scale.setScalar(0.001);
        _dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, _dummy.matrix);
        continue;
      }

      p.vy -= 3.6 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vx *= Math.exp(-2.2 * dt);
      p.vz *= Math.exp(-2.2 * dt);

      const t = p.age / p.maxAge;
      const scale = p.baseScale * (0.45 + t * 1.45) * (1 - t * 0.72);
      _dummy.position.set(p.x, p.y, p.z);
      _dummy.rotation.set(t * 2, t * 3, 0);
      _dummy.scale.setScalar(Math.max(0.01, scale));
      _dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, _dummy.matrix);
    }

    if (dirty) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose(scene: THREE.Scene): void {
    this.particleMesh.geometry.dispose();
    (this.particleMesh.material as THREE.Material).dispose();
    this.trackMesh.geometry.dispose();
    (this.trackMesh.material as THREE.Material).dispose();
    scene.remove(this.particleMesh);
    scene.remove(this.trackMesh);
  }
}
