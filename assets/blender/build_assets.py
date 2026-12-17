import math
import os
import sys
import bmesh
import bpy
from mathutils import Vector

OUT_MODELS_DIR = os.path.abspath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "web", "public", "models")
)
os.makedirs(OUT_MODELS_DIR, exist_ok=True)


def srgb_to_linear(c):
    return tuple((x / 12.92) if x <= 0.04045 else (((x + 0.055) / 1.055) ** 2.4) for x in c)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_material(name, srgb_color, roughness=0.38, metallic=0.0, coat=0.0, use_vertex_color=False):
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if use_vertex_color:
        vcol = nt.nodes.new("ShaderNodeVertexColor")
        vcol.layer_name = "Col"
        nt.links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])
    else:
        lin = srgb_to_linear(srgb_color)
        bsdf.inputs["Base Color"].default_value = (*lin, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.22
    return mat


def paint_vertex_color(obj, srgb_color):
    lin = srgb_to_linear(srgb_color)
    mesh = obj.data
    attr = mesh.color_attributes.get("Col")
    if attr is None:
        attr = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
    rgba = (*lin, 1.0)
    for item in attr.data:
        item.color = rgba


def paint_vertical_ao(obj, z_min, z_max, bot_mul=0.58, mid_z=0.34, mid_mul=0.78, top_mul=1.0):
    """
    Bakes soft studio ambient occlusion directly into vertex colors (Col) so Three.js
    multiplies vertexColor * instanceColor cleanly in 1 draw call — giving rich crevice
    shadows under figurine chins and feet.
    """
    mesh = obj.data
    attr = mesh.color_attributes.get("Col")
    if attr is None:
        attr = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
    for poly in mesh.polygons:
        for loop_idx in poly.loop_indices:
            vert = mesh.vertices[mesh.loops[loop_idx].vertex_index]
            z = vert.co.z
            if z <= mid_z:
                t = max(0.0, min(1.0, (z - z_min) / max(0.001, mid_z - z_min)))
                val = bot_mul + (mid_mul - bot_mul) * t
            else:
                t = max(0.0, min(1.0, (z - mid_z) / max(0.001, z_max - mid_z)))
                # Subtle chin crease dip right around neck z ~ 0.34..0.38
                val = mid_mul + (top_mul - mid_mul) * (t ** 0.75)
            # Keep linear value smooth
            lin = val ** 1.35
            attr.data[loop_idx].color = (lin, lin, lin, 1.0)


def create_standard_materials():
    return {
        # Bright satin-matte hyper-casual toy paint
        "BodyPaint": make_material("BodyPaint", (0.94, 0.18, 0.18), roughness=0.34, metallic=0.0, coat=0.14),
        # Clean bright sky-blue automotive glass (NOT dark navy)
        "Glass": make_material("Glass", (0.48, 0.70, 0.89), roughness=0.16, metallic=0.08, coat=0.35),
        "VehicleTrim": make_material("VehicleTrim", (1.0, 1.0, 1.0), roughness=0.45, metallic=0.10, use_vertex_color=True),
        # Velvet-satin toy figurine material with baked vertical AO (zero harsh marble glare!)
        "PawnBody": make_material("PawnBody", (1.0, 1.0, 1.0), roughness=0.52, metallic=0.0, coat=0.0, use_vertex_color=True),
        "GarageShell": make_material("GarageShell", (0.64, 0.75, 0.89), roughness=0.34, metallic=0.04, coat=0.12),
        "TunnelDark": make_material("TunnelDark", (0.12, 0.16, 0.25), roughness=0.88, metallic=0.0),
        "Concrete": make_material("Concrete", (1.0, 1.0, 1.0), roughness=0.52, metallic=0.04, use_vertex_color=True),
        "Planter": make_material("Planter", (1.0, 1.0, 1.0), roughness=0.44, metallic=0.02, use_vertex_color=True),
        "PoleMetal": make_material("PoleMetal", (1.0, 1.0, 1.0), roughness=0.38, metallic=0.22, use_vertex_color=True),
    }


TRIM_COLORS = {
    "WindowFrame": (0.14, 0.19, 0.28),
    "GrilleDark": (0.11, 0.14, 0.20),
    "WheelWell": (0.09, 0.11, 0.16),
    "BumperLight": (0.90, 0.93, 0.97),
    "BumperDark": (0.24, 0.30, 0.40),
    "Tire": (0.11, 0.13, 0.17),
    "Rim": (0.92, 0.94, 0.98),
    "Headlight": (1.0, 0.98, 0.86),
    "Taillight": (1.0, 0.22, 0.22),
    "TurnAmber": (1.0, 0.68, 0.14),
    "GoldTrim": (0.98, 0.78, 0.22),
    "MedicRed": (0.96, 0.16, 0.18),
    "SirenBlue": (0.14, 0.56, 1.0),
}


def add_beveled_box(name, size_xyz, loc_xyz, mat, bevel_width=0.03, segments=1, top_taper=(1.0, 1.0), vcol_srgb=None, omit_face=None):
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)

    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    sx, sy, sz = size_xyz
    tx, ty = top_taper
    for v in bm.verts:
        scale_x = sx * (tx if v.co.z > 0 else 1.0)
        scale_y = sy * (ty if v.co.z > 0 else 1.0)
        v.co.x *= scale_x
        v.co.y *= scale_y
        v.co.z = (v.co.z + 0.5) * sz
    if omit_face and bevel_width <= 0:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        axis_map = {"+x": (0, 1), "-x": (0, -1), "+y": (1, 1), "-y": (1, -1), "+z": (2, 1), "-z": (2, -1)}
        to_del = []
        for f in bm.faces:
            for tag in omit_face:
                idx, sign = axis_map[tag]
                if f.normal[idx] * sign > 0.8:
                    to_del.append(f)
                    break
        if to_del:
            bmesh.ops.delete(bm, geom=to_del, context="FACES_ONLY")
    bm.to_mesh(mesh)
    bm.free()

    obj.location = Vector(loc_xyz)
    obj.data.materials.append(mat)

    if bevel_width > 0:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel_width
        mod.segments = segments
        mod.limit_method = "NONE"
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier="Bevel")

    for poly in obj.data.polygons:
        poly.use_smooth = bevel_width > 0
    if vcol_srgb is not None:
        paint_vertex_color(obj, vcol_srgb)
    return obj


def add_rounded_loft(name, sections, mat, bevel_width=0.028, segments=1, vcol_srgb=None, roof_dome=0.0, angle_limit_deg=55.0):
    """
    Smooth 8/9-vertex rounded-trapezoid cross-section loft (zero mid-wall hexagonal pinch!).
    Optional `roof_dome > 0` adds a subtle convex crown across the top so studio daylight
    catches a glossy candy-toy highlight across vehicle roofs and hoods!
    Each section is (y, hw_bot, hw_top, zb, zt, corner_r).
    """
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)

    bm = bmesh.new()
    rings = []
    for (y, hwb, hwt, zb, zt, cr) in sections:
        h = max(0.02, zt - zb)
        rb = min(cr, h * 0.36, hwb * 0.34)
        rt = min(cr, h * 0.38, hwt * 0.34)
        dome = roof_dome
        pts = [
            (-hwb + rb, y, zb),
            (hwb - rb, y, zb),
            (hwb, y, zb + rb),
            (hwt, y, zt - rt),
            (hwt - rt, y, zt),
        ]
        if dome > 0.0:
            pts.append((0.0, y, zt + dome))
        pts.extend([
            (-hwt + rt, y, zt),
            (-hwt, y, zt - rt),
            (-hwb, y, zb + rb),
        ])
        rings.append([bm.verts.new(p) for p in pts])

    for i in range(len(rings) - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        n = len(r0)
        for j in range(n):
            jn = (j + 1) % n
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))

    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    obj.data.materials.append(mat)
    if bevel_width > 0:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel_width
        mod.segments = segments
        mod.angle_limit = math.radians(angle_limit_deg)
        mod.limit_method = "ANGLE"
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier="Bevel")

    for poly in obj.data.polygons:
        # Keep flat end caps crisp when loft bevel is disabled
        if bevel_width <= 0 and abs(poly.normal.y) > 0.92:
            poly.use_smooth = False
        else:
            poly.use_smooth = True
    if vcol_srgb is not None:
        paint_vertex_color(obj, vcol_srgb)
    return obj


def add_pillar_strut(name, p_bot, p_top, size_x, size_y, mat, bevel_width=0.0):
    """Creates a clean sloped painted pillar connecting p_bot to p_top with zero glass clipping."""
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)

    bm = bmesh.new()
    hx = size_x * 0.5
    hy = size_y * 0.5
    xb, yb, zb = p_bot
    xt, yt, zt = p_top
    b_ring = [
        bm.verts.new((xb - hx, yb - hy, zb)),
        bm.verts.new((xb + hx, yb - hy, zb)),
        bm.verts.new((xb + hx, yb + hy, zb)),
        bm.verts.new((xb - hx, yb + hy, zb)),
    ]
    t_ring = [
        bm.verts.new((xt - hx * 0.92, yt - hy * 0.92, zt)),
        bm.verts.new((xt + hx * 0.92, yt - hy * 0.92, zt)),
        bm.verts.new((xt + hx * 0.92, yt + hy * 0.92, zt)),
        bm.verts.new((xt - hx * 0.92, yt + hy * 0.92, zt)),
    ]
    for j in range(4):
        jn = (j + 1) % 4
        bm.faces.new((b_ring[j], b_ring[jn], t_ring[jn], t_ring[j]))
    if bevel_width > 0:
        bm.faces.new(list(reversed(b_ring)))
        bm.faces.new(t_ring)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    obj.data.materials.append(mat)
    if bevel_width > 0:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel_width
        mod.segments = 1
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier="Bevel")
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def _make_wheel_cylinder(name, radius, x_inner, x_outer, y_pos, z_pos, segs, outer_chamfer=0.0):
    """Builds a lightweight X-aligned wheel cylinder omitting hidden inner end-cap."""
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)

    bm = bmesh.new()
    sign = 1.0 if x_outer >= x_inner else -1.0
    angles = [2.0 * math.pi * i / segs for i in range(segs)]
    ring_in = [bm.verts.new((x_inner, y_pos + radius * math.cos(a), z_pos + radius * math.sin(a))) for a in angles]
    if outer_chamfer > 0.0:
        x_ch = x_outer - sign * outer_chamfer
        r_out = max(0.01, radius - outer_chamfer)
        ring_mid = [bm.verts.new((x_ch, y_pos + radius * math.cos(a), z_pos + radius * math.sin(a))) for a in angles]
        ring_out = [bm.verts.new((x_outer, y_pos + r_out * math.cos(a), z_pos + r_out * math.sin(a))) for a in angles]
        rings = [ring_in, ring_mid, ring_out]
    else:
        ring_out = [bm.verts.new((x_outer, y_pos + radius * math.cos(a), z_pos + radius * math.sin(a))) for a in angles]
        rings = [ring_in, ring_out]

    for r_idx in range(len(rings) - 1):
        r0, r1 = rings[r_idx], rings[r_idx + 1]
        for j in range(segs):
            jn = (j + 1) % segs
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    return obj


