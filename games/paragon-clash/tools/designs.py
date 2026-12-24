# Costume designs for Paragon Clash heroes, evaluated per texel on the fitted suit (MakeHuman space: x = character's left, y up, z front).
# Each design returns (rgb [n,3] 0..1, emissive [n,3] 0..1, rough_mul [n]) for texel positions P [n,3], normals Nn [n,3] and bones B [n].
# Game bones: 0 pelvis/torso, 1 head, 2/6 upper arm, 3/7 forearm, 4/8 thigh, 5/9 shin, 10/11 feet, 12 chest.
import numpy as np

def hexc(h):
    h = h.lstrip('#'); return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], np.float32) / 255

def sstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)

def line(d, w, aa=0.012):
    """1 on a line where |d| < w, anti-aliased."""
    return 1 - sstep(w, w + aa, np.abs(d))

def mix(a, b, t):
    return a * (1 - t[:, None]) + b * t[:, None]

def zones(P, B):
    x, y, z = P[:, 0], P[:, 1], P[:, 2]
    arm = np.isin(B, (2, 3, 6, 7)); leg = np.isin(B, (4, 5, 8, 9, 10, 11)); torso = np.isin(B, (0, 12))
    return x, y, z, arm, leg, torso

def limb_angle(P, B, J):
    """Angle around the limb's own axis (0 = front, +pi/2 = outer side) and position along it (0..1), for arm/leg texels."""
    ang = np.zeros(len(P)); t = np.zeros(len(P))
    segs = {2: ('shoulderR', 'elbowR'), 3: ('elbowR', 'wristR'), 4: ('hipR', 'kneeR'), 5: ('kneeR', 'ankleR'),
            6: ('shoulderL', 'elbowL'), 7: ('elbowL', 'wristL'), 8: ('hipL', 'kneeL'), 9: ('kneeL', 'ankleL')}
    for b, (a0, a1) in segs.items():
        m = B == b
        if not m.any(): continue
        A, Bp = J[a0], J[a1]; ax = Bp - A; L = np.linalg.norm(ax); ax = ax / L
        d = P[m] - A; tt = d @ ax; perp = d - tt[:, None] * ax
        side = np.sign(A[0]) if A[0] != 0 else 1.0
        out = np.array([side, 0, 0]) - ax * ax[0] * side; out /= np.linalg.norm(out)
        fwd = np.cross(ax, out); fwd *= np.sign(fwd[2]) if fwd[2] != 0 else 1
        ang[m] = np.arctan2(perp @ out, perp @ fwd); t[m] = tt / L
    return ang, t

def chest_ref(J):
    return J['chest'], J['neck'], J['pelvis']

# ---------------------------------------------------------------- heroes
def warden(P, N, B, J):
    x, y, z, arm, leg, torso = zones(P, B); c, nk, pv = chest_ref(J)
    base, panel, trim, glow = hexc('#1a1e26'), hexc('#2b313c'), hexc('#3a4250'), hexc('#5ff2e6')
    col = np.tile(base, (len(P), 1)); em = np.zeros_like(col); r = np.ones(len(P))
    side = sstep(0.55, 0.75, np.abs(N[:, 0])) * torso            # side panels follow the flanks
    col = mix(col, panel, side)
    # armoured seam lines: sternum, collar V, ribs
    v = line(np.abs(x) - (nk[1] - y) * 0.42, 0.018) * torso * (z > 0) * (y > c[1] - 0.6) * (y < nk[1])
    st = line(x, 0.015) * torso * (z > 0) * (y < c[1] - 0.2) * (y > pv[1] + 0.25)
    col = mix(col, trim, np.clip(v + st, 0, 1))
    # chest sigil: a teal diamond "lantern" with two wings (original mark)
    dx, dy = np.abs(x), y - (c[1] + 0.15)
    diamond = ((dx / 0.16 + np.abs(dy) / 0.2) < 1) & (z > 0) & torso
    wing = (np.abs(dy - dx * 0.35 + 0.02) < 0.025) & (dx > 0.17) & (dx < 0.55) & (z > 0) & torso
    g = (diamond | wing).astype(np.float32)
    col = mix(col, glow * 0.5, g); em += g[:, None] * glow * 0.9
    # thin teal piping down the outside of arms and legs
    ang, _ = limb_angle(P, B, J)
    pipe = line(ang - np.pi / 2, 0.05, 0.04) * (arm | leg)
    em += pipe[:, None] * glow * 0.06; col = mix(col, glow * 0.3, pipe)  # trim, not a light strip: the emblem is the focal glow
    r *= 1 - 0.25 * side
    return col, em, r

