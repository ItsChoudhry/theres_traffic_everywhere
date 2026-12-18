#!/usr/bin/env python3
"""
300-Level Solver-Verified Around-the-World Campaign Generator.
- Preserves Levels 1-55 proven backbone while assigning `regionTheme` and rotating all 10 `trackShape`s (Lv 4-55).
- Generates Levels 56-300 with a 4-level difficulty rhythm (4, 4, 4, 5 bays; Lv 100 & Lv 300 are 5-bay finales),
  20 reusable silhouettes, 12 colors, and all 9 endgame mechanics.
- Updates `levels/index.json` with all 300 levels (`level-01.json`..`level-300.json`).
"""

import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LEVELS_DIR = ROOT / "levels"

sys.path.insert(0, str(ROOT / "scripts"))
import gen_shaped_levels as gsl  # noqa: E402

gsl.ROOT = ROOT
gsl.LEVELS_DIR = LEVELS_DIR

ALL_TRACK_SHAPES = [
    "oval",
    "capsule",
    "heart",
    "arch",
    "kidney",
    "clover",
    "diamond",
    "bowtie",
    "crown",
    "wave",
]

ALL_REGIONS = [
    "east_asia",
    "south_asia",
    "middle_east",
    "africa",
    "latin_america",
    "america",
]

ALL_LOT_STYLES = [
    # 9 original silhouettes
    "diamond_45",
    "true_heart",
    "mixed_diagonal",
    "star_pinwheel",
    "hex_chevron",
    "tilted_parquet_30",
    "windmill_pinwheel",
    "twin_columns_cap",
    "hourglass_bowtie",
    # 3 previous multi-zone silhouettes
    "mystery_vault",
    "pillar_fortress",
    "quilt_bastion",
    # 8 new Bus Traffic Fever-inspired silhouettes
    "x_cross",
    "butterfly_spine",
    "chevron_crown",
    "same_color_core",
    "twin_garage_wall",
    "staggered_weave",
    "diag_ortho_split",
    "radial_swirl",
    # 8 parametric procedural outer-contour silhouettes (28 base total)
    "proc_octagon",
    "proc_superellipse",
    "proc_plus_cross",
    "proc_shield",
    "proc_arch_dome",
    "proc_hex_plate",
    "proc_ring_donut",
    "proc_h_frame",
]

SHOWCASE_LOT_STYLES = {
    60: "mystery_vault",
    65: "proc_hex_plate",
    70: "x_cross",
    76: "pillar_fortress",
    80: "butterfly_spine",
    84: "mystery_vault",
    90: "chevron_crown",
    96: "quilt_bastion",
    100: "twin_garage_wall",
    110: "diag_ortho_split",
    115: "same_color_core",
    120: "same_color_core",
    130: "twin_garage_wall",
    145: "staggered_weave",
    160: "twin_garage_wall",
    175: "radial_swirl",
    190: "twin_garage_wall",
    200: "x_cross",
    220: "twin_garage_wall",
    250: "twin_garage_wall",
    275: "butterfly_spine",
    280: "twin_garage_wall",
    300: "quilt_bastion",
}


