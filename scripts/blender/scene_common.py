"""
Shared coordinate conversion, procedural geometry builders, Pre-Baked 2K/4K CC0 PBR Material Library,
and Cycles OptiX lightmap baker for Silver Atrium Dream (Blender 4.4).

Three.js Y-up (+X East, +Y Up, +Z South) <-> Blender Z-up (+X East, -Y South, +Z Up)
With glTF export `export_yup=True`:
  Blender (X, Y, Z) -> glTF (X, Z, -Y)
  Therefore:
    w2b(x, y, z) = Vector((x, -z, y))
    Three rotation.y (yaw) == Blender rotation_euler.z
    Three rotation.x (pitch) == Blender rotation_euler.x
    Three rotation.z (roll) == -Blender rotation_euler.y
"""

import json
import math
import os
import bpy
import bmesh
from mathutils import Vector, Euler, Matrix

CACHE_ROOT = r"D:\AssetsCache\silver-atrium"
CATALOG_PATH = os.path.join(CACHE_ROOT, "catalog.json")
GENERATED_TEX_DIR = os.path.join(CACHE_ROOT, "generated")
PROCESSED_TEX_DIR = os.path.join(CACHE_ROOT, "processed_textures")


def w2b(x, y, z):
    return Vector((float(x), -float(z), float(y)))


def rot_three_to_blender(rx=0.0, ry=0.0, rz=0.0):
    return Euler((float(rx), -float(rz), float(ry)), "XYZ")


def ensure_collection(name, parent=None):
    if name in bpy.data.collections:
        col = bpy.data.collections[name]
    else:
        col = bpy.data.collections.new(name)
        if parent is None:
            bpy.context.scene.collection.children.link(col)
        else:
            parent.children.link(col)
    return col


def link_obj(obj, col):
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)
    return obj


def set_obj_three_transform(obj, pos=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1)):
    obj.location = w2b(*pos)
    obj.rotation_mode = "XYZ"
    obj.rotation_euler = rot_three_to_blender(*rot)
    obj.scale = (float(scale[0]), float(scale[2]), float(scale[1]))
    return obj


def ensure_uv0_box_project(mesh, scale=1.0):
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv_layer = mesh.uv_layers[0]
    uv_data = uv_layer.data
    verts = mesh.vertices
    for poly in mesh.polygons:
        n = poly.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for li in poly.loop_indices:
            v = verts[mesh.loops[li].vertex_index].co
            if az >= ax and az >= ay:
                u, w = v.x * scale, v.y * scale
            elif ax >= ay and ax >= az:
                u, w = v.y * scale, v.z * scale
            else:
                u, w = v.x * scale, v.z * scale
            uv_data[li].uv = (u, w)


def create_mesh_object(name, bm, mat=None, col=None, pos=(0, 0, 0), rot=(0, 0, 0), uv_scale=0.25, smooth=False):
    mesh = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()

    if not mesh.uv_layers:
        ensure_uv0_box_project(mesh, scale=uv_scale)
    for p in mesh.polygons:
        p.use_smooth = bool(smooth)

    obj = bpy.data.objects.new(name, mesh)
    if mat is not None:
        if isinstance(mat, (list, tuple)):
            for m in mat:
                mesh.materials.append(m)
        else:
            mesh.materials.append(mat)
    set_obj_three_transform(obj, pos=pos, rot=rot)
    if col is not None:
        col.objects.link(obj)
    else:
        bpy.context.scene.collection.objects.link(obj)
    return obj


def create_box(name, size_three, pos=(0, 0, 0), rot=(0, 0, 0), mat=None, col=None, uv_scale=0.25, bevel=0.0):
    sx, sy, sz = size_three
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(sx, sz, sy), verts=bm.verts)
    if bevel > 0.0:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=2, affect="EDGES")
    return create_mesh_object(name, bm, mat=mat, col=col, pos=pos, rot=rot, uv_scale=uv_scale, smooth=(bevel > 0.0))


def create_cylinder(name, r_top, r_bot, height, segs=24, pos=(0, 0, 0), rot=(0, 0, 0), mat=None, col=None, uv_scale=0.5, cap_ends=True, smooth=True):
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=cap_ends,
        cap_tris=False,
        segments=segs,
        radius1=r_bot,
        radius2=r_top,
        depth=height,
    )
    return create_mesh_object(name, bm, mat=mat, col=col, pos=pos, rot=rot, uv_scale=uv_scale, smooth=smooth)


def create_uv_sphere(name, radius, u_segs=24, v_segs=16, pos=(0, 0, 0), rot=(0, 0, 0), scale=(1, 1, 1), mat=None, col=None, smooth=True):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=u_segs, v_segments=v_segs, radius=radius)
    obj = create_mesh_object(name, bm, mat=mat, col=col, pos=pos, rot=rot, uv_scale=1.0, smooth=smooth)
    obj.scale = (scale[0], scale[2], scale[1])
    return obj


def create_torus(name, major_r, minor_r, major_segs=32, minor_segs=14, pos=(0, 0, 0), rot=(0, 0, 0), mat=None, col=None):
    """
    Creates a ring in Blender XY plane (== Three.js horizontal XZ plane when rot=(0,0,0)).
    NOTE:
      - For horizontal rings (elevator shaft rings, cab glow rings, cab handrail): use rot=(0, 0, 0).
      - For vertical XY rings facing Three.js +Z/-Z (e.g. train headlamp bezel): use rot=(math.pi * 0.5, 0, 0).
    """
    bm = bmesh.new()
    rings = []
    for i in range(major_segs):
        a = (i / major_segs) * math.pi * 2.0
        ca, sa = math.cos(a), math.sin(a)
        ring = []
        for j in range(minor_segs):
            b = (j / minor_segs) * math.pi * 2.0
            r = major_r + minor_r * math.cos(b)
            z = minor_r * math.sin(b)
            ring.append(bm.verts.new((r * ca, r * sa, z)))
        rings.append(ring)
    for i in range(major_segs):
        r0 = rings[i]
        r1 = rings[(i + 1) % major_segs]
        for j in range(minor_segs):
            j1 = (j + 1) % minor_segs
            bm.faces.new((r0[j], r1[j], r1[j1], r0[j1]))
    return create_mesh_object(name, bm, mat=mat, col=col, pos=pos, rot=rot, uv_scale=1.0, smooth=True)


