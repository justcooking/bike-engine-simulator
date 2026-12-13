import * as THREE from 'three';
import type { EnginePreset } from '../data/engines';
import type { EngineRunState } from '../physics/drivetrain';

export interface TftDashDrawState {
  preset: EnginePreset;
  rpm: number;
  speedKph: number;
  gearIndex: number;
  runState: EngineRunState;
  roadGradePct: number;
  forkCompressionMm: number;
  sprintElapsedSec: number;
  sprintActive: boolean;
  time0To100Sec: number | null;
  gttActive: boolean;
  slipperActive: boolean;
  shiftStrobe: boolean;
  lockedThrottle: number;
}

export interface TftDashTextureController {
  texture: THREE.CanvasTexture;
  update: (state: TftDashDrawState) => void;
  dispose: () => void;
}

export function createTftDashTexture(): TftDashTextureController {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;

  const update = (state: TftDashDrawState): void => {
    if (!ctx) {
      return;
    }

    const w = canvas.width;
    const h = canvas.height;
    const { preset, rpm, speedKph, gearIndex, runState } = state;

    // Deep OLED black-slate instrument backdrop
    ctx.fillStyle = '#070b12';
    ctx.fillRect(0, 0, w, h);

    // Subtle bezel border & top crimson shift-light strobe
    ctx.strokeStyle = state.shiftStrobe ? '#ef4444' : '#1e293b';
    ctx.lineWidth = state.shiftStrobe ? 6 : 3;
    ctx.strokeRect(4, 4, w - 8, h - 8);

    if (state.shiftStrobe) {
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(24, 6, w - 48, 8);
    }

    // 26-segment RPM bar with glowing crimson redline
    const segCount = 26;
    const barLeft = 24;
    const barTop = 22;
    const barW = w - 48;
    const segGap = 4;
    const segW = (barW - segGap * (segCount - 1)) / segCount;
    const rpmFrac = Math.max(0, Math.min(1, rpm / Math.max(1000, preset.maxRpm)));
    const redlineFrac = preset.redlineRpm / Math.max(1000, preset.maxRpm);

    for (let i = 0; i < segCount; i++) {
      const f = (i + 0.5) / segCount;
      const lit = f <= rpmFrac;
      const isRed = f >= redlineFrac;
      const segH = 20 + Math.round(f * 10);
      const y = barTop + (30 - segH);

      if (lit) {
        ctx.fillStyle = isRed ? '#ef4444' : f >= redlineFrac * 0.82 ? '#f59e0b' : '#38bdf8';
      } else {
        ctx.fillStyle = isRed ? 'rgba(239, 68, 68, 0.22)' : '#162032';
      }
      ctx.fillRect(barLeft + i * (segW + segGap), y, segW, segH);
    }

    // Bike short name & live RPM readout
    ctx.fillStyle = '#94a3b8';
    ctx.font = '700 15px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(preset.shortName.toUpperCase(), 24, 74);

    ctx.fillStyle = '#cbd5e1';
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(rpm).toLocaleString()} RPM`, w - 24, 74);

    // Big Digital km/h (left)
    const displaySpeed = Math.max(0, Math.round(speedKph));
    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 84px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(`${displaySpeed}`, 22, 162);

    ctx.fillStyle = '#64748b';
    ctx.font = '700 18px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('KM/H', 26, 186);

    // Center Sprint / Grade / Fork Telemetry
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fde047';
    ctx.font = '700 18px ui-monospace, SFMono-Regular, Menlo, monospace';
    const centerPrimary =
      state.time0To100Sec !== null
        ? `0–100 ${state.time0To100Sec.toFixed(2)}s`
        : state.sprintActive
          ? `RUN ${state.sprintElapsedSec.toFixed(1)}s`
          : `GRADE ${state.roadGradePct.toFixed(1)}%`;
    ctx.fillText(centerPrimary, w * 0.52, 126);

    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 15px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(
      state.lockedThrottle > 0.01
        ? `CRUISE ${Math.round(state.lockedThrottle * 100)}%`
        : `FORK ${Math.round(state.forkCompressionMm)} mm`,
      w * 0.52,
      154,
    );

    // Big Gear Indicator (right)
    ctx.fillStyle = gearIndex === 0 ? '#10b981' : '#f59e0b';
    ctx.font = '800 88px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(gearIndex === 0 ? 'N' : `${gearIndex}`, w - 24, 164);

    ctx.fillStyle = '#64748b';
    ctx.font = '700 16px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('GEAR', w - 26, 186);

    // Bottom Warning Lamps: OIL | STALL | GTT | SLIPPER
    const oilOn = runState === 'STALLED' || runState === 'OFF';
    const stallOn = runState === 'STALLED';
    const lamps: { label: string; active: boolean; bg: string }[] = [
      { label: 'OIL', active: oilOn, bg: '#ef4444' },
      { label: 'STALL', active: stallOn, bg: '#ef4444' },
      { label: 'GTT', active: state.gttActive, bg: '#10b981' },
      { label: 'SLIPPER', active: state.slipperActive, bg: '#f59e0b' },
    ];

    const lampY = 204;
    const lampH = 34;
    const lampW = (w - 48 - 24) / 4;
    lamps.forEach((lamp, idx) => {
      const lx = 24 + idx * (lampW + 8);
      ctx.fillStyle = lamp.active ? lamp.bg : '#131c2c';
      ctx.beginPath();
      ctx.roundRect(lx, lampY, lampW, lampH, 6);
      ctx.fill();

      ctx.fillStyle = lamp.active ? '#070b12' : '#475569';
      ctx.font = '800 15px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(lamp.label, lx + lampW / 2, lampY + 22);
    });

    texture.needsUpdate = true;
  };

  return {
    texture,
    update,
    dispose: () => {
      texture.dispose();
    },
  };
}
