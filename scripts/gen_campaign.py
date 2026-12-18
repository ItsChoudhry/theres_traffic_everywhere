import json
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LEVELS_DIR = ROOT / "levels"

SPECS = {
    "car": (2, 8),
    "van": (3, 16),
    "bus": (3, 24),
    "coach": (4, 40),
}

ALL_COLORS = ["red", "blue", "cyan", "yellow", "green", "purple", "orange", "pink"]

LEVEL_CONFIGS = [
    dict(order=1, id="level-01", title="Morning Commute", difficulty="easy", shape="oval", lot="compact", w=8, h=7, loop_cap=104, colors=7, coaches=0, buses=4, vans=5, garages=0, g_depth=2, mysteries=4, chains=0, seed=111),
    dict(order=2, id="level-02", title="Jumbo Commute", difficulty="easy", shape="oval", lot="compact", w=9, h=8, loop_cap=104, colors=7, coaches=1, buses=5, vans=6, garages=0, g_depth=2, mysteries=5, chains=0, seed=212),
    dict(order=3, id="level-03", title="Stadium Express", difficulty="easy", shape="capsule", lot="courtyard", w=9, h=8, loop_cap=132, colors=6, coaches=1, buses=4, vans=4, garages=0, g_depth=2, mysteries=3, chains=0, seed=303),
    dict(order=4, id="level-04", title="Heartbeat Terminal", difficulty="easy", shape="heart", lot="cross_wings", w=9, h=8, loop_cap=132, colors=7, coaches=1, buses=4, vans=5, garages=0, g_depth=2, mysteries=4, chains=0, seed=404),
    dict(order=5, id="level-05", title="Cathedral Arch", difficulty="easy", shape="arch", lot="split_avenue", w=9, h=9, loop_cap=132, colors=7, coaches=1, buses=4, vans=5, garages=0, g_depth=2, mysteries=4, chains=0, seed=505),
    dict(order=6, id="level-06", title="Underground Depot", difficulty="easy", shape="bowtie", lot="compact", w=11, h=9, loop_cap=132, colors=8, coaches=3, buses=7, vans=8, garages=2, g_depth=3, mysteries=8, chains=0, boulder=(2, 6), seed=616),
    dict(order=7, id="level-07", title="Wave Bypass", difficulty="easy", shape="kidney", lot="courtyard", w=10, h=9, loop_cap=132, colors=8, coaches=2, buses=6, vans=6, garages=0, g_depth=3, mysteries=6, chains=0, seed=707),
    dict(order=8, id="level-08", title="Convoy Chains", difficulty="easy", shape="capsule", lot="cross_wings", w=10, h=9, loop_cap=132, colors=8, coaches=2, buses=6, vans=6, garages=0, g_depth=3, mysteries=6, chains=2, seed=808),
    dict(order=9, id="level-09", title="Twin Depots", difficulty="easy", shape="oval", lot="compact", w=11, h=10, loop_cap=104, colors=8, coaches=4, buses=8, vans=9, garages=2, g_depth=3, mysteries=10, chains=0, boulder=(2, 7), seed=929),
    dict(order=10, id="level-10", title="Peak Traffic Fever", difficulty="easy", shape="arch", lot="cross_wings", w=11, h=10, loop_cap=132, colors=8, coaches=3, buses=8, vans=8, garages=1, g_depth=3, mysteries=8, chains=1, seed=1010),
    dict(order=11, id="level-11", title="Shuttle Express", difficulty="easy", shape="oval", lot="courtyard", w=11, h=10, loop_cap=104, colors=8, coaches=3, buses=9, vans=9, garages=1, g_depth=3, mysteries=8, chains=0, seed=1111),
    dict(order=12, id="level-12", title="Harbor Loop", difficulty="easy", shape="kidney", lot="diamond_heart", w=11, h=10, loop_cap=132, colors=8, coaches=3, buses=9, vans=9, garages=2, g_depth=3, mysteries=8, chains=0, seed=1212),
    dict(order=13, id="level-13", title="Grand Boulevard", difficulty="easy", shape="capsule", lot="split_avenue", w=11, h=10, loop_cap=132, colors=8, coaches=3, buses=9, vans=9, garages=1, g_depth=3, mysteries=8, chains=1, seed=1313),
    dict(order=14, id="level-14", title="Valentine Rush", difficulty="easy", shape="heart", lot="diamond_heart", w=11, h=10, loop_cap=132, colors=8, coaches=3, buses=9, vans=9, garages=1, g_depth=3, mysteries=8, chains=0, seed=1414),
    dict(order=15, id="level-15", title="Boulder Plaza", difficulty="easy", shape="diamond", lot="compact", w=12, h=10, loop_cap=132, colors=8, coaches=5, buses=10, vans=10, garages=2, g_depth=3, mysteries=11, chains=0, boulder=(2, 7), seed=1525),
    dict(order=16, id="level-16", title="Metro Hub", difficulty="easy", shape="oval", lot="cross_wings", w=11, h=10, loop_cap=104, colors=8, coaches=4, buses=10, vans=10, garages=2, g_depth=3, mysteries=9, chains=1, seed=1616),
    dict(order=17, id="level-17", title="S-Curve Rush", difficulty="easy", shape="kidney", lot="split_avenue", w=11, h=10, loop_cap=132, colors=8, coaches=4, buses=10, vans=10, garages=2, g_depth=3, mysteries=9, chains=1, seed=1717),
    dict(order=18, id="level-18", title="Quarry Bypass", difficulty="easy", shape="capsule", lot="courtyard", w=11, h=10, loop_cap=132, colors=8, coaches=4, buses=10, vans=10, garages=2, g_depth=3, mysteries=9, chains=1, boulder=(2, 6), seed=1818),
    dict(order=19, id="level-19", title="Heart of the City", difficulty="easy", shape="heart", lot="diamond_heart", w=11, h=10, loop_cap=132, colors=8, coaches=4, buses=10, vans=10, garages=2, g_depth=3, mysteries=9, chains=1, seed=1919),
    dict(order=20, id="level-20", title="City Traffic Master", difficulty="easy", shape="arch", lot="cross_wings", w=11, h=10, loop_cap=132, colors=8, coaches=4, buses=10, vans=10, garages=2, g_depth=3, mysteries=9, chains=1, boulder=(2, 6), seed=2020),
]


