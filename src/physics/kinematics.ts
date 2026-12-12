import type { EngineSpec } from '../data/engines';

export const GRAVITY_MS2 = 9.80665;
export const PISTON_SPEED_WARNING_MS = 21.0;

export type FourStrokePhase = 'power' | 'exhaust' | 'intake' | 'compression';

export interface CylinderKinematics {
  cylinderIndex: number;
  /** Cycle angle in [0, 720) degrees where 0° = TDC Combustion */
  cycleAngleDeg: number;
  /** Crank angle in [0, 360) radians for slider-crank geometry */
  crankRad: number;
  /** Exact slider-crank position x(θ) from crank center in mm */
  pistonPinFromCrankMm: number;
  /** Piston displacement down from TDC in mm (0 = TDC, stroke = BDC) */
  displacementFromTdcMm: number;
  /** Instantaneous piston velocity in m/s (positive = moving toward TDC, negative = toward BDC) */
  velocityMs: number;
  /** Instantaneous piston acceleration in m/s^2 */
  accelerationMs2: number;
  /** Primary harmonic acceleration in m/s^2 */
  primaryAccelMs2: number;
  /** Secondary harmonic acceleration in m/s^2 */
  secondaryAccelMs2: number;
  /** Instantaneous G-force magnitude */
  gForce: number;
  /** Current 4-stroke phase */
  phase: FourStrokePhase;
  /** Normalized intake valve lift [0, 1] */
  intakeValveLift: number;
  /** Normalized exhaust valve lift [0, 1] */
  exhaustValveLift: number;
  /** Combustion flash intensity [0, 1] */
  combustionIntensity: number;
  /** Normalized cylinder pressure [0, 1] for visual gas shading */
  cylinderPressureNorm: number;
}

export interface EngineTelemetry {
  rpm: number;
  omegaRadS: number;
  meanPistonSpeedMs: number;
  isPistonSpeedWarning: boolean;
  peakPistonGForce: number;
  firingFrequencyHz: number;
  masterCrankDeg: number;
  cylinders: CylinderKinematics[];
}

/**
 * Exact slider-crank displacement from crank center:
 * x(θ) = r * cos(θ) + sqrt(l² - r² * sin²(θ))
 */
export function computePistonPositionMm(
  thetaRad: number,
  crankRadiusMm: number,
  rodLengthMm: number
): number {
  const sinT = Math.sin(thetaRad);
  const cosT = Math.cos(thetaRad);
  const underRoot = Math.max(0.0001, rodLengthMm * rodLengthMm - crankRadiusMm * crankRadiusMm * sinT * sinT);
  return crankRadiusMm * cosT + Math.sqrt(underRoot);
}

/**
 * Exact instantaneous piston velocity (m/s) and acceleration (m/s^2),
 * decomposed into primary and secondary components.
 */
export function computePistonDerivatives(
  thetaRad: number,
  omegaRadS: number,
  crankRadiusMm: number,
  rodLengthMm: number
): {
  velocityMs: number;
  accelerationMs2: number;
  primaryAccelMs2: number;
  secondaryAccelMs2: number;
} {
  const r = crankRadiusMm;
  const l = rodLengthMm;
  const s = Math.sin(thetaRad);
  const c = Math.cos(thetaRad);
  const r2 = r * r;
  const q2 = Math.max(0.0001, l * l - r2 * s * s);
  const q = Math.sqrt(q2);

  // dx/dθ in mm/rad
  const dxdTheta = -r * s - (r2 * s * c) / q;

  // d²x/dθ² in mm/rad²
  const d2xdTheta2 = -r * c - (r2 * ((c * c - s * s) * q2 + r2 * s * s * c * c)) / (q2 * q);

  const velocityMs = (omegaRadS * dxdTheta) / 1000;
  const accelerationMs2 = (omegaRadS * omegaRadS * d2xdTheta2) / 1000;
  const primaryAccelMs2 = (-omegaRadS * omegaRadS * r * c) / 1000;
  const secondaryAccelMs2 = accelerationMs2 - primaryAccelMs2;

  return {
    velocityMs,
    accelerationMs2,
    primaryAccelMs2,
    secondaryAccelMs2,
  };
}

