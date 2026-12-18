import React, { useEffect, useRef } from 'react';
import type { EnginePreset } from '../data/engines';
import type { MechanicalStressReport } from '../physics/stress';
import type { EngineRunState, SprocketMod } from '../physics/drivetrain';

export interface ExhaustFlameState {
  intensity: number;
  isBlueFlame: boolean;
  timestampMs: number;
}

export interface EngineCadCanvasProps {
  preset: EnginePreset;
  crankAngleRef: React.MutableRefObject<number>;
  rpm: number;
  throttle: number;
  runState?: EngineRunState;
  gearIndex?: number;
  speedKph?: number;
  stress?: MechanicalStressReport;
  sprocketMod?: SprocketMod;
  shiftCutActive?: boolean;
  slipperClutchActive?: boolean;
  gttActive?: boolean;
  starterInterlockBlocked?: boolean;
  stallJoltActive?: boolean;
  isOverrunDecel?: boolean;
  engineBrakingTorqueNm?: number;
  exhaustFlameRef?: React.MutableRefObject<ExhaustFlameState>;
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
  runState = 'RUNNING',
  gearIndex = 1,
  speedKph = 0,
  stress,
  sprocketMod = { frontDelta: 0, rearDelta: 0 },
  shiftCutActive = false,
  slipperClutchActive = false,
  gttActive = false,
  starterInterlockBlocked = false,
  stallJoltActive = false,
  isOverrunDecel = false,
  engineBrakingTorqueNm = 0,
  exhaustFlameRef,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef({
    preset,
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
  });

