use std::collections::{HashMap, HashSet};

use crate::obb::{
    freeform_garage_spawn_pose, normalize_pose, obb_overlap, swept_obb_hit_distance, BlockerHit,
    Obb2D,
};
use crate::types::{
    BaySlot, BlockReason, ClampBlockerState, ColorId, Direction, FeederGateState, GameAction,
    GameState, GameStatus, GarageState, GridPoint, GridSize, LevelDefinition, LiftPlatformState,
    LossReason, MoveResult, ParkedVehicle, PullPinState, SimulationEvent, VehicleDefinition,
    VehicleKind, VehicleState,
};

pub(crate) fn vehicle_state_from_def(v: &VehicleDefinition) -> VehicleState {
    VehicleState {
        id: v.id.clone(),
        kind: v.kind,
        color: v.color,
        length: v.kind.length(),
        capacity: v.kind.capacity(),
        x: v.x,
        y: v.y,
        direction: v.direction,
        pose: v.pose.map(normalize_pose),
        mystery: v.mystery,
        revealed: !v.mystery,
        chain_group: v.chain_group.clone(),
        ambulance_countdown: v.ambulance_countdown,
        frozen_departures: v.frozen_departures,
        bidirectional: v.bidirectional,
        fogged: v.fogged,
    }
}

/// Build the initial deterministic runtime state from a level definition.
pub fn init_level(level: &LevelDefinition) -> GameState {
    let mut all_passengers = Vec::new();
    for run in &level.passenger_runs {
        for _ in 0..run.count {
            all_passengers.push(run.color);
        }
    }
    let mut gated_passengers = Vec::new();
    for run in &level.gated_passenger_runs {
        for _ in 0..run.count {
            gated_passengers.push(run.color);
        }
    }
    let total_passengers = (all_passengers.len() + gated_passengers.len()) as u16;
    let loop_capacity = level.loop_capacity.max(4);
    let split = all_passengers.len().min(loop_capacity);
    let feeder_queue = all_passengers.split_off(split);
    let active_loop = all_passengers;

    let feeder_gates: Vec<FeederGateState> = level
        .feeder_gates
        .iter()
        .map(|g| FeederGateState {
            arm: g.arm,
            unlock_after_boarded: g.unlock_after_boarded,
            unlocked: g.unlock_after_boarded == 0,
        })
        .collect();

    let mut bays = vec![BaySlot::Empty; level.bay_count];
    for blocked in &level.blocked_bays {
        if blocked.bay_index < bays.len() && blocked.clears_after_departures > 0 {
            bays[blocked.bay_index] = BaySlot::Boulder {
                remaining_departures: blocked.clears_after_departures,
            };
        }
    }

    let vehicles: Vec<VehicleState> = level.vehicles.iter().map(vehicle_state_from_def).collect();

    let garages: Vec<GarageState> = level
        .garages
        .iter()
        .map(|g| GarageState {
            id: g.id.clone(),
            x: g.x,
            y: g.y,
            exit_direction: g.exit_direction,
            pose: g.pose.map(normalize_pose),
            wide_group: g.wide_group.clone(),
            queue: g.queue.clone(),
            pending_clear_vehicle_id: None,
        })
        .collect();

    let pull_pins: Vec<PullPinState> = level
        .pull_pins
        .iter()
        .map(|p| PullPinState {
            id: p.id.clone(),
            pose: normalize_pose(p.pose),
            length_milli: p.length_milli,
        })
        .collect();

    let lift_platforms: Vec<LiftPlatformState> = level.lift_platforms.clone();

    let clamps: Vec<ClampBlockerState> = level
        .clamps
        .iter()
        .filter(|c| c.remaining_departures > 0 || !c.anchor_vehicle_ids.is_empty())
        .map(|c| {
            let mut st = c.clone();
            if !st.anchor_vehicle_ids.is_empty() {
                st.remaining_departures = st.anchor_vehicle_ids.len() as u16;
            }
            st
        })
        .collect();

    let mut state = GameState {
        level_id: level.id.clone(),
        region_theme: level.region_theme,
        grid: level.grid,
        walls: level.walls.clone(),
        vehicles,
        garages,
        pull_pins,
        lift_platforms,
        clamps,
        vip_bay: None,
        bays,
        max_extra_bays: level.max_extra_bays,
        extra_bays_unlocked: 0,
        loop_capacity,
        active_loop,
        feeder_queue,
        feeder_gates,
        gated_passengers,
        total_passengers,
        boarded_passengers: 0,
        boosters_remaining: level.boosters,
        boosters_used_count: 0,
        move_count: 0,
        status: GameStatus::Playing,
        loss_reason: None,
    };

    let mut init_events = Vec::new();
    let mut init_vac_cells = Vec::new();
    let mut init_vac_obbs = Vec::new();
    spawn_ready_garages(&mut state, &mut init_vac_cells, &mut init_vac_obbs, &mut init_events);
    reveal_mystery_vehicles(&mut state, &init_vac_cells, &init_vac_obbs, &mut init_events);
    evaluate_terminal_status(&mut state, &mut init_events);

    state
}

/// Pure transition function: takes an immutable GameState + GameAction and returns
/// the next GameState plus an ordered SimulationEvent log for decoupled UI animations.
pub fn apply_action(current: &GameState, action: &GameAction) -> MoveResult {
    match action {
        GameAction::DispatchVehicle { vehicle_id } => handle_dispatch(current, vehicle_id),
        GameAction::UseExtraBay => handle_extra_bay(current),
        GameAction::UseSortQueue => handle_sort_queue(current),
        GameAction::UseAirLift { vehicle_id } => handle_air_lift(current, vehicle_id),
        GameAction::UseVipLift { vehicle_id } => handle_vip_lift(current, vehicle_id),
        GameAction::UseShuffle { seed } => handle_shuffle(current, *seed),
        GameAction::PullPin { pin_id } => handle_pull_pin(current, pin_id),
    }
}

pub(crate) fn is_vehicle_clamped(state: &GameState, vehicle_id: &str) -> bool {
    state.clamps.iter().any(|c| {
        c.remaining_departures > 0 && c.target_vehicle_ids.iter().any(|id| id == vehicle_id)
    })
}

/// Returns true if `pin`'s own forward swept OBB (along `pose.angle_deg`) clears all obstacles.
pub fn is_pin_pullable(state: &GameState, pin: &PullPinState) -> bool {
    let mover = Obb2D::from_pin(pin);
    for v in &state.vehicles {
        if swept_obb_hit_distance(&mover, &Obb2D::from_vehicle(v)).is_some() {
            return false;
        }
    }
    for &w in &state.walls {
        if swept_obb_hit_distance(&mover, &Obb2D::from_grid_cell(w)).is_some() {
            return false;
        }
    }
    for g in &state.garages {
        if swept_obb_hit_distance(&mover, &Obb2D::from_garage(g)).is_some() {
            return false;
        }
    }
    for other in &state.pull_pins {
        if other.id == pin.id {
            continue;
        }
        if swept_obb_hit_distance(&mover, &Obb2D::from_pin(other)).is_some() {
            return false;
        }
    }
    true
}

/// Returns IDs of every pull-pin whose forward exit ray is currently completely clear.
pub fn get_pullable_pin_ids(state: &GameState) -> Vec<String> {
    if state.status != GameStatus::Playing {
        return Vec::new();
    }
    state
        .pull_pins
        .iter()
        .filter(|p| is_pin_pullable(state, p))
        .map(|p| p.id.clone())
        .collect()
}

/// Returns IDs of every lot vehicle that can currently be legally dispatched.
pub fn get_unblocked_vehicle_ids(state: &GameState) -> Vec<String> {
    if state.status != GameStatus::Playing {
        return Vec::new();
    }
    let empty_bays = count_empty_bays(&state.bays);
    let mut ready = Vec::new();

    for vehicle in &state.vehicles {
        let group = collect_dispatch_group(state, &vehicle.id);
        let is_utility = group.len() == 1 && group[0].kind.is_utility();
        if group.is_empty()
            || (!is_utility && group.len() > empty_bays)
            || group
                .iter()
                .any(|m| m.frozen_departures > 0 || is_vehicle_clamped(state, &m.id))
        {
            continue;
        }
        if resolve_group_exit_order(state, &group).is_ok() {
            ready.push(vehicle.id.clone());
        }
    }

    ready
}

