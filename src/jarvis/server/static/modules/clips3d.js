// [anim2] Paragon Clash: clip-driven body animation for the 3D heroes (presentation only).
// The 2D engine still owns timing, states and hitboxes. Per engine step this module picks a baked clip
// (assets/anim/clips.bin: CC0 mocap from Quaternius UAL1/UAL2 + hand-keyed kicks), time-warps it to the
// engine frame (startup -> anticipation, first active frame -> contact pose, recovery -> follow-through),
// cross-fades between clips, and pulls the striking hand/foot onto the 2D skeleton's fist/foot on active
// frames (two-bone IK), so what you see is what hits. It returns the same joint structure fk() builds,
// so anim3d (lean, recoil, planted feet, look-at, springs) runs on top unchanged.
// Stance: the 2D lead limbs (side 1) are drawn by the far-side mesh limbs (P[2]) so the chest opens to the
// camera like a side-view fighting game; P.lead = 2 tells the caller which hand is the lead.
// If the clip file is missing or broken, drive() returns the fk() pose untouched.
import * as T from '../three-bundle.js';

const A = window.__pcAPI;
const { G } = A;
const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const UP = V(0, 1, 0), XAX = V(1, 0, 0);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (u) => u * u * (3 - 2 * u);
const PRES_YAW = -0.16; // turn the whole body a little further toward the camera
const qYaw = new T.Quaternion().setFromAxisAngle(UP, PRES_YAW);

let LIB = null;
const lib = { ok: false, err: null };
window.__clips = lib; // test hook
const BASE = new URL('../assets/anim/', import.meta.url);
(async () => {
  try {
    const [hdr, bin] = await Promise.all([
      fetch(new URL('clips.json', BASE)).then(r => { if (!r.ok) throw new Error('clips.json ' + r.status); return r.json(); }),
      fetch(new URL('clips.bin', BASE)).then(r => { if (!r.ok) throw new Error('clips.bin ' + r.status); return r.arrayBuffer(); })]);
    const ch = hdr.ch, raw = new Int16Array(bin);
    if (ch !== 42 || raw.length % ch) throw new Error('clip layout');
    const data = new Float32Array(raw.length), sp = hdr.scale.pos, sr = hdr.scale.rot;
    for (let i = 0; i < raw.length; i++) { const c = i % ch; data[i] = raw[i] * (c < 3 || (c >= 30 && c < 36) ? sp : sr); }
    const clips = {};
    for (const [k, m] of Object.entries(hdr.clips)) clips[k] = Object.assign({ data: data.subarray(m.off * ch, (m.off + m.n) * ch) }, m);
    // walk phase: the frame where the near (P[1]) foot is furthest forward = anim3d's heel strike for side 1
    const w = clips.walk; let best = -1e9; w.f0 = 0;
    for (let f = 0; f < w.n; f++) { const d = w.data[f * ch + 30] - w.data[f * ch]; if (d > best) { best = d; w.f0 = f; } }
    LIB = { ch, consts: hdr.consts, clips }; lib.ok = true; lib.n = Object.keys(clips).length;
  } catch (e) { lib.err = String(e); console.warn('[clips3d] clip file unavailable, using the procedural poses:', e.message || e); }
})();

// ---------------------------------------------------------------- pose records (rig-local game units)
function mkRep() { return { hip: V(), qP: new T.Quaternion(), qC: new T.Quaternion(), qH: new T.Quaternion(), cD: V(), aE: [V(), V()], aH: [V(), V()], an: [V(), V()], kp: [V(), V()] }; }
function copyRep(o, r) {
  o.hip.copy(r.hip); o.qP.copy(r.qP); o.qC.copy(r.qC); o.qH.copy(r.qH); o.cD.copy(r.cD);
  for (let i = 0; i < 2; i++) { o.aE[i].copy(r.aE[i]); o.aH[i].copy(r.aH[i]); o.an[i].copy(r.an[i]); o.kp[i].copy(r.kp[i]); }
  return o;
}
function blendRep(o, a, b, w) {
  o.hip.lerpVectors(a.hip, b.hip, w); o.qP.slerpQuaternions(a.qP, b.qP, w); o.qC.slerpQuaternions(a.qC, b.qC, w); o.qH.slerpQuaternions(a.qH, b.qH, w);
  o.cD.lerpVectors(a.cD, b.cD, w).normalize();
  for (let i = 0; i < 2; i++) {
    o.aE[i].lerpVectors(a.aE[i], b.aE[i], w).normalize(); o.aH[i].lerpVectors(a.aH[i], b.aH[i], w).normalize();
    o.an[i].lerpVectors(a.an[i], b.an[i], w); o.kp[i].lerpVectors(a.kp[i], b.kp[i], w).normalize();
  }
  return o;
}

