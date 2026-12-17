"""East Asia Regional Blender 5.3.0 Asset Kit Generator for There's Traffic Everywhere.

Generates 9 stylized toy-like East Asian models into `web/public/models/regions/east_asia/`:
- Vehicles (<= 900 tris): car.glb (Kei Car), van.glb (Kei Microvan), bus.glb (Tokyo City Bus),
  coach.glb (Double-Decker Sightseeing), ambulance.glb (Japanese High-Roof EMS Van)
- Obstacles & Props (<= 600 tris): garage.glb (Pagoda-Eave Garage), boulder.glb (Mossy Temple Boulder),
  prop_tree.glb (Sakura Cherry Blossom Tree), prop_accent.glb (Stone & Red Paper Lantern Post)

Usage:
  PATH="/usr/bin:/bin" blender --background --python assets/blender/regions/east_asia.py
"""

import math
import os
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
OUT_DIR = os.path.join(REPO_ROOT, "web", "public", "models", "regions", "east_asia")


def _extra_materials():
    """Return canonical materials plus East-Asia-specific accent materials."""
    mats = make_canonical_materials()
    mats["TunnelDark"] = make_material("TunnelDark", (0.05, 0.07, 0.11), roughness=0.95)
    mats["PagodaCrimson"] = make_material("PagodaCrimson", (0.86, 0.16, 0.15), roughness=0.40, coat=0.10)
    mats["PagodaWall"] = make_material("PagodaWall", (0.93, 0.90, 0.84), roughness=0.72)
    mats["TempleSlate"] = make_material("TempleSlate", (0.48, 0.53, 0.60), roughness=0.82)
    mats["SakuraPink"] = make_material("SakuraPink", (0.98, 0.64, 0.76), roughness=0.62)
    mats["SakuraLight"] = make_material("SakuraLight", (1.00, 0.82, 0.88), roughness=0.60)
    return mats


def _export_vehicle(name, objs):
    spec = VEHICLE_SPECS[name]
    return normalize_and_export_glb(
        objs,
        target_w=spec["nativeW"],
        target_h=spec["nativeH"],
        target_l=spec["nativeL"],
        out_path=os.path.join(OUT_DIR, f"{name}.glb"),
        preserve_aspect_fit=False,
        asset_name=f"EastAsia_{name}",
    )


def _export_obstacle(name, objs, preserve_aspect_fit=False):
    spec = OBSTACLE_SPECS[name]
    return normalize_and_export_glb(
        objs,
        target_w=spec["nativeW"],
        target_h=spec["nativeH"],
        target_l=spec["nativeL"],
        out_path=os.path.join(OUT_DIR, f"{name}.glb"),
        preserve_aspect_fit=preserve_aspect_fit,
        asset_name=f"EastAsia_{name}",
    )