/// Compute the top-left anchor for a vehicle spawning out of `garage`, if fully inside `grid`.
pub fn garage_spawn_anchor(
    garage_x: u8,
    garage_y: u8,
    exit_dir: Direction,
    length: u8,
    grid: GridSize,
) -> Option<GridPoint> {
    let gx = garage_x as i16;
    let gy = garage_y as i16;
    let len = length as i16;

    let (ax, ay) = match exit_dir {
        Direction::N => (gx, gy - len),
        Direction::S => (gx, gy + 1),
        Direction::W => (gx - len, gy),
        Direction::E => (gx + 1, gy),
    };

    if ax < 0 || ay < 0 {
        return None;
    }

    let max_x = if exit_dir.is_vertical() {
        ax
    } else {
        ax + len - 1
    };
    let max_y = if exit_dir.is_vertical() {
        ay + len - 1
    } else {
        ay
    };

    if max_x >= grid.width as i16 || max_y >= grid.height as i16 {
        return None;
    }

    Some(GridPoint {
        x: ax as u8,
        y: ay as u8,
    })
}

fn handle_dispatch(current: &GameState, vehicle_id: &str) -> MoveResult {
    if current.status != GameStatus::Playing {
        return unchanged(current);
    }

    let group = collect_dispatch_group(current, vehicle_id);
    if group.is_empty() {
        return unchanged(current);
    }

    if let Some(frozen_member) = group.iter().find(|m| m.frozen_departures > 0) {
        return MoveResult {
            state: current.clone(),
            events: vec![SimulationEvent::VehicleBlocked {
                vehicle_id: frozen_member.id.clone(),
                blocked_by_cell: None,
                blocked_by_vehicle_id: None,
                clear_distance_milli: Some(0),
                reason: BlockReason::Frozen,
            }],
            changed: false,
        };
    }

    if let Some(clamped_member) = group.iter().find(|m| is_vehicle_clamped(current, &m.id)) {
        return MoveResult {
            state: current.clone(),
            events: vec![SimulationEvent::VehicleBlocked {
                vehicle_id: clamped_member.id.clone(),
                blocked_by_cell: None,
                blocked_by_vehicle_id: None,
                clear_distance_milli: Some(0),
                reason: BlockReason::Clamped,
            }],
            changed: false,
        };
    }

    let is_utility = group.len() == 1 && group[0].kind.is_utility();
    let empty_bays = count_empty_bays(&current.bays);
    if !is_utility && empty_bays < group.len() {
        return MoveResult {
            state: current.clone(),
            events: vec![SimulationEvent::VehicleBlocked {
                vehicle_id: vehicle_id.to_string(),
                blocked_by_cell: None,
                blocked_by_vehicle_id: None,
                clear_distance_milli: Some(0),
                reason: BlockReason::InsufficientBays,
            }],
            changed: false,
        };
    }

    let exit_order = match resolve_group_exit_order(current, &group) {
        Ok(order) => order,
        Err((blocked_id, hit)) => {
            return MoveResult {
                state: current.clone(),
                events: vec![SimulationEvent::VehicleBlocked {
                    vehicle_id: blocked_id,
                    blocked_by_cell: hit.as_ref().and_then(|h| h.cell),
                    blocked_by_vehicle_id: hit.as_ref().and_then(|h| h.vehicle_id.clone()),
                    clear_distance_milli: hit.as_ref().map(|h| h.clear_distance_milli),
                    reason: BlockReason::Obstacle,
                }],
                changed: false,
            };
        }
    };

    let mut next = current.clone();
    let mut events = Vec::new();
    let mut vacated_cells = Vec::new();
    let mut vacated_obbs = Vec::new();

    if is_utility {
        let vid = &exit_order[0];
        let idx = next
            .vehicles
            .iter()
            .position(|v| &v.id == vid)
            .expect("validated vehicle must exist");
        let mut vehicle = next.vehicles.remove(idx);
        if vehicle.fogged {
            vehicle.fogged = false;
            events.push(SimulationEvent::FogCleared {
                vehicle_id: vehicle.id.clone(),
            });
        }
        vacated_cells.extend(vehicle.cells());
        vacated_obbs.push(Obb2D::from_vehicle(&vehicle));

        next.move_count += 1;
        tick_ambulance_countdowns(&mut next, &mut events);

        let affected_count = match vehicle.kind {
            VehicleKind::Bulldozer => {
                if let Some(bay_index) = next
                    .bays
                    .iter()
                    .position(|b| matches!(b, BaySlot::Boulder { .. }))
                {
                    next.bays[bay_index] = BaySlot::Empty;
                    events.push(SimulationEvent::BoulderShattered { bay_index });
                    1
                } else {
                    0
                }
            }
            _ => 0,
        };

        events.push(SimulationEvent::UtilityDispatched {
            vehicle_id: vehicle.id,
            kind: vehicle.kind,
            affected_count,
        });

        settle_board(&mut next, &vacated_cells, &vacated_obbs, &mut events);

        return MoveResult {
            state: next,
            events,
            changed: true,
        };
    }

    for vid in &exit_order {
        let idx = next
            .vehicles
            .iter()
            .position(|v| &v.id == vid)
            .expect("validated vehicle must exist");
        let mut vehicle = next.vehicles.remove(idx);
        if vehicle.fogged {
            vehicle.fogged = false;
            events.push(SimulationEvent::FogCleared {
                vehicle_id: vehicle.id.clone(),
            });
        }
        vacated_cells.extend(vehicle.cells());
        vacated_obbs.push(Obb2D::from_vehicle(&vehicle));

        let bay_index = first_empty_bay(&next.bays).expect("checked bay count upfront");
        next.bays[bay_index] = BaySlot::Occupied {
            vehicle: ParkedVehicle {
                id: vehicle.id.clone(),
                kind: vehicle.kind,
                color: vehicle.color,
                capacity: vehicle.capacity,
                boarded: 0,
            },
        };
        events.push(SimulationEvent::VehicleDispatched {
            vehicle_id: vehicle.id,
            bay_index: Some(bay_index),
            to_vip: false,
            via_air_lift: false,
        });
    }

    next.move_count += 1;
    flip_spin_vehicles(&mut next, &mut events);
    tick_ambulance_countdowns(&mut next, &mut events);

    settle_board(&mut next, &vacated_cells, &vacated_obbs, &mut events);

    MoveResult {
        state: next,
        events,
        changed: true,
    }
}

fn handle_pull_pin(current: &GameState, pin_id: &str) -> MoveResult {
    if current.status != GameStatus::Playing {
        return unchanged(current);
    }
    let Some(pin_idx) = current.pull_pins.iter().position(|p| p.id == pin_id) else {
        return unchanged(current);
    };
    if !is_pin_pullable(current, &current.pull_pins[pin_idx]) {
        return MoveResult {
            state: current.clone(),
            events: vec![SimulationEvent::PinBlocked {
                pin_id: pin_id.to_string(),
            }],
            changed: false,
        };
    }

    let mut next = current.clone();
    next.pull_pins.remove(pin_idx);
    next.move_count += 1;
    let mut events = vec![SimulationEvent::PinPulled {
        pin_id: pin_id.to_string(),
    }];
    // Pulling a pin is a free spatial unlock: it consumes 0 bays, does NOT spin ↻ cars,
    // and does NOT burn emergency ambulance countdown turns!
    settle_board(&mut next, &[], &[], &mut events);

    MoveResult {
        state: next,
        events,
        changed: true,
    }
}

