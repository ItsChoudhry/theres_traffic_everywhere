"""Blender 5.3.0 generator for the South Asia regional asset kit.

Generates all 9 regional `.glb` assets in `web/public/models/regions/south_asia/`:
- Vehicles: car (Auto-Rickshaw/Tuk-Tuk), van (Classic Rounded Sedan), bus (Ornate Painted Bus),
  coach (Festive Highway Double-Decker), ambulance (Regional Clinic EMS Van)
- Obstacles & Props: garage (Bazaar Archway Transit Garage), boulder (Warm Sandstone Boulder),
  prop_tree (Tropical Banyan Tree), prop_accent (Festive Marigold Pillar)

Usage:
  PATH="/usr/bin:/bin" blender --background --python assets/blender/regions/south_asia.py
"""

import math
import os
import random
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

OUT_DIR = os.path.join(REPO_ROOT, "web", "public", "models", "regions", "south_asia")


def _make_region_materials():
    """Create canonical materials plus warm South Asian regional accent materials."""
    mats = make_canonical_materials()
    mats["Sandstone"] = make_material("Sandstone", (0.86, 0.64, 0.38), roughness=0.76)
    mats["Terracotta"] = make_material("Terracotta", (0.76, 0.36, 0.24), roughness=0.72)
    mats["FoliageEmerald"] = make_material("FoliageEmerald", (0.16, 0.56, 0.25), roughness=0.62)
    mats["FoliageLight"] = make_material("FoliageLight", (0.28, 0.68, 0.30), roughness=0.58)
    mats["WarmWood"] = make_material("WarmWood", (0.46, 0.28, 0.15), roughness=0.70)
    return mats


def _add_tapered_prism(name, bottom_size_xy, top_size_xy, height, loc_xyz, mat, y_shift_top=0.0):
    """Create a 12-triangle tapered prism with bottom at local Z=0."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bx, by = bottom_size_xy
    tx, ty = top_size_xy
    for v in bm.verts:
        if v.co.z > 0:
            v.co.x *= tx
            v.co.y = v.co.y * ty + y_shift_top
        else:
            v.co.x *= bx
            v.co.y *= by
        v.co.z = (v.co.z + 0.5) * height
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _link_mesh_object(name, bm, mat=mat, loc_xyz=loc_xyz, smooth=False)


def _add_wedge_box(name, rear_w, front_w, length, height, loc_xyz, mat, top_scale_x=1.0, top_scale_y=1.0):
    """Create a 12-triangle trapezoidal wedge (wide at -Y rear, narrow at +Y front) with bottom at Z=0."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        is_front = v.co.y > 0
        is_top = v.co.z > 0
        w = front_w if is_front else rear_w
        if is_top:
            w *= top_scale_x
            v.co.y *= length * top_scale_y
        else:
            v.co.y *= length
        v.co.x *= w
        v.co.z = (v.co.z + 0.5) * height
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _link_mesh_object(name, bm, mat=mat, loc_xyz=loc_xyz, smooth=False)


