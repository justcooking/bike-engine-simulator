import React, { useEffect, useRef } from 'react';
import type { EnginePreset } from '../../data/engines';
import type { ExhaustProfile } from '../../data/exhausts';
import { getRouteProfile, getRouteSampleAtDistance } from '../../data/routes';
import type { RoadCameraMode, RoadRouteId } from '../../data/routes';
import type { ChassisState } from '../../physics/chassis';
import type { EngineRunState } from '../../physics/drivetrain';
import type { ExhaustFlameState } from '../EngineCadCanvas';

export interface RoadViewportLiveRefs {
  rpmRef: React.MutableRefObject<number>;
  throttleRef: React.MutableRefObject<number>;
  clutchEngagementRef: React.MutableRefObject<number>;
  speedMpsRef: React.MutableRefObject<number>;
  runStateRef: React.MutableRefObject<EngineRunState>;
  chassisRef: React.MutableRefObject<ChassisState>;
  exhaustFlameRef: React.MutableRefObject<ExhaustFlameState>;
  brakeHeldRef: React.MutableRefObject<boolean>;
  lockedThrottleRef: React.MutableRefObject<number>;
  pistonSpeedMpsRef: React.MutableRefObject<number>;
  luggingIndexPctRef: React.MutableRefObject<number>;
  isOverrunDecelRef: React.MutableRefObject<boolean>;
  slipperActiveRef: React.MutableRefObject<boolean>;
  gttActiveRef: React.MutableRefObject<boolean>;
}

