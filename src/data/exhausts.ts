export interface ExhaustProfile {
  id: string;
  name: string;
  shortName: string;
  materialBadge: string;
  pipeLengthM: number;
  backpressure: number;
  catInstalled: boolean;
  lowPassHz: number;
  metallicRingGain: number;
  metallicRingHz: number;
  subBassBoostDb: number;
  subBassHz: number;
  distortionDrive: number;
  popProbability: number;
  torqueGainPct: number;
  lowEndDipPct: number;
  dbKillerSupported: boolean;
  baseDbaIdle: number;
  baseDbaRedline: number;
  dynoNote: string;
  accentColor: string;
}

export interface ResolvedExhaustAcoustics {
  baffleRemoved: boolean;
  pipeLengthM: number;
  delaySec: number;
  feedbackGain: number;
  backpressure: number;
  lowPassHz: number;
  metallicRingGain: number;
  metallicRingHz: number;
  subBassBoostDb: number;
  subBassHz: number;
  distortionDrive: number;
  popProbability: number;
  loudnessOffsetDb: number;
}

export const EXHAUST_PROFILES: readonly ExhaustProfile[] = [
  {
    id: 'stock-oem',
    name: 'Stock OEM (BS6 / Euro-5 Catalytic)',
    shortName: 'Stock BS6',
    materialBadge: 'Steel / Cat',
    pipeLengthM: 0.95,
    backpressure: 1.0,
    catInstalled: true,
    lowPassHz: 680,
    metallicRingGain: 0.05,
    metallicRingHz: 950,
    subBassBoostDb: 0,
    subBassHz: 150,
    distortionDrive: 0.12,
    popProbability: 0.04,
    torqueGainPct: 0,
    lowEndDipPct: 0,
    dbKillerSupported: false,
    baseDbaIdle: 74.0,
    baseDbaRedline: 85.5,
    dynoNote: 'Baseline OEM',
    accentColor: '#94a3b8',
  },
  {
    id: 'red-rooster',
    name: 'Red Rooster Performance (Free-Flow Classic)',
    shortName: 'Red Rooster',
    materialBadge: 'Brushed SS',
    pipeLengthM: 0.68,
    backpressure: 0.88,
    catInstalled: false,
    lowPassHz: 1450,
    metallicRingGain: 0.18,
    metallicRingHz: 980,
    subBassBoostDb: 6.5,
    subBassHz: 135,
    distortionDrive: 0.32,
    popProbability: 0.38,
    torqueGainPct: 1.8,
    lowEndDipPct: -0.4,
    dbKillerSupported: true,
    baseDbaIdle: 79.5,
    baseDbaRedline: 95.5,
    dynoNote: '+1.8% Mid/Top',
    accentColor: '#f59e0b',
  },
  {
    id: 'akrapovic-ti',
    name: 'Akrapovič Titanium Slip-On',
    shortName: 'Akrapovič Ti',
    materialBadge: 'Titanium',
    pipeLengthM: 0.46,
    backpressure: 0.86,
    catInstalled: false,
    lowPassHz: 2800,
    metallicRingGain: 0.55,
    metallicRingHz: 1150,
    subBassBoostDb: 3.5,
    subBassHz: 175,
    distortionDrive: 0.45,
    popProbability: 0.55,
    torqueGainPct: 2.8,
    lowEndDipPct: -0.7,
    dbKillerSupported: true,
    baseDbaIdle: 81.0,
    baseDbaRedline: 99.0,
    dynoNote: '+2.8% Top-End',
    accentColor: '#38bdf8',
  },
  {
    id: 'yoshimura-carbon',
    name: 'Yoshimura R-77 Carbon Sleeve',
    shortName: 'Yoshimura Carbon',
    materialBadge: 'Carbon Fibre',
    pipeLengthM: 0.52,
    backpressure: 0.87,
    catInstalled: false,
    lowPassHz: 2100,
    metallicRingGain: 0.22,
    metallicRingHz: 1020,
    subBassBoostDb: 4.8,
    subBassHz: 240,
    distortionDrive: 0.38,
    popProbability: 0.45,
    torqueGainPct: 2.5,
    lowEndDipPct: -0.5,
    dbKillerSupported: true,
    baseDbaIdle: 80.0,
    baseDbaRedline: 97.5,
    dynoNote: '+2.5% Punch',
    accentColor: '#a855f7',
  },
  {
    id: 'sc-project-crt',
    name: 'SC-Project CRT (MotoGP Titanium Shorty / Cat-Delete)',
    shortName: 'SC-Project CRT',
    materialBadge: 'Open Ti Mesh',
    pipeLengthM: 0.22,
    backpressure: 0.8,
    catInstalled: false,
    lowPassHz: 5200,
    metallicRingGain: 0.78,
    metallicRingHz: 1360,
    subBassBoostDb: 1.5,
    subBassHz: 195,
    distortionDrive: 0.75,
    popProbability: 0.88,
    torqueGainPct: 3.5,
    lowEndDipPct: -2.0,
    dbKillerSupported: false,
    baseDbaIdle: 87.5,
    baseDbaRedline: 109.5,
    dynoNote: '-2% Low / +3.5% Top',
    accentColor: '#ef4444',
  },
];

