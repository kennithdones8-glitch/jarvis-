# Builds Paragon Clash hero outfits from MakeHuman CC0 clothing assets (.mhclo + .obj), fitted to the game's body shapes.
# Output per hero: heroes/<id>.json (layout + materials) and heroes/<id>.bin (geometry), textures in heroes/tex/ (WebP).
# Usage: python build_heroes.py <mh dir> <asset dir (extracted packs)> <out dir> [hero ids...]
import json, os, runpy, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from designs import DESIGNS
import designs as DZ
import numpy as np
from PIL import Image

MH, ASSETS, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
ONLY = set(sys.argv[4:])
os.makedirs(f'{OUT}/tex', exist_ok=True)

# ---- reuse the body builder (base mesh, shapes, fists, rig mapping), writing its own output to a temp dir
_tmp = tempfile.mkdtemp()
_argv = sys.argv; sys.argv = ['build_bodies.py', MH, _tmp]
B = runpy.run_path(f'{MH}/build_bodies.py'); sys.argv = _argv
V, used, remap, N = B['V'], B['used'], B['remap'], B['N']
shaped, fists, to_game, VARIANTS = B['shaped'], B['fists'], B['to_game'], B['VARIANTS']
skin_i, skin_w, tris = B['skin_i'], B['skin_w'], B['tris']
used_arr = np.array(used)
_vt, _vuv = [], {}
_cur = None
for ln in open(f'{MH}/base.obj'):
    if ln.startswith('vt '): _vt.append([float(x) for x in ln.split()[1:3]])
    elif ln.startswith('g '): _cur = ln.split()[1].strip()
    elif ln.startswith('f ') and _cur == 'body':
        for c in ln.split()[1:]:
            q = c.split('/')
            if len(q) > 1 and q[1] and int(q[0]) - 1 not in _vuv: _vuv[int(q[0]) - 1] = int(q[1]) - 1
BODY_UV = np.array([_vt[_vuv[v]] if v in _vuv else (0, 0) for v in used], np.float32)


def parse_mhclo(path):
    d = {'refs': [], 'scale': {}, 'delete': set(), 'obj': None, 'material': None, 'z_depth': 50}
    mode = None
    for ln in open(path, encoding='utf-8', errors='replace'):
        s = ln.strip()
        if not s or s.startswith('#'):
            continue
        k = s.split()[0]
        if k in ('x_scale', 'y_scale', 'z_scale'):
            a, b, dist = s.split()[1:4]; d['scale'][k[0]] = (int(a), int(b), float(dist)); continue
        if k == 'obj_file': d['obj'] = s.split(None, 1)[1]; continue
        if k == 'material': d['material'] = s.split(None, 1)[1]; continue
        if k == 'z_depth': d['z_depth'] = int(s.split()[1]); continue
        if k == 'verts': mode = 'v'; continue
        if k == 'delete_verts': mode = 'd'; continue
        if k in ('weights', 'faces'): mode = None; continue
        if mode == 'v':
            p = s.split()
            try:
                if len(p) == 1: d['refs'].append(((int(p[0]),) * 3, (1, 0, 0), (0, 0, 0)))
                elif len(p) >= 9: d['refs'].append((tuple(int(x) for x in p[:3]), tuple(float(x) for x in p[3:6]), tuple(float(x) for x in p[6:9])))
                else: mode = None
            except ValueError:
                mode = None
        elif mode == 'd':
            p = s.split(); i = 0
            try:
                while i < len(p):
                    if i + 2 < len(p) and p[i + 1] == '-': d['delete'].update(range(int(p[i]), int(p[i + 2]) + 1)); i += 3
                    else: d['delete'].add(int(p[i])); i += 1
            except ValueError:
                mode = None
    return d


def parse_obj(path):
    v, vt, faces = [], [], []
    for ln in open(path, encoding='utf-8', errors='replace'):
        if ln.startswith('v '): v.append([float(x) for x in ln.split()[1:4]])
        elif ln.startswith('vt '): vt.append([float(x) for x in ln.split()[1:3]])
        elif ln.startswith('f '):
            f = []
            for c in ln.split()[1:]:
                q = c.split('/'); f.append((int(q[0]) - 1, int(q[1]) - 1 if len(q) > 1 and q[1] else -1))
            faces.append(f)
    return np.array(v), np.array(vt) if vt else np.zeros((1, 2)), faces


def parse_mhmat(path):
    m = {}
    for ln in open(path, encoding='utf-8', errors='replace'):
        s = ln.strip()
        if not s or s.startswith('//') or s.startswith('#'): continue
        p = s.split(None, 1)
        if len(p) == 2: m[p[0]] = p[1]
    return m


# nearest body vertex for each helper vertex (helpers carry no weights of their own)
_body_rest = V[used_arr]
_near_cache = {}
def body_of(vi):
    if vi in remap: return remap[vi]
    if vi not in _near_cache:
        _near_cache[vi] = int(np.argmin(((_body_rest - V[vi]) ** 2).sum(1)))
    return _near_cache[vi]


def fit(clo, P):
    """MakeHuman proxy fitting: weighted reference vertices plus a scaled offset."""
    sc = np.ones(3)
    for ax, k in (('x', 0), ('y', 1), ('z', 2)):
        if ax in clo['scale']:
            a, b, dist = clo['scale'][ax]; sc[k] = abs(P[a][k] - P[b][k]) / dist
    out = np.zeros((len(clo['refs']), 3))
    for i, (r, w, o) in enumerate(clo['refs']):
        out[i] = w[0] * P[r[0]] + w[1] * P[r[1]] + w[2] * P[r[2]] + np.array(o) * sc
    return out


def weights_for(clo):
    """Game-bone skin weights for each proxy vertex, blended from the body vertices it hangs on."""
    n = len(clo['refs']); si = np.zeros((n, 4), np.uint8); sw = np.zeros((n, 4), np.uint8)
    for i, (r, w, _) in enumerate(clo['refs']):
        acc = {}
        for vi, wv in zip(r, w):
            if wv <= 0: continue
            b = body_of(vi)
            for k in range(4):
                if skin_w[b, k]: acc[int(skin_i[b, k])] = acc.get(int(skin_i[b, k]), 0) + wv * skin_w[b, k] / 255
        if not acc: acc = {0: 1}
        top = sorted(acc.items(), key=lambda x: -x[1])[:4]; tot = sum(x for _, x in top)
        ws = [int(round(255 * x / tot)) for _, x in top]; ws[0] += 255 - sum(ws)
        for k, (g, _) in enumerate(top): si[i, k] = g; sw[i, k] = ws[k]
    return si, sw


