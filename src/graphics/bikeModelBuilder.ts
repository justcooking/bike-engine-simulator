import * as THREE from 'three';
import type { ProceduralTextureLibrary } from './proceduralTextures';

export interface BikeFlameEmitter {
  outer: THREE.Mesh;
  core: THREE.Mesh;
  outerMat: THREE.MeshBasicMaterial;
  coreMat: THREE.MeshBasicMaterial;
  light: THREE.PointLight;
  side: 'right' | 'left';
}

export interface BuiltBikeRig {
  root: THREE.Group;
  frontWheelGroup: THREE.Group;
  rearWheelGroup: THREE.Group;
  chassisBody: THREE.Group;
  swingarmPivot: THREE.Group;
  brakeDiscMaterial: THREE.MeshStandardMaterial;
  tailLightMaterial: THREE.MeshStandardMaterial;
  headlightMaterial: THREE.MeshStandardMaterial;
  exhaustCanisterMaterials: THREE.MeshToonMaterial[];
  flames: BikeFlameEmitter[];
  isTwinExhaust: boolean;
  dispose: () => void;
}

export interface SharedBikeBuilderAssets {
  toonGrad: THREE.DataTexture;
  inkOutlineMat: THREE.MeshBasicMaterial;
  textures: ProceduralTextureLibrary;
}