def build_car():
    """Iconic Japanese Kei Taxi / Micro-Box (boxy cabin, white roof border trim, golden taxi lantern)."""
    reset_scene()
    mats = _extra_materials()
    objs = []

    # Lower body hull (short stubby hood at +Y, upright hatchback at -Y)
    objs.append(add_beveled_box("LowerBody", (0.86, 1.76, 0.30), (0.0, 0.0, 0.12), mats["BodyPaint"], bevel_width=0.03))
    # Tall boxy Kei cabin (leaves clean flat center roof for directional arrow)
    objs.append(
        add_beveled_box(
            "Cabin",
            (0.80, 1.32, 0.34),
            (0.0, -0.12, 0.38),
            mats["BodyPaint"],
            bevel_width=0.03,
            top_taper=(0.94, 0.92),
        )
    )

    # Crisp contrasting white/cream roof border trim (leaves center roof wide open for arrow)
    objs.append(add_box("RoofTrim_L", (0.05, 1.16, 0.022), (-0.345, -0.12, 0.712), mats["MedicalWhite"]))
    objs.append(add_box("RoofTrim_R", (0.05, 1.16, 0.022), (0.345, -0.12, 0.712), mats["MedicalWhite"]))
    objs.append(add_box("RoofTrim_F", (0.74, 0.05, 0.022), (0.0, 0.44, 0.712), mats["MedicalWhite"]))
    objs.append(add_box("RoofTrim_B", (0.74, 0.05, 0.022), (0.0, -0.68, 0.712), mats["MedicalWhite"]))

    # Glowing golden-amber roof taxi lantern perched cleanly right above the front windshield
    objs.append(add_box("TaxiLanternBase", (0.20, 0.11, 0.024), (0.0, 0.36, 0.725), mats["AccentGold"]))
    objs.append(
        add_beveled_box(
            "TaxiLanternGlow",
            (0.18, 0.095, 0.065),
            (0.0, 0.36, 0.745),
            mats["LanternGlow"],
            bevel_width=0.015,
            top_taper=(0.78, 0.75),
        )
    )

    # Bumpers & front grille
    objs.append(add_box("FrontBumper", (0.84, 0.10, 0.11), (0.0, 0.87, 0.11), mats["DarkTrim"]))
    objs.append(add_box("RearBumper", (0.84, 0.10, 0.11), (0.0, -0.87, 0.11), mats["DarkTrim"]))
    objs.append(add_box("Grille", (0.36, 0.04, 0.10), (0.0, 0.88, 0.22), mats["DarkTrim"]))

    # Cute round headlights (+Y forward)
    for idx, sx in enumerate((-0.29, 0.29)):
        objs.append(
            add_cylinder(
                f"Headlight_{idx}",
                radius=0.075,
                depth=0.06,
                loc_xyz=(sx, 0.87, 0.28),
                mat=mats["Headlight"],
                vertices=10,
                rot_euler=(math.pi / 2.0, 0.0, 0.0),
                bottom_aligned=False,
            )
        )

    # Taillights (-Y rear)
    for idx, sx in enumerate((-0.31, 0.31)):
        objs.append(add_box(f"Taillight_{idx}", (0.14, 0.05, 0.09), (sx, -0.87, 0.27), mats["Taillight"]))

    # Upright panoramic windshields & side windows + tiny side mirrors
    objs.append(
        add_box(
            "Windshield",
            (0.68, 0.08, 0.24),
            (0.0, 0.49, 0.43),
            mats["Glass"],
            rot_euler=(-0.16, 0.0, 0.0),
        )
    )
    objs.append(
        add_box(
            "RearWindow",
            (0.66, 0.06, 0.22),
            (0.0, -0.75, 0.43),
            mats["Glass"],
            rot_euler=(0.12, 0.0, 0.0),
        )
    )
    for idx, sx in enumerate((-0.385, 0.385)):
        objs.append(add_box(f"SideGlass_{idx}", (0.05, 0.98, 0.21), (sx, -0.12, 0.44), mats["Glass"]))
        objs.append(add_box(f"Mirror_{idx}", (0.09, 0.065, 0.055), (sx * 1.17, 0.43, 0.41), mats["DarkTrim"]))

    # 4 wheels
    objs.extend(add_wheel_pair(0.56, 0.39, 0.14, 0.11, mats["Rubber"], mats["Chrome"], "FrontWheel", segs=10))
    objs.extend(add_wheel_pair(-0.56, 0.39, 0.14, 0.11, mats["Rubber"], mats["Chrome"], "RearWheel", segs=10))

    return _export_vehicle("car", objs)


