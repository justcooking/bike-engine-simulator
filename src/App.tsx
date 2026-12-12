import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Flame,
  Gauge,
  GitCompare,
  Hand,
  Play,
  Sliders,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { motion } from 'motion/react';
import { EngineAudioController } from './audio/EngineAudioController';
import { EngineCadCanvas, type CompareEntry } from './components/EngineCadCanvas';
import { FiringPhaseWheel } from './components/FiringPhaseWheel';
import { OscilloscopeCanvas } from './components/OscilloscopeCanvas';
import {
  ENGINE_PRESET_GROUPS,
  getBoreStrokeRatio,
  getEngineById,
  type EngineSpec,
} from './data/engines';
import {
  computeEngineTelemetry,
  normalizeDeg720,
  PISTON_SPEED_WARNING_MS,
  stepEngineRpm,
  type EngineTelemetry,
} from './physics/kinematics';

export function App() {
  const [selectedGroupId, setSelectedGroupId] = useState<string>('cb350');
  const [selectedVariantId, setSelectedVariantId] = useState<string>('cb350');
  const [compareMode, setCompareMode] = useState<boolean>(false);
  const [manualMode, setManualMode] = useState<boolean>(false);

  const [throttle, setThrottle] = useState<number>(0);
  const [isBlipping, setIsBlipping] = useState<boolean>(false);
  const [audioActive, setAudioActive] = useState<boolean>(false);
  const [analyserNode, setAnalyserNode] = useState<AnalyserNode | null>(null);
  const [manualAngleDeg, setManualAngleDeg] = useState<number>(0);

  const engine: EngineSpec = useMemo(() => getEngineById(selectedVariantId), [selectedVariantId]);
  const selectedGroup = useMemo(
    () => ENGINE_PRESET_GROUPS.find((g) => g.id === selectedGroupId) ?? ENGINE_PRESET_GROUPS[0],
    [selectedGroupId]
  );

  // Compare mode always compares CB350 (70x90.5) vs Ronin 225 (66x66) vs active KTM 390 variant
  const compareEngines: readonly CompareEntry[] = useMemo(() => {
    const cb = getEngineById('cb350');
    const ronin = getEngineById('ronin225');
    const ktm =
      selectedVariantId === 'ktm390-2026'
        ? getEngineById('ktm390-2026')
        : getEngineById('ktm390-r');
    return [
      { engine: cb, label: 'CB350 (0.77)' },
      { engine: ronin, label: 'RONIN 225 (1.00)' },
      { engine: ktm, label: ktm.id === 'ktm390-2026' ? '390 2026 (1.58)' : '390 R (1.39)' },
    ];
  }, [selectedVariantId]);

  // High-frequency physics state in refs for 60/120fps canvas + audio
  const rpmRef = useRef<number>(engine.idleRpm);
  const masterCrankDegRef = useRef<number>(0);
  const throttleRef = useRef<number>(0);
  const manualModeRef = useRef<boolean>(false);
  const engineRef = useRef<EngineSpec>(engine);
  const limiterCutRef = useRef<{ cutTimer: number }>({ cutTimer: 0 });
  const audioRef = useRef<EngineAudioController | null>(null);

  const [telemetry, setTelemetry] = useState<EngineTelemetry>(() =>
    computeEngineTelemetry(engine, 0, engine.idleRpm)
  );

  // Sync refs with React state
  useEffect(() => {
    engineRef.current = engine;
    rpmRef.current = Math.min(engine.limiterRpm, Math.max(engine.idleRpm, rpmRef.current));
    if (audioRef.current) {
      audioRef.current.configureEngine(engine);
    }
  }, [engine]);

  useEffect(() => {
    const effective = isBlipping ? 1.0 : throttle;
    throttleRef.current = effective;
  }, [throttle, isBlipping]);

  useEffect(() => {
    manualModeRef.current = manualMode;
    if (audioRef.current && audioRef.current.getIsRunning()) {
      audioRef.current.updateParams(
        manualMode ? 0 : rpmRef.current,
        throttleRef.current,
        !manualMode
      );
    }
  }, [manualMode]);

  // Spacebar hold-to-blip shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'BUTTON') return;
        e.preventDefault();
        setIsBlipping(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setIsBlipping(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  // Main physics + telemetry loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let lastUiUpdate = 0;

    const tick = (now: number) => {
      const dtSec = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const currentEngine = engineRef.current;

      if (!manualModeRef.current) {
        const nextRpm = stepEngineRpm(
          rpmRef.current,
          throttleRef.current,
          currentEngine,
          dtSec,
          limiterCutRef.current
        );
        rpmRef.current = nextRpm;

        // Advance crank angle: deg/s = (RPM / 60) * 360 = RPM * 6
        // For visual clarity at high RPMs while preserving exact frequency ratios,
        // we advance real-time crank angle at 1:1 physical speed (with subtle stroboscopic cap only if needed? No, 1:1 physical or 0.12x slow-mo? Let's keep 1:1 or 0.15x? Actually at 6000 RPM, 6000/60 = 100 rev/s which aliases on 60Hz monitors! Let's apply a clean time-scale factor of 0.08x for visual legibility while AudioWorklet runs at 1.0x real-time!).
        const visualTimeScale = 0.06;
        const deltaDeg = nextRpm * 6 * dtSec * visualTimeScale;
        masterCrankDegRef.current = normalizeDeg720(masterCrankDegRef.current + deltaDeg);

        if (audioRef.current && audioRef.current.getIsRunning()) {
          audioRef.current.updateParams(nextRpm, throttleRef.current, true);
        }
      }

      // Throttle React UI telemetry updates to ~30Hz for crisp readability without React overhead
      if (now - lastUiUpdate >= 32) {
        lastUiUpdate = now;
        const effectiveRpm = manualModeRef.current ? 0 : rpmRef.current;
        setTelemetry(
          computeEngineTelemetry(currentEngine, masterCrankDegRef.current, effectiveRpm)
        );
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  // Cleanup audio on unmount
  useEffect(() => {
    return () => {
      audioRef.current?.dispose();
    };
  }, []);

  const handleToggleAudio = useCallback(async () => {
    if (!audioRef.current) {
      audioRef.current = new EngineAudioController();
    }
    if (audioActive) {
      audioRef.current.stop();
      setAudioActive(false);
    } else {
      const ok = await audioRef.current.start(engineRef.current, masterCrankDegRef.current);
      setAudioActive(ok);
      if (ok) {
        setAnalyserNode(audioRef.current.getAnalyser());
        audioRef.current.updateParams(
          manualModeRef.current ? 0 : rpmRef.current,
          throttleRef.current,
          !manualModeRef.current
        );
      }
    }
  }, [audioActive]);

  const handleSelectGroup = (groupId: string) => {
    const grp = ENGINE_PRESET_GROUPS.find((g) => g.id === groupId);
    if (!grp) return;
    setSelectedGroupId(groupId);
    setSelectedVariantId(grp.defaultVariantId);
  };

  const handleManualCrankScrub = useCallback((deltaDeg: number) => {
    const next = normalizeDeg720(masterCrankDegRef.current + deltaDeg);
    masterCrankDegRef.current = next;
    setManualAngleDeg(next);
    setTelemetry(computeEngineTelemetry(engineRef.current, next, 0));
  }, []);

  const handleManualSliderChange = (deg: number) => {
    const next = normalizeDeg720(deg);
    masterCrankDegRef.current = next;
    setManualAngleDeg(next);
    setTelemetry(computeEngineTelemetry(engineRef.current, next, 0));
  };

  const boreStrokeRatio = getBoreStrokeRatio(engine);
  const rpmPercent = Math.min(100, (telemetry.rpm / engine.limiterRpm) * 100);
  const redlinePercent = (engine.redlineRpm / engine.limiterRpm) * 100;
  const primaryCyl = telemetry.cylinders[0];

  return (
    <div className="flex min-h-screen flex-col bg-[#090b0f] text-slate-100">
      {/* Top Industrial Header */}
      <header className="border-b border-slate-800/90 bg-[#0b0f17]/95 px-4 py-3 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-md border border-amber-500/40 bg-amber-500/10 text-amber-400">
              <Gauge className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-sm font-bold tracking-tight text-slate-100 sm:text-base">
                STROKE &amp; FIRING{' '}
                <span className="font-normal text-slate-400">
                  — First-Principles Motorcycle Engine Lab
                </span>
              </h1>
              <p className="font-mono-cad text-[11px] text-slate-400">
                SLIDER-CRANK KINEMATICS • 720° PHASE CADENCE • REAL-TIME AUDIOWORKLET WAVEGUIDE
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Compare Mode Toggle */}
            <button
              type="button"
              onClick={() => setCompareMode((v) => !v)}
              className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 font-mono-cad text-xs font-medium transition ${
                compareMode
                  ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                  : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600'
              }`}
            >
              <GitCompare className="h-3.5 w-3.5" />
              {compareMode ? 'EXIT COMPARE' : 'SPLIT COMPARE (CB350 / RONIN / 390)'}
            </button>

            {/* Start Ignition / Unmute AudioWorklet */}
            <button
              type="button"
              onClick={handleToggleAudio}
              className={`flex items-center gap-2 rounded-md border px-3.5 py-1.5 font-mono-cad text-xs font-semibold transition ${
                audioActive
                  ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300 shadow-[0_0_16px_rgba(16,185,129,0.2)]'
                  : 'border-amber-500/60 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
              }`}
            >
              {audioActive ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              {audioActive ? 'IGNITION ON (MUTE)' : 'START IGNITION / UNMUTE'}
            </button>
          </div>
        </div>

        {/* Engine Preset Bar */}
        <div className="mx-auto mt-3 flex max-w-[1600px] flex-wrap items-center gap-2">
          {ENGINE_PRESET_GROUPS.map((group) => {
            const active = group.id === selectedGroupId;
            return (
              <button
                key={group.id}
                type="button"
                onClick={() => handleSelectGroup(group.id)}
                className={`flex items-center gap-2 rounded-md border px-3 py-1.5 text-left transition ${
                  active
                    ? 'border-amber-500/60 bg-slate-800/90 text-slate-100'
                    : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                }`}
              >
                <span className="text-xs font-semibold">{group.label}</span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono-cad text-[10px] ${
                    active ? 'bg-amber-500/20 text-amber-300' : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {group.badge}
                </span>
              </button>
            );
          })}

          {/* Sub-toggle for KTM 390 Duke: R (89x64mm) vs 2026 Std (89x56.15mm) */}
          {selectedGroup.variants.length > 1 && (
            <div className="ml-auto flex items-center gap-1 rounded-md border border-orange-500/40 bg-orange-950/20 p-1">
              <span className="px-2 font-mono-cad text-[10px] font-semibold uppercase text-orange-300">
                Spec:
              </span>
              {selectedGroup.variants.map((variant) => (
                <button
                  key={variant.id}
                  type="button"
                  onClick={() => setSelectedVariantId(variant.id)}
                  className={`rounded px-2.5 py-1 font-mono-cad text-[11px] font-medium transition ${
                    selectedVariantId === variant.id
                      ? 'bg-orange-500 text-slate-950'
                      : 'text-orange-200/80 hover:bg-orange-500/15'
                  }`}
                >
                  {variant.id === 'ktm390-r' ? 'R (89×64mm)' : '2026 Std (89×56.15mm)'}
                </button>
              ))}
            </div>
          )}
        </div>
      </header>

      {/* Main Lab Workspace */}
      <main className="mx-auto grid w-full max-w-[1600px] flex-1 grid-cols-1 gap-4 p-4 lg:grid-cols-12">
        {/* Left / Center Stage: High-DPI CAD Cutaway + Oscilloscope */}
        <section className="flex flex-col gap-3 lg:col-span-8">
          <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-[#0b0f17] px-3.5 py-2">
            <div className="flex items-center gap-2.5">
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: engine.accentHex }}
              />
              <div>
                <span className="text-sm font-semibold text-slate-100">
                  {compareMode
                    ? 'Side-by-Side Scale Comparison — Identical RPM & mm Scale'
                    : engine.name}
                </span>
                <span className="ml-2.5 font-mono-cad text-xs text-slate-400">
                  {compareMode
                    ? 'CB350 (70×90.5) vs Ronin (66×66) vs KTM 390'
                    : engine.subtitle}
                </span>
              </div>
            </div>
            <div className="hidden font-mono-cad text-[11px] text-slate-400 sm:block">
              CAD SCALE: 1:1 RELATIVE • VISUAL TIME 0.06× FOR STROBE CLARITY
            </div>
          </div>

          <div className="h-[430px] w-full sm:h-[500px]">
            <EngineCadCanvas
              engine={engine}
              compareMode={compareMode}
              compareEngines={compareEngines}
              masterCrankDegRef={masterCrankDegRef}
              rpmRef={rpmRef}
              manualMode={manualMode}
              onManualCrankScrub={handleManualCrankScrub}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <OscilloscopeCanvas
              analyser={analyserNode}
              audioActive={audioActive}
              accentHex={engine.accentHex}
            />
            <FiringPhaseWheel
              engine={engine}
              masterCrankDeg={telemetry.masterCrankDeg}
              primaryCylinder={primaryCyl}
            />
          </div>
        </section>

        {/* Right Telemetry & Control Rail */}
        <aside className="flex flex-col gap-3 lg:col-span-4">
          {/* Live Telemetry Readouts */}
          <div className="rounded-lg border border-slate-800 bg-[#0b0f17] p-3.5">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="font-mono-cad text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Live Telemetry
              </span>
              {telemetry.isPistonSpeedWarning && (
                <motion.span
                  initial={{ opacity: 0.6 }}
                  animate={{ opacity: 1 }}
                  transition={{ repeat: Infinity, repeatType: 'reverse', duration: 0.45 }}
                  className="flex items-center gap-1 rounded border border-red-500/50 bg-red-500/15 px-2 py-0.5 font-mono-cad text-[10px] font-bold text-red-300"
                >
                  <AlertTriangle className="h-3 w-3" />
                  &gt; {PISTON_SPEED_WARNING_MS} m/s STRESS
                </motion.span>
              )}
            </div>

            {/* RPM Bar */}
            <div className="mb-3 rounded-md border border-slate-800/90 bg-slate-950/80 p-2.5">
              <div className="flex items-baseline justify-between">
                <span className="font-mono-cad text-[11px] text-slate-400">ENGINE SPEED</span>
                <div className="font-mono-cad text-2xl font-bold tracking-tight text-slate-100">
                  {Math.round(telemetry.rpm).toLocaleString()}{' '}
                  <span className="text-xs font-normal text-slate-400">RPM</span>
                </div>
              </div>
              <div className="relative mt-2 h-2.5 w-full overflow-hidden rounded-sm bg-slate-900">
                {/* Redline zone marker */}
                <div
                  className="absolute top-0 bottom-0 right-0 bg-red-500/25"
                  style={{ left: `${redlinePercent}%` }}
                />
                <div
                  className="h-full transition-[width] duration-75"
                  style={{
                    width: `${rpmPercent}%`,
                    backgroundColor:
                      telemetry.rpm >= engine.redlineRpm ? '#ef4444' : engine.accentHex,
                  }}
                />
              </div>
              <div className="mt-1 flex justify-between font-mono-cad text-[10px] text-slate-500">
                <span>IDLE {engine.idleRpm}</span>
                <span className="text-red-400/80">REDLINE {engine.redlineRpm.toLocaleString()}</span>
              </div>
            </div>

            {/* 4 Key Telemetry Tiles */}
            <div className="grid grid-cols-2 gap-2">
              <div
                className={`rounded-md border p-2.5 ${
                  telemetry.isPistonSpeedWarning
                    ? 'border-red-500/50 bg-red-950/20'
                    : 'border-slate-800 bg-slate-950/70'
                }`}
              >
                <div className="font-mono-cad text-[10px] text-slate-400">MEAN PISTON SPEED</div>
                <div
                  className={`mt-0.5 font-mono-cad text-lg font-bold ${
                    telemetry.isPistonSpeedWarning ? 'text-red-300' : 'text-slate-100'
                  }`}
                >
                  {telemetry.meanPistonSpeedMs.toFixed(2)}{' '}
                  <span className="text-xs font-normal text-slate-400">m/s</span>
                </div>
              </div>

              <div className="rounded-md border border-slate-800 bg-slate-950/70 p-2.5">
                <div className="font-mono-cad text-[10px] text-slate-400">PEAK PISTON G-FORCE</div>
                <div className="mt-0.5 font-mono-cad text-lg font-bold text-slate-100">
                  {telemetry.peakPistonGForce.toFixed(0)}{' '}
                  <span className="text-xs font-normal text-slate-400">G</span>
                </div>
              </div>

              <div className="rounded-md border border-slate-800 bg-slate-950/70 p-2.5">
                <div className="font-mono-cad text-[10px] text-slate-400">FIRING FREQUENCY</div>
                <div className="mt-0.5 font-mono-cad text-lg font-bold text-slate-100">
                  {telemetry.firingFrequencyHz.toFixed(1)}{' '}
                  <span className="text-xs font-normal text-slate-400">Hz</span>
                </div>
              </div>

              <div className="rounded-md border border-slate-800 bg-slate-950/70 p-2.5">
                <div className="font-mono-cad text-[10px] text-slate-400">CRANK ANGLE (720°)</div>
                <div className="mt-0.5 font-mono-cad text-lg font-bold text-slate-100">
                  {telemetry.masterCrankDeg.toFixed(1)}°
                </div>
              </div>
            </div>
          </div>

          {/* Throttle & Manual Flywheel Controls */}
          <div className="rounded-lg border border-slate-800 bg-[#0b0f17] p-3.5 space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-mono-cad text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <Sliders className="h-3.5 w-3.5" />
                Throttle &amp; Crank Control
              </span>
              <button
                type="button"
                onClick={() => setManualMode((v) => !v)}
                className={`flex items-center gap-1.5 rounded border px-2.5 py-1 font-mono-cad text-[10px] font-semibold transition ${
                  manualMode
                    ? 'border-amber-500/60 bg-amber-500/20 text-amber-200'
                    : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600'
                }`}
              >
                {manualMode ? <Play className="h-3 w-3" /> : <Hand className="h-3 w-3" />}
                {manualMode ? 'RESUME RUNNING' : 'MANUAL FLYWHEEL DRAG'}
              </button>
            </div>

            {!manualMode ? (
              <>
                <div>
                  <div className="mb-1.5 flex items-center justify-between font-mono-cad text-xs">
                    <span className="text-slate-300">TWIST-GRIP THROTTLE</span>
                    <span className="font-bold text-amber-400">
                      {Math.round((isBlipping ? 1 : throttle) * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round((isBlipping ? 1 : throttle) * 100)}
                    onChange={(e) => setThrottle(Number(e.target.value) / 100)}
                    className="cad-slider w-full"
                  />
                </div>

                <button
                  type="button"
                  onPointerDown={() => setIsBlipping(true)}
                  onPointerUp={() => setIsBlipping(false)}
                  onPointerLeave={() => setIsBlipping(false)}
                  className={`flex w-full items-center justify-center gap-2 rounded-md border py-2.5 font-mono-cad text-xs font-bold uppercase tracking-wider transition select-none ${
                    isBlipping
                      ? 'border-orange-400 bg-orange-500 text-slate-950 shadow-[0_0_20px_rgba(249,115,22,0.45)]'
                      : 'border-orange-500/50 bg-orange-500/15 text-orange-200 hover:bg-orange-500/25'
                  }`}
                >
                  <Flame className="h-4 w-4" />
                  HOLD TO BLIP THROTTLE (SPACEBAR)
                </button>
              </>
            ) : (
              <div className="space-y-2 rounded-md border border-amber-500/30 bg-amber-950/15 p-2.5">
                <div className="flex items-center justify-between font-mono-cad text-xs">
                  <span className="text-amber-200">DEGREE-BY-DEGREE SCRUB</span>
                  <span className="font-bold text-amber-300">{manualAngleDeg.toFixed(1)}°</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={720}
                  step={1}
                  value={Math.round(manualAngleDeg)}
                  onChange={(e) => handleManualSliderChange(Number(e.target.value))}
                  className="cad-slider w-full"
                />
                <div className="grid grid-cols-4 gap-1 text-center font-mono-cad text-[10px]">
                  <button
                    type="button"
                    onClick={() => handleManualSliderChange(0)}
                    className="rounded bg-orange-500/20 py-1 text-orange-300 hover:bg-orange-500/30"
                  >
                    0° PWR
                  </button>
                  <button
                    type="button"
                    onClick={() => handleManualSliderChange(180)}
                    className="rounded bg-slate-800 py-1 text-slate-300 hover:bg-slate-700"
                  >
                    180° EXH
                  </button>
                  <button
                    type="button"
                    onClick={() => handleManualSliderChange(360)}
                    className="rounded bg-sky-500/20 py-1 text-sky-300 hover:bg-sky-500/30"
                  >
                    360° INT
                  </button>
                  <button
                    type="button"
                    onClick={() => handleManualSliderChange(540)}
                    className="rounded bg-yellow-500/20 py-1 text-yellow-300 hover:bg-yellow-500/30"
                  >
                    540° CMP
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Geometry & Acoustic Spec Card */}
          <div className="rounded-lg border border-slate-800 bg-[#0b0f17] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-mono-cad text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Engine Geometry &amp; Acoustics
              </span>
              <span className="rounded bg-slate-800 px-2 py-0.5 font-mono-cad text-[10px] text-slate-300">
                B/S {boreStrokeRatio.toFixed(2)}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 font-mono-cad text-[11px]">
              <div className="rounded bg-slate-950/80 p-2">
                <div className="text-[10px] text-slate-500">BORE × STROKE</div>
                <div className="mt-0.5 font-semibold text-slate-200">
                  {engine.boreMm} × {engine.strokeMm}
                </div>
              </div>
              <div className="rounded bg-slate-950/80 p-2">
                <div className="text-[10px] text-slate-500">ROD LENGTH</div>
                <div className="mt-0.5 font-semibold text-slate-200">{engine.rodLengthMm} mm</div>
              </div>
              <div className="rounded bg-slate-950/80 p-2">
                <div className="text-[10px] text-slate-500">COMPRESSION</div>
                <div className="mt-0.5 font-semibold text-slate-200">
                  {engine.compressionRatio}:1
                </div>
              </div>
              <div className="rounded bg-slate-950/80 p-2">
                <div className="text-[10px] text-slate-500">DISPLACEMENT</div>
                <div className="mt-0.5 font-semibold text-slate-200">
                  {engine.displacementCc} cc
                </div>
              </div>
              <div className="rounded bg-slate-950/80 p-2">
                <div className="text-[10px] text-slate-500">INERTIA J</div>
                <div className="mt-0.5 font-semibold text-slate-200">
                  {engine.flywheelInertia} kg·m²
                </div>
              </div>
              <div className="rounded bg-slate-950/80 p-2">
                <div className="text-[10px] text-slate-500">VALVETRAIN</div>
                <div className="mt-0.5 truncate font-semibold text-slate-200">
                  {engine.valvetrain}
                </div>
              </div>
            </div>

            <div className="flex items-start gap-2 rounded-md border border-slate-800/80 bg-slate-950/70 p-2.5 text-xs text-slate-300">
              <Zap className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
              <div>
                <div className="font-mono-cad text-[10px] font-semibold uppercase text-amber-300">
                  {engine.acoustics.characterLabel}
                </div>
                <p className="mt-1 leading-relaxed text-slate-400">{engine.engineeringNote}</p>
              </div>
            </div>
          </div>
        </aside>
      </main>
    </div>
  );
}

export default App;