def build_car():
    """car.glb: True 3-Wheel Triangular Auto-Rickshaw / Tuk-Tuk (narrow pointed 1-wheel nose, tapered two-tone canopy)."""
    reset_scene()
    mats = _make_region_materials()
    objs = []

    # 1. Single centered front wheel (+Y) + 2 wide-set rear wheels (-Y)
    objs.append(
        add_cylinder(
            "FrontWheel_Tire",
            radius=0.145,
            depth=0.095,
            loc_xyz=(0.0, 0.74, 0.145),
            mat=mats["Rubber"],
            vertices=10,
            rot_euler=(0.0, math.pi / 2.0, 0.0),
            smooth=True,
            bottom_aligned=False,
        )
    )
    objs.append(
        add_cylinder(
            "FrontWheel_Rim",
            radius=0.08,
            depth=0.102,
            loc_xyz=(0.0, 0.74, 0.145),
            mat=mats["Chrome"],
            vertices=8,
            rot_euler=(0.0, math.pi / 2.0, 0.0),
            smooth=True,
            bottom_aligned=False,
        )
    )
    objs.extend(
        add_wheel_pair(
            y_pos=-0.52,
            half_track=0.38,
            radius=0.15,
            width=0.10,
            tire_mat=mats["Rubber"],
            rim_mat=mats["Chrome"],
            name_prefix="RearWheel",
            segs=10,
        )
    )

    # 2. Narrow front mudguard + pointed triangular nose cowl (+Y)
    objs.append(
        add_beveled_box(
            "FrontFender",
            (0.15, 0.34, 0.10),
            loc_xyz=(0.0, 0.74, 0.21),
            mat=mats["BodyPaint"],
            bevel_width=0.02,
            segments=1,
            top_taper=(0.80, 0.82),
        )
    )
    objs.append(
        _add_wedge_box(
            "FrontCowl",
            rear_w=0.44,
            front_w=0.22,
            length=0.52,
            height=0.30,
            loc_xyz=(0.0, 0.48, 0.16),
            mat=mats["BodyPaint"],
            top_scale_x=0.86,
            top_scale_y=0.86,
        )
    )
    # Chrome headlight bezel + glowing round headlight centered on pointed nose
    objs.append(
        add_cylinder(
            "HeadlightBezel",
            radius=0.078,
            depth=0.045,
            loc_xyz=(0.0, 0.72, 0.35),
            mat=mats["Chrome"],
            vertices=10,
            rot_euler=(math.pi / 2.0, 0.0, 0.0),
            smooth=True,
            bottom_aligned=False,
        )
    )
    objs.append(
        add_cylinder(
            "HeadlightLens",
            radius=0.060,
            depth=0.052,
            loc_xyz=(0.0, 0.726, 0.35),
            mat=mats["Headlight"],
            vertices=10,
            rot_euler=(math.pi / 2.0, 0.0, 0.0),
            smooth=True,
            bottom_aligned=False,
        )
    )
    # Handlebar inside open driver cockpit
    objs.append(add_box("Handlebar", (0.30, 0.04, 0.035), (0.0, 0.38, 0.47), mat=mats["DarkTrim"]))

    # 3. Tapered triangular floor pan & open-sided rear passenger tub
    objs.append(
        _add_wedge_box(
            "FloorPan",
            rear_w=0.78,
            front_w=0.34,
            length=1.18,
            height=0.06,
            loc_xyz=(0.0, -0.22, 0.13),
            mat=mats["DarkTrim"],
        )
    )
    objs.append(
        add_beveled_box(
            "RearCabTub",
            (0.86, 0.56, 0.27),
            loc_xyz=(0.0, -0.56, 0.16),
            mat=mats["BodyPaint"],
            bevel_width=0.025,
            segments=1,
            top_taper=(0.95, 0.94),
        )
    )
    # Decorative gold trim belt on rear tub
    objs.append(add_box("GoldTrim", (0.87, 0.52, 0.035), (0.0, -0.56, 0.34), mat=mats["AccentGold"]))
    # Rear bumper & taillights
    objs.append(add_box("RearBumper", (0.78, 0.05, 0.05), (0.0, -0.86, 0.19), mat=mats["Chrome"]))
    for side in (-1.0, 1.0):
        objs.append(add_box(f"Taillight_{side}", (0.09, 0.03, 0.06), (side * 0.28, -0.84, 0.32), mat=mats["Taillight"]))

    # Dark interior passenger bench (clearly visible through wide-open sides!)
    objs.append(add_box("BenchSeat", (0.68, 0.28, 0.11), (0.0, -0.54, 0.26), mat=mats["DarkTrim"]))
    objs.append(add_box("BenchBack", (0.68, 0.07, 0.20), (0.0, -0.68, 0.35), mat=mats["DarkTrim"]))

    # 4. Curved 3-segment wrap-around windshield (Glass + DarkTrim frame)
    # Center pane + angled left/right wings create an unmistakable curved Tuk-Tuk windshield
    objs.append(
        add_box(
            "WindshieldFrame_C",
            (0.24, 0.04, 0.24),
            (0.0, 0.34, 0.50),
            mat=mats["DarkTrim"],
            rot_euler=(-0.34, 0.0, 0.0),
        )
    )
    objs.append(
        add_box(
            "WindshieldGlass_C",
            (0.21, 0.046, 0.19),
            (0.0, 0.344, 0.505),
            mat=mats["Glass"],
            rot_euler=(-0.34, 0.0, 0.0),
        )
    )
    for side in (-1.0, 1.0):
        objs.append(
            add_box(
                f"WindshieldFrame_{side}",
                (0.14, 0.038, 0.24),
                (side * 0.155, 0.295, 0.50),
                mat=mats["DarkTrim"],
                rot_euler=(-0.30, 0.0, -side * 0.52),
            )
        )
        objs.append(
            add_box(
                f"WindshieldGlass_{side}",
                (0.12, 0.044, 0.19),
                (side * 0.155, 0.298, 0.505),
                mat=mats["Glass"],
                rot_euler=(-0.30, 0.0, -side * 0.52),
            )
        )

    # Rear & mid canopy pillars (leaving passenger entry wide open)
    for side in (-1.0, 1.0):
        objs.append(add_box(f"RearPillar_{side}", (0.045, 0.065, 0.30), (side * 0.37, -0.78, 0.41), mat=mats["DarkTrim"]))
        objs.append(add_box(f"MidPillar_{side}", (0.04, 0.045, 0.30), (side * 0.31, -0.22, 0.41), mat=mats["DarkTrim"]))
    objs.append(add_box("RearUpperBack", (0.74, 0.05, 0.24), (0.0, -0.79, 0.43), mat=mats["BodyPaint"]))

    # 5. Dramatic tapered triangular canopy with two-tone cream/gold edge trim + clean BodyPaint roof!
    # Lower gold valance
    objs.append(
        _add_wedge_box(
            "CanopyGoldTrim",
            rear_w=0.84,
            front_w=0.39,
            length=1.12,
            height=0.05,
            loc_xyz=(0.0, -0.25, 0.61),
            mat=mats["AccentGold"],
            top_scale_x=0.98,
            top_scale_y=0.98,
        )
    )
    # Cream/white canopy perimeter rim
    objs.append(
        _add_wedge_box(
            "CanopyCreamRim",
            rear_w=0.82,
            front_w=0.37,
            length=1.08,
            height=0.055,
            loc_xyz=(0.0, -0.25, 0.65),
            mat=mats["MedicalWhite"],
            top_scale_x=0.96,
            top_scale_y=0.96,
        )
    )
    # Clean BodyPaint center canopy roof (for directional roofArrow!)
    objs.append(
        _add_wedge_box(
            "CanopyRoof",
            rear_w=0.68,
            front_w=0.29,
            length=0.96,
            height=0.045,
            loc_xyz=(0.0, -0.25, 0.69),
            mat=mats["BodyPaint"],
            top_scale_x=0.94,
            top_scale_y=0.94,
        )
    )

    spec = VEHICLE_SPECS["car"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "car.glb"),
        asset_name="SouthAsia_TukTuk",
    )


