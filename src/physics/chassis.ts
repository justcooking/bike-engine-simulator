import type { EnginePreset } from '../data/engines';
import { getRouteSampleAtDistance } from '../data/routes';
import type { RoadRouteId } from '../data/routes';
import type { EngineRunState } from './drivetrain';
import { getSharedTrafficTelemetry } from './traffic';

export interface ChassisState {
  distanceM: number;
  pitchAngleDeg: number; // + = nose up (wheelie), - = nose down (fork dive)
  pitchRateDegPerSec: number;
  frontCompression: number; // 0..1 normalized fork dive
  forkCompressionMm: number; // 0..120 mm
  rearCompression: number; // 0..1 normalized rear shock squat
  wheelAngleRad: number;
  frontWheelOffGround: boolean;
  loopOutWarning: boolean;
  rearWheelSpinning: boolean;
  rearWheelHop: boolean;
  leanAngleDeg: number; // -46..+46 deg (+ = right lean)
  steerYawDeg: number; // -6.5..+6.5 deg subtle nose turn-in into lane changes
  handlebarSteerDeg: number; // visual counter-steer / bar turn angle
  lateralOffsetM: number; // -5.2..+5.2 m across tarmac/curb/shoulder
  lateralVelMps: number; // damped lateral velocity (m/s)
  laneOffsetM: number; // alias kept synchronized with lateralOffsetM
  steerHoldSec: number; // continuous keyboard steer hold duration
  roadGradePct: number;
  roadCurvature: number;
  sectionLabel: string;
  onRumbleCurb: boolean;
  offRoad: boolean;
  offRoadWarning: boolean;
  surfaceDragDecelMps2: number;
  inApexCarve: boolean;
  apexCarveSec: number;
  // 0-100 km/h automated sprint timer
  sprintActive: boolean;
  sprintElapsedSec: number;
  time0To100Sec: number | null;
}

export interface ChassisStepInput {
  preset: EnginePreset;
  routeId: RoadRouteId;
  manualInclinePct: number;
  dt: number;
  speedMps: number;
  prevSpeedMps: number;
  wheelForceN: number;
  throttle: number;
  brakeHeld: boolean;
  clutchEngagement: number;
  clutchDumpHeld: boolean;
  steerAxis: number; // -1 (left) .. +1 (right)
  gearIndex: number;
  runState: EngineRunState;
  slipperClutchActive: boolean;
  engineBrakingTorqueNm: number;
}

const GRAVITY = 9.81;
const MAX_FORK_TRAVEL_MM = 120;
const ROAD_TARMAC_HALF_WIDTH_M = 3.8;
const ROAD_CURB_OUTER_M = 4.5;
const ROAD_SHOULDER_LIMIT_M = 5.2;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function createInitialChassisState(): ChassisState {
  return {
    distanceM: 0,
    pitchAngleDeg: 0,
    pitchRateDegPerSec: 0,
    frontCompression: 0.14,
    forkCompressionMm: 17,
    rearCompression: 0.16,
    wheelAngleRad: 0,
    frontWheelOffGround: false,
    loopOutWarning: false,
    rearWheelSpinning: false,
    rearWheelHop: false,
    leanAngleDeg: 0,
    steerYawDeg: 0,
    handlebarSteerDeg: 0,
    lateralOffsetM: 0,
    lateralVelMps: 0,
    laneOffsetM: 0,
    steerHoldSec: 0,
    roadGradePct: 0,
    roadCurvature: 0,
    sectionLabel: 'MAHE – NH-66 LAUNCH STRAIGHT',
    onRumbleCurb: false,
    offRoad: false,
    offRoadWarning: false,
    surfaceDragDecelMps2: 0,
    inApexCarve: false,
    apexCarveSec: 0,
    sprintActive: false,
    sprintElapsedSec: 0,
    time0To100Sec: null,
  };
}

