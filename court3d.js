// Serve Check: the serve replayed as a figure on a tennis court (three.js).
// Input is the pose model's 3D estimate per frame (metres, centred on the hips) plus the 2D hip movement,
// which gives the jump and the travel into the court that the hip-centred 3D estimate leaves out.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = a => Math.hypot(a[0], a[1], a[2]), norm = a => { const l = len(a) || 1; return mul(a, 1 / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mid = (a, b) => mul(add(a, b), 0.5);
const median = a => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };
const UP = [0, 1, 0], FEET = [27, 28, 29, 30, 31, 32];
// Court (metres). Origin at the centre of the net, the server's baseline at z = -11.885, facing +z. Player's right = -x.
const HL = 11.885, DW = 5.485, SW = 4.115, SL = 6.40;

// Turn the analysed frames into court positions for each frame in `list`.
// o: { view, dir, hand, cam, contact, rate } (rate = real frames per second)
export function buildSequence(frames, list, o) {
  const U = q => [q.wx, -q.wy, -q.wz]; // y up, z towards the camera
  // Which way the player faces: square to the shoulder and hip lines at contact, signed by the camera view
  const fc = (frames[o.contact] && frames[o.contact][0].wx !== undefined) ? frames[o.contact] : frames[list[list.length >> 1]];
  const s = add(sub(U(fc[12]), U(fc[11])), sub(U(fc[24]), U(fc[23]))); s[1] = 0; // left to right across the body
  const hint = o.view === 'front' ? [0, 0, 1] : o.view === 'back' ? [0, 0, -1] : [o.dir || 1, 0, 0];
  let F = len(s) > 0.05 ? norm(cross(UP, s)) : hint;
  // The left/right labels decide the facing. The camera view only overrides it when they clearly disagree (front/back views,
  // where the model can mirror the whole body). Side clips are often filmed from behind at an angle, so no override there.
  if (o.view !== 'side' && dot(F, hint) < -0.5) F = mul(F, -1);
  const R = cross(F, UP), C = v => [-dot(v, R), v[1], dot(v, F)];
  // Picture pixels to metres, from the torso length
  const m2 = (f, a, b) => ({ x: (f[a].x + f[b].x) / 2, y: (f[a].y + f[b].y) / 2 });
  const scale = median(list.map(k => {
    const f = frames[k], a = m2(f, 11, 12), b = m2(f, 23, 24);
    return len(sub(mid(U(f[11]), U(f[12])), mid(U(f[23]), U(f[24])))) / Math.hypot(a.x - b.x, a.y - b.y);
  })) || 0;
  const cam = o.cam || [];
  const hip2 = k => { const h = m2(frames[k], 23, 24), c = cam[k] || { x: 0, y: 0 }; return { x: h.x + c.x, y: h.y + c.y }; };
  const h0 = hip2(list[0]);
  let T = list.map(k => { const h = hip2(k); return C([(h.x - h0.x) * scale, -(h.y - h0.y) * scale, 0]); });
  // smooth the body travel over about 30 ms of real time
  const w = Math.max(1, Math.round((o.rate || 30) * 0.015));
  T = T.map((_, i) => { let a = [0, 0, 0], n = 0; for (let j = Math.max(0, i - w); j <= Math.min(T.length - 1, i + w); j++) { a = add(a, T[j]); n++; } return mul(a, 1 / n); });
  // Smooth over time to calm the model's frame-to-frame jitter: body over ~15 ms, racket over ~40 ms of real time
  const avg = (arr, w, get) => arr.map((_, i) => { let a = [0, 0, 0], n = 0; for (let j = Math.max(0, i - w); j <= Math.min(arr.length - 1, i + w); j++) { a = add(a, get(arr[j])); n++; } return mul(a, 1 / n); });
  const raw = list.map((k, i) => frames[k].map(q => add(C(U(q)), T[i])));
  const wb = Math.max(0, Math.round((o.rate || 30) * 0.008));
  const pts = raw.map((p, i) => p.map((_, j) => avg(raw.slice(Math.max(0, i - wb), i + wb + 1), 99, f => f[j])[Math.min(i, wb)]));
  // Floor = the lowest foot while standing at the start. Front toe 10 cm behind the baseline, just right of the centre mark.
  const n0 = Math.max(3, Math.round(list.length * 0.1));
  const g = median(pts.slice(0, n0).map(p => Math.min(...FEET.map(j => p[j][1]))));
  const toeZ = Math.max(pts[0][31][2], pts[0][32][2]);
  const off = [-0.5, -g, -HL - 0.1 - toeZ];
  for (const p of pts) {
    for (const v of p) { v[0] += off[0]; v[1] += off[1]; v[2] += off[2]; }
  }
  // Feet stay on the floor except in the jump (from just before contact to the landing). The 2D picture can't tell
  // rising from walking towards the camera, so outside the jump the lowest foot is put on the floor.
  const ci = list.indexOf(o.contact), li = list.indexOf(o.landing), r = o.rate || 30;
  const j0 = ci >= 0 ? list.findIndex(k => k >= o.contact - r * 0.3) : -1;
  const j1 = li >= 0 ? li : ci >= 0 ? list.findIndex(k => k >= o.contact + r * 0.4) : -1;
  pts.forEach((p, i) => {
    const m = Math.min(...FEET.map(j => p[j][1])), air = j0 >= 0 && i > j0 && (j1 < 0 || i < j1);
    if (m < 0 || !air) for (const v of p) v[1] -= m;
  });
  // Racket, estimated from the hand: along the forearm and hand, face across the knuckles
  const H = o.hand === 'L' ? { e: 13, w: 15, p: 17, i: 19 } : { e: 14, w: 16, p: 18, i: 20 };
  let rk = pts.map(p => {
    const e = p[H.e], wr = p[H.w], ix = p[H.i], pk = p[H.p];
    const fore = norm(sub(wr, e)), hd = sub(mid(ix, pk), wr);
    const d = len(hd) > 0.01 ? norm(add(fore, norm(hd))) : fore;
    let a = sub(ix, pk); a = sub(a, mul(d, dot(a, d)));
    a = len(a) > 0.005 ? norm(a) : norm(cross(d, UP));
    const grip = add(wr, mul(d, 0.07));
    return { grip, d, a };
  });
  const wr = Math.max(1, Math.round((o.rate || 30) * 0.02));
  const D = avg(rk, wr, r => r.d), A = avg(rk, wr, r => r.a);
  rk = rk.map((r, i) => {
    const d = norm(D[i]); let a = sub(A[i], mul(d, dot(A[i], d))); a = len(a) > 0.005 ? norm(a) : norm(cross(d, UP));
    return { grip: r.grip, d, a, n: cross(a, d), head: add(r.grip, mul(d, 0.47)) };
  });
  return { pts, rk, start: mid(pts[0][23], pts[0][24]) };
}

