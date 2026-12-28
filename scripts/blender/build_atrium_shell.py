"""
Builds `atrium-shell.glb` in Blender 4.4:
  - 76m x 88m x 34m silver-white geometric atrium (pre-baked silver-pearl terrazzo & brushed silver)
  - 1F pearl-terrazzo floor + champagne-titanium radial inlay rings
  - 2F (Y=8), 3F (Y=16), 4F (Y=24) stepped cruciform mezzanines closed cleanly to |X|=18.45
    with continuous unbroken glass balustrades (zero 4.75m abyss holes or 1.55m missing railing gaps)
  - Soaring chamfered architectural box-girder Y-piers, roof vault girders & recessed gallery portals
  - 60° skylight blades (Z in [-18.2, +3.8]) + roof sun-cutter beam (Z >= +4.15, Y=29.9..33.3)
    (deleted ugly floating Y=19.2 EscCrownHood tabletop slabs!)
  - Contoured side escalator banks (truss >= 0.22m below escalatorStepOriginY(z) everywhere,
    flush Y=0.005m 1F landing deck, vertical 180° C-arc handrail newel returns)
  - Central panoramic elevator shaft with properly horizontal XY rings (rot=(0,0,0))
  - Separate named low-iron glass meshes per zone (`ElevatorShaftGlass`, `WestEscGlass`,
    `EastEscGlass`, `MezzBalustradeGlass`, `ClerestorySkyGlass`) for clean Three.js depth sorting
  - Dynamic unbaked nodes: `ElevatorCab`, `ElevatorCounterweight`, `EscalatorStepPrototype`
"""

import math
import bpy
import bmesh
from mathutils import Vector
from scene_common import (
    w2b,
    ensure_collection,
    create_mesh_object,
    create_box,
    create_cylinder,
    create_torus,
    create_tube_along_points,
    create_chamfered_girder_along_points,
    create_slab_with_holes,
)

# Exact match to EscalatorsAndTrain.js escalator kinematics (lines 18-62)
ESC_Z_MIN = -12.4
ESC_Z_CURVE_BOT = -10.2
ESC_Z_SLOPE_BOT = -8.4
ESC_Z_SLOPE_TOP = 8.4
ESC_Z_CURVE_TOP = 10.2
ESC_Z_MAX = 12.4
ESC_RISE = 8.0
ESC_CURVE_LEN = 1.8
ESC_SLOPE = ESC_RISE / (16.8 + ESC_CURVE_LEN)  # 8.0 / 18.6


def _esc_y_at_z(z, y_base):
    if z <= ESC_Z_CURVE_BOT:
        return y_base
    if z >= ESC_Z_CURVE_TOP:
        return y_base + ESC_RISE
    if z < ESC_Z_SLOPE_BOT:
        dz = z - ESC_Z_CURVE_BOT
        return y_base + 0.5 * ESC_SLOPE * (dz * dz) / ESC_CURVE_LEN
    if z <= ESC_Z_SLOPE_TOP:
        return y_base + 0.5 * ESC_SLOPE * ESC_CURVE_LEN + ESC_SLOPE * (z - ESC_Z_SLOPE_BOT)
    dz = ESC_Z_CURVE_TOP - z
    return y_base + ESC_RISE - 0.5 * ESC_SLOPE * (dz * dz) / ESC_CURVE_LEN


def _esc_slope_at_z(z):
    if z <= ESC_Z_CURVE_BOT or z >= ESC_Z_CURVE_TOP:
        return 0.0
    if z < ESC_Z_SLOPE_BOT:
        return ESC_SLOPE * ((z - ESC_Z_CURVE_BOT) / ESC_CURVE_LEN)
    if z <= ESC_Z_SLOPE_TOP:
        return ESC_SLOPE
    return ESC_SLOPE * ((ESC_Z_CURVE_TOP - z) / ESC_CURVE_LEN)


def _esc_step_origin_y(z, y_base):
    slope_ratio = min(1.0, _esc_slope_at_z(z) / ESC_SLOPE)
    return _esc_y_at_z(z, y_base) + 0.025 + 0.062 * slope_ratio


def _join_objects(objs, new_name, col):
    objs = [o for o in objs if o is not None and o.type == "MESH" and len(o.data.polygons) > 0]
    if not objs:
        return None
    if len(objs) == 1:
        objs[0].name = new_name
        for c in list(objs[0].users_collection):
            c.objects.unlink(objs[0])
        col.objects.link(objs[0])
        return objs[0]
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    joined = bpy.context.active_object
    joined.name = new_name
    for c in list(joined.users_collection):
        c.objects.unlink(joined)
    col.objects.link(joined)
    bpy.ops.object.select_all(action="DESELECT")
    return joined


def _create_arc_torus(name, major_r, minor_r, a_start, a_end, arc_segs=32, minor_segs=10, pos=(0, 0, 0), mat=None, col=None):
    """
    Creates an open C-arc torus in the horizontal Three.js XZ plane (`x = r*cos(a), z = r*sin(a)`),
    with capped ends, leaving an unobstructed doorway gap (e.g. North `-Z`, `a = -pi/2`).
    """
    bm = bmesh.new()
    rings = []
    for i in range(arc_segs + 1):
        a = a_start + (a_end - a_start) * (i / float(arc_segs))
        ca, sa = math.cos(a), math.sin(a)
        ring = []
        for j in range(minor_segs):
            b = (j / float(minor_segs)) * math.pi * 2.0
            r = major_r + minor_r * math.cos(b)
            dy = minor_r * math.sin(b)
            ring.append(bm.verts.new(w2b(r * ca, dy, r * sa)))
        rings.append(ring)

    for i in range(arc_segs):
        r0 = rings[i]
        r1 = rings[i + 1]
        for j in range(minor_segs):
            j1 = (j + 1) % minor_segs
            bm.faces.new((r0[j], r1[j], r1[j1], r0[j1]))

    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return create_mesh_object(name, bm, mat=mat, col=col, pos=pos, uv_scale=1.0, smooth=True)