// sample a clip at fractional frame t into a rep (game units)
const _row = new Float32Array(42);
function sample(o, hero, name, t) {
  const c = LIB.clips[name], ch = LIB.ch, n = c.n, K = LIB.consts;
  if (c.loop) { t %= n; if (t < 0) t += n; } else t = clamp(t, 0, n - 1);
  const f0 = Math.floor(t), f1 = c.loop ? (f0 + 1) % n : Math.min(n - 1, f0 + 1), u = t - f0, d = c.data;
  for (let i = 0; i < ch; i++) _row[i] = d[f0 * ch + i] * (1 - u) + d[f1 * ch + i] * u;
  const Lg = hero.len.th + hero.len.sh, aH = hero.ankleH || 0;
  const pos = (v, j) => v.set((_row[j] - K.hx0) * Lg, (_row[j + 1] - K.anY) * Lg + aH, _row[j + 2] * Lg).applyQuaternion(qYaw);
  const quat = (q, j) => q.set(_row[j], _row[j + 1], _row[j + 2], _row[j + 3]).normalize().premultiply(qYaw);
  const dir = (v, j) => v.set(_row[j], _row[j + 1], _row[j + 2]).normalize().applyQuaternion(qYaw);
  pos(o.hip, 0); quat(o.qP, 3); quat(o.qC, 7); quat(o.qH, 11); dir(o.cD, 15);
  // clip R = near side (index 0, mesh P[1]); clip L = far side / lead (index 1, mesh P[2])
  dir(o.aE[0], 18); dir(o.aH[0], 21); dir(o.aE[1], 24); dir(o.aH[1], 27);
  pos(o.an[0], 30); pos(o.an[1], 33); dir(o.kp[0], 36); dir(o.kp[1], 39);
  return o;
}

// the procedural fk() pose as a rep, with the lead limbs moved to the far side so it matches the clips
const _zf = (v) => { v.z = -v.z; return v; };
function fromFk(o, P) {
  o.hip.copy(P.hip); o.qP.copy(P.qP); o.qC.copy(P.qT); o.qH.setFromUnitVectors(UP, P.hU); o.cD.copy(P.chest).sub(P.hip).normalize();
  for (let i = 0; i < 2; i++) {
    const L = P[i === 0 ? 2 : 1];
    _zf(o.aE[i].copy(L.dE)); _zf(o.aH[i].copy(L.dH)); _zf(o.an[i].copy(L.an)); _zf(o.kp[i].copy(L.dK));
  }
  return o;
}

