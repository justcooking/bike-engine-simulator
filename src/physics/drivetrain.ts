import type { EnginePreset, RevLimiterStyle } from '../data/engines';
import {
  computeSoundPressureDba,
  EXHAUST_PROFILES,
  type ExhaustProfile,
  resolveExhaustAcoustics,
} from '../data/exhausts';
import { computeEngineBrakeTorqueNm, computeLiveTorqueNm } from './dyno';
import type { RiderInputState } from '../hooks/useRiderControls';

export type DrivetrainMode = 'FREE_REV' | 'ROAD_DYNO';

export type EngineRunState = 'OFF' | 'CRANKING' | 'RUNNING' | 'STALLED';

export type ShiftGrade = 'PERFECT' | 'EARLY' | 'LIMITER';

export interface SharedRevLimiterState {
  presetId: string;
  ecuCutActive: boolean;
  style: RevLimiterStyle;
  lastThrottle: number;
  limiterDwellSec: number;
  lastShiftGrade: ShiftGrade | null;
  lastShiftGradeTimerSec: number;
  perfectShiftSeq: number;
}

export interface SprocketMod {
  frontDelta: number;
  rearDelta: number;
}

export interface DrivetrainControls {
  mode: DrivetrainMode;
  gearIndex: number; // 0 = Neutral (N), 1..gears.length = 1st..Nth gear
  inclinePct: number; // 0..15
  sprocketMod: SprocketMod;
  autoClutch: boolean;
  exhaust?: ExhaustProfile;
  dbKillerInstalled?: boolean;
  allowHillRollback?: boolean;
}

export interface DrivetrainStepInput {
  preset: EnginePreset;
  controls: DrivetrainControls;
  riderInput: RiderInputState;
  dt: number;
  currentThrottle: number;
  currentClutchEngagement: number; // 0 (pulled/disengaged) .. 1 (fully engaged)
  currentRpm: number;
  currentSpeedMps: number;
  runState: EngineRunState;
  crankTimerSec: number;
  flareTimerSec: number;
  shiftCutTimerSec: number;
  slipperActiveTimerSec: number;
  kickbackAngleDeg: number;
  stallEventTriggered: boolean;
  ecuCutActive?: boolean;
}

export interface DrivetrainStepOutput {
  runState: EngineRunState;
  throttle: number;
  effectiveThrottle: number;
  clutchEngagement: number;
  rpm: number;
  speedMps: number;
  speedKph: number;
  crankTimerSec: number;
  flareTimerSec: number;
  shiftCutTimerSec: number;
  shiftCutActive: boolean;
  slipperActiveTimerSec: number;
  slipperClutchActive: boolean;
  gttActive: boolean;
  ecuCutActive: boolean;
  lastShiftGrade: ShiftGrade | null;
  lastShiftGradeTimerSec: number;
  starterInterlockBlocked: boolean;
  stallEventOccurred: boolean;
  kickbackAngleDeg: number;
  engineTorqueNm: number;
  engineBrakingTorqueNm: number;
  isOverrunDecel: boolean;
  soundPressureDba: number;
  driveForceN: number;
  resistForceN: number;
  brakeForceN: number;
  netAccelMps2: number;
  finalDriveRatio: number;
  activeGearRatio: number;
  overallRatio: number;
  coupledRpm: number;
  wheelRps: number;
  frontTeeth: number;
  rearTeeth: number;
}

export interface GearShiftResult {
  gearIndex: number;
  shiftCutTimerSec: number;
  slipperActiveTimerSec: number;
  rpm: number;
  runState: EngineRunState;
  shiftGrade: ShiftGrade | null;
}

const GRAVITY = 9.81;
const AIR_DENSITY = 1.225;
const DRIVETRAIN_EFFICIENCY = 0.92;
const STALL_RPM_THRESHOLD = 780;
const GTT_HARD_BRAKE_STALL_RPM = 650;
const SHIFT_CUT_DURATION_SEC = 0.09; // 90ms standard shift interruption
const PERFECT_SHIFT_CUT_DURATION_SEC = 0.045; // 45ms crisp quickshift cut
const PERFECT_SHIFT_MIN_THROTTLE = 0.5;
const PERFECT_SHIFT_WINDOW_BELOW_SOFT_RPM = 650;
const PERFECT_SHIFT_MAX_LIMITER_DWELL_SEC = 0.3; // 300ms max dwell on limiter
const SHIFT_GRADE_DISPLAY_SEC = 1.2;
const SLIPPER_FEEDBACK_DURATION_SEC = 0.22;
const STARTER_CRANK_TARGET_RPM = 390;
const STARTER_CATCH_SEC = 0.45;
const IGNITION_FLARE_DURATION_SEC = 0.28;
const SOFT_CUT_MAX_TORQUE_REDUCTION = 0.35;
const RAD_PER_SEC_TO_RPM = 60 / (2 * Math.PI);