def add_wheel_pair(y_pos, half_track, radius, width, mats, prefix="Wheel", tire_segs=10, bevel_tire=True):
    objs = []
    for side_idx, side in enumerate((-1, 1)):
        # Dark recessed wheel arch cavity behind tire so tire reads crisp against bright paint!
        wx_c = side * (half_track - 0.03)
        wx_half = width * 0.425
        well = _make_wheel_cylinder(
            f"{prefix}_Well_{side_idx}",
            radius * 1.18,
            wx_c - side * wx_half,
            wx_c + side * wx_half,
            y_pos,
            radius * 1.04,
            segs=8,
        )
        well.data.materials.append(mats["VehicleTrim"])
        for p in well.data.polygons:
            p.use_smooth = True
        paint_vertex_color(well, TRIM_COLORS["WheelWell"])
        objs.append(well)

        # Chunky rounded smooth black tire
        tx_c = side * half_track
        tx_half = width * 0.5
        chamfer = min(0.022, width * 0.20) if bevel_tire else 0.0
        tire = _make_wheel_cylinder(
            f"{prefix}_Tire_{side_idx}",
            radius,
            tx_c - side * tx_half,
            tx_c + side * tx_half,
            y_pos,
            radius,
            segs=tire_segs,
            outer_chamfer=chamfer,
        )
        tire.data.materials.append(mats["VehicleTrim"])
        for p in tire.data.polygons:
            p.use_smooth = True
        paint_vertex_color(tire, TRIM_COLORS["Tire"])
        objs.append(tire)

        # Bright silver hubcap rim
        rx_out = side * (half_track + width * 0.54)
        rx_in = side * (half_track + width * 0.20)
        rim = _make_wheel_cylinder(
            f"{prefix}_Rim_{side_idx}",
            radius * 0.56,
            rx_in,
            rx_out,
            y_pos,
            radius,
            segs=8,
        )
        rim.data.materials.append(mats["VehicleTrim"])
        for p in rim.data.polygons:
            p.use_smooth = True
        paint_vertex_color(rim, TRIM_COLORS["Rim"])
        objs.append(rim)
    return objs


def join_and_export(objs, filepath, asset_name):
    has_col = any(o.data.color_attributes.get("Col") is not None for o in objs)
    if has_col:
        for o in objs:
            if o.data.color_attributes.get("Col") is None:
                paint_vertex_color(o, (1.0, 1.0, 1.0))

    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    merged = bpy.context.active_object
    merged.name = asset_name
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    tri_count = sum(max(1, len(p.vertices) - 2) for p in merged.data.polygons)
    bpy.ops.export_scene.gltf(
        filepath=filepath,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_materials="EXPORT",
    )
    return tri_count


