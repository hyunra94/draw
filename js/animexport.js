// 애니메이션 내보내기: GIF (움직이는 그림) / PNG 연번 (ZIP 하나에 프레임마다 PNG)
import { makeCanvas } from './document.js';

const tick = () => new Promise((r) => setTimeout(r));

/** 프레임 하나를 흰 바탕 위에 합쳐서 (scale 배율) 캔버스로 */
function frameCanvas(doc, frame, scale, out) {
  const w = Math.max(1, Math.round(doc.width * scale));
  const h = Math.max(1, Math.round(doc.height * scale));
  if (!out || out.width !== w || out.height !== h) out = makeCanvas(w, h);
  const c = out.getContext('2d');
  c.globalCompositeOperation = 'source-over';
  c.globalAlpha = 1;
  c.fillStyle = '#ffffff';
  c.fillRect(0, 0, w, h);
  c.imageSmoothingQuality = 'high';
  c.drawImage(doc.flatten(frame), 0, 0, w, h);
  return out;
}

/** 프레임에 보이는 셀 조합 (같으면 같은 그림) */
function frameKey(doc, frame) {
  return doc.animFolders().map((f) => doc.celAt(f, frame)?.id ?? 0).join(',');
}

// ------------------------------------------------------------------ GIF

/** 색 줄이기 (median cut, 채널당 5비트 칸으로 모아서) → { palette: Uint8Array(768), index(r,g,b) } */
function quantize(data) {
  const N = 1 << 15;
  const count = new Uint32Array(N);
  const sr = new Float64Array(N), sg = new Float64Array(N), sb = new Float64Array(N);
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const k = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    count[k]++;
    sr[k] += r; sg[k] += g; sb[k] += b;
  }
  const keys = [];
  for (let k = 0; k < N; k++) if (count[k]) keys.push(k);
  const ch = (k, c) => (k >> (10 - c * 5)) & 31;

  let boxes = [keys];
  while (boxes.length < 256) {
    // 가장 넓게 퍼진 상자를 가장 넓은 채널에서 반으로
    let best = -1, bestRange = 0, bestCh = 0;
    boxes.forEach((box, bi) => {
      if (box.length < 2) return;
      for (let c = 0; c < 3; c++) {
        let lo = 31, hi = 0;
        for (const k of box) { const v = ch(k, c); if (v < lo) lo = v; if (v > hi) hi = v; }
        if (hi - lo > bestRange) { bestRange = hi - lo; best = bi; bestCh = c; }
      }
    });
    if (best < 0) break;
    const box = boxes[best].sort((a, b) => ch(a, bestCh) - ch(b, bestCh));
    let total = 0;
    for (const k of box) total += count[k];
    let acc = 0, cut = 1;
    for (let i = 0; i < box.length - 1; i++) {
      acc += count[box[i]];
      if (acc >= total / 2) { cut = i + 1; break; }
      cut = i + 1;
    }
    boxes.splice(best, 1, box.slice(0, cut), box.slice(cut));
  }

  const palette = new Uint8Array(768);
  const pal = [];
  boxes.forEach((box, i) => {
    let n = 0, r = 0, g = 0, b = 0;
    for (const k of box) { n += count[k]; r += sr[k]; g += sg[k]; b += sb[k]; }
    const c = n ? [Math.round(r / n), Math.round(g / n), Math.round(b / n)] : [0, 0, 0];
    pal.push(c);
    palette.set(c, i * 3);
  });

  // 칸마다 가장 가까운 팔레트 색 (쓰는 칸만, 한 번씩)
  const map = new Int16Array(N).fill(-1);
  const index = (r, g, b) => {
    const k = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let m = map[k];
    if (m >= 0) return m;
    const cr = sr[k] / count[k] || r, cg = sg[k] / count[k] || g, cb = sb[k] / count[k] || b;
    let bd = Infinity;
    for (let i = 0; i < pal.length; i++) {
      const p = pal[i];
      const d = (p[0] - cr) ** 2 * 0.3 + (p[1] - cg) ** 2 * 0.59 + (p[2] - cb) ** 2 * 0.11;
      if (d < bd) { bd = d; m = i; }
    }
    map[k] = m;
    return m;
  };
  return { palette, index };
}

/** GIF LZW 압축 → 255바이트씩 끊은 데이터 블록 */
function lzw(indices, out) {
  const minCode = 8;
  const clear = 1 << minCode, eoi = clear + 1;
  let size = minCode + 1, next = eoi + 1;
  let table = new Map();
  let cur = 0, bits = 0;
  let block = [];
  const flushBlock = () => { out.push(block.length, ...block); block = []; };
  const emit = (code) => {
    cur |= code << bits;
    bits += size;
    while (bits >= 8) {
      block.push(cur & 255);
      if (block.length === 255) flushBlock();
      cur >>>= 8;
      bits -= 8;
    }
  };
  out.push(minCode);
  emit(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    const code = table.get(key);
    if (code !== undefined) { prefix = code; continue; }
    emit(prefix);
    if (next === 4096) {
      emit(clear);
      table = new Map();
      size = minCode + 1;
      next = eoi + 1;
    } else {
      if (next >= 1 << size) size++;
      table.set(key, next++);
    }
    prefix = k;
  }
  emit(prefix);
  emit(eoi);
  if (bits > 0) { block.push(cur & 255); if (block.length === 255) flushBlock(); }
  if (block.length) flushBlock();
  out.push(0);
}

