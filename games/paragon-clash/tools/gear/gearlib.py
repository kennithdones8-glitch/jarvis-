# Paragon Clash hero gear: shared modelling helpers (run with the bpy Python).
# All geometry is built in body units (MakeHuman units, the same space as bodies.json joints):
# +x forward (face), +y up, +z the hero's left. Exported with export_yup=False so the GLB keeps these axes.
import json, math, os
import numpy as np
import bpy, bmesh

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(ROOT, 'assets', 'heroes-gear')


def load_body(variant):
    meta = json.load(open(os.path.join(ROOT, 'bodies.json')))
    b = open(os.path.join(ROOT, 'bodies.bin'), 'rb').read()
    n = meta['count']
    v = meta['variants'][variant]
    P = np.frombuffer(b, np.float32, n * 3, v['pos']).reshape(-1, 3).astype(np.float64)
    part = np.frombuffer(b, np.uint8, n, meta['part'])
    idx = np.frombuffer(b, np.uint16, meta['tris'] * 3, meta['index']).reshape(-1, 3)
    J = {k: np.array(x) for k, x in v['joints'].items()}
    return P, part, idx, J


def sdir(t, f):
    """unit direction for azimuth t (0 = forward +x, +pi/2 = +z) and elevation f"""
    t = np.asarray(t, float); f = np.asarray(f, float)
    return np.stack([np.cos(f) * np.cos(t), np.sin(f), np.cos(f) * np.sin(t)], -1)


class Envelope:
    """smooth upper envelope of a point set seen from a centre, as radius over (azimuth, elevation)"""

    def __init__(self, pts, C, nt=96, nf=48, cone=0.16, smooth=6):
        self.C = np.asarray(C, float)
        d = pts - self.C
        r = np.linalg.norm(d, axis=1)
        u = d / r[:, None]
        self.nt, self.nf = nt, nf
        self.ts = np.linspace(-math.pi, math.pi, nt, endpoint=False)
        self.fs = np.linspace(-math.pi / 2, math.pi / 2, nf)
        T, F = np.meshgrid(self.ts, self.fs, indexing='ij')
        D = sdir(T, F).reshape(-1, 3)
        R = np.zeros(len(D))
        cc = math.cos(cone)
        for i in range(0, len(D), 512):
            dots = D[i:i + 512] @ u.T
            m = np.where(dots > cc, r[None, :] * dots, 0)  # projected radius of points inside the cone
            R[i:i + 512] = m.max(1)
        R = R.reshape(nt, nf)
        # fill empty directions (under the chin) from their neighbours
        for _ in range(60):
            e = R <= 0
            if not e.any():
                break
            nb = np.stack([np.roll(R, 1, 0), np.roll(R, -1, 0), np.pad(R, ((0, 0), (1, 0)), 'edge')[:, :-1], np.pad(R, ((0, 0), (0, 1)), 'edge')[:, 1:]])
            cnt = (nb > 0).sum(0)
            R = np.where(e & (cnt > 0), nb.clip(0).sum(0) / np.maximum(cnt, 1), R)
        raw = R.copy()
        for _ in range(smooth):  # smooth, but never dip below the surface
            nb = (np.roll(R, 1, 0) + np.roll(R, -1, 0) + np.pad(R, ((0, 0), (1, 0)), 'edge')[:, :-1] + np.pad(R, ((0, 0), (0, 1)), 'edge')[:, 1:]) / 4
            R = np.maximum(0.5 * R + 0.5 * nb, raw)
        for _ in range(2):
            nb = (np.roll(R, 1, 0) + np.roll(R, -1, 0) + np.pad(R, ((0, 0), (1, 0)), 'edge')[:, :-1] + np.pad(R, ((0, 0), (0, 1)), 'edge')[:, 1:]) / 4
            R = 0.5 * R + 0.5 * nb
        self.R = R

    def r(self, t, f):
        t = np.asarray(t, float); f = np.asarray(f, float)
        ti = (np.mod(t + math.pi, 2 * math.pi)) / (2 * math.pi) * self.nt
        fi = np.clip((f + math.pi / 2) / math.pi * (self.nf - 1), 0, self.nf - 1.0001)
        t0 = np.floor(ti).astype(int); a = ti - t0; t0 %= self.nt; t1 = (t0 + 1) % self.nt
        f0 = np.floor(fi).astype(int); b = fi - f0; f1 = np.minimum(f0 + 1, self.nf - 1)
        R = self.R
        return (R[t0, f0] * (1 - a) * (1 - b) + R[t1, f0] * a * (1 - b) + R[t0, f1] * (1 - a) * b + R[t1, f1] * a * b)

    def pt(self, t, f, off=0.0):
        return self.C + sdir(t, f) * (self.r(t, f) + off)[..., None]


