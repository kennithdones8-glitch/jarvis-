# Graven's gravity stones: three sculpted rock variants. Lumpy base, flat chipped facets cut with real planes,
# and thin glowing cracks (vertex colour alpha = glow) inserted along jittered bisect lines.
import sys, os, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import bpy, bmesh
from mathutils import Vector
from gearlib import *

reset()
ROCK = mat('rock_stone', (1, 1, 1), rough=0.86, metal=0.0, emissive=hexc('#a050ff'), strength=4.0)

def noise3(p, seed):
    # cheap smooth value noise from a few sines (deterministic)
    x, y, z = p
    return (math.sin(x * 2.1 + seed) * math.sin(y * 2.7 + seed * 1.7) * math.sin(z * 2.3 + seed * 0.3) * 0.6 +
            math.sin(x * 5.3 + y * 1.1 + seed * 2.1) * math.sin(z * 4.7 - y * 2.0 + seed) * 0.4)

def rock(name, seed, stretch, nchips, cracks):
    rng = np.random.default_rng(seed)
    bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0)
    for v in bm.verts:
        p = v.co.copy()
        k = 1 + 0.22 * noise3(p, seed) + 0.06 * noise3(p * 2.3, seed + 3)
        v.co = Vector((p.x * k * stretch[0], p.y * k * stretch[1], p.z * k * stretch[2]))
    # chipped facets: cut away caps with random planes and cap the hole flat
    for i in range(nchips):
        n = Vector(rng.normal(size=3)).normalized()
        d = rng.uniform(0.55, 0.8) * (abs(n.x) * stretch[0] + abs(n.y) * stretch[1] + abs(n.z) * stretch[2]) / (abs(n.x) + abs(n.y) + abs(n.z))
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        res = bmesh.ops.bisect_plane(bm, geom=geom, plane_co=n * d, plane_no=n, clear_outer=True)
        edges = [e for e in res['geom_cut'] if isinstance(e, bmesh.types.BMEdge)]
        if edges:
            try: bmesh.ops.holes_fill(bm, edges=edges, sides=0)
            except Exception: pass
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    glow = bm.verts.layers.float.new('glow')
    # cracks: three parallel cuts make a thin strip; the middle line sinks in and glows
    for c in range(cracks):
        n = Vector(rng.normal(size=3)).normalized(); off = rng.uniform(-0.15, 0.15); w = 0.05
        mids = []
        for j, dd in enumerate((-w, 0.0, w)):
            geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
            res = bmesh.ops.bisect_plane(bm, geom=geom, plane_co=n * (off + dd), plane_no=n)
            if j == 1:
                mids = [x for x in res['geom_cut'] if isinstance(x, bmesh.types.BMVert)]
        # keep only part of the crack (it should not ring the whole stone): a sector around a random axis
        ax = Vector(rng.normal(size=3)).normalized(); ax = (ax - n * ax.dot(n)).normalized()
        span = rng.uniform(0.1, 0.45)
        for v in mids:
            r = v.co.length
            if v.co.normalized().dot(ax) < span - 0.6: continue
            jit = 0.025 * math.sin(v.co.x * 23 + v.co.y * 17 + seed) + 0.015 * math.sin(v.co.z * 41)
            v.co += n * jit
            v.co *= (1 - 0.07)
            v[glow] = 1.0
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    me = bpy.data.meshes.new(name); bm.to_mesh(me)
    ob = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(ob); me.materials.append(ROCK)
    for p in me.polygons: p.use_smooth = False
    # vertex colour: rock tone with mineral variation, alpha = crack glow
    ca = me.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
    ga = me.attributes['glow'].data
    for i, v in enumerate(me.vertices):
        p = v.co
        t = 0.5 + 0.5 * noise3(p * 1.7, seed + 9)
        base = np.array(hexc('#2c2634')) * (0.75 + 0.5 * t) + np.array(hexc('#4a3a5c')) * 0.2 * (1 - t)
        g = ga[i].value
        ca.data[i].color = (*(base * (1 - 0.7 * g)), g)
    me.attributes.remove(me.attributes['glow'])
    return ob

objs = [rock('rock_a', 11, (1.0, 1.25, 0.95), 7, 2), rock('rock_b', 23, (1.15, 0.9, 1.0), 9, 2), rock('rock_c', 37, (0.9, 1.35, 0.85), 6, 3)]
export(objs, os.path.join(OUT, 'rocks.glb'))
