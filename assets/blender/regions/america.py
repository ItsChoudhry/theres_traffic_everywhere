"""Blender 5.3.0 generator for the America Regional Asset Kit (Wave 2F).

Generates 9 stylized, toy-like American vehicles, obstacles, and scenery props
into `web/public/models/regions/america/*.glb` and adheres to `kit_common.py`
coordinate (+Y forward, +Z up), material, bounding-box, and triangle contracts.

Usage:
  PATH="/usr/bin:/bin" blender --background --python assets/blender/regions/america.py
"""

import math
import os
import random
import sys
import bmesh
import bpy
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
BLENDER_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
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
    reset_scene,
)

REPO_ROOT = os.path.abspath(os.path.join(BLENDER_DIR, "..", ".."))
OUT_DIR = os.path.join(REPO_ROOT, "web", "public", "models", "regions", "america")


def _make_america_materials():
    """Create canonical materials plus a few American-themed accent materials."""
    mats = make_canonical_materials()
    mats["BrickRed"] = make_material("BrickRed", base_color=(0.72, 0.24, 0.18), roughness=0.76)
    mats["GraniteSpeck"] = make_material("GraniteSpeck", base_color=(0.46, 0.49, 0.54), roughness=0.82)
    mats["AutumnFoliage"] = make_material("AutumnFoliage", base_color=(0.82, 0.44, 0.16), roughness=0.64)
    mats["SurfCream"] = make_material("SurfCream", base_color=(0.98, 0.95, 0.86), roughness=0.38)
    mats["EmergencyBlue"] = make_material(
        "EmergencyBlue",
        base_color=(0.12, 0.45, 0.98),
        roughness=0.22,
        emission_color=(0.18, 0.55, 1.0),
        emission_strength=0.45,
    )
    return mats


def _add_headlights(objs, y_front, x_offset, z_pos, size_w, size_h, mats, prefix="HL"):
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(
            add_box(
                f"{prefix}_{idx}",
                (size_w, 0.05, size_h),
                (side * x_offset, y_front, z_pos),
                mat=mats["Headlight"],
            )
        )


def _add_taillights(objs, y_back, x_offset, z_pos, size_w, size_h, mats, prefix="TL"):
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(
            add_box(
                f"{prefix}_{idx}",
                (size_w, 0.05, size_h),
                (side * x_offset, y_back, z_pos),
                mat=mats["Taillight"],
            )
        )