def vertex_normals(pos, faces):
    nrm = np.zeros_like(pos)
    for f in faces:
        idx = [c[0] for c in f]
        for k in range(1, len(idx) - 1):
            a, b, c = pos[idx[0]], pos[idx[k]], pos[idx[k + 1]]
            n = np.cross(b - a, c - a)
            for j in (idx[0], idx[k], idx[k + 1]): nrm[j] += n
    l = np.linalg.norm(nrm, axis=1, keepdims=True); l[l == 0] = 1
    return nrm / l


# ---- textures: tint/convert to WebP, pack roughness (G) + metalness (B)
def load_img(path, size):
    im = Image.open(path)
    im = im.convert('RGBA') if im.mode in ('RGBA', 'LA', 'P') else im.convert('RGB')
    if size and max(im.size) > size: im = im.resize((size, size), Image.LANCZOS)
    return im

def recolor(im, spec):
    """spec: list of (min_luma, max_luma, (r,g,b)) bands, or a single 'tint' colour multiplied over the greyscale."""
    a = np.asarray(im.convert('RGB')).astype(np.float32) / 255
    alpha = np.asarray(im)[..., 3] if im.mode == 'RGBA' else None
    if spec.get('tint') is not None:
        lum = (a * [0.299, 0.587, 0.114]).sum(-1, keepdims=True)
        gain = spec.get('gain', 1.0)
        t = np.array(spec['tint'], np.float32) / 255
        mix = spec.get('mix', 1.0)
        a = a * (1 - mix) + np.clip(lum * gain, 0, 1) * t * mix
    if spec.get('hue') is not None:
        import colorsys
        hsv = np.asarray(Image.fromarray((a * 255).astype(np.uint8)).convert('HSV')).astype(np.float32)
        hsv[..., 0] = (hsv[..., 0] + spec['hue'] * 255 / 360) % 255
        hsv[..., 1] = np.clip(hsv[..., 1] * spec.get('sat', 1), 0, 255)
        a = np.asarray(Image.fromarray(hsv.astype(np.uint8), 'HSV').convert('RGB')).astype(np.float32) / 255
    out = Image.fromarray(np.clip(a * 255, 0, 255).astype(np.uint8))
    if alpha is not None: out.putalpha(Image.fromarray(alpha))
    return out

def blur(a, sigma):
    """Approximate Gaussian blur (three box passes per axis, numpy only)."""
    r = max(1, int(round(sigma * 1.2)))
    a = a.astype(np.float32)
    for ax in (0, 1):
        for _ in range(3):
            c = np.cumsum(np.pad(a, [(r + 1, r) if i == ax else (0, 0) for i in range(a.ndim)], mode='edge'), axis=ax)
            hi = np.take(c, np.arange(2 * r + 1, c.shape[ax]), axis=ax); lo = np.take(c, np.arange(0, c.shape[ax] - 2 * r - 1), axis=ax)
            a = (hi - lo) / (2 * r + 1)
    return a

def taubin(pos, faces, it=12, lam=0.5, mu=-0.53):
    """Volume-preserving smoothing (Taubin lambda/mu): irons out fitting dents in rigid armour without shrinking it.
    Vertices on open borders are held still so plate edges keep their outline."""
    pos = np.asarray(pos, np.float64).copy(); n = len(pos)
    e = set()
    for f in faces:
        ids = [c[0] for c in f]
        for k in range(len(ids)): a, b = ids[k], ids[(k + 1) % len(ids)]; e.add((min(a, b), max(a, b)))
    from collections import Counter
    cnt = Counter()
    for f in faces:
        ids = [c[0] for c in f]
        for k in range(len(ids)): a, b = ids[k], ids[(k + 1) % len(ids)]; cnt[(min(a, b), max(a, b))] += 1
    border = np.zeros(n, bool)
    for (a, b), c in cnt.items():
        if c == 1: border[a] = border[b] = True
    E = np.array(sorted(e), np.int64)
    if not len(E): return pos
    deg = np.bincount(E.ravel(), minlength=n).astype(np.float64)[:, None]; free = (~border & (deg[:, 0] > 0))[:, None]
    for _ in range(it):
        for f_ in (lam, mu):
            acc = np.zeros_like(pos); np.add.at(acc, E[:, 0], pos[E[:, 1]]); np.add.at(acc, E[:, 1], pos[E[:, 0]])
            pos = np.where(free, pos + f_ * (acc / np.maximum(deg, 1) - pos), pos)
    return pos


def raster_attr(S, vu, idx, attr):
    """Rasterise a per-vertex attribute [n, c] into an S x S UV image (barycentric), islands padded by 6 px."""
    vu = np.asarray(vu, np.float64); idx = np.asarray(idx).reshape(-1, 3); attr = np.asarray(attr, np.float32)
    if attr.ndim == 1: attr = attr[:, None]
    uvp = np.stack([vu[:, 0] * S - 0.5, (1 - vu[:, 1]) * S - 0.5], 1)
    img = np.zeros((S, S, attr.shape[1]), np.float32); cov = np.zeros((S, S), bool)
    for a, b, c in idx:
        A, Bq, C = uvp[a], uvp[b], uvp[c]
        x0, x1 = int(max(0, np.floor(min(A[0], Bq[0], C[0])))), int(min(S - 1, np.ceil(max(A[0], Bq[0], C[0]))))
        y0, y1 = int(max(0, np.floor(min(A[1], Bq[1], C[1])))), int(min(S - 1, np.ceil(max(A[1], Bq[1], C[1]))))
        if x1 < x0 or y1 < y0: continue
        den = (Bq[1] - C[1]) * (A[0] - C[0]) + (C[0] - Bq[0]) * (A[1] - C[1])
        if abs(den) < 1e-12: continue
        ys, xs = np.mgrid[y0:y1 + 1, x0:x1 + 1]
        l1 = ((Bq[1] - C[1]) * (xs - C[0]) + (C[0] - Bq[0]) * (ys - C[1])) / den
        l2 = ((C[1] - A[1]) * (xs - C[0]) + (A[0] - C[0]) * (ys - C[1])) / den
        l3 = 1 - l1 - l2; m = (l1 >= -0.02) & (l2 >= -0.02) & (l3 >= -0.02)
        if not m.any(): continue
        img[ys[m], xs[m]] = l1[m, None] * attr[a] + l2[m, None] * attr[b] + l3[m, None] * attr[c]; cov[ys[m], xs[m]] = True
    filled = cov.copy()
    for _ in range(6):
        new = ~filled & np.any([np.roll(filled, d, a) for a in (0, 1) for d in (1, -1)], axis=0)
        acc = np.zeros_like(img); cnt = np.zeros((S, S, 1), np.float32)
        for a in (0, 1):
            for d in (1, -1):
                f = np.roll(filled, d, a)[..., None]; acc += np.roll(img, d, a) * f; cnt += f
        img[new] = (acc / np.maximum(cnt, 1))[new]; filled |= new
    img[~filled] = attr.mean(0)
    return img

