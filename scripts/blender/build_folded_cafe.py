"""
Builds `folded-cafe.glb` in Blender 4.4:
  - 1F SW folded-corner origami bar (X in [-28.5, -18.5], Z in [19.0, 27.5])
  - Pre-baked PearlStone plinth & countertop, cantilevered origami counter with vertical flutes
  - Sculptural triangulated folded-plate origami star canopy (matching 04-folded-corner-cafe.png!)
  - Back-bar credenza, rich dark WalnutWood back wall, translucent tinted apothecary glass bottles
  - Properly `eyaw`-rotated dual-group chrome espresso machine (+ rotated Anchor_EspressoSteam),
    Kyoto cold-drip towers, fruit/ice prep station
  - Hero Facet 2 barstools calibrated to `hip_y = 0.84` seated hero couple
  - 5 modernist lounge clusters using real CC0 `ArmChair_01_2k.gltf` (re-upholstered in ivory bouclé)
    and real CC0 `CoffeeTable_01_2k.gltf` calibrated to `pose="lounge"` (`hip_y = 0.50`)
  - Dynamic anchors: Anchor_Barista1..3, Anchor_EspressoSteam, Anchor_Patron_0..8
"""

import json
import math
import os
import bpy
import bmesh
from mathutils import Vector, Euler, Matrix
from scene_common import (
    PROCESSED_TEX_DIR,
    w2b,
    rot_three_to_blender,
    ensure_collection,
    create_mesh_object,
    create_box,
    create_cylinder,
    create_uv_sphere,
    create_torus,
    create_tube_along_points,
    create_lathe,
    create_mitered_sweep,
    create_slab_with_holes,
    ensure_uv0_box_project,
)


def _join_objs(objs, name, col):
    objs = [o for o in objs if o is not None and o.type == "MESH" and len(o.data.polygons) > 0]
    if not objs:
        return None
    if len(objs) == 1:
        objs[0].name = name
        for c in list(objs[0].users_collection):
            c.objects.unlink(objs[0])
        col.objects.link(objs[0])
        return objs[0]
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        if len(o.users_collection) == 0:
            bpy.context.scene.collection.objects.link(o)
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    joined = bpy.context.active_object
    joined.name = name
    for c in list(joined.users_collection):
        c.objects.unlink(joined)
    col.objects.link(joined)
    bpy.ops.object.select_all(action="DESELECT")
    return joined


def _build_modernist_boucle_armchair(cx, cz, yaw, mats, col):
    """
    Sleek modernist brushed-chrome tubular-sled lounge armchair with smooth subdivided/bevelled
    IvoryBoucle cushions (seat top Y = 0.495m matching Patron hip_y = 0.50m, clean box-projected UVs,
    ZERO antique baroque decimation tears, matching 04-folded-corner-cafe.png!).
    """
    objs = []
    sy, cy = math.sin(yaw), math.cos(yaw)

    def lp(lx, ly, lz):
        return (cx + lx * cy + lz * sy, ly, cz - lx * sy + lz * cy)

    # Continuous brushed-chrome tubular sled loops on left & right flanks (sx = +-0.35m)
    for sx in (-0.35, 0.35):
        sled_loop = [
            lp(sx, 0.016, -0.32),
            lp(sx, 0.016,  0.32),
            lp(sx, 0.585,  0.30),
            lp(sx, 0.595, -0.28),
            lp(sx, 0.016, -0.32),
        ]
        objs.append(
            create_tube_along_points(
                "ChairChromeSled",
                sled_loop,
                radius=0.014,
                radial_segs=10,
                mat=mats.get("MirrorChrome"),
                col=col,
                cap_ends=False,
                steps_per_seg=3,
            )
        )
        # Padded IvoryBoucle armrest wrap on top rail
        arm_pad = create_box(
            "ChairArmPad",
            (0.085, 0.055, 0.46),
            pos=lp(sx, 0.605, 0.01),
            rot=(0.0, yaw, 0.0),
            mat=mats.get("IvoryBoucle"),
            col=col,
            uv_scale=1.6,
            bevel=0.022,
        )
        ensure_uv0_box_project(arm_pad.data, scale=1.6)
        objs.append(arm_pad)

    # Under-seat brushed chrome cross-stretchers
    for sz_bar in (-0.24, 0.24):
        objs.append(
            create_cylinder(
                "ChairCrossBar",
                0.013,
                0.013,
                0.70,
                10,
                pos=lp(0.0, 0.34, sz_bar),
                rot=(0.0, yaw, math.pi * 0.5),
                mat=mats.get("MirrorChrome"),
                col=col,
            )
        )

    # Plush Subdivided IvoryBoucle Seat Cushion (center Y=0.425, height=0.14 -> top Y=0.495m!)
    seat = create_box(
        "ChairBoucleSeat",
        (0.65, 0.14, 0.62),
        pos=lp(0.0, 0.425, 0.02),
        rot=(0.0, yaw, 0.0),
        mat=mats.get("IvoryBoucle"),
        col=col,
        uv_scale=1.4,
        bevel=0.036,
    )
    ensure_uv0_box_project(seat.data, scale=1.4)
    objs.append(seat)

    # Ergonomic reclined IvoryBoucle Backrest Cushion
    back = create_box(
        "ChairBoucleBack",
        (0.65, 0.44, 0.13),
        pos=lp(0.0, 0.68, -0.25),
        rot=(-0.18, yaw, 0.0),
        mat=mats.get("IvoryBoucle"),
        col=col,
        uv_scale=1.4,
        bevel=0.036,
    )
    ensure_uv0_box_project(back.data, scale=1.4)
    objs.append(back)
    return objs


