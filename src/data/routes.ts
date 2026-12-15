export type RoadRouteId =
  | 'malabar-nh66'
  | 'western-ghats'
  | 'munnar-gap'
  | 'athirappilly-forest'
  | 'dyno-strip';

export type RoadCameraMode = 'pov' | 'side' | 'chase' | 'orbit';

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
    name: 'NH-66 Malabar Coast (Mahe – Kozhikode)',
    shortName: 'NH-66 Malabar Coast',
    description:
      'Wide fast coastal asphalt flanked by leaning coconut palm groves, rust-red Malabar laterite walls, NHAI overhead gantries, and Arabian Sea sunset reflections.',
    usesManualIncline: false,
    skyTopColor: '#0b1021',
    skyBottomColor: '#2c1d28',
    horizonAccentColor: '#f59e0b',
    hasDragTimer: true,
  },
  {
    id: 'western-ghats',
    name: 'Wayanad Churam (Thamarassery Ghat — 9 Hairpins)',
    shortName: 'Wayanad Churam (9 Hairpins)',
    description:
      'Steep 8%–14% climbs & tight switchbacks with sheer mossy granite cliff walls, black-and-yellow ghat parapet blocks, and yellow HAIRPIN BEND chevrons.',
    usesManualIncline: false,
    skyTopColor: '#071318',
    skyBottomColor: '#13262b',
    horizonAccentColor: '#10b981',
    hasDragTimer: false,
  },
  {
    id: 'munnar-gap',
    name: 'Munnar Gap Road (NH-85 High Range)',
    shortName: 'Munnar Gap Road (NH-85)',
    description:
      'Ultra-smooth high-altitude ribbons flanked by stepped emerald-green tea plantation terraces, continuous steel W-beam guardrails, and drifting mountain mist.',
    usesManualIncline: false,
    skyTopColor: '#0d1b24',
    skyBottomColor: '#223843',
    horizonAccentColor: '#34d399',
    hasDragTimer: false,
  },
  {
    id: 'athirappilly-forest',
    name: 'Athirappilly – Valparai Forest Twisties (SH-21)',
    shortName: 'Athirappilly – Valparai SH-21',
    description:
      'Winding 2-lane rainforest corridor with overhanging broadleaf canopy & bamboo arches, red-earth shoulders, and yellow-and-white Kerala PWD kilometer stones.',
    usesManualIncline: false,
    skyTopColor: '#071710',
    skyBottomColor: '#163022',
    horizonAccentColor: '#84cc16',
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
      sectionLabel:
        manualInclinePct > 0
          ? `DYNO STRIP (+${manualInclinePct.toFixed(1)}%)`
          : 'ENDLESS DYNO STRAIGHT',
    };
  }

  if (routeId === 'malabar-nh66') {
    if (d < 260) {
      return { gradePct: 0, curvature: 0, sectionLabel: 'MAHE – NH-66 LAUNCH STRAIGHT' };
    }
    const c = (d - 260) % 900;
    if (c < 180) {
      const k = Math.sin((c / 180) * Math.PI) * 0.42;
      return { gradePct: 0.5, curvature: k, sectionLabel: 'KAPPAD COASTAL RIGHT SWEEPER' };
    }
    if (c < 360) {
      return { gradePct: 0, curvature: 0, sectionLabel: 'ARABIAN SEA PROMENADE' };
    }
    if (c < 580) {
      const k = -Math.sin(((c - 360) / 220) * Math.PI) * 0.5;
      return { gradePct: 1.2, curvature: k, sectionLabel: 'PALM GROVE LEFT SWEEPER' };
    }
    if (c < 720) {
      const k = Math.sin(((c - 580) / 140) * Math.PI) * 0.35;
      return { gradePct: 0.4, curvature: k, sectionLabel: 'ELATHUR BRIDGE CHICANE' };
    }
    return { gradePct: 0, curvature: 0, sectionLabel: 'KOZHIKODE EXPRESS STRAIGHT' };
  }

  if (routeId === 'munnar-gap') {
    if (d < 60) {
      return { gradePct: 2.0, curvature: 0, sectionLabel: 'NH-85 DEVIKULAM APPROACH' };
    }
    const cycle = (d - 60) % 760;
    if (cycle < 190) {
      const t = cycle / 190;
      const grade = 4.5 + 4.0 * smoothstep(0, 190, cycle);
      const k = Math.sin(t * Math.PI) * 0.62;
      return { gradePct: grade, curvature: k, sectionLabel: 'LOCKHART GAP RIGHT SWEEPER (8.5%)' };
    }
    if (cycle < 340) {
      const grade = 8.5 - 3.5 * smoothstep(190, 340, cycle);
      return { gradePct: grade, curvature: -0.08, sectionLabel: 'TEA TERRACE RIDGE STRAIGHT' };
    }
    if (cycle < 560) {
      const t = (cycle - 340) / 220;
      const grade = 5.0 + 4.5 * smoothstep(340, 560, cycle);
      const k = -Math.sin(t * Math.PI) * 0.68;
      return { gradePct: grade, curvature: k, sectionLabel: 'GAP ROAD MISTY LEFT CARVE (9.5%)' };
    }
    const t = (cycle - 560) / 200;
    const grade = 9.5 - 5.0 * smoothstep(560, 760, cycle);
    const k = Math.sin(t * Math.PI * 2) * 0.36;
    return { gradePct: grade, curvature: k, sectionLabel: 'KANNAN DEVAN HIGH-RANGE S-BENDS' };
  }

  if (routeId === 'athirappilly-forest') {
    if (d < 50) {
      return { gradePct: 1.5, curvature: 0, sectionLabel: 'SH-21 ATHIRAPPILLY FALLS GATE' };
    }
    const cycle = (d - 50) % 640;
    if (cycle < 150) {
      const t = cycle / 150;
      const grade = 3.0 + 4.5 * smoothstep(0, 150, cycle);
      const k = Math.sin(t * Math.PI) * 0.72;
      return { gradePct: grade, curvature: k, sectionLabel: 'BAMBOO ARCH RIGHT TWISTY' };
    }
    if (cycle < 310) {
      const t = (cycle - 150) / 160;
      const grade = 7.5 - 2.5 * smoothstep(150, 310, cycle);
      const k = -Math.sin(t * Math.PI) * 0.76;
      return { gradePct: grade, curvature: k, sectionLabel: 'VAZHACHAL CANOPY LEFT BEND' };
    }
    if (cycle < 460) {
      const t = (cycle - 310) / 150;
      const grade = 5.0 + 5.0 * smoothstep(310, 460, cycle);
      const k = Math.sin(t * Math.PI * 2) * 0.58;
      return { gradePct: grade, curvature: k, sectionLabel: 'SHOLAYAR RAINFOREST CHICANE' };
    }
    const t = (cycle - 460) / 180;
    const grade = 10.0 - 6.5 * smoothstep(460, 640, cycle);
    const k = -Math.sin(t * Math.PI) * 0.64;
    return { gradePct: grade, curvature: k, sectionLabel: 'VALPARAI ESTATE CLIMB' };
  }

  // Wayanad Churam (Thamarassery Ghat — 9 Hairpins): steep 8%–14% climbs & tight switchbacks
  if (d < 35) {
    return { gradePct: 4.0, curvature: 0, sectionLabel: 'ADIVARAM CHURAM BASE' };
  }
  const cycle = (d - 35) % 560;
  if (cycle < 110) {
    const grade = 8.0 + 2.5 * smoothstep(0, 110, cycle);
    const k = Math.sin((cycle / 110) * Math.PI) * 0.44;
    return { gradePct: grade, curvature: k, sectionLabel: 'CHURAM RAMP (8→10.5%)' };
  }
  if (cycle < 230) {
    const t = (cycle - 110) / 120;
    const grade = 10.5 + 3.5 * smoothstep(110, 230, cycle);
    const k = Math.sin(t * Math.PI) * 0.9;
    return { gradePct: grade, curvature: k, sectionLabel: 'HAIRPIN BEND RIGHT (14%)' };
  }
  if (cycle < 340) {
    const grade = 14.0 - 5.5 * smoothstep(230, 340, cycle);
    return { gradePct: grade, curvature: 0.06, sectionLabel: 'GRANITE CLIFF STRAIGHT (8.5%)' };
  }
  if (cycle < 460) {
    const t = (cycle - 340) / 120;
    const grade = 8.5 + 5.5 * smoothstep(340, 460, cycle);
    const k = -Math.sin(t * Math.PI) * 0.92;
    return { gradePct: grade, curvature: k, sectionLabel: 'HAIRPIN BEND LEFT (14%)' };
  }
  const grade = 14.0 - 5.5 * smoothstep(460, 560, cycle);
  return { gradePct: grade, curvature: 0, sectionLabel: 'LAKKIDI VIEWPOINT CLIMB (8.5%)' };
}