def build_car():
    """Aggressive Ford F-150 Raptor Style Off-Road Pickup Truck (8 seats, 2c)."""
    reset_scene()
    mats = _make_america_materials()
    objs = []

    # Under-chassis off-road skid frame & wide axles
    objs.append(add_box("UnderChassis", (0.58, 1.48, 0.08), (0.0, 0.0, 0.14), mat=mats["DarkTrim"]))
    objs.append(add_box("FrontSkidPlate", (0.54, 0.18, 0.07), (0.0, 0.80, 0.14), mat=mats["Chrome"], rot_euler=(-0.38, 0.0, 0.0)))

    # Wide, muscular painted pickup lower body (full Raptor stance!)
    objs.append(
        add_beveled_box(
            "LowerBody",
            (0.76, 1.68, 0.22),
            (0.0, 0.0, 0.19),
            mat=mats["BodyPaint"],
            bevel_width=0.022,
            top_taper=(0.98, 0.99),
        )
    )

    # Signature bold matte-black Raptor widebody fender flares over all 4 wheel arches
    for y_idx, y_pos in enumerate((0.52, -0.54)):
        for x_idx, side in enumerate((-1.0, 1.0)):
            objs.append(
                add_box(
                    f"FenderFlare_{y_idx}_{x_idx}",
                    (0.11, 0.44, 0.17),
                    (side * 0.395, y_pos, 0.27),
                    mat=mats["DarkTrim"],
                )
            )

    # High sculpted Raptor hood (+Y) with unmistakable matte-black power-dome heat-extractor vent
    objs.append(
        add_beveled_box(
            "Hood",
            (0.72, 0.56, 0.11),
            (0.0, 0.56, 0.39),
            mat=mats["BodyPaint"],
            bevel_width=0.018,
            top_taper=(0.94, 0.96),
        )
    )
    objs.append(add_box("HoodVent", (0.28, 0.26, 0.032), (0.0, 0.54, 0.495), mat=mats["DarkTrim"]))

    # Wide Crew-Cab pickup cabin with crisp glass & generous flat painted roof for directional arrow
    objs.append(
        add_beveled_box(
            "Cabin",
            (0.72, 0.66, 0.26),
            (0.0, 0.04, 0.41),
            mat=mats["BodyPaint"],
            bevel_width=0.02,
            top_taper=(0.91, 0.88),
        )
    )
    objs.append(
        add_box(
            "Windshield",
            (0.60, 0.05, 0.20),
            (0.0, 0.35, 0.43),
            mat=mats["Glass"],
            rot_euler=(0.30, 0.0, 0.0),
        )
    )
    objs.append(add_box("RearCabGlass", (0.58, 0.04, 0.16), (0.0, -0.285, 0.46), mat=mats["Glass"]))
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"SideWin_{idx}", (0.04, 0.52, 0.16), (side * 0.345, 0.04, 0.46), mat=mats["Glass"]))
        # Rugged black side running boards between front & rear fenders
        objs.append(add_box(f"RunningBoard_{idx}", (0.09, 0.60, 0.045), (side * 0.41, -0.01, 0.17), mat=mats["DarkTrim"]))

    # Iconic Raptor Baja Chase Rack / Roll Bar behind cab with 4 glowing LED light pods
    objs.append(add_box("RollBarTop", (0.66, 0.06, 0.055), (0.0, -0.34, 0.61), mat=mats["DarkTrim"]))
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"RollBarPost_{idx}", (0.06, 0.07, 0.25), (side * 0.30, -0.34, 0.40), mat=mats["DarkTrim"]))
        objs.append(
            add_box(
                f"ChaseBrace_{idx}",
                (0.05, 0.30, 0.05),
                (side * 0.30, -0.50, 0.50),
                mat=mats["DarkTrim"],
                rot_euler=(-0.55, 0.0, 0.0),
            )
        )
    for idx, lx in enumerate((-0.21, -0.07, 0.07, 0.21)):
        objs.append(add_box(f"RoofPod_{idx}", (0.08, 0.05, 0.055), (lx, -0.31, 0.625), mat=mats["Headlight"]))

    # Wide, deep open matte-black pickup cargo bed (-Y) with painted bed walls & mounted spare Baja tire!
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"BedWall_{idx}", (0.085, 0.58, 0.16), (side * 0.335, -0.56, 0.37), mat=mats["BodyPaint"]))
        objs.append(add_box(f"BedRailCap_{idx}", (0.095, 0.58, 0.025), (side * 0.335, -0.56, 0.52), mat=mats["DarkTrim"]))
    objs.append(add_box("Tailgate", (0.74, 0.07, 0.17), (0.0, -0.82, 0.36), mat=mats["BodyPaint"]))
    # Signature black Raptor tailgate applique panel
    objs.append(add_box("TailgatePanel", (0.50, 0.035, 0.12), (0.0, -0.855, 0.39), mat=mats["DarkTrim"]))
    objs.append(add_box("BedFloor", (0.60, 0.52, 0.06), (0.0, -0.55, 0.34), mat=mats["DarkTrim"]))

    # Tilted off-road spare tire mounted visibly in the pickup bed (instant truck silhouette from 50° overhead!)
    objs.append(
        add_cylinder(
            "BedSpareTire",
            0.165,
            0.11,
            (0.0, -0.57, 0.43),
            mats["Rubber"],
            vertices=8,
            rot_euler=(0.45, 0.0, 0.0),
            bottom_aligned=False,
        )
    )
    objs.append(
        add_cylinder(
            "BedSpareHub",
            0.08,
            0.118,
            (0.0, -0.57, 0.43),
            mats["Chrome"],
            vertices=6,
            rot_euler=(0.45, 0.0, 0.0),
            bottom_aligned=False,
        )
    )

    # Bold matte-black Raptor front grille + 3 iconic amber marker LEDs + heavy Baja bumpers
    objs.append(add_box("RaptorGrille", (0.52, 0.05, 0.15), (0.0, 0.84, 0.32), mat=mats["DarkTrim"]))
    for idx, gx in enumerate((-0.14, 0.0, 0.14)):
        objs.append(add_box(f"GrilleAmber_{idx}", (0.065, 0.04, 0.035), (gx, 0.86, 0.445), mat=mats["LanternGlow"]))
    objs.append(add_box("FrontBumper", (0.80, 0.09, 0.09), (0.0, 0.865, 0.21), mat=mats["DarkTrim"]))
    objs.append(add_box("RearBumper", (0.80, 0.08, 0.08), (0.0, -0.865, 0.21), mat=mats["DarkTrim"]))

    # Bold C-clamp headlights & rear taillights
    _add_headlights(objs, 0.845, 0.30, 0.36, 0.13, 0.11, mats)
    _add_taillights(objs, -0.845, 0.30, 0.38, 0.11, 0.11, mats)

    # 4 chunky wide all-terrain Raptor tires with chrome beadlock rims
    objs.extend(add_wheel_pair(0.52, 0.39, 0.185, 0.145, mats["Rubber"], mats["Chrome"], "RaptorWheelF", segs=8))
    objs.extend(add_wheel_pair(-0.54, 0.39, 0.185, 0.145, mats["Rubber"], mats["Chrome"], "RaptorWheelR", segs=8))

    spec = VEHICLE_SPECS["car"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "car.glb"),
        asset_name="AmericaCar",
    )


