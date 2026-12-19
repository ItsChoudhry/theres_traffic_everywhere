import json
import math
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LEVELS_DIR = ROOT / "levels"

ALL_COLORS = ["red", "blue", "cyan", "yellow", "green", "purple", "orange", "pink", "teal", "brown", "navy", "lavender"]
TRACK_SHAPES = ["oval", "capsule", "heart", "arch", "kidney"]
UTILITY_KINDS = ("bulldozer",)

# Exact OBB extents matching crates/bus-engine/src/obb.rs
OBB_DIMS = {
    "car": (0.40, 0.82, 2, 8),
    "van": (0.41, 1.12, 3, 16),
    "bus": (0.42, 1.38, 3, 24),
    "coach": (0.43, 1.84, 4, 40),
    "limo": (0.42, 1.88, 4, 24),
    "ambulance": (0.40, 0.84, 2, 8),
    "bulldozer": (0.40, 0.82, 2, 0),
    "fireTruck": (0.42, 1.34, 3, 24),
}


def make_pin_obb(cx, cy, angle_deg, length=2.8, hw=0.20):
    rad = math.radians(angle_deg)
    fx, fy = math.cos(rad), math.sin(rad)
    rx, ry = -fy, fx
    return (cx, cy, fx, fy, rx, ry, length * 0.5, hw)


def make_garage_obb(cx, cy, angle_deg):
    rad = math.radians(angle_deg)
    fx, fy = math.cos(rad), math.sin(rad)
    rx, ry = -fy, fx
    return (cx, cy, fx, fy, rx, ry, 0.46, 0.46)


def freeform_garage_spawn_center(gx, gy, angle_deg, kind):
    rad = math.radians(angle_deg)
    hl = OBB_DIMS[kind][1]
    offset = 0.50 + hl + 0.08
    return gx + math.cos(rad) * offset, gy + math.sin(rad) * offset


def make_obb(cx, cy, angle_deg, kind):
    rad = math.radians(angle_deg)
    fx, fy = math.cos(rad), math.sin(rad)
    rx, ry = -fy, fx
    hw, hl, _, _ = OBB_DIMS[kind]
    return (cx, cy, fx, fy, rx, ry, hl, hw)


def proj_radius(obb, ax, ay):
    _, _, fx, fy, rx, ry, hl, hw = obb
    return abs(fx * ax + fy * ay) * hl + abs(rx * ax + ry * ay) * hw


def obb_overlap(a, b, margin=-0.04):
    """Negative margin expands boxes slightly so generated layouts have crisp visual gaps!"""
    dx = b[0] - a[0]
    dy = b[1] - a[1]
    for ax, ay in ((a[2], a[3]), (a[4], a[5]), (b[2], b[3]), (b[4], b[5])):
        d = abs(dx * ax + dy * ay)
        r_sum = proj_radius(a, ax, ay) + proj_radius(b, ax, ay) - margin
        if d >= r_sum:
            return False
    return True


def obb_in_bounds(obb, w, h, pad=0.18):
    cx, cy, fx, fy, rx, ry, hl, hw = obb
    for sf in (-1, 1):
        for sr in (-1, 1):
            px = cx + sf * fx * hl + sr * rx * hw
            py = cy + sf * fy * hl + sr * ry * hw
            if px < -pad or py < -pad or px > w + pad or py > h + pad:
                return False
    return True


def swept_hit(mover, obs):
    dx = obs[0] - mover[0]
    dy = obs[1] - mover[1]
    t_enter = 0.0
    t_exit = float("inf")
    eps_r = -0.017
    for ax, ay in ((mover[2], mover[3]), (mover[4], mover[5]), (obs[2], obs[3]), (obs[4], obs[5])):
        d0 = dx * ax + dy * ay
        v = mover[2] * ax + mover[3] * ay
        r_sum = max(0.01, proj_radius(mover, ax, ay) + proj_radius(obs, ax, ay) - eps_r)
        if abs(v) < 1e-9:
            if abs(d0) >= r_sum:
                return None
        else:
            t1 = (d0 - r_sum) / v
            t2 = (d0 + r_sum) / v
            lo, hi = (t1, t2) if t1 <= t2 else (t2, t1)
            if lo > t_enter:
                t_enter = lo
            if hi < t_exit:
                t_exit = hi
            if t_enter >= t_exit:
                return None
    if t_exit > 1e-5 and t_enter < t_exit:
        return max(0.0, t_enter)
    return None


def angle_to_dir(angle_deg):
    a = angle_deg % 360
    if 45 <= a < 135:
        return "S"
    if 135 <= a < 225:
        return "W"
    if 225 <= a < 315:
        return "N"
    return "E"


def peel_order(vehicles, static_obbs=None):
    """Returns a full legal peeling order (list of vehicle indices) or None if deadlocked."""
    obbs = [make_obb(v["cx"], v["cy"], v["angle"], v["kind"]) for v in vehicles]
    statics = static_obbs or []
    rem = list(range(len(vehicles)))
    order = []
    while rem:
        progressed = False
        for idx in list(rem):
            m = obbs[idx]
            blocked = False
            for sobb in statics:
                if swept_hit(m, sobb) is not None:
                    blocked = True
                    break
            if not blocked:
                for oidx in rem:
                    if oidx == idx:
                        continue
                    if swept_hit(m, obbs[oidx]) is not None:
                        blocked = True
                        break
            if not blocked:
                rem.remove(idx)
                order.append(idx)
                progressed = True
                break
        if not progressed:
            return None
    return order


def peel_order_with_disappearing_garages(vehicles, garages, w, h):
    """
    Simulates full legal peeling with disappearing interior/angled garages:
    each garage spawns queued vehicles onto its exit pose once clear, and VANISHES
    the moment its last queued vehicle emerges — unblocking trapped vehicles behind it!
    Returns list of ('veh', v_idx) or ('gar', g_idx, q_idx) events, or None if deadlocked.
    """
    active_vehs = []
    for i, v in enumerate(vehicles):
        active_vehs.append({
            "tag": ("veh", i),
            "obb": make_obb(v["cx"], v["cy"], v["angle"], v["kind"]),
            "color": v.get("color"),
            "kind": v["kind"],
        })
    sim_garages = []
    for gi, g in enumerate(garages):
        gx = g["pose"]["xMilli"] / 1000.0
        gy = g["pose"]["yMilli"] / 1000.0
        ang = g["pose"]["angleDeg"]
        sim_garages.append({
            "gi": gi,
            "gx": gx,
            "gy": gy,
            "angle": ang,
            "obb": make_garage_obb(gx, gy, ang),
            "queue": [(qi, spec) for qi, spec in enumerate(g["queue"])],
        })

    def spawn_ready():
        while True:
            did = False
            for sg in sim_garages:
                if not sg["queue"]:
                    continue
                qi, spec = sg["queue"][0]
                sx, sy = freeform_garage_spawn_center(sg["gx"], sg["gy"], sg["angle"], spec["kind"])
                cand_obb = make_obb(sx, sy, sg["angle"], spec["kind"])
                if not obb_in_bounds(cand_obb, w, h, pad=0.45):
                    continue
                if any(obb_overlap(cand_obb, av["obb"], margin=0.03) for av in active_vehs):
                    continue
                if any(
                    obb_overlap(cand_obb, og["obb"], margin=0.03)
                    for og in sim_garages
                    if og["queue"] and og["gi"] != sg["gi"]
                ):
                    continue
                sg["queue"].pop(0)
                active_vehs.append({
                    "tag": ("gar", sg["gi"], qi),
                    "obb": cand_obb,
                    "color": spec["color"],
                    "kind": spec["kind"],
                })
                did = True
                break
            if not did:
                break

    spawn_ready()
    peel_events = []
    guard = 0
    while active_vehs and guard < 800:
        guard += 1
        gar_obbs = [sg["obb"] for sg in sim_garages if sg["queue"]]
        popped_idx = None
        for idx, av in enumerate(active_vehs):
            m = av["obb"]
            blocked = any(swept_hit(m, gob) is not None for gob in gar_obbs)
            if not blocked:
                blocked = any(
                    swept_hit(m, active_vehs[o]["obb"]) is not None
                    for o in range(len(active_vehs))
                    if o != idx
                )
            if not blocked:
                popped_idx = idx
                break
        if popped_idx is None:
            return None
        popped = active_vehs.pop(popped_idx)
        peel_events.append(popped["tag"])
        spawn_ready()

    if any(sg["queue"] for sg in sim_garages):
        return None
    return peel_events


def compute_blocking_graph(vehicles, garage_obbs=None):
    """
    Computes exact OBB blocking relationships:
    - direct_blockers[i]: set of vehicle indices directly hit by vehicle i's forward ray
    - blocks_who[i]: set of vehicle indices directly blocked by vehicle i
    - prereqs[i]: full transitive prerequisite vehicle set that MUST exit before i
    """
    n = len(vehicles)
    obbs = [make_obb(v["cx"], v["cy"], v["angle"], v["kind"]) for v in vehicles]
    direct_blockers = [set() for _ in range(n)]
    blocks_who = [set() for _ in range(n)]
    for i in range(n):
        for j in range(n):
            if i == j:
                continue
            if swept_hit(obbs[i], obbs[j]) is not None:
                direct_blockers[i].add(j)
                blocks_who[j].add(i)

    prereqs = []
    for i in range(n):
        seen = set()
        stack = list(direct_blockers[i])
        while stack:
            cur = stack.pop()
            if cur in seen:
                continue
            seen.add(cur)
            for nxt in direct_blockers[cur]:
                if nxt not in seen:
                    stack.append(nxt)
        prereqs.append(seen)
    return direct_blockers, blocks_who, prereqs


def count_dag_topological_orders(nodes, direct_blockers, cap=256):
    """
    DA&A exact topological-order counter on an ambulance's prerequisite DAG (capped at `cap`).
    Measures how many distinct legal orderings exist to clear the ambulance's exact blockers!
    """
    node_set = set(nodes)
    if not node_set:
        return 1
    # Sub-DAG dependencies restricted to node_set
    deps = {u: (direct_blockers[u] & node_set) for u in node_set}
    memo = {}

    def dfs(remaining_frozenset):
        if not remaining_frozenset:
            return 1
        if remaining_frozenset in memo:
            return memo[remaining_frozenset]
        total = 0
        for u in remaining_frozenset:
            if not (deps[u] & remaining_frozenset):
                total += dfs(remaining_frozenset - {u})
                if total >= cap:
                    memo[remaining_frozenset] = cap
                    return cap
        memo[remaining_frozenset] = total
        return total

    return dfs(frozenset(node_set))


