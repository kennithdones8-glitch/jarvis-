// Paragon Clash: presentation-only animation layer for the 3D heroes.
// Everything here changes how the rigged bodies LOOK; nothing feeds back into the fight engine
// (hitboxes, timing and the 2D skeleton are untouched). The Hero class calls:
//   createAnimState(hero)                 once, at the end of buildHuman
//   extraRest(J0, k)                      rest positions of the extra bones (ponytail x2, ears)
//   chainWeights(geo, b0, b1, y0, y1)     skin weights that blend a tube from bone b0 to bone b1
//   twist(hero, f, sk)                    chest twist into strikes / open to camera on win (inside fk)
//   between(st, hero, f)                  top of updateHuman: no new engine step -> interpolate, skip the rest
//   shapePose(st, hero, f, P, ox, oy)     after fk: additive lean, recoil, squash, look-at (on the fk result)
//   secondary(st, hero, f, P, ox, oy)     after the bones are set: feet, ponytail and ear springs, hit jitter
//   snapshot(st, hero)                    end of updateHuman: store this step, blend toward it
import * as T from '../three-bundle.js';

const A = window.__pcAPI;
const { G, GROUND } = A;
const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const ZAX = V(0, 0, 1);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const DT = 1 / 60;
const HEADS = new WeakMap(); // fighter -> world position of the head centre (for the opponent's look-at)
const qa = new T.Quaternion(), qb = new T.Quaternion(), va = V(), vb = V(), vc = V();

// damped spring on a scalar: x'' = w^2 (target - x) - 2 z w x'
const spring = (w, z) => ({ x: 0, v: 0, w, z });
function stepSpring(s, target, n) {
  for (let i = 0; i < n; i++) {
    const a = s.w * s.w * (target - s.x) - 2 * s.z * s.w * s.v;
    s.v += a * DT; s.x += s.v * DT;
  }
  return s.x;
}

export function extraRest(J, k) {
  // ponytail root and middle (Kitsune), ear pivot: the same landmarks heroGear uses (J is already scaled by k)
  const HC = J.headBase.clone().lerp(J.headTop, 0.42), hb = J.headBase.y, top = J.headTop.y;
  return [V(HC.x - 0.7 * k, hb + 0.45 * k, 0), V(HC.x - 1.1 * k, hb - 0.6 * k, 0.05 * k), V(HC.x - 0.05 * k, top - 0.18 * k, 0)];
}
const PONY_TIP = V(0.15, -0.9, 0.05); // tip relative to the middle bone, body units

export function chainWeights(g, b0, b1, y0, y1) {
  // vertices above y0 follow b0, below y1 follow b1, blended in between
  const p = g.attributes.position, n = p.count, si = new Uint8Array(n * 4), sw = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const t = clamp((y0 - p.getY(i)) / (y0 - y1), 0, 1), u = t * t * (3 - 2 * t), w1 = Math.round(u * 255);
    si[i * 4] = b0; si[i * 4 + 1] = b1; sw[i * 4] = 255 - w1; sw[i * 4 + 1] = w1;
  }
  return [si, sw];
}

export function createAnimState(hero) {
  const J = hero.J, nB = hero.bones.length;
  const st = {
    tick: -1, simTick: -1, rInt: 1000 / 60, stepDt: 1000 / 60, tTick: 0, lastR: 0, prev: null, cur: null,
    recoil: spring(17, 0.42), headR: spring(13, 0.35), lean: spring(10, 1), squash: spring(15, 0.5), look: spring(8, 1),
    ear: spring(26, 0.18), pend: 0, jit: 0, hp: null, px: null, air: false, vy: 0, actMove: null, lastSt: '',
    pony: null, headV: null, nB, walk: { w: 0, d: 0, x0: null },
  };
  if (nB > 13) {
    const r = hero.bones.map(b => b.position.clone()); st.restB = r;
    const tip = r[14].clone().addScaledVector(PONY_TIP, hero.k);
    st.ponyRest = { d01: r[14].clone().sub(r[13]), d12: tip.sub(r[14]) };
  }
  return st;
}

