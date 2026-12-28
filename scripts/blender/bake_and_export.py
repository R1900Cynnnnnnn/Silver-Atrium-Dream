#!/usr/bin/env python3
"""
Master Blender 4.4 Scene Builder, Cycles OptiX Lightmapper & Raw GLB Exporter.

Run via:
  node scripts/blender/run-blender.mjs -- --python scripts/blender/bake_and_export.py
"""

import json
import os
import sys
import time
import bpy

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from scene_common import (
    MaterialLibrary,
    setup_cycles_optix,
    setup_atrium_lighting,
    bake_atlas_group,
    prepare_bake_uvs,
    export_collection_glb,
)
from build_atrium_shell import build_atrium_shell
from build_central_garden import build_central_garden
from build_vintage_train import build_vintage_train
from build_folded_cafe import build_folded_cafe
from build_hero_couple_drinks import build_hero_couple_drinks
from build_characters import build_characters

RAW_EXPORT_DIR = r"D:\AssetsCache\silver-atrium\raw_export"
RAW_LM_DIR = os.path.join(RAW_EXPORT_DIR, "lightmaps")


def gather_collection_meshes(col):
    objs = []
    for o in col.objects:
        if o.type == "MESH":
            objs.append(o)
    for c in col.children:
        objs.extend(gather_collection_meshes(c))
    return objs


def main():
    t0 = time.time()
    os.makedirs(RAW_EXPORT_DIR, exist_ok=True)
    os.makedirs(RAW_LM_DIR, exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    setup_cycles_optix(samples=64)
    setup_atrium_lighting()

    mats = MaterialLibrary()

    print("[pipeline] Building all 6 scene modules in unified world coordinates...")
    modules = {
        "atrium-shell": build_atrium_shell(mats),
        "central-garden": build_central_garden(mats),
        "vintage-train": build_vintage_train(mats),
        "folded-cafe": build_folded_cafe(mats),
        "hero-couple-drinks": build_hero_couple_drinks(mats),
        "characters": build_characters(mats),
    }

    # Hide dynamic nodes, characters, AND glass meshes during static lightmap baking so
    # moving objects don't bake frozen silhouettes and clerestory/skylight glass doesn't attenuate sun/sky!
    hidden_during_bake = []
    for mod_key in ("hero-couple-drinks", "characters"):
        for o in gather_collection_meshes(modules[mod_key]["collection"]):
            o.hide_render = True
            hidden_during_bake.append(o)

    for mod_key, mod_info in modules.items():
        dyn_set = set(mod_info.get("dynamic_nodes", []))
        glass_set = set(o.name for o in mod_info.get("unbaked_static_uv1", []) if o is not None)
        for o in gather_collection_meshes(mod_info["collection"]):
            cur = o
            is_dyn = o.name in glass_set
            while cur and not is_dyn:
                if cur.name in dyn_set or any(cur.name.startswith(p) for p in ("Foliage_Sway_", "ElevatorCab", "ElevatorCounterweight", "EscalatorStep")):
                    is_dyn = True
                    break
                cur = cur.parent
            if is_dyn:
                o.hide_render = True
                hidden_during_bake.append(o)

    # Also ensure unbaked static glass meshes receive TEXCOORD_1 (uv1)
    for mod_key, mod_info in modules.items():
        unbaked_glass = [o for o in mod_info.get("unbaked_static_uv1", []) if o is not None]
        if unbaked_glass:
            prepare_bake_uvs(unbaked_glass, uv_name="UVMap_Light", island_margin=0.02)

    # Bake static lightmap atlases with Cycles OptiX on RTX 5060
    bake_resolutions = {
        "atrium_floor": 2048,
        "atrium_mezz": 2048,
        "atrium_structure": 2048,
        "atrium_escalators": 2048,
        "central_garden": 1024,
        "vintage_train": 2048,
        "folded_cafe": 2048,
    }

    baked_atlases = {}
    lightmap_bindings = {}
    for mod_key, mod_info in modules.items():
        for atlas_name, objs in mod_info.get("bake_groups", {}).items():
            valid_objs = [o for o in objs if o is not None]
            if not valid_objs:
                continue
            res = bake_resolutions.get(atlas_name, 1024)
            info = bake_atlas_group(atlas_name, valid_objs, RAW_LM_DIR, resolution=res)
            if info:
                baked_atlases[atlas_name] = info
                for obj_name in info["objects"]:
                    lightmap_bindings[obj_name] = {
                        "atlas": atlas_name,
                        "intensity": info["intensity"],
                    }

    # Unhide all objects before GLB export
    for o in hidden_during_bake:
        o.hide_render = False

    # Export each module collection as a separate raw GLB
    exported_models = {}
    all_dynamic_nodes = []
    for mod_key, mod_info in modules.items():
        out_glb = os.path.join(RAW_EXPORT_DIR, f"{mod_key}.raw.glb")
        export_collection_glb(mod_info["collection"].name, out_glb)
        exported_models[mod_key] = {
            "rawGlb": out_glb,
            "dynamicNodes": mod_info.get("dynamic_nodes", []),
        }
        all_dynamic_nodes.extend(mod_info.get("dynamic_nodes", []))

    raw_meta = {
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "elapsedSec": round(time.time() - t0, 2),
        "models": exported_models,
        "atlases": baked_atlases,
        "lightmapBindings": lightmap_bindings,
        "dynamicNodes": sorted(set(all_dynamic_nodes)),
    }
    meta_path = os.path.join(RAW_EXPORT_DIR, "raw_manifest.json")
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(raw_meta, f, indent=2)

    print(f"[pipeline] Blender build + Cycles OptiX bake + raw GLB export COMPLETE in {raw_meta['elapsedSec']}s")


if __name__ == "__main__":
    main()
