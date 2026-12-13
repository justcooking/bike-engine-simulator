import type { EnginePreset } from '../data/engines';
import { computeExhaustTorqueMultiplier, type ExhaustProfile } from '../data/exhausts';

export interface DynoAnchorPoint {
  rpm: number;
  torqueNm: number;
}

export interface DynoPeakInfo {
  torqueNm: number;
  torqueRpm: number;
  powerPs: number;
  powerKw: number;
  powerRpm: number;
}

export interface DynoSample {
  rpm: number;
  wotTorqueNm: number;
  powerPs: number;
  powerKw: number;
  engineBrakeNm: number;
}

const POWER_CONSTANT_PS = 7023.5;
const PS_TO_KW = 0.7355;

export function torqueToPowerPs(torqueNm: number, rpm: number): number {
  return (torqueNm * Math.max(0, rpm)) / POWER_CONSTANT_PS;
}

export function powerPsToKw(powerPs: number): number {
  return powerPs * PS_TO_KW;
}

export function parseCompressionRatio(compressionRatio: string): number {
  const match = compressionRatio.match(/(\d+(\.\d+)?)/);
  if (!match) {
    return 10.0;
  }
  const parsed = Number.parseFloat(match[1]);
  return Number.isFinite(parsed) && parsed > 5 ? parsed : 10.0;
}

export function getWotAnchorsForPreset(preset: EnginePreset): DynoAnchorPoint[] {
  switch (preset.id) {
    case 'cb350-single':
      return [
        { rpm: 800, torqueNm: 18.0 },
        { rpm: 1300, torqueNm: 21.5 },
        { rpm: 3000, torqueNm: 30.0 },
        { rpm: 4500, torqueNm: 28.6 },
        { rpm: 5500, torqueNm: 26.9 },
        { rpm: 6000, torqueNm: 23.5 },
        { rpm: preset.maxRpm, torqueNm: 18.0 },
      ];
    case 'ronin-225-single':
      return [
        { rpm: 800, torqueNm: 11.5 },
        { rpm: 1300, torqueNm: 14.5 },
        { rpm: 3750, torqueNm: 19.93 },
        { rpm: 5800, torqueNm: 19.3 },
        { rpm: 7750, torqueNm: 18.49 },
        { rpm: 8200, torqueNm: 16.8 },
        { rpm: preset.maxRpm, torqueNm: 13.5 },
      ];
    case 'duke-390-single':
      return [
        { rpm: 1000, torqueNm: 15.5 },
        { rpm: 1500, torqueNm: 19.5 },
        { rpm: 4200, torqueNm: 28.5 },
        { rpm: 6500, torqueNm: 39.0 },
        { rpm: 8500, torqueNm: 38.0 },
        { rpm: 10500, torqueNm: 29.8 },
        { rpm: preset.maxRpm, torqueNm: 24.5 },
      ];
    case 'interceptor-650-twin':
      return [
        { rpm: 800, torqueNm: 32.0 },
        { rpm: 1300, torqueNm: 38.5 },
        { rpm: 3200, torqueNm: 49.5 },
        { rpm: 5150, torqueNm: 52.3 },
        { rpm: 6200, torqueNm: 50.4 },
        { rpm: 7150, torqueNm: 46.8 },
        { rpm: 7500, torqueNm: 43.5 },
        { rpm: preset.maxRpm, torqueNm: 37.0 },
      ];
    case 'z900-inline4':
      return [
        { rpm: 900, torqueNm: 54.0 },
        { rpm: 1300, torqueNm: 66.0 },
        { rpm: 4500, torqueNm: 79.0 },
        { rpm: 7700, torqueNm: 98.6 },
        { rpm: 9500, torqueNm: 92.4 },
        { rpm: 11000, torqueNm: 76.0 },
        { rpm: preset.maxRpm, torqueNm: 64.0 },
      ];
    default: {
      const peakTq = preset.transmission.peakTorqueNm;
      const peakRpm = preset.transmission.peakTorqueRpm;
      const powerRpm = Math.min(preset.redlineRpm, Math.round(peakRpm * 1.32));
      const tqAtPower = peakTq * 0.92;
      return [
        { rpm: 900, torqueNm: peakTq * 0.62 },
        { rpm: preset.idleRpm, torqueNm: peakTq * 0.72 },
        { rpm: peakRpm, torqueNm: peakTq },
        { rpm: powerRpm, torqueNm: tqAtPower },
        { rpm: preset.redlineRpm, torqueNm: tqAtPower * 0.82 },
        { rpm: preset.maxRpm, torqueNm: tqAtPower * 0.68 },
      ];
    }
  }
}

