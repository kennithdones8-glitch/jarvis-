# Kitsune-9: sculpted lacquer fox mask (raised snout, recessed eye slits with a faint amber glow, red markings),
# layered ears (bone 15) and a hair-card ponytail (bones 13-14).
import sys, os, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from gearlib import *

reset()
P, part, idx, J = load_body('female')
head = P[part == 3]
hb, top = J['headBase'], J['headTop']
HC = hb + (top - hb) * 0.42
C = np.array([0.38, 6.3, 0.0])
env = Envelope(head, C)
TMP = os.path.join(HERE, 'tmp'); os.makedirs(TMP, exist_ok=True)
ss = lambda e0, e1, x: np.clip((x - e0) / (e1 - e0), 0, 1) ** 2 * (3 - 2 * np.clip((x - e0) / (e1 - e0), 0, 1))
objs = []

# ---------------------------------------------------------------- mask
T0, T1, F0, F1 = -1.12, 1.12, -0.9, 0.85
def m_hi(t):  # top edge: a widow's peak at the centre, dipping toward the temples
    a = np.abs(t) / T1
    return 0.6 + 0.08 * np.clip(1 - np.abs(t) / 0.22, 0, 1) - 0.12 * a ** 2 + 0.2 * np.exp(-((a - 0.82) / 0.13) ** 2)  # peak + pointed temples
def m_lo(t):  # bottom edge: down to the chin at the centre, rising along the jaw
    a = np.abs(t) / T1
    return -0.82 + 0.75 * a ** 1.4

# eye slit: a tapered, upswept stroke from the inner corner to the outer corner (param space)
EYE_A, EYE_B = np.array([0.16, 0.06]), np.array([0.62, 0.21])
def slit(t, f):
    q = np.stack([np.abs(t), f], -1)
    ab = EYE_B - EYE_A
    h = np.clip(((q - EYE_A) @ ab) / (ab @ ab), 0, 1)
    d = np.linalg.norm(q - (EYE_A + ab * h[..., None]), axis=-1)
    w = 0.045 * np.sin(math.pi * (0.15 + 0.85 * h)) ** 0.6 + 0.008
    return d - w, h  # <0 inside

def snout_amt(t, f):
    # conical muzzle: tip near nose level, ridge down the centre line
    r = np.sqrt((t / 0.36) ** 2 + ((f + 0.22) / np.where(f > -0.22, 0.48, 0.32)) ** 2)
    return 0.62 * np.clip(1 - r, 0, 1) ** 1.15

def mask_off(t, f):
    o = 0.055 + 0.02 * ss(0.3, 0.7, f)  # forehead plate slightly proud
    o = o + 0.03 * np.exp(-(((np.abs(t) - 0.62) / 0.22) ** 2 + ((f + 0.18) / 0.16) ** 2))  # cheek bones
    o = o + 0.025 * np.exp(-(((np.abs(t) - 0.38) / 0.25) ** 2 + ((f - 0.3) / 0.08) ** 2))  # brow ridge over each eye
    d, h = slit(t, f)
    o = o - 0.05 * (1 - ss(-0.02, 0.015, d))  # recessed eye slits
    return o

def mask_pos(t, f, off):
    p = env.pt(t, f, off)
    s = snout_amt(t, f)
    fwd = np.array([1.0, -0.12, 0.0])
    p = p + fwd * s[..., None]
    # pinch the muzzle so its top forms a crisp ridge and the tip narrows
    p[..., 2] = p[..., 2] * (1 - 0.45 * np.clip(s / 0.5, 0, 1))
    return p

# adaptive spacing: denser through the eye band and the muzzle
tsp = np.unique(np.concatenate([np.linspace(0, 1, 13), (np.linspace(0.08, 0.7, 9) / T1 * 0.5 + 0.5), (-np.linspace(0.08, 0.7, 9) / T1 * 0.5 + 0.5)]))
fsp = np.unique(np.concatenate([np.linspace(0, 1, 11), (np.linspace(-0.0, 0.28, 6) - F0) / (F1 - F0), (np.linspace(-0.5, -0.1, 4) - F0) / (F1 - F0)]))
fsp = fsp[(fsp >= 0) & (fsp <= 1)]

LAC = None
# texture in (t, f) parameter space: u = (t - T0) / (T1 - T0), v = (f - F0) / (F1 - F0)
TS = 512
def tex_xy(t, f):
    return ((t - T0) / (T1 - T0) * TS, (1 - (f - F0) / (F1 - F0)) * TS)