/**
 * Mean Piston Speed in m/s: 2 * (stroke_m) * (rpm / 60)
 */
export function computeMeanPistonSpeedMs(strokeMm: number, rpm: number): number {
  return 2 * (strokeMm / 1000) * (rpm / 60);
}

/**
 * Peak piston acceleration (at TDC, θ = 0) in G-forces for a given RPM.
 */
export function computePeakPistonGForce(
  rpm: number,
  strokeMm: number,
  rodLengthMm: number
): number {
  const omega = (rpm * Math.PI) / 30;
  const r = strokeMm / 2;
  const { accelerationMs2 } = computePistonDerivatives(0, omega, r, rodLengthMm);
  return Math.abs(accelerationMs2) / GRAVITY_MS2;
}

/**
 * Primary firing frequency in Hz: (RPM / 60) * (cylinders / 2) for 4-stroke engines.
 */
export function computeFiringFrequencyHz(rpm: number, cylinders: number): number {
  return (rpm / 60) * (cylinders / 2);
}

export function normalizeDeg720(deg: number): number {
  const m = deg % 720;
  return m < 0 ? m + 720 : m;
}

export function getFourStrokePhase(cycleAngleDeg: number): FourStrokePhase {
  const a = normalizeDeg720(cycleAngleDeg);
  if (a < 180) return 'power';
  if (a < 360) return 'exhaust';
  if (a < 540) return 'intake';
  return 'compression';
}

function smoothValveLift(angleDeg: number, openDeg: number, closeDeg: number): number {
  const span = closeDeg - openDeg;
  if (angleDeg < openDeg || angleDeg > closeDeg || span <= 0) return 0;
  const t = (angleDeg - openDeg) / span;
  return Math.sin(t * Math.PI) ** 1.3;
}

/**
 * Compute full kinematics for all cylinders at a given master crank angle (0..720°) and RPM.
 */
export function computeEngineTelemetry(
  engine: EngineSpec,
  masterCrankDeg: number,
  rpm: number
): EngineTelemetry {
  const omegaRadS = (rpm * Math.PI) / 30;
  const r = engine.strokeMm / 2;
  const l = engine.rodLengthMm;
  const maxPos = r + l;

  const cylinders: CylinderKinematics[] = engine.firingOffsetsDeg.map((offsetDeg, idx) => {
    const cycleAngleDeg = normalizeDeg720(masterCrankDeg - offsetDeg);
    const crankRad = (cycleAngleDeg * Math.PI) / 180;
    const pistonPinFromCrankMm = computePistonPositionMm(crankRad, r, l);
    const displacementFromTdcMm = Math.max(0, maxPos - pistonPinFromCrankMm);
    const { velocityMs, accelerationMs2, primaryAccelMs2, secondaryAccelMs2 } =
      computePistonDerivatives(crankRad, omegaRadS, r, l);

    const gForce = Math.abs(accelerationMs2) / GRAVITY_MS2;
    const phase = getFourStrokePhase(cycleAngleDeg);

    // Exhaust Valve Opens ~135° ATDC Power, closes ~370° (10° ATDC Intake overlap)
    const exhaustValveLift = smoothValveLift(cycleAngleDeg, 135, 370);
    // Intake Valve Opens ~350° (10° BTDC Intake), closes ~575° (35° ABDC Compression)
    const intakeValveLift = smoothValveLift(cycleAngleDeg, 350, 575);

    // Combustion flash peaks right after TDC (0°..48°)
    let combustionIntensity = 0;
    if (cycleAngleDeg >= 0 && cycleAngleDeg <= 55) {
      combustionIntensity = Math.exp(-cycleAngleDeg / 16) * (1 - cycleAngleDeg / 55);
    } else if (cycleAngleDeg >= 712) {
      // Spark ignition advance ~8° BTDC
      combustionIntensity = ((cycleAngleDeg - 712) / 8) * 0.4;
    }

    // Approximate normalized cylinder pressure for visual shading
    let cylinderPressureNorm = 0.08;
    if (phase === 'compression') {
      const compProgress = (cycleAngleDeg - 540) / 180;
      cylinderPressureNorm = 0.1 + 0.45 * compProgress * compProgress;
    } else if (phase === 'power') {
      cylinderPressureNorm = 0.12 + 0.88 * Math.exp(-cycleAngleDeg / 38);
    } else if (phase === 'exhaust') {
      cylinderPressureNorm = 0.14 * (1 - (cycleAngleDeg - 180) / 180) + 0.04;
    } else {
      // Intake vacuum
      cylinderPressureNorm = 0.03;
    }

    return {
      cylinderIndex: idx,
      cycleAngleDeg,
      crankRad,
      pistonPinFromCrankMm,
      displacementFromTdcMm,
      velocityMs,
      accelerationMs2,
      primaryAccelMs2,
      secondaryAccelMs2,
      gForce,
      phase,
      intakeValveLift,
      exhaustValveLift,
      combustionIntensity,
      cylinderPressureNorm,
    };
  });

  const meanPistonSpeedMs = computeMeanPistonSpeedMs(engine.strokeMm, rpm);
  const peakPistonGForce = computePeakPistonGForce(rpm, engine.strokeMm, engine.rodLengthMm);
  const firingFrequencyHz = computeFiringFrequencyHz(rpm, engine.cylinders);

  return {
    rpm,
    omegaRadS,
    meanPistonSpeedMs,
    isPistonSpeedWarning: meanPistonSpeedMs >= PISTON_SPEED_WARNING_MS,
    peakPistonGForce,
    firingFrequencyHz,
    masterCrankDeg: normalizeDeg720(masterCrankDeg),
    cylinders,
  };
}

