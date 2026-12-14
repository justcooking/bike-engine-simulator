export type RevLimiterStyle =
  | 'single'
  | 'single-fast'
  | 'twin-alt'
  | 'inline4-rolling';

export interface RevLimiterConfig {
  softCutRpm: number;
  hardCutRpm: number;
  hysteresisRpm: number;
  style: RevLimiterStyle;
}

export interface EngineTransmissionSpec {
  primaryRatio: number;
  gears: readonly number[];
  frontSprocketTeeth: number;
  rearSprocketTeeth: number;
  hasSlipperClutch: boolean;
  hasGTT: boolean;
  lugRpmThreshold: number;
  peakTorqueNm: number;
  peakTorqueRpm: number;
  flywheelInertiaKgM2?: number;
  maxClutchTorqueNm?: number;
}

export interface EngineChassisSpec {
  tireCircumferenceM: number;
  massKg: number;
  dragAreaM2?: number;
  rollingResistanceCoeff?: number;
}

export interface EnginePreset {
  id: string;
  name: string;
  shortName: string;
  configuration: string;
  displacementCc: number;
  boreMm: number;
  strokeMm: number;
  rodLengthMm?: number;
  compressionRatio: string;
  firingOrder: string;
  crankPinDegrees: number[];
  firingAnglesDeg: number[];
  idleRpm: number;
  redlineRpm: number;
  maxRpm: number;
  exhaustToneHz: number;
  cylinderCount: number;
  strokeCycles: 2 | 4;
  accentColor: string;
  description: string;
  revLimiter: RevLimiterConfig;
  transmission: EngineTransmissionSpec;
  chassis: EngineChassisSpec;
}