def calibrate_ambulance_countdown_daa(
    prereq_set,
    direct_blockers,
    open_start_bays,
    has_boulder_or_ice,
    is_debut,
    prior_amb_count=0,
    union_prereqs=None,
):
    """
    DA&A turn-budget calibrator for Emergency Ambulances:
    - Computes the exact minimum clear+rescue turns from the OBB prerequisite DAG (`|P| + 1`),
    - Accounts for topological branching freedom (`dag_orders`) and bay-flush turns needed when
      `|P|` exceeds free holding bays (`open_start_bays - 1`),
    - Adds a calibrated tactical choice margin (`3` turns, or `4` on debut / narrow-DAG / combo)
      so the player is NOT locked into a single brittle sequence, yet the countdown (~9-11 turns
      for Amb #1, ~15-18 turns for Amb #2 on 45-65 move boards) stays immediately noticeable and
      compels early path-clearing focus!
    """
    eff_prereqs = union_prereqs if (prior_amb_count > 0 and union_prereqs is not None) else prereq_set
    p_len = len(eff_prereqs)
    dag_orders = count_dag_topological_orders(prereq_set, direct_blockers, cap=256)

    min_rescue_turns = p_len + 1 + prior_amb_count
    # Bay-flush overhead: clearing blockers that may need 1-2 loop departures to keep bays clear
    hold_budget = max(1, open_start_bays - 1)
    bay_overhead = max(1, (max(0, p_len - hold_budget) + 1) // 2 + (1 if has_boulder_or_ice else 0))
    # Narrow linear chains (dag_orders <= 2) get +1 extra choice turn; wide DAGs stay crisp!
    narrow_bonus = 1 if dag_orders <= 2 else 0
    choice_margin = 4 if is_debut else 3

    countdown = min_rescue_turns + bay_overhead + narrow_bonus + choice_margin
    if prior_amb_count == 0:
        countdown = max(8, min(12, countdown))
    else:
        countdown = max(14, min(20, countdown))
    return countdown, dag_orders


def resolve_angles_peelable(raw_slots, rng, w, h):
    """
    Given geometric slot footprints (cx, cy, base_angle, kind), assigns either `base_angle`
    or `base_angle + 180` to each slot using deterministic bidirectional peeling so even ultra-dense
    45-60 vehicle layouts are 100% peelable AND have deep interlocking blocking chains!
    """
    n = len(raw_slots)
    mcx = sum(s[0] for s in raw_slots) / max(1, n)
    mcy = sum(s[1] for s in raw_slots) / max(1, n)

    vehicles = []
    for i, (cx, cy, base_ang, kind) in enumerate(raw_slots):
        a0 = base_ang % 360
        a1 = (base_ang + 180) % 360
        vx, vy = cx - mcx, cy - mcy
        d0 = math.cos(math.radians(a0)) * vx + math.sin(math.radians(a0)) * vy
        d1 = math.cos(math.radians(a1)) * vx + math.sin(math.radians(a1)) * vy
        chosen = a0 if d0 >= d1 else a1
        vehicles.append({"id": f"v{i+1}", "cx": cx, "cy": cy, "angle": chosen, "kind": kind})

    # Precompute OBBs for both orientations (note: footprint is symmetric under +180°, only forward ray flips!)
    def bidirectional_assign(vehs):
        rem = list(range(len(vehs)))
        assigned = {}
        while rem:
            obbs_cur = {i: make_obb(vehs[i]["cx"], vehs[i]["cy"], vehs[i]["angle"], vehs[i]["kind"]) for i in rem}
            progressed = False
            # Shuffle slightly so layouts have lively variety
            scan = list(rem)
            rng.shuffle(scan)
            for idx in scan:
                a0 = vehs[idx]["angle"] % 360
                a1 = (a0 + 180) % 360
                for cand_ang in (a0, a1):
                    m_obb = make_obb(vehs[idx]["cx"], vehs[idx]["cy"], cand_ang, vehs[idx]["kind"])
                    if all(swept_hit(m_obb, obbs_cur[o]) is None for o in rem if o != idx):
                        assigned[idx] = cand_ang
                        rem.remove(idx)
                        progressed = True
                        break
                if progressed:
                    break
            if not progressed:
                return None, rem
        return assigned, []

    assigned, stuck = bidirectional_assign(vehicles)
    # If an ultra-dense inner pocket has a tiny mutual trap, drop up to 4 trapped cars to break the knot cleanly
    drops = 0
    while assigned is None and stuck and drops < 6 and len(vehicles) > 16:
        # Prefer dropping a regular 'car' from the stuck core (never a limo/coach)
        drop_cands = [i for i in stuck if vehicles[i]["kind"] == "car"] or stuck
        drop_idx = rng.choice(drop_cands)
        vehicles.pop(drop_idx)
        drops += 1
        assigned, stuck = bidirectional_assign(vehicles)

    if assigned is None:
        return None

    for idx, ang in assigned.items():
        vehicles[idx]["angle"] = ang
    for idx, v in enumerate(vehicles):
        v["id"] = f"v{idx+1}"

    if peel_order(vehicles) is None:
        return None

    # Flip ~70% of vehicles inward (while keeping 100% peelable!) to build deep interlocking chains
    indices = list(range(len(vehicles)))
    rng.shuffle(indices)
    for idx in indices:
        if rng.random() < 0.70:
            old_ang = vehicles[idx]["angle"]
            vehicles[idx]["angle"] = (old_ang + 180) % 360
            if peel_order(vehicles) is None:
                vehicles[idx]["angle"] = old_ang

    obbs = [make_obb(v["cx"], v["cy"], v["angle"], v["kind"]) for v in vehicles]
    for i in range(len(vehicles)):
        if not obb_in_bounds(obbs[i], w, h):
            return None
        for j in range(i + 1, len(vehicles)):
            if obb_overlap(obbs[i], obbs[j], margin=0.0):
                return None
    return vehicles


def build_rotated_grid_slots(w, h, local_w, local_h, angle_deg, mask_fn, target_buses, rng, spacing=0.99, target_limos=0, target_coaches=0, target_vans=0):
    """Packs non-overlapping limos, 40-seat coaches, 24-seat buses, 16-seat vans & cars densely on an arbitrarily rotated local grid."""
    rad = math.radians(angle_deg)
    ux, uy = math.cos(rad), math.sin(rad)
    vx, vy = -uy, ux
    cx0, cy0 = w / 2.0, h / 2.0

    valid = set()
    for lu in range(local_w):
        for lv in range(local_h):
            nu = (lu - (local_w - 1) / 2.0) / max(1.0, (local_w - 1) / 2.0)
            nv = (lv - (local_h - 1) / 2.0) / max(1.0, (local_h - 1) / 2.0)
            if mask_fn(nu, nv, lu, lv):
                valid.add((lu, lv))

    used = set()
    slots = []
    placed_obbs = []
    limo_count = 0
    coach_count = 0
    bus_count = 0
    van_count = 0

    cells_list = list(valid)
    rng.shuffle(cells_list)
    for pass_kind in ("limo", "coach", "bus", "van", "car"):
        if pass_kind == "limo" and target_limos <= 0:
            continue
        if pass_kind == "coach" and target_coaches <= 0:
            continue
        if pass_kind == "van" and target_vans <= 0:
            continue
        length = 4 if pass_kind in ("limo", "coach") else (3 if pass_kind in ("bus", "van") else 2)
        for (lu, lv) in cells_list:
            if pass_kind == "limo" and limo_count >= target_limos:
                break
            if pass_kind == "coach" and coach_count >= target_coaches:
                break
            if pass_kind == "bus" and bus_count >= target_buses:
                break
            if pass_kind == "van" and van_count >= target_vans:
                break
            if (lu, lv) in used:
                continue
            dirs = [(1, 0, angle_deg), (0, 1, (angle_deg + 90) % 360)]
            rng.shuffle(dirs)
            for du, dv, ang in dirs:
                seg = [(lu + k * du, lv + k * dv) for k in range(length)]
                if not all(c in valid and c not in used for c in seg):
                    continue
                cu = sum(c[0] for c in seg) / length - (local_w - 1) / 2.0
                cv = sum(c[1] for c in seg) / length - (local_h - 1) / 2.0
                wx = cx0 + cu * spacing * ux + cv * spacing * vx
                wy = cy0 + cu * spacing * uy + cv * spacing * vy
                obb = make_obb(wx, wy, ang, pass_kind)
                if not obb_in_bounds(obb, w, h, pad=0.14):
                    continue
                if any(obb_overlap(obb, o, margin=-0.05) for o in placed_obbs):
                    continue
                for c in seg:
                    used.add(c)
                placed_obbs.append(obb)
                slots.append((wx, wy, ang, pass_kind))
                if pass_kind == "limo":
                    limo_count += 1
                elif pass_kind == "coach":
                    coach_count += 1
                elif pass_kind == "bus":
                    bus_count += 1
                elif pass_kind == "van":
                    van_count += 1
                break
    return slots


def build_star_pinwheel_slots(w, h, arms, rings, rng, target_limos=0, target_coaches=0, prefer_bigger=False):
    """
    Dense radial 5-point / 6-point star-flower mandala layout.
    Scales cleanly to 10x10..14x14 (packing 28-54 lush radial & tangential vehicles).
    """
    cx0, cy0 = w / 2.0, h / 2.0
    max_r = min(w, h) / 2.0 - 0.55
    slots = []
    placed_obbs = []
    limos_placed = 0
    coaches_placed = 0

    def try_add(wx, wy, ang, kind):
        nonlocal limos_placed, coaches_placed
        obb = make_obb(wx, wy, ang, kind)
        if obb_in_bounds(obb, w, h, pad=0.16) and not any(obb_overlap(obb, o, margin=-0.04) for o in placed_obbs):
            placed_obbs.append(obb)
            slots.append((wx, wy, ang, kind))
            if kind == "limo":
                limos_placed += 1
            elif kind == "coach":
                coaches_placed += 1
            return True
        return False

    def try_add_prefer(wx, wy, ang, primary, allow_van=False):
        if try_add(wx, wy, ang, primary):
            return True
        if primary in ("limo", "coach"):
            if try_add(wx, wy, ang, "bus"):
                return True
        if allow_van and primary != "van":
            if try_add(wx, wy, ang, "van"):
                return True
        if primary != "car":
            return try_add(wx, wy, ang, "car")
        return False

    # 0. VIP Stretch Limo & 40-seat Jumbo Coach crowning top/bottom/side pedestals
    pedestal_kinds = (["limo"] * target_limos) + (["coach"] * target_coaches)
    pedestal_spots = [
        (cx0, h - 0.52, 0),
        (cx0, 0.52, 0),
        (0.52, cy0, 90),
        (w - 0.52, cy0, 90),
    ]
    for (px, py, pang), p_kind in zip(pedestal_spots, pedestal_kinds):
        try_add(px, py, pang, p_kind)

    # 1. Concentric radial star spokes (inner, middle, and outer tips for large grids!)
    spoke_radii = [1.55, 3.35]
    if max_r >= 5.1:
        spoke_radii.append(5.15)
    for r_idx, sr in enumerate(spoke_radii):
        for k in range(arms):
            theta = (360.0 / arms) * k - 90.0
            rad = math.radians(theta)
            wx = cx0 + math.cos(rad) * sr
            wy = cy0 + math.sin(rad) * sr
            ang = round(theta) % 360
            if prefer_bigger:
                kind = "bus" if (r_idx >= 1 and k % 2 == 0) else ("van" if (r_idx >= 1 or k % 2 == 1) else "car")
                try_add_prefer(wx, wy, ang, kind, allow_van=True)
            else:
                kind = "bus" if (r_idx == 1 and w >= 12 and k % 2 == 0) else "car"
                if not try_add(wx, wy, ang, kind) and kind != "car":
                    try_add(wx, wy, ang, "car")

    # 2. Concentric tangential petal rings tucked between adjacent spokes
    petal_radii = [2.42, 3.55]
    if max_r >= 4.9:
        petal_radii.append(4.68)
    if max_r >= 6.0:
        petal_radii.append(5.78)
    for k in range(arms):
        theta = (360.0 / arms) * k - 90.0 + (180.0 / arms)
        rad = math.radians(theta)
        ang = round(theta + 90) % 360
        for r_idx, pr in enumerate(petal_radii):
            want_limo = r_idx == 1 and limos_placed < target_limos
            want_coach = r_idx >= 1 and coaches_placed < target_coaches
            if want_limo:
                kind = "limo"
            elif want_coach:
                kind = "coach"
            elif prefer_bigger:
                kind = "bus" if (k + r_idx) % 2 == 0 else "van"
            elif r_idx >= 1 and (k + r_idx) % 2 == 0:
                kind = "bus"
            else:
                kind = "car"
            wx = cx0 + math.cos(rad) * pr
            wy = cy0 + math.sin(rad) * pr
            if prefer_bigger:
                try_add_prefer(wx, wy, ang, kind, allow_van=True)
            elif not try_add(wx, wy, ang, kind):
                if kind in ("limo", "coach"):
                    if not try_add(wx, wy, ang, "bus"):
                        try_add(wx, wy, ang, "car")
                elif kind == "bus":
                    try_add(wx, wy, ang, "car")

    # 3. Secondary sub-petal tangential pairs on outer ring for 12x12..14x14 density!
    if max_r >= 5.2:
        for k in range(arms * 2):
            theta = (360.0 / (arms * 2)) * k - 90.0 + (90.0 / arms)
            rad = math.radians(theta)
            ang = round(theta + 90) % 360
            for pr in (4.35, 5.45):
                wx = cx0 + math.cos(rad) * pr
                wy = cy0 + math.sin(rad) * pr
                if prefer_bigger:
                    try_add_prefer(wx, wy, ang, "van" if k % 2 == 0 else "bus", allow_van=True)
                else:
                    try_add(wx, wy, ang, "car")

    # 4. Corner framing clusters (diagonal 45/135 cars/vans framing the star inside the square lot!)
    for sx in (-1, 1):
        for sy in (-1, 1):
            base_ang = 135 if sx * sy > 0 else 45
            for d_off in (0.95, 2.05, 3.15):
                wx = (w - d_off) if sx > 0 else d_off
                wy = (h - d_off) if sy > 0 else d_off
                if prefer_bigger and d_off >= 2.0:
                    try_add_prefer(wx, wy, base_ang, "van", allow_van=True)
                else:
                    try_add(wx, wy, base_ang, "car")
            # Orthogonal corner-edge fillers
            for ex in (1.25, 3.25):
                wx = (w - ex) if sx > 0 else ex
                wy = (h - 0.52) if sy > 0 else 0.52
                if prefer_bigger and ex > 2.0:
                    try_add_prefer(wx, wy, 0, "van", allow_van=True)
                else:
                    try_add(wx, wy, 0, "car")
            for ey in (1.55, 3.55):
                wx = (w - 0.52) if sx > 0 else 0.52
                wy = (h - ey) if sy > 0 else ey
                if prefer_bigger and ey > 2.0:
                    try_add_prefer(wx, wy, 90, "van", allow_van=True)
                else:
                    try_add(wx, wy, 90, "car")

    return slots


def build_mixed_diagonal_slots(w, h, target_buses, rng, target_limos=0, target_coaches=0, target_vans=0):
    """Dense 45°-rotated diagonal core framed by crisp orthogonal border vehicles."""
    slots = []
    placed_obbs = []
    limos_placed = 0
    coaches_placed = 0
    prefer_bigger = target_vans >= 8

    frame_candidates = []
    for y_pos in (0.52, h - 0.52):
        long_kind = None
        if limos_placed < target_limos:
            long_kind = "limo"
            limos_placed += 1
        elif coaches_placed < target_coaches:
            long_kind = "coach"
            coaches_placed += 1
        if long_kind:
            frame_candidates.append((w / 2.0, y_pos, 0, long_kind))
            for side in (-1, 1):
                x_cur = w / 2.0 + side * (3.35 if prefer_bigger else 3.10)
                while 1.10 <= x_cur <= w - 1.10:
                    k_edge = "van" if (prefer_bigger and 1.25 <= x_cur <= w - 1.25) else "car"
                    frame_candidates.append((x_cur, y_pos, 0, k_edge))
                    x_cur += side * (2.40 if k_edge == "van" else 1.95)
            continue
        x_cur = 1.45
        while x_cur <= w - 1.45:
            if prefer_bigger and x_cur <= w - 2.3:
                kind = "bus" if rng.random() < 0.50 else "van"
            else:
                kind = "bus" if (x_cur <= w - 2.3 and rng.random() < 0.45) else "car"
            frame_candidates.append((x_cur, y_pos, 0, kind))
            x_cur += 2.95 if kind == "bus" else (2.42 if kind == "van" else 1.95)

    for x_pos in (0.52, w - 0.52):
        y_cur = 1.85
        while y_cur <= h - 1.85:
            if prefer_bigger and y_cur <= h - 2.4:
                kind = "bus" if rng.random() < 0.50 else "van"
            else:
                kind = "bus" if (y_cur <= h - 2.4 and rng.random() < 0.40) else "car"
            frame_candidates.append((x_pos, y_cur, 90, kind))
            y_cur += 2.95 if kind == "bus" else (2.42 if kind == "van" else 1.95)

    for wx, wy, ang, kind in frame_candidates:
        obb = make_obb(wx, wy, ang, kind)
        if obb_in_bounds(obb, w, h, pad=0.14) and not any(obb_overlap(obb, o, margin=-0.05) for o in placed_obbs):
            placed_obbs.append(obb)
            slots.append((wx, wy, ang, kind))

    lw = max(7, int(round(w * 1.05)))
    inner_slots = build_rotated_grid_slots(
        w,
        h,
        local_w=lw,
        local_h=lw,
        angle_deg=45,
        mask_fn=lambda nu, nv, lu, lv: abs(nu) + abs(nv) <= 1.68,
        target_buses=max(3, target_buses),
        rng=rng,
        spacing=0.93,
        target_limos=max(0, target_limos - limos_placed),
        target_coaches=max(0, target_coaches - coaches_placed),
        target_vans=target_vans,
    )
    for wx, wy, ang, kind in inner_slots:
        obb = make_obb(wx, wy, ang, kind)
        if not any(obb_overlap(obb, o, margin=-0.05) for o in placed_obbs):
            placed_obbs.append(obb)
            slots.append((wx, wy, ang, kind))

    return slots


def build_hex_chevron_slots(w, h, target_buses, rng, target_limos=0, target_coaches=0, prefer_bigger=False):
    """Dense 60° / 120° hexagonal chevron weave + horizontal spine scaling cleanly to 10x10..14x14!"""
    cx0, cy0 = w / 2.0, h / 2.0
    slots = []
    placed_obbs = []
    limos_placed = 0
    coaches_placed = 0
    buses_placed = 0

    def try_add(wx, wy, ang, kind):
        nonlocal limos_placed, coaches_placed, buses_placed
        obb = make_obb(wx, wy, ang, kind)
        if obb_in_bounds(obb, w, h, pad=0.14) and not any(obb_overlap(obb, o, margin=-0.04) for o in placed_obbs):
            placed_obbs.append(obb)
            slots.append((wx, wy, ang, kind))
            if kind == "limo":
                limos_placed += 1
            elif kind == "coach":
                coaches_placed += 1
            elif kind == "bus":
                buses_placed += 1
            return True
        return False

    if target_limos > 0:
        try_add(cx0, cy0, 0, "limo")
    elif target_coaches > 0:
        try_add(cx0, cy0, 0, "coach")
    else:
        try_add(cx0, cy0, 0, "bus")

    for side in (-1, 1):
        ox = 3.15 if (limos_placed or coaches_placed) else 2.55
        while ox <= w / 2.0 - 0.95:
            if prefer_bigger and try_add(cx0 + side * (ox + 0.2), cy0, 0, "van"):
                ox += 2.40
            else:
                try_add(cx0 + side * ox, cy0, 0, "car")
                ox += 1.95

    row_step = 1.32
    max_dy = h / 2.0 - 1.35
    row_k = 1
    while row_k * row_step <= max_dy:
        dy = row_k * row_step
        for sign in (-1, 1):
            ang = 60 if (sign < 0) ^ (row_k % 2 == 0) else 120
            taper = 1.0 - 0.30 * (dy / max(1.0, h / 2.0))
            half_span = (w / 2.0 - 0.85) * taper
            span_step = 1.24
            n_items = max(2, int(round((2 * half_span) / span_step)) + 1)
            for i in range(n_items):
                ox = (i - (n_items - 1) / 2.0) * span_step
                if prefer_bigger:
                    primary = "bus" if (buses_placed < target_buses and i % 2 == 0) else "van"
                    if not try_add(cx0 + ox, cy0 + sign * dy, ang, primary):
                        if primary == "bus" and not try_add(cx0 + ox, cy0 + sign * dy, ang, "van"):
                            try_add(cx0 + ox, cy0 + sign * dy, ang, "car")
                        elif primary == "van":
                            try_add(cx0 + ox, cy0 + sign * dy, ang, "car")
                else:
                    want_bus = buses_placed < target_buses and row_k <= 2 and i % 3 == 1
                    if prefer_bigger and coaches_placed < target_coaches:
                        if try_add(cx0 + ox, cy0 + sign * dy, ang, "coach"):
                            continue
                    kind = "bus" if want_bus else "car"
                    if not try_add(cx0 + ox, cy0 + sign * dy, ang, kind) and kind == "bus":
                        try_add(cx0 + ox, cy0 + sign * dy, ang, "car")
        row_k += 1

    for wy in (0.52, h - 0.52):
        if limos_placed < target_limos and try_add(cx0, wy, 0, "limo"):
            for side in (-1, 1):
                if not (prefer_bigger and try_add(cx0 + side * 3.35, wy, 0, "van")):
                    try_add(cx0 + side * 3.15, wy, 0, "car")
            continue
        if coaches_placed < target_coaches and try_add(cx0, wy, 0, "coach"):
            for side in (-1, 1):
                if not (prefer_bigger and try_add(cx0 + side * 3.35, wy, 0, "van")):
                    try_add(cx0 + side * 3.15, wy, 0, "car")
            continue
        x_cur = 1.65
        while x_cur <= w - 1.65:
            if prefer_bigger:
                k = "bus" if (buses_placed < target_buses and rng.random() < 0.55) else "van"
            else:
                k = "bus" if (buses_placed < target_buses and rng.random() < 0.4) else "car"
            if try_add(x_cur, wy, 0, k):
                x_cur += 2.95 if k == "bus" else (2.42 if k == "van" else 1.95)
            elif prefer_bigger and try_add(x_cur, wy, 0, "car"):
                x_cur += 1.95
            else:
                x_cur += 1.0

    for side in (-1, 1):
        wx = cx0 + side * (w / 2.0 - 0.65)
        y_cur = 1.75
        while y_cur <= h - 1.75:
            ang = 90 if abs(y_cur - cy0) < 1.2 else (120 if (side < 0) ^ (y_cur > cy0) else 60)
            if prefer_bigger and try_add(wx, y_cur, ang, "van"):
                y_cur += 2.40
            else:
                try_add(wx, y_cur, ang, "car")
                y_cur += 1.95

    return slots


def build_tilted_parquet_slots(w, h, target_buses, rng, target_limos=0, target_coaches=0, target_vans=0):
    """Dense 30° / 120° tilted herringbone parquet weave layout."""
    lw = int(round(w * 1.32))
    lh = int(round(h * 1.32))
    return build_rotated_grid_slots(
        w,
        h,
        local_w=lw,
        local_h=lh,
        angle_deg=30,
        mask_fn=lambda nu, nv, lu, lv: True,
        target_buses=target_buses,
        rng=rng,
        spacing=0.93,
        target_limos=target_limos,
        target_coaches=target_coaches,
        target_vans=target_vans,
    )


def build_windmill_pinwheel_slots(w, h, target_buses, rng, target_limos=0, target_coaches=0, prefer_bigger=False):
    """Dense 4-quadrant rotational windmill arms spiraling around a central 45° diagonal X-core!"""
    cx0, cy0 = w / 2.0, h / 2.0
    slots = []
    placed_obbs = []
    limos_placed = 0
    coaches_placed = 0
    buses_placed = 0

    def try_add(wx, wy, ang, kind):
        nonlocal limos_placed, coaches_placed, buses_placed
        obb = make_obb(wx, wy, ang, kind)
        if obb_in_bounds(obb, w, h, pad=0.14) and not any(obb_overlap(obb, o, margin=-0.04) for o in placed_obbs):
            placed_obbs.append(obb)
            slots.append((wx, wy, ang, kind))
            if kind == "limo":
                limos_placed += 1
            elif kind == "coach":
                coaches_placed += 1
            elif kind == "bus":
                buses_placed += 1
            return True
        return False

    for dx, dy, ang in ((-1.02, -1.02, 45), (1.02, 1.02, 225), (1.02, -1.02, 135), (-1.02, 1.02, 315)):
        try_add(cx0 + dx, cy0 + dy, ang, "car")

    for wy, ang in ((0.52, 0), (h - 0.52, 180)):
        if limos_placed < target_limos and try_add(cx0, wy, ang, "limo"):
            for side in (-1, 1):
                x_c = cx0 + side * (3.35 if prefer_bigger else 3.10)
                while 0.95 <= x_c <= w - 0.95:
                    if prefer_bigger and try_add(x_c, wy, ang, "van"):
                        x_c += side * 2.40
                    else:
                        try_add(x_c, wy, ang, "car")
                        x_c += side * 1.95
            continue
        if coaches_placed < target_coaches and try_add(cx0, wy, ang, "coach"):
            for side in (-1, 1):
                x_c = cx0 + side * (3.35 if prefer_bigger else 3.10)
                while 0.95 <= x_c <= w - 0.95:
                    if prefer_bigger and try_add(x_c, wy, ang, "van"):
                        x_c += side * 2.40
                    else:
                        try_add(x_c, wy, ang, "car")
                        x_c += side * 1.95
            continue
        x_cur = 1.45
        while x_cur <= w - 1.45:
            if prefer_bigger and x_cur <= w - 2.3:
                k = "bus" if (buses_placed < target_buses and rng.random() < 0.55) else "van"
            else:
                k = "bus" if (buses_placed < target_buses and x_cur <= w - 2.3 and rng.random() < 0.45) else "car"
            if try_add(x_cur, wy, ang, k):
                x_cur += 2.95 if k == "bus" else (2.42 if k == "van" else 1.95)
            elif prefer_bigger and try_add(x_cur, wy, ang, "car"):
                x_cur += 1.95
            else:
                x_cur += 1.0

    for wx, ang in ((0.52, 270), (w - 0.52, 90)):
        y_cur = 1.75
        while y_cur <= h - 1.75:
            if prefer_bigger and coaches_placed < target_coaches and y_cur <= h - 3.0 and try_add(wx, y_cur, ang, "coach"):
                y_cur += 3.85
                continue
            if prefer_bigger and y_cur <= h - 2.4:
                k = "bus" if (buses_placed < target_buses and rng.random() < 0.55) else "van"
            else:
                k = "bus" if (buses_placed < target_buses and y_cur <= h - 2.4 and rng.random() < 0.45) else "car"
            if try_add(wx, y_cur, ang, k):
                y_cur += 2.95 if k == "bus" else (2.42 if k == "van" else 1.95)
            elif prefer_bigger and try_add(wx, y_cur, ang, "car"):
                y_cur += 1.95
            else:
                y_cur += 1.0

    max_r = min(w, h) / 2.0 - 1.1
    r = 2.25
    ring_idx = 0
    while r <= max_r:
        d_off = r * 0.72
        for sx, sy, ang in ((-1, -1, 135), (1, -1, 225), (1, 1, 315), (-1, 1, 45)):
            if prefer_bigger:
                k = "bus" if (ring_idx >= 1 and buses_placed < target_buses) else "van"
                if not try_add(cx0 + sx * d_off, cy0 + sy * d_off, ang, k):
                    if k == "bus" and not try_add(cx0 + sx * d_off, cy0 + sy * d_off, ang, "van"):
                        try_add(cx0 + sx * d_off, cy0 + sy * d_off, ang, "car")
                    elif k == "van":
                        try_add(cx0 + sx * d_off, cy0 + sy * d_off, ang, "car")
            else:
                k = "bus" if (ring_idx == 1 and buses_placed < target_buses) else "car"
                if not try_add(cx0 + sx * d_off, cy0 + sy * d_off, ang, k) and k == "bus":
                    try_add(cx0 + sx * d_off, cy0 + sy * d_off, ang, "car")
        for (px, py, ang) in (
            (cx0 - r, cy0, 90),
            (cx0 + r, cy0, 270),
            (cx0, cy0 - r, 0),
            (cx0, cy0 + r, 180),
            (cx0 - r, cy0 - 1.55, 45),
            (cx0 + r, cy0 + 1.55, 225),
            (cx0 + 1.55, cy0 - r, 135),
            (cx0 - 1.55, cy0 + r, 315),
        ):
            if prefer_bigger:
                k = "bus" if (buses_placed < target_buses) else "van"
                if not try_add(px, py, ang, k):
                    if k == "bus" and not try_add(px, py, ang, "van"):
                        try_add(px, py, ang, "car")
                    elif k == "van":
                        try_add(px, py, ang, "car")
            else:
                k = "bus" if (ring_idx == 0 and buses_placed < target_buses) else "car"
                if not try_add(px, py, ang, k) and k == "bus":
                    try_add(px, py, ang, "car")
        r += 1.25
        ring_idx += 1

    for gx in range(2, w - 1):
        for gy in range(2, h - 1):
            ang = 45 if ((gx - cx0) * (gy - cy0) >= 0) else 135
            if prefer_bigger and (gx + gy) % 2 == 0:
                if not try_add(gx + 0.0, gy + 0.0, ang, "van"):
                    try_add(gx + 0.0, gy + 0.0, ang, "car")
            else:
                try_add(gx + 0.0, gy + 0.0, ang, "car")

    return slots


def build_twin_columns_cap_slots(w, h, target_buses, rng, target_limos=0, target_coaches=0, prefer_bigger=False):
    """Dense parallel vertical bus columns capped by horizontal crossbars + angled 45° side flanks."""
    cx0, cy0 = w / 2.0, h / 2.0
    slots = []
    placed_obbs = []
    limos_placed = 0
    coaches_placed = 0
    buses_placed = 0

    def try_add(wx, wy, ang, kind):
        nonlocal limos_placed, coaches_placed, buses_placed
        obb = make_obb(wx, wy, ang, kind)
        if obb_in_bounds(obb, w, h, pad=0.14) and not any(obb_overlap(obb, o, margin=-0.04) for o in placed_obbs):
            placed_obbs.append(obb)
            slots.append((wx, wy, ang, kind))
            if kind == "limo":
                limos_placed += 1
            elif kind == "coach":
                coaches_placed += 1
            elif kind == "bus":
                buses_placed += 1
            return True
        return False

    for wy in (0.54, h - 0.54):
        if limos_placed < target_limos and try_add(cx0, wy, 0, "limo"):
            for side in (-1, 1):
                x_c = cx0 + side * (3.30 if prefer_bigger else 3.05)
                while 0.95 <= x_c <= w - 0.95:
                    if prefer_bigger and try_add(x_c, wy, 0, "van"):
                        x_c += side * 2.40
                    else:
                        try_add(x_c, wy, 0, "car")
                        x_c += side * 1.92
            continue
        if coaches_placed < target_coaches and try_add(cx0, wy, 0, "coach"):
            for side in (-1, 1):
                x_c = cx0 + side * (3.30 if prefer_bigger else 3.05)
                while 0.95 <= x_c <= w - 0.95:
                    if prefer_bigger and try_add(x_c, wy, 0, "van"):
                        x_c += side * 2.40
                    else:
                        try_add(x_c, wy, 0, "car")
                        x_c += side * 1.92
            continue
        x_cur = 1.45
        while x_cur <= w - 1.45:
            if prefer_bigger and x_cur <= w - 2.3:
                k = "bus" if (buses_placed < target_buses and rng.random() < 0.55) else "van"
            else:
                k = "bus" if (buses_placed < target_buses and x_cur <= w - 2.3 and rng.random() < 0.5) else "car"
            if try_add(x_cur, wy, 0, k):
                x_cur += 2.95 if k == "bus" else (2.42 if k == "van" else 1.92)
            elif prefer_bigger and try_add(x_cur, wy, 0, "car"):
                x_cur += 1.92
            else:
                x_cur += 1.0

    col_span = max(2.1, w / 2.0 - 2.05)
    n_cols = max(4, int(round((2 * col_span) / 1.03)) + 1)
    col_xs = [(i - (n_cols - 1) / 2.0) * 1.03 for i in range(n_cols)]
    for ci, ox in enumerate(col_xs):
        wx = cx0 + ox
        y_cur = 1.95
        while y_cur <= h - 1.95:
            if prefer_bigger:
                if coaches_placed < target_coaches and y_cur + 1.9 <= h - 1.15 and try_add(wx, y_cur, 90, "coach"):
                    y_cur += 3.85
                    continue
                k = "bus" if (buses_placed < target_buses and ci % 2 == 0 and y_cur + 1.45 <= h - 1.15) else ("van" if y_cur + 1.25 <= h - 1.15 else "car")
                if try_add(wx, y_cur, 90, k):
                    y_cur += 2.95 if k == "bus" else (2.40 if k == "van" else 1.90)
                elif k != "car" and try_add(wx, y_cur, 90, "car"):
                    y_cur += 1.90
                else:
                    y_cur += 0.95
            else:
                k = "bus" if (buses_placed < target_buses and (ci % 2 == 0) and y_cur + 1.45 <= h - 1.15) else "car"
                if try_add(wx, y_cur, 90, k):
                    y_cur += 2.95 if k == "bus" else 1.90
                else:
                    y_cur += 0.95

    for side in (-1, 1):
        wx = cx0 + side * (w / 2.0 - 0.85)
        y_cur = 1.75
        row_i = 0
        while y_cur <= h - 1.75:
            ang = 45 if ((side < 0) ^ (row_i % 2 == 1)) else 135
            if prefer_bigger and row_i % 2 == 0 and try_add(wx, y_cur, ang, "van"):
                y_cur += 1.95
            else:
                try_add(wx, y_cur, ang, "car")
                y_cur += 1.55
            row_i += 1

    return slots


def _try_add_slot(slots, placed_obbs, cx, cy, ang, kind, w, h, margin=-0.06, pad=0.16):
    obb = make_obb(cx, cy, ang, kind)
    if not obb_in_bounds(obb, w, h, pad=pad):
        return False
    if any(obb_overlap(obb, o, margin=margin) for o in placed_obbs):
        return False
    placed_obbs.append(obb)
    slots.append((cx, cy, ang % 360, kind))
    return True


def _pick_sized_kind(rng, prefer_kinds, limo_rem, coach_rem):
    if limo_rem > 0 and "limo" in prefer_kinds:
        return "limo"
    if coach_rem > 0 and "coach" in prefer_kinds:
        return "coach"
    return rng.choice([k for k in prefer_kinds if k not in ("limo", "coach")] or ["van", "car"])


def build_mystery_vault_slots(w, h, rng, target_limos=0, target_coaches=0):
    """
    4-zone multi-architecture layout inspired by Bus Traffic Fever Lv 529:
    - Top horizontal brick wall (buses/vans/coaches)
    - Bottom-left vertical FIFO drop-chutes (deep columns)
    - Bottom-center diagonal 45° mystery vault + flanking vertical guard lanes
    - Bottom-right horizontal side-chute stack
    """
    slots, placed = [], []
    limo_rem, coach_rem = target_limos, target_coaches

    def place_any(cx, cy, ang, prefs):
        nonlocal limo_rem, coach_rem
        for k in prefs:
            if k == "limo" and limo_rem <= 0:
                continue
            if k == "coach" and coach_rem <= 0:
                continue
            if _try_add_slot(slots, placed, cx, cy, ang, k, w, h):
                if k == "limo":
                    limo_rem -= 1
                elif k == "coach":
                    coach_rem -= 1
                return True
        return False

    # Zone 1: Top horizontal brick wall (rows 0.55 .. 3.45)
    wall_rows = [0.6 + r * 0.96 for r in range(4 if h >= 13 else 3)]
    for ry in wall_rows:
        x = 1.15
        while x < w - 0.9:
            prefs = ["coach", "bus", "van", "car"] if (coach_rem > 0 and rng.random() < 0.35) else ["bus", "van", "car"]
            before = len(slots)
            if place_any(x, ry, 0, prefs):
                placed_k = slots[-1][3]
                x += OBB_DIMS[placed_k][1] * 2 + 0.16
            else:
                x += 0.95
            if len(slots) == before and x > w - 0.5:
                break

    y_top = wall_rows[-1] + 0.95
    y_bot = h - 0.65
    # Zone 2: Bottom-left vertical FIFO drop-chutes (3 columns)
    left_cols = [0.65, 1.62, 2.59]
    for lx in left_cols:
        y = y_top + 0.6
        while y < y_bot - 0.4:
            if place_any(lx, y, 90, ["bus", "van", "car"]):
                y += OBB_DIMS[slots[-1][3]][1] * 2 + 0.16
            else:
                y += 1.0

    # Zone 4: Bottom-right horizontal side-chutes (x from w-4.6 to w-0.5)
    right_start = max(w * 0.64, w - 4.8)
    y = y_top + 0.1
    while y < y_bot - 0.2:
        x = right_start + 0.9
        while x < w - 0.8:
            prefs = ["limo", "coach", "bus", "van", "car"] if (y > y_bot - 1.2 and limo_rem > 0) else ["van", "car", "bus"]
            if place_any(x, y, 0, prefs):
                x += OBB_DIMS[slots[-1][3]][1] * 2 + 0.16
            else:
                x += 1.1
        y += 0.96

    # Zone 3: Bottom-center diagonal 45° mystery vault + flanking vertical guard lanes
    cx_mid = (left_cols[-1] + right_start) * 0.5
    for gx in (cx_mid - 1.45, cx_mid + 1.45):
        y = y_top + 0.7
        while y < y_bot - 0.4:
            if place_any(gx, y, 90, ["limo", "bus", "van", "car"]):
                y += OBB_DIMS[slots[-1][3]][1] * 2 + 0.18
            else:
                y += 1.0
    # Diagonal core stack
    y = y_top + 0.85
    while y < y_bot - 0.5:
        if place_any(cx_mid, y, 45, ["bus", "van", "car"]):
            y += 1.42
        else:
            y += 0.95

    return slots


def build_pillar_fortress_slots(w, h, rng, target_limos=0, target_coaches=0):
    """
    Pillar-gatekeeper fortress inspired by Bus Traffic Fever Lv 305 & Lv 569:
    - Two vertical pillar-gatekeeper columns acting as sliding doors
    - Dense horizontal brick stacks trapped between and beside the pillars
    - Outer vertical comb wings
    """
    slots, placed = [], []
    limo_rem, coach_rem = target_limos, target_coaches

    def place_any(cx, cy, ang, prefs):
        nonlocal limo_rem, coach_rem
        for k in prefs:
            if k == "limo" and limo_rem <= 0:
                continue
            if k == "coach" and coach_rem <= 0:
                continue
            if _try_add_slot(slots, placed, cx, cy, ang, k, w, h):
                if k == "limo":
                    limo_rem -= 1
                elif k == "coach":
                    coach_rem -= 1
                return True
        return False

    p_left = w * 0.30
    p_right = w * 0.70
    # Vertical pillar gatekeepers (long buses/coaches/limos!)
    for px in (p_left, p_right):
        y = 1.6
        while y < h - 1.2:
            if place_any(px, y, 90, ["limo", "coach", "bus", "van", "car"]):
                y += OBB_DIMS[slots[-1][3]][1] * 2 + 0.18
            else:
                y += 1.1

    # Center horizontal brick vault trapped between the two pillars
    cx_mid = w * 0.50
    y = 0.7
    while y < h - 0.6:
        if place_any(cx_mid, y, 0, ["coach", "bus", "van", "car"]):
            y += 0.96
        else:
            # Try two side-by-side cars/vans if room
            place_any(cx_mid - 1.15, y, 0, ["car"])
            place_any(cx_mid + 1.15, y, 0, ["car"])
            y += 0.96

    # Left & right wings: alternating horizontal brick stacks and vertical comb columns
    for wing_x in (0.65, 1.62, w - 1.62, w - 0.65):
        if abs(wing_x - p_left) < 0.95 or abs(wing_x - p_right) < 0.95:
            continue
        y = 1.2
        while y < h - 0.9:
            prefs = ["coach", "bus", "van", "car"] if rng.random() < 0.3 else ["bus", "van", "car"]
            if place_any(wing_x, y, 90, prefs):
                y += OBB_DIMS[slots[-1][3]][1] * 2 + 0.16
            else:
                y += 1.0

    # Fill any top/bottom horizontal cap buses
    for cy in (0.65, h - 0.65):
        for cx in (p_left - 1.6, p_right + 1.6):
            place_any(cx, cy, 0, ["van", "car"])

    return slots


def build_quilt_bastion_slots(w, h, rng, target_limos=0, target_coaches=0):
    """
    Stitched multi-zone quilt inspired by Bus Traffic Fever Lv 230 & Lv 719:
    - Orthogonal perimeter frame (0° top/bottom, 90° left/right)
    - 4 interior quadrants alternating 45° and 135° diagonal strips
    - Central orthogonal VIP/coach core
    """
    slots, placed = [], []
    limo_rem, coach_rem = target_limos, target_coaches

    def place_any(cx, cy, ang, prefs):
        nonlocal limo_rem, coach_rem
        for k in prefs:
            if k == "limo" and limo_rem <= 0:
                continue
            if k == "coach" and coach_rem <= 0:
                continue
            if _try_add_slot(slots, placed, cx, cy, ang, k, w, h):
                if k == "limo":
                    limo_rem -= 1
                elif k == "coach":
                    coach_rem -= 1
                return True
        return False

    # Outer frame: top & bottom horizontal
    for cy in (0.6, h - 0.6):
        x = 1.2
        while x < w - 1.0:
            prefs = ["limo", "coach", "bus", "van", "car"] if (cy > h - 1.0 and limo_rem > 0) else ["coach", "bus", "van", "car"]
            if place_any(x, cy, 0, prefs):
                x += OBB_DIMS[slots[-1][3]][1] * 2 + 0.16
            else:
                x += 1.1

    # Outer frame: left & right vertical
    for cx in (0.6, w - 0.6):
        y = 2.0
        while y < h - 1.8:
            if place_any(cx, y, 90, ["bus", "van", "car"]):
                y += OBB_DIMS[slots[-1][3]][1] * 2 + 0.16
            else:
                y += 1.1

    # Central horizontal/vertical VIP core
    place_any(w * 0.5, h * 0.5, 90 if rng.random() < 0.5 else 0, ["limo", "coach", "bus", "van"])

    # 4 diagonal quadrants alternating 45° and 135°
    mx, my = w * 0.5, h * 0.5
    quads = [
        (1.6, mx - 0.4, 1.6, my - 0.4, 45),
        (mx + 0.4, w - 1.6, 1.6, my - 0.4, 135),
        (1.6, mx - 0.4, my + 0.4, h - 1.6, 135),
        (mx + 0.4, w - 1.6, my + 0.4, h - 1.6, 45),
    ]
    for x0, x1, y0, y1, ang in quads:
        rad = math.radians(ang)
        ux, uy = math.cos(rad), math.sin(rad)
        vx, vy = -uy, ux
        qcx, qcy = (x0 + x1) * 0.5, (y0 + y1) * 0.5
        for iv in range(-3, 4):
            for iu in (-1.3, 0.0, 1.3):
                px = qcx + iu * ux * 1.15 + iv * vx * 0.98
                py = qcy + iu * uy * 1.15 + iv * vy * 0.98
                if x0 - 0.2 <= px <= x1 + 0.2 and y0 - 0.2 <= py <= y1 + 0.2:
                    prefs = ["bus", "van", "car"] if abs(iu) < 0.1 else ["van", "car"]
                    place_any(px, py, ang, prefs)

    return slots


def build_hourglass_bowtie_slots(w, h, target_buses, rng, target_limos=0, target_coaches=0, target_vans=0):
    """Dense sculpted hourglass / bowtie silhouette: two opposing 45° cones pinching into a bottleneck!"""
    lw = int(round(w * 1.24))
    def hourglass_mask(nu, nv, lu, lv):
        sx = (nu - nv) * 0.7071
        sy = (nu + nv) * 0.7071
        max_sx = 0.42 + abs(sy) * 0.82
        return abs(sx) <= max_sx
    return build_rotated_grid_slots(
        w,
        h,
        local_w=lw,
        local_h=lw,
        angle_deg=45,
        mask_fn=hourglass_mask,
        target_buses=target_buses,
        rng=rng,
        spacing=0.93,
        target_limos=target_limos,
        target_coaches=target_coaches,
        target_vans=target_vans,
    )


def _fill_axis_line(place_any, start, end, fixed, horizontal, rng, coach_prob=0.25, allow_limo=False, gap=0.16):
    """Packs vehicles edge-aligned along a horizontal or vertical line from `start` to `end`."""
    cur = start
    while cur < end - 0.8:
        prefs = []
        if allow_limo and rng.random() < 0.35:
            prefs.append("limo")
        if rng.random() < coach_prob:
            prefs.append("coach")
        prefs.extend(["bus", "van", "car"])
        placed_kind = None
        for k in prefs:
            hl = OBB_DIMS[k][1]
            c = cur + hl
            if c + hl > end + 0.14:
                continue
            cx, cy, ang = (c, fixed, 0) if horizontal else (fixed, c, 90)
            if place_any(cx, cy, ang, [k]):
                placed_kind = k
                break
        if placed_kind is not None:
            cur += OBB_DIMS[placed_kind][1] * 2 + gap
        else:
            cur += 0.90


def _make_placer(slots, placed, w, h, target_limos, target_coaches, margin=-0.05, pad=0.16):
    state = [target_limos, target_coaches]

    def place_any(cx, cy, ang, prefs):
        for k in prefs:
            if k == "limo" and state[0] <= 0:
                continue
            if k == "coach" and state[1] <= 0:
                continue
            if _try_add_slot(slots, placed, cx, cy, ang, k, w, h, margin=margin, pad=pad):
                if k == "limo":
                    state[0] -= 1
                elif k == "coach":
                    state[1] -= 1
                return True
        return False

    return place_any


def build_x_cross_slots(w, h, rng, target_limos=0, target_coaches=0):
    """
    Two thick 45°/135° diagonal arms forming a bold X with clean negative space
    and a horizontal top cap bar (inspired by Bus Traffic Fever Lv 200).
    """
    slots, placed = [], []
    place_any = _make_placer(slots, placed, w, h, target_limos, target_coaches, margin=-0.05)
    cx0, cy0 = w * 0.5, h * 0.5 + 0.85

    # Horizontal top cap bar (2 rows)
    for ry in (0.62, 1.58):
        _fill_axis_line(place_any, 0.25, w - 0.25, ry, True, rng, coach_prob=0.35, allow_limo=(ry < 1.0))

    # Two thick diagonal arms (45° and 135°)
    for ang in (45, 135):
        rad = math.radians(ang)
        ux, uy = math.cos(rad), math.sin(rad)
        vx, vy = -uy, ux
        for iv in (0.0, -1.02, 1.02, -2.02, 2.02):
            iu = -5.6
            while iu <= 5.6:
                if abs(iv) > 1.5 and abs(iu) < 1.85:
                    iu += 1.65
                    continue
                px = cx0 + iu * ux + iv * vx
                py = cy0 + iu * uy + iv * vy
                if py < 2.25:
                    iu += 1.65
                    continue
                if abs(iv) < 0.1 and abs(iu) > 1.0:
                    prefs = ["coach", "bus", "van", "car"] if rng.random() < 0.3 else ["bus", "van", "car"]
                else:
                    prefs = ["bus", "van", "car"] if abs(iu) > 1.4 else ["van", "car"]
                if place_any(px, py, ang, prefs):
                    iu += OBB_DIMS[slots[-1][3]][1] * 2 + 0.16
                else:
                    iu += 1.15

    # Bottom outer corner feet preserving the clean center-bottom V notch
    for fx in (1.25, w - 1.25):
        place_any(fx, h - 0.62, 0, ["bus", "van", "car"])

    return slots


def build_butterfly_spine_slots(w, h, rng, target_limos=0, target_coaches=0):
    """
    Single vertical spine down the center with symmetric angled (30°/150° or 45°/135°)
    chevron wings fanning left and right (inspired by Bus Traffic Fever Lv 275).
    """
    slots, placed = [], []
    place_any = _make_placer(slots, placed, w, h, target_limos, target_coaches, margin=-0.05)
    cx0, cy0 = w * 0.5, h * 0.5
    ang_a, ang_b = rng.choice([(30, 150), (45, 135)])

    # Single vertical spine down dead center
    _fill_axis_line(place_any, 0.35, h - 0.35, cx0, False, rng, coach_prob=0.45, allow_limo=True, gap=0.18)

    # Symmetric chevron wings fanning left & right with subtle waist taper
    y = 1.05
    while y <= h - 0.95:
        ny = (y - cy0) / max(1.0, cy0)
        reach = (w * 0.5 - 0.95) * (0.72 + 0.28 * abs(ny))
        dx = 1.75
        while dx <= reach:
            for side in (-1, 1):
                if ny < 0:
                    ang = ang_a if side < 0 else ang_b
                else:
                    ang = ang_b if side < 0 else ang_a
                prefs = ["bus", "van", "car"] if (dx >= 2.8 and abs(ny) > 0.25) else ["van", "car"]
                place_any(cx0 + side * dx, y, ang, prefs)
            dx += 1.48
        y += 1.12

    return slots


def build_chevron_crown_slots(w, h, rng, target_limos=0, target_coaches=0):
    """
    Nested symmetric V chevrons pointing toward top or bottom (flipped 180° half the time)
    leaving room for a central garage in the mouth (inspired by Bus Traffic Fever Lv 20/675).
    """
    slots, placed = [], []
    place_any = _make_placer(slots, placed, w, h, target_limos, target_coaches, margin=-0.05)
    cx0 = w * 0.5
    flip = rng.random() < 0.5
    dy_sign = 1 if flip else -1

    # Central trigger vehicle sitting at the mouth of the V so a garage can anchor right behind it
    trig_y = (h - 2.35) if flip else 2.35
    place_any(cx0, trig_y, 270 if flip else 90, ["van", "car"])

    # Nested V chevrons
    n_chevrons = 8 if h >= 13 else 7
    for k in range(n_chevrons):
        apex_y = (1.15 + k * 1.62) if flip else (h - 1.15 - k * 1.62)
        for side in (-1, 1):
            ang = (135 if side < 0 else 45) if flip else (45 if side < 0 else 135)
            d = 1.18
            while d <= w * 0.85:
                px = cx0 + side * d * 0.76
                py = apex_y + dy_sign * d * 0.76
                # Keep the central garage pocket clear at the mouth
                in_pocket = abs(px - cx0) < 1.30 and ((flip and py > h - 3.35) or (not flip and py < 3.35))
                if not in_pocket and 0.45 <= px <= w - 0.45 and 0.45 <= py <= h - 0.45:
                    prefs = ["coach", "bus", "van", "car"] if (k in (2, 3, 4) and d > 2.0 and rng.random() < 0.25) else ["bus", "van", "car"]
                    if place_any(px, py, ang, prefs):
                        d += OBB_DIMS[slots[-1][3]][1] * 2 + 0.14
                        continue
                d += 1.05

    # Vertical crown-edge side accents
    for sx in (0.62, w - 0.62):
        _fill_axis_line(place_any, 0.55, h - 0.55, sx, False, rng, coach_prob=0.15, allow_limo=False)

    return slots


def build_same_color_core_slots(w, h, rng, target_limos=0, target_coaches=0):
    """
    4-5 horizontal buses/coaches stacked tightly in the dead center (painted one uniform
    non-opening color in generate_shaped_level), boxed in by vertical pillar columns +
    outer wings (inspired by Bus Traffic Fever Lv 115).
    """
    slots, placed = [], []
    place_any = _make_placer(slots, placed, w, h, target_limos, target_coaches, margin=-0.05)
    cx0, cy0 = w * 0.5, h * 0.5

    # Dead-center stack of 5 horizontal buses/coaches (never limo so core paints uniformly!)
    for k in range(5):
        ry = cy0 + (k - 2) * 0.96
        place_any(cx0, ry, 0, ["coach", "bus", "van"])

    # Left & right vertical pillar columns boxing in the core
    pillar_off = 2.56
    for px in (cx0 - pillar_off, cx0 + pillar_off):
        _fill_axis_line(place_any, 0.55, h - 0.55, px, False, rng, coach_prob=0.35, allow_limo=True)

    # Outer left & right vertical wings
    for wx in (0.62, 1.58, 2.54, w - 2.54, w - 1.58, w - 0.62):
        if abs(wx - (cx0 - pillar_off)) < 0.92 or abs(wx - (cx0 + pillar_off)) < 0.92:
            continue
        _fill_axis_line(place_any, 0.55, h - 0.55, wx, False, rng, coach_prob=0.20, allow_limo=False)

    # Top & bottom horizontal cap bars closing the center box
    for ry in (0.62, 1.58, 2.54, h - 2.54, h - 1.58, h - 0.62):
        if abs(ry - cy0) < 2.55:
            continue
        _fill_axis_line(place_any, cx0 - pillar_off + 0.65, cx0 + pillar_off - 0.65, ry, True, rng, coach_prob=0.30, allow_limo=(ry < 1.0 or ry > h - 1.0))

    return slots


def build_twin_garage_wall_slots(w, h, rng, target_limos=0, target_coaches=0, wide_tunnel=False):
    """
    Top open strip (for back-to-back twin garages firing left & right, or a wide multi-lane
    downward tunnel when `wide_tunnel=True`) above a massive uniform vertical FIFO drop-wall
    (all columns vertical 90°, 3-4 deep; inspired by Bus Traffic Fever Lv 100).
    """
    slots, placed = [], []
    place_any = _make_placer(slots, placed, w, h, target_limos, target_coaches, margin=-0.05)
    cx0 = w * 0.5

    if not wide_tunnel:
        # Two aligned horizontal triggers in the top strip so twin garages anchor back-to-back at center
        place_any(cx0 - 2.35, 0.92, 180, ["car", "van"])
        place_any(cx0 + 2.35, 0.92, 0, ["car", "van"])

    # Massive uniform vertical FIFO drop-wall
    y_start = 3.05 if wide_tunnel else 2.15
    col_step = 0.98
    n_cols = max(8, int((w - 0.4) // col_step))
    start_x = cx0 - (n_cols - 1) * col_step * 0.5
    for ci in range(n_cols):
        col_x = start_x + ci * col_step
        allow_limo = ci in (1, n_cols - 2)
        _fill_axis_line(place_any, y_start, h - 0.25, col_x, False, rng, coach_prob=0.22, allow_limo=allow_limo, gap=0.16)

    return slots


def build_staggered_weave_slots(w, h, rng, target_limos=0, target_coaches=0):
    """
    Tight alternating horizontal (0°) and vertical (90°) checkerboard/woven bands
    (inspired by Bus Traffic Fever Lv 60/340).
    """
    slots, placed = [], []
    place_any = _make_placer(slots, placed, w, h, target_limos, target_coaches, margin=-0.05)
    tile = 3.08
    nbx = max(3, int(round((w - 0.3) / tile)))
    nby = max(3, int(round((h - 0.3) / tile)))
    ox0 = (w - nbx * tile) * 0.5 + tile * 0.5
    oy0 = (h - nby * tile) * 0.5 + tile * 0.5

    for by in range(nby):
        for bx in range(nbx):
            bcx = ox0 + bx * tile
            bcy = oy0 + by * tile
            horiz = (bx + by) % 2 == 0
            for off in (-0.96, 0.0, 0.96):
                if horiz:
                    prefs = ["limo", "coach", "bus", "van", "car"] if (by in (0, nby - 1) and off == 0.0) else ["bus", "van", "car"]
                    place_any(bcx, bcy + off, 0, prefs)
                else:
                    prefs = ["coach", "bus", "van", "car"] if off == 0.0 else ["bus", "van", "car"]
                    place_any(bcx + off, bcy, 90, prefs)

    return slots


def build_diag_ortho_split_slots(w, h, rng, target_limos=0, target_coaches=0):
    """
    Top 65% is a tight 45° diagonal grid fused straight into 2-3 crisp horizontal
    orthogonal rows at the bottom (inspired by Bus Traffic Fever Lv 690).
    """
    slots, placed = [], []
    place_any = _make_placer(slots, placed, w, h, target_limos, target_coaches, margin=-0.05)

    # Bottom 30%: 3 crisp horizontal orthogonal rows
    bot_rows = [h - 0.62 - r * 0.98 for r in range(3)]
    for ri, ry in enumerate(bot_rows):
        _fill_axis_line(place_any, 0.25, w - 0.25, ry, True, rng, coach_prob=0.35, allow_limo=(ri == 0))

    # Top 65%: tight 45° diagonal grid
    split_y = bot_rows[-1] - 0.85
    cx0, cy0 = w * 0.5, split_y * 0.5
    rad = math.radians(45)
    ux, uy = math.cos(rad), math.sin(rad)
    vx, vy = -uy, ux
    for iv in range(-9, 10):
        iu = -9.0
        while iu <= 9.0:
            px = cx0 + iu * 0.98 * ux + iv * 0.98 * vx
            py = cy0 + iu * 0.98 * uy + iv * 0.98 * vy
            if 0.35 <= px <= w - 0.35 and 0.35 <= py <= split_y - 0.15:
                ang = 45 if (iv % 2 == 0 or rng.random() < 0.72) else 135
                prefs = ["coach", "bus", "van", "car"] if rng.random() < 0.22 else ["bus", "van", "car"]
                if place_any(px, py, ang, prefs):
                    iu += 2.35 if slots[-1][3] in ("coach", "bus") else 1.85
                    continue
            iu += 0.95

    return slots


def build_radial_swirl_slots(w, h, rng, target_limos=0, target_coaches=0):
    """
    Small orthogonal 2x3 core wrapped by an organic swirl of mixed oblique-angle vehicles
    (15°, 30°, 60°, 120°, 150°) with subtle breathing room (inspired by Bus Traffic Fever Lv 663).
    """
    slots, placed = [], []
    place_any = _make_placer(slots, placed, w, h, target_limos, target_coaches, margin=-0.06)
    cx0, cy0 = w * 0.5, h * 0.5
    oblique_set = (15, 30, 60, 120, 150)

    def snap_oblique(deg):
        d = deg % 180
        return min(oblique_set, key=lambda a: min(abs(a - d), 180 - abs(a - d)))

    # Small orthogonal 2x3 core
    for dy in (-0.96, 0.0, 0.96):
        for dx in (-0.94, 0.94):
            place_any(cx0 + dx, cy0 + dy, 0, ["car"])

    # Concentric organic swirl rings
    max_r = min(w, h) * 0.5 - 0.55
    r = 2.85
    ring_idx = 0
    while r <= max_r + 0.15:
        n_items = max(7, int(round(2.0 * math.pi * r / 2.20)))
        for k in range(n_items):
            theta = (360.0 / n_items) * k + ring_idx * 19.0
            rad = math.radians(theta)
            px = cx0 + math.cos(rad) * r
            py = cy0 + math.sin(rad) * r
            ang = snap_oblique(theta + 74.0)
            if ring_idx >= 1 and k % 3 == 0:
                prefs = ["limo", "coach", "bus", "van", "car"]
            elif ring_idx >= 1:
                prefs = ["bus", "van", "car"]
            else:
                prefs = ["van", "car"]
            place_any(px, py, ang, prefs)
        r += 1.12
        ring_idx += 1

    # Corner fillers preserving the oblique swirl
    for sx in (-1, 1):
        for sy in (-1, 1):
            ang = 150 if sx * sy > 0 else 30
            for d_off in (0.95, 1.95):
                px = (w - d_off) if sx > 0 else d_off
                py = (h - d_off) if sy > 0 else d_off
                place_any(px, py, ang, ["van", "car"])

    return slots


SILHOUETTE_TRANSFORMS = ["id", "rot90", "rot180", "rot270", "flip_x", "flip_y", "diag_t", "anti_t"]
SILHOUETTE_TRANSFORMS_RECT = ["id", "rot180", "flip_x", "flip_y"]
SILHOUETTE_CUTOUTS = [
    "none",
    "hollow_diamond",
    "hollow_square",
    "hollow_circle",
    "twin_side_notch",
    "twin_tb_notch",
    "corner_chamfer",
    "corner_bites",
    "waist_h",
    "waist_v",
    "cross_slit",
    "diag_corners",
    "arch_bottom",
    "twin_eyes",
    "step_corners",
]
PROC_SILHOUETTES = [
    "proc_octagon",
    "proc_superellipse",
    "proc_plus_cross",
    "proc_shield",
    "proc_arch_dome",
    "proc_hex_plate",
    "proc_ring_donut",
    "proc_h_frame",
]
ALL_BASE_SILHOUETTES = [
    "diamond_45", "true_heart", "mixed_diagonal", "star_pinwheel", "hex_chevron",
    "tilted_parquet_30", "windmill_pinwheel", "twin_columns_cap", "hourglass_bowtie",
    "mystery_vault", "pillar_fortress", "quilt_bastion",
    "x_cross", "butterfly_spine", "chevron_crown", "same_color_core",
    "twin_garage_wall", "staggered_weave", "diag_ortho_split", "radial_swirl",
] + PROC_SILHOUETTES


def silhouette_variant_for_order(order_num, w, h, attempt_offset=0, lock_top=False, is_showcase=False):
    """Deterministically assign a unique (transform, cutout) pair via coprime strides."""
    if is_showcase and attempt_offset == 0:
        return "id", "none"
    if lock_top:
        t_pool = ["id", "flip_x"]
    elif w == h:
        t_pool = SILHOUETTE_TRANSFORMS
    else:
        t_pool = SILHOUETTE_TRANSFORMS_RECT
    c_pool = [c for c in SILHOUETTE_CUTOUTS if c != "none"]
    k = order_num * 37 + attempt_offset * 13
    t_name = t_pool[k % len(t_pool)]
    c_name = c_pool[(order_num * 5 + attempt_offset * 7 + (order_num // 28) * 3) % len(c_pool)]
    return t_name, c_name


def _cutout_excludes(nx, ny, cutout_name):
    anx, any_ = abs(nx), abs(ny)
    if cutout_name == "none":
        return False
    if cutout_name == "hollow_diamond":
        return (anx + any_) < 0.34
    if cutout_name == "hollow_square":
        return max(anx, any_) < 0.28
    if cutout_name == "hollow_circle":
        return (nx * nx + ny * ny) < 0.115
    if cutout_name == "twin_side_notch":
        return anx > 0.62 and any_ < 0.28
    if cutout_name == "twin_tb_notch":
        return any_ > 0.62 and anx < 0.28
    if cutout_name == "corner_chamfer":
        return (anx + any_) > 1.38
    if cutout_name == "corner_bites":
        return anx > 0.58 and any_ > 0.58
    if cutout_name == "waist_h":
        return any_ < 0.22 and anx > 0.48
    if cutout_name == "waist_v":
        return anx < 0.22 and any_ > 0.48
    if cutout_name == "cross_slit":
        return (anx < 0.13 and any_ < 0.58) or (any_ < 0.13 and anx < 0.58)
    if cutout_name == "diag_corners":
        return (nx * ny) > 0.34
    if cutout_name == "arch_bottom":
        return ny > 0.48 and anx < 0.36
    if cutout_name == "twin_eyes":
        return (((anx - 0.36) / 0.16) ** 2 + (ny / 0.22) ** 2) < 1.0
    if cutout_name == "step_corners":
        return (anx > 0.66 and any_ > 0.42) or (any_ > 0.66 and anx > 0.42)
    return False


def apply_silhouette_transform_and_cutout(slots, w, h, transform_name, cutout_name, min_keep=24, protect_top=False):
    """Apply an exact D4 symmetry transform and an optional symmetric void cutout to candidate slots."""
    cx0, cy0 = w * 0.5, h * 0.5
    inv_x, inv_y = 1.0 / max(1.0, cx0), 1.0 / max(1.0, cy0)
    if transform_name == "id":
        transformed = list(slots)
    else:
        if w != h and transform_name in ("rot90", "rot270", "diag_t", "anti_t"):
            transform_name = "flip_x"
        transformed = []
        for cx, cy, ang, kind in slots:
            dx, dy = cx - cx0, cy - cy0
            if transform_name == "rot90":
                nx, ny, na = cx0 - dy, cy0 + dx, (ang + 90) % 360
            elif transform_name == "rot180":
                nx, ny, na = cx0 - dx, cy0 - dy, (ang + 180) % 360
            elif transform_name == "rot270":
                nx, ny, na = cx0 + dy, cy0 - dx, (ang + 270) % 360
            elif transform_name == "flip_x":
                nx, ny, na = cx0 - dx, cy0 + dy, (180 - ang) % 360
            elif transform_name == "flip_y":
                nx, ny, na = cx0 + dx, cy0 - dy, (-ang) % 360
            elif transform_name == "diag_t":
                nx, ny, na = cx0 + dy, cy0 + dx, (90 - ang) % 360
            else:  # anti_t
                nx, ny, na = cx0 - dy, cy0 - dx, (270 - ang) % 360
            if obb_in_bounds(make_obb(nx, ny, na, kind), w, h, pad=0.14):
                transformed.append((nx, ny, na, kind))
        if len(transformed) < min_keep:
            transformed = list(slots)

    if cutout_name and cutout_name != "none":
        carved = []
        for cx, cy, ang, kind in transformed:
            nx, ny = (cx - cx0) * inv_x, (cy - cy0) * inv_y
            if protect_top and ny < -0.48:
                carved.append((cx, cy, ang, kind))
            elif not _cutout_excludes(nx, ny, cutout_name):
                carved.append((cx, cy, ang, kind))
        if len(carved) >= min_keep:
            return carved
    return transformed


def build_procedural_contour_slots(style, w, h, cfg, rng, want_limos=0, want_coaches=0, want_vans=0):
    """Build one of 8 parametric world-space outer contours filled with a rotated local parking grid."""
    grid_angles = (0, 30, 45, 60)
    ang = grid_angles[(cfg["order"] * 3 + cfg["seed"]) % len(grid_angles)]
    rad = math.radians(ang)
    ca, sa = math.cos(rad), math.sin(rad)
    lw = int(round(w * (1.28 if ang in (30, 45, 60) else 1.02)))

    def mask_fn(nu, nv, lu, lv):
        wx = nu * ca - nv * sa
        wy = nu * sa + nv * ca
        ax, ay = abs(wx), abs(wy)
        if style == "proc_octagon":
            return ax <= 0.96 and ay <= 0.96 and (ax + ay) <= 1.44
        if style == "proc_superellipse":
            return (ax ** 2.6 + ay ** 2.6) <= 1.04
        if style == "proc_plus_cross":
            return ax <= 0.56 or ay <= 0.56
        if style == "proc_shield":
            if wy < -0.78 and ax < 0.24:
                return False
            if wy > 0.28 and ax > (1.18 - wy * 0.72):
                return False
            return ax <= 0.94 and ay <= 0.96
        if style == "proc_arch_dome":
            if wy > 0.42 and ax < 0.34:
                return False
            if wy < 0.0:
                return (wx * wx + (wy / 0.92) ** 2) <= 0.98
            return ax <= 0.94 and wy <= 0.96
        if style == "proc_hex_plate":
            return ay <= 0.90 and (ax * 0.866 + ay * 0.5) <= 0.90
        if style == "proc_ring_donut":
            r2 = wx * wx + wy * wy
            return 0.14 <= r2 <= 1.02
        # proc_h_frame
        return ax >= 0.40 or ay <= 0.30

    return build_rotated_grid_slots(
        w, h, lw, lw, ang,
        mask_fn=mask_fn,
        target_buses=cfg["buses"],
        rng=rng,
        spacing=0.94 if ang in (30, 45, 60) else 0.96,
        target_limos=want_limos,
        target_coaches=want_coaches,
        target_vans=want_vans,
    )


def place_locked_pull_pins(
    vehicles: list[dict],
    garages: list[dict],
    w: int,
    h: int,
    want_pull_pins: int,
    walls: list[dict] | None = None,
    opening_vidxs: set[int] | None = None,
) -> list[dict]:
    """Place up to `want_pull_pins` genuine two-step spatial-lock pull-pins.

    Every placed pin MUST:
    - Not overlap any vehicle, garage, garage doorway spawn, wall, or other pin (OBB margin matching Rust).
    - Not be permanently blocked along its pull-ring ray by a static wall or garage.
    - Start LOCKED on Turn 1 behind 1..4 blocking vehicles along its pull-ring ray (never a pointless Turn-1 chore tap!).
    - Have ALL of its pull-ray blockers peelable while the pin remains solid (mathematically zero pin-vs-vehicle deadlock!).
    - Truly gate >= 2 vehicles (direct + downstream) that CANNOT exit until the pin is pulled!
    """
    if want_pull_pins <= 0 or not vehicles:
        return []

    veh_obbs = []
    for v in vehicles:
        if "pose" in v and v["pose"] is not None:
            cx = v["pose"]["xMilli"] / 1000.0
            cy = v["pose"]["yMilli"] / 1000.0
            ang = v["pose"]["angleDeg"]
        else:
            cx, cy, ang = v["cx"], v["cy"], v["angle"]
        veh_obbs.append(make_obb(cx, cy, ang, v["kind"]))

    garage_obbs = []
    gar_spawn_obbs = []
    for g in garages:
        if g.get("pose") is not None:
            gx = g["pose"]["xMilli"] / 1000.0
            gy = g["pose"]["yMilli"] / 1000.0
            gang = g["pose"]["angleDeg"]
        else:
            gx, gy = g["x"] + 0.5, g["y"] + 0.5
            gang = {"E": 0, "S": 90, "W": 180, "N": 270}[g["exitDirection"]]
        garage_obbs.append(make_garage_obb(gx, gy, gang))
        sx, sy = freeform_garage_spawn_center(gx, gy, gang, "car")
        gar_spawn_obbs.append(make_obb(sx, sy, gang, "car"))

    wall_obbs = []
    for wl in (walls or []):
        wall_obbs.append((wl["x"] + 0.5, wl["y"] + 0.5, 1.0, 0.0, 0.0, 1.0, 0.44, 0.44))

    n = len(veh_obbs)
    veh_blockers: list[set[int]] = [set() for _ in range(n)]
    static_blocked: set[int] = set()
    for i in range(n):
        vi = veh_obbs[i]
        if any(swept_hit(vi, wo) is not None for wo in wall_obbs):
            static_blocked.add(i)
            continue
        if any(swept_hit(vi, go) is not None for go in garage_obbs):
            static_blocked.add(i)
        for j in range(n):
            if i != j and swept_hit(vi, veh_obbs[j]) is not None:
                veh_blockers[i].add(j)

    def peel_with_blocked_set(extra_blocked: set[int]) -> set[int]:
        peeled: set[int] = set()
        while True:
            progressed = False
            for i in range(n):
                if i in peeled or i in extra_blocked or i in static_blocked:
                    continue
                if veh_blockers[i].issubset(peeled):
                    peeled.add(i)
                    progressed = True
            if not progressed:
                break
        return peeled

    pin_cands = []
    seen_slots: set[tuple[int, int, int, int]] = set()
    for length in (2.4, 2.0, 1.6):
        hl = length * 0.5
        y_cur = 1.0
        while y_cur <= h - 1.0:
            x_cur = hl + 0.35
            while x_cur <= w - hl - 0.35:
                for ang_pin in (0, 180):
                    key = (int(round(x_cur * 20)), int(round(y_cur * 20)), ang_pin, int(round(length * 10)))
                    if key in seen_slots:
                        continue
                    seen_slots.add(key)
                    p_obb = make_pin_obb(x_cur, y_cur, ang_pin, length=length, hw=0.24)
                    if not obb_in_bounds(p_obb, w, h, pad=0.08):
                        continue
                    if any(obb_overlap(p_obb, vo, margin=-0.06) for vo in veh_obbs):
                        continue
                    if any(obb_overlap(p_obb, go, margin=-0.08) for go in garage_obbs):
                        continue
                    if any(obb_overlap(p_obb, so, margin=-0.06) for so in gar_spawn_obbs):
                        continue
                    if any(obb_overlap(p_obb, wo, margin=-0.06) for wo in wall_obbs):
                        continue
                    if any(swept_hit(p_obb, go) is not None for go in garage_obbs):
                        continue
                    if any(swept_hit(p_obb, wo) is not None for wo in wall_obbs):
                        continue

                    p_blk = [i for i, vo in enumerate(veh_obbs) if swept_hit(p_obb, vo) is not None]
                    if not (1 <= len(p_blk) <= 4):
                        continue
                    v_blk = {i for i, vo in enumerate(veh_obbs) if swept_hit(vo, p_obb) is not None}
                    if not v_blk or (v_blk & set(p_blk)):
                        continue
                    if opening_vidxs and (v_blk & opening_vidxs):
                        continue

                    peeled = peel_with_blocked_set(v_blk)
                    if not set(p_blk).issubset(peeled):
                        continue
                    gated_total = n - len(peeled)
                    if gated_total < 2:
                        continue
                    blk_bonus = 6 if len(p_blk) in (1, 2) else 2
                    pin_cands.append((gated_total + blk_bonus, len(v_blk), -len(p_blk), length, x_cur, y_cur, ang_pin, p_obb, set(p_blk), v_blk))
                    if len(pin_cands) >= want_pull_pins * 4:
                        break
                if len(pin_cands) >= want_pull_pins * 4:
                    break
                x_cur += 0.50
            if len(pin_cands) >= want_pull_pins * 4:
                break
            y_cur += 0.50

        x_cur = 1.0
        while x_cur <= w - 1.0 and len(pin_cands) < want_pull_pins * 4:
            y_cur = hl + 0.35
            while y_cur <= h - hl - 0.35 and len(pin_cands) < want_pull_pins * 4:
                for ang_pin in (90, 270):
                    key = (int(round(x_cur * 20)), int(round(y_cur * 20)), ang_pin, int(round(length * 10)))
                    if key in seen_slots:
                        continue
                    seen_slots.add(key)
                    p_obb = make_pin_obb(x_cur, y_cur, ang_pin, length=length, hw=0.24)
                    if not obb_in_bounds(p_obb, w, h, pad=0.08):
                        continue
                    if any(obb_overlap(p_obb, vo, margin=-0.06) for vo in veh_obbs):
                        continue
                    if any(obb_overlap(p_obb, go, margin=-0.08) for go in garage_obbs):
                        continue
                    if any(obb_overlap(p_obb, so, margin=-0.06) for so in gar_spawn_obbs):
                        continue
                    if any(obb_overlap(p_obb, wo, margin=-0.06) for wo in wall_obbs):
                        continue
                    if any(swept_hit(p_obb, go) is not None for go in garage_obbs):
                        continue
                    if any(swept_hit(p_obb, wo) is not None for wo in wall_obbs):
                        continue

                    p_blk = [i for i, vo in enumerate(veh_obbs) if swept_hit(p_obb, vo) is not None]
                    if not (1 <= len(p_blk) <= 4):
                        continue
                    v_blk = {i for i, vo in enumerate(veh_obbs) if swept_hit(vo, p_obb) is not None}
                    if not v_blk or (v_blk & set(p_blk)):
                        continue
                    if opening_vidxs and (v_blk & opening_vidxs):
                        continue

                    peeled = peel_with_blocked_set(v_blk)
                    if not set(p_blk).issubset(peeled):
                        continue
                    gated_total = n - len(peeled)
                    if gated_total < 2:
                        continue
                    blk_bonus = 6 if len(p_blk) in (1, 2) else 2
                    pin_cands.append((gated_total + blk_bonus, len(v_blk), -len(p_blk), length, x_cur, y_cur, ang_pin, p_obb, set(p_blk), v_blk))
                y_cur += 0.50
            x_cur += 0.50

        if len(pin_cands) >= want_pull_pins * 4:
            break

    pin_cands.sort(key=lambda t: (-t[0], -t[1], -t[2], -t[3]))
    pull_pins: list[dict] = []
    placed_pin_obbs = []
    placed_pin_pts = []
    placed_p_blks: list[set[int]] = []
    placed_v_blks: set[int] = set()

    for _score, _vb, _nb, length, px, py, pang, p_obb, p_blk_set, v_blk_set in pin_cands:
        if len(pull_pins) >= want_pull_pins:
            break
        if any(math.hypot(px - ox, py - oy) < 3.5 for ox, oy in placed_pin_pts):
            continue
        if any(obb_overlap(p_obb, op, margin=-0.10) for op in placed_pin_obbs):
            continue
        if any(swept_hit(p_obb, op) is not None or swept_hit(op, p_obb) is not None for op in placed_pin_obbs):
            continue
        if placed_pin_obbs:
            combined_v_blk = placed_v_blks | v_blk_set
            peeled_all = peel_with_blocked_set(combined_v_blk)
            all_p_blks = placed_p_blks + [p_blk_set]
            if not any(pb.issubset(peeled_all) for pb in all_p_blks):
                continue

        placed_pin_obbs.append(p_obb)
        placed_pin_pts.append((px, py))
        placed_p_blks.append(p_blk_set)
        placed_v_blks |= v_blk_set
        pull_pins.append({
            "id": f"pin_{len(pull_pins) + 1}",
            "pose": {
                "xMilli": int(round(px * 1000)),
                "yMilli": int(round(py * 1000)),
                "angleDeg": int(pang) % 360,
            },
            "lengthMilli": int(round(length * 1000)),
        })
    return pull_pins


def place_rope_tether_clamps(
    vehicles: list[dict],
    garages: list[dict],
    w: int,
    h: int,
    want_clamps: int,
    excluded_target_vidxs: set[int] | None = None,
    excluded_anchor_vidxs: set[int] | None = None,
    pull_pins: list[dict] | None = None,
) -> list[dict]:
    """Place up to `want_clamps` authentic Bus Traffic Fever orange rope-tether clamps.

    Each clamp wraps 1 locked target vehicle in coiled orange rope and tethers it to
    2..3 nearby surrounding anchor vehicles that can ALL exit BEFORE the target (zero cycles!).
    """
    if want_clamps <= 0 or len(vehicles) < 10:
        return []

    excluded_targets = excluded_target_vidxs or set()
    excluded_anchors = excluded_anchor_vidxs or set()

    coords: list[tuple[float, float, float]] = []
    veh_obbs = []
    for v in vehicles:
        if "pose" in v and v["pose"] is not None:
            cx = v["pose"]["xMilli"] / 1000.0
            cy = v["pose"]["yMilli"] / 1000.0
            ang = v["pose"]["angleDeg"]
        elif "cx" in v and "cy" in v:
            cx, cy, ang = v["cx"], v["cy"], v["angle"]
        else:
            kind = v["kind"]
            length = OBB_DIMS[kind][2]
            d = v["direction"]
            if d in ("N", "S"):
                cx = v["x"] + 0.5
                cy = v["y"] + length * 0.5
            else:
                cx = v["x"] + length * 0.5
                cy = v["y"] + 0.5
            ang = {"E": 0, "S": 90, "W": 180, "N": 270}[d]
        coords.append((cx, cy, ang))
        veh_obbs.append(make_obb(cx, cy, ang, v["kind"]))

    n = len(vehicles)
    # Direct blocking graph: blockers[i] = vehicles blocking i along i's forward exit ray
    blockers: list[set[int]] = [set() for _ in range(n)]
    for i in range(n):
        for j in range(n):
            if i != j and swept_hit(veh_obbs[i], veh_obbs[j]) is not None:
                blockers[i].add(j)

    # Also account for garages & pull-pins if present when computing topological peel order
    pin_obbs = []
    pin_blockers: list[set[int]] = []
    pin_blocked_vehs: list[set[int]] = []
    for p in (pull_pins or []):
        p_obb = make_pin_obb(
            p["pose"]["xMilli"] / 1000.0,
            p["pose"]["yMilli"] / 1000.0,
            p["pose"]["angleDeg"],
            length=p.get("lengthMilli", 2400) / 1000.0,
            hw=0.20,
        )
        pin_obbs.append(p_obb)
        pin_blockers.append({i for i, vo in enumerate(veh_obbs) if swept_hit(p_obb, vo) is not None})
        pin_blocked_vehs.append({i for i, vo in enumerate(veh_obbs) if swept_hit(vo, p_obb) is not None})

    # Transitive prerequisites: prereqs[i] = set of vehicles that must exit before i (ignoring spin)
    prereqs: list[set[int]] = [set() for _ in range(n)]
    for i in range(n):
        seen = set()
        stack = list(blockers[i])
        while stack:
            cur = stack.pop()
            if cur in seen:
                continue
            seen.add(cur)
            for nb in blockers[cur]:
                if nb not in seen:
                    stack.append(nb)
        prereqs[i] = seen

    def can_peel_all_with_clamps(extra_clamps: list[tuple[int, list[int]]]) -> bool:
        """Verify acyclic geometric peel when every clamped target waits for all its anchors."""
        clamp_req: dict[int, set[int]] = {t: set(ancs) for t, ancs in extra_clamps}
        peeled: set[int] = set()
        pulled_pins: set[int] = set()
        while True:
            prog = False
            for pi in range(len(pin_obbs)):
                if pi in pulled_pins:
                    continue
                if pin_blockers[pi].issubset(peeled):
                    pulled_pins.add(pi)
                    prog = True
            for i in range(n):
                if i in peeled:
                    continue
                if not blockers[i].issubset(peeled):
                    continue
                if any(i in pin_blocked_vehs[pi] for pi in range(len(pin_obbs)) if pi not in pulled_pins):
                    continue
                if i in clamp_req and not clamp_req[i].issubset(peeled):
                    continue
                peeled.add(i)
                prog = True
            if not prog:
                break
        return len(peeled) == n

    # Candidate target vehicles: central/mid-late standard vehicles
    target_pool = [
        i for i in range(n)
        if i not in excluded_targets
        and vehicles[i]["kind"] in ("car", "van", "bus", "coach", "fireTruck")
        and not vehicles[i].get("bidirectional")
        and not vehicles[i].get("frozenDepartures")
        and vehicles[i].get("ambulanceCountdown") is None
        and not vehicles[i].get("chainGroup")
    ]
    # Prefer central vehicles (visually iconic orange coiled harness!) with buses/vans/fireTrucks first
    target_pool.sort(
        key=lambda i: (
            0 if vehicles[i]["kind"] in ("bus", "van", "fireTruck") else 1,
            math.hypot(coords[i][0] - w * 0.5, coords[i][1] - h * 0.5),
        )
    )

    chosen_pairs: list[tuple[int, list[int]]] = []
    used_vidxs: set[int] = set()

    for t_vi in target_pool:
        if len(chosen_pairs) >= want_clamps:
            break
        if t_vi in used_vidxs:
            continue
        tx, ty, _ = coords[t_vi]

        # Surrounding anchor candidates: nearby vehicles NOT blocked by `t_vi` (directly or transitively)
        anchor_cands = []
        for a_vi in range(n):
            if a_vi == t_vi or a_vi in used_vidxs or a_vi in excluded_anchors:
                continue
            av = vehicles[a_vi]
            if av["kind"] in UTILITY_KINDS:
                continue
            if av.get("bidirectional") or av.get("frozenDepartures") or av.get("ambulanceCountdown") is not None:
                continue
            if t_vi in prereqs[a_vi]:
                continue
            dist = math.hypot(coords[a_vi][0] - tx, coords[a_vi][1] - ty)
            if dist <= 3.6:
                # Prefer close surrounding vehicles (especially direct blockers or immediate neighbors)
                is_dir_blk = 0 if a_vi in blockers[t_vi] else 1
                anchor_cands.append((dist + is_dir_blk * 0.35, dist, a_vi))
        anchor_cands.sort(key=lambda item: (item[0], item[1]))
        if len(anchor_cands) < 2:
            continue

        # Try 3 anchors first (authentic Bus Traffic Fever spider-rope look), fall back to 2 anchors
        picked_anchors = None
        for k in (3, 2):
            if len(anchor_cands) < k:
                continue
            ancs = [item[2] for item in anchor_cands[:k]]
            if can_peel_all_with_clamps(chosen_pairs + [(t_vi, ancs)]):
                picked_anchors = ancs
                break

        if picked_anchors is not None:
            chosen_pairs.append((t_vi, picked_anchors))
            used_vidxs.add(t_vi)
            used_vidxs.update(picked_anchors)

    out_clamps = []
    for idx, (t_vi, ancs) in enumerate(chosen_pairs, start=1):
        out_clamps.append({
            "id": f"clamp_{idx}",
            "targetVehicleIds": [vehicles[t_vi]["id"]],
            "anchorVehicleIds": [vehicles[a]["id"] for a in ancs],
            "remainingDepartures": len(ancs),
        })
    return out_clamps


def generate_shaped_level(cfg):
    rng = random.Random(cfg["seed"])
    w, h = cfg["w"], cfg["h"]
    shape_style = cfg["lot"]
    order_num = cfg["order"]
    want_limos = cfg.get("limos", 0)
    want_coaches = cfg.get("coaches", 0)
    want_ambulances = cfg.get("ambulances", 0)
    want_vans = cfg.get("vans", 0)
    want_garages = cfg.get("garages", 0)
    want_frozen = cfg.get("frozen", 0)
    want_boom_gates = cfg.get("boom_gates", 0)
    want_boulders = cfg.get("boulders", [])
    want_garage_depth = cfg.get("garage_depth", None)
    want_wide_tunnel = bool(cfg.get("wide_tunnel", False))
    want_bidir_frac = float(cfg.get("bidirectional_frac", 0.0))
    want_fog_count = int(cfg.get("fog_count", 0))
    want_bulldozers = int(cfg.get("bulldozers", 0))
    want_fire_trucks = int(cfg.get("fire_trucks", 0))
    want_pull_pins = int(cfg.get("pull_pins", 0))
    want_lifts = int(cfg.get("lifts", 0))
    want_clamps = int(cfg.get("clamps", 0))
    target_min_veh = cfg.get("min_veh", 26)

    best_vehicles = None
    for attempt in range(28):
        sub_rng = random.Random(cfg["seed"] + attempt * 997)
        if shape_style == "diamond_45":
            lw = int(round(w * 1.18))
            slots = build_rotated_grid_slots(
                w, h, lw, lw, 45,
                mask_fn=lambda nu, nv, lu, lv: True,
                target_buses=cfg["buses"],
                rng=sub_rng,
                spacing=0.93,
                target_limos=want_limos,
                target_coaches=want_coaches,
                target_vans=want_vans if order_num >= 11 else 0,
            )
        elif shape_style == "true_heart":
            lw = int(round(w * 1.24))
            def heart_mask(nu, nv, lu, lv):
                sx = (nu - nv) * 0.7071
                sy = (nu + nv) * 0.7071
                if sy < -0.52 and abs(sx) < 0.25:
                    return False
                if sy > 0.25 and abs(sx) > (1.24 - sy * 0.80):
                    return False
                return True
            slots = build_rotated_grid_slots(
                w, h, lw, lw, 45,
                mask_fn=heart_mask,
                target_buses=cfg["buses"],
                rng=sub_rng,
                spacing=0.93,
                target_limos=want_limos,
                target_coaches=want_coaches,
                target_vans=want_vans if order_num >= 11 else 0,
            )
        elif shape_style == "mixed_diagonal":
            slots = build_mixed_diagonal_slots(w, h, cfg["buses"], sub_rng, target_limos=want_limos, target_coaches=want_coaches, target_vans=want_vans if order_num >= 11 else 0)
        elif shape_style == "tilted_parquet_30":
            slots = build_tilted_parquet_slots(w, h, cfg["buses"], sub_rng, target_limos=want_limos, target_coaches=want_coaches, target_vans=want_vans if order_num >= 11 else 0)
        elif shape_style == "windmill_pinwheel":
            slots = build_windmill_pinwheel_slots(w, h, cfg["buses"], sub_rng, target_limos=want_limos, target_coaches=want_coaches, prefer_bigger=order_num >= 11)
        elif shape_style == "twin_columns_cap":
            slots = build_twin_columns_cap_slots(w, h, cfg["buses"], sub_rng, target_limos=want_limos, target_coaches=want_coaches, prefer_bigger=order_num >= 11)
        elif shape_style == "hourglass_bowtie":
            slots = build_hourglass_bowtie_slots(w, h, cfg["buses"], sub_rng, target_limos=want_limos, target_coaches=want_coaches, target_vans=want_vans if order_num >= 11 else 0)
        elif shape_style == "mystery_vault":
            slots = build_mystery_vault_slots(w, h, sub_rng, target_limos=want_limos, target_coaches=want_coaches)
        elif shape_style == "pillar_fortress":
            slots = build_pillar_fortress_slots(w, h, sub_rng, target_limos=want_limos, target_coaches=want_coaches)
        elif shape_style == "quilt_bastion":
            slots = build_quilt_bastion_slots(w, h, sub_rng, target_limos=want_limos, target_coaches=want_coaches)
        elif shape_style == "x_cross":
            slots = build_x_cross_slots(w, h, sub_rng, target_limos=want_limos, target_coaches=want_coaches)
        elif shape_style == "butterfly_spine":
            slots = build_butterfly_spine_slots(w, h, sub_rng, target_limos=want_limos, target_coaches=want_coaches)
        elif shape_style == "chevron_crown":
            slots = build_chevron_crown_slots(w, h, sub_rng, target_limos=want_limos, target_coaches=want_coaches)
        elif shape_style == "same_color_core":
            slots = build_same_color_core_slots(w, h, sub_rng, target_limos=want_limos, target_coaches=want_coaches)
        elif shape_style == "twin_garage_wall":
            slots = build_twin_garage_wall_slots(w, h, sub_rng, target_limos=want_limos, target_coaches=want_coaches, wide_tunnel=want_wide_tunnel)
        elif shape_style == "staggered_weave":
            slots = build_staggered_weave_slots(w, h, sub_rng, target_limos=want_limos, target_coaches=want_coaches)
        elif shape_style == "diag_ortho_split":
            slots = build_diag_ortho_split_slots(w, h, sub_rng, target_limos=want_limos, target_coaches=want_coaches)
        elif shape_style == "radial_swirl":
            slots = build_radial_swirl_slots(w, h, sub_rng, target_limos=want_limos, target_coaches=want_coaches)
        elif shape_style == "star_pinwheel":
            arms = 5 if order_num % 2 == 1 else 6
            rings = 3 if w >= 12 else 2
            slots = build_star_pinwheel_slots(w, h, arms, rings, sub_rng, target_limos=want_limos, target_coaches=want_coaches, prefer_bigger=order_num >= 11)
        elif shape_style in PROC_SILHOUETTES:
            slots = build_procedural_contour_slots(
                shape_style, w, h, cfg, sub_rng,
                want_limos=want_limos,
                want_coaches=want_coaches,
                want_vans=want_vans if order_num >= 11 else 0,
            )
        else:
            slots = build_hex_chevron_slots(w, h, cfg["buses"], sub_rng, target_limos=want_limos, target_coaches=want_coaches, prefer_bigger=order_num >= 11)

        s_transform = cfg.get("silhouette_transform", "id")
        s_cutout = cfg.get("silhouette_cutout", "none")
        if s_transform != "id" or s_cutout != "none":
            slots = apply_silhouette_transform_and_cutout(
                slots, w, h, s_transform, s_cutout,
                min_keep=max(24, int(target_min_veh * 0.78)),
                protect_top=(shape_style == "twin_garage_wall"),
            )

        if len(slots) < 16:
            continue
        if want_limos > 0 and sum(1 for s in slots if s[3] == "limo") < min(want_limos, 1) and attempt < 20:
            continue
        if want_coaches > 0 and not any(s[3] == "coach" for s in slots) and attempt < 18:
            continue
        resolved = resolve_angles_peelable(slots, sub_rng, w, h)
        if resolved is not None and (best_vehicles is None or len(resolved) > len(best_vehicles)):
            best_vehicles = resolved
            if len(best_vehicles) >= target_min_veh:
                break

    if best_vehicles is None:
        raise RuntimeError(f"Could not generate valid peelable layout for {cfg['id']} ({shape_style})")

    vehicles = best_vehicles

    # 0. On Lv 50+, promote non-overlapping buses/vans/cars into 40-seat Coaches up to want_coaches (~20%)
    if order_num >= 50 and want_coaches > 0:
        cur_coaches = sum(1 for v in vehicles if v["kind"] == "coach")
        if cur_coaches < want_coaches:
            veh_obbs = [make_obb(v["cx"], v["cy"], v["angle"], v["kind"]) for v in vehicles]
            cands = [i for i, v in enumerate(vehicles) if v["kind"] in ("bus", "van", "car")]
            rng.shuffle(cands)
            cands.sort(key=lambda i: 0 if vehicles[i]["kind"] == "bus" else (1 if vehicles[i]["kind"] == "van" else 2))
            for i in cands:
                if cur_coaches >= want_coaches:
                    break
                v = vehicles[i]
                orig_kind = v["kind"]
                cand = make_obb(v["cx"], v["cy"], v["angle"], "coach")
                if not obb_in_bounds(cand, w, h, pad=0.18):
                    continue
                if any(obb_overlap(cand, veh_obbs[j], margin=-0.02) for j in range(len(vehicles)) if j != i):
                    continue
                v["kind"] = "coach"
                if peel_order(vehicles) is None:
                    v["kind"] = orig_kind
                else:
                    veh_obbs[i] = cand
                    cur_coaches += 1

    # 1. Convert buses (on Lv 3-10) or promote non-overlapping cars into larger Vans/Buses/Coaches
    if want_vans > 0:
        converted = sum(1 for v in vehicles if v["kind"] == "van")
        if order_num < 11:
            bus_indices = [i for i, v in enumerate(vehicles) if v["kind"] == "bus"]
            rng.shuffle(bus_indices)
            max_from_bus = max(0, len(bus_indices) - 3)
            for v_idx in bus_indices[: min(max(0, want_vans - converted), max_from_bus)]:
                vehicles[v_idx]["kind"] = "van"
                converted += 1
        if converted < want_vans or order_num >= 11:
            veh_obbs = [make_obb(v["cx"], v["cy"], v["angle"], v["kind"]) for v in vehicles]
            cand_cars = [i for i, v in enumerate(vehicles) if v["kind"] == "car"]
            rng.shuffle(cand_cars)
            max_car_share = 0.28 if order_num >= 11 else 1.0
            for i in cand_cars:
                car_count = sum(1 for v in vehicles if v["kind"] == "car")
                if converted >= want_vans and (car_count / max(1, len(vehicles))) <= max_car_share:
                    break
                v = vehicles[i]
                # Try upgrading car -> bus first on Lv 11+ (for bigger capacity), then car -> van
                upgrade_order = ("bus", "van") if (order_num >= 11 and rng.random() < 0.45) else ("van",)
                for new_kind in upgrade_order:
                    cand = make_obb(v["cx"], v["cy"], v["angle"], new_kind)
                    if not obb_in_bounds(cand, w, h, pad=0.18):
                        continue
                    if any(obb_overlap(cand, veh_obbs[j], margin=-0.02) for j in range(len(vehicles)) if j != i):
                        continue
                    v["kind"] = new_kind
                    if peel_order(vehicles) is None:
                        v["kind"] = "car"
                    else:
                        veh_obbs[i] = cand
                        if new_kind == "van":
                            converted += 1
                        break

    # 2. Place 1-3 Disappearing Angled Garages (or 3-4 lane `wide_tunnel` when requested!)
    # Prefers interior positions that ACTUALLY block trapped vehicles behind them until emptied & vanished!
    garages = []
    garage_obbs = []
    garage_trigger_idx = {}
    g_depth = int(want_garage_depth) if want_garage_depth is not None else (3 if order_num >= 11 else 2)
    g_depth = max(1, min(10, g_depth))

    def _make_garage_queue(gid, depth):
        return [
            {
                "id": f"{gid}_{chr(97 + qi)}" if qi < 26 else f"{gid}_q{qi}",
                "kind": "car",
                "color": "blue",
            }
            for qi in range(depth)
        ]

    if want_wide_tunnel:
        try:
            veh_obbs = [make_obb(v["cx"], v["cy"], v["angle"], v["kind"]) for v in vehicles]
            wide_depth = 5 if order_num == 100 else min(g_depth, 4)
            placed_wide = False
            for n_lanes in (4, 3):
                if placed_wide:
                    break
                # First try scanning clean top-row downward lanes (empty or single aligned 90° trigger)
                for gy in (0.62, 0.88, 1.15):
                    if placed_wide:
                        break
                    dx = 0.98 if shape_style == "twin_garage_wall" else 1.02
                    total_span = (n_lanes - 1) * dx
                    # Prefer centered top-row placement, scanning outward
                    x_cands = []
                    x_start = 0.60
                    while x_start + total_span <= w - 0.60:
                        x_cands.append(x_start)
                        x_start += 0.25
                    x_cands.sort(key=lambda xs: abs((xs + total_span * 0.5) - w * 0.5))
                    for xs in x_cands:
                        cand_group = []
                        cand_obbs = []
                        cand_trigs = []
                        ok = True
                        for li in range(n_lanes):
                            gx = xs + li * dx
                            g_obb = make_garage_obb(gx, gy, 90)
                            if any(obb_overlap(g_obb, o, margin=-0.02) for o in veh_obbs):
                                ok = False
                                break
                            sx, sy = freeform_garage_spawn_center(gx, gy, 90, "car")
                            s_obb = make_obb(sx, sy, 90, "car")
                            if not obb_in_bounds(s_obb, w, h, pad=0.45):
                                ok = False
                                break
                            blockers = [oi for oi, o in enumerate(veh_obbs) if obb_overlap(s_obb, o, margin=-0.08)]
                            if len(blockers) > 1:
                                ok = False
                                break
                            trig_i = -1
                            if len(blockers) == 1:
                                bi = blockers[0]
                                diff_ang = ((int(vehicles[bi]["angle"]) - 90 + 540) % 360) - 180
                                if abs(diff_ang) > 2:
                                    ok = False
                                    break
                                trig_i = bi
                            gid = f"g{len(garages) + li + 1}"
                            cand_group.append({
                                "id": gid,
                                "x": max(0, min(w - 1, int(round(gx - 0.5)))),
                                "y": max(0, min(h - 1, int(round(gy - 0.5)))),
                                "exitDirection": "S",
                                "pose": {
                                    "xMilli": int(round(gx * 1000)),
                                    "yMilli": int(round(gy * 1000)),
                                    "angleDeg": 90,
                                },
                                "queue": _make_garage_queue(gid, wide_depth),
                                "wideGroup": "mega_1",
                                "_trigger_idx": trig_i,
                            })
                            cand_obbs.append(g_obb)
                            cand_trigs.append(trig_i)
                        if not ok:
                            continue
                        if peel_order_with_disappearing_garages(vehicles, garages + cand_group, w, h) is None:
                            # On twin_garage_wall, orient vertical columns under the tunnel downward (90°)
                            # so spawned cars never deadlock head-on against an upward-facing column!
                            if shape_style == "twin_garage_wall":
                                x_lo = xs - 0.55
                                x_hi = xs + total_span + 0.55
                                saved_angs = []
                                for vi, vv in enumerate(vehicles):
                                    if x_lo <= vv["cx"] <= x_hi and vv["cy"] > gy and (int(vv["angle"]) % 360) == 270:
                                        saved_angs.append((vi, vv["angle"]))
                                        vv["angle"] = 90
                                if saved_angs and peel_order_with_disappearing_garages(vehicles, garages + cand_group, w, h) is not None:
                                    veh_obbs = [make_obb(v["cx"], v["cy"], v["angle"], v["kind"]) for v in vehicles]
                                else:
                                    for vi, oa in saved_angs:
                                        vehicles[vi]["angle"] = oa
                                    continue
                            else:
                                continue
                        for cg, go, ti in zip(cand_group, cand_obbs, cand_trigs):
                            garages.append(cg)
                            garage_obbs.append(go)
                            if ti >= 0:
                                garage_trigger_idx[ti] = len(garages) - 1
                        placed_wide = True
                        break
        except Exception:
            pass

    if want_garages > len(garages):
        # On non-wide twin_garage_wall, prefer the two top-strip horizontal triggers pointing outward
        # so back-to-back twin garages anchor cleanly at the center!
        if shape_style == "twin_garage_wall" and not want_wide_tunnel:
            saved_top = []
            for vi, vv in enumerate(vehicles):
                if vv["cy"] <= 1.8 and (int(vv["angle"]) % 180) == 0:
                    want_ang = 180 if vv["cx"] < w * 0.5 else 0
                    if (int(vv["angle"]) % 360) != want_ang:
                        saved_top.append((vi, vv["angle"]))
                        vv["angle"] = want_ang
            if saved_top and peel_order(vehicles) is None:
                for vi, oa in saved_top:
                    vehicles[vi]["angle"] = oa
        initial_order = peel_order(vehicles)
        assert initial_order is not None
        veh_obbs = [make_obb(v["cx"], v["cy"], v["angle"], v["kind"]) for v in vehicles]

        # Score candidate garage placements: strongly prefer positions that actively block 1+ vehicles!
        scored_cands = []
        for pos_rank, v_idx in enumerate(initial_order[: max(20, int(len(initial_order) * 0.72))]):
            v = vehicles[v_idx]
            if v["kind"] not in ("car", "van", "bus"):
                continue
            rad = math.radians(v["angle"])
            offset = 0.50 + OBB_DIMS[v["kind"]][1] + 0.08
            gx = v["cx"] - math.cos(rad) * offset
            gy = v["cy"] - math.sin(rad) * offset
            if not (0.50 <= gx <= w - 0.50 and 0.50 <= gy <= h - 0.50):
                continue
            g_obb = make_garage_obb(gx, gy, v["angle"])
            if any(obb_overlap(g_obb, o, margin=-0.02) for o in veh_obbs):
                continue
            sx, sy = freeform_garage_spawn_center(gx, gy, v["angle"], "car")
            s_obb = make_obb(sx, sy, v["angle"], "car")
            if not obb_in_bounds(s_obb, w, h, pad=0.45):
                continue
            # Ensure NO other vehicle grazes or crowds the garage's spawn corridor (only aligned trigger v_idx!)
            if any(obb_overlap(s_obb, o, margin=-0.08) for o_i, o in enumerate(veh_obbs) if o_i != v_idx):
                continue
            # Count how many vehicles are physically blocked by this garage until it vanishes!
            blocks_count = sum(1 for o_i, vo in enumerate(veh_obbs) if o_i != v_idx and swept_hit(vo, g_obb) is not None)
            # On twin_garage_wall (non-wide), prefer top-strip horizontal back-to-back garages!
            twin_bonus = 100 if (shape_style == "twin_garage_wall" and not want_wide_tunnel and gy <= 2.1 and (int(v["angle"]) % 180) == 0) else 0
            scored_cands.append((twin_bonus + blocks_count, -pos_rank, v_idx, gx, gy, g_obb))

        scored_cands.sort(key=lambda t: (-t[0], -t[1]))

        # Prefer garages that physically block >= 1 real lot vehicle behind them so vanishing the garage
        # meaningfully unlocks trapped cars (fallback to remaining candidates only if needed).
        blocking_first = [c for c in scored_cands if c[0] >= 1]
        ordered_cands = blocking_first + [c for c in scored_cands if c[0] == 0]

        for blocks_count, _, v_idx, gx, gy, g_obb in ordered_cands:
            if len(garages) >= want_garages:
                break
            if any(obb_overlap(g_obb, go, margin=-0.03) for go in garage_obbs):
                continue
            v = vehicles[v_idx]
            gid = f"g{len(garages) + 1}"
            cand_g = {
                "id": gid,
                "x": max(0, min(w - 1, int(round(gx - 0.5)))),
                "y": max(0, min(h - 1, int(round(gy - 0.5)))),
                "exitDirection": angle_to_dir(v["angle"]),
                "pose": {
                    "xMilli": int(round(gx * 1000)),
                    "yMilli": int(round(gy * 1000)),
                    "angleDeg": int(v["angle"]) % 360,
                },
                "queue": _make_garage_queue(gid, g_depth),
                "_trigger_idx": v_idx,
            }
            # Verify full disappearing-garage peelability!
            if peel_order_with_disappearing_garages(vehicles, garages + [cand_g], w, h) is None:
                continue
            garages.append(cand_g)
            garage_obbs.append(g_obb)
            garage_trigger_idx[v_idx] = len(garages) - 1

    # Compute exact blocking graph + authoritative peel timeline!
    peel_events = peel_order_with_disappearing_garages(vehicles, garages, w, h)
    assert peel_events is not None
    order = [ev[1] for ev in peel_events if ev[0] == "veh"]
    direct_blockers, blocks_who, prereqs = compute_blocking_graph(vehicles, garage_obbs)

    # 3. Assign Emergency Ambulance(s) buried 3-7 blockers deep with TIGHT countdowns!
    ambulance_indices = set()
    amb_all_prereqs = set()
    if want_ambulances > 0:
        veh_obbs = [make_obb(v["cx"], v["cy"], v["angle"], v["kind"]) for v in vehicles]
        # Prefer cars genuinely buried 3..7 transitive blockers deep!
        amb_candidates = []
        for pos, v_idx in enumerate(order):
            if vehicles[v_idx]["kind"] != "car" or v_idx in garage_trigger_idx:
                continue
            p_len = len(prereqs[v_idx])
            if 2 <= p_len <= 8:
                # Prefer 3..6 blockers for first ambulance, deeper for second!
                target_depth = 4 if len(ambulance_indices) == 0 else 6
                amb_candidates.append((abs(p_len - target_depth), p_len, pos, v_idx))
        if not amb_candidates:
            amb_candidates = [
                (0 if len(prereqs[v_idx]) >= 2 else 1, -len(prereqs[v_idx]), pos, v_idx)
                for pos, v_idx in enumerate(order)
                if vehicles[v_idx]["kind"] == "car" and v_idx not in garage_trigger_idx and len(prereqs[v_idx]) >= 1
            ]
        if not amb_candidates:
            amb_candidates = [
                (0, len(prereqs[v_idx]), pos, v_idx)
                for pos, v_idx in enumerate(order)
                if vehicles[v_idx]["kind"] == "car" and v_idx not in garage_trigger_idx
            ]
        amb_candidates.sort(key=lambda t: (t[0], t[2]))

        has_boulder_or_ice = bool(want_boulders) or (want_frozen > 0)
        for _, p_len, pos, v_idx in amb_candidates:
            if len(ambulance_indices) >= want_ambulances:
                break
            v = vehicles[v_idx]
            cand_obb = make_obb(v["cx"], v["cy"], v["angle"], "ambulance")
            if not obb_in_bounds(cand_obb, w, h, pad=0.22):
                continue
            if any(obb_overlap(cand_obb, veh_obbs[j], margin=0.0) for j in range(len(vehicles)) if j != v_idx):
                continue
            if any(obb_overlap(cand_obb, go, margin=0.0) for go in garage_obbs):
                continue
            old_kind = v["kind"]
            v["kind"] = "ambulance"
            if peel_order_with_disappearing_garages(vehicles, garages, w, h) is None:
                v["kind"] = old_kind
                continue
            v["color"] = "medic"
            # DA&A choice-calibrated countdown: balances noticeable urgency (~9-11 turns for Amb #1,
            # ~15-18 for Amb #2 on 45-65 move boards) with 3-4 turns of real bay-management choice!
            amb_all_prereqs.update(prereqs[v_idx])
            open_bays_now = cfg["bays"] - len(want_boulders)
            cd, dag_orders = calibrate_ambulance_countdown_daa(
                prereqs[v_idx],
                direct_blockers,
                open_start_bays=open_bays_now,
                has_boulder_or_ice=has_boulder_or_ice,
                is_debut=(order_num == 26),
                prior_amb_count=len(ambulance_indices),
                union_prereqs=amb_all_prereqs,
            )
            v["ambulanceCountdown"] = cd + (0 if order_num >= 31 else (1 if order_num >= 21 else 2))
            v["_amb_dag_orders"] = dag_orders
            ambulance_indices.add(v_idx)
            amb_all_prereqs.add(v_idx)

    # Recompute peel & blocking graph after ambulance sizing
    peel_events = peel_order_with_disappearing_garages(vehicles, garages, w, h)
    assert peel_events is not None
    order = [ev[1] for ev in peel_events if ev[0] == "veh"]
    direct_blockers, blocks_who, prereqs = compute_blocking_graph(vehicles, garage_obbs)
    pos_by_vidx = {v_idx: p for p, v_idx in enumerate(order)}

    # 4. Assign colors with STRICT "Zero-Free-Turn Opening Color Lock" on Lv 11+ (and gentle 1-car dig on Lv 7-10)!
    # On Lv 11+, reserve `opening_colors` (first 2 colors) exclusively for buried `depth >= 1` targets
    # whose combined seats >= loop_cap, while ALL initially unblocked outer vehicles (`depth0`) get
    # `outer_colors` (remaining 5-7 colors) — guaranteeing instantMatchCount === 0 on Turn 1!
    palette = ALL_COLORS[: cfg["colors"]]
    bay_count = cfg["bays"]
    open_start_bays = bay_count - len(want_boulders)
    opening_targets = []
    opening_fillers = []
    opening_target_set = set()
    opening_blockers = set()
    outer_colors = palette[2:] if len(palette) > 2 else list(palette)
    if order_num >= 3 and len(palette) >= 6:
        n_open_cols = 2
        opening_colors = palette[:n_open_cols]
        outer_colors = palette[n_open_cols:]
        depth0 = {vi for vi in range(len(vehicles)) if len(direct_blockers[vi]) == 0}
        max_dig = max(1, min(2, open_start_bays - 1))
        # Find buried vehicles reachable by parking <= max_dig non-frozen outer blockers!
        cand_targets = []
        for pos, v_idx in enumerate(order):
            v = vehicles[v_idx]
            if v["kind"] not in ("car", "van", "bus"):
                continue
            if v_idx in depth0 or v_idx in garage_trigger_idx or v_idx in amb_all_prereqs:
                continue
            pr = prereqs[v_idx]
            if 1 <= len(pr) <= max_dig and all(p in depth0 for p in pr):
                pr_max_cap = max(OBB_DIMS[vehicles[p]["kind"]][3] for p in pr)
                cand_targets.append((pr_max_cap, 0 if v["kind"] in ("car", "van") else 1, len(pr), pos, v_idx))
        cand_targets.sort()

        # Fill opening_targets + opening_fillers so combined opening_colors + early medic seats hit loop_cap cleanly
        # with minimal/zero overshoot (critical on 2-open-bay boulder starts so the first blocker's
        # passengers enter active_loop right after the first target departs!).
        med_early_reserve = 8 * len(ambulance_indices)
        target_opening_pax = max(32, cfg["loop_cap"] - med_early_reserve)
        acc_pax = 0
        for _, _, _, _, v_idx in cand_targets:
            cap_v = OBB_DIMS[vehicles[v_idx]["kind"]][3]
            if acc_pax >= target_opening_pax and len(opening_targets) >= 3:
                break
            if acc_pax + cap_v > target_opening_pax and acc_pax > 0 and len(opening_targets) >= 2:
                continue
            opening_targets.append(v_idx)
            acc_pax += cap_v

        opening_target_set = set(opening_targets)
        # If depth-1 targets alone don't fill loop_cap, add buried (depth >= 1) vehicles that fit remaining gap!
        if acc_pax < target_opening_pax:
            filler_pool = [
                v_idx for v_idx in order
                if vehicles[v_idx]["kind"] in ("car", "van", "bus", "coach")
                and v_idx not in depth0
                and v_idx not in opening_target_set
                and v_idx not in garage_trigger_idx
                and v_idx not in amb_all_prereqs
            ]
            # Prefer car/van/bus first, coach only if needed
            filler_pool.sort(key=lambda vi: 1 if vehicles[vi]["kind"] == "coach" else 0)
            # First pass: exact/non-overshooting fits so acc_pax == target_opening_pax
            for v_idx in filler_pool:
                rem = target_opening_pax - acc_pax
                if rem <= 0:
                    break
                cap_v = OBB_DIMS[vehicles[v_idx]["kind"]][3]
                if cap_v <= rem:
                    opening_fillers.append(v_idx)
                    opening_target_set.add(v_idx)
                    acc_pax += cap_v
            # Fallback pass if still short
            if acc_pax < target_opening_pax:
                for v_idx in filler_pool:
                    if acc_pax >= target_opening_pax:
                        break
                    if v_idx not in opening_target_set:
                        opening_fillers.append(v_idx)
                        opening_target_set.add(v_idx)
                        acc_pax += OBB_DIMS[vehicles[v_idx]["kind"]][3]

        for t_idx in opening_targets:
            opening_blockers.update(prereqs[t_idx])

        all_opening_ordered = opening_targets + opening_fillers
        for idx, v_idx in enumerate(order):
            v = vehicles[v_idx]
            if v["kind"] == "limo":
                v["color"] = "vip"
            elif v["kind"] == "ambulance":
                v["color"] = "medic"
            elif v_idx in opening_target_set:
                v["color"] = opening_colors[all_opening_ordered.index(v_idx) % len(opening_colors)]
            elif v_idx in depth0:
                v["color"] = outer_colors[idx % len(outer_colors)]
            else:
                v["color"] = outer_colors[(idx + rng.randint(0, 1)) % len(outer_colors)]
    elif False and 7 <= order_num <= 10 and len(palette) >= 6:
        # Gentle 1-car non-matching dig intro on Lv 7-10 so Lv 11 feels natural rather than sudden!
        opening_colors = palette[:1]
        outer_colors = palette[1:]
        depth0 = {vi for vi in range(len(vehicles)) if len(direct_blockers[vi]) == 0}
        for pos, v_idx in enumerate(order):
            v = vehicles[v_idx]
            if v["kind"] in ("car", "van") and v_idx not in depth0 and len(prereqs[v_idx]) == 1 and all(p in depth0 for p in prereqs[v_idx]):
                opening_targets.append(v_idx)
                if len(opening_targets) >= 2:
                    break
        opening_target_set = set(opening_targets)
        for t_idx in opening_targets:
            opening_blockers.update(prereqs[t_idx])
        for idx, v_idx in enumerate(order):
            v = vehicles[v_idx]
            if v["kind"] == "limo":
                v["color"] = "vip"
            elif v["kind"] == "ambulance":
                v["color"] = "medic"
            elif v_idx in opening_target_set:
                v["color"] = opening_colors[0]
            elif v_idx in depth0:
                v["color"] = outer_colors[idx % len(outer_colors)]
            else:
                v["color"] = palette[(idx + rng.randint(0, 1)) % len(palette)]
    else:
        for idx, v_idx in enumerate(order):
            v = vehicles[v_idx]
            if v["kind"] == "limo":
                v["color"] = "vip"
            elif v["kind"] == "ambulance":
                v["color"] = "medic"
            else:
                v["color"] = palette[(idx + rng.randint(0, 1)) % len(palette)]

    # 4a. On `same_color_core`, paint the central stacked horizontal vehicles the SAME non-opening color!
    same_color_core_vidxs = set()
    if shape_style == "same_color_core" and outer_colors:
        core_color = outer_colors[0]
        for v_idx, v in enumerate(vehicles):
            if (
                v["kind"] in ("car", "van", "bus", "coach")
                and v_idx not in opening_target_set
                and abs(v["cx"] - w * 0.5) <= 0.8
                and (int(v["angle"]) % 180) <= 5
                and abs(v["cy"] - h * 0.5) <= 2.8
            ):
                v["color"] = core_color
                same_color_core_vidxs.add(v_idx)

    # 4b. Assign Utility Vehicles (`bulldozer` when boulders exist, `fireTruck` when fog/ice exist).
    # CRITICAL: Utility vehicles have cap == 0 -> never added to passengerRuns, never mystery/frozen/chained/ambulance!
    utility_vidxs = set()
    try:
        if want_bulldozers > 0 and want_boulders:
            bd_cands = [
                (pos, v_idx)
                for pos, v_idx in enumerate(order)
                if vehicles[v_idx]["kind"] == "car"
                and v_idx not in opening_target_set
                and v_idx not in opening_blockers
                and v_idx not in ambulance_indices
                and v_idx not in amb_all_prereqs
                and v_idx not in garage_trigger_idx
                and v_idx not in same_color_core_vidxs
            ]
            # Prefer early-to-mid cars so players can actually smash a boulder bay!
            early_bd = [c for c in bd_cands if 1 <= c[0] <= max(8, int(len(order) * 0.55))]
            bd_pool = early_bd + [c for c in bd_cands if c not in early_bd]
            placed_bd = 0
            for _, v_idx in bd_pool:
                if placed_bd >= want_bulldozers:
                    break
                vehicles[v_idx]["kind"] = "bulldozer"
                vehicles[v_idx]["color"] = "yellow"
                utility_vidxs.add(v_idx)
                placed_bd += 1

        if want_fire_trucks > 0:
            ft_cands = [
                (pos, v_idx)
                for pos, v_idx in enumerate(order)
                if vehicles[v_idx]["kind"] == "bus"
                and len(direct_blockers[v_idx]) >= 1
                and v_idx not in opening_target_set
                and v_idx not in opening_blockers
                and v_idx not in ambulance_indices
                and v_idx not in amb_all_prereqs
                and v_idx not in garage_trigger_idx
                and v_idx not in utility_vidxs
                and v_idx not in same_color_core_vidxs
            ]
            early_ft = [c for c in ft_cands if 1 <= c[0] <= max(10, int(len(order) * 0.55))]
            ft_pool = early_ft + [c for c in ft_cands if c not in early_ft]
            placed_ft = 0
            for _, v_idx in ft_pool:
                if placed_ft >= want_fire_trucks:
                    break
                vehicles[v_idx]["kind"] = "fireTruck"
                vehicles[v_idx]["color"] = "red"
                placed_ft += 1
    except Exception:
        pass

    for gi, g in enumerate(garages):
        for qi, spec in enumerate(g["queue"]):
            spec["color"] = palette[2 + ((gi * 3 + qi) % max(1, len(palette) - 2))] if (order_num >= 11 and len(palette) >= 6) else palette[(gi * 3 + qi + 2) % len(palette)]

    # 5. Assign Frozen / Ice Vehicles (`3..5` ACTIVE BLOCKERS with meaningful `6..15` thaw thresholds!)
    # Freeze KEY early/mid BLOCKERS with high enough thresholds so they don't melt passively by Turn 4!
    frozen_vidxs = set()
    if want_frozen > 0:
        blocker_cands = []
        for pos, v_idx in enumerate(order):
            if pos < 2 or pos > len(order) - 4:
                continue
            v = vehicles[v_idx]
            if v["kind"] not in ("car", "bus", "van"):
                continue
            if v_idx in garage_trigger_idx or v_idx in amb_all_prereqs or v_idx in opening_blockers or v_idx in set(opening_targets) or v_idx in set(opening_fillers):
                continue
            blocked_cnt = len(blocks_who[v_idx])
            if blocked_cnt >= 1:
                blocker_cands.append((blocked_cnt, pos, v_idx))
        # Prefer early/mid active blockers that trap the most cars behind them!
        blocker_cands.sort(key=lambda t: (-t[0], t[1]))
        if len(blocker_cands) < want_frozen:
            for pos, v_idx in enumerate(order):
                if pos >= 4 and v_idx not in garage_trigger_idx and v_idx not in amb_all_prereqs and v_idx not in opening_blockers and vehicles[v_idx]["kind"] in ("car", "bus", "van"):
                    if not any(c[2] == v_idx for c in blocker_cands):
                        blocker_cands.append((0, pos, v_idx))

        # Meaningful thaw thresholds [6, 9, 12, 15, 10] (slightly gentler on 2-open-bay boulder+ambulance grandmaster stages)
        if len(want_boulders) > 0 and want_ambulances >= 2:
            desired_thaws = [5, 7, 10, 12, 8]
        elif len(order) >= 40:
            desired_thaws = [6, 9, 12, 15, 10]
        else:
            desired_thaws = [5, 7, 10, 12, 8]
        chosen_frozen = []
        for idx_c, (blocked_cnt, pos, v_idx) in enumerate(blocker_cands):
            if len(chosen_frozen) >= want_frozen:
                break
            safe_earlier = sum(
                1 for ep in range(pos)
                if v_idx not in prereqs[order[ep]] and order[ep] not in frozen_vidxs
            )
            if safe_earlier < 4:
                continue
            target_dep = desired_thaws[len(chosen_frozen) % len(desired_thaws)]
            dep = min(target_dep, max(4, safe_earlier - 1))
            vehicles[v_idx]["frozenDepartures"] = dep
            frozen_vidxs.add(v_idx)
            chosen_frozen.append((v_idx, dep))

    # 5b. Assign Bidirectional (`↻` dual-exit) vehicles (`0.0..0.35` fraction).
    # Excludes utility/ambulance/limo/garage_trigger/opening targets so Turn-1 lock stays intact!
    try:
        if want_bidir_frac > 0.0:
            eff_frac = min(0.35, want_bidir_frac + (0.05 if shape_style in ("staggered_weave", "radial_swirl") else 0.0))
            bidir_cands = [
                v_idx for v_idx in order
                if vehicles[v_idx]["kind"] in ("car", "van", "bus", "coach")
                and v_idx not in opening_target_set
                and v_idx not in opening_blockers
                and v_idx not in ambulance_indices
                and v_idx not in utility_vidxs
                and v_idx not in garage_trigger_idx
                and v_idx not in frozen_vidxs
            ]
            target_bidir = max(1, int(round(len(bidir_cands) * eff_frac)))
            # Prioritize top brick walls or staggered/swirl silhouettes
            rng.shuffle(bidir_cands)
            bidir_cands.sort(
                key=lambda i: 0 if (shape_style in ("staggered_weave", "radial_swirl") or vehicles[i]["cy"] <= 3.5) else 1
            )
            for v_idx in bidir_cands[:target_bidir]:
                vehicles[v_idx]["bidirectional"] = True
    except Exception:
        pass

    # 5c. Place Pull-Pins (`0..2`) as genuine two-step spatial locks (blocked on Turn 1 behind 1..4 vehicles,
    # gating >= 2 trapped vehicles that cannot exit until the blockers clear and the pin is pulled)!
    pull_pins = []
    try:
        if want_pull_pins > 0:
            pull_pins = place_locked_pull_pins(
                vehicles,
                garages,
                w,
                h,
                want_pull_pins,
                opening_vidxs=opening_target_set,
            )
    except Exception:
        pull_pins = []

    # 5d. Place 2-Layer Underground Lift Platforms (`0..2`)!
    # Pick compact spatial clusters of 3-4 adjacent vehicles (early/mid in peel order), copy their
    # exact vacated slots into `hiddenVehicles` with unique IDs `lift{k}_v{j}` and non-opening colors.
    lift_platforms = []
    lift_top_vidxs = set()
    lift_hidden_groups = []  # list of (set_of_top_vidxs, [hidden_vehicle_dicts])
    try:
        if want_lifts > 0 and len(order) >= 16:
            veh_obbs = [make_obb(v["cx"], v["cy"], v["angle"], v["kind"]) for v in vehicles]
            gar_spawn_obbs = []
            for g in garages:
                gx = g["pose"]["xMilli"] / 1000.0
                gy = g["pose"]["yMilli"] / 1000.0
                gang = g["pose"]["angleDeg"]
                sx, sy = freeform_garage_spawn_center(gx, gy, gang, "car")
                gar_spawn_obbs.append(make_obb(sx, sy, gang, "car"))

            def _obb_corners(obb):
                cx, cy, fx, fy, rx, ry, hl, hw = obb
                return [
                    (cx + sf * fx * hl + sr * rx * hw, cy + sf * fy * hl + sr * ry * hw)
                    for sf in (-1, 1)
                    for sr in (-1, 1)
                ]

            def _lift_eligible(vi):
                v = vehicles[vi]
                if v["kind"] not in ("car", "van", "bus"):
                    return False
                if (
                    vi in lift_top_vidxs
                    or vi in opening_target_set
                    or vi in opening_blockers
                    or vi in ambulance_indices
                    or vi in utility_vidxs
                    or vi in garage_trigger_idx
                    or vi in frozen_vidxs
                ):
                    return False
                vo = veh_obbs[vi]
                if not obb_in_bounds(vo, w, h, pad=0.0):
                    return False
                if any(obb_overlap(vo, go, margin=-0.08) for go in garage_obbs):
                    return False
                if any(obb_overlap(vo, so, margin=-0.08) for so in gar_spawn_obbs):
                    return False
                # Prevent head-on cycle with a garage-spawned vehicle when the lift rises
                if any(swept_hit(vo, so) is not None and swept_hit(so, vo) is not None for so in gar_spawn_obbs):
                    return False
                return True

            early_limit = max(12, int(len(order) * 0.68))
            seed_pool = [vi for vi in order[:early_limit] if _lift_eligible(vi)]
            placed_lift_boxes = []
            lift_color_pool = outer_colors if outer_colors else palette
            for seed_vi in seed_pool:
                if len(lift_platforms) >= want_lifts:
                    break
                if not _lift_eligible(seed_vi):
                    continue
                sv = vehicles[seed_vi]
                neighbors = [
                    vi for vi in seed_pool
                    if vi != seed_vi
                    and _lift_eligible(vi)
                    and math.hypot(vehicles[vi]["cx"] - sv["cx"], vehicles[vi]["cy"] - sv["cy"]) <= 2.65
                    and abs(pos_by_vidx[vi] - pos_by_vidx[seed_vi]) <= 12
                ]
                neighbors.sort(key=lambda vi: (abs(pos_by_vidx[vi] - pos_by_vidx[seed_vi]), math.hypot(vehicles[vi]["cx"] - sv["cx"], vehicles[vi]["cy"] - sv["cy"])))
                if len(neighbors) < 2:
                    continue
                cluster = [seed_vi] + neighbors[:3]  # 3-4 vehicles
                cluster.sort(key=lambda vi: pos_by_vidx[vi])
                all_pts = [pt for vi in cluster for pt in _obb_corners(veh_obbs[vi])]
                min_x = max(0.0, min(p[0] for p in all_pts) - 0.12)
                min_y = max(0.0, min(p[1] for p in all_pts) - 0.12)
                max_x = min(float(w), max(p[0] for p in all_pts) + 0.12)
                max_y = min(float(h), max(p[1] for p in all_pts) + 0.12)
                if any(not (max_x <= bx0 or bx1 <= min_x or max_y <= by0 or by1 <= min_y) for bx0, by0, bx1, by1 in placed_lift_boxes):
                    continue
                lift_k = len(lift_platforms) + 1
                hidden_vehs = []
                for j, vi in enumerate(cluster, start=1):
                    tv = vehicles[vi]
                    h_color = lift_color_pool[(lift_k * 3 + j) % len(lift_color_pool)]
                    hidden_vehs.append({
                        "id": f"lift{lift_k}_v{j}",
                        "kind": tv["kind"],
                        "color": h_color,
                        "x": max(0, min(w - 1, int(round(tv["cx"] - 0.5)))),
                        "y": max(0, min(h - 1, int(round(tv["cy"] - 0.5)))),
                        "direction": angle_to_dir(tv["angle"]),
                        "pose": {
                            "xMilli": int(round(tv["cx"] * 1000)),
                            "yMilli": int(round(tv["cy"] * 1000)),
                            "angleDeg": int(tv["angle"]) % 360,
                        },
                        "mystery": False,
                    })
                lift_platforms.append({
                    "id": f"lift_{lift_k}",
                    "xMilli": int(round((min_x + max_x) * 500)),
                    "yMilli": int(round((min_y + max_y) * 500)),
                    "widthMilli": int(round((max_x - min_x) * 1000)),
                    "heightMilli": int(round((max_y - min_y) * 1000)),
                    "topVehicleIds": [vehicles[vi]["id"] for vi in cluster],
                    "hiddenVehicles": hidden_vehs,
                })
                lift_top_vidxs.update(cluster)
                lift_hidden_groups.append((set(cluster), hidden_vehs))
                placed_lift_boxes.append((min_x, min_y, max_x, max_y))
    except Exception:
        lift_platforms = []
        lift_top_vidxs = set()
        lift_hidden_groups = []

    # 6. Build strategic brain-teaser passenger stream!
    # Start from legal peel order (preserving garage-spawn order), then apply:
    # (a) Controlled Layer-Inversion swaps on Lv 11+ (putting deeper buried vehicle colors AHEAD of
    #     1-2 outer blockers within the open-bay budget so players MUST park blockers in bays to dig!)
    # (b) Early `medic` wave placement so rescued ambulances immediately board & clear a bay!
    # (c) Deep multi-wave splitting of 40-seat Coaches & 24-seat Buses behind `loopCapacity`!
    raw_entries = []  # list of dicts: {color, cap, kind, is_amb_path, is_frozen}
    for ev in peel_events:
        if ev[0] == "veh":
            v_idx = ev[1]
            v = vehicles[v_idx]
            cap_v = OBB_DIMS[v["kind"]][3]
            if cap_v <= 0:
                continue
            raw_entries.append({
                "color": v["color"],
                "cap": cap_v,
                "kind": v["kind"],
                "is_amb_path": v_idx in amb_all_prereqs,
                "is_frozen": v_idx in frozen_vidxs,
                "is_lift": v_idx in lift_top_vidxs,
                "v_idx": v_idx,
            })
        else:
            _, gi, qi = ev
            spec = garages[gi]["queue"][qi]
            cap_s = OBB_DIMS[spec["kind"]][3]
            if cap_s <= 0:
                continue
            raw_entries.append({
                "color": spec["color"],
                "cap": cap_s,
                "kind": spec["kind"],
                "is_amb_path": False,
                "is_frozen": False,
                "is_lift": False,
                "v_idx": -1,
            })

    # Promote `opening_targets` + `opening_fillers` to the VERY FRONT of `raw_entries` so initial activeLoop
    # is 100% buried-vehicle colors (`opening_colors`) on Lv 11+ — guaranteeing ZERO Turn-1 instant matches!
    all_opening_list = opening_targets + opening_fillers
    if all_opening_list:
        ot_order = {v_idx: i for i, v_idx in enumerate(all_opening_list)}
        ot_items = sorted(
            [e for e in raw_entries if e["v_idx"] in ot_order],
            key=lambda e: ot_order[e["v_idx"]],
        )
        rest_items = [e for e in raw_entries if e["v_idx"] not in ot_order]
        # Place opening targets + fillers first (filling == loop_cap), then smallest opening blockers right behind!
        ob_items = sorted(
            [e for e in rest_items if e["v_idx"] in opening_blockers],
            key=lambda e: e["cap"],
        )
        other_items = [e for e in rest_items if e["v_idx"] not in opening_blockers]
        if order_num >= 6:
            # Push opening blockers behind 2 deeper entries so players must dig further before freeing them!
            head_other = other_items[:2]
            tail_other = other_items[2:]
            raw_entries = ot_items + head_other + ob_items + tail_other
        elif order_num >= 3:
            raw_entries = ot_items + ob_items + other_items
        else:
            head_other = other_items[:2]
            tail_other = other_items[2:]
            raw_entries = ot_items + head_other + ob_items + tail_other

    # Promote Emergency Ambulance `medic` passenger squads to their exact rescue turn window!
    opening_prefix_len = len(all_opening_list) if order_num >= 3 else 0
    if ambulance_indices:
        med_items = [e for e in raw_entries if e["kind"] == "ambulance"]
        non_med = [e for e in raw_entries if e["kind"] != "ambulance"]
        med_items.sort(key=lambda e: vehicles[e["v_idx"]].get("ambulanceCountdown", 99))
        for m_idx, m_entry in enumerate(med_items):
            cd = vehicles[m_entry["v_idx"]].get("ambulanceCountdown", 6)
            # Keep medic safely inside opening prefix on Lv 11+ (matching med_early_reserve so opening == loop_cap!)
            min_pos = max(len(opening_targets), 2) if order_num >= 3 else 1
            max_pos = opening_prefix_len if order_num >= 3 else len(non_med)
            insert_pos = min(len(non_med), max_pos, max(min_pos, min(cd - 1, 3 + m_idx * 4)))
            non_med.insert(insert_pos, m_entry)
            if insert_pos <= opening_prefix_len:
                opening_prefix_len += 1
        raw_entries = non_med

    has_boulder = len(want_boulders) > 0

    # (a) True Feeder-Depth Blocker Delay (Lv 11+)!
    # Because `activeLoop` holds ~56-68 passengers at once, merely swapping adjacent items leaves
    # outer blockers inside `activeLoop` (peak bays = 0). Instead, we push `hold_k` blockers'
    # passengers PAST `loopCapacity` (+6..+9 positions deeper in the feeder!) while ensuring at
    # most `open_bays - 1` blockers are held in bays simultaneously — 100% mathematically solvable
    # while genuinely forcing players to park blockers in bays (`peak bays >= 2..3`) to dig out colors!
    if order_num >= 3:
        delayed_slots = []  # (emit_pos, orig_idx, entry)
        window_i = max(opening_prefix_len, 2 if (has_boulder and (want_ambulances > 0 or want_frozen > 0)) else 0)
        # Keep any pre-window entries in order
        for pre in range(window_i):
            delayed_slots.append((pre, pre, raw_entries[pre]))

        n_raw = len(raw_entries)
        loop_scale = 1.0 if cfg["loop_cap"] <= 80 else (1.45 if cfg["loop_cap"] <= 112 else 1.75)
        while window_i < n_raw:
            # Current open bays (boulders clear as departures accumulate)
            eff_bays = open_start_bays if (has_boulder and window_i < 12) else bay_count
            if eff_bays <= 2:
                hold_k = 1
            elif eff_bays == 3:
                if order_num <= 6:
                    hold_k = 1
                elif order_num <= 10:
                    hold_k = 2 if window_i >= 8 else 1
                else:
                    hold_k = 2
            elif eff_bays == 4:
                hold_k = 3 if (order_num >= 21 and window_i >= 6) else 2
            else:
                hold_k = 4 if (order_num >= 21 and window_i >= 8) else 3

            # Push held blockers genuinely past the dense 104-136 passenger activeLoop!
            base_flush = 5 if order_num <= 10 else (6 if order_num <= 20 else 7)
            flush_k = int(round(base_flush * loop_scale))
            cycle_len = hold_k + flush_k
            end_i = min(n_raw, window_i + cycle_len)
            cycle = raw_entries[window_i:end_i]

            if len(cycle) >= hold_k + 3:
                held = []
                flushed = []
                delayable_kinds = ("car", "van", "bus") if order_num >= 16 else ("car", "van")
                for offset, item in enumerate(cycle):
                    can_delay = (
                        len(held) < hold_k
                        and offset < hold_k + 2
                        and not item["is_amb_path"]
                        and not item["is_frozen"]
                        and not item.get("is_lift", False)
                        and item["v_idx"] not in opening_blockers
                        and item["kind"] in delayable_kinds
                    )
                    if can_delay:
                        held.append((window_i + offset, item))
                    else:
                        flushed.append((window_i + offset, item))
                # Monochromatic wave compression (Lv 21+): group flushed items by color in first-seen
                # order so the loop shows bold 24-56 rider waves (2-4 visible colors) instead of sprinkles!
                if order_num >= 21 and len(flushed) >= 4:
                    seen_cols = []
                    for _, it in flushed:
                        if it["color"] not in seen_cols:
                            seen_cols.append(it["color"])
                    col_rank = {c: idx_c for idx_c, c in enumerate(seen_cols)}
                    flushed.sort(key=lambda pair: (col_rank[pair[1]["color"]], pair[0]))
                # Emit the flush vehicles FIRST (on activeLoop), then the held blockers AFTER them!
                emit_cursor = window_i
                for orig_idx, item in flushed:
                    delayed_slots.append((emit_cursor, orig_idx, item))
                    emit_cursor += 1
                for orig_idx, item in held:
                    delayed_slots.append((emit_cursor, orig_idx, item))
                    emit_cursor += 1
            else:
                for offset, item in enumerate(cycle):
                    delayed_slots.append((window_i + offset, window_i + offset, item))

            window_i = end_i

        delayed_slots.sort(key=lambda t: (t[0], t[1]))
        raw_entries = [t[2] for t in delayed_slots]

    # Insert lift hiddenVehicles' passenger entries strictly AFTER the last top vehicle of each lift peels!
    if lift_hidden_groups:
        for top_set, hidden_vehs in lift_hidden_groups:
            last_top_idx = opening_prefix_len - 1
            for ri, re_item in enumerate(raw_entries):
                if re_item["v_idx"] in top_set and ri > last_top_idx:
                    last_top_idx = ri
            insert_at = max(opening_prefix_len, last_top_idx + 1)
            for hv in hidden_vehs:
                hv_cap = OBB_DIMS[hv["kind"]][3]
                if hv_cap <= 0:
                    continue
                raw_entries.insert(insert_at, {
                    "color": hv["color"],
                    "cap": hv_cap,
                    "kind": hv["kind"],
                    "is_amb_path": False,
                    "is_frozen": False,
                    "is_lift": True,
                    "v_idx": -2,
                })
                insert_at += 1

        # Color-separation polish: make sure held blockers don't accidentally share colors with the
        # first 3 flush vehicles right in front of them (otherwise they'd sneak onto activeLoop early!)
        # Note: we only keep exact vehicle color parity because `raw_entries` holds references to the
        # exact colors already assigned to vehicles; instead we avoid adjacent color collisions via
        # `loop_cap` sizing below (52..64 pax)!

    # (b) Wave-split 40-seat Coaches, 24-seat VIP Limos & 24-seat Buses deeply behind `loopCapacity`!
    # Keep opening_targets/fillers (0..len(all_opening_list)) intact so they fill 100% of initial activeLoop
    # without leaking any outer_colors onto Turn 1!
    staged = []
    tie = 0
    n_raw = len(raw_entries)
    next_big_hold_allowed = max(opening_prefix_len, 4 if has_boulder else 1)
    for step_idx, entry in enumerate(raw_entries):
        color = entry["color"]
        cap = entry["cap"]
        is_medic = color == "medic"
        is_vip = color == "vip"
        in_opening_lock = step_idx < opening_prefix_len or entry["v_idx"] in opening_blockers
        can_hold = step_idx >= next_big_hold_allowed and not entry["is_amb_path"] and entry["v_idx"] not in opening_blockers
        if not in_opening_lock and is_vip and cap == 24 and (can_hold or not has_boulder) and step_idx < n_raw - 3:
            d1 = min(n_raw - 1, step_idx + (10 if order_num >= 21 else 7))
            staged.append((step_idx, tie, color, 12)); tie += 1
            staged.append((d1, tie, color, 12)); tie += 1
        elif not in_opening_lock and not is_medic and cap == 40 and (can_hold or (order_num >= 6 and not has_boulder)) and step_idx < n_raw - 4:
            d1 = min(n_raw - 2, step_idx + (10 if order_num >= 21 else 8))
            d2 = min(n_raw - 1, step_idx + (18 if order_num >= 21 else 14))
            staged.append((step_idx, tie, color, 16)); tie += 1
            staged.append((d1, tie, color, 12)); tie += 1
            staged.append((d2, tie, color, 12)); tie += 1
            next_big_hold_allowed = max(next_big_hold_allowed, step_idx + (2 if order_num >= 21 else 3))
        elif not in_opening_lock and not is_medic and cap == 24 and can_hold and step_idx < n_raw - 3:
            d1 = min(n_raw - 1, step_idx + (11 if order_num >= 21 else 8))
            staged.append((step_idx, tie, color, 12)); tie += 1
            staged.append((d1, tie, color, 12)); tie += 1
            next_big_hold_allowed = step_idx + (1 if order_num >= 21 else 2)
        elif not in_opening_lock and not is_medic and cap == 16 and can_hold and order_num >= 11 and step_idx % 2 == 1 and step_idx < n_raw - 2:
            d1 = min(n_raw - 1, step_idx + (9 if order_num >= 21 else 6))
            staged.append((step_idx, tie, color, 8)); tie += 1
            staged.append((d1, tie, color, 8)); tie += 1
        else:
            staged.append((step_idx, tie, color, cap)); tie += 1

    staged.sort(key=lambda item: (item[0], item[1]))
    full_stream = [(color, cap) for _, _, color, cap in staged]

    def compress_runs(entries):
        out = []
        for color, cap in entries:
            if cap <= 0:
                continue
            if out and out[-1]["color"] == color:
                out[-1]["count"] += cap
            else:
                out.append({"color": color, "count": cap})
        return out

    # 7. Trap-Setting Feeder Boom Gate(s) holding back 30-36% of passengers until 74-82% boarded!
    feeder_gates = []
    gated_runs = []
    if want_boom_gates > 0 and len(full_stream) >= 14:
        split_idx = max(10, int(len(full_stream) * (0.62 if order_num >= 21 else 0.68)))
        main_entries = full_stream[:split_idx]
        gated_entries = full_stream[split_idx:]
        runs = compress_runs(main_entries)
        gated_runs = compress_runs(gated_entries)
        main_pax = sum(r["count"] for r in runs)
        hi_unlock = max(32, min(main_pax - 24, ((int(main_pax * 0.84)) // 4) * 4))
        if want_boom_gates >= 2:
            lo_unlock = max(24, min(hi_unlock - 24, ((int(main_pax * 0.52)) // 4) * 4))
            feeder_gates.append({"arm": "left", "unlockAfterBoarded": lo_unlock})
            feeder_gates.append({"arm": "right", "unlockAfterBoarded": hi_unlock})
        else:
            arm = "left" if order_num % 2 == 0 else "right"
            feeder_gates.append({"arm": arm, "unlockAfterBoarded": hi_unlock})
    else:
        runs = compress_runs(full_stream)

    # 8. Assign mystery '?' — on Lv 25+ or `mystery_vault`, cluster into a cohesive inner vault
    #    anchored near the ambulance(s) or board center (inspired by Lv 529) instead of scattering!
    mystery_count = cfg.get("mysteries", 0)
    if mystery_count > 0 and len(order) > 8:
        deep_candidates = [
            v_idx
            for v_idx in order[len(order) // 5 : -1]
            if vehicles[v_idx]["kind"] in ("car", "bus", "van")
            and len(direct_blockers[v_idx]) >= 1
            and not vehicles[v_idx].get("frozenDepartures")
            and v_idx not in garage_trigger_idx
        ]
        if shape_style == "mystery_vault" or order_num >= 25:
            if ambulance_indices:
                ax = sum(vehicles[i]["cx"] for i in ambulance_indices) / len(ambulance_indices)
                ay = sum(vehicles[i]["cy"] for i in ambulance_indices) / len(ambulance_indices)
            else:
                ax, ay = w * 0.5, h * 0.55
            deep_candidates.sort(
                key=lambda i: (
                    math.hypot(vehicles[i]["cx"] - ax, vehicles[i]["cy"] - ay)
                    - 0.35 * len(direct_blockers[i])
                )
            )
        else:
            rng.shuffle(deep_candidates)
        for v_idx in deep_candidates[:mystery_count]:
            vehicles[v_idx]["mystery"] = True

    # 8b. Reusable Chained Convoys (`chainGroup`, inspired by Lv 230):
    #     Link adjacent pairs of different-color, non-frozen, non-ambulance, non-limo vehicles
    #     whose prerequisites do not cross-block (so both launch together into 2 bays!).
    want_chains = cfg.get("chains", 0)
    used_chain = set()
    if want_chains > 0 and bay_count >= 3:
        chain_k = 0
        cands = [
            i for i in order
            if vehicles[i]["kind"] in ("car", "van", "bus")
            and not vehicles[i].get("frozenDepartures")
            and i not in ambulance_indices
            and i not in opening_blockers
            and i not in garage_trigger_idx
            and i not in lift_top_vidxs
        ]
        for a in cands:
            if chain_k >= want_chains:
                break
            if a in used_chain:
                continue
            va = vehicles[a]
            best_b = None
            best_score = 999.0
            for b in cands:
                if b <= a or b in used_chain:
                    continue
                if a in prereqs[b] or b in prereqs[a]:
                    continue
                vb = vehicles[b]
                if va["color"] == vb["color"]:
                    continue
                dist = math.hypot(va["cx"] - vb["cx"], va["cy"] - vb["cy"])
                if dist <= 1.95 and dist < best_score:
                    # Prefer pairs near each other in peel order so linking them rarely deadlocks
                    if abs(pos_by_vidx[a] - pos_by_vidx[b]) <= 8:
                        best_score = dist
                        best_b = b
            if best_b is not None:
                # Verify adding this chained pair introduces NO transitive dependency cycle across groups!
                # Collapse each chained pair into a single super-node and check DAG via Kahn's algorithm.
                test_pairs = [(a, best_b)]
                group_map = {}
                for vi, vv in enumerate(vehicles):
                    cg = vv.get("chainGroup")
                    if cg:
                        group_map.setdefault(cg, []).append(vi)
                group_map["__cand__"] = [a, best_b]
                rep_of = {vi: vi for vi in range(len(vehicles))}
                for members in group_map.values():
                    r0 = members[0]
                    for m in members:
                        rep_of[m] = r0
                nodes = set(rep_of.values())
                indeg = {nd: 0 for nd in nodes}
                adj = {nd: set() for nd in nodes}
                for vi in range(len(vehicles)):
                    rv = rep_of[vi]
                    for blk in direct_blockers[vi]:
                        rb = rep_of[blk]
                        if rb != rv and rv not in adj[rb]:
                            adj[rb].add(rv)
                            indeg[rv] += 1
                q_kahn = [nd for nd, d in indeg.items() if d == 0]
                vis_cnt = 0
                while q_kahn:
                    cur = q_kahn.pop()
                    vis_cnt += 1
                    for nxt in adj[cur]:
                        indeg[nxt] -= 1
                        if indeg[nxt] == 0:
                            q_kahn.append(nxt)
                if vis_cnt != len(nodes):
                    continue
                chain_k += 1
                gid = f"chain_{chain_k}"
                vehicles[a]["chainGroup"] = gid
                vehicles[best_b]["chainGroup"] = gid
                used_chain.add(a)
                used_chain.add(best_b)

    # 8c. Assign Fog Cluster (`fogged: true`) — tight spatial cluster of interior non-utility/non-mystery vehicles!
    try:
        if want_fog_count > 0:
            fog_cands = [
                v_idx for v_idx in order
                if vehicles[v_idx]["kind"] in ("car", "van", "bus", "coach")
                and len(direct_blockers[v_idx]) >= 1
                and not vehicles[v_idx].get("mystery")
                and not vehicles[v_idx].get("frozenDepartures")
                and v_idx not in utility_vidxs
                and v_idx not in ambulance_indices
                and v_idx not in opening_target_set
                and v_idx not in opening_blockers
            ]
            # Offset fog anchor slightly from mystery vault/center so fog & mystery form distinct zones
            fx = w * (0.38 if order_num % 2 == 0 else 0.62)
            fy = h * (0.42 if order_num % 3 == 0 else 0.56)
            fog_cands.sort(key=lambda i: math.hypot(vehicles[i]["cx"] - fx, vehicles[i]["cy"] - fy))
            for v_idx in fog_cands[:want_fog_count]:
                vehicles[v_idx]["fogged"] = True
    except Exception:
        pass

    # 8d. Assign Orange Rope Tether Clamps (`0..1`) wrapping 1 central target vehicle
    # and tethering it to 2-3 nearby surrounding anchor vehicles!
    clamps = []
    try:
        if want_clamps > 0 and len(order) >= 14:
            excluded_clamp_targets = (
                opening_target_set
                | opening_blockers
                | utility_vidxs
                | ambulance_indices
                | amb_all_prereqs
                | frozen_vidxs
                | garage_trigger_idx
                | lift_top_vidxs
                | used_chain
                | {vi for vi in order if pos_by_vidx[vi] < 5}
            )
            excluded_clamp_anchors = utility_vidxs | frozen_vidxs | ambulance_indices | used_chain
            clamps = place_rope_tether_clamps(
                vehicles,
                garages,
                w,
                h,
                want_clamps,
                excluded_target_vidxs=excluded_clamp_targets,
                excluded_anchor_vidxs=excluded_clamp_anchors,
                pull_pins=pull_pins,
            )
    except Exception:
        clamps = []

    max_extra_bays = 7 - bay_count
    blocked_bays = [
        {"bayIndex": b_idx, "clearsAfterDepartures": b_deps}
        for (b_idx, b_deps) in want_boulders
    ]

    out_vehicles = []
    for v in vehicles:
        entry = {
            "id": v["id"],
            "kind": v["kind"],
            "color": v["color"],
            "x": max(0, min(w - 1, int(round(v["cx"] - 0.5)))),
            "y": max(0, min(h - 1, int(round(v["cy"] - 0.5)))),
            "direction": angle_to_dir(v["angle"]),
            "pose": {
                "xMilli": int(round(v["cx"] * 1000)),
                "yMilli": int(round(v["cy"] * 1000)),
                "angleDeg": int(v["angle"]) % 360,
            },
            "mystery": bool(v.get("mystery", False)),
        }
        if v.get("ambulanceCountdown"):
            entry["ambulanceCountdown"] = int(v["ambulanceCountdown"])
        if v.get("frozenDepartures"):
            entry["frozenDepartures"] = int(v["frozenDepartures"])
        if v.get("chainGroup"):
            entry["chainGroup"] = v["chainGroup"]
        if v.get("bidirectional"):
            entry["bidirectional"] = True
        if v.get("fogged"):
            entry["fogged"] = True
        out_vehicles.append(entry)

    out_garages = []
    for g in garages:
        g_entry = {
            "id": g["id"],
            "x": g["x"],
            "y": g["y"],
            "exitDirection": g["exitDirection"],
            "pose": g["pose"],
            "queue": g["queue"],
        }
        if g.get("wideGroup"):
            g_entry["wideGroup"] = g["wideGroup"]
        out_garages.append(g_entry)

    main_pax = sum(r["count"] for r in runs)
    shape_cap = min(104, cfg["loop_cap"]) if cfg["shape"] == "oval" else cfg["loop_cap"]
    loop_cap = min(main_pax, shape_cap)
    loop_cap = max(48, (loop_cap // 4) * 4)

    level = {
        "schemaVersion": 1,
        "id": cfg["id"],
        "order": order_num,
        "title": cfg["title"],
        "difficulty": cfg["difficulty"],
        "biomeTheme": cfg["biome"],
        "grid": {"width": w, "height": h},
        "bayCount": bay_count,
        "maxExtraBays": max_extra_bays,
        "trackShape": cfg["shape"],
        "loopCapacity": loop_cap,
        "blockedBays": blocked_bays,
        "walls": [],
        "vehicles": out_vehicles,
        "garages": out_garages,
        "passengerRuns": runs,
        "feederGates": feeder_gates,
        "gatedPassengerRuns": gated_runs,
        "boosters": {
            "extraBay": max_extra_bays,
            "sortQueue": 99,
            "airLift": 99,
            "shuffle": 99,
        },
    }
    if pull_pins:
        level["pullPins"] = pull_pins
    if lift_platforms:
        level["liftPlatforms"] = lift_platforms
    if clamps:
        level["clamps"] = clamps
    return level


# Curated dense early-to-mid angled map roster (Lv 3..20, 3 starting bays)
# Format: (title, lot_style, shape, diff, w, h, colors, buses, coaches, vans, garages, mysteries, boulders, loop_cap, min_veh)
EARLY_SHAPED_3_20 = {
    3:  ("Diagonal Weave",      "mixed_diagonal",    "capsule", "easy",   9,  9,  6, 5, 1, 6, 0, 4, [],        128, 28),
    4:  ("Parquet Crossing",    "tilted_parquet_30", "heart",   "easy",  10, 10,  7, 6, 1, 6, 0, 4, [],        128, 30),
    5:  ("Heartbeat Slant",     "true_heart",        "arch",    "easy",  10, 10,  7, 6, 2, 7, 0, 5, [],        128, 32),
    7:  ("Windmill Junction",   "windmill_pinwheel", "kidney",  "easy",  11, 11,  8, 7, 2, 8, 0, 6, [],        128, 34),
    8:  ("Criss-Cross Plaza",   "diamond_45",        "capsule", "easy",  11, 11,  8, 8, 2, 7, 0, 6, [(2, 5)],  128, 32),
    10: ("Starlight Express",   "star_pinwheel",     "arch",    "easy",  11, 11,  8, 8, 3, 9, 0, 7, [],        132, 36),
    11: ("Shuttle Columns",     "twin_columns_cap",  "oval",    "easy",  11, 11,  8, 11, 3, 12, 1, 8, [(2, 6)],104, 38),
    12: ("Hourglass Bypass",    "hourglass_bowtie",  "kidney",  "easy",  12, 12,  8, 12, 3, 12, 0, 8, [(2, 6)],132, 36),
    13: ("Hexagon Boulevard",   "hex_chevron",       "capsule", "easy",  12, 12,  9, 11, 4, 12, 1, 9, [(2, 6)],132, 40),
    14: ("Tilted Valentine",    "tilted_parquet_30", "heart",   "easy",  12, 12,  8, 13, 3, 14, 0, 9, [(2, 6)],132, 38),
    16: ("Metro Skew",          "mixed_diagonal",    "oval",    "easy",  12, 12,  9, 13, 4, 14, 1, 10,[(2, 7)],104, 42),
    17: ("Crimson Heart",       "true_heart",        "kidney",  "easy",  12, 12,  9, 14, 4, 14, 0, 10,[(2, 7)],132, 40),
    18: ("Quarry Windmill",     "windmill_pinwheel", "capsule", "easy",  12, 12,  9, 13, 4, 14, 0, 10,[(2, 7)],132, 38),
    19: ("City Starburst",      "star_pinwheel",     "heart",   "easy",  12, 12,  9, 14, 4, 14, 0, 11,[(2, 7)],132, 40),
    20: ("Hourglass Master",    "hourglass_bowtie",  "arch",    "easy",  13, 13,  9, 15, 5, 15, 0, 12,[(2, 8)],132, 44),
}

TITLES_21_55 = [
    # 21..30 (4-Bay Meadow Blossom — dense brain-teasers!)
    ("Diamond Crossing", "diamond_45"),
    ("Heartland Jam", "true_heart"),
    ("VIP Limo Boulevard", "mixed_diagonal"),
    ("Starlight Pinwheel", "star_pinwheel"),
    ("Honeycomb Junction", "hex_chevron"),
    ("Emergency Facet", "tilted_parquet_30"),
    ("Windmill Heartbeat", "windmill_pinwheel"),
    ("Column Crossfire", "twin_columns_cap"),
    ("Compass Rose", "star_pinwheel"),
    ("Angled Depot Switch", "hex_chevron"),
    # 31..40 (4-Bay Meadow Blossom — hard)
    ("Hourglass Emerald", "hourglass_bowtie"),
    ("Cupid's Commute", "true_heart"),
    ("Frostbite Avenue", "mixed_diagonal"),
    ("Solar Flare", "star_pinwheel"),
    ("Parquet Interchange", "mystery_vault"),
    ("Prism Diamond", "diamond_45"),
    ("Sweetheart Gridlock", "true_heart"),
    ("Crossing Gate Bypass", "twin_columns_cap"),
    ("Pentagram Rush", "star_pinwheel"),
    ("Windmill Express", "windmill_pinwheel"),
    # 41..50 (4-Bay Golden Sunset — expert)
    ("Sapphire Cut", "diamond_45"),
    ("Golden Heart", "pillar_fortress"),
    ("Downtown Skew", "tilted_parquet_30"),
    ("Galaxy Hub", "star_pinwheel"),
    ("Hexa-Terminal", "hex_chevron"),
    ("Crown Hourglass", "quilt_bastion"),
    ("Pulse Center", "true_heart"),
    ("Apex Columns", "twin_columns_cap"),
    ("Starburst Windmill", "windmill_pinwheel"),
    ("Four-Bay Finale", "mystery_vault"),
    # 51..55 (5-Bay Master Cap Tier!)
    ("Grand Diamond", "diamond_45"),
    ("Royal Heart", "true_heart"),
    ("Supernova Star", "star_pinwheel"),
    ("Crossroads Citadel", "pillar_fortress"),
    ("Bus Fever Grandmaster", "quilt_bastion"),
]

# Curated stage-by-stage obstacle schedule (every obstacle genuinely constrains choices!)
LIMO_LEVELS = {23, 25, 27, 29, 32, 34, 36, 39, 40, 43, 45, 47, 49, 50, 51, 53, 55}
AMBULANCE_LEVELS = {26, 28, 30, 31, 33, 35, 37, 39, 41, 42, 44, 46, 48, 49, 51, 52, 54, 55}
GARAGE_LEVELS = {30, 32, 34, 37, 39, 41, 44, 46, 48, 50, 52, 53, 55}
FROZEN_LEVELS = {33, 35, 36, 38, 39, 40, 42, 43, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55}
BOOM_GATE_LEVELS = {38, 40, 41, 43, 45, 46, 48, 49, 50, 51, 52, 53, 54, 55}
BOULDER_LEVELS = {21, 22, 24, 25, 28, 30, 31, 32, 33, 34, 35, 36, 38, 40, 41, 42, 43, 47, 48, 49, 50, 51, 52, 53, 54, 55}


def main():
    only_orders = None
    if "--only" in sys.argv:
        idx_arg = sys.argv.index("--only")
        if idx_arg + 1 < len(sys.argv):
            only_orders = {int(x.strip()) for x in sys.argv[idx_arg + 1].split(",") if x.strip()}

    for order, spec in sorted(EARLY_SHAPED_3_20.items()):
        if only_orders is not None and order not in only_orders:
            continue
        (title, lot_style, shape, diff, w, h, colors, buses, coaches, vans, garages, mysteries, boulders, loop_cap, min_veh) = spec
        level_id = f"level-{order:02d}"
        cfg = {
            "order": order,
            "id": level_id,
            "title": title,
            "difficulty": diff,
            "biome": "city",
            "lot": lot_style,
            "shape": shape,
            "w": w,
            "h": h,
            "bays": 3,
            "colors": colors,
            "buses": buses,
            "coaches": coaches,
            "mysteries": mysteries,
            "loop_cap": loop_cap,
            "limos": 0,
            "ambulances": 0,
            "vans": vans,
            "garages": garages,
            "frozen": 0,
            "boom_gates": 0,
            "boulders": boulders,
            "chains": 2 if order in (50, 53, 55) else (1 if order in (32, 35, 42, 46, 54) else 0),
            "min_veh": min_veh,
            "seed": 3000 + order * 139,
        }
        lvl = generate_shaped_level(cfg)
        fname = f"{level_id}.json"
        (LEVELS_DIR / fname).write_text(json.dumps(lvl, indent=2) + "\n")
        total_pax = sum(r["count"] for r in lvl["passengerRuns"])
        g_veh = sum(len(g["queue"]) for g in lvl["garages"])
        print(
            f"Generated {fname}: {title:<22} | city   | {lot_style:<17} | {w:>2}x{h:<2} | bays=3 | veh={len(lvl['vehicles']):>2}+{g_veh:<2} | pax={total_pax:>4} | rock={len(lvl['blockedBays'])}"
        )

    all_files = [f"level-{i:02d}.json" for i in range(1, 21)]

    for idx, (title, lot_style) in enumerate(TITLES_21_55):
        order = 21 + idx
        level_id = f"level-{order:02d}"
        if only_orders is not None and order not in only_orders:
            all_files.append(f"{level_id}.json")
            continue
        is_five_bay = order >= 51
        bays = 5 if is_five_bay else 4
        biome = "meadow" if order <= 40 else "sunset"
        shape_21_55 = TRACK_SHAPES[(order - 1) % len(TRACK_SHAPES)]
        dense_loop_cap = 104 if shape_21_55 == "oval" else (136 if order >= 31 else 132)
        if order <= 28:
            diff = "medium"
            w, h = 13, 13 if order >= 25 else 12
            colors = 8 if order % 2 == 1 else 9
            buses = 15 + (order % 3)
            mysteries = 9 if order >= 23 else 8
            loop_cap = dense_loop_cap
            min_veh = 40 + (order % 4) * 2
        elif order <= 40:
            diff = "hard"
            w, h = (14, 14) if order >= 36 else (13, 13)
            colors = 9
            buses = 17 + (order % 3)
            mysteries = 11
            loop_cap = dense_loop_cap
            min_veh = (44 if w == 13 else 48) + (order % 3) * 2
        elif order <= 50:
            diff = "expert"
            w, h = 14, 14
            colors = 9
            buses = 19 + (order % 3)
            mysteries = 12
            loop_cap = dense_loop_cap
            min_veh = 48 + (order % 4) * 2
        else:
            diff = "expert"
            w, h = 14, 14
            colors = 9
            buses = 20 + (order % 3)
            mysteries = 14
            loop_cap = dense_loop_cap
            min_veh = 52 + (order % 3) * 2

        limos = 2 if order in (50, 51, 53, 55) else (1 if order in LIMO_LEVELS else 0)
        coaches = (
            0
            if (lot_style == "hex_chevron" and (limos > 0 or order == 30) and order < 50)
            else (5 if limos > 0 else (6 if order >= 36 else 5))
        )
        if order >= 50:
            coaches = max(coaches, int(round(min_veh * 0.20)))
        ambulances = 2 if order in (46, 52, 55) else (1 if order in AMBULANCE_LEVELS else 0)
        vans = 20 if order >= 41 else (17 if order >= 31 else 15)
        garages = 2 if (order in GARAGE_LEVELS and order >= 30) else 0
        if order in (48, 53, 55):
            garages = 3
        frozen = 0
        if order in FROZEN_LEVELS:
            frozen = 6 if order >= 45 else (5 if order >= 38 else 4)
        boom_gates = 0
        if order in BOOM_GATE_LEVELS:
            boom_gates = 2 if order in (45, 48, 52, 54, 55) else 1

        # MULTI-BOULDER BAYS with meaningful shatter thresholds so boulders constrain 12-16 turns!
        boulders = []
        if order in BOULDER_LEVELS:
            if bays == 4:
                boulders = [(2, 8), (3, 16)]
            elif bays == 5:
                if order == 51:
                    boulders = [(3, 8), (4, 16)]
                else:
                    boulders = [(2, 7), (3, 14), (4, 21)]

        if order == 23:
            title = "VIP Limo Boulevard"
        elif order == 26:
            title = "Emergency Facet"
        elif order == 30:
            title = "Angled Depot Switch"
        elif order == 33:
            title = "Frostbite Avenue"
        elif order == 38:
            title = "Crossing Gate Bypass"

        # Option A debut schedule for Lv 21-55: brown @ 25 (10 colors), bidirectional @ 35, navy @ 45 (11 colors), pull_pins @ 55
        if order >= 45:
            colors = 11
        elif order >= 25:
            colors = 10
        bidir_21_55 = 0.0
        if order >= 35:
            bidir_21_55 = 0.18 if order == 35 else round(0.12 + ((order - 35) / 20.0) * 0.05, 2)
        pins_21_55 = 1 if order == 55 else 0

        # Rotate all 28 base silhouettes across Lv 21-55 while preserving iconic showcase floors
        showcase_21_55 = {
            23: "true_heart",
            25: "chevron_crown",
            30: "twin_garage_wall",
            35: "mystery_vault",
            42: "pillar_fortress",
            45: "butterfly_spine",
            50: "quilt_bastion",
            55: "same_color_core",
        }
        lot_21_55 = showcase_21_55.get(order, ALL_BASE_SILHOUETTES[(order - 21) % len(ALL_BASE_SILHOUETTES)])
        s_trans, s_cut = silhouette_variant_for_order(
            order, w, h, attempt_offset=0,
            lock_top=(lot_21_55 == "twin_garage_wall"),
            is_showcase=(order in showcase_21_55),
        )

        cfg = {
            "order": order,
            "id": level_id,
            "title": title,
            "difficulty": diff,
            "biome": biome,
            "lot": lot_21_55,
            "silhouette_transform": s_trans,
            "silhouette_cutout": s_cut,
            "shape": TRACK_SHAPES[(order - 1) % len(TRACK_SHAPES)],
            "w": w,
            "h": h,
            "bays": bays,
            "colors": colors,
            "buses": buses,
            "coaches": coaches,
            "mysteries": mysteries,
            "loop_cap": loop_cap,
            "limos": limos,
            "ambulances": ambulances,
            "vans": vans,
            "garages": garages,
            "frozen": frozen,
            "boom_gates": boom_gates,
            "boulders": boulders,
            "chains": 2 if order in (50, 53, 55) else (1 if order in (32, 35, 42, 46, 54) else 0),
            "bidirectional_frac": bidir_21_55,
            "pull_pins": pins_21_55,
            "min_veh": min_veh,
            "seed": 2100 + order * 137,
        }
        lvl = generate_shaped_level(cfg)
        fname = f"{level_id}.json"
        (LEVELS_DIR / fname).write_text(json.dumps(lvl, indent=2) + "\n")
        all_files.append(fname)
        tags = []
        if any(v["kind"] == "coach" for v in lvl["vehicles"]):
            tags.append(f"40x{sum(1 for v in lvl['vehicles'] if v['kind']=='coach')}")
        if any(v["kind"] == "limo" for v in lvl["vehicles"]):
            tags.append(f"LIMO({sum(1 for v in lvl['vehicles'] if v['kind']=='limo')})")
        if any(v["kind"] == "ambulance" for v in lvl["vehicles"]):
            cds = [v["ambulanceCountdown"] for v in lvl["vehicles"] if v["kind"] == "ambulance"]
            tags.append(f"AMB{cds}")
        if lvl["garages"]:
            tags.append(f"GAR({len(lvl['garages'])})")
        if any(v.get("frozenDepartures") for v in lvl["vehicles"]):
            fdeps = sorted(v["frozenDepartures"] for v in lvl["vehicles"] if v.get("frozenDepartures"))
            tags.append(f"ICE{fdeps}")
        if lvl["feederGates"]:
            tags.append(f"GATE({len(lvl['feederGates'])})")
        if lvl["blockedBays"]:
            tags.append(f"ROCK({len(lvl['blockedBays'])})")
        total_pax = sum(r["count"] for r in lvl["passengerRuns"]) + sum(r["count"] for r in lvl["gatedPassengerRuns"])
        g_veh = sum(len(g["queue"]) for g in lvl["garages"])
        print(
            f"Generated {fname}: {title:<22} | {biome:<6} | {lot_style:<17} | {w:>2}x{h:<2} | bays={bays} | veh={len(lvl['vehicles']):>2}+{g_veh:<2} | pax={total_pax:>4} | {' '.join(tags)}"
        )

    (LEVELS_DIR / "index.json").write_text(json.dumps(all_files, indent=2) + "\n")
    print(f"Updated levels/index.json with {len(all_files)} levels (1-20: 3 bays, 21-50: 4 bays, 51-55: 5 bays).")


if __name__ == "__main__":
    main()
