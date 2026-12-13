import React, { useEffect, useRef } from 'react';
import type { EnginePreset } from '../../data/engines';
import type { ExhaustProfile } from '../../data/exhausts';
import { type ChassisState, getRoadGradePctAtDistance, type RoadRouteId } from '../../physics/chassis';
import type { EngineRunState } from '../../physics/drivetrain';
import type { ExhaustFlameState } from '../EngineCadCanvas';

export interface RoadSimulatorCanvasProps {
  preset: EnginePreset;
  exhaust: ExhaustProfile;
  routeId: RoadRouteId;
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

  // Tire outer ring
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fillStyle = '#0f172a';
  ctx.fill();
  ctx.lineWidth = 6.5;
  ctx.strokeStyle = spinning ? '#f97316' : '#334155';
  ctx.stroke();

  // Rim
  ctx.beginPath();
  ctx.arc(0, 0, radius - 6, 0, Math.PI * 2);
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = '#94a3b8';
  ctx.stroke();

  // Rotating spokes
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

  // Brake rotor & caliper hint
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
  // Header pipe sweeping back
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
    // Long classic BS6 silencer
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
    // Brushed SS tapered megaphone cone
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
    // Hexagonal Titanium slip-on with dark carbon end-cap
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
    // Sleek R-77 carbon sleeve canister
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
    // SC-Project CRT: ultra-short MotoGP open titanium stubby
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