# ---------------------------------------------------------------- blender helpers
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


_mats = {}


def mat(name, color, rough=0.5, metal=0.0, emissive=None, strength=1.0, image=None, emis_image=None, alpha_clip=None, double=False):
    if name in _mats:
        return _mats[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bs = m.node_tree.nodes['Principled BSDF']
    c = color if len(color) == 4 else (*color, 1)
    bs.inputs['Base Color'].default_value = c
    bs.inputs['Roughness'].default_value = rough
    bs.inputs['Metallic'].default_value = metal
    if image:
        tn = m.node_tree.nodes.new('ShaderNodeTexImage'); tn.image = bpy.data.images.load(image)
        m.node_tree.links.new(tn.outputs['Color'], bs.inputs['Base Color'])
        if alpha_clip is not None:
            m.node_tree.links.new(tn.outputs['Alpha'], bs.inputs['Alpha'])
            m.blend_method = 'CLIP'; m.alpha_threshold = alpha_clip
    if emissive:
        bs.inputs['Emission Color'].default_value = (*emissive, 1)
        bs.inputs['Emission Strength'].default_value = strength
        if emis_image:
            te = m.node_tree.nodes.new('ShaderNodeTexImage'); te.image = bpy.data.images.load(emis_image)
            m.node_tree.links.new(te.outputs['Color'], bs.inputs['Emission Color'])
    m.use_backface_culling = not double
    _mats[name] = m
    return m


def hexc(h):
    h = h.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)  # sRGB -> linear


def mesh_obj(name, verts, faces, material=None, uvs=None, colors=None, smooth_angle=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(map(float, v)) for v in verts], [], [tuple(int(i) for i in f) for f in faces])
    me.validate(); me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    if material:
        me.materials.append(material)
    if uvs is not None:
        uvl = me.uv_layers.new(name='UVMap')
        for poly in me.polygons:
            for li in poly.loop_indices:
                uvl.data[li].uv = tuple(uvs[me.loops[li].vertex_index])
    if colors is not None:
        ca = me.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
        for i, c in enumerate(colors):
            ca.data[i].color = tuple(c)
    return ob


def grid_faces(nu, nv, wrap_u=False):
    F = []
    cu = nu if wrap_u else nu - 1
    for i in range(cu):
        for j in range(nv - 1):
            a = i * nv + j; b = ((i + 1) % nu) * nv + j
            F.append((a, a + 1, b + 1, b))
    return F


def patch(env, name, t0, t1, flo, fhi, off, nu=24, nv=12, material=None, wrap=False, tspace=None, fspace=None, posfn=None):
    """surface patch on the envelope: azimuth t0..t1, elevation flo(t)..fhi(t), offset off(t,f) (all arrays ok)"""
    us = np.linspace(0, 1, nu, endpoint=not wrap) if tspace is None else tspace
    vs = np.linspace(0, 1, nv) if fspace is None else fspace
    nu, nv = len(us), len(vs)
    V = []
    for u in us:
        t = t0 + (t1 - t0) * u
        a, b = flo(t), fhi(t)
        for v in vs:
            f = a + (b - a) * v
            V.append(posfn(t, f, off(t, f)) if posfn else env.pt(t, f, off(t, f)))
    return mesh_obj(name, V, grid_faces(nu, nv, wrap), material)