def region_for_order(order: int) -> str:
    # Round 1 (1-33)
    if 1 <= order <= 5:
        return "east_asia"
    if 6 <= order <= 11:
        return "south_asia"
    if 12 <= order <= 17:
        return "middle_east"
    if 18 <= order <= 22:
        return "africa"
    if 23 <= order <= 28:
        return "latin_america"
    if 29 <= order <= 33:
        return "america"
    # Round 2 (34-66)
    if 34 <= order <= 39:
        return "east_asia"
    if 40 <= order <= 45:
        return "south_asia"
    if 46 <= order <= 50:
        return "middle_east"
    if 51 <= order <= 55:
        return "africa"
    if 56 <= order <= 61:
        return "latin_america"
    if 62 <= order <= 66:
        return "america"
    # Round 3 (67-100)
    if 67 <= order <= 72:
        return "east_asia"
    if 73 <= order <= 78:
        return "south_asia"
    if 79 <= order <= 84:
        return "middle_east"
    if 85 <= order <= 90:
        return "africa"
    if 91 <= order <= 95:
        return "latin_america"
    if 96 <= order <= 100:
        return "america"
    if 101 <= order <= 300:
        return ALL_REGIONS[((order - 1) // 10) % 6]
    raise ValueError(f"Order {order} out of 1..300 range")


def shape_for_order(order: int, existing_shape: str | None = None) -> str:
    if order <= 3 and existing_shape:
        return existing_shape
    return ALL_TRACK_SHAPES[(order + 1) % len(ALL_TRACK_SHAPES)]


TITLES_56_100 = {
    # Round 2: latin_america (56-61)
    56: "Fiesta Avenue",
    57: "Copacabana Loop",
    58: "Andes Switchback",
    59: "Zocalo Grand Plaza",
    60: "Tango Crossroads",
    61: "Carnival Parade",
    # Round 2: america (62-66)
    62: "Route 66 Gridlock",
    63: "Midtown Express",
    64: "Golden Gate Jam",
    65: "Times Square Rush",
    66: "Bayou Bypass",
    # Round 3: east_asia (67-72)
    67: "Kyoto Rush Hour",
    68: "Shibuya Scramble",
    69: "Seoul Neon Plaza",
    70: "Taipei Night Market",
    71: "Harbor Lanterns",
    72: "Sakura Parkway",
    # Round 3: south_asia (73-78)
    73: "Jaipur Tuk-Tuk Jam",
    74: "Mumbai Monsoon",
    75: "Spice Bazaar Loop",
    76: "Colombo Coastline",
    77: "Ganges Crossing",
    78: "Lotus Temple Rush",
    # Round 3: middle_east (79-84)
    79: "Souk Sunrise",
    80: "Petra Canyon Pass",
    81: "Desert Mirage Hub",
    82: "Bosporus Ferryway",
    83: "Oasis Interchange",
    84: "Crescent Boulevard",
    # Round 3: africa (85-90)
    85: "Savanna Express",
    86: "Marrakech Medina",
    87: "Serengeti Convoy",
    88: "Cape Point Loop",
    89: "Nile Delta Plaza",
    90: "Kilimanjaro Ascent",
    # Round 3: latin_america (91-95)
    91: "Havana Vintage",
    92: "Machu Picchu Trail",
    93: "Patagonia Windmill",
    94: "Iguazu Cascade",
    95: "El Dorado Citadel",
    # Round 3: america (96-100)
    96: "Chicago Elevated",
    97: "Hollywood Freeway",
    98: "Broadway Gridlock",
    99: "Grand Canyon Pass",
    100: "World Tour Finale",
}

MILESTONE_TITLES_101_300 = {
    115: "Golden Pin Vault",
    135: "Subway Lift Nexus",
    150: "Meridian Halfway Hub",
    155: "Misty Spine Terminal",
    175: "Bulldozer Crown Yard",
    195: "Mega Tunnel Gateway",
    200: "Crossroads Bicentennial",
    215: "Firebreak Splitway",
    235: "Iron Clamp Citadel",
    250: "Quarter-Millennium Plaza",
    275: "Monarch Spine Concourse",
    300: "Grandmaster Zenith",
}

REGION_TITLE_ADJECTIVES = {
    "east_asia": ["Jade", "Sakura", "Neon", "Lantern", "Bamboo", "Crimson", "Silk", "Pagoda", "Koi", "Velvet"],
    "south_asia": ["Saffron", "Marigold", "Monsoon", "Ivory", "Spice", "Lotus", "Banyan", "Amber", "Mango", "Sandal"],
    "middle_east": ["Amber", "Sandstone", "Mirage", "Crescent", "Cedar", "Dune", "Saffron", "Mosaic", "Copper", "Oasis"],
    "africa": ["Savanna", "Acacia", "Serengeti", "Baobab", "Ochre", "Kilima", "Zambezi", "Sunset", "Atlas", "Rift"],
    "latin_america": ["Fiesta", "Andean", "Emerald", "Tango", "Coral", "Solstice", "Carnival", "Sierra", "Cacao", "Lagoon"],
    "america": ["Midtown", "Skyline", "Canyon", "Redwood", "Harbor", "Liberty", "Route", "Prairie", "Summit", "Metro"],
}

REGION_TITLE_NOUNS = {
    "east_asia": ["Viaduct", "Express", "Crossing", "Shinkansen", "Arcade", "Promenade", "Interchange", "Terminal", "Causeway", "Gate"],
    "south_asia": ["Bazaar", "Junction", "Flyover", "Corridor", "Overpass", "Station", "Parkway", "Roundabout", "Arcade", "Bypass"],
    "middle_east": ["Soukway", "Archway", "Caravan", "Boulevard", "Concourse", "Passage", "Rotunda", "Terrace", "Depot", "Plaza"],
    "africa": ["Highway", "Convoy", "Turnpike", "Avenue", "Loopway", "Transit", "Crosstown", "Skyway", "Esplanade", "Way"],
    "latin_america": ["Avenida", "Mirador", "Switchback", "Paseo", "Circuit", "Rambla", "Malecón", "Tramway", "Plaza", "Loop"],
    "america": ["Freeway", "Turnpike", "Parkway", "Overpass", "Interstate", "Crosstown", "Terminal", "Boulevard", "Beltway", "Bypass"],
}


def _build_titles_101_300() -> dict[int, str]:
    used = set(TITLES_56_100.values()) | set(MILESTONE_TITLES_101_300.values())
    out: dict[int, str] = {}
    region_counts: dict[str, int] = {r: 0 for r in ALL_REGIONS}
    for order in range(101, 301):
        if order in MILESTONE_TITLES_101_300:
            out[order] = MILESTONE_TITLES_101_300[order]
            continue
        reg = region_for_order(order)
        adjs = REGION_TITLE_ADJECTIVES[reg]
        nouns = REGION_TITLE_NOUNS[reg]
        k = region_counts[reg]
        # Walk coprime strides so consecutive levels in a region never repeat adjective or noun
        title = None
        for probe in range(len(adjs) * len(nouns)):
            idx = k + probe
            cand = f"{adjs[idx % len(adjs)]} {nouns[(idx * 3 + idx // len(adjs)) % len(nouns)]}"
            if cand not in used:
                title = cand
                used.add(cand)
                region_counts[reg] = idx + 1
                break
        if title is None:
            title = f"{reg.replace('_', ' ').title()} Hub {order}"
            used.add(title)
        out[order] = title
    return out


TITLES_101_300 = _build_titles_101_300()


def update_existing_1_55() -> None:
    for order in range(1, 56):
        fname = f"level-{order:02d}.json"
        path = LEVELS_DIR / fname
        data = json.loads(path.read_text())
        data["regionTheme"] = region_for_order(order)
        data["trackShape"] = shape_for_order(order, data.get("trackShape"))
        path.write_text(json.dumps(data, indent=2) + "\n")


def build_cfg_56_300(order: int, attempt_offset: int = 0) -> dict:
    region = region_for_order(order)
    title = TITLES_56_100[order] if order <= 100 else TITLES_101_300[order]
    shape = shape_for_order(order)
    if attempt_offset == 0 and order in SHOWCASE_LOT_STYLES:
        lot_style = SHOWCASE_LOT_STYLES[order]
    else:
        lot_style = ALL_LOT_STYLES[(order - 56 + attempt_offset) % len(ALL_LOT_STYLES)]

    # 4-level rhythm: 0=Breather Hard (4b), 1=Tactical Hard (4b), 2=Multi-Mechanic Hard (4b), 3=Super Hard Showcase (5b)
    # Keep Lv 99 as Multi-Mechanic Hard (4b), Lv 100 as 5-bay World Tour Finale, and Lv 300 as 5-bay Grandmaster Zenith.
    if order == 99:
        phase = 2
    elif order == 100:
        phase = 3
    elif order >= 101:
        phase = (order - 101) % 4
    else:
        phase = (order - 56) % 4

    # Option A color palette debuts: brown @ 25 (10), navy @ 45 (11), lavender @ 65 (12)
    colors = 12 if order >= 65 else 11

    if phase == 0:
        bays = 4
        diff = "hard"
        w, h = 13, 13
        buses = 15 + (order % 3)
        vans = 16
        mysteries = 10
        min_veh = 44 + (order % 3) * 2
        garages = 1 if order % 2 == 0 else 2
        limos = 1 if order % 2 == 0 else 0
        ambulances = 1 if order % 3 == 0 else 0
        frozen = 4
        boom_gates = 1 if order % 2 == 1 else 0
        boulders = [(2, 8), (3, 16)] if order % 2 == 0 else []
    elif phase == 1:
        bays = 4
        diff = "hard"
        w, h = 14, 14
        buses = 16 + (order % 3)
        vans = 17
        mysteries = 11
        min_veh = 48 + (order % 3) * 2
        garages = 2
        limos = 1
        ambulances = 1
        frozen = 5
        boom_gates = 1
        boulders = [(2, 8), (3, 16)]
    elif phase == 2:
        bays = 4
        diff = "hard"
        w, h = 14, 14
        buses = 17 + (order % 3)
        vans = 18
        mysteries = 12
        min_veh = 50 + (order % 3) * 2
        garages = 2
        limos = 1
        ambulances = 1 if order % 2 == 0 else 2
        frozen = 6
        boom_gates = 2
        boulders = [(2, 9), (3, 17)]
    else:
        bays = 5
        diff = "expert"
        w, h = 14, 14
        buses = 18 + (order % 3)
        vans = 19
        mysteries = 14
        min_veh = 54 + (order % 3) * 2
        garages = 3 if order % 2 == 1 else 2
        limos = 2 if (order in (63, 67, 75, 79, 87, 91, 95, 100, 300) or (order >= 120 and order % 8 == 0)) else 1
        ambulances = 2 if (order in (63, 71, 75, 83, 87, 95, 100, 300) or (order >= 140 and order % 8 == 4)) else 1
        frozen = 7
        boom_gates = 2
        boulders = [(2, 7), (3, 14), (4, 21)]

    # Option A debut schedule (all 9 new mechanics seen by Lv 120!)
    # brown @ 25, bidirectional @ 35, navy @ 45, pull_pins @ 55, lavender @ 65,
    # lifts @ 70, fog @ 80, bulldozer @ 90, deepGarage + wide_tunnel @ 100, fire_truck @ 110, clamps @ 120
    bidirectional_frac = round(0.14 + min(0.14, ((order - 35) / 160.0) * 0.14), 2)

    # 100+: deep garages (5..8) on twin_garage_wall; 4 on Grandmaster phase >= 2
    garage_depth = 3
    if order >= 100 and lot_style == "twin_garage_wall":
        garage_depth = 5 + (order % 4)
        garages = max(garages, 2)
    elif order >= 120 and phase >= 2:
        garage_depth = 4

    # 55+: pull_pins (1..2)
    pull_pins = 0
    if order == 56 or order >= 120 or order % 2 == 1 or phase >= 1:
        pull_pins = 2 if (phase == 3 or (order >= 120 and phase >= 2)) else 1

    # 70+: 2-layer underground liftPlatforms (1..2)
    lifts = 0
    if order >= 70:
        if phase == 3 or (order >= 160 and phase >= 2):
            lifts = 2
        elif order == 70 or order >= 120 or order % 2 == 0:
            lifts = 1

    # 80+: fog_count (4..9)
    fog_count = 0
    if order >= 80:
        if order in (80, 110) or order >= 120 or order % 2 == 0 or phase >= 2:
            fog_count = min(9, 4 + phase * 2 + (order % 2))

    # 90+: bulldozers (1..2) paired with boulders
    if order == 90 and not boulders:
        boulders = [(2, 8), (3, 16)]
    bulldozers = 0
    if order >= 90 and boulders:
        bulldozers = 2 if (len(boulders) >= 2 and phase >= 2) else 1

    # 100+: wide_tunnel on select twin_garage_wall / milestone levels (debut Lv 100 World Tour Finale!)
    wide_tunnel = order >= 100 and (
        lot_style == "twin_garage_wall"
        or order in (100, 150, 200, 250, 300)
    )

    # 110+: fire_trucks (1) paired with fog/ice
    fire_trucks = 0
    if order >= 110 and (fog_count > 0 or frozen > 0):
        fire_trucks = 1

    # 120+: clamps (1) clamping 2-3 central buses
    clamps = 0
    if order >= 120:
        if order == 120 or order >= 160 or phase >= 1 or order % 2 == 0:
            clamps = 1

    coaches = int(round(min_veh * 0.20))

    loop_cap = 104 if shape == "oval" else 136

    s_trans, s_cut = gsl.silhouette_variant_for_order(
        order, w, h, attempt_offset=attempt_offset,
        lock_top=(lot_style == "twin_garage_wall"),
        is_showcase=(order in (70, 80, 90, 100, 110, 120, 300)),
    )

    return {
        "order": order,
        "id": f"level-{order:02d}",
        "title": title,
        "difficulty": diff,
        "biome": "sunset",
        "region": region,
        "lot": lot_style,
        "silhouette_transform": s_trans,
        "silhouette_cutout": s_cut,
        "shape": shape,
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
        "garage_depth": garage_depth,
        "wide_tunnel": wide_tunnel,
        "frozen": frozen,
        "boom_gates": boom_gates,
        "boulders": boulders,
        "chains": 2 if phase == 3 else (1 if phase in (1, 2) else 0),
        "bidirectional_frac": bidirectional_frac,
        "fog_count": fog_count,
        "bulldozers": bulldozers,
        "fire_trucks": fire_trucks,
        "pull_pins": pull_pins,
        "lifts": lifts,
        "clamps": clamps,
        "min_veh": min_veh,
        "seed": 5600 + order * 173 + attempt_offset * 991,
    }


def has_turn1_color_lock(lvl: dict) -> bool:
    """Return True if zero initially unblocked passenger-carrying vehicles match initial activeLoop colors."""
    obbs = [
        gsl.make_obb(v["pose"]["xMilli"] / 1000.0, v["pose"]["yMilli"] / 1000.0, v["pose"]["angleDeg"], v["kind"])
        for v in lvl["vehicles"]
    ]
    g_obbs = [
        gsl.make_garage_obb(g["pose"]["xMilli"] / 1000.0, g["pose"]["yMilli"] / 1000.0, g["pose"]["angleDeg"])
        for g in lvl["garages"]
        if g["queue"]
    ]
    clamped_ids = {
        vid
        for c in lvl.get("clamps", [])
        if c.get("remainingDepartures", 0) > 0
        for vid in c.get("targetVehicleIds", [])
    }
    unblocked_colors = set()
    for i, vo in enumerate(obbs):
        v = lvl["vehicles"][i]
        if v["kind"] in gsl.UTILITY_KINDS or v.get("frozenDepartures", 0) > 0 or v["id"] in clamped_ids:
            continue
        def _ray_clear(test_obb) -> bool:
            if any(j != i and gsl.swept_hit(test_obb, obbs[j]) is not None for j in range(len(obbs))):
                return False
            if any(gsl.swept_hit(test_obb, go) is not None for go in g_obbs):
                return False
            return True
        clear = _ray_clear(vo)
        if not clear and v.get("bidirectional"):
            rev_obb = gsl.make_obb(
                v["pose"]["xMilli"] / 1000.0,
                v["pose"]["yMilli"] / 1000.0,
                (v["pose"]["angleDeg"] + 180) % 360,
                v["kind"],
            )
            clear = _ray_clear(rev_obb)
        if clear:
            unblocked_colors.add(v["color"])

    loop_cap = lvl["loopCapacity"]
    loop_colors = set()
    rem = loop_cap
    for r in lvl["passengerRuns"]:
        if rem <= 0:
            break
        loop_colors.add(r["color"])
        rem -= r["count"]
    return len(unblocked_colors & loop_colors) == 0


SEED_START_OFFSET = {57: 3, 63: 5, 74: 4, 86: 2, 90: 3, 99: 5}


def generate_56_300(only_orders: set[int] | None = None) -> None:
    for order in range(56, 301):
        if only_orders is not None and order not in only_orders:
            continue
        lvl = None
        start_off = SEED_START_OFFSET.get(order, 0)
        for attempt in range(start_off, start_off + 8):
            cfg = build_cfg_56_300(order, attempt_offset=attempt)
            try:
                cand = gsl.generate_shaped_level(cfg)
            except RuntimeError:
                continue
            lift_hidden = sum(len(lp.get("hiddenVehicles", [])) for lp in cand.get("liftPlatforms", []))
            total_veh = len(cand["vehicles"]) + sum(len(g["queue"]) for g in cand["garages"]) + lift_hidden
            total_pax = sum(r["count"] for r in cand["passengerRuns"]) + sum(
                r["count"] for r in cand["gatedPassengerRuns"]
            )
            coach_cnt = sum(1 for v in cand["vehicles"] if v["kind"] == "coach")
            coach_share = coach_cnt / max(1, len(cand["vehicles"]))
            has_wide = any(g.get("wideGroup") for g in cand.get("garages", []))
            has_deep = any(len(g.get("queue", [])) >= 5 for g in cand.get("garages", []))
            has_lift = bool(cand.get("liftPlatforms"))
            wants_special = (
                (cfg.get("wide_tunnel") and has_wide)
                or (cfg.get("garage_depth", 0) >= 5 and has_deep)
                or (order == 70 and has_lift)
                or (order == 80 and any(v.get("fogged") for v in cand["vehicles"]))
                or (order == 90 and any(v.get("kind") == "bulldozer" for v in cand["vehicles"]))
                or (order == 110 and any(v.get("kind") == "fireTruck" for v in cand["vehicles"]))
                or (order == 120 and bool(cand.get("clamps")))
            )
            if 30 <= total_veh <= 96 and 720 <= total_pax <= 2800 and has_turn1_color_lock(cand):
                lvl = cand
                if wants_special or coach_share >= 0.14 or attempt >= start_off + 4:
                    break
            if lvl is None:
                lvl = cand
        assert lvl is not None
        lvl["regionTheme"] = region_for_order(order)
        fname = f"level-{order:02d}.json"
        (LEVELS_DIR / fname).write_text(json.dumps(lvl, indent=2) + "\n")
        lift_hidden = sum(len(lp.get("hiddenVehicles", [])) for lp in lvl.get("liftPlatforms", []))
        total_veh = len(lvl["vehicles"]) + sum(len(g["queue"]) for g in lvl["garages"]) + lift_hidden
        total_pax = sum(r["count"] for r in lvl["passengerRuns"]) + sum(
            r["count"] for r in lvl["gatedPassengerRuns"]
        )
        print(
            f"Generated {fname}: {lvl['title']:<24} | {lvl['regionTheme']:<13} | {lvl['trackShape']:<8} | "
            f"bays={lvl['bayCount']} | veh={total_veh:>2} | pax={total_pax:>4}"
        )


def write_index() -> None:
    all_files = [f"level-{i:02d}.json" for i in range(1, 301)]
    idx_path = LEVELS_DIR / "index.json"
    tmp_path = LEVELS_DIR / f".index.json.tmp.{os.getpid()}"
    tmp_path.write_text(json.dumps(all_files, indent=2) + "\n")
    os.replace(tmp_path, idx_path)

    manifest = []
    for fname in all_files:
        p = LEVELS_DIR / fname
        if not p.exists():
            continue
        data = json.loads(p.read_text())
        entry = {
            "id": data["id"],
            "order": data["order"],
            "title": data["title"],
            "difficulty": data["difficulty"],
            "bayCount": data["bayCount"],
        }
        if data.get("trackShape"):
            entry["trackShape"] = data["trackShape"]
        if data.get("regionTheme"):
            entry["regionTheme"] = data["regionTheme"]
        manifest.append(entry)
    man_path = LEVELS_DIR / "manifest.json"
    man_tmp = LEVELS_DIR / f".manifest.json.tmp.{os.getpid()}"
    man_tmp.write_text(json.dumps(manifest, separators=(",", ":")) + "\n")
    os.replace(man_tmp, man_path)
    print(f"Updated levels/index.json with {len(all_files)} levels.")


def main() -> None:
    only_orders: set[int] | None = None
    if "--only" in sys.argv:
        idx = sys.argv.index("--only")
        if idx + 1 < len(sys.argv):
            only_orders = {int(x.strip()) for x in sys.argv[idx + 1].split(",") if x.strip()}
    if "--range" in sys.argv:
        idx = sys.argv.index("--range")
        if idx + 2 < len(sys.argv):
            r_start = int(sys.argv[idx + 1])
            r_end = int(sys.argv[idx + 2])
            r_set = set(range(r_start, r_end + 1))
            only_orders = r_set if only_orders is None else (only_orders | r_set)

    if only_orders is None or any(o <= 55 for o in only_orders):
        update_existing_1_55()
        print("Updated Levels 1-55 with regionTheme and rotated trackShape.")

    generate_56_300(only_orders)
    write_index()


if __name__ == "__main__":
    main()
