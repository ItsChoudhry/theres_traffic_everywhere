use crate::types::{
    Direction, FreeformPose, GarageState, GridPoint, PullPinState, VehicleKind, VehicleState,
};

/// 2D Oriented Bounding Box in grid-cell coordinates (+X right, +Y down/South).
#[derive(Debug, Clone, Copy)]
pub struct Obb2D {
    pub cx: f64,
    pub cy: f64,
    /// Unit forward direction vector along the vehicle's nose.
    pub fx: f64,
    pub fy: f64,
    /// Unit right direction vector perpendicular to forward.
    pub rx: f64,
    pub ry: f64,
    /// Half-length along forward axis.
    pub hl: f64,
    /// Half-width along right axis.
    pub hw: f64,
}

#[derive(Debug, Clone)]
pub struct BlockerHit {
    pub cell: Option<GridPoint>,
    pub vehicle_id: Option<String>,
    /// Exact bumper-to-bumper forward travel distance in grid-cell milliunits (1000 = 1.0 cell).
    pub clear_distance_milli: i32,
}

impl Obb2D {
    pub fn from_pose(cx: f64, cy: f64, angle_deg: i16, kind: VehicleKind) -> Self {
        let rad = (angle_deg as f64).to_radians();
        let fx = rad.cos();
        let fy = rad.sin();
        let rx = -fy;
        let ry = fx;
        let (hw, hl) = match kind {
            VehicleKind::Car => (0.40, 0.82),
            VehicleKind::Van => (0.41, 1.12),
            VehicleKind::Bus => (0.42, 1.38),
            VehicleKind::Coach => (0.43, 1.84),
            VehicleKind::Limo => (0.42, 1.88),
            VehicleKind::Ambulance => (0.40, 0.84),
            VehicleKind::Bulldozer => (0.40, 0.82),
            VehicleKind::FireTruck => (0.42, 1.34),
        };
        Self {
            cx,
            cy,
            fx,
            fy,
            rx,
            ry,
            hl,
            hw,
        }
    }

    pub fn from_vehicle(v: &VehicleState) -> Self {
        if let Some(p) = v.pose {
            Self::from_pose(
                p.x_milli as f64 / 1000.0,
                p.y_milli as f64 / 1000.0,
                p.angle_deg,
                v.kind,
            )
        } else {
            let is_vert = v.direction.is_vertical();
            let cx = if is_vert {
                v.x as f64 + 0.5
            } else {
                v.x as f64 + (v.length as f64) * 0.5
            };
            let cy = if is_vert {
                v.y as f64 + (v.length as f64) * 0.5
            } else {
                v.y as f64 + 0.5
            };
            let angle_deg = direction_to_angle_deg(v.direction);
            Self::from_pose(cx, cy, angle_deg, v.kind)
        }
    }

    pub fn from_grid_cell(pt: GridPoint) -> Self {
        Self {
            cx: pt.x as f64 + 0.5,
            cy: pt.y as f64 + 0.5,
            fx: 1.0,
            fy: 0.0,
            rx: 0.0,
            ry: 1.0,
            hl: 0.44,
            hw: 0.44,
        }
    }

    pub fn from_garage(g: &GarageState) -> Self {
        if let Some(p) = g.pose {
            let rad = (p.angle_deg as f64).to_radians();
            let fx = rad.cos();
            let fy = rad.sin();
            Self {
                cx: p.x_milli as f64 / 1000.0,
                cy: p.y_milli as f64 / 1000.0,
                fx,
                fy,
                rx: -fy,
                ry: fx,
                hl: 0.46,
                hw: 0.46,
            }
        } else {
            Self::from_grid_cell(GridPoint { x: g.x, y: g.y })
        }
    }

    pub fn from_pin(pin: &PullPinState) -> Self {
        let rad = (pin.pose.angle_deg as f64).to_radians();
        let fx = rad.cos();
        let fy = rad.sin();
        Self {
            cx: pin.pose.x_milli as f64 / 1000.0,
            cy: pin.pose.y_milli as f64 / 1000.0,
            fx,
            fy,
            rx: -fy,
            ry: fx,
            hl: (pin.length_milli as f64 / 1000.0) * 0.5,
            hw: 0.24,
        }
    }

    #[inline]
    pub fn proj_radius(&self, ax: f64, ay: f64) -> f64 {
        (self.fx * ax + self.fy * ay).abs() * self.hl
            + (self.rx * ax + self.ry * ay).abs() * self.hw
    }

    pub fn corners(&self) -> [(f64, f64); 4] {
        let dfx = self.fx * self.hl;
        let dfy = self.fy * self.hl;
        let drx = self.rx * self.hw;
        let dry = self.ry * self.hw;
        [
            (self.cx + dfx + drx, self.cy + dfy + dry),
            (self.cx + dfx - drx, self.cy + dfy - dry),
            (self.cx - dfx + drx, self.cy - dfy + dry),
            (self.cx - dfx - drx, self.cy - dfy - dry),
        ]
    }
}

