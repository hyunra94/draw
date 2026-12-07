// 채우기(페인트통) 도구
import { hexToRgb } from './brush.js';
import { makeCanvas } from './document.js';

/**
 * (x,y)에서 시작해 비슷한 색 영역을 찾아 layer에 color로 칠한다.
 * referAll: 보이는 모든 레이어를 합친 그림을 경계로 사용 (선화 레이어 따로 쓸 때 편함)
 * 반환: 바뀐 영역 rect {x,y,w,h} 또는 null
 */
export function floodFill(doc, layer, x, y, color, { tolerance = 32, referAll = true, expand = 1 } = {}) {
  const W = doc.width;
  const H = doc.height;
  x = Math.floor(x);
  y = Math.floor(y);
  if (x < 0 || y < 0 || x >= W || y >= H) return null;

  const src = referAll ? doc.flatten() : layer.canvas;
  const data = src.getContext('2d').getImageData(0, 0, W, H).data;

  const i0 = (y * W + x) * 4;
  const tr = data[i0], tg = data[i0 + 1], tb = data[i0 + 2], ta = data[i0 + 3];
  const tol = tolerance;
  const match = (i) =>
    Math.abs(data[i] - tr) <= tol &&
    Math.abs(data[i + 1] - tg) <= tol &&
    Math.abs(data[i + 2] - tb) <= tol &&
    Math.abs(data[i + 3] - ta) <= tol;

  // 스캔라인 채우기
  const mask = new Uint8Array(W * H);
  let minX = x, maxX = x, minY = y, maxY = y;
  const stack = [x, y];
  while (stack.length) {
    const sy = stack.pop();
    const sx = stack.pop();
    let lx = sx;
    while (lx >= 0 && !mask[sy * W + lx] && match((sy * W + lx) * 4)) lx--;
    lx++;
    let rx = sx;
    while (rx < W && !mask[sy * W + rx] && match((sy * W + rx) * 4)) rx++;
    rx--;
    if (lx > rx) continue;
    for (let i = lx; i <= rx; i++) mask[sy * W + i] = 1;
    if (lx < minX) minX = lx;
    if (rx > maxX) maxX = rx;
    if (sy < minY) minY = sy;
    if (sy > maxY) maxY = sy;
    for (const ny of [sy - 1, sy + 1]) {
      if (ny < 0 || ny >= H) continue;
      let i = lx;
      while (i <= rx) {
        while (i <= rx && (mask[ny * W + i] || !match((ny * W + i) * 4))) i++;
        if (i > rx) break;
        stack.push(i, ny);
        while (i <= rx && !mask[ny * W + i] && match((ny * W + i) * 4)) i++;
      }
    }
  }

  // 영역 확장 (선 가장자리의 반투명 틈 메우기)
  for (let n = 0; n < expand; n++) {
    minX = Math.max(0, minX - 1); minY = Math.max(0, minY - 1);
    maxX = Math.min(W - 1, maxX + 1); maxY = Math.min(H - 1, maxY + 1);
    const grown = mask.slice();
    for (let yy = minY; yy <= maxY; yy++) {
      for (let xx = minX; xx <= maxX; xx++) {
        const k = yy * W + xx;
        if (mask[k]) continue;
        if ((xx > 0 && mask[k - 1]) || (xx < W - 1 && mask[k + 1]) ||
            (yy > 0 && mask[k - W]) || (yy < H - 1 && mask[k + W])) grown[k] = 1;
      }
    }
    mask.set(grown);
  }

  const rect = { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  const patch = makeCanvas(rect.w, rect.h);
  const pctx = patch.getContext('2d');
  const img = pctx.createImageData(rect.w, rect.h);
  const [r, g, b] = hexToRgb(color);
  for (let yy = 0; yy < rect.h; yy++) {
    for (let xx = 0; xx < rect.w; xx++) {
      if (!mask[(yy + rect.y) * W + xx + rect.x]) continue;
      const o = (yy * rect.w + xx) * 4;
      img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = 255;
    }
  }
  pctx.putImageData(img, 0, 0);
  return { rect, patch };
}
