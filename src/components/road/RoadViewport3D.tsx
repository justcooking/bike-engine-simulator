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
import { createBikeConsoleRenderer } from '../../graphics/bikeConsoleRenderer';
import { createDynamicTrackSystem } from '../../graphics/trackBuilder';
import type { WeatherPreset } from '../../graphics/trackBuilder';
import type { ExhaustFlameState } from '../EngineCadCanvas';

export type GraphicsQuality = 'ultra' | 'performance';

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
  stallJoltActiveRef: React.MutableRefObject<boolean>;
}

export interface RoadViewport3DProps {
  preset: EnginePreset;
  exhaust: ExhaustProfile;
  routeId: RoadRouteId;
  cameraMode: RoadCameraMode;
  weather: WeatherPreset;
  highBeamOn: boolean;
  graphicsQuality: GraphicsQuality;
  gearIndex: number;
  manualInclinePct: number;
  liveRefs: RoadViewportLiveRefs;
}

const RAIN_COUNT = 260;
const SMOKE_COUNT = 32;

function getBikeTankColorHex(presetId: string): number {
  switch (presetId) {
    case 'cb350-single':
      return 0xb45309; // Honda Heritage Gold / Dark Bronze
    case 'ronin-225-single':
      return 0x475569; // TVS Matte Slate Grey
    case 'duke-390-single':
      return 0xff6600; // KTM Racing Orange
    case 'interceptor-650-twin':
      return 0x0d9488; // RE Chrome / Teal
    case 'z900-inline4':
      return 0x65d126; // Kawasaki Sugomi Lime
    default:
      return 0xf59e0b;
  }
}

