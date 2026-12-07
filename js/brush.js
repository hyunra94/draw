// 브러시 엔진: 필압, 손떨림 보정, 브러시 끝(dab) 찍기
import { makeCanvas } from './document.js';

// 모든 브러시가 갖는 기본값 (새 설정이 생겨도 예전 브러시가 깨지지 않게)
export const BRUSH_BASE = {
  size: 10, opacity: 1, flow: 1, hardness: 1, spacing: 0.06, minSize: 0.5,
  pressureSize: true, pressureOpacity: false, stabilizer: 4, grain: 0,
  mix: 0, // 색 혼합: 닿은 곳의 색을 얼마나 묻혀 오는지
  paint: 1, // 물감 양: 매번 새 물감을 얼마나 보충하는지 (0 = 손가락으로 문지르기)
  mixAll: false, // 아래 레이어들의 색까지 섞기
  texture: 'none', textureStrength: 0.6, textureScale: 1,
  tip: 'round', // 브러시 끝 모양: 'round' 또는 불러온 이미지 id
  tipAngle: 0, // 끝 모양 기본 각도 (도)
  tipFollow: false, // 그리는 방향을 따라 돌리기
  tipJitter: 0, // 각도 흔들림 (0~1 → 0~180°)
};

const preset = (key, p) => ({ ...BRUSH_BASE, key, ...p });

export const BRUSH_PRESETS = [
  preset('pen', { name: '펜', size: 6, spacing: 0.05, minSize: 0.35, stabilizer: 8 }),
  preset('pencil', { name: '연필', size: 5, flow: 0.85, hardness: 0.7, spacing: 0.08, minSize: 0.5,
    pressureOpacity: true, stabilizer: 4, grain: 0.15, texture: 'paper', textureStrength: 0.55 }),
  preset('marker', { name: '마커', size: 16, opacity: 0.6, hardness: 0.95, minSize: 1,
    pressureSize: false, stabilizer: 10 }),
  preset('watercolor', { name: '수채', size: 36, opacity: 0.7, flow: 0.25, hardness: 0.35, minSize: 0.6,
    pressureOpacity: true, stabilizer: 10, grain: 0.05, mix: 0.45, paint: 0.6, mixAll: true,
    texture: 'paper', textureStrength: 0.35 }),
  preset('oil', { name: '유화', size: 24, flow: 0.9, hardness: 0.8, spacing: 0.05, minSize: 0.5,
    stabilizer: 6, mix: 0.4, paint: 0.8, mixAll: true, texture: 'canvas', textureStrength: 0.3 }),
  preset('blender', { name: '섞기', size: 30, flow: 0.6, hardness: 0.4, spacing: 0.05, minSize: 0.8,
    pressureOpacity: true, stabilizer: 4, mix: 0.85, paint: 0 }),
  preset('chalk', { name: '분필', size: 14, hardness: 0.85, spacing: 0.06, minSize: 0.6,
    pressureOpacity: true, stabilizer: 3, texture: 'rough', textureStrength: 0.8 }),
  preset('airbrush', { name: '에어브러시', size: 90, flow: 0.06, hardness: 0, spacing: 0.05, minSize: 1,
    pressureSize: false, pressureOpacity: true, stabilizer: 0 }),
];

export const ERASER_PRESETS = [
  preset('hardEraser', { name: '딱딱한 지우개', size: 20, spacing: 0.06, stabilizer: 0 }),
  preset('softEraser', { name: '부드러운 지우개', size: 60, flow: 0.2, hardness: 0.1, spacing: 0.05, minSize: 1,
    pressureSize: false, pressureOpacity: true, stabilizer: 0 }),
];

/**
 * 저장돼 있던 브러시 목록 + 기본 브러시 합치기.
 * - 기본 브러시(key 있음): 기본값 위에 저장된 값
 * - 직접 만든 브러시: 공통 기본값 위에 저장된 값
 * - 새로 추가된 기본 브러시는 목록 끝에 붙임
 */
export function mergeBrushList(defaults, savedList) {
  if (!Array.isArray(savedList) || !savedList.length) return defaults.map((d) => ({ ...d }));
  const out = [];
  for (const s of savedList) {
    if (!s || typeof s !== 'object') continue;
    let key = s.key;
    // 예전 형식(key 없음): 이름이 같은 기본 브러시로 연결
    if (!key && !s.custom) key = defaults.find((d) => d.name === s.name)?.key;
    if (key) {
      const d = defaults.find((x) => x.key === key);
      if (!d || out.some((o) => o.key === key)) continue;
      out.push({ ...d, ...s, key });
    } else {
      out.push({ ...BRUSH_BASE, ...s, custom: true });
    }
  }
  for (const d of defaults) if (!out.some((o) => o.key === d.key)) out.push({ ...d });
  return out;
}