def build_van():
    """van.glb: Classic Bulbous Retro Ambassador Sedan (domed hood, bulbous fenders, chrome bumpers, stepped trunk)."""
    reset_scene()
    mats = _make_region_materials()
    objs = []

    # 4 wheels
    objs.extend(add_wheel_pair(0.72, 0.35, 0.155, 0.10, mats["Rubber"], mats["Chrome"], "FrontWheel", segs=10))
    objs.extend(add_wheel_pair(-0.72, 0.35, 0.155, 0.10, mats["Rubber"], mats["Chrome"], "RearWheel", segs=10))

    # Narrower central waist so the 4 bulbous corner fenders bulge unmistakably from above
    objs.append(
        add_beveled_box(
            "LowerHull",
            (0.68, 2.20, 0.25),
            loc_xyz=(0.0, 0.0, 0.15),
            mat=mats["BodyPaint"],
            bevel_width=0.03,
            segments=1,
            top_taper=(0.94, 0.96),
        )
    )
    # Prominent rounded domed front hood (+Y) with chrome center rib
    objs.append(
        add_beveled_box(
            "Hood",
            (0.54, 0.72, 0.14),
            loc_xyz=(0.0, 0.68, 0.33),
            mat=mats["BodyPaint"],
            bevel_width=0.04,
            segments=1,
            top_taper=(0.74, 0.86),
        )
    )
    objs.append(add_box("HoodRib", (0.04, 0.54, 0.025), (0.0, 0.70, 0.465), mat=mats["Chrome"]))

    # Unmistakable stepped rear trunk deck (-Y)
    objs.append(
        add_beveled_box(
            "Trunk",
            (0.58, 0.54, 0.13),
            loc_xyz=(0.0, -0.82, 0.31),
            mat=mats["BodyPaint"],
            bevel_width=0.03,
            segments=1,
            top_taper=(0.82, 0.86),
        )
    )
    # 4 prominent bulbous curved fenders bulging at all 4 corners
    for wy in (0.72, -0.72):
        for side in (-1.0, 1.0):
            objs.append(
                add_beveled_box(
                    f"Fender_{wy}_{side}",
                    (0.18, 0.56, 0.22),
                    loc_xyz=(side * 0.34, wy, 0.16),
                    mat=mats["BodyPaint"],
                    bevel_width=0.035,
                    segments=1,
                    top_taper=(0.76, 0.80),
                )
            )

    # Compact rounded cabin greenhouse (set slightly back to accentuate domed hood & stepped trunk)
    objs.append(
        add_beveled_box(
            "CabinBase",
            (0.64, 0.96, 0.25),
            loc_xyz=(0.0, -0.10, 0.41),
            mat=mats["BodyPaint"],
            bevel_width=0.03,
            segments=1,
            top_taper=(0.86, 0.84),
        )
    )
    objs.append(
        add_beveled_box(
            "CabinRoof",
            (0.56, 0.80, 0.08),
            loc_xyz=(0.0, -0.10, 0.64),
            mat=mats["BodyPaint"],
            bevel_width=0.025,
            segments=1,
            top_taper=(0.90, 0.90),
        )
    )
    # Glass windshield, rear window & side windows
    objs.append(add_box("Windshield", (0.52, 0.06, 0.19), (0.0, 0.34, 0.47), mat=mats["Glass"], rot_euler=(-0.38, 0.0, 0.0)))
    objs.append(add_box("RearGlass", (0.50, 0.06, 0.18), (0.0, -0.54, 0.47), mat=mats["Glass"], rot_euler=(0.42, 0.0, 0.0)))
    objs.append(add_box("SideGlass", (0.65, 0.68, 0.16), (0.0, -0.10, 0.48), mat=mats["Glass"]))

    # Heavy protruding chrome bumpers, grille, headlights & taillights
    objs.append(add_box("FrontBumper", (0.82, 0.09, 0.07), (0.0, 1.15, 0.18), mat=mats["Chrome"]))
    objs.append(add_box("RearBumper", (0.82, 0.09, 0.07), (0.0, -1.15, 0.18), mat=mats["Chrome"]))
    objs.append(add_box("Grille", (0.38, 0.05, 0.11), (0.0, 1.12, 0.28), mat=mats["Chrome"]))
    objs.append(add_box("SideTrim", (0.71, 1.68, 0.03), (0.0, 0.0, 0.30), mat=mats["Chrome"]))
    for side in (-1.0, 1.0):
        objs.append(
            add_cylinder(
                f"Headlight_{side}",
                radius=0.068,
                depth=0.04,
                loc_xyz=(side * 0.30, 1.10, 0.33),
                mat=mats["Headlight"],
                vertices=10,
                rot_euler=(math.pi / 2.0, 0.0, 0.0),
                smooth=True,
                bottom_aligned=False,
            )
        )
        objs.append(add_box(f"Taillight_{side}", (0.10, 0.035, 0.07), (side * 0.28, -1.12, 0.31), mat=mats["Taillight"]))

    spec = VEHICLE_SPECS["van"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "van.glb"),
        asset_name="SouthAsia_ClassicSedan",
    )


