import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import {
  BloomEffect,
  ChromaticAberrationEffect,
  EffectComposer,
  EffectPass,
  RenderPass,
  VignetteEffect,
} from 'postprocessing';
import type { EnginePreset } from '../../data/engines';
import type { ExhaustProfile } from '../../data/exhausts';
import { getRouteProfile, getRouteSampleAtDistance } from '../../data/routes';
import type { RoadCameraMode, RoadRouteId } from '../../data/routes';
import type { ChassisState } from '../../physics/chassis';
import type { EngineRunState } from '../../physics/drivetrain';
import { createProceduralTextureLibrary } from '../../graphics/proceduralTextures';
import { createTftDashTexture } from '../../graphics/tftDashTexture';
import { createDynamicTrackSystem } from '../../graphics/trackBuilder';
import type { ExhaustFlameState } from '../EngineCadCanvas';

export interface RoadViewportLiveRefs {
  rpmRef: React.MutableRefObject<number>;
  throttleRef: React.MutableRefObject<number>;
  clutchEngagementRef: React.MutableRefObject<number>;
  speedMpsRef: React.MutableRefObject<number>;
  runStateRef: React.MutableRefObject<EngineRunState>;
  chassisRef: React.MutableRefObject<ChassisState>;
  exhaustFlameRef: React.MutableRefObject<ExhaustFlameState>;
  brakeHeldRef: React.MutableRefObject<boolean>;
  lockedThrottleRef: React.MutableRefObject<number>;
  pistonSpeedMpsRef: React.MutableRefObject<number>;
  luggingIndexPctRef: React.MutableRefObject<number>;
  isOverrunDecelRef: React.MutableRefObject<boolean>;
  slipperActiveRef: React.MutableRefObject<boolean>;
  gttActiveRef: React.MutableRefObject<boolean>;
}

export interface RoadViewportCanvasProps {
  preset: EnginePreset;
  exhaust: ExhaustProfile;
  routeId: RoadRouteId;
  cameraMode: RoadCameraMode;
  gearIndex: number;
  manualInclinePct: number;
  liveRefs: RoadViewportLiveRefs;
}

