import type { RegionTheme as RegionThemeId } from '../engine/types';

export type { RegionTheme as RegionThemeId } from '../engine/types';

export const REGION_ORDER: readonly RegionThemeId[] = [
  'east_asia',
  'south_asia',
  'middle_east',
  'africa',
  'latin_america',
  'america',
] as const;

export interface RegionModelPaths {
  car: string;
  van: string;
  bus: string;
  coach: string;
  ambulance: string;
  garage: string;
  boulder: string;
  propTree: string;
  propAccent: string;
}

export interface RegionDefinition {
  id: RegionThemeId;
  name: string;
  subtitle: string;
  accentHex: string;
  badgeBg: string;
  badgeFg: string;
  plazaBaseHex: string;
  plazaTileHex: string;
  lotFloorHex: string;
  skyBgHex: string;
  curbTintHex: string;
  boulderHex: string;
  garageWallHex: string;
  garageTrimHex: string;
  modelPaths: RegionModelPaths;
}

function buildModelPaths(id: RegionThemeId): RegionModelPaths {
  const base = `models/regions/${id}`;
  return {
    car: `${base}/car.glb`,
    van: `${base}/van.glb`,
    bus: `${base}/bus.glb`,
    coach: `${base}/coach.glb`,
    ambulance: `${base}/ambulance.glb`,
    garage: `${base}/garage.glb`,
    boulder: `${base}/boulder.glb`,
    propTree: `${base}/prop_tree.glb`,
    propAccent: `${base}/prop_accent.glb`,
  };
}

export const REGION_DEFINITIONS: Record<RegionThemeId, RegionDefinition> = {
  east_asia: {
    id: 'east_asia',
    name: 'East Asia',
    subtitle: 'Neon Pagoda & Kei Streets',
    accentHex: '#dc2626',
    badgeBg: '#fee2e2',
    badgeFg: '#991b1b',
    plazaBaseHex: '#e5e7eb',
    plazaTileHex: '#cbd5e1',
    lotFloorHex: '#64748b',
    skyBgHex: '#dbeafe',
    curbTintHex: '#f87171',
    boulderHex: '#78716c',
    garageWallHex: '#f1f5f9',
    garageTrimHex: '#dc2626',
    modelPaths: buildModelPaths('east_asia'),
  },
  south_asia: {
    id: 'south_asia',
    name: 'South Asia',
    subtitle: 'Marigold Bazaars & Tuk-Tuks',
    accentHex: '#d97706',
    badgeBg: '#fef3c7',
    badgeFg: '#92400e',
    plazaBaseHex: '#fef3c7',
    plazaTileHex: '#fde68a',
    lotFloorHex: '#78716c',
    skyBgHex: '#e0f2fe',
    curbTintHex: '#f59e0b',
    boulderHex: '#a8a29e',
    garageWallHex: '#fffbeb',
    garageTrimHex: '#d97706',
    modelPaths: buildModelPaths('south_asia'),
  },
  middle_east: {
    id: 'middle_east',
    name: 'Middle East',
    subtitle: 'Sandstone Arches & Desert Sun',
    accentHex: '#0284c7',
    badgeBg: '#e0f2fe',
    badgeFg: '#075985',
    plazaBaseHex: '#f5ebd6',
    plazaTileHex: '#e6d5b8',
    lotFloorHex: '#8c7a6b',
    skyBgHex: '#bae6fd',
    curbTintHex: '#0ea5e9',
    boulderHex: '#b49a78',
    garageWallHex: '#faf3e3',
    garageTrimHex: '#0284c7',
    modelPaths: buildModelPaths('middle_east'),
  },
  africa: {
    id: 'africa',
    name: 'Africa',
    subtitle: 'Savanna Acacia & Danfo Hubs',
    accentHex: '#15803d',
    badgeBg: '#dcfce7',
    badgeFg: '#166534',
    plazaBaseHex: '#ecfccb',
    plazaTileHex: '#d9f99d',
    lotFloorHex: '#71717a',
    skyBgHex: '#fef9c3',
    curbTintHex: '#eab308',
    boulderHex: '#9a7b5c',
    garageWallHex: '#fefce8',
    garageTrimHex: '#15803d',
    modelPaths: buildModelPaths('africa'),
  },
  latin_america: {
    id: 'latin_america',
    name: 'Latin America',
    subtitle: 'Cobblestone Plazas & Fiesta Buses',
    accentHex: '#7c3aed',
    badgeBg: '#f3e8ff',
    badgeFg: '#5b21b6',
    plazaBaseHex: '#fce7f3',
    plazaTileHex: '#fbcfe8',
    lotFloorHex: '#6b7280',
    skyBgHex: '#e0f2fe',
    curbTintHex: '#ec4899',
    boulderHex: '#8b7e74',
    garageWallHex: '#fdf2f8',
    garageTrimHex: '#7c3aed',
    modelPaths: buildModelPaths('latin_america'),
  },
  america: {
    id: 'america',
    name: 'America',
    subtitle: 'Metro Avenues & Yellow Coaches',
    accentHex: '#2563eb',
    badgeBg: '#dbeafe',
    badgeFg: '#1e40af',
    plazaBaseHex: '#e2e8f0',
    plazaTileHex: '#cbd5e1',
    lotFloorHex: '#64748b',
    skyBgHex: '#dbeafe',
    curbTintHex: '#3b82f6',
    boulderHex: '#78716c',
    garageWallHex: '#f8fafc',
    garageTrimHex: '#2563eb',
    modelPaths: buildModelPaths('america'),
  },
};

/**
 * Returns the rotating World Tour region for a given 1-based campaign level order.
 * Levels 1–100 follow 3 tour rounds of 5–6 level legs; levels 101+ cycle infinitely every 5 levels.
 */
export function getRegionForLevelOrder(order: number): RegionThemeId {
  if (order >= 101) {
    return REGION_ORDER[Math.floor((order - 101) / 5) % REGION_ORDER.length];
  }
  if (order <= 5) return 'east_asia';
  if (order <= 11) return 'south_asia';
  if (order <= 17) return 'middle_east';
  if (order <= 22) return 'africa';
  if (order <= 28) return 'latin_america';
  if (order <= 33) return 'america';

  if (order <= 39) return 'east_asia';
  if (order <= 45) return 'south_asia';
  if (order <= 50) return 'middle_east';
  if (order <= 55) return 'africa';
  if (order <= 61) return 'latin_america';
  if (order <= 66) return 'america';

  if (order <= 72) return 'east_asia';
  if (order <= 78) return 'south_asia';
  if (order <= 84) return 'middle_east';
  if (order <= 90) return 'africa';
  if (order <= 95) return 'latin_america';
  return 'america';
}
