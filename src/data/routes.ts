export type RoadRouteId = 'malabar-nh66' | 'western-ghats' | 'dyno-strip';

export type RoadCameraMode = 'pov' | 'side' | 'chase';

export interface RoadRouteProfile {
  id: RoadRouteId;
  name: string;
  shortName: string;
  description: string;
  usesManualIncline: boolean;
  skyTopColor: string;
  skyBottomColor: string;
  horizonAccentColor: string;
  hasDragTimer: boolean;
}

export interface RouteSample {
  gradePct: number;
  curvature: number; // -1 (sharp left) .. 0 (straight) .. +1 (sharp right)
  sectionLabel: string;
}

export const ROAD_ROUTES: readonly RoadRouteProfile[] = [
  {
    id: 'malabar-nh66',
    name: 'Malabar Coastal Highway (NH-66 Dusk)',
    shortName: 'NH-66 Coastal Dusk',
    description:
      'Sweeping coastal curves and fast dusk straights with automatic 0–60 / 0–100 km/h drag timer and top-speed trap.',
    usesManualIncline: false,
    skyTopColor: '#0b1021',
    skyBottomColor: '#2c1d28',
    horizonAccentColor: '#f59e0b',
    hasDragTimer: true,
  },
  {
    id: 'western-ghats',
    name: 'Western Ghats Hairpin Climb (Wayanad Churam)',
    shortName: 'Wayanad Churam Climb',
    description:
      'Steep 0% → 9% → 14% ghat grades and tight hairpins built to test tall-gear CB350 lugging vs. short-gear Ronin/Duke punch.',
    usesManualIncline: false,
    skyTopColor: '#071318',
    skyBottomColor: '#13262b',
    horizonAccentColor: '#10b981',
    hasDragTimer: false,
  },
  {
    id: 'dyno-strip',
    name: 'Endless Dyno Test Strip',
    shortName: 'Endless Dyno Strip',
    description:
      'Pure straightaway (0% or manual Incline % slider) with live Front/Rear Sprocket Teeth tuning and drag timing.',
    usesManualIncline: true,
    skyTopColor: '#090d14',
    skyBottomColor: '#111827',
    horizonAccentColor: '#38bdf8',
    hasDragTimer: true,
  },
];

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function getRouteProfile(routeId: RoadRouteId): RoadRouteProfile {
  return ROAD_ROUTES.find((r) => r.id === routeId) ?? ROAD_ROUTES[0];
}

export function getRouteSampleAtDistance(
  routeId: RoadRouteId,
  distanceM: number,
  manualInclinePct = 0,
): RouteSample {
  const d = Math.max(0, distanceM);

  if (routeId === 'dyno-strip') {
    return {
      gradePct: clamp(manualInclinePct, 0, 16),
      curvature: 0,
      sectionLabel: manualInclinePct > 0 ? `DYNO STRIP (+${manualInclinePct.toFixed(1)}%)` : 'ENDLESS DYNO STRAIGHT',
    };
  }

  if (routeId === 'malabar-nh66') {
    // First 260m flat launch straight for clean 0-100 km/h runs, then sweeping coastal curves
    if (d < 260) {
      return { gradePct: 0, curvature: 0, sectionLabel: 'NH-66 LAUNCH STRAIGHT' };
    }
    const c = (d - 260) % 900;
    if (c < 180) {
      const k = Math.sin((c / 180) * Math.PI) * 0.42;
      return { gradePct: 0.5, curvature: k, sectionLabel: 'COASTAL RIGHT SWEEPER' };
    }
    if (c < 360) {
      return { gradePct: 0, curvature: 0, sectionLabel: 'ARABIAN SEA STRAIGHT' };
    }
    if (c < 580) {
      const k = -Math.sin(((c - 360) / 220) * Math.PI) * 0.5;
      return { gradePct: 1.2, curvature: k, sectionLabel: 'PALM RIDGE LEFT SWEEPER' };
    }
    if (c < 720) {
      const k = Math.sin(((c - 580) / 140) * Math.PI) * 0.35;
      return { gradePct: 0.4, curvature: k, sectionLabel: 'FAST CHICANE' };
    }
    return { gradePct: 0, curvature: 0, sectionLabel: 'NH-66 TOP-SPEED STRAIGHT' };
  }

  // Western Ghats Hairpin Climb (Wayanad Churam): 0% -> 9% -> 14% with tight hairpins
  if (d < 35) {
    return { gradePct: 0, curvature: 0, sectionLabel: 'CHURAM BASE STAGING' };
  }
  const cycle = (d - 35) % 560;
  if (cycle < 110) {
    const grade = 9.0 * smoothstep(0, 110, cycle);
    const k = Math.sin((cycle / 110) * Math.PI) * 0.38;
    return { gradePct: grade, curvature: k, sectionLabel: 'APPROACH RAMP (0→9%)' };
  }
  if (cycle < 230) {
    const t = (cycle - 110) / 120;
    const grade = 9.0 + 5.0 * smoothstep(110, 230, cycle);
    const k = Math.sin(t * Math.PI) * 0.88;
    return { gradePct: grade, curvature: k, sectionLabel: 'HAIRPIN 01 RIGHT (14%)' };
  }
  if (cycle < 340) {
    const grade = 14.0 - 6.0 * smoothstep(230, 340, cycle);
    return { gradePct: grade, curvature: 0.05, sectionLabel: 'STEEP CHURAM STRAIGHT' };
  }
  if (cycle < 460) {
    const t = (cycle - 340) / 120;
    const grade = 8.0 + 6.0 * smoothstep(340, 460, cycle);
    const k = -Math.sin(t * Math.PI) * 0.92;
    return { gradePct: grade, curvature: k, sectionLabel: 'HAIRPIN 02 LEFT (14%)' };
  }
  const grade = 14.0 - 5.0 * smoothstep(460, 560, cycle);
  return { gradePct: grade, curvature: 0, sectionLabel: 'VIEWPOINT CLIMB (9%)' };
}
