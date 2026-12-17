"""Shared Blender 5.3.0 kit builder utilities for There's Traffic Everywhere regional asset kits.

Coordinate conventions (matching `assets/blender/build_assets.py` & `web/src/scene/AssetLibrary.ts`):
- Blender +X = width (left/right)
- Blender +Y = forward length (exports to Three.js/glTF -Z with `export_yup=True`)
- Blender +Z = height up (exports to Three.js/glTF +Y with `export_yup=True`)
"""

import math
import os
import bmesh
import bpy
from mathutils import Euler, Vector

# Canonical vehicle native dimensions matching `VEHICLE_NATIVE_SPECS` in `web/src/scene/AssetLibrary.ts`.
VEHICLE_SPECS = {
    "car": {
        "nativeW": 0.88,
        "nativeH": 0.72,
        "nativeL": 1.84,
        "forwardAxis": "+Y",
        "maxTris": 900,
    },
    "van": {
        "nativeW": 0.86,
        "nativeH": 0.74,
        "nativeL": 2.36,
        "forwardAxis": "+Y",
        "maxTris": 900,
    },
    "bus": {
        "nativeW": 0.92,
        "nativeH": 0.82,
        "nativeL": 2.82,
        "forwardAxis": "+Y",
        "maxTris": 900,
    },
    "coach": {
        "nativeW": 0.90,
        "nativeH": 1.05,
        "nativeL": 3.76,
        "forwardAxis": "+Y",
        "maxTris": 900,
    },
    "ambulance": {
        "nativeW": 0.88,
        "nativeH": 0.82,
        "nativeL": 1.88,
        "forwardAxis": "+Y",
        "maxTris": 900,
    },
}

# Canonical obstacle and scenery prop specs matching existing `garage.glb`, `boulder.glb`,
# and compact Option-C budgets for regional scenery props.
OBSTACLE_SPECS = {
    "garage": {
        "nativeW": 1.02,
        "nativeH": 0.85,
        "nativeL": 1.14,
        "forwardAxis": "+Y",
        "maxTris": 600,
    },
    "boulder": {
        "nativeW": 0.82,
        "nativeH": 0.63,
        "nativeL": 0.95,
        "forwardAxis": "+Y",
        "maxTris": 600,
    },
    "prop_tree": {
        "nativeW": 0.90,
        "nativeH": 1.35,
        "nativeL": 0.90,
        "forwardAxis": "+Y",
        "maxTris": 600,
    },
    "prop_accent": {
        "nativeW": 0.70,
        "nativeH": 0.95,
        "nativeL": 0.70,
        "forwardAxis": "+Y",
        "maxTris": 600,
    },
}

REQUIRED_VEHICLES = ("car", "van", "bus", "coach", "ambulance")
REQUIRED_OBSTACLES_BASE = ("garage", "boulder")
REQUIRED_OBSTACLES_REGION = ("garage", "boulder", "prop_tree", "prop_accent")

# Default canonical material presets (sRGB base_color, roughness, metallic, coat, emission)
CANONICAL_MATERIAL_PRESETS = {
    "BodyPaint": ((0.94, 0.18, 0.18), 0.34, 0.0, 0.14, None, 0.0),
    "Glass": ((0.48, 0.70, 0.89), 0.16, 0.08, 0.35, None, 0.0),
    "DarkTrim": ((0.14, 0.18, 0.25), 0.55, 0.05, 0.0, None, 0.0),
    "Rubber": ((0.11, 0.13, 0.17), 0.78, 0.0, 0.0, None, 0.0),
    "Headlight": ((1.0, 0.98, 0.86), 0.20, 0.0, 0.10, (1.0, 0.98, 0.86), 0.40),
    "Taillight": ((1.0, 0.22, 0.22), 0.25, 0.0, 0.10, (1.0, 0.22, 0.22), 0.35),
    "Chrome": ((0.88, 0.91, 0.95), 0.22, 0.85, 0.10, None, 0.0),
    "MedicalWhite": ((0.96, 0.97, 0.99), 0.38, 0.0, 0.10, None, 0.0),
    "MedicalRed": ((0.96, 0.16, 0.18), 0.36, 0.0, 0.10, None, 0.0),
    "Wood": ((0.48, 0.30, 0.16), 0.68, 0.0, 0.0, None, 0.0),
    "Stone": ((0.62, 0.66, 0.72), 0.78, 0.0, 0.0, None, 0.0),
    "Foliage": ((0.24, 0.62, 0.28), 0.62, 0.0, 0.0, None, 0.0),
    "AccentGold": ((0.96, 0.76, 0.22), 0.30, 0.65, 0.15, None, 0.0),
    "LanternGlow": ((1.0, 0.78, 0.32), 0.25, 0.0, 0.0, (1.0, 0.78, 0.32), 0.80),
}


