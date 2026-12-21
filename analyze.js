// Serve analysis from 2D pose landmarks (side-on view).
// frames: array, one entry per sampled frame: null (no person) or 33 points {x,y,v} in pixels.
// opts: {fps: samples per video-second, hand: 'R'|'L', slow: slow-motion factor (1 = real speed)}

export const IDX = { nose: 0, ls: 11, rs: 12, le: 13, re: 14, lw: 15, rw: 16, lh: 23, rh: 24, lk: 25, rk: 26, la: 27, ra: 28, lt: 31, rt: 32 };

export const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [27, 31], [28, 32], [27, 29], [28, 30]];

const ang = (a, b, c) => {
  const x1 = a.x - b.x, y1 = a.y - b.y, x2 = c.x - b.x, y2 = c.y - b.y;
  const d = Math.hypot(x1, y1) * Math.hypot(x2, y2);
  if (!d) return NaN;
  return Math.acos(Math.max(-1, Math.min(1, (x1 * x2 + y1 * y2) / d))) * 180 / Math.PI;
};
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, v: Math.min(a.v, b.v) });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const median = a => { const s = a.filter(Number.isFinite).sort((p, q) => p - q); return s.length ? s[s.length >> 1] : NaN; };

export function smooth(frames, w = 1) {
  return frames.map((f, i) => {
    if (!f) return null;
    return f.map((p, j) => {
      let x = 0, y = 0, n = 0;
      for (let k = Math.max(0, i - w); k <= Math.min(frames.length - 1, i + w); k++) {
        const q = frames[k] && frames[k][j];
        if (q && q.v > 0.2) { x += q.x; y += q.y; n++; }
      }
      return n ? { x: x / n, y: y / n, v: p.v } : p;
    });
  });
}

// Pose models sometimes swap left and right limbs between frames (common side-on).
// Keep each limb on the side that best continues the previous frame.
const PAIRS = [[[25, 27, 29, 31], [26, 28, 30, 32]]]; // legs only: arm swaps are rarer and fast swings fool this check
export function unswap(frames) {
  const out = []; let prev = null;
  for (const f of frames) {
    if (!f) { out.push(null); continue; }
    const g = f.map(p => ({ ...p }));
    if (prev) for (const [A, B] of PAIRS) {
      let keep = 0, swap = 0;
      for (let k = 0; k < A.length; k++) {
        keep += dist(g[A[k]], prev[A[k]]) + dist(g[B[k]], prev[B[k]]);
        swap += dist(g[A[k]], prev[B[k]]) + dist(g[B[k]], prev[A[k]]);
      }
      if (swap < 0.6 * keep) for (let k = 0; k < A.length; k++) { const t = g[A[k]]; g[A[k]] = g[B[k]]; g[B[k]] = t; }
    }
    out.push(g); prev = g;
  }
  return out;
}
const medFilt = (arr, w = 3) => arr.map((v, i) => { if (!Number.isFinite(v)) return v; const s = []; for (let k = i - w; k <= i + w; k++) if (Number.isFinite(arr[k])) s.push(arr[k]); s.sort((a, b) => a - b); return s[s.length >> 1]; });