def build_van():
    """Cabover Japanese Kei Microvan / Ramen Van (ultra-flat front, striped wood/red side awning rim)."""
    reset_scene()
    mats = _extra_materials()
    objs = []

    # Lower boxy cab-over body (slightly tucked width so side awning rim pops cleanly)
    objs.append(add_beveled_box("LowerBody", (0.80, 2.28, 0.32), (0.0, 0.0, 0.12), mats["BodyPaint"], bevel_width=0.025))
    # High boxy roof cabin (clean flat BodyPaint center roof for arrow)
    objs.append(
        add_beveled_box(
            "UpperCabin",
            (0.78, 2.22, 0.34),
            (0.0, -0.02, 0.40),
            mats["BodyPaint"],
            bevel_width=0.025,
            top_taper=(0.95, 0.97),
        )
    )

    # Cute striped wooden/red mini side awning rim tucked along upper roof edges
    for side_idx, (sx, tilt) in enumerate(((-0.40, 0.38), (0.40, -0.38))):
        objs.append(add_box(f"AwningRail_{side_idx}", (0.045, 1.78, 0.032), (sx, -0.08, 0.675), mats["Wood"]))
        for seg_idx in range(7):
            wy = 0.67 - seg_idx * 0.25
            seg_mat = mats["MedicalRed"] if (seg_idx % 2 == 0) else mats["Wood"]
            ax = sx + (-0.05 if side_idx == 0 else 0.05)
            objs.append(
                add_box(
                    f"AwningSlat_{side_idx}_{seg_idx}",
                    (0.11, 0.23, 0.028),
                    (ax, wy, 0.642),
                    seg_mat,
                    rot_euler=(0.0, tilt, 0.0),
                )
            )

    # Bumpers & ultra-flat vertical cabover grille
    objs.append(add_box("FrontBumper", (0.80, 0.09, 0.10), (0.0, 1.14, 0.11), mats["DarkTrim"]))
    objs.append(add_box("RearBumper", (0.80, 0.09, 0.10), (0.0, -1.14, 0.11), mats["DarkTrim"]))
    objs.append(add_box("FrontGrille", (0.40, 0.04, 0.10), (0.0, 1.14, 0.25), mats["DarkTrim"]))

    # Cute round cab-over headlights
    for idx, sx in enumerate((-0.27, 0.27)):
        objs.append(
            add_cylinder(
                f"Headlight_{idx}",
                radius=0.068,
                depth=0.05,
                loc_xyz=(sx, 1.14, 0.27),
                mat=mats["Headlight"],
                vertices=10,
                rot_euler=(math.pi / 2.0, 0.0, 0.0),
                bottom_aligned=False,
            )
        )
        objs.append(add_box(f"Taillight_{idx}", (0.12, 0.05, 0.11), (sx, -1.14, 0.26), mats["Taillight"]))

    # Ultra-flat vertical cab-over windshield & rear glass
    objs.append(
        add_box(
            "FrontWindshield",
            (0.68, 0.06, 0.25),
            (0.0, 1.09, 0.46),
            mats["Glass"],
            rot_euler=(-0.06, 0.0, 0.0),
        )
    )
    objs.append(add_box("RearGlass", (0.64, 0.05, 0.22), (0.0, -1.11, 0.46), mats["Glass"]))

    # Sliding side window panels (3 distinct windows per side)
    for side_idx, sx in enumerate((-0.385, 0.385)):
        for w_idx, wy in enumerate((0.68, 0.0, -0.68)):
            objs.append(add_box(f"SideWin_{side_idx}_{w_idx}", (0.04, 0.52, 0.22), (sx, wy, 0.47), mats["Glass"]))

    # 4 wheels
    objs.extend(add_wheel_pair(0.76, 0.36, 0.135, 0.10, mats["Rubber"], mats["Chrome"], "FrontWheel", segs=10))
    objs.extend(add_wheel_pair(-0.76, 0.36, 0.135, 0.10, mats["Rubber"], mats["Chrome"], "RearWheel", segs=10))

    return _export_vehicle("van", objs)


