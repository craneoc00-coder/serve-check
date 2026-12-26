// Choosing the server among everyone the pose model found, and fixing whole-body left/right flips.
// allP: one entry per sampled frame, each an array of poses (33 points {x,y,v,wx?,wy?,wz?} in pixels).

const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const median = a => { const s = a.filter(Number.isFinite).sort((p, q) => p - q); return s.length ? s[s.length >> 1] : NaN; };
const hipOf = p => mid(p[23], p[24]);
const torsoOf = p => dist(mid(p[11], p[12]), hipOf(p));
const boxOf = p => { const xs = p.map(q => q.x), ys = p.map(q => q.y); return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }; };

// Link detections frame to frame into tracks (one track per person), by nearest hips
export function buildTracks(allP) {
  const tracks = [];
  for (let k = 0; k < allP.length; k++) {
    // the model can report the same person twice in a frame: keep one of any pair whose hips nearly coincide
    const poses = [];
    for (const p of allP[k] || []) { const T = torsoOf(p) || 1; if (!poses.some(q => dist(hipOf(q), hipOf(p)) < 0.5 * T)) poses.push(p); }
    const used = new Set();
    // candidate pairs (track, pose) sorted by distance, greedy matching
    const pairs = [];
    tracks.forEach((t, ti) => {
      if (k - t.last > 12) return; // lost for too long
      const lp = t.poses[t.last], h0 = hipOf(lp), T = torsoOf(lp) || 1;
      poses.forEach((p, pi) => { const d = dist(hipOf(p), h0) / T; if (d < 0.9 * Math.min(4, k - t.last + 1)) pairs.push([d, ti, pi]); });
    });
    pairs.sort((a, b) => a[0] - b[0]);
    const tUsed = new Set();
    for (const [, ti, pi] of pairs) { if (tUsed.has(ti) || used.has(pi)) continue; tUsed.add(ti); used.add(pi); tracks[ti].poses[k] = poses[pi]; tracks[ti].last = k; }
    poses.forEach((p, pi) => { if (!used.has(pi)) { const t = { poses: [], first: k, last: k }; t.poses[k] = p; tracks.push(t); } });
  }
  return mergeTracks(tracks);
}

// Join pieces of the same person that the linking split apart (fast swing, a few missed frames):
// a piece that starts after another ends, close to where the other was last seen.
function mergeTracks(tracks) {
  let merged = true;
  while (merged) {
    merged = false;
    tracks.sort((a, b) => a.first - b.first);
    outer: for (let i = 0; i < tracks.length; i++) for (let j = 0; j < tracks.length; j++) {
      const A = tracks[i], B = tracks[j];
      if (i === j || B.first <= A.last) continue;
      const gap = B.first - A.last; if (gap > 45) continue;
      const pa = A.poses[A.last], pb = B.poses[B.first], T = Math.max(torsoOf(pa), torsoOf(pb)) || 1;
      const sizeOk = Math.abs(torsoOf(pa) - torsoOf(pb)) < 0.5 * T;
      if (sizeOk && dist(hipOf(pa), hipOf(pb)) < T * Math.min(3, 0.8 + gap * 0.15)) {
        // only if no third track is a better continuation sitting in between
        for (const k of Object.keys(B.poses)) A.poses[k] = B.poses[k];
        A.last = B.last; tracks.splice(j, 1); merged = true; break outer;
      }
    }
  }
  return tracks;
}

// How much a track looks like the server: present a lot, big in frame, and a serve-like action
// (a hand well above the head, and the arms moving a lot)
function scoreTrack(t, n) {
  const ks = Object.keys(t.poses).map(Number);
  const cover = ks.length / n;
  const sizes = ks.map(k => { const b = boxOf(t.poses[k]); return b.y1 - b.y0; });
  const size = median(sizes);
  let reach = 0;
  for (const k of ks) { const p = t.poses[k], T = torsoOf(p) || 1; reach = Math.max(reach, (p[0].y - Math.min(p[15].y, p[16].y)) / T); }
  const serveLike = Math.max(0, Math.min(1.5, reach)); // hand ~1 torso above the nose = clearly overhead
  return { cover, size, serveLike, ks };
}

// Returns { frames, ambiguous, candidates }. frames[k] = the chosen person's pose or null.
// choose: optional index into candidates to force a choice (after the user taps).
export function selectServer(allP, choose = null, opts = {}) {
  const n = allP.length;
  const tracks = buildTracks(allP).filter(t => Object.keys(t.poses).length >= Math.max(5, n * 0.05));
  if (!tracks.length) return { frames: new Array(n).fill(null), ambiguous: false, candidates: [] };
  const maxSize = Math.max(...tracks.map(t => median(Object.keys(t.poses).map(k => { const b = boxOf(t.poses[k]); return b.y1 - b.y0; }))));
  const cands = tracks.map(t => {
    const s = scoreTrack(t, n);
    const score = Math.min(1, s.cover * 1.5) * (s.size / maxSize) * (0.35 + s.serveLike);
    // a frame where this person is clearly visible, to show if we must ask
    const kShow = s.ks[s.ks.length >> 1];
    return { t, score, cover: +s.cover.toFixed(2), serveLike: +s.serveLike.toFixed(2), kShow, box: boxOf(t.poses[kShow]) };
  }).sort((a, b) => b.score - a.score);
  // Ambiguous: a second person scores close to the best and also does a serve-like action
  const ambiguous = cands.length > 1 && cands[1].score > 0.75 * cands[0].score && cands[1].serveLike > 0.6;
  const pickC = choose != null && cands[choose] ? cands[choose] : cands[0];
  const frames = new Array(n).fill(null);
  for (const k of Object.keys(pickC.t.poses)) frames[k] = pickC.t.poses[k];
  return { frames: opts.view && opts.view !== 'side' ? fixFlips(frames) : frames, ambiguous: choose == null && ambiguous, candidates: cands.map(({ t, ...c }) => c), chosen: choose ?? 0 };
}

// The model sometimes labels the whole body mirrored (left ↔ right), mostly when the player faces the camera.
// Shoulders and hips move slowly, so if swapping all left/right labels matches the previous frame much better, swap.
const LR = [[1, 4], [2, 5], [3, 6], [7, 8], [9, 10], [11, 12], [13, 14], [15, 16], [17, 18], [19, 20], [21, 22], [23, 24], [25, 26], [27, 28], [29, 30], [31, 32]];
export function fixFlips(frames) {
  let prev = null;
  return frames.map(f => {
    if (!f) return f;
    let g = f;
    if (prev) {
      const keep = dist(f[11], prev[11]) + dist(f[12], prev[12]) + dist(f[23], prev[23]) + dist(f[24], prev[24]);
      const swap = dist(f[11], prev[12]) + dist(f[12], prev[11]) + dist(f[23], prev[24]) + dist(f[24], prev[23]);
      const T = torsoOf(f) || 1, wide = q => dist(q[11], q[12]) > 0.5 * T; // only when the shoulders are clearly apart
      if (wide(f) && wide(prev) && swap < 0.5 * keep && keep > 0.15 * T) {
        g = f.slice();
        for (const [a, b] of LR) { g[a] = f[b]; g[b] = f[a]; }
      }
    }
    prev = g; return g;
  });
}
