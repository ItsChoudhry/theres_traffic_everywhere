"""Latin America Regional Blender 5.3.0 Asset Kit for There's Traffic Everywhere.

Generates 9 stylized, toy-like, colorful Latin American models in
`web/public/models/regions/latin_america/`:
  - car.glb        (Classic Slammed Lowrider Sedan)
  - van.glb        (Iconic Retro Split-Nose Combi Camper-Van)
  - bus.glb        (Colorful Colectivo / Chiva Bus)
  - coach.glb      (Grand Fiesta Double-Decker)
  - ambulance.glb  (Regional Rescue Ambulance Van)
  - garage.glb     (Pastel Stucco Archway Garage)
  - boulder.glb    (Volcanic Basalt Boulder)
  - prop_tree.glb  (Lush Tropical Palm / Jacaranda Tree)
  - prop_accent.glb(Colonial Iron Lamp Post)

Usage:
  PATH="/usr/bin:/bin" blender --background --python assets/blender/regions/latin_america.py
"""

import math
import os
import sys
import bmesh
import bpy
from mathutils import Euler, Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
BLENDER_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))
if BLENDER_DIR not in sys.path:
    sys.path.insert(0, BLENDER_DIR)

from kit_common import (  # noqa: E402
    OBSTACLE_SPECS,
    VEHICLE_SPECS,
    add_beveled_box,
    add_box,
    add_cylinder,
    add_roof_rack,
    add_sphere_canopy,
    add_wheel_pair,
    make_canonical_materials,
    make_material,
    normalize_and_export_glb,
    reset_scene,
)

REPO_ROOT = os.path.abspath(os.path.join(BLENDER_DIR, "..", ".."))
OUT_DIR = os.path.join(REPO_ROOT, "web", "public", "models", "regions", "latin_america")


def _make_regional_materials():
    mats = make_canonical_materials()
    mats["WarmCream"] = make_material("WarmCream", base_color=(0.97, 0.94, 0.85), roughness=0.38, coat=0.10)
    mats["SaddleLeather"] = make_material("SaddleLeather", base_color=(0.48, 0.24, 0.11), roughness=0.58)
    mats["PastelStucco"] = make_material("PastelStucco", base_color=(0.96, 0.82, 0.64), roughness=0.78)
    mats["Terracotta"] = make_material("Terracotta", base_color=(0.80, 0.34, 0.21), roughness=0.72)
    mats["Basalt"] = make_material("Basalt", base_color=(0.22, 0.24, 0.28), roughness=0.86)
    mats["JacarandaPurple"] = make_material("JacarandaPurple", base_color=(0.64, 0.34, 0.86), roughness=0.58)
    mats["TileBlue"] = make_material("TileBlue", base_color=(0.18, 0.48, 0.78), roughness=0.35, coat=0.15)
    mats["FestiveTeal"] = make_material("FestiveTeal", base_color=(0.12, 0.72, 0.68), roughness=0.38, coat=0.10)
    return mats


def _link_bmesh(name, bm, mat, loc_xyz=(0.0, 0.0, 0.0), rot_euler=(0.0, 0.0, 0.0), smooth=False):
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = Vector(loc_xyz)
    obj.rotation_euler = Euler(rot_euler, "XYZ")
    if mat is not None:
        obj.data.materials.append(mat)
    for poly in obj.data.polygons:
        poly.use_smooth = smooth
    return obj


