"""Blender 5.3.0 generator for the Africa Regional Asset Kit (Wave 2D).

Generates all 9 stylized toy-like African models in `web/public/models/regions/africa/`:
  Vehicles (<= 900 tris, +Y forward, +Z up, BodyPaint + Glass required):
    - car.glb       : Lifted Open-Top Safari 4x4 Jeep
    - van.glb       : Iconic Checkered Matatu / Danfo Minibus
    - bus.glb       : Expedition Roof-Rack Transit Bus
    - coach.glb     : Striped-Canopy Safari Double-Decker Coach
    - ambulance.glb : Bush-Rescue 4x4 Expedition Ambulance
  Obstacles & Props (<= 600 tris, grounded zMin=0):
    - garage.glb    : Timber & Adobe Transit Depot (+Y exit arch)
    - boulder.glb   : Red Laterite Boulder
    - prop_tree.glb : Flat-Topped Acacia Tree
    - prop_accent.glb : Woven Market Canopy / Lantern Post

Usage:
  PATH="/usr/bin:/bin" blender --background --python assets/blender/regions/africa.py
"""

import math
import os
import sys
import bmesh
import bpy
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
BLENDER_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
REPO_ROOT = os.path.abspath(os.path.join(BLENDER_DIR, "..", ".."))
OUT_DIR = os.path.join(REPO_ROOT, "web", "public", "models", "regions", "africa")

if BLENDER_DIR not in sys.path:
    sys.path.insert(0, BLENDER_DIR)

from kit_common import (  # noqa: E402
    OBSTACLE_SPECS,
    VEHICLE_SPECS,
    add_beveled_box,
    add_box,
    add_cylinder,
    add_sphere_canopy,
    add_wheel_pair,
    make_canonical_materials,
    make_material,
    normalize_and_export_glb,
    reset_scene,
)


def make_africa_materials():
    """Create canonical materials plus warm African regional palette materials."""
    mats = make_canonical_materials()
    mats["BodyPaint_White"] = make_material(
        "BodyPaint_White",
        base_color=(0.96, 0.97, 0.99),
        roughness=0.38,
        coat=0.10,
    )
    mats["AdobeWall"] = make_material(
        "AdobeWall",
        base_color=(0.78, 0.44, 0.28),
        roughness=0.78,
    )
    mats["AdobeTrim"] = make_material(
        "AdobeTrim",
        base_color=(0.62, 0.31, 0.20),
        roughness=0.80,
    )
    mats["LateriteRock"] = make_material(
        "LateriteRock",
        base_color=(0.68, 0.29, 0.19),
        roughness=0.82,
    )
    mats["SavannaFoliage"] = make_material(
        "SavannaFoliage",
        base_color=(0.33, 0.56, 0.22),
        roughness=0.64,
    )
    mats["SavannaStripe"] = make_material(
        "SavannaStripe",
        base_color=(0.94, 0.44, 0.14),
        roughness=0.45,
    )
    mats["SafariCanvas"] = make_material(
        "SafariCanvas",
        base_color=(0.91, 0.82, 0.62),
        roughness=0.72,
    )
    return mats


def _add_wheel_arch_flares(objs, y_pos, half_track, radius, width, mat, prefix="Arch", flare_scale=1.22):
    """Add chunky 4x4 dark wheel-arch flares above a wheel pair."""
    for idx, side in enumerate((-1.0, 1.0)):
        ax = side * (half_track + width * 0.08)
        objs.append(
            add_box(
                f"{prefix}_{idx}",
                (width * flare_scale, radius * 2.25, radius * 0.52),
                (ax, y_pos, radius * 1.48),
                mat=mat,
            )
        )


def _add_lights_pair(objs, y_pos, half_x, z_pos, size_xyz, mat, prefix="Light"):
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(
            add_box(
                f"{prefix}_{idx}",
                size_xyz,
                (side * half_x, y_pos, z_pos),
                mat=mat,
            )
        )


def _add_perimeter_roof_rails(objs, width, length, z_base, height, mat, prefix="Rail", y_center=0.0):
    """Add low perimeter roof rails leaving the center roof completely clear for arrows."""
    rail_t = 0.032
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(
            add_box(
                f"{prefix}_Side_{idx}",
                (rail_t, length, height),
                (side * (width * 0.5 - rail_t * 0.5), y_center, z_base),
                mat=mat,
            )
        )
    for idx, end in enumerate((-1.0, 1.0)):
        objs.append(
            add_box(
                f"{prefix}_End_{idx}",
                (width - 2.0 * rail_t, rail_t, height),
                (0.0, y_center + end * (length * 0.5 - rail_t * 0.5), z_base),
                mat=mat,
            )
        )