def build_bus():
    """bus.glb: Ornate Painted Local Truck-Bus (rounded nose, gold crown brow, wooden perimeter roof rack)."""
    reset_scene()
    mats = _make_region_materials()
    objs = []

    # 4 wheels
    objs.extend(add_wheel_pair(0.84, 0.38, 0.17, 0.11, mats["Rubber"], mats["Chrome"], "FrontWheel", segs=10))
    objs.extend(add_wheel_pair(-0.84, 0.38, 0.17, 0.11, mats["Rubber"], mats["Chrome"], "RearWheel", segs=10))

    # Main rounded classic bus body (leaving room for protruding rounded truck-bus nose!)
    objs.append(
        add_beveled_box(
            "BusBody",
            (0.90, 2.52, 0.58),
            loc_xyz=(0.0, -0.08, 0.16),
            mat=mats["BodyPaint"],
            bevel_width=0.04,
            segments=1,
            top_taper=(0.94, 0.96),
        )
    )
    # Classic rounded truck-bus nose snout (+Y)
    objs.append(
        add_beveled_box(
            "NoseSnout",
            (0.76, 0.28, 0.34),
            loc_xyz=(0.0, 1.24, 0.16),
            mat=mats["BodyPaint"],
            bevel_width=0.045,
            segments=1,
            top_taper=(0.86, 0.84),
        )
    )

    # Ornate painted trim bands & bold AccentGold decorative front crown brow
    objs.append(add_box("GoldWaistBand", (0.92, 2.48, 0.045), (0.0, -0.08, 0.36), mat=mats["AccentGold"]))
    objs.append(add_box("RedFestiveStripe", (0.915, 2.46, 0.04), (0.0, -0.08, 0.26), mat=mats["MedicalRed"]))
    objs.append(add_box("CrownBrowBase", (0.84, 0.12, 0.08), (0.0, 1.14, 0.70), mat=mats["AccentGold"]))
    objs.append(add_box("CrownBrowCrest", (0.40, 0.10, 0.06), (0.0, 1.13, 0.77), mat=mats["AccentGold"]))

    # Windows (front, rear, side band + mullions strictly below roofline)
    objs.append(add_box("FrontGlass", (0.76, 0.05, 0.20), (0.0, 1.16, 0.48), mat=mats["Glass"], rot_euler=(-0.14, 0.0, 0.0)))
    objs.append(add_box("RearGlass", (0.72, 0.05, 0.17), (0.0, -1.32, 0.46), mat=mats["Glass"]))
    objs.append(add_box("SideGlass", (0.91, 2.04, 0.18), (0.0, -0.10, 0.45), mat=mats["Glass"]))
    for my in (-0.84, -0.36, 0.12, 0.60):
        objs.append(add_box(f"Mullion_{my}", (0.92, 0.05, 0.19), (0.0, my, 0.445), mat=mats["DarkTrim"]))

    # Perimeter wooden roof luggage rails (Wood + AccentGold corner posts, leaving wide clean BodyPaint center roof!)
    for side in (-1.0, 1.0):
        objs.append(add_box(f"RoofWoodRail_{side}", (0.05, 2.02, 0.065), (side * 0.37, -0.14, 0.74), mat=mats["Wood"]))
        for py in (-1.12, -0.14, 0.84):
            objs.append(add_box(f"RoofPost_{side}_{py}", (0.06, 0.06, 0.08), (side * 0.37, py, 0.74), mat=mats["AccentGold"]))
    objs.append(add_box("RoofWoodRear", (0.78, 0.05, 0.065), (0.0, -1.14, 0.74), mat=mats["Wood"]))
    objs.append(add_box("RoofGoldFrontBar", (0.78, 0.045, 0.05), (0.0, 0.86, 0.74), mat=mats["AccentGold"]))

    # Bumpers, grille, headlights, taillights
    objs.append(add_box("FrontBumper", (0.86, 0.08, 0.07), (0.0, 1.38, 0.19), mat=mats["Chrome"]))
    objs.append(add_box("RearBumper", (0.88, 0.08, 0.07), (0.0, -1.37, 0.19), mat=mats["Chrome"]))
    objs.append(add_box("Grille", (0.44, 0.04, 0.12), (0.0, 1.37, 0.31), mat=mats["Chrome"]))
    for side in (-1.0, 1.0):
        objs.append(add_box(f"Headlight_{side}", (0.11, 0.04, 0.07), (side * 0.30, 1.37, 0.30), mat=mats["Headlight"]))
        objs.append(add_box(f"Taillight_{side}", (0.11, 0.04, 0.08), (side * 0.32, -1.35, 0.30), mat=mats["Taillight"]))

    spec = VEHICLE_SPECS["bus"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "bus.glb"),
        asset_name="SouthAsia_LocalBus",
    )


