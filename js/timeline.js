// 타임라인 패널: 애니메이션 폴더마다 한 줄, 셀은 길이(프레임 수)만큼 넓은 칸
import { icon } from './icons.js';
import { bufferNow, soundPeaks } from './sound.js';

const CW = 46; // 한 프레임 칸 너비 (px)
const LW = 110; // 왼쪽 폴더 이름 칸 너비

export class Timeline {
  /**
   * cb: { setFrame(f), selectCel(layer), play(), cmd(name), setAnim(key, value),
   *       moveCel(folder, cel, k), setHold(cel, before, after), setSoundOffset(before, after) }
   */
  constructor(root, cb) {
    this.root = root;
    this.cb = cb;
    this.doc = null;
    this.playing = false;
    this.queued = false;

    root.innerHTML = `
      <div class="tl-bar">
        <button data-tl="first" title="처음으로">${icon('skipBack', 17)}</button>
        <button data-tl="prev" title="앞 프레임 (,)">${icon('stepBack', 17)}</button>
        <button data-tl="play" class="tl-play" title="재생 / 정지 (P)">${icon('play', 17)}</button>
        <button data-tl="next" title="다음 프레임 (.)">${icon('stepForward', 17)}</button>
        <span class="tl-frame"></span>
        <span class="tl-sep"></span>
        <label title="1초에 몇 프레임">속도 <input type="number" class="tl-fps" min="1" max="60" step="1"> fps</label>
        <label class="check"><input type="checkbox" class="tl-loop"> 반복</label>
        <label class="check" title="앞 장면(빨강)과 다음 장면(파랑)을 흐리게 겹쳐 보기"><input type="checkbox" class="tl-onion"> 어니언</label>
        <span class="tl-sep"></span>
        <button data-tl="frameAdd" title="빈 프레임 추가 (지금 프레임 다음에)">${icon('plus', 16)}<span>추가</span></button>
        <button data-tl="frameDup" title="지금 프레임 복제">${icon('copy', 16)}<span>복제</span></button>
        <button data-tl="frameDelete" title="지금 프레임 삭제">${icon('trash', 16)}<span>삭제</span></button>
        <span class="tl-sep"></span>
        <span class="tl-hold-label">길이</span>
        <button data-tl="holdDec" title="이 셀을 1프레임 짧게">−</button>
        <span class="tl-hold"></span>
        <button data-tl="holdInc" title="이 셀을 1프레임 길게">+</button>
        <span class="tl-grow"></span>
        <button data-tl="soundAdd" title="소리 파일 넣기 (MP3·WAV·OGG 등). 재생과 동영상 내보내기에 함께 들어가요">${icon('music', 16)}<span>소리</span></button>
        <button data-tl="animNew" title="새 애니메이션 폴더 (선택한 폴더가 있으면 애니메이션 폴더로 바꿈)">${icon('film', 16)}<span>새 애니메이션</span></button>
        <button data-tl="close" title="타임라인 닫기">${icon('close', 16)}</button>
      </div>
      <div class="tl-body">
        <div class="tl-scroll">
          <div class="tl-ruler"></div>
          <div class="tl-rows"></div>
          <div class="tl-head"></div>
        </div>
        <div class="tl-empty">애니메이션 폴더가 없어요. <b>새 애니메이션</b>을 누르면 폴더와 첫 장면이 만들어지고, 그 안의 레이어 하나하나가 한 장면이 돼요.</div>
      </div>`;
    this.$ = (s) => root.querySelector(s);
    root.addEventListener('pointerdown', (e) => e.stopPropagation());
    root.addEventListener('keydown', (e) => { if (e.target.tagName === 'INPUT') e.stopPropagation(); });
    root.querySelectorAll('[data-tl]').forEach((b) => b.addEventListener('click', () => {
      const n = b.dataset.tl;
      const d = this.doc;
      if (n === 'first') cb.setFrame(0);
      else if (n === 'prev') cb.setFrame(d.anim.frame - 1, true);
      else if (n === 'next') cb.setFrame(d.anim.frame + 1, true);
      else if (n === 'play') cb.play();
      else cb.cmd(n);
    }));
    const fps = this.$('.tl-fps');
    fps.addEventListener('change', () => {
      const v = Math.max(1, Math.min(60, Math.round(+fps.value) || 12));
      fps.value = v;
      cb.setAnim('fps', v);
    });
    this.$('.tl-loop').addEventListener('change', (e) => cb.setAnim('loop', e.target.checked));
    this.$('.tl-onion').addEventListener('change', (e) => cb.setAnim('onion', e.target.checked));

    // 눈금자를 누르거나 끌면 그 프레임으로
    const ruler = this.$('.tl-ruler');
    const scrub = (e) => {
      const r = ruler.getBoundingClientRect();
      this.cb.setFrame(Math.max(0, Math.floor((e.clientX - r.left - LW) / CW)));
    };
    ruler.addEventListener('pointerdown', (e) => { ruler.setPointerCapture(e.pointerId); this.scrubbing = true; scrub(e); });
    ruler.addEventListener('pointermove', (e) => { if (this.scrubbing) scrub(e); });
    ruler.addEventListener('pointerup', () => { this.scrubbing = false; });
    ruler.addEventListener('pointercancel', () => { this.scrubbing = false; });
  }

