import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ENGINE_PRESETS } from './data/engines';
import type { EnginePreset } from './data/engines';
import { computeSoundPressureDba, EXHAUST_PROFILES } from './data/exhausts';
import type { ExhaustProfile } from './data/exhausts';
import { getRouteSampleAtDistance, ROAD_ROUTES } from './data/routes';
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
  getOverallRatio,
  resetSharedRevLimiterState,
  stepDrivetrainPhysics,
} from './physics/drivetrain';
import type {
  DrivetrainControls,
  DrivetrainMode,
  EngineRunState,
  SprocketMod,
} from './physics/drivetrain';
import { evaluateMechanicalStress } from './physics/stress';
import type { MechanicalStressReport } from './physics/stress';
import { createInitialChassisState, stepChassisDynamics } from './physics/chassis';
import type { ChassisState } from './physics/chassis';
import './App.css';

interface LocalDrivetrainState extends DrivetrainControls {
  rpm: number;
  throttle: number;
  clutchEngagement: number;
  speedMps: number;
}

type WorkspaceViewMode = 'LAB_BENCH' | 'ROAD_TRACK';
export type RideAssistMode = 'ARCADE_ASSIST' | 'MANUAL_SIM';

const CAMERA_ORDER: readonly RoadCameraMode[] = ['pov', 'side', 'chase', 'orbit'];
const CAMERA_LABELS: Record<RoadCameraMode, string> = {
  pov: 'Cam 1: Handlebar POV',
  side: 'Cam 2: Chase Cam',
  chase: 'Cam 3: Exhaust Cam',
  orbit: 'Cam 4: 360° Orbit',
};

const WEATHER_OPTIONS: readonly { id: WeatherPreset; label: string }[] = [
  { id: 'golden-dusk', label: 'Golden Dusk' },
  { id: 'night-touge', label: 'Night Touge' },
  { id: 'monsoon-wet', label: 'Monsoon Wet' },
];

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface TelemetrySnapshot {
  rpm: number;
  throttle: number;
  clutchEngagement: number;
  speedKph: number;
  wheelTorqueNm: number;
  wheelPowerPs: number;
  firingFreqHz: number;
  engineBrakingTorqueNm: number;
  isOverrunDecel: boolean;
  shiftCutActive: boolean;
  slipperClutchActive: boolean;
  gttActive: boolean;
  runState: EngineRunState;
  starterInterlockBlocked: boolean;
  batteryVoltage: number;
  soundPressureDba: number;
  exhaustHeaderTempC: number;
  exhaustMufflerTempC: number;
  leanAngleDeg: number;
  forkCompressionMm: number;
  distanceM: number;
  liveRoadGradePct: number;
  routeSectionLabel: string;
  time0To100Sec: number | null;
  sprintElapsedSec: number;
  sprintActive: boolean;
  stress: MechanicalStressReport;
}

function buildInitialTelemetry(
  preset: EnginePreset,
  gearIndex: number,
  _sprocketMod: SprocketMod,
  exhaust: ExhaustProfile,
  dbKillerInstalled: boolean,
  initialRunState: EngineRunState = 'RUNNING',
): TelemetrySnapshot {
  const startRpm = initialRunState === 'RUNNING' ? preset.idleRpm : 0;
  const cyclesPerRev = preset.strokeCycles === 2 ? 1 : 0.5;
  const baseDba = computeSoundPressureDba({
    exhaust,
    dbKillerInstalled,
    rpm: startRpm,
    idleRpm: preset.idleRpm,
    redlineRpm: preset.redlineRpm,
    throttle: 0,
    isRunning: initialRunState === 'RUNNING',
    isCranking: false,
    popActive: false,
  });
  return {
    rpm: startRpm,
    throttle: 0,
    clutchEngagement: 1,
    speedKph: 0,
    wheelTorqueNm: 0,
    wheelPowerPs: 0,
    firingFreqHz: Number(((startRpm / 60) * preset.cylinderCount * cyclesPerRev).toFixed(1)),
    engineBrakingTorqueNm: 0,
    isOverrunDecel: false,
    shiftCutActive: false,
    slipperClutchActive: false,
    gttActive: false,
    runState: initialRunState,
    starterInterlockBlocked: false,
    batteryVoltage: 12.6,
    soundPressureDba: baseDba,
    exhaustHeaderTempC: initialRunState === 'RUNNING' ? 195 : 28,
    exhaustMufflerTempC: initialRunState === 'RUNNING' ? 88 : 28,
    leanAngleDeg: 0,
    forkCompressionMm: 18,
    distanceM: 0,
    liveRoadGradePct: 0,
    routeSectionLabel: 'MAHE – NH-66 LAUNCH STRAIGHT',
    time0To100Sec: null,
    sprintElapsedSec: 0,
    sprintActive: false,
    stress: evaluateMechanicalStress({
      preset,
      rpm: startRpm,
      throttle: 0,
      gearIndex,
      inclinePct: 0,
      speedKph: 0,
      isStalled: initialRunState !== 'RUNNING',
    }),
  };
}