def build_van():
    """Classic Retro American Camper / Surf Van (16 seats, 3c)."""
    reset_scene()
    mats = _make_america_materials()
    objs = []

    # Main boxy van body (set behind short protruding engine hood)
    objs.append(
        add_beveled_box(
            "VanBody",
            (0.84, 1.82, 0.56),
            (0.0, -0.22, 0.14),
            mat=mats["BodyPaint"],
            bevel_width=0.025,
            top_taper=(0.94, 0.96),
        )
    )
    # Distinctive narrower protruding short American engine hood (+Y)
    objs.append(
        add_beveled_box(
            "EngineHood",
            (0.70, 0.44, 0.32),
            (0.0, 0.88, 0.14),
            mat=mats["BodyPaint"],
            bevel_width=0.02,
            top_taper=(0.94, 0.90),
        )
    )

    # Twin contrasting cream/white roof stripes flanking the center arrow
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"RoofStripe_{idx}", (0.10, 1.62, 0.02), (side * 0.26, -0.22, 0.695), mat=mats["SurfCream"]))

    # Windshield & side passenger windows
    objs.append(
        add_box(
            "Windshield",
            (0.72, 0.06, 0.24),
            (0.0, 0.68, 0.44),
            mat=mats["Glass"],
            rot_euler=(0.18, 0.0, 0.0),
        )
    )
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"SideWin_{idx}", (0.04, 1.44, 0.20), (side * 0.415, -0.20, 0.44), mat=mats["Glass"]))
        objs.append(add_box(f"SideTrim_{idx}", (0.03, 1.74, 0.04), (side * 0.42, -0.22, 0.26), mat=mats["Chrome"]))

    # Rear window
    objs.append(add_box("RearWin", (0.58, 0.04, 0.18), (0.0, -1.12, 0.48), mat=mats["Glass"]))

    # Rear-mounted spare wheel (-Y)
    objs.append(
        add_cylinder(
            "SpareTire",
            radius=0.17,
            depth=0.10,
            loc_xyz=(0.0, -1.16, 0.34),
            mat=mats["Rubber"],
            vertices=10,
            rot_euler=(math.pi / 2.0, 0.0, 0.0),
            smooth=True,
            bottom_aligned=False,
        )
    )
    objs.append(
        add_cylinder(
            "SpareRim",
            radius=0.095,
            depth=0.11,
            loc_xyz=(0.0, -1.17, 0.34),
            mat=mats["Chrome"],
            vertices=8,
            rot_euler=(math.pi / 2.0, 0.0, 0.0),
            smooth=True,
            bottom_aligned=False,
        )
    )

    # Chrome grille & bumpers
    objs.append(add_box("Grille", (0.48, 0.04, 0.16), (0.0, 1.10, 0.26), mat=mats["Chrome"]))
    objs.append(add_box("FrontBumper", (0.76, 0.07, 0.08), (0.0, 1.12, 0.12), mat=mats["Chrome"]))
    objs.append(add_box("RearBumper", (0.86, 0.07, 0.08), (0.0, -1.15, 0.12), mat=mats["Chrome"]))

    _add_headlights(objs, 1.10, 0.26, 0.27, 0.12, 0.10, mats)
    _add_taillights(objs, -1.13, 0.33, 0.25, 0.11, 0.12, mats)

    objs.extend(add_wheel_pair(0.76, 0.37, 0.15, 0.11, mats["Rubber"], mats["Chrome"], "VanWheelF", segs=8))
    objs.extend(add_wheel_pair(-0.72, 0.37, 0.15, 0.11, mats["Rubber"], mats["Chrome"], "VanWheelR", segs=8))

    spec = VEHICLE_SPECS["van"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "van.glb"),
        asset_name="AmericaVan",
    )