function create4StepToonGradient(): THREE.DataTexture {
  const data = new Uint8Array([
    72, 72, 72, 255,
    138, 138, 138, 255,
    205, 205, 205, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function addInkOutline(
  mesh: THREE.Mesh,
  outlineMat: THREE.Material,
  scaleFactor = 1.07,
): void {
  const hull = new THREE.Mesh(mesh.geometry, outlineMat);
  hull.scale.setScalar(scaleFactor);
  mesh.add(hull);
}

export const RoadViewport3D: React.FC<RoadViewport3DProps> = ({
  preset,
  exhaust,
  routeId,
  cameraMode,
  weather,
  highBeamOn,
  graphicsQuality,
  gearIndex,
  manualInclinePct,
  liveRefs,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const speedFxCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const warningBannerRef = useRef<HTMLDivElement | null>(null);

  const configRef = useRef({
    preset,
    exhaust,
    routeId,
    cameraMode,
    weather,
    highBeamOn,
    graphicsQuality,
    gearIndex,
    manualInclinePct,
  });

  useEffect(() => {
    configRef.current = {
      preset,
      exhaust,
      routeId,
      cameraMode,
      weather,
      highBeamOn,
      graphicsQuality,
      gearIndex,
      manualInclinePct,
    };
  }, [
    preset,
    exhaust,
    routeId,
    cameraMode,
    weather,
    highBeamOn,
    graphicsQuality,
    gearIndex,
    manualInclinePct,
  ]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const width = container.clientWidth || 920;
    const height = container.clientHeight || 440;

    // 1. WebGLRenderer + HDR Tone Mapping
    const renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      alpha: false,
    });
    const maxDpr =
      configRef.current.graphicsQuality === 'ultra'
        ? Math.min(window.devicePixelRatio || 1, 2)
        : 1;
    renderer.setPixelRatio(maxDpr);
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = configRef.current.graphicsQuality === 'ultra';
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.domElement.className = 'road-sim-canvas';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // 2. Scene, Fog & Stylized Lighting Rig
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1021);
    const fog = new THREE.FogExp2(0x161d2c, 0.0085);
    scene.fog = fog;

    const camera = new THREE.PerspectiveCamera(62, width / height, 0.06, 420);

    const hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x1e293b, 0.95);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xffcf99, 2.45);
    sunLight.position.set(28, 36, -52);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(1024, 1024);
    sunLight.shadow.camera.near = 1;
    sunLight.shadow.camera.far = 140;
    sunLight.shadow.camera.left = -22;
    sunLight.shadow.camera.right = 22;
    sunLight.shadow.camera.top = 22;
    sunLight.shadow.camera.bottom = -22;
    scene.add(sunLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.85);
    rimLight.position.set(-22, 12, 20);
    scene.add(rimLight);

    // 3. Procedural Textures, 4-Step Toon Gradient, Per-Bike Console Renderer & 3D Track
    const textures = createProceduralTextureLibrary(renderer);
    const toonGrad = create4StepToonGradient();
    const consoleRenderer = createBikeConsoleRenderer();
    const track = createDynamicTrackSystem(textures);
    scene.add(track.group);

    // 4. Cel-Shaded Toon Materials + Dark-Ink BackSide Outline Material
    const inkOutlineMat = new THREE.MeshBasicMaterial({
      color: 0x09090b,
      side: THREE.BackSide,
    });

    const chromeToonMat = new THREE.MeshToonMaterial({
      color: 0xe2e8f0,
      gradientMap: toonGrad,
    });

    const cncMetalToonMat = new THREE.MeshToonMaterial({
      map: textures.brushedMetal.albedoMap,
      color: 0xd1d8e2,
      gradientMap: toonGrad,
    });

    const darkAnodizedToonMat = new THREE.MeshToonMaterial({
      color: 0x1e293b,
      gradientMap: toonGrad,
    });

    const carbonToonMat = new THREE.MeshToonMaterial({
      map: textures.carbon.albedoMap,
      color: 0x334155,
      gradientMap: toonGrad,
    });

    const tireToonMat = new THREE.MeshToonMaterial({
      color: 0x141923,
      gradientMap: toonGrad,
    });

    const tankPaintToonMat = new THREE.MeshToonMaterial({
      color: getBikeTankColorHex(configRef.current.preset.id),
      gradientMap: toonGrad,
    });

    const brakeDiscMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      emissive: 0xff4500,
      emissiveIntensity: 0,
      roughness: 0.3,
      metalness: 0.88,
    });

    const exhaustCanisterMat = new THREE.MeshToonMaterial({
      map: textures.brushedMetal.albedoMap,
      color: 0xd4dbe5,
      emissive: 0xf97316,
      emissiveIntensity: 0,
      gradientMap: toonGrad,
    });

    const ktmVisorMat = new THREE.MeshToonMaterial({
      color: 0xff6600,
      gradientMap: toonGrad,
    });

    const sugomiCoverMat = new THREE.MeshToonMaterial({
      color: 0x18222e,
      gradientMap: toonGrad,
    });

    // 5. 3D Articulated Motorcycle Rig
    const bikeRoot = new THREE.Group();
    scene.add(bikeRoot);

    const bikeLeanGroup = new THREE.Group();
    bikeRoot.add(bikeLeanGroup);

    const bikePitchGroup = new THREE.Group();
    bikeLeanGroup.add(bikePitchGroup);

    const headlightSpot = new THREE.SpotLight(0xeef6ff, 1.5, 110, Math.PI / 5.2, 0.45, 1.2);
    headlightSpot.position.set(0, 0.9, -1.25);
    const headlightTarget = new THREE.Object3D();
    headlightTarget.position.set(0, 0.1, -34);
    bikePitchGroup.add(headlightSpot, headlightTarget);
    headlightSpot.target = headlightTarget;

    // --- EXTERIOR 3D CEL-SHADED NAKED MOTORCYCLE (Cam 2 Chase & Cam 3 Exhaust Action) ---
    const exteriorGroup = new THREE.Group();
    bikePitchGroup.add(exteriorGroup);

    const wheelRadius = 0.32;
    const wheelGeo = new THREE.TorusGeometry(wheelRadius - 0.05, 0.07, 14, 28);
    const rimGeo = new THREE.CylinderGeometry(wheelRadius - 0.095, wheelRadius - 0.095, 0.085, 12);
    rimGeo.rotateZ(Math.PI / 2);
    const discGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.012, 20);
    discGeo.rotateZ(Math.PI / 2);

    const rearWheelGroup = new THREE.Group();
    rearWheelGroup.position.set(0, wheelRadius, 0);
    const rearTire = new THREE.Mesh(wheelGeo, tireToonMat);
    rearTire.rotation.y = Math.PI / 2;
    addInkOutline(rearTire, inkOutlineMat, 1.05);
    const rearRim = new THREE.Mesh(rimGeo, cncMetalToonMat);
    const rearDisc = new THREE.Mesh(discGeo, brakeDiscMat);
    rearDisc.position.set(0.06, 0, 0);
    rearWheelGroup.add(rearTire, rearRim, rearDisc);
    exteriorGroup.add(rearWheelGroup);

    const frontWheelGroup = new THREE.Group();
    frontWheelGroup.position.set(0, wheelRadius, -1.42);
    const frontTire = new THREE.Mesh(wheelGeo, tireToonMat);
    frontTire.rotation.y = Math.PI / 2;
    addInkOutline(frontTire, inkOutlineMat, 1.05);
    const frontRim = new THREE.Mesh(rimGeo, cncMetalToonMat);
    const frontDisc = new THREE.Mesh(discGeo, brakeDiscMat);
    frontDisc.position.set(-0.06, 0, 0);
    frontWheelGroup.add(frontTire, frontRim, frontDisc);
    exteriorGroup.add(frontWheelGroup);

    const chassisBody = new THREE.Group();
    exteriorGroup.add(chassisBody);

    const engineBlock = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.38, 0.48), darkAnodizedToonMat);
    engineBlock.position.set(0, 0.48, -0.68);
    addInkOutline(engineBlock, inkOutlineMat, 1.05);
    chassisBody.add(engineBlock);

    const frameTubeGeo = new THREE.CylinderGeometry(0.019, 0.019, 0.86, 10);
    const leftTrellis = new THREE.Mesh(frameTubeGeo, tankPaintToonMat);
    leftTrellis.position.set(-0.15, 0.68, -0.82);
    leftTrellis.rotation.x = 1.18;
    const rightTrellis = new THREE.Mesh(frameTubeGeo, tankPaintToonMat);
    rightTrellis.position.set(0.15, 0.68, -0.82);
    rightTrellis.rotation.x = 1.18;
    chassisBody.add(leftTrellis, rightTrellis);

    const tankMesh = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.24, 0.56), tankPaintToonMat);
    tankMesh.position.set(0, 0.86, -0.82);
    tankMesh.rotation.x = 0.14;
    addInkOutline(tankMesh, inkOutlineMat, 1.05);
    chassisBody.add(tankMesh);

    const seatMesh = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.12, 0.52), tireToonMat);
    seatMesh.position.set(0, 0.78, -0.34);
    addInkOutline(seatMesh, inkOutlineMat, 1.05);
    chassisBody.add(seatMesh);

    const tailLightMat = new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xef4444,
      emissiveIntensity: 1.8,
      roughness: 0.2,
    });
    const tailLight = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.055, 0.05), tailLightMat);
    tailLight.position.set(0, 0.82, -0.05);
    chassisBody.add(tailLight);

    const headlightMat = new THREE.MeshStandardMaterial({
      color: 0xfef08a,
      emissive: 0xfde047,
      emissiveIntensity: 2.2,
    });
    const headlight = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.08, 16), headlightMat);
    headlight.rotation.x = Math.PI / 2;
    headlight.position.set(0, 0.86, -1.26);
    chassisBody.add(headlight);

    const forkGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.8, 12);
    const leftFork = new THREE.Mesh(forkGeo, cncMetalToonMat);
    leftFork.position.set(-0.12, 0.64, -1.28);
    leftFork.rotation.x = 0.38;
    addInkOutline(leftFork, inkOutlineMat, 1.12);
    const rightFork = new THREE.Mesh(forkGeo, cncMetalToonMat);
    rightFork.position.set(0.12, 0.64, -1.28);
    rightFork.rotation.x = 0.38;
    addInkOutline(rightFork, inkOutlineMat, 1.12);
    chassisBody.add(leftFork, rightFork);

    const swingarm = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.06, 0.62), cncMetalToonMat);
    swingarm.position.set(0, 0.36, -0.28);
    addInkOutline(swingarm, inkOutlineMat, 1.06);
    chassisBody.add(swingarm);

    const monoShockMat = new THREE.MeshToonMaterial({ color: 0xf59e0b, gradientMap: toonGrad });
    const monoShock = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.32, 12), monoShockMat);
    monoShock.position.set(0, 0.54, -0.34);
    monoShock.rotation.x = -0.45;
    chassisBody.add(monoShock);

    const chainStrip = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.04, 0.62), darkAnodizedToonMat);
    chainStrip.position.set(-0.145, 0.35, -0.3);
    chassisBody.add(chainStrip);

    const riderTorso = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.46, 0.2), darkAnodizedToonMat);
    riderTorso.position.set(0, 1.08, -0.44);
    riderTorso.rotation.x = -0.35;
    addInkOutline(riderTorso, inkOutlineMat, 1.06);
    const riderHelmet = new THREE.Mesh(new THREE.SphereGeometry(0.135, 16, 16), carbonToonMat);
    riderHelmet.position.set(0, 1.38, -0.58);
    addInkOutline(riderHelmet, inkOutlineMat, 1.06);
    chassisBody.add(riderTorso, riderHelmet);

    // Cel-Shaded Swappable Exhaust Canister + Layered Volumetric Blue/Orange Flame Cones
    const exhaustGroup = new THREE.Group();
    exhaustGroup.position.set(0.22, 0.42, -0.22);
    chassisBody.add(exhaustGroup);

    const exhaustCanister = new THREE.Mesh(
      new THREE.CylinderGeometry(0.052, 0.06, 0.56, 6),
      exhaustCanisterMat,
    );
    exhaustCanister.rotation.x = Math.PI / 2 - 0.2;
    addInkOutline(exhaustCanister, inkOutlineMat, 1.08);
    exhaustGroup.add(exhaustCanister);

    const flameOuterMat = new THREE.MeshBasicMaterial({
      color: 0xf97316,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flameCoreMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flameOuter = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.68, 12), flameOuterMat);
    flameOuter.rotation.x = Math.PI / 2 - 0.2;
    flameOuter.position.set(0, 0.08, 0.54);
    const flameCore = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.46, 10), flameCoreMat);
    flameCore.rotation.x = Math.PI / 2 - 0.2;
    flameCore.position.set(0, 0.07, 0.45);
    exhaustGroup.add(flameOuter, flameCore);

    const flameLight = new THREE.PointLight(0xf97316, 0, 8.0);
    flameLight.position.set(0, 0.1, 0.48);
    exhaustGroup.add(flameLight);

    // =========================================================================
    // FIRST-PERSON 3D CEL-SHADED HANDLEBAR & MORPHING PER-BIKE CONSOLE RIG
    // =========================================================================
    const povCockpitGroup = new THREE.Group();
    povCockpitGroup.position.set(0, 1.0, -1.04);
    bikePitchGroup.add(povCockpitGroup);

    // Sculpted Fuel Tank Crown
    const povTankCrown = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.24, 0.42, 18, 1, false, 0, Math.PI),
      tankPaintToonMat,
    );
    povTankCrown.rotation.z = Math.PI / 2;
    povTankCrown.rotation.y = Math.PI / 2;
    povTankCrown.position.set(0, -0.18, 0.22);
    addInkOutline(povTankCrown, inkOutlineMat, 1.04);
    povCockpitGroup.add(povTankCrown);

    // CNC Triple-Clamp & Fork Caps
    const tripleClamp = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.038, 0.11), cncMetalToonMat);
    addInkOutline(tripleClamp, inkOutlineMat, 1.06);
    povCockpitGroup.add(tripleClamp);

    const forkCapGeo = new THREE.CylinderGeometry(0.027, 0.027, 0.028, 16);
    const leftForkCap = new THREE.Mesh(forkCapGeo, tankPaintToonMat);
    leftForkCap.position.set(-0.125, 0.024, 0);
    addInkOutline(leftForkCap, inkOutlineMat, 1.1);
    const rightForkCap = new THREE.Mesh(forkCapGeo, tankPaintToonMat);
    rightForkCap.position.set(0.125, 0.024, 0);
    addInkOutline(rightForkCap, inkOutlineMat, 1.1);
    povCockpitGroup.add(leftForkCap, rightForkCap);

    // Tapered Fat-Bar Handlebars with Ink Outlines
    const handlebarCenter = new THREE.Mesh(
      new THREE.CylinderGeometry(0.017, 0.017, 0.24, 14),
      darkAnodizedToonMat,
    );
    handlebarCenter.rotation.z = Math.PI / 2;
    handlebarCenter.position.set(0, 0.035, 0.03);
    addInkOutline(handlebarCenter, inkOutlineMat, 1.12);

    const leftBar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.013, 0.016, 0.32, 14),
      darkAnodizedToonMat,
    );
    leftBar.rotation.z = Math.PI / 2 + 0.08;
    leftBar.rotation.y = 0.12;
    leftBar.position.set(-0.24, 0.022, 0.048);
    addInkOutline(leftBar, inkOutlineMat, 1.12);

    const rightBar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.016, 0.013, 0.32, 14),
      darkAnodizedToonMat,
    );
    rightBar.rotation.z = Math.PI / 2 - 0.08;
    rightBar.rotation.y = -0.12;
    rightBar.position.set(0.24, 0.022, 0.048);
    addInkOutline(rightBar, inkOutlineMat, 1.12);
    povCockpitGroup.add(handlebarCenter, leftBar, rightBar);

    // Grips & Articulated Levers
    const gripGeo = new THREE.CylinderGeometry(0.021, 0.021, 0.16, 14);
    gripGeo.rotateZ(Math.PI / 2);
    const leftGrip = new THREE.Mesh(gripGeo, tireToonMat);
    leftGrip.position.set(-0.32, 0.018, 0.056);
    addInkOutline(leftGrip, inkOutlineMat, 1.09);
    povCockpitGroup.add(leftGrip);

    const clutchLeverPivot = new THREE.Group();
    clutchLeverPivot.position.set(-0.22, 0.024, 0.015);
    const clutchLeverMesh = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.012, 0.016), cncMetalToonMat);
    clutchLeverMesh.position.set(-0.08, 0, -0.032);
    addInkOutline(clutchLeverMesh, inkOutlineMat, 1.15);
    clutchLeverPivot.add(clutchLeverMesh);
    povCockpitGroup.add(clutchLeverPivot);

    const throttleGripGroup = new THREE.Group();
    throttleGripGroup.position.set(0.32, 0.018, 0.056);
    const rightGrip = new THREE.Mesh(gripGeo, tireToonMat);
    addInkOutline(rightGrip, inkOutlineMat, 1.09);
    const gripIndexMat = new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x10b981,
      emissiveIntensity: 0.9,
    });
    const gripStripe = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.006, 0.008), gripIndexMat);
    gripStripe.position.set(0, 0.022, 0);
    throttleGripGroup.add(rightGrip, gripStripe);
    povCockpitGroup.add(throttleGripGroup);

    const cruiseLockRingMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      emissive: 0xfacc15,
      emissiveIntensity: 2.8,
    });
    const cruiseLockRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.025, 0.0045, 8, 20),
      cruiseLockRingMat,
    );
    cruiseLockRing.rotation.y = Math.PI / 2;
    cruiseLockRing.position.set(0.235, 0.018, 0.056);
    cruiseLockRing.visible = false;
    povCockpitGroup.add(cruiseLockRing);

    const brakeLeverPivot = new THREE.Group();
    brakeLeverPivot.position.set(0.22, 0.024, 0.015);
    const brakeLeverMesh = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.012, 0.016), cncMetalToonMat);
    brakeLeverMesh.position.set(0.08, 0, -0.032);
    addInkOutline(brakeLeverMesh, inkOutlineMat, 1.15);
    brakeLeverPivot.add(brakeLeverMesh);
    povCockpitGroup.add(brakeLeverPivot);

    const fluidCupMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.72,
      roughness: 0.14,
      metalness: 0.1,
    });
    const fluidCup = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.02, 0.044, 14), fluidCupMat);
    fluidCup.position.set(0.185, 0.072, -0.01);
    const fluidCap = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.01, 14), darkAnodizedToonMat);
    fluidCap.position.set(0.185, 0.096, -0.01);
    povCockpitGroup.add(fluidCup, fluidCap);

    // Bar-End Mirrors
    const mirrorGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.014, 18);
    mirrorGeo.rotateX(Math.PI / 2);
    const leftMirror = new THREE.Mesh(mirrorGeo, carbonToonMat);
    leftMirror.position.set(-0.44, 0.105, 0.035);
    addInkOutline(leftMirror, inkOutlineMat, 1.09);
    const rightMirror = new THREE.Mesh(mirrorGeo, carbonToonMat);
    rightMirror.position.set(0.44, 0.105, 0.035);
    addInkOutline(rightMirror, inkOutlineMat, 1.09);
    povCockpitGroup.add(leftMirror, rightMirror);

    // --- 5 DYNAMIC PER-BIKE 3D INSTRUMENT HOUSINGS ---
    const roundPrimaryScreenMat = new THREE.MeshBasicMaterial({
      map: consoleRenderer.roundPrimaryTexture,
      toneMapped: false,
    });
    const roundSecondaryScreenMat = new THREE.MeshBasicMaterial({
      map: consoleRenderer.roundSecondaryTexture,
      toneMapped: false,
    });
    const rectTftScreenMat = new THREE.MeshBasicMaterial({
      map: consoleRenderer.rectTftTexture,
      toneMapped: false,
    });

    const roundCupGeo = new THREE.CylinderGeometry(0.072, 0.064, 0.046, 24);
    roundCupGeo.rotateX(Math.PI / 2);
    const roundFaceGeo = new THREE.CircleGeometry(0.066, 28);

    // Housing 1: Honda CB350 — Centered Round Chrome-Ringed Gauge Cup
    const cb350Housing = new THREE.Group();
    cb350Housing.position.set(0, 0.132, -0.062);
    cb350Housing.rotation.x = -0.34;
    const cb350Cup = new THREE.Mesh(roundCupGeo, chromeToonMat);
    addInkOutline(cb350Cup, inkOutlineMat, 1.08);
    const cb350Face = new THREE.Mesh(roundFaceGeo, roundPrimaryScreenMat);
    cb350Face.position.z = 0.025;
    cb350Housing.add(cb350Cup, cb350Face);
    povCockpitGroup.add(cb350Housing);

    // Housing 2: TVS Ronin 225 — Left-Offset Asymmetric Round Matte-Black Scrambler Pod (x = -0.085m)
    const roninHousing = new THREE.Group();
    roninHousing.position.set(-0.085, 0.132, -0.056);
    roninHousing.rotation.x = -0.34;
    roninHousing.rotation.y = 0.1;
    const roninCup = new THREE.Mesh(roundCupGeo, darkAnodizedToonMat);
    addInkOutline(roninCup, inkOutlineMat, 1.08);
    const roninFace = new THREE.Mesh(roundFaceGeo, roundPrimaryScreenMat);
    roninFace.position.z = 0.025;
    roninHousing.add(roninCup, roninFace);
    povCockpitGroup.add(roninHousing);

    // Housing 3: KTM 390 Duke Gen-3 — 5" Rectangular TFT Tablet + Orange Visor Cowl
    const ktmHousing = new THREE.Group();
    ktmHousing.position.set(0, 0.132, -0.06);
    ktmHousing.rotation.x = -0.34;
    const ktmBezel = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.138, 0.024), darkAnodizedToonMat);
    addInkOutline(ktmBezel, inkOutlineMat, 1.06);
    const ktmVisor = new THREE.Mesh(new THREE.BoxGeometry(0.275, 0.02, 0.048), ktmVisorMat);
    ktmVisor.position.set(0, 0.074, -0.008);
    addInkOutline(ktmVisor, inkOutlineMat, 1.07);
    const ktmScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.238, 0.119), rectTftScreenMat);
    ktmScreen.position.z = 0.014;
    ktmHousing.add(ktmBezel, ktmVisor, ktmScreen);
    povCockpitGroup.add(ktmHousing);

    // Housing 4: RE Interceptor 650 — Twin-Pod Symmetrical Chrome Analog Clocks
    const reTwinHousing = new THREE.Group();
    reTwinHousing.position.set(0, 0.132, -0.062);
    reTwinHousing.rotation.x = -0.34;

    const reLeftPod = new THREE.Group();
    reLeftPod.position.set(-0.076, 0, 0);
    reLeftPod.rotation.y = 0.08;
    const reLeftCup = new THREE.Mesh(roundCupGeo, chromeToonMat);
    addInkOutline(reLeftCup, inkOutlineMat, 1.08);
    const reLeftFace = new THREE.Mesh(roundFaceGeo, roundPrimaryScreenMat);
    reLeftFace.position.z = 0.025;
    reLeftPod.add(reLeftCup, reLeftFace);

    const reRightPod = new THREE.Group();
    reRightPod.position.set(0.076, 0, 0);
    reRightPod.rotation.y = -0.08;
    const reRightCup = new THREE.Mesh(roundCupGeo, chromeToonMat);
    addInkOutline(reRightCup, inkOutlineMat, 1.08);
    const reRightFace = new THREE.Mesh(roundFaceGeo, roundSecondaryScreenMat);
    reRightFace.position.z = 0.025;
    reRightPod.add(reRightCup, reRightFace);

    reTwinHousing.add(reLeftPod, reRightPod);
    povCockpitGroup.add(reTwinHousing);

    // Housing 5: Kawasaki Z900 — 4.3" Sugomi TFT + Pointed Meter Cover + Top 6-LED Shift Bar
    const z900Housing = new THREE.Group();
    z900Housing.position.set(0, 0.128, -0.058);
    z900Housing.rotation.x = -0.34;
    const z900Bezel = new THREE.Mesh(new THREE.BoxGeometry(0.235, 0.126, 0.022), carbonToonMat);
    addInkOutline(z900Bezel, inkOutlineMat, 1.06);
    const sugomiCowl = new THREE.Mesh(new THREE.ConeGeometry(0.145, 0.08, 4), sugomiCoverMat);
    sugomiCowl.rotation.y = Math.PI / 4;
    sugomiCowl.position.set(0, 0.088, -0.012);
    addInkOutline(sugomiCowl, inkOutlineMat, 1.06);
    const z900Screen = new THREE.Mesh(new THREE.PlaneGeometry(0.214, 0.107), rectTftScreenMat);
    z900Screen.position.z = 0.013;
    z900Housing.add(z900Bezel, sugomiCowl, z900Screen);

    const shiftLedMats: THREE.MeshStandardMaterial[] = [];
    const shiftLedGeo = new THREE.SphereGeometry(0.0065, 8, 8);
    for (let i = 0; i < 6; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: i >= 4 ? 0xef4444 : 0x65d126,
        emissive: i >= 4 ? 0xef4444 : 0x65d126,
        emissiveIntensity: 0,
      });
      shiftLedMats.push(mat);
      const led = new THREE.Mesh(shiftLedGeo, mat);
      led.position.set(-0.075 + i * 0.03, 0.068, 0.012);
      z900Housing.add(led);
    }
    povCockpitGroup.add(z900Housing);

    // 6. GPU InstancedMesh: Monsoon Wet Rain Streaks
    const rainGeo = new THREE.BoxGeometry(0.012, 0.65, 0.012);
    const rainMat = new THREE.MeshBasicMaterial({
      color: 0xbae6fd,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const rainInst = new THREE.InstancedMesh(rainGeo, rainMat, RAIN_COUNT);
    rainInst.frustumCulled = false;
    rainInst.visible = false;
    scene.add(rainInst);

    const rainPos = new Float32Array(RAIN_COUNT * 3);
    for (let i = 0; i < RAIN_COUNT; i++) {
      rainPos[i * 3] = (Math.random() - 0.5) * 18;
      rainPos[i * 3 + 1] = Math.random() * 9;
      rainPos[i * 3 + 2] = -Math.random() * 34;
    }

    // 7. GPU InstancedMesh: Rear Tire Slip Smoke Particles
    const smokeGeo = new THREE.IcosahedronGeometry(0.16, 1);
    const smokeMat = new THREE.MeshBasicMaterial({
      color: 0xcbd5e1,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    const smokeInst = new THREE.InstancedMesh(smokeGeo, smokeMat, SMOKE_COUNT);
    smokeInst.frustumCulled = false;
    scene.add(smokeInst);

    const smokeLife = new Float32Array(SMOKE_COUNT);
    const smokePos = new Float32Array(SMOKE_COUNT * 3);
    let smokeCursor = 0;

    // 8. HDR Post-Processing Composer (Selective Bloom + Vignette + Speed Chromatic Aberration)
    const composer = new EffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
    });
    const renderPass = new RenderPass(scene, camera);
    const bloomEffect = new BloomEffect({
      intensity: 0.68,
      luminanceThreshold: 0.72,
      luminanceSmoothing: 0.24,
      mipmapBlur: true,
    });
    const vignetteEffect = new VignetteEffect({
      eskil: false,
      offset: 0.2,
      darkness: 0.42,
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

    const resizeObserver = new ResizeObserver(() => {
      const w = container.clientWidth || 920;
      const h = container.clientHeight || 440;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      composer.setSize(w, h);
      if (speedFxCanvasRef.current) {
        speedFxCanvasRef.current.width = w;
        speedFxCanvasRef.current.height = h;
      }
    });
    resizeObserver.observe(container);
    if (speedFxCanvasRef.current) {
      speedFxCanvasRef.current.width = width;
      speedFxCanvasRef.current.height = height;
    }

    const chasePos = new THREE.Vector3(0, 1.35, 2.35);
    const dummy = new THREE.Object3D();

    let rafId = 0;
    let lastDashUpdateMs = 0;
    let lastFrameMs = performance.now();
    let lastExhaustId = '';
    let lastPresetId = '';
    let lastWeather: WeatherPreset | null = null;
    let lastQuality: GraphicsQuality | null = null;
    const startTs = performance.now();

    const animate = (now: number) => {
      const dt = Math.max(0.001, Math.min(0.05, (now - lastFrameMs) / 1000));
      lastFrameMs = now;
      const tSec = (now - startTs) / 1000;

      const {
        preset: p,
        exhaust: ex,
        routeId: rId,
        cameraMode: cam,
        weather: curWeather,
        highBeamOn: curHighBeam,
        graphicsQuality: curQuality,
        gearIndex: curGear,
        manualInclinePct: manIncline,
      } = configRef.current;

      if (lastQuality !== curQuality) {
        lastQuality = curQuality;
        const targetDpr = curQuality === 'ultra' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
        renderer.setPixelRatio(targetDpr);
        renderer.shadowMap.enabled = curQuality === 'ultra';
        sunLight.castShadow = curQuality === 'ultra';
      }

      // Morph 3D instrument housing whenever active bike preset changes
      if (lastPresetId !== p.id) {
        lastPresetId = p.id;
        tankPaintToonMat.color.setHex(getBikeTankColorHex(p.id));
        cb350Housing.visible = p.id === 'cb350-single';
        roninHousing.visible = p.id === 'ronin-225-single';
        ktmHousing.visible = p.id === 'duke-390-single';
        reTwinHousing.visible = p.id === 'interceptor-650-twin';
        z900Housing.visible = p.id === 'z900-inline4';
      }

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
      const stallJolt = liveRefs.stallJoltActiveRef.current;

      const routeProfile = getRouteProfile(rId);
      const routeSample = getRouteSampleAtDistance(rId, ch.distanceM, manIncline);

      if (lastWeather !== curWeather) {
        lastWeather = curWeather;
        track.setWeather(curWeather);
      }

      if (curWeather === 'night-touge') {
        (scene.background as THREE.Color).setHex(0x03060c);
        fog.color.setHex(0x050912);
        fog.density = 0.0125;
        sunLight.intensity = 0.25;
        sunLight.color.setHex(0x64748b);
        hemiLight.intensity = 0.28;
        headlightSpot.intensity = curHighBeam ? 48 : 26;
        headlightSpot.angle = curHighBeam ? Math.PI / 4.2 : Math.PI / 5.5;
        headlightSpot.distance = curHighBeam ? 155 : 95;
        headlightTarget.position.z = curHighBeam ? -56 : -30;
      } else if (curWeather === 'monsoon-wet') {
        (scene.background as THREE.Color).setHex(0x0b131d);
        fog.color.setHex(0x13202e);
        fog.density = 0.011;
        sunLight.intensity = 1.15;
        sunLight.color.setHex(0x93c5fd);
        hemiLight.intensity = 0.72;
        headlightSpot.intensity = curHighBeam ? 28 : 14;
        headlightSpot.distance = curHighBeam ? 120 : 80;
        headlightTarget.position.z = curHighBeam ? -44 : -26;
      } else {
        (scene.background as THREE.Color).set(routeProfile.skyTopColor);
        fog.color.set(routeProfile.skyBottomColor);
        fog.density = 0.008;
        sunLight.intensity = 2.45;
        sunLight.color.setHex(0xffcf99);
        hemiLight.intensity = 0.95;
        headlightSpot.intensity = curHighBeam ? 18 : 6;
        headlightSpot.distance = 85;
        headlightTarget.position.z = -34;
      }

      track.update(ch.distanceM, rId, manIncline, tSec, curWeather);

      if (lastExhaustId !== ex.id) {
        lastExhaustId = ex.id;
        if (ex.id === 'yoshimura-carbon') {
          exhaustCanister.material = carbonToonMat;
          exhaustCanister.scale.set(1.06, 0.94, 1.06);
        } else {
          exhaustCanister.material = exhaustCanisterMat;
          if (ex.id === 'sc-project-crt') {
            exhaustCanister.scale.set(1.18, 0.5, 1.18);
            exhaustCanisterMat.color.setHex(0x94a3b8);
          } else if (ex.id === 'stock-oem') {
            exhaustCanister.scale.set(1.0, 1.25, 1.0);
            exhaustCanisterMat.color.setHex(0x475569);
          } else if (ex.id === 'red-rooster') {
            exhaustCanister.scale.set(1.08, 1.05, 1.08);
            exhaustCanisterMat.color.setHex(0xd4d4d8);
          } else {
            exhaustCanister.scale.set(1.04, 0.88, 1.04);
            exhaustCanisterMat.color.setHex(0xb8c8dc);
          }
        }
      }

      const targetDiscGlow = brakeHeld && Math.abs(curSpeedKph) > 15 ? 2.4 : 0;
      brakeDiscMat.emissiveIntensity +=
        (targetDiscGlow - brakeDiscMat.emissiveIntensity) * Math.min(1, dt * 6);

      const heatGlow = Math.max(0, Math.min(1, (curRpm - 4000) / 5500));
      exhaustCanisterMat.emissiveIntensity = heatGlow * 0.5;

      const flameAgeMs = now - flame.timestampMs;
      const flameFade =
        flameAgeMs >= 0 && flameAgeMs < 150
          ? Math.max(0, 1 - flameAgeMs / 150) * flame.intensity
          : 0;
      flameOuterMat.opacity = flameFade * 0.92;
      flameCoreMat.opacity = flameFade * 0.96;
      flameOuterMat.color.setHex(flame.isBlueFlame ? 0x38bdf8 : 0xf97316);
      flameOuter.scale.set(1 + flameFade * 0.45, 0.65 + flameFade * 1.15, 1 + flameFade * 0.45);
      flameCore.scale.set(1 + flameFade * 0.25, 0.65 + flameFade * 1.0, 1 + flameFade * 0.25);
      flameLight.color.setHex(flame.isBlueFlame ? 0x38bdf8 : 0xf97316);
      flameLight.intensity = flameFade * 9.5;

      bikeRoot.position.set(ch.laneOffsetM, 0, 0);
      bikeLeanGroup.rotation.z = (-ch.leanAngleDeg * Math.PI) / 180;
      bikePitchGroup.rotation.x = (ch.pitchAngleDeg * Math.PI) / 180;

      rearWheelGroup.rotation.x = -ch.wheelAngleRad;
      frontWheelGroup.rotation.x = -ch.wheelAngleRad;
      const forkDropM = (ch.forkCompressionMm / 1000) * 0.65;
      chassisBody.position.y = -(forkDropM * 0.5 + ch.rearCompression * 0.05);
      tailLightMat.emissiveIntensity = brakeHeld ? 4.4 : 1.6;

      // Engine stress vibration on 3D handlebar cockpit
      const isLugging = curRunState === 'RUNNING' && luggingPct > 35;
      const isHighBuzz = curRunState === 'RUNNING' && pistonSpeedMps > 18;
      let vibX = 0;
      let vibY = 0;
      if (stallJolt) {
        vibX = Math.sin(tSec * 65) * 0.014;
        vibY = -0.012;
      } else if (isLugging) {
        const amp = 0.008 + ((luggingPct - 35) / 65) * 0.01;
        vibX = Math.sin(tSec * Math.PI * 2 * 14) * amp;
        vibY = Math.cos(tSec * Math.PI * 2 * 14 * 1.35) * amp * 0.6;
      } else if (isHighBuzz) {
        vibX = Math.sin(tSec * 145) * 0.0028;
        vibY = Math.cos(tSec * 170) * 0.0024;
      }

      povCockpitGroup.position.set(vibX, 1.0 - forkDropM * 0.55 + vibY, -1.04);
      // Includes physical 90ms counter-steer handlebar flick from chassis.ts!
      povCockpitGroup.rotation.y = (-ch.handlebarSteerDeg * Math.PI) / 180;

      clutchLeverPivot.rotation.y = (1 - curClutchEng) * 0.36;
      brakeLeverPivot.rotation.y = brakeHeld ? -0.34 : 0;
      throttleGripGroup.rotation.x = (-curThrottle * 68 * Math.PI) / 180;
      cruiseLockRing.visible = lockedThrottle > 0.01;

      const rpmRatio = curRpm / Math.max(1000, p.redlineRpm);
      const redlineStrobe = rpmRatio >= 0.94 && Math.sin(tSec * 44) > 0;
      for (let i = 0; i < shiftLedMats.length; i++) {
        const threshold = 0.72 + i * 0.045;
        const lit = curRunState === 'RUNNING' && (rpmRatio >= threshold || redlineStrobe);
        shiftLedMats[i].emissiveIntensity = lit ? (i >= 4 || redlineStrobe ? 4.5 : 2.2) : 0;
      }

      // Refresh per-bike cartoon console canvas at ~30Hz (with spring-damped needles!)
      if (now - lastDashUpdateMs >= 30) {
        const dashDt = (now - lastDashUpdateMs) / 1000;
        lastDashUpdateMs = now;
        consoleRenderer.update({
          preset: p,
          dt: dashDt,
          rpm: curRpm,
          speedKph: curSpeedKph,
          gearIndex: curGear,
          runState: curRunState,
          throttle: curThrottle,
          brakeHeld,
          leanAngleDeg: ch.leanAngleDeg,
          distanceM: ch.distanceM,
          roadGradePct: routeSample.gradePct,
          luggingIndexPct: luggingPct,
          forkCompressionMm: ch.forkCompressionMm,
          sprintElapsedSec: ch.sprintElapsedSec,
          sprintActive: ch.sprintActive,
          time0To100Sec: ch.time0To100Sec,
          gttActive,
          slipperActive,
          shiftStrobe: redlineStrobe || isHighBuzz,
          lockedThrottle,
        });
      }

      // Monsoon Wet GPU Instanced Rain Streaks
      const rainOn = curWeather === 'monsoon-wet';
      rainInst.visible = rainOn;
      if (rainOn) {
        const rainPitchTilt = Math.min(1.15, Math.abs(curSpeedMps) * 0.032);
        const dropSpeedZ = Math.max(10, Math.abs(curSpeedMps) * 1.15);
        for (let i = 0; i < RAIN_COUNT; i++) {
          const i3 = i * 3;
          rainPos[i3 + 1] -= 19 * dt;
          rainPos[i3 + 2] += dropSpeedZ * dt;
          if (rainPos[i3 + 1] < 0 || rainPos[i3 + 2] > 4) {
            rainPos[i3] = ch.laneOffsetM + (Math.random() - 0.5) * 18;
            rainPos[i3 + 1] = 5 + Math.random() * 5;
            rainPos[i3 + 2] = -2 - Math.random() * 32;
          }
          dummy.position.set(rainPos[i3], rainPos[i3 + 1], rainPos[i3 + 2]);
          dummy.rotation.set(rainPitchTilt, 0, 0);
          dummy.scale.set(1, 1 + rainPitchTilt * 0.7, 1);
          dummy.updateMatrix();
          rainInst.setMatrixAt(i, dummy.matrix);
        }
        rainInst.instanceMatrix.needsUpdate = true;
      }

      // Rear Tire Smoke Slip Particles
      const emitSmoke = (ch.rearWheelSpinning || ch.rearWheelHop) && cam !== 'pov';
      if (emitSmoke) {
        const idx = smokeCursor % SMOKE_COUNT;
        smokeCursor++;
        smokeLife[idx] = 1.0;
        smokePos[idx * 3] = ch.laneOffsetM + (Math.random() - 0.5) * 0.2;
        smokePos[idx * 3 + 1] = 0.14;
        smokePos[idx * 3 + 2] = 0.15;
      }

      let activeSmoke = 0;
      for (let i = 0; i < SMOKE_COUNT; i++) {
        if (smokeLife[i] > 0.02) {
          smokeLife[i] = Math.max(0, smokeLife[i] - dt * 1.8);
          smokePos[i * 3 + 1] += dt * 0.65;
          smokePos[i * 3 + 2] += Math.max(2.5, Math.abs(curSpeedMps) * 0.45) * dt;
          const sc = (1.2 - smokeLife[i]) * 2.2;
          dummy.position.set(smokePos[i * 3], smokePos[i * 3 + 1], smokePos[i * 3 + 2]);
          dummy.rotation.set(tSec, tSec * 0.7, 0);
          dummy.scale.set(sc, sc, sc);
          dummy.updateMatrix();
          smokeInst.setMatrixAt(activeSmoke++, dummy.matrix);
        }
      }
      smokeInst.count = activeSmoke;
      smokeInst.instanceMatrix.needsUpdate = true;

      // Dynamic Speed FOV Warp (62° -> 86° at 180+ km/h) + Helmet Buffeting > 130 km/h
      const speedNorm = Math.max(0, Math.min(1, Math.abs(curSpeedKph) / 180));
      const buffetAmp =
        Math.abs(curSpeedKph) > 130
          ? Math.min(0.012, ((Math.abs(curSpeedKph) - 130) / 80) * 0.01)
          : 0;
      const buffetX = Math.sin(tSec * 52) * buffetAmp;
      const buffetY = Math.cos(tSec * 61) * buffetAmp;

      const targetFov = cam === 'pov' ? 62 + speedNorm * 24 : 58 + speedNorm * 14;
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov = targetFov;
        camera.updateProjectionMatrix();
      }
      const chromaAmt = speedNorm > 0.35 ? (speedNorm - 0.35) * 0.0026 : 0;
      chromaOffset.set(chromaAmt, chromaAmt * 0.45);

      // Camera Mode Positioning
      if (cam === 'pov') {
        exteriorGroup.visible = false;
        povCockpitGroup.visible = true;

        const leanRad = (-ch.leanAngleDeg * Math.PI) / 180;
        const pitchRad = (ch.pitchAngleDeg * Math.PI) / 180;
        camera.position.set(
          ch.laneOffsetM + Math.sin(-leanRad) * 0.34 + vibX * 0.55 + buffetX,
          1.28 - forkDropM * 0.55 + Math.sin(pitchRad) * 0.34 + vibY * 0.45 + buffetY,
          -0.62,
        );
        camera.rotation.order = 'YXZ';
        camera.rotation.set(-0.1 + pitchRad * 0.88, 0, leanRad * 0.7);
      } else if (cam === 'side') {
        exteriorGroup.visible = true;
        povCockpitGroup.visible = false;

        const desiredX = ch.laneOffsetM - ch.leanAngleDeg * 0.018;
        const desiredY = 1.24 + Math.max(0, ch.pitchAngleDeg * 0.008);
        const desiredZ = 2.25 + speedNorm * 0.35;
        const springAlpha = Math.min(1, dt * 8.5);
        chasePos.x += (desiredX - chasePos.x) * springAlpha;
        chasePos.y += (desiredY - chasePos.y) * springAlpha;
        chasePos.z += (desiredZ - chasePos.z) * springAlpha;

        camera.position.copy(chasePos);
        camera.rotation.order = 'YXZ';
        camera.lookAt(ch.laneOffsetM, 0.78, -2.4);
        camera.rotation.z = (-ch.leanAngleDeg * 0.24 * Math.PI) / 180;
      } else {
        exteriorGroup.visible = true;
        povCockpitGroup.visible = false;

        camera.position.set(
          ch.laneOffsetM + 1.05,
          0.48 - forkDropM * 0.2 + vibY * 0.6,
          0.95,
        );
        camera.rotation.order = 'XYZ';
        camera.lookAt(ch.laneOffsetM + 0.12, 0.44, -0.55);
      }

      // Peripheral Comic / Anime Radial Speed-Streak Lines (>110 km/h)
      const fxCanvas = speedFxCanvasRef.current;
      if (fxCanvas) {
        const fxCtx = fxCanvas.getContext('2d');
        if (fxCtx) {
          const fw = fxCanvas.width;
          const fh = fxCanvas.height;
          fxCtx.clearRect(0, 0, fw, fh);

          if (Math.abs(curSpeedKph) > 110) {
            const intensity = Math.min(1, (Math.abs(curSpeedKph) - 110) / 85);
            const cx = fw * 0.5;
            const cy = fh * 0.44;
            const maxR = Math.hypot(fw, fh) * 0.56;
            fxCtx.strokeStyle = `rgba(241, 245, 249, ${0.42 * intensity})`;
            fxCtx.lineWidth = 1.8;

            const streakCount = 26;
            for (let i = 0; i < streakCount; i++) {
              const ang = (i / streakCount) * Math.PI * 2 + Math.sin(tSec * 22 + i) * 0.04;
              const pulse = ((tSec * 9 + i * 0.37) % 1);
              const rStart = maxR * (0.58 + (1 - intensity) * 0.14 + pulse * 0.14);
              const rEnd = maxR * 1.04;
              fxCtx.beginPath();
              fxCtx.moveTo(cx + Math.cos(ang) * rStart, cy + Math.sin(ang) * rStart);
              fxCtx.lineTo(cx + Math.cos(ang) * rEnd, cy + Math.sin(ang) * rEnd);
              fxCtx.stroke();
            }
          }
        }
      }

      // Direct DOM update for dynamic warnings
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

      if (curQuality === 'ultra') {
        composer.render();
      } else {
        renderer.render(scene, camera);
      }

      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      composer.dispose();
      track.dispose();
      consoleRenderer.dispose();
      toonGrad.dispose();
      textures.dispose();

      inkOutlineMat.dispose();
      chromeToonMat.dispose();
      cncMetalToonMat.dispose();
      darkAnodizedToonMat.dispose();
      carbonToonMat.dispose();
      tireToonMat.dispose();
      tankPaintToonMat.dispose();
      brakeDiscMat.dispose();
      exhaustCanisterMat.dispose();
      ktmVisorMat.dispose();
      sugomiCoverMat.dispose();
      monoShockMat.dispose();
      tailLightMat.dispose();
      headlightMat.dispose();
      flameOuterMat.dispose();
      flameCoreMat.dispose();
      gripIndexMat.dispose();
      cruiseLockRingMat.dispose();
      fluidCupMat.dispose();
      roundPrimaryScreenMat.dispose();
      roundSecondaryScreenMat.dispose();
      rectTftScreenMat.dispose();
      rainMat.dispose();
      smokeMat.dispose();
      shiftLedMats.forEach((m) => m.dispose());

      wheelGeo.dispose();
      rimGeo.dispose();
      discGeo.dispose();
      frameTubeGeo.dispose();
      forkGeo.dispose();
      gripGeo.dispose();
      mirrorGeo.dispose();
      forkCapGeo.dispose();
      roundCupGeo.dispose();
      roundFaceGeo.dispose();
      shiftLedGeo.dispose();
      rainGeo.dispose();
      smokeGeo.dispose();
      renderer.dispose();
    };
  }, [liveRefs]);

  return (
    <div className="webgl-viewport-host">
      <div ref={containerRef} className="webgl-canvas-mount" />
      <canvas ref={speedFxCanvasRef} className="speed-lines-overlay" />
      <div ref={warningBannerRef} className="webgl-warning-pill" style={{ display: 'none' }} />
    </div>
  );
};
