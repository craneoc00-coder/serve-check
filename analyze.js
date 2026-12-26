// Serve analysis from 2D pose landmarks (side-on view).
// frames: array, one entry per sampled frame: null (no person) or 33 points {x,y,v} in pixels.
// opts: {fps: samples per video-second, hand: 'R'|'L', slow: slow-motion factor (1 = real speed)}

export const IDX = { lear: 7, rear: 8, lheel: 29, rheel: 30, nose: 0, ls: 11, rs: 12, le: 13, re: 14, lw: 15, rw: 16, lh: 23, rh: 24, lk: 25, rk: 26, la: 27, ra: 28, lt: 31, rt: 32 };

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
      let x = 0, y = 0, n = 0, wx = 0, wy = 0, wz = 0;
      for (let k = Math.max(0, i - w); k <= Math.min(frames.length - 1, i + w); k++) {
        const q = frames[k] && frames[k][j];
        if (q && q.v > 0.2) { x += q.x; y += q.y; n++; if (q.wx !== undefined) { wx += q.wx; wy += q.wy; wz += q.wz; } }
      }
      if (!n) return p;
      const o = { x: x / n, y: y / n, v: p.v };
      if (p.wx !== undefined) { o.wx = wx / n; o.wy = wy / n; o.wz = wz / n; }
      return o;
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

