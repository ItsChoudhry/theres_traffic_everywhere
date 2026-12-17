"""Automated Blender 5.3.0 region asset kit validator for There's Traffic Everywhere.

Usage:
  PATH="/usr/bin:/bin" blender --background --python assets/blender/validate_region_kit.py -- --base
  PATH="/usr/bin:/bin" blender --background --python assets/blender/validate_region_kit.py -- <region>
"""

import json
import os
import sys
import bpy
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from kit_common import (  # noqa: E402
    OBSTACLE_SPECS,
    REQUIRED_OBSTACLES_BASE,
    REQUIRED_OBSTACLES_REGION,
    REQUIRED_VEHICLES,
    VEHICLE_SPECS,
    reset_scene,
)

REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
BASE_MODELS_DIR = os.path.join(REPO_ROOT, "web", "public", "models")
REGIONS_MODELS_DIR = os.path.join(BASE_MODELS_DIR, "regions")


def _parse_cli_args():
    if "--" not in sys.argv:
        return []
    idx = sys.argv.index("--")
    return sys.argv[idx + 1 :]


def _inspect_glb(filepath):
    reset_scene()
    bpy.ops.import_scene.gltf(filepath=filepath)

    tris = 0
    materials = set()
    mins = [float("inf"), float("inf"), float("inf")]
    maxs = [float("-inf"), float("-inf"), float("-inf")]
    mesh_count = 0

    for obj in bpy.context.scene.objects:
        if obj.type != "MESH" or obj.data is None:
            continue
        mesh_count += 1
        for poly in obj.data.polygons:
            tris += max(1, len(poly.vertices) - 2)
        for mat in obj.data.materials:
            if mat is not None:
                materials.add(mat.name)
        for corner in obj.bound_box:
            wc = obj.matrix_world @ Vector(corner)
            for i in range(3):
                if wc[i] < mins[i]:
                    mins[i] = wc[i]
                if wc[i] > maxs[i]:
                    maxs[i] = wc[i]

    if mesh_count == 0:
        return {
            "meshCount": 0,
            "tris": 0,
            "dims": [0.0, 0.0, 0.0],
            "zMin": 0.0,
            "materials": [],
        }

    return {
        "meshCount": mesh_count,
        "tris": tris,
        "dims": [round(maxs[i] - mins[i], 4) for i in range(3)],
        "zMin": round(mins[2], 4),
        "materials": sorted(materials),
    }


def validate_kit(target):
    is_base = target == "--base"
    if is_base:
        models_dir = BASE_MODELS_DIR
        required_assets = list(REQUIRED_VEHICLES) + list(REQUIRED_OBSTACLES_BASE)
    else:
        models_dir = os.path.join(REGIONS_MODELS_DIR, target)
        required_assets = list(REQUIRED_VEHICLES) + list(REQUIRED_OBSTACLES_REGION)

    report = {
        "target": "base" if is_base else target,
        "modelsDir": models_dir,
        "passed": True,
        "assets": {},
        "failures": [],
    }

    if not os.path.isdir(models_dir):
        report["passed"] = False
        report["failures"].append(f"Directory does not exist: {models_dir}")
        return report

    for name in required_assets:
        glb_path = os.path.join(models_dir, f"{name}.glb")
        if not os.path.isfile(glb_path):
            report["passed"] = False
            msg = f"{name}.glb: missing file at {glb_path}"
            report["failures"].append(msg)
            report["assets"][name] = {"passed": False, "errors": [msg]}
            continue

        info = _inspect_glb(glb_path)
        errors = []
        is_vehicle = name in VEHICLE_SPECS
        spec = VEHICLE_SPECS[name] if is_vehicle else OBSTACLE_SPECS[name]

        if info["meshCount"] == 0:
            errors.append("no mesh objects found in GLB")

        max_tris = spec["maxTris"]
        if info["tris"] > max_tris:
            errors.append(f"tris {info['tris']} exceeds max {max_tris}")

        # Grounding check: glTF Y-min == Blender Z-min.
        # Base garage.glb has rim_top cylinder extending to -0.0500; regional kits enforce [-0.04, 0.04].
        ground_min = -0.055 if (is_base and name == "garage") else -0.04
        ground_max = 0.04
        if not (ground_min <= info["zMin"] <= ground_max):
            errors.append(f"zMin {info['zMin']} outside [{ground_min}, {ground_max}]")

        if is_vehicle:
            w, l, h = info["dims"]
            nw, nl, nh = spec["nativeW"], spec["nativeL"], spec["nativeH"]
            if not (nw * 0.88 <= w <= nw * 1.12):
                errors.append(f"width {w} outside ±12% of nativeW {nw} ([{nw*0.88:.3f}, {nw*1.12:.3f}])")
            if not (nl * 0.88 <= l <= nl * 1.12):
                errors.append(f"length {l} outside ±12% of nativeL {nl} ([{nl*0.88:.3f}, {nl*1.12:.3f}])")
            if not (nh * 0.80 <= h <= nh * 1.20):
                errors.append(f"height {h} outside ±20% of nativeH {nh} ([{nh*0.80:.3f}, {nh*1.20:.3f}])")

            has_body = any(m.startswith("BodyPaint") for m in info["materials"])
            has_glass = any(m.startswith("Glass") for m in info["materials"])
            if not has_body:
                errors.append("missing required material starting with 'BodyPaint'")
            if not has_glass:
                errors.append("missing required material starting with 'Glass'")

        asset_ok = len(errors) == 0
        if not asset_ok:
            report["passed"] = False
            for err in errors:
                report["failures"].append(f"{name}.glb: {err}")

        report["assets"][name] = {
            "passed": asset_ok,
            "tris": info["tris"],
            "dims": info["dims"],
            "zMin": info["zMin"],
            "materials": info["materials"],
            "errors": errors,
        }

    return report


def main():
    args = _parse_cli_args()
    if len(args) != 1 or not args[0].strip():
        err = {
            "passed": False,
            "error": "Usage: validate_region_kit.py -- --base | <region>",
        }
        print(json.dumps(err, indent=2))
        sys.exit(1)

    report = validate_kit(args[0].strip())
    print("=== VALIDATION REPORT ===")
    print(json.dumps(report, indent=2))
    sys.exit(0 if report["passed"] else 1)


if __name__ == "__main__":
    main()