def build_car():
    """1. Lifted Open-Top Safari 4x4 Jeep (8 seats, 2c)."""
    reset_scene()
    m = make_africa_materials()
    objs = []

    # High-clearance 4x4 chassis & side rock sliders
    objs.append(add_box("Chassis", (0.64, 1.62, 0.08), (0.0, 0.0, 0.12), mat=m["DarkTrim"]))
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"SideStep_{idx}", (0.07, 0.68, 0.04), (side * 0.37, 0.0, 0.16), mat=m["DarkTrim"]))

    # Stepped Jeep lower tub + distinct narrower front hood so wheel-arch flares pop from above
    objs.append(
        add_beveled_box(
            "LowerTub",
            (0.72, 1.12, 0.25),
            (0.0, -0.26, 0.18),
            mat=m["BodyPaint"],
            bevel_width=0.022,
            segments=1,
            top_taper=(0.96, 0.98),
        )
    )
    objs.append(
        add_beveled_box(
            "JeepHood",
            (0.62, 0.56, 0.23),
            (0.0, 0.52, 0.19),
            mat=m["BodyPaint"],
            bevel_width=0.022,
            segments=1,
            top_taper=(0.92, 0.94),
        )
    )

    # Open-top cabin interior tub + clean BodyPaint center roof canopy for the directional arrow
    objs.append(add_box("WindshieldFrame", (0.64, 0.07, 0.22), (0.0, 0.25, 0.41), mat=m["DarkTrim"], rot_euler=(-0.22, 0.0, 0.0)))
    objs.append(add_box("Windshield", (0.56, 0.08, 0.18), (0.0, 0.26, 0.42), mat=m["Glass"], rot_euler=(-0.22, 0.0, 0.0)))
    objs.append(add_box("SideGlass", (0.64, 0.64, 0.13), (0.0, -0.22, 0.43), mat=m["Glass"]))

    # Exposed dark safari roll-cage bars (4 vertical corner posts + 2 side top rails + rear brace)
    for idx, (sx, sy) in enumerate(((-0.30, 0.20), (0.30, 0.20), (-0.30, -0.74), (0.30, -0.74))):
        objs.append(add_box(f"RollPost_{idx}", (0.045, 0.045, 0.24), (sx, sy, 0.41), mat=m["DarkTrim"]))
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"RollRail_{idx}", (0.05, 0.98, 0.045), (side * 0.30, -0.27, 0.62), mat=m["DarkTrim"]))
    objs.append(add_box("RollRearBar", (0.64, 0.05, 0.045), (0.0, -0.74, 0.62), mat=m["DarkTrim"]))

    # Bold tan/cream safari canvas roof border around a clean BodyPaint center roof panel (for arrow!)
    objs.append(add_box("CenterRoofPanel", (0.44, 0.72, 0.04), (0.0, -0.26, 0.63), mat=m["BodyPaint"]))
    _add_perimeter_roof_rails(objs, 0.66, 0.96, 0.635, 0.045, m["SafariCanvas"], "CanvasBorder", y_center=-0.26)
    # AccentGold front/rear safari canvas straps
    objs.append(add_box("CanvasStrapF", (0.68, 0.05, 0.05), (0.0, 0.20, 0.64), mat=m["AccentGold"]))
    objs.append(add_box("CanvasStrapR", (0.68, 0.05, 0.05), (0.0, -0.72, 0.64), mat=m["AccentGold"]))

    # Bold front brush-guard bull-bar + grille + skid plate
    objs.append(add_box("FrontBumper", (0.76, 0.11, 0.09), (0.0, 0.84, 0.15), mat=m["DarkTrim"]))
    objs.append(add_box("BullBarTop", (0.58, 0.05, 0.045), (0.0, 0.88, 0.33), mat=m["DarkTrim"]))
    objs.append(add_box("BullBarMid", (0.54, 0.045, 0.04), (0.0, 0.88, 0.25), mat=m["Chrome"]))
    for idx, sx in enumerate((-0.24, 0.24)):
        objs.append(add_box(f"BullPost_{idx}", (0.045, 0.05, 0.18), (sx, 0.88, 0.17), mat=m["DarkTrim"]))
    objs.append(add_box("FrontGrille", (0.40, 0.04, 0.11), (0.0, 0.81, 0.29), mat=m["DarkTrim"]))
    objs.append(add_box("RearBumper", (0.76, 0.08, 0.09), (0.0, -0.84, 0.15), mat=m["DarkTrim"]))

    # Chunky rear-mounted spare tire + Chrome hub
    objs.append(
        add_cylinder(
            "RearSpare",
            radius=0.145,
            depth=0.085,
            loc_xyz=(0.0, -0.89, 0.32),
            mat=m["Rubber"],
            vertices=10,
            rot_euler=(math.pi / 2.0, 0.0, 0.0),
            bottom_aligned=False,
        )
    )
    objs.append(
        add_cylinder(
            "RearSpareHub",
            radius=0.075,
            depth=0.095,
            loc_xyz=(0.0, -0.89, 0.32),
            mat=m["Chrome"],
            vertices=8,
            rot_euler=(math.pi / 2.0, 0.0, 0.0),
            bottom_aligned=False,
        )
    )

    # Headlights & taillights
    _add_lights_pair(objs, 0.81, 0.23, 0.30, (0.10, 0.04, 0.08), m["Headlight"], "Headlight")
    _add_lights_pair(objs, -0.83, 0.26, 0.29, (0.11, 0.04, 0.08), m["Taillight"], "Taillight")

    # Chunky protruding off-road tires + wide dark wheel-arch flares
    for wy, prefix in ((0.54, "Front"), (-0.54, "Rear")):
        objs.extend(add_wheel_pair(wy, 0.40, 0.165, 0.135, m["Rubber"], m["Chrome"], prefix, segs=10))
        _add_wheel_arch_flares(objs, wy, 0.40, 0.165, 0.135, m["DarkTrim"], f"{prefix}Arch", flare_scale=1.28)

    spec = VEHICLE_SPECS["car"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "car.glb"),
        asset_name="AfricaCar",
    )


