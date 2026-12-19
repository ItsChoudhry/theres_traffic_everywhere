/// <reference types="vite/client" />
import type { GameAction, GameState, PuzzleEngine } from '../engine/types';
import type { SceneDebugSnapshot } from '../scene/BusSceneController';
import type { AudioStatsSnapshot, RegionAudioProfile, SoundEngine } from '../scene/sound';
import type { RegionThemeId } from '../scene/RegionRegistry';

export interface TrafficEverywhereDebugApi {
  screen: 'menu' | 'playing';
  levelId: string;
  state: GameState;
  status: GameState['status'];
  moveCount: number;
  boarded: number;
  total: number;
  unblocked: string[];
  blocked: string[];
  pullablePins: string[];
  audioUnlocked: () => boolean;
  getAudioStats: () => AudioStatsSnapshot;
  createOfflineSoundEngine: (ctx: BaseAudioContext) => SoundEngine;
  regionAudioProfiles: Record<RegionThemeId, RegionAudioProfile>;
  getSceneTelemetry: () => SceneDebugSnapshot | null;
  getVehicleScreenPoint: (id: string) => { x: number; y: number } | null;
  dispatchVehicle: (id: string) => void;
  pullPin: (pinId: string) => void;
  dispatchAction: (action: GameAction) => void;
  undo: () => void;
  restart: () => void;
  startLevel: (levelId: string) => void;
  startEndlessLevel: (order: number) => Promise<void>;
  startDailyChallenge: () => Promise<void>;
  requestHint: () => Promise<string | null>;
  hintVehicleId: string | null;
  setSpeed: (speed: 1 | 2) => void;
  solveCurrent: (maxStates?: number) => ReturnType<PuzzleEngine['solveFromState']>;
}

export function isDebugHarnessEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  if (import.meta.env.DEV) return true;
  return new URLSearchParams(window.location.search).has('debug');
}

export function installDebugHarness(api: TrafficEverywhereDebugApi | null): void {
  if (typeof window === 'undefined') return;
  const win = window as unknown as Record<string, unknown>;
  if (!isDebugHarnessEnabled() || !api) {
    delete win.__trafficEverywhere;
    return;
  }
  win.__trafficEverywhere = api;
}
