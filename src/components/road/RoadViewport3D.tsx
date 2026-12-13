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
      return 0xf97316; // KTM Racing Orange
    case 'interceptor-650-twin':
      return 0x0d9488; // RE Chrome / Teal
    case 'z900-inline4':
      return 0x16a34a; // Kawasaki Sugomi Green
    default:
      return 0xf59e0b;
  }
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
    const maxDpr = configRef.current.graphicsQuality === 'ultra' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    renderer.setPixelRatio(maxDpr);
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = configRef.current.graphicsQuality === 'ultra';
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.domElement.className = 'road-sim-canvas';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // 2. Scene, Fog & Dynamic Lighting Rig
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1021);
    const fog = new THREE.FogExp2(0x161d2c, 0.0085);
    scene.fog = fog;

    const camera = new THREE.PerspectiveCamera(62, width / height, 0.06, 420);

    const hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x1e293b, 0.85);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xffcf99, 2.35);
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

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.72);
    rimLight.position.set(-22, 12, 20);
    scene.add(rimLight);

    // 3. Procedural PBR Textures, TFT Dash & Continuous 3D Spline Track
    const textures = createProceduralTextureLibrary(renderer);
    const tftDash = createTftDashTexture();
    const track = createDynamicTrackSystem(textures);
    scene.add(track.group);

    // 4. Shared PBR Materials
    const cncMetalMat = new THREE.MeshStandardMaterial({
      map: textures.brushedMetal.albedoMap,
      roughnessMap: textures.brushedMetal.roughnessMap,
      bumpMap: textures.brushedMetal.bumpMap,
      bumpScale: 0.014,
      color: 0xd1d8e2,
      roughness: 0.25,
      metalness: 0.85,
    });

    const darkAnodizedMat = new THREE.MeshStandardMaterial({
      color: 0x1a2232,
      roughness: 0.34,
      metalness: 0.82,
    });

    const carbonMat = new THREE.MeshStandardMaterial({
      map: textures.carbon.albedoMap,
      roughnessMap: textures.carbon.roughnessMap,
      bumpMap: textures.carbon.bumpMap,
      bumpScale: 0.012,
      roughness: 0.35,
      metalness: 0.28,
    });

    const tireMat = new THREE.MeshStandardMaterial({
      color: 0x10141c,
      roughness: 0.86,
      metalness: 0.05,
    });

    const tankPaintMat = new THREE.MeshStandardMaterial({
      color: getBikeTankColorHex(configRef.current.preset.id),
      roughness: 0.22,
      metalness: 0.52,
    });

    const brakeDiscMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      emissive: 0xff4500,
      emissiveIntensity: 0,
      roughness: 0.3,
      metalness: 0.88,
    });

    const exhaustCanisterMat = new THREE.MeshStandardMaterial({
      map: textures.brushedMetal.albedoMap,
      roughnessMap: textures.brushedMetal.roughnessMap,
      color: 0xd4dbe5,
      emissive: 0xf97316,
      emissiveIntensity: 0,
      roughness: 0.28,
      metalness: 0.86,
    });

    // 5. 3D Articulated Motorcycle Rig
    const bikeRoot = new THREE.Group();
    scene.add(bikeRoot);

    const bikeLeanGroup = new THREE.Group();
    bikeRoot.add(bikeLeanGroup);

    const bikePitchGroup = new THREE.Group();
    bikeLeanGroup.add(bikePitchGroup);

    // Bike LED Projector Headlight (SpotLight + Target)
    const headlightSpot = new THREE.SpotLight(0xeef6ff, 1.5, 110, Math.PI / 5.2, 0.45, 1.2);
    headlightSpot.position.set(0, 0.9, -1.25);
    const headlightTarget = new THREE.Object3D();
    headlightTarget.position.set(0, 0.1, -34);
    bikePitchGroup.add(headlightSpot, headlightTarget);
    headlightSpot.target = headlightTarget;

    // --- EXTERIOR 3D NAKED MOTORCYCLE (Visible in Cam 2 Chase & Cam 3 Exhaust Action) ---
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
    const rearTire = new THREE.Mesh(wheelGeo, tireMat);
    rearTire.rotation.y = Math.PI / 2;
    const rearRim = new THREE.Mesh(rimGeo, cncMetalMat);
    const rearDisc = new THREE.Mesh(discGeo, brakeDiscMat);
    rearDisc.position.set(0.06, 0, 0);
    rearWheelGroup.add(rearTire, rearRim, rearDisc);
    exteriorGroup.add(rearWheelGroup);

    const frontWheelGroup = new THREE.Group();
    frontWheelGroup.position.set(0, wheelRadius, -1.42);
    const frontTire = new THREE.Mesh(wheelGeo, tireMat);
    frontTire.rotation.y = Math.PI / 2;
    const frontRim = new THREE.Mesh(rimGeo, cncMetalMat);
    const frontDisc = new THREE.Mesh(discGeo, brakeDiscMat);
    frontDisc.position.set(-0.06, 0, 0);
    frontWheelGroup.add(frontTire, frontRim, frontDisc);
    exteriorGroup.add(frontWheelGroup);

    const chassisBody = new THREE.Group();
    exteriorGroup.add(chassisBody);

    // Engine crankcase + cylinder fins
    const engineBlock = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.38, 0.48), darkAnodizedMat);
    engineBlock.position.set(0, 0.48, -0.68);
    engineBlock.castShadow = true;
    chassisBody.add(engineBlock);

    // Tubular Trellis Frame rails (left & right)
    const frameTubeGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.86, 10);
    const leftTrellis = new THREE.Mesh(frameTubeGeo, tankPaintMat);
    leftTrellis.position.set(-0.15, 0.68, -0.82);
    leftTrellis.rotation.x = 1.18;
    const rightTrellis = new THREE.Mesh(frameTubeGeo, tankPaintMat);
    rightTrellis.position.set(0.15, 0.68, -0.82);
    rightTrellis.rotation.x = 1.18;
    chassisBody.add(leftTrellis, rightTrellis);

    // Sculpted Fuel Tank
    const tankMesh = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.24, 0.56), tankPaintMat);
    tankMesh.position.set(0, 0.86, -0.82);
    tankMesh.rotation.x = 0.14;
    tankMesh.castShadow = true;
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

    // Telescopic Front Forks
    const forkGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.8, 12);
    const leftFork = new THREE.Mesh(forkGeo, cncMetalMat);
    leftFork.position.set(-0.12, 0.64, -1.28);
    leftFork.rotation.x = 0.38;
    const rightFork = new THREE.Mesh(forkGeo, cncMetalMat);
    rightFork.position.set(0.12, 0.64, -1.28);
    rightFork.rotation.x = 0.38;
    chassisBody.add(leftFork, rightFork);

    // Rear Swingarm + Mono-Shock Coil Spring + Drive Chain
    const swingarm = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.06, 0.62), cncMetalMat);
    swingarm.position.set(0, 0.36, -0.28);
    chassisBody.add(swingarm);

    const monoShock = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.036, 0.32, 12),
      new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.35, metalness: 0.55 }),
    );
    monoShock.position.set(0, 0.54, -0.34);
    monoShock.rotation.x = -0.45;
    chassisBody.add(monoShock);

    const chainStrip = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.04, 0.62), darkAnodizedMat);
    chainStrip.position.set(-0.145, 0.35, -0.3);
    chassisBody.add(chainStrip);

    // Minimalist 3D Rider
    const riderTorso = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.46, 0.2), darkAnodizedMat);
    riderTorso.position.set(0, 1.08, -0.44);
    riderTorso.rotation.x = -0.35;
    const riderHelmet = new THREE.Mesh(new THREE.SphereGeometry(0.135, 16, 16), carbonMat);
    riderHelmet.position.set(0, 1.38, -0.58);
    chassisBody.add(riderTorso, riderHelmet);

    // Swappable 3D Exhaust Muffler + Volumetric Blue/Orange Flame Cone + PointLight
    const exhaustGroup = new THREE.Group();
    exhaustGroup.position.set(0.22, 0.42, -0.22);
    chassisBody.add(exhaustGroup);

    const exhaustCanister = new THREE.Mesh(
      new THREE.CylinderGeometry(0.052, 0.06, 0.56, 6), // Hex profile works great for Akrapovič & rounds via smooth shading
      exhaustCanisterMat,
    );
    exhaustCanister.rotation.x = Math.PI / 2 - 0.2;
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
    const flameOuter = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.64, 12), flameOuterMat);
    flameOuter.rotation.x = Math.PI / 2 - 0.2;
    flameOuter.position.set(0, 0.08, 0.52);
    const flameCore = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.42, 10), flameCoreMat);
    flameCore.rotation.x = Math.PI / 2 - 0.2;
    flameCore.position.set(0, 0.07, 0.44);
    exhaustGroup.add(flameOuter, flameCore);

    const flameLight = new THREE.PointLight(0xf97316, 0, 7.5);
    flameLight.position.set(0, 0.1, 0.48);
    exhaustGroup.add(flameLight);

    // --- FIRST-PERSON 3D SCULPTED HANDLEBAR & COCKPIT RIG (Camera 1 POV) ---
    const povCockpitGroup = new THREE.Group();
    povCockpitGroup.position.set(0, 1.0, -1.04);
    bikePitchGroup.add(povCockpitGroup);

    // Sculpted Fuel Tank Crown visible at bottom of POV
    const povTankCrown = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.24, 0.42, 18, 1, false, 0, Math.PI),
      tankPaintMat,
    );
    povTankCrown.rotation.z = Math.PI / 2;
    povTankCrown.rotation.y = Math.PI / 2;
    povTankCrown.position.set(0, -0.18, 0.22);
    povCockpitGroup.add(povTankCrown);

    // CNC Anodized Triple-Clamp & Risers
    const tripleClamp = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.038, 0.11), cncMetalMat);
    povCockpitGroup.add(tripleClamp);

    const forkCapGeo = new THREE.CylinderGeometry(0.027, 0.027, 0.028, 16);
    const leftForkCap = new THREE.Mesh(forkCapGeo, tankPaintMat);
    leftForkCap.position.set(-0.125, 0.024, 0);
    const rightForkCap = new THREE.Mesh(forkCapGeo, tankPaintMat);
    rightForkCap.position.set(0.125, 0.024, 0);
    povCockpitGroup.add(leftForkCap, rightForkCap);

    // Tapered Fat-Bar Handlebars
    const handlebarCenter = new THREE.Mesh(
      new THREE.CylinderGeometry(0.017, 0.017, 0.24, 14),
      darkAnodizedMat,
    );
    handlebarCenter.rotation.z = Math.PI / 2;
    handlebarCenter.position.set(0, 0.035, 0.03);
    const leftBar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.013, 0.016, 0.32, 14),
      darkAnodizedMat,
    );
    leftBar.rotation.z = Math.PI / 2 + 0.08;
    leftBar.rotation.y = 0.12;
    leftBar.position.set(-0.24, 0.022, 0.048);
    const rightBar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.016, 0.013, 0.32, 14),
      darkAnodizedMat,
    );
    rightBar.rotation.z = Math.PI / 2 - 0.08;
    rightBar.rotation.y = -0.12;
    rightBar.position.set(0.24, 0.022, 0.048);
    povCockpitGroup.add(handlebarCenter, leftBar, rightBar);

    // Left Grip + Articulated Aluminum Clutch Lever
    const gripGeo = new THREE.CylinderGeometry(0.021, 0.021, 0.16, 14);
    gripGeo.rotateZ(Math.PI / 2);
    const leftGrip = new THREE.Mesh(gripGeo, tireMat);
    leftGrip.position.set(-0.32, 0.018, 0.056);
    povCockpitGroup.add(leftGrip);

    const clutchLeverPivot = new THREE.Group();
    clutchLeverPivot.position.set(-0.22, 0.024, 0.015);
    const clutchLeverMesh = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.012, 0.016), cncMetalMat);
    clutchLeverMesh.position.set(-0.08, 0, -0.032);
    clutchLeverPivot.add(clutchLeverMesh);
    povCockpitGroup.add(clutchLeverPivot);

    // Right Twist-Grip Throttle Sleeve (rotates 0°–68° with W) + Illuminated Cruise Lock Ring
    const throttleGripGroup = new THREE.Group();
    throttleGripGroup.position.set(0.32, 0.018, 0.056);
    const rightGrip = new THREE.Mesh(gripGeo, tireMat);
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

    // Right Front Brake Lever + Translucent Amber Brake Fluid Reservoir Cup
    const brakeLeverPivot = new THREE.Group();
    brakeLeverPivot.position.set(0.22, 0.024, 0.015);
    const brakeLeverMesh = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.012, 0.016), cncMetalMat);
    brakeLeverMesh.position.set(0.08, 0, -0.032);
    brakeLeverPivot.add(brakeLeverMesh);
    povCockpitGroup.add(brakeLeverPivot);

    const fluidCupMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.7,
      roughness: 0.14,
      metalness: 0.1,
    });
    const fluidCup = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.02, 0.044, 14), fluidCupMat);
    fluidCup.position.set(0.185, 0.072, -0.01);
    const fluidCap = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.01, 14), darkAnodizedMat);
    fluidCap.position.set(0.185, 0.096, -0.01);
    povCockpitGroup.add(fluidCup, fluidCap);

    // Bar-End Mirrors
    const mirrorGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.014, 18);
    mirrorGeo.rotateX(Math.PI / 2);
    const leftMirror = new THREE.Mesh(mirrorGeo, carbonMat);
    leftMirror.position.set(-0.44, 0.105, 0.035);
    const rightMirror = new THREE.Mesh(mirrorGeo, carbonMat);
    rightMirror.position.set(0.44, 0.105, 0.035);
    povCockpitGroup.add(leftMirror, rightMirror);

    // Emissive 3D Glass TFT Screen + Dedicated 6-LED Crimson Shift-Light Array
    const tftHousing = new THREE.Mesh(new THREE.BoxGeometry(0.245, 0.132, 0.022), carbonMat);
    tftHousing.position.set(0, 0.128, -0.058);
    tftHousing.rotation.x = -0.34;
    povCockpitGroup.add(tftHousing);

    const tftScreenMat = new THREE.MeshBasicMaterial({
      map: tftDash.texture,
      toneMapped: false,
    });
    const tftScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.224, 0.114), tftScreenMat);
    tftScreen.position.set(0, 0.128, -0.046);
    tftScreen.rotation.x = -0.34;
    povCockpitGroup.add(tftScreen);

    const shiftLedMats: THREE.MeshStandardMaterial[] = [];
    const shiftLedGeo = new THREE.SphereGeometry(0.0065, 8, 8);
    for (let i = 0; i < 6; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: i >= 4 ? 0xef4444 : 0xf59e0b,
        emissive: i >= 4 ? 0xef4444 : 0xf59e0b,
        emissiveIntensity: 0,
      });
      shiftLedMats.push(mat);
      const led = new THREE.Mesh(shiftLedGeo, mat);
      led.position.set(-0.075 + i * 0.03, 0.194, -0.075);
      povCockpitGroup.add(led);
    }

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

    // 7. GPU InstancedMesh: Rear Tire Slip Smoke Particles (Chase & Exhaust Cams)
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

    // 8. HDR Post-Processing Composer (Bloom + Vignette + Speed Chromatic Aberration)
    const composer = new EffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
    });
    const renderPass = new RenderPass(scene, camera);
    const bloomEffect = new BloomEffect({
      intensity: 0.72,
      luminanceThreshold: 0.7,
      luminanceSmoothing: 0.24,
      mipmapBlur: true,
    });
    const vignetteEffect = new VignetteEffect({
      eskil: false,
      offset: 0.2,
      darkness: 0.44,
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
    });
    resizeObserver.observe(container);

    // Spring-damped Chase Camera tracking state
    const chasePos = new THREE.Vector3(0, 1.35, 2.35);
    const dummy = new THREE.Object3D();

    let rafId = 0;
    let lastDashUpdateMs = 0;
    let lastFrameMs = performance.now();
    let lastExhaustId = '';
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

      // Apply Graphics Quality toggle dynamically
      if (lastQuality !== curQuality) {
        lastQuality = curQuality;
        const targetDpr = curQuality === 'ultra' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
        renderer.setPixelRatio(targetDpr);
        renderer.shadowMap.enabled = curQuality === 'ultra';
        sunLight.castShadow = curQuality === 'ultra';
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

      // Apply Weather Lighting & Fog
      if (lastWeather !== curWeather) {
        lastWeather = curWeather;
        track.setWeather(curWeather);
      }

      if (curWeather === 'night-touge') {
        (scene.background as THREE.Color).setHex(0x03060c);
        fog.color.setHex(0x050912);
        fog.density = 0.0125;
        sunLight.intensity = 0.22;
        sunLight.color.setHex(0x64748b);
        hemiLight.intensity = 0.24;
        headlightSpot.intensity = curHighBeam ? 48 : 26;
        headlightSpot.angle = curHighBeam ? Math.PI / 4.2 : Math.PI / 5.5;
        headlightSpot.distance = curHighBeam ? 155 : 95;
        headlightTarget.position.z = curHighBeam ? -56 : -30;
      } else if (curWeather === 'monsoon-wet') {
        (scene.background as THREE.Color).setHex(0x0b131d);
        fog.color.setHex(0x13202e);
        fog.density = 0.011;
        sunLight.intensity = 1.05;
        sunLight.color.setHex(0x93c5fd);
        hemiLight.intensity = 0.65;
        headlightSpot.intensity = curHighBeam ? 28 : 14;
        headlightSpot.distance = curHighBeam ? 120 : 80;
        headlightTarget.position.z = curHighBeam ? -44 : -26;
      } else {
        // Golden Dusk
        (scene.background as THREE.Color).set(routeProfile.skyTopColor);
        fog.color.set(routeProfile.skyBottomColor);
        fog.density = 0.008;
        sunLight.intensity = 2.35;
        sunLight.color.setHex(0xffcf99);
        hemiLight.intensity = 0.88;
        headlightSpot.intensity = curHighBeam ? 18 : 6;
        headlightSpot.distance = 85;
        headlightTarget.position.z = -34;
      }

      // Bike-specific tank paint color
      tankPaintMat.color.setHex(getBikeTankColorHex(p.id));

      // Update continuous 3D spline track
      track.update(ch.distanceM, rId, manIncline, tSec, curWeather);

      // Update exhaust silhouette & material live
      if (lastExhaustId !== ex.id) {
        lastExhaustId = ex.id;
        if (ex.id === 'yoshimura-carbon') {
          exhaustCanister.material = carbonMat;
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

      // Brake disc thermal glow under heavy [S] braking
      const targetDiscGlow = brakeHeld && Math.abs(curSpeedKph) > 15 ? 2.4 : 0;
      brakeDiscMat.emissiveIntensity +=
        (targetDiscGlow - brakeDiscMat.emissiveIntensity) * Math.min(1, dt * 6);

      // High-RPM exhaust heat glow + volumetric overrun flame + point light flash
      const heatGlow = Math.max(0, Math.min(1, (curRpm - 4000) / 5500));
      exhaustCanisterMat.emissiveIntensity = heatGlow * 0.5;

      const flameAgeMs = now - flame.timestampMs;
      const flameFade =
        flameAgeMs >= 0 && flameAgeMs < 150
          ? Math.max(0, 1 - flameAgeMs / 150) * flame.intensity
          : 0;
      flameOuterMat.opacity = flameFade * 0.9;
      flameCoreMat.opacity = flameFade * 0.95;
      flameOuterMat.color.setHex(flame.isBlueFlame ? 0x38bdf8 : 0xf97316);
      flameOuter.scale.set(1 + flameFade * 0.45, 0.65 + flameFade * 1.15, 1 + flameFade * 0.45);
      flameCore.scale.set(1 + flameFade * 0.25, 0.65 + flameFade * 1.0, 1 + flameFade * 0.25);
      flameLight.color.setHex(flame.isBlueFlame ? 0x38bdf8 : 0xf97316);
      flameLight.intensity = flameFade * 9.5;

      // Update bike rigid-body pose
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
      povCockpitGroup.rotation.y = (-ch.leanAngleDeg * 0.09 * Math.PI) / 180;

      // Live articulated 3D levers, 0–68° throttle twist, and cruise lock ring
      clutchLeverPivot.rotation.y = (1 - curClutchEng) * 0.36;
      brakeLeverPivot.rotation.y = brakeHeld ? -0.34 : 0;
      throttleGripGroup.rotation.x = (-curThrottle * 68 * Math.PI) / 180;
      cruiseLockRing.visible = lockedThrottle > 0.01;

      // 6-LED Top Shift-Light Array (blooms bright crimson at redline!)
      const rpmRatio = curRpm / Math.max(1000, p.redlineRpm);
      const redlineStrobe = rpmRatio >= 0.94 && Math.sin(tSec * 44) > 0;
      for (let i = 0; i < shiftLedMats.length; i++) {
        const threshold = 0.72 + i * 0.045;
        const lit = curRunState === 'RUNNING' && (rpmRatio >= threshold || redlineStrobe);
        shiftLedMats[i].emissiveIntensity = lit ? (i >= 4 || redlineStrobe ? 4.5 : 2.2) : 0;
      }

      // Refresh High-DPI TFT Dash texture at ~30Hz
      if (now - lastDashUpdateMs >= 33) {
        lastDashUpdateMs = now;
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
          shiftStrobe: redlineStrobe || isHighBuzz,
          lockedThrottle,
        });
      }

      // Update Monsoon Wet GPU Instanced Rain Streaks tilting with v_mps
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

      // Update Rear Tire Smoke Slip Particles (Cam 2 Chase & Cam 3 Exhaust Action)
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

      // Dynamic Speed FOV Warp (62° -> 86° at 180+ km/h) + Helmet Buffeting above 130 km/h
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

        // Ride 5 style Helmet Cam: 30% Head Horizon Lock (camera rolls 70% of bike lean)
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
        // Cam 2: Spring-Damped Dynamic 3D Chase Cam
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
        // Cam 3: Low Exhaust & Swingarm Action Cam (GoPro frame-mounted)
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

      // Direct DOM update for dynamic warnings (zero React re-renders)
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

      // Ultra: Selective HDR Bloom + Vignette; Performance: Direct 60fps render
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
      tftDash.dispose();
      textures.dispose();

      // Dispose all geometries & materials cleanly
      cncMetalMat.dispose();
      darkAnodizedMat.dispose();
      carbonMat.dispose();
      tireMat.dispose();
      tankPaintMat.dispose();
      brakeDiscMat.dispose();
      exhaustCanisterMat.dispose();
      tailLightMat.dispose();
      headlightMat.dispose();
      flameOuterMat.dispose();
      flameCoreMat.dispose();
      gripIndexMat.dispose();
      cruiseLockRingMat.dispose();
      fluidCupMat.dispose();
      tftScreenMat.dispose();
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
      shiftLedGeo.dispose();
      rainGeo.dispose();
      smokeGeo.dispose();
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
