// 레이어 패널 UI: 목록, 드래그로 순서 바꾸기, 속성
import { BLEND_MODES } from './document.js';
import { icon } from './icons.js';

const blendName = Object.fromEntries(BLEND_MODES);
const DRAG_START = 6; // 이만큼 움직이면 드래그 시작 (px)

export class LayersPanel {
  /**
   * cb: { select(index), selectFolder(folder), move(from, to, folder), toggleVisible(layerOrFolder),
   *       toggleCollapse(folder), rename(layerOrFolder, name),
   *       setOpacity(target, v, final), setBlend(target, mode), setLockAlpha(layer, on), setClip(layer, on) }
   * 폴더가 선택돼 있으면 불투명도/합성 모드는 폴더에 적용됨
   */
  constructor(cb) {
    this.cb = cb;
    this.doc = null;
    this.list = document.getElementById('layerList');
    this.blend = document.getElementById('layerBlend');
    this.opacity = document.getElementById('layerOpacity');
    this.opacityVal = document.getElementById('layerOpacityVal');
    this.lockAlpha = document.getElementById('layerLockAlpha');
    this.clip = document.getElementById('layerClip');
    this.thumbs = new Map(); // layer.id → canvas
    this.drag = null;

    for (const [value, label] of BLEND_MODES) {
      const o = document.createElement('option');
      o.value = value;
      o.textContent = label;
      this.blend.append(o);
    }
    this.blend.addEventListener('change', () => this.cb.setBlend(this.target(), this.blend.value));
    this.opacity.addEventListener('input', () => {
      this.opacityVal.textContent = this.opacity.value + '%';
      this.cb.setOpacity(this.target(), this.opacity.value / 100, false);
    });
    this.opacity.addEventListener('change', () => this.cb.setOpacity(this.target(), this.opacity.value / 100, true));
    this.lockAlpha.addEventListener('change', () => this.cb.setLockAlpha(this.doc.active, this.lockAlpha.checked));
    this.clip.addEventListener('change', () => this.cb.setClip(this.doc.active, this.clip.checked));

    this.list.addEventListener('pointermove', (e) => this.onDragMove(e));
    this.list.addEventListener('pointerup', (e) => this.onDragEnd(e));
    this.list.addEventListener('pointercancel', () => this.cancelDrag());
  }

  /** 속성을 바꿀 대상: 선택된 폴더, 없으면 선택된 레이어 */
  target() {
    return this.doc.activeFolder ?? this.doc.active;
  }

  setDoc(doc) {
    this.doc = doc;
    this.thumbs.clear();
    this.render();
  }

  render() {
    const doc = this.doc;
    this.list.innerHTML = '';
    let prevFolder = null;
    for (let i = doc.layers.length - 1; i >= 0; i--) {
      const layer = doc.layers[i];
      const f = layer.folder;
      if (f && f !== prevFolder) this.list.append(this.folderRow(f, i));
      prevFolder = f;
      if (f && f.collapsed) continue;
      const row = document.createElement('div');
      const selected = i === doc.activeIndex && !doc.activeFolder;
      row.className = 'layer' + (selected ? ' active' : '') + (layer.clip && i > 0 ? ' clipped' : '') +
        (f ? ' in-folder' : '') + (f && !f.visible ? ' folder-hidden' : '') + (f?.anim && !doc.celShown(layer) ? ' cel-off' : '');
      row.dataset.index = i;

      const eye = document.createElement('div');
      eye.className = 'eye' + (layer.visible ? '' : ' off');
      eye.innerHTML = icon(layer.visible ? 'eye' : 'eyeOff', 18);
      eye.title = '보이기/숨기기';
      eye.addEventListener('click', (e) => {
        e.stopPropagation();
        this.cb.toggleVisible(layer);
      });

      const clipMark = document.createElement('div');
      clipMark.className = 'clip-mark';
      if (layer.clip && i > 0) clipMark.innerHTML = icon('clipArrow', 14);

      const thumb = this.thumbFor(layer);

      const meta = document.createElement('div');
      meta.className = 'meta';
      const name = document.createElement('div');
      name.className = 'name';
      name.textContent = layer.name;
      if (layer.lockAlpha && !layer.vector) name.insertAdjacentHTML('beforeend', icon('lock', 12));
      if (layer.vector) name.insertAdjacentHTML('beforeend', `<span class="vec-mark" title="벡터 레이어">${icon('vector', 13)}</span>`);
      if (layer.comic) {
        const k = layer.comic.kind === 'frames' ? ['frame', '컷 레이어'] : ['balloon', '말풍선 레이어'];
        name.insertAdjacentHTML('beforeend', `<span class="vec-mark" title="${k[1]}">${icon(k[0], 13)}</span>`);
      }
      const sub = document.createElement('div');
      sub.className = 'sub';
      sub.textContent = `${blendName[layer.blend]} · ${Math.round(layer.opacity * 100)}%` + (layer.clip && i > 0 ? ' · 클리핑' : '') + (layer.vector ? ' · 벡터' : '') +
        (layer.comic ? (layer.comic.kind === 'frames' ? ' · 컷' : ' · 말풍선') : '') + (layer.tone ? ' · 톤' : '') +
        (f?.anim && !layer.clip ? ` · ${Math.max(1, layer.hold | 0)}프레임` : '');
      meta.append(name, sub);

      name.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        this.startRename(layer, name);
      });