export const RoadViewportCanvas: React.FC<RoadViewportCanvasProps> = ({
  preset,
  exhaust,
  routeId,
  cameraMode,
  gearIndex,
  manualInclinePct,
  liveRefs,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const warningBannerRef = useRef<HTMLDivElement | null>(null);

  const configRef = useRef({
    preset,
    exhaust,
    routeId,
    cameraMode,
    gearIndex,
    manualInclinePct,
  });

  useEffect(() => {
    configRef.current = {
      preset,
      exhaust,
      routeId,
      cameraMode,
      gearIndex,
      manualInclinePct,
    };
  }, [preset, exhaust, routeId, cameraMode, gearIndex, manualInclinePct]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const width = container.clientWidth || 920;
    const height = container.clientHeight || 430;

    // 1. WebGLRenderer + HDR Tone Mapping
    const renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      alpha: false,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.domElement.className = 'road-sim-canvas';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // 2. Scene, Fog & PBR Lighting
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1021);
    const fog = new THREE.FogExp2(0x131a29, 0.0085);
    scene.fog = fog;

    const camera = new THREE.PerspectiveCamera(64, width / height, 0.08, 420);

    const hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x1e293b, 0.85);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xffd7a8, 2.2);
    sunLight.position.set(30, 42, -55);
    scene.add(sunLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.75);
    rimLight.position.set(-25, 12, 22);
    scene.add(rimLight);

    // 3. Procedural PBR Textures & Dynamic 3D Spline Track
    const textures = createProceduralTextureLibrary(renderer);
    const tftDash = createTftDashTexture();
    const track = createDynamicTrackSystem(textures);
    scene.add(track.group);

    // 4. Shared PBR Materials
    const cncMetalMat = new THREE.MeshStandardMaterial({
      map: textures.brushedMetal.albedoMap,
      roughnessMap: textures.brushedMetal.roughnessMap,
      bumpMap: textures.brushedMetal.bumpMap,
      bumpScale: 0.015,
      color: 0xcbd5e1,
      roughness: 0.32,
      metalness: 0.88,
    });

    const darkAnodizedMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.42,
      metalness: 0.76,
    });

    const carbonMat = new THREE.MeshStandardMaterial({
      map: textures.carbon.albedoMap,
      roughnessMap: textures.carbon.roughnessMap,
      bumpMap: textures.carbon.bumpMap,
      bumpScale: 0.012,
      roughness: 0.38,
      metalness: 0.28,
    });

    const tireMat = new THREE.MeshStandardMaterial({
      color: 0x11151d,
      roughness: 0.88,
      metalness: 0.05,
    });

    const frameAccentMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(configRef.current.preset.accentColor),
      roughness: 0.36,
      metalness: 0.65,
    });

    const exhaustCanisterMat = new THREE.MeshStandardMaterial({
      map: textures.brushedMetal.albedoMap,
      roughnessMap: textures.brushedMetal.roughnessMap,
      color: 0xd1d5db,
      emissive: 0x000000,
      emissiveIntensity: 0,
      roughness: 0.3,
      metalness: 0.86,
    });

    // 5. 3D Articulated Motorcycle Rig (Full Bike + First-Person Handlebar Cockpit)
    const bikeRoot = new THREE.Group();
    scene.add(bikeRoot);

    const bikeLeanGroup = new THREE.Group();
    bikeRoot.add(bikeLeanGroup);

    const bikePitchGroup = new THREE.Group();
    bikeLeanGroup.add(bikePitchGroup);

    // Full-bike exterior group (visible in Side & Chase cameras)
    const exteriorGroup = new THREE.Group();
    bikePitchGroup.add(exteriorGroup);

    const wheelRadius = 0.32;
    const wheelGeo = new THREE.TorusGeometry(wheelRadius - 0.05, 0.068, 12, 28);
    const rimGeo = new THREE.CylinderGeometry(wheelRadius - 0.09, wheelRadius - 0.09, 0.09, 12);
    rimGeo.rotateZ(Math.PI / 2);

    const rearWheelGroup = new THREE.Group();
    rearWheelGroup.position.set(0, wheelRadius, 0);
    const rearTire = new THREE.Mesh(wheelGeo, tireMat);
    rearTire.rotation.y = Math.PI / 2;
    const rearRim = new THREE.Mesh(rimGeo, cncMetalMat);
    rearWheelGroup.add(rearTire, rearRim);
    exteriorGroup.add(rearWheelGroup);

    const frontWheelGroup = new THREE.Group();
    frontWheelGroup.position.set(0, wheelRadius, -1.42);
    const frontTire = new THREE.Mesh(wheelGeo, tireMat);
    frontTire.rotation.y = Math.PI / 2;
    const frontRim = new THREE.Mesh(rimGeo, cncMetalMat);
    frontWheelGroup.add(frontTire, frontRim);
    exteriorGroup.add(frontWheelGroup);

    // Sprung chassis assembly (responds to rear squat & fork dive)
    const chassisBody = new THREE.Group();
    exteriorGroup.add(chassisBody);

    // Engine block + trellis frame + fuel tank + tail cowl
    const engineBlock = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.38, 0.48), darkAnodizedMat);
    engineBlock.position.set(0, 0.48, -0.68);
    chassisBody.add(engineBlock);

    const tankMesh = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.24, 0.56), frameAccentMat);
    tankMesh.position.set(0, 0.86, -0.82);
    tankMesh.rotation.x = 0.14;
    chassisBody.add(tankMesh);

    const seatMesh = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.12, 0.52), tireMat);
    seatMesh.position.set(0, 0.78, -0.34);
    chassisBody.add(seatMesh);

    const tailLightMat = new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xef4444,
      emissiveIntensity: 1.8,
      roughness: 0.2,
    });
    const tailLight = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.05, 0.05), tailLightMat);
    tailLight.position.set(0, 0.82, -0.05);
    chassisBody.add(tailLight);

    // Headlight beam emitter
    const headlightMat = new THREE.MeshStandardMaterial({
      color: 0xfef08a,
      emissive: 0xfde047,
      emissiveIntensity: 2.0,
    });
    const headlight = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.08, 16), headlightMat);
    headlight.rotation.x = Math.PI / 2;
    headlight.position.set(0, 0.86, -1.26);
    chassisBody.add(headlight);

    // Telescopic Front Forks (left & right stanchions)
    const forkGeo = new THREE.CylinderGeometry(0.024, 0.024, 0.78, 12);
    const leftFork = new THREE.Mesh(forkGeo, cncMetalMat);
    leftFork.position.set(-0.12, 0.64, -1.28);
    leftFork.rotation.x = 0.38;
    const rightFork = new THREE.Mesh(forkGeo, cncMetalMat);
    rightFork.position.set(0.12, 0.64, -1.28);
    rightFork.rotation.x = 0.38;
    chassisBody.add(leftFork, rightFork);

    // Rear swingarm
    const swingarm = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.6), cncMetalMat);
    swingarm.position.set(0, 0.36, -0.28);
    chassisBody.add(swingarm);

    // Minimalist 3D Rider silhouette
    const riderTorso = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.46, 0.2), darkAnodizedMat);
    riderTorso.position.set(0, 1.08, -0.44);
    riderTorso.rotation.x = -0.35;
    const riderHelmet = new THREE.Mesh(new THREE.SphereGeometry(0.135, 16, 16), carbonMat);
    riderHelmet.position.set(0, 1.38, -0.58);
    chassisBody.add(riderTorso, riderHelmet);

    // Swappable 3D Exhaust Canister + Emissive Overrun Flame Cone + PointLight
    const exhaustGroup = new THREE.Group();
    exhaustGroup.position.set(0.22, 0.42, -0.24);
    chassisBody.add(exhaustGroup);

    const exhaustCanister = new THREE.Mesh(
      new THREE.CylinderGeometry(0.052, 0.06, 0.56, 16),
      exhaustCanisterMat,
    );
    exhaustCanister.rotation.x = Math.PI / 2 - 0.2;
    exhaustGroup.add(exhaustCanister);

    const flameMat = new THREE.MeshBasicMaterial({
      color: 0xf97316,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flameCone = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.55, 12), flameMat);
    flameCone.rotation.x = Math.PI / 2 - 0.2;
    flameCone.position.set(0, 0.08, 0.48);
    exhaustGroup.add(flameCone);

    const flameLight = new THREE.PointLight(0xf97316, 0, 5.5);
    flameLight.position.set(0, 0.08, 0.42);
    exhaustGroup.add(flameLight);

    // --- FIRST-PERSON 3D HANDLEBAR & TFT COCKPIT RIG (visible in POV) ---
    const povCockpitGroup = new THREE.Group();
    povCockpitGroup.position.set(0, 1.04, -1.04);
    bikePitchGroup.add(povCockpitGroup);

    // Triple clamp & fork caps
    const tripleClamp = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.04, 0.11), cncMetalMat);
    povCockpitGroup.add(tripleClamp);

    const forkCapGeo = new THREE.CylinderGeometry(0.026, 0.026, 0.025, 16);
    const leftForkCap = new THREE.Mesh(forkCapGeo, frameAccentMat);
    leftForkCap.position.set(-0.12, 0.022, 0);
    const rightForkCap = new THREE.Mesh(forkCapGeo, frameAccentMat);
    rightForkCap.position.set(0.12, 0.022, 0);
    povCockpitGroup.add(leftForkCap, rightForkCap);

    // Main handlebar tube
    const handlebarTube = new THREE.Mesh(
      new THREE.CylinderGeometry(0.015, 0.015, 0.74, 14),
      darkAnodizedMat,
    );
    handlebarTube.rotation.z = Math.PI / 2;
    handlebarTube.position.set(0, 0.032, 0.03);
    povCockpitGroup.add(handlebarTube);

    // Left grip + Articulated Clutch Lever
    const gripGeo = new THREE.CylinderGeometry(0.02, 0.02, 0.16, 14);
    gripGeo.rotateZ(Math.PI / 2);
    const leftGrip = new THREE.Mesh(gripGeo, tireMat);
    leftGrip.position.set(-0.31, 0.032, 0.03);
    povCockpitGroup.add(leftGrip);

    const clutchLeverPivot = new THREE.Group();
    clutchLeverPivot.position.set(-0.22, 0.032, -0.01);
    const clutchLeverMesh = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.012, 0.016), cncMetalMat);
    clutchLeverMesh.position.set(-0.08, 0, -0.03);
    clutchLeverPivot.add(clutchLeverMesh);
    povCockpitGroup.add(clutchLeverPivot);

    // Right Twist-Grip Throttle + Cruise Lock Glowing Ring + Brake Lever + Fluid Reservoir
    const throttleGripGroup = new THREE.Group();
    throttleGripGroup.position.set(0.31, 0.032, 0.03);
    const rightGrip = new THREE.Mesh(gripGeo, tireMat);
    const gripStripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.006, 0.008),
      new THREE.MeshBasicMaterial({ color: 0x10b981 }),
    );
    gripStripe.position.set(0, 0.021, 0);
    throttleGripGroup.add(rightGrip, gripStripe);
    povCockpitGroup.add(throttleGripGroup);

    const cruiseLockRingMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      emissive: 0xfacc15,
      emissiveIntensity: 2.2,
    });
    const cruiseLockRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.024, 0.0045, 8, 18),
      cruiseLockRingMat,
    );
    cruiseLockRing.rotation.y = Math.PI / 2;
    cruiseLockRing.position.set(0.225, 0.032, 0.03);
    cruiseLockRing.visible = false;
    povCockpitGroup.add(cruiseLockRing);

    const brakeLeverPivot = new THREE.Group();
    brakeLeverPivot.position.set(0.22, 0.032, -0.01);
    const brakeLeverMesh = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.012, 0.016), cncMetalMat);
    brakeLeverMesh.position.set(0.08, 0, -0.03);
    brakeLeverPivot.add(brakeLeverMesh);
    povCockpitGroup.add(brakeLeverPivot);

    const fluidCup = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022, 0.02, 0.044, 14),
      new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0.65,
        roughness: 0.15,
      }),
    );
    fluidCup.position.set(0.18, 0.075, -0.02);
    povCockpitGroup.add(fluidCup);

    // Bar-end mirrors
    const mirrorGeo = new THREE.CylinderGeometry(0.048, 0.048, 0.012, 18);
    mirrorGeo.rotateX(Math.PI / 2);
    const leftMirror = new THREE.Mesh(mirrorGeo, carbonMat);
    leftMirror.position.set(-0.42, 0.11, 0.01);
    const rightMirror = new THREE.Mesh(mirrorGeo, carbonMat);
    rightMirror.position.set(0.42, 0.11, 0.01);
    povCockpitGroup.add(leftMirror, rightMirror);

    // On-Bar Mounted Emissive 3D TFT Instrument Dash
    const tftHousing = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.13, 0.022), carbonMat);
    tftHousing.position.set(0, 0.125, -0.06);
    tftHousing.rotation.x = -0.34;
    povCockpitGroup.add(tftHousing);

    const tftScreenMat = new THREE.MeshBasicMaterial({
      map: tftDash.texture,
      toneMapped: false,
    });
    const tftScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.112), tftScreenMat);
    tftScreen.position.set(0, 0.125, -0.048);
    tftScreen.rotation.x = -0.34;
    povCockpitGroup.add(tftScreen);

    // 6. HDR Post-Processing Pipeline (Bloom + Vignette + Speed Chromatic Aberration)
    const composer = new EffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
    });
    const renderPass = new RenderPass(scene, camera);
    const bloomEffect = new BloomEffect({
      intensity: 0.65,
      luminanceThreshold: 0.72,
      luminanceSmoothing: 0.25,
      mipmapBlur: true,
    });
    const vignetteEffect = new VignetteEffect({
      eskil: false,
      offset: 0.22,
      darkness: 0.45,
    });
    const chromaOffset = new THREE.Vector2(0, 0);
    const chromaEffect = new ChromaticAberrationEffect({
      offset: chromaOffset,
      radialModulation: true,
      modulationOffset: 0.35,
    });
    const effectPass = new EffectPass(camera, bloomEffect, vignetteEffect, chromaEffect);
    composer.addPass(renderPass);
    composer.addPass(effectPass);

    // ResizeObserver for crisp HiDPI scaling
    const resizeObserver = new ResizeObserver(() => {
      const w = container.clientWidth || 920;
      const h = container.clientHeight || 430;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      composer.setSize(w, h);
    });
    resizeObserver.observe(container);

    // 7. 60fps Render Loop (Zero React State Re-renders!)
    let rafId = 0;
    let lastDashUpdateMs = 0;
    let lastExhaustId = '';
    const startTs = performance.now();

    const animate = (now: number) => {
      const tSec = (now - startTs) / 1000;
      const {
        preset: p,
        exhaust: ex,
        routeId: rId,
        cameraMode: cam,
        gearIndex: curGear,
        manualInclinePct: manIncline,
      } = configRef.current;

      const curRpm = liveRefs.rpmRef.current;
      const curThrottle = liveRefs.throttleRef.current;
      const curClutchEng = liveRefs.clutchEngagementRef.current;
      const curSpeedMps = liveRefs.speedMpsRef.current;
      const curSpeedKph = curSpeedMps * 3.6;
      const curRunState = liveRefs.runStateRef.current;
      const ch = liveRefs.chassisRef.current;
      const flame = liveRefs.exhaustFlameRef.current;
      const brakeHeld = liveRefs.brakeHeldRef.current;
      const lockedThrottle = liveRefs.lockedThrottleRef.current;
      const pistonSpeedMps = liveRefs.pistonSpeedMpsRef.current;
      const luggingPct = liveRefs.luggingIndexPctRef.current;
      const slipperActive = liveRefs.slipperActiveRef.current;
      const gttActive = liveRefs.gttActiveRef.current;

      const routeProfile = getRouteProfile(rId);
      const routeSample = getRouteSampleAtDistance(rId, ch.distanceM, manIncline);

      // Update sky & fog palette to match active route
      (scene.background as THREE.Color).set(routeProfile.skyTopColor);
      fog.color.set(routeProfile.skyBottomColor);
      frameAccentMat.color.set(p.accentColor);

      // Update continuous 3D road spline, curbs, guardrails & instanced props
      track.update(ch.distanceM, rId, manIncline, tSec, 'golden-dusk');

      // Update exhaust canister silhouette & material when swapped live
      if (lastExhaustId !== ex.id) {
        lastExhaustId = ex.id;
        if (ex.id === 'yoshimura-carbon') {
          exhaustCanister.material = carbonMat;
          exhaustCanister.scale.set(1.05, 0.92, 1.05);
        } else {
          exhaustCanister.material = exhaustCanisterMat;
          if (ex.id === 'sc-project-crt') {
            exhaustCanister.scale.set(1.15, 0.52, 1.15);
            exhaustCanisterMat.color.set(0x94a3b8);
          } else if (ex.id === 'stock-oem') {
            exhaustCanister.scale.set(1.0, 1.25, 1.0);
            exhaustCanisterMat.color.set(0x475569);
          } else if (ex.id === 'red-rooster') {
            exhaustCanister.scale.set(1.08, 1.05, 1.08);
            exhaustCanisterMat.color.set(0xd4d4d8);
          } else {
            exhaustCanister.scale.set(1.02, 0.88, 1.02);
            exhaustCanisterMat.color.set(0xb8c8dc);
          }
        }
      }

      // High-RPM exhaust heat glow + synchronous overrun flames
      const heatGlow = Math.max(0, Math.min(1, (curRpm - 4000) / 5500));
      exhaustCanisterMat.emissive.setHex(0xf97316);
      exhaustCanisterMat.emissiveIntensity = heatGlow * 0.45;

      const flameAgeMs = now - flame.timestampMs;
      const flameFade =
        flameAgeMs >= 0 && flameAgeMs < 145
          ? Math.max(0, 1 - flameAgeMs / 145) * flame.intensity
          : 0;
      flameMat.opacity = flameFade * 0.92;
      flameMat.color.setHex(flame.isBlueFlame ? 0x38bdf8 : 0xf97316);
      flameCone.scale.set(1 + flameFade * 0.4, 0.6 + flameFade * 1.1, 1 + flameFade * 0.4);
      flameLight.color.setHex(flame.isBlueFlame ? 0x38bdf8 : 0xf97316);
      flameLight.intensity = flameFade * 6.5;

      // Update bike position, lean, wheelie/fork-dive pitch, and wheel spin
      bikeRoot.position.set(ch.laneOffsetM, 0, 0);
      bikeLeanGroup.rotation.z = (-ch.leanAngleDeg * Math.PI) / 180;
      bikePitchGroup.rotation.x = (ch.pitchAngleDeg * Math.PI) / 180;

      rearWheelGroup.rotation.x = -ch.wheelAngleRad;
      frontWheelGroup.rotation.x = -ch.wheelAngleRad;
      chassisBody.position.y = -(ch.frontCompression * 0.05 + ch.rearCompression * 0.05);
      tailLightMat.emissiveIntensity = brakeHeld ? 4.2 : 1.4;

      // Animate live handlebar controls + engine stress vibration
      const isLugging = curRunState === 'RUNNING' && luggingPct > 35;
      const isHighBuzz = curRunState === 'RUNNING' && pistonSpeedMps > 18;
      let vibX = 0;
      let vibY = 0;
      if (isLugging) {
        const amp = 0.008 + ((luggingPct - 35) / 65) * 0.009;
        vibX = Math.sin(tSec * Math.PI * 2 * 14) * amp;
        vibY = Math.cos(tSec * Math.PI * 2 * 14 * 1.35) * amp * 0.6;
      } else if (isHighBuzz) {
        vibX = Math.sin(tSec * 145) * 0.0028;
        vibY = Math.cos(tSec * 170) * 0.0024;
      }

      povCockpitGroup.position.set(vibX, 1.04 - ch.frontCompression * 0.06 + vibY, -1.04);
      povCockpitGroup.rotation.y = (-ch.leanAngleDeg * 0.08 * Math.PI) / 180;

      // Clutch lever pull, Brake lever squeeze, Throttle twist (0..68°), Cruise Lock ring
      clutchLeverPivot.rotation.y = (1 - curClutchEng) * 0.34;
      brakeLeverPivot.rotation.y = brakeHeld ? -0.32 : 0;
      throttleGripGroup.rotation.x = (-curThrottle * 68 * Math.PI) / 180;
      cruiseLockRing.visible = lockedThrottle > 0.01;

      // Refresh High-DPI TFT Dash texture at ~30Hz
      if (now - lastDashUpdateMs >= 33) {
        lastDashUpdateMs = now;
        const shiftStrobe =
          curRunState === 'RUNNING' &&
          (isHighBuzz || curRpm >= p.redlineRpm * 0.92) &&
          Math.sin(tSec * 40) > 0;
        tftDash.update({
          preset: p,
          rpm: curRpm,
          speedKph: curSpeedKph,
          gearIndex: curGear,
          runState: curRunState,
          roadGradePct: routeSample.gradePct,
          forkCompressionMm: ch.forkCompressionMm,
          sprintElapsedSec: ch.sprintElapsedSec,
          sprintActive: ch.sprintActive,
          time0To100Sec: ch.time0To100Sec,
          gttActive,
          slipperActive,
          shiftStrobe,
          lockedThrottle,
        });
      }

      // Dynamic FOV & Speed-coupled Chromatic Aberration
      const speedNorm = Math.max(0, Math.min(1, Math.abs(curSpeedKph) / 180));
      const targetFov = cam === 'pov' ? 62 + speedNorm * 16 : 56 + speedNorm * 10;
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov = targetFov;
        camera.updateProjectionMatrix();
      }
      const chromaAmt = speedNorm > 0.35 ? (speedNorm - 0.35) * 0.0028 : 0;
      chromaOffset.set(chromaAmt, chromaAmt * 0.45);

      // Camera Mode Positioning (1: POV, 2: Side Suspension, 3: Exhaust Chase)
      if (cam === 'pov') {
        exteriorGroup.visible = false;
        povCockpitGroup.visible = true;

        const leanRad = (-ch.leanAngleDeg * Math.PI) / 180;
        const pitchRad = (ch.pitchAngleDeg * Math.PI) / 180;
        camera.position.set(
          ch.laneOffsetM + Math.sin(-leanRad) * 0.35 + vibX * 0.6,
          1.34 - ch.frontCompression * 0.08 + Math.sin(pitchRad) * 0.32 + vibY * 0.5,
          -0.62,
        );
        camera.rotation.order = 'YXZ';
        camera.rotation.set(
          -0.11 + pitchRad * 0.85,
          0,
          leanRad * 0.88,
        );
      } else if (cam === 'side') {
        exteriorGroup.visible = true;
        povCockpitGroup.visible = false;

        camera.position.set(ch.laneOffsetM + 3.45, 0.92, -0.68);
        camera.rotation.order = 'XYZ';
        camera.lookAt(ch.laneOffsetM, 0.65, -0.68);
      } else {
        exteriorGroup.visible = true;
        povCockpitGroup.visible = false;

        camera.position.set(
          ch.laneOffsetM + ch.leanAngleDeg * 0.012,
          1.12,
          1.85,
        );
        camera.rotation.order = 'XYZ';
        camera.lookAt(ch.laneOffsetM, 0.72, -1.8);
      }

      // Direct DOM update for dynamic track warnings (zero React re-renders)
      if (warningBannerRef.current) {
        let msg = '';
        if (ch.loopOutWarning) {
          msg = 'LOOP-OUT (>55°) — EASE [W] / TAP BRAKE [S]';
        } else if (ch.frontWheelOffGround) {
          msg = `WHEELIE +${ch.pitchAngleDeg.toFixed(0)}°`;
        } else if (ch.offRoadWarning) {
          msg = 'CENTRIFUGAL DRIFT — LEAN INTO TURN [←/→]';
        } else if (ch.rearWheelSpinning) {
          msg = 'REAR WHEELSPIN';
        } else if (ch.rearWheelHop) {
          msg = p.transmission.hasSlipperClutch ? 'SLIPPER DAMPED CHIRP' : 'REAR WHEEL HOP';
        } else if (curSpeedKph < -0.5) {
          msg = 'ROLLING BACK — HOLD BRAKE [S]';
        }
        warningBannerRef.current.textContent = msg;
        warningBannerRef.current.style.display = msg ? 'block' : 'none';
      }

      composer.render();
      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      composer.dispose();
      track.dispose();
      tftDash.dispose();
      textures.dispose();
      cncMetalMat.dispose();
      darkAnodizedMat.dispose();
      carbonMat.dispose();
      tireMat.dispose();
      frameAccentMat.dispose();
      exhaustCanisterMat.dispose();
      wheelGeo.dispose();
      rimGeo.dispose();
      forkGeo.dispose();
      gripGeo.dispose();
      mirrorGeo.dispose();
      forkCapGeo.dispose();
      tailLightMat.dispose();
      headlightMat.dispose();
      flameMat.dispose();
      cruiseLockRingMat.dispose();
      tftScreenMat.dispose();
      renderer.dispose();
    };
  }, [liveRefs]);

  return (
    <div className="webgl-viewport-host">
      <div ref={containerRef} className="webgl-canvas-mount" />
      <div ref={warningBannerRef} className="webgl-warning-pill" style={{ display: 'none' }} />
    </div>
  );
};