// ---- chest twist (called from fk, replaces the plain attack ramp)
export function twist(hero, f, sk) {
  let tgt = 0, rate = 0.2;
  const m = f.move;
  if ((f.st === 'attack' || f.st === 'super') && m && A.POSE[m.k]) {
    // which arm is the striking one: the one the key pose raises further forward
    const K = A.POSE[m.k], side = (K.ua1 || 0) >= (K.ua2 || 0) ? 1 : -1, amp = clamp(Math.abs((K.ua1 || 0) - (K.ua2 || 0)) / 60, 0.35, 1.2);
    if (f.mf < m.s) { tgt = -0.55 * side * amp; rate = 0.25 }          // coil away
    else if (f.mf < m.s + m.a) { tgt = 1.25 * side * amp; rate = 0.55 } // snap into the strike
    else tgt = 0.5 * side * amp * (1 - (f.mf - m.s - m.a) / Math.max(1, m.r)); // follow through and settle
  } else if (f.st === 'attack' || f.st === 'super') tgt = 1;
  else if (f.st === 'win' || f.st === 'intro') { tgt = -1.3; rate = 0.08 } // open the chest to the camera
  else if (f.st === 'hit') tgt = -0.5;
  if (hero.portrait) return 0;
  return (hero.twist || 0) + (tgt - (hero.twist || 0)) * rate;
}

// ---- interpolation between engine steps (renders faster than 60 Hz, slow motion)
function alphaNow(st, now) { return clamp((now - st.tTick + st.rInt) / st.stepDt, 0, 1); }
function blend(st, hero, a) {
  const P = st.prev, C = st.cur, B = hero.bones;
  if (!P || a >= 1) { for (let i = 0; i < B.length; i++) { B[i].position.copy(C.p[i]); B[i].quaternion.copy(C.q[i]); } hero.rig.position.copy(C.r); return; }
  for (let i = 0; i < B.length; i++) { B[i].position.lerpVectors(P.p[i], C.p[i], a); B[i].quaternion.slerpQuaternions(P.q[i], C.q[i], a); }
  hero.rig.position.lerpVectors(P.r, C.r, a);
}
export function between(st, hero, f) {
  if (hero.portrait || !st) return false;
  const now = performance.now();
  if (st.lastR) { const d = now - st.lastR; if (d > 1 && d < 250) st.rInt += (d - st.rInt) * 0.25; }
  st.lastR = now;
  if (G.tick === st.tick && st.cur && hero.rig.scale.x === st.cur.face) { blend(st, hero, alphaNow(st, now)); return true; }
  return false;
}
export function snapshot(st, hero) {
  if (hero.portrait || !st) return;
  const now = performance.now(), B = hero.bones;
  if (st.tick >= 0) st.stepDt = clamp(now - st.tTick, Math.max(1, st.rInt), 100);
  const gap = G.tick - st.tick;
  st.tTick = now; st.tick = G.tick;
  const snap = st.prev || { p: B.map(() => V()), q: B.map(() => new T.Quaternion()), r: V(), face: 1 };
  st.prev = st.cur; st.cur = snap;
  for (let i = 0; i < B.length; i++) { snap.p[i].copy(B[i].position); snap.q[i].copy(B[i].quaternion); }
  snap.r.copy(hero.rig.position); snap.face = hero.rig.scale.x;
  const P = st.prev;
  if (!P || P.face !== snap.face || P.r.distanceTo(snap.r) > 90 || gap > 8 || gap < 0) st.prev = null;
  if (st.prev) blend(st, hero, alphaNow(st, now));
}