def build_van():
    """2. Iconic Checkered Matatu / Danfo Minibus (16 seats, 3c)."""
    reset_scene()
    m = make_africa_materials()
    objs = []

    # High-clearance chassis
    objs.append(add_box("Chassis", (0.76, 2.20, 0.08), (0.0, 0.0, 0.11), mat=m["DarkTrim"]))

    # Iconic boxy Matatu body (clean flat center BodyPaint roof for arrow)
    objs.append(
        add_beveled_box(
            "VanBody",
            (0.84, 2.26, 0.49),
            (0.0, 0.0, 0.16),
            mat=m["BodyPaint"],
            bevel_width=0.024,
            segments=1,
            top_taper=(0.94, 0.96),
        )
    )

    # Bold side stripe accent (Matatu / Danfo livery)
    objs.append(add_box("SideStripe", (0.855, 2.12, 0.075), (0.0, -0.02, 0.27), mat=m["AccentGold"]))

    # Panoramic front windshield + 3 side window bays + rear glass
    objs.append(
        add_box(
            "Windshield",
            (0.72, 0.10, 0.21),
            (0.0, 1.09, 0.40),
            mat=m["Glass"],
            rot_euler=(-0.20, 0.0, 0.0),
        )
    )
    for i, wy in enumerate((0.55, 0.0, -0.58)):
        objs.append(add_box(f"SideWin_{i}", (0.85, 0.44, 0.18), (0.0, wy, 0.40), mat=m["Glass"]))
    objs.append(add_box("RearGlass", (0.66, 0.06, 0.17), (0.0, -1.12, 0.41), mat=m["Glass"]))

    # Rugged front bumper, grille, headlights, taillights
    objs.append(add_box("FrontBumper", (0.84, 0.10, 0.11), (0.0, 1.13, 0.14), mat=m["DarkTrim"]))
    objs.append(add_box("FrontGrille", (0.44, 0.05, 0.10), (0.0, 1.13, 0.26), mat=m["DarkTrim"]))
    objs.append(add_box("RearBumper", (0.84, 0.08, 0.10), (0.0, -1.13, 0.14), mat=m["DarkTrim"]))
    _add_lights_pair(objs, 1.12, 0.30, 0.26, (0.12, 0.04, 0.08), m["Headlight"], "Headlight")
    _add_lights_pair(objs, -1.13, 0.30, 0.27, (0.11, 0.04, 0.09), m["Taillight"], "Taillight")

    # Bold AccentGold + DarkTrim checkered/striped roof-edge trim (6 blocks per side, outer edge!)
    check_y = (0.75, 0.45, 0.15, -0.15, -0.45, -0.75)
    for side_idx, side in enumerate((-1.0, 1.0)):
        for c_idx, cy in enumerate(check_y):
            c_mat = m["AccentGold"] if (c_idx + side_idx) % 2 == 0 else m["DarkTrim"]
            objs.append(
                add_box(
                    f"RoofCheck_{side_idx}_{c_idx}",
                    (0.085, 0.28, 0.040),
                    (side * 0.345, cy, 0.645),
                    mat=c_mat,
                )
            )

    # Perimeter wooden luggage rack rails (Wood) inset slightly so checkered edge & center roof both pop
    _add_perimeter_roof_rails(objs, 0.56, 1.84, 0.675, 0.042, m["Wood"], "MatatuWoodRack")
    for idx, (px, py) in enumerate(((-0.26, 0.88), (0.26, 0.88), (-0.26, -0.88), (0.26, -0.88))):
        objs.append(add_box(f"RackPost_{idx}", (0.04, 0.04, 0.04), (px, py, 0.645), mat=m["DarkTrim"]))

    # 4 chunky wheels + arches
    for wy, prefix in ((0.72, "Front"), (-0.72, "Rear")):
        objs.extend(add_wheel_pair(wy, 0.38, 0.145, 0.11, m["Rubber"], m["Chrome"], prefix, segs=10))
        _add_wheel_arch_flares(objs, wy, 0.38, 0.145, 0.11, m["DarkTrim"], f"{prefix}Arch")

    spec = VEHICLE_SPECS["van"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "van.glb"),
        asset_name="AfricaVan",
    )