def build_car():
    """
    Sculpted hyper-casual chunky mini-SUV / hatchback:
    - Smooth rounded-corner lower body with sloped hood, front grille, headlights, taillights & silver bumpers
    - Recessed glossy tinted greenhouse cabin with raked windshield & rear hatch glass (ZERO z-fighting!)
    - Continuous painted A/B/C corner pillars + beveled roof crown + cute side mirrors
    - Dark recessed wheel arches with chunky rounded tires & bright silver hubcaps
    """
    clear_scene()
    mats = create_standard_materials()
    objs = []

    W = 0.88
    hw = W / 2.0

    # 1. Sculpted plump lower hatchback body (sloped front hood, clean beltline)
    lower_sections = [
        (-0.90, hw * 0.84, hw * 0.80, 0.14, 0.37, 0.085),
        (-0.74, hw * 1.00, hw * 0.96, 0.11, 0.40, 0.085),
        (0.36,  hw * 1.00, hw * 0.96, 0.11, 0.40, 0.085),
        (0.46,  hw * 0.99, hw * 0.94, 0.11, 0.38, 0.085),
        (0.76,  hw * 0.95, hw * 0.88, 0.12, 0.34, 0.08),
        (0.90,  hw * 0.82, hw * 0.76, 0.15, 0.28, 0.075),
    ]
    objs.append(add_rounded_loft("CarLower", lower_sections, mats["BodyPaint"], bevel_width=0.0, segments=1, roof_dome=0.014))

    # 2. Recessed glossy tinted cabin glass core (cleanly inset inside painted A/B/C pillars & roof!)
    # Add true raked front windshield & rear glass via sloped glass loft
    # Bottom ring: y=-0.69..+0.44, top ring: y=-0.56..+0.20 -> build exact tapered greenhouse!
    bm = bmesh.new()
    b_pts = [
        (-hw * 0.86, -0.68, 0.37),
        (hw * 0.86, -0.68, 0.37),
        (hw * 0.89, -0.54, 0.37),
        (hw * 0.89, 0.34, 0.37),
        (hw * 0.83, 0.44, 0.365),
        (-hw * 0.83, 0.44, 0.365),
        (-hw * 0.89, 0.34, 0.37),
        (-hw * 0.89, -0.54, 0.37),
    ]
    t_pts = [
        (-hw * 0.72, -0.56, 0.65),
        (hw * 0.72, -0.56, 0.65),
        (hw * 0.75, -0.46, 0.65),
        (hw * 0.75, 0.16, 0.65),
        (hw * 0.70, 0.24, 0.645),
        (-hw * 0.70, 0.24, 0.645),
        (-hw * 0.75, 0.16, 0.65),
        (-hw * 0.75, -0.46, 0.65),
    ]
    b_verts = [bm.verts.new(p) for p in b_pts]
    t_verts = [bm.verts.new(p) for p in t_pts]
    for j in range(len(b_verts)):
        jn = (j + 1) % len(b_verts)
        bm.faces.new((b_verts[j], b_verts[jn], t_verts[jn], t_verts[j]))
    bm.faces.new(list(reversed(b_verts)))
    bm.faces.new(t_verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    g_mesh = bpy.data.meshes.new("CarGlass")
    bm.to_mesh(g_mesh)
    bm.free()
    g_obj = bpy.data.objects.new("CarGlass", g_mesh)
    bpy.context.scene.collection.objects.link(g_obj)
    g_obj.data.materials.append(mats["Glass"])
    for p in g_obj.data.polygons:
        p.use_smooth = True
    objs.append(g_obj)

    # 3. Sculpted glossy domed roof cap (proud over glass, clean crown catching specular studio light!)
    roof_sections = [
        (-0.60, hw * 0.76, hw * 0.69, 0.635, 0.695, 0.042),
        (-0.50, hw * 0.79, hw * 0.73, 0.635, 0.704, 0.042),
        (0.16,  hw * 0.79, hw * 0.73, 0.635, 0.704, 0.042),
        (0.25,  hw * 0.75, hw * 0.68, 0.63,  0.692, 0.042),
    ]
    objs.append(add_rounded_loft("CarRoof", roof_sections, mats["BodyPaint"], bevel_width=0.0, segments=1, roof_dome=0.016))

    # 4. Continuous flush painted A, B, and C pillars (proud of glass on BOTH sides -> crisp 2 side windows + framed windshield!)
    for side in (-1, 1):
        # Front sloped A-pillar (connects hood corner to front roof corner)
        objs.append(
            add_pillar_strut(
                f"APillar_{side}",
                (side * hw * 0.87, 0.39, 0.365),
                (side * hw * 0.745, 0.215, 0.655),
                0.085,
                0.095,
                mats["BodyPaint"],
            )
        )
        # Center B-pillar (cleanly splits front & rear side windows!)
        objs.append(
            add_pillar_strut(
                f"BPillar_{side}",
                (side * hw * 0.90, -0.10, 0.365),
                (side * hw * 0.765, -0.12, 0.655),
                0.075,
                0.088,
                mats["BodyPaint"],
            )
        )
        # Rear sculpted C-pillar (thick hatchback rear corner)
        objs.append(
            add_pillar_strut(
                f"CPillar_{side}",
                (side * hw * 0.87, -0.63, 0.365),
                (side * hw * 0.745, -0.53, 0.655),
                0.092,
                0.13,
                mats["BodyPaint"],
            )
        )
        # Cute sculpted side mirror on front door corner
        objs.append(
            add_beveled_box(
                f"CarMirror_{side}",
                (0.08, 0.065, 0.055),
                (side * (hw * 0.97), 0.29, 0.385),
                mats["BodyPaint"],
                bevel_width=0.0,
                segments=1,
            )
        )

    # 5. Front grille, bright headlights, taillights, and clean metallic silver bumpers!
    objs.append(add_beveled_box("CarFrontGrille", (0.34, 0.05, 0.075), (0.0, 0.895, 0.195), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["GrilleDark"], omit_face=("-y",)))
    objs.append(add_beveled_box("CarFrontBumper", (W * 0.92, 0.105, 0.085), (0.0, 0.885, 0.105), mats["VehicleTrim"], bevel_width=0.022, segments=1, vcol_srgb=TRIM_COLORS["BumperLight"]))
    objs.append(add_beveled_box("CarRearBumper", (W * 0.92, 0.105, 0.085), (0.0, -0.885, 0.105), mats["VehicleTrim"], bevel_width=0.022, segments=1, vcol_srgb=TRIM_COLORS["BumperLight"]))

    for side in (-1, 1):
        objs.append(add_beveled_box(f"HL_{side}", (0.165, 0.065, 0.085), (side * 0.275, 0.89, 0.21), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["Headlight"], omit_face=("-y",)))
        objs.append(add_beveled_box(f"TL_{side}", (0.17, 0.065, 0.085), (side * 0.275, -0.89, 0.23), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["Taillight"], omit_face=("+y",)))

    objs.extend(add_wheel_pair(0.54, hw * 0.89, 0.15, 0.125, mats, "FrontWheel", bevel_tire=False))
    objs.extend(add_wheel_pair(-0.54, hw * 0.89, 0.15, 0.125, mats, "RearWheel", bevel_tire=False))

    return join_and_export(objs, os.path.join(OUT_MODELS_DIR, "car.glb"), "Car")


def build_bus():
    """
    Sleek rounded City Coach:
    - Smooth rounded-corner lower body with subtle side body molding, front grille, headlights, taillights & silver bumpers
    - Recessed glossy tinted panoramic windshield + 4 crisp recessed side windows per flank (ZERO bulging/clipping!)
    - Continuous painted A/D corner pillars + 3 flush side pillars per side + cute bus side mirrors
    - Smooth beveled roof crown with clean flat top for crisp directional arrow
    """
    clear_scene()
    mats = create_standard_materials()
    objs = []

    W = 0.92
    hw = W / 2.0

    # 1. Smooth plump rounded lower bus body (softer front/rear nose rounding like original game!)
    lower_sections = [
        (-1.40, hw * 0.84, hw * 0.82, 0.14, 0.42, 0.095),
        (-1.22, hw * 1.00, hw * 0.98, 0.11, 0.44, 0.09),
        (1.22,  hw * 1.00, hw * 0.98, 0.11, 0.44, 0.09),
        (1.40,  hw * 0.84, hw * 0.80, 0.14, 0.41, 0.095),
    ]
    objs.append(add_rounded_loft("BusLower", lower_sections, mats["BodyPaint"], bevel_width=0.0, segments=1, roof_dome=0.008))

    # 2. Recessed glossy tinted panoramic bus glass belt (sloped panoramic front windshield visible from 50°!)
    bm = bmesh.new()
    b_pts = [
        (-hw * 0.84, -1.35, 0.42),
        (hw * 0.84, -1.35, 0.42),
        (hw * 0.90, -1.21, 0.42),
        (hw * 0.90, 1.21, 0.42),
        (hw * 0.83, 1.36, 0.415),
        (-hw * 0.83, 1.36, 0.415),
        (-hw * 0.90, 1.21, 0.42),
        (-hw * 0.90, -1.21, 0.42),
    ]
    t_pts = [
        (-hw * 0.77, -1.29, 0.71),
        (hw * 0.77, -1.29, 0.71),
        (hw * 0.82, -1.16, 0.71),
        (hw * 0.82, 1.12, 0.71),
        (hw * 0.76, 1.22, 0.705),
        (-hw * 0.76, 1.22, 0.705),
        (-hw * 0.82, 1.12, 0.71),
        (-hw * 0.82, -1.16, 0.71),
    ]
    b_verts = [bm.verts.new(p) for p in b_pts]
    t_verts = [bm.verts.new(p) for p in t_pts]
    for j in range(len(b_verts)):
        jn = (j + 1) % len(b_verts)
        bm.faces.new((b_verts[j], b_verts[jn], t_verts[jn], t_verts[j]))
    bm.faces.new(list(reversed(b_verts)))
    bm.faces.new(t_verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    g_mesh = bpy.data.meshes.new("BusGlass")
    bm.to_mesh(g_mesh)
    bm.free()
    g_obj = bpy.data.objects.new("BusGlass", g_mesh)
    bpy.context.scene.collection.objects.link(g_obj)
    g_obj.data.materials.append(mats["Glass"])
    for p in g_obj.data.polygons:
        p.use_smooth = True
    objs.append(g_obj)

    # 3. Sleek domed rounded bus roof crown (soft convex crown + rounded edges catching specular light!)
    roof_sections = [
        (-1.35, hw * 0.83, hw * 0.75, 0.695, 0.785, 0.055),
        (-1.18, hw * 0.88, hw * 0.80, 0.70,  0.802, 0.055),
        (1.12,  hw * 0.88, hw * 0.80, 0.70,  0.802, 0.055),
        (1.28,  hw * 0.82, hw * 0.73, 0.695, 0.775, 0.055),
    ]
    objs.append(add_rounded_loft("BusRoof", roof_sections, mats["BodyPaint"], bevel_width=0.0, segments=1, roof_dome=0.020))

    # 4. Continuous flush painted front A-pillars, rear corner pillars, and 3 side window pillars per flank!
    for side in (-1, 1):
        # Front A-pillar framing sloped panoramic windshield
        objs.append(
            add_pillar_strut(
                f"BusAPillar_{side}",
                (side * hw * 0.885, 1.28, 0.415),
                (side * hw * 0.81, 1.16, 0.715),
                0.095,
                0.125,
                mats["BodyPaint"],
            )
        )
        # Rear corner D-pillar framing rear window
        objs.append(
            add_pillar_strut(
                f"BusDPillar_{side}",
                (side * hw * 0.885, -1.28, 0.415),
                (side * hw * 0.81, -1.22, 0.715),
                0.095,
                0.135,
                mats["BodyPaint"],
            )
        )
        # 3 clean side pillars creating 4 crisp recessed side windows per flank!
        for y_pil in (-0.60, 0.0, 0.60):
            objs.append(
                add_pillar_strut(
                    f"BusSidePillar_{side}_{y_pil:.2f}",
                    (side * hw * 0.915, y_pil, 0.415),
                    (side * hw * 0.835, y_pil, 0.715),
                    0.078,
                    0.094,
                    mats["BodyPaint"],
                )
            )
        # Cute front bus side mirror
        objs.append(
            add_beveled_box(
                f"BusMirror_{side}",
                (0.075, 0.06, 0.095),
                (side * (hw * 0.99), 1.21, 0.48),
                mats["BodyPaint"],
                bevel_width=0.0,
                segments=1,
            )
        )

    # 5. Front grille, bright headlights, taillights, and clean silver bumpers
    objs.append(add_beveled_box("BusFrontGrille", (0.38, 0.055, 0.085), (0.0, 1.39, 0.215), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["GrilleDark"], omit_face=("-y",)))
    objs.append(add_beveled_box("BusFrontBumper", (W * 0.90, 0.11, 0.09), (0.0, 1.385, 0.11), mats["VehicleTrim"], bevel_width=0.024, segments=1, vcol_srgb=TRIM_COLORS["BumperLight"]))
    objs.append(add_beveled_box("BusRearBumper", (W * 0.90, 0.11, 0.09), (0.0, -1.385, 0.11), mats["VehicleTrim"], bevel_width=0.024, segments=1, vcol_srgb=TRIM_COLORS["BumperLight"]))

    for side in (-1, 1):
        objs.append(add_beveled_box(f"BusHL_{side}", (0.17, 0.065, 0.09), (side * 0.295, 1.385, 0.235), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["Headlight"], omit_face=("-y",)))
        objs.append(add_beveled_box(f"BusTL_{side}", (0.17, 0.065, 0.09), (side * 0.295, -1.385, 0.245), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["Taillight"], omit_face=("+y",)))

    objs.extend(add_wheel_pair(0.88, hw * 0.90, 0.16, 0.13, mats, "BusFrontWheel", bevel_tire=False))
    objs.extend(add_wheel_pair(-0.88, hw * 0.90, 0.16, 0.13, mats, "BusRearWheel", bevel_tire=False))

    return join_and_export(objs, os.path.join(OUT_MODELS_DIR, "bus.glb"), "Bus")


def build_van():
    """Midsize Shuttle Van using the same clean recessed-glass + continuous-pillar architecture."""
    clear_scene()
    mats = create_standard_materials()
    objs = []

    W = 0.86
    hw = W / 2.0

    lower_sections = [
        (-1.17, hw * 0.89, hw * 0.86, 0.14, 0.39, 0.07),
        (-1.02, hw * 1.00, hw * 0.97, 0.11, 0.41, 0.07),
        (0.86,  hw * 1.00, hw * 0.97, 0.11, 0.41, 0.07),
        (1.17,  hw * 0.87, hw * 0.82, 0.14, 0.32, 0.065),
    ]
    objs.append(add_rounded_loft("VanLower", lower_sections, mats["BodyPaint"], bevel_width=0.0, segments=1))

    bm = bmesh.new()
    b_pts = [
        (-hw * 0.87, -1.10, 0.39),
        (hw * 0.87, -1.10, 0.39),
        (hw * 0.90, -0.96, 0.39),
        (hw * 0.90, 0.78, 0.39),
        (hw * 0.85, 0.96, 0.385),
        (-hw * 0.85, 0.96, 0.385),
        (-hw * 0.90, 0.78, 0.39),
        (-hw * 0.90, -0.96, 0.39),
    ]
    t_pts = [
        (-hw * 0.79, -1.04, 0.65),
        (hw * 0.79, -1.04, 0.65),
        (hw * 0.82, -0.92, 0.65),
        (hw * 0.82, 0.68, 0.65),
        (hw * 0.77, 0.78, 0.645),
        (-hw * 0.77, 0.78, 0.645),
        (-hw * 0.82, 0.68, 0.65),
        (-hw * 0.82, -0.92, 0.65),
    ]
    b_verts = [bm.verts.new(p) for p in b_pts]
    t_verts = [bm.verts.new(p) for p in t_pts]
    for j in range(len(b_verts)):
        jn = (j + 1) % len(b_verts)
        bm.faces.new((b_verts[j], b_verts[jn], t_verts[jn], t_verts[j]))
    bm.faces.new(list(reversed(b_verts)))
    bm.faces.new(t_verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    g_mesh = bpy.data.meshes.new("VanGlass")
    bm.to_mesh(g_mesh)
    bm.free()
    g_obj = bpy.data.objects.new("VanGlass", g_mesh)
    bpy.context.scene.collection.objects.link(g_obj)
    g_obj.data.materials.append(mats["Glass"])
    for p in g_obj.data.polygons:
        p.use_smooth = True
    objs.append(g_obj)

    roof_sections = [
        (-1.08, hw * 0.84, hw * 0.77, 0.635, 0.73, 0.04),
        (-0.94, hw * 0.87, hw * 0.81, 0.64,  0.742, 0.04),
        (0.68,  hw * 0.87, hw * 0.81, 0.64,  0.742, 0.04),
        (0.84,  hw * 0.82, hw * 0.75, 0.63,  0.72, 0.04),
    ]
    objs.append(add_rounded_loft("VanRoof", roof_sections, mats["BodyPaint"], bevel_width=0.0, segments=1))

    for side in (-1, 1):
        objs.append(add_pillar_strut(f"VanA_{side}", (side * hw * 0.89, 0.89, 0.385), (side * hw * 0.81, 0.73, 0.655), 0.088, 0.11, mats["BodyPaint"]))
        objs.append(add_pillar_strut(f"VanD_{side}", (side * hw * 0.89, -1.04, 0.385), (side * hw * 0.82, -0.98, 0.655), 0.088, 0.12, mats["BodyPaint"]))
        for y_pil in (-0.36, 0.24):
            objs.append(add_pillar_strut(f"VanS_{side}_{y_pil:.2f}", (side * hw * 0.91, y_pil, 0.385), (side * hw * 0.83, y_pil, 0.655), 0.072, 0.088, mats["BodyPaint"]))

    objs.append(add_beveled_box("VanFrontBumper", (W * 0.90, 0.10, 0.09), (0.0, 1.15, 0.11), mats["VehicleTrim"], bevel_width=0.02, segments=1, vcol_srgb=TRIM_COLORS["BumperLight"]))
    objs.append(add_beveled_box("VanRearBumper", (W * 0.90, 0.10, 0.09), (0.0, -1.15, 0.11), mats["VehicleTrim"], bevel_width=0.02, segments=1, vcol_srgb=TRIM_COLORS["BumperLight"]))
    for side in (-1, 1):
        objs.append(add_beveled_box(f"VanHL_{side}", (0.15, 0.06, 0.08), (side * 0.27, 1.155, 0.22), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["Headlight"], omit_face=("-y",)))
        objs.append(add_beveled_box(f"VanTL_{side}", (0.15, 0.06, 0.08), (side * 0.27, -1.155, 0.24), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["Taillight"], omit_face=("+y",)))

    objs.extend(add_wheel_pair(0.74, hw * 0.89, 0.155, 0.125, mats, "VanFrontWheel", bevel_tire=False))
    objs.extend(add_wheel_pair(-0.74, hw * 0.89, 0.155, 0.125, mats, "VanRearWheel", bevel_tire=False))

    return join_and_export(objs, os.path.join(OUT_MODELS_DIR, "van.glb"), "Van")


def build_passenger():
    """
    High-smoothness sculpted chibi toy character:
    - Silky 18x12 large round plump chibi head (r=0.188) sitting snugly on broad rounded shoulders
    - Compact chubby pear/bean torso (shorter & plumper, zero skinny bowling-pin look!)
    - Smoothly integrated cute stubby arms hugged naturally into the torso sides
    - Cute chunky rounded legs/feet cleanly visible when sprinting across the apron
    - Deep crevice-aware AO baked into vertex color (Col) so every round head pops cleanly
      with rich chromatic hue-shifted shadows in the neck & lower body!
    """
    clear_scene()
    mats = create_standard_materials()
    objs = []

    # 1. Silky-smooth plump chibi head (9x5 -> smooth silhouette & mobile-friendly tris!)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=9, ring_count=5, radius=0.178, location=(0, 0, 0.51))
    head = bpy.context.active_object
    head.scale = (1.03, 1.02, 0.96)
    bpy.ops.object.transform_apply(scale=True)
    head.data.materials.append(mats["PawnBody"])
    for p in head.data.polygons:
        p.use_smooth = True
    objs.append(head)

    # 2. Compact, plump pear-shaped chibi torso & broad rounded shoulders (peeks out cleanly at 50° pitch!)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=4, radius=0.168, location=(0, -0.004, 0.258))
    torso = bpy.context.active_object
    torso.scale = (1.13, 0.98, 1.12)
    bpy.ops.object.transform_apply(scale=True)
    for v in torso.data.vertices:
        if v.co.z > 0.28:
            v.co.x *= 1.04
        elif v.co.z < 0.19:
            v.co.x *= 0.95
    torso.data.materials.append(mats["PawnBody"])
    for p in torso.data.polygons:
        p.use_smooth = True
    objs.append(torso)

    # 3. Cute plump stubby arms nestled smoothly into torso sides
    for side in (-1, 1):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=5, ring_count=4, radius=0.068, location=(side * 0.158, 0.024, 0.260))
        arm = bpy.context.active_object
        arm.scale = (0.80, 0.88, 1.36)
        arm.rotation_euler = (-0.18, side * 0.22, 0.0)
        bpy.ops.object.transform_apply(rotation=True, scale=True)
        arm.data.materials.append(mats["PawnBody"])
        for p in arm.data.polygons:
            p.use_smooth = True
        objs.append(arm)

    # 4. Cute short chunky rounded legs/feet (grounded cleanly at z=0)
    for side in (-1, 1):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=5, ring_count=3, radius=0.072, location=(side * 0.070, 0.016, 0.080))
        leg = bpy.context.active_object
        leg.scale = (0.94, 1.12, 1.18)
        bpy.ops.object.transform_apply(scale=True)
        for v in leg.data.vertices:
            if v.co.z < 0.0:
                v.co.z = 0.0
        leg.data.materials.append(mats["PawnBody"])
        for p in leg.data.polygons:
            p.use_smooth = True
        objs.append(leg)

    # Join & bake deep crevice-aware AO into vertex color Col (crisp neck shadow ring + bright crown)
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    merged = bpy.context.active_object
    merged.name = "Passenger"
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    mesh = merged.data
    attr = mesh.color_attributes.get("Col")
    if attr is None:
        attr = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
    for poly in mesh.polygons:
        for loop_idx in poly.loop_indices:
            co = mesh.vertices[mesh.loops[loop_idx].vertex_index].co
            z = co.z
            r_xy = math.hypot(co.x, co.y)
            # Soft vertical AO lift from feet to top of head
            ao = 0.48 + 0.52 * max(0.0, min(1.0, z / 0.49))
            # Crisp deep neck crevice shadow ring around z=0.365 so every round head pops cleanly!
            neck_dist = abs(z - 0.365)
            if neck_dist < 0.095:
                neck_dip = (1.0 - neck_dist / 0.095) ** 1.3 * 0.54
                ao -= neck_dip
            # Subtle under-arm & inner-leg crevice tuck
            if 0.12 < z < 0.32 and r_xy < 0.14:
                ao -= 0.12
            # Luminous bright crown on top half of the round head (z >= 0.49)
            if z >= 0.49:
                ao = 1.0
            ao = max(0.24, min(1.0, ao))
            attr.data[loop_idx].color = (ao, ao, ao, 1.0)

    tri_count = sum(max(1, len(p.vertices) - 2) for p in merged.data.polygons)
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(OUT_MODELS_DIR, "passenger.glb"),
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_materials="EXPORT",
    )
    return tri_count