def _build_modernist_coffee_table(tx, tz, rad, mats, col_static, col_glass):
    """Low circular glass-and-chrome modernist coffee table (top Y=0.430m) matching 04-folded-corner-cafe.png."""
    s_objs = []
    g_objs = []
    s_objs.append(create_torus("LoungeTableTopRing", rad, 0.014, 36, 10, pos=(tx, 0.422, tz), rot=(0, 0, 0), mat=mats.get("MirrorChrome"), col=col_static))
    s_objs.append(create_torus("LoungeTableBotRing", rad * 0.76, 0.012, 32, 8, pos=(tx, 0.024, tz), rot=(0, 0, 0), mat=mats.get("SatinSteel"), col=col_static))
    for k in range(3):
        a = k * (math.pi * 2.0 / 3.0) + 0.35
        leg_pts = [
            (tx + math.cos(a) * rad * 0.76, 0.024, tz + math.sin(a) * rad * 0.76),
            (tx + math.cos(a) * rad * 0.90, 0.220, tz + math.sin(a) * rad * 0.90),
            (tx + math.cos(a) * (rad - 0.01), 0.420, tz + math.sin(a) * (rad - 0.01)),
        ]
        s_objs.append(create_tube_along_points("LoungeTableLeg", leg_pts, radius=0.013, radial_segs=10, mat=mats.get("MirrorChrome"), col=col_static, steps_per_seg=3))
    g_objs.append(create_cylinder("LoungeTableGlassTop", rad - 0.008, rad - 0.008, 0.014, 36, pos=(tx, 0.426, tz), mat=mats.get("TableGlass"), col=col_glass))
    return s_objs, g_objs


def _build_barstool(cx, cz, yaw, mats, col):
    """Modernist chrome & ivory-bouclé barstool calibrated to hero couple hip_y = 0.84m (seat top Y = 0.79m)."""
    objs = []
    objs.append(create_cylinder("StoolBase", 0.22, 0.24, 0.024, 24, pos=(cx, 0.012, cz), mat=mats.get("SatinSteel"), col=col))
    objs.append(create_cylinder("StoolStem", 0.026, 0.032, 0.74, 16, pos=(cx, 0.38, cz), mat=mats.get("MirrorChrome"), col=col))
    objs.append(create_cylinder("StoolFootrest", 0.175, 0.175, 0.018, 22, pos=(cx, 0.30, cz), mat=mats.get("MirrorChrome"), col=col))
    objs.append(create_cylinder("StoolSeat", 0.205, 0.185, 0.075, 24, pos=(cx, 0.755, cz), mat=mats.get("IvoryBoucle"), col=col))
    bx = cx - math.sin(yaw) * 0.175
    bz = cz - math.cos(yaw) * 0.175
    objs.append(create_box("StoolBack", (0.31, 0.14, 0.055), pos=(bx, 0.88, bz), rot=(0, yaw, 0), mat=mats.get("IvoryBoucle"), col=col, bevel=0.014))
    return objs


