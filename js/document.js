// 문서(캔버스)와 레이어 모델
let nextLayerId = 1;

export const BLEND_MODES = [
  ['source-over', '표준'],
  ['multiply', '곱하기'],
  ['screen', '스크린'],
  ['overlay', '오버레이'],
  ['darken', '어둡게'],
  ['lighten', '밝게'],
  ['color-dodge', '컬러 닷지'],
  ['color-burn', '컬러 번'],
  ['hard-light', '하드 라이트'],
  ['soft-light', '소프트 라이트'],
  ['difference', '차이'],
  ['hue', '색조'],
  ['saturation', '채도'],
  ['color', '컬러'],
  ['luminosity', '휘도'],
];

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

let nextFolderId = 1;

/**
 * 레이어 폴더. 레이어 목록은 한 줄 그대로 두고, 레이어마다 layer.folder 로 소속을 표시.
 * 같은 폴더의 레이어는 목록에서 항상 붙어 있음. (폴더 안의 폴더는 아직 없음)
 */
export class Folder {
  constructor(name) {
    this.id = nextFolderId++;
    this.name = name;
    this.visible = true;
    this.opacity = 1;
    this.blend = 'source-over';
    this.collapsed = false;
    this.anim = false; // 애니메이션 폴더: 안의 레이어 하나하나가 한 장면(셀). 지금 프레임의 셀만 보임
    this.panel = null; // 칸 폴더: [[x,y],...] 이 칸 모양 밖으로 나간 그림은 보이지 않음 (만화)
  }
}

/** 애니메이션 설정 기본값 */
export function defaultAnim() {
  return { frame: 0, fps: 12, loop: true, onion: false, onionPrev: 1, onionNext: 1, onionOpacity: 0.35 };
}

export class Layer {
  constructor(width, height, name) {
    this.id = nextLayerId++;
    this.name = name;
    this.canvas = makeCanvas(width, height);
    // GPU 가속 유지를 위해 willReadFrequently 는 쓰지 않음 (픽셀 읽기는 획 끝날 때만)
    this.ctx = this.canvas.getContext('2d');
    this.visible = true;
    this.opacity = 1;
    this.blend = 'source-over';
    this.lockAlpha = false;
    this.clip = false; // true: 바로 아래 레이어(기준 레이어)의 그림 범위 안에서만 보임
    this.folder = null; // 속한 폴더 (Folder) 또는 null
    this.comic = null; // 컷/말풍선 레이어면 { kind: 'frames' | 'balloons', ... } — 그림은 이 데이터에서 다시 그려짐
    this.tone = false; // 톤을 모아 두는 레이어
    this.vector = null; // 벡터 레이어면 { strokes: [기록...] } — 그림은 기록에서 다시 그려짐
    this.hold = 1; // 애니메이션 셀일 때 몇 프레임 동안 보일지
  }

  clone(name) {
    const l = new Layer(this.canvas.width, this.canvas.height, name ?? `${this.name} 복사`);
    l.ctx.drawImage(this.canvas, 0, 0);
    l.visible = this.visible;
    l.opacity = this.opacity;
    l.blend = this.blend;
    l.lockAlpha = this.lockAlpha;
    l.clip = this.clip;
    l.folder = this.folder;
    if (this.vector) l.vector = { strokes: this.vector.strokes.slice() };
    l.comic = this.comic;
    l.tone = this.tone;
    l.hold = this.hold;
    return l;
  }
}

export class Doc {
  constructor(width, height, { paper = true } = {}) {
    this.width = width;
    this.height = height;
    this.layers = []; // 0 = 가장 아래
    this.activeIndex = 0;
    this.activeFolder = null; // 폴더 줄을 선택했을 때
    this.layerCounter = 0;
    this.folderCounter = 0;
    this.anim = defaultAnim();
    this.sound = null; // 애니메이션 소리 (sound.js 참고)
    if (paper) {
      const p = new Layer(width, height, '용지');
      p.ctx.fillStyle = '#ffffff';
      p.ctx.fillRect(0, 0, width, height);
      this.layers.push(p);
    }
    this.layers.push(this.newLayer());
    this.activeIndex = this.layers.length - 1;
  }