// ---- additive layers on the fk result (rig-local space: +x is the facing direction, +y up)
const UPRIGHT = new Set(['idle', 'walk', 'crouch', 'block', 'cblock', 'attack', 'dash', 'hit', 'intro', 'win']);
const LOOK = { idle: 1, walk: 1, crouch: 1, block: 1, cblock: 1, jump: 0.8, dash: 0.7, attack: 0.45, intro: 0.6, rise: 0.4 };
export function shapePose(st, hero, f, P, ox, oy) {
  if (hero.portrait || !st) return;
  const live = !G.paused;
  let n = 0;
  if (st.simTick < 0 || G.tick < st.simTick || (f.st === 'intro' && f.t < 2)) { st.simTick = G.tick; st.hp = f.hp; st.px = f.x; st.pony = null; st.headV = null; }
  else if (live) n = clamp(G.tick - st.simTick, 0, 4);
  st.simTick = G.tick; st.n = n;
  const face = f.face, opp = G.F.includes(f) ? G.F.find(o => o !== f) : null, k = hero.k;
  if (n > 0) {
    // ---- sense what happened since the last step
    if (st.hp != null && f.hp < st.hp - 0.5) {
      const dmg = st.hp - f.hp, guard = f.st === 'block' || f.st === 'cblock';
      const dir = opp ? (Math.sign(opp.x - f.x) * face || 1) : 1; // +1: struck from the front -> snap back
      st.pend += dir * (guard ? 0.06 : 0.14 + Math.min(0.32, dmg / 260)); if (!guard) st.buckle = Math.min(1, 0.4 + dmg / 150);
      st.jit = guard ? 3 : 4 + Math.min(4, dmg / 25);
    } else if ((f.st === 'block' || f.st === 'cblock') && st.lastSt !== f.st) st.pend += 0.05;
    st.hp = f.hp;
    if (st.pend && f.hs > 0) { // impact frame: snap straight into the recoil pose and hold it through the hit-stop
      if (!st.snapped) { st.recoil.x = clamp(st.pend * 1.25, -0.45, 0.5); st.recoil.v = 0; st.headR.x = st.pend * 1.4; st.headR.v = 0; st.snapped = true; }
    } else if (st.pend) { // hit-stop over: follow through, then the springs settle
      st.recoil.v += st.pend * st.recoil.w * 0.55; st.headR.v += st.pend * st.headR.w * 0.5; st.ear.v += st.pend * 30; st.pend = 0; st.snapped = false;
      if (st.buckle) { st.squash.v += st.buckle * 2.2; st.buckle = 0; } // knees give a little
    }
    const vf = st.px == null ? 0 : (f.x - st.px) * face / n;
    const Wk = st.walk, walking = f.st === 'walk' && f.grounded;
    if (st.px != null && Math.abs(f.x - st.px) < 40) Wk.d += (f.x - st.px) * face;
    Wk.w = clamp(Wk.w + (walking ? 0.25 : -0.2) * n, 0, 1);
    st.px = f.x;
    if (!f.grounded) { st.air = true; st.vy = Math.max(st.vy, f.vy || 0); }
    else if (st.air) {
      st.air = false;
      if (UPRIGHT.has(f.st) || f.st === 'jump') st.squash.v += clamp(st.vy / 17, 0.3, 1.2) * 3.4;
      st.vy = 0;
    }
    if (f.st === 'attack' && f.move && f.mf >= f.move.s && st.actMove !== f.move) { st.actMove = f.move; st.lean.v -= 1.3; }
    st.lastSt = f.st;
    // ---- springs
    const grounded = f.grounded && UPRIGHT.has(f.st) && f.st !== 'hit';
    const leanT = grounded ? -clamp(vf * 0.022, -0.1, 0.17) : 0;
    stepSpring(st.lean, leanT, n);
    if (!(f.hs > 0)) { stepSpring(st.recoil, 0, n); stepSpring(st.headR, 0, n); } // frozen with the rest of the body during hit-stop
    const idle = f.st === 'idle' || f.st === 'block' || f.st === 'intro';
    const dipT = idle ? 0.012 + 0.012 * Math.sin(G.tick * 0.045 + (f.i || 0) * 1.7) : 0;
    stepSpring(st.squash, dipT, n);
  }
  if (st.jit > 0 && !(f.hs > 0)) st.jit = 0;
  // ---- upper body: lean + recoil about the chest joint (arms and head follow)
  const ang = clamp(st.lean.x + st.recoil.x, -0.45, 0.5);
  if (Math.abs(ang) > 1e-4) {
    const piv = P.chest.clone(), q = qa.setFromAxisAngle(ZAX, ang);
    const rot = (v) => v.sub(piv).applyQuaternion(q).add(piv);
    rot(P.neck); P.qT = q.clone().multiply(P.qT); P.U.applyQuaternion(q); P.F.applyQuaternion(q);
    for (const s of [1, 2]) { const L = P[s]; rot(L.sh); rot(L.el); rot(L.wr); L.dE.applyQuaternion(q); L.dH.applyQuaternion(q); }
    // the pelvis gives a little with the chest
    P.qP = qb.setFromAxisAngle(ZAX, ang * 0.25).multiply(P.qP).clone();
  }
  // ---- head: look at the opponent, plus whiplash on hits
  let hd = ang + st.headR.x * 0.8;
  const w = LOOK[f.st] || 0, oh = opp && HEADS.get(opp);
  let lookT = 0;
  if (w && oh) {
    const dx = (oh.x - ox) * face - P.neck.x, dy = oh.y - (GROUND - oy) - P.neck.y - 1.2 * k;
    if (dx > 20) {
      const want = clamp(Math.atan2(dy, dx), -0.5, 0.55), cur = -Math.atan2(P.hU.x, P.hU.y);
      lookT = clamp(want - cur, -0.42, 0.42) * w;
    }
  }
  if (f.st === 'win') lookT = 0.2 * clamp(f.t / 25, 0, 1); // chin up
  if (n > 0) stepSpring(st.look, lookT, n);
  hd += st.look.x;
  if (Math.abs(hd) > 1e-4) P.hU.applyAxisAngle(ZAX, hd);
  // ---- squash: lower the hips with the feet planted (landings, idle weight shift)
  const sq = clamp(st.squash.x, -0.04, 0.22);
  if (f.grounded && UPRIGHT.has(f.st) && Math.abs(sq) > 1e-4) {
    const d = sq * hero.torsoLen, down = V(0, -d, 0);
    for (const v of [P.hip, P.chest, P.neck]) v.add(down);
    for (const s of [1, 2]) {
      const L = P[s]; L.sh.add(down); L.el.add(down); L.wr.add(down);
      const oldKn = L.kn.clone(), oldHp = L.hp.clone(); L.hp.add(down);
      ik(L, oldHp, oldKn, hero.len.th, hero.len.sh);
    }
  }
  // ---- walk: plant the feet. The 2D walk swings the legs in place while the body glides, so the
  // feet would skate; here each foot holds its spot on the floor through stance and steps forward in swing.
  const Wk = st.walk;
  if (Wk.w > 0 && f.grounded) {
    const legL = hero.len.th + hero.len.sh, S = 0.4 * legL, floorY = (hero.ankleH || 0) - (GROUND - oy);
    if (!Wk.x0 || Wk.w < 0.05) Wk.x0 = [P[1].an.x, P[2].an.x];
    for (const sd of [1, 2]) {
      const L = P[sd];
      let u = (Wk.d / (2 * S) + (sd === 1 ? 0 : 0.5)) % 1; if (u < 0) u += 1;
      let x, y = floorY;
      if (u < 0.5) x = Wk.x0[sd - 1] + S / 2 - (u / 0.5) * S;
      else { const v = (u - 0.5) / 0.5, e = v * v * (3 - 2 * v); x = Wk.x0[sd - 1] - S / 2 + e * S; y += Math.sin(Math.PI * v) * 0.09 * legL; }
      const w = Wk.w * Wk.w * (3 - 2 * Wk.w), oldKn = L.kn.clone();
      L.an.set(L.an.x + (x - L.an.x) * w, L.an.y + (y - L.an.y) * w, L.an.z);
      ik(L, L.hp, oldKn, hero.len.th, hero.len.sh);
      L.an.copy(L.kn).addScaledVector(L.dF, hero.len.sh); // where the leg actually reaches
    }
  }
}
function ik(L, oldHp, oldKn, a, b) {
  // two-bone leg: hip moved, ankle fixed; the knee keeps its bend plane
  const D = vb.copy(L.an).sub(L.hp), dist = clamp(D.length(), Math.abs(a - b) + 1e-3, a + b - 1e-3); D.normalize();
  const along = (a * a - b * b + dist * dist) / (2 * dist), h = Math.sqrt(Math.max(0, a * a - along * along));
  const bend = vc.copy(oldKn).sub(oldHp); bend.addScaledVector(D, -bend.dot(D));
  if (bend.lengthSq() < 1e-6) bend.set(1, 0, 0).addScaledVector(D, -D.x);
  bend.normalize();
  L.kn.copy(L.hp).addScaledVector(D, along).addScaledVector(bend, h);
  L.dK.copy(L.kn).sub(L.hp).normalize(); L.dF.copy(L.an).sub(L.kn).normalize();
}

