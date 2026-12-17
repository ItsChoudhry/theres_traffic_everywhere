"""Blender 5.3.0 generator for Middle East Regional Asset Kit ('There's Traffic Everywhere').

Generates 9 low-poly, toy-like stylized Middle Eastern GLB models into
`web/public/models/regions/middle_east/`:
  - Vehicles (<= 900 tris): car, van, bus, coach, ambulance
  - Obstacles/Props (<= 600 tris): garage, boulder, prop_tree, prop_accent

Run:
  PATH="/usr/bin:/bin" blender --background --python assets/blender/regions/middle_east.py
"""

import math
import os
import sys
import bmesh
import bpy
from mathutils import Euler, Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
BLENDER_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
REPO_ROOT = os.path.abspath(os.path.join(BLENDER_DIR, "..", ".."))
if BLENDER_DIR not in sys.path:
    sys.path.insert(0, BLENDER_DIR)

from kit_common import (  # noqa: E402
    OBSTACLE_SPECS,
    VEHICLE_SPECS,
    _link_mesh_object,
    add_beveled_box,
    add_box,
    add_cylinder,
    add_sphere_canopy,
    add_wheel_pair,
    make_canonical_materials,
    make_material,
    normalize_and_export_glb,
    render_contact_sheet,
    reset_scene,
)

OUT_DIR = os.path.join(REPO_ROOT, "web", "public", "models", "regions", "middle_east")


def _make_regional_materials():
    """Create canonical materials plus warm Middle Eastern sandstone/desert/palm materials."""
    mats = make_canonical_materials()
    mats["Sandstone"] = make_material("Sandstone", (0.93, 0.84, 0.67), roughness=0.78)
    mats["SandstoneTrim"] = make_material("SandstoneTrim", (0.98, 0.91, 0.77), roughness=0.68)
    mats["SandstoneDark"] = make_material("SandstoneDark", (0.74, 0.61, 0.44), roughness=0.82)
    mats["VoidDark"] = make_material("VoidDark", (0.07, 0.06, 0.08), roughness=0.92)
    mats["OchreRock"] = make_material("OchreRock", (0.85, 0.66, 0.42), roughness=0.84)
    mats["OchreRockLight"] = make_material("OchreRockLight", (0.92, 0.76, 0.52), roughness=0.80)
    mats["PalmBark"] = make_material("PalmBark", (0.52, 0.36, 0.22), roughness=0.76)
    mats["EmeraldPalm"] = make_material("EmeraldPalm", (0.18, 0.64, 0.32), roughness=0.58)
    mats["EmeraldPalmLight"] = make_material("EmeraldPalmLight", (0.28, 0.74, 0.38), roughness=0.54)
    return mats


