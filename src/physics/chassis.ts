import type { EnginePreset } from '../data/engines';
import { getRouteSampleAtDistance } from '../data/routes';
import type { RoadRouteId } from '../data/routes';
import type { EngineRunState } from './drivetrain';

export interface ChassisState {
  distanceM: number;
  laneOffsetM: number; // Alias kept in sync with lateralOffsetM (-4.5 .. +4.5 m)
  lateralOffsetM: number; // Explicit lateral position across 9.0m tarmac (-4.5 .. +4.5 m)
  lateralVelMps: number; // Lateral velocity for crisp lane-to-lane weaving & zero-overshoot settle
  leanAngleDeg: number; // -45° (left) .. +45° (right)
  yawAngleDeg: number; // Subtle turn-in heading yaw (-12° .. +12°) for tactile visual carving
  handlebarSteerDeg: number; // Low-speed steering & counter-steer bar angle
  pitchAngleDeg: number; // Negative = brake nose dive, positive = wheelie lift
  frontCompression: number; // 0..1 normalized fork travel
  forkCompressionMm: number; // 0..130 mm live front fork travel
  rearCompression: number; // 0..1 normalized rear shock travel
  wheelAngleRad: number; // Accumulated tire rotation
  roadGradePct: number;
  roadCurvature: number;
  frontWheelOffGround: boolean;
  loopOutWarning: boolean;
  rearWheelSpinning: boolean;
  rearWheelHop: boolean;
  offRoadWarning: boolean;
  offRoad: boolean; // |lateralOffsetM| > 4.2m
  onRumbleCurb: boolean; // 3.8m <= |lateralOffsetM| <= 4.5m
  inApexCarve: boolean; // Leaning >22° inside an active corner on tarmac
  surfaceDragDecelMps2: number; // Gravel shoulder rolling drag when off-road
  sprintElapsedSec: number; // Live 0-100 km/h stopwatch
  sprintActive: boolean;
  time0To100Sec: number | null; // Last completed 0-100 km/h sprint time
}

export interface ChassisStepInput {
  dt: number;
  preset: EnginePreset;
  routeId: RoadRouteId;
  manualInclinePct: number;
  speedMps: number;
  prevSpeedMps: number;
  rpm: number;
  throttle: number;
  clutchEngagement: number;
  brakeHeld: boolean;
  gearIndex: number;
  runState: EngineRunState;
  steerInput: number; // -1 (left) .. +1 (right)
  isSlipperActive: boolean;
}

const GRAVITY = 9.81;
const WHEELBASE_M = 1.42;
const CG_HEIGHT_M = 0.56;
const MAX_FORK_TRAVEL_MM = 130;
const ROAD_HALF_WIDTH_M = 4.5;
const RUMBLE_INNER_M = 3.8;
const OFFROAD_THRESHOLD_M = 4.2;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function moveToward(current: number, target: number, maxDelta: number): number {
  if (Math.abs(target - current) <= maxDelta) {
    return target;
  }
  return current + Math.sign(target - current) * maxDelta;
}

export function createInitialChassisState(): ChassisState {
  return {
    distanceM: 0,
    laneOffsetM: 0,
    lateralOffsetM: 0,
    lateralVelMps: 0,
    leanAngleDeg: 0,
    yawAngleDeg: 0,
    handlebarSteerDeg: 0,
    pitchAngleDeg: 0,
    frontCompression: 0.14,
    forkCompressionMm: 18,
    rearCompression: 0.18,
    wheelAngleRad: 0,
    roadGradePct: 0,
    roadCurvature: 0,
    frontWheelOffGround: false,
    loopOutWarning: false,
    rearWheelSpinning: false,
    rearWheelHop: false,
    offRoadWarning: false,
    offRoad: false,
    onRumbleCurb: false,
    inApexCarve: false,
    surfaceDragDecelMps2: 0,
    sprintElapsedSec: 0,
    sprintActive: false,
    time0To100Sec: null,
  };
}