def build_bus():
    """Iconic Long-Nose School / Metro Bus (24 seats, 3c)."""
    reset_scene()
    mats = _make_america_materials()
    objs = []

    # Main bus passenger cabin (clean long flat roof for directional arrow)
    objs.append(
        add_beveled_box(
            "BusCabin",
            (0.92, 2.16, 0.66),
            (0.0, -0.30, 0.14),
            mat=mats["BodyPaint"],
            bevel_width=0.025,
            top_taper=(0.94, 0.98),
        )
    )
    # Dramatic narrower protruding American long-nose engine hood (+Y)
    objs.append(
        add_beveled_box(
            "LongNoseHood",
            (0.66, 0.60, 0.38),
            (0.0, 1.06, 0.14),
            mat=mats["BodyPaint"],
            bevel_width=0.02,
            top_taper=(0.90, 0.90),
        )
    )

    # Flat/slightly-raked windshield & side window strips
    objs.append(
        add_box(
            "Windshield",
            (0.78, 0.05, 0.24),
            (0.0, 0.78, 0.54),
            mat=mats["Glass"],
            rot_euler=(0.06, 0.0, 0.0),
        )
    )
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"SideWin_{idx}", (0.04, 1.92, 0.22), (side * 0.455, -0.30, 0.54), mat=mats["Glass"]))
        objs.append(add_box(f"RubRail_{idx}", (0.03, 2.10, 0.05), (side * 0.46, -0.30, 0.32), mat=mats["DarkTrim"]))

    # Rear emergency window
    objs.append(add_box("RearWin", (0.58, 0.04, 0.22), (0.0, -1.37, 0.54), mat=mats["Glass"]))

    # Tiny amber corner warning flashers (front & rear top corners, keeping roof center clear)
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"WarnF_{idx}", (0.08, 0.06, 0.06), (side * 0.35, 0.76, 0.75), mat=mats["LanternGlow"]))
        objs.append(add_box(f"WarnR_{idx}", (0.08, 0.06, 0.06), (side * 0.35, -1.36, 0.75), mat=mats["LanternGlow"]))

    # Dark grille slats + heavy chrome bumpers
    objs.append(add_box("Grille", (0.48, 0.04, 0.20), (0.0, 1.36, 0.30), mat=mats["DarkTrim"]))
    objs.append(add_box("FrontBumper", (0.76, 0.08, 0.09), (0.0, 1.38, 0.14), mat=mats["Chrome"]))
    objs.append(add_box("RearBumper", (0.90, 0.08, 0.09), (0.0, -1.40, 0.14), mat=mats["Chrome"]))

    _add_headlights(objs, 1.36, 0.25, 0.31, 0.10, 0.09, mats)
    _add_taillights(objs, -1.38, 0.34, 0.30, 0.12, 0.12, mats)

    objs.extend(add_wheel_pair(0.95, 0.39, 0.16, 0.12, mats["Rubber"], mats["Chrome"], "BusWheelF", segs=8))
    objs.extend(add_wheel_pair(-0.88, 0.39, 0.16, 0.12, mats["Rubber"], mats["Chrome"], "BusWheelR", segs=8))

    spec = VEHICLE_SPECS["bus"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "bus.glb"),
        asset_name="AmericaBus",
    )


