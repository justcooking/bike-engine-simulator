import React, { useEffect, useRef } from 'react';
import type { EnginePreset } from '../data/engines';
import { normalizeDeg720 } from '../physics/kinematics';

interface OscilloscopeCanvasProps {
  preset: EnginePreset;
  crankAngleRef: React.RefObject<number>;
  rpm: number;
  throttle: number;
}

export const OscilloscopeCanvas: React.FC<OscilloscopeCanvasProps> = ({
  preset,
  crankAngleRef,
  rpm,
  throttle,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rpmRef = useRef<number>(rpm);
  const throttleRef = useRef<number>(throttle);

  useEffect(() => {
    rpmRef.current = rpm;
  }, [rpm]);

  useEffect(() => {
    throttleRef.current = throttle;
  }, [throttle]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let width = container.clientWidth;
    let height = container.clientHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      if (!container || !canvas) return;
      width = container.clientWidth;
      height = container.clientHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    let rafId = 0;

    const render = () => {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.fillStyle = '#070a0f';
        ctx.fillRect(0, 0, width, height);

        // Graticule
        ctx.strokeStyle = 'rgba(30, 41, 59, 0.7)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, height / 2);
        ctx.lineTo(width, height / 2);
        for (let i = 1; i < 4; i++) {
          const x = (width / 4) * i;
          ctx.moveTo(x, 0);
          ctx.lineTo(x, height);
        }
        ctx.stroke();

        // Synthesize live exhaust blowdown pressure + resonant harmonic trace over 720° window
        const masterDeg = normalizeDeg720(crankAngleRef.current ?? 0);
        const currentRpm = rpmRef.current;
        const ampScale = (0.32 + 0.68 * throttleRef.current) * Math.min(1, currentRpm / 1200 + 0.25);
        const harmonicHz = Math.max(1, preset.exhaustToneHz / 18);

        ctx.strokeStyle = preset.accentColor;
        ctx.lineWidth = 1.8;
        ctx.beginPath();

        const samples = Math.max(120, Math.floor(width));
        for (let i = 0; i < samples; i++) {
          const x = (i / (samples - 1)) * width;
          const degOffset = (i / samples) * 720;
          const sampleDeg = normalizeDeg720(masterDeg + degOffset);

          let wave = 0;
          for (let c = 0; c < preset.firingAnglesDeg.length; c++) {
            const evo = (preset.firingAnglesDeg[c] + 135) % 720;
            const rel = normalizeDeg720(sampleDeg - evo);
            if (rel < 140) {
              const env = Math.exp(-rel / 26);
              wave += env * Math.sin((rel / 28) * Math.PI * harmonicHz * 0.45);
            }
          }

          const y = height / 2 - wave * ampScale * (height * 0.36);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();

        ctx.restore();
      }
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [preset, crankAngleRef]);

  return (
    <div ref={containerRef} style={{ height: '128px', width: '100%' }} className="overflow-hidden rounded border border-slate-800/80">
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  );
};