def create_lathe(name, profile_ry, segs=32, pos=(0, 0, 0), rot=(0, 0, 0), mat=None, col=None, smooth=True):
    """
    profile_ry: list of (radius, y_three) pairs from bottom to top.
    Generates proper cylindrical UVs (u around circumference [0..1], v along profile [0..1]).
    """
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    rings = []
    total_pts = len(profile_ry)
    for idx, (r, y_val) in enumerate(profile_ry):
        ring = []
        rr = max(0.0001, float(r))
        for s in range(segs + 1):
            ang = (s / segs) * math.pi * 2.0
            v = bm.verts.new((rr * math.cos(ang), rr * math.sin(ang), float(y_val)))
            ring.append((v, s / segs, idx / max(1, total_pts - 1)))
        rings.append(ring)

    for i in range(total_pts - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        for s in range(segs):
            v00, u00, w00 = r0[s]
            v01, u01, w01 = r0[s + 1]
            v11, u11, w11 = r1[s + 1]
            v10, u10, w10 = r1[s]
            if v00 == v01 or v10 == v11:
                continue
            try:
                f = bm.faces.new((v00, v01, v11, v10))
                f.loops[0][uv_layer].uv = (u00, w00)
                f.loops[1][uv_layer].uv = (u01, w01)
                f.loops[2][uv_layer].uv = (u11, w11)
                f.loops[3][uv_layer].uv = (u10, w10)
            except ValueError:
                pass

    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    return create_mesh_object(name, bm, mat=mat, col=col, pos=pos, rot=rot, smooth=smooth)


def create_mitered_sweep(name, pts_xz, profile_ny, mat=None, col=None, closed_caps=True):
    """
    Matches FoldedCafeAndCouple.js buildMiteredSweepGeometry:
      pts_xz: list of [x, z] in Three.js world space
      profile_ny: list of [normalOffset, y_three] pairs
    """
    n_pts = len(pts_xz)
    n_prof = len(profile_ny)
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    segs = []
    for i in range(n_pts - 1):
        dx = pts_xz[i + 1][0] - pts_xz[i][0]
        dz = pts_xz[i + 1][1] - pts_xz[i][1]
        ln = max(1e-6, math.hypot(dx, dz))
        tx, tz = dx / ln, dz / ln
        nx, nz = tz, -tx
        segs.append((tx, tz, nx, nz, ln))

    station_rings = []
    cum_len = 0.0
    for i in range(n_pts):
        px, pz = pts_xz[i]
        if i == 0:
            mx, mz = segs[0][2], segs[0][3]
        elif i == n_pts - 1:
            mx, mz = segs[-1][2], segs[-1][3]
            cum_len += segs[i - 1][4]
        else:
            n0x, n0z = segs[i - 1][2], segs[i - 1][3]
            n1x, n1z = segs[i][2], segs[i][3]
            bx, bz = n0x + n1x, n0z + n1z
            bl = max(1e-6, math.hypot(bx, bz))
            bx, bz = bx / bl, bz / bl
            dot = max(0.35, bx * n0x + bz * n0z)
            mx, mz = bx / dot, bz / dot
            cum_len += segs[i - 1][4]

        ring = []
        for j, (n_off, y_val) in enumerate(profile_ny):
            wx = px + mx * n_off
            wz = pz + mz * n_off
            v = bm.verts.new(w2b(wx, y_val, wz))
            ring.append((v, cum_len * 0.4, j / max(1, n_prof)))
        station_rings.append(ring)

    for i in range(n_pts - 1):
        r0 = station_rings[i]
        r1 = station_rings[i + 1]
        for j in range(n_prof):
            j1 = (j + 1) % n_prof
            v00, u00, w00 = r0[j]
            v01, u01, w01 = r0[j1]
            v11, u11, w11 = r1[j1]
            v10, u10, w10 = r1[j]
            try:
                f = bm.faces.new((v00, v10, v11, v01))
                f.loops[0][uv_layer].uv = (u00, w00)
                f.loops[1][uv_layer].uv = (u10, w10)
                f.loops[2][uv_layer].uv = (u11, w11)
                f.loops[3][uv_layer].uv = (u01, w01)
            except ValueError:
                pass

    if closed_caps:
        try:
            bm.faces.new([item[0] for item in reversed(station_rings[0])])
            bm.faces.new([item[0] for item in station_rings[-1]])
        except ValueError:
            pass

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return create_mesh_object(name, bm, mat=mat, col=col, smooth=False)


def _sample_catmull_rom(pts_three, steps_per_seg=6):
    def catmull(p0, p1, p2, p3, t):
        t2, t3 = t * t, t * t * t
        return 0.5 * (
            (2.0 * p1)
            + (-p0 + p2) * t
            + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
            + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
        )

    vecs = [Vector(p) for p in pts_three]
    if len(vecs) >= 3 and steps_per_seg > 1:
        sampled = []
        for i in range(len(vecs) - 1):
            p0 = vecs[max(0, i - 1)]
            p1 = vecs[i]
            p2 = vecs[i + 1]
            p3 = vecs[min(len(vecs) - 1, i + 2)]
            for s in range(steps_per_seg):
                sampled.append(catmull(p0, p1, p2, p3, s / steps_per_seg))
        sampled.append(vecs[-1])
        return sampled
    return vecs


def create_tube_along_points(name, pts_three, radius, radial_segs=10, mat=None, col=None, cap_ends=True, taper_fn=None, steps_per_seg=6):
    """Sweeps a circular cross-section along 3D polyline/spline points in Three.js space."""
    sampled = _sample_catmull_rom(pts_three, steps_per_seg=steps_per_seg)

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    rings = []
    n_pts = len(sampled)
    for i, pt in enumerate(sampled):
        if i == 0:
            tangent = (sampled[1] - sampled[0]).normalized()
        elif i == n_pts - 1:
            tangent = (sampled[-1] - sampled[-2]).normalized()
        else:
            tangent = (sampled[i + 1] - sampled[i - 1]).normalized()
        up_ref = Vector((0, 0, 1)) if abs(tangent.z) < 0.9 else Vector((1, 0, 0))
        binorm = tangent.cross(up_ref).normalized()
        norm = binorm.cross(tangent).normalized()

        frac = i / max(1, n_pts - 1)
        r = radius * (taper_fn(frac) if taper_fn else 1.0)
        ring = []
        for s in range(radial_segs):
            a = (s / radial_segs) * math.pi * 2.0
            offset = norm * (math.cos(a) * r) + binorm * (math.sin(a) * r)
            wp = pt + offset
            ring.append((bm.verts.new(w2b(wp.x, wp.y, wp.z)), s / radial_segs, frac))
        rings.append(ring)

    for i in range(n_pts - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        for s in range(radial_segs):
            s1 = (s + 1) % radial_segs
            v00, u00, w00 = r0[s]
            v01, u01, w01 = r0[s1]
            v11, u11, w11 = r1[s1]
            v10, u10, w10 = r1[s]
            f = bm.faces.new((v00, v01, v11, v10))
            f.loops[0][uv_layer].uv = (u00, w00)
            f.loops[1][uv_layer].uv = (u01, w01)
            f.loops[2][uv_layer].uv = (u11, w11)
            f.loops[3][uv_layer].uv = (u10, w10)

    if cap_ends:
        bm.faces.new([item[0] for item in reversed(rings[0])])
        bm.faces.new([item[0] for item in rings[-1]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return create_mesh_object(name, bm, mat=mat, col=col, smooth=True)


def create_chamfered_girder_along_points(
    name,
    pts_three,
    width,
    depth,
    chamfer=0.05,
    mat=None,
    col=None,
    cap_ends=True,
    taper_fn=None,
    steps_per_seg=4,
    up_hint=(0.0, 0.0, 1.0),
):
    """
    Sweeps a crisp 8-point chamfered rectangular architectural box-girder along 3D points
    in Three.js space (flat-shaded crisp architectural bevels — replaces 8-gon PVC tubes!).
    """
    sampled = _sample_catmull_rom(pts_three, steps_per_seg=steps_per_seg)
    hw, hd = width * 0.5, depth * 0.5
    ch = min(chamfer, hw * 0.45, hd * 0.45)

    # 8-point chamfered box cross-section in local (right, normal) plane
    prof_2d = [
        (hw, hd - ch),
        (hw - ch, hd),
        (-hw + ch, hd),
        (-hw, hd - ch),
        (-hw, -hd + ch),
        (-hw + ch, -hd),
        (hw - ch, -hd),
        (hw, -hd + ch),
    ]
    m_prof = len(prof_2d)

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    rings = []
    n_pts = len(sampled)
    cum_len = 0.0
    up_vec_default = Vector(up_hint).normalized()

    for i, pt in enumerate(sampled):
        if i > 0:
            cum_len += (pt - sampled[i - 1]).length
        if i == 0:
            tangent = (sampled[1] - sampled[0]).normalized()
        elif i == n_pts - 1:
            tangent = (sampled[-1] - sampled[-2]).normalized()
        else:
            tangent = (sampled[i + 1] - sampled[i - 1]).normalized()

        ref = up_vec_default
        if abs(tangent.dot(ref)) > 0.92:
            ref = Vector((1, 0, 0)) if abs(tangent.x) < 0.8 else Vector((0, 1, 0))
        right = tangent.cross(ref).normalized()
        norm = right.cross(tangent).normalized()

        frac = i / max(1, n_pts - 1)
        sc = taper_fn(frac) if taper_fn else 1.0
        ring = []
        for pidx, (px, py) in enumerate(prof_2d):
            wp = pt + right * (px * sc) + norm * (py * sc)
            ring.append((bm.verts.new(w2b(wp.x, wp.y, wp.z)), cum_len * 0.35, pidx / m_prof))
        rings.append(ring)

    for i in range(n_pts - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        for s in range(m_prof):
            s1 = (s + 1) % m_prof
            v00, u00, w00 = r0[s]
            v01, u01, w01 = r0[s1]
            v11, u11, w11 = r1[s1]
            v10, u10, w10 = r1[s]
            w01_fix = 1.0 if s1 == 0 else w01
            w11_fix = 1.0 if s1 == 0 else w11
            f = bm.faces.new((v00, v01, v11, v10))
            f.loops[0][uv_layer].uv = (u00, w00)
            f.loops[1][uv_layer].uv = (u01, w01_fix)
            f.loops[2][uv_layer].uv = (u11, w11_fix)
            f.loops[3][uv_layer].uv = (u10, w10)

    if cap_ends:
        bm.faces.new([item[0] for item in reversed(rings[0])])
        bm.faces.new([item[0] for item in rings[-1]])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return create_mesh_object(name, bm, mat=mat, col=col, smooth=False)


def create_slab_with_holes(name, outer_xz, holes_xz, thickness, y_top, mat=None, col=None):
    """Creates a clean architectural slab at y_top (extruded downward by thickness) with polygonal cutouts."""
    curve_data = bpy.data.curves.new(name + "_curve", type="CURVE")
    curve_data.dimensions = "2D"
    curve_data.fill_mode = "BOTH"
    curve_data.extrude = thickness * 0.5
    curve_data.bevel_depth = 0.0

    def add_spline(pts):
        sp = curve_data.splines.new("POLY")
        sp.points.add(len(pts) - 1)
        for idx, (px, pz) in enumerate(pts):
            sp.points[idx].co = (float(px), -float(pz), 0.0, 1.0)
        sp.use_cyclic_u = True

    add_spline(outer_xz)
    for hole in holes_xz:
        add_spline(hole)

    curve_obj = bpy.data.objects.new(name + "_tmp", curve_data)
    bpy.context.scene.collection.objects.link(curve_obj)
    bpy.context.view_layer.update()

    depsgraph = bpy.context.evaluated_depsgraph_get()
    eval_obj = curve_obj.evaluated_get(depsgraph)
    mesh = bpy.data.meshes.new_from_object(eval_obj)
    mesh.name = name

    bpy.data.objects.remove(curve_obj, do_unlink=True)
    bpy.data.curves.remove(curve_data, do_unlink=True)

    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.translate(bm, verts=bm.verts, vec=(0.0, 0.0, y_top - thickness * 0.5))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    ensure_uv0_box_project(mesh, scale=0.14)
    obj = bpy.data.objects.new(name, mesh)
    if mat is not None:
        mesh.materials.append(mat)
    if col is not None:
        col.objects.link(obj)
    else:
        bpy.context.scene.collection.objects.link(obj)
    return obj


def strip_hidden_outer_faces(obj, min_z_blender=-0.42, max_abs_x=38.35, max_abs_y=44.35):
    """
    Deletes underground bottom faces (e.g. FloorBase bottom y=-0.5 -> z_blender=-0.5) and
    outward-facing perimeter envelope backfaces before UV1 lightmap packing.
    Doubles/triples lightmap texel density on visible interior architectural surfaces!
    """
    if obj is None or obj.type != "MESH":
        return
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.faces.ensure_lookup_table()
    mw = obj.matrix_world
    rot_mat = mw.to_3x3()

    to_delete = []
    for f in bm.faces:
        wc = mw @ f.calc_center_median()
        wn = (rot_mat @ f.normal).normalized()
        # 1. Underground downward-facing face (FloorBase underside z=-0.5)
        if wc.z <= min_z_blender and wn.z < -0.85:
            to_delete.append(f)
            continue
        # 2. Outer East/West building hull backfaces facing away from atrium interior
        if wc.x >= max_abs_x and wn.x > 0.85:
            to_delete.append(f)
            continue
        if wc.x <= -max_abs_x and wn.x < -0.85:
            to_delete.append(f)
            continue
        # 3. Outer North/South building hull backfaces facing away from atrium interior
        if wc.y >= max_abs_y and wn.y > 0.85:
            to_delete.append(f)
            continue
        if wc.y <= -max_abs_y and wn.y < -0.85:
            to_delete.append(f)
            continue

    if to_delete:
        bmesh.ops.delete(bm, geom=to_delete, context="FACES")
        bm.to_mesh(obj.data)
        obj.data.update()
    bm.free()


# ---------------------------------------------------------------------------
# Direct glTF-Safe Pre-Baked 2K/4K Material Library
# (ZERO ShaderNodeMix / ZERO ShaderNodeMath — 100% direct TexImage -> Principled BSDF!)
# ---------------------------------------------------------------------------

def _load_img(path, colorspace="sRGB"):
    if not path or not os.path.exists(path):
        return None
    # Key by full path basename; avoid collision by checking filepath
    for existing in bpy.data.images:
        if os.path.abspath(existing.filepath) == os.path.abspath(path):
            existing.colorspace_settings.name = colorspace
            return existing
    img = bpy.data.images.load(path, check_existing=True)
    img.colorspace_settings.name = colorspace
    return img


class MaterialLibrary:
    def __init__(self):
        with open(CATALOG_PATH, "r", encoding="utf-8") as f:
            self.catalog = json.load(f)
        self.mats = {}
        self._build_all()

    def _simple_pbr(
        self,
        mat_name,
        color=(0.88, 0.90, 0.93),
        metallic=0.0,
        roughness=0.30,
        alpha=1.0,
        emission=None,
        emission_strength=0.0,
        coat_weight=0.0,
        ior=1.45,
    ):
        if mat_name in self.mats:
            return self.mats[mat_name]
        mat = bpy.data.materials.new(mat_name)
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
        bsdf.inputs["Metallic"].default_value = float(metallic)
        bsdf.inputs["Roughness"].default_value = float(roughness)
        bsdf.inputs["Alpha"].default_value = float(alpha)
        bsdf.inputs["IOR"].default_value = float(ior)
        if "Coat Weight" in bsdf.inputs:
            bsdf.inputs["Coat Weight"].default_value = float(coat_weight)
            bsdf.inputs["Coat Roughness"].default_value = 0.03
        if emission is not None and emission_strength > 0.0:
            bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
            bsdf.inputs["Emission Strength"].default_value = float(emission_strength)
        if alpha < 0.99:
            mat.blend_method = "BLEND"
        self.mats[mat_name] = mat
        return mat

    def _direct_image_pbr(
        self,
        mat_name,
        albedo_path=None,
        normal_path=None,
        rough_path=None,
        metal_path=None,
        fallback_color=(0.90, 0.92, 0.95),
        metallic=0.0,
        roughness=0.28,
        normal_strength=0.45,
        emission_map=False,
        emission_strength=0.0,
        uv_scale=(1.0, 1.0),
        alpha=1.0,
        use_albedo_alpha=False,
        coat_weight=0.0,
    ):
        """
        Wires pre-baked textures DIRECTLY to Principled BSDF without ANY ShaderNodeMix or ShaderNodeMath
        so Khronos Blender glTF 2.0 exporter preserves 100% of color grading and roughness calibration.
        """
        if mat_name in self.mats:
            return self.mats[mat_name]
        mat = bpy.data.materials.new(mat_name)
        mat.use_nodes = True
        nt = mat.node_tree
        nt.nodes.clear()

        out = nt.nodes.new("ShaderNodeOutputMaterial")
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

        bsdf.inputs["Base Color"].default_value = (*fallback_color, 1.0)
        bsdf.inputs["Metallic"].default_value = 1.0 if metal_path else float(metallic)
        bsdf.inputs["Roughness"].default_value = 1.0 if rough_path else float(roughness)
        bsdf.inputs["Alpha"].default_value = float(alpha)
        if "Coat Weight" in bsdf.inputs and coat_weight > 0.0:
            bsdf.inputs["Coat Weight"].default_value = float(coat_weight)
            bsdf.inputs["Coat Roughness"].default_value = 0.03

        if alpha < 0.99 or use_albedo_alpha:
            mat.blend_method = "BLEND"

        use_mapping = abs(uv_scale[0] - 1.0) > 1e-4 or abs(uv_scale[1] - 1.0) > 1e-4
        vec_out = None
        if use_mapping:
            tc = nt.nodes.new("ShaderNodeTexCoord")
            mp = nt.nodes.new("ShaderNodeMapping")
            mp.inputs["Scale"].default_value = (float(uv_scale[0]), float(uv_scale[1]), 1.0)
            nt.links.new(tc.outputs["UV"], mp.inputs["Vector"])
            vec_out = mp.outputs["Vector"]

        a_img = _load_img(albedo_path, "sRGB")
        if a_img:
            t = nt.nodes.new("ShaderNodeTexImage")
            t.image = a_img
            if vec_out is not None:
                nt.links.new(vec_out, t.inputs["Vector"])
            nt.links.new(t.outputs["Color"], bsdf.inputs["Base Color"])
            if use_albedo_alpha:
                nt.links.new(t.outputs["Alpha"], bsdf.inputs["Alpha"])
            if emission_map and emission_strength > 0.0:
                nt.links.new(t.outputs["Color"], bsdf.inputs["Emission Color"])
                bsdf.inputs["Emission Strength"].default_value = float(emission_strength)

        r_img = _load_img(rough_path, "Non-Color")
        if r_img:
            rt = nt.nodes.new("ShaderNodeTexImage")
            rt.image = r_img
            if vec_out is not None:
                nt.links.new(vec_out, rt.inputs["Vector"])
            nt.links.new(rt.outputs["Color"], bsdf.inputs["Roughness"])

        m_img = _load_img(metal_path, "Non-Color")
        if m_img:
            mt = nt.nodes.new("ShaderNodeTexImage")
            mt.image = m_img
            if vec_out is not None:
                nt.links.new(vec_out, mt.inputs["Vector"])
            nt.links.new(mt.outputs["Color"], bsdf.inputs["Metallic"])

        n_img = _load_img(normal_path, "Non-Color")
        if n_img and normal_strength > 0.0:
            ntex = nt.nodes.new("ShaderNodeTexImage")
            ntex.image = n_img
            if vec_out is not None:
                nt.links.new(vec_out, ntex.inputs["Vector"])
            nm = nt.nodes.new("ShaderNodeNormalMap")
            nm.inputs["Strength"].default_value = float(normal_strength)
            nt.links.new(ntex.outputs["Color"], nm.inputs["Color"])
            nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])

        self.mats[mat_name] = mat
        return mat

    def _build_all(self):
        # 1. Pre-baked Silver-Pearl Architectural Terrazzo & Pearl Stone (Direct Image -> Principled BSDF!)
        self._direct_image_pbr(
            "TerrazzoFloor",
            albedo_path=os.path.join(PROCESSED_TEX_DIR, "terrazzo_silver_albedo.jpg"),
            normal_path=os.path.join(PROCESSED_TEX_DIR, "terrazzo_silver_normal.jpg"),
            rough_path=os.path.join(PROCESSED_TEX_DIR, "terrazzo_silver_rough.png"),
            metallic=0.04,
            normal_strength=0.32,
            uv_scale=(1.6, 1.6),
            coat_weight=0.18,
        )
        self._direct_image_pbr(
            "MezzanineDeck",
            albedo_path=os.path.join(PROCESSED_TEX_DIR, "terrazzo_mezz_albedo.jpg"),
            normal_path=os.path.join(PROCESSED_TEX_DIR, "terrazzo_silver_normal.jpg"),
            rough_path=os.path.join(PROCESSED_TEX_DIR, "terrazzo_silver_rough.png"),
            metallic=0.04,
            normal_strength=0.28,
            uv_scale=(1.5, 1.5),
            coat_weight=0.15,
        )
        self._direct_image_pbr(
            "PearlStone",
            albedo_path=os.path.join(PROCESSED_TEX_DIR, "pearl_stone_albedo.jpg"),
            normal_path=os.path.join(PROCESSED_TEX_DIR, "pearl_stone_normal.jpg"),
            rough_path=os.path.join(PROCESSED_TEX_DIR, "pearl_stone_rough.png"),
            metallic=0.03,
            normal_strength=0.25,
            uv_scale=(1.2, 1.2),
            coat_weight=0.22,
        )

        # 2. Clean Brushed Aluminum, Satin Steel & Silver-White Architectural Cladding
        self._direct_image_pbr(
            "BrushedSilver",
            albedo_path=os.path.join(GENERATED_TEX_DIR, "brushed_silver_albedo.png"),
            normal_path=os.path.join(GENERATED_TEX_DIR, "brushed_silver_normal.png"),
            rough_path=os.path.join(GENERATED_TEX_DIR, "brushed_silver_rough.png"),
            metallic=0.32,
            normal_strength=0.26,
            uv_scale=(0.8, 0.8),
        )
        self._direct_image_pbr(
            "SatinSteel",
            albedo_path=os.path.join(GENERATED_TEX_DIR, "brushed_silver_albedo.png"),
            normal_path=os.path.join(GENERATED_TEX_DIR, "brushed_silver_normal.png"),
            rough_path=os.path.join(GENERATED_TEX_DIR, "brushed_silver_rough.png"),
            metallic=0.45,
            normal_strength=0.22,
            uv_scale=(1.0, 1.0),
        )
        self._direct_image_pbr(
            "MatteWhiteArch",
            albedo_path=os.path.join(GENERATED_TEX_DIR, "arch_panel_albedo.png"),
            normal_path=os.path.join(GENERATED_TEX_DIR, "arch_panel_normal.png"),
            rough_path=os.path.join(GENERATED_TEX_DIR, "arch_panel_rough.png"),
            metallic=0.05,
            normal_strength=0.28,
            uv_scale=(0.6, 0.6),
        )

        # 3. Pre-baked Organic Fabrics, Dark Walnut, Garden Soil & River Cobble
        self._direct_image_pbr(
            "IvoryBoucle",
            albedo_path=os.path.join(PROCESSED_TEX_DIR, "ivory_boucle_albedo.jpg"),
            normal_path=os.path.join(PROCESSED_TEX_DIR, "ivory_boucle_normal.jpg"),
            rough_path=os.path.join(PROCESSED_TEX_DIR, "ivory_boucle_rough.png"),
            metallic=0.0,
            normal_strength=0.55,
            uv_scale=(3.2, 3.2),
        )
        self._direct_image_pbr(
            "WalnutWood",
            albedo_path=os.path.join(PROCESSED_TEX_DIR, "walnut_dark_albedo.jpg"),
            normal_path=os.path.join(PROCESSED_TEX_DIR, "walnut_dark_normal.jpg"),
            rough_path=os.path.join(PROCESSED_TEX_DIR, "walnut_dark_rough.png"),
            metallic=0.03,
            normal_strength=0.42,
            uv_scale=(1.8, 1.8),
            coat_weight=0.25,
        )
        self._direct_image_pbr(
            "GardenSoil",
            albedo_path=os.path.join(PROCESSED_TEX_DIR, "garden_soil_albedo.jpg"),
            normal_path=os.path.join(PROCESSED_TEX_DIR, "garden_soil_normal.jpg"),
            rough_path=os.path.join(PROCESSED_TEX_DIR, "garden_soil_rough.png"),
            metallic=0.0,
            normal_strength=0.65,
            uv_scale=(4.5, 4.5),
        )
        self._direct_image_pbr(
            "RiverCobble",
            albedo_path=os.path.join(PROCESSED_TEX_DIR, "river_cobble_albedo.jpg"),
            normal_path=os.path.join(PROCESSED_TEX_DIR, "river_cobble_normal.jpg"),
            rough_path=os.path.join(PROCESSED_TEX_DIR, "river_cobble_rough.png"),
            metallic=0.02,
            normal_strength=0.38,
            uv_scale=(1.5, 1.5),
        )
        self._direct_image_pbr(
            "GardenMoss",
            albedo_path=os.path.join(PROCESSED_TEX_DIR, "moss_evergreen_albedo.jpg"),
            normal_path=os.path.join(PROCESSED_TEX_DIR, "moss_evergreen_normal.jpg"),
            rough_path=os.path.join(PROCESSED_TEX_DIR, "moss_evergreen_rough.png"),
            fallback_color=(0.035, 0.12, 0.032),
            metallic=0.0,
            roughness=0.84,
            normal_strength=0.95,
            uv_scale=(4.6, 4.6),
        )

        # 4. Specialty Metals
        self._simple_pbr("ChampagneTitanium", color=(0.88, 0.89, 0.91), metallic=0.44, roughness=0.25)
        self._simple_pbr("MirrorChrome", color=(0.93, 0.95, 0.98), metallic=0.96, roughness=0.04, coat_weight=0.45)
        self._simple_pbr("DarkAnodized", color=(0.18, 0.20, 0.24), metallic=0.38, roughness=0.36)
        self._simple_pbr("HandrailBlack", color=(0.08, 0.09, 0.11), metallic=0.12, roughness=0.34)
        self._simple_pbr("BogieSteel", color=(0.21, 0.23, 0.27), metallic=0.84, roughness=0.34)
        self._simple_pbr("PolishedRail", color=(0.72, 0.75, 0.79), metallic=0.95, roughness=0.14)
        self._simple_pbr("VintageBrass", color=(0.84, 0.68, 0.36), metallic=0.90, roughness=0.18)

        # 5. Thin Low-Iron Architectural Glass (alpha = 0.09..0.12, zero milky whiteout!)
        self._simple_pbr("BalustradeGlass", color=(0.90, 0.95, 0.99), metallic=0.06, roughness=0.035, alpha=0.11, coat_weight=1.0)
        self._simple_pbr("ElevatorGlass", color=(0.91, 0.96, 1.00), metallic=0.08, roughness=0.03, alpha=0.10, coat_weight=1.0)
        self._simple_pbr("VitrineGlass", color=(0.91, 0.96, 0.99), metallic=0.06, roughness=0.03, alpha=0.10, coat_weight=1.0)
        self._simple_pbr("ClerestoryGlass", color=(0.96, 0.98, 1.00), metallic=0.04, roughness=0.08, alpha=0.11, emission=(0.95, 0.97, 1.0), emission_strength=0.22)
        self._simple_pbr("TableGlass", color=(0.86, 0.93, 0.96), metallic=0.05, roughness=0.04, alpha=0.20, coat_weight=1.0)
        self._simple_pbr("TrainWindowGlass", color=(0.12, 0.16, 0.20), metallic=0.16, roughness=0.045, alpha=0.52, coat_weight=0.9)

        # Translucent Tinted Apothecary Glass Bottles for Back-Bar Shelving
        self._simple_pbr("ApothecaryAmberGlass", color=(0.74, 0.40, 0.09), metallic=0.04, roughness=0.045, alpha=0.38, coat_weight=1.0)
        self._simple_pbr("ApothecaryEmeraldGlass", color=(0.15, 0.42, 0.26), metallic=0.04, roughness=0.045, alpha=0.36, coat_weight=1.0)
        self._simple_pbr("ApothecaryClearGlass", color=(0.89, 0.94, 0.98), metallic=0.04, roughness=0.035, alpha=0.24, coat_weight=1.0)
        self._simple_pbr("ApothecarySmokyGlass", color=(0.35, 0.34, 0.38), metallic=0.05, roughness=0.045, alpha=0.38, coat_weight=1.0)

        # 6. Emissive Architectural Accents
        self._simple_pbr("WarmCoveGlow", color=(1.0, 0.96, 0.88), metallic=0.0, roughness=0.2, emission=(1.0, 0.95, 0.84), emission_strength=1.25)
        self._simple_pbr("CafeShelfLed", color=(1.0, 0.96, 0.86), metallic=0.0, roughness=0.25, emission=(1.0, 0.94, 0.82), emission_strength=0.80)
        self._simple_pbr("CoolSilverGlow", color=(0.95, 0.98, 1.0), metallic=0.0, roughness=0.2, emission=(0.93, 0.97, 1.0), emission_strength=1.45)
        self._simple_pbr("HeadlampGlow", color=(1.0, 0.96, 0.86), metallic=0.0, roughness=0.10, emission=(1.0, 0.92, 0.72), emission_strength=2.6)

        # 7. Generated Detail Textures (Train Rivets, Engraved Roster, Museum Plaque, Escalator Tread, Menu)
        self._direct_image_pbr(
            "TrainMirrorRivets",
            albedo_path=None,
            fallback_color=(0.91, 0.93, 0.96),
            normal_path=os.path.join(GENERATED_TEX_DIR, "train_rivets_normal.png"),
            rough_path=os.path.join(GENERATED_TEX_DIR, "train_rivets_rough.png"),
            metallic=0.97,
            normal_strength=0.22,
            coat_weight=0.40,
        )
        self._direct_image_pbr(
            "TrainEngravedRoster",
            albedo_path=os.path.join(GENERATED_TEX_DIR, "train_roster_albedo.png"),
            normal_path=os.path.join(GENERATED_TEX_DIR, "train_roster_normal.png"),
            rough_path=os.path.join(GENERATED_TEX_DIR, "train_roster_rough.png"),
            metal_path=os.path.join(GENERATED_TEX_DIR, "train_roster_metal.png"),
            normal_strength=0.45,
        )
        self._direct_image_pbr(
            "TrainMuseumPlaque",
            albedo_path=os.path.join(GENERATED_TEX_DIR, "train_plaque_albedo.png"),
            normal_path=os.path.join(GENERATED_TEX_DIR, "train_plaque_normal.png"),
            metallic=0.42,
            roughness=0.24,
            normal_strength=0.45,
        )
        self._direct_image_pbr(
            "EscalatorTread",
            albedo_path=os.path.join(GENERATED_TEX_DIR, "escalator_tread_albedo.png"),
            normal_path=os.path.join(GENERATED_TEX_DIR, "escalator_tread_normal.png"),
            metallic=0.44,
            roughness=0.36,
            normal_strength=0.72,
        )
        self._direct_image_pbr(
            "CafeMenuGlyph",
            albedo_path=os.path.join(GENERATED_TEX_DIR, "cafe_menu_glyph.png"),
            metallic=0.05,
            roughness=0.28,
            emission_map=True,
            emission_strength=0.22,
        )

        # 8. Signature Layered Drinks Materials (Mango Coconut Dew & Strawberry Sparkling)
        self._simple_pbr("MangoGlassShell", color=(0.98, 0.99, 1.0), metallic=0.02, roughness=0.03, alpha=0.08, coat_weight=1.0, ior=1.50)
        self._simple_pbr("StrawberryGlassShell", color=(0.98, 0.99, 1.0), metallic=0.02, roughness=0.03, alpha=0.08, coat_weight=1.0, ior=1.50)
        self._simple_pbr("DrinkCoaster", color=(0.76, 0.79, 0.83), metallic=0.68, roughness=0.24)
        self._simple_pbr("DrinkCoasterPad", color=(0.24, 0.26, 0.30), metallic=0.05, roughness=0.65)

        self._direct_image_pbr(
            "MangoPureeSwirl",
            albedo_path=os.path.join(GENERATED_TEX_DIR, "mango_swirl_albedo.png"),
            metallic=0.0,
            roughness=0.14,
            emission_map=True,
            emission_strength=0.08,
            coat_weight=0.55,
        )
        # Thin translucent coconut milk glaze (coconut_glaze_albedo.png alpha ~0.46 * 0.64 JS = ~0.30 effective glaze!)
        self._direct_image_pbr(
            "CoconutMilk",
            albedo_path=os.path.join(GENERATED_TEX_DIR, "coconut_glaze_albedo.png"),
            metallic=0.0,
            roughness=0.16,
            alpha=1.0,
            use_albedo_alpha=True,
            coat_weight=0.35,
        )
        # Snow-white #FFFFFF rich cream core & velvety upper cream cap behind the gleaming sago pearls
        self._simple_pbr("CoconutCreamRich", color=(0.985, 0.985, 0.975), metallic=0.0, roughness=0.18, alpha=0.96, emission=(0.98, 0.98, 0.96), emission_strength=0.05)
        # #D6E0DC glossy translucent tapioca pearl contrast (Linear ~(0.66, 0.75, 0.72), zero washout emission!)
        self._simple_pbr("SagoPearl", color=(0.66, 0.75, 0.72), metallic=0.0, roughness=0.06, alpha=0.95, coat_weight=1.0)
        self._simple_pbr("MangoCube", color=(1.0, 0.56, 0.005), metallic=0.0, roughness=0.14, coat_weight=0.75, emission=(1.0, 0.52, 0.0), emission_strength=0.06)

        self._direct_image_pbr(
            "StrawberryGrad",
            albedo_path=os.path.join(GENERATED_TEX_DIR, "strawberry_grad_albedo.png"),
            metallic=0.0,
            roughness=0.07,
            emission_map=True,
            emission_strength=0.06,
            alpha=1.0,
            use_albedo_alpha=True,
            coat_weight=0.5,
        )
        # Rich dark-ruby settled strawberry syrup base (#9A051E -> Linear ~(0.32, 0.002, 0.013), alpha=0.90)
        self._simple_pbr("StrawberrySyrupBase", color=(0.32, 0.002, 0.013), metallic=0.0, roughness=0.10, alpha=0.90, coat_weight=0.85, emission=(0.24, 0.002, 0.010), emission_strength=0.08)
        # Deep macerated ruby strawberry chunks (#880318)
        self._simple_pbr("StrawberryCompote", color=(0.25, 0.002, 0.010), metallic=0.0, roughness=0.10, coat_weight=0.95)
        self._simple_pbr("IceCubeClear", color=(0.96, 0.99, 1.0), metallic=0.02, roughness=0.03, alpha=0.36, coat_weight=1.0, ior=1.31)
        # Vivid ripe crimson strawberry outer skin (#C80828 -> Linear ~(0.57, 0.003, 0.021)) & radial cut-face pith texture
        self._simple_pbr("StrawberrySkin", color=(0.57, 0.003, 0.021), metallic=0.0, roughness=0.16, coat_weight=0.85)
        self._direct_image_pbr(
            "StrawberryWedge",
            albedo_path=os.path.join(GENERATED_TEX_DIR, "strawberry_wedge_albedo.png"),
            metallic=0.0,
            roughness=0.18,
            coat_weight=0.70,
        )
        self._simple_pbr("StrawberryCalyx", color=(0.028, 0.22, 0.036), metallic=0.0, roughness=0.42)
        self._simple_pbr("MintLeaf", color=(0.032, 0.24, 0.045), metallic=0.0, roughness=0.36, coat_weight=0.25)
        self._simple_pbr("PaperStrawCream", color=(0.95, 0.93, 0.88), metallic=0.0, roughness=0.52)

    def get(self, name):
        return self.mats[name]


# ---------------------------------------------------------------------------
# Cycles OptiX Scene Lighting & Lightmap Baking
# ---------------------------------------------------------------------------

def setup_cycles_optix(samples=64):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "OPTIX"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = (d.type == "OPTIX")
    scene.cycles.device = "GPU"
    scene.cycles.samples = int(samples)
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.018
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = "OPENIMAGEDENOISE"
    scene.cycles.max_bounces = 8
    scene.cycles.diffuse_bounces = 6
    scene.cycles.glossy_bounces = 3
    scene.cycles.transmission_bounces = 4
    scene.cycles.transparent_max_bounces = 8
    scene.cycles.caustics_reflective = False
    scene.cycles.caustics_refractive = False
    # High unclipped direct/indirect clamp so sunlit terrazzo highlights never flatten
    scene.cycles.sample_clamp_direct = 8.0
    scene.cycles.sample_clamp_indirect = 4.5


def setup_atrium_lighting():
    scene = bpy.context.scene
    # Luminous cool silver daylight sky world
    world = bpy.data.worlds.get("AtriumWorld") or bpy.data.worlds.new("AtriumWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Color"].default_value = (0.78, 0.86, 0.99, 1.0)
    bg.inputs["Strength"].default_value = 1.15
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])

    lcol = ensure_collection("_Lighting")

    # 1. Exact 60° pale-yellow sun from (32, 55.4, 10) -> (0, 2, 0) — strong crisp directional chiaroscuro!
    sun_data = bpy.data.lights.new("AtriumSun60", type="SUN")
    sun_data.color = (1.0, 0.925, 0.72)
    sun_data.energy = 6.8
    sun_data.angle = math.radians(1.0)
    sun_obj = bpy.data.objects.new("AtriumSun60", sun_data)
    sun_dir = (w2b(0, 2, 0) - w2b(32, 55.4, 10)).normalized()
    sun_obj.rotation_mode = "QUATERNION"
    sun_obj.rotation_quaternion = sun_dir.to_track_quat("-Z", "Y")
    sun_obj.location = w2b(32, 55.4, 10)
    lcol.objects.link(sun_obj)

    # 2. Downward Cool Skylight Zenith & Nave Portals (South portal attenuated for >= 2.0x 60° sun/shade split!)
    for idx, (lx, ly, lz, sx, sy, energy, col_rgb) in enumerate([
        (0.0, 29.0, -7.0, 34.0, 20.0, 1550.0, (0.86, 0.93, 1.0)),
        (0.0, 28.5, 18.0, 38.0, 32.0,  540.0, (0.80, 0.89, 1.0)),
        (0.0, 28.5, -30.0, 38.0, 22.0,  800.0, (0.82, 0.90, 1.0)),
        (-28.0, 6.8, 0.0, 14.0, 68.0,  740.0, (0.86, 0.92, 1.0)),
        (28.0, 6.8, 0.0, 14.0, 68.0,  740.0, (0.86, 0.92, 1.0)),
    ]):
        sdata = bpy.data.lights.new(f"SkylightDown_{idx}", type="AREA")
        sdata.shape = "RECTANGLE"
        sdata.size = sx
        sdata.size_y = sy
        sdata.color = col_rgb
        sdata.energy = energy
        sobj = bpy.data.objects.new(f"SkylightDown_{idx}", sdata)
        sobj.location = w2b(lx, ly, lz)
        sobj.rotation_euler = (0.0, 0.0, 0.0)
        lcol.objects.link(sobj)

    # 3. UPWARD-DIRECTED Cool-Silver Floor-Bounce AREA Lights (~0.62x calibrated bounce)
    #    Keeps 2F/3F/4F mezzanine soffits & SW cafe ceiling luminous cool-silver
    #    without washing out the shaded half of the escalators (>= 2.0x 60° sun/shade contrast!)
    upward_bounces = [
        (-28.0, 0.35,   0.0, 16.0, 74.0, 1600.0, (0.88, 0.94, 1.0)),
        ( 28.0, 0.35,   0.0, 16.0, 74.0, 1600.0, (0.88, 0.94, 1.0)),
        (  0.0, 0.35, -32.0, 40.0, 20.0, 1200.0, (0.88, 0.94, 1.0)),
        (  0.0, 0.35,  32.0, 40.0, 20.0, 1200.0, (0.88, 0.94, 1.0)),
        (-22.5, 0.35,  22.5, 14.0, 14.0,  920.0, (0.91, 0.95, 1.0)),
        (-22.5, 4.15,  22.5, 12.0, 12.0,  800.0, (0.89, 0.94, 1.0)),
        ( 22.8, 0.35, -10.0, 10.0, 24.0,  700.0, (0.89, 0.94, 1.0)),
        (-28.0, 8.35,   0.0, 15.0, 72.0, 1450.0, (0.88, 0.94, 1.0)),
        ( 28.0, 8.35,   0.0, 15.0, 72.0, 1450.0, (0.88, 0.94, 1.0)),
        (  0.0, 8.35, -32.0, 42.0, 18.0, 1080.0, (0.88, 0.94, 1.0)),
        (  0.0, 8.35,  32.0, 42.0, 18.0, 1080.0, (0.88, 0.94, 1.0)),
        (-28.0, 16.35,  0.0, 15.0, 72.0, 1400.0, (0.88, 0.94, 1.0)),
        ( 28.0, 16.35,  0.0, 15.0, 72.0, 1400.0, (0.88, 0.94, 1.0)),
        (  0.0, 16.35,-33.0, 44.0, 18.0, 1080.0, (0.88, 0.94, 1.0)),
        (  0.0, 16.35, 33.0, 44.0, 18.0, 1080.0, (0.88, 0.94, 1.0)),
        (  0.0, 20.00,  0.0, 34.0, 60.0, 1380.0, (0.89, 0.94, 1.0)),
    ]
    for idx, (lx, ly, lz, sx, sy, energy, col_rgb) in enumerate(upward_bounces):
        ub = bpy.data.lights.new(f"FloorBounceUp_{idx}", type="AREA")
        ub.shape = "RECTANGLE"
        ub.size = sx
        ub.size_y = sy
        ub.color = col_rgb
        ub.energy = energy
        uobj = bpy.data.objects.new(f"FloorBounceUp_{idx}", ub)
        uobj.location = w2b(lx, ly, lz)
        uobj.rotation_euler = (math.pi, 0.0, 0.0)
        lcol.objects.link(uobj)

    # 4. Restrained Neutral-Ivory Café Accent Lights (zero mustard-brown tint!)
    for idx, (lx, ly, lz, energy) in enumerate([
        (-21.1, 3.02, 20.55, 180.0),
        (-24.8, 3.02, 22.00, 150.0),
        (-19.5, 3.02, 24.50, 140.0),
        (-17.5, 5.20, 12.00, 220.0),
    ]):
        adata = bpy.data.lights.new(f"CafeWarm_{idx}", type="AREA")
        adata.size = 4.5
        adata.color = (1.0, 0.96, 0.90)
        adata.energy = energy
        aobj = bpy.data.objects.new(f"CafeWarm_{idx}", adata)
        aobj.location = w2b(lx, ly, lz)
        lcol.objects.link(aobj)

    # 5. Museum Vintage Train Showcase Key Fill
    for idx, (lx, ly, lz, energy) in enumerate([
        (22.8, 7.0, -10.0, 460.0),
        (19.2, 5.2, -10.0, 300.0),
    ]):
        tdata = bpy.data.lights.new(f"TrainMuseum_{idx}", type="AREA")
        tdata.size = 6.8
        tdata.color = (0.95, 0.97, 1.0)
        tdata.energy = energy
        tobj = bpy.data.objects.new(f"TrainMuseum_{idx}", tdata)
        tobj.location = w2b(lx, ly, lz)
        lcol.objects.link(tobj)


def prepare_bake_uvs(objects, uv_name="UVMap_Light", island_margin=0.010):
    """Creates non-overlapping shared UVMap_Light (index 1, TEXCOORD_1) across all objects in an atlas group."""
    valid_objs = [o for o in objects if o.type == "MESH" and len(o.data.polygons) > 0]
    if not valid_objs:
        return []

    for o in valid_objs:
        mesh = o.data
        if not mesh.uv_layers:
            ensure_uv0_box_project(mesh, scale=0.25)
        while len(mesh.uv_layers) < 2:
            mesh.uv_layers.new(name=uv_name)
        mesh.uv_layers[1].name = uv_name
        mesh.uv_layers.active_index = 1

    bpy.ops.object.select_all(action="DESELECT")
    for o in valid_objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = valid_objs[0]

    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(
        angle_limit=1.15,
        island_margin=island_margin,
        area_weight=0.15,
        correct_aspect=True,
        scale_to_bounds=True,
    )
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.ops.object.select_all(action="DESELECT")
    return valid_objs


def bake_atlas_group(atlas_name, objects, out_dir, resolution=2048, island_margin=0.010):
    """
    Bakes Cycles OptiX DIFFUSE (Direct + Indirect, use_pass_color=False) onto UVMap_Light
    into a shared float32 buffer with unclipped p99_5 normalization.
    """
    import numpy as np

    os.makedirs(out_dir, exist_ok=True)
    for o in objects:
        strip_hidden_outer_faces(o)

    valid_objs = prepare_bake_uvs(objects, uv_name="UVMap_Light", island_margin=island_margin)
    if not valid_objs:
        return None

    img = bpy.data.images.new(atlas_name, width=resolution, height=resolution, alpha=False, float_buffer=True)
    img.colorspace_settings.name = "Non-Color"

    orig_mats_map = {}
    bake_mats = {}
    for o in valid_objs:
        orig_list = list(o.data.materials)
        orig_mats_map[o.name] = orig_list
        for idx, src_m in enumerate(orig_list):
            if src_m is None:
                continue
            if src_m.name not in bake_mats:
                bm = src_m.copy()
                bm.name = f"__bake_{atlas_name}_{src_m.name}"
                nt = bm.node_tree
                bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
                if bsdf:
                    for link in list(bsdf.inputs["Metallic"].links):
                        nt.links.remove(link)
                    bsdf.inputs["Metallic"].default_value = 0.0
                    # Ensure architectural silver/white bounce albedo stays high & neutral during GI bounces
                    if bsdf.inputs["Alpha"].default_value < 0.9:
                        bsdf.inputs["Base Color"].default_value = (0.92, 0.96, 1.0, 1.0)
                tex_node = nt.nodes.new("ShaderNodeTexImage")
                tex_node.image = img
                nt.nodes.active = tex_node
                bake_mats[src_m.name] = bm
            o.data.materials[idx] = bake_mats[src_m.name]

    bpy.ops.object.select_all(action="DESELECT")
    for o in valid_objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = valid_objs[0]

    scene = bpy.context.scene
    scene.render.bake.use_pass_direct = True
    scene.render.bake.use_pass_indirect = True
    scene.render.bake.use_pass_color = False
    scene.render.bake.margin = 6
    scene.render.bake.use_clear = True

    print(f"[bake] Baking OptiX lightmap '{atlas_name}' ({resolution}x{resolution}, {len(valid_objs)} objects)...")
    bpy.ops.object.bake(type="DIFFUSE", uv_layer="UVMap_Light")

    for o in valid_objs:
        for idx, om in enumerate(orig_mats_map[o.name]):
            o.data.materials[idx] = om
    for bm in bake_mats.values():
        bpy.data.materials.remove(bm, do_unlink=True)

    px = np.array(img.pixels[:], dtype=np.float32).reshape((resolution, resolution, 4))
    rgb = px[:, :, :3]
    lum = 0.2126 * rgb[:, :, 0] + 0.7152 * rgb[:, :, 1] + 0.0722 * rgb[:, :, 2]
    non_black = lum[lum > 1e-4]
    p50 = float(np.percentile(non_black, 50.0)) if non_black.size > 0 else 0.5
    p99_5 = float(np.percentile(non_black, 99.5)) if non_black.size > 0 else 1.0
    # Unclipped p99_5 normalization (no low hard cap clipping direct sun!)
    scale = max(1.0, p99_5 * 1.06)

    norm_u8 = np.clip((rgb[::-1, :, :] / scale) * 255.0 + 0.5, 0, 255).astype(np.uint8)
    out_png = os.path.join(out_dir, f"{atlas_name}.png")
    _write_rgb_png(out_png, norm_u8)

    bpy.data.images.remove(img, do_unlink=True)
    bpy.ops.object.select_all(action="DESELECT")

    print(f"[bake] Saved '{atlas_name}.png' (intensity={scale:.3f}, p50_linear={p50:.3f}, p99_5={p99_5:.3f})")
    return {"png": out_png, "intensity": round(scale, 4), "objects": [o.name for o in valid_objs]}


def _write_rgb_png(filepath, rgb_u8):
    import struct
    import zlib
    import numpy as np

    h, w, _ = rgb_u8.shape
    raw = np.hstack([np.zeros((h, 1), dtype=np.uint8), rgb_u8.reshape((h, w * 3))]).tobytes()
    compressed = zlib.compress(raw, level=6)

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    with open(filepath, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n")
        f.write(chunk(b"IHDR", ihdr))
        f.write(chunk(b"IDAT", compressed))
        f.write(chunk(b"IEND", b""))


def _triangulate_ngons_for_tangents(objs):
    """Cleans degenerate zero-area faces and triangulates >4-vert N-gons so glTF exports ZERO NaN normals/tangents."""
    seen_meshes = set()
    for o in objs:
        if o.type != "MESH" or o.data in seen_meshes:
            continue
        seen_meshes.add(o.data)
        if getattr(o.data, "has_custom_normals", False) and not any(len(p.vertices) > 4 for p in o.data.polygons):
            if len(o.data.uv_layers) > 0:
                o.data.uv_layers.active_index = 0
            continue
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
        bmesh.ops.dissolve_degenerate(bm, dist=1e-4, edges=bm.edges)
        ngons = [f for f in bm.faces if len(f.verts) > 4]
        if ngons:
            bmesh.ops.triangulate(bm, faces=ngons)
        thin_faces = [f for f in bm.faces if f.calc_area() < 1e-9]
        if thin_faces:
            bmesh.ops.delete(bm, geom=thin_faces, context="FACES")
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(o.data)
        o.data.update()
        bm.free()
        # Reset active UV layer to 0 ("UVMap") so glTF tangents compute against UV0 tiling maps
        if len(o.data.uv_layers) > 0:
            o.data.uv_layers.active_index = 0


def export_collection_glb(col_name, out_glb_path):
    """Exports ONLY objects inside `col_name` (and child collections) to raw .glb with tangents & TEXCOORD_1."""
    os.makedirs(os.path.dirname(out_glb_path), exist_ok=True)
    col = bpy.data.collections.get(col_name)
    if col is None:
        raise RuntimeError(f"Collection '{col_name}' not found for export")

    def gather_objs(c):
        res = list(c.objects)
        for child in c.children:
            res.extend(gather_objs(child))
        return res

    objs = gather_objs(col)
    _triangulate_ngons_for_tangents(objs)

    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.hide_viewport = False
        o.hide_render = False
        o.select_set(True)
    if objs:
        bpy.context.view_layer.objects.active = objs[0]

    bpy.ops.export_scene.gltf(
        filepath=out_glb_path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_texcoords=True,
        export_normals=True,
        export_tangents=True,
        export_materials="EXPORT",
        export_image_format="AUTO",
        export_draco_mesh_compression_enable=False,
    )
    bpy.ops.object.select_all(action="DESELECT")
    sz_mb = os.path.getsize(out_glb_path) / (1024 * 1024)
    print(f"[export] Exported {col_name} ({len(objs)} objects) -> {out_glb_path} ({sz_mb:.2f} MB)")