def _build_exact_flutes(bar_pts, mats, col):
    """
    Builds wider, chamfered, low-relief architectural flutes directly from segment endpoints
    (~0.22m pitch, 4.4–7.2cm chamfered profile, 1.1cm depth) to eliminate Moiré zebra striping.
    """
    bm_up = bmesh.new()
    bm_low = bmesh.new()

    def add_prism(bm, x0, z0, n0, y0, x1, z1, n1, y1, tx, tz, nx, nz, base_hw, tip_hw, depth):
        pts_bot = [
            (x0 + nx * n0 - tx * base_hw, y0, z0 + nz * n0 - tz * base_hw),
            (x0 + nx * n0 + tx * base_hw, y0, z0 + nz * n0 + tz * base_hw),
            (x0 + nx * (n0 + depth) + tx * tip_hw, y0, z0 + nz * (n0 + depth) + tz * tip_hw),
            (x0 + nx * (n0 + depth) - tx * tip_hw, y0, z0 + nz * (n0 + depth) - tz * tip_hw),
        ]
        pts_top = [
            (x1 + nx * n1 - tx * base_hw, y1, z1 + nz * n1 - tz * base_hw),
            (x1 + nx * n1 + tx * base_hw, y1, z1 + nz * n1 + tz * base_hw),
            (x1 + nx * (n1 + depth) + tx * tip_hw, y1, z1 + nz * (n1 + depth) + tz * tip_hw),
            (x1 + nx * (n1 + depth) - tx * tip_hw, y1, z1 + nz * (n1 + depth) - tz * tip_hw),
        ]
        vb = [bm.verts.new(w2b(*p)) for p in pts_bot]
        vt = [bm.verts.new(w2b(*p)) for p in pts_top]
        for k in range(4):
            k1 = (k + 1) % 4
            bm.faces.new((vb[k], vb[k1], vt[k1], vt[k]))
        bm.faces.new(list(reversed(vb)))
        bm.faces.new(vt)

    for seg in range(len(bar_pts) - 1):
        x0, z0 = bar_pts[seg]
        x1, z1 = bar_pts[seg + 1]
        dx, dz = x1 - x0, z1 - z0
        ln = math.hypot(dx, dz)
        tx, tz = dx / ln, dz / ln
        nx, nz = tz, -tx
        steps = max(3, int((ln - 0.36) / 0.22))
        for s in range(steps + 1):
            dist = 0.18 + (s / max(1, steps)) * (ln - 0.36)
            bx, bz = x0 + tx * dist, z0 + tz * dist
            add_prism(bm_up, bx, bz, 0.148, 0.63, bx, bz, 0.03, 1.028, tx, tz, nx, nz, 0.034, 0.020, 0.010)
            add_prism(bm_low, bx, bz, -0.15, 0.15, bx, bz, 0.148, 0.63, tx, tz, nx, nz, 0.036, 0.022, 0.011)

    bmesh.ops.recalc_face_normals(bm_up, faces=bm_up.faces)
    bmesh.ops.recalc_face_normals(bm_low, faces=bm_low.faces)
    return [
        create_mesh_object("CafeFlutesUp", bm_up, mat=mats.get("ChampagneTitanium"), col=col),
        create_mesh_object("CafeFlutesLow", bm_low, mat=mats.get("BrushedSilver"), col=col),
    ]