  newLayer(name) {
    this.layerCounter++;
    return new Layer(this.width, this.height, name ?? `레이어 ${this.layerCounter}`);
  }

  newFolder(name) {
    this.folderCounter++;
    return new Folder(name ?? `폴더 ${this.folderCounter}`);
  }

  /** 폴더에 속한 레이어들의 [시작, 끝) 범위 */
  folderRange(folder) {
    const s = this.layers.findIndex((l) => l.folder === folder);
    if (s < 0) return null;
    let e = s;
    while (e < this.layers.length && this.layers[e].folder === folder) e++;
    return [s, e];
  }

  /** 목록에 실제로 있는 폴더들 (아래부터) */
  folders() {
    const out = [];
    for (const l of this.layers) if (l.folder && !out.includes(l.folder)) out.push(l.folder);
    return out;
  }

  // ---------------------------------------------------------------- 애니메이션
  /** 애니메이션 폴더들 (아래부터) */
  animFolders() {
    return this.folders().filter((f) => f.anim);
  }

  /** 애니메이션 폴더의 셀 (클리핑 레이어 제외, 아래 = 첫 장면) */
  cels(folder) {
    return this.layers.filter((l) => l.folder === folder && !l.clip);
  }

  /** 셀이 시작하는 프레임 번호 (0부터) */
  celStart(folder, cel) {
    let t = 0;
    for (const c of this.cels(folder)) {
      if (c === cel) return t;
      t += Math.max(1, c.hold | 0);
    }
    return -1;
  }

  folderFrames(folder) {
    return this.cels(folder).reduce((t, c) => t + Math.max(1, c.hold | 0), 0);
  }

  /** 전체 프레임 수 (가장 긴 애니메이션 폴더 기준, 없으면 1) */
  frameCount() {
    let n = 1;
    for (const f of this.animFolders()) n = Math.max(n, this.folderFrames(f));
    return n;
  }

  /** frame 에 보이는 셀. 폴더가 짧으면 마지막 셀을 계속 보여줌 */
  celAt(folder, frame = this.anim.frame) {
    const cels = this.cels(folder);
    let t = 0;
    for (const c of cels) {
      t += Math.max(1, c.hold | 0);
      if (frame < t) return c;
    }
    return cels[cels.length - 1] ?? null;
  }

  /** 레이어가 지금 프레임에 보이는 셀인지 (애니메이션 폴더가 아니면 항상 true). 클리핑 레이어는 기준 셀을 따름 */
  celShown(layer, frame = this.anim.frame) {
    const f = layer.folder;
    if (!f || !f.anim) return true;
    let base = layer;
    if (layer.clip) {
      let i = this.layers.indexOf(layer);
      while (i > 0 && this.layers[i].clip && this.layers[i - 1].folder === f) i--;
      base = this.layers[i];
    }
    return this.celAt(f, frame) === base;
  }

  get active() {
    return this.layers[this.activeIndex];
  }

  indexOf(layer) {
    return this.layers.indexOf(layer);
  }

  findById(id) {
    return this.layers.find((l) => l.id === id);
  }

  /** 클리핑 계산용 임시 캔버스 */
  temps() {
    if (!this._g) {
      this._g = makeCanvas(this.width, this.height);
      this._t = makeCanvas(this.width, this.height);
    }
    return { g: this._g, t: this._t };
  }

