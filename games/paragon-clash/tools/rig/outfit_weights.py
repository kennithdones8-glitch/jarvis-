# Adds 38-bone skin weights (skinIndex38 / skinWeight38) to every hero outfit layer: each outfit vertex blends the
# weights of its four nearest body vertices (inverse distance), in the bind pose of the body the outfit was fitted to.
# Appends to <hero>.bin and records the offsets in <hero>.json; the existing buffers and offsets are untouched.
#   python3 outfit_weights.py <dir with bodies.json/bin> <heroes dir>
import json, os, sys
import numpy as np

BD, HD = sys.argv[1], sys.argv[2]
bm = json.load(open(os.path.join(BD, 'bodies.json'))); bb = open(os.path.join(BD, 'bodies.bin'), 'rb').read()
N = bm['count']
si38 = np.frombuffer(bb, np.uint8, N * 4, bm['skinIndex38']).reshape(N, 4)
sw38 = np.frombuffer(bb, np.uint8, N * 4, bm['skinWeight38']).reshape(N, 4).astype(np.float32) / 255
NB = len(bm['rig']['names'])
W = np.zeros((N, NB), np.float32)
for k in range(4): np.add.at(W, (np.arange(N), si38[:, k]), sw38[:, k])


def f16(buf, off, n): return np.frombuffer(buf, np.float16, n, off).astype(np.float32)


for hid in json.load(open(os.path.join(HD, 'index.json'))):
    jp, bp = os.path.join(HD, hid + '.json'), os.path.join(HD, hid + '.bin')
    meta = json.load(open(jp)); bin_ = bytearray(open(bp, 'rb').read())
    prev = [L[k] for L in meta['layers'] for k in ('skinIndex38', 'skinWeight38') if k in L]
    if prev: del bin_[min(prev):]  # re-run: drop the buffers this tool appended last time
    body = np.frombuffer(bb, np.float32, N * 3, bm['variants'][meta['body']]['pos']).reshape(N, 3)
    for L in meta['layers']:
        n = L['count']
        P = (f16(bin_, L['pos'], n * 3) if L.get('fmt') == 'h' else np.frombuffer(bin_, np.float32, n * 3, L['pos'])).reshape(n, 3)
        Wo = np.zeros((n, NB), np.float32)
        for a in range(0, n, 2048):
            d = np.linalg.norm(P[a:a + 2048, None, :] - body[None, :, :], axis=2)
            nn = np.argpartition(d, 4, axis=1)[:, :4]; dn = np.take_along_axis(d, nn, 1)
            w = 1 / (dn + 1e-3); w /= w.sum(axis=1, keepdims=True)
            Wo[a:a + 2048] = np.einsum('ik,ikb->ib', w, W[nn])
        top = np.argsort(-Wo, axis=1)[:, :4]; tw = np.take_along_axis(Wo, top, 1); tw /= tw.sum(axis=1, keepdims=True)
        q = np.round(tw * 255).astype(np.int32); q[:, 0] += 255 - q.sum(axis=1)
        for key, arr in (('skinIndex38', top.astype(np.uint8)), ('skinWeight38', q.astype(np.uint8))):
            while len(bin_) % 4: bin_.append(0)
            L[key] = len(bin_); bin_.extend(arr.tobytes())
    open(bp, 'wb').write(bytes(bin_)); json.dump(meta, open(jp, 'w'), separators=(',', ':'))
    print(hid, meta['body'], len(meta['layers']), 'layers', len(bin_), 'bytes')