  get shown() { return !this.root.hidden; }

  setDoc(doc) {
    this.doc = doc;
    this.render();
  }

  /** 여러 번 불러도 한 번만 다시 그림 */
  scheduleRender() {
    if (this.queued || !this.shown) return;
    this.queued = true;
    requestAnimationFrame(() => { this.queued = false; this.render(); });
  }

  /** 지금 다루는 애니메이션 폴더: 선택한 레이어의 폴더, 없으면 맨 위 애니메이션 폴더 */
  target() {
    const d = this.doc;
    const f = d.activeFolder ?? d.active?.folder;
    if (f?.anim) return f;
    const all = d.animFolders();
    return all[all.length - 1] ?? null;
  }

  render() {
    const d = this.doc;
    if (!d || !this.shown) return;
    const a = d.anim;
    const total = d.frameCount();
    if (a.frame >= total) a.frame = total - 1;
    this.$('.tl-fps').value = a.fps;
    this.$('.tl-loop').checked = a.loop;
    this.$('.tl-onion').checked = a.onion;
    const folders = d.animFolders().slice().reverse(); // 위 폴더부터
    this.root.classList.toggle('empty', !folders.length);

    const snd = d.sound;
    const buf = bufferNow(snd);
    if (snd && !buf) setTimeout(() => this.scheduleRender(), 150); // 소리를 푸는 중이면 조금 뒤 다시
    const sndFrames = buf ? Math.ceil(buf.duration * a.fps) : 0;
    const span = Math.max(total, snd ? snd.offset + sndFrames : 0);
    const width = LW + (span + 4) * CW;
    const ruler = this.$('.tl-ruler');
    ruler.innerHTML = '';
    ruler.style.width = width + 'px';
    for (let i = 0; i < span + 4; i++) {
      const t = document.createElement('div');
      t.className = 'tl-tick' + (i >= total ? ' over' : '');
      t.style.left = LW + i * CW + 'px';
      t.textContent = i + 1;
      ruler.append(t);
    }

    const rows = this.$('.tl-rows');
    rows.innerHTML = '';
    rows.style.width = width + 'px';
    this.cells = [];
    const target = this.target();
    for (const f of folders) {
      const row = document.createElement('div');
      row.className = 'tl-row' + (f === target ? ' target' : '') + (f.visible ? '' : ' hidden-folder');
      const label = document.createElement('div');
      label.className = 'tl-label';
      label.textContent = f.name;
      label.title = f.name;
      row.append(label);
      let t = 0;
      for (const cel of d.cels(f)) {
        const hold = Math.max(1, cel.hold | 0);
        const c = document.createElement('div');
        c.className = 'tl-cel';
        c.style.left = LW + t * CW + 'px';
        c.style.width = hold * CW - 3 + 'px';
        const th = document.createElement('canvas');
        const tw = Math.min(hold * CW - 11, Math.round(30 * d.width / d.height));
        th.width = Math.max(8, tw);
        th.height = 30;
        this.drawThumb(th, cel);
        const num = document.createElement('span');
        num.textContent = cel.name;
        c.append(th, num);
        c.title = `${cel.name} · ${hold}프레임`;
        const start = t;
        const grip = document.createElement('div');
        grip.className = 'tl-grip';
        grip.title = '끌어서 길이 바꾸기';
        c.append(grip);
        const info = { el: c, folder: f, cel, start, end: start + hold, hold, thumb: th, row };
        c.addEventListener('pointerdown', (e) => this.celDown(e, info, e.target === grip));
        row.append(c);
        this.cells.push(info);
        t += hold;
      }
      rows.append(row);
    }
    if (snd) rows.append(this.soundRow(snd, buf, sndFrames));
    this.updateFrame();
  }