def paint():
    alb = Image.new('RGB', (TS, TS), (243, 238, 228))
    emi = Image.new('RGB', (TS, TS), (0, 0, 0))
    d = ImageDraw.Draw(alb); de = ImageDraw.Draw(emi)
    RED, DRED = (196, 28, 36), (150, 18, 26)
    # per-pixel fields
    U, Vv = np.meshgrid(np.arange(TS) + 0.5, np.arange(TS) + 0.5)
    t = T0 + U / TS * (T1 - T0); f = F0 + (1 - Vv / TS) * (F1 - F0)
    A = np.asarray(alb).astype(float)
    E = np.zeros_like(A)
    def put(mask, col, soft=1.0):
        m = np.clip(mask, 0, 1)[..., None]
        A[:] = A * (1 - m) + np.array(col, float) * m
    tt = np.abs(t)
    # flame strokes over the brows: two tapered swooshes curling up toward the temples
    for k, (off, wid, t1) in enumerate([(0.0, 0.034, 0.95), (0.11, 0.022, 0.8)]):
        cy = 0.33 + off + 0.7 * np.clip(tt - 0.2, 0, None) ** 2
        taper = np.clip(1 - (tt - 0.14) / (t1 - 0.14), 0, 1) ** 0.6 * np.clip((tt - 0.12) / 0.06, 0, 1)
        put((np.abs(f - cy) < wid * taper) & (tt > 0.12), RED)
    # centre forehead mark: a red flame drop, and a line down the muzzle ridge
    r = np.sqrt((t / 0.055) ** 2 + ((f - 0.58) / 0.11) ** 2)
    put(r < 1, RED)
    put((tt < 0.012 * np.clip((f + 0.1) / 0.3, 0, 1)) & (f > -0.1) & (f < 0.4), RED)
    # one sweeping stroke under each eye, out along the cheek bone
    cy = -0.06 - 0.35 * (tt - 0.28) ** 1.2 * (tt > 0.28)
    taper = np.clip((tt - 0.25) / 0.08, 0, 1) * np.clip(1 - (tt - 0.25) / 0.6, 0, 1) ** 0.8
    put((np.abs(f - cy) < 0.03 * taper) & (tt > 0.25), RED)
    # red line round the eye slits, dark interior, glowing core
    sd, h = slit(t, f)
    put((sd < 0.018) & (sd > -0.004), DRED)
    put(sd < -0.004, (24, 10, 6))
    core = np.clip(1 - (sd + 0.032) / 0.018, 0, 1) * (sd < -0.004) * 0.85
    E[:] = np.array([255, 150, 40], float) * core[..., None]
    # nose tip (black lacquer) and a red mouth line under the muzzle
    s = snout_amt(t, f)
    put(s > 0.5, (18, 16, 16))
    # thin vermilion rim along the mask border
    hi, lo = m_hi(t), m_lo(t)
    edge = np.minimum.reduce([hi - f, f - lo, (T1 - np.abs(t)) * 1.0])
    put((edge < 0.035) & (edge > -0.2), RED)
    Image.fromarray(A.clip(0, 255).astype(np.uint8)).save(os.path.join(TMP, 'kitsune-mask.png'))
    Image.fromarray(E.clip(0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.2)).save(os.path.join(TMP, 'kitsune-mask-e.png'))

paint()
LAC = mat('kitsune_lacquer', (1, 1, 1), rough=0.3, metal=0.0, image=os.path.join(TMP, 'kitsune-mask.png'),
          emissive=(1, 1, 1), strength=0.9, emis_image=os.path.join(TMP, 'kitsune-mask-e.png'))

V, UV = [], []
for u in tsp:
    t = T0 + (T1 - T0) * u
    lo, hi = m_lo(t), m_hi(t)
    for v in fsp:
        f = lo + (hi - lo) * v
        V.append(mask_pos(t, f, mask_off(t, f)))
        UV.append(((t - T0) / (T1 - T0), (f - F0) / (F1 - F0)))
mask = mesh_obj('head_mask', V, grid_faces(len(tsp), len(fsp)), LAC, uvs=np.array(UV))
lip(mask, 0.035, bevel=0.01, segs=1, angle=50)
objs.append(mask)

