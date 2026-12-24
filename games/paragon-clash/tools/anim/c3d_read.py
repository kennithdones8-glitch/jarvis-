"""Minimal C3D reader (points only): handles Intel, DEC (VAX F-float) and MIPS files with float or int16 data.
Returns (labels, rate, P[frames, markers, 3] in mm, with NaN for missing markers)."""
import struct, numpy as np


def _dec(b):  # VAX F-float -> IEEE: swap 16-bit words, divide by 4
    a = np.frombuffer(b, np.uint8).reshape(-1, 4)[:, [2, 3, 0, 1]].copy()
    return a.view('<f4').ravel() / 4.0


def read(path):
    d = open(path, 'rb').read()
    pblk = d[0]
    proc = d[(pblk - 1) * 512 + 3]  # 84 Intel, 85 DEC, 86 MIPS
    end = '>' if proc == 86 else '<'
    f32 = (lambda b: _dec(b)) if proc == 85 else (lambda b: np.frombuffer(b, end + 'f4'))
    h16 = lambda i: struct.unpack(end + 'H', d[2 * i:2 * i + 2])[0]
    npt, nan_pf, f0, f1 = h16(1), h16(2), h16(3), h16(4)
    scale = float(f32(d[12:16])[0]); dblk = h16(8); rate = float(f32(d[20:24])[0])
    # parameter section: find POINT:LABELS (and LABELS2), POINT:DATA_START, POINT:USED, ANALOG:USED
    params, groups = {}, {}
    o = (pblk - 1) * 512 + 4
    while True:
        nl = struct.unpack('b', d[o:o + 1])[0]; gid = struct.unpack('b', d[o + 1:o + 2])[0]
        if nl == 0: break
        name = d[o + 2:o + 2 + abs(nl)].decode('latin1').upper()
        po = o + 2 + abs(nl); nxt = struct.unpack(end + 'h', d[po:po + 2])[0]
        if gid < 0: groups[-gid] = name
        else:
            q = po + 2; t = struct.unpack('b', d[q:q + 1])[0]; nd = d[q + 1]; dims = list(d[q + 2:q + 2 + nd]); q += 2 + nd
            n = int(np.prod(dims)) if dims else 1; sz = abs(t)
            raw = d[q:q + n * sz]
            if t == -1: val = (raw, dims)
            elif t == 1: val = np.frombuffer(raw, np.int8)
            elif t == 2: val = np.frombuffer(raw, end + 'i2')
            else: val = f32(raw)
            params[(gid, name)] = val
        if nxt == 0: break
        o = po + nxt
    P = {(groups.get(g, '?'), n): v for (g, n), v in params.items()}
    def labels(key):
        if key not in P: return []
        raw, dims = P[key]; w = dims[0]
        return [raw[i * w:(i + 1) * w].decode('latin1').strip() for i in range(len(raw) // w)]
    lab = labels(('POINT', 'LABELS')) + labels(('POINT', 'LABELS2'))
    if ('POINT', 'DATA_START') in P: dblk = int(P[('POINT', 'DATA_START')][0]) & 0xFFFF
    nan = nan_pf  # analog samples per frame (all channels)
    nfr = f1 - f0 + 1
    if scale < 0:
        rec = npt * 16 + nan * 4
        P3 = np.empty((nfr, npt, 3), np.float32); o = (dblk - 1) * 512
        for i in range(nfr):
            v = f32(d[o:o + npt * 16]).reshape(npt, 4); P3[i] = v[:, :3]
            bad = v[:, 3] < 0; P3[i][bad] = np.nan; o += rec
    else:
        rec = npt * 8 + nan * 2
        P3 = np.empty((nfr, npt, 3), np.float32); o = (dblk - 1) * 512
        for i in range(nfr):
            v = np.frombuffer(d[o:o + npt * 8], end + 'i2').reshape(npt, 4).astype(np.float32); P3[i] = v[:, :3] * scale
            P3[i][v[:, 3] < 0] = np.nan; o += rec
    return lab[:npt], rate, P3