def build_bus():
    """Sleek Tokyo City Bus (panoramic glass front, dark side window band, low outer chrome roof-rails, clean roof)."""
    reset_scene()
    mats = _extra_materials()
    objs = []

    # Main transit hull
    objs.append(add_beveled_box("BusLower", (0.90, 2.74, 0.36), (0.0, 0.0, 0.13), mats["BodyPaint"], bevel_width=0.025))
    objs.append(
        add_beveled_box(
            "BusUpper",
            (0.88, 2.70, 0.36),
            (0.0, 0.0, 0.45),
            mats["BodyPaint"],
            bevel_width=0.02,
            top_taper=(0.97, 0.98),
        )
    )

    # Dark lower skirt & bumpers
    objs.append(add_box("FrontBumper", (0.90, 0.08, 0.10), (0.0, 1.38, 0.12), mats["DarkTrim"]))
    objs.append(add_box("RearBumper", (0.90, 0.08, 0.10), (0.0, -1.38, 0.12), mats["DarkTrim"]))

    # Panoramic rectangular windshield + destination sign header (no Z-fighting)
    objs.append(add_box("Windshield", (0.82, 0.05, 0.22), (0.0, 1.35, 0.47), mats["Glass"]))
    objs.append(add_box("DestSign", (0.58, 0.05, 0.065), (0.0, 1.355, 0.705), mats["DarkTrim"]))
    objs.append(add_box("RearGlass", (0.74, 0.05, 0.22), (0.0, -1.35, 0.52), mats["Glass"]))

    # Sleek dark side window band + crisp route windows (4 per side)
    for side_idx, sx in enumerate((-0.432, 0.432)):
        objs.append(add_box(f"SideWinBand_{side_idx}", (0.03, 2.34, 0.26), (sx, 0.0, 0.52), mats["DarkTrim"]))
        for w_idx, wy in enumerate((0.88, 0.30, -0.30, -0.88)):
            win_x = sx + (-0.008 if side_idx == 0 else 0.008)
            objs.append(add_box(f"SideWin_{side_idx}_{w_idx}", (0.03, 0.48, 0.22), (win_x, wy, 0.52), mats["Glass"]))

    # Headlights & taillights
    for idx, sx in enumerate((-0.31, 0.31)):
        objs.append(add_box(f"Headlight_{idx}", (0.14, 0.05, 0.08), (sx, 1.38, 0.23), mats["Headlight"]))
        objs.append(add_box(f"Taillight_{idx}", (0.14, 0.05, 0.09), (sx, -1.38, 0.23), mats["Taillight"]))

    # Subtle low chrome side roof-rails ONLY at outer edges (100% clean BodyPaint center roof for arrow)
    for side_idx, sx in enumerate((-0.395, 0.395)):
        objs.append(add_box(f"RoofRail_{side_idx}", (0.032, 2.32, 0.025), (sx, -0.02, 0.805), mats["Chrome"]))

    # 4 wheels
    objs.extend(add_wheel_pair(0.86, 0.41, 0.16, 0.12, mats["Rubber"], mats["Chrome"], "FrontWheel", segs=10))
    objs.extend(add_wheel_pair(-0.86, 0.41, 0.16, 0.12, mats["Rubber"], mats["Chrome"], "RearWheel", segs=10))

    return _export_vehicle("bus", objs)


