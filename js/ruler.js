// 자: 직선 자 / 곡선 자 / 평행선 / 집중선 / 원근 자. 켜 두면 브러시 선이 자를 따라감.
export const RULER_KINDS = [
  ['line', '직선 자'],
  ['curve', '곡선 자'],
  ['parallel', '평행선'],
  ['radial', '집중선'],
  ['perspective', '원근 자'],
];

const SNAP_PX = 40; // 직선·곡선 자: 이 거리(화면 px) 안에서 그리기 시작하면 자에 붙음
const VIOLET = '#7c4dff';
const GRAY = '#8e9297';

/** 직선 위로 투영 */
function lineSnap(o, d) {
  return {
    project(p) {
      const t = (p.x - o.x) * d.x + (p.y - o.y) * d.y;
      return { x: o.x + d.x * t, y: o.y + d.y * t };
    },
  };
}

/** 점 p 에서 꺾은선 pts 까지 가장 가까운 점 */
function nearestOnPolyline(pts, p) {
  let best = null, bd = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    const L2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2));
    const q = { x: a.x + dx * t, y: a.y + dy * t };
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < bd) { bd = d; best = q; }
  }
  return { q: best, d: bd };
}

export class Ruler {
  constructor() {
    this.kind = 'line';
    this.on = false;
    this.a = null; // 문서 좌표 {x,y}. 집중선이면 a = 중심, 원근 자면 a/b = 소실점
    this.b = null;
    this.c = null; // 곡선 자: 곡선이 지나는 가운데 손잡이
    this.vp = 2; // 원근 자: 소실점 수 (1, 2, 3)
    this.d = null; // 원근 자 3점: 세로 방향 소실점 (위나 아래)
  }

  get placed() {
    return !!(this.a && this.b);
  }

  /** 문서에 기본 위치로 놓기 */
  reset(doc) {
    const W = doc.width, H = doc.height;
    const cx = W / 2, cy = H / 2, d = Math.min(W, H) * 0.3;
    this.a = { x: cx - d, y: cy };
    this.b = { x: cx + d, y: cy };
    this.c = null;
    if (this.kind === 'radial') this.a = { x: cx, y: cy };
    if (this.kind === 'perspective') {
      this.a = { x: W * 0.12, y: H * 0.4 };
      this.b = { x: W * 0.88, y: H * 0.4 };
      this.d = null;
      this.ensureThird(doc);
    }
    this.ensureCurve();
  }

  /** 3점 원근: 세 번째 소실점이 없으면 수평선 아래쪽에 놓음 (내려다보는 구도) */
  ensureThird(doc) {
    if (this.d || this.vp !== 3 || !this.placed) return;
    const mx = (this.a.x + this.b.x) / 2, my = (this.a.y + this.b.y) / 2;
    const n = { x: -this.dir().y, y: this.dir().x }; // 수평선에 수직 (아래쪽)
    const far = Math.max(doc.width, doc.height) * 0.9;
    this.d = { x: mx + n.x * far, y: my + n.y * far };
  }

  /** 곡선 자 손잡이가 없으면 두 끝 사이 위쪽에 만듦 */
  ensureCurve() {
    if (this.c || !this.placed) return;
    const mx = (this.a.x + this.b.x) / 2, my = (this.a.y + this.b.y) / 2;
    const L = Math.hypot(this.b.x - this.a.x, this.b.y - this.a.y);
    const d = this.dir();
    this.c = { x: mx + d.y * L * 0.25, y: my - d.x * L * 0.25 };
  }

  dir() {
    const dx = this.b.x - this.a.x, dy = this.b.y - this.a.y;
    const L = Math.hypot(dx, dy) || 1;
    return { x: dx / L, y: dy / L };
  }

  /** 곡선 자: a → c → b 를 지나는 2차 곡선 (끝은 접선 방향으로 길게 늘림) */
  curvePoints(far = 0) {
    const { a, b, c } = this;
    // c 를 t=0.5 에서 지나도록 제어점 계산
    const k = { x: 2 * c.x - (a.x + b.x) / 2, y: 2 * c.y - (a.y + b.y) / 2 };
    const pts = [];
    const n = 96;
    for (let i = 0; i <= n; i++) {
      const t = i / n, u = 1 - t;
      pts.push({ x: u * u * a.x + 2 * u * t * k.x + t * t * b.x, y: u * u * a.y + 2 * u * t * k.y + t * t * b.y });
    }
    if (far > 0) {
      const ext = (p, q) => {
        const dx = p.x - q.x, dy = p.y - q.y, L = Math.hypot(dx, dy) || 1;
        return { x: p.x + (dx / L) * far, y: p.y + (dy / L) * far };
      };
      pts.unshift(ext(pts[0], pts[1]));
      pts.push(ext(pts[pts.length - 1], pts[pts.length - 2]));
    }
    return pts;
  }

