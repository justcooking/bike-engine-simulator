import type { EnginePreset } from '../data/engines';
import { getRouteSampleAtDistance } from '../data/routes';
import type { RoadRouteId } from '../data/routes';
import type { EngineRunState } from './drivetrain';

export interface ChassisState {
  distanceM: number;
  pitchAngleDeg: number; // + = nose up (wheelie), - = nose down (fork dive)
  pitchRateDegPerSec: number;
  frontCompression: number; // 0 (extended / airborne) .. 1 (bottomed out)
  rearCompression: number; // 0 .. 1
  forkCompressionMm: number; // 0..130mm live fork travel
  leanAngleDeg: number; // -46 (left) .. +46 (right)
  laneOffsetM: number; // -3.6 (left edge) .. +3.6 (right edge)
  roadCurvature: number;
  roadSectionLabel: string;
  offRoadWarning: boolean;
  frontWheelOffGround: boolean;
  rearWheelSpinning: boolean;
  rearWheelHop: boolean;
  loopOutWarning: boolean;
  loopOutTimerSec: number;
  wheelAngleRad: number;
  sprintActive: boolean;
  sprintArmed: boolean;
  sprintElapsedSec: number;
  time0To60Sec: number | null;
  time0To100Sec: number | null;
  topSpeedKph: number;
}

export interface ChassisStepInput {
  preset: EnginePreset;
  routeId: RoadRouteId;
  manualInclinePct: number;
  steerInput: number; // -1 (left) .. +1 (right)
  dt: number;
  speedMps: number;
  netAccelMps2: number;
  driveForceN: number;
  brakeForceN: number;
  engineBrakingTorqueNm: number;
  overallRatio: number;
  slipperClutchActive: boolean;
  runState: EngineRunState;
  clutchEngagement: number;
  throttle: number;
  gearIndex: number;
  brakeHeld: boolean;
  state: ChassisState;
}

export interface ChassisStepOutput {
  state: ChassisState;
  roadGradePct: number;
  roadCurvature: number;
  roadSectionLabel: string;
  frontLoadN: number;
  rearLoadN: number;
  loadTransferN: number;
}

const GRAVITY = 9.81;
const TIRE_MU = 1.08;
const MAX_FORK_TRAVEL_MM = 130;
const LOOP_OUT_ANGLE_DEG = 55;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function createInitialChassisState(): ChassisState {
  return {
    distanceM: 0,
    pitchAngleDeg: 0,
    pitchRateDegPerSec: 0,
    frontCompression: 0.34,
    rearCompression: 0.38,
    forkCompressionMm: 44,
    leanAngleDeg: 0,
    laneOffsetM: 0,
    roadCurvature: 0,
    roadSectionLabel: 'LAUNCH STRAIGHT',
    offRoadWarning: false,
    frontWheelOffGround: false,
    rearWheelSpinning: false,
    rearWheelHop: false,
    loopOutWarning: false,
    loopOutTimerSec: 0,
    wheelAngleRad: 0,
    sprintActive: false,
    sprintArmed: true,
    sprintElapsedSec: 0,
    time0To60Sec: null,
    time0To100Sec: null,
    topSpeedKph: 0,
  };
}

function getChassisGeometry(preset: EnginePreset): {
  wheelbaseM: number;
  cgHeightM: number;
  staticFrontRatio: number;
} {
  switch (preset.id) {
    case 'duke-390-single':
      return { wheelbaseM: 1.353, cgHeightM: 0.62, staticFrontRatio: 0.49 };
    case 'z900-inline4':
      return { wheelbaseM: 1.455, cgHeightM: 0.61, staticFrontRatio: 0.5 };
    case 'ronin-225-single':
      return { wheelbaseM: 1.357, cgHeightM: 0.59, staticFrontRatio: 0.48 };
    case 'interceptor-650-twin':
      return { wheelbaseM: 1.4, cgHeightM: 0.58, staticFrontRatio: 0.47 };
    case 'cb350-single':
    default:
      return { wheelbaseM: 1.441, cgHeightM: 0.58, staticFrontRatio: 0.47 };
  }
}

