"""
Builds `vintage-train.glb` in Blender 4.4:
  - 1F East Museum Vitrine at (22.8, 0, -10.0), plinth 4.65m x 24.4m
  - Recessed ballast trough, 38 steel sleepers, true I-beam rails (Y=0.41m)
  - Frameless low-iron museum glass & chrome cable vitrine barrier
  - Authentic 1938 Budd-Zephyr mirror-polished stainless streamliner (matching 03-polished-vintage-train.png):
      * Stepped aerodynamic locomotive nose: raked split V-cab windscreens (`CabWinFrame` + `CabWinGlass`)
        and conical chrome `HeadlampHousing` + vertical bezel + glowing lens sitting 100% PROUD ON EXTERIOR
        above the sloped shovel-nose bonnet & compound-curved parabolic fluted pilot/cowcatcher!
      * Arched lower-skirt wheel-truck cutouts revealing Commonwealth cast-steel bogies & spoked wheels!
      * True physical arc-length UV parameterization (open loop-UV seam on underbelly -> zero 0.96->0.0 wrap streaks!)
      * Real 16cm-deep recessed rounded parlor window bays cut directly into `TrainHull` (dark walnut interior
        compartment paneling + brass Pullman lamps visible through flush tinted glass — zero window stickers!)
  - Razor-sharp laser-etched roster on West & East flanks (all 12 names, zero white drop-shadow ghosting)
  - Angled museum lectern plaque at (20.12, 1.08, -7.6)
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
)

WIN_ZS = [-6.9, -4.75, -2.6, -0.45, 1.7, 3.85, 6.0]
WIN_HALF_Z = 0.64
WIN_Y_BOT = 2.06
WIN_Y_TOP = 2.68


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


def _make_upright_quad(name, bl, br, tr, tl, mat, col):
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    v0 = bm.verts.new(w2b(*bl))
    v1 = bm.verts.new(w2b(*br))
    v2 = bm.verts.new(w2b(*tr))
    v3 = bm.verts.new(w2b(*tl))
    f = bm.faces.new((v0, v1, v2, v3))
    f.loops[0][uv].uv = (0.0, 0.0)
    f.loops[1][uv].uv = (1.0, 0.0)
    f.loops[2][uv].uv = (1.0, 1.0)
    f.loops[3][uv].uv = (0.0, 1.0)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return create_mesh_object(name, bm, mat=mat, col=col)


def _bogie_cutout_skirt_y(zl):
    """Raises lower skirt from 0.48m up to 1.08m over rear (-5.8) and front (+5.6) bogie wheel trucks."""
    base_y = 0.48
    for zb in (-5.8, 5.6):
        d = abs(zl - zb)
        if d < 1.72:
            # Smooth arched wheel-truck cutout plateau
            t = max(0.0, min(1.0, (1.72 - d) / 0.42))
            arch = t * t * (3.0 - 2.0 * t)
            base_y = max(base_y, 0.48 + 0.60 * arch)
    return base_y


def _build_rounded_window_frame(name, xf, wy, wz, side, hz, hy, mat, col):
    """Builds a smooth stadium-rounded chrome window frame hugging the flank at x = xf."""
    pts = []
    cr = 0.14
    iz = hz - cr
    iy = hy - cr
    corners = [
        (iz, iy, 0.0, math.pi * 0.5),
        (-iz, iy, math.pi * 0.5, math.pi),
        (-iz, -iy, math.pi, math.pi * 1.5),
        (iz, -iy, math.pi * 1.5, math.pi * 2.0),
    ]
    for cz0, cy0, a0, a1 in corners:
        for s in range(5):
            a = a0 + (a1 - a0) * (s / 4.0)
            pts.append((xf + side * 0.015, wy + cy0 + math.sin(a) * cr, wz + cz0 + math.cos(a) * cr))
    pts.append(pts[0])
    return create_tube_along_points(name, pts, radius=0.026, radial_segs=8, mat=mat, col=col, cap_ends=False, steps_per_seg=1)


def _build_streamliner_hull(cx, cy, cz, m_hull, m_walnut, m_dark, col):
    """
    Creates the authentic stepped 1938 Budd-Zephyr monocoque hull:
      - Stepped cab setback at zl = 7.30..8.35 dropping into a low sloped shovel-nose bonnet (y <= 2.16m)
        so CabWinFrame/CabWinGlass and HeadlampHousing sit 100% PROUD ON THE EXTERIOR!
      - Arched lower-skirt cutouts over both bogies (zb = -5.8 and +5.6)
      - Real 16cm-deep recessed parlor window bays cut directly into the hull flanks
      - True physical arc-length UV parameterization with open loop-UV seam along underbelly!
    """
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")

    # Build station list aligned to window bays + bogie arches + stepped locomotive nose!
    z_set = {
        -10.55, -10.35, -9.95, -9.3, -8.4, -7.7,
        6.85, 7.28, 7.58, 7.88, 8.16, 8.38, 8.68, 9.05, 9.45, 9.85, 10.20, 10.46, 10.60,
    }
    for zb in (-5.8, 5.6):
        for off in (-1.75, -1.62, -1.48, -1.32, 0.0, 1.32, 1.48, 1.62, 1.75):
            if -8.4 < zb + off < 7.25:
                z_set.add(round(zb + off, 3))
    for wz in WIN_ZS:
        z_set.add(round(wz - WIN_HALF_Z - 0.08, 3))
        z_set.add(round(wz - WIN_HALF_Z, 3))
        z_set.add(round(wz, 3))
        z_set.add(round(wz + WIN_HALF_Z, 3))
        z_set.add(round(wz + WIN_HALF_Z + 0.08, 3))
    for idx_w in range(len(WIN_ZS) - 1):
        z_set.add(round(0.5 * (WIN_ZS[idx_w] + WIN_ZS[idx_w + 1]), 3))

    z_stations = sorted(z_set)

    rings = []
    z_arc = [0.0]
    for i in range(1, len(z_stations)):
        z_arc.append(z_arc[-1] + abs(z_stations[i] - z_stations[i - 1]))

    for zi, zl in enumerate(z_stations):
        y_skirt = _bogie_cutout_skirt_y(zl)
        nose_prow_v = 0.0

        if zl <= 6.85:
            # Rear observation tail taper or full coach cross-section
            if zl < -9.5:
                t = (-9.5 - zl) / (10.55 - 9.5)
                w_scale = math.sqrt(max(0.16, 1.0 - t * t * 0.72))
                eave_y = 2.94 * (1.0 - 0.06 * (t ** 1.5))
                crown_y = 3.46 * (1.0 - 0.08 * (t ** 1.5))
            else:
                w_scale = 1.0
                eave_y = 2.94
                crown_y = 3.46
            clerestory_bump = 0.13 if -7.8 < zl < 6.5 else 0.0
        elif zl <= 7.30:
            # Smooth transition approaching cab brow
            t = (zl - 6.85) / 0.45
            w_scale = 1.0 - 0.04 * t
            eave_y = 2.94 - 0.08 * t
            crown_y = 3.46 - 0.12 * t
            clerestory_bump = 0.13 * (1.0 - t)
        elif zl <= 8.38:
            # STEPPED UPPER CAB SETBACK! Drops steeply from cab brow (3.34m) down to sloped bonnet (2.14m)
            # with subtle V-rake so split V-cab windscreens sit 100% proud on the exterior!
            t = (zl - 7.30) / (8.38 - 7.30)
            s_curve = t * t * (3.0 - 2.0 * t)
            w_scale = 0.96 - 0.14 * (t ** 1.3)
            eave_y = 2.86 - 0.80 * s_curve    # 2.86 -> 2.06
            crown_y = 3.34 - 1.20 * s_curve   # 3.34 -> 2.14 (bonnet deck!)
            clerestory_bump = 0.0
            nose_prow_v = 0.24 * math.sin(t * math.pi)
        else:
            # SLOPED SHOVEL-NOSE BONNET & PARABOLIC LOWER PROW (zl in 8.38 .. 10.60)
            # Keeps bonnet crown <= 2.14m so HeadlampHousing (y~2.40m) sits 100% proud on top!
            t = (zl - 8.38) / (10.60 - 8.38)
            w_scale = math.sqrt(max(0.02, (0.82 ** 2) * (1.0 - (t ** 1.85) * 0.975)))
            eave_y = 2.06 - 0.56 * (t ** 1.5)
            crown_y = 2.14 - 0.62 * (t ** 1.55)
            y_skirt = 0.48 - 0.16 * math.sin(min(1.0, t * 1.2) * math.pi * 0.5)
            clerestory_bump = 0.0
            nose_prow_v = 0.32 * (1.0 - 0.5 * t)

        half_w = 1.47 * w_scale

        # Build explicit cross-section stations from bottom-center underbelly -> right flank -> crown -> left flank -> underbelly
        # Guard loops around WIN_Y_BOT / WIN_Y_TOP isolate window cutouts from the smooth mirror-chrome flanks!
        if eave_y >= 2.76:
            flank_ys = [
                y_skirt,
                max(y_skirt + 0.10, 1.18),
                1.46,
                1.74,
                WIN_Y_BOT - 0.07,
                WIN_Y_BOT,
                2.37,
                WIN_Y_TOP,
                WIN_Y_TOP + 0.07,
                eave_y,
            ]
        else:
            flank_ys = [y_skirt + (eave_y - y_skirt) * (k / 9.0) for k in range(10)]

        def flank_x(y_val):
            f = (y_val - 0.48) / max(0.3, eave_y - 0.48)
            f = max(0.0, min(1.0, f))
            return half_w * (0.97 + 0.035 * math.sin(f * math.pi) - 0.045 * (f * f))

        pts_xyz = []
        # 0: Bottom-center underbelly start (UV seam v=0.0)
        pts_xyz.append((0.0, y_skirt - 0.08, zl))
        pts_xyz.append((half_w * 0.70, y_skirt - 0.05, zl))

        # Right flank (bottom -> eave) — parabolic 1 - (x/w)^2 prow offset has zero slope at x=0 (NO center crease!)
        for yv in flank_ys:
            xv = flank_x(yv)
            u_x = min(1.0, abs(xv) / max(0.05, half_w))
            zv = zl + nose_prow_v * (1.0 - u_x * u_x)
            pts_xyz.append((xv, yv, zv))

        # Roof arch (right eave -> crown -> left eave)
        roof_steps = 12
        for k in range(1, roof_steps):
            f = k / float(roof_steps)
            ang = f * math.pi
            xv = half_w * 0.925 * math.cos(ang)
            yv = eave_y + (crown_y - eave_y) * math.sin(ang)
            if clerestory_bump > 0.0 and abs(f - 0.5) < 0.22:
                yv += clerestory_bump * math.cos(((f - 0.5) / 0.22) * math.pi * 0.5)
            u_x = min(1.0, abs(xv) / max(0.05, half_w))
            zv = zl + nose_prow_v * (1.0 - u_x * u_x)
            pts_xyz.append((xv, yv, zv))

        # Left flank (eave -> bottom)
        for yv in reversed(flank_ys):
            xv = -flank_x(yv)
            u_x = min(1.0, abs(xv) / max(0.05, half_w))
            zv = zl + nose_prow_v * (1.0 - u_x * u_x)
            pts_xyz.append((xv, yv, zv))

        pts_xyz.append((-half_w * 0.70, y_skirt - 0.05, zl))

        # Compute true physical cross-section perimeter arc-length including closing segment back to pt[0]!
        m_pts = len(pts_xyz)
        perim_s = [0.0]
        for j in range(m_pts):
            p0 = pts_xyz[j]
            p1 = pts_xyz[(j + 1) % m_pts]
            ds = math.sqrt((p1[0] - p0[0]) ** 2 + (p1[1] - p0[1]) ** 2 + (p1[2] - p0[2]) ** 2)
            perim_s.append(perim_s[-1] + ds)

        u_val = z_arc[zi] / 4.6
        bverts = [bm.verts.new(w2b(cx + px, cy + py, cz + pz)) for (px, py, pz) in pts_xyz]
        rings.append((bverts, u_val, perim_s, zl))

    # Connect rings with TRUE non-wrapping loop UVs (face m_pts-1 uses perim_s[m_pts], NEVER 0.0!)
    window_faces = []
    for i in range(len(rings) - 1):
        v0_list, u0, s0_list, zl0 = rings[i]
        v1_list, u1, s1_list, zl1 = rings[i + 1]
        z_mid = 0.5 * (zl0 + zl1)
        in_win_z = any(abs(z_mid - wz) < (WIN_HALF_Z - 0.02) for wz in WIN_ZS)
        m_pts = len(v0_list)

        for j in range(m_pts):
            j1 = (j + 1) % m_pts
            f = bm.faces.new((v0_list[j], v0_list[j1], v1_list[j1], v1_list[j]))
            f.material_index = 0
            f.loops[0][uv].uv = (u0, s0_list[j] / 4.6)
            f.loops[1][uv].uv = (u0, s0_list[j + 1] / 4.6)
            f.loops[2][uv].uv = (u1, s1_list[j + 1] / 4.6)
            f.loops[3][uv].uv = (u1, s1_list[j] / 4.6)

            if in_win_z:
                fc = f.calc_center_median()
                # Convert Blender Z-up back to local Three Y & X check
                y_loc = fc.z - cy
                x_loc = fc.x - cx
                if (WIN_Y_BOT + 0.02) < y_loc < (WIN_Y_TOP - 0.02) and abs(x_loc) > 1.20:
                    window_faces.append(f)

    # Cap tail & nose tip cleanly
    for cap_verts, flip in [(rings[0][0], True), (rings[-1][0], False)]:
        verts_seq = list(reversed(cap_verts)) if flip else list(cap_verts)
        f_cap = bm.faces.new(verts_seq)
        f_cap.material_index = 0
        for lp in f_cap.loops:
            co = lp.vert.co
            lp[uv].uv = ((co.x - cx) * 0.25 + 0.5, (co.z - cy) * 0.25)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    # Carve REAL 16cm-deep recessed parlor window bays directly into TrainHull!
    if window_faces:
        res = bmesh.ops.extrude_discrete_faces(bm, faces=window_faces)
        for ef in res["faces"]:
            fc = ef.calc_center_median()
            side_s = 1.0 if (fc.x - cx) > 0 else -1.0
            # Push inner compartment wall 0.16m inward toward coach centerline
            for v in ef.verts:
                v.co.x -= side_s * 0.16
            # Assign material_index = 1 (rich dark WalnutWood observation compartment wall!)
            ef.material_index = 1
            for lp in ef.loops:
                lp[uv].uv = ((lp.vert.co.y + cz) * 0.6, (lp.vert.co.z - cy) * 0.6)
            # Assign material_index = 2 (DarkAnodized window reveal jambs) to the 4 extruded side-wall faces
            for edge in ef.edges:
                for lf in edge.link_faces:
                    if lf != ef and lf.material_index == 0:
                        lf_c = lf.calc_center_median()
                        if abs(lf_c.x - cx) < 1.43:
                            lf.material_index = 2

    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bmesh.ops.dissolve_degenerate(bm, dist=1e-4, edges=bm.edges)
    ngons = [f for f in bm.faces if len(f.verts) > 4]
    if ngons:
        bmesh.ops.triangulate(bm, faces=ngons)
    thin = [f for f in bm.faces if f.calc_area() < 1e-9]
    if thin:
        bmesh.ops.delete(bm, geom=thin, context="FACES")
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    # Mark sharp on >42 deg creases AND along window recess boundaries so 90° jambs NEVER warp outer chrome flanks!
    sharp_thresh = math.radians(42.0)
    for e in bm.edges:
        if len(e.link_faces) == 2:
            f0, f1 = e.link_faces[0], e.link_faces[1]
            ang = f0.normal.angle(f1.normal, 0.0)
            cross_mat = (f0.material_index != f1.material_index)
            e.smooth = (ang < sharp_thresh) and (not cross_mat)
        else:
            e.smooth = True

    hull_obj = create_mesh_object("TrainHull", bm, mat=[m_hull, m_walnut, m_dark], col=col, smooth=True)

    # Split sharp edges physically via EDGE_SPLIT before WEIGHTED_NORMAL so outer mirror-polished
    # flanks have 100% pure curvature normals without window-bevel or bogie-skirt reflection pinching!
    bpy.ops.object.select_all(action="DESELECT")
    hull_obj.select_set(True)
    bpy.context.view_layer.objects.active = hull_obj
    es = hull_obj.modifiers.new("EdgeSplit", "EDGE_SPLIT")
    es.use_edge_angle = True
    es.split_angle = sharp_thresh
    es.use_edge_sharp = True
    bpy.ops.object.modifier_apply(modifier=es.name)

    wn = hull_obj.modifiers.new("WeightedNormal", "WEIGHTED_NORMAL")
    wn.mode = "FACE_AREA"
    wn.weight = 100
    wn.keep_sharp = True
    bpy.ops.object.modifier_apply(modifier=wn.name)
    bpy.ops.object.select_all(action="DESELECT")
    return hull_obj


def build_vintage_train(mats):
    root_col = ensure_collection("VintageTrain")
    col_static = ensure_collection("TrainStatic", root_col)
    col_glass = ensure_collection("TrainGlass", root_col)

    cx, cy_base, cz = 22.8, 0.0, -10.0
    plinth_h = 0.26
    rail_h = 0.15
    wheel_y = plinth_h + rail_h  # 0.41m

    static_objs = []
    glass_objs = []

    # -----------------------------------------------------------------------
    # 1. Museum Silver-Terrazzo Plinth, Sleepers, Steel I-Rails & Low-Iron Vitrine
    # -----------------------------------------------------------------------
    plinth_w, plinth_l = 4.65, 24.4
    static_objs.append(create_box("TrainPlinth", (plinth_w, plinth_h, plinth_l), pos=(cx, plinth_h * 0.5, cz), mat=mats.get("TerrazzoFloor"), col=col_static, uv_scale=0.2))
    static_objs.append(create_box("TrainPlinthCurb", (plinth_w + 0.08, 0.06, plinth_l + 0.08), pos=(cx, plinth_h - 0.03, cz), mat=mats.get("SatinSteel"), col=col_static))
    static_objs.append(create_box("TrainBallastTrough", (2.15, 0.03, plinth_l - 1.4), pos=(cx, plinth_h + 0.005, cz), mat=mats.get("HandrailBlack"), col=col_static))

    for i in range(38):
        tz = cz - 10.9 + (21.8 * i / 37.0)
        static_objs.append(create_box("TrainSleeper", (2.02, 0.055, 0.21), pos=(cx, plinth_h + 0.032, tz), mat=mats.get("BogieSteel"), col=col_static))

    rail_len = plinth_l - 1.5
    for side in (-1, 1):
        rx = cx + side * 0.7175
        static_objs.append(create_box("TrainRailFoot", (0.14, 0.025, rail_len), pos=(rx, plinth_h + 0.022, cz), mat=mats.get("PolishedRail"), col=col_static))
        static_objs.append(create_box("TrainRailWeb", (0.044, 0.09, rail_len), pos=(rx, plinth_h + 0.075, cz), mat=mats.get("PolishedRail"), col=col_static))
        static_objs.append(create_box("TrainRailHead", (0.084, 0.035, rail_len), pos=(rx, plinth_h + 0.135, cz), mat=mats.get("PolishedRail"), col=col_static))

    vh_x = plinth_w * 0.5 - 0.12
    vh_z = plinth_l * 0.5 - 0.12
    for i in range(9):
        pz = cz - vh_z + (2.0 * vh_z * i / 8.0)
        for side in (-1, 1):
            static_objs.append(create_cylinder("VitrinePost", 0.022, 0.028, 0.96, 12, pos=(cx + side * vh_x, plinth_h + 0.48, pz), mat=mats.get("MirrorChrome"), col=col_static))
    for end_s in (-1, 1):
        static_objs.append(create_cylinder("VitrineEndPost", 0.022, 0.028, 0.96, 12, pos=(cx, plinth_h + 0.48, cz + end_s * vh_z), mat=mats.get("MirrorChrome"), col=col_static))

    for side in (-1, 1):
        glass_objs.append(create_box("VitrineGlassSide", (0.016, 0.86, vh_z * 2 - 0.08), pos=(cx + side * vh_x, plinth_h + 0.46, cz), mat=mats.get("VitrineGlass"), col=col_glass))
        static_objs.append(create_cylinder("VitrineCableSide", 0.010, 0.010, vh_z * 2, 8, pos=(cx + side * vh_x, plinth_h + 0.92, cz), rot=(math.pi * 0.5, 0, 0), mat=mats.get("MirrorChrome"), col=col_static))
    for end_s in (-1, 1):
        glass_objs.append(create_box("VitrineGlassEnd", (vh_x * 2 - 0.08, 0.86, 0.016), pos=(cx, plinth_h + 0.46, cz + end_s * vh_z), mat=mats.get("VitrineGlass"), col=col_glass))
        static_objs.append(create_cylinder("VitrineCableEnd", 0.010, 0.010, vh_x * 2, 8, pos=(cx, plinth_h + 0.92, cz + end_s * vh_z), rot=(0, 0, math.pi * 0.5), mat=mats.get("MirrorChrome"), col=col_static))

    # -----------------------------------------------------------------------
    # 2. Stepped 1938 Budd-Zephyr Monocoque Hull (kept separate to preserve WEIGHTED_NORMAL!)
    # -----------------------------------------------------------------------
    train_hull_obj = _build_streamliner_hull(
        cx,
        wheel_y,
        cz,
        mats.get("TrainMirrorRivets"),
        mats.get("WalnutWood"),
        mats.get("DarkAnodized"),
        col_static,
    )

    # Corrugated fluting ribs: upper waist/eave run full coach length; lower skirt ribs stop cleanly at bogie wheel arches!
    for side in (-1, 1):
        xf = cx + side * 1.462
        for ry in (1.98, 2.04, 2.86):
            static_objs.append(create_box("TrainBeltRib", (0.035, 0.028, 16.0), pos=(xf, wheel_y + ry, cz - 1.2), mat=mats.get("MirrorChrome"), col=col_static))
        # Lower skirt fluting split into 3 clean spans outside bogie wheel cutouts (-9.2..-7.55, -4.05..+3.85, +7.30..+8.30)
        for z_a, z_b in [(-9.2, -7.55), (-4.05, 3.85)]:
            z_len = z_b - z_a
            z_mid = cz + 0.5 * (z_a + z_b)
            for ry in (0.64, 0.78, 0.92):
                static_objs.append(create_box("TrainSkirtFlute", (0.032, 0.026, z_len), pos=(xf, wheel_y + ry, z_mid), mat=mats.get("MirrorChrome"), col=col_static))

    # Detailed Commonwealth Cast-Steel Bogies & Spoked Locomotive Wheels (visible through arched cutouts!)
    for zb in (-5.8, 5.6):
        bz = cz + zb
        for side in (-1, 1):
            bx = cx + side * 0.95
            static_objs.append(create_box("BogieEqualizerBeam", (0.12, 0.24, 2.82), pos=(bx, wheel_y + 0.48, bz), mat=mats.get("BogieSteel"), col=col_static, bevel=0.02))
            for sp_off in (-0.36, 0.36):
                static_objs.append(create_cylinder("BogieCoilSpring", 0.10, 0.10, 0.28, 12, pos=(bx, wheel_y + 0.42, bz + sp_off), mat=mats.get("SatinSteel"), col=col_static))
            static_objs.append(create_box("BogieBrakeCyl", (0.16, 0.16, 0.34), pos=(bx + side * 0.04, wheel_y + 0.62, bz), mat=mats.get("MirrorChrome"), col=col_static))
        static_objs.append(create_box("BogieBolster", (1.98, 0.22, 0.48), pos=(cx, wheel_y + 0.46, bz), mat=mats.get("BogieSteel"), col=col_static))

        for ax_z in (-0.98, 0.98):
            wz_ax = bz + ax_z
            static_objs.append(create_cylinder("BogieAxle", 0.072, 0.072, 1.94, 12, pos=(cx, wheel_y + 0.43, wz_ax), rot=(0, 0, math.pi * 0.5), mat=mats.get("BogieSteel"), col=col_static))
            for ws in (-1, 1):
                wx = cx + ws * 0.72
                # Polished outer steel tire rim + recessed web + 10 cast spokes + journal bearing box
                static_objs.append(create_torus("WheelTireRim", 0.39, 0.042, 28, 10, pos=(wx, wheel_y + 0.43, wz_ax), rot=(0, 0, math.pi * 0.5), mat=mats.get("PolishedRail"), col=col_static))
                static_objs.append(create_cylinder("WheelWeb", 0.35, 0.35, 0.05, 24, pos=(wx, wheel_y + 0.43, wz_ax), rot=(0, 0, math.pi * 0.5), mat=mats.get("BogieSteel"), col=col_static))
                static_objs.append(create_cylinder("WheelHub", 0.14, 0.14, 0.16, 16, pos=(wx + ws * 0.04, wheel_y + 0.43, wz_ax), rot=(0, 0, math.pi * 0.5), mat=mats.get("SatinSteel"), col=col_static))
                static_objs.append(create_box("JournalBox", (0.16, 0.20, 0.22), pos=(cx + ws * 0.97, wheel_y + 0.43, wz_ax), mat=mats.get("BogieSteel"), col=col_static, bevel=0.02))
                for sp_i in range(10):
                    sa = (sp_i / 10.0) * math.pi * 2.0
                    sy = wheel_y + 0.43 + math.sin(sa) * 0.24
                    sz = wz_ax + math.cos(sa) * 0.24
                    static_objs.append(create_box("WheelSpoke", (0.07, 0.032, 0.22), pos=(wx + ws * 0.02, sy, sz), rot=(-sa, 0, 0), mat=mats.get("SatinSteel"), col=col_static))

    for tx, tz, rad, ln in [(-0.62, -0.4, 0.23, 2.2), (-0.62, 1.9, 0.20, 1.7), (0.60, 0.6, 0.23, 2.4)]:
        static_objs.append(create_cylinder("UnderbellyTank", rad, rad, ln, 16, pos=(cx + tx, wheel_y + 0.58, cz + tz), rot=(math.pi * 0.5, 0, 0), mat=mats.get("BogieSteel"), col=col_static))

    # -----------------------------------------------------------------------
    # 3. PROUD Exterior Cab V-Windscreens, Conical Chrome Headlamp, Nose Grille & Fluted Pilot
    # -----------------------------------------------------------------------
    # Twin Raked Split V-Cab Windscreens sitting PROUD on the stepped cab setback (zl ~ 7.75..8.18, y ~ 2.68)!
    for side in (-1, 1):
        wx = cx + side * 0.45
        wy = wheel_y + 2.70
        wz = cz + 7.98
        pitch_cab = -0.62  # matches raked cab setback slope
        yaw_cab = side * 0.34
        static_objs.append(create_box("CabWinFrame", (0.76, 0.44, 0.14), pos=(wx, wy, wz), rot=(pitch_cab, yaw_cab, 0), mat=mats.get("MirrorChrome"), col=col_static, bevel=0.025))
        static_objs.append(create_box("CabWinRecess", (0.66, 0.35, 0.12), pos=(wx, wy, wz + 0.015), rot=(pitch_cab, yaw_cab, 0), mat=mats.get("DarkAnodized"), col=col_static))
        glass_objs.append(create_box("CabWinGlass", (0.66, 0.35, 0.02), pos=(wx, wy + 0.03, wz + 0.075), rot=(pitch_cab, yaw_cab, 0), mat=mats.get("TrainWindowGlass"), col=col_glass))

    # Center cab windshield divider post + twin chrome air-horns on cab roof brow
    static_objs.append(create_box("CabCenterPost", (0.08, 0.46, 0.14), pos=(cx, wheel_y + 2.72, cz + 8.10), rot=(-0.62, 0, 0), mat=mats.get("MirrorChrome"), col=col_static, bevel=0.015))
    for hs in (-0.18, 0.18):
        static_objs.append(create_cylinder("CabAirHorn", 0.045, 0.022, 0.38, 12, pos=(cx + hs, wheel_y + 3.42, cz + 7.10), rot=(math.pi * 0.5, 0, 0), mat=mats.get("MirrorChrome"), col=col_static))

    # Conical Teardrop Chrome Headlamp Housing perched 100% PROUD atop the sloped bonnet (zl = 8.10..8.92, y = 2.40)!
    hl_y, hl_z = wheel_y + 2.40, cz + 8.86
    static_objs.append(create_cylinder("HeadlampHousing", 0.23, 0.15, 0.88, 28, pos=(cx, hl_y - 0.02, hl_z - 0.42), rot=(math.pi * 0.47, 0, 0), mat=mats.get("MirrorChrome"), col=col_static))
    # Vertical XY-plane headlamp bezel & brass trim ring (rot=(pi/2, 0, 0) faces +Z!)
    static_objs.append(create_torus("HeadlampBezel", 0.225, 0.038, 28, 12, pos=(cx, hl_y, hl_z + 0.02), rot=(math.pi * 0.5, 0, 0), mat=mats.get("MirrorChrome"), col=col_static))
    static_objs.append(create_torus("HeadlampBrassRing", 0.188, 0.016, 24, 10, pos=(cx, hl_y, hl_z + 0.04), rot=(math.pi * 0.5, 0, 0), mat=mats.get("VintageBrass"), col=col_static))
    static_objs.append(create_cylinder("HeadlampLens", 0.182, 0.182, 0.03, 24, pos=(cx, hl_y, hl_z + 0.045), rot=(math.pi * 0.5, 0, 0), mat=mats.get("HeadlampGlow"), col=col_static))

    # Iconic Budd Zephyr Wraparound Upper Prow Grille Slots & Chrome Muntins (matching 03-polished-vintage-train.png!)
    for row_i, gy_off in enumerate((1.54, 1.72, 1.90)):
        gy = wheel_y + gy_off
        gz_base = 9.65 - row_i * 0.22
        w_span = 0.88 - row_i * 0.08
        arc_pts = [
            (cx - w_span, gy, cz + gz_base - 0.52),
            (cx - w_span * 0.5, gy, cz + gz_base - 0.14),
            (cx, gy, cz + gz_base + 0.04),
            (cx + w_span * 0.5, gy, cz + gz_base - 0.14),
            (cx + w_span, gy, cz + gz_base - 0.52),
        ]
        static_objs.append(create_tube_along_points("NoseGrilleBar", arc_pts, 0.022, radial_segs=8, mat=mats.get("MirrorChrome"), col=col_static))

    # Wraparound Stainless Nose Belt Molding Band (y = wheel_y + 1.24..1.38)
    for b_i, by_off in enumerate((1.22, 1.30, 1.38)):
        by = wheel_y + by_off
        belt_pts = [
            (cx - 1.32, by, cz + 8.35),
            (cx - 0.92, by, cz + 9.45),
            (cx, by, cz + 10.12),
            (cx + 0.92, by, cz + 9.45),
            (cx + 1.32, by, cz + 8.35),
        ]
        static_objs.append(create_tube_along_points("NoseBeltBand", belt_pts, 0.024, radial_segs=8, mat=mats.get("MirrorChrome"), col=col_static))

    # Compound-Curved Parabolic Fluted Lower Pilot / Cowcatcher (matching 03-polished-vintage-train.png!)
    for rib_i in range(-6, 7):
        frac = rib_i / 6.0
        rx_top = cx + frac * 1.05
        rx_bot = cx + frac * 1.18
        z_top = cz + 10.05 - (frac * frac) * 0.68
        z_bot = cz + 10.64 - (frac * frac) * 0.82
        pilot_rib_pts = [
            (rx_top, wheel_y + 1.18, z_top),
            (0.5 * (rx_top + rx_bot), wheel_y + 0.64, 0.5 * (z_top + z_bot) + 0.06),
            (rx_bot, wheel_y + 0.14, z_bot),
        ]
        static_objs.append(create_tube_along_points("PilotVerticalFlute", pilot_rib_pts, 0.024, radial_segs=8, mat=mats.get("MirrorChrome"), col=col_static))

    # Pilot lower curved apron lip + Rear Coupler & Drumhead
    pilot_lip_pts = [
        (cx - 1.22, wheel_y + 0.14, cz + 9.78),
        (cx - 0.68, wheel_y + 0.14, cz + 10.42),
        (cx, wheel_y + 0.14, cz + 10.66),
        (cx + 0.68, wheel_y + 0.14, cz + 10.42),
        (cx + 1.22, wheel_y + 0.14, cz + 9.78),
    ]
    static_objs.append(create_tube_along_points("PilotApronLip", pilot_lip_pts, 0.036, radial_segs=10, mat=mats.get("MirrorChrome"), col=col_static))

    static_objs.append(create_box("RearCouplerShank", (0.22, 0.18, 0.52), pos=(cx, wheel_y + 0.62, cz - 10.45), mat=mats.get("BogieSteel"), col=col_static))
    static_objs.append(create_box("RearCouplerKnuckle", (0.34, 0.28, 0.26), pos=(cx - 0.03, wheel_y + 0.62, cz - 10.71), mat=mats.get("BogieSteel"), col=col_static))
    static_objs.append(create_cylinder("RearTailDrum", 0.38, 0.38, 0.09, 24, pos=(cx, wheel_y + 1.72, cz - 10.52), rot=(math.pi * 0.5, 0, 0), mat=mats.get("MirrorChrome"), col=col_static))
    static_objs.append(create_cylinder("RearTailEmblem", 0.32, 0.32, 0.02, 24, pos=(cx, wheel_y + 1.72, cz - 10.57), rot=(math.pi * 0.5, 0, 0), mat=mats.get("WarmCoveGlow"), col=col_static))

    # -----------------------------------------------------------------------
    # 4. Rounded Parlor Window Frames, Recessed Pullman Brass Lamps & Flush Window Glass
    # -----------------------------------------------------------------------
    wy_win = wheel_y + 0.5 * (WIN_Y_BOT + WIN_Y_TOP)  # wheel_y + 2.37
    for side in (-1, 1):
        xf_outer = cx + side * 1.448
        xf_recess = cx + side * 1.335  # Inside the 16cm recessed walnut compartment bay!
        for wz_off in WIN_ZS:
            wz = cz + wz_off
            # Rounded stadium chrome frame hugging the recessed opening
            static_objs.append(_build_rounded_window_frame("WinRoundedFrame", xf_outer, wy_win, wz, side, WIN_HALF_Z, 0.30, mats.get("MirrorChrome"), col_static))
            # Miniature brass Pullman table lamp & warm table ledge INSIDE the 16cm walnut recess!
            static_objs.append(create_box("WinTableLedge", (0.12, 0.03, 0.42), pos=(xf_recess, wy_win - 0.27, wz + 0.24), mat=mats.get("WalnutWood"), col=col_static))
            static_objs.append(create_cylinder("WinLampStem", 0.014, 0.028, 0.15, 10, pos=(xf_recess, wy_win - 0.19, wz + 0.24), mat=mats.get("VintageBrass"), col=col_static))
            static_objs.append(create_cylinder("WinLampShade", 0.028, 0.088, 0.09, 12, pos=(xf_recess, wy_win - 0.09, wz + 0.24), mat=mats.get("HeadlampGlow"), col=col_static))
            # Flush tinted observation glass pane across outer aperture
            glass_objs.append(create_box("WinGlassPane", (0.014, 0.58, 1.24), pos=(xf_outer - side * 0.01, wy_win, wz), mat=mats.get("TrainWindowGlass"), col=col_glass))

            if abs(wz_off) < 5.5:
                static_objs.append(create_box("ClerestoryTransom", (0.035, 0.14, 1.02), pos=(cx + side * 0.66, wheel_y + 3.30, wz), mat=mats.get("HeadlampGlow"), col=col_static))

    # -----------------------------------------------------------------------
    # 5. Razor-Sharp Engraved Roster (West & East Flanks) & Angled Museum Lectern Plaque
    # -----------------------------------------------------------------------
    roster_zc = -10.45
    roster_yc = 1.78
    roster_hw = 2.65  # 5.30m wide
    roster_hh = 0.46  # 0.92m tall (fits cleanly between lower skirt ribs & recessed parlor windows!)
    rx_west = cx - 1.488  # 21.312m
    rx_east = cx + 1.488

    static_objs.append(create_box("TrainRosterBackingW", (0.022, roster_hh * 2 + 0.04, roster_hw * 2 + 0.04), pos=(rx_west + 0.014, roster_yc, roster_zc), mat=mats.get("MirrorChrome"), col=col_static))
    static_objs.append(
        _make_upright_quad(
            "TrainEngravedRoster_West",
            bl=(rx_west, roster_yc - roster_hh, roster_zc - roster_hw),
            br=(rx_west, roster_yc - roster_hh, roster_zc + roster_hw),
            tr=(rx_west, roster_yc + roster_hh, roster_zc + roster_hw),
            tl=(rx_west, roster_yc + roster_hh, roster_zc - roster_hw),
            mat=mats.get("TrainEngravedRoster"),
            col=col_static,
        )
    )

    static_objs.append(create_box("TrainRosterBackingE", (0.022, roster_hh * 2 + 0.04, roster_hw * 2 + 0.04), pos=(rx_east - 0.014, roster_yc, roster_zc), mat=mats.get("MirrorChrome"), col=col_static))
    static_objs.append(
        _make_upright_quad(
            "TrainEngravedRoster_East",
            bl=(rx_east, roster_yc - roster_hh, roster_zc + roster_hw),
            br=(rx_east, roster_yc - roster_hh, roster_zc - roster_hw),
            tr=(rx_east, roster_yc + roster_hh, roster_zc - roster_hw),
            tl=(rx_east, roster_yc + roster_hh, roster_zc + roster_hw),
            mat=mats.get("TrainEngravedRoster"),
            col=col_static,
        )
    )

    # Angled Museum Lectern Plaque at (20.12, 1.08, -7.6)
    px, pz = 20.12, -7.6
    static_objs.append(create_box("LecternBase", (0.48, 0.04, 0.68), pos=(px, 0.02, pz), mat=mats.get("DarkAnodized"), col=col_static))
    static_objs.append(create_cylinder("LecternPillar", 0.045, 0.055, 1.02, 14, pos=(px, 0.53, pz), mat=mats.get("DarkAnodized"), col=col_static))
    tilt = math.radians(38.0)
    static_objs.append(create_box("LecternTray", (0.04, 0.58, 0.64), pos=(px, 1.08, pz), rot=(0, 0, -tilt), mat=mats.get("DarkAnodized"), col=col_static))
    dx_t = math.sin(tilt) * 0.27
    dy_t = math.cos(tilt) * 0.27
    n_off_x = -math.cos(tilt) * 0.026
    n_off_y = math.sin(tilt) * 0.026
    static_objs.append(
        _make_upright_quad(
            "TrainMuseumPlaque_Face",
            bl=(px - dx_t + n_off_x, 1.08 - dy_t + n_off_y, pz - 0.30),
            br=(px - dx_t + n_off_x, 1.08 - dy_t + n_off_y, pz + 0.30),
            tr=(px + dx_t + n_off_x, 1.08 + dy_t + n_off_y, pz + 0.30),
            tl=(px + dx_t + n_off_x, 1.08 + dy_t + n_off_y, pz - 0.30),
            mat=mats.get("TrainMuseumPlaque"),
            col=col_static,
        )
    )

    train_static_mesh = _join_objs(static_objs, "VintageTrain_Static", col_static)
    train_glass_mesh = _join_objs(glass_objs, "VintageTrain_Glass", col_glass)

    return {
        "collection": root_col,
        "bake_groups": {
            "vintage_train": [train_hull_obj, train_static_mesh],
        },
        "unbaked_static_uv1": [train_glass_mesh],
        "dynamic_nodes": [],
    }