  /** 소리 줄: 파형을 끌어서 시작 위치 바꾸기 */
  soundRow(snd, buf, frames) {
    const row = document.createElement('div');
    row.className = 'tl-row tl-sound-row' + (snd.muted ? ' muted' : '');
    const label = document.createElement('div');
    label.className = 'tl-label tl-sound-label';
    label.innerHTML = `<span class="tl-sound-name" title="${snd.name.replace(/["<>&]/g, '')}">${icon('music', 13)}</span>`
      + `<button data-snd="mute" title="${snd.muted ? '소리 켜기' : '소리 끄기'}">${icon(snd.muted ? 'volumeOff' : 'volume', 14)}</button>`
      + `<button data-snd="remove" title="소리 빼기">${icon('close', 13)}</button>`;
    label.querySelector('[data-snd=mute]').addEventListener('click', () => this.cb.cmd('soundMute'));
    label.querySelector('[data-snd=remove]').addEventListener('click', () => this.cb.cmd('soundRemove'));
    row.append(label);
    const clip = document.createElement('div');
    clip.className = 'tl-sound';
    clip.title = `${snd.name} · ${snd.offset + 1}프레임부터 · 끌어서 옮기기`;
    const w = Math.max(CW, frames * CW) - 3;
    clip.style.left = LW + snd.offset * CW + 'px';
    clip.style.width = w + 'px';
    const name = document.createElement('span');
    name.textContent = snd.name;
    if (buf) {
      const cv = document.createElement('canvas');
      cv.width = Math.min(w, 16000);
      cv.height = 34;
      cv.style.width = w + 'px';
      const g = cv.getContext('2d');
      const peaks = soundPeaks(snd, buf, cv.width);
      g.fillStyle = '#7fb3f0';
      for (let i = 0; i < peaks.length; i++) {
        const h = Math.max(1, peaks[i] * 30);
        g.fillRect(i, 17 - h / 2, 1, h);
      }
      clip.append(cv);
    } else name.textContent += ' (읽는 중…)';
    clip.append(name);
    clip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      clip.setPointerCapture(e.pointerId);
      const x0 = e.clientX, o0 = snd.offset;
      let o = o0;
      const move = (ev) => {
        o = Math.max(0, o0 + Math.round((ev.clientX - x0) / CW));
        clip.style.left = LW + o * CW + 'px';
      };
      const up = () => {
        clip.removeEventListener('pointermove', move);
        clip.removeEventListener('pointerup', up);
        clip.removeEventListener('pointercancel', up);
        if (o !== o0) this.cb.setSoundOffset(o0, o);
      };
      clip.addEventListener('pointermove', move);
      clip.addEventListener('pointerup', up);
      clip.addEventListener('pointercancel', up);
    });
    row.append(clip);
    return row;
  }

  /**
   * 셀 누르기: 그냥 떼면 선택, 옆으로 끌면 순서 바꾸기, 오른쪽 끝(grip)을 끌면 길이 바꾸기
   */
  celDown(e, info, onGrip) {
    e.preventDefault();
    const el = info.el;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    let mode = onGrip ? 'hold' : 'press';
    let hold = info.hold, k = -1, marker = null;
    const others = this.cells.filter((c) => c.folder === info.folder && c !== info);
    const move = (ev) => {
      const dx = ev.clientX - x0;
      if (mode === 'hold') {
        hold = Math.max(1, Math.min(999, info.hold + Math.round(dx / CW)));
        el.style.width = hold * CW - 3 + 'px';
        el.title = `${hold}프레임`;
        this.$('.tl-hold').textContent = hold;
        return;
      }
      if (mode === 'press' && Math.abs(dx) < 6) return;
      if (mode === 'press') {
        mode = 'move';
        el.classList.add('dragging');
        marker = document.createElement('div');
        marker.className = 'tl-drop';
        info.row.append(marker);
      }
      el.style.transform = `translateX(${dx}px)`;
      const center = info.start + dx / CW + info.hold / 2;
      k = others.filter((c) => (c.start + c.end) / 2 < center).length;
      const at = others.slice(0, k).reduce((t, c) => t + c.hold, 0);
      marker.style.left = LW + at * CW - 2 + 'px';
    };
    const up = (ev) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      const cancel = ev.type === 'pointercancel';
      if (mode === 'press' && !cancel) this.cb.selectCel(info.cel, info.start);
      else if (mode === 'hold' && hold !== info.hold && !cancel) this.cb.setHold(info.cel, info.hold, hold);
      else if (mode === 'move' && !cancel && k >= 0 && k !== this.cells.filter((c) => c.folder === info.folder).indexOf(info)) this.cb.moveCel(info.folder, info.cel, k);
      else this.render();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }

  drawThumb(cv, cel) {
    const c = cv.getContext('2d');
    c.fillStyle = '#fff';
    c.fillRect(0, 0, cv.width, cv.height);
    const d = this.doc;
    const k = Math.min(cv.width / d.width, cv.height / d.height);
    const w = d.width * k, h = d.height * k;
    c.drawImage(cel.canvas, (cv.width - w) / 2, (cv.height - h) / 2, w, h);
  }

  refreshThumbs() {
    for (const c of this.cells ?? []) this.drawThumb(c.thumb, c.cel);
  }

  /** 재생 위치와 강조만 갱신 (재생 중 매 프레임) */
  updateFrame() {
    const d = this.doc;
    if (!d || !this.shown) return;
    const f = d.anim.frame;
    const total = d.frameCount();
    this.$('.tl-frame').textContent = `${f + 1} / ${total}`;
    const head = this.$('.tl-head');
    head.style.left = LW + f * CW + 'px';
    head.style.width = CW + 'px';
    for (const c of this.cells ?? []) c.el.classList.toggle('current', f >= c.start && f < c.end);
    const target = this.target();
    const cel = target ? d.celAt(target) : null;
    this.$('.tl-hold').textContent = cel ? `${Math.max(1, cel.hold | 0)}` : '–';
    this.$('.tl-play').innerHTML = icon(this.playing ? 'pause' : 'play', 17);
    this.$('.tl-play').classList.toggle('active', this.playing);
    // 재생 위치가 보이게 스크롤
    const sc = this.$('.tl-scroll');
    const x = LW + f * CW;
    if (x < sc.scrollLeft + LW || x + CW > sc.scrollLeft + sc.clientWidth) sc.scrollLeft = Math.max(0, x - sc.clientWidth / 2);
  }
}
