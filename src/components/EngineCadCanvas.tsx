import React, { useEffect, useRef } from 'react';
import type { EnginePreset } from '../data/engines';
import type { MechanicalStressReport } from '../physics/stress';
import type { SprocketMod } from '../physics/drivetrain';

export interface EngineCadCanvasProps {
  preset: EnginePreset;
  crankAngleRef: React.MutableRefObject<number>;
  rpm: number;
  throttle: number;
  gearIndex?: number;
  speedKph?: number;
  stress?: MechanicalStressReport;
  sprocketMod?: SprocketMod;
  shiftCutActive?: boolean;
  slipperClutchActive?: boolean;
  gttActive?: boolean;
}

function drawGearWheel(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  teeth: number,
  angleRad: number,
  strokeColor: string,
  fillColor: string,
  label: string,
  whipJitterPx: number,
): void {
  const safeTeeth = Math.max(8, Math.min(54, Math.round(teeth)));
  const toothDepth = Math.max(3.5, Math.min(7.5, (radius * 0.24) / Math.max(1, safeTeeth / 16)));
  const outerR = radius + toothDepth * 0.5;
  const rootR = Math.max(5, radius - toothDepth * 0.5);

  ctx.save();
  ctx.translate(cx + whipJitterPx * 0.35, cy - whipJitterPx * 0.25);
  ctx.rotate(angleRad);

  ctx.beginPath();
  const step = (Math.PI * 2) / safeTeeth;
  for (let i = 0; i < safeTeeth; i++) {
    const a0 = i * step;
    const a1 = a0 + step * 0.22;
    const a2 = a0 + step * 0.52;
    const a3 = a0 + step * 0.74;
    const x0 = Math.cos(a0) * rootR;
    const y0 = Math.sin(a0) * rootR;
    const x1 = Math.cos(a1) * outerR;
    const y1 = Math.sin(a1) * outerR;
    const x2 = Math.cos(a2) * outerR;
    const y2 = Math.sin(a2) * outerR;
    const x3 = Math.cos(a3) * rootR;
    const y3 = Math.sin(a3) * rootR;
    if (i === 0) {
      ctx.moveTo(x0, y0);
    } else {
      ctx.lineTo(x0, y0);
    }
    ctx.lineTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.lineTo(x3, y3);
  }
  ctx.closePath();
  ctx.fillStyle = fillColor;
  ctx.fill();
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = strokeColor;
  ctx.stroke();

  // Inner cutout ring & spoke marker so rotation & ratio are unmistakable
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(3.5, rootR * 0.52), 0, Math.PI * 2);
  ctx.fillStyle = '#0c1018';
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(outerR * 0.85, 0);
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  ctx.restore();

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(label, cx, cy + radius + toothDepth + 13);
}

