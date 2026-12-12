import type { EnginePreset } from '../data/engines';

export type EngineHealthState =
  | 'OPTIMAL'
  | 'BUZZY / HIGH-PISTON-SPEED'
  | 'LUGGING / DETONATION RISK'
  | 'CRITICAL REDLINE';

export interface MechanicalStressInput {
  preset: EnginePreset;
  rpm: number;
  throttle: number;
  gearIndex: number;
  inclinePct: number;
  speedKph: number;
  isStalled: boolean;
}

export interface MechanicalStressReport {
  pistonSpeedMps: number;
  pistonShearStressPct: number; // 0..100
  peakPistonGs: number;
  rodTensileStressPct: number; // 0..100
  luggingIndexPct: number; // 0..100
  healthState: EngineHealthState;
  summaryNote: string;
}

function clamp100(val: number): number {
  return Math.max(0, Math.min(100, val));
}

export function computePistonSpeedMps(strokeMm: number, rpm: number): number {
  const strokeM = Math.max(0.01, strokeMm / 1000);
  const safeRpm = Math.max(0, rpm);
  return 2 * strokeM * (safeRpm / 60);
}

export function computePeakPistonGs(
  strokeMm: number,
  rodLengthMm: number | undefined,
  rpm: number,
): number {
  const strokeM = Math.max(0.01, strokeMm / 1000);
  const crankRadiusM = strokeM / 2;
  const rodLengthM = Math.max(crankRadiusM * 2.2, (rodLengthMm ?? strokeMm * 1.8) / 1000);
  const omega = (2 * Math.PI * Math.max(0, rpm)) / 60;
  const lambda = crankRadiusM / rodLengthM;
  const accelMps2 = crankRadiusM * omega * omega * (1 + lambda);
  return accelMps2 / 9.81;
}

export function evaluateMechanicalStress(input: MechanicalStressInput): MechanicalStressReport {
  const { preset, rpm, throttle, gearIndex, inclinePct, speedKph, isStalled } = input;

  const pistonSpeedMps = computePistonSpeedMps(preset.strokeMm, rpm);
  const peakPistonGs = computePeakPistonGs(preset.strokeMm, preset.rodLengthMm, rpm);

  // Piston-speed shear stress mapping: 14 m/s -> 50%, 18 m/s -> 80%, 21+ m/s -> 100%
  let pistonShearStressPct: number;
  if (pistonSpeedMps <= 14) {
    pistonShearStressPct = (pistonSpeedMps / 14) * 50;
  } else if (pistonSpeedMps <= 18) {
    pistonShearStressPct = 50 + ((pistonSpeedMps - 14) / 4) * 30;
  } else {
    pistonShearStressPct = 80 + ((pistonSpeedMps - 18) / 3) * 20;
  }
  pistonShearStressPct = clamp100(pistonShearStressPct);

  // Con-rod inertial tensile stress scales quadratically with RPM / G-load
  // Typical G range ~0 to ~4,500G+
  const gRatio = peakPistonGs / 3800;
  const rodTensileStressPct = clamp100(Math.pow(Math.max(0, gRatio), 1.35) * 85);

  // Low-RPM lugging / detonation risk
  let luggingIndexPct = 0;
  const lugThreshold = preset.transmission.lugRpmThreshold;
  const inGear = gearIndex >= 2;
  const throttleFactor = clamp100(((throttle - 0.35) / 0.65) * 100) / 100;

  if (!isStalled && inGear && rpm < lugThreshold && throttle > 0.35) {
    const deficitRatio = clamp100(((lugThreshold - rpm) / Math.max(400, lugThreshold * 0.45)) * 100) / 100;
    const gearWeight = clamp100(((gearIndex - 1) / Math.max(1, preset.transmission.gears.length - 1)) * 100) / 100;
    const inclineBoost = 1 + clamp100((inclinePct / 12) * 100) / 100 * 0.45;
    const lowSpeedPenalty = speedKph < 45 ? 1.15 : 1.0;

    luggingIndexPct = clamp100(
      (28 + deficitRatio * 55 + gearWeight * 22) * throttleFactor * inclineBoost * lowSpeedPenalty,
    );
  }

  let healthState: EngineHealthState = 'OPTIMAL';
  let summaryNote = 'Smooth combustion & mechanical margins within normal operating envelope.';

  if (rpm >= preset.redlineRpm * 0.98 || pistonShearStressPct >= 92 || rodTensileStressPct >= 92) {
    healthState = 'CRITICAL REDLINE';
    summaryNote = 'Near redline / extreme inertial & shear loads. Upshift or ease throttle.';
  } else if (luggingIndexPct >= 45) {
    healthState = 'LUGGING / DETONATION RISK';
    summaryNote =
      gearIndex >= 4 && speedKph < 45
        ? `Tall gear (${gearIndex}) at ${speedKph.toFixed(0)} km/h below ${lugThreshold} RPM — downshift to prevent knock.`
        : `High throttle below ${lugThreshold} RPM lugging threshold — downshift for clean pull.`;
  } else if (pistonShearStressPct >= 62 || rodTensileStressPct >= 65) {
    healthState = 'BUZZY / HIGH-PISTON-SPEED';
    summaryNote = `Elevated mean piston speed (${pistonSpeedMps.toFixed(1)} m/s) & rod inertia (${Math.round(peakPistonGs).toLocaleString()}G).`;
  }

  return {
    pistonSpeedMps,
    pistonShearStressPct,
    peakPistonGs,
    rodTensileStressPct,
    luggingIndexPct,
    healthState,
    summaryNote,
  };
}