def _build_shinkansen_nose(name, mat):
    """Build a sleek aerodynamic Shinkansen bullet-train nose extending forward along +Y."""
    bm = bmesh.new()
    # Cross-section stations: (y, half_w_bot, half_w_top, z_bot, z_top)
    stations = [
        (1.00, 0.44, 0.41, 0.14, 1.03),
        (1.36, 0.41, 0.35, 0.14, 0.86),
        (1.70, 0.34, 0.25, 0.15, 0.57),
        (1.96, 0.23, 0.13, 0.17, 0.36),
        (2.14, 0.10, 0.05, 0.20, 0.27),
    ]
    rings = []
    for y, hwb, hwt, zb, zt in stations:
        zm = 0.5 * (zb + zt)
        hwm = 0.5 * (hwb + hwt) * 1.04
        ring = [
            bm.verts.new((-hwb, y, zb)),
            bm.verts.new((hwb, y, zb)),
            bm.verts.new((hwm, y, zm)),
            bm.verts.new((hwt, y, zt)),
            bm.verts.new((-hwt, y, zt)),
            bm.verts.new((-hwm, y, zm)),
        ]
        rings.append(ring)

    n = len(rings[0])
    for r_idx in range(len(rings) - 1):
        r0 = rings[r_idx]
        r1 = rings[r_idx + 1]
        for i in range(n):
            ni = (i + 1) % n
            bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))

    # Cap rear & nose tip
    bm.faces.new(tuple(reversed(rings[0])))
    bm.faces.new(tuple(rings[-1]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.data.materials.append(mat)
    for poly in obj.data.polygons:
        poly.use_smooth = True
    return obj


def build_coach():
    """Shinkansen Bullet-Nose Sightseeing Double-Decker (aerodynamic nose, swept cockpit, white speed-stripe, 6 wheels)."""
    reset_scene()
    mats = _extra_materials()
    objs = []

    # Lower & upper deck main hull (shifted back slightly to join seamlessly with bullet nose at y=+1.00)
    objs.append(add_beveled_box("LowerDeck", (0.88, 2.86, 0.44), (0.0, -0.40, 0.14), mats["BodyPaint"], bevel_width=0.025))
    objs.append(
        add_beveled_box(
            "UpperDeck",
            (0.86, 2.82, 0.48),
            (0.0, -0.41, 0.56),
            mats["BodyPaint"],
            bevel_width=0.025,
            top_taper=(0.96, 0.98),
        )
    )

    # Dramatic sleek aerodynamic tapered Shinkansen bullet-train nose
    objs.append(_build_shinkansen_nose("BulletNose", mats["BodyPaint"]))

    # Swept-back Glass cockpit canopy on upper bullet nose
    objs.append(
        add_beveled_box(
            "SweptCockpit",
            (0.68, 0.62, 0.24),
            (0.0, 1.32, 0.68),
            mats["Glass"],
            bevel_width=0.02,
            top_taper=(0.82, 0.55),
            rot_euler=(0.44, 0.0, 0.0),
        )
    )

    # Rear bumper & rear upper glass
    objs.append(add_box("RearBumper", (0.88, 0.09, 0.11), (0.0, -1.84, 0.13), mats["DarkTrim"]))
    objs.append(add_box("RearUpperGlass", (0.72, 0.05, 0.24), (0.0, -1.81, 0.78), mats["Glass"]))

    # Contrasting crisp white speed-stripe along the flanks + tucked nose stripe
    for side_idx, sx in enumerate((-0.438, 0.438)):
        objs.append(add_box(f"SpeedStripe_{side_idx}", (0.03, 2.82, 0.085), (sx, -0.38, 0.55), mats["MedicalWhite"]))
        nx = sx * 0.78
        objs.append(
            add_box(
                f"NoseStripe_{side_idx}",
                (0.03, 0.56, 0.07),
                (nx, 1.24, 0.46),
                mats["MedicalWhite"],
                rot_euler=(0.24, 0.0, -0.22 if side_idx == 0 else 0.22),
            )
        )

    # Two-deck side window bands (segmented into 3 bays per deck)
    for side_idx, sx in enumerate((-0.425, 0.425)):
        for w_idx, wy in enumerate((0.52, -0.38, -1.28)):
            objs.append(add_box(f"LowerSideWin_{side_idx}_{w_idx}", (0.04, 0.78, 0.20), (sx, wy, 0.37), mats["Glass"]))
            objs.append(add_box(f"UpperSideWin_{side_idx}_{w_idx}", (0.04, 0.78, 0.25), (sx, wy, 0.78), mats["Glass"]))

    # Sleek nose headlights & rear taillights
    for idx, sx in enumerate((-0.19, 0.19)):
        objs.append(add_box(f"Headlight_{idx}", (0.11, 0.06, 0.065), (sx, 1.76, 0.25), mats["Headlight"]))
    for idx, sx in enumerate((-0.30, 0.30)):
        objs.append(add_box(f"Taillight_{idx}", (0.14, 0.05, 0.10), (sx, -1.85, 0.24), mats["Taillight"]))

    # 6 wheels (1 front axle, 2 rear axles)
    objs.extend(add_wheel_pair(1.12, 0.40, 0.16, 0.12, mats["Rubber"], mats["Chrome"], "FrontWheel", segs=10))
    objs.extend(add_wheel_pair(-0.88, 0.40, 0.16, 0.12, mats["Rubber"], mats["Chrome"], "RearWheelA", segs=10))
    objs.extend(add_wheel_pair(-1.36, 0.40, 0.16, 0.12, mats["Rubber"], mats["Chrome"], "RearWheelB", segs=10))

    return _export_vehicle("coach", objs)


def build_ambulance():
    """High-Roof Japanese EMS Van (BodyPaint crisp white hull + MedicalRed stripe, cross & beacon)."""
    reset_scene()
    mats = _extra_materials()
    objs = []

    # Main BodyPaint hull (Three.js overrides BodyPaint -> CANDY_PALETTE['medic'] crisp white)
    objs.append(add_beveled_box("LowerHull", (0.86, 1.80, 0.34), (0.0, 0.0, 0.12), mats["BodyPaint"], bevel_width=0.025))
    objs.append(
        add_beveled_box(
            "HighRoofCabin",
            (0.82, 1.56, 0.36),
            (0.0, -0.10, 0.42),
            mats["BodyPaint"],
            bevel_width=0.025,
            top_taper=(0.94, 0.96),
        )
    )

    # MedicalWhite side/rear accent panels
    for idx, sx in enumerate((-0.425, 0.425)):
        objs.append(add_box(f"SidePanel_{idx}", (0.03, 1.05, 0.22), (sx, -0.32, 0.30), mats["MedicalWhite"]))

    # Bold MedicalRed side & rear stripe
    for idx, sx in enumerate((-0.435, 0.435)):
        objs.append(add_box(f"RedStripe_{idx}", (0.03, 1.66, 0.075), (sx, -0.02, 0.29), mats["MedicalRed"]))
    objs.append(add_box("RearRedStripe", (0.82, 0.04, 0.075), (0.0, -0.89, 0.29), mats["MedicalRed"]))

    # Front MedicalRed cross on nose + flush roof cross on rear roof
    objs.append(add_box("FrontCrossH", (0.18, 0.04, 0.055), (0.0, 0.90, 0.29), mats["MedicalRed"]))
    objs.append(add_box("FrontCrossV", (0.055, 0.04, 0.18), (0.0, 0.90, 0.29), mats["MedicalRed"]))
    objs.append(add_box("RoofCrossH", (0.20, 0.06, 0.02), (0.0, -0.52, 0.77), mats["MedicalRed"]))
    objs.append(add_box("RoofCrossV", (0.06, 0.20, 0.02), (0.0, -0.52, 0.77), mats["MedicalRed"]))

    # Front red beacon lightbar on high-roof brow (leaves center roof open for arrow)
    objs.append(add_box("BeaconBar", (0.50, 0.11, 0.07), (0.0, 0.56, 0.78), mats["MedicalRed"]))

    # Glass windshield, cab side windows, and rear window
    objs.append(
        add_box(
            "Windshield",
            (0.70, 0.06, 0.24),
            (0.0, 0.68, 0.48),
            mats["Glass"],
            rot_euler=(-0.16, 0.0, 0.0),
        )
    )
    for idx, sx in enumerate((-0.405, 0.405)):
        objs.append(add_box(f"CabWin_{idx}", (0.04, 0.34, 0.20), (sx, 0.44, 0.50), mats["Glass"]))
        objs.append(add_box(f"RearSideWin_{idx}", (0.04, 0.38, 0.16), (sx, -0.45, 0.52), mats["Glass"]))
    objs.append(add_box("RearGlass", (0.62, 0.05, 0.18), (0.0, -0.88, 0.52), mats["Glass"]))

    # Bumpers, headlights & taillights
    objs.append(add_box("FrontBumper", (0.86, 0.09, 0.10), (0.0, 0.89, 0.11), mats["DarkTrim"]))
    objs.append(add_box("RearBumper", (0.86, 0.09, 0.10), (0.0, -0.89, 0.11), mats["DarkTrim"]))
    for idx, sx in enumerate((-0.30, 0.30)):
        objs.append(add_box(f"Headlight_{idx}", (0.14, 0.05, 0.08), (sx, 0.90, 0.22), mats["Headlight"]))
        objs.append(add_box(f"Taillight_{idx}", (0.12, 0.05, 0.09), (sx, -0.90, 0.22), mats["Taillight"]))

    # 4 wheels
    objs.extend(add_wheel_pair(0.58, 0.39, 0.14, 0.11, mats["Rubber"], mats["Chrome"], "FrontWheel", segs=10))
    objs.extend(add_wheel_pair(-0.56, 0.39, 0.14, 0.11, mats["Rubber"], mats["Chrome"], "RearWheel", segs=10))

    return _export_vehicle("ambulance", objs)


def build_garage():
    """Pagoda-Eave Transit Garage (dark arched exit mouth facing +Y, crimson-trimmed pagoda roof)."""
    reset_scene()
    mats = _extra_materials()
    objs = []

    # Stone plinth & cream pagoda wall housing
    objs.append(add_box("Plinth", (0.98, 1.00, 0.10), (0.0, -0.02, 0.0), mats["TempleSlate"]))
    objs.append(add_beveled_box("Housing", (0.90, 0.92, 0.48), (0.0, -0.04, 0.08), mats["PagodaWall"], bevel_width=0.03))

    # Red timber corner pillars flanking the +Y exit mouth
    for idx, sx in enumerate((-0.38, 0.38)):
        objs.append(add_box(f"ExitPillar_{idx}", (0.10, 0.14, 0.46), (sx, 0.43, 0.08), mats["PagodaCrimson"]))

    # Unmistakable dark arched exit mouth facing +Y
    objs.append(
        add_cylinder(
            "TunnelArch",
            radius=0.31,
            depth=0.14,
            loc_xyz=(0.0, 0.46, 0.28),
            mat=mats["TunnelDark"],
            vertices=12,
            rot_euler=(math.pi / 2.0, 0.0, 0.0),
            smooth=True,
            bottom_aligned=False,
        )
    )
    objs.append(add_box("TunnelLower", (0.62, 0.14, 0.28), (0.0, 0.46, 0.02), mats["TunnelDark"]))
    objs.append(add_box("ExitThreshold", (0.64, 0.08, 0.03), (0.0, 0.54, 0.0), mats["PagodaWall"]))

    # Curved crimson-trimmed pagoda roof eaves (lower eave + upper tier + gold ridge)
    objs.append(
        add_beveled_box(
            "PagodaEaveTrim",
            (1.14, 1.22, 0.07),
            (0.0, 0.0, 0.55),
            mats["PagodaCrimson"],
            bevel_width=0.015,
            top_taper=(1.06, 1.06),
        )
    )
    objs.append(
        add_beveled_box(
            "PagodaRoofLower",
            (1.10, 1.18, 0.14),
            (0.0, 0.0, 0.61),
            mats["DarkTrim"],
            bevel_width=0.02,
            top_taper=(0.72, 0.72),
        )
    )
    objs.append(
        add_beveled_box(
            "PagodaRoofUpper",
            (0.70, 0.74, 0.11),
            (0.0, 0.0, 0.73),
            mats["DarkTrim"],
            bevel_width=0.015,
            top_taper=(0.45, 0.45),
        )
    )
    objs.append(add_box("PagodaRidge", (0.34, 0.10, 0.05), (0.0, 0.0, 0.83), mats["AccentGold"]))

    return _export_obstacle("garage", objs)


def build_boulder():
    """Mossy Temple Stone Boulder (chunky carved slate-gray rock with green moss patches)."""
    reset_scene()
    mats = _extra_materials()
    objs = []

    # Main chunky boulder core + secondary lobe (flat-shaded icospheres for crisp toy rock)
    objs.append(add_sphere_canopy("RockCore", radius=0.44, loc_xyz=(0.0, 0.0, 0.28), mat=mats["TempleSlate"], subdivisions=2, scale_xyz=(1.0, 1.15, 0.78), flat_shade=True))
    objs.append(add_sphere_canopy("RockLobeA", radius=0.28, loc_xyz=(-0.22, 0.18, 0.22), mat=mats["Stone"], subdivisions=1, scale_xyz=(0.95, 1.05, 0.82), flat_shade=True))
    objs.append(add_sphere_canopy("RockLobeB", radius=0.26, loc_xyz=(0.20, -0.18, 0.20), mat=mats["TempleSlate"], subdivisions=1, scale_xyz=(1.0, 0.95, 0.80), flat_shade=True))

    # Subtle green moss patches sitting visibly on top/shoulder
    objs.append(add_sphere_canopy("MossTop", radius=0.23, loc_xyz=(-0.06, 0.04, 0.58), mat=mats["Foliage"], subdivisions=1, scale_xyz=(1.1, 0.95, 0.36), flat_shade=True))
    objs.append(add_sphere_canopy("MossSide", radius=0.17, loc_xyz=(0.25, 0.22, 0.40), mat=mats["Foliage"], subdivisions=1, scale_xyz=(0.95, 1.0, 0.48), flat_shade=True))

    return _export_obstacle("boulder", objs)


def build_prop_tree():
    """Cherry Blossom (Sakura) Tree (sculpted wooden trunk + layered soft pink blossom spheres)."""
    reset_scene()
    mats = _extra_materials()
    objs = []

    # Sculpted trunk + 2 angled branches
    objs.append(add_cylinder("TrunkBase", radius=0.11, depth=0.52, loc_xyz=(0.0, 0.0, 0.0), mat=mats["Wood"], vertices=8))
    objs.append(
        add_cylinder(
            "BranchLeft",
            radius=0.065,
            depth=0.38,
            loc_xyz=(-0.10, 0.04, 0.42),
            mat=mats["Wood"],
            vertices=6,
            rot_euler=(0.12, -0.45, 0.0),
        )
    )
    objs.append(
        add_cylinder(
            "BranchRight",
            radius=0.065,
            depth=0.38,
            loc_xyz=(0.11, -0.04, 0.44),
            mat=mats["Wood"],
            vertices=6,
            rot_euler=(-0.10, 0.48, 0.0),
        )
    )

    # Layered soft pink Sakura blossom canopy spheres
    canopies = [
        ("CrownTop", 0.30, (0.0, 0.0, 0.96), mats["SakuraLight"], (1.05, 1.05, 0.80)),
        ("CrownMidL", 0.27, (-0.22, 0.10, 0.78), mats["SakuraPink"], (1.0, 1.0, 0.78)),
        ("CrownMidR", 0.27, (0.22, -0.08, 0.80), mats["SakuraPink"], (1.0, 1.0, 0.78)),
        ("CrownFront", 0.24, (0.02, 0.22, 0.74), mats["SakuraLight"], (1.0, 0.95, 0.76)),
        ("CrownBack", 0.24, (-0.04, -0.22, 0.75), mats["SakuraPink"], (1.0, 0.95, 0.76)),
    ]
    for name, r, loc, mat, scale in canopies:
        objs.append(add_sphere_canopy(name, radius=r, loc_xyz=loc, mat=mat, subdivisions=1, scale_xyz=scale, flat_shade=True))

    return _export_obstacle("prop_tree", objs, preserve_aspect_fit=True)


def build_prop_accent():
    """Stone & Red Paper Lantern Post (glowing LanternGlow core, red cap, stone base)."""
    reset_scene()
    mats = _extra_materials()
    objs = []

    # Stepped stone base & post
    objs.append(add_cylinder("StoneBase", radius=0.22, depth=0.10, loc_xyz=(0.0, 0.0, 0.0), mat=mats["Stone"], vertices=8))
    objs.append(add_cylinder("StonePlinth", radius=0.15, depth=0.08, loc_xyz=(0.0, 0.0, 0.10), mat=mats["TempleSlate"], vertices=8))
    objs.append(add_cylinder("StonePost", radius=0.065, depth=0.36, loc_xyz=(0.0, 0.0, 0.18), mat=mats["Stone"], vertices=8))

    # Lantern lower collar & glowing paper body
    objs.append(add_cylinder("LanternBottomCap", radius=0.15, depth=0.05, loc_xyz=(0.0, 0.0, 0.54), mat=mats["PagodaCrimson"], vertices=10))
    objs.append(add_cylinder("LanternCore", radius=0.145, depth=0.24, loc_xyz=(0.0, 0.0, 0.59), mat=mats["LanternGlow"], vertices=10))
    objs.append(add_cylinder("LanternTopCap", radius=0.16, depth=0.05, loc_xyz=(0.0, 0.0, 0.83), mat=mats["PagodaCrimson"], vertices=10))

    # Small pagoda roof hood & gold finial
    objs.append(
        add_beveled_box(
            "LanternRoof",
            (0.42, 0.42, 0.08),
            (0.0, 0.0, 0.88),
            mats["DarkTrim"],
            bevel_width=0.01,
            top_taper=(0.40, 0.40),
        )
    )
    objs.append(add_cylinder("LanternFinial", radius=0.035, depth=0.06, loc_xyz=(0.0, 0.0, 0.96), mat=mats["AccentGold"], vertices=8))

    return _export_obstacle("prop_accent", objs, preserve_aspect_fit=True)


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
        results[name] = fn()
        print(f"[east_asia] built {name}: tris={results[name]['tris']}, dims={results[name]['dims']}, z_min={results[name]['z_min']}")
    print("[east_asia] all 9 GLBs exported to", OUT_DIR)


if __name__ == "__main__":
    main()