let sharedRevLimiterState: SharedRevLimiterState = {
  presetId: '',
  ecuCutActive: false,
  style: 'single',
  lastThrottle: 0,
  limiterDwellSec: 0,
  lastShiftGrade: null,
  lastShiftGradeTimerSec: 0,
  perfectShiftSeq: 0,
};

export function getSharedRevLimiterState(): Readonly<SharedRevLimiterState> {
  return sharedRevLimiterState;
}

export function resetSharedRevLimiterState(): void {
  sharedRevLimiterState = {
    presetId: '',
    ecuCutActive: false,
    style: 'single',
    lastThrottle: 0,
    limiterDwellSec: 0,
    lastShiftGrade: null,
    lastShiftGradeTimerSec: 0,
    perfectShiftSeq: 0,
  };
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function getFlywheelInertiaKgM2(preset: EnginePreset): number {
  if (preset.transmission.flywheelInertiaKgM2) {
    return preset.transmission.flywheelInertiaKgM2;
  }
  const strokeFactor = preset.strokeMm / 70;
  const cylFactor = 0.85 + preset.cylinderCount * 0.12;
  return clamp(0.12 * strokeFactor * cylFactor, 0.09, 0.28);
}

export function getEffectiveSprockets(
  preset: EnginePreset,
  sprocketMod: SprocketMod,
): { frontTeeth: number; rearTeeth: number; finalDriveRatio: number } {
  const frontDelta = clamp(Math.round(sprocketMod.frontDelta), -2, 2);
  const rearDelta = clamp(Math.round(sprocketMod.rearDelta), -5, 5);
  const frontTeeth = Math.max(8, preset.transmission.frontSprocketTeeth + frontDelta);
  const rearTeeth = Math.max(12, preset.transmission.rearSprocketTeeth + rearDelta);
  const finalDriveRatio = rearTeeth / frontTeeth;
  return { frontTeeth, rearTeeth, finalDriveRatio };
}

export function getActiveGearRatio(preset: EnginePreset, gearIndex: number): number {
  if (gearIndex <= 0) {
    return 0;
  }
  const idx = clamp(gearIndex - 1, 0, preset.transmission.gears.length - 1);
  return preset.transmission.gears[idx];
}

export function getOverallRatio(
  preset: EnginePreset,
  gearIndex: number,
  sprocketMod: SprocketMod,
): number {
  const gearRatio = getActiveGearRatio(preset, gearIndex);
  if (gearRatio <= 0) {
    return 0;
  }
  const { finalDriveRatio } = getEffectiveSprockets(preset, sprocketMod);
  return preset.transmission.primaryRatio * gearRatio * finalDriveRatio;
}

export function computeCoupledRpm(
  preset: EnginePreset,
  speedMps: number,
  gearIndex: number,
  sprocketMod: SprocketMod,
): { wheelRps: number; overallRatio: number; coupledRpm: number } {
  const safeSpeed = Math.abs(speedMps);
  const wheelRps = safeSpeed / Math.max(0.5, preset.chassis.tireCircumferenceM);
  const overallRatio = getOverallRatio(preset, gearIndex, sprocketMod);
  const coupledRpm = wheelRps * overallRatio * 60;
  return { wheelRps, overallRatio, coupledRpm };
}

export function computeEngineTorqueNm(
  preset: EnginePreset,
  rpm: number,
  effectiveThrottle: number,
  exhaust?: ExhaustProfile,
  exhaustBackpressure?: number,
): number {
  const clampedRpm = Math.max(0, rpm);
  const t = clamp(effectiveThrottle, 0, 1);

  if (clampedRpm <= 120) {
    return 0;
  }

  const blendedTorque = computeLiveTorqueNm(
    preset,
    clampedRpm,
    t,
    exhaust,
    exhaustBackpressure,
  );

  if (blendedTorque <= 0) {
    return blendedTorque;
  }

  // Smoothly taper positive engine torque by up to 35% between softCutRpm and hardCutRpm
  const { softCutRpm, hardCutRpm } = preset.revLimiter;
  if (clampedRpm > softCutRpm) {
    const span = Math.max(1, hardCutRpm - softCutRpm);
    const progress = clamp((clampedRpm - softCutRpm) / span, 0, 1);
    const smoothProgress = progress * progress * (3 - 2 * progress);
    const softCutScale = 1 - SOFT_CUT_MAX_TORQUE_REDUCTION * smoothProgress;
    return blendedTorque * softCutScale;
  }

  return blendedTorque;
}

function evaluateEcuLimiterHysteresis(
  preset: EnginePreset,
  rpm: number,
  throttle: number,
  runState: EngineRunState,
  prevEcuCutActive: boolean,
): boolean {
  if (runState !== 'RUNNING') {
    return false;
  }

  const { hardCutRpm, hysteresisRpm } = preset.revLimiter;
  const unlatchRpm = hardCutRpm - hysteresisRpm;

  if (prevEcuCutActive) {
    if (rpm <= unlatchRpm || throttle < 0.05) {
      return false;
    }
    return true;
  }

  return rpm >= hardCutRpm && throttle >= 0.05;
}

export function applyGearShift(
  preset: EnginePreset,
  currentGearIndex: number,
  targetGearIndex: number,
  currentRpm: number,
  currentSpeedMps: number,
  sprocketMod: SprocketMod,
  runState: EngineRunState,
  currentThrottle?: number,
): GearShiftResult {
  const maxGear = preset.transmission.gears.length;
  const nextGear = clamp(Math.round(targetGearIndex), 0, maxGear);

  if (nextGear === currentGearIndex) {
    return {
      gearIndex: currentGearIndex,
      shiftCutTimerSec: 0,
      slipperActiveTimerSec: 0,
      rpm: currentRpm,
      runState,
      shiftGrade: null,
    };
  }

  const isUpshift = nextGear > currentGearIndex && currentGearIndex >= 1;
  const isDownshiftIntoGear = nextGear >= 1 && nextGear < currentGearIndex;
  const mechanicalOverspeedCeiling =
    Math.max(preset.maxRpm, preset.revLimiter.hardCutRpm) + 1200;

  let nextRpm = currentRpm;
  let shiftCutTimerSec = 0;
  let slipperActiveTimerSec = 0;
  let shiftGrade: ShiftGrade | null = null;

  if (runState === 'RUNNING') {
    if (isUpshift) {
      const shiftThrottle =
        currentThrottle !== undefined ? currentThrottle : sharedRevLimiterState.lastThrottle;
      const isSamePreset = sharedRevLimiterState.presetId === preset.id;
      const dwellSec = isSamePreset ? sharedRevLimiterState.limiterDwellSec : 0;

      if (shiftThrottle > PERFECT_SHIFT_MIN_THROTTLE) {
        const { softCutRpm, hardCutRpm } = preset.revLimiter;
        const perfectMinRpm = softCutRpm - PERFECT_SHIFT_WINDOW_BELOW_SOFT_RPM;

        if (dwellSec > PERFECT_SHIFT_MAX_LIMITER_DWELL_SEC || currentRpm > hardCutRpm) {
          shiftGrade = 'LIMITER';
          shiftCutTimerSec = SHIFT_CUT_DURATION_SEC;
        } else if (currentRpm >= perfectMinRpm && currentRpm <= hardCutRpm) {
          shiftGrade = 'PERFECT';
          shiftCutTimerSec = PERFECT_SHIFT_CUT_DURATION_SEC;
        } else {
          shiftGrade = 'EARLY';
          shiftCutTimerSec = SHIFT_CUT_DURATION_SEC;
        }

        sharedRevLimiterState = {
          ...sharedRevLimiterState,
          presetId: preset.id,
          style: preset.revLimiter.style,
          ecuCutActive: false,
          limiterDwellSec: 0,
          lastShiftGrade: shiftGrade,
          lastShiftGradeTimerSec: SHIFT_GRADE_DISPLAY_SEC,
          perfectShiftSeq:
            shiftGrade === 'PERFECT'
              ? sharedRevLimiterState.perfectShiftSeq + 1
              : sharedRevLimiterState.perfectShiftSeq,
        };
      } else {
        shiftCutTimerSec = SHIFT_CUT_DURATION_SEC;
      }

      if (currentSpeedMps > 1.2) {
        const { coupledRpm } = computeCoupledRpm(preset, currentSpeedMps, nextGear, sprocketMod);
        nextRpm = clamp(coupledRpm, 400, mechanicalOverspeedCeiling);
      }
    } else if (isDownshiftIntoGear && currentSpeedMps > 1.2) {
      const { coupledRpm } = computeCoupledRpm(preset, currentSpeedMps, nextGear, sprocketMod);
      if (coupledRpm > preset.redlineRpm) {
        if (preset.transmission.hasSlipperClutch) {
          slipperActiveTimerSec = SLIPPER_FEEDBACK_DURATION_SEC;
          nextRpm = clamp(
            preset.redlineRpm + (coupledRpm - preset.redlineRpm) * 0.16,
            preset.idleRpm * 0.7,
            mechanicalOverspeedCeiling,
          );
        } else {
          nextRpm = clamp(coupledRpm, preset.idleRpm * 0.7, mechanicalOverspeedCeiling);
        }
      } else {
        nextRpm = clamp(coupledRpm, 450, preset.redlineRpm);
      }
    }
  }

  return {
    gearIndex: nextGear,
    shiftCutTimerSec,
    slipperActiveTimerSec,
    rpm: nextRpm,
    runState,
    shiftGrade,
  };
}

export function stepDrivetrainPhysics(input: DrivetrainStepInput): DrivetrainStepOutput {
  const { preset, controls, riderInput } = input;
  const dt = clamp(input.dt, 0.001, 0.05);

  const exhaust = controls.exhaust ?? EXHAUST_PROFILES[0];
  const dbKillerInstalled = controls.dbKillerInstalled ?? true;
  const resolvedExhaust = resolveExhaustAcoustics(exhaust, dbKillerInstalled);

  const { frontTeeth, rearTeeth, finalDriveRatio } = getEffectiveSprockets(
    preset,
    controls.sprocketMod,
  );
  const activeGearRatio = getActiveGearRatio(preset, controls.gearIndex);
  const overallRatio = getOverallRatio(preset, controls.gearIndex, controls.sprocketMod);

  const tireCircumferenceM = Math.max(0.5, preset.chassis.tireCircumferenceM);
  const tireRadiusM = tireCircumferenceM / (2 * Math.PI);
  const massKg = Math.max(50, preset.chassis.massKg);
  const dragAreaM2 = preset.chassis.dragAreaM2 ?? 0.42;
  const crr = preset.chassis.rollingResistanceCoeff ?? 0.015;
  const flywheelInertia = getFlywheelInertiaKgM2(preset);
  const maxClutchTorque =
    preset.transmission.maxClutchTorqueNm ?? Math.max(60, preset.transmission.peakTorqueNm * 2.4);
  const maxTireTractionN = massKg * GRAVITY * 1.15;
  const mechanicalOverspeedCeiling =
    Math.max(preset.maxRpm, preset.revLimiter.hardCutRpm) + 1200;

  // 1. Throttle twist-up, lock clamp, and automatic return-spring decay
  let throttle = clamp(input.currentThrottle, 0, 1);
  const locked = clamp(riderInput.lockedThrottle, 0, 1);

  if (riderInput.throttleUpHeld) {
    const twistRate = riderInput.fastTwistHeld ? 3.8 : 1.45;
    throttle = clamp(throttle + twistRate * dt, 0, 1);
  } else if (locked > 0.005) {
    if (throttle > locked) {
      throttle = Math.max(locked, throttle - dt * (1.8 + throttle * 1.6));
    } else {
      throttle = locked;
    }
  } else {
    throttle = Math.max(0, throttle - dt * (1.8 + throttle * 2.4));
  }

  const speedMpsBefore = input.currentSpeedMps;
  const { wheelRps, coupledRpm } = computeCoupledRpm(
    preset,
    Math.max(0, speedMpsBefore),
    controls.gearIndex,
    controls.sprocketMod,
  );

  // 2. Progressive clutch engagement (0 = pulled, 1 = fully coupled)
  let clutchEngagement = clamp(input.currentClutchEngagement, 0, 1);
  const inGear = controls.gearIndex >= 1;

  if (riderInput.clutchPulledHeld) {
    clutchEngagement = Math.max(0, clutchEngagement - dt * 12);
  } else if (
    controls.autoClutch &&
    controls.mode === 'ROAD_DYNO' &&
    controls.gearIndex === 1 &&
    !riderInput.clutchDumpHeld &&
    coupledRpm < preset.idleRpm * 1.15
  ) {
    const gttLaunchFloor = preset.transmission.hasGTT && !riderInput.brakeHeld ? 0.45 : 0;
    const throttleFeather = clamp((throttle - 0.03) / 0.25, 0, 1);
    const targetEngagement = riderInput.brakeHeld
      ? 0
      : Math.max(gttLaunchFloor, throttleFeather);
    const rate = targetEngagement > clutchEngagement ? 4.5 : 8.0;
    const diff = targetEngagement - clutchEngagement;
    clutchEngagement = clamp(
      clutchEngagement + Math.sign(diff) * Math.min(Math.abs(diff), rate * dt),
      0,
      1,
    );
  } else if (riderInput.clutchDumpHeld) {
    clutchEngagement = Math.min(1, clutchEngagement + dt * 25);
  } else {
    clutchEngagement = Math.min(1, clutchEngagement + dt * (1 / 0.32));
  }

  const shiftCutTimerSec = Math.max(0, input.shiftCutTimerSec - dt);
  const slipperActiveTimerSec = Math.max(0, input.slipperActiveTimerSec - dt);
  const shiftCutActive = shiftCutTimerSec > 0;
  const slipperClutchActive = slipperActiveTimerSec > 0;

  const starterAllowed =
    controls.gearIndex === 0 ||
    riderInput.clutchPulledHeld ||
    (controls.autoClutch && clutchEngagement < 0.15);
  const starterInterlockBlocked = riderInput.starterHeld && !starterAllowed;

  let runState: EngineRunState = input.runState;
  let crankTimerSec = input.crankTimerSec;
  let flareTimerSec = Math.max(0, input.flareTimerSec - dt);
  let stallEventOccurred = false;
  let kickbackAngleDeg = input.kickbackAngleDeg;
  let workingRpm = input.currentRpm;

  // 3. Engine run-state transitions
  if (runState === 'OFF' || runState === 'STALLED') {
    if (riderInput.starterHeld && starterAllowed) {
      runState = 'CRANKING';
      crankTimerSec += dt;
      kickbackAngleDeg = 0;
      if (crankTimerSec >= STARTER_CATCH_SEC) {
        runState = 'RUNNING';
        crankTimerSec = 0;
        flareTimerSec = IGNITION_FLARE_DURATION_SEC;
        workingRpm = Math.max(workingRpm, 1850);
      }
    } else {
      crankTimerSec = Math.max(0, crankTimerSec - dt * 2);
      if (Math.abs(kickbackAngleDeg) > 0.05) {
        kickbackAngleDeg *= Math.pow(0.08, dt);
      } else {
        kickbackAngleDeg = 0;
      }
    }
  } else if (runState === 'CRANKING') {
    if (!riderInput.starterHeld || !starterAllowed) {
      runState = 'STALLED';
      crankTimerSec = 0;
      kickbackAngleDeg = -13;
    } else {
      crankTimerSec += dt;
      if (crankTimerSec >= STARTER_CATCH_SEC) {
        runState = 'RUNNING';
        crankTimerSec = 0;
        flareTimerSec = IGNITION_FLARE_DURATION_SEC;
        workingRpm = Math.max(workingRpm, 1850);
      }
    }
  }

  const gttEligible =
    runState === 'RUNNING' &&
    controls.mode === 'ROAD_DYNO' &&
    preset.transmission.hasGTT &&
    controls.gearIndex >= 1 &&
    controls.gearIndex <= 3 &&
    clutchEngagement > 0.35 &&
    throttle < 0.22;

  let gttActive = false;
  let effectiveThrottle = throttle;

  if (gttEligible && workingRpm < preset.idleRpm * 1.15 && !riderInput.brakeHeld) {
    gttActive = true;
    effectiveThrottle = Math.max(effectiveThrottle, 0.28);
  }

  if (shiftCutActive || runState !== 'RUNNING') {
    effectiveThrottle = 0;
  }

  // Schmitt-Trigger ECU Rev-Limiter Hysteresis state & dwell tracking
  const isSamePreset = sharedRevLimiterState.presetId === preset.id;
  const prevEcuCutActive =
    input.ecuCutActive !== undefined
      ? input.ecuCutActive
      : isSamePreset
        ? sharedRevLimiterState.ecuCutActive
        : false;
  let ecuCutActive = evaluateEcuLimiterHysteresis(
    preset,
    workingRpm,
    throttle,
    runState,
    prevEcuCutActive,
  );

  let limiterDwellSec = isSamePreset ? sharedRevLimiterState.limiterDwellSec : 0;
  const limiterBounceFloorRpm = preset.revLimiter.hardCutRpm - preset.revLimiter.hysteresisRpm - 40;
  if (runState !== 'RUNNING' || throttle < 0.05) {
    limiterDwellSec = 0;
  } else if (ecuCutActive) {
    limiterDwellSec += dt;
  } else if (limiterDwellSec > 0 && workingRpm >= limiterBounceFloorRpm) {
    // Keep accumulating while bouncing continuously against the limiter band
    limiterDwellSec += dt;
  } else {
    limiterDwellSec = 0;
  }

  // Auto-clear lastShiftGrade after 1.2s
  let lastShiftGradeTimerSec = isSamePreset
    ? Math.max(0, sharedRevLimiterState.lastShiftGradeTimerSec - dt)
    : 0;
  const lastShiftGrade: ShiftGrade | null =
    isSamePreset && lastShiftGradeTimerSec > 0 ? sharedRevLimiterState.lastShiftGrade : null;
  if (lastShiftGrade === null) {
    lastShiftGradeTimerSec = 0;
  }

  // 4. Road resistance, grade & braking forces
  const clampedInclinePct = clamp(controls.inclinePct, 0, 16);
  const inclineRad = Math.atan(clampedInclinePct / 100);
  const absSpeed = Math.abs(speedMpsBefore);
  const rollingDir = speedMpsBefore >= 0 ? 1 : -1;
  const rollingForceN =
    controls.mode === 'ROAD_DYNO' && absSpeed > 0.05
      ? crr * massKg * GRAVITY * Math.cos(inclineRad) * rollingDir
      : 0;
  const aeroDragForceN =
    controls.mode === 'ROAD_DYNO'
      ? 0.5 * AIR_DENSITY * dragAreaM2 * speedMpsBefore * absSpeed
      : 0;
  const gradeForceN =
    controls.mode === 'ROAD_DYNO' ? massKg * GRAVITY * Math.sin(inclineRad) : 0;
  const resistForceN = rollingForceN + aeroDragForceN + gradeForceN;

  const brakeMagN =
    controls.mode === 'ROAD_DYNO' && riderInput.brakeHeld
      ? Math.max(1650, massKg * 4.8)
      : 0;

  const allowRollback = Boolean(controls.allowHillRollback) && clampedInclinePct > 0.5;

  const integrateRoadSpeed = (driveN: number): { nextSpeed: number; accel: number } => {
    if (riderInput.brakeHeld && Math.abs(speedMpsBefore) < 0.25 && driveN < brakeMagN) {
      return { nextSpeed: 0, accel: 0 };
    }
    const signedBrakeN =
      speedMpsBefore > 0.02 ? brakeMagN : speedMpsBefore < -0.02 ? -brakeMagN : 0;
    const rawAccel = (driveN - resistForceN - signedBrakeN) / massKg;
    if (!allowRollback && speedMpsBefore <= 0.01 && rawAccel < 0) {
      return { nextSpeed: 0, accel: 0 };
    }
    const candidate = speedMpsBefore + rawAccel * dt;
    if (!allowRollback) {
      return { nextSpeed: Math.max(0, candidate), accel: rawAccel };
    }
    // Clamp hill rollback speed to a realistic -7.5 m/s (-27 km/h)
    return { nextSpeed: clamp(candidate, -7.5, 95), accel: rawAccel };
  };

  // 5. Coupled rotational & linear kinematics + ECU rev-limiter hysteresis + engine braking
  let engineTorqueNm = 0;
  let engineBrakingTorqueNm = 0;
  let driveForceN = 0;
  let netAccelMps2 = 0;
  let nextSpeedMps = speedMpsBefore;
  let nextRpm = workingRpm;

  const isCoupledDrive =
    controls.mode === 'ROAD_DYNO' && inGear && clutchEngagement > 0.02 && overallRatio > 0;

  if (runState === 'RUNNING') {
    const isUnloaded = controls.mode === 'FREE_REV' || !inGear || clutchEngagement < 0.25;
    const idleGap = preset.idleRpm - workingRpm;
    const idleAssistThrottle =
      isUnloaded && effectiveThrottle < 0.05 && idleGap > 0
        ? clamp((idleGap / preset.idleRpm) * 0.45, 0, 0.36)
        : 0;

    const fullEngineBrakeTorqueNm = computeEngineBrakeTorqueNm(
      preset,
      workingRpm,
      resolvedExhaust.backpressure,
    );

    if (ecuCutActive) {
      // Fuel/ignition cut: net torque drops to closed-throttle engine braking drag
      engineTorqueNm = -fullEngineBrakeTorqueNm;
      engineBrakingTorqueNm = fullEngineBrakeTorqueNm;
    } else {
      const rawTorque = computeEngineTorqueNm(
        preset,
        workingRpm,
        Math.max(effectiveThrottle, idleAssistThrottle),
        exhaust,
        resolvedExhaust.backpressure,
      );
      const flareBoost = flareTimerSec > 0 ? 1.35 : 1.0;
      engineTorqueNm = rawTorque * flareBoost;

      if (effectiveThrottle < 0.08 && workingRpm > preset.idleRpm) {
        const closedBlend = clamp((0.08 - effectiveThrottle) / 0.08, 0, 1);
        engineBrakingTorqueNm = fullEngineBrakeTorqueNm * closedBlend;
      }
    }

    const integrateUnloadedCrankRpm = (): number => {
      if (flareTimerSec > 0 && !ecuCutActive && throttle < 0.15) {
        const flareDiff = 1850 - workingRpm;
        const flareStep = clamp(flareDiff * 7.5 * dt, -3500 * dt, 3500 * dt);
        return clamp(workingRpm + flareStep, preset.idleRpm * 0.72, mechanicalOverspeedCeiling);
      }

      // Real flywheel inertia dynamics: d(omega)/dt = netTorque / J_flywheel
      const rpmOverIdle = Math.max(0, workingRpm - preset.idleRpm);
      const revSpan = Math.max(2000, preset.revLimiter.hardCutRpm - preset.idleRpm);
      const windageDragNm = ecuCutActive
        ? 0
        : (rpmOverIdle / revSpan) *
          preset.transmission.peakTorqueNm *
          0.18 *
          (1 - effectiveThrottle * 0.75);
      const netCrankTorqueNm = engineTorqueNm - windageDragNm;
      const alphaRadPerSec2 = netCrankTorqueNm / Math.max(0.08, flywheelInertia);
      const dRpm = alphaRadPerSec2 * RAD_PER_SEC_TO_RPM * dt;
      return clamp(workingRpm + dRpm, preset.idleRpm * 0.72, mechanicalOverspeedCeiling);
    };

    if (controls.mode === 'FREE_REV') {
      nextSpeedMps = 0;
      nextRpm = integrateUnloadedCrankRpm();
    } else if (isCoupledDrive) {
      const slipRpmDiff = workingRpm - coupledRpm;
      const isLocked =
        speedMpsBefore >= 0 && clutchEngagement > 0.88 && Math.abs(slipRpmDiff) < 110;

      if (isLocked) {
        const effectiveDriveTorqueNm =
          ecuCutActive || (engineBrakingTorqueNm > 0 && engineTorqueNm < 0)
            ? -engineBrakingTorqueNm
            : engineTorqueNm;
        const rawDriveForceN =
          (effectiveDriveTorqueNm * overallRatio * DRIVETRAIN_EFFICIENCY) / tireRadiusM;
        driveForceN = clamp(rawDriveForceN, -maxTireTractionN, maxTireTractionN);

        const integrated = integrateRoadSpeed(driveForceN);
        netAccelMps2 = integrated.accel;
        nextSpeedMps = integrated.nextSpeed;

        const updatedCoupled = computeCoupledRpm(
          preset,
          Math.max(0, nextSpeedMps),
          controls.gearIndex,
          controls.sprocketMod,
        ).coupledRpm;

        if (slipperClutchActive && updatedCoupled > preset.redlineRpm) {
          nextRpm = clamp(
            preset.redlineRpm + (updatedCoupled - preset.redlineRpm) * 0.16,
            400,
            mechanicalOverspeedCeiling,
          );
        } else {
          nextRpm = clamp(updatedCoupled, 0, mechanicalOverspeedCeiling);
        }
      } else {
        const effectiveClutchCap = maxClutchTorque * Math.pow(clutchEngagement, 1.45);
        let clutchTorqueNm = clamp(slipRpmDiff * 0.045, -effectiveClutchCap, effectiveClutchCap);

        if (
          clutchTorqueNm < 0 &&
          preset.transmission.hasSlipperClutch &&
          (slipperClutchActive || coupledRpm > preset.redlineRpm)
        ) {
          clutchTorqueNm *= 0.25;
        }

        const rawDriveForceN =
          (clutchTorqueNm * overallRatio * DRIVETRAIN_EFFICIENCY) / tireRadiusM;
        driveForceN = clamp(rawDriveForceN, -maxTireTractionN, maxTireTractionN);

        const integrated = integrateRoadSpeed(driveForceN);
        netAccelMps2 = integrated.accel;
        nextSpeedMps = integrated.nextSpeed;

        const updatedCoupled = computeCoupledRpm(
          preset,
          Math.max(0, nextSpeedMps),
          controls.gearIndex,
          controls.sprocketMod,
        ).coupledRpm;

        const netCrankTorque = engineTorqueNm - clutchTorqueNm;
        const alphaRadPerSec2 = netCrankTorque / Math.max(0.08, flywheelInertia);
        const dRpm = alphaRadPerSec2 * RAD_PER_SEC_TO_RPM * dt;
        const candidateRpm = workingRpm + dRpm;

        if (
          (slipRpmDiff > 0 && candidateRpm <= updatedCoupled) ||
          (slipRpmDiff < 0 && candidateRpm >= updatedCoupled)
        ) {
          nextRpm = clamp(updatedCoupled, 0, mechanicalOverspeedCeiling);
        } else {
          nextRpm = clamp(candidateRpm, 0, mechanicalOverspeedCeiling);
        }
      }

      const stallCutoff =
        gttActive && !riderInput.brakeHeld ? GTT_HARD_BRAKE_STALL_RPM : STALL_RPM_THRESHOLD;

      if (clutchEngagement > 0.65 && (nextRpm < stallCutoff || nextSpeedMps < -0.3)) {
        runState = 'STALLED';
        stallEventOccurred = true;
        kickbackAngleDeg = -13.5;
        nextRpm = 0;
        ecuCutActive = false;
        limiterDwellSec = 0;
      }
    } else {
      driveForceN = 0;
      const integrated = integrateRoadSpeed(0);
      netAccelMps2 = integrated.accel;
      nextSpeedMps = integrated.nextSpeed;
      nextRpm = integrateUnloadedCrankRpm();
    }
  } else if (runState === 'CRANKING') {
    driveForceN = 0;
    const integrated = integrateRoadSpeed(0);
    netAccelMps2 = integrated.accel;
    nextSpeedMps = integrated.nextSpeed;

    const pulseWave = Math.sin(crankTimerSec * Math.PI * 2 * 3.5);
    const crankRpm = STARTER_CRANK_TARGET_RPM + pulseWave * 30;
    nextRpm = workingRpm + (crankRpm - workingRpm) * clamp(dt * 12, 0, 1);
  } else {
    // OFF or STALLED: on an incline without Brake [S], gravity rolls the bike backward!
    driveForceN = 0;
    const integrated = integrateRoadSpeed(0);
    netAccelMps2 = integrated.accel;
    nextSpeedMps = integrated.nextSpeed;

    const spinDownRate = (2600 / Math.max(0.08, flywheelInertia)) * dt;
    nextRpm = Math.max(0, workingRpm - spinDownRate);
    if (nextRpm < 15) {
      nextRpm = 0;
    }
  }

  sharedRevLimiterState = {
    presetId: preset.id,
    ecuCutActive,
    style: preset.revLimiter.style,
    lastThrottle: throttle,
    limiterDwellSec,
    lastShiftGrade,
    lastShiftGradeTimerSec,
    perfectShiftSeq: sharedRevLimiterState.perfectShiftSeq,
  };

  const isOverrunDecel =
    runState === 'RUNNING' && throttle < 0.05 && nextRpm > 3200;

  const soundPressureDba = computeSoundPressureDba({
    exhaust,
    dbKillerInstalled,
    rpm: nextRpm,
    idleRpm: preset.idleRpm,
    redlineRpm: preset.redlineRpm,
    throttle: ecuCutActive ? 0 : effectiveThrottle,
    isRunning: runState === 'RUNNING',
    isCranking: runState === 'CRANKING',
    popActive: false,
  });

  return {
    runState,
    throttle,
    effectiveThrottle,
    clutchEngagement,
    rpm: nextRpm,
    speedMps: nextSpeedMps,
    speedKph: nextSpeedMps * 3.6,
    crankTimerSec,
    flareTimerSec,
    shiftCutTimerSec,
    shiftCutActive,
    slipperActiveTimerSec,
    slipperClutchActive,
    gttActive,
    ecuCutActive,
    lastShiftGrade,
    lastShiftGradeTimerSec,
    starterInterlockBlocked,
    stallEventOccurred,
    kickbackAngleDeg,
    engineTorqueNm,
    engineBrakingTorqueNm,
    isOverrunDecel,
    soundPressureDba,
    driveForceN,
    resistForceN,
    brakeForceN: brakeMagN,
    netAccelMps2,
    finalDriveRatio,
    activeGearRatio,
    overallRatio,
    coupledRpm,
    wheelRps,
    frontTeeth,
    rearTeeth,
  };
}
