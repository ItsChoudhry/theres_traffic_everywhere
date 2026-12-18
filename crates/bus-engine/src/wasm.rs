use wasm_bindgen::prelude::*;

use crate::endless::{
    generate_daily_level, generate_endless_level, generate_endless_level_with_seed,
};
use crate::engine::{apply_action, get_pullable_pin_ids, get_unblocked_vehicle_ids, init_level};
use crate::solver::{solve_from_state, solve_level};
use crate::types::{GameAction, GameState, LevelDefinition};
use crate::validator::validate_level;

fn to_js_err(err: impl std::fmt::Display) -> JsValue {
    JsValue::from_str(&err.to_string())
}

/// Initialize a `GameState` from a JSON-serialized `LevelDefinition`.
#[wasm_bindgen]
pub fn wasm_init_level(level_json: &str) -> Result<String, JsValue> {
    let level: LevelDefinition = serde_json::from_str(level_json).map_err(to_js_err)?;
    let state = init_level(&level);
    serde_json::to_string(&state).map_err(to_js_err)
}

/// Apply a JSON-serialized `GameAction` to a JSON-serialized `GameState` and return a `MoveResult`.
#[wasm_bindgen]
pub fn wasm_apply_action(state_json: &str, action_json: &str) -> Result<String, JsValue> {
    let state: GameState = serde_json::from_str(state_json).map_err(to_js_err)?;
    let action: GameAction = serde_json::from_str(action_json).map_err(to_js_err)?;
    let result = apply_action(&state, &action);
    serde_json::to_string(&result).map_err(to_js_err)
}

/// Return a JSON array of vehicle IDs currently legally dispatchable.
#[wasm_bindgen]
pub fn wasm_get_unblocked_vehicles(state_json: &str) -> Result<String, JsValue> {
    let state: GameState = serde_json::from_str(state_json).map_err(to_js_err)?;
    let ids = get_unblocked_vehicle_ids(&state);
    serde_json::to_string(&ids).map_err(to_js_err)
}

/// Return a JSON array of pull-pin IDs whose exit ray is currently clear.
#[wasm_bindgen]
pub fn wasm_get_pullable_pin_ids(state_json: &str) -> Result<String, JsValue> {
    let state: GameState = serde_json::from_str(state_json).map_err(to_js_err)?;
    let ids = get_pullable_pin_ids(&state);
    serde_json::to_string(&ids).map_err(to_js_err)
}

/// Validate a JSON-serialized `LevelDefinition` and return a `ValidationReport`.
#[wasm_bindgen]
pub fn wasm_validate_level(level_json: &str) -> Result<String, JsValue> {
    let level: LevelDefinition = serde_json::from_str(level_json).map_err(to_js_err)?;
    let report = validate_level(&level);
    serde_json::to_string(&report).map_err(to_js_err)
}

/// Solve a JSON-serialized `LevelDefinition` with zero boosters and return a `SolveResult`.
#[wasm_bindgen]
pub fn wasm_solve_level(level_json: &str, max_states: u32) -> Result<String, JsValue> {
    let level: LevelDefinition = serde_json::from_str(level_json).map_err(to_js_err)?;
    let result = solve_level(&level, max_states as usize);
    serde_json::to_string(&result).map_err(to_js_err)
}

/// Solve from a live `GameState` (ready for post-MVP live WASM Hint functionality).
#[wasm_bindgen]
pub fn wasm_solve_from_state(state_json: &str, max_states: u32) -> Result<String, JsValue> {
    let state: GameState = serde_json::from_str(state_json).map_err(to_js_err)?;
    let result = solve_from_state(&state, max_states as usize);
    serde_json::to_string(&result).map_err(to_js_err)
}

/// Generate a validated, booster-free solvable endless `LevelDefinition`
/// for `level_order >= 301` (randomized when `random_seed` is provided) and return it as JSON.
#[wasm_bindgen]
pub fn wasm_generate_endless_level(
    level_order: u32,
    random_seed: Option<u32>,
) -> Result<String, JsValue> {
    let level = match random_seed {
        Some(seed) => generate_endless_level_with_seed(level_order, seed as u64),
        None => generate_endless_level(level_order),
    };
    serde_json::to_string(&level).map_err(to_js_err)
}

/// Generate the globally deterministic Daily Challenge `LevelDefinition` for a UTC `YYYYMMDD` date.
#[wasm_bindgen]
pub fn wasm_generate_daily_level(date_yyyymmdd: u32) -> Result<String, JsValue> {
    let level = generate_daily_level(date_yyyymmdd);
    serde_json::to_string(&level).map_err(to_js_err)
}

/// Stateful puzzle session holding the active `GameState` directly in Rust linear memory
/// so repeated moves, unblocked checks, and deadlock probes avoid 60KB JSON round-trips.
#[wasm_bindgen]
pub struct WasmSession {
    state: Option<GameState>,
}

impl Default for WasmSession {
    fn default() -> Self {
        Self::new()
    }
}

