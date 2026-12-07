// 이동/변형: 레이어(또는 선택 영역)의 픽셀을 떼어내 띄운 뒤 이동·확대·회전하고 확정
import { makeCanvas } from './document.js';

/** 레이어에서 불투명한 픽셀이 있는 범위 */
export function alphaBounds(canvas) {
  const { width: W, height: H } = canvas;
  const data = canvas.getContext('2d').getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) {
    const row = y * W * 4;
    for (let x = 0; x < W; x++) {
      if (data[row + x * 4 + 3]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

// 손잡이: 모서리 4개 + 변 4개. (hx, hy) ∈ {-1,0,1}
const HANDLES = [
  [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0],
];

export class Floating {
  /**
   * layer: 대상 레이어, rect: 떼어낼 범위, mask: 선택 영역 마스크(없으면 사각형 전체)
   * 생성 시 레이어에서 픽셀이 잘려 나간다. 원래 레이어 픽셀은 before 에 보관.
   */
  constructor(layer, rect, mask) {
    this.layer = layer;
    const W = layer.canvas.width, H = layer.canvas.height;
    this.before = layer.ctx.getImageData(0, 0, W, H);
    this.w = rect.w;
    this.h = rect.h;
    this.canvas = makeCanvas(rect.w, rect.h);
    const c = this.canvas.getContext('2d');
    c.drawImage(layer.canvas, -rect.x, -rect.y);
    if (mask) {
      c.globalCompositeOperation = 'destination-in';
      c.drawImage(mask, -rect.x, -rect.y);
      c.globalCompositeOperation = 'source-over';
      layer.ctx.globalCompositeOperation = 'destination-out';
      layer.ctx.drawImage(mask, 0, 0);
      layer.ctx.globalCompositeOperation = 'source-over';
    } else {
      layer.ctx.clearRect(rect.x, rect.y, rect.w, rect.h);
    }
    this.cx = rect.x + rect.w / 2;
    this.cy = rect.y + rect.h / 2;
    this.sx = 1;
    this.sy = 1;
    this.rot = 0;
    this.drag = null;
  }

  /** 떠 있는 이미지의 로컬 좌표 → 문서 좌표 */
  matrix() {
    return new DOMMatrix()
      .translateSelf(this.cx, this.cy)
      .rotateSelf((this.rot * 180) / Math.PI)
      .scaleSelf(this.sx, this.sy)
      .translateSelf(-this.w / 2, -this.h / 2);
  }

  handlePoint(hx, hy) {
    const p = this.matrix().transformPoint(new DOMPoint((hx + 1) * this.w / 2, (hy + 1) * this.h / 2));
    return { x: p.x, y: p.y };
  }

  corners() {
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => this.handlePoint(a, b));
  }

  /** 화면 좌표 기준으로 어디를 눌렀는지: {type:'scale',hx,hy} | {type:'move'} | {type:'rotate'} */
  hitTest(toScreen, sx, sy, radius) {
    for (const [hx, hy] of HANDLES) {
      const p = toScreen(this.handlePoint(hx, hy));
      if (Math.hypot(p.x - sx, p.y - sy) <= radius) return { type: 'scale', hx, hy };
    }
    const quad = this.corners().map(toScreen);
    return pointInQuad(quad, sx, sy) ? { type: 'move' } : { type: 'rotate' };
  }

  beginDrag(hit, p) {
    this.drag = {
      ...hit,
      p0: p,
      cx: this.cx, cy: this.cy, sx: this.sx, sy: this.sy, rot: this.rot,
      ang0: Math.atan2(p.y - this.cy, p.x - this.cx),
      anchor: hit.type === 'scale' ? this.handlePoint(-hit.hx, -hit.hy) : null,
    };
  }

  /** p: 현재 문서 좌표, keepRatio: 비율 유지 / 각도 스냅 */
  dragTo(p, keepRatio) {
    const d = this.drag;
    if (!d) return;
    if (d.type === 'move') {
      this.cx = d.cx + (p.x - d.p0.x);
      this.cy = d.cy + (p.y - d.p0.y);
    } else if (d.type === 'rotate') {
      let r = d.rot + Math.atan2(p.y - d.cy, p.x - d.cx) - d.ang0;
      if (keepRatio) r = Math.round(r / (Math.PI / 12)) * (Math.PI / 12);
      this.rot = r;
    } else if (d.type === 'scale') {
      const ux = Math.cos(this.rot), uy = Math.sin(this.rot);
      const vx = -uy, vy = ux;
      const A = d.anchor;
      const dx = p.x - A.x, dy = p.y - A.y;
      const du = dx * ux + dy * uy;
      const dv = dx * vx + dy * vy;
      let sx = d.hx ? du / (d.hx * this.w) : d.sx;
      let sy = d.hy ? dv / (d.hy * this.h) : d.sy;
      const isCorner = d.hx && d.hy;
      if (isCorner && keepRatio) {
        const kx = sx / d.sx, ky = sy / d.sy;
        const k = Math.abs(kx) > Math.abs(ky) ? kx : ky;
        sx = d.sx * k;
        sy = d.sy * k;
      }
      const minS = 1 / Math.max(this.w, this.h);
      if (Math.abs(sx) < minS) sx = sx < 0 ? -minS : minS;
      if (Math.abs(sy) < minS) sy = sy < 0 ? -minS : minS;
      this.sx = sx;
      this.sy = sy;
      const hw = (d.hx * this.w * sx) / 2;
      const hh = (d.hy * this.h * sy) / 2;
      this.cx = A.x + ux * hw + vx * hh;
      this.cy = A.y + uy * hw + vy * hh;
    }
  }

  endDrag() {
    this.drag = null;
  }

  /** ctx 에 떠 있는 이미지를 그림 (ctx 는 문서 좌표) */
  drawTo(ctx) {
    ctx.save();
    const m = this.matrix();
    ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.canvas, 0, 0);
    ctx.restore();
  }

  /** 레이어에 합치고 [before, after] 전체 ImageData 반환 */
  commit() {
    const l = this.layer;
    this.drawTo(l.ctx);
    const after = l.ctx.getImageData(0, 0, l.canvas.width, l.canvas.height);
    return { before: this.before, after };
  }

  cancel() {
    this.layer.ctx.putImageData(this.before, 0, 0);
  }

  /** 화면 위 손잡이와 테두리 그리기 (ctx 는 화면 CSS px 좌표) */
  drawHandles(ctx, toScreen, size) {
    const q = this.corners().map(toScreen);
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#4a90e2';
    ctx.beginPath();
    q.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    for (const [hx, hy] of HANDLES) {
      const p = toScreen(this.handlePoint(hx, hy));
      ctx.fillRect(p.x - size / 2, p.y - size / 2, size, size);
      ctx.strokeRect(p.x - size / 2 + 0.5, p.y - size / 2 + 0.5, size - 1, size - 1);
    }
    ctx.restore();
  }
}

function pointInQuad(q, x, y) {
  let inside = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    const a = q[i], b = q[j];
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