function sortAndDedupeAnchors(anchors: DynoAnchorPoint[]): DynoAnchorPoint[] {
  const sorted = [...anchors].sort((a, b) => a.rpm - b.rpm);
  const result: DynoAnchorPoint[] = [];
  for (const pt of sorted) {
    const prev = result[result.length - 1];
    if (prev && Math.abs(prev.rpm - pt.rpm) < 1e-6) {
      result[result.length - 1] = pt;
    } else {
      result.push(pt);
    }
  }
  return result;
}

/**
 * Piecewise Cubic Hermite Interpolating Polynomial (Fritsch-Carlson shape-preserving slopes)
 * so anchored OEM torque points are hit cleanly without artificial spline overshoot.
 */
export function evalHermiteSpline(anchors: DynoAnchorPoint[], x: number): number {
  const pts = sortAndDedupeAnchors(anchors);
  if (pts.length === 0) {
    return 0;
  }
  if (pts.length === 1 || x <= pts[0].rpm) {
    return pts[0].torqueNm;
  }
  const last = pts[pts.length - 1];
  if (x >= last.rpm) {
    return last.torqueNm;
  }

  const n = pts.length;
  const h: number[] = new Array(n - 1);
  const delta: number[] = new Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    h[i] = Math.max(1e-6, pts[i + 1].rpm - pts[i].rpm);
    delta[i] = (pts[i + 1].torqueNm - pts[i].torqueNm) / h[i];
  }

  const m: number[] = new Array(n).fill(0);
  m[0] = delta[0];
  m[n - 1] = delta[n - 2];

  for (let i = 1; i < n - 1; i++) {
    if (delta[i - 1] * delta[i] <= 0) {
      m[i] = 0;
    } else {
      const w1 = 2 * h[i] + h[i - 1];
      const w2 = h[i] + 2 * h[i - 1];
      m[i] = (w1 + w2) / (w1 / delta[i - 1] + w2 / delta[i]);
    }
  }

  let idx = 0;
  for (let i = 0; i < n - 1; i++) {
    if (x >= pts[i].rpm && x <= pts[i + 1].rpm) {
      idx = i;
      break;
    }
  }

  const x0 = pts[idx].rpm;
  const x1 = pts[idx + 1].rpm;
  const span = Math.max(1e-6, x1 - x0);
  const t = (x - x0) / span;
  const t2 = t * t;
  const t3 = t2 * t;

  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;

  return (
    h00 * pts[idx].torqueNm +
    h10 * span * m[idx] +
    h01 * pts[idx + 1].torqueNm +
    h11 * span * m[idx + 1]
  );
}

export function computeWotTorqueNm(
  preset: EnginePreset,
  rpm: number,
  exhaust?: ExhaustProfile,
): number {
  const safeRpm = Math.max(0, rpm);
  if (safeRpm <= 250) {
    return 0;
  }
  const anchors = getWotAnchorsForPreset(preset);
  const baseWot = Math.max(0, evalHermiteSpline(anchors, safeRpm));
  const exhaustMult = computeExhaustTorqueMultiplier(exhaust, safeRpm, preset.redlineRpm);
  return baseWot * exhaustMult;
}

/**
 * Physically scaled closed-throttle pumping & mechanical friction braking torque (positive magnitude in Nm).
 * Scales by displacement (cc), compression ratio, cylinder count pumping smoothness, and exhaust backpressure.
 */