export function stepChassisDynamics(
  prev: ChassisState,
  input: ChassisStepInput,
): ChassisState {
  const dt = clamp(input.dt, 0.001, 0.05);
  const absSpeedMps = Math.abs(input.speedMps);
  const speedKph = input.speedMps * 3.6;

  // 1. Advance distance along active route
  const distanceM = Math.max(0, prev.distanceM + input.speedMps * dt);
  const routeSample = getRouteSampleAtDistance(
    input.routeId,
    distanceM,
    input.manualInclinePct,
  );

  // 2. Wheel rotation
  const wheelRadiusM = input.preset.chassis.tireCircumferenceM / (2 * Math.PI);
  const wheelAngleRad =
    (prev.wheelAngleRad + (input.speedMps / Math.max(0.2, wheelRadiusM)) * dt) %
    (Math.PI * 200);

  // 3. Longitudinal acceleration & weight transfer (front fork dive / squat / wheelie)
  const rawAccelMps2 = (input.speedMps - input.prevSpeedMps) / dt;
  const accelG = clamp(rawAccelMps2 / GRAVITY, -1.6, 1.8);

  const staticFront = 0.14;
  const staticRear = 0.18;
  const transfer = accelG * (CG_HEIGHT_M / WHEELBASE_M) * 0.92;

  const targetFrontComp = clamp(
    staticFront - transfer + (input.brakeHeld && absSpeedMps > 0.4 ? 0.22 : 0),
    0,
    1,
  );
  const targetRearComp = clamp(staticRear + transfer, 0, 1);

  const suspAlpha = clamp(dt * 14, 0, 1);
  const frontCompression =
    prev.frontCompression + (targetFrontComp - prev.frontCompression) * suspAlpha;
  const rearCompression =
    prev.rearCompression + (targetRearComp - prev.rearCompression) * suspAlpha;
  const forkCompressionMm = frontCompression * MAX_FORK_TRAVEL_MM;

  // 4. Power wheelie & nose-dive pitch dynamics
  const isLowGearWheelieZone =
    (input.gearIndex === 1 || input.gearIndex === 2) &&
    input.runState === 'RUNNING' &&
    input.clutchEngagement > 0.78 &&
    input.throttle > 0.72 &&
    speedKph >= 12 &&
    speedKph <= 115;

  let pitchAngleDeg = prev.pitchAngleDeg;
  if (isLowGearWheelieZone && accelG > 0.34) {
    const torqueLiftRate = (accelG - 0.32) * (input.gearIndex === 1 ? 68 : 34);
    pitchAngleDeg += torqueLiftRate * dt;
  } else if (pitchAngleDeg > 0) {
    const brakeDropRate = input.brakeHeld ? 95 : 44;
    pitchAngleDeg = Math.max(0, pitchAngleDeg - brakeDropRate * dt);
  }

  const brakeDiveDeg =
    pitchAngleDeg <= 0.1 ? clamp(accelG * 6.5, -8.5, 0) : 0;
  if (pitchAngleDeg <= 0.1) {
    pitchAngleDeg =
      prev.pitchAngleDeg + (brakeDiveDeg - prev.pitchAngleDeg) * clamp(dt * 12, 0, 1);
  }
  pitchAngleDeg = clamp(pitchAngleDeg, -9, 62);

  const frontWheelOffGround = pitchAngleDeg > 2.2;
  const loopOutWarning = pitchAngleDeg > 52;

  // 5. Rear tire traction, launch wheelspin & downshift wheel-hop
  const rearWheelSpinning =
    input.gearIndex === 1 &&
    input.runState === 'RUNNING' &&
    input.throttle > 0.85 &&
    input.clutchEngagement > 0.82 &&
    speedKph < 38 &&
    accelG > 0.65;

  const rearWheelHop =
    !input.isSlipperActive &&
    input.gearIndex >= 1 &&
    input.brakeHeld &&
    accelG < -0.75 &&
    speedKph > 22 &&
    input.throttle < 0.08;

  // 6. Pass 2: Snappy, Game-Ready Steering, Lateral Weaving & Corner Carving
  // Instant keyboard bite with zero ease-in mushiness, fast return-to-center, and direct lateral authority
  const steerCmd = clamp(input.steerInput, -1, 1);
  const absSteer = Math.abs(steerCmd);

  // Speed-adapted roll envelope: nimble at city/ghat pace, stable & composed at 160+ km/h
  const maxLeanDeg =
    speedKph < 30
      ? 24 + (speedKph / 30) * 16
      : clamp(44 - Math.max(0, speedKph - 135) * 0.06, 36, 44);
  const targetLeanDeg = steerCmd * maxLeanDeg;

  // Asymmetric roll rates: fast 235 deg/s snap into a dodge, crisp 275 deg/s self-righting return
  const isReturningToCenter =
    absSteer < 0.04 || Math.sign(steerCmd) !== Math.sign(prev.leanAngleDeg);
  const leanRateDegPerSec = isReturningToCenter ? 275 : 235;
  const leanAngleDeg = moveToward(
    prev.leanAngleDeg,
    targetLeanDeg,
    leanRateDegPerSec * dt,
  );

  // Direct speed-scaled lateral weave velocity (predictable lane-to-lane control without ice drift)
  const lowSpeedAuthority = clamp(absSpeedMps / 4.5, 0.22, 1.0);
  const highSpeedCarveAuthority = 1.0 + clamp(speedKph / 180, 0, 1) * 0.42;
  const maxWeaveSpeedMps = 7.4 * lowSpeedAuthority * highSpeedCarveAuthority;
  const targetLateralVelMps = steerCmd * maxWeaveSpeedMps;

  // Subtle corner curvature pull (18% of old boat-like push) so corners feel engaging without throwing you into walls
  const cornerPullMps =
    -routeSample.curvature * clamp(absSpeedMps / 28, 0, 1.35) * 1.15;

  // Ultra-fast lateral velocity tracking (22 Hz response when steering, 26 Hz stop when released)
  const velTrackHz = absSteer > 0.04 ? 22 : 26;
  const lateralVelMps =
    prev.lateralVelMps +
    (targetLateralVelMps + cornerPullMps - prev.lateralVelMps) * clamp(dt * velTrackHz, 0, 1);

  const rawLateralOffsetM = prev.lateralOffsetM + lateralVelMps * dt;
  const lateralOffsetM = clamp(rawLateralOffsetM, -ROAD_HALF_WIDTH_M, ROAD_HALF_WIDTH_M);
  const clampedLateralVelMps =
    Math.abs(rawLateralOffsetM) >= ROAD_HALF_WIDTH_M ? 0 : lateralVelMps;
  const laneOffsetM = lateralOffsetM;

  // Tactile visual turn-in yaw: nose points subtly into the weave/carve direction
  const targetYawDeg = clamp(
    steerCmd * (6.5 + clamp(speedKph / 160, 0, 1) * 3.5) +
      (clampedLateralVelMps / Math.max(2, maxWeaveSpeedMps)) * 3.0,
    -11,
    11,
  );
  const yawAngleDeg =
    prev.yawAngleDeg + (targetYawDeg - prev.yawAngleDeg) * clamp(dt * 18, 0, 1);

  // Handlebar visual angle: direct low-speed turn-in blending smoothly into counter-steer at speed
  const targetBarDeg =
    speedKph < 22
      ? steerCmd * 15
      : steerCmd * 4.5 - (leanAngleDeg / 44) * 5.2;
  const handlebarSteerDeg =
    prev.handlebarSteerDeg +
    (targetBarDeg - prev.handlebarSteerDeg) * clamp(dt * 20, 0, 1);

  // 7. Off-Road Shoulder & Rumble Curb Boundary Detection
  const absLat = Math.abs(lateralOffsetM);
  const onRumbleCurb =
    absLat >= RUMBLE_INNER_M && absLat <= ROAD_HALF_WIDTH_M && absSpeedMps > 1.5;
  const offRoad = absLat > OFFROAD_THRESHOLD_M;
  const offRoadWarning = offRoad && absSpeedMps > 2.5;
  const surfaceDragDecelMps2 = offRoad
    ? clamp(2.8 + (absLat - OFFROAD_THRESHOLD_M) * 9.0, 2.8, 6.5)
    : 0;

  // Apex Carve detection: leaning >22° into an active curve on clean tarmac
  const inApexCarve =
    !offRoad &&
    absSpeedMps > 8 &&
    Math.abs(routeSample.curvature) > 0.08 &&
    Math.abs(leanAngleDeg) > 22 &&
    Math.sign(leanAngleDeg) === Math.sign(routeSample.curvature);

  // 8. Automatic 0-100 km/h Sprint Timer
  let sprintElapsedSec = prev.sprintElapsedSec;
  let sprintActive = prev.sprintActive;
  let time0To100Sec = prev.time0To100Sec;

  if (speedKph < 1.5 && input.throttle < 0.05) {
    sprintElapsedSec = 0;
    sprintActive = false;
  } else if (!sprintActive && prev.sprintElapsedSec === 0 && speedKph >= 1.5 && input.throttle > 0.15) {
    sprintActive = true;
    sprintElapsedSec = dt;
  } else if (sprintActive) {
    sprintElapsedSec += dt;
    if (speedKph >= 100) {
      time0To100Sec = Number(sprintElapsedSec.toFixed(2));
      sprintActive = false;
    } else if (sprintElapsedSec > 25) {
      sprintActive = false;
    }
  }

  return {
    distanceM,
    laneOffsetM,
    lateralOffsetM,
    lateralVelMps: clampedLateralVelMps,
    leanAngleDeg,
    yawAngleDeg,
    handlebarSteerDeg,
    pitchAngleDeg,
    frontCompression,
    forkCompressionMm,
    rearCompression,
    wheelAngleRad,
    roadGradePct: routeSample.gradePct,
    roadCurvature: routeSample.curvature,
    frontWheelOffGround,
    loopOutWarning,
    rearWheelSpinning,
    rearWheelHop,
    offRoadWarning,
    offRoad,
    onRumbleCurb,
    inApexCarve,
    surfaceDragDecelMps2,
    sprintElapsedSec,
    sprintActive,
    time0To100Sec,
  };
}