pub fn direction_to_angle_deg(dir: Direction) -> i16 {
    match dir {
        Direction::E => 0,
        Direction::S => 90,
        Direction::W => 180,
        Direction::N => 270,
    }
}

pub fn angle_deg_to_nearest_direction(angle_deg: i16) -> Direction {
    let a = ((angle_deg % 360) + 360) % 360;
    if (45..135).contains(&a) {
        Direction::S
    } else if (135..225).contains(&a) {
        Direction::W
    } else if (225..315).contains(&a) {
        Direction::N
    } else {
        Direction::E
    }
}

/// Static 4-axis SAT overlap test between two 2D OBBs (with tiny epsilon shrinkage so touching boxes don't false-trigger).
pub fn obb_overlap(a: &Obb2D, b: &Obb2D, margin: f64) -> bool {
    let dx = b.cx - a.cx;
    let dy = b.cy - a.cy;
    let axes = [(a.fx, a.fy), (a.rx, a.ry), (b.fx, b.fy), (b.rx, b.ry)];
    for (ax, ay) in axes {
        let d = (dx * ax + dy * ay).abs();
        let r_sum = a.proj_radius(ax, ay) + b.proj_radius(ax, ay) - margin;
        if d >= r_sum {
            return false;
        }
    }
    true
}

/// Analytical 4-axis Swept-SAT raycast: returns the exact non-negative travel distance `t >= 0`
/// along `mover`'s forward axis `(mover.fx, mover.fy)` at which `mover` first makes contact with `obstacle`.
/// Returns `None` if `mover` clears `obstacle` completely along its forward ray!
pub fn swept_obb_hit_distance(mover: &Obb2D, obstacle: &Obb2D) -> Option<f64> {
    let dx = obstacle.cx - mover.cx;
    let dy = obstacle.cy - mover.cy;
    let axes = [
        (mover.fx, mover.fy),
        (mover.rx, mover.ry),
        (obstacle.fx, obstacle.fy),
        (obstacle.rx, obstacle.ry),
    ];

    let mut t_enter = 0.0_f64;
    let mut t_exit = f64::INFINITY;
    // Strict blocking buffer: negative epsilon slightly expands the swept corridor so any
    // vehicle that visually looks close to clipping a neighbor blocks instead of squeezing past.
    const EPS_R: f64 = -0.015;

    for (ax, ay) in axes {
        let d0 = dx * ax + dy * ay;
        let v = mover.fx * ax + mover.fy * ay;
        let r_sum = (mover.proj_radius(ax, ay) + obstacle.proj_radius(ax, ay) - EPS_R).max(0.01);

        if v.abs() < 1e-9 {
            if d0.abs() >= r_sum {
                return None;
            }
        } else {
            let t1 = (d0 - r_sum) / v;
            let t2 = (d0 + r_sum) / v;
            let (lo, hi) = if t1 <= t2 { (t1, t2) } else { (t2, t1) };
            if lo > t_enter {
                t_enter = lo;
            }
            if hi < t_exit {
                t_exit = hi;
            }
            if t_enter >= t_exit {
                return None;
            }
        }
    }

    if t_exit > 1e-5 && t_enter < t_exit {
        Some(t_enter.max(0.0))
    } else {
        None
    }
}

/// Minimum center-to-OBB / OBB-to-OBB proximity helper for mystery vehicle reveals on freeform boards.
pub fn obb_within_reveal_distance(a: &Obb2D, b: &Obb2D, pad: f64) -> bool {
    let mut expanded = *a;
    expanded.hl += pad;
    expanded.hw += pad;
    obb_overlap(&expanded, b, 0.0)
}

pub fn normalize_pose(pose: FreeformPose) -> FreeformPose {
    FreeformPose {
        x_milli: pose.x_milli,
        y_milli: pose.y_milli,
        angle_deg: ((pose.angle_deg % 360) + 360) % 360,
    }
}

/// Computes the exact freeform spawn pose for a vehicle emerging from an angled garage.
pub fn freeform_garage_spawn_pose(garage_pose: FreeformPose, kind: VehicleKind) -> FreeformPose {
    let rad = (garage_pose.angle_deg as f64).to_radians();
    let hl = match kind {
        VehicleKind::Car => 0.82,
        VehicleKind::Van => 1.12,
        VehicleKind::Bus => 1.38,
        VehicleKind::Coach => 1.84,
        VehicleKind::Limo => 1.88,
        VehicleKind::Ambulance => 0.84,
        VehicleKind::Bulldozer => 0.82,
        VehicleKind::FireTruck => 1.34,
    };
    let offset = 0.50 + hl + 0.08;
    let cx = garage_pose.x_milli as f64 / 1000.0 + rad.cos() * offset;
    let cy = garage_pose.y_milli as f64 / 1000.0 + rad.sin() * offset;
    FreeformPose {
        x_milli: (cx * 1000.0).round() as i32,
        y_milli: (cy * 1000.0).round() as i32,
        angle_deg: ((garage_pose.angle_deg % 360) + 360) % 360,
    }
}
