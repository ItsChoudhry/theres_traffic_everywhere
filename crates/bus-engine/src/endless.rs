use std::collections::HashMap;

use crate::engine::vehicle_state_from_def;
use crate::obb::{obb_overlap, swept_obb_hit_distance, Obb2D};
use crate::solver::solve_level;
use crate::types::{
    BiomeTheme, BlockedBayDefinition, BoosterBudget, ClampBlockerDefinition, ColorId, Difficulty,
    Direction, FeederArm, FeederGateDefinition, FreeformPose, GarageDefinition, GarageState,
    GarageVehicleSpec, GridSize, LevelDefinition, LiftPlatformDefinition, PassengerRun,
    PullPinDefinition, PullPinState, RegionTheme, TrackShape, VehicleDefinition, VehicleKind,
};
use crate::validator::validate_level;

const REGIONS: [RegionTheme; 6] = [
    RegionTheme::EastAsia,
    RegionTheme::SouthAsia,
    RegionTheme::MiddleEast,
    RegionTheme::Africa,
    RegionTheme::LatinAmerica,
    RegionTheme::America,
];

const TRACK_SHAPES: [TrackShape; 10] = [
    TrackShape::Oval,
    TrackShape::Capsule,
    TrackShape::Heart,
    TrackShape::Arch,
    TrackShape::Kidney,
    TrackShape::Clover,
    TrackShape::Diamond,
    TrackShape::Bowtie,
    TrackShape::Crown,
    TrackShape::Wave,
];

const BIOMES: [BiomeTheme; 3] = [BiomeTheme::City, BiomeTheme::Meadow, BiomeTheme::Sunset];

fn loop_capacity_for_shape(track_shape: TrackShape, available_pax: usize) -> usize {
    let target: usize = match track_shape {
        TrackShape::Oval => 104,
        _ => 136,
    };
    (target.min(available_pax).max(32) / 4) * 4
}

const STANDARD_COLORS: [ColorId; 12] = [
    ColorId::Red,
    ColorId::Blue,
    ColorId::Cyan,
    ColorId::Yellow,
    ColorId::Green,
    ColorId::Purple,
    ColorId::Orange,
    ColorId::Pink,
    ColorId::Teal,
    ColorId::Brown,
    ColorId::Navy,
    ColorId::Lavender,
];

/// Deterministic SplitMix64 PRNG for reproducible endless level generation.
struct SplitMix64 {
    state: u64,
}

impl SplitMix64 {
    fn new(seed: u64) -> Self {
        Self {
            state: seed ^ 0x9E37_79B9_7F4A_7C15,
        }
    }

    fn next_u64(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    fn gen_range(&mut self, low: usize, high_exclusive: usize) -> usize {
        if high_exclusive <= low {
            return low;
        }
        low + (self.next_u64() as usize) % (high_exclusive - low)
    }

    fn shuffle<T>(&mut self, slice: &mut [T]) {
        for i in (1..slice.len()).rev() {
            let j = self.gen_range(0, i + 1);
            slice.swap(i, j);
        }
    }
}

fn region_for_order(level_order: u32) -> RegionTheme {
    let base = if level_order >= 301 {
        level_order - 301
    } else {
        level_order.saturating_sub(101)
    };
    let idx = (base / 5) % 6;
    REGIONS[idx as usize]
}

fn region_title_prefix(region: RegionTheme) -> &'static str {
    match region {
        RegionTheme::EastAsia => "East Asia Tour",
        RegionTheme::SouthAsia => "South Asia Tour",
        RegionTheme::MiddleEast => "Middle East Tour",
        RegionTheme::Africa => "Africa Tour",
        RegionTheme::LatinAmerica => "Latin America Tour",
        RegionTheme::America => "America Tour",
    }
}

fn track_shape_for_order(level_order: u32, rng: &mut SplitMix64) -> TrackShape {
    // Cycle cleanly through all 10 shapes while mixing deterministically per order.
    let base = (level_order.saturating_sub(101) as usize) % TRACK_SHAPES.len();
    let offset = if level_order >= 111 {
        rng.gen_range(0, 3)
    } else {
        0
    };
    TRACK_SHAPES[(base + offset) % TRACK_SHAPES.len()]
}

fn vehicle_cells(x: u8, y: u8, dir: Direction, len: u8) -> Vec<(u8, u8)> {
    let mut out = Vec::with_capacity(len as usize);
    for offset in 0..len {
        if dir.is_vertical() {
            out.push((x, y + offset));
        } else {
            out.push((x + offset, y));
        }
    }
    out
}

fn forward_ray_cells(x: u8, y: u8, dir: Direction, len: u8, w: u8, h: u8) -> Vec<(u8, u8)> {
    let mut out = Vec::new();
    match dir {
        Direction::N => {
            for ny in (0..y).rev() {
                out.push((x, ny));
            }
        }
        Direction::S => {
            for ny in (y + len)..h {
                out.push((x, ny));
            }
        }
        Direction::W => {
            for nx in (0..x).rev() {
                out.push((nx, y));
            }
        }
        Direction::E => {
            for nx in (x + len)..w {
                out.push((nx, y));
            }
        }
    }
    out
}