def srgb_to_linear(c):
    """Convert an sRGB 3-tuple (0..1) to linear RGB."""
    return tuple((x / 12.92) if x <= 0.04045 else (((x + 0.055) / 1.055) ** 2.4) for x in c)


def reset_scene():
    """Reset Blender to a clean empty scene."""
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_material(
    name,
    base_color=None,
    roughness=0.55,
    metallic=0.0,
    coat=0.0,
    emission_color=None,
    emission_strength=0.0,
):
    """Create or fetch a Principled BSDF material with canonical sRGB color & PBR settings."""
    preset = CANONICAL_MATERIAL_PRESETS.get(name)
    if base_color is None:
        if preset is not None:
            base_color, roughness, metallic, coat, emission_color, emission_strength = preset
        else:
            base_color = (0.8, 0.8, 0.8)

    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf is None:
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")

    lin = srgb_to_linear(base_color)
    bsdf.inputs["Base Color"].default_value = (*lin, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic

    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.22

    if emission_color is not None and emission_strength > 0.0:
        elin = srgb_to_linear(emission_color)
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*elin, 1.0)
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = emission_strength

    return mat


def make_canonical_materials():
    """Return a dict of all canonical kit materials pre-instantiated."""
    return {name: make_material(name) for name in CANONICAL_MATERIAL_PRESETS}


def _link_mesh_object(name, bm, mat=None, loc_xyz=(0.0, 0.0, 0.0), rot_euler=(0.0, 0.0, 0.0), smooth=False):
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


def add_box(name, size_xyz, loc_xyz=(0.0, 0.0, 0.0), mat=None, rot_euler=(0.0, 0.0, 0.0), smooth=False):
    """Add a 12-triangle box with X/Y centered and bottom face at Z=0 (in local space)."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    sx, sy, sz = size_xyz
    for v in bm.verts:
        v.co.x *= sx
        v.co.y *= sy
        v.co.z = (v.co.z + 0.5) * sz
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _link_mesh_object(name, bm, mat=mat, loc_xyz=loc_xyz, rot_euler=rot_euler, smooth=smooth)


def add_beveled_box(
    name,
    size_xyz,
    loc_xyz=(0.0, 0.0, 0.0),
    mat=None,
    bevel_width=0.025,
    segments=1,
    top_taper=(1.0, 1.0),
    rot_euler=(0.0, 0.0, 0.0),
):
    """Add a low-poly beveled/tapered box with X/Y centered and bottom at Z=0."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    sx, sy, sz = size_xyz
    tx, ty = top_taper
    for v in bm.verts:
        v.co.x *= sx * (tx if v.co.z > 0 else 1.0)
        v.co.y *= sy * (ty if v.co.z > 0 else 1.0)
        v.co.z = (v.co.z + 0.5) * sz
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    obj = _link_mesh_object(name, bm, mat=mat, loc_xyz=loc_xyz, rot_euler=rot_euler, smooth=(bevel_width > 0))
    if bevel_width > 0:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel_width
        mod.segments = segments
        mod.limit_method = "NONE"
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier="Bevel")
        for poly in obj.data.polygons:
            poly.use_smooth = True
    return obj


