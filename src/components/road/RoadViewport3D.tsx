import React, { useEffect, useRef, useState } from 'react';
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
import { getSharedRevLimiterState } from '../../physics/drivetrain';
import type { EngineRunState } from '../../physics/drivetrain';
import {
  createTrafficPoolController,
  getDefaultTrafficModeForRoute,
  MAX_TRAFFIC_VEHICLES,
} from '../../physics/traffic';
import type {
  TrafficArchetype,
  TrafficLiveryVariant,
  TrafficMode,
} from '../../physics/traffic';
import { createProceduralTextureLibrary } from '../../graphics/proceduralTextures';
import { createBikeConsoleRenderer } from '../../graphics/bikeConsoleRenderer';
import { buildStylizedBikeMesh } from '../../graphics/bikeModelBuilder';
import type { BuiltBikeRig } from '../../graphics/bikeModelBuilder';
import { createDynamicTrackSystem } from '../../graphics/trackBuilder';
import type { WeatherPreset } from '../../graphics/trackBuilder';
import type { ExhaustFlameState } from '../EngineCadCanvas';
import './roadViewport.css';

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
const APEX_CURB_BLOCKS = 120;
const TIRE_SCRUB_COUNT = 56;
const CURB_SHAKE_HZ = 24;
const PERFECT_SHIFT_FOV_PUNCH_DEG = 2.5;
const PERFECT_SHIFT_FOV_PUNCH_SEC = 0.35;
const HORN_PASS_FLASH_SEC = 0.32;

const TRAFFIC_MODE_OPTIONS: readonly { id: TrafficMode; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: 'cruising', label: 'Cruising' },
  { id: 'rush', label: 'NH-66 Rush' },
];

interface RoadEffectsAudio {
  updateCurbThrum: (active: boolean, speedKph: number) => void;
  triggerNearMissWhoosh: (side: -1 | 1, relSpeedKph: number) => void;
  triggerMotorcycleHorn: () => void;
  dispose: () => void;
}

function createRoadEffectsAudio(): RoadEffectsAudio {
  let ctx: AudioContext | null = null;
  let noiseBuffer: AudioBuffer | null = null;
  let curbMasterGain: GainNode | null = null;
  let curbCarrierOsc: OscillatorNode | null = null;
  let curbLfoOsc: OscillatorNode | null = null;
  let started = false;
  let lastHornTimeSec = -1;

  const ensureStarted = (): boolean => {
    if (started && ctx) {
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
      return true;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      return false;
    }
    try {
      const audioCtx = new AudioCtx();

      // Pre-build reusable white-noise buffer for zero-KB Doppler air-whoosh transients
      const bufLen = Math.floor(audioCtx.sampleRate * 0.6);
      const buf = audioCtx.createBuffer(1, bufLen, audioCtx.sampleRate);
      const chData = buf.getChannelData(0);
      for (let i = 0; i < bufLen; i++) {
        chData[i] = Math.random() * 2 - 1;
      }

      // 24 Hz Curb tire-thrum rig
      const osc = audioCtx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = 54;

      const filter = audioCtx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 155;

      const ampGain = audioCtx.createGain();
      ampGain.gain.value = 0.0001;

      const lfo = audioCtx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = CURB_SHAKE_HZ;

      const lfoDepth = audioCtx.createGain();
      lfoDepth.gain.value = 0.025;

      const master = audioCtx.createGain();
      master.gain.value = 0.0001;

      lfo.connect(lfoDepth);
      lfoDepth.connect(ampGain.gain);

      osc.connect(filter);
      filter.connect(ampGain);
      ampGain.connect(master);
      master.connect(audioCtx.destination);

      osc.start();
      lfo.start();

      ctx = audioCtx;
      noiseBuffer = buf;
      curbMasterGain = master;
      curbCarrierOsc = osc;
      curbLfoOsc = lfo;
      started = true;
      return true;
    } catch {
      return false;
    }
  };

  return {
    updateCurbThrum: (active: boolean, speedKph: number) => {
      if (!active || speedKph < 8) {
        if (ctx && curbMasterGain) {
          curbMasterGain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.025);
        }
        return;
      }
      if (!ensureStarted() || !ctx || !curbMasterGain || !curbCarrierOsc || !curbLfoOsc) {
        return;
      }
      const now = ctx.currentTime;
      const speedRatio = Math.max(0.2, Math.min(1, speedKph / 130));
      curbCarrierOsc.frequency.setTargetAtTime(44 + speedRatio * 28, now, 0.03);
      curbLfoOsc.frequency.setTargetAtTime(CURB_SHAKE_HZ, now, 0.02);
      curbMasterGain.gain.setTargetAtTime(0.045 + speedRatio * 0.04, now, 0.02);
    },
    triggerNearMissWhoosh: (side: -1 | 1, relSpeedKph: number) => {
      if (!ensureStarted() || !ctx || !noiseBuffer) {
        return;
      }
      const now = ctx.currentTime;
      const intensity = Math.max(0.45, Math.min(1.0, relSpeedKph / 120));

      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer;

      // Doppler bandpass frequency sweep: high -> low as vehicle whips past
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.65;
      bp.frequency.setValueAtTime(1450 + intensity * 650, now);
      bp.frequency.exponentialRampToValueAtTime(240, now + 0.24);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.22 * intensity, now + 0.045);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.28);

      src.connect(bp);
      bp.connect(gain);

      if (typeof ctx.createStereoPanner === 'function') {
        const panner = ctx.createStereoPanner();
        panner.pan.setValueAtTime(side * 0.82, now);
        panner.pan.linearRampToValueAtTime(side * 0.25, now + 0.24);
        gain.connect(panner);
        panner.connect(ctx.destination);
      } else {
        gain.connect(ctx.destination);
      }

      src.start(now, 0, 0.3);
    },
    triggerMotorcycleHorn: () => {
      if (!ensureStarted() || !ctx) {
        return;
      }
      const now = ctx.currentTime;
      if (now - lastHornTimeSec < 0.22) {
        return;
      }
      lastHornTimeSec = now;

      // Dual-tone Indian motorcycle disc horn (410 Hz + 510 Hz)
      const freqs: readonly [number, number] = [410, 510];
      const hornFilter = ctx.createBiquadFilter();
      hornFilter.type = 'bandpass';
      hornFilter.frequency.value = 1150;
      hornFilter.Q.value = 0.9;

      const hornGain = ctx.createGain();
      hornGain.gain.setValueAtTime(0.0005, now);
      hornGain.gain.linearRampToValueAtTime(0.11, now + 0.012);
      hornGain.gain.setValueAtTime(0.11, now + 0.16);
      hornGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.24);

      hornFilter.connect(hornGain);
      hornGain.connect(ctx.destination);

      for (const hz of freqs) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(hz, now);
        osc.connect(hornFilter);
        osc.start(now);
        osc.stop(now + 0.25);
      }
    },
    dispose: () => {
      try {
        curbCarrierOsc?.stop();
        curbLfoOsc?.stop();
        void ctx?.close();
      } catch {
        // Ignore already-stopped nodes
      }
      ctx = null;
      noiseBuffer = null;
      curbMasterGain = null;
      curbCarrierOsc = null;
      curbLfoOsc = null;
      started = false;
    },
  };
}

interface TrafficMeshSlot {
  root: THREE.Group;
  archetype: TrafficArchetype;
  livery: TrafficLiveryVariant;
  tailLightMat: THREE.MeshStandardMaterial;
  headlightMat: THREE.MeshStandardMaterial;
  leftBlinkerMat: THREE.MeshStandardMaterial;
  rightBlinkerMat: THREE.MeshStandardMaterial;
  vortexLeft: THREE.Mesh | null;
  vortexRight: THREE.Mesh | null;
  vortexMat: THREE.MeshBasicMaterial | null;
  dispose: () => void;
}