  // Synchronous blue/orange overrun exhaust flame shooting behind the tailpipe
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

export const RoadSimulatorCanvas: React.FC<RoadSimulatorCanvasProps> = ({
  preset,
  exhaust,
  routeId,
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

      // Background CAD dark blueprint canvas
      ctx.fillStyle = '#090d14';
      ctx.fillRect(0, 0, cssW, cssH);

      // Subtle parallax blueprint grid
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

      // Dynamic speed-wind streamlines
      const absKph = Math.abs(curSpeedKph);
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

      // Sloped road plane centered under the motorcycle
      const bikeAnchorX = Math.min(cssW * 0.36, 320);
      const roadBaseY = cssH - 78;
      const gradeRad = Math.atan(curGradePct / 100);

      ctx.save();
      ctx.translate(bikeAnchorX, roadBaseY);
      ctx.rotate(-gradeRad);

      // Road asphalt surface & sub-grade fill
      ctx.fillStyle = '#0f1623';
      ctx.fillRect(-cssW, 0, cssW * 2.5, cssH);

      ctx.strokeStyle = curGradePct > 6 ? '#f59e0b' : '#475569';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-cssW, 0);
      ctx.lineTo(cssW * 1.6, 0);
      ctx.stroke();

      // Parallax road dashes & distance markers (every 25m)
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
          const gAtM = getRoadGradePctAtDistance(rId, m);
          ctx.fillStyle = gAtM >= 10 ? '#f97316' : '#64748b';
          ctx.fillText(`+${gAtM.toFixed(0)}%`, mx, 37);
        }
      }

      // --- ARTICULATED CAD MOTORCYCLE (pivots around rear tire contact patch!) ---
      const wheelR = 26;
      const wheelbasePx = 116;
      const rearAxleX = 0;
      const rearAxleY = -wheelR;

      // Wheelie / pitch rotation around rear tire contact patch (0, 0)
      ctx.save();
      ctx.rotate((-ch.pitchAngleDeg * Math.PI) / 180);

      // Rear wheelspin hash marks & tire smoke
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

      // Wheels
      drawWheel(ctx, rearAxleX, rearAxleY, wheelR, ch.wheelAngleRad, p.accentColor, ch.rearWheelSpinning);
      drawWheel(ctx, frontAxleX, frontAxleY, wheelR, ch.wheelAngleRad, p.accentColor, false);

      // Rear swingarm
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(rearAxleX, rearAxleY);
      ctx.lineTo(swingarmPivotX, swingarmPivotY);
      ctx.stroke();

      // Rear mono-shock spring coil compressing dynamically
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

      // Telescopic front forks (upper stanchion + compressing lower tube)
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(headTubeX, headTubeY);
      ctx.lineTo(frontAxleX, frontAxleY);
      ctx.stroke();

      // Fork inner slider tube highlight
      const midForkX = headTubeX + (frontAxleX - headTubeX) * 0.52;
      const midForkY = headTubeY + (frontAxleY - headTubeY) * 0.52;
      ctx.strokeStyle = ch.frontCompression > 0.72 ? '#ef4444' : '#f59e0b';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(midForkX, midForkY);
      ctx.lineTo(frontAxleX, frontAxleY);
      ctx.stroke();

      // Engine crankcase & cylinder block silhouette inside frame
      const lugShake = curLugPct > 35 && curRunState === 'RUNNING' ? Math.sin(now * 0.09) * 1.8 : 0;
      ctx.fillStyle = curLugPct > 35 ? 'rgba(239, 68, 68, 0.25)' : '#172030';
      ctx.strokeStyle = curLugPct > 35 ? '#ef4444' : curOverrun ? '#38bdf8' : '#64748b';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(swingarmPivotX + 4 + lugShake, swingarmPivotY - 30, 34, 30, 5);
      ctx.fill();
      ctx.stroke();

      // Exhaust system & overrun flame jet
      drawExhaustSilhouette(
        ctx,
        ex,
        swingarmPivotX + 34,
        swingarmPivotY - 8,
        flameFade,
        flame.isBlueFlame,
      );

      // Trellis / main frame & fuel tank
      ctx.strokeStyle = p.accentColor;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(swingarmPivotX, swingarmPivotY);
      ctx.lineTo(headTubeX, headTubeY + 10);
      ctx.lineTo(headTubeX - 18, headTubeY + 4);
      ctx.lineTo(seatRearX, seatRearY);
      ctx.lineTo(swingarmPivotX, swingarmPivotY);
      ctx.stroke();

      // Fuel tank silhouette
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

      // Headlight & handlebar
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.arc(headTubeX + 9, headTubeY + 4, 4, 0, Math.PI * 2);
      ctx.fill();

      // Minimalist CAD Rider silhouette leaning forward with speed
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
      // Torso
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(shoulderX, shoulderY);
      // Arm to handlebar
      ctx.lineTo(headTubeX - 6, headTubeY - 4);
      // Leg to footpeg
      ctx.moveTo(hipX, hipY);
      ctx.lineTo(swingarmPivotX + 12, swingarmPivotY - 8);
      ctx.lineTo(swingarmPivotX + 4, swingarmPivotY + 4);
      ctx.stroke();

      // Helmet
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(helmetX, helmetY, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.restore(); // end pitch transform
      ctx.restore(); // end road slope transform

      // --- TOP-LEFT CAD TELEMETRY HUD ---
      ctx.fillStyle = 'rgba(11, 15, 23, 0.84)';
      ctx.strokeStyle = '#263044';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(12, 12, 238, 86, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 18px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'left';
      const speedText =
        curSpeedKph < -0.5
          ? `REV ${Math.abs(curSpeedKph).toFixed(1)} km/h`
          : `${Math.max(0, curSpeedKph).toFixed(1)} km/h`;
      ctx.fillText(speedText, 22, 36);

      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(
        `G${curGear === 0 ? 'N' : curGear} · ${Math.round(curRpm)} RPM · GRADE ${curGradePct.toFixed(1)}%`,
        22,
        55,
      );
      const distStr =
        ch.distanceM >= 1000
          ? `${(ch.distanceM / 1000).toFixed(2)} km`
          : `${Math.round(ch.distanceM)} m`;
      ctx.fillText(
        `DIST ${distStr} · PITCH ${ch.pitchAngleDeg >= 0 ? '+' : ''}${ch.pitchAngleDeg.toFixed(1)}°`,
        22,
        73,
      );
      ctx.fillStyle = '#7dd3fc';
      ctx.fillText(`PIPE: ${ex.shortName.toUpperCase()}`, 22, 89);

      // Drag Sprint Timer Box (Flat Drag route)
      if (rId === 'flat-drag') {
        ctx.fillStyle = 'rgba(11, 15, 23, 0.84)';
        ctx.strokeStyle = '#263044';
        ctx.beginPath();
        ctx.roundRect(12, 106, 238, 60, 8);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#fde047';
        ctx.font = '700 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText('DRAG SPRINT TIMER', 22, 123);

        ctx.fillStyle = '#e2e8f0';
        ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
        const t60 = ch.time0To60Sec !== null ? `${ch.time0To60Sec.toFixed(2)}s` : '—';
        const t100 = ch.time0To100Sec !== null ? `${ch.time0To100Sec.toFixed(2)}s` : '—';
        ctx.fillText(`0–60: ${t60}   0–100: ${t100}`, 22, 140);
        ctx.fillStyle = '#94a3b8';
        ctx.fillText(`TOP SPEED: ${ch.topSpeedKph.toFixed(1)} km/h`, 22, 156);
      }

      // Dynamic Warning Pills along bottom-left of track canvas
      const warnings: { text: string; color: string }[] = [];
      if (ch.loopOutWarning) {
        warnings.push({ text: 'LOOP-OUT RESET — EASE [W] / TAP BRAKE [S]', color: '#ef4444' });
      } else if (ch.frontWheelOffGround) {
        warnings.push({ text: `WHEELIE +${ch.pitchAngleDeg.toFixed(0)}°`, color: '#f59e0b' });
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
        const wy = cssH - 22 - idx * 24;
        ctx.fillStyle = 'rgba(11, 15, 23, 0.88)';
        ctx.strokeStyle = w.color;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(12, wy - 15, 290, 20, 5);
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
