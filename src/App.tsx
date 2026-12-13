import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ENGINE_PRESETS } from './data/engines';
import type { EnginePreset } from './data/engines';
import { EXHAUST_PROFILES } from './data/exhausts';
import type { ExhaustProfile } from './data/exhausts';
import { getRouteProfile, getRouteSampleAtDistance, ROAD_ROUTES } from './data/routes';
import type { RoadCameraMode, RoadRouteId } from './data/routes';
import { EngineCadCanvas } from './components/EngineCadCanvas';
import type { ExhaustFlameState } from './components/EngineCadCanvas';
import { FiringPhaseWheel } from './components/FiringPhaseWheel';
import { OscilloscopeCanvas } from './components/OscilloscopeCanvas';
import { GearingSawtoothChart } from './components/charts/GearingSawtoothChart';
import { DynoCurveChart } from './components/charts/DynoCurveChart';
import { RoadViewport3D } from './components/road/RoadViewport3D';
import type { GraphicsQuality } from './components/road/RoadViewport3D';
import { XRayEnginePip } from './components/road/XRayEnginePip';
import { RidingTutorialOverlay } from './components/RidingTutorialOverlay';
import { EngineAudioController } from './audio/EngineAudioController';
import { useRiderControls } from './hooks/useRiderControls';
import type { WeatherPreset } from './graphics/trackBuilder';
import {
  applyGearShift,
  computeCoupledRpm,
  getEffectiveSprockets,
  getOverallRatio,
  stepDrivetrainPhysics,
} from './physics/drivetrain';
import type {
  DrivetrainControls,
  DrivetrainMode,
  EngineRunState,
  SprocketMod,
} from './physics/drivetrain';
import { createInitialChassisState, stepChassisPhysics } from './physics/chassis';
import type { ChassisState } from './physics/chassis';
import { evaluateMechanicalStress } from './physics/stress';
import type { MechanicalStressReport } from './physics/stress';
import './App.css';

const TUTORIAL_STORAGE_KEY = 'bikeSimTutorialSeen_v1';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

type WorkspaceViewMode = 'LAB_BENCH' | 'ROAD_TRACK';

const CAMERA_ORDER: readonly RoadCameraMode[] = ['pov', 'side', 'chase', 'orbit'];
const CAMERA_LABELS: Record<RoadCameraMode, string> = {
  pov: 'Cam 1: Handlebar POV',
  side: 'Cam 2: 3D Chase Cam',
  chase: 'Cam 3: Low Side Exhaust',
  orbit: 'Cam 4: 360° Orbit Cam',
};

const WEATHER_OPTIONS: readonly { id: WeatherPreset; label: string }[] = [
  { id: 'golden-dusk', label: 'Golden Dusk' },
  { id: 'night-touge', label: 'Night Touge' },
  { id: 'monsoon-wet', label: 'Monsoon Wet' },
];

interface TelemetrySnapshot {
  runState: EngineRunState;
  rpm: number;
  throttle: number;
  clutchEngagement: number;
  speedKph: number;
  netAccelMps2: number;
  engineTorqueNm: number;
  engineBrakingTorqueNm: number;
  isOverrunDecel: boolean;
  soundPressureDba: number;
  driveForceN: number;
  resistForceN: number;
  overallRatio: number;
  coupledRpm: number;
  wheelRps: number;
  shiftCutActive: boolean;
  slipperClutchActive: boolean;
  gttActive: boolean;
  starterInterlockBlocked: boolean;
  liveRoadGradePct: number;
  leanAngleDeg: number;
  forkCompressionMm: number;
  stress: MechanicalStressReport;
}

interface ScenarioPreset {
  id: string;
  label: string;
  engineId: string;
  mode: DrivetrainMode;
  gearIndex: number;
  speedKph: number;
  throttle: number;
  inclinePct: number;
  sprocketMod: SprocketMod;
}

const SCENARIO_PRESETS: ScenarioPreset[] = [
  {
    id: 'cb350-30kph-g4-pull',
    label: 'CB350: 30 km/h 4th-Gear Traffic Pull',
    engineId: 'cb350-single',
    mode: 'ROAD_DYNO',
    gearIndex: 4,
    speedKph: 30,
    throttle: 0.85,
    inclinePct: 4.0,
    sprocketMod: { frontDelta: 0, rearDelta: 0 },
  },
  {
    id: 'ronin-30kph-g4-pull',
    label: 'Ronin 225: 30 km/h 4th-Gear City Pull',
    engineId: 'ronin-225-single',
    mode: 'ROAD_DYNO',
    gearIndex: 4,
    speedKph: 30,
    throttle: 0.75,
    inclinePct: 3.0,
    sprocketMod: { frontDelta: 0, rearDelta: 0 },
  },
  {
    id: 'highway-100kph-cruise',
    label: '100 km/h Highway Cruise Stress Test',
    engineId: 'cb350-single',
    mode: 'ROAD_DYNO',
    gearIndex: 5,
    speedKph: 100,
    throttle: 0.55,
    inclinePct: 0,
    sprocketMod: { frontDelta: 0, rearDelta: 0 },
  },
  {
    id: 'duke-redline-burst',
    label: '390 Duke: 10,000 RPM High-G Burst',
    engineId: 'duke-390-single',
    mode: 'ROAD_DYNO',
    gearIndex: 5,
    speedKph: 158,
    throttle: 1.0,
    inclinePct: 0,
    sprocketMod: { frontDelta: 0, rearDelta: 0 },
  },
];

function buildInitialTelemetry(
  preset: EnginePreset,
  controls: DrivetrainControls,
  rpm: number,
  speedMps: number,
  throttle: number,
  clutchEngagement: number,
  runState: EngineRunState,
): TelemetrySnapshot {
  const { wheelRps, overallRatio, coupledRpm } = computeCoupledRpm(
    preset,
    speedMps,
    controls.gearIndex,
    controls.sprocketMod,
  );
  const speedKph = speedMps * 3.6;
  const stress = evaluateMechanicalStress({
    preset,
    rpm,
    throttle,
    gearIndex: controls.gearIndex,
    inclinePct: controls.inclinePct,
    speedKph,
    isStalled: runState === 'STALLED' || runState === 'OFF',
  });

  return {
    runState,
    rpm,
    throttle,
    clutchEngagement,
    speedKph,
    netAccelMps2: 0,
    engineTorqueNm: 0,
    engineBrakingTorqueNm: 0,
    isOverrunDecel: false,
    soundPressureDba: 74.0,
    driveForceN: 0,
    resistForceN: 0,
    overallRatio,
    coupledRpm,
    wheelRps,
    shiftCutActive: false,
    slipperClutchActive: false,
    gttActive: false,
    starterInterlockBlocked: false,
    liveRoadGradePct: controls.inclinePct,
    leanAngleDeg: 0,
    forkCompressionMm: 44,
    stress,
  };
}