def build_garage():
    """
    Sculpted blue-grey tunnel garage ("lift"):
    - Prominent hooded arched exit portal on local +Y (exports to Three.js -Z = exact exit direction!)
    - Tall wide dark recessed tunnel mouth (visible unmistakably from 50° overhead camera on ALL angles!)
    - Subtle bright threshold ramp lip right in front of the exit mouth so players instantly read
      which side cars emerge from.
    """
    clear_scene()
    mats = create_standard_materials()
    objs = []

    # Main rounded housing block (slightly tapered back, flat roof pad for directional arrow)
    objs.append(
        add_beveled_box(
            "GarageHousing",
            (1.02, 0.96, 0.80),
            (0.0, -0.04, 0.0),
            mats["GarageShell"],
            bevel_width=0.14,
            segments=3,
        )
    )

    # Prominent protruding hooded portal arch on the EXIT face (+Y -> Three.js -Z!)
    bpy.ops.mesh.primitive_cylinder_add(vertices=18, radius=0.41, depth=0.22, location=(0.0, 0.44, 0.36))
    rim_top = bpy.context.active_object
    rim_top.rotation_euler = (math.pi / 2, 0.0, 0.0)
    bpy.ops.object.transform_apply(rotation=True)
    rim_top.data.materials.append(mats["GarageShell"])
    for p in rim_top.data.polygons:
        p.use_smooth = True
    objs.append(rim_top)

    objs.append(
        add_beveled_box(
            "PortalRimLower",
            (0.82, 0.22, 0.36),
            (0.0, 0.44, 0.0),
            mats["GarageShell"],
            bevel_width=0.025,
            segments=2,
        )
    )

    # Tall, wide, deep dark arched tunnel opening unmistakably marking the exit side!
    bpy.ops.mesh.primitive_cylinder_add(vertices=18, radius=0.33, depth=0.14, location=(0.0, 0.515, 0.35))
    arch_dark = bpy.context.active_object
    arch_dark.rotation_euler = (math.pi / 2, 0.0, 0.0)
    bpy.ops.object.transform_apply(rotation=True)
    arch_dark.data.materials.append(mats["TunnelDark"])
    for p in arch_dark.data.polygons:
        p.use_smooth = True
    objs.append(arch_dark)

    objs.append(
        add_beveled_box(
            "TunnelDoorLower",
            (0.66, 0.14, 0.35),
            (0.0, 0.515, 0.0),
            mats["TunnelDark"],
            bevel_width=0.0,
            segments=1,
        )
    )

    # Subtle bright exit apron threshold strip right at the mouth base
    objs.append(
        add_beveled_box(
            "ExitThreshold",
            (0.68, 0.10, 0.035),
            (0.0, 0.57, 0.0),
            mats["VehicleTrim"],
            bevel_width=0.008,
            segments=1,
            vcol_srgb=TRIM_COLORS["BumperLight"],
        )
    )

    return join_and_export(objs, os.path.join(OUT_MODELS_DIR, "garage.glb"), "Garage")