export function analyze(raw0, opts) {
  const fps = opts.fps || 30, slow = opts.slow || 1, R = opts.hand !== 'L';
  // Undo camera movement (pan / hand-held): positions become "where on court", not "where in the picture"
  const cam = (opts.cam || []).slice(); let lastC = { x: 0, y: 0 };
  for (let i = 0; i < raw0.length; i++) { if (cam[i]) lastC = cam[i]; else cam[i] = lastC; }
  const raw = raw0.map((f, i) => f ? f.map(q => ({ ...q, x: q.x + cam[i].x, y: q.y + cam[i].y })) : f);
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
  if (1000 / (fps * slow) > 12) warnings.push('Real-speed clip: the racket arm is a blur for the few frames around contact, so arm extension, contact height and contact position are rough. Film in slow-motion (4× or 8×) for those.');
  const LL0 = i => dist(sho(i), hip(i)) || L;
  if (!(L > 0)) return { error: 'Could not measure the body. Make sure the shoulders and hips are visible.' };
  // Body size around each frame, so a zooming camera doesn't change the numbers
  const tor = F.map((f, i) => f ? dist(sho(i), hip(i)) : NaN);
  const LL = F.map((f, i) => { const v = near(tor, i, 10); return Number.isFinite(v) ? v : L; });
  // Rough 3D skeleton from the pose model (metres, centred on the hips). Depth comes from one camera, so it's approximate.
  const has3 = valid.filter(i => F[i][0].wx !== undefined).length > valid.length * 0.8;
  const ang3 = (a, b, c) => { if (!a || a.wx === undefined) return NaN; const u = [a.wx - b.wx, a.wy - b.wy, a.wz - b.wz], v = [c.wx - b.wx, c.wy - b.wy, c.wz - b.wz]; const d = Math.hypot(...u) * Math.hypot(...v); return d ? Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / d))) * 180 / Math.PI : NaN; };

  const knee0 = i => {
    const A3 = has3 ? ang3 : ang;
    const a = A3(P(i, 'lh'), P(i, 'lk'), P(i, 'la')), b = A3(P(i, 'rh'), P(i, 'rk'), P(i, 'ra'));
    return Math.min(Number.isFinite(a) ? a : 999, Number.isFinite(b) ? b : 999) === 999 ? NaN : Math.min(Number.isFinite(a) ? a : 999, Number.isFinite(b) ? b : 999);
  };
  const kneeS = medFilt(F.map((f, i) => f ? knee0(i) : NaN));
  const knee = i => kneeS[i];
  // Arms stay 2D: on these clips the 3D estimate of a fast-moving arm was worse than the flat picture (legs are fine in 3D)
  const elbowHS = medFilt(F.map((f, i) => f ? ang(P(i, H.s), P(i, H.e), P(i, H.w)) : NaN));
  const elbowH = i => elbowHS[i];
  const elbowT = i => ang(P(i, T.s), P(i, T.e), P(i, T.w));

  // Contact: hitting wrist at its highest point
  // Contact, step 1: hitting hand at its highest above the shoulder, among frames where it is above the head
  // The tossing hand must have come down by then (this also skips frames where the model swapped the two arms at the trophy)
  const tossDown = i => P(i, T.w).y > P(i, T.s).y + 0.05 * LL0(i);
  // …and after contact the hand comes down fast (follow-through); at the trophy it stays up
  const followDrop = i => { const j = valid.find(k => k >= i + frames(0.1)); return j == null || j > i + frames(0.2) ? NaN : (P(j, H.w).y - P(i, H.w).y) / LL0(i); };
  const cand = i => P(i, H.w).y < P(i, 'nose').y && tossDown(i);
  // Height of the hand above the shoulder: 3D when available (a 2D view from behind shrinks an arm reaching forward)
  const has3e = F[valid[0]][0].wx !== undefined;
  const handUp = i => has3e ? P(i, H.s).wy - P(i, H.w).wy : (P(i, H.s).y - P(i, H.w).y) / LL0(i);
  let c0 = argBest(valid, i => cand(i) && followDrop(i) >= 0.35 ? handUp(i) : NaN, (a, b) => a > b);
  if (c0 < 0) c0 = argBest(valid, i => cand(i) ? handUp(i) : NaN, (a, b) => a > b);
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
  let t0 = tp;
  if (t0 < 0) { t0 = Math.max(0, c - frames(0.6)); warnings.push('Tossing arm not clear, so the trophy position is estimated.'); }
  // Deepest knee bend: between the toss and just before contact (its own check; not the trophy)
  const kIdx = argBest(inRange(t0, c - Math.max(1, frames(0.2))), knee, (a, b) => a < b);
  if (kIdx < 0) warnings.push('Knees not clearly visible.');
  // Racket drop: hitting hand lowest behind the back between trophy and contact
  // The racket head falls behind the back while the elbow rises, so the hand is NOT at its lowest here.
  // Deepest drop = forearm pointing most steeply down (hand below elbow) while the elbow is up near shoulder height.
  const fDown = i => { const e = P(i, H.e), w = P(i, H.w), len = dist(e, w); return len > 0 ? (w.y - e.y) / len : NaN; };
  const elbowUpAt = i => (P(i, H.s).y - P(i, H.e).y) / LL[i];
  const dWin = inRange(t0, c - 1);
  let d = argBest(dWin.filter(i => elbowUpAt(i) >= -0.15), fDown, (a, b) => a > b);
  if (d < 0) d = argBest(dWin, fDown, (a, b) => a > b);
  if (d < 0) d = t0;
  // Trophy: the classic photo moment, tossing arm fully up. Taken as the end of the toss arm's top plateau
  // (last frame it is still within 10% of its peak height). The toss arm moves slowly, so this is stable at any speed.
  let t = t0;
  if (tp >= 0) {
    const tossH = i => (P(i, T.s).y - P(i, T.w).y) / LL0(i), peak = tossH(tp);
    for (const i of inRange(tp, d)) { if (tossH(i) >= peak - 0.1 * Math.abs(peak) - 0.05) t = i; else break; }
  }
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
  // Frames to show when a check is tapped, with what was measured drawn on them (points in video pixels)
  const xy = q => q && Number.isFinite(q.x) ? { x: +q.x.toFixed(1), y: +q.y.toFixed(1) } : null;
  const toPic = (q, f) => q ? { ...q, x: q.x - cam[f].x, y: q.y - cam[f].y } : q; // back to picture position for drawing
  const shot = (f, cap, anns = []) => f >= 0 && F[f] ? { f, cap, pts: F[f].map(q => xy(toPic(q, f))), anns: anns.filter(a => a && a.a).map(a => ({ ...a, a: toPic(a.a, f), b: toPic(a.b, f), c: toPic(a.c, f) })) } : null;
  const vw = (...shots) => { M[M.length - 1].views = shots.filter(Boolean); };
  const top = (sh, lines) => { if (sh) sh.top = lines.filter(l => Number.isFinite(l.a)).map(l => ({ ...l, a: Math.round(l.a) })); return sh; }; // bird's-eye diagram of 3D line directions
  const An = (i, a, b, c, text) => ({ k: 'angle', a: xy(P(i, a)), b: xy(P(i, b)), c: xy(P(i, c)), text });
  const Ln = (a, b, text, col) => ({ k: 'line', a: xy(a), b: xy(b), text, col });
  const Ref = (p, d) => ({ k: 'ref', a: xy(p), d });           // dashed guide through p: 'h' horizontal, 'v' vertical
  const Pt = (p, text) => ({ k: 'pt', a: xy(p), text });
  const Gap = (a, b, text) => ({ k: 'gap', a: xy(a), b: xy(b), text }); // measured distance between two points
  const deg = v => Number.isFinite(v) ? `${Math.round(v)}°` : '';
  const sideOf = (i, j) => { const A3 = has3 ? ang3 : ang; return A3(P(i, 'l' + j[0]), P(i, 'l' + j[1]), P(i, 'l' + j[2])) <= A3(P(i, 'r' + j[0]), P(i, 'r' + j[1]), P(i, 'r' + j[2])) ? 'l' : 'r'; };

  // 1 Knee bend at trophy
  const kT = kIdx >= 0 ? knee(kIdx) : NaN;
  add('knee', 'Deepest knee bend', r(kT), '°',
    !Number.isFinite(kT) ? 'na' : kT <= 140 && kT >= 95 ? 'good' : kT < 95 ? 'ok' : kT <= 155 ? 'ok' : 'work',
    !Number.isFinite(kT) ? 'Knees not visible.' : kT < 95 ? 'Very deep bend. Check it isn’t slowing the rhythm.' : kT <= 140 ? 'Good loading of the legs.' : kT <= 155 ? 'Some bend. A little more knee flex at the trophy adds power.' : 'Legs are nearly straight. Bend the knees at the trophy to load up.',
    'Legs', `Smallest knee angle between trophy and contact (180° = straight). Starter target: 110–140°. ${has3 ? 'From the 3D estimate (about ±10°), so it works from any view.' : 'Only reliable when filmed exactly side-on.'}`);
  if (kIdx >= 0) { const sd = sideOf(kIdx, 'hka'); vw(shot(kIdx, 'Deepest knee bend', [An(kIdx, sd + 'h', sd + 'k', sd + 'a', deg(kT))])); }
  // Hip bend (3D): trunk vs thigh, deepest between the toss and contact
  if (has3) {
    const hipA = i => { const a = ang3(P(i, 'ls'), P(i, 'lh'), P(i, 'lk')), b = ang3(P(i, 'rs'), P(i, 'rh'), P(i, 'rk')); return (a + b) / 2; };
    const hS = medFilt(F.map((f, i) => f ? hipA(i) : NaN));
    const hIdx = argBest(inRange(t0, c - 1), i => hS[i], (a, b) => a < b);
    const hb = hIdx >= 0 ? hS[hIdx] : NaN;
    add('hipbend', 'Deepest hip bend', r(hb), '°', Number.isFinite(hb) ? 'info' : 'na',
      'Shown for reference while we set targets. Lower = more bend at the hips (sitting into the legs); 180° = straight.',
      'Legs', 'Angle between trunk and thigh, from the 3D estimate (about ±10°).');
    if (hIdx >= 0) { const sd = sideOf(hIdx, 'shk'); vw(shot(hIdx, 'Deepest hip bend', [An(hIdx, sd + 's', sd + 'h', sd + 'k', deg(hb))])); }
  }
  // 2 Leg drive
  // From the hips' lowest point before contact (the knees can bottom out after the hips start rising)
  const hLow = argBest(inRange(t0, c - 1), i => hip(i).y, (a, b) => a > b);
  const drive = (hip(hLow >= 0 ? hLow : t).y - hip(c).y) / LL[c];
  add('drive', 'Leg drive (hip rise)', r(drive, 2), '× torso',
    drive >= 0.2 ? 'good' : drive >= 0.1 ? 'ok' : 'work',
    drive >= 0.2 ? 'Strong push up into the ball.' : drive >= 0.1 ? 'Some drive. Push up harder from the bent knees.' : 'Little upward drive. Push up from the legs into contact.',
    'Legs', 'How far the hips rise from their lowest point to contact, in torso lengths. Starter target: 0.2 or more.');
  { const k0 = hLow >= 0 ? hLow : t, h0 = hip(k0), hc = hip(c);
    vw(shot(k0, 'Hips at their lowest', [Pt(h0, 'Hips'), Ref(h0, 'h')]), shot(c, 'Contact', [Ref({ x: hc.x, y: h0.y }, 'h'), Gap({ x: hc.x, y: h0.y }, hc, `${r(drive, 2)}× torso`), Pt(hc, 'Hips')])); }
  // 3 Toss arm
  const tE = tp >= 0 ? elbowT(tp) : NaN;
  add('toss', 'Tossing arm straight', r(tE), '°',
    !Number.isFinite(tE) ? 'na' : tE >= 160 ? 'good' : tE >= 145 ? 'ok' : 'work',
    !Number.isFinite(tE) ? 'Tossing arm not visible.' : tE >= 160 ? 'Straight tossing arm. Good for a consistent toss.' : tE >= 145 ? 'Slight bend. Lift the toss from the shoulder with a straighter arm.' : 'Tossing arm is bent. Keep it straight and lift from the shoulder.',
    'Toss', 'Elbow angle of the tossing arm at its highest point. Starter target: 160° or more.');
  if (tp >= 0) vw(shot(tp, 'Toss arm at its highest', [An(tp, T.s, T.e, T.w, deg(tE))]));
  const tH = tp >= 0 ? (P(tp, 'nose').y - P(tp, T.w).y) / LL[tp] : NaN;
  add('tossh', 'Toss arm height above head', r(tH, 2), '× torso', 'info',
    'Shown for reference. Compare across serves to check the toss is repeatable.', 'Toss', 'Tossing hand height above the nose at its peak. The ball itself isn’t tracked.');
  if (tp >= 0) vw(shot(tp, 'Toss arm at its highest', [Ref(P(tp, 'nose'), 'h'), Gap({ x: P(tp, T.w).x, y: P(tp, 'nose').y }, P(tp, T.w), `${r(tH, 2)}× torso`)]));
  // 4 Racket drop
  const dE = elbowH(d), elbUp = (P(d, H.s).y - P(d, H.e).y) / LL[d];
  add('drop', 'Racket drop (elbow bend)', r(dE), '°',
    !Number.isFinite(dE) ? 'na' : view === 'front' ? 'info' : dE <= 90 ? 'good' : dE <= 110 ? 'ok' : 'work',
    !Number.isFinite(dE) ? 'Hitting arm not visible.' : view === 'front' ? 'From the front the racket drop is hidden behind the body, so this is only a rough reading.' : dE <= 90 ? `Deep drop.${elbUp < -0.1 ? ' But the elbow sits low. Keep it at shoulder height or higher.' : ''}` : dE <= 110 ? 'Medium drop. Let the racket fall deeper behind the back.' : 'Shallow drop. Relax the arm and let the racket head fall behind the back.',
    'Swing', 'Hitting elbow angle when the hand is lowest behind the back. Starter target: 90° or less. Reads too straight if the camera is behind the player.');
  vw(shot(d, 'Deepest racket drop', [An(d, H.s, H.e, H.w, deg(dE))]));
  // 5 Reach at contact
  const cE = elbowH(c), reach = (P(c, 'nose').y - P(c, H.w).y) / LL[c];
  add('ext', 'Arm extension at contact', r(cE), '°',
    !Number.isFinite(cE) ? 'na' : cE >= 160 ? 'good' : cE >= 150 ? 'ok' : 'work',
    cE >= 160 ? 'Full reach at contact.' : cE >= 150 ? 'Nearly full reach. Stretch up a little more.' : 'Arm is bent at contact. Reach up and hit at full stretch.',
    'Contact', 'Hitting elbow angle at contact (180° = straight). Starter target: 160° or more.');
  vw(shot(c, 'Contact', [An(c, H.s, H.e, H.w, deg(cE))]));
  add('reach', 'Contact height above head', r(reach, 2), '× torso',
    reach >= 0.8 ? 'good' : reach >= 0.65 ? 'ok' : 'work',
    reach >= 0.8 ? 'Contact high above the head.' : reach >= 0.65 ? 'Contact a bit low. Hit at full reach.' : 'Contact is low. Let the ball come to full reach, or toss higher.',
    'Contact', 'Hitting hand height above the nose at contact, in torso lengths. Starter target: 0.8 or more.');
  vw(shot(c, 'Contact', [Ref(P(c, 'nose'), 'h'), Gap({ x: P(c, H.w).x, y: P(c, 'nose').y }, P(c, H.w), `${r(reach, 2)}× torso`)]));
  if (side) {
  // 6 Contact in front
  const front = frontToe ? dir * (P(c, H.w).x - frontToe.x) / LL[c] : NaN;
  add('front', 'Contact in front of front foot', r(front, 2), '× torso',
    !Number.isFinite(front) ? 'na' : front > 1.6 ? 'ok' : front >= 0.1 ? 'good' : front >= -0.1 ? 'ok' : 'work',
    !Number.isFinite(front) ? 'Front foot not visible.' : front > 1.6 ? 'Very far in front. Check the toss isn’t too far forward.' : front >= 0.1 ? 'Contact is in front, into the court.' : front >= -0.1 ? 'Contact is about level with the front foot. Toss slightly more into the court.' : 'Contact is behind the front foot. Toss further into the court.',
    'Contact', 'Hitting hand ahead of the front toe (at trophy) along the serve direction. Starter target: 0.1–1.6.');
  if (frontToe) vw(shot(c, 'Contact (dashed line: front toe at the trophy)', [Ref(frontToe, 'v'), Ref(P(c, H.w), 'v'), Gap({ x: frontToe.x, y: P(c, H.w).y }, P(c, H.w), `${r(front, 2)}× torso`)]));
  // 7 Trunk at contact
  const lean = Math.atan2(dir * (sho(c).x - hip(c).x), hip(c).y - sho(c).y) * 180 / Math.PI;
  add('lean', 'Body lean into court at contact', r(lean), '°', lean >= 0 && lean <= 30 ? 'good' : 'ok',
    lean >= 0 && lean <= 30 ? 'Body moving up and into the court.' : lean < 0 ? 'Leaning back at contact. Drive up and forward into the ball.' : 'Leaning far forward. Check balance and toss position.',
    'Contact', 'Trunk angle from vertical. Positive = leaning into the court.');
  vw(shot(c, 'Contact', [Ref(hip(c), 'v'), Ln(hip(c), sho(c), deg(lean))]));
  } else {
  // Behind / front views: shoulder tilt at trophy and where contact is sideways
  const tilt = (P(t, H.s).y - P(t, T.s).y) / LL[t];
  add('tilt', 'Shoulder tilt at trophy', r(tilt, 2), '× torso',
    !Number.isFinite(tilt) ? 'na' : tilt >= 0.25 ? 'good' : tilt >= 0.1 ? 'ok' : 'work',
    tilt >= 0.25 ? 'Tossing shoulder well above the hitting shoulder. Good upward tilt.' : tilt >= 0.1 ? 'Some tilt. Let the tossing shoulder rise more towards the ball.' : 'Shoulders are nearly level at the trophy. Tilt up: tossing shoulder high, hitting shoulder low.',
    'Trophy', 'How much higher the tossing shoulder is than the hitting shoulder, in torso lengths. Starter target: 0.25 or more.');
  vw(shot(t, 'Trophy', [Ref(P(t, H.s), 'h'), Ln(P(t, T.s), P(t, H.s), `${r(tilt, 2)}× torso`)]));
  const lat = (R ? 1 : -1) * (view === 'back' ? 1 : -1) * (P(c, H.w).x - P(c, 'nose').x) / LL[c];
  add('lat', 'Contact sideways from head', r(lat, 2), '× torso', 'info',
    'Positive = out to the hitting-arm side, 0 = over the head. Slice serves are usually further out, kick serves closer to or over the head.',
    'Contact', 'Hitting hand left or right of the nose at contact, in torso lengths.');
  vw(shot(c, 'Contact', [Ref(P(c, 'nose'), 'v'), Gap({ x: P(c, 'nose').x, y: P(c, H.w).y }, P(c, H.w), `${r(lat, 2)}× torso`)]));
  // Toss placement: tossing hand at its peak, left/right of the head
  if (tp >= 0) {
    const tl = (R ? 1 : -1) * (view === 'back' ? 1 : -1) * (P(tp, T.w).x - P(tp, 'nose').x) / LL[tp];
    add('tossx', 'Toss hand sideways from head', r(tl, 2), '× torso', 'info',
      'Positive = towards the hitting-arm side. Compare across serves: a toss that wanders shows up here. The ball itself isn’t tracked.',
      'Toss', 'Tossing hand left or right of the nose at its highest point, in torso lengths.');
    vw(shot(tp, 'Toss arm at its highest', [Ref(P(tp, 'nose'), 'v'), Gap({ x: P(tp, 'nose').x, y: P(tp, T.w).y }, P(tp, T.w), `${r(tl, 2)}× torso`)]));
  }
  // Head still: does the head drop towards the shoulders just after contact?
  const headPt = i => { const e = mid(P(i, 'lear'), P(i, 'rear')); return { x: (e.x + P(i, 'nose').x) / 2, y: (e.y + P(i, 'nose').y) / 2 }; };
  const headUp = i => (sho(i).y - headPt(i).y) / LL[i];
  const ca = inRange(c + 1, c + frames(0.12)).pop();
  if (ca != null) {
    const drop = headUp(ca) - headUp(c);
    add('head', 'Head steady after contact', r(drop, 2), '× torso',
      drop >= -0.08 ? 'good' : drop >= -0.15 ? 'ok' : 'work',
      drop >= -0.08 ? 'Head stays up through contact.' : drop >= -0.15 ? 'Head starts to drop just after contact. Keep it up a moment longer.' : 'Head pulls down right after contact. Keep the eyes up on the contact point.',
      'Contact', 'Change in head height above the shoulders in the ~0.1 s after contact. Negative = head dropping.');
    vw(shot(c, 'Contact', [Ref(sho(c), 'h'), Gap({ x: headPt(c).x, y: sho(c).y }, headPt(c), 'Head'), Pt(headPt(c))]), shot(ca, 'About 0.1 s later', [Ref(sho(ca), 'h'), Gap({ x: headPt(ca).x, y: sho(ca).y }, headPt(ca), `${r(drop, 2)}× torso change`), Pt(headPt(ca))]));
  }
  // Balance on landing: sideways lean of the trunk
  if (l >= 0) {
    const sl = Math.abs(Math.atan2(sho(l).x - hip(l).x, hip(l).y - sho(l).y) * 180 / Math.PI);
    add('balance', 'Balance on landing (sideways lean)', r(sl), '°', sl <= 12 ? 'good' : sl <= 20 ? 'ok' : 'work',
      sl <= 12 ? 'Lands balanced, trunk upright.' : sl <= 20 ? 'Some sideways lean on landing.' : 'Falling off to the side on landing. Check the toss position and stay tall through contact.',
      'Finish', 'How far the trunk leans sideways at touchdown. Starter target: 12° or less.');
    vw(shot(l, 'Landing', [Ref(hip(l), 'v'), Ln(hip(l), sho(l), deg(sl))]));
  }
  // From behind: stance and body turn, from the 3D estimate
  if (view === 'back' && has3) {
    const sg = R ? 1 : -1;
    const phi = (a, b) => i => { const p = P(i, a), q = P(i, b); return -Math.atan2(q.wz - p.wz, sg * (q.wx - p.wx)) * 180 / Math.PI; };
    const wrap = x => ((x + 180) % 360 + 360) % 360 - 180;
    const at = (fn, i, w = 2) => near(F.map((f, j) => f && Math.abs(j - i) <= w ? fn(j) : NaN), i, w); // median over a few frames
    const feet = phi(T.s === 'ls' ? 'lheel' : 'rheel', T.s === 'ls' ? 'rheel' : 'lheel'), shoP = phi(T.s, H.s), hipP = phi(T.h, H.h);
    const st0 = valid[0], st1 = Math.max(st0 + 4, (tp >= 0 ? tp : t) - frames(1.0));
    const sw = inRange(st0, st1);
    const feet0 = median(sw.map(feet)), sho0 = median(sw.map(shoP));
    const stance = Math.abs(Math.asin(Math.abs(Math.sin(feet0 * Math.PI / 180))) * 180 / Math.PI);
    add('stance', 'Stance angle at the start', r(stance), '°', 'info',
      stance < 20 ? 'Feet lined up almost along the baseline (very closed, McEnroe-like).' : stance <= 50 ? 'Feet angled between the baseline and the net (neutral).' : 'Feet pointing more towards the net (open).',
      'Stance', '0° = feet in a line along the baseline, 90° = feet in a line pointing at the net. From the 3D estimate (about ±15–20°). Film from directly behind.');
    const sm = sw.length ? sw[sw.length >> 1] : st0;
    const heels = i => [P(i, T.s === 'ls' ? 'lheel' : 'rheel'), P(i, T.s === 'ls' ? 'rheel' : 'lheel')];
    vw(top(shot(sm, 'Start position (angle measured in 3D)', [Ln(...heels(sm), deg(stance))]), [{ label: 'Feet', a: wrap(feet0), col: 'feet' }]));
    const shT = at(shoP, t), hpT = at(hipP, t);
    add('shturn', 'Shoulder turn at trophy', r(wrap(shT)), '°', 'info',
      `0° = square to the net, 90° = side-on, more than 90° = turned past side-on, back to the net. Turned ${r(wrap(shT - sho0))}° from the start position.`,
      'Turn', 'Direction of the shoulder line at the trophy, from the 3D estimate (about ±15–20°). Assumes the camera is directly behind.');
    vw(top(shot(t, 'Trophy (angle measured in 3D)', [Ln(P(t, T.s), P(t, H.s), `Shoulders ${deg(wrap(shT))}`)]), [{ label: 'Shoulders', a: wrap(shT) }, { label: 'At start', a: wrap(sho0), col: 'dim' }]));
    add('shfeet', 'Shoulders vs stance line', r(wrap(shT - feet0)), '°', 'info',
      'How far the shoulder line is turned compared with the line of the feet. Positive = turned further than the feet. Camera angle cancels out of this one.',
      'Turn', 'Shoulder line at trophy minus feet line at the start.');
    vw(shot(sm, 'Start: line of the feet', [Ln(...heels(sm), 'Feet')]), top(shot(t, 'Trophy: line of the shoulders', [Ln(P(t, T.s), P(t, H.s), `Shoulders ${deg(wrap(shT - feet0))}`)]), [{ label: 'Feet', a: wrap(feet0), col: 'feet' }, { label: 'Shoulders', a: wrap(shT) }]));
    add('hipturn', 'Hip turn at trophy', r(wrap(hpT)), '°', 'info',
      '0° = square to the net, 90° = side-on.', 'Turn', 'Direction of the hip line at the trophy, from the 3D estimate (about ±15–20°).');
    vw(top(shot(t, 'Trophy (angle measured in 3D)', [Ln(P(t, T.h), P(t, H.h), `Hips ${deg(wrap(hpT))}`, 'hip')]), [{ label: 'Hips', a: wrap(hpT), col: 'hip' }]));
    const seps = inRange(t, c).map(i => wrap(shoP(i) - hipP(i))).filter(Number.isFinite);
    const sep = seps.length ? median(seps.slice().sort((a, b) => b - a).slice(0, 3)) : NaN; // near the biggest, ignoring one-frame spikes
    add('sep', 'Hip–shoulder separation', r(sep), '°',
      !Number.isFinite(sep) ? 'na' : sep >= 15 ? 'good' : sep >= 5 ? 'ok' : 'work',
      sep >= 15 ? 'Shoulders stay turned while the hips start to open. Good stretch.' : sep >= 5 ? 'Some separation. Let the hips lead the shoulders more.' : 'Hips and shoulders turn together. Let the hips start opening while the shoulders stay back.',
      'Turn', 'Largest gap between shoulder turn and hip turn from trophy to contact. Starter target: 15° or more. Camera angle cancels out.');
    const sepI = argBest(inRange(t, c), i => wrap(shoP(i) - hipP(i)), (a, b) => a > b);
    vw(top(shot(sepI, 'Most separation (measured in 3D)', [Ln(P(sepI, T.s), P(sepI, H.s), 'Shoulders'), Ln(P(sepI, T.h), P(sepI, H.h), 'Hips', 'hip')]), [{ label: 'Shoulders', a: wrap(at(shoP, sepI, 1)) }, { label: 'Hips', a: wrap(at(hipP, sepI, 1)), col: 'hip' }]));
  }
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
  vw(shot(t, 'Trophy'), shot(c, 'Contact'));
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
    vw(shot(l, 'Touchdown', [Pt(P(l, lf.a), 'Lands')]));
    add('landpos', 'Landing into the court', r(landPos, 2), '× torso',
      !Number.isFinite(landPos) ? 'na' : landPos > 0 ? 'good' : 'work',
      landPos > 0 ? 'Lands inside, ahead of the starting position.' : 'Lands behind the starting position. Drive forward into the court.',
      'Finish', 'Landing foot ahead of the front toe at trophy. Needs a still camera.');
    if (frontToe) vw(shot(l, 'Touchdown (dashed line: front toe at the trophy)', [Ref(frontToe, 'v'), Pt(P(l, lf.a)), Gap({ x: frontToe.x, y: P(l, lf.a).y }, P(l, lf.a), `${r(landPos, 2)}× torso`)]));
  }

  const series = F.map((f, i) => f ? { i, knee: knee(i), wrist: (hip(i).y - P(i, H.w).y) / LL[i] } : null);
  return { view, L, dir, phases: { toss: tp, trophy: t, knee: kIdx, drop: d, contact: c, landing: l }, metrics: M, series, warnings, peaks, n, fps, slow };
}