def build_coach():
    """coach.glb: Festive Painted Highway Double-Decker (6 wheels, arched upper windows, gold parapet garlands, clean roof)."""
    reset_scene()
    mats = _make_region_materials()
    objs = []

    # 6 wheels (1 front, 2 rear tandem)
    objs.extend(add_wheel_pair(1.25, 0.38, 0.17, 0.11, mats["Rubber"], mats["Chrome"], "WheelF", segs=8))
    objs.extend(add_wheel_pair(-0.85, 0.38, 0.17, 0.11, mats["Rubber"], mats["Chrome"], "WheelR1", segs=8))
    objs.extend(add_wheel_pair(-1.35, 0.38, 0.17, 0.11, mats["Rubber"], mats["Chrome"], "WheelR2", segs=8))

    # Lower deck + upper deck
    objs.append(
        add_beveled_box(
            "LowerDeck",
            (0.88, 3.68, 0.44),
            loc_xyz=(0.0, 0.0, 0.16),
            mat=mats["BodyPaint"],
            bevel_width=0.03,
            segments=1,
            top_taper=(0.98, 0.99),
        )
    )
    objs.append(
        add_beveled_box(
            "UpperDeck",
            (0.86, 3.62, 0.44),
            loc_xyz=(0.0, -0.01, 0.60),
            mat=mats["BodyPaint"],
            bevel_width=0.035,
            segments=1,
            top_taper=(0.93, 0.96),
        )
    )

    # Gold mid-deck belt & bold perimeter golden roof-edge garlands/parapet trim (clean center roof!)
    objs.append(add_box("GoldMidBelt", (0.90, 3.66, 0.055), (0.0, 0.0, 0.59), mat=mats["AccentGold"]))
    objs.append(add_box("GoldSkirtBelt", (0.90, 3.64, 0.04), (0.0, 0.0, 0.28), mat=mats["AccentGold"]))
    for side in (-1.0, 1.0):
        objs.append(add_box(f"RoofParapetSide_{side}", (0.045, 3.36, 0.05), (side * 0.37, -0.01, 1.03), mat=mats["AccentGold"]))
        # Scalloped garland festoons along upper roof edge
        for gy in (-1.40, -0.70, 0.0, 0.70, 1.40):
            objs.append(add_box(f"GarlandFinial_{side}_{gy}", (0.06, 0.14, 0.045), (side * 0.37, gy, 1.06), mat=mats["AccentGold"]))
    objs.append(add_box("RoofParapetFront", (0.78, 0.06, 0.055), (0.0, 1.66, 1.03), mat=mats["AccentGold"]))
    objs.append(add_box("RoofParapetRear", (0.78, 0.05, 0.05), (0.0, -1.68, 1.03), mat=mats["AccentGold"]))

    # Lower & upper windows + arched upper window headers
    objs.append(add_box("LowerFrontGlass", (0.76, 0.05, 0.17), (0.0, 1.82, 0.37), mat=mats["Glass"]))
    objs.append(add_box("UpperFrontGlass", (0.74, 0.05, 0.19), (0.0, 1.79, 0.74), mat=mats["Glass"], rot_euler=(-0.10, 0.0, 0.0)))
    objs.append(add_box("LowerSideGlass", (0.89, 3.05, 0.17), (0.0, -0.04, 0.37), mat=mats["Glass"]))
    objs.append(add_box("UpperSideGlass", (0.87, 3.12, 0.18), (0.0, -0.04, 0.74), mat=mats["Glass"]))
    objs.append(add_box("UpperRearGlass", (0.70, 0.05, 0.17), (0.0, -1.80, 0.74), mat=mats["Glass"]))

    for my in (-1.20, -0.60, 0.0, 0.60, 1.20):
        objs.append(add_box(f"PillarLow_{my}", (0.90, 0.05, 0.19), (0.0, my, 0.36), mat=mats["AccentGold"]))
        objs.append(add_box(f"PillarHigh_{my}", (0.88, 0.055, 0.21), (0.0, my, 0.73), mat=mats["AccentGold"]))
    # Arch lintel caps over upper window bays
    for ay in (-0.90, -0.30, 0.30, 0.90):
        objs.append(add_box(f"UpperArchCap_{ay}", (0.875, 0.28, 0.035), (0.0, ay, 0.84), mat=mats["AccentGold"]))

    # Bumpers & lights
    objs.append(add_box("FrontBumper", (0.88, 0.07, 0.07), (0.0, 1.85, 0.19), mat=mats["Chrome"]))
    objs.append(add_box("RearBumper", (0.88, 0.07, 0.07), (0.0, -1.85, 0.19), mat=mats["Chrome"]))
    for side in (-1.0, 1.0):
        objs.append(add_box(f"Headlight_{side}", (0.11, 0.04, 0.07), (side * 0.30, 1.84, 0.28), mat=mats["Headlight"]))
        objs.append(add_box(f"Taillight_{side}", (0.11, 0.04, 0.08), (side * 0.30, -1.84, 0.30), mat=mats["Taillight"]))

    spec = VEHICLE_SPECS["coach"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "coach.glb"),
        asset_name="SouthAsia_DoubleDecker",
    )


