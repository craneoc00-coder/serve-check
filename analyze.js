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
  const view = opts.view || 'side', side = view === 'side';
  // Drop glitch frames. Body size is compared with nearby frames (so camera zoom is fine),
  // limbs that suddenly grow far longer than usual mean a bad fit, and so do hips/knees jumping further than a body can move.
  const tl = f => f ? dist(mid(f[11], f[12]), mid(f[23], f[24])) : NaN;
  const tlr = raw.map(tl);
  const near = (arr, i, w) => median(arr.slice(Math.max(0, i - w), i + w + 1));
  const LIMBS = [[11, 13], [12, 14], [13, 15], [14, 16], [23, 25], [24, 26], [25, 27], [26, 28]];
  const ratio = raw.map((f, i) => f ? LIMBS.map(([a, b]) => dist(f[a], f[b]) / tlr[i]) : null);
  const limbMed = LIMBS.map((_, k) => median(ratio.filter(Boolean).map(r => r[k])));
  let prevOk = null, prevI = -1, rejects = 0;
  const clean = raw.map((f, i) => {
    if (!f) return null;
    const l = tlr[i], Ll = near(tlr, i, 15);
    if (!(l > 0.7 * Ll && l < 1.4 * Ll)) return null;
    if (ratio[i].some((v, k) => v > 1.7 * limbMed[k])) return null;
    if (prevOk && rejects < 8) {
      const jump = Math.max(...[23, 24, 25, 26].map(k => dist(f[k], prevOk[k])));
      if (jump > 0.35 * Ll * Math.max(1, 4 / slow) * Math.min(i - prevI, 2)) { rejects++; return null; }
    }
    prevOk = f; prevI = i; rejects = 0; return f;
  });
  const rawN = raw.filter(Boolean).length, cleanN = clean.filter(Boolean).length;
  const glitchy = cleanN < 0.5 * rawN; // the filter itself is misbehaving (zooming camera, other people): don't trust it
  const F = smooth(unswap(glitchy ? raw : clean), 1);
  const n = F.length, warnings = [];
  if (glitchy) warnings.push('The body size changed a lot during the clip (camera zoom or movement), so glitch frames could not be filtered out. Film on a tripod without zooming.');
  const valid = F.map((f, i) => f ? i : -1).filter(i => i >= 0);
  if (valid.length < 10) return { error: `The player was found clearly in only ${valid.length} frames. Keep the whole body in view, in good light.` };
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
  const LL0 = i => dist(sho(i), hip(i)) || L;
  if (!(L > 0)) return { error: 'Could not measure the body. Make sure the shoulders and hips are visible.' };
  // Body size around each frame, so a zooming camera doesn't change the numbers
  const tor = F.map((f, i) => f ? dist(sho(i), hip(i)) : NaN);
  const LL = F.map((f, i) => { const v = near(tor, i, 10); return Number.isFinite(v) ? v : L; });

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
  // Contact, step 1: hitting hand at its highest above the shoulder, among frames where it is above the head
  const c0 = argBest(valid, i => P(i, H.w).v > 0.3 && P(i, H.w).y < P(i, 'nose').y ? P(i, H.w).y - P(i, H.s).y : NaN, (a, b) => a < b);
  // Step 2: the hand peaks a little before the racket meets the ball (the racket is still coming up behind it).
  // Contact is when the body is most stretched (hip to hand) in the next ~60 ms.
  const stretch = i => dist(P(i, H.h), P(i, H.w)) / LL0(i);
  const c = c0 < 0 ? -1 : argBest(inRange(c0, c0 + frames(0.06)), stretch, (a, b) => a > b);
  if (c < 0) return { error: 'The hitting hand never clearly went above the head. Check the hand setting (right or left), and that the clip includes contact.' };
  if (n - 1 - c < Math.max(2, frames(0.08))) return { error: 'The clip seems to end at or before contact. Set the end of the trim after the player lands.' };
  if (c < Math.max(3, frames(0.2))) return { error: 'The clip seems to start at contact. Set the start of the trim before the toss.' };
  if (c < frames(0.4)) warnings.push('Contact is very close to the start of the clip. Start the clip about 2 seconds before contact.');
  if (n - 1 - c < frames(0.3)) warnings.push('The clip ends right after contact, so landing and finish can’t be judged. Keep filming for about 1 second after contact.');

  // Toss peak: tossing wrist highest in the 2 s before contact
  const tp = argBest(inRange(c - frames(2), c), i => P(i, T.w).y - P(i, T.s).y, (a, b) => a < b);
  // Trophy: tossing arm at its highest. Knee bend: deepest bend from trophy until just before contact.
  // Trophy: deepest knee bend after the toss peaks (legs loaded, toss arm up, racket up behind)
  let t0 = tp;
  if (t0 < 0) { t0 = Math.max(0, c - frames(0.6)); warnings.push('Tossing arm not clear, so the trophy position is estimated.'); }
  const kIdx = argBest(inRange(t0, c - Math.max(1, frames(0.08))), knee, (a, b) => a < b);
  if (kIdx < 0) warnings.push('Knees not clearly visible.');
  const t = kIdx >= 0 ? kIdx : t0;
  // Racket drop: hitting hand lowest behind the back between trophy and contact
  // The racket head falls behind the back while the elbow rises, so the hand is NOT at its lowest here.
  // Deepest drop = forearm pointing most steeply down (hand below elbow) while the elbow is up near shoulder height.
  const fDown = i => { const e = P(i, H.e), w = P(i, H.w), len = dist(e, w); return len > 0 ? (w.y - e.y) / len : NaN; };
  const elbowUpAt = i => (P(i, H.s).y - P(i, H.e).y) / LL[i];
  const dWin = inRange(t, c - 1);
  let d = argBest(dWin.filter(i => elbowUpAt(i) >= -0.15), fDown, (a, b) => a > b);
  if (d < 0) d = argBest(dWin, fDown, (a, b) => a > b);
  if (d < 0) d = t;
  // Landing: first touchdown after contact = a foot that has come down and stopped moving down
  const after = inRange(c + 1, c + frames(0.8));
  const lastValid = valid[valid.length - 1];
  const touchdown = side => {
    let top = Infinity;
    const low = Math.max(...after.map(i => P(i, side.a).y)); // the ground: lowest the foot gets in this window
    for (let k = 0; k < after.length - 1; k++) {
      const i = after[k], j = after[k + 1], y = P(i, side.a).y;
      top = Math.min(top, y);
      const fell = (y - top) / LL[i], speed = (P(j, side.a).y - y) / LL[i] / (j - i) * fps * slow; // torso lengths per real second
      if (fell >= 0.08 && speed < 0.5 && (low - y) / LL[i] < 0.06) return i;
    }
    return -1;
  };
  let tdT = -1, tdH = -1, l = -1;
  if (lastValid - c < frames(0.25)) warnings.push('The clip ends before the player lands, so landing isn’t checked. Keep filming about 1 second after contact.');
  else {
    tdT = touchdown(T); tdH = touchdown(H);
    const tds = [tdT, tdH].filter(i => i >= 0);
    l = tds.length ? Math.min(...tds) : -1;
    if (l < 0) warnings.push('No clear landing found after contact (feet not clearly coming down), so landing isn’t checked.');
  }

  // Serving direction (+1 = towards larger x)
  const lD = lastValid; // most forward travel to judge direction
  let dir = Math.sign(hip(lD).x - hip(t).x);
  if (side && Math.abs(hip(lD).x - hip(t).x) < 0.1 * L) {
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
  const drive = (hip(kIdx >= 0 ? kIdx : t).y - hip(c).y) / LL[c];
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
  const tH = tp >= 0 ? (P(tp, 'nose').y - P(tp, T.w).y) / LL[tp] : NaN;
  add('tossh', 'Toss arm height above head', r(tH, 2), '× torso', 'info',
    'Shown for reference. Compare across serves to check the toss is repeatable.', 'Toss', 'Tossing hand height above the nose at its peak. The ball itself isn’t tracked.');
  // 4 Racket drop
  const dE = elbowH(d), elbUp = (P(d, H.s).y - P(d, H.e).y) / LL[d];
  add('drop', 'Racket drop (elbow bend)', r(dE), '°',
    !Number.isFinite(dE) ? 'na' : view === 'front' ? 'info' : dE <= 90 ? 'good' : dE <= 110 ? 'ok' : 'work',
    !Number.isFinite(dE) ? 'Hitting arm not visible.' : view === 'front' ? 'From the front the racket drop is hidden behind the body, so this is only a rough reading.' : dE <= 90 ? `Deep drop.${elbUp < -0.1 ? ' But the elbow sits low. Keep it at shoulder height or higher.' : ''}` : dE <= 110 ? 'Medium drop. Let the racket fall deeper behind the back.' : 'Shallow drop. Relax the arm and let the racket head fall behind the back.',
    'Swing', 'Hitting elbow angle when the hand is lowest behind the back. Starter target: 90° or less. Reads too straight if the camera is behind the player.');
  // 5 Reach at contact
  const cE = elbowH(c), reach = (P(c, 'nose').y - P(c, H.w).y) / LL[c];
  add('ext', 'Arm extension at contact', r(cE), '°',
    !Number.isFinite(cE) ? 'na' : cE >= 160 ? 'good' : cE >= 150 ? 'ok' : 'work',
    cE >= 160 ? 'Full reach at contact.' : cE >= 150 ? 'Nearly full reach. Stretch up a little more.' : 'Arm is bent at contact. Reach up and hit at full stretch.',
    'Contact', 'Hitting elbow angle at contact (180° = straight). Starter target: 160° or more.');
  add('reach', 'Contact height above head', r(reach, 2), '× torso',
    reach >= 0.8 ? 'good' : reach >= 0.65 ? 'ok' : 'work',
    reach >= 0.8 ? 'Contact high above the head.' : reach >= 0.65 ? 'Contact a bit low. Hit at full reach.' : 'Contact is low. Let the ball come to full reach, or toss higher.',
    'Contact', 'Hitting hand height above the nose at contact, in torso lengths. Starter target: 0.8 or more.');
  if (side) {
  // 6 Contact in front
  const front = frontToe ? dir * (P(c, H.w).x - frontToe.x) / LL[c] : NaN;
  add('front', 'Contact in front of front foot', r(front, 2), '× torso',
    !Number.isFinite(front) ? 'na' : front > 1 ? 'ok' : front >= 0.1 ? 'good' : front >= -0.1 ? 'ok' : 'work',
    !Number.isFinite(front) ? 'Front foot not visible.' : front > 1 ? 'Very far in front. Check the toss isn’t too far forward.' : front >= 0.1 ? 'Contact is in front, into the court.' : front >= -0.1 ? 'Contact is about level with the front foot. Toss slightly more into the court.' : 'Contact is behind the front foot. Toss further into the court.',
    'Contact', 'Hitting hand ahead of the front toe (at trophy) along the serve direction. Starter target: 0.1–1.0.');
  // 7 Trunk at contact
  const lean = Math.atan2(dir * (sho(c).x - hip(c).x), hip(c).y - sho(c).y) * 180 / Math.PI;
  add('lean', 'Body lean into court at contact', r(lean), '°', lean >= 0 && lean <= 25 ? 'good' : 'ok',
    lean >= 0 && lean <= 25 ? 'Body moving up and into the court.' : lean < 0 ? 'Leaning back at contact. Drive up and forward into the ball.' : 'Leaning far forward. Check balance and toss position.',
    'Contact', 'Trunk angle from vertical. Positive = leaning into the court.');
  } else {
  // Behind / front views: shoulder tilt at trophy and where contact is sideways
  const tilt = (P(t, H.s).y - P(t, T.s).y) / LL[t];
  add('tilt', 'Shoulder tilt at trophy', r(tilt, 2), '× torso',
    !Number.isFinite(tilt) ? 'na' : tilt >= 0.25 ? 'good' : tilt >= 0.1 ? 'ok' : 'work',
    tilt >= 0.25 ? 'Tossing shoulder well above the hitting shoulder. Good upward tilt.' : tilt >= 0.1 ? 'Some tilt. Let the tossing shoulder rise more towards the ball.' : 'Shoulders are nearly level at the trophy. Tilt up: tossing shoulder high, hitting shoulder low.',
    'Trophy', 'How much higher the tossing shoulder is than the hitting shoulder, in torso lengths. Starter target: 0.25 or more.');
  const lat = (R ? 1 : -1) * (view === 'back' ? 1 : -1) * (P(c, H.w).x - P(c, 'nose').x) / LL[c];
  add('lat', 'Contact sideways from head', r(lat, 2), '× torso', 'info',
    'Positive = out to the hitting-arm side, 0 = over the head. Slice serves are usually further out, kick serves closer to or over the head.',
    'Contact', 'Hitting hand left or right of the nose at contact, in torso lengths.');
  }
  // 8 Kinetic chain
  // Angular speed of each link: knee straightening, trunk, upper arm, forearm. Angles don't change when the camera pans or zooms.
  const dirOf = (p, q) => Math.atan2(q.y - p.y, q.x - p.x) * 180 / Math.PI;
  const segs = [['Legs', i => knee(i)], ['Trunk', i => dirOf(hip(i), sho(i))], ['Upper arm', i => dirOf(P(i, H.s), P(i, H.e))], ['Forearm', i => dirOf(P(i, H.e), P(i, H.w))]];
  const win = inRange(Math.max(t, 1), Math.min(c + 2, n - 1));
  const peaks = segs.map(([name, fn], k) => {
    const w = k >= 2 ? win.filter(i => i >= d) : win; // the arm's upward swing starts from the racket drop
    const pi = argBest(w.filter(i => F[i - 1]), i => { let dv = fn(i) - fn(i - 1); if (k) dv = ((dv + 540) % 360) - 180; else dv = Math.max(0, dv); return Math.abs(dv); }, (a, b) => a > b);
    return { name, i: pi, ms: pi >= 0 ? Math.round((pi - c) * dtMs) : null };
  });
  let ordered = peaks.every(p => p.i >= 0), firstBad = null;
  for (let k = 1; k < peaks.length && ordered; k++) if (peaks[k].i < peaks[k - 1].i) { ordered = false; firstBad = `${peaks[k].name} reaches top speed before the ${peaks[k - 1].name.toLowerCase()}`; }
  let gap = 0, tot = 0; for (let i = c - frames(0.15); i <= c + frames(0.05); i++) { if (i < 0 || i >= n) continue; tot++; if (!F[i]) gap++; }
  const blurred = tot && gap / tot > 0.25;
  add('chain', 'Kinetic chain order (experimental)', blurred ? 'Unclear' : ordered ? 'In order' : 'Out of order', '', blurred ? 'na' : 'info',
    blurred ? `The arm was too blurred to track in ${Math.round(100 * gap / tot)}% of frames around contact, so the timing can’t be trusted. Higher slow-motion or brighter light helps.` : ordered ? 'Legs, trunk, upper arm, then forearm reach top speed in sequence. Treat as a rough guide only.' : `${firstBad || 'Sequence unclear'}. Not a reliable verdict yet: one camera can’t see the trunk rotating, only leaning.`,
    'Rhythm', `${side ? '' : 'Rough guide only from this view: the arm turns towards and away from the camera. '}Top turning speed vs contact: ${peaks.map(p => `${p.name} ${p.ms ?? '–'} ms`).join(', ')}. At ${Math.round(fps * slow)} fps, each frame is ${Math.round(dtMs)} ms.`);
  add('tempo', 'Trophy to contact', Math.round((c - t) * dtMs), 'ms', 'info', 'Shown for reference. Track it across serves for rhythm.', 'Rhythm', 'Time from the trophy position to contact.');
  // 9 Landing
  let landPos = NaN;
  if (side && l >= 0) {
    const landFoot = tdT >= 0 && (tdH < 0 || tdT <= tdH) ? 'toss' : 'hit';
    const lf = landFoot === 'toss' ? T : H;
    landPos = frontToe ? dir * (P(l, lf.a).x - frontToe.x) / LL[l] : NaN;
    add('land', 'Landing foot', landFoot === 'toss' ? `${R ? 'Left' : 'Right'} (front) foot` : `${R ? 'Right' : 'Left'} (back) foot`, '',
      landFoot === 'toss' ? 'good' : 'ok',
      landFoot === 'toss' ? 'Lands on the front foot, as expected.' : 'Lands on the back foot first. Usually the front foot lands first. Side-on video can mix up left and right feet, so check this on the video.',
      'Finish', 'Which foot touches down first after contact.');
    add('landpos', 'Landing into the court', r(landPos, 2), '× torso',
      !Number.isFinite(landPos) ? 'na' : landPos > 0 ? 'good' : 'work',
      landPos > 0 ? 'Lands inside, ahead of the starting position.' : 'Lands behind the starting position. Drive forward into the court.',
      'Finish', 'Landing foot ahead of the front toe at trophy. Needs a still camera.');
  }

  const series = F.map((f, i) => f ? { i, knee: knee(i), wrist: (hip(i).y - P(i, H.w).y) / LL[i] } : null);
  return { view, L, dir, phases: { toss: tp, trophy: t, knee: kIdx, drop: d, contact: c, landing: l }, metrics: M, series, warnings, peaks, n, fps, slow };
}