  useEffect(() => {
    propsRef.current = {
      preset,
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
    };
  }, [
    preset,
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
      const cssH = 296;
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
        runState: curRunState,
        gearIndex: curGear,
        speedKph: curSpeed,
        stress: curStress,
        sprocketMod: curMod,
        shiftCutActive: curCut,
        slipperClutchActive: curSlipper,
        gttActive: curGtt,
        starterInterlockBlocked: curBlocked,
        stallJoltActive: curStallJolt,
        isOverrunDecel: curOverrun,
        engineBrakingTorqueNm: curBrakeTq,
      } = propsRef.current;

      const tSec = (now - startTs) / 1000;
      const luggingRatio = Math.max(0, Math.min(1, (curStress?.luggingIndexPct ?? 0) / 100));
      const pistonSpeedMps = curStress?.pistonSpeedMps ?? 0;
      const peakPistonGs = curStress?.peakPistonGs ?? 0;

      const isEngineLive = curRunState === 'RUNNING' || curRunState === 'CRANKING';
      const isStalledOrOff = curRunState === 'STALLED' || curRunState === 'OFF';
      const isLuggingSevere = curRunState === 'RUNNING' && luggingRatio > 0.35;
      const isHighStress =
        curRunState === 'RUNNING' &&
        (pistonSpeedMps > 17 || curRpm >= p.redlineRpm * 0.85);
      const isRevLimiter = curRunState === 'RUNNING' && curRpm >= p.redlineRpm * 0.99;

      const flame = exhaustFlameRef?.current;
      const flameAgeMs = flame ? now - flame.timestampMs : 9999;
      const flameActive = flame && flameAgeMs >= 0 && flameAgeMs < 135;
      const flameFade = flameActive ? Math.max(0, 1 - flameAgeMs / 135) * flame.intensity : 0;

      let blockShakeX = 0;
      let blockShakeY = 0;
      let blockRotRad = 0;

      if (curStallJolt) {
        blockShakeX = Math.sin(tSec * 55) * 5.5;
        blockShakeY = 3.2;
        blockRotRad = -0.025;
      } else if (isLuggingSevere) {
        const amp = Math.min(3.5, 1.8 + (luggingRatio - 0.35) * 3.2);
        blockShakeX = Math.sin(tSec * Math.PI * 2 * 14) * amp;
        blockShakeY = Math.cos(tSec * Math.PI * 2 * 14 * 1.4) * amp * 0.45;
        blockRotRad = Math.sin(tSec * Math.PI * 2 * 14) * 0.012;
      } else if (isHighStress) {
        blockShakeX = Math.sin(tSec * 120) * 1.0;
        blockShakeY = Math.cos(tSec * 135) * 0.9;
      }

      ctx.fillStyle = '#0b0f17';
      ctx.fillRect(0, 0, cssW, cssH);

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

      const splitX = Math.min(cssW * 0.58, cssW - 235);

      // --- LEFT: CUTAWAY ENGINE ---
      const cylCount = Math.min(4, Math.max(1, p.cylinderCount));
      const engineCenterX = Math.max(96, splitX * 0.52);
      const crankY = 216;
      const crankRadiusPx = Math.max(16, Math.min(28, (p.strokeMm / 90) * 24));
      const rodLengthPx = crankRadiusPx * 3.1;
      const boreWidthPx =
        cylCount === 1
          ? Math.max(38, Math.min(62, (p.boreMm / 80) * 48))
          : Math.max(22, Math.min(34, (p.boreMm / 80) * 28));
      const cylSpacingPx = boreWidthPx + 8;

      ctx.save();
      ctx.translate(engineCenterX + blockShakeX, crankY + blockShakeY);
      ctx.rotate(blockRotRad);
      ctx.translate(-engineCenterX, -crankY);

      const thermalHeat =
        curRunState === 'RUNNING'
          ? Math.max(
              0,
              Math.min(
                1,
                ((pistonSpeedMps - 14) / 8) * 0.55 + ((peakPistonGs - 1800) / 2800) * 0.45,
              ),
            )
          : 0;

      ctx.strokeStyle = isLuggingSevere ? '#ef4444' : '#475569';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(engineCenterX - 66, crankY + 18);
      ctx.lineTo(engineCenterX - 44, crankY + 4);
      ctx.moveTo(engineCenterX + 66, crankY + 18);
      ctx.lineTo(engineCenterX + 44, crankY + 4);
      ctx.stroke();

      const totalBankW = cylCount * cylSpacingPx + 14;
      const bankLeft = engineCenterX - totalBankW / 2;
      const topDeckY = crankY - crankRadiusPx - rodLengthPx - 58;
      const deckHeight = crankY - crankRadiusPx - topDeckY;

      ctx.fillStyle = isStalledOrOff ? '#0f131c' : '#121826';
      ctx.strokeStyle = isLuggingSevere
        ? '#f97316'
        : isHighStress
          ? '#ef4444'
          : curOverrun
            ? '#38bdf8'
            : '#334155';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(bankLeft, topDeckY, totalBankW, deckHeight + 34, 8);
      ctx.fill();
      ctx.stroke();

      // Exhaust port stub on right side of cylinder head
      const portX = bankLeft + totalBankW;
      const portY = topDeckY + 24;
      ctx.fillStyle = '#1e293b';
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1.3;
      ctx.fillRect(portX, portY - 6, 16, 12);
      ctx.strokeRect(portX, portY - 6, 16, 12);

      // Synchronized overrun decel exhaust flame pop jet (blue/orange)
      if (flameFade > 0.05) {
        const jetLen = 16 + flameFade * 26;
        const outerColor = flame?.isBlueFlame
          ? `rgba(56, 189, 248, ${0.85 * flameFade})`
          : `rgba(249, 115, 22, ${0.88 * flameFade})`;
        const innerColor = flame?.isBlueFlame
          ? `rgba(224, 242, 254, ${0.95 * flameFade})`
          : `rgba(254, 240, 138, ${0.95 * flameFade})`;

        ctx.fillStyle = outerColor;
        ctx.beginPath();
        ctx.moveTo(portX + 16, portY - 5);
        ctx.lineTo(portX + 16 + jetLen, portY);
        ctx.lineTo(portX + 16, portY + 5);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = innerColor;
        ctx.beginPath();
        ctx.moveTo(portX + 16, portY - 2.5);
        ctx.lineTo(portX + 16 + jetLen * 0.62, portY);
        ctx.lineTo(portX + 16, portY + 2.5);
        ctx.closePath();
        ctx.fill();
      }

      const baseCrankDeg = crankAngleRef.current;
      for (let c = 0; c < cylCount; c++) {
        const cx = bankLeft + 7 + cylSpacingPx * (c + 0.5);
        const pinOffsetDeg = p.crankPinDegrees[c] ?? c * (360 / cylCount);
        const thetaRad = (((baseCrankDeg + pinOffsetDeg) % 360) * Math.PI) / 180;
        const cycleDeg = (baseCrankDeg + (p.firingAnglesDeg[c] ?? pinOffsetDeg)) % 720;

        const boreTop = topDeckY + 14;
        const boreBottom = crankY - crankRadiusPx + 6;
        ctx.fillStyle = isStalledOrOff ? '#0b0e14' : '#090d14';
        ctx.fillRect(cx - boreWidthPx / 2, boreTop, boreWidthPx, boreBottom - boreTop);

        // Intake vacuum blue tint during closed-throttle engine braking overrun
        if (curOverrun && curRunState === 'RUNNING') {
          const vacGrad = ctx.createLinearGradient(cx, boreTop, cx, boreBottom);
          vacGrad.addColorStop(0, 'rgba(56, 189, 248, 0.30)');
          vacGrad.addColorStop(0.7, 'rgba(14, 165, 233, 0.12)');
          vacGrad.addColorStop(1, 'rgba(14, 165, 233, 0.02)');
          ctx.fillStyle = vacGrad;
          ctx.fillRect(cx - boreWidthPx / 2, boreTop, boreWidthPx, boreBottom - boreTop);
        }

        if (thermalHeat > 0.04) {
          const grad = ctx.createLinearGradient(cx, boreTop, cx, boreBottom);
          grad.addColorStop(0, `rgba(239, 68, 68, ${0.18 + thermalHeat * 0.48})`);
          grad.addColorStop(0.65, `rgba(245, 158, 11, ${0.12 + thermalHeat * 0.34})`);
          grad.addColorStop(1, 'rgba(245, 158, 11, 0.04)');
          ctx.fillStyle = grad;
          ctx.fillRect(cx - boreWidthPx / 2, boreTop, boreWidthPx, boreBottom - boreTop);
        }

        ctx.strokeStyle =
          thermalHeat > 0.55
            ? 'rgba(239, 68, 68, 0.7)'
            : curOverrun
              ? 'rgba(56, 189, 248, 0.55)'
              : thermalHeat > 0.2
                ? 'rgba(245, 158, 11, 0.55)'
                : 'rgba(148, 163, 184, 0.16)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(cx - boreWidthPx / 2, boreTop, boreWidthPx, boreBottom - boreTop);

        const preTdcWindow = cycleDeg >= 305 && cycleDeg <= 355;
        const sparkCutAtLimiter =
          isRevLimiter && Math.sin(tSec * 70 + c * 1.7) > 0.25;

        if (isLuggingSevere && preTdcWindow && Math.sin(tSec * 49 + c * 2.3) > -0.15) {
          ctx.fillStyle = 'rgba(239, 68, 68, 0.68)';
          ctx.fillRect(
            cx - boreWidthPx / 2 + 2,
            boreTop + 2,
            boreWidthPx - 4,
            Math.max(12, boreBottom - boreTop - 22),
          );
          ctx.strokeStyle = '#fde047';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(cx - 5, boreTop + 4);
          ctx.lineTo(cx + 3, boreTop + 10);
          ctx.lineTo(cx - 2, boreTop + 15);
          ctx.lineTo(cx + 6, boreTop + 21);
          ctx.stroke();
        } else if (
          curRunState === 'RUNNING' &&
          !curOverrun &&
          !sparkCutAtLimiter &&
          !curCut &&
          cycleDeg >= 0 &&
          cycleDeg <= 48 &&
          curRpm > 80
        ) {
          ctx.fillStyle = `rgba(245, 158, 11, ${0.22 + curThrottle * 0.35})`;
          ctx.fillRect(
            cx - boreWidthPx / 2 + 2,
            boreTop + 2,
            boreWidthPx - 4,
            Math.max(10, boreBottom - boreTop - 22),
          );
        } else if (sparkCutAtLimiter) {
          ctx.fillStyle = 'rgba(30, 41, 59, 0.65)';
          ctx.fillRect(
            cx - boreWidthPx / 2 + 2,
            boreTop + 2,
            boreWidthPx - 4,
            Math.max(10, boreBottom - boreTop - 22),
          );
          ctx.fillStyle = 'rgba(249, 115, 22, 0.85)';
          ctx.beginPath();
          ctx.moveTo(cx + boreWidthPx / 2, boreTop + 12);
          ctx.lineTo(cx + boreWidthPx / 2 + 14, boreTop + 8);
          ctx.lineTo(cx + boreWidthPx / 2 + 9, boreTop + 14);
          ctx.lineTo(cx + boreWidthPx / 2 + 16, boreTop + 18);
          ctx.lineTo(cx + boreWidthPx / 2, boreTop + 20);
          ctx.closePath();
          ctx.fill();
        }

        const pinX = cx + Math.sin(thetaRad) * crankRadiusPx;
        const pinY = crankY - Math.cos(thetaRad) * crankRadiusPx;
        const dx = pinX - cx;
        const clampedDx = Math.max(-rodLengthPx * 0.85, Math.min(rodLengthPx * 0.85, dx));
        const wristY = pinY - Math.sqrt(Math.max(1, rodLengthPx * rodLengthPx - clampedDx * clampedDx));

        const nearTdc = Math.cos(thetaRad) > 0.75 && curRpm > 2200;
        if (nearTdc || peakPistonGs > 2600) {
          ctx.strokeStyle = peakPistonGs > 3100 ? '#ef4444' : '#fb923c';
          ctx.lineWidth = 1.6;
          const arrowX = cx + boreWidthPx / 2 + 7;
          ctx.beginPath();
          ctx.moveTo(arrowX, wristY + 12);
          ctx.lineTo(arrowX, wristY - 7);
          ctx.moveTo(arrowX - 3.5, wristY - 2);
          ctx.lineTo(arrowX, wristY - 7);
          ctx.lineTo(arrowX + 3.5, wristY - 2);
          ctx.stroke();
        }

        ctx.strokeStyle = peakPistonGs > 3100 ? '#ef4444' : '#94a3b8';
        ctx.lineWidth = Math.max(3, boreWidthPx * 0.14);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(pinX, pinY);
        ctx.lineTo(cx, wristY);
        ctx.stroke();

        const pistonH = Math.max(12, boreWidthPx * 0.34);
        ctx.fillStyle = isStalledOrOff ? '#64748b' : thermalHeat > 0.6 ? '#f97316' : '#cbd5e1';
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

        ctx.strokeStyle = isStalledOrOff ? '#475569' : p.accentColor;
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

      ctx.beginPath();
      ctx.arc(engineCenterX, crankY, 7, 0, Math.PI * 2);
      ctx.fillStyle = '#1e293b';
      ctx.fill();
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Status / warning banner inside left cutaway
      if (curBlocked) {
        ctx.fillStyle = 'rgba(245, 158, 11, 0.22)';
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(10, 10, splitX - 20, 24, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#fde68a';
        ctx.font = '700 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(
          cssW < 340
            ? 'CLUTCH [SPACE] OR [N] TO START'
            : 'PULL CLUTCH [SPACE] OR SHIFT TO [N] TO START',
          16,
          25,
        );
      } else if (curRunState === 'STALLED') {
        ctx.fillStyle = 'rgba(239, 68, 68, 0.24)';
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(10, 10, splitX - 20, 24, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#fecaca';
        ctx.font = '700 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(
          cssW < 340
            ? 'STALLED — [SPACE] + [E]'
            : 'STALLED — HOLD [SPACE] CLUTCH + HOLD [E] STARTER',
          16,
          25,
        );
      } else if (isLuggingSevere) {
        ctx.fillStyle = 'rgba(239, 68, 68, 0.22)';
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(10, 10, splitX - 20, 24, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#fecaca';
        ctx.font = '700 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.fillText('LUGGING — DOWNSHIFT [A] OR INCREASE THROTTLE [W]', 16, 25);
      } else if (curOverrun && curBrakeTq > 1) {
        ctx.fillStyle = 'rgba(14, 165, 233, 0.2)';
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(10, 10, splitX - 20, 24, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#bae6fd';
        ctx.font = '700 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(
          `OVERRUN VACUUM · ENGINE BRAKING -${curBrakeTq.toFixed(1)} Nm`,
          16,
          25,
        );
      }

      const oilLit =
        curRunState === 'STALLED' ||
        curRunState === 'OFF' ||
        (curRunState === 'RUNNING' && curRpm < 650);
      const checkLit = curRunState === 'STALLED' || isLuggingSevere || isRevLimiter;

      ctx.fillStyle = oilLit ? 'rgba(239, 68, 68, 0.3)' : 'rgba(30, 41, 59, 0.5)';
      ctx.strokeStyle = oilLit ? '#ef4444' : '#334155';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(12, cssH - 32, 54, 20, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = oilLit ? '#fecaca' : '#64748b';
      ctx.font = '700 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('OIL', 39, cssH - 19);

      ctx.fillStyle = checkLit ? 'rgba(245, 158, 11, 0.28)' : 'rgba(30, 41, 59, 0.5)';
      ctx.strokeStyle = checkLit ? '#f59e0b' : '#334155';
      ctx.beginPath();
      ctx.roundRect(74, cssH - 32, 92, 20, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = checkLit ? '#fde68a' : '#64748b';
      ctx.fillText(curRunState === 'STALLED' ? 'CHECK / STALL' : 'CHECK ENGINE', 120, cssH - 19);

      ctx.restore();

      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(splitX, 12);
      ctx.lineTo(splitX, cssH - 12);
      ctx.stroke();

      // --- RIGHT: LIVE SPROCKET & CHAIN WHIP VISUALIZER ---
      const frontDelta = Math.max(-2, Math.min(2, Math.round(curMod.frontDelta)));
      const rearDelta = Math.max(-5, Math.min(5, Math.round(curMod.rearDelta)));
      const frontTeeth = Math.max(8, p.transmission.frontSprocketTeeth + frontDelta);
      const rearTeeth = Math.max(12, p.transmission.rearSprocketTeeth + rearDelta);
      const finalRatio = rearTeeth / frontTeeth;

      const gearIndexClamped = Math.max(0, Math.min(p.transmission.gears.length, curGear));
      const activeGearRatio =
        gearIndexClamped <= 0 ? 0 : p.transmission.gears[gearIndexClamped - 1] ?? 1;
      const overallRatio =
        activeGearRatio > 0 ? p.transmission.primaryRatio * activeGearRatio * finalRatio : 0;

      const crankRad = (baseCrankDeg * Math.PI) / 180;
      const frontSprocketRad =
        overallRatio > 0 && isEngineLive
          ? crankRad / Math.max(0.4, p.transmission.primaryRatio * activeGearRatio)
          : ((curSpeed * 1000) /
              3600 /
              Math.max(0.25, p.chassis.tireCircumferenceM / (2 * Math.PI))) *
            finalRatio;
      const rearSprocketRad =
        overallRatio > 0 && isEngineLive
          ? crankRad / Math.max(0.5, overallRatio)
          : frontSprocketRad / Math.max(0.4, finalRatio);

      const frontRadiusPx = Math.max(13, Math.min(24, frontTeeth * 1.25));
      const rearRadiusPx = Math.max(26, Math.min(54, rearTeeth * 1.15));

      const rightCenterX = splitX + (cssW - splitX) * 0.5;
      const frontX = rightCenterX - 42;
      const frontY = 128;
      const rearX = rightCenterX + 46;
      const rearY = 168;

      const chainWhipPx = isLuggingSevere ? Math.sin(tSec * 42) * (3.5 + luggingRatio * 5.5) : 0;

      ctx.save();
      ctx.strokeStyle = isLuggingSevere ? '#f59e0b' : '#64748b';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.lineDashOffset = -((frontSprocketRad * frontRadiusPx) % 9);

      const midChainX = (frontX + rearX) * 0.5;
      const midChainY = (frontY - frontRadiusPx + (rearY - rearRadiusPx)) * 0.5 - chainWhipPx;
      ctx.beginPath();
      ctx.moveTo(frontX, frontY - frontRadiusPx);
      ctx.quadraticCurveTo(midChainX, midChainY, rearX, rearY - rearRadiusPx);
      ctx.stroke();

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
        chainWhipPx * 0.45,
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
        chainWhipPx * 0.25,
      );

      ctx.fillStyle = '#e2e8f0';
      ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(
        `FINAL ${finalRatio.toFixed(2)}:1 · OVERALL ${overallRatio > 0 ? `${overallRatio.toFixed(2)}:1` : 'N'}`,
        rightCenterX,
        28,
      );

      if (curRunState === 'CRANKING') {
        ctx.fillStyle = '#fde047';
        ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText('STARTER MOTOR CRANKING...', rightCenterX, 45);
      } else if (isLuggingSevere) {
        ctx.fillStyle = '#fbbf24';
        ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(`CHAIN WHIP ±${Math.abs(chainWhipPx).toFixed(1)}px`, rightCenterX, 45);
      }

      if (curSlipper || curGtt || curCut) {
        const tag = curSlipper
          ? 'SLIPPER CLUTCH ACTIVE'
          : curGtt
            ? 'GTT CRAWL ASSIST'
            : '75ms SHIFT CUT';
        ctx.fillStyle = curSlipper ? '#fca5a5' : curGtt ? '#6ee7b7' : '#7dd3fc';
        ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(tag, rightCenterX, cssH - 12);
      }

      ctx.restore();
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [crankAngleRef, exhaustFlameRef]);

  return (
    <canvas
      ref={canvasRef}
      className="engine-cad-canvas"
    />
  );
};
