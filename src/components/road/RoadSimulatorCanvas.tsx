import React, { useEffect, useRef } from 'react';
import type { EnginePreset } from '../../data/engines';
import type { ExhaustProfile } from '../../data/exhausts';
import { getRouteProfile, getRouteSampleAtDistance } from '../../data/routes';
import type { RoadCameraMode, RoadRouteId } from '../../data/routes';
import type { ChassisState } from '../../physics/chassis';
import type { EngineRunState } from '../../physics/drivetrain';
import type { ExhaustFlameState } from '../EngineCadCanvas';

export interface RoadSimulatorCanvasProps {
  preset: EnginePreset;
  exhaust: ExhaustProfile;
  routeId: RoadRouteId;
  cameraMode: RoadCameraMode;
  chassisRef: React.MutableRefObject<ChassisState>;
  exhaustFlameRef: React.MutableRefObject<ExhaustFlameState>;
  speedKph: number;
  rpm: number;
  gearIndex: number;
  roadGradePct: number;
  runState: EngineRunState;
  luggingIndexPct: number;
  isOverrunDecel: boolean;
}

function drawWheel(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  angleRad: number,
  accent: string,
  spinning: boolean,
): void {
  ctx.save();
  ctx.translate(cx, cy);

  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fillStyle = '#0f172a';
  ctx.fill();
  ctx.lineWidth = 6.5;
  ctx.strokeStyle = spinning ? '#f97316' : '#334155';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, radius - 6, 0, Math.PI * 2);
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = '#94a3b8';
  ctx.stroke();

  ctx.rotate(angleRad);
  const spokeCount = 6;
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.6;
  for (let i = 0; i < spokeCount; i++) {
    const a = (i * Math.PI * 2) / spokeCount;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * (radius - 7), Math.sin(a) * (radius - 7));
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.42, 0, Math.PI * 2);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, 4, 0, Math.PI * 2);
  ctx.fillStyle = '#f8fafc';
  ctx.fill();

  ctx.restore();
}

