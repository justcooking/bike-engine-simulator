import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { EnginePreset } from '../../data/engines';
import type { ExhaustProfile } from '../../data/exhausts';
import { getRouteSampleAtDistance } from '../../data/routes';
import type { RoadCameraMode, RoadRouteId } from '../../data/routes';
import type { ChassisState } from '../../physics/chassis';
import { createInitialChassisState } from '../../physics/chassis';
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
  TrafficVehicle,
} from '../../physics/traffic';
import { setEnvironmentalAcousticsState } from '../../audio/EngineAudioController';
import { getLiveHeldKeys } from '../../hooks/useRiderControls';
import { createProceduralTextureLibrary } from '../../graphics/proceduralTextures';
import { createBikeConsoleRenderer } from '../../graphics/bikeConsoleRenderer';
import { buildStylizedBikeMesh } from '../../graphics/bikeModelBuilder';
import type { BuiltBikeRig } from '../../graphics/bikeModelBuilder';
import { createDynamicTrackSystem } from '../../graphics/trackBuilder';
import type { WeatherPreset } from '../../graphics/trackBuilder';
import { buildTrafficVehicleMesh } from '../../graphics/trafficVehicleBuilder';
import type { TrafficMeshSlot } from '../../graphics/trafficVehicleBuilder';
import type { ExhaustFlameState } from '../EngineCadCanvas';
import './roadViewport.css';

export type GraphicsQuality = 'ultra' | 'performance';
export type GameLoopMode = 'free-ride' | 'cut-up' | 'time-attack';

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

interface RidePersonalBests {
  topSpeedKph: number;
  best0To100Sec: number | null;
  bestFlowStreak: number;
  totalDistanceKm: number;
  bestCutUpScore: number;
  bestTimeAttackSecByRoute: Partial<Record<RoadRouteId, number>>;
}

interface GhostFrame {
  d: number;
  lat: number;
  lean: number;
  pitch: number;
  t: number;
}

interface SplineSamplePose {
  yaw: number;
  pitch: number;
}

const PERSONAL_BESTS_STORAGE_KEY = 'bikeSimPersonalBests_v2';
const GHOST_RUN_STORAGE_PREFIX = 'bikeSimGhostRun_v1_';
const CUT_UP_DURATION_SEC = 120;
const TIME_ATTACK_TARGET_M = 2000;
const MAX_SCRAPES_CUT_UP = 3;

const RAIN_COUNT = 320;
const SMOKE_COUNT = 32;
const TIRE_SCRUB_COUNT = 56;
const STREETLAMP_COUNT = 12;
const STREETLAMP_INTERVAL_M = 45;
const GANTRY_COUNT = 3;
const GANTRY_INTERVAL_M = 140;
const CATEYE_STUD_COUNT = 120;
const CURB_SHAKE_HZ = 24;
const PERFECT_SHIFT_FOV_PUNCH_DEG = 2.5;
const PERFECT_SHIFT_FOV_PUNCH_SEC = 0.35;
const HORN_PASS_FLASH_SEC = 0.32;

const ATMOSPHERE_OPTIONS: readonly { id: WeatherPreset; label: string }[] = [
  { id: 'golden-dusk', label: 'Malabar Sunset' },
  { id: 'night-touge', label: 'Midnight NH-66' },
  { id: 'monsoon-wet', label: 'Monsoon Downpour' },
];

const TRAFFIC_MODE_OPTIONS: readonly { id: TrafficMode; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: 'cruising', label: 'Cruising' },
  { id: 'rush', label: 'NH-66 Rush' },
];

const GAME_MODE_OPTIONS: readonly { id: GameLoopMode; label: string }[] = [
  { id: 'free-ride', label: 'Free Ride' },
  { id: 'cut-up', label: 'Cut-Up Score' },
  { id: 'time-attack', label: '2km Time Attack' },
];

interface KeycapLegendEntry {
  id: string;
  keyLabel: string;
  actionLabel: string;
  codes: readonly string[];
}

const FULLSCREEN_KEYCAPS: readonly KeycapLegendEntry[] = [
  { id: 'throttle', keyLabel: 'W', actionLabel: 'Throttle', codes: ['KeyW', 'ArrowUp'] },
  { id: 'lock', keyLabel: 'L', actionLabel: 'Lock', codes: ['KeyL'] },
  { id: 'brake', keyLabel: 'S', actionLabel: 'Brake', codes: ['KeyS', 'ArrowDown'] },
  {
    id: 'lean',
    keyLabel: '←/→',
    actionLabel: 'Lean',
    codes: ['ArrowLeft', 'ArrowRight', 'KeyQ', 'KeyR'],
  },
  { id: 'shift', keyLabel: 'A/D', actionLabel: 'Shift', codes: ['KeyA', 'KeyD'] },
  { id: 'clutch', keyLabel: 'Space', actionLabel: 'Clutch', codes: ['Space', 'KeyC'] },
  { id: 'cam', keyLabel: 'V', actionLabel: 'Cam', codes: ['KeyV'] },
  { id: 'pass', keyLabel: 'H', actionLabel: 'Pass', codes: ['KeyH'] },
  { id: 'restart', keyLabel: 'R', actionLabel: 'Restart', codes: ['KeyR'] },
  { id: 'exit', keyLabel: 'F', actionLabel: 'Exit', codes: ['KeyF'] },
];

function computeStarsForTimeAttack(elapsedSec: number): 1 | 2 | 3 {
  if (elapsedSec <= 48) return 3;
  if (elapsedSec <= 64) return 2;
  return 1;
}

function loadPersonalBests(): RidePersonalBests {
  try {
    const raw = window.localStorage.getItem(PERSONAL_BESTS_STORAGE_KEY);
    if (!raw) {
      return {
        topSpeedKph: 0,
        best0To100Sec: null,
        bestFlowStreak: 0,
        totalDistanceKm: 0,
        bestCutUpScore: 0,
        bestTimeAttackSecByRoute: {},
      };
    }
    const parsed = JSON.parse(raw) as Partial<RidePersonalBests>;
    return {
      topSpeedKph:
        typeof parsed.topSpeedKph === 'number' && Number.isFinite(parsed.topSpeedKph)
          ? parsed.topSpeedKph
          : 0,
      best0To100Sec:
        typeof parsed.best0To100Sec === 'number' && Number.isFinite(parsed.best0To100Sec)
          ? parsed.best0To100Sec
          : null,
      bestFlowStreak:
        typeof parsed.bestFlowStreak === 'number' && Number.isFinite(parsed.bestFlowStreak)
          ? parsed.bestFlowStreak
          : 0,
      totalDistanceKm:
        typeof parsed.totalDistanceKm === 'number' && Number.isFinite(parsed.totalDistanceKm)
          ? parsed.totalDistanceKm
          : 0,
      bestCutUpScore:
        typeof parsed.bestCutUpScore === 'number' && Number.isFinite(parsed.bestCutUpScore)
          ? parsed.bestCutUpScore
          : 0,
      bestTimeAttackSecByRoute:
        parsed.bestTimeAttackSecByRoute && typeof parsed.bestTimeAttackSecByRoute === 'object'
          ? parsed.bestTimeAttackSecByRoute
          : {},
    };
  } catch {
    return {
      topSpeedKph: 0,
      best0To100Sec: null,
      bestFlowStreak: 0,
      totalDistanceKm: 0,
      bestCutUpScore: 0,
      bestTimeAttackSecByRoute: {},
    };
  }
}

function savePersonalBests(bests: RidePersonalBests): void {
  try {
    window.localStorage.setItem(PERSONAL_BESTS_STORAGE_KEY, JSON.stringify(bests));
  } catch {
    // Ignore storage quota failures
  }
}

function loadGhostRun(rId: RoadRouteId): GhostFrame[] | null {
  try {
    const raw = window.localStorage.getItem(`${GHOST_RUN_STORAGE_PREFIX}${rId}`);
    if (!raw) return null;
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr) || arr.length < 2) return null;
    return arr as GhostFrame[];
  } catch {
    return null;
  }
}

function saveGhostRun(rId: RoadRouteId, frames: GhostFrame[]): void {
  try {
    // Cap stored frames at ~450 samples (~45s at 10Hz) to stay compact in localStorage
    const trimmed = frames.length > 450 ? frames.slice(frames.length - 450) : frames;
    window.localStorage.setItem(`${GHOST_RUN_STORAGE_PREFIX}${rId}`, JSON.stringify(trimmed));
  } catch {
    // Ignore storage failures
  }
}

function createSkyDomeTexture(mode: WeatherPreset): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    if (mode === 'golden-dusk') {
      grad.addColorStop(0.0, '#0a0f24');
      grad.addColorStop(0.28, '#1e1b4b');
      grad.addColorStop(0.46, '#7c2d12');
      grad.addColorStop(0.54, '#ea580c');
      grad.addColorStop(0.61, '#f59e0b');
      grad.addColorStop(0.7, '#29151e');
      grad.addColorStop(1.0, '#090d14');
    } else if (mode === 'night-touge') {
      grad.addColorStop(0.0, '#010308');
      grad.addColorStop(0.42, '#03060f');
      grad.addColorStop(0.58, '#0c1322');
      grad.addColorStop(0.64, '#1b1620');
      grad.addColorStop(1.0, '#03050a');
    } else {
      grad.addColorStop(0.0, '#070e17');
      grad.addColorStop(0.38, '#111e2d');
      grad.addColorStop(0.56, '#1e3246');
      grad.addColorStop(0.66, '#0f1c29');
      grad.addColorStop(1.0, '#081018');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 10, 64, 64, 62);
    grad.addColorStop(0.0, 'rgba(3, 5, 10, 0.86)');
    grad.addColorStop(0.55, 'rgba(3, 5, 10, 0.58)');
    grad.addColorStop(0.85, 'rgba(3, 5, 10, 0.18)');
    grad.addColorStop(1.0, 'rgba(3, 5, 10, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function buildProceduralPmremEnv(
  pmrem: THREE.PMREMGenerator,
  mode: WeatherPreset,
): THREE.WebGLRenderTarget {
  const envScene = new THREE.Scene();
  const skyTex = createSkyDomeTexture(mode);
  const envGeo = new THREE.SphereGeometry(20, 24, 16);
  const envMat = new THREE.MeshBasicMaterial({
    map: skyTex,
    side: THREE.BackSide,
  });
  const envDome = new THREE.Mesh(envGeo, envMat);
  envScene.add(envDome);

  const stripGeo = new THREE.PlaneGeometry(18, 2.2);
  const stripColor =
    mode === 'golden-dusk' ? 0xfbbf24 : mode === 'night-touge' ? 0xffa726 : 0x93c5fd;
  const stripMat = new THREE.MeshBasicMaterial({
    color: stripColor,
    side: THREE.DoubleSide,
  });
  const stripA = new THREE.Mesh(stripGeo, stripMat);
  stripA.position.set(0, 3.2, -14);
  const stripB = new THREE.Mesh(stripGeo, stripMat);
  stripB.position.set(11, 2.0, -6);
  stripB.rotation.y = -Math.PI / 3;
  envScene.add(stripA, stripB);

  const rt = pmrem.fromScene(envScene, 0.025);

  skyTex.dispose();
  envGeo.dispose();
  envMat.dispose();
  stripGeo.dispose();
  stripMat.dispose();
  return rt;
}