function buildTrafficVehicleMesh(
  archetype: TrafficArchetype,
  livery: TrafficLiveryVariant,
  toonGrad: THREE.DataTexture,
  inkOutlineMat: THREE.MeshBasicMaterial,
): TrafficMeshSlot {
  const root = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];

  const trackG = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const trackM = <T extends THREE.Material>(m: T): T => {
    mats.push(m);
    return m;
  };

  const makeToon = (hex: number): THREE.MeshToonMaterial =>
    trackM(new THREE.MeshToonMaterial({ color: hex, gradientMap: toonGrad }));

  const addBox = (
    w: number,
    h: number,
    l: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    outlineScale = 1.04,
  ): THREE.Mesh => {
    const geo = trackG(new THREE.BoxGeometry(w, h, l));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    const hull = new THREE.Mesh(geo, inkOutlineMat);
    hull.scale.setScalar(outlineScale);
    mesh.add(hull);
    root.add(mesh);
    return mesh;
  };

  const glassMat = makeToon(0x0f172a);
  const wheelMat = makeToon(0x11151d);
  const bumperMat = makeToon(0x1e293b);

  const tailLightMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xef4444,
      emissiveIntensity: 1.8,
      roughness: 0.2,
    }),
  );
  const headlightMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      emissive: 0xe2e8f0,
      emissiveIntensity: 1.4,
      roughness: 0.15,
    }),
  );
  const leftBlinkerMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.15,
      roughness: 0.25,
    }),
  );
  const rightBlinkerMat = trackM(
    new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.15,
      roughness: 0.25,
    }),
  );

  let widthM = 1.75;
  let lengthM = 3.9;
  let lightY = 0.68;
  let vortexLeft: THREE.Mesh | null = null;
  let vortexRight: THREE.Mesh | null = null;
  let vortexMat: THREE.MeshBasicMaterial | null = null;

  if (archetype === 'hatchback') {
    widthM = 1.75;
    lengthM = 3.9;
    lightY = 0.66;
    const bodyMat = makeToon(livery === 0 ? 0xe2e8f0 : 0x38bdf8);
    addBox(1.72, 0.62, 3.85, 0, 0.56, 0, bodyMat, 1.035);
    addBox(1.48, 0.52, 2.05, 0, 1.1, 0.22, bodyMat, 1.04);
    addBox(1.5, 0.36, 1.75, 0, 1.12, 0.18, glassMat, 1.01);
  } else if (archetype === 'suv') {
    widthM = 1.95;
    lengthM = 4.6;
    lightY = 0.84;
    const bodyMat = makeToon(livery === 0 ? 0x334155 : 0xd97706);
    addBox(1.92, 0.78, 4.55, 0, 0.68, 0, bodyMat, 1.035);
    addBox(1.74, 0.62, 2.8, 0, 1.34, 0.28, bodyMat, 1.035);
    addBox(1.76, 0.42, 2.5, 0, 1.36, 0.25, glassMat, 1.01);
  } else if (archetype === 'bus') {
    // Iconic Kerala Express (Red/Cream) or Malabar Coach (Green/White)
    widthM = 2.45;
    lengthM = 10.2;
    lightY = 0.92;
    const lowerMat = makeToon(livery === 0 ? 0xdc2626 : 0x15803d);
    const upperMat = makeToon(livery === 0 ? 0xfef3c7 : 0xf8fafc);
    const destBoardMat = trackM(
      new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        emissive: 0xf59e0b,
        emissiveIntensity: 2.6,
        roughness: 0.2,
      }),
    );
    addBox(2.42, 1.32, 10.1, 0, 0.96, 0, lowerMat, 1.022);
    addBox(2.4, 1.36, 10.0, 0, 2.28, 0, upperMat, 1.022);
    // Tinted panoramic side & rear windows
    addBox(2.44, 0.72, 8.9, 0, 2.22, 0.15, glassMat, 1.005);
    // Glowing amber destination header board (front & rear)
    const destGeo = trackG(new THREE.BoxGeometry(1.55, 0.26, 0.08));
    const destFront = new THREE.Mesh(destGeo, destBoardMat);
    destFront.position.set(0, 2.86, -5.06);
    const destRear = new THREE.Mesh(destGeo, destBoardMat);
    destRear.position.set(0, 2.86, 5.06);
    root.add(destFront, destRear);
  } else {
    // Heavy Goods Lorry
    widthM = 2.4;
    lengthM = 8.5;
    lightY = 0.85;
    const cabMat = makeToon(livery === 0 ? 0xf59e0b : 0xb91c1c);
    const cargoMat = makeToon(livery === 0 ? 0x475569 : 0x3f6212);
    // Forward cab
    addBox(2.3, 1.85, 2.15, 0, 1.35, -3.12, cabMat, 1.03);
    addBox(2.32, 0.65, 1.6, 0, 1.78, -3.32, glassMat, 1.01);
    // Rear cargo box / tarpaulin load
    addBox(2.38, 2.2, 6.05, 0, 1.75, 1.15, cargoMat, 1.025);
    addBox(2.26, 0.24, 6.1, 0, 0.56, 1.15, bumperMat, 1.03);
  }

  // Wheels (4 for cars/SUVs, 6 for bus/lorry)
  const wheelGeo = trackG(new THREE.CylinderGeometry(0.36, 0.36, 0.24, 12));
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelZs =
    archetype === 'bus' || archetype === 'lorry'
      ? [-lengthM * 0.34, lengthM * 0.2, lengthM * 0.36]
      : [-lengthM * 0.3, lengthM * 0.3];
  for (const wz of wheelZs) {
    for (const side of [-1, 1] as const) {
      const wMesh = new THREE.Mesh(wheelGeo, wheelMat);
      wMesh.position.set(side * (widthM * 0.46), 0.36, wz);
      root.add(wMesh);
    }
  }

  // Rear Tail Lamps, Front Headlights & Blinking Amber LED Indicators
  const tailGeo = trackG(new THREE.BoxGeometry(archetype === 'bus' ? 0.52 : 0.34, 0.14, 0.08));
  const headGeo = trackG(new THREE.BoxGeometry(0.38, 0.16, 0.08));
  const blinkGeo = trackG(new THREE.BoxGeometry(0.16, 0.14, 0.09));

  const halfL = lengthM * 0.5;
  const lampX = widthM * 0.36;
  for (const side of [-1, 1] as const) {
    const tail = new THREE.Mesh(tailGeo, tailLightMat);
    tail.position.set(side * lampX, lightY, halfL + 0.02);
    const head = new THREE.Mesh(headGeo, headlightMat);
    head.position.set(side * lampX, lightY, -halfL - 0.02);

    const bMat = side === -1 ? leftBlinkerMat : rightBlinkerMat;
    const blinkRear = new THREE.Mesh(blinkGeo, bMat);
    blinkRear.position.set(side * (widthM * 0.46), lightY, halfL + 0.03);
    const blinkFront = new THREE.Mesh(blinkGeo, bMat);
    blinkFront.position.set(side * (widthM * 0.46), lightY, -halfL - 0.03);
    root.add(tail, head, blinkRear, blinkFront);
  }

  // Subtle white aerodynamic slipstream vortex ribbons streaming off rear corners of buses/trucks/SUVs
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

  return {
    root,
    archetype,
    livery,
    tailLightMat,
    headlightMat,
    leftBlinkerMat,
    rightBlinkerMat,
    vortexLeft,
    vortexRight,
    vortexMat,
    dispose: () => {
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
    },
  };
}

