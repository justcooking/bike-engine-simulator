export type EngineCategory = 'undersquare' | 'square' | 'oversquare';

export interface ExhaustAcousticProfile {
  /** Primary waveguide delay in milliseconds */
  waveguideDelayMs: number;
  /** Feedback gain (0..0.92) controlling muffler resonance tail */
  waveguideFeedback: number;
  /** Low-pass cutoff frequency in Hz for muffler damping */
  lowpassHz: number;
  /** Resonant bandpass center frequency in Hz */
  resonanceHz: number;
  /** Resonant bandpass Q factor */
  resonanceQ: number;
  /** Waveguide saturation drive (1.0..4.5) */
  saturationDrive: number;
  /** Intake air-box noise gain */
  intakeGain: number;
  /** Valvetrain mechanical tick gain */
  valvetrainGain: number;
  /** Off-throttle overrun crackle probability/intensity above 6000 RPM */
  overrunCrackle: number;
  /** Acoustic character label */
  characterLabel: string;
}

export interface EngineSpec {
  id: string;
  name: string;
  shortName: string;
  subtitle: string;
  category: EngineCategory;
  cylinders: number;
  valvetrain: string;
  /** Cylinder bore diameter in mm */
  boreMm: number;
  /** Piston stroke in mm */
  strokeMm: number;
  /** Connecting rod center-to-center length in mm */
  rodLengthMm: number;
  /** Displacement in cc */
  displacementCc: number;
  /** Static compression ratio (e.g. 9.5 for 9.5:1) */
  compressionRatio: number;
  /** Idle RPM */
  idleRpm: number;
  /** Redline RPM */
  redlineRpm: number;
  /** Hard rev limiter RPM */
  limiterRpm: number;
  /** Effective flywheel + crank rotational inertia J in kg*m^2 */
  flywheelInertia: number;
  /** Peak indicated torque in N*m (used for realistic throttle acceleration) */
  peakTorqueNm: number;
  /** Firing offsets across 0..720 deg 4-stroke cycle (at TDC combustion) */
  firingOffsetsDeg: readonly number[];
  /** Physical crankpin throw angles in degrees */
  crankPinAnglesDeg: readonly number[];
  /** Firing cadence description */
  firingCadenceLabel: string;
  /** Accent color hex for CAD rendering */
  accentHex: string;
  /** Acoustic DSP profile */
  acoustics: ExhaustAcousticProfile;
  /** Engineering takeaway */
  engineeringNote: string;
}

export interface EnginePresetGroup {
  id: string;
  label: string;
  badge: string;
  defaultVariantId: string;
  variants: readonly EngineSpec[];
}

