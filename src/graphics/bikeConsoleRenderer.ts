import * as THREE from 'three';
import type { EnginePreset } from '../data/engines';
import type { EngineRunState } from '../physics/drivetrain';

export interface BikeConsoleDrawState {
  preset: EnginePreset;
  dt: number;
  rpm: number;
  speedKph: number;
  gearIndex: number;
  runState: EngineRunState;
  throttle: number;
  brakeHeld: boolean;
  leanAngleDeg: number;
  distanceM: number;
  roadGradePct: number;
  luggingIndexPct: number;
  forkCompressionMm: number;
  sprintElapsedSec: number;
  sprintActive: boolean;
  time0To100Sec: number | null;
  gttActive: boolean;
  slipperActive: boolean;
  shiftStrobe: boolean;
  lockedThrottle: number;
}

export interface BikeConsoleRenderer {
  /** Circular 512x512 dial texture (CB350, Ronin, Interceptor Left Speedo) */
  roundPrimaryTexture: THREE.CanvasTexture;
  /** Circular 512x512 secondary dial texture (Interceptor Right Tach) */
  roundSecondaryTexture: THREE.CanvasTexture;
  /** Rectangular 512x256 TFT texture (KTM 390, Z900) */
  rectTftTexture: THREE.CanvasTexture;
  update: (state: BikeConsoleDrawState) => void;
  dispose: () => void;
}

const INK = '#09090B';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function createCanvasTex(w: number, h: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
  texture: THREE.CanvasTexture;
} {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  return { canvas, ctx, texture };
}

function drawCartoonNeedle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  angleRad: number,
  length: number,
  tailLength: number,
  fillColor: string,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angleRad);

  ctx.beginPath();
  ctx.moveTo(-tailLength, -7);
  ctx.lineTo(length, -2.2);
  ctx.lineTo(length + 8, 0);
  ctx.lineTo(length, 2.2);
  ctx.lineTo(-tailLength, 7);
  ctx.closePath();

  ctx.fillStyle = fillColor;
  ctx.fill();
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = INK;
  ctx.stroke();

  // Center pivot cap
  ctx.beginPath();
  ctx.arc(0, 0, 20, 0, Math.PI * 2);
  ctx.fillStyle = '#1e293b';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = INK;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, 8, 0, Math.PI * 2);
  ctx.fillStyle = '#cbd5e1';
  ctx.fill();
  ctx.restore();
}