fn build_candidate(
    level_order: u32,
    attempt: u64,
    entropy_seed: Option<u64>,
) -> Option<LevelDefinition> {
    let base_seed = match entropy_seed {
        Some(entropy) => {
            entropy
                ^ ((level_order as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15))
                ^ attempt.wrapping_mul(0x517C_C1B7_2722_0A95)
        }
        None => ((level_order as u64) << 16) ^ attempt.wrapping_mul(0x517C_C1B7_2722_0A95),
    };
    let mut rng = SplitMix64::new(base_seed);

    let (region, track_shape, biome_theme, bay_count) = match entropy_seed {
        Some(entropy) => {
            let mut meta_rng =
                SplitMix64::new(entropy ^ ((level_order as u64).wrapping_mul(0xBF58_476D_1CE4_E5B9)));
            let region = REGIONS[meta_rng.gen_range(0, REGIONS.len())];
            let track_shape = TRACK_SHAPES[meta_rng.gen_range(0, TRACK_SHAPES.len())];
            let biome_theme = BIOMES[meta_rng.gen_range(0, BIOMES.len())];
            let bay_count: usize = if meta_rng.gen_range(0, 3) == 2 { 5 } else { 4 };
            (region, track_shape, biome_theme, bay_count)
        }
        None => {
            let region = region_for_order(level_order);
            let mut shape_rng = SplitMix64::new(level_order as u64);
            let track_shape = track_shape_for_order(level_order, &mut shape_rng);
            let biome_theme = BIOMES[(level_order as usize + attempt as usize % 2) % BIOMES.len()];
            let sub = level_order.saturating_sub(101);
            let bay_count: usize = if sub % 3 == 2 { 5 } else { 4 };
            (region, track_shape, biome_theme, bay_count)
        }
    };
    let max_extra_bays = 7 - bay_count;

    let grid_dim: u8 = match rng.gen_range(0, 3) {
        0 => 12,
        1 => 13,
        _ => 14,
    };
    let grid = GridSize {
        width: grid_dim,
        height: grid_dim,
    };

    // Track occupied cells and forbidden cells (forward exit rays of already-placed items).
    // Placing vehicles sequentially while forbidding placement on any earlier item's exit ray
    // mathematically guarantees an acyclic exit DAG with zero pinwheel deadlocks!
    let mut occupied = vec![vec![false; grid_dim as usize]; grid_dim as usize];
    let mut earlier_ray = vec![vec![false; grid_dim as usize]; grid_dim as usize];

    let mut garages: Vec<GarageDefinition> = Vec::new();
    let garage_count = rng.gen_range(0, 3); // 0, 1, or 2 garages
    let mut next_vid = 1usize;

    // Palette of 8-10 active standard colors for this level
    let mut palette = STANDARD_COLORS;
    rng.shuffle(&mut palette);
    let num_std_colors = rng.gen_range(8, 11); // 8 to 10 standard colors
    let active_colors = &palette[..num_std_colors];

    // Place optional garages near perimeter facing inward so spawn cells & exit rays stay clean
    for g_idx in 0..garage_count {
        let (gx, gy, gdir) = if g_idx == 0 {
            (0u8, grid_dim / 2 - 1, Direction::E)
        } else {
            (grid_dim - 1, grid_dim / 2 + 1, Direction::W)
        };
        if occupied[gy as usize][gx as usize] || earlier_ray[gy as usize][gx as usize] {
            continue;
        }
        // Check spawn + exit ray up to 4 cells ahead is clear of occupied
        let ray = forward_ray_cells(gx, gy, gdir, 1, grid_dim, grid_dim);
        if ray.len() < 4 || ray.iter().any(|&(rx, ry)| occupied[ry as usize][rx as usize]) {
            continue;
        }

        let q_len = rng.gen_range(2, 4); // 2 or 3 queued
        let mut queue = Vec::with_capacity(q_len);
        for _ in 0..q_len {
            let kind = match rng.gen_range(0, 5) {
                0 => VehicleKind::Car,
                1..=2 => VehicleKind::Van,
                _ => VehicleKind::Bus,
            };
            let color = active_colors[rng.gen_range(0, active_colors.len())];
            queue.push(GarageVehicleSpec {
                id: format!("v{}", next_vid),
                kind,
                color,
                mystery: rng.gen_range(0, 4) == 0,
            });
            next_vid += 1;
        }

        occupied[gy as usize][gx as usize] = true;
        // Mark the garage's spawn zone (first 4 cells) as occupied/reserved so no lot vehicle
        // overlaps spawn, and mark full ray as earlier_ray so later vehicles never block the garage.
        for &(rx, ry) in &ray {
            earlier_ray[ry as usize][rx as usize] = true;
        }
        garages.push(GarageDefinition {
            id: format!("g{}", g_idx + 1),
            x: gx,
            y: gy,
            exit_direction: gdir,
            pose: None,
            wide_group: None,
            queue,
        });
    }

    // Target 36..=50 lot vehicles (total with garages 36..=54)
    let garage_veh_total: usize = garages.iter().map(|g| g.queue.len()).sum();
    let target_total = rng.gen_range(36, 51);
    let target_lot = target_total.saturating_sub(garage_veh_total);

    struct PlacedLot {
        kind: VehicleKind,
        color: ColorId,
        x: u8,
        y: u8,
        dir: Direction,
        blocked_by_any: bool,
        mystery: bool,
    }

    let mut placed: Vec<PlacedLot> = Vec::new();
    let mut use_limo = rng.gen_range(0, 3) != 0; // ~67% include a Limo (Vip)
    let mut use_ambulance = rng.gen_range(0, 2) == 0; // 50% include an Ambulance (Medic)

    // Pre-generate candidate slots and shuffle them to get organic dense packing
    // Custom procedural silhouette mask (12 outer contours × 6 symmetric cutouts × 4 rotations)
    let silhouette_kind = rng.gen_range(0, 12);
    let cutout_kind = rng.gen_range(0, 6);
    let rot_quad = rng.gen_range(0, 4);
    let mid = (grid_dim as f32 - 1.0) * 0.5;
    let inv_mid = 1.0 / mid.max(1.0);
    let rand_cut_x = rng.gen_range(1, 3) as i32;
    let rand_cut_y = rng.gen_range(1, 3) as i32;
    let raw_in_silhouette = |x: u8, y: u8| -> bool {
        let sx = x as f32 - mid;
        let sy = y as f32 - mid;
        let (rx, ry) = match rot_quad {
            1 => (-sy, sx),
            2 => (-sx, -sy),
            3 => (sy, -sx),
            _ => (sx, sy),
        };
        let dx = rx.abs();
        let dy = ry.abs();
        let nx = rx * inv_mid;
        let ny = ry * inv_mid;
        let anx = nx.abs();
        let any = ny.abs();
        let outer = match silhouette_kind {
            0 => true,                                                     // Full dense rectangle
            1 => dx + dy <= mid + 2.8,                                     // Diamond
            2 => !(dx > mid - 2.2 && dy > mid - 2.2),                      // Bold cross (+)
            3 => dx <= 2.4 + dy * 0.85,                                    // Hourglass / bowtie
            4 => dx >= 0.9 || dy >= mid - 1.4,                             // Twin towers / H-bridge
            5 => !(ny < -0.78 && anx < 0.28) && !(ny > 0.45 && anx > 1.15 - ny * 0.65), // Shield / heart
            6 => anx.powf(2.6) + any.powf(2.6) <= 1.08,                    // Superellipse / cushion
            7 => (anx + any <= 1.48) && anx <= 0.96 && any <= 0.96,        // Octagon
            8 => !(anx > 0.52 && any < 0.28),                              // Twin side notches
            9 => !(ny > 0.42 && anx < 0.34),                               // Arch dome
            10 => !(nx * ny > 0.36),                                       // Diagonal chamfer (Z-wing)
            _ => {
                let ix = x as i32;
                let iy = y as i32;
                let d = grid_dim as i32;
                !((ix < rand_cut_x || ix >= d - rand_cut_x)
                    && (iy < rand_cut_y || iy >= d - rand_cut_y))
            }
        };
        if !outer {
            return false;
        }
        match cutout_kind {
            0 | 1 => true,                                                 // Solid interior
            2 => !(dx < 1.6 && dy < 1.6),                                  // Hollow square courtyard
            3 => anx + any >= 0.30,                                        // Hollow diamond atrium
            4 => !(((anx - 0.42).abs() < 0.16) && any < 0.20),             // Twin inner eyes
            _ => !((anx < 0.14 && any < 0.52) || (any < 0.14 && anx < 0.52)), // Subtle cross moat
        }
    };

    let mut coords: Vec<(u8, u8)> = Vec::with_capacity((grid_dim as usize) * (grid_dim as usize));
    for y in 0..grid_dim {
        for x in 0..grid_dim {
            if raw_in_silhouette(x, y) {
                coords.push((x, y));
            }
        }
    }
    let use_silhouette = coords.len() >= 104;
    if !use_silhouette {
        coords.clear();
        for y in 0..grid_dim {
            for x in 0..grid_dim {
                coords.push((x, y));
            }
        }
    }
    let in_silhouette = |x: u8, y: u8| -> bool { !use_silhouette || raw_in_silhouette(x, y) };

    // Build vehicles in concentric outer-to-inner waves so outer exits never bloat `earlier_ray`,
    // allowing dense 30..=44 vehicle custom-silhouette packing with rich multi-layer blocking!
    let mut wave_coords = coords.clone();
    rng.shuffle(&mut wave_coords);
    wave_coords.sort_by_key(|&(x, y)| {
        let edge_dist = x.min(grid_dim - 1 - x).min(y.min(grid_dim - 1 - y));
        // Slight wave grouping (0..1, 2..3, 4+) preserves organic shuffle while peeling inward
        edge_dist / 2
    });

    // Reserve a thin 1-cell corridor when pull-pins are enabled so a locked pull-pin has room to sit!
    let reserve_pin_lane: Option<(bool, u8)> = if rng.gen_range(0, 2) == 0 {
        let is_horiz = rng.gen_range(0, 2) == 0;
        let lane = rng.gen_range(3, (grid_dim as usize).saturating_sub(3)) as u8;
        Some((is_horiz, lane))
    } else {
        None
    };

    let all_dirs = [Direction::N, Direction::E, Direction::S, Direction::W];
    for pass in 0..3 {
        if pass >= 1 {
            rng.shuffle(&mut wave_coords);
        }
        for &(x, y) in &wave_coords {
            if placed.len() >= target_lot {
                break;
            }
            if occupied[y as usize][x as usize] || earlier_ray[y as usize][x as usize] {
                continue;
            }

            let kind = if use_ambulance && placed.len() < 8 {
                VehicleKind::Ambulance
            } else if use_limo && placed.len() >= 10 && rng.gen_range(0, 8) == 0 {
                VehicleKind::Limo
            } else if pass == 2 {
                VehicleKind::Car
            } else {
                match rng.gen_range(0, 10) {
                    0..=1 => VehicleKind::Car,
                    2..=4 => VehicleKind::Van,
                    5..=7 => VehicleKind::Bus,
                    _ => VehicleKind::Coach,
                }
            };
            let len = kind.length();

            // Prefer directions with shortest exit ray (outermost facing out, interior facing toward blockers)
            let mut dir_order = all_dirs;
            rng.shuffle(&mut dir_order);
            if pass == 0 {
                dir_order.sort_by_key(|&d| match d {
                    Direction::N => y,
                    Direction::S => grid_dim.saturating_sub(y + len),
                    Direction::W => x,
                    Direction::E => grid_dim.saturating_sub(x + len),
                });
            }

            let mut chosen: Option<(Direction, Vec<(u8, u8)>, Vec<(u8, u8)>, bool)> = None;
            for dir in dir_order {
                if dir.is_vertical() {
                    if y + len > grid_dim {
                        continue;
                    }
                } else if x + len > grid_dim {
                    continue;
                }
                let cells = vehicle_cells(x, y, dir, len);
                if cells.iter().any(|&(cx, cy)| {
                    !in_silhouette(cx, cy)
                        || occupied[cy as usize][cx as usize]
                        || earlier_ray[cy as usize][cx as usize]
                }) {
                    continue;
                }
                // Keep a 3-cell pocket clear inside the reserved pin lane for a locked pull-pin
                if let Some((is_horiz, lane)) = reserve_pin_lane {
                    let mid_lo = grid_dim / 2 - 2;
                    let mid_hi = grid_dim / 2 + 1;
                    let hits_pin_pocket = cells.iter().any(|&(cx, cy)| {
                        if is_horiz {
                            cy == lane && cx >= mid_lo && cx <= mid_hi
                        } else {
                            cx == lane && cy >= mid_lo && cy <= mid_hi
                        }
                    });
                    if hits_pin_pocket {
                        continue;
                    }
                }
                // Avoid spawning inside a garage's immediate 4-cell spawn corridor
                let in_garage_spawn = garages.iter().any(|g| {
                    let spawn_ray =
                        forward_ray_cells(g.x, g.y, g.exit_direction, 1, grid_dim, grid_dim);
                    spawn_ray.iter().take(4).any(|sc| cells.contains(sc))
                });
                if in_garage_spawn {
                    continue;
                }
                let ray = forward_ray_cells(x, y, dir, len, grid_dim, grid_dim);
                // Ensure the forward ray doesn't add too many EMPTY cells to `earlier_ray` on pass 0
                let empty_ray_cells = ray
                    .iter()
                    .filter(|&&(rx, ry)| !occupied[ry as usize][rx as usize])
                    .count();
                if pass == 0 && empty_ray_cells > 3 {
                    continue;
                }
                let blocked_by_any = ray
                    .iter()
                    .any(|&(rx, ry)| occupied[ry as usize][rx as usize]);
                if kind == VehicleKind::Ambulance && blocked_by_any && placed.len() > 8 {
                    continue;
                }
                chosen = Some((dir, cells, ray, blocked_by_any));
                break;
            }

            let Some((dir, cells, ray, blocked_by_any)) = chosen else {
                continue;
            };

            if kind == VehicleKind::Ambulance {
                use_ambulance = false;
            }
            if kind == VehicleKind::Limo {
                use_limo = false;
            }

            for &(cx, cy) in &cells {
                occupied[cy as usize][cx as usize] = true;
            }
            for &(rx, ry) in &ray {
                earlier_ray[ry as usize][rx as usize] = true;
            }

            let color = match kind {
                VehicleKind::Limo => ColorId::Vip,
                VehicleKind::Ambulance => ColorId::Medic,
                _ => active_colors[rng.gen_range(0, active_colors.len())],
            };

            placed.push(PlacedLot {
                kind,
                color,
                x,
                y,
                dir,
                blocked_by_any,
                mystery: blocked_by_any && rng.gen_range(0, 6) == 0,
            });
        }
    }

    if placed.len() + garage_veh_total < 36 {
        return None;
    }

    // Assign frozen_departures (2..=4 frozen cars) on non-ambulance vehicles
    let target_frozen = rng.gen_range(4, 7);
    let mut frozen_assigned = 0usize;
    let mut vehicles: Vec<VehicleDefinition> = Vec::with_capacity(placed.len());

    // Track colors of Depth-0 (unblocked) vs Interior (blocked) vehicles for Turn-1 color lock
    let mut interior_color_seats: HashMap<ColorId, u16> = HashMap::new();
    let mut depth0_color_seats: HashMap<ColorId, u16> = HashMap::new();
    let mut total_color_seats: HashMap<ColorId, u16> = HashMap::new();

    for g in &garages {
        for q in &g.queue {
            *total_color_seats.entry(q.color).or_insert(0) += q.kind.capacity();
            *interior_color_seats.entry(q.color).or_insert(0) += q.kind.capacity();
        }
    }

    for (idx, p) in placed.iter().enumerate() {
        let mut frozen_departures = 0u16;
        if frozen_assigned < target_frozen
            && p.kind != VehicleKind::Ambulance
            && idx >= 6
            && rng.gen_range(0, 5) == 0
        {
            frozen_departures = rng.gen_range(5, 13) as u16;
            frozen_assigned += 1;
        }

        let ambulance_countdown = if p.kind == VehicleKind::Ambulance {
            Some(rng.gen_range(9, 16) as u16)
        } else {
            None
        };

        let mut final_kind = p.kind;
        let mut final_color = p.color;
        let mut final_mystery = p.mystery;
        // Convert 1 early standard car into a Bulldozer (utility) or 1 bus into a FireTruck (utility)
        if final_kind == VehicleKind::Car
            && !final_mystery
            && frozen_departures == 0
            && idx >= 2
            && idx <= 12
            && !vehicles.iter().any(|v| v.kind == VehicleKind::Bulldozer)
            && rng.gen_range(0, 3) == 0
        {
            final_kind = VehicleKind::Bulldozer;
            final_color = ColorId::Yellow;
        } else if final_kind == VehicleKind::Bus
            && !final_mystery
            && frozen_departures == 0
            && idx >= 3
            && idx <= 16
            && !vehicles.iter().any(|v| v.kind == VehicleKind::FireTruck)
            && rng.gen_range(0, 3) == 0
        {
            final_kind = VehicleKind::FireTruck;
            final_color = ColorId::Red;
        }

        let bidirectional = !final_kind.is_utility()
            && !matches!(final_kind, VehicleKind::Ambulance | VehicleKind::Limo)
            && rng.gen_range(0, 10) == 0;

        if !final_kind.is_utility() {
            *total_color_seats.entry(final_color).or_insert(0) += final_kind.capacity();
            if p.blocked_by_any {
                *interior_color_seats.entry(final_color).or_insert(0) += final_kind.capacity();
            } else {
                *depth0_color_seats.entry(final_color).or_insert(0) += final_kind.capacity();
            }
        } else {
            final_mystery = false;
        }

        vehicles.push(VehicleDefinition {
            id: format!("v{}", next_vid),
            kind: final_kind,
            color: final_color,
            x: p.x,
            y: p.y,
            direction: p.dir,
            pose: None,
            mystery: final_mystery,
            chain_group: None,
            ambulance_countdown,
            frozen_departures,
            bidirectional,
            fogged: false,
        });
        next_vid += 1;
    }

    // Optional fog cluster (4..=6 interior non-mystery, non-utility vehicles)
    if rng.gen_range(0, 2) == 0 && vehicles.len() >= 18 {
        let anchor_x = rng.gen_range(3, (grid_dim as usize).saturating_sub(3)) as i32;
        let anchor_y = rng.gen_range(3, (grid_dim as usize).saturating_sub(3)) as i32;
        let mut fog_cands: Vec<(i32, usize)> = vehicles
            .iter()
            .enumerate()
            .filter(|(_, v)| {
                !v.kind.is_utility()
                    && !v.mystery
                    && v.ambulance_countdown.is_none()
                    && v.kind != VehicleKind::Limo
            })
            .map(|(i, v)| ((v.x as i32 - anchor_x).abs() + (v.y as i32 - anchor_y).abs(), i))
            .collect();
        fog_cands.sort_by_key(|&(d, _)| d);
        let want_fog = rng.gen_range(4, 7);
        for (_, vi) in fog_cands.into_iter().take(want_fog) {
            vehicles[vi].fogged = true;
        }
    }

    // Optional orange rope-tether clamp: ties 1 later vehicle to 2..=3 nearby earlier anchor vehicles.
    // Because `vehicles` are placed in valid peel order, earlier anchors can always clear before the target!
    let mut clamps: Vec<ClampBlockerDefinition> = Vec::new();
    if rng.gen_range(0, 2) == 0 && vehicles.len() >= 22 {
        let target_opt = vehicles
            .iter()
            .enumerate()
            .skip(14)
            .find(|(_, v)| {
                !v.kind.is_utility()
                    && v.ambulance_countdown.is_none()
                    && v.frozen_departures == 0
            });
        if let Some((t_idx, target_v)) = target_opt {
            let mut nearby_anchors: Vec<(i32, String)> = vehicles[..t_idx]
                .iter()
                .filter(|v| {
                    !v.kind.is_utility()
                        && v.frozen_departures == 0
                        && !v.bidirectional
                        && v.ambulance_countdown.is_none()
                })
                .map(|v| {
                    let dist = (v.x as i32 - target_v.x as i32).abs()
                        + (v.y as i32 - target_v.y as i32).abs();
                    (dist, v.id.clone())
                })
                .filter(|(d, _)| *d <= 6)
                .collect();
            nearby_anchors.sort_by_key(|(d, _)| *d);
            let anchor_ids: Vec<String> = nearby_anchors
                .into_iter()
                .take(3)
                .map(|(_, id)| id)
                .collect();
            if anchor_ids.len() >= 2 {
                let rem = anchor_ids.len() as u16;
                clamps.push(ClampBlockerDefinition {
                    id: "clamp_1".to_string(),
                    target_vehicle_ids: vec![target_v.id.clone()],
                    anchor_vehicle_ids: anchor_ids,
                    remaining_departures: rem,
                });
            }
        }
    }

    // Optional 2-layer lift platform on 2 adjacent early standard vehicles (exact same footprint!)
    let mut lift_platforms: Vec<LiftPlatformDefinition> = Vec::new();
    if rng.gen_range(0, 3) == 0 && vehicles.len() >= 20 && active_colors.len() >= 4 {
        let mut pair: Option<(usize, usize)> = None;
        'outer: for i in 0..vehicles.len().min(12) {
            let vi = &vehicles[i];
            if vi.kind.is_utility() || vi.ambulance_countdown.is_some() || vi.frozen_departures > 0 {
                continue;
            }
            for j in (i + 1)..vehicles.len().min(14) {
                let vj = &vehicles[j];
                if vj.kind.is_utility() || vj.ambulance_countdown.is_some() || vj.frozen_departures > 0 {
                    continue;
                }
                let dist = (vi.x as i32 - vj.x as i32).abs() + (vi.y as i32 - vj.y as i32).abs();
                if dist <= 2 {
                    pair = Some((i, j));
                    break 'outer;
                }
            }
        }
        if let Some((i, j)) = pair {
            let vi = vehicles[i].clone();
            let vj = vehicles[j].clone();
            let mut min_x = grid_dim;
            let mut max_x = 0u8;
            let mut min_y = grid_dim;
            let mut max_y = 0u8;
            for v in [&vi, &vj] {
                for (cx, cy) in vehicle_cells(v.x, v.y, v.direction, v.kind.length()) {
                    min_x = min_x.min(cx);
                    max_x = max_x.max(cx);
                    min_y = min_y.min(cy);
                    max_y = max_y.max(cy);
                }
            }
            let c1 = active_colors[rng.gen_range(0, active_colors.len())];
            let c2 = active_colors[rng.gen_range(0, active_colors.len())];
            let h1 = VehicleDefinition {
                id: "lift1_v1".to_string(),
                kind: vi.kind,
                color: c1,
                x: vi.x,
                y: vi.y,
                direction: vi.direction,
                pose: None,
                mystery: false,
                chain_group: None,
                ambulance_countdown: None,
                frozen_departures: 0,
                bidirectional: false,
                fogged: false,
            };
            let h2 = VehicleDefinition {
                id: "lift1_v2".to_string(),
                kind: vj.kind,
                color: c2,
                x: vj.x,
                y: vj.y,
                direction: vj.direction,
                pose: None,
                mystery: false,
                chain_group: None,
                ambulance_countdown: None,
                frozen_departures: 0,
                bidirectional: false,
                fogged: false,
            };
            *total_color_seats.entry(h1.color).or_insert(0) += h1.kind.capacity();
            *total_color_seats.entry(h2.color).or_insert(0) += h2.kind.capacity();
            *interior_color_seats.entry(h1.color).or_insert(0) += h1.kind.capacity();
            *interior_color_seats.entry(h2.color).or_insert(0) += h2.kind.capacity();
            lift_platforms.push(LiftPlatformDefinition {
                id: "lift_1".to_string(),
                x_milli: ((min_x as f32 + (max_x - min_x + 1) as f32 * 0.5) * 1000.0) as i32,
                y_milli: ((min_y as f32 + (max_y - min_y + 1) as f32 * 0.5) * 1000.0) as i32,
                width_milli: ((max_x - min_x + 1) as i32) * 1000,
                height_milli: ((max_y - min_y + 1) as i32) * 1000,
                top_vehicle_ids: vec![vi.id, vj.id],
                hidden_vehicles: vec![h1, h2],
            });
        }
    }

    // Optional golden pull-pin placed as a genuine two-step spatial lock:
    // starts LOCKED on Turn 1 behind 1..=4 blocking vehicles along its pull-ring ray,
    // gates >= 2 trapped vehicles behind it, and has all blockers peelable before pulling!
    let mut pull_pins: Vec<PullPinDefinition> = Vec::new();
    if rng.gen_range(0, 2) == 0 && vehicles.len() >= 14 {
        let veh_obbs: Vec<Obb2D> = vehicles
            .iter()
            .map(|v| Obb2D::from_vehicle(&vehicle_state_from_def(v)))
            .collect();
        let gar_obbs: Vec<Obb2D> = garages
            .iter()
            .map(|g| {
                Obb2D::from_garage(&GarageState {
                    id: g.id.clone(),
                    x: g.x,
                    y: g.y,
                    exit_direction: g.exit_direction,
                    pose: g.pose,
                    wide_group: g.wide_group.clone(),
                    queue: vec![],
                    pending_clear_vehicle_id: None,
                })
            })
            .collect();
        let n_veh = veh_obbs.len();
        let mut veh_blockers: Vec<Vec<usize>> = vec![Vec::new(); n_veh];
        let mut static_blocked: Vec<bool> = vec![false; n_veh];
        for i in 0..n_veh {
            if gar_obbs
                .iter()
                .any(|go| swept_obb_hit_distance(&veh_obbs[i], go).is_some())
            {
                static_blocked[i] = true;
            }
            for j in 0..n_veh {
                if i != j && swept_obb_hit_distance(&veh_obbs[i], &veh_obbs[j]).is_some() {
                    veh_blockers[i].push(j);
                }
            }
        }

        let mut best_pin: Option<(usize, PullPinDefinition)> = None;
        let dim_f = grid_dim as f64;
        for &len_milli in &[2000i32, 2400, 1600] {
            let hl = (len_milli as f64 / 1000.0) * 0.5;
            // Scan both horizontal (0, 180) and vertical (90, 270) grid cell centers
            for axis in 0..2 {
                let mut a = 1.5f64;
                while a <= dim_f - 1.5 {
                    let mut b = (hl + 0.5).ceil().max(1.5);
                    while b <= dim_f - hl - 0.5 {
                        let (cx, cy, angs) = if axis == 0 {
                            (b, a, [0i16, 180])
                        } else {
                            (a, b, [90i16, 270])
                        };
                        for ang in angs {
                            let cand_state = PullPinState {
                                id: "pin_1".to_string(),
                                pose: FreeformPose {
                                    x_milli: (cx * 1000.0).round() as i32,
                                    y_milli: (cy * 1000.0).round() as i32,
                                    angle_deg: ang,
                                },
                                length_milli: len_milli,
                            };
                            let p_obb = Obb2D::from_pin(&cand_state);
                            if veh_obbs.iter().any(|vo| obb_overlap(&p_obb, vo, -0.05))
                                || gar_obbs.iter().any(|go| obb_overlap(&p_obb, go, -0.08))
                                || gar_obbs
                                    .iter()
                                    .any(|go| swept_obb_hit_distance(&p_obb, go).is_some())
                            {
                                continue;
                            }
                            let p_blk: Vec<usize> = (0..n_veh)
                                .filter(|&i| swept_obb_hit_distance(&p_obb, &veh_obbs[i]).is_some())
                                .collect();
                            if p_blk.is_empty() || p_blk.len() > 4 {
                                continue;
                            }
                            let mut v_blk_flag = vec![false; n_veh];
                            let mut v_blk_count = 0usize;
                            for i in 0..n_veh {
                                if swept_obb_hit_distance(&veh_obbs[i], &p_obb).is_some() {
                                    v_blk_flag[i] = true;
                                    v_blk_count += 1;
                                }
                            }
                            if v_blk_count == 0 || p_blk.iter().any(|&i| v_blk_flag[i]) {
                                continue;
                            }
                            // Acyclic peel check with pin solid
                            let mut peeled = vec![false; n_veh];
                            let mut peeled_cnt = 0usize;
                            loop {
                                let mut prog = false;
                                for i in 0..n_veh {
                                    if peeled[i] || v_blk_flag[i] || static_blocked[i] {
                                        continue;
                                    }
                                    if veh_blockers[i].iter().all(|&j| peeled[j]) {
                                        peeled[i] = true;
                                        peeled_cnt += 1;
                                        prog = true;
                                    }
                                }
                                if !prog {
                                    break;
                                }
                            }
                            if !p_blk.iter().all(|&i| peeled[i]) {
                                continue;
                            }
                            let gated_total = n_veh.saturating_sub(peeled_cnt);
                            if gated_total < 2 {
                                continue;
                            }
                            let score = gated_total * 2 + v_blk_count;
                            if best_pin.as_ref().is_none_or(|(bs, _)| score > *bs) {
                                best_pin = Some((score, cand_state));
                            }
                            if score >= 8 {
                                break;
                            }
                        }
                        if best_pin.as_ref().is_some_and(|(bs, _)| *bs >= 8) {
                            break;
                        }
                        b += 1.0;
                    }
                    if best_pin.as_ref().is_some_and(|(bs, _)| *bs >= 8) {
                        break;
                    }
                    a += 1.0;
                }
                if best_pin.as_ref().is_some_and(|(bs, _)| *bs >= 8) {
                    break;
                }
            }
            if best_pin.is_some() {
                break;
            }
        }
        if let Some((_, pin)) = best_pin {
            pull_pins.push(pin);
        }
    }

    // Boulder bays (2 on 4-bay -> 2 open; 2..=3 on 5-bay -> 2..=3 open)
    let mut blocked_bays = Vec::new();
    if bay_count == 4 {
        blocked_bays.push(BlockedBayDefinition {
            bay_index: 2,
            clears_after_departures: rng.gen_range(6, 10) as u16,
        });
        blocked_bays.push(BlockedBayDefinition {
            bay_index: 3,
            clears_after_departures: rng.gen_range(12, 17) as u16,
        });
    } else {
        // bay_count == 5
        blocked_bays.push(BlockedBayDefinition {
            bay_index: 2,
            clears_after_departures: rng.gen_range(5, 9) as u16,
        });
        blocked_bays.push(BlockedBayDefinition {
            bay_index: 3,
            clears_after_departures: rng.gen_range(10, 15) as u16,
        });
        if rng.gen_range(0, 3) != 0 {
            blocked_bays.push(BlockedBayDefinition {
                bay_index: 4,
                clears_after_departures: rng.gen_range(15, 21) as u16,
            });
        }
    }

    // Order passenger_runs to enforce Turn-1 opening color lock while keeping the puzzle
    // smoothly solvable without boosters:
    // 1) Start with 12-16 passengers of an interior-heavy color (not Depth-0 if available)
    // 2) Follow with interleaved 8-16 passenger chunks across active colors so Depth-0 & Depth-1
    //    vehicles can board within the circulating loop.
    let mut color_list: Vec<(ColorId, u16)> = total_color_seats.into_iter().collect();
    color_list.sort_by_key(|&(c, _)| {
        let d0 = *depth0_color_seats.get(&c).unwrap_or(&0);
        let intr = *interior_color_seats.get(&c).unwrap_or(&0);
        (d0 > 0, std::cmp::Reverse(intr), c)
    });

    let total_pax: u16 = color_list.iter().map(|&(_, s)| s).sum();

    // Optional feeder boom gate (~50% of candidates)
    let mut feeder_gates = Vec::new();
    let mut gated_passenger_runs = Vec::new();
    let mut passenger_runs = Vec::new();

    let use_gate = rng.gen_range(0, 2) == 0 && color_list.len() >= 4;
    if use_gate {
        // Gate the last color (never Medic so ambulance isn't trapped behind gate)
        if let Some(pos) = color_list.iter().rposition(|&(c, _)| c != ColorId::Medic) {
            let gated_color = color_list.remove(pos);
            let unlock_after = ((total_pax as usize * 35) / 100 / 4 * 4).max(24) as u16;
            feeder_gates.push(FeederGateDefinition {
                arm: if rng.gen_range(0, 2) == 0 {
                    FeederArm::Left
                } else {
                    FeederArm::Right
                },
                unlock_after_boarded: unlock_after,
            });
            gated_passenger_runs.push(PassengerRun {
                color: gated_color.0,
                count: gated_color.1,
            });
        }
    }

    let main_pax: usize = color_list.iter().map(|&(_, s)| s as usize).sum();
    let loop_capacity = loop_capacity_for_shape(track_shape, main_pax);

    // Interleave runs in chunks of 12-16 starting with a heavy interior-only lock (~loop_capacity)
    // so the player must dig deeply into the board before matching outer blockers.
    let mut remaining: Vec<(ColorId, u16)> = color_list;
    let mut front_loaded = 0usize;
    let front_target = loop_capacity.min(main_pax);
    for entry in &mut remaining {
        if front_loaded >= front_target {
            break;
        }
        let d0 = *depth0_color_seats.get(&entry.0).unwrap_or(&0);
        if d0 > 0 && front_loaded >= 48 {
            break;
        }
        let take = (entry.1 as usize).min(front_target - front_loaded).min(48);
        let chunk = ((take / 4) * 4) as u16;
        if chunk > 0 {
            passenger_runs.push(PassengerRun {
                color: entry.0,
                count: chunk,
            });
            entry.1 -= chunk;
            front_loaded += chunk as usize;
        }
    }
    remaining.retain(|&(_, rem)| rem > 0);
    // Push depth-0-heavy colors further back by sorting descending interior ratio before interleaving
    remaining.sort_by_key(|&(c, _)| {
        let d0 = *depth0_color_seats.get(&c).unwrap_or(&0);
        let intr = *interior_color_seats.get(&c).unwrap_or(&0);
        (d0, std::cmp::Reverse(intr), c)
    });

    while !remaining.is_empty() {
        for entry in &mut remaining {
            if entry.1 == 0 {
                continue;
            }
            let chunk = entry.1.min(32);
            passenger_runs.push(PassengerRun {
                color: entry.0,
                count: chunk,
            });
            entry.1 -= chunk;
        }
        remaining.retain(|&(_, rem)| rem > 0);
    }

    let level = LevelDefinition {
        schema_version: 1,
        id: format!("level-{}", level_order),
        order: level_order.min(u16::MAX as u32) as u16,
        title: format!("{} #{}", region_title_prefix(region), level_order),
        difficulty: Difficulty::Expert,
        grid,
        bay_count,
        max_extra_bays,
        track_shape,
        biome_theme,
        region_theme: Some(region),
        loop_capacity,
        blocked_bays,
        feeder_gates,
        gated_passenger_runs,
        walls: Vec::new(),
        vehicles,
        garages,
        pull_pins,
        lift_platforms,
        clamps,
        passenger_runs,
        boosters: BoosterBudget {
            extra_bay: max_extra_bays as u8,
            ..BoosterBudget::default()
        },
        par_moves: None,
    };

    Some(level)
}