// ---------------------------------------------------------------- rep -> fk-style joint structure
function ik2(root, target, pole, a, b, outMid, outEnd) {
  const D = V().subVectors(target, root), d0 = D.length() || 1e-6, d = clamp(d0, Math.abs(a - b) + 1e-3, a + b - 1e-3); D.divideScalar(d0);
  const al = (a * a - b * b + d * d) / (2 * d), h = Math.sqrt(Math.max(0, a * a - al * al));
  const bend = pole.clone().addScaledVector(D, -pole.dot(D));
  if (bend.lengthSq() < 1e-8) bend.copy(XAX).addScaledVector(D, -D.x);
  bend.normalize();
  outMid.copy(root).addScaledVector(D, al).addScaledVector(bend, h);
  outEnd.copy(root).addScaledVector(D, d);
}
function build(hero, r) {
  const J = hero.J, len = hero.len;
  const chest = r.hip.clone().addScaledVector(r.cD, J.chest.distanceTo(J.pelvis));
  const out = { hip: r.hip.clone(), qP: r.qP.clone(), qT: r.qC.clone(), chest, lead: 2 };
  out.U = UP.clone().applyQuaternion(r.qC); out.F = XAX.clone().applyQuaternion(r.qC);
  out.neck = J.neck.clone().sub(J.chest).applyQuaternion(r.qC).add(chest);
  out.hU = UP.clone().applyQuaternion(r.qH);
  for (const s of [1, 2]) {
    const i = s - 1;
    const sh = J['shoulder' + s].clone().sub(J.chest).applyQuaternion(r.qC).add(chest);
    const dE = r.aE[i].clone(), dH = r.aH[i].clone();
    const el = sh.clone().addScaledVector(dE, len.ua), wr = el.clone().addScaledVector(dH, len.fa);
    const hp = J['hip' + s].clone().sub(J.pelvis).applyQuaternion(r.qP).add(r.hip);
    const kn = V(), an = V(); ik2(hp, r.an[i], r.kp[i], len.th, len.sh, kn, an);
    out[s] = { sh, el, wr, hp, kn, an, dE, dH, dK: kn.clone().sub(hp).normalize(), dF: an.clone().sub(kn).normalize() };
  }
  return out;
}

// ---------------------------------------------------------------- hitbox honesty: IK onto the 2D fist / foot
const LIMB = { hL: [['h', 2, 'h1']], hR: [['h', 1, 'h2']], fL: [['f', 2, 'f1']], fR: [['f', 1, 'f2']], hb: [['h', 2, 'h1'], ['h', 1, 'h2']] };
function moveUpper(P, d) { for (const v of [P.chest, P.neck]) v.add(d); for (const s of [1, 2]) { P[s].sh.add(d); P[s].el.add(d); P[s].wr.add(d); } }
function strikeIK(hero, P, f, sk, limb, w, dbg) {
  if (!(w > 0) || !LIMB[limb]) return;
  const face = f.face, len = hero.len, k = hero.k, Lg = len.th + len.sh;
  for (const [kind, s, key] of LIMB[limb]) {
    const p = sk[key]; if (!p) continue;
    const L = P[s], tgt = V(p[0] * face, -p[1] + (hero.lift || 0), 0);
    if (kind === 'h') {
      const off = 0.5 * k * (hero.rF || 1);
      tgt.z = L.wr.z + L.dH.z * off; // keep the clip's depth
      const wt = tgt.clone().addScaledVector(L.dH, -off);
      const reach = (len.ua + len.fa) * 0.985, dist = wt.distanceTo(L.sh);
      if (dist > reach) { const d = wt.clone().sub(L.sh).setLength(Math.min(dist - reach, 0.16 * Lg) * w); moveUpper(P, d); }
      const el = V(), wr = V(), pole = L.el.clone().sub(L.sh);
      ik2(L.sh, wt, pole, len.ua, len.fa, el, wr);
      L.el.lerp(el, w); L.dE.subVectors(L.el, L.sh).normalize(); L.el.copy(L.sh).addScaledVector(L.dE, len.ua);
      const wr2 = L.wr.clone().lerp(wr, w); L.dH.subVectors(wr2, L.el).normalize(); L.wr.copy(L.el).addScaledVector(L.dH, len.fa);
      if (dbg) dbg.push({ s, kind, err: Math.hypot(L.wr.x + L.dH.x * off - tgt.x, L.wr.y + L.dH.y * off - tgt.y) / Lg });
    } else {
      tgt.z = L.an.z;
      const reach = Lg * 0.985, dist = tgt.distanceTo(L.hp);
      if (dist > reach) { // carry the hips toward the kick, the standing foot stays planted
        const d = tgt.clone().sub(L.hp).setLength(Math.min(dist - reach, 0.18 * Lg) * w);
        P.hip.add(d); moveUpper(P, d);
        for (const o of [1, 2]) P[o].hp.add(d);
        const O = P[3 - s], kn = V(), an = V(); ik2(O.hp, O.an, O.kn.clone().sub(O.hp).add(d), len.th, len.sh, kn, an);
        O.kn.copy(kn); O.an.copy(an); O.dK.subVectors(kn, O.hp).normalize(); O.dF.subVectors(an, kn).normalize();
      }
      const kn = V(), an = V(); ik2(L.hp, tgt, L.kn.clone().sub(L.hp), len.th, len.sh, kn, an);
      L.kn.lerp(kn, w); L.dK.subVectors(L.kn, L.hp).normalize(); L.kn.copy(L.hp).addScaledVector(L.dK, len.th);
      const an2 = L.an.clone().lerp(an, w); L.dF.subVectors(an2, L.kn).normalize(); L.an.copy(L.kn).addScaledVector(L.dF, len.sh);
      if (dbg) dbg.push({ s, kind, err: Math.hypot(L.an.x - tgt.x, L.an.y - tgt.y) / Lg });
    }
  }
}