export function analyze(raw, opts) {
  const fps = opts.fps || 30, slow = opts.slow || 1, R = opts.hand !== 'L';
  // Drop glitch frames: body size far from normal, or hips/knees jumping more than the body can move
  const tl = f => f ? dist(mid(f[11], f[12]), mid(f[23], f[24])) : NaN;
  const Lm = median(raw.map(tl));
  let prevOk = null, prevI = -1, rejects = 0;
  const clean = raw.map((f, i) => {
    if (!f) return null;
    const l = tl(f);
    if (!(l > 0.75 * Lm && l < 1.3 * Lm)) return null;
    if (prevOk && rejects < 8) {
      const jump = Math.max(...[23, 24, 25, 26].map(k => dist(f[k], prevOk[k])));
      if (jump > 0.35 * Lm * Math.max(1, 4 / slow) * Math.min(i - prevI, 2)) { rejects++; return null; }
    }
    prevOk = f; prevI = i; rejects = 0; return f;
  });
  const F = smooth(unswap(clean), 1);
  const n = F.length, warnings = [];
  const valid = F.map((f, i) => f ? i : -1).filter(i => i >= 0);
  if (valid.length < 10) return { error: 'No player was found in enough frames. Film side-on with the whole body in view, and good light.' };
  if (valid.length < n * 0.6) warnings.push(`The player was only found in ${Math.round(100 * valid.length / n)}% of frames, so some numbers may be off.`);

  const H = R ? { s: 'rs', e: 're', w: 'rw', h: 'rh', k: 'rk', a: 'ra', t: 'rt' } : { s: 'ls', e: 'le', w: 'lw', h: 'lh', k: 'lk', a: 'la', t: 'lt' };
  const T = R ? { s: 'ls', e: 'le', w: 'lw', h: 'lh', k: 'lk', a: 'la', t: 'lt' } : { s: 'rs', e: 're', w: 'rw', h: 'rh', k: 'rk', a: 'ra', t: 'rt' };
  const P = (i, name) => F[i] && F[i][IDX[name]];
  const hip = i => F[i] && mid(P(i, 'lh'), P(i, 'rh'));
  const sho = i => F[i] && mid(P(i, 'ls'), P(i, 'rs'));
  const frames = s => Math.max(1, Math.round(s * fps * slow)); // real seconds -> sample count
  const dtMs = 1000 / (fps * slow);
  const inRange = (a, b) => valid.filter(i => i >= a && i <= b);
  const argBest = (idx, fn, better) => { let bi = -1, bv = NaN; for (const i of idx) { const v = fn(i); if (Number.isFinite(v) && (bi < 0 || better(v, bv))) { bi = i; bv = v; } } return bi; };

  const L = median(valid.map(i => dist(sho(i), hip(i))));
  if (!(L > 0)) return { error: 'Could not measure the body. Make sure the shoulders and hips are visible.' };

  const knee0 = i => {
    const a = ang(P(i, 'lh'), P(i, 'lk'), P(i, 'la')), b = ang(P(i, 'rh'), P(i, 'rk'), P(i, 'ra'));
    return Math.min(Number.isFinite(a) ? a : 999, Number.isFinite(b) ? b : 999) === 999 ? NaN : Math.min(Number.isFinite(a) ? a : 999, Number.isFinite(b) ? b : 999);
  };
  const kneeS = medFilt(F.map((f, i) => f ? knee0(i) : NaN));
  const knee = i => kneeS[i];
  const elbowHS = medFilt(F.map((f, i) => f ? ang(P(i, H.s), P(i, H.e), P(i, H.w)) : NaN));
  const elbowH = i => elbowHS[i];
  const elbowT = i => ang(P(i, T.s), P(i, T.e), P(i, T.w));

  // Contact: hitting wrist at its highest point
  const c = argBest(valid, i => P(i, H.w).v > 0.3 ? P(i, H.w).y - P(i, H.s).y : NaN, (a, b) => a < b);
  if (c < 0) return { error: 'The hitting arm was not visible clearly enough. Check the hand setting (right or left).' };
  if (c < frames(0.4)) warnings.push('Contact is very close to the start of the clip. Start the clip about 2 seconds before contact.');
  if (n - 1 - c < frames(0.3)) warnings.push('The clip ends right after contact, so landing and finish can’t be judged. Keep filming for about 1 second after contact.');

  // Toss peak: tossing wrist highest in the 2 s before contact
  const tp = argBest(inRange(c - frames(2), c), i => P(i, T.w).y - P(i, T.s).y, (a, b) => a < b);
  // Trophy: tossing arm at its highest. Knee bend: deepest bend from trophy until just before contact.
  let t = tp;
  if (t < 0) { t = Math.max(0, c - frames(0.5)); warnings.push('Tossing arm not clear, so the trophy position is estimated.'); }
  const kIdx = argBest(inRange(t, c - Math.max(1, frames(0.05))), knee, (a, b) => a < b);
  if (kIdx < 0) warnings.push('Knees not clearly visible.');
  // Racket drop: hitting elbow most bent between trophy and contact
  let d = argBest(inRange(t, c - 1), i => P(i, H.w).y - P(i, H.s).y, (a, b) => a > b); // hitting hand lowest behind the back
  if (d < 0) d = t;
  // Landing: lowest hip point within 0.6 s after contact
  const after = inRange(c + 1, c + frames(0.6));
  const l = after.length ? argBest(after, i => hip(i).y, (a, b) => a > b) : c;

  // Serving direction (+1 = towards larger x)
  let dir = Math.sign(hip(l).x - hip(t).x);
  if (Math.abs(hip(l).x - hip(t).x) < 0.1 * L) {
    const f2 = inRange(c + 1, c + frames(0.15)).pop();
    dir = f2 != null ? Math.sign(P(f2, H.w).x - P(c, H.w).x) || 1 : 1;
    warnings.push('Serving direction was hard to tell (little forward movement), so “in front” may be reversed.');
  }

  const frontToe = (P(t, T.t) && P(t, T.t).v > 0.3) ? P(t, T.t) : P(t, T.a);
  const M = [];
  const add = (key, label, value, unit, status, cue, group, info) => M.push({ key, label, value, unit, status, cue, group, info });
  const r = (v, p = 0) => Number.isFinite(v) ? +v.toFixed(p) : null;

  // 1 Knee bend at trophy
  const kT = kIdx >= 0 ? knee(kIdx) : NaN;
  add('knee', 'Deepest knee bend', r(kT), '°',
    !Number.isFinite(kT) ? 'na' : kT <= 140 && kT >= 95 ? 'good' : kT < 95 ? 'ok' : kT <= 155 ? 'ok' : 'work',
    !Number.isFinite(kT) ? 'Knees not visible.' : kT < 95 ? 'Very deep bend. Check it isn’t slowing the rhythm.' : kT <= 140 ? 'Good loading of the legs.' : kT <= 155 ? 'Some bend. A little more knee flex at the trophy adds power.' : 'Legs are nearly straight. Bend the knees at the trophy to load up.',
    'Legs', 'Smallest knee angle between trophy and contact (180° = straight). Starter target: 110–140°. Only reliable when filmed exactly side-on.');
  // 2 Leg drive
  const drive = (hip(kIdx >= 0 ? kIdx : t).y - hip(c).y) / L;
  add('drive', 'Leg drive (hip rise)', r(drive, 2), '× torso',
    drive >= 0.2 ? 'good' : drive >= 0.1 ? 'ok' : 'work',
    drive >= 0.2 ? 'Strong push up into the ball.' : drive >= 0.1 ? 'Some drive. Push up harder from the bent knees.' : 'Little upward drive. Push up from the legs into contact.',
    'Legs', 'How far the hips rise from the deepest knee bend to contact, in torso lengths. Needs a still camera. Starter target: 0.2 or more.');
  // 3 Toss arm
  const tE = tp >= 0 ? elbowT(tp) : NaN;
  add('toss', 'Tossing arm straight', r(tE), '°',
    !Number.isFinite(tE) ? 'na' : tE >= 160 ? 'good' : tE >= 145 ? 'ok' : 'work',
    !Number.isFinite(tE) ? 'Tossing arm not visible.' : tE >= 160 ? 'Straight tossing arm. Good for a consistent toss.' : tE >= 145 ? 'Slight bend. Lift the toss from the shoulder with a straighter arm.' : 'Tossing arm is bent. Keep it straight and lift from the shoulder.',
    'Toss', 'Elbow angle of the tossing arm at its highest point. Starter target: 160° or more.');
  const tH = tp >= 0 ? (P(tp, 'nose').y - P(tp, T.w).y) / L : NaN;
  add('tossh', 'Toss arm height above head', r(tH, 2), '× torso', 'info',
    'Shown for reference. Compare across serves to check the toss is repeatable.', 'Toss', 'Tossing hand height above the nose at its peak. The ball itself isn’t tracked.');
  // 4 Racket drop
  const dE = elbowH(d), elbUp = (P(d, H.s).y - P(d, H.e).y) / L;
  add('drop', 'Racket drop (elbow bend)', r(dE), '°',
    !Number.isFinite(dE) ? 'na' : dE <= 90 ? 'good' : dE <= 110 ? 'ok' : 'work',
    !Number.isFinite(dE) ? 'Hitting arm not visible.' : dE <= 90 ? `Deep drop.${elbUp < -0.1 ? ' But the elbow sits low. Keep it at shoulder height or higher.' : ''}` : dE <= 110 ? 'Medium drop. Let the racket fall deeper behind the back.' : 'Shallow drop. Relax the arm and let the racket head fall behind the back.',
    'Swing', 'Hitting elbow angle when the hand is lowest behind the back. Starter target: 90° or less. Reads too straight if the camera is behind the player.');
  // 5 Reach at contact
  const cE = elbowH(c), reach = (P(c, 'nose').y - P(c, H.w).y) / L;
  add('ext', 'Arm extension at contact', r(cE), '°',
    !Number.isFinite(cE) ? 'na' : cE >= 160 ? 'good' : cE >= 150 ? 'ok' : 'work',
    cE >= 160 ? 'Full reach at contact.' : cE >= 150 ? 'Nearly full reach. Stretch up a little more.' : 'Arm is bent at contact. Reach up and hit at full stretch.',
    'Contact', 'Hitting elbow angle at contact (180° = straight). Starter target: 160° or more.');
  add('reach', 'Contact height above head', r(reach, 2), '× torso',
    reach >= 0.8 ? 'good' : reach >= 0.65 ? 'ok' : 'work',
    reach >= 0.8 ? 'Contact high above the head.' : reach >= 0.65 ? 'Contact a bit low. Hit at full reach.' : 'Contact is low. Let the ball come to full reach, or toss higher.',
    'Contact', 'Hitting hand height above the nose at contact, in torso lengths. Starter target: 0.8 or more.');
  // 6 Contact in front
  const front = frontToe ? dir * (P(c, H.w).x - frontToe.x) / L : NaN;
  add('front', 'Contact in front of front foot', r(front, 2), '× torso',
    !Number.isFinite(front) ? 'na' : front > 1 ? 'ok' : front >= 0.1 ? 'good' : front >= -0.1 ? 'ok' : 'work',
    !Number.isFinite(front) ? 'Front foot not visible.' : front > 1 ? 'Very far in front. Check the toss isn’t too far forward.' : front >= 0.1 ? 'Contact is in front, into the court.' : front >= -0.1 ? 'Contact is about level with the front foot. Toss slightly more into the court.' : 'Contact is behind the front foot. Toss further into the court.',
    'Contact', 'Hitting hand ahead of the front toe (at trophy) along the serve direction. Starter target: 0.1–1.0.');
  // 7 Trunk at contact
  const lean = Math.atan2(dir * (sho(c).x - hip(c).x), hip(c).y - sho(c).y) * 180 / Math.PI;
  add('lean', 'Body lean into court at contact', r(lean), '°', lean >= 0 && lean <= 25 ? 'good' : 'ok',
    lean >= 0 && lean <= 25 ? 'Body moving up and into the court.' : lean < 0 ? 'Leaning back at contact. Drive up and forward into the ball.' : 'Leaning far forward. Check balance and toss position.',
    'Contact', 'Trunk angle from vertical. Positive = leaning into the court.');
  // 8 Kinetic chain
  const segs = [['Hips', hip], ['Shoulder', i => P(i, H.s)], ['Elbow', i => P(i, H.e)], ['Wrist', i => P(i, H.w)]];
  const win = inRange(Math.max(t, 1), Math.min(c + 2, n - 1));
  const peaks = segs.map(([name, fn]) => {
    const pi = argBest(win.filter(i => F[i - 1]), i => dist(fn(i), fn(i - 1)), (a, b) => a > b);
    return { name, i: pi, ms: pi >= 0 ? Math.round((pi - c) * dtMs) : null };
  });
  let ordered = peaks.every(p => p.i >= 0), firstBad = null;
  for (let k = 1; k < peaks.length && ordered; k++) if (peaks[k].i < peaks[k - 1].i) { ordered = false; firstBad = `${peaks[k].name} peaks before ${peaks[k - 1].name.toLowerCase()}`; }
  let gap = 0, tot = 0; for (let i = c - frames(0.15); i <= c + frames(0.05); i++) { if (i < 0 || i >= n) continue; tot++; if (!F[i]) gap++; }
  const blurred = tot && gap / tot > 0.25;
  add('chain', 'Kinetic chain order', blurred ? 'Unclear' : ordered ? 'In order' : 'Out of order', '', blurred ? 'na' : ordered ? 'good' : 'work',
    blurred ? `The arm was too blurred to track in ${Math.round(100 * gap / tot)}% of frames around contact, so the timing can’t be trusted. Higher slow-motion or brighter light helps.` : ordered ? 'Hips, shoulder, elbow, then wrist peak in sequence. Energy flows up the chain.' : `${firstBad || 'Sequence unclear'}. Start the swing from the legs and hips, and let the arm come last.`,
    'Rhythm', `Peak speed times vs contact: ${peaks.map(p => `${p.name} ${p.ms ?? '–'} ms`).join(', ')}. At ${Math.round(fps * slow)} fps, each frame is ${Math.round(dtMs)} ms.`);
  add('tempo', 'Trophy to contact', Math.round((c - t) * dtMs), 'ms', 'info', 'Shown for reference. Track it across serves for rhythm.', 'Rhythm', 'Time from the trophy position to contact.');
  // 9 Landing
  let landFoot = null, landPos = NaN;
  if (after.length >= 2) {
    const lw = inRange(c + 1, Math.min(n - 1, l + frames(0.3)));
    const first = side => {
      const ys = lw.map(i => P(i, side.a).y), mx = Math.max(...ys);
      const k = lw.findIndex(i => P(i, side.a).y >= mx - 0.05 * L);
      return k < 0 ? 1e9 : lw[k];
    };
    const ft = first(T), fh = first(H);
    landFoot = ft <= fh ? 'toss' : 'hit';
    const lf = landFoot === 'toss' ? T : H;
    landPos = frontToe ? dir * (P(l, lf.a).x - frontToe.x) / L : NaN;
    add('land', 'Landing foot', landFoot === 'toss' ? `${R ? 'Left' : 'Right'} (front) foot` : `${R ? 'Right' : 'Left'} (back) foot`, '',
      landFoot === 'toss' ? 'good' : 'ok',
      landFoot === 'toss' ? 'Lands on the front foot, as expected.' : 'Lands on the back foot first. Usually the front foot lands first. Side-on video can mix up left and right feet, so check this on the video.',
      'Finish', 'Which foot touches down first after contact.');
    add('landpos', 'Landing into the court', r(landPos, 2), '× torso',
      !Number.isFinite(landPos) ? 'na' : landPos > 0 ? 'good' : 'work',
      landPos > 0 ? 'Lands inside, ahead of the starting position.' : 'Lands behind the starting position. Drive forward into the court.',
      'Finish', 'Landing foot ahead of the front toe at trophy.');
  }

  const series = F.map((f, i) => f ? { i, knee: knee(i), wrist: (hip(i).y - P(i, H.w).y) / L } : null);
  return { L, dir, phases: { toss: tp, trophy: t, knee: kIdx, drop: d, contact: c, landing: l }, metrics: M, series, warnings, peaks, n, fps, slow };
}