export function computeEngineBrakeTorqueNm(
  preset: EnginePreset,
  rpm: number,
  exhaustBackpressure = 1.0,
): number {
  const safeRpm = Math.max(0, rpm);
  if (safeRpm <= 250) {
    return 0;
  }

  const displacementFactor = preset.displacementCc / 350;
  const compressionRatio = parseCompressionRatio(preset.compressionRatio);
  // High-compression singles (e.g., KTM 390 12.6:1) generate sharper decompression drag
  const compressionFactor = Math.pow(compressionRatio / 9.5, 1.32);
  // Multi-cylinder engines spread pumping pulses smoother per cc than large singles
  const cylinderFactor =
    preset.cylinderCount === 1 ? 1.2 : preset.cylinderCount === 2 ? 0.95 : 0.78;
  const bpFactor = Math.max(0.75, Math.min(1.15, exhaustBackpressure));

  const rpmAboveIdle = Math.max(0, safeRpm - preset.idleRpm * 0.75);
  const rpmSpan = Math.max(2500, preset.redlineRpm - preset.idleRpm * 0.75);
  const rpmNorm = Math.min(1.3, rpmAboveIdle / rpmSpan);

  // Base pumping + quadratic friction term at high piston speeds
  const baseBrakeNm = 8.4 * displacementFactor * compressionFactor * cylinderFactor * bpFactor;
  return baseBrakeNm * (0.32 + 0.95 * rpmNorm + 0.35 * rpmNorm * rpmNorm);
}

/**
 * Blends smoothly between closed-throttle engine braking torque (-engineBrakeNm at 0% throttle)
 * and wide-open-throttle torque (+wotTorqueNm at 100% throttle).
 */
export function computeLiveTorqueNm(
  preset: EnginePreset,
  rpm: number,
  throttle: number,
  exhaust?: ExhaustProfile,
  exhaustBackpressure?: number,
): number {
  const safeRpm = Math.max(0, rpm);
  if (safeRpm <= 250) {
    return 0;
  }
  const t = Math.max(0, Math.min(1, throttle));
  const wotTq = computeWotTorqueNm(preset, safeRpm, exhaust);
  const bp = exhaustBackpressure ?? exhaust?.backpressure ?? 1.0;
  const brakeTq = computeEngineBrakeTorqueNm(preset, safeRpm, bp);
  const closedThrottleNet = -brakeTq;
  return closedThrottleNet + (wotTq - closedThrottleNet) * t;
}

export function sampleDynoCurve(
  preset: EnginePreset,
  rpmMin = 1000,
  rpmMax?: number,
  stepRpm = 100,
  exhaust?: ExhaustProfile,
): DynoSample[] {
  const maxRpm = rpmMax ?? preset.redlineRpm;
  const startRpm = Math.max(500, Math.min(rpmMin, maxRpm - stepRpm));
  const samples: DynoSample[] = [];
  const bp = exhaust?.backpressure ?? 1.0;

  for (let r = startRpm; r <= maxRpm; r += stepRpm) {
    const wotTorqueNm = computeWotTorqueNm(preset, r, exhaust);
    const powerPs = torqueToPowerPs(wotTorqueNm, r);
    const powerKw = powerPsToKw(powerPs);
    const engineBrakeNm = computeEngineBrakeTorqueNm(preset, r, bp);
    samples.push({
      rpm: r,
      wotTorqueNm,
      powerPs,
      powerKw,
      engineBrakeNm,
    });
  }

  const lastSample = samples[samples.length - 1];
  if (!lastSample || lastSample.rpm < maxRpm) {
    const wotTorqueNm = computeWotTorqueNm(preset, maxRpm, exhaust);
    const powerPs = torqueToPowerPs(wotTorqueNm, maxRpm);
    samples.push({
      rpm: maxRpm,
      wotTorqueNm,
      powerPs,
      powerKw: powerPsToKw(powerPs),
      engineBrakeNm: computeEngineBrakeTorqueNm(preset, maxRpm, bp),
    });
  }

  return samples;
}

export function computeDynoPeaks(
  preset: EnginePreset,
  exhaust?: ExhaustProfile,
): DynoPeakInfo {
  const samples = sampleDynoCurve(preset, 1000, preset.redlineRpm, 50, exhaust);
  let torqueNm = -1;
  let torqueRpm = preset.transmission.peakTorqueRpm;
  let powerPs = -1;
  let powerRpm = preset.redlineRpm;

  for (const s of samples) {
    if (s.wotTorqueNm > torqueNm) {
      torqueNm = s.wotTorqueNm;
      torqueRpm = s.rpm;
    }
    if (s.powerPs > powerPs) {
      powerPs = s.powerPs;
      powerRpm = s.rpm;
    }
  }

  const finalTorqueNm = torqueNm < 0 ? 0 : torqueNm;
  const finalPowerPs = powerPs < 0 ? 0 : powerPs;

  return {
    torqueNm: finalTorqueNm,
    torqueRpm,
    powerPs: finalPowerPs,
    powerKw: powerPsToKw(finalPowerPs),
    powerRpm,
  };
}