class Bytes {
  constructor() { this.parts = []; this.cur = []; this.len = 0; }
  push(...v) { for (const b of v) this.cur.push(b); if (this.cur.length > 65536) this.cut(); }
  u16(v) { this.push(v & 255, (v >> 8) & 255); }
  ascii(s) { for (let i = 0; i < s.length; i++) this.push(s.charCodeAt(i)); }
  bytes(u8) { this.cut(); this.parts.push(u8); }
  cut() { if (this.cur.length) { this.parts.push(Uint8Array.from(this.cur)); this.cur = []; } }
  result() {
    this.cut();
    const n = this.parts.reduce((t, p) => t + p.length, 0);
    const o = new Uint8Array(n);
    let at = 0;
    for (const p of this.parts) { o.set(p, at); at += p.length; }
    return o;
  }
}

/**
 * GIF 애니메이션. 같은 그림이 이어지는 프레임은 한 장으로 합침.
 * opts: { scale, onProgress(0~1) }
 */
export async function writeGif(doc, { scale = 1, onProgress } = {}) {
  const a = doc.anim;
  const n = doc.frameCount();
  const w = Math.max(1, Math.round(doc.width * scale));
  const h = Math.max(1, Math.round(doc.height * scale));
  // 프레임별 표시 시간(1/100초). 쌓이는 오차가 없도록 누적 시각에서 계산
  const at = (i) => Math.round((i * 100) / a.fps);
  const runs = [];
  for (let i = 0; i < n; i++) {
    const key = frameKey(doc, i);
    const last = runs[runs.length - 1];
    if (last && last.key === key) last.end = i + 1;
    else runs.push({ key, start: i, end: i + 1 });
  }

  const g = new Bytes();
  g.ascii('GIF89a');
  g.u16(w); g.u16(h);
  g.push(0, 0, 0); // 전체 팔레트 없음
  if (a.loop) {
    g.push(0x21, 0xff, 11); g.ascii('NETSCAPE2.0'); g.push(3, 1); g.u16(0); g.push(0);
  }
  let cv = null;
  for (let r = 0; r < runs.length; r++) {
    const run = runs[r];
    cv = frameCanvas(doc, run.start, scale, cv);
    const data = cv.getContext('2d').getImageData(0, 0, w, h).data;
    const { palette, index } = quantize(data);
    const idx = new Uint8Array(w * h);
    for (let i = 0, p = 0; p < idx.length; i += 4, p++) idx[p] = index(data[i], data[i + 1], data[i + 2]);
    const delay = Math.max(2, at(run.end) - at(run.start));
    g.push(0x21, 0xf9, 4, 0x04); g.u16(delay); g.push(0, 0); // 그래픽 제어: 그대로 두기, 표시 시간
    g.push(0x2c); g.u16(0); g.u16(0); g.u16(w); g.u16(h); g.push(0x87); // 이 프레임 팔레트 256색
    g.bytes(palette);
    const lz = [];
    lzw(idx, lz);
    g.bytes(Uint8Array.from(lz));
    onProgress?.((r + 1) / runs.length);
    await tick();
  }
  g.push(0x3b);
  return g.result();
}

