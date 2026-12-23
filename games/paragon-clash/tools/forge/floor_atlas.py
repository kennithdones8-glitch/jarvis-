# Builds the Orbital Forge floor atlas (colour, normal, ARM) from CC0 photo-scanned sources.
import numpy as np, json, sys, os
from PIL import Image, ImageDraw, ImageFont, ImageFilter
SRC = sys.argv[1]; OUT = sys.argv[2]
rng = np.random.default_rng(7)
AX0, AX1, AZ0, AZ1 = 0, 1600, -500, 580          # atlas world extents (x local, z)
PX = 1.28                                         # pixels per world unit
W, H = int((AX1 - AX0) * PX), int((AZ1 - AZ0) * PX)   # 2048 x 1382
def L(p): return np.asarray(Image.open(p).convert('RGB'), dtype=np.float32) / 255.0
base_c = L(f'{SRC}/acg/Metal055A_2K/Metal055A_2K-JPG_Color.jpg')
base_n = L(f'{SRC}/acg/Metal055A_2K/Metal055A_2K-JPG_NormalGL.jpg')
base_r = L(f'{SRC}/acg/Metal055A_2K/Metal055A_2K-JPG_Roughness.jpg')[..., 0]
dia_c = L(f'{SRC}/ph/metal_plate/textures/metal_plate_diff_1k.jpg')
dia_n = L(f'{SRC}/ph/metal_plate/textures/metal_plate_nor_gl_1k.jpg')
dia_r = L(f'{SRC}/ph/metal_plate/textures/metal_plate_rough_1k.jpg')[..., 0]
paint = L(f'{SRC}/acg/PaintedMetal012/PaintedMetal012_1K-JPG_Color.jpg')
chip = np.clip((paint.mean(-1) - 0.55) / 0.2, 0, 1)   # 1 = paint intact, 0 = chipped to bare metal
def tile(src, h, w, ox, oy):
    sh, sw = src.shape[:2]; yy = (np.arange(h)[:, None] + oy) % sh; xx = (np.arange(w)[None, :] + ox) % sw
    return src[yy, xx]

# rows: (z0, z1, kind, widths)
# rows: (z0, z1, kind, start offset, widths) - staggered so no seam runs straight through two rows
ROWS = [(-500, -430, 'haz', 0, [400] * 4), (-430, -330, 'dia', 100, [200] * 8),
        (-330, -110, 'main', 0, [400, 200, 400, 200, 400]), (-110, 110, 'main', 100, [300, 400, 400, 300, 200]),
        (110, 330, 'main', 250, [350, 400, 300, 300, 250]), (330, 370, 'chan', 0, [1600]), (370, 580, 'front', 150, [400] * 4)]
panels = []
for z0, z1, kind, off, ws in ROWS:
    x = off
    for w in ws: panels.append(dict(x0=x, x1=x + w, z0=z0, z1=z1, kind=kind)); x += w
col = np.zeros((H, W, 3), np.float32); nrm = np.zeros((H, W, 3), np.float32); nrm[..., 2] = 1
rough = np.zeros((H, W), np.float32); metal = np.zeros((H, W), np.float32); ao = np.ones((H, W), np.float32)
def pix(x, z): return int(round((x - AX0) * PX)), int(round((z - AZ0) * PX))
def rot_n(n, k):   # rotate tangent-space normal map (decoded -1..1) by k*90deg together with the image
    n = np.rot90(n, k).copy(); x, y = n[..., 0].copy(), n[..., 1].copy()
    for _ in range(k % 4): x, y = y, -x   # image rot90 is counter-clockwise; image y is down, GL normal y is up
    n[..., 0], n[..., 1] = x, y; return n
def tile(src, h, w, ox, oy):
    sh, sw = src.shape[:2]; yy = (np.arange(h)[:, None] + oy) % sh; xx = (np.arange(w)[None, :] + ox) % sw
    return src[yy, xx]
