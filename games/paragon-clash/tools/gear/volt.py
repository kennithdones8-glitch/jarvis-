# Voltcase helmet: faceted white shell, recessed cyan visor slit, blue cheek/jaw plates with vents, ridge crest, neck guard.
import sys, os, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from gearlib import *

reset()
P, part, idx, J = load_body('hero')
head = P[part == 3]
C = np.array([0.45, 8.05, 0.0])
env = Envelope(head, C)

WHITE = mat('volt_shell', hexc('#dbe1ea'), rough=0.38, metal=0.08)
BLUE = mat('volt_blue', hexc('#1f56b0'), rough=0.42, metal=0.15)
DARK = mat('volt_dark', hexc('#0b1a36'), rough=0.6, metal=0.1)
GLOW = mat('volt_visor', hexc('#06202c'), rough=0.2, metal=0.0, emissive=hexc('#00a6ff'), strength=1.7)

ss = lambda e0, e1, x: np.clip((x - e0) / (e1 - e0), 0, 1) ** 2 * (3 - 2 * np.clip((x - e0) / (e1 - e0), 0, 1))
objs = []

# faceted dome: straight chords between 16 azimuth knots, so the shell reads as flat armour panels
NK = 16
def facetpt(t, f, off):
    t = np.asarray(t, float)
    k = (np.mod(t + math.pi + 1e-9, 2 * math.pi)) / (2 * math.pi) * NK
    k0 = np.floor(k); a = (k - k0)[..., None]
    ta = -math.pi + k0 / NK * 2 * math.pi; tb = ta + 2 * math.pi / NK
    return env.pt(ta, f, off) * (1 - a) + env.pt(tb, f, off) * a

def dome_lo(t):
    a = np.abs(np.mod(t + math.pi, 2 * math.pi) - math.pi)
    return 0.15 - 0.9 * ss(0.75, 2.6, a)
brow = lambda t, f: 0.05 * np.clip(1 - np.abs(t) / 1.0, 0, 1) * (1 - ss(0.15, 0.45, f))  # brow overhang shading the slit
ridge = lambda t, f: 0.03 * np.clip(1 - np.abs(np.sin(t)) * np.cos(f) / 0.2, 0, 1) * ss(0.2, 0.7, f)
dome = patch(env, 'head_dome', -math.pi, math.pi, dome_lo, lambda t: math.pi / 2 - 0.001,
             lambda t, f: 0.09 + brow(t, f) + ridge(t, f), nu=NK * 2, nv=11, material=WHITE, wrap=True, posfn=facetpt,
             fspace=np.concatenate([np.linspace(0, 0.8, 8), [0.9, 0.96, 1.0]]))
lip(dome, 0.06, bevel=0.018, merge=0.004, angle=16)
objs.append(dome)

# recessed visor slit (glow only here)
vis = patch(env, 'head_visor', -1.15, 1.15, lambda t: -0.1 + 0 * t, lambda t: 0.24 + 0 * t, lambda t, f: 0.045 + 0 * f, nu=16, nv=3, material=GLOW)
solid(vis, 0.02, bevel=0, angle=40)
objs.append(vis)

# faceplate: a V-keeled mouth guard under the visor
fp_hi = lambda t: 0.0 - 0.18 * (np.abs(t) / 1.25) ** 1.6
keel = lambda t, f: 0.06 * np.clip(1 - np.abs(t) / 0.4, 0, 1) ** 1.5
face = patch(env, 'head_face', -1.25, 1.25, lambda t: -1.0 + 0.12 * (np.abs(t) / 1.25) ** 2, fp_hi, lambda t, f: 0.1 + keel(t, f), nu=21, nv=9, material=WHITE)
lip(face, 0.055, bevel=0.016, angle=20)
objs.append(face)
# gill vents low on the faceplate, raked back toward the jaw
for side in (1, -1):
    for i in range(3):
        tc = side * (0.5 + 0.12 * i)
        g = patch(env, 'head_gill%d%d' % (side > 0, i), min(tc - 0.035, tc + 0.035), max(tc - 0.035, tc + 0.035), lambda t, i=i: -0.78 + 0.03 * i + 0 * t, lambda t, i=i: -0.5 - 0.03 * i + 0 * t,
                  lambda t, f: 0.156 + 0 * f, nu=2, nv=3, material=DARK)
        solid(g, 0.012, bevel=0, angle=40); objs.append(g)