export interface RoadViewportCanvasProps {
  preset: EnginePreset;
  exhaust: ExhaustProfile;
  routeId: RoadRouteId;
  cameraMode: RoadCameraMode;
  gearIndex: number;
  manualInclinePct: number;
  liveRefs: RoadViewportLiveRefs;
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
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI * 2) / 6;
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
  const nx = -dy / len;
  const ny = dx / len;

  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  for (let i = 1; i <= coils; i++) {
    const t = i / (coils + 1);
    const side = i % 2 === 0 ? 1 : -1;
    ctx.lineTo(x1 + dx * t + nx * width * side, y1 + dy * t + ny * width * side);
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
    const flameLen = 18 + flameFade * 36;
    ctx.fillStyle = isBlueFlame
      ? `rgba(56, 189, 248, ${0.88 * flameFade})`
      : `rgba(249, 115, 22, ${0.9 * flameFade})`;
    ctx.beginPath();
    ctx.moveTo(tipX - 2, tipY - 5);
    ctx.lineTo(tipX - 2 - flameLen, tipY + 2);
    ctx.lineTo(tipX - 2, tipY + 6);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = isBlueFlame
      ? `rgba(224, 242, 254, ${0.95 * flameFade})`
      : `rgba(254, 240, 138, ${0.95 * flameFade})`;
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
  manualInclinePct: number,
  ch: ChassisState,
  curGradePct: number,
  horizonRollRad: number,
): void {
  const profile = getRouteProfile(routeId);
  const aheadSample = getRouteSampleAtDistance(routeId, ch.distanceM + 70, manualInclinePct);
  const crestDelta = (aheadSample.gradePct - curGradePct) * 2.8;

  // Horizon shifts vertically with road grade, fork dive, and wheelie pitch
  const baseHorizonY =
    cssH * 0.42 +
    curGradePct * 2.0 -
    crestDelta +
    ch.frontCompression * 14 -
    ch.pitchAngleDeg * 3.4;
  const horizonY = Math.max(cssH * 0.12, Math.min(cssH * 0.68, baseHorizonY));

  ctx.save();
  ctx.translate(cssW * 0.5, horizonY);
  ctx.rotate(horizonRollRad);
  ctx.translate(-cssW * 0.5, -horizonY);

  const skyGrad = ctx.createLinearGradient(0, -cssH * 0.5, 0, horizonY + 40);
  skyGrad.addColorStop(0, profile.skyTopColor);
  skyGrad.addColorStop(1, profile.skyBottomColor);
  ctx.fillStyle = skyGrad;
  ctx.fillRect(-cssW * 0.6, -cssH * 0.6, cssW * 2.2, horizonY + cssH * 0.6 + 40);

  // Horizon parallax silhouettes
  if (routeId === 'malabar-nh66') {
    const sunX = cssW * 0.72 - ch.roadCurvature * 95;
    const sunGrad = ctx.createRadialGradient(sunX, horizonY - 8, 6, sunX, horizonY - 8, 95);
    sunGrad.addColorStop(0, 'rgba(251, 146, 60, 0.55)');
    sunGrad.addColorStop(1, 'rgba(251, 146, 60, 0)');
    ctx.fillStyle = sunGrad;
    ctx.fillRect(sunX - 110, horizonY - 110, 220, 120);
  } else if (routeId === 'western-ghats') {
    ctx.fillStyle = '#0e1d22';
    ctx.beginPath();
    ctx.moveTo(-cssW * 0.5, horizonY + 4);
    for (let x = -cssW * 0.5; x <= cssW * 1.5; x += 80) {
      const peak = 28 + Math.sin(x * 0.014 + ch.distanceM * 0.0025) * 22;
      ctx.lineTo(x, horizonY - peak);
    }
    ctx.lineTo(cssW * 1.5, horizonY + 14);
    ctx.closePath();
    ctx.fill();
  }

  // Ground plane
  ctx.fillStyle = routeId === 'western-ghats' ? '#0b1619' : '#0b0f17';
  ctx.fillRect(-cssW * 0.6, horizonY, cssW * 2.2, cssH * 1.6);

  ctx.strokeStyle = profile.horizonAccentColor;
  ctx.globalAlpha = 0.38;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(-cssW * 0.5, horizonY);
  ctx.lineTo(cssW * 1.5, horizonY);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // Segmented 3D perspective road with horizontal curvature + vertical hill crests/dips
  const segCount = 28;
  const roadSpanY = cssH - horizonY + 90;
  const laneShiftPx = -ch.laneOffsetM * 44;
  const curveScale = ch.roadCurvature * 265;
  const dashPhase = (ch.distanceM * 0.22) % 1;

  let prevY = horizonY;
  let prevCenterX = cssW * 0.5 + curveScale;
  let prevHalfW = 14;

  for (let i = 1; i <= segCount; i++) {
    const t = i / segCount;
    const persp = t * t;
    const lookAheadDist = (1 - t) * 140;
    const segSample = getRouteSampleAtDistance(routeId, ch.distanceM + lookAheadDist, manualInclinePct);
    const hillUndulationPx = (segSample.gradePct - curGradePct) * (1 - t) * 2.4;

    const y = horizonY + persp * roadSpanY - hillUndulationPx;
    const curveAt = (1 - t) * (1 - t) * (curveScale * 0.7 + segSample.curvature * 90);
    const centerX = cssW * 0.5 + curveAt + laneShiftPx * persp;
    const halfW = 14 + persp * (cssW * 0.46);

    ctx.fillStyle = i % 2 === 0 ? '#111827' : '#0f1623';
    ctx.beginPath();
    ctx.moveTo(prevCenterX - prevHalfW, prevY);
    ctx.lineTo(prevCenterX + prevHalfW, prevY);
    ctx.lineTo(centerX + halfW, y);
    ctx.lineTo(centerX - halfW, y);
    ctx.closePath();
    ctx.fill();

    // Rumble strips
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

    // Centerline dashes
    if (stripePhase) {
      const dashW = Math.max(1.2, halfW * 0.018);
      ctx.fillStyle = 'rgba(226, 232, 240, 0.58)';
      ctx.beginPath();
      ctx.moveTo(prevCenterX - dashW, prevY);
      ctx.lineTo(prevCenterX + dashW, prevY);
      ctx.lineTo(centerX + dashW, y);
      ctx.lineTo(centerX - dashW, y);
      ctx.closePath();
      ctx.fill();
    }

    // 100m roadside distance boards
    const worldM = ch.distanceM + lookAheadDist;
    if (i > 4 && i < segCount - 2 && Math.abs((worldM % 100) - 5) < 3.5) {
      const markerX = centerX + halfW + curbW + 14 * persp + 6;
      const postH = 10 + 18 * persp;
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(markerX, y);
      ctx.lineTo(markerX, y - postH);
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1;
      const bw = 28 + 16 * persp;
      ctx.fillRect(markerX - bw * 0.5, y - postH - 12, bw, 12);
      ctx.strokeRect(markerX - bw * 0.5, y - postH - 12, bw, 12);

      ctx.fillStyle = '#e2e8f0';
      ctx.font = `700 ${Math.round(7 + 3 * persp)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.textAlign = 'center';
      ctx.fillText(`${Math.round(worldM / 100) * 100}m`, markerX, y - postH - 3);
    }

    prevY = y;
    prevCenterX = centerX;
    prevHalfW = halfW;
  }

  ctx.restore();
}

export const RoadViewportCanvas: React.FC<RoadViewportCanvasProps> = ({
  preset,
  exhaust,
  routeId,
  cameraMode,
  gearIndex,
  manualInclinePct,
  liveRefs,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const configRef = useRef({
    preset,
    exhaust,
    routeId,
    cameraMode,
    gearIndex,
    manualInclinePct,
  });

  useEffect(() => {
    configRef.current = {
      preset,
      exhaust,
      routeId,
      cameraMode,
      gearIndex,
      manualInclinePct,
    };
  }, [preset, exhaust, routeId, cameraMode, gearIndex, manualInclinePct]);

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
      const cssW = canvas.clientWidth || 920;
      const cssH = canvas.clientHeight || 430;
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
        gearIndex: curGear,
        manualInclinePct: manIncline,
      } = configRef.current;

      const curRpm = liveRefs.rpmRef.current;
      const curThrottle = liveRefs.throttleRef.current;
      const curClutchEng = liveRefs.clutchEngagementRef.current;
      const curSpeedMps = liveRefs.speedMpsRef.current;
      const curSpeedKph = curSpeedMps * 3.6;
      const curRunState = liveRefs.runStateRef.current;
      const ch = liveRefs.chassisRef.current;
      const flame = liveRefs.exhaustFlameRef.current;
      const brakeHeld = liveRefs.brakeHeldRef.current;
      const lockedThrottle = liveRefs.lockedThrottleRef.current;
      const pistonSpeedMps = liveRefs.pistonSpeedMpsRef.current;
      const luggingPct = liveRefs.luggingIndexPctRef.current;
      const isOverrun = liveRefs.isOverrunDecelRef.current;
      const slipperActive = liveRefs.slipperActiveRef.current;
      const gttActive = liveRefs.gttActiveRef.current;

      const routeSample = getRouteSampleAtDistance(rId, ch.distanceM, manIncline);
      const curGradePct = routeSample.gradePct;

      const flameAgeMs = now - flame.timestampMs;
      const flameFade =
        flameAgeMs >= 0 && flameAgeMs < 140
          ? Math.max(0, 1 - flameAgeMs / 140) * flame.intensity
          : 0;
      const absKph = Math.abs(curSpeedKph);

      if (cam === 'pov') {
        // ============================================================
        // CAMERA 1 (DEFAULT): FIRST-PERSON HANDLEBAR COCKPIT POV
        // ============================================================
        const horizonRollRad = (-ch.leanAngleDeg * Math.PI) / 180;
        drawPerspectiveRoad(ctx, cssW, cssH, rId, manIncline, ch, curGradePct, horizonRollRad);

        // Speed-wind streaks
        if (absKph > 25) {
          ctx.strokeStyle = `rgba(226, 232, 240, ${Math.min(0.32, (absKph - 25) / 220)})`;
          ctx.lineWidth = 1.2;
          for (let i = 0; i < 8; i++) {
            const ang = (i / 8) * Math.PI * 2 + ((now * 0.0004) % 1);
            const r1 = 80 + ((now * 0.35 + i * 57) % 140);
            const r2 = r1 + 22 + absKph * 0.28;
            ctx.beginPath();
            ctx.moveTo(cssW * 0.5 + Math.cos(ang) * r1, cssH * 0.42 + Math.sin(ang) * r1 * 0.5);
            ctx.lineTo(cssW * 0.5 + Math.cos(ang) * r2, cssH * 0.42 + Math.sin(ang) * r2 * 0.5);
            ctx.stroke();
          }
        }

        // Engine stress vibration on handlebars:
        // 14 Hz ±4px lugging judder vs tight high-RPM micro-buzz
        const tSec = now / 1000;
        const isLugging = curRunState === 'RUNNING' && luggingPct > 35;
        const isHighBuzz = curRunState === 'RUNNING' && pistonSpeedMps > 18;
        let vibX = 0;
        let vibY = 0;
        if (isLugging) {
          const amp = Math.min(4.2, 2.2 + ((luggingPct - 35) / 65) * 2.0);
          vibX = Math.sin(tSec * Math.PI * 2 * 14) * amp;
          vibY = Math.cos(tSec * Math.PI * 2 * 14 * 1.3) * amp * 0.55;
        } else if (isHighBuzz) {
          vibX = Math.sin(tSec * 140) * 1.15;
          vibY = Math.cos(tSec * 165) * 1.0;
        }

        // Wheelie lifts handlebars skyward; fork dive drops them slightly
        const barLiftPx = ch.pitchAngleDeg * 2.8 - ch.frontCompression * 18;
        const cx = cssW * 0.5 + vibX;
        const barY = cssH - 68 - barLiftPx + vibY;

        ctx.save();
        ctx.translate(cx, barY);
        ctx.rotate((ch.leanAngleDeg * 0.16 * Math.PI) / 180);

        // Bar-end mirrors (left & right)
        const drawMirror = (side: -1 | 1) => {
          const mx = side * 238;
          const my = -8;
          ctx.strokeStyle = '#64748b';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(side * 226, 22);
          ctx.lineTo(mx, my + 8);
          ctx.stroke();

          ctx.fillStyle = '#0f172a';
          ctx.strokeStyle = '#94a3b8';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.ellipse(mx, my, 24, 14, side * -0.15, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          // Subtle horizon reflection inside mirror
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(mx - 17, my + 1);
          ctx.lineTo(mx + 17, my + 1);
          ctx.stroke();
        };
        drawMirror(-1);
        drawMirror(1);

        // Dark-anodized naked-bike handlebar tube
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 12;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-228, 22);
        ctx.lineTo(-92, 2);
        ctx.lineTo(92, 2);
        ctx.lineTo(228, 22);
        ctx.stroke();

        // Top triple-clamp bridge & risers
        ctx.fillStyle = '#1e293b';
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.roundRect(-84, -8, 168, 22, 6);
        ctx.fill();
        ctx.stroke();

        // Fork caps
        ctx.fillStyle = '#0f172a';
        ctx.strokeStyle = p.accentColor;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(-68, 3, 10, 0, Math.PI * 2);
        ctx.arc(68, 3, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Right-side translucent brake fluid reservoir cup
        ctx.fillStyle = 'rgba(245, 158, 11, 0.25)';
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.roundRect(102, -24, 22, 18, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#334155';
        ctx.fillRect(101, -27, 24, 4);

        // LEFT CLUTCH LEVER (pulls inward smoothly with Space / clutchEngagement)
        const clutchPullFrac = Math.max(0, Math.min(1, 1 - curClutchEng));
        const clutchSwing = clutchPullFrac * 18;
        ctx.strokeStyle = clutchPullFrac > 0.15 ? '#38bdf8' : '#cbd5e1';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(-132, -3);
        ctx.quadraticCurveTo(-175, -18 + clutchSwing, -214, -6 + clutchSwing * 1.15);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(-215, -6 + clutchSwing * 1.15, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = clutchPullFrac > 0.15 ? '#38bdf8' : '#cbd5e1';
        ctx.fill();

        // RIGHT FRONT BRAKE LEVER (squeezes inward with S)
        const brakeSwing = brakeHeld ? 16 : 0;
        ctx.strokeStyle = brakeHeld ? '#ef4444' : '#cbd5e1';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(132, -3);
        ctx.quadraticCurveTo(175, -18 + brakeSwing, 214, -6 + brakeSwing * 1.15);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(215, -6 + brakeSwing * 1.15, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = brakeHeld ? '#ef4444' : '#cbd5e1';
        ctx.fill();

        // Left grip
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 16;
        ctx.beginPath();
        ctx.moveTo(-224, 22);
        ctx.lineTo(-152, 12);
        ctx.stroke();

        // RIGHT TWIST-GRIP THROTTLE (rotates 0°–68° with W + glowing Cruise Lock clamp ring)
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 16;
        ctx.beginPath();
        ctx.moveTo(152, 12);
        ctx.lineTo(224, 22);
        ctx.stroke();

        // Animated knurling stripe showing 0°–68° twist rotation
        const twistOffsetY = (curThrottle * 68) / 68 * 10 - 5;
        ctx.strokeStyle = curThrottle > 0.05 ? '#10b981' : '#475569';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(156, 12 + twistOffsetY * 0.6);
        ctx.lineTo(220, 22 + twistOffsetY * 0.6);
        ctx.stroke();

        // Mechanical Cruise Lock glowing clamp ring when [L] is latched
        if (lockedThrottle > 0.01) {
          ctx.strokeStyle = '#facc15';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.moveTo(150, 3);
          ctx.lineTo(150, 21);
          ctx.stroke();
        }

        // --- ON-BAR MOUNTED DIGITAL TFT INSTRUMENT CLUSTER ---
        const dashW = 204;
        const dashH = 92;
        const dashX = -dashW / 2;
        const dashY = -104;

        ctx.fillStyle = '#090d16';
        ctx.strokeStyle = isHighBuzz ? '#ef4444' : '#334155';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(dashX, dashY, dashW, dashH, 10);
        ctx.fill();
        ctx.stroke();

        // Top Bezel Crimson Shift-Light Strobe when pistonSpeed > 18 m/s or near redline
        const shiftStrobeOn =
          curRunState === 'RUNNING' &&
          (isHighBuzz || curRpm >= p.redlineRpm * 0.92) &&
          Math.sin(tSec * 42) > 0;
        if (shiftStrobeOn) {
          ctx.fillStyle = '#ef4444';
          ctx.fillRect(dashX + 18, dashY - 4, dashW - 36, 4);
        }

        // Segmented RPM Bar with Crimson Redline
        const segTotal = 24;
        const rpmFrac = Math.max(0, Math.min(1, curRpm / p.maxRpm));
        const redlineFrac = p.redlineRpm / p.maxRpm;
        const barLeft = dashX + 12;
        const barW = dashW - 24;
        const segGap = 2;
        const segW = (barW - segGap * (segTotal - 1)) / segTotal;

        for (let s = 0; s < segTotal; s++) {
          const frac = (s + 0.5) / segTotal;
          const lit = frac <= rpmFrac;
          const isRed = frac >= redlineFrac;
          ctx.fillStyle = lit
            ? isRed
              ? '#ef4444'
              : frac >= redlineFrac * 0.82
                ? '#f59e0b'
                : '#38bdf8'
            : isRed
              ? 'rgba(239, 68, 68, 0.22)'
              : '#1e293b';
          ctx.fillRect(barLeft + s * (segW + segGap), dashY + 10, segW, 9);
        }

        // Big Tabular-Nums Digital km/h (left)
        ctx.fillStyle = '#f8fafc';
        ctx.font = '800 28px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`${Math.max(0, Math.round(curSpeedKph))}`, dashX + 14, dashY + 52);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '700 9px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText('KM/H', dashX + 16, dashY + 64);

        // Big Gear Indicator (right)
        ctx.fillStyle = curGear === 0 ? '#10b981' : '#fde047';
        ctx.font = '800 30px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'right';
        ctx.fillText(curGear === 0 ? 'N' : `${curGear}`, dashX + dashW - 14, dashY + 54);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '700 8.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText('GEAR', dashX + dashW - 14, dashY + 65);

        // 0-100 km/h Sprint Timer readout (center)
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '700 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        const sprintLabel =
          ch.time0To100Sec !== null
            ? `0-100: ${ch.time0To100Sec.toFixed(2)}s`
            : ch.sprintActive
              ? `RUN: ${ch.sprintElapsedSec.toFixed(1)}s`
              : `GRADE ${curGradePct.toFixed(1)}%`;
        ctx.fillText(sprintLabel, 0, dashY + 46);
        ctx.fillStyle = '#64748b';
        ctx.font = '600 8.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(`${Math.round(curRpm)} RPM`, 0, dashY + 59);

        // Bottom TFT Warning LEDs: OIL | STALL | GTT | SLIPPER
        const oilOn = curRunState === 'STALLED' || curRunState === 'OFF';
        const stallOn = curRunState === 'STALLED';
        const leds: { label: string; active: boolean; color: string }[] = [
          { label: 'OIL', active: oilOn, color: '#ef4444' },
          { label: 'STALL', active: stallOn, color: '#ef4444' },
          { label: 'GTT', active: gttActive, color: '#10b981' },
          { label: 'SLIPPER', active: slipperActive, color: '#f59e0b' },
        ];
        const ledW = (dashW - 24) / leds.length;
        leds.forEach((led, idx) => {
          const lx = dashX + 12 + idx * ledW;
          const ly = dashY + 72;
          ctx.fillStyle = led.active ? led.color : '#1e293b';
          ctx.beginPath();
          ctx.roundRect(lx + 2, ly, ledW - 4, 13, 3);
          ctx.fill();
          ctx.fillStyle = led.active ? '#090d16' : '#64748b';
          ctx.font = '800 8px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.textAlign = 'center';
          ctx.fillText(led.label, lx + ledW / 2, ly + 9.5);
        });

        ctx.restore();
      } else if (cam === 'chase') {
        // ============================================================
        // CAMERA 3: LOW TAIL / EXHAUST CHASE CAM
        // ============================================================
        const horizonRollRad = (-ch.leanAngleDeg * 0.25 * Math.PI) / 180;
        drawPerspectiveRoad(ctx, cssW, cssH, rId, manIncline, ch, curGradePct, horizonRollRad);

        const cx = cssW * 0.5 + ch.laneOffsetM * 18;
        const baseY = cssH - 42;

        ctx.save();
        ctx.translate(cx, baseY);
        ctx.rotate((ch.leanAngleDeg * 0.82 * Math.PI) / 180);

        const squatY = ch.rearCompression * 10 - ch.pitchAngleDeg * 0.9;

        // Rear tire patch slip & smoke marks when spinning
        if (ch.rearWheelSpinning) {
          ctx.fillStyle = 'rgba(249, 115, 22, 0.25)';
          ctx.beginPath();
          ctx.ellipse(0, -4, 38, 12, 0, 0, Math.PI * 2);
          ctx.fill();
        }

        // Rear tire
        ctx.fillStyle = '#0b0f17';
        ctx.strokeStyle = ch.rearWheelSpinning ? '#f97316' : '#475569';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.roundRect(-25, -70 + squatY * 0.4, 50, 70, 16);
        ctx.fill();
        ctx.stroke();

        // Tail cowl & twin LED brake light
        ctx.fillStyle = '#1e293b';
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-26, -80 + squatY);
        ctx.lineTo(26, -80 + squatY);
        ctx.lineTo(18, -106 + squatY);
        ctx.lineTo(-18, -106 + squatY);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = brakeHeld ? '#ff2a2a' : '#b91c1c';
        ctx.fillRect(-16, -98 + squatY, 32, 6);

        // Rider back & helmet
        ctx.fillStyle = '#111827';
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.roundRect(-28, -160 + squatY, 56, 56, 16);
        ctx.fill();
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(0, -176 + squatY, 17, 0, Math.PI * 2);
        ctx.fillStyle = '#0f172a';
        ctx.strokeStyle = '#f8fafc';
        ctx.fill();
        ctx.stroke();

        // Exhaust canister with heat-glow under high RPM / overrun
        const pipeX = 36;
        const pipeY = -48 + squatY * 0.7;
        const exhaustHeat = Math.max(0, Math.min(1, (curRpm - 3800) / 5500));
        if (exhaustHeat > 0.1) {
          const glowGrad = ctx.createRadialGradient(pipeX, pipeY, 4, pipeX, pipeY, 26);
          glowGrad.addColorStop(0, `rgba(249, 115, 22, ${0.42 * exhaustHeat})`);
          glowGrad.addColorStop(1, 'rgba(249, 115, 22, 0)');
          ctx.fillStyle = glowGrad;
          ctx.beginPath();
          ctx.arc(pipeX, pipeY, 26, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.fillStyle = '#1f2937';
        ctx.strokeStyle = ex.accentColor;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.ellipse(pipeX, pipeY, ex.id === 'sc-project-crt' ? 12 : 9, 12, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = exhaustHeat > 0.55 ? 'rgba(239, 68, 68, 0.55)' : '#090d14';
        ctx.beginPath();
        ctx.arc(pipeX, pipeY, 5.5, 0, Math.PI * 2);
        ctx.fill();

        // Synchronous overrun backfire flash
        if (flameFade > 0.05) {
          const rad = 20 + flameFade * 38;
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
        // CAMERA 2: 2D CAD SIDE-PROFILE SUSPENSION & DRIVETRAIN CAM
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

        const bikeAnchorX = Math.min(cssW * 0.42, 380);
        const roadBaseY = cssH - 86;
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
        }

        const wheelR = 26;
        const wheelbasePx = 116;
        const rearAxleX = 0;
        const rearAxleY = -wheelR;

        ctx.save();
        ctx.rotate((-ch.pitchAngleDeg * Math.PI) / 180);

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

        // Drive chain with visible chain-tension lash when lugging > 35%
        const chainLash =
          curRunState === 'RUNNING' && luggingPct > 35
            ? Math.sin(now * 0.045) * (3 + (luggingPct / 100) * 5)
            : 0;
        ctx.strokeStyle = luggingPct > 35 ? '#f59e0b' : '#64748b';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(rearAxleX, rearAxleY + 10);
        ctx.quadraticCurveTo(
          (rearAxleX + swingarmPivotX) * 0.5,
          rearAxleY + 11 + chainLash,
          swingarmPivotX + 6,
          swingarmPivotY + 5,
        );
        ctx.stroke();
        ctx.setLineDash([]);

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

        const lugShake = luggingPct > 35 && curRunState === 'RUNNING' ? Math.sin(now * 0.09) * 1.8 : 0;
        ctx.fillStyle = luggingPct > 35 ? 'rgba(239, 68, 68, 0.25)' : '#172030';
        ctx.strokeStyle = luggingPct > 35 ? '#ef4444' : isOverrun ? '#38bdf8' : '#64748b';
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

        // Hill incline grade triangle callout in bottom-right
        if (curGradePct > 0.3) {
          const tx = cssW - 128;
          const ty = cssH - 22;
          const triH = Math.min(40, curGradePct * 2.6);
          ctx.strokeStyle = '#f59e0b';
          ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(tx, ty);
          ctx.lineTo(tx + 96, ty);
          ctx.lineTo(tx + 96, ty - triH);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#fde68a';
          ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.textAlign = 'right';
          ctx.fillText(`GRADE +${curGradePct.toFixed(1)}%`, tx + 96, ty - triH - 6);
        }
      }

      // Dynamic Warning Pills along bottom-left of viewport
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
        const wy = cssH - 18 - idx * 24;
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
  }, [liveRefs]);

  return <canvas ref={canvasRef} className="road-sim-canvas" />;
};