def cells_of(x, y, length, direction):
    if direction in ("N", "S"):
        return [(x, y + i) for i in range(length)]
    return [(x + i, y) for i in range(length)]


def ray_cells(x, y, length, direction, w, h):
    if direction == "N":
        return [(x, yy) for yy in range(y - 1, -1, -1)]
    if direction == "S":
        return [(x, yy) for yy in range(y + length, h)]
    if direction == "W":
        return [(xx, y) for xx in range(x - 1, -1, -1)]
    return [(xx, y) for xx in range(x + length, w)]


def build_lot_void_cells(lot_style, w, h):
    """
    Returns intentionally open negative-space cells that sculpt each level's parking lot into
    unique, airy silhouettes (crosses, courtyards, boulevards, stepped diamonds) instead of
    blankly piled-up rectangles!
    """
    voids = set()
    cx, cy = w // 2, h // 2
    if lot_style == "cross_wings":
        # Carve out 4 corners to create a crisp architectural cross / plus plaza
        c_size = 2 if w >= 8 and h >= 8 else 1
        for dx in range(c_size):
            for dy in range(c_size):
                voids.add((dx, dy))
                voids.add((w - 1 - dx, dy))
                voids.add((dx, h - 1 - dy))
                voids.add((w - 1 - dx, h - 1 - dy))
    elif lot_style == "courtyard":
        # Open central courtyard square giving airy breathing room in the middle
        voids.add((cx, cy))
        if w >= 7:
            voids.add((cx - 1, cy))
        if h >= 7:
            voids.add((cx, cy - 1))
        if w >= 8 and h >= 8:
            voids.add((cx - 1, cy - 1))
    elif lot_style == "split_avenue":
        # Crisp open central avenue separating left & right parking wings
        for y in range(h):
            if y not in (1, h - 2):
                voids.add((cx, y))
    elif lot_style == "diamond_heart":
        # Stepped diamond / rounded heart perimeter cutouts
        for corner in ((0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)):
            voids.add(corner)
        if w >= 8 and h >= 7:
            for extra in ((1, 0), (w - 2, 0), (0, 1), (w - 1, 1), (0, h - 2), (w - 1, h - 2)):
                voids.add(extra)
    return voids