function getBikeTankColorHex(presetId: string): number {
  switch (presetId) {
    case 'cb350-single':
      return 0x14532d;
    case 'ronin-225-single':
      return 0x334155;
    case 'duke-390-single':
      return 0xff6600;
    case 'interceptor-650-twin':
      return 0xf8fafc;
    case 'z900-inline4':
      return 0x1e293b;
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
  const perfectShiftToastRef = useRef<HTMLDivElement | null>(null);
  const apexCarveToastRef = useRef<HTMLDivElement | null>(null);
  const slipstreamPillRef = useRef<HTMLDivElement | null>(null);
  const flowStreakPillRef = useRef<HTMLDivElement | null>(null);
  const nearMissToastRef = useRef<HTMLDivElement | null>(null);

  const [trafficMode, setTrafficMode] = useState<TrafficMode>(() =>
    getDefaultTrafficModeForRoute(routeId),
  );
  const trafficModeRef = useRef<TrafficMode>(getDefaultTrafficModeForRoute(routeId));
  const hornFlashTimerRef = useRef<number>(0);
  const hornAudioTriggerRef = useRef<(() => void) | null>(null);

  // Sync default traffic density when route changes (Off on Dyno Strip, Cruising on Highways)
  useEffect(() => {
    const nextDefault = getDefaultTrafficModeForRoute(routeId);
    setTrafficMode(nextDefault);
    trafficModeRef.current = nextDefault;
  }, [routeId]);

  useEffect(() => {
    trafficModeRef.current = trafficMode;
  }, [trafficMode]);

  // Momentary [H] Horn / Pass-Flash trigger (flashes high-beam + dual-tone horn + yields fast-lane cars)
  const triggerHornPass = (): void => {
    hornFlashTimerRef.current = HORN_PASS_FLASH_SEC;
    hornAudioTriggerRef.current?.();
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'KeyH' || e.repeat) return;
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      triggerHornPass();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Orbit Camera 4 interactive drag state
  const orbitRef = useRef({
    azimuth: 0.72,
    elevation: 0.34,
    dragging: false,
    lastX: 0,
    lastY: 0,
  });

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
    const height = container.clientHeight || 430;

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

    const camera = new THREE.PerspectiveCamera(60, width / height, 0.06, 420);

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

    // 3. Procedural Textures, Toon Gradient, Console Renderer & 3D Track
    const textures = createProceduralTextureLibrary(renderer);
    const toonGrad = create4StepToonGradient();
    const consoleRenderer = createBikeConsoleRenderer();
    const track = createDynamicTrackSystem(textures);
    scene.add(track.group);

    // 4. Shared Cel-Shaded Materials for POV Cockpit, Bike & Traffic Vehicles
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

    const goldForkCapMat = new THREE.MeshToonMaterial({
      color: 0xd4af37,
      gradientMap: toonGrad,
    });

    const ktmVisorMat = new THREE.MeshToonMaterial({
      color: 0xff6600,
      gradientMap: toonGrad,
    });

    const sugomiCoverMat = new THREE.MeshToonMaterial({
      color: 0x65d126,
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

    // Modular Per-Bike 3D Chassis Container
    const exteriorHost = new THREE.Group();
    bikePitchGroup.add(exteriorHost);
    let activeBikeRig: BuiltBikeRig | null = null;

    const rebuildExteriorBike = (engineId: string, exhaustId: string): void => {
      if (activeBikeRig) {
        exteriorHost.remove(activeBikeRig.root);
        activeBikeRig.dispose();
        activeBikeRig = null;
      }
      activeBikeRig = buildStylizedBikeMesh(engineId, exhaustId, {
        toonGrad,
        inkOutlineMat,
        textures,
      });
      exteriorHost.add(activeBikeRig.root);
    };

    rebuildExteriorBike(configRef.current.preset.id, configRef.current.exhaust.id);

    // =========================================================================
    // FIRST-PERSON 3D HANDLEBAR & PER-BIKE PERIPHERAL CUES (Camera 1 POV)
    // =========================================================================
    const povCockpitGroup = new THREE.Group();
    povCockpitGroup.position.set(0, 1.0, -1.04);
    bikePitchGroup.add(povCockpitGroup);

    const povTankCrown = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.24, 0.42, 18, 1, false, 0, Math.PI),
      tankPaintToonMat,
    );
    povTankCrown.rotation.z = Math.PI / 2;
    povTankCrown.rotation.y = Math.PI / 2;
    povTankCrown.position.set(0, -0.18, 0.22);
    addInkOutline(povTankCrown, inkOutlineMat, 1.04);
    povCockpitGroup.add(povTankCrown);

    const ktmShroudCueGroup = new THREE.Group();
    const ktmShroudTipGeo = new THREE.BoxGeometry(0.055, 0.12, 0.34);
    for (const side of [-1, 1] as const) {
      const tip = new THREE.Mesh(ktmShroudTipGeo, ktmVisorMat);
      tip.position.set(side * 0.26, -0.1, -0.04);
      tip.rotation.y = side * 0.16;
      addInkOutline(tip, inkOutlineMat, 1.08);
      ktmShroudCueGroup.add(tip);
    }
    povCockpitGroup.add(ktmShroudCueGroup);

    const tripleClamp = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.038, 0.11), cncMetalToonMat);
    addInkOutline(tripleClamp, inkOutlineMat, 1.06);
    povCockpitGroup.add(tripleClamp);

    const forkCapGeo = new THREE.CylinderGeometry(0.029, 0.029, 0.03, 16);
    const leftForkCap = new THREE.Mesh(forkCapGeo, tankPaintToonMat);
    leftForkCap.position.set(-0.125, 0.024, 0);
    addInkOutline(leftForkCap, inkOutlineMat, 1.1);
    const rightForkCap = new THREE.Mesh(forkCapGeo, tankPaintToonMat);
    rightForkCap.position.set(0.125, 0.024, 0);
    addInkOutline(rightForkCap, inkOutlineMat, 1.1);
    povCockpitGroup.add(leftForkCap, rightForkCap);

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

    const reCrossBraceGroup = new THREE.Group();
    const braceBar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.008, 0.008, 0.36, 10),
      chromeToonMat,
    );
    braceBar.rotation.z = Math.PI / 2;
    braceBar.position.set(0, 0.064, 0.025);
    const bracePad = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022, 0.022, 0.18, 12),
      tireToonMat,
    );
    bracePad.rotation.z = Math.PI / 2;
    bracePad.position.set(0, 0.064, 0.025);
    addInkOutline(bracePad, inkOutlineMat, 1.09);
    reCrossBraceGroup.add(braceBar, bracePad);
    povCockpitGroup.add(reCrossBraceGroup);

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

    const stalkMirrorsGroup = new THREE.Group();
    const stalkGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.13, 8);
    const mirrorGeo = new THREE.CylinderGeometry(0.052, 0.052, 0.014, 18);
    mirrorGeo.rotateX(Math.PI / 2);
    for (const side of [-1, 1] as const) {
      const stalk = new THREE.Mesh(stalkGeo, chromeToonMat);
      stalk.position.set(side * 0.25, 0.09, 0.02);
      stalk.rotation.z = -side * 0.28;
      const head = new THREE.Mesh(mirrorGeo, chromeToonMat);
      head.position.set(side * 0.29, 0.155, 0.02);
      addInkOutline(head, inkOutlineMat, 1.09);
      stalkMirrorsGroup.add(stalk, head);
    }
    povCockpitGroup.add(stalkMirrorsGroup);

    const barEndMirrorsGroup = new THREE.Group();
    for (const side of [-1, 1] as const) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.08, 0.015), darkAnodizedToonMat);
      arm.position.set(side * 0.415, 0.055, 0.055);
      const head = new THREE.Mesh(mirrorGeo, carbonToonMat);
      head.position.set(side * 0.445, 0.105, 0.05);
      addInkOutline(head, inkOutlineMat, 1.09);
      barEndMirrorsGroup.add(arm, head);
    }
    povCockpitGroup.add(barEndMirrorsGroup);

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

    const cb350Housing = new THREE.Group();
    cb350Housing.position.set(0, 0.132, -0.062);
    cb350Housing.rotation.x = -0.34;
    const cb350Cup = new THREE.Mesh(roundCupGeo, chromeToonMat);
    addInkOutline(cb350Cup, inkOutlineMat, 1.08);
    const cb350Face = new THREE.Mesh(roundFaceGeo, roundPrimaryScreenMat);
    cb350Face.position.z = 0.025;
    cb350Housing.add(cb350Cup, cb350Face);
    povCockpitGroup.add(cb350Housing);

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

    const reTwinHousing = new THREE.Group();
    reTwinHousing.position.set(0, 0.138, -0.062);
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

    const z900Housing = new THREE.Group();
    z900Housing.position.set(0, 0.128, -0.058);
    z900Housing.rotation.x = -0.34;
    const z900Bezel = new THREE.Mesh(new THREE.BoxGeometry(0.235, 0.126, 0.022), carbonToonMat);
    addInkOutline(z900Bezel, inkOutlineMat, 1.06);
    const sugomiCowl = new THREE.Mesh(new THREE.ConeGeometry(0.145, 0.085, 4), sugomiCoverMat);
    sugomiCowl.rotation.y = Math.PI / 4;
    sugomiCowl.position.set(0, 0.09, -0.012);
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

    // 6. Highway Traffic Pool & Cel-Shaded 3D Vehicle Mesh Pool (14 slots)
    const trafficController = createTrafficPoolController();
    const trafficGroup = new THREE.Group();
    scene.add(trafficGroup);
    const trafficMeshes: (TrafficMeshSlot | null)[] = new Array(MAX_TRAFFIC_VEHICLES).fill(null);

    const ensureTrafficSlotMesh = (
      slotIdx: number,
      archetype: TrafficArchetype,
      livery: TrafficLiveryVariant,
    ): TrafficMeshSlot => {
      const existing = trafficMeshes[slotIdx];
      if (existing && existing.archetype === archetype && existing.livery === livery) {
        return existing;
      }
      if (existing) {
        trafficGroup.remove(existing.root);
        existing.dispose();
      }
      const built = buildTrafficVehicleMesh(archetype, livery, toonGrad, inkOutlineMat);
      built.root.visible = false;
      trafficGroup.add(built.root);
      trafficMeshes[slotIdx] = built;
      return built;
    };

    // 7. GPU InstancedMesh: Alternating Red-and-White 3D Painted Rumble Curbs (±3.8m..±4.5m)
    const apexCurbGeo = new THREE.BoxGeometry(0.68, 0.065, 2.55);
    const apexCurbRedMat = new THREE.MeshToonMaterial({
      color: 0xdc2626,
      gradientMap: toonGrad,
    });
    const apexCurbWhiteMat = new THREE.MeshToonMaterial({
      color: 0xf8fafc,
      gradientMap: toonGrad,
    });
    const apexCurbRedInst = new THREE.InstancedMesh(apexCurbGeo, apexCurbRedMat, APEX_CURB_BLOCKS);
    const apexCurbWhiteInst = new THREE.InstancedMesh(
      apexCurbGeo,
      apexCurbWhiteMat,
      APEX_CURB_BLOCKS,
    );
    apexCurbRedInst.frustumCulled = false;
    apexCurbWhiteInst.frustumCulled = false;
    scene.add(apexCurbRedInst, apexCurbWhiteInst);

    // 8. GPU InstancedMesh: Twin Tire-Scrub Ribbons (Cam 2 / Cam 3 at deep lean > 34°)
    const scrubGeo = new THREE.PlaneGeometry(0.16, 1.05);
    scrubGeo.rotateX(-Math.PI / 2);
    const scrubMat = new THREE.MeshBasicMaterial({
      color: 0x07090d,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    const scrubInst = new THREE.InstancedMesh(scrubGeo, scrubMat, TIRE_SCRUB_COUNT);
    scrubInst.frustumCulled = false;
    scene.add(scrubInst);

    const scrubLife = new Float32Array(TIRE_SCRUB_COUNT);
    const scrubPos = new Float32Array(TIRE_SCRUB_COUNT * 3);
    let scrubCursor = 0;
    let scrubSpawnAccum = 0;

    // 9. GPU InstancedMesh: Monsoon Wet Rain Streaks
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

    // 10. GPU InstancedMesh: Rear Tire Slip Smoke Particles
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

    // 11. Web Audio Curb Thrum + Doppler Near-Miss Whoosh + Dual-Tone Motorcycle Horn
    const roadAudio = createRoadEffectsAudio();
    hornAudioTriggerRef.current = () => {
      roadAudio.triggerMotorcycleHorn();
    };

    // 12. HDR Post-Processing Composer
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

    // Pointer Drag handlers for Cam 4 (360° Free-Orbit)
    const domEl = renderer.domElement;
    const onPointerDown = (e: PointerEvent) => {
      if (configRef.current.cameraMode !== 'orbit') return;
      orbitRef.current.dragging = true;
      orbitRef.current.lastX = e.clientX;
      orbitRef.current.lastY = e.clientY;
      domEl.setPointerCapture(e.pointerId);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!orbitRef.current.dragging || configRef.current.cameraMode !== 'orbit') return;
      const dx = e.clientX - orbitRef.current.lastX;
      const dy = e.clientY - orbitRef.current.lastY;
      orbitRef.current.lastX = e.clientX;
      orbitRef.current.lastY = e.clientY;
      orbitRef.current.azimuth -= dx * 0.0085;
      orbitRef.current.elevation = Math.max(
        0.08,
        Math.min(0.95, orbitRef.current.elevation + dy * 0.006),
      );
    };
    const onPointerUp = (e: PointerEvent) => {
      if (orbitRef.current.dragging) {
        orbitRef.current.dragging = false;
        try {
          domEl.releasePointerCapture(e.pointerId);
        } catch {
          // Ignore if already released
        }
      }
    };
    domEl.addEventListener('pointerdown', onPointerDown);
    domEl.addEventListener('pointermove', onPointerMove);
    domEl.addEventListener('pointerup', onPointerUp);
    domEl.addEventListener('pointercancel', onPointerUp);

    const resizeObserver = new ResizeObserver(() => {
      const w = container.clientWidth || 920;
      const h = container.clientHeight || 430;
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

    // Scratch spline arrays to project traffic vehicles cleanly onto curving 3D road
    const SPLINE_SAMPLES = 78;
    const SPLINE_STEP_M = 3.2;
    const SPLINE_BEHIND = 9;
    const spX = new Float32Array(SPLINE_SAMPLES);
    const spY = new Float32Array(SPLINE_SAMPLES);
    const spZ = new Float32Array(SPLINE_SAMPLES);
    const spYaw = new Float32Array(SPLINE_SAMPLES);

    const sampleSplineAtRelDist = (
      relDistM: number,
      lateralM: number,
      outPos: THREE.Vector3,
    ): number => {
      const fIdx = SPLINE_BEHIND + relDistM / SPLINE_STEP_M;
      const clamped = Math.max(0, Math.min(SPLINE_SAMPLES - 1.001, fIdx));
      const i0 = Math.floor(clamped);
      const frac = clamped - i0;
      const cx = spX[i0] + (spX[i0 + 1] - spX[i0]) * frac;
      const cy = spY[i0] + (spY[i0 + 1] - spY[i0]) * frac;
      const cz = spZ[i0] + (spZ[i0 + 1] - spZ[i0]) * frac;
      const yaw = spYaw[i0] + (spYaw[i0 + 1] - spYaw[i0]) * frac;
      const rightX = Math.cos(yaw);
      const rightZ = Math.sin(yaw);
      outPos.set(cx + rightX * lateralM, cy, cz + rightZ * lateralM);
      return yaw;
    };

    const chasePos = new THREE.Vector3(0, 1.35, 2.35);
    const vehPosScratch = new THREE.Vector3();
    const dummy = new THREE.Object3D();

    let rafId = 0;
    let lastDashUpdateMs = 0;
    let lastFrameMs = performance.now();
    let lastExhaustId = configRef.current.exhaust.id;
    let lastPresetId = '';
    let lastFlameTs = -1;
    let flameAlternateIdx = 0;
    let lastWeather: WeatherPreset | null = null;
    let lastQuality: GraphicsQuality | null = null;
    let lastSeenPerfectShiftSeq = getSharedRevLimiterState().perfectShiftSeq;
    let perfectShiftFovTimerSec = 0;
    let nearMissToastTimerSec = 0;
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

      domEl.style.cursor =
        cam === 'orbit' ? (orbitRef.current.dragging ? 'grabbing' : 'grab') : 'default';

      if (lastQuality !== curQuality) {
        lastQuality = curQuality;
        const targetDpr = curQuality === 'ultra' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
        renderer.setPixelRatio(targetDpr);
        renderer.shadowMap.enabled = curQuality === 'ultra';
        sunLight.castShadow = curQuality === 'ultra';
      }

      if (lastPresetId !== p.id || lastExhaustId !== ex.id) {
        const bikeChanged = lastPresetId !== p.id;
        lastPresetId = p.id;
        lastExhaustId = ex.id;
        rebuildExteriorBike(p.id, ex.id);

        if (bikeChanged) {
          tankPaintToonMat.color.setHex(getBikeTankColorHex(p.id));
          cb350Housing.visible = p.id === 'cb350-single';
          roninHousing.visible = p.id === 'ronin-225-single';
          ktmHousing.visible = p.id === 'duke-390-single';
          reTwinHousing.visible = p.id === 'interceptor-650-twin';
          z900Housing.visible = p.id === 'z900-inline4';

          ktmShroudCueGroup.visible = p.id === 'duke-390-single';
          reCrossBraceGroup.visible = p.id === 'interceptor-650-twin';
          barEndMirrorsGroup.visible = p.id === 'z900-inline4';
          stalkMirrorsGroup.visible = p.id !== 'z900-inline4';

          const capMat = p.id === 'ronin-225-single' ? goldForkCapMat : tankPaintToonMat;
          leftForkCap.material = capMat;
          rightForkCap.material = capMat;

          const barMat =
            p.id === 'cb350-single' || p.id === 'interceptor-650-twin'
              ? chromeToonMat
              : darkAnodizedToonMat;
          handlebarCenter.material = barMat;
          leftBar.material = barMat;
          rightBar.material = barMat;
        }
      }

      const curRpm = liveRefs.rpmRef.current;
      const curThrottle = liveRefs.throttleRef.current;
      const curClutchEng = liveRefs.clutchEngagementRef.current;
      const ch = liveRefs.chassisRef.current;
      let lateralOffsetM = Number.isFinite(ch.lateralOffsetM) ? ch.lateralOffsetM : ch.laneOffsetM;

      // Apply off-road gravel / rumble-curb rolling drag naturally to live forward speed
      if (ch.surfaceDragDecelMps2 > 0 && liveRefs.speedMpsRef.current > 0.5) {
        liveRefs.speedMpsRef.current = Math.max(
          0,
          liveRefs.speedMpsRef.current - ch.surfaceDragDecelMps2 * dt,
        );
      }

      // Momentary [H] Horn / Pass-Flash timer
      hornFlashTimerRef.current = Math.max(0, hornFlashTimerRef.current - dt);
      const hornFlashActive = hornFlashTimerRef.current > 0;

      // Step Highway Traffic, Slipstream Draft, Near-Miss Streak & Scrape Recovery
      const trafficOut = trafficController.step({
        dt,
        routeId: rId,
        manualInclinePct: manIncline,
        bikeDistanceM: ch.distanceM,
        bikeLateralM: lateralOffsetM,
        bikeSpeedMps: liveRefs.speedMpsRef.current,
        trafficMode: trafficModeRef.current,
        hornFlashActive,
      });

      if (trafficOut.nearMissTriggered) {
        nearMissToastTimerSec = 1.25;
        roadAudio.triggerNearMissWhoosh(trafficOut.nearMissSide, trafficOut.nearMissRelSpeedKph);
      }
      nearMissToastTimerSec = Math.max(0, nearMissToastTimerSec - dt);

      if (trafficOut.scrapeOccurred) {
        if (trafficOut.scrapeTargetSpeedMps !== null) {
          liveRefs.speedMpsRef.current = Math.min(
            liveRefs.speedMpsRef.current,
            trafficOut.scrapeTargetSpeedMps,
          );
        }
        if (trafficOut.evasiveLateralNudgeM !== 0) {
          const nudged = Math.max(-4.3, Math.min(4.3, lateralOffsetM + trafficOut.evasiveLateralNudgeM));
          lateralOffsetM = nudged;
          ch.lateralOffsetM = nudged;
          ch.laneOffsetM = nudged;
        }
      }

      const curSpeedMps = liveRefs.speedMpsRef.current;
      const curSpeedKph = curSpeedMps * 3.6;
      const curRunState = liveRefs.runStateRef.current;
      const flame = liveRefs.exhaustFlameRef.current;
      const brakeHeld = liveRefs.brakeHeldRef.current;
      const lockedThrottle = liveRefs.lockedThrottleRef.current;
      const pistonSpeedMps = liveRefs.pistonSpeedMpsRef.current;
      const luggingPct = liveRefs.luggingIndexPctRef.current;
      const slipperActive = liveRefs.slipperActiveRef.current;
      const gttActive = liveRefs.gttActiveRef.current;
      const stallJolt = liveRefs.stallJoltActiveRef.current;

      const sharedLimiter = getSharedRevLimiterState();
      if (sharedLimiter.perfectShiftSeq !== lastSeenPerfectShiftSeq) {
        lastSeenPerfectShiftSeq = sharedLimiter.perfectShiftSeq;
        perfectShiftFovTimerSec = PERFECT_SHIFT_FOV_PUNCH_SEC;
      }
      perfectShiftFovTimerSec = Math.max(0, perfectShiftFovTimerSec - dt);

      const routeProfile = getRouteProfile(rId);
      const routeSample = getRouteSampleAtDistance(rId, ch.distanceM, manIncline);

      if (lastWeather !== curWeather) {
        lastWeather = curWeather;
        track.setWeather(curWeather);
      }

      const passFlashBoost = hornFlashActive ? 42 : 0;
      if (curWeather === 'night-touge') {
        (scene.background as THREE.Color).setHex(0x03060c);
        fog.color.setHex(0x050912);
        fog.density = 0.0125;
        sunLight.intensity = 0.25;
        sunLight.color.setHex(0x64748b);
        hemiLight.intensity = 0.28;
        headlightSpot.intensity = (curHighBeam ? 48 : 26) + passFlashBoost;
        headlightSpot.angle = curHighBeam || hornFlashActive ? Math.PI / 4.0 : Math.PI / 5.5;
        headlightSpot.distance = curHighBeam || hornFlashActive ? 165 : 95;
        headlightTarget.position.z = curHighBeam || hornFlashActive ? -60 : -30;
      } else if (curWeather === 'monsoon-wet') {
        (scene.background as THREE.Color).setHex(0x0b131d);
        fog.color.setHex(0x13202e);
        fog.density = 0.011;
        sunLight.intensity = 1.15;
        sunLight.color.setHex(0x93c5fd);
        hemiLight.intensity = 0.72;
        headlightSpot.intensity = (curHighBeam ? 28 : 14) + passFlashBoost;
        headlightSpot.distance = curHighBeam || hornFlashActive ? 130 : 80;
        headlightTarget.position.z = curHighBeam || hornFlashActive ? -48 : -26;
      } else {
        (scene.background as THREE.Color).set(routeProfile.skyTopColor);
        fog.color.set(routeProfile.skyBottomColor);
        fog.density = 0.008;
        sunLight.intensity = 2.45;
        sunLight.color.setHex(0xffcf99);
        hemiLight.intensity = 0.95;
        headlightSpot.intensity = (curHighBeam ? 18 : 6) + passFlashBoost;
        headlightSpot.distance = hornFlashActive ? 130 : 85;
        headlightTarget.position.z = hornFlashActive ? -48 : -34;
      }

      track.update(ch.distanceM, rId, manIncline, tSec, curWeather);

      // Integrate local road spline matching trackBuilder.ts for traffic & apex curbs
      spX[SPLINE_BEHIND] = 0;
      spY[SPLINE_BEHIND] = 0;
      spZ[SPLINE_BEHIND] = 0;
      spYaw[SPLINE_BEHIND] = 0;
      {
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let syaw = 0;
        for (let i = SPLINE_BEHIND + 1; i < SPLINE_SAMPLES; i++) {
          const dW = ch.distanceM + (i - SPLINE_BEHIND) * SPLINE_STEP_M;
          const samp = getRouteSampleAtDistance(rId, dW, manIncline);
          const pitchR = Math.atan(samp.gradePct / 100);
          syaw += samp.curvature * 0.0082 * SPLINE_STEP_M;
          const horiz = SPLINE_STEP_M * Math.cos(pitchR);
          sx += Math.sin(syaw) * horiz;
          sy += SPLINE_STEP_M * Math.sin(pitchR);
          sz -= Math.cos(syaw) * horiz;
          spX[i] = sx;
          spY[i] = sy;
          spZ[i] = sz;
          spYaw[i] = syaw;
        }
        sx = 0;
        sy = 0;
        sz = 0;
        syaw = 0;
        for (let i = SPLINE_BEHIND - 1; i >= 0; i--) {
          const dW = Math.max(0, ch.distanceM - (SPLINE_BEHIND - i) * SPLINE_STEP_M);
          const samp = getRouteSampleAtDistance(rId, dW, manIncline);
          const pitchR = Math.atan(samp.gradePct / 100);
          syaw -= samp.curvature * 0.0082 * SPLINE_STEP_M;
          const horiz = SPLINE_STEP_M * Math.cos(pitchR);
          sx -= Math.sin(syaw) * horiz;
          sy -= SPLINE_STEP_M * Math.sin(pitchR);
          sz += Math.cos(syaw) * horiz;
          spX[i] = sx;
          spY[i] = sy;
          spZ[i] = sz;
          spYaw[i] = syaw;
        }
      }

      // Update Cel-Shaded 3D Highway Traffic Pool
      const blinkerOn = Math.sin(tSec * Math.PI * 2 * 2.4) > 0;
      const headlightNightGlow =
        curWeather === 'night-touge' ? 4.4 : curWeather === 'monsoon-wet' ? 2.8 : 2.1;

      for (let i = 0; i < MAX_TRAFFIC_VEHICLES; i++) {
        const v = trafficOut.vehicles[i];
        if (!v.active) {
          const m = trafficMeshes[i];
          if (m) m.root.visible = false;
          continue;
        }
        const slotMesh = ensureTrafficSlotMesh(i, v.archetype, v.livery);
        slotMesh.root.visible = true;

        const relDistM = v.distanceM - ch.distanceM;
        const yawAtVeh = sampleSplineAtRelDist(relDistM, v.lateralM, vehPosScratch);
        slotMesh.root.position.copy(vehPosScratch);
        slotMesh.root.rotation.set(0, -yawAtVeh + (v.oncoming ? Math.PI : 0), 0);

        // HDR Bloom tail/brake lights, oncoming headlights & blinking amber turn indicators
        slotMesh.tailLightMat.emissiveIntensity = v.braking ? 4.8 : 1.9;
        slotMesh.headlightMat.emissiveIntensity = v.oncoming ? headlightNightGlow : 1.1;
        slotMesh.leftBlinkerMat.emissiveIntensity =
          v.turnSignal === -1 && blinkerOn ? 4.4 : 0.12;
        slotMesh.rightBlinkerMat.emissiveIntensity =
          v.turnSignal === 1 && blinkerOn ? 4.4 : 0.12;

        // Subtle aerodynamic slipstream vortex ribbons off rear corners of drafted bus/truck/SUV
        if (slotMesh.vortexLeft && slotMesh.vortexRight && slotMesh.vortexMat) {
          const isDraftTarget =
            trafficOut.inSlipstream && trafficOut.slipstreamVehicleId === v.id;
          slotMesh.vortexLeft.visible = isDraftTarget;
          slotMesh.vortexRight.visible = isDraftTarget;
          if (isDraftTarget) {
            const pulse = 0.72 + 0.28 * Math.sin(tSec * 28);
            slotMesh.vortexMat.opacity = Math.min(0.45, trafficOut.draftFactor * 1.1 * pulse);
          }
        }
      }

      // Update alternating Red-and-White 3D Painted Rumble Curbs along ±4.14m corner apexes/shoulders
      let redCount = 0;
      let whiteCount = 0;
      const curbStepM = 2.6;
      const firstCurbD = Math.floor(Math.max(0, ch.distanceM - 10) / curbStepM) * curbStepM;
      const baseIndex = Math.floor(ch.distanceM / curbStepM);
      for (let s = 0; s < 56; s++) {
        const dWorld = firstCurbD + s * curbStepM;
        const relD = dWorld - ch.distanceM;
        const samp = getRouteSampleAtDistance(rId, dWorld, manIncline);
        const isCorner = Math.abs(samp.curvature) > 0.06;
        const blockIdx = baseIndex + s;
        const isRed = Math.abs(blockIdx) % 2 === 0;
        const sidesToPlace: readonly number[] = isCorner
          ? [-1, 1]
          : Math.abs(blockIdx) % 4 === 0
            ? [-1, 1]
            : [];

        for (const side of sidesToPlace) {
          const yawAtCurb = sampleSplineAtRelDist(relD, side * 4.14, vehPosScratch);
          dummy.position.set(vehPosScratch.x, vehPosScratch.y + 0.035, vehPosScratch.z);
          dummy.rotation.set(0, -yawAtCurb, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          if (isRed && redCount < APEX_CURB_BLOCKS) {
            apexCurbRedInst.setMatrixAt(redCount++, dummy.matrix);
          } else if (!isRed && whiteCount < APEX_CURB_BLOCKS) {
            apexCurbWhiteInst.setMatrixAt(whiteCount++, dummy.matrix);
          }
        }
      }
      apexCurbRedInst.count = redCount;
      apexCurbWhiteInst.count = whiteCount;
      apexCurbRedInst.instanceMatrix.needsUpdate = true;
      apexCurbWhiteInst.instanceMatrix.needsUpdate = true;

      if (flame.timestampMs !== lastFlameTs) {
        lastFlameTs = flame.timestampMs;
        flameAlternateIdx = (flameAlternateIdx + 1) % 2;
      }

      const flameAgeMs = now - flame.timestampMs;
      const flameFade =
        flameAgeMs >= 0 && flameAgeMs < 155
          ? Math.max(0, 1 - flameAgeMs / 155) * flame.intensity
          : 0;

      const forkDropM = (ch.forkCompressionMm / 1000) * 0.65;
      if (activeBikeRig) {
        activeBikeRig.rearWheelGroup.rotation.x = -ch.wheelAngleRad;
        activeBikeRig.frontWheelGroup.rotation.x = -ch.wheelAngleRad;
        activeBikeRig.chassisBody.position.y = -(forkDropM * 0.55 + ch.rearCompression * 0.055);
        activeBikeRig.swingarmPivot.rotation.x = ch.rearCompression * 0.14;

        const targetDiscGlow = brakeHeld && Math.abs(curSpeedKph) > 15 ? 2.4 : 0;
        activeBikeRig.brakeDiscMaterial.emissiveIntensity +=
          (targetDiscGlow - activeBikeRig.brakeDiscMaterial.emissiveIntensity) * Math.min(1, dt * 6);

        activeBikeRig.tailLightMaterial.emissiveIntensity = brakeHeld ? 4.8 : 1.6;
        activeBikeRig.headlightMaterial.emissiveIntensity =
          curHighBeam || hornFlashActive ? 5.2 : 2.2;

        const heatGlow = Math.max(0, Math.min(1, (curRpm - 4000) / 5500));
        for (const cMat of activeBikeRig.exhaustCanisterMaterials) {
          cMat.emissiveIntensity = heatGlow * 0.45;
        }

        activeBikeRig.flames.forEach((f, idx) => {
          const activeOnThisPipe = !activeBikeRig?.isTwinExhaust || idx === flameAlternateIdx;
          const localFade = activeOnThisPipe ? flameFade : flameFade * 0.25;
          f.outerMat.opacity = localFade * 0.92;
          f.coreMat.opacity = localFade * 0.96;
          f.outerMat.color.setHex(flame.isBlueFlame ? 0x38bdf8 : 0xf97316);
          f.outer.scale.set(1 + localFade * 0.45, 0.65 + localFade * 1.15, 1 + localFade * 0.45);
          f.core.scale.set(1 + localFade * 0.25, 0.65 + localFade * 1.0, 1 + localFade * 0.25);
          f.light.color.setHex(flame.isBlueFlame ? 0x38bdf8 : 0xf97316);
          f.light.intensity = localFade * 9.5;
        });
      }

      bikeRoot.position.set(lateralOffsetM, 0, 0);
      bikeLeanGroup.rotation.z = (-ch.leanAngleDeg * Math.PI) / 180;
      bikePitchGroup.rotation.x = (ch.pitchAngleDeg * Math.PI) / 180;

      // Tactile 24 Hz Curb Shake + Engine Stress Vibration on 3D Handlebars & Camera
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

      const curbActive = ch.onRumbleCurb && Math.abs(curSpeedKph) > 6;
      const curbWaveX = curbActive ? Math.sin(tSec * Math.PI * 2 * CURB_SHAKE_HZ) * 0.009 : 0;
      const curbWaveY = curbActive ? Math.cos(tSec * Math.PI * 2 * CURB_SHAKE_HZ) * 0.0075 : 0;
      vibX += curbWaveX;
      vibY += curbWaveY;

      roadAudio.updateCurbThrum(curbActive, Math.abs(curSpeedKph));

      povCockpitGroup.position.set(vibX, 1.0 - forkDropM * 0.55 + vibY, -1.04);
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
            rainPos[i3] = lateralOffsetM + (Math.random() - 0.5) * 18;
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
        smokePos[idx * 3] = lateralOffsetM + (Math.random() - 0.5) * 0.2;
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

      // Twin Tire-Scrub Ribbons in Cam 2 / Cam 3 at deep lean angles (> 34°)
      const showScrubs = (cam === 'side' || cam === 'chase') && Math.abs(curSpeedKph) > 25;
      scrubInst.visible = showScrubs;
      if (showScrubs && Math.abs(ch.leanAngleDeg) > 34) {
        scrubSpawnAccum += dt;
        if (scrubSpawnAccum >= 0.032) {
          scrubSpawnAccum = 0;
          const leanSideOffset = Math.sign(ch.leanAngleDeg) * 0.08;
          const rIdx = scrubCursor % TIRE_SCRUB_COUNT;
          scrubCursor++;
          scrubLife[rIdx] = 1.0;
          scrubPos[rIdx * 3] = lateralOffsetM - leanSideOffset;
          scrubPos[rIdx * 3 + 1] = 0.016;
          scrubPos[rIdx * 3 + 2] = 0.04;

          const fIdx = scrubCursor % TIRE_SCRUB_COUNT;
          scrubCursor++;
          scrubLife[fIdx] = 0.85;
          scrubPos[fIdx * 3] = lateralOffsetM + leanSideOffset;
          scrubPos[fIdx * 3 + 1] = 0.016;
          scrubPos[fIdx * 3 + 2] = -1.32;
        }
      }

      let activeScrubs = 0;
      for (let i = 0; i < TIRE_SCRUB_COUNT; i++) {
        if (scrubLife[i] > 0.02) {
          scrubLife[i] = Math.max(0, scrubLife[i] - dt * 1.45);
          scrubPos[i * 3 + 2] += Math.max(4, Math.abs(curSpeedMps)) * dt;
          dummy.position.set(scrubPos[i * 3], scrubPos[i * 3 + 1], scrubPos[i * 3 + 2]);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(0.85 + (1 - scrubLife[i]) * 0.35, 1, 0.7 + scrubLife[i] * 0.65);
          dummy.updateMatrix();
          scrubInst.setMatrixAt(activeScrubs++, dummy.matrix);
        }
      }
      scrubInst.count = activeScrubs;
      scrubInst.instanceMatrix.needsUpdate = true;

      // Dynamic FOV Tunnel Warp: 60° (0 km/h) -> 85° (180 km/h) + 2.5° Perfect Shift Punch (350ms)
      const speedNorm = Math.max(0, Math.min(1, Math.abs(curSpeedKph) / 180));
      const buffetAmp =
        Math.abs(curSpeedKph) > 130
          ? Math.min(0.012, ((Math.abs(curSpeedKph) - 130) / 80) * 0.01)
          : 0;
      const buffetX = Math.sin(tSec * 52) * buffetAmp;
      const buffetY = Math.cos(tSec * 61) * buffetAmp;

      const shiftPunchProgress = perfectShiftFovTimerSec / PERFECT_SHIFT_FOV_PUNCH_SEC;
      const shiftFovPunchDeg =
        shiftPunchProgress > 0
          ? Math.sin(shiftPunchProgress * Math.PI) * PERFECT_SHIFT_FOV_PUNCH_DEG
          : 0;

      const baseDynamicFov = 60 + speedNorm * 25 + shiftFovPunchDeg;
      const targetFov = cam === 'orbit' ? 52 + speedNorm * 10 : baseDynamicFov;
      const fovLerp = Math.min(1, dt * 10);
      if (Math.abs(camera.fov - targetFov) > 0.02) {
        camera.fov += (targetFov - camera.fov) * fovLerp;
        camera.updateProjectionMatrix();
      }

      const chromaAmt = speedNorm > 0.35 && cam !== 'orbit' ? (speedNorm - 0.35) * 0.0028 : 0;
      chromaOffset.set(chromaAmt, chromaAmt * 0.45);

      // 4-Camera Rig Positioning
      if (cam === 'pov') {
        exteriorHost.visible = false;
        povCockpitGroup.visible = true;

        const leanRad = (-ch.leanAngleDeg * Math.PI) / 180;
        const pitchRad = (ch.pitchAngleDeg * Math.PI) / 180;
        const forkDivePitchRad = -forkDropM * 0.34;
        const isPowerWheelieGear = curGear === 1 || curGear === 2;
        const wheeliePitchBoost =
          isPowerWheelieGear && ch.pitchAngleDeg > 1.5 ? pitchRad * 1.04 : pitchRad * 0.88;

        camera.position.set(
          lateralOffsetM + vibX * 0.65 + buffetX,
          1.28 - forkDropM * 0.55 + Math.sin(pitchRad) * 0.34 + vibY * 0.55 + buffetY,
          -0.62,
        );
        camera.rotation.order = 'YXZ';
        camera.rotation.set(-0.1 + wheeliePitchBoost + forkDivePitchRad, 0, leanRad * 0.72);
      } else if (cam === 'side') {
        exteriorHost.visible = true;
        povCockpitGroup.visible = false;

        const desiredX = lateralOffsetM - ch.leanAngleDeg * 0.018;
        const desiredY = 1.24 + Math.max(0, ch.pitchAngleDeg * 0.008);
        const desiredZ = 2.25 + speedNorm * 0.35;
        const springAlpha = Math.min(1, dt * 8.5);
        chasePos.x += (desiredX - chasePos.x) * springAlpha;
        chasePos.y += (desiredY - chasePos.y) * springAlpha;
        chasePos.z += (desiredZ - chasePos.z) * springAlpha;

        camera.position.set(
          chasePos.x + curbWaveX * 1.15,
          chasePos.y + curbWaveY * 1.15,
          chasePos.z,
        );
        camera.rotation.order = 'YXZ';
        camera.lookAt(lateralOffsetM, 0.78, -2.4);
        camera.rotation.z = (-ch.leanAngleDeg * 0.24 * Math.PI) / 180;
      } else if (cam === 'chase') {
        exteriorHost.visible = true;
        povCockpitGroup.visible = false;

        camera.position.set(
          lateralOffsetM + 1.15 + curbWaveX * 1.1,
          0.52 - forkDropM * 0.2 + vibY * 0.75,
          0.85,
        );
        camera.rotation.order = 'XYZ';
        camera.lookAt(lateralOffsetM + 0.05, 0.48, -0.62);
      } else {
        exteriorHost.visible = true;
        povCockpitGroup.visible = false;

        if (!orbitRef.current.dragging) {
          orbitRef.current.azimuth += dt * 0.36;
        }
        const az = orbitRef.current.azimuth;
        const el = orbitRef.current.elevation;
        const dist = 2.85;
        const targetX = lateralOffsetM;
        const targetY = 0.68;
        const targetZ = -0.68;

        camera.position.set(
          targetX + Math.sin(az) * Math.cos(el) * dist,
          targetY + Math.sin(el) * dist,
          targetZ + Math.cos(az) * Math.cos(el) * dist,
        );
        camera.rotation.order = 'XYZ';
        camera.lookAt(targetX, targetY, targetZ);
      }

      // Comic / Anime Radial Speed-Streak Lines (>110 km/h)
      const fxCanvas = speedFxCanvasRef.current;
      if (fxCanvas) {
        const fxCtx = fxCanvas.getContext('2d');
        if (fxCtx) {
          const fw = fxCanvas.width;
          const fh = fxCanvas.height;
          fxCtx.clearRect(0, 0, fw, fh);

          if (Math.abs(curSpeedKph) > 110 && cam !== 'orbit') {
            const intensity = Math.min(1, (Math.abs(curSpeedKph) - 110) / 85);
            const cx2d = fw * 0.5;
            const cy2d = fh * 0.44;
            const maxR = Math.hypot(fw, fh) * 0.56;
            fxCtx.strokeStyle = `rgba(241, 245, 249, ${0.42 * intensity})`;
            fxCtx.lineWidth = 1.8;

            const streakCount = 26;
            for (let i = 0; i < streakCount; i++) {
              const ang = (i / streakCount) * Math.PI * 2 + Math.sin(tSec * 22 + i) * 0.04;
              const pulse = (tSec * 9 + i * 0.37) % 1;
              const rStart = maxR * (0.58 + (1 - intensity) * 0.14 + pulse * 0.14);
              const rEnd = maxR * 1.04;
              fxCtx.beginPath();
              fxCtx.moveTo(cx2d + Math.cos(ang) * rStart, cy2d + Math.sin(ang) * rStart);
              fxCtx.lineTo(cx2d + Math.cos(ang) * rEnd, cy2d + Math.sin(ang) * rEnd);
              fxCtx.stroke();
            }
          }
        }
      }

      // Direct DOM updates for cockpit toast pills & HUD cues (zero React re-renders)
      if (perfectShiftToastRef.current) {
        const showPerfect =
          sharedLimiter.lastShiftGrade === 'PERFECT' && sharedLimiter.lastShiftGradeTimerSec > 0;
        perfectShiftToastRef.current.style.display = showPerfect ? 'inline-flex' : 'none';
      }
      if (apexCarveToastRef.current) {
        apexCarveToastRef.current.style.display =
          ch.inApexCarve && cam !== 'orbit' ? 'inline-flex' : 'none';
      }
      if (slipstreamPillRef.current) {
        if (trafficOut.inSlipstream && cam !== 'orbit') {
          const pct = Math.round(trafficOut.draftFactor * 100);
          slipstreamPillRef.current.textContent = `SLIPSTREAM -${pct}% DRAG`;
          slipstreamPillRef.current.style.display = 'inline-flex';
        } else {
          slipstreamPillRef.current.style.display = 'none';
        }
      }
      if (flowStreakPillRef.current) {
        if (trafficOut.nearMissCount > 0 && cam !== 'orbit') {
          flowStreakPillRef.current.textContent = `FLOW x${trafficOut.flowMultiplier}`;
          flowStreakPillRef.current.style.display = 'inline-flex';
        } else {
          flowStreakPillRef.current.style.display = 'none';
        }
      }
      if (nearMissToastRef.current) {
        nearMissToastRef.current.style.display =
          nearMissToastTimerSec > 0 && cam !== 'orbit' ? 'inline-flex' : 'none';
      }

      if (warningBannerRef.current) {
        let msg = '';
        if (cam === 'orbit') {
          msg = '360° ORBIT CAM — DRAG TO INSPECT BIKE (LOCK [L] TO ROLL)';
        } else if (trafficOut.scrapeAlertActive) {
          msg = 'CLOSE SCRAPE — STREAK RESET';
        } else if (ch.loopOutWarning) {
          msg = 'LOOP-OUT (>55°) — EASE [W] / TAP BRAKE [S]';
        } else if (ch.frontWheelOffGround) {
          msg = `WHEELIE +${ch.pitchAngleDeg.toFixed(0)}°`;
        } else if (ch.offRoad) {
          msg = 'ROUGH SHOULDER — GRAVEL DRAG! STEER BACK TO TARMAC [←/→]';
        } else if (ch.onRumbleCurb) {
          msg = 'RUMBLE CURB — LEAN INTO APEX [←/→]';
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
      hornAudioTriggerRef.current = null;
      domEl.removeEventListener('pointerdown', onPointerDown);
      domEl.removeEventListener('pointermove', onPointerMove);
      domEl.removeEventListener('pointerup', onPointerUp);
      domEl.removeEventListener('pointercancel', onPointerUp);
      resizeObserver.disconnect();
      roadAudio.dispose();
      trafficController.reset('off');
      for (const tm of trafficMeshes) {
        tm?.dispose();
      }
      if (activeBikeRig) {
        activeBikeRig.dispose();
      }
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
      goldForkCapMat.dispose();
      ktmVisorMat.dispose();
      sugomiCoverMat.dispose();
      gripIndexMat.dispose();
      cruiseLockRingMat.dispose();
      fluidCupMat.dispose();
      roundPrimaryScreenMat.dispose();
      roundSecondaryScreenMat.dispose();
      rectTftScreenMat.dispose();
      apexCurbRedMat.dispose();
      apexCurbWhiteMat.dispose();
      scrubMat.dispose();
      rainMat.dispose();
      smokeMat.dispose();
      shiftLedMats.forEach((m) => m.dispose());

      ktmShroudTipGeo.dispose();
      gripGeo.dispose();
      stalkGeo.dispose();
      mirrorGeo.dispose();
      forkCapGeo.dispose();
      roundCupGeo.dispose();
      roundFaceGeo.dispose();
      shiftLedGeo.dispose();
      apexCurbGeo.dispose();
      scrubGeo.dispose();
      rainGeo.dispose();
      smokeGeo.dispose();
      renderer.dispose();
    };
  }, [liveRefs]);

  return (
    <div className="webgl-viewport-host">
      <div ref={containerRef} className="webgl-canvas-mount" />
      <canvas ref={speedFxCanvasRef} className="speed-lines-overlay" />

      {/* Top-Right Compact Traffic Toggle & [H] Horn / Pass-Flash Controls */}
      <div
        style={{
          position: 'absolute',
          top: '10px',
          right: '12px',
          zIndex: 14,
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          flexWrap: 'wrap',
          justifyContent: 'flex-end',
        }}
      >
        <div
          role="group"
          aria-label="Highway Traffic Density"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '2px',
            padding: '2px',
            borderRadius: '7px',
            background: 'rgba(9, 13, 20, 0.86)',
            border: '1px solid rgba(148, 163, 184, 0.28)',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          }}
        >
          <span
            style={{
              fontSize: '10px',
              fontWeight: 700,
              color: '#94a3b8',
              padding: '0 6px',
            }}
          >
            Traffic:
          </span>
          {TRAFFIC_MODE_OPTIONS.map((opt) => {
            const active = trafficMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTrafficMode(opt.id)}
                style={{
                  border: 'none',
                  borderRadius: '5px',
                  padding: '3px 7px',
                  fontSize: '10px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  background: active ? '#f59e0b' : 'transparent',
                  color: active ? '#090d16' : '#cbd5e1',
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onPointerDown={triggerHornPass}
          title="Flash High-Beam & Dual-Tone Horn [H] to make fast-lane cars yield"
          style={{
            borderRadius: '7px',
            padding: '4px 9px',
            fontSize: '10px',
            fontWeight: 800,
            cursor: 'pointer',
            background: 'rgba(15, 23, 42, 0.88)',
            border: '1px solid rgba(250, 204, 21, 0.5)',
            color: '#fde68a',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          }}
        >
          [H] Horn / Pass
        </button>
      </div>

      {/* Top-Center Live Flow, Slipstream, Near-Miss, Perfect Shift & Apex Carve HUD Pills */}
      <div
        style={{
          position: 'absolute',
          top: '12px',
          left: '50%',
          transform: 'translateX(-50%)',
          display: 'flex',
          gap: '7px',
          zIndex: 13,
          pointerEvents: 'none',
          flexWrap: 'wrap',
          justifyContent: 'center',
          maxWidth: '58%',
        }}
      >
        <div
          ref={slipstreamPillRef}
          style={{
            display: 'none',
            alignItems: 'center',
            padding: '4px 11px',
            borderRadius: '999px',
            background: 'rgba(7, 20, 32, 0.9)',
            border: '1.5px solid #38bdf8',
            color: '#e0f2fe',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontSize: '11px',
            fontWeight: 800,
            letterSpacing: '0.05em',
            boxShadow: '0 0 14px rgba(56, 189, 248, 0.42)',
          }}
        >
          SLIPSTREAM -35% DRAG
        </div>
        <div
          ref={flowStreakPillRef}
          style={{
            display: 'none',
            alignItems: 'center',
            padding: '4px 11px',
            borderRadius: '999px',
            background: 'rgba(24, 16, 6, 0.9)',
            border: '1.5px solid #f59e0b',
            color: '#fef08a',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontSize: '11px',
            fontWeight: 800,
            letterSpacing: '0.06em',
            boxShadow: '0 0 12px rgba(245, 158, 11, 0.36)',
          }}
        >
          FLOW x1
        </div>
        <div
          ref={nearMissToastRef}
          style={{
            display: 'none',
            alignItems: 'center',
            padding: '4px 11px',
            borderRadius: '999px',
            background: 'rgba(22, 10, 36, 0.9)',
            border: '1.5px solid #a855f7',
            color: '#f3e8ff',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontSize: '11px',
            fontWeight: 800,
            letterSpacing: '0.06em',
            boxShadow: '0 0 14px rgba(168, 85, 247, 0.45)',
          }}
        >
          NEAR MISS ⚡
        </div>
        <div
          ref={perfectShiftToastRef}
          style={{
            display: 'none',
            alignItems: 'center',
            padding: '4px 11px',
            borderRadius: '999px',
            background: 'rgba(6, 20, 14, 0.88)',
            border: '1.5px solid #10b981',
            color: '#fde68a',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontSize: '11px',
            fontWeight: 800,
            letterSpacing: '0.06em',
            boxShadow: '0 0 14px rgba(16, 185, 129, 0.38)',
          }}
        >
          PERFECT SHIFT ⚡
        </div>
        <div
          ref={apexCarveToastRef}
          style={{
            display: 'none',
            alignItems: 'center',
            padding: '4px 11px',
            borderRadius: '999px',
            background: 'rgba(8, 22, 34, 0.86)',
            border: '1.5px solid #38bdf8',
            color: '#bae6fd',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontSize: '11px',
            fontWeight: 800,
            letterSpacing: '0.06em',
            boxShadow: '0 0 12px rgba(56, 189, 248, 0.32)',
          }}
        >
          APEX CARVE
        </div>
      </div>

      <div ref={warningBannerRef} className="webgl-warning-pill" style={{ display: 'none' }} />
    </div>
  );
};