function drawCoilSpring(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  coils: number,
  width: number,
  color: string,
): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;

  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  for (let i = 1; i <= coils; i++) {
    const t = i / (coils + 1);
    const side = i % 2 === 0 ? 1 : -1;
    const px = x1 + dx * t + nx * width * side;
    const py = y1 + dy * t + ny * width * side;
    ctx.lineTo(px, py);
  }
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function drawExhaustSilhouette(
  ctx: CanvasRenderingContext2D,
  exhaust: ExhaustProfile,
  headerX: number,
  headerY: number,
  flameFade: number,
  isBlueFlame: boolean,
): void {
  ctx.save();
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(headerX, headerY);
  ctx.quadraticCurveTo(headerX - 18, headerY + 18, headerX - 46, headerY + 12);
  ctx.stroke();

  const tailBaseX = headerX - 46;
  const tailBaseY = headerY + 12;

  let tipX = tailBaseX - 38;
  let tipY = tailBaseY - 8;

  if (exhaust.id === 'stock-oem') {
    tipX = tailBaseX - 54;
    tipY = tailBaseY - 4;
    ctx.fillStyle = '#334155';
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(tailBaseX, tailBaseY - 4);
    ctx.lineTo(tipX, tipY - 6);
    ctx.lineTo(tipX - 3, tipY + 6);
    ctx.lineTo(tailBaseX, tailBaseY + 4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (exhaust.id === 'red-rooster') {
    tipX = tailBaseX - 46;
    tipY = tailBaseY - 7;
    ctx.fillStyle = '#475569';
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(tailBaseX, tailBaseY - 3);
    ctx.lineTo(tipX, tipY - 7.5);
    ctx.lineTo(tipX - 2, tipY + 6.5);
    ctx.lineTo(tailBaseX, tailBaseY + 3.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (exhaust.id === 'akrapovic-ti') {
    tipX = tailBaseX - 40;
    tipY = tailBaseY - 12;
    ctx.fillStyle = '#1e293b';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.moveTo(tailBaseX, tailBaseY - 4);
    ctx.lineTo(tipX + 7, tipY - 6);
    ctx.lineTo(tipX, tipY - 4);
    ctx.lineTo(tipX - 1, tipY + 5);
    ctx.lineTo(tipX + 6, tipY + 6);
    ctx.lineTo(tailBaseX, tailBaseY + 4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (exhaust.id === 'yoshimura-carbon') {
    tipX = tailBaseX - 42;
    tipY = tailBaseY - 10;
    ctx.fillStyle = '#0f172a';
    ctx.strokeStyle = '#a855f7';
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.moveTo(tailBaseX, tailBaseY - 4.5);
    ctx.lineTo(tipX, tipY - 6);
    ctx.lineTo(tipX - 3, tipY + 5);
    ctx.lineTo(tailBaseX, tailBaseY + 4.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    tipX = tailBaseX - 22;
    tipY = tailBaseY - 12;
    ctx.fillStyle = '#27272a';
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(tailBaseX, tailBaseY - 3.5);
    ctx.lineTo(tipX, tipY - 6);
    ctx.lineTo(tipX - 2, tipY + 5.5);
    ctx.lineTo(tailBaseX, tailBaseY + 3.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  if (flameFade > 0.05) {
    const flameLen = 18 + flameFade * 34;
    const outerCol = isBlueFlame
      ? `rgba(56, 189, 248, ${0.88 * flameFade})`
      : `rgba(249, 115, 22, ${0.9 * flameFade})`;
    const innerCol = isBlueFlame
      ? `rgba(224, 242, 254, ${0.95 * flameFade})`
      : `rgba(254, 240, 138, ${0.95 * flameFade})`;

    ctx.fillStyle = outerCol;
    ctx.beginPath();
    ctx.moveTo(tipX - 2, tipY - 5);
    ctx.lineTo(tipX - 2 - flameLen, tipY + 2);
    ctx.lineTo(tipX - 2, tipY + 6);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = innerCol;
    ctx.beginPath();
    ctx.moveTo(tipX - 2, tipY - 2.5);
    ctx.lineTo(tipX - 2 - flameLen * 0.62, tipY + 1);
    ctx.lineTo(tipX - 2, tipY + 3);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
}

function drawPerspectiveRoad(
  ctx: CanvasRenderingContext2D,
  cssW: number,
  cssH: number,
  routeId: RoadRouteId,
  ch: ChassisState,
  curGradePct: number,
  horizonRollRad: number,
): { horizonY: number; roadBottomY: number } {
  const profile = getRouteProfile(routeId);
  const baseHorizonY = cssH * 0.43 + curGradePct * 2.2 - ch.pitchAngleDeg * 2.8;
  const horizonY = Math.max(cssH * 0.16, Math.min(cssH * 0.64, baseHorizonY));

  ctx.save();
  ctx.translate(cssW * 0.5, horizonY);
  ctx.rotate(horizonRollRad);
  ctx.translate(-cssW * 0.5, -horizonY);

  // Sky gradient
  const skyGrad = ctx.createLinearGradient(0, -cssH * 0.4, 0, horizonY + 40);
  skyGrad.addColorStop(0, profile.skyTopColor);
  skyGrad.addColorStop(1, profile.skyBottomColor);
  ctx.fillStyle = skyGrad;
  ctx.fillRect(-cssW * 0.5, -cssH * 0.5, cssW * 2, horizonY + cssH * 0.5 + 40);

  // Environment horizon details
  if (routeId === 'malabar-nh66') {
    // Dusk sun glow over Arabian Sea
    const sunX = cssW * 0.72 - ch.roadCurvature * 90;
    const sunGrad = ctx.createRadialGradient(sunX, horizonY - 8, 6, sunX, horizonY - 8, 95);
    sunGrad.addColorStop(0, 'rgba(251, 146, 60, 0.55)');
    sunGrad.addColorStop(1, 'rgba(251, 146, 60, 0)');
    ctx.fillStyle = sunGrad;
    ctx.fillRect(sunX - 110, horizonY - 110, 220, 120);
  } else if (routeId === 'western-ghats') {
    // Wayanad mountain silhouettes
    ctx.fillStyle = '#0e1d22';
    ctx.beginPath();
    ctx.moveTo(-cssW * 0.4, horizonY + 4);
    for (let x = -cssW * 0.4; x <= cssW * 1.4; x += 90) {
      const peak = 26 + Math.sin(x * 0.013 + ch.distanceM * 0.002) * 20;
      ctx.lineTo(x, horizonY - peak);
    }
    ctx.lineTo(cssW * 1.4, horizonY + 12);
    ctx.closePath();
    ctx.fill();
  }

  // Ground plane
  ctx.fillStyle = routeId === 'western-ghats' ? '#0b1619' : '#0b0f17';
  ctx.fillRect(-cssW * 0.5, horizonY, cssW * 2, cssH * 1.4);

  // Horizon hairline
  ctx.strokeStyle = profile.horizonAccentColor;
  ctx.globalAlpha = 0.35;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(-cssW * 0.5, horizonY);
  ctx.lineTo(cssW * 1.5, horizonY);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Pseudo-3D segmented curving road
  const segCount = 26;
  const roadSpanY = cssH - horizonY + 70;
  const laneShiftPx = -ch.laneOffsetM * 42;
  const curveScale = ch.roadCurvature * 240;
  const dashPhase = (ch.distanceM * 0.22) % 1;

  let prevY = horizonY;
  let prevCenterX = cssW * 0.5 + curveScale;
  let prevHalfW = 14;

  for (let i = 1; i <= segCount; i++) {
    const t = i / segCount;
    const persp = t * t;
    const y = horizonY + persp * roadSpanY;
    const curveAt = (1 - t) * (1 - t) * curveScale;
    const centerX = cssW * 0.5 + curveAt + laneShiftPx * persp;
    const halfW = 14 + persp * (cssW * 0.44);

    // Asphalt strip
    ctx.fillStyle = i % 2 === 0 ? '#111827' : '#0f1623';
    ctx.beginPath();
    ctx.moveTo(prevCenterX - prevHalfW, prevY);
    ctx.lineTo(prevCenterX + prevHalfW, prevY);
    ctx.lineTo(centerX + halfW, y);
    ctx.lineTo(centerX - halfW, y);
    ctx.closePath();
    ctx.fill();

    // Shoulder rumble curbs
    const stripePhase = Math.floor(i - dashPhase * 2) % 2 === 0;
    const curbW = Math.max(2, halfW * 0.065);
    ctx.fillStyle = stripePhase ? profile.horizonAccentColor : '#334155';
    ctx.beginPath();
    ctx.moveTo(prevCenterX - prevHalfW, prevY);
    ctx.lineTo(prevCenterX - prevHalfW - curbW, prevY);
    ctx.lineTo(centerX - halfW - curbW, y);
    ctx.lineTo(centerX - halfW, y);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(prevCenterX + prevHalfW, prevY);
    ctx.lineTo(prevCenterX + prevHalfW + curbW, prevY);
    ctx.lineTo(centerX + halfW + curbW, y);
    ctx.lineTo(centerX + halfW, y);
    ctx.closePath();
    ctx.fill();

    // Center dashed lane line
    if (stripePhase) {
      const dashW = Math.max(1.2, halfW * 0.018);
      ctx.fillStyle = 'rgba(226, 232, 240, 0.55)';
      ctx.beginPath();
      ctx.moveTo(prevCenterX - dashW, prevY);
      ctx.lineTo(prevCenterX + dashW, prevY);
      ctx.lineTo(centerX + dashW, y);
      ctx.lineTo(centerX - dashW, y);
      ctx.closePath();
      ctx.fill();
    }

    prevY = y;
    prevCenterX = centerX;
    prevHalfW = halfW;
  }

  ctx.restore();
  return { horizonY, roadBottomY: cssH };
}

export const RoadSimulatorCanvas: React.FC<RoadSimulatorCanvasProps> = ({
  preset,
  exhaust,
  routeId,
  cameraMode,
  chassisRef,
  exhaustFlameRef,
  speedKph,
  rpm,
  gearIndex,
  roadGradePct,
  runState,
  luggingIndexPct,
  isOverrunDecel,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef({
    preset,
    exhaust,
    routeId,
    cameraMode,
    speedKph,
    rpm,
    gearIndex,
    roadGradePct,
    runState,
    luggingIndexPct,
    isOverrunDecel,
  });

  useEffect(() => {
    propsRef.current = {
      preset,
      exhaust,
      routeId,
      cameraMode,
      speedKph,
      rpm,
      gearIndex,
      roadGradePct,
      runState,
      luggingIndexPct,
      isOverrunDecel,
    };
  }, [
    preset,
    exhaust,
    routeId,
    cameraMode,
    speedKph,
    rpm,
    gearIndex,
    roadGradePct,
    runState,
    luggingIndexPct,
    isOverrunDecel,
  ]);

  useEffect(() => {
    let rafId = 0;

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
      const cssW = canvas.clientWidth || 860;
      const cssH = canvas.clientHeight || 390;
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      const {
        preset: p,
        exhaust: ex,
        routeId: rId,
        cameraMode: cam,
        speedKph: curSpeedKph,
        rpm: curRpm,
        gearIndex: curGear,
        roadGradePct: curGradePct,
        runState: curRunState,
        luggingIndexPct: curLugPct,
        isOverrunDecel: curOverrun,
      } = propsRef.current;

      const ch = chassisRef.current;
      const flame = exhaustFlameRef.current;
      const flameAgeMs = now - flame.timestampMs;
      const flameFade =
        flameAgeMs >= 0 && flameAgeMs < 140
          ? Math.max(0, 1 - flameAgeMs / 140) * flame.intensity
          : 0;
      const absKph = Math.abs(curSpeedKph);

      if (cam === 'pov') {
        // ============================================================
        // CAMERA 1: FIRST-PERSON HANDLEBAR POV (DEFAULT)
        // ============================================================
        const horizonRollRad = (-ch.leanAngleDeg * Math.PI) / 180;
        drawPerspectiveRoad(ctx, cssW, cssH, rId, ch, curGradePct, horizonRollRad);

        // Speed-wind streaks radiating from vanishing point
        if (absKph > 25) {
          ctx.strokeStyle = `rgba(226, 232, 240, ${Math.min(0.32, (absKph - 25) / 220)})`;
          ctx.lineWidth = 1.2;
          for (let i = 0; i < 8; i++) {
            const ang = ((i / 8) * Math.PI * 2 + (now * 0.0004) % 1);
            const r1 = 80 + ((now * 0.35 + i * 57) % 140);
            const r2 = r1 + 22 + absKph * 0.28;
            ctx.beginPath();
            ctx.moveTo(cssW * 0.5 + Math.cos(ang) * r1, cssH * 0.42 + Math.sin(ang) * r1 * 0.5);
            ctx.lineTo(cssW * 0.5 + Math.cos(ang) * r2, cssH * 0.42 + Math.sin(ang) * r2 * 0.5);
            ctx.stroke();
          }
        }

        // First-Person Handlebar, Triple Clamp & Fork Caps
        const lugBuzz = curLugPct > 35 && curRunState === 'RUNNING' ? Math.sin(now * 0.09) * 2.4 : 0;
        const forkDipPx = ch.frontCompression * 24 - ch.pitchAngleDeg * 1.6;
        const cx = cssW * 0.5 + lugBuzz;
        const barY = cssH - 64 + forkDipPx;

        ctx.save();
        ctx.translate(cx, barY);
        ctx.rotate((ch.leanAngleDeg * 0.12 * Math.PI) / 180);

        // Windscreen / fairing contour
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(0, -18, 128, Math.PI * 1.12, Math.PI * 1.88);
        ctx.stroke();

        // Left & right handlebar tubes + grips
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 11;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-210, 22);
        ctx.lineTo(-68, 2);
        ctx.lineTo(68, 2);
        ctx.lineTo(210, 22);
        ctx.stroke();

        // Rubber grips
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 14;
        ctx.beginPath();
        ctx.moveTo(-210, 22);
        ctx.lineTo(-148, 14);
        ctx.moveTo(148, 14);
        ctx.lineTo(210, 22);
        ctx.stroke();

        // Fork cap adjusters on triple clamp
        ctx.fillStyle = '#1e293b';
        ctx.strokeStyle = p.accentColor;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(-68, 2, 11, 0, Math.PI * 2);
        ctx.arc(68, 2, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Cockpit TFT instrument cluster
        ctx.fillStyle = '#0b101a';
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.roundRect(-84, -70, 168, 66, 10);
        ctx.fill();
        ctx.stroke();

        // RPM bar inside TFT cluster
        const rpmFrac = Math.max(0, Math.min(1, curRpm / p.maxRpm));
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(-72, -60, 144, 7);
        ctx.fillStyle = curRpm >= p.redlineRpm * 0.92 ? '#ef4444' : p.accentColor;
        ctx.fillRect(-72, -60, 144 * rpmFrac, 7);

        // Speed & Gear inside TFT cluster
        ctx.fillStyle = '#f8fafc';
        ctx.font = '800 22px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`${Math.max(0, Math.round(curSpeedKph))}`, -72, -26);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '600 9px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText('KM/H', -72, -14);

        ctx.fillStyle = '#fde047';
        ctx.font = '800 22px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'right';
        ctx.fillText(curGear === 0 ? 'N' : `${curGear}`, 72, -26);

        // OIL & STALL warning lamps on TFT dash
        const oilOn = curRunState === 'STALLED' || curRunState === 'OFF';
        ctx.fillStyle = oilOn ? '#ef4444' : '#334155';
        ctx.font = '700 8.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(oilOn ? '● OIL / STALL' : `FORK ${Math.round(ch.forkCompressionMm)}mm`, 0, -14);

        ctx.restore();
      } else if (cam === 'chase') {
        // ============================================================
        // CAMERA 3: LOW CHASE / EXHAUST FLAME CAM
        // ============================================================
        const horizonRollRad = (-ch.leanAngleDeg * 0.22 * Math.PI) / 180;
        drawPerspectiveRoad(ctx, cssW, cssH, rId, ch, curGradePct, horizonRollRad);

        const cx = cssW * 0.5 + ch.laneOffsetM * 18;
        const baseY = cssH - 46;

        ctx.save();
        ctx.translate(cx, baseY);
        ctx.rotate((ch.leanAngleDeg * 0.78 * Math.PI) / 180);

        const squatY = ch.rearCompression * 10 - ch.pitchAngleDeg * 0.9;

        // Rear tire (wide low-angle chase perspective)
        ctx.fillStyle = '#0b0f17';
        ctx.strokeStyle = ch.rearWheelSpinning ? '#f97316' : '#475569';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.roundRect(-24, -68 + squatY * 0.4, 48, 68, 16);
        ctx.fill();
        ctx.stroke();

        // Tail cowl & twin LED brake/tail light
        ctx.fillStyle = '#1e293b';
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-26, -78 + squatY);
        ctx.lineTo(26, -78 + squatY);
        ctx.lineTo(18, -104 + squatY);
        ctx.lineTo(-18, -104 + squatY);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#ef4444';
        ctx.fillRect(-16, -96 + squatY, 32, 6);

        // Rider back & helmet leaning with bike
        ctx.fillStyle = '#111827';
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.roundRect(-28, -158 + squatY, 56, 56, 16);
        ctx.fill();
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(0, -174 + squatY, 17, 0, Math.PI * 2);
        ctx.fillStyle = '#0f172a';
        ctx.strokeStyle = '#f8fafc';
        ctx.fill();
        ctx.stroke();

        // Side-mounted exhaust canister exit on right side
        const pipeX = 34;
        const pipeY = -46 + squatY * 0.7;
        ctx.fillStyle = '#1f2937';
        ctx.strokeStyle = ex.accentColor;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.ellipse(pipeX, pipeY, ex.id === 'sc-project-crt' ? 11 : 9, 11, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#090d14';
        ctx.beginPath();
        ctx.arc(pipeX, pipeY, 5.5, 0, Math.PI * 2);
        ctx.fill();

        // Big synchronous overrun exhaust flame popping toward chase camera!
        if (flameFade > 0.05) {
          const rad = 18 + flameFade * 36;
          const grad = ctx.createRadialGradient(pipeX, pipeY, 3, pipeX, pipeY, rad);
          if (flame.isBlueFlame) {
            grad.addColorStop(0, `rgba(224, 242, 254, ${0.95 * flameFade})`);
            grad.addColorStop(0.45, `rgba(56, 189, 248, ${0.85 * flameFade})`);
            grad.addColorStop(1, 'rgba(56, 189, 248, 0)');
          } else {
            grad.addColorStop(0, `rgba(254, 240, 138, ${0.95 * flameFade})`);
            grad.addColorStop(0.45, `rgba(249, 115, 22, ${0.88 * flameFade})`);
            grad.addColorStop(1, 'rgba(249, 115, 22, 0)');
          }
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(pipeX, pipeY, rad, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.restore();
      } else {
        // ============================================================
        // CAMERA 2: SIDE-PROFILE SUSPENSION & CHASSIS CAM
        // ============================================================
        ctx.fillStyle = '#090d14';
        ctx.fillRect(0, 0, cssW, cssH);

        const pxPerMeter = 18;
        const scrollPx = (ch.distanceM * pxPerMeter) % 44;
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.055)';
        ctx.lineWidth = 1;
        for (let gx = -scrollPx; gx < cssW + 44; gx += 44) {
          ctx.beginPath();
          ctx.moveTo(gx, 0);
          ctx.lineTo(gx, cssH);
          ctx.stroke();
        }
        for (let gy = 0; gy < cssH; gy += 44) {
          ctx.beginPath();
          ctx.moveTo(0, gy);
          ctx.lineTo(cssW, gy);
          ctx.stroke();
        }

        if (absKph > 12) {
          const streamAlpha = Math.min(0.45, (absKph - 12) / 160);
          ctx.strokeStyle = `rgba(148, 163, 184, ${streamAlpha})`;
          ctx.lineWidth = 1.1;
          const streamOffset = (ch.distanceM * 42) % (cssW + 160);
          for (let i = 0; i < 9; i++) {
            const sy = 42 + ((i * 37) % (cssH - 130));
            const sx = cssW - ((streamOffset + i * 137) % (cssW + 160));
            const len = 24 + Math.min(95, absKph * 0.65);
            ctx.beginPath();
            ctx.moveTo(sx, sy);
            ctx.lineTo(sx + len, sy);
            ctx.stroke();
          }
        }

        const bikeAnchorX = Math.min(cssW * 0.36, 320);
        const roadBaseY = cssH - 78;
        const gradeRad = Math.atan(curGradePct / 100);

        ctx.save();
        ctx.translate(bikeAnchorX, roadBaseY);
        ctx.rotate(-gradeRad);

        ctx.fillStyle = '#0f1623';
        ctx.fillRect(-cssW, 0, cssW * 2.5, cssH);

        ctx.strokeStyle = curGradePct > 6 ? '#f59e0b' : '#475569';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(-cssW, 0);
        ctx.lineTo(cssW * 1.6, 0);
        ctx.stroke();

        const markerIntervalM = 25;
        const firstMarkerM = Math.floor((ch.distanceM - 25) / markerIntervalM) * markerIntervalM;
        for (let m = firstMarkerM; m <= ch.distanceM + 75; m += markerIntervalM) {
          if (m < 0) {
            continue;
          }
          const mx = (m - ch.distanceM) * pxPerMeter;
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(mx, 0);
          ctx.lineTo(mx, 10);
          ctx.stroke();

          ctx.fillStyle = '#94a3b8';
          ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.textAlign = 'center';
          const distLabel = m >= 1000 ? `${(m / 1000).toFixed(2)}km` : `${m}m`;
          ctx.fillText(distLabel, mx, 24);

          if (rId === 'western-ghats' && m % 50 === 0) {
            const gAtM = getRouteSampleAtDistance(rId, m).gradePct;
            ctx.fillStyle = gAtM >= 10 ? '#f97316' : '#64748b';
            ctx.fillText(`+${gAtM.toFixed(0)}%`, mx, 37);
          }
        }

        const wheelR = 26;
        const wheelbasePx = 116;
        const rearAxleX = 0;
        const rearAxleY = -wheelR;

        ctx.save();
        ctx.rotate((-ch.pitchAngleDeg * Math.PI) / 180);

        if (ch.rearWheelSpinning) {
          ctx.strokeStyle = 'rgba(249, 115, 22, 0.75)';
          ctx.lineWidth = 2;
          for (let s = 0; s < 4; s++) {
            const ox = -14 - s * 11 - ((now * 0.08) % 9);
            ctx.beginPath();
            ctx.moveTo(ox, -2);
            ctx.lineTo(ox - 7, -5 - s * 1.5);
            ctx.stroke();
          }
        }

        const rearSagPx = ch.rearCompression * 14;
        const frontSagPx = ch.frontCompression * 18;

        const frontAxleX = wheelbasePx;
        const frontAxleY = -wheelR;
        const swingarmPivotX = 44;
        const swingarmPivotY = -34 + rearSagPx * 0.55;
        const headTubeX = wheelbasePx - 16;
        const headTubeY = -88 + frontSagPx * 0.75;
        const seatRearX = 12;
        const seatRearY = -72 + rearSagPx * 0.75;

        drawWheel(ctx, rearAxleX, rearAxleY, wheelR, ch.wheelAngleRad, p.accentColor, ch.rearWheelSpinning);
        drawWheel(ctx, frontAxleX, frontAxleY, wheelR, ch.wheelAngleRad, p.accentColor, false);

        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(rearAxleX, rearAxleY);
        ctx.lineTo(swingarmPivotX, swingarmPivotY);
        ctx.stroke();

        drawCoilSpring(
          ctx,
          24,
          rearAxleY - 4,
          36,
          seatRearY + 12,
          6,
          4.5,
          ch.rearCompression > 0.75 ? '#f59e0b' : '#38bdf8',
        );

        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        ctx.moveTo(headTubeX, headTubeY);
        ctx.lineTo(frontAxleX, frontAxleY);
        ctx.stroke();

        const midForkX = headTubeX + (frontAxleX - headTubeX) * 0.52;
        const midForkY = headTubeY + (frontAxleY - headTubeY) * 0.52;
        ctx.strokeStyle = ch.frontCompression > 0.72 ? '#ef4444' : '#f59e0b';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(midForkX, midForkY);
        ctx.lineTo(frontAxleX, frontAxleY);
        ctx.stroke();

        const lugShake = curLugPct > 35 && curRunState === 'RUNNING' ? Math.sin(now * 0.09) * 1.8 : 0;
        ctx.fillStyle = curLugPct > 35 ? 'rgba(239, 68, 68, 0.25)' : '#172030';
        ctx.strokeStyle = curLugPct > 35 ? '#ef4444' : curOverrun ? '#38bdf8' : '#64748b';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.roundRect(swingarmPivotX + 4 + lugShake, swingarmPivotY - 30, 34, 30, 5);
        ctx.fill();
        ctx.stroke();

        drawExhaustSilhouette(
          ctx,
          ex,
          swingarmPivotX + 34,
          swingarmPivotY - 8,
          flameFade,
          flame.isBlueFlame,
        );

        ctx.strokeStyle = p.accentColor;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(swingarmPivotX, swingarmPivotY);
        ctx.lineTo(headTubeX, headTubeY + 10);
        ctx.lineTo(headTubeX - 18, headTubeY + 4);
        ctx.lineTo(seatRearX, seatRearY);
        ctx.lineTo(swingarmPivotX, swingarmPivotY);
        ctx.stroke();

        ctx.fillStyle = '#1e293b';
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(headTubeX - 10, headTubeY + 2);
        ctx.quadraticCurveTo(headTubeX - 32, headTubeY - 12, swingarmPivotX + 8, seatRearY + 2);
        ctx.lineTo(swingarmPivotX + 22, swingarmPivotY - 22);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#fde047';
        ctx.beginPath();
        ctx.arc(headTubeX + 9, headTubeY + 4, 4, 0, Math.PI * 2);
        ctx.fill();

        const riderLeanX = Math.min(10, absKph * 0.08);
        const hipX = seatRearX + 18;
        const hipY = seatRearY - 6;
        const shoulderX = hipX + 18 + riderLeanX;
        const shoulderY = hipY - 34 + riderLeanX * 0.4;
        const helmetX = shoulderX + 8;
        const helmetY = shoulderY - 13;

        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(hipX, hipY);
        ctx.lineTo(shoulderX, shoulderY);
        ctx.lineTo(headTubeX - 6, headTubeY - 4);
        ctx.moveTo(hipX, hipY);
        ctx.lineTo(swingarmPivotX + 12, swingarmPivotY - 8);
        ctx.lineTo(swingarmPivotX + 4, swingarmPivotY + 4);
        ctx.stroke();

        ctx.fillStyle = '#0f172a';
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(helmetX, helmetY, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.restore();
        ctx.restore();
      }

      // --- TOP-LEFT TELEMETRY HUD (Shared across all 3 cameras) ---
      const routeProfile = getRouteProfile(rId);
      ctx.fillStyle = 'rgba(11, 15, 23, 0.84)';
      ctx.strokeStyle = '#263044';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(12, 12, 258, 96, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 18px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'left';
      const speedText =
        curSpeedKph < -0.5
          ? `REV ${Math.abs(curSpeedKph).toFixed(1)} km/h`
          : `${Math.max(0, curSpeedKph).toFixed(1)} km/h`;
      ctx.fillText(speedText, 22, 35);

      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(
        `G${curGear === 0 ? 'N' : curGear} · ${Math.round(curRpm)} RPM · GRADE ${curGradePct.toFixed(1)}%`,
        22,
        53,
      );
      ctx.fillText(
        `LEAN ${ch.leanAngleDeg >= 0 ? '+' : ''}${ch.leanAngleDeg.toFixed(0)}° · PITCH ${ch.pitchAngleDeg >= 0 ? '+' : ''}${ch.pitchAngleDeg.toFixed(1)}°`,
        22,
        70,
      );
      ctx.fillStyle = '#7dd3fc';
      ctx.fillText(`${ch.roadSectionLabel} · ${ex.shortName.toUpperCase()}`, 22, 87);

      if (routeProfile.hasDragTimer) {
        ctx.fillStyle = 'rgba(11, 15, 23, 0.84)';
        ctx.strokeStyle = '#263044';
        ctx.beginPath();
        ctx.roundRect(12, 114, 258, 56, 8);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#fde047';
        ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText('DRAG SPRINT TIMER', 22, 130);

        ctx.fillStyle = '#e2e8f0';
        ctx.font = '600 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        const t60 = ch.time0To60Sec !== null ? `${ch.time0To60Sec.toFixed(2)}s` : '—';
        const t100 = ch.time0To100Sec !== null ? `${ch.time0To100Sec.toFixed(2)}s` : '—';
        ctx.fillText(`0–60: ${t60}   0–100: ${t100}   TOP: ${ch.topSpeedKph.toFixed(0)}`, 22, 148);
      }

      const warnings: { text: string; color: string }[] = [];
      if (ch.loopOutWarning) {
        warnings.push({ text: 'LOOP-OUT (>55°) — EASE [W] / TAP BRAKE [S]', color: '#ef4444' });
      } else if (ch.frontWheelOffGround) {
        warnings.push({ text: `WHEELIE +${ch.pitchAngleDeg.toFixed(0)}°`, color: '#f59e0b' });
      }
      if (ch.offRoadWarning) {
        warnings.push({ text: 'CENTRIFUGAL DRIFT — LEAN INTO TURN [←/→]', color: '#f97316' });
      }
      if (ch.rearWheelSpinning) {
        warnings.push({ text: 'REAR WHEELSPIN', color: '#f97316' });
      }
      if (ch.rearWheelHop) {
        warnings.push({
          text: p.transmission.hasSlipperClutch ? 'SLIPPER DAMPED CHIRP' : 'REAR WHEEL HOP',
          color: '#38bdf8',
        });
      }
      if (curSpeedKph < -0.5) {
        warnings.push({ text: 'ROLLING BACK — HOLD BRAKE [S]', color: '#ef4444' });
      }

      warnings.forEach((w, idx) => {
        const wy = cssH - 20 - idx * 24;
        ctx.fillStyle = 'rgba(11, 15, 23, 0.88)';
        ctx.strokeStyle = w.color;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(12, wy - 15, 310, 20, 5);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = w.color;
        ctx.font = '700 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(w.text, 20, wy - 2);
      });

      ctx.restore();
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [chassisRef, exhaustFlameRef]);

  return <canvas ref={canvasRef} className="road-sim-canvas" />;
};
