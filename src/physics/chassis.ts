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
  steerHoldSec: number; // Hold duration for exponential ease-in micro-trim
  lastSteerSign: number; // -1 | 0 | +1
  counterSteerFlickTimerSec: number; // 90ms physical counter-steer handlebar flick
  counterSteerFlickSign: number;
  handlebarSteerDeg: number; // Visual handlebar steering yaw (includes 90ms counter-steer flick)
  filteredDriveForceN: number;
  filteredBrakeForceN: number;
  filteredNetAccelMps2: number;
  laneOffsetM: number; // Legacy alias synced with lateralOffsetM
  lateralOffsetM: number; // -4.5..+4.5 tarmac, ±3.8..±4.5 rumble curb, >±4.5 off-road, ±5.6 guardrail
  onRumbleCurb: boolean;
  offRoad: boolean;
  curbVibration: number; // 1 when riding painted rumble curb, else 0
  surfaceDragDecelMps2: number; // Extra deceleration from curb / rough shoulder gravel
  inApexCarve: boolean; // Clean high-speed cornering (>24° lean, >70 km/h on clean tarmac)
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
  onRumbleCurb: boolean;
  offRoad: boolean;
  curbVibration: number;
  surfaceDragDecelMps2: number;
  inApexCarve: boolean;
}

const GRAVITY = 9.81;
const TIRE_MU = 1.08;
const MAX_FORK_TRAVEL_MM = 130;
const LOOP_OUT_ANGLE_DEG = 55;
const COUNTER_STEER_FLICK_SEC = 0.09; // 90ms physical counter-steer flick