def build_bus():
    """3. Expedition Roof-Rack Transit Bus (24 seats, 3c)."""
    reset_scene()
    m = make_africa_materials()
    objs = []

    # Chassis
    objs.append(add_box("Chassis", (0.82, 2.68, 0.08), (0.0, 0.0, 0.11), mat=m["DarkTrim"]))

    # Long regional bus body
    objs.append(
        add_beveled_box(
            "BusBody",
            (0.90, 2.74, 0.57),
            (0.0, 0.0, 0.16),
            mat=m["BodyPaint"],
            bevel_width=0.024,
            segments=1,
            top_taper=(0.95, 0.97),
        )
    )

    # Lower accent stripe
    objs.append(add_box("SideAccent", (0.91, 2.58, 0.06), (0.0, 0.0, 0.28), mat=m["AccentGold"]))

    # Windshield + 4 side windows + rear glass
    objs.append(
        add_box(
            "Windshield",
            (0.78, 0.08, 0.24),
            (0.0, 1.35, 0.43),
            mat=m["Glass"],
            rot_euler=(-0.12, 0.0, 0.0),
        )
    )
    for i, wy in enumerate((0.90, 0.32, -0.26, -0.84)):
        objs.append(add_box(f"SideWin_{i}", (0.91, 0.46, 0.20), (0.0, wy, 0.43), mat=m["Glass"]))
    objs.append(add_box("RearGlass", (0.72, 0.06, 0.18), (0.0, -1.36, 0.45), mat=m["Glass"]))

    # Rugged bold front bumper + bull-bar + grille
    objs.append(add_box("FrontBumper", (0.92, 0.13, 0.12), (0.0, 1.38, 0.14), mat=m["DarkTrim"]))
    objs.append(add_box("FrontBullBar", (0.64, 0.06, 0.11), (0.0, 1.42, 0.24), mat=m["DarkTrim"]))
    objs.append(add_box("FrontGrille", (0.48, 0.05, 0.11), (0.0, 1.37, 0.26), mat=m["Chrome"]))
    objs.append(add_box("RearBumper", (0.90, 0.09, 0.10), (0.0, -1.37, 0.14), mat=m["DarkTrim"]))
    _add_lights_pair(objs, 1.36, 0.33, 0.26, (0.12, 0.04, 0.08), m["Headlight"], "Headlight")
    _add_lights_pair(objs, -1.37, 0.33, 0.27, (0.12, 0.04, 0.09), m["Taillight"], "Taillight")

    # Rear external roof ladder (2 vertical rails + 3 rungs)
    for idx, sx in enumerate((0.18, 0.32)):
        objs.append(add_box(f"LadderRail_{idx}", (0.028, 0.035, 0.50), (sx, -1.38, 0.24), mat=m["DarkTrim"]))
    for idx, rz in enumerate((0.34, 0.48, 0.62)):
        objs.append(add_box(f"LadderRung_{idx}", (0.14, 0.028, 0.028), (0.25, -1.39, rz), mat=m["Chrome"]))

    # Perimeter wooden/gold luggage rail around the edges (center roof clean BodyPaint for arrow!)
    _add_perimeter_roof_rails(objs, 0.80, 2.36, 0.725, 0.055, m["Wood"], "BusWoodRack")
    for idx, (cx, cy) in enumerate(((-0.38, 1.15), (0.38, 1.15), (-0.38, -1.15), (0.38, -1.15))):
        objs.append(add_box(f"RackCorner_{idx}", (0.07, 0.07, 0.065), (cx, cy, 0.72), mat=m["AccentGold"]))
    for idx, ey in enumerate((1.00, -1.00)):
        objs.append(add_box(f"RackEndCross_{idx}", (0.76, 0.04, 0.04), (0.0, ey, 0.73), mat=m["AccentGold"]))

    # Wheels
    for wy, prefix in ((0.86, "Front"), (-0.86, "Rear")):
        objs.extend(add_wheel_pair(wy, 0.41, 0.15, 0.11, m["Rubber"], m["Chrome"], prefix, segs=10))
        _add_wheel_arch_flares(objs, wy, 0.41, 0.15, 0.11, m["DarkTrim"], f"{prefix}Arch")

    spec = VEHICLE_SPECS["bus"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "bus.glb"),
        asset_name="AfricaBus",
    )


