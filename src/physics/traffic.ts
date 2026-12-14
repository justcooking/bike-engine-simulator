import { getRouteSampleAtDistance } from '../data/routes';
import type { RoadRouteId } from '../data/routes';

export type TrafficMode = 'off' | 'cruising' | 'rush';

export type TrafficArchetype = 'hatchback' | 'suv' | 'bus' | 'lorry';

export type TrafficLiveryVariant = 0 | 1;

export type TurnSignalState = -1 | 0 | 1; // -1 = left, 0 = off, +1 = right

export interface TrafficVehicle {
  id: number;
  active: boolean;
  archetype: TrafficArchetype;
  livery: TrafficLiveryVariant;
  widthM: number;
  lengthM: number;
  heightM: number;
  distanceM: number; // World distance along route
  lateralM: number; // Current lane X offset (-4.5..+4.5)
  targetLateralM: number;
  laneIndex: number; // 0 = oncoming (-2.65m), 1 = fast (-0.15m), 2 = slow (+2.35m)
  oncoming: boolean;
  speedMps: number;
  baseCruiseMps: number;
  braking: boolean;
  turnSignal: TurnSignalState;
  laneChangeDelaySec: number; // 1.2s advance blinker warning before moving laterally
  nearMissAwarded: boolean;
  yieldingToHorn: boolean;
}

export interface TrafficStepInput {
  dt: number;
  routeId: RoadRouteId;
  manualInclinePct: number;
  bikeDistanceM: number;
  bikeLateralM: number;
  bikeSpeedMps: number;
  trafficMode: TrafficMode;
  hornFlashActive: boolean;
}

export interface TrafficStepOutput {
  vehicles: readonly TrafficVehicle[];
  activeCount: number;
  inSlipstream: boolean;
  draftFactor: number; // 0 .. 0.38
  slipstreamVehicleId: number | null;
  nearMissCount: number;
  flowMultiplier: number;
  nearMissTriggered: boolean;
  nearMissSide: -1 | 1; // -1 = passed vehicle on bike's left, +1 = on bike's right
  nearMissRelSpeedKph: number;
  scrapeOccurred: boolean;
  scrapeAlertActive: boolean;
  invulnerableActive: boolean;
  scrapeTargetSpeedMps: number | null;
  evasiveLateralNudgeM: number;
}

export interface SharedTrafficTelemetry {
  mode: TrafficMode;
  inSlipstream: boolean;
  draftFactor: number;
  nearMissCount: number;
  flowMultiplier: number;
  scrapeAlertActive: boolean;
}

export const MAX_TRAFFIC_VEHICLES = 14;

const SPAWN_AHEAD_MIN_M = 58;
const SPAWN_AHEAD_MAX_M = 205;
const CULL_BEHIND_M = 28;
const CULL_AHEAD_M = 225;

// Lane centers inside the ±3.8m clean tarmac width
const LANE_X_ONCOMING = -2.65;
const LANE_X_FAST = -0.15;
const LANE_X_SLOW = 2.35;

const BIKE_HALF_WIDTH_M = 0.38;
const BIKE_HALF_LENGTH_M = 1.05;
const NEAR_MISS_CLEARANCE_M = 1.35;
const NEAR_MISS_MIN_REL_KPH = 25;
const MAX_DRAFT_FACTOR = 0.38;
const SLIPSTREAM_MIN_DIST_M = 6;
const SLIPSTREAM_MAX_DIST_M = 32;
const SLIPSTREAM_MIN_SPEED_KPH = 65;

const SCRAPE_INVULN_SEC = 1.5;
const SCRAPE_ALERT_SEC = 2.0;
const BLINKER_ADVANCE_SEC = 1.2;

let sharedTrafficTelemetry: SharedTrafficTelemetry = {
  mode: 'cruising',
  inSlipstream: false,
  draftFactor: 0,
  nearMissCount: 0,
  flowMultiplier: 1,
  scrapeAlertActive: false,
};

export function getSharedTrafficTelemetry(): Readonly<SharedTrafficTelemetry> {
  return sharedTrafficTelemetry;
}

export function resetSharedTrafficTelemetry(mode: TrafficMode = 'cruising'): void {
  sharedTrafficTelemetry = {
    mode,
    inSlipstream: false,
    draftFactor: 0,
    nearMissCount: 0,
    flowMultiplier: 1,
    scrapeAlertActive: false,
  };
}

