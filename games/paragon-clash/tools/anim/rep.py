import sys,os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from joints import Src
from gltfanim import mat2q, qmul
D='/tmp/claude-0/s/104778397766/scratchpad/dl/'
_S={}
CMU_DIR=os.environ.get('CMU_BVH','/home/user/una-dinosauria/cmu-mocap/data/')
ACCAD_DIR=os.environ.get('ACCAD_C3D','/tmp/claude-0/s/104778397766/scratchpad/dl/accad/')
def src(k):
    if k not in _S:
        if k=='cmu':
            from bvh import CMUSrc; _S[k]=CMUSrc()
        elif k=='accad':
            from c3d_src import C3DSrc; _S[k]=C3DSrc(ACCAD_DIR+'Male2MartialArtsKicks_c3d/male2 Subject Cal 2.c3d')
        if k in ('cmu','accad'): _S[k].anY=consts()['anY']  # marker/BVH captures: put each take's floor where the base library's is
        else: _S[k]=Src(k, D+('ual1/AnimationLibrary_Godot_Standard.glb' if k=='ual1' else 'ual2_UAL2_Standard.glb'))
    return _S[k]
SEGS=[('E','sh','el'),('H','el','wr'),('K','hp','kn'),('F','kn','an')]
def quat_mat(q):  # (x,y,z,w) -> 3x3
    x,y,z,w=q; return np.array([[1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w)],[2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w)],[2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)]])
def nrm(v): return v/np.linalg.norm(v,axis=-1,keepdims=True)
def qfix(q):
    q=q.copy()
    for i in range(1,len(q)):
        if np.dot(q[i],q[i-1])<0: q[i]=-q[i]
    return q
def mocap(k, clip, fps=30):
    s=src(k); t,o=s.frames(clip,fps); L=s.leg; F=len(t)
    r={'n':F}
    r['hip']=o['hips']/L
    for nm,bn in [('qP','hips'),('qC','chest'),('qH','head')]:
        Rb=s.restR[bn]; R=o[bn+'_R']
        r[nm]=qfix(np.array([mat2q(R[f]@Rb.T) for f in range(F)]))
    if k in ('cmu','accad'):
        # skeletons put their root at different heights above the hip joints: rebuild the root from the real hip-joint
        # centres and the base skeleton's own root->hip offset, so the legs map one-to-one for any performer
        b=src('ual1'); br=b.rest; mo=((br['hpR']+br['hpL'])/2-br['hips'])/b.leg
        mid=(o['hpR']+o['hpL'])/2/L
        Rp=np.array([quat_mat(q) for q in r['qP']])
        r['hip']=mid-np.einsum('fij,j->fi',Rp,mo)
    for sd in 'RL':
        for sg,a,b in SEGS: r[sd+sg]=nrm(o[b+sd]-o[a+sd])
    # extras for analysis
    J0=o['chest']-o['hips']; r['cD']=nrm(J0)
    r['_j']={k2:v/L for k2,v in o.items() if not k2.endswith('_R')}
    return r
def consts():
    s=src('ual1'); r=s.rest; L=s.leg
    th=np.linalg.norm(r['hpR']-r['knR'])/L; sh=np.linalg.norm(r['knR']-r['anR'])/L
    return dict(th=th, sh=sh, anY=r['anR'][1]/L, hipY=r['hips'][1]/L, hipW=abs(r['hpR'][2])/L, hpY=(r['hips'][1]-r['hpR'][1])/L,
                shW=abs(r['shR'][2])/L, ua=np.linalg.norm(r['shR']-r['elR'])/L, fa=np.linalg.norm(r['elR']-r['wrR'])/L,
                hip_to_hp=((r['hpR']-r['hips'])/L).tolist(), restR={k:s.restR[k] for k in ['hips','chest','head']})
if __name__=='__main__':
    c=consts(); print({k:(np.round(v,3) if not isinstance(v,dict) else '') for k,v in c.items()})
    g=mocap('ual1','Punch_Jab')
    np.set_printoptions(precision=3,suppress=True)
    for f in [0]:
        print('hip',g['hip'][f],'qP',g['qP'][f],'qC',g['qC'][f],'qH',g['qH'][f])
        for sd in 'RL':
            print(sd,[g[sd+s][f] for s in 'EHKF'])
        J=g['_j']; print('anR',J['anR'][f],'anL',J['anL'][f],'hpR',J['hpR'][f],'hpL',J['hpL'][f],'shR',J['shR'][f],'shL',J['shL'][f],'wrR',J['wrR'][f],'wrL',J['wrL'][f])
    e=mocap('ual1','Punch_Enter'); print('enter end hip',e['hip'][-1],'qC',e['qC'][-1], 'diff L dirs', [np.dot(e['L'+s][-1],g['L'+s][0]) for s in 'EHKF'])