def volt(P, N, B, J):
    x, y, z, arm, leg, torso = zones(P, B); c, nk, pv = chest_ref(J)
    base, white, glow = hexc('#1d3a8c'), hexc('#dfe6f2'), hexc('#7fe6ff')
    col = np.tile(base, (len(P), 1)); em = np.zeros_like(col); r = np.ones(len(P))
    ang, tl = limb_angle(P, B, J)
    flank = sstep(0.72, 0.85, np.abs(N[:, 0])) * torso + line(ang - np.pi / 2, 0.32, 0.05) * leg
    col = mix(col, white, flank)
    # circuit lines: stepped lines down the limbs, glowing
    step = np.where(np.mod(tl * 3, 1) < 0.5, 0.35, -0.35)
    circ = line(ang - step, 0.035, 0.03) * arm + line(ang - np.pi / 2 - 0.4, 0.035, 0.03) * leg
    em += circ[:, None] * glow * 0.15; col = mix(col, glow * 0.5, circ)
    # chest core: a glowing hex cell
    dx, dy = x, y - (c[1] + 0.1)
    ang = np.arctan2(dy, dx); rr = np.hypot(dx, dy)
    hexr = 0.13 / np.cos((np.mod(ang, np.pi / 3) - np.pi / 6))
    core = ((rr < hexr) & (z > 0) & torso).astype(np.float32); ring = ((rr < hexr * 1.45) & (rr > hexr * 1.15) & (z > 0) & torso).astype(np.float32)
    em += core[:, None] * glow * 1.6; col = mix(col, white, ring); col = mix(col, glow, core)
    r *= 1 - 0.3 * flank
    return col, em, r

def flux(P, N, B, J):
    x, y, z, arm, leg, torso = zones(P, B); c, nk, pv = chest_ref(J)
    base, dark, lav, glow = hexc('#4b2a9c'), hexc('#191426'), hexc('#a08ae8'), hexc('#c08cff')
    col = np.tile(base, (len(P), 1)); em = np.zeros_like(col); r = np.ones(len(P))
    # black side and inner-limb panels, lavender diagonal shift-bands across the torso
    side = sstep(0.5, 0.7, np.abs(N[:, 0])); col = mix(col, dark, side * (torso | leg) + (arm & (N[:, 2] < -0.2)) * 1.0)
    band = line(np.mod(y * 1.6 + x * 1.1 + 0.3, 1.0) - 0.5, 0.06, 0.02) * torso * (z > 0)
    col = mix(col, lav, band)
    # split-circle emblem
    dx, dy = x, y - (c[1] + 0.05); rr = np.hypot(dx, dy)
    em_m = ((rr < 0.15) & (rr > 0.1) | (np.abs(dx + dy * 0.4) < 0.02) & (rr < 0.15)) & (z > 0) & torso
    g = em_m.astype(np.float32); col = mix(col, glow, g); em += g[:, None] * glow * 1.1
    # energy line along the arms
    ang, _ = limb_angle(P, B, J)
    ln = line(ang, 0.06, 0.04) * arm; em += ln[:, None] * glow * 0.12; col = mix(col, glow * 0.55, ln)
    return col, em, r

