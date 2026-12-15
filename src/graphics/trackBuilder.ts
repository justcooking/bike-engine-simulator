import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getRouteProfile, getRouteSampleAtDistance } from '../data/routes';
import type { RoadRouteId } from '../data/routes';
import type { ProceduralTextureLibrary } from './proceduralTextures';

export type WeatherPreset = 'golden-dusk' | 'night-touge' | 'monsoon-wet';

const SLICE_COUNT = 72;
const SLICE_STEP_M = 3.2;
const BEHIND_SLICES = 5;
const ROAD_HALF_WIDTH = 4.5;
const CURB_WIDTH = 0.62;
const TERRAIN_EXTENT = 42;

const MAX_REFLECTORS = 84;
const MAX_GUARDRAIL_SPANS = 136; // Continuous 3.2m W-beam spans (left + right)
const MAX_PARAPET_BLOCKS = 128; // Black-and-yellow striped concrete ghat parapet blocks
const MAX_LATERITE_WALLS = 96; // Rust-red Malabar laterite compound wall segments
const MAX_TEA_TERRACES = 110; // Stepped emerald-green Munnar tea plantation terraces
const MAX_PWD_STONES = 28; // Yellow-and-white Kerala PWD kilometer stones
const MAX_CHEVRON_SIGNS = 36; // Yellow HAIRPIN BEND chevron warning signs

const MAX_PALM_TREES = 56;
const MAX_BROADLEAF_TREES = 64;
const MAX_BAMBOO_CLUMPS = 44;

export interface DynamicTrackSystem {
  group: THREE.Group;
  setWeather: (weather: WeatherPreset) => void;
  update: (
    distanceM: number,
    routeId: RoadRouteId,
    manualInclinePct: number,
    timeSec: number,
    weather: WeatherPreset,
  ) => void;
  dispose: () => void;
}

function createChamferedKerbTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const redGrad = ctx.createLinearGradient(0, 0, 64, 0);
    redGrad.addColorStop(0, '#991b1b');
    redGrad.addColorStop(0.28, '#dc2626');
    redGrad.addColorStop(0.85, '#b91c1c');
    redGrad.addColorStop(1, '#7f1d1d');
    ctx.fillStyle = redGrad;
    ctx.fillRect(0, 0, 64, 128);

    const whiteGrad = ctx.createLinearGradient(0, 0, 64, 0);
    whiteGrad.addColorStop(0, '#94a3b8');
    whiteGrad.addColorStop(0.28, '#f1f5f9');
    whiteGrad.addColorStop(0.85, '#cbd5e1');
    whiteGrad.addColorStop(1, '#64748b');
    ctx.fillStyle = whiteGrad;
    ctx.fillRect(0, 128, 64, 128);

    ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
    ctx.fillRect(0, 126, 64, 3);
    ctx.fillRect(0, 253, 64, 3);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 34);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Black-and-Yellow diagonally striped concrete Ghat Parapet block texture
 */
function createGhatParapetTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#facc15';
    ctx.fillRect(0, 0, 128, 64);
    ctx.fillStyle = '#111827';
    for (let x = -64; x < 192; x += 42) {
      ctx.beginPath();
      ctx.moveTo(x, 64);
      ctx.lineTo(x + 21, 64);
      ctx.lineTo(x + 42, 0);
      ctx.lineTo(x + 21, 0);
      ctx.closePath();
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
    ctx.lineWidth = 3;
    ctx.strokeRect(1, 1, 126, 62);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Rust-red Malabar Laterite Stone (#8C3B2B) masonry block texture
 */
function createLateriteWallTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#8c3b2b';
    ctx.fillRect(0, 0, 256, 128);

    let seed = 0x4b1d14;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0xffffffff;
    };

    // Porous laterite ironstone pitting & warm terracotta grain
    for (let i = 0; i < 2400; i++) {
      const x = Math.floor(rand() * 256);
      const y = Math.floor(rand() * 128);
      const r = rand();
      ctx.fillStyle = r > 0.65 ? '#a34836' : r < 0.35 ? '#5e2318' : '#773022';
      ctx.fillRect(x, y, 2, 2);
    }

    // Ashlar laterite block mortar joints
    ctx.fillStyle = '#4a1c13';
    for (let row = 0; row < 4; row++) {
      const y = row * 32;
      ctx.fillRect(0, y, 256, 2);
      const offset = (row % 2) * 32;
      for (let col = offset; col < 256; col += 64) {
        ctx.fillRect(col, y, 2, 32);
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Yellow HAIRPIN BEND chevron warning sign texture
 */
function createHairpinChevronTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#facc15';
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = '#09090b';
    ctx.lineWidth = 6;
    ctx.strokeRect(4, 4, 120, 120);

    // Bold black chevron arrow
    ctx.strokeStyle = '#09090b';
    ctx.lineWidth = 14;
    ctx.lineCap = 'square';
    ctx.beginPath();
    ctx.moveTo(42, 24);
    ctx.lineTo(86, 56);
    ctx.lineTo(42, 88);
    ctx.stroke();

    ctx.fillStyle = '#09090b';
    ctx.font = '900 15px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('HAIRPIN BEND', 64, 114);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Yellow-and-White Kerala PWD Kilometer Stone texture
 */
function createPwdKmStoneTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 144;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Yellow crown (State Highway SH-21) + crisp white lower body
    ctx.fillStyle = '#facc15';
    ctx.fillRect(0, 0, 96, 48);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 48, 96, 96);
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 92, 140);

    ctx.fillStyle = '#09090b';
    ctx.font = '900 18px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('SH-21', 48, 30);
    ctx.font = '800 15px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('VALPARAI', 48, 78);
    ctx.font = '900 24px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('38 KM', 48, 114);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds a single continuous Steel W-Beam Guardrail segment (3.24m corrugated rail + I-beam post)
 * so adjacent instances form an unbroken metallic highway crash barrier.
 */
function buildSteelWBeamSegmentGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Corrugated W-beam horizontal rail profile (upper ridge, center trough, lower ridge)
  const upperRidge = new THREE.BoxGeometry(0.08, 0.11, SLICE_STEP_M + 0.08);
  upperRidge.translate(0, 0.64, 0);
  parts.push(upperRidge);

  const centerTrough = new THREE.BoxGeometry(0.04, 0.09, SLICE_STEP_M + 0.08);
  centerTrough.translate(0.025, 0.55, 0);
  parts.push(centerTrough);

  const lowerRidge = new THREE.BoxGeometry(0.08, 0.11, SLICE_STEP_M + 0.08);
  lowerRidge.translate(0, 0.46, 0);
  parts.push(lowerRidge);

  // Vertical steel I-beam post bolted into the shoulder
  const postWeb = new THREE.BoxGeometry(0.09, 0.82, 0.06);
  postWeb.translate(0.07, 0.41, 0);
  parts.push(postWeb);

  const postFlange = new THREE.BoxGeometry(0.13, 0.82, 0.025);
  postFlange.translate(0.07, 0.41, 0.032);
  parts.push(postFlange);

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  if (!merged) {
    return new THREE.BoxGeometry(0.12, 0.78, SLICE_STEP_M + 0.06);
  }
  merged.computeVertexNormals();
  return merged;
}