  /** 원근 자: 지금 놓인 소실점과 수평선 방향 */
  perspective() {
    const h = this.vp >= 2 ? this.dir() : { x: 1, y: 0 };
    return { h, v: { x: -h.y, y: h.x } };
  }

  /** 원근 자: 그릴 수 있는 방향 후보 (시작점 p 기준) */
  perspectiveSnaps(p) {
    const { h, v } = this.perspective();
    const out = [];
    const toward = (o) => {
      const dx = p.x - o.x, dy = p.y - o.y, L = Math.hypot(dx, dy);
      if (L > 1e-3) out.push(lineSnap(o, { x: dx / L, y: dy / L }));
    };
    toward(this.a);
    if (this.vp >= 2) toward(this.b);
    else out.push(lineSnap(p, h));
    // 3점: 세로선도 세 번째 소실점으로 모임
    if (this.vp === 3 && this.d) toward(this.d);
    else out.push(lineSnap(p, v));
    return out;
  }

  /**
   * 그리기 시작점 p 에서 쓸 자. { project(p) } 또는 원근 자처럼 방향을 아직 모르면 { pending: [후보...] }.
   * 자에 안 붙으면 null
   */
  constraint(p, zoom) {
    if (!this.on || !this.placed) return null;
    if (this.kind === 'radial') {
      const dx = p.x - this.a.x, dy = p.y - this.a.y;
      const L = Math.hypot(dx, dy);
      if (L < 1e-3) return null;
      return lineSnap(this.a, { x: dx / L, y: dy / L });
    }
    if (this.kind === 'perspective') return { pending: this.perspectiveSnaps(p) };
    if (this.kind === 'curve') {
      this.ensureCurve();
      const pts = this.curvePoints(Math.max(this.dist(), 1) * 4);
      const { d } = nearestOnPolyline(pts, p);
      if (d * zoom > SNAP_PX) return null;
      return { project: (q) => nearestOnPolyline(pts, q).q };
    }
    const d = this.dir();
    if (this.kind === 'parallel') return lineSnap(p, d);
    const dist = Math.abs((p.x - this.a.x) * d.y - (p.y - this.a.y) * d.x);
    if (dist * zoom > SNAP_PX) return null;
    return lineSnap(this.a, d);
  }

  dist() {
    return Math.hypot(this.b.x - this.a.x, this.b.y - this.a.y);
  }

  /** 원근 자: 처음 움직인 방향(시작 → 지금)과 가장 잘 맞는 후보 고르기 */
  static choose(candidates, start, now) {
    const dx = now.x - start.x, dy = now.y - start.y;
    const L = Math.hypot(dx, dy) || 1;
    let best = candidates[0], bs = -1;
    for (const c of candidates) {
      const q = c.project({ x: start.x + dx / L * 100, y: start.y + dy / L * 100 });
      const q0 = c.project(start);
      const ex = q.x - q0.x, ey = q.y - q0.y, EL = Math.hypot(ex, ey) || 1;
      const score = Math.abs((ex * dx + ey * dy) / (EL * L));
      if (score > bs) { bs = score; best = c; }
    }
    return best;
  }

  static project(c, p) {
    return c.project(p);
  }

