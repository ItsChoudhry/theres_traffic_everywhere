use std::collections::{HashMap, HashSet};

use crate::engine::{garage_spawn_anchor, init_level, vehicle_state_from_def};
use crate::obb::{
    freeform_garage_spawn_pose, normalize_pose, obb_overlap, swept_obb_hit_distance, Obb2D,
};
use crate::types::{
    ColorId, GridPoint, LevelDefinition, PullPinState, ValidationReport, VehicleState,
};

/// Performs static structural, conservation, and geometric validation on a level definition.
pub fn validate_level(level: &LevelDefinition) -> ValidationReport {
    let mut errors = Vec::new();

    if level.schema_version != 1 {
        errors.push(format!(
            "Unsupported schemaVersion {} (expected 1)",
            level.schema_version
        ));
    }

    if level.grid.width < 2 || level.grid.height < 2 || level.grid.width > 16 || level.grid.height > 16 {
        errors.push(format!(
            "Invalid grid dimensions {}x{} (must be between 2x2 and 16x16)",
            level.grid.width, level.grid.height
        ));
    }

    if level.bay_count == 0 {
        errors.push("bayCount must be at least 1".to_string());
    }

    // Validate blocked bays (boulders)
    let mut blocked_indices = HashSet::new();
    for b in &level.blocked_bays {
        if b.bay_index >= level.bay_count {
            errors.push(format!(
                "blockedBay index {} is out of bounds for bayCount {}",
                b.bay_index, level.bay_count
            ));
        }
        if b.clears_after_departures == 0 {
            errors.push(format!(
                "blockedBay index {} must have clearsAfterDepartures > 0",
                b.bay_index
            ));
        }
        if !blocked_indices.insert(b.bay_index) {
            errors.push(format!("Duplicate blockedBay index {}", b.bay_index));
        }
    }
    if level.bay_count > 0 && blocked_indices.len() >= level.bay_count {
        errors.push("At least one boarding bay must start unblocked".to_string());
    }

    // Track occupied cells & unique IDs
    let mut occupied: HashMap<GridPoint, String> = HashMap::new();
    let mut static_obstacles: HashSet<GridPoint> = HashSet::new();
    let mut vehicle_ids: HashSet<String> = HashSet::new();
    let mut garage_ids: HashSet<String> = HashSet::new();
    let mut color_capacity: HashMap<ColorId, u32> = HashMap::new();
    let mut chain_counts: HashMap<String, usize> = HashMap::new();

    // Walls
    for &wall in &level.walls {
        if wall.x >= level.grid.width || wall.y >= level.grid.height {
            errors.push(format!("Wall at ({}, {}) is out of grid bounds", wall.x, wall.y));
            continue;
        }
        if let Some(prev) = occupied.insert(wall, format!("wall({},{})", wall.x, wall.y)) {
            errors.push(format!(
                "Wall at ({}, {}) overlaps {}",
                wall.x, wall.y, prev
            ));
        }
        static_obstacles.insert(wall);
    }

    let is_freeform = level.vehicles.iter().any(|v| v.pose.is_some())
        || level.garages.iter().any(|g| g.pose.is_some());

    // Garages
    for garage in &level.garages {
        if !garage_ids.insert(garage.id.clone()) {
            errors.push(format!("Duplicate garage id '{}'", garage.id));
        }
        if garage.pose.is_none() {
            let pt = GridPoint {
                x: garage.x,
                y: garage.y,
            };
            if pt.x >= level.grid.width || pt.y >= level.grid.height {
                errors.push(format!(
                    "Garage '{}' at ({}, {}) is out of grid bounds",
                    garage.id, pt.x, pt.y
                ));
                continue;
            }
            if let Some(prev) = occupied.insert(pt, format!("garage('{}')", garage.id)) {
                errors.push(format!(
                    "Garage '{}' at ({}, {}) overlaps {}",
                    garage.id, pt.x, pt.y, prev
                ));
            }
            static_obstacles.insert(pt);
        }
    }

    // Validate garage queued vehicles & spawn clearances
    for garage in &level.garages {
        for spec in &garage.queue {
            if !vehicle_ids.insert(spec.id.clone()) {
                errors.push(format!("Duplicate vehicle id '{}'", spec.id));
            }
            let cap = spec.kind.capacity() as u32;
            if cap > 0 {
                *color_capacity.entry(spec.color).or_insert(0) += cap;
            }

            let len = spec.kind.length();
            if let Some(g_pose) = garage.pose {
                let spawn_pose = freeform_garage_spawn_pose(normalize_pose(g_pose), spec.kind);
                let obb = Obb2D::from_pose(
                    spawn_pose.x_milli as f64 / 1000.0,
                    spawn_pose.y_milli as f64 / 1000.0,
                    spawn_pose.angle_deg,
                    spec.kind,
                );
                for (cx, cy) in obb.corners() {
                    if cx < -0.55 || cy < -0.55 || cx > level.grid.width as f64 + 0.55 || cy > level.grid.height as f64 + 0.55 {
                        errors.push(format!(
                            "Angled garage '{}' spawn for '{}' is out of {}x{} bounds",
                            garage.id, spec.id, level.grid.width, level.grid.height
                        ));
                        break;
                    }
                }
            } else {
                match garage_spawn_anchor(garage.x, garage.y, garage.exit_direction, len, level.grid) {
                    Some(anchor) => {
                        let temp = VehicleState {
                            id: spec.id.clone(),
                            kind: spec.kind,
                            color: spec.color,
                            length: len,
                            capacity: spec.kind.capacity(),
                            x: anchor.x,
                            y: anchor.y,
                            direction: garage.exit_direction,
                            pose: None,
                            mystery: spec.mystery,
                            revealed: true,
                            chain_group: None,
                            ambulance_countdown: None,
                            frozen_departures: 0,
                            bidirectional: false,
                            fogged: false,
                        };
                        for cell in temp.cells() {
                            if static_obstacles.contains(&cell) {
                                errors.push(format!(
                                    "Garage '{}' spawn cell ({}, {}) for vehicle '{}' hits static wall/garage",
                                    garage.id, cell.x, cell.y, spec.id
                                ));
                            }
                        }
                    }
                    None => {
                        errors.push(format!(
                            "Garage '{}' cannot fit queued vehicle '{}' (length {}) in direction {:?}",
                            garage.id, spec.id, len, garage.exit_direction
                        ));
                    }
                }
            }
        }
    }

    let mut placed_obbs: Vec<(String, Obb2D)> = Vec::new();
    if is_freeform {
        for &w in &level.walls {
            placed_obbs.push((format!("wall({},{})", w.x, w.y), Obb2D::from_grid_cell(w)));
        }
        for g in &level.garages {
            let gs = crate::types::GarageState {
                id: g.id.clone(),
                x: g.x,
                y: g.y,
                exit_direction: g.exit_direction,
                pose: g.pose.map(normalize_pose),
                wide_group: g.wide_group.clone(),
                queue: vec![],
                pending_clear_vehicle_id: None,
            };
            placed_obbs.push((format!("garage('{}')", g.id), Obb2D::from_garage(&gs)));
        }
    }

    // Lot vehicles
    for v in &level.vehicles {
        if !vehicle_ids.insert(v.id.clone()) {
            errors.push(format!("Duplicate vehicle id '{}'", v.id));
        }
        let cap = v.kind.capacity() as u32;
        if cap > 0 {
            *color_capacity.entry(v.color).or_insert(0) += cap;
        }

        if let Some(ref cg) = v.chain_group {
            *chain_counts.entry(cg.clone()).or_insert(0) += 1;
        }

        let temp = vehicle_state_from_def(v);

        if let Some(cd) = v.ambulance_countdown {
            if cd == 0 {
                errors.push(format!("Ambulance '{}' must start with ambulanceCountdown > 0", v.id));
            }
        }

        if is_freeform {
            let obb = Obb2D::from_vehicle(&temp);
            let min_bound = -0.45;
            let max_x = level.grid.width as f64 + 0.45;
            let max_y = level.grid.height as f64 + 0.45;
            for (cx, cy) in obb.corners() {
                if cx < min_bound || cy < min_bound || cx > max_x || cy > max_y {
                    errors.push(format!(
                        "Freeform vehicle '{}' corner ({:.2}, {:.2}) is out of {}x{} bounds",
                        v.id, cx, cy, level.grid.width, level.grid.height
                    ));
                    break;
                }
            }
            for (other_label, other_obb) in &placed_obbs {
                if obb_overlap(&obb, other_obb, 0.03) {
                    errors.push(format!(
                        "Freeform vehicle '{}' overlaps {}",
                        v.id, other_label
                    ));
                }
            }
            placed_obbs.push((format!("vehicle('{}')", v.id), obb));
        } else {
            for cell in temp.cells() {
                if cell.x >= level.grid.width || cell.y >= level.grid.height {
                    errors.push(format!(
                        "Vehicle '{}' cell ({}, {}) is out of grid bounds",
                        v.id, cell.x, cell.y
                    ));
                    continue;
                }
                if let Some(prev) = occupied.insert(cell, format!("vehicle('{}')", v.id)) {
                    errors.push(format!(
                        "Vehicle '{}' at ({}, {}) overlaps {}",
                        v.id, cell.x, cell.y, prev
                    ));
                }
            }
        }
    }

    // Validate that no garage doorway/spawn slot is blocked by a perpendicular, head-on,
    // or grazing angled vehicle (only a single aligned vehicle facing the same exit direction
    // may initially occupy a garage's spawn corridor).
    for garage in &level.garages {
        let mut spawn_blockers: HashSet<String> = HashSet::new();
        for spec in &garage.queue {
            let len = spec.kind.length();
            if is_freeform {
                if let Some(g_pose_raw) = garage.pose {
                    let g_pose = normalize_pose(g_pose_raw);
                    let spawn_pose = freeform_garage_spawn_pose(g_pose, spec.kind);
                    let spawn_obb = Obb2D::from_pose(
                        spawn_pose.x_milli as f64 / 1000.0,
                        spawn_pose.y_milli as f64 / 1000.0,
                        spawn_pose.angle_deg,
                        spec.kind,
                    );
                    for v in &level.vehicles {
                        let temp = vehicle_state_from_def(v);
                        let v_obb = Obb2D::from_vehicle(&temp);
                        if obb_overlap(&spawn_obb, &v_obb, -0.06) {
                            let v_ang = temp.pose.map(|p| p.angle_deg).unwrap_or_else(|| {
                                crate::obb::direction_to_angle_deg(temp.direction)
                            });
                            let diff = ((v_ang - g_pose.angle_deg + 540) % 360) - 180;
                            if diff.abs() > 2 {
                                errors.push(format!(
                                    "Garage '{}' (angle {}°) spawn for '{}' is blocked by non-aligned vehicle '{}' (angle {}°)",
                                    garage.id, g_pose.angle_deg, spec.id, v.id, v_ang
                                ));
                            }
                            spawn_blockers.insert(v.id.clone());
                        }
                    }
                }
            } else if let Some(anchor) =
                garage_spawn_anchor(garage.x, garage.y, garage.exit_direction, len, level.grid)
            {
                let temp = VehicleState {
                    id: spec.id.clone(),
                    kind: spec.kind,
                    color: spec.color,
                    length: len,
                    capacity: spec.kind.capacity(),
                    x: anchor.x,
                    y: anchor.y,
                    direction: garage.exit_direction,
                    pose: None,
                    mystery: spec.mystery,
                    revealed: true,
                    chain_group: None,
                    ambulance_countdown: None,
                    frozen_departures: 0,
                    bidirectional: false,
                    fogged: false,
                };
                for cell in temp.cells() {
                    for v in &level.vehicles {
                        let v_state = VehicleState {
                            pose: None,
                            ..vehicle_state_from_def(v)
                        };
                        if v_state.cells().contains(&cell) {
                            if v.direction != garage.exit_direction {
                                errors.push(format!(
                                    "Garage '{}' (dir {:?}) spawn cell ({}, {}) for '{}' is blocked by non-aligned vehicle '{}' (dir {:?})",
                                    garage.id, garage.exit_direction, cell.x, cell.y, spec.id, v.id, v.direction
                                ));
                            }
                            spawn_blockers.insert(v.id.clone());
                        }
                    }
                }
            }
        }
        if spawn_blockers.len() > 1 {
            errors.push(format!(
                "Garage '{}' spawn corridor is crowded by multiple vehicles: {:?}",
                garage.id, spawn_blockers
            ));
        }
    }

    // Lift platforms & hidden layer-2 vehicles
    let mut lift_ids: HashSet<String> = HashSet::new();
    for lift in &level.lift_platforms {
        if !lift_ids.insert(lift.id.clone()) {
            errors.push(format!("Duplicate lift platform id '{}'", lift.id));
        }
        let lift_freeform = is_freeform || lift.hidden_vehicles.iter().any(|hv| hv.pose.is_some());
        let mut hidden_obbs: Vec<(String, Obb2D)> = Vec::new();
        let mut hidden_cells: HashMap<GridPoint, String> = HashMap::new();

        for hv in &lift.hidden_vehicles {
            if !vehicle_ids.insert(hv.id.clone()) {
                errors.push(format!("Duplicate vehicle id '{}'", hv.id));
            }
            let cap = hv.kind.capacity() as u32;
            if cap > 0 {
                *color_capacity.entry(hv.color).or_insert(0) += cap;
            }
            if let Some(cd) = hv.ambulance_countdown {
                if cd == 0 {
                    errors.push(format!(
                        "Hidden ambulance '{}' in lift '{}' must start with ambulanceCountdown > 0",
                        hv.id, lift.id
                    ));
                }
            }
            let temp = vehicle_state_from_def(hv);
            if lift_freeform {
                let obb = Obb2D::from_vehicle(&temp);
                let min_bound = -0.45;
                let max_x = level.grid.width as f64 + 0.45;
                let max_y = level.grid.height as f64 + 0.45;
                for (cx, cy) in obb.corners() {
                    if cx < min_bound || cy < min_bound || cx > max_x || cy > max_y {
                        errors.push(format!(
                            "Hidden freeform vehicle '{}' in lift '{}' corner ({:.2}, {:.2}) is out of {}x{} bounds",
                            hv.id, lift.id, cx, cy, level.grid.width, level.grid.height
                        ));
                        break;
                    }
                }
                for (other_id, other_obb) in &hidden_obbs {
                    if obb_overlap(&obb, other_obb, 0.03) {
                        errors.push(format!(
                            "Hidden vehicle '{}' in lift '{}' overlaps hidden vehicle '{}'",
                            hv.id, lift.id, other_id
                        ));
                    }
                }
                hidden_obbs.push((hv.id.clone(), obb));
            } else {
                for cell in temp.cells() {
                    if cell.x >= level.grid.width || cell.y >= level.grid.height {
                        errors.push(format!(
                            "Hidden vehicle '{}' in lift '{}' cell ({}, {}) is out of grid bounds",
                            hv.id, lift.id, cell.x, cell.y
                        ));
                        continue;
                    }
                    if let Some(prev) = hidden_cells.insert(cell, hv.id.clone()) {
                        errors.push(format!(
                            "Hidden vehicle '{}' in lift '{}' at ({}, {}) overlaps hidden vehicle '{}'",
                            hv.id, lift.id, cell.x, cell.y, prev
                        ));
                    }
                }
            }
        }
    }

    // Pull-pins: unique IDs, valid length & bounds, zero overlap with walls/garages/vehicles/pins,
    // and never permanently blocked along their pull ray by a static wall.
    if !level.pull_pins.is_empty() {
        let mut pin_ids: HashSet<String> = HashSet::new();
        let mut pin_obbs: Vec<(String, Obb2D)> = Vec::new();
        let veh_obbs: Vec<(String, Obb2D)> = level
            .vehicles
            .iter()
            .map(|v| (v.id.clone(), Obb2D::from_vehicle(&vehicle_state_from_def(v))))
            .collect();
        let gar_obbs: Vec<(String, Obb2D)> = level
            .garages
            .iter()
            .map(|g| {
                let gs = crate::types::GarageState {
                    id: g.id.clone(),
                    x: g.x,
                    y: g.y,
                    exit_direction: g.exit_direction,
                    pose: g.pose.map(normalize_pose),
                    wide_group: g.wide_group.clone(),
                    queue: vec![],
                    pending_clear_vehicle_id: None,
                };
                (g.id.clone(), Obb2D::from_garage(&gs))
            })
            .collect();
        let wall_obbs: Vec<(GridPoint, Obb2D)> = level
            .walls
            .iter()
            .map(|&w| (w, Obb2D::from_grid_cell(w)))
            .collect();

        for pin in &level.pull_pins {
            if !pin_ids.insert(pin.id.clone()) {
                errors.push(format!("Duplicate pullPin id '{}'", pin.id));
            }
            if pin.length_milli < 500 {
                errors.push(format!(
                    "pullPin '{}' lengthMilli={} must be >= 500",
                    pin.id, pin.length_milli
                ));
            }
            let ps = PullPinState {
                id: pin.id.clone(),
                pose: normalize_pose(pin.pose),
                length_milli: pin.length_milli,
            };
            let p_obb = Obb2D::from_pin(&ps);
            let min_b = -0.60;
            let max_x = level.grid.width as f64 + 0.60;
            let max_y = level.grid.height as f64 + 0.60;
            for (cx, cy) in p_obb.corners() {
                if cx < min_b || cy < min_b || cx > max_x || cy > max_y {
                    errors.push(format!(
                        "pullPin '{}' corner ({:.2}, {:.2}) is out of {}x{} bounds",
                        pin.id, cx, cy, level.grid.width, level.grid.height
                    ));
                    break;
                }
            }
            for (vid, vo) in &veh_obbs {
                if obb_overlap(&p_obb, vo, 0.02) {
                    errors.push(format!(
                        "pullPin '{}' overlaps lot vehicle '{}'",
                        pin.id, vid
                    ));
                }
            }
            for (gid, go) in &gar_obbs {
                if obb_overlap(&p_obb, go, 0.02) {
                    errors.push(format!("pullPin '{}' overlaps garage '{}'", pin.id, gid));
                }
            }
            for (w, wo) in &wall_obbs {
                if obb_overlap(&p_obb, wo, 0.02) {
                    errors.push(format!(
                        "pullPin '{}' overlaps wall ({},{})",
                        pin.id, w.x, w.y
                    ));
                }
                if swept_obb_hit_distance(&p_obb, wo).is_some() {
                    errors.push(format!(
                        "pullPin '{}' pull ray is permanently blocked by wall ({},{})",
                        pin.id, w.x, w.y
                    ));
                }
            }
            for (oid, oo) in &pin_obbs {
                if obb_overlap(&p_obb, oo, 0.02) {
                    errors.push(format!("pullPin '{}' overlaps pullPin '{}'", pin.id, oid));
                }
            }
            pin_obbs.push((pin.id.clone(), p_obb));
        }
    }

    // Clamp / rope tether validation
    if !level.clamps.is_empty() {
        let lot_ids: HashSet<&str> = level.vehicles.iter().map(|v| v.id.as_str()).collect();
        let mut clamp_ids: HashSet<&str> = HashSet::new();
        for clamp in &level.clamps {
            if !clamp_ids.insert(clamp.id.as_str()) {
                errors.push(format!("Duplicate clamp id '{}'", clamp.id));
            }
            if clamp.target_vehicle_ids.is_empty() {
                errors.push(format!("Clamp '{}' has empty targetVehicleIds", clamp.id));
            }
            let target_set: HashSet<&str> =
                clamp.target_vehicle_ids.iter().map(|s| s.as_str()).collect();
            for tid in &clamp.target_vehicle_ids {
                if !lot_ids.contains(tid.as_str()) {
                    errors.push(format!(
                        "Clamp '{}' targets unknown vehicle '{}'",
                        clamp.id, tid
                    ));
                }
            }
            for aid in &clamp.anchor_vehicle_ids {
                if !lot_ids.contains(aid.as_str()) {
                    errors.push(format!(
                        "Clamp '{}' anchors unknown vehicle '{}'",
                        clamp.id, aid
                    ));
                }
                if target_set.contains(aid.as_str()) {
                    errors.push(format!(
                        "Clamp '{}' cannot anchor vehicle '{}' to itself",
                        clamp.id, aid
                    ));
                }
            }
        }
    }

    // Chain group sanity
    for (group, count) in &chain_counts {
        if *count < 2 {
            errors.push(format!(
                "chainGroup '{}' has only {} vehicle (must link at least 2)",
                group, count
            ));
        }
        if *count > level.bay_count {
            errors.push(format!(
                "chainGroup '{}' links {} vehicles which exceeds bayCount {}",
                group, count, level.bay_count
            ));
        }
    }

    // Strict color-capacity conservation (combining passenger_runs + gated_passenger_runs)
    let mut passenger_counts: HashMap<ColorId, u32> = HashMap::new();
    for run in level
        .passenger_runs
        .iter()
        .chain(level.gated_passenger_runs.iter())
    {
        if run.count == 0 {
            errors.push(format!(
                "Passenger run for color {:?} has count 0",
                run.color
            ));
        }
        *passenger_counts.entry(run.color).or_insert(0) += run.count as u32;
    }

    let all_colors: HashSet<ColorId> = color_capacity
        .keys()
        .chain(passenger_counts.keys())
        .copied()
        .collect();

    for color in all_colors {
        let seats = *color_capacity.get(&color).unwrap_or(&0);
        let pax = *passenger_counts.get(&color).unwrap_or(&0);
        if seats != pax {
            errors.push(format!(
                "Conservation mismatch for {:?}: total vehicle seats = {}, total passengers = {}",
                color, seats, pax
            ));
        }
    }

    // Geometric exitability check (ignoring colors/bays) if static layout is valid so far
    if errors.is_empty() {
        check_geometric_exitability(level, &mut errors);
    }

    ValidationReport {
        valid: errors.is_empty(),
        errors,
    }
}