fn handle_air_lift(current: &GameState, vehicle_id: &str) -> MoveResult {
    if current.status != GameStatus::Playing || current.boosters_remaining.air_lift == 0 {
        return unchanged(current);
    }

    let Some(bay_index) = first_empty_bay(&current.bays) else {
        return MoveResult {
            state: current.clone(),
            events: vec![SimulationEvent::VehicleBlocked {
                vehicle_id: vehicle_id.to_string(),
                blocked_by_cell: None,
                blocked_by_vehicle_id: None,
                clear_distance_milli: Some(0),
                reason: BlockReason::InsufficientBays,
            }],
            changed: false,
        };
    };

    let Some(v_idx) = current.vehicles.iter().position(|v| v.id == vehicle_id) else {
        return unchanged(current);
    };
    if current.vehicles[v_idx].kind.is_utility() {
        return unchanged(current);
    }

    let mut next = current.clone();
    let mut events = Vec::new();

    let mut vehicle = next.vehicles.remove(v_idx);
    if vehicle.fogged {
        vehicle.fogged = false;
        events.push(SimulationEvent::FogCleared {
            vehicle_id: vehicle.id.clone(),
        });
    }
    detach_vehicle_from_clamps(&mut next, &vehicle.id, &mut events);
    let vacated_cells = vehicle.cells();
    let vacated_obbs = vec![Obb2D::from_vehicle(&vehicle)];

    // If lifting a member of a 2-vehicle chain leaves only 1 remaining member, clear its chain tag.
    if let Some(ref group_name) = vehicle.chain_group {
        let remaining_in_group: Vec<usize> = next
            .vehicles
            .iter()
            .enumerate()
            .filter(|(_, v)| v.chain_group.as_deref() == Some(group_name.as_str()))
            .map(|(i, _)| i)
            .collect();
        if remaining_in_group.len() == 1 {
            next.vehicles[remaining_in_group[0]].chain_group = None;
        }
    }

    next.bays[bay_index] = BaySlot::Occupied {
        vehicle: ParkedVehicle {
            id: vehicle.id.clone(),
            kind: vehicle.kind,
            color: vehicle.color,
            capacity: vehicle.capacity,
            boarded: 0,
        },
    };
    next.boosters_remaining.air_lift -= 1;
    next.boosters_used_count += 1;
    next.move_count += 1;

    events.push(SimulationEvent::VehicleDispatched {
        vehicle_id: vehicle.id,
        bay_index: Some(bay_index),
        to_vip: false,
        via_air_lift: true,
    });

    flip_spin_vehicles(&mut next, &mut events);
    settle_board(&mut next, &vacated_cells, &vacated_obbs, &mut events);

    MoveResult {
        state: next,
        events,
        changed: true,
    }
}

/// Lifts any lot vehicle (even blocked or chained) straight into the dedicated Golden VIP bay.
fn handle_vip_lift(current: &GameState, vehicle_id: &str) -> MoveResult {
    let can_rescue_loss =
        current.status == GameStatus::Lost && current.loss_reason == Some(LossReason::BaysFull);
    if (current.status != GameStatus::Playing && !can_rescue_loss) || current.vip_bay.is_some() {
        return MoveResult {
            state: current.clone(),
            events: vec![SimulationEvent::VehicleBlocked {
                vehicle_id: vehicle_id.to_string(),
                blocked_by_cell: None,
                blocked_by_vehicle_id: None,
                clear_distance_milli: Some(0),
                reason: BlockReason::InsufficientBays,
            }],
            changed: false,
        };
    }

    let Some(v_idx) = current.vehicles.iter().position(|v| v.id == vehicle_id) else {
        return unchanged(current);
    };
    if current.vehicles[v_idx].kind.is_utility() {
        return unchanged(current);
    }

    let mut next = current.clone();
    let mut events = Vec::new();

    let mut vehicle = next.vehicles.remove(v_idx);
    if vehicle.fogged {
        vehicle.fogged = false;
        events.push(SimulationEvent::FogCleared {
            vehicle_id: vehicle.id.clone(),
        });
    }
    detach_vehicle_from_clamps(&mut next, &vehicle.id, &mut events);
    let vacated_cells = vehicle.cells();
    let vacated_obbs = vec![Obb2D::from_vehicle(&vehicle)];

    if let Some(ref group_name) = vehicle.chain_group {
        let remaining_in_group: Vec<usize> = next
            .vehicles
            .iter()
            .enumerate()
            .filter(|(_, v)| v.chain_group.as_deref() == Some(group_name.as_str()))
            .map(|(i, _)| i)
            .collect();
        if remaining_in_group.len() == 1 {
            next.vehicles[remaining_in_group[0]].chain_group = None;
        }
    }

    next.vip_bay = Some(ParkedVehicle {
        id: vehicle.id.clone(),
        kind: vehicle.kind,
        color: vehicle.color,
        capacity: vehicle.capacity,
        boarded: 0,
    });
    next.boosters_used_count += 1;
    next.move_count += 1;
    next.status = GameStatus::Playing;
    next.loss_reason = None;

    events.push(SimulationEvent::VehicleDispatched {
        vehicle_id: vehicle.id,
        bay_index: None,
        to_vip: true,
        via_air_lift: true,
    });

    flip_spin_vehicles(&mut next, &mut events);
    settle_board(&mut next, &vacated_cells, &vacated_obbs, &mut events);

    MoveResult {
        state: next,
        events,
        changed: true,
    }
}

/// Color-capacity-preserving shuffle of remaining un-dispatched lot vehicles.
/// Permutes colors within each `VehicleKind` bucket so total seats per color stays invariant.
fn handle_shuffle(current: &GameState, seed: u64) -> MoveResult {
    if current.status != GameStatus::Playing || current.vehicles.len() < 2 {
        return unchanged(current);
    }

    let mut next = current.clone();
    let mut prng = if seed == 0 { 0x9E37_79B9_7F4A_7C15 } else { seed };
    let mut swapped_count = 0usize;

    for kind in [
        crate::types::VehicleKind::Car,
        crate::types::VehicleKind::Van,
        crate::types::VehicleKind::Bus,
        crate::types::VehicleKind::Coach,
    ] {
        let indices: Vec<usize> = next
            .vehicles
            .iter()
            .enumerate()
            .filter(|(_, v)| {
                v.kind == kind && !matches!(v.color, ColorId::Vip | ColorId::Medic)
            })
            .map(|(i, _)| i)
            .collect();

        if indices.len() < 2 {
            continue;
        }

        let original_colors: Vec<ColorId> =
            indices.iter().map(|&i| next.vehicles[i].color).collect();
        let all_same = original_colors.iter().all(|&c| c == original_colors[0]);
        if all_same {
            continue;
        }

        let mut shuffled = original_colors.clone();
        // Fisher-Yates shuffle using deterministic xorshift64
        for i in (1..shuffled.len()).rev() {
            prng ^= prng << 13;
            prng ^= prng >> 7;
            prng ^= prng << 17;
            let j = (prng as usize) % (i + 1);
            shuffled.swap(i, j);
        }

        // Guarantee at least one visible change when distinct colors exist
        if shuffled == original_colors {
            shuffled.rotate_left(1);
        }

        for (&veh_idx, new_color) in indices.iter().zip(shuffled.into_iter()) {
            if next.vehicles[veh_idx].color != new_color {
                next.vehicles[veh_idx].color = new_color;
                swapped_count += 1;
            }
        }
    }

    if swapped_count == 0 {
        return unchanged(current);
    }

    next.boosters_used_count += 1;
    let events = vec![SimulationEvent::LotShuffled { swapped_count }];

    MoveResult {
        state: next,
        events,
        changed: true,
    }
}

fn handle_extra_bay(current: &GameState) -> MoveResult {
    let can_rescue_loss =
        current.status == GameStatus::Lost && current.loss_reason == Some(LossReason::BaysFull);
    if (current.status != GameStatus::Playing && !can_rescue_loss)
        || current.boosters_remaining.extra_bay == 0
        || current.extra_bays_unlocked >= current.max_extra_bays
    {
        return unchanged(current);
    }

    let mut next = current.clone();
    let mut events = Vec::new();

    next.bays.push(BaySlot::Empty);
    next.extra_bays_unlocked += 1;
    next.boosters_remaining.extra_bay -= 1;
    next.boosters_used_count += 1;
    next.status = GameStatus::Playing;
    next.loss_reason = None;

    events.push(SimulationEvent::ExtraBayUnlocked {
        new_bay_count: next.bays.len(),
    });

    evaluate_terminal_status(&mut next, &mut events);

    MoveResult {
        state: next,
        events,
        changed: true,
    }
}