def build_coach():
    """4. Striped-Canopy Safari Double-Decker Coach (40 seats, 4c)."""
    reset_scene()
    m = make_africa_materials()
    objs = []

    # Chassis
    objs.append(add_box("Chassis", (0.82, 3.60, 0.08), (0.0, 0.0, 0.11), mat=m["DarkTrim"]))

    # Lower deck
    objs.append(add_box("LowerDeck", (0.88, 3.66, 0.43), (0.0, 0.0, 0.16), mat=m["BodyPaint"]))
    # Upper safari deck (clean center BodyPaint roof for arrow)
    objs.append(
        add_beveled_box(
            "UpperDeck",
            (0.86, 3.54, 0.39),
            (0.0, -0.02, 0.58),
            mat=m["BodyPaint"],
            bevel_width=0.02,
            segments=1,
            top_taper=(0.95, 0.96),
        )
    )

    # Beltline safari accent stripe
    objs.append(add_box("BeltStripe", (0.895, 3.56, 0.05), (0.0, 0.0, 0.55), mat=m["AccentGold"]))

    # Lower & upper front windshields
    objs.append(add_box("LowerWindshield", (0.76, 0.07, 0.21), (0.0, 1.81, 0.35), mat=m["Glass"]))
    objs.append(
        add_box(
            "UpperWindshield",
            (0.74, 0.08, 0.22),
            (0.0, 1.72, 0.68),
            mat=m["Glass"],
            rot_euler=(-0.14, 0.0, 0.0),
        )
    )

    # Panoramic side windows on both decks (4 bays each)
    for i, wy in enumerate((1.15, 0.38, -0.39, -1.16)):
        objs.append(add_box(f"LowerSideWin_{i}", (0.89, 0.62, 0.17), (0.0, wy, 0.35), mat=m["Glass"]))
        objs.append(add_box(f"UpperSideWin_{i}", (0.87, 0.62, 0.19), (0.0, wy - 0.02, 0.69), mat=m["Glass"]))

    # Rear windows
    objs.append(add_box("UpperRearWin", (0.70, 0.06, 0.18), (0.0, -1.78, 0.69), mat=m["Glass"]))

    # Front grille, bullbar, headlights, taillights
    objs.append(add_box("FrontBumper", (0.88, 0.11, 0.10), (0.0, 1.83, 0.14), mat=m["DarkTrim"]))
    objs.append(add_box("FrontGrille", (0.48, 0.05, 0.10), (0.0, 1.83, 0.24), mat=m["Chrome"]))
    objs.append(add_box("RearBumper", (0.88, 0.08, 0.10), (0.0, -1.83, 0.14), mat=m["DarkTrim"]))
    _add_lights_pair(objs, 1.83, 0.32, 0.22, (0.12, 0.04, 0.07), m["Headlight"], "Headlight")
    _add_lights_pair(objs, -1.83, 0.32, 0.25, (0.12, 0.04, 0.08), m["Taillight"], "Taillight")

    # Protective dark-iron upper canopy frame + corner stanchions (center roof clean for arrow!)
    _add_perimeter_roof_rails(objs, 0.78, 3.22, 0.985, 0.05, m["DarkTrim"], "CanopyIronFrame")
    for idx, (px, py) in enumerate(((-0.37, 1.56), (0.37, 1.56), (-0.37, -1.56), (0.37, -1.56))):
        objs.append(add_box(f"CanopyPost_{idx}", (0.045, 0.045, 0.055), (px, py, 0.95), mat=m["DarkTrim"]))

    # Bold warm cream/gold striped awning ribs along outer roof edges (5 alternating ribs per side)
    rib_y = (1.16, 0.58, 0.0, -0.58, -1.16)
    for side_idx, side in enumerate((-1.0, 1.0)):
        for r_idx, ry in enumerate(rib_y):
            r_mat = m["SafariCanvas"] if r_idx % 2 == 0 else m["AccentGold"]
            objs.append(
                add_box(
                    f"AwningRib_{side_idx}_{r_idx}",
                    (0.11, 0.50, 0.036),
                    (side * 0.355, ry, 0.96),
                    mat=r_mat,
                    rot_euler=(0.0, side * 0.16, 0.0),
                )
            )

    # 6 sturdy wheels (front axle + dual rear tandem axles; segs=8/6 to stay well within 900 tris)
    for wy, prefix in ((1.22, "Front"), (-0.82, "RearA"), (-1.28, "RearB")):
        objs.extend(add_wheel_pair(wy, 0.40, 0.15, 0.11, m["Rubber"], m["Chrome"], prefix, segs=8))
        _add_wheel_arch_flares(objs, wy, 0.40, 0.15, 0.11, m["DarkTrim"], f"{prefix}Arch")

    spec = VEHICLE_SPECS["coach"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "coach.glb"),
        asset_name="AfricaCoach",
    )