def build_ambulance():
    """ambulance.glb: Regional Clinic EMS Van (BodyPaint main hull + MedicalRed stripe & cross + twin-pod beacon)."""
    reset_scene()
    mats = _make_region_materials()
    objs = []

    # 4 wheels
    objs.extend(add_wheel_pair(0.58, 0.36, 0.155, 0.10, mats["Rubber"], mats["Chrome"], "FrontWheel", segs=10))
    objs.extend(add_wheel_pair(-0.56, 0.36, 0.155, 0.10, mats["Rubber"], mats["Chrome"], "RearWheel", segs=10))

    # Main white hull using BodyPaint (Three.js tints BodyPaint crisp white for medic)
    objs.append(
        add_beveled_box(
            "MainHull",
            (0.86, 1.80, 0.56),
            loc_xyz=(0.0, -0.02, 0.16),
            mat=mats["BodyPaint"],
            bevel_width=0.035,
            segments=1,
            top_taper=(0.90, 0.94),
        )
    )
    # Bold MedicalRed stripe wrapping around body
    objs.append(add_box("MedStripe", (0.875, 1.78, 0.085), (0.0, -0.02, 0.34), mat=mats["MedicalRed"]))

    # Glass windshield & side cab windows
    objs.append(add_box("Windshield", (0.72, 0.06, 0.21), (0.0, 0.85, 0.54), mat=mats["Glass"], rot_euler=(-0.26, 0.0, 0.0)))
    objs.append(add_box("CabSideGlass", (0.87, 0.42, 0.18), (0.0, 0.48, 0.54), mat=mats["Glass"]))

    # Front MedicalRed cross on nose + crisp Roof MedicalRed cross
    objs.append(add_box("FrontCrossH", (0.18, 0.03, 0.055), (0.0, 0.89, 0.34), mat=mats["MedicalRed"]))
    objs.append(add_box("FrontCrossV", (0.055, 0.03, 0.18), (0.0, 0.89, 0.34), mat=mats["MedicalRed"]))

    objs.append(add_box("RoofCrossX", (0.34, 0.10, 0.028), (0.0, -0.24, 0.725), mat=mats["MedicalRed"]))
    objs.append(add_box("RoofCrossY", (0.10, 0.34, 0.028), (0.0, -0.24, 0.725), mat=mats["MedicalRed"]))

    # Bold twin-pod roof siren beacon at front brow
    objs.append(add_box("BeaconBase", (0.36, 0.12, 0.035), (0.0, 0.58, 0.72), mat=mats["DarkTrim"]))
    objs.append(add_box("BeaconCenter", (0.10, 0.10, 0.06), (0.0, 0.58, 0.755), mat=mats["MedicalWhite"]))
    for side in (-1.0, 1.0):
        objs.append(add_box(f"BeaconPod_{side}", (0.12, 0.10, 0.065), (side * 0.12, 0.58, 0.755), mat=mats["MedicalRed"]))

    # Bumpers & lights
    objs.append(add_box("FrontBumper", (0.84, 0.07, 0.06), (0.0, 0.90, 0.18), mat=mats["Chrome"]))
    objs.append(add_box("RearBumper", (0.84, 0.07, 0.06), (0.0, -0.92, 0.18), mat=mats["Chrome"]))
    for side in (-1.0, 1.0):
        objs.append(add_box(f"Headlight_{side}", (0.10, 0.04, 0.06), (side * 0.28, 0.89, 0.28), mat=mats["Headlight"]))
        objs.append(add_box(f"Taillight_{side}", (0.10, 0.04, 0.07), (side * 0.28, -0.91, 0.30), mat=mats["Taillight"]))

    spec = VEHICLE_SPECS["ambulance"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "ambulance.glb"),
        asset_name="SouthAsia_ClinicEMS",
    )