// ---------------------------------------------------------------- choosing and time-warping the clip
const ATK = { jab: 'jab', cross: 'cross', hook: 'hook', kick: 'kick', up: 'up', sweep: 'sweep', low: 'low', airP: 'airP', airK: 'airK', cast: 'cast', throw: 'throw',
  overhand: 'overhand', rearUp: 'rearUp', round: 'round', spin: 'spin', knee: 'knee', takedown: 'takedown' };
function warp(m, mf, c) {
  // engine frames -> clip frames: anticipation over startup, contact exactly on the first active frame
  const s = Math.max(1, m.s), a = Math.max(1, m.a), r = Math.max(1, m.r);
  // startup: a slow, readable wind-up, then a fast whip into the contact pose (the last ~third of startup)
  if (mf < s) { const u = mf / s; return c.c * (u < 0.62 ? 0.42 * Math.pow(u / 0.62, 1.15) : 0.42 + 0.58 * Math.pow((u - 0.62) / 0.38, 1.7)); }
  if (mf < s + a) return c.c + (c.h - c.c) * ((mf - s) / Math.max(1, a - 1));
  // recovery: hold the extension for a beat, then a controlled return (linear for long scripted recoveries, e.g. the takedown's ground strikes)
  const v = clamp((mf - s - a + 1) / r, 0, 1);
  if (c.lin) return c.h + (c.e - c.h) * v;
  const hv = clamp((v - 0.14) / 0.86, 0, 1); return c.h + (c.e - c.h) * hv * hv * (3 - 2 * hv);
}
function ikWeight(m, mf) {
  const s = m.s, a = m.a;
  if (mf < s - 3) return 0; if (mf < s) return smooth((mf - (s - 3)) / 3);
  if (mf < s + a) return 1; return clamp(1 - (mf - (s + a) + 1) / 5, 0, 1);
}
function choose(hero, f, cs) {
  const C = LIB.clips, st = f.st;
  switch (st) {
    case 'intro':
      if (f.t < 40) return { key: 'relax', clip: 'relax', t: f.t * 0.5, fade: 10 };
      if (f.t < 40 + 52) return { key: 'enter', clip: 'enter', t: (f.t - 40) * 0.5, fade: 10 };
      return { key: 'idle', clip: 'idle', t: cs.idleT * 0.5, fade: 10 };
    case 'idle': {
      if (cs.landT >= 0 && cs.landT < 14) return { key: 'land', clip: 'land', t: 1 + cs.landT * 0.9, fade: 2 };
      return { key: 'idle', clip: 'idle', t: cs.idleT * 0.5, fade: cs.lastKey === 'walk' ? 8 : 6 };
    }
    case 'walk': {
      const w = C.walk, Wk = hero.anim && hero.anim.walk, Lg = hero.len.th + hero.len.sh;
      let d = Wk ? Wk.d : 0; if (Wk && hero.anim.px != null && Math.abs(f.x - hero.anim.px) < 40) d += (f.x - hero.anim.px) * f.face;
      const u = d / (2 * 0.4 * Lg);
      return { key: 'walk', clip: 'walk', t: w.f0 + u * w.n, fade: 6 };
    }
    case 'crouch': return { key: 'crouch', clip: 'crouch', t: cs.idleT * 0.5, fade: 5 };
    case 'block': return { key: 'block', clip: 'block', t: 0, fade: 3 };
    case 'cblock': return { key: 'cblock', clip: 'cblock', t: 0, fade: 3 };
    case 'dash': return f.dashDir > 0 ? { key: 'dashF', clip: 'dashF', t: f.t * 0.85, fade: 3 } : { key: 'dashB', clip: 'dashB', t: f.t, fade: 3 };
    case 'jump': {
      const n = C.jump.n;
      if (cs.jumpT * 0.6 < n - 1) return { key: 'jump', clip: 'jump', t: cs.jumpT * 0.6, fade: 3 };
      return { key: 'air', clip: 'air', t: cs.jumpT * 0.5, fade: 8 };
    }
    case 'attack': {
      if (f.thr && C.slam) { const S = f.thr.S; return { key: 'thr' + cs.moveN, clip: 'slam', t: Math.min(1, f.thr.t / S.n) * (C.slam.n - 1), fade: 3 }; } // [throws]
      const m = f.move, base = m && ATK[m.k], nm = base && C[base + '@' + hero.id] ? base + '@' + hero.id : base; // per-hero style variant
      if (!nm || !C[nm]) return null;
      const c = C[nm];
      return { key: 'atk' + cs.moveN, clip: nm, t: warp(m, f.mf, c), fade: 2, limb: c.limb, w: ikWeight(m, f.mf) };
    }
    case 'hit': {
      const nm = f.hitPose === 'hit2' ? 'hitC' : 'hitH', n = C[nm].n;
      // start well into the clip's recoil so the body reacts on the impact frame, not after the hit-stop
      const t0 = nm === 'hitC' ? 4 : 2, t = t0 + f.t * (f.t < 4 ? 0.9 : 0.55);
      return { key: 'hit' + cs.hitN, clip: nm, t: Math.min(t, n - 1), fade: 1 };
    }
    case 'held': return { key: 'held', clip: 'hitC', t: 6, fade: 4 }; // [throws] carried: braced, limbs loose
    case 'air': return { key: 'knock', clip: 'knock', t: Math.min(f.t * 0.55, 7.5), fade: 3 };
    case 'down': {
      if (f.hp > 0 && f.t >= 26) return { key: 'getup', clip: 'getup', t: (f.t - 26) * 1.3, fade: 7 };
      return { key: 'knock', clip: 'knock', t: 8 + f.t * 0.65, fade: 4 };
    }
    case 'rise': return { key: 'getup', clip: 'getup', t: (17 + f.t) * 1.3, fade: 6 };
    case 'lose':
      if (cs.lyingKey) return { key: cs.lyingKey, clip: cs.lyingKey === 'ko' ? 'ko' : 'knock', t: 1e3, fade: 6 };
      return { key: 'ko', clip: 'ko', t: f.t * 0.5, fade: 8 };
    case 'win': return { key: 'win', clip: 'win', t: f.t * 0.5, fade: 8 };
    default: return null; // super, cine: the procedural pose
  }
}