const BONES = [
  [11, 13, 0.055, 'shirt'], [12, 14, 0.055, 'shirt'], [13, 15, 0.042, 'skin'], [14, 16, 0.042, 'skin'],
  [23, 25, 0.08, 'shorts'], [24, 26, 0.08, 'shorts'], [25, 27, 0.058, 'skin'], [26, 28, 0.058, 'skin'],
  [27, 29, 0.05, 'shoe'], [28, 30, 0.05, 'shoe'], [29, 31, 0.048, 'shoe'], [30, 32, 0.048, 'shoe'],
  [11, 12, 0.075, 'shirt'], [11, 23, 0.085, 'shirt'], [12, 24, 0.085, 'shirt'], [23, 24, 0.09, 'shorts'],
];
const JOINTS = [[11, 0.075, 'shirt'], [12, 0.075, 'shirt'], [13, 0.05, 'skin'], [14, 0.05, 'skin'], [23, 0.09, 'shorts'], [24, 0.09, 'shorts'],
  [25, 0.065, 'skin'], [26, 0.065, 'skin'], [27, 0.055, 'shoe'], [28, 0.055, 'shoe']];

export function createCourtView(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio)); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#bcd3ea'); scene.fog = new THREE.Fog('#bcd3ea', 30, 70);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 200);
  const controls = new OrbitControls(camera, canvas);
  controls.maxPolarAngle = Math.PI / 2 - 0.03; controls.minDistance = 1; controls.maxDistance = 40;
  scene.add(new THREE.HemisphereLight('#f4f8ff', '#3d5a40', 1.1));
  const sun = new THREE.DirectionalLight('#ffffff', 2.2); sun.position.set(-4, 9, -8); sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024); Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 1, far: 25 }); sun.shadow.bias = -0.0005;
  scene.add(sun, sun.target);

  // ----- court -----
  const flat = (w, h, color, x, z, y) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ color, roughness: 0.9 })); m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); m.receiveShadow = true; scene.add(m); return m; };
  flat(200, 200, '#4c7a52', 0, 0, -0.02);
  flat(18.3, 36.6, '#2f7a57', 0, 0, 0);
  flat(DW * 2, HL * 2, '#1d4f91', 0, 0, 0.001);
  const line = (x1, z1, x2, z2, wd = 0.05) => { const L = Math.hypot(x2 - x1, z2 - z1) + wd; const m = flat(Math.abs(x2 - x1) > 0 ? L : wd, Math.abs(x2 - x1) > 0 ? wd : L, '#ffffff', (x1 + x2) / 2, (z1 + z2) / 2, 0.002); return m; };
  for (const s of [-1, 1]) { line(-DW, s * HL, DW, s * HL, 0.1); line(-SW, s * SL, SW, s * SL); line(0, s * HL, 0, s * (HL - 0.1)); line(s * DW, -HL, s * DW, HL); line(s * SW, -HL, s * SW, HL); }
  line(0, -SL, 0, SL);
  // net: 1.07 m at the posts, 0.914 m in the middle
  const NW = DW + 0.914, netH = x => 0.914 + (1.07 - 0.914) * (x / NW) ** 2;
  const ng = new THREE.PlaneGeometry(NW * 2, 1, 48, 1), pa = ng.attributes.position;
  for (let i = 0; i < pa.count; i++) { const x = pa.getX(i); pa.setY(i, pa.getY(i) > 0 ? netH(x) : 0); }
  scene.add(new THREE.Mesh(ng, new THREE.MeshBasicMaterial({ color: '#111', transparent: true, opacity: 0.55, side: THREE.DoubleSide })));
  const tape = new THREE.CatmullRomCurve3(Array.from({ length: 25 }, (_, i) => { const x = -NW + i * NW / 12; return new THREE.Vector3(x, netH(x), 0); }));
  scene.add(new THREE.Mesh(new THREE.TubeGeometry(tape, 48, 0.025, 6), new THREE.MeshStandardMaterial({ color: '#fff' })));
  for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.07, 12), new THREE.MeshStandardMaterial({ color: '#1f3b2b' })); p.position.set(s * NW, 0.535, 0); scene.add(p); }

  // ----- figure -----
  const mats = { shirt: '#f3f5f8', shorts: '#26354f', skin: '#d6b693', shoe: '#fafafa', hit: '#d9f24a' };
  for (const k in mats) mats[k] = new THREE.MeshStandardMaterial({ color: mats[k], roughness: 0.6 });
  const fig = new THREE.Group(); scene.add(fig);
  const cyl = new THREE.CylinderGeometry(1, 1, 1, 16), sph = new THREE.SphereGeometry(1, 20, 14);
  const part = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; fig.add(m); return m; };
  const bones = BONES.map(([a, b, r, m]) => ({ a, b, r, mesh: part(cyl, mats[m]) }));
  const joints = JOINTS.map(([j, r, m]) => ({ j, r, mesh: part(sph, mats[m]) }));
  const head = part(sph, mats.skin), nose = part(sph, mats.skin), neck = part(cyl, mats.skin);
  const hands = [part(sph, mats.skin), part(sph, mats.skin)];
  const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(24), 3));
  tg.setIndex([0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 0, 4, 5, 0, 5, 1, 1, 5, 6, 1, 6, 2, 2, 6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0]);
  const torso = part(tg, new THREE.MeshStandardMaterial({ color: '#f3f5f8', roughness: 0.6, side: THREE.DoubleSide, flatShading: true }));
  // racket: handle, frame and strings, built along local y with the face in the local x-y plane
  const racket = new THREE.Group(); racket.matrixAutoUpdate = false; scene.add(racket);
  const rmat = new THREE.MeshStandardMaterial({ color: '#222', roughness: 0.4 });
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.3, 10), rmat); handle.position.y = 0.08; handle.castShadow = true;
  const frame = new THREE.Mesh(new THREE.TorusGeometry(1, 0.08, 8, 40), mats.hit); frame.scale.set(0.125, 0.165, 0.125); frame.position.y = 0.47; frame.castShadow = true;
  const strings = new THREE.Mesh(new THREE.CircleGeometry(1, 32), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.35, side: THREE.DoubleSide }));
  strings.scale.set(0.12, 0.16, 1); strings.position.y = 0.47;
  racket.add(handle, frame, strings);
  // swing path of the racket head, and where contact happened
  const trail = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#d9f24a', transparent: true, opacity: 0.85 }));
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.033, 16, 12), new THREE.MeshStandardMaterial({ color: '#e4f53b', emissive: '#4a5200' }));
  scene.add(trail, ball);

  const Y = new THREE.Vector3(0, 1, 0), tmp = new THREE.Vector3(), V = a => new THREE.Vector3(a[0], a[1], a[2]);
  const place = (mesh, a, b, r) => { const A = V(a), B = V(b); tmp.subVectors(B, A); const l = tmp.length(); mesh.position.copy(A).add(B).multiplyScalar(0.5); mesh.scale.set(r, Math.max(l, 1e-3), r); mesh.quaternion.setFromUnitVectors(Y, tmp.normalize()); };
  let seq = null, hitSide = 'R';

  const render = () => renderer.render(scene, camera);
  controls.addEventListener('change', render);
  const resize = () => { const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); render(); };
  const ro = new ResizeObserver(resize); ro.observe(canvas);

  function show(i) {
    if (!seq) return;
    const p = seq.pts[Math.max(0, Math.min(seq.pts.length - 1, i))], r = seq.rk[Math.max(0, Math.min(seq.rk.length - 1, i))];
    for (const b of bones) place(b.mesh, p[b.a], p[b.b], b.r);
    for (const j of joints) { j.mesh.position.copy(V(p[j.j])); j.mesh.scale.setScalar(j.r); }
    const hc = add(mid(p[7], p[8]), [0, 0.02, 0]), sm = mid(p[11], p[12]);
    head.position.copy(V(hc)); head.scale.setScalar(0.11);
    nose.position.copy(V(add(hc, mul(norm(sub(p[0], hc)), 0.11)))); nose.scale.setScalar(0.025);
    place(neck, sm, add(hc, mul(norm(sub(sm, hc)), 0.08)), 0.05);
    [[15, 17, 19], [16, 18, 20]].forEach((h, k) => { hands[k].position.copy(V(mul(add(add(p[h[0]], p[h[1]]), p[h[2]]), 1 / 3))); hands[k].scale.setScalar(0.05); });
    const c = [p[11], p[12], p[24], p[23]], nrm = norm(cross(sub(c[1], c[0]), sub(c[3], c[0]))), pa = tg.attributes.position;
    c.forEach((q, k) => { const f = add(q, mul(nrm, 0.08)), b = sub(q, mul(nrm, 0.08)); pa.setXYZ(k, f[0], f[1], f[2]); pa.setXYZ(k + 4, b[0], b[1], b[2]); });
    pa.needsUpdate = true; tg.computeBoundingSphere();
    racket.matrix.makeBasis(V(r.a), V(r.d), V(r.n)).setPosition(V(r.grip)); racket.matrixWorldNeedsUpdate = true;
    const hp = mid(p[23], p[24]); sun.target.position.set(hp[0], 0, hp[2]); sun.position.set(hp[0] - 4, 9, hp[2] - 8);
    render();
  }
  function load(s, o) {
    seq = s; hitSide = o.hand;
    trail.geometry.dispose(); trail.geometry = new THREE.BufferGeometry().setFromPoints(s.rk.slice(Math.max(0, o.trailFrom || 0)).map(r => V(r.head)));
    const ci = o.contactIndex; ball.visible = ci >= 0; if (ci >= 0) ball.position.copy(V(add(s.rk[ci].head, mul(s.rk[ci].n, 0.0))));
    setView(o.preset || 'angle'); show(o.i || 0);
  }
  // camera spots, relative to where the player starts (player faces +z, their right is -x)
  const PRESETS = { angle: [[-3.4, 1.7, -3.2], [0, 1.2, 0.6]], side: [[-4.8, 1.3, 0.4], [0, 1.2, 0.4]], behind: [[0, 1.8, -5.2], [0, 1.4, 1]], front: [[0.2, 1.5, 5], [0, 1.3, 0]], court: [[0, 5, -10], [0, 0.5, 8]] };
  function setView(name) {
    if (!seq) return;
    const [pos, tgt] = PRESETS[name] || PRESETS.angle, s = seq.start;
    camera.position.set(s[0] + pos[0], pos[1], s[2] + pos[2]); controls.target.set(s[0] + tgt[0], tgt[1], s[2] + tgt[2]); controls.update(); render();
  }
  return { load, show, setView, dispose: () => { ro.disconnect(); controls.dispose(); renderer.dispose(); } };
}