// ------------------------------------------------------------------ ZIP (PNG 연번)

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(u8) {
  let c = 0xffffffff;
  for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** 압축 없이 묶는 ZIP. files: [{ name, data: Uint8Array }] */
export function makeZip(files) {
  const enc = new TextEncoder();
  const d = new Date();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const local = [], central = [];
  let offset = 0;
  const hdr = (size) => { const b = new Uint8Array(size); return [b, new DataView(b.buffer)]; };
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const [l, lv] = hdr(30);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true); lv.setUint16(10, time, true); lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true); lv.setUint32(18, f.data.length, true); lv.setUint32(22, f.data.length, true);
    lv.setUint16(26, name.length, true); lv.setUint16(28, 0, true);
    local.push(l, name, f.data);
    const [c, cv] = hdr(46);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true); cv.setUint16(12, time, true); cv.setUint16(14, date, true);
    cv.setUint32(16, crc, true); cv.setUint32(20, f.data.length, true); cv.setUint32(24, f.data.length, true);
    cv.setUint16(28, name.length, true); cv.setUint32(42, offset, true);
    central.push(c, name);
    offset += 30 + name.length + f.data.length;
  }
  const cdSize = central.reduce((t, p) => t + p.length, 0);
  const [e, ev] = hdr(22);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true);
  const parts = [...local, ...central, e];
  const out = new Uint8Array(parts.reduce((t, p) => t + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** 모든 프레임을 PNG 로 (이름_0001.png …) ZIP 하나에 */
export async function writePngZip(doc, { scale = 1, baseName = 'frame', onProgress } = {}) {
  const n = doc.frameCount();
  const files = [];
  let cv = null;
  for (let i = 0; i < n; i++) {
    cv = frameCanvas(doc, i, scale, cv);
    const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
    files.push({ name: `${baseName}_${String(i + 1).padStart(4, '0')}.png`, data: new Uint8Array(await blob.arrayBuffer()) });
    onProgress?.((i + 1) / n);
  }
  return makeZip(files);
}

// ------------------------------------------------------------------ 동영상 (MP4 / WebM)

const VIDEO_TYPES = {
  mp4: ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,opus', 'video/mp4'],
  webm: ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'],
};

/** 이 기기에서 만들 수 있는 동영상 형식: { mp4: mime|null, webm: mime|null } */
export function videoFormats() {
  const ok = (t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t);
  return { mp4: VIDEO_TYPES.mp4.find(ok) ?? null, webm: VIDEO_TYPES.webm.find(ok) ?? null };
}

/**
 * 동영상 만들기. 화면 녹화(MediaRecorder) 방식이라 애니메이션 길이만큼 시간이 걸림.
 * kind: 'mp4' | 'webm', sound: doc.sound (꺼져 있으면 무시), audio: { context, buffer } (풀어 둔 소리)
 */
export async function writeVideo(doc, { kind = 'mp4', scale = 1, audio = null, onProgress } = {}) {
  const mime = videoFormats()[kind];
  if (!mime) throw new Error(`이 기기에서는 ${kind.toUpperCase()} 동영상을 만들 수 없어요.`);
  const a = doc.anim;
  const n = doc.frameCount();
  const fps = a.fps;
  // 동영상 코덱은 가로·세로가 짝수여야 함
  const even = (v) => Math.max(2, Math.round(v / 2) * 2);
  const w = even(doc.width * scale), h = even(doc.height * scale);

  // 1) 프레임 그림을 미리 준비 (같은 그림은 한 번만)
  const frames = [];
  const cache = new Map();
  for (let i = 0; i < n; i++) {
    const key = frameKey(doc, i);
    let bmp = cache.get(key);
    if (!bmp) {
      const cv = frameCanvas(doc, i, 1);
      const out = makeCanvas(w, h);
      const c = out.getContext('2d');
      c.fillStyle = '#fff';
      c.fillRect(0, 0, w, h);
      c.imageSmoothingQuality = 'high';
      c.drawImage(cv, 0, 0, w, h);
      bmp = await createImageBitmap(out);
      cache.set(key, bmp);
    }
    frames.push(bmp);
    onProgress?.(0.2 * (i + 1) / n);
    if (i % 4 === 3) await tick();
  }

  // 2) 캔버스 + 소리를 녹화
  const cv = makeCanvas(w, h);
  const g = cv.getContext('2d');
  g.drawImage(frames[0], 0, 0);
  const stream = cv.captureStream(0);
  const track = stream.getVideoTracks()[0];
  let src = null, ac = null;
  if (audio?.buffer) {
    ac = new AudioContext();
    const dest = ac.createMediaStreamDestination();
    src = ac.createBufferSource();
    src.buffer = audio.buffer;
    const gain = ac.createGain();
    gain.gain.value = audio.volume ?? 1;
    src.connect(gain).connect(dest);
    stream.addTrack(dest.stream.getAudioTracks()[0]);
  }
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: Math.min(16e6, Math.max(2e6, w * h * fps * 0.15)), audioBitsPerSecond: 192000 });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise((res, rej) => {
    rec.onstop = res;
    rec.onerror = (e) => rej(e.error || new Error('녹화 오류'));
  });
  rec.start(250);
  const t0 = performance.now() + 30;
  if (src) {
    const delay = Math.max(0, audio.offset / fps);
    const dur = n / fps - delay;
    if (dur > 0) src.start(ac.currentTime + 0.03 + delay, 0, Math.min(dur, audio.buffer.duration));
  }
  const wait = (t) => new Promise((r) => setTimeout(r, Math.max(0, t - performance.now())));
  for (let i = 0; i < n; i++) {
    await wait(t0 + (i * 1000) / fps);
    if (i === 0 || frames[i] !== frames[i - 1]) g.drawImage(frames[i], 0, 0);
    track.requestFrame();
    if (i % 3 === 0) onProgress?.(0.2 + 0.8 * (i + 1) / n);
  }
  // 마지막 프레임이 제 길이만큼 보이게 기다렸다가 끝냄
  await wait(t0 + (n * 1000) / fps);
  g.drawImage(frames[n - 1], 0, 0);
  track.requestFrame();
  await wait(performance.now() + 60);
  rec.stop();
  await done;
  try { src?.stop(); } catch { /* 이미 끝남 */ }
  ac?.close();
  stream.getTracks().forEach((t) => t.stop());
  for (const b of cache.values()) b.close?.();
  onProgress?.(1);
  const blob = new Blob(chunks, { type: mime.split(';')[0] });
  return new Uint8Array(await blob.arrayBuffer());
}