fn handle_sort_queue(current: &GameState) -> MoveResult {
    let can_rescue_loss =
        current.status == GameStatus::Lost && current.loss_reason == Some(LossReason::BaysFull);
    if (current.status != GameStatus::Playing && !can_rescue_loss)
        || current.boosters_remaining.sort_queue == 0
        || current.feeder_queue.is_empty()
    {
        return unchanged(current);
    }

    // Collect parked vehicles (including Gold VIP bay) ordered by player-favorable priority
    let mut parked: Vec<(usize, ColorId, u16, u16)> = Vec::new();
    if let Some(ref vip) = current.vip_bay {
        if vip.remaining_seats() > 0 {
            parked.push((0, vip.color, vip.boarded, vip.remaining_seats()));
        }
    }
    for (idx, slot) in current.bays.iter().enumerate() {
        if let BaySlot::Occupied { vehicle } = slot {
            if vehicle.remaining_seats() > 0 {
                parked.push((idx + 1, vehicle.color, vehicle.boarded, vehicle.remaining_seats()));
            }
        }
    }

    if parked.is_empty() {
        return unchanged(current);
    }

    parked.sort_by(|a, b| b.2.cmp(&a.2).then(a.3.cmp(&b.3)).then(a.0.cmp(&b.0)));

    let mut next = current.clone();
    let mut events = Vec::new();

    // Pull needed passengers for parked vehicles directly from feeder_queue onto active_loop!
    let mut pulled = Vec::new();
    let mut remaining_feeder = next.feeder_queue.clone();

    for &(_, color, _, needed) in &parked {
        let mut taken = 0u16;
        let mut kept = Vec::with_capacity(remaining_feeder.len());
        for p in remaining_feeder {
            if p == color && taken < needed {
                pulled.push(p);
                taken += 1;
            } else {
                kept.push(p);
            }
        }
        remaining_feeder = kept;
    }

    let moved_count = pulled.len();
    if moved_count == 0 {
        return unchanged(current);
    }

    // Add pulled passengers onto active_loop; if temporarily over loop_capacity, push excess
    // back to the front of feeder_queue (and boarding cascade immediately clears the pulled ones).
    next.active_loop.extend(pulled);
    next.feeder_queue = remaining_feeder;
    if next.boosters_remaining.sort_queue > 0 && next.boosters_remaining.sort_queue < 99 {
        next.boosters_remaining.sort_queue -= 1;
    }
    next.boosters_used_count += 1;
    next.status = GameStatus::Playing;
    next.loss_reason = None;

    events.push(SimulationEvent::QueueSorted { moved_count });

    resolve_boarding_cascade(&mut next, &mut events);

    // Ensure active_loop never exceeds loop_capacity after cascade settles
    if next.active_loop.len() > next.loop_capacity {
        let overflow = next.active_loop.split_off(next.loop_capacity);
        let mut new_feeder = overflow;
        new_feeder.extend(next.feeder_queue);
        next.feeder_queue = new_feeder;
    }

    evaluate_terminal_status(&mut next, &mut events);

    MoveResult {
        state: next,
        events,
        changed: true,
    }
}

/// Removes a lifted vehicle from any active clamp's target list; if a clamp loses all
/// remaining targets, release and remove the clamp cleanly.
fn detach_vehicle_from_clamps(
    state: &mut GameState,
    vehicle_id: &str,
    events: &mut Vec<SimulationEvent>,
) {
    if state.clamps.is_empty() {
        return;
    }
    let mut kept = Vec::with_capacity(state.clamps.len());
    for mut clamp in std::mem::take(&mut state.clamps) {
        clamp.target_vehicle_ids.retain(|id| id != vehicle_id);
        if clamp.target_vehicle_ids.is_empty() {
            events.push(SimulationEvent::ClampReleased { clamp_id: clamp.id });
        } else {
            kept.push(clamp);
        }
    }
    state.clamps = kept;
}

/// Rotates every remaining `bidirectional` (↻) lot vehicle by 180° in place whenever
/// a vehicle is parked into a bay.
fn flip_spin_vehicles(state: &mut GameState, events: &mut Vec<SimulationEvent>) {
    let mut rotated_ids = Vec::new();
    for v in &mut state.vehicles {
        if v.bidirectional {
            v.direction = v.direction.opposite();
            if let Some(ref mut p) = v.pose {
                p.angle_deg = ((p.angle_deg + 180) % 360 + 360) % 360;
            }
            rotated_ids.push(v.id.clone());
        }
    }
    if !rotated_ids.is_empty() {
        events.push(SimulationEvent::VehiclesRotated {
            vehicle_ids: rotated_ids,
        });
    }
}

/// Updates rope-tether clamps whose `anchor_vehicle_ids` are non-empty:
/// each anchor vehicle that has left the lot snaps its tether; once all anchors are cleared,
/// the rope harness releases cleanly (`ClampReleased`).
fn update_rope_tether_clamps(state: &mut GameState, events: &mut Vec<SimulationEvent>) {
    if state.clamps.is_empty() {
        return;
    }
    let mut kept = Vec::with_capacity(state.clamps.len());
    for mut clamp in std::mem::take(&mut state.clamps) {
        if clamp.anchor_vehicle_ids.is_empty() {
            kept.push(clamp);
            continue;
        }
        let prev_len = clamp.anchor_vehicle_ids.len();
        clamp
            .anchor_vehicle_ids
            .retain(|aid| state.vehicles.iter().any(|v| &v.id == aid));
        let next_len = clamp.anchor_vehicle_ids.len();
        if next_len == 0 {
            events.push(SimulationEvent::ClampReleased { clamp_id: clamp.id });
        } else {
            clamp.remaining_departures = next_len as u16;
            if next_len < prev_len {
                events.push(SimulationEvent::ClampCracked {
                    clamp_id: clamp.id.clone(),
                    remaining_departures: clamp.remaining_departures,
                });
            }
            kept.push(clamp);
        }
    }
    state.clamps = kept;
}

fn settle_board(
    state: &mut GameState,
    vacated_cells: &[GridPoint],
    vacated_obbs: &[Obb2D],
    events: &mut Vec<SimulationEvent>,
) {
    let mut all_vac_cells = vacated_cells.to_vec();
    let mut all_vac_obbs = vacated_obbs.to_vec();
    update_rope_tether_clamps(state, events);
    trigger_ready_lifts(state, events);
    spawn_ready_garages(state, &mut all_vac_cells, &mut all_vac_obbs, events);
    clear_nearby_fog(state, &all_vac_obbs, events);
    reveal_mystery_vehicles(state, &all_vac_cells, &all_vac_obbs, events);
    resolve_boarding_cascade(state, events);
    // Re-check mystery reveals after departures may have thawed ice or released clamps!
    reveal_mystery_vehicles(state, &all_vac_cells, &all_vac_obbs, events);
    evaluate_terminal_status(state, events);
}

fn clear_nearby_fog(
    state: &mut GameState,
    vacated_obbs: &[Obb2D],
    events: &mut Vec<SimulationEvent>,
) {
    if vacated_obbs.is_empty() {
        return;
    }
    const MAX_DIST_SQ: f64 = 2.4 * 2.4;
    for v in &mut state.vehicles {
        if !v.fogged {
            continue;
        }
        let v_obb = Obb2D::from_vehicle(v);
        let near = vacated_obbs.iter().any(|vo| {
            let dx = v_obb.cx - vo.cx;
            let dy = v_obb.cy - vo.cy;
            dx * dx + dy * dy <= MAX_DIST_SQ
        });
        if near {
            v.fogged = false;
            events.push(SimulationEvent::FogCleared {
                vehicle_id: v.id.clone(),
            });
        }
    }
}

fn trigger_ready_lifts(state: &mut GameState, events: &mut Vec<SimulationEvent>) {
    if state.lift_platforms.is_empty() {
        return;
    }
    let mut kept = Vec::with_capacity(state.lift_platforms.len());
    let mut newly_spawned: Vec<VehicleState> = Vec::new();
    let platforms = std::mem::take(&mut state.lift_platforms);

    for lift in platforms {
        let ready = !lift.hidden_vehicles.is_empty()
            && !lift
                .top_vehicle_ids
                .iter()
                .any(|tid| state.vehicles.iter().any(|v| &v.id == tid));
        if ready {
            let vehicles: Vec<VehicleState> = lift
                .hidden_vehicles
                .iter()
                .map(vehicle_state_from_def)
                .collect();
            events.push(SimulationEvent::LiftTriggered {
                lift_id: lift.id,
                vehicles: vehicles.clone(),
            });
            newly_spawned.extend(vehicles);
        } else {
            kept.push(lift);
        }
    }

    state.lift_platforms = kept;
    state.vehicles.extend(newly_spawned);
}

fn tick_ambulance_countdowns(state: &mut GameState, events: &mut Vec<SimulationEvent>) {
    for v in &mut state.vehicles {
        if let Some(ref mut rem) = v.ambulance_countdown {
            *rem = rem.saturating_sub(1);
            events.push(SimulationEvent::AmbulanceTicked {
                vehicle_id: v.id.clone(),
                remaining_turns: *rem,
            });
        }
    }
}