fn strip_for_geometric_check(sim: &mut crate::types::GameState) {
    sim.bays = vec![crate::types::BaySlot::Empty; 64];
    // Keep rope-tether clamps active so geometric validation catches any cyclic rope tether!
    sim.clamps.retain(|c| !c.anchor_vehicle_ids.is_empty());
    for v in &mut sim.vehicles {
        v.ambulance_countdown = None;
        v.frozen_departures = 0;
    }
    sim.status = crate::types::GameStatus::Playing;
    sim.loss_reason = None;
}

fn is_board_empty(sim: &crate::types::GameState) -> bool {
    sim.vehicles.is_empty()
        && sim.garages.iter().all(|g| g.queue.is_empty())
        && sim.lift_platforms.is_empty()
}

fn greedy_geometric_peel(level: &LevelDefinition, mode: u8) -> crate::types::GameState {
    let mut sim = init_level(level);
    strip_for_geometric_check(&mut sim);

    loop {
        let pullable = crate::engine::get_pullable_pin_ids(&sim);
        let action = if let Some(pin_id) = pullable.into_iter().next() {
            crate::types::GameAction::PullPin { pin_id }
        } else {
            let unblocked = crate::engine::get_unblocked_vehicle_ids(&sim);
            if unblocked.is_empty() {
                break;
            }
            let chosen = match mode {
                // Mode 0: spin-first (clear spin cars while currently facing out)
                0 => unblocked
                    .iter()
                    .find(|id| {
                        sim.vehicles
                            .iter()
                            .any(|v| &v.id == *id && v.bidirectional)
                    })
                    .cloned()
                    .unwrap_or_else(|| unblocked[0].clone()),
                // Mode 1: non-spin-first (flip spin cars early)
                1 => unblocked
                    .iter()
                    .find(|id| {
                        sim.vehicles
                            .iter()
                            .any(|v| &v.id == *id && !v.bidirectional)
                    })
                    .cloned()
                    .unwrap_or_else(|| unblocked[0].clone()),
                // Mode 2: last-unblocked-first
                _ => unblocked[unblocked.len() - 1].clone(),
            };
            crate::types::GameAction::DispatchVehicle { vehicle_id: chosen }
        };

        let res = crate::engine::apply_action(&sim, &action);
        if !res.changed {
            break;
        }
        sim = res.state;
        strip_for_geometric_check(&mut sim);
    }
    sim
}

