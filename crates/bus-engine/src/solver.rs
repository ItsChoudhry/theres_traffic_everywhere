use std::cmp::Ordering;
use std::collections::{BinaryHeap, HashMap, HashSet};

use crate::engine::{
    apply_action, collect_dispatch_group, first_blocker_for_vehicle, get_pullable_pin_ids,
    init_level, is_vehicle_clamped, resolve_group_exit_order,
};
use crate::types::{
    BaySlot, ColorId, Direction, GameAction, GameState, GameStatus, LevelDefinition, SolveResult,
};

/// Compact, order-independent canonical key for visited-state pruning during zero-booster solving.
/// Uses a `u128` bitmask for remaining lot vehicles instead of allocating & sorting `Vec<String>`
/// on every expansion (~5-10x faster!), supporting up to 128 total lot+garage vehicles while
/// preserving exactness across boulders, ice, garages, spin-car orientations, and feeder boom gates.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct BaseStateKey {
    lot_mask: u128,
    spin_orient_mask: u128,
    garage_remaining: Vec<u8>,
    pins_remaining: u32,
    lifts_remaining: u8,
    clamp_counts: Vec<u16>,
    occupied_bays: Vec<(ColorId, u16, u16)>,
    boulder_counts: Vec<u16>,
    frozen_counts: Vec<(u8, u16)>,
    active_loop_colors: Vec<ColorId>,
    feeder_remaining: u16,
    gated_remaining: u16,
}

fn build_id_index(state: &GameState) -> HashMap<String, u8> {
    let mut all_ids: Vec<String> = state.vehicles.iter().map(|v| v.id.clone()).collect();
    for g in &state.garages {
        for q in &g.queue {
            all_ids.push(q.id.clone());
        }
    }
    for lift in &state.lift_platforms {
        for hv in &lift.hidden_vehicles {
            all_ids.push(hv.id.clone());
        }
    }
    all_ids.sort();
    all_ids.dedup();
    all_ids
        .into_iter()
        .enumerate()
        .map(|(i, id)| (id, (i.min(127)) as u8))
        .collect()
}

fn build_pin_id_index(state: &GameState) -> HashMap<String, u8> {
    let mut all_ids: Vec<String> = state.pull_pins.iter().map(|p| p.id.clone()).collect();
    all_ids.sort();
    all_ids.dedup();
    all_ids
        .into_iter()
        .enumerate()
        .map(|(i, id)| (id, (i.min(31)) as u8))
        .collect()
}

fn canonical_key(
    state: &GameState,
    id_map: &HashMap<String, u8>,
    pin_map: &HashMap<String, u8>,
) -> (BaseStateKey, Vec<(u8, u16)>) {
    let mut lot_mask = 0u128;
    let mut spin_orient_mask = 0u128;
    let mut frozen_counts: Vec<(u8, u16)> = Vec::new();
    let mut amb_countdowns: Vec<(u8, u16)> = Vec::new();

    for v in &state.vehicles {
        let bit = *id_map.get(&v.id).unwrap_or(&0);
        lot_mask |= 1u128 << bit;
        if v.bidirectional {
            let flipped = match v.pose {
                Some(p) => p.angle_deg >= 180,
                None => matches!(v.direction, Direction::S | Direction::W),
            };
            if flipped {
                spin_orient_mask |= 1u128 << bit;
            }
        }
        if v.frozen_departures > 0 {
            frozen_counts.push((bit, v.frozen_departures));
        }
        if let Some(cd) = v.ambulance_countdown {
            amb_countdowns.push((bit, cd));
        }
    }
    frozen_counts.sort_unstable();
    amb_countdowns.sort_unstable();

    let garage_remaining: Vec<u8> = state.garages.iter().map(|g| g.queue.len() as u8).collect();

    let mut occupied_bays: Vec<(ColorId, u16, u16)> = Vec::new();
    let mut boulder_counts: Vec<u16> = Vec::new();

    if let Some(ref vip) = state.vip_bay {
        occupied_bays.push((vip.color, vip.boarded, vip.capacity));
    }

    for slot in &state.bays {
        match slot {
            BaySlot::Occupied { vehicle } => {
                occupied_bays.push((vehicle.color, vehicle.boarded, vehicle.capacity));
            }
            BaySlot::Boulder {
                remaining_departures,
            } => {
                boulder_counts.push(*remaining_departures);
            }
            BaySlot::Empty => {}
        }
    }
    occupied_bays.sort();
    boulder_counts.sort_unstable();

    let mut active_loop_colors = state.active_loop.clone();
    active_loop_colors.sort();

    let mut pins_remaining = 0u32;
    for p in &state.pull_pins {
        let bit = *pin_map.get(&p.id).unwrap_or(&0);
        pins_remaining |= 1u32 << bit;
    }

    let lifts_remaining = state.lift_platforms.len().min(u8::MAX as usize) as u8;

    let mut clamp_counts: Vec<u16> = state
        .clamps
        .iter()
        .map(|c| c.remaining_departures)
        .collect();
    clamp_counts.sort_unstable();

    let key = BaseStateKey {
        lot_mask,
        spin_orient_mask,
        garage_remaining,
        pins_remaining,
        lifts_remaining,
        clamp_counts,
        occupied_bays,
        boulder_counts,
        frozen_counts,
        active_loop_colors,
        feeder_remaining: state.feeder_queue.len() as u16,
        gated_remaining: state.gated_passengers.len() as u16,
    };

    (key, amb_countdowns)
}

