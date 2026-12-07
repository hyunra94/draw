// 만화 기능: 컷(칸) 테두리, 말풍선, 톤
// 컷·말풍선 레이어는 layer.comic 에 데이터를 두고, 그림은 그 데이터에서 다시 그린다 (벡터 레이어와 같은 방식).
import { makeCanvas } from './document.js';

// ------------------------------------------------------------------ 컷
/** 새 컷 레이어 데이터: 페이지 여백 안쪽에 큰 칸 하나 */
export function newFrames(W, H) {
  const m = Math.round(Math.min(W, H) * 0.06);
  return {
    kind: 'frames',
    border: Math.max(2, Math.round(Math.min(W, H) / 300)),
    gutterX: Math.round(Math.min(W, H) * 0.02), // 좌우로 나란한 칸 사이 (세로로 자를 때)
    gutterY: Math.round(Math.min(W, H) * 0.035), // 위아래 칸 사이 (가로로 자를 때)
    cover: true, // 칸 바깥을 흰색으로 덮기
    panels: [[[m, m], [W - m, m], [W - m, H - m], [m, H - m]]],
  };
}

export function polyPath(ctx, poly) {
  ctx.beginPath();
  poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}

export function pointInPoly(poly, x, y) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function polyArea(poly) {
  let s = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) s += (poly[j][0] + poly[i][0]) * (poly[j][1] - poly[i][1]);
  return Math.abs(s / 2);
}

/** 볼록 다각형을 반평면 (dist(p) >= k) 으로 자름. dist = 선에서의 부호 있는 거리 */
function clipHalf(poly, dist, k) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const dp = dist(p) - k, dq = dist(q) - k;
    if (dp >= 0) out.push(p);
    if ((dp >= 0) !== (dq >= 0)) {
      const t = dp / (dp - dq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
}

/** 선분 a-b 가 다각형 안을 지나는 길이 (대략: 촘촘히 찍어 봄) */
function insideLength(poly, a, b) {
  const L = Math.hypot(b.x - a.x, b.y - a.y);
  const n = Math.max(8, Math.ceil(L / 4));
  let hits = 0;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    if (pointInPoly(poly, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)) hits++;
  }
  return (hits / (n + 1)) * L;
}

/**
 * 선 a→b 로 칸 하나를 둘로 자름 (간격만큼 띄움).
 * 돌려줌: 새 panels 배열, 자를 칸이 없으면 null
 */
export function cutPanels(fr, a, b) {
  let best = -1, bl = 0;
  fr.panels.forEach((poly, i) => {
    const l = insideLength(poly, a, b);
    if (l > bl) { bl = l; best = i; }
  });
  if (best < 0 || bl < 4) return null;
  const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
  if (L < 1) return null;
  const nx = -dy / L, ny = dx / L; // 선의 법선
  const dist = (p) => (p[0] - a.x) * nx + (p[1] - a.y) * ny;
  // 가로에 가까운 선이면 위아래 간격, 세로에 가까우면 좌우 간격
  const g = (Math.abs(dx) >= Math.abs(dy) ? fr.gutterY : fr.gutterX) / 2;
  const poly = fr.panels[best];
  const p1 = clipHalf(poly, dist, g);
  const p2 = clipHalf(poly, (p) => -dist(p), g);
  const ok = (p) => p.length >= 3 && polyArea(p) > 100;
  const pieces = [p1, p2].filter(ok);
  if (!pieces.length) return null;
  const panels = fr.panels.slice();
  panels.splice(best, 1, ...pieces);
  return panels;
}

export function rectPanel(a, b) {
  const x0 = Math.min(a.x, b.x), y0 = Math.min(a.y, b.y), x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
  const r = (v) => Math.round(v);
  return [[r(x0), r(y0)], [r(x1), r(y0)], [r(x1), r(y1)], [r(x0), r(y1)]];
}

/** 선을 0°/90° 근처면 반듯하게, Shift 면 15° 단위로 */
export function snapLine(a, b, shift) {
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const L = Math.hypot(b.x - a.x, b.y - a.y);
  const step = shift ? Math.PI / 12 : Math.PI / 2;
  const snapped = Math.round(ang / step) * step;
  if (!shift && Math.abs(snapped - ang) > (3 * Math.PI) / 180) return b;
  return { x: a.x + Math.cos(snapped) * L, y: a.y + Math.sin(snapped) * L };
}

function renderFrames(ctx, fr, W, H) {
  if (fr.cover) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'destination-out';
    for (const p of fr.panels) { polyPath(ctx, p); ctx.fill(); }
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.lineJoin = 'miter';
  ctx.lineWidth = fr.border;
  ctx.strokeStyle = '#000000';
  for (const p of fr.panels) { polyPath(ctx, p); ctx.stroke(); }
}

