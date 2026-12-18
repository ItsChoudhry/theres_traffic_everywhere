import json
import math
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LEVELS_DIR = ROOT / "levels"

ALL_COLORS = ["red", "blue", "cyan", "yellow", "green", "purple", "orange", "pink", "teal"]
TRACK_SHAPES = ["oval", "capsule", "heart", "arch", "kidney"]

# Exact OBB extents matching crates/bus-engine/src/obb.rs
OBB_DIMS = {
    "car": (0.40, 0.82, 2, 8),
    "van": (0.41, 1.12, 3, 16),
    "bus": (0.42, 1.38, 3, 24),
    "coach": (0.43, 1.84, 4, 40),
    "limo": (0.42, 1.88, 4, 24),
    "ambulance": (0.40, 0.84, 2, 8),
}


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
    while active_vehs and guard < 400:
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
        elif shape_style == "star_pinwheel":
            arms = 5 if order_num % 2 == 1 else 6
            rings = 3 if w >= 12 else 2
            slots = build_star_pinwheel_slots(w, h, arms, rings, sub_rng, target_limos=want_limos, target_coaches=want_coaches, prefer_bigger=order_num >= 11)
        else:
            slots = build_hex_chevron_slots(w, h, cfg["buses"], sub_rng, target_limos=want_limos, target_coaches=want_coaches, prefer_bigger=order_num >= 11)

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

    # 2. Place 1-3 Disappearing Angled Garages (holding 3 queued vehicles each!)
    # Prefers interior positions that ACTUALLY block trapped vehicles behind them until emptied & vanished!
    garages = []
    garage_obbs = []
    garage_trigger_idx = {}
    if want_garages > 0:
        initial_order = peel_order(vehicles)
        assert initial_order is not None
        veh_obbs = [make_obb(v["cx"], v["cy"], v["angle"], v["kind"]) for v in vehicles]
        g_depth = 3 if order_num >= 11 else 2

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
            scored_cands.append((blocks_count, -pos_rank, v_idx, gx, gy, g_obb))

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
                "queue": [
                    {"id": f"{gid}_{chr(97 + qi)}", "kind": "car", "color": "blue"}
                    for qi in range(g_depth)
                ],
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
            v["ambulanceCountdown"] = cd + (2 if order_num >= 11 else 0)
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
    opening_blockers = set()
    if order_num >= 11 and len(palette) >= 6:
        n_open_cols = 3 if (len(palette) >= 7 and cfg["loop_cap"] >= 120) else 2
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
    elif 7 <= order_num <= 10 and len(palette) >= 6:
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
            raw_entries.append({
                "color": v["color"],
                "cap": OBB_DIMS[v["kind"]][3],
                "kind": v["kind"],
                "is_amb_path": v_idx in amb_all_prereqs,
                "is_frozen": v_idx in frozen_vidxs,
                "v_idx": v_idx,
            })
        else:
            _, gi, qi = ev
            spec = garages[gi]["queue"][qi]
            raw_entries.append({
                "color": spec["color"],
                "cap": OBB_DIMS[spec["kind"]][3],
                "kind": spec["kind"],
                "is_amb_path": False,
                "is_frozen": False,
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
        if order_num >= 11:
            # Put opening blockers right behind the opening lock so once you dig 1-2 targets, blockers clear!
            raw_entries = ot_items + ob_items + other_items
        else:
            head_other = other_items[:2]
            tail_other = other_items[2:]
            raw_entries = ot_items + head_other + ob_items + tail_other

    # Promote Emergency Ambulance `medic` passenger squads to their exact rescue turn window!
    opening_prefix_len = len(all_opening_list) if order_num >= 11 else 0
    if ambulance_indices:
        med_items = [e for e in raw_entries if e["kind"] == "ambulance"]
        non_med = [e for e in raw_entries if e["kind"] != "ambulance"]
        med_items.sort(key=lambda e: vehicles[e["v_idx"]].get("ambulanceCountdown", 99))
        for m_idx, m_entry in enumerate(med_items):
            cd = vehicles[m_entry["v_idx"]].get("ambulanceCountdown", 6)
            # Keep medic safely inside opening prefix on Lv 11+ (matching med_early_reserve so opening == loop_cap!)
            min_pos = max(len(opening_targets), 2) if order_num >= 11 else 1
            max_pos = opening_prefix_len if order_num >= 11 else len(non_med)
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
    if order_num >= 11:
        delayed_slots = []  # (emit_pos, orig_idx, entry)
        window_i = max(opening_prefix_len, 2 if (has_boulder and (want_ambulances > 0 or want_frozen > 0)) else 0)
        # Keep any pre-window entries in order
        for pre in range(window_i):
            delayed_slots.append((pre, pre, raw_entries[pre]))

        n_raw = len(raw_entries)
        while window_i < n_raw:
            # Current open bays (boulders clear as departures accumulate)
            eff_bays = open_start_bays if (has_boulder and window_i < 10) else bay_count
            # Hold 1 blocker on 2-open-bay boulder start, 1..2 on 3-bay, 2 on 4-bay, 2..3 on 5-bay!
            if eff_bays <= 2:
                hold_k = 1
            elif eff_bays == 3:
                hold_k = 2 if (order_num >= 14 and window_i >= 4) else 1
            elif eff_bays == 4:
                hold_k = 2
            else:
                hold_k = 3 if window_i >= 8 else 2

            # Each cycle: `hold_k` blockers get pushed behind `flush_k` departing vehicles so the
            # flush vehicles clear ~64-88 pax and pull the held blockers' colors off the feeder!
            flush_k = 5 if eff_bays <= 3 else 6
            cycle_len = hold_k + flush_k
            end_i = min(n_raw, window_i + cycle_len)
            cycle = raw_entries[window_i:end_i]

            if len(cycle) >= hold_k + 3:
                held = []
                flushed = []
                for offset, item in enumerate(cycle):
                    can_delay = (
                        len(held) < hold_k
                        and offset < hold_k + 1
                        and not item["is_amb_path"]
                        and not item["is_frozen"]
                        and item["v_idx"] not in opening_blockers
                        and item["kind"] in ("car", "van")
                    )
                    if can_delay:
                        held.append((window_i + offset, item))
                    else:
                        flushed.append((window_i + offset, item))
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
            # Split 24-seat VIP Limo Suit Guys across 2 waves (12 + 12) so Limos exert real bay pressure!
            d1 = min(n_raw - 1, step_idx + 6)
            staged.append((step_idx, tie, color, 12)); tie += 1
            staged.append((d1, tie, color, 12)); tie += 1
        elif not in_opening_lock and not is_medic and cap == 40 and (can_hold or (order_num >= 11 and not has_boulder)) and step_idx < n_raw - 4:
            d1 = min(n_raw - 2, step_idx + 5)
            d2 = min(n_raw - 1, step_idx + 10)
            staged.append((step_idx, tie, color, 16)); tie += 1
            staged.append((d1, tie, color, 12)); tie += 1
            staged.append((d2, tie, color, 12)); tie += 1
            next_big_hold_allowed = max(next_big_hold_allowed, step_idx + 4)
        elif not in_opening_lock and not is_medic and cap == 24 and can_hold and step_idx < n_raw - 3:
            d1 = min(n_raw - 1, step_idx + 5)
            staged.append((step_idx, tie, color, 12)); tie += 1
            staged.append((d1, tie, color, 12)); tie += 1
            next_big_hold_allowed = step_idx + 3
        else:
            staged.append((step_idx, tie, color, cap)); tie += 1

    staged.sort(key=lambda item: (item[0], item[1]))
    full_stream = [(color, cap) for _, _, color, cap in staged]

    def compress_runs(entries):
        out = []
        for color, cap in entries:
            if out and out[-1]["color"] == color:
                out[-1]["count"] += cap
            else:
                out.append({"color": color, "count": cap})
        return out

    # 7. Trap-Setting Feeder Boom Gate(s) holding back 30-36% of passengers until 74-82% boarded!
    feeder_gates = []
    gated_runs = []
    if want_boom_gates > 0 and len(full_stream) >= 14:
        split_idx = max(10, int(len(full_stream) * 0.68))
        main_entries = full_stream[:split_idx]
        gated_entries = full_stream[split_idx:]
        runs = compress_runs(main_entries)
        gated_runs = compress_runs(gated_entries)
        main_pax = sum(r["count"] for r in runs)
        hi_unlock = max(32, min(main_pax - 24, ((int(main_pax * 0.78)) // 4) * 4))
        if want_boom_gates >= 2:
            lo_unlock = max(24, min(hi_unlock - 24, ((int(main_pax * 0.45)) // 4) * 4))
            feeder_gates.append({"arm": "left", "unlockAfterBoarded": lo_unlock})
            feeder_gates.append({"arm": "right", "unlockAfterBoarded": hi_unlock})
        else:
            arm = "left" if order_num % 2 == 0 else "right"
            feeder_gates.append({"arm": arm, "unlockAfterBoarded": hi_unlock})
    else:
        runs = compress_runs(full_stream)

    # 8. Assign mystery '?' to strictly blocked deeper vehicles (never reveals until 100% unblocked!)
    mystery_count = cfg.get("mysteries", 0)
    if mystery_count > 0 and len(order) > 8:
        deep_candidates = [
            v_idx
            for v_idx in order[len(order) // 4 : -1]
            if vehicles[v_idx]["kind"] in ("car", "bus", "van")
            and len(direct_blockers[v_idx]) >= 1
            and not vehicles[v_idx].get("frozenDepartures")
            and v_idx not in garage_trigger_idx
        ]
        rng.shuffle(deep_candidates)
        for v_idx in deep_candidates[:mystery_count]:
            vehicles[v_idx]["mystery"] = True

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
        out_vehicles.append(entry)

    out_garages = []
    for g in garages:
        out_garages.append({
            "id": g["id"],
            "x": g["x"],
            "y": g["y"],
            "exitDirection": g["exitDirection"],
            "pose": g["pose"],
            "queue": g["queue"],
        })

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
    return level


# Curated dense early-to-mid angled map roster (Lv 3..20, 3 starting bays)
# Format: (title, lot_style, shape, diff, w, h, colors, buses, coaches, vans, garages, mysteries, boulders, loop_cap, min_veh)
EARLY_SHAPED_3_20 = {
    3:  ("Diagonal Weave",      "mixed_diagonal",    "capsule", "easy",   9,  9,  5, 3, 1, 4, 0, 0, [],        128, 24),
    4:  ("Parquet Crossing",    "tilted_parquet_30", "heart",   "easy",   9,  9,  6, 4, 1, 4, 0, 0, [],        128, 26),
    5:  ("Heartbeat Slant",     "true_heart",        "arch",    "easy",  10, 10,  6, 4, 1, 4, 0, 3, [],        128, 28),
    7:  ("Windmill Junction",   "windmill_pinwheel", "kidney",  "easy",  10, 10,  6, 5, 1, 4, 0, 3, [],        128, 30),
    8:  ("Criss-Cross Plaza",   "diamond_45",        "capsule", "easy",  10, 10,  6, 5, 1, 4, 0, 3, [],        128, 30),
    10: ("Starlight Express",   "star_pinwheel",     "arch",    "easy",  11, 11,  7, 5, 2, 5, 0, 4, [],        132, 32),
    11: ("Shuttle Columns",     "twin_columns_cap",  "oval",    "easy",  11, 11,  7, 9, 2, 10, 1, 5, [],       104, 34),
    12: ("Hourglass Bypass",    "hourglass_bowtie",  "kidney",  "easy",  11, 11,  7, 9, 2, 10, 0, 5, [],       132, 32),
    13: ("Hexagon Boulevard",   "hex_chevron",       "capsule", "easy",  11, 11,  7, 9, 2, 10, 1, 5, [],       132, 34),
    14: ("Tilted Valentine",    "tilted_parquet_30", "heart",   "easy",  11, 11,  7, 10, 2, 12, 0, 6, [],      132, 34),
    16: ("Metro Skew",          "mixed_diagonal",    "oval",    "easy",  11, 11,  7, 10, 2, 12, 1, 6, [],      104, 34),
    17: ("Crimson Heart",       "true_heart",        "kidney",  "easy",  12, 12,  8, 12, 3, 12, 0, 6, [],      132, 36),
    18: ("Quarry Windmill",     "windmill_pinwheel", "capsule", "easy",  12, 12,  8, 11, 3, 12, 0, 6, [(2, 6)], 132, 34),
    19: ("City Starburst",      "star_pinwheel",     "heart",   "easy",  12, 12,  8, 11, 3, 12, 0, 7, [],      132, 34),
    20: ("Hourglass Master",    "hourglass_bowtie",  "arch",    "easy",  12, 12,  8, 12, 3, 12, 0, 7, [(2, 6)], 132, 36),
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
    ("Parquet Interchange", "tilted_parquet_30"),
    ("Prism Diamond", "diamond_45"),
    ("Sweetheart Gridlock", "true_heart"),
    ("Crossing Gate Bypass", "twin_columns_cap"),
    ("Pentagram Rush", "star_pinwheel"),
    ("Windmill Express", "windmill_pinwheel"),
    # 41..50 (4-Bay Golden Sunset — expert)
    ("Sapphire Cut", "diamond_45"),
    ("Golden Heart", "true_heart"),
    ("Downtown Skew", "tilted_parquet_30"),
    ("Galaxy Hub", "star_pinwheel"),
    ("Hexa-Terminal", "hex_chevron"),
    ("Crown Hourglass", "hourglass_bowtie"),
    ("Pulse Center", "true_heart"),
    ("Apex Columns", "twin_columns_cap"),
    ("Starburst Windmill", "windmill_pinwheel"),
    ("Four-Bay Finale", "mixed_diagonal"),
    # 51..55 (5-Bay Master Cap Tier!)
    ("Grand Diamond", "diamond_45"),
    ("Royal Heart", "true_heart"),
    ("Supernova Star", "star_pinwheel"),
    ("Crossroads Citadel", "hourglass_bowtie"),
    ("Bus Fever Grandmaster", "star_pinwheel"),
]

# Curated stage-by-stage obstacle schedule (every obstacle genuinely constrains choices!)
LIMO_LEVELS = {23, 25, 29, 32, 36, 40, 43, 47, 50, 51, 53, 55}
AMBULANCE_LEVELS = {26, 28, 31, 35, 39, 42, 46, 49, 52, 54, 55}
GARAGE_LEVELS = {30, 34, 37, 41, 44, 48, 53, 55}
FROZEN_LEVELS = {33, 36, 39, 40, 43, 45, 47, 49, 51, 54, 55}
BOOM_GATE_LEVELS = {38, 41, 45, 48, 50, 52, 54, 55}
BOULDER_LEVELS = {24, 32, 36, 42, 47, 50, 51, 53, 55}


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
            w, h = 12, 12
            colors = 7
            buses = 13
            mysteries = 6 if order >= 23 else 5
            loop_cap = dense_loop_cap
            min_veh = 36
        elif order <= 40:
            diff = "hard"
            w, h = (13, 13) if order >= 34 else (12, 12)
            colors = 8
            buses = 15
            mysteries = 7
            loop_cap = dense_loop_cap
            min_veh = 38 if w == 12 else 42
        elif order <= 50:
            diff = "expert"
            w, h = (14, 14) if order >= 45 else (13, 13)
            colors = 8
            buses = 17
            mysteries = 8
            loop_cap = dense_loop_cap
            min_veh = 42 if w == 13 else 46
        else:
            diff = "expert"
            w, h = 14, 14
            colors = 9
            buses = 18
            mysteries = 9
            loop_cap = dense_loop_cap
            min_veh = 48

        limos = 2 if order in (50, 51, 53, 55) else (1 if order in LIMO_LEVELS else 0)
        coaches = (
            0
            if (lot_style == "hex_chevron" and (limos > 0 or order == 30) and order < 50)
            else (3 if limos > 0 else (4 if order >= 36 else 3))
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
            frozen = 5 if order >= 49 else (4 if order >= 40 else 3)
        boom_gates = 0
        if order in BOOM_GATE_LEVELS:
            boom_gates = 2 if order in (45, 48, 52, 54, 55) else 1

        # MULTI-BOULDER BAYS with meaningful shatter thresholds so boulders constrain 12-16 turns!
        boulders = []
        if order in BOULDER_LEVELS:
            if bays == 4:
                # 2 boulders on a 4-bay apron -> starts with ONLY 2 open bays, unlocking at 6 & 12 departures!
                boulders = [(2, 6), (3, 12)]
            elif bays == 5:
                if order == 51:
                    boulders = [(3, 6), (4, 12)]
                else:
                    # 3 boulders on a 5-bay apron -> starts with ONLY 2 open bays, unlocking at 5, 10 & 15!
                    boulders = [(2, 5), (3, 10), (4, 15)]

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

        cfg = {
            "order": order,
            "id": level_id,
            "title": title,
            "difficulty": diff,
            "biome": biome,
            "lot": lot_style,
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