fn unlock_ready_feeder_gates(state: &mut GameState, events: &mut Vec<SimulationEvent>) {
    let rem_before = state.feeder_gates.iter().filter(|g| !g.unlocked).count();
    let mut newly_opened_count = 0usize;
    for gate in &mut state.feeder_gates {
        if !gate.unlocked && state.boarded_passengers >= gate.unlock_after_boarded {
            gate.unlocked = true;
            newly_opened_count += 1;
            events.push(SimulationEvent::FeederGateOpened { arm: gate.arm });
        }
    }

    if newly_opened_count > 0 && !state.gated_passengers.is_empty() {
        if state.feeder_gates.iter().all(|g| g.unlocked) {
            let released = std::mem::take(&mut state.gated_passengers);
            state.feeder_queue.extend(released);
        } else if rem_before > 0 {
            let target = (state.gated_passengers.len() * newly_opened_count) / rem_before;
            let release_count = ((target / 4).max(1) * 4).min(state.gated_passengers.len());
            let released = state.gated_passengers.drain(..release_count);
            state.feeder_queue.extend(released);
        }
    }

    // Immediately top up active_loop if newly released passengers can enter empty loop slots!
    while !state.feeder_queue.is_empty() && state.active_loop.len() < state.loop_capacity {
        let entered = state.feeder_queue.remove(0);
        state.active_loop.push(entered);
        events.push(SimulationEvent::PassengerEnteredLoop { color: entered });
    }
}

fn spawn_ready_garages(
    state: &mut GameState,
    vacated_cells: &mut Vec<GridPoint>,
    vacated_obbs: &mut Vec<Obb2D>,
    events: &mut Vec<SimulationEvent>,
) {
    loop {
        let mut progressed = false;

        // First, retire any emptied garage whose final spawned vehicle has now left the lot (parked in a bay)
        let mut g_remove = 0usize;
        while g_remove < state.garages.len() {
            let ready_to_clear = state.garages[g_remove].queue.is_empty()
                && match state.garages[g_remove].pending_clear_vehicle_id.as_deref() {
                    None => true,
                    Some(vid) => !state.vehicles.iter().any(|v| v.id == vid),
                };
            if ready_to_clear {
                let removed = state.garages.remove(g_remove);
                vacated_cells.push(GridPoint {
                    x: removed.x,
                    y: removed.y,
                });
                vacated_obbs.push(Obb2D::from_garage(&removed));
                events.push(SimulationEvent::GarageCleared {
                    garage_id: removed.id,
                });
                progressed = true;
            } else {
                g_remove += 1;
            }
        }

        let mut spawned_any = false;
        let freeform = is_freeform_board(state) || state.garages.iter().any(|g| g.pose.is_some());
        let occupied = if freeform {
            HashMap::new()
        } else {
            build_occupied_map(state)
        };

        for g_idx in 0..state.garages.len() {
            if state.garages[g_idx].queue.is_empty() {
                continue;
            }
            let spec = &state.garages[g_idx].queue[0];
            let len = spec.kind.length();

            let candidate = if let Some(g_pose) = state.garages[g_idx].pose {
                let spawn_pose = freeform_garage_spawn_pose(g_pose, spec.kind);
                let cx = (spawn_pose.x_milli as f64 / 1000.0 - 0.5)
                    .round()
                    .clamp(0.0, (state.grid.width.saturating_sub(1)) as f64) as u8;
                let cy = (spawn_pose.y_milli as f64 / 1000.0 - 0.5)
                    .round()
                    .clamp(0.0, (state.grid.height.saturating_sub(1)) as f64) as u8;
                VehicleState {
                    id: spec.id.clone(),
                    kind: spec.kind,
                    color: spec.color,
                    length: len,
                    capacity: spec.kind.capacity(),
                    x: cx,
                    y: cy,
                    direction: state.garages[g_idx].exit_direction,
                    pose: Some(spawn_pose),
                    mystery: spec.mystery,
                    revealed: !spec.mystery,
                    chain_group: None,
                    ambulance_countdown: None,
                    frozen_departures: 0,
                    bidirectional: false,
                    fogged: false,
                }
            } else {
                let Some(anchor) = garage_spawn_anchor(
                    state.garages[g_idx].x,
                    state.garages[g_idx].y,
                    state.garages[g_idx].exit_direction,
                    len,
                    state.grid,
                ) else {
                    continue;
                };
                VehicleState {
                    id: spec.id.clone(),
                    kind: spec.kind,
                    color: spec.color,
                    length: len,
                    capacity: spec.kind.capacity(),
                    x: anchor.x,
                    y: anchor.y,
                    direction: state.garages[g_idx].exit_direction,
                    pose: None,
                    mystery: spec.mystery,
                    revealed: !spec.mystery,
                    chain_group: None,
                    ambulance_countdown: None,
                    frozen_departures: 0,
                    bidirectional: false,
                    fogged: false,
                }
            };

            let clear = if candidate.pose.is_some() {
                let cand_obb = Obb2D::from_vehicle(&candidate);
                let hits_veh = state
                    .vehicles
                    .iter()
                    .any(|v| obb_overlap(&cand_obb, &Obb2D::from_vehicle(v), 0.03));
                let hits_wall = state
                    .walls
                    .iter()
                    .any(|&w| obb_overlap(&cand_obb, &Obb2D::from_grid_cell(w), 0.03));
                let hits_gar = state
                    .garages
                    .iter()
                    .any(|g| obb_overlap(&cand_obb, &Obb2D::from_garage(g), 0.03));
                let hits_pin = state
                    .pull_pins
                    .iter()
                    .any(|p| obb_overlap(&cand_obb, &Obb2D::from_pin(p), 0.03));
                !hits_veh && !hits_wall && !hits_gar && !hits_pin
            } else {
                let cells_free = candidate
                    .cells()
                    .iter()
                    .all(|cell| !occupied.contains_key(cell));
                let pins_free = if state.pull_pins.is_empty() {
                    true
                } else {
                    let cand_obb = Obb2D::from_vehicle(&candidate);
                    !state
                        .pull_pins
                        .iter()
                        .any(|p| obb_overlap(&cand_obb, &Obb2D::from_pin(p), 0.03))
                };
                cells_free && pins_free
            };

            if clear {
                let garage_id = state.garages[g_idx].id.clone();
                let spawned_id = candidate.id.clone();
                state.garages[g_idx].queue.remove(0);
                events.push(SimulationEvent::GarageSpawned {
                    garage_id: garage_id.clone(),
                    vehicle: candidate.clone(),
                });
                state.vehicles.push(candidate);
                // When the final car emerges, keep the garage standing until that last car is
                // dispatched and parked into a bay!
                if state.garages[g_idx].queue.is_empty() {
                    state.garages[g_idx].pending_clear_vehicle_id = Some(spawned_id);
                }
                spawned_any = true;
                break; // Rebuild occupancy map before next spawn check
            }
        }

        if !spawned_any && !progressed {
            break;
        }
    }
}

fn reveal_mystery_vehicles(
    state: &mut GameState,
    _vacated_cells: &[GridPoint],
    _vacated_obbs: &[Obb2D],
    events: &mut Vec<SimulationEvent>,
) {
    let freeform = is_freeform_board(state);
    let occupied = if freeform {
        HashMap::new()
    } else {
        build_occupied_map(state)
    };

    for idx in 0..state.vehicles.len() {
        if !state.vehicles[idx].mystery || state.vehicles[idx].revealed {
            continue;
        }

        let vehicle = &state.vehicles[idx];
        // A mystery (?) vehicle ONLY reveals when it is completely unblocked and ready to drive into a bay!
        let unblocked = vehicle.frozen_departures == 0
            && !is_vehicle_clamped(state, &vehicle.id)
            && first_blocker_for_vehicle(state, vehicle, &occupied, &HashSet::new()).is_none();

        if unblocked {
            state.vehicles[idx].revealed = true;
            events.push(SimulationEvent::MysteryRevealed {
                vehicle_id: state.vehicles[idx].id.clone(),
                color: state.vehicles[idx].color,
            });
        }
    }
}