def build_coach():
    """Chrome Highway Cruiser Double-Decker (40 seats, 4c, 6 wheels)."""
    reset_scene()
    mats = _make_america_materials()
    objs = []

    # Sleek tall interstate double-decker hull (clean upper roof for directional arrow)
    objs.append(
        add_beveled_box(
            "CoachBody",
            (0.88, 3.70, 0.88),
            (0.0, 0.0, 0.14),
            mat=mats["BodyPaint"],
            bevel_width=0.03,
            top_taper=(0.95, 0.96),
        )
    )

    # Bright Chrome side/roof edge rails flanking the center roof arrow
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"RoofRail_{idx}", (0.07, 3.38, 0.035), (side * 0.35, -0.02, 1.00), mat=mats["Chrome"]))

    # Wraparound panoramic upper & lower front windshields
    objs.append(add_box("UpperWindshield", (0.80, 0.06, 0.24), (0.0, 1.83, 0.78), mat=mats["Glass"], rot_euler=(0.10, 0.0, 0.0)))
    objs.append(add_box("LowerWindshield", (0.80, 0.06, 0.22), (0.0, 1.84, 0.42), mat=mats["Glass"], rot_euler=(0.08, 0.0, 0.0)))
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"WrapGlass_{idx}", (0.05, 0.28, 0.24), (side * 0.425, 1.70, 0.78), mat=mats["Glass"]))

    # Double-decker side window bands & signature chrome side trim stripe
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"UpperWin_{idx}", (0.04, 3.24, 0.22), (side * 0.435, -0.06, 0.76), mat=mats["Glass"]))
        objs.append(add_box(f"LowerWin_{idx}", (0.04, 3.10, 0.20), (side * 0.44, -0.06, 0.42), mat=mats["Glass"]))
        objs.append(add_box(f"ChromeStripe_{idx}", (0.035, 3.62, 0.06), (side * 0.445, 0.0, 0.58), mat=mats["Chrome"]))

    # Rear upper window
    objs.append(add_box("RearWin", (0.68, 0.04, 0.22), (0.0, -1.84, 0.76), mat=mats["Glass"]))

    # Chrome highway grille & bumpers
    objs.append(add_box("Grille", (0.58, 0.04, 0.16), (0.0, 1.85, 0.25), mat=mats["Chrome"]))
    objs.append(add_box("FrontBumper", (0.88, 0.07, 0.08), (0.0, 1.87, 0.14), mat=mats["Chrome"]))
    objs.append(add_box("RearBumper", (0.88, 0.07, 0.08), (0.0, -1.87, 0.14), mat=mats["Chrome"]))

    _add_headlights(objs, 1.85, 0.34, 0.24, 0.13, 0.09, mats)
    _add_taillights(objs, -1.85, 0.33, 0.26, 0.14, 0.12, mats)

    # 6 sturdy wheels (1 front axle, 2 rear tandem axles)
    objs.extend(add_wheel_pair(1.24, 0.38, 0.16, 0.11, mats["Rubber"], mats["Chrome"], "CoachWheelF", segs=8))
    objs.extend(add_wheel_pair(-0.88, 0.38, 0.16, 0.11, mats["Rubber"], mats["Chrome"], "CoachWheelM", segs=8))
    objs.extend(add_wheel_pair(-1.34, 0.38, 0.16, 0.11, mats["Rubber"], mats["Chrome"], "CoachWheelR", segs=8))

    spec = VEHICLE_SPECS["coach"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "coach.glb"),
        asset_name="AmericaCoach",
    )


