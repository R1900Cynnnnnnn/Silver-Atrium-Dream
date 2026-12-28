"""
Builds `hero-couple-drinks.glb` in Blender 4.4 (matching 05-couple-layered-drinks.png!):
  - Anchor_CoupleDreamer & Anchor_CoupleBoyfriend seated at Hero Facet 2 (`pose="barstool"`,
    `hip_y=0.84` + elevated arm/forearm base pitch so elbows & wrists rest ON TOP of Y=1.090m
    pearl-stone bar countertop, with Subdivision Surface levels=2 & pre-dyed RoughLinen fabrics!)
  - Anchor_MangoDrink (`芒果椰米露` / Mango Coconut Dew):
      * Rounded-top, conical-bottom footed milkshake goblet (`MangoGlassShell`, ultra-clear
        `alpha=0.08`, `roughness=0.03`, `coat=1.0`) + grounded chrome/pad coaster base
      * Rich creamy ivory `Mango_CreamCore` + flush inner-wall `Mango_CoconutMilk` (`#FCF9F0`)
        enveloping smooth `subdivisions=2` glossy translucent white tapioca `Mango_SagoPearls`
        with ZERO air gap!
      * 3D organic wave-displaced golden-amber `Mango_PureeSwirl` (`#FFA200`–`#FFC400`),
        velvety cream cap, soft bevelled diced golden mango cubes, sculpted mint leaf & straw
  - Anchor_StrawberryDrink (`草莓气泡饮` / Strawberry Sparkling Drink):
      * Tall slender cylindrical highball glass (`StrawberryGlassShell`, ultra-clear `alpha=0.08`,
        `roughness=0.03`, `coat=1.0`) + grounded chrome/pad coaster base
      * High-subdivision (`subdivisions=2`) wet glossy ruby-crimson macerated strawberry pulp &
        berry chunks at base (`#B80624`)
      * Vertical ruby-to-clear blush RGBA gradient liquid (`alpha ~ 0.24`), 6 crisp faceted
        refractive `IceCubeClear` cubes, realistic sliced red strawberry wedge with white pith
        heart & 5-sepal green leafy calyx perched cleanly on rim, mint leaf, straw, and
        `Anchor_StrawberryBubbles`
"""

import math
import random
import bpy
import bmesh
from mathutils import Vector
from scene_common import (
    w2b,
    ensure_collection,
    create_mesh_object,
    create_box,
    create_cylinder,
    create_lathe,
)
from human_builder import build_articulated_human


