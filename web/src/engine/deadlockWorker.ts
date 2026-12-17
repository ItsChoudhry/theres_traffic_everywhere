import * as wasmPkg from '../wasm-pkg/bus_engine';
import type { GameState, LevelDefinition, PuzzleEngine } from './types';
import { loadWasmEngine } from './wasmEngine';

export interface DeadlockProbeWorkerRequest {
  type?: 'probe';
  reqId: number;
  state: GameState;
  maxStates: number;
}

export interface EndlessGenerateWorkerRequest {
  type: 'generate_endless';
  reqId: number;
  levelOrder: number;
  randomSeed?: number;
}

export interface DailyGenerateWorkerRequest {
  type: 'generate_daily';
  reqId: number;
  dateYmd: number;
}

export interface HintWorkerRequest {
  type: 'hint';
  reqId: number;
  state: GameState;
  maxStates: number;
}

export type DeadlockWorkerRequest =
  | DeadlockProbeWorkerRequest
  | EndlessGenerateWorkerRequest
  | DailyGenerateWorkerRequest
  | HintWorkerRequest;

export interface DeadlockProbeWorkerResponse {
  type?: 'probe_result';
  reqId: number;
  solvable: boolean;
  exploredStates: number;
  error?: string;
}

export interface EndlessGenerateWorkerResponse {
  type: 'endless_result';
  reqId: number;
  levelOrder: number;
  level?: LevelDefinition;
  error?: string;
}

export interface DailyGenerateWorkerResponse {
  type: 'daily_result';
  reqId: number;
  dateYmd: number;
  level?: LevelDefinition;
  error?: string;
}

export interface HintWorkerResponse {
  type: 'hint_result';
  reqId: number;
  solvable: boolean;
  vehicleId: string | null;
  exploredStates: number;
  error?: string;
}

export type DeadlockWorkerResponse =
  | DeadlockProbeWorkerResponse
  | EndlessGenerateWorkerResponse
  | DailyGenerateWorkerResponse
  | HintWorkerResponse;

interface WorkerScopeLike {
  onmessage: ((event: MessageEvent<DeadlockWorkerRequest>) => void) | null;
  postMessage(message: DeadlockWorkerResponse): void;
}

let enginePromise: Promise<PuzzleEngine> | null = null;

function getWorkerEngine(): Promise<PuzzleEngine> {
  if (!enginePromise) {
    enginePromise = loadWasmEngine();
  }
  return enginePromise;
}

const workerScope = self as unknown as WorkerScopeLike;

workerScope.onmessage = async (event: MessageEvent<DeadlockWorkerRequest>) => {
  const payload = event.data;

  if (payload.type === 'generate_endless') {
    const { reqId, levelOrder, randomSeed } = payload;
    try {
      await getWorkerEngine();
      const generateFn = (
        wasmPkg as unknown as {
          wasm_generate_endless_level: (order: number, seed?: number) => string;
        }
      ).wasm_generate_endless_level;
      const raw = generateFn(levelOrder, randomSeed);
      const level = JSON.parse(raw) as LevelDefinition;
      workerScope.postMessage({
        type: 'endless_result',
        reqId,
        levelOrder,
        level,
      });
    } catch (err: unknown) {
      enginePromise = null;
      workerScope.postMessage({
        type: 'endless_result',
        reqId,
        levelOrder,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (payload.type === 'generate_daily') {
    const { reqId, dateYmd } = payload;
    try {
      await getWorkerEngine();
      const generateDailyFn = (
        wasmPkg as unknown as {
          wasm_generate_daily_level: (ymd: number) => string;
        }
      ).wasm_generate_daily_level;
      const raw = generateDailyFn(dateYmd);
      const level = JSON.parse(raw) as LevelDefinition;
      workerScope.postMessage({
        type: 'daily_result',
        reqId,
        dateYmd,
        level,
      });
    } catch (err: unknown) {
      enginePromise = null;
      workerScope.postMessage({
        type: 'daily_result',
        reqId,
        dateYmd,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (payload.type === 'hint') {
    const { reqId, state, maxStates } = payload;
    try {
      const engine = await getWorkerEngine();
      const result = engine.solveFromState(state, maxStates);
      workerScope.postMessage({
        type: 'hint_result',
        reqId,
        solvable: result.solvable,
        vehicleId: result.solvable && result.moves.length > 0 ? result.moves[0] : null,
        exploredStates: result.exploredStates,
      });
    } catch (err: unknown) {
      enginePromise = null;
      workerScope.postMessage({
        type: 'hint_result',
        reqId,
        solvable: false,
        vehicleId: null,
        exploredStates: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  const { reqId, state, maxStates } = payload;
  try {
    const engine = await getWorkerEngine();
    const result = engine.solveFromState(state, maxStates);
    workerScope.postMessage({
      type: 'probe_result',
      reqId,
      solvable: result.solvable,
      exploredStates: result.exploredStates,
    });
  } catch (err: unknown) {
    enginePromise = null;
    workerScope.postMessage({
      type: 'probe_result',
      reqId,
      solvable: true,
      exploredStates: 0,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
