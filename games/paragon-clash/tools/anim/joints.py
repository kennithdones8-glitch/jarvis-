import sys,os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
# joint extraction in GAME axes: +x character forward, +y up, +z character's right (near-camera side in game)
import numpy as np
from gltfanim import Lib

MAP = {
    'ual1': dict(hips='DEF-hips', chest='DEF-spine.003', neck='DEF-neck', head='DEF-head',
                 shR='DEF-upper_arm.R', elR='DEF-forearm.R', wrR='DEF-hand.R', knuR='DEF-f_middle.01.R',
                 hpR='DEF-thigh.R', knR='DEF-shin.R', anR='DEF-foot.R', toR='DEF-toe.R',
                 shL='DEF-upper_arm.L', elL='DEF-forearm.L', wrL='DEF-hand.L', knuL='DEF-f_middle.01.L',
                 hpL='DEF-thigh.L', knL='DEF-shin.L', anL='DEF-foot.L', toL='DEF-toe.L', root='root'),
    'ual2': dict(hips='pelvis', chest='spine_03', neck='neck_01', head='Head',
                 shR='upperarm_r', elR='lowerarm_r', wrR='hand_r', knuR='middle_01_r',
                 hpR='thigh_r', knR='calf_r', anR='foot_r', toR='ball_r',
                 shL='upperarm_l', elL='lowerarm_l', wrL='hand_l', knuL='middle_01_l',
                 hpL='thigh_l', knL='calf_l', anL='foot_l', toL='ball_l', root='root'),
}
# glTF character faces +Z, its right is -X  ->  game x = gz, y = gy, z = -gx
C = np.array([[0, 0, 1], [0, 1, 0], [-1, 0, 0]], float)


class Src:
    def __init__(self, key, fn):
        self.key = key; self.lib = Lib(fn); self.m = MAP[key]
        L = self.lib
        self.idx = {k: L.name2i[v] for k, v in self.m.items()}
        # rest pose from bind matrices
        self.rest = {k: (C @ L.bind[i][:3, 3]) for k, i in self.idx.items() if i in L.bind}
        self.restR = {k: (C @ L.bind[i][:3, :3] @ C.T) for k, i in self.idx.items() if i in L.bind}
        r = self.rest
        self.leg = (np.linalg.norm(r['hpR'] - r['knR']) + np.linalg.norm(r['knR'] - r['anR']))

    def frames(self, clip, fps=30):
        t, Gm = self.lib.sample(clip, fps)
        out = {}
        for k, i in self.idx.items():
            M = Gm[i]
            out[k] = np.einsum('ij,fj->fi', C, M[:, :3, 3])
            out[k + '_R'] = np.einsum('ij,fjk,lk->fil', C, M[:, :3, :3], C)
        return t, out