def build_garage():
    """garage.glb: Bazaar Archway Transit Garage with dark arched exit mouth facing +Y."""
    reset_scene()
    mats = _make_region_materials()
    objs = []

    # Left/right sandstone piers + rear wall enclosing dark exit tunnel
    for side in (-1.0, 1.0):
        objs.append(
            add_beveled_box(
                f"Pier_{side}",
                (0.24, 1.08, 0.68),
                loc_xyz=(side * 0.38, 0.0, 0.0),
                mat=mats["Sandstone"],
                bevel_width=0.02,
                segments=1,
            )
        )
    objs.append(add_box("RearWall", (0.96, 0.14, 0.68), (0.0, -0.47, 0.0), mat=mats["Sandstone"]))
    objs.append(add_box("DarkInterior", (0.64, 0.90, 0.56), (0.0, -0.02, 0.01), mat=mats["DarkTrim"]))

    # Roof slab & stepped Mughal/bazaar parapet
    objs.append(
        add_beveled_box(
            "RoofSlab",
            (1.00, 1.12, 0.12),
            loc_xyz=(0.0, 0.0, 0.66),
            mat=mats["Terracotta"],
            bevel_width=0.02,
            segments=1,
        )
    )
    objs.append(add_box("ParapetMain", (0.94, 1.04, 0.07), (0.0, 0.0, 0.77), mat=mats["Sandstone"]))

    # Scalloped/pointed bazaar arch framing +Y mouth
    objs.append(add_box("ArchLintelL", (0.20, 0.10, 0.12), (-0.22, 0.52, 0.50), mat=mats["Terracotta"], rot_euler=(0.0, -0.48, 0.0)))
    objs.append(add_box("ArchLintelR", (0.20, 0.10, 0.12), (0.22, 0.52, 0.50), mat=mats["Terracotta"], rot_euler=(0.0, 0.48, 0.0)))
    objs.append(add_box("ArchKeystone", (0.14, 0.12, 0.12), (0.0, 0.53, 0.58), mat=mats["AccentGold"]))

    # Decorative front corner finials & warm lantern sconces
    for side in (-1.0, 1.0):
        objs.append(
            add_cylinder(
                f"Finial_{side}",
                radius=0.065,
                depth=0.10,
                loc_xyz=(side * 0.40, 0.46, 0.82),
                mat=mats["AccentGold"],
                vertices=8,
                smooth=True,
                bottom_aligned=True,
            )
        )
        objs.append(add_box(f"Sconce_{side}", (0.07, 0.07, 0.09), (side * 0.39, 0.54, 0.42), mat=mats["LanternGlow"]))

    spec = OBSTACLE_SPECS["garage"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "garage.glb"),
        asset_name="SouthAsia_BazaarGarage",
    )


def build_boulder():
    """boulder.glb: Warm Sandstone Boulder in warm ochre/terracotta tones."""
    reset_scene()
    mats = _make_region_materials()
    objs = []

    chunks = [
        ("Boulder_Core", 0.38, (0.0, 0.0, 0.24), mats["Sandstone"], (1.05, 1.18, 0.82)),
        ("Boulder_LobeL", 0.25, (-0.22, 0.12, 0.18), mats["Terracotta"], (0.95, 1.05, 0.78)),
        ("Boulder_LobeR", 0.26, (0.20, -0.14, 0.19), mats["Sandstone"], (1.00, 0.95, 0.80)),
        ("Boulder_Cap", 0.22, (0.04, 0.06, 0.38), mats["Terracotta"], (1.10, 0.92, 0.65)),
    ]
    for name, rad, loc, mat, sc in chunks:
        objs.append(add_sphere_canopy(name, rad, loc_xyz=loc, mat=mat, subdivisions=1, scale_xyz=sc, flat_shade=True))

    spec = OBSTACLE_SPECS["boulder"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "boulder.glb"),
        asset_name="SouthAsia_SandstoneBoulder",
    )