THIN = {'hair', 'eyes', 'brows', 'lashes'}

def bake_surface(hid, spec, layers, body_pos, body_tris):
    """Ambient occlusion for every outfit layer against the whole assembled hero (body + all layers), plus curvature
    for armour edge wear / cavity grime. Writes AO into the R channel of a packed occlusion-roughness-metal map."""
    try: import bpy  # noqa: F401  (makes mathutils importable)
    except ImportError: print('    (no Blender module: occlusion bake skipped; reused layers keep their earlier bake)'); return
    from mathutils.bvhtree import BVHTree
    from mathutils import Vector
    verts, polys, off = [tuple(p) for p in body_pos], [tuple(t) for t in body_tris], len(body_pos)
    for L in layers:
        if L['slot'] in THIN: continue
        verts += [tuple(p) for p in L['pos']]; polys += [tuple(t + off) for t in L['idx'].reshape(-1, 3)]; off += len(L['pos'])
    bvh = BVHTree.FromPolygons(verts, polys, all_triangles=True)
    H = float(np.ptp(np.asarray(body_pos)[:, 1])); D, eps = 0.085 * H, 0.0015 * H
    rng = np.random.default_rng(7); K = 28
    u1, u2 = rng.random(K), rng.random(K)                       # cosine-weighted hemisphere (local z up)
    hemi = np.stack([np.sqrt(u1) * np.cos(2 * np.pi * u2), np.sqrt(u1) * np.sin(2 * np.pi * u2), np.sqrt(1 - u1)], 1)
    for L, ls in zip(layers, spec['layers']):
        if L['slot'] in THIN: continue
        P_, N_ = L['pos'].astype(np.float64), L['nrm'].astype(np.float64)
        N_ /= np.linalg.norm(N_, axis=1, keepdims=True) + 1e-9
        uniq, inv = np.unique(np.round(P_, 4), axis=0, return_inverse=True); inv = inv.ravel()
        nu = np.zeros_like(uniq); np.add.at(nu, inv, N_); nu /= np.linalg.norm(nu, axis=1, keepdims=True) + 1e-9
        ao = np.ones(len(uniq))
        for i, (p, n) in enumerate(zip(uniq, nu)):
            t = np.cross(n, [0, 1, 0] if abs(n[1]) < 0.9 else [1, 0, 0]); t /= np.linalg.norm(t); b = np.cross(n, t)
            def occl(sg):
                o = Vector(p + sg * n * eps); occ = 0.0
                for h in hemi:
                    hit = bvh.ray_cast(o, Vector(sg * (t * h[0] + b * h[1] + n * h[2])), D)
                    if hit[0] is not None: occ += 1 - (hit[3] / D) ** 2   # near hits occlude most
                return 1 - occ / K
            ao[i] = occl(1.0)
            if ao[i] < 0.4 and L['slot'] != 'suit': ao[i] = max(ao[i], occl(-1.0))  # shells with inward-wound faces (mirrored pieces)
        ao = ao[inv]
        # curvature: positive on convex edges, negative in creases (from neighbour positions along the normal)
        idx = L['idx'].reshape(-1, 3); cu = np.zeros(len(uniq)); cnt = np.zeros(len(uniq))
        ui = inv[idx]
        for a, b in ((0, 1), (1, 2), (2, 0), (1, 0), (2, 1), (0, 2)):
            e = uniq[ui[:, b]] - uniq[ui[:, a]]; l2 = (e * e).sum(1) + 1e-9
            np.add.at(cu, ui[:, a], -(e * nu[ui[:, a]]).sum(1) / np.sqrt(l2)); np.add.at(cnt, ui[:, a], 1)
        cu = (cu / np.maximum(cnt, 1))[inv]
        m = L['mat']; armour = L['slot'] in ('armor', 'chest', 'horns', 'claws')
        S = 1024 if L['slot'] in ('suit', 'armor', 'chest') else 512
        img = raster_attr(S, L['uv'], L['idx'], np.stack([ao, cu], 1))
        AO = np.clip(blur(img[..., 0], 1.2), 0, 1); CU = blur(img[..., 1], 1.0)
        AO = np.clip(0.18 + 0.82 * AO, 0, 1) ** 1.3              # keep some ambient everywhere, deepen contact
        wear = np.clip((CU - 0.06) / 0.12, 0, 1) if armour else np.zeros_like(CU)
        cav = np.clip((-CU - 0.04) / 0.12, 0, 1)
        lowf = blur(rng.random((S // 16, S // 16)).astype(np.float32), 1.5); lowf = np.asarray(Image.fromarray(lowf).resize((S, S), Image.BICUBIC)) - 0.5
        if m.get('ormMap'):                                         # material roughness/metal maps: keep G/B, replace R
            orm = np.asarray(Image.open(f"{OUT}/{m['ormMap']}").convert('RGB').resize((S, S), Image.BILINEAR), np.float32) / 255
            G, Bm = orm[..., 1], orm[..., 2]
        else:                                                      # constant spec values become absolute maps
            G = np.full((S, S), float(m.get('rough', 0.5)), np.float32); Bm = np.full((S, S), float(m.get('metal', 0)), np.float32)
            m['ormAbs'] = True; m['rough'] = 0.6; m['metal'] = 1.0  # runtime: factors 1, the map is the value
        if armour:   # painted armour: polished worn edges, grimy rough recesses, gentle large-scale variation
            G = np.clip(np.maximum(G, ls.get('rough', 0.45)) * (1 + 0.18 * lowf) - 0.22 * wear + 0.25 * cav, 0.18, 1)
            Bm = np.clip(Bm + 0.3 * wear, 0, 1)
        orm8 = (np.clip(np.dstack([AO, G, Bm]), 0, 1) * 255).astype(np.uint8)
        m['ormMap'] = save_webp(Image.fromarray(orm8), f"{hid}-{L['slot']}-rm", 88); m['ao'] = ls.get('ao', 1.0)
        # albedo: light cavity darkening everywhere, worn bright edges on armour
        key = 'map' if m.get('map') else None
        if key:
            im = Image.open(f"{OUT}/{m['map']}"); mode = im.mode; A = np.asarray(im.convert('RGBA'), np.float32) / 255
            sz = A.shape[1], A.shape[0]
            def fit(x): return np.asarray(Image.fromarray(x.astype(np.float32)).resize(sz, Image.BILINEAR))
            mul = 1 - 0.3 * fit(cav) - 0.18 * (1 - fit(AO))
            A[..., :3] = np.clip(A[..., :3] * mul[..., None] + (0.22 * fit(wear))[..., None] * (1 - A[..., :3]) * 0.6, 0, 1)
            out = Image.fromarray((A * 255).astype(np.uint8), 'RGBA')
            m['map'] = save_webp(out if mode == 'RGBA' else out.convert('RGB'), os.path.basename(m['map'])[:-5], 88)
        elif armour:  # untextured plates (no_map): bake a map from the flat colour so wear and grime show
            c = np.array([int(m.get('color', '#ffffff').lstrip('#')[i:i + 2], 16) for i in (0, 2, 4)], np.float32) / 255
            Cm = np.ones((S, S, 3), np.float32) * c * (1 - 0.3 * cav - 0.18 * (1 - AO))[..., None]
            Cm += (0.22 * wear)[..., None] * (1 - Cm) * 0.6
            m['map'] = save_webp(Image.fromarray((np.clip(Cm, 0, 1) * 255).astype(np.uint8)), f"{hid}-{L['slot']}-c", 88); m['color'] = '#ffffff'
        if armour and not m.get('normalMap') and m.get('map'):  # raised trim piping and soft panel bevels as a normal map
            lum = np.asarray(Image.open(f"{OUT}/{m['map']}").convert('L').resize((S, S), Image.BILINEAR), np.float32) / 255
            Ht = blur(lum, S / 1024 * 1.6) * 0.012 + blur(CU, 2.0) * 0.004
            k = 30.0 * S / 1024
            gx, gy = np.gradient(Ht, axis=1) * k * S / 64, -np.gradient(Ht, axis=0) * k * S / 64
            nn = np.dstack([-gx, -gy, np.ones_like(gx)]); nn /= np.linalg.norm(nn, axis=2, keepdims=True)
            m['normalMap'] = save_webp(Image.fromarray(((nn * 0.5 + 0.5) * 255).astype(np.uint8)), f"{hid}-{L['slot']}-n", 90); m['normalScale'] = 1.0
        print('    surface', L['slot'], 'ao mean %.2f' % AO.mean(), 'wear %.3f' % wear.mean(), 'cav %.3f' % cav.mean())


def save_webp(im, name, q=82):
    p = f'{OUT}/tex/{name}.webp'
    im.save(p, 'WEBP', quality=q, method=6)
    return f'tex/{name}.webp'


def decimate(pos, faces, vt, si, sw, target):
    """Blender collapse-decimation that keeps UV seams; skin weights come from the nearest original vertex."""
    import bpy, bmesh
    from mathutils.kdtree import KDTree
    me = bpy.data.meshes.new('d'); polys = [[c[0] for c in f] for f in faces]
    me.from_pydata([tuple(p) for p in pos], [], polys); me.update()
    uvl = me.uv_layers.new(name='UV'); li = 0
    for f in faces:
        for c in f: uvl.data[li].uv = tuple(vt[c[1]]) if c[1] >= 0 else (0, 0); li += 1
    ob = bpy.data.objects.new('d', me); bpy.context.scene.collection.objects.link(ob)
    md = ob.modifiers.new('dec', 'DECIMATE'); md.decimate_type = 'COLLAPSE'; md.ratio = min(1.0, target / len(pos)); md.delimit = {'UV', 'SEAM'}; md.use_collapse_triangulate = True
    dg = bpy.context.evaluated_depsgraph_get(); ev = ob.evaluated_get(dg); m2 = ev.to_mesh()
    npos = np.array([v.co[:] for v in m2.vertices]); uv2 = m2.uv_layers.active.data
    nvt, nfaces = [], []
    for poly in m2.polygons:
        f = []
        for l in poly.loop_indices:
            nvt.append(tuple(uv2[l].uv)); f.append((m2.loops[l].vertex_index, len(nvt) - 1))
        nfaces.append(f)
    kd = KDTree(len(pos))
    for i, p in enumerate(pos): kd.insert(tuple(p), i)
    kd.balance()
    near = np.array([kd.find(tuple(p))[1] for p in npos])
    ev.to_mesh_clear(); bpy.data.objects.remove(ob); bpy.data.meshes.remove(me)
    # merge identical uv coordinates so the (vertex, uv) split below welds them again
    uvk = {}; vt2 = []; rf = []
    for f in nfaces:
        g = []
        for pv, tv in f:
            k = (round(nvt[tv][0], 5), round(nvt[tv][1], 5))
            if k not in uvk: uvk[k] = len(vt2); vt2.append(k)
            g.append((pv, uvk[k]))
        rf.append(g)
    return npos, rf, np.array(vt2), si[near], sw[near]


def bake_design(fn, S, vp, vn, vb, vu, idx, J, sculpt=None):
    """Rasterise the mesh in UV space and evaluate the hero's design at every covered texel."""
    vp, vn, vu = np.asarray(vp), np.asarray(vn), np.asarray(vu); idx = np.asarray(idx).reshape(-1, 3)
    uvp = np.stack([vu[:, 0] * S - 0.5, (1 - vu[:, 1]) * S - 0.5], 1)
    tid = np.full((S, S), -1, np.int64); bw = np.zeros((S, S, 3), np.float32)
    for t, (a, b, c) in enumerate(idx):
        A, Bq, C = uvp[a], uvp[b], uvp[c]
        x0, x1 = int(max(0, np.floor(min(A[0], Bq[0], C[0])))), int(min(S - 1, np.ceil(max(A[0], Bq[0], C[0]))))
        y0, y1 = int(max(0, np.floor(min(A[1], Bq[1], C[1])))), int(min(S - 1, np.ceil(max(A[1], Bq[1], C[1]))))
        if x1 < x0 or y1 < y0: continue
        den = (Bq[1] - C[1]) * (A[0] - C[0]) + (C[0] - Bq[0]) * (A[1] - C[1])
        if abs(den) < 1e-12: continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
        l1 = ((Bq[1] - C[1]) * (xs - C[0]) + (C[0] - Bq[0]) * (ys - C[1])) / den
        l2 = ((C[1] - A[1]) * (xs - C[0]) + (A[0] - C[0]) * (ys - C[1])) / den
        l3 = 1 - l1 - l2
        m = (l1 >= -0.02) & (l2 >= -0.02) & (l3 >= -0.02)
        tid[ys[m], xs[m]] = t; bw[ys[m], xs[m]] = np.stack([l1[m], l2[m], l3[m]], 1)
    cov = tid >= 0; T_ = idx[tid[cov]]; w = bw[cov]
    Pp = (vp[T_] * w[..., None]).sum(1); Nn = (vn[T_] * w[..., None]).sum(1); Nn /= np.linalg.norm(Nn, axis=1, keepdims=True) + 1e-9
    Bb = vb[T_[np.arange(len(T_)), w.argmax(1)]]
    col, em, rm = fn(Pp, Nn, Bb, J)
    C = np.zeros((S, S, 3), np.float32); E = np.zeros((S, S, 3), np.float32); H = np.zeros((S, S, 1), np.float32)
    C[cov] = np.clip(col, 0, 1); E[cov] = np.clip(em, 0, 1)
    if sculpt is not None: H[cov, 0] = sculpt(Pp, Nn, Bb, J)
    # pad islands so mip-maps and filtering don't bleed the background into seams
    filled = cov.copy()
    for _ in range(6):
        for img in (C, E):
            pass
        sh = [np.roll(filled, d, a) for a in (0, 1) for d in (1, -1)]
        new = ~filled & np.any(sh, axis=0)
        for img in (C, E, H):
            acc = np.zeros_like(img); cnt = np.zeros((S, S, 1), np.float32)
            for a in (0, 1):
                for d in (1, -1):
                    f = np.roll(filled, d, a)[..., None]; acc += np.roll(img, d, a) * f; cnt += f
            img[new] = (acc / np.maximum(cnt, 1))[new]
        filled |= new
    return C, E, H[..., 0], cov


# REUSE_DIR (+ REUSE_SPEC, the heroes.json that built it): a layer whose spec is unchanged is copied from that earlier
# build (geometry, weights, material, textures) instead of rebuilt, so heavy layers need no Blender decimation again
REUSE, REUSE_SPEC = os.environ.get('REUSE_DIR'), (json.load(open(os.environ['REUSE_SPEC'])) if os.environ.get('REUSE_SPEC') else {})
def reuse_layer(hero, spec):
    old = [l for l in REUSE_SPEC.get(hero, {}).get('layers', []) if l['slot'] == spec['slot']]
    if not REUSE or not old or json.dumps(old[0], sort_keys=True) != json.dumps(spec, sort_keys=True): return None
    meta = json.load(open(f'{REUSE}/{hero}.json')); buf = open(f'{REUSE}/{hero}.bin', 'rb').read()
    L = next((l for l in meta['layers'] if l['slot'] == spec['slot']), None)
    if L is None: return None
    n = L['count']; h = L.get('fmt') == 'h'
    pos = (np.frombuffer(buf, np.float16, n * 3, L['pos']) if h else np.frombuffer(buf, np.float32, n * 3, L['pos'])).reshape(n, 3).astype(np.float32)
    nrm = (np.frombuffer(buf, np.int8, n * 3, L['nrm']).astype(np.float32) / 127 if h else np.frombuffer(buf, np.float32, n * 3, L['nrm'])).reshape(n, 3)
    uv = (np.frombuffer(buf, np.float16, n * 2, L['uv']) if h else np.frombuffer(buf, np.float32, n * 2, L['uv'])).reshape(n, 2).astype(np.float32)
    idx = np.frombuffer(buf, np.uint16 if L['indexType'] == 'u16' else np.uint32, L['indexCount'], L['index']).astype(np.uint32)
    si = np.frombuffer(buf, np.uint8, n * 4, L['skinIndex']).reshape(n, 4).copy(); sw = np.frombuffer(buf, np.uint8, n * 4, L['skinWeight']).reshape(n, 4).copy()
    import shutil
    for k in ('map', 'normalMap', 'ormMap', 'emissiveMap'):
        if isinstance(L['mat'].get(k), str): shutil.copy(f"{REUSE}/{L['mat'][k]}", f"{OUT}/{L['mat'][k]}")
    print('   ', spec['slot'], 'reused')
    return {'pos': pos, 'nrm': nrm, 'uv': uv, 'idx': idx, 'si': si, 'sw': sw, 'mat': L['mat'], 'slot': spec['slot'], 'reused': True}

def components(n, faces):
    par = list(range(n))
    def find(x):
        while par[x] != x: par[x] = par[par[x]]; x = par[x]
        return x
    for f in faces:
        r0 = find(f[0][0])
        for c in f[1:]: par[find(c[0])] = r0
    return np.array([find(i) for i in range(n)])

def chunk_scale(pos, faces, si, ch):
    """Bulk up armour: each separate plate is scaled about its own centre by a factor for the bone it rides on
    (game bones: 0 torso, 12 chest, 1 head, 2/6 upper arm, 3/7 forearm, 4/8 thigh, 5/9 shin, 10/11 foot)."""
    used = sorted({c[0] for f in faces for c in f}); comp = components(len(pos), faces); out = pos.copy()
    sc = {int(k): v for k, v in ch.get('scale', {}).items()}
    for r in set(comp[used].tolist()):
        vs = np.array([v for v in used if comp[v] == r]); b = int(np.bincount(si[vs, 0]).argmax())
        f = sc.get(b, ch.get('default', 1.0))
        c = pos[vs].mean(0); out[vs] = c + (pos[vs] - c) * f
    return out

def solidify(pos, faces, si, sw, nrm, t):
    """Give a shell real thickness: an inner copy offset by t along -normal, plus rim faces on every open edge."""
    n = len(pos); P2 = np.vstack([pos, pos - nrm * t]); si2 = np.vstack([si, si]); sw2 = np.vstack([sw, sw])
    F = [list(f) for f in faces] + [[(v + n, tv) for (v, tv) in reversed(f)] for f in faces]
    cnt = {}
    for f in faces:
        for k in range(len(f)):
            a, b = f[k][0], f[(k + 1) % len(f)][0]; key = (min(a, b), max(a, b)); cnt[key] = cnt.get(key, 0) + 1
    for f in faces:
        for k in range(len(f)):
            (a, ta), (b, tb) = f[k], f[(k + 1) % len(f)]
            if cnt[(min(a, b), max(a, b))] == 1: F.append([(b, tb), (a, ta), (a + n, ta), (b + n, tb)])
    return P2, F, si2, sw2

def build_layer(hero, spec, P, delete):
    folder = f"{ASSETS}/{spec['asset']}"
    credit(folder)
    if spec.get('mat_file'): credit(os.path.dirname(f"{ASSETS}/{spec['mat_file']}"))
    clo_path = next(f for f in os.listdir(folder) if f.endswith('.mhclo'))
    clo = parse_mhclo(f'{folder}/{clo_path}')
    if spec.get('hides_body', True): delete.update(clo['delete'])
    R = reuse_layer(hero, spec)
    if R is not None: return R
    v, vt, faces = parse_obj(f"{folder}/{clo['obj']}")
    assert len(v) == len(clo['refs']), (spec['asset'], len(v), len(clo['refs']))
    pos = fit(clo, P)
    if spec.get('inflate'):
        pos = pos + vertex_normals(pos, faces) * spec['inflate']
    si, sw = weights_for(clo)
    nrm = vertex_normals(pos, faces)
    # optional: keep only the pieces that move with chosen game bones (e.g. just the chest plate of an armour set)
    if spec.get('keep_bones') is not None:
        kb = set(spec['keep_bones'])
        faces = [f for f in faces if np.mean([si[c[0], 0] in kb for c in f]) >= 0.5]
        # grow to whole connected pieces so plates are never cut in half
        if spec.get('whole_pieces', True):
            par = list(range(len(v)))
            def find(x):
                while par[x] != x: par[x] = par[par[x]]; x = par[x]
                return x
            _, _, allf = parse_obj(f"{folder}/{clo['obj']}")
            for f in allf:
                r0 = find(f[0][0])
                for c in f[1:]: par[find(c[0])] = r0
            keep_roots = {find(c[0]) for f in faces for c in f}
            faces = [f for f in allf if find(f[0][0]) in keep_roots]
    if spec['slot'] in ('armor', 'chest') and spec.get('smooth', 10):  # fitted rigid shells: remove dents from the body fit
        pos = taubin(pos, faces, spec.get('smooth', 10)); nrm = vertex_normals(pos, faces)
    ch = spec.get('chunk')
    if ch and ch.get('scale'): pos = chunk_scale(pos, faces, si, ch); nrm = vertex_normals(pos, faces)
    lim = spec.get('max_verts', MAX_VERTS); nused = len({c[0] for f in faces for c in f})
    if nused > lim:
        n0 = nused; pos, faces, vt, si, sw = decimate(pos, faces, vt, si, sw, lim * len(pos) / nused)
        nrm = vertex_normals(pos, faces)
        if spec.get('design'): _bake = (pos, nrm, si[:, 0])
        print('   ', spec['slot'], 'decimated', n0, '->', len({c[0] for f in faces for c in f}))
    if ch and ch.get('thick'):
        if ch.get('lift'): pos = pos + nrm * ch['lift']
        pos, faces, si, sw = solidify(pos, faces, si, sw, nrm, ch['thick']); nrm = vertex_normals(pos, faces)
        print('   ', spec['slot'], 'solidified', ch['thick'])
    # split vertices by (position, uv) so UV seams keep their own texture coordinates; normals stay welded
    key = {}; vp, vu, vn, vi_, vw = [], [], [], [], []; idx = []
    for f in faces:
        ids = []
        for (pv, tv) in f:
            k = (pv, tv)
            if k not in key:
                key[k] = len(vp); vp.append(pos[pv]); vn.append(nrm[pv]); vi_.append(si[pv]); vw.append(sw[pv])
                vu.append(vt[tv] if tv >= 0 else (0, 0))
            ids.append(key[k])
        for k in range(1, len(ids) - 1): idx += [ids[0], ids[k], ids[k + 1]]
    if spec.get('design'):
        _bake = (pos, nrm, si[:, 0])
    mat = parse_mhmat(f"{folder}/{clo['material']}") if clo['material'] and os.path.exists(f"{folder}/{clo['material']}") else {}
    if spec.get('mat_file'):
        mf = f"{ASSETS}/{spec['mat_file']}"; mat = parse_mhmat(mf); folder_tex = os.path.dirname(mf)
    else:
        folder_tex = folder
    m = {'name': spec['asset'].split('/')[-1], 'rough': spec.get('rough', 0.6), 'metal': spec.get('metal', 0.0),
         'color': spec.get('color', '#ffffff'), 'side': spec.get('side', 'front'), 'emissive': spec.get('emissive'),
         'sheen': spec.get('sheen', 0), 'clearcoat': spec.get('clearcoat', 0), 'emissiveIntensity': spec.get('emissiveIntensity', 1), 'emissiveMap': spec.get('emissive_from_map', False)}
    size = spec.get('tex', 1024); tag = f"{hero}-{spec['slot']}"
    if mat.get('diffuseTexture') and not spec.get('no_map') and not spec.get('design'):
        im = load_img(f"{folder_tex}/{os.path.basename(mat['diffuseTexture'])}", size)
        if spec.get('recolor'): im = recolor(im, spec['recolor'])
        if spec.get('paint'):  # clean repaint: the scan's grunge goes, its bright trim lines stay as a mask
            pt = spec['paint']; arr = np.asarray(im.convert('RGB'), np.float32) / 255; lum = arr @ np.array([0.3, 0.55, 0.15], np.float32)
            tm = np.clip((lum - pt.get('lo', 0.72)) / 0.12, 0, 1)[..., None]
            hx = lambda h: np.array([int(h.lstrip('#')[i:i + 2], 16) for i in (0, 2, 4)], np.float32) / 255
            im = Image.fromarray((np.clip(hx(pt['base']) * (1 - tm) + hx(pt['trim']) * tm, 0, 1) * 255).astype(np.uint8))
        m['map'] = save_webp(im, tag + '-c'); m['alphaTest'] = 0.5 if im.mode == 'RGBA' and spec.get('cutout') else None
        m['transparent'] = bool(im.mode == 'RGBA' and spec.get('blend'))
    if mat.get('normalmapTexture') and not spec.get('no_normal'):
        m['normalMap'] = save_webp(load_img(f"{folder_tex}/{os.path.basename(mat['normalmapTexture'])}", size).convert('RGB'), tag + '-n', 90)
        m['normalScale'] = spec.get('normalScale', float(mat.get('normalmapIntensity', 1)))
    if spec.get('design'):
        S = spec.get('design_tex', 2048); bp, bn, bb = _bake
        vpos = np.array([bp[k[0]] for k in key]); vnr = np.array([bn[k[0]] for k in key]); vbn = np.array([bb[k[0]] for k in key])
        J = {'chest': B['head'](P, 'spine02'), 'neck': B['head'](P, 'neck01'), 'pelvis': (B['head'](P, 'upperleg01.R') + B['head'](P, 'upperleg01.L')) / 2}
        hd = B['head']
        for sd in ('L', 'R'):
            J['shoulder' + sd] = hd(P, f'upperarm01.{sd}'); J['elbow' + sd] = hd(P, f'lowerarm01.{sd}'); J['wrist' + sd] = hd(P, f'wrist.{sd}')
            J['hip' + sd] = hd(P, f'upperleg01.{sd}'); J['knee' + sd] = hd(P, f'lowerleg01.{sd}'); J['ankle' + sd] = hd(P, f'foot.{sd}')
        sc = spec.get('sculpt', {}); scf = (lambda P_, N_, B_, J_: DZ.sculpt(P_, N_, B_, J_, sc)) if sc is not False else None
        C, E, H, cov = bake_design(DESIGNS[spec['design']], S, vpos, vnr, vbn, vu, idx, J, scf)
        if scf is not None:  # sculpted normal map: muscle grooves + embossed design panels + hex weave, over the fabric weave
            lum = C @ np.array([0.3, 0.55, 0.15], np.float32) + E.sum(2) * 0.3
            edge = np.hypot(*np.gradient(lum)) * 4; edge = blur(np.clip(edge * 3, 0, 1), S / 1024 * 1.2)
            Ht = H + sc.get('bevel', 0.012) * np.clip(edge, 0, 1) * cov
            Ht = blur(Ht, S / 1024 * 0.7)
            k = sc.get('strength', 1.0) * S / 2048 * 60.0
            gx, gy = np.gradient(Ht, axis=1) * k * S / 64, -np.gradient(Ht, axis=0) * k * S / 64  # image rows run down = -v
            n = np.dstack([-gx, -gy, np.ones_like(gx)]); n /= np.linalg.norm(n, axis=2, keepdims=True)
            base = m.get('normalMap')
            if base:  # blend the material's fabric weave (whiteout blend), then drop its separate scale
                fab = np.asarray(Image.open(f'{OUT}/{base}').convert('RGB').resize((S, S), Image.BILINEAR), np.float32) / 127.5 - 1
                fs = m.get('normalScale', 1.0); fab[..., :2] *= fs; fab /= np.linalg.norm(fab, axis=2, keepdims=True)
                n = np.dstack([n[..., 0] + fab[..., 0], n[..., 1] + fab[..., 1], n[..., 2] * fab[..., 2]]); n /= np.linalg.norm(n, axis=2, keepdims=True)
            m['normalMap'] = save_webp(Image.fromarray(((n * 0.5 + 0.5) * 255).astype(np.uint8)), tag + '-n', 90); m['normalScale'] = 1.0
        m['map'] = save_webp(Image.fromarray((C * 255).astype(np.uint8)), tag + '-d', 88); m['color'] = '#ffffff'
        if E.max() > 0.01:
            m['emissiveMap'] = save_webp(Image.fromarray((E * 255).astype(np.uint8)), tag + '-e', 85); m['emissive'] = '#ffffff'; m['emissiveIntensity'] = spec.get('glow', 1.6)
    rp, mp = mat.get('roughnessmapTexture'), mat.get('metallicmapTexture')
    if rp or mp:
        r = load_img(f'{folder_tex}/{os.path.basename(rp)}', size).convert('L') if rp else None
        mm = load_img(f'{folder_tex}/{os.path.basename(mp)}', size).convert('L') if mp else None
        sz = (r or mm).size
        z = Image.new('L', sz, 255)
        orm = Image.merge('RGB', (z, r.resize(sz) if r else Image.new('L', sz, 255), mm.resize(sz) if mm else Image.new('L', sz, 0)))
        m['ormMap'] = save_webp(orm, tag + '-rm', 85)
        if not rp: m['rough'] = spec.get('rough', 0.6)
        if mp: m['metal'] = spec.get('metal', 1.0)
    return {'pos': to_game(np.array(vp)).astype(np.float32), 'nrm': to_game(np.array(vn)).astype(np.float32),
            'uv': np.array(vu, np.float32), 'idx': np.array(idx, np.uint32), 'si': np.array(vi_, np.uint8), 'sw': np.array(vw, np.uint8), 'mat': m,
            'slot': spec['slot']}


CREDITS = {}
def credit(folder):
    a, lic = 'unknown', 'CC0'
    for f in os.listdir(folder):
        if f.endswith(('.mhclo', '.mhmat')):
            for ln in open(f'{folder}/{f}', encoding='utf-8', errors='replace'):
                l = ln.strip().lstrip('#').strip()
                if l.lower().startswith('author'): a = l.split(None, 1)[1].lstrip(':').strip() if len(l.split(None, 1)) > 1 else a
                if l.lower().startswith('license'): lic = l.split(None, 1)[1].lstrip(':').strip() if len(l.split(None, 1)) > 1 else lic
    CREDITS[os.path.relpath(folder, ASSETS)] = (a, lic)

def build_hero(hid, spec):
    import glob
    for f in glob.glob(f'{OUT}/tex/{hid}-*'): os.remove(f)
    P = shaped(VARIANTS[spec['body']]).copy()
    P[used_arr] = fists(P)          # posed body (fists) with helpers left at rest
    delete = set()
    layers = [build_layer(hid, l, P, delete) for l in spec['layers']]
    # body triangles that are entirely hidden under clothes are dropped
    dl = np.array([remap[i] for i in delete if i in remap], np.int64)
    hidden = np.zeros(N, bool); hidden[dl] = True
    keep = ~hidden[tris].all(axis=1)
    body_idx = tris[keep].astype(np.uint16 if N < 65536 else np.uint32)
    blobs, off = [], 0
    def push(a):
        nonlocal off
        b = a.tobytes(); pad = (-len(b)) % 4; blobs.append(b + b'\0' * pad); o = off; off += len(b) + pad; return o
    meta = {'id': hid, 'body': spec['body'], 'bodyIndex': push(body_idx), 'bodyIndexCount': int(body_idx.size), 'bodyUV': push(BODY_UV), 'gear': spec.get('gear'), 'costumeHead': bool(spec.get('costumeHead')), 'stretchy': bool(spec.get('stretchy')), 'layers': []}
    sk = spec.get('skin', {'asset': 'skins/young_caucasian_male'})
    sf = f"{ASSETS}/{sk['asset']}"; credit(sf); smat = parse_mhmat(next(f'{sf}/{x}' for x in os.listdir(sf) if x.endswith('.mhmat')))
    im = load_img(f"{sf}/{os.path.basename(smat['diffuseTexture'])}", sk.get('tex', 1024))
    if sk.get('recolor'): im = recolor(im, sk['recolor'])
    if spec.get('bodyPaint'):
        hd = B['head']; Pb = P[used_arr]
        nb = vertex_normals(Pb, [[(int(a), 0), (int(b), 0), (int(c), 0)] for a, b, c in tris])
        Jp = {'chest': hd(P, 'spine02'), 'neck': hd(P, 'neck01'), 'pelvis': (hd(P, 'upperleg01.R') + hd(P, 'upperleg01.L')) / 2}
        colr = getattr(DZ, spec['bodyPaint'] + '_paint')(Pb, nb, skin_i[:, 0], Jp, hd(P, 'eye.L'), hd(P, 'eye.R'))
        bc = np.zeros((N, 4), np.uint8); bc[:, :3] = np.clip((colr ** 2.2) * 255, 0, 255).astype(np.uint8); bc[:, 3] = 255  # linear, as three.js expects
        if spec.get('smoothHead'):  # inflatable: the head becomes a smooth vinyl dome (no nose, brow or ears)
            sel = set(np.nonzero(skin_i[:, 0] == 1)[0].tolist())
            Ps = B['smooth'](Pb, sel, it=70, lams=(0.55,))
            hc = Pb[list(sel)].mean(0); dd = Ps[list(sel)] - hc; Ps[list(sel)] = hc + dd * 1.16  # re-inflate after shrinking
            meta['bodyPos'] = push(to_game(Ps).astype(np.float16)); meta['bodyPosFmt'] = 'h'
        meta['bodyColor'] = push(bc); meta['bodyMat'] = spec.get('bodyMat', {'rough': 0.3, 'clearcoat': 1.0})
    meta['skin'] = {'map': save_webp(im.convert('RGB'), f'{hid}-skin', 85), 'rough': sk.get('rough', 0.55), 'sheen': sk.get('sheen', 0.25), 'color': sk.get('color', '#ffffff')}
    if not spec.get('no_surface'): bake_surface(hid, spec, layers, to_game(P[used_arr]), tris)
    for L in layers:
        n = len(L['pos']); ii = L['idx']; it = 'u16' if n < 65536 else 'u32'
        meta['layers'].append({'slot': L['slot'], 'count': n, 'index': push(ii.astype(np.uint16 if it == 'u16' else np.uint32)), 'indexCount': int(ii.size), 'indexType': it,
                               'pos': push(L['pos'].astype(np.float16)), 'nrm': push(np.clip(np.round(L['nrm'] * 127), -127, 127).astype(np.int8)),
                               'uv': push(L['uv'].astype(np.float16)), 'skinIndex': push(L['si']), 'skinWeight': push(L['sw']), 'mat': L['mat'], 'fmt': 'h'})
    open(f'{OUT}/{hid}.bin', 'wb').write(b''.join(blobs))
    json.dump(meta, open(f'{OUT}/{hid}.json', 'w'), indent=1)
    tv = sum(len(L['pos']) for L in layers)
    print(hid, 'layers', len(layers), 'verts', tv, 'body tris kept', int(keep.sum()), '/', len(tris), 'bytes', off)


MAX_VERTS = 16000
HEROES = json.load(open(f'{MH}/heroes.json'))
for hid, spec in HEROES.items():
    if ONLY and hid not in ONLY: continue
    build_hero(hid, spec)

ids = sorted(json.load(open(f'{OUT}/index.json')) if os.path.exists(f'{OUT}/index.json') else [])
with open(f'{OUT}/CREDITS.md', 'w') as fh:
    fh.write('# Paragon Clash hero outfits: asset credits\n\nClothing, armour, hair, eyes and skin textures come from the MakeHuman community asset packs\n'
             '(static.makehumancommunity.org/assets/assetpacks), fitted, recoloured and re-textured by mh/build_heroes.py.\n'
             'Costume designs (panels, stripes, emblems, glow lines) are original, baked by mh/designs.py.\n\n| Asset | Author | Licence |\n|---|---|---|\n')
    for k, (a, lic) in sorted(CREDITS.items()): fh.write(f'| {k} | {a} | {lic} |\n')
    det = sorted(f for f in os.listdir(f'{OUT}/tex') if f.startswith('detail-'))
    if det:  # costume micro-detail maps (mh/build_detail.py)
        fh.write('\nCostume material detail maps (tex/detail-*.webp) are derived from ambientCG scans (ambientcg.com), CC0:\n'
                 'Fabric004, Fabric061, Fabric081C, Leather033A, Leather026, Metal009, Metal027, Metal012, Rubber004, MetalPlates006.\n')