def build_wall():
    clear_scene()
    mats = create_standard_materials()
    objs = [
        add_beveled_box("WallBase", (0.80, 0.80, 0.38), (0.0, 0.0, 0.0), mats["Concrete"], bevel_width=0.08, segments=2, vcol_srgb=(0.64, 0.70, 0.78)),
        add_beveled_box("WallTrim", (0.70, 0.70, 0.07), (0.0, 0.0, 0.36), mats["Concrete"], bevel_width=0.015, segments=1, vcol_srgb=(0.40, 0.46, 0.56)),
        add_beveled_box("WallCap", (0.62, 0.62, 0.11), (0.0, 0.0, 0.41), mats["Concrete"], bevel_width=0.04, segments=1, vcol_srgb=(0.64, 0.70, 0.78)),
    ]
    return join_and_export(objs, os.path.join(OUT_MODELS_DIR, "wall.glb"), "Wall")


def build_planter():
    """Chunky sculpted multi-lobe lime topiary shrub in rounded stone planter."""
    clear_scene()
    mats = create_standard_materials()
    objs = [
        add_beveled_box("PotBase", (0.64, 0.64, 0.25), (0.0, 0.0, 0.0), mats["Planter"], bevel_width=0.09, segments=1, top_taper=(1.04, 1.04), vcol_srgb=(0.74, 0.80, 0.88)),
        add_beveled_box("Soil", (0.48, 0.48, 0.05), (0.0, 0.0, 0.22), mats["Planter"], bevel_width=0.0, segments=1, vcol_srgb=(0.24, 0.20, 0.17), omit_face=("-z",)),
    ]

    # Plump sculpted 5-lobe stylized topiary bush
    lobes = [
        ((0.0, 0.0, 0.50), 0.25, (1.02, 1.02, 1.24), 8, 5),
        ((0.12, 0.08, 0.40), 0.16, (1.0, 1.0, 1.0), 7, 4),
        ((-0.12, 0.08, 0.40), 0.16, (1.0, 1.0, 1.0), 7, 4),
        ((0.10, -0.10, 0.42), 0.16, (1.0, 1.0, 1.0), 7, 4),
        ((-0.10, -0.10, 0.42), 0.16, (1.0, 1.0, 1.0), 7, 4),
    ]
    top_lin = srgb_to_linear((0.62, 0.94, 0.14))
    bot_lin = srgb_to_linear((0.26, 0.64, 0.06))
    for loc, rad, scl, segs, rings in lobes:
        bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=rings, radius=rad, location=loc)
        lobe = bpy.context.active_object
        lobe.scale = scl
        bpy.ops.object.transform_apply(scale=True)
        lobe.data.materials.append(mats["Planter"])
        for p in lobe.data.polygons:
            p.use_smooth = True
        mesh = lobe.data
        attr = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
        for poly in mesh.polygons:
            for loop_idx in poly.loop_indices:
                z = mesh.vertices[mesh.loops[loop_idx].vertex_index].co.z
                t = max(0.0, min(1.0, (z - 0.22) / 0.58))
                attr.data[loop_idx].color = (
                    bot_lin[0] + (top_lin[0] - bot_lin[0]) * t,
                    bot_lin[1] + (top_lin[1] - bot_lin[1]) * t,
                    bot_lin[2] + (top_lin[2] - bot_lin[2]) * t,
                    1.0,
                )
        objs.append(lobe)

    return join_and_export(objs, os.path.join(OUT_MODELS_DIR, "planter.glb"), "Planter")


def build_streetlamp():
    clear_scene()
    mats = create_standard_materials()
    objs = []

    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.16, depth=0.12, location=(0, 0, 0.06))
    base = bpy.context.active_object
    base.data.materials.append(mats["PoleMetal"])
    for p in base.data.polygons:
        p.use_smooth = True
    paint_vertex_color(base, (0.52, 0.59, 0.69))
    objs.append(base)

    bpy.ops.mesh.primitive_cone_add(vertices=10, radius1=0.065, radius2=0.045, depth=1.24, location=(0, 0, 0.70))
    pole = bpy.context.active_object
    pole.data.materials.append(mats["PoleMetal"])
    for p in pole.data.polygons:
        p.use_smooth = True
    paint_vertex_color(pole, (0.54, 0.61, 0.71))
    objs.append(pole)

    objs.append(add_beveled_box("LampArm", (0.54, 0.08, 0.07), (0.24, 0.0, 1.28), mats["PoleMetal"], bevel_width=0.016, segments=1, vcol_srgb=(0.52, 0.59, 0.69)))
    objs.append(add_beveled_box("LampHead", (0.24, 0.14, 0.06), (0.42, 0.0, 1.255), mats["PoleMetal"], bevel_width=0.014, segments=1, vcol_srgb=(0.46, 0.53, 0.63)))
    objs.append(add_beveled_box("LampLens", (0.19, 0.10, 0.025), (0.42, 0.0, 1.24), mats["PoleMetal"], bevel_width=0.0, segments=1, vcol_srgb=(1.0, 0.96, 0.72)))

    return join_and_export(objs, os.path.join(OUT_MODELS_DIR, "streetlamp.glb"), "Streetlamp")


