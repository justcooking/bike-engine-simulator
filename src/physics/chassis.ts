import type { EnginePreset } from '../data/engines';
import type { EngineRunState } from './drivetrain';

export type RoadRouteId = 'flat-drag' | 'western-ghats';

export interface RoadRouteProfile {
  id: RoadRouteId;
  name: string;
  shortName: string;
  description: string;
}

export const ROAD_ROUTES: readonly RoadRouteProfile[] = [
  {
    id: 'flat-drag',
    name: 'Flat Drag & Highway Strip',
    shortName: 'Flat Drag Strip',
    description: '0% flat runway with automatic 0–60 km/h, 0–100 km/h sprint timer and top-speed trap.',
  },
  {
    id: 'western-ghats',
    name: 'Western Ghats Hairpin Climb',
    shortName: 'Western Ghats Climb',
    description:
      'Rolling 0% → 8% → 14% mountain hairpins to test tall-gear lugging, short-gear punch, and hill-start clutch control.',
  },
];

export interface ChassisState {
  distanceM: number;
  pitchAngleDeg: number; // + = nose up (wheelie), - = nose down (fork dive)
  pitchRateDegPerSec: number;
  frontCompression: number; // 0 (extended / airborne) .. 1 (bottomed out)
  rearCompression: number; // 0 .. 1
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
  roadElevationM: number;
  frontLoadN: number;
  rearLoadN: number;
  loadTransferN: number;
}

const GRAVITY = 9.81;
const TIRE_MU = 1.08;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function createInitialChassisState(): ChassisState {
  return {
    distanceM: 0,
    pitchAngleDeg: 0,
    pitchRateDegPerSec: 0,
    frontCompression: 0.34,
    rearCompression: 0.38,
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

/**
 * Returns the live road grade (%) at a given distance along the route.
 * Western Ghats Hairpin Climb progresses smoothly from 0% -> 8% -> 14% grades.
 */
export function getRoadGradePctAtDistance(routeId: RoadRouteId, distanceM: number): number {
  if (routeId === 'flat-drag') {
    return 0;
  }

  const d = Math.max(0, distanceM);
  if (d < 35) {
    // Flat launch staging pad before the climb begins
    return 0;
  }

  const climbDist = d - 35;
  const cycle = climbDist % 520;

  // Smooth profile: 0% -> 8% (first hairpin ramp) -> 14% (steep switchback) -> 6% breather -> 12%
  if (cycle < 110) {
    return 8.0 * smoothstep(0, 110, cycle);
  }
  if (cycle < 230) {
    return 8.0 + 6.0 * smoothstep(110, 230, cycle);
  }
  if (cycle < 340) {
    return 14.0 - 7.0 * smoothstep(230, 340, cycle);
  }
  if (cycle < 450) {
    return 7.0 + 6.5 * smoothstep(340, 450, cycle);
  }
  return 13.5 - 5.5 * smoothstep(450, 520, cycle);
}

export function getRoadElevationAtDistance(routeId: RoadRouteId, distanceM: number): number {
  if (routeId === 'flat-drag') {
    return 0;
  }
  // Fast low-step trapezoidal estimate for visual hill contour
  const safeD = Math.max(0, distanceM);
  const steps = 16;
  const stepSize = safeD / steps;
  let elev = 0;
  for (let i = 0; i < steps; i++) {
    const mid = (i + 0.5) * stepSize;
    elev += (getRoadGradePctAtDistance(routeId, mid) / 100) * stepSize;
  }
  return elev;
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
  const roadGradePct = getRoadGradePctAtDistance(routeId, nextDistanceM);
  const roadElevationM = getRoadElevationAtDistance(routeId, nextDistanceM);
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

  // Rear tire traction & wheel hop checks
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

  // Wheelie lift threshold: high forward drive force & front unloading in low gears
  const liftExcessN = Math.max(0, loadTransferN - staticFrontN * 0.68);
  const wheelieDriveTorque =
    input.gearIndex >= 1 && input.gearIndex <= 3 && input.driveForceN > 0 && input.speedMps > 0.3
      ? (liftExcessN / Math.max(1, staticFrontN)) * 220
      : 0;

  // Braking & closed-throttle engine braking create nose-down pitching moment (fork dive)
  const brakeDiveTorque =
    (input.brakeForceN / weightN) * 65 +
    (input.engineBrakingTorqueNm > 1 && input.overallRatio > 0
      ? Math.min(28, (input.engineBrakingTorqueNm * input.overallRatio) / 95)
      : 0);

  if (wheelieDriveTorque > 4 || pitchAngleDeg > 1.5) {
    // Airborne front wheel / wheelie regime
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

    if (pitchAngleDeg > 58) {
      loopOutWarning = true;
      loopOutTimerSec = 1.8;
      pitchAngleDeg = 22;
      pitchRateDegPerSec = -48;
    }
  } else {
    // Grounded suspension pitch (subtle squat under accel, fork dive under braking/engine braking)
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
    pitchAngleDeg = clamp(pitchAngleDeg + pitchRateDegPerSec * dt, -9.5, 62);
  }

  const frontWheelOffGround = pitchAngleDeg > 3.2;

  // Spring-damper suspension compression (0 = fully extended, 1 = fully compressed)
  const targetFrontComp = frontWheelOffGround
    ? 0.04
    : clamp(0.32 + ((frontLoadN - staticFrontN) / Math.max(1, staticFrontN)) * 0.42 + (input.brakeHeld ? 0.24 : 0), 0.05, 0.96);
  const targetRearComp = clamp(
    0.36 + ((rearLoadN - staticRearN) / Math.max(1, staticRearN)) * 0.38 + (frontWheelOffGround ? 0.18 : 0),
    0.08,
    0.96,
  );

  const frontCompression =
    state.frontCompression + (targetFrontComp - state.frontCompression) * clamp(dt * 14, 0, 1);
  const rearCompression =
    state.rearCompression + (targetRearComp - state.rearCompression) * clamp(dt * 14, 0, 1);

  // Wheel rotation angle synced to exact linear velocity (plus spin burst if rear spins)
  const spinBonus = rearWheelSpinning ? 1.45 : 1.0;
  const wheelAngleRad =
    (state.wheelAngleRad + ((input.speedMps * spinBonus) / tireRadiusM) * dt) % (Math.PI * 2);

  // Automatic 0-60 & 0-100 km/h Drag Sprint Timer
  const speedKph = Math.max(0, input.speedMps * 3.6);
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
    roadElevationM,
    frontLoadN,
    rearLoadN,
    loadTransferN,
  };
}