// Road lateral geometry (meters from centerline)
const RUMBLE_CURB_INNER_M = 3.8;
const ROAD_EDGE_M = 4.5;
const GUARDRAIL_BOUND_M = 5.6;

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
    steerHoldSec: 0,
    lastSteerSign: 0,
    counterSteerFlickTimerSec: 0,
    counterSteerFlickSign: 0,
    handlebarSteerDeg: 0,
    filteredDriveForceN: 0,
    filteredBrakeForceN: 0,
    filteredNetAccelMps2: 0,
    laneOffsetM: 0,
    lateralOffsetM: 0,
    onRumbleCurb: false,
    offRoad: false,
    curbVibration: 0,
    surfaceDragDecelMps2: 0,
    inApexCarve: false,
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

  // First-order low-pass filter on drive/brake/accel transients for weighty, non-jumpy pitch & fork dive
  const lpfAlpha = 1 - Math.exp(-dt * 14);
  const filteredDriveForceN =
    state.filteredDriveForceN + (input.driveForceN - state.filteredDriveForceN) * lpfAlpha;
  const filteredBrakeForceN =
    state.filteredBrakeForceN + (input.brakeForceN - state.filteredBrakeForceN) * lpfAlpha;
  const filteredNetAccelMps2 =
    state.filteredNetAccelMps2 + (input.netAccelMps2 - state.filteredNetAccelMps2) * lpfAlpha;

  const weightN = massKg * GRAVITY;
  const normalTotalN = weightN * Math.cos(gradeRad);
  const staticFrontN = normalTotalN * staticFrontRatio;
  const staticRearN = normalTotalN * (1 - staticFrontRatio);

  // Longitudinal load transfer: ΔW = (F_net * cgHeightM) / wheelbaseM
  const netLongitudinalForceN = massKg * filteredNetAccelMps2;
  const loadTransferN = (netLongitudinalForceN * cgHeightM) / wheelbaseM;

  const frontLoadN = Math.max(0, staticFrontN - loadTransferN);
  const rearLoadN = Math.max(0, staticRearN + loadTransferN);

  const maxRearGripN = TIRE_MU * Math.max(200, rearLoadN);
  const rearWheelSpinning =
    filteredDriveForceN > maxRearGripN && input.throttle > 0.45 && input.gearIndex >= 1;
  const strongEngineBrakeBackForce =
    filteredDriveForceN < -maxRearGripN * 0.72 || input.slipperClutchActive;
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
    input.gearIndex >= 1 && input.gearIndex <= 3 && filteredDriveForceN > 0 && input.speedMps > 0.3
      ? (liftExcessN / Math.max(1, staticFrontN)) * 220
      : 0;

  const brakeDiveTorque =
    (filteredBrakeForceN / weightN) * 65 +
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
    const springK = 56;
    const dampC = 12.2;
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
    state.frontCompression + (targetFrontComp - state.frontCompression) * clamp(dt * 12, 0, 1);
  const rearCompression =
    state.rearCompression + (targetRearComp - state.rearCompression) * clamp(dt * 12, 0, 1);
  const forkCompressionMm = frontCompression * MAX_FORK_TRAVEL_MM;

  // =========================================================================
  // Buttery Non-Linear Ease-In Steering, Speed-Damped Roll & 90ms Counter-Steer Flick
  // =========================================================================
  const speedMps = Math.max(0, input.speedMps);
  const speedKph = speedMps * 3.6;
  const steerMag = Math.abs(input.steerInput);
  const steerSign = steerMag > 0.03 ? Math.sign(input.steerInput) : 0;

  let steerHoldSec = state.steerHoldSec;
  let counterSteerFlickTimerSec = Math.max(0, state.counterSteerFlickTimerSec - dt);
  let counterSteerFlickSign = state.counterSteerFlickSign;

  if (steerSign !== 0) {
    if (steerSign !== state.lastSteerSign) {
      steerHoldSec = dt;
      // Trigger 90ms physical counter-steer flick in opposite direction on turn initiation above 18 km/h
      if (speedKph > 18) {
        counterSteerFlickTimerSec = COUNTER_STEER_FLICK_SEC;
        counterSteerFlickSign = -steerSign;
      }
    } else {
      steerHoldSec = Math.min(1.5, steerHoldSec + dt);
    }
  } else {
    steerHoldSec = 0;
  }

  // Exponential ease-in curve: 0..180ms gives fine 1°..4° lane-trim micro-adjustments
  const easeInFactor =
    steerSign === 0
      ? 0
      : steerHoldSec < 0.18
        ? 0.08 + 0.92 * Math.pow(steerHoldSec / 0.18, 2.35)
        : 1.0;

  // Speed-damped max roll rate: ~120°/s below 40 km/h -> ~54°/s above 140 km/h
  const speedDampT = clamp((speedKph - 40) / 100, 0, 1);
  const maxRollRateDegPerSec = 120 - speedDampT * 66;
  const selfCenterRateDegPerSec = 130;

  const maxSafeLeanDeg = clamp(4 + (speedKph / 55) * 42, 4, 46);
  let leanAngleDeg = state.leanAngleDeg;

  if (steerSign !== 0) {
    const targetLean = clamp(input.steerInput, -1, 1) * maxSafeLeanDeg;
    const stepDeg = maxRollRateDegPerSec * easeInFactor * dt;
    const diff = targetLean - leanAngleDeg;
    leanAngleDeg += Math.sign(diff) * Math.min(Math.abs(diff), stepDeg);
  } else {
    // Smooth gyroscopic self-centering at 130°/s
    const stepDeg = selfCenterRateDegPerSec * dt;
    if (Math.abs(leanAngleDeg) <= stepDeg) {
      leanAngleDeg = 0;
    } else {
      leanAngleDeg -= Math.sign(leanAngleDeg) * stepDeg;
    }
  }

  // Visual handlebar yaw: 90ms counter-steer flick opposite to turn, then settles into lean
  const flickWave =
    counterSteerFlickTimerSec > 0
      ? Math.sin((counterSteerFlickTimerSec / COUNTER_STEER_FLICK_SEC) * Math.PI) *
        counterSteerFlickSign *
        7.5
      : 0;
  const targetBarDeg = leanAngleDeg * 0.22 + flickWave;
  const handlebarSteerDeg =
    state.handlebarSteerDeg + (targetBarDeg - state.handlebarSteerDeg) * clamp(dt * 24, 0, 1);

  // =========================================================================
  // Real Lateral Cornering: Lean Steer vs. v_mps² Centrifugal Drift & Curbs
  // =========================================================================
  const prevLatM = Number.isFinite(state.lateralOffsetM) ? state.lateralOffsetM : state.laneOffsetM;
  const leanRad = (leanAngleDeg * Math.PI) / 180;

  // Trail-braking ([S] while leaning) slightly loads front tire contact patch for sharper turn-in
  const trailBrakeBite =
    input.brakeHeld && Math.abs(leanAngleDeg) > 8 && speedKph > 25 ? 1.12 : 1.0;

  // Inward lateral steering velocity: v_lat_steer ~ tan(leanRad) * speedFactor
  const speedFactor = speedKph > 2 ? Math.min(7.2, speedMps * 0.24) : 0;
  const offRoadGripScale = Math.abs(prevLatM) > ROAD_EDGE_M ? 0.65 : 1.0;
  const steerLateralMps =
    Math.tan(leanRad) * speedFactor * trailBrakeBite * offRoadGripScale;

  // Centrifugal outward push proportional to v_mps² * roadCurvature
  // Positive roadCurvature (right turn) pushes bike outward to the left (-X)
  const centrifugalDriftMps = -roadCurvature * (speedMps * speedMps) * 0.0052;

  // Soft guardrail guide keeps the bike gently inside ±5.6m without instant crash resets
  let guardrailGuideMps = 0;
  if (Math.abs(prevLatM) > ROAD_EDGE_M + 0.35) {
    const excessM = Math.abs(prevLatM) - (ROAD_EDGE_M + 0.35);
    guardrailGuideMps = -Math.sign(prevLatM) * (1.2 + excessM * 3.8);
  }

  const lateralOffsetM = clamp(
    prevLatM + (steerLateralMps + centrifugalDriftMps + guardrailGuideMps) * dt,
    -GUARDRAIL_BOUND_M,
    GUARDRAIL_BOUND_M,
  );
  const absLatM = Math.abs(lateralOffsetM);

  // Rumble Curb (±3.8m..±4.5m) & Rough Shoulder Off-Road (> ±4.5m)
  const onRumbleCurb = absLatM >= RUMBLE_CURB_INNER_M && absLatM <= ROAD_EDGE_M;
  const offRoad = absLatM > ROAD_EDGE_M;
  const curbVibration = onRumbleCurb && speedKph > 4 ? 1 : 0;

  // Rolling drag deceleration: light on rumble curbs, heavy gravel drag off-road
  let surfaceDragDecelMps2 = 0;
  if (offRoad && speedMps > 0.5) {
    const shoulderDepth = clamp((absLatM - ROAD_EDGE_M) / (GUARDRAIL_BOUND_M - ROAD_EDGE_M), 0, 1);
    surfaceDragDecelMps2 = 2.6 + shoulderDepth * 2.4 + speedMps * 0.14;
  } else if (onRumbleCurb && speedMps > 0.5) {
    surfaceDragDecelMps2 = 0.55 + speedMps * 0.025;
  }

  // Corner Apex Bonus: clean high-speed cornering (>24° lean above 70 km/h inside clean tarmac)
  const inApexCarve =
    Math.abs(leanAngleDeg) > 24 &&
    speedKph > 70 &&
    !onRumbleCurb &&
    !offRoad &&
    absLatM < RUMBLE_CURB_INNER_M;

  const offRoadWarning = (onRumbleCurb || offRoad) && speedKph > 12;

  const spinBonus = rearWheelSpinning ? 1.45 : 1.0;
  const wheelAngleRad =
    (state.wheelAngleRad + ((input.speedMps * spinBonus) / tireRadiusM) * dt) % (Math.PI * 2);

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
      steerHoldSec,
      lastSteerSign: steerSign,
      counterSteerFlickTimerSec,
      counterSteerFlickSign,
      handlebarSteerDeg,
      filteredDriveForceN,
      filteredBrakeForceN,
      filteredNetAccelMps2,
      laneOffsetM: lateralOffsetM,
      lateralOffsetM,
      onRumbleCurb,
      offRoad,
      curbVibration,
      surfaceDragDecelMps2,
      inApexCarve,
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
    onRumbleCurb,
    offRoad,
    curbVibration,
    surfaceDragDecelMps2,
    inApexCarve,
  };
}
