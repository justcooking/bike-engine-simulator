import * as THREE from 'three';
import type { TrafficArchetype, TrafficLiveryVariant } from '../physics/traffic';

export interface TrafficMeshSlot {
  root: THREE.Group;
  archetype: TrafficArchetype;
  livery: TrafficLiveryVariant;
  wheels: THREE.Mesh[];
  tailLightMat: THREE.MeshStandardMaterial;
  headlightMat: THREE.MeshStandardMaterial;
  leftBlinkerMat: THREE.MeshStandardMaterial;
  rightBlinkerMat: THREE.MeshStandardMaterial;
  bumperReflectMat: THREE.MeshStandardMaterial;
  tailTrailLeft: THREE.Mesh;
  tailTrailRight: THREE.Mesh;
  tailTrailMat: THREE.MeshBasicMaterial;
  wetShimmerMesh: THREE.Mesh;
  wetShimmerMat: THREE.MeshBasicMaterial;
  vortexLeft: THREE.Mesh | null;
  vortexRight: THREE.Mesh | null;
  vortexMat: THREE.MeshBasicMaterial | null;
  dispose: () => void;
}

function createExtrudedSideProfile(
  points: readonly [number, number][],
  widthM: number,
  bevelSize = 0.04,
  bevelThickness = 0.04,
  curveSegments = 8,
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    shape.lineTo(points[i][0], points[i][1]);
  }
  shape.closePath();

  const extrudeWidth = Math.max(0.1, widthM - bevelThickness * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: extrudeWidth,
    bevelEnabled: bevelSize > 0,
    bevelSegments: 3,
    steps: 1,
    bevelSize,
    bevelThickness,
    curveSegments,
  });

  // Center extrusion along X, then map Shape X -> local Z and Shape Y -> local Y
  geo.translate(0, 0, -extrudeWidth * 0.5);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function createBusDestinationTexture(livery: TrafficLiveryVariant): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 48;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#090d14';
    ctx.fillRect(0, 0, 256, 48);
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, 252, 44);

    ctx.fillStyle = livery === 0 ? '#fbbf24' : '#34d399';
    ctx.font = '800 17px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      livery === 0 ? 'KOZHIKODE · KALPETTA' : 'KANNUR · THALASSERY',
      128,
      25,
    );
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createLicensePlateTexture(isCommercial: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 36;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = isCommercial ? '#facc15' : '#f8fafc';
    ctx.fillRect(0, 0, 128, 36);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, 124, 32);
    ctx.fillStyle = '#090d16';
    ctx.font = '800 15px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isCommercial ? 'KL 11 AB 4821' : 'KL 18 M 7094', 64, 19);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createHazardStripeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#facc15';
    ctx.fillRect(0, 0, 128, 32);
    ctx.fillStyle = '#dc2626';
    for (let x = -32; x < 160; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 32);
      ctx.lineTo(x + 16, 32);
      ctx.lineTo(x + 32, 0);
      ctx.lineTo(x + 16, 0);
      ctx.closePath();
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Pass 3: Smooth Extruded & Beveled Vehicle Silhouettes
 * Builds aerodynamic side-profile bodies, sculpted wheel-well arches, recessed flush glass,
 * rounded KSRTC Aanavandi bus roofs, and detailed National Permit lorry cabins.
 */
