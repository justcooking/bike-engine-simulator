import React, { useEffect, useMemo, useRef } from 'react';
import type { EnginePreset } from '../../data/engines';
import type { ExhaustProfile } from '../../data/exhausts';
import type { EngineRunState, SprocketMod } from '../../physics/drivetrain';
import { computeLiveTorqueNm, sampleDynoCurve, torqueToPowerPs } from '../../physics/dyno';
import type { MechanicalStressReport } from '../../physics/stress';
import { EngineCadCanvas } from '../EngineCadCanvas';
import type { ExhaustFlameState } from '../EngineCadCanvas';

export interface XRayEnginePipProps {
  preset: EnginePreset;
  exhaust: ExhaustProfile;
  crankAngleRef: React.MutableRefObject<number>;
  rpmRef: React.MutableRefObject<number>;
  throttleRef: React.MutableRefObject<number>;
  exhaustFlameRef: React.MutableRefObject<ExhaustFlameState>;
  rpm: number;
  throttle: number;
  runState: EngineRunState;
  gearIndex: number;
  speedKph: number;
  stress: MechanicalStressReport;
  sprocketMod: SprocketMod;
  shiftCutActive: boolean;
  slipperClutchActive: boolean;
  gttActive: boolean;
  starterInterlockBlocked: boolean;
  stallJoltActive: boolean;
  isOverrunDecel: boolean;
  engineBrakingTorqueNm: number;
  onClose: () => void;
}