/// Dominance-aware ambulance pruning: returns true if `incoming` is strictly worth exploring
/// (i.e. not dominated by any previously visited ambulance countdown vector for the same board).
fn accept_with_dominance(
    visited: &mut HashMap<BaseStateKey, Vec<Vec<(u8, u16)>>>,
    key: BaseStateKey,
    amb_cd: Vec<(u8, u16)>,
) -> bool {
    let entry = visited.entry(key).or_default();
    if amb_cd.is_empty() {
        if entry.is_empty() {
            entry.push(Vec::new());
            return true;
        }
        return false;
    }

    for prev in entry.iter() {
        if prev.len() == amb_cd.len()
            && prev
                .iter()
                .zip(amb_cd.iter())
                .all(|(p, c)| p.0 == c.0 && p.1 >= c.1)
        {
            return false;
        }
    }
    entry.push(amb_cd);
    true
}

/// Fast dead-end check: if an ambulance has only 1 turn left and is currently blocked or frozen,
/// it is mathematically impossible to free AND dispatch it before it expires!
fn has_doomed_ambulance(state: &GameState) -> bool {
    let has_urgent = state
        .vehicles
        .iter()
        .any(|v| v.ambulance_countdown.is_some_and(|c| c <= 1));
    if !has_urgent {
        return false;
    }
    let occupied = crate::engine::build_occupied_map(state);
    let empty_set = HashSet::new();
    let has_pullable_pin = !get_pullable_pin_ids(state).is_empty();
    for v in &state.vehicles {
        if let Some(cd) = v.ambulance_countdown {
            if cd == 0 {
                return true;
            }
            if cd == 1 {
                if v.frozen_departures > 0 || is_vehicle_clamped(state, &v.id) {
                    return true;
                }
                if !has_pullable_pin
                    && first_blocker_for_vehicle(state, v, &occupied, &empty_set).is_some()
                {
                    return true;
                }
            }
        }
    }
    false
}

struct SearchNode {
    priority: u32,
    state: GameState,
    moves: Vec<String>,
    peak_occupied_bays: usize,
}

impl PartialEq for SearchNode {
    fn eq(&self, other: &Self) -> bool {
        self.priority == other.priority
    }
}

impl Eq for SearchNode {}

impl Ord for SearchNode {
    fn cmp(&self, other: &Self) -> Ordering {
        other
            .priority
            .cmp(&self.priority)
            .then_with(|| other.moves.len().cmp(&self.moves.len()))
    }
}