def aerion(P, N, B, J):
    x, y, z, arm, leg, torso = zones(P, B); c, nk, pv = chest_ref(J)
    red, white, gold = hexc('#a5121f'), hexc('#efe9dd'), hexc('#e6b44c')
    col = np.tile(red, (len(P), 1)); em = np.zeros_like(col); r = np.ones(len(P))
    # white yoke over chest and shoulders, gold piping at its edge
    yk = y - (c[1] + 0.15 - np.abs(x) * 0.45)
    yoke = sstep(-0.01, 0.01, yk) * (torso | (np.isin(B, (2, 6)) & (y > c[1])))
    col = mix(col, white, yoke); col = mix(col, gold, line(yk, 0.025) * torso)
    # sun-wing emblem: gold arc with rays (original)
    dx, dy = x, y - (c[1] - 0.25); rr = np.hypot(dx, dy); ang = np.arctan2(dy, dx)
    sun = (rr < 0.09) | ((rr > 0.12) & (rr < 0.24) & (np.abs(np.mod(ang * 4 / np.pi, 1) - 0.5) < 0.12) & (dy > -0.02))
    g = (sun & (z > 0) & torso).astype(np.float32); col = mix(col, gold, g); em += g[:, None] * gold * 0.35
    # gold stripe down the outside of the legs
    ang, _ = limb_angle(P, B, J)
    st = line(ang - np.pi / 2, 0.09, 0.04) * leg + line(ang - np.pi / 2, 0.07, 0.04) * arm * (1 - yoke); col = mix(col, gold, np.clip(st, 0, 1))
    r *= 1 - 0.2 * yoke
    return col, em, r

def kitsune(P, N, B, J):
    x, y, z, arm, leg, torso = zones(P, B); c, nk, pv = chest_ref(J)
    black, char, orange = hexc('#141419'), hexc('#26262e'), hexc('#ff8a1c')
    col = np.tile(black, (len(P), 1)); em = np.zeros_like(col); r = np.ones(len(P))
    # wrapped-cloth look: diagonal charcoal wraps on forearms and shins
    wrap = line(np.mod(y * 5 + np.arctan2(P[:, 2], P[:, 0]) * 0.6, 1) - 0.5, 0.12, 0.03) * np.isin(B, (3, 7, 5, 9))
    col = mix(col, char, wrap)
    # orange sash at the waist, orange flame-cut triangles on the thighs
    sash = sstep(-0.12, -0.1, y - pv[1] - 0.35) * (1 - sstep(0.1, 0.12, y - pv[1] - 0.35)) * torso
    col = mix(col, orange, sash)
    ang, tl = limb_angle(P, B, J)
    # one flame-cut on the outer thigh: a tapering orange wedge, plus a thin line down the outer arm
    tri = (np.isin(B, (4, 8)) & (np.abs(ang - np.pi / 2) < (0.55 * (1 - tl)))).astype(np.float32)
    ln = line(ang - np.pi / 2, 0.05, 0.04) * np.isin(B, (2, 3, 6, 7))
    col = mix(col, orange, np.clip(tri + ln, 0, 1)); em += (tri * 0.04 + ln * 0.08)[:, None] * orange
    r *= 1 - 0.2 * sash
    return col, em, r