// ------------------------------------------------------------------ 말풍선
export const BALLOON_SHAPES = [
  ['ellipse', '타원'],
  ['round', '둥근 네모'],
  ['shout', '외침'],
  ['think', '생각'],
];

export const FONT = '"Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';

export function newBalloons() {
  return { kind: 'balloons', items: [] };
}

let nextBalloonId = 1;
export function makeBalloon(cx, cy, rx, ry, opts) {
  return {
    id: Date.now() % 1e9 + nextBalloonId++,
    cx, cy, rx, ry,
    shape: opts.shape, line: opts.line, size: opts.size, vertical: !!opts.vertical,
    tail: { x: cx - rx * 0.4, y: cy + ry * 1.6 },
    text: '',
  };
}

/** 말풍선 몸통 경로 */
function bodyPath(ctx, b) {
  const { cx, cy, rx, ry } = b;
  ctx.beginPath();
  if (b.shape === 'round') {
    const r = Math.min(rx, ry) * 0.45;
    ctx.roundRect(cx - rx, cy - ry, rx * 2, ry * 2, r);
  } else if (b.shape === 'shout') {
    // 뾰족뾰족 (톱니 모양)
    const n = Math.max(14, Math.round((rx + ry) / 14));
    for (let i = 0; i < n * 2; i++) {
      const t = (i / (n * 2)) * Math.PI * 2;
      const k = i % 2 ? 0.78 : 1.12;
      const x = cx + Math.cos(t) * rx * k, y = cy + Math.sin(t) * ry * k;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.closePath();
  } else if (b.shape === 'think') {
    // 뭉게구름: 가장자리에 작은 원들
    const n = Math.max(9, Math.round((rx + ry) / 24));
    for (let i = 0; i < n; i++) {
      const t = (i / n) * Math.PI * 2;
      const x = cx + Math.cos(t) * rx * 0.85, y = cy + Math.sin(t) * ry * 0.85;
      const r = ((rx + ry) / 2) * (Math.PI / n) * 1.15;
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, Math.PI * 2);
    }
    ctx.moveTo(cx + rx * 0.85, cy);
    ctx.ellipse(cx, cy, rx * 0.85, ry * 0.85, 0, 0, Math.PI * 2);
  } else {
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  }
}

/** 꼬리: 몸통 가운데 근처에서 꼬리 끝까지의 삼각형 (생각 풍선은 작은 동그라미들) */
function tailPath(ctx, b) {
  const t = b.tail;
  if (!t) return false;
  const { cx, cy } = b;
  const dx = t.x - cx, dy = t.y - cy, L = Math.hypot(dx, dy);
  if (L < 1) return false;
  ctx.beginPath();
  if (b.shape === 'think') {
    const m = Math.min(b.rx, b.ry);
    // 가운데에서 몸통 가장자리까지의 거리 (꼬리 방향으로)
    const edgeDist = 1 / Math.hypot(dx / L / b.rx, dy / L / b.ry);
    const edge = Math.min(1, edgeDist / L);
    for (const [f, r] of [[0.3, 0.16], [0.65, 0.1], [1, 0.06]]) {
      // 몸통 밖에서 꼬리 끝 쪽으로
      const k = edge + (1 - edge) * f;
      const x = cx + dx * k, y = cy + dy * k;
      ctx.moveTo(x + m * r, y);
      ctx.arc(x, y, m * r, 0, Math.PI * 2);
    }
    return true;
  }
  const w = Math.min(b.rx, b.ry) * 0.32;
  const nx = -dy / L, ny = dx / L;
  const bx = cx + dx * 0.25, by = cy + dy * 0.25;
  ctx.moveTo(bx + nx * w, by + ny * w);
  ctx.lineTo(t.x, t.y);
  ctx.lineTo(bx - nx * w, by - ny * w);
  ctx.closePath();
  return true;
}

