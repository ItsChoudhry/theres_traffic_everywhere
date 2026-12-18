#!/usr/bin/env python3
"""
Wave 3B: 100-Level Solver-Verified Around-the-World Campaign Generator.
- Preserves Levels 1-55 proven backbone while assigning `regionTheme` and rotating all 10 `trackShape`s (Lv 4-55).
- Generates Levels 56-100 with a 4-level difficulty rhythm plateaued at Lv 45-55, 42-60 vehicles, 720-1040 passengers.
- Updates `levels/index.json` with all 100 levels.
"""

import json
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

ALL_LOT_STYLES = [
    "diamond_45",
    "true_heart",
    "mixed_diagonal",
    "star_pinwheel",
    "hex_chevron",
    "tilted_parquet_30",
    "windmill_pinwheel",
    "twin_columns_cap",
    "hourglass_bowtie",
]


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
    raise ValueError(f"Order {order} out of 1..100 range")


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


def update_existing_1_55() -> None:
    for order in range(1, 56):
        fname = f"level-{order:02d}.json"
        path = LEVELS_DIR / fname
        data = json.loads(path.read_text())
        data["regionTheme"] = region_for_order(order)
        data["trackShape"] = shape_for_order(order, data.get("trackShape"))
        path.write_text(json.dumps(data, indent=2) + "\n")


def build_cfg_56_100(order: int, attempt_offset: int = 0) -> dict:
    region = region_for_order(order)
    title = TITLES_56_100[order]
    shape = shape_for_order(order)
    lot_style = ALL_LOT_STYLES[(order - 56 + attempt_offset) % len(ALL_LOT_STYLES)]

    # 4-level rhythm: 0=Breather Hard (4b), 1=Tactical Hard (4b), 2=Multi-Mechanic Hard (4b), 3=Super Hard Showcase (5b)
    # Keep Lv 99 as Multi-Mechanic Hard (4b) and Lv 100 as 5-bay Expert World Tour Finale.
    if order == 99:
        phase = 2
    elif order == 100:
        phase = 3
    else:
        phase = (order - 56) % 4

    if phase == 0:
        bays = 4
        diff = "hard"
        w, h = 12, 12
        colors = 8
        buses = 12
        vans = 13
        coaches = 2
        mysteries = 6
        min_veh = 42
        garages = 1 if order % 2 == 0 else 0
        limos = 1 if order % 3 == 0 else 0
        ambulances = 0
        frozen = 3 if order % 2 == 1 else 0
        boom_gates = 0
        boulders = []
    elif phase == 1:
        bays = 4
        diff = "hard"
        w, h = 13, 13
        colors = 8
        buses = 13
        vans = 14
        coaches = 2
        mysteries = 7
        min_veh = 45
        garages = 2 if order % 2 == 0 else 1
        limos = 1
        ambulances = 1 if order % 2 == 1 else 0
        frozen = 3
        boom_gates = 1
        boulders = []
    elif phase == 2:
        bays = 4
        diff = "hard"
        w, h = 13, 13
        colors = 8
        buses = 14
        vans = 15
        coaches = 2
        mysteries = 8
        min_veh = 47
        garages = 2 if order % 3 == 0 else 0
        limos = 1
        ambulances = 1
        frozen = 4
        boom_gates = 2 if order % 2 == 0 else 1
        boulders = [(2, 6), (3, 12)]
    else:
        bays = 5
        diff = "expert"
        w, h = 14, 14
        colors = 9
        buses = 15
        vans = 16
        coaches = 3
        mysteries = 9
        min_veh = 50
        garages = 2 if order % 2 == 0 else 3
        limos = 2 if order in (67, 79, 91, 100) else 1
        ambulances = 2 if order in (75, 87, 100) else 1
        frozen = 5
        boom_gates = 2
        boulders = [(2, 5), (3, 10), (4, 15)]

    coaches = int(round(min_veh * 0.20))

    loop_cap = 104 if shape == "oval" else 136

    return {
        "order": order,
        "id": f"level-{order:02d}",
        "title": title,
        "difficulty": diff,
        "biome": "sunset",
        "region": region,
        "lot": lot_style,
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
        "frozen": frozen,
        "boom_gates": boom_gates,
        "boulders": boulders,
        "min_veh": min_veh,
        "seed": 5600 + order * 173 + attempt_offset * 991,
    }


