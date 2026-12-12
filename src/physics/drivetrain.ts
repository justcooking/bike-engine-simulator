import { EnginePreset } from '../data/engines';
import { computeLiveTorqueNm } from './dyno';
import { RiderInputState } from '../hooks/useRiderControls';

export type DrivetrainMode = 'FREE_REV' | 'ROAD_DYNO';

export type EngineRunState = 'OFF' | 'CRANKING' | 'RUNNING' | 'STALLED';

export interface SprocketMod {
  frontDelta: number;
  rearDelta: number;
}

export interface DrivetrainControls {
  mode: DrivetrainMode;
  gearIndex: number; // 0 = Neutral (N), 1..gears.length = 1st..Nth gear
  inclinePct: number; // 0..12
  sprocketMod: SprocketMod;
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
  starterInterlockBlocked: boolean;
  stallEventOccurred: boolean;
  kickbackAngleDeg: number;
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
  runState: EngineRunState;
}

const GRAVITY = 9.81;
const AIR_DENSITY = 1.225;
const DRIVETRAIN_EFFICIENCY = 0.92;
const STALL_RPM_THRESHOLD = 780;
const GTT_HARD_BRAKE_STALL_RPM = 650;
const SHIFT_CUT_DURATION_SEC = 0.075; // 75ms quickshift cut
const SLIPPER_FEEDBACK_DURATION_SEC = 0.22;
const STARTER_CRANK_TARGET_RPM = 390;
const STARTER_CATCH_SEC = 0.45;
const IGNITION_FLARE_DURATION_SEC = 0.28;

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
  const clampedRpm = Math.max(0, rpm);
  const t = clamp(effectiveThrottle, 0, 1);

  if (clampedRpm <= 120) {
    return 0;
  }

  const blendedTorque = computeLiveTorqueNm(preset, clampedRpm, t);
  const overRevScale =
    clampedRpm > preset.redlineRpm && blendedTorque > 0
      ? Math.max(
          0.12,
          1 - (clampedRpm - preset.redlineRpm) / Math.max(800, preset.maxRpm - preset.redlineRpm),
        )
      : 1.0;

  return blendedTorque > 0 ? blendedTorque * overRevScale : blendedTorque;
}

