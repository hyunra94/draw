// 소리: 애니메이션에 소리 파일 하나를 붙여 재생에 맞춰 듣고, 동영상에 함께 담기
// doc.sound = { name, mime, bytes: Uint8Array, offset: 시작 프레임, volume: 0~1, muted }

let ctx = null;
const buffers = new WeakMap(); // sound → Promise<AudioBuffer>
const peaksCache = new WeakMap(); // sound → Float32Array (작은 칸마다 최대 크기)
let playing = null; // { src, gain }

export function audioContext() {
  if (!ctx) ctx = new AudioContext();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

export function makeSound(name, mime, bytes) {
  return { name, mime: mime || 'audio/mpeg', bytes, offset: 0, volume: 1, muted: false };
}

/** 소리 파일을 풀어 AudioBuffer 로 (한 번만) */
export function decodeSound(sound) {
  let p = buffers.get(sound);
  if (!p) {
    // decodeAudioData 는 넘긴 ArrayBuffer 를 비워 버리므로 복사본을 넘김
    p = audioContext().decodeAudioData(sound.bytes.slice().buffer);
    buffers.set(sound, p);
    p.catch(() => buffers.delete(sound));
  }
  return p;
}

/** 이미 풀어 둔 버퍼 (없으면 null, 풀기 시작만 함) */
const ready = new WeakMap();
export function bufferNow(sound) {
  if (!sound) return null;
  const b = ready.get(sound);
  if (b) return b;
  decodeSound(sound).then((buf) => ready.set(sound, buf), () => {});
  return null;
}

/** 파형: count 칸으로 나눈 칸마다 최대 크기(0~1) */
export function soundPeaks(sound, buf, count) {
  const cached = peaksCache.get(sound);
  if (cached && cached.length === count) return cached;
  const out = new Float32Array(count);
  const chs = [];
  for (let c = 0; c < buf.numberOfChannels; c++) chs.push(buf.getChannelData(c));
  const n = buf.length;
  for (let i = 0; i < count; i++) {
    const a = Math.floor((i * n) / count), b = Math.max(a + 1, Math.floor(((i + 1) * n) / count));
    const step = Math.max(1, Math.floor((b - a) / 200)); // 칸마다 최대 200개만 살펴봄
    let m = 0;
    for (const d of chs) for (let j = a; j < b; j += step) { const v = Math.abs(d[j]); if (v > m) m = v; }
    out[i] = Math.min(1, m);
  }
  peaksCache.set(sound, out);
  return out;
}

/**
 * 재생: 애니메이션의 frame 프레임부터 (fps 기준). untilFrame 이 있으면 거기서 멈춤.
 * 소리가 아직 풀리지 않았으면 조용히 건너뜀.
 */
export function playSound(sound, frame, fps, untilFrame = Infinity) {
  stopSound();
  if (!sound || sound.muted) return;
  const buf = ready.get(sound);
  if (!buf) { bufferNow(sound); return; }
  const ac = audioContext();
  const t = (frame - sound.offset) / fps; // 소리 안에서의 위치(초). 음수면 그만큼 기다렸다가 시작
  const end = (untilFrame - sound.offset) / fps;
  if (t >= buf.duration || end <= 0) return;
  const src = ac.createBufferSource();
  src.buffer = buf;
  const gain = ac.createGain();
  gain.gain.value = sound.volume ?? 1;
  src.connect(gain).connect(ac.destination);
  const when = ac.currentTime + Math.max(0, -t);
  const from = Math.max(0, t);
  const dur = Math.min(buf.duration, end) - from;
  if (dur <= 0) return;
  src.start(when, from, dur);
  playing = { src, gain };
}

export function stopSound() {
  if (!playing) return;
  try { playing.src.stop(); } catch { /* 이미 끝남 */ }
  playing.src.disconnect();
  playing = null;
}

/** 소리 길이(프레임 수, 올림). 아직 모르면 0 */
export function soundFrames(sound, fps) {
  const buf = sound && ready.get(sound);
  return buf ? Math.ceil(buf.duration * fps) : 0;
}

// ------------------------------------------------------------------ 저장용 변환

export function bytesToBase64(bytes) {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(s);
}

export function base64ToBytes(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** 파일에 넣을 모양 */
export function soundToJSON(sound) {
  if (!sound) return undefined;
  return { name: sound.name, mime: sound.mime, offset: sound.offset, volume: sound.volume, muted: !!sound.muted, data: bytesToBase64(sound.bytes) };
}

export function soundFromJSON(s) {
  if (!s || typeof s.data !== 'string') return null;
  const snd = makeSound(String(s.name || '소리'), s.mime, base64ToBytes(s.data));
  snd.offset = Math.max(0, s.offset | 0);
  snd.volume = Math.max(0, Math.min(1, s.volume ?? 1));
  snd.muted = !!s.muted;
  return snd;
}

/** 자동 저장(IndexedDB)용: 바이트 그대로 */
export function soundToRecord(sound) {
  if (!sound) return undefined;
  return { name: sound.name, mime: sound.mime, offset: sound.offset, volume: sound.volume, muted: !!sound.muted, bytes: sound.bytes };
}

export function soundFromRecord(r) {
  if (!r || !r.bytes) return null;
  const snd = makeSound(r.name, r.mime, new Uint8Array(r.bytes));
  snd.offset = Math.max(0, r.offset | 0);
  snd.volume = r.volume ?? 1;
  snd.muted = !!r.muted;
  return snd;
}
