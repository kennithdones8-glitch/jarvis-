// Paragon Clash: "Neon Harbor" arena (stage 2). Street level by the docks on a rainy night: a shop row with big
// magenta/cyan neon at fighter height mirrored in the wet street, a dark alley behind the fight, a quay with
// shipping containers and black water to the right. Built from the shared city kit (modules/city-kit.js, layout
// 'night'): CC0 photo-scanned PBR materials, CC0 glTF props; the sky, neon light rig and rain live here.
//   build(ctx) -> { group, key, front, rims, fog, exposure, bloom, envScene, envIntensity, tick(cx, t), dispose(), ready }
// Assets load asynchronously; the arena group stays hidden until they are in (the first frames show only the sky).

import { createCity, makeRain } from './city-kit.js';

export function build(ctx) {
  const { T, col } = ctx;
  const group = new T.Group(); group.name = 'arena-neon';
  const city = createCity(ctx, 'night');
  group.add(city.group);
  const owned = { geo: [], mat: [], tex: [] };
  const NEON_M = '#ff2f8a', NEON_C = '#27e3ff', NEON_A = '#ffae3a';

  // ---------------------------------------------------------------- sky: city-lit cloud deck (procedural, always visible)
  let s = 7331; const sr = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; const sR = (a, b) => a + sr() * (b - a);
  const skyTex = ctx.canvasTex(2048, 1024, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#020309'); g.addColorStop(0.28, '#060914'); g.addColorStop(0.42, '#0d1426'); g.addColorStop(0.49, '#1b2240');
    g.addColorStop(0.515, '#2a2342'); g.addColorStop(0.56, '#141830'); g.addColorStop(1, '#04050a');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.filter = 'blur(22px)';
    for (let i = 0; i < 520; i++) {
      const y = h * (0.1 + Math.pow(sr(), 0.7) * 0.4), k = (y / h - 0.1) / 0.4;
      const warm = sr() < 0.25, pink = sr() < 0.3;
      c.fillStyle = warm ? `hsla(${sR(18, 30)},${sR(15, 30)}%,${4 + k * 11}%,${sR(0.12, 0.3)})` : pink ? `hsla(${sR(295, 325)},${sR(20, 35)}%,${4 + k * 12}%,${sR(0.12, 0.3)})` : `hsla(${sR(215, 235)},${sR(15, 30)}%,${4 + k * 14}%,${sR(0.15, 0.4)})`;
      c.beginPath(); c.ellipse(sR(0, w), y, sR(90, 420), sR(16, 60) * (0.4 + k), 0, 0, 7); c.fill();
    }
    c.filter = 'none';
  });
  owned.tex.push(skyTex);
  const skyM = new T.MeshBasicMaterial({ map: skyTex, side: T.BackSide, fog: false, depthWrite: false }); owned.mat.push(skyM);
  const skyG = new T.SphereGeometry(42000, 48, 24); owned.geo.push(skyG);
  const sky = new T.Mesh(skyG, skyM); sky.renderOrder = 10; sky.name = 'neon-sky'; group.add(sky);

  // ---------------------------------------------------------------- finish the kit geometry
  city.finish();
  // keep the rain out of the floor reflection
  const rain = makeRain(ctx, group, { n: 2600, len: 60, slant: 6, spawn: 34, ns: 500, bright: 1.3, tints: [{ x: 600, z: -500, r: 900, color: NEON_M, k: 0.7 }, { x: 380, z: -500, r: 700, color: NEON_C, k: 0.6 }, { x: 1450, z: -500, r: 800, color: NEON_C, k: 0.5 }] , splash: '#8f9ab4' });
  city.reflHide.push(rain.rain, rain.splash);

  // ---------------------------------------------------------------- lights
  const hemi = new T.HemisphereLight(col('#3a4a6e'), col('#120f14'), 0.5); group.add(hemi);
  const key = new T.DirectionalLight(col('#c8d6ff'), 2.0); key.castShadow = true; ctx.setShadow(key); group.add(key, key.target);
  const front = new T.DirectionalLight(col('#b9c2d6'), 0.45); group.add(front, front.target);
  const SL = city.signLights;
  const lM = new T.PointLight(col(NEON_M), 2.6e5, 1800, 2); lM.position.set(...SL.hotel); group.add(lM);
  const lC = new T.PointLight(col(NEON_C), 2.4e5, 1800, 2); lC.position.set(...SL.ramen); group.add(lC);
  const lR = new T.PointLight(col(NEON_C), 1.6e5, 1400, 2); lR.position.set(380, 300, -430); group.add(lR);   // KAIJU RAMEN
  const lA = new T.PointLight(col('#ffc78a'), 0.9e5, 900, 2); lA.position.set(1000, 380, -420); group.add(lA);        // the two lamp posts, merged into one
  const lQ = new T.PointLight(col('#ffb05a'), 3e5, 1400, 2); lQ.position.set(2350, 330, -230); group.add(lQ);   // quay lamp over the containers
  const lE = new T.PointLight(col('#5dff9a'), 0.35e5, 600, 2); lE.position.set(SL.exit[0], SL.exit[1] - 20, SL.exit[2] + 60); group.add(lE);
  const lV = new T.SpotLight(col('#7d8cff'), 3e5, 3200, 0.55, 0.8, 2); group.add(lV, lV.target);
  const rims = [lM, lC, lA];
  const base = { lM: lM.intensity, lC: lC.intensity, lA: lA.intensity };
  const hotelTube = city.mats.neon_m, hotelBase = hotelTube.color.clone();

  // ---------------------------------------------------------------- ready: show the arena once every asset is in
  let shown = false;
  const ready = Promise.race([city.ready(), new Promise(r => setTimeout(r, 20000))]).then(() => { city.group.visible = true; shown = true; });   // never stay hidden if a file stalls

  function tick(cx, t) {
    const time = t / 60;
    key.position.set(cx - 650, 1500, 1000); key.target.position.set(cx, 120, 0);
    front.position.set(cx + 300, 500, 1600); front.target.position.set(cx, 120, 0);
    lV.position.set(cx, 1500, 900); lV.target.position.set(cx, 0, -100);
    lA.position.x = cx * 0.3 + 700;
    city.tick(cx, t); rain.tick(cx, t);
    // the HOTEL blade stutters now and then (its light goes with it)
    const f = (Math.sin(time * 0.7) > 0.985 && Math.random() < 0.5) ? 0.2 : 1;
    lM.intensity = base.lM * (0.4 + 0.6 * f); hotelTube.color.copy(hotelBase).multiplyScalar(0.3 + 0.7 * f);
    lA.intensity = base.lA * (0.95 + 0.05 * Math.sin(time * 37) * Math.sin(time * 3.1));
  }
  function dispose() {
    rain.dispose(); city.dispose();
    owned.geo.forEach(g => g.dispose()); owned.mat.forEach(m => m.dispose()); owned.tex.forEach(t => t.dispose());
    group.removeFromParent();
  }
  tick(1000, 0);
  return {
    group, key, front, rims, rimColors: ['#ff2f8a', '#27e3ff'], kicker: 1.1, fog: new T.FogExp2(col('#121729').getHex(), 0.000062), exposure: 1.0, ao: 0.6, dof: 1,
    bloom: { strength: 0.42, radius: 0.45, threshold: 1.05 }, envScene: city.envScene, envIntensity: 0.55,
    tick, dispose, ready, setReflectorScale: city.setReflectorScale, isReady: () => shown, waiting: city.waiting,
  };
}
