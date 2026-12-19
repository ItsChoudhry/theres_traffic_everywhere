import type { LevelDefinition, TrackShape } from '../engine/types';
import type { RegionThemeId } from '../scene/RegionRegistry';
import firstLevelJson from '@levels/level-01.json';
import manifestJson from '@levels/manifest.json';

export interface CampaignLevelMeta {
  id: string;
  order: number;
  title: string;
  difficulty: LevelDefinition['difficulty'];
  bayCount: number;
  trackShape?: TrackShape;
  regionTheme?: RegionThemeId;
}

export const FIRST_CAMPAIGN_LEVEL: LevelDefinition = firstLevelJson as LevelDefinition;

export const CAMPAIGN_LEVELS: CampaignLevelMeta[] = (manifestJson as CampaignLevelMeta[]).sort(
  (a, b) => a.order - b.order,
);

const levelLoaders = import.meta.glob<LevelDefinition>('@levels/level-*.json', {
  import: 'default',
});

const loaderById = new Map<string, () => Promise<LevelDefinition>>();
for (const [path, loader] of Object.entries(levelLoaders)) {
  const match = /\/(level-\d+)\.json$/.exec(path);
  if (match) {
    loaderById.set(match[1], loader);
  }
}

const campaignLevelCache = new Map<string, LevelDefinition>([
  [FIRST_CAMPAIGN_LEVEL.id, FIRST_CAMPAIGN_LEVEL],
]);
const inflightLoads = new Map<string, Promise<LevelDefinition>>();
const endlessLevelCache = new Map<string, LevelDefinition>();

export function parseEndlessOrder(levelId: string): number | null {
  const match = /^level-(\d+)$/.exec(levelId.trim());
  if (!match) return null;
  const order = Number(match[1]);
  return Number.isSafeInteger(order) && order >= 301 ? order : null;
}

export function registerEndlessLevel(lvl: LevelDefinition): void {
  endlessLevelCache.set(lvl.id, lvl);
}

export function getLevelById(id: string): LevelDefinition {
  return (
    campaignLevelCache.get(id) ??
    endlessLevelCache.get(id) ??
    FIRST_CAMPAIGN_LEVEL
  );
}

export function prefetchLevelById(id: string | null): void {
  if (!id || campaignLevelCache.has(id) || inflightLoads.has(id)) return;
  const loader = loaderById.get(id);
  if (!loader) return;
  const promise = loader()
    .then((lvl) => {
      campaignLevelCache.set(id, lvl);
      inflightLoads.delete(id);
      return lvl;
    })
    .catch((err) => {
      inflightLoads.delete(id);
      throw err;
    });
  inflightLoads.set(id, promise);
  void promise.catch(() => {});
}

export async function loadLevelById(id: string): Promise<LevelDefinition> {
  const cached = campaignLevelCache.get(id) ?? endlessLevelCache.get(id);
  if (cached) {
    prefetchLevelById(getNextLevelId(id));
    return cached;
  }
  const existing = inflightLoads.get(id);
  if (existing) {
    return existing;
  }
  const loader = loaderById.get(id);
  if (!loader) {
    return FIRST_CAMPAIGN_LEVEL;
  }
  const promise = loader()
    .then((lvl) => {
      campaignLevelCache.set(id, lvl);
      inflightLoads.delete(id);
      prefetchLevelById(getNextLevelId(id));
      return lvl;
    })
    .catch((err) => {
      inflightLoads.delete(id);
      throw err;
    });
  inflightLoads.set(id, promise);
  return promise;
}

export function getNextLevelId(currentId: string): string | null {
  const idx = CAMPAIGN_LEVELS.findIndex((lvl) => lvl.id === currentId);
  if (idx !== -1) {
    if (idx + 1 < CAMPAIGN_LEVELS.length) {
      return CAMPAIGN_LEVELS[idx + 1].id;
    }
    return `level-${CAMPAIGN_LEVELS[idx].order + 1}`;
  }
  const endlessOrder = parseEndlessOrder(currentId);
  if (endlessOrder !== null) {
    return `level-${endlessOrder + 1}`;
  }
  return null;
}

export function getNextLevel(currentId: string): LevelDefinition | null {
  const nextId = getNextLevelId(currentId);
  if (!nextId) return null;
  return (
    campaignLevelCache.get(nextId) ??
    endlessLevelCache.get(nextId) ??
    null
  );
}
