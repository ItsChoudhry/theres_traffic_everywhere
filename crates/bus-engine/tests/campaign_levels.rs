use std::fs;
use std::path::PathBuf;

use bus_engine::{
    apply_action, generate_daily_level, generate_endless_level, get_pullable_pin_ids,
    get_unblocked_vehicle_ids, init_level,
    obb::{normalize_pose, obb_overlap, Obb2D},
    solve_level, validate_level, BiomeTheme, ColorId, Difficulty, GameAction, GameStatus,
    GarageState, LevelDefinition, SimulationEvent, VehicleKind, VehicleState,
};

#[test]
fn all_campaign_levels_are_valid_and_solver_verified_without_boosters() {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let levels_dir = manifest_dir.join("../../levels");

    let index_raw = fs::read_to_string(levels_dir.join("index.json"))
        .expect("levels/index.json should exist");
    let files: Vec<String> = serde_json::from_str(&index_raw)
        .expect("levels/index.json should be a JSON string array");

    assert_eq!(
        files.len(),
        300,
        "Expected 300 campaign levels (1-20: 3 bays, 21-50: 4 bays, 51-55: 5 bays, 56-300: 4/5 bays), found {}",
        files.len()
    );

    for (idx, filename) in files.iter().enumerate() {
        let raw = fs::read_to_string(levels_dir.join(filename))
            .unwrap_or_else(|e| panic!("Failed to read {filename}: {e}"));
        let level: LevelDefinition = serde_json::from_str(&raw)
            .unwrap_or_else(|e| panic!("Failed to parse {filename}: {e}"));

        assert_eq!(
            level.order as usize,
            idx + 1,
            "{filename} order mismatch"
        );

        let expected_bays = if level.order <= 20 {
            3
        } else if level.order <= 50 {
            4
        } else if level.order <= 55 {
            5
        } else if level.order == 100 {
            5
        } else if level.order == 99 {
            4
        } else if level.order >= 101 {
            if (level.order - 101) % 4 == 3 { 5 } else { 4 }
        } else if (level.order - 56) % 4 == 3 {
            5
        } else {
            4
        };
        assert_eq!(
            level.bay_count, expected_bays,
            "{filename} bayCount ({}) != expected tier baseline ({expected_bays})",
            level.bay_count
        );
        assert!(
            level.bay_count <= 5,
            "{filename} bayCount ({}) exceeds max starting bay cap of 5",
            level.bay_count
        );
        assert_eq!(
            level.bay_count + level.max_extra_bays,
            7,
            "{filename} bayCount + maxExtraBays must equal 7"
        );
        assert!(
            level.region_theme.is_some(),
            "{filename} must specify regionTheme"
        );
        let expected_region = match level.order {
            1..=5 | 34..=39 | 67..=72 => bus_engine::RegionTheme::EastAsia,
            6..=11 | 40..=45 | 73..=78 => bus_engine::RegionTheme::SouthAsia,
            12..=17 | 46..=50 | 79..=84 => bus_engine::RegionTheme::MiddleEast,
            18..=22 | 51..=55 | 85..=90 => bus_engine::RegionTheme::Africa,
            23..=28 | 56..=61 | 91..=95 => bus_engine::RegionTheme::LatinAmerica,
            29..=33 | 62..=66 | 96..=100 => bus_engine::RegionTheme::America,
            101..=300 => {
                const ORDER: [bus_engine::RegionTheme; 6] = [
                    bus_engine::RegionTheme::EastAsia,
                    bus_engine::RegionTheme::SouthAsia,
                    bus_engine::RegionTheme::MiddleEast,
                    bus_engine::RegionTheme::Africa,
                    bus_engine::RegionTheme::LatinAmerica,
                    bus_engine::RegionTheme::America,
                ];
                ORDER[(((level.order - 1) / 10) % 6) as usize]
            }
            _ => panic!("Unexpected level order {}", level.order),
        };
        assert_eq!(
            level.region_theme,
            Some(expected_region),
            "{filename} regionTheme mismatch"
        );

        let report = validate_level(&level);
        assert!(
            report.valid,
            "{filename} failed static validation: {:?}",
            report.errors
        );

        let solution = solve_level(&level, 50_000);
        assert!(
            solution.solvable,
            "{filename} ('{}') is NOT solvable without boosters (explored {} states)",
            level.title, solution.explored_states
        );

        // Enforce dense doomscroll-replacing puzzle scale & genuine bay-pressure from Lv 11 onward!
        let total_vehicles = level.vehicles.len()
            + level.garages.iter().map(|g| g.queue.len()).sum::<usize>();
        if level.order >= 11 {
            assert!(
                total_vehicles >= 28,
                "{filename} has only {total_vehicles} total vehicles (expected >= 28 for Lv 11+)"
            );
            assert!(
                solution.peak_occupied_bays >= 1,
                "{filename} ('{}') solved with peak_occupied_bays=0 — Lv 11+ must force real bay-parking decisions!",
                level.title
            );
        }
        // On boulder levels, boulders must meaningfully constrain open starting bays (<= 2 on 3/4-bay, <= 3 on 5-bay)!
        if !level.blocked_bays.is_empty() {
            let open_start = level.bay_count.saturating_sub(level.blocked_bays.len());
            let max_open = if level.bay_count >= 5 { 3 } else { 2 };
            assert!(
                open_start <= max_open,
                "{filename} boulder stage leaves {open_start}/{} bays open (expected <= {max_open} so boulders genuinely constrain play!)",
                level.bay_count
            );
        }

        // Verify planned debut stages & biome chapters stay intact!
        if level.order == 2 {
            assert!(level.vehicles.iter().any(|v| v.kind == VehicleKind::Coach), "Lv 2 must debut 40-seat Jumbo Coach");
            assert!(level.vehicles.iter().any(|v| v.kind == VehicleKind::Bus), "Lv 2 must include 24-seat Bus");
            assert!(level.vehicles.iter().any(|v| v.kind == VehicleKind::Van), "Lv 2 must include 16-seat Van");
            assert!(level.vehicles.iter().any(|v| v.kind == VehicleKind::Car), "Lv 2 must include 8-seat Car");
        } else if level.order == 3 {
            assert!(level.vehicles.iter().any(|v| v.pose.is_some()), "Lv 3 must debut angled OBB blockers");
        } else if level.order == 11 {
            assert!(level.vehicles.iter().any(|v| v.kind == VehicleKind::Van), "Lv 11 must include 16-seat Vans");
        } else if level.order == 15 {
            assert!(!level.blocked_bays.is_empty(), "Lv 15 must debut Boulder-Locked Bay");
        } else if level.order == 23 {
            assert!(
                level.vehicles.iter().any(|v| v.kind == VehicleKind::Limo && v.color == ColorId::Vip),
                "Lv 23 must debut Stretch Limo + Suit Guys (vip)"
            );
        } else if level.order == 26 {
            assert!(
                level.vehicles.iter().any(|v| v.kind == VehicleKind::Ambulance && v.color == ColorId::Medic && v.ambulance_countdown.is_some()),
                "Lv 26 must debut Emergency Ambulance + Medic-Hat Units"
            );
        } else if level.order == 30 {
            assert!(
                level.garages.iter().any(|g| g.pose.is_some()),
                "Lv 30 must debut Angled Garage on shaped board"
            );
        } else if level.order == 33 {
            assert!(
                level.vehicles.iter().any(|v| v.frozen_departures > 0),
                "Lv 33 must debut Frozen / Ice vehicles"
            );
        } else if level.order == 38 {
            assert!(
                !level.feeder_gates.is_empty() && !level.gated_passenger_runs.is_empty(),
                "Lv 38 must debut Feeder Boom Gates"
            );
        }
        let expected_biome = if level.order <= 20 {
            BiomeTheme::City
        } else if level.order <= 40 {
            BiomeTheme::Meadow
        } else {
            BiomeTheme::Sunset
        };
        assert_eq!(level.biome_theme, expected_biome, "{filename} biomeTheme mismatch");

        if let Some(par) = level.par_moves {
            assert_eq!(
                solution.moves.len(),
                par as usize,
                "{filename} parMoves ({par}) != solved moves ({}) -> {:?}",
                solution.moves.len(),
                solution.moves
            );
        }

        // Enforce Zero-Free-Turn Opening Color Lock on all shaped Lv 11+ stages:
        // zero initially unblocked outer vehicles may match initial active_loop colors!
        let init_state = init_level(&level);
        let unblocked_ids = get_unblocked_vehicle_ids(&init_state);
        let loop_colors: std::collections::HashSet<ColorId> =
            init_state.active_loop.iter().copied().collect();
        let instant_matches = init_state
            .vehicles
            .iter()
            .filter(|v| !v.kind.is_utility() && unblocked_ids.contains(&v.id) && loop_colors.contains(&v.color))
            .count();
        if level.order >= 11 && level.order != 15 {
            assert_eq!(
                instant_matches, 0,
                "{filename} ('{}') broke Turn-1 Opening Color Lock ({instant_matches} unblocked outer vehicles match initial active_loop!)",
                level.title
            );
        }

        // Verify Lv 55 debuts locked Pull-Pins, and NO campaign pull-pin starts Turn-1 pullable!
        if level.order == 55 {
            assert!(
                !level.pull_pins.is_empty(),
                "Lv 55 must debut locked Pull-Pins"
            );
        }
        if !level.pull_pins.is_empty() {
            let t1_pullable = get_pullable_pin_ids(&init_state);
            assert!(
                t1_pullable.is_empty(),
                "{filename} has Turn-1 pullable pin(s) {:?} — every pull-pin must start locked behind blocking vehicles!",
                t1_pullable
            );
        }

        // Verify Lv 110 debuts 24-seat Red Fire Truck & Lv 120 debuts Orange Rope Tethers,
        // and EVERY campaign clamp uses authentic rope anchors (>= 2 attached vehicles)!
        if level.order == 110 {
            assert!(
                level.vehicles.iter().any(|v| v.kind == VehicleKind::FireTruck && v.color == ColorId::Red),
                "Lv 110 must debut 24-seat Red Fire Truck"
            );
        }
        if level.order == 120 {
            assert!(
                !level.clamps.is_empty(),
                "Lv 120 must debut Orange Rope Tether clamps"
            );
        }
        for clamp in &level.clamps {
            assert!(
                clamp.anchor_vehicle_ids.len() >= 2,
                "{filename} clamp '{}' must tether to >= 2 surrounding anchor vehicles, got {:?}",
                clamp.id,
                clamp.anchor_vehicle_ids
            );
        }

        // Verify Lv 5 debuts Mystery '?' solo before Lv 6 introduces interior garages
        if level.order == 5 {
            assert!(
                level.vehicles.iter().any(|v| v.mystery),
                "Lv 5 must debut Mystery '?' vehicles ahead of Lv 6 garages"
            );
        }

        // Verify Lv 33+ frozen ice thresholds are meaningful (>= 4 departures, never passive Turn-2 melt)
        if level.order >= 33 {
            for v in &level.vehicles {
                if v.frozen_departures > 0 {
                    assert!(
                        v.frozen_departures >= 4,
                        "{filename} vehicle '{}' has weak frozenDepartures={} (expected >= 4)",
                        v.id,
                        v.frozen_departures
                    );
                }
            }
        }

        // Verify Lv 18+ boulder thresholds are meaningful (>= 5 departures)
        if level.order >= 18 {
            for b in &level.blocked_bays {
                assert!(
                    b.clears_after_departures >= 5,
                    "{filename} boulder bay {} clears too early at {} departures (expected >= 5)",
                    b.bay_index,
                    b.clears_after_departures
                );
            }
        }

        println!(
            "✓ {:<14} | {:<20} | moves: {:>2} | explored: {:>4} | peak bays: {} | t1_match: {}",
            level.id,
            level.title,
            solution.moves.len(),
            solution.explored_states,
            solution.peak_occupied_bays,
            instant_matches
        );
    }
}