def add_cylinder(
    name,
    radius,
    depth,
    loc_xyz=(0.0, 0.0, 0.0),
    mat=None,
    vertices=10,
    rot_euler=(0.0, 0.0, 0.0),
    smooth=True,
    bottom_aligned=True,
):
    """Add a low-segment cylinder. When `bottom_aligned=True` and unrotated, base sits at Z=0."""
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=vertices,
        radius1=radius,
        radius2=radius,
        depth=depth,
    )
    if bottom_aligned:
        for v in bm.verts:
            v.co.z += depth * 0.5
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _link_mesh_object(name, bm, mat=mat, loc_xyz=loc_xyz, rot_euler=rot_euler, smooth=smooth)


def add_wheel_pair(
    y_pos,
    half_track,
    radius,
    width,
    tire_mat,
    rim_mat=None,
    name_prefix="Wheel",
    segs=10,
):
    """Create a left/right wheel pair centered at `y_pos` with bottom touching Z=0."""
    objs = []
    for side_idx, side in enumerate((-1.0, 1.0)):
        wx = side * half_track
        tire = add_cylinder(
            f"{name_prefix}_Tire_{side_idx}",
            radius=radius,
            depth=width,
            loc_xyz=(wx, y_pos, radius),
            mat=tire_mat,
            vertices=segs,
            rot_euler=(0.0, math.pi / 2.0, 0.0),
            smooth=True,
            bottom_aligned=False,
        )
        objs.append(tire)

        if rim_mat is not None:
            rim = add_cylinder(
                f"{name_prefix}_Rim_{side_idx}",
                radius=radius * 0.55,
                depth=width * 1.06,
                loc_xyz=(wx, y_pos, radius),
                mat=rim_mat,
                vertices=max(6, segs - 2),
                rot_euler=(0.0, math.pi / 2.0, 0.0),
                smooth=True,
                bottom_aligned=False,
            )
            objs.append(rim)
    return objs


def add_roof_rack(name, size_xyz, loc_xyz, mat, bar_count=3):
    """Create a low-poly roof rack with 2 side rails and `bar_count` crossbars."""
    sx, sy, sz = size_xyz
    lx, ly, lz = loc_xyz
    objs = []
    rail_w = max(0.025, sx * 0.08)
    bar_l = max(0.025, sy * 0.06)

    for side_idx, side in enumerate((-1.0, 1.0)):
        rx = lx + side * (sx * 0.5 - rail_w * 0.5)
        objs.append(add_box(f"{name}_Rail_{side_idx}", (rail_w, sy, sz), (rx, ly, lz), mat=mat))

    if bar_count > 0:
        inner_w = max(0.02, sx - 2.0 * rail_w)
        for i in range(bar_count):
            t = 0.5 if bar_count == 1 else i / (bar_count - 1)
            by = ly - sy * 0.42 + t * (sy * 0.84)
            objs.append(add_box(f"{name}_Bar_{i}", (inner_w, bar_l, sz * 0.75), (lx, by, lz), mat=mat))
    return objs


def add_sphere_canopy(
    name,
    radius,
    loc_xyz=(0.0, 0.0, 0.0),
    mat=None,
    subdivisions=1,
    scale_xyz=(1.0, 1.0, 0.85),
    flat_shade=True,
):
    """Create a low-poly icosphere canopy for trees/foliage props."""
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdivisions, radius=radius)
    sx, sy, sz = scale_xyz
    for v in bm.verts:
        v.co.x *= sx
        v.co.y *= sy
        v.co.z *= sz
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _link_mesh_object(name, bm, mat=mat, loc_xyz=loc_xyz, smooth=(not flat_shade))


def _compute_world_bounds(objects):
    mins = [float("inf"), float("inf"), float("inf")]
    maxs = [float("-inf"), float("-inf"), float("-inf")]
    for obj in objects:
        if obj.type != "MESH":
            continue
        mw = obj.matrix_world
        for v in obj.data.vertices:
            wc = mw @ v.co
            for i in range(3):
                if wc[i] < mins[i]:
                    mins[i] = wc[i]
                if wc[i] > maxs[i]:
                    maxs[i] = wc[i]
    return mins, maxs