export function App() {
  const [selectedEngineId, setSelectedEngineId] = useState<string>(ENGINE_PRESETS[0].id);
  const preset: EnginePreset = useMemo(
    () => ENGINE_PRESETS.find((item) => item.id === selectedEngineId) ?? ENGINE_PRESETS[0],
    [selectedEngineId],
  );

  const [selectedExhaustId, setSelectedExhaustId] = useState<string>(EXHAUST_PROFILES[0].id);
  const exhaust: ExhaustProfile = useMemo(
    () => EXHAUST_PROFILES.find((item) => item.id === selectedExhaustId) ?? EXHAUST_PROFILES[0],
    [selectedExhaustId],
  );
  const [dbKillerInstalled, setDbKillerInstalled] = useState<boolean>(true);

  const [viewMode, setViewMode] = useState<WorkspaceViewMode>('ROAD_TRACK');
  const [routeId, setRouteId] = useState<RoadRouteId>('malabar-nh66');
  const [cameraMode, setCameraMode] = useState<RoadCameraMode>('pov');
  const [weather, setWeather] = useState<WeatherPreset>('golden-dusk');
  const [highBeamOn, setHighBeamOn] = useState<boolean>(false);
  const [graphicsQuality, setGraphicsQuality] = useState<GraphicsQuality>('ultra');
  const [showXrayPip, setShowXrayPip] = useState<boolean>(true);
  const [benchDrawerOpen, setBenchDrawerOpen] = useState<boolean>(false);

  const [mode, setMode] = useState<DrivetrainMode>('ROAD_DYNO');
  const [gearIndex, setGearIndex] = useState<number>(0);
  const [autoClutch, setAutoClutch] = useState<boolean>(true);
  const [inclinePct, setInclinePct] = useState<number>(0);
  const [sprocketMod, setSprocketMod] = useState<SprocketMod>({ frontDelta: 0, rearDelta: 0 });
  const [muted, setMuted] = useState<boolean>(false);
  const [stallJoltActive, setStallJoltActive] = useState<boolean>(false);
  const [mobileTab, setMobileTab] = useState<'lab' | 'charts' | 'setup'>('lab');
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true
    );
  });
  const [iosInstallHint, setIosInstallHint] = useState<boolean>(false);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setIsInstalled(true);
      setInstallPrompt(null);
      setIosInstallHint(false);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  const handleInstallApp = useCallback(async () => {
    if (installPrompt) {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setIsInstalled(true);
      }
      setInstallPrompt(null);
      return;
    }
    setIosInstallHint((prev) => !prev);
  }, [installPrompt]);

  const [showTutorial, setShowTutorial] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(TUTORIAL_STORAGE_KEY) !== '1';
    } catch {
      return true;
    }
  });

  const closeTutorial = useCallback(() => {
    setShowTutorial(false);
    try {
      window.localStorage.setItem(TUTORIAL_STORAGE_KEY, '1');
    } catch {
      // Ignore storage restrictions
    }
  }, []);

  const mutedRef = useRef<boolean>(false);
  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  const viewModeRef = useRef<WorkspaceViewMode>('ROAD_TRACK');
  const routeIdRef = useRef<RoadRouteId>('malabar-nh66');
  useEffect(() => {
    viewModeRef.current = viewMode;
    routeIdRef.current = routeId;
  }, [viewMode, routeId]);

  const controlsRef = useRef<DrivetrainControls>({
    mode: 'ROAD_DYNO',
    gearIndex: 0,
    inclinePct: 0,
    sprocketMod: { frontDelta: 0, rearDelta: 0 },
    autoClutch: true,
    exhaust: EXHAUST_PROFILES[0],
    dbKillerInstalled: true,
    allowHillRollback: true,
  });

  useEffect(() => {
    controlsRef.current = {
      mode,
      gearIndex,
      inclinePct,
      sprocketMod,
      autoClutch,
      exhaust,
      dbKillerInstalled,
      allowHillRollback: viewMode === 'ROAD_TRACK',
    };
  }, [mode, gearIndex, inclinePct, sprocketMod, autoClutch, exhaust, dbKillerInstalled, viewMode]);

  const crankAngleRef = useRef<number>(0);
  const rpmRef = useRef<number>(preset.idleRpm);
  const throttleRef = useRef<number>(0);
  const clutchEngagementRef = useRef<number>(0);
  const speedMpsRef = useRef<number>(0);
  const runStateRef = useRef<EngineRunState>('RUNNING');
  const crankTimerRef = useRef<number>(0);
  const flareTimerRef = useRef<number>(0);
  const shiftCutTimerRef = useRef<number>(0);
  const slipperTimerRef = useRef<number>(0);
  const kickbackAngleRef = useRef<number>(0);
  const chassisRef = useRef<ChassisState>(createInitialChassisState());
  const brakeHeldLiveRef = useRef<boolean>(false);
  const lockedThrottleLiveRef = useRef<number>(0);
  const pistonSpeedMpsLiveRef = useRef<number>(0);
  const luggingIndexPctLiveRef = useRef<number>(0);
  const isOverrunDecelLiveRef = useRef<boolean>(false);
  const slipperActiveLiveRef = useRef<boolean>(false);
  const gttActiveLiveRef = useRef<boolean>(false);
  const stallJoltLiveRef = useRef<boolean>(false);
  const exhaustFlameRef = useRef<ExhaustFlameState>({
    intensity: 0,
    isBlueFlame: false,
    timestampMs: -1000,
  });
  const audioRef = useRef<EngineAudioController | null>(null);

  const liveViewportRefs = useMemo(
    () => ({
      rpmRef,
      throttleRef,
      clutchEngagementRef,
      speedMpsRef,
      runStateRef,
      chassisRef,
      exhaustFlameRef,
      brakeHeldRef: brakeHeldLiveRef,
      lockedThrottleRef: lockedThrottleLiveRef,
      pistonSpeedMpsRef: pistonSpeedMpsLiveRef,
      luggingIndexPctRef: luggingIndexPctLiveRef,
      isOverrunDecelRef: isOverrunDecelLiveRef,
      slipperActiveRef: slipperActiveLiveRef,
      gttActiveRef: gttActiveLiveRef,
      stallJoltActiveRef: stallJoltLiveRef,
    }),
    [],
  );

  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>(() =>
    buildInitialTelemetry(
      preset,
      controlsRef.current,
      preset.idleRpm,
      0,
      0,
      0,
      'RUNNING',
    ),
  );

  const ensureAudio = useCallback(() => {
    if (!audioRef.current) {
      audioRef.current = new EngineAudioController();
      audioRef.current.setMuted(mutedRef.current);
    }
    audioRef.current.start();
  }, []);

  useEffect(() => {
    return () => {
      audioRef.current?.stop();
    };
  }, []);

  const shiftToGear = useCallback(
    (targetGear: number) => {
      ensureAudio();
      const maxGear = preset.transmission.gears.length;
      const clampedTarget = Math.max(0, Math.min(maxGear, targetGear));
      const res = applyGearShift(
        preset,
        controlsRef.current.gearIndex,
        clampedTarget,
        rpmRef.current,
        speedMpsRef.current,
        controlsRef.current.sprocketMod,
        runStateRef.current,
      );
      setGearIndex(res.gearIndex);
      rpmRef.current = res.rpm;
      runStateRef.current = res.runState;
      shiftCutTimerRef.current = res.shiftCutTimerSec;
      slipperTimerRef.current = res.slipperActiveTimerSec;
    },
    [ensureAudio, preset],
  );

  const handleUpshift = useCallback(() => {
    const current = controlsRef.current.gearIndex;
    const maxGear = preset.transmission.gears.length;
    shiftToGear(Math.min(maxGear, current + 1));
  }, [preset.transmission.gears.length, shiftToGear]);

  const handleDownshift = useCallback(() => {
    const current = controlsRef.current.gearIndex;
    shiftToGear(Math.max(0, current - 1));
  }, [shiftToGear]);

  const handleNeutral = useCallback(() => {
    shiftToGear(0);
  }, [shiftToGear]);

  const handleKillswitch = useCallback(() => {
    ensureAudio();
    runStateRef.current = 'OFF';
    flareTimerRef.current = 0;
    crankTimerRef.current = 0;
    kickbackAngleRef.current = -11;
    audioRef.current?.triggerStallClunk();
  }, [ensureAudio]);

  const handleCycleCamera = useCallback(() => {
    setCameraMode((prev) => {
      const idx = CAMERA_ORDER.indexOf(prev);
      return CAMERA_ORDER[(idx + 1) % CAMERA_ORDER.length];
    });
  }, []);

  const handleToggleWorkspace = useCallback(() => {
    setViewMode((prev) => {
      const next: WorkspaceViewMode = prev === 'LAB_BENCH' ? 'ROAD_TRACK' : 'LAB_BENCH';
      if (next === 'ROAD_TRACK') {
        setMode('ROAD_DYNO');
      }
      return next;
    });
  }, []);

  const handleToggleHighBeam = useCallback(() => {
    setHighBeamOn((prev) => !prev);
  }, []);

  const getCurrentThrottle = useCallback(() => throttleRef.current, []);

  const rider = useRiderControls({
    onUpshift: handleUpshift,
    onDownshift: handleDownshift,
    onNeutral: handleNeutral,
    onKillswitch: handleKillswitch,
    onCycleCamera: handleCycleCamera,
    onToggleWorkspace: handleToggleWorkspace,
    onToggleHighBeam: handleToggleHighBeam,
    onFirstInteraction: ensureAudio,
    getCurrentThrottle,
  });

  const riderStateRef = rider.stateRef;
  const clearThrottleLock = rider.clearThrottleLock;

  const resetRoadRun = useCallback(() => {
    ensureAudio();
    clearThrottleLock();
    chassisRef.current = createInitialChassisState();
    speedMpsRef.current = 0;
    rpmRef.current = preset.idleRpm;
    throttleRef.current = 0;
    clutchEngagementRef.current = 0;
    runStateRef.current = 'RUNNING';
    setGearIndex(0);
  }, [clearThrottleLock, ensureAudio, preset.idleRpm]);

  const handleSelectWorkspaceMode = useCallback(
    (nextMode: WorkspaceViewMode) => {
      ensureAudio();
      setViewMode(nextMode);
      if (nextMode === 'ROAD_TRACK' && mode === 'FREE_REV') {
        setMode('ROAD_DYNO');
      }
    },
    [ensureAudio, mode],
  );

  const applyScenario = useCallback(
    (scenario: ScenarioPreset) => {
      ensureAudio();
      const targetPreset =
        ENGINE_PRESETS.find((e) => e.id === scenario.engineId) ?? ENGINE_PRESETS[0];
      const maxGear = targetPreset.transmission.gears.length;
      const clampedGear = Math.max(0, Math.min(maxGear, scenario.gearIndex));
      const speedMps = Math.max(0, scenario.speedKph / 3.6);
      const { coupledRpm } = computeCoupledRpm(
        targetPreset,
        speedMps,
        clampedGear,
        scenario.sprocketMod,
      );
      const initialRpm =
        scenario.mode === 'FREE_REV' || clampedGear === 0
          ? targetPreset.idleRpm + scenario.throttle * (targetPreset.maxRpm - targetPreset.idleRpm)
          : Math.max(targetPreset.idleRpm * 0.75, Math.min(targetPreset.maxRpm, coupledRpm));

      const nextControls: DrivetrainControls = {
        mode: scenario.mode,
        gearIndex: clampedGear,
        inclinePct: scenario.inclinePct,
        sprocketMod: scenario.sprocketMod,
        autoClutch: controlsRef.current.autoClutch,
        exhaust: controlsRef.current.exhaust,
        dbKillerInstalled: controlsRef.current.dbKillerInstalled,
        allowHillRollback: viewModeRef.current === 'ROAD_TRACK',
      };

      clearThrottleLock();
      setSelectedEngineId(targetPreset.id);
      setMode(scenario.mode);
      setGearIndex(clampedGear);
      setInclinePct(scenario.inclinePct);
      setSprocketMod(scenario.sprocketMod);
      controlsRef.current = nextControls;

      rpmRef.current = initialRpm;
      throttleRef.current = scenario.throttle;
      clutchEngagementRef.current = 1;
      speedMpsRef.current = speedMps;
      runStateRef.current = 'RUNNING';
      crankTimerRef.current = 0;
      flareTimerRef.current = 0;
      shiftCutTimerRef.current = 0;
      slipperTimerRef.current = 0;
      kickbackAngleRef.current = 0;
      stallJoltLiveRef.current = false;
      setStallJoltActive(false);

      setTelemetry(
        buildInitialTelemetry(
          targetPreset,
          nextControls,
          initialRpm,
          speedMps,
          scenario.throttle,
          1,
          'RUNNING',
        ),
      );
    },
    [clearThrottleLock, ensureAudio],
  );

  const handleSelectEngine = useCallback(
    (nextId: string) => {
      const nextPreset = ENGINE_PRESETS.find((e) => e.id === nextId) ?? ENGINE_PRESETS[0];
      clearThrottleLock();
      setSelectedEngineId(nextPreset.id);
      setGearIndex(0);
      setSprocketMod({ frontDelta: 0, rearDelta: 0 });
      rpmRef.current = nextPreset.idleRpm;
      throttleRef.current = 0;
      clutchEngagementRef.current = 0;
      speedMpsRef.current = 0;
      runStateRef.current = 'RUNNING';
      crankTimerRef.current = 0;
      flareTimerRef.current = 0;
      shiftCutTimerRef.current = 0;
      slipperTimerRef.current = 0;
      kickbackAngleRef.current = 0;
      chassisRef.current = createInitialChassisState();
      stallJoltLiveRef.current = false;
      setStallJoltActive(false);
      const nextControls: DrivetrainControls = {
        ...controlsRef.current,
        gearIndex: 0,
        sprocketMod: { frontDelta: 0, rearDelta: 0 },
      };
      controlsRef.current = nextControls;
      setTelemetry(
        buildInitialTelemetry(
          nextPreset,
          nextControls,
          nextPreset.idleRpm,
          0,
          0,
          0,
          'RUNNING',
        ),
      );
    },
    [clearThrottleLock],
  );

  const handleSelectExhaust = useCallback(
    (nextExhaustId: string) => {
      ensureAudio();
      setSelectedExhaustId(nextExhaustId);
      const found = EXHAUST_PROFILES.find((e) => e.id === nextExhaustId);
      if (found && !found.dbKillerSupported) {
        setDbKillerInstalled(found.catInstalled);
      }
    },
    [ensureAudio],
  );

  useEffect(() => {
    let rafId = 0;
    let joltTimeoutId = 0;
    let lastTime = performance.now();
    let uiAccumulator = 0;

    const tick = (now: number) => {
      const rawDt = (now - lastTime) / 1000;
      lastTime = now;
      const dt = Math.max(0.001, Math.min(0.05, rawDt));

      const isTrackMode = viewModeRef.current === 'ROAD_TRACK';
      const activeGradePct = isTrackMode
        ? getRouteSampleAtDistance(
            routeIdRef.current,
            chassisRef.current.distanceM,
            controlsRef.current.inclinePct,
          ).gradePct
        : controlsRef.current.inclinePct;

      const stepControls: DrivetrainControls = {
        ...controlsRef.current,
        inclinePct: activeGradePct,
        allowHillRollback: isTrackMode,
      };

      const step = stepDrivetrainPhysics({
        preset,
        controls: stepControls,
        riderInput: riderStateRef.current,
        dt,
        currentThrottle: throttleRef.current,
        currentClutchEngagement: clutchEngagementRef.current,
        currentRpm: rpmRef.current,
        currentSpeedMps: speedMpsRef.current,
        runState: runStateRef.current,
        crankTimerSec: crankTimerRef.current,
        flareTimerSec: flareTimerRef.current,
        shiftCutTimerSec: shiftCutTimerRef.current,
        slipperActiveTimerSec: slipperTimerRef.current,
        kickbackAngleDeg: kickbackAngleRef.current,
        stallEventTriggered: false,
      });

      if (step.stallEventOccurred) {
        clearThrottleLock();
        stallJoltLiveRef.current = true;
        setStallJoltActive(true);
        window.clearTimeout(joltTimeoutId);
        joltTimeoutId = window.setTimeout(() => {
          stallJoltLiveRef.current = false;
          setStallJoltActive(false);
        }, 380);
      }

      const keySteer =
        (riderStateRef.current.steerRightHeld ? 1 : 0) -
        (riderStateRef.current.steerLeftHeld ? 1 : 0);
      const steerInput = keySteer !== 0 ? keySteer : riderStateRef.current.pointerSteerAxis;

      const chassisOut = stepChassisPhysics({
        preset,
        routeId: routeIdRef.current,
        manualInclinePct: controlsRef.current.inclinePct,
        steerInput,
        dt,
        speedMps: step.speedMps,
        netAccelMps2: step.netAccelMps2,
        driveForceN: step.driveForceN,
        brakeForceN: step.brakeForceN,
        engineBrakingTorqueNm: step.engineBrakingTorqueNm,
        overallRatio: step.overallRatio,
        slipperClutchActive: step.slipperClutchActive,
        runState: step.runState,
        clutchEngagement: step.clutchEngagement,
        throttle: step.effectiveThrottle,
        gearIndex: stepControls.gearIndex,
        brakeHeld: riderStateRef.current.brakeHeld,
        state: chassisRef.current,
      });
      chassisRef.current = chassisOut.state;

      runStateRef.current = step.runState;
      rpmRef.current = step.rpm;
      throttleRef.current = step.throttle;
      clutchEngagementRef.current = step.clutchEngagement;
      speedMpsRef.current = step.speedMps;
      crankTimerRef.current = step.crankTimerSec;
      flareTimerRef.current = step.flareTimerSec;
      shiftCutTimerRef.current = step.shiftCutTimerSec;
      slipperTimerRef.current = step.slipperActiveTimerSec;
      kickbackAngleRef.current = step.kickbackAngleDeg;
      brakeHeldLiveRef.current = riderStateRef.current.brakeHeld;
      lockedThrottleLiveRef.current = riderStateRef.current.lockedThrottle;
      isOverrunDecelLiveRef.current = step.isOverrunDecel;
      slipperActiveLiveRef.current = step.slipperClutchActive;
      gttActiveLiveRef.current = step.gttActive;

      if (step.runState === 'RUNNING' || step.runState === 'CRANKING' || step.rpm > 0) {
        const degPerSec = (step.rpm / 60) * 360;
        crankAngleRef.current = (crankAngleRef.current + degPerSec * dt) % 720;
      } else if (Math.abs(step.kickbackAngleDeg) > 0.05) {
        crankAngleRef.current =
          (720 + (crankAngleRef.current % 720) + step.kickbackAngleDeg * dt * 8) % 720;
      }

      const stress = evaluateMechanicalStress({
        preset,
        rpm: step.rpm,
        throttle: step.effectiveThrottle,
        gearIndex: stepControls.gearIndex,
        inclinePct: activeGradePct,
        speedKph: Math.max(0, step.speedKph),
        isStalled: step.runState === 'STALLED' || step.runState === 'OFF',
      });
      pistonSpeedMpsLiveRef.current = stress.pistonSpeedMps;
      luggingIndexPctLiveRef.current = stress.luggingIndexPct;

      audioRef.current?.update({
        rpm: step.rpm,
        throttle: step.effectiveThrottle,
        cylinderCount: preset.cylinderCount,
        strokeCycles: preset.strokeCycles,
        baseToneHz: preset.exhaustToneHz,
        speedMps: step.speedMps,
        dt,
        runState: step.runState,
        crankTimerSec: step.crankTimerSec,
        luggingIndexPct: stress.luggingIndexPct,
        shiftCutActive: step.shiftCutActive,
        stallEventOccurred: step.stallEventOccurred,
        isOverrunDecel: step.isOverrunDecel,
        exhaust: controlsRef.current.exhaust,
        dbKillerInstalled: controlsRef.current.dbKillerInstalled,
        onExhaustPop: (popEvt) => {
          exhaustFlameRef.current = {
            intensity: popEvt.intensity,
            isBlueFlame: popEvt.isBlueFlame,
            timestampMs: performance.now(),
          };
        },
      });

      const recentPopBoost =
        now - exhaustFlameRef.current.timestampMs < 130 ? 3.8 : 0;

      uiAccumulator += dt;
      if (uiAccumulator >= 0.032) {
        uiAccumulator = 0;
        setTelemetry({
          runState: step.runState,
          rpm: step.rpm,
          throttle: step.throttle,
          clutchEngagement: step.clutchEngagement,
          speedKph: step.speedKph,
          netAccelMps2: step.netAccelMps2,
          engineTorqueNm: step.engineTorqueNm,
          engineBrakingTorqueNm: step.engineBrakingTorqueNm,
          isOverrunDecel: step.isOverrunDecel,
          soundPressureDba: Math.min(118.5, step.soundPressureDba + recentPopBoost),
          driveForceN: step.driveForceN,
          resistForceN: step.resistForceN,
          overallRatio: step.overallRatio,
          coupledRpm: step.coupledRpm,
          wheelRps: step.wheelRps,
          shiftCutActive: step.shiftCutActive,
          slipperClutchActive: step.slipperClutchActive,
          gttActive: step.gttActive,
          starterInterlockBlocked: step.starterInterlockBlocked,
          liveRoadGradePct: activeGradePct,
          leanAngleDeg: chassisOut.state.leanAngleDeg,
          forkCompressionMm: chassisOut.state.forkCompressionMm,
          stress,
        });
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      window.clearTimeout(joltTimeoutId);
    };
  }, [clearThrottleLock, preset, riderStateRef]);

  const toggleMute = () => {
    ensureAudio();
    const nextMuted = !muted;
    setMuted(nextMuted);
    mutedRef.current = nextMuted;
    audioRef.current?.setMuted(nextMuted);
  };

  const { frontTeeth, rearTeeth, finalDriveRatio } = getEffectiveSprockets(preset, sprocketMod);
  const liveOverallRatio = getOverallRatio(preset, gearIndex, sprocketMod);
  const activeRouteProfile = getRouteProfile(routeId);

  const pistonShearGaugePct = Math.min(100, (telemetry.stress.pistonSpeedMps / 24) * 100);
  const rodInertiaGaugePct = Math.min(100, (telemetry.stress.peakPistonGs / 4500) * 100);
  const luggingPct = telemetry.stress.luggingIndexPct;
  const shouldFlashDownshift =
    telemetry.runState === 'RUNNING' && luggingPct > 35 && gearIndex > 1;

  const frictionBitePct = Math.round((1 - telemetry.clutchEngagement) * 100);
  const clutchEngagedPct = Math.round(telemetry.clutchEngagement * 100);

  const peakRefTorque = Math.max(25, preset.transmission.peakTorqueNm);
  const isEngineBraking =
    telemetry.engineBrakingTorqueNm > 0.5 && telemetry.engineTorqueNm < 0;
  const displayTorqueNm = isEngineBraking
    ? -telemetry.engineBrakingTorqueNm
    : telemetry.engineTorqueNm;
  const positiveBarPct =
    displayTorqueNm > 0 ? Math.min(50, (displayTorqueNm / peakRefTorque) * 50) : 0;
  const negativeBarPct =
    displayTorqueNm < 0
      ? Math.min(50, (Math.abs(displayTorqueNm) / (peakRefTorque * 0.55)) * 50)
      : 0;

  const isTrackOnlyLoud = telemetry.soundPressureDba >= 105;
  const dbaBarPct = Math.max(0, Math.min(100, ((telemetry.soundPressureDba - 40) / 76) * 100));

  return (
    <div className="lab-shell" data-mobile-tab={mobileTab} onPointerDown={ensureAudio}>
      <header className="lab-header">
        <div>
          <p className="eyebrow">WEBGL PBR POWERTRAIN &amp; RIDING SIMULATOR</p>
          <h1>Stroke &amp; Firing — 3D Road Simulator ⇄ Dyno Bench</h1>
        </div>
        <div className="header-controls">
          <div className="mode-toggle workspace-toggle" role="group" aria-label="Workspace View Mode">
            <button
              type="button"
              className={viewMode === 'ROAD_TRACK' ? 'active' : ''}
              onClick={() => handleSelectWorkspaceMode('ROAD_TRACK')}
              title="Switch to 3D Road Simulator (Tab)"
            >
              3D Road Sim
            </button>
            <button
              type="button"
              className={viewMode === 'LAB_BENCH' ? 'active' : ''}
              onClick={() => handleSelectWorkspaceMode('LAB_BENCH')}
              title="Switch to Full Dyno & Gearing Bench (Tab)"
            >
              Dyno Bench
            </button>
          </div>

          {viewMode === 'ROAD_TRACK' && (
            <>
              <div className="mode-toggle" role="group" aria-label="Weather and Lighting Preset">
                {WEATHER_OPTIONS.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    className={weather === w.id ? 'active' : ''}
                    onClick={() => setWeather(w.id)}
                  >
                    {w.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={`guide-btn ${graphicsQuality === 'ultra' ? 'pip-active' : ''}`}
                onClick={() =>
                  setGraphicsQuality((q) => (q === 'ultra' ? 'performance' : 'ultra'))
                }
                title="Toggle Ultra (PBR + HDR Bloom) vs Performance (60fps Laptop)"
              >
                {graphicsQuality === 'ultra' ? 'Graphics: Ultra (PBR + Bloom)' : 'Graphics: Performance (60fps)'}
              </button>
            </>
          )}

          {viewMode === 'LAB_BENCH' && (
            <div className="mode-toggle" role="group" aria-label="Simulation Mode">
              <button
                type="button"
                className={mode === 'ROAD_DYNO' ? 'active' : ''}
                onClick={() => setMode('ROAD_DYNO')}
              >
                On-Road Dyno
              </button>
              <button
                type="button"
                className={mode === 'FREE_REV' ? 'active' : ''}
                onClick={() => setMode('FREE_REV')}
              >
                Free-Rev Stand
              </button>
            </div>
          )}

          <button
            type="button"
            className="guide-btn"
            onClick={() => setShowTutorial((v) => !v)}
          >
            {showTutorial ? 'Hide Guide' : '? Guide'}
          </button>
          {!isInstalled && (
            <button
              type="button"
              className="install-btn"
              onClick={handleInstallApp}
              title={
                installPrompt
                  ? 'Install Stroke & Firing as a standalone app'
                  : 'Install as App (or use Browser Menu → Install / Add to Home Screen)'
              }
            >
              Install App
            </button>
          )}
          <button type="button" className="audio-btn" onClick={toggleMute}>
            {muted ? 'Unmute' : 'Mute'}
          </button>
        </div>
      </header>
      {iosInstallHint && !isInstalled && (
        <div className="install-hint-banner" role="status">
          <span>
            To install: tap your browser&apos;s <strong>Share</strong> or <strong>Menu (⋮)</strong> button and choose{' '}
            <strong>Add to Home Screen</strong> / <strong>Install App</strong>.
          </span>
          <button type="button" className="link-btn" onClick={() => setIosInstallHint(false)}>
            Dismiss
          </button>
        </div>
      )}

      <section className="preset-bar">
        {ENGINE_PRESETS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`preset-chip ${item.id === preset.id ? 'selected' : ''}`}
            onClick={() => handleSelectEngine(item.id)}
          >
            <span className="preset-dot" style={{ backgroundColor: item.accentColor }} />
            <span>{item.name}</span>
          </button>
        ))}
      </section>

      <section className="scenario-bar" aria-label="1-Click Scenario Presets">
        <span className="scenario-label">Scenarios:</span>
        {SCENARIO_PRESETS.map((sc) => (
          <button
            key={sc.id}
            type="button"
            className="scenario-chip"
            onClick={() => applyScenario(sc)}
          >
            {sc.label}
          </button>
        ))}
      </section>

      <section className="telemetry-strip tabular-nums">
        <div className="metric-card">
          <span className="metric-label">Engine State &amp; Speed</span>
          <strong className="metric-value">
            {telemetry.runState === 'STALLED'
              ? 'STALLED'
              : telemetry.runState === 'OFF'
                ? 'ENGINE OFF'
                : telemetry.runState === 'CRANKING'
                  ? `CRANKING · ${Math.round(telemetry.rpm)} RPM`
                  : `${Math.round(telemetry.rpm)} RPM`}
          </strong>
          <span className="metric-sub">
            Redline {preset.redlineRpm} · Coupled {Math.round(telemetry.coupledRpm)} RPM
          </span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Road Speed &amp; Grade</span>
          <strong className="metric-value">
            {telemetry.speedKph < -0.5
              ? `REV ${Math.abs(telemetry.speedKph).toFixed(1)} km/h`
              : `${Math.max(0, telemetry.speedKph).toFixed(1)} km/h`}
          </strong>
          <span className="metric-sub">
            {telemetry.netAccelMps2 >= 0 ? '+' : ''}
            {telemetry.netAccelMps2.toFixed(2)} m/s² · Grade {telemetry.liveRoadGradePct.toFixed(1)}%
          </span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Gear &amp; Overall Ratio</span>
          <strong className="metric-value">
            {gearIndex === 0 ? 'N' : `G${gearIndex}`} ·{' '}
            {liveOverallRatio > 0 ? `${liveOverallRatio.toFixed(2)}:1` : '—'}
          </strong>
          <span className="metric-sub">
            Final {frontTeeth}T / {rearTeeth}T ({finalDriveRatio.toFixed(2)}:1)
          </span>
        </div>
        <div className="metric-card">
          <span className="metric-label">
            {isEngineBraking ? 'ENGINE BRAKING (Drag)' : 'Engine Torque & Drive'}
          </span>
          <strong className={`metric-value ${isEngineBraking ? 'torque-neg' : 'torque-pos'}`}>
            {displayTorqueNm >= 0 ? '+' : ''}
            {displayTorqueNm.toFixed(1)} Nm
          </strong>
          <div className="bipolar-track" title="Negative Engine Braking vs Positive Drive Torque">
            <div className="bipolar-center" />
            {negativeBarPct > 0 && (
              <div
                className="bipolar-neg"
                style={{ width: `${negativeBarPct}%`, right: '50%' }}
              />
            )}
            {positiveBarPct > 0 && (
              <div
                className="bipolar-pos"
                style={{ width: `${positiveBarPct}%`, left: '50%' }}
              />
            )}
          </div>
          <span className="metric-sub">
            Drive {Math.round(telemetry.driveForceN)} N · Resist {Math.round(telemetry.resistForceN)} N
          </span>
        </div>
        <div className="metric-card status-card">
          <span className="metric-label">Health &amp; Telemetry</span>
          <strong className="metric-value">{telemetry.stress.healthState}</strong>
          <div className="badges-row">
            {shouldFlashDownshift && (
              <span className="badge badge-flash-downshift">DOWNSHIFT!</span>
            )}
            {isEngineBraking && <span className="badge badge-info">ENGINE BRAKING</span>}
            {telemetry.starterInterlockBlocked && (
              <span className="badge badge-warn">PULL CLUTCH [SPACE] OR [N]</span>
            )}
            {telemetry.slipperClutchActive && (
              <span className="badge badge-warn">SLIPPER CLUTCH ACTIVE</span>
            )}
            {telemetry.gttActive && <span className="badge badge-ok">GTT ANTI-STALL</span>}
            {telemetry.shiftCutActive && <span className="badge badge-info">75ms SHIFT CUT</span>}
            {rider.lockedThrottleUi > 0.01 && (
              <span className="badge badge-ok">
                CRUISE LOCKED @ {Math.round(rider.lockedThrottleUi * 100)}%
              </span>
            )}
          </div>
        </div>
      </section>

      {/* 3D PBR ROAD SIMULATOR STAGE */}
      {viewMode === 'ROAD_TRACK' && (
        <section className="panel road-track-panel tabular-nums" aria-label="3D Road Simulator">
          <div className="panel-head-inline">
            <div className="route-selector-group">
              <h2>3D Stylized Road Viewport</h2>
              <div className="route-pills">
                {ROAD_ROUTES.map((route) => (
                  <button
                    key={route.id}
                    type="button"
                    className={`route-pill ${routeId === route.id ? 'active' : ''}`}
                    onClick={() => {
                      ensureAudio();
                      setRouteId(route.id);
                      chassisRef.current = createInitialChassisState();
                    }}
                  >
                    {route.shortName}
                  </button>
                ))}
              </div>
            </div>
            <div className="track-toolbar">
              <button
                type="button"
                className={`link-btn ${highBeamOn ? 'pip-active' : ''}`}
                onClick={handleToggleHighBeam}
                title="Toggle LED Projector High-Beam (H)"
              >
                {highBeamOn ? '[H] High-Beam: ON' : '[H] High-Beam: LOW'}
              </button>
              <button
                type="button"
                className={`link-btn ${showXrayPip ? 'pip-active' : ''}`}
                onClick={() => setShowXrayPip((v) => !v)}
              >
                {showXrayPip ? 'X-Ray ON' : 'X-Ray OFF'}
              </button>
              <button
                type="button"
                className={`link-btn ${benchDrawerOpen ? 'pip-active' : ''}`}
                onClick={() => setBenchDrawerOpen((v) => !v)}
              >
                {benchDrawerOpen ? 'Hide Bench Drawer ▲' : 'Dyno & Sprocket Drawer ▼'}
              </button>
              <button type="button" className="link-btn" onClick={resetRoadRun}>
                Reset Run
              </button>
            </div>
          </div>

          <div className="road-stage-wrap">
            <RoadViewport3D
              preset={preset}
              exhaust={exhaust}
              routeId={routeId}
              cameraMode={cameraMode}
              weather={weather}
              highBeamOn={highBeamOn}
              graphicsQuality={graphicsQuality}
              gearIndex={gearIndex}
              manualInclinePct={inclinePct}
              liveRefs={liveViewportRefs}
            />

            {/* Top-Right Camera Angle Pill */}
            <button
              type="button"
              className="camera-pill-overlay"
              onClick={handleCycleCamera}
              title="Switch Camera Angle (V)"
            >
              [V] {CAMERA_LABELS[cameraMode]}
            </button>

            {/* Top-Left Glassmorphic X-Ray Engine Cutaway & Mini-Dyno Pod */}
            {showXrayPip && (
              <XRayEnginePip
                preset={preset}
                exhaust={exhaust}
                crankAngleRef={crankAngleRef}
                rpmRef={rpmRef}
                throttleRef={throttleRef}
                exhaustFlameRef={exhaustFlameRef}
                rpm={telemetry.rpm}
                throttle={telemetry.throttle}
                runState={telemetry.runState}
                gearIndex={gearIndex}
                speedKph={telemetry.speedKph}
                stress={telemetry.stress}
                sprocketMod={sprocketMod}
                shiftCutActive={telemetry.shiftCutActive}
                slipperClutchActive={telemetry.slipperClutchActive}
                gttActive={telemetry.gttActive}
                starterInterlockBlocked={telemetry.starterInterlockBlocked}
                stallJoltActive={stallJoltActive}
                isOverrunDecel={telemetry.isOverrunDecel}
                engineBrakingTorqueNm={telemetry.engineBrakingTorqueNm}
                onClose={() => setShowXrayPip(false)}
              />
            )}
          </div>

          {/* Steering / Lean Bar */}
          <div className="steer-strip">
            <div className="steer-bar-group">
              <span className="panel-meta">
                Steer / Lean (<code>←/→</code> or <code>Q/R</code>):{' '}
                <strong>
                  {telemetry.leanAngleDeg >= 0 ? '+' : ''}
                  {telemetry.leanAngleDeg.toFixed(0)}°
                </strong>{' '}
                · Fork <strong>{Math.round(telemetry.forkCompressionMm)} mm</strong> ·{' '}
                <strong>{telemetry.soundPressureDba.toFixed(1)} dBA</strong>
              </span>
              <div className="steer-slider-row">
                <button
                  type="button"
                  className="link-btn"
                  onPointerDown={() => rider.setSteerLeftHold(true)}
                  onPointerUp={() => rider.setSteerLeftHold(false)}
                  onPointerLeave={() => rider.setSteerLeftHold(false)}
                >
                  ← Lean L
                </button>
                <input
                  type="range"
                  min={-100}
                  max={100}
                  value={Math.round(rider.steerAxisUi * 100)}
                  onChange={(e) => rider.setPointerSteerAxis(Number(e.target.value) / 100)}
                  onPointerUp={() => rider.setPointerSteerAxis(0)}
                  aria-label="Motorcycle Lean Angle Steering"
                  className="steer-range"
                />
                <button
                  type="button"
                  className="link-btn"
                  onPointerDown={() => rider.setSteerRightHold(true)}
                  onPointerUp={() => rider.setSteerRightHold(false)}
                  onPointerLeave={() => rider.setSteerRightHold(false)}
                >
                  Lean R →
                </button>
              </div>
            </div>

            {activeRouteProfile.usesManualIncline && (
              <div className="dyno-strip-tuning">
                <label htmlFor="track-incline-slider" className="panel-meta">
                  Strip Incline: <strong>{inclinePct.toFixed(1)}%</strong>
                </label>
                <input
                  id="track-incline-slider"
                  type="range"
                  min={0}
                  max={14}
                  step={0.5}
                  value={inclinePct}
                  onChange={(e) => setInclinePct(Number(e.target.value))}
                />
              </div>
            )}
          </div>

          {/* Collapsible Bottom Bench Drawer */}
          {benchDrawerOpen && (
            <div className="bench-drawer-body">
              <div className="drawer-tuning-row">
                <div className="slider-group">
                  <label htmlFor="drawer-front-sprocket">
                    <span>
                      Front Sprocket (
                      {sprocketMod.frontDelta >= 0
                        ? `+${sprocketMod.frontDelta}`
                        : sprocketMod.frontDelta}
                      T)
                    </span>
                    <strong>{frontTeeth}T</strong>
                  </label>
                  <input
                    id="drawer-front-sprocket"
                    type="range"
                    min={-2}
                    max={2}
                    step={1}
                    value={sprocketMod.frontDelta}
                    onChange={(e) =>
                      setSprocketMod((prev) => ({ ...prev, frontDelta: Number(e.target.value) }))
                    }
                  />
                </div>
                <div className="slider-group">
                  <label htmlFor="drawer-rear-sprocket">
                    <span>
                      Rear Sprocket (
                      {sprocketMod.rearDelta >= 0
                        ? `+${sprocketMod.rearDelta}`
                        : sprocketMod.rearDelta}
                      T)
                    </span>
                    <strong>{rearTeeth}T</strong>
                  </label>
                  <input
                    id="drawer-rear-sprocket"
                    type="range"
                    min={-5}
                    max={5}
                    step={1}
                    value={sprocketMod.rearDelta}
                    onChange={(e) =>
                      setSprocketMod((prev) => ({ ...prev, rearDelta: Number(e.target.value) }))
                    }
                  />
                </div>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => setSprocketMod({ frontDelta: 0, rearDelta: 0 })}
                >
                  Reset Stock Gearing
                </button>
              </div>

              <div className="drawer-charts-grid">
                <div className="panel">
                  <DynoCurveChart
                    preset={preset}
                    rpmRef={rpmRef}
                    throttleRef={throttleRef}
                    gearIndex={gearIndex}
                    sprocketMod={sprocketMod}
                    isStalled={telemetry.runState !== 'RUNNING'}
                    exhaust={exhaust}
                  />
                </div>
                <div className="panel">
                  <GearingSawtoothChart
                    preset={preset}
                    sprocketMod={sprocketMod}
                    gearIndex={gearIndex}
                    rpm={telemetry.rpm}
                    speedKph={Math.max(0, telemetry.speedKph)}
                  />
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {viewMode === 'LAB_BENCH' && (
        <div className="mobile-tab-bar" role="tablist" aria-label="Mobile View Switcher">
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'lab'}
            className={mobileTab === 'lab' ? 'active' : ''}
            onClick={() => setMobileTab('lab')}
          >
            Engine &amp; Scope
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'charts'}
            className={mobileTab === 'charts' ? 'active' : ''}
            onClick={() => setMobileTab('charts')}
          >
            Dyno &amp; Gears
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'setup'}
            className={mobileTab === 'setup' ? 'active' : ''}
            onClick={() => setMobileTab('setup')}
          >
            Exhaust &amp; Setup
          </button>
        </div>
      )}

      {/* Exhaust & Acoustics Bench */}
      <section
        className={`panel exhaust-bench tabular-nums ${viewMode === 'LAB_BENCH' ? 'mob-section-setup' : ''}`}
        aria-label="Exhaust and Acoustics Bench"
      >
        <div className="panel-head-inline">
          <div>
            <h2>Exhaust &amp; Acoustics Bench (Web Audio Waveguide)</h2>
            <span className="panel-meta">
              Click live while riding — Quarter-wave delay resonator, material formants &amp; overrun pops
            </span>
          </div>
          <div className="db-killer-wrap">
            <span className="panel-meta">dB Killer Baffle:</span>
            <button
              type="button"
              className={`db-killer-btn ${
                !exhaust.dbKillerSupported
                  ? 'disabled'
                  : dbKillerInstalled
                    ? 'baffle-in'
                    : 'baffle-out'
              }`}
              disabled={!exhaust.dbKillerSupported}
              onClick={() => {
                ensureAudio();
                setDbKillerInstalled((prev) => !prev);
              }}
              title={
                exhaust.dbKillerSupported
                  ? 'Toggle removable dB Killer baffle (+4.5 dBA & 1.45× low-pass opening when OUT)'
                  : exhaust.catInstalled
                    ? 'Stock OEM catalytic muffler has a fixed internal baffle'
                    : 'SC-Project CRT open titanium mesh has no dB killer'
              }
            >
              {!exhaust.dbKillerSupported
                ? exhaust.catInstalled
                  ? 'dB Killer: FIXED OEM'
                  : 'dB Killer: NONE (OPEN)'
                : dbKillerInstalled
                  ? 'dB Killer: IN'
                  : 'dB Killer: OUT (+4.5 dB)'}
            </button>
          </div>
        </div>

        <div className="exhaust-cards">
          {EXHAUST_PROFILES.map((item) => {
            const isSelected = item.id === exhaust.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`exhaust-card ${isSelected ? 'selected' : ''}`}
                onClick={() => handleSelectExhaust(item.id)}
              >
                <div className="exhaust-card-top">
                  <span
                    className="preset-dot"
                    style={{ backgroundColor: item.accentColor }}
                  />
                  <strong>{item.shortName}</strong>
                </div>
                <div className="exhaust-card-meta">
                  <span className="material-pill">{item.materialBadge}</span>
                  <span>{item.pipeLengthM.toFixed(2)}m</span>
                </div>
                <span className="exhaust-dyno-note">{item.dynoNote}</span>
              </button>
            );
          })}
        </div>
      </section>

      {viewMode === 'LAB_BENCH' && (
        <main className="main-grid">
          <div className="visual-column">
            <div className="panel mob-section-lab">
              <div className="panel-head">
                <h2>Cutaway Mechanism &amp; Sprocket Ratio CAD</h2>
                <span className="panel-meta">
                  {preset.configuration} · {preset.boreMm}×{preset.strokeMm} mm
                </span>
              </div>
              <EngineCadCanvas
                preset={preset}
                crankAngleRef={crankAngleRef}
                rpm={telemetry.rpm}
                throttle={telemetry.throttle}
                runState={telemetry.runState}
                gearIndex={gearIndex}
                speedKph={Math.max(0, telemetry.speedKph)}
                stress={telemetry.stress}
                sprocketMod={sprocketMod}
                shiftCutActive={telemetry.shiftCutActive}
                slipperClutchActive={telemetry.slipperClutchActive}
                gttActive={telemetry.gttActive}
                starterInterlockBlocked={telemetry.starterInterlockBlocked}
                stallJoltActive={stallJoltActive}
                isOverrunDecel={telemetry.isOverrunDecel}
                engineBrakingTorqueNm={telemetry.engineBrakingTorqueNm}
                exhaustFlameRef={exhaustFlameRef}
              />
            </div>

            <div className="panel mob-section-charts">
              <DynoCurveChart
                preset={preset}
                rpmRef={rpmRef}
                throttleRef={throttleRef}
                gearIndex={gearIndex}
                sprocketMod={sprocketMod}
                isStalled={telemetry.runState !== 'RUNNING'}
                exhaust={exhaust}
              />
            </div>

            <div className="panel mob-section-charts">
              <GearingSawtoothChart
                preset={preset}
                sprocketMod={sprocketMod}
                gearIndex={gearIndex}
                rpm={telemetry.rpm}
                speedKph={Math.max(0, telemetry.speedKph)}
              />
            </div>

            <div className="sub-visuals mob-section-lab">
              <div className="panel">
                <div className="panel-head">
                  <h3>Firing &amp; Crank Phase</h3>
                  <span className="panel-meta">{preset.firingOrder}</span>
                </div>
                <FiringPhaseWheel preset={preset} crankAngleRef={crankAngleRef} />
              </div>
              <div className="panel tabular-nums">
                <div className="panel-head">
                  <h3>Cylinder &amp; Exhaust Oscilloscope</h3>
                  <div className="spl-readout-wrap">
                    <span className={`spl-value ${isTrackOnlyLoud ? 'spl-crit' : ''}`}>
                      {telemetry.soundPressureDba.toFixed(1)} dBA
                    </span>
                    {isTrackOnlyLoud && (
                      <span className="badge badge-flash-downshift">TRACK ONLY — 105+ dBA</span>
                    )}
                  </div>
                </div>
                <div className="spl-meter-track" title="Live Acoustic Sound Pressure Level (dBA)">
                  <div
                    className={`spl-meter-fill ${
                      telemetry.soundPressureDba >= 105
                        ? 'led-crit'
                        : telemetry.soundPressureDba >= 94
                          ? 'led-amber'
                          : 'led-mono'
                    }`}
                    style={{ width: `${dbaBarPct}%` }}
                  />
                </div>
                <OscilloscopeCanvas
                  preset={preset}
                  crankAngleRef={crankAngleRef}
                  rpm={telemetry.rpm}
                  throttle={telemetry.throttle}
                />
              </div>
            </div>
          </div>

          <aside className="controls-column mob-section-setup">
            <div className="panel tabular-nums">
              <div className="panel-head-inline">
                <h2>3-Axis Stress Telemetry HUD</h2>
                {shouldFlashDownshift && (
                  <span className="badge badge-flash-downshift">DOWNSHIFT!</span>
                )}
              </div>
              <p className="stress-note">{telemetry.stress.summaryNote}</p>

              <div className="stress-axis">
                <div className="axis-header">
                  <span>PISTON SHEAR (m/s)</span>
                  <strong>{telemetry.stress.pistonSpeedMps.toFixed(1)} / 24.0 m/s</strong>
                </div>
                <div className="led-track">
                  <div
                    className={`led-fill ${
                      telemetry.stress.pistonSpeedMps >= 18
                        ? 'led-crit'
                        : telemetry.stress.pistonSpeedMps >= 14
                          ? 'led-amber'
                          : 'led-mono'
                    }`}
                    style={{ width: `${pistonShearGaugePct}%` }}
                  />
                </div>
              </div>

              <div className="stress-axis">
                <div className="axis-header">
                  <span>ROD INERTIA (G)</span>
                  <strong>{Math.round(telemetry.stress.peakPistonGs).toLocaleString()} G</strong>
                </div>
                <div className="led-track">
                  <div
                    className={`led-fill ${
                      telemetry.stress.rodTensileStressPct >= 75
                        ? 'led-crit'
                        : telemetry.stress.rodTensileStressPct >= 45
                          ? 'led-amber'
                          : 'led-mono'
                    }`}
                    style={{ width: `${rodInertiaGaugePct}%` }}
                  />
                </div>
              </div>

              <div className="stress-axis">
                <div className="axis-header">
                  <span>CRANK LUGGING (%)</span>
                  <strong>{Math.round(luggingPct)}%</strong>
                </div>
                <div className="led-track">
                  <div
                    className={`led-fill ${
                      luggingPct >= 60 ? 'led-crit' : luggingPct > 35 ? 'led-amber' : 'led-mono'
                    }`}
                    style={{ width: `${Math.min(100, luggingPct)}%` }}
                  />
                </div>
              </div>
            </div>

            <div className="panel tabular-nums">
              <h2>Road Grade &amp; Live Sprocket Mod</h2>
              <div className="slider-group">
                <label htmlFor="incline-slider">
                  <span>Hill Grade</span>
                  <strong>{inclinePct.toFixed(1)}%</strong>
                </label>
                <input
                  id="incline-slider"
                  type="range"
                  min={0}
                  max={12}
                  step={0.5}
                  value={inclinePct}
                  onChange={(e) => setInclinePct(Number(e.target.value))}
                />
              </div>

              <div className="panel-head-inline">
                <h3>Sprocket Teeth</h3>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => setSprocketMod({ frontDelta: 0, rearDelta: 0 })}
                >
                  Reset Stock
                </button>
              </div>

              <div className="slider-group">
                <label htmlFor="front-sprocket-slider">
                  <span>
                    Front Sprocket (
                    {sprocketMod.frontDelta >= 0
                      ? `+${sprocketMod.frontDelta}`
                      : sprocketMod.frontDelta}
                    T)
                  </span>
                  <strong>{frontTeeth}T</strong>
                </label>
                <input
                  id="front-sprocket-slider"
                  type="range"
                  min={-2}
                  max={2}
                  step={1}
                  value={sprocketMod.frontDelta}
                  onChange={(e) =>
                    setSprocketMod((prev) => ({ ...prev, frontDelta: Number(e.target.value) }))
                  }
                />
              </div>

              <div className="slider-group">
                <label htmlFor="rear-sprocket-slider">
                  <span>
                    Rear Sprocket (
                    {sprocketMod.rearDelta >= 0
                      ? `+${sprocketMod.rearDelta}`
                      : sprocketMod.rearDelta}
                    T)
                  </span>
                  <strong>{rearTeeth}T</strong>
                </label>
                <input
                  id="rear-sprocket-slider"
                  type="range"
                  min={-5}
                  max={5}
                  step={1}
                  value={sprocketMod.rearDelta}
                  onChange={(e) =>
                    setSprocketMod((prev) => ({ ...prev, rearDelta: Number(e.target.value) }))
                  }
                />
              </div>
            </div>
          </aside>
        </main>
      )}

      <RidingTutorialOverlay
        isOpen={showTutorial}
        onClose={closeTutorial}
        gearIndex={gearIndex}
        rpm={telemetry.rpm}
        speedKph={Math.max(0, telemetry.speedKph)}
        lockedThrottle={rider.lockedThrottleUi}
        runState={telemetry.runState}
        idleRpm={preset.idleRpm}
      />

      <footer className="cockpit-bar tabular-nums" aria-label="Handlebar Cockpit Controls">
        <div className="cockpit-group cockpit-ignition">
          <button
            type="button"
            className={`cockpit-btn starter-btn ${rider.starterHeldUi ? 'active-gold' : ''}`}
            onPointerDown={() => rider.setStarterHold(true)}
            onPointerUp={() => rider.setStarterHold(false)}
            onPointerLeave={() => rider.setStarterHold(false)}
            onPointerCancel={() => rider.setStarterHold(false)}
          >
            <span className="key-hint">[E] </span>Starter
          </button>
          <button
            type="button"
            className="cockpit-btn kill-btn"
            onClick={rider.triggerKillswitch}
          >
            <span className="key-hint">[K] </span>Kill
          </button>
        </div>

        <div className="cockpit-group clutch-group cockpit-clutch">
          <button
            type="button"
            className={`cockpit-btn auto-clutch-btn ${autoClutch ? 'active-emerald' : 'active-amber'}`}
            onClick={() => setAutoClutch((prev) => !prev)}
            title="Auto-Clutch feathers 1st-gear launch smoothly when you twist W; switch to Manual Clutch to practice raw Space-bar clutch launches and stalls."
          >
            <span className="key-hint">Launch: </span>
            {autoClutch ? 'Auto-Clutch' : 'Manual Clutch'}
          </button>
          <button
            type="button"
            className={`cockpit-btn ${rider.clutchPulledUi ? 'active-cyan' : ''}`}
            onPointerDown={() => rider.setClutchPulledHold(true)}
            onPointerUp={() => rider.setClutchPulledHold(false)}
            onPointerLeave={() => rider.setClutchPulledHold(false)}
            onPointerCancel={() => rider.setClutchPulledHold(false)}
          >
            <span className="key-hint">[Space] </span>Clutch ({frictionBitePct}%)
          </button>
          <div className="bite-bar-wrap" title="Clutch Friction-Zone Bite">
            <div className="bite-bar-labels">
              <span>Bite</span>
              <strong>{clutchEngagedPct}%</strong>
            </div>
            <div className="bite-track">
              <div className="bite-fill" style={{ width: `${clutchEngagedPct}%` }} />
            </div>
          </div>
        </div>

        <div className="cockpit-group cockpit-gears">
          <button type="button" className="cockpit-btn gear-step" onClick={rider.triggerDownshift}>
            <span className="key-hint">[A] </span>Gear ↓
          </button>
          <button
            type="button"
            className={`cockpit-btn gear-step ${gearIndex === 0 ? 'active-amber' : ''}`}
            onClick={rider.triggerNeutral}
          >
            N
          </button>
          <button type="button" className="cockpit-btn gear-step" onClick={rider.triggerUpshift}>
            <span className="key-hint">[D] </span>Gear ↑
          </button>
        </div>

        <div className="cockpit-group throttle-group cockpit-throttle">
          <button
            type="button"
            className={`cockpit-btn throttle-hold-btn ${rider.throttleUpHeldUi ? 'active-emerald' : ''}`}
            onPointerDown={() => rider.setThrottleUpHold(true)}
            onPointerUp={() => rider.setThrottleUpHold(false)}
            onPointerLeave={() => rider.setThrottleUpHold(false)}
            onPointerCancel={() => rider.setThrottleUpHold(false)}
          >
            <span className="key-hint">[Hold W] </span>+ Throttle
          </button>
          <button
            type="button"
            className={`cockpit-btn lock-btn ${rider.lockedThrottleUi > 0.01 ? 'locked' : ''}`}
            onClick={() => rider.toggleLockThrottle(throttleRef.current)}
          >
            {rider.lockedThrottleUi > 0.01
              ? `Unlock (${Math.round(rider.lockedThrottleUi * 100)}%)`
              : 'Lock'}
          </button>
          <div className="throttle-meter-wrap">
            <div className="throttle-meter-track">
              <div
                className="throttle-meter-fill"
                style={{ width: `${Math.min(100, Math.round(telemetry.throttle * 100))}%` }}
              />
              {rider.lockedThrottleUi > 0.01 && (
                <div
                  className="cruise-pin"
                  style={{ left: `${Math.min(100, Math.round(rider.lockedThrottleUi * 100))}%` }}
                  title={`CRUISE LOCKED @ ${Math.round(rider.lockedThrottleUi * 100)}%`}
                />
              )}
            </div>
            <div className="throttle-meter-meta">
              <span>Live: {Math.round(telemetry.throttle * 100)}%</span>
              {rider.lockedThrottleUi > 0.01 && (
                <strong className="cruise-tag">
                  LOCKED @ {Math.round(rider.lockedThrottleUi * 100)}%
                </strong>
              )}
            </div>
          </div>
        </div>

        <div className="cockpit-group cockpit-brake">
          <button
            type="button"
            className={`cockpit-btn brake-btn ${rider.brakeHeldUi ? 'active-red' : ''}`}
            onPointerDown={() => rider.setBrakeHold(true)}
            onPointerUp={() => rider.setBrakeHold(false)}
            onPointerLeave={() => rider.setBrakeHold(false)}
            onPointerCancel={() => rider.setBrakeHold(false)}
          >
            <span className="key-hint">[Hold S] </span>Brake
          </button>
        </div>
      </footer>
    </div>
  );
}

export default App;
