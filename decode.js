// Reads the frames of an MP4/MOV in order using the phone's video decoder (WebCodecs).
// Much faster than jumping the <video> player to each frame, which can mean re-decoding
// several seconds of video per frame when a clip has few keyframes.

export const canDecode = () => typeof VideoDecoder === 'function' && typeof EncodedVideoChunk === 'function';

let mp4boxP = null;
function loadMp4box() {
  if (window.MP4Box) return Promise.resolve();
  return mp4boxP ||= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/mp4box@0.5.4/dist/mp4box.all.min.js';
    s.onload = res; s.onerror = () => { mp4boxP = null; rej(new Error('Could not download the video reader')); };
    document.head.appendChild(s);
  });
}

// Codec setup bytes (avcC / hvcC …) the decoder needs
function descriptionOf(file, track) {
  const trak = file.getTrackById(track.id);
  for (const e of trak.mdia.minf.stbl.stsd.entries) {
    const box = e.avcC || e.hvcC || e.vpcC || e.av1C;
    if (box) { const s = new DataStream(undefined, 0, DataStream.BIG_ENDIAN); box.write(s); return new Uint8Array(s.buffer, 8); }
  }
  return undefined;
}
const rotationOf = track => {
  const m = track.matrix; if (!m) return 0;
  const deg = Math.round(Math.atan2(m[1], m[0]) * 180 / Math.PI);
  return ((deg % 360) + 360) % 360;
};

// Calls onFrame(canvas, k) for sample k = 0..n-1 at times start + k/fps (nearest real frame).
// The canvas holds the frame upright, scaled so its long side is at most maxSide.
export async function decodeFrames(buf, { start, end, fps, n, maxSide = 960, onFrame, shouldStop, log = () => {} }) {
  await loadMp4box();
  const file = MP4Box.createFile();
  let info = null, err = null; const samples = [];
  file.onError = e => { err = e; };
  file.onReady = i => { info = i; const t = i.videoTracks[0]; if (t) { file.setExtractionOptions(t.id, null, { nbSamples: 1e9 }); file.start(); } };
  file.onSamples = (id, u, s) => { for (const x of s) samples.push(x); };
  const b = buf.slice(0); b.fileStart = 0; file.appendBuffer(b); file.flush();
  if (err || !info) throw new Error('Video reader could not open this file' + (err ? ': ' + err : ''));
  const track = info.videoTracks[0];
  if (!track || !samples.length) throw new Error('No video track found');

  const rot = rotationOf(track), W0 = track.video.width, H0 = track.video.height;
  const config = { codec: track.codec, codedWidth: W0, codedHeight: H0, description: descriptionOf(file, track), optimizeForLatency: true };
  const sup = await VideoDecoder.isConfigSupported(config).catch(() => ({ supported: false }));
  if (!sup.supported) throw new Error(`This phone can’t decode ${track.codec}`);
  log(`decoder: ${track.codec} ${W0}×${H0}${rot ? `, rotated ${rot}°` : ''}, ${samples.length} frames`);

  const upW = rot % 180 ? H0 : W0, upH = rot % 180 ? W0 : H0, sc = Math.min(1, maxSide / Math.max(upW, upH));
  const cv = document.createElement('canvas'); cv.width = Math.round(upW * sc); cv.height = Math.round(upH * sc);
  const ctx = cv.getContext('2d');
  const draw = f => {
    const w = f.displayWidth * sc, h = f.displayHeight * sc;
    ctx.save();
    if (rot === 90) { ctx.translate(cv.width, 0); ctx.rotate(Math.PI / 2); }
    else if (rot === 180) { ctx.translate(cv.width, cv.height); ctx.rotate(Math.PI); }
    else if (rot === 270) { ctx.translate(0, cv.height); ctx.rotate(-Math.PI / 2); }
    ctx.drawImage(f, 0, 0, w, h); ctx.restore();
  };

  let lastK = -1, decErr = null;
  const dec = new VideoDecoder({
    output: f => {
      try {
        const t = f.timestamp / 1e6, k = Math.round((t - start) * fps);
        if (k > lastK && k >= 0 && k < n && !decErr) { lastK = k; draw(f); onFrame(cv, k); }
      } catch (e) { decErr = e; } finally { f.close(); }
    },
    error: e => { decErr = e; }
  });
  dec.configure(config);

  const secs = s => s / track.timescale;
  let first = 0;
  for (let i = 0; i < samples.length; i++) if (samples[i].is_sync && secs(samples[i].cts) <= start) first = i;
  for (let i = first; i < samples.length; i++) {
    const s = samples[i];
    if (secs(s.dts) > end + 0.5 || decErr || shouldStop()) break;
    dec.decode(new EncodedVideoChunk({ type: s.is_sync ? 'key' : 'delta', timestamp: 1e6 * secs(s.cts), duration: 1e6 * secs(s.duration), data: s.data }));
    while (dec.decodeQueueSize > 3 && !decErr) await new Promise(r => setTimeout(r, 4));
    if (i % 4 === 0) await new Promise(r => setTimeout(r, 0)); // let the screen update
  }
  if (!decErr && dec.state === 'configured') await dec.flush().catch(e => { decErr = e; });
  try { dec.close(); } catch (e) {}
  if (decErr) throw decErr;
  return { width: upW, height: upH };
}

