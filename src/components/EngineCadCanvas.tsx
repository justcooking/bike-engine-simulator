import React, { useEffect, useRef } from 'react';
import type { EngineSpec } from '../data/engines';
import {
  computeEngineTelemetry,
  PISTON_SPEED_WARNING_MS,
  type CylinderKinematics,
  type FourStrokePhase,
} from '../physics/kinematics';

export interface CompareEntry {
  engine: EngineSpec;
  label: string;
}

interface EngineCadCanvasProps {
  engine: EngineSpec;
  compareMode: boolean;
  compareEngines: readonly CompareEntry[];
  masterCrankDegRef: React.MutableRefObject<number>;
  rpmRef: React.MutableRefObject<number>;
  manualMode: boolean;
  onManualCrankScrub: (deltaDeg: number) => void;
}

const PHASE_COLORS: Record<FourStrokePhase, { stroke: string; fill: string; text: string; label: string }> = {
  intake: {
    stroke: '#38bdf8',
    fill: 'rgba(56, 189, 248, 0.14)',
    text: '#7dd3fc',
    label: 'INTAKE',
  },
  compression: {
    stroke: '#facc15',
    fill: 'rgba(250, 204, 21, 0.16)',
    text: '#fde047',
    label: 'COMP',
  },
  power: {
    stroke: '#f97316',
    fill: 'rgba(249, 115, 22, 0.28)',
    text: '#fdba74',
    label: 'POWER',
  },
  exhaust: {
    stroke: '#94a3b8',
    fill: 'rgba(148, 163, 184, 0.14)',
    text: '#cbd5e1',
    label: 'EXHAUST',
  },
};

function drawGrid(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.55)';
  ctx.lineWidth = 1;
  const step = 24;
  ctx.beginPath();
  for (let x = 0; x < w; x += step) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, h);
  }
  for (let y = 0; y < h; y += step) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(w, y + 0.5);
  }
  ctx.stroke();

  // Major grid lines every 4 steps
  ctx.strokeStyle = 'rgba(51, 65, 85, 0.45)';
  ctx.beginPath();
  for (let x = 0; x < w; x += step * 4) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, h);
  }
  for (let y = 0; y < h; y += step * 4) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(w, y + 0.5);
  }
  ctx.stroke();
  ctx.restore();
}

