import type { EnginePreset } from '../data/engines';

export type DrivetrainMode = 'FREE_REV' | 'ROAD_DYNO';

export interface SprocketMod {
  frontDelta: number;
  rearDelta: number;
}

export interface DrivetrainControls {
  mode: DrivetrainMode;
  gearIndex: number; // 0 = Neutral (N), 1..gears.length = 1st..Nth gear
  clutchHeld: boolean;
  rearBrakeHeld: boolean;
  throttle: number; // 0..1
  inclinePct: number; // 0..12
  sprocketMod: SprocketMod;
}

export interface DrivetrainStepInput {
  preset: EnginePreset;
  controls: DrivetrainControls;
  dt: number;
  currentRpm: number;
  currentSpeedMps: number;
  isStalled: boolean;
  shiftCutTimerSec: number;
  slipperActiveTimerSec: number;
}

export interface DrivetrainStepOutput {
  rpm: number;
  speedMps: number;
  speedKph: number;
  isStalled: boolean;
  shiftCutTimerSec: number;
  shiftCutActive: boolean;
  slipperActiveTimerSec: number;
  slipperClutchActive: boolean;
  gttActive: boolean;
  effectiveThrottle: number;
  engineTorqueNm: number;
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
  isStalled: boolean;
}

const GRAVITY = 9.81;
const AIR_DENSITY = 1.225;
const DRIVETRAIN_EFFICIENCY = 0.92;
const STALL_RPM_THRESHOLD = 950;
const SHIFT_CUT_DURATION_SEC = 0.09; // 90ms
const SLIPPER_FEEDBACK_DURATION_SEC = 0.22;

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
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
  const safeSpeed = Math.max(0, speedMps);
  const wheelRps = safeSpeed / Math.max(0.5, preset.chassis.tireCircumferenceM);
  const overallRatio = getOverallRatio(preset, gearIndex, sprocketMod);
  const coupledRpm = wheelRps * overallRatio * 60;
  return { wheelRps, overallRatio, coupledRpm };
}

export function computeEngineTorqueNm(
  preset: EnginePreset,
  rpm: number,
  effectiveThrottle: number,
): number {
  const { peakTorqueNm, peakTorqueRpm } = preset.transmission;
  const clampedRpm = Math.max(0, rpm);
  const t = clamp(effectiveThrottle, 0, 1);

  if (clampedRpm <= 250) {
    return 0;
  }

  // Smooth bell-like torque curve centered near peakTorqueRpm with broad mid-range retention
  const peakNorm = Math.max(1200, peakTorqueRpm);
  const ratio = clampedRpm / peakNorm;
  const widthFactor = 0.58;
  const curveShape = Math.exp(-Math.pow((ratio - 1.0) / widthFactor, 2));
  const baseCurve = 0.58 + 0.42 * curveShape;

  // Taper slightly past redline to simulate valve float / fuel cut
  const overRevFactor =
    clampedRpm > preset.redlineRpm
      ? Math.max(0.15, 1 - (clampedRpm - preset.redlineRpm) / Math.max(800, preset.maxRpm - preset.redlineRpm))
      : 1.0;

  const fullThrottleTorque = peakTorqueNm * baseCurve * overRevFactor;

  // Engine pumping / braking drag increases with RPM and closed throttle
  const rpmFraction = clamp(clampedRpm / Math.max(3000, preset.maxRpm), 0, 1.2);
  const pumpingLossNm = peakTorqueNm * (0.04 + 0.14 * rpmFraction) * (1 - t * 0.85);

  // Idle / low-throttle positive torque vs overrun drag
  const idleSupportNm =
    t < 0.08 && clampedRpm < preset.idleRpm * 1.15
      ? peakTorqueNm * 0.14 * (1 - clampedRpm / (preset.idleRpm * 1.15))
      : 0;

  const grossTorque = fullThrottleTorque * t + idleSupportNm;
  return grossTorque - pumpingLossNm;
}