def normalize_and_export_glb(
    objects,
    target_w,
    target_h,
    target_l,
    out_path,
    preserve_aspect_fit=False,
    asset_name="Asset",
):
    """Join objects, normalize footprint (centered X/Y, grounded min_z=0), and export GLB."""
    meshes = [o for o in objects if o is not None and o.type == "MESH"]
    if not meshes:
        raise ValueError("normalize_and_export_glb received no mesh objects")

    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()

    merged = bpy.context.active_object
    merged.name = asset_name
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    mins, maxs = _compute_world_bounds([merged])
    cur_w = max(1e-5, maxs[0] - mins[0])
    cur_l = max(1e-5, maxs[1] - mins[1])
    cur_h = max(1e-5, maxs[2] - mins[2])

    cx = 0.5 * (mins[0] + maxs[0])
    cy = 0.5 * (mins[1] + maxs[1])
    z_min = mins[2]

    # Center X/Y and ground Z at 0 in vertex coordinates directly
    for v in merged.data.vertices:
        v.co.x -= cx
        v.co.y -= cy
        v.co.z -= z_min

    if preserve_aspect_fit:
        sx = target_w / cur_w
        sy = target_l / cur_l
        sz = target_h / cur_h
        s = min(sx, sy, sz)
        scale_xyz = (s, s, s)
    else:
        scale_xyz = (target_w / cur_w, target_l / cur_l, target_h / cur_h)

    for v in merged.data.vertices:
        v.co.x *= scale_xyz[0]
        v.co.y *= scale_xyz[1]
        v.co.z *= scale_xyz[2]

    merged.data.update()

    out_abs = os.path.abspath(out_path)
    os.makedirs(os.path.dirname(out_abs), exist_ok=True)

    bpy.ops.object.select_all(action="DESELECT")
    merged.select_set(True)
    bpy.context.view_layer.objects.active = merged

    bpy.ops.export_scene.gltf(
        filepath=out_abs,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_materials="EXPORT",
    )

    tri_count = sum(max(1, len(p.vertices) - 2) for p in merged.data.polygons)
    mins_f, maxs_f = _compute_world_bounds([merged])
    return {
        "path": out_abs,
        "tris": tri_count,
        "dims": (
            round(maxs_f[0] - mins_f[0], 4),
            round(maxs_f[1] - mins_f[1], 4),
            round(maxs_f[2] - mins_f[2], 4),
        ),
        "z_min": round(mins_f[2], 4),
    }


def render_contact_sheet(region_dir, out_png, resolution=(960, 720)):
    """Render a fast Blender Workbench contact sheet of all `.glb` files in `region_dir`."""
    reset_scene()
    glb_files = sorted(f for f in os.listdir(region_dir) if f.lower().endswith(".glb"))
    if not glb_files:
        raise ValueError(f"No .glb files found in {region_dir}")

    cols = 3
    spacing_x = 2.6
    spacing_y = 4.4

    for idx, fname in enumerate(glb_files):
        before = set(bpy.context.scene.objects)
        bpy.ops.import_scene.gltf(filepath=os.path.join(region_dir, fname))
        imported = [o for o in bpy.context.scene.objects if o not in before]
        col = idx % cols
        row = idx // cols
        offset = Vector(((col - 1) * spacing_x, -row * spacing_y, 0.0))
        for obj in imported:
            if obj.parent is None:
                obj.location += offset

    # Add camera & sun light
    cam_data = bpy.data.cameras.new("ContactCam")
    cam_obj = bpy.data.objects.new("ContactCam", cam_data)
    bpy.context.scene.collection.objects.link(cam_obj)
    cam_obj.location = Vector((0.0, -10.5, 8.5))
    direction = Vector((0.0, -3.5, 0.2)) - cam_obj.location
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    bpy.context.scene.camera = cam_obj

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "MATERIAL"
    scene.render.resolution_x = resolution[0]
    scene.render.resolution_y = resolution[1]
    scene.render.resolution_percentage = 100
    scene.render.filepath = os.path.abspath(out_png)
    os.makedirs(os.path.dirname(scene.render.filepath), exist_ok=True)
    bpy.ops.render.render(write_still=True)
    return scene.render.filepath