// ---------- 불러온 브러시 끝 모양 (이미지)
// id → { url: PNG data URL(검정 + 알파), mask: 128px 캔버스 }
const TIP_SIZE = 128;
const tipStore = new Map();

/** 등록된 끝 모양 목록 */
export function tipList() {
  return [...tipStore.entries()].map(([id, t]) => ({ id, url: t.url, mask: t.mask }));
}
export function getTip(id) {
  return tipStore.get(id)?.mask ?? null;
}
export function tipUrl(id) {
  return tipStore.get(id)?.url ?? null;
}

/** 저장해 둔 끝 모양(data URL)을 다시 등록 */
export async function registerTip(id, url) {
  if (tipStore.has(id)) return id;
  const img = await loadImg(url);
  const mask = makeCanvas(TIP_SIZE, TIP_SIZE);
  mask.getContext('2d').drawImage(img, 0, 0, TIP_SIZE, TIP_SIZE);
  tipStore.set(id, { url, mask });
  return id;
}

export function removeTip(id) {
  tipStore.delete(id);
  for (const k of spriteCache.keys()) if (k.startsWith(id + '|')) spriteCache.delete(k);
}

function loadImg(url) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('그림을 읽을 수 없습니다.'));
    img.src = url;
  });
}

/**
 * 아무 그림이나 브러시 끝 모양으로 바꾸기.
 * - 투명한 부분이 있는 그림: 알파를 그대로 모양으로
 * - 투명한 곳이 없는 그림(흰 바탕 등): 어두운 곳일수록 진하게
 * 가로세로 비율을 지키며 128px 정사각형 가운데에 놓는다.
 */
export async function makeTipFromImage(url) {
  const img = await loadImg(url);
  const w = img.naturalWidth, h = img.naturalHeight;
  if (!w || !h) throw new Error('빈 그림입니다.');
  const k = TIP_SIZE / Math.max(w, h);
  const dw = Math.max(1, Math.round(w * k)), dh = Math.max(1, Math.round(h * k));
  const cv = makeCanvas(TIP_SIZE, TIP_SIZE);
  const c = cv.getContext('2d', { willReadFrequently: true });
  c.drawImage(img, (TIP_SIZE - dw) / 2, (TIP_SIZE - dh) / 2, dw, dh);
  const id = c.getImageData(0, 0, TIP_SIZE, TIP_SIZE);
  const d = id.data;
  // 그림 영역 안에 투명한 픽셀이 충분히 있는지
  let clear = 0, total = 0;
  const x0 = (TIP_SIZE - dw) >> 1, y0 = (TIP_SIZE - dh) >> 1;
  for (let y = y0; y < y0 + dh; y++) for (let x = x0; x < x0 + dw; x++) {
    total++;
    if (d[(y * TIP_SIZE + x) * 4 + 3] < 200) clear++;
  }
  const useAlpha = clear > total * 0.05;
  let maxA = 0;
  for (let i = 0; i < d.length; i += 4) {
    const lum = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;
    const a = useAlpha ? d[i + 3] / 255 : (1 - lum) * (d[i + 3] / 255);
    d[i] = d[i + 1] = d[i + 2] = 0;
    d[i + 3] = Math.round(a * 255);
    if (d[i + 3] > maxA) maxA = d[i + 3];
  }
  if (maxA < 8) throw new Error('모양이 보이지 않아요. 흰 바탕에 어두운 그림이나 투명한 PNG를 써 주세요.');
  // 가장 진한 곳이 꽉 차게 (흐린 그림도 쓸 수 있게)
  if (maxA < 255) for (let i = 3; i < d.length; i += 4) d[i] = Math.round((d[i] * 255) / maxA);
  c.putImageData(id, 0, 0);
  return cv.toDataURL('image/png');
}

/** 같은 그림이면 같은 id (짧은 해시) */
export function tipIdFor(url) {
  let h1 = 0x811c9dc5, h2 = 0;
  for (let i = 0; i < url.length; i++) {
    const c = url.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = (h2 * 31 + c) | 0;
  }
  return 'tip_' + (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}

/** 끝 모양에 색을 입힌 것 (색별 캐시) */
function tipSprite(id, color) {
  const key = id + '|' + color;
  let s = spriteCache.get(key);
  if (s) return s;
  const mask = getTip(id);
  if (!mask) return null;
  s = makeCanvas(TIP_SIZE, TIP_SIZE);
  const ctx = s.getContext('2d');
  ctx.drawImage(mask, 0, 0);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, TIP_SIZE, TIP_SIZE);
  if (spriteCache.size > 40) spriteCache.clear();
  spriteCache.set(key, s);
  return s;
}