function createHighwaySignTexture(routeId: RoadRouteId): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle =
      routeId === 'western-ghats'
        ? '#065f46'
        : routeId === 'munnar-gap'
          ? '#0f5132'
          : routeId === 'athirappilly-forest'
            ? '#14532d'
            : '#0f3d7a';
    ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 6;
    ctx.strokeRect(6, 6, 500, 116);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 28px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const headline =
      routeId === 'western-ghats'
        ? 'WAYANAD CHURAM  ▲  NH-766'
        : routeId === 'munnar-gap'
          ? 'MUNNAR GAP ROAD  ▲  NH-85'
          : routeId === 'athirappilly-forest'
            ? 'ATHIRAPPILLY – VALPARAI  SH-21'
            : routeId === 'dyno-strip'
              ? 'SPEED TEST STRIP  ▲  DYNO'
              : 'KOZHIKODE 42 KM / KANNUR 48 KM';
    ctx.fillText(headline, 256, 48);

    ctx.fillStyle = '#fde047';
    ctx.font = '700 19px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('▼  FAST LANE        OUTER LANE  ▼', 256, 94);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function drawProximityRadarCanvas(
  canvas: HTMLCanvasElement,
  vehicles: readonly TrafficVehicle[],
  bikeDistanceM: number,
  bikeLateralM: number,
  timeSec: number,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  let leftBlindThreat = false;
  let rightBlindThreat = false;
  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    if (!v.active) continue;
    const relD = v.distanceM - bikeDistanceM;
    if (relD >= -12 && relD <= 6) {
      const latDiff = v.lateralM - bikeLateralM;
      if (latDiff < -0.2 && latDiff > -3.6) leftBlindThreat = true;
      if (latDiff > 0.2 && latDiff < 3.6) rightBlindThreat = true;
    }
  }

  const pulse = 0.55 + 0.45 * Math.sin(timeSec * 16);

  ctx.fillStyle = 'rgba(7, 11, 18, 0.88)';
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(2, 2, w - 4, h - 4, h * 0.5);
  ctx.fill();
  ctx.stroke();

  if (leftBlindThreat) {
    const gL = ctx.createLinearGradient(0, 0, 44, 0);
    gL.addColorStop(0, `rgba(245, 158, 11, ${0.85 * pulse})`);
    gL.addColorStop(1, 'rgba(245, 158, 11, 0)');
    ctx.fillStyle = gL;
    ctx.beginPath();
    ctx.roundRect(3, 3, 44, h - 6, h * 0.5);
    ctx.fill();
  }
  if (rightBlindThreat) {
    const gR = ctx.createLinearGradient(w, 0, w - 44, 0);
    gR.addColorStop(0, `rgba(245, 158, 11, ${0.85 * pulse})`);
    gR.addColorStop(1, 'rgba(245, 158, 11, 0)');
    ctx.fillStyle = gR;
    ctx.beginPath();
    ctx.roundRect(w - 47, 3, 44, h - 6, h * 0.5);
    ctx.fill();
  }

  const cx = w * 0.5;
  const cy = h * 0.5;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx, 6);
  ctx.lineTo(cx, h - 6);
  ctx.moveTo(22, cy);
  ctx.lineTo(w - 22, cy);
  ctx.stroke();

  const mapX = (relLatM: number): number => cx + (relLatM / 5.2) * (w * 0.42);
  const mapY = (relDistM: number): number => cy - (relDistM / 35) * (h * 0.4);

  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    if (!v.active) continue;
    const relD = v.distanceM - bikeDistanceM;
    if (Math.abs(relD) > 35) continue;

    const relLat = v.lateralM - bikeLateralM;
    const px = Math.max(14, Math.min(w - 14, mapX(relLat)));
    const py = Math.max(7, Math.min(h - 7, mapY(relD)));
    const isHeavy = v.archetype === 'bus' || v.archetype === 'lorry';
    const isBlind = relD >= -12 && relD <= 6 && Math.abs(relLat) < 3.6;

    ctx.fillStyle = isBlind
      ? '#f59e0b'
      : v.oncoming
        ? '#f8fafc'
        : isHeavy
          ? '#ef4444'
          : '#38bdf8';

    if (isHeavy) {
      ctx.fillRect(px - 6, py - 4, 12, 8);
    } else {
      ctx.beginPath();
      ctx.arc(px, py, 3.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.fillStyle = '#10b981';
  ctx.beginPath();
  ctx.moveTo(cx, cy - 6);
  ctx.lineTo(cx + 5, cy + 5);
  ctx.lineTo(cx, cy + 2.5);
  ctx.lineTo(cx - 5, cy + 5);
  ctx.closePath();
  ctx.fill();
}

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
      const bufLen = Math.floor(audioCtx.sampleRate * 0.6);
      const buf = audioCtx.createBuffer(1, bufLen, audioCtx.sampleRate);
      const chData = buf.getChannelData(0);
      for (let i = 0; i < bufLen; i++) {
        chData[i] = Math.random() * 2 - 1;
      }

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

function createPlaceholderToonGrad(): THREE.DataTexture {
  const data = new Uint8Array([255, 255, 255, 255]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

function upgradeBikeRigToTruePbr(rig: BuiltBikeRig): THREE.Material[] {
  const createdMats: THREE.Material[] = [];
  const outlineChildrenToRemove: { parent: THREE.Object3D; child: THREE.Object3D }[] = [];

  rig.root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;

    if (
      obj.material instanceof THREE.MeshBasicMaterial &&
      obj.material.side === THREE.BackSide
    ) {
      if (obj.parent) {
        outlineChildrenToRemove.push({ parent: obj.parent, child: obj });
      }
      return;
    }

    if (obj.material instanceof THREE.MeshToonMaterial) {
      const hex = obj.material.color.getHex();
      const map = obj.material.map;
      const isChrome = hex === 0xe2e8f0 || hex === 0xcbd5e1 || hex === 0xd4af37;
      const isTireOrRubber = hex === 0x141923 || hex === 0x1f2937 || hex === 0x1e293b;
      const isLeatherSeat = hex === 0x78350f || hex === 0x5c3a21;
      const isCarbon = hex === 0x334155;

      if (isChrome) {
        const mat = new THREE.MeshStandardMaterial({
          color: hex,
          map,
          metalness: 0.96,
          roughness: 0.1,
          envMapIntensity: 1.75,
        });
        obj.material = mat;
        createdMats.push(mat);
      } else if (isTireOrRubber) {
        const mat = new THREE.MeshStandardMaterial({
          color: hex,
          map,
          metalness: 0.25,
          roughness: hex === 0x141923 ? 0.84 : 0.46,
          envMapIntensity: 0.9,
        });
        obj.material = mat;
        createdMats.push(mat);
      } else if (isLeatherSeat) {
        const mat = new THREE.MeshStandardMaterial({
          color: hex,
          roughness: 0.68,
          metalness: 0.06,
          envMapIntensity: 0.75,
        });
        obj.material = mat;
        createdMats.push(mat);
      } else if (isCarbon) {
        const mat = new THREE.MeshPhysicalMaterial({
          color: hex,
          map,
          metalness: 0.35,
          roughness: 0.24,
          clearcoat: 0.85,
          clearcoatRoughness: 0.12,
          envMapIntensity: 1.4,
        });
        obj.material = mat;
        createdMats.push(mat);
      } else {
        const mat = new THREE.MeshPhysicalMaterial({
          color: hex,
          map,
          metalness: 0.32,
          roughness: 0.18,
          clearcoat: 1.0,
          clearcoatRoughness: 0.08,
          envMapIntensity: 1.55,
        });
        obj.material = mat;
        createdMats.push(mat);
      }
    }
  });

  for (const item of outlineChildrenToRemove) {
    item.parent.remove(item.child);
  }

  return createdMats;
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
  const radarCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const warningBannerRef = useRef<HTMLDivElement | null>(null);
  const perfectShiftToastRef = useRef<HTMLDivElement | null>(null);
  const apexCarveToastRef = useRef<HTMLDivElement | null>(null);
  const slipstreamPillRef = useRef<HTMLDivElement | null>(null);
  const flowStreakPillRef = useRef<HTMLDivElement | null>(null);
  const nearMissToastRef = useRef<HTMLDivElement | null>(null);

  const fsGearTextRef = useRef<HTMLDivElement | null>(null);
  const fsSpeedTextRef = useRef<HTMLDivElement | null>(null);
  const fsRpmBarFillRef = useRef<HTMLDivElement | null>(null);
  const fsRpmRedlineTickRef = useRef<HTMLDivElement | null>(null);
  const fsCruisePillRef = useRef<HTMLDivElement | null>(null);
  const fsStallPillRef = useRef<HTMLDivElement | null>(null);
  const fsFlowPillRef = useRef<HTMLDivElement | null>(null);
  const fsKeyStripRef = useRef<HTMLDivElement | null>(null);
  const fsKeyItemRefs = useRef<Record<string, HTMLSpanElement | null>>({});

  // Game Loop HUD & Scorecard DOM refs (60fps zero React re-render)
  const gameHudBoxRef = useRef<HTMLDivElement | null>(null);
  const gamePrimaryMetricRef = useRef<HTMLDivElement | null>(null);
  const gameSecondaryMetricRef = useRef<HTMLDivElement | null>(null);
  const gameSubMetricRef = useRef<HTMLDivElement | null>(null);
  const scorecardOverlayRef = useRef<HTMLDivElement | null>(null);
  const scorecardTitleRef = useRef<HTMLDivElement | null>(null);
  const scorecardStatsRef = useRef<HTMLDivElement | null>(null);

  const pbTopSpeedRef = useRef<HTMLSpanElement | null>(null);
  const pbZeroHundredRef = useRef<HTMLSpanElement | null>(null);
  const pbFlowRef = useRef<HTMLSpanElement | null>(null);
  const pbDistRef = useRef<HTMLSpanElement | null>(null);

  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [fullscreenXrayPeek, setFullscreenXrayPeek] = useState<boolean>(false);
  const [gameMode, setGameMode] = useState<GameLoopMode>('cut-up');
  const [atmosphere, setAtmosphere] = useState<WeatherPreset>(weather);
  const [trafficMode, setTrafficMode] = useState<TrafficMode>(() =>
    getDefaultTrafficModeForRoute(routeId),
  );
  const [bestsOpen, setBestsOpen] = useState<boolean>(false);

  const isFullscreenRef = useRef<boolean>(false);
  const gameModeRef = useRef<GameLoopMode>('cut-up');
  const atmosphereRef = useRef<WeatherPreset>(weather);
  const trafficModeRef = useRef<TrafficMode>(getDefaultTrafficModeForRoute(routeId));
  const hornFlashTimerRef = useRef<number>(0);
  const hornAudioTriggerRef = useRef<(() => void) | null>(null);
  const restartActionRef = useRef<(() => void) | null>(null);
  const personalBestsRef = useRef<RidePersonalBests>(loadPersonalBests());

  useEffect(() => {
    gameModeRef.current = gameMode;
    restartActionRef.current?.();
  }, [gameMode]);

  useEffect(() => {
    isFullscreenRef.current = isFullscreen;
    document.body.classList.toggle('sim-fullscreen-active', isFullscreen);
    if (!isFullscreen) {
      document.body.classList.remove('sim-fullscreen-xray');
      setFullscreenXrayPeek(false);
    }
    const rafId = window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event('resize'));
    });
    return () => {
      window.cancelAnimationFrame(rafId);
      document.body.classList.remove('sim-fullscreen-active');
      document.body.classList.remove('sim-fullscreen-xray');
    };
  }, [isFullscreen]);

  useEffect(() => {
    document.body.classList.toggle('sim-fullscreen-xray', isFullscreen && fullscreenXrayPeek);
  }, [isFullscreen, fullscreenXrayPeek]);

  const toggleFullscreen = useCallback(() => {
    const currentlyBrowserFs = Boolean(document.fullscreenElement);
    if (!isFullscreenRef.current) {
      setIsFullscreen(true);
      if (!currentlyBrowserFs && document.documentElement.requestFullscreen) {
        void document.documentElement.requestFullscreen().catch(() => {
          // Stay in pure fixed-viewport Game Mode
        });
      }
    } else {
      setIsFullscreen(false);
      if (currentlyBrowserFs && document.exitFullscreen) {
        void document.exitFullscreen().catch(() => {
          // Ignore exit errors
        });
      }
    }
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      const browserFs = Boolean(document.fullscreenElement);
      if (!browserFs && isFullscreenRef.current) {
        setIsFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    setAtmosphere(weather);
    atmosphereRef.current = weather;
  }, [weather]);

  useEffect(() => {
    atmosphereRef.current = atmosphere;
  }, [atmosphere]);

  useEffect(() => {
    const nextDefault = getDefaultTrafficModeForRoute(routeId);
    setTrafficMode(nextDefault);
    trafficModeRef.current = nextDefault;
    restartActionRef.current?.();
  }, [routeId]);

  useEffect(() => {
    trafficModeRef.current = trafficMode;
  }, [trafficMode]);

  const triggerHornPass = useCallback((): void => {
    hornFlashTimerRef.current = HORN_PASS_FLASH_SEC;
    hornAudioTriggerRef.current?.();
  }, []);

  const triggerQuickRestart = useCallback((): void => {
    restartActionRef.current?.();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.code === 'KeyF') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.code === 'KeyR') {
        e.preventDefault();
        triggerQuickRestart();
      } else if (e.code === 'Escape' && isFullscreenRef.current && !document.fullscreenElement) {
        setIsFullscreen(false);
      } else if (e.code === 'KeyX' && isFullscreenRef.current) {
        setFullscreenXrayPeek((prev) => !prev);
      } else if (e.code === 'KeyH') {
        triggerHornPass();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleFullscreen, triggerHornPass, triggerQuickRestart]);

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

    // 1. WebGLRenderer + Grounded Stylized-Realism PBR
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
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.domElement.className = 'road-sim-canvas';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // 2. Scene, PMREM HDR Sky/Horizon Environment Cubemap & Fog
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1021);
    const fog = new THREE.FogExp2(0x161d2c, 0.0082);
    scene.fog = fog;

    const camera = new THREE.PerspectiveCamera(60, width / height, 0.06, 460);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    pmremGenerator.compileEquirectangularShader();
    let currentEnvRt: THREE.WebGLRenderTarget | null = buildProceduralPmremEnv(
      pmremGenerator,
      atmosphereRef.current,
    );
    scene.environment = currentEnvRt.texture;

    const skyTexSunset = createSkyDomeTexture('golden-dusk');
    const skyTexMidnight = createSkyDomeTexture('night-touge');
    const skyTexMonsoon = createSkyDomeTexture('monsoon-wet');
    const skyDomeGeo = new THREE.SphereGeometry(310, 24, 16);
    const skyDomeMat = new THREE.MeshBasicMaterial({
      map: skyTexSunset,
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
    });
    const skyDomeMesh = new THREE.Mesh(skyDomeGeo, skyDomeMat);
    scene.add(skyDomeMesh);

    const parallaxRidgeGroup = new THREE.Group();
    const ridgeNearGeo = new THREE.ConeGeometry(42, 34, 5);
    const ridgeFarGeo = new THREE.ConeGeometry(72, 58, 6);
    const ridgeNearMat = new THREE.MeshStandardMaterial({
      color: 0x16242f,
      roughness: 0.95,
      metalness: 0.04,
    });
    const ridgeFarMat = new THREE.MeshStandardMaterial({
      color: 0x0e1926,
      roughness: 0.96,
      metalness: 0.02,
    });
    for (let i = 0; i < 10; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const zOff = -65 - i * 32;
      const nearM = new THREE.Mesh(ridgeNearGeo, ridgeNearMat);
      nearM.position.set(side * (62 + (i % 3) * 18), 11, zOff);
      nearM.scale.set(1.2, 0.75 + (i % 3) * 0.28, 1.4);
      const farM = new THREE.Mesh(ridgeFarGeo, ridgeFarMat);
      farM.position.set(side * (128 + (i % 4) * 22), 20, zOff - 38);
      farM.scale.set(1.4, 0.85 + (i % 4) * 0.24, 1.5);
      parallaxRidgeGroup.add(nearM, farM);
    }
    scene.add(parallaxRidgeGroup);

    const seaSunReflectGeo = new THREE.PlaneGeometry(34, 210);
    seaSunReflectGeo.rotateX(-Math.PI / 2);
    const seaSunReflectMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const seaSunReflectMesh = new THREE.Mesh(seaSunReflectGeo, seaSunReflectMat);
    seaSunReflectMesh.position.set(76, -1.42, -125);
    scene.add(seaSunReflectMesh);

    const hemiLight = new THREE.HemisphereLight(0xfde68a, 0x1e293b, 0.95);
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

    const rimLight = new THREE.DirectionalLight(0xf59e0b, 1.05);
    rimLight.position.set(-22, 12, 20);
    scene.add(rimLight);

    const overheadLampPointLight = new THREE.PointLight(0xffa726, 0, 28, 1.4);
    overheadLampPointLight.position.set(0, 7.2, 0);
    scene.add(overheadLampPointLight);

    const headlightBounceLight = new THREE.PointLight(0xe0f2fe, 0, 24, 1.5);
    headlightBounceLight.position.set(0, 0.7, -14);
    scene.add(headlightBounceLight);

    // 3. Procedural PBR Textures, Contact Shadow, Console Renderer & Kerala 4-Route Track System
    const textures = createProceduralTextureLibrary(renderer);
    const contactShadowTex = createContactShadowTexture();
    const placeholderToonGrad = createPlaceholderToonGrad();
    const placeholderOutlineMat = new THREE.MeshBasicMaterial({ side: THREE.BackSide });
    const consoleRenderer = createBikeConsoleRenderer();
    const track = createDynamicTrackSystem(textures);
    scene.add(track.group);

    const asphaltMats: THREE.MeshStandardMaterial[] = [];
    track.group.traverse((obj) => {
      if (
        obj instanceof THREE.Mesh &&
        obj.receiveShadow &&
        obj.material instanceof THREE.MeshStandardMaterial
      ) {
        asphaltMats.push(obj.material);
      }
    });

    // 4. Pure Grounded PBR Materials
    const chromePbrMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.96,
      roughness: 0.1,
      envMapIntensity: 1.75,
    });

    const cncMetalPbrMat = new THREE.MeshStandardMaterial({
      map: textures.brushedMetal.albedoMap,
      roughnessMap: textures.brushedMetal.roughnessMap,
      bumpMap: textures.brushedMetal.bumpMap,
      bumpScale: 0.012,
      color: 0xd1d8e2,
      metalness: 0.9,
      roughness: 0.18,
      envMapIntensity: 1.5,
    });

    const darkAnodizedPbrMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      metalness: 0.84,
      roughness: 0.28,
      envMapIntensity: 1.25,
    });

    const carbonPbrMat = new THREE.MeshPhysicalMaterial({
      map: textures.carbon.albedoMap,
      roughnessMap: textures.carbon.roughnessMap,
      bumpMap: textures.carbon.bumpMap,
      bumpScale: 0.01,
      color: 0x334155,
      metalness: 0.35,
      roughness: 0.24,
      clearcoat: 0.85,
      clearcoatRoughness: 0.14,
      envMapIntensity: 1.35,
    });

    const recessedMirrorGlassMat = new THREE.MeshStandardMaterial({
      color: 0x0b1220,
      metalness: 0.32,
      roughness: 0.22,
      envMapIntensity: 0.25,
    });

    const rubberGripMat = new THREE.MeshStandardMaterial({
      color: 0x141820,
      metalness: 0.06,
      roughness: 0.86,
      envMapIntensity: 0.6,
    });

    const tankPaintPbrMat = new THREE.MeshPhysicalMaterial({
      color: getBikeTankColorHex(configRef.current.preset.id),
      metalness: 0.36,
      roughness: 0.18,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.55,
    });

    const goldForkCapMat = new THREE.MeshStandardMaterial({
      color: 0xd4af37,
      metalness: 0.94,
      roughness: 0.12,
      envMapIntensity: 1.7,
    });

    const ktmVisorMat = new THREE.MeshPhysicalMaterial({
      color: 0xff6600,
      metalness: 0.22,
      roughness: 0.2,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.4,
    });

    const sugomiCoverMat = new THREE.MeshPhysicalMaterial({
      color: 0x65d126,
      metalness: 0.28,
      roughness: 0.18,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.45,
    });

    // 5. Overhead Highway Sign Gantries + Glowing Cat's-Eye Studs
    const gantryGroup = new THREE.Group();
    scene.add(gantryGroup);
    const gantryPillarGeo = new THREE.CylinderGeometry(0.18, 0.22, 6.8, 10);
    const gantryTrussGeo = new THREE.BoxGeometry(11.6, 0.32, 0.32);
    const gantryBoardGeo = new THREE.BoxGeometry(6.8, 1.55, 0.16);
    const gantryMetalMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      metalness: 0.85,
      roughness: 0.28,
      envMapIntensity: 1.2,
    });
    let activeSignTex = createHighwaySignTexture(configRef.current.routeId);
    const gantryBoardMat = new THREE.MeshStandardMaterial({
      map: activeSignTex,
      emissive: 0xffffff,
      emissiveMap: activeSignTex,
      emissiveIntensity: 0.45,
      roughness: 0.35,
      metalness: 0.12,
    });

    const gantryUnits: THREE.Group[] = [];
    for (let g = 0; g < GANTRY_COUNT; g++) {
      const unit = new THREE.Group();
      unit.rotation.order = 'YXZ';
      const leftP = new THREE.Mesh(gantryPillarGeo, gantryMetalMat);
      leftP.position.set(-5.6, 3.4, 0);
      const rightP = new THREE.Mesh(gantryPillarGeo, gantryMetalMat);
      rightP.position.set(5.6, 3.4, 0);
      const truss = new THREE.Mesh(gantryTrussGeo, gantryMetalMat);
      truss.position.set(0, 6.6, 0);
      const board = new THREE.Mesh(gantryBoardGeo, gantryBoardMat);
      board.position.set(0, 6.1, 0.18);
      unit.add(leftP, rightP, truss, board);
      unit.visible = false;
      gantryGroup.add(unit);
      gantryUnits.push(unit);
    }

    // Time-Attack Finish Archway at 2,000m
    const finishArchGroup = new THREE.Group();
    finishArchGroup.rotation.order = 'YXZ';
    const archMat = new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x10b981,
      emissiveIntensity: 2.2,
      roughness: 0.25,
    });
    const archLeftP = new THREE.Mesh(new THREE.BoxGeometry(0.32, 6.2, 0.32), archMat);
    archLeftP.position.set(-4.8, 3.1, 0);
    const archRightP = new THREE.Mesh(new THREE.BoxGeometry(0.32, 6.2, 0.32), archMat);
    archRightP.position.set(4.8, 3.1, 0);
    const archBanner = new THREE.Mesh(new THREE.BoxGeometry(10.0, 0.85, 0.24), archMat);
    archBanner.position.set(0, 5.9, 0);
    finishArchGroup.add(archLeftP, archRightP, archBanner);
    finishArchGroup.visible = false;
    scene.add(finishArchGroup);

    const catEyeGeo = new THREE.BoxGeometry(0.16, 0.045, 0.26);
    const catEyeMat = new THREE.MeshStandardMaterial({
      color: 0xfef08a,
      emissive: 0xfacc15,
      emissiveIntensity: 2.8,
      roughness: 0.2,
    });
    const catEyeInst = new THREE.InstancedMesh(catEyeGeo, catEyeMat, CATEYE_STUD_COUNT);
    catEyeInst.frustumCulled = false;
    scene.add(catEyeInst);

    // 6. Midnight NH-66 / Monsoon Sodium-Vapor Streetlamps (every 45m)
    const lampPoleGeo = new THREE.CylinderGeometry(0.09, 0.13, 7.6, 8);
    const lampArmGeo = new THREE.BoxGeometry(2.6, 0.12, 0.12);
    const lampHeadGeo = new THREE.BoxGeometry(0.65, 0.16, 0.34);
    const lampPoolGeo = new THREE.PlaneGeometry(7.8, 12.5);
    lampPoolGeo.rotateX(-Math.PI / 2);

    const lampPoleMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.8,
      roughness: 0.32,
    });
    const lampHeadMat = new THREE.MeshStandardMaterial({
      color: 0xffb74d,
      emissive: 0xff9800,
      emissiveIntensity: 3.6,
      roughness: 0.2,
    });
    const lampPoolMat = new THREE.MeshBasicMaterial({
      color: 0xffa726,
      transparent: true,
      opacity: 0.18,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const lampPoleInst = new THREE.InstancedMesh(lampPoleGeo, lampPoleMat, STREETLAMP_COUNT);
    const lampArmInst = new THREE.InstancedMesh(lampArmGeo, lampPoleMat, STREETLAMP_COUNT);
    const lampHeadInst = new THREE.InstancedMesh(lampHeadGeo, lampHeadMat, STREETLAMP_COUNT);
    const lampPoolInst = new THREE.InstancedMesh(lampPoolGeo, lampPoolMat, STREETLAMP_COUNT);
    lampPoleInst.frustumCulled = false;
    lampArmInst.frustumCulled = false;
    lampHeadInst.frustumCulled = false;
    lampPoolInst.frustumCulled = false;
    scene.add(lampPoleInst, lampArmInst, lampHeadInst, lampPoolInst);

    // 7. 3D Articulated Motorcycle Rig + Grounding AO Contact Shadow + Heat-Haze Ribbon
    const bikeRoot = new THREE.Group();
    bikeRoot.rotation.order = 'YXZ';
    scene.add(bikeRoot);

    const bikeContactGeo = new THREE.PlaneGeometry(1.15, 2.35);
    bikeContactGeo.rotateX(-Math.PI / 2);
    const bikeContactMat = new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    const bikeContactShadow = new THREE.Mesh(bikeContactGeo, bikeContactMat);
    bikeContactShadow.position.set(0, 0.015, -0.7);
    bikeRoot.add(bikeContactShadow);

    const heatHazeGeo = new THREE.PlaneGeometry(0.42, 2.4);
    heatHazeGeo.rotateX(-Math.PI / 2);
    const heatHazeMat = new THREE.MeshBasicMaterial({
      color: 0x0b0f17,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const heatHazeMesh = new THREE.Mesh(heatHazeGeo, heatHazeMat);
    heatHazeMesh.position.set(0, 0.02, 1.35);
    bikeRoot.add(heatHazeMesh);

    const bikeLeanGroup = new THREE.Group();
    bikeRoot.add(bikeLeanGroup);

    const bikePitchGroup = new THREE.Group();
    bikeLeanGroup.add(bikePitchGroup);

    // Translucent Cyan Personal-Best Ghost Bike for Time Attack
    const ghostRoot = new THREE.Group();
    ghostRoot.rotation.order = 'YXZ';
    ghostRoot.visible = false;
    scene.add(ghostRoot);
    const ghostMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.34,
      wireframe: false,
      depthWrite: false,
    });
    const ghostHull = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.72, 1.75), ghostMat);
    ghostHull.position.set(0, 0.72, -0.65);
    const ghostWheelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.14, 12);
    ghostWheelGeo.rotateZ(Math.PI / 2);
    const ghostRearWheel = new THREE.Mesh(ghostWheelGeo, ghostMat);
    ghostRearWheel.position.set(0, 0.32, 0);
    const ghostFrontWheel = new THREE.Mesh(ghostWheelGeo, ghostMat);
    ghostFrontWheel.position.set(0, 0.32, -1.36);
    ghostRoot.add(ghostHull, ghostRearWheel, ghostFrontWheel);

    const headlightSpot = new THREE.SpotLight(0xeef6ff, 1.5, 110, Math.PI / 5.2, 0.45, 1.2);
    headlightSpot.position.set(0, 0.9, -1.25);
    const headlightTarget = new THREE.Object3D();
    headlightTarget.position.set(0, 0.1, -34);
    bikePitchGroup.add(headlightSpot, headlightTarget);
    headlightSpot.target = headlightTarget;

    const beamConeGeo = new THREE.ConeGeometry(2.6, 22, 18, 1, true);
    beamConeGeo.translate(0, -11, 0);
    beamConeGeo.rotateX(Math.PI / 2);
    const beamConeMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const beamConeMesh = new THREE.Mesh(beamConeGeo, beamConeMat);
    beamConeMesh.position.set(0, 0.86, -1.32);
    beamConeMesh.rotation.x = -0.04;
    bikePitchGroup.add(beamConeMesh);

    const exteriorHost = new THREE.Group();
    bikePitchGroup.add(exteriorHost);
    let activeBikeRig: BuiltBikeRig | null = null;
    let activeBikeExtraMats: THREE.Material[] = [];

    const rebuildExteriorBike = (engineId: string, exhaustId: string): void => {
      if (activeBikeRig) {
        exteriorHost.remove(activeBikeRig.root);
        activeBikeRig.dispose();
        activeBikeRig = null;
      }
      activeBikeExtraMats.forEach((m) => m.dispose());
      activeBikeExtraMats = [];

      activeBikeRig = buildStylizedBikeMesh(engineId, exhaustId, {
        toonGrad: placeholderToonGrad,
        inkOutlineMat: placeholderOutlineMat,
        textures,
      });
      activeBikeExtraMats = upgradeBikeRigToTruePbr(activeBikeRig);
      exteriorHost.add(activeBikeRig.root);
    };

    rebuildExteriorBike(configRef.current.preset.id, configRef.current.exhaust.id);

    // =========================================================================
    // FIRST-PERSON 3D PBR HANDLEBAR & CONSOLE COCKPIT RIG (Camera 1 POV)
    // =========================================================================
    const povCockpitGroup = new THREE.Group();
    povCockpitGroup.position.set(0, 1.0, -1.04);
    bikePitchGroup.add(povCockpitGroup);

    const povTankCrown = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.24, 0.42, 20, 1, false, 0, Math.PI),
      tankPaintPbrMat,
    );
    povTankCrown.rotation.z = Math.PI / 2;
    povTankCrown.rotation.y = Math.PI / 2;
    povTankCrown.position.set(0, -0.18, 0.22);
    povCockpitGroup.add(povTankCrown);

    const ktmShroudCueGroup = new THREE.Group();
    const ktmShroudTipGeo = new THREE.BoxGeometry(0.055, 0.12, 0.34);
    for (const side of [-1, 1] as const) {
      const tip = new THREE.Mesh(ktmShroudTipGeo, ktmVisorMat);
      tip.position.set(side * 0.26, -0.1, -0.04);
      tip.rotation.y = side * 0.16;
      ktmShroudCueGroup.add(tip);
    }
    povCockpitGroup.add(ktmShroudCueGroup);

    const tripleClamp = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.038, 0.11), cncMetalPbrMat);
    povCockpitGroup.add(tripleClamp);

    const forkCapGeo = new THREE.CylinderGeometry(0.029, 0.029, 0.03, 18);
    const leftForkCap = new THREE.Mesh<THREE.CylinderGeometry, THREE.Material>(
      forkCapGeo,
      tankPaintPbrMat,
    );
    leftForkCap.position.set(-0.125, 0.024, 0);
    const rightForkCap = new THREE.Mesh<THREE.CylinderGeometry, THREE.Material>(
      forkCapGeo,
      tankPaintPbrMat,
    );
    rightForkCap.position.set(0.125, 0.024, 0);
    povCockpitGroup.add(leftForkCap, rightForkCap);

    const handlebarCenter = new THREE.Mesh(
      new THREE.CylinderGeometry(0.017, 0.017, 0.24, 16),
      darkAnodizedPbrMat,
    );
    handlebarCenter.rotation.z = Math.PI / 2;
    handlebarCenter.position.set(0, 0.035, 0.03);

    const leftBar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.013, 0.016, 0.32, 16),
      darkAnodizedPbrMat,
    );
    leftBar.rotation.z = Math.PI / 2 + 0.08;
    leftBar.rotation.y = 0.12;
    leftBar.position.set(-0.24, 0.022, 0.048);

    const rightBar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.016, 0.013, 0.32, 16),
      darkAnodizedPbrMat,
    );
    rightBar.rotation.z = Math.PI / 2 - 0.08;
    rightBar.rotation.y = -0.12;
    rightBar.position.set(0.24, 0.022, 0.048);
    povCockpitGroup.add(handlebarCenter, leftBar, rightBar);

    const reCrossBraceGroup = new THREE.Group();
    const braceBar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.008, 0.008, 0.36, 12),
      chromePbrMat,
    );
    braceBar.rotation.z = Math.PI / 2;
    braceBar.position.set(0, 0.064, 0.025);
    const bracePad = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022, 0.022, 0.18, 14),
      rubberGripMat,
    );
    bracePad.rotation.z = Math.PI / 2;
    bracePad.position.set(0, 0.064, 0.025);
    reCrossBraceGroup.add(braceBar, bracePad);
    povCockpitGroup.add(reCrossBraceGroup);

    const gripGeo = new THREE.CylinderGeometry(0.021, 0.021, 0.16, 16);
    gripGeo.rotateZ(Math.PI / 2);
    const leftGrip = new THREE.Mesh(gripGeo, rubberGripMat);
    leftGrip.position.set(-0.32, 0.018, 0.056);
    povCockpitGroup.add(leftGrip);

    const clutchLeverPivot = new THREE.Group();
    clutchLeverPivot.position.set(-0.22, 0.024, 0.015);
    const clutchLeverMesh = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.012, 0.016), cncMetalPbrMat);
    clutchLeverMesh.position.set(-0.08, 0, -0.032);
    clutchLeverPivot.add(clutchLeverMesh);
    povCockpitGroup.add(clutchLeverPivot);

    const throttleGripGroup = new THREE.Group();
    throttleGripGroup.position.set(0.32, 0.018, 0.056);
    const rightGrip = new THREE.Mesh(gripGeo, rubberGripMat);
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
    const brakeLeverMesh = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.012, 0.016), cncMetalPbrMat);
    brakeLeverMesh.position.set(0.08, 0, -0.032);
    brakeLeverPivot.add(brakeLeverMesh);
    povCockpitGroup.add(brakeLeverPivot);

    const fluidCupMat = new THREE.MeshPhysicalMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.72,
      roughness: 0.14,
      metalness: 0.1,
      clearcoat: 0.9,
    });
    const fluidCup = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.02, 0.044, 14), fluidCupMat);
    fluidCup.position.set(0.185, 0.072, -0.01);
    const fluidCap = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.01, 14), darkAnodizedPbrMat);
    fluidCap.position.set(0.185, 0.096, -0.01);
    povCockpitGroup.add(fluidCup, fluidCap);

    const stalkMirrorsGroup = new THREE.Group();
    const stalkGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.13, 10);
    const mirrorHousingGeo = new THREE.CylinderGeometry(0.052, 0.048, 0.016, 22);
    mirrorHousingGeo.rotateX(Math.PI / 2);
    const mirrorBezelGeo = new THREE.TorusGeometry(0.048, 0.004, 10, 24);
    const mirrorGlassGeo = new THREE.CircleGeometry(0.046, 22);
    for (const side of [-1, 1] as const) {
      const stalk = new THREE.Mesh(stalkGeo, chromePbrMat);
      stalk.position.set(side * 0.25, 0.09, 0.02);
      stalk.rotation.z = -side * 0.28;
      const housing = new THREE.Mesh(mirrorHousingGeo, chromePbrMat);
      housing.position.set(side * 0.29, 0.155, 0.018);
      const bezel = new THREE.Mesh(mirrorBezelGeo, chromePbrMat);
      bezel.position.set(side * 0.29, 0.155, 0.026);
      const glass = new THREE.Mesh(mirrorGlassGeo, recessedMirrorGlassMat);
      glass.position.set(side * 0.29, 0.155, 0.025);
      stalkMirrorsGroup.add(stalk, housing, bezel, glass);
    }
    povCockpitGroup.add(stalkMirrorsGroup);

    const barEndMirrorsGroup = new THREE.Group();
    for (const side of [-1, 1] as const) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.08, 0.015), darkAnodizedPbrMat);
      arm.position.set(side * 0.415, 0.055, 0.055);
      const housing = new THREE.Mesh(mirrorHousingGeo, carbonPbrMat);
      housing.position.set(side * 0.445, 0.105, 0.048);
      const bezel = new THREE.Mesh(mirrorBezelGeo, darkAnodizedPbrMat);
      bezel.position.set(side * 0.445, 0.105, 0.056);
      const glass = new THREE.Mesh(mirrorGlassGeo, recessedMirrorGlassMat);
      glass.position.set(side * 0.445, 0.105, 0.055);
      barEndMirrorsGroup.add(arm, housing, bezel, glass);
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

    const roundCupGeo = new THREE.CylinderGeometry(0.072, 0.064, 0.046, 26);
    roundCupGeo.rotateX(Math.PI / 2);
    const roundFaceGeo = new THREE.CircleGeometry(0.066, 28);

    const cb350Housing = new THREE.Group();
    cb350Housing.position.set(0, 0.132, -0.062);
    cb350Housing.rotation.x = -0.34;
    const cb350Cup = new THREE.Mesh(roundCupGeo, chromePbrMat);
    const cb350Face = new THREE.Mesh(roundFaceGeo, roundPrimaryScreenMat);
    cb350Face.position.z = 0.025;
    cb350Housing.add(cb350Cup, cb350Face);
    povCockpitGroup.add(cb350Housing);

    const roninHousing = new THREE.Group();
    roninHousing.position.set(-0.085, 0.132, -0.056);
    roninHousing.rotation.x = -0.34;
    roninHousing.rotation.y = 0.1;
    const roninCup = new THREE.Mesh(roundCupGeo, darkAnodizedPbrMat);
    const roninFace = new THREE.Mesh(roundFaceGeo, roundPrimaryScreenMat);
    roninFace.position.z = 0.025;
    roninHousing.add(roninCup, roninFace);
    povCockpitGroup.add(roninHousing);

    const ktmHousing = new THREE.Group();
    ktmHousing.position.set(0, 0.132, -0.06);
    ktmHousing.rotation.x = -0.34;
    const ktmBezel = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.138, 0.024), darkAnodizedPbrMat);
    const ktmVisor = new THREE.Mesh(new THREE.BoxGeometry(0.275, 0.02, 0.048), ktmVisorMat);
    ktmVisor.position.set(0, 0.074, -0.008);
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
    const reLeftCup = new THREE.Mesh(roundCupGeo, chromePbrMat);
    const reLeftFace = new THREE.Mesh(roundFaceGeo, roundPrimaryScreenMat);
    reLeftFace.position.z = 0.025;
    reLeftPod.add(reLeftCup, reLeftFace);
    const reRightPod = new THREE.Group();
    reRightPod.position.set(0.076, 0, 0);
    reRightPod.rotation.y = -0.08;
    const reRightCup = new THREE.Mesh(roundCupGeo, chromePbrMat);
    const reRightFace = new THREE.Mesh(roundFaceGeo, roundSecondaryScreenMat);
    reRightFace.position.z = 0.025;
    reRightPod.add(reRightCup, reRightFace);
    reTwinHousing.add(reLeftPod, reRightPod);
    povCockpitGroup.add(reTwinHousing);

    const z900Housing = new THREE.Group();
    z900Housing.position.set(0, 0.128, -0.058);
    z900Housing.rotation.x = -0.34;
    const z900Bezel = new THREE.Mesh(new THREE.BoxGeometry(0.235, 0.126, 0.022), carbonPbrMat);
    const sugomiCowl = new THREE.Mesh(new THREE.ConeGeometry(0.145, 0.085, 4), sugomiCoverMat);
    sugomiCowl.rotation.y = Math.PI / 4;
    sugomiCowl.position.set(0, 0.09, -0.012);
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

    // 8. Highway Traffic Pool & Smooth Extruded Kerala Vehicle Pool (14 slots)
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
      const built = buildTrafficVehicleMesh(archetype, livery, contactShadowTex);
      built.root.visible = false;
      trafficGroup.add(built.root);
      trafficMeshes[slotIdx] = built;
      return built;
    };

    // 9. Twin Tire-Scrub Ribbons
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
    const scrubPitch = new Float32Array(TIRE_SCRUB_COUNT);
    let scrubCursor = 0;
    let scrubSpawnAccum = 0;

    // 10. Monsoon Downpour GPU Instanced Rain Streaks + Drifting Mountain Mist Banks
    const rainGeo = new THREE.BoxGeometry(0.012, 0.72, 0.012);
    const rainMat = new THREE.MeshBasicMaterial({
      color: 0xbae6fd,
      transparent: true,
      opacity: 0.48,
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

    const mistGroup = new THREE.Group();
    const mistGeo = new THREE.PlaneGeometry(24, 6.5);
    const mistMat = new THREE.MeshBasicMaterial({
      color: 0xe2e8f0,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mistPlanes: THREE.Mesh[] = [];
    for (let m = 0; m < 6; m++) {
      const mp = new THREE.Mesh(mistGeo, mistMat);
      mp.position.set((m % 2 === 0 ? -1 : 1) * (10 + m * 3), 2.4 + (m % 3) * 1.4, -36 - m * 28);
      mistGroup.add(mp);
      mistPlanes.push(mp);
    }
    scene.add(mistGroup);

    // 11. Rear Tire Slip Smoke Particles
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

    // 12. Web Audio Curb Thrum + Doppler Near-Miss Whoosh + Dual-Tone Horn
    const roadAudio = createRoadEffectsAudio();
    hornAudioTriggerRef.current = () => {
      roadAudio.triggerMotorcycleHorn();
    };

    // 13. Native Three.js HDR Bloom + ACES OutputPass Pipeline
    const rtWidth = Math.max(1, Math.floor(width * maxDpr));
    const rtHeight = Math.max(1, Math.floor(height * maxDpr));
    const composerRenderTarget = new THREE.WebGLRenderTarget(rtWidth, rtHeight, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      depthBuffer: true,
    });
    const composer = new EffectComposer(renderer, composerRenderTarget);
    composer.setPixelRatio(maxDpr);
    composer.setSize(width, height);

    const renderPass = new RenderPass(scene, camera);
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.42,
      0.55,
      0.86,
    );
    const outputPass = new OutputPass();

    composer.addPass(renderPass);
    composer.addPass(bloomPass);
    composer.addPass(outputPass);

    let useBloomComposer = true;
    let verifiedUltraFrame = false;
    const pixelProbe = new Uint8Array(4);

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
          // Ignore
        }
      }
    };
    domEl.addEventListener('pointerdown', onPointerDown);
    domEl.addEventListener('pointermove', onPointerMove);
    domEl.addEventListener('pointerup', onPointerUp);
    domEl.addEventListener('pointercancel', onPointerUp);

    const resizeRenderer = () => {
      const w = container.clientWidth || window.innerWidth || 920;
      const h = container.clientHeight || window.innerHeight || 430;
      if (w <= 0 || h <= 0) return;
      const dpr =
        configRef.current.graphicsQuality === 'ultra'
          ? Math.min(window.devicePixelRatio || 1, 2)
          : 1;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(dpr);
      renderer.setSize(w, h);
      composer.setPixelRatio(dpr);
      composer.setSize(w, h);
      bloomPass.resolution.set(w, h);
      if (speedFxCanvasRef.current) {
        speedFxCanvasRef.current.width = w;
        speedFxCanvasRef.current.height = h;
      }
    };
    const resizeObserver = new ResizeObserver(resizeRenderer);
    resizeObserver.observe(container);
    window.addEventListener('resize', resizeRenderer);
    if (speedFxCanvasRef.current) {
      speedFxCanvasRef.current.width = width;
      speedFxCanvasRef.current.height = height;
    }

    const SPLINE_SAMPLES = 78;
    const SPLINE_STEP_M = 3.2;
    const SPLINE_BEHIND = 9;
    const spX = new Float32Array(SPLINE_SAMPLES);
    const spY = new Float32Array(SPLINE_SAMPLES);
    const spZ = new Float32Array(SPLINE_SAMPLES);
    const spYaw = new Float32Array(SPLINE_SAMPLES);
    const spPitch = new Float32Array(SPLINE_SAMPLES);

    const sampleSplineAtRelDist = (
      relDistM: number,
      lateralM: number,
      outPos: THREE.Vector3,
      outPose: SplineSamplePose,
    ): void => {
      const fIdx = SPLINE_BEHIND + relDistM / SPLINE_STEP_M;
      const clamped = Math.max(0, Math.min(SPLINE_SAMPLES - 1.001, fIdx));
      const i0 = Math.floor(clamped);
      const frac = clamped - i0;
      const cx = spX[i0] + (spX[i0 + 1] - spX[i0]) * frac;
      const cy = spY[i0] + (spY[i0 + 1] - spY[i0]) * frac;
      const cz = spZ[i0] + (spZ[i0 + 1] - spZ[i0]) * frac;
      const yaw = spYaw[i0] + (spYaw[i0 + 1] - spYaw[i0]) * frac;
      const pitch = spPitch[i0] + (spPitch[i0 + 1] - spPitch[i0]) * frac;
      const rightX = Math.cos(yaw);
      const rightZ = Math.sin(yaw);
      outPos.set(cx + rightX * lateralM, cy, cz + rightZ * lateralM);
      outPose.yaw = yaw;
      outPose.pitch = pitch;
    };

    // Pass 5: Cut-Up Score Attack & 2km Time Attack + Ghost Bike State
    let cutUpScore = 0;
    let cutUpCombo = 0;
    let cutUpTimeLeftSec = CUT_UP_DURATION_SEC;
    let cutUpScrapes = 0;
    let cutUpFinished = false;

    let timeAttackElapsedSec = 0;
    let timeAttackFinished = false;
    let recordingGhost: GhostFrame[] = [];
    let ghostSampleAccumSec = 0;
    let activeGhostRun: GhostFrame[] | null = loadGhostRun(configRef.current.routeId);
    let lastGhostRoute: RoadRouteId = configRef.current.routeId;

    const resetGameRun = (): void => {
      const fresh = createInitialChassisState();
      liveRefs.chassisRef.current = fresh;
      liveRefs.speedMpsRef.current = 0;
      liveRefs.lockedThrottleRef.current = 0;
      trafficController.reset(trafficModeRef.current);

      cutUpScore = 0;
      cutUpCombo = 0;
      cutUpTimeLeftSec = CUT_UP_DURATION_SEC;
      cutUpScrapes = 0;
      cutUpFinished = false;

      timeAttackElapsedSec = 0;
      timeAttackFinished = false;
      recordingGhost = [];
      ghostSampleAccumSec = 0;
      activeGhostRun = loadGhostRun(configRef.current.routeId);

      if (scorecardOverlayRef.current) {
        scorecardOverlayRef.current.style.display = 'none';
      }
    };

    restartActionRef.current = resetGameRun;

    const chasePos = new THREE.Vector3(0, 1.35, 2.35);
    let chaseVelX = 0;
    let chaseShiftKickZ = 0;
    const vehPosScratch = new THREE.Vector3();
    const poseScratch: SplineSamplePose = { yaw: 0, pitch: 0 };
    const dummy = new THREE.Object3D();
    dummy.rotation.order = 'YXZ';

    let rafId = 0;
    let lastDashUpdateMs = 0;
    let lastPbDomUpdateMs = 0;
    let lastPbSaveMs = performance.now();
    let lastFrameMs = performance.now();
    let lastExhaustId = configRef.current.exhaust.id;
    let lastPresetId = '';
    let lastRouteForSign: RoadRouteId = configRef.current.routeId;
    let lastFlameTs = -1;
    let flameAlternateIdx = 0;
    let lastWeather: WeatherPreset | null = null;
    let lastQuality: GraphicsQuality | null = null;
    let lastSeenPerfectShiftSeq = getSharedRevLimiterState().perfectShiftSeq;
    let perfectShiftFovTimerSec = 0;
    let nearMissToastTimerSec = 0;
    let pbDirty = false;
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
        highBeamOn: curHighBeam,
        graphicsQuality: curQuality,
        gearIndex: curGear,
        manualInclinePct: manIncline,
      } = configRef.current;

      if (lastGhostRoute !== rId) {
        lastGhostRoute = rId;
        activeGhostRun = loadGhostRun(rId);
      }

      const curGameMode = gameModeRef.current;
      const curWeather = atmosphereRef.current;
      const isSunset = curWeather === 'golden-dusk';
      const isMidnight = curWeather === 'night-touge';
      const isMonsoon = curWeather === 'monsoon-wet';

      domEl.style.cursor =
        cam === 'orbit' ? (orbitRef.current.dragging ? 'grabbing' : 'grab') : 'default';

      if (lastQuality !== curQuality) {
        lastQuality = curQuality;
        const targetDpr = curQuality === 'ultra' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
        renderer.setPixelRatio(targetDpr);
        renderer.shadowMap.enabled = curQuality === 'ultra';
        sunLight.castShadow = curQuality === 'ultra';
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.12;

        const w = container.clientWidth || window.innerWidth || 920;
        const h = container.clientHeight || window.innerHeight || 430;
        if (w > 0 && h > 0) {
          renderer.setSize(w, h);
          composer.setPixelRatio(targetDpr);
          composer.setSize(w, h);
          bloomPass.resolution.set(w, h);
        }
        if (curQuality === 'ultra') {
          verifiedUltraFrame = false;
        }
      }

      if (lastRouteForSign !== rId) {
        lastRouteForSign = rId;
        const nextTex = createHighwaySignTexture(rId);
        gantryBoardMat.map = nextTex;
        gantryBoardMat.emissiveMap = nextTex;
        gantryBoardMat.needsUpdate = true;
        activeSignTex.dispose();
        activeSignTex = nextTex;
      }

      if (lastPresetId !== p.id || lastExhaustId !== ex.id) {
        const bikeChanged = lastPresetId !== p.id;
        lastPresetId = p.id;
        lastExhaustId = ex.id;
        rebuildExteriorBike(p.id, ex.id);

        if (bikeChanged) {
          tankPaintPbrMat.color.setHex(getBikeTankColorHex(p.id));
          cb350Housing.visible = p.id === 'cb350-single';
          roninHousing.visible = p.id === 'ronin-225-single';
          ktmHousing.visible = p.id === 'duke-390-single';
          reTwinHousing.visible = p.id === 'interceptor-650-twin';
          z900Housing.visible = p.id === 'z900-inline4';

          ktmShroudCueGroup.visible = p.id === 'duke-390-single';
          reCrossBraceGroup.visible = p.id === 'interceptor-650-twin';
          barEndMirrorsGroup.visible = p.id === 'z900-inline4';
          stalkMirrorsGroup.visible = p.id !== 'z900-inline4';

          const capMat: THREE.Material =
            p.id === 'ronin-225-single' ? goldForkCapMat : tankPaintPbrMat;
          leftForkCap.material = capMat;
          rightForkCap.material = capMat;

          const barMat =
            p.id === 'cb350-single' || p.id === 'interceptor-650-twin'
              ? chromePbrMat
              : darkAnodizedPbrMat;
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

      if (ch.surfaceDragDecelMps2 > 0 && liveRefs.speedMpsRef.current > 0.5) {
        liveRefs.speedMpsRef.current = Math.max(
          0,
          liveRefs.speedMpsRef.current - ch.surfaceDragDecelMps2 * dt,
        );
      }

      hornFlashTimerRef.current = Math.max(0, hornFlashTimerRef.current - dt);
      const hornFlashActive = hornFlashTimerRef.current > 0;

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
        if (curGameMode === 'cut-up' && !cutUpFinished) {
          cutUpCombo += 1;
          cutUpScore += Math.round(250 * Math.max(1, cutUpCombo));
        }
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
        if (curGameMode === 'cut-up' && !cutUpFinished) {
          cutUpCombo = 0;
          cutUpScrapes += 1;
          if (cutUpScrapes >= MAX_SCRAPES_CUT_UP) {
            cutUpFinished = true;
          }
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

      // Step Cut-Up Score Attack & 2km Time Attack + Ghost recording
      const pb = personalBestsRef.current;
      if (curGameMode === 'cut-up' && !cutUpFinished) {
        if (ch.distanceM > 5 || curSpeedKph > 12) {
          cutUpTimeLeftSec = Math.max(0, cutUpTimeLeftSec - dt);
        }
        if (curSpeedKph > 95) {
          const speedPts = ((curSpeedKph - 95) * 4.5 + (trafficOut.inSlipstream ? 120 : 0) + (ch.frontWheelOffGround ? 90 : 0)) *
            Math.max(1, 1 + cutUpCombo * 0.25) *
            dt;
          cutUpScore += speedPts;
        }
        const roundedScore = Math.round(cutUpScore);
        if (roundedScore > pb.bestCutUpScore) {
          pb.bestCutUpScore = roundedScore;
          pbDirty = true;
        }
        if (cutUpTimeLeftSec <= 0) {
          cutUpFinished = true;
        }
      } else if (curGameMode === 'time-attack' && !timeAttackFinished) {
        if (ch.distanceM > 1 || curSpeedKph > 8) {
          timeAttackElapsedSec += dt;
          ghostSampleAccumSec += dt;
          if (ghostSampleAccumSec >= 0.1) {
            ghostSampleAccumSec = 0;
            recordingGhost.push({
              d: ch.distanceM,
              lat: lateralOffsetM,
              lean: ch.leanAngleDeg,
              pitch: ch.pitchAngleDeg,
              t: Number(timeAttackElapsedSec.toFixed(2)),
            });
          }
        }
        if (ch.distanceM >= TIME_ATTACK_TARGET_M) {
          timeAttackFinished = true;
          const finalSec = Number(timeAttackElapsedSec.toFixed(2));
          const prevBest = pb.bestTimeAttackSecByRoute[rId];
          if (prevBest === undefined || finalSec < prevBest) {
            pb.bestTimeAttackSecByRoute[rId] = finalSec;
            pbDirty = true;
            if (recordingGhost.length >= 2) {
              saveGhostRun(rId, recordingGhost);
              activeGhostRun = recordingGhost.slice();
            }
          }
        }
      }

      const wetGripScrubWarning =
        isMonsoon && Math.abs(ch.leanAngleDeg) > 40 && curThrottle > 0.72 && curSpeedKph > 45;

      let slapbackMix = rId === 'western-ghats' ? 0.14 : 0;
      let slapbackPan = rId === 'western-ghats' ? -0.65 : 0;
      for (let i = 0; i < MAX_TRAFFIC_VEHICLES; i++) {
        const v = trafficOut.vehicles[i];
        if (!v.active) continue;
        if (v.archetype !== 'bus' && v.archetype !== 'lorry') continue;
        const relD = Math.abs(v.distanceM - ch.distanceM);
        const halfL = v.lengthM * 0.5;
        const latDiff = v.lateralM - lateralOffsetM;
        if (relD < halfL + 3.5 && Math.abs(latDiff) < 4.4) {
          slapbackMix = 0.18;
          slapbackPan = latDiff >= 0 ? 0.75 : -0.75;
          break;
        }
      }
      setEnvironmentalAcousticsState({
        slapbackMix,
        slapbackPan,
        monsoonRainActive: isMonsoon,
      });

      if (curSpeedKph > pb.topSpeedKph) {
        pb.topSpeedKph = curSpeedKph;
        pbDirty = true;
      }
      if (
        ch.time0To100Sec !== null &&
        (pb.best0To100Sec === null || ch.time0To100Sec < pb.best0To100Sec)
      ) {
        pb.best0To100Sec = ch.time0To100Sec;
        pbDirty = true;
      }
      if (trafficOut.flowMultiplier > pb.bestFlowStreak && trafficOut.nearMissCount > 0) {
        pb.bestFlowStreak = trafficOut.flowMultiplier;
        pbDirty = true;
      }
      if (curSpeedMps > 0.2) {
        pb.totalDistanceKm += (curSpeedMps * dt) / 1000;
        pbDirty = true;
      }
      if (now - lastPbDomUpdateMs >= 220) {
        lastPbDomUpdateMs = now;
        if (pbTopSpeedRef.current) {
          pbTopSpeedRef.current.textContent = `${pb.topSpeedKph.toFixed(0)} km/h`;
        }
        if (pbZeroHundredRef.current) {
          pbZeroHundredRef.current.textContent =
            pb.best0To100Sec !== null ? `${pb.best0To100Sec.toFixed(2)}s` : '—';
        }
        if (pbFlowRef.current) {
          pbFlowRef.current.textContent = pb.bestFlowStreak > 0 ? `x${pb.bestFlowStreak}` : '—';
        }
        if (pbDistRef.current) {
          pbDistRef.current.textContent = `${pb.totalDistanceKm.toFixed(2)} km`;
        }
        if (pbDirty && now - lastPbSaveMs >= 2000) {
          lastPbSaveMs = now;
          pbDirty = false;
          savePersonalBests(pb);
        }
      }

      const sharedLimiter = getSharedRevLimiterState();
      if (sharedLimiter.perfectShiftSeq !== lastSeenPerfectShiftSeq) {
        lastSeenPerfectShiftSeq = sharedLimiter.perfectShiftSeq;
        perfectShiftFovTimerSec = PERFECT_SHIFT_FOV_PUNCH_SEC;
        chaseShiftKickZ = 0.28;
      }
      perfectShiftFovTimerSec = Math.max(0, perfectShiftFovTimerSec - dt);
      chaseShiftKickZ *= Math.exp(-dt * 7.5);

      const routeSample = getRouteSampleAtDistance(rId, ch.distanceM, manIncline);

      if (lastWeather !== curWeather) {
        lastWeather = curWeather;
        track.setWeather(curWeather);
        skyDomeMat.map = isMidnight
          ? skyTexMidnight
          : isMonsoon
            ? skyTexMonsoon
            : skyTexSunset;
        skyDomeMat.needsUpdate = true;

        const nextEnvRt = buildProceduralPmremEnv(pmremGenerator, curWeather);
        scene.environment = nextEnvRt.texture;
        currentEnvRt?.dispose();
        currentEnvRt = nextEnvRt;

        for (const mat of asphaltMats) {
          if (isMonsoon) {
            mat.roughness = 0.14;
            mat.metalness = 0.44;
            mat.bumpScale = 0.015;
            mat.envMapIntensity = 1.45;
          } else if (isMidnight) {
            mat.roughness = 0.72;
            mat.metalness = 0.14;
            mat.bumpScale = 0.038;
            mat.envMapIntensity = 0.75;
          } else {
            mat.roughness = 0.85;
            mat.metalness = 0.08;
            mat.bumpScale = 0.038;
            mat.envMapIntensity = 0.7;
          }
          mat.needsUpdate = true;
        }
      }

      parallaxRidgeGroup.position.set(
        -ch.roadCurvature * 14,
        -2,
        (ch.distanceM * 0.18) % 64,
      );
      ridgeNearMat.color.setHex(
        isMidnight
          ? 0x050912
          : isMonsoon
            ? 0x0f1d28
            : rId === 'munnar-gap'
              ? 0x133824
              : 0x1e2234,
      );
      ridgeFarMat.color.setHex(
        isMidnight
          ? 0x03060c
          : isMonsoon
            ? 0x0a141d
            : rId === 'munnar-gap'
              ? 0x0e2a1d
              : 0x16182c,
      );

      const showMist = (rId === 'munnar-gap' || isMonsoon) && !isMidnight;
      mistGroup.visible = showMist;
      if (showMist) {
        mistMat.opacity = isMonsoon ? 0.18 : 0.13;
        for (let m = 0; m < mistPlanes.length; m++) {
          const mp = mistPlanes[m];
          const drift = Math.sin(tSec * 0.35 + m * 1.4) * 5.5;
          mp.position.x = (m % 2 === 0 ? -9 : 9) + drift;
        }
      }

      seaSunReflectMesh.visible = isSunset && rId === 'malabar-nh66';
      if (seaSunReflectMesh.visible) {
        seaSunReflectMat.opacity = 0.28 + 0.08 * Math.sin(tSec * 2.4);
      }

      const highBeamBoostActive = curHighBeam || hornFlashActive;
      const highBeamThrowMult = highBeamBoostActive ? 1.8 : 1.0;

      if (isMidnight) {
        (scene.background as THREE.Color).setHex(0x02040a);
        fog.color.setHex(0x050912);
        fog.density = 0.0115;
        sunLight.intensity = 0.18;
        sunLight.color.setHex(0x64748b);
        hemiLight.intensity = 0.22;
        hemiLight.color.setHex(0x475569);
        rimLight.color.setHex(0xffa726);
        rimLight.intensity = 0.65;

        headlightSpot.intensity = highBeamBoostActive ? 64 : 32;
        headlightSpot.angle = highBeamBoostActive ? Math.PI / 4.0 : Math.PI / 5.4;
        headlightSpot.distance = 95 * highBeamThrowMult;
        headlightTarget.position.z = -32 * highBeamThrowMult;

        headlightBounceLight.intensity = highBeamBoostActive ? 18 : 10;
        headlightBounceLight.position.set(
          lateralOffsetM + Math.sin((-ch.leanAngleDeg * Math.PI) / 180) * 2.2,
          0.75,
          highBeamBoostActive ? -22 : -14,
        );

        beamConeMesh.visible = true;
        beamConeMesh.scale.set(
          highBeamBoostActive ? 1.25 : 1.0,
          highBeamBoostActive ? 1.25 : 1.0,
          highBeamThrowMult,
        );
        beamConeMat.opacity = highBeamBoostActive ? 0.16 : 0.095;
      } else if (isMonsoon) {
        (scene.background as THREE.Color).setHex(0x09111a);
        fog.color.setHex(0x13202e);
        fog.density = rId === 'munnar-gap' ? 0.0125 : 0.0105;
        sunLight.intensity = 1.05;
        sunLight.color.setHex(0x93c5fd);
        hemiLight.intensity = 0.68;
        hemiLight.color.setHex(0x93c5fd);
        rimLight.color.setHex(0x38bdf8);
        rimLight.intensity = 0.9;

        headlightSpot.intensity = highBeamBoostActive ? 36 : 16;
        headlightSpot.distance = 80 * highBeamThrowMult;
        headlightTarget.position.z = -28 * highBeamThrowMult;
        headlightBounceLight.intensity = highBeamBoostActive ? 11 : 5;
        headlightBounceLight.position.set(lateralOffsetM, 0.7, -14);

        beamConeMesh.visible = true;
        beamConeMesh.scale.set(1.0, 1.0, highBeamBoostActive ? 1.45 : 0.85);
        beamConeMat.opacity = highBeamBoostActive ? 0.1 : 0.045;
      } else {
        (scene.background as THREE.Color).setHex(
          rId === 'athirappilly-forest' ? 0x0b1f14 : 0x161224,
        );
        fog.color.setHex(
          rId === 'munnar-gap'
            ? 0x243b38
            : rId === 'athirappilly-forest'
              ? 0x163322
              : 0x3a1e24,
        );
        fog.density = rId === 'munnar-gap' ? 0.0095 : 0.0072;
        sunLight.intensity = rId === 'athirappilly-forest' ? 2.15 : 2.65;
        sunLight.color.setHex(rId === 'athirappilly-forest' ? 0xfde047 : 0xf59e0b);
        hemiLight.intensity = 0.96;
        hemiLight.color.setHex(0xfde68a);
        rimLight.color.setHex(0xfb923c);
        rimLight.intensity = 1.25;

        headlightSpot.intensity = highBeamBoostActive ? 28 : 7;
        headlightSpot.distance = 85 * highBeamThrowMult;
        headlightTarget.position.z = -34 * highBeamThrowMult;
        headlightBounceLight.intensity = hornFlashActive ? 12 : 0;
        headlightBounceLight.position.set(lateralOffsetM, 0.7, -16);

        beamConeMesh.visible = hornFlashActive;
        beamConeMesh.scale.set(1.0, 1.0, 1.3);
        beamConeMat.opacity = hornFlashActive ? 0.08 : 0;
      }

      track.update(ch.distanceM, rId, manIncline, tSec, curWeather);

      spX[SPLINE_BEHIND] = 0;
      spY[SPLINE_BEHIND] = 0;
      spZ[SPLINE_BEHIND] = 0;
      spYaw[SPLINE_BEHIND] = 0;
      spPitch[SPLINE_BEHIND] = Math.atan(routeSample.gradePct / 100);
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
          spPitch[i] = pitchR;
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
          spPitch[i] = pitchR;
        }
      }

      // 2km Time Attack Finish Archway placement
      const relFinishM = TIME_ATTACK_TARGET_M - ch.distanceM;
      if (curGameMode === 'time-attack' && relFinishM > -20 && relFinishM < 215) {
        finishArchGroup.visible = true;
        sampleSplineAtRelDist(relFinishM, 0, vehPosScratch, poseScratch);
        finishArchGroup.position.copy(vehPosScratch);
        finishArchGroup.rotation.set(poseScratch.pitch, -poseScratch.yaw, 0);
      } else {
        finishArchGroup.visible = false;
      }

      // Personal-Best 3D Ghost Bike placement in Time Attack
      if (curGameMode === 'time-attack' && activeGhostRun && activeGhostRun.length > 0 && cam !== 'pov') {
        let matchedFrame = activeGhostRun[0];
        for (let gf = 0; gf < activeGhostRun.length; gf++) {
          if (activeGhostRun[gf].t <= timeAttackElapsedSec) {
            matchedFrame = activeGhostRun[gf];
          } else {
            break;
          }
        }
        const ghostRelD = matchedFrame.d - ch.distanceM;
        if (Math.abs(ghostRelD) < 120) {
          ghostRoot.visible = true;
          sampleSplineAtRelDist(ghostRelD, matchedFrame.lat, vehPosScratch, poseScratch);
          ghostRoot.position.copy(vehPosScratch);
          ghostRoot.rotation.set(
            poseScratch.pitch + (matchedFrame.pitch * Math.PI) / 180,
            -poseScratch.yaw,
            (-matchedFrame.lean * Math.PI) / 180,
          );
        } else {
          ghostRoot.visible = false;
        }
      } else {
        ghostRoot.visible = false;
      }

      const firstGantryD =
        Math.floor(Math.max(0, ch.distanceM - 15) / GANTRY_INTERVAL_M) * GANTRY_INTERVAL_M +
        GANTRY_INTERVAL_M;
      for (let g = 0; g < GANTRY_COUNT; g++) {
        const dG = firstGantryD + g * GANTRY_INTERVAL_M;
        const relD = dG - ch.distanceM;
        const unit = gantryUnits[g];
        if (relD < -18 || relD > 215 || rId === 'athirappilly-forest') {
          unit.visible = false;
          continue;
        }
        unit.visible = true;
        sampleSplineAtRelDist(relD, 0, vehPosScratch, poseScratch);
        unit.position.copy(vehPosScratch);
        unit.rotation.set(poseScratch.pitch, -poseScratch.yaw, 0);
      }

      catEyeMat.emissiveIntensity = isMidnight ? 4.2 : isMonsoon ? 3.2 : 2.1;
      const studStepM = 6.5;
      const firstStudD = Math.floor(Math.max(0, ch.distanceM - 6) / studStepM) * studStepM;
      let studIdx = 0;
      for (let s = 0; s < 36 && studIdx + 2 < CATEYE_STUD_COUNT; s++) {
        const dS = firstStudD + s * studStepM;
        const relD = dS - ch.distanceM;
        if (relD < -8 || relD > 210) continue;
        const laneStudOffsets: readonly number[] = [-1.4, 1.1];
        for (const ox of laneStudOffsets) {
          sampleSplineAtRelDist(relD, ox, vehPosScratch, poseScratch);
          dummy.position.set(vehPosScratch.x, vehPosScratch.y + 0.024, vehPosScratch.z);
          dummy.rotation.set(poseScratch.pitch, -poseScratch.yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          catEyeInst.setMatrixAt(studIdx++, dummy.matrix);
        }
      }
      catEyeInst.count = studIdx;
      catEyeInst.instanceMatrix.needsUpdate = true;

      const showLamps = isMidnight || isMonsoon;
      lampPoleInst.visible = showLamps;
      lampArmInst.visible = showLamps;
      lampHeadInst.visible = showLamps;
      lampPoolInst.visible = showLamps;
      if (showLamps) {
        lampPoolMat.opacity = isMonsoon ? 0.24 : 0.17;
        const firstLampD =
          Math.floor(Math.max(0, ch.distanceM - 20) / STREETLAMP_INTERVAL_M) *
          STREETLAMP_INTERVAL_M;
        let lampIdx = 0;
        let nearestRelZ = 999;
        for (let k = 0; k < STREETLAMP_COUNT; k++) {
          const dLamp = firstLampD + k * STREETLAMP_INTERVAL_M;
          const relD = dLamp - ch.distanceM;
          if (relD < -22 || relD > 210) continue;

          const side = k % 2 === 0 ? -1 : 1;
          sampleSplineAtRelDist(relD, side * 5.3, vehPosScratch, poseScratch);

          dummy.position.set(vehPosScratch.x, vehPosScratch.y + 3.8, vehPosScratch.z);
          dummy.rotation.set(0, -poseScratch.yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          lampPoleInst.setMatrixAt(lampIdx, dummy.matrix);

          sampleSplineAtRelDist(relD, side * 4.0, vehPosScratch, poseScratch);
          dummy.position.set(vehPosScratch.x, vehPosScratch.y + 7.45, vehPosScratch.z);
          dummy.rotation.set(0, -poseScratch.yaw, 0);
          dummy.updateMatrix();
          lampArmInst.setMatrixAt(lampIdx, dummy.matrix);

          sampleSplineAtRelDist(relD, side * 2.8, vehPosScratch, poseScratch);
          dummy.position.set(vehPosScratch.x, vehPosScratch.y + 7.35, vehPosScratch.z);
          dummy.rotation.set(0, -poseScratch.yaw, 0);
          dummy.updateMatrix();
          lampHeadInst.setMatrixAt(lampIdx, dummy.matrix);

          sampleSplineAtRelDist(relD, side * 2.1, vehPosScratch, poseScratch);
          dummy.position.set(vehPosScratch.x, vehPosScratch.y + 0.025, vehPosScratch.z);
          dummy.rotation.set(poseScratch.pitch, -poseScratch.yaw, 0);
          dummy.scale.set(1, 1, isMonsoon ? 1.55 : 1.0);
          dummy.updateMatrix();
          lampPoolInst.setMatrixAt(lampIdx, dummy.matrix);

          if (Math.abs(relD) < Math.abs(nearestRelZ)) {
            nearestRelZ = relD;
            overheadLampPointLight.position.set(
              vehPosScratch.x,
              vehPosScratch.y + 7.0,
              vehPosScratch.z,
            );
          }

          lampIdx++;
        }
        lampPoleInst.count = lampIdx;
        lampArmInst.count = lampIdx;
        lampHeadInst.count = lampIdx;
        lampPoolInst.count = lampIdx;
        lampPoleInst.instanceMatrix.needsUpdate = true;
        lampArmInst.instanceMatrix.needsUpdate = true;
        lampHeadInst.instanceMatrix.needsUpdate = true;
        lampPoolInst.instanceMatrix.needsUpdate = true;

        const proximityFade = Math.max(0, 1 - Math.abs(nearestRelZ) / 24);
        overheadLampPointLight.intensity = proximityFade * (isMidnight ? 26 : 14);
      } else {
        overheadLampPointLight.intensity = 0;
      }

      const blinkerOn = Math.sin(tSec * Math.PI * 2 * 2.4) > 0;
      const headlightNightGlow = isMidnight ? 4.8 : isMonsoon ? 3.2 : 2.1;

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
        sampleSplineAtRelDist(relDistM, v.lateralM, vehPosScratch, poseScratch);
        slotMesh.root.position.copy(vehPosScratch);

        const alignedPitch = v.oncoming ? -poseScratch.pitch : poseScratch.pitch;
        slotMesh.root.rotation.set(
          alignedPitch,
          -poseScratch.yaw + (v.oncoming ? Math.PI : 0),
          0,
        );

        const wheelSpinDelta = (v.speedMps / 0.36) * dt;
        for (let wIdx = 0; wIdx < slotMesh.wheels.length; wIdx++) {
          slotMesh.wheels[wIdx].rotation.x -= wheelSpinDelta;
        }

        slotMesh.tailLightMat.emissiveIntensity = v.braking ? 5.2 : isMidnight ? 2.6 : 1.9;
        slotMesh.headlightMat.emissiveIntensity = v.oncoming ? headlightNightGlow : 1.1;
        slotMesh.leftBlinkerMat.emissiveIntensity =
          v.turnSignal === -1 && blinkerOn ? 4.6 : 0.12;
        slotMesh.rightBlinkerMat.emissiveIntensity =
          v.turnSignal === 1 && blinkerOn ? 4.6 : 0.12;

        const inHeadlightBeam =
          !v.oncoming &&
          relDistM > 3 &&
          relDistM < (highBeamBoostActive ? 58 : 34) &&
          Math.abs(v.lateralM - lateralOffsetM) < 3.0;
        slotMesh.bumperReflectMat.emissiveIntensity =
          inHeadlightBeam && (isMidnight || isMonsoon || hornFlashActive)
            ? (highBeamBoostActive ? 1.5 : 0.75) * Math.max(0.2, 1 - relDistM / 58)
            : 0;

        const showTrails = isMidnight && !v.oncoming;
        slotMesh.tailTrailLeft.visible = showTrails;
        slotMesh.tailTrailRight.visible = showTrails;
        if (showTrails) {
          const trailScaleZ =
            0.75 + (v.braking ? 0.55 : 0) + Math.min(0.9, Math.abs(curSpeedMps) * 0.025);
          slotMesh.tailTrailLeft.scale.set(1, 1, trailScaleZ);
          slotMesh.tailTrailRight.scale.set(1, 1, trailScaleZ);
          slotMesh.tailTrailMat.opacity = v.braking ? 0.48 : 0.28;
        }

        slotMesh.wetShimmerMesh.visible = isMonsoon;
        if (isMonsoon) {
          const shimmerPulse = 0.8 + 0.2 * Math.sin(tSec * 18 + i);
          if (v.turnSignal !== 0 && blinkerOn) {
            slotMesh.wetShimmerMat.color.setHex(0xf59e0b);
            slotMesh.wetShimmerMat.opacity = 0.34 * shimmerPulse;
          } else if (v.oncoming) {
            slotMesh.wetShimmerMat.color.setHex(0xe0f2fe);
            slotMesh.wetShimmerMat.opacity = 0.3 * shimmerPulse;
          } else {
            slotMesh.wetShimmerMat.color.setHex(0xef4444);
            slotMesh.wetShimmerMat.opacity = (v.braking ? 0.42 : 0.22) * shimmerPulse;
          }
        }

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
        activeBikeRig.headlightMaterial.emissiveIntensity = highBeamBoostActive ? 5.2 : 2.2;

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

      const roadPitchUnderBikeRad = Math.atan(routeSample.gradePct / 100);
      const turnInYawRad = (-ch.yawAngleDeg * Math.PI) / 180;
      bikeRoot.position.set(lateralOffsetM, 0, 0);
      bikeRoot.rotation.set(roadPitchUnderBikeRad, turnInYawRad, 0);
      bikeLeanGroup.rotation.z = (-ch.leanAngleDeg * Math.PI) / 180;
      bikePitchGroup.rotation.x = (ch.pitchAngleDeg * Math.PI) / 180;

      bikeContactShadow.position.x = Math.sin((ch.leanAngleDeg * Math.PI) / 180) * 0.16;
      bikeContactMat.opacity = ch.frontWheelOffGround ? 0.62 : 0.92;
      heatHazeMat.opacity =
        Math.abs(curSpeedKph) > 90 && cam !== 'pov'
          ? Math.min(0.28, ((Math.abs(curSpeedKph) - 90) / 110) * 0.28)
          : 0;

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

      rainInst.visible = isMonsoon;
      if (isMonsoon) {
        const rainPitchTilt = Math.min(1.25, 0.14 + Math.abs(curSpeedMps) * 0.034);
        const dropSpeedZ = Math.max(12, Math.abs(curSpeedMps) * 1.2);
        for (let i = 0; i < RAIN_COUNT; i++) {
          const i3 = i * 3;
          rainPos[i3 + 1] -= 21 * dt;
          rainPos[i3 + 2] += dropSpeedZ * dt;
          if (rainPos[i3 + 1] < 0 || rainPos[i3 + 2] > 4) {
            rainPos[i3] = lateralOffsetM + (Math.random() - 0.5) * 18;
            rainPos[i3 + 1] = 5 + Math.random() * 5;
            rainPos[i3 + 2] = -2 - Math.random() * 34;
          }
          dummy.position.set(rainPos[i3], rainPos[i3 + 1], rainPos[i3 + 2]);
          dummy.rotation.set(rainPitchTilt, 0, 0);
          dummy.scale.set(1, 1 + rainPitchTilt * 0.75, 1);
          dummy.updateMatrix();
          rainInst.setMatrixAt(i, dummy.matrix);
        }
        rainInst.instanceMatrix.needsUpdate = true;
      }

      const emitSmoke =
        (ch.rearWheelSpinning || ch.rearWheelHop || wetGripScrubWarning) && cam !== 'pov';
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

      const scrubLeanThresholdDeg = isMonsoon ? 30 : 34;
      const showScrubs = (cam === 'side' || cam === 'chase') && Math.abs(curSpeedKph) > 25;
      scrubInst.visible = showScrubs;
      if (showScrubs && Math.abs(ch.leanAngleDeg) > scrubLeanThresholdDeg) {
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
          scrubPitch[rIdx] = roadPitchUnderBikeRad;

          const fIdx = scrubCursor % TIRE_SCRUB_COUNT;
          scrubCursor++;
          scrubLife[fIdx] = 0.85;
          scrubPos[fIdx * 3] = lateralOffsetM + leanSideOffset;
          scrubPos[fIdx * 3 + 1] = 0.016 + Math.sin(roadPitchUnderBikeRad) * 1.32;
          scrubPos[fIdx * 3 + 2] = -1.32;
          scrubPitch[fIdx] = roadPitchUnderBikeRad;
        }
      }

      let activeScrubs = 0;
      for (let i = 0; i < TIRE_SCRUB_COUNT; i++) {
        if (scrubLife[i] > 0.02) {
          scrubLife[i] = Math.max(0, scrubLife[i] - dt * 1.45);
          const stepZ = Math.max(4, Math.abs(curSpeedMps)) * dt;
          scrubPos[i * 3 + 2] += stepZ;
          scrubPos[i * 3 + 1] -= Math.sin(scrubPitch[i]) * stepZ;
          dummy.position.set(scrubPos[i * 3], scrubPos[i * 3 + 1], scrubPos[i * 3 + 2]);
          dummy.rotation.set(scrubPitch[i], 0, 0);
          dummy.scale.set(0.85 + (1 - scrubLife[i]) * 0.35, 1, 0.7 + scrubLife[i] * 0.65);
          dummy.updateMatrix();
          scrubInst.setMatrixAt(activeScrubs++, dummy.matrix);
        }
      }
      scrubInst.count = activeScrubs;
      scrubInst.instanceMatrix.needsUpdate = true;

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

      if (cam === 'pov') {
        exteriorHost.visible = false;
        povCockpitGroup.visible = true;

        const bikeRollRad = (-ch.leanAngleDeg * Math.PI) / 180;
        const headPivotHeightM = 1.28 - forkDropM * 0.55;
        const headLatArcOffset = -Math.sin(bikeRollRad) * headPivotHeightM * 0.88;
        const headVertArcDrop = (1 - Math.cos(bikeRollRad)) * headPivotHeightM * 0.42;
        const pitchRad = (ch.pitchAngleDeg * Math.PI) / 180;
        const forkDivePitchRad = -forkDropM * 0.34;
        const isPowerWheelieGear = curGear === 1 || curGear === 2;
        const wheeliePitchBoost =
          isPowerWheelieGear && ch.pitchAngleDeg > 1.5 ? pitchRad * 1.04 : pitchRad * 0.88;

        camera.position.set(
          lateralOffsetM + headLatArcOffset + vibX * 0.65 + buffetX,
          headPivotHeightM -
            headVertArcDrop +
            Math.sin(pitchRad + roadPitchUnderBikeRad) * 0.32 +
            vibY * 0.55 +
            buffetY,
          -0.62,
        );
        camera.rotation.order = 'YXZ';
        camera.rotation.set(
          -0.08 + roadPitchUnderBikeRad * 0.82 + wheeliePitchBoost + forkDivePitchRad,
          turnInYawRad * 0.65,
          bikeRollRad * 0.78,
        );
      } else if (cam === 'side') {
        exteriorHost.visible = true;
        povCockpitGroup.visible = false;

        const targetChaseX = lateralOffsetM - ch.leanAngleDeg * 0.022;
        const springK = 32;
        const dampC = 10.2;
        const accelX = (targetChaseX - chasePos.x) * springK - chaseVelX * dampC;
        chaseVelX += accelX * dt;
        chasePos.x += chaseVelX * dt;

        const desiredY =
          1.24 - Math.sin(roadPitchUnderBikeRad) * 2.1 + Math.max(0, ch.pitchAngleDeg * 0.008);
        const desiredZ = 2.25 + speedNorm * 0.35 + chaseShiftKickZ;
        const springAlpha = Math.min(1, dt * 8.5);
        chasePos.y += (desiredY - chasePos.y) * springAlpha;
        chasePos.z += (desiredZ - chasePos.z) * springAlpha;

        camera.position.set(
          chasePos.x + curbWaveX * 1.15,
          chasePos.y + curbWaveY * 1.15,
          chasePos.z,
        );
        camera.rotation.order = 'YXZ';
        camera.lookAt(
          lateralOffsetM + ch.yawAngleDeg * 0.022,
          0.78 + Math.sin(roadPitchUnderBikeRad) * 2.5,
          -2.5,
        );
        camera.rotation.z = (-ch.leanAngleDeg * 0.24 * Math.PI) / 180;
      } else if (cam === 'chase') {
        exteriorHost.visible = true;
        povCockpitGroup.visible = false;

        camera.position.set(
          lateralOffsetM + 1.15 + curbWaveX * 1.1,
          0.52 - Math.sin(roadPitchUnderBikeRad) * 0.85 - forkDropM * 0.2 + vibY * 0.75,
          0.85,
        );
        camera.rotation.order = 'XYZ';
        camera.lookAt(
          lateralOffsetM + 0.05,
          0.48 + Math.sin(roadPitchUnderBikeRad) * 0.62,
          -0.62,
        );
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
        const targetY = 0.68 + Math.sin(roadPitchUnderBikeRad) * 0.68;
        const targetZ = -0.68;

        camera.position.set(
          targetX + Math.sin(az) * Math.cos(el) * dist,
          targetY + Math.sin(el) * dist,
          targetZ + Math.cos(az) * Math.cos(el) * dist,
        );
        camera.rotation.order = 'XYZ';
        camera.lookAt(targetX, targetY, targetZ);
      }

      skyDomeMesh.position.copy(camera.position);

      const radarCanvas = radarCanvasRef.current;
      if (radarCanvas) {
        const showRadar = cam === 'pov' && trafficModeRef.current !== 'off';
        radarCanvas.style.display = showRadar ? 'block' : 'none';
        if (showRadar) {
          drawProximityRadarCanvas(
            radarCanvas,
            trafficOut.vehicles,
            ch.distanceM,
            lateralOffsetM,
            tSec,
          );
        }
      }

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

      // Pass 5: Game Loop HUD + End-of-Run Scorecard (Zero React re-renders)
      if (gameHudBoxRef.current && gamePrimaryMetricRef.current && gameSecondaryMetricRef.current && gameSubMetricRef.current) {
        if (curGameMode === 'cut-up') {
          gameHudBoxRef.current.style.display = 'flex';
          gamePrimaryMetricRef.current.textContent = `${Math.round(cutUpScore).toLocaleString()} PTS`;
          gameSecondaryMetricRef.current.textContent = `${cutUpTimeLeftSec.toFixed(1)}s · ${cutUpScrapes}/${MAX_SCRAPES_CUT_UP} SCRAPES`;
          gameSubMetricRef.current.textContent =
            cutUpCombo > 0
              ? `COMBO x${cutUpCombo} · BEST ${pb.bestCutUpScore.toLocaleString()}`
              : `100+ KM/H + NEAR-MISSES · BEST ${pb.bestCutUpScore.toLocaleString()}`;
        } else if (curGameMode === 'time-attack') {
          gameHudBoxRef.current.style.display = 'flex';
          const remM = Math.max(0, Math.round(TIME_ATTACK_TARGET_M - ch.distanceM));
          const routeBest = pb.bestTimeAttackSecByRoute[rId];
          gamePrimaryMetricRef.current.textContent = `${timeAttackElapsedSec.toFixed(2)}s`;
          gameSecondaryMetricRef.current.textContent = `${remM}m LEFT`;
          gameSubMetricRef.current.textContent =
            routeBest !== undefined
              ? `ROUTE BEST ${routeBest.toFixed(2)}s (★${computeStarsForTimeAttack(routeBest)})`
              : '3★ ≤ 48s · 2★ ≤ 64s · 1★ FINISH';
        } else {
          gameHudBoxRef.current.style.display = 'none';
        }
      }

      if (scorecardOverlayRef.current && scorecardTitleRef.current && scorecardStatsRef.current) {
        if (curGameMode === 'cut-up' && cutUpFinished) {
          scorecardOverlayRef.current.style.display = 'flex';
          scorecardTitleRef.current.textContent =
            cutUpScrapes >= MAX_SCRAPES_CUT_UP ? 'CUT-UP WIPED OUT' : 'TIME UP — CUT-UP RUN COMPLETE';
          scorecardStatsRef.current.textContent = `SCORE ${Math.round(cutUpScore).toLocaleString()} · BEST ${pb.bestCutUpScore.toLocaleString()} · TOP ${Math.round(pb.topSpeedKph)} KM/H`;
        } else if (curGameMode === 'time-attack' && timeAttackFinished) {
          const stars = computeStarsForTimeAttack(timeAttackElapsedSec);
          const starStr = '★'.repeat(stars) + '☆'.repeat(3 - stars);
          scorecardOverlayRef.current.style.display = 'flex';
          scorecardTitleRef.current.textContent = `2KM FINISH — ${starStr}`;
          scorecardStatsRef.current.textContent = `TIME ${timeAttackElapsedSec.toFixed(2)}s · BEST ${(pb.bestTimeAttackSecByRoute[rId] ?? timeAttackElapsedSec).toFixed(2)}s`;
        } else {
          scorecardOverlayRef.current.style.display = 'none';
        }
      }

      if (isFullscreenRef.current) {
        const maxDisplayRpm = Math.max(p.revLimiter.hardCutRpm, p.redlineRpm);
        const rpmFillPct = Math.max(0, Math.min(100, (curRpm / maxDisplayRpm) * 100));
        const redlineTickPct = Math.max(0, Math.min(100, (p.revLimiter.softCutRpm / maxDisplayRpm) * 100));
        const nearShiftPoint = curRpm >= p.revLimiter.softCutRpm - 550;
        const limiterActive = sharedLimiter.ecuCutActive;

        if (fsGearTextRef.current) {
          fsGearTextRef.current.textContent = curGear === 0 ? 'N' : `${curGear}`;
          fsGearTextRef.current.style.color = limiterActive
            ? '#ef4444'
            : nearShiftPoint
              ? '#f59e0b'
              : curGear === 0
                ? '#10b981'
                : '#f8fafc';
          fsGearTextRef.current.classList.toggle('fs-gear-limiter-pulse', limiterActive);
        }
        if (fsSpeedTextRef.current) {
          fsSpeedTextRef.current.textContent = `${Math.max(0, Math.round(curSpeedKph))}`;
        }
        if (fsRpmBarFillRef.current) {
          fsRpmBarFillRef.current.style.height = `${rpmFillPct.toFixed(1)}%`;
          fsRpmBarFillRef.current.style.backgroundColor = limiterActive
            ? '#ef4444'
            : nearShiftPoint
              ? '#f59e0b'
              : '#f8fafc';
        }
        if (fsRpmRedlineTickRef.current) {
          fsRpmRedlineTickRef.current.style.bottom = `${redlineTickPct.toFixed(1)}%`;
        }
        if (fsCruisePillRef.current) {
          fsCruisePillRef.current.style.display = lockedThrottle > 0.01 ? 'inline-flex' : 'none';
        }
        if (fsStallPillRef.current) {
          fsStallPillRef.current.style.display =
            curRunState === 'STALLED' || curRunState === 'OFF' ? 'inline-flex' : 'none';
        }
        if (fsFlowPillRef.current) {
          if (trafficOut.nearMissCount > 0) {
            fsFlowPillRef.current.textContent = `x${trafficOut.flowMultiplier} FLOW`;
            fsFlowPillRef.current.style.display = 'inline-flex';
          } else {
            fsFlowPillRef.current.style.display = 'none';
          }
        }

        const heldKeys = getLiveHeldKeys();
        let anyControlPressed = hornFlashActive;
        for (const item of FULLSCREEN_KEYCAPS) {
          let pressed = false;
          for (const code of item.codes) {
            if (heldKeys.has(code)) {
              pressed = true;
              anyControlPressed = true;
              break;
            }
          }
          if (item.id === 'pass' && hornFlashActive) {
            pressed = true;
          }
          const el = fsKeyItemRefs.current[item.id];
          if (el) {
            el.classList.toggle('is-active', pressed);
          }
        }
        if (fsKeyStripRef.current) {
          const stoppedOrStalled =
            Math.abs(curSpeedKph) <= 30 || curRunState === 'STALLED' || curRunState === 'OFF';
          fsKeyStripRef.current.style.opacity =
            stoppedOrStalled || anyControlPressed ? '0.9' : '0.35';
        }
      }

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
        if (trafficOut.nearMissCount > 0 && cam !== 'orbit' && !isFullscreenRef.current) {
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
        } else if (wetGripScrubWarning) {
          msg = 'WET TARMAC — REAR TIRE SCRUB AT EXTREME LEAN';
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

      if (curQuality === 'ultra' && useBloomComposer) {
        composer.render(dt);
        if (!verifiedUltraFrame) {
          verifiedUltraFrame = true;
          const gl = renderer.getContext();
          const cx = Math.floor(gl.drawingBufferWidth * 0.5);
          const cy = Math.floor(gl.drawingBufferHeight * 0.5);
          gl.readPixels(cx, cy, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixelProbe);
          if (pixelProbe[0] === 0 && pixelProbe[1] === 0 && pixelProbe[2] === 0) {
            useBloomComposer = false;
            renderer.setRenderTarget(null);
            renderer.render(scene, camera);
          }
        }
      } else {
        renderer.setRenderTarget(null);
        renderer.render(scene, camera);
      }

      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      savePersonalBests(personalBestsRef.current);
      setEnvironmentalAcousticsState({ slapbackMix: 0, slapbackPan: 0, monsoonRainActive: false });
      hornAudioTriggerRef.current = null;
      restartActionRef.current = null;
      domEl.removeEventListener('pointerdown', onPointerDown);
      domEl.removeEventListener('pointermove', onPointerMove);
      domEl.removeEventListener('pointerup', onPointerUp);
      domEl.removeEventListener('pointercancel', onPointerUp);
      window.removeEventListener('resize', resizeRenderer);
      resizeObserver.disconnect();
      roadAudio.dispose();
      trafficController.reset('off');
      for (const tm of trafficMeshes) {
        tm?.dispose();
      }
      if (activeBikeRig) {
        activeBikeRig.dispose();
      }
      activeBikeExtraMats.forEach((m) => m.dispose());
      currentEnvRt?.dispose();
      pmremGenerator.dispose();
      bloomPass.dispose();
      outputPass.dispose();
      composer.dispose();
      composerRenderTarget.dispose();
      track.dispose();
      consoleRenderer.dispose();
      placeholderToonGrad.dispose();
      placeholderOutlineMat.dispose();
      textures.dispose();
      contactShadowTex.dispose();

      skyTexSunset.dispose();
      skyTexMidnight.dispose();
      skyTexMonsoon.dispose();
      skyDomeGeo.dispose();
      skyDomeMat.dispose();
      ridgeNearGeo.dispose();
      ridgeFarGeo.dispose();
      ridgeNearMat.dispose();
      ridgeFarMat.dispose();
      seaSunReflectGeo.dispose();
      seaSunReflectMat.dispose();

      activeSignTex.dispose();
      gantryPillarGeo.dispose();
      gantryTrussGeo.dispose();
      gantryBoardGeo.dispose();
      gantryMetalMat.dispose();
      gantryBoardMat.dispose();
      archLeftP.geometry.dispose();
      archRightP.geometry.dispose();
      archBanner.geometry.dispose();
      archMat.dispose();
      catEyeGeo.dispose();
      catEyeMat.dispose();
      ghostHull.geometry.dispose();
      ghostWheelGeo.dispose();
      ghostMat.dispose();

      lampPoleGeo.dispose();
      lampArmGeo.dispose();
      lampHeadGeo.dispose();
      lampPoolGeo.dispose();
      lampPoleMat.dispose();
      lampHeadMat.dispose();
      lampPoolMat.dispose();

      bikeContactGeo.dispose();
      bikeContactMat.dispose();
      heatHazeGeo.dispose();
      heatHazeMat.dispose();
      beamConeGeo.dispose();
      beamConeMat.dispose();

      chromePbrMat.dispose();
      cncMetalPbrMat.dispose();
      darkAnodizedPbrMat.dispose();
      carbonPbrMat.dispose();
      recessedMirrorGlassMat.dispose();
      rubberGripMat.dispose();
      tankPaintPbrMat.dispose();
      goldForkCapMat.dispose();
      ktmVisorMat.dispose();
      sugomiCoverMat.dispose();
      gripIndexMat.dispose();
      cruiseLockRingMat.dispose();
      fluidCupMat.dispose();
      roundPrimaryScreenMat.dispose();
      roundSecondaryScreenMat.dispose();
      rectTftScreenMat.dispose();
      mistGeo.dispose();
      mistMat.dispose();
      scrubGeo.dispose();
      scrubMat.dispose();
      rainGeo.dispose();
      rainMat.dispose();
      smokeGeo.dispose();
      smokeMat.dispose();
      shiftLedMats.forEach((m) => m.dispose());

      ktmShroudTipGeo.dispose();
      gripGeo.dispose();
      stalkGeo.dispose();
      mirrorHousingGeo.dispose();
      mirrorBezelGeo.dispose();
      mirrorGlassGeo.dispose();
      forkCapGeo.dispose();
      roundCupGeo.dispose();
      roundFaceGeo.dispose();
      shiftLedGeo.dispose();
      renderer.dispose();
    };
  }, [liveRefs]);

  return (
    <div className={`webgl-viewport-host ${isFullscreen ? 'is-fullscreen' : ''}`}>
      <div ref={containerRef} className="webgl-canvas-mount" />
      <canvas ref={speedFxCanvasRef} className="speed-lines-overlay" />

      {/* Top-Left Game Mode Switcher + Live Cut-Up / Time-Attack Telemetry */}
      <div
        style={{
          position: 'absolute',
          top: '10px',
          left: '12px',
          zIndex: 55,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-start',
          gap: '5px',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        }}
      >
        <div
          role="group"
          aria-label="Game Loop Mode"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '2px',
            padding: '2px',
            borderRadius: '7px',
            background: 'rgba(9, 13, 20, 0.9)',
            border: '1px solid rgba(148, 163, 184, 0.32)',
          }}
        >
          {GAME_MODE_OPTIONS.map((opt) => {
            const active = gameMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setGameMode(opt.id)}
                style={{
                  border: 'none',
                  borderRadius: '5px',
                  padding: '3px 7px',
                  fontSize: '10px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  background: active ? '#10b981' : 'transparent',
                  color: active ? '#04140d' : '#cbd5e1',
                }}
              >
                {opt.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={triggerQuickRestart}
            title="Instant Run Restart [R]"
            style={{
              border: 'none',
              borderRadius: '5px',
              padding: '3px 7px',
              fontSize: '10px',
              fontWeight: 800,
              cursor: 'pointer',
              background: 'rgba(245, 158, 11, 0.2)',
              color: '#fde68a',
            }}
          >
            [R] Restart
          </button>
        </div>

        <div
          ref={gameHudBoxRef}
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '2px',
            padding: '7px 11px',
            borderRadius: '8px',
            background: 'rgba(7, 11, 18, 0.88)',
            border: '1px solid rgba(16, 185, 129, 0.45)',
            pointerEvents: 'none',
          }}
        >
          <div
            ref={gamePrimaryMetricRef}
            style={{ fontSize: '17px', fontWeight: 900, color: '#f8fafc', letterSpacing: '0.02em' }}
          >
            0 PTS
          </div>
          <div
            ref={gameSecondaryMetricRef}
            style={{ fontSize: '11px', fontWeight: 800, color: '#fde68a' }}
          >
            120.0s · 0/3 SCRAPES
          </div>
          <div
            ref={gameSubMetricRef}
            style={{ fontSize: '9.5px', fontWeight: 700, color: '#94a3b8' }}
          >
            100+ KM/H + NEAR-MISSES
          </div>
        </div>
      </div>

      {/* End-of-Run Scorecard Card */}
      <div
        ref={scorecardOverlayRef}
        style={{
          display: 'none',
          position: 'fixed',
          left: '50%',
          top: '50%',
          transform: 'translate(-50%, -50%)',
          zIndex: 70,
          flexDirection: 'column',
          alignItems: 'center',
          gap: '10px',
          padding: '18px 24px',
          borderRadius: '12px',
          background: 'rgba(8, 12, 20, 0.95)',
          border: '1.5px solid #10b981',
          boxShadow: '0 20px 50px rgba(0, 0, 0, 0.78)',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          textAlign: 'center',
        }}
      >
        <div
          ref={scorecardTitleRef}
          style={{ fontSize: '16px', fontWeight: 900, color: '#6ee7b7', letterSpacing: '0.05em' }}
        >
          RUN COMPLETE
        </div>
        <div
          ref={scorecardStatsRef}
          style={{ fontSize: '11.5px', fontWeight: 700, color: '#e2e8f0' }}
        >
          SCORE 0
        </div>
        <button
          type="button"
          onClick={triggerQuickRestart}
          style={{
            marginTop: '4px',
            borderRadius: '8px',
            padding: '7px 16px',
            fontSize: '11.5px',
            fontWeight: 900,
            cursor: 'pointer',
            background: '#10b981',
            border: 'none',
            color: '#03150e',
          }}
        >
          RUN AGAIN [R]
        </button>
      </div>

      {!isFullscreen && (
        <>
          <div
            style={{
              position: 'absolute',
              top: '48px',
              right: '12px',
              zIndex: 14,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-end',
              gap: '5px',
            }}
          >
            <div
              role="group"
              aria-label="Atmosphere and Weather Cycle"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '2px',
                padding: '2px',
                borderRadius: '7px',
                background: 'rgba(9, 13, 20, 0.88)',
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
                Atmosphere:
              </span>
              {ATMOSPHERE_OPTIONS.map((opt) => {
                const active = atmosphere === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setAtmosphere(opt.id)}
                    style={{
                      border: 'none',
                      borderRadius: '5px',
                      padding: '3px 7px',
                      fontSize: '10px',
                      fontWeight: 800,
                      cursor: 'pointer',
                      background: active ? '#38bdf8' : 'transparent',
                      color: active ? '#06131c' : '#cbd5e1',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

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
          </div>

          <div
            style={{
              position: 'absolute',
              bottom: '12px',
              right: '12px',
              zIndex: 20,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-end',
              gap: '6px',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            }}
          >
            <div
              style={{
                display: bestsOpen ? 'grid' : 'none',
                gridTemplateColumns: 'auto auto',
                gap: '3px 12px',
                padding: '7px 10px',
                borderRadius: '8px',
                background: 'rgba(9, 13, 20, 0.92)',
                border: '1px solid rgba(148, 163, 184, 0.3)',
                fontSize: '10px',
                color: '#94a3b8',
                backdropFilter: 'blur(6px)',
              }}
            >
              <span>TOP SPEED</span>
              <span ref={pbTopSpeedRef} style={{ color: '#f8fafc', fontWeight: 800, textAlign: 'right' }}>
                {personalBestsRef.current.topSpeedKph.toFixed(0)} km/h
              </span>
              <span>BEST 0–100</span>
              <span ref={pbZeroHundredRef} style={{ color: '#fde68a', fontWeight: 800, textAlign: 'right' }}>
                {personalBestsRef.current.best0To100Sec !== null
                  ? `${personalBestsRef.current.best0To100Sec.toFixed(2)}s`
                  : '—'}
              </span>
              <span>BEST FLOW</span>
              <span ref={pbFlowRef} style={{ color: '#6ee7b7', fontWeight: 800, textAlign: 'right' }}>
                {personalBestsRef.current.bestFlowStreak > 0
                  ? `x${personalBestsRef.current.bestFlowStreak}`
                  : '—'}
              </span>
              <span>DISTANCE</span>
              <span ref={pbDistRef} style={{ color: '#bae6fd', fontWeight: 800, textAlign: 'right' }}>
                {personalBestsRef.current.totalDistanceKm.toFixed(2)} km
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <button
                type="button"
                onClick={() => setBestsOpen((v) => !v)}
                style={{
                  borderRadius: '7px',
                  padding: '5px 9px',
                  fontSize: '10px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  background: 'rgba(9, 13, 20, 0.9)',
                  border: '1px solid rgba(148, 163, 184, 0.34)',
                  color: '#e2e8f0',
                  letterSpacing: '0.05em',
                }}
              >
                {bestsOpen ? 'BESTS ▾' : 'BESTS ▴'}
              </button>

              <button
                type="button"
                onPointerDown={triggerHornPass}
                title="Flash High-Beam & Dual-Tone Horn [H] to make fast-lane cars yield"
                style={{
                  borderRadius: '7px',
                  padding: '5px 9px',
                  fontSize: '10px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  background: 'rgba(15, 23, 42, 0.9)',
                  border: '1px solid rgba(250, 204, 21, 0.5)',
                  color: '#fde68a',
                }}
              >
                [H] Horn / Pass
              </button>

              <button
                type="button"
                onClick={toggleFullscreen}
                title="Enter True Fullscreen Racing Mode [F]"
                style={{
                  borderRadius: '7px',
                  padding: '5px 11px',
                  fontSize: '10.5px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  background: 'rgba(14, 165, 233, 0.24)',
                  border: '1.5px solid #38bdf8',
                  color: '#f0f9ff',
                  boxShadow: '0 0 12px rgba(56, 189, 248, 0.32)',
                }}
              >
                ⛶ Fullscreen [F]
              </button>
            </div>
          </div>
        </>
      )}

      {isFullscreen && (
        <>
          <button
            type="button"
            onClick={toggleFullscreen}
            title="Exit Fullscreen Racing Mode [F / Esc]"
            style={{
              position: 'absolute',
              top: '16px',
              right: '20px',
              zIndex: 56,
              borderRadius: '8px',
              padding: '5px 10px',
              fontSize: '10.5px',
              fontWeight: 800,
              cursor: 'pointer',
              background: 'rgba(6, 10, 16, 0.55)',
              border: '1px solid rgba(148, 163, 184, 0.28)',
              color: '#cbd5e1',
              backdropFilter: 'blur(6px)',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            }}
          >
            ✕ Exit [F]
          </button>

          <div
            style={{
              position: 'absolute',
              right: '32px',
              top: '50%',
              transform: 'translateY(-50%)',
              zIndex: 55,
              display: 'flex',
              alignItems: 'center',
              gap: '14px',
              pointerEvents: 'none',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-end',
                gap: '4px',
              }}
            >
              <div
                ref={fsGearTextRef}
                style={{
                  fontSize: '64px',
                  lineHeight: 0.92,
                  fontWeight: 900,
                  color: '#f8fafc',
                  textShadow: '0 4px 22px rgba(0, 0, 0, 0.72)',
                  letterSpacing: '-0.03em',
                }}
              >
                {gearIndex === 0 ? 'N' : gearIndex}
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'baseline',
                  gap: '4px',
                  textShadow: '0 2px 12px rgba(0, 0, 0, 0.75)',
                }}
              >
                <span
                  ref={fsSpeedTextRef}
                  style={{
                    fontSize: '24px',
                    fontWeight: 800,
                    color: '#f1f5f9',
                  }}
                >
                  0
                </span>
                <span
                  style={{
                    fontSize: '10px',
                    fontWeight: 700,
                    color: '#94a3b8',
                    letterSpacing: '0.08em',
                  }}
                >
                  KM/H
                </span>
              </div>

              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'flex-end',
                  gap: '4px',
                  marginTop: '4px',
                }}
              >
                <div
                  ref={fsCruisePillRef}
                  style={{
                    display: 'none',
                    padding: '2px 7px',
                    borderRadius: '4px',
                    background: 'rgba(250, 204, 21, 0.2)',
                    border: '1px solid rgba(250, 204, 21, 0.65)',
                    color: '#fef08a',
                    fontSize: '9.5px',
                    fontWeight: 800,
                    letterSpacing: '0.06em',
                  }}
                >
                  CRUISE LOCK
                </div>
                <div
                  ref={fsStallPillRef}
                  style={{
                    display: 'none',
                    padding: '2px 7px',
                    borderRadius: '4px',
                    background: 'rgba(239, 68, 68, 0.24)',
                    border: '1px solid rgba(239, 68, 68, 0.7)',
                    color: '#fecaca',
                    fontSize: '9.5px',
                    fontWeight: 800,
                    letterSpacing: '0.06em',
                  }}
                >
                  STALL
                </div>
                <div
                  ref={fsFlowPillRef}
                  style={{
                    display: 'none',
                    padding: '2px 7px',
                    borderRadius: '4px',
                    background: 'rgba(245, 158, 11, 0.22)',
                    border: '1px solid rgba(245, 158, 11, 0.65)',
                    color: '#fde68a',
                    fontSize: '9.5px',
                    fontWeight: 800,
                    letterSpacing: '0.06em',
                  }}
                >
                  x1 FLOW
                </div>
              </div>
            </div>

            <div
              style={{
                position: 'relative',
                width: '3px',
                height: '132px',
                borderRadius: '999px',
                background: 'rgba(148, 163, 184, 0.24)',
                overflow: 'visible',
              }}
            >
              <div
                ref={fsRpmBarFillRef}
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  bottom: 0,
                  height: '10%',
                  borderRadius: '999px',
                  backgroundColor: '#f8fafc',
                  boxShadow: '0 0 10px rgba(248, 250, 252, 0.5)',
                }}
              />
              <div
                ref={fsRpmRedlineTickRef}
                style={{
                  position: 'absolute',
                  left: '-3px',
                  width: '9px',
                  height: '2px',
                  bottom: '86%',
                  backgroundColor: '#ef4444',
                  boxShadow: '0 0 6px rgba(239, 68, 68, 0.85)',
                }}
              />
            </div>
          </div>

          <div ref={fsKeyStripRef} className="fs-keycap-strip" style={{ opacity: 0.9 }}>
            {FULLSCREEN_KEYCAPS.map((item, idx) => (
              <React.Fragment key={item.id}>
                {idx > 0 && <span className="fs-keycap-sep">·</span>}
                <span
                  ref={(el) => {
                    fsKeyItemRefs.current[item.id] = el;
                  }}
                  className="fs-keycap-item"
                >
                  <span className="fs-keycap-kbd">{item.keyLabel}</span>
                  <span>{item.actionLabel}</span>
                </span>
              </React.Fragment>
            ))}
          </div>
        </>
      )}

      <div
        style={{
          position: 'absolute',
          top: '10px',
          left: '50%',
          transform: 'translateX(-50%)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '6px',
          zIndex: 55,
          pointerEvents: 'none',
          maxWidth: '52%',
        }}
      >
        <canvas
          ref={radarCanvasRef}
          width={220}
          height={44}
          aria-label="Rear and Blind-Spot Proximity Radar"
          style={{
            display: 'none',
            width: '220px',
            height: '44px',
            borderRadius: '22px',
          }}
        />

        <div
          style={{
            display: 'flex',
            gap: '7px',
            flexWrap: 'wrap',
            justifyContent: 'center',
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
      </div>

      <div ref={warningBannerRef} className="webgl-warning-pill" style={{ display: 'none' }} />
    </div>
  );
};