#[wasm_bindgen]
impl WasmSession {
    /// Create an empty session; call `init_level` or `load_state` before stepping.
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self { state: None }
    }

    /// Initialize a `GameState` from a JSON-serialized `LevelDefinition` and retain it in memory.
    pub fn init_level(&mut self, level_json: &str) -> Result<String, JsValue> {
        let level: LevelDefinition = serde_json::from_str(level_json).map_err(to_js_err)?;
        let state = init_level(&level);
        let serialized = serde_json::to_string(&state).map_err(to_js_err)?;
        self.state = Some(state);
        Ok(serialized)
    }

    /// Sync the session's active `GameState` from JSON (e.g. after Undo or session restore).
    pub fn load_state(&mut self, state_json: &str) -> Result<(), JsValue> {
        let state: GameState = serde_json::from_str(state_json).map_err(to_js_err)?;
        self.state = Some(state);
        Ok(())
    }

    /// Apply a JSON-serialized `GameAction` to the resident `GameState` and return a `MoveResult`.
    pub fn apply_action(&mut self, action_json: &str) -> Result<String, JsValue> {
        let state = self
            .state
            .as_ref()
            .ok_or_else(|| to_js_err("WasmSession has no active GameState"))?;
        let action: GameAction = serde_json::from_str(action_json).map_err(to_js_err)?;
        let result = apply_action(state, &action);
        if result.changed {
            self.state = Some(result.state.clone());
        }
        serde_json::to_string(&result).map_err(to_js_err)
    }

    /// Return a JSON array of vehicle IDs currently legally dispatchable from the resident `GameState`.
    pub fn get_unblocked_vehicles(&self) -> Result<String, JsValue> {
        let state = self
            .state
            .as_ref()
            .ok_or_else(|| to_js_err("WasmSession has no active GameState"))?;
        let ids = get_unblocked_vehicle_ids(state);
        serde_json::to_string(&ids).map_err(to_js_err)
    }

    /// Return a JSON array of pull-pin IDs currently pullable from the resident `GameState`.
    pub fn get_pullable_pin_ids(&self) -> Result<String, JsValue> {
        let state = self
            .state
            .as_ref()
            .ok_or_else(|| to_js_err("WasmSession has no active GameState"))?;
        let ids = get_pullable_pin_ids(state);
        serde_json::to_string(&ids).map_err(to_js_err)
    }

    /// Solve from the resident `GameState` with zero input JSON.
    pub fn solve_from_current(&self, max_states: u32) -> Result<String, JsValue> {
        let state = self
            .state
            .as_ref()
            .ok_or_else(|| to_js_err("WasmSession has no active GameState"))?;
        let result = solve_from_state(state, max_states as usize);
        serde_json::to_string(&result).map_err(to_js_err)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{MoveResult, SolveResult};

    #[test]
    fn wasm_session_matches_stateless_api_and_supports_load_state() {
        let level_json = include_str!("../../../levels/level-01.json");
        let level: LevelDefinition = serde_json::from_str(level_json).expect("valid level-01");
        let stateless_s0 = init_level(&level);

        let mut session = WasmSession::new();
        let session_s0_json = session.init_level(level_json).expect("init_level");
        let session_s0: GameState = serde_json::from_str(&session_s0_json).expect("state json");
        assert_eq!(session_s0, stateless_s0);

        let unblocked_json = session
            .get_unblocked_vehicles()
            .expect("get_unblocked_vehicles");
        let session_unblocked: Vec<String> =
            serde_json::from_str(&unblocked_json).expect("unblocked json");
        let stateless_unblocked = get_unblocked_vehicle_ids(&stateless_s0);
        assert_eq!(session_unblocked, stateless_unblocked);
        assert!(!stateless_unblocked.is_empty());

        // Pick a blocked vehicle if present and confirm unchanged action matches stateless
        if let Some(blocked_v) = stateless_s0
            .vehicles
            .iter()
            .find(|v| !stateless_unblocked.contains(&v.id))
        {
            let blocked_action = GameAction::DispatchVehicle {
                vehicle_id: blocked_v.id.clone(),
            };
            let action_json = serde_json::to_string(&blocked_action).expect("action json");
            let session_blocked: MoveResult =
                serde_json::from_str(&session.apply_action(&action_json).expect("apply blocked"))
                    .expect("move result");
            let stateless_blocked = apply_action(&stateless_s0, &blocked_action);
            assert!(!session_blocked.changed);
            assert_eq!(session_blocked.state, stateless_blocked.state);
            assert_eq!(session_blocked.events, stateless_blocked.events);
        }

        // Dispatch an unblocked vehicle and verify resident state advances identically
        let action = GameAction::DispatchVehicle {
            vehicle_id: stateless_unblocked[0].clone(),
        };
        let action_json = serde_json::to_string(&action).expect("action json");
        let session_res: MoveResult =
            serde_json::from_str(&session.apply_action(&action_json).expect("apply action"))
                .expect("move result");
        let stateless_res = apply_action(&stateless_s0, &action);
        assert!(session_res.changed);
        assert_eq!(session_res.state, stateless_res.state);
        assert_eq!(session_res.events, stateless_res.events);

        let next_unblocked: Vec<String> = serde_json::from_str(
            &session
                .get_unblocked_vehicles()
                .expect("get_unblocked_vehicles after move"),
        )
        .expect("unblocked json");
        assert_eq!(next_unblocked, get_unblocked_vehicle_ids(&stateless_res.state));

        let session_solve: SolveResult = serde_json::from_str(
            &session
                .solve_from_current(1000)
                .expect("solve_from_current"),
        )
        .expect("solve json");
        let stateless_solve = solve_from_state(&stateless_res.state, 1000);
        assert_eq!(session_solve.solvable, stateless_solve.solvable);
        assert_eq!(session_solve.moves, stateless_solve.moves);
        assert_eq!(
            session_solve.explored_states,
            stateless_solve.explored_states
        );

        // Undo / state switch via load_state restores s0 cleanly
        session
            .load_state(&session_s0_json)
            .expect("load_state s0");
        let restored_unblocked: Vec<String> = serde_json::from_str(
            &session
                .get_unblocked_vehicles()
                .expect("get_unblocked_vehicles after load_state"),
        )
        .expect("unblocked json");
        assert_eq!(restored_unblocked, stateless_unblocked);
    }
}
