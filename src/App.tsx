import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ENGINE_PRESETS, EnginePreset } from './data/engines';
import { EngineCadCanvas } from './components/EngineCadCanvas';
import { FiringPhaseWheel } from './components/FiringPhaseWheel';
import { OscilloscopeCanvas } from './components/OscilloscopeCanvas';
import { GearingSawtoothChart } from './components/charts/GearingSawtoothChart';
import { DynoCurveChart } from './components/charts/DynoCurveChart';
import { EngineAudioController } from './audio/EngineAudioController';
import {
  applyGearShift,
  computeCoupledRpm,
  DrivetrainControls,
  DrivetrainMode,
  getEffectiveSprockets,
  getOverallRatio,
  SprocketMod,
  stepDrivetrainPhysics,
} from './physics/drivetrain';
import { evaluateMechanicalStress, MechanicalStressReport } from './physics/stress';
import './App.css';

interface TelemetrySnapshot {
  rpm: number;
  speedKph: number;
  netAccelMps2: number;
  engineTorqueNm: number;
  driveForceN: number;
  resistForceN: number;
  overallRatio: number;
  coupledRpm: number;
  wheelRps: number;
  isStalled: boolean;
  shiftCutActive: boolean;
  slipperClutchActive: boolean;
  gttActive: boolean;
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
    throttle: controls.throttle,
    gearIndex: controls.gearIndex,
    inclinePct: controls.inclinePct,
    speedKph,
    isStalled: false,
  });

  return {
    rpm,
    speedKph,
    netAccelMps2: 0,
    engineTorqueNm: 0,
    driveForceN: 0,
    resistForceN: 0,
    overallRatio,
    coupledRpm,
    wheelRps,
    isStalled: false,
    shiftCutActive: false,
    slipperClutchActive: false,
    gttActive: false,
    stress,
  };
}