export function getDefaultTrafficModeForRoute(routeId: RoadRouteId): TrafficMode {
  return routeId === 'dyno-strip' ? 'off' : 'cruising';
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function getArchetypeDimensions(archetype: TrafficArchetype): {
  widthM: number;
  lengthM: number;
  heightM: number;
  minKph: number;
  maxKph: number;
} {
  switch (archetype) {
    case 'hatchback':
      return { widthM: 1.75, lengthM: 3.9, heightM: 1.48, minKph: 65, maxKph: 85 };
    case 'suv':
      return { widthM: 1.95, lengthM: 4.6, heightM: 1.78, minKph: 80, maxKph: 105 };
    case 'bus':
      return { widthM: 2.45, lengthM: 10.2, heightM: 3.15, minKph: 55, maxKph: 75 };
    case 'lorry':
      return { widthM: 2.4, lengthM: 8.5, heightM: 3.05, minKph: 36, maxKph: 54 };
  }
}

function getTargetActiveCount(mode: TrafficMode): number {
  if (mode === 'off') return 0;
  if (mode === 'cruising') return 8;
  return MAX_TRAFFIC_VEHICLES;
}

export interface TrafficPoolController {
  vehicles: readonly TrafficVehicle[];
  reset: (mode?: TrafficMode) => void;
  step: (input: TrafficStepInput) => TrafficStepOutput;
}

export function createTrafficPoolController(): TrafficPoolController {
  // Pre-allocate fixed zero-GC pool of 14 vehicle slots
  const pool: TrafficVehicle[] = [];
  for (let i = 0; i < MAX_TRAFFIC_VEHICLES; i++) {
    pool.push({
      id: i,
      active: false,
      archetype: 'hatchback',
      livery: (i % 2) as TrafficLiveryVariant,
      widthM: 1.75,
      lengthM: 3.9,
      heightM: 1.48,
      distanceM: 0,
      lateralM: LANE_X_SLOW,
      targetLateralM: LANE_X_SLOW,
      laneIndex: 2,
      oncoming: false,
      speedMps: 18,
      baseCruiseMps: 18,
      braking: false,
      turnSignal: 0,
      laneChangeDelaySec: 0,
      nearMissAwarded: false,
      yieldingToHorn: false,
    });
  }

  let draftFactor = 0;
  let nearMissCount = 0;
  let flowMultiplier = 1;
  let invulnerableTimerSec = 0;
  let scrapeAlertTimerSec = 0;
  let lastRouteId: RoadRouteId | null = null;
  let lastMode: TrafficMode = 'off';
  let spawnCooldownSec = 0;
  let rngSeed = 0x51a7b3c9;

  const nextRand = (): number => {
    rngSeed = (rngSeed * 1664525 + 1013904223) >>> 0;
    return rngSeed / 0xffffffff;
  };

  const reset = (mode: TrafficMode = 'off'): void => {
    for (let i = 0; i < MAX_TRAFFIC_VEHICLES; i++) {
      const v = pool[i];
      v.active = false;
      v.braking = false;
      v.turnSignal = 0;
      v.laneChangeDelaySec = 0;
      v.nearMissAwarded = false;
      v.yieldingToHorn = false;
    }
    draftFactor = 0;
    nearMissCount = 0;
    flowMultiplier = 1;
    invulnerableTimerSec = 0;
    scrapeAlertTimerSec = 0;
    spawnCooldownSec = 0;
    resetSharedTrafficTelemetry(mode);
  };

  const hasWallBlockage = (candidateDistM: number, candidateLane: number): boolean => {
    // Never spawn impossible 100% blocked walls across all lanes within a 34m window
    let lane0Busy = candidateLane === 0;
    let lane1Busy = candidateLane === 1;
    let lane2Busy = candidateLane === 2;

    for (let i = 0; i < MAX_TRAFFIC_VEHICLES; i++) {
      const other = pool[i];
      if (!other.active) continue;
      if (Math.abs(other.distanceM - candidateDistM) < 34) {
        if (other.laneIndex === 0) lane0Busy = true;
        if (other.laneIndex === 1) lane1Busy = true;
        if (other.laneIndex === 2) lane2Busy = true;
      }
    }
    return lane0Busy && lane1Busy && lane2Busy;
  };

  const isLaneSpotClear = (
    candidateDistM: number,
    candidateLane: number,
    candidateLengthM: number,
    ignoreId = -1,
  ): boolean => {
    for (let i = 0; i < MAX_TRAFFIC_VEHICLES; i++) {
      const other = pool[i];
      if (!other.active || other.id === ignoreId) continue;
      if (other.laneIndex !== candidateLane) continue;
      const minGap = (candidateLengthM + other.lengthM) * 0.5 + 16;
      if (Math.abs(other.distanceM - candidateDistM) < minGap) {
        return false;
      }
    }
    return true;
  };

  const pickArchetypeForLane = (
    laneIndex: number,
    routeId: RoadRouteId,
    mode: TrafficMode,
  ): TrafficArchetype => {
    const r = nextRand();
    if (laneIndex === 0) {
      // Oncoming lane: compact cars, SUVs, and occasional Malabar bus
      if (r < 0.55) return 'hatchback';
      if (r < 0.85) return 'suv';
      return 'bus';
    }
    if (laneIndex === 1) {
      // Fast same-direction lane: mostly SUVs & hatchbacks
      return r < 0.58 ? 'suv' : 'hatchback';
    }
    // Slow outer lane: Kerala Express buses, heavy lorries, and cruising hatchbacks
    if (routeId === 'western-ghats') {
      if (r < 0.36) return 'lorry';
      if (r < 0.72) return 'bus';
      return 'hatchback';
    }
    if (mode === 'rush') {
      if (r < 0.32) return 'bus';
      if (r < 0.58) return 'lorry';
      return 'hatchback';
    }
    if (r < 0.34) return 'bus';
    if (r < 0.56) return 'lorry';
    return 'hatchback';
  };

  const spawnInSlot = (
    slot: TrafficVehicle,
    bikeDistanceM: number,
    routeId: RoadRouteId,
    mode: TrafficMode,
  ): boolean => {
    const allowOncoming = routeId !== 'dyno-strip';
    const laneRoll = nextRand();
    const laneIndex =
      allowOncoming && laneRoll < (mode === 'rush' ? 0.24 : 0.16)
        ? 0
        : laneRoll < 0.58
          ? 1
          : 2;

    const archetype = pickArchetypeForLane(laneIndex, routeId, mode);
    const spec = getArchetypeDimensions(archetype);

    const minAhead = laneIndex === 0 ? 115 : SPAWN_AHEAD_MIN_M;
    const candidateDistM =
      bikeDistanceM + minAhead + nextRand() * (SPAWN_AHEAD_MAX_M - minAhead);

    if (
      hasWallBlockage(candidateDistM, laneIndex) ||
      !isLaneSpotClear(candidateDistM, laneIndex, spec.lengthM, slot.id)
    ) {
      return false;
    }

    const laneX =
      laneIndex === 0 ? LANE_X_ONCOMING : laneIndex === 1 ? LANE_X_FAST : LANE_X_SLOW;
    const cruiseKph = spec.minKph + nextRand() * (spec.maxKph - spec.minKph);

    slot.active = true;
    slot.archetype = archetype;
    slot.livery = (nextRand() < 0.5 ? 0 : 1) as TrafficLiveryVariant;
    slot.widthM = spec.widthM;
    slot.lengthM = spec.lengthM;
    slot.heightM = spec.heightM;
    slot.distanceM = candidateDistM;
    slot.lateralM = laneX;
    slot.targetLateralM = laneX;
    slot.laneIndex = laneIndex;
    slot.oncoming = laneIndex === 0;
    slot.baseCruiseMps = cruiseKph / 3.6;
    slot.speedMps = slot.baseCruiseMps;
    slot.braking = false;
    slot.turnSignal = 0;
    slot.laneChangeDelaySec = 0;
    slot.nearMissAwarded = false;
    slot.yieldingToHorn = false;
    return true;
  };

  const step = (input: TrafficStepInput): TrafficStepOutput => {
    const dt = clamp(input.dt, 0.001, 0.05);
    const {
      routeId,
      manualInclinePct,
      bikeDistanceM,
      bikeLateralM,
      bikeSpeedMps,
      trafficMode,
      hornFlashActive,
    } = input;

    if (lastRouteId !== routeId || (lastMode !== 'off' && trafficMode === 'off')) {
      reset(trafficMode);
      lastRouteId = routeId;
    }
    lastMode = trafficMode;

    invulnerableTimerSec = Math.max(0, invulnerableTimerSec - dt);
    scrapeAlertTimerSec = Math.max(0, scrapeAlertTimerSec - dt);

    if (trafficMode === 'off') {
      draftFactor = Math.max(0, draftFactor - dt * 3.5);
      sharedTrafficTelemetry = {
        mode: 'off',
        inSlipstream: false,
        draftFactor: 0,
        nearMissCount,
        flowMultiplier,
        scrapeAlertActive: false,
      };
      return {
        vehicles: pool,
        activeCount: 0,
        inSlipstream: false,
        draftFactor: 0,
        slipstreamVehicleId: null,
        nearMissCount,
        flowMultiplier,
        nearMissTriggered: false,
        nearMissSide: 1,
        nearMissRelSpeedKph: 0,
        scrapeOccurred: false,
        scrapeAlertActive: false,
        invulnerableActive: false,
        scrapeTargetSpeedMps: null,
        evasiveLateralNudgeM: 0,
      };
    }

    const targetCount = getTargetActiveCount(trafficMode);
    let activeCount = 0;

    // 1. Cull out-of-bounds vehicles & count active slots
    for (let i = 0; i < MAX_TRAFFIC_VEHICLES; i++) {
      const v = pool[i];
      if (!v.active) continue;
      const relD = v.distanceM - bikeDistanceM;
      if (relD < -CULL_BEHIND_M || relD > CULL_AHEAD_M) {
        v.active = false;
        continue;
      }
      activeCount++;
    }

    // 2. Recycle free pool slots smoothly ahead of camera
    spawnCooldownSec = Math.max(0, spawnCooldownSec - dt);
    if (activeCount < targetCount && spawnCooldownSec <= 0) {
      for (let i = 0; i < MAX_TRAFFIC_VEHICLES && activeCount < targetCount; i++) {
        if (!pool[i].active) {
          if (spawnInSlot(pool[i], bikeDistanceM, routeId, trafficMode)) {
            activeCount++;
            spawnCooldownSec = trafficMode === 'rush' ? 0.14 : 0.28;
            break;
          }
        }
      }
    }

    // 3. Step vehicle AI, uphill grade crawl, horn-yield lane shifts, & headway braking
    for (let i = 0; i < MAX_TRAFFIC_VEHICLES; i++) {
      const v = pool[i];
      if (!v.active) continue;

      const sample = getRouteSampleAtDistance(routeId, v.distanceM, manualInclinePct);
      const gradePct = Math.max(0, sample.gradePct);

      // Realistic uphill speed loss for heavy coaches & goods lorries on Western Ghats climbs
      let desiredMps = v.baseCruiseMps;
      if (v.archetype === 'bus' && gradePct > 3.5) {
        const gradeRatio = clamp((gradePct - 3.5) / 10.5, 0, 1);
        const hillMinMps = 35 / 3.6; // Slows to ~35 km/h on steep Western Ghats grades
        desiredMps = v.baseCruiseMps - (v.baseCruiseMps - hillMinMps) * gradeRatio;
      } else if (v.archetype === 'lorry') {
        if (gradePct > 2.0) {
          const gradeRatio = clamp((gradePct - 2.0) / 10, 0, 1);
          const crawlKph = 45 - gradeRatio * 17; // 28–45 km/h on uphill grades
          desiredMps = Math.min(v.baseCruiseMps, crawlKph / 3.6);
        } else {
          desiredMps = Math.min(v.baseCruiseMps, 48 / 3.6);
        }
      }

      // Check headway to vehicle directly ahead in same lane
      v.braking = false;
      if (!v.oncoming) {
        for (let j = 0; j < MAX_TRAFFIC_VEHICLES; j++) {
          if (i === j) continue;
          const ahead = pool[j];
          if (!ahead.active || ahead.oncoming || ahead.laneIndex !== v.laneIndex) continue;
          const gapM = ahead.distanceM - v.distanceM - (ahead.lengthM + v.lengthM) * 0.5;
          if (gapM > 0 && gapM < 26) {
            if (ahead.speedMps < desiredMps) {
              desiredMps = Math.max(4, ahead.speedMps * 0.96);
              if (gapM < 16) {
                v.braking = true;
              }
            }
          }
        }
      }

      // [H] Horn / Pass-Flash reaction: fast-lane cars ahead blink and yield gently into outer lane
      const relAheadM = v.distanceM - bikeDistanceM;
      if (
        hornFlashActive &&
        !v.oncoming &&
        v.laneIndex === 1 &&
        (v.archetype === 'hatchback' || v.archetype === 'suv') &&
        relAheadM > 6 &&
        relAheadM < 62 &&
        v.turnSignal === 0 &&
        !v.yieldingToHorn
      ) {
        if (isLaneSpotClear(v.distanceM + 6, 2, v.lengthM, v.id)) {
          v.yieldingToHorn = true;
          v.turnSignal = 1; // Right / outer lane blinker
          v.laneChangeDelaySec = 0.45;
          v.targetLateralM = LANE_X_SLOW;
          v.laneIndex = 2;
        }
      }

      // Occasional hatchback lane-change with 1.2s advance amber LED blinker warning
      if (
        !v.oncoming &&
        v.archetype === 'hatchback' &&
        v.turnSignal === 0 &&
        relAheadM > 28 &&
        relAheadM < 120 &&
        nextRand() < dt * (trafficMode === 'rush' ? 0.08 : 0.04)
      ) {
        const nextLane = v.laneIndex === 2 ? 1 : 2;
        if (
          !hasWallBlockage(v.distanceM, nextLane) &&
          isLaneSpotClear(v.distanceM, nextLane, v.lengthM, v.id)
        ) {
          v.turnSignal = nextLane > v.laneIndex ? 1 : -1;
          v.laneChangeDelaySec = BLINKER_ADVANCE_SEC;
          v.targetLateralM = nextLane === 1 ? LANE_X_FAST : LANE_X_SLOW;
          v.laneIndex = nextLane;
        }
      }

      // Smooth lateral transition after blinker advance delay expires
      if (v.laneChangeDelaySec > 0) {
        v.laneChangeDelaySec = Math.max(0, v.laneChangeDelaySec - dt);
      } else if (Math.abs(v.targetLateralM - v.lateralM) > 0.02) {
        const latDiff = v.targetLateralM - v.lateralM;
        const latRate = v.yieldingToHorn ? 1.85 : 1.25;
        v.lateralM += Math.sign(latDiff) * Math.min(Math.abs(latDiff), latRate * dt);
      } else if (v.turnSignal !== 0) {
        v.lateralM = v.targetLateralM;
        v.turnSignal = 0;
        v.yieldingToHorn = false;
      }

      // Integrate speed & world distance
      const accelRate = v.braking ? 7.5 : 2.8;
      v.speedMps += (desiredMps - v.speedMps) * clamp(dt * accelRate, 0, 1);
      if (v.oncoming) {
        v.distanceM -= v.speedMps * dt;
      } else {
        v.distanceM += v.speedMps * dt;
      }
    }

    // 4. Evaluate Aerodynamic Slipstream Draft, Near-Misses, and Humane Scrape Recovery
    const bikeSpeedKph = Math.max(0, bikeSpeedMps * 3.6);
    let targetDraftFactor = 0;
    let slipstreamVehicleId: number | null = null;
    let nearMissTriggered = false;
    let nearMissSide: -1 | 1 = 1;
    let nearMissRelSpeedKph = 0;
    let scrapeOccurred = false;
    let scrapeTargetSpeedMps: number | null = null;
    let evasiveLateralNudgeM = 0;

    for (let i = 0; i < MAX_TRAFFIC_VEHICLES; i++) {
      const v = pool[i];
      if (!v.active) continue;

      const relDistM = v.distanceM - bikeDistanceM;
      const latDeltaM = bikeLateralM - v.lateralM;
      const absLatDeltaM = Math.abs(latDeltaM);
      const vehHalfW = v.widthM * 0.5;
      const vehHalfL = v.lengthM * 0.5;

      // A) Aerodynamic Slipstream Draft behind bus, lorry, or suv (6m..32m, >65 km/h)
      if (
        !v.oncoming &&
        bikeSpeedKph > SLIPSTREAM_MIN_SPEED_KPH &&
        (v.archetype === 'bus' || v.archetype === 'lorry' || v.archetype === 'suv')
      ) {
        const tailGapM = relDistM - vehHalfL - BIKE_HALF_LENGTH_M;
        const wakeHalfW = vehHalfW + 0.35;
        if (
          tailGapM >= SLIPSTREAM_MIN_DIST_M &&
          tailGapM <= SLIPSTREAM_MAX_DIST_M &&
          absLatDeltaM < wakeHalfW
        ) {
          const distNorm =
            1 - (tailGapM - SLIPSTREAM_MIN_DIST_M) / (SLIPSTREAM_MAX_DIST_M - SLIPSTREAM_MIN_DIST_M);
          const latNorm = 1 - absLatDeltaM / wakeHalfW;
          const sizeWeight = v.archetype === 'bus' ? 1.0 : v.archetype === 'lorry' ? 0.96 : 0.78;
          const candidateDraft = MAX_DRAFT_FACTOR * sizeWeight * (0.45 + 0.55 * distNorm) * clamp(latNorm * 1.45, 0, 1);
          if (candidateDraft > targetDraftFactor) {
            targetDraftFactor = candidateDraft;
            slipstreamVehicleId = v.id;
          }
        }
      }

      // B) Bounding-box overlap check -> Humane Non-Frustrating Scrape Recovery
      const overlapX = absLatDeltaM < vehHalfW + BIKE_HALF_WIDTH_M - 0.08;
      const overlapZ = Math.abs(relDistM) < vehHalfL + BIKE_HALF_LENGTH_M - 0.12;
      if (overlapX && overlapZ && invulnerableTimerSec <= 0) {
        scrapeOccurred = true;
        invulnerableTimerSec = SCRAPE_INVULN_SEC;
        scrapeAlertTimerSec = SCRAPE_ALERT_SEC;
        nearMissCount = 0;
        flowMultiplier = 1;
        v.nearMissAwarded = true;

        // Smoothly bleed speed down to match traffic & nudge laterally clear without resetting
        const safeMatchSpeed = v.oncoming
          ? Math.max(8, bikeSpeedMps * 0.55)
          : Math.min(bikeSpeedMps, Math.max(5, v.speedMps * 0.92));
        scrapeTargetSpeedMps = safeMatchSpeed;

        const pushDir = latDeltaM >= 0 ? 1 : -1;
        // Prefer nudging inward toward road center if near outer edge
        const safePushDir =
          bikeLateralM > 3.2 ? -1 : bikeLateralM < -3.2 ? 1 : pushDir;
        evasiveLateralNudgeM = safePushDir * 1.35;
      }

      // C) Near-Miss Overtake Streak (<= 1.35m lateral clearance, relativeSpeed > 25 km/h)
      if (!v.nearMissAwarded && !scrapeOccurred && invulnerableTimerSec <= 0) {
        const edgeClearanceM = absLatDeltaM - (vehHalfW + BIKE_HALF_WIDTH_M);
        const relSpeedKph = v.oncoming
          ? (bikeSpeedMps + v.speedMps) * 3.6
          : (bikeSpeedMps - v.speedMps) * 3.6;

        if (
          Math.abs(relDistM) < vehHalfL + 0.7 &&
          edgeClearanceM >= 0.04 &&
          edgeClearanceM <= NEAR_MISS_CLEARANCE_M &&
          relSpeedKph > NEAR_MISS_MIN_REL_KPH
        ) {
          v.nearMissAwarded = true;
          nearMissCount += 1;
          flowMultiplier = Math.min(12, nearMissCount);
          nearMissTriggered = true;
          nearMissSide = latDeltaM >= 0 ? -1 : 1; // vehicle is on left (-1) or right (+1) of bike
          nearMissRelSpeedKph = relSpeedKph;
        }
      }
    }

    // Smoothly ramp draftFactor so RPM/top-speed surge feels physical inside the wake
    const draftRate = targetDraftFactor > draftFactor ? 3.8 : 4.5;
    draftFactor += (targetDraftFactor - draftFactor) * clamp(dt * draftRate, 0, 1);
    if (draftFactor < 0.005) {
      draftFactor = 0;
    }
    const inSlipstream = draftFactor >= 0.06 && slipstreamVehicleId !== null;
    const scrapeAlertActive = scrapeAlertTimerSec > 0;

    sharedTrafficTelemetry = {
      mode: trafficMode,
      inSlipstream,
      draftFactor,
      nearMissCount,
      flowMultiplier,
      scrapeAlertActive,
    };

    return {
      vehicles: pool,
      activeCount,
      inSlipstream,
      draftFactor,
      slipstreamVehicleId,
      nearMissCount,
      flowMultiplier,
      nearMissTriggered,
      nearMissSide,
      nearMissRelSpeedKph,
      scrapeOccurred,
      scrapeAlertActive,
      invulnerableActive: invulnerableTimerSec > 0,
      scrapeTargetSpeedMps,
      evasiveLateralNudgeM,
    };
  };

  return {
    vehicles: pool,
    reset,
    step,
  };
}