def build_ambulance():
    """Boxy US Fire-EMS Type-I Ambulance (8 seats, 2c)."""
    reset_scene()
    mats = _make_america_materials()
    objs = []

    # Wider, taller square boxy rear medical module (-Y) using BodyPaint
    objs.append(
        add_beveled_box(
            "MedicalModule",
            (0.88, 1.18, 0.66),
            (0.0, -0.34, 0.14),
            mat=mats["BodyPaint"],
            bevel_width=0.02,
        )
    )
    # Distinct narrower pickup truck cab (+Y)
    objs.append(
        add_beveled_box(
            "TruckCab",
            (0.66, 0.42, 0.44),
            (0.0, 0.44, 0.14),
            mat=mats["BodyPaint"],
            bevel_width=0.02,
            top_taper=(0.94, 0.90),
        )
    )
    objs.append(
        add_beveled_box(
            "TruckHood",
            (0.62, 0.30, 0.28),
            (0.0, 0.78, 0.14),
            mat=mats["BodyPaint"],
            bevel_width=0.018,
            top_taper=(0.92, 0.90),
        )
    )

    # Cab windshield & side cab windows
    objs.append(add_box("Windshield", (0.56, 0.05, 0.17), (0.0, 0.63, 0.37), mat=mats["Glass"], rot_euler=(0.14, 0.0, 0.0)))
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"CabWin_{idx}", (0.04, 0.26, 0.15), (side * 0.315, 0.44, 0.38), mat=mats["Glass"]))

    # Bold MedicalRed roof edge trim (leaves center roof clean & flat for arrow) & side stripes + crosses
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"RoofTrim_{idx}", (0.09, 1.14, 0.03), (side * 0.38, -0.34, 0.795), mat=mats["MedicalRed"]))
        objs.append(add_box(f"RedStripe_{idx}", (0.03, 1.16, 0.10), (side * 0.445, -0.34, 0.38), mat=mats["MedicalRed"]))
        # Side Red Cross
        objs.append(add_box(f"CrossV_{idx}", (0.035, 0.08, 0.22), (side * 0.45, -0.34, 0.50), mat=mats["MedicalRed"]))
        objs.append(add_box(f"CrossH_{idx}", (0.035, 0.22, 0.08), (side * 0.45, -0.34, 0.50), mat=mats["MedicalRed"]))

    # Rear stripe, rear medical cross & rear door glass
    objs.append(add_box("RearStripe", (0.86, 0.03, 0.10), (0.0, -0.935, 0.38), mat=mats["MedicalRed"]))
    objs.append(add_box("RearCrossV", (0.07, 0.035, 0.18), (0.0, -0.94, 0.54), mat=mats["MedicalRed"]))
    objs.append(add_box("RearCrossH", (0.18, 0.035, 0.07), (0.0, -0.94, 0.54), mat=mats["MedicalRed"]))
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"RearWin_{idx}", (0.20, 0.04, 0.16), (side * 0.24, -0.935, 0.56), mat=mats["Glass"]))

    # Wide red/blue emergency lightbar over cab/module front edge
    objs.append(add_box("LightbarBase", (0.72, 0.15, 0.05), (0.0, 0.22, 0.79), mat=mats["MedicalWhite"]))
    objs.append(add_box("LightbarRedL", (0.24, 0.14, 0.07), (-0.23, 0.22, 0.81), mat=mats["MedicalRed"]))
    objs.append(add_box("LightbarRedR", (0.24, 0.14, 0.07), (0.23, 0.22, 0.81), mat=mats["MedicalRed"]))
    objs.append(add_box("LightbarBlue", (0.18, 0.14, 0.07), (0.0, 0.22, 0.81), mat=mats["EmergencyBlue"]))

    # Chrome grille & bumpers
    objs.append(add_box("Grille", (0.42, 0.04, 0.15), (0.0, 0.93, 0.25), mat=mats["Chrome"]))
    objs.append(add_box("FrontBumper", (0.70, 0.07, 0.08), (0.0, 0.95, 0.12), mat=mats["Chrome"]))
    objs.append(add_box("RearBumper", (0.88, 0.07, 0.08), (0.0, -0.95, 0.12), mat=mats["Chrome"]))

    _add_headlights(objs, 0.93, 0.25, 0.26, 0.10, 0.08, mats)
    _add_taillights(objs, -0.93, 0.34, 0.25, 0.10, 0.12, mats)

    objs.extend(add_wheel_pair(0.62, 0.34, 0.15, 0.11, mats["Rubber"], mats["Chrome"], "AmbWheelF", segs=8))
    objs.extend(add_wheel_pair(-0.56, 0.39, 0.15, 0.11, mats["Rubber"], mats["Chrome"], "AmbWheelR", segs=8))

    spec = VEHICLE_SPECS["ambulance"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "ambulance.glb"),
        asset_name="AmericaAmbulance",
    )