def build_ambulance():
    """5. Bush-Rescue 4x4 Expedition Ambulance (8 seats, 2c)."""
    reset_scene()
    m = make_africa_materials()
    objs = []

    # Lifted 4x4 chassis
    objs.append(add_box("Chassis", (0.74, 1.72, 0.08), (0.0, 0.0, 0.11), mat=m["DarkTrim"]))

    # Front hood + cab (BodyPaint_White so it renders white & matches BodyPaint*)
    objs.append(
        add_beveled_box(
            "AmbHood",
            (0.76, 0.56, 0.25),
            (0.0, 0.56, 0.17),
            mat=m["BodyPaint_White"],
            bevel_width=0.02,
            segments=1,
            top_taper=(0.94, 0.92),
        )
    )
    objs.append(
        add_beveled_box(
            "AmbCab",
            (0.76, 0.44, 0.29),
            (0.0, 0.22, 0.40),
            mat=m["BodyPaint_White"],
            bevel_width=0.02,
            segments=1,
            top_taper=(0.90, 0.88),
        )
    )

    # Boxy rear rescue module
    objs.append(
        add_beveled_box(
            "RescueBox",
            (0.84, 0.96, 0.54),
            (0.0, -0.38, 0.17),
            mat=m["BodyPaint_White"],
            bevel_width=0.02,
            segments=1,
            top_taper=(0.96, 0.98),
        )
    )

    # MedicalRed wrap-around stripe + bold red crosses on both sides & roof
    objs.append(add_box("RedStripe", (0.855, 0.94, 0.065), (0.0, -0.38, 0.31), mat=m["MedicalRed"]))
    for idx, side in enumerate((-1.0, 1.0)):
        cx = side * 0.425
        objs.append(add_box(f"CrossV_{idx}", (0.02, 0.08, 0.22), (cx, -0.38, 0.42), mat=m["MedicalRed"]))
        objs.append(add_box(f"CrossH_{idx}", (0.02, 0.22, 0.08), (cx, -0.38, 0.42), mat=m["MedicalRed"]))
    objs.append(add_box("RoofCrossV", (0.11, 0.30, 0.022), (0.0, -0.38, 0.71), mat=m["MedicalRed"]))
    objs.append(add_box("RoofCrossH", (0.30, 0.11, 0.022), (0.0, -0.38, 0.71), mat=m["MedicalRed"]))

    # Glass: windshield, cab side windows, rear doors glass
    objs.append(
        add_box(
            "Windshield",
            (0.66, 0.09, 0.20),
            (0.0, 0.42, 0.44),
            mat=m["Glass"],
            rot_euler=(-0.32, 0.0, 0.0),
        )
    )
    objs.append(add_box("CabSideGlass", (0.77, 0.28, 0.16), (0.0, 0.22, 0.46), mat=m["Glass"]))
    objs.append(add_box("RearGlass", (0.58, 0.05, 0.14), (0.0, -0.86, 0.49), mat=m["Glass"]))

    # Prominent roof lightbar beacon
    objs.append(add_box("LightbarBase", (0.50, 0.13, 0.045), (0.0, 0.16, 0.69), mat=m["DarkTrim"]))
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"LightbarRed_{idx}", (0.15, 0.11, 0.065), (side * 0.16, 0.16, 0.715), mat=m["MedicalRed"]))
    objs.append(add_box("LightbarCenter", (0.16, 0.11, 0.06), (0.0, 0.16, 0.715), mat=m["Headlight"]))

    # Rugged front bull-bar, headlights, taillights, rear spare tire
    objs.append(add_box("FrontBumper", (0.82, 0.11, 0.10), (0.0, 0.85, 0.15), mat=m["DarkTrim"]))
    objs.append(add_box("BullBarTop", (0.54, 0.05, 0.045), (0.0, 0.89, 0.30), mat=m["DarkTrim"]))
    for idx, sx in enumerate((-0.22, 0.22)):
        objs.append(add_box(f"BullPost_{idx}", (0.045, 0.05, 0.15), (sx, 0.89, 0.18), mat=m["Chrome"]))
    _add_lights_pair(objs, 0.84, 0.27, 0.30, (0.11, 0.04, 0.08), m["Headlight"], "Headlight")
    _add_lights_pair(objs, -0.86, 0.31, 0.28, (0.10, 0.04, 0.08), m["Taillight"], "Taillight")
    objs.append(
        add_cylinder(
            "RearSpare",
            radius=0.13,
            depth=0.075,
            loc_xyz=(0.0, -0.90, 0.29),
            mat=m["Rubber"],
            vertices=10,
            rot_euler=(math.pi / 2.0, 0.0, 0.0),
            bottom_aligned=False,
        )
    )

    # Chunky protruding 4x4 wheels + wide dark fender flares
    for wy, prefix in ((0.54, "Front"), (-0.54, "Rear")):
        objs.extend(add_wheel_pair(wy, 0.40, 0.16, 0.13, m["Rubber"], m["Chrome"], prefix, segs=10))
        _add_wheel_arch_flares(objs, wy, 0.40, 0.16, 0.13, m["DarkTrim"], f"{prefix}Arch", flare_scale=1.25)

    spec = VEHICLE_SPECS["ambulance"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "ambulance.glb"),
        asset_name="AfricaAmbulance",
    )


