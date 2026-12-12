import React from 'react';
import type { EngineSpec } from '../data/engines';
import type { CylinderKinematics } from '../physics/kinematics';

interface FiringPhaseWheelProps {
  engine: EngineSpec;
  masterCrankDeg: number;
  primaryCylinder: CylinderKinematics | undefined;
}

export const FiringPhaseWheel: React.FC<FiringPhaseWheelProps> = ({
  engine,
  masterCrankDeg,
  primaryCylinder,
}) => {
  const size = 128;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 46;

  // Map 0..720 deg around the circle (top = 0° TDC Combustion)
  const degToPoint = (deg720: number, r: number) => {
    const rad = ((deg720 / 720) * 360 - 90) * (Math.PI / 180);
    return {
      x: cx + r * Math.cos(rad),
      y: cy + r * Math.sin(rad),
    };
  };

  const pointer = degToPoint(masterCrankDeg, radius);

  return (
    <div className="flex items-center gap-3 rounded-lg border border-slate-800 bg-[#0b0f17] p-2.5">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0">
        {/* 4-stroke quadrant arcs */}
        <circle cx={cx} cy={cy} r={radius} fill="none" stroke="#1e293b" strokeWidth="8" />
        {/* Power 0..180 (0..90 deg on 720 wheel) */}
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
        {/* Firing event markers */}
        {engine.firingOffsetsDeg.map((offset, idx) => {
          const p = degToPoint(offset, radius);
          return (
            <g key={idx}>
              <circle cx={p.x} cy={p.y} r={5} fill={engine.accentHex} stroke="#090b0f" strokeWidth="1.5" />
            </g>
          );
        })}

        {/* Active crank needle */}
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

        <text
          x={cx}
          y={cy + 20}
          textAnchor="middle"
          className="fill-slate-400 font-mono-cad text-[9px]"
        >
          720° CYCLE
        </text>
      </svg>

      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="font-mono-cad text-[11px] font-semibold uppercase tracking-wider text-slate-300">
          Crank Firing Phase
        </div>
        <div className="font-mono-cad text-xs text-slate-200">{engine.firingCadenceLabel}</div>
        <div className="text-[11px] text-slate-400">
          Offsets:{' '}
          <span className="font-mono-cad text-slate-200">
            [{engine.firingOffsetsDeg.map((d) => `${d}°`).join(', ')}]
          </span>
        </div>
        {primaryCylinder && (
          <div className="grid grid-cols-2 gap-1.5 pt-0.5 font-mono-cad text-[10px]">
            <div className="rounded bg-slate-900/90 px-1.5 py-1 text-slate-400">
              1° Force:{' '}
              <span className="text-slate-200">
                {(primaryCylinder.primaryAccelMs2 / 9.80665).toFixed(0)}G
              </span>
            </div>
            <div className="rounded bg-slate-900/90 px-1.5 py-1 text-slate-400">
              2° Force:{' '}
              <span className="text-amber-300">
                {(primaryCylinder.secondaryAccelMs2 / 9.80665).toFixed(0)}G
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