// ---- after the bones are posed: feet, secondary motion, hit-stop jitter
export function secondary(st, hero, f, P, ox, oy) {
  const B = hero.bones, k = hero.k, face = f.face;
  // feet: flat on the floor when the ankle is near it, following the shin when lifted or lying down
  const lying = f.st === 'down' || f.st === 'lose' || f.st === 'air' || (f.st === 'rise' && f.t < 8);
  for (const sd of [1, 2]) {
    const L = P[sd], fb = B[sd === 1 ? 10 : 11], shin = B[sd === 1 ? 5 : 9];
    const h = (GROUND - oy) + L.an.y - (hero.ankleH || 0);
    const air = lying ? 1 : clamp((h - 0.8 * k) / (2.6 * k), 0, 1);
    fb.quaternion.identity().slerp(shin.quaternion, air);
  }
  if (st && st.restB && B.length > 15 && (hero.portrait || !st.cur)) { // portraits / first pose: extras ride the head rigidly
    const R = st.restB, h = B[1];
    for (const i of [13, 14, 15]) { B[i].position.copy(R[i]).sub(R[1]).applyQuaternion(h.quaternion).add(h.position); B[i].quaternion.copy(h.quaternion); }
  }
  if (hero.portrait || !st) return;
  const n = st.n || 0, W = (v) => V(ox + face * v.x, GROUND - oy + v.y, v.z), Lc = (v) => V((v.x - ox) * face, v.y - (GROUND - oy), v.z);
  const head = B[1];
  // world head centre for the opponent's look-at
  HEADS.set(f, W(P.neck.clone().addScaledVector(P.hU, 1.2 * k)));
  // head velocity drives the ears
  const hw = W(head.position);
  if (n > 0) {
    const hv = st.headV ? hw.clone().sub(st.headV.p).divideScalar(n) : V();
    const acc = st.headV ? hv.y - st.headV.v.y : 0;
    st.headV = { p: hw, v: hv };
    st.ear.v += clamp(acc, -8, 8) * 0.9;
    stepSpring(st.ear, 0, n);
  }
  if (B.length > 14) {
    const R = st.restB, rel = (i) => R[i].clone().sub(R[1]).applyQuaternion(head.quaternion).add(head.position);
    // ears: one pivot for both, a small flop
    B[15].position.copy(rel(15)); B[15].quaternion.copy(head.quaternion).multiply(qa.setFromAxisAngle(ZAX, clamp(st.ear.x, -0.35, 0.35)));
    // ponytail: two-segment chain simulated in world space, then turned back into bone rotations
    const root = rel(13), l01 = st.ponyRest.d01.length(), l12 = st.ponyRest.d12.length();
    const dir01 = st.ponyRest.d01.clone().applyQuaternion(head.quaternion).normalize();
    const rootW = W(root), t1W = W(root.clone().addScaledVector(dir01, l01));
    if (!st.pony || st.pony.face !== face || st.pony.p1.distanceTo(t1W) > l01 * 3) {
      const t2 = root.clone().addScaledVector(dir01, l01).add(st.ponyRest.d12.clone().applyQuaternion(head.quaternion));
      st.pony = { face, p1: t1W.clone(), v1: V(), p2: W(t2), v2: V() };
    }
    const S = st.pony, len = l01 + l12;
    for (let i = 0; i < n; i++) {
      // segment 1 pulled toward the rigid pose, segment 2 toward the rigid pose relative to segment 1
      const K1 = 260, K2 = 170, D1 = 11, D2 = 8, g = 0.32 * len;
      const a1 = t1W.clone().sub(S.p1).multiplyScalar(K1).addScaledVector(S.v1, -D1); a1.y -= g * K1 * 0.5;
      S.v1.addScaledVector(a1, DT); S.p1.addScaledVector(S.v1, DT);
      S.p1.sub(rootW).setLength(l01).add(rootW);
      const d1 = S.p1.clone().sub(rootW).normalize(); qb.setFromUnitVectors(dir01, Lc(rootW.clone().add(d1)).sub(root).normalize());
      const t2W = S.p1.clone().add(W(st.ponyRest.d12.clone().applyQuaternion(qb.clone().multiply(head.quaternion))).sub(W(V())));
      const a2 = t2W.sub(S.p2).multiplyScalar(K2).addScaledVector(S.v2, -D2); a2.y -= g * K2 * 0.5;
      S.v2.addScaledVector(a2, DT); S.p2.addScaledVector(S.v2, DT);
      S.p2.sub(S.p1).setLength(l12).add(S.p1);
    }
    const p1 = Lc(S.p1), p2 = Lc(S.p2);
    let s1 = qa.setFromUnitVectors(dir01, p1.clone().sub(root).normalize());
    s1 = limitQ(s1, 0.9);
    const q13 = s1.clone().multiply(head.quaternion);
    B[13].position.copy(root); B[13].quaternion.copy(q13);
    const mid = root.clone().addScaledVector(V().copy(st.ponyRest.d01).applyQuaternion(q13).normalize(), l01);
    const dir12 = st.ponyRest.d12.clone().applyQuaternion(q13).normalize();
    const s2 = limitQ(qb.setFromUnitVectors(dir12, p2.clone().sub(mid).normalize()), 0.8);
    B[14].position.copy(mid); B[14].quaternion.copy(s2).multiply(q13);
  }
  if (window.__animDebug && n > 0) window.__animDebug.push({ i: f.i, st: f.st, tick: G.tick, f1: W(B[10].position), f2: W(B[11].position) }); // test hook only
  // hit-stop: the victim shudders while the frame is frozen
  if (st.jit > 0 && f.hs > 0) hero.rig.position.x += ((G.tick & 1) ? 1 : -1) * st.jit * hero.s;
}
function limitQ(q, max) {
  const ang = 2 * Math.acos(clamp(q.w, -1, 1));
  if (ang > max) { const t = max / ang; return new T.Quaternion().slerp(q, t); }
  return q;
}