def _build_origami_star_canopy(mats, col):
    """
    Rebuilds `CafeCanopy` as a sculptural triangulated folded-plate origami star ring canopy
    (matching 04-folded-corner-cafe.png!) hovering at Y = 3.16..3.88m over the folded-corner bar.
    """
    objs = []
    # Center over the folded-corner bar & barista island
    cx, cz = -23.15, 22.85
    n_pleats = 16  # 8 star ridge peaks + 8 crisp valley folds = 16 radial stations around 360°!
    thick = 0.065

    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")

    top_outer, top_mid, top_inner = [], [], []
    bot_outer, bot_mid, bot_inner = [], [], []

    for i in range(n_pleats):
        ang = (i / n_pleats) * math.pi * 2.0
        is_peak = (i % 2 == 0)
        # Elongate slightly along the diagonal bar axis (X in [-28.2, -18.1], Z in [18.4, 27.2])
        rx_scale = 4.95
        rz_scale = 4.45

        r_out_f = 1.06 if is_peak else 0.86
        r_mid_f = 0.66 if is_peak else 0.60
        r_in_f = 0.36 if is_peak else 0.31

        y_out = 3.48 if is_peak else 3.16
        y_mid = 3.88 if is_peak else 3.52
        y_in = 3.42 if is_peak else 3.18

        ca, sa = math.cos(ang), math.sin(ang)
        xo, zo = cx + ca * rx_scale * r_out_f, cz + sa * rz_scale * r_out_f
        xm, zm = cx + ca * rx_scale * r_mid_f, cz + sa * rz_scale * r_mid_f
        xi, zi = cx + ca * rx_scale * r_in_f, cz + sa * rz_scale * r_in_f

        top_outer.append(bm.verts.new(w2b(xo, y_out + thick, zo)))
        top_mid.append(bm.verts.new(w2b(xm, y_mid + thick, zm)))
        top_inner.append(bm.verts.new(w2b(xi, y_in + thick, zi)))

        bot_outer.append(bm.verts.new(w2b(xo, y_out, zo)))
        bot_mid.append(bm.verts.new(w2b(xm, y_mid - 0.02, zm)))
        bot_inner.append(bm.verts.new(w2b(xi, y_in, zi)))

    def add_tri(v0, v1, v2, mat_idx=0):
        f = bm.faces.new((v0, v1, v2))
        f.material_index = mat_idx
        for lp in f.loops:
            co = lp.vert.co
            lp[uv].uv = (co.x * 0.25, co.y * 0.25)

    for i in range(n_pleats):
        i1 = (i + 1) % n_pleats
        # Alternating diagonal triangulation creates authentic crisp origami folded-plate facets!
        if i % 2 == 0:
            # Outer slope band (Top = BrushedSilver idx 0, Bottom soffit = ChampagneTitanium idx 1)
            add_tri(top_outer[i], top_outer[i1], top_mid[i], 0)
            add_tri(top_outer[i1], top_mid[i1], top_mid[i], 0)
            add_tri(bot_outer[i1], bot_outer[i], bot_mid[i], 1)
            add_tri(bot_mid[i1], bot_outer[i1], bot_mid[i], 1)
            # Inner oculus slope band
            add_tri(top_mid[i], top_mid[i1], top_inner[i], 0)
            add_tri(top_mid[i1], top_inner[i1], top_inner[i], 0)
            add_tri(bot_mid[i1], bot_mid[i], bot_inner[i], 1)
            add_tri(bot_inner[i1], bot_mid[i1], bot_inner[i], 1)
        else:
            add_tri(top_outer[i], top_outer[i1], top_mid[i1], 0)
            add_tri(top_outer[i], top_mid[i1], top_mid[i], 0)
            add_tri(bot_outer[i1], bot_outer[i], bot_mid[i1], 1)
            add_tri(bot_outer[i], bot_mid[i], bot_mid[i1], 1)

            add_tri(top_mid[i], top_mid[i1], top_inner[i1], 0)
            add_tri(top_mid[i], top_inner[i1], top_inner[i], 0)
            add_tri(bot_mid[i1], bot_mid[i], bot_inner[i1], 1)
            add_tri(bot_mid[i], bot_inner[i], bot_inner[i1], 1)

        # Crisp outer & inner fascia edges
        f_out = bm.faces.new((bot_outer[i], bot_outer[i1], top_outer[i1], top_outer[i]))
        f_out.material_index = 0
        f_in = bm.faces.new((top_inner[i], top_inner[i1], bot_inner[i1], bot_inner[i]))
        f_in.material_index = 0

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    # smooth=False keeps every triangular origami fold razor-crisp!
    # MatteWhiteArch soffit keeps the underside luminous silver-white!
    objs.append(
        create_mesh_object(
            "CafeCanopy",
            bm,
            mat=[mats.get("BrushedSilver"), mats.get("MatteWhiteArch")],
            col=col,
            smooth=False,
        )
    )

    # Warm recessed LED oculus ring tucked along inner origami fold + 8 slender chrome suspension cables
    glow_pts = []
    for i in range(n_pleats):
        ang = (i / n_pleats) * math.pi * 2.0
        is_peak = (i % 2 == 0)
        rf = 0.38 if is_peak else 0.33
        glow_pts.append([cx + math.cos(ang) * 4.95 * rf, cz + math.sin(ang) * 4.45 * rf])
    glow_pts.append(glow_pts[0])
    objs.append(
        create_mitered_sweep(
            "CafeCanopyGlow",
            glow_pts,
            [(-0.04, 3.22), (0.04, 3.22), (0.04, 3.25), (-0.04, 3.25)],
            mat=mats.get("CafeShelfLed"),
            col=col,
        )
    )

    for i in range(0, n_pleats, 2):
        ang = (i / n_pleats) * math.pi * 2.0
        rx = cx + math.cos(ang) * 4.95 * 0.66
        rz = cz + math.sin(ang) * 4.45 * 0.66
        objs.append(
            create_cylinder(
                "CanopyTensionRod",
                0.010,
                0.010,
                3.55,
                10,
                pos=(rx, 5.65, rz),
                mat=mats.get("MirrorChrome"),
                col=col,
            )
        )
    return objs


