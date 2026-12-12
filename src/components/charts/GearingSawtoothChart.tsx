import React, { useMemo, useState } from 'react';
import { ENGINE_PRESETS, type EnginePreset } from '../../data/engines';
import { getEffectiveSprockets, type SprocketMod } from '../../physics/drivetrain';

export interface GearingSawtoothChartProps {
  preset: EnginePreset;
  sprocketMod: SprocketMod;
  gearIndex: number;
  rpm: number;
  speedKph: number;
}

const MAX_SPEED_KPH = 200;
const MAX_RPM = 12000;

function speedFromRpm(
  targetPreset: EnginePreset,
  gearRatio: number,
  targetRpm: number,
  mod: SprocketMod,
): number {
  const { finalDriveRatio } = getEffectiveSprockets(targetPreset, mod);
  const overall = targetPreset.transmission.primaryRatio * gearRatio * finalDriveRatio;
  if (overall <= 0) {
    return 0;
  }
  const wheelRps = targetRpm / 60 / overall;
  const speedMps = wheelRps * targetPreset.chassis.tireCircumferenceM;
  return speedMps * 3.6;
}

function rpmFromSpeed(
  targetPreset: EnginePreset,
  gearRatio: number,
  targetSpeedKph: number,
  mod: SprocketMod,
): number {
  const { finalDriveRatio } = getEffectiveSprockets(targetPreset, mod);
  const overall = targetPreset.transmission.primaryRatio * gearRatio * finalDriveRatio;
  if (overall <= 0) {
    return 0;
  }
  const speedMps = Math.max(0, targetSpeedKph) / 3.6;
  const wheelRps = speedMps / Math.max(0.5, targetPreset.chassis.tireCircumferenceM);
  return wheelRps * overall * 60;
}

interface GearLineSegment {
  gearNum: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  redlineSpeedKph: number;
}

function buildGearLines(
  targetPreset: EnginePreset,
  mod: SprocketMod,
  plotLeft: number,
  plotTop: number,
  plotW: number,
  plotH: number,
): GearLineSegment[] {
  const toX = (kph: number) =>
    plotLeft + (Math.max(0, Math.min(MAX_SPEED_KPH, kph)) / MAX_SPEED_KPH) * plotW;
  const toY = (valRpm: number) =>
    plotTop + plotH - (Math.max(0, Math.min(MAX_RPM, valRpm)) / MAX_RPM) * plotH;

  return targetPreset.transmission.gears.map((ratio, idx) => {
    const startRpm = targetPreset.idleRpm;
    const endRpm = targetPreset.redlineRpm;
    const s1 = speedFromRpm(targetPreset, ratio, startRpm, mod);
    const s2 = speedFromRpm(targetPreset, ratio, endRpm, mod);
    return {
      gearNum: idx + 1,
      x1: toX(s1),
      y1: toY(startRpm),
      x2: toX(s2),
      y2: toY(endRpm),
      redlineSpeedKph: s2,
    };
  });
}

function buildSawtoothPath(
  targetPreset: EnginePreset,
  mod: SprocketMod,
  toX: (kph: number) => number,
  toY: (valRpm: number) => number,
): string {
  const gears = targetPreset.transmission.gears;
  if (gears.length === 0) {
    return '';
  }

  const pts: string[] = [];
  gears.forEach((ratio, idx) => {
    const shiftOutSpeed = speedFromRpm(targetPreset, ratio, targetPreset.redlineRpm, mod);
    const xEnd = toX(shiftOutSpeed);
    const yEnd = toY(targetPreset.redlineRpm);

    if (idx === 0) {
      const xStart = toX(speedFromRpm(targetPreset, ratio, targetPreset.idleRpm, mod));
      const yStart = toY(targetPreset.idleRpm);
      pts.push(`M ${xStart.toFixed(1)} ${yStart.toFixed(1)}`);
    }

    pts.push(`L ${xEnd.toFixed(1)} ${yEnd.toFixed(1)}`);

    const nextRatio = gears[idx + 1];
    if (nextRatio) {
      const landedRpm = rpmFromSpeed(targetPreset, nextRatio, shiftOutSpeed, mod);
      pts.push(`L ${xEnd.toFixed(1)} ${toY(landedRpm).toFixed(1)}`);
    }
  });

  return pts.join(' ');
}