for p in panels:
    x0, z0 = pix(p['x0'], p['z0']); x1, z1 = pix(p['x1'], p['z1']); h, w = z1 - z0, x1 - x0
    XS = (np.arange(x0, x1) % W)
    k = int(rng.integers(0, 4)); ox, oy = int(rng.integers(0, 2048)), int(rng.integers(0, 2048))
    if p['kind'] in ('dia', 'front') and (p['kind'] == 'dia' or rng.random() < 0.5):
        s = 0.55  # diamond plate: source 1k covers ~ 1024/0.55 px -> scale the tread to ~ 9 units
        src_c = np.asarray(Image.fromarray((dia_c * 255).astype(np.uint8)).resize((int(1024 * s), int(1024 * s)), Image.LANCZOS), np.float32) / 255
        src_n = np.asarray(Image.fromarray((dia_n * 255).astype(np.uint8)).resize((int(1024 * s), int(1024 * s)), Image.LANCZOS), np.float32) / 255
        src_r = np.asarray(Image.fromarray((dia_r * 255).astype(np.uint8)).resize((int(1024 * s), int(1024 * s)), Image.LANCZOS), np.float32) / 255
        c = tile(src_c, h, w, ox, oy); g = c.mean(-1, keepdims=True)
        c = g * np.array([0.78, 0.82, 0.9]) * 1.25 + (c - g) * 0.15   # desaturate the olive scan to cool steel
        n = tile(src_n, h, w, ox, oy) * 2 - 1; r = tile(src_r, h, w, ox, oy) * 0.9 + 0.08; m = 0.9; p['mat'] = 'dia'
    else:
        c = np.rot90(base_c, k); c = tile(c, h, w, ox, oy)
        n = rot_n(base_n * 2 - 1, k); n = tile(n, h, w, ox, oy)
        r = tile(np.rot90(base_r, k), h, w, ox, oy)
        tone = rng.uniform(0.86, 1.08); tint = np.array([0.9, 0.93, 1.0]) * tone
        tone = rng.uniform(0.78, 1.15); tint = np.array([0.9, 0.93, 1.0]) * tone
        c = c * tint * 0.62                  # dark gunmetal deck
        r = np.clip(r * rng.uniform(0.55, 0.8) + 0.06, 0.08, 1); m = 1.0; p['mat'] = 'steel'
        if p['kind'] == 'main' and rng.random() < 0.22:   # painted slate panels, chipped back to steel at the wear
            ch = tile(chip, h, w, int(rng.integers(0, 1024)), int(rng.integers(0, 1024)))[..., None]
            pc = np.array([0.16, 0.19, 0.23]) * rng.uniform(0.85, 1.1)
            c = c * (1 - ch) + pc * ch; r = r * (1 - ch[..., 0]) + 0.62 * ch[..., 0]; m = 1 - ch[..., 0] * 0.9; p['mat'] = 'paint'
        if p['kind'] == 'chan': c *= 0.45; r = r * 0.5 + 0.4
    # edge wear: brighter, smoother bare metal near the panel border; grime just inside the seam
    yy, xx = np.mgrid[0:h, 0:w]; d = np.minimum(np.minimum(xx, w - 1 - xx), np.minimum(yy, h - 1 - yy)).astype(np.float32)
    wear = np.exp(-d / 3.0) * (0.6 + 0.4 * rng.random((h, w)))
    grime = np.exp(-d / 14.0)
    c = c * (1 - 0.35 * grime[..., None]) + wear[..., None] * 0.18
    r = np.clip(r + grime * 0.15 - wear * 0.2, 0.05, 1)
    # bevel normals (4 px)
    bev = np.clip(1 - d / 4.0, 0, 1) * 0.55
    gx = np.where(xx < 4, -1, np.where(xx > w - 5, 1, 0)) * (d == np.minimum(xx, w - 1 - xx))
    gy = np.where(yy < 4, 1, np.where(yy > h - 5, -1, 0)) * (d == np.minimum(yy, h - 1 - yy))
    n[..., 0] += gx * bev; n[..., 1] += gy * bev
    col[z0:z1, XS] = c; nrm[z0:z1, XS] = n; rough[z0:z1, XS] = r; metal[z0:z1, XS] = m
    ao[z0:z1, XS] = 1 - 0.45 * np.exp(-d / 3.0)
    # corner bolts
    if p['kind'] in ('main', 'front', 'haz'):
        for (bx, bz) in [(14, 14), (w - 15, 14), (14, h - 15), (w - 15, h - 15)]:
            R = 5
            for j in range(-R - 2, R + 3):
                for i in range(-R - 2, R + 3):
                    rr = (i * i + j * j) ** 0.5; X, Y = (x0 + bx + i) % W, z0 + bz + j
                    if rr <= R:
                        s = np.sqrt(max(0, 1 - (rr / R) ** 2)); nx, ny = i / R * 0.7, -j / R * 0.7
                        nrm[Y, X] = [nx, ny, s + 0.3]; col[Y, X] = col[Y, X] * 0.5 + 0.18; rough[Y, X] = 0.45; metal[Y, X] = 1
                    elif rr <= R + 2: ao[Y, X] *= 0.55; col[Y, X] *= 0.6

# ---- paint layer (alpha mask drawn with PIL in atlas pixels), chipped by the scanned paint wear
def paint_layer(draw_fn):
    m = Image.new('L', (W, H), 0); d = ImageDraw.Draw(m); draw_fn(d); return np.asarray(m, np.float32) / 255
chipT = tile(chip, H, W, 0, 0)
def apply(mask, rgb, rough_v, strength=1.0):
    a = mask * (0.25 + 0.75 * chipT) * strength
    col[:] = col * (1 - a[..., None]) + np.array(rgb) * a[..., None]
    rough[:] = rough * (1 - a) + rough_v * a; metal[:] = metal * (1 - a)
    nrm[..., 0] *= (1 - 0.6 * a); nrm[..., 1] *= (1 - 0.6 * a)