def graven(P, N, B, J):
    x, y, z, arm, leg, torso = zones(P, B); c, nk, pv = chest_ref(J)
    base, deep, vein = hexc('#1d1426'), hexc('#2e1d3f'), hexc('#a35cff')
    col = np.tile(base, (len(P), 1)); em = np.zeros_like(col); r = np.ones(len(P))
    # glowing fracture veins (a cheap Voronoi-ish crack pattern)
    def h(a): return np.mod(np.sin(a) * 43758.5453, 1)
    q = P * 1.5; cell = np.floor(q); f = q - cell; best = np.full(len(P), 9.0); second = np.full(len(P), 9.0)
    for ox in (-1, 0, 1):
        for oy in (-1, 0, 1):
            for oz in (-1, 0, 1):
                o = np.array([ox, oy, oz]); cc = cell + o
                rnd = np.stack([h(cc @ np.array([12.9, 78.2, 37.7])), h(cc @ np.array([39.3, 11.1, 83.1])), h(cc @ np.array([73.1, 52.3, 9.7]))], 1)
                d = np.linalg.norm(o + rnd - f, axis=1)
                second = np.where(d < best, best, np.minimum(second, d)); best = np.minimum(best, d)
    crack = line(second - best, 0.03, 0.03) * sstep(0.35, 0.6, h(np.floor(P[:, 1] * 1.2) * 7.1 + np.floor(P[:, 0] * 1.2) * 3.3))
    col = mix(col, deep, sstep(0.3, 0.6, best)); col = mix(col, vein * 0.6, crack); em += crack[:, None] * vein * 0.6
    return col, em, r

DESIGNS = {'warden': warden, 'volt': volt, 'flux': flux, 'aerion': aerion, 'kitsune': kitsune, 'graven': graven}

def flailo(P, N, B, J):
    """Inflatable vinyl: orange with yellow bands at chest and waist, a red seam line down each side, an original star-burst on the chest."""
    x, y, z, arm, leg, torso = zones(P, B); c, nk, pv = chest_ref(J)
    orange, yellow, red, white = hexc('#ff6a1a'), hexc('#ffd400'), hexc('#c0300c'), hexc('#fff6e0')
    col = np.tile(orange, (len(P), 1)); em = np.zeros_like(col); r = np.ones(len(P))
    band = (line(y - (c[1] + 0.05), 0.12, 0.01) + line(y - (pv[1] + 0.45), 0.1, 0.01)) * torso
    ang, tl = limb_angle(P, B, J)
    rings = line(np.mod(tl * 2 + 0.25, 1) - 0.5, 0.06, 0.02) * (arm | leg)
    col = mix(col, yellow, np.clip(band + rings, 0, 1))
    seam = line(ang - np.pi / 2, 0.025, 0.02) * (arm | leg)
    col = mix(col, red, np.clip(seam, 0, 1))
    dx, dy = x, y - (c[1] - 0.35); rr = np.hypot(dx, dy); a = np.arctan2(dy, dx)
    star = (rr < 0.2 * (0.6 + 0.4 * np.abs(np.cos(a * 4)))) & (z > 0) & torso
    col = mix(col, white, star.astype(np.float32))
    return col, em, r

def flailo_paint(P, N, B, J, eyeL, eyeR):
    """Per-vertex body paint for the exposed head: vinyl orange with a printed cartoon face (two big eyes, a grin)."""
    orange, white, black, red = hexc('#ff6a1a'), hexc('#ffffff'), hexc('#14100c'), hexc('#c0300c')
    col = np.tile(orange, (len(P), 1))
    head = B == 1
    for e in (eyeL, eyeR):
        d = np.linalg.norm((P - e) * [1, 0.8, 0.5], axis=1)
        col = np.where(((d < 0.3) & head)[:, None], white, col)
        col = np.where(((d < 0.13) & head)[:, None], black, col)
    mid = (eyeL + eyeR) / 2
    mx, my = P[:, 0] - mid[0], P[:, 1] - (mid[1] - 0.5)
    grin = (np.abs(my - 0.35 * mx ** 2 / 0.3) < 0.05) & (np.abs(mx) < 0.32) & (P[:, 2] > mid[2] - 0.4) & head
    col = np.where(grin[:, None], red, col)
    return col

DESIGNS['flailo'] = flailo

# ---------------------------------------------------------------- sculpt: height detail for the suit's normal map
def groove(d, w):
    """Soft V groove (0..1) centred on d = 0 with half-width w."""
    return np.exp(-(d / w) ** 2)