export const XRayEnginePip: React.FC<XRayEnginePipProps> = ({
  preset,
  exhaust,
  crankAngleRef,
  rpmRef,
  throttleRef,
  exhaustFlameRef,
  rpm,
  throttle,
  runState,
  gearIndex,
  speedKph,
  stress,
  sprocketMod,
  shiftCutActive,
  slipperClutchActive,
  gttActive,
  starterInterlockBlocked,
  stallJoltActive,
  isOverrunDecel,
  engineBrakingTorqueNm,
  onClose,
}) => {
  const miniTqDotRef = useRef<SVGCircleElement | null>(null);
  const miniPsDotRef = useRef<SVGCircleElement | null>(null);

  const w = 264;
  const h = 58;
  const minRpm = 1000;
  const maxRpm = Math.max(6500, preset.maxRpm);

  const samples = useMemo(
    () => sampleDynoCurve(preset, minRpm, preset.redlineRpm, 250, exhaust),
    [preset, exhaust],
  );

  const maxTq = useMemo(
    () => Math.max(30, ...samples.map((s) => s.wotTorqueNm)) * 1.1,
    [samples],
  );
  const maxPs = useMemo(
    () => Math.max(25, ...samples.map((s) => s.powerPs)) * 1.1,
    [samples],
  );

  const toX = (r: number) =>
    8 + ((Math.max(minRpm, Math.min(maxRpm, r)) - minRpm) / (maxRpm - minRpm)) * (w - 16);
  const toTqY = (tq: number) => h - 8 - (Math.max(0, Math.min(maxTq, tq)) / maxTq) * (h - 16);
  const toPsY = (ps: number) => h - 8 - (Math.max(0, Math.min(maxPs, ps)) / maxPs) * (h - 16);

  const tqPath = useMemo(
    () =>
      samples
        .map((s, i) => `${i === 0 ? 'M' : 'L'} ${toX(s.rpm).toFixed(1)} ${toTqY(s.wotTorqueNm).toFixed(1)}`)
        .join(' '),
    [samples, maxTq, maxRpm],
  );

  const psPath = useMemo(
    () =>
      samples
        .map((s, i) => `${i === 0 ? 'M' : 'L'} ${toX(s.rpm).toFixed(1)} ${toPsY(s.powerPs).toFixed(1)}`)
        .join(' '),
    [samples, maxPs, maxRpm],
  );

  // 60fps DOM-only sync for mini torque/power operating dots (0 React re-renders)
  useEffect(() => {
    let rafId = 0;
    const syncDots = () => {
      const r = runState === 'RUNNING' ? rpmRef.current : 0;
      const th = runState === 'RUNNING' ? throttleRef.current : 0;
      const x = toX(r);
      const liveTq = Math.max(0, computeLiveTorqueNm(preset, r, th, exhaust));
      const livePs = torqueToPowerPs(liveTq, r);

      if (miniTqDotRef.current) {
        miniTqDotRef.current.setAttribute('cx', x.toFixed(1));
        miniTqDotRef.current.setAttribute('cy', toTqY(liveTq).toFixed(1));
      }
      if (miniPsDotRef.current) {
        miniPsDotRef.current.setAttribute('cx', x.toFixed(1));
        miniPsDotRef.current.setAttribute('cy', toPsY(livePs).toFixed(1));
      }
      rafId = requestAnimationFrame(syncDots);
    };
    rafId = requestAnimationFrame(syncDots);
    return () => cancelAnimationFrame(rafId);
  }, [exhaust, maxPs, maxRpm, maxTq, preset, rpmRef, runState, throttleRef]);

  const shearPct = Math.min(100, (stress.pistonSpeedMps / 24) * 100);
  const rodPct = Math.min(100, (stress.peakPistonGs / 4500) * 100);
  const lugPct = Math.min(100, stress.luggingIndexPct);

  return (
    <div className="xray-pip-dock tabular-nums" aria-label="X-Ray Engine Cutaway and Mini-Dyno Pod">
      <div className="xray-pip-header">
        <span>X-RAY CUTAWAY &amp; MINI-DYNO</span>
        <button
          type="button"
          className="pip-close-btn"
          onClick={onClose}
          aria-label="Hide X-Ray PIP"
        >
          ✕
        </button>
      </div>

      <div className="xray-pip-body">
        <EngineCadCanvas
          preset={preset}
          crankAngleRef={crankAngleRef}
          rpm={rpm}
          throttle={throttle}
          runState={runState}
          gearIndex={gearIndex}
          speedKph={Math.max(0, speedKph)}
          stress={stress}
          sprocketMod={sprocketMod}
          shiftCutActive={shiftCutActive}
          slipperClutchActive={slipperClutchActive}
          gttActive={gttActive}
          starterInterlockBlocked={starterInterlockBlocked}
          stallJoltActive={stallJoltActive}
          isOverrunDecel={isOverrunDecel}
          engineBrakingTorqueNm={engineBrakingTorqueNm}
          exhaustFlameRef={exhaustFlameRef}
        />
      </div>

      <div className="xray-pip-stress">
        <div className="pip-stress-row">
          <span>SHEAR {stress.pistonSpeedMps.toFixed(1)} m/s</span>
          <div className="pip-bar-track">
            <div
              className={`led-fill ${stress.pistonSpeedMps >= 18 ? 'led-crit' : stress.pistonSpeedMps >= 14 ? 'led-amber' : 'led-mono'}`}
              style={{ width: `${shearPct}%` }}
            />
          </div>
        </div>
        <div className="pip-stress-row">
          <span>ROD {Math.round(stress.peakPistonGs)}G</span>
          <div className="pip-bar-track">
            <div
              className={`led-fill ${stress.rodTensileStressPct >= 75 ? 'led-crit' : stress.rodTensileStressPct >= 45 ? 'led-amber' : 'led-mono'}`}
              style={{ width: `${rodPct}%` }}
            />
          </div>
        </div>
        <div className="pip-stress-row">
          <span>LUG {Math.round(lugPct)}%</span>
          <div className="pip-bar-track">
            <div
              className={`led-fill ${lugPct >= 60 ? 'led-crit' : lugPct > 35 ? 'led-amber' : 'led-mono'}`}
              style={{ width: `${lugPct}%` }}
            />
          </div>
        </div>
      </div>

      <div className="xray-pip-dyno">
        <svg viewBox={`0 0 ${w} ${h}`} className="pip-dyno-svg" aria-label="Mini Torque and Power Curve">
          <path d={tqPath} fill="none" stroke={preset.accentColor} strokeWidth="1.8" opacity="0.85" />
          <path d={psPath} fill="none" stroke="#38bdf8" strokeWidth="1.5" strokeDasharray="3 2" opacity="0.8" />
          <circle ref={miniTqDotRef} cx={toX(minRpm)} cy={toTqY(0)} r="3.5" fill="#fde047" stroke="#090d16" strokeWidth="1" />
          <circle ref={miniPsDotRef} cx={toX(minRpm)} cy={toPsY(0)} r="3.5" fill="#38bdf8" stroke="#090d16" strokeWidth="1" />
        </svg>
      </div>
    </div>
  );
};