def _add_wedge_box(name, size_xyz, loc_xyz, mat, front_z_scale=0.65, front_x_scale=0.92, smooth=False):
    """Add a box whose +Y (front) face tapers down in Z and X for sleek hoods/noses."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    sx, sy, sz = size_xyz
    for v in bm.verts:
        is_front = v.co.y > 0.0
        is_top = v.co.z > 0.0
        v.co.x *= sx * (front_x_scale if is_front else 1.0)
        v.co.y *= sy
        z_norm = v.co.z + 0.5  # 0 at bottom, 1 at top
        if is_front and is_top:
            z_norm *= front_z_scale
        v.co.z = z_norm * sz
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _link_mesh_object(name, bm, mat=mat, loc_xyz=loc_xyz, smooth=smooth)


def _add_cross_emblem(name, arm_len, arm_thick, depth, loc_xyz, mat, rot_euler=(0.0, 0.0, 0.0)):
    """Add a crisp 2-box medical cross emblem."""
    objs = [
        add_box(f"{name}_H", (arm_len, arm_thick, depth), loc_xyz, mat=mat, rot_euler=rot_euler),
        add_box(f"{name}_V", (arm_thick, arm_len, depth), loc_xyz, mat=mat, rot_euler=rot_euler),
    ]
    return objs


def _add_spare_tire(name, loc_xyz, radius, width, tire_mat, rim_mat, segs=10):
    """Add a vertically-mounted rear spare tire (facing -Y/+Y) with chrome hub."""
    tire = add_cylinder(
        f"{name}_Tire",
        radius=radius,
        depth=width,
        loc_xyz=loc_xyz,
        mat=tire_mat,
        vertices=segs,
        rot_euler=(math.pi / 2.0, 0.0, 0.0),
        smooth=True,
        bottom_aligned=False,
    )
    rim = add_cylinder(
        f"{name}_Rim",
        radius=radius * 0.52,
        depth=width * 1.08,
        loc_xyz=loc_xyz,
        mat=rim_mat,
        vertices=max(6, segs - 2),
        rot_euler=(math.pi / 2.0, 0.0, 0.0),
        smooth=True,
        bottom_aligned=False,
    )
    return [tire, rim]


def build_car(mats):
    """1. Open-Rollbar Desert Jeep / Dune 4x4 (8 seats, 2c)."""
    reset_scene()
    mats = _make_regional_materials()
    spec = VEHICLE_SPECS["car"]
    objs = []

    # Lifted off-road chassis & skid plates
    objs.append(add_box("Chassis", (0.64, 1.56, 0.12), (0.0, 0.02, 0.12), mat=mats["DarkTrim"]))
    # Rugged front & rear bumpers
    objs.append(add_box("FrontBumper", (0.76, 0.10, 0.10), (0.0, 0.84, 0.16), mat=mats["DarkTrim"]))
    objs.append(add_box("RearBumper", (0.74, 0.08, 0.10), (0.0, -0.78, 0.16), mat=mats["DarkTrim"]))

    # Wide Chrome Front Bull-Bar (unmistakable from overhead)
    objs.append(add_box("BullBarTop", (0.62, 0.05, 0.045), (0.0, 0.89, 0.34), mat=mats["Chrome"]))
    objs.append(add_box("BullBarMid", (0.58, 0.04, 0.035), (0.0, 0.89, 0.26), mat=mats["Chrome"]))
    for side in (-1.0, 1.0):
        objs.append(add_box(f"BullBarPost_{side}", (0.045, 0.05, 0.18), (side * 0.28, 0.89, 0.18), mat=mats["Chrome"]))

    # Jeep lower body tub (narrower than wheel track so chunky off-road tires protrude)
    objs.append(
        add_beveled_box(
            "BodyTub",
            (0.68, 1.52, 0.26),
            (0.0, 0.0, 0.20),
            mat=mats["BodyPaint"],
            bevel_width=0.02,
            segments=1,
            top_taper=(0.97, 0.98),
        )
    )

    # Flat boxy louvered Jeep hood (+Y)
    objs.append(
        add_beveled_box(
            "JeepHood",
            (0.64, 0.56, 0.12),
            (0.0, 0.48, 0.40),
            mat=mats["BodyPaint"],
            bevel_width=0.015,
            segments=1,
            top_taper=(0.94, 0.96),
        )
    )
    # Dark hood louver vents (bold overhead detail)
    for ly in (0.40, 0.52):
        objs.append(add_box(f"HoodLouver_{ly}", (0.40, 0.05, 0.025), (0.0, ly, 0.51), mat=mats["DarkTrim"]))

    # Squared off-road fender flares over the 4 protruding tires
    for sy in (0.50, -0.46):
        for sx in (-0.39, 0.39):
            objs.append(add_box(f"FenderFlare_{sx}_{sy}", (0.14, 0.38, 0.07), (sx, sy, 0.33), mat=mats["DarkTrim"]))

    # Open-air cabin interior tub & upright windshield
    objs.append(add_box("CabinFloor", (0.56, 0.84, 0.05), (0.0, -0.22, 0.42), mat=mats["DarkTrim"]))
    objs.append(add_box("WindshieldFrame", (0.62, 0.06, 0.26), (0.0, 0.20, 0.47), mat=mats["BodyPaint"], rot_euler=(0.18, 0.0, 0.0)))
    objs.append(add_box("Windshield", (0.54, 0.07, 0.20), (0.0, 0.205, 0.49), mat=mats["Glass"], rot_euler=(0.18, 0.0, 0.0)))
    # Side & rear body tub rails
    for side in (-1.0, 1.0):
        objs.append(add_box(f"SideTubWall_{side}", (0.06, 0.86, 0.14), (side * 0.31, -0.26, 0.42), mat=mats["BodyPaint"]))
    objs.append(add_box("RearTailgate", (0.62, 0.07, 0.18), (0.0, -0.71, 0.40), mat=mats["BodyPaint"]))

    # Exposed DarkTrim Roll-Cage framing a flat BodyPaint canopy roof for the directional arrow
    for side in (-1.0, 1.0):
        # Top longitudinal rollbar
        objs.append(add_box(f"RollTop_{side}", (0.055, 0.94, 0.055), (side * 0.31, -0.23, 0.69), mat=mats["DarkTrim"]))
        # B-pillar & C-pillar rollbar uprights
        objs.append(add_box(f"RollMid_{side}", (0.05, 0.05, 0.24), (side * 0.31, -0.18, 0.47), mat=mats["DarkTrim"]))
        objs.append(add_box(f"RollRear_{side}", (0.05, 0.05, 0.26), (side * 0.31, -0.66, 0.46), mat=mats["DarkTrim"]))
    # Rear cross rollbar
    objs.append(add_box("RollRearCross", (0.64, 0.055, 0.055), (0.0, -0.66, 0.69), mat=mats["DarkTrim"]))
    # Clean flat canopy roof panel inside the roll-cage for arrow placement
    objs.append(add_box("CanopyRoof", (0.56, 0.84, 0.045), (0.0, -0.22, 0.685), mat=mats["BodyPaint"]))

    # Iconic Jeep vertical grille & headlights
    objs.append(add_box("JeepGrille", (0.46, 0.04, 0.14), (0.0, 0.79, 0.30), mat=mats["Chrome"]))
    for gx in (-0.14, -0.07, 0.0, 0.07, 0.14):
        objs.append(add_box(f"GrilleSlot_{gx}", (0.03, 0.05, 0.10), (gx, 0.795, 0.32), mat=mats["DarkTrim"]))
    for side in (-1.0, 1.0):
        objs.append(add_box(f"Headlight_{side}", (0.10, 0.05, 0.09), (side * 0.28, 0.79, 0.33), mat=mats["Headlight"]))
        objs.append(add_box(f"Taillight_{side}", (0.09, 0.05, 0.10), (side * 0.28, -0.76, 0.32), mat=mats["Taillight"]))

    # Chunky black spare tire mounted prominently on the rear tailgate
    objs.extend(_add_spare_tire("RearSpare", (0.0, -0.82, 0.41), radius=0.17, width=0.12, tire_mat=mats["Rubber"], rim_mat=mats["Chrome"], segs=10))

    # 4 chunky wide protruding desert off-road wheels
    objs.extend(add_wheel_pair(0.50, 0.40, 0.18, 0.14, mats["Rubber"], mats["Chrome"], "FrontWheel", segs=10))
    objs.extend(add_wheel_pair(-0.46, 0.40, 0.18, 0.14, mats["Rubber"], mats["Chrome"], "RearWheel", segs=10))

    return normalize_and_export_glb(
        objs, spec["nativeW"], spec["nativeH"], spec["nativeL"], os.path.join(OUT_DIR, "car.glb"), asset_name="MiddleEast_Car"
    )


def build_van(mats):
    """2. Desert Safari 4x4 Expedition Van (16 seats, 3c)."""
    reset_scene()
    mats = _make_regional_materials()
    spec = VEHICLE_SPECS["van"]
    objs = []

    # Lifted rugged 4x4 chassis & skid bumpers
    objs.append(add_box("Chassis", (0.78, 2.16, 0.14), (0.0, 0.0, 0.11), mat=mats["DarkTrim"]))
    objs.append(add_box("FrontBumper", (0.82, 0.10, 0.10), (0.0, 1.12, 0.15), mat=mats["DarkTrim"]))
    objs.append(add_box("RearBumper", (0.82, 0.08, 0.10), (0.0, -1.10, 0.15), mat=mats["DarkTrim"]))

    # Prominent Chrome front bull-bar
    objs.append(add_box("BullBarTop", (0.68, 0.05, 0.045), (0.0, 1.17, 0.34), mat=mats["Chrome"]))
    for side in (-1.0, 1.0):
        objs.append(add_box(f"BullBarPost_{side}", (0.045, 0.05, 0.18), (side * 0.28, 1.17, 0.18), mat=mats["Chrome"]))

    # Main boxy expedition body (clean flat center roof for arrow)
    objs.append(
        add_beveled_box(
            "BodyMain",
            (0.80, 1.66, 0.54),
            (0.0, -0.22, 0.19),
            mat=mats["BodyPaint"],
            bevel_width=0.022,
            segments=1,
            top_taper=(0.95, 0.97),
        )
    )
    # Rugged 4x4 expedition hood
    objs.append(
        add_beveled_box(
            "ExpeditionHood",
            (0.76, 0.54, 0.26),
            (0.0, 0.84, 0.19),
            mat=mats["BodyPaint"],
            bevel_width=0.02,
            segments=1,
            top_taper=(0.94, 0.94),
        )
    )
    objs.append(add_box("HoodVent", (0.42, 0.12, 0.025), (0.0, 0.86, 0.445), mat=mats["DarkTrim"]))

    # Chunky 4x4 wheel arch flares
    for sy in (0.72, -0.68):
        for sx in (-0.40, 0.40):
            objs.append(add_box(f"FenderFlare_{sx}_{sy}", (0.10, 0.38, 0.08), (sx, sy, 0.32), mat=mats["DarkTrim"]))

    # Upright-slanted expedition windshield & side windows
    objs.append(add_box("Windshield", (0.68, 0.24, 0.26), (0.0, 0.58, 0.48), mat=mats["Glass"], rot_euler=(0.35, 0.0, 0.0)))
    for side in (-1.0, 1.0):
        objs.append(add_box(f"SideGlass_{side}", (0.04, 1.38, 0.20), (side * 0.39, -0.22, 0.47), mat=mats["Glass"]))
        objs.append(add_box(f"GoldStripe_{side}", (0.03, 1.98, 0.045), (side * 0.40, -0.02, 0.33), mat=mats["AccentGold"]))
    objs.append(add_box("RearGlass", (0.62, 0.04, 0.18), (0.0, -1.04, 0.47), mat=mats["Glass"]))

    # Bold Chrome & AccentGold roof-edge safari rack rails (leaving center roof clean for arrow)
    for side in (-1.0, 1.0):
        objs.append(add_box(f"SafariRail_{side}", (0.055, 1.48, 0.055), (side * 0.34, -0.22, 0.72), mat=mats["Chrome"]))
        for py in (0.42, -0.22, -0.86):
            objs.append(add_box(f"SafariFoot_{side}_{py}", (0.04, 0.06, 0.05), (side * 0.34, py, 0.69), mat=mats["AccentGold"]))
    objs.append(add_box("SafariBarFront", (0.68, 0.05, 0.045), (0.0, 0.48, 0.725), mat=mats["AccentGold"]))
    objs.append(add_box("SafariBarRear", (0.68, 0.05, 0.045), (0.0, -0.92, 0.725), mat=mats["AccentGold"]))

    # Chrome grille, headlights, taillights
    objs.append(add_box("ChromeGrille", (0.56, 0.04, 0.13), (0.0, 1.11, 0.28), mat=mats["Chrome"]))
    for side in (-1.0, 1.0):
        objs.append(add_box(f"Headlight_{side}", (0.13, 0.05, 0.08), (side * 0.28, 1.11, 0.31), mat=mats["Headlight"]))
        objs.append(add_box(f"Taillight_{side}", (0.12, 0.05, 0.10), (side * 0.31, -1.06, 0.28), mat=mats["Taillight"]))

    # Rear-mounted spare tire on tailgate
    objs.extend(_add_spare_tire("RearSpare", (0.0, -1.12, 0.42), radius=0.17, width=0.12, tire_mat=mats["Rubber"], rim_mat=mats["Chrome"], segs=10))

    # 4 chunky 4x4 wheels
    objs.extend(add_wheel_pair(0.72, 0.39, 0.18, 0.13, mats["Rubber"], mats["Chrome"], "FrontWheel", segs=10))
    objs.extend(add_wheel_pair(-0.68, 0.39, 0.18, 0.13, mats["Rubber"], mats["Chrome"], "RearWheel", segs=10))

    return normalize_and_export_glb(
        objs, spec["nativeW"], spec["nativeH"], spec["nativeL"], os.path.join(OUT_DIR, "van.glb"), asset_name="MiddleEast_Van"
    )


def build_bus(mats):
    """3. Gold-Trimmed Arabian Intercity Coach (24 seats, 3c)."""
    reset_scene()
    mats = _make_regional_materials()
    spec = VEHICLE_SPECS["bus"]
    objs = []

    # Lower skirt & bumpers
    objs.append(add_box("Chassis", (0.88, 2.74, 0.14), (0.0, 0.0, 0.10), mat=mats["DarkTrim"]))
    # Main coach body (clean center roof for arrow)
    objs.append(
        add_beveled_box(
            "BodyMain",
            (0.90, 2.66, 0.64),
            (0.0, -0.04, 0.16),
            mat=mats["BodyPaint"],
            bevel_width=0.03,
            segments=1,
            top_taper=(0.95, 0.96),
        )
    )
    # Sleek curved aerodynamic nose (+Y)
    objs.append(
        _add_wedge_box(
            "AeroNose",
            (0.86, 0.42, 0.56),
            (0.0, 1.24, 0.16),
            mat=mats["BodyPaint"],
            front_z_scale=0.62,
            front_x_scale=0.90,
            smooth=True,
        )
    )
    # Bold AccentGold twin roof trim strips flanking clean BodyPaint center roof
    for side in (-1.0, 1.0):
        objs.append(add_box(f"RoofGoldStrip_{side}", (0.09, 2.42, 0.04), (side * 0.35, -0.06, 0.785), mat=mats["AccentGold"]))
    objs.append(add_box("RoofGoldCrown", (0.78, 0.10, 0.04), (0.0, 1.12, 0.785), mat=mats["AccentGold"]))

    # Dark panoramic tinted front windshield, side glass bands & rear glass
    objs.append(add_box("Windshield", (0.76, 0.18, 0.34), (0.0, 1.28, 0.46), mat=mats["Glass"], rot_euler=(0.34, 0.0, 0.0)))
    for side in (-1.0, 1.0):
        objs.append(add_box(f"SideGlass_{side}", (0.04, 2.34, 0.26), (side * 0.44, -0.04, 0.50), mat=mats["Glass"]))
        objs.append(add_box(f"GoldBelt_{side}", (0.035, 2.56, 0.045), (side * 0.45, -0.02, 0.33), mat=mats["AccentGold"]))
    objs.append(add_box("RearGlass", (0.72, 0.04, 0.24), (0.0, -1.36, 0.50), mat=mats["Glass"]))

    # Chrome grille bar, headlights, taillights
    objs.append(add_box("FrontGrille", (0.64, 0.04, 0.09), (0.0, 1.44, 0.21), mat=mats["Chrome"]))
    for side in (-1.0, 1.0):
        objs.append(add_box(f"Headlight_{side}", (0.14, 0.04, 0.07), (side * 0.32, 1.44, 0.24), mat=mats["Headlight"]))
        objs.append(add_box(f"Taillight_{side}", (0.14, 0.04, 0.09), (side * 0.33, -1.37, 0.25), mat=mats["Taillight"]))

    # 4 wheels
    objs.extend(add_wheel_pair(0.86, 0.42, 0.17, 0.12, mats["Rubber"], mats["Chrome"], "FrontWheel", segs=10))
    objs.extend(add_wheel_pair(-0.88, 0.42, 0.17, 0.12, mats["Rubber"], mats["Chrome"], "RearWheel", segs=10))

    return normalize_and_export_glb(
        objs, spec["nativeW"], spec["nativeH"], spec["nativeL"], os.path.join(OUT_DIR, "bus.glb"), asset_name="MiddleEast_Bus"
    )


def build_coach(mats):
    """4. Luxury Panoramic Desert Tour Double-Decker (40 seats, 4c, 6 wheels)."""
    reset_scene()
    mats = _make_regional_materials()
    spec = VEHICLE_SPECS["coach"]
    objs = []

    # Lower chassis skirt
    objs.append(add_box("Chassis", (0.86, 3.66, 0.14), (0.0, 0.0, 0.10), mat=mats["DarkTrim"]))
    # Lower deck hull
    objs.append(
        add_beveled_box(
            "LowerDeck",
            (0.88, 3.64, 0.44),
            (0.0, 0.0, 0.16),
            mat=mats["BodyPaint"],
            bevel_width=0.025,
            segments=1,
            top_taper=(0.98, 0.98),
        )
    )
    # Gold luxury deck divider trim
    objs.append(add_box("GoldDivider", (0.90, 3.62, 0.05), (0.0, 0.0, 0.57), mat=mats["AccentGold"]))

    # Upper deck hull (clean center roof strip for directional arrow)
    objs.append(
        add_beveled_box(
            "UpperDeck",
            (0.86, 3.58, 0.42),
            (0.0, -0.02, 0.61),
            mat=mats["BodyPaint"],
            bevel_width=0.025,
            segments=1,
            top_taper=(0.94, 0.96),
        )
    )

    # Wide upper Glass skylights along the roof edges + AccentGold crown trim around perimeter
    for side in (-1.0, 1.0):
        objs.append(add_box(f"RoofSkylight_{side}", (0.15, 3.10, 0.03), (side * 0.28, -0.02, 1.02), mat=mats["Glass"]))
        objs.append(add_box(f"RoofGoldCrown_{side}", (0.055, 3.44, 0.045), (side * 0.39, -0.02, 1.025), mat=mats["AccentGold"]))
    objs.append(add_box("RoofGoldFront", (0.82, 0.08, 0.045), (0.0, 1.68, 1.025), mat=mats["AccentGold"]))
    objs.append(add_box("RoofGoldRear", (0.82, 0.08, 0.045), (0.0, -1.72, 1.025), mat=mats["AccentGold"]))

    # Lower deck windows & front windshield
    objs.append(add_box("LowerFrontGlass", (0.74, 0.05, 0.24), (0.0, 1.82, 0.38), mat=mats["Glass"]))
    for side in (-1.0, 1.0):
        objs.append(add_box(f"LowerSideGlass_{side}", (0.04, 3.12, 0.20), (side * 0.43, -0.04, 0.40), mat=mats["Glass"]))

    # Wide wraparound upper panoramic glass
    objs.append(add_box("UpperFrontGlass", (0.76, 0.05, 0.26), (0.0, 1.77, 0.78), mat=mats["Glass"], rot_euler=(0.08, 0.0, 0.0)))
    objs.append(add_box("UpperRearGlass", (0.72, 0.05, 0.22), (0.0, -1.80, 0.78), mat=mats["Glass"]))
    for side in (-1.0, 1.0):
        objs.append(add_box(f"UpperSideGlass_{side}", (0.04, 3.24, 0.24), (side * 0.42, -0.02, 0.78), mat=mats["Glass"]))

    # Front chrome grille, headlights, taillights
    objs.append(add_box("FrontGrille", (0.62, 0.04, 0.09), (0.0, 1.83, 0.22), mat=mats["Chrome"]))
    for side in (-1.0, 1.0):
        objs.append(add_box(f"Headlight_{side}", (0.13, 0.04, 0.07), (side * 0.32, 1.83, 0.23), mat=mats["Headlight"]))
        objs.append(add_box(f"Taillight_{side}", (0.13, 0.04, 0.09), (side * 0.32, -1.83, 0.25), mat=mats["Taillight"]))

    # 6 wheels (1 front axle + 2 rear tandem axles)
    objs.extend(add_wheel_pair(1.24, 0.41, 0.17, 0.11, mats["Rubber"], mats["Chrome"], "FrontWheel", segs=10))
    objs.extend(add_wheel_pair(-0.88, 0.41, 0.17, 0.11, mats["Rubber"], mats["Chrome"], "MidRearWheel", segs=10))
    objs.extend(add_wheel_pair(-1.32, 0.41, 0.17, 0.11, mats["Rubber"], mats["Chrome"], "BackRearWheel", segs=10))

    return normalize_and_export_glb(
        objs, spec["nativeW"], spec["nativeH"], spec["nativeL"], os.path.join(OUT_DIR, "coach.glb"), asset_name="MiddleEast_Coach"
    )


def build_ambulance(mats):
    """5. Desert 4x4 EMS Rescue Cruiser (8 seats, 2c)."""
    reset_scene()
    mats = _make_regional_materials()
    spec = VEHICLE_SPECS["ambulance"]
    objs = []

    # Lifted rugged 4x4 chassis & skid bumpers
    objs.append(add_box("Chassis", (0.78, 1.76, 0.14), (0.0, 0.0, 0.14), mat=mats["DarkTrim"]))
    objs.append(add_box("FrontBumper", (0.80, 0.09, 0.10), (0.0, 0.90, 0.19), mat=mats["DarkTrim"]))
    # Chrome Front Bull-Bar
    objs.append(add_box("BullBarTop", (0.68, 0.05, 0.045), (0.0, 0.94, 0.36), mat=mats["Chrome"]))
    for side in (-1.0, 1.0):
        objs.append(add_box(f"BullBarPost_{side}", (0.045, 0.05, 0.16), (side * 0.28, 0.94, 0.22), mat=mats["Chrome"]))

    # Main lifted SUV/EMS hull (`BodyPaint` required for squad tinting)
    objs.append(
        add_beveled_box(
            "BodyMain",
            (0.80, 1.72, 0.30),
            (0.0, -0.02, 0.24),
            mat=mats["BodyPaint"],
            bevel_width=0.022,
            segments=1,
            top_taper=(0.95, 0.96),
        )
    )
    # Upper EMS cabin
    objs.append(
        add_beveled_box(
            "Cabin",
            (0.76, 1.22, 0.26),
            (0.0, -0.22, 0.50),
            mat=mats["BodyPaint"],
            bevel_width=0.02,
            segments=1,
            top_taper=(0.92, 0.92),
        )
    )
    # Bold MedicalRed side stripes & side windows
    for side in (-1.0, 1.0):
        objs.append(add_box(f"RedStripe_{side}", (0.03, 1.54, 0.09), (side * 0.40, -0.02, 0.36), mat=mats["MedicalRed"]))
        objs.append(add_box(f"SideGlass_{side}", (0.04, 0.90, 0.16), (side * 0.37, -0.20, 0.58), mat=mats["Glass"]))

    # Front windshield & rear window
    objs.append(add_box("Windshield", (0.66, 0.20, 0.20), (0.0, 0.38, 0.56), mat=mats["Glass"], rot_euler=(0.40, 0.0, 0.0)))
    objs.append(add_box("RearGlass", (0.60, 0.04, 0.18), (0.0, -0.82, 0.58), mat=mats["Glass"]))

    # MedicalRed crosses on crisp MedicalWhite emblem pads (hood + roof)
    objs.append(add_box("HoodPad", (0.32, 0.30, 0.02), (0.0, 0.64, 0.515), mat=mats["MedicalWhite"]))
    objs.append(add_box("RoofPad", (0.36, 0.36, 0.02), (0.0, -0.28, 0.755), mat=mats["MedicalWhite"]))
    objs.extend(_add_cross_emblem("HoodCross", 0.26, 0.08, 0.03, (0.0, 0.64, 0.525), mats["MedicalRed"]))
    objs.extend(_add_cross_emblem("RoofCross", 0.30, 0.09, 0.03, (0.0, -0.28, 0.765), mats["MedicalRed"]))

    # Roof emergency lightbar (positioned forward on brow so roof cross & arrow stay clear)
    objs.append(add_box("LightbarBase", (0.58, 0.14, 0.04), (0.0, 0.20, 0.76), mat=mats["DarkTrim"]))
    objs.append(add_box("LightbarCenter", (0.18, 0.13, 0.06), (0.0, 0.20, 0.78), mat=mats["Headlight"]))
    for side in (-1.0, 1.0):
        objs.append(add_box(f"LightbarRed_{side}", (0.18, 0.13, 0.06), (side * 0.19, 0.20, 0.78), mat=mats["MedicalRed"]))

    # Headlights & taillights
    for side in (-1.0, 1.0):
        objs.append(add_box(f"Headlight_{side}", (0.14, 0.05, 0.08), (side * 0.29, 0.86, 0.34), mat=mats["Headlight"]))
        objs.append(add_box(f"Taillight_{side}", (0.14, 0.05, 0.09), (side * 0.29, -0.88, 0.34), mat=mats["Taillight"]))

    # Rear spare wheel on tailgate
    objs.extend(_add_spare_tire("RearSpare", (0.0, -0.92, 0.42), radius=0.16, width=0.11, tire_mat=mats["Rubber"], rim_mat=mats["Chrome"], segs=10))

    # 4 chunky lifted 4x4 wheels
    objs.extend(add_wheel_pair(0.54, 0.40, 0.18, 0.13, mats["Rubber"], mats["Chrome"], "FrontWheel", segs=10))
    objs.extend(add_wheel_pair(-0.54, 0.40, 0.18, 0.13, mats["Rubber"], mats["Chrome"], "RearWheel", segs=10))

    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "ambulance.glb"),
        asset_name="MiddleEast_Ambulance",
    )


def build_garage(mats):
    """6. Vaulted Sandstone Souk Arch Garage (exit mouth facing +Y)."""
    reset_scene()
    mats = _make_regional_materials()
    spec = OBSTACLE_SPECS["garage"]
    objs = []

    # Grounded sandstone plinth
    objs.append(add_box("Plinth", (1.02, 1.14, 0.08), (0.0, 0.0, 0.0), mat=mats["SandstoneDark"]))
    # Side walls & back wall framing the deep dark exit mouth facing +Y
    for side in (-1.0, 1.0):
        objs.append(add_box(f"SideWall_{side}", (0.20, 1.08, 0.64), (side * 0.39, 0.0, 0.08), mat=mats["Sandstone"]))
        # Front pilaster framing the arch
        objs.append(add_box(f"Pilaster_{side}", (0.22, 0.16, 0.68), (side * 0.38, 0.48, 0.08), mat=mats["SandstoneTrim"]))
        # Flanking brass lantern sconces
        objs.append(add_box(f"Sconce_{side}", (0.07, 0.07, 0.12), (side * 0.40, 0.56, 0.42), mat=mats["LanternGlow"]))
        objs.append(add_box(f"SconceCap_{side}", (0.09, 0.09, 0.04), (side * 0.40, 0.56, 0.54), mat=mats["AccentGold"]))

    objs.append(add_box("BackWall", (0.98, 0.18, 0.64), (0.0, -0.45, 0.08), mat=mats["Sandstone"]))
    # Dark interior void inside the arch
    objs.append(add_box("ArchVoid", (0.58, 0.78, 0.56), (0.0, 0.06, 0.08), mat=mats["VoidDark"]))

    # Pointed Islamic arch lintel & upper roof block
    objs.append(add_box("UpperHeader", (1.00, 1.10, 0.14), (0.0, 0.0, 0.64), mat=mats["Sandstone"]))
    objs.append(
        _add_wedge_box(
            "PointedArchPeak",
            (0.64, 0.18, 0.16),
            (0.0, 0.48, 0.58),
            mat=mats["SandstoneTrim"],
            front_z_scale=1.0,
            front_x_scale=1.0,
        )
    )
    # Gold geometric roof trim & stepped crenellations
    objs.append(add_box("GoldCornice", (1.02, 1.12, 0.05), (0.0, 0.0, 0.77), mat=mats["AccentGold"]))
    for i in range(-1, 2):
        objs.append(add_box(f"MerlonFront_{i}", (0.18, 0.12, 0.06), (i * 0.34, 0.48, 0.81), mat=mats["SandstoneTrim"]))
        objs.append(add_box(f"MerlonBack_{i}", (0.18, 0.12, 0.06), (i * 0.34, -0.48, 0.81), mat=mats["SandstoneTrim"]))

    return normalize_and_export_glb(
        objs, spec["nativeW"], spec["nativeH"], spec["nativeL"], os.path.join(OUT_DIR, "garage.glb"), asset_name="MiddleEast_Garage"
    )


def build_boulder(mats):
    """7. Desert Sandstone Monolith Boulder (chunky layered sunlit tan/ochre rock)."""
    reset_scene()
    mats = _make_regional_materials()
    spec = OBSTACLE_SPECS["boulder"]
    objs = []

    # Main chunky round boulder core (80 tris)
    objs.append(
        add_sphere_canopy(
            "MainRock", radius=0.42, loc_xyz=(0.0, 0.0, 0.28), mat=mats["OchreRock"], subdivisions=1, scale_xyz=(1.0, 1.12, 0.78)
        )
    )
    # Upper sunlit strata cap (80 tris)
    objs.append(
        add_sphere_canopy(
            "UpperCap", radius=0.28, loc_xyz=(-0.05, 0.04, 0.44), mat=mats["OchreRockLight"], subdivisions=1, scale_xyz=(1.05, 1.0, 0.65)
        )
    )
    # Side buttress rock (80 tris)
    objs.append(
        add_sphere_canopy(
            "SideRock", radius=0.25, loc_xyz=(0.20, -0.14, 0.20), mat=mats["SandstoneDark"], subdivisions=1, scale_xyz=(0.95, 1.05, 0.80)
        )
    )

    return normalize_and_export_glb(
        objs, spec["nativeW"], spec["nativeH"], spec["nativeL"], os.path.join(OUT_DIR, "boulder.glb"), asset_name="MiddleEast_Boulder"
    )


def _add_palm_frond(name, angle_rad, length, droop, base_loc, mat):
    """Create a stylized 3-segment arched low-poly palm frond."""
    bm = bmesh.new()
    # 4 cross-section stations along the frond
    stations = [
        (0.0, 0.03, 0.0),
        (length * 0.35, 0.11, 0.06),
        (length * 0.72, 0.09, -droop * 0.35),
        (length, 0.01, -droop),
    ]
    rings = []
    for dist, half_w, dz in stations:
        v_left = bm.verts.new((-half_w, dist, dz))
        v_mid = bm.verts.new((0.0, dist, dz + 0.025))
        v_right = bm.verts.new((half_w, dist, dz))
        rings.append((v_left, v_mid, v_right))

    for i in range(len(rings) - 1):
        a0, a1, a2 = rings[i]
        b0, b1, b2 = rings[i + 1]
        bm.faces.new((a0, a1, b1, b0))
        bm.faces.new((a1, a2, b2, b1))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _link_mesh_object(name, bm, mat=mat, loc_xyz=base_loc, rot_euler=(0.0, 0.0, angle_rad), smooth=False)


def build_prop_tree(mats):
    """8. Date Palm Tree (curved ringed trunk + radiating emerald fronds)."""
    reset_scene()
    mats = _make_regional_materials()
    spec = OBSTACLE_SPECS["prop_tree"]
    objs = []

    # Curved ringed palm trunk (6 stacked segments)
    seg_count = 6
    cur_x, cur_y, cur_z = 0.0, 0.0, 0.0
    seg_h = 0.175
    for i in range(seg_count):
        t = i / (seg_count - 1)
        r = 0.11 * (1.0 - 0.35 * t)
        lean_x = 0.035 * math.sin(t * math.pi * 0.85)
        tilt_y = -0.14 * (1.0 - t * 0.4)
        objs.append(
            add_cylinder(
                f"TrunkSeg_{i}",
                radius=r,
                depth=seg_h * 1.12,
                loc_xyz=(cur_x, cur_y, cur_z),
                mat=mats["PalmBark"],
                vertices=7,
                rot_euler=(0.0, tilt_y, 0.0),
                smooth=False,
                bottom_aligned=True,
            )
        )
        cur_x += lean_x
        cur_z += seg_h * 0.92

    crown_loc = (cur_x, cur_y, cur_z)
    # Date cluster spheres under crown
    for i in range(3):
        ang = i * (2.0 * math.pi / 3.0)
        objs.append(
            add_sphere_canopy(
                f"DateCluster_{i}",
                radius=0.06,
                loc_xyz=(crown_loc[0] + math.cos(ang) * 0.07, crown_loc[1] + math.sin(ang) * 0.07, crown_loc[2] - 0.04),
                mat=mats["AccentGold"],
                subdivisions=1,
            )
        )

    # 8 radiating palm fronds (2 tiers)
    for i in range(8):
        ang = i * (2.0 * math.pi / 8.0)
        frond_mat = mats["EmeraldPalm"] if i % 2 == 0 else mats["EmeraldPalmLight"]
        objs.append(_add_palm_frond(f"Frond_{i}", ang, length=0.48, droop=0.22 if i % 2 == 0 else 0.14, base_loc=crown_loc, mat=frond_mat))

    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "prop_tree.glb"),
        preserve_aspect_fit=True,
        asset_name="MiddleEast_DatePalm",
    )


def build_prop_accent(mats):
    """9. Brass Souk Lantern Post (sandstone pedestal + ornate brass filigree lantern)."""
    reset_scene()
    mats = _make_regional_materials()
    spec = OBSTACLE_SPECS["prop_accent"]
    objs = []

    # Stepped sandstone pedestal
    objs.append(add_box("BaseStep1", (0.58, 0.58, 0.10), (0.0, 0.0, 0.0), mat=mats["SandstoneDark"]))
    objs.append(add_box("BaseStep2", (0.44, 0.44, 0.12), (0.0, 0.0, 0.10), mat=mats["Sandstone"]))
    objs.append(add_cylinder("PedestalShaft", radius=0.14, depth=0.24, loc_xyz=(0.0, 0.0, 0.22), mat=mats["SandstoneTrim"], vertices=8))

    # Brass collar & lantern base
    objs.append(add_cylinder("BrassCollar", radius=0.16, depth=0.05, loc_xyz=(0.0, 0.0, 0.46), mat=mats["AccentGold"], vertices=8))
    # Glowing lantern core
    objs.append(add_cylinder("LanternCore", radius=0.11, depth=0.22, loc_xyz=(0.0, 0.0, 0.51), mat=mats["LanternGlow"], vertices=6))
    # 4 brass corner filigree struts
    for sx in (-0.11, 0.11):
        for sy in (-0.11, 0.11):
            objs.append(add_box(f"Strut_{sx}_{sy}", (0.03, 0.03, 0.24), (sx, sy, 0.50), mat=mats["AccentGold"]))

    # Ornate brass dome & finial
    objs.append(add_cylinder("DomeBase", radius=0.17, depth=0.05, loc_xyz=(0.0, 0.0, 0.73), mat=mats["AccentGold"], vertices=8))
    objs.append(
        add_sphere_canopy("BrassDome", radius=0.13, loc_xyz=(0.0, 0.0, 0.80), mat=mats["AccentGold"], subdivisions=1, scale_xyz=(1.0, 1.0, 1.15))
    )
    objs.append(add_cylinder("Finial", radius=0.025, depth=0.09, loc_xyz=(0.0, 0.0, 0.88), mat=mats["AccentGold"], vertices=6))

    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "prop_accent.glb"),
        preserve_aspect_fit=True,
        asset_name="MiddleEast_LanternPost",
    )


def main():
    mats = _make_regional_materials()
    results = {
        "car": build_car(mats),
        "van": build_van(mats),
        "bus": build_bus(mats),
        "coach": build_coach(mats),
        "ambulance": build_ambulance(mats),
        "garage": build_garage(mats),
        "boulder": build_boulder(mats),
        "prop_tree": build_prop_tree(mats),
        "prop_accent": build_prop_accent(mats),
    }
    print("=== MIDDLE EAST KIT EXPORT SUMMARY ===")
    for name, info in results.items():
        print(f"  {name:12s} | tris={info['tris']:4d} | dims={info['dims']} | z_min={info['z_min']}")


if __name__ == "__main__":
    main()