export function stepChassisPhysics(input: ChassisStepInput): ChassisStepOutput {
  const { preset, routeId, state } = input;
  const dt = clamp(input.dt, 0.001, 0.05);
  const massKg = Math.max(80, preset.chassis.massKg);
  const tireRadiusM = Math.max(0.2, preset.chassis.tireCircumferenceM / (2 * Math.PI));
  const { wheelbaseM, cgHeightM, staticFrontRatio } = getChassisGeometry(preset);

  const nextDistanceM = Math.max(0, state.distanceM + input.speedMps * dt);
  const routeSample = getRouteSampleAtDistance(routeId, nextDistanceM, input.manualInclinePct);
  const roadGradePct = routeSample.gradePct;
  const roadCurvature = routeSample.curvature;
  const gradeRad = Math.atan(roadGradePct / 100);

  const weightN = massKg * GRAVITY;
  const normalTotalN = weightN * Math.cos(gradeRad);
  const staticFrontN = normalTotalN * staticFrontRatio;
  const staticRearN = normalTotalN * (1 - staticFrontRatio);

  // Longitudinal load transfer: ΔW = (F_net * cgHeightM) / wheelbaseM
  const netLongitudinalForceN = massKg * input.netAccelMps2;
  const loadTransferN = (netLongitudinalForceN * cgHeightM) / wheelbaseM;

  const frontLoadN = Math.max(0, staticFrontN - loadTransferN);
  const rearLoadN = Math.max(0, staticRearN + loadTransferN);

  const maxRearGripN = TIRE_MU * Math.max(200, rearLoadN);
  const rearWheelSpinning =
    input.driveForceN > maxRearGripN && input.throttle > 0.45 && input.gearIndex >= 1;
  const strongEngineBrakeBackForce =
    input.driveForceN < -maxRearGripN * 0.72 || input.slipperClutchActive;
  const rearWheelHop =
    strongEngineBrakeBackForce &&
    Math.abs(input.speedMps) > 3.5 &&
    (!preset.transmission.hasSlipperClutch || input.slipperClutchActive);

  // Pitch, Fork Dive & Wheelie rigid-body dynamics
  let pitchAngleDeg = state.pitchAngleDeg;
  let pitchRateDegPerSec = state.pitchRateDegPerSec;
  let loopOutTimerSec = Math.max(0, state.loopOutTimerSec - dt);
  let loopOutWarning = loopOutTimerSec > 0;

  const liftExcessN = Math.max(0, loadTransferN - staticFrontN * 0.68);
  const wheelieDriveTorque =
    input.gearIndex >= 1 && input.gearIndex <= 3 && input.driveForceN > 0 && input.speedMps > 0.3
      ? (liftExcessN / Math.max(1, staticFrontN)) * 220
      : 0;

  const brakeDiveTorque =
    (input.brakeForceN / weightN) * 65 +
    (input.engineBrakingTorqueNm > 1 && input.overallRatio > 0
      ? Math.min(28, (input.engineBrakingTorqueNm * input.overallRatio) / 95)
      : 0);

  if (wheelieDriveTorque > 4 || pitchAngleDeg > 1.5) {
    const gravityRestore = 46 * Math.sin((Math.max(0, pitchAngleDeg) * Math.PI) / 180) + 28;
    const rearBrakeSave = input.brakeHeld ? 165 : 0;
    const pitchAccel =
      wheelieDriveTorque - gravityRestore - rearBrakeSave - pitchRateDegPerSec * 3.1;
    pitchRateDegPerSec += pitchAccel * dt;
    pitchAngleDeg += pitchRateDegPerSec * dt;

    if (pitchAngleDeg < 0) {
      pitchAngleDeg = 0;
      pitchRateDegPerSec = -pitchRateDegPerSec * 0.2;
    }

    if (pitchAngleDeg > LOOP_OUT_ANGLE_DEG) {
      loopOutWarning = true;
      loopOutTimerSec = 1.8;
      pitchAngleDeg = 20;
      pitchRateDegPerSec = -48;
    }
  } else {
    const targetGroundedPitchDeg = clamp(
      (loadTransferN / weightN) * 14 - brakeDiveTorque * 0.14,
      -8.5,
      5.0,
    );
    const springK = 58;
    const dampC = 11.5;
    const pitchAccel =
      (targetGroundedPitchDeg - pitchAngleDeg) * springK - pitchRateDegPerSec * dampC;
    pitchRateDegPerSec += pitchAccel * dt;
    pitchAngleDeg = clamp(pitchAngleDeg + pitchRateDegPerSec * dt, -9.5, 58);
  }

  const frontWheelOffGround = pitchAngleDeg > 3.2;

  const targetFrontComp = frontWheelOffGround
    ? 0.04
    : clamp(
        0.32 +
          ((frontLoadN - staticFrontN) / Math.max(1, staticFrontN)) * 0.42 +
          (input.brakeHeld ? 0.24 : 0),
        0.05,
        0.96,
      );
  const targetRearComp = clamp(
    0.36 +
      ((rearLoadN - staticRearN) / Math.max(1, staticRearN)) * 0.38 +
      (frontWheelOffGround ? 0.18 : 0),
    0.08,
    0.96,
  );

  const frontCompression =
    state.frontCompression + (targetFrontComp - state.frontCompression) * clamp(dt * 14, 0, 1);
  const rearCompression =
    state.rearCompression + (targetRearComp - state.rearCompression) * clamp(dt * 14, 0, 1);
  const forkCompressionMm = frontCompression * MAX_FORK_TRAVEL_MM;

  // Counter-steering Lean Angle (-46°..+46°) & Centrifugal Curve Drift
  const speedKph = Math.max(0, input.speedMps * 3.6);
  const maxSafeLeanDeg = clamp(4 + (speedKph / 55) * 42, 4, 46);
  const targetLeanDeg = clamp(input.steerInput, -1, 1) * maxSafeLeanDeg;
  const leanRate = 8.5;
  const leanAngleDeg =
    state.leanAngleDeg + (targetLeanDeg - state.leanAngleDeg) * clamp(dt * leanRate, 0, 1);

  // Lateral steering velocity from lean vs outward centrifugal drift in curves
  const leanRad = (leanAngleDeg * Math.PI) / 180;
  const steerLateralMps =
    speedKph > 2 ? Math.tan(leanRad) * Math.min(5.2, input.speedMps * 0.32) : 0;
  // Positive roadCurvature (right turn) pushes bike outward to the left (-laneOffsetM)
  const centrifugalDriftMps =
    -roadCurvature * Math.pow(Math.max(0, input.speedMps), 1.65) * 0.038;
  // Gentle self-centering on straightaways when rider isn't steering
  const gentleCenterPull =
    Math.abs(input.steerInput) < 0.05 && Math.abs(roadCurvature) < 0.04
      ? -state.laneOffsetM * 0.35
      : 0;

  const laneOffsetM = clamp(
    state.laneOffsetM + (steerLateralMps + centrifugalDriftMps + gentleCenterPull) * dt,
    -3.8,
    3.8,
  );
  const offRoadWarning = Math.abs(laneOffsetM) > 2.75 && speedKph > 12;

  const spinBonus = rearWheelSpinning ? 1.45 : 1.0;
  const wheelAngleRad =
    (state.wheelAngleRad + ((input.speedMps * spinBonus) / tireRadiusM) * dt) % (Math.PI * 2);

  // Automatic 0-60 & 0-100 km/h Drag Sprint Timer
  let sprintActive = state.sprintActive;
  let sprintArmed = state.sprintArmed;
  let sprintElapsedSec = state.sprintElapsedSec;
  let time0To60Sec = state.time0To60Sec;
  let time0To100Sec = state.time0To100Sec;
  const topSpeedKph = Math.max(state.topSpeedKph, speedKph);

  if (speedKph < 0.8) {
    sprintArmed = true;
    sprintActive = false;
    sprintElapsedSec = 0;
  } else if (sprintArmed && !sprintActive && speedKph >= 1.2) {
    sprintActive = true;
    sprintArmed = false;
    sprintElapsedSec = 0;
    time0To60Sec = null;
    time0To100Sec = null;
  } else if (sprintActive) {
    sprintElapsedSec += dt;
    if (time0To60Sec === null && speedKph >= 60) {
      time0To60Sec = sprintElapsedSec;
    }
    if (time0To100Sec === null && speedKph >= 100) {
      time0To100Sec = sprintElapsedSec;
      sprintActive = false;
    }
  }

  return {
    state: {
      distanceM: nextDistanceM,
      pitchAngleDeg,
      pitchRateDegPerSec,
      frontCompression,
      rearCompression,
      forkCompressionMm,
      leanAngleDeg,
      laneOffsetM,
      roadCurvature,
      roadSectionLabel: routeSample.sectionLabel,
      offRoadWarning,
      frontWheelOffGround,
      rearWheelSpinning,
      rearWheelHop,
      loopOutWarning,
      loopOutTimerSec,
      wheelAngleRad,
      sprintActive,
      sprintArmed,
      sprintElapsedSec,
      time0To60Sec,
      time0To100Sec,
      topSpeedKph,
    },
    roadGradePct,
    roadCurvature,
    roadSectionLabel: routeSample.sectionLabel,
    frontLoadN,
    rearLoadN,
    loadTransferN,
  };
}
