import * as wasmPkg from '../wasm-pkg/bus_engine';
import type { GameState, LevelDefinition, PuzzleEngine } from './types';
import type {
  DailyGenerateWorkerResponse,
  DeadlockWorkerRequest,
  DeadlockWorkerResponse,
  EndlessGenerateWorkerResponse,
  HintWorkerResponse,
} from './deadlockWorker';
import { loadWasmEngine } from './wasmEngine';

export interface DeadlockProbeOutcome {
  solvable: boolean;
  exploredStates: number;
  isDeadlocked: boolean;
  error?: string;
}

export interface HintOutcome {
  solvable: boolean;
  vehicleId: string | null;
  exploredStates: number;
  exhaustedBudget: boolean;
  error?: string;
}

const FALLBACK_MAX_STATES = 32;
const FALLBACK_HINT_MAX_STATES = 512;

interface PendingProbe {
  reqId: number;
  state: GameState;
  maxStates: number;
  fallbackEngine: PuzzleEngine;
  resolve: (outcome: DeadlockProbeOutcome | null) => void;
}

interface PendingHint {
  reqId: number;
  state: GameState;
  maxStates: number;
  fallbackEngine: PuzzleEngine;
  resolve: (outcome: HintOutcome | null) => void;
}

interface PendingEndlessRequest {
  reqId: number;
  levelOrder: number;
  randomSeed?: number;
  resolve: (level: LevelDefinition) => void;
  reject: (err: Error) => void;
}

interface PendingDailyRequest {
  reqId: number;
  dateYmd: number;
  resolve: (level: LevelDefinition) => void;
  reject: (err: Error) => void;
}

function rollRandomEndlessSeed(): number {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] || 1;
  }
  return ((Math.floor(Math.random() * 0xffffffff) >>> 0) || 1);
}

/**
 * Runs Rust/WASM deadlock probes and endless level generation off the main thread
 * via a lazy module Web Worker.
 * Uses monotonic `reqId` cancellation for deadlock probes while keeping endless
 * generation requests independent so they never cancel each other.
 */
export class DeadlockProbeClient {
  private worker: Worker | null = null;
  private workerUnavailable = false;
  private disposed = false;
  private nextReqId = 1;
  private activeReqId = 0;
  private pending: PendingProbe | null = null;
  private activeHintReqId = 0;
  private pendingHint: PendingHint | null = null;

  private pendingEndlessByReqId = new Map<number, PendingEndlessRequest>();
  private dailyCache = new Map<number, LevelDefinition>();
  private pendingDailyByReqId = new Map<number, PendingDailyRequest>();