  /** 문서 좌표 ctx 에 자 안내선 그리기 */
  draw(ctx, zoom, doc) {
    if (!this.placed) return;
    const far = Math.hypot(doc.width, doc.height) * 2;
    const lw = 1 / zoom;
    const color = this.on ? VIOLET : GRAY;
    ctx.save();
    const strokePath = (alpha, width, halo = true) => {
      ctx.globalAlpha = alpha;
      if (halo) {
        ctx.lineWidth = lw * (width + 2);
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
      }
      ctx.lineWidth = lw * width;
      ctx.strokeStyle = color;
      ctx.stroke();
    };
    const line = (ox, oy, dx, dy, alpha, width = 1.5) => {
      ctx.beginPath();
      ctx.moveTo(ox - dx * far, oy - dy * far);
      ctx.lineTo(ox + dx * far, oy + dy * far);
      strokePath(alpha, width);
    };
    const rays = (o, n, alpha, base = 0) => {
      for (let i = 0; i < n; i++) {
        const t = base + (i / n) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(o.x, o.y);
        ctx.lineTo(o.x + Math.cos(t) * far, o.y + Math.sin(t) * far);
        strokePath(alpha, 1, false);
      }
    };
    if (this.kind === 'radial') {
      const base = Math.atan2(this.b.y - this.a.y, this.b.x - this.a.x);
      rays(this.a, 24, 0.25, base);
      ctx.beginPath();
      ctx.moveTo(this.a.x, this.a.y);
      ctx.lineTo(this.a.x + Math.cos(base) * far, this.a.y + Math.sin(base) * far);
      strokePath(0.9, 1.5, false);
    } else if (this.kind === 'perspective') {
      const { h, v } = this.perspective();
      line(this.a.x, this.a.y, h.x, h.y, 0.9); // 수평선 (눈높이)
      rays(this.a, 36, 0.18);
      if (this.vp >= 2) rays(this.b, 36, 0.18);
      if (this.vp === 3 && this.d) {
        rays(this.d, 36, 0.18);
      } else {
        // 세로선 안내 몇 줄
        const gap = 120 / zoom;
        const mid = this.vp === 2 ? { x: (this.a.x + this.b.x) / 2, y: (this.a.y + this.b.y) / 2 } : this.a;
        for (const k of [-3, -2, -1, 0, 1, 2, 3]) line(mid.x + h.x * gap * k, mid.y + h.y * gap * k, v.x, v.y, 0.15, 1);
      }
    } else if (this.kind === 'curve') {
      this.ensureCurve();
      const pts = this.curvePoints(far);
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      strokePath(0.3, 1);
      const inner = this.curvePoints(0);
      ctx.beginPath();
      inner.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      strokePath(0.9, 1.5);
    } else {
      const d = this.dir();
      line(this.a.x, this.a.y, d.x, d.y, 0.9);
      if (this.kind === 'parallel') {
        // 평행선 자: 옆으로 흐린 안내선 몇 줄
        const gap = 80 / zoom;
        for (const k of [-3, -2, -1, 1, 2, 3]) {
          line(this.a.x - d.y * gap * k, this.a.y + d.x * gap * k, d.x, d.y, 0.2, 1);
        }
      }
    }
    ctx.restore();
  }

  handles() {
    if (!this.placed) return [];
    if (this.kind === 'perspective' && this.vp === 1) return ['a'];
    if (this.kind === 'perspective' && this.vp === 3 && this.d) return ['a', 'b', 'd'];
    if (this.kind === 'curve') { this.ensureCurve(); return ['a', 'c', 'b']; }
    return ['a', 'b'];
  }

  /** 화면 좌표 ctx 에 손잡이 그리기 */
  drawHandles(ctx, toScreen, size) {
    ctx.save();
    for (const k of this.handles()) {
      const q = toScreen(this[k]);
      const main = k === 'a';
      ctx.beginPath();
      if (k === 'c') ctx.rect(q.x - size * 0.8, q.y - size * 0.8, size * 1.6, size * 1.6);
      else ctx.arc(q.x, q.y, size, 0, Math.PI * 2);
      ctx.fillStyle = main ? VIOLET : '#ffffff';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = main ? '#ffffff' : VIOLET;
      ctx.stroke();
    }
    ctx.restore();
  }

  /** 화면 좌표 (sx,sy) 에서 무엇을 잡았는지: 'a' | 'b' | 'c' | 'body' | null */
  hitTest(toScreen, sx, sy, radius) {
    if (!this.placed) return null;
    for (const k of this.handles()) {
      const q = toScreen(this[k]);
      if (Math.hypot(q.x - sx, q.y - sy) <= radius) return k;
    }
    if (this.kind === 'radial' || this.kind === 'perspective') return null;
    if (this.kind === 'curve') {
      const pts = this.curvePoints(0).map(toScreen);
      return nearestOnPolyline(pts, { x: sx, y: sy }).d <= radius * 0.8 ? 'body' : null;
    }
    const qa = toScreen(this.a), qb = toScreen(this.b);
    const dx = qb.x - qa.x, dy = qb.y - qa.y;
    const L = Math.hypot(dx, dy) || 1;
    const dist = Math.abs((sx - qa.x) * dy - (sy - qa.y) * dx) / L;
    return dist <= radius * 0.8 ? 'body' : null;
  }
}