def _add_wedge(name, size_xyz, loc_xyz, mat, taper_front=0.65, taper_back=1.0, rot_euler=(0.0, 0.0, 0.0)):
    """Add a 12-triangle box with independent Y-taper on top Z."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    sx, sy, sz = size_xyz
    for v in bm.verts:
        if v.co.z > 0:
            v.co.y *= taper_front if v.co.y > 0 else taper_back
        v.co.x *= sx
        v.co.y *= sy
        v.co.z = (v.co.z + 0.5) * sz
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _link_bmesh(name, bm, mat, loc_xyz=loc_xyz, rot_euler=rot_euler, smooth=False)


def build_car(out_path):
    """Classic Open-Top Chrome-Fin Slammed Lowrider Convertible (8 seats, 2c)."""
    reset_scene()
    m = _make_regional_materials()
    objs = []

    # Wide, slammed lowrider body chassis (bold candy paint perimeter!)
    objs.append(
        add_beveled_box(
            "Chassis",
            (0.86, 1.78, 0.20),
            (0.0, 0.0, 0.09),
            m["BodyPaint"],
            bevel_width=0.022,
            top_taper=(0.97, 0.99),
        )
    )

    # Long gleaming classic front hood (+Y) with twin chrome hood spears
    objs.append(
        add_beveled_box(
            "Hood",
            (0.80, 0.66, 0.085),
            (0.0, 0.53, 0.28),
            m["BodyPaint"],
            bevel_width=0.015,
            top_taper=(0.95, 0.96),
        )
    )
    objs.append(add_box("HoodSpearC", (0.045, 0.54, 0.022), (0.0, 0.55, 0.36), m["Chrome"]))
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"HoodRib_{idx}", (0.028, 0.50, 0.018), (side * 0.26, 0.53, 0.36), m["Chrome"]))

    # Painted door sills framing the open-top convertible cockpit (keeps rich BodyPaint color around seats!)
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"DoorWall_{idx}", (0.11, 0.72, 0.14), (side * 0.365, -0.08, 0.26), m["BodyPaint"]))
        objs.append(add_box(f"DoorChrome_{idx}", (0.04, 0.72, 0.028), (side * 0.395, -0.08, 0.395), m["Chrome"]))
        # Bold full-length chrome lowrider side trim spear
        objs.append(add_box(f"SideTrim_{idx}", (0.032, 1.62, 0.036), (side * 0.435, 0.0, 0.21), m["Chrome"]))

    # OPEN-TOP CONVERTIBLE COCKPIT (unmistakable from 50° overhead!)
    # Dark interior carpet floor & painted dashboard
    objs.append(add_box("CockpitFloor", (0.62, 0.66, 0.05), (0.0, -0.08, 0.22), m["DarkTrim"]))
    objs.append(add_box("Dashboard", (0.62, 0.12, 0.11), (0.0, 0.21, 0.28), m["BodyPaint"]))
    # Classic chrome-ring steering wheel on left side of dashboard
    objs.append(
        add_cylinder(
            "SteeringWheel",
            0.075,
            0.022,
            (-0.16, 0.12, 0.39),
            m["Chrome"],
            vertices=8,
            rot_euler=(0.75, 0.0, 0.0),
            bottom_aligned=False,
        )
    )
    # Plush rich SaddleLeather tufted convertible front & rear bench seats (keeps white arrow high-contrast!)
    objs.append(add_box("FrontSeatBase", (0.56, 0.18, 0.08), (0.0, 0.02, 0.26), m["SaddleLeather"]))
    objs.append(add_box("FrontSeatBack", (0.56, 0.07, 0.15), (0.0, -0.06, 0.28), m["SaddleLeather"], rot_euler=(-0.18, 0.0, 0.0)))
    objs.append(add_box("RearSeatBase", (0.56, 0.18, 0.08), (0.0, -0.26, 0.26), m["SaddleLeather"]))
    objs.append(add_box("RearSeatBack", (0.56, 0.07, 0.14), (0.0, -0.34, 0.28), m["SaddleLeather"], rot_euler=(-0.18, 0.0, 0.0)))
    # Folded cream convertible soft-top boot tucked neatly behind the rear seat
    objs.append(add_box("FoldedSoftTop", (0.68, 0.15, 0.09), (0.0, -0.44, 0.36), m["WarmCream"]))

    # Raked chrome-framed wrap-around convertible windshield (NO hard roof!)
    objs.append(
        add_box(
            "WindshieldGlass",
            (0.68, 0.038, 0.21),
            (0.0, 0.24, 0.37),
            m["Glass"],
            rot_euler=(0.48, 0.0, 0.0),
        )
    )
    objs.append(
        add_box(
            "WindshieldTopChrome",
            (0.72, 0.048, 0.036),
            (0.0, 0.19, 0.56),
            m["Chrome"],
            rot_euler=(0.48, 0.0, 0.0),
        )
    )
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(
            add_box(
                f"WindshieldPillar_{idx}",
                (0.042, 0.048, 0.22),
                (side * 0.35, 0.24, 0.37),
                m["Chrome"],
                rot_euler=(0.48, 0.0, 0.0),
            )
        )

    # Long rear trunk deck (-Y) flanked by dramatic flared chrome-trimmed tailfins
    objs.append(add_box("TrunkDeck", (0.64, 0.36, 0.075), (0.0, -0.68, 0.28), m["BodyPaint"]))
    objs.append(add_box("TrunkSpear", (0.04, 0.28, 0.02), (0.0, -0.68, 0.355), m["Chrome"]))
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(
            _add_wedge(
                f"Fin_{idx}",
                (0.12, 0.54, 0.19),
                (side * 0.37, -0.62, 0.29),
                m["BodyPaint"],
                taper_front=0.22,
                taper_back=1.0,
                rot_euler=(0.0, side * -0.16, side * -0.05),
            )
        )
        objs.append(
            add_box(
                f"FinChrome_{idx}",
                (0.04, 0.50, 0.032),
                (side * 0.395, -0.63, 0.47),
                m["Chrome"],
                rot_euler=(0.10, side * -0.16, side * -0.05),
            )
        )

    # Wide gleaming chrome front & rear bumpers + classic chrome egg-crate grille
    objs.append(add_box("FrontBumper", (0.92, 0.11, 0.095), (0.0, 0.89, 0.095), m["Chrome"]))
    objs.append(add_box("RearBumper", (0.92, 0.11, 0.095), (0.0, -0.89, 0.095), m["Chrome"]))
    objs.append(add_box("FrontGrille", (0.56, 0.04, 0.10), (0.0, 0.885, 0.21), m["Chrome"]))

    # Dual round headlights & rocket taillights
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_cylinder(f"Headlight_{idx}", 0.058, 0.045, (side * 0.31, 0.88, 0.24), m["Headlight"], vertices=6, rot_euler=(math.pi / 2.0, 0.0, 0.0), bottom_aligned=False))
        objs.append(add_cylinder(f"Taillight_{idx}", 0.052, 0.05, (side * 0.39, -0.88, 0.39), m["Taillight"], vertices=6, rot_euler=(math.pi / 2.0, 0.0, 0.0), bottom_aligned=False))

    # Classic lowrider whitewall tires + gold-accent wire-wheel hubs
    for y_idx, y_pos in enumerate((0.54, -0.52)):
        objs.extend(add_wheel_pair(y_pos, 0.39, 0.142, 0.10, m["Rubber"], m["AccentGold"], name_prefix=f"LowWheel_{y_idx}", segs=8))
        for x_idx, side in enumerate((-1.0, 1.0)):
            objs.append(
                add_cylinder(
                    f"Whitewall_{y_idx}_{x_idx}",
                    0.108,
                    0.104,
                    (side * 0.39, y_pos, 0.142),
                    m["MedicalWhite"],
                    vertices=8,
                    rot_euler=(0.0, math.pi / 2.0, 0.0),
                    bottom_aligned=False,
                )
            )

    spec = VEHICLE_SPECS["car"]
    # Slammed convertible silhouette (84% of nativeH -> well within ±20% validator band, arrow clears cleanly!)
    return normalize_and_export_glb(
        objs,
        spec["nativeW"],
        spec["nativeH"] * 0.84,
        spec["nativeL"],
        out_path,
        asset_name="Car_Lowrider",
    )


def build_van(out_path):
    """Iconic Two-Tone VW Combi Camper-Van (16 seats, 3c)."""
    reset_scene()
    m = _make_regional_materials()
    objs = []

    # Lower body (squad-colored BodyPaint) & rounded lower nose
    objs.append(add_beveled_box("LowerBody", (0.84, 2.20, 0.28), (0.0, -0.02, 0.12), m["BodyPaint"], bevel_width=0.024, top_taper=(0.98, 0.99)))
    objs.append(add_beveled_box("NoseLower", (0.76, 0.20, 0.24), (0.0, 1.06, 0.13), m["BodyPaint"], bevel_width=0.04, top_taper=(0.92, 0.86)))

    # Contrasting MedicalWhite upper cabin band & wraparound glass window belt
    objs.append(add_beveled_box("UpperCabin", (0.80, 2.16, 0.26), (0.0, -0.02, 0.39), m["MedicalWhite"], bevel_width=0.018, top_taper=(0.93, 0.95)))
    objs.append(add_box("SideGlass", (0.82, 1.80, 0.18), (0.0, -0.08, 0.43), m["Glass"]))

    # Rounded split-nose front windshield (angled back so it reads clearly from above)
    objs.append(add_box("FrontGlass", (0.68, 0.06, 0.18), (0.0, 1.02, 0.44), m["Glass"], rot_euler=(-0.22, 0.0, 0.0)))
    objs.append(add_box("SplitPillar", (0.055, 0.075, 0.20), (0.0, 1.03, 0.44), m["MedicalWhite"], rot_euler=(-0.22, 0.0, 0.0)))

    # Bold contrasting MedicalWhite upper roof border framing clean BodyPaint center roof for arrow
    objs.append(add_beveled_box("RoofBorder", (0.76, 2.06, 0.08), (0.0, -0.04, 0.62), m["MedicalWhite"], bevel_width=0.02, top_taper=(0.90, 0.94)))
    objs.append(add_beveled_box("RoofCenter", (0.58, 1.64, 0.035), (0.0, -0.06, 0.69), m["BodyPaint"], bevel_width=0.01, top_taper=(0.96, 0.96)))
    # Subtle side chrome roof drip rails
    objs.extend(add_roof_rack("RoofTrim", (0.68, 1.68, 0.025), (0.0, -0.06, 0.705), m["Chrome"], bar_count=0))

    # Classic VW front V-chevron (MedicalWhite arms starting at bottom-center nose and flaring outward/upward) + Chrome emblem
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(
            add_box(
                f"FrontChevron_{idx}",
                (0.055, 0.06, 0.34),
                (0.0, 1.135, 0.22),
                m["MedicalWhite"],
                rot_euler=(0.08, side * 0.96, 0.0),
            )
        )
    objs.append(add_cylinder("Emblem", 0.075, 0.035, (0.0, 1.155, 0.29), m["Chrome"], vertices=10, rot_euler=(math.pi / 2.0, 0.0, 0.0), bottom_aligned=False))

    # Round chrome-bezel headlights & taillights
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_cylinder(f"HeadlightBezel_{idx}", 0.082, 0.035, (side * 0.27, 1.13, 0.25), m["Chrome"], vertices=10, rot_euler=(math.pi / 2.0, 0.0, 0.0), bottom_aligned=False))
        objs.append(add_cylinder(f"Headlight_{idx}", 0.062, 0.045, (side * 0.27, 1.14, 0.25), m["Headlight"], vertices=10, rot_euler=(math.pi / 2.0, 0.0, 0.0), bottom_aligned=False))
        objs.append(add_box(f"Taillight_{idx}", (0.10, 0.04, 0.09), (side * 0.30, -1.13, 0.26), m["Taillight"]))

    # Chrome bumpers
    objs.append(add_beveled_box("FrontBumper", (0.86, 0.09, 0.08), (0.0, 1.16, 0.13), m["Chrome"], bevel_width=0.012))
    objs.append(add_beveled_box("RearBumper", (0.86, 0.09, 0.08), (0.0, -1.15, 0.13), m["Chrome"], bevel_width=0.012))

    # 4 wheels
    objs.extend(add_wheel_pair(0.72, 0.38, 0.155, 0.10, m["Rubber"], m["Chrome"], name_prefix="FrontWheel", segs=10))
    objs.extend(add_wheel_pair(-0.72, 0.38, 0.155, 0.10, m["Rubber"], m["Chrome"], name_prefix="RearWheel", segs=10))

    spec = VEHICLE_SPECS["van"]
    return normalize_and_export_glb(objs, spec["nativeW"], spec["nativeH"], spec["nativeL"], out_path, asset_name="Van_Combi")


def build_bus(out_path):
    """Colorful Chiva / Colectivo Fiesta Bus (24 seats, 3c)."""
    reset_scene()
    m = _make_regional_materials()
    objs = []

    # Main passenger cabin body
    objs.append(add_beveled_box("MainBody", (0.88, 2.36, 0.58), (0.0, -0.16, 0.16), m["BodyPaint"], bevel_width=0.025, top_taper=(0.94, 0.96)))
    # Classic rounded protruding bus nose at +Y + festive gold hood stripe
    objs.append(add_beveled_box("FrontHood", (0.74, 0.48, 0.34), (0.0, 1.16, 0.16), m["BodyPaint"], bevel_width=0.045, top_taper=(0.88, 0.84)))
    objs.append(add_box("HoodGoldStripe", (0.10, 0.38, 0.025), (0.0, 1.16, 0.495), m["AccentGold"]))
    objs.append(add_box("FrontGrille", (0.48, 0.05, 0.16), (0.0, 1.39, 0.28), m["Chrome"]))

    # Wraparound passenger windows & sloped front windshield
    objs.append(add_box("SideWindows", (0.90, 2.12, 0.22), (0.0, -0.16, 0.47), m["Glass"]))
    objs.append(add_box("FrontWindshield", (0.76, 0.06, 0.22), (0.0, 1.00, 0.53), m["Glass"], rot_euler=(-0.18, 0.0, 0.0)))

    # Festive Chiva multi-color stripes along sides
    objs.append(add_box("FestiveStripeGold", (0.90, 2.34, 0.055), (0.0, -0.16, 0.33), m["AccentGold"]))
    objs.append(add_box("FestiveStripeTeal", (0.90, 2.34, 0.045), (0.0, -0.16, 0.24), m["FestiveTeal"]))

    # Wooden-slat & gold perimeter roof cargo railing (center roof stays clean BodyPaint for arrow!)
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"RoofWoodSlat_{idx}", (0.075, 1.98, 0.03), (side * 0.33, -0.18, 0.74), m["Wood"]))
        objs.append(add_box(f"RoofGoldRail_{idx}", (0.032, 2.02, 0.032), (side * 0.37, -0.18, 0.80), m["AccentGold"]))
    objs.append(add_box("RoofGoldFront", (0.76, 0.035, 0.032), (0.0, 0.82, 0.80), m["AccentGold"]))
    objs.append(add_box("RoofGoldRear", (0.76, 0.035, 0.032), (0.0, -1.18, 0.80), m["AccentGold"]))
    for p_idx, (px, py) in enumerate(((-0.37, 0.82), (0.37, 0.82), (-0.37, -0.18), (0.37, -0.18), (-0.37, -1.18), (0.37, -1.18))):
        objs.append(add_box(f"RoofPost_{p_idx}", (0.03, 0.03, 0.065), (px, py, 0.74), m["AccentGold"]))

    # Rear roof ladder (-Y face)
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"LadderRail_{idx}", (0.03, 0.035, 0.56), (side * 0.14, -1.35, 0.24), m["Wood"]))
    for r_idx in range(4):
        objs.append(add_box(f"LadderRung_{r_idx}", (0.26, 0.03, 0.025), (0.0, -1.35, 0.32 + r_idx * 0.14), m["AccentGold"]))

    # Chrome bumpers
    objs.append(add_beveled_box("FrontBumper", (0.90, 0.10, 0.09), (0.0, 1.41, 0.15), m["Chrome"], bevel_width=0.015))
    objs.append(add_beveled_box("RearBumper", (0.90, 0.10, 0.09), (0.0, -1.36, 0.15), m["Chrome"], bevel_width=0.015))

    # Headlights & taillights
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_cylinder(f"Headlight_{idx}", 0.06, 0.04, (side * 0.28, 1.39, 0.27), m["Headlight"], vertices=8, rot_euler=(math.pi / 2.0, 0.0, 0.0), bottom_aligned=False))
        objs.append(add_box(f"Taillight_{idx}", (0.12, 0.04, 0.08), (side * 0.31, -1.35, 0.28), m["Taillight"]))

    # 4 heavy bus wheels
    objs.extend(add_wheel_pair(0.86, 0.40, 0.18, 0.11, m["Rubber"], m["Chrome"], name_prefix="FrontWheel", segs=10))
    objs.extend(add_wheel_pair(-0.82, 0.40, 0.18, 0.11, m["Rubber"], m["Chrome"], name_prefix="RearWheel", segs=10))

    spec = VEHICLE_SPECS["bus"]
    return normalize_and_export_glb(objs, spec["nativeW"], spec["nativeH"], spec["nativeL"], out_path, asset_name="Bus_Chiva")


def build_coach(out_path):
    """Grand Fiesta Double-Decker (40 seats, 4c)."""
    reset_scene()
    m = _make_regional_materials()
    objs = []

    # Lower deck & upper deck bodies
    objs.append(add_beveled_box("LowerDeck", (0.88, 3.66, 0.42), (0.0, 0.0, 0.18), m["BodyPaint"], bevel_width=0.02, top_taper=(0.98, 0.99)))
    objs.append(add_beveled_box("UpperDeck", (0.85, 3.58, 0.44), (0.0, -0.02, 0.59), m["BodyPaint"], bevel_width=0.024, top_taper=(0.94, 0.97)))

    # Festive gold & chrome beltline trim strip between decks
    objs.append(add_box("GoldBelt", (0.89, 3.64, 0.06), (0.0, 0.0, 0.57), m["AccentGold"]))
    objs.append(add_box("ChromeTrim", (0.90, 3.68, 0.03), (0.0, 0.0, 0.22), m["Chrome"]))

    # Bright AccentGold & Chrome festive trim rails along upper deck edges (clean center roof for arrow!)
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"UpperGoldRail_{idx}", (0.035, 3.30, 0.035), (side * 0.37, -0.04, 1.04), m["AccentGold"]))
        objs.append(add_box(f"UpperChromeStrip_{idx}", (0.025, 3.26, 0.022), (side * 0.33, -0.04, 1.025), m["Chrome"]))
    objs.append(add_box("UpperGoldFront", (0.76, 0.035, 0.035), (0.0, 1.60, 1.04), m["AccentGold"]))
    objs.append(add_box("UpperGoldRear", (0.76, 0.035, 0.035), (0.0, -1.68, 1.04), m["AccentGold"]))

    # Lower & upper window bands
    objs.append(add_box("LowerGlass", (0.90, 3.24, 0.18), (0.0, -0.04, 0.36), m["Glass"]))
    objs.append(add_box("UpperGlass", (0.87, 3.26, 0.20), (0.0, -0.02, 0.72), m["Glass"]))
    objs.append(add_box("FrontGlassLower", (0.76, 0.06, 0.22), (0.0, 1.82, 0.38), m["Glass"]))
    objs.append(add_box("FrontGlassUpper", (0.74, 0.06, 0.22), (0.0, 1.77, 0.75), m["Glass"], rot_euler=(-0.10, 0.0, 0.0)))

    # Chrome grille & bumpers
    objs.append(add_beveled_box("FrontBumper", (0.90, 0.10, 0.09), (0.0, 1.86, 0.16), m["Chrome"], bevel_width=0.015))
    objs.append(add_beveled_box("RearBumper", (0.90, 0.10, 0.09), (0.0, -1.86, 0.16), m["Chrome"], bevel_width=0.015))
    objs.append(add_box("FrontGrille", (0.48, 0.04, 0.12), (0.0, 1.84, 0.24), m["Chrome"]))

    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_cylinder(f"Headlight_{idx}", 0.06, 0.04, (side * 0.31, 1.85, 0.24), m["Headlight"], vertices=8, rot_euler=(math.pi / 2.0, 0.0, 0.0), bottom_aligned=False))
        objs.append(add_box(f"Taillight_{idx}", (0.12, 0.04, 0.09), (side * 0.32, -1.84, 0.28), m["Taillight"]))

    # 6 wheels (1 front axle, 2 rear tandem axles)
    objs.extend(add_wheel_pair(1.22, 0.40, 0.185, 0.11, m["Rubber"], m["Chrome"], name_prefix="FrontWheel", segs=8))
    objs.extend(add_wheel_pair(-0.82, 0.40, 0.185, 0.11, m["Rubber"], m["Chrome"], name_prefix="MidWheel", segs=8))
    objs.extend(add_wheel_pair(-1.32, 0.40, 0.185, 0.11, m["Rubber"], m["Chrome"], name_prefix="RearWheel", segs=8))

    spec = VEHICLE_SPECS["coach"]
    return normalize_and_export_glb(objs, spec["nativeW"], spec["nativeH"], spec["nativeL"], out_path, asset_name="Coach_Fiesta")


def build_ambulance(out_path):
    """Regional Rescue Ambulance Van (8 seats, 2c)."""
    reset_scene()
    m = _make_regional_materials()
    objs = []

    # Main rescue box + cab in BodyPaint (with crisp MedicalWhite roof & MedicalRed rescue accents)
    objs.append(add_beveled_box("RearBox", (0.86, 1.24, 0.56), (0.0, -0.28, 0.16), m["BodyPaint"], bevel_width=0.02, top_taper=(0.95, 0.97)))
    objs.append(add_beveled_box("Cab", (0.80, 0.62, 0.46), (0.0, 0.58, 0.16), m["BodyPaint"], bevel_width=0.02, top_taper=(0.92, 0.85)))
    objs.append(add_box("CabWindshield", (0.72, 0.08, 0.20), (0.0, 0.78, 0.46), m["Glass"], rot_euler=(-0.35, 0.0, 0.0)))
    objs.append(add_box("CabSideGlass", (0.82, 0.36, 0.18), (0.0, 0.54, 0.44), m["Glass"]))

    # Crisp white roof cap & MedicalRed wraparound stripe
    objs.append(add_box("MedicalStripe", (0.88, 1.82, 0.07), (0.0, -0.02, 0.34), m["MedicalRed"]))
    objs.append(add_box("RoofCap", (0.76, 1.12, 0.04), (0.0, -0.28, 0.71), m["MedicalWhite"]))

    # Bold MedicalRed crosses on left & right sides
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"CrossV_{idx}", (0.03, 0.09, 0.24), (side * 0.435, -0.28, 0.45), m["MedicalRed"]))
        objs.append(add_box(f"CrossH_{idx}", (0.03, 0.24, 0.09), (side * 0.435, -0.28, 0.45), m["MedicalRed"]))

    # Roof emergency lightbar (forward of center so directional arrow stays clear)
    objs.append(add_box("LightbarBase", (0.56, 0.14, 0.04), (0.0, 0.36, 0.72), m["Chrome"]))
    objs.append(add_box("LightbarRedL", (0.18, 0.12, 0.07), (-0.18, 0.36, 0.75), m["MedicalRed"]))
    objs.append(add_box("LightbarRedR", (0.18, 0.12, 0.07), (0.18, 0.36, 0.75), m["MedicalRed"]))
    objs.append(add_box("LightbarCenter", (0.14, 0.12, 0.07), (0.0, 0.36, 0.75), m["Headlight"]))

    # Chrome bumpers & grille
    objs.append(add_beveled_box("FrontBumper", (0.86, 0.09, 0.08), (0.0, 0.90, 0.14), m["Chrome"], bevel_width=0.012))
    objs.append(add_beveled_box("RearBumper", (0.86, 0.09, 0.08), (0.0, -0.90, 0.14), m["Chrome"], bevel_width=0.012))
    objs.append(add_box("Grille", (0.44, 0.04, 0.10), (0.0, 0.89, 0.26), m["Chrome"]))

    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_cylinder(f"Headlight_{idx}", 0.055, 0.04, (side * 0.28, 0.89, 0.26), m["Headlight"], vertices=8, rot_euler=(math.pi / 2.0, 0.0, 0.0), bottom_aligned=False))
        objs.append(add_box(f"Taillight_{idx}", (0.10, 0.04, 0.09), (side * 0.30, -0.89, 0.26), m["Taillight"]))

    objs.extend(add_wheel_pair(0.56, 0.38, 0.155, 0.10, m["Rubber"], m["Chrome"], name_prefix="FrontWheel", segs=10))
    objs.extend(add_wheel_pair(-0.52, 0.38, 0.155, 0.10, m["Rubber"], m["Chrome"], name_prefix="RearWheel", segs=10))

    spec = VEHICLE_SPECS["ambulance"]
    return normalize_and_export_glb(objs, spec["nativeW"], spec["nativeH"], spec["nativeL"], out_path, asset_name="Ambulance_Rescue")


def build_garage(out_path):
    """Pastel Stucco Archway Garage — dark arched exit facing +Y."""
    reset_scene()
    m = _make_regional_materials()
    objs = []

    # Stone foundation plinth
    objs.append(add_box("Plinth", (1.02, 1.12, 0.06), (0.0, 0.0, 0.0), m["Stone"]))

    # Left, right, and rear pastel stucco walls framing the +Y tunnel opening
    objs.append(add_box("WallLeft", (0.20, 1.04, 0.62), (-0.39, 0.0, 0.06), m["PastelStucco"]))
    objs.append(add_box("WallRight", (0.20, 1.04, 0.62), (0.39, 0.0, 0.06), m["PastelStucco"]))
    objs.append(add_box("WallBack", (0.98, 0.18, 0.64), (0.0, -0.44, 0.06), m["PastelStucco"]))
    objs.append(add_box("HeaderWall", (0.98, 1.04, 0.18), (0.0, 0.0, 0.52), m["PastelStucco"]))

    # Dark arched exit mouth interior facing +Y
    objs.append(add_box("DarkTunnel", (0.58, 0.86, 0.46), (0.0, 0.08, 0.06), m["DarkTrim"]))
    objs.append(add_cylinder("TunnelArch", 0.29, 0.86, (0.0, 0.08, 0.50), m["DarkTrim"], vertices=12, rot_euler=(math.pi / 2.0, 0.0, 0.0), bottom_aligned=False))

    # Colonial stucco arch keystone & side trim pilasters
    objs.append(add_box("Keystone", (0.14, 0.08, 0.12), (0.0, 0.53, 0.60), m["WarmCream"]))
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_box(f"Pilaster_{idx}", (0.12, 0.08, 0.52), (side * 0.37, 0.52, 0.06), m["WarmCream"]))
        # Flanking warm colonial lanterns
        objs.append(add_box(f"LanternBracket_{idx}", (0.04, 0.08, 0.04), (side * 0.38, 0.56, 0.44), m["DarkTrim"]))
        objs.append(add_cylinder(f"LanternGlobe_{idx}", 0.045, 0.08, (side * 0.38, 0.59, 0.46), m["LanternGlow"], vertices=8, bottom_aligned=False))

    # Terracotta pitched roof tiles
    objs.append(_add_wedge("TerracottaRoof", (1.06, 1.16, 0.18), (0.0, 0.0, 0.68), m["Terracotta"], taper_front=0.82, taper_back=0.82))
    objs.append(add_box("RoofRidge", (0.98, 0.16, 0.06), (0.0, 0.0, 0.84), m["Terracotta"]))

    spec = OBSTACLE_SPECS["garage"]
    return normalize_and_export_glb(objs, spec["nativeW"], spec["nativeH"], spec["nativeL"], out_path, asset_name="Garage_Colonial")


def build_boulder(out_path):
    """Volcanic Basalt Boulder with warm mossy highlights."""
    reset_scene()
    m = _make_regional_materials()
    objs = []

    # Main chunky volcanic basalt rock (flattened bottom so it grounds cleanly)
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=0.46)
    for v in bm.verts:
        # Organic volcanic angularity
        bump = 1.0 + 0.12 * math.sin(v.co.x * 6.0) * math.cos(v.co.y * 5.0)
        v.co.x *= 0.92 * bump
        v.co.y *= 1.06 * bump
        v.co.z *= 0.72 * bump
        if v.co.z < -0.22:
            v.co.z = -0.22
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    objs.append(_link_bmesh("BasaltCore", bm, m["Basalt"], loc_xyz=(0.0, 0.0, 0.22), smooth=False))

    # Secondary basalt rock lobes
    objs.append(add_sphere_canopy("BasaltLobeA", 0.24, (-0.22, 0.18, 0.16), m["Basalt"], subdivisions=1, scale_xyz=(1.0, 1.1, 0.75), flat_shade=True))
    objs.append(add_sphere_canopy("BasaltLobeB", 0.20, (0.24, -0.20, 0.14), m["Stone"], subdivisions=1, scale_xyz=(1.1, 0.9, 0.70), flat_shade=True))

    # Warm mossy highlights on top/flanks
    objs.append(add_sphere_canopy("MossPatchA", 0.16, (-0.08, 0.05, 0.44), m["Foliage"], subdivisions=1, scale_xyz=(1.3, 1.0, 0.45), flat_shade=True))
    objs.append(add_sphere_canopy("MossPatchB", 0.12, (0.16, 0.14, 0.34), m["Foliage"], subdivisions=1, scale_xyz=(1.1, 1.2, 0.40), flat_shade=True))

    spec = OBSTACLE_SPECS["boulder"]
    return normalize_and_export_glb(objs, spec["nativeW"], spec["nativeH"], spec["nativeL"], out_path, asset_name="Boulder_Basalt")


def build_prop_tree(out_path):
    """Lush Tropical Palm / Jacaranda Tree (<= 600 tris)."""
    reset_scene()
    m = _make_regional_materials()
    objs = []

    # Small stone planter ring
    objs.append(add_cylinder("Planter", 0.22, 0.09, (0.0, 0.0, 0.0), m["Stone"], vertices=10, smooth=False, bottom_aligned=True))

    # Curved warm wooden trunk (4 stacked angled segments)
    segments = [
        (0.11, 0.24, (0.0, 0.0, 0.07), (0.06, 0.04, 0.0)),
        (0.095, 0.26, (0.015, 0.02, 0.29), (0.10, -0.04, 0.0)),
        (0.08, 0.26, (0.005, 0.05, 0.52), (-0.06, -0.08, 0.0)),
        (0.065, 0.24, (-0.015, 0.04, 0.74), (-0.12, 0.04, 0.0)),
    ]
    for idx, (rad, depth, loc, rot) in enumerate(segments):
        objs.append(add_cylinder(f"Trunk_{idx}", rad, depth, loc, m["Wood"], vertices=8, rot_euler=rot, smooth=True, bottom_aligned=True))

    # Lush tropical & jacaranda blossom canopy clusters
    objs.append(add_sphere_canopy("CanopyCore", 0.34, (0.0, 0.02, 1.06), m["Foliage"], subdivisions=1, scale_xyz=(1.22, 1.18, 0.72), flat_shade=True))
    objs.append(add_sphere_canopy("CanopyLobeA", 0.24, (0.24, 0.14, 0.98), m["Foliage"], subdivisions=1, scale_xyz=(1.1, 1.1, 0.68), flat_shade=True))
    objs.append(add_sphere_canopy("CanopyLobeB", 0.24, (-0.24, -0.10, 1.00), m["Foliage"], subdivisions=1, scale_xyz=(1.1, 1.1, 0.68), flat_shade=True))
    objs.append(add_sphere_canopy("JacarandaTop", 0.22, (-0.06, 0.18, 1.14), m["JacarandaPurple"], subdivisions=1, scale_xyz=(1.15, 1.05, 0.62), flat_shade=True))
    objs.append(add_sphere_canopy("JacarandaSide", 0.18, (0.18, -0.18, 1.06), m["JacarandaPurple"], subdivisions=1, scale_xyz=(1.1, 1.1, 0.60), flat_shade=True))

    spec = OBSTACLE_SPECS["prop_tree"]
    return normalize_and_export_glb(objs, spec["nativeW"], spec["nativeH"], spec["nativeL"], out_path, asset_name="Prop_TropicalTree")


def build_prop_accent(out_path):
    """Colonial Iron Lamp Post with glowing warm globe & colorful tile base."""
    reset_scene()
    m = _make_regional_materials()
    objs = []

    # Colorful colonial tile pedestal base
    objs.append(add_box("TileBase", (0.36, 0.36, 0.14), (0.0, 0.0, 0.0), m["TileBlue"]))
    objs.append(add_box("BaseCap", (0.40, 0.40, 0.04), (0.0, 0.0, 0.14), m["Terracotta"]))

    # Wrought-iron post + gold decorative collars
    objs.append(add_cylinder("IronBaseCone", 0.11, 0.14, (0.0, 0.0, 0.18), m["DarkTrim"], vertices=10, smooth=False, bottom_aligned=True))
    objs.append(add_cylinder("IronShaft", 0.05, 0.46, (0.0, 0.0, 0.30), m["DarkTrim"], vertices=10, smooth=True, bottom_aligned=True))
    objs.append(add_cylinder("GoldCollarMid", 0.075, 0.04, (0.0, 0.0, 0.50), m["AccentGold"], vertices=10, smooth=True, bottom_aligned=True))
    objs.append(add_cylinder("GoldCollarTop", 0.085, 0.04, (0.0, 0.0, 0.72), m["AccentGold"], vertices=10, smooth=True, bottom_aligned=True))

    # Decorative wrought-iron cross-arm brackets
    objs.append(add_box("BracketArm", (0.46, 0.045, 0.045), (0.0, 0.0, 0.74), m["DarkTrim"]))

    # Twin glowing colonial lantern globes + central finial globe
    for idx, side in enumerate((-1.0, 1.0)):
        objs.append(add_cylinder(f"LanternCup_{idx}", 0.06, 0.03, (side * 0.21, 0.0, 0.78), m["AccentGold"], vertices=8, bottom_aligned=True))
        objs.append(add_sphere_canopy(f"LanternGlobe_{idx}", 0.085, (side * 0.21, 0.0, 0.87), m["LanternGlow"], subdivisions=1, scale_xyz=(1.0, 1.0, 1.15), flat_shade=False))
        objs.append(add_cylinder(f"LanternCap_{idx}", 0.075, 0.04, (side * 0.21, 0.0, 0.96), m["DarkTrim"], vertices=8, bottom_aligned=True))

    spec = OBSTACLE_SPECS["prop_accent"]
    return normalize_and_export_glb(objs, spec["nativeW"], spec["nativeH"], spec["nativeL"], out_path, asset_name="Prop_ColonialLamp")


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
    for name, fn in builders:
        out_path = os.path.join(OUT_DIR, f"{name}.glb")
        stats = fn(out_path)
        print(f"[latin_america] {name}.glb -> tris={stats['tris']} dims={stats['dims']} z_min={stats['z_min']}")


if __name__ == "__main__":
    main()