export function drawBalloon(ctx, b) {
  ctx.save();
  ctx.lineJoin = 'round';
  // 몸통+꼬리를 한 덩어리 테두리로: 두 배 굵기로 먼저 긋고 흰색으로 안쪽을 덮음
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = b.line * 2;
  bodyPath(ctx, b); ctx.stroke();
  const hasTail = tailPath(ctx, b);
  if (hasTail) ctx.stroke();
  ctx.fillStyle = '#ffffff';
  bodyPath(ctx, b); ctx.fill();
  if (hasTail) { tailPath(ctx, b); ctx.fill(); }
  // 글
  if (b.text) {
    ctx.fillStyle = '#000000';
    ctx.font = `${b.size}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (b.vertical) drawVertical(ctx, b);
    else {
      const lines = b.text.split('\n');
      const lh = b.size * 1.3;
      lines.forEach((ln, i) => ctx.fillText(ln, b.cx, b.cy + (i - (lines.length - 1) / 2) * lh));
    }
  }
  ctx.restore();
}

// ----- 세로쓰기: 줄 하나 = 세로 한 줄, 오른쪽 줄부터 왼쪽으로
const V_ROTATE = new Set([...'ー―—–-−~〜～…‥:：;；()（）[]［］{}｛｝「」『』【】〈〉《》<>＜＞=＝_＿|｜']);
const V_SHIFT = new Set([...'、。，．,.']); // 글자 칸의 오른쪽 위로 붙는 문장부호
const V_COL = 1.4; // 줄 간격 (글자 크기 배)
const V_ADV = 1.05; // 글자 간격

function verticalLayout(b) {
  const cols = b.text.split('\n').map((l) => Array.from(l));
  const s = b.size;
  const w = s + (cols.length - 1) * s * V_COL;
  const h = Math.max(1, ...cols.map((c) => c.length)) * s * V_ADV;
  return { cols, w, h };
}

function drawVertical(ctx, b) {
  const { cols, w, h } = verticalLayout(b);
  const s = b.size;
  const top = b.cy - h / 2 + (s * V_ADV) / 2;
  cols.forEach((chars, i) => {
    const x = b.cx + w / 2 - s / 2 - i * s * V_COL;
    chars.forEach((ch, j) => {
      const y = top + j * s * V_ADV;
      if (V_ROTATE.has(ch)) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(Math.PI / 2);
        ctx.fillText(ch, 0, 0);
        ctx.restore();
      } else if (V_SHIFT.has(ch)) {
        ctx.fillText(ch, x + s * 0.32, y - s * 0.32);
      } else {
        ctx.fillText(ch, x, y);
      }
    });
  });
}

/** 글에 맞춰 풍선 크기 키우기 (글이 넘치지 않게) */
export function fitBalloon(ctx, b) {
  if (!b.text) return b;
  if (b.vertical) {
    const { w, h } = verticalLayout(b);
    const k = b.shape === 'round' ? 1.15 : 1.45;
    return { ...b, rx: Math.max(b.rx, (w / 2) * k + b.size * 0.3), ry: Math.max(b.ry, (h / 2) * k + b.size * 0.4) };
  }
  ctx.save();
  ctx.font = `${b.size}px ${FONT}`;
  const lines = b.text.split('\n');
  const w = Math.max(...lines.map((l) => ctx.measureText(l).width));
  ctx.restore();
  const h = lines.length * b.size * 1.3;
  // 타원 안에 네모 글상자가 들어가려면 반지름 ≈ 글상자 반 × √2
  const k = b.shape === 'round' ? 1.15 : 1.45;
  return { ...b, rx: Math.max(b.rx, (w / 2) * k + b.size * 0.4), ry: Math.max(b.ry, (h / 2) * k + b.size * 0.3) };
}

export function balloonHit(b, x, y, pad = 0) {
  const dx = (x - b.cx) / (b.rx + pad), dy = (y - b.cy) / (b.ry + pad);
  return dx * dx + dy * dy <= 1.1;
}

// ------------------------------------------------------------------ 그리기
export function renderComic(layer, W, H) {
  const ctx = layer.ctx;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, W, H);
  const c = layer.comic;
  if (c.kind === 'frames') renderFrames(ctx, c, W, H);
  else if (c.kind === 'balloons') for (const b of c.items) drawBalloon(ctx, b);
  ctx.restore();
}

// ------------------------------------------------------------------ 톤
export const TONE_KINDS = [
  ['dot', '망점'],
  ['line', '줄'],
  ['noise', '모래'],
];

/** 톤 무늬 캔버스 (반복해서 깔 한 칸) */
function toneTile(t, color) {
  const s = Math.max(2, t.spacing);
  if (t.kind === 'noise') {
    const N = 128;
    const c = makeCanvas(N, N);
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(N, N);
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
    const [r, g, b] = color;
    for (let i = 0; i < N * N; i++) {
      if (rnd() < t.density) { img.data[i * 4] = r; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = b; img.data[i * 4 + 3] = 255; }
    }
    ctx.putImageData(img, 0, 0);
    return c;
  }
  // 정수 크기 칸 (작은 간격에서 무늬가 고르게). 확대해서 그린 뒤 줄임
  const k = 4;
  const c = makeCanvas(Math.round(s * k), Math.round(s * k));
  const ctx = c.getContext('2d');
  ctx.fillStyle = `rgb(${color.join(',')})`;
  const S = c.width;
  if (t.kind === 'line') {
    ctx.fillRect(0, 0, S, S * t.density);
  } else {
    // 망점: 넓이 비율 = 농도. 50% 넘으면 반대로 (흰 점)
    const d = Math.min(1, Math.max(0, t.density));
    if (d <= 0.5) {
      const r = S * Math.sqrt(d / Math.PI);
      ctx.beginPath();
      ctx.arc(S / 2, S / 2, r, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillRect(0, 0, S, S);
      const r = S * Math.sqrt((1 - d) / Math.PI);
      ctx.globalCompositeOperation = 'destination-out';
      // 네 귀퉁이에 흰 점 (이어 붙이면 칸 사이 가운데)
      for (const [x, y] of [[0, 0], [S, 0], [0, S], [S, S]]) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  return c;
}

/**
 * 톤 무늬로 칠한 캔버스(rect 크기)를 만들고 mask(같은 크기, 알파)로 오려냄.
 * t: { kind, spacing, density, angle }, rect: {x,y,w,h} (문서 좌표 — 무늬는 문서에 고정)
 */
export function toneFill(t, rgb, rect, mask, maskOffset = { x: 0, y: 0 }) {
  const out = makeCanvas(rect.w, rect.h);
  const ctx = out.getContext('2d');
  const tile = toneTile(t, rgb);
  const pat = ctx.createPattern(tile, 'repeat');
  const scale = t.kind === 'noise' ? 1 : t.spacing / tile.width;
  const m = new DOMMatrix().translateSelf(-rect.x, -rect.y).rotateSelf(t.kind === 'noise' ? 0 : t.angle).scaleSelf(scale, scale);
  pat.setTransform(m);
  ctx.fillStyle = pat;
  ctx.fillRect(0, 0, rect.w, rect.h);
  if (mask) {
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(mask, maskOffset.x, maskOffset.y);
    ctx.globalCompositeOperation = 'source-over';
  }
  return out;
}

/**
 * 그림을 톤으로: 진한 정도(어두움 × 불투명도)에 따라 크기가 다른 망점으로 바꿈.
 * 돌려줌: 새 캔버스 (W×H)
 */
export function halftone(srcCanvas, t, rgb) {
  const W = srcCanvas.width, H = srcCanvas.height;
  const s = Math.max(2, t.spacing);
  // 칸 하나 = 작은 그림의 한 픽셀 (평균 내기)
  const sw = Math.max(1, Math.ceil(W / s) + 2), sh = Math.max(1, Math.ceil(H / s) + 2);
  const small = makeCanvas(sw, sh);
  const sc = small.getContext('2d');
  sc.imageSmoothingQuality = 'high';
  sc.drawImage(srcCanvas, 0, 0, W, H, 0, 0, W / s, H / s);
  const d = sc.getImageData(0, 0, sw, sh).data;
  const dark = (x, y) => {
    // 작은 그림에서 쌍선형 보간
    const fx = Math.max(0, Math.min(sw - 1.001, x / s - 0.5)), fy = Math.max(0, Math.min(sh - 1.001, y / s - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
    const v = (xx, yy) => {
      const i = (yy * sw + xx) * 4;
      const a = d[i + 3] / 255;
      if (!a) return 0;
      const lum = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;
      return a * (1 - lum);
    };
    const a0 = v(x0, y0) * (1 - tx) + v(x0 + 1, y0) * tx;
    const a1 = v(x0, y0 + 1) * (1 - tx) + v(x0 + 1, y0 + 1) * tx;
    return a0 * (1 - ty) + a1 * ty;
  };
  const out = makeCanvas(W, H);
  const ctx = out.getContext('2d');
  ctx.fillStyle = `rgb(${rgb.join(',')})`;
  const ang = (t.angle * Math.PI) / 180;
  const ux = Math.cos(ang), uy = Math.sin(ang), vx = -uy, vy = ux;
  // 돌린 격자로 문서 전체를 덮기
  const R = Math.hypot(W, H);
  const n = Math.ceil(R / s);
  for (let j = -n; j <= n; j++) {
    for (let i = -n; i <= n; i++) {
      const x = W / 2 + (i * ux + j * vx) * s, y = H / 2 + (i * uy + j * vy) * s;
      if (x < -s || y < -s || x > W + s || y > H + s) continue;
      const v = dark(x, y);
      if (v < 0.02) continue;
      // 넓이 비율 v → 반지름 (꽉 차면 칸끼리 겹치도록 조금 크게)
      const r = s * Math.sqrt(v / Math.PI) * (v > 0.75 ? 1.15 : 1);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return out;
}