// ---------------------------------------------------------------- per-hero fighting style
// Every hero shares the clip library, so this layer gives each one their own stance and rhythm:
// drop = hips lower (x leg length), width = feet spread, lean = torso pitch toward the foe, guard = forearms raised,
// lead / rear = lead and rear arm raised forward, head = chin up(+)/down(-), bob = bounce (x leg length),
// rate = idle tempo, sway = torso rock, wob = noodle arms (Flailo), jit = electric twitch (Voltcase), yaw = chest turned to camera.
// Full strength in idle / walk / crouch, partial in blocks and jumps, fading out as a strike lands (so hits stay honest).
const STYLE = { // arms: [rear, lead] x [upper arm raised forward (+) / dropped (-), forearm tipped back (+) / toward the foe (-)]
  warden:  { drop: .05, width: 1.22, lean: .16, arms: [[.12, .18], [.08, .1]], head: -.12, bob: .004, rate: .55, yaw: .05 },
  volt:    { drop: .015, width: .86, lean: .05, arms: [[.05, .05], [.15, -.05]], head: 0, bob: .022, rate: 1.7, jit: .07 },
  flux:    { drop: .04, width: 1.15, lean: -.02, arms: [[-.15, -.55], [.55, -1.0]], head: .02, bob: .008, rate: .9, sway: .06, yaw: .12 },
  aerion:  { drop: -.012, width: .9, lean: -.1, arms: [[-.2, -.15], [-.1, -.25]], head: .08, bob: .014, rate: .5, yaw: .1 },
  kitsune: { drop: .13, width: 1.42, lean: .3, arms: [[.6, .45], [.5, -.85]], head: .18, bob: .006, rate: 1.3, yaw: -.05 },
  graven:  { drop: .07, width: 1.35, lean: .24, arms: [[-.3, -.3], [-.25, -.35]], head: -.16, bob: .011, rate: .42, yaw: .08 },
  flailo:  { drop: 0, width: 1, lean: 0, arms: [[0, 0], [0, 0]], head: 0, bob: .016, rate: 1.2, sway: .14, wob: .38 },
};
const STYLE_W = { idle: 1, walk: 1, crouch: .7, intro: 1, block: .55, cblock: .45, dash: .6, jump: .35, air: .3, land: .8 };
const ZAX = V(0, 0, 1), _q = new T.Quaternion(), _q2 = new T.Quaternion();
const rotZ = (v, a) => v.applyQuaternion(_q.setFromAxisAngle(ZAX, a));
function applyStyle(r, hero, f, cs, w) {
  const S = STYLE[hero.id]; if (!S || !(w > 0.001)) return;
  const Lg = hero.len.th + hero.len.sh, t = cs.styT, lift = Math.sin(t * 0.21) * 0.5 + 0.5;
  r.hip.y -= (S.drop + S.bob * lift) * Lg * w;
  for (let i = 0; i < 2; i++) r.an[i].x = r.hip.x + (r.an[i].x - r.hip.x) * (1 + (S.width - 1) * w);
  const lean = (S.lean + (S.sway || 0) * Math.sin(t * 0.12)) * w, yaw = (S.yaw || 0) * w;
  _q.setFromAxisAngle(ZAX, -lean); _q2.setFromAxisAngle(UP, yaw).multiply(_q);
  r.qC.premultiply(_q2); r.cD.applyQuaternion(_q2);
  r.qH.premultiply(_q.setFromAxisAngle(ZAX, -lean * 0.55 + (S.head || 0) * w));
  for (let i = 0; i < 2; i++) { // arms follow the torso, then take the hero's guard
    r.aE[i].applyQuaternion(_q2); r.aH[i].applyQuaternion(_q2);
    const [up, fo] = S.arms[i];
    rotZ(r.aE[i], up * w); rotZ(r.aH[i], (up + fo) * w);
    if (S.wob) { rotZ(r.aE[i], S.wob * w * Math.sin(t * 0.33 + i * 1.7)); rotZ(r.aH[i], S.wob * 1.4 * w * Math.sin(t * 0.29 + 1.3 + i * 2.1)); }
    if (S.jit) rotZ(r.aH[i], S.jit * w * Math.sin(t * 2.9 + i * 1.1) * Math.max(0, Math.sin(t * 0.37 + i)));
  }
}