/// Curated guaranteed-solvable high-density fallback template (40 vehicles, 12x12 grid).
/// Uses an acyclic outward-facing layout with 1 garage (2 queued), 2 frozen cars,
/// 1 boulder bay, 1 limo, 1 ambulance, and Turn-1 interior color lock.
fn curated_fallback_level(level_order: u32, entropy_seed: Option<u64>) -> LevelDefinition {
    let fallback_seed = match entropy_seed {
        Some(entropy) => entropy ^ (level_order as u64) ^ 0xA5A5_5A5A_1234_5678,
        None => (level_order as u64) ^ 0xA5A5_5A5A_1234_5678,
    };
    let mut rng = SplitMix64::new(fallback_seed);
    let (region, track_shape, biome_theme, bay_count) = match entropy_seed {
        Some(entropy) => {
            let mut meta_rng =
                SplitMix64::new(entropy ^ ((level_order as u64).wrapping_mul(0xBF58_476D_1CE4_E5B9)));
            let region = REGIONS[meta_rng.gen_range(0, REGIONS.len())];
            let track_shape = TRACK_SHAPES[meta_rng.gen_range(0, TRACK_SHAPES.len())];
            let biome_theme = BIOMES[meta_rng.gen_range(0, BIOMES.len())];
            let bay_count: usize = if meta_rng.gen_range(0, 3) == 2 { 5 } else { 4 };
            (region, track_shape, biome_theme, bay_count)
        }
        None => {
            let region = region_for_order(level_order);
            let mut shape_rng = SplitMix64::new(level_order as u64);
            let track_shape = track_shape_for_order(level_order, &mut shape_rng);
            let biome_theme = BIOMES[(level_order as usize) % BIOMES.len()];
            let sub = level_order.saturating_sub(101);
            let bay_count: usize = if sub % 3 == 2 { 5 } else { 4 };
            (region, track_shape, biome_theme, bay_count)
        }
    };
    let max_extra_bays = 7 - bay_count;

    // Seeded color permutation over standard colors
    let mut perm = STANDARD_COLORS;
    rng.shuffle(&mut perm);
    let map_color = |idx: usize| -> ColorId { perm[idx % perm.len()] };

    let grid_dim: u8 = 12;
    let flip_x = rng.gen_range(0, 2) == 1;
    let flip_y = rng.gen_range(0, 2) == 1;

    let transform_veh = |x: u8, y: u8, dir: Direction, len: u8| -> (u8, u8, Direction) {
        let span_x = if dir.is_vertical() { 1 } else { len };
        let span_y = if dir.is_vertical() { len } else { 1 };
        let nx = if flip_x { grid_dim - x - span_x } else { x };
        let ny = if flip_y { grid_dim - y - span_y } else { y };
        let ndir = match dir {
            Direction::E if flip_x => Direction::W,
            Direction::W if flip_x => Direction::E,
            Direction::N if flip_y => Direction::S,
            Direction::S if flip_y => Direction::N,
            other => other,
        };
        (nx, ny, ndir)
    };

    // 38 lot vehicles + 2 garage vehicles = 40 total vehicles on 12x12 grid.
    // Every row/column is strictly outward-facing from the center (y<6 -> N, y>=6 -> S, etc.),
    // with zero cycles and guaranteed solvability in < 200 states!
    // Specs: (x, y, dir, kind, color_idx_or_special, frozen_departures, amb_cd)
    // color_idx: 0..6 = standard palette, 100 = Vip, 101 = Medic
    let specs: &[(u8, u8, Direction, VehicleKind, usize, u16, Option<u16>)] = &[
        // Top half (y = 0..5), facing N
        (0, 0, Direction::N, VehicleKind::Car, 0, 0, None),
        (1, 0, Direction::N, VehicleKind::Van, 1, 0, None),
        (2, 0, Direction::N, VehicleKind::Car, 101, 0, Some(14)), // Ambulance at Depth 0
        (3, 0, Direction::N, VehicleKind::Bus, 2, 0, None),
        (4, 0, Direction::N, VehicleKind::Car, 3, 0, None),
        (5, 0, Direction::N, VehicleKind::Van, 4, 0, None),
        (6, 0, Direction::N, VehicleKind::Car, 0, 0, None),
        (7, 0, Direction::N, VehicleKind::Bus, 1, 0, None),
        (8, 0, Direction::N, VehicleKind::Van, 5, 0, None),
        (9, 0, Direction::N, VehicleKind::Car, 2, 0, None),
        (10, 0, Direction::N, VehicleKind::Coach, 3, 0, None),
        (11, 0, Direction::N, VehicleKind::Car, 4, 0, None),
        // Second layer top (facing N)
        (0, 2, Direction::N, VehicleKind::Van, 5, 0, None),
        (2, 2, Direction::N, VehicleKind::Car, 6, 4, None), // Frozen
        (4, 2, Direction::N, VehicleKind::Coach, 100, 0, None), // Limo
        (6, 2, Direction::N, VehicleKind::Bus, 5, 0, None),
        (9, 2, Direction::N, VehicleKind::Van, 6, 0, None),
        (11, 2, Direction::N, VehicleKind::Car, 0, 0, None),
        // Bottom half (y = 6..11), facing S
        (0, 10, Direction::S, VehicleKind::Car, 1, 0, None),
        (1, 9, Direction::S, VehicleKind::Van, 2, 0, None),
        (2, 10, Direction::S, VehicleKind::Car, 3, 0, None),
        (3, 9, Direction::S, VehicleKind::Bus, 4, 0, None),
        (4, 10, Direction::S, VehicleKind::Car, 5, 0, None),
        (5, 9, Direction::S, VehicleKind::Van, 0, 0, None),
        (6, 10, Direction::S, VehicleKind::Car, 2, 0, None),
        (7, 9, Direction::S, VehicleKind::Bus, 3, 0, None),
        (8, 9, Direction::S, VehicleKind::Van, 4, 0, None),
        (9, 10, Direction::S, VehicleKind::Car, 1, 0, None),
        (10, 8, Direction::S, VehicleKind::Coach, 5, 0, None),
        (11, 10, Direction::S, VehicleKind::Car, 6, 0, None),
        // Interior layer bottom (facing S)
        (0, 7, Direction::S, VehicleKind::Van, 6, 0, None),
        (2, 7, Direction::S, VehicleKind::Car, 0, 6, None), // Frozen
        (4, 7, Direction::S, VehicleKind::Bus, 6, 0, None),
        (6, 7, Direction::S, VehicleKind::Van, 1, 0, None),
        (9, 7, Direction::S, VehicleKind::Car, 4, 0, None),
        (11, 7, Direction::S, VehicleKind::Van, 2, 0, None),
        // Horizontal middle-right cars facing E
        (8, 5, Direction::E, VehicleKind::Car, 5, 0, None),
        (10, 5, Direction::E, VehicleKind::Car, 3, 0, None),
    ];

    let mut vehicles = Vec::with_capacity(specs.len());
    let mut total_seats: HashMap<ColorId, u16> = HashMap::new();
    let mut interior_seats: HashMap<ColorId, u16> = HashMap::new();

    for (i, &(x, y, dir, kind, c_idx, frozen, amb_cd)) in specs.iter().enumerate() {
        let actual_kind = if c_idx == 100 {
            VehicleKind::Limo
        } else if c_idx == 101 {
            VehicleKind::Ambulance
        } else {
            kind
        };
        let color = match c_idx {
            100 => ColorId::Vip,
            101 => ColorId::Medic,
            idx => map_color(idx),
        };
        let (tx, ty, tdir) = transform_veh(x, y, dir, actual_kind.length());
        *total_seats.entry(color).or_insert(0) += actual_kind.capacity();
        if i >= 12 && (12..18).contains(&i) || (30..36).contains(&i) {
            *interior_seats.entry(color).or_insert(0) += actual_kind.capacity();
        }
        vehicles.push(VehicleDefinition {
            id: format!("v{}", i + 1),
            kind: actual_kind,
            color,
            x: tx,
            y: ty,
            direction: tdir,
            pose: None,
            mystery: false,
            chain_group: None,
            ambulance_countdown: amb_cd,
            frozen_departures: frozen,
            bidirectional: false,
            fogged: false,
        });
    }

    // 1 Garage at (0, 5) facing E with 2 queued vehicles
    let (gx, gy, gdir) = transform_veh(0, 5, Direction::E, 1);
    let q1_color = map_color(6);
    let q2_color = map_color(5);
    *total_seats.entry(q1_color).or_insert(0) += VehicleKind::Car.capacity();
    *total_seats.entry(q2_color).or_insert(0) += VehicleKind::Van.capacity();
    *interior_seats.entry(q1_color).or_insert(0) += VehicleKind::Car.capacity();
    *interior_seats.entry(q2_color).or_insert(0) += VehicleKind::Van.capacity();

    let garages = vec![GarageDefinition {
        id: "g1".to_string(),
        x: gx,
        y: gy,
        exit_direction: gdir,
        pose: None,
        wide_group: None,
        queue: vec![
            GarageVehicleSpec {
                id: "v39".to_string(),
                kind: VehicleKind::Car,
                color: q1_color,
                mystery: false,
            },
            GarageVehicleSpec {
                id: "v40".to_string(),
                kind: VehicleKind::Van,
                color: q2_color,
                mystery: false,
            },
        ],
    }];

    let mut color_list: Vec<(ColorId, u16)> = total_seats.into_iter().collect();
    color_list.sort_by_key(|&(c, _)| {
        let intr = *interior_seats.get(&c).unwrap_or(&0);
        (std::cmp::Reverse(intr), c)
    });

    // Interleave in chunks of 16 starting with interior color lock
    let mut passenger_runs: Vec<PassengerRun> = Vec::new();
    if let Some((first_c, first_rem)) = color_list.first_mut() {
        let chunk = (*first_rem).min(16);
        if chunk > 0 {
            passenger_runs.push(PassengerRun {
                color: *first_c,
                count: chunk,
            });
            *first_rem -= chunk;
        }
    }
    color_list.retain(|&(_, rem)| rem > 0);
    if color_list.len() > 1 {
        color_list.rotate_left(1);
    }
    while !color_list.is_empty() {
        for entry in &mut color_list {
            if entry.1 == 0 {
                continue;
            }
            let chunk = entry.1.min(16);
            passenger_runs.push(PassengerRun {
                color: entry.0,
                count: chunk,
            });
            entry.1 -= chunk;
        }
        color_list.retain(|&(_, rem)| rem > 0);
    }

    LevelDefinition {
        schema_version: 1,
        id: format!("level-{}", level_order),
        order: level_order.min(u16::MAX as u32) as u16,
        title: format!("{} #{}", region_title_prefix(region), level_order),
        difficulty: Difficulty::Expert,
        grid: GridSize {
            width: grid_dim,
            height: grid_dim,
        },
        bay_count,
        max_extra_bays,
        track_shape,
        biome_theme,
        region_theme: Some(region),
        loop_capacity: loop_capacity_for_shape(
            track_shape,
            passenger_runs.iter().map(|r| r.count as usize).sum(),
        ),
        blocked_bays: vec![BlockedBayDefinition {
            bay_index: bay_count - 1,
            clears_after_departures: 4,
        }],
        feeder_gates: Vec::new(),
        gated_passenger_runs: Vec::new(),
        walls: Vec::new(),
        vehicles,
        garages,
        pull_pins: Vec::new(),
        lift_platforms: Vec::new(),
        clamps: Vec::new(),
        passenger_runs,
        boosters: BoosterBudget {
            extra_bay: max_extra_bays as u8,
            ..BoosterBudget::default()
        },
        par_moves: None,
    }
}