def apply_mods(ob):
    bpy.context.view_layer.objects.active = ob
    for o in bpy.context.scene.objects:
        o.select_set(o == ob)
    for m in list(ob.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)


def solid(ob, thick, bevel=0.012, segs=2, offset=-1, merge=None, angle=30):
    """give a surface patch thickness and a rounded edge, then smooth by angle"""
    if merge:
        bm = bmesh.new(); bm.from_mesh(ob.data); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=merge); bm.to_mesh(ob.data); bm.free()
    s = ob.modifiers.new('solid', 'SOLIDIFY'); s.thickness = thick; s.offset = offset; s.use_even_offset = True; s.use_quality_normals = True
    if bevel:
        bv = ob.modifiers.new('bevel', 'BEVEL'); bv.width = bevel; bv.segments = segs; bv.limit_method = 'ANGLE'; bv.angle_limit = math.radians(50)
        bv.harden_normals = False
    apply_mods(ob)
    shade(ob, angle)
    return ob


def shade(ob, angle=30):
    me = ob.data
    for p in me.polygons:
        p.use_smooth = True
    try:
        me.set_sharp_from_angle(angle=math.radians(angle))
    except Exception:
        pass


def tri_count(objs):
    n = 0
    for o in objs:
        me = o.data
        n += sum(len(p.vertices) - 2 for p in me.polygons)
    return n


def sweep(name, path, radius, prof=None, material=None, closed_tip=True, cap_base=True, twist=0.0, ring_fn=None):
    """tube along a polyline `path` (N,3) with radius(t) and an optional cross-section profile (angle->scale)"""
    path = np.asarray(path, float)
    N = len(path)
    nseg = (12 if prof is None else len(prof)) if not isinstance(prof, int) else prof
    prof = None if isinstance(prof, int) else prof
    V, F = [], []
    # parallel-transport frames
    T_ = np.gradient(path, axis=0); T_ /= np.linalg.norm(T_, axis=1)[:, None]
    up = np.array([0, 1.0, 0]) if abs(T_[0][1]) < 0.9 else np.array([1.0, 0, 0])
    Nn = np.cross(T_[0], up); Nn /= np.linalg.norm(Nn)
    frames = []
    for i in range(N):
        if i:
            Nn = Nn - T_[i] * (Nn @ T_[i]); Nn /= np.linalg.norm(Nn)
        B = np.cross(T_[i], Nn)
        frames.append((Nn.copy(), B))
    for i in range(N):
        t = i / (N - 1)
        r = radius(t)
        Nn, B = frames[i]
        for j in range(nseg):
            a = 2 * math.pi * j / nseg + twist * t
            s = 1.0 if prof is None else prof[j]
            rr = r * s * (ring_fn(t, a) if ring_fn else 1)
            V.append(path[i] + (Nn * math.cos(a) + B * math.sin(a)) * rr)
    for i in range(N - 1):
        for j in range(nseg):
            a = i * nseg + j; b = i * nseg + (j + 1) % nseg
            F.append((a, b, b + nseg, a + nseg))
    if cap_base:
        F.append(tuple(range(nseg - 1, -1, -1)))
    if closed_tip:
        V.append(path[-1] + T_[-1] * radius(1.0) * 0.5)
        tip = len(V) - 1
        for j in range(nseg):
            F.append(((N - 1) * nseg + j, (N - 1) * nseg + (j + 1) % nseg, tip))
    return mesh_obj(name, V, F, material)


def export(objs, path):
    for o in bpy.context.scene.objects:
        o.select_set(o in objs)
    # triangulate for honest triangle counts
    for o in objs:
        tr = o.modifiers.new('tri', 'TRIANGULATE'); tr.keep_custom_normals = True
        apply_mods(o)
    for o in bpy.context.scene.objects:
        o.select_set(o in objs)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_yup=False, export_apply=True,
                              export_texcoords=True, export_normals=True, export_materials='EXPORT', export_vertex_color='ACTIVE' if any(o.data.color_attributes for o in objs) else 'NONE',
                              export_image_format='AUTO', export_extras=False, export_animations=False, export_skins=False, export_morph=False)
    print('EXPORT', path, os.path.getsize(path), 'bytes', tri_count(objs), 'tris')
    print('  ', ', '.join('%s:%d' % (o.name, tri_count([o])) for o in objs))