def build_limo():
    """
    Extra-long 4-cell luxury Stretch Limousine (24 seats = 6 squads of 4):
    - Sleek low-slung glossy body (L=3.82, W=0.88) with distinct sculpted hood, rear trunk deck,
      gold/chrome beltline trim, 6 recessed tinted privacy side windows per flank, side mirrors,
      gleaming grille, headlights, taillights, and 4 chunky wheels with metallic rims.
    """
    clear_scene()
    mats = create_standard_materials()
    objs = []

    W = 0.88
    hw = W / 2.0

    # 1. Extra-long sleek lower stretch limousine body (rear y=-1.90 to front y=+1.90)
    lower_sections = [
        (-1.90, hw * 0.84, hw * 0.80, 0.14, 0.34, 0.08),
        (-1.74, hw * 0.98, hw * 0.95, 0.11, 0.37, 0.08),
        (-1.42, hw * 1.00, hw * 0.96, 0.11, 0.38, 0.08),
        (1.18,  hw * 1.00, hw * 0.96, 0.11, 0.38, 0.08),
        (1.56,  hw * 0.96, hw * 0.90, 0.11, 0.34, 0.08),
        (1.90,  hw * 0.84, hw * 0.78, 0.14, 0.27, 0.07),
    ]
    objs.append(add_rounded_loft("LimoLower", lower_sections, mats["BodyPaint"], bevel_width=0.0, segments=1, roof_dome=0.012))

    # 2. Recessed glossy dark privacy greenhouse cabin (sleek low-profile limo cabin)
    bm = bmesh.new()
    b_pts = [
        (-hw * 0.85, -1.46, 0.36),
        (hw * 0.85, -1.46, 0.36),
        (hw * 0.89, -1.32, 0.36),
        (hw * 0.89, 1.08, 0.36),
        (hw * 0.83, 1.24, 0.355),
        (-hw * 0.83, 1.24, 0.355),
        (-hw * 0.89, 1.08, 0.36),
        (-hw * 0.89, -1.32, 0.36),
    ]
    t_pts = [
        (-hw * 0.72, -1.26, 0.62),
        (hw * 0.72, -1.26, 0.62),
        (hw * 0.76, -1.14, 0.62),
        (hw * 0.76, 0.86, 0.62),
        (hw * 0.71, 0.96, 0.615),
        (-hw * 0.71, 0.96, 0.615),
        (-hw * 0.76, 0.86, 0.62),
        (-hw * 0.76, -1.14, 0.62),
    ]
    b_verts = [bm.verts.new(p) for p in b_pts]
    t_verts = [bm.verts.new(p) for p in t_pts]
    for j in range(len(b_verts)):
        jn = (j + 1) % len(b_verts)
        bm.faces.new((b_verts[j], b_verts[jn], t_verts[jn], t_verts[j]))
    bm.faces.new(list(reversed(b_verts)))
    bm.faces.new(t_verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    g_mesh = bpy.data.meshes.new("LimoGlass")
    bm.to_mesh(g_mesh)
    bm.free()
    g_obj = bpy.data.objects.new("LimoGlass", g_mesh)
    bpy.context.scene.collection.objects.link(g_obj)
    g_obj.data.materials.append(mats["Glass"])
    for p in g_obj.data.polygons:
        p.use_smooth = True
    objs.append(g_obj)

    # 3. Long glossy domed limo roof crown (z=0.68 top pad)
    roof_sections = [
        (-1.32, hw * 0.76, hw * 0.70, 0.605, 0.668, 0.038),
        (-1.14, hw * 0.80, hw * 0.74, 0.608, 0.678, 0.038),
        (0.86,  hw * 0.80, hw * 0.74, 0.608, 0.678, 0.038),
        (0.98,  hw * 0.75, hw * 0.68, 0.602, 0.665, 0.038),
    ]
    objs.append(add_rounded_loft("LimoRoof", roof_sections, mats["BodyPaint"], bevel_width=0.0, segments=1, roof_dome=0.014))

    # 4. Continuous flush A/B/C/D/E/F pillars creating 5 luxury privacy windows per flank + gold side trim!
    for side in (-1, 1):
        objs.append(add_pillar_strut(f"LimoA_{side}", (side * hw * 0.87, 1.17, 0.355), (side * hw * 0.75, 0.93, 0.625), 0.088, 0.11, mats["BodyPaint"]))
        objs.append(add_pillar_strut(f"LimoRear_{side}", (side * hw * 0.87, -1.39, 0.355), (side * hw * 0.75, -1.21, 0.625), 0.095, 0.14, mats["BodyPaint"]))
        for y_pil in (-0.84, -0.36, 0.12, 0.56):
            objs.append(add_pillar_strut(f"LimoMid_{side}_{y_pil:.2f}", (side * hw * 0.90, y_pil, 0.355), (side * hw * 0.77, y_pil, 0.625), 0.074, 0.088, mats["BodyPaint"]))
        # Luxury gold accent molding stripe along flank
        objs.append(add_beveled_box(f"LimoGoldStripe_{side}", (0.035, 3.10, 0.042), (side * (hw * 0.99), -0.02, 0.25), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["GoldTrim"], omit_face=("-x" if side > 0 else "+x",)))
        # Side mirrors
        objs.append(add_beveled_box(f"LimoMirror_{side}", (0.075, 0.06, 0.055), (side * (hw * 0.98), 1.05, 0.38), mats["BodyPaint"], bevel_width=0.0, segments=1))

    # 5. Gold luxury hood emblem / grille, bright headlights, taillights, and chrome bumpers
    objs.append(add_beveled_box("LimoGrille", (0.36, 0.055, 0.085), (0.0, 1.89, 0.195), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["GoldTrim"], omit_face=("-y",)))
    objs.append(add_beveled_box("LimoFrontBumper", (W * 0.92, 0.11, 0.085), (0.0, 1.88, 0.105), mats["VehicleTrim"], bevel_width=0.022, segments=1, vcol_srgb=TRIM_COLORS["BumperLight"]))
    objs.append(add_beveled_box("LimoRearBumper", (W * 0.92, 0.11, 0.085), (0.0, -1.88, 0.105), mats["VehicleTrim"], bevel_width=0.022, segments=1, vcol_srgb=TRIM_COLORS["BumperLight"]))
    for side in (-1, 1):
        objs.append(add_beveled_box(f"LimoHL_{side}", (0.17, 0.065, 0.085), (side * 0.285, 1.885, 0.215), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["Headlight"], omit_face=("-y",)))
        objs.append(add_beveled_box(f"LimoTL_{side}", (0.18, 0.065, 0.085), (side * 0.285, -1.885, 0.225), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["Taillight"], omit_face=("+y",)))

    objs.extend(add_wheel_pair(1.32, hw * 0.89, 0.15, 0.125, mats, "LimoFrontWheel", bevel_tire=False))
    objs.extend(add_wheel_pair(-1.32, hw * 0.89, 0.15, 0.125, mats, "LimoRearWheel", bevel_tire=False))

    return join_and_export(objs, os.path.join(OUT_MODELS_DIR, "limo.glb"), "Limo")


def build_ambulance():
    """
    2-cell Emergency Ambulance (8 seats = 2 squads of 4):
    - Crisp pearl-white box-van silhouette with bold red emergency side stripes & side red crosses
    - Iconic red/white/blue roof siren lightbar above the cab windshield
    - Flat rear box roof pad at z=0.77 for bold countdown badge & directional arrow!
    """
    clear_scene()
    mats = create_standard_materials()
    objs = []

    W = 0.88
    hw = W / 2.0

    # 1. Lower ambulance chassis + tall medical box body (rear y=-0.92 to front y=+0.92)
    lower_sections = [
        (-0.92, hw * 0.90, hw * 0.88, 0.14, 0.42, 0.07),
        (-0.78, hw * 1.00, hw * 0.98, 0.11, 0.44, 0.07),
        (0.46,  hw * 1.00, hw * 0.98, 0.11, 0.44, 0.07),
        (0.76,  hw * 0.95, hw * 0.90, 0.12, 0.36, 0.07),
        (0.92,  hw * 0.84, hw * 0.78, 0.15, 0.29, 0.06),
    ]
    objs.append(add_rounded_loft("AmbLower", lower_sections, mats["BodyPaint"], bevel_width=0.0, segments=1))

    # 2. Tall white medical rear cabin box (y=-0.90 .. +0.34, z=0.40 .. 0.76)
    box_sections = [
        (-0.90, hw * 0.96, hw * 0.90, 0.40, 0.75, 0.065),
        (-0.76, hw * 0.98, hw * 0.92, 0.40, 0.765, 0.065),
        (0.24,  hw * 0.98, hw * 0.92, 0.40, 0.765, 0.065),
        (0.36,  hw * 0.95, hw * 0.89, 0.40, 0.745, 0.065),
    ]
    objs.append(add_rounded_loft("AmbBox", box_sections, mats["BodyPaint"], bevel_width=0.0, segments=1, roof_dome=0.012))

    # 3. Sloped cab windshield & cab side glass (y=+0.34 .. +0.62)
    bm = bmesh.new()
    b_pts = [
        (-hw * 0.86, 0.32, 0.38),
        (hw * 0.86, 0.32, 0.38),
        (hw * 0.83, 0.62, 0.37),
        (-hw * 0.83, 0.62, 0.37),
    ]
    t_pts = [
        (-hw * 0.78, 0.32, 0.66),
        (hw * 0.78, 0.32, 0.66),
        (hw * 0.75, 0.46, 0.65),
        (-hw * 0.75, 0.46, 0.65),
    ]
    b_verts = [bm.verts.new(p) for p in b_pts]
    t_verts = [bm.verts.new(p) for p in t_pts]
    for j in range(4):
        jn = (j + 1) % 4
        bm.faces.new((b_verts[j], b_verts[jn], t_verts[jn], t_verts[j]))
    bm.faces.new(list(reversed(b_verts)))
    bm.faces.new(t_verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    g_mesh = bpy.data.meshes.new("AmbGlass")
    bm.to_mesh(g_mesh)
    bm.free()
    g_obj = bpy.data.objects.new("AmbGlass", g_mesh)
    bpy.context.scene.collection.objects.link(g_obj)
    g_obj.data.materials.append(mats["Glass"])
    for p in g_obj.data.polygons:
        p.use_smooth = True
    objs.append(g_obj)

    # Cab roof cap + front A-pillars
    cab_roof = [
        (0.26, hw * 0.82, hw * 0.76, 0.64, 0.70, 0.03),
        (0.49, hw * 0.80, hw * 0.74, 0.64, 0.695, 0.03),
    ]
    objs.append(add_rounded_loft("AmbCabRoof", cab_roof, mats["BodyPaint"], bevel_width=0.0, segments=1))
    for side in (-1, 1):
        objs.append(add_pillar_strut(f"AmbA_{side}", (side * hw * 0.86, 0.59, 0.37), (side * hw * 0.77, 0.44, 0.66), 0.082, 0.095, mats["BodyPaint"]))
        # Bold red emergency stripe & sculpted Red Cross emblem on both flanks!
        inward = ("-x",) if side > 0 else ("+x",)
        objs.append(add_beveled_box(f"AmbStripe_{side}", (0.04, 1.38, 0.075), (side * (hw * 0.995), -0.18, 0.28), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["MedicRed"], omit_face=inward))
        objs.append(add_beveled_box(f"AmbCrossH_{side}", (0.045, 0.24, 0.08), (side * (hw * 0.985), -0.28, 0.54), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["MedicRed"], omit_face=inward))
        objs.append(add_beveled_box(f"AmbCrossV_{side}", (0.045, 0.08, 0.24), (side * (hw * 0.985), -0.28, 0.54), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["MedicRed"], omit_face=inward))

    # Iconic Red / White / Blue Emergency Siren Lightbar on front of medical box roof!
    objs.append(add_beveled_box("SirenBase", (0.58, 0.14, 0.04), (0.0, 0.32, 0.755), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["BumperDark"], omit_face=("-z",)))
    objs.append(add_beveled_box("SirenRed", (0.20, 0.12, 0.075), (-0.18, 0.32, 0.785), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["MedicRed"], omit_face=("-z",)))
    objs.append(add_beveled_box("SirenMid", (0.14, 0.12, 0.07), (0.0, 0.32, 0.785), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["BumperLight"], omit_face=("-z",)))
    objs.append(add_beveled_box("SirenBlue", (0.20, 0.12, 0.075), (0.18, 0.32, 0.785), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["SirenBlue"], omit_face=("-z",)))

    # Front grille, headlights, taillights, silver bumpers & wheels
    objs.append(add_beveled_box("AmbGrille", (0.34, 0.05, 0.08), (0.0, 0.915, 0.20), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["GrilleDark"], omit_face=("-y",)))
    objs.append(add_beveled_box("AmbFrontBumper", (W * 0.92, 0.105, 0.085), (0.0, 0.905, 0.105), mats["VehicleTrim"], bevel_width=0.022, segments=1, vcol_srgb=TRIM_COLORS["BumperLight"]))
    objs.append(add_beveled_box("AmbRearBumper", (W * 0.92, 0.105, 0.085), (0.0, -0.905, 0.105), mats["VehicleTrim"], bevel_width=0.022, segments=1, vcol_srgb=TRIM_COLORS["BumperLight"]))
    for side in (-1, 1):
        objs.append(add_beveled_box(f"AmbHL_{side}", (0.165, 0.065, 0.085), (side * 0.275, 0.91, 0.215), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["Headlight"], omit_face=("-y",)))
        objs.append(add_beveled_box(f"AmbTL_{side}", (0.165, 0.065, 0.085), (side * 0.275, -0.91, 0.24), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["Taillight"], omit_face=("+y",)))

    objs.extend(add_wheel_pair(0.56, hw * 0.89, 0.15, 0.125, mats, "AmbFrontWheel", bevel_tire=False))
    objs.extend(add_wheel_pair(-0.56, hw * 0.89, 0.15, 0.125, mats, "AmbRearWheel", bevel_tire=False))

    return join_and_export(objs, os.path.join(OUT_MODELS_DIR, "ambulance.glb"), "Ambulance")


def _paint_part_with_ao(obj, base_srgb, z_scale=0.52):
    """Paints a chibi sub-part with its sRGB color multiplied by soft vertical/neck AO into Col."""
    lin = srgb_to_linear(base_srgb)
    mesh = obj.data
    attr = mesh.color_attributes.get("Col")
    if attr is None:
        attr = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
    for poly in mesh.polygons:
        for loop_idx in poly.loop_indices:
            co = mesh.vertices[mesh.loops[loop_idx].vertex_index].co
            z = co.z
            ao = 0.62 + 0.38 * max(0.0, min(1.0, z / z_scale))
            neck_dist = abs(z - 0.365)
            if neck_dist < 0.085:
                ao -= (1.0 - neck_dist / 0.085) * 0.30
            ao = max(0.38, min(1.0, ao))
            attr.data[loop_idx].color = (lin[0] * ao, lin[1] * ao, lin[2] * ao, 1.0)


def build_passenger_suit():
    """
    Chibi 'Dude in Suit' VIP character matching Stretch Limos:
    - Sleek dark charcoal-navy tailored suit torso/arms/legs + crisp white dress shirt collar + crimson/gold tie
    - Cute rounded warm-peach/ivory chibi head with neat dark hair cap & sunglasses visor!
    """
    clear_scene()
    mats = create_standard_materials()
    objs = []

    suit_dark = (0.14, 0.17, 0.24)
    skin_warm = (0.98, 0.82, 0.70)
    hair_dark = (0.16, 0.13, 0.12)
    shirt_white = (0.96, 0.97, 0.99)
    tie_gold = (0.95, 0.18, 0.22)

    # Head
    bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=5, radius=0.176, location=(0, 0, 0.51))
    head = bpy.context.active_object
    head.scale = (1.03, 1.02, 0.96)
    bpy.ops.object.transform_apply(scale=True)
    head.data.materials.append(mats["PawnBody"])
    for p in head.data.polygons:
        p.use_smooth = True
    _paint_part_with_ao(head, skin_warm)
    objs.append(head)

    # Sleek hair cap on upper/back half of head (match head 8-seg alignment, remove hidden lower pole)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=4, radius=0.184, location=(0, -0.024, 0.545))
    hair = bpy.context.active_object
    hair.scale = (1.03, 0.99, 0.78)
    bpy.ops.object.transform_apply(scale=True)
    bm_h = bmesh.new()
    bm_h.from_mesh(hair.data)
    to_del = [v for v in bm_h.verts if v.co.z < 0.45]
    if to_del:
        bmesh.ops.delete(bm_h, geom=to_del, context="VERTS")
    bm_h.to_mesh(hair.data)
    bm_h.free()
    hair.data.materials.append(mats["PawnBody"])
    for p in hair.data.polygons:
        p.use_smooth = True
    _paint_part_with_ao(hair, hair_dark)
    objs.append(hair)

    # Cool dark VIP sunglasses across front (+Y) of head
    shades = add_beveled_box("VipShades", (0.21, 0.08, 0.055), (0.0, 0.155, 0.495), mats["PawnBody"], bevel_width=0.0, segments=1, omit_face=("-y",))
    _paint_part_with_ao(shades, (0.08, 0.10, 0.14))
    objs.append(shades)

    # Tailored suit torso
    bpy.ops.mesh.primitive_uv_sphere_add(segments=7, ring_count=4, radius=0.170, location=(0, -0.004, 0.258))
    torso = bpy.context.active_object
    torso.scale = (1.14, 0.98, 1.12)
    bpy.ops.object.transform_apply(scale=True)
    torso.data.materials.append(mats["PawnBody"])
    for p in torso.data.polygons:
        p.use_smooth = True
    _paint_part_with_ao(torso, suit_dark)
    objs.append(torso)

    # Crisp white shirt V + red tie on front (+Y) of suit!
    shirt = add_beveled_box("ShirtFront", (0.11, 0.05, 0.16), (0.0, 0.148, 0.24), mats["PawnBody"], bevel_width=0.0, segments=1, top_taper=(1.2, 1.0), omit_face=("-y",))
    _paint_part_with_ao(shirt, shirt_white)
    objs.append(shirt)
    tie = add_beveled_box("RedTie", (0.048, 0.04, 0.15), (0.0, 0.165, 0.215), mats["PawnBody"], bevel_width=0.0, segments=1, omit_face=("-y",))
    _paint_part_with_ao(tie, tie_gold)
    objs.append(tie)

    # Suit arms & legs
    for side in (-1, 1):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=5, ring_count=4, radius=0.068, location=(side * 0.158, 0.024, 0.260))
        arm = bpy.context.active_object
        arm.scale = (0.80, 0.88, 1.36)
        arm.rotation_euler = (-0.18, side * 0.22, 0.0)
        bpy.ops.object.transform_apply(rotation=True, scale=True)
        arm.data.materials.append(mats["PawnBody"])
        for p in arm.data.polygons:
            p.use_smooth = True
        _paint_part_with_ao(arm, suit_dark)
        objs.append(arm)

        bpy.ops.mesh.primitive_uv_sphere_add(segments=5, ring_count=3, radius=0.072, location=(side * 0.070, 0.016, 0.080))
        leg = bpy.context.active_object
        leg.scale = (0.94, 1.12, 1.18)
        bpy.ops.object.transform_apply(scale=True)
        for v in leg.data.vertices:
            if v.co.z < 0.0:
                v.co.z = 0.0
        leg.data.materials.append(mats["PawnBody"])
        for p in leg.data.polygons:
            p.use_smooth = True
        _paint_part_with_ao(leg, suit_dark)
        objs.append(leg)

    return join_and_export(objs, os.path.join(OUT_MODELS_DIR, "passenger_suit.glb"), "PassengerSuit")