def build_garage():
    """Red-Brick Firehouse / Parking Garage with dark bay mouth facing +Y."""
    reset_scene()
    mats = _make_america_materials()
    objs = []

    # Stone foundation plinth
    objs.append(add_box("Plinth", (1.02, 1.14, 0.08), (0.0, 0.0, 0.0), mat=mats["Stone"]))

    # Red-brick side walls & back wall framing the +Y exit mouth
    objs.append(add_box("BackWall", (0.98, 0.24, 0.68), (0.0, -0.43, 0.08), mat=mats["BrickRed"]))
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"SideWall_{idx}", (0.18, 0.88, 0.68), (side * 0.40, 0.11, 0.08), mat=mats["BrickRed"]))
        # Stone corner pilaster accent
        objs.append(add_box(f"Pilaster_{idx}", (0.12, 0.12, 0.68), (side * 0.44, 0.50, 0.08), mat=mats["Stone"]))

    # Dark interior bay mouth facing +Y
    objs.append(add_box("BayInterior", (0.64, 0.84, 0.54), (0.0, 0.10, 0.08), mat=mats["DarkTrim"]))
    # Rolled-up shutter door lip at top of bay mouth
    objs.append(add_box("DoorHeader", (0.68, 0.10, 0.08), (0.0, 0.50, 0.54), mat=mats["Chrome"]))

    # Red-brick upper facade + stone cornice lintel + parapet roof
    objs.append(add_box("UpperFacade", (0.98, 0.90, 0.16), (0.0, 0.10, 0.60), mat=mats["BrickRed"]))
    objs.append(add_beveled_box("Cornice", (1.04, 1.16, 0.09), (0.0, 0.0, 0.76), mat=mats["Stone"], bevel_width=0.015))
    # Firehouse plaque & flanking lantern sconces on +Y facade
    objs.append(add_box("SignPlaque", (0.44, 0.05, 0.09), (0.0, 0.55, 0.65), mat=mats["AccentGold"]))
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"Sconce_{idx}", (0.07, 0.06, 0.09), (side * 0.36, 0.56, 0.56), mat=mats["LanternGlow"]))

    spec = OBSTACLE_SPECS["garage"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "garage.glb"),
        asset_name="AmericaGarage",
    )


def _add_faceted_boulder_chunk(name, radius, loc_xyz, scale_xyz, seed, mat):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=radius)
    rng = random.Random(seed)
    sx, sy, sz = scale_xyz
    for v in bm.verts:
        jitter = 0.86 + 0.28 * rng.random()
        v.co.x *= sx * jitter
        v.co.y *= sy * jitter
        v.co.z *= sz * jitter
        if v.co.z < -radius * sz * 0.35:
            v.co.z = -radius * sz * 0.35
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _link_mesh_object(name, bm, mat=mat, loc_xyz=loc_xyz, smooth=False)


def build_boulder():
    """Granite Roadblock Boulder — chunky light-gray speckled granite boulder."""
    reset_scene()
    mats = _make_america_materials()
    objs = []

    objs.append(_add_faceted_boulder_chunk("MainGranite", 0.38, (0.0, 0.0, 0.22), (1.05, 1.15, 0.88), 101, mats["Stone"]))
    objs.append(_add_faceted_boulder_chunk("SideGranite", 0.25, (0.18, -0.14, 0.16), (0.95, 1.0, 0.82), 202, mats["GraniteSpeck"]))
    objs.append(_add_faceted_boulder_chunk("FrontPebble", 0.18, (-0.19, 0.20, 0.12), (1.0, 0.9, 0.78), 303, mats["GraniteSpeck"]))

    spec = OBSTACLE_SPECS["boulder"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "boulder.glb"),
        asset_name="AmericaBoulder",
    )


def build_prop_tree():
    """Classic Park Maple / Oak Tree — warm bark trunk + fluffy rounded canopy."""
    reset_scene()
    mats = _make_america_materials()
    objs = []

    # Warm bark trunk + root flare + two short upper branches
    objs.append(add_cylinder("TrunkBase", 0.13, 0.18, (0.0, 0.0, 0.0), mat=mats["Wood"], vertices=8, smooth=False))
    objs.append(add_cylinder("Trunk", 0.09, 0.56, (0.0, 0.0, 0.14), mat=mats["Wood"], vertices=8, smooth=False))
    objs.append(
        add_cylinder(
            "BranchL",
            0.05,
            0.28,
            (-0.10, 0.04, 0.56),
            mat=mats["Wood"],
            vertices=6,
            rot_euler=(0.2, -0.55, 0.0),
            smooth=False,
        )
    )
    objs.append(
        add_cylinder(
            "BranchR",
            0.05,
            0.26,
            (0.10, -0.04, 0.58),
            mat=mats["Wood"],
            vertices=6,
            rot_euler=(-0.15, 0.52, 0.0),
            smooth=False,
        )
    )

    # Fluffy rounded park canopy (green + subtle autumn-tinted puff)
    objs.append(add_sphere_canopy("CanopyCore", 0.34, (0.0, 0.0, 0.92), mat=mats["Foliage"], subdivisions=1, scale_xyz=(1.1, 1.1, 0.92)))
    objs.append(add_sphere_canopy("CanopyL", 0.25, (-0.20, 0.08, 0.84), mat=mats["Foliage"], subdivisions=1, scale_xyz=(1.0, 1.0, 0.88)))
    objs.append(add_sphere_canopy("CanopyR", 0.24, (0.20, -0.06, 0.86), mat=mats["AutumnFoliage"], subdivisions=1, scale_xyz=(1.0, 1.0, 0.88)))
    objs.append(add_sphere_canopy("CanopyTop", 0.22, (0.02, 0.04, 1.12), mat=mats["Foliage"], subdivisions=1, scale_xyz=(1.05, 1.05, 0.85)))

    spec = OBSTACLE_SPECS["prop_tree"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "prop_tree.glb"),
        preserve_aspect_fit=True,
        asset_name="AmericaTree",
    )


