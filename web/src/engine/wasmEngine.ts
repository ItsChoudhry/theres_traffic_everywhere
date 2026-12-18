import initWasm, * as wasmPkg from '../wasm-pkg/bus_engine';
import type {
  GameAction,
  GameState,
  LevelDefinition,
  MoveResult,
  PuzzleEngine,
  SolveResult,
  ValidationReport,
} from './types';

interface WasmSessionLike {
  init_level(levelJson: string): string;
  load_state(stateJson: string): void;
  apply_action(actionJson: string): string;
  get_unblocked_vehicles(): string;
  get_pullable_pin_ids?(): string;
  solve_from_current(maxStates: number): string;
}

type WasmSessionConstructor = new () => WasmSessionLike;

let initPromise: Promise<PuzzleEngine> | null = null;

/**
 * Loads and initializes the compiled Rust/WASM `bus-engine` module once per page session.
 */
export function loadWasmEngine(): Promise<PuzzleEngine> {
  if (!initPromise) {
    initPromise = initWasm().then(() => createWasmEngineFacade());
  }
  return initPromise;
}

function createWasmEngineFacade(): PuzzleEngine {
  // Feature-detect WasmSession so TypeScript compiles cleanly even before `npm run build:wasm` regenerates wasm-pkg.
  const SessionCtor = (wasmPkg as unknown as { WasmSession?: WasmSessionConstructor }).WasmSession;
  const session: WasmSessionLike | null =
    typeof SessionCtor === 'function' ? new SessionCtor() : null;
  let syncedStateRef: GameState | null = null;

  return {
    initLevel(level: LevelDefinition): GameState {
      const levelJson = JSON.stringify(level);
      if (session) {
        const raw = session.init_level(levelJson);
        const state = JSON.parse(raw) as GameState;
        syncedStateRef = state;
        return state;
      }
      const raw = wasmPkg.wasm_init_level(levelJson);
      return JSON.parse(raw) as GameState;
    },

    applyAction(state: GameState, action: GameAction): MoveResult {
      const actionJson = JSON.stringify(action);
      if (session) {
        if (state !== syncedStateRef) {
          session.load_state(JSON.stringify(state));
        }
        const raw = session.apply_action(actionJson);
        const result = JSON.parse(raw) as MoveResult;
        syncedStateRef = result.changed ? result.state : state;
        return result;
      }
      const raw = wasmPkg.wasm_apply_action(JSON.stringify(state), actionJson);
      return JSON.parse(raw) as MoveResult;
    },

    getUnblockedVehicles(state: GameState): string[] {
      if (session && state === syncedStateRef) {
        const raw = session.get_unblocked_vehicles();
        return JSON.parse(raw) as string[];
      }
      const raw = wasmPkg.wasm_get_unblocked_vehicles(JSON.stringify(state));
      return JSON.parse(raw) as string[];
    },

    getPullablePinIds(state: GameState): string[] {
      if (session && state === syncedStateRef && typeof session.get_pullable_pin_ids === 'function') {
        const raw = session.get_pullable_pin_ids();
        return JSON.parse(raw) as string[];
      }
      const fn = (wasmPkg as unknown as { wasm_get_pullable_pin_ids?: (s: string) => string })
        .wasm_get_pullable_pin_ids;
      if (typeof fn === 'function') {
        return JSON.parse(fn(JSON.stringify(state))) as string[];
      }
      return [];
    },

    validateLevel(level: LevelDefinition): ValidationReport {
      const raw = wasmPkg.wasm_validate_level(JSON.stringify(level));
      return JSON.parse(raw) as ValidationReport;
    },

    solveLevel(level: LevelDefinition, maxStates = 50_000): SolveResult {
      const raw = wasmPkg.wasm_solve_level(JSON.stringify(level), maxStates);
      return JSON.parse(raw) as SolveResult;
    },

    solveFromState(state: GameState, maxStates = 25_000): SolveResult {
      if (session && state === syncedStateRef) {
        const raw = session.solve_from_current(maxStates);
        return JSON.parse(raw) as SolveResult;
      }
      const raw = wasmPkg.wasm_solve_from_state(JSON.stringify(state), maxStates);
      return JSON.parse(raw) as SolveResult;
    },
  };
}