def _create_open_cylinder_wall(name, radius, height, a_start, a_end, arc_segs=32, pos=(0, 0, 0), mat=None, col=None):
    """Creates an open C-arc cylindrical glass wall in Three.js XZ (`x = r*cos(a), z = r*sin(a)`)."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    hy = height * 0.5
    bot_verts = []
    top_verts = []
    for i in range(arc_segs + 1):
        a = a_start + (a_end - a_start) * (i / float(arc_segs))
        x = radius * math.cos(a)
        z = radius * math.sin(a)
        bot_verts.append(bm.verts.new(w2b(x, -hy, z)))
        top_verts.append(bm.verts.new(w2b(x, hy, z)))

    for i in range(arc_segs):
        u0 = i / float(arc_segs)
        u1 = (i + 1) / float(arc_segs)
        f = bm.faces.new((bot_verts[i], bot_verts[i + 1], top_verts[i + 1], top_verts[i]))
        f.loops[0][uv].uv = (u0, 0.0)
        f.loops[1][uv].uv = (u1, 0.0)
        f.loops[2][uv].uv = (u1, 1.0)
        f.loops[3][uv].uv = (u0, 1.0)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return create_mesh_object(name, bm, mat=mat, col=col, pos=pos, smooth=True)


def _sweep_z_profile(name, z_samples, y_fn, profile_xy, x_center, mat, col, smooth=False):
    """
    Sweeps a 2D cross-section [(dx, dy_offset), ...] along Z stations in Three.js space
    at X = x_center and base Y = y_fn(z). Produces seamless contoured escalator trusses,
    cheeks, and single-sheet glass balustrades without kinks or step intersections!
    """
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    m = len(profile_xy)
    rings = []
    cum_s = 0.0
    prev_yz = None
    for z in z_samples:
        yb = y_fn(z)
        if prev_yz is not None:
            cum_s += math.hypot(z - prev_yz[1], yb - prev_yz[0])
        prev_yz = (yb, z)
        ring = []
        for j, (dx, dy) in enumerate(profile_xy):
            v = bm.verts.new(w2b(x_center + dx, yb + dy, z))
            ring.append((v, cum_s * 0.25, j / m))
        rings.append(ring)

    for i in range(len(rings) - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        for j in range(m):
            j1 = (j + 1) % m
            v00, u00, w00 = r0[j]
            v01, u01, w01 = r0[j1]
            v11, u11, w11 = r1[j1]
            v10, u10, w10 = r1[j]
            w01_f = 1.0 if j1 == 0 else w01
            w11_f = 1.0 if j1 == 0 else w11
            f = bm.faces.new((v00, v01, v11, v10))
            f.loops[0][uv].uv = (u00, w00)
            f.loops[1][uv].uv = (u01, w01_f)
            f.loops[2][uv].uv = (u11, w11_f)
            f.loops[3][uv].uv = (u10, w10)

    bm.faces.new([item[0] for item in reversed(rings[0])])
    bm.faces.new([item[0] for item in rings[-1]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return create_mesh_object(name, bm, mat=mat, col=col, smooth=smooth)


def build_atrium_shell(mats):
    root_col = ensure_collection("AtriumShell")
    col_floor = ensure_collection("AtriumFloor", root_col)
    col_mezz = ensure_collection("AtriumMezz", root_col)
    col_struct = ensure_collection("AtriumStructure", root_col)
    col_esc = ensure_collection("AtriumEscalators", root_col)
    col_glass = ensure_collection("AtriumGlass", root_col)
    col_dyn = ensure_collection("AtriumDynamic", root_col)

    sun_vec = Vector((32.0, 53.4, 10.0)).normalized()
    sun_tilt = math.atan2(sun_vec.x, sun_vec.y)  # ~30.9 deg from vertical

    # -----------------------------------------------------------------------
    # 1. 1F Silver-Pearl Terrazzo Floor & Flush Inlay Rings / Sightlines
    # -----------------------------------------------------------------------
    floor_objs = []
    floor_objs.append(create_box("FloorBase", (80.0, 0.5, 92.0), pos=(0, -0.25, 0), mat=mats.get("TerrazzoFloor"), col=col_floor, uv_scale=0.14))

    for idx, r in enumerate([8.45, 11.4, 14.8]):
        segs = 24 if idx == 1 else 64
        bm = bmesh.new()
        uv_layer = bm.loops.layers.uv.new("UVMap")
        r_in, r_out = r - 0.045, r + 0.045
        for s in range(segs):
            a0 = (s / segs) * math.pi * 2.0
            a1 = ((s + 1) / segs) * math.pi * 2.0
            v0 = bm.verts.new(w2b(math.cos(a0) * r_in, 0.004, math.sin(a0) * r_in))
            v1 = bm.verts.new(w2b(math.cos(a0) * r_out, 0.004, math.sin(a0) * r_out))
            v2 = bm.verts.new(w2b(math.cos(a1) * r_out, 0.004, math.sin(a1) * r_out))
            v3 = bm.verts.new(w2b(math.cos(a1) * r_in, 0.004, math.sin(a1) * r_in))
            f = bm.faces.new((v0, v1, v2, v3))
            for l in f.loops:
                l[uv_layer].uv = (0.5, 0.5)
        m = mats.get("ChampagneTitanium") if idx % 2 == 0 else mats.get("SatinSteel")
        floor_objs.append(create_mesh_object(f"InlayRing_{idx}", bm, mat=m, col=col_floor))

    for i in range(8):
        ang = i * math.pi * 0.25
        ln = 22.0 if i % 2 == 0 else 13.0
        mid_r = 8.5 + ln * 0.5
        sx = math.sin(ang) * mid_r
        sz = math.cos(ang) * mid_r
        floor_objs.append(create_box(f"InlayLine_{i}", (0.06, 0.006, ln), pos=(sx, 0.003, sz), rot=(0, ang, 0), mat=mats.get("ChampagneTitanium"), col=col_floor))

    atrium_floor_mesh = _join_objects(floor_objs, "AtriumFloor_Static", col_floor)

    # -----------------------------------------------------------------------
    # 2. Multi-Tier Mezzanines (2F Y=8, 3F Y=16, 4F Y=24) — Closed to |X|=18.45!
    # -----------------------------------------------------------------------
    # Closes the 4.75m x 32m open abyss beside 2F/3F escalator landings by meeting |X| = 18.45 cleanly.
    void_2f_3f = [
        (-11.0, -22.0), (11.0, -22.0), (14.0, -19.0), (14.0, -16.0),
        (18.45, -16.0), (18.45, 16.0), (14.0, 16.0), (14.0, 19.0),
        (11.0, 22.0), (-11.0, 22.0), (-14.0, 19.0), (-14.0, 16.0),
        (-18.45, 16.0), (-18.45, -16.0), (-14.0, -16.0), (-14.0, -19.0),
    ]

    void_4f = [
        (-12.0, -24.5), (12.0, -24.5), (15.5, -21.0), (15.5, -16.2),
        (33.8, -16.2), (33.8, 16.2), (15.5, 16.2), (15.5, 21.0),
        (12.0, 24.5), (-12.0, 24.5), (-15.5, 21.0), (-15.5, -21.0),
    ]

    outer_slab = [(-38.2, -44.2), (38.2, -44.2), (38.2, 44.2), (-38.2, 44.2)]
    tiers = [
        {"floor": 2, "y": 8.0, "pts": void_2f_3f},
        {"floor": 3, "y": 16.0, "pts": void_2f_3f},
        {"floor": 4, "y": 24.0, "pts": void_4f},
    ]

    mezz_objs = []
    mezz_glass_objs = []
    west_esc_glass_objs = []
    east_esc_glass_objs = []
    elev_glass_objs = []
    sky_glass_objs = []
    slab_thick = 0.68

    def add_balustrade_seg(x1, z1, x2, z2, y_deck, target_glass_list=None, target_metal_list=None):
        if target_glass_list is None:
            target_glass_list = mezz_glass_objs
        if target_metal_list is None:
            target_metal_list = mezz_objs
        dx, dz = x2 - x1, z2 - z1
        seg_len = math.hypot(dx, dz)
        if seg_len < 0.18:
            return
        ang = math.atan2(dx, dz)
        mx, mz = (x1 + x2) * 0.5, (z1 + z2) * 0.5
        target_glass_list.append(
            create_box(
                "BalustradePane",
                (0.020, 1.04, seg_len),
                pos=(mx, y_deck + 0.53, mz),
                rot=(0, ang, 0),
                mat=mats.get("BalustradeGlass"),
                col=col_glass,
            )
        )
        target_metal_list.append(
            create_box(
                "MezzHandrailCap",
                (0.065, 0.045, seg_len + 0.04),
                pos=(mx, y_deck + 1.07, mz),
                rot=(0, ang, 0),
                mat=mats.get("ChampagneTitanium"),
                col=col_mezz,
            )
        )
        target_metal_list.append(
            create_box(
                "MezzShoeChannel",
                (0.055, 0.04, seg_len + 0.02),
                pos=(mx, y_deck + 0.02, mz),
                rot=(0, ang, 0),
                mat=mats.get("SatinSteel"),
                col=col_mezz,
            )
        )
        posts = max(2, int(seg_len // 2.4) + 1)
        for p in range(posts):
            t = p / max(1, posts - 1)
            px, pz = x1 + dx * t, z1 + dz * t
            target_metal_list.append(
                create_box(
                    "MezzPost",
                    (0.045, 1.08, 0.06),
                    pos=(px, y_deck + 0.54, pz),
                    rot=(0, ang, 0),
                    mat=mats.get("SatinSteel"),
                    col=col_mezz,
                )
            )

    for tier in tiers:
        fl = tier["floor"]
        ty = tier["y"]
        pts = tier["pts"]
        mezz_objs.append(
            create_slab_with_holes(
                f"MezzSlab_{fl}F",
                outer_slab,
                [pts],
                slab_thick,
                ty,
                mat=mats.get("MezzanineDeck"),
                col=col_mezz,
            )
        )

        for i in range(len(pts)):
            x1, z1 = pts[i]
            x2, z2 = pts[(i + 1) % len(pts)]
            dx, dz = x2 - x1, z2 - z1
            seg_len = math.hypot(dx, dz)
            ang = math.atan2(dx, dz)
            mx, mz = (x1 + x2) * 0.5, (z1 + z2) * 0.5

            # Architectural brushed-silver fascia & warm cove accent along slab void edge
            mezz_objs.append(
                create_box(
                    "MezzFascia",
                    (0.18, slab_thick + 0.08, seg_len + 0.14),
                    pos=(mx, ty - slab_thick * 0.5, mz),
                    rot=(0, ang, 0),
                    mat=mats.get("BrushedSilver"),
                    col=col_mezz,
                )
            )
            mezz_objs.append(
                create_box(
                    "MezzCove",
                    (0.07, 0.045, max(0.2, seg_len - 0.1)),
                    pos=(mx, ty - slab_thick - 0.035, mz),
                    rot=(0, ang, 0),
                    mat=mats.get("WarmCoveGlow"),
                    col=col_mezz,
                )
            )

            # Sculptural soffit ribs under mezzanine cantilevers
            rib_count = max(1, int(seg_len // 3.4))
            nx, nz = dz / seg_len, -dx / seg_len
            for r in range(1, rib_count + 1):
                u = r / (rib_count + 1)
                rx = x1 + dx * u + nx * 1.85
                rz = z1 + dz * u + nz * 1.85
                if abs(rx) < 36.4 and abs(rz) < 42.4:
                    mezz_objs.append(
                        create_box(
                            "SoffitRib",
                            (3.2, 0.42, 0.22),
                            pos=(rx, ty - slab_thick - 0.22, rz),
                            rot=(0, ang + math.pi * 0.5, 0),
                            mat=mats.get("MatteWhiteArch"),
                            col=col_mezz,
                        )
                    )

            # Airtight Balustrade Placement (ZERO missing gaps, seamless landing & North skybridge portals!)
            is_north_skybridge_edge = (
                abs(z1 - (-22.0 if fl < 4 else -24.5)) < 0.05
                and abs(z2 - (-22.0 if fl < 4 else -24.5)) < 0.05
                and x1 < -1.30 and x2 > 1.30
            )
            if is_north_skybridge_edge:
                add_balustrade_seg(x1, z1, -1.30, z1, ty)
                add_balustrade_seg(1.30, z1, x2, z2, ty)
            elif fl == 4:
                add_balustrade_seg(x1, z1, x2, z2, ty)
            elif fl == 2:
                # On 2F (Y=8.0), both North (Z in [-16, -12]) and South (Z in [+12, +16]) have flush landing decks!
                is_z16_portal = abs(abs(z1) - 16.0) < 0.05 and abs(abs(z2) - 16.0) < 0.05
                is_x18_outer = abs(abs(x1) - 18.45) < 0.05 and abs(abs(x2) - 18.45) < 0.05
                if is_z16_portal:
                    # Flush walkway onto North/South 2F landing decks; no blocking rail across Z=+-16
                    continue
                elif is_x18_outer:
                    # Open at North (-16..-12) & South (+12..+16) landings; unbroken 24m balustrade along Z in [-12, +12]!
                    sx = 1.0 if x1 > 0 else -1.0
                    glist = east_esc_glass_objs if sx > 0 else west_esc_glass_objs
                    add_balustrade_seg(x1, -12.0, x1, 12.0, ty, glist)
                    # Transverse 0.68m end returns closing gap to outer escalator cheek (|X|=17.76)
                    add_balustrade_seg(sx * 17.76, -12.0, sx * 18.45, -12.0, ty, glist)
                    add_balustrade_seg(sx * 17.76, 12.0, sx * 18.45, 12.0, ty, glist)
                else:
                    add_balustrade_seg(x1, z1, x2, z2, ty)
            elif fl == 3:
                # On 3F (Y=16.0), ONLY South (Z in [+12, +16]) has a landing deck; North (Z=-16) is an open drop!
                is_z_south_portal = abs(z1 - 16.0) < 0.05 and abs(z2 - 16.0) < 0.05
                is_x18_outer = abs(abs(x1) - 18.45) < 0.05 and abs(abs(x2) - 18.45) < 0.05
                if is_z_south_portal:
                    # Flush walkway onto South 3F landing deck
                    continue
                elif is_x18_outer:
                    # Continuous unbroken 28m balustrade from Z=-16.0 all the way to Z=+12.0, leaving Z in [+12,+16] open!
                    sx = 1.0 if x1 > 0 else -1.0
                    glist = east_esc_glass_objs if sx > 0 else west_esc_glass_objs
                    add_balustrade_seg(x1, -16.0, x1, 12.0, ty, glist)
                    add_balustrade_seg(sx * 17.76, 12.0, sx * 18.45, 12.0, ty, glist)
                else:
                    # Includes Z=-16.0 North edge (14.0..18.45), sealing 3F North completely!
                    add_balustrade_seg(x1, z1, x2, z2, ty)

    # Slender 2F/3F/4F North Skybridges connecting North mezzanine edge to central elevator North portal
    for sb_fl, sb_y, sb_zn in [(2, 8.0, -22.0), (3, 16.0, -22.0), (4, 24.0, -24.5)]:
        sb_z_south = -2.02
        sb_len = sb_z_south - sb_zn
        sb_z_mid = 0.5 * (sb_zn + sb_z_south)
        mezz_objs.append(
            create_box(
                f"NorthSkybridgeDeck_{sb_fl}F",
                (2.60, 0.36, sb_len + 0.14),
                pos=(0.0, sb_y - 0.18, sb_z_mid),
                mat=mats.get("MezzanineDeck"),
                col=col_mezz,
                uv_scale=0.18,
            )
        )
        # Flush elevator threshold lip (x in [-0.78, +0.78], z in [-2.05, -1.76]) mating to cab doorway
        mezz_objs.append(
            create_box(
                f"NorthSkybridgeThreshold_{sb_fl}F",
                (1.56, 0.24, 0.32),
                pos=(0.0, sb_y - 0.12, -1.91),
                mat=mats.get("MezzanineDeck"),
                col=col_mezz,
                uv_scale=0.22,
            )
        )
        for sx in (-1.26, 1.26):
            mezz_objs.append(
                create_box(
                    f"NorthSkybridgeFascia_{sb_fl}F",
                    (0.14, 0.42, sb_len + 0.10),
                    pos=(sx, sb_y - 0.19, sb_z_mid),
                    mat=mats.get("BrushedSilver"),
                    col=col_mezz,
                )
            )
            mezz_objs.append(
                create_box(
                    f"NorthSkybridgeCove_{sb_fl}F",
                    (0.06, 0.04, sb_len),
                    pos=(sx * 0.90, sb_y - 0.38, sb_z_mid),
                    mat=mats.get("WarmCoveGlow"),
                    col=col_mezz,
                )
            )
        add_balustrade_seg(-1.28, sb_zn, -1.28, sb_z_south, sb_y)
        add_balustrade_seg(1.28, sb_zn, 1.28, sb_z_south, sb_y)
        # Short angled guard returns sealing gap between skybridge rail (±1.28, -2.02) & shaft mullions (±0.81, -1.96)
        add_balustrade_seg(-1.28, sb_z_south, -0.81, -1.96, sb_y)
        add_balustrade_seg(1.28, sb_z_south, 0.81, -1.96, sb_y)

    atrium_mezz_mesh = _join_objects(mezz_objs, "AtriumMezz_Static", col_mezz)

    # -----------------------------------------------------------------------
    # 3. Chamfered Architectural Box-Girder Y-Piers, Walls, Recessed Gallery Portals & Skylight
    # -----------------------------------------------------------------------
    struct_objs = []

    def add_y_pier(px, pz, rot_y=0.0, start_y=0.0):
        c_rot, s_rot = math.cos(rot_y), math.sin(rot_y)

        def to_w(lx, ly, lz):
            return (px + lx * c_rot + lz * s_rot, ly, pz - lx * s_rot + lz * c_rot)

        trunk_h = 18.5 - start_y
        if trunk_h > 0.5:
            # Crisp chamfered architectural brushed-silver box column (replaces 8-gon cone!)
            struct_objs.append(
                create_box(
                    "PierTrunk",
                    (1.24, trunk_h, 1.24),
                    pos=(px, start_y + trunk_h * 0.5, pz),
                    rot=(0, rot_y, 0),
                    mat=mats.get("BrushedSilver"),
                    col=col_struct,
                    bevel=0.14,
                )
            )
            for k in range(4):
                a = k * math.pi * 0.5
                fx = math.sin(a) * 0.63
                fz = math.cos(a) * 0.63
                wx, wy, wz = to_w(fx, start_y + trunk_h * 0.5, fz)
                struct_objs.append(
                    create_box(
                        "PierRevealStrip",
                        (0.18, trunk_h - 0.35, 0.08),
                        pos=(wx, wy, wz),
                        rot=(0, rot_y + a, 0),
                        mat=mats.get("ChampagneTitanium"),
                        col=col_struct,
                    )
                )
            if start_y == 0.0:
                struct_objs.append(
                    create_box(
                        "PierPlinth",
                        (1.68, 0.42, 1.68),
                        pos=(px, 0.21, pz),
                        rot=(0, rot_y, 0),
                        mat=mats.get("SatinSteel"),
                        col=col_struct,
                        bevel=0.06,
                    )
                )

        # Architectural capital collar at Y=18.55m
        struct_objs.append(
            create_box(
                "PierCapital",
                (1.42, 0.72, 1.38),
                pos=(px, 18.55, pz),
                rot=(0, rot_y, 0),
                mat=mats.get("SatinSteel"),
                col=col_struct,
                bevel=0.08,
            )
        )

        # Twin soaring chamfered architectural box-girder Y-arms (replaces 8-gon PVC pipes!)
        for side in (-1, 1):
            arm_pts = [
                to_w(side * 0.28, 18.6, 0.0),
                to_w(side * 1.45, 22.8, 0.0),
                to_w(side * 3.45, 27.4, 0.0),
                to_w(side * 5.25, 31.25, 0.0),
            ]
            struct_objs.append(
                create_chamfered_girder_along_points(
                    "PierArmGirder",
                    arm_pts,
                    width=0.52,
                    depth=0.62,
                    chamfer=0.07,
                    mat=mats.get("BrushedSilver"),
                    col=col_struct,
                    taper_fn=lambda f: 1.0 - 0.16 * f,
                    up_hint=(math.sin(rot_y), 0.0, math.cos(rot_y)),
                )
            )

        struct_objs.append(
            create_box(
                "PierTieGirder",
                (4.6, 0.34, 0.38),
                pos=(px, 25.0, pz),
                rot=(0, rot_y, 0),
                mat=mats.get("ChampagneTitanium"),
                col=col_struct,
                bevel=0.04,
            )
        )

    for px, pz, r_y, sy in [
        (-14.2, -22.5, math.pi * 0.25, 0.0),
        (14.2, -23.0, -math.pi * 0.25, 0.0),
        (14.2, 23.0, math.pi * 0.25, 0.0),
        (-14.2, 22.5, -math.pi * 0.25, 8.0),
        (-14.2, -34.5, 0.0, 0.0),
        (14.2, -34.5, 0.0, 0.0),
        (-14.2, 34.5, 0.0, 0.0),
        (14.2, 34.5, 0.0, 0.0),
    ]:
        add_y_pier(px, pz, r_y, sy)

    # SW cantilevered chamfered box-girder arch supporting (-14.2, 22.5) pier above cafe lounge
    arch_pts = [(-14.2, 1.0, 34.2), (-14.2, 6.7, 31.0), (-14.2, 7.45, 26.8), (-14.2, 7.72, 22.5)]
    struct_objs.append(
        create_chamfered_girder_along_points(
            "CafeCantileverGirder",
            arch_pts,
            width=0.68,
            depth=0.76,
            chamfer=0.08,
            mat=mats.get("BrushedSilver"),
            col=col_struct,
            up_hint=(1.0, 0.0, 0.0),
        )
    )

    # Perimeter Envelope Walls (East upper Y=16.5..34 is glazed clerestory!)
    struct_objs.append(create_box("WallNorth", (77.0, 34.0, 0.8), pos=(0, 17, -44.2), mat=mats.get("MatteWhiteArch"), col=col_struct, uv_scale=0.08))
    struct_objs.append(create_box("WallSouth", (77.0, 34.0, 0.8), pos=(0, 17, 44.2), mat=mats.get("MatteWhiteArch"), col=col_struct, uv_scale=0.08))
    struct_objs.append(create_box("WallWest", (0.8, 34.0, 89.0), pos=(-38.2, 17, 0), mat=mats.get("MatteWhiteArch"), col=col_struct, uv_scale=0.08))
    struct_objs.append(create_box("WallEastLower", (0.8, 16.5, 89.0), pos=(38.2, 8.25, 0), mat=mats.get("MatteWhiteArch"), col=col_struct, uv_scale=0.08))

    sky_glass_objs.append(create_box("WallEastClerestory", (0.03, 17.5, 88.0), pos=(37.85, 25.25, 0), mat=mats.get("ClerestoryGlass"), col=col_glass))
    sky_glass_objs.append(create_box("RoofSkyGlass", (76.0, 0.03, 88.0), pos=(0, 33.85, 0), mat=mats.get("ClerestoryGlass"), col=col_glass))

    # Folded vertical perimeter colonnade fins + Architectural Recessed Wall Gallery Portals
    for z in range(-40, 41, 4):
        struct_objs.append(create_box("WallFinW", (0.32, 32.5, 0.78), pos=(-37.62, 16.25, z), rot=(0, 0.16, 0), mat=mats.get("BrushedSilver"), col=col_struct))
        eh = 32.5 if z > 12 else 16.2
        struct_objs.append(create_box("WallFinE", (0.32, eh, 0.78), pos=(37.62, eh * 0.5, z), rot=(0, -0.16, 0), mat=mats.get("BrushedSilver"), col=col_struct))
    for x_i in range(-8, 9):
        x = x_i * 4.25
        struct_objs.append(create_box("WallFinN", (0.32, 32.5, 0.78), pos=(x, 16.25, -43.62), rot=(0, 0.16, 0), mat=mats.get("BrushedSilver"), col=col_struct))
        struct_objs.append(create_box("WallFinS", (0.32, 32.5, 0.78), pos=(x, 16.25, 43.62), rot=(0, math.pi + 0.16, 0), mat=mats.get("BrushedSilver"), col=col_struct))

    # Architectural Recessed Wall Gallery Portals on 1F, 2F & 3F (gives crisp museum depth along perimeter walls)
    def add_wall_gallery_portal(wx, wy_floor, wz, yaw_inward, bay_w=5.4, bay_h=4.6):
        cy_rot, sy_rot = math.cos(yaw_inward), math.sin(yaw_inward)

        def pw(lx, ly, lz):
            return (wx + lx * cy_rot + lz * sy_rot, wy_floor + ly, wz - lx * sy_rot + lz * cy_rot)

        # Brushed-silver architectural portal surround + dark anodized recessed gallery reveal + subtle warm lintel cove
        struct_objs.append(create_box("PortalLintel", (bay_w + 0.56, 0.36, 0.34), pos=pw(0, bay_h + 0.18, 0.17), rot=(0, yaw_inward, 0), mat=mats.get("BrushedSilver"), col=col_struct))
        for side_s in (-1, 1):
            struct_objs.append(create_box("PortalJamb", (0.28, bay_h, 0.34), pos=pw(side_s * (bay_w * 0.5 + 0.14), bay_h * 0.5, 0.17), rot=(0, yaw_inward, 0), mat=mats.get("BrushedSilver"), col=col_struct))
        struct_objs.append(create_box("PortalAlcoveBack", (bay_w, bay_h - 0.06, 0.06), pos=pw(0, bay_h * 0.5, 0.05), rot=(0, yaw_inward, 0), mat=mats.get("SatinSteel"), col=col_struct))
        struct_objs.append(create_box("PortalLintelGlow", (bay_w - 0.2, 0.04, 0.06), pos=pw(0, bay_h - 0.04, 0.24), rot=(0, yaw_inward, 0), mat=mats.get("WarmCoveGlow"), col=col_struct))

    for fl_y in (0.0, 8.0, 16.0):
        for gz in (-30.0, -14.0, 2.0, 14.0, 30.0):
            add_wall_gallery_portal(-37.75, fl_y, gz, math.pi * 0.5)
            if fl_y < 16.0 or gz > 12.0:
                add_wall_gallery_portal(37.75, fl_y, gz, -math.pi * 0.5)
        for gx in (-25.5, 0.0, 25.5):
            add_wall_gallery_portal(gx, fl_y, -43.75, 0.0)
            add_wall_gallery_portal(gx, fl_y, 43.75, math.pi)

    # Roof Aprons & Natural 60° Shadow-Cutter Beam (Z >= +4.15, Y=29.9..33.4)
    struct_objs.append(create_box("NorthRoofCanopy", (77.0, 1.1, 26.0), pos=(0, 32.9, -31.5), mat=mats.get("MatteWhiteArch"), col=col_struct))
    struct_objs.append(create_box("SunCutterBeam", (77.0, 3.3, 2.4), pos=(0, 31.55, 5.35), mat=mats.get("BrushedSilver"), col=col_struct, bevel=0.06))
    struct_objs.append(create_box("SunCutterLip", (76.6, 0.42, 0.44), pos=(0, 29.95, 4.20), mat=mats.get("ChampagneTitanium"), col=col_struct))
    struct_objs.append(create_box("SouthRoofCanopy", (77.0, 1.4, 38.5), pos=(0, 32.7, 25.25), mat=mats.get("MatteWhiteArch"), col=col_struct))

    # 60°-pitched skylight louvers in open skylight bay (Z in [-18.2, +3.8])
    # Kept as separate named mesh `SkylightBlade60` so JS can disable `castShadow` cleanly!
    blade_objs = []
    x_blade = -32.2
    while x_blade <= 32.21:
        blade_objs.append(create_box("SkylightBlade60_Item", (0.26, 2.45, 22.0), pos=(x_blade, 31.85, -7.2), rot=(0, 0, -sun_tilt), mat=mats.get("MatteWhiteArch"), col=col_struct))
        x_blade += 2.3
    skylight_blades_mesh = _join_objects(blade_objs, "SkylightBlade60", col_struct)

    for z_mul in (-16.0, -11.6, -7.2, -2.8, 1.6):
        struct_objs.append(create_box("SkylightTransMullion", (66.0, 0.36, 0.24), pos=(0, 32.45, z_mul), mat=mats.get("BrushedSilver"), col=col_struct))

    # Coffered ceiling beams & Chamfered Architectural Box-Girder Vault Arches (replaces 8-gon PVC pipes!)
    for z_i in range(-10, 11):
        z = z_i * 4.1
        if -18.5 < z < 4.5:
            continue
        struct_objs.append(create_box("CofferRib", (74.0, 1.25, 0.36), pos=(0, 31.45, z), rot=(0.18, 0, 0), mat=mats.get("BrushedSilver"), col=col_struct))

    for az in (-34.5, -22.5, -10.5, -4.2, 5.2, 18.0, 30.0):
        arch_curve = [(-36.8, 25.2, az), (-24.0, 30.4, az), (0.0, 32.6, az), (24.0, 30.4, az), (36.8, 25.2, az)]
        struct_objs.append(
            create_chamfered_girder_along_points(
                "VaultBoxGirder",
                arch_curve,
                width=0.46,
                depth=0.58,
                chamfer=0.06,
                mat=mats.get("BrushedSilver"),
                col=col_struct,
                up_hint=(0.0, 0.0, 1.0),
            )
        )

    # Iconic A-Frame Roof Trusses & Longitudinal Ridge Box-Girders flanking the central skylight
    for x_side in (-14.2, 14.2):
        ridge_pts = [(x_side * 0.72, 32.0, -34.5), (x_side * 0.72, 32.0, 30.0)]
        struct_objs.append(
            create_chamfered_girder_along_points(
                "RoofRidgeBoxGirder",
                ridge_pts,
                width=0.38,
                depth=0.44,
                chamfer=0.05,
                mat=mats.get("BrushedSilver"),
                col=col_struct,
                up_hint=(0.0, 1.0, 0.0),
            )
        )
        for z_a, z_b in [(-34.5, -22.5), (-22.5, -10.5), (-10.5, 5.2), (5.2, 18.0), (18.0, 30.0)]:
            diag_pts = [(x_side, 31.2, z_a), (x_side * 0.45, 32.6, (z_a + z_b) * 0.5), (x_side, 31.2, z_b)]
            struct_objs.append(
                create_chamfered_girder_along_points(
                    "RoofDiagBoxGirder",
                    diag_pts,
                    width=0.34,
                    depth=0.40,
                    chamfer=0.04,
                    mat=mats.get("ChampagneTitanium"),
                    col=col_struct,
                    up_hint=(0.0, 1.0, 0.0),
                )
            )

    # -----------------------------------------------------------------------
    # 4. Central Panoramic Elevator Shaft (North `-Z` cutouts, gapped rings, sleek mullions)
    # -----------------------------------------------------------------------
    elev_r = 2.12
    mullion_objs = []
    for m_i in range(8):
        ang = (m_i / 8.0) * math.pi * 2.0 + math.pi / 8.0
        mx, mz = math.cos(ang) * elev_r, math.sin(ang) * elev_r
        mullion_objs.append(create_cylinder(f"ElevMullion_{m_i}", 0.072, 0.072, 32.4, 14, pos=(mx, 16.2, mz), mat=mats.get("BrushedSilver"), col=col_struct))
    elev_mullions_mesh = _join_objects(mullion_objs, "ElevMullion", col_struct)

    gap_half_ang = math.asin(0.76 / elev_r)  # clears North doorway x in [-0.72, +0.72] cleanly
    for r_i in range(16):
        ry = 3.6 + r_i * 1.82
        if ry > 31.8:
            continue
        in_landing_doorway = any((fl - 0.15) <= ry <= (fl + 2.70) for fl in (0.0, 8.0, 16.0, 24.0))
        if in_landing_doorway:
            struct_objs.append(
                _create_arc_torus(
                    "ElevShaftRingGapped",
                    elev_r,
                    0.052,
                    -math.pi * 0.5 + gap_half_ang,
                    math.pi * 1.5 - gap_half_ang,
                    arc_segs=38,
                    minor_segs=10,
                    pos=(0, ry, 0),
                    mat=mats.get("ChampagneTitanium"),
                    col=col_struct,
                )
            )
        else:
            struct_objs.append(create_torus("ElevShaftRing", elev_r, 0.052, 44, 10, pos=(0, ry, 0), rot=(0, 0, 0), mat=mats.get("ChampagneTitanium"), col=col_struct))

    struct_objs.append(create_cylinder("ElevCrownDrum", 2.28, 2.24, 3.0, 36, pos=(0, 31.6, 0), mat=mats.get("BrushedSilver"), col=col_struct))
    struct_objs.append(create_torus("ElevCrownGlow", 2.16, 0.048, 40, 10, pos=(0, 30.1, 0), rot=(0, 0, 0), mat=mats.get("CoolSilverGlow"), col=col_struct))

    for p_i in range(8):
        ang = (p_i / 8.0) * math.pi * 2.0
        px = math.cos(ang) * (elev_r - 0.03)
        pz = math.sin(ang) * (elev_r - 0.03)
        panel_w = 2.0 * (elev_r - 0.03) * math.sin(math.pi / 8.0) - 0.08
        if p_i == 6:
            # North (-Z) portal panel: leave doorway cutouts (x in [-0.76, +0.76], y in [fl, fl+2.60]) at 1F/2F/3F/4F!
            for y0, y1 in [(2.60, 8.00), (10.60, 16.00), (18.60, 24.00), (26.60, 30.00)]:
                h_pan = y1 - y0
                elev_glass_objs.append(
                    create_box(
                        "ElevShaftPaneNorth",
                        (panel_w, h_pan, 0.018),
                        pos=(px, y0 + h_pan * 0.5, pz),
                        rot=(0, -ang + math.pi * 0.5, 0),
                        mat=mats.get("ElevatorGlass"),
                        col=col_glass,
                    )
                )
        else:
            y_bot = 0.15
            h_pan = 30.0 - y_bot
            elev_glass_objs.append(
                create_box(
                    "ElevShaftPane",
                    (panel_w, h_pan, 0.018),
                    pos=(px, y_bot + h_pan * 0.5, pz),
                    rot=(0, -ang + math.pi * 0.5, 0),
                    mat=mats.get("ElevatorGlass"),
                    col=col_glass,
                )
            )

    atrium_struct_mesh = _join_objects(struct_objs, "AtriumStructure_Static", col_struct)

    # -----------------------------------------------------------------------
    # 5. Contoured Side Escalator Banks (Flush 1F Deck, >=0.22m Step Clearance, 180° C-Arc Newels)
    # -----------------------------------------------------------------------
    esc_objs = []
    z_truss_samples = [-12.4 + (24.8 * i / 32.0) for i in range(33)]
    z_cheek_samples = [-12.15 + (24.3 * i / 28.0) for i in range(29)]

    # Chamfered truss belly cross-section: top sits at dy = -0.22m BELOW escalatorStepOriginY(z)!
    truss_prof = [
        (0.68, -0.22),
        (0.68, -0.78),
        (0.56, -0.90),
        (-0.56, -0.90),
        (-0.68, -0.78),
        (-0.68, -0.22),
    ]
    cheek_prof = [
        (0.045, 0.30),
        (0.045, -0.26),
        (-0.045, -0.26),
        (-0.045, 0.30),
    ]
    esc_glass_prof = [
        (0.010, 0.99),
        (0.010, 0.28),
        (-0.010, 0.28),
        (-0.010, 0.99),
    ]

    for side_sign in (-1, 1):
        xc = side_sign * 16.0
        esc_glass_zone = east_esc_glass_objs if side_sign > 0 else west_esc_glass_objs

        # Landing decks:
        #   - 1F North: flush Y=0.005m top surface (thick=0.04, pos_y=-0.015)
        #   - 2F North & South: flush Y=8.0m top surface meeting MezzSlab_2F at |X|=18.45
        #   - 3F South: flush Y=16.0m top surface meeting MezzSlab_3F at |X|=18.45
        for y_deck, z_min, z_max, thick, is_ground in [
            (0.0, -16.05, -12.0, 0.04, True),
            (8.0, 12.0, 16.05, 0.42, False),
            (8.0, -16.05, -12.0, 0.42, False),
            (16.0, 12.0, 16.05, 0.42, False),
        ]:
            zl = z_max - z_min
            zm = 0.5 * (z_min + z_max)
            dm = mats.get("TerrazzoFloor") if is_ground else mats.get("MezzanineDeck")
            dy = -0.015 if is_ground else y_deck - thick * 0.5
            esc_objs.append(create_box("EscLandingDeck", (4.90, thick, zl), pos=(xc, dy, zm), mat=dm, col=col_esc, uv_scale=0.18))

            if not is_ground:
                # Brushed-silver fascia along inner atrium edge of landing deck
                ex_inner = xc - side_sign * 2.40  # |X| = 13.60 (atrium side)
                esc_objs.append(create_box("EscLandingFascia", (0.14, thick + 0.06, zl + 0.06), pos=(ex_inner, y_deck - thick * 0.5, zm), mat=mats.get("BrushedSilver"), col=col_esc))

                # Inner atrium-side glass balustrade + returns so landing is 100% guarded on void side
                # while OUTER edge (|X|=18.45) and Z=+-16 edge stay open onto the 2F/3F mezzanine deck!
                add_balustrade_seg(ex_inner, z_min, ex_inner, z_max, y_deck, esc_glass_zone, esc_objs)
                z_outer_edge = -16.0 if z_min < 0 else 16.0
                z_throat_edge = -12.0 if z_min < 0 else 12.0
                # Short 0.40m corner return connecting |X|=13.60 landing rail to |X|=14.00 mezzanine rail
                add_balustrade_seg(ex_inner, z_outer_edge, side_sign * 14.00, z_outer_edge, y_deck, esc_glass_zone, esc_objs)
                # Short returns at escalator throat Z=+-12.0 (inner cheek + center divider between UP & DOWN lanes)
                add_balustrade_seg(ex_inner, z_throat_edge, side_sign * 14.24, z_throat_edge, y_deck, esc_glass_zone, esc_objs)
                add_balustrade_seg(side_sign * 15.46, z_throat_edge, side_sign * 16.54, z_throat_edge, y_deck, esc_glass_zone, esc_objs)

        # Slender architectural support columns under North/South landings
        for cx, cz, y0, y1 in [
            (xc - 2.22, -15.4, 0, 8.0),
            (xc + 2.22, -15.4, 0, 8.0),
            (xc - 2.22, 15.4, 0, 16.0),
            (xc + 2.22, 15.4, 0, 16.0),
        ]:
            ch = y1 - y0
            esc_objs.append(create_cylinder("EscSupportCol", 0.16, 0.18, ch, 16, pos=(cx, y0 + ch * 0.5, cz), mat=mats.get("SatinSteel"), col=col_esc))

        # 4 Contoured Escalator Flights per side (UP at |X|=14.85, DOWN at |X|=17.15, 1F<->2F & 2F<->3F)
        for y_base in (0.0, 8.0):
            y_fn = lambda z, yb=y_base: _esc_step_origin_y(z, yb)
            for lane_x in (side_sign * 14.85, side_sign * 17.15):
                # Contoured brushed-silver girder belly strictly >= 0.22m below step origin everywhere
                esc_objs.append(
                    _sweep_z_profile(
                        "EscContouredTruss",
                        z_truss_samples,
                        y_fn,
                        truss_prof,
                        lane_x,
                        mats.get("BrushedSilver"),
                        col_esc,
                        smooth=False,
                    )
                )
                # Recessed comb plates at Z=-12.25 and Z=+12.25 (flush below moving treads)
                esc_objs.append(create_box("EscCombBot", (1.12, 0.03, 0.36), pos=(lane_x, y_base + 0.002, -12.32), mat=mats.get("ChampagneTitanium"), col=col_esc))
                esc_objs.append(create_box("EscCombTop", (1.12, 0.03, 0.36), pos=(lane_x, y_base + 8.002, 12.32), mat=mats.get("ChampagneTitanium"), col=col_esc))

                # Side cheeks, single-sheet low-iron glass balustrades & 180° vertical C-arc handrails
                for cheek_s in (-1, 1):
                    cx_cheek = lane_x + cheek_s * 0.61
                    esc_objs.append(
                        _sweep_z_profile(
                            "EscCheek",
                            z_cheek_samples,
                            y_fn,
                            cheek_prof,
                            cx_cheek,
                            mats.get("SatinSteel"),
                            col_esc,
                            smooth=False,
                        )
                    )
                    esc_glass_zone.append(
                        _sweep_z_profile(
                            "EscBalustradeGlass",
                            z_cheek_samples,
                            y_fn,
                            esc_glass_prof,
                            cx_cheek,
                            mats.get("BalustradeGlass"),
                            col_glass,
                            smooth=False,
                        )
                    )

                    # Continuous black elastomer handrail loop with vertical 180° C-arc newel returns in YZ plane!
                    r_newel = 0.355
                    y_bot_top = y_fn(-12.15) + 1.00
                    y_bot_center = y_bot_top - r_newel
                    y_top_top = y_fn(12.15) + 1.00
                    y_top_center = y_top_top - r_newel

                    rail_pts = []
                    # Bottom 180° vertical C-arc return (from lower cheek entry up around -Z nose to top rail)
                    for a_i in range(9):
                        ang = -math.pi * 0.5 + (a_i / 8.0) * math.pi  # -pi/2 (bottom) -> 0 (-Z apex) -> +pi/2 (top)
                        rz = -12.15 - math.cos(ang) * r_newel
                        ry = y_bot_center + math.sin(ang) * r_newel
                        rail_pts.append((cx_cheek, ry, rz))
                    # Smooth contoured top handrail run along Z in (-12.15 .. +12.15)
                    for z_s in z_cheek_samples[1:-1]:
                        rail_pts.append((cx_cheek, y_fn(z_s) + 1.00, z_s))
                    # Top 180° vertical C-arc return (from top rail around +Z nose down into upper cheek entry)
                    for a_i in range(9):
                        ang = math.pi * 0.5 - (a_i / 8.0) * math.pi  # +pi/2 (top) -> 0 (+Z apex) -> -pi/2 (bottom)
                        rz = 12.15 + math.cos(ang) * r_newel
                        ry = y_top_center + math.sin(ang) * r_newel
                        rail_pts.append((cx_cheek, ry, rz))

                    esc_objs.append(
                        create_tube_along_points(
                            "EscHandrailLoop",
                            rail_pts,
                            radius=0.036,
                            radial_segs=10,
                            mat=mats.get("HandrailBlack"),
                            col=col_esc,
                            cap_ends=True,
                            steps_per_seg=2,
                        )
                    )

    atrium_esc_mesh = _join_objects(esc_objs, "AtriumEscalators_Static", col_esc)

    # Export separate named glass objects per spatial zone for clean Three.js depth sorting!
    elev_glass_mesh = _join_objects(elev_glass_objs, "ElevatorShaftGlass", col_glass)
    west_esc_glass_mesh = _join_objects(west_esc_glass_objs, "WestEscGlass", col_glass)
    east_esc_glass_mesh = _join_objects(east_esc_glass_objs, "EastEscGlass", col_glass)
    mezz_glass_mesh = _join_objects(mezz_glass_objs, "MezzBalustradeGlass", col_glass)
    sky_glass_mesh = _join_objects(sky_glass_objs, "ClerestorySkyGlass", col_glass)

    zone_glass_meshes = [
        m for m in (elev_glass_mesh, west_esc_glass_mesh, east_esc_glass_mesh, mezz_glass_mesh, sky_glass_mesh)
        if m is not None
    ]

    # -----------------------------------------------------------------------
    # 6. Dynamic Unbaked Nodes (ElevatorCab, ElevatorCounterweight, EscalatorStepPrototype)
    # -----------------------------------------------------------------------
    cab_root = bpy.data.objects.new("ElevatorCab", None)
    cab_root.location = w2b(0, -0.20, 0)  # cabFloorY = -0.20 + 0.22 = 0.02m flush with 1F!
    col_dyn.objects.link(cab_root)
    bpy.context.view_layer.update()

    # Open North (-Z) doorway arc on ElevatorCab_GlassWall & ElevatorCab_Handrail (~310° closed, ~50° open)
    cab_gap_half = math.asin(0.74 / 1.74)  # ~0.439 rad -> x in [-0.74, +0.74] open facing North (-Z)
    cab_a_start = -math.pi * 0.5 + cab_gap_half
    cab_a_end = math.pi * 1.5 - cab_gap_half

    cab_parts = [
        create_cylinder("ElevatorCab_Floor", 1.78, 1.78, 0.22, 36, pos=(0, 0.11, 0), mat=mats.get("TerrazzoFloor"), col=col_dyn),
        create_cylinder("ElevatorCab_TrimBot", 1.82, 1.82, 0.08, 36, pos=(0, 0.22, 0), mat=mats.get("ChampagneTitanium"), col=col_dyn),
        create_cylinder("ElevatorCab_Ceiling", 1.80, 1.80, 0.22, 36, pos=(0, 3.05, 0), mat=mats.get("BrushedSilver"), col=col_dyn),
        create_torus("ElevatorCab_GlowRing", 1.56, 0.038, 36, 10, pos=(0, 2.93, 0), rot=(0, 0, 0), mat=mats.get("WarmCoveGlow"), col=col_dyn),
        _create_arc_torus("ElevatorCab_Handrail", 1.62, 0.026, cab_a_start, cab_a_end, arc_segs=32, minor_segs=10, pos=(0, 1.05, 0), mat=mats.get("VintageBrass"), col=col_dyn),
        _create_open_cylinder_wall("ElevatorCab_GlassWall", 1.74, 2.75, cab_a_start, cab_a_end, arc_segs=32, pos=(0, 1.62, 0), mat=mats.get("ElevatorGlass"), col=col_dyn),
    ]
    for s_i in range(4):
        ang = s_i * math.pi * 0.5 + math.pi * 0.25
        cab_parts.append(
            create_cylinder(
                f"ElevatorCab_Strut_{s_i}",
                0.042,
                0.042,
                2.85,
                10,
                pos=(math.cos(ang) * 1.74, 1.62, math.sin(ang) * 1.74),
                mat=mats.get("MirrorChrome"),
                col=col_dyn,
            )
        )
    # Sleek chrome portal jamb posts framing the open North (-Z) cab doorway
    for j_i, j_ang in enumerate((cab_a_start, cab_a_end)):
        cab_parts.append(
            create_cylinder(
                f"ElevatorCab_PortalJamb_{j_i}",
                0.036,
                0.036,
                2.82,
                10,
                pos=(math.cos(j_ang) * 1.74, 1.62, math.sin(j_ang) * 1.74),
                mat=mats.get("MirrorChrome"),
                col=col_dyn,
            )
        )

    for p in cab_parts:
        p.parent = cab_root

    # Shifted to West (-2.02, 24.2, 0) so North (-Z) skybridges & boarding are 100% clear!
    create_box("ElevatorCounterweight", (0.72, 2.1, 0.22), pos=(-2.02, 24.2, 0), rot=(0, math.pi * 0.5, 0), mat=mats.get("SatinSteel"), col=col_dyn)

    step_tread = create_box("EscalatorStepPrototype", (1.06, 0.055, 0.39), pos=(0, 0, 0), mat=mats.get("EscalatorTread"), col=col_dyn, uv_scale=2.2)
    step_riser = create_box("EscalatorStepRiser", (1.04, 0.19, 0.04), pos=(0, -0.10, -0.185), mat=mats.get("DarkAnodized"), col=col_dyn)
    step_riser.parent = step_tread

    return {
        "collection": root_col,
        "bake_groups": {
            "atrium_floor": [atrium_floor_mesh],
            "atrium_mezz": [atrium_mezz_mesh],
            "atrium_structure": [m for m in (atrium_struct_mesh, skylight_blades_mesh, elev_mullions_mesh) if m is not None],
            "atrium_escalators": [atrium_esc_mesh],
        },
        "unbaked_static_uv1": zone_glass_meshes,
        "dynamic_nodes": [
            "ElevatorCab",
            "ElevatorCounterweight",
            "EscalatorStepPrototype",
            "EscalatorStepRiser",
        ],
    }