const HOT_EXHAUST_SPEED_OF_SOUND_MPS = 520;

export function resolveExhaustAcoustics(
  exhaust: ExhaustProfile,
  dbKillerInstalled: boolean,
): ResolvedExhaustAcoustics {
  const baffleRemoved = exhaust.dbKillerSupported && !dbKillerInstalled;
  const lowPassHz = baffleRemoved ? Math.min(8200, exhaust.lowPassHz * 1.45) : exhaust.lowPassHz;
  const loudnessOffsetDb = baffleRemoved ? 4.5 : 0;
  const popProbability = baffleRemoved
    ? Math.min(0.95, exhaust.popProbability * 1.32)
    : exhaust.popProbability;
  const backpressure = baffleRemoved
    ? Math.max(0.8, exhaust.backpressure - 0.03)
    : exhaust.backpressure;
  const distortionDrive = baffleRemoved
    ? Math.min(0.92, exhaust.distortionDrive * 1.18)
    : exhaust.distortionDrive;

  // Quarter-wave resonator delay: delaySec = (4 * pipeLengthM) / 520 m/s
  const delaySec = Math.max(0.0012, Math.min(0.045, (4 * exhaust.pipeLengthM) / HOT_EXHAUST_SPEED_OF_SOUND_MPS));
  const feedbackGain = exhaust.catInstalled
    ? 0.22
    : baffleRemoved
      ? 0.44
      : 0.36;

  return {
    baffleRemoved,
    pipeLengthM: exhaust.pipeLengthM,
    delaySec,
    feedbackGain,
    backpressure,
    lowPassHz,
    metallicRingGain: exhaust.metallicRingGain * (baffleRemoved ? 1.15 : 1.0),
    metallicRingHz: exhaust.metallicRingHz,
    subBassBoostDb: exhaust.subBassBoostDb + (baffleRemoved ? 1.2 : 0),
    subBassHz: exhaust.subBassHz,
    distortionDrive,
    popProbability,
    loudnessOffsetDb,
  };
}

export function computeExhaustTorqueMultiplier(
  exhaust: ExhaustProfile | undefined,
  rpm: number,
  redlineRpm: number,
): number {
  if (!exhaust) {
    return 1.0;
  }
  if (exhaust.torqueGainPct === 0 && exhaust.lowEndDipPct === 0) {
    return 1.0;
  }
  const safeRpm = Math.max(0, rpm);
  if (safeRpm < 2500) {
    // Low-end backpressure scavenging dip below 2,500 RPM
    const dipBlend = Math.max(0, Math.min(1, (2500 - safeRpm) / 1300));
    return 1 + (exhaust.lowEndDipPct / 100) * dipBlend;
  }
  // Progressive mid-to-top-end breathing gain
  const gainSpan = Math.max(1500, redlineRpm - 2500);
  const gainBlend = Math.max(0, Math.min(1, (safeRpm - 2500) / gainSpan));
  return 1 + (exhaust.torqueGainPct / 100) * Math.pow(gainBlend, 0.85);
}

export function computeSoundPressureDba(params: {
  exhaust: ExhaustProfile;
  dbKillerInstalled: boolean;
  rpm: number;
  idleRpm: number;
  redlineRpm: number;
  throttle: number;
  isRunning: boolean;
  isCranking: boolean;
  popActive: boolean;
}): number {
  const {
    exhaust,
    dbKillerInstalled,
    rpm,
    idleRpm,
    redlineRpm,
    throttle,
    isRunning,
    isCranking,
    popActive,
  } = params;

  if (isCranking) {
    return 66.5;
  }
  if (!isRunning || rpm < 120) {
    return 41.0; // Ambient workshop noise floor
  }

  const acoustics = resolveExhaustAcoustics(exhaust, dbKillerInstalled);
  const rpmFrac = Math.max(
    0,
    Math.min(1.12, (rpm - idleRpm * 0.7) / Math.max(1500, redlineRpm - idleRpm * 0.7)),
  );
  const baseLevel =
    exhaust.baseDbaIdle + (exhaust.baseDbaRedline - exhaust.baseDbaIdle) * Math.pow(rpmFrac, 0.78);
  const throttleBoost = Math.max(0, Math.min(1, throttle)) * 3.8;
  const popBoost = popActive ? 4.2 : 0;

  return Math.min(118.5, baseLevel + throttleBoost + acoustics.loudnessOffsetDb + popBoost);
}
