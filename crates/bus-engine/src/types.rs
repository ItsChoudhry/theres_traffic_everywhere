use serde::{Deserialize, Serialize};

/// Color identifier permanently paired with a colorblind-friendly geometric emblem in the UI.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ColorId {
    Red,
    Blue,
    Cyan,
    Yellow,
    Green,
    Purple,
    Orange,
    Pink,
    Teal,
    Brown,
    Navy,
    Lavender,
    /// Stretch Limo VIP passengers (dudes in suits)
    Vip,
    /// Emergency Ambulance passengers (white units with medic hats)
    Medic,
}

/// Cardinal facing direction for vehicles and garage exits.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Direction {
    N,
    E,
    S,
    W,
}

impl Direction {
    pub fn delta(self) -> (i16, i16) {
        match self {
            Direction::N => (0, -1),
            Direction::E => (1, 0),
            Direction::S => (0, 1),
            Direction::W => (-1, 0),
        }
    }

    pub fn is_vertical(self) -> bool {
        matches!(self, Direction::N | Direction::S)
    }

    pub fn opposite(self) -> Self {
        match self {
            Direction::N => Direction::S,
            Direction::E => Direction::W,
            Direction::S => Direction::N,
            Direction::W => Direction::E,
        }
    }
}

/// Vehicle size tiers with distinct grid lengths and passenger capacities.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum VehicleKind {
    Car,
    Van,
    Bus,
    Coach,
    Limo,
    Ambulance,
    Bulldozer,
    FireTruck,
}

impl VehicleKind {
    pub const fn length(self) -> u8 {
        match self {
            VehicleKind::Car => 2,
            VehicleKind::Van => 3,
            VehicleKind::Bus => 3,
            VehicleKind::Coach => 4,
            VehicleKind::Limo => 4,
            VehicleKind::Ambulance => 2,
            VehicleKind::Bulldozer => 2,
            VehicleKind::FireTruck => 3,
        }
    }

    pub const fn capacity(self) -> u16 {
        match self {
            VehicleKind::Car => 8,
            VehicleKind::Van => 16,
            VehicleKind::Bus => 24,
            VehicleKind::Coach => 40,
            VehicleKind::Limo => 24,
            VehicleKind::Ambulance => 8,
            VehicleKind::Bulldozer => 0,
            VehicleKind::FireTruck => 24,
        }
    }