def build_prop_accent():
    """Retro Diner / Boulevard Streetlamp with twin warm globes & fire-hydrant base."""
    reset_scene()
    mats = _make_america_materials()
    objs = []

    # Compact stone sidewalk plinth
    objs.append(add_cylinder("Plinth", 0.28, 0.07, (0.0, 0.0, 0.0), mat=mats["Stone"], vertices=10, smooth=False))

    # Cast-iron boulevard lamp post + chrome collar + twin globe crossbar
    objs.append(add_cylinder("LampBase", 0.11, 0.18, (-0.06, 0.0, 0.07), mat=mats["DarkTrim"], vertices=8, smooth=False))
    objs.append(add_cylinder("LampPole", 0.045, 0.62, (-0.06, 0.0, 0.24), mat=mats["DarkTrim"], vertices=8, smooth=True))
    objs.append(add_cylinder("ChromeCollar", 0.06, 0.05, (-0.06, 0.0, 0.72), mat=mats["Chrome"], vertices=8, smooth=True))
    objs.append(add_box("Crossbar", (0.42, 0.05, 0.045), (-0.06, 0.0, 0.80), mat=mats["DarkTrim"]))

    # Twin warm boulevard globes
    for idx, side in enumerate((-1.0, 1.0)):
        gx = -0.06 + side * 0.18
        objs.append(add_cylinder(f"GlobeCup_{idx}", 0.05, 0.04, (gx, 0.0, 0.84), mat=mats["Chrome"], vertices=8, smooth=True))
        objs.append(add_sphere_canopy(f"Globe_{idx}", 0.095, (gx, 0.0, 0.94), mat=mats["LanternGlow"], subdivisions=1, scale_xyz=(1.0, 1.0, 1.0), flat_shade=False))

    # Subtle classic red fire hydrant next to the lamp post
    objs.append(add_cylinder("HydrantBody", 0.075, 0.22, (0.16, 0.06, 0.07), mat=mats["MedicalRed"], vertices=8, smooth=False))
    objs.append(add_cylinder("HydrantCap", 0.085, 0.05, (0.16, 0.06, 0.29), mat=mats["Chrome"], vertices=8, smooth=True))
    objs.append(add_box("HydrantNozzles", (0.19, 0.05, 0.05), (0.16, 0.06, 0.21), mat=mats["Chrome"]))

    spec = OBSTACLE_SPECS["prop_accent"]
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"],
        spec["nativeL"],
        os.path.join(OUT_DIR, "prop_accent.glb"),
        preserve_aspect_fit=True,
        asset_name="AmericaAccent",
    )


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    results = {
        "car": build_car(),
        "van": build_van(),
        "bus": build_bus(),
        "coach": build_coach(),
        "ambulance": build_ambulance(),
        "garage": build_garage(),
        "boulder": build_boulder(),
        "prop_tree": build_prop_tree(),
        "prop_accent": build_prop_accent(),
    }
    print("=== AMERICA KIT BUILD SUMMARY ===")
    for name, info in results.items():
        print(f"  {name:10s}: tris={info['tris']:3d}, dims={info['dims']}, z_min={info['z_min']}")


if __name__ == "__main__":
    main()
