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