export function buildStylizedBikeMesh(
  engineId: string,
  activeExhaustId: string,
  shared: SharedBikeBuilderAssets,
): BuiltBikeRig {
  const { toonGrad, inkOutlineMat, textures } = shared;
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const makeToon = (color: number, map?: THREE.Texture): THREE.MeshToonMaterial =>
    trackMat(
      new THREE.MeshToonMaterial({
        color,
        map: map ?? null,
        gradientMap: toonGrad,
      }),
    );

  const addOutlined = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    outlineScale = 1.06,
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    const hull = new THREE.Mesh(geo, inkOutlineMat);
    hull.scale.setScalar(outlineScale);
    mesh.add(hull);
    parent.add(mesh);
    return mesh;
  };

  // Core per-instance materials
  const tireMat = makeToon(0x141923);
  const darkMetalMat = makeToon(0x1f2937);
  const chromeMat = makeToon(0xe2e8f0, textures.brushedMetal.albedoMap);
  const silverAluMat = makeToon(0xcbd5e1, textures.brushedMetal.albedoMap);
  const carbonMat = makeToon(0x334155, textures.carbon.albedoMap);
  const goldUsdMat = makeToon(0xd4af37);
  const ktmOrangeMat = makeToon(0xff6600);
  const kawiLimeMat = makeToon(0x65d126);

  const brakeDiscMaterial = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      emissive: 0xff4500,
      emissiveIntensity: 0,
      roughness: 0.3,
      metalness: 0.88,
    }),
  );

  const tailLightMaterial = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xef4444,
      emissiveIntensity: 1.8,
      roughness: 0.2,
    }),
  );

  const headlightMaterial = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfefce8,
      emissive: 0xfef08a,
      emissiveIntensity: 2.4,
      roughness: 0.15,
    }),
  );

  const root = new THREE.Group();
  const chassisBody = new THREE.Group();
  root.add(chassisBody);

  const swingarmPivot = new THREE.Group();
  swingarmPivot.position.set(0, 0.36, -0.56);
  chassisBody.add(swingarmPivot);

  const exhaustCanisterMaterials: THREE.MeshToonMaterial[] = [];
  const flames: BikeFlameEmitter[] = [];

  // Wheel helper supporting spoke count, rim color, and optional tire width / rim stripe
  const buildWheel = (opts: {
    radius: number;
    tireTube: number;
    spokeCount: number;
    rimMat: THREE.Material;
    spokeMat: THREE.Material;
    discSide: -1 | 1;
    rimStripeColor?: number;
  }): THREE.Group => {
    const wg = new THREE.Group();
    const tireGeo = trackGeo(new THREE.TorusGeometry(opts.radius - opts.tireTube * 0.72, opts.tireTube, 14, 28));
    const tire = addOutlined(wg, tireGeo, tireMat, 1.04);
    tire.rotation.y = Math.PI / 2;

    const rimGeo = trackGeo(new THREE.TorusGeometry(opts.radius - opts.tireTube * 1.45, 0.022, 10, 24));
    const rim = new THREE.Mesh(rimGeo, opts.rimMat);
    rim.rotation.y = Math.PI / 2;
    wg.add(rim);

    if (opts.rimStripeColor !== undefined) {
      const stripeGeo = trackGeo(
        new THREE.TorusGeometry(opts.radius - opts.tireTube * 1.38, 0.011, 8, 24),
      );
      const stripeMat = trackMat(
        new THREE.MeshBasicMaterial({ color: opts.rimStripeColor }),
      );
      const stripeL = new THREE.Mesh(stripeGeo, stripeMat);
      stripeL.rotation.y = Math.PI / 2;
      stripeL.position.x = -0.024;
      const stripeR = new THREE.Mesh(stripeGeo, stripeMat);
      stripeR.rotation.y = Math.PI / 2;
      stripeR.position.x = 0.024;
      wg.add(stripeL, stripeR);
    }

    const spokeLen = (opts.radius - opts.tireTube * 1.55) * 2;
    const spokeThick = opts.spokeCount >= 16 ? 0.0045 : 0.014;
    const spokeGeo = trackGeo(new THREE.CylinderGeometry(spokeThick, spokeThick, spokeLen, 6));
    const pairs = Math.max(3, Math.floor(opts.spokeCount / 2));
    for (let i = 0; i < pairs; i++) {
      const spoke = new THREE.Mesh(spokeGeo, opts.spokeMat);
      spoke.rotation.x = (i / pairs) * Math.PI;
      wg.add(spoke);
    }

    const hubGeo = trackGeo(new THREE.CylinderGeometry(0.052, 0.052, 0.1, 12));
    hubGeo.rotateZ(Math.PI / 2);
    wg.add(new THREE.Mesh(hubGeo, darkMetalMat));

    const discGeo = trackGeo(new THREE.CylinderGeometry(0.155, 0.155, 0.012, 20));
    discGeo.rotateZ(Math.PI / 2);
    const disc = new THREE.Mesh(discGeo, brakeDiscMaterial);
    disc.position.x = opts.discSide * 0.058;
    wg.add(disc);

    return wg;
  };

  // Reusable exhaust canister + flame builder
  const attachExhaustCanister = (opts: {
    parent: THREE.Object3D;
    x: number;
    y: number;
    z: number;
    pitchUpRad: number;
    side: 'right' | 'left';
    stockStyle: 'peashooter' | 'scrambler' | 'underbelly' | 'twin-upswept' | 'sports-side';
  }): void => {
    const grp = new THREE.Group();
    grp.position.set(opts.x, opts.y, opts.z);
    opts.parent.add(grp);

    const isAftermarket = activeExhaustId !== 'stock-oem';
    const isCarbon = activeExhaustId === 'yoshimura-carbon';
    const isShorty = activeExhaustId === 'sc-project-crt';
    const isAkra = activeExhaustId === 'akrapovic-ti';
    const isRooster = activeExhaustId === 'red-rooster';

    const canMat = trackMat(
      new THREE.MeshToonMaterial({
        color: isCarbon
          ? 0x262f3e
          : isShorty
            ? 0x94a3b8
            : isAkra
              ? 0xb8c9de
              : isRooster
                ? 0xe2e8f0
                : opts.stockStyle === 'scrambler' || opts.stockStyle === 'underbelly'
                  ? 0x1f2937
                  : 0xe2e8f0,
        map: isCarbon ? textures.carbon.albedoMap : textures.brushedMetal.albedoMap,
        emissive: 0xf97316,
        emissiveIntensity: 0,
        gradientMap: toonGrad,
      }),
    );
    exhaustCanisterMaterials.push(canMat);

    let len = 0.56;
    let rFront = 0.044;
    let rRear = 0.056;
    let sides = 12;
    let pitch = opts.pitchUpRad;

    if (!isAftermarket && opts.stockStyle === 'underbelly') {
      // KTM 390 compact underbelly stubby tucked under swingarm
      len = 0.34;
      rFront = 0.055;
      rRear = 0.048;
      pitch = 0.05;
      grp.position.set(opts.x * 0.72, 0.25, -0.45);
    } else if (!isAftermarket && opts.stockStyle === 'peashooter') {
      len = 0.76;
      rFront = 0.036;
      rRear = 0.055;
      pitch = 0.03;
    } else if (isShorty) {
      len = 0.28;
      rFront = 0.048;
      rRear = 0.064;
      sides = 10;
      pitch = Math.max(pitch, 0.28);
    } else if (isAkra) {
      len = 0.48;
      rFront = 0.048;
      rRear = 0.058;
      sides = 6;
      pitch = Math.max(pitch, 0.26);
    } else if (isCarbon) {
      len = 0.5;
      rFront = 0.05;
      rRear = 0.058;
      sides = 8;
      pitch = Math.max(pitch, 0.24);
    } else if (isRooster) {
      len = 0.6;
      rFront = 0.036;
      rRear = 0.062;
      sides = 14;
    }

    const canGeo = trackGeo(new THREE.CylinderGeometry(rFront, rRear, len, sides));
    canGeo.rotateX(Math.PI / 2 - pitch);
    addOutlined(grp, canGeo, canMat, 1.08);

    // End cap tip
    const tipZ = Math.cos(pitch) * (len * 0.5 + 0.02);
    const tipY = Math.sin(pitch) * (len * 0.5 + 0.02);
    const tipGeo = trackGeo(new THREE.CylinderGeometry(rRear * 0.72, rRear * 0.88, 0.05, sides));
    tipGeo.rotateX(Math.PI / 2 - pitch);
    const tipMesh = new THREE.Mesh(tipGeo, isAkra || isCarbon ? carbonMat : silverAluMat);
    tipMesh.position.set(0, tipY, tipZ);
    grp.add(tipMesh);

    // Volumetric layered blue/orange flame cones + dynamic point light
    const outerMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xf97316,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    const coreMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xe0f2fe,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );

    const outerGeo = trackGeo(new THREE.ConeGeometry(0.082, 0.66, 10));
    outerGeo.rotateX(Math.PI / 2 - pitch);
    const outer = new THREE.Mesh(outerGeo, outerMat);
    outer.position.set(0, tipY + Math.sin(pitch) * 0.34, tipZ + Math.cos(pitch) * 0.34);

    const coreGeo = trackGeo(new THREE.ConeGeometry(0.044, 0.44, 8));
    coreGeo.rotateX(Math.PI / 2 - pitch);
    const core = new THREE.Mesh(coreGeo, coreMat);
    core.position.set(0, tipY + Math.sin(pitch) * 0.24, tipZ + Math.cos(pitch) * 0.24);

    const light = new THREE.PointLight(0xf97316, 0, 8.0);
    light.position.set(0, tipY + 0.05, tipZ + 0.26);
    grp.add(outer, core, light);

    flames.push({ outer, core, outerMat, coreMat, light, side: opts.side });
  };

  // Common rider silhouette (adjusted slightly per bike stance)
  const addStylizedRider = (leanForwardRad: number, seatY: number): void => {
    const jacketMat = makeToon(0x181c26);
    const torsoGeo = trackGeo(new THREE.BoxGeometry(0.32, 0.46, 0.2));
    const torso = addOutlined(chassisBody, torsoGeo, jacketMat, 1.06);
    torso.position.set(0, seatY + 0.3, -0.44);
    torso.rotation.x = -leanForwardRad;

    const helmetGeo = trackGeo(new THREE.SphereGeometry(0.135, 16, 16));
    const helmet = addOutlined(chassisBody, helmetGeo, carbonMat, 1.06);
    helmet.position.set(0, seatY + 0.6, -0.48 - leanForwardRad * 0.32);

    const visorGeo = trackGeo(new THREE.BoxGeometry(0.16, 0.055, 0.06));
    const visor = new THREE.Mesh(visorGeo, makeToon(0x0f172a));
    visor.position.set(0, seatY + 0.6, -0.59 - leanForwardRad * 0.32);
    chassisBody.add(visor);
  };

  // Declare wheel groups so each branch populates them cleanly
  let frontWheelGroup: THREE.Group;
  let rearWheelGroup: THREE.Group;
  let isTwinExhaust = false;

  // =========================================================================
  // 1. HONDA H'NESS CB350 — Classic Chrome Heritage Roadster
  // =========================================================================
  if (engineId === 'cb350-single') {
    rearWheelGroup = buildWheel({
      radius: 0.325,
      tireTube: 0.068,
      spokeCount: 14,
      rimMat: darkMetalMat,
      spokeMat: darkMetalMat,
      discSide: 1,
    });
    rearWheelGroup.position.set(0, 0.325, 0);
    root.add(rearWheelGroup);

    frontWheelGroup = buildWheel({
      radius: 0.34,
      tireTube: 0.062,
      spokeCount: 14,
      rimMat: darkMetalMat,
      spokeMat: darkMetalMat,
      discSide: -1,
    });
    frontWheelGroup.position.set(0, 0.34, -1.44);
    root.add(frontWheelGroup);

    // Telescopic forks with gleaming upper chrome shrouds
    const forkLowerGeo = trackGeo(new THREE.CylinderGeometry(0.024, 0.024, 0.48, 12));
    const forkUpperGeo = trackGeo(new THREE.CylinderGeometry(0.032, 0.032, 0.36, 12));
    for (const side of [-1, 1] as const) {
      const lower = addOutlined(chassisBody, forkLowerGeo, darkMetalMat, 1.12);
      lower.position.set(side * 0.115, 0.54, -1.33);
      lower.rotation.x = 0.42;
      const upper = addOutlined(chassisBody, forkUpperGeo, chromeMat, 1.1);
      upper.position.set(side * 0.115, 0.86, -1.19);
      upper.rotation.x = 0.42;
    }

    // Full curved chrome front & rear steel fenders
    const fenderGeo = trackGeo(new THREE.TorusGeometry(0.365, 0.045, 8, 18, Math.PI * 0.62));
    const frontFender = addOutlined(chassisBody, fenderGeo, chromeMat, 1.06);
    frontFender.rotation.y = Math.PI / 2;
    frontFender.rotation.z = 0.72;
    frontFender.position.set(0, 0.35, -1.44);

    const rearFender = addOutlined(chassisBody, fenderGeo, chromeMat, 1.06);
    rearFender.rotation.y = Math.PI / 2;
    rearFender.rotation.z = 0.55;
    rearFender.position.set(0, 0.36, 0.02);

    // Round chrome headlight with horizontal split LED DRL bar
    const hlCupGeo = trackGeo(new THREE.CylinderGeometry(0.095, 0.08, 0.12, 18));
    hlCupGeo.rotateX(Math.PI / 2);
    const hlCup = addOutlined(chassisBody, hlCupGeo, chromeMat, 1.08);
    hlCup.position.set(0, 0.9, -1.27);
    const hlLensGeo = trackGeo(new THREE.CircleGeometry(0.088, 18));
    const hlLens = new THREE.Mesh(hlLensGeo, headlightMaterial);
    hlLens.position.set(0, 0.9, -1.335);
    hlLens.rotation.y = Math.PI;
    const drlSplitGeo = trackGeo(new THREE.BoxGeometry(0.17, 0.016, 0.01));
    const drlSplit = new THREE.Mesh(drlSplitGeo, darkMetalMat);
    drlSplit.position.set(0, 0.9, -1.34);
    chassisBody.add(hlLens, drlSplit);

    // Tall round chrome stalk mirrors
    const stalkGeo = trackGeo(new THREE.CylinderGeometry(0.006, 0.006, 0.18, 8));
    const mirrorGeo = trackGeo(new THREE.CylinderGeometry(0.05, 0.05, 0.015, 16));
    mirrorGeo.rotateX(Math.PI / 2);
    for (const side of [-1, 1] as const) {
      const stalk = new THREE.Mesh(stalkGeo, chromeMat);
      stalk.position.set(side * 0.28, 1.12, -1.04);
      stalk.rotation.z = -side * 0.2;
      const mHead = addOutlined(chassisBody, mirrorGeo, chromeMat, 1.1);
      mHead.position.set(side * 0.31, 1.21, -1.04);
      chassisBody.add(stalk);
    }

    // Heritage Two-Tone Teardrop Tank (Deep Metallic Green + Cream Stripe + Knee Pads)
    const greenTankMat = makeToon(0x14532d);
    const creamStripeMat = makeToon(0xfef3c7);
    const tankGeo = trackGeo(new THREE.SphereGeometry(0.24, 18, 14));
    tankGeo.scale(0.88, 0.68, 1.38);
    const tank = addOutlined(chassisBody, tankGeo, greenTankMat, 1.05);
    tank.position.set(0, 0.88, -0.82);

    const stripeGeo = trackGeo(new THREE.BoxGeometry(0.43, 0.045, 0.42));
    const stripe = new THREE.Mesh(stripeGeo, creamStripeMat);
    stripe.position.set(0, 0.87, -0.82);
    chassisBody.add(stripe);

    const padGeo = trackGeo(new THREE.BoxGeometry(0.025, 0.09, 0.18));
    for (const side of [-1, 1] as const) {
      const pad = new THREE.Mesh(padGeo, tireMat);
      pad.position.set(side * 0.21, 0.85, -0.74);
      chassisBody.add(pad);
    }

    // Flat Saddle-Brown Bench Seat + Chrome Grab Rail
    const saddleBrownMat = makeToon(0x78350f);
    const seatGeo = trackGeo(new THREE.BoxGeometry(0.29, 0.11, 0.66));
    const seat = addOutlined(chassisBody, seatGeo, saddleBrownMat, 1.05);
    seat.position.set(0, 0.77, -0.25);

    const grabGeo = trackGeo(new THREE.TorusGeometry(0.14, 0.014, 8, 16, Math.PI));
    grabGeo.rotateX(Math.PI / 2);
    const grab = addOutlined(chassisBody, grabGeo, chromeMat, 1.1);
    grab.position.set(0, 0.78, 0.08);

    // Tall vertical air-cooled single block with prominent stacked horizontal cooling fins
    const blockGeo = trackGeo(new THREE.BoxGeometry(0.26, 0.44, 0.34));
    const block = addOutlined(chassisBody, blockGeo, darkMetalMat, 1.05);
    block.position.set(0, 0.5, -0.74);

    const finGeo = trackGeo(new THREE.BoxGeometry(0.32, 0.014, 0.36));
    for (let f = 0; f < 6; f++) {
      const fin = new THREE.Mesh(finGeo, chromeMat);
      fin.position.set(0, 0.48 + f * 0.042, -0.76);
      chassisBody.add(fin);
    }

    // Swingarm + TWIN Rear Chrome Coil-Over Shocks on BOTH Left & Right sides!
    const armGeo = trackGeo(new THREE.BoxGeometry(0.045, 0.055, 0.58));
    for (const side of [-1, 1] as const) {
      const arm = addOutlined(swingarmPivot, armGeo, darkMetalMat, 1.08);
      arm.position.set(side * 0.135, 0, 0.28);

      const shockGeo = trackGeo(new THREE.CylinderGeometry(0.028, 0.028, 0.38, 10));
      const shock = addOutlined(chassisBody, shockGeo, chromeMat, 1.1);
      shock.position.set(side * 0.15, 0.54, -0.08);
      shock.rotation.x = 0.24;
    }

    // Round vintage taillight
    const tlGeo = trackGeo(new THREE.CylinderGeometry(0.04, 0.04, 0.06, 14));
    tlGeo.rotateX(Math.PI / 2);
    const tl = new THREE.Mesh(tlGeo, tailLightMaterial);
    tl.position.set(0, 0.68, 0.22);
    chassisBody.add(tl);

    // Single right-side chrome header + low-slung peashooter exhaust
    const hdrGeo = trackGeo(new THREE.CylinderGeometry(0.022, 0.022, 0.58, 10));
    hdrGeo.rotateX(Math.PI / 2 + 0.38);
    const hdr = new THREE.Mesh(hdrGeo, chromeMat);
    hdr.position.set(0.17, 0.38, -0.68);
    chassisBody.add(hdr);

    attachExhaustCanister({
      parent: chassisBody,
      x: 0.21,
      y: 0.29,
      z: -0.14,
      pitchUpRad: 0.03,
      side: 'right',
      stockStyle: 'peashooter',
    });

    addStylizedRider(0.12, 0.8);
  }
  // =========================================================================
  // 2. TVS RONIN 225 — Neo-Retro Urban Scrambler
  // =========================================================================
  else if (engineId === 'ronin-225-single') {
    rearWheelGroup = buildWheel({
      radius: 0.315,
      tireTube: 0.072,
      spokeCount: 9,
      rimMat: silverAluMat,
      spokeMat: darkMetalMat,
      discSide: 1,
    });
    rearWheelGroup.position.set(0, 0.315, 0);
    root.add(rearWheelGroup);

    frontWheelGroup = buildWheel({
      radius: 0.315,
      tireTube: 0.068,
      spokeCount: 9,
      rimMat: silverAluMat,
      spokeMat: darkMetalMat,
      discSide: -1,
    });
    frontWheelGroup.position.set(0, 0.315, -1.36);
    root.add(frontWheelGroup);

    // Thick 41mm GOLDEN ANODIZED USD Fork Outer Tubes (#D4AF37)
    const usdUpperGeo = trackGeo(new THREE.CylinderGeometry(0.034, 0.031, 0.46, 12));
    const usdLowerGeo = trackGeo(new THREE.CylinderGeometry(0.022, 0.022, 0.34, 12));
    for (const side of [-1, 1] as const) {
      const upper = addOutlined(chassisBody, usdUpperGeo, goldUsdMat, 1.1);
      upper.position.set(side * 0.115, 0.78, -1.16);
      upper.rotation.x = 0.38;
      const lower = addOutlined(chassisBody, usdLowerGeo, silverAluMat, 1.1);
      lower.position.set(side * 0.115, 0.47, -1.29);
      lower.rotation.x = 0.38;
    }

    // Round Black Headlamp with iconic Emissive White "T"-shaped LED Face!
    const hlCupGeo = trackGeo(new THREE.CylinderGeometry(0.092, 0.076, 0.11, 18));
    hlCupGeo.rotateX(Math.PI / 2);
    const hlCup = addOutlined(chassisBody, hlCupGeo, darkMetalMat, 1.08);
    hlCup.position.set(0, 0.86, -1.22);

    const tTopBar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.145, 0.022, 0.014)), headlightMaterial);
    tTopBar.position.set(0, 0.895, -1.28);
    const tVertBar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.022, 0.115, 0.014)), headlightMaterial);
    tVertBar.position.set(0, 0.845, -1.28);
    chassisBody.add(tTopBar, tVertBar);

    // Muscular Boxy-Modern Scrambler Tank (Gold / Charcoal two-tone)
    const tankMain = addOutlined(chassisBody, trackGeo(new THREE.BoxGeometry(0.39, 0.25, 0.54)), darkMetalMat, 1.05);
    tankMain.position.set(0, 0.86, -0.8);
    tankMain.rotation.x = 0.1;

    const tankGoldSide = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.41, 0.11, 0.38)), goldUsdMat);
    tankGoldSide.position.set(0, 0.87, -0.82);
    chassisBody.add(tankGoldSide);

    // Compact angular lower belly bash-plate
    const bash = addOutlined(chassisBody, trackGeo(new THREE.BoxGeometry(0.24, 0.08, 0.34)), silverAluMat, 1.07);
    bash.position.set(0, 0.27, -0.86);
    bash.rotation.x = -0.35;

    // Dark-brown ribbed tuck-and-roll brat seat
    const bratMat = makeToon(0x5c3a21);
    const seat = addOutlined(chassisBody, trackGeo(new THREE.BoxGeometry(0.28, 0.11, 0.58)), bratMat, 1.05);
    seat.position.set(0, 0.76, -0.28);
    for (let r = 0; r < 6; r++) {
      const rib = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.29, 0.015, 0.025)), darkMetalMat);
      rib.position.set(0, 0.818, -0.5 + r * 0.085);
      chassisBody.add(rib);
    }

    // Square blacked-out engine block + gold-accented chain cover
    const block = addOutlined(chassisBody, trackGeo(new THREE.BoxGeometry(0.28, 0.36, 0.38)), darkMetalMat, 1.05);
    block.position.set(0, 0.48, -0.7);

    const chainGuard = addOutlined(swingarmPivot, trackGeo(new THREE.BoxGeometry(0.035, 0.075, 0.5)), goldUsdMat, 1.1);
    chainGuard.position.set(-0.145, 0.05, 0.24);

    // Central monoshock + swingarm
    const swingarm = addOutlined(swingarmPivot, trackGeo(new THREE.BoxGeometry(0.25, 0.06, 0.58)), darkMetalMat, 1.06);
    swingarm.position.set(0, 0, 0.28);
    const mono = addOutlined(chassisBody, trackGeo(new THREE.CylinderGeometry(0.036, 0.036, 0.3, 10)), goldUsdMat, 1.1);
    mono.position.set(0, 0.53, -0.34);
    mono.rotation.x = -0.4;

    // Bobbed scrambler tail with razor-thin horizontal red LED strip taillight
    const tlStrip = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.22, 0.022, 0.04)), tailLightMaterial);
    tlStrip.position.set(0, 0.74, 0.04);
    chassisBody.add(tlStrip);

    attachExhaustCanister({
      parent: chassisBody,
      x: 0.21,
      y: 0.38,
      z: -0.18,
      pitchUpRad: 0.22,
      side: 'right',
      stockStyle: 'scrambler',
    });

    addStylizedRider(0.22, 0.78);
  }
  // =========================================================================
  // 3. KTM 390 DUKE GEN-3 — Razor-Edge Naked Streetfighter
  // =========================================================================
  else if (engineId === 'duke-390-single') {
    rearWheelGroup = buildWheel({
      radius: 0.315,
      tireTube: 0.074,
      spokeCount: 5,
      rimMat: ktmOrangeMat,
      spokeMat: ktmOrangeMat,
      discSide: 1,
    });
    rearWheelGroup.position.set(0, 0.315, 0);
    root.add(rearWheelGroup);

    frontWheelGroup = buildWheel({
      radius: 0.315,
      tireTube: 0.064,
      spokeCount: 5,
      rimMat: ktmOrangeMat,
      spokeMat: ktmOrangeMat,
      discSide: -1,
    });
    frontWheelGroup.position.set(0, 0.315, -1.36);
    root.add(frontWheelGroup);

    // Beefy 43mm WP USD Forks
    const wpUpperGeo = trackGeo(new THREE.CylinderGeometry(0.035, 0.032, 0.48, 12));
    const wpLowerGeo = trackGeo(new THREE.CylinderGeometry(0.022, 0.022, 0.34, 12));
    for (const side of [-1, 1] as const) {
      const upper = addOutlined(chassisBody, wpUpperGeo, darkMetalMat, 1.1);
      upper.position.set(side * 0.12, 0.79, -1.16);
      upper.rotation.x = 0.36;
      const lower = addOutlined(chassisBody, wpLowerGeo, silverAluMat, 1.1);
      lower.position.set(side * 0.12, 0.47, -1.28);
      lower.rotation.x = 0.36;
    }

    // Predatory Angular Headlight Mask flanked by Glowing Boomerang LED DRL Fangs
    const mask = addOutlined(chassisBody, trackGeo(new THREE.BoxGeometry(0.22, 0.24, 0.12)), darkMetalMat, 1.07);
    mask.position.set(0, 0.85, -1.28);
    mask.rotation.x = 0.28;

    for (const side of [-1, 1] as const) {
      const fang = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.028, 0.18, 0.03)), headlightMaterial);
      fang.position.set(side * 0.115, 0.86, -1.34);
      fang.rotation.z = side * 0.22;
      chassisBody.add(fang);
    }

    // Aggressive KTM Electronic Orange (#FF6600) Boomerang Tank Shrouds jutting forward past forks
    const tankCore = addOutlined(chassisBody, trackGeo(new THREE.BoxGeometry(0.36, 0.23, 0.5)), darkMetalMat, 1.05);
    tankCore.position.set(0, 0.88, -0.82);

    for (const side of [-1, 1] as const) {
      const shroud = addOutlined(
        chassisBody,
        trackGeo(new THREE.BoxGeometry(0.06, 0.24, 0.56)),
        ktmOrangeMat,
        1.07,
      );
      shroud.position.set(side * 0.21, 0.85, -1.04);
      shroud.rotation.x = 0.24;
      shroud.rotation.y = side * 0.14;
    }

    // Exposed Tubular Orange Steel Trellis Main Frame + Matte Silver Die-Cast Rear Subframe
    const trellisGeo = trackGeo(new THREE.CylinderGeometry(0.02, 0.02, 0.76, 8));
    for (const side of [-1, 1] as const) {
      const sparUpper = addOutlined(chassisBody, trellisGeo, ktmOrangeMat, 1.14);
      sparUpper.position.set(side * 0.16, 0.7, -0.82);
      sparUpper.rotation.x = 1.24;
      const sparLower = addOutlined(chassisBody, trellisGeo, ktmOrangeMat, 1.14);
      sparLower.position.set(side * 0.16, 0.56, -0.82);
      sparLower.rotation.x = 0.92;

      const subRail = addOutlined(
        chassisBody,
        trackGeo(new THREE.BoxGeometry(0.04, 0.065, 0.54)),
        silverAluMat,
        1.08,
      );
      subRail.position.set(side * 0.13, 0.78, -0.24);
      subRail.rotation.x = -0.26;
    }

    // Smooth finless liquid-cooled DOHC block + curved front radiator
    const block = addOutlined(chassisBody, trackGeo(new THREE.BoxGeometry(0.28, 0.36, 0.42)), darkMetalMat, 1.05);
    block.position.set(0, 0.47, -0.72);
    const radiator = addOutlined(chassisBody, trackGeo(new THREE.BoxGeometry(0.32, 0.26, 0.06)), silverAluMat, 1.06);
    radiator.position.set(0, 0.58, -1.05);
    radiator.rotation.x = 0.25;

    // Stepped Two-Piece Orange/Black Split Racing Seat
    const riderSeat = addOutlined(chassisBody, trackGeo(new THREE.BoxGeometry(0.27, 0.09, 0.34)), tireMat, 1.06);
    riderSeat.position.set(0, 0.8, -0.44);
    const pillionSeat = addOutlined(chassisBody, trackGeo(new THREE.BoxGeometry(0.22, 0.08, 0.28)), ktmOrangeMat, 1.06);
    pillionSeat.position.set(0, 0.91, -0.12);
    pillionSeat.rotation.x = -0.18;

    // Curved Banana Swingarm + Signature EXPOSED RIGHT-SIDE-OFFSET HORIZONTAL ORANGE WP MONOSHOCK!
    const bananaArm = addOutlined(
      swingarmPivot,
      trackGeo(new THREE.BoxGeometry(0.28, 0.075, 0.58)),
      silverAluMat,
      1.06,
    );
    bananaArm.position.set(0, 0.01, 0.28);

    const offsetShock = addOutlined(
      chassisBody,
      trackGeo(new THREE.CylinderGeometry(0.044, 0.044, 0.34, 12)),
      ktmOrangeMat,
      1.1,
    );
    // Offset clearly to the right (+x = 0.185) and angled horizontally so it pops in Side & Chase cams!
    offsetShock.position.set(0.185, 0.58, -0.34);
    offsetShock.rotation.x = Math.PI / 2 - 0.32;

    const tl = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.16, 0.045, 0.05)), tailLightMaterial);
    tl.position.set(0, 0.93, 0.05);
    chassisBody.add(tl);

    // Compact underbelly exhaust on stock; high-mount slip-on for Akrapovič / SC / Yoshi / Rooster
    attachExhaustCanister({
      parent: chassisBody,
      x: 0.22,
      y: 0.42,
      z: -0.2,
      pitchUpRad: 0.32,
      side: 'right',
      stockStyle: 'underbelly',
    });

    addStylizedRider(0.32, 0.82);
  }
  // =========================================================================
  // 4. ROYAL ENFIELD INTERCEPTOR 650 — Classic British Twin Roadster
  // =========================================================================
  else if (engineId === 'interceptor-650-twin') {
    isTwinExhaust = true;

    rearWheelGroup = buildWheel({
      radius: 0.33,
      tireTube: 0.068,
      spokeCount: 36,
      rimMat: chromeMat,
      spokeMat: silverAluMat,
      discSide: 1,
    });
    rearWheelGroup.position.set(0, 0.33, 0);
    root.add(rearWheelGroup);

    frontWheelGroup = buildWheel({
      radius: 0.33,
      tireTube: 0.062,
      spokeCount: 36,
      rimMat: chromeMat,
      spokeMat: silverAluMat,
      discSide: -1,
    });
    frontWheelGroup.position.set(0, 0.33, -1.4);
    root.add(frontWheelGroup);

    // Telescopic forks wrapped in BLACK RIBBED ACCORDION RUBBER FORK GAITERS
    const forkGeo = trackGeo(new THREE.CylinderGeometry(0.024, 0.024, 0.78, 12));
    const gaiterGeo = trackGeo(new THREE.CylinderGeometry(0.038, 0.038, 0.24, 12));
    for (const side of [-1, 1] as const) {
      const fork = addOutlined(chassisBody, forkGeo, chromeMat, 1.1);
      fork.position.set(side * 0.12, 0.66, -1.26);
      fork.rotation.x = 0.4;
      const gaiter = addOutlined(chassisBody, gaiterGeo, tireMat, 1.08);
      gaiter.position.set(side * 0.12, 0.69, -1.24);
      gaiter.rotation.x = 0.4;
    }

    // Classic 7-inch chrome round headlamp
    const hlGeo = trackGeo(new THREE.CylinderGeometry(0.1, 0.084, 0.13, 18));
    hlGeo.rotateX(Math.PI / 2);
    const hl = addOutlined(chassisBody, hlGeo, chromeMat, 1.08);
    hl.position.set(0, 0.89, -1.25);
    const hlLens = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(0.092, 18)), headlightMaterial);
    hlLens.position.set(0, 0.89, -1.32);
    hlLens.rotation.y = Math.PI;
    chassisBody.add(hlLens);

    // Baker Express White/Red Teardrop Tank + Black Knee Pads
    const bakerWhiteMat = makeToon(0xf8fafc);
    const bakerRedMat = makeToon(0xdc2626);
    const tankGeo = trackGeo(new THREE.SphereGeometry(0.245, 18, 14));
    tankGeo.scale(0.92, 0.68, 1.42);
    const tank = addOutlined(chassisBody, tankGeo, bakerWhiteMat, 1.05);
    tank.position.set(0, 0.88, -0.8);

    const redPanel = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.455, 0.12, 0.42)), bakerRedMat);
    redPanel.position.set(0, 0.86, -0.82);
    chassisBody.add(redPanel);

    // Diamond-quilted black twin bench seat
    const seat = addOutlined(chassisBody, trackGeo(new THREE.BoxGeometry(0.3, 0.12, 0.68)), tireMat, 1.05);
    seat.position.set(0, 0.78, -0.22);

    // Wide gleaming POLISHED-ALUMINUM Air-Cooled Parallel-Twin Engine + TWO Symmetrical Chrome Headers!
    const twinBlock = addOutlined(chassisBody, trackGeo(new THREE.BoxGeometry(0.42, 0.4, 0.44)), silverAluMat, 1.05);
    twinBlock.position.set(0, 0.49, -0.72);

    const hdrGeo = trackGeo(new THREE.CylinderGeometry(0.023, 0.023, 0.62, 10));
    hdrGeo.rotateX(Math.PI / 2 + 0.45);
    for (const side of [-1, 1] as const) {
      const hdr = addOutlined(chassisBody, hdrGeo, chromeMat, 1.12);
      hdr.position.set(side * 0.18, 0.4, -0.74);
    }

    // Swingarm + Twin Rear Shocks with Gold/Silver Piggyback Gas Reservoirs on BOTH sides
    const armGeo = trackGeo(new THREE.BoxGeometry(0.045, 0.055, 0.58));
    for (const side of [-1, 1] as const) {
      const arm = addOutlined(swingarmPivot, armGeo, darkMetalMat, 1.08);
      arm.position.set(side * 0.14, 0, 0.28);

      const shock = addOutlined(chassisBody, trackGeo(new THREE.CylinderGeometry(0.028, 0.028, 0.38, 10)), chromeMat, 1.1);
      shock.position.set(side * 0.155, 0.55, -0.08);
      shock.rotation.x = 0.25;

      const piggy = addOutlined(chassisBody, trackGeo(new THREE.CylinderGeometry(0.02, 0.02, 0.14, 10)), goldUsdMat, 1.1);
      piggy.position.set(side * 0.175, 0.66, -0.14);
      piggy.rotation.x = 0.25;
    }

    const tl = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.12, 0.07, 0.06)), tailLightMaterial);
    tl.position.set(0, 0.72, 0.18);
    chassisBody.add(tl);

    // SYMMETRICAL TWIN UPSWEPT EXHAUSTS on BOTH Left & Right sides (40° upsweep!)
    attachExhaustCanister({
      parent: chassisBody,
      x: 0.23,
      y: 0.44,
      z: -0.1,
      pitchUpRad: 0.56,
      side: 'right',
      stockStyle: 'twin-upswept',
    });
    attachExhaustCanister({
      parent: chassisBody,
      x: -0.23,
      y: 0.44,
      z: -0.1,
      pitchUpRad: 0.56,
      side: 'left',
      stockStyle: 'twin-upswept',
    });

    addStylizedRider(0.18, 0.8);
  }
  // =========================================================================
  // 5. KAWASAKI Z900 — Crouched Sugomi Inline-4 Beast
  // =========================================================================
  else {
    rearWheelGroup = buildWheel({
      radius: 0.32,
      tireTube: 0.092, // Fat 180-section rear tire
      spokeCount: 5,
      rimMat: darkMetalMat,
      spokeMat: darkMetalMat,
      discSide: 1,
      rimStripeColor: 0x65d126,
    });
    rearWheelGroup.position.set(0, 0.32, 0);
    root.add(rearWheelGroup);

    frontWheelGroup = buildWheel({
      radius: 0.315,
      tireTube: 0.068,
      spokeCount: 5,
      rimMat: darkMetalMat,
      spokeMat: darkMetalMat,
      discSide: -1,
      rimStripeColor: 0x65d126,
    });
    frontWheelGroup.position.set(0, 0.315, -1.45);
    root.add(frontWheelGroup);

    // Dark USD Forks
    const usdGeo = trackGeo(new THREE.CylinderGeometry(0.034, 0.024, 0.78, 12));
    for (const side of [-1, 1] as const) {
      const fork = addOutlined(chassisBody, usdGeo, darkMetalMat, 1.1);
      fork.position.set(side * 0.125, 0.66, -1.29);
      fork.rotation.x = 0.35;
    }

    // Low-Slung Hunched Twin-Fang Sugomi LED Headlight Cowl
    const cowl = addOutlined(chassisBody, trackGeo(new THREE.BoxGeometry(0.28, 0.2, 0.22)), darkMetalMat, 1.07);
    cowl.position.set(0, 0.75, -1.34);
    cowl.rotation.x = 0.42;

    for (const side of [-1, 1] as const) {
      const eye = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.085, 0.032, 0.02)), headlightMaterial);
      eye.position.set(side * 0.075, 0.74, -1.45);
      eye.rotation.z = side * -0.25;
      chassisBody.add(eye);
    }

    // High Hunched Muscular Sculpted Tank + Exposed Candy Lime Green (#65D126) Trellis Frame Spars
    const tank = addOutlined(chassisBody, trackGeo(new THREE.BoxGeometry(0.44, 0.28, 0.58)), darkMetalMat, 1.05);
    tank.position.set(0, 0.91, -0.84);
    tank.rotation.x = 0.16;

    const limeTrim = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.46, 0.06, 0.42)), kawiLimeMat);
    limeTrim.position.set(0, 0.9, -0.88);
    chassisBody.add(limeTrim);

    const sparGeo = trackGeo(new THREE.CylinderGeometry(0.021, 0.021, 0.82, 8));
    for (const side of [-1, 1] as const) {
      const spar = addOutlined(chassisBody, sparGeo, kawiLimeMat, 1.14);
      spar.position.set(side * 0.2, 0.71, -0.84);
      spar.rotation.x = 1.2;

      const shroud = addOutlined(chassisBody, trackGeo(new THREE.BoxGeometry(0.06, 0.22, 0.32)), darkMetalMat, 1.07);
      shroud.position.set(side * 0.23, 0.72, -1.12);
    }

    // Lower Chin Belly Spoiler
    const belly = addOutlined(chassisBody, trackGeo(new THREE.BoxGeometry(0.32, 0.1, 0.44)), kawiLimeMat, 1.07);
    belly.position.set(0, 0.25, -0.88);
    belly.rotation.x = -0.15;

    // Wide 4-Cylinder Engine + FOUR Gleaming Side-by-Side 4-into-1 Stainless Header Pipes!
    const i4Block = addOutlined(chassisBody, trackGeo(new THREE.BoxGeometry(0.44, 0.38, 0.46)), darkMetalMat, 1.05);
    i4Block.position.set(0, 0.48, -0.74);

    const pipeGeo = trackGeo(new THREE.CylinderGeometry(0.019, 0.019, 0.42, 8));
    const headerXs = [-0.135, -0.045, 0.045, 0.135];
    for (const hx of headerXs) {
      const pipe = addOutlined(chassisBody, pipeGeo, chromeMat, 1.14);
      pipe.position.set(hx, 0.46, -1.0);
      pipe.rotation.x = 0.28;
    }

    // Steeply Angled Wasp Tail Cowl with Emissive Red "Z"-Pattern LED Taillight!
    const seat = addOutlined(chassisBody, trackGeo(new THREE.BoxGeometry(0.3, 0.1, 0.36)), tireMat, 1.05);
    seat.position.set(0, 0.8, -0.44);

    const waspTail = addOutlined(chassisBody, trackGeo(new THREE.BoxGeometry(0.24, 0.12, 0.44)), darkMetalMat, 1.06);
    waspTail.position.set(0, 0.94, -0.06);
    waspTail.rotation.x = -0.34;

    // Glowing Red "Z"-pattern LED taillight (top bar, diagonal, bottom bar)
    const zTop = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.14, 0.018, 0.02)), tailLightMaterial);
    zTop.position.set(0, 1.01, 0.15);
    const zBot = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.14, 0.018, 0.02)), tailLightMaterial);
    zBot.position.set(0, 0.93, 0.15);
    const zDiag = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.15, 0.018, 0.02)), tailLightMaterial);
    zDiag.position.set(0, 0.97, 0.15);
    zDiag.rotation.z = 0.56;
    chassisBody.add(zTop, zBot, zDiag);

    // Swingarm + Monoshock
    const swingarm = addOutlined(swingarmPivot, trackGeo(new THREE.BoxGeometry(0.3, 0.07, 0.58)), darkMetalMat, 1.06);
    swingarm.position.set(0, 0, 0.28);
    const mono = addOutlined(chassisBody, trackGeo(new THREE.CylinderGeometry(0.038, 0.038, 0.32, 10)), kawiLimeMat, 1.1);
    mono.position.set(0, 0.56, -0.38);
    mono.rotation.x = -0.55;

    attachExhaustCanister({
      parent: chassisBody,
      x: 0.24,
      y: 0.38,
      z: -0.18,
      pitchUpRad: 0.24,
      side: 'right',
      stockStyle: 'sports-side',
    });

    addStylizedRider(0.38, 0.82);
  }

  return {
    root,
    frontWheelGroup,
    rearWheelGroup,
    chassisBody,
    swingarmPivot,
    brakeDiscMaterial,
    tailLightMaterial,
    headlightMaterial,
    exhaustCanisterMaterials,
    flames,
    isTwinExhaust,
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