export function App() {
  const [presetId, setPresetId] = useState<string>(ENGINE_PRESETS[0].id);
  const preset = useMemo<EnginePreset>(
    () => ENGINE_PRESETS.find((e) => e.id === presetId) ?? ENGINE_PRESETS[0],
    [presetId],
  );

  const [exhaustId, setExhaustId] = useState<string>(EXHAUST_PROFILES[0].id);
  const exhaust = useMemo<ExhaustProfile>(
    () => EXHAUST_PROFILES.find((e) => e.id === exhaustId) ?? EXHAUST_PROFILES[0],
    [exhaustId],
  );
  const [dbKillerInstalled, setDbKillerInstalled] = useState<boolean>(true);

  const [viewMode, setViewMode] = useState<WorkspaceViewMode>('ROAD_TRACK');
  const [assistMode, setAssistMode] = useState<RideAssistMode>('ARCADE_ASSIST');
  const [routeId, setRouteId] = useState<RoadRouteId>('malabar-nh66');
  const [cameraMode, setCameraMode] = useState<RoadCameraMode>('pov');
  const [weather, setWeather] = useState<WeatherPreset>('golden-dusk');
  const [highBeamOn, setHighBeamOn] = useState<boolean>(false);
  const [graphicsQuality, setGraphicsQuality] = useState<GraphicsQuality>('ultra');
  const [showXrayPip, setShowXrayPip] = useState<boolean>(false);
  const [benchDrawerOpen, setBenchDrawerOpen] = useState<boolean>(false);
  const [quickLaunchOpen, setQuickLaunchOpen] = useState<boolean>(true);

  const [mode, setMode] = useState<DrivetrainMode>('ROAD_DYNO');
  const [gearIndex, setGearIndex] = useState<number>(1);
  const [sprocketMod, setSprocketMod] = useState<SprocketMod>({
    frontDelta: 0,
    rearDelta: 0,
  });
  const [inclinePct, setInclinePct] = useState<number>(0);
  const [autoClutch, setAutoClutch] = useState<boolean>(true);
  const [muted, setMuted] = useState<boolean>(false);
  const [audioReady, setAudioReady] = useState<boolean>(false);
  const [stallJoltActive, setStallJoltActive] = useState<boolean>(false);
  const [tutorialOpen, setTutorialOpen] = useState<boolean>(false);
  const [installPromptEvent, setInstallPromptEvent] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalonePwa, setIsStandalonePwa] = useState<boolean>(() =>
    window.matchMedia('(display-mode: standalone)').matches,
  );
  const [installHintDismissed, setInstallHintDismissed] = useState<boolean>(false);

  const presetRef = useRef<EnginePreset>(preset);
  const exhaustRef = useRef<ExhaustProfile>(exhaust);
  const dbKillerRef = useRef<boolean>(dbKillerInstalled);
  const modeRef = useRef<DrivetrainMode>(mode);
  const gearRef = useRef<number>(gearIndex);
  const sprocketRef = useRef<SprocketMod>(sprocketMod);
  const inclineRef = useRef<number>(inclinePct);
  const autoClutchRef = useRef<boolean>(true);
  const mutedRef = useRef<boolean>(muted);
  const assistModeRef = useRef<RideAssistMode>('ARCADE_ASSIST');
  const autoShiftCooldownRef = useRef<number>(0);

  useEffect(() => {
    presetRef.current = preset;
  }, [preset]);
  useEffect(() => {
    exhaustRef.current = exhaust;
  }, [exhaust]);
  useEffect(() => {
    dbKillerRef.current = dbKillerInstalled;
  }, [dbKillerInstalled]);
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);
  useEffect(() => {
    gearRef.current = gearIndex;
  }, [gearIndex]);
  useEffect(() => {
    sprocketRef.current = sprocketMod;
  }, [sprocketMod]);
  useEffect(() => {
    inclineRef.current = inclinePct;
  }, [inclinePct]);
  useEffect(() => {
    autoClutchRef.current = autoClutch;
  }, [autoClutch]);
  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);
  useEffect(() => {
    assistModeRef.current = assistMode;
  }, [assistMode]);

  useEffect(() => {
    const mq = window.matchMedia('(display-mode: standalone)');
    const onDisplayChange = (e: MediaQueryListEvent) => setIsStandalonePwa(e.matches);
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPromptEvent(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsStandalonePwa(true);
      setInstallPromptEvent(null);
    };
    mq.addEventListener('change', onDisplayChange);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      mq.removeEventListener('change', onDisplayChange);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const handleInstallPwa = useCallback(async () => {
    if (!installPromptEvent) return;
    await installPromptEvent.prompt();
    const choice = await installPromptEvent.userChoice;
    if (choice.outcome === 'accepted') {
      setInstallPromptEvent(null);
    }
  }, [installPromptEvent]);

  const viewModeRef = useRef<WorkspaceViewMode>('ROAD_TRACK');
  const routeIdRef = useRef<RoadRouteId>('malabar-nh66');
  useEffect(() => {
    viewModeRef.current = viewMode;
  }, [viewMode]);
  useEffect(() => {
    routeIdRef.current = routeId;
  }, [routeId]);

  const physicsRef = useRef<LocalDrivetrainState>({
    rpm: ENGINE_PRESETS[0].idleRpm,
    throttle: 0,
    clutchEngagement: 1,
    speedMps: 0,
    mode: 'ROAD_DYNO',
    gearIndex: 1,
    sprocketMod: { frontDelta: 0, rearDelta: 0 },
    inclinePct: 0,
    autoClutch: true,
    exhaust: EXHAUST_PROFILES[0],
    dbKillerInstalled: true,
    allowHillRollback: true,
  });

  useEffect(() => {
    physicsRef.current.mode = mode;
    physicsRef.current.gearIndex = gearIndex;
    physicsRef.current.sprocketMod = sprocketMod;
    physicsRef.current.inclinePct = inclinePct;
    physicsRef.current.autoClutch = autoClutch;
    physicsRef.current.exhaust = exhaust;
    physicsRef.current.dbKillerInstalled = dbKillerInstalled;
    physicsRef.current.allowHillRollback = viewMode === 'ROAD_TRACK';
  }, [mode, gearIndex, sprocketMod, inclinePct, autoClutch, exhaust, dbKillerInstalled, viewMode]);

  const crankAngleRef = useRef<number>(0);
  const rpmRef = useRef<number>(ENGINE_PRESETS[0].idleRpm);
  const throttleRef = useRef<number>(0);
  const clutchEngagementRef = useRef<number>(1);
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
      1,
      { frontDelta: 0, rearDelta: 0 },
      exhaust,
      true,
      'RUNNING',
    ),
  );

  const ensureAudioStarted = useCallback(() => {
    if (!audioRef.current) {
      audioRef.current = new EngineAudioController();
    }
    audioRef.current.setMuted(mutedRef.current);
    audioRef.current.start();
    setAudioReady(true);
  }, []);

  const triggerStallJolt = useCallback(() => {
    stallJoltLiveRef.current = true;
    setStallJoltActive(true);
    window.setTimeout(() => {
      stallJoltLiveRef.current = false;
      setStallJoltActive(false);
    }, 340);
  }, []);

  const applySelectedAssistMode = useCallback((nextAssist: RideAssistMode) => {
    setAssistMode(nextAssist);
    assistModeRef.current = nextAssist;
    if (nextAssist === 'ARCADE_ASSIST') {
      setAutoClutch(true);
      autoClutchRef.current = true;
      physicsRef.current.autoClutch = true;
      // Ensure engine is idling & ready in 1st gear if currently stopped/stalled
      if (runStateRef.current !== 'RUNNING') {
        runStateRef.current = 'RUNNING';
        rpmRef.current = presetRef.current.idleRpm;
        physicsRef.current.rpm = presetRef.current.idleRpm;
      }
      if (gearRef.current === 0) {
        gearRef.current = 1;
        physicsRef.current.gearIndex = 1;
        setGearIndex(1);
      }
    }
  }, []);

  const handleShiftDelta = useCallback(
    (delta: number) => {
      ensureAudioStarted();
      const currentPreset = presetRef.current;
      const currentGear = gearRef.current;
      const nextGear = Math.max(
        0,
        Math.min(currentPreset.transmission.gears.length, currentGear + delta),
      );
      if (nextGear === currentGear) {
        return;
      }

      const shifted = applyGearShift(
        currentPreset,
        currentGear,
        nextGear,
        rpmRef.current,
        speedMpsRef.current,
        sprocketRef.current,
        runStateRef.current,
        throttleRef.current,
      );

      rpmRef.current = shifted.rpm;
      physicsRef.current.rpm = shifted.rpm;
      physicsRef.current.gearIndex = nextGear;
      gearRef.current = nextGear;
      shiftCutTimerRef.current = shifted.shiftCutTimerSec;
      slipperTimerRef.current = shifted.slipperActiveTimerSec;
      setGearIndex(nextGear);

      if (shifted.runState === 'STALLED' && runStateRef.current === 'RUNNING') {
        runStateRef.current = 'STALLED';
        rpmRef.current = 0;
        physicsRef.current.rpm = 0;
        audioRef.current?.triggerStallClunk();
        triggerStallJolt();
      }
    },
    [ensureAudioStarted, triggerStallJolt],
  );

  const handleNeutral = useCallback(() => {
    ensureAudioStarted();
    gearRef.current = 0;
    physicsRef.current.gearIndex = 0;
    shiftCutTimerRef.current = 0.08;
    setGearIndex(0);
  }, [ensureAudioStarted]);

  const handleKillswitch = useCallback(() => {
    ensureAudioStarted();
    runStateRef.current = 'OFF';
    rpmRef.current = 0;
    throttleRef.current = 0;
    physicsRef.current.rpm = 0;
    physicsRef.current.throttle = 0;
    crankTimerRef.current = 0;
  }, [ensureAudioStarted]);

  const handleCycleCamera = useCallback(() => {
    setCameraMode((prev) => {
      const idx = CAMERA_ORDER.indexOf(prev);
      return CAMERA_ORDER[(idx + 1) % CAMERA_ORDER.length];
    });
  }, []);

  const handleSelectWorkspaceMode = useCallback((nextView: WorkspaceViewMode) => {
    setViewMode(nextView);
    if (nextView === 'ROAD_TRACK') {
      setMode('ROAD_DYNO');
      modeRef.current = 'ROAD_DYNO';
      physicsRef.current.mode = 'ROAD_DYNO';
      physicsRef.current.allowHillRollback = true;
    } else {
      setInclinePct(0);
      inclineRef.current = 0;
      physicsRef.current.inclinePct = 0;
      physicsRef.current.allowHillRollback = false;
    }
  }, []);

  const handleToggleWorkspace = useCallback(() => {
    handleSelectWorkspaceMode(viewModeRef.current === 'LAB_BENCH' ? 'ROAD_TRACK' : 'LAB_BENCH');
  }, [handleSelectWorkspaceMode]);

  const handleToggleHighBeam = useCallback(() => {
    setHighBeamOn((prev) => !prev);
  }, []);

  const riderControls = useRiderControls({
    onUpshift: () => handleShiftDelta(1),
    onDownshift: () => handleShiftDelta(-1),
    onNeutral: handleNeutral,
    onKillswitch: handleKillswitch,
    onCycleCamera: handleCycleCamera,
    onToggleWorkspace: handleToggleWorkspace,
    onToggleHighBeam: handleToggleHighBeam,
    onFirstInteraction: ensureAudioStarted,
    getCurrentThrottle: () => throttleRef.current,
  });

  const riderStateRef = riderControls.stateRef;
  const resetRiderUiRef = useRef(riderControls.syncUiFromRef);
  useEffect(() => {
    resetRiderUiRef.current = riderControls.syncUiFromRef;
  }, [riderControls.syncUiFromRef]);

  const handleQuickRideLaunch = useCallback(() => {
    ensureAudioStarted();
    setQuickLaunchOpen(false);
    handleSelectWorkspaceMode('ROAD_TRACK');
    setCameraMode('pov');
    applySelectedAssistMode('ARCADE_ASSIST');
    // Dispatch [F] key or click fullscreen button so player enters pure immersive road immediately
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF', bubbles: true }));
  }, [applySelectedAssistMode, ensureAudioStarted, handleSelectWorkspaceMode]);

  useEffect(() => {
    const startIdling = assistModeRef.current === 'ARCADE_ASSIST';
    const initialGear = startIdling ? 1 : 0;
    const initRunState: EngineRunState = startIdling ? 'RUNNING' : 'OFF';
    const initRpm = startIdling ? preset.idleRpm : 0;
    resetSharedRevLimiterState();
    physicsRef.current = {
      rpm: initRpm,
      throttle: 0,
      clutchEngagement: 1,
      speedMps: 0,
      mode: 'ROAD_DYNO',
      gearIndex: initialGear,
      sprocketMod: { frontDelta: 0, rearDelta: 0 },
      inclinePct: 0,
      autoClutch: autoClutchRef.current,
      exhaust: exhaustRef.current,
      dbKillerInstalled: dbKillerRef.current,
      allowHillRollback: viewModeRef.current === 'ROAD_TRACK',
    };
    rpmRef.current = initRpm;
    throttleRef.current = 0;
    clutchEngagementRef.current = 1;
    speedMpsRef.current = 0;
    runStateRef.current = initRunState;
    crankTimerRef.current = 0;
    flareTimerRef.current = 0;
    shiftCutTimerRef.current = 0;
    slipperTimerRef.current = 0;
    kickbackAngleRef.current = 0;
    chassisRef.current = createInitialChassisState();

    riderStateRef.current.lockedThrottle = 0;
    riderStateRef.current.pointerSteerAxis = 0;
    resetRiderUiRef.current();

    setMode('ROAD_DYNO');
    setGearIndex(initialGear);
    setSprocketMod({ frontDelta: 0, rearDelta: 0 });
    setInclinePct(0);
    setTelemetry(
      buildInitialTelemetry(
        preset,
        initialGear,
        { frontDelta: 0, rearDelta: 0 },
        exhaustRef.current,
        dbKillerRef.current,
        initRunState,
      ),
    );
  }, [preset, riderStateRef]);

  useEffect(() => {
    let rafId = 0;
    let lastTimestamp = performance.now();
    let lastUiCommit = 0;
    let headerTempC = 195;
    let mufflerTempC = 88;

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTimestamp) / 1000));
      lastTimestamp = now;

      const currentPreset = presetRef.current;
      const currentExhaust = exhaustRef.current;
      const currentDbKiller = dbKillerRef.current;
      const activeView = viewModeRef.current;
      const activeRoute = routeIdRef.current;
      const isArcadeAssist = assistModeRef.current === 'ARCADE_ASSIST';

      const prevSpeedMps = speedMpsRef.current;
      const currentDistanceM = chassisRef.current.distanceM;
      const routeSample =
        activeView === 'ROAD_TRACK'
          ? getRouteSampleAtDistance(activeRoute, currentDistanceM, inclineRef.current)
          : { gradePct: inclineRef.current, curvature: 0, sectionLabel: 'DYNO BENCH' };

      // In Arcade Assist mode, auto-fire the electric starter if the user holds Throttle [W] while stopped/stalled
      if (
        isArcadeAssist &&
        runStateRef.current !== 'RUNNING' &&
        runStateRef.current !== 'CRANKING' &&
        riderStateRef.current.throttleUpHeld
      ) {
        runStateRef.current = 'RUNNING';
        rpmRef.current = currentPreset.idleRpm;
        physicsRef.current.rpm = currentPreset.idleRpm;
        if (gearRef.current === 0) {
          gearRef.current = 1;
          physicsRef.current.gearIndex = 1;
          setGearIndex(1);
        }
      }

      // Auto-Shift logic when Arcade Assist is enabled
      autoShiftCooldownRef.current = Math.max(0, autoShiftCooldownRef.current - dt);
      if (
        isArcadeAssist &&
        activeView === 'ROAD_TRACK' &&
        runStateRef.current === 'RUNNING' &&
        autoShiftCooldownRef.current <= 0
      ) {
        const gIdx = gearRef.current;
        const maxGears = currentPreset.transmission.gears.length;
        const upshiftRpm = currentPreset.revLimiter.softCutRpm - 320;
        const downshiftRpm = Math.max(currentPreset.idleRpm + 850, currentPreset.redlineRpm * 0.34);

        if (gIdx === 0 && riderStateRef.current.throttleUpHeld) {
          gearRef.current = 1;
          physicsRef.current.gearIndex = 1;
          setGearIndex(1);
          autoShiftCooldownRef.current = 0.32;
        } else if (
          gIdx >= 1 &&
          gIdx < maxGears &&
          rpmRef.current >= upshiftRpm &&
          riderStateRef.current.throttleUpHeld &&
          !riderStateRef.current.brakeHeld
        ) {
          const nextG = gIdx + 1;
          const shifted = applyGearShift(
            currentPreset,
            gIdx,
            nextG,
            rpmRef.current,
            speedMpsRef.current,
            sprocketRef.current,
            'RUNNING',
            throttleRef.current,
          );
          rpmRef.current = shifted.rpm;
          physicsRef.current.rpm = shifted.rpm;
          physicsRef.current.gearIndex = nextG;
          gearRef.current = nextG;
          shiftCutTimerRef.current = shifted.shiftCutTimerSec;
          setGearIndex(nextG);
          autoShiftCooldownRef.current = 0.38;
        } else if (
          gIdx > 1 &&
          rpmRef.current <= downshiftRpm &&
          Math.abs(speedMpsRef.current) > 2.5
        ) {
          const nextG = gIdx - 1;
          const shifted = applyGearShift(
            currentPreset,
            gIdx,
            nextG,
            rpmRef.current,
            speedMpsRef.current,
            sprocketRef.current,
            'RUNNING',
            throttleRef.current,
          );
          rpmRef.current = shifted.rpm;
          physicsRef.current.rpm = shifted.rpm;
          physicsRef.current.gearIndex = nextG;
          gearRef.current = nextG;
          slipperTimerRef.current = shifted.slipperActiveTimerSec;
          setGearIndex(nextG);
          autoShiftCooldownRef.current = 0.36;
        }
      }

      const step = stepDrivetrainPhysics({
        preset: currentPreset,
        controls: {
          mode: activeView === 'ROAD_TRACK' ? 'ROAD_DYNO' : modeRef.current,
          gearIndex: gearRef.current,
          inclinePct: routeSample.gradePct,
          sprocketMod: sprocketRef.current,
          autoClutch: isArcadeAssist ? true : autoClutchRef.current,
          exhaust: currentExhaust,
          dbKillerInstalled: currentDbKiller,
          allowHillRollback: activeView === 'ROAD_TRACK',
        },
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

      rpmRef.current = step.rpm;
      throttleRef.current = step.throttle;
      clutchEngagementRef.current = step.clutchEngagement;
      speedMpsRef.current = step.speedMps;
      runStateRef.current = step.runState;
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
      }

      if (step.stallEventOccurred) {
        triggerStallJolt();
      }

      const keySteerAxis =
        (riderStateRef.current.steerRightHeld ? 1 : 0) -
        (riderStateRef.current.steerLeftHeld ? 1 : 0);
      const activeSteerInput =
        keySteerAxis !== 0 ? keySteerAxis : riderStateRef.current.pointerSteerAxis;

      const nextChassis = stepChassisDynamics(chassisRef.current, {
        dt,
        preset: currentPreset,
        routeId: activeView === 'ROAD_TRACK' ? activeRoute : 'dyno-strip',
        manualInclinePct: inclineRef.current,
        speedMps: step.speedMps,
        prevSpeedMps,
        rpm: step.rpm,
        throttle: step.throttle,
        clutchEngagement: step.clutchEngagement,
        brakeHeld: riderStateRef.current.brakeHeld,
        gearIndex: gearRef.current,
        runState: step.runState,
        steerInput: activeView === 'ROAD_TRACK' ? activeSteerInput : 0,
        isSlipperActive: step.slipperClutchActive,
      });
      chassisRef.current = nextChassis;

      const stress = evaluateMechanicalStress({
        preset: currentPreset,
        rpm: step.rpm,
        throttle: step.throttle,
        gearIndex: gearRef.current,
        inclinePct: routeSample.gradePct,
        speedKph: Math.max(0, step.speedKph),
        isStalled: step.runState === 'STALLED' || step.runState === 'OFF',
      });

      const targetHeaderC =
        step.runState === 'RUNNING'
          ? 185 + (step.rpm / Math.max(1, currentPreset.redlineRpm)) * 280 + step.throttle * 145
          : 32;
      const targetMufflerC =
        step.runState === 'RUNNING'
          ? 85 + (step.rpm / Math.max(1, currentPreset.redlineRpm)) * 130 + step.throttle * 65
          : 28;
      headerTempC += (targetHeaderC - headerTempC) * Math.min(1, dt * 0.45);
      mufflerTempC += (targetMufflerC - mufflerTempC) * Math.min(1, dt * 0.25);

      pistonSpeedMpsLiveRef.current = stress.pistonSpeedMps;
      luggingIndexPctLiveRef.current = stress.luggingIndexPct;

      audioRef.current?.update({
        rpm: step.rpm,
        throttle: step.throttle,
        cylinderCount: currentPreset.cylinderCount,
        strokeCycles: currentPreset.strokeCycles,
        baseToneHz: currentPreset.exhaustToneHz,
        speedMps: step.speedMps,
        dt,
        runState: step.runState,
        crankTimerSec: step.crankTimerSec,
        luggingIndexPct: stress.luggingIndexPct,
        shiftCutActive: step.shiftCutTimerSec > 0,
        stallEventOccurred: step.stallEventOccurred,
        isOverrunDecel: step.isOverrunDecel,
        exhaust: currentExhaust,
        dbKillerInstalled: currentDbKiller,
        onExhaustPop: (popEvent) => {
          exhaustFlameRef.current = {
            intensity: popEvent.intensity,
            isBlueFlame: popEvent.isBlueFlame,
            timestampMs: performance.now(),
          };
        },
      });

      if (now - lastUiCommit > 45) {
        lastUiCommit = now;
        const cyclesPerRev = currentPreset.strokeCycles === 2 ? 1 : 0.5;
        const firingFreqHz = (step.rpm / 60) * currentPreset.cylinderCount * cyclesPerRev;
        const wheelTorqueNm = step.engineTorqueNm * step.overallRatio;
        const wheelPowerPs = (step.engineTorqueNm * step.rpm) / 7023.5;
        const batteryVoltage =
          step.runState === 'RUNNING' ? 14.1 : step.runState === 'CRANKING' ? 11.4 : 12.6;

        setTelemetry({
          rpm: step.rpm,
          throttle: step.throttle,
          clutchEngagement: step.clutchEngagement,
          speedKph: step.speedKph,
          wheelTorqueNm,
          wheelPowerPs,
          firingFreqHz,
          engineBrakingTorqueNm: step.engineBrakingTorqueNm,
          isOverrunDecel: step.isOverrunDecel,
          shiftCutActive: step.shiftCutTimerSec > 0,
          slipperClutchActive: step.slipperClutchActive,
          gttActive: step.gttActive,
          runState: step.runState,
          starterInterlockBlocked: step.starterInterlockBlocked,
          batteryVoltage,
          soundPressureDba: step.soundPressureDba,
          exhaustHeaderTempC: headerTempC,
          exhaustMufflerTempC: mufflerTempC,
          leanAngleDeg: nextChassis.leanAngleDeg,
          forkCompressionMm: nextChassis.forkCompressionMm,
          distanceM: nextChassis.distanceM,
          liveRoadGradePct: routeSample.gradePct,
          routeSectionLabel: routeSample.sectionLabel,
          time0To100Sec: nextChassis.time0To100Sec,
          sprintElapsedSec: nextChassis.sprintElapsedSec,
          sprintActive: nextChassis.sprintActive,
          stress,
        });
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [triggerStallJolt]);

  useEffect(() => {
    return () => {
      audioRef.current?.stop();
    };
  }, []);

  const handleSelectMode = (nextMode: DrivetrainMode) => {
    setMode(nextMode);
    if (nextMode === 'FREE_REV') {
      setGearIndex(0);
    } else if (gearIndex === 0) {
      setGearIndex(1);
    }
  };

  const resetRoadRun = () => {
    const startIdling = assistModeRef.current === 'ARCADE_ASSIST';
    const nextGear = startIdling ? 1 : 0;
    const resetChassis = createInitialChassisState();
    chassisRef.current = resetChassis;
    speedMpsRef.current = 0;
    physicsRef.current.speedMps = 0;
    physicsRef.current.gearIndex = nextGear;
    gearRef.current = nextGear;
    setGearIndex(nextGear);
    riderControls.clearThrottleLock();
    if (startIdling && runStateRef.current !== 'RUNNING') {
      runStateRef.current = 'RUNNING';
      rpmRef.current = preset.idleRpm;
      physicsRef.current.rpm = preset.idleRpm;
    }
  };

  const effectiveRatio = getOverallRatio(preset, gearIndex, sprocketMod);
  const frontTeeth = preset.transmission.frontSprocketTeeth + sprocketMod.frontDelta;
  const rearTeeth = preset.transmission.rearSprocketTeeth + sprocketMod.rearDelta;

  const isStalledOrOff = telemetry.runState === 'STALLED' || telemetry.runState === 'OFF';
  const isCranking = telemetry.runState === 'CRANKING';

  const statusBadgeText = isCranking
    ? 'CRANKING'
    : telemetry.runState === 'STALLED'
      ? 'STALLED'
      : telemetry.runState === 'OFF'
        ? 'ENGINE OFF'
        : telemetry.shiftCutActive
          ? 'SHIFT CUT'
          : telemetry.slipperClutchActive
            ? 'SLIPPER'
            : telemetry.gttActive
              ? 'GTT ASSIST'
              : telemetry.isOverrunDecel
                ? 'OVERRUN'
                : telemetry.rpm >= preset.redlineRpm
                  ? 'REDLINE'
                  : 'RUNNING';

  const statusBadgeClass =
    isStalledOrOff || telemetry.rpm >= preset.redlineRpm
      ? 'badge-crit'
      : isCranking ||
          telemetry.shiftCutActive ||
          telemetry.slipperClutchActive ||
          telemetry.stress.luggingIndexPct > 35
        ? 'badge-warn'
        : 'badge-ok';

  return (
    <div className="app-shell">
      <header className="lab-header">
        <div>
          <p className="eyebrow">POWERTRAIN &amp; DYNAMICS SIMULATION LAB</p>
          <h1>Stroke &amp; Firing — Playable Road Simulator ⇄ Dyno Bench</h1>
        </div>
        <div className="header-controls">
          <div className="mode-toggle workspace-toggle" role="group" aria-label="Workspace View Mode">
            <button
              type="button"
              className={viewMode === 'ROAD_TRACK' ? 'active' : ''}
              onClick={() => handleSelectWorkspaceMode('ROAD_TRACK')}
              title="Switch to 3D Playable Road Viewport (Tab)"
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

          <div
            className="mode-toggle"
            role="group"
            aria-label="Riding Assist Mode"
            title="Arcade Assist: Auto-start & Auto-shift (just hold W and steer). Manual Sim: Full starter, clutch & rev-matching."
          >
            <button
              type="button"
              className={assistMode === 'ARCADE_ASSIST' ? 'active' : ''}
              onClick={() => applySelectedAssistMode('ARCADE_ASSIST')}
            >
              Arcade Assist
            </button>
            <button
              type="button"
              className={assistMode === 'MANUAL_SIM' ? 'active' : ''}
              onClick={() => applySelectedAssistMode('MANUAL_SIM')}
            >
              Manual Sim
            </button>
          </div>

          {viewMode === 'ROAD_TRACK' && (
            <div className="mode-toggle" role="group" aria-label="Graphics Quality Preset">
              <button
                type="button"
                className={graphicsQuality === 'ultra' ? 'active' : ''}
                onClick={() => setGraphicsQuality('ultra')}
                title="HDR ACES Filmic, Bloom, Dynamic Shadows, Full DPR"
              >
                Graphics: Ultra (PBR + Bloom)
              </button>
              <button
                type="button"
                className={graphicsQuality === 'performance' ? 'active' : ''}
                onClick={() => setGraphicsQuality('performance')}
                title="1x DPR & Fast Render for Integrated GPUs"
              >
                Performance
              </button>
            </div>
          )}

          {viewMode === 'LAB_BENCH' && (
            <div className="mode-toggle" role="group" aria-label="Simulation Mode">
              <button
                type="button"
                className={mode === 'FREE_REV' ? 'active' : ''}
                onClick={() => handleSelectMode('FREE_REV')}
              >
                Free-Rev (Neutral)
              </button>
              <button
                type="button"
                className={mode === 'ROAD_DYNO' ? 'active' : ''}
                onClick={() => handleSelectMode('ROAD_DYNO')}
              >
                Road / Dyno Load
              </button>
            </div>
          )}

          <button
            type="button"
            className="tutorial-trigger-btn"
            onClick={() => setTutorialOpen(true)}
            title="Open Interactive Controls & Mechanics Guide"
          >
            ? Guide
          </button>

          <button
            type="button"
            className={`mute-btn ${muted ? 'muted' : ''}`}
            onClick={() => {
              ensureAudioStarted();
              setMuted((m) => !m);
            }}
          >
            {muted ? 'Audio Muted' : audioReady ? 'Web Audio Live' : 'Enable Audio'}
          </button>
        </div>
      </header>

      {!isStandalonePwa && !installHintDismissed && (
        <div className="install-hint-banner" role="region" aria-label="Install Desktop App">
          <div className="install-hint-text">
            <strong>Install as Desktop App (PWA)</strong> — Run Stroke &amp; Firing full-screen with
            zero browser bars and offline caching.
            {!installPromptEvent && (
              <span className="install-hint-steps">
                {' '}
                Click the <strong>Install icon</strong> in your browser address bar (or{' '}
                <strong>Menu ⋮ → Save and share → Install Stroke &amp; Firing</strong>).
              </span>
            )}
          </div>
          <div className="install-hint-actions">
            {installPromptEvent && (
              <button type="button" className="install-cta-btn" onClick={handleInstallPwa}>
                Install App
              </button>
            )}
            <button
              type="button"
              className="install-dismiss-btn"
              onClick={() => setInstallHintDismissed(true)}
              aria-label="Dismiss install hint"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      <nav className="preset-bar" aria-label="Motorcycle Engine Presets">
        {ENGINE_PRESETS.map((item) => {
          const active = item.id === preset.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`preset-pill ${active ? 'active' : ''}`}
              onClick={() => {
                ensureAudioStarted();
                setPresetId(item.id);
              }}
            >
              <span className="pill-dot" style={{ backgroundColor: item.accentColor }} />
              <span className="pill-title">{item.name}</span>
              <span className="pill-sub">{item.configuration}</span>
            </button>
          );
        })}
      </nav>

      {/* One-Click Scenarios + Instant Fullscreen RIDE CTA */}
      <section className="scenario-bar" aria-label="Quick Ride Launch & Scenarios">
        <button
          type="button"
          onClick={handleQuickRideLaunch}
          style={{
            borderRadius: '8px',
            padding: '6px 14px',
            fontSize: '11.5px',
            fontWeight: 900,
            letterSpacing: '0.06em',
            cursor: 'pointer',
            background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
            border: '1.5px solid #6ee7b7',
            color: '#03150e',
            boxShadow: '0 0 16px rgba(16, 185, 129, 0.35)',
          }}
        >
          ▶ RIDE FULLSCREEN [F]
        </button>

        <span className="scenario-label">Scenarios:</span>
        <button
          type="button"
          className="scenario-btn"
          onClick={() => {
            ensureAudioStarted();
            handleSelectWorkspaceMode('ROAD_TRACK');
            setRouteId('western-ghats');
            setWeather('monsoon-wet');
            setGearIndex(2);
            speedMpsRef.current = 42 / 3.6;
            physicsRef.current.speedMps = 42 / 3.6;
            rpmRef.current = 3100;
            physicsRef.current.rpm = 3100;
          }}
        >
          Monsoon Ghat Climb
        </button>
        <button
          type="button"
          className="scenario-btn"
          onClick={() => {
            ensureAudioStarted();
            handleSelectWorkspaceMode('ROAD_TRACK');
            setRouteId('malabar-nh66');
            setWeather('night-touge');
            setHighBeamOn(true);
            setGearIndex(5);
            speedMpsRef.current = 100 / 3.6;
            physicsRef.current.speedMps = 100 / 3.6;
            rpmRef.current = 6400;
            physicsRef.current.rpm = 6400;
          }}
        >
          Night NH-66 Cruise
        </button>
        <button
          type="button"
          className="scenario-btn"
          onClick={() => {
            ensureAudioStarted();
            handleSelectWorkspaceMode('ROAD_TRACK');
            setRouteId('dyno-strip');
            setWeather('golden-dusk');
            setInclinePct(0);
            setGearIndex(1);
            speedMpsRef.current = 0;
            physicsRef.current.speedMps = 0;
            chassisRef.current = createInitialChassisState();
            if (runStateRef.current !== 'RUNNING') {
              runStateRef.current = 'RUNNING';
              rpmRef.current = preset.idleRpm;
            }
          }}
        >
          0–100 km/h Drag Strip
        </button>
        {telemetry.time0To100Sec !== null && (
          <span className="sprint-badge">
            Best 0–100: <strong>{telemetry.time0To100Sec.toFixed(2)}s</strong>
          </span>
        )}
      </section>

      <section className="telemetry-strip tabular-nums" aria-label="Live Engine Telemetry">
        <div className="telemetry-card">
          <span className="t-label">ENGINE &amp; RUN STATE</span>
          <span className="t-value">
            {Math.round(telemetry.rpm).toLocaleString()} <small>RPM</small>
            <span className={`run-badge ${statusBadgeClass}`}>{statusBadgeText}</span>
          </span>
          <div className="led-bar-track">
            <div
              className={`led-fill ${telemetry.rpm >= preset.redlineRpm ? 'led-crit' : 'led-mono'}`}
              style={{
                width: `${Math.min(100, (telemetry.rpm / preset.maxRpm) * 100)}%`,
              }}
            />
          </div>
        </div>

        <div className="telemetry-card">
          <span className="t-label">WHEEL SPEED &amp; ROUTE</span>
          <span className="t-value">
            {telemetry.speedKph.toFixed(1)} <small>km/h</small>
            <span className="t-sub-inline">
              {(telemetry.distanceM / 1000).toFixed(2)} km · {telemetry.liveRoadGradePct.toFixed(1)}%
            </span>
          </span>
          <span className="t-sub">{telemetry.routeSectionLabel}</span>
        </div>

        <div className="telemetry-card">
          <span className="t-label">GEAR &amp; ASSIST</span>
          <span className="t-value">
            {gearIndex === 0 ? 'N' : `${gearIndex}`}
            <small>
              {' '}
              · {effectiveRatio > 0 ? `${effectiveRatio.toFixed(2)}:1` : '—'}
            </small>
          </span>
          <span className="t-sub">
            {assistMode === 'ARCADE_ASSIST' ? 'Auto-Shift ON' : 'Manual Clutch'} · {frontTeeth}T /{' '}
            {rearTeeth}T
          </span>
        </div>

        <div className="telemetry-card">
          <span className="t-label">EXHAUST &amp; HEADER TEMP</span>
          <span className="t-value">
            {telemetry.soundPressureDba.toFixed(1)} <small>dBA</small>
            <span className="t-sub-inline">{Math.round(telemetry.exhaustHeaderTempC)}°C</span>
          </span>
          <span className="t-sub">{exhaust.shortName}</span>
        </div>
      </section>

      {/* =====================================================================
          PRIMARY VIEW: PLAYABLE 3D WEBGL ROAD SIMULATOR
         ===================================================================== */}
      {viewMode === 'ROAD_TRACK' && (
        <section className="panel road-track-panel tabular-nums" aria-label="Playable 3D Road Simulator">
          <div className="panel-head-inline">
            <div className="route-selector-group">
              <h2>3D Kerala Road Simulator</h2>
              <div className="route-pills">
                {ROAD_ROUTES.map((route) => (
                  <button
                    key={route.id}
                    type="button"
                    className={`route-pill ${routeId === route.id ? 'active' : ''}`}
                    onClick={() => {
                      ensureAudioStarted();
                      setRouteId(route.id);
                    }}
                  >
                    {route.shortName}
                  </button>
                ))}
              </div>
            </div>

            <div className="track-toolbar">
              <div className="weather-pills" role="group" aria-label="Weather Lighting">
                {WEATHER_OPTIONS.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    className={`route-pill ${weather === w.id ? 'active' : ''}`}
                    onClick={() => setWeather(w.id)}
                  >
                    {w.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                className={`link-btn ${highBeamOn ? 'pip-active' : ''}`}
                onClick={handleToggleHighBeam}
                title="Toggle High-Beam Headlight (H)"
              >
                {highBeamOn ? 'High-Beam [H]: ON' : 'High-Beam [H]'}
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
                {benchDrawerOpen ? 'Hide Drawer ▲' : 'Dyno Drawer ▼'}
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

            {/* 3-Second Quick-Start Overlay Card (Dismisses automatically on [W], [E], or button click) */}
            {quickLaunchOpen && telemetry.speedKph < 3 && riderControls.throttleUpHeldUi === false && (
              <div
                style={{
                  position: 'absolute',
                  left: '14px',
                  bottom: '14px',
                  zIndex: 24,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  padding: '9px 13px',
                  borderRadius: '10px',
                  background: 'rgba(7, 11, 18, 0.9)',
                  border: '1.5px solid rgba(16, 185, 129, 0.65)',
                  boxShadow: '0 8px 24px rgba(0, 0, 0, 0.6)',
                  backdropFilter: 'blur(8px)',
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <span style={{ fontSize: '11px', fontWeight: 900, color: '#6ee7b7' }}>
                    {assistMode === 'ARCADE_ASSIST'
                      ? 'READY IN 1ST GEAR · AUTO-SHIFT ON'
                      : 'MANUAL SIM · [E] START · [A/D] SHIFT'}
                  </span>
                  <span style={{ fontSize: '10px', color: '#cbd5e1' }}>
                    Hold <strong>[W]</strong> to accelerate · <strong>[←/→]</strong> to lean ·{' '}
                    <strong>[F]</strong> Fullscreen
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleQuickRideLaunch}
                  style={{
                    borderRadius: '7px',
                    padding: '6px 12px',
                    fontSize: '11px',
                    fontWeight: 900,
                    cursor: 'pointer',
                    background: '#10b981',
                    border: 'none',
                    color: '#03150e',
                  }}
                >
                  RIDE [F]
                </button>
                <button
                  type="button"
                  onClick={() => setQuickLaunchOpen(false)}
                  aria-label="Dismiss quick start hint"
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: '#94a3b8',
                    cursor: 'pointer',
                    fontSize: '12px',
                    padding: '2px 4px',
                  }}
                >
                  ✕
                </button>
              </div>
            )}

            {/* Top-Right 4-Camera Angle Pill */}
            <button
              type="button"
              className="camera-pill-overlay"
              onClick={handleCycleCamera}
              title="Switch Camera Angle: 1 POV, 2 Chase, 3 Exhaust, 4 360° Orbit (V)"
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
                Lean:{' '}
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
                  className="cockpit-btn steer-hold-btn"
                  onPointerDown={() => riderControls.setSteerLeftHold(true)}
                  onPointerUp={() => riderControls.setSteerLeftHold(false)}
                  onPointerLeave={() => riderControls.setSteerLeftHold(false)}
                >
                  ◀ Lean Left [←]
                </button>
                <input
                  type="range"
                  aria-label="Handlebar Steering & Lean Axis"
                  min={-1}
                  max={1}
                  step={0.02}
                  value={riderControls.steerAxisUi}
                  onChange={(e) => riderControls.setPointerSteerAxis(Number(e.target.value))}
                  onPointerUp={() => riderControls.setPointerSteerAxis(0)}
                />
                <button
                  type="button"
                  className="cockpit-btn steer-hold-btn"
                  onPointerDown={() => riderControls.setSteerRightHold(true)}
                  onPointerUp={() => riderControls.setSteerRightHold(false)}
                  onPointerLeave={() => riderControls.setSteerRightHold(false)}
                >
                  Lean Right [→] ▶
                </button>
              </div>
            </div>

            {routeId === 'dyno-strip' && (
              <div className="dyno-strip-controls">
                <label htmlFor="road-incline-slider" className="panel-meta">
                  Incline: <strong>{inclinePct.toFixed(1)}%</strong>
                </label>
                <input
                  id="road-incline-slider"
                  type="range"
                  min={0}
                  max={16}
                  step={0.5}
                  value={inclinePct}
                  onChange={(e) => setInclinePct(Number(e.target.value))}
                />
              </div>
            )}
          </div>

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

      {/* =====================================================================
          SECONDARY VIEW: FULL DYNO & GEARING BENCH
         ===================================================================== */}
      {viewMode === 'LAB_BENCH' && (
        <>
          <main className="lab-grid">
            <section className="panel">
              <div className="panel-head">
                <h2>2D Cutaway &amp; Firing Phase</h2>
                <span className="panel-meta">
                  {preset.boreMm}×{preset.strokeMm} mm · CR {preset.compressionRatio}:1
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
              <div className="sub-row">
                <FiringPhaseWheel preset={preset} crankAngleRef={crankAngleRef} />
                <div className="spec-notes">
                  <p className="spec-title">Architecture &amp; Riding Dynamics</p>
                  <p>{preset.description}</p>
                  <div className="spec-chips">
                    <span>Redline: {preset.redlineRpm.toLocaleString()} RPM</span>
                    <span>Peak Torque: {preset.transmission.peakTorqueNm} Nm</span>
                    <span>
                      Sprockets: {frontTeeth}T / {rearTeeth}T
                    </span>
                  </div>
                </div>
              </div>
            </section>

            <section className="panel">
              <div className="panel-head">
                <h2>Live Crankshaft &amp; Gas-Force Oscilloscope</h2>
                <span className="panel-meta">720° 4-Stroke Thermodynamic Cycle</span>
              </div>
              <OscilloscopeCanvas
                preset={preset}
                crankAngleRef={crankAngleRef}
                rpm={telemetry.rpm}
                throttle={telemetry.throttle}
              />

              <div className="tuning-grid">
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
                      setSprocketMod((prev) => ({
                        ...prev,
                        frontDelta: Number(e.target.value),
                      }))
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
                      setSprocketMod((prev) => ({
                        ...prev,
                        rearDelta: Number(e.target.value),
                      }))
                    }
                  />
                </div>

                <div className="slider-group">
                  <label htmlFor="incline-slider">
                    <span>Road Incline Grade</span>
                    <strong>{inclinePct.toFixed(1)}%</strong>
                  </label>
                  <input
                    id="incline-slider"
                    type="range"
                    min={0}
                    max={15}
                    step={0.5}
                    value={inclinePct}
                    onChange={(e) => setInclinePct(Number(e.target.value))}
                  />
                </div>

                <div className="slider-group">
                  <div className="clutch-toggle-row">
                    <span>Clutch Assist Mode</span>
                    <button
                      type="button"
                      className={`link-btn ${autoClutch ? 'pip-active' : ''}`}
                      onClick={() => setAutoClutch((prev) => !prev)}
                    >
                      {autoClutch ? 'Auto-Clutch ON' : 'Manual Clutch'}
                    </button>
                  </div>
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => setSprocketMod({ frontDelta: 0, rearDelta: 0 })}
                  >
                    Reset Stock Sprockets
                  </button>
                </div>
              </div>
            </section>
          </main>

          <section className="charts-grid">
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
          </section>
        </>
      )}

      {/* Exhaust & Acoustics Bench */}
      <section className="exhaust-bench tabular-nums" aria-label="Exhaust & Acoustics Bench">
        <div className="exhaust-bench-head">
          <div>
            <span className="t-label">EXHAUST &amp; ACOUSTICS BENCH</span>
            <p className="exhaust-note">{exhaust.dynoNote}</p>
          </div>
          <div className="exhaust-metrics">
            <div className="ex-metric">
              <span>EST. SOUND</span>
              <strong>{telemetry.soundPressureDba.toFixed(1)} dBA</strong>
            </div>
            <div className="ex-metric">
              <span>HEADER / MUFFLER</span>
              <strong>
                {Math.round(telemetry.exhaustHeaderTempC)}° /{' '}
                {Math.round(telemetry.exhaustMufflerTempC)}°C
              </strong>
            </div>
            <div className="ex-metric">
              <span>CAT / FLOW</span>
              <strong>
                {exhaust.catInstalled ? 'Catalytic' : 'Cat-Delete'} ·{' '}
                {exhaust.backpressure.toFixed(2)}x
              </strong>
            </div>
            <button
              type="button"
              className={`baffle-toggle ${
                !exhaust.dbKillerSupported
                  ? 'baffle-disabled'
                  : dbKillerInstalled
                    ? 'baffle-in'
                    : 'baffle-out'
              }`}
              disabled={!exhaust.dbKillerSupported}
              onClick={() => setDbKillerInstalled((v) => !v)}
              title={
                exhaust.dbKillerSupported
                  ? 'Toggle removable dB-killer baffle insert'
                  : 'This exhaust system has no removable dB-killer insert'
              }
            >
              {!exhaust.dbKillerSupported
                ? exhaust.id === 'stock-oem'
                  ? 'Chambered OEM'
                  : 'No Baffle (Open)'
                : dbKillerInstalled
                  ? 'dB-Killer: IN'
                  : 'dB-Killer: OUT (+dBA)'}
            </button>
          </div>
        </div>

        <div className="exhaust-pills" role="group" aria-label="Exhaust Slip-On & Full System Presets">
          {EXHAUST_PROFILES.map((item) => {
            const active = item.id === exhaust.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`exhaust-pill ${active ? 'active' : ''}`}
                onClick={() => {
                  ensureAudioStarted();
                  setExhaustId(item.id);
                }}
              >
                <span className="pill-dot" style={{ backgroundColor: item.accentColor }} />
                <span className="pill-title">{item.name}</span>
                <span className="pill-sub">{item.materialBadge}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Handlebar & Foot Controls Bar */}
      <footer className="cockpit-bar tabular-nums" aria-label="Handlebar and Foot Controls">
        <div className="cockpit-group">
          <span className="cockpit-label">IGNITION</span>
          <button
            type="button"
            className={`cockpit-btn btn-starter ${riderControls.starterHeldUi ? 'active' : ''}`}
            onPointerDown={() => riderControls.setStarterHold(true)}
            onPointerUp={() => riderControls.setStarterHold(false)}
            onPointerLeave={() => riderControls.setStarterHold(false)}
            onPointerCancel={() => riderControls.setStarterHold(false)}
            title="Hold Electric Starter Motor (E)"
          >
            ⚡ Starter [E]
          </button>
          <button
            type="button"
            className={`cockpit-btn btn-kill ${telemetry.runState === 'OFF' ? 'active' : ''}`}
            onClick={riderControls.triggerKillswitch}
            title="Cut Ignition Killswitch (K)"
          >
            Kill [K]
          </button>
        </div>

        <div className="cockpit-group">
          <span className="cockpit-label">CLUTCH &amp; GEARBOX</span>
          <button
            type="button"
            className={`cockpit-btn btn-clutch ${riderControls.clutchPulledUi ? 'active' : ''}`}
            onPointerDown={() => riderControls.setClutchPulledHold(true)}
            onPointerUp={() => riderControls.setClutchPulledHold(false)}
            onPointerLeave={() => riderControls.setClutchPulledHold(false)}
            onPointerCancel={() => riderControls.setClutchPulledHold(false)}
            title="Hold Left Clutch Lever (Space)"
          >
            Clutch [Space] ({Math.round(telemetry.clutchEngagement * 100)}%)
          </button>
          <button
            type="button"
            className="cockpit-btn"
            onClick={riderControls.triggerDownshift}
            title="Downshift Gear (A)"
          >
            Down [A]
          </button>
          <button
            type="button"
            className={`cockpit-btn ${gearIndex === 0 ? 'active' : ''}`}
            onClick={riderControls.triggerNeutral}
            title="Shift to Neutral (N)"
          >
            N
          </button>
          <button
            type="button"
            className="cockpit-btn"
            onClick={riderControls.triggerUpshift}
            title="Upshift Gear (D)"
          >
            Up [D]
          </button>
        </div>

        <div className="cockpit-group cockpit-throttle-group">
          <span className="cockpit-label">THROTTLE &amp; BRAKE</span>
          <button
            type="button"
            className={`cockpit-btn btn-throttle ${riderControls.throttleUpHeldUi ? 'active' : ''}`}
            onPointerDown={() => riderControls.setThrottleUpHold(true)}
            onPointerUp={() => riderControls.setThrottleUpHold(false)}
            onPointerLeave={() => riderControls.setThrottleUpHold(false)}
            onPointerCancel={() => riderControls.setThrottleUpHold(false)}
            title="Hold Twist-Grip Throttle Open (W / Up Arrow) — Return spring closes on release"
          >
            Throttle [W] ({Math.round(telemetry.throttle * 100)}%)
          </button>
          <button
            type="button"
            className={`cockpit-btn btn-lock ${riderControls.lockedThrottleUi > 0.01 ? 'active' : ''}`}
            onClick={() => riderControls.toggleLockThrottle()}
            title="Toggle Cruise Throttle Lock at current opening (L)"
          >
            {riderControls.lockedThrottleUi > 0.01
              ? `Locked ${Math.round(riderControls.lockedThrottleUi * 100)}% [L]`
              : 'Lock [L]'}
          </button>
          <button
            type="button"
            className={`cockpit-btn btn-brake ${riderControls.brakeHeldUi ? 'active' : ''}`}
            onPointerDown={() => riderControls.setBrakeHold(true)}
            onPointerUp={() => riderControls.setBrakeHold(false)}
            onPointerLeave={() => riderControls.setBrakeHold(false)}
            onPointerCancel={() => riderControls.setBrakeHold(false)}
            title="Apply Disc Brakes & Release Cruise Lock (S / Down Arrow)"
          >
            Brake [S]
          </button>
        </div>

        <div className="cockpit-hints">
          <span>
            <strong>[Tab]</strong> Switch View · <strong>[F]</strong> Fullscreen ·{' '}
            <strong>[V]</strong> Camera · <strong>[H]</strong> Pass/Horn
          </span>
        </div>
      </footer>

      <RidingTutorialOverlay
        isOpen={tutorialOpen}
        onClose={() => setTutorialOpen(false)}
        gearIndex={gearIndex}
        rpm={telemetry.rpm}
        speedKph={telemetry.speedKph}
        lockedThrottle={riderControls.lockedThrottleUi}
        runState={telemetry.runState}
        idleRpm={preset.idleRpm}
      />
    </div>
  );
}

export default App;
