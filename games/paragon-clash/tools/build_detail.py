# Tileable micro-detail maps for hero costumes, from CC0 ambientCG scans (see heroes/CREDITS.md).
# One RGBA image per material family: R,G = tangent-space normal x,y; B = roughness variation (0.5 = no change);
# A = cavity/albedo variation (0.5 = no change, kept >= 0.25 so browsers never touch premultiplied colour).
import sys, numpy as np
from PIL import Image
SRC = sys.argv[1]; OUT = sys.argv[2]; N = 512
FAM = {  # family: (ambientCG asset, cavity source)
  'carbon': ('Fabric004', 'Displacement'), 'weave': ('Fabric061', 'Displacement'), 'knit': ('Fabric081C', 'Displacement'),
  'leather': ('Leather033A', 'Displacement'), 'hide': ('Leather026', 'Displacement'), 'brushed': ('Metal009', 'Roughness'),
  'paint': ('Metal027', 'Displacement'), 'scratch': ('Metal012', 'Roughness'), 'rubber': ('Rubber004', 'Displacement'),
  'hexmesh': ('MetalPlates006', 'Displacement'),
}
def img(a, kind):
  im = Image.open(f'{SRC}/{a}/{a}_1K-JPG_{kind}.jpg'); return np.asarray(im.convert('RGB' if kind == 'NormalGL' else 'L').resize((N, N), Image.LANCZOS), np.float32) / 255
def norm01(x, spread):  # centre on 0.5, scale by robust spread, clip
  m = np.median(x); s = np.percentile(np.abs(x - m), 95) + 1e-4
  return np.clip(0.5 + (x - m) / s * spread, 0, 1)
for fam, (a, cav) in FAM.items():
  n = img(a, 'NormalGL'); r = img(a, 'Roughness'); c = img(a, cav)
  out = np.zeros((N, N, 4), np.float32); out[..., 0] = n[..., 0]; out[..., 1] = n[..., 1]
  out[..., 2] = norm01(r, 0.45); out[..., 3] = 0.25 + 0.75 * norm01(c, 0.45)
  Image.fromarray((out * 255 + 0.5).astype(np.uint8), 'RGBA').save(f'{OUT}/detail-{fam}.webp', lossless=True, quality=100, method=6)
  print(fam, a)