#[test]
fn dual_gate_campaign_levels_release_passengers_at_first_gate_and_drain_at_second() {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let levels_dir = manifest_dir.join("../../levels");

    for filename in ["level-45.json", "level-48.json", "level-52.json", "level-54.json", "level-55.json"] {
        let raw = fs::read_to_string(levels_dir.join(filename))
            .unwrap_or_else(|e| panic!("Failed to read {filename}: {e}"));
        let level: LevelDefinition = serde_json::from_str(&raw)
            .unwrap_or_else(|e| panic!("Failed to parse {filename}: {e}"));
        assert_eq!(level.feeder_gates.len(), 2, "{filename} must have 2 feeder gates");

        let solution = solve_level(&level, 50_000);
        assert!(solution.solvable, "{filename} must be solvable");

        let mut state = init_level(&level);
        let initial_gated = state.gated_passengers.len();
        assert!(initial_gated > 0, "{filename} must start with gated passengers");

        let mut saw_partial_release = false;
        let mut saw_full_drain = false;

        for mv in &solution.moves {
            let prev_unlocked = state.feeder_gates.iter().filter(|g| g.unlocked).count();
            let prev_gated = state.gated_passengers.len();

            let action = if let Some(pin_id) = mv.strip_prefix("pin:") {
                GameAction::PullPin {
                    pin_id: pin_id.to_string(),
                }
            } else {
                GameAction::DispatchVehicle {
                    vehicle_id: mv.clone(),
                }
            };
            let res = apply_action(&state, &action);
            assert!(res.changed, "{filename} solver move '{mv}' must change state");
            state = res.state;

            let next_unlocked = state.feeder_gates.iter().filter(|g| g.unlocked).count();
            let next_gated = state.gated_passengers.len();

            assert_eq!(
                state.boarded_passengers as usize
                    + state.active_loop.len()
                    + state.feeder_queue.len()
                    + next_gated,
                state.total_passengers as usize,
                "{filename} passenger conservation violated after move '{mv}'"
            );

            if prev_unlocked == 0 && next_unlocked == 1 {
                let released = prev_gated.saturating_sub(next_gated);
                assert!(
                    released > 0 && released % 4 == 0,
                    "{filename} Gate 1 unlock must release a positive multiple of 4 passengers, released {released}"
                );
                assert!(
                    next_gated > 0,
                    "{filename} Gate 1 unlock should leave remaining gated passengers for Gate 2"
                );
                saw_partial_release = true;
            }
            if next_unlocked == 2 && prev_unlocked < 2 {
                assert_eq!(
                    next_gated, 0,
                    "{filename} Gate 2 unlock must drain all gated passengers"
                );
                saw_full_drain = true;
            }
        }

        assert!(saw_partial_release, "{filename} never observed Gate 1 partial release");
        assert!(saw_full_drain, "{filename} never observed Gate 2 full drain");
        assert_eq!(state.status, GameStatus::Won, "{filename} replay must win");
    }
}