export const ENGINE_PRESETS: EnginePreset[] = [
  {
    id: 'cb350-single',
    name: "Honda H'ness CB350 (Tall 5-Speed)",
    shortName: "H'ness CB350",
    configuration: 'Air-Cooled SOHC 4-Valve Single',
    displacementCc: 348.36,
    boreMm: 70.0,
    strokeMm: 90.5,
    rodLengthMm: 158.0,
    compressionRatio: '9.5:1',
    firingOrder: 'CYL 1 (Every 720°)',
    crankPinDegrees: [0],
    firingAnglesDeg: [0],
    idleRpm: 1200,
    redlineRpm: 6500,
    maxRpm: 7200,
    exhaustToneHz: 42,
    cylinderCount: 1,
    strokeCycles: 4,
    accentColor: '#f59e0b',
    description:
      'Long-stroke 348cc single with tall overdrive gearing for relaxed highway cruising, paired with a heavy flywheel pulse.',
    revLimiter: {
      softCutRpm: 5750,
      hardCutRpm: 5950,
      hysteresisRpm: 190,
      style: 'single',
    },
    transmission: {
      primaryRatio: 2.095,
      gears: [3.071, 1.947, 1.407, 1.1, 0.9],
      frontSprocketTeeth: 14,
      rearSprocketTeeth: 35,
      hasSlipperClutch: true,
      hasGTT: false,
      lugRpmThreshold: 2150,
      peakTorqueNm: 30.0,
      peakTorqueRpm: 3000,
      flywheelInertiaKgM2: 0.24,
      maxClutchTorqueNm: 78,
    },
    chassis: {
      tireCircumferenceM: 2.01,
      massKg: 255,
      dragAreaM2: 0.44,
      rollingResistanceCoeff: 0.016,
    },
  },
  {
    id: 'ronin-225-single',
    name: 'TVS Ronin 225 (Short City 5-Speed + GTT)',
    shortName: 'Ronin 225',
    configuration: 'Oil-Cooled SOHC 4-Valve Single',
    displacementCc: 225.9,
    boreMm: 66.0,
    strokeMm: 66.0,
    rodLengthMm: 118.0,
    compressionRatio: '9.7:1',
    firingOrder: 'CYL 1 (Every 720°)',
    crankPinDegrees: [0],
    firingAnglesDeg: [0],
    idleRpm: 1350,
    redlineRpm: 8500,
    maxRpm: 9200,
    exhaustToneHz: 54,
    cylinderCount: 1,
    strokeCycles: 4,
    accentColor: '#10b981',
    description:
      'Square 66x66mm city-tuned single with short sprockets and Glide Through Technology (GTT) low-speed anti-stall assist.',
    revLimiter: {
      softCutRpm: 8250,
      hardCutRpm: 8550,
      hysteresisRpm: 170,
      style: 'single',
    },
    transmission: {
      primaryRatio: 2.818,
      gears: [2.917, 1.857, 1.333, 1.05, 0.88],
      frontSprocketTeeth: 13,
      rearSprocketTeeth: 42,
      hasSlipperClutch: true,
      hasGTT: true,
      lugRpmThreshold: 1850,
      peakTorqueNm: 19.93,
      peakTorqueRpm: 3750,
      flywheelInertiaKgM2: 0.14,
      maxClutchTorqueNm: 56,
    },
    chassis: {
      tireCircumferenceM: 1.93,
      massKg: 235,
      dragAreaM2: 0.39,
      rollingResistanceCoeff: 0.015,
    },
  },
  {
    id: 'duke-390-single',
    name: 'KTM 390 Duke (Close-Ratio 6-Speed)',
    shortName: '390 Duke',
    configuration: 'Liquid-Cooled DOHC 4-Valve Single',
    displacementCc: 398.6,
    boreMm: 89.0,
    strokeMm: 64.0,
    rodLengthMm: 116.0,
    compressionRatio: '12.6:1',
    firingOrder: 'CYL 1 (Every 720°)',
    crankPinDegrees: [0],
    firingAnglesDeg: [0],
    idleRpm: 1500,
    redlineRpm: 10000,
    maxRpm: 10500,
    exhaustToneHz: 72,
    cylinderCount: 1,
    strokeCycles: 4,
    accentColor: '#f97316',
    description:
      'High-revving short-stroke DOHC thumper with close 6-speed ratios and snappy throttle response.',
    revLimiter: {
      softCutRpm: 10150,
      hardCutRpm: 10450,
      hysteresisRpm: 145,
      style: 'single-fast',
    },
    transmission: {
      primaryRatio: 2.667,
      gears: [2.5, 1.813, 1.421, 1.143, 0.957, 0.84],
      frontSprocketTeeth: 14,
      rearSprocketTeeth: 43,
      hasSlipperClutch: true,
      hasGTT: false,
      lugRpmThreshold: 3100,
      peakTorqueNm: 39.0,
      peakTorqueRpm: 6500,
      flywheelInertiaKgM2: 0.11,
      maxClutchTorqueNm: 95,
    },
    chassis: {
      tireCircumferenceM: 1.92,
      massKg: 243,
      dragAreaM2: 0.38,
      rollingResistanceCoeff: 0.015,
    },
  },
  {
    id: 'interceptor-650-twin',
    name: 'Royal Enfield Interceptor 650 (6-Speed Twin)',
    shortName: 'Interceptor 650',
    configuration: 'Air/Oil-Cooled 270° Parallel Twin',
    displacementCc: 648.0,
    boreMm: 78.0,
    strokeMm: 67.8,
    rodLengthMm: 124.0,
    compressionRatio: '9.5:1',
    firingOrder: 'CYL 1 → CYL 2 (270° / 450°)',
    crankPinDegrees: [0, 270],
    firingAnglesDeg: [0, 270],
    idleRpm: 1200,
    redlineRpm: 7500,
    maxRpm: 8000,
    exhaustToneHz: 58,
    cylinderCount: 2,
    strokeCycles: 4,
    accentColor: '#ef4444',
    description:
      '648cc 270-degree crank parallel twin delivering broad mid-range torque and a signature off-beat twin cadence.',
    revLimiter: {
      softCutRpm: 7350,
      hardCutRpm: 7500,
      hysteresisRpm: 165,
      style: 'twin-alt',
    },
    transmission: {
      primaryRatio: 2.051,
      gears: [2.615, 1.813, 1.429, 1.19, 1.04, 0.962],
      frontSprocketTeeth: 15,
      rearSprocketTeeth: 38,
      hasSlipperClutch: true,
      hasGTT: false,
      lugRpmThreshold: 2000,
      peakTorqueNm: 52.3,
      peakTorqueRpm: 5150,
      flywheelInertiaKgM2: 0.21,
      maxClutchTorqueNm: 125,
    },
    chassis: {
      tireCircumferenceM: 2.01,
      massKg: 292,
      dragAreaM2: 0.46,
      rollingResistanceCoeff: 0.016,
    },
  },
  {
    id: 'z900-inline4',
    name: 'Kawasaki Z900 (6-Speed Inline-4)',
    shortName: 'Z900 Inline-4',
    configuration: 'Liquid-Cooled DOHC 16V Inline-4',
    displacementCc: 948.0,
    boreMm: 73.4,
    strokeMm: 56.0,
    rodLengthMm: 108.0,
    compressionRatio: '11.8:1',
    firingOrder: '1 → 2 → 4 → 3 (180° intervals)',
    crankPinDegrees: [0, 180, 180, 0],
    firingAnglesDeg: [0, 180, 540, 360],
    idleRpm: 1150,
    redlineRpm: 9500,
    maxRpm: 10500,
    exhaustToneHz: 96,
    cylinderCount: 4,
    strokeCycles: 4,
    accentColor: '#22c55e',
    description:
      '948cc four-cylinder screamer with smooth 180-degree firing intervals and effortless top-end pull.',
    revLimiter: {
      softCutRpm: 10700,
      hardCutRpm: 11000,
      hysteresisRpm: 125,
      style: 'inline4-rolling',
    },
    transmission: {
      primaryRatio: 1.627,
      gears: [2.692, 2.059, 1.65, 1.409, 1.222, 1.034],
      frontSprocketTeeth: 15,
      rearSprocketTeeth: 44,
      hasSlipperClutch: true,
      hasGTT: false,
      lugRpmThreshold: 1700,
      peakTorqueNm: 98.6,
      peakTorqueRpm: 7700,
      flywheelInertiaKgM2: 0.17,
      maxClutchTorqueNm: 195,
    },
    chassis: {
      tireCircumferenceM: 1.98,
      massKg: 287,
      dragAreaM2: 0.41,
      rollingResistanceCoeff: 0.015,
    },
  },
];
