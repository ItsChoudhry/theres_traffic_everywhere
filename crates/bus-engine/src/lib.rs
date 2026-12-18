pub mod endless;
pub mod engine;
pub mod obb;
pub mod solver;
pub mod types;
pub mod validator;
pub mod wasm;

pub use endless::{
    generate_daily_level, generate_endless_level, generate_endless_level_with_seed,
};
pub use engine::{apply_action, get_pullable_pin_ids, get_unblocked_vehicle_ids, init_level};
pub use solver::{solve_from_state, solve_level};
pub use types::*;
pub use validator::validate_level;

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_level() -> LevelDefinition {
        LevelDefinition {
            schema_version: 1,
            id: "test-basic".to_string(),
            order: 1,
            title: "Test Basic".to_string(),
            difficulty: Difficulty::Intro,
            grid: GridSize {
                width: 6,
                height: 6,
            },
            bay_count: 4,
            max_extra_bays: 1,
            track_shape: TrackShape::Oval,
            biome_theme: BiomeTheme::City,
            region_theme: None,
            loop_capacity: 8,
            blocked_bays: vec![],
            feeder_gates: vec![],
            gated_passenger_runs: vec![],
            walls: vec![],
            vehicles: vec![
                VehicleDefinition {
                    id: "v1".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Red,
                    x: 1,
                    y: 1,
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
                    id: "v2".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Blue,
                    x: 1,
                    y: 3,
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
            par_moves: Some(2),
        }
    }

    #[test]
    fn basic_dispatch_blocking_and_win() {
        let level = sample_level();
        assert!(validate_level(&level).valid);

        let state = init_level(&level);
        // v2 is blocked by v1 directly ahead of it
        let blocked = apply_action(
            &state,
            &GameAction::DispatchVehicle {
                vehicle_id: "v2".to_string(),
            },
        );
        assert!(!blocked.changed);
        assert!(matches!(
            blocked.events.as_slice(),
            [SimulationEvent::VehicleBlocked {
                reason: BlockReason::Obstacle,
                ..
            }]
        ));

        // Dispatch v1 (Red car): fills immediately with 8 Red passengers (2 squads of 4) and departs
        let step1 = apply_action(
            &state,
            &GameAction::DispatchVehicle {
                vehicle_id: "v1".to_string(),
            },
        );
        assert!(step1.changed);
        assert_eq!(step1.state.boarded_passengers, 8);
        assert!(step1
            .state
            .bays
            .iter()
            .all(|b| matches!(b, BaySlot::Empty)));
        assert_eq!(step1.state.status, GameStatus::Playing);

        // Now v2 is unblocked and wins the level
        let step2 = apply_action(
            &step1.state,
            &GameAction::DispatchVehicle {
                vehicle_id: "v2".to_string(),
            },
        );
        assert!(step2.changed);
        assert_eq!(step2.state.status, GameStatus::Won);
        assert!(step2
            .events
            .iter()
            .any(|e| matches!(e, SimulationEvent::LevelWon { pure_clear: true, .. })));
    }

    #[test]
    fn last_bay_rescue_eliminates_in_time_trap() {
        // Fill 3 of 4 bays with off-color vehicles, then dispatch the matching color into bay 4.
        // Boarding resolves atomically so bay 4 clears immediately and does NOT trigger a false loss.
        let level = LevelDefinition {
            schema_version: 1,
            id: "test-rescue".to_string(),
            order: 1,
            title: "Rescue".to_string(),
            difficulty: Difficulty::Easy,
            grid: GridSize {
                width: 6,
                height: 6,
            },
            bay_count: 4,
            max_extra_bays: 1,
            track_shape: TrackShape::Oval,
            biome_theme: BiomeTheme::City,
            region_theme: None,
            loop_capacity: 8,
            blocked_bays: vec![],
            feeder_gates: vec![],
            gated_passenger_runs: vec![],
            walls: vec![],
            vehicles: vec![
                VehicleDefinition {
                    id: "b1".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Blue,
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
                    id: "g1".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Green,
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
                    id: "y1".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Yellow,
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
                    id: "r1".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Red,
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
                PassengerRun {
                    color: ColorId::Green,
                    count: 8,
                },
                PassengerRun {
                    color: ColorId::Yellow,
                    count: 8,
                },
            ],
            boosters: BoosterBudget::default(),
            par_moves: None,
        };

        let mut s = init_level(&level);
        for id in ["b1", "g1", "y1"] {
            s = apply_action(
                &s,
                &GameAction::DispatchVehicle {
                    vehicle_id: id.to_string(),
                },
            )
            .state;
            assert_eq!(s.status, GameStatus::Playing);
        }

        // Dispatch r1 into the 4th (final) bay -> cascades and wins the entire level!
        let final_res = apply_action(
            &s,
            &GameAction::DispatchVehicle {
                vehicle_id: "r1".to_string(),
            },
        );
        assert_eq!(final_res.state.status, GameStatus::Won);
    }

    #[test]
    fn boarding_tie_breaker_prioritizes_fullest_vehicle() {
        let level = LevelDefinition {
            schema_version: 1,
            id: "test-tiebreak".to_string(),
            order: 1,
            title: "Tie Break".to_string(),
            difficulty: Difficulty::Easy,
            grid: GridSize {
                width: 6,
                height: 6,
            },
            bay_count: 4,
            max_extra_bays: 1,
            track_shape: TrackShape::Oval,
            biome_theme: BiomeTheme::City,
            region_theme: None,
            loop_capacity: 8,
            blocked_bays: vec![],
            feeder_gates: vec![],
            gated_passenger_runs: vec![],
            walls: vec![],
            vehicles: vec![
                VehicleDefinition {
                    id: "van1".to_string(),
                    kind: VehicleKind::Van,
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
                    id: "car1".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Red,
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
                    id: "blue1".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Blue,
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
                PassengerRun {
                    color: ColorId::Red,
                    count: 16,
                },
            ],
            boosters: BoosterBudget::default(),
            par_moves: None,
        };

        let s0 = init_level(&level);
        // Dispatch van1 (16 seats) -> boards 8/16 Red and waits
        let s1 = apply_action(
            &s0,
            &GameAction::DispatchVehicle {
                vehicle_id: "van1".to_string(),
            },
        )
        .state;
        // Dispatch car1 (8 seats, 0/8) -> also waits
        let s2 = apply_action(
            &s1,
            &GameAction::DispatchVehicle {
                vehicle_id: "car1".to_string(),
            },
        )
        .state;
        // Dispatch blue1 -> clears 8 Blue, then 16 Red arrive:
        // van1 (8/16) MUST finish first (taking 8 Red & departing), then car1 takes remaining 8 Red & departs!
        let s3 = apply_action(
            &s2,
            &GameAction::DispatchVehicle {
                vehicle_id: "blue1".to_string(),
            },
        );
        assert_eq!(s3.state.status, GameStatus::Won);

        let departures: Vec<&str> = s3
            .events
            .iter()
            .filter_map(|e| match e {
                SimulationEvent::VehicleDeparted { vehicle_id, .. } => Some(vehicle_id.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(departures, vec!["van1", "blue1", "car1"]);
    }

    #[test]
    fn chained_vehicles_require_clear_paths_and_sufficient_bays() {
        let level = LevelDefinition {
            schema_version: 1,
            id: "test-chain".to_string(),
            order: 1,
            title: "Chain Test".to_string(),
            difficulty: Difficulty::Medium,
            grid: GridSize {
                width: 6,
                height: 6,
            },
            bay_count: 2,
            max_extra_bays: 1,
            track_shape: TrackShape::Oval,
            biome_theme: BiomeTheme::City,
            region_theme: None,
            loop_capacity: 16,
            blocked_bays: vec![],
            feeder_gates: vec![],
            gated_passenger_runs: vec![],
            walls: vec![],
            vehicles: vec![
                VehicleDefinition {
                    id: "c1".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Red,
                    x: 1,
                    y: 0,
                    direction: Direction::N,
                    pose: None,
                    mystery: false,
                    chain_group: Some("pair1".to_string()),
                    ambulance_countdown: None,
                    frozen_departures: 0,
                    bidirectional: false,
                    fogged: false,
                },
                VehicleDefinition {
                    id: "c2".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Blue,
                    x: 1,
                    y: 2,
                    direction: Direction::N,
                    pose: None,
                    mystery: false,
                    chain_group: Some("pair1".to_string()),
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
            par_moves: Some(1),
        };

        assert!(validate_level(&level).valid);
        let s0 = init_level(&level);
        // Tandem convoy c1 (front) + c2 (rear) both facing N should dispatch cleanly in one tap!
        let res = apply_action(
            &s0,
            &GameAction::DispatchVehicle {
                vehicle_id: "c2".to_string(),
            },
        );
        assert!(res.changed);
        assert_eq!(res.state.status, GameStatus::Won);
    }

    #[test]
    fn boulder_blocked_bay_shatters_after_departures() {
        let level = LevelDefinition {
            schema_version: 1,
            id: "test-boulder".to_string(),
            order: 1,
            title: "Boulder Test".to_string(),
            difficulty: Difficulty::Medium,
            grid: GridSize {
                width: 6,
                height: 6,
            },
            bay_count: 3,
            max_extra_bays: 1,
            track_shape: TrackShape::Oval,
            biome_theme: BiomeTheme::City,
            region_theme: None,
            loop_capacity: 8,
            blocked_bays: vec![BlockedBayDefinition {
                bay_index: 2,
                clears_after_departures: 1,
            }],
            feeder_gates: vec![],
            gated_passenger_runs: vec![],
            walls: vec![],
            vehicles: vec![
                VehicleDefinition {
                    id: "r1".to_string(),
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
                    id: "b1".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Blue,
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
            par_moves: Some(2),
        };

        assert!(validate_level(&level).valid);
        let s0 = init_level(&level);
        assert!(matches!(
            s0.bays[2],
            BaySlot::Boulder {
                remaining_departures: 1
            }
        ));

        let res = apply_action(
            &s0,
            &GameAction::DispatchVehicle {
                vehicle_id: "r1".to_string(),
            },
        );
        assert!(matches!(res.state.bays[2], BaySlot::Empty));
        assert!(res
            .events
            .iter()
            .any(|e| matches!(e, SimulationEvent::BoulderShattered { bay_index: 2 })));
    }

    #[test]
    fn garage_spawns_and_mystery_reveals_fairly() {
        let level = LevelDefinition {
            schema_version: 1,
            id: "test-garage-mystery".to_string(),
            order: 1,
            title: "Garage Mystery".to_string(),
            difficulty: Difficulty::Medium,
            grid: GridSize {
                width: 6,
                height: 6,
            },
            bay_count: 4,
            max_extra_bays: 1,
            track_shape: TrackShape::Oval,
            biome_theme: BiomeTheme::City,
            region_theme: None,
            loop_capacity: 8,
            blocked_bays: vec![],
            feeder_gates: vec![],
            gated_passenger_runs: vec![],
            walls: vec![],
            vehicles: vec![
                VehicleDefinition {
                    id: "blocker".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Red,
                    x: 1,
                    y: 1,
                    direction: Direction::E,
                    pose: None,
                    mystery: false,
                    chain_group: None,
                    ambulance_countdown: None,
                    frozen_departures: 0,
                    bidirectional: false,
                    fogged: false,
                },
                VehicleDefinition {
                    id: "hidden".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Green,
                    x: 1,
                    y: 3,
                    direction: Direction::N,
                    pose: None,
                    mystery: true,
                    chain_group: None,
                    ambulance_countdown: None,
                    frozen_departures: 0,
                    bidirectional: false,
                    fogged: false,
                },
            ],
            garages: vec![GarageDefinition {
                id: "g1".to_string(),
                x: 0,
                y: 1,
                exit_direction: Direction::E,
                pose: None,
                wide_group: None,
                queue: vec![GarageVehicleSpec {
                    id: "spawned".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Blue,
                    mystery: false,
                }],
            }],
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
                PassengerRun {
                    color: ColorId::Green,
                    count: 8,
                },
            ],
            boosters: BoosterBudget::default(),
            par_moves: None,
        };

        assert!(validate_level(&level).valid);
        let s0 = init_level(&level);
        // Initially hidden is blocked by blocker, so it starts unrevealed, and garage is blocked by blocker
        let hidden = s0.vehicles.iter().find(|v| v.id == "hidden").unwrap();
        assert!(!hidden.revealed);
        assert_eq!(s0.garages[0].queue.len(), 1);

        // Dispatch blocker -> garage spawns 'spawned' at (1,1)-(2,1) facing E and disappears,
        // while 'hidden' at (1,3) facing N is STILL blocked by 'spawned' at (1,1) so it MUST stay hidden (?)!
        let s1 = apply_action(
            &s0,
            &GameAction::DispatchVehicle {
                vehicle_id: "blocker".to_string(),
            },
        );
        assert!(s1
            .events
            .iter()
            .any(|e| matches!(e, SimulationEvent::GarageSpawned { .. })));
        assert!(s1
            .events
            .iter()
            .any(|e| matches!(e, SimulationEvent::GarageCleared { garage_id } if garage_id == "g1")));
        assert!(s1.state.garages.is_empty(), "Emptied garage must disappear from the board");
        let hidden_after_s1 = s1.state.vehicles.iter().find(|v| v.id == "hidden").unwrap();
        assert!(
            !hidden_after_s1.revealed,
            "Mystery car must NOT reveal while still blocked by 'spawned'"
        );

        // Dispatch 'spawned' -> NOW 'hidden' has a completely clear path to a bay and reveals!
        let s2 = apply_action(
            &s1.state,
            &GameAction::DispatchVehicle {
                vehicle_id: "spawned".to_string(),
            },
        );
        assert!(s2
            .events
            .iter()
            .any(|e| matches!(e, SimulationEvent::MysteryRevealed { vehicle_id, .. } if vehicle_id == "hidden")));

        let solve = solve_level(&level, 5_000);
        assert!(solve.solvable);
        assert_eq!(solve.moves, vec!["blocker", "spawned", "hidden"]);
    }

    #[test]
    fn interior_garage_blocks_until_emptied_and_disappears() {
        let level = LevelDefinition {
            schema_version: 1,
            id: "test-blocking-garage".to_string(),
            order: 1,
            title: "Blocking Lift".to_string(),
            difficulty: Difficulty::Medium,
            grid: GridSize { width: 6, height: 6 },
            bay_count: 3,
            max_extra_bays: 4,
            track_shape: TrackShape::Oval,
            biome_theme: BiomeTheme::City,
            region_theme: None,
            loop_capacity: 24,
            blocked_bays: vec![],
            feeder_gates: vec![],
            gated_passenger_runs: vec![],
            walls: vec![],
            vehicles: vec![
                // Front car blocking interior garage g1 at (2,2) facing E
                VehicleDefinition {
                    id: "front".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Red,
                    x: 3,
                    y: 2,
                    direction: Direction::E,
                    pose: None,
                    mystery: false,
                    chain_group: None,
                    ambulance_countdown: None,
                    frozen_departures: 0,
                    bidirectional: false,
                    fogged: false,
                },
                // Vertical car pointing North straight THROUGH garage (2,2)!
                VehicleDefinition {
                    id: "trapped".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Green,
                    x: 2,
                    y: 3,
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
            garages: vec![GarageDefinition {
                id: "g1".to_string(),
                x: 2,
                y: 2,
                exit_direction: Direction::E,
                pose: None,
                wide_group: None,
                queue: vec![GarageVehicleSpec {
                    id: "g1_a".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Blue,
                    mystery: false,
                }],
            }],
            pull_pins: vec![],
            lift_platforms: vec![],
            clamps: vec![],
            passenger_runs: vec![
                PassengerRun { color: ColorId::Red, count: 8 },
                PassengerRun { color: ColorId::Blue, count: 8 },
                PassengerRun { color: ColorId::Green, count: 8 },
            ],
            boosters: BoosterBudget::default(),
            par_moves: None,
        };

        assert!(validate_level(&level).valid);
        let s0 = init_level(&level);
        // 'trapped' is initially blocked by interior garage g1 at (2,2)!
        let blocked = apply_action(
            &s0,
            &GameAction::DispatchVehicle { vehicle_id: "trapped".to_string() },
        );
        assert!(!blocked.changed);

        // Clear 'front' -> g1 spawns 'g1_a' AND disappears -> 'trapped' is NOW unblocked!
        let s1 = apply_action(
            &s0,
            &GameAction::DispatchVehicle { vehicle_id: "front".to_string() },
        );
        assert!(s1.state.garages.is_empty());
        let s2 = apply_action(
            &s1.state,
            &GameAction::DispatchVehicle { vehicle_id: "trapped".to_string() },
        );
        assert!(s2.changed, "Vehicle behind emptied garage must now be unblocked!");

        let sol = solve_level(&level, 2_000);
        assert!(sol.solvable);
    }

    #[test]
    fn garage_last_car_spawns_like_earlier_cars_before_garage_clears() {
        // 1. Orthogonal 3-car garage: c1, c2 (second-to-last), and c3 (last) must ALL spawn
        //    in the identical exit slot, with GarageSpawned(c3) emitted strictly before GarageCleared.
        let ortho_level = LevelDefinition {
            schema_version: 1,
            id: "test-3car-ortho-garage".to_string(),
            order: 1,
            title: "3-Car Ortho Garage".to_string(),
            difficulty: Difficulty::Medium,
            grid: GridSize { width: 7, height: 6 },
            bay_count: 3,
            max_extra_bays: 4,
            track_shape: TrackShape::Oval,
            biome_theme: BiomeTheme::City,
            region_theme: None,
            loop_capacity: 24,
            blocked_bays: vec![],
            feeder_gates: vec![],
            gated_passenger_runs: vec![],
            walls: vec![],
            vehicles: vec![
                VehicleDefinition {
                    id: "front".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Red,
                    x: 3,
                    y: 2,
                    direction: Direction::E,
                    pose: None,
                    mystery: false,
                    chain_group: None,
                    ambulance_countdown: None,
                    frozen_departures: 0,
                    bidirectional: false,
                    fogged: false,
                },
                VehicleDefinition {
                    id: "behind".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Green,
                    x: 2,
                    y: 3,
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
            garages: vec![GarageDefinition {
                id: "g_ortho".to_string(),
                x: 2,
                y: 2,
                exit_direction: Direction::E,
                pose: None,
                wide_group: None,
                queue: vec![
                    GarageVehicleSpec {
                        id: "c1".to_string(),
                        kind: VehicleKind::Car,
                        color: ColorId::Red,
                        mystery: false,
                    },
                    GarageVehicleSpec {
                        id: "c2".to_string(),
                        kind: VehicleKind::Car,
                        color: ColorId::Blue,
                        mystery: false,
                    },
                    GarageVehicleSpec {
                        id: "c3".to_string(),
                        kind: VehicleKind::Car,
                        color: ColorId::Yellow,
                        mystery: false,
                    },
                ],
            }],
            pull_pins: vec![],
            lift_platforms: vec![],
            clamps: vec![],
            passenger_runs: vec![
                PassengerRun { color: ColorId::Red, count: 16 },
                PassengerRun { color: ColorId::Blue, count: 8 },
                PassengerRun { color: ColorId::Yellow, count: 8 },
                PassengerRun { color: ColorId::Green, count: 8 },
            ],
            boosters: BoosterBudget::default(),
            par_moves: None,
        };

        assert!(validate_level(&ortho_level).valid);
        let s0 = init_level(&ortho_level);

        // Clear blocker -> c1 emerges, garage stays with 2 queued
        let s1 = apply_action(
            &s0,
            &GameAction::DispatchVehicle { vehicle_id: "front".to_string() },
        );
        assert_eq!(s1.state.garages.len(), 1);
        assert_eq!(s1.state.garages[0].queue.len(), 2);
        let c1 = s1.state.vehicles.iter().find(|v| v.id == "c1").unwrap();
        assert_eq!((c1.x, c1.y), (3, 2));

        // Dispatch c1 -> c2 (second-to-last) emerges in identical slot, garage stays with 1 queued
        let s2 = apply_action(
            &s1.state,
            &GameAction::DispatchVehicle { vehicle_id: "c1".to_string() },
        );
        assert_eq!(s2.state.garages.len(), 1);
        assert_eq!(s2.state.garages[0].queue.len(), 1);
        let c2 = s2.state.vehicles.iter().find(|v| v.id == "c2").unwrap();
        assert_eq!((c2.x, c2.y), (3, 2));

        // Dispatch c2 (second-to-last) -> c3 (last) emerges in EXACT SAME exit slot (3,2), NOT (2,2),
        // GarageSpawned(c3) precedes GarageCleared(g_ortho), garage vanishes, and 'behind' unblocks!
        let s3 = apply_action(
            &s2.state,
            &GameAction::DispatchVehicle { vehicle_id: "c2".to_string() },
        );
        let c3 = s3.state.vehicles.iter().find(|v| v.id == "c3").unwrap();
        assert_eq!((c3.x, c3.y), (3, 2), "Last car must emerge into the same exit slot as c2");
        assert!(s3.state.garages.is_empty(), "Emptied garage must clear cleanly");

        let spawn_idx = s3
            .events
            .iter()
            .position(|e| matches!(e, SimulationEvent::GarageSpawned { garage_id, vehicle } if garage_id == "g_ortho" && vehicle.id == "c3"))
            .expect("GarageSpawned for c3 must be emitted");
        let clear_idx = s3
            .events
            .iter()
            .position(|e| matches!(e, SimulationEvent::GarageCleared { garage_id } if garage_id == "g_ortho"))
            .expect("GarageCleared for g_ortho must be emitted");
        assert!(
            spawn_idx < clear_idx,
            "GarageSpawned(c3) must precede GarageCleared(g_ortho)"
        );

        let solve_ortho = solve_level(&ortho_level, 5_000);
        assert!(solve_ortho.solvable, "3-car ortho garage level must remain solvable without lockup");

        // 2. Angled freeform 3-car garage: same invariant on pose-based garages!
        let angled_level = LevelDefinition {
            schema_version: 1,
            id: "test-3car-angled-garage".to_string(),
            order: 2,
            title: "3-Car Angled Garage".to_string(),
            difficulty: Difficulty::Medium,
            grid: GridSize { width: 10, height: 10 },
            bay_count: 3,
            max_extra_bays: 4,
            track_shape: TrackShape::Oval,
            biome_theme: BiomeTheme::Meadow,
            region_theme: None,
            loop_capacity: 24,
            blocked_bays: vec![],
            feeder_gates: vec![],
            gated_passenger_runs: vec![],
            walls: vec![],
            vehicles: vec![VehicleDefinition {
                id: "blocker".to_string(),
                kind: VehicleKind::Car,
                color: ColorId::Red,
                x: 5,
                y: 5,
                direction: Direction::E,
                pose: Some(FreeformPose {
                    x_milli: 5800,
                    y_milli: 5800,
                    angle_deg: 45,
                }),
                mystery: false,
                chain_group: None,
                ambulance_countdown: None,
                frozen_departures: 0,
                bidirectional: false,
                fogged: false,
            }],
            garages: vec![GarageDefinition {
                id: "g_angled".to_string(),
                x: 4,
                y: 4,
                exit_direction: Direction::E,
                pose: Some(FreeformPose {
                    x_milli: 4400,
                    y_milli: 4400,
                    angle_deg: 45,
                }),
                wide_group: None,
                queue: vec![
                    GarageVehicleSpec {
                        id: "a1".to_string(),
                        kind: VehicleKind::Car,
                        color: ColorId::Red,
                        mystery: false,
                    },
                    GarageVehicleSpec {
                        id: "a2".to_string(),
                        kind: VehicleKind::Car,
                        color: ColorId::Blue,
                        mystery: false,
                    },
                    GarageVehicleSpec {
                        id: "a3".to_string(),
                        kind: VehicleKind::Car,
                        color: ColorId::Green,
                        mystery: false,
                    },
                ],
            }],
            pull_pins: vec![],
            lift_platforms: vec![],
            clamps: vec![],
            passenger_runs: vec![
                PassengerRun { color: ColorId::Red, count: 16 },
                PassengerRun { color: ColorId::Blue, count: 8 },
                PassengerRun { color: ColorId::Green, count: 8 },
            ],
            boosters: BoosterBudget::default(),
            par_moves: None,
        };

        assert!(validate_level(&angled_level).valid);
        let a0 = init_level(&angled_level);
        let a1 = apply_action(
            &a0,
            &GameAction::DispatchVehicle { vehicle_id: "blocker".to_string() },
        );
        let a2 = apply_action(
            &a1.state,
            &GameAction::DispatchVehicle { vehicle_id: "a1".to_string() },
        );
        let a2_pose = a2.state.vehicles.iter().find(|v| v.id == "a2").unwrap().pose;
        let a3 = apply_action(
            &a2.state,
            &GameAction::DispatchVehicle { vehicle_id: "a2".to_string() },
        );
        let a3_pose = a3.state.vehicles.iter().find(|v| v.id == "a3").unwrap().pose;
        assert_eq!(a3_pose, a2_pose, "Angled last car must spawn at exact same pose as a2");
        assert!(a3.state.garages.is_empty());

        let solve_angled = solve_level(&angled_level, 5_000);
        assert!(solve_angled.solvable, "Angled 3-car garage level must remain solvable without lockup");
    }

    #[test]
    fn extra_bay_and_sort_queue_can_rescue_deadlock() {
        let level = LevelDefinition {
            schema_version: 1,
            id: "test-boosters".to_string(),
            order: 1,
            title: "Boosters".to_string(),
            difficulty: Difficulty::Easy,
            grid: GridSize {
                width: 6,
                height: 6,
            },
            bay_count: 1,
            max_extra_bays: 1,
            track_shape: TrackShape::Oval,
            biome_theme: BiomeTheme::City,
            region_theme: None,
            loop_capacity: 8,
            blocked_bays: vec![],
            feeder_gates: vec![],
            gated_passenger_runs: vec![],
            walls: vec![],
            vehicles: vec![
                VehicleDefinition {
                    id: "b1".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Blue,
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
                    id: "r1".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Red,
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
        };

        let s0 = init_level(&level);
        // Dispatch wrong color into the sole bay -> BaysFull loss
        let after_bay1 = apply_action(
            &s0,
            &GameAction::DispatchVehicle {
                vehicle_id: "b1".to_string(),
            },
        )
        .state;
        assert_eq!(after_bay1.status, GameStatus::Lost);
        assert_eq!(after_bay1.loss_reason, Some(LossReason::BaysFull));

        // Lifting r1 into the Gold VIP bay clears Red AND cascades to clear Blue in Bay 0 -> Win!
        let rescued_vip = apply_action(
            &after_bay1,
            &GameAction::UseVipLift {
                vehicle_id: "r1".to_string(),
            },
        );
        assert!(rescued_vip.changed);
        assert_eq!(rescued_vip.state.status, GameStatus::Won);

        // Or Sort Queue pulls Blue passengers ahead so Bay 0 clears immediately!
        let rescued_sort = apply_action(&after_bay1, &GameAction::UseSortQueue);
        assert!(rescued_sort.changed);
        assert_eq!(rescued_sort.state.status, GameStatus::Playing);
        assert!(matches!(rescued_sort.state.bays[0], BaySlot::Empty));
    }

    #[test]
    fn shuffle_preserves_color_capacity_conservation() {
        let level = sample_level();
        let s0 = init_level(&level);
        let shuffled = apply_action(&s0, &GameAction::UseShuffle { seed: 42 });
        assert!(shuffled.changed);
        assert!(shuffled
            .events
            .iter()
            .any(|e| matches!(e, SimulationEvent::LotShuffled { swapped_count } if *swapped_count > 0)));
        // Exact same seats per color preserved: 1 Red car (8) + 1 Blue car (8)
        let red_seats: u16 = shuffled
            .state
            .vehicles
            .iter()
            .filter(|v| v.color == ColorId::Red)
            .map(|v| v.capacity)
            .sum();
        let blue_seats: u16 = shuffled
            .state
            .vehicles
            .iter()
            .filter(|v| v.color == ColorId::Blue)
            .map(|v| v.capacity)
            .sum();
        assert_eq!(red_seats, 8);
        assert_eq!(blue_seats, 8);
    }

    #[test]
    fn active_loop_allows_any_visible_color_while_feeder_waits() {
        // Loop holds 16 passengers: 8 Red + 8 Blue both circulating simultaneously on the active loop!
        // 8 Green passengers wait in the incoming feeder queue.
        let level = LevelDefinition {
            schema_version: 1,
            id: "test-loop".to_string(),
            order: 1,
            title: "Active Loop".to_string(),
            difficulty: Difficulty::Intro,
            grid: GridSize {
                width: 6,
                height: 6,
            },
            bay_count: 7,
            max_extra_bays: 0,
            track_shape: TrackShape::Oval,
            biome_theme: BiomeTheme::City,
            region_theme: None,
            loop_capacity: 16,
            blocked_bays: vec![],
            feeder_gates: vec![],
            gated_passenger_runs: vec![],
            walls: vec![],
            vehicles: vec![
                VehicleDefinition {
                    id: "r1".to_string(),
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
                    id: "b1".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Blue,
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
                    id: "g1".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Green,
                    x: 4,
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
                PassengerRun {
                    color: ColorId::Green,
                    count: 8,
                },
            ],
            boosters: BoosterBudget::default(),
            par_moves: None,
        };

        let s0 = init_level(&level);
        assert_eq!(s0.active_loop.len(), 16);
        assert_eq!(s0.feeder_queue.len(), 8);

        // 1. Dispatch Green FIRST (still in feeder, NOT on active loop) -> parks waiting at 0/8!
        let s1 = apply_action(
            &s0,
            &GameAction::DispatchVehicle {
                vehicle_id: "g1".to_string(),
            },
        )
        .state;
        assert_eq!(s1.boarded_passengers, 0);
        assert!(matches!(s1.bays[0], BaySlot::Occupied { .. }));

        // 2. Dispatch Blue NEXT (even though Red is at index 0, Blue IS on the active loop!)
        // Blue immediately boards all 8 Blue, pulls all 8 Green from feeder onto the active loop,
        // which IMMEDIATELY triggers Green in Bay 0 to board & depart in a chain reaction!
        let s2 = apply_action(
            &s1,
            &GameAction::DispatchVehicle {
                vehicle_id: "b1".to_string(),
            },
        );
        assert_eq!(s2.state.boarded_passengers, 16);
        assert!(s2.state.feeder_queue.is_empty());
        assert_eq!(s2.state.active_loop.len(), 8); // Only 8 Red left on loop!
        assert!(s2
            .state
            .bays
            .iter()
            .all(|b| matches!(b, BaySlot::Empty)));
    }

    #[test]
    fn validator_catches_conservation_and_overlap_errors() {
        let mut bad = sample_level();
        bad.passenger_runs[0].count = 3; // breaks conservation (4 seats vs 3 pax)
        let rep = validate_level(&bad);
        assert!(!rep.valid);
        assert!(rep.errors.iter().any(|e| e.contains("Conservation mismatch")));
    }

    #[test]
    fn freeform_diagonal_obb_blocking_bump_distance_and_solve() {
        // Two 45°-angled cars along the same NE diagonal line (-45° == 315°),
        // spaced 3.2 cell units apart so the rear car has exact clear bumper distance > 1.0 cell
        // before bumping into the front car!
        let level = LevelDefinition {
            schema_version: 1,
            id: "test-diag".to_string(),
            order: 21,
            title: "Diagonal OBB Test".to_string(),
            difficulty: Difficulty::Hard,
            grid: GridSize {
                width: 8,
                height: 8,
            },
            bay_count: 4,
            max_extra_bays: 3,
            track_shape: TrackShape::Heart,
            biome_theme: BiomeTheme::City,
            region_theme: None,
            loop_capacity: 16,
            blocked_bays: vec![],
            feeder_gates: vec![],
            gated_passenger_runs: vec![],
            walls: vec![],
            vehicles: vec![
                VehicleDefinition {
                    id: "front".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Red,
                    x: 4,
                    y: 2,
                    direction: Direction::N,
                    pose: Some(FreeformPose {
                        x_milli: 5200,
                        y_milli: 2800,
                        angle_deg: 315, // NE (+0.707, -0.707)
                    }),
                    mystery: false,
                    chain_group: None,
                    ambulance_countdown: None,
                    frozen_departures: 0,
                    bidirectional: false,
                    fogged: false,
                },
                VehicleDefinition {
                    id: "rear".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Blue,
                    x: 2,
                    y: 4,
                    direction: Direction::N,
                    pose: Some(FreeformPose {
                        x_milli: 2937, // 5200 - 3200 * 0.7071
                        y_milli: 5063, // 2800 + 3200 * 0.7071
                        angle_deg: 315,
                    }),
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
            par_moves: Some(2),
        };

        let rep = validate_level(&level);
        assert!(rep.valid, "Expected valid diagonal level: {:?}", rep.errors);

        let st = init_level(&level);
        // Rear diagonal car is blocked by front car with exact ~1.56 cell travel distance (3.2 - 1.64)!
        let blocked = apply_action(
            &st,
            &GameAction::DispatchVehicle {
                vehicle_id: "rear".to_string(),
            },
        );
        assert!(!blocked.changed);
        match blocked.events.as_slice() {
            [SimulationEvent::VehicleBlocked {
                vehicle_id,
                blocked_by_vehicle_id,
                clear_distance_milli,
                reason: BlockReason::Obstacle,
                ..
            }] => {
                assert_eq!(vehicle_id, "rear");
                assert_eq!(blocked_by_vehicle_id.as_deref(), Some("front"));
                let dist = clear_distance_milli.expect("clear distance should be computed");
                assert!(
                    (1450..=1650).contains(&dist),
                    "Expected ~1560 milliunits clear distance, got {dist}"
                );
            }
            other => panic!("Unexpected blocked events: {other:?}"),
        }

        // Solver solves the diagonal board in 2 moves
        let sol = solve_level(&level, 1000);
        assert!(sol.solvable);
        assert_eq!(sol.moves, vec!["front".to_string(), "rear".to_string()]);
    }

    #[test]
    fn validator_catches_freeform_angled_overlap() {
        let level = LevelDefinition {
            schema_version: 1,
            id: "test-diag-overlap".to_string(),
            order: 21,
            title: "Overlap Test".to_string(),
            difficulty: Difficulty::Hard,
            grid: GridSize {
                width: 8,
                height: 8,
            },
            bay_count: 4,
            max_extra_bays: 3,
            track_shape: TrackShape::Oval,
            biome_theme: BiomeTheme::City,
            region_theme: None,
            loop_capacity: 16,
            blocked_bays: vec![],
            feeder_gates: vec![],
            gated_passenger_runs: vec![],
            walls: vec![],
            vehicles: vec![
                VehicleDefinition {
                    id: "a".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Red,
                    x: 4,
                    y: 4,
                    direction: Direction::N,
                    pose: Some(FreeformPose {
                        x_milli: 4000,
                        y_milli: 4000,
                        angle_deg: 45,
                    }),
                    mystery: false,
                    chain_group: None,
                    ambulance_countdown: None,
                    frozen_departures: 0,
                    bidirectional: false,
                    fogged: false,
                },
                VehicleDefinition {
                    id: "b".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Blue,
                    x: 4,
                    y: 4,
                    direction: Direction::E,
                    pose: Some(FreeformPose {
                        x_milli: 4200,
                        y_milli: 4100,
                        angle_deg: 135,
                    }),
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
        };
        let rep = validate_level(&level);
        assert!(!rep.valid);
        assert!(rep.errors.iter().any(|e| e.contains("overlaps")));
    }

    #[test]
    fn ambulance_countdown_ticks_saves_and_expires_cleanly() {
        let level = LevelDefinition {
            schema_version: 1,
            id: "test-ambulance".to_string(),
            order: 26,
            title: "Ambulance Test".to_string(),
            difficulty: Difficulty::Hard,
            grid: GridSize { width: 6, height: 6 },
            bay_count: 4,
            max_extra_bays: 3,
            track_shape: TrackShape::Oval,
            biome_theme: BiomeTheme::Meadow,
            region_theme: None,
            loop_capacity: 24,
            blocked_bays: vec![],
            feeder_gates: vec![],
            gated_passenger_runs: vec![],
            walls: vec![],
            vehicles: vec![
                VehicleDefinition {
                    id: "blocker".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Red,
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
                    id: "amb1".to_string(),
                    kind: VehicleKind::Ambulance,
                    color: ColorId::Medic,
                    x: 1,
                    y: 2,
                    direction: Direction::N,
                    pose: None,
                    mystery: false,
                    chain_group: None,
                    ambulance_countdown: Some(2), // Must clear blocker (turn 1) then dispatch amb1 (turn 2)!
                    frozen_departures: 0,
                    bidirectional: false,
                    fogged: false,
                },
                VehicleDefinition {
                    id: "decoy".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Blue,
                    x: 4,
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
                PassengerRun { color: ColorId::Red, count: 8 },
                PassengerRun { color: ColorId::Medic, count: 8 },
                PassengerRun { color: ColorId::Blue, count: 8 },
            ],
            boosters: BoosterBudget::default(),
            par_moves: None,
        };

        assert!(validate_level(&level).valid);
        let s0 = init_level(&level);

        // Wasting 2 turns on decoy + blocker expires amb1 before it can be dispatched!
        let bad1 = apply_action(&s0, &GameAction::DispatchVehicle { vehicle_id: "decoy".into() }).state;
        assert_eq!(bad1.vehicles.iter().find(|v| v.id == "amb1").unwrap().ambulance_countdown, Some(1));
        let bad2 = apply_action(&bad1, &GameAction::DispatchVehicle { vehicle_id: "blocker".into() }).state;
        assert_eq!(bad2.status, GameStatus::Lost);
        assert_eq!(bad2.loss_reason, Some(LossReason::AmbulanceExpired));

        // Solver finds the winning urgent order (blocker -> amb1 -> decoy)!
        let sol = solve_level(&level, 2000);
        assert!(sol.solvable);
        assert_eq!(sol.moves[0], "blocker");
        assert_eq!(sol.moves[1], "amb1");
    }

    #[test]
    fn limo_frozen_ice_and_feeder_boom_gate_mechanics() {
        let level = LevelDefinition {
            schema_version: 1,
            id: "test-limo-ice-gate".to_string(),
            order: 38,
            title: "Limo Ice Gate".to_string(),
            difficulty: Difficulty::Hard,
            grid: GridSize { width: 8, height: 6 },
            bay_count: 4,
            max_extra_bays: 3,
            track_shape: TrackShape::Capsule,
            biome_theme: BiomeTheme::Sunset,
            region_theme: None,
            loop_capacity: 32,
            blocked_bays: vec![],
            feeder_gates: vec![FeederGateDefinition {
                arm: FeederArm::Right,
                unlock_after_boarded: 8,
            }],
            gated_passenger_runs: vec![PassengerRun {
                color: ColorId::Vip,
                count: 24,
            }],
            walls: vec![],
            vehicles: vec![
                VehicleDefinition {
                    id: "car1".to_string(),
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
                    id: "limo1".to_string(),
                    kind: VehicleKind::Limo,
                    color: ColorId::Vip,
                    x: 2,
                    y: 2,
                    direction: Direction::E,
                    pose: None,
                    mystery: false,
                    chain_group: None,
                    ambulance_countdown: None,
                    frozen_departures: 1, // Thaws after car1 departs!
                    bidirectional: false,
                    fogged: false,
                },
            ],
            garages: vec![],
            pull_pins: vec![],
            lift_platforms: vec![],
            clamps: vec![],
            passenger_runs: vec![PassengerRun {
                color: ColorId::Red,
                count: 8,
            }],
            boosters: BoosterBudget::default(),
            par_moves: Some(2),
        };

        assert!(validate_level(&level).valid);
        let s0 = init_level(&level);
        assert_eq!(s0.gated_passengers.len(), 24);
        assert!(!s0.feeder_gates[0].unlocked);

        // Frozen limo cannot be tapped before thawing!
        let frozen_tap = apply_action(&s0, &GameAction::DispatchVehicle { vehicle_id: "limo1".into() });
        assert!(!frozen_tap.changed);
        assert!(matches!(
            frozen_tap.events.as_slice(),
            [SimulationEvent::VehicleBlocked { reason: BlockReason::Frozen, .. }]
        ));

        // Dispatch car1 -> boards 8 Red -> opens Right boom gate (releasing 24 VIP suit guys!) & thaws limo1!
        let step1 = apply_action(&s0, &GameAction::DispatchVehicle { vehicle_id: "car1".into() });
        assert!(step1.changed);
        assert!(step1.state.feeder_gates[0].unlocked);
        assert!(step1.state.gated_passengers.is_empty());
        assert_eq!(step1.state.vehicles[0].frozen_departures, 0);

        // Dispatch 4-cell stretch limo -> boards all 24 suit guys & wins!
        let step2 = apply_action(&step1.state, &GameAction::DispatchVehicle { vehicle_id: "limo1".into() });
        assert_eq!(step2.state.status, GameStatus::Won);
        assert_eq!(step2.state.boarded_passengers, 32);
    }

    #[test]
    fn serde_round_trip_region_themes_and_track_shapes() {
        let region_cases = [
            (RegionTheme::EastAsia, "\"east_asia\""),
            (RegionTheme::SouthAsia, "\"south_asia\""),
            (RegionTheme::MiddleEast, "\"middle_east\""),
            (RegionTheme::Africa, "\"africa\""),
            (RegionTheme::LatinAmerica, "\"latin_america\""),
            (RegionTheme::America, "\"america\""),
        ];
        for (variant, expected_json) in region_cases {
            let serialized = serde_json::to_string(&variant).expect("serialize RegionTheme");
            assert_eq!(serialized, expected_json);
            let deserialized: RegionTheme =
                serde_json::from_str(&serialized).expect("deserialize RegionTheme");
            assert_eq!(deserialized, variant);
        }

        let shape_cases = [
            (TrackShape::Oval, "\"oval\""),
            (TrackShape::Capsule, "\"capsule\""),
            (TrackShape::Heart, "\"heart\""),
            (TrackShape::Arch, "\"arch\""),
            (TrackShape::Kidney, "\"kidney\""),
            (TrackShape::Clover, "\"clover\""),
            (TrackShape::Diamond, "\"diamond\""),
            (TrackShape::Bowtie, "\"bowtie\""),
            (TrackShape::Crown, "\"crown\""),
            (TrackShape::Wave, "\"wave\""),
        ];
        for (variant, expected_json) in shape_cases {
            let serialized = serde_json::to_string(&variant).expect("serialize TrackShape");
            assert_eq!(serialized, expected_json);
            let deserialized: TrackShape =
                serde_json::from_str(&serialized).expect("deserialize TrackShape");
            assert_eq!(deserialized, variant);
        }

        let mut level = sample_level();
        level.region_theme = Some(RegionTheme::LatinAmerica);
        level.track_shape = TrackShape::Crown;
        let level_json = serde_json::to_string(&level).expect("serialize LevelDefinition");
        let parsed_level: LevelDefinition =
            serde_json::from_str(&level_json).expect("deserialize LevelDefinition");
        assert_eq!(parsed_level.region_theme, Some(RegionTheme::LatinAmerica));
        assert_eq!(parsed_level.track_shape, TrackShape::Crown);

        let state = init_level(&parsed_level);
        assert_eq!(state.region_theme, Some(RegionTheme::LatinAmerica));
        let state_json = serde_json::to_string(&state).expect("serialize GameState");
        let parsed_state: GameState =
            serde_json::from_str(&state_json).expect("deserialize GameState");
        assert_eq!(parsed_state.region_theme, Some(RegionTheme::LatinAmerica));
    }

    #[test]
    fn endless_generator_101_to_130_valid_solvable_and_deterministic() {
        use std::collections::HashSet;
        use std::time::Instant;

        assert_eq!(generate_endless_level(101), generate_endless_level(101));

        let mut seen_regions = HashSet::new();
        let mut seen_shapes = HashSet::new();
        let mut gen_ms_total = 0.0;

        for order in 101..=130u32 {
            let t0 = Instant::now();
            let lvl = generate_endless_level(order);
            gen_ms_total += t0.elapsed().as_secs_f64() * 1000.0;

            assert_eq!(lvl.id, format!("level-{}", order));
            assert_eq!(lvl.order as u32, order);
            assert!(lvl.bay_count <= 5, "order {order} bay_count > 5");
            assert_eq!(
                lvl.bay_count + lvl.max_extra_bays,
                7,
                "order {order} bay_count + max_extra_bays != 7"
            );

            let total_vehicles =
                lvl.vehicles.len() + lvl.garages.iter().map(|g| g.queue.len()).sum::<usize>();
            assert!(
                (36..=54).contains(&total_vehicles),
                "order {order} total_vehicles={total_vehicles} outside 36..=54"
            );

            let main_pax: usize = lvl.passenger_runs.iter().map(|r| r.count as usize).sum();
            let target_loop_cap: usize = match lvl.track_shape {
                TrackShape::Oval => 104,
                _ => 136,
            };
            let expected_loop_cap = (target_loop_cap.min(main_pax).max(32) / 4) * 4;
            assert_eq!(
                lvl.loop_capacity, expected_loop_cap,
                "endless {order} ({:?}) loop_capacity mismatch",
                lvl.track_shape
            );

            assert_eq!(
                lvl.boosters.extra_bay as usize, lvl.max_extra_bays,
                "endless {order} must grant extra_bay == max_extra_bays"
            );
            let s0 = init_level(&lvl);
            let unlock = apply_action(&s0, &GameAction::UseExtraBay);
            assert!(unlock.changed, "endless {order} must allow unlocking an extra bay");
            assert_eq!(unlock.state.bays.len(), lvl.bay_count + 1);

            let report = validate_level(&lvl);
            assert!(
                report.valid,
                "order {order} failed validation: {:?}",
                report.errors
            );

            let solve = solve_level(&lvl, 25_000);
            assert!(
                solve.solvable,
                "order {order} not solvable (explored {} states)",
                solve.explored_states
            );

            if let Some(r) = lvl.region_theme {
                seen_regions.insert(r);
            }
            seen_shapes.insert(format!("{:?}", lvl.track_shape));
        }

        let avg_ms = gen_ms_total / 30.0;
        println!("Endless 101..=130 avg generation time: {avg_ms:.2}ms");
        assert_eq!(seen_regions.len(), 6, "expected all 6 regions across 101..=130");
        assert_eq!(seen_shapes.len(), 10, "expected all 10 track shapes across 101..=130");
        assert!(
            avg_ms < 150.0,
            "average endless generation took {avg_ms:.2}ms (expected < 150ms)"
        );
    }

    #[test]
    fn endless_random_seed_varies_region_and_layout_and_stays_solvable() {
        use std::collections::HashSet;

        let mut regions = HashSet::new();
        let mut shapes = HashSet::new();
        for seed in [11u64, 42, 1337, 9001, 65537, 314159, 271828, 8675309, 424242, 999999] {
            let lvl = generate_endless_level_with_seed(101, seed);
            assert_eq!(lvl.id, "level-101");
            assert_eq!(lvl.order, 101);
            assert!(validate_level(&lvl).valid, "seed {seed} failed validation");
            assert!(
                solve_level(&lvl, 25_000).solvable,
                "seed {seed} failed solvability"
            );
            if let Some(r) = lvl.region_theme {
                regions.insert(r);
            }
            shapes.insert(format!("{:?}", lvl.track_shape));
        }
        assert!(
            regions.len() >= 3,
            "expected random seeds on level 101 to roll multiple regions, got {}",
            regions.len()
        );
        assert!(
            shapes.len() >= 3,
            "expected random seeds on level 101 to roll multiple track shapes, got {}",
            shapes.len()
        );
    }

    #[test]
    fn daily_challenge_generator_is_globally_deterministic_and_solvable() {
        use std::collections::HashSet;

        assert_eq!(generate_daily_level(20261216), generate_daily_level(20261216));

        let mut seen_regions = HashSet::new();
        let mut seen_shapes = HashSet::new();
        for day in 1..=14u32 {
            let ymd = 20261200 + day;
            let lvl = generate_daily_level(ymd);
            assert_eq!(lvl.id, format!("daily-2026-12-{day:02}"));
            assert_eq!(lvl.order, 0);
            let main_pax: usize = lvl.passenger_runs.iter().map(|r| r.count as usize).sum();
            let target_loop_cap: usize = match lvl.track_shape {
                TrackShape::Oval => 104,
                _ => 136,
            };
            let expected_loop_cap = (target_loop_cap.min(main_pax).max(32) / 4) * 4;
            assert_eq!(
                lvl.loop_capacity, expected_loop_cap,
                "daily {ymd} ({:?}) loop_capacity mismatch",
                lvl.track_shape
            );
            assert_eq!(
                lvl.boosters.extra_bay as usize, lvl.max_extra_bays,
                "daily {ymd} must grant extra_bay == max_extra_bays"
            );
            assert!(validate_level(&lvl).valid, "daily {ymd} failed validation");
            assert!(
                solve_level(&lvl, 25_000).solvable,
                "daily {ymd} failed solvability"
            );
            if let Some(r) = lvl.region_theme {
                seen_regions.insert(r);
            }
            seen_shapes.insert(format!("{:?}", lvl.track_shape));
        }
        assert!(seen_regions.len() >= 4, "expected daily challenges to span regions");
        assert!(seen_shapes.len() >= 4, "expected daily challenges to span track shapes");
    }

    #[test]
    fn validator_rejects_perpendicular_garage_blocker() {
        let level = LevelDefinition {
            schema_version: 1,
            id: "test-blocked-garage-ortho".to_string(),
            order: 1,
            title: "Blocked Garage".to_string(),
            difficulty: Difficulty::Easy,
            grid: GridSize { width: 7, height: 6 },
            bay_count: 3,
            max_extra_bays: 4,
            track_shape: TrackShape::Oval,
            biome_theme: BiomeTheme::City,
            region_theme: None,
            loop_capacity: 16,
            blocked_bays: vec![],
            feeder_gates: vec![],
            gated_passenger_runs: vec![],
            walls: vec![],
            vehicles: vec![VehicleDefinition {
                id: "sideways".to_string(),
                kind: VehicleKind::Car,
                color: ColorId::Red,
                x: 3,
                y: 2,
                direction: Direction::S,
                pose: None,
                mystery: false,
                chain_group: None,
                ambulance_countdown: None,
                frozen_departures: 0,
                bidirectional: false,
                fogged: false,
            }],
            garages: vec![GarageDefinition {
                id: "g1".to_string(),
                x: 2,
                y: 2,
                exit_direction: Direction::E,
                pose: None,
                wide_group: None,
                queue: vec![GarageVehicleSpec {
                    id: "g1_a".to_string(),
                    kind: VehicleKind::Car,
                    color: ColorId::Blue,
                    mystery: false,
                }],
            }],
            pull_pins: vec![],
            lift_platforms: vec![],
            clamps: vec![],
            passenger_runs: vec![
                PassengerRun { color: ColorId::Red, count: 8 },
                PassengerRun { color: ColorId::Blue, count: 8 },
            ],
            boosters: BoosterBudget::default(),
            par_moves: None,
        };
        let report = validate_level(&level);
        assert!(!report.valid, "Expected perpendicular garage blocker to be rejected");
        assert!(
            report.errors.iter().any(|e| e.contains("non-aligned")),
            "Expected non-aligned error, got {:?}",
            report.errors
        );
    }

    #[test]
    fn strict_swept_obb_blocks_near_miss_grazing() {
        use crate::obb::{swept_obb_hit_distance, Obb2D};
        // Two parallel cars separated by 0.805 (0.005 gap past nominal hw=0.40+0.40=0.80) MUST block
        let mover = Obb2D::from_pose(1.0, 2.0, 0, VehicleKind::Car);
        let grazer = Obb2D::from_pose(4.0, 2.805, 0, VehicleKind::Car);
        assert!(
            swept_obb_hit_distance(&mover, &grazer).is_some(),
            "Near-miss grazing vehicle (0.005 past nominal OBB) must block"
        );
        // Two parallel coaches in adjacent 1.0-cell grid lanes (0.43+0.43=0.86, +0.015=0.875 < 1.0) MUST clear
        let coach_a = Obb2D::from_pose(2.0, 2.0, 0, VehicleKind::Coach);
        let coach_b = Obb2D::from_pose(6.0, 3.0, 0, VehicleKind::Coach);
        assert!(
            swept_obb_hit_distance(&coach_a, &coach_b).is_none(),
            "Adjacent-lane coaches (1.0 cell apart) must clear without snagging"
        );
    }

    fn make_test_vehicle(
        id: &str,
        kind: VehicleKind,
        color: ColorId,
        x: u8,
        y: u8,
        direction: Direction,
    ) -> VehicleDefinition {
        VehicleDefinition {
            id: id.to_string(),
            kind,
            color,
            x,
            y,
            direction,
            pose: None,
            mystery: false,
            chain_group: None,
            ambulance_countdown: None,
            frozen_departures: 0,
            bidirectional: false,
            fogged: false,
        }
    }

    fn make_test_level(id: &str, bay_count: usize, grid_w: u8, grid_h: u8) -> LevelDefinition {
        LevelDefinition {
            schema_version: 1,
            id: id.to_string(),
            order: 201,
            title: id.to_string(),
            difficulty: Difficulty::Medium,
            grid: GridSize {
                width: grid_w,
                height: grid_h,
            },
            bay_count,
            max_extra_bays: 2,
            track_shape: TrackShape::Oval,
            biome_theme: BiomeTheme::City,
            region_theme: None,
            loop_capacity: 24,
            blocked_bays: vec![],
            feeder_gates: vec![],
            gated_passenger_runs: vec![],
            walls: vec![],
            vehicles: vec![],
            garages: vec![],
            pull_pins: vec![],
            lift_platforms: vec![],
            clamps: vec![],
            passenger_runs: vec![],
            boosters: BoosterBudget::default(),
            par_moves: None,
        }
    }

    #[test]
    fn extra_colors_brown_navy_lavender_board_correctly() {
        let mut level = make_test_level("test-extra-colors", 4, 6, 6);
        level.vehicles = vec![
            make_test_vehicle("br", VehicleKind::Car, ColorId::Brown, 0, 0, Direction::N),
            make_test_vehicle("nv", VehicleKind::Car, ColorId::Navy, 1, 0, Direction::N),
            make_test_vehicle("lv", VehicleKind::Car, ColorId::Lavender, 2, 0, Direction::N),
        ];
        level.passenger_runs = vec![
            PassengerRun { color: ColorId::Brown, count: 8 },
            PassengerRun { color: ColorId::Navy, count: 8 },
            PassengerRun { color: ColorId::Lavender, count: 8 },
        ];
        // Verify camelCase JSON contract for the 3 new colors
        let json = serde_json::to_string(&level).unwrap();
        assert!(json.contains("\"brown\""));
        assert!(json.contains("\"navy\""));
        assert!(json.contains("\"lavender\""));
        let roundtrip: LevelDefinition = serde_json::from_str(&json).unwrap();
        assert_eq!(roundtrip, level);

        let report = validate_level(&level);
        assert!(report.valid, "{:?}", report.errors);

        let mut s = init_level(&level);
        for id in ["br", "nv", "lv"] {
            let res = apply_action(&s, &GameAction::DispatchVehicle { vehicle_id: id.into() });
            assert!(res.changed);
            s = res.state;
        }
        assert_eq!(s.status, GameStatus::Won);
        assert_eq!(s.boarded_passengers, 24);
    }

    #[test]
    fn bidirectional_vehicle_exits_reverse_when_forward_blocked() {
        let mut level = make_test_level("test-bidir", 4, 6, 6);
        level.walls = vec![GridPoint { x: 2, y: 0 }];
        let mut v = make_test_vehicle("bi", VehicleKind::Car, ColorId::Red, 2, 1, Direction::N);
        v.bidirectional = true;
        level.vehicles = vec![v];
        level.passenger_runs = vec![PassengerRun { color: ColorId::Red, count: 8 }];

        assert!(validate_level(&level).valid);
        let s0 = init_level(&level);
        assert_eq!(get_unblocked_vehicle_ids(&s0), vec!["bi"]);

        // Dispatching succeeds via reverse (South) since North is blocked by wall at (2,0)
        let res = apply_action(&s0, &GameAction::DispatchVehicle { vehicle_id: "bi".into() });
        assert!(res.changed);
        assert_eq!(res.state.status, GameStatus::Won);

        // Now verify it blocks when BOTH ends are walled off
        level.walls.push(GridPoint { x: 2, y: 5 });
        let s_trapped = init_level(&level);
        assert_eq!(s_trapped.status, GameStatus::Lost);
        assert_eq!(s_trapped.loss_reason, Some(LossReason::GridDeadlock));
    }

    #[test]
    fn pull_pin_blocks_until_pulled_and_unlocks_vehicle() {
        let mut level = make_test_level("test-pull-pin", 4, 6, 6);
        // Car at (2, 2)-(2, 3) facing North (center 2.5, 3.0)
        level.vehicles = vec![make_test_vehicle(
            "c1",
            VehicleKind::Car,
            ColorId::Blue,
            2,
            2,
            Direction::N,
        )];
        // Horizontal pin spanning across y = 1.5, x in [1.0, 4.0], pull ring pointing East (0 deg)
        level.pull_pins = vec![PullPinDefinition {
            id: "p1".to_string(),
            pose: FreeformPose {
                x_milli: 2500,
                y_milli: 1500,
                angle_deg: 0,
            },
            length_milli: 3000,
        }];
        level.passenger_runs = vec![PassengerRun { color: ColorId::Blue, count: 8 }];

        let report = validate_level(&level);
        assert!(report.valid, "{:?}", report.errors);

        let s0 = init_level(&level);
        assert_eq!(s0.status, GameStatus::Playing);
        assert!(get_unblocked_vehicle_ids(&s0).is_empty());
        assert_eq!(get_pullable_pin_ids(&s0), vec!["p1"]);

        // Dispatching c1 while pin is in place fails
        let blocked = apply_action(&s0, &GameAction::DispatchVehicle { vehicle_id: "c1".into() });
        assert!(!blocked.changed);
        assert!(matches!(
            blocked.events.as_slice(),
            [SimulationEvent::VehicleBlocked { reason: BlockReason::Obstacle, .. }]
        ));

        // Pull pin p1 -> PinPulled emitted, c1 is now unblocked
        let pulled = apply_action(&s0, &GameAction::PullPin { pin_id: "p1".into() });
        assert!(pulled.changed);
        assert!(pulled.state.pull_pins.is_empty());
        assert!(pulled
            .events
            .iter()
            .any(|e| matches!(e, SimulationEvent::PinPulled { pin_id } if pin_id == "p1")));
        assert_eq!(get_unblocked_vehicle_ids(&pulled.state), vec!["c1"]);

        // Solver finds ["pin:p1", "c1"]
        let sol = solve_level(&level, 1_000);
        assert!(sol.solvable);
        assert_eq!(sol.moves, vec!["pin:p1", "c1"]);

        // Also test PinBlocked when a wall sits along the pin's pull ray
        level.walls = vec![GridPoint { x: 5, y: 1 }];
        let s_blocked_pin = init_level(&level);
        let mut s_play = s_blocked_pin.clone();
        s_play.status = GameStatus::Playing;
        let pin_res = apply_action(&s_play, &GameAction::PullPin { pin_id: "p1".into() });
        assert!(!pin_res.changed);
        assert!(matches!(
            pin_res.events.as_slice(),
            [SimulationEvent::PinBlocked { pin_id }] if pin_id == "p1"
        ));
    }

    #[test]
    fn lift_platform_reveals_layer2_when_top_cleared() {
        let mut level = make_test_level("test-lift", 4, 6, 6);
        level.vehicles = vec![make_test_vehicle(
            "top1",
            VehicleKind::Car,
            ColorId::Red,
            1,
            1,
            Direction::N,
        )];
        level.lift_platforms = vec![LiftPlatformDefinition {
            id: "lift1".to_string(),
            x_milli: 1500,
            y_milli: 2000,
            width_milli: 1000,
            height_milli: 2000,
            top_vehicle_ids: vec!["top1".to_string()],
            hidden_vehicles: vec![make_test_vehicle(
                "bot1",
                VehicleKind::Car,
                ColorId::Green,
                1,
                1,
                Direction::N,
            )],
        }];
        level.passenger_runs = vec![
            PassengerRun { color: ColorId::Red, count: 8 },
            PassengerRun { color: ColorId::Green, count: 8 },
        ];

        let report = validate_level(&level);
        assert!(report.valid, "{:?}", report.errors);

        let s0 = init_level(&level);
        assert_eq!(s0.vehicles.len(), 1);
        assert_eq!(s0.lift_platforms.len(), 1);

        let s1 = apply_action(&s0, &GameAction::DispatchVehicle { vehicle_id: "top1".into() });
        assert!(s1.changed);
        assert!(s1.state.lift_platforms.is_empty());
        assert!(s1.events.iter().any(|e| matches!(
            e,
            SimulationEvent::LiftTriggered { lift_id, vehicles }
                if lift_id == "lift1" && vehicles.len() == 1 && vehicles[0].id == "bot1"
        )));
        assert_eq!(s1.state.vehicles.len(), 1);
        assert_eq!(s1.state.vehicles[0].id, "bot1");
        assert_eq!(s1.state.status, GameStatus::Playing);

        let s2 = apply_action(&s1.state, &GameAction::DispatchVehicle { vehicle_id: "bot1".into() });
        assert!(s2.changed);
        assert_eq!(s2.state.status, GameStatus::Won);

        let sol = solve_level(&level, 1_000);
        assert!(sol.solvable);
        assert_eq!(sol.moves, vec!["top1", "bot1"]);
    }

    #[test]
    fn fogged_vehicle_clears_on_neighbor_dispatch_and_fire_truck() {
        let mut level = make_test_level("test-fog", 4, 8, 8);
        let v_clear = make_test_vehicle("clear", VehicleKind::Car, ColorId::Red, 0, 0, Direction::N);
        let mut v_near = make_test_vehicle("near", VehicleKind::Car, ColorId::Blue, 1, 0, Direction::N);
        v_near.fogged = true;
        let mut v_far = make_test_vehicle("far", VehicleKind::Car, ColorId::Green, 6, 0, Direction::N);
        v_far.fogged = true;
        let ft = make_test_vehicle("ft", VehicleKind::FireTruck, ColorId::Red, 4, 0, Direction::N);

        level.vehicles = vec![v_clear, v_near, v_far, ft];
        level.passenger_runs = vec![
            PassengerRun { color: ColorId::Red, count: 8 },
            PassengerRun { color: ColorId::Blue, count: 8 },
            PassengerRun { color: ColorId::Green, count: 8 },
        ];
        assert!(validate_level(&level).valid);

        let s0 = init_level(&level);
        // Dispatching `clear` clears `near` (distance 1.0 <= 2.4) but NOT `far` (distance 6.0 > 2.4)
        let s1 = apply_action(&s0, &GameAction::DispatchVehicle { vehicle_id: "clear".into() });
        assert!(s1.events.iter().any(|e| matches!(e, SimulationEvent::FogCleared { vehicle_id } if vehicle_id == "near")));
        assert!(!s1.state.vehicles.iter().find(|v| v.id == "near").unwrap().fogged);
        assert!(s1.state.vehicles.iter().find(|v| v.id == "far").unwrap().fogged);

        // Dispatching FireTruck clears `far` globally
        let s2 = apply_action(&s1.state, &GameAction::DispatchVehicle { vehicle_id: "ft".into() });
        assert!(s2.events.iter().any(|e| matches!(e, SimulationEvent::FogCleared { vehicle_id } if vehicle_id == "far")));
        assert!(!s2.state.vehicles.iter().find(|v| v.id == "far").unwrap().fogged);
    }

    #[test]
    fn bulldozer_smashes_boulder_without_using_bay() {
        let mut level = make_test_level("test-bulldozer", 2, 6, 6);
        // Bay 0 is empty, Bay 1 is a boulder requiring 5 departures
        level.blocked_bays = vec![BlockedBayDefinition {
            bay_index: 1,
            clears_after_departures: 5,
        }];
        level.vehicles = vec![
            make_test_vehicle("off", VehicleKind::Car, ColorId::Blue, 0, 0, Direction::N),
            make_test_vehicle("dozer", VehicleKind::Bulldozer, ColorId::Yellow, 2, 0, Direction::N),
            make_test_vehicle("match", VehicleKind::Car, ColorId::Red, 4, 0, Direction::N),
        ];
        // Red is first in loop (size 8), Blue is second behind it
        level.loop_capacity = 8;
        level.passenger_runs = vec![
            PassengerRun { color: ColorId::Red, count: 8 },
            PassengerRun { color: ColorId::Blue, count: 8 },
        ];
        assert!(validate_level(&level).valid);

        let s0 = init_level(&level);
        // Park `off` (Blue) into Bay 0 -> now 0 empty bays (Bay 0 occupied, Bay 1 boulder)!
        let s1 = apply_action(&s0, &GameAction::DispatchVehicle { vehicle_id: "off".into() });
        assert!(s1.changed);
        // Still playing because Bulldozer is legally dispatchable without an empty bay!
        assert_eq!(s1.state.status, GameStatus::Playing);
        assert_eq!(get_unblocked_vehicle_ids(&s1.state), vec!["dozer"]);

        // Dispatch Bulldozer -> smashes Bay 1 boulder, consumes 0 bays!
        let s2 = apply_action(&s1.state, &GameAction::DispatchVehicle { vehicle_id: "dozer".into() });
        assert!(s2.changed);
        assert!(matches!(s2.state.bays[1], BaySlot::Empty));
        assert!(s2.events.iter().any(|e| matches!(e, SimulationEvent::BoulderShattered { bay_index: 1 })));
        assert!(s2.events.iter().any(|e| matches!(
            e,
            SimulationEvent::UtilityDispatched {
                vehicle_id,
                kind: VehicleKind::Bulldozer,
                affected_count: 1
            } if vehicle_id == "dozer"
        )));

        // Dispatch `match` (Red) into Bay 1 -> wins!
        let s3 = apply_action(&s2.state, &GameAction::DispatchVehicle { vehicle_id: "match".into() });
        assert_eq!(s3.state.status, GameStatus::Won);

        // Solver solves from the 0-empty-bay state s1
        let sol = solve_from_state(&s1.state, 1_000);
        assert!(sol.solvable);
        assert_eq!(sol.moves, vec!["dozer", "match"]);
    }

    #[test]
    fn fire_truck_clears_fog_and_thaws_ice_without_using_bay() {
        let mut level = make_test_level("test-firetruck", 2, 8, 6);
        let mut v_fog = make_test_vehicle("fog1", VehicleKind::Car, ColorId::Red, 0, 0, Direction::N);
        v_fog.fogged = true;
        let mut v_ice = make_test_vehicle("ice1", VehicleKind::Car, ColorId::Blue, 6, 0, Direction::N);
        v_ice.frozen_departures = 2;
        let ft = make_test_vehicle("ft1", VehicleKind::FireTruck, ColorId::Red, 3, 0, Direction::N);

        level.vehicles = vec![v_fog, v_ice, ft];
        level.passenger_runs = vec![
            PassengerRun { color: ColorId::Red, count: 8 },
            PassengerRun { color: ColorId::Blue, count: 8 },
        ];
        assert!(validate_level(&level).valid);

        let s0 = init_level(&level);
        let s1 = apply_action(&s0, &GameAction::DispatchVehicle { vehicle_id: "ft1".into() });
        assert!(s1.changed);
        // No bay occupied
        assert!(s1.state.bays.iter().all(|b| matches!(b, BaySlot::Empty)));
        // Fog cleared and ice thawed by 1 (2 -> 1)
        assert!(!s1.state.vehicles.iter().find(|v| v.id == "fog1").unwrap().fogged);
        assert_eq!(s1.state.vehicles.iter().find(|v| v.id == "ice1").unwrap().frozen_departures, 1);
        assert!(s1.events.iter().any(|e| matches!(
            e,
            SimulationEvent::UtilityDispatched {
                vehicle_id,
                kind: VehicleKind::FireTruck,
                affected_count: 2
            } if vehicle_id == "ft1"
        )));
    }

    #[test]
    fn clamp_blocker_locks_multiple_vehicles_until_departures() {
        let mut level = make_test_level("test-clamp", 4, 8, 6);
        level.vehicles = vec![
            make_test_vehicle("free1", VehicleKind::Car, ColorId::Red, 0, 0, Direction::N),
            make_test_vehicle("free2", VehicleKind::Car, ColorId::Blue, 1, 0, Direction::N),
            make_test_vehicle("lockA", VehicleKind::Car, ColorId::Green, 3, 0, Direction::N),
            make_test_vehicle("lockB", VehicleKind::Car, ColorId::Yellow, 4, 0, Direction::N),
        ];
        level.clamps = vec![ClampBlockerDefinition {
            id: "cl1".to_string(),
            target_vehicle_ids: vec!["lockA".to_string(), "lockB".to_string()],
            remaining_departures: 2,
        }];
        level.passenger_runs = vec![
            PassengerRun { color: ColorId::Red, count: 8 },
            PassengerRun { color: ColorId::Blue, count: 8 },
            PassengerRun { color: ColorId::Green, count: 8 },
            PassengerRun { color: ColorId::Yellow, count: 8 },
        ];
        assert!(validate_level(&level).valid);

        let s0 = init_level(&level);
        // Both lockA and lockB are clamped
        let blk = apply_action(&s0, &GameAction::DispatchVehicle { vehicle_id: "lockA".into() });
        assert!(!blk.changed);
        assert!(matches!(
            blk.events.as_slice(),
            [SimulationEvent::VehicleBlocked { reason: BlockReason::Clamped, .. }]
        ));
        assert!(!get_unblocked_vehicle_ids(&s0).contains(&"lockB".to_string()));

        // Departure 1 -> ClampCracked (2 -> 1)
        let s1 = apply_action(&s0, &GameAction::DispatchVehicle { vehicle_id: "free1".into() });
        assert!(s1.events.iter().any(|e| matches!(
            e,
            SimulationEvent::ClampCracked { clamp_id, remaining_departures: 1 } if clamp_id == "cl1"
        )));
        assert!(!get_unblocked_vehicle_ids(&s1.state).contains(&"lockA".to_string()));

        // Departure 2 -> ClampReleased, both lockA and lockB are now free!
        let s2 = apply_action(&s1.state, &GameAction::DispatchVehicle { vehicle_id: "free2".into() });
        assert!(s2.state.clamps.is_empty());
        assert!(s2.events.iter().any(|e| matches!(
            e,
            SimulationEvent::ClampReleased { clamp_id } if clamp_id == "cl1"
        )));
        let unblocked = get_unblocked_vehicle_ids(&s2.state);
        assert!(unblocked.contains(&"lockA".to_string()));
        assert!(unblocked.contains(&"lockB".to_string()));

        let sol = solve_level(&level, 2_000);
        assert!(sol.solvable);
    }

    #[test]
    fn wide_group_garage_field_round_trips_and_spawns() {
        let mut level = make_test_level("test-wide-garage", 4, 6, 6);
        level.garages = vec![GarageDefinition {
            id: "wg1".to_string(),
            x: 0,
            y: 1,
            exit_direction: Direction::E,
            pose: None,
            wide_group: Some("mega_north".to_string()),
            queue: vec![GarageVehicleSpec {
                id: "wv1".to_string(),
                kind: VehicleKind::Car,
                color: ColorId::Brown,
                mystery: false,
            }],
        }];
        level.passenger_runs = vec![PassengerRun { color: ColorId::Brown, count: 8 }];

        let json = serde_json::to_string(&level).unwrap();
        assert!(json.contains("\"wideGroup\":\"mega_north\""));
        let decoded: LevelDefinition = serde_json::from_str(&json).unwrap();
        assert_eq!(decoded.garages[0].wide_group.as_deref(), Some("mega_north"));

        assert!(validate_level(&decoded).valid);
        let s0 = init_level(&decoded);
        assert_eq!(s0.vehicles.len(), 1);
        assert_eq!(s0.vehicles[0].id, "wv1");
        assert!(s0.garages.is_empty());
    }
}
