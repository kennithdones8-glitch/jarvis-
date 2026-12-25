// Paragon Clash: "Harbor Rooftop" arena (stage 0). The harbour-city rooftop at dusk in a storm: a dark sky with the
// last red light on the horizon, lightning in the clouds, a soaked floor and a few hard practical lights (bulkhead
// lamp, lamp posts, an amber sign, red warning beacons) picking out silhouettes. Tar-membrane roof, low parapet
// and railing, the city further off and lower so the storm horizon opens up behind the fighters; heavy rain. Same kit as NEON HARBOR (modules/city-kit.js):
// CC0 photo-scanned PBR materials on modelled buildings and rooftop structures, CC0 glTF props, a wet floor with a
// planar reflection, and a CC0 cloud photograph (Poly Haven) darkened into a storm band.
//   build(ctx) -> { group, key, front, rims, rimColors, kicker, fill, fog, exposure, bloom, envScene, envIntensity, ao, dof,
//                   tick(cx, t), dispose(), ready, isReady() }
// Assets load asynchronously; the city stays hidden until they are in (the first frames show only the sky).

import { createCity, makeRain } from './city-kit.js';

export function build(ctx) {
  const { T, col } = ctx;
  const group = new T.Group(); group.name = 'arena-roof';
  const city = createCity(ctx, 'dusk');
  group.add(city.group);
  const owned = { geo: [], mat: [], tex: [] };
  const FOG = '#1b212b';

  // ---------------------------------------------------------------- sky: storm gradient dome + darkened cloud band
  const dome = ctx.canvasTex(16, 256, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#040507'); g.addColorStop(0.3, '#0b0f16'); g.addColorStop(0.45, '#18202b'); g.addColorStop(0.5, '#3a2c2e'); g.addColorStop(0.53, '#1d2129'); g.addColorStop(1, '#050608');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
  });
  owned.tex.push(dome);
  const domeM = new T.MeshBasicMaterial({ map: dome, side: T.BackSide, fog: false, depthWrite: false }); owned.mat.push(domeM);
  const domeG = new T.SphereGeometry(42000, 32, 16); owned.geo.push(domeG);
  const sky = new T.Mesh(domeG, domeM); sky.renderOrder = 11; sky.name = 'roof-sky'; group.add(sky);
  const cloudT = city.tx('sky_overcast', true); cloudT.wrapS = cloudT.wrapT = T.ClampToEdgeWrapping;
  const skyU = { tSky: { value: cloudT }, uFog: { value: col(FOG) }, uFlash: { value: 0 }, uFlashX: { value: 0.3 } };
  {
    // cylinder band, 118 degrees around -z, from 2 degrees below to 28 degrees above the horizon
    const R0 = 36000, segs = 48, rows = 12, pos = [], uv = [], idx = [];
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= segs; i++) {
      const u = i / segs, v = j / rows, ph = (u - 0.5) * 118 * Math.PI / 180, th = (-2 + v * 30) * Math.PI / 180;
      pos.push(1000 + Math.sin(ph) * R0, Math.tan(th) * R0 + 237, 1500 - Math.cos(ph) * R0); uv.push(u, v);
    }
    for (let j = 0; j < rows; j++) for (let i = 0; i < segs; i++) { const a = j * (segs + 1) + i, b = a + 1, c = a + segs + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    owned.geo.push(g);
    const m = new T.ShaderMaterial({
      uniforms: skyU, depthWrite: true, fog: false, side: T.DoubleSide,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `uniform sampler2D tSky; uniform vec3 uFog; uniform float uFlash, uFlashX; varying vec2 vUv;
        void main(){
          vec3 t = texture2D(tSky, vUv).rgb; float l = sqrt(dot(t, vec3(.3, .59, .11)));   // perceptual lightness of the cloud photo
          // storm: clouds pushed dark and blue, contrast up so the cloud bellies read
          float lc = smoothstep(.12, .85, l); vec3 c = mix(vec3(.022, .03, .05), vec3(.40, .48, .64), lc * lc) * (.6 + .9 * smoothstep(.5, 1., l));
          // the last of the sunset low on the horizon, under the cloud deck
          float hz = (1.0 - smoothstep(.0, .2, vUv.y));
          c += vec3(.6, .3, .1) * hz * hz * (.35 + .65 * smoothstep(.3, .9, l)) * .8;
          // lightning lights the cloud bellies from inside
          float fl = uFlash * exp(-pow((vUv.x - uFlashX) * 4., 2.)) * smoothstep(.05, .5, vUv.y);
          c += vec3(.6, .68, .95) * fl * (.5 + 2.2 * l * l);
          float edge = smoothstep(0., .1, vUv.x) * (1.0 - smoothstep(.9, 1., vUv.x)), low = smoothstep(.0, .06, vUv.y);
          c = mix(uFog, c, edge * low);
          gl_FragColor = vec4(c, 1.);
          #include <colorspace_fragment>
        }`,
    });
    owned.mat.push(m);
    const band = new T.Mesh(g, m); band.renderOrder = 10; band.frustumCulled = false; band.name = 'roof-clouds'; group.add(band);
  }

  // ---------------------------------------------------------------- red warning beacons (water tower, bulkhead mast, deck)
  const beaconM = new T.MeshBasicMaterial({ color: new T.Color(6, 0.5, 0.35) }); owned.mat.push(beaconM);
  const beaconG = new T.SphereGeometry(7, 10, 8); owned.geo.push(beaconG);
  const beaconAt = [[2140, 640, -560], [-300, 667, -560], [2290, 150, -390], [1665, 150, -390]];
  if (city.tankTop) beaconAt.push(city.tankTop);
  const beacons = new T.InstancedMesh(beaconG, beaconM, beaconAt.length);
  beaconAt.forEach((p, i) => beacons.setMatrixAt(i, new T.Matrix4().makeTranslation(...p)));
  beacons.name = 'roof-beacons'; beacons.renderOrder = 5; group.add(beacons);

  city.finish();
  const rain = makeRain(ctx, group, { n: 3400, len: 85, slant: 12, spawn: 50, ns: 600, splashSize: 1.3, color: '#a4b4cf', bright: 1.7, splash: '#8a9ab4', tints: [{ x: 40, z: -340, r: 900, color: '#ffb066', k: 0.55 }, { x: 1000, z: -560, r: 700, color: '#ffc78a', k: 0.35 }] });
  city.reflHide.push(rain.rain, rain.splash);

  // ---------------------------------------------------------------- lights: cold storm key, low sky fill, hard practicals
  const hemi = new T.HemisphereLight(col('#47587a'), col('#0b0c10'), 0.42); group.add(hemi);
  const key = new T.DirectionalLight(col('#a9bde0'), 1.7); key.castShadow = true; ctx.setShadow(key); group.add(key, key.target);
  const front = new T.DirectionalLight(col('#8c9ab4'), 0.3); group.add(front, front.target);
  const back = new T.DirectionalLight(col('#c4d4ff'), 1.1); group.add(back, back.target);       // cold edge from the storm behind
  const SL = city.signLights;
  const lDoor = new T.PointLight(col('#ffb066'), 1.4e5, 1100, 2); lDoor.position.set(-30, 250, -300); group.add(lDoor);   // bulkhead lamp
  const lLamp = new T.PointLight(col('#ffc78a'), 1.0e5, 950, 2); lLamp.position.set(1000, 390, -560); group.add(lLamp);   // lamp posts
  const lSign = new T.PointLight(col('#ffae3a'), 2.5e5, 2400, 2); lSign.position.set(SL.hotel[0] - 200, SL.hotel[1], SL.hotel[2] + 400); group.add(lSign);   // far amber sign
  const lBeacon = new T.PointLight(col('#ff2a1a'), 0.9e5, 900, 2); lBeacon.position.set(2140, 600, -440); group.add(lBeacon);
  // lightning: a hard cold light from behind the skyline that throws the fighters into silhouette
  const bolt = new T.DirectionalLight(col('#d6e2ff'), 0); group.add(bolt, bolt.target);
  const rims = [lDoor, lLamp];
  const base = { key: key.intensity, hemi: hemi.intensity, back: back.intensity, sign: lSign.intensity, beacon: lBeacon.intensity };
  const hotelTube = city.mats.neon_a, hotelBase = hotelTube.color.clone(), beaconBase = beaconM.color.clone();

  const bloomRef = { strength: 0.34, radius: 0.45, threshold: 1.05 };
  let shown = false;
  const ready = Promise.race([city.ready(), new Promise(r => setTimeout(r, 20000))]).then(() => { city.group.visible = true; shown = true; });   // never stay hidden if a file stalls

  // lightning: a double flicker every 7-14 s
  let nextBolt = 6 * 60, boltT = -1;
  function tick(cx, t) {
    const time = t / 60;
    key.position.set(cx - 1100, 1500, 700); key.target.position.set(cx, 120, -150);
    front.position.set(cx + 350, 420, 1700); front.target.position.set(cx, 160, 0);
    back.position.set(cx - 400, 1700, -1500); back.target.position.set(cx, 180, 0);
    lLamp.position.x = cx * 0.3 + 700;
    city.tick(cx, t); rain.tick(cx, t);
    if (boltT < 0 && t >= nextBolt) { boltT = 0; skyU.uFlashX.value = 0.15 + Math.random() * 0.7; nextBolt = t + (7 + Math.random() * 7) * 60; }
    let f = 0;
    if (boltT >= 0) { boltT += 1; const b = boltT; f = b < 4 ? 1 : b < 8 ? 0.15 : b < 12 ? 0.8 : Math.max(0, 1 - (b - 12) / 18) * 0.5; if (b > 30) boltT = -1; }
    if (t < nextBolt - 14 * 60) nextBolt = t + 6 * 60;   // match restarts rewind the tick
    skyU.uFlash.value = f;
    key.intensity = base.key * (1 - f * 0.5); back.intensity = base.back * (1 + f * 3); hemi.intensity = base.hemi * (1 + f * 0.6);
    bolt.position.set(cx + (skyU.uFlashX.value - 0.5) * 3000, 900, -3000); bolt.target.position.set(cx, 120, 0); bolt.intensity = f * 9;
    // beacons blink together, the HOTEL sign stutters now and then
    const on = (time % 1.6) < 0.5 ? 1 : 0.06;
    beaconM.color.copy(beaconBase).multiplyScalar(on); lBeacon.intensity = base.beacon * on;
    const s = (Math.sin(time * 0.9) > 0.98 && Math.random() < 0.5) ? 0.2 : 1;
    lSign.intensity = base.sign * (0.4 + 0.6 * s); hotelTube.color.copy(hotelBase).multiplyScalar(0.3 + 0.7 * s);
    bloomRef.strength = 0.34 + f * 0.25;
  }
  function dispose() {
    rain.dispose(); city.dispose(); beacons.dispose();
    owned.geo.forEach(g => g.dispose()); owned.mat.forEach(m => m.dispose()); owned.tex.forEach(t => t.dispose());
    group.removeFromParent();
  }
  tick(1000, 0);
  return {
    group, key, front, rims, rimColors: ['#6fb6ff', '#ffab5c'], kicker: 1.15, fill: 0.42,
    fog: new T.FogExp2(col(FOG).getHex(), 0.000075), exposure: 1.0,
    bloom: bloomRef, envScene: city.envScene, envIntensity: 0.5, ao: 0.6, dof: 1,
    tick, dispose, ready, setReflectorScale: city.setReflectorScale, isReady: () => shown, waiting: city.waiting,
  };
}