// Reads what the phone recorded: playback frame rate, and (when the phone wrote it) the capture
// frame rate of a slow-motion clip. Android writes "com.android.capture.fps" (e.g. 240 for a 1/8× clip
// that plays back at 30). Returns { playFps, captureFps, slow } — fields are null when unknown.
export function videoInfo(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(buf), n = u8.length;
  const str = (o, len) => String.fromCharCode(...u8.subarray(o, o + len));
  // walk boxes; descend into containers that can hold what we need
  const CONT = { moov: 8, trak: 8, mdia: 8, minf: 8, stbl: 8, udta: 8, meta: 8 };
  let keys = null, ilst = null, stts = [], mdhd = [];
  const walk = (start, end, depth) => {
    let o = start;
    while (o + 8 <= end && depth < 8) {
      let size = dv.getUint32(o); const type = str(o + 4, 4); let hdr = 8;
      if (size === 1 && o + 16 <= end) { size = Number(dv.getBigUint64(o + 8)); hdr = 16; } else if (size === 0) size = end - o;
      if (size < hdr || o + size > end) break;
      if (type === 'keys') keys = [o + hdr, o + size];
      else if (type === 'ilst') ilst = [o + hdr, o + size];
      else if (type === 'stts') stts.push(o + hdr);
      else if (type === 'mdhd') mdhd.push(o + hdr);
      if (type in CONT) {
        // 'meta' may be a full box (4 bytes version/flags) or not; detect by checking the next child's type
        let s = o + hdr;
        if (type === 'meta' && !/^[a-z]{4}$/i.test(str(s + 4, 4))) s += 4;
        walk(s, o + size, depth + 1);
      }
      o += size;
    }
  };
  try { walk(0, n, 0); } catch (e) {}
  let captureFps = null;
  try {
    if (keys && ilst) {
      const names = []; let o = keys[0] + 8; const cnt = dv.getUint32(keys[0] + 4);
      for (let i = 0; i < cnt && o + 8 <= keys[1]; i++) { const ks = dv.getUint32(o); names.push(str(o + 8, ks - 8)); o += ks; }
      const want = names.findIndex(k => /capture\.fps|capturefps|framerate/i.test(k)) + 1;
      if (want > 0) {
        let p = ilst[0];
        while (p + 8 <= ilst[1]) {
          const sz = dv.getUint32(p), idx = dv.getUint32(p + 4);
          if (idx === want) {
            const d = p + 8, dtype = dv.getUint32(d + 8) & 0xffffff, val = d + 16; // 'data' box: size, 'data', type, locale, value
            captureFps = dtype === 23 ? dv.getFloat32(val) : dtype === 24 ? dv.getFloat64(val) : parseFloat(str(val, sz - 24));
            break;
          }
          if (sz < 8) break; p += sz;
        }
      }
    }
  } catch (e) {}
  // playback frame rate of the first video-like track: sample count / duration from stts + mdhd
  let playFps = null;
  try {
    for (let k = 0; k < stts.length && k < mdhd.length; k++) {
      const m = mdhd[k], ver = u8[m], timescale = dv.getUint32(m + (ver === 1 ? 20 : 12));
      const s = stts[k], cnt = dv.getUint32(s + 4); let frames = 0, dur = 0;
      for (let i = 0; i < cnt; i++) { const c = dv.getUint32(s + 8 + i * 8), d = dv.getUint32(s + 12 + i * 8); frames += c; dur += c * d; }
      const f = frames / (dur / timescale);
      if (f > 5 && f < 1000 && frames > 10) { playFps = f; break; } // audio tracks have huge "frame" rates; skip them
    }
  } catch (e) {}
  let slow = null;
  if (captureFps && playFps) { const r = captureFps / playFps; slow = [1, 2, 4, 8, 16].reduce((a, b) => Math.abs(b - r) < Math.abs(a - r) ? b : a); }
  return { playFps: playFps ? +playFps.toFixed(2) : null, captureFps: captureFps ? Math.round(captureFps) : null, slow };
}