impl PartialOrd for SearchNode {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

fn heuristic_priority(state: &GameState, moves_so_far: usize) -> u32 {
    let remaining_pax =
        (state.active_loop.len() + state.feeder_queue.len() + state.gated_passengers.len()) as u32;
    let remaining_lot = state.vehicles.len() as u32;
    let remaining_garage: u32 = state.garages.iter().map(|g| g.queue.len() as u32).sum();
    let remaining_lift: u32 = state
        .lift_platforms
        .iter()
        .map(|l| l.hidden_vehicles.len() as u32)
        .sum();
    let occupied_bays = count_occupied_bays(&state.bays) as u32;
    let boulders = state
        .bays
        .iter()
        .filter(|b| matches!(b, BaySlot::Boulder { .. }))
        .count() as u32;

    let frozen_sum: u32 = state
        .vehicles
        .iter()
        .map(|v| v.frozen_departures as u32)
        .sum();
    let fogged_count = state.vehicles.iter().filter(|v| v.fogged).count() as u32;
    let pins_remaining = state.pull_pins.len() as u32;
    let clamp_sum: u32 = state
        .clamps
        .iter()
        .map(|c| c.remaining_departures as u32)
        .sum();
    let gated_pax = state.gated_passengers.len() as u32;

    // Strongly prioritize clearing urgent ambulances before their turn countdown expires!
    let mut amb_penalty = 0u32;
    for v in &state.vehicles {
        if let Some(cd) = v.ambulance_countdown {
            amb_penalty += 22;
            if cd <= 4 {
                amb_penalty += (5 - cd as u32) * 14;
            }
        }
    }

    remaining_pax * 4
        + (remaining_lot + remaining_garage + remaining_lift) * 6
        + occupied_bays * 12
        + boulders * 18
        + frozen_sum * 4
        + fogged_count * 3
        + pins_remaining * 10
        + clamp_sum * 3
        + gated_pax
        + amb_penalty
        + moves_so_far as u32
}

fn count_occupied_bays(bays: &[BaySlot]) -> usize {
    bays.iter()
        .filter(|b| matches!(b, BaySlot::Occupied { .. }))
        .count()
}

/// Solves a level definition from scratch using ZERO boosters and only standard bays.
pub fn solve_level(level: &LevelDefinition, max_states: usize) -> SolveResult {
    let initial = init_level(level);
    solve_from_state(&initial, max_states)
}

/// Solves from any live `GameState` using only standard dispatches (no boosters).
/// Also powers live unsolvable detection and future in-game WASM "Hint" queries!
pub fn solve_from_state(initial: &GameState, max_states: usize) -> SolveResult {
    if initial.status == GameStatus::Won {
        return SolveResult {
            solvable: true,
            moves: Vec::new(),
            explored_states: 1,
            peak_occupied_bays: count_occupied_bays(&initial.bays),
        };
    }

    if initial.status == GameStatus::Lost || has_doomed_ambulance(initial) {
        return SolveResult {
            solvable: false,
            moves: Vec::new(),
            explored_states: 1,
            peak_occupied_bays: count_occupied_bays(&initial.bays),
        };
    }

    let id_map = build_id_index(initial);
    let pin_map = build_pin_id_index(initial);
    let mut visited: HashMap<BaseStateKey, Vec<Vec<(u8, u16)>>> = HashMap::new();
    let mut heap: BinaryHeap<SearchNode> = BinaryHeap::new();

    let (init_key, init_amb) = canonical_key(initial, &id_map, &pin_map);
    accept_with_dominance(&mut visited, init_key, init_amb);
    heap.push(SearchNode {
        priority: heuristic_priority(initial, 0),
        state: initial.clone(),
        moves: Vec::new(),
        peak_occupied_bays: count_occupied_bays(&initial.bays),
    });

    let mut explored = 0usize;

    while let Some(node) = heap.pop() {
        explored += 1;
        if explored > max_states {
            break;
        }

        let empty_bays = node
            .state
            .bays
            .iter()
            .filter(|b| matches!(b, BaySlot::Empty))
            .count();

        let mut seen_groups: HashSet<String> = HashSet::new();
        let mut candidate_actions: Vec<(String, GameAction)> = Vec::new();

        for v in &node.state.vehicles {
            let group_key = v
                .chain_group
                .clone()
                .unwrap_or_else(|| format!("__single:{}", v.id));
            if !seen_groups.insert(group_key) {
                continue;
            }
            let group = collect_dispatch_group(&node.state, &v.id);
            let is_utility = group.len() == 1 && group[0].kind.is_utility();
            if (is_utility || group.len() <= empty_bays)
                && group
                    .iter()
                    .all(|m| m.frozen_departures == 0 && !is_vehicle_clamped(&node.state, &m.id))
                && resolve_group_exit_order(&node.state, &group).is_ok()
            {
                let id = group[0].id.clone();
                candidate_actions.push((id.clone(), GameAction::DispatchVehicle { vehicle_id: id }));
            }
        }

        for pin_id in get_pullable_pin_ids(&node.state) {
            candidate_actions.push((format!("pin:{}", pin_id), GameAction::PullPin { pin_id }));
        }

        candidate_actions.sort_by(|a, b| a.0.cmp(&b.0));

        for (move_label, action) in candidate_actions {
            let res = apply_action(&node.state, &action);
            if !res.changed {
                continue;
            }

            let occupied_after = count_occupied_bays(&res.state.bays);
            let peak = node.peak_occupied_bays.max(occupied_after);

            let mut next_moves = node.moves.clone();
            next_moves.push(move_label);

            match res.state.status {
                GameStatus::Won => {
                    return SolveResult {
                        solvable: true,
                        moves: next_moves,
                        explored_states: explored,
                        peak_occupied_bays: peak,
                    };
                }
                GameStatus::Lost => continue,
                GameStatus::Playing => {
                    if has_doomed_ambulance(&res.state) {
                        continue;
                    }
                    let (key, amb_cd) = canonical_key(&res.state, &id_map, &pin_map);
                    if accept_with_dominance(&mut visited, key, amb_cd) {
                        let priority = heuristic_priority(&res.state, next_moves.len());
                        heap.push(SearchNode {
                            priority,
                            state: res.state,
                            moves: next_moves,
                            peak_occupied_bays: peak,
                        });
                    }
                }
            }
        }
    }

    SolveResult {
        solvable: false,
        moves: Vec::new(),
        explored_states: explored,
        peak_occupied_bays: 0,
    }
}