export function App() {
  const [selectedEngineId, setSelectedEngineId] = useState<string>(ENGINE_PRESETS[0].id);
  const preset: EnginePreset = useMemo(
    () => ENGINE_PRESETS.find((item) => item.id === selectedEngineId) ?? ENGINE_PRESETS[0],
    [selectedEngineId],
  );

  const [mode, setMode] = useState<DrivetrainMode>('ROAD_DYNO');
  const [gearIndex, setGearIndex] = useState<number>(1);
  const [clutchHeld, setClutchHeld] = useState<boolean>(false);
  const [rearBrakeHeld, setRearBrakeHeld] = useState<boolean>(false);
  const [throttle, setThrottle] = useState<number>(0.22);
  const [inclinePct, setInclinePct] = useState<number>(0);
  const [sprocketMod, setSprocketMod] = useState<SprocketMod>({ frontDelta: 0, rearDelta: 0 });
  const [muted, setMuted] = useState<boolean>(false);

  const controlsRef = useRef<DrivetrainControls>({
    mode: 'ROAD_DYNO',
    gearIndex: 1,
    clutchHeld: false,
    rearBrakeHeld: false,
    throttle: 0.22,
    inclinePct: 0,
    sprocketMod: { frontDelta: 0, rearDelta: 0 },
  });

  useEffect(() => {
    controlsRef.current = {
      mode,
      gearIndex,
      clutchHeld,
      rearBrakeHeld,
      throttle,
      inclinePct,
      sprocketMod,
    };
  }, [mode, gearIndex, clutchHeld, rearBrakeHeld, throttle, inclinePct, sprocketMod]);

  const crankAngleRef = useRef<number>(0);
  const rpmRef = useRef<number>(preset.idleRpm);
  const throttleRef = useRef<number>(0.22);
  const speedMpsRef = useRef<number>(0);
  const isStalledRef = useRef<boolean>(false);
  const shiftCutTimerRef = useRef<number>(0);
  const slipperTimerRef = useRef<number>(0);
  const audioRef = useRef<EngineAudioController | null>(null);

  useEffect(() => {
    throttleRef.current = throttle;
  }, [throttle]);

  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>(() =>
    buildInitialTelemetry(preset, controlsRef.current, preset.idleRpm, 0),
  );

  const ensureAudio = useCallback(() => {
    if (!audioRef.current) {
      audioRef.current = new EngineAudioController();
      audioRef.current.setMuted(muted);
    }
    audioRef.current.start();
  }, [muted]);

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
        clutchHeld: false,
        rearBrakeHeld: false,
        throttle: scenario.throttle,
        inclinePct: scenario.inclinePct,
        sprocketMod: scenario.sprocketMod,
      };

      setSelectedEngineId(targetPreset.id);
      setMode(scenario.mode);
      setGearIndex(clampedGear);
      setClutchHeld(false);
      setRearBrakeHeld(false);
      setThrottle(scenario.throttle);
      throttleRef.current = scenario.throttle;
      setInclinePct(scenario.inclinePct);
      setSprocketMod(scenario.sprocketMod);
      controlsRef.current = nextControls;

      rpmRef.current = initialRpm;
      speedMpsRef.current = speedMps;
      isStalledRef.current = false;
      shiftCutTimerRef.current = 0;
      slipperTimerRef.current = 0;

      setTelemetry(buildInitialTelemetry(targetPreset, nextControls, initialRpm, speedMps));
    },
    [ensureAudio],
  );

  const handleSelectEngine = useCallback((nextId: string) => {
    const nextPreset = ENGINE_PRESETS.find((e) => e.id === nextId) ?? ENGINE_PRESETS[0];
    setSelectedEngineId(nextPreset.id);
    const maxGear = nextPreset.transmission.gears.length;
    setGearIndex((prev) => (prev > maxGear ? maxGear : prev));
    setSprocketMod({ frontDelta: 0, rearDelta: 0 });
    rpmRef.current = nextPreset.idleRpm;
    speedMpsRef.current = 0;
    isStalledRef.current = false;
    shiftCutTimerRef.current = 0;
    slipperTimerRef.current = 0;
    setTelemetry(buildInitialTelemetry(nextPreset, controlsRef.current, nextPreset.idleRpm, 0));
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
        isStalledRef.current,
      );
      setGearIndex(res.gearIndex);
      rpmRef.current = res.rpm;
      isStalledRef.current = res.isStalled;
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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) {
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        handleUpshift();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        handleDownshift();
      } else if (e.key === 'w' || e.key === 'W') {
        ensureAudio();
        setThrottle((prev) => Math.min(1, Number((prev + 0.08).toFixed(2))));
      } else if (e.key === 'c' || e.key === 'C') {
        setClutchHeld(true);
      } else if (e.key === 'b' || e.key === 'B') {
        setRearBrakeHeld(true);
      } else if (e.key >= '0' && e.key <= '9') {
        const digit = Number(e.key);
        const nextThrottle = digit === 0 ? 0 : digit / 9;
        setThrottle(nextThrottle);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'c' || e.key === 'C') {
        setClutchHeld(false);
      } else if (e.key === 'b' || e.key === 'B') {
        setRearBrakeHeld(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [ensureAudio, handleDownshift, handleUpshift]);

  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let uiAccumulator = 0;

    const tick = (now: number) => {
      const rawDt = (now - lastTime) / 1000;
      lastTime = now;
      const dt = Math.max(0.001, Math.min(0.05, rawDt));

      const step = stepDrivetrainPhysics({
        preset,
        controls: controlsRef.current,
        dt,
        currentRpm: rpmRef.current,
        currentSpeedMps: speedMpsRef.current,
        isStalled: isStalledRef.current,
        shiftCutTimerSec: shiftCutTimerRef.current,
        slipperActiveTimerSec: slipperTimerRef.current,
      });

      rpmRef.current = step.rpm;
      speedMpsRef.current = step.speedMps;
      isStalledRef.current = step.isStalled;
      shiftCutTimerRef.current = step.shiftCutTimerSec;
      slipperTimerRef.current = step.slipperActiveTimerSec;

      const degPerSec = (step.rpm / 60) * 360;
      crankAngleRef.current = (crankAngleRef.current + degPerSec * dt) % 720;

      const stress = evaluateMechanicalStress({
        preset,
        rpm: step.rpm,
        throttle: step.effectiveThrottle,
        gearIndex: controlsRef.current.gearIndex,
        inclinePct: controlsRef.current.inclinePct,
        speedKph: step.speedKph,
        isStalled: step.isStalled,
      });

      audioRef.current?.update({
        rpm: step.rpm,
        throttle: step.effectiveThrottle,
        cylinderCount: preset.cylinderCount,
        strokeCycles: preset.strokeCycles,
        baseToneHz: preset.exhaustToneHz,
        isStalled: step.isStalled,
        luggingIndexPct: stress.luggingIndexPct,
        shiftCutActive: step.shiftCutActive,
      });

      uiAccumulator += dt;
      if (uiAccumulator >= 0.032) {
        uiAccumulator = 0;
        setTelemetry({
          rpm: step.rpm,
          speedKph: step.speedKph,
          netAccelMps2: step.netAccelMps2,
          engineTorqueNm: step.engineTorqueNm,
          driveForceN: step.driveForceN,
          resistForceN: step.resistForceN,
          overallRatio: step.overallRatio,
          coupledRpm: step.coupledRpm,
          wheelRps: step.wheelRps,
          isStalled: step.isStalled,
          shiftCutActive: step.shiftCutActive,
          slipperClutchActive: step.slipperClutchActive,
          gttActive: step.gttActive,
          stress,
        });
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      audioRef.current?.stop();
    };
  }, [preset]);

  const toggleMute = () => {
    ensureAudio();
    const nextMuted = !muted;
    setMuted(nextMuted);
    audioRef.current?.setMuted(nextMuted);
  };

  const { frontTeeth, rearTeeth, finalDriveRatio } = getEffectiveSprockets(preset, sprocketMod);
  const liveOverallRatio = getOverallRatio(preset, gearIndex, sprocketMod);
  const gearCount = preset.transmission.gears.length;

  const pistonShearGaugePct = Math.min(100, (telemetry.stress.pistonSpeedMps / 24) * 100);
  const rodInertiaGaugePct = Math.min(100, (telemetry.stress.peakPistonGs / 4500) * 100);
  const luggingPct = telemetry.stress.luggingIndexPct;
  const shouldFlashDownshift = luggingPct > 35 && gearIndex > 1;

  return (
    <div className="lab-shell" onPointerDown={ensureAudio}>
      <header className="lab-header">
        <div>
          <p className="eyebrow">POWERTRAIN &amp; DYNAMICS SIMULATION LAB</p>
          <h1>Stroke &amp; Firing — Coupled Gearbox &amp; 3-Axis Stress Analyzer</h1>
        </div>
        <div className="header-controls">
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
          <button type="button" className="audio-btn" onClick={toggleMute}>
            {muted ? 'Unmute Synth' : 'Mute Synth'}
          </button>
        </div>
      </header>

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
          <span className="metric-label">Engine Speed</span>
          <strong className="metric-value">
            {telemetry.isStalled ? 'STALLED' : `${Math.round(telemetry.rpm)} RPM`}
          </strong>
          <span className="metric-sub">
            Redline {preset.redlineRpm} · Coupled {Math.round(telemetry.coupledRpm)} RPM
          </span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Road Speed &amp; Accel</span>
          <strong className="metric-value">{telemetry.speedKph.toFixed(1)} km/h</strong>
          <span className="metric-sub">
            {telemetry.netAccelMps2 >= 0 ? '+' : ''}
            {telemetry.netAccelMps2.toFixed(2)} m/s² · Wheel {telemetry.wheelRps.toFixed(1)} RPS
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
          <span className="metric-label">Engine Torque &amp; Drive</span>
          <strong className="metric-value">{telemetry.engineTorqueNm.toFixed(1)} Nm</strong>
          <span className="metric-sub">
            Drive {Math.round(telemetry.driveForceN)} N vs Resist {Math.round(telemetry.resistForceN)} N
          </span>
        </div>
        <div className="metric-card status-card">
          <span className="metric-label">Health &amp; Telemetry</span>
          <strong className="metric-value">{telemetry.stress.healthState}</strong>
          <div className="badges-row">
            {shouldFlashDownshift && (
              <span className="badge badge-flash-downshift">DOWNSHIFT!</span>
            )}
            {telemetry.slipperClutchActive && (
              <span className="badge badge-warn">SLIPPER CLUTCH ACTIVE</span>
            )}
            {telemetry.gttActive && <span className="badge badge-ok">GTT ANTI-STALL</span>}
            {telemetry.shiftCutActive && <span className="badge badge-info">90ms SHIFT CUT</span>}
            {clutchHeld && <span className="badge badge-muted">CLUTCH HELD</span>}
            {rearBrakeHeld && <span className="badge badge-warn">REAR BRAKE</span>}
          </div>
        </div>
      </section>

      <main className="main-grid">
        <div className="visual-column">
          <div className="panel">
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
              throttle={throttle}
              gearIndex={gearIndex}
              speedKph={telemetry.speedKph}
              stress={telemetry.stress}
              sprocketMod={sprocketMod}
              shiftCutActive={telemetry.shiftCutActive}
              slipperClutchActive={telemetry.slipperClutchActive}
              gttActive={telemetry.gttActive}
            />
          </div>

          <div className="panel">
            <DynoCurveChart
              preset={preset}
              rpmRef={rpmRef}
              throttleRef={throttleRef}
              gearIndex={gearIndex}
              sprocketMod={sprocketMod}
              isStalled={telemetry.isStalled}
            />
          </div>

          <div className="panel">
            <GearingSawtoothChart
              preset={preset}
              sprocketMod={sprocketMod}
              gearIndex={gearIndex}
              rpm={telemetry.rpm}
              speedKph={telemetry.speedKph}
            />
          </div>

          <div className="sub-visuals">
            <div className="panel">
              <div className="panel-head">
                <h3>Firing &amp; Crank Phase</h3>
                <span className="panel-meta">{preset.firingOrder}</span>
              </div>
              <FiringPhaseWheel preset={preset} crankAngleRef={crankAngleRef} />
            </div>
            <div className="panel">
              <div className="panel-head">
                <h3>Cylinder &amp; Exhaust Oscilloscope</h3>
                <span className="panel-meta">Live Waveform</span>
              </div>
              <OscilloscopeCanvas
                preset={preset}
                crankAngleRef={crankAngleRef}
                rpm={telemetry.rpm}
                throttle={throttle}
              />
            </div>
          </div>
        </div>

        <aside className="controls-column">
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
            <h2>Cockpit &amp; Gearbox Controls</h2>
            <p className="hint-text">
              Keys: <code>↑</code> Upshift · <code>↓</code> Downshift · <code>W</code> Throttle ·{' '}
              <code>C</code> Clutch · <code>B</code> Brake · <code>0–9</code> Throttle
            </p>

            <div className="gear-selector-wrap">
              <div className="gear-buttons">
                <button
                  type="button"
                  className={`gear-btn ${gearIndex === 0 ? 'selected' : ''}`}
                  onClick={() => shiftToGear(0)}
                >
                  N
                </button>
                {Array.from({ length: gearCount }, (_, idx) => idx + 1).map((g) => (
                  <button
                    key={g}
                    type="button"
                    className={`gear-btn ${gearIndex === g ? 'selected' : ''}`}
                    onClick={() => shiftToGear(g)}
                  >
                    {g}
                  </button>
                ))}
              </div>
              <div className="shift-step-buttons">
                <button type="button" className="secondary-btn" onClick={handleDownshift}>
                  ↓ Downshift
                </button>
                <button type="button" className="secondary-btn" onClick={handleUpshift}>
                  ↑ Upshift
                </button>
              </div>
            </div>

            <div className="lever-row">
              <button
                type="button"
                className={`toggle-lever ${clutchHeld ? 'engaged' : ''}`}
                onPointerDown={() => {
                  ensureAudio();
                  setClutchHeld(true);
                }}
                onPointerUp={() => setClutchHeld(false)}
                onPointerLeave={() => setClutchHeld(false)}
                onClick={() => setClutchHeld((v) => !v)}
              >
                Clutch (C): {clutchHeld ? 'PULLED' : 'ENGAGED'}
              </button>
              <button
                type="button"
                className={`toggle-lever ${rearBrakeHeld ? 'engaged-warn' : ''}`}
                onPointerDown={() => {
                  ensureAudio();
                  setRearBrakeHeld(true);
                }}
                onPointerUp={() => setRearBrakeHeld(false)}
                onPointerLeave={() => setRearBrakeHeld(false)}
                onClick={() => setRearBrakeHeld((v) => !v)}
              >
                Rear Brake (B): {rearBrakeHeld ? 'APPLIED' : 'RELEASED'}
              </button>
            </div>

            <div className="slider-group">
              <label htmlFor="throttle-slider">
                <span>Throttle (W / 0–9)</span>
                <strong>{Math.round(throttle * 100)}%</strong>
              </label>
              <input
                id="throttle-slider"
                type="range"
                min={0}
                max={100}
                value={Math.round(throttle * 100)}
                onChange={(e) => setThrottle(Number(e.target.value) / 100)}
              />
            </div>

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
          </div>

          <div className="panel tabular-nums">
            <div className="panel-head-inline">
              <h2>Live Sprocket Mod</h2>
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
                  {sprocketMod.frontDelta >= 0 ? `+${sprocketMod.frontDelta}` : sprocketMod.frontDelta}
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
                  {sprocketMod.rearDelta >= 0 ? `+${sprocketMod.rearDelta}` : sprocketMod.rearDelta}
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
    </div>
  );
}

export default App;
