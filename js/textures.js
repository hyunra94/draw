// 종이 질감: 코드로 만든 이음새 없는(타일) 무늬.
// 마스크 캔버스의 알파 = 그 자리에서 물감이 '덜 묻는' 정도 (종이의 움푹한 곳).
// 질감은 문서에 고정돼 있어서, 여러 번 덧칠해도 같은 자리에 같은 결이 남는다.
import { makeCanvas } from './document.js';

export const TEXTURES = [
  ['none', '없음'],
  ['paper', '종이'],
  ['rough', '거친 종이'],
  ['canvas', '캔버스 천'],
  ['sand', '모래'],
];

const N = 256;
const cache = new Map();

// 재현 가능한 난수 (질감이 실행할 때마다 달라지지 않게)
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 이음새 없는 값 노이즈 (cells: 한 변의 격자 수, N의 약수) */
function valueNoise(cells, rand) {
  const grid = new Float32Array(cells * cells);
  for (let i = 0; i < grid.length; i++) grid[i] = rand();
  const out = new Float32Array(N * N);
  const step = N / cells;
  const sm = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < N; y++) {
    const gy = y / step, y0 = Math.floor(gy), fy = sm(gy - y0);
    const r0 = (y0 % cells) * cells, r1 = ((y0 + 1) % cells) * cells;
    for (let x = 0; x < N; x++) {
      const gx = x / step, x0 = Math.floor(gx), fx = sm(gx - x0);
      const c0 = x0 % cells, c1 = (x0 + 1) % cells;
      const a = grid[r0 + c0] + (grid[r0 + c1] - grid[r0 + c0]) * fx;
      const b = grid[r1 + c0] + (grid[r1 + c1] - grid[r1 + c0]) * fx;
      out[y * N + x] = a + (b - a) * fy;
    }
  }
  return out;
}

function fractal(octaves, rand) {
  // octaves: [[cells, weight], ...]
  const out = new Float32Array(N * N);
  let total = 0;
  for (const [cells, w] of octaves) {
    const n = valueNoise(cells, rand);
    for (let i = 0; i < out.length; i++) out[i] += n[i] * w;
    total += w;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

/** 0~1 높이 지도 (1 = 볼록해서 물감이 잘 묻는 곳) */
function heightMap(id) {
  const rand = rng(id.length * 7919 + id.charCodeAt(0));
  if (id === 'paper') {
    return fractal([[8, 0.6], [32, 1], [64, 1], [128, 0.8], [256, 0.6]], rand);
  }
  if (id === 'rough') {
    const h = fractal([[16, 0.8], [32, 1], [64, 1], [128, 0.5]], rand);
    for (let i = 0; i < h.length; i++) h[i] = Math.min(1, Math.max(0, (h[i] - 0.5) * 2.4 + 0.5));
    return h;
  }
  if (id === 'canvas') {
    // 가로·세로 실이 엇갈려 짜인 천
    const fine = fractal([[64, 1], [128, 1]], rand);
    const out = new Float32Array(N * N);
    const P = 8; // 실 굵기 (px)
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const cx = Math.floor(x / P), cy = Math.floor(y / P);
        const horiz = (cx + cy) % 2 === 0;
        const t = horiz ? (y % P) / P : (x % P) / P;
        const along = horiz ? (x % P) / P : (y % P) / P;
        const thread = Math.sin(Math.PI * t); // 실의 둥근 단면
        const bump = 0.85 + 0.15 * Math.sin(Math.PI * along);
        out[y * N + x] = thread * bump * 0.8 + fine[y * N + x] * 0.2;
      }
    }
    return out;
  }
  if (id === 'sand') {
    const out = new Float32Array(N * N);
    for (let i = 0; i < out.length; i++) out[i] = rand();
    const soft = fractal([[128, 1], [256, 1]], rand);
    for (let i = 0; i < out.length; i++) out[i] = out[i] * 0.6 + soft[i] * 0.4;
    return out;
  }
  return null;
}

/** 질감 마스크 캔버스 (알파 = 지워질 양) */
export function textureMask(id) {
  if (!id || id === 'none') return null;
  let c = cache.get(id);
  if (c) return c;
  const h = heightMap(id);
  if (!h) return null;
  c = makeCanvas(N, N);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(N, N);
  for (let i = 0; i < h.length; i++) {
    img.data[i * 4 + 3] = Math.round((1 - h[i]) * 255);
  }
  ctx.putImageData(img, 0, 0);
  cache.set(id, c);
  return c;
}

/**
 * 영역 r 의 그림에 종이 질감을 입힘 (움푹한 곳을 깎아냄).
 * s: 브러시 설정 { texture, textureStrength, textureScale }
 */
export function applyTexture(ctx, r, s) {
  const mask = textureMask(s.texture);
  if (!mask || !(s.textureStrength > 0)) return;
  const pat = ctx.createPattern(mask, 'repeat');
  const sc = s.textureScale || 1;
  if (pat.setTransform) pat.setTransform(new DOMMatrix([sc, 0, 0, sc, 0, 0]));
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.globalAlpha = Math.min(1, s.textureStrength);
  ctx.fillStyle = pat;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.restore();
}

export function hasTexture(s) {
  return !!(s && s.texture && s.texture !== 'none' && s.textureStrength > 0);
}