/**
 * Step RPM dynamics using rotational inertia:
 * dω/dt = (τ_throttle - τ_friction) / J_flywheel
 */
export function stepEngineRpm(
  currentRpm: number,
  throttle: number, // 0..1
  engine: EngineSpec,
  dtSec: number,
  limiterCutRef: { cutTimer: number }
): number {
  const clampedDt = Math.min(dtSec, 0.05);
  const omega = (currentRpm * Math.PI) / 30;
  const idleOmega = (engine.idleRpm * Math.PI) / 30;
  const limiterOmega = (engine.limiterRpm * Math.PI) / 30;

  // Rev limiter fuel/spark cut hysteresis
  if (omega >= limiterOmega) {
    limiterCutRef.cutTimer = 0.045;
  } else if (limiterCutRef.cutTimer > 0) {
    limiterCutRef.cutTimer = Math.max(0, limiterCutRef.cutTimer - clampedDt);
  }

  const effectiveThrottle = limiterCutRef.cutTimer > 0 ? 0 : throttle;

  // Scale torque so unloaded free-revving response feels authentic
  // Friction + pumping losses grow with RPM and closed-throttle vacuum braking
  const rpmRatio = currentRpm / engine.redlineRpm;
  const baseDragTorque = 0.8 + 2.4 * rpmRatio + 3.2 * rpmRatio * rpmRatio;
  const engineBrakingTorque = (1 - effectiveThrottle) * (1.2 + 4.8 * rpmRatio);
  const tauFriction = baseDragTorque + engineBrakingTorque;

  // Idle Air Control Valve (IACV) maintains idle smoothly
  const idleError = Math.max(0, (idleOmega - omega) / idleOmega);
  const iacvTorque = idleError * 14.0;

  // Indicated throttle torque (scaled down for free-rev dyno feel without vehicle load)
  const torqueBand = 0.55 + 0.45 * Math.sin(Math.min(1, rpmRatio) * Math.PI * 0.85);
  const tauThrottle = effectiveThrottle * engine.peakTorqueNm * 0.42 * torqueBand + iacvTorque;

  const dOmegaDt = (tauThrottle - tauFriction) / engine.flywheelInertia;
  const nextOmega = Math.max(idleOmega * 0.65, omega + dOmegaDt * clampedDt);
  const nextRpm = (nextOmega * 30) / Math.PI;

  return Math.min(engine.limiterRpm + 250, Math.max(400, nextRpm));
}
