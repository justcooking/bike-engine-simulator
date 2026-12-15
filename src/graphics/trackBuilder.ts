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

function createChamferedKerbTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Grounded stylized-realism red-and-stone-white concrete kerbs with bevel shading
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

    // Subtle expansion joint seam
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

  // 2. Continuous 3D Chamfered Kerbs (True PBR concrete/paint response)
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

  // 3. Grounded PBR Terrain & Ghat Cliff Shoulders
  const leftTerrainGeo = buildRibbonGeometry(SLICE_COUNT);
  const rightTerrainGeo = buildRibbonGeometry(SLICE_COUNT);
  const terrainMat = new THREE.MeshStandardMaterial({
    color: 0x18242b,
    roughness: 0.94,
    metalness: 0.03,
    envMapIntensity: 0.55,
  });
  const leftTerrainMesh = new THREE.Mesh(leftTerrainGeo, terrainMat);
  const rightTerrainMesh = new THREE.Mesh(rightTerrainGeo, terrainMat);
  leftTerrainMesh.receiveShadow = true;
  rightTerrainMesh.receiveShadow = true;
  leftTerrainMesh.frustumCulled = false;
  rightTerrainMesh.frustumCulled = false;
  group.add(leftTerrainMesh, rightTerrainMesh);

  // 4. Reflective Arabian Sea Water Plane + Dusk Sun Disc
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

  // 5. InstancedMesh: Glowing Cat's-Eye Lane Reflectors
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

  // 6. InstancedMesh: Galvanized Steel W-Beam Highway Guardrails (No cartoon ink outlines!)
  const postGeo = new THREE.BoxGeometry(0.18, 0.85, 2.8);
  const postMat = new THREE.MeshStandardMaterial({
    map: textures.brushedMetal.albedoMap,
    roughnessMap: textures.brushedMetal.roughnessMap,
    color: 0xcbd5e1,
    metalness: 0.88,
    roughness: 0.26,
    envMapIntensity: 1.3,
  });
  const guardrailInst = new THREE.InstancedMesh(postGeo, postMat, MAX_POSTS);
  guardrailInst.castShadow = true;
  guardrailInst.receiveShadow = true;
  guardrailInst.frustumCulled = false;
  group.add(guardrailInst);

  // 7. InstancedMesh: Roadside Tropical / Ghat Foliage
  const treeGeo = new THREE.ConeGeometry(2.6, 9.8, 7);
  const treeMat = new THREE.MeshStandardMaterial({
    color: 0x164a2c,
    roughness: 0.88,
    metalness: 0.03,
    envMapIntensity: 0.65,
  });
  const treeInst = new THREE.InstancedMesh(treeGeo, treeMat, MAX_TREES);
  treeInst.castShadow = true;
  treeInst.frustumCulled = false;
  group.add(treeInst);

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
      terrainMat.color.setHex(0x0f1d28);
      treeMat.color.setHex(0x0f3d26);
    } else if (weather === 'night-touge') {
      roadMat.roughness = 0.72;
      roadMat.metalness = 0.14;
      roadMat.bumpScale = 0.038;
      roadMat.envMapIntensity = 0.75;
      reflectorMat.emissiveIntensity = 3.8;
      terrainMat.color.setHex(0x090f18);
      treeMat.color.setHex(0x0a2619);
    } else {
      roadMat.roughness = 0.85;
      roadMat.metalness = 0.08;
      roadMat.bumpScale = 0.038;
      roadMat.envMapIntensity = 0.7;
      reflectorMat.emissiveIntensity = 2.1;
      terrainMat.color.setHex(0x18242b);
      treeMat.color.setHex(0x164a2c);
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
      // Chamfered 3D kerb profile: outer shoulder slightly higher than inner tarmac lip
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
      ltPos.setXYZ(vR, cx - rightX * curbOuter, cy - 0.02, cz - rightZ * curbOuter);

      rtPos.setXYZ(vL, cx + rightX * curbOuter, cy - 0.02, cz + rightZ * curbOuter);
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

    const placeAtWorldD = (worldD: number, lateralOffset: number, yOffset: number): boolean => {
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
      dummy.rotation.set(0, -yw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      return true;
    };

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

    const railStep = 6;
    const firstRail = Math.floor(Math.max(0, distanceM - 12) / railStep) * railStep;
    for (let d = firstRail; d < distanceM + 205 && postIdx + 1 < MAX_POSTS; d += railStep) {
      if (placeAtWorldD(d, -(ROAD_HALF_WIDTH + CURB_WIDTH + 0.35), 0.55)) {
        guardrailInst.setMatrixAt(postIdx++, dummy.matrix);
      }
      if (placeAtWorldD(d, ROAD_HALF_WIDTH + CURB_WIDTH + 0.35, 0.55)) {
        guardrailInst.setMatrixAt(postIdx++, dummy.matrix);
      }
    }
    guardrailInst.count = postIdx;
    guardrailInst.instanceMatrix.needsUpdate = true;

    if (treeInst.visible) {
      const treeStep = 14;
      const firstTree = Math.floor(Math.max(0, distanceM - 10) / treeStep) * treeStep;
      for (let d = firstTree; d < distanceM + 200 && treeIdx < MAX_TREES; d += treeStep) {
        const side = (d / treeStep) % 2 === 0 ? -1 : 1;
        const lat = side * (ROAD_HALF_WIDTH + 4.8 + ((d * 17) % 7));
        const yOff = isGhats && side < 0 ? 5.2 : 3.8;
        if (placeAtWorldD(d, lat, yOff)) {
          const scaleVar = 0.8 + ((d * 13) % 5) * 0.14;
          dummy.scale.set(scaleVar, scaleVar * 1.15, scaleVar);
          dummy.updateMatrix();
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
      treeGeo.dispose();
      treeMat.dispose();
    },
  };
}