export function applyGearShift(
  preset: EnginePreset,
  currentGearIndex: number,
  targetGearIndex: number,
  currentRpm: number,
  currentSpeedMps: number,
  sprocketMod: SprocketMod,
  wasStalled: boolean,
): GearShiftResult {
  const maxGear = preset.transmission.gears.length;
  const nextGear = clamp(Math.round(targetGearIndex), 0, maxGear);

  if (nextGear === currentGearIndex) {
    return {
      gearIndex: currentGearIndex,
      shiftCutTimerSec: 0,
      slipperActiveTimerSec: 0,
      rpm: currentRpm,
      isStalled: wasStalled,
    };
  }

  const isUpshift = nextGear > currentGearIndex && currentGearIndex >= 1;
  const isDownshiftIntoGear = nextGear >= 1 && nextGear < currentGearIndex;

  let nextRpm = currentRpm;
  let nextStalled = wasStalled;
  let shiftCutTimerSec = 0;
  let slipperActiveTimerSec = 0;

  if (isUpshift) {
    shiftCutTimerSec = SHIFT_CUT_DURATION_SEC;
    if (!wasStalled && currentSpeedMps > 0.4) {
      const { coupledRpm } = computeCoupledRpm(preset, currentSpeedMps, nextGear, sprocketMod);
      nextRpm = clamp(coupledRpm, preset.idleRpm * 0.75, preset.maxRpm);
    }
  } else if (isDownshiftIntoGear && !wasStalled && currentSpeedMps > 0.4) {
    const { coupledRpm } = computeCoupledRpm(preset, currentSpeedMps, nextGear, sprocketMod);
    if (coupledRpm > preset.redlineRpm) {
      if (preset.transmission.hasSlipperClutch) {
        slipperActiveTimerSec = SLIPPER_FEEDBACK_DURATION_SEC;
        // Slipper clutch bleeds excess rear-wheel back-torque instead of spiking above redline
        nextRpm = clamp(
          preset.redlineRpm + (coupledRpm - preset.redlineRpm) * 0.18,
          preset.idleRpm,
          preset.maxRpm,
        );
      } else {
        nextRpm = clamp(coupledRpm, preset.idleRpm, preset.maxRpm);
      }
    } else {
      nextRpm = clamp(coupledRpm, preset.idleRpm * 0.75, preset.redlineRpm);
    }
  }

  if (nextGear === 0 && wasStalled) {
    nextStalled = false;
    nextRpm = 0;
  }

  return {
    gearIndex: nextGear,
    shiftCutTimerSec,
    slipperActiveTimerSec,
    rpm: nextRpm,
    isStalled: nextStalled,
  };
}

