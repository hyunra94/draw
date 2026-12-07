// 화면 표시: 확대/축소, 이동, 회전, 좌우 반전
import { makeCanvas } from './document.js';

export class Viewport {
  constructor(canvas) {
    this.canvas = canvas;
    // desynchronized: 화면 합성을 기다리지 않고 바로 표시 → 펜 지연 감소 (안드로이드/크롬)
    this.ctx = canvas.getContext('2d', { desynchronized: true, alpha: false });
    this.zoom = 1;
    this.rot = 0; // 라디안
    this.flip = false;
    this.panX = 0; // 화면 중앙 기준 이동량 (CSS px)
    this.panY = 0;
    this.cssW = 1;
    this.cssH = 1;
    this.dpr = window.devicePixelRatio || 1;
    this.checker = this.makeChecker();
  }

  makeChecker() {
    const c = makeCanvas(16, 16);
    const x = c.getContext('2d');
    x.fillStyle = '#ffffff';
    x.fillRect(0, 0, 16, 16);
    x.fillStyle = '#d6d6d6';
    x.fillRect(0, 0, 8, 8);
    x.fillRect(8, 8, 8, 8);
    return this.ctx.createPattern(c, 'repeat');
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = window.devicePixelRatio || 1;
    this.cssW = Math.max(1, r.width);
    this.cssH = Math.max(1, r.height);
    this.canvas.width = Math.round(this.cssW * this.dpr);
    this.canvas.height = Math.round(this.cssH * this.dpr);
  }

  /** 문서 좌표 → 화면(CSS px) 변환 행렬 */
  matrix(doc) {
    return new DOMMatrix()
      .translateSelf(this.cssW / 2 + this.panX, this.cssH / 2 + this.panY)
      .rotateSelf((this.rot * 180) / Math.PI)
      .scaleSelf(this.flip ? -this.zoom : this.zoom, this.zoom)
      .translateSelf(-doc.width / 2, -doc.height / 2);
  }

  toDoc(doc, sx, sy) {
    const p = this.matrix(doc).inverse().transformPoint(new DOMPoint(sx, sy));
    return { x: p.x, y: p.y };
  }

  fit(doc) {
    const margin = 40;
    const z = Math.min((this.cssW - margin * 2) / doc.width, (this.cssH - margin * 2) / doc.height);
    this.zoom = Math.max(0.02, Math.min(z, 1));
    this.panX = 0;
    this.panY = 0;
    this.rot = 0;
  }

  /** 화면 위의 한 점(sx,sy)을 고정한 채로 확대/축소 */
  zoomAt(doc, factor, sx, sy) {
    const before = this.toDoc(doc, sx, sy);
    this.zoom = Math.max(0.02, Math.min(64, this.zoom * factor));
    const m = this.matrix(doc);
    const after = m.transformPoint(new DOMPoint(before.x, before.y));
    this.panX += sx - after.x;
    this.panY += sy - after.y;
  }

  /** 화면 중앙 기준 회전 */
  rotateBy(doc, rad) {
    const cx = this.cssW / 2;
    const cy = this.cssH / 2;
    const center = this.toDoc(doc, cx, cy);
    this.rot = normalizeAngle(this.rot + rad);
    const p = this.matrix(doc).transformPoint(new DOMPoint(center.x, center.y));
    this.panX += cx - p.x;
    this.panY += cy - p.y;
  }

  setRotation(doc, rad) {
    this.rotateBy(doc, rad - this.rot);
  }

  toggleFlip(doc) {
    const cx = this.cssW / 2;
    const cy = this.cssH / 2;
    const center = this.toDoc(doc, cx, cy);
    this.flip = !this.flip;
    const p = this.matrix(doc).transformPoint(new DOMPoint(center.x, center.y));
    this.panX += cx - p.x;
    this.panY += cy - p.y;
  }

  /** 문서 좌표 → 화면 CSS px 좌표 변환 함수 */
  screenMapper(doc) {
    const m = this.matrix(doc);
    return (p) => {
      const q = m.transformPoint(new DOMPoint(p.x, p.y));
      return { x: q.x, y: q.y };
    };
  }

  /**
   * override: 특정 레이어 대신 그릴 캔버스
   * docOverlay(ctx): 문서 좌표로 그릴 것 (선택 영역 점선 등)
   * screenOverlay(ctx): 화면 좌표(CSS px)로 그릴 것 (변형 손잡이 등)
   */
  render(doc, override, docOverlay, screenOverlay, opts) {
    this._render(doc, override, opts);
    const ctx = this.ctx;
    const d = this.dpr;
    if (docOverlay) {
      const m = this.matrix(doc);
      ctx.setTransform(m.a * d, m.b * d, m.c * d, m.d * d, m.e * d, m.f * d);
      docOverlay(ctx);
    }
    if (screenOverlay) {
      ctx.setTransform(d, 0, 0, d, 0, 0);
      screenOverlay(ctx);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  _render(doc, override, opts) {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#45474d';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);

    const m = this.matrix(doc);
    const d = this.dpr;
    ctx.setTransform(m.a * d, m.b * d, m.c * d, m.d * d, m.e * d, m.f * d);

    // 그림자 + 투명 배경 체크무늬
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 16;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, doc.width, doc.height);
    ctx.restore();
    ctx.fillStyle = this.checker;
    ctx.fillRect(0, 0, doc.width, doc.height);

    const pixelView = this.zoom >= 2;
    ctx.imageSmoothingEnabled = !pixelView;
    ctx.imageSmoothingQuality = 'high';
    doc.composite(ctx, override, opts);
    ctx.imageSmoothingEnabled = true;
  }
}

function normalizeAngle(a) {
  const t = Math.PI * 2;
  a = a % t;
  if (a > Math.PI) a -= t;
  if (a <= -Math.PI) a += t;
  return a;
}