/// Verifies that ignoring bay limits and passenger colors, every vehicle (including garage spawns)
/// can eventually exit the lot with no permanent pinwheel/wall deadlock.
fn check_geometric_exitability(level: &LevelDefinition, errors: &mut Vec<String>) {
    let mut best_sim = greedy_geometric_peel(level, 0);
    if is_board_empty(&best_sim) {
        return;
    }

    // When spin (↻) vehicles are present, exit parity matters — try alternative peel priorities
    // and a tiny parity-aware DFS before declaring a permanent geometric deadlock.
    let has_spin = level.vehicles.iter().any(|v| v.bidirectional);
    if has_spin {
        for mode in [1u8, 2u8] {
            let cand = greedy_geometric_peel(level, mode);
            if is_board_empty(&cand) {
                return;
            }
            if cand.vehicles.len() < best_sim.vehicles.len() {
                best_sim = cand;
            }
        }

        // Bounded greedy-first DFS with parity-aware branching (up to 400 expansions)
        let mut init = init_level(level);
        strip_for_geometric_check(&mut init);
        let mut stack: Vec<crate::types::GameState> = vec![init];
        let mut visited: HashSet<(Vec<String>, Vec<bool>)> = HashSet::new();
        let mut expanded = 0usize;

        while let Some(cur) = stack.pop() {
            if is_board_empty(&cur) {
                return;
            }
            expanded += 1;
            if expanded > 400 {
                break;
            }

            let mut ids: Vec<String> = cur.vehicles.iter().map(|v| v.id.clone()).collect();
            ids.sort();
            let spin_bits: Vec<bool> = ids
                .iter()
                .filter_map(|id| cur.vehicles.iter().find(|v| &v.id == id))
                .filter(|v| v.bidirectional)
                .map(|v| match v.pose {
                    Some(p) => p.angle_deg >= 180,
                    None => matches!(
                        v.direction,
                        crate::types::Direction::S | crate::types::Direction::W
                    ),
                })
                .collect();
            if !visited.insert((ids, spin_bits)) {
                continue;
            }

            let pullable = crate::engine::get_pullable_pin_ids(&cur);
            if let Some(pin_id) = pullable.into_iter().next() {
                let res = crate::engine::apply_action(&cur, &crate::types::GameAction::PullPin { pin_id });
                if res.changed {
                    let mut nxt = res.state;
                    strip_for_geometric_check(&mut nxt);
                    stack.push(nxt);
                }
                continue;
            }

            let unblocked = crate::engine::get_unblocked_vehicle_ids(&cur);
            // Branch on at most 1 unblocked non-spin vehicle + 1 unblocked spin vehicle (or utility)
            // so we explore parity toggles without combinatorial blowup!
            let mut picks: Vec<String> = Vec::new();
            if let Some(id) = unblocked
                .iter()
                .find(|id| cur.vehicles.iter().any(|v| &v.id == *id && v.kind.is_utility()))
            {
                picks.push(id.clone());
            }
            if let Some(id) = unblocked
                .iter()
                .find(|id| cur.vehicles.iter().any(|v| &v.id == *id && !v.bidirectional && !v.kind.is_utility()))
            {
                picks.push(id.clone());
            }
            if let Some(id) = unblocked
                .iter()
                .find(|id| cur.vehicles.iter().any(|v| &v.id == *id && v.bidirectional))
            {
                picks.push(id.clone());
            }
            for vid in picks {
                let res = crate::engine::apply_action(
                    &cur,
                    &crate::types::GameAction::DispatchVehicle { vehicle_id: vid },
                );
                if res.changed {
                    let mut nxt = res.state;
                    strip_for_geometric_check(&mut nxt);
                    stack.push(nxt);
                }
            }
        }
    }

    let stuck_ids: Vec<&str> = best_sim.vehicles.iter().map(|v| v.id.as_str()).collect();
    errors.push(format!(
        "Geometric deadlock detected: vehicles {:?} (or queued garage/lift vehicles) can never exit",
        stuck_ids
    ));
}
