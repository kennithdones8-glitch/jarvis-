# Converts the CC0 PBR source sets into the shipped 1K WebP maps (colour, normal, ARM = AO/rough/metal).
import numpy as np, sys
from PIL import Image
SRC, OUT = sys.argv[1], sys.argv[2]
def L(p, mode='RGB'): return np.asarray(Image.open(p).convert(mode), dtype=np.float32) / 255.0
def save(a, name, size, q=84, mode=None):
    im = Image.fromarray(np.clip(a * 255 + 0.5, 0, 255).astype(np.uint8), mode)
    if im.size[0] != size: im = im.resize((size, size if im.size[0] == im.size[1] else size * im.size[1] // im.size[0]), Image.LANCZOS)
    im.save(f'{OUT}/{name}', 'WEBP', quality=q, method=6)
def desat(c, tint, k=0.15, gain=1.0):
    g = c.mean(-1, keepdims=True); return np.clip(g * np.array(tint) * gain + (c - g) * k, 0, 1)
A = f'{SRC}/acg'; P = f'{SRC}/ph'
one = lambda a: np.ones(a.shape[:2], np.float32)
sets = {}
# diamond plate (Poly Haven metal_plate), cooled to steel
c = L(f'{P}/metal_plate/textures/metal_plate_diff_1k.jpg'); r = L(f'{P}/metal_plate/textures/metal_plate_rough_1k.jpg')[..., 0]
sets['dia'] = (desat(c, [0.8, 0.84, 0.92], 0.12, 1.3), L(f'{P}/metal_plate/textures/metal_plate_nor_gl_1k.jpg'), np.stack([one(r), r, one(r) * 0.95], -1), 1024)
# heavy plate (Poly Haven metal_plate_02), gunmetal
c = L(f'{P}/metal_plate_02/textures/metal_plate_02_diff_1k.jpg'); arm = L(f'{P}/metal_plate_02/textures/metal_plate_02_arm_1k.jpg')
arm[..., 2] = np.clip(arm[..., 2] * 0.5 + 0.5, 0, 1)
sets['plate'] = (desat(c, [0.82, 0.86, 0.95], 0.2, 1.25), L(f'{P}/metal_plate_02/textures/metal_plate_02_nor_gl_1k.jpg'), arm, 1024)
# blue painted hull plates (Poly Haven blue_metal_plate)
sets['blue'] = (L(f'{P}/blue_metal_plate/textures/blue_metal_plate_diff_1k.jpg'), L(f'{P}/blue_metal_plate/textures/blue_metal_plate_nor_gl_1k.jpg'), L(f'{P}/blue_metal_plate/textures/blue_metal_plate_arm_1k.jpg'), 1024)
# chipped white paint (ambientCG PaintedMetal012): structure paint, tinted in the material
c = L(f'{A}/PaintedMetal012/PaintedMetal012_1K-JPG_Color.jpg'); r = L(f'{A}/PaintedMetal012/PaintedMetal012_1K-JPG_Roughness.jpg')[..., 0]
m = L(f'{A}/PaintedMetal012/PaintedMetal012_1K-JPG_Metalness.jpg')[..., 0]; ao = L(f'{A}/PaintedMetal012/PaintedMetal012_1K-JPG_AmbientOcclusion.jpg')[..., 0]
sets['paint'] = (c, L(f'{A}/PaintedMetal012/PaintedMetal012_1K-JPG_NormalGL.jpg'), np.stack([ao, r, m], -1), 1024)
# worn steel (ambientCG Metal055A)
c = L(f'{A}/Metal055A/Metal055A_1K-JPG_Color.jpg'); r = L(f'{A}/Metal055A/Metal055A_1K-JPG_Roughness.jpg')[..., 0]
sets['steel'] = (c, L(f'{A}/Metal055A/Metal055A_1K-JPG_NormalGL.jpg'), np.stack([one(r), r, one(r)], -1), 1024)
# grating (ambientCG MetalWalkway004) with opacity in alpha
c = L(f'{A}/MetalWalkway004/MetalWalkway004_1K-JPG_Color.jpg'); o = L(f'{A}/MetalWalkway004/MetalWalkway004_1K-JPG_Opacity.jpg', 'L')
r = L(f'{A}/MetalWalkway004/MetalWalkway004_1K-JPG_Roughness.jpg')[..., 0]; m = L(f'{A}/MetalWalkway004/MetalWalkway004_1K-JPG_Metalness.jpg')[..., 0]
sets['grate'] = (np.concatenate([desat(c, [0.85, 0.88, 0.95], 0.35, 1.1), o[..., None]], -1), L(f'{A}/MetalWalkway004/MetalWalkway004_1K-JPG_NormalGL.jpg'), np.stack([one(r), r, m], -1), 512)
# rubber (ambientCG Rubber004): hoses and cable sheaths
r = L(f'{A}/Rubber004/Rubber004_1K-JPG_Roughness.jpg')[..., 0]
sets['rubber'] = (L(f'{A}/Rubber004/Rubber004_1K-JPG_Color.jpg'), L(f'{A}/Rubber004/Rubber004_1K-JPG_NormalGL.jpg'), np.stack([one(r), r, one(r) * 0], -1), 512)
# corrugated shutter (Poly Haven painted_metal_shutter): wall infill
c = L(f'{P}/painted_metal_shutter/textures/painted_metal_shutter_diff_1k.jpg'); r = L(f'{P}/painted_metal_shutter/textures/painted_metal_shutter_rough_1k.jpg')[..., 0]
sets['shutter'] = (c, L(f'{P}/painted_metal_shutter/textures/painted_metal_shutter_nor_gl_1k.jpg'), np.stack([one(r), r, one(r) * 0.3], -1), 1024)
for k, (c, n, arm, size) in sets.items():
    save(c, f'{k}_color.webp', size, 84, 'RGBA' if c.shape[-1] == 4 else None); save(n, f'{k}_normal.webp', size, 86); save(arm, f'{k}_arm.webp', size, 84)
# hazard paint for vertical faces: yellow/black stripes chipped by the PaintedMetal012 wear, over worn steel
W, H = 1024, 256
paint = L(f'{A}/PaintedMetal012/PaintedMetal012_1K-JPG_Color.jpg')[:H]; chip = np.clip((paint.mean(-1) - 0.5) / 0.2, 0, 1)
steel = L(f'{A}/Metal055A/Metal055A_1K-JPG_Color.jpg')[:H] * 0.7
yy, xx = np.mgrid[0:H, 0:W]; stripe = (((xx + yy) // 128) % 2 == 0).astype(np.float32)
pc = np.where(stripe[..., None] > 0, np.array([0.75, 0.52, 0.03]), np.array([0.03, 0.03, 0.03]))
c = steel * (1 - chip[..., None]) + pc * chip[..., None]
nrm = L(f'{A}/PaintedMetal012/PaintedMetal012_1K-JPG_NormalGL.jpg')[:H]
save(c, 'haz_color.webp', 1024, 86); save(nrm, 'haz_normal.webp', 1024, 84)
save(np.stack([np.ones((H, W)), 0.55 + 0.25 * (1 - chip), 1 - chip], -1), 'haz_arm.webp', 1024, 84)
print('ok')