def garage_spawn_anchor(g, ln):
    d = g["exitDirection"]
    if d == "E":
        return g["x"] + 1, g["y"]
    if d == "W":
        return g["x"] - ln, g["y"]
    if d == "S":
        return g["x"], g["y"] + 1
    return g["x"], g["y"] - ln


def can_peel_all(vehicles, garages, w, h):
    """
    Verify 100% geometric exitability including chain groups AND disappearing interior garages!
    Once a garage spawns its last queued vehicle, its cell vacates and unblocks trapped vehicles.
    """
    rem = [dict(v) for v in vehicles]
    sim_garages = [dict(g, queue=list(g["queue"])) for g in garages]
    while rem:
        occ = dict()
        for g in sim_garages:
            if g["queue"]:
                occ[(g["x"], g["y"])] = "__garage__"
        for v in rem:
            for c in cells_of(v["x"], v["y"], SPECS[v["kind"]][0], v["direction"]):
                occ[c] = v["id"]

        groups = {}
        for v in rem:
            key = v.get("chainGroup") or f"__s:{v['id']}"
            groups.setdefault(key, []).append(v)

        peeled = False
        for members in groups.values():
            g_rem = list(members)
            ignored = set()
            ok = True
            while g_rem:
                step = None
                for idx, v in enumerate(g_rem):
                    ray = ray_cells(v["x"], v["y"], SPECS[v["kind"]][0], v["direction"], w, h)
                    if all(pt not in occ or occ[pt] == v["id"] or occ[pt] in ignored for pt in ray):
                        step = idx
                        break
                if step is None:
                    ok = False
                    break
                popped = g_rem.pop(step)
                ignored.add(popped["id"])
            if ok:
                ids = {m["id"] for m in members}
                rem = [v for v in rem if v["id"] not in ids]
                peeled = True
                break
        if not peeled:
            return False

        # Trigger any ready garage spawns; emptied garages immediately disappear and vacate their cell!
        while True:
            spawned_any = False
            occ2 = {(g["x"], g["y"]): "__garage__" for g in sim_garages if g["queue"]}
            for v in rem:
                for c in cells_of(v["x"], v["y"], SPECS[v["kind"]][0], v["direction"]):
                    occ2[c] = v["id"]
            for g in sim_garages:
                if g["queue"]:
                    nxt = g["queue"][0]
                    ln = SPECS[nxt["kind"]][0]
                    ax, ay = garage_spawn_anchor(g, ln)
                    cs = cells_of(ax, ay, ln, g["exitDirection"])
                    if all(0 <= cx < w and 0 <= cy < h and (cx, cy) not in occ2 for cx, cy in cs):
                        g["queue"].pop(0)
                        new_v = {
                            "id": nxt["id"],
                            "kind": nxt["kind"],
                            "color": nxt["color"],
                            "x": ax,
                            "y": ay,
                            "direction": g["exitDirection"],
                        }
                        rem.append(new_v)
                        spawned_any = True
                        break
            if not spawned_any:
                break

    return all(len(g["queue"]) == 0 for g in sim_garages)