def build_passenger_medic():
    """
    Chibi 'Medic-Hat Unit' matching Emergency Ambulances:
    - Crisp pearl-white chibi body (identical silhouette to regular units!)
    - Sculpted white medic/ambulance cap perched cleanly on top of the head with a bold bright Red Cross
      clearly readable from our 50° overhead gameplay camera!
    """
    clear_scene()
    mats = create_standard_materials()
    objs = []

    white_body = (0.95, 0.97, 1.00)
    hat_white = (1.00, 1.00, 1.00)
    hat_trim = (0.92, 0.15, 0.18)

    # Head
    bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=5, radius=0.176, location=(0, 0, 0.505))
    head = bpy.context.active_object
    head.scale = (1.03, 1.02, 0.95)
    bpy.ops.object.transform_apply(scale=True)
    head.data.materials.append(mats["PawnBody"])
    for p in head.data.polygons:
        p.use_smooth = True
    _paint_part_with_ao(head, white_body)
    objs.append(head)

    # Iconic Medic Cap perched cleanly on the crown (reads unmistakably from overhead!)
    cap_band = add_beveled_box("MedicCapBand", (0.28, 0.24, 0.065), (0.0, 0.0, 0.64), mats["PawnBody"], bevel_width=0.0, segments=1, omit_face=("+z", "-z"))
    _paint_part_with_ao(cap_band, hat_trim, z_scale=0.72)
    objs.append(cap_band)

    cap_top = add_beveled_box("MedicCapTop", (0.26, 0.22, 0.085), (0.0, 0.0, 0.68), mats["PawnBody"], bevel_width=0.0, segments=1, omit_face=("-z",))
    _paint_part_with_ao(cap_top, hat_white, z_scale=0.76)
    objs.append(cap_top)

    # Bold Red Cross on the TOP of the medic hat (visible at 50° gameplay angle!)
    cross_h = add_beveled_box("MedicCrossH", (0.16, 0.055, 0.022), (0.0, 0.0, 0.762), mats["PawnBody"], bevel_width=0.0, segments=1, omit_face=("-z",))
    _paint_part_with_ao(cross_h, hat_trim, z_scale=0.78)
    objs.append(cross_h)
    cross_v = add_beveled_box("MedicCrossV", (0.055, 0.16, 0.022), (0.0, 0.0, 0.762), mats["PawnBody"], bevel_width=0.0, segments=1, omit_face=("-z",))
    _paint_part_with_ao(cross_v, hat_trim, z_scale=0.78)
    objs.append(cross_v)

    # White chibi torso, arms & legs
    bpy.ops.mesh.primitive_uv_sphere_add(segments=7, ring_count=4, radius=0.168, location=(0, -0.004, 0.255))
    torso = bpy.context.active_object
    torso.scale = (1.13, 0.98, 1.11)
    bpy.ops.object.transform_apply(scale=True)
    torso.data.materials.append(mats["PawnBody"])
    for p in torso.data.polygons:
        p.use_smooth = True
    _paint_part_with_ao(torso, white_body)
    objs.append(torso)

    for side in (-1, 1):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=5, ring_count=4, radius=0.068, location=(side * 0.158, 0.024, 0.258))
        arm = bpy.context.active_object
        arm.scale = (0.80, 0.88, 1.35)
        arm.rotation_euler = (-0.18, side * 0.22, 0.0)
        bpy.ops.object.transform_apply(rotation=True, scale=True)
        arm.data.materials.append(mats["PawnBody"])
        for p in arm.data.polygons:
            p.use_smooth = True
        _paint_part_with_ao(arm, white_body)
        objs.append(arm)

        bpy.ops.mesh.primitive_uv_sphere_add(segments=5, ring_count=3, radius=0.072, location=(side * 0.070, 0.016, 0.078))
        leg = bpy.context.active_object
        leg.scale = (0.94, 1.12, 1.18)
        bpy.ops.object.transform_apply(scale=True)
        for v in leg.data.vertices:
            if v.co.z < 0.0:
                v.co.z = 0.0
        leg.data.materials.append(mats["PawnBody"])
        for p in leg.data.polygons:
            p.use_smooth = True
        _paint_part_with_ao(leg, white_body)
        objs.append(leg)

    return join_and_export(objs, os.path.join(OUT_MODELS_DIR, "passenger_medic.glb"), "PassengerMedic")


