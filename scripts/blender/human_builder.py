"""
Articulated Realistic Human Character Builder in Blender 4.4:
  1. True Human Cranial/Jaw/Cheekbone/Brow Proportions & Continuous Topology:
     - Sculpted neck with sternocleidomastoid taper & clavicle transition seamlessly merged into
       upper chest skin (zero detached neck/joint gaps; +0.05m..+0.095m ball-and-socket overlaps).
  2. Natural Sculpted Facial Features (ZERO floating egg/pill primitives):
     - Recessed orbital eye sockets with curved almond Sclera + Iris + Pupil contrast, framed by
       sculpted upper/lower eyelids & lash line.
     - Arched sculpted eyebrows hugging the brow ridge.
     - Continuous sculpted nose bridge, tip, and alar nostrils integrated into the facial mesh.
     - Sculpted upper/lower lips with Cupid's bow and gentle warm smile curve.
     - Sculpted C-profile outer ears (helix rim + concha hollow + earlobe).
     - Warm sRGB->Linear calibrated human skin shading (zero chalk-grey/white washout).
  3. Layered Sculpted Hair:
     - Hero Dreamer: parted dark-brown crown hair with face-framing loose wisps & low chignon.
     - Hero Boyfriend: textured tousled short hair with natural swept bangs & tapered nape.
     - NPCs: varied natural hairstyles (low bun, layered bob, tousled crop, neat side-part).
  4. Articulated 5-Fingered Hands:
     - Sculpted palm + separate articulated thumb + 4 curved 3-phalanx fingers in natural rest/grip
       pose (zero oval oven-mitts!), preserving exact wrist origin `(0, -0.250, 0.008)` on
       `_LeftHand`/`_RightHand` so `PalmGripSocket` props attach cleanly.
  5. Tailored Multi-Layer Clothing & Merged Per-Bone Draw Calls:
     - Open overshirt/jacket fronts with crisp turned-down collar lapels, inner crew-neck tee /
       scooped camisole cleanly recessed at throat/chest (no Z-fighting), rolled/cuffed sleeves
       with visible cuff hem, trouser waistband/pleats or flowing pleated midi skirt, and sculpted
       sneakers/loafers with distinct sole + vamp.
     - Static sub-meshes merged per articulated bone/pivot (`HeadMesh+FaceFeatures+Hair`,
       `Hand+Fingers`, `Torso+Lapels+Collar+InnerShirt+Apron`, `Shin+Shoe`) using multi-material
       slots preserving `_Top`, `_Bottom`, `_Apron`, `_Hair` suffixes and all 14 pivot suffixes!
"""

import math
import os
import bpy
import bmesh
from mathutils import Vector
from scene_common import (
    PROCESSED_TEX_DIR,
    w2b,
    rot_three_to_blender,
    create_mesh_object,
    ensure_uv0_box_project,
    _load_img,
)


def _srgb_to_linear(c):
    c = max(0.0, min(1.0, float(c)))
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def _srgb_tuple_to_linear(rgb):
    return (_srgb_to_linear(rgb[0]), _srgb_to_linear(rgb[1]), _srgb_to_linear(rgb[2]))


def _make_solid_mat(name, color_linear, roughness=0.48, metallic=0.0, coat_weight=0.0, specular=0.5):
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        bsdf.inputs["Base Color"].default_value = (*color_linear, 1.0)
        bsdf.inputs["Roughness"].default_value = float(roughness)
        bsdf.inputs["Metallic"].default_value = float(metallic)
        if "Specular IOR Level" in bsdf.inputs:
            bsdf.inputs["Specular IOR Level"].default_value = float(specular)
        if "Coat Weight" in bsdf.inputs and coat_weight > 0.0:
            bsdf.inputs["Coat Weight"].default_value = float(coat_weight)
            bsdf.inputs["Coat Roughness"].default_value = 0.06
    return mat