# cheek / jaw plates (blue), overlapping the dome rim and the faceplate edge; three vent slots each
for side in (1, -1):
    u = lambda t: np.clip((np.abs(t) - 0.85) / 1.0, 0, 1)
    t0, t1 = (0.85, 1.85) if side > 0 else (-1.85, -0.85)
    ck = patch(env, 'head_cheek%s' % ('L' if side > 0 else 'R'), t0, t1,
               lambda t: -0.95 + 0.25 * u(t) ** 1.5, lambda t: 0.14 - 0.42 * u(t) ** 2,
               lambda t, f: 0.145 + 0.03 * np.clip(1 - np.abs(f + 0.35) / 0.4, 0, 1), nu=11, nv=9, material=BLUE)
    lip(ck, 0.05, bevel=0.016, angle=26)
    objs.append(ck)
    for i in range(3):
        fa = -0.55 + i * 0.13
        tt = side * 1.3
        vt = patch(env, 'head_vent%s%d' % ('L' if side > 0 else 'R', i), min(tt - side * 0.2, tt + side * 0.14), max(tt - side * 0.2, tt + side * 0.14), lambda t, fa=fa: fa + 0 * t, lambda t, fa=fa: fa + 0.055 + 0 * t,
                   lambda t, f: 0.198 + 0 * f, nu=3, nv=2, material=DARK)
        solid(vt, 0.012, bevel=0, angle=40); objs.append(vt)
    # swept side panel above the cheek plate
    us = lambda t: np.clip((np.abs(t) - 1.0) / 1.45, 0, 1)
    t0, t1 = (1.0, 2.45) if side > 0 else (-2.45, -1.0)
    sp = patch(env, 'head_side%s' % ('L' if side > 0 else 'R'), t0, t1, lambda t: 0.06 + 0.1 * us(t), lambda t: 0.5 - 0.36 * us(t) ** 0.8,
               lambda t, f: 0.115 + 0 * f, nu=9, nv=5, material=BLUE, posfn=facetpt)
    lip(sp, 0.025, bevel=0.01, angle=20); objs.append(sp)

# neck guard: layered blue lames round the back
for i, (fa, fb, off) in enumerate([(-0.98, -0.62, 0.13), (-1.18, -0.86, 0.16)]):
    ng = patch(env, 'head_nape%d' % i, 2.1, 2 * math.pi - 2.1, lambda t, fa=fa: fa + 0 * t, lambda t, fb=fb: fb + 0 * t, lambda t, f, off=off: off + 0 * f, nu=12, nv=3, material=BLUE)
    lip(ng, 0.05, bevel=0.014, angle=30); objs.append(ng)

# ridge crest: a blue fin from the brow over the crown to the nape
path = []
for s in np.linspace(0, 1, 18):
    ang = 0.42 + s * (math.pi - 0.42 + 0.9)  # angle in the sagittal plane, from the brow round to the back
    t = 0.0 if ang <= math.pi / 2 else math.pi
    f = ang if ang <= math.pi / 2 else math.pi - ang
    path.append((t, f, s))
V, F = [], []
for (t, f, s) in path:
    n = sdir(t, f)
    base = facetpt(t, f, 0.09 + brow(t, f) + ridge(t, f) - 0.01)
    h = 0.07 + 0.12 * math.sin(math.pi * min(1, s * 1.25)) ** 0.7
    w = 0.07 * (1 - 0.45 * s)
    z = np.array([0, 0, 1.0])
    for (dz, dh) in [(-w, 0), (-w * 0.45, h), (w * 0.45, h), (w, 0)]:
        V.append(base + z * dz + n * dh)
for i in range(len(path) - 1):
    for j in range(3):
        a = i * 4 + j
        F.append((a, a + 1, a + 5, a + 4))
F.append((0, 1, 2, 3)[::-1]); L = (len(path) - 1) * 4; F.append((L, L + 1, L + 2, L + 3))
crest = mesh_obj('head_crest', V, F, BLUE)
bv = crest.modifiers.new('b', 'BEVEL'); bv.width = 0.01; bv.segments = 2; bv.limit_method = 'ANGLE'
apply_mods(crest); shade(crest, 35)
objs.append(crest)

occ = body_occluder(P, idx, part)
bake_ao(objs, occ)
export(objs, os.path.join(OUT, 'volt.glb'))