export function applyGearShift(
  preset: EnginePreset,
  currentGearIndex: number,
  targetGearIndex: number,
  currentRpm: number,
  currentSpeedMps: number,
  sprocketMod: SprocketMod,
  runState: EngineRunState,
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
    };
  }

  const isUpshift = nextGear > currentGearIndex && currentGearIndex >= 1;
  const isDownshiftIntoGear = nextGear >= 1 && nextGear < currentGearIndex;

  let nextRpm = currentRpm;
  let shiftCutTimerSec = 0;
  let slipperActiveTimerSec = 0;

  if (runState === 'RUNNING') {
    if (isUpshift) {
      shiftCutTimerSec = SHIFT_CUT_DURATION_SEC;
      if (currentSpeedMps > 0.4) {
        const { coupledRpm } = computeCoupledRpm(preset, currentSpeedMps, nextGear, sprocketMod);
        nextRpm = clamp(coupledRpm, 400, preset.maxRpm);
      }
    } else if (isDownshiftIntoGear && currentSpeedMps > 0.4) {
      const { coupledRpm } = computeCoupledRpm(preset, currentSpeedMps, nextGear, sprocketMod);
      if (coupledRpm > preset.redlineRpm) {
        if (preset.transmission.hasSlipperClutch) {
          slipperActiveTimerSec = SLIPPER_FEEDBACK_DURATION_SEC;
          nextRpm = clamp(
            preset.redlineRpm + (coupledRpm - preset.redlineRpm) * 0.16,
            preset.idleRpm * 0.7,
            preset.maxRpm,
          );
        } else {
          nextRpm = clamp(coupledRpm, preset.idleRpm * 0.7, preset.maxRpm);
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
  };
}

export function stepDrivetrainPhysics(input: DrivetrainStepInput): DrivetrainStepOutput {
  const { preset, controls, riderInput } = input;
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
  const flywheelInertia = getFlywheelInertiaKgM2(preset);
  const maxClutchTorque =
    preset.transmission.maxClutchTorqueNm ?? Math.max(60, preset.transmission.peakTorqueNm * 2.4);

  // 1. Throttle twist-up, lock clamp, and return-spring decay
  let throttle = clamp(input.currentThrottle, 0, 1);
  const locked = clamp(riderInput.lockedThrottle, 0, 1);

  if (riderInput.throttleUpHeld) {
    const twistRate = riderInput.fastTwistHeld ? 3.8 : 1.45;
    throttle = clamp(throttle + twistRate * dt, 0, 1);
  } else if (locked > 0.005) {
    if (throttle > locked) {
      // Smoothly return down to locked cruise floor when W is released
      throttle = Math.max(locked, throttle - dt * (1.8 + throttle * 1.6));
    } else {
      throttle = locked;
    }
  } else {
    // Natural return-spring decay to 0%
    throttle = Math.max(0, throttle - dt * (1.8 + throttle * 2.4));
  }

  // 2. Progressive clutch engagement (0 = pulled, 1 = engaged)
  let clutchEngagement = clamp(input.currentClutchEngagement, 0, 1);
  if (riderInput.clutchPulledHeld) {
    // Quick lever pull
    clutchEngagement = Math.max(0, clutchEngagement - dt * 12);
  } else if (riderInput.clutchDumpHeld) {
    // 40ms abrupt clutch dump
    clutchEngagement = Math.min(1, clutchEngagement + dt * 25);
  } else {
    // 320ms smooth friction-zone bite sweep (0 -> 1 over ~0.32s)
    clutchEngagement = Math.min(1, clutchEngagement + dt * (1 / 0.32));
  }

  const shiftCutTimerSec = Math.max(0, input.shiftCutTimerSec - dt);
  const slipperActiveTimerSec = Math.max(0, input.slipperActiveTimerSec - dt);
  const shiftCutActive = shiftCutTimerSec > 0;
  const slipperClutchActive = slipperActiveTimerSec > 0;

  const inGear = controls.gearIndex >= 1;
  const starterAllowed = controls.gearIndex === 0 || riderInput.clutchPulledHeld;
  const starterInterlockBlocked = riderInput.starterHeld && !starterAllowed;

  let runState: EngineRunState = input.runState;
  let crankTimerSec = input.crankTimerSec;
  let flareTimerSec = Math.max(0, input.flareTimerSec - dt);
  let stallEventOccurred = false;
  let kickbackAngleDeg = input.kickbackAngleDeg;

  // 3. Engine run-state transitions (OFF / CRANKING / RUNNING / STALLED)
  if (runState === 'OFF' || runState === 'STALLED') {
    if (riderInput.starterHeld && starterAllowed) {
      runState = 'CRANKING';
      crankTimerSec += dt;
      kickbackAngleDeg = 0;
      if (crankTimerSec >= STARTER_CATCH_SEC) {
        runState = 'RUNNING';
        crankTimerSec = 0;
        flareTimerSec = IGNITION_FLARE_DURATION_SEC;
        input.currentRpm = Math.max(input.currentRpm, 1850);
      }
    } else {
      crankTimerSec = Math.max(0, crankTimerSec - dt * 2);
      // Compression kickback bounce (-10° to -16° off TDC) as crank settles after stall/stop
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
        input.currentRpm = Math.max(input.currentRpm, 1850);
      }
    }
  }

  // TVS GTT anti-stall crawl in Gears 1-3 at low/zero rider throttle without heavy braking
  const gttEligible =
    runState === 'RUNNING' &&
    controls.mode === 'ROAD_DYNO' &&
    preset.transmission.hasGTT &&
    controls.gearIndex >= 1 &&
    controls.gearIndex <= 3 &&
    clutchEngagement > 0.55 &&
    throttle < 0.22;

  let gttActive = false;
  let effectiveThrottle = throttle;

  if (gttEligible && input.currentRpm < preset.idleRpm * 1.15 && !riderInput.brakeHeld) {
    gttActive = true;
    effectiveThrottle = Math.max(effectiveThrottle, 0.26);
  }

  if (shiftCutActive || runState !== 'RUNNING') {
    effectiveThrottle = 0;
  }

  // 4. Road resistance & braking forces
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
    controls.mode === 'ROAD_DYNO' && riderInput.brakeHeld
      ? Math.max(1650, massKg * 4.8)
      : 0;

  // 5. Coupled rotational & linear kinematics
  let engineTorqueNm = 0;
  let driveForceN = 0;
  let netAccelMps2 = 0;
  let nextSpeedMps = speedMpsBefore;
  let nextRpm = input.currentRpm;

  const { wheelRps, coupledRpm } = computeCoupledRpm(
    preset,
    speedMpsBefore,
    controls.gearIndex,
    controls.sprocketMod,
  );

  const isCoupledDrive =
    controls.mode === 'ROAD_DYNO' && inGear && clutchEngagement > 0.04 && overallRatio > 0;

  if (runState === 'RUNNING') {
    // Idle governor support when throttle is closed
    const idleGap = preset.idleRpm - input.currentRpm;
    const idleAssistThrottle =
      effectiveThrottle < 0.05 && idleGap > 0
        ? clamp((idleGap / preset.idleRpm) * 0.42, 0, 0.35)
        : 0;

    const rawTorque = computeEngineTorqueNm(
      preset,
      input.currentRpm,
      Math.max(effectiveThrottle, idleAssistThrottle),
    );
    const flareBoost = flareTimerSec > 0 ? 1.35 : 1.0;
    engineTorqueNm = rawTorque * flareBoost;

    if (controls.mode === 'FREE_REV') {
      nextSpeedMps = 0;
      const targetRevRpm =
        flareTimerSec > 0
          ? 1850
          : preset.idleRpm + effectiveThrottle * (preset.maxRpm - preset.idleRpm);
      const torqueAccelRadPerSec2 =
        (engineTorqueNm * 1.6 - (input.currentRpm - preset.idleRpm) * 0.012) / flywheelInertia;
      const targetOmega = (targetRevRpm * 2 * Math.PI) / 60;
      const curOmega = (input.currentRpm * 2 * Math.PI) / 60;
      const blendedOmega =
        curOmega +
        clamp(targetOmega - curOmega, -torqueAccelRadPerSec2 * dt * 0.45, Math.abs(torqueAccelRadPerSec2) * dt * 0.55);
      nextRpm = clamp(
        (blendedOmega * 60) / (2 * Math.PI),
        preset.idleRpm * 0.72,
        preset.maxRpm,
      );
    } else if (isCoupledDrive) {
      // Coupled road kinematics with progressive clutch bite & flywheel inertia
      const clutchTransferFactor = clamp(clutchEngagement, 0, 1);
      const rawDriveForceN =
        (engineTorqueNm * overallRatio * DRIVETRAIN_EFFICIENCY * clutchTransferFactor) /
        tireRadiusM;
      const slipperDampingN = slipperClutchActive ? 450 : 0;
      driveForceN = rawDriveForceN + slipperDampingN;

      const rawAccel = (driveForceN - resistForceN - brakeForceN) / massKg;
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

      // Blend free-engine speed and wheel-coupled RPM according to clutch bite & inertia
      const inertiaBlend = clamp(
        clutchTransferFactor * (0.28 / Math.max(0.08, flywheelInertia)) * dt * 14,
        0.08,
        0.92,
      );
      const revTargetRpm =
        preset.idleRpm + effectiveThrottle * (preset.maxRpm - preset.idleRpm);
      const freeNextRpm =
        input.currentRpm + (revTargetRpm - input.currentRpm) * clamp(dt * 7.5, 0, 1);

      let blendedRpm =
        freeNextRpm * (1 - inertiaBlend) + updatedCoupled * inertiaBlend;

      if (slipperClutchActive && blendedRpm > preset.redlineRpm) {
        blendedRpm = clamp(
          preset.redlineRpm + (blendedRpm - preset.redlineRpm) * 0.16,
          400,
          preset.maxRpm,
        );
      }

      nextRpm = clamp(blendedRpm, 0, preset.maxRpm);

      // Check stall conditions
      const stallCutoff =
        gttActive && !riderInput.brakeHeld ? GTT_HARD_BRAKE_STALL_RPM : STALL_RPM_THRESHOLD;

      if (clutchTransferFactor > 0.65 && nextRpm < stallCutoff) {
        // Heavy flywheel inertia delays stall slightly at near-zero launch
        const stallResistance = flywheelInertia * 3.5;
        if (speedMpsBefore < 1.4 && driveForceN < resistForceN + brakeForceN + stallResistance) {
          runState = 'STALLED';
          stallEventOccurred = true;
          kickbackAngleDeg = -13.5;
          nextRpm = 0;
          nextSpeedMps = Math.max(0, nextSpeedMps - 4.2 * dt);
        } else if (nextRpm < GTT_HARD_BRAKE_STALL_RPM) {
          runState = 'STALLED';
          stallEventOccurred = true;
          kickbackAngleDeg = -12;
          nextRpm = 0;
          nextSpeedMps = Math.max(0, nextSpeedMps - 4.5 * dt);
        }
      }
    } else {
      // Neutral or Clutch Disengaged: coast road speed, spin crank freely with flywheel inertia
      driveForceN = 0;
      const coastAccel = (-resistForceN - brakeForceN) / massKg;
      if (speedMpsBefore <= 0.01 && coastAccel < 0) {
        netAccelMps2 = 0;
        nextSpeedMps = 0;
      } else {
        netAccelMps2 = coastAccel;
        nextSpeedMps = Math.max(0, speedMpsBefore + netAccelMps2 * dt);
      }

      const targetFreeRpm =
        flareTimerSec > 0
          ? 1850
          : preset.idleRpm + effectiveThrottle * (preset.maxRpm - preset.idleRpm);
      const inertiaRate = (780 / Math.max(0.08, flywheelInertia)) * dt;
      const diff = targetFreeRpm - input.currentRpm;
      nextRpm = clamp(
        input.currentRpm + Math.sign(diff) * Math.min(Math.abs(diff), inertiaRate),
        preset.idleRpm * 0.72,
        preset.maxRpm,
      );
    }
  } else if (runState === 'CRANKING') {
    driveForceN = 0;
    const coastAccel = (-resistForceN - brakeForceN) / massKg;
    nextSpeedMps = Math.max(0, speedMpsBefore + coastAccel * dt);
    if (nextSpeedMps <= 0.01 && coastAccel < 0) {
      netAccelMps2 = 0;
      nextSpeedMps = 0;
    } else {
      netAccelMps2 = coastAccel;
    }

    // Rhythmic compression-stroke cranking pulse around 360-420 RPM
    const pulseWave = Math.sin(crankTimerSec * Math.PI * 2 * 3.5);
    const crankRpm = STARTER_CRANK_TARGET_RPM + pulseWave * 30;
    nextRpm = input.currentRpm + (crankRpm - input.currentRpm) * clamp(dt * 12, 0, 1);
  } else {
    // OFF or STALLED
    driveForceN = 0;
    const coastAccel = (-resistForceN - brakeForceN) / massKg;
    if (speedMpsBefore <= 0.01 && coastAccel < 0) {
      netAccelMps2 = 0;
      nextSpeedMps = 0;
    } else {
      netAccelMps2 = coastAccel;
      nextSpeedMps = Math.max(0, speedMpsBefore + netAccelMps2 * dt);
    }

    // Spin crank down cleanly to 0 RPM (no minimum idle clamp)
    const spinDownRate = (2600 / Math.max(0.08, flywheelInertia)) * dt;
    nextRpm = Math.max(0, input.currentRpm - spinDownRate);
    if (nextRpm < 15) {
      nextRpm = 0;
    }
  }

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
    starterInterlockBlocked,
    stallEventOccurred,
    kickbackAngleDeg,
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