// ---- camera: the engine moves G.cam once per step; blend it like the bodies so pans stay smooth above 60 Hz
const CAM = { tick: -1, tTick: 0, lastR: 0, rInt: 1000 / 60, stepDt: 1000 / 60, prev: null, cur: null };
export function camera(c) {
  const now = performance.now();
  if (CAM.lastR) { const d = now - CAM.lastR; if (d > 1 && d < 250) CAM.rInt += (d - CAM.rInt) * 0.25; }
  CAM.lastR = now;
  if (G.tick !== CAM.tick) {
    if (CAM.tick >= 0) CAM.stepDt = clamp(now - CAM.tTick, Math.max(1, CAM.rInt), 100);
    const gap = G.tick - CAM.tick; CAM.tick = G.tick; CAM.tTick = now;
    CAM.prev = gap > 0 && gap < 8 && CAM.cur ? CAM.cur : null; CAM.cur = { x: c.x, y: c.y, z: c.z };
  }
  CAM.cur.x = c.x; CAM.cur.y = c.y; CAM.cur.z = c.z;
  const P = CAM.prev, a = alphaNow(CAM, now);
  if (!P || a >= 1 || G.paused) return CAM.cur;
  return { x: P.x + (c.x - P.x) * a, y: P.y + (c.y - P.y) * a, z: P.z + (c.z - P.z) * a };
}