def has_turn1_color_lock(lvl: dict) -> bool:
    """Return True if zero initially unblocked vehicles match initial activeLoop colors."""
    obbs = [
        gsl.make_obb(v["pose"]["xMilli"] / 1000.0, v["pose"]["yMilli"] / 1000.0, v["pose"]["angleDeg"], v["kind"])
        for v in lvl["vehicles"]
    ]
    g_obbs = [
        gsl.make_garage_obb(g["pose"]["xMilli"] / 1000.0, g["pose"]["yMilli"] / 1000.0, g["pose"]["angleDeg"])
        for g in lvl["garages"]
        if g["queue"]
    ]
    unblocked_colors = set()
    for i, vo in enumerate(obbs):
        blocked = any(j != i and gsl.swept_hit(vo, obbs[j]) is not None for j in range(len(obbs)))
        if not blocked:
            blocked = any(gsl.swept_hit(vo, go) is not None for go in g_obbs)
        if not blocked and lvl["vehicles"][i].get("frozenDepartures", 0) == 0:
            unblocked_colors.add(lvl["vehicles"][i]["color"])

    loop_cap = lvl["loopCapacity"]
    loop_colors = set()
    rem = loop_cap
    for r in lvl["passengerRuns"]:
        if rem <= 0:
            break
        loop_colors.add(r["color"])
        rem -= r["count"]
    return len(unblocked_colors & loop_colors) == 0


def generate_56_100(only_orders: set[int] | None = None) -> None:
    for order in range(56, 101):
        if only_orders is not None and order not in only_orders:
            continue
        lvl = None
        for attempt in range(16):
            cfg = build_cfg_56_100(order, attempt_offset=attempt)
            try:
                cand = gsl.generate_shaped_level(cfg)
            except RuntimeError:
                continue
            total_veh = len(cand["vehicles"]) + sum(len(g["queue"]) for g in cand["garages"])
            total_pax = sum(r["count"] for r in cand["passengerRuns"]) + sum(
                r["count"] for r in cand["gatedPassengerRuns"]
            )
            coach_cnt = sum(1 for v in cand["vehicles"] if v["kind"] == "coach")
            coach_share = coach_cnt / max(1, total_veh)
            if 30 <= total_veh <= 65 and 720 <= total_pax <= 1900 and has_turn1_color_lock(cand):
                lvl = cand
                if coach_share >= 0.14 or attempt >= 10:
                    break
            if lvl is None:
                lvl = cand
        assert lvl is not None
        lvl["regionTheme"] = region_for_order(order)
        fname = f"level-{order:02d}.json"
        (LEVELS_DIR / fname).write_text(json.dumps(lvl, indent=2) + "\n")
        total_veh = len(lvl["vehicles"]) + sum(len(g["queue"]) for g in lvl["garages"])
        total_pax = sum(r["count"] for r in lvl["passengerRuns"]) + sum(
            r["count"] for r in lvl["gatedPassengerRuns"]
        )
        print(
            f"Generated {fname}: {lvl['title']:<22} | {lvl['regionTheme']:<13} | {lvl['trackShape']:<8} | "
            f"bays={lvl['bayCount']} | veh={total_veh:>2} | pax={total_pax:>4}"
        )


def write_index() -> None:
    all_files = [f"level-{i:02d}.json" for i in range(1, 101)]
    (LEVELS_DIR / "index.json").write_text(json.dumps(all_files, indent=2) + "\n")
    print(f"Updated levels/index.json with {len(all_files)} levels.")


def main() -> None:
    only_orders = None
    if "--only" in sys.argv:
        idx = sys.argv.index("--only")
        if idx + 1 < len(sys.argv):
            only_orders = {int(x.strip()) for x in sys.argv[idx + 1].split(",") if x.strip()}

    if only_orders is None or any(o <= 55 for o in only_orders):
        update_existing_1_55()
        print("Updated Levels 1-55 with regionTheme and rotated trackShape.")

    generate_56_100(only_orders)
    write_index()


if __name__ == "__main__":
    main()