def build_garage():
    """6. Timber & Adobe Transit Depot (exit arch facing +Y)."""
    reset_scene()
    m = make_africa_materials()
    objs = []

    # Warm terracotta-adobe plinth & back/side walls
    objs.append(add_box("BasePlinth", (1.02, 1.12, 0.06), (0.0, 0.0, 0.0), mat=m["AdobeTrim"]))
    objs.append(add_box("BackWall", (0.98, 0.22, 0.66), (0.0, -0.44, 0.06), mat=m["AdobeWall"]))
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"SideWall_{idx}", (0.18, 1.08, 0.66), (side * 0.41, 0.0, 0.06), mat=m["AdobeWall"]))
        # Front arch pillars framing +Y opening
        objs.append(add_box(f"FrontPillar_{idx}", (0.20, 0.16, 0.64), (side * 0.39, 0.46, 0.06), mat=m["AdobeTrim"]))

    # Dark recessed interior tunnel behind +Y arch
    objs.append(add_box("BayInterior", (0.62, 0.72, 0.50), (0.0, -0.02, 0.06), mat=m["DarkTrim"]))

    # Stepped adobe arch header above +Y mouth
    objs.append(add_box("ArchLintel", (0.64, 0.18, 0.16), (0.0, 0.46, 0.54), mat=m["AdobeTrim"]))
    objs.append(add_box("RoofDeck", (1.00, 1.10, 0.10), (0.0, 0.0, 0.70), mat=m["AdobeWall"]))
    objs.append(add_box("ParapetCap", (0.86, 0.94, 0.06), (0.0, -0.04, 0.80), mat=m["AdobeTrim"]))

    # Protruding wooden roof beams (vigas) along front & sides
    for idx, bx in enumerate((-0.34, -0.11, 0.11, 0.34)):
        objs.append(
            add_cylinder(
                f"FrontViga_{idx}",
                radius=0.032,
                depth=0.22,
                loc_xyz=(bx, 0.54, 0.68),
                mat=m["Wood"],
                vertices=8,
                rot_euler=(math.pi / 2.0, 0.0, 0.0),
                bottom_aligned=False,
            )
        )
    for idx, by in enumerate((-0.30, 0.0, 0.30)):
        objs.append(
            add_cylinder(
                f"SideViga_{idx}",
                radius=0.030,
                depth=1.12,
                loc_xyz=(0.0, by, 0.68),
                mat=m["Wood"],
                vertices=8,
                rot_euler=(0.0, math.pi / 2.0, 0.0),
                bottom_aligned=False,
            )
        )

    # Warm accent lantern beside the exit arch
    objs.append(add_box("LanternBracket", (0.04, 0.08, 0.04), (0.40, 0.56, 0.52), mat=m["Wood"]))
    objs.append(add_box("DepotLantern", (0.07, 0.07, 0.10), (0.40, 0.58, 0.42), mat=m["LanternGlow"]))

    spec = OBSTACLE_SPECS["garage"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "garage.glb"),
        asset_name="AfricaGarage",
    )


def build_boulder():
    """7. Red Laterite Boulder (chunky warm terracotta-red savanna rock)."""
    reset_scene()
    m = make_africa_materials()
    objs = []

    # Main chunky boulder sculpted from low-poly icosphere (subdivisions=2 -> 80 tris)
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=0.45)
    for v in bm.verts:
        # Subtle organic savanna rock lumpiness
        angle = math.atan2(v.co.y, v.co.x)
        lump = 1.0 + 0.12 * math.sin(angle * 3.0 + v.co.z * 2.5) + 0.08 * math.cos(v.co.x * 5.0)
        v.co.x *= 1.05 * lump
        v.co.y *= 1.15 * lump
        v.co.z *= 0.85
        if v.co.z < -0.22:
            v.co.z = -0.22  # flat grounded bottom
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    mesh = bpy.data.meshes.new("MainLaterite")
    bm.to_mesh(mesh)
    bm.free()
    main_rock = bpy.data.objects.new("MainLaterite", mesh)
    bpy.context.scene.collection.objects.link(main_rock)
    main_rock.data.materials.append(m["LateriteRock"])
    objs.append(main_rock)

    # Two smaller flanking laterite stones for silhouette richness
    objs.append(
        add_sphere_canopy(
            "SideRockA",
            radius=0.18,
            loc_xyz=(0.30, 0.22, -0.10),
            mat=m["AdobeTrim"],
            subdivisions=1,
            scale_xyz=(1.1, 0.9, 0.75),
            flat_shade=True,
        )
    )
    objs.append(
        add_sphere_canopy(
            "SideRockB",
            radius=0.14,
            loc_xyz=(-0.28, -0.24, -0.12),
            mat=m["LateriteRock"],
            subdivisions=1,
            scale_xyz=(0.95, 1.15, 0.70),
            flat_shade=True,
        )
    )

    spec = OBSTACLE_SPECS["boulder"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "boulder.glb"),
        asset_name="AfricaBoulder",
    )