# hazard band: diagonal stripes, yellow + black
def haz(d):
    z0, z1 = pix(0, -492)[1], pix(0, -438)[1]
    for x in range(-200, W + 200, 64):
        d.polygon([(x, z1), (x + 32, z1), (x + 32 + (z1 - z0), z0), (x + (z1 - z0), z0)], fill=255)
yel = paint_layer(lambda d: d.rectangle([0, pix(0, -492)[1], W, pix(0, -438)[1]], fill=255))
blk = paint_layer(haz) * yel
apply(yel, [0.62, 0.42, 0.02], 0.55); apply(blk, [0.02, 0.02, 0.02], 0.6)
# centre emblem: worn white ring with ticks and a chevron pair, at world x=1000 -> atlas x=800, z=0
def emblem(d):
    cx, cz = pix(800, 0); R1, R2 = 190 * PX, 178 * PX
    d.ellipse([cx - R1, cz - R1, cx + R1, cz + R1], fill=255); d.ellipse([cx - R2, cz - R2, cx + R2, cz + R2], fill=0)
    import math
    for k in range(48):
        a = k / 48 * 2 * math.pi; r0, r1 = (160 if k % 4 else 140) * PX, 172 * PX
        d.line([cx + math.cos(a) * r0, cz + math.sin(a) * r0, cx + math.cos(a) * r1, cz + math.sin(a) * r1], fill=255, width=3)
    f = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', int(34 * PX))
    d.text((cx, cz), 'OF-07', font=f, fill=255, anchor='mm')
apply(paint_layer(emblem), [0.62, 0.64, 0.66], 0.7, 0.55)
# stencils: deck markings on the walkway and front rows, a pair of side boxes
def stencils(d):
    f = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', int(26 * PX))
    for x, t in [(150, 'DECK 07'), (950, 'FORGE BAY'), (1450, 'KEEP CLEAR')]:
        d.text(pix(x, -380), t, font=f, fill=255, anchor='mm')
    for x in (300, 1300):   # boxed keep-clear zones in the front row
        a, b = pix(x - 120, 410), pix(x + 120, 540); d.rectangle([a, b], outline=255, width=6)
        for k in range(-3, 4): d.line([pix(x + k * 34 - 40, 540), pix(x + k * 34 + 40, 410)], fill=255, width=5)
apply(paint_layer(stencils), [0.66, 0.66, 0.64], 0.72, 0.6)
def arrows(d):
    for x in (600, 1000):
        cx, cz = pix(x, 475)
        d.polygon([(cx - 60, cz + 30), (cx, cz - 40), (cx + 60, cz + 30), (cx + 30, cz + 30), (cx, cz - 5), (cx - 30, cz + 30)], fill=255)
apply(paint_layer(arrows), [0.65, 0.42, 0.04], 0.6, 0.7)
# scuffs (boot marks) and soft grime across the fighting rows
sc = Image.new('L', (W, H), 0); d = ImageDraw.Draw(sc)
for i in range(420):
    x, z = rng.uniform(0, W), rng.uniform(pix(0, -330)[1], pix(0, 330)[1]); r = rng.uniform(8, 60); a0 = rng.uniform(0, 360)
    d.arc([x - r, z - r * 0.5, x + r, z + r * 0.5], a0, a0 + rng.uniform(20, 90), fill=int(rng.uniform(60, 200)), width=int(rng.uniform(1, 3)))
scuff = np.asarray(sc.filter(ImageFilter.GaussianBlur(0.7)), np.float32) / 255
col *= (1 - 0.35 * scuff[..., None]); rough += scuff * 0.25
g = Image.fromarray((rng.random((H // 32, W // 32)) * 255).astype(np.uint8)).resize((W, H), Image.BICUBIC).filter(ImageFilter.GaussianBlur(24))
g = np.asarray(g, np.float32) / 255
col *= (0.85 + 0.3 * g[..., None]); rough = np.clip(rough * (0.8 + 0.45 * (1 - g)), 0.04, 1)

def save(a, name, q=86):
    Image.fromarray(np.clip(a * 255 + 0.5, 0, 255).astype(np.uint8)).save(f'{OUT}/{name}', 'WEBP', quality=q, method=6)
save(np.clip(col, 0, 1), 'floor_color.webp', 88)
nn = nrm / np.linalg.norm(nrm, axis=-1, keepdims=True); save(nn * 0.5 + 0.5, 'floor_normal.webp', 90)
save(np.stack([ao, np.clip(rough, 0, 1), metal], -1), 'floor_arm.webp', 88)
json.dump(dict(W=W, H=H, AX=[AX0, AX1], AZ=[AZ0, AZ1], panels=[{k: p[k] for k in ('x0', 'x1', 'z0', 'z1', 'kind', 'mat')} for p in panels]), open(f'{OUT}/../floor_layout.json', 'w'))
print(W, H, len(panels))