def build_boulder():
    """Chunky faceted stylized granite boulder for boulder-locked boarding bays."""
    clear_scene()
    mats = create_standard_materials()
    objs = []
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=0.40, location=(0.0, 0.0, 0.30))
    rock = bpy.context.active_object
    rock.scale = (1.02, 1.16, 0.82)
    bpy.ops.object.transform_apply(scale=True)
    for i, v in enumerate(rock.data.vertices):
        # Deterministic organic faceted rock facets
        n = math.sin(v.co.x * 9.3 + v.co.y * 7.1) * 0.055 + math.cos(v.co.z * 11.7 + i) * 0.035
        v.co.x *= 1.0 + n
        v.co.y *= 1.0 - n * 0.8
        if v.co.z < 0.0:
            v.co.z = 0.0
    rock.data.materials.append(mats["Concrete"])
    for p in rock.data.polygons:
        p.use_smooth = False
    _paint_part_with_ao(rock, (0.64, 0.69, 0.76), z_scale=0.62)
    objs.append(rock)
    return join_and_export(objs, os.path.join(OUT_MODELS_DIR, "boulder.glb"), "Boulder")


def build_coach():
    """
    40-Seat Jumbo Double-Decker Express Coach Bus (4 cells long, 3 axles / 6 wheels!):
    Unmistakably the largest regular vehicle on the lot, towering over car (8), van (16), and bus (24)
    with dual-deck recessed sapphire glass, painted mid-deck beltline, 5 side pillars, twin roof AC pods
    flanking a clean center roof arrow pad, and tandem rear wheels.
    """
    clear_scene()
    mats = create_standard_materials()
    objs = []

    W = 0.90
    hw = W / 2.0

    # 1. Lower hull body (length ~3.76 -> -1.88 to +1.88, taller skirt!)
    lower_sections = [
        (-1.88, hw * 0.91, hw * 0.89, 0.14, 0.42, 0.075),
        (-1.72, hw * 1.00, hw * 0.98, 0.11, 0.44, 0.075),
        (1.66,  hw * 1.00, hw * 0.98, 0.11, 0.44, 0.075),
        (1.88,  hw * 0.90, hw * 0.86, 0.14, 0.41, 0.070),
    ]
    objs.append(add_rounded_loft("CoachLower", lower_sections, mats["BodyPaint"], bevel_width=0.0, segments=1))

    # 2. Recessed panoramic glass core spanning BOTH decks (z = 0.42..0.94)
    bm = bmesh.new()
    b_pts = [
        (-hw * 0.88, -1.80, 0.42),
        (hw * 0.88, -1.80, 0.42),
        (hw * 0.91, -1.66, 0.42),
        (hw * 0.91, 1.62, 0.42),
        (hw * 0.87, 1.78, 0.415),
        (-hw * 0.87, 1.78, 0.415),
        (-hw * 0.91, 1.62, 0.42),
        (-hw * 0.91, -1.66, 0.42),
    ]
    t_pts = [
        (-hw * 0.81, -1.74, 0.94),
        (hw * 0.81, -1.74, 0.94),
        (hw * 0.84, -1.60, 0.94),
        (hw * 0.84, 1.54, 0.94),
        (hw * 0.79, 1.66, 0.935),
        (-hw * 0.79, 1.66, 0.935),
        (-hw * 0.84, 1.54, 0.94),
        (-hw * 0.84, -1.60, 0.94),
    ]
    b_verts = [bm.verts.new(p) for p in b_pts]
    t_verts = [bm.verts.new(p) for p in t_pts]
    for j in range(len(b_verts)):
        jn = (j + 1) % len(b_verts)
        bm.faces.new((b_verts[j], b_verts[jn], t_verts[jn], t_verts[j]))
    bm.faces.new(list(reversed(b_verts)))
    bm.faces.new(t_verts)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    g_mesh = bpy.data.meshes.new("CoachGlass")
    bm.to_mesh(g_mesh)
    bm.free()
    g_obj = bpy.data.objects.new("CoachGlass", g_mesh)
    bpy.context.scene.collection.objects.link(g_obj)
    g_obj.data.materials.append(mats["Glass"])
    for p in g_obj.data.polygons:
        p.use_smooth = True
    objs.append(g_obj)

    # 3. Bold painted mid-deck beltline separating lower & upper passenger decks (classic double-decker!)
    belt_sections = [
        (-1.80, hw * 0.89, hw * 0.88, 0.62, 0.70, 0.03),
        (1.74,  hw * 0.89, hw * 0.87, 0.62, 0.70, 0.03),
    ]
    objs.append(add_rounded_loft("CoachMidBelt", belt_sections, mats["BodyPaint"], bevel_width=0.0, segments=1))

    # 4. Convex high-deck roof cap (z = 0.92..1.04) leaving a generous center pad for the roof arrow
    roof_sections = [
        (-1.78, hw * 0.86, hw * 0.79, 0.92, 1.03, 0.045),
        (-1.62, hw * 0.90, hw * 0.84, 0.93, 1.045, 0.045),
        (1.52,  hw * 0.90, hw * 0.84, 0.93, 1.045, 0.045),
        (1.70,  hw * 0.84, hw * 0.77, 0.91, 1.02, 0.045),
    ]
    objs.append(add_rounded_loft("CoachRoof", roof_sections, mats["BodyPaint"], bevel_width=0.0, segments=1))

    # Twin sleek white roof HVAC pods at front & rear edges (framing the center directional arrow!)
    for y_pod in (-1.34, 1.24):
        objs.append(
            add_beveled_box(
                f"CoachAC_{y_pod:.2f}",
                (W * 0.56, 0.34, 0.075),
                (0.0, y_pod, 1.072),
                mats["VehicleTrim"],
                bevel_width=0.0,
                segments=1,
                vcol_srgb=TRIM_COLORS["BumperLight"],
                omit_face=("-z",),
            )
        )

    # 5. Continuous flush painted pillars (A, D, and 5 side pillars -> 6 crisp double-deck window bays!)
    for side in (-1, 1):
        objs.append(add_pillar_strut(f"CoachA_{side}", (side * hw * 0.90, 1.72, 0.42), (side * hw * 0.82, 1.60, 0.94), 0.095, 0.125, mats["BodyPaint"]))
        objs.append(add_pillar_strut(f"CoachD_{side}", (side * hw * 0.90, -1.76, 0.42), (side * hw * 0.82, -1.70, 0.94), 0.095, 0.135, mats["BodyPaint"]))
        for y_pil in (-1.12, -0.56, 0.0, 0.56, 1.12):
            objs.append(add_pillar_strut(f"CoachS_{side}_{y_pil:.2f}", (side * hw * 0.93, y_pil, 0.42), (side * hw * 0.85, y_pil, 0.94), 0.078, 0.092, mats["BodyPaint"]))
        objs.append(
            add_beveled_box(
                f"CoachMirror_{side}",
                (0.08, 0.065, 0.11),
                (side * (hw * 1.01), 1.66, 0.52),
                mats["BodyPaint"],
                bevel_width=0.0,
                segments=1,
                omit_face=("-x" if side > 0 else "+x",),
            )
        )

    # 6. Front grille, headlights, taillights, bumpers, and 3 axles (6 wheels!)
    objs.append(add_beveled_box("CoachGrille", (0.42, 0.055, 0.09), (0.0, 1.88, 0.22), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["GrilleDark"], omit_face=("-y",)))
    objs.append(
        add_rounded_loft(
            "CoachFrontBumper",
            [
                (1.82, W * 0.46, W * 0.46, 0.11, 0.205, 0.025),
                (1.93, W * 0.43, W * 0.43, 0.115, 0.20, 0.025),
            ],
            mats["VehicleTrim"],
            bevel_width=0.0,
            segments=1,
            vcol_srgb=TRIM_COLORS["BumperLight"],
        )
    )
    objs.append(
        add_rounded_loft(
            "CoachRearBumper",
            [
                (-1.93, W * 0.43, W * 0.43, 0.115, 0.20, 0.025),
                (-1.82, W * 0.46, W * 0.46, 0.11, 0.205, 0.025),
            ],
            mats["VehicleTrim"],
            bevel_width=0.0,
            segments=1,
            vcol_srgb=TRIM_COLORS["BumperLight"],
        )
    )
    for side in (-1, 1):
        objs.append(add_beveled_box(f"CoachHL_{side}", (0.18, 0.065, 0.095), (side * 0.31, 1.875, 0.24), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["Headlight"], omit_face=("-y",)))
        objs.append(add_beveled_box(f"CoachTL_{side}", (0.18, 0.065, 0.095), (side * 0.31, -1.875, 0.25), mats["VehicleTrim"], bevel_width=0.0, segments=1, vcol_srgb=TRIM_COLORS["Taillight"], omit_face=("+y",)))

    objs.extend(add_wheel_pair(1.22, hw * 0.90, 0.165, 0.13, mats, "CoachFrontWheel", bevel_tire=False))
    objs.extend(add_wheel_pair(-0.92, hw * 0.90, 0.165, 0.13, mats, "CoachMidRearWheel", bevel_tire=False))
    objs.extend(add_wheel_pair(-1.38, hw * 0.90, 0.165, 0.13, mats, "CoachBackRearWheel", bevel_tire=False))

    return join_and_export(objs, os.path.join(OUT_MODELS_DIR, "coach.glb"), "Coach")


if __name__ == "__main__":
    only = set(sys.argv[sys.argv.index("--") + 1 :]) if "--" in sys.argv else None
    builders = {
        "car": build_car,
        "bus": build_bus,
        "van": build_van,
        "coach": build_coach,
        "limo": build_limo,
        "ambulance": build_ambulance,
        "passenger": build_passenger,
        "passenger_suit": build_passenger_suit,
        "passenger_medic": build_passenger_medic,
        "boulder": build_boulder,
        "garage": build_garage,
        "wall": build_wall,
        "planter": build_planter,
        "streetlamp": build_streetlamp,
    }
    stats = {
        name: fn()
        for name, fn in builders.items()
        if only is None or name in only
    }
    print("LIKE_FOR_LIKE_GLB_TRIS:", stats)
