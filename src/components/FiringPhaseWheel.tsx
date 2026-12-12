import React, { useEffect, useState } from 'react';
import type { EnginePreset } from '../data/engines';
import { computeEngineTelemetry, normalizeDeg720 } from '../physics/kinematics';

interface FiringPhaseWheelProps {
  preset: EnginePreset;
  crankAngleRef: React.RefObject<number>;
}

export const FiringPhaseWheel: React.FC<FiringPhaseWheelProps> = ({ preset, crankAngleRef }) => {
  const [masterCrankDeg, setMasterCrankDeg] = useState<number>(0);

  useEffect(() => {
    let rafId = 0;
    const tick = () => {
      setMasterCrankDeg(normalizeDeg720(crankAngleRef.current ?? 0));
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [crankAngleRef]);

  const size = 124;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 44;

  const degToPoint = (deg720: number, r: number) => {
    const rad = ((deg720 / 720) * 360 - 90) * (Math.PI / 180);
    return {
      x: cx + r * Math.cos(rad),
      y: cy + r * Math.sin(rad),
    };
  };

  const pointer = degToPoint(masterCrankDeg, radius);
  const tel = computeEngineTelemetry(preset, masterCrankDeg, preset.idleRpm);
  const primaryCylinder = tel.cylinders[0];

  return (
    <div className="flex items-center gap-3 p-1">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0">
        <circle cx={cx} cy={cy} r={radius} fill="none" stroke="#1e293b" strokeWidth="8" />
        <circle
          cx={cx}
          cy={cy}
          r={radius}
          fill="none"
          stroke="rgba(249, 115, 22, 0.35)"
          strokeWidth="8"
          strokeDasharray={`${(Math.PI * radius) / 2} ${2 * Math.PI * radius}`}
          transform={`rotate(-90 ${cx} ${cy})`}
        />
        {preset.firingAnglesDeg.map((offset: number, idx: number) => {
          const p = degToPoint(offset, radius);
          return (
            <circle
              key={idx}
              cx={p.x}
              cy={p.y}
              r={5}
              fill={preset.accentColor}
              stroke="#090b0f"
              strokeWidth="1.5"
            />
          );
        })}

        <line
          x1={cx}
          y1={cy}
          x2={pointer.x}
          y2={pointer.y}
          stroke="#f8fafc"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <circle cx={cx} cy={cy} r={3.5} fill="#f8fafc" />

        <text x={cx} y={cy + 20} textAnchor="middle" fill="#94a3b8" fontSize="9" fontFamily="monospace">
          720° CYCLE
        </text>
      </svg>

      <div className="min-w-0 flex-1 space-y-1.5 text-xs">
        <div className="font-semibold text-slate-200">{preset.firingOrder}</div>
        <div className="text-[11px] text-slate-400">
          Offsets:{' '}
          <span className="font-mono text-slate-200">
            [{preset.firingAnglesDeg.map((d: number) => `${d}°`).join(', ')}]
          </span>
        </div>
        <div className="text-[11px] text-slate-400">
          Crank Angle: <span className="font-mono text-slate-100">{masterCrankDeg.toFixed(1)}°</span>
        </div>
        {primaryCylinder && (
          <div className="text-[11px] text-slate-400">
            Cyl 1 Phase:{' '}
            <span className="font-mono uppercase text-amber-300">{primaryCylinder.phase}</span>
          </div>
        )}
      </div>
    </div>
  );
};