export const GearingSawtoothChart: React.FC<GearingSawtoothChartProps> = ({
  preset,
  sprocketMod,
  gearIndex,
  rpm,
  speedKph,
}) => {
  const [ghostId, setGhostId] = useState<string>('cb350-single');

  const ghostPreset: EnginePreset | null = useMemo(() => {
    if (ghostId === 'none') {
      return null;
    }
    return ENGINE_PRESETS.find((e) => e.id === ghostId) ?? null;
  }, [ghostId]);

  const width = 640;
  const height = 270;
  const padLeft = 48;
  const padRight = 18;
  const padTop = 16;
  const padBottom = 34;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const toX = (kph: number) =>
    padLeft + (Math.max(0, Math.min(MAX_SPEED_KPH, kph)) / MAX_SPEED_KPH) * plotW;
  const toY = (valRpm: number) =>
    padTop + plotH - (Math.max(0, Math.min(MAX_RPM, valRpm)) / MAX_RPM) * plotH;

  const activeGearLines = useMemo(
    () => buildGearLines(preset, sprocketMod, padLeft, padTop, plotW, plotH),
    [preset, sprocketMod, padLeft, padTop, plotW, plotH],
  );

  const sawtoothD = useMemo(
    () => buildSawtoothPath(preset, sprocketMod, toX, toY),
    [preset, sprocketMod],
  );

  const ghostGearLines = useMemo(() => {
    if (!ghostPreset) {
      return [];
    }
    return buildGearLines(
      ghostPreset,
      { frontDelta: 0, rearDelta: 0 },
      padLeft,
      padTop,
      plotW,
      plotH,
    );
  }, [ghostPreset, padLeft, padTop, plotW, plotH]);

  const ghostSawtoothD = useMemo(() => {
    if (!ghostPreset) {
      return '';
    }
    return buildSawtoothPath(ghostPreset, { frontDelta: 0, rearDelta: 0 }, toX, toY);
  }, [ghostPreset]);

  const activeGearRatio =
    gearIndex >= 1
      ? preset.transmission.gears[Math.min(preset.transmission.gears.length - 1, gearIndex - 1)]
      : null;

  const cruiseRpmAt100 = activeGearRatio
    ? rpmFromSpeed(preset, activeGearRatio, 100, sprocketMod)
    : null;
  const ghostCruiseRpmAt100 =
    ghostPreset && activeGearRatio
      ? rpmFromSpeed(
          ghostPreset,
          ghostPreset.transmission.gears[
            Math.min(ghostPreset.transmission.gears.length - 1, gearIndex - 1)
          ],
          100,
          { frontDelta: 0, rearDelta: 0 },
        )
      : null;

  const cx = toX(speedKph);
  const cy = toY(rpm);

  const speedTicks = [0, 40, 80, 120, 160, 200];
  const rpmTicks = [0, 3000, 6000, 9000, 12000];

  return (
    <div className="sawtooth-panel">
      <div className="panel-head">
        <div>
          <h3>Sawtooth Gearing &amp; Shift-Drop Chart</h3>
          <span className="panel-meta">
            Road Speed (0–200 km/h) vs. Engine RPM (0–12,000 RPM) · Live Sprocket Coupling
          </span>
        </div>
        <div className="ghost-select-wrap">
          <label htmlFor="ghost-overlay-select" className="panel-meta">
            Compare Ghost Overlay:
          </label>
          <select
            id="ghost-overlay-select"
            value={ghostId}
            onChange={(e) => setGhostId(e.target.value)}
            className="ghost-select"
          >
            <option value="none">None</option>
            {ENGINE_PRESETS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.shortName} (Stock)
              </option>
            ))}
          </select>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="sawtooth-svg"
        role="img"
        aria-label="Sawtooth gearing chart plotting speed versus RPM across gears"
      >
        {/* Grid lines */}
        {rpmTicks.map((tick) => {
          const y = toY(tick);
          return (
            <g key={`rpm-${tick}`}>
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
                y={y + 4}
                textAnchor="end"
                fill="#94a3b8"
                fontSize="10"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                {tick === 0 ? '0' : `${tick / 1000}k`}
              </text>
            </g>
          );
        })}

        {speedTicks.map((tick) => {
          const x = toX(tick);
          return (
            <g key={`kph-${tick}`}>
              <line
                x1={x}
                y1={padTop}
                x2={x}
                y2={padTop + plotH}
                stroke="rgba(148, 163, 184, 0.14)"
                strokeDasharray="3 3"
              />
              <text
                x={x}
                y={padTop + plotH + 15}
                textAnchor="middle"
                fill="#94a3b8"
                fontSize="10"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                {tick}
              </text>
            </g>
          );
        })}

        {/* Redline horizontal reference */}
        <line
          x1={padLeft}
          y1={toY(preset.redlineRpm)}
          x2={padLeft + plotW}
          y2={toY(preset.redlineRpm)}
          stroke="rgba(239, 68, 68, 0.45)"
          strokeDasharray="5 4"
        />

        {/* Ghost overlay gears & sawtooth */}
        {ghostPreset &&
          ghostGearLines.map((seg) => (
            <line
              key={`ghost-g-${seg.gearNum}`}
              x1={seg.x1}
              y1={seg.y1}
              x2={seg.x2}
              y2={seg.y2}
              stroke="rgba(148, 163, 184, 0.32)"
              strokeWidth="1.2"
              strokeDasharray="4 3"
            />
          ))}
        {ghostPreset && ghostSawtoothD && (
          <path
            d={ghostSawtoothD}
            fill="none"
            stroke="rgba(203, 213, 225, 0.45)"
            strokeWidth="1.5"
            strokeDasharray="5 4"
          />
        )}

        {/* Active preset gear rays */}
        {activeGearLines.map((seg) => {
          const isCurrentGear = gearIndex === seg.gearNum;
          return (
            <g key={`gear-${seg.gearNum}`}>
              <line
                x1={seg.x1}
                y1={seg.y1}
                x2={seg.x2}
                y2={seg.y2}
                stroke={isCurrentGear ? preset.accentColor : 'rgba(148, 163, 184, 0.45)'}
                strokeWidth={isCurrentGear ? 2.6 : 1.5}
              />
              <text
                x={Math.min(padLeft + plotW - 14, seg.x2 + 4)}
                y={seg.y2 - 4}
                fill={isCurrentGear ? '#f8fafc' : '#94a3b8'}
                fontSize="10"
                fontWeight="700"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                G{seg.gearNum}
              </text>
            </g>
          );
        })}

        {/* Shift-drop sawtooth trajectory */}
        {sawtoothD && (
          <path
            d={sawtoothD}
            fill="none"
            stroke="#38bdf8"
            strokeWidth="2"
            opacity="0.85"
          />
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

        <text
          x={padLeft + plotW / 2}
          y={height - 4}
          textAnchor="middle"
          fill="#cbd5e1"
          fontSize="10.5"
          fontWeight="600"
        >
          Road Speed (km/h)
        </text>
        <text
          x={13}
          y={padTop + plotH / 2}
          textAnchor="middle"
          transform={`rotate(-90 13 ${padTop + plotH / 2})`}
          fill="#cbd5e1"
          fontSize="10.5"
          fontWeight="600"
        >
          RPM
        </text>

        {/* Live Operating Point Crosshair */}
        <line
          x1={cx}
          y1={padTop}
          x2={cx}
          y2={padTop + plotH}
          stroke="rgba(250, 204, 21, 0.35)"
          strokeDasharray="2 2"
        />
        <line
          x1={padLeft}
          y1={cy}
          x2={padLeft + plotW}
          y2={cy}
          stroke="rgba(250, 204, 21, 0.35)"
          strokeDasharray="2 2"
        />
        <circle cx={cx} cy={cy} r="7" fill="rgba(250, 204, 21, 0.24)" />
        <circle cx={cx} cy={cy} r="4" fill="#facc15" stroke="#090d16" strokeWidth="1.4" />
      </svg>

      <div className="sawtooth-footer">
        <span className="tabular-nums">
          Point: <strong>{speedKph.toFixed(1)} km/h</strong> @ <strong>{Math.round(rpm)} RPM</strong> (
          {gearIndex === 0 ? 'Neutral' : `Gear ${gearIndex}`})
        </span>
        {cruiseRpmAt100 !== null && (
          <span className="tabular-nums">
            100 km/h in G{gearIndex}: <strong>{Math.round(cruiseRpmAt100)} RPM</strong>
            {ghostPreset && ghostCruiseRpmAt100 !== null && (
              <>
                {' '}
                vs {ghostPreset.shortName}: <strong>{Math.round(ghostCruiseRpmAt100)} RPM</strong> (
                {Math.round(cruiseRpmAt100 - ghostCruiseRpmAt100) >= 0 ? '+' : ''}
                {Math.round(cruiseRpmAt100 - ghostCruiseRpmAt100)} RPM)
              </>
            )}
          </span>
        )}
      </div>
    </div>
  );
};