export function stepDrivetrainPhysics(input: DrivetrainStepInput): DrivetrainStepOutput {
  const { preset, controls } = input;
  const dt = clamp(input.dt, 0.001, 0.05);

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

  const shiftCutTimerSec = Math.max(0, input.shiftCutTimerSec - dt);
  const slipperActiveTimerSec = Math.max(0, input.slipperActiveTimerSec - dt);
  const shiftCutActive = shiftCutTimerSec > 0;
  const slipperClutchActive = slipperActiveTimerSec > 0;

  const inGear = controls.gearIndex >= 1;
  const isCoupled =
    controls.mode === 'ROAD_DYNO' && inGear && !controls.clutchHeld && !input.isStalled;

  // Glide Through Technology (GTT) anti-stall idle stepper in Gears 1-3
  const gttEligible =
    controls.mode === 'ROAD_DYNO' &&
    preset.transmission.hasGTT &&
    controls.gearIndex >= 1 &&
    controls.gearIndex <= 3 &&
    !controls.clutchHeld &&
    !input.isStalled;

  const { wheelRps, coupledRpm } = computeCoupledRpm(
    preset,
    input.currentSpeedMps,
    controls.gearIndex,
    controls.sprocketMod,
  );

  let gttActive = false;
  let effectiveThrottle = clamp(controls.throttle, 0, 1);

  if (gttEligible && input.currentRpm < preset.idleRpm * 1.18 && controls.throttle < 0.25) {
    gttActive = true;
    effectiveThrottle = Math.max(effectiveThrottle, 0.24);
  }

  if (shiftCutActive) {
    effectiveThrottle = 0;
  }

  let isStalled = input.isStalled;
  // Allow user to restart a stalled engine by applying throttle in Neutral or pulling clutch
  if (isStalled && (!inGear || controls.clutchHeld || controls.throttle > 0.25)) {
    isStalled = false;
  }

  const engineTorqueNm = isStalled
    ? 0
    : computeEngineTorqueNm(preset, input.currentRpm, effectiveThrottle);

  // Road load forces
  const inclineRad = Math.atan(clamp(controls.inclinePct, 0, 12) / 100);
  const speedMpsBefore = Math.max(0, input.currentSpeedMps);
  const rollingForceN =
    controls.mode === 'ROAD_DYNO' && speedMpsBefore > 0.05
      ? crr * massKg * GRAVITY * Math.cos(inclineRad)
      : 0;
  const aeroDragForceN =
    controls.mode === 'ROAD_DYNO'
      ? 0.5 * AIR_DENSITY * dragAreaM2 * speedMpsBefore * speedMpsBefore
      : 0;
  const gradeForceN =
    controls.mode === 'ROAD_DYNO' ? massKg * GRAVITY * Math.sin(inclineRad) : 0;
  const resistForceN = rollingForceN + aeroDragForceN + gradeForceN;

  const brakeForceN =
    controls.mode === 'ROAD_DYNO' && controls.rearBrakeHeld
      ? Math.max(1400, massKg * 4.2)
      : 0;

  let driveForceN = 0;
  let netAccelMps2 = 0;
  let nextSpeedMps = speedMpsBefore;
  let nextRpm = input.currentRpm;

  if (controls.mode === 'FREE_REV') {
    nextSpeedMps = 0;
    const revTargetRpm = isStalled
      ? 0
      : preset.idleRpm + effectiveThrottle * (preset.maxRpm - preset.idleRpm);
    const rpmRate = effectiveThrottle > 0.05 ? 6200 : 4100;
    const diff = revTargetRpm - input.currentRpm;
    const step = Math.sign(diff) * Math.min(Math.abs(diff), rpmRate * dt);
    nextRpm = clamp(input.currentRpm + step, isStalled ? 0 : preset.idleRpm * 0.85, preset.maxRpm);
  } else if (isCoupled && overallRatio > 0) {
    // Coupled road kinematics: rear wheel speed and engine RPM move together
    const rawDriveForceN =
      (engineTorqueNm * overallRatio * DRIVETRAIN_EFFICIENCY) / tireRadiusM;
    const slipperDampingN = slipperClutchActive ? 450 : 0;
    driveForceN = rawDriveForceN + slipperDampingN;

    const rawAccel = (driveForceN - resistForceN - brakeForceN) / massKg;
    // Prevent crawling backward from engine braking alone if already stopped
    if (speedMpsBefore <= 0.01 && rawAccel < 0) {
      netAccelMps2 = 0;
      nextSpeedMps = 0;
    } else {
      netAccelMps2 = rawAccel;
      nextSpeedMps = Math.max(0, speedMpsBefore + netAccelMps2 * dt);
    }

    const updatedCoupled = computeCoupledRpm(
      preset,
      nextSpeedMps,
      controls.gearIndex,
      controls.sprocketMod,
    ).coupledRpm;

    if (slipperClutchActive && updatedCoupled > preset.redlineRpm) {
      nextRpm = clamp(
        preset.redlineRpm + (updatedCoupled - preset.redlineRpm) * 0.16,
        preset.idleRpm,
        preset.maxRpm,
      );
    } else {
      nextRpm = clamp(updatedCoupled, 0, preset.maxRpm);
    }

    if (nextRpm < STALL_RPM_THRESHOLD) {
      if (gttActive && nextSpeedMps > 0.2) {
        // GTT keeps engine alive above stall threshold at low crawl speeds
        nextRpm = Math.max(nextRpm, STALL_RPM_THRESHOLD + 120);
      } else {
        isStalled = true;
        nextRpm = 0;
        // Stalled engine coupled to rear wheel drags bike to a halt
        nextSpeedMps = Math.max(0, nextSpeedMps - 3.8 * dt);
      }
    }
  } else {
    // Neutral or Clutch Pulled: bike coasts under road/brake/grade loads; engine free-revs
    driveForceN = 0;
    const coastAccel = (-resistForceN - brakeForceN) / massKg;
    if (speedMpsBefore <= 0.01 && coastAccel < 0) {
      netAccelMps2 = 0;
      nextSpeedMps = 0;
    } else {
      netAccelMps2 = coastAccel;
      nextSpeedMps = Math.max(0, speedMpsBefore + netAccelMps2 * dt);
    }

    if (isStalled) {
      nextRpm = 0;
    } else {
      const targetFreeRpm =
        preset.idleRpm + effectiveThrottle * (preset.maxRpm - preset.idleRpm);
      const rate = effectiveThrottle > 0.05 ? 6400 : 4200;
      const diff = targetFreeRpm - input.currentRpm;
      nextRpm = clamp(
        input.currentRpm + Math.sign(diff) * Math.min(Math.abs(diff), rate * dt),
        preset.idleRpm * 0.85,
        preset.maxRpm,
      );
    }
  }

  return {
    rpm: nextRpm,
    speedMps: nextSpeedMps,
    speedKph: nextSpeedMps * 3.6,
    isStalled,
    shiftCutTimerSec,
    shiftCutActive,
    slipperActiveTimerSec,
    slipperClutchActive,
    gttActive,
    effectiveThrottle,
    engineTorqueNm,
    driveForceN,
    resistForceN,
    brakeForceN,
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