export const EngineCadCanvas: React.FC<EngineCadCanvasProps> = ({
  preset,
  crankAngleRef,
  rpm,
  throttle,
  gearIndex = 1,
  speedKph = 0,
  stress,
  sprocketMod = { frontDelta: 0, rearDelta: 0 },
  shiftCutActive = false,
  slipperClutchActive = false,
  gttActive = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef({
    preset,
    rpm,
    throttle,
    gearIndex,
    speedKph,
    stress,
    sprocketMod,
    shiftCutActive,
    slipperClutchActive,
    gttActive,
  });

  useEffect(() => {
    propsRef.current = {
      preset,
      rpm,
      throttle,
      gearIndex,
      speedKph,
      stress,
      sprocketMod,
      shiftCutActive,
      slipperClutchActive,
      gttActive,
    };
  }, [
    preset,
    rpm,
    throttle,
    gearIndex,
    speedKph,
    stress,
    sprocketMod,
    shiftCutActive,
    slipperClutchActive,
    gttActive,
  ]);

  useEffect(() => {
    let rafId = 0;
    const startTs = performance.now();

    const render = (now: number) => {
      const canvas = canvasRef.current;
      if (!canvas) {
        rafId = requestAnimationFrame(render);
        return;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        rafId = requestAnimationFrame(render);
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cssW = canvas.clientWidth || 680;
      const cssH = 290;
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      const {
        preset: p,
        rpm: curRpm,
        throttle: curThrottle,
        gearIndex: curGear,
        speedKph: curSpeed,
        stress: curStress,
        sprocketMod: curMod,
        shiftCutActive: curCut,
        slipperClutchActive: curSlipper,
        gttActive: curGtt,
      } = propsRef.current;

      const tSec = (now - startTs) / 1000;
      const luggingRatio = Math.max(0, Math.min(1, (curStress?.luggingIndexPct ?? 0) / 100));
      const pistonSpeedMps = curStress?.pistonSpeedMps ?? 0;
      const peakPistonGs = curStress?.peakPistonGs ?? 0;

      // Low-frequency engine block shudder when luggingIndex > 0.35
      const isLuggingSevere = luggingRatio > 0.35;
      const lugFreqHz = 14 + luggingRatio * 10;
      const shudderAmpPx = isLuggingSevere ? (luggingRatio - 0.35) * 9.5 : 0;
      const blockShakeX = Math.sin(tSec * Math.PI * 2 * lugFreqHz) * shudderAmpPx;
      const blockShakeY = Math.cos(tSec * Math.PI * 2 * lugFreqHz * 1.37) * shudderAmpPx * 0.65;

      // Background
      ctx.fillStyle = '#0b0f17';
      ctx.fillRect(0, 0, cssW, cssH);

      // Subtle technical grid
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
      ctx.lineWidth = 1;
      for (let gx = 0; gx < cssW; gx += 28) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, cssH);
        ctx.stroke();
      }
      for (let gy = 0; gy < cssH; gy += 28) {
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(cssW, gy);
        ctx.stroke();
      }

      // Split layout: left cutaway engine (~58%), right live sprocket & chain ratio visualizer (~42%)
      const splitX = Math.min(cssW * 0.58, cssW - 235);

      // --- LEFT: CUTAWAY ENGINE WITH LUGGING SHUDDER & THERMAL GLOW ---
      ctx.save();
      ctx.translate(blockShakeX, blockShakeY);

      const cylCount = Math.min(4, Math.max(1, p.cylinderCount));
      const engineCenterX = Math.max(96, splitX * 0.52);
      const crankY = 215;
      const crankRadiusPx = Math.max(16, Math.min(28, (p.strokeMm / 90) * 24));
      const rodLengthPx = crankRadiusPx * 3.1;
      const boreWidthPx =
        cylCount === 1
          ? Math.max(38, Math.min(62, (p.boreMm / 80) * 48))
          : Math.max(22, Math.min(34, (p.boreMm / 80) * 28));
      const cylSpacingPx = boreWidthPx + 8;

      const thermalHeat = Math.max(
        0,
        Math.min(1, ((pistonSpeedMps - 14) / 8) * 0.55 + ((peakPistonGs - 1800) / 2800) * 0.45),
      );
      const wallGlowColor =
        thermalHeat > 0.65
          ? `rgba(239, 68, 68, ${0.18 + thermalHeat * 0.42})`
          : thermalHeat > 0.25
            ? `rgba(245, 158, 11, ${0.12 + thermalHeat * 0.35})`
            : 'rgba(148, 163, 184, 0.14)';

      // Engine mount brackets (show shudder travel when lugging)
      ctx.strokeStyle = isLuggingSevere ? '#ef4444' : '#475569';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(engineCenterX - 68, crankY + 18);
      ctx.lineTo(engineCenterX - 46, crankY + 4);
      ctx.moveTo(engineCenterX + 68, crankY + 18);
      ctx.lineTo(engineCenterX + 46, crankY + 4);
      ctx.stroke();

      const totalBankW = cylCount * cylSpacingPx + 14;
      const bankLeft = engineCenterX - totalBankW / 2;
      const topDeckY = crankY - crankRadiusPx - rodLengthPx - 58;
      const deckHeight = crankY - crankRadiusPx - topDeckY;

      // Crankcase & cylinder block shell
      ctx.fillStyle = '#121826';
      ctx.strokeStyle = isLuggingSevere ? '#f97316' : '#334155';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(bankLeft, topDeckY, totalBankW, deckHeight + 34, 8);
      ctx.fill();
      ctx.stroke();

      // Render each cylinder bore, piston, con-rod, and combustion flash
      const baseCrankDeg = crankAngleRef.current;
      for (let c = 0; c < cylCount; c++) {
        const cx =
          bankLeft +
          7 +
          cylSpacingPx * (c + 0.5);
        const pinOffsetDeg = p.crankPinDegrees[c] ?? c * (360 / cylCount);
        const thetaRad = (((baseCrankDeg + pinOffsetDeg) % 360) * Math.PI) / 180;
        const cycleDeg = (baseCrankDeg + (p.firingAnglesDeg[c] ?? pinOffsetDeg)) % 720;

        // Bore chamber
        const boreTop = topDeckY + 14;
        const boreBottom = crankY - crankRadiusPx + 6;
        ctx.fillStyle = '#090d14';
        ctx.fillRect(cx - boreWidthPx / 2, boreTop, boreWidthPx, boreBottom - boreTop);

        // Cylinder-wall thermal friction gradient
        if (thermalHeat > 0.05) {
          const grad = ctx.createLinearGradient(cx, boreTop, cx, boreBottom);
          grad.addColorStop(0, `rgba(239, 68, 68, ${0.15 + thermalHeat * 0.45})`);
          grad.addColorStop(0.65, `rgba(245, 158, 11, ${0.1 + thermalHeat * 0.3})`);
          grad.addColorStop(1, 'rgba(245, 158, 11, 0.04)');
          ctx.fillStyle = grad;
          ctx.fillRect(cx - boreWidthPx / 2, boreTop, boreWidthPx, boreBottom - boreTop);
        }

        ctx.strokeStyle = wallGlowColor;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(cx - boreWidthPx / 2, boreTop, boreWidthPx, boreBottom - boreTop);

        // Detonation / combustion flash (erratic early amber/crimson flash when lugging)
        const normalFiring = cycleDeg >= 0 && cycleDeg <= 48 && curRpm > 50 && !curCut;
        const erraticDetonation =
          isLuggingSevere &&
          curRpm > 50 &&
          ((cycleDeg >= 305 && cycleDeg <= 355 && Math.sin(tSec * 47 + c * 2.1) > 0.1) ||
            (cycleDeg >= 0 && cycleDeg <= 65));

        if (erraticDetonation || normalFiring) {
          const flashColor = erraticDetonation
            ? 'rgba(239, 68, 68, 0.58)'
            : `rgba(245, 158, 11, ${0.22 + curThrottle * 0.35})`;
          ctx.fillStyle = flashColor;
          ctx.fillRect(
            cx - boreWidthPx / 2 + 2,
            boreTop + 2,
            boreWidthPx - 4,
            Math.max(10, boreBottom - boreTop - 22),
          );
        }

        // Crankpin & slider-crank piston coordinates
        const pinX = cx + Math.sin(thetaRad) * crankRadiusPx;
        const pinY = crankY - Math.cos(thetaRad) * crankRadiusPx;
        const dx = pinX - cx;
        const clampedDx = Math.max(-rodLengthPx * 0.85, Math.min(rodLengthPx * 0.85, dx));
        const wristY = pinY - Math.sqrt(Math.max(1, rodLengthPx * rodLengthPx - clampedDx * clampedDx));

        // Near-TDC G-load tensile arrows on connecting rod
        const nearTdc = Math.cos(thetaRad) > 0.72 && curRpm > 2500;
        if (nearTdc || peakPistonGs > 2400) {
          const gIntensity = Math.min(1, peakPistonGs / 4000);
          ctx.strokeStyle = `rgba(251, 146, 60, ${0.45 + gIntensity * 0.55})`;
          ctx.lineWidth = 1.5;
          const arrowX = cx + boreWidthPx / 2 + 7;
          ctx.beginPath();
          ctx.moveTo(arrowX, wristY + 12);
          ctx.lineTo(arrowX, wristY - 6);
          ctx.moveTo(arrowX - 3.5, wristY - 2);
          ctx.lineTo(arrowX, wristY - 6);
          ctx.lineTo(arrowX + 3.5, wristY - 2);
          ctx.stroke();
        }

        // Connecting rod
        ctx.strokeStyle = peakPistonGs > 3200 ? '#fb923c' : '#94a3b8';
        ctx.lineWidth = Math.max(3, boreWidthPx * 0.14);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(pinX, pinY);
        ctx.lineTo(cx, wristY);
        ctx.stroke();

        // Piston crown
        const pistonH = Math.max(12, boreWidthPx * 0.34);
        ctx.fillStyle = thermalHeat > 0.6 ? '#f97316' : '#cbd5e1';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(
          cx - boreWidthPx / 2 + 2.5,
          wristY - pistonH * 0.45,
          boreWidthPx - 5,
          pistonH,
          3,
        );
        ctx.fill();
        ctx.stroke();

        // Crank web & pin
        ctx.strokeStyle = p.accentColor;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(cx, crankY);
        ctx.lineTo(pinX, pinY);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(pinX, pinY, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = '#f8fafc';
        ctx.fill();
      }

      // Crankshaft journal line
      ctx.beginPath();
      ctx.arc(engineCenterX, crankY, 7, 0, Math.PI * 2);
      ctx.fillStyle = '#1e293b';
      ctx.fill();
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Lugging / Knock HUD callout inside cutaway
      if (isLuggingSevere) {
        ctx.fillStyle = 'rgba(239, 68, 68, 0.2)';
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(12, 12, splitX - 24, 24, 6);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#fecaca';
        ctx.font = '700 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(
          `KNOCK / SHUDDER (${Math.round(luggingRatio * 100)}%) · G${curGear} @ ${curSpeed.toFixed(0)} km/h`,
          20,
          28,
        );
      } else if (thermalHeat > 0.35) {
        ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.5)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(12, 12, splitX - 24, 24, 6);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#fde68a';
        ctx.font = '700 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(
          `THERMAL / INERTIA · ${pistonSpeedMps.toFixed(1)} m/s · ${Math.round(peakPistonGs).toLocaleString()}G`,
          20,
          28,
        );
      }

      ctx.restore();

      // Divider between cutaway and final-drive sprocket visualizer
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(splitX, 12);
      ctx.lineTo(splitX, cssH - 12);
      ctx.stroke();

      // --- RIGHT: LIVE FRONT & REAR SPROCKET RATIO VISUALIZER ---
      const frontDelta = Math.max(-2, Math.min(2, Math.round(curMod.frontDelta)));
      const rearDelta = Math.max(-5, Math.min(5, Math.round(curMod.rearDelta)));
      const frontTeeth = Math.max(8, p.transmission.frontSprocketTeeth + frontDelta);
      const rearTeeth = Math.max(12, p.transmission.rearSprocketTeeth + rearDelta);
      const finalRatio = rearTeeth / frontTeeth;

      const gearIndexClamped = Math.max(0, Math.min(p.transmission.gears.length, curGear));
      const activeGearRatio =
        gearIndexClamped <= 0
          ? 0
          : p.transmission.gears[gearIndexClamped - 1] ?? 1;
      const overallRatio =
        activeGearRatio > 0 ? p.transmission.primaryRatio * activeGearRatio * finalRatio : 0;

      // Angular velocity coupling: crank angle -> countershaft -> front sprocket -> rear sprocket
      const crankRad = (baseCrankDeg * Math.PI) / 180;
      const frontSprocketRad =
        overallRatio > 0
          ? crankRad / Math.max(0.4, p.transmission.primaryRatio * activeGearRatio)
          : (curSpeed * 1000) / 3600 / Math.max(0.25, p.chassis.tireCircumferenceM / (2 * Math.PI)) * finalRatio;
      const rearSprocketRad =
        overallRatio > 0
          ? crankRad / Math.max(0.5, overallRatio)
          : frontSprocketRad / Math.max(0.4, finalRatio);

      // Radius scales visibly with tooth count so 35T vs 42T/43T is immediately obvious
      const frontRadiusPx = Math.max(13, Math.min(24, frontTeeth * 1.25));
      const rearRadiusPx = Math.max(26, Math.min(54, rearTeeth * 1.15));

      const rightCenterX = splitX + (cssW - splitX) * 0.5;
      const frontX = rightCenterX - 42;
      const frontY = 126;
      const rearX = rightCenterX + 46;
      const rearY = 166;

      // Chain whip oscillation indicator when lugging under load
      const chainWhipPx = isLuggingSevere ? Math.sin(tSec * 36) * (2.5 + luggingRatio * 5) : 0;

      // Chain runs between front and rear sprockets
      ctx.save();
      ctx.strokeStyle = isLuggingSevere ? '#f59e0b' : '#64748b';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.lineDashOffset = -((frontSprocketRad * frontRadiusPx) % 9);

      // Top chain span (with chain whip bow when lugging)
      const midChainX = (frontX + rearX) * 0.5;
      const midChainY = (frontY - frontRadiusPx + (rearY - rearRadiusPx)) * 0.5 - chainWhipPx;
      ctx.beginPath();
      ctx.moveTo(frontX, frontY - frontRadiusPx);
      ctx.quadraticCurveTo(midChainX, midChainY, rearX, rearY - rearRadiusPx);
      ctx.stroke();

      // Bottom chain span (with slack/whip)
      const botMidY = (frontY + frontRadiusPx + (rearY + rearRadiusPx)) * 0.5 + chainWhipPx;
      ctx.beginPath();
      ctx.moveTo(frontX, frontY + frontRadiusPx);
      ctx.quadraticCurveTo(midChainX, botMidY, rearX, rearY + rearRadiusPx);
      ctx.stroke();
      ctx.restore();

      drawGearWheel(
        ctx,
        frontX,
        frontY,
        frontRadiusPx,
        frontTeeth,
        frontSprocketRad,
        '#38bdf8',
        '#162438',
        `FRONT ${frontTeeth}T`,
        chainWhipPx * 0.4,
      );

      drawGearWheel(
        ctx,
        rearX,
        rearY,
        rearRadiusPx,
        rearTeeth,
        rearSprocketRad,
        p.accentColor,
        '#1f1916',
        `REAR ${rearTeeth}T`,
        chainWhipPx * 0.2,
      );

      ctx.fillStyle = '#e2e8f0';
      ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(
        `FINAL ${finalRatio.toFixed(2)}:1 · OVERALL ${overallRatio > 0 ? `${overallRatio.toFixed(2)}:1` : 'N'}`,
        rightCenterX,
        28,
      );

      if (isLuggingSevere) {
        ctx.fillStyle = '#fbbf24';
        ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(`CHAIN WHIP ±${Math.abs(chainWhipPx).toFixed(1)}px`, rightCenterX, 44);
      }

      if (curSlipper || curGtt || curCut) {
        const tag = curSlipper
          ? 'SLIPPER CLUTCH ACTIVE'
          : curGtt
            ? 'GTT CRAWL ASSIST'
            : '90ms SHIFT CUT';
        ctx.fillStyle = curSlipper ? '#fca5a5' : curGtt ? '#6ee7b7' : '#7dd3fc';
        ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(tag, rightCenterX, cssH - 12);
      }

      ctx.restore();
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [crankAngleRef]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: '100%', height: '290px', display: 'block', borderRadius: '8px' }}
    />
  );
};
