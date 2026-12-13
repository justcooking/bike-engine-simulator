import * as THREE from 'three';
import { getRouteProfile, getRouteSampleAtDistance } from '../data/routes';
import type { RoadRouteId } from '../data/routes';
import type { ProceduralTextureLibrary } from './proceduralTextures';

export type WeatherPreset = 'golden-dusk' | 'night-touge' | 'monsoon-wet';

const SLICE_COUNT = 72;
const SLICE_STEP_M = 3.2;
const BEHIND_SLICES = 5;
const ROAD_HALF_WIDTH = 4.5;
const CURB_WIDTH = 0.62;
const TERRAIN_EXTENT = 40;
const MAX_REFLECTORS = 84;
const MAX_POSTS = 72;
const MAX_TREES = 48;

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

function createToonGradientTexture(): THREE.DataTexture {
  const data = new Uint8Array([
    68, 68, 68, 255,
    132, 132, 132, 255,
    198, 198, 198, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function createApexCurbTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // High-contrast red-and-white painted racing apex curbs with bold ink borders
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(0, 0, 64, 128);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 128, 64, 128);
    ctx.fillStyle = '#09090B';
    ctx.fillRect(0, 0, 6, 256);
    ctx.fillRect(58, 0, 6, 256);
    ctx.fillRect(0, 125, 64, 5);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 34);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildRibbonGeometry(sliceCount: number): THREE.BufferGeometry {
  const vertCount = sliceCount * 2;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  for (let i = 0; i < sliceCount; i++) {
    const v = i / (sliceCount - 1);
    uvs[i * 4] = 0;
    uvs[i * 4 + 1] = v;
    uvs[i * 4 + 2] = 1;
    uvs[i * 4 + 3] = v;

    normals[i * 6 + 1] = 1;
    normals[i * 6 + 4] = 1;

    if (i < sliceCount - 1) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

export function createDynamicTrackSystem(
  textures: ProceduralTextureLibrary,
): DynamicTrackSystem {
  const group = new THREE.Group();
  const toonGrad = createToonGradientTexture();
  const curbTex = createApexCurbTexture();

  // 1. High-Contrast Stylized Asphalt Ribbon
  const roadGeo = buildRibbonGeometry(SLICE_COUNT);
  const roadMat = new THREE.MeshStandardMaterial({
    map: textures.asphalt.albedoMap,
    roughnessMap: textures.asphalt.roughnessMap,
    bumpMap: textures.asphalt.bumpMap,
    bumpScale: 0.04,
    roughness: 0.85,
    metalness: 0.08,
  });
  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  roadMesh.frustumCulled = false;
  group.add(roadMesh);

  // 2. Red-and-White Painted Apex Curbs
  const leftCurbGeo = buildRibbonGeometry(SLICE_COUNT);
  const rightCurbGeo = buildRibbonGeometry(SLICE_COUNT);
  const curbMat = new THREE.MeshToonMaterial({
    map: curbTex,
    gradientMap: toonGrad,
  });
  const leftCurbMesh = new THREE.Mesh(leftCurbGeo, curbMat);
  const rightCurbMesh = new THREE.Mesh(rightCurbGeo, curbMat);
  leftCurbMesh.frustumCulled = false;
  rightCurbMesh.frustumCulled = false;
  group.add(leftCurbMesh, rightCurbMesh);

  // 3. Cel-Shaded Terrain & Tiered Ghat Cliffs
  const leftTerrainGeo = buildRibbonGeometry(SLICE_COUNT);
  const rightTerrainGeo = buildRibbonGeometry(SLICE_COUNT);
  const terrainMat = new THREE.MeshToonMaterial({
    color: 0x16242f,
    gradientMap: toonGrad,
  });
  const leftTerrainMesh = new THREE.Mesh(leftTerrainGeo, terrainMat);
  const rightTerrainMesh = new THREE.Mesh(rightTerrainGeo, terrainMat);
  leftTerrainMesh.frustumCulled = false;
  rightTerrainMesh.frustumCulled = false;
  group.add(leftTerrainMesh, rightTerrainMesh);

  // 4. Reflective Arabian Sea Water Plane + Stylized Dusk Sun
  const seaGeo = new THREE.PlaneGeometry(520, 460);
  const seaMat = new THREE.MeshStandardMaterial({
    color: 0x0f2d47,
    emissive: 0x261729,
    emissiveIntensity: 0.4,
    roughness: 0.16,
    metalness: 0.72,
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

  // 5. InstancedMesh: Glowing Cat's-Eye Lane Reflectors
  const reflectorGeo = new THREE.BoxGeometry(0.2, 0.065, 0.3);
  const reflectorMat = new THREE.MeshStandardMaterial({
    color: 0xfde047,
    emissive: 0xf59e0b,
    emissiveIntensity: 2.2,
    roughness: 0.2,
    metalness: 0.4,
  });
  const reflectorInst = new THREE.InstancedMesh(reflectorGeo, reflectorMat, MAX_REFLECTORS);
  reflectorInst.frustumCulled = false;
  group.add(reflectorInst);

  // 6. InstancedMesh: Cel-Shaded Steel W-Beam Guardrails + Dark-Ink BackSide Outlines
  const postGeo = new THREE.BoxGeometry(0.18, 0.85, 2.8);
  const postMat = new THREE.MeshToonMaterial({
    color: 0xd1dae6,
    gradientMap: toonGrad,
  });
  const guardrailInst = new THREE.InstancedMesh(postGeo, postMat, MAX_POSTS);
  guardrailInst.frustumCulled = false;
  group.add(guardrailInst);

  const postOutlineGeo = new THREE.BoxGeometry(0.23, 0.91, 2.86);
  const inkOutlineMat = new THREE.MeshBasicMaterial({
    color: 0x09090b,
    side: THREE.BackSide,
  });
  const guardrailOutlineInst = new THREE.InstancedMesh(postOutlineGeo, inkOutlineMat, MAX_POSTS);
  guardrailOutlineInst.frustumCulled = false;
  group.add(guardrailOutlineInst);

  // 7. InstancedMesh: Stylized Tiered Mountain / Coastal Trees
  const treeGeo = new THREE.ConeGeometry(2.6, 9.8, 6);
  const treeMat = new THREE.MeshToonMaterial({
    color: 0x14532d,
    gradientMap: toonGrad,
  });
  const treeInst = new THREE.InstancedMesh(treeGeo, treeMat, MAX_TREES);
  treeInst.frustumCulled = false;
  group.add(treeInst);

  const centerX = new Float32Array(SLICE_COUNT);
  const centerY = new Float32Array(SLICE_COUNT);
  const centerZ = new Float32Array(SLICE_COUNT);
  const yawArr = new Float32Array(SLICE_COUNT);
  const dummy = new THREE.Object3D();

  const setWeather = (weather: WeatherPreset): void => {
    if (weather === 'monsoon-wet') {
      roadMat.roughness = 0.24;
      roadMat.metalness = 0.28;
      roadMat.bumpScale = 0.02;
      reflectorMat.emissiveIntensity = 2.6;
      terrainMat.color.setHex(0x0f1d28);
      treeMat.color.setHex(0x0f3d26);
    } else if (weather === 'night-touge') {
      roadMat.roughness = 0.78;
      roadMat.metalness = 0.12;
      roadMat.bumpScale = 0.04;
      reflectorMat.emissiveIntensity = 3.5;
      terrainMat.color.setHex(0x090f18);
      treeMat.color.setHex(0x0a2619);
    } else {
      roadMat.roughness = 0.85;
      roadMat.metalness = 0.08;
      roadMat.bumpScale = 0.04;
      reflectorMat.emissiveIntensity = 2.0;
      terrainMat.color.setHex(0x16242f);
      treeMat.color.setHex(0x14532d);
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
    seaMesh.visible = isCoastal;
    sunMesh.visible = isCoastal && weather === 'golden-dusk';
    treeInst.visible = isGhats || isCoastal;

    if (sunMesh.visible) {
      sunMesh.position.y = 20 + Math.sin(timeSec * 0.2) * 0.6;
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
      yaw += sample.curvature * 0.022 * SLICE_STEP_M;
      const slope = sample.gradePct / 100;
      x += Math.sin(yaw) * SLICE_STEP_M;
      z -= Math.cos(yaw) * SLICE_STEP_M;
      y += slope * SLICE_STEP_M;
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
      yaw -= sample.curvature * 0.022 * SLICE_STEP_M;
      const slope = sample.gradePct / 100;
      x -= Math.sin(yaw) * SLICE_STEP_M;
      z += Math.cos(yaw) * SLICE_STEP_M;
      y -= slope * SLICE_STEP_M;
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

    const cliffLiftL = isGhats ? 15.5 : 0.25;
    const cliffLiftR = isGhats ? -6.5 : isCoastal ? -1.4 : 0.25;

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
      lcPos.setXYZ(vL, cx - rightX * curbOuter, cy + 0.045, cz - rightZ * curbOuter);
      lcPos.setXYZ(vR, cx - rightX * ROAD_HALF_WIDTH, cy + 0.02, cz - rightZ * ROAD_HALF_WIDTH);

      rcPos.setXYZ(vL, cx + rightX * ROAD_HALF_WIDTH, cy + 0.02, cz + rightZ * ROAD_HALF_WIDTH);
      rcPos.setXYZ(vR, cx + rightX * curbOuter, cy + 0.045, cz + rightZ * curbOuter);

      ltPos.setXYZ(
        vL,
        cx - rightX * (curbOuter + TERRAIN_EXTENT),
        cy + cliffLiftL,
        cz - rightZ * (curbOuter + TERRAIN_EXTENT),
      );
      ltPos.setXYZ(vR, cx - rightX * curbOuter, cy - 0.05, cz - rightZ * curbOuter);

      rtPos.setXYZ(vL, cx + rightX * curbOuter, cy - 0.05, cz + rightZ * curbOuter);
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

    let refIdx = 0;
    let postIdx = 0;
    let treeIdx = 0;
    const baseSliceWorldD = distanceM - BEHIND_SLICES * SLICE_STEP_M;

    const placeAtWorldD = (
      worldD: number,
      lateralOffset: number,
      yOffset: number,
      scaleX = 1,
      scaleY = 1,
      scaleZ = 1,
    ): boolean => {
      const fIdx = (worldD - baseSliceWorldD) / SLICE_STEP_M;
      const i0 = Math.floor(fIdx);
      if (i0 < 0 || i0 >= SLICE_COUNT - 1) {
        return false;
      }
      const frac = fIdx - i0;
      const cx = centerX[i0] + (centerX[i0 + 1] - centerX[i0]) * frac;
      const cy = centerY[i0] + (centerY[i0 + 1] - centerY[i0]) * frac;
      const cz = centerZ[i0] + (centerZ[i0 + 1] - centerZ[i0]) * frac;
      const yawAt = yawArr[i0] + (yawArr[i0 + 1] - yawArr[i0]) * frac;

      const rightX = Math.cos(yawAt);
      const rightZ = Math.sin(yawAt);
      dummy.position.set(
        cx + rightX * lateralOffset,
        cy + yOffset,
        cz + rightZ * lateralOffset,
      );
      dummy.rotation.set(0, -yawAt, 0);
      dummy.scale.set(scaleX, scaleY, scaleZ);
      dummy.updateMatrix();
      return true;
    };

    const refStep = 8;
    const firstRef = Math.floor(Math.max(0, distanceM - 8) / refStep) * refStep;
    for (let d = firstRef; d < distanceM + 215 && refIdx + 1 < MAX_REFLECTORS; d += refStep) {
      if (placeAtWorldD(d, -(ROAD_HALF_WIDTH - 0.15), 0.04)) {
        reflectorInst.setMatrixAt(refIdx++, dummy.matrix);
      }
      if (placeAtWorldD(d, ROAD_HALF_WIDTH - 0.15, 0.04)) {
        reflectorInst.setMatrixAt(refIdx++, dummy.matrix);
      }
    }
    reflectorInst.count = refIdx;
    reflectorInst.instanceMatrix.needsUpdate = true;

    const railStep = 6;
    const firstRail = Math.floor(Math.max(0, distanceM - 12) / railStep) * railStep;
    for (let d = firstRail; d < distanceM + 205 && postIdx + 1 < MAX_POSTS; d += railStep) {
      if (placeAtWorldD(d, -(ROAD_HALF_WIDTH + CURB_WIDTH + 0.35), 0.55)) {
        guardrailInst.setMatrixAt(postIdx, dummy.matrix);
        guardrailOutlineInst.setMatrixAt(postIdx, dummy.matrix);
        postIdx++;
      }
      if (placeAtWorldD(d, ROAD_HALF_WIDTH + CURB_WIDTH + 0.35, 0.55)) {
        guardrailInst.setMatrixAt(postIdx, dummy.matrix);
        guardrailOutlineInst.setMatrixAt(postIdx, dummy.matrix);
        postIdx++;
      }
    }
    guardrailInst.count = postIdx;
    guardrailOutlineInst.count = postIdx;
    guardrailInst.instanceMatrix.needsUpdate = true;
    guardrailOutlineInst.instanceMatrix.needsUpdate = true;

    if (treeInst.visible) {
      const treeStep = 14;
      const firstTree = Math.floor(Math.max(0, distanceM - 10) / treeStep) * treeStep;
      for (let d = firstTree; d < distanceM + 210 && treeIdx + 1 < MAX_TREES; d += treeStep) {
        const hScale = 0.8 + ((d * 37) % 10) * 0.07;
        if (placeAtWorldD(d, -(ROAD_HALF_WIDTH + 5.2), 4.2 * hScale, 1, hScale, 1)) {
          treeInst.setMatrixAt(treeIdx++, dummy.matrix);
        }
        if (isGhats && placeAtWorldD(d + 5, ROAD_HALF_WIDTH + 6.5, 2.5 * hScale, 0.9, hScale * 0.85, 0.9)) {
          treeInst.setMatrixAt(treeIdx++, dummy.matrix);
        }
      }
    }
    treeInst.count = treeIdx;
    treeInst.instanceMatrix.needsUpdate = true;
  };

  return {
    group,
    setWeather,
    update,
    dispose: () => {
      toonGrad.dispose();
      curbTex.dispose();
      roadGeo.dispose();
      roadMat.dispose();
      leftCurbGeo.dispose();
      rightCurbGeo.dispose();
      curbMat.dispose();
      leftTerrainGeo.dispose();
      rightTerrainGeo.dispose();
      terrainMat.dispose();
      seaGeo.dispose();
      seaMat.dispose();
      sunGeo.dispose();
      sunMat.dispose();
      reflectorGeo.dispose();
      reflectorMat.dispose();
      postGeo.dispose();
      postMat.dispose();
      postOutlineGeo.dispose();
      inkOutlineMat.dispose();
      treeGeo.dispose();
      treeMat.dispose();
    },
  };
}