def build_folded_cafe(mats):
    root_col = ensure_collection("FoldedCafe")
    col_static = ensure_collection("CafeStatic", root_col)
    col_glass = ensure_collection("CafeGlass", root_col)
    col_anchors = ensure_collection("CafeAnchors", root_col)

    static_objs = []
    glass_objs = []

    bar_pts = [
        [-27.8, 19.6],
        [-23.0, 19.1],
        [-19.2, 22.0],
        [-18.5, 26.7],
    ]

    # -----------------------------------------------------------------------
    # 1. Floor Plinth, Folded Origami Bar Counter & Sculptural Origami Star Canopy
    # -----------------------------------------------------------------------
    floor_poly = [(-28.5, 27.3), (-28.5, 18.7), (-22.7, 18.1), (-18.2, 21.5), (-17.5, 27.3)]
    static_objs.append(create_slab_with_holes("CafeFloorPlinth", floor_poly, [], 0.024, 0.024, mat=mats.get("PearlStone"), col=col_static))
    static_objs.append(create_mitered_sweep("CafeKickBase", bar_pts, [(-0.18, 0.02), (-0.18, 0.16), (-0.72, 0.16), (-0.72, 0.02)], mat=mats.get("DarkAnodized"), col=col_static))

    static_objs.append(
        create_mitered_sweep(
            "CafeOrigamiBody",
            bar_pts,
            [(-0.15, 0.15), (0.15, 0.63), (0.03, 1.03), (-0.70, 1.03), (-0.70, 0.88), (-0.96, 0.88), (-0.96, 0.15)],
            mat=mats.get("BrushedSilver"),
            col=col_static,
        )
    )
    static_objs.extend(_build_exact_flutes(bar_pts, mats, col_static))

    static_objs.append(create_mitered_sweep("CafeCounterCove", bar_pts, [(0.04, 1.015), (0.14, 1.015), (0.14, 1.032), (0.04, 1.032)], mat=mats.get("WarmCoveGlow"), col=col_static))
    static_objs.append(create_mitered_sweep("CafeCounterTop", bar_pts, [(0.16, 1.032), (0.19, 1.055), (0.18, 1.090), (-0.64, 1.090), (-0.65, 1.032)], mat=mats.get("PearlStone"), col=col_static))
    static_objs.append(create_mitered_sweep("CafeCounterTrim", bar_pts, [(0.182, 1.046), (0.195, 1.058), (0.182, 1.070), (0.168, 1.058)], mat=mats.get("MirrorChrome"), col=col_static))

    # Sculptural Triangulated Folded-Plate Origami Star Canopy
    static_objs.extend(_build_origami_star_canopy(mats, col_static))

    # -----------------------------------------------------------------------
    # 2. Back-Bar Credenza, Fine Dark Walnut Shelving & Translucent Apothecary Glass Bottles
    # -----------------------------------------------------------------------
    back_pts = [[-27.5, 22.4], [-23.8, 22.4], [-21.8, 24.4], [-21.8, 26.7]]
    static_objs.append(create_mitered_sweep("BackBarCredenza", back_pts, [(0.32, 0.02), (0.34, 0.90), (-0.34, 0.90), (-0.34, 0.02)], mat=mats.get("BrushedSilver"), col=col_static))
    static_objs.append(create_mitered_sweep("BackBarTop", back_pts, [(0.37, 0.90), (0.37, 0.95), (-0.36, 0.95), (-0.36, 0.90)], mat=mats.get("PearlStone"), col=col_static))
    static_objs.append(create_mitered_sweep("BackBarWallFrame", back_pts, [(-0.24, 0.95), (-0.24, 2.85), (-0.34, 2.85), (-0.34, 0.95)], mat=mats.get("BrushedSilver"), col=col_static))
    static_objs.append(create_mitered_sweep("BackBarWalnutPanel", back_pts, [(-0.215, 0.96), (-0.215, 2.76), (-0.238, 2.76), (-0.238, 0.96)], mat=mats.get("WalnutWood"), col=col_static))

    shelf_ys = [1.48, 1.94, 2.40]
    for sy in shelf_ys:
        glass_objs.append(create_mitered_sweep("BackBarShelf", back_pts, [(0.08, sy), (0.08, sy + 0.026), (-0.21, sy + 0.026), (-0.21, sy)], mat=mats.get("TableGlass"), col=col_glass))
        static_objs.append(create_mitered_sweep("BackBarShelfLed", back_pts, [(-0.175, sy - 0.022), (-0.175, sy), (-0.21, sy), (-0.21, sy - 0.022)], mat=mats.get("CafeShelfLed"), col=col_static))

    # Translucent Tinted Apothecary Glass Bottles (Amber, Emerald, Clear, Smoky) + Brass/Dark Stoppers!
    bottle_glass_mats = [
        mats.get("ApothecaryAmberGlass"),
        mats.get("ApothecaryClearGlass"),
        mats.get("ApothecaryEmeraldGlass"),
        mats.get("ApothecarySmokyGlass"),
    ]
    for seg in range(len(back_pts) - 1):
        x0, z0 = back_pts[seg]
        x1, z1 = back_pts[seg + 1]
        dx, dz = x1 - x0, z1 - z0
        ln = math.hypot(dx, dz)
        tx, tz = dx / ln, dz / ln
        nx, nz = tz, -tx
        for si, sy in enumerate(shelf_ys):
            cnt = max(2, int(ln / 0.30))
            for b in range(1, cnt):
                if (b + si + seg) % 4 == 0:
                    continue
                u = (b / cnt) * ln
                bx, bz = x0 + tx * u - nx * 0.055, z0 + tz * u - nz * 0.055
                variant = (b * 3 + si + seg) % 3
                if variant == 0:
                    # Flat-shouldered apothecary reagent bottle
                    bh, brad = 0.175, 0.033
                    prof = [(0.001, 0), (brad, 0.003), (brad, bh * 0.72), (brad * 0.86, bh * 0.80), (0.013, bh * 0.86), (0.013, bh), (0.016, bh + 0.012)]
                elif variant == 1:
                    # Wide low botanical tincture decanter
                    bh, brad = 0.145, 0.040
                    prof = [(0.001, 0), (brad * 0.9, 0.003), (brad, bh * 0.55), (0.014, bh * 0.85), (0.014, bh), (0.017, bh + 0.010)]
                else:
                    # Tall slender artisanal syrup flask
                    bh, brad = 0.215, 0.026
                    prof = [(0.001, 0), (brad, 0.003), (brad, bh * 0.66), (0.011, bh * 0.88), (0.011, bh), (0.013, bh + 0.010)]

                glass_objs.append(
                    create_lathe(
                        "ApothecaryBottleGlass",
                        prof,
                        segs=14,
                        pos=(bx, sy + 0.026, bz),
                        mat=bottle_glass_mats[(b + si + seg) % len(bottle_glass_mats)],
                        col=col_glass,
                    )
                )
                stopper_mat = mats.get("VintageBrass") if (b + si) % 2 == 0 else mats.get("DarkAnodized")
                static_objs.append(
                    create_cylinder(
                        "ApothecaryStopper",
                        0.012,
                        0.010,
                        0.022,
                        10,
                        pos=(bx, sy + 0.026 + bh + 0.018, bz),
                        mat=stopper_mat,
                        col=col_static,
                    )
                )

    # Back-bar credenza, shelves & bottles stand cleanly without floating CafeMenuPanel box!

    # -----------------------------------------------------------------------
    # 3. Properly Oriented Dual-Group Chrome Espresso Machine (`eyaw = 0.0` facing -Z toward Barista 1!)
    # -----------------------------------------------------------------------
    ex, ey, ez = -24.85, 0.95, 22.38
    eyaw = 0.0
    cy_e, sy_e = math.cos(eyaw), math.sin(eyaw)

    def ep(lx, ly, lz):
        return (ex + lx * cy_e + lz * sy_e, ey + ly, ez - lx * sy_e + lz * cy_e)

    # Assemble all espresso parts under a temporary unrotated root at (0,0,0), then rotate by eyaw & translate to (ex,ey,ez)!
    esp_root = bpy.data.objects.new("_TmpEspressoRoot", None)
    bpy.context.scene.collection.objects.link(esp_root)
    esp_parts = [
        create_box("EspressoBody", (0.78, 0.38, 0.50), pos=(0.0, 0.20, 0.0), mat=mats.get("MirrorChrome"), col=col_static, bevel=0.025),
        create_box("EspressoDripTray", (0.74, 0.055, 0.20), pos=(0.0, 0.030, -0.24), mat=mats.get("DarkAnodized"), col=col_static, bevel=0.008),
        create_box("EspressoCupRail", (0.72, 0.03, 0.42), pos=(0.0, 0.405, 0.0), mat=mats.get("MirrorChrome"), col=col_static),
    ]
    for gx_off in (-0.19, 0.19):
        esp_parts.append(create_cylinder("EspressoGroupHead", 0.048, 0.042, 0.08, 16, pos=(gx_off, 0.26, -0.25), mat=mats.get("MirrorChrome"), col=col_static))
        esp_parts.append(create_cylinder("EspressoPortafilterHandle", 0.015, 0.011, 0.17, 10, pos=(gx_off, 0.22, -0.35), rot=(math.pi * 0.46, 0, 0), mat=mats.get("HandrailBlack"), col=col_static))
        esp_parts.append(create_cylinder("EspressoGauge", 0.028, 0.028, 0.018, 16, pos=(gx_off * 0.65, 0.33, -0.255), rot=(math.pi * 0.5, 0, 0), mat=mats.get("PearlStone"), col=col_static))

    esp_parts.append(create_cylinder("EspressoWand", 0.008, 0.005, 0.19, 8, pos=(-0.29, 0.19, -0.27), rot=(0.38, 0, -0.18), mat=mats.get("MirrorChrome"), col=col_static))

    for p in esp_parts:
        p.parent = esp_root
    esp_root.location = w2b(ex, ey, ez)
    esp_root.rotation_mode = "XYZ"
    esp_root.rotation_euler = rot_three_to_blender(0.0, eyaw, 0.0)
    bpy.context.view_layer.update()

    for p in esp_parts:
        mw = p.matrix_world.copy()
        p.parent = None
        p.matrix_world = mw
        static_objs.append(p)
    bpy.data.objects.remove(esp_root, do_unlink=True)

    steam_anchor = bpy.data.objects.new("Anchor_EspressoSteam", None)
    steam_anchor.location = w2b(*ep(-0.30, 0.12, -0.30))
    col_anchors.objects.link(steam_anchor)

    # Kyoto Glass Cold-Drip Towers at (-23.85, 1.09, 19.35)
    cdx, cdy, cdz = -23.85, 1.09, 19.35
    static_objs.append(create_box("ColdDripBase", (0.48, 0.03, 0.22), pos=(cdx, cdy + 0.015, cdz), rot=(0, 0.12, 0), mat=mats.get("WalnutWood"), col=col_static))
    for tx_off in (-0.12, 0.12):
        for px_off in (-0.07, 0.07):
            static_objs.append(create_cylinder("ColdDripRod", 0.006, 0.006, 0.56, 8, pos=(cdx + tx_off + px_off, cdy + 0.30, cdz), mat=mats.get("VintageBrass"), col=col_static))
        glass_objs.append(create_uv_sphere("ColdDripFlaskTop", 0.055, 14, 10, pos=(cdx + tx_off, cdy + 0.46, cdz), mat=mats.get("ApothecaryClearGlass"), col=col_glass))
        glass_objs.append(create_cylinder("ColdDripCarafe", 0.045, 0.06, 0.15, 14, pos=(cdx + tx_off, cdy + 0.10, cdz), mat=mats.get("ApothecaryClearGlass"), col=col_glass))

    # Fruit & Ice Prep Station at (-19.42, 0.88, 24.35)
    static_objs.append(create_box("PrepBoard", (0.56, 0.03, 0.38), pos=(-19.42, 0.895, 24.35), rot=(0, math.pi * 0.45, 0), mat=mats.get("PearlStone"), col=col_static))
    static_objs.append(create_cylinder("PrepBowl", 0.11, 0.08, 0.08, 16, pos=(-19.38, 0.94, 24.22), mat=mats.get("SatinSteel"), col=col_static))
    static_objs.append(create_uv_sphere("PrepMango", 0.038, 12, 8, pos=(-19.44, 0.94, 24.46), scale=(1.3, 0.9, 1.0), mat=mats.get("MangoCube"), col=col_static))

    # -----------------------------------------------------------------------
    # 4. Hero Barstools at Hero Facet 2 & Barista Anchors
    # -----------------------------------------------------------------------
    f_mid_x, f_mid_z = -21.10, 20.55
    f_tx, f_tz = 0.79498, 0.60663
    f_nx, f_nz = 0.60663, -0.79498

    def facet_to_world(t, n, y=0.0):
        return (f_mid_x + f_tx * t + f_nx * n, y, f_mid_z + f_tz * t + f_nz * n)

    d_stool = facet_to_world(-0.46, 0.36, 0.0)
    b_stool = facet_to_world(0.46, 0.36, 0.0)
    d_yaw = math.atan2(f_tx * 0.78 - f_nx * 0.62, f_tz * 0.78 - f_nz * 0.62)
    b_yaw = math.atan2(-f_tx * 0.78 - f_nx * 0.62, -f_tz * 0.78 - f_nz * 0.62)

    static_objs.extend(_build_barstool(d_stool[0], d_stool[2], d_yaw, mats, col_static))
    static_objs.extend(_build_barstool(b_stool[0], b_stool[2], b_yaw, mats, col_static))

    for a_name, pos_t, yaw_val in [
        ("Anchor_Barista1", (-25.25, 0.0, 21.45), -0.15),
        ("Anchor_Barista2", (-22.67, 0.0, 21.05), math.atan2(0.6067, -0.7950)),
        ("Anchor_Barista3", (-20.15, 0.0, 24.45), math.pi * 0.48),
    ]:
        anc = bpy.data.objects.new(a_name, None)
        anc.location = w2b(*pos_t)
        anc.rotation_mode = "XYZ"
        anc.rotation_euler = (0.0, 0.0, yaw_val)
        col_anchors.objects.link(anc)

    # -----------------------------------------------------------------------
    # 5. Five Modernist Lounge Clusters (Sleek Tubular-Sled IvoryBoucle Armchairs + Glass Coffee Tables!)
    # -----------------------------------------------------------------------
    lounge_clusters = [
        {"center": (-25.8, 16.0), "r": 0.48, "angles": [0.35, -1.85]},
        {"center": (-22.2, 16.4), "r": 0.48, "angles": [1.05, 3.35]},
        {"center": (-16.0, 20.6), "r": 0.48, "angles": [0.15, 2.35]},
        {"center": (-16.3, 24.8), "r": 0.48, "angles": [-0.35, 1.95]},
        {"center": (-21.6, 12.6), "r": 0.50, "angles": [0.85]},
    ]

    patron_idx = 0
    for c_idx, cl in enumerate(lounge_clusters):
        tx, tz = cl["center"]
        rad = cl["r"]
        t_static, t_glass = _build_modernist_coffee_table(tx, tz, rad, mats, col_static, col_glass)
        static_objs.extend(t_static)
        glass_objs.extend(t_glass)

        # Artisan porcelain saucer & iced espresso glass resting cleanly on Y=0.433m glass tabletop!
        static_objs.append(create_cylinder("LoungeSaucer", 0.062, 0.048, 0.010, 16, pos=(tx - 0.12, 0.438, tz + 0.08), mat=mats.get("PearlStone"), col=col_static))
        glass_objs.append(create_cylinder("LoungeDrinkGlass", 0.036, 0.030, 0.10, 16, pos=(tx - 0.12, 0.493, tz + 0.08), mat=mats.get("ApothecaryAmberGlass"), col=col_glass))

        for ang in cl["angles"]:
            sx = tx + math.cos(ang) * 1.00
            sz = tz + math.sin(ang) * 1.00
            cyaw = math.atan2(tx - sx, tz - sz)
            static_objs.extend(_build_modernist_boucle_armchair(sx, sz, cyaw, mats, col_static))

            p_anc = bpy.data.objects.new(f"Anchor_Patron_{patron_idx}", None)
            p_anc.location = w2b(sx, 0.0, sz)
            p_anc.rotation_mode = "XYZ"
            p_anc.rotation_euler = (0.0, 0.0, cyaw)
            col_anchors.objects.link(p_anc)
            patron_idx += 1

    cafe_static_mesh = _join_objs(static_objs, "FoldedCafe_Static", col_static)
    cafe_glass_mesh = _join_objs(glass_objs, "FoldedCafe_Glass", col_glass)

    return {
        "collection": root_col,
        "bake_groups": {
            "folded_cafe": [cafe_static_mesh],
        },
        "unbaked_static_uv1": [cafe_glass_mesh],
        "dynamic_nodes": [o.name for o in col_anchors.objects],
    }