function drawCylinderCutaway(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  crankCenterY: number,
  pxPerMm: number,
  engine: EngineSpec,
  cyl: CylinderKinematics,
  showDimensionCallouts: boolean,
  headerLabel?: string
): void {
  const borePx = engine.boreMm * pxPerMm;
  const halfBore = borePx / 2;
  const rMm = engine.strokeMm / 2;
  const lMm = engine.rodLengthMm;
  const rPx = rMm * pxPerMm;

  // Top Dead Center & Bottom Dead Center of piston pin
  const tdcPinY = crankCenterY - (rMm + lMm) * pxPerMm;
  const bdcPinY = crankCenterY - (lMm - rMm) * pxPerMm;
  const pistonHeightPx = Math.max(18, engine.boreMm * 0.42 * pxPerMm);
  const crownOffsetPx = pistonHeightPx * 0.46; // crown above wrist pin

  const deckY = tdcPinY - crownOffsetPx - Math.max(8, (engine.strokeMm / (engine.compressionRatio - 1)) * 0.65 * pxPerMm);
  const tdcCrownY = tdcPinY - crownOffsetPx;
  const bdcCrownY = bdcPinY - crownOffsetPx;

  // Current piston pin & crank pin coordinates
  const pistonPinY = crankCenterY - cyl.pistonPinFromCrankMm * pxPerMm;
  const pistonCrownY = pistonPinY - crownOffsetPx;

  // Crankpin rotates clockwise: θ=0 is straight up (TDC)
  const crankPinX = centerX + rPx * Math.sin(cyl.crankRad);
  const crankPinY = crankCenterY - rPx * Math.cos(cyl.crankRad);

  const phaseStyle = PHASE_COLORS[cyl.phase];

  // 1. Cylinder block & cooling fins / jacket outline
  ctx.save();
  const wallThickness = Math.max(6, 7.5 * pxPerMm);
  const cylBottomY = bdcPinY + pistonHeightPx * 0.65;

  // Outer block silhouette
  ctx.fillStyle = '#0f1623';
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.5;
  ctx.fillRect(
    centerX - halfBore - wallThickness,
    deckY - 18,
    borePx + wallThickness * 2,
    cylBottomY - (deckY - 18)
  );
  ctx.strokeRect(
    centerX - halfBore - wallThickness,
    deckY - 18,
    borePx + wallThickness * 2,
    cylBottomY - (deckY - 18)
  );

  // Subtle CAD hatching on cylinder walls
  ctx.strokeStyle = 'rgba(100, 116, 139, 0.28)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let y = deckY; y < cylBottomY; y += 7) {
    ctx.moveTo(centerX - halfBore - wallThickness, y);
    ctx.lineTo(centerX - halfBore, y - 5);
    ctx.moveTo(centerX + halfBore, y);
    ctx.lineTo(centerX + halfBore + wallThickness, y - 5);
  }
  ctx.stroke();

  // Cylinder bore interior
  ctx.fillStyle = '#070a10';
  ctx.fillRect(centerX - halfBore, deckY, borePx, cylBottomY - deckY);

  // 2. Combustion chamber gas & plasma flash
  const chamberHeight = Math.max(2, pistonCrownY - deckY);
  if (cyl.combustionIntensity > 0.02) {
    const grad = ctx.createRadialGradient(
      centerX,
      deckY + chamberHeight * 0.35,
      2,
      centerX,
      deckY + chamberHeight * 0.45,
      borePx * 0.65
    );
    grad.addColorStop(0, `rgba(255, 247, 200, ${Math.min(0.95, cyl.combustionIntensity * 1.15)})`);
    grad.addColorStop(0.45, `rgba(249, 115, 22, ${Math.min(0.8, cyl.combustionIntensity * 0.9)})`);
    grad.addColorStop(1, 'rgba(249, 115, 22, 0.05)');
    ctx.fillStyle = grad;
    ctx.fillRect(centerX - halfBore + 1, deckY, borePx - 2, chamberHeight);
  } else {
    ctx.fillStyle = phaseStyle.fill;
    ctx.fillRect(centerX - halfBore + 1, deckY, borePx - 2, chamberHeight);
  }

  // Bore inner liner walls
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(centerX - halfBore, deckY);
  ctx.lineTo(centerX - halfBore, cylBottomY);
  ctx.moveTo(centerX + halfBore, deckY);
  ctx.lineTo(centerX + halfBore, cylBottomY);
  ctx.stroke();

  // 3. TDC & BDC dashed reference lines
  ctx.save();
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(centerX - halfBore - wallThickness - 6, tdcCrownY);
  ctx.lineTo(centerX + halfBore + wallThickness + 6, tdcCrownY);
  ctx.moveTo(centerX - halfBore - wallThickness - 6, bdcCrownY);
  ctx.lineTo(centerX + halfBore + wallThickness + 6, bdcCrownY);
  ctx.stroke();
  ctx.restore();

  // 4. Cylinder Head, Spark Plug & Poppet Valves (sized proportionally to bore!)
  const valveHeadW = borePx * 0.24;
  const maxLiftPx = Math.max(5, borePx * 0.13);
  const intakeX = centerX - borePx * 0.24;
  const exhaustX = centerX + borePx * 0.24;

  // Intake port glow
  if (cyl.intakeValveLift > 0.05) {
    ctx.fillStyle = `rgba(56, 189, 248, ${cyl.intakeValveLift * 0.35})`;
    ctx.beginPath();
    ctx.arc(intakeX, deckY, valveHeadW * 0.85, 0, Math.PI * 2);
    ctx.fill();
  }
  // Exhaust port glow
  if (cyl.exhaustValveLift > 0.05) {
    ctx.fillStyle = `rgba(251, 146, 60, ${cyl.exhaustValveLift * 0.42})`;
    ctx.beginPath();
    ctx.arc(exhaustX, deckY, valveHeadW * 0.85, 0, Math.PI * 2);
    ctx.fill();
  }

  // Draw Intake Valve (Left)
  const inY = deckY + cyl.intakeValveLift * maxLiftPx;
  ctx.strokeStyle = cyl.intakeValveLift > 0.05 ? '#38bdf8' : '#64748b';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(intakeX, deckY - 16);
  ctx.lineTo(intakeX, inY);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(intakeX - valveHeadW / 2, inY);
  ctx.lineTo(intakeX + valveHeadW / 2, inY);
  ctx.lineWidth = 3;
  ctx.stroke();

  // Draw Exhaust Valve (Right)
  const exY = deckY + cyl.exhaustValveLift * maxLiftPx;
  ctx.strokeStyle = cyl.exhaustValveLift > 0.05 ? '#fb923c' : '#64748b';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(exhaustX, deckY - 16);
  ctx.lineTo(exhaustX, exY);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(exhaustX - valveHeadW / 2, exY);
  ctx.lineTo(exhaustX + valveHeadW / 2, exY);
  ctx.lineWidth = 3;
  ctx.stroke();

  // Spark plug center electrode
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(centerX, deckY - 18);
  ctx.lineTo(centerX, deckY + 4);
  ctx.stroke();
  if (cyl.cycleAngleDeg >= 708 || cyl.cycleAngleDeg <= 14) {
    ctx.fillStyle = '#fef08a';
    ctx.beginPath();
    ctx.arc(centerX, deckY + 5, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // 5. Crankcase circle & Counterweight Web
  const crankCaseRadius = rPx + Math.max(12, 10 * pxPerMm);
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(centerX, crankCenterY, crankCaseRadius, 0, Math.PI * 2);
  ctx.stroke();

  // Crankthrow orbit path
  ctx.save();
  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.beginPath();
  ctx.arc(centerX, crankCenterY, rPx, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Rotating counterweight lobe (opposite crankpin)
  ctx.save();
  ctx.translate(centerX, crankCenterY);
  ctx.rotate(cyl.crankRad);
  ctx.fillStyle = '#1e293b';
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(0, 0, rPx * 0.92, Math.PI * 0.15, Math.PI * 0.85);
  ctx.lineTo(0, -rPx * 0.25);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Crank web arm to crankpin
  ctx.fillStyle = '#334155';
  ctx.beginPath();
  ctx.roundRect(-5, -rPx - 5, 10, rPx + 10, 4);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // 6. Connecting Rod (I-beam)
  ctx.save();
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = Math.max(4, 4.8 * pxPerMm);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(crankPinX, crankPinY);
  ctx.lineTo(centerX, pistonPinY);
  ctx.stroke();

  ctx.strokeStyle = '#475569';
  ctx.lineWidth = Math.max(1.5, 1.8 * pxPerMm);
  ctx.beginPath();
  ctx.moveTo(crankPinX, crankPinY);
  ctx.lineTo(centerX, pistonPinY);
  ctx.stroke();
  ctx.restore();

  // Crankpin & main bearing journals
  ctx.fillStyle = engine.accentHex;
  ctx.beginPath();
  ctx.arc(crankPinX, crankPinY, Math.max(4, 4.2 * pxPerMm), 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#cbd5e1';
  ctx.beginPath();
  ctx.arc(centerX, crankCenterY, Math.max(4, 4.5 * pxPerMm), 0, Math.PI * 2);
  ctx.fill();

  // 7. Piston Assembly
  const pistonW = borePx - 2.5;
  const pistonX = centerX - pistonW / 2;
  const pGrad = ctx.createLinearGradient(pistonX, pistonCrownY, pistonX + pistonW, pistonCrownY);
  pGrad.addColorStop(0, '#475569');
  pGrad.addColorStop(0.3, '#cbd5e1');
  pGrad.addColorStop(0.7, '#94a3b8');
  pGrad.addColorStop(1, '#334155');

  ctx.fillStyle = pGrad;
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(pistonX, pistonCrownY, pistonW, pistonHeightPx, 2.5);
  ctx.fill();
  ctx.stroke();

  // Compression & oil rings
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(pistonX + 1, pistonCrownY + 4);
  ctx.lineTo(pistonX + pistonW - 1, pistonCrownY + 4);
  ctx.moveTo(pistonX + 1, pistonCrownY + 8);
  ctx.lineTo(pistonX + pistonW - 1, pistonCrownY + 8);
  ctx.stroke();

  // Wrist pin
  ctx.fillStyle = '#0f172a';
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(centerX, pistonPinY, Math.max(3.5, 4 * pxPerMm), 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // 8. Instantaneous Velocity Vector Arrow on Piston
  const velArrowLen = Math.max(-36, Math.min(36, -cyl.velocityMs * 1.4));
  if (Math.abs(velArrowLen) > 2) {
    ctx.save();
    ctx.strokeStyle = '#22d3ee';
    ctx.fillStyle = '#22d3ee';
    ctx.lineWidth = 2;
    const vx = centerX + halfBore + wallThickness + 12;
    ctx.beginPath();
    ctx.moveTo(vx, pistonPinY);
    ctx.lineTo(vx, pistonPinY + velArrowLen);
    ctx.stroke();
    const dir = velArrowLen > 0 ? 1 : -1;
    ctx.beginPath();
    ctx.moveTo(vx, pistonPinY + velArrowLen + dir * 4);
    ctx.lineTo(vx - 3.5, pistonPinY + velArrowLen - dir * 2);
    ctx.lineTo(vx + 3.5, pistonPinY + velArrowLen - dir * 2);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // 9. Labels & Dimension Callouts
  ctx.save();
  ctx.textAlign = 'center';

  if (headerLabel) {
    ctx.font = '600 12px "JetBrains Mono", monospace';
    ctx.fillStyle = engine.accentHex;
    ctx.fillText(headerLabel, centerX, deckY - 34);
  }

  // Phase pill below crank
  const pillY = crankCenterY + crankCaseRadius + 18;
  ctx.fillStyle = phaseStyle.fill;
  ctx.strokeStyle = phaseStyle.stroke;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(centerX - 36, pillY - 10, 72, 18, 4);
  ctx.fill();
  ctx.stroke();

  ctx.font = '700 10px "JetBrains Mono", monospace';
  ctx.fillStyle = phaseStyle.text;
  ctx.fillText(phaseStyle.label, centerX, pillY + 2.5);

  ctx.font = '500 10px "JetBrains Mono", monospace';
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(
    `${Math.round(cyl.cycleAngleDeg)}° • ${cyl.velocityMs >= 0 ? '+' : ''}${cyl.velocityMs.toFixed(1)} m/s`,
    centerX,
    pillY + 22
  );

  if (showDimensionCallouts) {
    ctx.font = '500 10px "JetBrains Mono", monospace';
    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'right';
    ctx.fillText(`TDC`, centerX - halfBore - wallThickness - 8, tdcCrownY + 3);
    ctx.fillText(`BDC`, centerX - halfBore - wallThickness - 8, bdcCrownY + 3);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(
      `Ø${engine.boreMm}×${engine.strokeMm}mm`,
      centerX,
      deckY - 22
    );
  }

  ctx.restore();
}

export const EngineCadCanvas: React.FC<EngineCadCanvasProps> = ({
  engine,
  compareMode,
  compareEngines,
  masterCrankDegRef,
  rpmRef,
  manualMode,
  onManualCrankScrub,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragStateRef = useRef<{ dragging: boolean; lastAngle: number }>({
    dragging: false,
    lastAngle: 0,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let width = container.clientWidth;
    let height = container.clientHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2.5);

    const resize = () => {
      if (!container || !canvas) return;
      width = container.clientWidth;
      height = container.clientHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2.5);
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
        ctx.clearRect(0, 0, width, height);

        // Background
        ctx.fillStyle = '#070a0f';
        ctx.fillRect(0, 0, width, height);
        drawGrid(ctx, width, height);

        const rpm = rpmRef.current;
        const masterDeg = masterCrankDegRef.current;

        if (compareMode) {
          // Side-by-side Ghost / Split-Compare Mode at identical RPM & identical px/mm scale!
          const count = compareEngines.length;
          const maxTotalHeightMm = Math.max(
            ...compareEngines.map((c) => c.engine.strokeMm + c.engine.rodLengthMm + 55)
          );
          const availH = Math.max(180, height - 110);
          const availW = Math.max(200, width - 40);
          const pxPerMm = Math.min(availH / maxTotalHeightMm, (availW / count) / 145);

          const crankCenterY = height * 0.67;
          const slotW = width / count;

          compareEngines.forEach((entry, i) => {
            const cx = slotW * (i + 0.5);
            const tel = computeEngineTelemetry(entry.engine, masterDeg, rpm);
            const cyl = tel.cylinders[0];
            drawCylinderCutaway(
              ctx,
              cx,
              crankCenterY,
              pxPerMm,
              entry.engine,
              cyl,
              true,
              entry.label
            );

            // Live Piston Speed badge per compare column
            ctx.save();
            ctx.textAlign = 'center';
            ctx.font = '600 11px "JetBrains Mono", monospace';
            ctx.fillStyle = tel.isPistonSpeedWarning ? '#f87171' : '#e2e8f0';
            ctx.fillText(
              `MPS: ${tel.meanPistonSpeedMs.toFixed(1)} m/s${
                tel.meanPistonSpeedMs >= PISTON_SPEED_WARNING_MS ? ' ⚠' : ''
              }`,
              cx,
              24
            );
            ctx.font = '500 10px "JetBrains Mono", monospace';
            ctx.fillStyle = '#64748b';
            ctx.fillText(
              `B/S ${(entry.engine.boreMm / entry.engine.strokeMm).toFixed(2)} • ${entry.engine.compressionRatio}:1`,
              cx,
              40
            );
            ctx.restore();
          });
        } else {
          // Single Engine Mode (1, 2, or 4 cylinders)
          const tel = computeEngineTelemetry(engine, masterDeg, rpm);
          const count = tel.cylinders.length;
          const totalHeightMm = engine.strokeMm + engine.rodLengthMm + 55;
          const availH = Math.max(180, height - 105);
          const availW = Math.max(200, width - 60);
          const maxCylWidthMm = engine.boreMm + 38;
          const pxPerMm = Math.min(
            availH / totalHeightMm,
            availW / (count * maxCylWidthMm),
            2.1
          );

          const crankCenterY = height * 0.68;
          const spacing = Math.min(width / (count + 0.35), (engine.boreMm + 48) * pxPerMm * 1.15);
          const startX = width / 2 - ((count - 1) * spacing) / 2;

          tel.cylinders.forEach((cyl, i) => {
            const cx = startX + i * spacing;
            const header = count > 1 ? `CYL ${i + 1} (${engine.crankPinAnglesDeg[i]}°)` : undefined;
            drawCylinderCutaway(
              ctx,
              cx,
              crankCenterY,
              pxPerMm,
              engine,
              cyl,
              i === 0,
              header
            );
          });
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
  }, [engine, compareMode, compareEngines, masterCrankDegRef, rpmRef]);

  const getPointerAngle = (e: React.PointerEvent<HTMLCanvasElement>): number => {
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height * 0.68;
    return (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!manualMode) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      dragging: true,
      lastAngle: getPointerAngle(e),
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!manualMode || !dragStateRef.current.dragging) return;
    const angle = getPointerAngle(e);
    let delta = angle - dragStateRef.current.lastAngle;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    dragStateRef.current.lastAngle = angle;
    onManualCrankScrub(delta);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragStateRef.current.dragging) {
      dragStateRef.current.dragging = false;
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden rounded-lg border border-slate-800 bg-[#070a0f]"
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className={`block h-full w-full ${manualMode ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'}`}
      />
      {manualMode && (
        <div className="pointer-events-none absolute bottom-3 left-3 rounded border border-amber-500/40 bg-amber-950/70 px-2.5 py-1 font-mono-cad text-[11px] text-amber-200 backdrop-blur-xs">
          DRAG FLYWHEEL / CRANK TO SCRUB 0°–720°
        </div>
      )}
    </div>
  );
};
