import React, { useEffect, useRef, useState } from 'react';
import { Activity, BarChart3 } from 'lucide-react';

interface OscilloscopeCanvasProps {
  analyser: AnalyserNode | null;
  audioActive: boolean;
  accentHex: string;
}

export const OscilloscopeCanvas: React.FC<OscilloscopeCanvasProps> = ({
  analyser,
  audioActive,
  accentHex,
}) => {
  const [mode, setMode] = useState<'waveform' | 'fft'>('waveform');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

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

    const timeData = new Uint8Array(analyser ? analyser.fftSize : 1024);
    const freqData = new Uint8Array(analyser ? analyser.frequencyBinCount : 512);
    let rafId = 0;

    const render = () => {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.fillStyle = '#070a0f';
        ctx.fillRect(0, 0, width, height);

        // Subtle scope graticule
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

        if (analyser && audioActive) {
          if (mode === 'waveform') {
            analyser.getByteTimeDomainData(timeData);
            ctx.strokeStyle = accentHex;
            ctx.lineWidth = 1.75;
            ctx.beginPath();
            const sliceWidth = width / timeData.length;
            let x = 0;
            for (let i = 0; i < timeData.length; i++) {
              const v = timeData[i] / 128.0;
              const y = (v * height) / 2;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
              x += sliceWidth;
            }
            ctx.stroke();
          } else {
            analyser.getByteFrequencyData(freqData);
            // Focus on 0..4kHz band (first ~35% of bins at 48kHz)
            const usefulBins = Math.max(32, Math.floor(freqData.length * 0.35));
            const barW = width / usefulBins;
            ctx.fillStyle = accentHex;
            for (let i = 0; i < usefulBins; i++) {
              const norm = freqData[i] / 255;
              const barH = norm * (height - 8);
              ctx.fillRect(i * barW, height - barH, Math.max(1, barW - 1), barH);
            }
          }
        } else {
          ctx.font = '500 11px "JetBrains Mono", monospace';
          ctx.fillStyle = '#475569';
          ctx.textAlign = 'center';
          ctx.fillText('IGNITION MUTED — CLICK START IGNITION TO SYNTHESIZE AUDIO', width / 2, height / 2 + 4);
        }

        ctx.restore();
      }
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [analyser, audioActive, mode, accentHex]);

  return (
    <div className="flex flex-col rounded-lg border border-slate-800 bg-[#0b0f17] p-2.5">
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: audioActive ? accentHex : '#475569' }} />
          <span className="font-mono-cad text-[11px] font-semibold uppercase tracking-wider text-slate-300">
            Exhaust Acoustic Scope
          </span>
        </div>
        <div className="flex items-center gap-1 rounded border border-slate-800 bg-slate-950 p-0.5">
          <button
            type="button"
            onClick={() => setMode('waveform')}
            className={`flex items-center gap-1 rounded px-2 py-0.5 font-mono-cad text-[10px] transition ${
              mode === 'waveform'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Activity className="h-3 w-3" />
            WAVE
          </button>
          <button
            type="button"
            onClick={() => setMode('fft')}
            className={`flex items-center gap-1 rounded px-2 py-0.5 font-mono-cad text-[10px] transition ${
              mode === 'fft'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <BarChart3 className="h-3 w-3" />
            FFT
          </button>
        </div>
      </div>
      <div ref={containerRef} className="h-28 w-full overflow-hidden rounded border border-slate-800/80">
        <canvas ref={canvasRef} className="block h-full w-full" />
      </div>
    </div>
  );
};