  private ensureWorker(): Worker | null {
    if (this.disposed || this.workerUnavailable) {
      return null;
    }
    if (this.worker) {
      return this.worker;
    }
    if (typeof Worker === 'undefined') {
      this.workerUnavailable = true;
      return null;
    }
    try {
      const worker = new Worker(new URL('./deadlockWorker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (event: MessageEvent<DeadlockWorkerResponse>) => {
        this.handleWorkerMessage(event.data);
      };
      worker.onerror = () => {
        this.handleWorkerFailure();
      };
      this.worker = worker;
      return worker;
    } catch {
      this.workerUnavailable = true;
      return null;
    }
  }

  private handleWorkerMessage(data: DeadlockWorkerResponse): void {
    if (this.disposed) {
      return;
    }

    if (data.type === 'endless_result') {
      this.handleEndlessWorkerMessage(data);
      return;
    }
    if (data.type === 'daily_result') {
      this.handleDailyWorkerMessage(data);
      return;
    }
    if (data.type === 'hint_result') {
      this.handleHintWorkerMessage(data);
      return;
    }

    if (
      !this.pending ||
      data.reqId !== this.activeReqId ||
      data.reqId !== this.pending.reqId
    ) {
      return;
    }
    const { maxStates, resolve } = this.pending;
    this.pending = null;

    if (data.error) {
      resolve({
        solvable: true,
        exploredStates: data.exploredStates,
        isDeadlocked: false,
        error: data.error,
      });
      return;
    }

    resolve({
      solvable: data.solvable,
      exploredStates: data.exploredStates,
      isDeadlocked: !data.solvable && data.exploredStates < maxStates,
    });
  }

  private handleEndlessWorkerMessage(data: EndlessGenerateWorkerResponse): void {
    const req = this.pendingEndlessByReqId.get(data.reqId);
    if (!req) {
      return;
    }
    this.pendingEndlessByReqId.delete(data.reqId);

    if (data.level && !data.error) {
      req.resolve(data.level);
      return;
    }

    void this.generateEndlessFallback(req.levelOrder, req.randomSeed).then(req.resolve, req.reject);
  }

  private async generateEndlessFallback(
    levelOrder: number,
    randomSeed?: number,
  ): Promise<LevelDefinition> {
    await loadWasmEngine();
    const generateFn = (
      wasmPkg as unknown as {
        wasm_generate_endless_level: (order: number, seed?: number) => string;
      }
    ).wasm_generate_endless_level;
    return JSON.parse(generateFn(levelOrder, randomSeed)) as LevelDefinition;
  }

  private handleDailyWorkerMessage(data: DailyGenerateWorkerResponse): void {
    const req = this.pendingDailyByReqId.get(data.reqId);
    if (!req) {
      return;
    }
    this.pendingDailyByReqId.delete(data.reqId);

    if (data.level && !data.error) {
      this.dailyCache.set(req.dateYmd, data.level);
      req.resolve(data.level);
      return;
    }

    void this.generateDailyFallback(req.dateYmd).then(req.resolve, req.reject);
  }

  private async generateDailyFallback(dateYmd: number): Promise<LevelDefinition> {
    const cached = this.dailyCache.get(dateYmd);
    if (cached) return cached;
    await loadWasmEngine();
    const generateDailyFn = (
      wasmPkg as unknown as {
        wasm_generate_daily_level: (ymd: number) => string;
      }
    ).wasm_generate_daily_level;
    const level = JSON.parse(generateDailyFn(dateYmd)) as LevelDefinition;
    this.dailyCache.set(dateYmd, level);
    return level;
  }

  private handleHintWorkerMessage(data: HintWorkerResponse): void {
    const pending = this.pendingHint;
    if (!pending || data.reqId !== this.activeHintReqId || data.reqId !== pending.reqId) {
      return;
    }
    const { resolve, maxStates, state, fallbackEngine } = pending;
    this.pendingHint = null;

    if (data.error) {
      resolve(this.runFallbackHint(state, maxStates, fallbackEngine));
      return;
    }

    resolve({
      solvable: data.solvable,
      vehicleId: data.vehicleId,
      exploredStates: data.exploredStates,
      exhaustedBudget: !data.solvable && data.exploredStates >= maxStates,
    });
  }

  private runFallbackHint(
    state: GameState,
    maxStates: number,
    fallbackEngine: PuzzleEngine,
  ): HintOutcome {
    const cappedMax = Math.max(1, Math.min(maxStates, FALLBACK_HINT_MAX_STATES));
    const res = fallbackEngine.solveFromState(state, cappedMax);
    return {
      solvable: res.solvable,
      vehicleId: res.solvable && res.moves.length > 0 ? res.moves[0] : null,
      exploredStates: res.exploredStates,
      exhaustedBudget: !res.solvable && res.exploredStates >= cappedMax,
    };
  }

  private handleWorkerFailure(): void {
    this.workerUnavailable = true;
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    const pending = this.pending;
    if (pending && !this.disposed && pending.reqId === this.activeReqId) {
      this.pending = null;
      pending.resolve(
        this.runFallbackProbe(pending.state, pending.maxStates, pending.fallbackEngine),
      );
    } else {
      this.pending = null;
    }

    const pendingHint = this.pendingHint;
    if (pendingHint && !this.disposed && pendingHint.reqId === this.activeHintReqId) {
      this.pendingHint = null;
      pendingHint.resolve(
        this.runFallbackHint(pendingHint.state, pendingHint.maxStates, pendingHint.fallbackEngine),
      );
    } else {
      this.pendingHint = null;
    }

    if (this.pendingDailyByReqId.size > 0) {
      const pendingDaily = Array.from(this.pendingDailyByReqId.values());
      this.pendingDailyByReqId.clear();
      for (const req of pendingDaily) {
        if (this.disposed) {
          req.reject(new Error('DeadlockProbeClient disposed'));
        } else {
          void this.generateDailyFallback(req.dateYmd).then(req.resolve, req.reject);
        }
      }
    }

    if (this.pendingEndlessByReqId.size > 0) {
      const pendingEndless = Array.from(this.pendingEndlessByReqId.values());
      this.pendingEndlessByReqId.clear();
      for (const req of pendingEndless) {
        if (this.disposed) {
          req.reject(new Error('DeadlockProbeClient disposed'));
        } else {
          void this.generateEndlessFallback(req.levelOrder, req.randomSeed).then(
            req.resolve,
            req.reject,
          );
        }
      }
    }
  }

  private runFallbackProbe(
    state: GameState,
    maxStates: number,
    fallbackEngine: PuzzleEngine,
  ): DeadlockProbeOutcome {
    const cappedMax = Math.max(1, Math.min(maxStates, FALLBACK_MAX_STATES));
    const probe = fallbackEngine.solveFromState(state, cappedMax);
    return {
      solvable: probe.solvable,
      exploredStates: probe.exploredStates,
      isDeadlocked: !probe.solvable && probe.exploredStates < cappedMax,
    };
  }

  /**
   * Cancels any in-flight deadlock probe so stale worker replies are discarded.
   */
  cancelPending(): void {
    this.activeReqId = 0;
    if (this.pending) {
      const { resolve } = this.pending;
      this.pending = null;
      resolve(null);
    }
  }

  /**
   * Probes whether `state` is deadlocked, preferring the background Web Worker
   * and falling back to a tight (<= 32 states) main-thread check if Workers are unavailable.
   * Resolves `null` if cancelled, superseded by a newer probe, or disposed.
   */
  probe(
    state: GameState,
    maxStates: number,
    fallbackEngine: PuzzleEngine,
  ): Promise<DeadlockProbeOutcome | null> {
    if (this.disposed) {
      return Promise.resolve(null);
    }

    this.cancelPending();
    const reqId = this.nextReqId++;
    this.activeReqId = reqId;

    const worker = this.ensureWorker();
    if (!worker) {
      if (this.disposed || reqId !== this.activeReqId) {
        return Promise.resolve(null);
      }
      return Promise.resolve(this.runFallbackProbe(state, maxStates, fallbackEngine));
    }

    return new Promise<DeadlockProbeOutcome | null>((resolve) => {
      this.pending = {
        reqId,
        state,
        maxStates,
        fallbackEngine,
        resolve,
      };
      try {
        const message: DeadlockWorkerRequest = {
          type: 'probe',
          reqId,
          state,
          maxStates,
        };
        worker.postMessage(message);
      } catch {
        this.handleWorkerFailure();
      }
    });
  }

  cancelPendingHint(): void {
    this.activeHintReqId = 0;
    if (this.pendingHint) {
      const { resolve } = this.pendingHint;
      this.pendingHint = null;
      resolve(null);
    }
  }

  /**
   * Finds the optimal next winning vehicle ID from `state` off the main thread.
   */
  findHint(
    state: GameState,
    maxStates: number,
    fallbackEngine: PuzzleEngine,
  ): Promise<HintOutcome | null> {
    if (this.disposed) {
      return Promise.resolve(null);
    }

    this.cancelPendingHint();
    const reqId = this.nextReqId++;
    this.activeHintReqId = reqId;

    const worker = this.ensureWorker();
    if (!worker) {
      if (this.disposed || reqId !== this.activeHintReqId) {
        return Promise.resolve(null);
      }
      return Promise.resolve(this.runFallbackHint(state, maxStates, fallbackEngine));
    }

    return new Promise<HintOutcome | null>((resolve) => {
      this.pendingHint = {
        reqId,
        state,
        maxStates,
        fallbackEngine,
        resolve,
      };
      try {
        const message: DeadlockWorkerRequest = {
          type: 'hint',
          reqId,
          state,
          maxStates,
        };
        worker.postMessage(message);
      } catch {
        this.handleWorkerFailure();
      }
    });
  }

  /**
   * Deterministically generates the global Daily Challenge level for UTC `YYYYMMDD`.
   */
  generateDailyLevel(dateYmd: number): Promise<LevelDefinition> {
    const cached = this.dailyCache.get(dateYmd);
    if (cached) {
      return Promise.resolve(cached);
    }
    if (this.disposed) {
      return Promise.reject(new Error('DeadlockProbeClient disposed'));
    }

    const worker = this.ensureWorker();
    if (!worker) {
      return this.generateDailyFallback(dateYmd);
    }

    return new Promise<LevelDefinition>((resolve, reject) => {
      const reqId = this.nextReqId++;
      this.pendingDailyByReqId.set(reqId, {
        reqId,
        dateYmd,
        resolve,
        reject,
      });
      try {
        const message: DeadlockWorkerRequest = {
          type: 'generate_daily',
          reqId,
          dateYmd,
        };
        worker.postMessage(message);
      } catch {
        this.handleWorkerFailure();
      }
    });
  }

  /**
   * Generates a freshly randomized, solver-verified endless level for `levelOrder >= 101` on demand.
   */
  generateEndlessLevel(levelOrder: number, randomSeed?: number): Promise<LevelDefinition> {
    if (this.disposed) {
      return Promise.reject(new Error('DeadlockProbeClient disposed'));
    }

    const seed = randomSeed ?? rollRandomEndlessSeed();
    const worker = this.ensureWorker();
    if (!worker) {
      return this.generateEndlessFallback(levelOrder, seed);
    }

    return new Promise<LevelDefinition>((resolve, reject) => {
      const reqId = this.nextReqId++;
      this.pendingEndlessByReqId.set(reqId, {
        reqId,
        levelOrder,
        randomSeed: seed,
        resolve,
        reject,
      });
      try {
        const message: DeadlockWorkerRequest = {
          type: 'generate_endless',
          reqId,
          levelOrder,
          randomSeed: seed,
        };
        worker.postMessage(message);
      } catch {
        this.handleWorkerFailure();
      }
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelPending();
    this.cancelPendingHint();
    for (const req of this.pendingEndlessByReqId.values()) {
      req.reject(new Error('DeadlockProbeClient disposed'));
    }
    this.pendingEndlessByReqId.clear();
    for (const req of this.pendingDailyByReqId.values()) {
      req.reject(new Error('DeadlockProbeClient disposed'));
    }
    this.pendingDailyByReqId.clear();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}
