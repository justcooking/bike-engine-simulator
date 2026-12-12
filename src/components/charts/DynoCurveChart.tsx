import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ENGINE_PRESETS, EnginePreset } from '../../data/engines';
import {
  computeDynoPeaks,
  computeLiveTorqueNm,
  computeWotTorqueNm,
  sampleDynoCurve,
  torqueToPowerPs,
} from '../../physics/dyno';
import { getOverallRatio, SprocketMod } from '../../physics/drivetrain';

export type DynoViewMode = 'DUAL_AXIS' | 'UNIFIED_7023' | 'WHEEL_TORQUE';

export interface DynoCurveChartProps {
  preset: EnginePreset;
  rpmRef: React.MutableRefObject<number>;
  throttleRef: React.MutableRefObject<number>;
  gearIndex: number;
  sprocketMod: SprocketMod;
  isStalled: boolean;
}

interface HoverReadout {
  rpm: number;
  wotTorqueNm: number;
  wotPowerPs: number;
  liveTorqueNm: number;
  livePowerPs: number;
  wheelTorqueNm: number;
}

const RPM_AXIS_MIN = 1000;
const RPM_AXIS_MAX = 11500;
const CROSSOVER_RPM_7023 = 7023.5;

export const DynoCurveChart: React.FC<DynoCurveChartProps> = ({
  preset,
  rpmRef,
  throttleRef,
  gearIndex,
  sprocketMod,
  isStalled,
}) => {
  const [viewMode, setViewMode] = useState<DynoViewMode>('DUAL_AXIS');
  const [ghostId, setGhostId] = useState<string>('duke-390-single');
  const [hoverData, setHoverData] = useState<HoverReadout | null>(null);

  const sweepLineRef = useRef<SVGLineElement | null>(null);
  const tqDotRef = useRef<SVGCircleElement | null>(null);
  const psDotRef = useRef<SVGCircleElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const ghostPreset: EnginePreset | null = useMemo(() => {
    if (ghostId === 'none' || ghostId === preset.id) {
      return null;
    }
    return ENGINE_PRESETS.find((e) => e.id === ghostId) ?? null;
  }, [ghostId, preset.id]);

  const effectiveGearIndex = gearIndex >= 1 ? gearIndex : 1;
  const activeOverallRatio = getOverallRatio(preset, effectiveGearIndex, sprocketMod);
  const wheelMultiplier = activeOverallRatio > 0 ? activeOverallRatio : 1;

  const samples = useMemo(
    () => sampleDynoCurve(preset, RPM_AXIS_MIN, preset.redlineRpm, 100),
    [preset],
  );
  const peaks = useMemo(() => computeDynoPeaks(preset), [preset]);

  const ghostSamples = useMemo(() => {
    if (!ghostPreset) {
      return [];
    }
    return sampleDynoCurve(ghostPreset, RPM_AXIS_MIN, ghostPreset.redlineRpm, 100);
  }, [ghostPreset]);

  const width = 660;
  const height = 285;
  const padLeft = 52;
  const padRight = 52;
  const padTop = 22;
  const padBottom = 34;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxTorqueScale = useMemo(() => {
    if (viewMode === 'WHEEL_TORQUE') {
      const maxWheel = Math.max(
        120,
        ...samples.map((s) => s.wotTorqueNm * wheelMultiplier),
      );
      return Math.ceil(maxWheel / 50) * 50;
    }
    if (viewMode === 'UNIFIED_7023') {
      const maxVal = Math.max(
        140,
        ...samples.map((s) => Math.max(s.wotTorqueNm, s.powerPs)),
      );
      return Math.ceil(maxVal / 20) * 20;
    }
    const maxTq = Math.max(40, ...samples.map((s) => s.wotTorqueNm));
    return Math.ceil(maxTq / 15) * 15;
  }, [samples, viewMode, wheelMultiplier]);

  const maxPowerScale = useMemo(() => {
    if (viewMode === 'UNIFIED_7023') {
      return maxTorqueScale;
    }
    const maxPs = Math.max(30, ...samples.map((s) => s.powerPs));
    return Math.ceil(maxPs / 15) * 15;
  }, [maxTorqueScale, samples, viewMode]);

  const toX = (rpmVal: number) =>
    padLeft +
    ((Math.max(RPM_AXIS_MIN, Math.min(RPM_AXIS_MAX, rpmVal)) - RPM_AXIS_MIN) /
      (RPM_AXIS_MAX - RPM_AXIS_MIN)) *
      plotW;

  const toTorqueY = (tqVal: number) =>
    padTop + plotH - (Math.max(0, Math.min(maxTorqueScale, tqVal)) / maxTorqueScale) * plotH;

  const toPowerY = (psVal: number) =>
    padTop + plotH - (Math.max(0, Math.min(maxPowerScale, psVal)) / maxPowerScale) * plotH;

  const torquePathD = useMemo(() => {
    if (samples.length === 0) {
      return '';
    }
    return samples
      .map((s, i) => {
        const yVal =
          viewMode === 'WHEEL_TORQUE' ? s.wotTorqueNm * wheelMultiplier : s.wotTorqueNm;
        return `${i === 0 ? 'M' : 'L'} ${toX(s.rpm).toFixed(1)} ${toTorqueY(yVal).toFixed(1)}`;
      })
      .join(' ');
  }, [samples, viewMode, wheelMultiplier, maxTorqueScale]);

  const powerPathD = useMemo(() => {
    if (samples.length === 0 || viewMode === 'WHEEL_TORQUE') {
      return '';
    }
    return samples
      .map((s, i) => `${i === 0 ? 'M' : 'L'} ${toX(s.rpm).toFixed(1)} ${toPowerY(s.powerPs).toFixed(1)}`)
      .join(' ');
  }, [samples, viewMode, maxPowerScale]);

  const ghostTorquePathD = useMemo(() => {
    if (!ghostPreset || ghostSamples.length === 0) {
      return '';
    }
    const ghostMult =
      viewMode === 'WHEEL_TORQUE'
        ? getOverallRatio(ghostPreset, effectiveGearIndex, { frontDelta: 0, rearDelta: 0 }) || 1
        : 1;
    return ghostSamples
      .map((s, i) => {
        const yVal = s.wotTorqueNm * ghostMult;
        return `${i === 0 ? 'M' : 'L'} ${toX(s.rpm).toFixed(1)} ${toTorqueY(yVal).toFixed(1)}`;
      })
      .join(' ');
  }, [ghostPreset, ghostSamples, viewMode, effectiveGearIndex, maxTorqueScale]);

  const ghostPowerPathD = useMemo(() => {
    if (!ghostPreset || ghostSamples.length === 0 || viewMode === 'WHEEL_TORQUE') {
      return '';
    }
    return ghostSamples
      .map((s, i) => `${i === 0 ? 'M' : 'L'} ${toX(s.rpm).toFixed(1)} ${toPowerY(s.powerPs).toFixed(1)}`)
      .join(' ');
  }, [ghostPreset, ghostSamples, viewMode, maxPowerScale]);

  // 60fps DOM-only sync for live sweep line & operating dots (zero React state updates per frame)
  useEffect(() => {
    let rafId = 0;

    const updateDom = () => {
      const curRpm = isStalled ? 0 : rpmRef.current;
      const curThrottle = isStalled ? 0 : throttleRef.current;
      const clampedRpm = Math.max(RPM_AXIS_MIN, Math.min(RPM_AXIS_MAX, curRpm));
      const x = toX(clampedRpm);

      const liveTq = computeLiveTorqueNm(preset, curRpm, curThrottle);
      const displayTq =
        viewMode === 'WHEEL_TORQUE' ? Math.max(0, liveTq) * wheelMultiplier : Math.max(0, liveTq);
      const yTq = toTorqueY(displayTq);

      const livePs = torqueToPowerPs(Math.max(0, liveTq), curRpm);
      const yPs = toPowerY(livePs);

      if (sweepLineRef.current) {
        sweepLineRef.current.setAttribute('x1', x.toFixed(1));
        sweepLineRef.current.setAttribute('x2', x.toFixed(1));
      }
      if (tqDotRef.current) {
        tqDotRef.current.setAttribute('cx', x.toFixed(1));
        tqDotRef.current.setAttribute('cy', yTq.toFixed(1));
      }
      if (psDotRef.current) {
        psDotRef.current.setAttribute('cx', x.toFixed(1));
        psDotRef.current.setAttribute('cy', yPs.toFixed(1));
      }

      rafId = requestAnimationFrame(updateDom);
    };

    rafId = requestAnimationFrame(updateDom);
    return () => cancelAnimationFrame(rafId);
  }, [preset, rpmRef, throttleRef, isStalled, viewMode, wheelMultiplier, maxTorqueScale, maxPowerScale]);

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) {
      return;
    }
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) {
      return;
    }
    const viewX = ((e.clientX - rect.left) / rect.width) * width;
    const clampedPlotX = Math.max(padLeft, Math.min(padLeft + plotW, viewX));
    const ratio = (clampedPlotX - padLeft) / plotW;
    const scrubbedRpm = Math.round(
      RPM_AXIS_MIN + ratio * (RPM_AXIS_MAX - RPM_AXIS_MIN),
    );
    const wotTq = computeWotTorqueNm(preset, scrubbedRpm);
    const wotPs = torqueToPowerPs(wotTq, scrubbedRpm);
    const liveTq = computeLiveTorqueNm(preset, scrubbedRpm, throttleRef.current);
    const livePs = torqueToPowerPs(Math.max(0, liveTq), scrubbedRpm);

    setHoverData({
      rpm: scrubbedRpm,
      wotTorqueNm: wotTq,
      wotPowerPs: wotPs,
      liveTorqueNm: liveTq,
      livePowerPs: livePs,
      wheelTorqueNm: Math.max(0, liveTq) * wheelMultiplier,
    });
  };

  const lugZoneEndX = toX(preset.transmission.lugRpmThreshold);
  const sweetStartX = toX(peaks.torqueRpm);
  const sweetEndX = toX(peaks.powerRpm);
  const redlineX = toX(preset.redlineRpm);
  const crossoverX = toX(CROSSOVER_RPM_7023);

  const peakTqDisplay =
    viewMode === 'WHEEL_TORQUE' ? peaks.torqueNm * wheelMultiplier : peaks.torqueNm;
  const peakTqY = toTorqueY(peakTqDisplay);
  const peakTqX = toX(peaks.torqueRpm);

  const peakPsX = toX(peaks.powerRpm);
  const peakPsY = toPowerY(peaks.powerPs);

  const rpmTicks = [2000, 4000, 6000, 8000, 10000];

  return (
    <div className="dyno-panel tabular-nums">
      <div className="panel-head">
        <div>
          <h3>Coupled RPM–Torque (Nm) &amp; RPM–Power (PS) Dyno</h3>
          <span className="panel-meta">
            PS = (Nm × RPM) / 7023.5 · Peak τ {peaks.torqueNm.toFixed(1)} Nm @{' '}
            {peaks.torqueRpm.toLocaleString()} RPM · Peak P {peaks.powerPs.toFixed(1)} PS (
            {peaks.powerKw.toFixed(1)} kW) @ {peaks.powerRpm.toLocaleString()} RPM
          </span>
        </div>
        <div className="ghost-select-wrap">
          <label htmlFor="dyno-ghost-select" className="panel-meta">
            Ghost Overlay:
          </label>
          <select
            id="dyno-ghost-select"
            value={ghostId}
            onChange={(e) => setGhostId(e.target.value)}
            className="ghost-select"
          >
            <option value="none">None</option>
            {ENGINE_PRESETS.filter((e) => e.id !== preset.id).map((item) => (
              <option key={item.id} value={item.id}>
                {item.shortName}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="dyno-mode-tabs" role="tablist" aria-label="Dyno Scale Mode">
        <button
          type="button"
          className={viewMode === 'DUAL_AXIS' ? 'active' : ''}
          onClick={() => setViewMode('DUAL_AXIS')}
        >
          Dual-Axis Scale
        </button>
        <button
          type="button"
          className={viewMode === 'UNIFIED_7023' ? 'active' : ''}
          onClick={() => setViewMode('UNIFIED_7023')}
        >
          Unified Numeric Scale (7,023 RPM Crossover)
        </button>
        <button
          type="button"
          className={viewMode === 'WHEEL_TORQUE' ? 'active' : ''}
          onClick={() => setViewMode('WHEEL_TORQUE')}
        >
          Wheel Torque by Gear (Nm × Overall Ratio)
        </button>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        className="dyno-svg"
        onPointerMove={handlePointerMove}
        onPointerLeave={() => setHoverData(null)}
        role="img"
        aria-label="Interactive RPM torque and power dynamometer curve"
      >
        {/* Shaded Left Lugging Danger Zone (< lugRpmThreshold) */}
        <rect
          x={padLeft}
          y={padTop}
          width={Math.max(0, lugZoneEndX - padLeft)}
          height={plotH}
          fill="rgba(239, 68, 68, 0.09)"
        />

        {/* Shaded Powerband Sweet-Spot Window (Peak Torque RPM -> Peak Power RPM) */}
        {sweetEndX > sweetStartX && (
          <rect
            x={sweetStartX}
            y={padTop}
            width={sweetEndX - sweetStartX}
            height={plotH}
            fill="rgba(16, 185, 129, 0.13)"
          />
        )}

        {/* Shaded Right Redline Zone (>= redlineRpm) */}
        {padLeft + plotW > redlineX && (
          <rect
            x={redlineX}
            y={padTop}
            width={padLeft + plotW - redlineX}
            height={plotH}
            fill="rgba(249, 115, 22, 0.11)"
          />
        )}

        {/* Zone captions */}
        <text
          x={padLeft + 6}
          y={padTop + 12}
          fill="#fca5a5"
          fontSize="9"
          fontWeight="700"
        >
          LUG ZONE
        </text>
        {sweetEndX - sweetStartX > 46 && (
          <text
            x={(sweetStartX + sweetEndX) / 2}
            y={padTop + 12}
            textAnchor="middle"
            fill="#6ee7b7"
            fontSize="9"
            fontWeight="700"
          >
            POWERBAND SWEET-SPOT
          </text>
        )}
        {padLeft + plotW - redlineX > 36 && (
          <text
            x={Math.min(padLeft + plotW - 6, redlineX + 8)}
            y={padTop + 12}
            fill="#fdba74"
            fontSize="9"
            fontWeight="700"
          >
            REDLINE
          </text>
        )}

        {/* Horizontal grid lines & Y labels */}
        {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
          const y = padTop + plotH * (1 - frac);
          const leftVal = Math.round(maxTorqueScale * frac);
          const rightVal = Math.round(maxPowerScale * frac);
          return (
            <g key={`grid-y-${frac}`}>
              <line
                x1={padLeft}
                y1={y}
                x2={padLeft + plotW}
                y2={y}
                stroke="rgba(148, 163, 184, 0.14)"
                strokeDasharray="3 3"
              />
              <text
                x={padLeft - 7}
                y={y + 3.5}
                textAnchor="end"
                fill="#cbd5e1"
                fontSize="9.5"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                {leftVal}
              </text>
              {viewMode !== 'WHEEL_TORQUE' && (
                <text
                  x={padLeft + plotW + 7}
                  y={y + 3.5}
                  textAnchor="start"
                  fill="#93c5fd"
                  fontSize="9.5"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                >
                  {rightVal}
                </text>
              )}
            </g>
          );
        })}

        {/* Vertical RPM ticks */}
        {rpmTicks.map((tick) => {
          const x = toX(tick);
          return (
            <g key={`rpm-tick-${tick}`}>
              <line
                x1={x}
                y1={padTop}
                x2={x}
                y2={padTop + plotH}
                stroke="rgba(148, 163, 184, 0.13)"
                strokeDasharray="3 3"
              />
              <text
                x={x}
                y={padTop + plotH + 15}
                textAnchor="middle"
                fill="#94a3b8"
                fontSize="9.5"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                {(tick / 1000).toFixed(0)}k
              </text>
            </g>
          );
        })}

        {/* 7,023.5 RPM Crossover Line in Unified Scale mode */}
        {viewMode === 'UNIFIED_7023' && (
          <g>
            <line
              x1={crossoverX}
              y1={padTop}
              x2={crossoverX}
              y2={padTop + plotH}
              stroke="#facc15"
              strokeWidth="1.5"
              strokeDasharray="4 3"
            />
            <text
              x={crossoverX + 4}
              y={padTop + 24}
              fill="#fde047"
              fontSize="9"
              fontWeight="700"
              fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
            >
              7,023.5 RPM (Nm = PS)
            </text>
          </g>
        )}

        {/* Ghost overlay curves */}
        {ghostTorquePathD && (
          <path
            d={ghostTorquePathD}
            fill="none"
            stroke="rgba(148, 163, 184, 0.36)"
            strokeWidth="1.5"
            strokeDasharray="4 3"
          />
        )}
        {ghostPowerPathD && (
          <path
            d={ghostPowerPathD}
            fill="none"
            stroke="rgba(147, 197, 253, 0.3)"
            strokeWidth="1.3"
            strokeDasharray="2 3"
          />
        )}

        {/* Solid WOT Torque Curve */}
        {torquePathD && (
          <path
            d={torquePathD}
            fill="none"
            stroke={preset.accentColor}
            strokeWidth="2.8"
          />
        )}

        {/* Dashed WOT Power Curve */}
        {powerPathD && (
          <path
            d={powerPathD}
            fill="none"
            stroke="#38bdf8"
            strokeWidth="2.2"
            strokeDasharray="6 3"
          />
        )}

        {/* Peak Torque Marker */}
        <circle
          cx={peakTqX}
          cy={peakTqY}
          r="4.5"
          fill={preset.accentColor}
          stroke="#090d16"
          strokeWidth="1.5"
        />
        <text
          x={peakTqX}
          y={Math.max(padTop + 22, peakTqY - 8)}
          textAnchor="middle"
          fill="#fef08a"
          fontSize="9"
          fontWeight="700"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        >
          Peak τ ({peaks.torqueNm.toFixed(1)} Nm)
        </text>

        {/* Peak Power Marker */}
        {viewMode !== 'WHEEL_TORQUE' && (
          <>
            <circle
              cx={peakPsX}
              cy={peakPsY}
              r="4.5"
              fill="#38bdf8"
              stroke="#090d16"
              strokeWidth="1.5"
            />
            <text
              x={Math.min(padLeft + plotW - 10, peakPsX)}
              y={Math.max(padTop + 22, peakPsY - 8)}
              textAnchor="end"
              fill="#7dd3fc"
              fontSize="9"
              fontWeight="700"
              fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
            >
              Peak PS ({peaks.powerPs.toFixed(1)} PS)
            </text>
          </>
        )}

        {/* Axes */}
        <line
          x1={padLeft}
          y1={padTop}
          x2={padLeft}
          y2={padTop + plotH}
          stroke="#475569"
          strokeWidth="1.2"
        />
        <line
          x1={padLeft}
          y1={padTop + plotH}
          x2={padLeft + plotW}
          y2={padTop + plotH}
          stroke="#475569"
          strokeWidth="1.2"
        />
        {viewMode !== 'WHEEL_TORQUE' && (
          <line
            x1={padLeft + plotW}
            y1={padTop}
            x2={padLeft + plotW}
            y2={padTop + plotH}
            stroke="#334155"
            strokeWidth="1"
          />
        )}

        <text
          x={padLeft + plotW / 2}
          y={height - 5}
          textAnchor="middle"
          fill="#cbd5e1"
          fontSize="10"
          fontWeight="600"
        >
          Engine Speed (RPM)
        </text>
        <text
          x={13}
          y={padTop + plotH / 2}
          textAnchor="middle"
          transform={`rotate(-90 13 ${padTop + plotH / 2})`}
          fill={preset.accentColor}
          fontSize="10"
          fontWeight="700"
        >
          {viewMode === 'WHEEL_TORQUE'
            ? `Wheel Torque (Nm × ${wheelMultiplier.toFixed(2)})`
            : 'Torque (Nm)'}
        </text>
        {viewMode !== 'WHEEL_TORQUE' && (
          <text
            x={width - 12}
            y={padTop + plotH / 2}
            textAnchor="middle"
            transform={`rotate(90 ${width - 12} ${padTop + plotH / 2})`}
            fill="#38bdf8"
            fontSize="10"
            fontWeight="700"
          >
            Power (PS)
          </text>
        )}

        {/* 60fps Live Sweep Line & Dual Operating Dots */}
        <line
          ref={sweepLineRef}
          x1={toX(RPM_AXIS_MIN)}
          y1={padTop}
          x2={toX(RPM_AXIS_MIN)}
          y2={padTop + plotH}
          stroke="rgba(250, 204, 21, 0.55)"
          strokeWidth="1.4"
          strokeDasharray="3 2"
        />
        <circle
          ref={tqDotRef}
          cx={toX(RPM_AXIS_MIN)}
          cy={toTorqueY(0)}
          r="5"
          fill="#fde047"
          stroke="#090d16"
          strokeWidth="1.5"
        />
        {viewMode !== 'WHEEL_TORQUE' && (
          <circle
            ref={psDotRef}
            cx={toX(RPM_AXIS_MIN)}
            cy={toPowerY(0)}
            r="5"
            fill="#38bdf8"
            stroke="#090d16"
            strokeWidth="1.5"
          />
        )}
      </svg>

      <div className="dyno-footer">
        {hoverData ? (
          <span>
            Scrub @{hoverData.rpm.toLocaleString()} RPM: WOT{' '}
            <strong>{hoverData.wotTorqueNm.toFixed(1)} Nm</strong> /{' '}
            <strong>{hoverData.wotPowerPs.toFixed(1)} PS</strong> · Live{' '}
            <strong>{hoverData.liveTorqueNm.toFixed(1)} Nm</strong> /{' '}
            <strong>{hoverData.livePowerPs.toFixed(1)} PS</strong>
            {viewMode === 'WHEEL_TORQUE' && (
              <>
                {' '}
                · Wheel <strong>{Math.round(hoverData.wheelTorqueNm)} Nm</strong>
              </>
            )}
          </span>
        ) : (
          <span>
            Hover chart to scrub RPM · Sweet-spot band:{' '}
            <strong>
              {peaks.torqueRpm.toLocaleString()}–{peaks.powerRpm.toLocaleString()} RPM
            </strong>{' '}
            · Active ratio: <strong>{wheelMultiplier.toFixed(2)}:1</strong> (
            {gearIndex === 0 ? 'Ref G1' : `G${gearIndex}`})
          </span>
        )}
      </div>
    </div>
  );
};