export const ENGINE_PRESET_GROUPS: readonly EnginePresetGroup[] = [
  {
    id: 'cb350',
    label: "Honda H'ness CB350",
    badge: '0.77 Long-Stroke',
    defaultVariantId: 'cb350',
    variants: [
      {
        id: 'cb350',
        name: "Honda H'ness CB350",
        shortName: 'CB350',
        subtitle: '1-Cyl SOHC • Long-Stroke Thumper',
        category: 'undersquare',
        cylinders: 1,
        valvetrain: 'SOHC 2-Valve',
        boreMm: 70.0,
        strokeMm: 90.5,
        rodLengthMm: 156.0,
        displacementCc: 348.4,
        compressionRatio: 9.5,
        idleRpm: 1150,
        redlineRpm: 6000,
        limiterRpm: 6250,
        flywheelInertia: 0.032,
        peakTorqueNm: 30.0,
        firingOffsetsDeg: [0],
        crankPinAnglesDeg: [0],
        firingCadenceLabel: 'Single 720° Thump',
        accentHex: '#f59e0b',
        acoustics: {
          waveguideDelayMs: 5.4,
          waveguideFeedback: 0.62,
          lowpassHz: 270,
          resonanceHz: 115,
          resonanceQ: 2.6,
          saturationDrive: 1.8,
          intakeGain: 0.14,
          valvetrainGain: 0.08,
          overrunCrackle: 0.05,
          characterLabel: 'Deep Low-Pass Muffler Waveguide',
        },
        engineeringNote:
          'Long 90.5 mm stroke + heavy flywheel deliver effortless low-RPM torque and a deep sub-bass thump, but mean piston speed climbs rapidly past 6,000 RPM.',
      },
    ],
  },
  {
    id: 'ronin225',
    label: 'TVS Ronin 225',
    badge: '1.00 True Square',
    defaultVariantId: 'ronin225',
    variants: [
      {
        id: 'ronin225',
        name: 'TVS Ronin 225',
        shortName: 'Ronin 225',
        subtitle: '1-Cyl SOHC • True Square',
        category: 'square',
        cylinders: 1,
        valvetrain: 'SOHC 4-Valve',
        boreMm: 66.0,
        strokeMm: 66.0,
        rodLengthMm: 118.0,
        displacementCc: 225.9,
        compressionRatio: 10.14,
        idleRpm: 1350,
        redlineRpm: 8200,
        limiterRpm: 8500,
        flywheelInertia: 0.017,
        peakTorqueNm: 19.9,
        firingOffsetsDeg: [0],
        crankPinAnglesDeg: [0],
        firingCadenceLabel: 'Single 720° Balanced',
        accentHex: '#38bdf8',
        acoustics: {
          waveguideDelayMs: 3.9,
          waveguideFeedback: 0.54,
          lowpassHz: 420,
          resonanceHz: 175,
          resonanceQ: 2.2,
          saturationDrive: 2.0,
          intakeGain: 0.18,
          valvetrainGain: 0.11,
          overrunCrackle: 0.12,
          characterLabel: 'Warm Bassy Muffler Resonance',
        },
        engineeringNote:
          'Equal 66 × 66 mm bore and stroke balances mid-range tractability with an 8,200 RPM ceiling, keeping piston acceleration moderate across the rev range.',
      },
    ],
  },
  {
    id: 'ktm390',
    label: 'KTM 390 Duke',
    badge: '1.39 / 1.58 Oversquare',
    defaultVariantId: 'ktm390-r',
    variants: [
      {
        id: 'ktm390-r',
        name: 'KTM 390 Duke (R 89×64)',
        shortName: '390 Duke R',
        subtitle: '1-Cyl DOHC • Oversquare 1.39',
        category: 'oversquare',
        cylinders: 1,
        valvetrain: 'DOHC 4-Valve',
        boreMm: 89.0,
        strokeMm: 64.0,
        rodLengthMm: 112.0,
        displacementCc: 398.2,
        compressionRatio: 12.71,
        idleRpm: 1650,
        redlineRpm: 10500,
        limiterRpm: 10800,
        flywheelInertia: 0.0085,
        peakTorqueNm: 39.0,
        firingOffsetsDeg: [0],
        crankPinAnglesDeg: [0],
        firingCadenceLabel: 'Single 720° High-Comp Bark',
        accentHex: '#fb923c',
        acoustics: {
          waveguideDelayMs: 2.5,
          waveguideFeedback: 0.44,
          lowpassHz: 1150,
          resonanceHz: 460,
          resonanceQ: 1.9,
          saturationDrive: 3.1,
          intakeGain: 0.28,
          valvetrainGain: 0.19,
          overrunCrackle: 0.72,
          characterLabel: 'Sharp High-Compression Bark + Overrun Crackle',
        },
        engineeringNote:
          'Massive 89 mm bore fits oversized intake/exhaust valves while the 64 mm stroke + featherweight flywheel snap to 10,500 RPM with fierce high-compression bark.',
      },
      {
        id: 'ktm390-2026',
        name: 'KTM 390 Duke (2026 Std 89×56.15)',
        shortName: '390 Duke 2026',
        subtitle: '1-Cyl DOHC • Ultra-Oversquare 1.58',
        category: 'oversquare',
        cylinders: 1,
        valvetrain: 'DOHC 4-Valve',
        boreMm: 89.0,
        strokeMm: 56.15,
        rodLengthMm: 105.0,
        displacementCc: 349.3,
        compressionRatio: 12.71,
        idleRpm: 1700,
        redlineRpm: 10500,
        limiterRpm: 11000,
        flywheelInertia: 0.0072,
        peakTorqueNm: 34.5,
        firingOffsetsDeg: [0],
        crankPinAnglesDeg: [0],
        firingCadenceLabel: 'Single 720° Razor Snap',
        accentHex: '#f97316',
        acoustics: {
          waveguideDelayMs: 2.2,
          waveguideFeedback: 0.41,
          lowpassHz: 1320,
          resonanceHz: 520,
          resonanceQ: 2.0,
          saturationDrive: 3.3,
          intakeGain: 0.30,
          valvetrainGain: 0.22,
          overrunCrackle: 0.80,
          characterLabel: 'Razor-Sharp Short-Stroke Bark + Overrun Pops',
        },
        engineeringNote:
          'Destroked to 56.15 mm (1.58 bore/stroke ratio): lower mean piston speed at 10,500 RPM (19.7 m/s vs 22.4 m/s) unlocks extra mechanical headroom and instant rev response.',
      },
    ],
  },
  {
    id: 'interceptor650',
    label: 'RE Interceptor 650',
    badge: '270° Twin',
    defaultVariantId: 'interceptor650',
    variants: [
      {
        id: 'interceptor650',
        name: 'Royal Enfield Interceptor 650',
        shortName: 'INT 650',
        subtitle: '2-Cyl SOHC • 270° Crossplane Twin',
        category: 'oversquare',
        cylinders: 2,
        valvetrain: 'SOHC 4-Valve / Cyl',
        boreMm: 78.0,
        strokeMm: 67.8,
        rodLengthMm: 120.0,
        displacementCc: 648.0,
        compressionRatio: 9.5,
        idleRpm: 1200,
        redlineRpm: 7500,
        limiterRpm: 7800,
        flywheelInertia: 0.022,
        peakTorqueNm: 52.3,
        firingOffsetsDeg: [0, 270],
        crankPinAnglesDeg: [0, 270],
        firingCadenceLabel: '270°–450° Syncopated',
        accentHex: '#34d399',
        acoustics: {
          waveguideDelayMs: 3.4,
          waveguideFeedback: 0.56,
          lowpassHz: 560,
          resonanceHz: 210,
          resonanceQ: 2.1,
          saturationDrive: 2.3,
          intakeGain: 0.20,
          valvetrainGain: 0.12,
          overrunCrackle: 0.25,
          characterLabel: 'Syncopated 270° V-Twin-Style Growl',
        },
        engineeringNote:
          '270° crankpin offset fires cylinders at 0° and 270° (followed by a 450° pause), cancelling secondary rocking moments and mimicking a 90° V-twin pulse.',
      },
    ],
  },
  {
    id: 'z900',
    label: 'Kawasaki Z900',
    badge: '180° Inline-4',
    defaultVariantId: 'z900',
    variants: [
      {
        id: 'z900',
        name: 'Kawasaki Z900',
        shortName: 'Z900',
        subtitle: '4-Cyl DOHC • 180° Screaming Inline-4',
        category: 'oversquare',
        cylinders: 4,
        valvetrain: 'DOHC 4-Valve / Cyl',
        boreMm: 73.4,
        strokeMm: 56.0,
        rodLengthMm: 104.0,
        displacementCc: 948.0,
        compressionRatio: 11.8,
        idleRpm: 1250,
        redlineRpm: 11000,
        limiterRpm: 11500,
        flywheelInertia: 0.011,
        peakTorqueNm: 98.6,
        firingOffsetsDeg: [0, 180, 540, 360],
        crankPinAnglesDeg: [0, 180, 180, 0],
        firingCadenceLabel: 'Even 180° (1-2-4-3)',
        accentHex: '#a78bfa',
        acoustics: {
          waveguideDelayMs: 2.0,
          waveguideFeedback: 0.52,
          lowpassHz: 1850,
          resonanceHz: 680,
          resonanceQ: 2.4,
          saturationDrive: 2.7,
          intakeGain: 0.26,
          valvetrainGain: 0.16,
          overrunCrackle: 0.45,
          characterLabel: '4-into-1 High-Frequency Howl',
        },
        engineeringNote:
          'Firing every 180° in 1-2-4-3 order doubles pulse frequency over a twin. Short 56 mm stroke keeps piston speed safe even as it screams to 11,000 RPM.',
      },
    ],
  },
];

export const ALL_ENGINE_VARIANTS: readonly EngineSpec[] = ENGINE_PRESET_GROUPS.flatMap(
  (g) => g.variants
);

export function getEngineById(id: string): EngineSpec {
  const found = ALL_ENGINE_VARIANTS.find((e) => e.id === id);
  return found ?? ALL_ENGINE_VARIANTS[0];
}

export function getBoreStrokeRatio(engine: EngineSpec): number {
  return engine.boreMm / engine.strokeMm;
}