# ---------------------------------------------------------------- ears (bone 15): outer shell + inner fur panel
EAR_OUT = mat('kitsune_ear', hexc('#202028'), rough=0.5, metal=0.0)
EAR_IN = mat('kitsune_earin', hexc('#e0661c'), rough=0.7, metal=0.0)
def ear(side):
    base = np.array([HC[0] - 0.06, top[1] - 0.26, side * 0.42])
    up = np.array([-0.1, 1.0, side * 0.3]); up /= np.linalg.norm(up)
    lat = np.array([0, -side * 0.3, 1.0]) * side; lat = lat - up * (lat @ up); lat /= np.linalg.norm(lat)
    fw = np.cross(up, lat) * side
    if fw[0] < 0: fw = -fw
    H, W, CUP = 0.8, 0.3, 0.42
    def surf(s, a, inset=0.0, push=0.0):
        w = W * (1 - s) ** 0.75 * (1 - inset)
        z = a * w
        x = -CUP * w * (1 - a * a) + push  # cupped: the back bulges, the front is hollow
        bend = 0.08 * s * s  # tip leans back a little
        return base + up * (s * H) + lat * z + fw * (x - bend)
    S = np.linspace(0, 1, 8) ** 0.9; A = np.linspace(-1, 1, 7)
    Vo = [surf(s, a) for s in S[:-1] for a in A] + [surf(1, 0)]
    Fo = []
    na = len(A)
    for i in range(len(S) - 2):
        for j in range(na - 1):
            a0 = i * na + j
            Fo.append((a0, a0 + 1, a0 + na + 1, a0 + na) if side > 0 else (a0, a0 + na, a0 + na + 1, a0 + 1))
    tip = len(Vo) - 1; L = (len(S) - 2) * na
    for j in range(na - 1):
        Fo.append((L + j, L + j + 1, tip) if side > 0 else (L + j, tip, L + j + 1))
    o = mesh_obj('ear_outer%s' % ('L' if side > 0 else 'R'), Vo, Fo, EAR_OUT)
    solid(o, 0.045, bevel=0, offset=0, angle=40)
    S2 = np.linspace(0.06, 0.82, 7); A2 = np.linspace(-0.75, 0.75, 6)
    Vi = [surf(s, a, inset=0.18, push=0.04 * (1 - a * a) + 0.012) for s in S2 for a in A2]
    Fi = []
    for i in range(len(S2) - 1):
        for j in range(len(A2) - 1):
            a0 = i * len(A2) + j
            Fi.append((a0, a0 + 1, a0 + len(A2) + 1, a0 + len(A2)) if side > 0 else (a0, a0 + len(A2), a0 + len(A2) + 1, a0 + 1))
    io = mesh_obj('ear_inner%s' % ('L' if side > 0 else 'R'), Vi, Fi, EAR_IN)
    # make sure the inner panel faces forward (out of the cup)
    io.data.update()
    if io.data.polygons[len(Fi) // 2].normal.x < 0:
        for p in io.data.polygons: p.flip()
    solid(io, 0.02, bevel=0, offset=-1, angle=40)
    return [o, io]
for sd in (1, -1):
    objs += ear(sd)

# ---------------------------------------------------------------- ponytail (bones 13-14): hair cards round a core
HAIR_TS = (64, 256)
def hair_tex():
    w, h = HAIR_TS
    rng = np.random.default_rng(7)
    A = np.zeros((h, w, 4))
    yy = np.linspace(0, 1, h)[:, None]
    for k in range(26):  # strands
        x0 = rng.uniform(2, w - 2); wd = rng.uniform(0.8, 2.2); ln = rng.uniform(0.75, 1.0)
        xx = np.arange(w)[None, :]
        sway = 1.5 * np.sin(yy * rng.uniform(4, 9) + rng.uniform(0, 6))
        m = np.clip(1 - np.abs(xx - x0 - sway) / wd, 0, 1) * (yy < ln)
        tone = rng.uniform(0.55, 1.0)
        c = np.array([0.13, 0.115, 0.12]) * tone + np.array([0.05, 0.03, 0.015]) * rng.uniform(0, 1)
        A[..., :3] = np.where(m[..., None] > A[..., 3:4], c, A[..., :3])
        A[..., 3] = np.maximum(A[..., 3], m)
    # card edges and tip fade
    ex = np.clip(np.minimum(np.arange(w), w - 1 - np.arange(w)) / 6, 0, 1)[None, :]
    A[..., 3] *= ex * np.clip((1 - yy) / 0.12, 0, 1) ** 0.5
    base = np.array([0.06, 0.055, 0.07])
    A[..., :3] = np.where(A[..., 3:4] > 0.02, A[..., :3], base)
    img = (A * 255).clip(0, 255).astype(np.uint8)
    Image.fromarray(img, 'RGBA').save(os.path.join(TMP, 'kitsune-hair.png'))
hair_tex()
HAIR = mat('kitsune_hair', (1, 1, 1), rough=0.55, metal=0.0, image=os.path.join(TMP, 'kitsune-hair.png'), alpha_clip=0.45, double=True)
CORE = mat('kitsune_haircore', hexc('#101014'), rough=0.6)
CORD = mat('kitsune_cord', hexc('#d4541a'), rough=0.55)

hbx, hby = HC[0], hb[1]
ctrl = np.array([[hbx - 0.62, hby + 0.47, 0], [hbx - 0.98, hby + 0.18, 0], [hbx - 1.12, hby - 0.45, 0.04], [hbx - 1.08, hby - 1.05, 0.08], [hbx - 0.95, hby - 1.55, 0.1]])
def catmull(pts, n):
    pts = np.vstack([pts[0] * 2 - pts[1], pts, pts[-1] * 2 - pts[-2]])
    out = []
    for i in range(1, len(pts) - 2):
        for s in np.linspace(0, 1, n, endpoint=False):
            p0, p1, p2, p3 = pts[i - 1:i + 3]
            out.append(0.5 * (2 * p1 + (-p0 + p2) * s + (2 * p0 - 5 * p1 + 4 * p2 - p3) * s * s + (-p0 + 3 * p1 - 3 * p2 + p3) * s ** 3))
    out.append(pts[-2])
    return np.array(out)
spine = catmull(ctrl, 5)  # 21 points
core = sweep('pony_core', spine, lambda s: 0.16 * (1 - s) ** 0.8 + 0.025, prof=8, material=CORE)
shade(core, 60); objs.append(core)
# tangent frames along the spine
Tn = np.gradient(spine, axis=0); Tn /= np.linalg.norm(Tn, axis=1)[:, None]
rng = np.random.default_rng(3)
NC = 12
cards = []
for c in range(NC):
    ang = 2 * math.pi * c / NC + rng.uniform(-0.2, 0.2)
    ln = rng.uniform(0.82, 1.0)
    rad0 = 0.2
    Vc, UVc, Fc = [], [], []
    m = len(spine)
    for i in range(m):
        s = i / (m - 1)
        if s > ln: s = ln
        p = catmull(ctrl, 5)[min(m - 1, int(round(s * (m - 1))))]
        t = Tn[min(m - 1, int(round(s * (m - 1))))]
        ref = np.array([0, 0, 1.0]); n1 = ref - t * (ref @ t); n1 /= np.linalg.norm(n1); n2 = np.cross(t, n1)
        a = ang + 0.6 * s * (1 if c % 2 else -1)  # strands twist round the bundle
        radial = n1 * math.cos(a) + n2 * math.sin(a)
        tang = np.cross(t, radial)
        rr = (rad0 * (1 - s) ** 0.7 + 0.02) * (0.8 + 0.5 * s)  # fans out a little toward the end
        ctr = p + radial * rr * 0.75 + radial * 0.06 * math.sin(s * 3.1 + c) * s
        wdt = 0.17 * (1 - s) ** 0.6 + 0.03
        Vc += [ctr - tang * wdt, ctr + tang * wdt]
        UVc += [(0, 1 - s / ln), (1, 1 - s / ln)]
    for i in range(m - 1):
        a0 = i * 2
        Fc.append((a0, a0 + 1, a0 + 3, a0 + 2))
    ob = mesh_obj('pony_card%d' % c, Vc, Fc, HAIR, uvs=np.array(UVc))
    shade(ob, 80)
    cards.append(ob)
objs += cards
# cord wrap at the root (replaces the torus)
r0 = spine[1]; t0 = Tn[1]
wrap = sweep('pony_wrap', np.array([r0 - t0 * 0.08, r0, r0 + t0 * 0.08]), lambda s: 0.175 + 0.02 * math.sin(s * math.pi), material=CORD, closed_tip=False, cap_base=False)
shade(wrap, 50); objs.append(wrap)

occ = body_occluder(P, idx, part)
bake_ao([o for o in objs if not o.name.startswith('pony_card')], occ, lo=0.5)
for o in cards:  # hair cards: plain white vertex colour (no AO)
    ca = o.data.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
    for d in ca.data: d.color = (1, 1, 1, 1)
export(objs, os.path.join(OUT, 'kitsune.glb'))