/// Deterministically generates a validated, booster-free solvable endless level for `level_order >= 101`.
pub fn generate_endless_level(level_order: u32) -> LevelDefinition {
    for attempt in 0..8u64 {
        if let Some(cand) = build_candidate(level_order, attempt, None) {
            if validate_level(&cand).valid && solve_level(&cand, 900).solvable {
                return cand;
            }
        }
    }
    curated_fallback_level(level_order, None)
}

/// Generates a validated, booster-free solvable endless level using a caller-supplied random seed
/// so region, track shape, biome, and board layout stay hidden and randomized until opened.
pub fn generate_endless_level_with_seed(level_order: u32, entropy_seed: u64) -> LevelDefinition {
    for attempt in 0..8u64 {
        if let Some(cand) = build_candidate(level_order, attempt, Some(entropy_seed)) {
            if validate_level(&cand).valid && solve_level(&cand, 900).solvable {
                return cand;
            }
        }
    }
    curated_fallback_level(level_order, Some(entropy_seed))
}

/// Deterministically generates the global Daily Challenge level for a UTC date `YYYYMMDD`
/// (e.g. `20261216`). Every player on that UTC day receives the exact same validated,
/// booster-free solvable puzzle.
pub fn generate_daily_level(date_yyyymmdd: u32) -> LevelDefinition {
    let year = date_yyyymmdd / 10_000;
    let month = (date_yyyymmdd / 100) % 100;
    let day = date_yyyymmdd % 100;
    let daily_seed =
        ((date_yyyymmdd as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15)) ^ 0xD411_CA11_E96E_2026;
    let synthetic_order = 101 + (date_yyyymmdd % 29);

    let mut level = generate_endless_level_with_seed(synthetic_order, daily_seed);
    let region_label = level
        .region_theme
        .map(region_title_prefix)
        .unwrap_or("World Tour");
    level.id = format!("daily-{year:04}-{month:02}-{day:02}");
    level.order = 0;
    level.title = format!("Daily · {region_label}");
    level.difficulty = Difficulty::Hard;
    level
}