// 부드러운 브러시 끝 이미지 캐시 (경도+색 별)
const spriteCache = new Map();
const SPRITE_R = 64;

function getSprite(hardness, color) {
  const key = `${hardness.toFixed(2)}|${color}`;
  let s = spriteCache.get(key);
  if (s) return s;
  s = makeCanvas(SPRITE_R * 2, SPRITE_R * 2);
  const ctx = s.getContext('2d');
  const g = ctx.createRadialGradient(SPRITE_R, SPRITE_R, 0, SPRITE_R, SPRITE_R, SPRITE_R);
  const [r, gr, b] = hexToRgb(color);
  const inner = Math.min(0.98, hardness);
  g.addColorStop(0, `rgba(${r},${gr},${b},1)`);
  g.addColorStop(inner, `rgba(${r},${gr},${b},1)`);
  // 부드러운 감쇠 (가우시안 비슷하게 단계 추가)
  for (let i = 1; i <= 4; i++) {
    const t = i / 5;
    const pos = inner + (1 - inner) * t;
    const a = Math.pow(1 - t, 2);
    g.addColorStop(pos, `rgba(${r},${gr},${b},${a})`);
  }
  g.addColorStop(1, `rgba(${r},${gr},${b},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, SPRITE_R * 2, SPRITE_R * 2);
  if (spriteCache.size > 40) spriteCache.clear();
  spriteCache.set(key, s);
  return s;
}

// 색 혼합용: 브러시 끝 모양(검정)에 색을 입히는 작은 캔버스
let tintCanvas = null;
function tinted(sprite, r, g, b) {
  if (!tintCanvas) tintCanvas = makeCanvas(SPRITE_R * 2, SPRITE_R * 2);
  const t = tintCanvas.getContext('2d');
  t.globalCompositeOperation = 'copy';
  t.drawImage(sprite, 0, 0);
  t.globalCompositeOperation = 'source-in';
  t.fillStyle = `rgb(${r},${g},${b})`;
  t.fillRect(0, 0, SPRITE_R * 2, SPRITE_R * 2);
  t.globalCompositeOperation = 'source-over';
  return tintCanvas;
}

/**
 * 색 혼합 브러시가 '밑에 있는 색'을 읽어 오는 곳.
 * 획을 시작할 때의 그림을 64px 조각 단위로 필요할 때만 읽어 둔다.
 */
export class Sampler {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = canvas.width;
    this.h = canvas.height;
    this.tiles = new Map();
  }

  tile(tx, ty) {
    const key = tx + ',' + ty;
    let t = this.tiles.get(key);
    if (!t) {
      const x = tx * 64, y = ty * 64;
      const w = Math.min(64, this.w - x), h = Math.min(64, this.h - y);
      t = { w, data: this.ctx.getImageData(x, y, w, h).data };
      this.tiles.set(key, t);
    }
    return t;
  }

  /** (x,y) 주변 반지름 r 의 평균 색 → 미리 곱한 RGBA (0~1) */
  sample(x, y, r) {
    const d = Math.max(0.5, r * 0.5);
    let pr = 0, pg = 0, pb = 0, pa = 0, n = 0;
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const px = Math.round(x + i * d), py = Math.round(y + j * d);
        n++;
        if (px < 0 || py < 0 || px >= this.w || py >= this.h) continue;
        const t = this.tile(px >> 6, py >> 6);
        const k = ((py & 63) * t.w + (px & 63)) * 4;
        const a = t.data[k + 3] / 255;
        pr += (t.data[k] / 255) * a;
        pg += (t.data[k + 1] / 255) * a;
        pb += (t.data[k + 2] / 255) * a;
        pa += a;
      }
    }
    return [pr / n, pg / n, pb / n, pa / n];
  }
}

export function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 도형의 외곽 점 목록 만들기.
 * kind: line | rect | ellipse, a/b: 드래그 시작/끝 (문서 좌표), taper: 선 양끝을 가늘게
 */
export function shapeOutline(kind, a, b, { taper = false } = {}) {
  if (kind === 'line') {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.max(2, Math.min(200, Math.ceil(len / 4)));
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const p = taper ? Math.max(0.05, Math.min(1, t / 0.2, (1 - t) / 0.2)) : 1;
      pts.push([a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, p]);
    }
    return { outline: pts, closed: false };
  }
  const x0 = Math.min(a.x, b.x), y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
  if (kind === 'rect') {
    return { outline: [[x0, y0, 1], [x1, y0, 1], [x1, y1, 1], [x0, y1, 1]], closed: true };
  }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) / 2, ry = (y1 - y0) / 2;
  const n = Math.max(24, Math.min(360, Math.ceil((Math.PI * (rx + ry)) / 4)));
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    pts.push([cx + Math.cos(t) * rx, cy + Math.sin(t) * ry, 1]);
  }
  return { outline: pts, closed: true };
}

/** 점 (px,py) 와 기록된 획(흔적)이 반지름 r 안에서 닿는지 */
export function traceHits(rec, px, py, r) {
  const b = rec.bounds || (rec.bounds = traceBounds(rec.trace));
  if (px < b.x0 - r || px > b.x1 + r || py < b.y0 - r || py > b.y1 + r) return false;
  if (rec.shape?.fill && rec.shape.closed && inPolygon(rec.shape.outline, px, py)) return true;
  const tr = rec.trace;
  for (let i = 0; i < tr.length; i++) {
    const [x, y, w] = tr[i];
    const rr = r + w;
    if ((x - px) ** 2 + (y - py) ** 2 <= rr * rr) return true;
    if (i > 0 && !tr[i][4]) {
      // 흔적 점 사이 선분까지의 거리 (잘려서 끊긴 곳은 잇지 않음)
      const [ax, ay, aw] = tr[i - 1];
      const dx = x - ax, dy = y - ay;
      const L2 = dx * dx + dy * dy;
      if (L2 > 0) {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2));
        const qx = ax + dx * t, qy = ay + dy * t;
        const rw = r + aw + (w - aw) * t;
        if ((qx - px) ** 2 + (qy - py) ** 2 <= rw * rw) return true;
      }
    }
  }
  return false;
}

function inPolygon(pts, x, y) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function traceBounds(tr) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y, w] of tr) {
    x0 = Math.min(x0, x - w); y0 = Math.min(y0, y - w);
    x1 = Math.max(x1, x + w); y1 = Math.max(y1, y + w);
  }
  return { x0, y0, x1, y1 };
}

/** 기록을 행렬 m(DOMMatrix)로 옮김 (벡터 레이어 변형) */
export function transformRecord(rec, m) {
  const k = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
  const tp = (x, y) => { const q = m.transformPoint(new DOMPoint(x, y)); return [q.x, q.y]; };
  const out = { ...rec, s: { ...rec.s, size: Math.max(0.5, rec.s.size * k) }, bounds: null };
  out.trace = rec.trace.map(([x, y, w, ...rest]) => [...tp(x, y), w * k, ...rest]);
  if (rec.clip) out.clip = rec.clip.map(([a, b]) => [a * k, b * k]);
  if (rec.shape) out.shape = { ...rec.shape, outline: rec.shape.outline.map(([x, y, ...rest]) => [...tp(x, y), ...rest]) };
  else out.input = rec.input.map(([x, y, ...rest]) => [...tp(x, y), ...rest]);
  return out;
}

/** 선 편집용: 기록의 점 목록 (자유선 = 입력점, 도형 = 외곽점) */
export function recordPoints(rec) {
  return rec.shape ? rec.shape.outline : rec.input;
}

export function withPoints(rec, pts) {
  const out = { ...rec, bounds: null };
  if (rec.shape) out.shape = { ...rec.shape, outline: pts };
  else out.input = pts;
  return out;
}

/** 옛 기록(길이 값이 없는 흔적)에 길이 채우기 */
function ensureArcs(rec) {
  const tr = rec.trace;
  if (!tr.length || tr[0][3] !== undefined) return;
  let a = 0;
  rec.trace = tr.map((p, i) => {
    if (i) a += Math.hypot(p[0] - tr[i - 1][0], p[1] - tr[i - 1][1]);
    return [p[0], p[1], p[2], a];
  });
}

/** 선분 p1p2 와 p3p4 가 만나면 p1p2 위 비율 t, 아니면 -1 */
function segCross(p1, p2, p3, p4) {
  const d1x = p2[0] - p1[0], d1y = p2[1] - p1[1];
  const d2x = p4[0] - p3[0], d2y = p4[1] - p3[1];
  const den = d1x * d2y - d1y * d2x;
  if (Math.abs(den) < 1e-9) return -1;
  const ex = p3[0] - p1[0], ey = p3[1] - p1[1];
  const t = (ex * d2y - ey * d2x) / den;
  const u = (ex * d1y - ey * d1x) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : -1;
}

function overlaps(a, b) {
  return a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;
}

/**
 * 교차점까지 지우기: 점 q 근처에서 지우개에 닿은 선 rec 를,
 * 다른 선(또는 자기 자신)과 만나는 가장 가까운 두 교차점 사이만 잘라냄.
 * 돌려주는 값: 잘린 새 기록, 남는 게 없으면 null
 */
export function cutRecord(rec, others, q) {
  if (rec.shape?.fill) return null; // 칠한 면은 통째로
  ensureArcs(rec);
  const tr = rec.trace;
  if (tr.length < 2) return null;
  // 지우개가 닿은 곳의 길이 위치
  let bd = Infinity, sHit = tr[0][3];
  for (let i = 0; i < tr.length; i++) {
    const d0 = Math.hypot(tr[i][0] - q.x, tr[i][1] - q.y);
    if (d0 < bd) { bd = d0; sHit = tr[i][3]; }
    if (i > 0 && !tr[i][4]) {
      const a = tr[i - 1], b = tr[i];
      const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
      if (L2 > 0) {
        const t = Math.max(0, Math.min(1, ((q.x - a[0]) * dx + (q.y - a[1]) * dy) / L2));
        const d = Math.hypot(a[0] + dx * t - q.x, a[1] + dy * t - q.y);
        if (d < bd) { bd = d; sHit = a[3] + (b[3] - a[3]) * t; }
      }
    }
  }
  // 교차점들의 길이 위치
  const cuts = [];
  const rb = rec.bounds || (rec.bounds = traceBounds(tr));
  const segs = (t) => {
    const out = [];
    for (let i = 1; i < t.length; i++) if (!t[i][4]) out.push([t[i - 1], t[i]]);
    return out;
  };
  const mine = segs(tr);
  for (const o of others) {
    if (o === rec) continue;
    const ob = o.bounds || (o.bounds = traceBounds(o.trace));
    if (!overlaps(rb, ob)) continue;
    const theirs = segs(o.trace);
    for (const [a, b] of mine) {
      for (const [c, d] of theirs) {
        const t = segCross(a, b, c, d);
        if (t >= 0) cuts.push(a[3] + (b[3] - a[3]) * t);
      }
    }
  }
  // 자기 자신과 꼬인 곳 (붙어 있는 선분끼리는 제외)
  for (let i = 0; i < mine.length; i++) {
    for (let j = i + 2; j < mine.length; j++) {
      const [a, b] = mine[i], [c, d] = mine[j];
      if (Math.abs(c[3] - b[3]) < (a[2] + c[2]) * 2) continue;
      const t = segCross(a, b, c, d);
      if (t < 0) continue;
      const u = segCross(c, d, a, b);
      cuts.push(a[3] + (b[3] - a[3]) * t, c[3] + (d[3] - c[3]) * u);
    }
  }
  const END = tr[tr.length - 1][3] + 1e4;
  const ranges = rec.clip ?? [[-1, END]];
  const idx = ranges.findIndex(([a, b]) => sHit >= a - 1 && sHit <= b + 1);
  if (idx < 0) return rec;
  const [a, b] = ranges[idx];
  let lo = a, hi = b;
  for (const c of cuts) {
    if (c < sHit && c > lo) lo = c;
    if (c > sHit && c < hi) hi = c;
  }
  const next = ranges.filter((_, i) => i !== idx);
  if (lo - a > 0.5) next.push([a, Math.round(lo * 10) / 10]);
  if (b - hi > 0.5) next.push([Math.round(hi * 10) / 10, b]);
  next.sort((x, y) => x[0] - y[0]);
  // 남은 조각 중 실제로 그려지는 게 있는지 (흔적 길이 범위와 겹치는지)
  const last = tr[tr.length - 1][3];
  const alive = next.filter(([x, y]) => y >= 0 && x <= last);
  if (!alive.length) return null;
  return { ...rec, clip: alive, bounds: null };
}

export function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * 한 번의 획(펜을 대고 뗄 때까지).
 * 획은 별도 캔버스(strokeCanvas)에 그려지고, 끝날 때 레이어에 합쳐진다.
 * 그래서 획 안에서 겹친 부분이 진해지지 않고 '불투명도'가 균일하게 적용된다.
 */
export class Stroke {
  constructor(settings, color, strokeCanvas, { erase = false, sampler = null, seed = null } = {}) {
    this.s = { ...settings };
    this.color = erase ? '#000000' : color;
    this.erase = erase;
    this.canvas = strokeCanvas;
    this.ctx = strokeCanvas.getContext('2d');
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, strokeCanvas.width, strokeCanvas.height);
    this.bbox = null; // {x0,y0,x1,y1}
    this.dirty = null; // 마지막 렌더 이후 바뀐 영역
    this.last = null; // 마지막으로 찍은 위치 {x,y,p}
    this.smooth = null; // 보정된 현재 위치
    this.raw = null;
    this.leftover = 0; // 다음 dab까지 남은 거리
    // 벡터 레이어용 기록: 입력점, 실제로 지나간 길(지우개 판정), 난수 씨앗(다시 그려도 같은 결과)
    this.seed = seed ?? Math.floor(Math.random() * 2 ** 31);
    this.rand = seededRandom(this.seed);
    this.input = [];
    this.trace = [];
    this.arc = 0; // 획 시작부터 지금 dab 까지의 길이 (교차점까지 지우기에서 남길 구간을 재는 기준)
    this.prevDab = null;
    this.clip = null; // [[시작, 끝], ...] 이 길이 구간 안의 dab 만 그림 (잘린 벡터 선)
    // 불러온 끝 모양이 있으면 그것을, 없으면 경도에 따른 둥근 모양
    this.tipId = this.s.tip && this.s.tip !== 'round' && getTip(this.s.tip) ? this.s.tip : null;
    this.sprite = this.tipId ? tipSprite(this.tipId, this.color)
      : this.s.hardness < 0.99 ? getSprite(this.s.hardness, this.color) : null;
    this.rotating = !!this.tipId && (this.s.tipFollow || this.s.tipJitter > 0 || this.s.tipAngle % 360 !== 0);
    this.dir = null; // 그리는 방향 (라디안)
    // 색 혼합: 브러시에 묻어 있는 물감 (미리 곱한 RGBA, 0~1)
    this.mixing = !erase && !!sampler && (this.s.mix > 0 || this.s.paint < 1);
    this.sampler = sampler;
    if (this.mixing) {
      const [r, g, b] = hexToRgb(this.color);
      this.fresh = [r / 255, g / 255, b / 255, 1];
      this.load = null;
      if (this.tipId) this.mask = getTip(this.tipId);
      else if (this.s.hardness < 0.99) this.mask = getSprite(this.s.hardness, '#000000');
    }
  }

  /** 이번 dab 에 쓸 물감 색 (밑색을 묻혀 오고, 새 물감을 보충) */
  mixColor(x, y, r) {
    const s = this.s;
    const under = this.sampler.sample(x, y, r);
    let c = this.load;
    // 설정값은 '브러시 폭만큼 움직이는 동안' 바뀌는 비율 → dab 간격과 상관없이 같은 느낌
    const sp = Math.max(0.01, s.spacing);
    const perDab = (v) => 1 - Math.pow(1 - Math.min(0.995, Math.max(0, v)), sp);
    const paint = Math.max(0, Math.min(1, s.paint));
    if (!c) c = paint > 0 ? this.fresh.slice() : under.slice();
    else {
      const k = perDab(paint);
      for (let i = 0; i < 4; i++) c[i] += (this.fresh[i] - c[i]) * k;
    }
    // 투명한 곳에서는 (물감이 있으면) 색을 흐리지 않음. 물감이 없으면(문지르기) 점점 옅어짐
    const w = perDab(s.mix) * (under[3] + (1 - under[3]) * (1 - paint));
    for (let i = 0; i < 4; i++) c[i] += (under[i] - c[i]) * w;
    this.load = c;
    return c;
  }

  /** 입력 점 추가 (문서 좌표, 필압 0~1, k: 이 점의 굵기 배율 — 선 편집에서 부분 굵기) */
  addPoint(x, y, pressure, k = 1) {
    const pt = [Math.round(x * 100) / 100, Math.round(y * 100) / 100, Math.round(pressure * 1000) / 1000];
    if (k !== 1) pt.push(Math.round(k * 1000) / 1000);
    this.input.push(pt);
    this.raw = { x, y, p: pressure, k };
    if (!this.smooth) {
      this.smooth = { ...this.raw };
      this.last = { ...this.raw };
      this.ctrl = { ...this.raw }; // 곡선 제어점 (직전 입력점)
      this.dab(x, y, pressure, k);
      return;
    }
    const f = this.followFactor();
    this.smooth.x += (x - this.smooth.x) * f;
    this.smooth.y += (y - this.smooth.y) * f;
    this.smooth.p += (pressure - this.smooth.p) * Math.min(1, f * 1.5);
    this.smooth.k += (k - this.smooth.k) * Math.min(1, f * 1.5);
    this.feed(this.smooth.x, this.smooth.y, this.smooth.p, this.smooth.k);
  }

  /**
   * 입력점들을 직선이 아니라 곡선으로 잇기:
   * 이전 중간점 → (제어점 = 직전 입력점) → 새 중간점 으로 2차 곡선을 그림.
   * 빠르게 쓸 때 꺾인 선이 생기지 않음.
   */
  feed(x, y, p, k = 1) {
    const c = this.ctrl;
    const mx = (c.x + x) / 2, my = (c.y + y) / 2, mp = (c.p + p) / 2, mk = (c.k + k) / 2;
    const a = this.last;
    const len = Math.hypot(c.x - a.x, c.y - a.y) + Math.hypot(mx - c.x, my - c.y);
    const n = Math.max(1, Math.min(32, Math.ceil(len / 2)));
    for (let i = 1; i <= n; i++) {
      const t = i / n, u = 1 - t;
      this.lineTo(
        u * u * a.x + 2 * u * t * c.x + t * t * mx,
        u * u * a.y + 2 * u * t * c.y + t * t * my,
        u * u * a.p + 2 * u * t * c.p + t * t * mp,
        u * u * a.k + 2 * u * t * c.k + t * t * mk,
      );
    }
    this.ctrl = { x, y, p, k };
  }

  followFactor() {
    const st = Math.max(0, Math.min(100, this.s.stabilizer)) / 100;
    return 1 - st * 0.93;
  }

  /** 펜을 뗄 때: 보정 때문에 뒤처진 위치를 실제 끝점까지 따라가게 함 */
  end() {
    if (!this.raw || !this.smooth) return;
    const k = this.followFactor();
    for (let i = 0; i < 60; i++) {
      const dx = this.raw.x - this.smooth.x;
      const dy = this.raw.y - this.smooth.y;
      if (dx * dx + dy * dy < 0.25) break;
      this.smooth.x += dx * k;
      this.smooth.y += dy * k;
      // 끝으로 갈수록 필압을 자연스럽게 줄임 (보정이 있을 때만)
      this.smooth.p *= 0.97;
      this.smooth.k += (this.raw.k - this.smooth.k) * k;
      this.feed(this.smooth.x, this.smooth.y, this.smooth.p, this.smooth.k);
    }
    // 마지막 중간점 → 마지막 점까지 마무리
    const c = this.ctrl;
    if (c) this.lineTo(c.x, c.y, c.p, c.k);
  }

  lineTo(x, y, p, k = 1) {
    const a = this.last;
    const ak = a.k ?? 1;
    const dx = x - a.x;
    const dy = y - a.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.01) return;
    let t = this.leftover;
    while (t <= dist) {
      const f = t / dist;
      const pp = a.p + (p - a.p) * f;
      const kk = ak + (k - ak) * f;
      this.dab(a.x + dx * f, a.y + dy * f, pp, kk);
      const r = this.radius(pp, kk);
      t += Math.max(0.5, r * 2 * this.s.spacing);
    }
    this.leftover = t - dist;
    this.last = { x, y, p, k };
  }

  radius(p, k = 1) {
    const s = this.s;
    let size = s.size * k;
    if (s.pressureSize) size *= s.minSize + (1 - s.minSize) * p;
    return Math.max(0.3, size / 2);
  }

  dab(x, y, p, k = 1) {
    const s = this.s;
    const r = this.radius(p, k);
    if (this.prevDab) {
      const ddx = x - this.prevDab[0], ddy = y - this.prevDab[1];
      this.arc += Math.hypot(ddx, ddy);
      if (ddx * ddx + ddy * ddy > 0.01) this.dir = Math.atan2(ddy, ddx);
    }
    this.prevDab = [x, y];
    // 난수는 잘린 구간에서도 똑같이 소비해야 남은 부분의 결이 바뀌지 않음
    const g = s.grain > 0 ? this.rand() : 0;
    let angle = 0;
    if (this.rotating) {
      angle = (s.tipAngle * Math.PI) / 180;
      if (s.tipFollow && this.dir !== null) angle += this.dir;
      if (s.tipJitter > 0) angle += (this.rand() - 0.5) * 2 * Math.PI * s.tipJitter;
    }
    if (this.clip && !this.clip.some(([a, b]) => this.arc >= a && this.arc <= b)) {
      this.gap = true;
      return;
    }
    const t = this.trace[this.trace.length - 1];
    if (!t || this.gap || Math.hypot(x - t[0], y - t[1]) >= Math.max(1, r * 0.5)) {
      // 4번째 값: 획 시작부터의 길이. 5번째(1): 앞 점과 끊겨 있음
      const pt = [Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(r * 10) / 10, Math.round(this.arc * 10) / 10];
      if (this.gap && t) pt.push(1);
      this.trace.push(pt);
    }
    this.gap = false;
    let alpha = s.flow;
    if (s.pressureOpacity) alpha *= 0.15 + 0.85 * p;
    if (s.grain > 0) alpha *= 1 - s.grain * g;
    if (alpha <= 0.001) return;
    const ctx = this.ctx;
    if (this.mixing) {
      const c = this.mixColor(x, y, r);
      const a = c[3];
      alpha *= a;
      if (alpha <= 0.002) return;
      const R = Math.round((c[0] / a) * 255), G = Math.round((c[1] / a) * 255), B = Math.round((c[2] / a) * 255);
      ctx.globalAlpha = Math.min(1, alpha);
      if (this.mask) this.stamp(tinted(this.mask, R, G, B), x, y, r, angle);
      else {
        ctx.fillStyle = `rgb(${R},${G},${B})`;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      this.extend(x - r - 1, y - r - 1, x + r + 1, y + r + 1);
      return;
    }
    ctx.globalAlpha = Math.min(1, alpha);
    if (this.sprite) {
      this.stamp(this.sprite, x, y, r, angle);
    } else {
      ctx.fillStyle = this.color;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    this.extend(x - r - 1, y - r - 1, x + r + 1, y + r + 1);
  }

  /** 끝 모양 이미지를 (x,y)에 반지름 r, 각도 angle로 찍기 */
  stamp(img, x, y, r, angle) {
    const ctx = this.ctx;
    if (!angle) {
      ctx.drawImage(img, x - r, y - r, r * 2, r * 2);
      return;
    }
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.drawImage(img, -r, -r, r * 2, r * 2);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const R = r * 1.42; // 돌리면 네모 모서리가 원 밖으로 나감
    this.extend(x - R - 1, y - R - 1, x + R + 1, y + R + 1);
  }

  extend(x0, y0, x1, y1) {
    if (!this.bbox) this.bbox = { x0, y0, x1, y1 };
    else {
      const b = this.bbox;
      b.x0 = Math.min(b.x0, x0); b.y0 = Math.min(b.y0, y0);
      b.x1 = Math.max(b.x1, x1); b.y1 = Math.max(b.y1, y1);
    }
    if (!this.dirty) this.dirty = { x0, y0, x1, y1 };
    else {
      const d = this.dirty;
      d.x0 = Math.min(d.x0, x0); d.y0 = Math.min(d.y0, y0);
      d.x1 = Math.max(d.x1, x1); d.y1 = Math.max(d.y1, y1);
    }
  }

  /**
   * 도형 그리기 (보정·곡선 없이 꺾인 선 그대로).
   * shape: { outline: [[x,y,p],...], closed, fill } — fill 이면 안쪽을 먼저 칠함
   */
  drawShape(shape) {
    this.shape = shape;
    const pts = shape.outline;
    if (!pts.length) return;
    if (shape.fill && pts.length > 2) {
      const ctx = this.ctx;
      ctx.globalAlpha = 1;
      ctx.fillStyle = this.color;
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
      ctx.closePath();
      ctx.fill();
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
      this.extend(x0 - 1, y0 - 1, x1 + 1, y1 + 1);
      // 지우개 판정용: 칠한 면 안쪽도 흔적으로 남김 (외곽만)
    }
    if (shape.fill && !shape.stroke) {
      for (const p of pts) this.trace.push([p[0], p[1], 1]);
      return;
    }
    const [x, y, p, k = 1] = pts[0];
    this.last = { x, y, p, k };
    this.dab(x, y, p, k);
    for (let i = 1; i < pts.length; i++) this.lineTo(pts[i][0], pts[i][1], pts[i][2], pts[i][3] ?? 1);
    if (shape.closed) this.lineTo(x, y, p, k);
  }

  /** 벡터 레이어에 저장할 기록 */
  record() {
    const rec = { s: { ...this.s }, color: this.color, seed: this.seed, trace: this.trace };
    if (this.shape) rec.shape = this.shape;
    else rec.input = this.input;
    if (this.clip) rec.clip = this.clip;
    return rec;
  }

  /** 기록을 그대로 다시 그림 */
  static replay(rec, canvas) {
    const st = new Stroke(rec.s, rec.color, canvas, { seed: rec.seed });
    if (rec.clip) st.clip = rec.clip;
    if (rec.shape) st.drawShape(rec.shape);
    else {
      for (const [x, y, p, k] of rec.input) st.addPoint(x, y, p, k ?? 1);
      st.end();
    }
    return st;
  }

  /** 레이어에 합칠 때 쓰는 합성 방식 */
  compositeOp(layer) {
    if (this.erase) return 'destination-out';
    if (layer.lockAlpha) return 'source-atop';
    return 'source-over';
  }
}