def _create_sculpted_mint_leaf(name, pos_three, rot_three, length, mat, col):
    """Creates a realistic curved botanical mint leaf blade with central midrib fold (not a squashed sphere!)."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    stations = [
        (0.00, 0.001,  0.000),
        (0.22, 0.34,   0.045),
        (0.50, 0.44,   0.065),
        (0.76, 0.30,   0.035),
        (1.00, 0.002, -0.040),
    ]
    rows = []
    for f, hw_f, arch_f in stations:
        z = f * length
        hw = hw_f * length
        yc = arch_f * length
        v_left = bm.verts.new(w2b(-hw, yc + hw * 0.16, z))
        v_mid = bm.verts.new(w2b(0.0, yc, z))
        v_right = bm.verts.new(w2b(hw, yc + hw * 0.16, z))
        rows.append((v_left, v_mid, v_right, f))

    for i in range(len(rows) - 1):
        l0, m0, r0, f0 = rows[i]
        l1, m1, r1, f1 = rows[i + 1]
        fa = bm.faces.new((l0, m0, m1, l1))
        fa.loops[0][uv].uv = (0.0, f0)
        fa.loops[1][uv].uv = (0.5, f0)
        fa.loops[2][uv].uv = (0.5, f1)
        fa.loops[3][uv].uv = (0.0, f1)
        fb = bm.faces.new((m0, r0, r1, m1))
        fb.loops[0][uv].uv = (0.5, f0)
        fb.loops[1][uv].uv = (1.0, f0)
        fb.loops[2][uv].uv = (1.0, f1)
        fb.loops[3][uv].uv = (0.5, f1)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return create_mesh_object(name, bm, mat=mat, col=col, pos=pos_three, rot=rot_three, smooth=True)


def _create_grounded_coaster(prefix, radius, mats, col, parent):
    """Brushed silver-chrome rimmed drink coaster with dark soft-AO recessed pad grounding the glass base."""
    c_rim = create_cylinder(f"{prefix}_CoasterRim", radius, radius + 0.002, 0.0032, 32, pos=(0, 0.0016, 0), mat=mats.get("DrinkCoaster"), col=col)
    c_pad = create_cylinder(f"{prefix}_CoasterPad", radius - 0.004, radius - 0.004, 0.0036, 32, pos=(0, 0.0019, 0), mat=mats.get("DrinkCoasterPad"), col=col)
    c_rim.parent = parent
    c_pad.parent = parent


def _get_smooth_alfonso_mango_mat(base_mat):
    """
    Replaces thin painted-line `mango_swirl_albedo.png` on `MangoPureeSwirl` with a packed smooth
    volumetric Alfonso mango puree PNG gradient (#FF9E00 -> #FFC400) so the 3D wavy lobes read as
    rich velvety mango puree rather than striped lines.
    """
    if base_mat is None or not base_mat.use_nodes:
        return base_mat
    img_name = "MangoAlfonsoSmooth.png"
    img = bpy.data.images.get(img_name)
    if img is None:
        import struct, tempfile, zlib, os as _os
        w, h = 128, 256
        rows = []
        for y in range(h):
            # PNG row 0 = top (UV v=1.0), row h-1 = bottom (UV v=0.0)
            v = 1.0 - (y / float(h - 1))
            if v < 0.03:
                t = v / 0.03
                sr = 1.00
                sg = 0.88 * (1.0 - t) + 0.56 * t
                sb = 0.65 * (1.0 - t)
            elif v < 0.45:
                t = (v - 0.03) / 0.42
                sr = 1.00
                sg = 0.56 + 0.08 * t
                sb = 0.00
            else:
                t = (v - 0.45) / 0.55
                sr = 1.00
                sg = 0.64 + 0.09 * t
                sb = 0.00 + 0.02 * t
            row = bytearray([0])
            for x in range(w):
                u = (x / float(w)) * math.pi * 2.0
                mottle = 0.020 * math.sin(u * 2.0 + v * 5.0) + 0.012 * math.cos(u * 3.0 - v * 4.0)
                r8 = max(0, min(255, int(sr * 255)))
                g8 = max(0, min(255, int((sg + mottle) * 255)))
                b8 = max(0, min(255, int(sb * 255)))
                row.extend((r8, g8, b8))
            rows.append(bytes(row))

        raw_data = b"".join(rows)
        comp = zlib.compress(raw_data, level=6)
        def _chunk(tag, data):
            return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        png_bytes = (
            b"\x89PNG\r\n\x1a\n"
            + _chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + _chunk(b"IDAT", comp)
            + _chunk(b"IEND", b"")
        )
        tmp_fd, tmp_path = tempfile.mkstemp(suffix=".png", prefix="mango_alfonso_")
        try:
            with _os.fdopen(tmp_fd, "wb") as f:
                f.write(png_bytes)
            img = bpy.data.images.load(tmp_path)
            img.name = img_name
            img.colorspace_settings.name = "sRGB"
            img.pack()
        finally:
            if _os.path.exists(tmp_path):
                _os.remove(tmp_path)

    nt = base_mat.node_tree
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    for node in nt.nodes:
        if node.type == "TEX_IMAGE":
            node.image = img
    if bsdf:
        bsdf.inputs["Roughness"].default_value = 0.14
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = 0.05
    return base_mat


def _create_3d_wavy_mango_puree(inner_r_fn, y_bot_mean, y_top_mean, segs, mat, col):
    """
    Builds a 3D wave-displaced mango purée crown flush against the inner goblet wall, with thick
    billowing organic 3D purée lobes dipping down into the velvety white coconut-cream layer!
    """
    mat = _get_smooth_alfonso_mango_mat(mat)
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    n_rings = 11
    rings = []

    for ri in range(n_rings):
        vf = ri / float(n_rings - 1)
        ring = []
        for s in range(segs + 1):
            ang = (s / float(segs)) * math.pi * 2.0
            # Broad thick organic mango lobes dipping into coconut cream (matching 05-couple-layered-drinks.png!)
            wave_bot = 0.0155 * math.sin(ang * 3.0 + 0.4) + 0.0075 * math.cos(ang * 2.0 - 0.5) + 0.0035 * math.sin(ang * 4.0 + 1.1)
            wave_top = 0.0022 * math.sin(ang * 2.0 + 1.1)
            yb = y_bot_mean + wave_bot
            yt = y_top_mean + wave_top
            yv = yb + (yt - yb) * (vf ** 0.92)
            rv = max(0.0005, inner_r_fn(yv) - 0.0004)
            v = bm.verts.new((rv * math.cos(ang), rv * math.sin(ang), yv))
            ring.append((v, s / float(segs), vf))
        rings.append(ring)

    # Outer wall flush against inner glass
    for ri in range(n_rings - 1):
        r0 = rings[ri]
        r1 = rings[ri + 1]
        for s in range(segs):
            v00, u00, w00 = r0[s]
            v01, u01, w01 = r0[s + 1]
            v11, u11, w11 = r1[s + 1]
            v10, u10, w10 = r1[s]
            f = bm.faces.new((v00, v01, v11, v10))
            f.loops[0][uv].uv = (u00, w00)
            f.loops[1][uv].uv = (u01, w01)
            f.loops[2][uv].uv = (u11, w11)
            f.loops[3][uv].uv = (u10, w10)

    # Creamy mounded top meniscus surface
    top_center = bm.verts.new((0.0, 0.0, y_top_mean + 0.0025))
    top_ring = rings[-1]
    for s in range(segs):
        v0, u0, _ = top_ring[s]
        v1, u1, _ = top_ring[s + 1]
        f = bm.faces.new((v0, v1, top_center))
        f.loops[0][uv].uv = (u0, 0.96)
        f.loops[1][uv].uv = (u1, 0.96)
        f.loops[2][uv].uv = (0.5, 0.82)

    # Bottom cap
    bot_center = bm.verts.new((0.0, 0.0, y_bot_mean))
    bot_ring = rings[0]
    for s in range(segs):
        v0, u0, _ = bot_ring[s]
        v1, u1, _ = bot_ring[s + 1]
        f = bm.faces.new((v1, v0, bot_center))
        f.loops[0][uv].uv = (u1, 0.04)
        f.loops[1][uv].uv = (u0, 0.04)
        f.loops[2][uv].uv = (0.5, 0.04)

    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return create_mesh_object("Mango_PureeSwirl", bm, mat=mat, col=col, smooth=True)


def _create_sliced_strawberry_wedge_and_calyx(pos_three, rot_three, m_skin, m_wedge, m_calyx, col, parent):
    """
    Creates a realistic heart-tapered sliced red strawberry half/wedge:
      - Outer rounded berry body (`material_index=0`, `StrawberrySkin` vivid ripe crimson #C80828!)
      - Flat sliced inner face (`material_index=1`, `StrawberryWedge` tight white pith heart + crimson flesh!)
      - 5-sepal emerald-green leafy calyx perched cleanly on the highball glass rim.
    """
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")

    stations = [
        (-0.016, 0.0025, 0.0025),
        (-0.009, 0.0100, 0.0080),
        (-0.002, 0.0150, 0.0120),
        ( 0.006, 0.0160, 0.0125),
        ( 0.013, 0.0115, 0.0090),
        ( 0.016, 0.0035, 0.0035),
    ]
    arc_segs = 10
    rings = []
    for yi, rx, rz in stations:
        row = []
        for s in range(arc_segs + 1):
            ang = (s / float(arc_segs)) * math.pi
            lx = math.cos(ang) * rx
            lz = math.sin(ang) * rz
            v = bm.verts.new(w2b(lx, yi, lz))
            row.append((v, 0.5 + 0.46 * math.cos(ang), 0.5 + 0.46 * (yi / 0.016)))
        rings.append((row, yi, rx))

    # Rounded outer vivid crimson strawberry skin (material_index = 0 -> StrawberrySkin!)
    for i in range(len(rings) - 1):
        r0 = rings[i][0]
        r1 = rings[i + 1][0]
        for s in range(arc_segs):
            f = bm.faces.new((r0[s][0], r0[s + 1][0], r1[s + 1][0], r1[s][0]))
            f.material_index = 0
            for lp in f.loops:
                lp[uv].uv = (0.92, 0.50)

    # Flat juicy sliced inner face at Z=0 -> radial UV from center (0.5, 0.5) white pith out to crimson rim (material_index = 1)!
    pith_center = bm.verts.new(w2b(0.0, 0.001, -0.0005))
    rim_loop = [rings[i][0][0][0] for i in range(len(rings))] + [rings[i][0][-1][0] for i in range(len(rings) - 1, -1, -1)]
    for k in range(len(rim_loop)):
        v0 = rim_loop[k]
        v1 = rim_loop[(k + 1) % len(rim_loop)]
        if v0 == v1:
            continue
        try:
            f = bm.faces.new((v1, v0, pith_center))
            f.material_index = 1
            for vi, lp in zip((v1, v0, pith_center), f.loops):
                if vi == pith_center:
                    lp[uv].uv = (0.5, 0.5)
                else:
                    lx = vi.co.x
                    ly = vi.co.z
                    u_c = 0.5 + (lx / 0.0165) * 0.47
                    v_c = 0.5 + ((ly - 0.001) / 0.0165) * 0.47
                    lp[uv].uv = (u_c, v_c)
        except ValueError:
            pass

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    wedge = create_mesh_object("Strawberry_Garnish", bm, mat=[m_skin, m_wedge], col=col, pos=pos_three, rot=rot_three, smooth=True)
    wedge.parent = parent

    # 5-sepal green leafy calyx crown perched atop the strawberry wedge!
    bm_cal = bmesh.new()
    c_top = bm_cal.verts.new(w2b(0.0, 0.0165, 0.004))
    for k in range(5):
        a = -0.15 * math.pi + (k / 4.0) * 1.30 * math.pi
        ca, sa = math.cos(a), math.sin(a)
        v_l = bm_cal.verts.new(w2b(math.cos(a - 0.25) * 0.006, 0.0145, 0.003 + math.sin(a - 0.25) * 0.005))
        v_tip = bm_cal.verts.new(w2b(ca * 0.014, 0.0175, 0.003 + sa * 0.012))
        v_r = bm_cal.verts.new(w2b(math.cos(a + 0.25) * 0.006, 0.0145, 0.003 + math.sin(a + 0.25) * 0.005))
        bm_cal.faces.new((c_top, v_l, v_tip, v_r))
    bmesh.ops.recalc_face_normals(bm_cal, faces=bm_cal.faces)
    calyx = create_mesh_object("Strawberry_Calyx", bm_cal, mat=m_calyx, col=col, pos=pos_three, rot=rot_three, smooth=True)
    calyx.parent = parent


def _build_mango_coconut_sago(pos_three, yaw, mats, col):
    root = bpy.data.objects.new("Anchor_MangoDrink", None)
    root.location = w2b(*pos_three)
    root.rotation_mode = "XYZ"
    root.rotation_euler = (0.0, 0.0, yaw)
    root.scale = (1.14, 1.14, 1.14)
    col.objects.link(root)

    def add_child(obj):
        obj.parent = root
        return obj

    # 0. Grounded Brushed-Chrome / Soft-AO Coaster Base
    _create_grounded_coaster("Mango", 0.050, mats, col, root)

    # 1. Rounded-top, Conical-bottom Footed Milkshake Goblet (matching 05-couple-layered-drinks.png!)
    outer_glass_pts = [
        (0.0005, 0.0035),
        (0.0440, 0.0035),
        (0.0445, 0.0095),
        (0.0190, 0.0180),
        (0.0125, 0.0320),  # sculpted glass stem knop
        (0.0155, 0.0440),
        (0.0220, 0.0560),  # conical lower bowl base
        (0.0315, 0.0900),
        (0.0415, 0.1250),
        (0.0495, 0.1560),
        (0.0520, 0.1740),  # rounded upper belly
        (0.0505, 0.1920),  # subtle tulip rim
        (0.0492, 0.1955),  # crystal rim lip
        (0.0478, 0.1935),  # inner rim return
        (0.0485, 0.1810),
    ]
    add_child(create_lathe("MangoGlassShell", outer_glass_pts, segs=40, mat=mats.get("MangoGlassShell"), col=col, smooth=True))

    # Exact inner glass wall radius function (wall thickness = 2.2mm -> zero air gap!)
    inner_ys = [0.054, 0.090, 0.125, 0.156, 0.174, 0.190]
    inner_rs = [0.0196, 0.0293, 0.0393, 0.0473, 0.0498, 0.0483]

    def inner_r_at_y(yv):
        if yv <= inner_ys[0]:
            return inner_rs[0]
        if yv >= inner_ys[-1]:
            return inner_rs[-1]
        for k in range(len(inner_ys) - 1):
            if inner_ys[k] <= yv <= inner_ys[k + 1]:
                t = (yv - inner_ys[k]) / (inner_ys[k + 1] - inner_ys[k])
                return inner_rs[k] + t * (inner_rs[k + 1] - inner_rs[k])
        return inner_rs[-1]

    # 2a. Snow-White #FFFFFF Rich Cream Core (`r_inner - 0.0068m` in pearl zone so pearls sit PROUD outside it!)
    #     flaring to full `r_inner - 0.0005m` in the upper velvety white coconut cream cap (y = 0.116..0.141)!
    cream_core_prof = [
        (0.0005, 0.056),
        (max(0.006, inner_r_at_y(0.058) - 0.0068), 0.058),
        (max(0.010, inner_r_at_y(0.090) - 0.0068), 0.090),
        (max(0.014, inner_r_at_y(0.110) - 0.0065), 0.110),
        (inner_r_at_y(0.118) - 0.0005, 0.118),
        (inner_r_at_y(0.140) - 0.0005, 0.140),
        (0.0005, 0.141),
    ]
    add_child(create_lathe("Mango_CreamCore", cream_core_prof, segs=32, mat=mats.get("CoconutCreamRich"), col=col))

    # 2b. Thin Translucent Coconut Milk Glaze (`alpha ~ 0.30`) flush to inner glass wall
    coco_flush_prof = [
        (0.0005, 0.0545),
        (inner_r_at_y(0.056), 0.056),
        (inner_r_at_y(0.090), 0.090),
        (inner_r_at_y(0.125), 0.125),
        (inner_r_at_y(0.138), 0.138),
        (0.0005, 0.139),
    ]
    add_child(create_lathe("Mango_CoconutMilk", coco_flush_prof, segs=34, mat=mats.get("CoconutMilk"), col=col))

    # 2c. 136 Smooth `subdivisions=2` Glossy Translucent Tapioca `Mango_SagoPearls` (#D6E0DC contrast)
    #     sitting PROUD at `r_inner - 0.0020m` OUTSIDE `Mango_CreamCore` (`r_inner - 0.0068m`)!
    rng = random.Random(301)
    bm_sago = bmesh.new()
    for p_i in range(136):
        py = rng.uniform(0.056, 0.112)
        pr = rng.uniform(0.0034, 0.0043)
        wall_r = inner_r_at_y(py)
        # Pearl center at wall_r - pr - 0.0003 -> outer edge inside r_inner, inner edge outside CreamCore!
        rr = max(0.0, wall_r - pr - rng.uniform(0.0003, 0.0010))
        ang = (p_i * 2.39996) + rng.uniform(-0.14, 0.14)
        sx, sz = math.cos(ang) * rr, math.sin(ang) * rr
        ret = bmesh.ops.create_icosphere(bm_sago, subdivisions=2, radius=pr)
        offset = w2b(sx, py, sz)
        for v in ret["verts"]:
            v.co += offset
    bmesh.ops.recalc_face_normals(bm_sago, faces=bm_sago.faces)
    add_child(create_mesh_object("Mango_SagoPearls", bm_sago, mat=mats.get("SagoPearl"), col=col, smooth=True))

    # 2d. 3D Organic Wave-Displaced Golden-Amber Mango Purée Crown (#FFA200-#FFC400)
    add_child(_create_3d_wavy_mango_puree(inner_r_at_y, y_bot_mean=0.135, y_top_mean=0.183, segs=36, mat=mats.get("MangoPureeSwirl"), col=col))

    # 2e. Soft Diced Golden Mango Cubes + Sculpted Veined Mint Leaf + Angled Bamboo/Paper Straw
    for c_i, (mx, my, mz, r_y) in enumerate([
        (-0.014, 0.185,  0.011,  0.35),
        ( 0.015, 0.186, -0.006,  1.10),
        ( 0.002, 0.188,  0.016, -0.65),
        (-0.008, 0.184, -0.016,  0.82),
        ( 0.001, 0.189, -0.001,  0.15),
    ]):
        add_child(create_box(f"Mango_Cube_{c_i}", (0.016, 0.013, 0.016), pos=(mx, my, mz), rot=(0.18, r_y, 0.14), mat=mats.get("MangoCube"), col=col, bevel=0.0032))

    add_child(_create_sculpted_mint_leaf("Mango_MintLeaf", (0.012, 0.188, 0.014), (-0.42, 0.55, -0.22), 0.032, mats.get("MintLeaf"), col))
    add_child(create_cylinder("Mango_Straw", 0.0040, 0.0040, 0.185, 12, pos=(0.018, 0.162, -0.009), rot=(0.11, 0.0, -0.14), mat=mats.get("PaperStrawCream"), col=col))
    return root


def _build_strawberry_sparkling(pos_three, yaw, mats, col):
    root = bpy.data.objects.new("Anchor_StrawberryDrink", None)
    root.location = w2b(*pos_three)
    root.rotation_mode = "XYZ"
    root.rotation_euler = (0.0, 0.0, yaw)
    root.scale = (1.14, 1.14, 1.14)
    col.objects.link(root)

    def add_child(obj):
        obj.parent = root
        return obj

    # 0. Grounded Brushed-Chrome / Soft-AO Coaster Base
    _create_grounded_coaster("Strawberry", 0.045, mats, col, root)

    # 1. Tall Slender Cylindrical Highball Glass with Heavy Crystal Sham Base + Rim Lip
    glass_prof = [
        (0.0005, 0.0035),
        (0.0365, 0.0035),
        (0.0368, 0.0180),  # heavy crystal sham base
        (0.0372, 0.0980),
        (0.0376, 0.1880),
        (0.0368, 0.1905),
        (0.0358, 0.1885),
        (0.0358, 0.1780),
    ]
    add_child(create_lathe("StrawberryGlassShell", glass_prof, segs=40, mat=mats.get("StrawberryGlassShell"), col=col, smooth=True))

    # 2. Flush Vertical Ruby-to-Clear Blush RGBA Gradient Sparkling Liquid (y = 0.018 .. 0.172)
    liq_prof = [
        (0.0005, 0.018),
        (0.0352, 0.018),
        (0.0355, 0.098),
        (0.0358, 0.171),
        (0.0005, 0.172),
    ]
    add_child(create_lathe("Strawberry_SparklingSoda", liq_prof, segs=34, mat=mats.get("StrawberryGrad"), col=col))

    # 2b. Rich Dark-Ruby Settled Syrup/Compote Liquid Cylinder (`y = 0.018..0.068`, `#9A051E`, `alpha = 0.90`)
    #     enveloping `Strawberry_Compote` chunks so berries sit in rich ruby compote rather than dry balls!
    syrup_prof = [
        (0.0005, 0.0185),
        (0.0348, 0.0185),
        (0.0350, 0.0660),
        (0.0335, 0.0685),
        (0.0005, 0.0690),
    ]
    add_child(create_lathe("Strawberry_SyrupBase", syrup_prof, segs=32, mat=mats.get("StrawberrySyrupBase"), col=col))

    # 3. High-Subdivision (`subdivisions=2`) Wet Glossy Ruby-Crimson Macerated Strawberry Pulp & Chunks (#880318)
    rng = random.Random(402)
    bm_comp = bmesh.new()
    for c_idx in range(48):
        py = rng.uniform(0.020, 0.062)
        pr = rng.uniform(0.0058, 0.0092)
        max_rr = max(0.0, 0.0346 - pr * 0.72)
        rr = max_rr * (rng.uniform(0.70, 0.99) if c_idx < 34 else rng.random() ** 0.5)
        ang = (c_idx * 2.39996) + rng.uniform(-0.25, 0.25)
        sx, sz = math.cos(ang) * rr, math.sin(ang) * rr
        ret = bmesh.ops.create_icosphere(bm_comp, subdivisions=2, radius=pr)
        offset = w2b(sx, py, sz)
        sx_def, sy_def, sz_def = rng.uniform(0.82, 1.28), rng.uniform(0.75, 1.15), rng.uniform(0.82, 1.24)
        for v in ret["verts"]:
            # Organic crushed berry lobe facets
            v.co.x *= sx_def
            v.co.y *= sz_def
            v.co.z *= sy_def
            v.co += offset
    bmesh.ops.recalc_face_normals(bm_comp, faces=bm_comp.faces)
    add_child(create_mesh_object("Strawberry_Compote", bm_comp, mat=mats.get("StrawberryCompote"), col=col, smooth=True))

    # 4. Five Well-Spaced Faceted Refractive Wet Ice Cubes (clear liquid gaps so soda & bubbles shine through!)
    m_ice = mats.get("IceCubeClear")
    if m_ice and m_ice.use_nodes:
        bsdf_ice = m_ice.node_tree.nodes.get("Principled BSDF")
        if bsdf_ice:
            # Cool translucent wet ice crystal tint instead of chalk-white opaque blocks
            bsdf_ice.inputs["Base Color"].default_value = (0.70, 0.86, 0.96, 1.0)
            bsdf_ice.inputs["Roughness"].default_value = 0.02
            bsdf_ice.inputs["Alpha"].default_value = 0.22
            if "Transmission Weight" in bsdf_ice.inputs:
                bsdf_ice.inputs["Transmission Weight"].default_value = 0.72
            if "Coat Weight" in bsdf_ice.inputs:
                bsdf_ice.inputs["Coat Weight"].default_value = 1.0
    for i_idx, (ix, iy, iz, rx, ry, rz) in enumerate([
        (-0.009, 0.088,  0.007,  0.22,  0.65, -0.18),
        ( 0.010, 0.111, -0.008, -0.26,  0.40,  0.16),
        (-0.009, 0.134, -0.007,  0.20, -0.85,  0.22),
        ( 0.009, 0.155,  0.008, -0.22,  0.55, -0.15),
        (-0.006, 0.172, -0.004,  0.16, -0.35,  0.18),
    ]):
        add_child(create_box(f"Strawberry_IceCube_{i_idx}", (0.019, 0.017, 0.019), pos=(ix, iy, iz), rot=(rx, ry, rz), mat=m_ice, col=col, bevel=0.0038))

    # 5. Vivid Ripe Crimson Sliced Strawberry Wedge (#C80828 + White Pith Heart + Emerald Green Calyx) on rim!
    _create_sliced_strawberry_wedge_and_calyx(
        pos_three=(0.027, 0.178, 0.012),
        rot_three=(0.20, -0.78, -0.30),
        m_skin=mats.get("StrawberrySkin"),
        m_wedge=mats.get("StrawberryWedge"),
        m_calyx=mats.get("StrawberryCalyx"),
        col=col,
        parent=root,
    )
    add_child(_create_sculpted_mint_leaf("Strawberry_MintLeaf", (-0.016, 0.177, 0.010), (-0.38, -0.60, 0.25), 0.028, mats.get("MintLeaf"), col))
    add_child(create_cylinder("Strawberry_Straw", 0.0038, 0.0038, 0.225, 12, pos=(0.015, 0.148, -0.012), rot=(0.10, 0.0, -0.11), mat=mats.get("PaperStrawCream"), col=col))

    bub_anchor = bpy.data.objects.new("Anchor_StrawberryBubbles", None)
    bub_anchor.location = w2b(0.0, 0.032, 0.0)
    col.objects.link(bub_anchor)
    add_child(bub_anchor)
    return root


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


def build_hero_couple_drinks(mats):
    root_col = ensure_collection("HeroCoupleDrinks")

    f_mid_x, f_mid_z = -21.10, 20.55
    f_tx, f_tz = 0.79498, 0.60663
    f_nx, f_nz = 0.60663, -0.79498

    def facet_to_world(t, n, y=0.0):
        return (f_mid_x + f_tx * t + f_nx * n, y, f_mid_z + f_tz * t + f_nz * n)

    dreamer_pos = facet_to_world(-0.46, 0.36, 0.0)
    boyfriend_pos = facet_to_world(0.46, 0.36, 0.0)
    # Turned ~38.5° toward each other behind the drinks (aligned with Hero Facet 2 barstool yaw!)
    dreamer_yaw = math.atan2(f_tx * 0.78 - f_nx * 0.62, f_tz * 0.78 - f_nz * 0.62)
    boyfriend_yaw = math.atan2(-f_tx * 0.78 - f_nx * 0.62, -f_tz * 0.78 - f_nz * 0.62)

    dreamer = build_articulated_human(
        "Anchor_CoupleDreamer",
        col=root_col,
        pos_three=dreamer_pos,
        yaw=dreamer_yaw,
        gender="female",
        pose="barstool",
        top_color=(0.93, 0.91, 0.87),
        bottom_color=(0.74, 0.71, 0.66),
        hair_color=(0.11, 0.08, 0.07),
        skin_color=(0.92, 0.80, 0.72),
        skirt=True,
        height_scale=0.99,
        detail="hero",
        top_tex="linen_dreamer_top.jpg",
        bottom_tex="linen_dreamer_skirt.jpg",
        hair_style="hero_chignon",
        rolled_sleeves=True,
        open_front=True,
    )
    d_tris, d_meshes, d_prims = _count_subtree_stats(dreamer["root"])
    print(f"[hero] Anchor_CoupleDreamer tris={d_tris} (limit<=32000) | meshes={d_meshes} | primitives={d_prims}")
    if d_tris > 32000:
        raise RuntimeError(f"Anchor_CoupleDreamer exceeded 32000 tris: {d_tris}")

    boyfriend = build_articulated_human(
        "Anchor_CoupleBoyfriend",
        col=root_col,
        pos_three=boyfriend_pos,
        yaw=boyfriend_yaw,
        gender="male",
        pose="barstool",
        top_color=(0.78, 0.72, 0.65),
        bottom_color=(0.22, 0.24, 0.27),
        hair_color=(0.10, 0.08, 0.07),
        skin_color=(0.89, 0.76, 0.67),
        skirt=False,
        height_scale=1.04,
        detail="hero",
        top_tex="linen_boyfriend_top.jpg",
        bottom_tex="linen_boyfriend_trousers.jpg",
        hair_style="hero_tousled",
        rolled_sleeves=False,
        open_front=True,
    )
    b_tris, b_meshes, b_prims = _count_subtree_stats(boyfriend["root"])
    print(f"[hero] Anchor_CoupleBoyfriend tris={b_tris} (limit<=32000) | meshes={b_meshes} | primitives={b_prims}")
    if b_tris > 32000:
        raise RuntimeError(f"Anchor_CoupleBoyfriend exceeded 32000 tris: {b_tris}")

    # Signature Layered Drinks resting grounded on Y = 1.090m PearlStone bar countertop
    mango_pos = facet_to_world(-0.145, -0.02, 1.090)
    straw_pos = facet_to_world(0.145, -0.02, 1.090)
    _build_mango_coconut_sago(mango_pos, 0.40, mats, root_col)
    _build_strawberry_sparkling(straw_pos, -0.35, mats, root_col)

    return {
        "collection": root_col,
        "bake_groups": {},
        "unbaked_static_uv1": [],
        "dynamic_nodes": [
            "Anchor_CoupleDreamer",
            "Anchor_CoupleBoyfriend",
            "Anchor_MangoDrink",
            "Anchor_StrawberryDrink",
            "Anchor_StrawberryBubbles",
            "MangoGlassShell",
            "StrawberryGlassShell",
        ],
    }