def lip(ob, thick, bevel=0.012, segs=2, merge=None, angle=30, inset=0.6):
    """single-sided shell with a thick rolled edge: the boundary is turned inward by `thick` (cheaper than solidify;
    the inside is never seen because the body fills it)"""
    bm = bmesh.new(); bm.from_mesh(ob.data)
    if merge:
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=merge)
    bm.normal_update()
    bnd = [e for e in bm.edges if e.is_boundary]
    vn = {v: v.normal.copy() for e in bnd for v in e.verts}
    # direction pointing into the patch along the surface, per boundary vertex
    inward = {}
    for e in bnd:
        f = e.link_faces[0]; c = f.calc_center_median()
        for v in e.verts:
            d = (c - v.co); d = d - vn[v] * d.dot(vn[v])
            inward[v] = inward.get(v, d * 0) + d
    res = bmesh.ops.extrude_edge_only(bm, edges=bnd)
    newv = [x for x in res['geom'] if isinstance(x, bmesh.types.BMVert)]
    # map new verts to originals by position
    orig = list(vn.keys())
    for v in newv:
        o = min(orig, key=lambda q: (q.co - v.co).length_squared)
        d = inward[o].normalized() if inward[o].length > 1e-9 else inward[o]
        v.co = o.co - vn[o] * thick + d * thick * inset
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data); bm.free()
    if bevel:
        bv = ob.modifiers.new('bevel', 'BEVEL'); bv.width = bevel; bv.segments = segs; bv.limit_method = 'ANGLE'; bv.angle_limit = math.radians(55)
        apply_mods(ob)
    shade(ob, angle)
    return ob


def body_occluder(P, idx, part, parts=(1, 2, 3, 10, 0)):
    """the bare body around the head, as an occluder for the AO bake (never exported)"""
    keep = np.isin(part, parts)
    F = [f for f in idx if keep[f[0]] and keep[f[1]] and keep[f[2]]]
    return mesh_obj('occluder', P, F)


def bake_ao(objs, occ=None, samples=48, dist=0.35, lo=0.42, gamma=1.0):
    """Cycles ambient-occlusion bake into a vertex colour (rgb = ao multiplier); objects block each other and the body"""
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = samples
    sc.world = sc.world or bpy.data.worlds.new('w')
    sc.world.light_settings.distance = dist
    sc.render.bake.target = 'VERTEX_COLORS'
    sc.render.bake.use_selected_to_active = False
    for o in objs:
        me = o.data
        if 'Color' not in me.color_attributes:
            me.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
        me.color_attributes.active_color = me.color_attributes['Color']
    for o in sc.objects:
        o.select_set(o in objs)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.bake(type='AO')
    for o in objs:
        ca = o.data.color_attributes['Color']
        for d in ca.data:
            a = d.color[0] ** gamma
            v = lo + (1 - lo) * a
            d.color = (v, v, v, 1.0)
    if occ is not None:
        bpy.data.objects.remove(occ)


def orient_out(ob, C):
    """flip faces so their normals point away from the centre C"""
    me = ob.data; me.update()
    c = np.asarray(C, float)
    flip = 0
    for p in me.polygons:
        if np.dot(np.array(p.normal), np.array(p.center) - c) < 0:
            flip += 1
    if flip > len(me.polygons) / 2:
        for p in me.polygons: p.flip()
        me.update()
    return ob


def ico(name, center, r, material, sub=1):
    bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)
    for v in bm.verts: v.co += __import__('mathutils').Vector(tuple(center))
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(ob); me.materials.append(material)
    shade(ob, 80)
    return ob