#[test]
fn beginner_levels_1_to_20_are_labeled_easy() {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let levels_dir = manifest_dir.join("../../levels");

    for order in 1..=20u16 {
        let filename = format!("level-{order:02}.json");
        let raw = fs::read_to_string(levels_dir.join(&filename))
            .unwrap_or_else(|e| panic!("Failed to read {filename}: {e}"));
        let level: LevelDefinition = serde_json::from_str(&raw)
            .unwrap_or_else(|e| panic!("Failed to parse {filename}: {e}"));
        assert_eq!(
            level.difficulty,
            Difficulty::Easy,
            "{filename} ('{}') in beginner tier 1-20 must be labeled easy, got {:?}",
            level.title,
            level.difficulty
        );
    }
}

#[test]
fn all_garage_levels_and_daily_have_clean_doorways_and_ordered_last_car_events() {
    use std::collections::HashSet;

    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let levels_dir = manifest_dir.join("../../levels");
    let index_raw = fs::read_to_string(levels_dir.join("index.json"))
        .expect("levels/index.json should exist");
    let files: Vec<String> = serde_json::from_str(&index_raw)
        .expect("levels/index.json should be a JSON string array");

    let mut targets: Vec<LevelDefinition> = Vec::new();
    for filename in &files {
        let raw = fs::read_to_string(levels_dir.join(filename)).unwrap();
        let level: LevelDefinition = serde_json::from_str(&raw).unwrap();
        if !level.garages.is_empty() {
            targets.push(level);
        }
    }
    let campaign_garage_count = targets.len();
    assert!(campaign_garage_count > 0, "Expected campaign levels with garages");

    // Also audit 50 daily challenge levels and 50 endless levels
    let mut daily_garage_count = 0usize;
    for day in 1..=50u32 {
        let lvl = generate_daily_level(20261200 + day);
        let report = validate_level(&lvl);
        assert!(report.valid, "{} failed validation: {:?}", lvl.id, report.errors);
        if !lvl.garages.is_empty() {
            daily_garage_count += 1;
            targets.push(lvl);
        }
    }
    assert!(daily_garage_count > 0, "Expected at least one daily challenge with garages");

    for order in 301..=350u32 {
        let lvl = generate_endless_level(order);
        let report = validate_level(&lvl);
        assert!(report.valid, "{} failed validation: {:?}", lvl.id, report.errors);
        if !lvl.garages.is_empty() {
            targets.push(lvl);
        }
    }

    for level in &targets {
        let report = validate_level(level);
        assert!(
            report.valid,
            "{} failed static/garage-doorway validation: {:?}",
            level.id, report.errors
        );

        let solution = solve_level(level, 50_000);
        assert!(
            solution.solvable,
            "{} must be solvable without boosters",
            level.id
        );

        use std::collections::HashMap;
        let garage_obbs: HashMap<String, Obb2D> = level
            .garages
            .iter()
            .map(|g| {
                let gs = GarageState {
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

        // No raw level vehicle may sit underneath/overlap any garage footprint (margin = 0.0)
        for v in &level.vehicles {
            let vs = VehicleState {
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
            };
            let v_obb = Obb2D::from_vehicle(&vs);
            for (gid, g_obb) in &garage_obbs {
                assert!(
                    !obb_overlap(&v_obb, g_obb, 0.0),
                    "{}: initial vehicle '{}' overlaps garage '{}' footprint!",
                    level.id, v.id, gid
                );
            }
        }

        let mut state = init_level(level);
        // Also verify no vehicle overlaps any garage footprint after init_level initial spawns
        for v in &state.vehicles {
            let v_obb = Obb2D::from_vehicle(v);
            for (gid, g_obb) in &garage_obbs {
                assert!(
                    !obb_overlap(&v_obb, g_obb, 0.0),
                    "{}: post-init vehicle '{}' overlaps garage '{}' footprint!",
                    level.id, v.id, gid
                );
            }
        }
        let mut cleared_garages: HashSet<String> = HashSet::new();
        let expected_garage_ids: HashSet<String> =
            level.garages.iter().map(|g| g.id.clone()).collect();

        // Any garage that already emptied during init (shouldn't happen for len >= 2)
        for g in &level.garages {
            if !state.garages.iter().any(|sg| sg.id == g.id) {
                cleared_garages.insert(g.id.clone());
            }
        }

        for mv in &solution.moves {
            let action = if let Some(pin_id) = mv.strip_prefix("pin:") {
                GameAction::PullPin {
                    pin_id: pin_id.to_string(),
                }
            } else {
                GameAction::DispatchVehicle {
                    vehicle_id: mv.clone(),
                }
            };
            let res = apply_action(&state, &action);
            assert!(res.changed, "{} move '{}' did not change state", level.id, mv);

            for (ev_idx, evt) in res.events.iter().enumerate() {
                if let SimulationEvent::GarageSpawned { garage_id, vehicle } = evt {
                    assert!(
                        !cleared_garages.contains(garage_id),
                        "{}: GarageSpawned('{}') emitted AFTER garage '{}' already cleared!",
                        level.id,
                        vehicle.id,
                        garage_id
                    );
                    let v_obb = Obb2D::from_vehicle(vehicle);
                    for (gid, g_obb) in &garage_obbs {
                        assert!(
                            !obb_overlap(&v_obb, g_obb, 0.0),
                            "{}: spawned vehicle '{}' from '{}' overlaps garage '{}' footprint (cleared={})!",
                            level.id,
                            vehicle.id,
                            garage_id,
                            gid,
                            cleared_garages.contains(gid)
                        );
                    }
                }
                if let SimulationEvent::GarageCleared { garage_id } = evt {
                    let prev_garage = state.garages.iter().find(|g| &g.id == garage_id);
                    let expected_last_vid = prev_garage
                        .and_then(|g| g.pending_clear_vehicle_id.as_deref());
                    let dispatched_last_car = expected_last_vid.is_some_and(|lvid| {
                        res.events[..ev_idx].iter().any(|prev| {
                            matches!(
                                prev,
                                SimulationEvent::VehicleDispatched { vehicle_id, .. } if vehicle_id == lvid
                            )
                        })
                    });
                    assert!(
                        dispatched_last_car,
                        "{}: GarageCleared('{}') must fire when its final spawned car ({:?}) is dispatched into a bay!",
                        level.id,
                        garage_id,
                        expected_last_vid
                    );
                    let g_obb = &garage_obbs[garage_id];
                    for v in &res.state.vehicles {
                        assert!(
                            !obb_overlap(&Obb2D::from_vehicle(v), g_obb, 0.0),
                            "{}: after garage '{}' cleared, vehicle '{}' occupies its footprint!",
                            level.id,
                            garage_id,
                            v.id
                        );
                    }
                    cleared_garages.insert(garage_id.clone());
                }
            }

            state = res.state;
        }

        assert_eq!(state.status, GameStatus::Won, "{} replay did not win", level.id);
        assert!(
            state.garages.is_empty(),
            "{} finished with leftover garages: {:?}",
            level.id,
            state.garages
        );
        assert_eq!(
            cleared_garages, expected_garage_ids,
            "{} did not cleanly clear every garage",
            level.id
        );
    }

    println!(
        "Verified {} garage levels ({} campaign, {} daily, {} endless)",
        targets.len(),
        campaign_garage_count,
        daily_garage_count,
        targets.len() - campaign_garage_count - daily_garage_count
    );
}