  /**
   * 보이는 모든 레이어를 ctx에 합성.
   * override: { layer, canvas } 로 특정 레이어 대신 다른 캔버스를 그림 (그리는 중 미리보기)
   * 클리핑: 기준 레이어 위에 clip=true 레이어들이 이어지면, 그 레이어들은 기준 레이어의 그림 범위 안에서만 보임
   */
  composite(ctx, override, opts) {
    const L = this.layers;
    let i = 0;
    while (i < L.length) {
      const f = L[i].folder;
      let j = i;
      while (j < L.length && L[j].folder === f) j++;
      if (!f) {
        this.compositeRange(ctx, i, j, override, opts);
      } else if (f.visible && f.opacity > 0) {
        // 폴더 안을 따로 합성한 뒤, 폴더의 불투명도/합성 모드로 올림
        if (!this._f) this._f = makeCanvas(this.width, this.height);
        const fc = this._f.getContext('2d');
        fc.globalAlpha = 1;
        fc.globalCompositeOperation = 'source-over';
        fc.clearRect(0, 0, this.width, this.height);
        this.compositeRange(fc, i, j, override, opts);
        if (f.panel) {
          // 칸 폴더: 칸 밖으로 나간 그림을 잘라냄
          fc.globalAlpha = 1;
          fc.globalCompositeOperation = 'destination-in';
          fc.beginPath();
          f.panel.forEach(([x, y], k) => (k ? fc.lineTo(x, y) : fc.moveTo(x, y)));
          fc.closePath();
          fc.fillStyle = '#000';
          fc.fill();
          fc.globalCompositeOperation = 'source-over';
        }
        ctx.globalAlpha = f.opacity;
        ctx.globalCompositeOperation = f.blend;
        ctx.drawImage(this._f, 0, 0);
      }
      i = j;
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  /** layers[i0..i1) 를 합성 (클리핑 포함) */
  compositeRange(ctx, i0, i1, override, opts) {
    const L = this.layers;
    const src = (l) => (override && override.layer === l ? override.canvas : l.canvas);
    let i = i0;
    while (i < i1) {
      const base = L[i];
      let j = i + 1;
      while (j < i1 && L[j].clip) j++;
      const clips = L.slice(i + 1, j).filter((c) => c.visible && c.opacity > 0);
      i = j;
      if (!base.visible) continue; // 기준 레이어를 숨기면 클리핑된 레이어도 숨김
      const frame = opts?.frame ?? this.anim.frame;
      if (base.folder?.anim) {
        if (this.celAt(base.folder, frame) !== base) continue; // 지금 프레임이 아닌 셀
        if (opts?.onion) this.drawOnion(ctx, base);
      }

      let img = src(base);
      if (clips.length) {
        const { g, t } = this.temps();
        const gc = g.getContext('2d');
        const tc = t.getContext('2d');
        gc.globalAlpha = 1;
        gc.globalCompositeOperation = 'copy';
        gc.drawImage(img, 0, 0);
        for (const c of clips) {
          tc.globalCompositeOperation = 'copy';
          tc.drawImage(src(c), 0, 0);
          tc.globalCompositeOperation = 'destination-in';
          tc.drawImage(img, 0, 0);
          gc.globalAlpha = c.opacity;
          gc.globalCompositeOperation = c.blend;
          gc.drawImage(t, 0, 0);
        }
        gc.globalAlpha = 1;
        gc.globalCompositeOperation = 'source-over';
        tc.globalCompositeOperation = 'source-over';
        img = g;
      }
      ctx.globalAlpha = base.opacity;
      ctx.globalCompositeOperation = base.blend;
      ctx.drawImage(img, 0, 0);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  /** 어니언 스킨: 앞 셀은 빨강, 뒤 셀은 파랑으로 흐리게 */
  drawOnion(ctx, cel) {
    const a = this.anim;
    const cels = this.cels(cel.folder);
    const k = cels.indexOf(cel);
    if (!this._o) this._o = makeCanvas(this.width, this.height);
    const oc = this._o.getContext('2d');
    const one = (c, color, dist) => {
      if (!c || !c.visible) return;
      oc.globalAlpha = 1;
      oc.globalCompositeOperation = 'copy';
      oc.drawImage(c.canvas, 0, 0);
      oc.globalCompositeOperation = 'source-in';
      oc.fillStyle = color;
      oc.fillRect(0, 0, this.width, this.height);
      oc.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = a.onionOpacity / dist;
      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(this._o, 0, 0);
    };
    for (let d = a.onionPrev; d >= 1; d--) one(cels[k - d], '#e0383e', d);
    for (let d = a.onionNext; d >= 1; d--) one(cels[k + d], '#2f6fe0', d);
    ctx.globalAlpha = 1;
  }

  /** 합친 그림. frame 을 주면 그 프레임의 모습 */
  flatten(frame) {
    const c = makeCanvas(this.width, this.height);
    this.composite(c.getContext('2d'), null, frame === undefined ? undefined : { frame });
    return c;
  }
}