// Estimate the slow-motion factor from the movement, for files that don't say how they were recorded.
// Two clues: (1) after contact the player falls under gravity, so the hips' downward acceleration (in torso
// lengths per frame², torso ≈ 0.5 m) tells how fast real time runs; (2) toss-up to contact takes roughly 0.55 s.
// Returns { slow: 1|2|4|8, gravity, rhythm, agree } (null fields when a clue isn't available).
export function estimateSlow(raw, opts) {
  const fps = opts.fps || 30, opts4 = { ...opts, slow: 4 };
  const r = analyze(raw, opts4);
  if (r.error || !r.phases) return { slow: null };
  const cam = (opts.cam || []).slice(); let lc = { x: 0, y: 0 };
  for (let i = 0; i < raw.length; i++) { if (cam[i]) lc = cam[i]; else cam[i] = lc; }
  const F = raw.map((f, i) => f ? f.map(q => ({ ...q, x: q.x + cam[i].x, y: q.y + cam[i].y })) : null);
  const hipY = i => F[i] ? (F[i][23].y + F[i][24].y) / 2 : NaN;
  const tor = median(F.map(f => f ? dist(mid(f[11], f[12]), mid(f[23], f[24])) : NaN));
  const { contact: c, landing: l, toss: tp, trophy: t } = r.phases;
  let gravity = null;
  // falling part of the flight: from the hips' highest point after contact down to touchdown
  const end = l >= 0 ? l : Math.min(raw.length - 1, c + 4 * fps);
  let apex = -1, best = Infinity;
  for (let i = c; i <= end; i++) if (Number.isFinite(hipY(i)) && hipY(i) < best) { best = hipY(i); apex = i; }
  if (apex >= 0 && end - apex >= 4) {
    // least-squares parabola y = a t² + b t + c over the fall
    const xs = [], ys = [];
    for (let i = apex; i <= end; i++) if (Number.isFinite(hipY(i))) { xs.push(i - apex); ys.push(hipY(i)); }
    if (xs.length >= 4) {
      const n = xs.length, S = k => xs.reduce((s, x) => s + x ** k, 0), Sy = k => xs.reduce((s, x, j) => s + x ** k * ys[j], 0);
      const M = [[S(4), S(3), S(2)], [S(3), S(2), S(1)], [S(2), S(1), n]], v = [Sy(2), Sy(1), Sy(0)];
      const det = m => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
      const D = det(M), Ma = [[v[0], M[0][1], M[0][2]], [v[1], M[1][1], M[1][2]], [v[2], M[2][1], M[2][2]]];
      const a = det(Ma) / D; // px per frame², positive = accelerating downwards
      if (a > 0 && tor > 0) { const g_frames = a * (0.5 / tor); gravity = Math.sqrt(9.81 / (g_frames * fps * fps)); }
    }
  }
  // rhythm: toss arm at its top to contact ≈ 0.55 s of real time
  const t1 = tp >= 0 ? tp : t;
  const rhythm = c > t1 ? (c - t1) / fps / 0.55 : null;
  const snap = x => x == null || !Number.isFinite(x) ? null : [1, 2, 4, 8].reduce((p, q) => Math.abs(Math.log(q / x)) < Math.abs(Math.log(p / x)) ? q : p);
  const sg = snap(gravity), sr = snap(rhythm);
  const slow = sg && sr ? (sg === sr ? sg : snap(Math.sqrt(gravity * rhythm))) : (sg || sr);
  return { slow, gravity: gravity && +gravity.toFixed(2), rhythm: rhythm && +rhythm.toFixed(2), agree: sg != null && sg === sr };
}