def sculpt(P, N, B, J, S=None):
    """Height (world units, ~decimetres) for armoured muscle-suit detail: carved pecs, sternum, abs, obliques,
    spine and shoulder blades, deltoid caps, biceps/triceps split, quads, knees and calves. Negative = groove."""
    S = S or {}
    x, y, z, arm, leg, torso = zones(P, B); c, nk, pv = chest_ref(J)
    ax = np.abs(x); front = z > 0; h = np.zeros(len(P))
    depth = S.get('depth', 0.022)
    pecY = c[1] - 0.15 - 0.22 * (ax / 0.9) ** 2                        # pec underline curves up toward the armpit
    pec = groove(y - pecY, 0.05) * (ax < 1.05) * (ax > 0.08) * front * torso
    stern = groove(x, 0.035) * front * torso * (y < nk[1] - 0.25) * (y > pecY.min() - 0.05)
    abTop, abBot = c[1] - 0.45, pv[1] + 0.55
    alba = groove(x, 0.03) * front * torso * (y < abTop + 0.1) * (y > abBot - 0.2)
    rows = sum(groove(y - (abTop - (abTop - abBot) * f), 0.035) for f in (0.3, 0.62)) * (ax < 0.42) * front * torso * (y < abTop) * (y > abBot)
    obl = groove(ax - (0.5 + 0.18 * np.clip((abTop - y) / max(abTop - abBot, 1e-3), 0, 1)), 0.04) * front * torso * (y < abTop + 0.25) * (y > pv[1] + 0.2)
    spine = groove(x, 0.04) * (~front) * torso * (y > pv[1] + 0.2) * (y < nk[1] - 0.15)
    scap = groove(np.hypot((ax - 0.55) / 0.35, (y - (c[1] + 0.05)) / 0.55) - 1, 0.06) * (~front) * torso
    h -= depth * np.clip(pec * 1.2 + stern * 0.8 + alba + rows * 0.8 + obl * 0.7 + spine * 0.9 + scap * 0.6, 0, 1.4)
    # pads between grooves bulge slightly (pecs, ab blocks)
    h += depth * 0.35 * ((y > pecY) & (y < pecY + 0.45) & (ax < 0.95) & front & torso)
    ang, t = limb_angle(P, B, J)
    upper = np.isin(B, (2, 6)); thigh = np.isin(B, (4, 8)); shin = np.isin(B, (5, 9)); fore = np.isin(B, (3, 7))
    delt = groove(t - 0.32, 0.05) * upper * (np.cos(ang) > -0.2)       # deltoid cap line
    split = groove(np.abs(ang) - np.pi / 2, 0.18) * upper * (t > 0.3)   # biceps / triceps split on the sides
    quad = groove(ang - 0.45, 0.16) * thigh * (t > 0.25) * (t < 0.92) + groove(ang + 0.55, 0.16) * thigh * (t > 0.35) * (t < 0.9)
    knee = groove(t - 0.97, 0.05) * thigh + groove(t - 0.04, 0.05) * shin
    calf = groove(np.abs(ang) - 2.6, 0.2) * shin * (t > 0.1) * (t < 0.55)
    wrist = groove(t - 0.86, 0.04) * fore
    h -= depth * np.clip(delt + split * 0.6 + quad * 0.8 + knee * 0.9 + calf * 0.6 + wrist * 0.5, 0, 1.3)
    # micro texture: a fine hex weave (armoured stretch fabric), planar-projected along the dominant normal axis
    if S.get('hex', 0.15) > 0:
        k = S.get('hex_scale', 14.0); a = np.abs(N).argmax(1)
        u = np.where(a == 0, z, x) * k; v = np.where(a == 1, z, y) * k
        q = u * 0.57735 * 2; r_ = v - u * 0.57735
        fx, fy, fz = np.mod(q, 1) - 0.5, np.mod(r_, 1) - 0.5, np.mod(-q - r_, 1) - 0.5
        cell = np.maximum(np.maximum(np.abs(fx), np.abs(fy)), np.abs(fz))
        h -= depth * S.get('hex', 0.15) * groove(cell - 0.5, 0.06) * (torso | arm | leg)
    return h