export function buildTrafficVehicleMesh(
  archetype: TrafficArchetype,
  livery: TrafficLiveryVariant,
  contactShadowTex: THREE.CanvasTexture,
): TrafficMeshSlot {
  const root = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const texs: THREE.Texture[] = [];
  const wheels: THREE.Mesh[] = [];

  const trackG = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const trackM = <T extends THREE.Material>(m: T): T => {
    mats.push(m);
    return m;
  };
  const trackT = <T extends THREE.Texture>(t: T): T => {
    texs.push(t);
    return t;
  };

  const makePaintMat = (hex: number): THREE.MeshPhysicalMaterial =>
    trackM(
      new THREE.MeshPhysicalMaterial({
        color: hex,
        roughness: 0.2,
        metalness: 0.34,
        clearcoat: 1.0,
        clearcoatRoughness: 0.08,
        envMapIntensity: 1.5,
      }),
    );

  const makeMatteMat = (hex: number, roughness = 0.78): THREE.MeshStandardMaterial =>
    trackM(
      new THREE.MeshStandardMaterial({
        color: hex,
        roughness,
        metalness: 0.14,
        envMapIntensity: 0.85,
      }),
    );

  const glassMat = trackM(
    new THREE.MeshPhysicalMaterial({
      color: 0x090f18,
      roughness: 0.06,
      metalness: 0.88,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.9,
    }),
  );

  const warmCabinGlassMat = trackM(
    new THREE.MeshPhysicalMaterial({
      color: 0x161412,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.24,
      roughness: 0.08,
      metalness: 0.82,
      clearcoat: 1.0,
      envMapIntensity: 1.75,
    }),
  );

  const chromeMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.96,
      roughness: 0.1,
      envMapIntensity: 1.75,
    }),
  );

  const tireMat = makeMatteMat(0x14171f, 0.86);
  const wheelWellMat = makeMatteMat(0x07090e, 0.95);
  const bumperMat = makeMatteMat(0x181e28, 0.6);

  const bumperReflectMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0x222b3a,
      emissive: 0xe0f2fe,
      emissiveIntensity: 0,
      roughness: 0.22,
      metalness: 0.8,
      envMapIntensity: 1.45,
    }),
  );

  const tailLightMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xef4444,
      emissiveIntensity: 2.0,
      roughness: 0.16,
    }),
  );
  const headlightMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      emissive: 0xe2e8f0,
      emissiveIntensity: 1.6,
      roughness: 0.12,
    }),
  );
  const leftBlinkerMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.15,
      roughness: 0.2,
    }),
  );
  const rightBlinkerMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.15,
      roughness: 0.2,
    }),
  );

  const addPart = (
    w: number,
    h: number,
    l: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    rx = 0,
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(trackG(new THREE.BoxGeometry(w, h, l)), mat);
    mesh.position.set(x, y, z);
    mesh.rotation.x = rx;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
    return mesh;
  };

  let widthM = 1.76;
  let lengthM = 3.92;
  let lightY = 0.64;
  let vortexLeft: THREE.Mesh | null = null;
  let vortexRight: THREE.Mesh | null = null;
  let vortexMat: THREE.MeshBasicMaterial | null = null;

  if (archetype === 'hatchback') {
    widthM = 1.76;
    lengthM = 3.92;
    lightY = 0.64;
    const bodyMat = makePaintMat(livery === 0 ? 0xe2e8f0 : 0x0284c7);

    // Sculpted extruded hatchback side silhouette with wheel-arch cutouts & sloped A/C pillars
    const hatchProfile: readonly [number, number][] = [
      [-1.92, 0.26],
      [-1.88, 0.56],
      [-1.68, 0.68],
      [-1.08, 0.78], // Hood cowl
      [-0.56, 1.24], // Sloped A-pillar windshield
      [0.88, 1.26], // Roofline
      [1.56, 0.84], // Angled rear hatch
      [1.88, 0.66],
      [1.92, 0.26],
      [1.54, 0.26],
      [1.42, 0.54], // Rear wheel-arch top
      [0.92, 0.54],
      [0.8, 0.26],
      [-0.8, 0.26],
      [-0.92, 0.54], // Front wheel-arch top
      [-1.42, 0.54],
      [-1.54, 0.26],
    ];
    const bodyGeo = trackG(createExtrudedSideProfile(hatchProfile, 1.68, 0.055, 0.065));
    const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    root.add(bodyMesh);

    // Extruded recessed greenhouse glass core (sits flush inside tapered upper cabin)
    const hatchGlassProfile: readonly [number, number][] = [
      [-1.04, 0.78],
      [-0.55, 1.22],
      [0.85, 1.24],
      [1.5, 0.84],
      [1.36, 0.76],
      [-0.94, 0.76],
    ];
    const glassGeo = trackG(createExtrudedSideProfile(hatchGlassProfile, 1.54, 0.02, 0.02));
    const glassMesh = new THREE.Mesh(glassGeo, glassMat);
    root.add(glassMesh);

    // Aerodynamic lower bumpers, front splitter & rear diffuser
    addPart(1.74, 0.18, 0.24, 0, 0.28, -1.86, bumperMat);
    addPart(1.74, 0.18, 0.24, 0, 0.28, 1.86, bumperReflectMat);
    addPart(1.12, 0.12, 0.06, 0, 0.44, -1.94, bumperMat);
    addPart(0.16, 0.09, 0.12, -0.9, 0.8, -0.68, bodyMat);
    addPart(0.16, 0.09, 0.12, 0.9, 0.8, -0.68, bodyMat);
  } else if (archetype === 'suv') {
    widthM = 1.96;
    lengthM = 4.64;
    lightY = 0.82;
    const bodyMat = makePaintMat(livery === 0 ? 0x27303f : 0xb45309);

    // Muscular extruded SUV silhouette with high hood, sculpted arches & rear roof spoiler
    const suvProfile: readonly [number, number][] = [
      [-2.28, 0.34],
      [-2.22, 0.76],
      [-1.96, 0.92],
      [-1.18, 0.98], // High SUV hood
      [-0.68, 1.52], // A-pillar windshield
      [1.46, 1.54], // Long SUV roof
      [1.98, 1.02], // Rear tailgate glass
      [2.22, 0.88],
      [2.28, 0.34],
      [1.82, 0.34],
      [1.68, 0.66], // Rear wheel-arch cutout
      [1.1, 0.66],
      [0.96, 0.34],
      [-0.96, 0.34],
      [-1.1, 0.66], // Front wheel-arch cutout
      [-1.68, 0.66],
      [-1.82, 0.34],
    ];
    const bodyGeo = trackG(createExtrudedSideProfile(suvProfile, 1.88, 0.065, 0.075));
    const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    root.add(bodyMesh);

    // Flush dark-tinted greenhouse glass volume
    const suvGlassProfile: readonly [number, number][] = [
      [-1.14, 0.98],
      [-0.66, 1.49],
      [1.42, 1.51],
      [1.93, 1.02],
      [1.76, 0.94],
      [-1.02, 0.94],
    ];
    const glassGeo = trackG(createExtrudedSideProfile(suvGlassProfile, 1.72, 0.02, 0.02));
    const glassMesh = new THREE.Mesh(glassGeo, glassMat);
    root.add(glassMesh);

    // Chrome roof rails, skid plates & wing mirrors
    addPart(0.05, 0.06, 2.1, -0.74, 1.62, 0.36, chromeMat);
    addPart(0.05, 0.06, 2.1, 0.74, 1.62, 0.36, chromeMat);
    addPart(1.94, 0.22, 0.24, 0, 0.36, -2.22, bumperMat);
    addPart(1.94, 0.22, 0.24, 0, 0.36, 2.22, bumperReflectMat);
    addPart(1.14, 0.14, 0.1, 0, 0.32, -2.3, chromeMat);
    addPart(0.18, 0.11, 0.14, -1.02, 1.02, -0.92, bodyMat);
    addPart(0.18, 0.11, 0.14, 1.02, 1.02, -0.92, bodyMat);
  } else if (archetype === 'bus') {
    // KSRTC "Aanavandi" (Venad Red & Warm Ivory) / Malabar Express Coach
    widthM = 2.46;
    lengthM = 10.2;
    lightY = 0.86;
    const lowerMat = makePaintMat(livery === 0 ? 0xb91c1c : 0x0f766e);
    const upperMat = makePaintMat(livery === 0 ? 0xfef3c7 : 0xf8fafc);
    const accentBandMat = makePaintMat(livery === 0 ? 0xf59e0b : 0xd97706);

    // Extruded beveled lower Venad Red skirt with front & twin rear wheel-well cutouts
    const busLowerProfile: readonly [number, number][] = [
      [-5.06, 0.34],
      [-5.04, 1.44],
      [5.04, 1.44],
      [5.06, 0.34],
      [4.18, 0.34],
      [4.04, 0.78],
      [3.36, 0.78],
      [3.22, 0.34],
      [2.56, 0.34],
      [2.42, 0.78],
      [1.74, 0.78],
      [1.6, 0.34],
      [-2.96, 0.34],
      [-3.1, 0.78],
      [-3.78, 0.78],
      [-3.92, 0.34],
    ];
    const lowerGeo = trackG(createExtrudedSideProfile(busLowerProfile, 2.42, 0.045, 0.05));
    const lowerMesh = new THREE.Mesh(lowerGeo, lowerMat);
    lowerMesh.castShadow = true;
    lowerMesh.receiveShadow = true;
    root.add(lowerMesh);

    // Gold waist belt molding
    addPart(2.45, 0.12, 10.12, 0, 1.48, 0, accentBandMat);

    // Extruded Warm Ivory upper cabin with rounded front/rear roof crown
    const busUpperProfile: readonly [number, number][] = [
      [-5.04, 1.52],
      [-4.96, 2.74],
      [-4.68, 2.98],
      [4.72, 2.98],
      [4.96, 2.74],
      [5.04, 1.52],
    ];
    const upperGeo = trackG(createExtrudedSideProfile(busUpperProfile, 2.38, 0.06, 0.07));
    const upperMesh = new THREE.Mesh(upperGeo, upperMat);
    upperMesh.castShadow = true;
    upperMesh.receiveShadow = true;
    root.add(upperMesh);

    // Recessed wrap-around front windshield & rear glass
    addPart(2.22, 1.02, 0.08, 0, 2.12, -5.03, glassMat, -0.07);
    addPart(2.12, 0.86, 0.08, 0, 2.2, 5.03, glassMat, 0.06);

    // 6 rhythmic side passenger window panes with warm interior cabin glow
    for (let p = 0; p < 6; p++) {
      const wz = -3.45 + p * 1.38;
      addPart(2.42, 0.78, 1.08, 0, 2.16, wz, warmCabinGlassMat);
    }

    // Glowing LED Destination Header Board (KOZHIKODE · KALPETTA / KANNUR · THALASSERY)
    const destTex = trackT(createBusDestinationTexture(livery));
    const destMat = trackM(
      new THREE.MeshStandardMaterial({
        map: destTex,
        emissive: 0xffffff,
        emissiveMap: destTex,
        emissiveIntensity: 1.4,
        roughness: 0.2,
      }),
    );
    const destGeo = trackG(new THREE.BoxGeometry(1.68, 0.28, 0.08));
    const destFront = new THREE.Mesh(destGeo, destMat);
    destFront.position.set(0, 2.76, -5.04);
    const destRear = new THREE.Mesh(destGeo, destMat);
    destRear.position.set(0, 2.76, 5.04);
    root.add(destFront, destRear);

    // Silver front grille slats, heavy bumpers & coach side mirrors
    for (let g = 0; g < 4; g++) {
      addPart(1.36, 0.04, 0.06, 0, 0.56 + g * 0.11, -5.08, chromeMat);
    }
    addPart(2.46, 0.24, 0.24, 0, 0.34, -5.08, bumperMat);
    addPart(2.46, 0.24, 0.24, 0, 0.34, 5.08, bumperReflectMat);
    addPart(0.14, 0.34, 0.18, -1.32, 2.15, -4.85, bumperMat);
    addPart(0.14, 0.34, 0.18, 1.32, 2.15, -4.85, bumperMat);
  } else {
    // Indian National Permit Goods Lorry: Beveled Driver Cab + Taller Corrugated Cargo Container
    widthM = 2.42;
    lengthM = 8.54;
    lightY = 0.8;
    const cabMat = makePaintMat(livery === 0 ? 0xd97706 : 0xb91c1c);
    const cargoMat = makeMatteMat(livery === 0 ? 0x475569 : 0x3f6212, 0.72);
    const hazardTex = trackT(createHazardStripeTexture());
    const hazardMat = trackM(
      new THREE.MeshStandardMaterial({
        map: hazardTex,
        emissive: 0xfacc15,
        emissiveIntensity: 0.25,
        roughness: 0.4,
      }),
    );

    // Steel ladder chassis frame & cylindrical diesel tank
    addPart(1.85, 0.24, 8.3, 0, 0.54, 0, bumperMat);
    const tankGeo = trackG(new THREE.CylinderGeometry(0.24, 0.24, 1.15, 14));
    tankGeo.rotateX(Math.PI / 2);
    const fuelTank = new THREE.Mesh(tankGeo, chromeMat);
    fuelTank.position.set(-0.96, 0.54, -0.9);
    root.add(fuelTank);

    // Extruded aerodynamic National Permit cab with sloped windshield & front wheel arch
    const cabProfile: readonly [number, number][] = [
      [-4.22, 0.42],
      [-4.18, 1.36],
      [-3.94, 2.16],
      [-3.68, 2.34],
      [-2.14, 2.34],
      [-2.14, 0.54],
      [-2.42, 0.54],
      [-2.56, 0.82],
      [-3.24, 0.82],
      [-3.38, 0.42],
    ];
    const cabGeo = trackG(createExtrudedSideProfile(cabProfile, 2.28, 0.055, 0.065));
    const cabMesh = new THREE.Mesh(cabGeo, cabMat);
    cabMesh.castShadow = true;
    cabMesh.receiveShadow = true;
    root.add(cabMesh);

    // Recessed cab windshield, side windows, chrome grille & roof marker lamps
    addPart(2.1, 0.68, 0.08, 0, 1.74, -4.08, glassMat, -0.26);
    addPart(2.3, 0.56, 0.95, 0, 1.74, -3.1, glassMat);
    addPart(2.34, 0.24, 0.24, 0, 0.4, -4.22, bumperMat);
    for (let g = 0; g < 3; g++) {
      addPart(1.32, 0.05, 0.06, 0, 0.78 + g * 0.12, -4.21, chromeMat);
    }
    for (const mx of [-0.75, 0, 0.75]) {
      addPart(0.14, 0.08, 0.12, mx, 2.38, -3.86, rightBlinkerMat);
    }

    // Taller beveled cargo container + vertical structural ribs + rear hazard tape
    const cargoGeo = trackG(
      createExtrudedSideProfile(
        [
          [-1.94, 0.66],
          [-1.94, 2.9],
          [4.18, 2.9],
          [4.18, 0.66],
        ],
        2.38,
        0.04,
        0.04,
      ),
    );
    const cargoMesh = new THREE.Mesh(cargoGeo, cargoMat);
    cargoMesh.castShadow = true;
    cargoMesh.receiveShadow = true;
    root.add(cargoMesh);

    for (let r = 0; r < 7; r++) {
      addPart(2.43, 2.24, 0.12, 0, 1.78, -1.65 + r * 0.92, bumperMat);
    }
    addPart(2.34, 0.22, 0.08, 0, 0.72, 4.2, hazardMat);
    addPart(2.36, 0.24, 0.22, 0, 0.44, 4.22, bumperReflectMat);
  }

  // Front & rear license plates
  const plateTex = trackT(createLicensePlateTexture(archetype === 'bus' || archetype === 'lorry'));
  const plateMat = trackM(
    new THREE.MeshStandardMaterial({
      map: plateTex,
      roughness: 0.35,
      metalness: 0.2,
    }),
  );
  const halfL = lengthM * 0.5;
  const plateGeo = trackG(new THREE.BoxGeometry(0.56, 0.15, 0.04));
  const frontPlate = new THREE.Mesh(plateGeo, plateMat);
  frontPlate.position.set(0, 0.42, -halfL - 0.03);
  const rearPlate = new THREE.Mesh(plateGeo, plateMat);
  rearPlate.position.set(0, 0.44, halfL + 0.03);
  root.add(frontPlate, rearPlate);

  // Grounding Ambient Occlusion Contact Shadow hugged 0.015m above tarmac
  const aoGeo = trackG(new THREE.PlaneGeometry(widthM * 1.28, lengthM * 1.14));
  aoGeo.rotateX(-Math.PI / 2);
  const aoMat = trackM(
    new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    }),
  );
  const aoPlane = new THREE.Mesh(aoGeo, aoMat);
  aoPlane.position.set(0, 0.015, 0);
  root.add(aoPlane);

  // Dark inner wheel-well liners + spinning alloy/steel wheels
  const wheelRadius = archetype === 'bus' || archetype === 'lorry' ? 0.44 : 0.34;
  const wheelGeo = trackG(new THREE.CylinderGeometry(wheelRadius, wheelRadius, 0.24, 18));
  wheelGeo.rotateZ(Math.PI / 2);
  const hubGeo = trackG(new THREE.CylinderGeometry(wheelRadius * 0.56, wheelRadius * 0.56, 0.25, 12));
  hubGeo.rotateZ(Math.PI / 2);
  const wellGeo = trackG(
    new THREE.CylinderGeometry(wheelRadius + 0.09, wheelRadius + 0.09, 0.34, 16, 1, false, 0, Math.PI),
  );
  wellGeo.rotateZ(Math.PI / 2);
  wellGeo.rotateY(Math.PI / 2);

  const wheelZs =
    archetype === 'bus' || archetype === 'lorry'
      ? [-lengthM * 0.34, lengthM * 0.2, lengthM * 0.36]
      : [-lengthM * 0.3, lengthM * 0.3];

  for (const wz of wheelZs) {
    for (const side of [-1, 1] as const) {
      const wx = side * (widthM * 0.45);
      const well = new THREE.Mesh(wellGeo, wheelWellMat);
      well.position.set(wx - side * 0.04, wheelRadius, wz);
      root.add(well);

      const wMesh = new THREE.Mesh(wheelGeo, tireMat);
      wMesh.position.set(wx, wheelRadius, wz);
      const hub = new THREE.Mesh(hubGeo, chromeMat);
      wMesh.add(hub);
      root.add(wMesh);
      wheels.push(wMesh);
    }
  }

  // Multi-cell horizontal LED tail/brake lamps, projector headlights & amber blinkers
  const tailGeo = trackG(new THREE.BoxGeometry(archetype === 'bus' ? 0.56 : 0.38, 0.14, 0.08));
  const headGeo = trackG(new THREE.BoxGeometry(0.4, 0.16, 0.08));
  const blinkGeo = trackG(new THREE.BoxGeometry(0.16, 0.14, 0.09));

  const lampX = widthM * 0.35;
  for (const side of [-1, 1] as const) {
    const tail = new THREE.Mesh(tailGeo, tailLightMat);
    tail.position.set(side * lampX, lightY, halfL + 0.01);
    const head = new THREE.Mesh(headGeo, headlightMat);
    head.position.set(side * lampX, lightY, -halfL - 0.01);

    const bMat = side === -1 ? leftBlinkerMat : rightBlinkerMat;
    const blinkRear = new THREE.Mesh(blinkGeo, bMat);
    blinkRear.position.set(side * (widthM * 0.45), lightY, halfL + 0.02);
    const blinkFront = new THREE.Mesh(blinkGeo, bMat);
    blinkFront.position.set(side * (widthM * 0.45), lightY, -halfL - 0.02);
    root.add(tail, head, blinkRear, blinkFront);
  }

  const tailTrailMat = trackM(
    new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  const trailGeo = trackG(new THREE.PlaneGeometry(0.18, 3.8));
  trailGeo.rotateX(-Math.PI / 2);
  const tailTrailLeft = new THREE.Mesh(trailGeo, tailTrailMat);
  tailTrailLeft.position.set(-lampX, lightY, halfL + 1.95);
  tailTrailLeft.visible = false;
  const tailTrailRight = new THREE.Mesh(trailGeo, tailTrailMat);
  tailTrailRight.position.set(lampX, lightY, halfL + 1.95);
  tailTrailRight.visible = false;
  root.add(tailTrailLeft, tailTrailRight);

  const wetShimmerMat = trackM(
    new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  const shimmerGeo = trackG(new THREE.PlaneGeometry(widthM * 0.92, 6.2));
  shimmerGeo.rotateX(-Math.PI / 2);
  const wetShimmerMesh = new THREE.Mesh(shimmerGeo, wetShimmerMat);
  wetShimmerMesh.position.set(0, 0.028, halfL + 3.1);
  wetShimmerMesh.visible = false;
  root.add(wetShimmerMesh);

  if (archetype === 'bus' || archetype === 'lorry' || archetype === 'suv') {
    vortexMat = trackM(
      new THREE.MeshBasicMaterial({
        color: 0xe2e8f0,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const vGeo = trackG(new THREE.PlaneGeometry(0.16, 9.5));
    vGeo.rotateX(-Math.PI / 2);
    vortexLeft = new THREE.Mesh(vGeo, vortexMat);
    vortexLeft.position.set(-widthM * 0.48, archetype === 'suv' ? 1.25 : 2.35, halfL + 4.8);
    vortexLeft.visible = false;
    vortexRight = new THREE.Mesh(vGeo, vortexMat);
    vortexRight.position.set(widthM * 0.48, archetype === 'suv' ? 1.25 : 2.35, halfL + 4.8);
    vortexRight.visible = false;
    root.add(vortexLeft, vortexRight);
  }

  root.rotation.order = 'YXZ';

  return {
    root,
    archetype,
    livery,
    wheels,
    tailLightMat,
    headlightMat,
    leftBlinkerMat,
    rightBlinkerMat,
    bumperReflectMat,
    tailTrailLeft,
    tailTrailRight,
    tailTrailMat,
    wetShimmerMesh,
    wetShimmerMat,
    vortexLeft,
    vortexRight,
    vortexMat,
    dispose: () => {
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
      texs.forEach((t) => t.dispose());
    },
  };
}
