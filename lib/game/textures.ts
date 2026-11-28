import * as THREE from 'three';

export interface ProceduralTextureSet {
  terrainAlbedo: THREE.CanvasTexture;
  terrainBump: THREE.CanvasTexture;
  terrainRoughness: THREE.CanvasTexture;
  tireTreadBump: THREE.CanvasTexture;
  woodAlbedo: THREE.CanvasTexture;
  woodBump: THREE.CanvasTexture;
  metalBump: THREE.CanvasTexture;
  contactShadow: THREE.CanvasTexture;
  particleSoft: THREE.CanvasTexture;
  tireTrack: THREE.CanvasTexture;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

export function createProceduralTextures(maxAnisotropy: number): ProceduralTextureSet {
  // 1. Terrain micro-detail albedo, bump & roughness maps (tileable)
  const [taCanvas, taCtx] = makeCanvas(256, 256);
  const taImg = taCtx.createImageData(256, 256);
  const [tbCanvas, tbCtx] = makeCanvas(256, 256);
  const tbImg = tbCtx.createImageData(256, 256);
  const [trCanvas, trCtx] = makeCanvas(256, 256);
  const trImg = trCtx.createImageData(256, 256);

  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      // Seamless periodic organic soil/pebble/rock grain
      const u = (x / 256) * Math.PI * 2;
      const v = (y / 256) * Math.PI * 2;
      const wave =
        Math.sin(u * 3 + Math.cos(v * 2)) * 0.28 +
        Math.cos(v * 5 - Math.sin(u * 4)) * 0.22 +
        Math.sin((u + v) * 9) * 0.14;
      const hash = ((Math.imul(x * 73856093, 1) ^ Math.imul(y * 19349663, 1)) >>> 0) % 255;
      const grain = (hash / 255 - 0.5) * 0.6;
      const pebble = hash > 236 ? 0.22 : hash < 18 ? -0.24 : 0;

      const val = Math.max(0, Math.min(255, Math.round((0.5 + wave * 0.35 + grain + pebble) * 255)));
      const albVal = Math.max(150, Math.min(255, Math.round(216 + wave * 28 + grain * 34 + pebble * 52)));
      const roughVal = Math.max(155, Math.min(252, Math.round(218 + wave * 20 + grain * 26)));

      const idx = (y * 256 + x) * 4;
      taImg.data[idx] = albVal;
      taImg.data[idx + 1] = Math.max(145, albVal - 4);
      taImg.data[idx + 2] = Math.max(140, albVal - 9);
      taImg.data[idx + 3] = 255;

      tbImg.data[idx] = val;
      tbImg.data[idx + 1] = val;
      tbImg.data[idx + 2] = val;
      tbImg.data[idx + 3] = 255;

      trImg.data[idx] = roughVal;
      trImg.data[idx + 1] = roughVal;
      trImg.data[idx + 2] = roughVal;
      trImg.data[idx + 3] = 255;
    }
  }
  taCtx.putImageData(taImg, 0, 0);
  tbCtx.putImageData(tbImg, 0, 0);
  trCtx.putImageData(trImg, 0, 0);

  const terrainAlbedo = new THREE.CanvasTexture(taCanvas);
  terrainAlbedo.colorSpace = THREE.SRGBColorSpace;
  terrainAlbedo.wrapS = THREE.RepeatWrapping;
  terrainAlbedo.wrapT = THREE.RepeatWrapping;
  terrainAlbedo.repeat.set(14, 14);
  terrainAlbedo.anisotropy = Math.min(8, maxAnisotropy);

  const terrainBump = new THREE.CanvasTexture(tbCanvas);
  terrainBump.wrapS = THREE.RepeatWrapping;
  terrainBump.wrapT = THREE.RepeatWrapping;
  terrainBump.repeat.set(14, 14);
  terrainBump.anisotropy = Math.min(8, maxAnisotropy);

  const terrainRoughness = new THREE.CanvasTexture(trCanvas);
  terrainRoughness.wrapS = THREE.RepeatWrapping;
  terrainRoughness.wrapT = THREE.RepeatWrapping;
  terrainRoughness.repeat.set(14, 14);

  // 2. Off-road mud-terrain knobby tire tread bump map
  const [tireCanvas, tireCtx] = makeCanvas(256, 256);
  tireCtx.fillStyle = '#383838';
  tireCtx.fillRect(0, 0, 256, 256);
  tireCtx.fillStyle = '#e8e8e8';
  for (let row = 0; row < 16; row++) {
    const y = row * 16;
    // Staggered chevron mud lugs
    tireCtx.fillRect(10, y + 2, 68, 10);
    tireCtx.fillRect(92, y + 6, 72, 9);
    tireCtx.fillRect(178, y + 2, 68, 10);
  }
  const tireTreadBump = new THREE.CanvasTexture(tireCanvas);
  tireTreadBump.wrapS = THREE.RepeatWrapping;
  tireTreadBump.wrapT = THREE.RepeatWrapping;
  tireTreadBump.repeat.set(1, 3);
  tireTreadBump.anisotropy = Math.min(4, maxAnisotropy);

  // 3. Weathered timber wood plank albedo + bump for bridge
  const [wCanvas, wCtx] = makeCanvas(256, 256);
  const [wbCanvas, wbCtx] = makeCanvas(256, 256);
  wCtx.fillStyle = '#6c5037';
  wCtx.fillRect(0, 0, 256, 256);
  wbCtx.fillStyle = '#888888';
  wbCtx.fillRect(0, 0, 256, 256);

  for (let p = 0; p < 8; p++) {
    const py = p * 32;
    const tone = 88 + ((p * 29) % 24);
    wCtx.fillStyle = `rgb(${tone + 18}, ${tone - 6}, ${tone - 30})`;
    wCtx.fillRect(0, py + 2, 256, 29);
    // Plank seam
    wCtx.fillStyle = '#2d2015';
    wCtx.fillRect(0, py, 256, 2);
    wbCtx.fillStyle = '#202020';
    wbCtx.fillRect(0, py, 256, 3);
    // Grain streaks
    for (let g = 0; g < 18; g++) {
      const gy = py + 4 + ((g * 7 + p * 3) % 24);
      wCtx.fillStyle = g % 2 === 0 ? 'rgba(35,20,10,0.18)' : 'rgba(210,175,135,0.12)';
      wCtx.fillRect(0, gy, 256, 1.5);
      wbCtx.fillStyle = g % 2 === 0 ? '#686868' : '#a8a8a8';
      wbCtx.fillRect(0, gy, 256, 1.5);
    }
  }
  const woodAlbedo = new THREE.CanvasTexture(wCanvas);
  woodAlbedo.colorSpace = THREE.SRGBColorSpace;
  woodAlbedo.wrapS = THREE.RepeatWrapping;
  woodAlbedo.wrapT = THREE.RepeatWrapping;
  woodAlbedo.repeat.set(2, 6);
  woodAlbedo.anisotropy = Math.min(8, maxAnisotropy);

  const woodBump = new THREE.CanvasTexture(wbCanvas);
  woodBump.wrapS = THREE.RepeatWrapping;
  woodBump.wrapT = THREE.RepeatWrapping;
  woodBump.repeat.set(2, 6);

  // 4. Diamond-plate / brushed steel bumper bump
  const [mCanvas, mCtx] = makeCanvas(128, 128);
  mCtx.fillStyle = '#707070';
  mCtx.fillRect(0, 0, 128, 128);
  mCtx.strokeStyle = '#c8c8c8';
  mCtx.lineWidth = 2;
  for (let y = 0; y < 128; y += 16) {
    for (let x = 0; x < 128; x += 16) {
      mCtx.beginPath();
      mCtx.moveTo(x + 4, y + 4);
      mCtx.lineTo(x + 10, y + 10);
      mCtx.stroke();
    }
  }
  const metalBump = new THREE.CanvasTexture(mCanvas);
  metalBump.wrapS = THREE.RepeatWrapping;
  metalBump.wrapT = THREE.RepeatWrapping;
  metalBump.repeat.set(4, 2);

  // 5. Soft radial contact shadow disc
  const [csCanvas, csCtx] = makeCanvas(128, 128);
  const csGrad = csCtx.createRadialGradient(64, 64, 14, 64, 64, 62);
  csGrad.addColorStop(0, 'rgba(8, 10, 8, 0.78)');
  csGrad.addColorStop(0.55, 'rgba(8, 10, 8, 0.42)');
  csGrad.addColorStop(1, 'rgba(8, 10, 8, 0.0)');
  csCtx.fillStyle = csGrad;
  csCtx.fillRect(0, 0, 128, 128);
  const contactShadow = new THREE.CanvasTexture(csCanvas);

  // 6. Soft particle puff sprite
  const [pCanvas, pCtx] = makeCanvas(64, 64);
  const pGrad = pCtx.createRadialGradient(32, 32, 4, 32, 32, 30);
  pGrad.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
  pGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.45)');
  pGrad.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
  pCtx.fillStyle = pGrad;
  pCtx.fillRect(0, 0, 64, 64);
  const particleSoft = new THREE.CanvasTexture(pCanvas);

  // 7. Tire track imprint texture
  const [ttCanvas, ttCtx] = makeCanvas(64, 128);
  ttCtx.clearRect(0, 0, 64, 128);
  ttCtx.fillStyle = 'rgba(28, 22, 16, 0.65)';
  for (let y = 4; y < 124; y += 16) {
    ttCtx.fillRect(6, y, 22, 8);
    ttCtx.fillRect(36, y + 4, 22, 8);
  }
  const tireTrack = new THREE.CanvasTexture(ttCanvas);

  return {
    terrainAlbedo,
    terrainBump,
    terrainRoughness,
    tireTreadBump,
    woodAlbedo,
    woodBump,
    metalBump,
    contactShadow,
    particleSoft,
    tireTrack,
  };
}

export function createNameplateTexture(label: string): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 64);
  ctx.fillStyle = 'rgba(17, 20, 17, 0.84)';
  ctx.fillRect(8, 12, 240, 40);
  ctx.strokeStyle = 'rgba(226, 146, 44, 0.9)';
  ctx.lineWidth = 2;
  ctx.strokeRect(8, 12, 240, 40);
  ctx.fillStyle = '#f2efe8';
  ctx.font = 'bold 22px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label.slice(0, 16), 128, 33);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