    pub const fn is_utility(self) -> bool {
        matches!(self, VehicleKind::Bulldozer)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct GridPoint {
    pub x: u8,
    pub y: u8,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct GridSize {
    pub width: u8,
    pub height: u8,
}

/// Optional deterministic 2D freeform pose in cell milliunits (1000 = 1.0 grid cell) + integer degrees.
/// Angle convention in XZ plane: 0° = East (+X), 90° = South (+Y), 180° = West (-X), 270° = North (-Y).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FreeformPose {
    pub x_milli: i32,
    pub y_milli: i32,
    pub angle_deg: i16,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum TrackShape {
    #[default]
    Oval,
    Capsule,
    Heart,
    Arch,
    Kidney,
    Clover,
    Diamond,
    Bowtie,
    Crown,
    Wave,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RegionTheme {
    EastAsia,
    SouthAsia,
    MiddleEast,
    Africa,
    LatinAmerica,
    America,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum BiomeTheme {
    #[default]
    City,
    Meadow,
    Sunset,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FeederArm {
    Left,
    Right,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeederGateDefinition {
    pub arm: FeederArm,
    pub unlock_after_boarded: u16,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeederGateState {
    pub arm: FeederArm,
    pub unlock_after_boarded: u16,
    pub unlocked: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Difficulty {
    Intro,
    Easy,
    Medium,
    Hard,
    Expert,
}

fn is_false(b: &bool) -> bool {
    !*b
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VehicleDefinition {
    pub id: String,
    pub kind: VehicleKind,
    pub color: ColorId,
    pub x: u8,
    pub y: u8,
    pub direction: Direction,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pose: Option<FreeformPose>,
    #[serde(default)]
    pub mystery: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chain_group: Option<String>,
    /// If set, this ambulance must be dispatched into a bay within N valid turns!
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ambulance_countdown: Option<u16>,
    /// If > 0, encased in ice and cannot move until N vehicle departures thaw it!
    #[serde(default)]
    pub frozen_departures: u16,
    #[serde(default, skip_serializing_if = "is_false")]
    pub bidirectional: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub fogged: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GarageVehicleSpec {
    pub id: String,
    pub kind: VehicleKind,
    pub color: ColorId,
    #[serde(default)]
    pub mystery: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GarageDefinition {
    pub id: String,
    pub x: u8,
    pub y: u8,
    pub exit_direction: Direction,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pose: Option<FreeformPose>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wide_group: Option<String>,
    pub queue: Vec<GarageVehicleSpec>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PullPinDefinition {
    pub id: String,
    pub pose: FreeformPose,
    pub length_milli: i32,
}

pub type PullPinState = PullPinDefinition;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LiftPlatformDefinition {
    pub id: String,
    pub x_milli: i32,
    pub y_milli: i32,
    pub width_milli: i32,
    pub height_milli: i32,
    pub top_vehicle_ids: Vec<String>,
    pub hidden_vehicles: Vec<VehicleDefinition>,
}

pub type LiftPlatformState = LiftPlatformDefinition;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClampBlockerDefinition {
    pub id: String,
    pub target_vehicle_ids: Vec<String>,
    /// Surrounding anchor vehicles holding the orange rope tether taut; clearing all of them
    /// unties and releases `target_vehicle_ids`. When empty, falls back to departure count.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub anchor_vehicle_ids: Vec<String>,
    pub remaining_departures: u16,
}

pub type ClampBlockerState = ClampBlockerDefinition;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockedBayDefinition {
    pub bay_index: usize,
    pub clears_after_departures: u16,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PassengerRun {
    pub color: ColorId,
    pub count: u16,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoosterBudget {
    pub extra_bay: u8,
    pub sort_queue: u8,
    pub air_lift: u8,
    #[serde(default)]
    pub shuffle: u8,
}

impl Default for BoosterBudget {
    fn default() -> Self {
        Self {
            extra_bay: 0,
            sort_queue: 99,
            air_lift: 99,
            shuffle: 99,
        }
    }
}

fn default_loop_capacity() -> usize {
    48
}

/// Versioned level JSON contract shared across handcrafted JSON files, Rust tests, and the UI.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LevelDefinition {
    pub schema_version: u8,
    pub id: String,
    pub order: u16,
    pub title: String,
    pub difficulty: Difficulty,
    pub grid: GridSize,
    pub bay_count: usize,
    pub max_extra_bays: usize,
    /// Visual shape of the circulating passenger loop track (defaults to `oval`).
    #[serde(default)]
    pub track_shape: TrackShape,
    /// Visual biome theme for upper plaza & props (defaults to `city`).
    #[serde(default)]
    pub biome_theme: BiomeTheme,
    /// Optional regional cultural theme for upper plaza & environment props.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub region_theme: Option<RegionTheme>,
    /// Number of passengers that fit simultaneously on the continuously circulating central loop.
    /// Any remaining passengers wait in the incoming top-left & top-right feeder queues.
    #[serde(default = "default_loop_capacity")]
    pub loop_capacity: usize,
    #[serde(default)]
    pub blocked_bays: Vec<BlockedBayDefinition>,
    #[serde(default)]
    pub feeder_gates: Vec<FeederGateDefinition>,
    #[serde(default)]
    pub gated_passenger_runs: Vec<PassengerRun>,
    #[serde(default)]
    pub walls: Vec<GridPoint>,
    pub vehicles: Vec<VehicleDefinition>,
    #[serde(default)]
    pub garages: Vec<GarageDefinition>,
    #[serde(default)]
    pub pull_pins: Vec<PullPinDefinition>,
    #[serde(default)]
    pub lift_platforms: Vec<LiftPlatformDefinition>,
    #[serde(default)]
    pub clamps: Vec<ClampBlockerDefinition>,
    pub passenger_runs: Vec<PassengerRun>,
    #[serde(default)]
    pub boosters: BoosterBudget,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub par_moves: Option<u16>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VehicleState {
    pub id: String,
    pub kind: VehicleKind,
    pub color: ColorId,
    pub length: u8,
    pub capacity: u16,
    pub x: u8,
    pub y: u8,
    pub direction: Direction,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pose: Option<FreeformPose>,
    pub mystery: bool,
    pub revealed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub chain_group: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ambulance_countdown: Option<u16>,
    #[serde(default)]
    pub frozen_departures: u16,
    #[serde(default, skip_serializing_if = "is_false")]
    pub bidirectional: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub fogged: bool,
}

impl VehicleState {
    /// Returns all grid cells occupied by this vehicle.
    pub fn cells(&self) -> Vec<GridPoint> {
        let mut out = Vec::with_capacity(self.length as usize);
        for offset in 0..self.length {
            if self.direction.is_vertical() {
                out.push(GridPoint {
                    x: self.x,
                    y: self.y + offset,
                });
            } else {
                out.push(GridPoint {
                    x: self.x + offset,
                    y: self.y,
                });
            }
        }
        out
    }

    /// Leading cell along the vehicle's facing direction.
    pub fn front_cell(&self) -> GridPoint {
        match self.direction {
            Direction::N | Direction::W => GridPoint {
                x: self.x,
                y: self.y,
            },
            Direction::S => GridPoint {
                x: self.x,
                y: self.y + self.length - 1,
            },
            Direction::E => GridPoint {
                x: self.x + self.length - 1,
                y: self.y,
            },
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParkedVehicle {
    pub id: String,
    pub kind: VehicleKind,
    pub color: ColorId,
    pub capacity: u16,
    pub boarded: u16,
}

impl ParkedVehicle {
    pub fn remaining_seats(&self) -> u16 {
        self.capacity.saturating_sub(self.boarded)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum BaySlot {
    Empty,
    Occupied { vehicle: ParkedVehicle },
    Boulder {
        #[serde(rename = "remainingDepartures")]
        remaining_departures: u16,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GarageState {
    pub id: String,
    pub x: u8,
    pub y: u8,
    pub exit_direction: Direction,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pose: Option<FreeformPose>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wide_group: Option<String>,
    pub queue: Vec<GarageVehicleSpec>,
    /// Set to the final spawned vehicle's ID once `queue` empties; the garage stays on the board
    /// until that last vehicle is dispatched/parked into a bay, then disappears (`GarageCleared`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pending_clear_vehicle_id: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum GameStatus {
    Playing,
    Won,
    Lost,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LossReason {
    BaysFull,
    GridDeadlock,
    AmbulanceExpired,
}

/// Complete immutable snapshot of a puzzle in progress.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameState {
    pub level_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub region_theme: Option<RegionTheme>,
    pub grid: GridSize,
    pub walls: Vec<GridPoint>,
    pub vehicles: Vec<VehicleState>,
    pub garages: Vec<GarageState>,
    #[serde(default)]
    pub pull_pins: Vec<PullPinState>,
    #[serde(default)]
    pub lift_platforms: Vec<LiftPlatformState>,
    #[serde(default)]
    pub clamps: Vec<ClampBlockerState>,
    /// Dedicated Golden VIP bay (always unlocked; accepts any vehicle even if blocked).
    pub vip_bay: Option<ParkedVehicle>,
    /// Standard unlocked boarding bays (7 standard bays + 1 Gold VIP = 8 total slots).
    pub bays: Vec<BaySlot>,
    pub max_extra_bays: usize,
    pub extra_bays_unlocked: usize,
    /// Maximum passengers that circulate simultaneously on the active central loop.
    pub loop_capacity: usize,
    /// Passengers currently circulating around the active central loop — ANY color here can board!
    pub active_loop: Vec<ColorId>,
    /// Reserve passengers waiting in the top-left & top-right incoming feeder arms.
    pub feeder_queue: Vec<ColorId>,
    /// Striped boom gates blocking reserve feeder arms until enough passengers board.
    #[serde(default)]
    pub feeder_gates: Vec<FeederGateState>,
    /// Passengers held behind locked feeder boom gates until unlocked.
    #[serde(default)]
    pub gated_passengers: Vec<ColorId>,
    pub total_passengers: u16,
    pub boarded_passengers: u16,
    pub boosters_remaining: BoosterBudget,
    pub boosters_used_count: u16,
    pub move_count: u16,
    pub status: GameStatus,
    pub loss_reason: Option<LossReason>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "SCREAMING_SNAKE_CASE")]
pub enum GameAction {
    DispatchVehicle {
        #[serde(rename = "vehicleId")]
        vehicle_id: String,
    },
    UseExtraBay,
    UseSortQueue,
    UseAirLift {
        #[serde(rename = "vehicleId")]
        vehicle_id: String,
    },
    /// Lifts any lot vehicle (even blocked) directly into the dedicated Golden VIP bay.
    UseVipLift {
        #[serde(rename = "vehicleId")]
        vehicle_id: String,
    },
    /// Color-capacity-preserving shuffle of remaining un-dispatched lot vehicles.
    UseShuffle {
        seed: u64,
    },
    /// Pulls a blocking rod pin out along its pose exit direction if its path is clear.
    PullPin {
        #[serde(rename = "pinId")]
        pin_id: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BlockReason {
    Obstacle,
    InsufficientBays,
    Frozen,
    Clamped,
}

/// Deterministic event log emitted per action for driving decoupled UI animations.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "SCREAMING_SNAKE_CASE")]
pub enum SimulationEvent {
    VehicleBlocked {
        #[serde(rename = "vehicleId")]
        vehicle_id: String,
        #[serde(rename = "blockedByCell", skip_serializing_if = "Option::is_none")]
        blocked_by_cell: Option<GridPoint>,
        #[serde(rename = "blockedByVehicleId", skip_serializing_if = "Option::is_none")]
        blocked_by_vehicle_id: Option<String>,
        #[serde(rename = "clearDistanceMilli", skip_serializing_if = "Option::is_none")]
        clear_distance_milli: Option<i32>,
        reason: BlockReason,
    },
    VehicleDispatched {
        #[serde(rename = "vehicleId")]
        vehicle_id: String,
        /// `None` when dispatched into the dedicated Golden VIP bay; `Some(idx)` for standard bays.
        #[serde(rename = "bayIndex", skip_serializing_if = "Option::is_none")]
        bay_index: Option<usize>,
        #[serde(rename = "toVip")]
        to_vip: bool,
        #[serde(rename = "viaAirLift")]
        via_air_lift: bool,
    },
    /// Emitted when parking a vehicle into a bay spins all remaining `bidirectional` (↻) lot vehicles by 180°.
    VehiclesRotated {
        #[serde(rename = "vehicleIds")]
        vehicle_ids: Vec<String>,
    },
    MysteryRevealed {
        #[serde(rename = "vehicleId")]
        vehicle_id: String,
        color: ColorId,
    },
    GarageSpawned {
        #[serde(rename = "garageId")]
        garage_id: String,
        vehicle: VehicleState,
    },
    GarageCleared {
        #[serde(rename = "garageId")]
        garage_id: String,
    },
    PassengerBoarded {
        color: ColorId,
        #[serde(rename = "bayIndex", skip_serializing_if = "Option::is_none")]
        bay_index: Option<usize>,
        #[serde(rename = "fromVip")]
        from_vip: bool,
        #[serde(rename = "vehicleId")]
        vehicle_id: String,
        boarded: u16,
        capacity: u16,
    },
    PassengerEnteredLoop {
        color: ColorId,
    },
    VehicleDeparted {
        #[serde(rename = "bayIndex", skip_serializing_if = "Option::is_none")]
        bay_index: Option<usize>,
        #[serde(rename = "fromVip")]
        from_vip: bool,
        #[serde(rename = "vehicleId")]
        vehicle_id: String,
    },
    BoulderCracked {
        #[serde(rename = "bayIndex")]
        bay_index: usize,
        #[serde(rename = "remainingDepartures")]
        remaining_departures: u16,
    },
    BoulderShattered {
        #[serde(rename = "bayIndex")]
        bay_index: usize,
    },
    VehicleThawed {
        #[serde(rename = "vehicleId")]
        vehicle_id: String,
        #[serde(rename = "remainingDepartures")]
        remaining_departures: u16,
    },
    AmbulanceTicked {
        #[serde(rename = "vehicleId")]
        vehicle_id: String,
        #[serde(rename = "remainingTurns")]
        remaining_turns: u16,
    },
    FeederGateOpened {
        arm: FeederArm,
    },
    ExtraBayUnlocked {
        #[serde(rename = "newBayCount")]
        new_bay_count: usize,
    },
    QueueSorted {
        #[serde(rename = "movedCount")]
        moved_count: usize,
    },
    LotShuffled {
        #[serde(rename = "swappedCount")]
        swapped_count: usize,
    },
    PinPulled {
        #[serde(rename = "pinId")]
        pin_id: String,
    },
    PinBlocked {
        #[serde(rename = "pinId")]
        pin_id: String,
    },
    LiftTriggered {
        #[serde(rename = "liftId")]
        lift_id: String,
        vehicles: Vec<VehicleState>,
    },
    ClampCracked {
        #[serde(rename = "clampId")]
        clamp_id: String,
        #[serde(rename = "remainingDepartures")]
        remaining_departures: u16,
    },
    ClampReleased {
        #[serde(rename = "clampId")]
        clamp_id: String,
    },
    FogCleared {
        #[serde(rename = "vehicleId")]
        vehicle_id: String,
    },
    UtilityDispatched {
        #[serde(rename = "vehicleId")]
        vehicle_id: String,
        kind: VehicleKind,
        #[serde(rename = "affectedCount")]
        affected_count: usize,
    },
    LevelWon {
        #[serde(rename = "moveCount")]
        move_count: u16,
        #[serde(rename = "pureClear")]
        pure_clear: bool,
    },
    LevelLost {
        reason: LossReason,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveResult {
    pub state: GameState,
    pub events: Vec<SimulationEvent>,
    pub changed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidationReport {
    pub valid: bool,
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SolveResult {
    pub solvable: bool,
    pub moves: Vec<String>,
    pub explored_states: usize,
    pub peak_occupied_bays: usize,
}
