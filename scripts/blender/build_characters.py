"""
Builds `characters.glb` in Blender 4.4:
  - 4 realistic articulated human archetypes (target ~7,500–10,000 tris each, hard cap <= 11,500):
      1. `Barista` (standing, silver-charcoal apron, rolled sleeves, low chignon)
      2. `Patron` (lounge seated, open knit overshirt over tee, tousled short hair)
      3. `Commuter` (standing/walking, tailored open-collar coat & trousers, side-part hair)
      4. `ElevatorRider` (standing, ivory-silver jacket & flowing pleated midi skirt, layered bob)
  - Clean named pivot hierarchy (`_Hips`, `_Spine`, `_Head`, `_LeftArm`, `_LeftForearm`,
    `_LeftHand`, `_RightArm`, `_RightForearm`, `_RightHand`, `_LeftLeg`, `_LeftShin`,
    `_RightLeg`, `_RightShin`) with static sub-meshes merged per pivot using multi-material
    slots (`_Top`, `_Bottom`, `_Apron`, `_Hair`).
"""

import bpy
from scene_common import ensure_collection
from human_builder import build_articulated_human


def _count_subtree_stats(root_obj):
    tris = 0
    meshes = 0
    primitives = 0
    stack = [root_obj]
    while stack:
        o = stack.pop()
        if o.type == "MESH":
            meshes += 1
            tris += sum(max(1, len(p.vertices) - 2) for p in o.data.polygons)
            used_mats = set(p.material_index for p in o.data.polygons)
            primitives += max(1, len(used_mats))
        stack.extend(o.children)
    return tris, meshes, primitives


def build_characters(mats):
    root_col = ensure_collection("Characters")

    archetypes = [
        {
            "name": "Barista",
            "pos": (0, 0, 0),
            "gender": "female",
            "pose": "standing",
            "top": (0.95, 0.96, 0.98),
            "bot": (0.18, 0.20, 0.24),
            "apron": (0.29, 0.32, 0.37),
            "hair": (0.12, 0.09, 0.08),
            "skirt": False,
            "hair_style": "low_bun",
            "rolled_sleeves": True,
            "open_front": True,
        },
        {
            "name": "Patron",
            "pos": (2.0, 0, 0),
            "gender": "male",
            "pose": "lounge",
            "top": (0.86, 0.88, 0.91),
            "bot": (0.23, 0.25, 0.29),
            "apron": None,
            "hair": (0.14, 0.11, 0.10),
            "skirt": False,
            "hair_style": "textured_crop",
            "rolled_sleeves": True,
            "open_front": True,
        },
        {
            "name": "Commuter",
            "pos": (4.0, 0, 0),
            "gender": "male",
            "pose": "standing",
            "top": (0.26, 0.29, 0.34),
            "bot": (0.16, 0.18, 0.21),
            "apron": None,
            "hair": (0.12, 0.10, 0.09),
            "skirt": False,
            "hair_style": "side_part",
            "rolled_sleeves": False,
            "open_front": False,
        },
        {
            "name": "ElevatorRider",
            "pos": (6.0, 0, 0),
            "gender": "female",
            "pose": "standing",
            "top": (0.88, 0.86, 0.82),
            "bot": (0.24, 0.26, 0.31),
            "apron": None,
            "hair": (0.15, 0.11, 0.09),
            "skirt": True,
            "hair_style": "bob",
            "rolled_sleeves": False,
            "open_front": True,
        },
    ]

    dyn_nodes = []
    for spec in archetypes:
        char = build_articulated_human(
            spec["name"],
            col=root_col,
            pos_three=spec["pos"],
            yaw=0.0,
            gender=spec["gender"],
            pose=spec["pose"],
            top_color=spec["top"],
            bottom_color=spec["bot"],
            hair_color=spec["hair"],
            apron_color=spec["apron"],
            skirt=spec["skirt"],
            detail="standard",
            hair_style=spec["hair_style"],
            rolled_sleeves=spec["rolled_sleeves"],
            open_front=spec["open_front"],
        )
        tris, mesh_cnt, prim_cnt = _count_subtree_stats(char["root"])
        print(
            f"[characters] Archetype '{spec['name']}' tris={tris} (target 7500-10000, cap<=11500) "
            f"| meshes={mesh_cnt} | primitives={prim_cnt}"
        )
        if tris > 11500:
            raise RuntimeError(f"Archetype {spec['name']} exceeded 11500 tris: {tris}")
        dyn_nodes.append(spec["name"])

    return {
        "collection": root_col,
        "bake_groups": {},
        "unbaked_static_uv1": [],
        "dynamic_nodes": dyn_nodes,
    }