/// Deterministic circulating-loop boarding cascade:
/// Because passengers continuously walk around `active_loop` past the boarding gate,
/// ANY parked vehicle (VIP or standard bay) whose color is currently present ANYWHERE on
/// `active_loop` boards matching passengers! Each boarded passenger frees a slot on the loop
/// that immediately refills from `feeder_queue[0]`.
///
/// Player-favorable tie-breaker when multiple parked vehicles match colors on the active loop:
/// 1. Highest boarded count (closest to departing)
/// 2. Smallest remaining seats
/// 3. VIP bay first, then lowest standard bay index
fn resolve_boarding_cascade(state: &mut GameState, events: &mut Vec<SimulationEvent>) {
    #[derive(Clone, Copy)]
    enum BayRef {
        Vip,
        Standard(usize),
    }

    loop {
        if state.active_loop.is_empty() {
            break;
        }

        let mut candidates: Vec<(BayRef, ColorId, usize, u16, u16, usize)> = Vec::new();

        if let Some(ref vip) = state.vip_bay {
            if vip.boarded < vip.capacity {
                if let Some(loop_idx) = state.active_loop.iter().position(|&c| c == vip.color) {
                    candidates.push((
                        BayRef::Vip,
                        vip.color,
                        loop_idx,
                        vip.boarded,
                        vip.remaining_seats(),
                        0,
                    ));
                }
            }
        }

        for (bay_index, slot) in state.bays.iter().enumerate() {
            if let BaySlot::Occupied { vehicle } = slot {
                if vehicle.boarded < vehicle.capacity {
                    if let Some(loop_idx) =
                        state.active_loop.iter().position(|&c| c == vehicle.color)
                    {
                        candidates.push((
                            BayRef::Standard(bay_index),
                            vehicle.color,
                            loop_idx,
                            vehicle.boarded,
                            vehicle.remaining_seats(),
                            bay_index + 1,
                        ));
                    }
                }
            }
        }

        let target = candidates
            .into_iter()
            .min_by(|a, b| b.3.cmp(&a.3).then(a.4.cmp(&b.4)).then(a.5.cmp(&b.5)))
            .map(|(bay_ref, color, loop_idx, _, _, _)| (bay_ref, color, loop_idx));

        let Some((bay_ref, color, loop_idx)) = target else {
            break;
        };

        state.active_loop.remove(loop_idx);
        state.boarded_passengers += 1;

        // Check if any striped feeder boom gates just reached their unlock threshold!
        unlock_ready_feeder_gates(state, events);

        // Refill the freed slot on the circulating loop from the top incoming feeder queue
        if !state.feeder_queue.is_empty() && state.active_loop.len() < state.loop_capacity {
            let entered = state.feeder_queue.remove(0);
            state.active_loop.push(entered);
            events.push(SimulationEvent::PassengerEnteredLoop { color: entered });
        }

        match bay_ref {
            BayRef::Vip => {
                let departed_id = if let Some(ref mut vehicle) = state.vip_bay {
                    vehicle.boarded += 1;
                    events.push(SimulationEvent::PassengerBoarded {
                        color,
                        bay_index: None,
                        from_vip: true,
                        vehicle_id: vehicle.id.clone(),
                        boarded: vehicle.boarded,
                        capacity: vehicle.capacity,
                    });
                    if vehicle.boarded >= vehicle.capacity {
                        Some(vehicle.id.clone())
                    } else {
                        None
                    }
                } else {
                    None
                };

                if let Some(vehicle_id) = departed_id {
                    state.vip_bay = None;
                    events.push(SimulationEvent::VehicleDeparted {
                        bay_index: None,
                        from_vip: true,
                        vehicle_id,
                    });
                    tick_boulders_on_departure(state, events);
                }
            }
            BayRef::Standard(bay_index) => {
                let departed_id = if let BaySlot::Occupied { vehicle } = &mut state.bays[bay_index]
                {
                    vehicle.boarded += 1;
                    events.push(SimulationEvent::PassengerBoarded {
                        color,
                        bay_index: Some(bay_index),
                        from_vip: false,
                        vehicle_id: vehicle.id.clone(),
                        boarded: vehicle.boarded,
                        capacity: vehicle.capacity,
                    });

                    if vehicle.boarded >= vehicle.capacity {
                        Some(vehicle.id.clone())
                    } else {
                        None
                    }
                } else {
                    None
                };

                if let Some(vehicle_id) = departed_id {
                    state.bays[bay_index] = BaySlot::Empty;
                    events.push(SimulationEvent::VehicleDeparted {
                        bay_index: Some(bay_index),
                        from_vip: false,
                        vehicle_id,
                    });
                    tick_boulders_on_departure(state, events);
                }
            }
        }
    }
}

fn tick_boulders_on_departure(state: &mut GameState, events: &mut Vec<SimulationEvent>) {
    for bay_index in 0..state.bays.len() {
        let next_slot = match state.bays[bay_index] {
            BaySlot::Boulder {
                remaining_departures,
            } => {
                if remaining_departures <= 1 {
                    events.push(SimulationEvent::BoulderShattered { bay_index });
                    Some(BaySlot::Empty)
                } else {
                    let rem = remaining_departures - 1;
                    events.push(SimulationEvent::BoulderCracked {
                        bay_index,
                        remaining_departures: rem,
                    });
                    Some(BaySlot::Boulder {
                        remaining_departures: rem,
                    })
                }
            }
            _ => None,
        };
        if let Some(slot) = next_slot {
            state.bays[bay_index] = slot;
        }
    }

    // Crack/thaw any frozen ice vehicles in the lot on each vehicle departure!
    for v in &mut state.vehicles {
        if v.frozen_departures > 0 {
            v.frozen_departures -= 1;
            events.push(SimulationEvent::VehicleThawed {
                vehicle_id: v.id.clone(),
                remaining_departures: v.frozen_departures,
            });
        }
    }

    // Crack/release any legacy departure-counted clamp blockers (rope-tether clamps with
    // non-empty `anchor_vehicle_ids` release strictly when their tethered anchor cars leave!)
    if !state.clamps.is_empty() {
        let mut kept_clamps = Vec::with_capacity(state.clamps.len());
        for mut clamp in std::mem::take(&mut state.clamps) {
            if !clamp.anchor_vehicle_ids.is_empty() {
                kept_clamps.push(clamp);
            } else if clamp.remaining_departures <= 1 {
                events.push(SimulationEvent::ClampReleased { clamp_id: clamp.id });
            } else {
                clamp.remaining_departures -= 1;
                events.push(SimulationEvent::ClampCracked {
                    clamp_id: clamp.id.clone(),
                    remaining_departures: clamp.remaining_departures,
                });
                kept_clamps.push(clamp);
            }
        }
        state.clamps = kept_clamps;
    }
}

