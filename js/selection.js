// 선택 영역: 문서 크기의 마스크(알파)와, 테두리(점선)를 그리기 위한 경로 목록
import { makeCanvas } from './document.js';

export class Selection {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.mask = makeCanvas(width, height);
    this.mctx = this.mask.getContext('2d');
    this.shapes = []; // { path: Path2D, bounds, op: 'add'|'sub' }
  }

  get empty() {
    return !this.shapes.some((s) => s.op === 'add');
  }

  clear() {
    this.mctx.clearRect(0, 0, this.width, this.height);
    this.shapes = [];
  }

  /** points: 문서 좌표 [{x,y}...] 로 닫힌 다각형. mode: 'new' | 'add' | 'sub' */
  apply(points, mode = 'new') {
    if (points.length < 3) return false;
    const path = new Path2D();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    points.forEach((p, i) => {
      if (i === 0) path.moveTo(p.x, p.y);
      else path.lineTo(p.x, p.y);
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
    });
    path.closePath();
    if (x1 - x0 < 1 || y1 - y0 < 1) return false;
    if (mode === 'new') this.clear();
    const op = mode === 'sub' ? 'sub' : 'add';
    if (op === 'sub' && this.empty) return false;
    this.mctx.globalCompositeOperation = op === 'sub' ? 'destination-out' : 'source-over';
    this.mctx.fillStyle = '#000';
    this.mctx.fill(path);
    this.mctx.globalCompositeOperation = 'source-over';
    this.shapes.push({ path, bounds: { x0, y0, x1, y1 }, op });
    return true;
  }

  selectAll() {
    this.apply(rectPoints(0, 0, this.width, this.height), 'new');
  }

  /** 선택 영역을 감싸는 사각형 (정수, 문서 범위 안) */
  bounds() {
    let b = null;
    for (const s of this.shapes) {
      if (s.op !== 'add') continue;
      if (!b) b = { ...s.bounds };
      else {
        b.x0 = Math.min(b.x0, s.bounds.x0); b.y0 = Math.min(b.y0, s.bounds.y0);
        b.x1 = Math.max(b.x1, s.bounds.x1); b.y1 = Math.max(b.y1, s.bounds.y1);
      }
    }
    if (!b) return null;
    const x = Math.max(0, Math.floor(b.x0));
    const y = Math.max(0, Math.floor(b.y0));
    const r = Math.min(this.width, Math.ceil(b.x1));
    const btm = Math.min(this.height, Math.ceil(b.y1));
    if (r <= x || btm <= y) return null;
    return { x, y, w: r - x, h: btm - y };
  }

  /** 점선 테두리 (ctx 는 문서 좌표 변환이 걸린 상태) */
  drawOutline(ctx, zoom, phase) {
    ctx.save();
    ctx.lineWidth = 1 / zoom;
    for (const s of this.shapes) {
      ctx.setLineDash([]);
      ctx.strokeStyle = '#ffffff';
      ctx.stroke(s.path);
      ctx.setLineDash([5 / zoom, 5 / zoom]);
      ctx.lineDashOffset = -phase / zoom;
      ctx.strokeStyle = s.op === 'sub' ? '#d33' : '#000000';
      ctx.stroke(s.path);
    }
    ctx.restore();
  }
}

export function rectPoints(x0, y0, x1, y1) {
  return [
    { x: x0, y: y0 }, { x: x1, y: y0 },
    { x: x1, y: y1 }, { x: x0, y: y1 },
  ];
}