def build_level(cfg):
    rng = random.Random(cfg["seed"])
    w, h = cfg["w"], cfg["h"]
    palette = ALL_COLORS[: cfg["colors"]]

    void_cells = build_lot_void_cells(cfg["lot"], w, h)
    garages = []
    occupied = set(void_cells)

    # Place garages ("lifts") INSIDE the parking lot as active puzzle obstacles that block other cars
    # until all queued cars emerge and the empty garage disappears!
    g_depth = cfg.get("g_depth", 3)
    if cfg["garages"] >= 1:
        gx1 = 2 if w >= 7 else 1
        gy1 = h // 2
        for cx in range(gx1, min(w, gx1 + 4)):
            void_cells.discard((cx, gy1))
        occupied = set(void_cells)
        q1 = [
            {"id": f"g1_{chr(97 + k)}", "kind": "car", "color": palette[k % len(palette)]}
            for k in range(g_depth)
        ]
        garages.append({
            "id": "g1",
            "x": gx1,
            "y": gy1,
            "exitDirection": "E",
            "queue": q1,
        })
        occupied.add((gx1, gy1))

    if cfg["garages"] >= 2:
        gx2 = w - 3 if w >= 7 else w - 2
        gy2 = max(1, (h // 2) - 2)
        for cx in range(max(0, gx2 - 3), gx2 + 1):
            void_cells.discard((cx, gy2))
            occupied.discard((cx, gy2))
        q2 = [
            {"id": f"g2_{chr(97 + k)}", "kind": "car", "color": palette[(k + 2) % len(palette)]}
            for k in range(g_depth)
        ]
        garages.append({
            "id": "g2",
            "x": gx2,
            "y": gy2,
            "exitDirection": "W",
            "queue": q2,
        })
        occupied.add((gx2, gy2))

    vehicles = []
    vid = 1

    def try_place(kind, forced_cells=None, avoid_garage_lanes=False, must_point_through=None, forced_dir=None):
        nonlocal vid
        length = SPECS[kind][0]
        dirs = (forced_dir,) if forced_dir is not None else ("N", "S", "E", "W")
        candidates = []
        for y in range(h):
            for x in range(w):
                for d in dirs:
                    cs = cells_of(x, y, length, d)
                    if any(cx < 0 or cy < 0 or cx >= w or cy >= h or (cx, cy) in occupied for cx, cy in cs):
                        continue
                    ray = ray_cells(x, y, length, d, w, h)
                    if must_point_through is not None and must_point_through not in ray:
                        continue
                    # Avoid placing cars head-on against a garage's immediate spawn cells
                    head_on_garage = any(
                        (g["exitDirection"] == "E" and d == "W" and y == g["y"] and x > g["x"])
                        or (g["exitDirection"] == "W" and d == "E" and y == g["y"] and x < g["x"])
                        for g in garages
                    )
                    if head_on_garage:
                        continue
                    if avoid_garage_lanes:
                        # Keep the 2-cell spawn slot directly in front of each garage clean
                        in_lane = any(
                            cy == g["y"] and (
                                (g["exitDirection"] == "E" and g["x"] + 1 <= cx <= g["x"] + 2) or
                                (g["exitDirection"] == "W" and g["x"] - 2 <= cx <= g["x"] - 1)
                            )
                            for cx, cy in cs for g in garages
                        )
                        if in_lane:
                            continue
                    if forced_cells and not any(c in forced_cells for c in cs):
                        continue
                    candidates.append((x, y, d, cs))
        rng.shuffle(candidates)
        for x, y, d, cs in candidates:
            cand = {
                "id": f"v{vid}",
                "kind": kind,
                "color": palette[(vid - 1) % len(palette)],
                "x": x,
                "y": y,
                "direction": d,
            }
            if can_peel_all(vehicles + [cand], garages, w, h):
                vehicles.append(cand)
                for c in cs:
                    occupied.add(c)
                vid += 1
                return True
        return False

    # 1. Place one cleanly-exiting, nose-out car directly in front of each interior garage
    #    (strictly aligned with exitDirection so no car ever sits sideways across a garage door!).
    for g in garages:
        dx = 1 if g["exitDirection"] == "E" else -1
        spawn_cell = (g["x"] + dx, g["y"])
        placed = try_place("car", forced_cells={spawn_cell}, forced_dir=g["exitDirection"])
        assert placed, f"{cfg['id']} failed to place aligned front car for garage {g['id']}"

    # 2. Deliberately place 1-2 vehicles blocked BY each interior garage (pointing straight through its cell!),
    # so emptying & disappearing the garage actively unlocks trapped puzzle vehicles!
    for g in garages:
        try_place("car", avoid_garage_lanes=True, must_point_through=(g["x"], g["y"]))
        try_place("van", avoid_garage_lanes=True, must_point_through=(g["x"], g["y"]))

    # Place giant 40-seat Jumbo Coaches first (length 4, capacity 40 = 10 squads!)
    for _ in range(cfg.get("coaches", 0)):
        try_place("coach", avoid_garage_lanes=True)

    # Place requested 24-seat City Buses (length 3, capacity 24 = 6 squads)
    for _ in range(cfg["buses"]):
        try_place("bus", avoid_garage_lanes=True)

    # Place requested 16-seat Shuttle Vans (length 3, capacity 16 = 4 squads)
    for _ in range(cfg.get("vans", 0)):
        try_place("van", avoid_garage_lanes=True)

    # Fill remaining lot spaces densely with compact cars (length 2, capacity 8)
    max_cars = 70 if cfg["lot"] == "compact" else 56
    for _ in range(max_cars):
        if not try_place("car", avoid_garage_lanes=True):
            break

    # Assign balanced colors (every vehicle is strictly multiple of 4 seats)
    all_veh_refs = list(vehicles) + [spec for g in garages for spec in g["queue"]]
    for idx, v in enumerate(all_veh_refs):
        v["color"] = palette[idx % len(palette)]

    # Keep exact placement order for guaranteed garage-safe peeling; only assign clean sequential IDs
    for idx, v in enumerate(vehicles):
        v["id"] = f"v{idx + 1}"

    # Assign mystery flag ONLY to vehicles that start blocked
    occ_map = {(g["x"], g["y"]): "__g__" for g in garages}
    for v in vehicles:
        for c in cells_of(v["x"], v["y"], SPECS[v["kind"]][0], v["direction"]):
            occ_map[c] = v["id"]

    blocked_vehicles = []
    for v in vehicles:
        ray = ray_cells(v["x"], v["y"], SPECS[v["kind"]][0], v["direction"], w, h)
        if any(pt in occ_map for pt in ray):
            blocked_vehicles.append(v)

    blocked_vehicles.sort(key=lambda v: -SPECS[v["kind"]][0])
    for v in blocked_vehicles[: cfg["mysteries"]]:
        v["mystery"] = True

    # Assign clean adjacent chain pairs
    if cfg["chains"] > 0:
        chained_ids = set()
        chain_num = 1
        for i in range(len(vehicles)):
            if chain_num > cfg["chains"]:
                break
            a = vehicles[i]
            if a["id"] in chained_ids or a.get("mystery"):
                continue
            a_cells = set(cells_of(a["x"], a["y"], SPECS[a["kind"]][0], a["direction"]))
            for j in range(i + 1, len(vehicles)):
                b = vehicles[j]
                if b["id"] in chained_ids or b.get("mystery"):
                    continue
                if a["direction"] != b["direction"]:
                    continue
                b_cells = set(cells_of(b["x"], b["y"], SPECS[b["kind"]][0], b["direction"]))
                adj = any(abs(ax - bx) + abs(ay - by) == 1 for ax, ay in a_cells for bx, by in b_cells)
                if adj:
                    a["chainGroup"] = f"c{chain_num}"
                    b["chainGroup"] = f"c{chain_num}"
                    if can_peel_all(vehicles, garages, w, h):
                        chained_ids.add(a["id"])
                        chained_ids.add(b["id"])
                        chain_num += 1
                        break
                    else:
                        a.pop("chainGroup", None)
                        b.pop("chainGroup", None)

    # Simulate exact peel order (including disappearing interior garages!)
    peel_order = []
    sim_rem = [dict(v) for v in vehicles]
    sim_garages = [dict(g, queue=list(g["queue"])) for g in garages]
    guard = 0
    while sim_rem and guard < 200:
        guard += 1
        occ = {(g["x"], g["y"]): "__g__" for g in sim_garages if g["queue"]}
        for v in sim_rem:
            for c in cells_of(v["x"], v["y"], SPECS[v["kind"]][0], v["direction"]):
                occ[c] = v["id"]

        chosen_group = None
        groups = {}
        for v in sim_rem:
            key = v.get("chainGroup") or f"__s:{v['id']}"
            groups.setdefault(key, []).append(v)

        for members in groups.values():
            g_rem = list(members)
            ignored = set()
            ok = True
            order_out = []
            while g_rem:
                step = None
                for idx, v in enumerate(g_rem):
                    ray = ray_cells(v["x"], v["y"], SPECS[v["kind"]][0], v["direction"], w, h)
                    if all(pt not in occ or occ[pt] == v["id"] or occ[pt] in ignored for pt in ray):
                        step = idx
                        break
                if step is None:
                    ok = False
                    break
                popped = g_rem.pop(step)
                ignored.add(popped["id"])
                order_out.append(popped)
            if ok:
                chosen_group = order_out
                break

        if chosen_group is None:
            break

        for chosen in chosen_group:
            peel_order.append((chosen["color"], SPECS[chosen["kind"]][1]))
            sim_rem = [v for v in sim_rem if v["id"] != chosen["id"]]

        # Trigger garage spawns into cleared exit lanes; emptied garages vanish & unblock trapped cars!
        while True:
            spawned_any = False
            occ2 = {(g["x"], g["y"]): "__g__" for g in sim_garages if g["queue"]}
            for v in sim_rem:
                for c in cells_of(v["x"], v["y"], SPECS[v["kind"]][0], v["direction"]):
                    occ2[c] = v["id"]
            for g in sim_garages:
                if g["queue"]:
                    nxt = g["queue"][0]
                    ln = SPECS[nxt["kind"]][0]
                    ax, ay = garage_spawn_anchor(g, ln)
                    cs = cells_of(ax, ay, ln, g["exitDirection"])
                    if all(0 <= cx < w and 0 <= cy < h and (cx, cy) not in occ2 for cx, cy in cs):
                        g["queue"].pop(0)
                        new_v = {
                            "id": nxt["id"],
                            "kind": nxt["kind"],
                            "color": nxt["color"],
                            "x": ax,
                            "y": ay,
                            "direction": g["exitDirection"],
                        }
                        sim_rem.append(new_v)
                        spawned_any = True
                        break
            if not spawned_any:
                break

    # Build strategic feeder-depth blocker-delayed & wave-interleaved passenger runs!
    # On Lv 11+, delay 1 blocker per 6-vehicle cycle behind 5 flush vehicles so its color sits
    # past `loopCapacity` in the feeder queue, forcing genuine bay-parking decisions!
    has_boulder = bool(cfg.get("boulder"))
    ordered_stream = list(peel_order)
    if cfg["order"] >= 1:
        reordered = []
        wi = 0
        n_ord = len(ordered_stream)
        while wi < n_ord:
            if cfg["order"] <= 2:
                hold_k = 2 if wi >= 6 else 1
                flush_k = 8
            elif cfg["order"] <= 10:
                hold_k = 1 if (has_boulder and wi < 10) else 2
                flush_k = 9
            else:
                hold_k = 1 if (has_boulder and wi < 12) else 2
                flush_k = 10
            end_i = min(n_ord, wi + hold_k + flush_k)
            cyc = ordered_stream[wi:end_i]
            if len(cyc) >= hold_k + 3:
                reordered.extend(cyc[hold_k:])
                reordered.extend(cyc[:hold_k])
            else:
                reordered.extend(cyc)
            wi = end_i
        ordered_stream = reordered

    staged = []  # (emit_step, tie_order, color, count)
    tie = 0
    next_big_hold_allowed = 3 if has_boulder else 0
    n_peel = len(ordered_stream)
    for step_idx, (color, cap) in enumerate(ordered_stream):
        can_hold = step_idx >= next_big_hold_allowed
        if cap == 40 and can_hold and step_idx < n_peel - 3:
            d1 = min(n_peel - 2, step_idx + 8)
            d2 = min(n_peel - 1, step_idx + 14)
            staged.append((step_idx, tie, color, 16)); tie += 1
            staged.append((d1, tie, color, 12)); tie += 1
            staged.append((d2, tie, color, 12)); tie += 1
            next_big_hold_allowed = step_idx + 2
        elif cap == 24 and can_hold and step_idx < n_peel - 2:
            d1 = min(n_peel - 1, step_idx + 8)
            staged.append((step_idx, tie, color, 12)); tie += 1
            staged.append((d1, tie, color, 12)); tie += 1
            next_big_hold_allowed = step_idx + 1
        elif cap == 16 and can_hold and cfg["order"] >= 2 and step_idx % 2 == 1 and step_idx < n_peel - 2:
            d1 = min(n_peel - 1, step_idx + 6)
            staged.append((step_idx, tie, color, 8)); tie += 1
            staged.append((d1, tie, color, 8)); tie += 1
        else:
            staged.append((step_idx, tie, color, cap)); tie += 1

    staged.sort(key=lambda item: (item[0], item[1]))
    passenger_runs = []
    for _, _, color, cap in staged:
        if passenger_runs and passenger_runs[-1]["color"] == color:
            passenger_runs[-1]["count"] += cap
        else:
            passenger_runs.append({"color": color, "count": cap})

    # Verify any unpeeled garage queue items didn't happen
    total_pax = sum(r["count"] for r in passenger_runs)
    expected_pax = sum(SPECS[v["kind"]][1] for v in vehicles) + sum(
        SPECS[spec["kind"]][1] for g in garages for spec in g["queue"]
    )
    assert total_pax == expected_pax, f"{cfg['id']} garage/peel mismatch: {total_pax} != {expected_pax}"

    # Cap loopCapacity cleanly to a multiple of 4 <= total_pax
    loop_cap = min(cfg["loop_cap"], total_pax)
    loop_cap = max(16, (loop_cap // 4) * 4)

    blocked_bays = []
    if cfg.get("boulder"):
        b_idx, b_deps = cfg["boulder"]
        blocked_bays.append({"bayIndex": b_idx, "clearsAfterDepartures": b_deps})

    level = {
        "schemaVersion": 1,
        "id": cfg["id"],
        "order": cfg["order"],
        "title": cfg["title"],
        "difficulty": cfg["difficulty"],
        "biomeTheme": "city",
        "trackShape": cfg["shape"],
        "grid": {"width": w, "height": h},
        "bayCount": 3,
        "maxExtraBays": 4,
        "loopCapacity": loop_cap,
        "blockedBays": blocked_bays,
        "walls": [],
        "garages": garages,
        "vehicles": vehicles,
        "passengerRuns": passenger_runs,
        "boosters": {"extraBay": 4, "sortQueue": 99, "airLift": 99, "shuffle": 99},
    }
    print(f"{cfg['id']} [{cfg['shape']:<7} | {cfg['lot']:<13}] ({w}x{h}): {len(vehicles)} lot + {sum(len(g['queue']) for g in garages)} lift | {total_pax} pax (loop {loop_cap}) 40s={sum(1 for v in vehicles if v['kind']=='coach')} 24s={sum(1 for v in vehicles if v['kind']=='bus')} 16s={sum(1 for v in vehicles if v['kind']=='van')} boulder={bool(blocked_bays)}")
    return level


only_orders = None
if "--only" in sys.argv:
    idx_arg = sys.argv.index("--only")
    if idx_arg + 1 < len(sys.argv):
        only_orders = {int(x.strip()) for x in sys.argv[idx_arg + 1].split(",") if x.strip()}

for cfg in LEVEL_CONFIGS:
    if only_orders is not None and cfg["order"] not in only_orders:
        continue
    fname = f"{cfg['id']}.json"
    out_path = LEVELS_DIR / fname
    prev = json.loads(out_path.read_text()) if out_path.exists() else {}
    lvl = build_level(cfg)
    if "regionTheme" in prev:
        lvl["regionTheme"] = prev["regionTheme"]
    if "trackShape" in prev:
        lvl["trackShape"] = prev["trackShape"]
    out_path.write_text(json.dumps(lvl, indent=2) + "\n")
