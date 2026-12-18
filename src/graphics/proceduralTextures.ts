import * as THREE from 'three';

export interface PbrTextureSet {
  albedoMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

export interface ProceduralTextureLibrary {
  asphalt: PbrTextureSet;
  brushedMetal: PbrTextureSet;
  carbon: PbrTextureSet;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D context for procedural PBR texture');
  }
  return [canvas, ctx];
}

function configureTexture(
  canvas: HTMLCanvasElement,
  anisotropy: number,
  isColor: boolean,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Deep Charcoal Bitumen Asphalt (#1E2024 base) with high-frequency stone-chip aggregate noise,
 * darker twin tire-wear tracks in each lane, crisp painted white dashed lane dividers,
 * and solid yellow/white shoulder edge lines.
 */
function generateAsphaltPbr(anisotropy: number): PbrTextureSet {
  const w = 512;
  const h = 1024;
  const [albedoC, aCtx] = makeCanvas(w, h);
  const [roughC, rCtx] = makeCanvas(w, h);
  const [bumpC, bCtx] = makeCanvas(w, h);

  // Bitumen asphalt base (#383d46) so it stays readable under ACES Filmic dusk lighting
  aCtx.fillStyle = '#383d46';
  aCtx.fillRect(0, 0, w, h);

  rCtx.fillStyle = '#d4d4d4';
  rCtx.fillRect(0, 0, w, h);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, w, h);

  // Subtle darker twin tire-wear polish tracks in each lane
  const laneCenters = [w * 0.25, w * 0.5, w * 0.75];
  for (const lc of laneCenters) {
    for (const wheelOff of [-22, 22]) {
      const tx = lc + wheelOff;
      const trackGrad = aCtx.createLinearGradient(tx - 16, 0, tx + 16, 0);
      trackGrad.addColorStop(0, 'rgba(14, 16, 20, 0)');
      trackGrad.addColorStop(0.5, 'rgba(12, 14, 18, 0.34)');
      trackGrad.addColorStop(1, 'rgba(14, 16, 20, 0)');
      aCtx.fillStyle = trackGrad;
      aCtx.fillRect(tx - 16, 0, 32, h);

      // Slightly smoother specular sheen along worn tire tracks
      const roughGrad = rCtx.createLinearGradient(tx - 16, 0, tx + 16, 0);
      roughGrad.addColorStop(0, 'rgba(165, 165, 165, 0)');
      roughGrad.addColorStop(0.5, 'rgba(155, 155, 155, 0.42)');
      roughGrad.addColorStop(1, 'rgba(165, 165, 165, 0)');
      rCtx.fillStyle = roughGrad;
      rCtx.fillRect(tx - 16, 0, 32, h);
    }
  }

  // High-frequency crushed granite & mineral stone-chip aggregate noise
  let seed = 0x9e3779b9;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  for (let i = 0; i < 42000; i++) {
    const x = Math.floor(rand() * w);
    const y = Math.floor(rand() * h);
    const sz = rand() > 0.84 ? 2 : 1;
    const tone = rand();

    if (tone > 0.76) {
      // Light quartz/granite micro-chip glint
      const v = 72 + Math.floor(rand() * 34);
      aCtx.fillStyle = `rgb(${v}, ${v + 2}, ${v + 5})`;
      rCtx.fillStyle = '#a8a8a8';
      bCtx.fillStyle = '#b4b4b4';
    } else if (tone < 0.38) {
      // Dark bitumen pore
      const v = 18 + Math.floor(rand() * 12);
      aCtx.fillStyle = `rgb(${v}, ${v + 1}, ${v + 3})`;
      rCtx.fillStyle = '#ececec';
      bCtx.fillStyle = '#4e4e4e';
    } else {
      // Mid charcoal aggregate grain
      const v = 30 + Math.floor(rand() * 14);
      aCtx.fillStyle = `rgb(${v}, ${v + 1}, ${v + 3})`;
      rCtx.fillStyle = '#d0d0d0';
      bCtx.fillStyle = '#868686';
    }

    aCtx.fillRect(x, y, sz, sz);
    rCtx.fillRect(x, y, sz, sz);
    bCtx.fillRect(x, y, sz, sz);
  }

  // Solid warm amber/yellow outer shoulder edge lines
  aCtx.fillStyle = '#eab308';
  aCtx.fillRect(14, 0, 8, h);
  aCtx.fillRect(w - 22, 0, 8, h);

  // Crisp inner white shoulder hairline
  aCtx.fillStyle = 'rgba(241, 245, 249, 0.86)';
  aCtx.fillRect(28, 0, 4, h);
  aCtx.fillRect(w - 32, 0, 4, h);

  // Crisp painted white dashed lane dividers (separating oncoming & fast/slow lanes)
  aCtx.fillStyle = '#f8fafc';
  const laneDividers = [w * 0.365, w * 0.655];
  for (const divX of laneDividers) {
    for (let y = 32; y < h; y += 170) {
      aCtx.fillRect(divX - 4, y, 8, 86);
      rCtx.fillStyle = '#888888';
      rCtx.fillRect(divX - 4, y, 8, 86);
      bCtx.fillStyle = '#a0a0a0';
      bCtx.fillRect(divX - 4, y, 8, 86);
    }
  }

  return {
    albedoMap: configureTexture(albedoC, anisotropy, true, 1, 16),
    roughnessMap: configureTexture(roughC, anisotropy, false, 1, 16),
    bumpMap: configureTexture(bumpC, anisotropy, false, 1, 16),
  };
}

function generateBrushedMetalPbr(anisotropy: number): PbrTextureSet {
  const size = 256;
  const [albedoC, aCtx] = makeCanvas(size, size);
  const [roughC, rCtx] = makeCanvas(size, size);
  const [bumpC, bCtx] = makeCanvas(size, size);

  aCtx.fillStyle = '#cbd5e1';
  aCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#404040';
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y++) {
    const streak = Math.sin(y * 1.9) * 14 + Math.cos(y * 5.3) * 8;
    const base = Math.max(155, Math.min(235, Math.round(196 + streak)));
    aCtx.fillStyle = `rgb(${base}, ${base + 3}, ${base + 7})`;
    aCtx.fillRect(0, y, size, 1);

    const rVal = Math.max(26, Math.min(96, Math.round(52 - streak * 0.7)));
    rCtx.fillStyle = `rgb(${rVal}, ${rVal}, ${rVal})`;
    rCtx.fillRect(0, y, size, 1);

    const bVal = Math.max(96, Math.min(160, Math.round(128 + streak)));
    bCtx.fillStyle = `rgb(${bVal}, ${bVal}, ${bVal})`;
    bCtx.fillRect(0, y, size, 1);
  }

  return {
    albedoMap: configureTexture(albedoC, anisotropy, true, 2, 2),
    roughnessMap: configureTexture(roughC, anisotropy, false, 2, 2),
    bumpMap: configureTexture(bumpC, anisotropy, false, 2, 2),
  };
}