def _make_linen_mat(name, albedo_filename, fallback_color_srgb=(0.94, 0.94, 0.95), uv_scale=3.5):
    """Creates a direct glTF-safe woven RoughLinen fabric material (TexImage -> Principled BSDF)."""
    mat = bpy.data.materials.get(name)
    if mat is not None:
        return mat
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    lin_fb = _srgb_tuple_to_linear(fallback_color_srgb)
    bsdf.inputs["Base Color"].default_value = (*lin_fb, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 1.0

    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (float(uv_scale), float(uv_scale), 1.0)
    nt.links.new(tc.outputs["UV"], mp.inputs["Vector"])

    alb_path = os.path.join(PROCESSED_TEX_DIR, albedo_filename)
    rgh_path = os.path.join(PROCESSED_TEX_DIR, "linen_rough.png")
    nor_path = os.path.join(PROCESSED_TEX_DIR, "linen_normal.jpg")

    a_img = _load_img(alb_path, "sRGB")
    if a_img:
        ta = nt.nodes.new("ShaderNodeTexImage")
        ta.image = a_img
        nt.links.new(mp.outputs["Vector"], ta.inputs["Vector"])
        nt.links.new(ta.outputs["Color"], bsdf.inputs["Base Color"])

    r_img = _load_img(rgh_path, "Non-Color")
    if r_img:
        tr = nt.nodes.new("ShaderNodeTexImage")
        tr.image = r_img
        nt.links.new(mp.outputs["Vector"], tr.inputs["Vector"])
        nt.links.new(tr.outputs["Color"], bsdf.inputs["Roughness"])
    else:
        bsdf.inputs["Roughness"].default_value = 0.72

    n_img = _load_img(nor_path, "Non-Color")
    if n_img:
        tn = nt.nodes.new("ShaderNodeTexImage")
        tn.image = n_img
        nt.links.new(mp.outputs["Vector"], tn.inputs["Vector"])
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nm.inputs["Strength"].default_value = 0.50
        nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def _apply_subsurf(obj, levels=1):
    if levels <= 0 or obj is None or obj.type != "MESH":
        return obj
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    mod = obj.modifiers.new("Subsurf", "SUBSURF")
    mod.levels = int(levels)
    mod.render_levels = int(levels)
    bpy.ops.object.modifier_apply(modifier=mod.name)
    for p in obj.data.polygons:
        p.use_smooth = True
    bpy.ops.object.select_all(action="DESELECT")
    return obj


def _merge_objects_into(target_name, objs, col, parent=None, pos_local=(0.0, 0.0, 0.0), rot_local=(0.0, 0.0, 0.0)):
    """Merges a list of mesh objects into one multi-material mesh object while preserving UVMap & materials."""
    valid = [o for o in objs if o is not None and o.type == "MESH" and len(o.data.polygons) > 0]
    if not valid:
        return None
    for o in valid:
        if not o.data.uv_layers:
            ensure_uv0_box_project(o.data, scale=2.0)
        o.data.uv_layers[0].name = "UVMap"
        o.data.uv_layers.active_index = 0
        for c in list(o.users_collection):
            c.objects.unlink(o)
        col.objects.link(o)

    if len(valid) == 1:
        joined = valid[0]
    else:
        bpy.ops.object.select_all(action="DESELECT")
        for o in valid:
            o.select_set(True)
        bpy.context.view_layer.objects.active = valid[0]
        bpy.ops.object.join()
        joined = bpy.context.active_object
        bpy.ops.object.select_all(action="DESELECT")

    joined.name = target_name
    if joined.data is not None:
        joined.data.name = target_name
    joined.location = w2b(*pos_local)
    joined.rotation_mode = "XYZ"
    joined.rotation_euler = rot_three_to_blender(*rot_local)
    for p in joined.data.polygons:
        p.use_smooth = True
    if parent is not None:
        joined.parent = parent
    return joined


def _loft_stations(name, stations, segs, mat, col, parent=None, pos_local=(0.0, 0.0, 0.0), subsurf_levels=1, uv_scale=1.6, cap_bottom=True, cap_top=True):
    """Lofts a smooth organic mesh through vertical stations with cylindrical UVs and optional SUBSURF."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    rings = []
    n_st = len(stations)
    for idx, st in enumerate(stations):
        y, rx, rz, z_off = st[0], st[1], st[2], st[3]
        fn = st[4] if len(st) > 4 else None
        row = []
        for s in range(segs):
            ang = (s / segs) * math.pi * 2.0
            ca, sa = math.cos(ang), math.sin(ang)
            vx = ca * rx
            vz = sa * rz + z_off
            vy = y
            if fn is not None:
                vx, vy, vz = fn(ang, vx, vy, vz)
            row.append(bm.verts.new(w2b(vx, vy, vz)))
        rings.append((row, idx / max(1, n_st - 1)))

    for i in range(n_st - 1):
        r0, v0_uv = rings[i]
        r1, v1_uv = rings[i + 1]
        for s in range(segs):
            s1 = (s + 1) % segs
            f = bm.faces.new((r0[s], r0[s1], r1[s1], r1[s]))
            u0_uv = (s / segs) * uv_scale
            u1_uv = ((s + 1) / segs) * uv_scale
            f.loops[0][uv].uv = (u0_uv, v0_uv * uv_scale)
            f.loops[1][uv].uv = (u1_uv, v0_uv * uv_scale)
            f.loops[2][uv].uv = (u1_uv, v1_uv * uv_scale)
            f.loops[3][uv].uv = (u0_uv, v1_uv * uv_scale)

    if cap_bottom:
        f_bot = bm.faces.new(list(reversed(rings[0][0])))
        for s, lp in enumerate(f_bot.loops):
            a = (s / segs) * math.pi * 2.0
            lp[uv].uv = (0.5 + 0.1 * math.cos(a), 0.5 + 0.1 * math.sin(a))
    if cap_top:
        f_top = bm.faces.new(rings[-1][0])
        for s, lp in enumerate(f_top.loops):
            a = (s / segs) * math.pi * 2.0
            lp[uv].uv = (0.5 + 0.1 * math.cos(a), 0.5 + 0.1 * math.sin(a))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = create_mesh_object(name, bm, mat=mat, col=col, pos=pos_local, smooth=True)
    _apply_subsurf(obj, levels=subsurf_levels)
    if parent is not None:
        obj.parent = parent
    return obj


def _create_curved_ribbon_strip(bm, spine_pts, half_widths, thick, mat_idx=0, curl_up=0.0):
    """
    Sweeps a tapered 3D curved ribbon/lock/eyebrow/eyelid with clean rectangular thickness
    along `spine_pts` (in Three.js coords) into `bm` with `mat_idx`.
    """
    n = len(spine_pts)
    if n < 2:
        return
    uv = bm.loops.layers.uv.get("UVMap") or bm.loops.layers.uv.new("UVMap")
    pts = [Vector(p) for p in spine_pts]
    rings = []
    for i, p in enumerate(pts):
        if i == 0:
            tan = (pts[1] - pts[0]).normalized()
        elif i == n - 1:
            tan = (pts[-1] - pts[-2]).normalized()
        else:
            tan = (pts[i + 1] - pts[i - 1]).normalized()
        # Outward radial normal from skull/face center (approx y=0.175, z=-0.005)
        out = Vector((p.x, (p.y - 0.175) * 0.65, p.z + 0.012))
        if out.length < 1e-4:
            out = Vector((0, 0, 1))
        out.normalize()
        side = tan.cross(out)
        if side.length < 1e-4:
            side = Vector((1, 0, 0))
        side.normalize()
        out = side.cross(tan).normalized()

        hw = half_widths[i]
        th = thick * (0.45 + 0.55 * (hw / max(1e-4, max(half_widths))))
        c0 = p - side * hw + out * (th * 0.55 + curl_up * hw)
        c1 = p + side * hw + out * (th * 0.55 + curl_up * hw)
        c2 = p + side * (hw * 0.85) - out * (th * 0.45)
        c3 = p - side * (hw * 0.85) - out * (th * 0.45)
        rings.append(([
            bm.verts.new(w2b(c0.x, c0.y, c0.z)),
            bm.verts.new(w2b(c1.x, c1.y, c1.z)),
            bm.verts.new(w2b(c2.x, c2.y, c2.z)),
            bm.verts.new(w2b(c3.x, c3.y, c3.z)),
        ], i / max(1, n - 1)))

    for i in range(n - 1):
        r0, v0 = rings[i]
        r1, v1 = rings[i + 1]
        for k in range(4):
            k1 = (k + 1) % 4
            f = bm.faces.new((r0[k], r0[k1], r1[k1], r1[k]))
            f.material_index = mat_idx
            for lp_i, lp in enumerate(f.loops):
                lp[uv].uv = (0.25 * (k + (lp_i in (1, 2))), v0 if lp_i < 2 else v1)
    f_b = bm.faces.new(list(reversed(rings[0][0])))
    f_b.material_index = mat_idx
    f_t = bm.faces.new(rings[-1][0])
    f_t.material_index = mat_idx


def _probe_head_z(head_obj, x_target, y_target, tol_x=0.018, tol_y=0.016):
    best_z = None
    for v in head_obj.data.vertices:
        tx, ty, tz = v.co.x, v.co.z, -v.co.y
        if tz > 0.01 and abs(tx - x_target) <= tol_x and abs(ty - y_target) <= tol_y:
            if best_z is None or tz > best_z:
                best_z = tz
    return best_z if best_z is not None else 0.088


def _sculpted_head_merged(prefix, is_female, is_hero, m_skin, m_hair, col, parent, hair_style=None):
    """
    Builds ONE merged multi-material `{prefix}_HeadMesh` containing:
      - Sculpted skull, jaw, cheekbones, brow ridge, sternocleidomastoid neck taper & clavicle plug,
        recessed orbital eye sockets, continuous nasal bridge + tip + alar nostrils, C-profile ears
      - Recessed almond eyes (`Sclera` + `Iris` + `Pupil` contrast) framed by sculpted eyelids & lash line
      - Arched sculpted eyebrows following brow ridge
      - Sculpted upper/lower lips with Cupid's bow & warm smile curve
      - Multi-lock layered sculpted hair (`_Hair`)
    """
    segs = 28 if is_hero else 16
    subsurf_lv = 1
    chin_taper = 0.78 if is_female else 0.42

    def face_sculpt(ang, vx, vy, vz, ring_rx, ring_rz):
        front = max(0.0, math.sin(ang))
        # Subtle anatomical jaw taper on lower face
        if 0.075 <= vy <= 0.125:
            t_j = 1.0 - abs(vy - 0.095) / 0.035
            vx *= (1.0 - 0.15 * chin_taper * (front ** 1.4) * max(0.0, t_j))
            # Chin forward prominence
            chin_g = math.exp(-((vx / 0.022) ** 2) - ((vy - 0.092) / 0.013) ** 2)
            vz += 0.008 * chin_g * front
        # Cheekbone zygomatic arch contour
        if 0.130 <= vy <= 0.172:
            for sx in (-1.0, 1.0):
                cb = math.exp(-(((vx - sx * 0.044) / 0.020) ** 2) - ((vy - 0.152) / 0.016) ** 2)
                vz += 0.0055 * cb * front
        # Brow ridge
        if 0.180 <= vy <= 0.212:
            brow_g = math.exp(-((vx / 0.052) ** 2) - ((vy - 0.194) / 0.010) ** 2)
            vz += 0.0065 * brow_g * front
        # Orbital eye socket concavities (-10mm recessed behind brow & cheek so eyeballs nest naturally!)
        if 0.156 <= vy <= 0.190 and front > 0.45:
            for sx in (-1.0, 1.0):
                sock = math.exp(-(((vx - sx * 0.032) / 0.0155) ** 2) - ((vy - 0.172) / 0.0095) ** 2)
                vz -= 0.0105 * sock
        # Continuous sculpted nose bridge + tip + alar nostrils
        if 0.134 <= vy <= 0.196 and front > 0.55:
            # Nasal bridge & dorsal ridge
            t_n = (vy - 0.134) / (0.196 - 0.134)
            bridge_proj = 0.007 + 0.0165 * math.sin(min(1.0, max(0.0, (1.0 - t_n) * 1.15)) * math.pi * 0.58)
            bridge_w = 0.0105 - 0.0025 * t_n
            bridge_g = math.exp(-((vx / bridge_w) ** 2)) * math.exp(-(((vy - 0.162) / 0.028) ** 2))
            tip_g = math.exp(-((vx / 0.0105) ** 2) - ((vy - 0.145) / 0.0085) ** 2)
            vz += bridge_proj * 0.65 * bridge_g + 0.0125 * tip_g
            # Alar wings (nostril sides)
            for sx in (-1.0, 1.0):
                ala = math.exp(-(((vx - sx * 0.0105) / 0.0062) ** 2) - ((vy - 0.141) / 0.0058) ** 2)
                vz += 0.0085 * ala
                # Subtle nostril underside tuck
                nostril = math.exp(-(((vx - sx * 0.0062) / 0.0032) ** 2) - ((vy - 0.137) / 0.0030) ** 2)
                vz -= 0.0045 * nostril
        # Mouth & dental arch mound (supports lips seamlessly)
        if 0.104 <= vy <= 0.132 and front > 0.55:
            mouth_g = math.exp(-((vx / 0.025) ** 2) - ((vy - 0.118) / 0.011) ** 2)
            vz += 0.0055 * mouth_g
        # Sternocleidomastoid V-taper on neck
        if -0.025 <= vy <= 0.068 and front > 0.15:
            t_s = (vy + 0.025) / 0.093
            for sx in (-1.0, 1.0):
                scm_x = sx * (0.010 + 0.032 * t_s)
                scm_g = math.exp(-(((vx - scm_x) / 0.010) ** 2))
                vz += 0.0028 * scm_g * (0.4 + 0.6 * front)
        return vx, vy, vz

    # Shortened anatomical neck column (visible front neck ~6.2cm with _Head at y=0.395, ZERO giraffe neck!)
    station_specs = [
        (-0.075, 0.046, 0.046, -0.008),  # deep clavicle/torso anchor plug
        (-0.040, 0.044, 0.044, -0.007),
        ( 0.000, 0.041, 0.043, -0.005),  # collar base
        ( 0.034, 0.039, 0.041, -0.003),  # mid-neck taper
        ( 0.062, 0.041, 0.044, -0.002),  # clean sub-mental hollow under jaw
        ( 0.084, 0.058, 0.068,  0.012),  # defined chin / jawline
        ( 0.098, 0.068, 0.078,  0.013),  # chin apex
        ( 0.112, 0.075, 0.084,  0.012),  # lower lip plane
        ( 0.123, 0.079, 0.087,  0.011),  # upper lip plane
        ( 0.137, 0.083, 0.090,  0.010),  # sub-nasal / nostril base
        ( 0.146, 0.085, 0.092,  0.010),  # nasal tip / cheek
        ( 0.158, 0.087, 0.093,  0.008),  # cheekbone
        ( 0.172, 0.088, 0.094,  0.007),  # eye / orbital plane
        ( 0.186, 0.089, 0.095,  0.006),  # upper lid / brow base
        ( 0.196, 0.090, 0.096,  0.005),  # brow ridge
        ( 0.215, 0.090, 0.098,  0.002),  # forehead
        ( 0.242, 0.086, 0.095, -0.003),  # upper forehead
        ( 0.268, 0.074, 0.083, -0.007),  # crown curve
        ( 0.289, 0.036, 0.042, -0.009),  # crown apex
    ]
    stations = [
        (y, rx, rz, zoff, lambda a, x, yy, z, _rx=rx, _rz=rz: face_sculpt(a, x, yy, z, _rx, _rz))
        for (y, rx, rz, zoff) in station_specs
    ]
    head_obj = _loft_stations(f"{prefix}_HeadBase", stations, segs, m_skin, col, subsurf_levels=subsurf_lv)

    # Probe exact post-sculpt surface depths on face
    z_sock_l = _probe_head_z(head_obj, -0.032, 0.172, 0.007, 0.007)
    z_sock_r = _probe_head_z(head_obj,  0.032, 0.172, 0.007, 0.007)
    z_brow_c = _probe_head_z(head_obj,  0.033, 0.194, 0.008, 0.008)
    z_lip_u = _probe_head_z(head_obj,   0.000, 0.121, 0.008, 0.006)
    z_lip_l = _probe_head_z(head_obj,   0.000, 0.112, 0.008, 0.006)

    # Materials for facial detail (readable sclera, warm brown iris + dark limbus, muted peach-terracotta lips)
    m_sclera = _make_solid_mat("Human_EyeSclera", (0.82, 0.81, 0.80), roughness=0.22, coat_weight=0.35, specular=0.40)
    m_iris = _make_solid_mat("Human_EyeIris", (0.045, 0.028, 0.018), roughness=0.10, coat_weight=0.65, specular=0.50)
    m_pupil = _make_solid_mat("Human_EyePupil", (0.010, 0.008, 0.008), roughness=0.06, coat_weight=0.75, specular=0.55)
    lip_lin = (0.45, 0.25, 0.23) if is_female else (0.40, 0.23, 0.21)
    m_lips = _make_solid_mat(f"{prefix}_Lips", lip_lin, roughness=0.56, coat_weight=0.0, specular=0.22)

    # Build facial features (ears, recessed eyes, iris/pupil, eyelids, lash line, eyebrows, smiling lips)
    # Material indices in `feat_obj`: 0=m_skin, 1=m_hair, 2=m_sclera, 3=m_iris, 4=m_pupil, 5=m_lips
    bm_feat = bmesh.new()
    uv_feat = bm_feat.loops.layers.uv.new("UVMap")

    def add_sphere_part(center_t, radii_t, rot_y_deg=0.0, rot_x_deg=0.0, mat_idx=0, subdiv=1):
        ret = bmesh.ops.create_icosphere(bm_feat, subdivisions=subdiv, radius=1.0)
        ry = math.radians(rot_y_deg)
        rx_ang = math.radians(rot_x_deg)
        cy_r, sy_r = math.cos(ry), math.sin(ry)
        cx_r, sx_r = math.cos(rx_ang), math.sin(rx_ang)
        cx, cy, cz = center_t
        rx, ry_s, rz = radii_t
        vset = set(ret["verts"])
        for v in vset:
            lx = v.co.x * rx
            ly0 = v.co.z * ry_s
            lz0 = -v.co.y * rz
            # pitch around X
            ly = ly0 * cx_r - lz0 * sx_r
            lz = ly0 * sx_r + lz0 * cx_r
            # yaw around Y
            wx = cx + lx * cy_r + lz * sy_r
            wz = cz - lx * sy_r + lz * cy_r
            v.co = w2b(wx, cy + ly, wz)
        for f in bm_feat.faces:
            if all(v in vset for v in f.verts):
                f.material_index = mat_idx

    eye_subdiv = 2 if is_hero else 1
    eye_scale = 1.0 if is_hero else 1.12
    for sx, z_sock in [(-1.0, z_sock_l), (1.0, z_sock_r)]:
        ex = sx * 0.0315
        ey = 0.1720
        # Probe max local skin depth around the entire eye opening so eyeball & lids NEVER sink into HeadBase!
        z_eye_max = _probe_head_z(head_obj, ex, ey, tol_x=0.018, tol_y=0.014)
        ez_ball = max(z_sock, z_eye_max - 0.0010)
        add_sphere_part((ex, ey, ez_ball), (0.0132 * eye_scale, 0.0086 * eye_scale, 0.0084), rot_y_deg=sx * 10.0, mat_idx=2, subdiv=eye_subdiv)

        # Subtle darker limbus outer ring + warm brown iris (0.045, 0.028, 0.018) + crisp dark pupil center
        iris_z = ez_ball + 0.0072
        iris_r = 0.0056 * eye_scale
        add_sphere_part((ex - sx * 0.0008, ey - 0.0002, iris_z - 0.0002), (iris_r * 1.10, iris_r * 1.10, 0.0018), rot_y_deg=sx * 8.0, mat_idx=4, subdiv=1)
        add_sphere_part((ex - sx * 0.0008, ey - 0.0002, iris_z + 0.0003), (iris_r * 0.94, iris_r * 0.94, 0.0018), rot_y_deg=sx * 8.0, mat_idx=3, subdiv=1)
        add_sphere_part((ex - sx * 0.0010, ey - 0.0002, iris_z + 0.0011), (iris_r * 0.45, iris_r * 0.45, 0.0012), rot_y_deg=sx * 8.0, mat_idx=4, subdiv=1)

        # Sculpted Upper Eyelid arch (~15-18% top iris cover so eyes look open, alert, & readable!)
        lid_pts = []
        lid_w = []
        lash_pts = []
        lash_w = []
        n_lid = 7 if is_hero else 5
        for k in range(n_lid):
            t = k / (n_lid - 1)
            lx = ex + (t - 0.5) * 0.026 * sx * eye_scale
            arch = math.sin(t * math.pi)
            ly = ey + 0.0016 + 0.0045 * arch * eye_scale
            lz = ez_ball + 0.0070 + 0.0020 * arch
            lid_pts.append((lx, ly + 0.0016, lz))
            lid_w.append(0.0018 + 0.0010 * arch)
            lash_pts.append((lx, ly - 0.0002, lz + 0.0008))
            lash_w.append(0.0009 + 0.0005 * arch)
        _create_curved_ribbon_strip(bm_feat, lid_pts, lid_w, 0.0024, mat_idx=0)
        _create_curved_ribbon_strip(bm_feat, lash_pts, lash_w, 0.0014, mat_idx=1)

        # Sculpted Lower Eyelid rim framing clean almond eye opening
        low_pts, low_w = [], []
        for k in range(n_lid):
            t = k / (n_lid - 1)
            lx = ex + (t - 0.5) * 0.024 * sx * eye_scale
            dip = math.sin(t * math.pi)
            ly = ey - 0.0020 - 0.0032 * dip * eye_scale
            lz = ez_ball + 0.0064 + 0.0018 * dip
            low_pts.append((lx, ly, lz))
            low_w.append(0.0013 + 0.0006 * dip)
        _create_curved_ribbon_strip(bm_feat, low_pts, low_w, 0.0020, mat_idx=0)

        # Arched Sculpted Eyebrow: probe exact local HeadBase Z per point so brows NEVER sink into forehead!
        brow_pts, brow_w = [], []
        n_br = 8 if is_hero else 6
        for k in range(n_br):
            t = k / (n_br - 1)
            bx = sx * (0.014 + t * 0.036)
            by = 0.192 + (0.0065 if is_female else 0.0040) * math.sin(t * math.pi * 0.82)
            bz_local = _probe_head_z(head_obj, bx, by, tol_x=0.014, tol_y=0.012)
            bz = bz_local + 0.0035
            brow_pts.append((bx, by, bz))
            brow_w.append((0.0036 if is_female else 0.0042) * (1.0 - 0.45 * t))
        _create_curved_ribbon_strip(bm_feat, brow_pts, brow_w, 0.0038, mat_idx=1)

        # Sculpted Outer Ear (helix C-rim + inner concha + earlobe!)
        ear_x = sx * 0.085
        ear_pts = [
            (ear_x - sx * 0.002, 0.140, -0.004),  # earlobe
            (ear_x + sx * 0.003, 0.147, -0.014),  # outer lower helix
            (ear_x + sx * 0.005, 0.162, -0.017),  # outer mid helix
            (ear_x + sx * 0.003, 0.177, -0.011),  # top helix arch
            (ear_x - sx * 0.002, 0.173,  0.001),  # anterior crus
        ]
        ear_w = [0.0052, 0.0045, 0.0048, 0.0046, 0.0038]
        _create_curved_ribbon_strip(bm_feat, ear_pts, ear_w, 0.0065, mat_idx=0)
        # Inner concha backing so ear looks solid from front/side
        add_sphere_part((ear_x - sx * 0.003, 0.158, -0.005), (0.0055, 0.016, 0.010), rot_y_deg=-sx * 16.0, mat_idx=0, subdiv=1)

    # Sculpted Upper & Lower Lips with Cupid's Bow & Gentle Natural Smile (muted, never sticker-pink)
    n_lip = 9 if is_hero else 7
    up_lip_pts, up_lip_w = [], []
    lo_lip_pts, lo_lip_w = [], []
    smile_lift = 0.0030 if is_hero else 0.0018
    for k in range(n_lip):
        t = (k / (n_lip - 1)) * 2.0 - 1.0  # [-1 .. +1]
        lx = t * 0.0210
        env = math.cos(t * math.pi * 0.5)
        cupid = -0.0012 * math.exp(-((t / 0.18) ** 2)) + 0.0011 * math.exp(-(((abs(t) - 0.28) / 0.18) ** 2))
        corner_up = smile_lift * (t ** 2)
        lz = z_lip_u + 0.0026 * env - 0.0095 * (t ** 2)
        up_lip_pts.append((lx, 0.1195 + cupid + corner_up, lz))
        up_lip_w.append(0.0028 * env + 0.0009)

        lz_l = z_lip_l + 0.0024 * env - 0.0095 * (t ** 2)
        lo_lip_pts.append((lx * 0.96, 0.1138 - 0.0012 * env + corner_up * 1.1, lz_l))
        lo_lip_w.append(0.0032 * env + 0.0009)

    _create_curved_ribbon_strip(bm_feat, up_lip_pts, up_lip_w, 0.0040, mat_idx=5)
    _create_curved_ribbon_strip(bm_feat, lo_lip_pts, lo_lip_w, 0.0042, mat_idx=5)

    bmesh.ops.recalc_face_normals(bm_feat, faces=bm_feat.faces)
    feat_obj = create_mesh_object(
        f"{prefix}_FaceFeatures",
        bm_feat,
        mat=[m_skin, m_hair, m_sclera, m_iris, m_pupil, m_lips],
        col=col,
        smooth=True,
    )
    ensure_uv0_box_project(feat_obj.data, scale=4.0)

    # Layered Sculpted Hair Volume (`m_hair`)
    hair_objs = _sculpted_hair_parts(prefix, is_female, is_hero, m_hair, col, hair_style=hair_style)

    # Merge HeadBase + FaceFeatures + Hair into ONE `{prefix}_HeadMesh` under `_Head` pivot!
    merged_head = _merge_objects_into(
        f"{prefix}_HeadMesh",
        [head_obj, feat_obj] + hair_objs,
        col=col,
        parent=parent,
    )
    return merged_head


def _sculpted_hair_parts(prefix, is_female, is_hero, m_hair, col, hair_style=None):
    """
    Builds layered sculpted hair cap + curved multi-lock strands + bangs/wisps/chignon.
    Matches `05-couple-layered-drinks.png` on hero couple and provides varied NPC silhouettes.
    """
    objs = []
    segs = 18 if is_hero else 12
    subsurf_lv = 1 if is_hero else 0

    def hair_cap_deform(ang, vx, vy, vz, temple_open=0.45):
        front = math.sin(ang)
        if front > temple_open:
            t = (front - temple_open) / (1.0 - temple_open)
            vy += 0.040 * (t ** 1.2)
            vz -= 0.024 * t
        return vx, vy, vz

    if hair_style is None:
        if is_hero:
            hair_style = "hero_chignon" if is_female else "hero_tousled"
        elif is_female:
            hair_style = "bob" if "Rider" in prefix else "low_bun"
        else:
            hair_style = "side_part" if "Commuter" in prefix else "textured_crop"

    if is_female:
        # Soft parted crown & nape cap hugging skull smoothly
        cap_st = [
            (0.088, 0.084, 0.086, -0.025, lambda a, x, y, z: (
                x * (0.50 if math.sin(a) > 0.10 else 1.04),
                y + (0.070 if math.sin(a) > 0.15 else 0.0),
                z - (0.058 if math.sin(a) > 0.15 else 0.0),
            )),
            (0.148, 0.095, 0.099, -0.014, lambda a, x, y, z: hair_cap_deform(a, x, y, z, 0.36)),
            (0.198, 0.098, 0.104, -0.008, lambda a, x, y, z: hair_cap_deform(a, x, y, z, 0.45)),
            (0.240, 0.098, 0.107, -0.005, None),
            (0.276, 0.084, 0.094, -0.008, None),
            (0.300, 0.036, 0.042, -0.010, None),
        ]
        objs.append(_loft_stations(f"{prefix}_HairCap", cap_st, segs, m_hair, col, subsurf_levels=1))

        bm_locks = bmesh.new()
        # Smooth multi-point side-swept crown locks tucked behind ears into chignon
        for sx in (-1.0, 1.0):
            _create_curved_ribbon_strip(
                bm_locks,
                [
                    (sx * 0.008, 0.276, 0.048),
                    (sx * 0.038, 0.264, 0.072),
                    (sx * 0.066, 0.238, 0.064),
                    (sx * 0.084, 0.198, 0.025),
                    (sx * 0.084, 0.156, -0.024),
                    (sx * 0.068, 0.120, -0.068),
                    (sx * 0.034, 0.110, -0.100),
                ],
                [0.014, 0.022, 0.024, 0.022, 0.020, 0.018, 0.014],
                0.011,
                mat_idx=0,
            )
            # Delicate smooth 6-point face-framing loose wisps curving softly past temples/cheeks
            if is_hero or hair_style in ("hero_chignon", "low_bun"):
                _create_curved_ribbon_strip(
                    bm_locks,
                    [
                        (sx * 0.056, 0.234, 0.072),
                        (sx * 0.070, 0.206, 0.068),
                        (sx * 0.075, 0.176, 0.058),
                        (sx * 0.072, 0.146, 0.050),
                        (sx * 0.065, 0.118, 0.042),
                        (sx * 0.056, 0.096, 0.036),
                    ],
                    [0.0042, 0.0056, 0.0052, 0.0042, 0.0030, 0.0016],
                    0.0038,
                    mat_idx=0,
                )

        if hair_style == "bob":
            # Layered chin-length bob locks curving around back & sides
            for ang_deg in (-135, -105, 105, 135, 165, -165):
                ar = math.radians(ang_deg)
                _create_curved_ribbon_strip(
                    bm_locks,
                    [
                        (math.sin(ar) * 0.095, 0.210, math.cos(ar) * 0.098 - 0.008),
                        (math.sin(ar) * 0.102, 0.145, math.cos(ar) * 0.105 - 0.010),
                        (math.sin(ar) * 0.092, 0.078, math.cos(ar) * 0.094 - 0.012),
                    ],
                    [0.022, 0.025, 0.016],
                    0.012,
                    mat_idx=0,
                )
        else:
            # Sculpted low textured chignon / bun at nape
            bun_st = [
                (0.080, 0.024, 0.022, -0.095, None),
                (0.102, 0.048, 0.044, -0.112, None),
                (0.128, 0.050, 0.046, -0.116, None),
                (0.152, 0.024, 0.022, -0.102, None),
            ]
            objs.append(_loft_stations(f"{prefix}_HairChignon", bun_st, max(8, segs - 4), m_hair, col, subsurf_levels=subsurf_lv))
            # Extra wrapped twist around chignon on hero Dreamer
            if is_hero:
                _create_curved_ribbon_strip(
                    bm_locks,
                    [
                        (-0.042, 0.118, -0.098),
                        ( 0.000, 0.146, -0.118),
                        ( 0.042, 0.118, -0.098),
                        ( 0.000, 0.088, -0.112),
                    ],
                    [0.010, 0.014, 0.010, 0.010],
                    0.008,
                    mat_idx=0,
                )

        bmesh.ops.recalc_face_normals(bm_locks, faces=bm_locks.faces)
        locks_obj = create_mesh_object(f"{prefix}_HairLocks", bm_locks, mat=m_hair, col=col, smooth=True)
        ensure_uv0_box_project(locks_obj.data, scale=3.0)
        _apply_subsurf(locks_obj, levels=1 if is_hero else 0)
        objs.append(locks_obj)
    else:
        # Male short layered hair cap + tousled bangs & crown locks
        cap_st = [
            (0.136, 0.088, 0.090, -0.024, lambda a, x, y, z: (
                x * (0.60 if math.sin(a) > 0.15 else 1.0),
                y + (0.048 if math.sin(a) > 0.20 else 0.0),
                z - (0.056 if math.sin(a) > 0.20 else 0.0),
            )),
            (0.194, 0.097, 0.102, -0.010, lambda a, x, y, z: hair_cap_deform(a, x, y, z, 0.40)),
            (0.236, 0.100, 0.108, -0.004, None),
            (0.274, 0.090, 0.098, -0.006, None),
            (0.302, 0.042, 0.048, -0.008, None),
        ]
        objs.append(_loft_stations(f"{prefix}_HairCap", cap_st, segs, m_hair, col, subsurf_levels=1))

        bm_locks = bmesh.new()
        # Smooth overlapping tousled / swept front bangs + crown volume locks (Boyfriend & NPCs)
        bang_specs = (
            [(-0.048, 0.020, 0.224), (-0.028, 0.022, 0.218), (-0.008, 0.024, 0.215), (0.012, 0.023, 0.216), (0.032, 0.021, 0.220), (0.054, 0.018, 0.226)]
            if (is_hero or hair_style == "hero_tousled")
            else [(-0.038, 0.022, 0.226), (0.000, 0.024, 0.222), (0.040, 0.020, 0.228)]
        )
        for idx_b, (bx, bw, tip_y) in enumerate(bang_specs):
            lift = 0.004 * (idx_b % 2)
            _create_curved_ribbon_strip(
                bm_locks,
                [
                    (bx - 0.006, 0.286, 0.044),
                    (bx + 0.002, 0.268, 0.078 + lift - abs(bx) * 0.18),
                    (bx + 0.009, 0.246, 0.094 + lift - abs(bx) * 0.24),
                    (bx + 0.016, tip_y, 0.095 - abs(bx) * 0.28),
                ],
                [bw * 0.68, bw * 0.96, bw, bw * 0.36],
                0.010,
                mat_idx=0,
            )

        # Crown volume locks & tapered sideburns
        for sx in (-1.0, 1.0):
            _create_curved_ribbon_strip(
                bm_locks,
                [
                    (sx * 0.072, 0.242, 0.038),
                    (sx * 0.088, 0.200, 0.022),
                    (sx * 0.084, 0.162, 0.006),
                ],
                [0.018, 0.014, 0.006],
                0.008,
                mat_idx=0,
            )

        bmesh.ops.recalc_face_normals(bm_locks, faces=bm_locks.faces)
        locks_obj = create_mesh_object(f"{prefix}_HairLocks", bm_locks, mat=m_hair, col=col, smooth=True)
        ensure_uv0_box_project(locks_obj.data, scale=3.0)
        _apply_subsurf(locks_obj, levels=1 if is_hero else 0)
        objs.append(locks_obj)

    return objs


def _sculpted_hand_merged(prefix, side_tag, sx, is_hero, m_skin, col, fore_piv):
    """
    Builds ONE merged `{prefix}_{side_tag}Hand` mesh containing:
      - Deep proximal wrist plug (`+0.048m` up into ForearmMesh -> zero wrist gap!)
      - Sculpted anatomical palm
      - Separate articulated thumb + 4 articulated 3-phalanx fingers in natural curved rest/grip pose
      - Preserves EXACT wrist origin `(0.0, -0.250, 0.008)` on `{prefix}_{side_tag}Hand`!
    """
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    f_segs = 8 if is_hero else 6

    def add_lofted_tube(stations_xyzr, segs):
        rings = []
        n = len(stations_xyzr)
        for idx, (cx, cy, cz, rx, rz) in enumerate(stations_xyzr):
            row = []
            for s in range(segs):
                a = (s / segs) * math.pi * 2.0
                vx = cx + math.cos(a) * rx
                vz = cz + math.sin(a) * rz
                row.append(bm.verts.new(w2b(vx, cy, vz)))
            rings.append((row, idx / max(1, n - 1)))
        for i in range(n - 1):
            r0, v0 = rings[i]
            r1, v1 = rings[i + 1]
            for s in range(segs):
                s1 = (s + 1) % segs
                f = bm.faces.new((r0[s], r0[s1], r1[s1], r1[s]))
                for k, lp in enumerate(f.loops):
                    lp[uv].uv = ((s + (k in (1, 2))) / segs, v0 if k < 2 else v1)
        bm.faces.new(list(reversed(rings[0][0])))
        bm.faces.new(rings[-1][0])

    # 1. Spherical wrist cap (+0.024m dome into Forearm) + Sculpted Palm (tightly fitted to close fingers!)
    palm_segs = 10 if is_hero else 6
    palm_stations = [
        (0.0, -0.076, 0.004, 0.024, 0.0092), # knuckle edge matching tight finger cluster
        (0.0, -0.052, 0.003, 0.027, 0.0115), # mid palm
        (0.0, -0.022, 0.001, 0.027, 0.0130), # thenar / heel of palm
        (0.0,  0.000, 0.000, 0.022, 0.0155), # wrist center
        (0.0,  0.014, 0.000, 0.018, 0.0135), # spherical wrist joint dome
        (0.0,  0.024, 0.000, 0.010, 0.0080),
    ]
    add_lofted_tube(palm_stations, palm_segs)

    # 2. Relaxed Natural Opposed Thumb (root buried inside thenar palm, softly curved toward index)
    ts = -sx
    thumb_pts = [
        (ts * 0.012, -0.014, 0.005, 0.0088, 0.0088),
        (ts * 0.021, -0.033, 0.021, 0.0076, 0.0074),
        (ts * 0.019, -0.050, 0.036, 0.0066, 0.0062),
        (ts * 0.012, -0.062, 0.047, 0.0050, 0.0046),
    ]
    add_lofted_tube(thumb_pts, f_segs)

    # 3. Four Tight, Naturally Curled Fingers (35-55 deg inward arc, touching laterally, organic taper)
    finger_specs = [
        # (x_base, x_tip_inward, length, radius, curl_factor)
        (ts * 0.0148, ts * 0.0110, 0.066, 0.0072, 0.96),  # Index (~38 deg arc)
        (ts * 0.0049, ts * 0.0028, 0.072, 0.0074, 1.12),  # Middle (~45 deg arc)
        (-ts * 0.0049, -ts * 0.0028, 0.067, 0.0070, 1.24), # Ring (~50 deg arc)
        (-ts * 0.0142, -ts * 0.0098, 0.054, 0.0060, 1.36), # Pinky (~55 deg arc)
    ]
    for fx0, fx1, flen, frad, curl in finger_specs:
        # Root starts at y=-0.060 inside palm and curls gracefully inward (+Z)
        f_pts = [
            (fx0,                   -0.060,               0.003,                     frad * 1.12, frad * 1.06),
            (fx0 + (fx1-fx0)*0.15,  -0.072,               0.005,                     frad * 1.00, frad * 0.95),
            (fx0 + (fx1-fx0)*0.42,  -0.072 - flen * 0.30, 0.005 + flen * 0.18 * curl, frad * 0.88, frad * 0.84),
            (fx0 + (fx1-fx0)*0.70,  -0.072 - flen * 0.54, 0.005 + flen * 0.42 * curl, frad * 0.74, frad * 0.70),
            (fx0 + (fx1-fx0)*0.90,  -0.072 - flen * 0.68, 0.005 + flen * 0.64 * curl, frad * 0.60, frad * 0.56),
            (fx1,                   -0.072 - flen * 0.74, 0.005 + flen * 0.80 * curl, frad * 0.44, frad * 0.40),
        ]
        add_lofted_tube(f_pts, f_segs)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    hand_obj = create_mesh_object(
        f"{prefix}_{side_tag}Hand",
        bm,
        mat=m_skin,
        col=col,
        pos=(0.0, -0.250, 0.008),
        smooth=True,
    )
    ensure_uv0_box_project(hand_obj.data, scale=4.0)
    hand_obj.parent = fore_piv
    return hand_obj


def _sculpted_torso_merged(prefix, is_female, is_hero, shoulder_w, torso_w, waist_w, hip_w, m_top, m_inner, m_skin, m_apron, col, parent, open_front=True):
    """
    Builds ONE merged multi-material `{prefix}_TorsoMesh` containing:
      - Bare upper chest / clavicle skin column (`m_skin`) for low-neck camisole/open overshirt throat
      - Inner crew-neck tee / scooped camisole (`m_inner`) cleanly recessed 6mm inside open jacket
      - Open-front tailored overshirt / jacket (`m_top`) with crisp turned-back front placket edges
        and wraparound folded collar lapels (ZERO chest clipping / Z-fighting!)
      - Front-only sculpted barista bib apron (`m_apron`) when `m_apron` is provided
    """
    segs = 14 if is_hero else 8
    subsurf_lv = 1
    objs = []

    # 1. Anatomical Upper Chest, Shoulders & Clavicle Skin Bridge (aligned to shortened neck _Head y=0.395)
    chest_skin_st = [
        (0.280, torso_w * 0.96, 0.098, 0.008, None),
        (0.350, torso_w * 1.00, 0.092, 0.004, None),
        (0.395, shoulder_w * 0.93, 0.074, -0.001, None),
        (0.418, 0.048, 0.046, -0.004, None),
        (0.432, 0.034, 0.034, -0.007, None),  # tucked strictly inside HeadBase neck column -> ZERO seam ring!
    ]
    objs.append(_loft_stations(f"{prefix}_ChestSkin", chest_skin_st, segs, m_skin, col, subsurf_levels=subsurf_lv))

    # 2. Inner Shirt (Scoop-neck camisole on Dreamer/female, Crew-neck tee on Boyfriend/male)
    if is_female and is_hero:
        inner_st = [
            (-0.045, waist_w * 0.90, 0.082, 0.000, None),
            ( 0.020, waist_w * 0.95, 0.088, 0.002, None),
            ( 0.140, waist_w * 1.02, 0.094, 0.006, None),
            ( 0.250, torso_w * 0.98, 0.100, 0.009, None),
            ( 0.335, torso_w * 1.00, 0.092, 0.005, None),
            ( 0.352, torso_w * 0.96, 0.086, 0.003, None),
        ]
    else:
        inner_st = [
            (-0.045, waist_w * 0.90, 0.082, 0.000, None),
            ( 0.020, waist_w * 0.95, 0.088, 0.002, None),
            ( 0.140, waist_w * 1.02, 0.094, 0.006, None),
            ( 0.250, torso_w * 0.98, 0.100, 0.009, None),
            ( 0.350, torso_w * 1.03, 0.094, 0.004, None),
            ( 0.395, shoulder_w * 0.94, 0.075, -0.001, None),
            ( 0.416, 0.056, 0.050, -0.004, None),
        ]
    objs.append(_loft_stations(f"{prefix}_InnerShirt", inner_st, segs, m_inner, col, subsurf_levels=subsurf_lv))

    # 3. Tailored Open-Front Overshirt / Jacket Shell (`m_top`) hugging shoulders & chest cleanly!
    y_levels = [
        (-0.052, waist_w * 0.98,  0.090,  0.000, 0.044),
        ( 0.000, waist_w * 1.03,  0.096,  0.000, 0.042),
        ( 0.120, waist_w * 1.09,  0.103,  0.004, 0.040),
        ( 0.240, torso_w * 1.04,  0.108 if is_female else 0.110, 0.008, 0.038),
        ( 0.350, torso_w * 1.08,  0.098,  0.004, 0.040),
        ( 0.395, shoulder_w * 0.96, 0.078, -0.001, 0.042),
        ( 0.420, 0.062,           0.054, -0.004, 0.034),
    ]
    bm_coat = bmesh.new()
    uv_c = bm_coat.loops.layers.uv.new("UVMap")
    u_cols = 14 if is_hero else 8
    coat_thick = 0.006
    outer_grid = []
    inner_grid = []

    for yv, rx, rz, zoff, gap_x in y_levels:
        if not open_front and yv < 0.24:
            gap_x = 0.006
        gap_ang = math.asin(min(0.75, gap_x / max(0.05, rx)))
        a_start = math.pi * 0.5 + gap_ang
        a_end = math.pi * 2.5 - gap_ang
        orow, irow = [], []
        for c in range(u_cols):
            frac = c / (u_cols - 1)
            ang = a_start + (a_end - a_start) * frac
            ca, sa = math.cos(ang), math.sin(ang)
            orow.append(bm_coat.verts.new(w2b(ca * (rx + coat_thick), yv, sa * (rz + coat_thick) + zoff)))
            irow.append(bm_coat.verts.new(w2b(ca * (rx - 0.002), yv, sa * (rz - 0.002) + zoff)))
        outer_grid.append((orow, yv))
        inner_grid.append((irow, yv))

    n_yl = len(y_levels)
    for r in range(n_yl - 1):
        for c in range(u_cols - 1):
            f_out = bm_coat.faces.new((outer_grid[r][0][c], outer_grid[r][0][c + 1], outer_grid[r + 1][0][c + 1], outer_grid[r + 1][0][c]))
            f_in = bm_coat.faces.new((inner_grid[r][0][c + 1], inner_grid[r][0][c], inner_grid[r + 1][0][c], inner_grid[r + 1][0][c + 1]))
            for lp_i, lp in enumerate(f_out.loops):
                lp[uv_c].uv = ((c + (lp_i in (1, 2))) * 0.15, (r + (lp_i in (2, 3))) * 0.25)
            for lp_i, lp in enumerate(f_in.loops):
                lp[uv_c].uv = ((c + (lp_i in (0, 3))) * 0.15, (r + (lp_i in (2, 3))) * 0.25)

    for r in range(n_yl - 1):
        bm_coat.faces.new((inner_grid[r][0][0], outer_grid[r][0][0], outer_grid[r + 1][0][0], inner_grid[r + 1][0][0]))
        bm_coat.faces.new((outer_grid[r][0][-1], inner_grid[r][0][-1], inner_grid[r + 1][0][-1], outer_grid[r + 1][0][-1]))
    for c in range(u_cols - 1):
        bm_coat.faces.new((inner_grid[0][0][c], inner_grid[0][0][c + 1], outer_grid[0][0][c + 1], outer_grid[0][0][c]))
        bm_coat.faces.new((outer_grid[-1][0][c], outer_grid[-1][0][c + 1], inner_grid[-1][0][c + 1], inner_grid[-1][0][c]))

    bmesh.ops.recalc_face_normals(bm_coat, faces=bm_coat.faces)
    coat_obj = create_mesh_object(f"{prefix}_OuterCoat", bm_coat, mat=m_top, col=col, uv_scale=2.2, smooth=True)
    ensure_uv0_box_project(coat_obj.data, scale=2.2)
    _apply_subsurf(coat_obj, levels=subsurf_lv)
    objs.append(coat_obj)

    # 4. Flush Shirt Collar & Front Lapels (`m_top`) tucked tightly <= 4mm proud of OuterCoat/ChestSkin!
    collar_path = [
        (-0.041, 0.290,  0.106, 0.015),
        (-0.048, 0.350,  0.094, 0.018),
        (-0.052, 0.395,  0.064, 0.018),
        (-0.050, 0.418,  0.020, 0.018),
        ( 0.000, 0.424, -0.056, 0.018),
        ( 0.050, 0.418,  0.020, 0.018),
        ( 0.052, 0.395,  0.064, 0.018),
        ( 0.048, 0.350,  0.094, 0.018),
        ( 0.041, 0.290,  0.106, 0.015),
    ]
    bm_col = bmesh.new()
    c_rings = []
    for cx, cy, cz, hw in collar_path:
        nx, nz = cx, cz + 0.01
        ln = max(1e-4, math.hypot(nx, nz))
        nx, nz = nx / ln, nz / ln
        c_rings.append([
            bm_col.verts.new(w2b(cx - nx * 0.003, cy - hw * 0.55, cz - nz * 0.003)),
            bm_col.verts.new(w2b(cx + nx * 0.004, cy - hw * 0.55, cz + nz * 0.004)),
            bm_col.verts.new(w2b(cx + nx * 0.004, cy + hw * 0.45, cz + nz * 0.004)),
            bm_col.verts.new(w2b(cx - nx * 0.003, cy + hw * 0.45, cz - nz * 0.003)),
        ])
    for i in range(len(c_rings) - 1):
        for k in range(4):
            k1 = (k + 1) % 4
            bm_col.faces.new((c_rings[i][k], c_rings[i][k1], c_rings[i + 1][k1], c_rings[i + 1][k]))
    bm_col.faces.new(list(reversed(c_rings[0])))
    bm_col.faces.new(c_rings[-1])
    bmesh.ops.recalc_face_normals(bm_col, faces=bm_col.faces)
    col_obj = create_mesh_object(f"{prefix}_Collar", bm_col, mat=m_top, col=col, uv_scale=2.5, smooth=True)
    ensure_uv0_box_project(col_obj.data, scale=2.5)
    _apply_subsurf(col_obj, levels=subsurf_lv)
    objs.append(col_obj)

    # 5. Front-only Sculpted Barista Bib Apron (`m_apron`)
    if m_apron is not None:
        bm_ap = bmesh.new()
        y_rows = [
            (-0.22, hip_w + 0.022,   0.126, 0.14 * math.pi, 0.86 * math.pi),
            (-0.08, hip_w + 0.020,   0.118, 0.15 * math.pi, 0.85 * math.pi),
            ( 0.02, waist_w + 0.020, 0.110, 0.16 * math.pi, 0.84 * math.pi),
            ( 0.18, torso_w + 0.020, 0.118, 0.28 * math.pi, 0.72 * math.pi),
            ( 0.33, torso_w * 0.88,  0.110, 0.33 * math.pi, 0.67 * math.pi),
        ]
        u_ap = 6
        ap_thick = 0.007
        fg, bg = [], []
        for yv, rx, rz, a0, a1 in y_rows:
            fr, br = [], []
            for c in range(u_ap):
                ang = a0 + (a1 - a0) * (c / (u_ap - 1))
                ca, sa = math.cos(ang), math.sin(ang)
                fr.append(bm_ap.verts.new(w2b(ca * (rx + ap_thick), yv, sa * (rz + ap_thick) + 0.012)))
                br.append(bm_ap.verts.new(w2b(ca * rx, yv, sa * rz + 0.012)))
            fg.append(fr)
            bg.append(br)
        for r in range(len(y_rows) - 1):
            for c in range(u_ap - 1):
                bm_ap.faces.new((fg[r][c], fg[r][c + 1], fg[r + 1][c + 1], fg[r + 1][c]))
                bm_ap.faces.new((bg[r][c + 1], bg[r][c], bg[r + 1][c], bg[r + 1][c + 1]))
        for c in range(u_ap - 1):
            bm_ap.faces.new((bg[0][c], bg[0][c + 1], fg[0][c + 1], fg[0][c]))
            bm_ap.faces.new((fg[-1][c], fg[-1][c + 1], bg[-1][c + 1], bg[-1][c]))
        for r in range(len(y_rows) - 1):
            bm_ap.faces.new((bg[r][0], fg[r][0], fg[r + 1][0], bg[r + 1][0]))
            bm_ap.faces.new((fg[r][-1], bg[r][-1], bg[r + 1][-1], fg[r + 1][-1]))
        bmesh.ops.recalc_face_normals(bm_ap, faces=bm_ap.faces)
        ap_obj = create_mesh_object(f"{prefix}_ApronMesh", bm_ap, mat=m_apron, col=col, uv_scale=2.2, smooth=True)
        ensure_uv0_box_project(ap_obj.data, scale=2.2)
        _apply_subsurf(ap_obj, levels=subsurf_lv)
        objs.append(ap_obj)

    return _merge_objects_into(f"{prefix}_TorsoMesh", objs, col=col, parent=parent)


def _sculpted_forearm_merged(prefix, side_tag, f_rad, is_hero, is_rolled, m_top, m_skin, col, parent):
    """Builds ONE merged `{prefix}_{side_tag}ForearmMesh` with sleeve + visible turned-up cuff hem + forearm."""
    limb_segs = 10 if is_hero else 6
    subsurf_lv = 1
    objs = []

    if is_rolled:
        # 3/4 or rolled-up overshirt sleeve down to y=-0.105 with spherical elbow cap centered at y=0.000!
        sl_st = [
            (-0.115, f_rad * 1.18, f_rad * 1.16, 0.0, None),
            (-0.088, f_rad * 1.24, f_rad * 1.22, 0.0, None),  # visible turned-up cuff fold
            (-0.075, f_rad * 1.14, f_rad * 1.12, 0.0, None),
            ( 0.000, f_rad * 1.06, f_rad * 1.06, 0.0, None),  # elbow center sphere
            ( 0.015, f_rad * 0.90, f_rad * 0.90, 0.0, None),
            ( 0.026, f_rad * 0.56, f_rad * 0.56, 0.0, None),
            ( 0.032, f_rad * 0.22, f_rad * 0.22, 0.0, None),
        ]
        objs.append(_loft_stations(f"{prefix}_{side_tag}Sleeve", sl_st, limb_segs, m_top, col, subsurf_levels=subsurf_lv))
        arm_st = [
            (-0.266, f_rad * 0.24, f_rad * 0.22, 0.0, None),  # spherical wrist cap
            (-0.260, f_rad * 0.54, f_rad * 0.50, 0.0, None),
            (-0.250, f_rad * 0.72, f_rad * 0.68, 0.0, None),
            (-0.236, f_rad * 0.78, f_rad * 0.74, 0.0, None),
            (-0.145, f_rad * 0.94, f_rad * 0.92, 0.0, None),
            (-0.085, f_rad * 1.00, f_rad * 0.98, 0.0, None),
        ]
        objs.append(_loft_stations(f"{prefix}_{side_tag}BareArm", arm_st, limb_segs, m_skin, col, subsurf_levels=subsurf_lv))
    else:
        # Full-length sleeve cuffed neatly at wrist (y=-0.220) with spherical elbow cap at y=0.000!
        sl_st = [
            (-0.222, f_rad * 0.94, f_rad * 0.90, 0.0, None),
            (-0.198, f_rad * 1.00, f_rad * 0.96, 0.0, None),  # wrist cuff hem
            (-0.184, f_rad * 0.95, f_rad * 0.92, 0.0, None),
            (-0.090, f_rad * 1.06, f_rad * 1.04, 0.0, None),
            ( 0.000, f_rad * 1.04, f_rad * 1.04, 0.0, None),  # elbow center sphere
            ( 0.015, f_rad * 0.88, f_rad * 0.88, 0.0, None),
            ( 0.026, f_rad * 0.54, f_rad * 0.54, 0.0, None),
            ( 0.032, f_rad * 0.22, f_rad * 0.22, 0.0, None),
        ]
        objs.append(_loft_stations(f"{prefix}_{side_tag}Sleeve", sl_st, limb_segs, m_top, col, subsurf_levels=subsurf_lv))
        wrist_st = [
            (-0.266, f_rad * 0.24, f_rad * 0.22, 0.0, None),  # spherical wrist cap
            (-0.260, f_rad * 0.54, f_rad * 0.50, 0.0, None),
            (-0.250, f_rad * 0.72, f_rad * 0.68, 0.0, None),
            (-0.236, f_rad * 0.76, f_rad * 0.70, 0.0, None),
            (-0.205, f_rad * 0.82, f_rad * 0.76, 0.0, None),
        ]
        objs.append(_loft_stations(f"{prefix}_{side_tag}WristSkin", wrist_st, limb_segs, m_skin, col, subsurf_levels=subsurf_lv))

    return _merge_objects_into(f"{prefix}_{side_tag}ForearmMesh", objs, col=col, parent=parent)


def _sculpted_shin_and_shoe_merged(prefix, side_tag, is_hero, skirt, m_bot, m_skin, m_shoe, m_sole, col, parent):
    """
    Builds ONE merged `{prefix}_{side_tag}ShinMesh` containing:
      - Shin / trouser leg (with trouser hem cuff when not wearing skirt)
      - Sculpted sneaker/loafer upper vamp, tongue & heel collar (`m_shoe`)
      - Sculpted outsole/midsole rim (`m_sole`)
    """
    limb_segs = 10 if is_hero else 6
    subsurf_lv = 1
    shin_mat = m_skin if skirt else m_bot
    objs = []

    shin_st = [
        (-0.436, 0.032, 0.034, 0.0, None),  # ankle plug buried inside shoe
        (-0.396, 0.036, 0.038, 0.0, None),
        (-0.380, 0.044 if not skirt else 0.037, 0.046 if not skirt else 0.039, 0.0, None),  # trouser cuff hem
        (-0.220, 0.052 if not skirt else 0.046, 0.054 if not skirt else 0.048, 0.0, None),
        ( 0.000, 0.054 if not skirt else 0.050, 0.055 if not skirt else 0.051, 0.0, None),
        ( 0.052, 0.043, 0.045, 0.0, None),  # knee socket overlap
    ]
    objs.append(_loft_stations(f"{prefix}_{side_tag}ShinLeg", shin_st, limb_segs, shin_mat, col, subsurf_levels=subsurf_lv))

    # Sculpted Sneaker / Loafer Outsole + Midsole (`m_sole`)
    sole_st = [
        (-0.474, 0.044, 0.104, 0.042, None),
        (-0.464, 0.047, 0.108, 0.044, None),
        (-0.450, 0.047, 0.106, 0.043, None),
    ]
    objs.append(_loft_stations(f"{prefix}_{side_tag}ShoeSole", sole_st, limb_segs, m_sole, col, subsurf_levels=subsurf_lv))

    # Sculpted Shoe Upper Vamp, Toe Box & Padded Ankle Collar (`m_shoe`)
    vamp_st = [
        (-0.452, 0.045, 0.103, 0.042, None),
        (-0.436, 0.044, 0.092, 0.036, None),
        (-0.415, 0.041, 0.066, 0.018, None),
        (-0.396, 0.039, 0.048, 0.005, None),
        (-0.382, 0.038, 0.043, 0.000, None),
    ]
    objs.append(_loft_stations(f"{prefix}_{side_tag}ShoeUpper", vamp_st, limb_segs, m_shoe, col, subsurf_levels=subsurf_lv))

    return _merge_objects_into(f"{prefix}_{side_tag}ShinMesh", objs, col=col, parent=parent)


def _add_pivot(name, pos_three, rot_three=(0, 0, 0), parent=None, col=None):
    emp = bpy.data.objects.new(name, None)
    emp.location = w2b(*pos_three)
    emp.rotation_mode = "XYZ"
    emp.rotation_euler = rot_three_to_blender(*rot_three)
    if col is not None:
        col.objects.link(emp)
    if parent is not None:
        emp.parent = parent
    return emp


def build_articulated_human(
    prefix,
    col,
    pos_three=(0, 0, 0),
    yaw=0.0,
    gender="female",
    pose="standing",
    top_color=(0.92, 0.89, 0.84),
    bottom_color=(0.24, 0.27, 0.32),
    hair_color=(0.14, 0.11, 0.09),
    skin_color=None,
    apron_color=None,
    skirt=False,
    height_scale=1.0,
    detail="standard",
    top_tex="linen_neutral_albedo.jpg",
    bottom_tex="linen_neutral_albedo.jpg",
    apron_tex="linen_neutral_albedo.jpg",
    hair_style=None,
    rolled_sleeves=None,
    open_front=True,
):
    is_hero = (detail == "hero")
    is_female = (gender == "female")
    segs = 14 if is_hero else 8
    limb_segs = 10 if is_hero else 6
    subsurf_lv = 1

    if rolled_sleeves is None:
        rolled_sleeves = is_female or (apron_color is not None)

    # Warm natural matte-skin sRGB->Linear calibration (zero shiny plastic washout)
    if skin_color is None:
        skin_srgb = (216 / 255.0, 172 / 255.0, 146 / 255.0) if is_female else (206 / 255.0, 160 / 255.0, 134 / 255.0)
    else:
        skin_srgb = (min(0.860, skin_color[0] * 0.90), min(0.690, skin_color[1] * 0.82), min(0.585, skin_color[2] * 0.75))
    skin_lin = _srgb_tuple_to_linear(skin_srgb)
    hair_lin = _srgb_tuple_to_linear(hair_color)

    m_skin = _make_solid_mat(f"{prefix}_Skin", skin_lin, roughness=0.58, coat_weight=0.0, specular=0.28)
    m_top = _make_linen_mat(f"{prefix}_Top", top_tex, fallback_color_srgb=top_color, uv_scale=3.2)
    inner_fb = (0.72, 0.70, 0.68) if (is_female and is_hero) else (0.94, 0.93, 0.90)
    inner_tex = "linen_neutral_albedo.jpg" if (is_female and is_hero) else "linen_inner_tee.jpg"
    m_inner = _make_linen_mat(f"{prefix}_InnerTee", inner_tex, fallback_color_srgb=inner_fb, uv_scale=3.6)
    if is_female and is_hero:
        # Soft heather-taupe camisole on Dreamer matching 05-couple-layered-drinks.png
        bsdf_in = m_inner.node_tree.nodes.get("Principled BSDF")
        if bsdf_in:
            for lk in list(bsdf_in.inputs["Base Color"].links):
                m_inner.node_tree.links.remove(lk)
            bsdf_in.inputs["Base Color"].default_value = (*_srgb_tuple_to_linear((0.72, 0.70, 0.68)), 1.0)
    m_bot = _make_linen_mat(f"{prefix}_Bottom", bottom_tex, fallback_color_srgb=bottom_color, uv_scale=3.2)
    m_hair = _make_solid_mat(f"{prefix}_Hair", hair_lin, roughness=0.44, coat_weight=0.06, specular=0.38)
    m_shoe = _make_solid_mat(f"{prefix}_Shoe", (0.045, 0.046, 0.052) if not is_hero else (0.14, 0.14, 0.15), roughness=0.36, coat_weight=0.20)
    m_sole = _make_solid_mat(f"{prefix}_ShoeSole", (0.72, 0.70, 0.66) if (is_hero or "Patron" in prefix) else (0.18, 0.18, 0.20), roughness=0.58)
    m_apron = _make_linen_mat(f"{prefix}_Apron", apron_tex, fallback_color_srgb=apron_color, uv_scale=3.0) if apron_color else None

    root = _add_pivot(prefix, pos_three, rot_three=(0, yaw, 0), col=col)
    root.scale = (height_scale, height_scale, height_scale)

    shoulder_w = 0.172 if is_female else 0.200
    torso_w = 0.146 if is_female else 0.174
    waist_w = 0.118 if is_female else 0.146
    hip_w = 0.148 if is_female else 0.150

    arm_base_rx = 0.0
    fore_base_rx = 0.0
    if pose == "barstool":
        hip_y = 0.945  # seated cleanly ABOVE StoolSeat (top Y=0.7925m) so hips/thighs/skirt never clip cushion!
        thigh_rx, knee_rx = -1.28, 1.34
        arm_base_rx = -0.26
        fore_base_rx = 0.02
    elif pose == "lounge":
        hip_y = 0.50
        thigh_rx, knee_rx = -1.55, 1.48
    else:
        hip_y = 0.885
        thigh_rx, knee_rx = 0.0, 0.0

    # 1. Pelvis / Hips (`_Hips`) — merged pelvis + waistband + flowing pleated midi skirt (if skirt=True)
    hips = _add_pivot(f"{prefix}_Hips", (0, hip_y, 0), parent=root, col=col)
    pelvis_st = [
        (-0.085, hip_w * 0.68,  0.076, 0.0, None),
        (-0.050, hip_w * 0.88,  0.096, 0.0, None),
        ( 0.000, hip_w,         0.108, 0.0, None),
        ( 0.055, waist_w * 1.02, 0.094, 0.0, None),  # trouser/skirt waistband
        ( 0.092, waist_w * 1.00, 0.091, 0.0, None),
        ( 0.145, waist_w * 0.84, 0.076, 0.0, None),
    ]
    pelvis_parts = [_loft_stations(f"{prefix}_PelvisBase", pelvis_st, segs, m_bot, col, subsurf_levels=subsurf_lv)]
    if skirt:
        skirt_segs = 20 if is_hero else 16
        def pleat_fn(ang, vx, vy, vz, amp=0.0):
            r_mod = 1.0 + amp * math.cos(ang * 10.0)
            return vx * r_mod, vy, vz * r_mod
        if pose in ("barstool", "lounge"):
            # Seated skirt wraps cleanly around hips & both upper thighs (sleek tailored width, zero poke-through!)
            skirt_st = [
                (-0.36, hip_w * 1.50,  0.190, 0.398, lambda a, x, y, z: pleat_fn(a, x, y, z, 0.034)),
                (-0.18, hip_w * 1.54,  0.190, 0.398, lambda a, x, y, z: pleat_fn(a, x, y, z, 0.026)),
                (-0.13, hip_w * 1.52,  0.245, 0.195, lambda a, x, y, z: pleat_fn(a, x, y, z, 0.020)),
                (-0.08, hip_w * 1.46,  0.235, 0.110, lambda a, x, y, z: pleat_fn(a, x, y, z, 0.016)),
                ( 0.00, hip_w * 1.32,  0.195, 0.045, lambda a, x, y, z: pleat_fn(a, x, y, z, 0.010)),
                ( 0.08, waist_w * 1.04, 0.104, 0.000, None),
            ]
        else:
            skirt_st = [
                (-0.44, hip_w * 1.48,  0.180, 0.02, lambda a, x, y, z: pleat_fn(a, x, y, z, 0.045)),
                (-0.32, hip_w * 1.38,  0.166, 0.015, lambda a, x, y, z: pleat_fn(a, x, y, z, 0.036)),
                (-0.16, hip_w * 1.22,  0.144, 0.008, lambda a, x, y, z: pleat_fn(a, x, y, z, 0.024)),
                (-0.02, hip_w * 1.07,  0.118, 0.000, lambda a, x, y, z: pleat_fn(a, x, y, z, 0.012)),
                ( 0.08, waist_w * 1.03, 0.097, 0.000, None),
            ]
        pelvis_parts.append(_loft_stations(f"{prefix}_SkirtBase", skirt_st, skirt_segs, m_bot, col, subsurf_levels=subsurf_lv))
    _merge_objects_into(f"{prefix}_PelvisMesh", pelvis_parts, col=col, parent=hips)

    # 2. Spine & Tailored Multi-Layer Torso (`_Spine`) — 1 merged multi-material mesh
    spine = _add_pivot(f"{prefix}_Spine", (0, 0.08, 0), parent=hips, col=col)
    _sculpted_torso_merged(
        prefix, is_female, is_hero,
        shoulder_w, torso_w, waist_w, hip_w,
        m_top, m_inner, m_skin, m_apron, col, parent=spine, open_front=open_front,
    )

    # 3. Sculpted Head, Facial Features & Layered Hair (`_Head`) — lowered -0.055m to eliminate giraffe neck!
    head = _add_pivot(f"{prefix}_Head", (0, 0.395, 0), parent=spine, col=col)
    _sculpted_head_merged(prefix, is_female, is_hero, m_skin, m_hair, col, parent=head, hair_style=hair_style)

    # 4. Tailored Arms with Spherical Shoulder & Elbow Joint Caps + Wrist-Origin Relaxed Hands
    u_rad = 0.035 if is_female else 0.040
    f_rad = 0.029 if is_female else 0.033
    for side_tag, sx in [("Left", -1.0), ("Right", 1.0)]:
        arm_piv = _add_pivot(
            f"{prefix}_{side_tag}Arm",
            (sx * (shoulder_w - 0.018), 0.365, 0),
            rot_three=(arm_base_rx, 0.0, 0.0),
            parent=spine,
            col=col,
        )
        # Spherical elbow cap centered at y=-0.254 + sloped deltoid shoulder cap at y=0.000
        u_arm_st = [
            (-0.285, u_rad * 0.20, u_rad * 0.20, 0.0, None),  # spherical elbow dome (never pokes out!)
            (-0.278, u_rad * 0.50, u_rad * 0.50, 0.0, None),
            (-0.268, u_rad * 0.74, u_rad * 0.74, 0.0, None),
            (-0.254, u_rad * 0.86, u_rad * 0.86, 0.0, None),  # elbow pivot plane
            (-0.236, u_rad * 0.90, u_rad * 0.90, 0.0, None),
            (-0.130, u_rad * 0.96, u_rad * 0.96, 0.0, None),
            (-0.028, u_rad * 0.96, u_rad * 0.98, 0.0, None),
            ( 0.000, u_rad * 0.84, u_rad * 0.86, 0.0, None),  # shoulder dome
            ( 0.018, u_rad * 0.54, u_rad * 0.56, 0.0, None),
            ( 0.028, u_rad * 0.22, u_rad * 0.24, 0.0, None),
        ]
        _loft_stations(f"{prefix}_{side_tag}UpperArm", u_arm_st, limb_segs, m_top, col, parent=arm_piv, subsurf_levels=subsurf_lv)

        fore_piv = _add_pivot(
            f"{prefix}_{side_tag}Forearm",
            (0, -0.254, 0),
            rot_three=(fore_base_rx, 0.0, 0.0),
            parent=arm_piv,
            col=col,
        )
        _sculpted_forearm_merged(prefix, side_tag, f_rad, is_hero, rolled_sleeves, m_top, m_skin, col, parent=fore_piv)
        _sculpted_hand_merged(prefix, side_tag, sx, is_hero, m_skin, col, fore_piv=fore_piv)

    # 5. Articulated Legs + Merged Shin & Sculpted Sneaker/Loafer
    leg_x_off = 0.074 if (skirt and pose == "barstool") else 0.088
    thigh_scale = 0.86 if (skirt and pose == "barstool") else 1.0
    for side_tag, sx in [("Left", -1.0), ("Right", 1.0)]:
        leg_piv = _add_pivot(f"{prefix}_{side_tag}Leg", (sx * leg_x_off, -0.02, 0), rot_three=(thigh_rx, 0, 0), parent=hips, col=col)
        thigh_mat = m_skin if skirt else m_bot
        thigh_st = [
            (-0.448, 0.043 * thigh_scale, 0.045 * thigh_scale, 0.0, None),
            (-0.400, 0.054 * thigh_scale, 0.055 * thigh_scale, 0.0, None),
            (-0.200, 0.066 * thigh_scale, 0.068 * thigh_scale, 0.0, None),
            ( 0.000, 0.072 * thigh_scale, 0.074 * thigh_scale, 0.0, None),
            ( 0.042, 0.064 * thigh_scale, 0.066 * thigh_scale, 0.0, None),
            ( 0.072, 0.046 * thigh_scale, 0.048 * thigh_scale, 0.0, None),
        ]
        _loft_stations(f"{prefix}_{side_tag}Thigh", thigh_st, limb_segs, thigh_mat, col, parent=leg_piv, subsurf_levels=subsurf_lv)

        shin_piv = _add_pivot(f"{prefix}_{side_tag}Shin", (0, -0.40, 0), rot_three=(knee_rx, 0, 0), parent=leg_piv, col=col)
        _sculpted_shin_and_shoe_merged(prefix, side_tag, is_hero, skirt, m_bot, m_skin, m_shoe, m_sole, col, parent=shin_piv)

    return {
        "root": root,
        "hips": hips,
        "spine": spine,
        "head": head,
    }