def build_prop_tree():
    """prop_tree.glb: Tropical Banyan Tree (sculpted warm trunk + wide emerald-green crown)."""
    reset_scene()
    mats = _make_region_materials()
    objs = []

    # Main trunk + flared banyan roots
    objs.append(add_cylinder("Trunk", radius=0.10, depth=0.68, loc_xyz=(0.0, 0.0, 0.02), mat=mats["WarmWood"], vertices=8))
    for i in range(4):
        ang = i * (math.pi * 0.5) + 0.35
        rx = math.cos(ang) * 0.11
        ry = math.sin(ang) * 0.11
        objs.append(
            add_cylinder(
                f"Root_{i}",
                radius=0.055,
                depth=0.28,
                loc_xyz=(rx, ry, 0.10),
                mat=mats["WarmWood"],
                vertices=6,
                rot_euler=(math.sin(ang) * 0.45, -math.cos(ang) * 0.45, 0.0),
                bottom_aligned=False,
            )
        )

    # Wide lush emerald-green banyan crown (5 flat-shaded icospheres = 400 tris)
    canopies = [
        ("Crown_Center", 0.32, (0.0, 0.0, 0.92), mats["FoliageEmerald"], (1.15, 1.15, 0.72)),
        ("Crown_E", 0.24, (0.24, 0.06, 0.80), mats["FoliageLight"], (1.05, 1.00, 0.68)),
        ("Crown_W", 0.24, (-0.23, -0.05, 0.81), mats["FoliageEmerald"], (1.05, 1.00, 0.68)),
        ("Crown_N", 0.22, (0.04, 0.22, 0.82), mats["FoliageLight"], (1.00, 1.05, 0.68)),
        ("Crown_S", 0.22, (-0.05, -0.22, 0.80), mats["FoliageEmerald"], (1.00, 1.05, 0.68)),
    ]
    for name, rad, loc, mat, sc in canopies:
        objs.append(add_sphere_canopy(name, rad, loc_xyz=loc, mat=mat, subdivisions=1, scale_xyz=sc, flat_shade=True))

    spec = OBSTACLE_SPECS["prop_tree"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "prop_tree.glb"),
        asset_name="SouthAsia_BanyanTree",
    )


def build_prop_accent():
    """prop_accent.glb: Festive Marigold Pillar / Arch Post with golden lantern ornament."""
    reset_scene()
    mats = _make_region_materials()
    objs = []

    # Stepped sandstone + terracotta plinth
    objs.append(add_beveled_box("PlinthBase", (0.52, 0.52, 0.14), (0.0, 0.0, 0.0), mat=mats["Sandstone"], bevel_width=0.02, segments=1))
    objs.append(add_box("PlinthStep", (0.40, 0.40, 0.10), (0.0, 0.0, 0.13), mat=mats["Terracotta"]))

    # Chamfered sandstone column + gold collar rings
    objs.append(add_cylinder("Column", radius=0.14, depth=0.44, loc_xyz=(0.0, 0.0, 0.22), mat=mats["Sandstone"], vertices=8))
    objs.append(add_cylinder("CollarLow", radius=0.165, depth=0.05, loc_xyz=(0.0, 0.0, 0.23), mat=mats["AccentGold"], vertices=8))
    objs.append(add_cylinder("CollarTop", radius=0.18, depth=0.06, loc_xyz=(0.0, 0.0, 0.62), mat=mats["AccentGold"], vertices=8))

    # Festive marigold/golden lantern ornament
    objs.append(add_cylinder("LanternCore", radius=0.13, depth=0.18, loc_xyz=(0.0, 0.0, 0.68), mat=mats["LanternGlow"], vertices=8))
    objs.append(
        add_cylinder(
            "LanternCap",
            radius=0.18,
            depth=0.07,
            loc_xyz=(0.0, 0.0, 0.85),
            mat=mats["AccentGold"],
            vertices=8,
        )
    )
    objs.append(add_sphere_canopy("LanternFinial", 0.065, (0.0, 0.0, 0.94), mat=mats["AccentGold"], subdivisions=1, scale_xyz=(1.0, 1.0, 1.25)))

    spec = OBSTACLE_SPECS["prop_accent"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "prop_accent.glb"),
        asset_name="SouthAsia_MarigoldPillar",
    )


def main():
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
    results = {}
    for name, fn in builders:
        res = fn()
        results[name] = res
        print(f"[south_asia] {name}: tris={res['tris']} dims={res['dims']} z_min={res['z_min']}")

    # Optional contact sheet path via --contact-sheet <png>
    if "--" in sys.argv:
        args = sys.argv[sys.argv.index("--") + 1 :]
        if len(args) >= 2 and args[0] == "--contact-sheet":
            out_png = args[1]
            render_contact_sheet(OUT_DIR, out_png)
            print(f"[south_asia] Contact sheet rendered to: {out_png}")


if __name__ == "__main__":
    main()