function generateCarbonWeavePbr(anisotropy: number): PbrTextureSet {
  const size = 128;
  const [albedoC, aCtx] = makeCanvas(size, size);
  const [roughC, rCtx] = makeCanvas(size, size);
  const [bumpC, bCtx] = makeCanvas(size, size);

  aCtx.fillStyle = '#141820';
  aCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#686868';
  rCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#707070';
  bCtx.fillRect(0, 0, size, size);

  const cell = 8;
  for (let y = 0; y < size; y += cell) {
    for (let x = 0; x < size; x += cell) {
      const diag = ((x + y) / cell) % 2 === 0;
      aCtx.fillStyle = diag ? '#262d3a' : '#181d26';
      aCtx.fillRect(x, y, cell - 1, cell - 1);

      rCtx.fillStyle = diag ? '#3c3c3c' : '#828282';
      rCtx.fillRect(x, y, cell - 1, cell - 1);

      bCtx.fillStyle = diag ? '#a6a6a6' : '#585858';
      bCtx.fillRect(x, y, cell - 1, cell - 1);
    }
  }

  return {
    albedoMap: configureTexture(albedoC, anisotropy, true, 6, 6),
    roughnessMap: configureTexture(roughC, anisotropy, false, 6, 6),
    bumpMap: configureTexture(bumpC, anisotropy, false, 6, 6),
  };
}

export function createProceduralTextureLibrary(
  renderer: THREE.WebGLRenderer,
): ProceduralTextureLibrary {
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const asphalt = generateAsphaltPbr(maxAniso);
  const brushedMetal = generateBrushedMetalPbr(maxAniso);
  const carbon = generateCarbonWeavePbr(maxAniso);

  return {
    asphalt,
    brushedMetal,
    carbon,
    dispose: () => {
      asphalt.albedoMap.dispose();
      asphalt.roughnessMap.dispose();
      asphalt.bumpMap.dispose();
      brushedMetal.albedoMap.dispose();
      brushedMetal.roughnessMap.dispose();
      brushedMetal.bumpMap.dispose();
      carbon.albedoMap.dispose();
      carbon.roughnessMap.dispose();
      carbon.bumpMap.dispose();
    },
  };
}