fn evaluate_terminal_status(state: &mut GameState, events: &mut Vec<SimulationEvent>) {
    let any_occupied_bay = state.vip_bay.is_some()
        || state
            .bays
            .iter()
            .any(|b| matches!(b, BaySlot::Occupied { .. }));
    let any_garage_queued = state.garages.iter().any(|g| !g.queue.is_empty());

    if state.vehicles.is_empty()
        && !any_garage_queued
        && state.lift_platforms.is_empty()
        && state.boarded_passengers == state.total_passengers
        && !any_occupied_bay
    {
        state.status = GameStatus::Won;
        state.loss_reason = None;
        events.push(SimulationEvent::LevelWon {
            move_count: state.move_count,
            pure_clear: state.boosters_used_count == 0,
        });
        return;
    }

    // Check emergency ambulance turn countdown expiry (remaining in lot with 0 turns left!)
    if state
        .vehicles
        .iter()
        .any(|v| v.ambulance_countdown == Some(0))
    {
        state.status = GameStatus::Lost;
        state.loss_reason = Some(LossReason::AmbulanceExpired);
        events.push(SimulationEvent::LevelLost {
            reason: LossReason::AmbulanceExpired,
        });
        return;
    }

    let empty_bays = count_empty_bays(&state.bays);
    let any_boulder_bay = state
        .bays
        .iter()
        .any(|b| matches!(b, BaySlot::Boulder { .. }));
    let any_pullable_pin = state.pull_pins.iter().any(|p| is_pin_pullable(state, p));

    if !state.vehicles.is_empty() {
        let mut any_geometrically_free = false;
        let mut any_legally_dispatchable = false;
        let mut can_open_boulder_bay = false;

        let mut checked_groups = HashSet::new();
        for vehicle in &state.vehicles {
            let group_key = vehicle
                .chain_group
                .clone()
                .unwrap_or_else(|| format!("__single:{}", vehicle.id));
            if !checked_groups.insert(group_key) {
                continue;
            }
            let group = collect_dispatch_group(state, &vehicle.id);
            if group
                .iter()
                .any(|m| m.frozen_departures > 0 || is_vehicle_clamped(state, &m.id))
            {
                continue;
            }
            let is_utility = group.len() == 1 && group[0].kind.is_utility();
            let is_useful_dozer =
                group.len() == 1 && group[0].kind == VehicleKind::Bulldozer && any_boulder_bay;
            if resolve_group_exit_order(state, &group).is_ok() {
                any_geometrically_free = true;
                if is_useful_dozer {
                    can_open_boulder_bay = true;
                    any_legally_dispatchable = true;
                    break;
                }
                if empty_bays > 0 && (is_utility || group.len() <= empty_bays) {
                    any_legally_dispatchable = true;
                    break;
                }
            }
        }

        // If all bays are full (and no parked car matched the loop), only an unblocked Bulldozer
        // with an active boulder bay can actually free a bay; pullable pins / other utilities
        // cannot free a bay, so BaysFull must trigger immediately!
        if empty_bays == 0 && !can_open_boulder_bay {
            state.status = GameStatus::Lost;
            state.loss_reason = Some(LossReason::BaysFull);
            events.push(SimulationEvent::LevelLost {
                reason: LossReason::BaysFull,
            });
            return;
        }

        if !any_legally_dispatchable && !any_pullable_pin {
            let reason = if empty_bays == 0 || any_geometrically_free {
                LossReason::BaysFull
            } else {
                LossReason::GridDeadlock
            };
            state.status = GameStatus::Lost;
            state.loss_reason = Some(reason);
            events.push(SimulationEvent::LevelLost { reason });
        }
    } else if empty_bays == 0 {
        state.status = GameStatus::Lost;
        state.loss_reason = Some(LossReason::BaysFull);
        events.push(SimulationEvent::LevelLost {
            reason: LossReason::BaysFull,
        });
    }
}

/// Returns all vehicles belonging to `vehicle_id`'s chain group (or just `[vehicle_id]` if unchained).
pub(crate) fn collect_dispatch_group<'a>(
    state: &'a GameState,
    vehicle_id: &str,
) -> Vec<&'a VehicleState> {
    let Some(target) = state.vehicles.iter().find(|v| v.id == vehicle_id) else {
        return Vec::new();
    };
    match &target.chain_group {
        Some(group_id) => {
            let mut members: Vec<&VehicleState> = state
                .vehicles
                .iter()
                .filter(|v| v.chain_group.as_deref() == Some(group_id.as_str()))
                .collect();
            members.sort_by(|a, b| a.id.cmp(&b.id));
            members
        }
        None => vec![target],
    }
}

pub(crate) fn is_freeform_board(state: &GameState) -> bool {
    state.vehicles.iter().any(|v| v.pose.is_some())
}

/// Resolves a valid non-colliding exit ordering for a single vehicle or a chained group.
/// Members of the same chain can exit in convoy order (iterative peeling) as long as
/// no external obstacle blocks them and they do not block each other cyclically.
pub(crate) fn resolve_group_exit_order(
    state: &GameState,
    group: &[&VehicleState],
) -> Result<Vec<String>, (String, Option<BlockerHit>)> {
    let occupied = if is_freeform_board(state) {
        HashMap::new()
    } else {
        build_occupied_map(state)
    };
    let mut remaining: Vec<&VehicleState> = group.to_vec();
    let mut ignored_vehicle_ids: HashSet<String> = HashSet::new();
    let mut exit_order = Vec::with_capacity(group.len());

    while !remaining.is_empty() {
        let mut peeled: Option<usize> = None;
        for (idx, v) in remaining.iter().enumerate() {
            if first_blocker_for_vehicle(state, v, &occupied, &ignored_vehicle_ids).is_none() {
                peeled = Some(idx);
                break;
            }
        }

        match peeled {
            Some(idx) => {
                let v = remaining.remove(idx);
                ignored_vehicle_ids.insert(v.id.clone());
                exit_order.push(v.id.clone());
            }
            None => {
                let blocked_v = remaining[0];
                let blocker =
                    first_blocker_for_vehicle(state, blocked_v, &occupied, &ignored_vehicle_ids);
                return Err((blocked_v.id.clone(), blocker));
            }
        }
    }

    Ok(exit_order)
}

pub(crate) fn first_blocker_for_vehicle(
    state: &GameState,
    vehicle: &VehicleState,
    occupied: &HashMap<GridPoint, CellOccupant>,
    ignored_vehicle_ids: &HashSet<String>,
) -> Option<BlockerHit> {
    first_blocker_single_direction(state, vehicle, occupied, ignored_vehicle_ids)
}

fn closest_pin_hit(mover: &Obb2D, pull_pins: &[PullPinState]) -> Option<f64> {
    let mut best: Option<f64> = None;
    for pin in pull_pins {
        if let Some(dist) = swept_obb_hit_distance(mover, &Obb2D::from_pin(pin)) {
            if best.is_none_or(|b| dist < b) {
                best = Some(dist);
            }
        }
    }
    best
}

fn first_blocker_single_direction(
    state: &GameState,
    vehicle: &VehicleState,
    occupied: &HashMap<GridPoint, CellOccupant>,
    ignored_vehicle_ids: &HashSet<String>,
) -> Option<BlockerHit> {
    if is_freeform_board(state) || vehicle.pose.is_some() {
        let mover = Obb2D::from_vehicle(vehicle);
        let mut best: Option<(f64, Option<GridPoint>, Option<String>)> = None;

        for other in &state.vehicles {
            if other.id == vehicle.id || ignored_vehicle_ids.contains(&other.id) {
                continue;
            }
            let obs = Obb2D::from_vehicle(other);
            if let Some(dist) = swept_obb_hit_distance(&mover, &obs) {
                if best.as_ref().is_none_or(|b| dist < b.0) {
                    best = Some((dist, None, Some(other.id.clone())));
                }
            }
        }

        for &w in &state.walls {
            let obs = Obb2D::from_grid_cell(w);
            if let Some(dist) = swept_obb_hit_distance(&mover, &obs) {
                if best.as_ref().is_none_or(|b| dist < b.0) {
                    best = Some((dist, Some(w), None));
                }
            }
        }

        for g in &state.garages {
            let obs = Obb2D::from_garage(g);
            if let Some(dist) = swept_obb_hit_distance(&mover, &obs) {
                if best.as_ref().is_none_or(|b| dist < b.0) {
                    best = Some((dist, Some(GridPoint { x: g.x, y: g.y }), None));
                }
            }
        }

        if let Some(dist) = closest_pin_hit(&mover, &state.pull_pins) {
            if best.as_ref().is_none_or(|b| dist < b.0) {
                best = Some((dist, None, None));
            }
        }

        return best.map(|(dist, cell, vehicle_id)| BlockerHit {
            cell,
            vehicle_id,
            clear_distance_milli: (dist * 1000.0).round() as i32,
        });
    }

    // Fast orthogonal grid raycast + exact OBB bumper-to-bumper clear distance
    let front = vehicle.front_cell();
    let (dx, dy) = vehicle.direction.delta();
    let mut cx = front.x as i16 + dx;
    let mut cy = front.y as i16 + dy;
    let mut grid_hit: Option<(f64, BlockerHit)> = None;

    while cx >= 0 && cy >= 0 && cx < state.grid.width as i16 && cy < state.grid.height as i16 {
        let pt = GridPoint {
            x: cx as u8,
            y: cy as u8,
        };
        if let Some(occ) = occupied.get(&pt) {
            match occ {
                CellOccupant::Vehicle(vid)
                    if vid == &vehicle.id || ignored_vehicle_ids.contains(vid) => {}
                CellOccupant::Vehicle(vid) => {
                    let mover = Obb2D::from_vehicle(vehicle);
                    let dist = state
                        .vehicles
                        .iter()
                        .find(|v| &v.id == vid)
                        .and_then(|o| swept_obb_hit_distance(&mover, &Obb2D::from_vehicle(o)))
                        .unwrap_or(0.0);
                    grid_hit = Some((
                        dist,
                        BlockerHit {
                            cell: Some(pt),
                            vehicle_id: Some(vid.clone()),
                            clear_distance_milli: (dist * 1000.0).round() as i32,
                        },
                    ));
                    break;
                }
                CellOccupant::Wall | CellOccupant::Garage => {
                    let mover = Obb2D::from_vehicle(vehicle);
                    let dist = swept_obb_hit_distance(&mover, &Obb2D::from_grid_cell(pt))
                        .unwrap_or(0.0);
                    grid_hit = Some((
                        dist,
                        BlockerHit {
                            cell: Some(pt),
                            vehicle_id: None,
                            clear_distance_milli: (dist * 1000.0).round() as i32,
                        },
                    ));
                    break;
                }
            }
        }
        cx += dx;
        cy += dy;
    }

    if !state.pull_pins.is_empty() {
        let mover = Obb2D::from_vehicle(vehicle);
        if let Some(pin_dist) = closest_pin_hit(&mover, &state.pull_pins) {
            if grid_hit.as_ref().is_none_or(|(gd, _)| pin_dist < *gd) {
                return Some(BlockerHit {
                    cell: None,
                    vehicle_id: None,
                    clear_distance_milli: (pin_dist * 1000.0).round() as i32,
                });
            }
        }
    }

    grid_hit.map(|(_, hit)| hit)
}