export function stepChassisPhysics(
  prev: ChassisState,
  input: ChassisStepInput,
): ChassisState {
  const { preset, dt } = input;
  const safeDt = Math.max(0.001, Math.min(0.05, dt));
  const massKg = preset.drivetrain.massKg;
  const wheelRadiusM = preset.drivetrain.wheelRadiusM;
  const wheelbaseM = preset.chassis.wheelbaseM;
  const cgHeightM = preset.chassis.cgHeightM;
  const frontWeightFrac = preset.chassis.frontWeightBias;
  const rearWeightFrac = 1 - frontWeightFrac;
  const rearCgDistM = wheelbaseM * frontWeightFrac;

  const distanceM = Math.max(0, prev.distanceM + input.speedMps * safeDt);
  const wheelAngleRad = prev.wheelAngleRad + (input.speedMps * safeDt) / Math.max(0.15, wheelRadiusM);

  const routeSample = getRouteSampleAtDistance(
    input.routeId,
    distanceM,
    input.manualInclinePct,
  );
  const roadGradePct = routeSample.gradePct;
  const roadCurvature = routeSample.curvature;

  // Longitudinal acceleration (m/s^2)
  const longAccelMps2 = (input.speedMps - input.prevSpeedMps) / safeDt;
  const weightN = massKg * GRAVITY;

  // Dynamic weight transfer during acceleration (+) / braking (-)
  const transferN = (massKg * longAccelMps2 * cgHeightM) / Math.max(0.9, wheelbaseM);
  const staticFrontN = weightN * frontWeightFrac;
  const staticRearN = weightN * rearWeightFrac;
  const dynamicFrontN = Math.max(0, staticFrontN - transferN);
  const dynamicRearN = Math.max(200, staticRearN + transferN);

  // Rear tire traction limit (wet-weather / road tire mu ~ 1.15)
  const maxRearTractionN = dynamicRearN * 1.15;
  const rearWheelSpinning =
    input.runState === 'RUNNING' &&
    input.gearIndex > 0 &&
    input.wheelForceN > maxRearTractionN * 0.92 &&
    (input.clutchDumpHeld || input.throttle > 0.72);

  // Rear wheel hop on aggressive downshift without slipper clutch
  const rearWheelHop =
    input.engineBrakingTorqueNm > 32 &&
    input.speedMps > 6 &&
    !preset.transmission.hasSlipperClutch &&
    !input.slipperClutchActive;

  // Wheelie pitch torque about rear contact patch:
  // Lifting torque = F_drive * h_cg, Restoring gravity torque = m*g * a_rear * cos(theta)
  const thetaRad = (Math.max(0, prev.pitchAngleDeg) * Math.PI) / 180;
  const effectiveDriveN = Math.min(input.wheelForceN, maxRearTractionN * 1.12);
  const launchMultiplier =
    input.gearIndex === 1 && input.clutchDumpHeld ? 1.28 : input.gearIndex === 1 ? 1.1 : 1.0;

  const liftTorqueNm =
    Math.max(0, effectiveDriveN) * cgHeightM * launchMultiplier * preset.chassis.wheeliePropensity;
  const restoreTorqueNm = weightN * rearCgDistM * Math.cos(thetaRad);
  const brakeDropTorqueNm = input.brakeHeld ? 1650 : 0;

  let pitchAngleDeg = prev.pitchAngleDeg;
  let pitchRateDegPerSec = prev.pitchRateDegPerSec;
  let frontWheelOffGround = prev.frontWheelOffGround;

  const pitchInertia = massKg * 0.42;

  if (liftTorqueNm > restoreTorqueNm * 0.96 || prev.pitchAngleDeg > 0.6) {
    const netTorqueNm = liftTorqueNm - restoreTorqueNm - brakeDropTorqueNm;
    const angularAccelDeg = ((netTorqueNm / pitchInertia) * 180) / Math.PI;
    pitchRateDegPerSec += angularAccelDeg * safeDt;
    pitchRateDegPerSec *= Math.exp(-2.8 * safeDt);
    pitchAngleDeg += pitchRateDegPerSec * safeDt;

    if (pitchAngleDeg <= 0) {
      pitchAngleDeg = 0;
      pitchRateDegPerSec = 0;
      frontWheelOffGround = false;
    } else {
      frontWheelOffGround = pitchAngleDeg > 1.8;
    }
  } else {
    // Nose-dive negative pitch under braking
    const targetDiveDeg = input.brakeHeld && Math.abs(input.speedMps) > 0.8
      ? clamp(longAccelMps2 * 0.85, -8.5, 0)
      : 0;
    pitchAngleDeg += (targetDiveDeg - pitchAngleDeg) * Math.min(1, safeDt * 12);
    pitchRateDegPerSec = 0;
    frontWheelOffGround = false;
  }

  // Clamp extreme loop-out angle to 62 deg
  pitchAngleDeg = clamp(pitchAngleDeg, -9, 62);
  const loopOutWarning = pitchAngleDeg >= 55;

  // Front fork compression (0..120mm) and rear shock squat
  const targetFrontComp = frontWheelOffGround
    ? 0.02
    : clamp(
        0.16 +
          (dynamicFrontN - staticFrontN) / Math.max(900, staticFrontN * 1.45) +
          (input.brakeHeld && Math.abs(input.speedMps) > 0.6 ? 0.34 : 0),
        0.04,
        0.98,
      );
  const frontCompression =
    prev.frontCompression + (targetFrontComp - prev.frontCompression) * Math.min(1, safeDt * 14);
  const forkCompressionMm = frontCompression * MAX_FORK_TRAVEL_MM;

  const targetRearComp = clamp(
    0.18 +
      (dynamicRearN - staticRearN) / Math.max(1000, staticRearN * 1.65) +
      (frontWheelOffGround ? 0.28 : 0),
    0.05,
    0.96,
  );
  const rearCompression =
    prev.rearCompression + (targetRearComp - prev.rearCompression) * Math.min(1, safeDt * 13);

  // =========================================================================
  // PASS 2: SNAPPY, GAME-READY STEERING & HANDLING
  // Instant tap-to-dodge bite, direct speed-scaled lane weaving, crisp return-to-center,
  // rebalanced centrifugal cornering pull, and synchronized visual lean + turn-in yaw.
  // =========================================================================
  const absSpeedMps = Math.abs(input.speedMps);
  const rawSteer = clamp(input.steerAxis, -1, 1);
  const isSteering = Math.abs(rawSteer) > 0.04;
  const steerHoldSec = isSteering ? Math.min(1, prev.steerHoldSec + safeDt) : 0;

  // Instant 72% initial dodge bite ramping smoothly to 100% over 85ms (zero sluggish delay)
  const tapRamp = 0.72 + 0.28 * (1 - Math.exp(-steerHoldSec / 0.085));
  const steerMag = Math.abs(rawSteer) < 0.99 ? Math.abs(rawSteer) : tapRamp;
  const effectiveSteer = isSteering ? Math.sign(rawSteer) * steerMag : 0;

  // Smooth speed scaling: stable at walking pace, razor-sharp from 25 km/h to 180+ km/h
  const lowSpeedFactor = clamp(absSpeedMps / 7.5, 0, 1);
  const highwayAgilityBoost = clamp((absSpeedMps - 14) / 36, 0, 1);
  const lateralAuthorityMps = lowSpeedFactor * (6.6 + highwayAgilityBoost * 1.4);
  const riderLateralVel = effectiveSteer * lateralAuthorityMps;

  // Rebalanced cornering centrifugal force: feels planted when carving into a turn, never icy
  const rawCentrifugal =
    -roadCurvature * Math.min(absSpeedMps * absSpeedMps, 1600) * 0.002;
  const carvingIntoCorner =
    isSteering &&
    Math.abs(roadCurvature) > 0.04 &&
    Math.sign(effectiveSteer) === Math.sign(roadCurvature);
  const centrifugalPush = clamp(
    carvingIntoCorner ? rawCentrifugal * 0.42 : rawCentrifugal,
    -2.6,
    2.6,
  );

  // Snappy lateral velocity tracking with aggressive settle damping when keys are released
  const targetLateralVel = riderLateralVel + centrifugalPush;
  const lateralVelResponse = isSteering ? 18.5 : 16.5;
  let lateralVelMps =
    prev.lateralVelMps +
    (targetLateralVel - prev.lateralVelMps) * Math.min(1, safeDt * lateralVelResponse);

  if (!isSteering && Math.abs(roadCurvature) < 0.03 && Math.abs(lateralVelMps) < 0.04) {
    lateralVelMps = 0;
  }

  let lateralOffsetM = prev.lateralOffsetM + lateralVelMps * safeDt;
  if (lateralOffsetM >= ROAD_SHOULDER_LIMIT_M) {
    lateralOffsetM = ROAD_SHOULDER_LIMIT_M;
    if (lateralVelMps > 0) lateralVelMps = 0;
  } else if (lateralOffsetM <= -ROAD_SHOULDER_LIMIT_M) {
    lateralOffsetM = -ROAD_SHOULDER_LIMIT_M;
    if (lateralVelMps < 0) lateralVelMps = 0;
  }

  // Synchronized motorcycle lean angle (±46°) with fast flick-in & crisp stand-up
  const maxLeanDeg = 46;
  const cornerLeanBiasDeg = roadCurvature * 12 * lowSpeedFactor;
  const targetLeanDeg = clamp(
    effectiveSteer * maxLeanDeg * lowSpeedFactor + cornerLeanBiasDeg,
    -maxLeanDeg,
    maxLeanDeg,
  );
  const leanRate = isSteering ? 14.5 : 12.5;
  const leanAngleDeg =
    prev.leanAngleDeg + (targetLeanDeg - prev.leanAngleDeg) * Math.min(1, safeDt * leanRate);

  // Subtle nose turn-in yaw (±6°) so the bike points into lane changes instead of sliding sideways
  const targetYawDeg = clamp((lateralVelMps / 7.5) * 6.0, -6.5, 6.5);
  const steerYawDeg =
    prev.steerYawDeg + (targetYawDeg - prev.steerYawDeg) * Math.min(1, safeDt * 15.0);

  // Visual handlebar steer angle: slight counter-steer above 30 km/h, direct steer at walking pace
  const targetBarDeg =
    absSpeedMps > 8.3
      ? -effectiveSteer * 5.2
      : effectiveSteer * 18.0;
  const handlebarSteerDeg =
    prev.handlebarSteerDeg + (targetBarDeg - prev.handlebarSteerDeg) * Math.min(1, safeDt * 16);

  // Lateral surface zones:
  // Tarmac: |offset| <= 3.8m | Rumble Curb: 3.8..4.5m | Rough Gravel Shoulder: > 4.5m
  const absLat = Math.abs(lateralOffsetM);
  const onRumbleCurb = absLat > ROAD_TARMAC_HALF_WIDTH_M && absLat <= ROAD_CURB_OUTER_M;
  const offRoad = absLat > ROAD_CURB_OUTER_M;
  const offRoadWarning = offRoad;
  const surfaceDragDecelMps2 = offRoad ? 4.4 : onRumbleCurb ? 0.65 : 0;

  // Apex Carve detection: hugging inside apex edge at >28° lean and >55 km/h
  const absKph = absSpeedMps * 3.6;
  const inApexCarve =
    !offRoad &&
    Math.abs(roadCurvature) > 0.14 &&
    absKph > 55 &&
    Math.abs(leanAngleDeg) > 28 &&
    Math.sign(leanAngleDeg) === Math.sign(roadCurvature) &&
    Math.sign(lateralOffsetM) === Math.sign(roadCurvature) &&
    absLat >= 1.9;
  const apexCarveSec = inApexCarve ? prev.apexCarveSec + safeDt : 0;

  // Automated 0-100 km/h Drag Sprint Timer
  const speedKph = input.speedMps * 3.6;
  let sprintActive = prev.sprintActive;
  let sprintElapsedSec = prev.sprintElapsedSec;
  let time0To100Sec = prev.time0To100Sec;

  if (speedKph < 0.8) {
    sprintActive = false;
    sprintElapsedSec = 0;
  } else if (!sprintActive && prev.distanceM >= 0 && input.prevSpeedMps * 3.6 < 2.0 && speedKph >= 2.0) {
    sprintActive = true;
    sprintElapsedSec = safeDt;
    time0To100Sec = null;
  } else if (sprintActive) {
    sprintElapsedSec += safeDt;
    if (speedKph >= 100) {
      time0To100Sec = sprintElapsedSec;
      sprintActive = false;
    }
  }

  return {
    distanceM,
    pitchAngleDeg,
    pitchRateDegPerSec,
    frontCompression,
    forkCompressionMm,
    rearCompression,
    wheelAngleRad,
    frontWheelOffGround,
    loopOutWarning,
    rearWheelSpinning,
    rearWheelHop,
    leanAngleDeg,
    steerYawDeg,
    handlebarSteerDeg,
    lateralOffsetM,
    lateralVelMps,
    laneOffsetM: lateralOffsetM,
    steerHoldSec,
    roadGradePct,
    roadCurvature,
    sectionLabel: (() => {
      const tr = getSharedTrafficTelemetry();
      return tr.inSlipstream
        ? `${routeSample.sectionLabel} · SLIPSTREAM -${Math.round(tr.draftFactor * 100)}%`
        : routeSample.sectionLabel;
    })(),
    onRumbleCurb,
    offRoad,
    offRoadWarning,
    surfaceDragDecelMps2,
    inApexCarve,
    apexCarveSec,
    sprintActive,
    sprintElapsedSec,
    time0To100Sec,
  };
}
