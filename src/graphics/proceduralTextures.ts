import * as THREE from 'three';

export interface PbrTextureSet {
  albedoMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  dispose: () => void;
}

export interface ProceduralTextureLibrary {
  asphalt: PbrTextureSet;
  carbon: PbrTextureSet;
  brushedMetal: PbrTextureSet;
  dispose: () => void;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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

function createAsphaltTextures(anisotropy: number): PbrTextureSet {
  const size = 512;
  const rng = mulberry32(42069);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  if (aCtx && rCtx && bCtx) {
    const aImg = aCtx.createImageData(size, size);
    const rImg = rCtx.createImageData(size, size);
    const bImg = bCtx.createImageData(size, size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const idx = (y * size + x) * 4;

        // Multi-octave aggregate grain + subtle macadam mottling
        const fine = rng();
        const macro =
          0.5 +
          0.25 * Math.sin(u * Math.PI * 6 + v * Math.PI * 4) +
          0.25 * Math.cos(u * Math.PI * 14 - v * Math.PI * 10);

        // Tire-wear darker tracks along left/right wheel tracks & center racing groove
        const trackDist = Math.min(Math.abs(u - 0.34), Math.abs(u - 0.66), Math.abs(u - 0.5) * 1.15);
        const wearDarken = Math.exp(-Math.pow(trackDist / 0.11, 2)) * 11;

        // Subtle wet-monsoon puddle patches (smoother low roughness, slightly darker albedo)
        const puddleNoise =
          Math.sin(u * Math.PI * 4 + 0.7) * Math.cos(v * Math.PI * 4 + 1.2) +
          0.5 * Math.sin(u * Math.PI * 8 - v * Math.PI * 6);
        const isWetPatch = puddleNoise > 0.72 && u > 0.12 && u < 0.88;
        const wetFactor = isWetPatch ? Math.min(1, (puddleNoise - 0.72) * 2.2) : 0;

        const baseVal = 30 + fine * 20 + macro * 10 - wearDarken - wetFactor * 10;
        const clamped = Math.max(12, Math.min(82, baseVal));

        aImg.data[idx] = clamped * 0.96;
        aImg.data[idx + 1] = clamped * 0.99;
        aImg.data[idx + 2] = clamped * 1.07;
        aImg.data[idx + 3] = 255;

        // Roughness: matte dry aggregate (~215) vs glossy wet monsoon puddle (~45)
        const roughVal = Math.max(32, Math.min(248, 196 + fine * 42 - wetFactor * 150));
        rImg.data[idx] = roughVal;
        rImg.data[idx + 1] = roughVal;
        rImg.data[idx + 2] = roughVal;
        rImg.data[idx + 3] = 255;

        // Bump height: fine stone chips flattened inside puddles
        const bumpVal = Math.max(0, Math.min(255, 110 + fine * 115 * (1 - wetFactor * 0.8)));
        bImg.data[idx] = bumpVal;
        bImg.data[idx + 1] = bumpVal;
        bImg.data[idx + 2] = bumpVal;
        bImg.data[idx + 3] = 255;
      }
    }

    aCtx.putImageData(aImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    bCtx.putImageData(bImg, 0, 0);

    // Retro-reflective shoulder edge lines (amber/white)
    aCtx.fillStyle = 'rgba(245, 158, 11, 0.88)';
    aCtx.fillRect(Math.round(size * 0.045), 0, Math.round(size * 0.022), size);
    aCtx.fillRect(Math.round(size * 0.933), 0, Math.round(size * 0.022), size);

    // Crisp dashed white centerline
    aCtx.fillStyle = 'rgba(241, 245, 249, 0.92)';
    const dashW = Math.round(size * 0.022);
    const dashX = Math.round(size * 0.5 - dashW * 0.5);
    aCtx.fillRect(dashX, Math.round(size * 0.08), dashW, Math.round(size * 0.36));
    aCtx.fillRect(dashX, Math.round(size * 0.58), dashW, Math.round(size * 0.34));

    // Slightly smoother specular sheen on painted lane markings
    rCtx.fillStyle = 'rgb(115, 115, 115)';
    rCtx.fillRect(Math.round(size * 0.045), 0, Math.round(size * 0.022), size);
    rCtx.fillRect(Math.round(size * 0.933), 0, Math.round(size * 0.022), size);
    rCtx.fillRect(dashX, Math.round(size * 0.08), dashW, Math.round(size * 0.36));
    rCtx.fillRect(dashX, Math.round(size * 0.58), dashW, Math.round(size * 0.34));
  }

  const albedoMap = configureTexture(albedoCanvas, anisotropy, true, 1, 24);
  const roughnessMap = configureTexture(roughCanvas, anisotropy, false, 1, 24);
  const bumpMap = configureTexture(bumpCanvas, anisotropy, false, 1, 24);

  return {
    albedoMap,
    roughnessMap,
    bumpMap,
    dispose: () => {
      albedoMap.dispose();
      roughnessMap.dispose();
      bumpMap.dispose();
    },
  };
}

function createCarbonTwillTextures(anisotropy: number): PbrTextureSet {
  const size = 256;
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  if (aCtx && rCtx && bCtx) {
    const cell = 16;
    for (let y = 0; y < size; y += cell) {
      for (let x = 0; x < size; x += cell) {
        const phase = ((x / cell + y / cell) % 4 + 4) % 4;
        const isWarp = phase < 2;

        // 2x2 diagonal carbon twill gradient
        const aGrad = isWarp
          ? aCtx.createLinearGradient(x, y, x + cell, y)
          : aCtx.createLinearGradient(x, y, x, y + cell);
        aGrad.addColorStop(0, '#12151c');
        aGrad.addColorStop(0.5, isWarp ? '#2d3442' : '#222833');
        aGrad.addColorStop(1, '#0e1117');
        aCtx.fillStyle = aGrad;
        aCtx.fillRect(x, y, cell, cell);

        rCtx.fillStyle = isWarp ? 'rgb(75,75,75)' : 'rgb(125,125,125)';
        rCtx.fillRect(x, y, cell, cell);

        bCtx.fillStyle = isWarp ? 'rgb(210,210,210)' : 'rgb(110,110,110)';
        bCtx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
      }
    }
  }

  const albedoMap = configureTexture(albedoCanvas, anisotropy, true, 4, 4);
  const roughnessMap = configureTexture(roughCanvas, anisotropy, false, 4, 4);
  const bumpMap = configureTexture(bumpCanvas, anisotropy, false, 4, 4);

  return {
    albedoMap,
    roughnessMap,
    bumpMap,
    dispose: () => {
      albedoMap.dispose();
      roughnessMap.dispose();
      bumpMap.dispose();
    },
  };
}

function createBrushedMetalTextures(anisotropy: number): PbrTextureSet {
  const size = 256;
  const rng = mulberry32(9001);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  if (aCtx && rCtx && bCtx) {
    aCtx.fillStyle = '#9aa4b2';
    aCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = 'rgb(88, 88, 88)';
    rCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = 'rgb(128, 128, 128)';
    bCtx.fillRect(0, 0, size, size);

    for (let y = 0; y < size; y++) {
      const shade = 140 + Math.floor(rng() * 44);
      aCtx.fillStyle = `rgba(${shade}, ${shade + 4}, ${shade + 10}, 0.42)`;
      aCtx.fillRect(0, y, size, 1);

      const rShade = 62 + Math.floor(rng() * 56);
      rCtx.fillStyle = `rgb(${rShade}, ${rShade}, ${rShade})`;
      rCtx.fillRect(0, y, size, 1);

      const bShade = 95 + Math.floor(rng() * 75);
      bCtx.fillStyle = `rgb(${bShade}, ${bShade}, ${bShade})`;
      bCtx.fillRect(0, y, size, 1);
    }
  }

  const albedoMap = configureTexture(albedoCanvas, anisotropy, true, 2, 2);
  const roughnessMap = configureTexture(roughCanvas, anisotropy, false, 2, 2);
  const bumpMap = configureTexture(bumpCanvas, anisotropy, false, 2, 2);

  return {
    albedoMap,
    roughnessMap,
    bumpMap,
    dispose: () => {
      albedoMap.dispose();
      roughnessMap.dispose();
      bumpMap.dispose();
    },
  };
}

export function createProceduralTextureLibrary(
  renderer: THREE.WebGLRenderer,
): ProceduralTextureLibrary {
  const anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  const asphalt = createAsphaltTextures(anisotropy);
  const carbon = createCarbonTwillTextures(anisotropy);
  const brushedMetal = createBrushedMetalTextures(anisotropy);

  return {
    asphalt,
    carbon,
    brushedMetal,
    dispose: () => {
      asphalt.dispose();
      carbon.dispose();
      brushedMetal.dispose();
    },
  };
}