function drawJewelLamp(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  label: string,
  active: boolean,
  activeColor: string,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = active ? activeColor : '#17202e';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = INK;
  ctx.stroke();

  ctx.fillStyle = active ? '#09090B' : '#64748b';
  ctx.font = `800 ${Math.round(r * 0.72)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x, y + 1);
  ctx.restore();
}

export function createBikeConsoleRenderer(): BikeConsoleRenderer {
  const roundPrimary = createCanvasTex(512, 512);
  const roundSecondary = createCanvasTex(512, 512);
  const rectTft = createCanvasTex(512, 256);

  // Spring-damped physical needle states for authentic analog inertia
  let dampedSpeedKph = 0;
  let dampedSpeedVel = 0;
  let dampedRpm = 0;
  let dampedRpmVel = 0;

  const stepNeedles = (targetSpeedKph: number, targetRpm: number, dt: number): void => {
    const safeDt = clamp(dt, 0.004, 0.05);
    const kSpeed = 120;
    const cSpeed = 17;
    const aSpeed = (targetSpeedKph - dampedSpeedKph) * kSpeed - dampedSpeedVel * cSpeed;
    dampedSpeedVel += aSpeed * safeDt;
    dampedSpeedKph = Math.max(0, dampedSpeedKph + dampedSpeedVel * safeDt);

    const kRpm = 155;
    const cRpm = 19;
    const aRpm = (targetRpm - dampedRpm) * kRpm - dampedRpmVel * cRpm;
    dampedRpmVel += aRpm * safeDt;
    dampedRpm = Math.max(0, dampedRpm + dampedRpmVel * safeDt);
  };

  // =========================================================================
  // 1. HONDA H'NESS CB350 — Round Chrome Pod (Analog Speedo + Right Negative-LCD)
  // =========================================================================
  const drawCb350 = (s: BikeConsoleDrawState): void => {
    const ctx = roundPrimary.ctx;
    if (!ctx) return;
    const cx = 256;
    const cy = 256;

    ctx.clearRect(0, 0, 512, 512);

    // Outer chrome ring & cel ink border
    ctx.beginPath();
    ctx.arc(cx, cy, 248, 0, Math.PI * 2);
    ctx.fillStyle = '#cbd5e1';
    ctx.fill();
    ctx.lineWidth = 8;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Inner classic matte-charcoal dial face
    ctx.beginPath();
    ctx.arc(cx, cy, 224, 0, Math.PI * 2);
    ctx.fillStyle = '#11161f';
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Analog speedometer ticks 0..160 km/h (sweep from 135° to 360° around left/top)
    const startDeg = 138;
    const sweepDeg = 225;
    for (let kph = 0; kph <= 160; kph += 10) {
      const frac = kph / 160;
      const rad = ((startDeg + frac * sweepDeg) * Math.PI) / 180;
      const isMajor = kph % 20 === 0;
      const rOut = 212;
      const rIn = isMajor ? 184 : 196;

      ctx.strokeStyle = isMajor ? '#f8fafc' : '#94a3b8';
      ctx.lineWidth = isMajor ? 5 : 2.5;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(rad) * rIn, cy + Math.sin(rad) * rIn);
      ctx.lineTo(cx + Math.cos(rad) * rOut, cy + Math.sin(rad) * rOut);
      ctx.stroke();

      if (isMajor) {
        const rText = 156;
        ctx.fillStyle = '#f8fafc';
        ctx.font = '800 24px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          `${kph}`,
          cx + Math.cos(rad) * rText,
          cy + Math.sin(rad) * rText,
        );
      }
    }

    // Heritage badge
    ctx.fillStyle = '#f59e0b';
    ctx.font = '800 18px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillText("H'NESS CB350", cx - 10, 146);

    // Offset Right / Lower-Right Negative-LCD Circular-Cutout Window
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(262, 236, 176, 142, 24);
    ctx.fillStyle = '#070b11';
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#334155';
    ctx.stroke();

    // Bold Gear inside Negative-LCD
    ctx.fillStyle = s.gearIndex === 0 ? '#10b981' : '#f8fafc';
    ctx.font = '900 72px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(s.gearIndex === 0 ? 'N' : `${s.gearIndex}`, 318, 294);

    // Segmented Fuel Bars on right of LCD
    for (let f = 0; f < 5; f++) {
      ctx.fillStyle = f < 4 ? '#38bdf8' : '#1e293b';
      ctx.fillRect(386, 330 - f * 15, 34, 10);
    }

    // Trip / Odometer readout
    const tripKm = (s.distanceM / 1000).toFixed(1);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '700 16px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`TRIP ${tripKm}km`, 276, 358);
    ctx.restore();

    // Honda Glowing Green ECO Circle (lights up during low-stress steady throttle)
    const ecoActive =
      s.runState === 'RUNNING' &&
      s.throttle >= 0.04 &&
      s.throttle <= 0.44 &&
      s.luggingIndexPct < 25 &&
      s.rpm < 4200;
    drawJewelLamp(ctx, 354, 198, 24, 'ECO', ecoActive, '#22c55e');

    // Bottom Jewel Telltales: N | ABS | OIL | HSTC
    const oilOn = s.runState === 'STALLED' || s.runState === 'OFF';
    drawJewelLamp(ctx, 134, 382, 18, 'N', s.gearIndex === 0, '#22c55e');
    drawJewelLamp(ctx, 180, 410, 18, 'ABS', s.brakeHeld, '#f59e0b');
    drawJewelLamp(ctx, 232, 424, 18, 'OIL', oilOn, '#ef4444');
    drawJewelLamp(ctx, 286, 418, 18, 'TC', s.slipperActive, '#f59e0b');

    // Spring-damped white Analog Speedometer Needle (0..160 km/h)
    const speedFrac = clamp(dampedSpeedKph / 160, 0, 1.04);
    const needleRad = ((startDeg + speedFrac * sweepDeg) * Math.PI) / 180;
    drawCartoonNeedle(ctx, cx, cy, needleRad, 182, 34, '#f8fafc');

    roundPrimary.texture.needsUpdate = true;
  };

  // =========================================================================
  // 2. TVS RONIN 225 — Left-Offset Round Reverse Negative-LCD Scrambler Pod
  // =========================================================================
  const drawRonin = (s: BikeConsoleDrawState): void => {
    const ctx = roundPrimary.ctx;
    if (!ctx) return;
    const cx = 256;
    const cy = 256;

    ctx.clearRect(0, 0, 512, 512);

    // Matte-black scrambler bezel
    ctx.beginPath();
    ctx.arc(cx, cy, 248, 0, Math.PI * 2);
    ctx.fillStyle = '#1e293b';
    ctx.fill();
    ctx.lineWidth = 8;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Deep charcoal reverse Negative-LCD face
    ctx.beginPath();
    ctx.arc(cx, cy, 224, 0, Math.PI * 2);
    ctx.fillStyle = '#090d14';
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Outer radial Segmented Arc Tachometer (0..10k RPM)
    const segs = 25;
    const rpmFrac = clamp(s.rpm / 10000, 0, 1);
    const arcStart = 135;
    const arcSpan = 270;
    for (let i = 0; i < segs; i++) {
      const f = (i + 0.5) / segs;
      const a0 = ((arcStart + (i / segs) * arcSpan + 1.5) * Math.PI) / 180;
      const a1 = ((arcStart + ((i + 1) / segs) * arcSpan - 1.5) * Math.PI) / 180;
      const lit = f <= rpmFrac;
      const isRed = f >= 0.82;

      ctx.beginPath();
      ctx.arc(cx, cy, 198, a0, a1);
      ctx.lineWidth = 22;
      ctx.strokeStyle = lit
        ? isRed
          ? '#ef4444'
          : '#e0f2fe'
        : isRed
          ? 'rgba(239, 68, 68, 0.2)'
          : '#162030';
      ctx.stroke();
    }

    // Top-bezel LED icons
    const oilOn = s.runState === 'STALLED' || s.runState === 'OFF';
    drawJewelLamp(ctx, 206, 98, 14, 'N', s.gearIndex === 0, '#22c55e');
    drawJewelLamp(ctx, 256, 88, 14, 'OIL', oilOn, '#ef4444');
    drawJewelLamp(ctx, 306, 98, 14, 'ABS', s.brakeHeld, '#f59e0b');

    // URBAN Mode Badge
    ctx.fillStyle = '#162436';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(194, 128, 124, 30, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#bae6fd';
    ctx.font = '800 16px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('URBAN', cx, 143);

    // Big Central Ice-White Digital km/h
    ctx.fillStyle = '#f0f9ff';
    ctx.font = '900 112px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.max(0, Math.round(s.speedKph))}`, cx, 244);

    ctx.fillStyle = '#7dd3fc';
    ctx.font = '700 18px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('KM/H', cx, 304);

    // Framed Gear Box (1-N-5)
    ctx.fillStyle = '#0f172a';
    ctx.strokeStyle = '#e0f2fe';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.roundRect(154, 336, 86, 78, 12);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = s.gearIndex === 0 ? '#10b981' : '#f8fafc';
    ctx.font = '900 54px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(s.gearIndex === 0 ? 'N' : `${s.gearIndex}`, 197, 378);

    // Glowing GTT Glide-Through Badge
    ctx.fillStyle = s.gttActive ? '#10b981' : '#131d2c';
    ctx.strokeStyle = s.gttActive ? '#6ee7b7' : '#334155';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(256, 344, 108, 62, 12);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = s.gttActive ? '#06130e' : '#64748b';
    ctx.font = '900 28px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('GTT', 310, 376);

    roundPrimary.texture.needsUpdate = true;
  };

  // =========================================================================
  // 3. KTM 390 DUKE GEN-3 — 5" Rectangular Bonded Color TFT Tablet
  // =========================================================================
  const drawKtm390 = (s: BikeConsoleDrawState): void => {
    const ctx = rectTft.ctx;
    if (!ctx) return;
    const w = 512;
    const h = 256;

    ctx.fillStyle = '#08090c';
    ctx.fillRect(0, 0, w, h);

    // Top shift-light banner flash
    if (s.shiftStrobe) {
      ctx.fillStyle = '#ff3b00';
      ctx.fillRect(0, 0, w, 66);
    }

    // Angular Hockey-Stick Top-Sweep RPM Bar
    const segs = 28;
    const rpmFrac = clamp(s.rpm / Math.max(1000, s.preset.maxRpm), 0, 1);
    const redFrac = s.preset.redlineRpm / Math.max(1000, s.preset.maxRpm);
    for (let i = 0; i < segs; i++) {
      const f = (i + 0.5) / segs;
      const lit = f <= rpmFrac;
      const isRed = f >= redFrac;
      // Hockey-stick rise on the left 6 bars, flat sweep across top
      const x = 18 + i * 17;
      const y = i < 6 ? 62 - i * 8 : 14;
      const barH = i < 6 ? 18 + i * 2 : 28;

      ctx.fillStyle = lit
        ? isRed
          ? '#ef4444'
          : '#FF6600'
        : isRed
          ? 'rgba(239, 68, 68, 0.25)'
          : '#1f2430';
      ctx.fillRect(x, y, 13, barH);
    }

    // Giant Central Digital km/h
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 108px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${Math.max(0, Math.round(s.speedKph))}`, 248, 136);

    ctx.fillStyle = '#FF6600';
    ctx.font = '800 18px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('KM/H', 248, 198);

    // Left Status Column: STREET / SLIPPER / STALL + 0-100 Timer
    const drawKtmPill = (y: number, label: string, active: boolean, color: string) => {
      ctx.fillStyle = active ? color : '#151922';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(18, y, 118, 30, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = active ? '#09090B' : '#64748b';
      ctx.font = '800 15px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(label, 77, y + 16);
    };

    drawKtmPill(88, 'STREET', true, '#FF6600');
    drawKtmPill(126, 'SLIPPER', s.slipperActive, '#facc15');
    drawKtmPill(164, 'STALL', s.runState === 'STALLED', '#ef4444');

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '700 14px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    const sprintTxt =
      s.time0To100Sec !== null
        ? `0-100 ${s.time0To100Sec.toFixed(2)}s`
        : s.sprintActive
          ? `RUN ${s.sprintElapsedSec.toFixed(1)}s`
          : `RPM ${Math.round(s.rpm)}`;
    ctx.fillText(sprintTxt, 20, 224);

    // Tall Right-Hand Orange-Framed Gear Box (1-N-6)
    ctx.fillStyle = '#12151d';
    ctx.strokeStyle = '#FF6600';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.roundRect(378, 72, 114, 162, 10);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = s.gearIndex === 0 ? '#22c55e' : '#ffffff';
    ctx.font = '900 96px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(s.gearIndex === 0 ? 'N' : `${s.gearIndex}`, 435, 148);

    ctx.fillStyle = '#FF6600';
    ctx.font = '800 16px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('GEAR', 435, 212);

    // Bold comic ink outer frame
    ctx.strokeStyle = INK;
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, w - 8, h - 8);

    rectTft.texture.needsUpdate = true;
  };

  // =========================================================================
  // 4. ROYAL ENFIELD INTERCEPTOR 650 — Twin-Pod Chrome Analog Clocks
  // =========================================================================
  const drawInterceptor650 = (s: BikeConsoleDrawState): void => {
    const cx = 256;
    const cy = 256;

    // LEFT POD: 0..200 km/h Analog Speedometer + Pale Monochrome LCD Odometer/Fuel
    const ctxL = roundPrimary.ctx;
    if (ctxL) {
      ctxL.clearRect(0, 0, 512, 512);
      ctxL.beginPath();
      ctxL.arc(cx, cy, 248, 0, Math.PI * 2);
      ctxL.fillStyle = '#d4dce6';
      ctxL.fill();
      ctxL.lineWidth = 8;
      ctxL.strokeStyle = INK;
      ctxL.stroke();

      ctxL.beginPath();
      ctxL.arc(cx, cy, 224, 0, Math.PI * 2);
      ctxL.fillStyle = '#10141c';
      ctxL.fill();
      ctxL.lineWidth = 6;
      ctxL.strokeStyle = INK;
      ctxL.stroke();

      const startDeg = 135;
      const sweepDeg = 270;
      for (let kph = 0; kph <= 200; kph += 10) {
        const f = kph / 200;
        const rad = ((startDeg + f * sweepDeg) * Math.PI) / 180;
        const major = kph % 20 === 0;
        ctxL.strokeStyle = major ? '#f8fafc' : '#94a3b8';
        ctxL.lineWidth = major ? 5 : 2.5;
        ctxL.beginPath();
        ctxL.moveTo(cx + Math.cos(rad) * (major ? 182 : 196), cy + Math.sin(rad) * (major ? 182 : 196));
        ctxL.lineTo(cx + Math.cos(rad) * 212, cy + Math.sin(rad) * 212);
        ctxL.stroke();

        if (major) {
          ctxL.fillStyle = '#f8fafc';
          ctxL.font = '800 22px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctxL.textAlign = 'center';
          ctxL.textBaseline = 'middle';
          ctxL.fillText(`${kph}`, cx + Math.cos(rad) * 154, cy + Math.sin(rad) * 154);
        }
      }

      ctxL.fillStyle = '#f59e0b';
      ctxL.font = '800 17px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctxL.textAlign = 'center';
      ctxL.fillText('ROYAL ENFIELD', cx, 166);
      ctxL.fillStyle = '#94a3b8';
      ctxL.font = '700 14px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctxL.fillText('KM/H', cx, 190);

      // Small bottom pale monochrome LCD odometer & fuel window
      ctxL.fillStyle = '#9db5a5';
      ctxL.strokeStyle = INK;
      ctxL.lineWidth = 4;
      ctxL.beginPath();
      ctxL.roundRect(162, 336, 188, 72, 10);
      ctxL.fill();
      ctxL.stroke();

      ctxL.fillStyle = '#0f172a';
      ctxL.font = '800 22px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctxL.textAlign = 'center';
      ctxL.fillText(`${(s.distanceM / 1000).toFixed(1).padStart(5, '0')} km`, cx, 362);

      // Fuel bars in monochrome LCD
      for (let i = 0; i < 6; i++) {
        ctxL.fillStyle = i < 5 ? '#0f172a' : 'rgba(15,23,42,0.22)';
        ctxL.fillRect(184 + i * 24, 384, 18, 12);
      }

      const speedRad = ((startDeg + clamp(dampedSpeedKph / 200, 0, 1.04) * sweepDeg) * Math.PI) / 180;
      drawCartoonNeedle(ctxL, cx, cy, speedRad, 184, 36, '#ef4444');
      roundPrimary.texture.needsUpdate = true;
    }

    // RIGHT POD: 0..8.5k RPM Analog Tachometer + Redline + Round Jewel Lamps
    const ctxR = roundSecondary.ctx;
    if (ctxR) {
      ctxR.clearRect(0, 0, 512, 512);
      ctxR.beginPath();
      ctxR.arc(cx, cy, 248, 0, Math.PI * 2);
      ctxR.fillStyle = '#d4dce6';
      ctxR.fill();
      ctxR.lineWidth = 8;
      ctxR.strokeStyle = INK;
      ctxR.stroke();

      ctxR.beginPath();
      ctxR.arc(cx, cy, 224, 0, Math.PI * 2);
      ctxR.fillStyle = '#10141c';
      ctxR.fill();
      ctxR.lineWidth = 6;
      ctxR.strokeStyle = INK;
      ctxR.stroke();

      const startDeg = 135;
      const sweepDeg = 270;
      const maxK = 8.5;

      // Bold cartoon crimson redline arc (7.5k..8.5k)
      const redStartRad = ((startDeg + (7.5 / maxK) * sweepDeg) * Math.PI) / 180;
      const redEndRad = ((startDeg + sweepDeg) * Math.PI) / 180;
      ctxR.beginPath();
      ctxR.arc(cx, cy, 198, redStartRad, redEndRad);
      ctxR.strokeStyle = '#ef4444';
      ctxR.lineWidth = 22;
      ctxR.stroke();

      for (let k = 0; k <= 8.5; k += 0.5) {
        const f = k / maxK;
        const rad = ((startDeg + f * sweepDeg) * Math.PI) / 180;
        const major = Math.abs(k - Math.round(k)) < 0.01;
        const isRed = k >= 7.5;
        ctxR.strokeStyle = isRed ? '#ef4444' : major ? '#f8fafc' : '#94a3b8';
        ctxR.lineWidth = major ? 5 : 2.5;
        ctxR.beginPath();
        ctxR.moveTo(cx + Math.cos(rad) * (major ? 182 : 196), cy + Math.sin(rad) * (major ? 182 : 196));
        ctxR.lineTo(cx + Math.cos(rad) * 212, cy + Math.sin(rad) * 212);
        ctxR.stroke();

        if (major) {
          ctxR.fillStyle = isRed ? '#fca5a5' : '#f8fafc';
          ctxR.font = '800 24px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctxR.textAlign = 'center';
          ctxR.textBaseline = 'middle';
          ctxR.fillText(`${Math.round(k)}`, cx + Math.cos(rad) * 154, cy + Math.sin(rad) * 154);
        }
      }

      ctxR.fillStyle = '#94a3b8';
      ctxR.font = '700 15px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctxR.textAlign = 'center';
      ctxR.fillText('x1000 RPM', cx, 178);

      // Classic Round Jewel Warning Lamps: N | OIL | ABS | BATT
      const oilOn = s.runState === 'STALLED' || s.runState === 'OFF';
      drawJewelLamp(ctxR, 172, 374, 20, 'N', s.gearIndex === 0, '#22c55e');
      drawJewelLamp(ctxR, 228, 394, 20, 'OIL', oilOn, '#ef4444');
      drawJewelLamp(ctxR, 284, 394, 20, 'ABS', s.brakeHeld, '#f59e0b');
      drawJewelLamp(ctxR, 340, 374, 20, 'BAT', s.runState === 'CRANKING' || oilOn, '#ef4444');

      const rpmRad = ((startDeg + clamp(dampedRpm / 8500, 0, 1.04) * sweepDeg) * Math.PI) / 180;
      drawCartoonNeedle(ctxR, cx, cy, rpmRad, 184, 36, '#ef4444');
      roundSecondary.texture.needsUpdate = true;
    }
  };

  // =========================================================================
  // 5. KAWASAKI Z900 — 4.3" Sugomi Rectangular Color TFT
  // =========================================================================
  const drawZ900 = (s: BikeConsoleDrawState): void => {
    const ctx = rectTft.ctx;
    if (!ctx) return;
    const w = 512;
    const h = 256;

    ctx.fillStyle = '#070b10';
    ctx.fillRect(0, 0, w, h);

    // Curved Upper Bar Tachometer (0..12k RPM) in Kawasaki Lime (#65D126) & Cyan
    const segs = 28;
    const rpmFrac = clamp(s.rpm / 12000, 0, 1);
    const redFrac = 10500 / 12000;
    for (let i = 0; i < segs; i++) {
      const f = (i + 0.5) / segs;
      const lit = f <= rpmFrac;
      const isRed = f >= redFrac;
      const x = 22 + i * 16.8;
      // Gentle Sugomi arch curve
      const archY = 18 + Math.pow((f - 0.5) * 2, 2) * 18;
      ctx.fillStyle = lit
        ? isRed
          ? '#ef4444'
          : f > 0.72
            ? '#38bdf8'
            : '#65D126'
        : isRed
          ? 'rgba(239, 68, 68, 0.22)'
          : '#16202c';
      ctx.fillRect(x, archY, 13, 24);
    }

    // Bold Central Digital km/h + Gear (1-N-6)
    ctx.fillStyle = '#f8fafc';
    ctx.font = '900 94px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${Math.max(0, Math.round(s.speedKph))}`, 34, 126);

    ctx.fillStyle = '#65D126';
    ctx.font = '800 16px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('KM/H · SPORT', 38, 174);

    // Right Gear Box with Kawasaki Lime border
    ctx.fillStyle = '#0d151e';
    ctx.strokeStyle = '#65D126';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(356, 68, 128, 114, 12);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = s.gearIndex === 0 ? '#65D126' : '#f8fafc';
    ctx.font = '900 84px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(s.gearIndex === 0 ? 'N' : `${s.gearIndex}`, 420, 128);

    // Live 2D Lean-Angle & Throttle-Brake Telemetry Strip along the bottom
    ctx.fillStyle = '#111822';
    ctx.strokeStyle = '#263344';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(22, 198, w - 44, 42, 8);
    ctx.fill();
    ctx.stroke();

    // Lean Angle indicator (left half of strip)
    const leanCenter = 140;
    const leanPx = clamp(s.leanAngleDeg / 46, -1, 1) * 76;
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(leanCenter - 80, 214, 160, 10);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(leanPx >= 0 ? leanCenter : leanCenter + leanPx, 214, Math.abs(leanPx), 10);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 13px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`LEAN ${Math.abs(Math.round(s.leanAngleDeg))}°`, 32, 234);

    // Throttle / Brake bar (right half of strip)
    const tbLeft = 290;
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(tbLeft, 214, 180, 10);
    ctx.fillStyle = s.brakeHeld ? '#ef4444' : '#65D126';
    const tbW = s.brakeHeld ? 180 : Math.round(clamp(s.throttle, 0, 1) * 180);
    ctx.fillRect(tbLeft, 214, tbW, 10);
    ctx.fillStyle = s.brakeHeld ? '#fca5a5' : '#a3e635';
    ctx.textAlign = 'right';
    ctx.fillText(s.brakeHeld ? 'BRAKE' : `THR ${Math.round(s.throttle * 100)}%`, 470, 234);

    ctx.strokeStyle = INK;
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, w - 8, h - 8);

    rectTft.texture.needsUpdate = true;
  };

  const update = (state: BikeConsoleDrawState): void => {
    const targetSpeed = state.runState === 'OFF' ? 0 : Math.max(0, state.speedKph);
    const targetRpm = state.runState === 'OFF' || state.runState === 'STALLED' ? 0 : state.rpm;
    stepNeedles(targetSpeed, targetRpm, state.dt);

    switch (state.preset.id) {
      case 'cb350-single':
        drawCb350(state);
        break;
      case 'ronin-225-single':
        drawRonin(state);
        break;
      case 'duke-390-single':
        drawKtm390(state);
        break;
      case 'interceptor-650-twin':
        drawInterceptor650(state);
        break;
      case 'z900-inline4':
      default:
        drawZ900(state);
        break;
    }
  };

  return {
    roundPrimaryTexture: roundPrimary.texture,
    roundSecondaryTexture: roundSecondary.texture,
    rectTftTexture: rectTft.texture,
    update,
    dispose: () => {
      roundPrimary.texture.dispose();
      roundSecondary.texture.dispose();
      rectTft.texture.dispose();
    },
  };
}
