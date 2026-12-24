# Paragon Clash fighter skeleton: MakeHuman's default rig (CC0) reduced to 38 bones.
# Shared by build_bodies.py (skin weights), build_heroes.py (outfit weights) and rig/build_rig.py (motion retargeting).
SIDE = ['clavicle', 'shoulder01', 'upperarm01', 'upperarm02', 'lowerarm01', 'lowerarm02', 'wrist',
        'pelvis', 'upperleg01', 'upperleg02', 'lowerleg01', 'lowerleg02', 'foot', 'toe3-1']
KEEP = ['root', 'spine05', 'spine04', 'spine03', 'spine02', 'spine01', 'neck01', 'neck02', 'neck03', 'head']
KEEP += [f'{b}.{s}' for s in 'LR' for b in SIDE]
INDEX = {b: i for i, b in enumerate(KEEP)}


def keep_of(bones, b):
    """the kept bone a MakeHuman bone's weight merges into (toes -> the middle toe, everything else -> nearest kept ancestor)"""
    if b.startswith('toe'): return 'toe3-1.' + b[-1]
    while b not in INDEX: b = bones[b]['parent']
    return b


def parents(bones):
    return [(-1 if b == 'root' else INDEX[keep_of(bones, bones[b]['parent'])]) for b in KEEP]


def weights(bones, wmat, n):
    """per-vertex top-4 (index, weight 0..1) on the kept bones, from MakeHuman's weights {vertex: {bone: w}}"""
    import numpy as np
    ji = np.zeros((n, 4), np.uint8); jw = np.zeros((n, 4), np.float32)
    for vi in range(n):
        acc = {}
        for b, w in wmat.get(vi, {}).items():
            k = INDEX[keep_of(bones, b)]; acc[k] = acc.get(k, 0) + w
        top = sorted(acc.items(), key=lambda x: -x[1])[:4] or [(0, 1.0)]
        tot = sum(w for _, w in top)
        for k, (b, w) in enumerate(top): ji[vi, k] = b; jw[vi, k] = w / tot
    return ji, jw


def quantize(jw):
    """float weights -> u8 summing to exactly 255"""
    import numpy as np
    q = np.round(jw * 255).astype(np.int32)
    q[:, 0] += 255 - q.sum(axis=1)
    return q.astype(np.uint8)