#[derive(Debug, Clone)]
pub(crate) enum CellOccupant {
    Wall,
    Garage,
    Vehicle(String),
}

pub(crate) fn build_occupied_map(state: &GameState) -> HashMap<GridPoint, CellOccupant> {
    let mut map = HashMap::new();
    for &w in &state.walls {
        map.insert(w, CellOccupant::Wall);
    }
    for g in &state.garages {
        map.insert(GridPoint { x: g.x, y: g.y }, CellOccupant::Garage);
    }
    for v in &state.vehicles {
        for cell in v.cells() {
            map.insert(cell, CellOccupant::Vehicle(v.id.clone()));
        }
    }
    map
}

pub(crate) fn count_empty_bays(bays: &[BaySlot]) -> usize {
    bays.iter()
        .filter(|b| matches!(b, BaySlot::Empty))
        .count()
}

fn first_empty_bay(bays: &[BaySlot]) -> Option<usize> {
    bays.iter().position(|b| matches!(b, BaySlot::Empty))
}

fn unchanged(state: &GameState) -> MoveResult {
    MoveResult {
        state: state.clone(),
        events: Vec::new(),
        changed: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{
        BiomeTheme, BoosterBudget, Difficulty, FeederArm, FeederGateDefinition, PassengerRun,
        TrackShape, VehicleDefinition, VehicleKind,
    };

    fn dual_gate_fixture(gate1_at: u16, gate2_at: u16) -> LevelDefinition {
        LevelDefinition {
            schema_version: 1,
            id: "dual-gate-test".to_string(),
            order: 55,
            title: "Dual Gate Test".to_string(),
            difficulty: Difficulty::Hard,
            grid: GridSize { width: 6, height: 6 },
            bay_count: 4,
            max_extra_bays: 3,
            track_shape: TrackShape::Oval,
            biome_theme: BiomeTheme::Sunset,
            region_theme: None,
            loop_capacity: 16,
            blocked_bays: vec![],
            feeder_gates: vec![
                FeederGateDefinition {
                    arm: FeederArm::Left,
                    unlock_after_boarded: gate1_at,
                },
                FeederGateDefinition {
                    arm: FeederArm::Right,
                    unlock_after_boarded: gate2_at,
                },
            ],
            gated_passenger_runs: vec![
                PassengerRun {
                    color: ColorId::Green,
                    count: 16,
                },
                PassengerRun {
                    color: ColorId::Yellow,
                    count: 8,
                },
            ],
            walls: vec![],
            vehicles: vec![
                VehicleDefinition {
                    id: "c1".into(),
                    kind: VehicleKind::Car,
                    color: ColorId::Red,
                    x: 0,
                    y: 0,
                    direction: Direction::N,
                    pose: None,
                    mystery: false,
                    chain_group: None,
                    ambulance_countdown: None,
                    frozen_departures: 0,
                    bidirectional: false,
                    fogged: false,
                },
                VehicleDefinition {
                    id: "c2".into(),
                    kind: VehicleKind::Car,
                    color: ColorId::Blue,
                    x: 1,
                    y: 0,
                    direction: Direction::N,
                    pose: None,
                    mystery: false,
                    chain_group: None,
                    ambulance_countdown: None,
                    frozen_departures: 0,
                    bidirectional: false,
                    fogged: false,
                },
                VehicleDefinition {
                    id: "v1".into(),
                    kind: VehicleKind::Van,
                    color: ColorId::Green,
                    x: 2,
                    y: 0,
                    direction: Direction::N,
                    pose: None,
                    mystery: false,
                    chain_group: None,
                    ambulance_countdown: None,
                    frozen_departures: 0,
                    bidirectional: false,
                    fogged: false,
                },
                VehicleDefinition {
                    id: "c3".into(),
                    kind: VehicleKind::Car,
                    color: ColorId::Yellow,
                    x: 3,
                    y: 0,
                    direction: Direction::N,
                    pose: None,
                    mystery: false,
                    chain_group: None,
                    ambulance_countdown: None,
                    frozen_departures: 0,
                    bidirectional: false,
                    fogged: false,
                },
            ],
            garages: vec![],
            pull_pins: vec![],
            lift_platforms: vec![],
            clamps: vec![],
            passenger_runs: vec![
                PassengerRun {
                    color: ColorId::Red,
                    count: 8,
                },
                PassengerRun {
                    color: ColorId::Blue,
                    count: 8,
                },
            ],
            boosters: BoosterBudget::default(),
            par_moves: None,
        }
    }

    #[test]
    fn dual_feeder_gates_release_multiple_of_four_on_first_gate_and_drain_on_second() {
        let level = dual_gate_fixture(8, 16);
        let s0 = init_level(&level);
        assert_eq!(s0.total_passengers, 40);
        assert_eq!(s0.gated_passengers.len(), 24);
        assert!(!s0.feeder_gates[0].unlocked);
        assert!(!s0.feeder_gates[1].unlocked);

        // Dispatch c1 -> boards 8 Red -> Gate 1 unlocks, Gate 2 remains locked.
        let s1 = apply_action(
            &s0,
            &GameAction::DispatchVehicle {
                vehicle_id: "c1".into(),
            },
        );
        assert!(s1.changed);
        assert!(s1.state.feeder_gates[0].unlocked);
        assert!(!s1.state.feeder_gates[1].unlocked);

        let released_at_gate1 = s0.gated_passengers.len() - s1.state.gated_passengers.len();
        assert_eq!(released_at_gate1, 12);
        assert_eq!(released_at_gate1 % 4, 0);
        assert_eq!(s1.state.gated_passengers.len(), 12);
        assert_eq!(
            s1.state.boarded_passengers as usize
                + s1.state.active_loop.len()
                + s1.state.feeder_queue.len()
                + s1.state.gated_passengers.len(),
            s1.state.total_passengers as usize
        );

        // Dispatch c2 -> boards 8 Blue -> Gate 2 unlocks and drains all remaining gated passengers.
        let s2 = apply_action(
            &s1.state,
            &GameAction::DispatchVehicle {
                vehicle_id: "c2".into(),
            },
        );
        assert!(s2.changed);
        assert!(s2.state.feeder_gates.iter().all(|g| g.unlocked));
        assert!(s2.state.gated_passengers.is_empty());
        assert_eq!(
            s2.state.boarded_passengers as usize
                + s2.state.active_loop.len()
                + s2.state.feeder_queue.len(),
            s2.state.total_passengers as usize
        );
    }

    #[test]
    fn dual_feeder_gates_simultaneous_unlock_drains_all_gated_passengers() {
        let level = dual_gate_fixture(4, 8);
        let s0 = init_level(&level);
        let s1 = apply_action(
            &s0,
            &GameAction::DispatchVehicle {
                vehicle_id: "c1".into(),
            },
        );
        assert!(s1.changed);
        assert!(s1.state.feeder_gates.iter().all(|g| g.unlocked));
        assert!(s1.state.gated_passengers.is_empty());
        assert_eq!(
            s1.state.boarded_passengers as usize
                + s1.state.active_loop.len()
                + s1.state.feeder_queue.len(),
            s1.state.total_passengers as usize
        );
    }
}
