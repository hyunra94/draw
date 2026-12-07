// HSV 색 선택기 (채도/명도 사각형 + 색상 막대 + HEX 입력)
import { makeCanvas } from './document.js';

export class ColorPicker {
  constructor(container, onChange) {
    this.onChange = onChange;
    this.h = 0; this.s = 0; this.v = 0;

    const left = document.createElement('div');
    this.sv = makeCanvas(200, 150);
    this.hue = makeCanvas(22, 150);
    const row = document.createElement('div');
    row.style.display = 'flex';
    row.style.gap = '8px';
    row.append(this.sv, this.hue);
    left.append(row);

    const hexRow = document.createElement('div');
    hexRow.className = 'hex-row';
    this.preview = document.createElement('div');
    Object.assign(this.preview.style, { width: '28px', height: '20px', border: '1px solid #000', borderRadius: '3px' });
    this.hex = document.createElement('input');
    this.hex.className = 'hex';
    this.hex.spellcheck = false;
    hexRow.append(this.preview, this.hex);
    left.append(hexRow);
    container.append(left);

    this.hex.addEventListener('change', () => {
      const v = this.hex.value.trim();
      const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(v);
      if (!m) { this.syncInputs(); return; }
      let h = m[1];
      if (h.length === 3) h = h.split('').map((c) => c + c).join('');
      this.setColor('#' + h.toLowerCase(), true);
    });
    this.hex.addEventListener('keydown', (e) => e.stopPropagation());

    this.bindDrag(this.sv, (x, y) => {
      this.s = clamp01(x / this.sv.width);
      this.v = 1 - clamp01(y / this.sv.height);
      this.update(true);
    });
    this.bindDrag(this.hue, (_x, y) => {
      this.h = clamp01(y / this.hue.height) * 360;
      this.update(true);
    });
  }

  bindDrag(el, fn) {
    const handle = (e) => {
      const r = el.getBoundingClientRect();
      fn(((e.clientX - r.left) / r.width) * el.width, ((e.clientY - r.top) / r.height) * el.height);
    };
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      handle(e);
      const move = (ev) => handle(ev);
      const up = () => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        this.onCommit?.(this.color);
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
    });
  }

  get color() {
    return hsvToHex(this.h, this.s, this.v);
  }

  setColor(hex, emit = false) {
    const [h, s, v] = hexToHsv(hex);
    // 무채색일 때 색상값 유지
    if (s > 0 && v > 0) this.h = h;
    this.s = s;
    this.v = v;
    this.update(emit);
    if (emit) this.onCommit?.(this.color);
  }

  update(emit) {
    this.drawSV();
    this.drawHue();
    this.syncInputs();
    if (emit) this.onChange?.(this.color);
  }

  syncInputs() {
    this.hex.value = this.color;
    this.preview.style.background = this.color;
  }

  drawSV() {
    const c = this.sv.getContext('2d');
    const w = this.sv.width, h = this.sv.height;
    c.fillStyle = hsvToHex(this.h, 1, 1);
    c.fillRect(0, 0, w, h);
    const gw = c.createLinearGradient(0, 0, w, 0);
    gw.addColorStop(0, 'rgba(255,255,255,1)');
    gw.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = gw;
    c.fillRect(0, 0, w, h);
    const gb = c.createLinearGradient(0, 0, 0, h);
    gb.addColorStop(0, 'rgba(0,0,0,0)');
    gb.addColorStop(1, 'rgba(0,0,0,1)');
    c.fillStyle = gb;
    c.fillRect(0, 0, w, h);
    const x = this.s * w, y = (1 - this.v) * h;
    c.lineWidth = 2;
    c.strokeStyle = this.v > 0.5 ? '#000' : '#fff';
    c.beginPath();
    c.arc(x, y, 5, 0, Math.PI * 2);
    c.stroke();
  }

  drawHue() {
    const c = this.hue.getContext('2d');
    const w = this.hue.width, h = this.hue.height;
    const g = c.createLinearGradient(0, 0, 0, h);
    for (let i = 0; i <= 6; i++) g.addColorStop(i / 6, hsvToHex(i * 60, 1, 1));
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    const y = (this.h / 360) * h;
    c.fillStyle = '#fff';
    c.strokeStyle = '#000';
    c.fillRect(0, y - 2, w, 4);
    c.strokeRect(0.5, y - 2.5, w - 1, 5);
  }
}

function clamp01(v) { return Math.max(0, Math.min(1, v)); }

export function hsvToHex(h, s, v) {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  const to = (x) => Math.round(x * 255).toString(16).padStart(2, '0');
  return `#${to(f(5))}${to(f(3))}${to(f(1))}`;
}

export function hexToHsv(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max ? d / max : 0, max];
}

export function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('');
}