/**
 * Builds a procedural Kerala Coconut Palm: curved, ringed grey-brown slender trunk
 * topped with a crown of 9 radiating arched palm frond blades (zero ConeGeometry triangles).
 */
function buildCoconutPalmGeometries(): {
  trunkGeo: THREE.BufferGeometry;
  crownGeo: THREE.BufferGeometry;
} {
  // Curved slender trunk built from 9 stacked tilted ring-segments
  const trunkParts: THREE.BufferGeometry[] = [];
  const segCount = 9;
  const segH = 1.05;
  let curX = 0;
  let curY = 0;
  let tilt = 0.04;

  for (let i = 0; i < segCount; i++) {
    const t = i / segCount;
    const rBot = 0.24 * (1 - t * 0.48);
    const rTop = 0.24 * (1 - ((i + 1) / segCount) * 0.48);
    const ring = new THREE.CylinderGeometry(rTop, rBot, segH + 0.06, 8);
    ring.rotateZ(-tilt);
    ring.translate(curX + Math.sin(tilt) * segH * 0.5, curY + Math.cos(tilt) * segH * 0.5, 0);
    trunkParts.push(ring);

    curX += Math.sin(tilt) * segH;
    curY += Math.cos(tilt) * segH;
    tilt += 0.032;
  }

  const trunkGeo = mergeGeometries(trunkParts, false) ?? new THREE.CylinderGeometry(0.12, 0.24, 9.2, 8);
  trunkParts.forEach((p) => p.dispose());
  trunkGeo.computeVertexNormals();

  // Crown of 9 radiating arched palm frond blades + coconut cluster
  const crownParts: THREE.BufferGeometry[] = [];
  const frondCount = 9;
  for (let f = 0; f < frondCount; f++) {
    const az = (f / frondCount) * Math.PI * 2 + (f % 2) * 0.14;
    const tierPitch = f % 3 === 0 ? 0.28 : f % 3 === 1 ? 0.58 : 0.88;

    // Inner rachis stem + drooping arched frond blade
    const innerBlade = new THREE.BoxGeometry(0.46, 0.045, 1.85);
    innerBlade.translate(0, 0, 0.92);
    innerBlade.rotateX(tierPitch);
    innerBlade.rotateY(az);
    innerBlade.translate(curX, curY, 0);
    crownParts.push(innerBlade);

    const outerTip = new THREE.BoxGeometry(0.32, 0.035, 1.55);
    outerTip.translate(0, 0, 0.75);
    outerTip.rotateX(tierPitch + 0.48);
    const midY = curY - Math.sin(tierPitch) * 1.78;
    const midR = Math.cos(tierPitch) * 1.78;
    outerTip.translate(curX + Math.sin(az) * midR, midY, Math.cos(az) * midR);
    crownParts.push(outerTip);
  }

  const crownGeo = mergeGeometries(crownParts, false) ?? new THREE.SphereGeometry(1.8, 10, 8);
  crownParts.forEach((p) => p.dispose());
  crownGeo.computeVertexNormals();

  return { trunkGeo, crownGeo };
}

/**
 * Builds a Broadleaf Rainforest / Teak Canopy Tree: sturdy buttressed trunk +
 * layered organic multi-icosahedron dappled foliage clusters (soft vertex normals).
 */
function buildBroadleafCanopyGeometries(): {
  trunkGeo: THREE.BufferGeometry;
  canopyGeo: THREE.BufferGeometry;
} {
  const trunkParts: THREE.BufferGeometry[] = [];
  const mainTrunk = new THREE.CylinderGeometry(0.24, 0.42, 4.4, 8);
  mainTrunk.translate(0, 2.2, 0);
  trunkParts.push(mainTrunk);

  const branchL = new THREE.CylinderGeometry(0.13, 0.2, 2.2, 7);
  branchL.rotateZ(0.46);
  branchL.translate(-0.55, 4.3, 0.15);
  trunkParts.push(branchL);

  const branchR = new THREE.CylinderGeometry(0.13, 0.2, 2.2, 7);
  branchR.rotateZ(-0.44);
  branchR.translate(0.55, 4.4, -0.15);
  trunkParts.push(branchR);

  const trunkGeo = mergeGeometries(trunkParts, false) ?? mainTrunk;
  trunkParts.forEach((p) => p.dispose());
  trunkGeo.computeVertexNormals();

  // Layered organic multi-icosahedron foliage lobes
  const lobes: { r: number; x: number; y: number; z: number; sx: number; sy: number }[] = [
    { r: 2.35, x: 0, y: 5.8, z: 0, sx: 1.25, sy: 0.85 },
    { r: 1.85, x: -1.55, y: 5.1, z: 0.65, sx: 1.15, sy: 0.82 },
    { r: 1.8, x: 1.5, y: 5.2, z: -0.55, sx: 1.15, sy: 0.84 },
    { r: 1.65, x: 0.25, y: 6.9, z: 0.35, sx: 1.1, sy: 0.78 },
    { r: 1.55, x: -0.45, y: 4.9, z: -1.35, sx: 1.1, sy: 0.8 },
  ];

  const canopyParts: THREE.BufferGeometry[] = [];
  for (const lobe of lobes) {
    const ico = new THREE.IcosahedronGeometry(lobe.r, 1);
    ico.scale(lobe.sx, lobe.sy, lobe.sx);
    ico.translate(lobe.x, lobe.y, lobe.z);
    canopyParts.push(ico);
  }

  const canopyGeo = mergeGeometries(canopyParts, false) ?? new THREE.IcosahedronGeometry(2.5, 1);
  canopyParts.forEach((p) => p.dispose());
  canopyGeo.computeVertexNormals();

  return { trunkGeo, crownGeo: canopyGeo } as unknown as {
    trunkGeo: THREE.BufferGeometry;
    canopyGeo: THREE.BufferGeometry;
  };
}

/**
 * Builds a tall slender Silver-Oak & Bamboo Arch cluster for Munnar & Athirappilly SH-21
 */
function buildBambooClusterGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const culmOffsets: readonly { x: number; z: number; leanZ: number; leanX: number; h: number }[] = [
    { x: -0.35, z: -0.2, leanZ: 0.16, leanX: 0.06, h: 8.8 },
    { x: 0.0, z: 0.15, leanZ: 0.24, leanX: -0.05, h: 9.6 },
    { x: 0.32, z: -0.1, leanZ: 0.12, leanX: 0.08, h: 8.4 },
    { x: -0.15, z: 0.32, leanZ: 0.28, leanX: 0.04, h: 9.2 },
    { x: 0.24, z: 0.26, leanZ: 0.19, leanX: -0.07, h: 8.6 },
  ];

  for (const c of culmOffsets) {
    const stalk = new THREE.CylinderGeometry(0.055, 0.095, c.h, 6);
    stalk.translate(0, c.h * 0.5, 0);
    stalk.rotateZ(c.leanZ);
    stalk.rotateX(c.leanX);
    stalk.translate(c.x, 0, c.z);
    parts.push(stalk);

    // Feathery arching bamboo leaf spray near top
    const spray = new THREE.IcosahedronGeometry(1.15, 1);
    spray.scale(1.35, 0.55, 1.1);
    const tipX = c.x - Math.sin(c.leanZ) * (c.h * 0.88);
    const tipY = Math.cos(c.leanZ) * (c.h * 0.88);
    spray.translate(tipX, tipY, c.z);
    parts.push(spray);
  }

  const merged = mergeGeometries(parts, false) ?? new THREE.CylinderGeometry(0.08, 0.1, 9, 6);
  parts.forEach((p) => p.dispose());
  merged.computeVertexNormals();
  return merged;
}