      const grip = document.createElement('div');
      grip.className = 'grip';
      grip.title = '끌어서 순서 바꾸기';
      grip.innerHTML = icon('grip', 16);

      row.append(eye, clipMark, thumb, meta, grip);
      row.addEventListener('pointerdown', (e) => this.onDragStart(e, row, i));
      row.addEventListener('click', () => {
        if (this.suppressClick) { this.suppressClick = false; return; }
        this.cb.select(i);
      });
      this.list.append(row);
    }
    this.syncProps();
  }

  /** 폴더 머리줄. topIndex = 폴더의 맨 위 레이어 번호 */
  folderRow(folder, topIndex) {
    const row = document.createElement('div');
    row.className = 'layer folder-row' + (this.doc.activeFolder === folder ? ' active' : '');
    row.dataset.index = topIndex;
    row.dataset.folder = folder.id;

    const chev = document.createElement('div');
    chev.className = 'chev';
    chev.innerHTML = icon(folder.collapsed ? 'chevronRight' : 'chevronDown', 16);
    chev.title = folder.collapsed ? '펼치기' : '접기';
    chev.addEventListener('click', (e) => { e.stopPropagation(); this.cb.toggleCollapse(folder); });

    const eye = document.createElement('div');
    eye.className = 'eye' + (folder.visible ? '' : ' off');
    eye.innerHTML = icon(folder.visible ? 'eye' : 'eyeOff', 18);
    eye.title = '폴더 보이기/숨기기';
    eye.addEventListener('click', (e) => { e.stopPropagation(); this.cb.toggleVisible(folder); });

    const ficon = document.createElement('div');
    ficon.className = 'folder-icon';
    ficon.innerHTML = icon(folder.anim ? 'film' : 'folder', 20);
    if (folder.anim) ficon.title = '애니메이션 폴더: 안의 레이어 하나하나가 한 장면';

    const meta = document.createElement('div');
    meta.className = 'meta';
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = folder.name;
    const count = this.doc.layers.filter((l) => l.folder === folder).length;
    const sub = document.createElement('div');
    sub.className = 'sub';
    sub.textContent = folder.anim
      ? `애니메이션 · 장면 ${this.doc.cels(folder).length}개 · ${this.doc.folderFrames(folder)}프레임`
      : `${folder.panel ? '칸 폴더 · ' : ''}${blendName[folder.blend]} · ${Math.round(folder.opacity * 100)}% · 레이어 ${count}개`;
    meta.append(name, sub);
    name.addEventListener('dblclick', (e) => { e.stopPropagation(); this.startRename(folder, name); });

    row.append(eye, chev, ficon, meta);
    row.addEventListener('click', () => {
      if (this.suppressClick) { this.suppressClick = false; return; }
      this.cb.selectFolder(folder);
    });
    return row;
  }

  startRename(layer, nameEl) {
    const input = document.createElement('input');
    input.className = 'rename';
    input.value = layer.name;
    nameEl.replaceWith(input);
    input.focus();
    input.select();
    let finished = false;
    const done = (ok) => {
      if (finished) return;
      finished = true;
      if (ok && input.value.trim()) this.cb.rename(layer, input.value.trim());
      else this.render();
    };
    input.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Enter') done(true);
      if (ev.key === 'Escape') done(false);
    });
    input.addEventListener('blur', () => done(true));
  }

  // ---------- 드래그로 순서 바꾸기
  // 마우스/펜: 줄 어디서든 끌기. 손가락: 오른쪽 손잡이(⋮⋮)에서만 (목록 스크롤과 구분)
  onDragStart(e, row, index) {
    if (e.button !== 0 || e.target.closest('.eye, input')) return;
    if (e.pointerType === 'touch' && !e.target.closest('.grip')) return;
    this.drag = { id: e.pointerId, from: index, row, y0: e.clientY, active: false, target: null };
  }

  onDragMove(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    if (!d.active) {
      if (Math.abs(e.clientY - d.y0) < DRAG_START) return;
      d.active = true;
      d.row.classList.add('dragging');
      // 드래그가 시작된 뒤에만 포인터를 붙잡음 (그냥 클릭은 줄 선택으로 동작하게)
      try { this.list.setPointerCapture(e.pointerId); } catch { /* 무시 */ }
    }
    e.preventDefault();
    this.clearDropMarks();
    const rows = [...this.list.querySelectorAll('.layer')];
    let target = null;
    for (const r of rows) {
      const b = r.getBoundingClientRect();
      if (e.clientY < b.top + b.height / 2) { target = { row: r, above: true }; break; }
    }
    if (!target && rows.length) target = { row: rows[rows.length - 1], above: false };
    if (target) target.row.classList.add(target.above ? 'drop-above' : 'drop-below');
    d.target = target;
    // 목록 끝에서 자동 스크롤
    const lb = this.list.getBoundingClientRect();
    if (e.clientY < lb.top + 20) this.list.scrollTop -= 8;
    else if (e.clientY > lb.bottom - 20) this.list.scrollTop += 8;
  }

  onDragEnd(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    this.drag = null;
    if (!d.active) return; // 그냥 클릭
    this.suppressClick = true;
    setTimeout(() => (this.suppressClick = false), 0);
    this.clearDropMarks();
    d.row.classList.remove('dragging');
    if (!d.target) return;
    const tr = d.target.row;
    const k = Number(tr.dataset.index);
    const from = d.from;
    const L = this.doc.layers;
    // 목록은 위가 큰 번호. '위에 놓기' = k 바로 위, '아래에 놓기' = k 바로 아래
    let above = d.target.above;
    let folder;
    if (tr.dataset.folder) {
      // 폴더 머리줄: 위에 놓으면 폴더 밖(위), 아래에 놓으면 폴더 안 맨 위
      folder = above ? null : L[k].folder;
      above = true;
    } else {
      folder = L[k].folder;
    }
    let to;
    if (above) to = from > k ? k + 1 : k;
    else to = from > k ? k : k - 1;
    if (to < 0 || to >= L.length) return;
    if (to !== from || folder !== L[from].folder) this.cb.move(from, to, folder);
  }

  cancelDrag() {
    if (!this.drag) return;
    this.drag.row.classList.remove('dragging');
    this.drag = null;
    this.clearDropMarks();
  }

  clearDropMarks() {
    this.list.querySelectorAll('.drop-above, .drop-below').forEach((r) => r.classList.remove('drop-above', 'drop-below'));
  }

  syncProps() {
    const t = this.target();
    if (!t) return;
    const isFolder = !!this.doc.activeFolder;
    this.blend.value = t.blend;
    this.opacity.value = Math.round(t.opacity * 100);
    this.opacityVal.textContent = this.opacity.value + '%';
    this.lockAlpha.checked = !isFolder && !t.vector && !t.comic && t.lockAlpha;
    this.clip.checked = !isFolder && t.clip;
    this.lockAlpha.disabled = isFolder || !!t.vector || !!t.comic;
    this.clip.disabled = isFolder || this.doc.activeIndex === 0;
  }

  thumbFor(layer) {
    let c = this.thumbs.get(layer.id);
    if (!c) {
      c = document.createElement('canvas');
      c.className = 'thumb';
      const ratio = layer.canvas.width / layer.canvas.height;
      c.width = ratio > 44 / 32 ? 88 : Math.round(64 * ratio);
      c.height = ratio > 44 / 32 ? Math.round(88 / ratio) : 64;
      this.thumbs.set(layer.id, c);
    }
    this.drawThumb(layer, c);
    return c;
  }

  drawThumb(layer, c = this.thumbs.get(layer.id)) {
    if (!c) return;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(layer.canvas, 0, 0, c.width, c.height);
  }

  refreshThumb(layer) {
    this.drawThumb(layer);
  }
}
