import { EnginePreset } from '../data/engines';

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

  // Locate interval containing x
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

export function computeWotTorqueNm(preset: EnginePreset, rpm: number): number {
  const safeRpm = Math.max(0, rpm);
  if (safeRpm <= 250) {
    return 0;
  }
  const anchors = getWotAnchorsForPreset(preset);
  return Math.max(0, evalHermiteSpline(anchors, safeRpm));
}

export function computeEngineBrakeTorqueNm(preset: EnginePreset, rpm: number): number {
  const safeRpm = Math.max(0, rpm);
  if (safeRpm <= 250) {
    return 0;
  }
  const peakTq = Math.max(15, preset.transmission.peakTorqueNm);
  const rpmNorm = Math.min(1.35, safeRpm / Math.max(3000, preset.maxRpm));
  return peakTq * (0.045 + 0.165 * rpmNorm);
}

/**
 * Blends smoothly between closed-throttle engine braking torque (-engineBrakeNm at 0% throttle)
 * and wide-open-throttle torque (+wotTorqueNm at 100% throttle).
 */
export function computeLiveTorqueNm(
  preset: EnginePreset,
  rpm: number,
  throttle: number,
): number {
  const safeRpm = Math.max(0, rpm);
  if (safeRpm <= 250) {
    return 0;
  }
  const t = Math.max(0, Math.min(1, throttle));
  const wotTq = computeWotTorqueNm(preset, safeRpm);
  const brakeTq = computeEngineBrakeTorqueNm(preset, safeRpm);
  const closedThrottleNet = -brakeTq;
  return closedThrottleNet + (wotTq - closedThrottleNet) * t;
}

export function sampleDynoCurve(
  preset: EnginePreset,
  rpmMin = 1000,
  rpmMax?: number,
  stepRpm = 100,
): DynoSample[] {
  const maxRpm = rpmMax ?? preset.redlineRpm;
  const startRpm = Math.max(500, Math.min(rpmMin, maxRpm - stepRpm));
  const samples: DynoSample[] = [];

  for (let r = startRpm; r <= maxRpm; r += stepRpm) {
    const wotTorqueNm = computeWotTorqueNm(preset, r);
    const powerPs = torqueToPowerPs(wotTorqueNm, r);
    const powerKw = powerPsToKw(powerPs);
    const engineBrakeNm = computeEngineBrakeTorqueNm(preset, r);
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
    const wotTorqueNm = computeWotTorqueNm(preset, maxRpm);
    const powerPs = torqueToPowerPs(wotTorqueNm, maxRpm);
    samples.push({
      rpm: maxRpm,
      wotTorqueNm,
      powerPs,
      powerKw: powerPsToKw(powerPs),
      engineBrakeNm: computeEngineBrakeTorqueNm(preset, maxRpm),
    });
  }

  return samples;
}

export function computeDynoPeaks(preset: EnginePreset): DynoPeakInfo {
  const samples = sampleDynoCurve(preset, 1000, preset.redlineRpm, 50);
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