function buildRibbonGeometry(sliceCount: number): THREE.BufferGeometry {
  const vertCount = sliceCount * 2;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  for (let i = 0; i < sliceCount; i++) {
    const v = i / (sliceCount - 1);
    uvs[i * 4] = 0;
    uvs[i * 4 + 1] = v;
    uvs[i * 4 + 2] = 1;
    uvs[i * 4 + 3] = v;

    if (i < sliceCount - 1) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

export function createDynamicTrackSystem(
  textures: ProceduralTextureLibrary,
): DynamicTrackSystem {
  const group = new THREE.Group();
  const curbTex = createChamferedKerbTexture();
  const parapetTex = createGhatParapetTexture();
  const lateriteTex = createLateriteWallTexture();
  const chevronTex = createHairpinChevronTexture();
  const pwdKmTex = createPwdKmStoneTexture();

  // 1. Dark Charcoal Bitumen Asphalt Ribbon (True PBR)
  const roadGeo = buildRibbonGeometry(SLICE_COUNT);
  const roadMat = new THREE.MeshStandardMaterial({
    map: textures.asphalt.albedoMap,
    roughnessMap: textures.asphalt.roughnessMap,
    bumpMap: textures.asphalt.bumpMap,
    color: 0xffffff,
    bumpScale: 0.038,
    roughness: 0.85,
    metalness: 0.08,
    envMapIntensity: 0.75,
  });
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  roadMesh.frustumCulled = false;
  group.add(roadMesh);

  // 2. Continuous 3D Chamfered Kerbs
  const leftCurbGeo = buildRibbonGeometry(SLICE_COUNT);
  const rightCurbGeo = buildRibbonGeometry(SLICE_COUNT);
  const curbMat = new THREE.MeshStandardMaterial({
    map: curbTex,
    roughness: 0.62,
    metalness: 0.08,
    envMapIntensity: 0.85,
  });
  const leftCurbMesh = new THREE.Mesh(leftCurbGeo, curbMat);
  const rightCurbMesh = new THREE.Mesh(rightCurbGeo, curbMat);
  leftCurbMesh.receiveShadow = true;
  rightCurbMesh.receiveShadow = true;
  leftCurbMesh.frustumCulled = false;
  rightCurbMesh.frustumCulled = false;
  group.add(leftCurbMesh, rightCurbMesh);

  // 3. Route-Adaptive Terrain / Mossy Granite Cliff / Red-Earth / Tea Hillside Ribbons
  const leftTerrainGeo = buildRibbonGeometry(SLICE_COUNT);
  const rightTerrainGeo = buildRibbonGeometry(SLICE_COUNT);
  const leftTerrainMat = new THREE.MeshStandardMaterial({
    color: 0x1c2b22,
    roughness: 0.94,
    metalness: 0.03,
    envMapIntensity: 0.55,
  });
  const rightTerrainMat = new THREE.MeshStandardMaterial({
    color: 0x1c2b22,
    roughness: 0.94,
    metalness: 0.03,
    envMapIntensity: 0.55,
  });
  const leftTerrainMesh = new THREE.Mesh(leftTerrainGeo, leftTerrainMat);
  const rightTerrainMesh = new THREE.Mesh(rightTerrainGeo, rightTerrainMat);
  leftTerrainMesh.receiveShadow = true;
  rightTerrainMesh.receiveShadow = true;
  leftTerrainMesh.frustumCulled = false;
  rightTerrainMesh.frustumCulled = false;
  group.add(leftTerrainMesh, rightTerrainMesh);

  // 4. Reflective Arabian Sea Water Plane + Sunset Disc (NH-66 Malabar Coast)
  const seaGeo = new THREE.PlaneGeometry(520, 460);
  const seaMat = new THREE.MeshStandardMaterial({
    color: 0x0c2740,
    emissive: 0x1c1222,
    emissiveIntensity: 0.35,
    roughness: 0.14,
    metalness: 0.82,
    envMapIntensity: 1.4,
  });
  const seaMesh = new THREE.Mesh(seaGeo, seaMat);
  seaMesh.rotation.x = -Math.PI / 2;
  seaMesh.position.set(140, -1.6, -120);
  group.add(seaMesh);

  const sunGeo = new THREE.CircleGeometry(20, 32);
  const sunMat = new THREE.MeshBasicMaterial({
    color: 0xfb923c,
    fog: false,
  });
  const sunMesh = new THREE.Mesh(sunGeo, sunMat);
  sunMesh.position.set(78, 22, -235);
  group.add(sunMesh);

  // 5. Glowing Cat's-Eye Lane Reflectors
  const reflectorGeo = new THREE.BoxGeometry(0.2, 0.065, 0.3);
  const reflectorMat = new THREE.MeshStandardMaterial({
    color: 0xfde047,
    emissive: 0xf59e0b,
    emissiveIntensity: 2.2,
    roughness: 0.25,
    metalness: 0.5,
  });
  const reflectorInst = new THREE.InstancedMesh(reflectorGeo, reflectorMat, MAX_REFLECTORS);
  reflectorInst.frustumCulled = false;
  group.add(reflectorInst);

  // 6. Continuous Extruded/Instanced Steel W-Beam Crash Barriers (Galvanized rail + I-beam posts)
  const wBeamGeo = buildSteelWBeamSegmentGeometry();
  const wBeamMat = new THREE.MeshStandardMaterial({
    map: textures.brushedMetal.albedoMap,
    roughnessMap: textures.brushedMetal.roughnessMap,
    color: 0xcbd5e1,
    metalness: 0.9,
    roughness: 0.24,
    envMapIntensity: 1.4,
  });
  const wBeamInst = new THREE.InstancedMesh(wBeamGeo, wBeamMat, MAX_GUARDRAIL_SPANS);
  wBeamInst.castShadow = true;
  wBeamInst.receiveShadow = true;
  wBeamInst.frustumCulled = false;
  group.add(wBeamInst);

  // 7. Black-and-Yellow Diagonally Striped Concrete Ghat Parapet Blocks (Wayanad Churam)
  const parapetGeo = new THREE.BoxGeometry(0.46, 0.74, 1.45);
  const parapetMat = new THREE.MeshStandardMaterial({
    map: parapetTex,
    roughness: 0.68,
    metalness: 0.06,
    envMapIntensity: 0.85,
  });
  const parapetInst = new THREE.InstancedMesh(parapetGeo, parapetMat, MAX_PARAPET_BLOCKS);
  parapetInst.castShadow = true;
  parapetInst.receiveShadow = true;
  parapetInst.frustumCulled = false;
  group.add(parapetInst);

  // 8. Rust-Red Malabar Laterite Stone (#8C3B2B) Compound Walls (NH-66 Malabar Coast)
  const lateriteGeo = new THREE.BoxGeometry(0.42, 1.35, 3.24);
  const lateriteMat = new THREE.MeshStandardMaterial({
    map: lateriteTex,
    color: 0xffffff,
    roughness: 0.9,
    metalness: 0.04,
    envMapIntensity: 0.65,
  });
  const lateriteInst = new THREE.InstancedMesh(lateriteGeo, lateriteMat, MAX_LATERITE_WALLS);
  lateriteInst.castShadow = true;
  lateriteInst.receiveShadow = true;
  lateriteInst.frustumCulled = false;
  group.add(lateriteInst);

  // 9. Stepped Emerald-Green Tea Plantation Terraces (Munnar Gap Road NH-85)
  const teaTerraceGeo = new THREE.BoxGeometry(4.2, 1.15, 6.45);
  const teaTerraceMat = new THREE.MeshStandardMaterial({
    color: 0x15803d,
    roughness: 0.84,
    metalness: 0.03,
    envMapIntensity: 0.8,
  });
  const teaTerraceInst = new THREE.InstancedMesh(teaTerraceGeo, teaTerraceMat, MAX_TEA_TERRACES);
  teaTerraceInst.castShadow = true;
  teaTerraceInst.receiveShadow = true;
  teaTerraceInst.frustumCulled = false;
  group.add(teaTerraceInst);

  // 10. Yellow HAIRPIN BEND Chevron Signs (Wayanad Churam) & Kerala PWD Kilometer Stones (SH-21)
  const chevronGeo = new THREE.BoxGeometry(0.82, 0.82, 0.08);
  const chevronMat = new THREE.MeshStandardMaterial({
    map: chevronTex,
    emissive: 0xfacc15,
    emissiveIntensity: 0.22,
    roughness: 0.32,
    metalness: 0.25,
  });
  const chevronInst = new THREE.InstancedMesh(chevronGeo, chevronMat, MAX_CHEVRON_SIGNS);
  chevronInst.castShadow = true;
  chevronInst.frustumCulled = false;
  group.add(chevronInst);

  const pwdStoneGeo = new THREE.BoxGeometry(0.42, 0.72, 0.24);
  const pwdStoneMat = new THREE.MeshStandardMaterial({
    map: pwdKmTex,
    roughness: 0.45,
    metalness: 0.1,
  });
  const pwdStoneInst = new THREE.InstancedMesh(pwdStoneGeo, pwdStoneMat, MAX_PWD_STONES);
  pwdStoneInst.castShadow = true;
  pwdStoneInst.frustumCulled = false;
  group.add(pwdStoneInst);

  // 11. Procedural Tropical Kerala Flora (Zero ConeGeometry triangles!)
  // A) Kerala Coconut Palms (curved ringed trunk + 9 arched palm frond blades)
  const { trunkGeo: palmTrunkGeo, crownGeo: palmCrownGeo } = buildCoconutPalmGeometries();
  const palmTrunkMat = new THREE.MeshStandardMaterial({
    color: 0x6b5b4f,
    roughness: 0.88,
    metalness: 0.04,
  });
  const palmCrownMat = new THREE.MeshStandardMaterial({
    color: 0x22763b,
    roughness: 0.64,
    metalness: 0.05,
    side: THREE.DoubleSide,
    envMapIntensity: 0.85,
  });
  const palmTrunkInst = new THREE.InstancedMesh(palmTrunkGeo, palmTrunkMat, MAX_PALM_TREES);
  const palmCrownInst = new THREE.InstancedMesh(palmCrownGeo, palmCrownMat, MAX_PALM_TREES);
  palmTrunkInst.castShadow = true;
  palmCrownInst.castShadow = true;
  palmTrunkInst.frustumCulled = false;
  palmCrownInst.frustumCulled = false;
  group.add(palmTrunkInst, palmCrownInst);

  // B) Broadleaf Rainforest / Teak Canopy Trees (multi-lobe organic foliage clusters)
  const { trunkGeo: broadTrunkGeo, canopyGeo: broadCanopyGeo } =
    buildBroadleafCanopyGeometries();
  const broadTrunkMat = new THREE.MeshStandardMaterial({
    color: 0x4e3b2e,
    roughness: 0.9,
    metalness: 0.03,
  });
  const broadCanopyMat = new THREE.MeshStandardMaterial({
    color: 0x1b5e32,
    roughness: 0.76,
    metalness: 0.04,
    envMapIntensity: 0.75,
  });
  const broadTrunkInst = new THREE.InstancedMesh(
    broadTrunkGeo,
    broadTrunkMat,
    MAX_BROADLEAF_TREES,
  );
  const broadCanopyInst = new THREE.InstancedMesh(
    broadCanopyGeo,
    broadCanopyMat,
    MAX_BROADLEAF_TREES,
  );
  broadTrunkInst.castShadow = true;
  broadCanopyInst.castShadow = true;
  broadTrunkInst.frustumCulled = false;
  broadCanopyInst.frustumCulled = false;
  group.add(broadTrunkInst, broadCanopyInst);

  // C) Slender Silver-Oak & Bamboo Arch Clusters
  const bambooGeo = buildBambooClusterGeometry();
  const bambooMat = new THREE.MeshStandardMaterial({
    color: 0x3f7d3a,
    roughness: 0.72,
    metalness: 0.04,
    envMapIntensity: 0.8,
  });
  const bambooInst = new THREE.InstancedMesh(bambooGeo, bambooMat, MAX_BAMBOO_CLUMPS);
  bambooInst.castShadow = true;
  bambooInst.frustumCulled = false;
  group.add(bambooInst);

  const centerX = new Float32Array(SLICE_COUNT);
  const centerY = new Float32Array(SLICE_COUNT);
  const centerZ = new Float32Array(SLICE_COUNT);
  const yawArr = new Float32Array(SLICE_COUNT);
  const dummy = new THREE.Object3D();

  const setWeather = (weather: WeatherPreset): void => {
    if (weather === 'monsoon-wet') {
      roadMat.roughness = 0.14;
      roadMat.metalness = 0.44;
      roadMat.bumpScale = 0.015;
      roadMat.envMapIntensity = 1.45;
      reflectorMat.emissiveIntensity = 2.8;
      palmCrownMat.color.setHex(0x16592b);
      broadCanopyMat.color.setHex(0x134725);
      teaTerraceMat.color.setHex(0x0f6630);
    } else if (weather === 'night-touge') {
      roadMat.roughness = 0.72;
      roadMat.metalness = 0.14;
      roadMat.bumpScale = 0.038;
      roadMat.envMapIntensity = 0.75;
      reflectorMat.emissiveIntensity = 3.8;
      palmCrownMat.color.setHex(0x0d361a);
      broadCanopyMat.color.setHex(0x0a2915);
      teaTerraceMat.color.setHex(0x0b4220);
    } else {
      roadMat.roughness = 0.85;
      roadMat.metalness = 0.08;
      roadMat.bumpScale = 0.038;
      roadMat.envMapIntensity = 0.7;
      reflectorMat.emissiveIntensity = 2.1;
      palmCrownMat.color.setHex(0x22763b);
      broadCanopyMat.color.setHex(0x1b5e32);
      teaTerraceMat.color.setHex(0x15803d);
    }
  };

  const update = (
    distanceM: number,
    routeId: RoadRouteId,
    manualInclinePct: number,
    timeSec: number,
    weather: WeatherPreset,
  ): void => {
    const profile = getRouteProfile(routeId);
    void profile;

    const isCoastal = routeId === 'malabar-nh66';
    const isGhats = routeId === 'western-ghats';
    const isMunnar = routeId === 'munnar-gap';
    const isAthirappilly = routeId === 'athirappilly-forest';

    seaMesh.visible = isCoastal;
    sunMesh.visible = isCoastal && weather === 'golden-dusk';

    if (sunMesh.visible) {
      sunMesh.position.y = 20 + Math.sin(timeSec * 0.2) * 0.6;
    }

    // Route-specific shoulder & terrain coloration (mossy granite, red earth, tea hillside)
    if (isGhats) {
      leftTerrainMat.color.setHex(weather === 'night-touge' ? 0x101518 : 0x26322b); // Sheer mossy granite cliff
      rightTerrainMat.color.setHex(weather === 'night-touge' ? 0x070d14 : 0x132634); // Deep misty valley
    } else if (isAthirappilly) {
      leftTerrainMat.color.setHex(weather === 'night-touge' ? 0x1c120d : 0x5c2d1d); // Red-earth forest shoulder
      rightTerrainMat.color.setHex(weather === 'night-touge' ? 0x1c120d : 0x5c2d1d);
    } else if (isMunnar) {
      leftTerrainMat.color.setHex(weather === 'night-touge' ? 0x0b2416 : 0x166534); // Emerald tea hillside
      rightTerrainMat.color.setHex(weather === 'night-touge' ? 0x0b2416 : 0x166534);
    } else {
      leftTerrainMat.color.setHex(weather === 'night-touge' ? 0x0b1218 : 0x252d26);
      rightTerrainMat.color.setHex(weather === 'night-touge' ? 0x0b1218 : 0x252d26);
    }

    const scrollUv = -(distanceM * 0.105) % 1;
    textures.asphalt.albedoMap.offset.y = scrollUv;
    textures.asphalt.roughnessMap.offset.y = scrollUv;
    textures.asphalt.bumpMap.offset.y = scrollUv;
    curbTex.offset.y = -(distanceM * 0.148) % 1;

    centerX[BEHIND_SLICES] = 0;
    centerY[BEHIND_SLICES] = 0;
    centerZ[BEHIND_SLICES] = 0;
    yawArr[BEHIND_SLICES] = 0;

    let x = 0;
    let y = 0;
    let z = 0;
    let yaw = 0;
    for (let i = BEHIND_SLICES + 1; i < SLICE_COUNT; i++) {
      const worldD = distanceM + (i - BEHIND_SLICES) * SLICE_STEP_M;
      const sample = getRouteSampleAtDistance(routeId, worldD, manualInclinePct);
      const pitchRad = Math.atan(sample.gradePct / 100);
      yaw += sample.curvature * 0.0082 * SLICE_STEP_M;
      const horiz = SLICE_STEP_M * Math.cos(pitchRad);
      x += Math.sin(yaw) * horiz;
      y += SLICE_STEP_M * Math.sin(pitchRad);
      z -= Math.cos(yaw) * horiz;
      centerX[i] = x;
      centerY[i] = y;
      centerZ[i] = z;
      yawArr[i] = yaw;
    }

    x = 0;
    y = 0;
    z = 0;
    yaw = 0;
    for (let i = BEHIND_SLICES - 1; i >= 0; i--) {
      const worldD = Math.max(0, distanceM - (BEHIND_SLICES - i) * SLICE_STEP_M);
      const sample = getRouteSampleAtDistance(routeId, worldD, manualInclinePct);
      const pitchRad = Math.atan(sample.gradePct / 100);
      yaw -= sample.curvature * 0.0082 * SLICE_STEP_M;
      const horiz = SLICE_STEP_M * Math.cos(pitchRad);
      x -= Math.sin(yaw) * horiz;
      y -= SLICE_STEP_M * Math.sin(pitchRad);
      z += Math.cos(yaw) * horiz;
      centerX[i] = x;
      centerY[i] = y;
      centerZ[i] = z;
      yawArr[i] = yaw;
    }

    const roadPos = roadGeo.attributes.position as THREE.BufferAttribute;
    const lcPos = leftCurbGeo.attributes.position as THREE.BufferAttribute;
    const rcPos = rightCurbGeo.attributes.position as THREE.BufferAttribute;
    const ltPos = leftTerrainGeo.attributes.position as THREE.BufferAttribute;
    const rtPos = rightTerrainGeo.attributes.position as THREE.BufferAttribute;

    const cliffLiftL = isGhats ? 18.5 : isMunnar ? 11.0 : 0.25;
    const cliffLiftR = isGhats ? -11.5 : isMunnar ? 9.5 : isCoastal ? -1.4 : 0.25;

    for (let i = 0; i < SLICE_COUNT; i++) {
      const cx = centerX[i];
      const cy = centerY[i];
      const cz = centerZ[i];
      const rightX = Math.cos(yawArr[i]);
      const rightZ = Math.sin(yawArr[i]);

      const vL = i * 2;
      const vR = vL + 1;

      roadPos.setXYZ(vL, cx - rightX * ROAD_HALF_WIDTH, cy, cz - rightZ * ROAD_HALF_WIDTH);
      roadPos.setXYZ(vR, cx + rightX * ROAD_HALF_WIDTH, cy, cz + rightZ * ROAD_HALF_WIDTH);

      const curbOuter = ROAD_HALF_WIDTH + CURB_WIDTH;
      lcPos.setXYZ(vL, cx - rightX * curbOuter, cy + 0.055, cz - rightZ * curbOuter);
      lcPos.setXYZ(vR, cx - rightX * ROAD_HALF_WIDTH, cy + 0.014, cz - rightZ * ROAD_HALF_WIDTH);

      rcPos.setXYZ(vL, cx + rightX * ROAD_HALF_WIDTH, cy + 0.014, cz + rightZ * ROAD_HALF_WIDTH);
      rcPos.setXYZ(vR, cx + rightX * curbOuter, cy + 0.055, cz + rightZ * curbOuter);

      ltPos.setXYZ(
        vL,
        cx - rightX * (curbOuter + TERRAIN_EXTENT),
        cy + cliffLiftL,
        cz - rightZ * (curbOuter + TERRAIN_EXTENT),
      );
      ltPos.setXYZ(vR, cx - rightX * curbOuter, cy - 0.01, cz - rightZ * curbOuter);

      rtPos.setXYZ(vL, cx + rightX * curbOuter, cy - 0.01, cz + rightZ * curbOuter);
      rtPos.setXYZ(
        vR,
        cx + rightX * (curbOuter + TERRAIN_EXTENT),
        cy + cliffLiftR,
        cz + rightZ * (curbOuter + TERRAIN_EXTENT),
      );
    }

    roadPos.needsUpdate = true;
    lcPos.needsUpdate = true;
    rcPos.needsUpdate = true;
    ltPos.needsUpdate = true;
    rtPos.needsUpdate = true;

    const placeAtWorldD = (
      worldD: number,
      lateralOffset: number,
      yOffset: number,
      yawDelta = 0,
    ): boolean => {
      const fIdx = BEHIND_SLICES + (worldD - distanceM) / SLICE_STEP_M;
      if (fIdx < 0 || fIdx >= SLICE_COUNT - 1.01) {
        return false;
      }
      const i0 = Math.floor(fIdx);
      const frac = fIdx - i0;
      const cx = centerX[i0] + (centerX[i0 + 1] - centerX[i0]) * frac;
      const cy = centerY[i0] + (centerY[i0 + 1] - centerY[i0]) * frac;
      const cz = centerZ[i0] + (centerZ[i0 + 1] - centerZ[i0]) * frac;
      const yw = yawArr[i0] + (yawArr[i0 + 1] - yawArr[i0]) * frac;
      const rightX = Math.cos(yw);
      const rightZ = Math.sin(yw);

      dummy.position.set(cx + rightX * lateralOffset, cy + yOffset, cz + rightZ * lateralOffset);
      dummy.rotation.set(0, -yw + yawDelta, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      return true;
    };

    // A) Glowing Cat's-Eye Reflectors every 8m
    let refIdx = 0;
    const refStep = 8;
    const firstRef = Math.floor(Math.max(0, distanceM - 8) / refStep) * refStep;
    for (let d = firstRef; d < distanceM + 215 && refIdx + 1 < MAX_REFLECTORS; d += refStep) {
      if (placeAtWorldD(d, -ROAD_HALF_WIDTH + 0.25, 0.03)) {
        reflectorInst.setMatrixAt(refIdx++, dummy.matrix);
      }
      if (placeAtWorldD(d, ROAD_HALF_WIDTH - 0.25, 0.03)) {
        reflectorInst.setMatrixAt(refIdx++, dummy.matrix);
      }
    }
    reflectorInst.count = refIdx;
    reflectorInst.instanceMatrix.needsUpdate = true;

    // B) Continuous Steel W-Beam Crash Barriers vs Black-and-Yellow Ghat Parapet Blocks
    let wBeamIdx = 0;
    let parapetIdx = 0;
    const barrierStep = SLICE_STEP_M;
    const firstBarrierD = Math.floor(Math.max(0, distanceM - 12) / barrierStep) * barrierStep;
    const shoulderX = ROAD_HALF_WIDTH + CURB_WIDTH + 0.22;

    if (isGhats) {
      // Wayanad Churam: Black-and-Yellow diagonally striped Concrete Ghat Parapet Blocks on valley drop-off
      const parapetStep = 2.0;
      const firstParapetD = Math.floor(Math.max(0, distanceM - 12) / parapetStep) * parapetStep;
      for (
        let d = firstParapetD;
        d < distanceM + 205 && parapetIdx < MAX_PARAPET_BLOCKS;
        d += parapetStep
      ) {
        if (placeAtWorldD(d, shoulderX + 0.12, 0.37)) {
          parapetInst.setMatrixAt(parapetIdx++, dummy.matrix);
        }
      }
    } else if (!isAthirappilly) {
      // NH-66 Malabar Coast, Munnar Gap Road & Dyno Strip: Continuous Steel W-Beam Crash Barriers
      for (
        let d = firstBarrierD;
        d < distanceM + 208 && wBeamIdx + 1 < MAX_GUARDRAIL_SPANS;
        d += barrierStep
      ) {
        if (placeAtWorldD(d, -shoulderX, 0, Math.PI)) {
          wBeamInst.setMatrixAt(wBeamIdx++, dummy.matrix);
        }
        if (placeAtWorldD(d, shoulderX, 0, 0)) {
          wBeamInst.setMatrixAt(wBeamIdx++, dummy.matrix);
        }
      }
    }
    wBeamInst.count = wBeamIdx;
    wBeamInst.instanceMatrix.needsUpdate = true;
    parapetInst.count = parapetIdx;
    parapetInst.instanceMatrix.needsUpdate = true;

    // C) Rust-Red Malabar Laterite Compound Walls (#8C3B2B) along NH-66 Malabar Coast
    let lateriteIdx = 0;
    if (isCoastal) {
      const wallStep = SLICE_STEP_M;
      const firstWallD = Math.floor(Math.max(0, distanceM - 12) / wallStep) * wallStep;
      for (
        let d = firstWallD;
        d < distanceM + 200 && lateriteIdx < MAX_LATERITE_WALLS;
        d += wallStep
      ) {
        // Rhythmic village compound wall stretches with driveway gaps
        const blockHash = Math.floor(d / wallStep) % 18;
        if (blockHash < 11) {
          if (placeAtWorldD(d, -(shoulderX + 1.55), 0.66)) {
            lateriteInst.setMatrixAt(lateriteIdx++, dummy.matrix);
          }
        }
      }
    }
    lateriteInst.count = lateriteIdx;
    lateriteInst.instanceMatrix.needsUpdate = true;

    // D) Stepped Emerald-Green Tea Plantation Terraces (Munnar Gap Road NH-85)
    let teaIdx = 0;
    if (isMunnar) {
      const teaStep = 6.4;
      const firstTeaD = Math.floor(Math.max(0, distanceM - 14) / teaStep) * teaStep;
      for (
        let d = firstTeaD;
        d < distanceM + 205 && teaIdx + 5 < MAX_TEA_TERRACES;
        d += teaStep
      ) {
        // 3 stepped hillside tiers rising on the left + 2 tiers on the right
        for (let tier = 0; tier < 3; tier++) {
          const latL = -(shoulderX + 2.4 + tier * 3.4);
          const yL = 0.55 + tier * 1.15;
          if (placeAtWorldD(d, latL, yL)) {
            teaTerraceInst.setMatrixAt(teaIdx++, dummy.matrix);
          }
        }
        for (let tier = 0; tier < 2; tier++) {
          const latR = shoulderX + 2.6 + tier * 3.5;
          const yR = 0.5 + tier * 1.05;
          if (placeAtWorldD(d, latR, yR)) {
            teaTerraceInst.setMatrixAt(teaIdx++, dummy.matrix);
          }
        }
      }
    }
    teaTerraceInst.count = teaIdx;
    teaTerraceInst.instanceMatrix.needsUpdate = true;

    // E) Yellow HAIRPIN BEND Chevron Signs (Wayanad Churam) & Kerala PWD Km Stones (SH-21)
    let chevronIdx = 0;
    if (isGhats) {
      const chevStep = 14;
      const firstChevD = Math.floor(Math.max(0, distanceM - 10) / chevStep) * chevStep;
      for (
        let d = firstChevD;
        d < distanceM + 200 && chevronIdx < MAX_CHEVRON_SIGNS;
        d += chevStep
      ) {
        const samp = getRouteSampleAtDistance(routeId, d, manualInclinePct);
        if (Math.abs(samp.curvature) > 0.35) {
          // Place chevron on the outside of the hairpin bend facing the oncoming rider
          const outerSide = samp.curvature > 0 ? -1 : 1;
          const latX = outerSide * (shoulderX + 0.45);
          if (placeAtWorldD(d, latX, 1.15, outerSide * -0.22)) {
            chevronInst.setMatrixAt(chevronIdx++, dummy.matrix);
          }
        }
      }
    }
    chevronInst.count = chevronIdx;
    chevronInst.instanceMatrix.needsUpdate = true;

    let pwdIdx = 0;
    if (isAthirappilly) {
      const pwdStep = 36;
      const firstPwdD = Math.floor(Math.max(0, distanceM - 10) / pwdStep) * pwdStep;
      for (let d = firstPwdD; d < distanceM + 200 && pwdIdx < MAX_PWD_STONES; d += pwdStep) {
        if (placeAtWorldD(d, shoulderX + 0.45, 0.34, -0.18)) {
          pwdStoneInst.setMatrixAt(pwdIdx++, dummy.matrix);
        }
      }
    }
    pwdStoneInst.count = pwdIdx;
    pwdStoneInst.instanceMatrix.needsUpdate = true;

    // F) Procedural Tropical Kerala Flora (Coconut Palms, Broadleaf Canopy & Bamboo Arches)
    let palmIdx = 0;
    let broadIdx = 0;
    let bambooIdx = 0;

    if (isCoastal) {
      // NH-66 Malabar Coast: Dense leaning Kerala Coconut Palm Groves on both sides
      const palmStep = 10;
      const firstPalmD = Math.floor(Math.max(0, distanceM - 12) / palmStep) * palmStep;
      for (
        let d = firstPalmD;
        d < distanceM + 205 && palmIdx + 1 < MAX_PALM_TREES;
        d += palmStep
      ) {
        const hash = Math.abs(Math.floor(d / palmStep));
        const latL = -(shoulderX + 2.6 + (hash % 4) * 1.45);
        const leanL = -0.14 - (hash % 3) * 0.06; // Lean gracefully toward road
        const scaleL = 0.88 + (hash % 4) * 0.12;
        if (placeAtWorldD(d, latL, 0, (hash * 1.3) % (Math.PI * 2))) {
          dummy.rotation.z = leanL;
          dummy.scale.setScalar(scaleL);
          dummy.updateMatrix();
          palmTrunkInst.setMatrixAt(palmIdx, dummy.matrix);
          palmCrownInst.setMatrixAt(palmIdx, dummy.matrix);
          palmIdx++;
        }

        const latR = shoulderX + 2.2 + ((hash + 2) % 4) * 1.5;
        const leanR = 0.14 + ((hash + 1) % 3) * 0.06;
        const scaleR = 0.85 + ((hash + 2) % 4) * 0.12;
        if (placeAtWorldD(d + 5, latR, 0, (hash * 2.1) % (Math.PI * 2))) {
          dummy.rotation.z = leanR;
          dummy.scale.setScalar(scaleR);
          dummy.updateMatrix();
          palmTrunkInst.setMatrixAt(palmIdx, dummy.matrix);
          palmCrownInst.setMatrixAt(palmIdx, dummy.matrix);
          palmIdx++;
        }
      }
    } else if (isAthirappilly) {
      // Athirappilly – Valparai SH-21: Overhanging Broadleaf Rainforest Canopy + Bamboo Arches
      const forestStep = 11;
      const firstForD = Math.floor(Math.max(0, distanceM - 12) / forestStep) * forestStep;
      for (let d = firstForD; d < distanceM + 205; d += forestStep) {
        const hash = Math.abs(Math.floor(d / forestStep));
        if (broadIdx + 1 < MAX_BROADLEAF_TREES) {
          const latL = -(shoulderX + 2.6 + (hash % 3) * 1.6);
          const scL = 0.92 + (hash % 4) * 0.15;
          if (placeAtWorldD(d, latL, 0, hash * 0.9)) {
            dummy.scale.setScalar(scL);
            dummy.updateMatrix();
            broadTrunkInst.setMatrixAt(broadIdx, dummy.matrix);
            broadCanopyInst.setMatrixAt(broadIdx, dummy.matrix);
            broadIdx++;
          }

          const latR = shoulderX + 2.6 + ((hash + 1) % 3) * 1.6;
          const scR = 0.9 + ((hash + 2) % 4) * 0.15;
          if (placeAtWorldD(d + 5.5, latR, 0, hash * 1.7)) {
            dummy.scale.setScalar(scR);
            dummy.updateMatrix();
            broadTrunkInst.setMatrixAt(broadIdx, dummy.matrix);
            broadCanopyInst.setMatrixAt(broadIdx, dummy.matrix);
            broadIdx++;
          }
        }

        // Overarching Bamboo clusters leaning across SH-21
        if (hash % 2 === 0 && bambooIdx + 1 < MAX_BAMBOO_CLUMPS) {
          if (placeAtWorldD(d + 2.5, -(shoulderX + 1.15), 0, 0.1)) {
            dummy.rotation.z = -0.22; // Arch inward over road
            dummy.scale.setScalar(1.05);
            dummy.updateMatrix();
            bambooInst.setMatrixAt(bambooIdx++, dummy.matrix);
          }
          if (placeAtWorldD(d + 8, shoulderX + 1.15, 0, Math.PI - 0.1)) {
            dummy.rotation.z = -0.22;
            dummy.scale.setScalar(1.05);
            dummy.updateMatrix();
            bambooInst.setMatrixAt(bambooIdx++, dummy.matrix);
          }
        }
      }
    } else if (isMunnar) {
      // Munnar Gap Road NH-85: Tall Slender Silver-Oak shade trees scattered across tea terraces
      const oakStep = 18;
      const firstOakD = Math.floor(Math.max(0, distanceM - 12) / oakStep) * oakStep;
      for (
        let d = firstOakD;
        d < distanceM + 205 && bambooIdx + 1 < MAX_BAMBOO_CLUMPS;
        d += oakStep
      ) {
        const hash = Math.abs(Math.floor(d / oakStep));
        if (placeAtWorldD(d, -(shoulderX + 4.8 + (hash % 2) * 3.2), 1.4, hash * 1.1)) {
          dummy.scale.setScalar(0.95 + (hash % 3) * 0.14);
          dummy.updateMatrix();
          bambooInst.setMatrixAt(bambooIdx++, dummy.matrix);
        }
        if (placeAtWorldD(d + 9, shoulderX + 5.2 + ((hash + 1) % 2) * 3.0, 1.3, hash * 1.9)) {
          dummy.scale.setScalar(0.92 + ((hash + 1) % 3) * 0.14);
          dummy.updateMatrix();
          bambooInst.setMatrixAt(bambooIdx++, dummy.matrix);
        }
      }
    } else if (isGhats) {
      // Wayanad Churam: Broadleaf cliffside trees perched along upper granite ledges
      const ghatTreeStep = 18;
      const firstGhatD = Math.floor(Math.max(0, distanceM - 12) / ghatTreeStep) * ghatTreeStep;
      for (
        let d = firstGhatD;
        d < distanceM + 200 && broadIdx < MAX_BROADLEAF_TREES;
        d += ghatTreeStep
      ) {
        const hash = Math.abs(Math.floor(d / ghatTreeStep));
        if (placeAtWorldD(d, -(shoulderX + 6.5), 3.2, hash * 1.4)) {
          dummy.scale.setScalar(0.88 + (hash % 3) * 0.14);
          dummy.updateMatrix();
          broadTrunkInst.setMatrixAt(broadIdx, dummy.matrix);
          broadCanopyInst.setMatrixAt(broadIdx, dummy.matrix);
          broadIdx++;
        }
      }
    }

    palmTrunkInst.count = palmIdx;
    palmCrownInst.count = palmIdx;
    palmTrunkInst.instanceMatrix.needsUpdate = true;
    palmCrownInst.instanceMatrix.needsUpdate = true;

    broadTrunkInst.count = broadIdx;
    broadCanopyInst.count = broadIdx;
    broadTrunkInst.instanceMatrix.needsUpdate = true;
    broadCanopyInst.instanceMatrix.needsUpdate = true;

    bambooInst.count = bambooIdx;
    bambooInst.instanceMatrix.needsUpdate = true;
  };

  return {
    group,
    setWeather,
    update,
    dispose: () => {
      curbTex.dispose();
      parapetTex.dispose();
      lateriteTex.dispose();
      chevronTex.dispose();
      pwdKmTex.dispose();

      roadGeo.dispose();
      roadMat.dispose();
      leftCurbGeo.dispose();
      rightCurbGeo.dispose();
      curbMat.dispose();
      leftTerrainGeo.dispose();
      rightTerrainGeo.dispose();
      leftTerrainMat.dispose();
      rightTerrainMat.dispose();
      seaGeo.dispose();
      seaMat.dispose();
      sunGeo.dispose();
      sunMat.dispose();
      reflectorGeo.dispose();
      reflectorMat.dispose();
      wBeamGeo.dispose();
      wBeamMat.dispose();
      parapetGeo.dispose();
      parapetMat.dispose();
      lateriteGeo.dispose();
      lateriteMat.dispose();
      teaTerraceGeo.dispose();
      teaTerraceMat.dispose();
      chevronGeo.dispose();
      chevronMat.dispose();
      pwdStoneGeo.dispose();
      pwdStoneMat.dispose();
      palmTrunkGeo.dispose();
      palmTrunkMat.dispose();
      palmCrownGeo.dispose();
      palmCrownMat.dispose();
      broadTrunkGeo.dispose();
      broadTrunkMat.dispose();
      broadCanopyGeo.dispose();
      broadCanopyMat.dispose();
      bambooGeo.dispose();
      bambooMat.dispose();
    },
  };
}