// ---------------------------------------------------------------- per-hero driver
const STATE = new WeakMap();
export function drive(hero, f, sk, Pfk) {
  if (!LIB || hero.portrait || !hero.len || !Pfk) return Pfk;
  try {
    let cs = STATE.get(hero);
    if (!cs) { cs = { tick: G.tick, styT: Math.random() * 50, idleT: 0, jumpT: 0, landT: -1, moveN: 0, hitN: 0, lastMove: null, lastSt: '', lastT: 0, lastKey: '', from: mkRep(), cur: mkRep(), out: mkRep(), tmp: mkRep(), fadeT: 1, fadeN: 1, has: false }; STATE.set(hero, cs); }
    if ((f.st === 'intro' && f.t < 2) || G.tick < cs.tick) { cs.has = false; cs.lyingKey = null; }
    const dt = G.paused ? 0 : clamp(G.tick - cs.tick, 0, 4); cs.tick = G.tick;
    // bookkeeping on engine transitions
    if (f.move !== cs.lastMove) { cs.moveN++; cs.lastMove = f.move; }
    if (f.st === 'hit' && (cs.lastSt !== 'hit' || f.t < cs.lastT)) cs.hitN++;
    if (f.st === 'jump' || (f.st === 'attack' && !f.grounded)) cs.landT = -1;
    cs.jumpT = f.grounded ? 0 : cs.jumpT + dt;
    if (f.st === 'idle' && f.grounded && (cs.lastSt === 'jump' || (cs.lastSt === 'attack' && cs.wasAir))) cs.landT = 0;
    else if (cs.landT >= 0) cs.landT += dt;
    if (f.st !== 'idle' && f.st !== 'jump') cs.landT = -1;
    const rate = (STYLE[hero.id] || {}).rate || 1; cs.styT += dt * rate;
    if (f.st === 'idle' || f.st === 'crouch' || f.st === 'intro') cs.idleT += dt * rate;
    if (f.st === 'air' || f.st === 'down') cs.lyingKey = 'knock'; else if (f.st === 'lose' && !cs.lyingKey && f.t > 60) cs.lyingKey = 'ko'; else if (f.st !== 'lose') cs.lyingKey = null;
    cs.wasAir = !f.grounded; cs.lastSt = f.st; cs.lastT = f.t;

    const tr = choose(hero, f, cs);
    if (tr && tr.clip && tr.clip.indexOf('@') < 0 && LIB.clips[tr.clip + '@' + hero.id]) tr.clip += '@' + hero.id; // per-fighter version of any state (get-up, block, win...)
    const key = tr ? tr.key : 'fk';
    if (tr) sample(cs.cur, hero, tr.clip, tr.t); else fromFk(cs.cur, Pfk);
    if (tr) applyStyle(cs.cur, hero, f, cs, f.st === 'attack' ? 0.75 * (1 - (tr.w || 0)) : (tr.key === 'land' ? STYLE_W.land : STYLE_W[f.st] || 0));
    if (!cs.has) { copyRep(cs.out, cs.cur); cs.has = true; cs.lastKey = key; cs.fadeT = cs.fadeN = 1; }
    else {
      if (key !== cs.lastKey) { copyRep(cs.from, cs.out); cs.fadeT = 0; cs.fadeN = tr ? tr.fade : 6; cs.lastKey = key; }
      cs.fadeT = Math.min(cs.fadeN, cs.fadeT + dt);
      const w = cs.fadeN > 0 ? smooth(clamp(cs.fadeT / cs.fadeN, 0, 1)) : 1;
      blendRep(cs.out, cs.from, cs.cur, w);
    }
    const P = build(hero, cs.out);
    if (tr && tr.limb) strikeIK(hero, P, f, sk, tr.limb, tr.w, window.__clipDbg ? (window.__clipDbg.list = window.__clipDbg.list || []) : null);
    if (window.__clipDbg) window.__clipDbg[f.i] = { key, clip: tr && tr.clip, t: tr && tr.t, w: tr && tr.w };
    return P;
  } catch (e) {
    if (!lib.failed) { lib.failed = true; console.warn('[clips3d] disabled after an error:', e); }
    LIB = null; return Pfk;
  }
}