def build_prop_tree():
    """8. Flat-Topped Acacia Tree (<= 600 tris)."""
    reset_scene()
    m = make_africa_materials()
    objs = []

    # Grounded base stone & root flare
    objs.append(
        add_cylinder(
            "RootBase",
            radius=0.11,
            depth=0.14,
            loc_xyz=(0.0, 0.0, 0.0),
            mat=m["Wood"],
            vertices=7,
            smooth=False,
        )
    )
    # Main slightly leaning savanna trunk
    objs.append(
        add_cylinder(
            "LowerTrunk",
            radius=0.075,
            depth=0.62,
            loc_xyz=(0.0, 0.0, 0.12),
            mat=m["Wood"],
            vertices=7,
            rot_euler=(0.06, -0.05, 0.0),
            smooth=False,
        )
    )
    # Forking upper branches supporting the wide umbrella canopy
    branch_specs = [
        ((0.0, 0.0, 0.66), (0.36, -0.26, 0.0), 0.34, 0.045),
        ((0.0, 0.0, 0.66), (-0.34, 0.28, 0.0), 0.34, 0.042),
        ((0.0, 0.0, 0.68), (0.08, 0.34, 0.0), 0.32, 0.040),
    ]
    for idx, (loc, rot, length, rad) in enumerate(branch_specs):
        objs.append(
            add_cylinder(
                f"Branch_{idx}",
                radius=rad,
                depth=length,
                loc_xyz=loc,
                mat=m["Wood"],
                vertices=6,
                rot_euler=rot,
                smooth=False,
            )
        )

    # Iconic wide flat-topped umbrella foliage canopy (overlapping flat discs)
    canopies = [
        (0.42, (0.0, 0.0, 1.06), (1.08, 1.04, 0.22)),
        (0.32, (-0.18, 0.14, 1.01), (1.02, 0.96, 0.20)),
        (0.30, (0.20, -0.12, 1.02), (0.98, 1.02, 0.20)),
        (0.24, (0.02, 0.02, 1.13), (1.05, 1.00, 0.18)),
    ]
    for idx, (rad, loc, scale) in enumerate(canopies):
        objs.append(
            add_sphere_canopy(
                f"AcaciaCanopy_{idx}",
                radius=rad,
                loc_xyz=loc,
                mat=m["SavannaFoliage"] if idx != 1 else m["Foliage"],
                subdivisions=1,
                scale_xyz=scale,
                flat_shade=True,
            )
        )

    spec = OBSTACLE_SPECS["prop_tree"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "prop_tree.glb"),
        asset_name="AfricaAcaciaTree",
    )


def build_prop_accent():
    """9. Woven Market Canopy / Lantern Post (Wood, AccentGold, LanternGlow)."""
    reset_scene()
    m = make_africa_materials()
    objs = []

    # Grounded timber base & main post
    objs.append(add_box("PostBase", (0.22, 0.22, 0.08), (0.0, 0.0, 0.0), mat=m["LateriteRock"]))
    objs.append(
        add_cylinder(
            "MainPost",
            radius=0.055,
            depth=0.84,
            loc_xyz=(0.0, 0.0, 0.08),
            mat=m["Wood"],
            vertices=8,
            smooth=False,
        )
    )

    # Angled woven market awning cap made of colorful alternating striped slats
    stripe_mats = [m["AccentGold"], m["SavannaStripe"], m["AccentGold"], m["MedicalRed"], m["AccentGold"]]
    for idx, smat in enumerate(stripe_mats):
        sx = -0.20 + idx * 0.10
        objs.append(
            add_box(
                f"AwningStripe_{idx}",
                (0.10, 0.44, 0.035),
                (sx, 0.04, 0.78),
                mat=smat,
                rot_euler=(0.24, 0.0, 0.0),
            )
        )
    # Awning support crossbars
    objs.append(add_box("AwningBeam", (0.54, 0.05, 0.05), (0.0, 0.0, 0.76), mat=m["Wood"]))

    # Lantern arm extending forward (+Y) with hanging glowing lantern
    objs.append(add_box("LanternArm", (0.05, 0.28, 0.04), (0.0, 0.14, 0.88), mat=m["Wood"]))
    objs.append(add_box("LanternCap", (0.12, 0.12, 0.03), (0.0, 0.25, 0.85), mat=m["AccentGold"]))
    objs.append(add_box("LanternBody", (0.10, 0.10, 0.13), (0.0, 0.25, 0.72), mat=m["LanternGlow"]))
    objs.append(add_box("LanternBottom", (0.11, 0.11, 0.025), (0.0, 0.25, 0.695), mat=m["AccentGold"]))

    spec = OBSTACLE_SPECS["prop_accent"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "prop_accent.glb"),
        asset_name="AfricaMarketPost",
    )


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    builders = [
        ("car", build_car),
        ("van", build_van),
        ("bus", build_bus),
        ("coach", build_coach),
        ("ambulance", build_ambulance),
        ("garage", build_garage),
        ("boulder", build_boulder),
        ("prop_tree", build_prop_tree),
        ("prop_accent", build_prop_accent),
    ]
    print("=== BUILDING AFRICA REGIONAL KIT ===")
    for name, fn in builders:
        res = fn()
        print(f"  {name:12s} -> tris={res['tris']:4d}, dims={res['dims']}, z_min={res['z_min']}")


if __name__ == "__main__":
    main()
