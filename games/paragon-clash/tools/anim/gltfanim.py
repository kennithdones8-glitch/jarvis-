# Minimal glTF 2.0 skeleton animation evaluator (numpy): global joint transforms per sampled frame.
import json, struct
import numpy as np

CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}


def load(fn):
    b = open(fn, 'rb').read()
    n = struct.unpack('<I', b[12:16])[0]
    j = json.loads(b[20:20 + n])
    off = 20 + n
    bl = struct.unpack('<I', b[off:off + 4])[0]
    binc = b[off + 8: off + 8 + bl]
    return j, binc


def acc(j, binc, i):
    a = j['accessors'][i]; bv = j['bufferViews'][a['bufferView']]
    dt = CT[a['componentType']]; nc = NC[a['type']]
    o = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    cnt = a['count']; stride = bv.get('byteStride', 0)
    isz = np.dtype(dt).itemsize * nc
    if stride and stride != isz:
        raw = np.frombuffer(binc, dtype=np.uint8, count=stride * cnt, offset=o).reshape(cnt, stride)[:, :isz]
        arr = np.frombuffer(raw.tobytes(), dtype=dt).reshape(cnt, nc)
    else:
        arr = np.frombuffer(binc, dtype=dt, count=cnt * nc, offset=o).reshape(cnt, nc)
    arr = arr.astype(np.float64)
    if a.get('normalized'):
        arr /= np.iinfo(dt).max
    return arr


def qmul(a, b):
    ax, ay, az, aw = np.moveaxis(a, -1, 0); bx, by, bz, bw = np.moveaxis(b, -1, 0)
    return np.stack([aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx,
                     aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz], -1)


def qmat(q):
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def mat2q(m):
    t = np.trace(m)
    if t > 0:
        s = np.sqrt(t + 1) * 2; return np.array([(m[2, 1] - m[1, 2]) / s, (m[0, 2] - m[2, 0]) / s, (m[1, 0] - m[0, 1]) / s, 0.25 * s])
    i = np.argmax(np.diag(m))
    if i == 0:
        s = np.sqrt(1 + m[0, 0] - m[1, 1] - m[2, 2]) * 2; return np.array([0.25 * s, (m[0, 1] + m[1, 0]) / s, (m[0, 2] + m[2, 0]) / s, (m[2, 1] - m[1, 2]) / s])
    if i == 1:
        s = np.sqrt(1 + m[1, 1] - m[0, 0] - m[2, 2]) * 2; return np.array([(m[0, 1] + m[1, 0]) / s, 0.25 * s, (m[1, 2] + m[2, 1]) / s, (m[0, 2] - m[2, 0]) / s])
    s = np.sqrt(1 + m[2, 2] - m[0, 0] - m[1, 1]) * 2; return np.array([(m[0, 2] + m[2, 0]) / s, (m[1, 2] + m[2, 1]) / s, 0.25 * s, (m[1, 0] - m[0, 1]) / s])


def trs(t, r, s):
    M = np.eye(4); M[:3, :3] = qmat(r) * s[None, :]; M[:3, 3] = t; return M


class Lib:
    def __init__(self, fn):
        self.j, self.bin = load(fn)
        j = self.j
        self.nodes = j['nodes']
        self.name2i = {nd.get('name'): i for i, nd in enumerate(self.nodes)}
        self.parent = {}
        for i, nd in enumerate(self.nodes):
            for c in nd.get('children', []):
                self.parent[c] = i
        self.anims = {a['name']: a for a in j['animations']}
        # rest (bind) globals from inverse bind matrices
        sk = j['skins'][0]
        ibm = acc(j, self.bin, sk['inverseBindMatrices']).reshape(-1, 4, 4).transpose(0, 2, 1)
        self.bind = {jn: np.linalg.inv(m) for jn, m in zip(sk['joints'], ibm)}

    def default_trs(self, i):
        nd = self.nodes[i]
        if 'matrix' in nd:
            m = np.array(nd['matrix']).reshape(4, 4).T
            t = m[:3, 3]; sc = np.linalg.norm(m[:3, :3], axis=0); r = mat2q(m[:3, :3] / sc)
            return t, r, sc
        return np.array(nd.get('translation', [0, 0, 0]), float), np.array(nd.get('rotation', [0, 0, 0, 1]), float), np.array(nd.get('scale', [1, 1, 1]), float)

    def duration(self, name):
        a = self.anims[name]
        return max(acc(self.j, self.bin, s['input'])[-1, 0] for s in a['samplers'])

    def sample(self, name, fps=30, times=None):
        """returns times, dict node -> (F,4,4) global matrices"""
        a = self.anims[name]
        dur = self.duration(name)
        if times is None:
            nF = max(2, int(round(dur * fps)) + 1)
            times = np.linspace(0, dur, nF)
        F = len(times)
        N = len(self.nodes)
        T = np.zeros((N, F, 3)); R = np.zeros((N, F, 4)); S = np.ones((N, F, 3))
        for i in range(N):
            t, r, s = self.default_trs(i); T[i] = t; R[i] = r; S[i] = s
        for ch in a['channels']:
            tg = ch['target']; node = tg.get('node'); path = tg['path']
            if node is None or path == 'weights':
                continue
            sm = a['samplers'][ch['sampler']]
            ti = acc(self.j, self.bin, sm['input'])[:, 0]; v = acc(self.j, self.bin, sm['output'])
            if sm.get('interpolation', 'LINEAR') == 'CUBICSPLINE':
                v = v.reshape(len(ti), 3, -1)[:, 1]
            out = np.zeros((F, v.shape[1]))
            for k, tt in enumerate(times):
                if tt <= ti[0]:
                    out[k] = v[0]; continue
                if tt >= ti[-1]:
                    out[k] = v[-1]; continue
                h = np.searchsorted(ti, tt) - 1; u = (tt - ti[h]) / (ti[h + 1] - ti[h])
                if path == 'rotation':
                    q0, q1 = v[h], v[h + 1]
                    if np.dot(q0, q1) < 0: q1 = -q1
                    q = q0 * (1 - u) + q1 * u; out[k] = q / np.linalg.norm(q)
                else:
                    out[k] = v[h] * (1 - u) + v[h + 1] * u
            if path == 'translation': T[node] = out
            elif path == 'rotation': R[node] = out
            elif path == 'scale': S[node] = out
        Gm = {}
        order = []
        seen = set()

        def visit(i):
            if i in seen: return
            if i in self.parent: visit(self.parent[i])
            seen.add(i); order.append(i)
        for i in range(N): visit(i)
        for i in order:
            loc = np.stack([trs(T[i, f], R[i, f], S[i, f]) for f in range(F)])
            Gm[i] = (Gm[self.parent[i]] @ loc) if i in self.parent else loc
        return times, Gm
