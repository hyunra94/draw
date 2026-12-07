// 앱 전체 연결: 도구, 입력 처리(펜/마우스/터치), 단축키, 파일
import { Doc, Layer, makeCanvas } from './document.js';
import { Viewport } from './view.js';
import { History, pixelCommand, clampRect } from './history.js';
import { Stroke, Sampler, BRUSH_PRESETS, ERASER_PRESETS, mergeBrushList, shapeOutline, traceHits, transformRecord, cutRecord, recordPoints, withPoints, hexToRgb,
  BRUSH_BASE, tipList, registerTip, removeTip, makeTipFromImage, tipIdFor, tipUrl } from './brush.js';
import { Ruler, RULER_KINDS } from './ruler.js';
import { TEXTURES, applyTexture, hasTexture } from './textures.js';
import { floodFill } from './fill.js';
import { ColorPicker, rgbToHex } from './colorpicker.js';
import { LayersPanel } from './layers-panel.js';
import { serialize, deserialize, serializeBook, deserializeBook, docFromImage } from './fileio.js';
import { Selection, rectPoints } from './selection.js';
import { Floating, alphaBounds } from './transform.js';
import { createWebApi } from './webapi.js';
import { applyIcons, icon } from './icons.js';
import { writePsd } from './psd.js';
import { writeGif, writePngZip, makeZip, writeVideo, videoFormats } from './animexport.js';
import { makeSound, decodeSound, bufferNow, playSound, stopSound } from './sound.js';
import { Timeline } from './timeline.js';
import { renderComic, newFrames, cutPanels, rectPanel, snapLine, pointInPoly, polyPath, newBalloons, makeBalloon,
  balloonHit, fitBalloon, BALLOON_SHAPES, TONE_KINDS, toneFill, halftone } from './comic.js';
import { drawQr } from './qrcode.js';
import { RelaySocket, newRoom, validRoom, PAD_URL } from './phonelink.js';
import { saveSnapshot, loadSnapshot, clearSnapshot, bookFromSnapshot } from './autosave.js';

applyIcons();

const $ = (id) => document.getElementById(id);
// 데스크톱 앱이면 preload.js 가 window.api 를 주고, 브라우저(태블릿)면 다운로드 방식으로 대체
const api = window.api ?? createWebApi();

// ------------------------------------------------------------------ 상태
const STORE_KEY = 'drawingStudio.settings.v1';
const SETTINGS_VERSION = 2; // 브러시 기본값을 바꾸면 올림 → 예전 브러시 설정은 새 기본값으로
const saved = loadSettings();
if (saved.v !== SETTINGS_VERSION) {
  delete saved.brushes;
  delete saved.erasers;
}

const state = {
  doc: null,
  tool: 'brush',
  fingerDraw: saved.fingerDraw ?? null, // 손가락으로 그리기: true/false, null = 펜을 쓰기 전까지만 그리기
  panelsHidden: saved.panelsHidden ?? (window.innerWidth <= 900), // 오른쪽 패널 접기 (세로 화면은 처음에 접어 둠)
  tempTool: null, // Space(손), Alt(스포이드) 누르는 동안
  fg: saved.fg ?? '#1a1a1a',
  bg: saved.bg ?? '#ffffff',
  recent: saved.recent ?? [],
  brushes: mergeBrushList(BRUSH_PRESETS, saved.brushes),
  erasers: mergeBrushList(ERASER_PRESETS, saved.erasers),
  openSections: saved.openSections ?? ['basic'], // 도구 속성에서 펼쳐 둔 묶음
  brushIndex: saved.brushIndex ?? 0,
  eraserIndex: saved.eraserIndex ?? 0,
  fill: { tolerance: 32, referAll: true, expand: 1, ...(saved.fill ?? {}) },
  selShape: saved.selShape ?? 'rect', // 'rect' | 'lasso'
  pressureCurve: saved.pressureCurve ?? 'soft', // 'soft' | 'normal' | 'hard'
  shape: { kind: 'line', mode: 'stroke', taper: false, ...(saved.shape ?? {}) }, // 도형 도구
  ruler: new Ruler(),
  shapeDrag: null, // 도형 그리는 중
  rulerDrag: null, // 자 옮기는 중
  vErase: null, // 벡터 지우개로 지우는 중
  vEraseMode: saved.vEraseMode ?? 'whole', // 벡터 지우개: 'whole' 선 통째로 | 'cut' 교차점까지
  vsel: null, // 선 편집: 고른 선 {layer, rec}
  vedit: null, // 선 편집: 끄는 중
  veditRange: saved.veditRange ?? 60, // 선 편집: 점을 끌 때 함께 움직이는 범위 (화면 px)
  veditMode: saved.veditMode ?? 'shape', // 선 편집: 'shape' 모양 고치기 | 'width' 굵기 고치기
  widthEdit: { dir: 'thick', strength: 0.5, ...(saved.widthEdit ?? {}) }, // 굵기 고치기: 굵게/가늘게/원래대로, 세기
  frameMode: saved.frameMode ?? 'cut', // 컷: 'cut' 선 그어 나누기 | 'rect' 네모 칸 추가
  fsel: null, // 고른 칸 {layer, index}
  frameDrag: null,
  balloon: { shape: 'ellipse', size: 36, line: 3, vertical: false, ...(saved.balloon ?? {}) }, // 새 말풍선 기본값
  bsel: null, // 고른 말풍선 {layer, id}
  bdrag: null,
  tone: { kind: 'dot', spacing: 10, density: 0.3, angle: 45, ...(saved.tone ?? {}) },
  snapPending: null, // 원근 자: 처음 움직이는 방향을 보고 정할 때까지 모아 둔 점
  snap: null, // 지금 획이 따라가는 자 {o, d}
  selOp: 'new', // 'new' | 'add' | 'sub'
  filePath: null,
  dirty: false,
  // 진행 중인 동작
  stroke: null,
  strokeLayer: null,
  strokeId: null,
  strokeType: null,
  pan: null,
  pickingId: null,
  selDrag: null,
  floating: null,
  floatId: null,
  selection: null,
  // 터치
  penSeen: false, // 펜이 한 번이라도 쓰이면 손가락은 그리지 않음(손바닥 무시)
  touches: new Map(),
  gesture: null,
  tap: null,
  touchIgnore: false,
  // 폰 단축키 패드
  phone: { room: saved.phone?.room ?? null, on: saved.phone?.on ?? false, sock: null, pads: 0, last: '', panelTimer: null },
};

const view = new Viewport($('view'));
const history = new History(() => updateTitle());
let strokeCanvas = null; // 진행 중인 획
let scratch = null; // 레이어 + 진행 중인 획 미리보기
let maskTmp = null; // 선택 영역/질감으로 잘라낸 획
let mixCanvas = null; // 색 혼합 브러시가 '모든 레이어' 색을 읽는 곳

const layersPanel = new LayersPanel({
  select(i) {
    commitFloating();
    stopPlayback();
    const doc = state.doc;
    doc.activeIndex = i;
    doc.activeFolder = null;
    // 애니메이션 셀을 고르면 그 장면으로 이동
    const l = doc.layers[i];
    if (l.folder?.anim && !doc.celShown(l)) {
      const base = l.clip ? doc.cels(l.folder).filter((c) => doc.indexOf(c) < i).pop() : l;
      if (base) doc.anim.frame = doc.celStart(l.folder, base);
      requestRender();
    }
    layersPanel.render();
    timeline.scheduleRender();
  },
  selectFolder(folder) {
    commitFloating();
    const doc = state.doc;
    doc.activeFolder = folder;
    const r = doc.folderRange(folder);
    if (r && (doc.activeIndex < r[0] || doc.activeIndex >= r[1])) doc.activeIndex = r[1] - 1;
    layersPanel.render();
  },
  toggleCollapse(folder) {
    folder.collapsed = !folder.collapsed;
    layersPanel.render();
  },
  toggleVisible(layer) {
    layer.visible = !layer.visible;
    markDirty();
    layersPanel.render();
  },
  rename(layer, name) {
    const before = layer.name;
    layer.name = name;
    history.push(propCommand(layer, 'name', before, name, '이름 변경'));
    markDirty();
    layersPanel.render();
  },
  setOpacity(layer, v, final) {
    if (layer._opacityStart === undefined) layer._opacityStart = layer.opacity;
    layer.opacity = v;
    requestRender();
    if (final) {
      const before = layer._opacityStart;
      delete layer._opacityStart;
      if (before !== v) history.push(propCommand(layer, 'opacity', before, v, '불투명도'));
      markDirty();
      layersPanel.render();
    }
  },
  setBlend(layer, mode) {
    const before = layer.blend;
    layer.blend = mode;
    history.push(propCommand(layer, 'blend', before, mode, '합성 모드'));
    markDirty();
    layersPanel.render();
  },
  setLockAlpha(layer, on) {
    layer.lockAlpha = on;
    layersPanel.render();
  },
  setClip(layer, on) {
    layer.clip = on;
    history.push(propCommand(layer, 'clip', !on, on, on ? '클리핑' : '클리핑 해제'));
    markDirty();
    layersPanel.render();
  },
  move(from, to, folder) {
    const doc = state.doc;
    const layer = doc.layers[from];
    if (folder === undefined) folder = layer.folder;
    commitArrangement(folder !== layer.folder ? (folder ? '폴더에 넣기' : '폴더에서 빼기') : '레이어 이동', () => {
      doc.layers.splice(from, 1);
      doc.layers.splice(to, 0, layer);
      layer.folder = folder;
      doc.activeIndex = to;
      doc.activeFolder = null;
    });
  },
});

const picker = new ColorPicker($('colorPicker'), (c) => {
  state.fg = c;
  updateSwatches();
  refreshBrushPreview();
});
picker.onCommit = () => saveSettings();

// ------------------------------------------------------------------ 애니메이션
const timeline = new Timeline($('timeline'), {
  setFrame: (f, wrap) => { stopPlayback(); setFrame(f, wrap); },
  selectCel(cel, start) {
    stopPlayback();
    const doc = state.doc;
    commitFloating();
    doc.anim.frame = start;
    doc.activeIndex = doc.indexOf(cel);
    doc.activeFolder = null;
    layersPanel.render();
    timeline.render();
    requestRender();
  },
  play: () => togglePlayback(),
  moveCel(folder, cel, k) {
    stopPlayback();
    const doc = state.doc;
    const cels = doc.cels(folder);
    const from = cels.indexOf(cel);
    if (from < 0 || k === from) return timeline.render();
    commitArrangement('장면 순서 바꾸기', () => {
      // 셀과 그 셀에 클리핑된 레이어를 한 덩어리로 옮김
      const s = doc.indexOf(cel), e = afterCel(cel);
      const block = doc.layers.splice(s, e - s);
      const rest = cels.filter((c) => c !== cel);
      const at = k < rest.length ? doc.indexOf(rest[k]) : afterCel(rest[rest.length - 1]);
      doc.layers.splice(at, 0, ...block);
      doc.activeIndex = doc.indexOf(cel);
      doc.activeFolder = null;
    });
    doc.anim.frame = doc.celStart(folder, cel);
    timeline.render();
    requestRender();
  },
  setHold(cel, before, after) {
    stopPlayback();
    applyHold(cel, before, after);
  },
  setSoundOffset(before, after) {
    stopPlayback();
    const snd = state.doc.sound;
    if (!snd) return;
    const apply = (v) => () => { snd.offset = v; timeline.render(); };
    snd.offset = after;
    history.push(structureCommand('소리 위치', apply(after), apply(before)));
    markDirty();
    timeline.render();
  },
  cmd: (name) => (name === 'close' ? showTimeline(false) : commands[name]?.()),
  setAnim(key, value) {
    state.doc.anim[key] = value;
    timeline.updateFrame();
    requestRender();
    setDirty(true);
    scheduleAutosave();
  },
});

function showTimeline(on) {
  $('timeline').hidden = !on;
  $('timelineBtn')?.classList.toggle('active', on);
  if (!on) stopPlayback();
  view.resize();
  timeline.render();
  requestRender();
}

/** 지금 다루는 애니메이션 폴더 (선택한 레이어의 폴더 → 맨 위 애니메이션 폴더) */
function animTarget() {
  return timeline.target();
}

/**
 * 프레임 이동. wrap: 끝에서 넘어가면 반대쪽으로.
 * 선택한 레이어가 애니메이션 셀이면 그 폴더의 새 셀을 선택 (그리는 곳이 보이는 장면과 같게)
 */
function setFrame(f, wrap = false) {
  const doc = state.doc;
  const n = doc.frameCount();
  if (wrap) f = ((f % n) + n) % n;
  f = Math.max(0, Math.min(n - 1, f | 0));
  if (f === doc.anim.frame) return;
  commitFloating();
  doc.anim.frame = f;
  const a = doc.active;
  if (!doc.activeFolder && a?.folder?.anim && !doc.celShown(a)) {
    const cel = doc.celAt(a.folder, f);
    if (cel) doc.activeIndex = doc.indexOf(cel);
  }
  layersPanel.render();
  timeline.updateFrame();
  requestRender();
}

let playRaf = 0;
function togglePlayback() {
  if (state.playing) return stopPlayback();
  const doc = state.doc;
  if (!doc.animFolders().length) return status('애니메이션 폴더가 없어요. 타임라인에서 "새 애니메이션"을 누르세요.');
  if (busy()) return;
  commitFloating();
  const n = doc.frameCount();
  if (n < 2) return status('프레임이 하나뿐이에요. 프레임을 추가하세요.');
  state.playing = true;
  timeline.playing = true;
  const f0 = !doc.anim.loop && doc.anim.frame >= n - 1 ? 0 : doc.anim.frame;
  const t0 = performance.now();
  let lap = 0;
  bufferNow(doc.sound); // 소리를 미리 풀어 둠
  playSound(doc.sound, f0, doc.anim.fps, n);
  const step = (now) => {
    if (!state.playing) return;
    let f = f0 + Math.floor((Math.max(0, now - t0) * doc.anim.fps) / 1000); // rAF 시각이 시작 시각보다 살짝 이를 수 있음
    const total = doc.frameCount();
    if (f >= total) {
      if (doc.anim.loop) {
        // 한 바퀴 돌 때마다 소리를 처음부터 다시
        const l = Math.floor(f / total);
        f %= total;
        if (l !== lap) { lap = l; playSound(doc.sound, f, doc.anim.fps, total); }
      }
      else { doc.anim.frame = total - 1; stopPlayback(); return; }
    }
    if (f !== doc.anim.frame) {
      doc.anim.frame = f;
      timeline.updateFrame();
      requestRender();
    }
    playRaf = requestAnimationFrame(step);
  };
  timeline.updateFrame();
  requestRender();
  playRaf = requestAnimationFrame(step);
}

/** 재생 멈춤. sync: 선택 레이어를 지금 장면의 셀로 맞춤 */
function stopPlayback(sync = true) {
  if (!state.playing) return;
  state.playing = false;
  timeline.playing = false;
  cancelAnimationFrame(playRaf);
  stopSound();
  if (sync) {
    const doc = state.doc;
    const f = doc.anim.frame;
    doc.anim.frame = -1; // setFrame 이 같은 프레임이라고 건너뛰지 않게
    setFrame(f);
  }
  timeline.updateFrame();
  requestRender();
}

/** 셀 바로 뒤 (그 셀에 클리핑된 레이어 다음) 위치 */
function afterCel(cel) {
  const L = state.doc.layers;
  let i = L.indexOf(cel) + 1;
  while (i < L.length && L[i].clip && L[i].folder === cel.folder) i++;
  return i;
}

function nextCelName(folder) {
  const nums = state.doc.cels(folder).map((c) => parseInt(c.name, 10)).filter((n) => n > 0);
  return String((nums.length ? Math.max(...nums) : 0) + 1);
}

/** 새 셀을 넣고 그 장면으로 이동 */
function insertCel(folder, layer, index, label) {
  const doc = state.doc;
  layer.folder = folder;
  layer.hold = layer.hold || 1;
  commitArrangement(label, () => {
    doc.layers.splice(index, 0, layer);
    doc.activeIndex = index;
    doc.activeFolder = null;
  });
  doc.anim.frame = doc.celStart(folder, layer);
  timeline.render();
  requestRender();
}

const animOps = {
  /** 새 애니메이션 폴더 (일반 폴더를 고른 상태면 그 폴더를 애니메이션 폴더로) */
  animNew() {
    const doc = state.doc;
    stopPlayback();
    showTimeline(true);
    const f = doc.activeFolder ?? doc.active.folder;
    if (f && !f.anim) {
      commitStructure('애니메이션 폴더로 바꾸기', () => { f.anim = true; }, () => { f.anim = false; });
      doc.anim.frame = Math.min(doc.anim.frame, doc.frameCount() - 1);
      timeline.render();
      status(`"${f.name}" 폴더가 애니메이션 폴더가 됐어요. 안의 레이어 하나하나가 한 장면이에요.`);
      return;
    }
    const n = doc.animFolders().length + 1;
    const nf = doc.newFolder(`애니메이션 ${n}`);
    nf.anim = true;
    const cel = new Layer(doc.width, doc.height, '1');
    // 선택한 레이어(폴더 안이면 그 폴더) 바로 위에
    const r = f ? doc.folderRange(f) : null;
    const index = r ? r[1] : doc.activeIndex + 1;
    cel.folder = nf;
    commitArrangement('새 애니메이션', () => {
      doc.layers.splice(index, 0, cel);
      doc.activeIndex = index;
      doc.activeFolder = null;
    });
    doc.anim.frame = 0;
    timeline.render();
    requestRender();
    status('새 애니메이션 폴더를 만들었어요. 첫 장면을 그리고 "추가"로 다음 장면을 만드세요.');
  },
  frameAdd() {
    const doc = state.doc;
    stopPlayback();
    const f = animTarget();
    if (!f) return animOps.animNew();
    const cur = doc.celAt(f);
    const layer = new Layer(doc.width, doc.height, nextCelName(f));
    insertCel(f, layer, cur ? afterCel(cur) : doc.folderRange(f)?.[1] ?? doc.layers.length, '프레임 추가');
  },
  frameDup() {
    const doc = state.doc;
    stopPlayback();
    const f = animTarget();
    const cur = f && doc.celAt(f);
    if (!cur) return status('복제할 장면이 없어요.');
    const layer = cur.clone(nextCelName(f));
    layer.clip = false;
    insertCel(f, layer, afterCel(cur), '프레임 복제');
  },
  frameDelete() {
    const doc = state.doc;
    stopPlayback();
    const f = animTarget();
    const cur = f && doc.celAt(f);
    if (!cur) return;
    const cels = doc.cels(f);
    if (cels.length <= 1) return status('마지막 장면은 지울 수 없어요. 폴더째 지우려면 레이어 패널에서 폴더를 삭제하세요.');
    const k = cels.indexOf(cur);
    const start = doc.indexOf(cur), end = afterCel(cur);
    const keep = cels[k > 0 ? k - 1 : 1];
    commitArrangement('프레임 삭제', () => {
      doc.layers.splice(start, end - start);
      doc.activeIndex = doc.indexOf(keep);
      doc.activeFolder = null;
    });
    doc.anim.frame = doc.celStart(f, keep);
    timeline.render();
    requestRender();
  },
  holdInc() { changeHold(1); },
  holdDec() { changeHold(-1); },
  /** 소리 파일 넣기 (있으면 바꾸기) */
  async soundAdd() {
    stopPlayback();
    const doc = state.doc;
    const file = await pickFile('audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac,.opus,.webm');
    if (!file) return;
    if (file.size > 60 * 1024 * 1024) return alert('소리 파일이 너무 커요 (60MB까지).');
    status('소리 파일 읽는 중…');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const snd = makeSound(file.name.replace(/\.[^.]+$/, ''), file.type, bytes);
    if (doc.sound) { snd.offset = doc.sound.offset; snd.volume = doc.sound.volume; }
    try {
      await decodeSound(snd);
    } catch {
      return alert('이 소리 파일은 읽을 수 없어요. MP3, WAV, OGG, M4A 파일을 써 보세요.');
    }
    bufferNow(snd);
    const before = doc.sound;
    const apply = (v) => () => { doc.sound = v; timeline.render(); };
    doc.sound = snd;
    history.push(structureCommand(before ? '소리 바꾸기' : '소리 넣기', apply(snd), apply(before)));
    markDirty();
    if (!timeline.shown) showTimeline(true);
    await new Promise((r) => setTimeout(r, 0));
    timeline.render();
    status(`소리 "${snd.name}"을(를) 넣었어요. 타임라인 아래 소리 줄을 끌어서 시작 위치를 옮길 수 있어요.`);
  },
  soundRemove() {
    stopPlayback();
    const doc = state.doc;
    const before = doc.sound;
    if (!before) return;
    const apply = (v) => () => { doc.sound = v; timeline.render(); };
    doc.sound = null;
    history.push(structureCommand('소리 빼기', apply(null), apply(before)));
    markDirty();
    timeline.render();
  },
  soundMute() {
    const snd = state.doc.sound;
    if (!snd) return;
    stopPlayback();
    snd.muted = !snd.muted;
    markDirty();
    timeline.render();
    status(snd.muted ? '소리를 껐어요. (동영상에도 들어가지 않아요)' : '소리를 켰어요.');
  },
};

/** 지금 셀이 보이는 길이(프레임 수) 바꾸기 */
function changeHold(d) {
  const doc = state.doc;
  stopPlayback();
  const f = animTarget();
  const cel = f && doc.celAt(f);
  if (!cel) return;
  const before = Math.max(1, cel.hold | 0);
  applyHold(cel, before, Math.max(1, Math.min(999, before + d)));
}

function applyHold(cel, before, after) {
  const doc = state.doc;
  const f = cel.folder;
  if (after === before) return timeline.render();
  cel.hold = after;
  history.push(propCommand(cel, 'hold', before, after, '프레임 길이'));
  // 줄였으면 지금 프레임이 셀 밖으로 나갈 수 있으니 셀 시작으로
  const s = doc.celStart(f, cel);
  if (doc.anim.frame >= s + after) doc.anim.frame = s + after - 1;
  markDirty();
  layersPanel.render();
  timeline.render();
}

// ------------------------------------------------------------------ 문서
function setDoc(doc, filePath = null, opts = {}) {
  setBook([doc], 0, filePath, opts);
}

/** 작품(여러 쪽) 통째로 바꾸기: 새로 만들기, 열기, 복구 */
function setBook(docs, index = 0, filePath = null, { keepSnapshot = false } = {}) {
  state.pages = docs.map((doc) => ({ doc, undo: [], redo: [] }));
  state.pageIndex = index;
  docGeneration++;
  clearTimeout(autosaveTimer);
  if (!keepSnapshot) clearSnapshot();
  state.filePath = filePath;
  state.ruler = new Ruler();
  attachDoc(docs[index]);
  history.clear();
  setDirty(false);
}

/** 화면·패널을 이 쪽(문서)에 연결 */
function attachDoc(doc) {
  state.floating = null;
  const sameSize = state.doc && state.doc.width === doc.width && state.doc.height === doc.height;
  state.doc = doc;
  strokeCanvas = makeCanvas(doc.width, doc.height);
  scratch = makeCanvas(doc.width, doc.height);
  maskTmp = makeCanvas(doc.width, doc.height);
  mixCanvas = null;
  state.vsel = null;
  state.fsel = null;
  state.bsel = null;
  if (!state.ruler.on) $('quickRuler')?.classList.remove('active');
  state.selection = new Selection(doc.width, doc.height);
  view.resize();
  if (!sameSize || state.pages.length === 1) {
    view.fit(doc);
    view.flip = false;
  }
  layersPanel.setDoc(doc);
  stopPlayback(false);
  if (doc.animFolders().length) showTimeline(true);
  timeline.setDoc(doc);
  if (state.tool === 'transform') setTool('brush');
  updatePageUI();
  updateTitle();
  requestRender();
}

// ------------------------------------------------------------------ 여러 쪽 (페이지)
function pageDocs() {
  return state.pages.map((p) => p.doc);
}

/**
 * 쪽 목록·지금 쪽 바꾸기. 쪽마다 실행 취소 기록을 따로 가지므로,
 * 떠나는 쪽의 기록을 보관하고 도착한 쪽의 기록을 꺼냄.
 */
function swapTo(pages, index, dirty) {
  const leaving = state.pages[state.pageIndex];
  if (leaving) {
    leaving.undo = history.undoStack.slice();
    leaving.redo = history.redoStack.slice();
  }
  state.pages = pages.slice();
  state.pageIndex = index;
  const pg = state.pages[index];
  attachDoc(pg.doc);
  history.undoStack = pg.undo.slice();
  history.redoStack = pg.redo.slice();
  history.onChange?.();
  buildToolPanel();
  if ($('pagesDialog').open) renderPagesDialog();
  if (dirty) markDirty();
}

/** 다른 쪽으로 가기 */
function showPage(i) {
  if (i < 0 || i >= state.pages.length || i === state.pageIndex) return;
  commitFloating();
  if (busy()) return;
  stopPlayback();
  swapTo(state.pages, i, false);
}

/** 쪽 추가·삭제·순서 (실행 취소 가능: 그 기록은 도착한 쪽에 남음) */
function commitPages(label, nextPages, nextIndex) {
  commitFloating();
  stopPlayback();
  const prevPages = state.pages.slice(), prevIndex = state.pageIndex;
  swapTo(nextPages, nextIndex, true);
  history.push({
    label,
    undo() { swapTo(prevPages, prevIndex, true); },
    redo() { swapTo(nextPages, nextIndex, true); },
  });
}

const pageOps = {
  pagePrev() { showPage(state.pageIndex - 1); },
  pageNext() { showPage(state.pageIndex + 1); },
  pageAdd() {
    const d = state.doc;
    const doc = new Doc(d.width, d.height);
    // 컷 레이어가 있으면 같은 칸 나눔으로 시작 (그림은 비움)
    const fl = d.layers.find((l) => l.comic?.kind === 'frames');
    if (fl) {
      const nl = doc.newLayer('컷');
      nl.comic = JSON.parse(JSON.stringify(fl.comic));
      renderComic(nl, d.width, d.height);
      doc.layers.push(nl);
      doc.activeIndex = doc.layers.length - 2;
    }
    const pages = state.pages.slice();
    pages.splice(state.pageIndex + 1, 0, { doc, undo: [], redo: [] });
    commitPages('쪽 추가', pages, state.pageIndex + 1);
    status(`${state.pageIndex + 1}쪽을 새로 만들었어요.` + (fl ? ' 칸 나눔은 앞 쪽과 같아요.' : ''));
  },
  async pageDup() {
    commitFloating();
    const doc = await deserialize(serialize(state.doc));
    const pages = state.pages.slice();
    pages.splice(state.pageIndex + 1, 0, { doc, undo: [], redo: [] });
    commitPages('쪽 복제', pages, state.pageIndex + 1);
    status(`쪽을 복제했어요. 지금 ${state.pageIndex + 1}쪽이에요.`);
  },
  pageDelete() {
    if (state.pages.length <= 1) return status('마지막 남은 쪽은 지울 수 없어요.');
    if (!confirm(`${state.pageIndex + 1}쪽을 지울까요? (실행 취소로 되돌릴 수 있어요)`)) return;
    const pages = state.pages.slice();
    pages.splice(state.pageIndex, 1);
    commitPages('쪽 삭제', pages, Math.min(state.pageIndex, pages.length - 1));
  },
  pageMove(delta) {
    const i = state.pageIndex, j = i + delta;
    if (j < 0 || j >= state.pages.length) return;
    const pages = state.pages.slice();
    [pages[i], pages[j]] = [pages[j], pages[i]];
    commitPages('쪽 순서 바꾸기', pages, j);
  },
  pages() {
    renderPagesDialog();
    $('pagesDialog').showModal();
  },
};

function updatePageUI() {
  const n = state.pages?.length ?? 1;
  const i = (state.pageIndex ?? 0) + 1;
  $('pageLabel').textContent = `${i} / ${n}쪽`;
  $('pagePrevBtn').disabled = i <= 1;
  $('pageNextBtn').disabled = i >= n;
}

/** 쪽 관리 창: 작은 그림들 */
function renderPagesDialog() {
  const dlg = $('pagesDialog');
  if (!dlg.open && !dlg.dataset.ready) { dlg.dataset.ready = '1'; }
  const grid = $('pagesGrid');
  grid.innerHTML = '';
  state.pages.forEach((pg, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'page-thumb' + (i === state.pageIndex ? ' active' : '');
    const cv = document.createElement('canvas');
    const k = Math.min(120 / pg.doc.width, 160 / pg.doc.height);
    cv.width = Math.max(1, Math.round(pg.doc.width * k));
    cv.height = Math.max(1, Math.round(pg.doc.height * k));
    const c = cv.getContext('2d');
    c.fillStyle = '#fff';
    c.fillRect(0, 0, cv.width, cv.height);
    c.drawImage(pg.doc.flatten(), 0, 0, cv.width, cv.height);
    const label = document.createElement('span');
    label.textContent = `${i + 1}쪽`;
    b.append(cv, label);
    b.addEventListener('click', () => { showPage(i); renderPagesDialog(); });
    grid.append(b);
  });
  $('pageMoveLeft').disabled = state.pageIndex <= 0;
  $('pageMoveRight').disabled = state.pageIndex >= state.pages.length - 1;
  $('pageDeleteBtn').disabled = state.pages.length <= 1;
}

function markDirty() {
  setDirty(true);
  requestRender();
  scheduleAutosave();
  timeline.scheduleRender();
}

// ------------------------------------------------------------------ 자동 저장
const AUTOSAVE_DELAY = 3000; // 마지막 변경 후 3초 뒤 저장
let autosaveTimer = null;
let autosaveRunning = false;
let docGeneration = 0;

function scheduleAutosave(delay = AUTOSAVE_DELAY) {
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(runAutosave, delay);
}

async function runAutosave() {
  if (!state.dirty) return;
  // 그리는 중이거나 변형 중이면 조금 뒤에 다시
  if (busy() || state.floating || autosaveRunning) return scheduleAutosave(1000);
  autosaveRunning = true;
  const gen = docGeneration;
  try {
    const t = await saveSnapshot(state.doc, { filePath: state.filePath, name: fileName(), pages: pageDocs(), pageIndex: state.pageIndex });
    if (gen === docGeneration) {
      const d = new Date(t);
      $('autosaveLabel').textContent = `자동 저장됨 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }
  } catch (err) {
    console.warn('자동 저장 실패', err);
    $('autosaveLabel').textContent = '자동 저장 실패';
  } finally {
    autosaveRunning = false;
  }
}

// 다른 앱으로 넘어가거나 탭을 닫기 직전엔 바로 저장
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && state.dirty) {
    clearTimeout(autosaveTimer);
    runAutosave();
  }
});

async function offerRecovery(rec) {
  const dlg = $('recoverDialog');
  const when = new Date(rec.savedAt);
  const today = new Date().toDateString() === when.toDateString();
  const time = when.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  $('recoverInfo').innerHTML = '';
  const lines = [
    [rec.name || '제목 없음', ''],
    [`${today ? '오늘' : when.toLocaleDateString('ko-KR')} ${time}에 자동 저장`, 'muted'],
    [`${rec.width}×${rec.height} · ${rec.pages?.length > 1 ? `${rec.pages.length}쪽 · ` : ''}레이어 ${rec.layers.length}개`, 'muted'],
  ];
  for (const [text, cls] of lines) {
    const div = document.createElement('div');
    div.textContent = text;
    if (cls) div.className = cls;
    $('recoverInfo').append(div);
  }
  // 미리보기
  const tc = $('recoverThumb');
  const ctx = tc.getContext('2d');
  const k = Math.min(tc.width / rec.width, tc.height / rec.height);
  const w = rec.width * k, h = rec.height * k;
  ctx.clearRect(0, 0, tc.width, tc.height);
  for (const l of rec.layers) {
    if (!l.visible) continue;
    try {
      const bmp = await createImageBitmap(l.blob);
      ctx.globalAlpha = l.opacity;
      ctx.drawImage(bmp, (tc.width - w) / 2, (tc.height - h) / 2, w, h);
      bmp.close?.();
    } catch { /* 무시 */ }
  }
  ctx.globalAlpha = 1;

  dlg.returnValue = '';
  dlg.showModal();
  dlg.addEventListener('close', async () => {
    if (dlg.returnValue === 'restore') {
      try {
        const { docs, index } = await bookFromSnapshot(rec);
        setBook(docs, index, rec.filePath ?? null, { keepSnapshot: true });
        setDirty(true);
        status('이전 작업을 복구했습니다.');
      } catch (err) {
        alert('복구하지 못했습니다.\n' + err.message);
      }
    } else {
      clearSnapshot();
    }
  }, { once: true });
}

function setDirty(d) {
  state.dirty = d;
  api.setDirty(d);
  updateTitle();
}

function fileName() {
  if (!state.filePath) return '제목 없음';
  return state.filePath.split(/[\\/]/).pop();
}

function updateTitle() {
  const n = state.pages?.length ?? 1;
  const pg = n > 1 ? ` (${state.pageIndex + 1}/${n}쪽)` : '';
  const t = `${fileName()}${pg}${state.dirty ? ' *' : ''} — Drawing Studio`;
  document.title = t;
  api.setTitle(t);
}

function hasSelection() {
  return state.selection && !state.selection.empty;
}

// ------------------------------------------------------------------ 렌더링
let renderQueued = false;
let antsPhase = 0;

function requestRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    render();
  });
  phoneSync();
}

// 선택 영역 점선 애니메이션
setInterval(() => {
  if (hasSelection() && !state.floating) {
    antsPhase = (antsPhase + 1) % 10;
    requestRender();
  }
}, 140);

/** 진행 중인 획에 종이 질감을 입히고 선택 영역으로 잘라낸 캔버스 (r: 영역) */
function strokeSource(r, st) {
  const tex = hasTexture(st.s);
  const sel = hasSelection() && !st.noSel;
  if (!sel && !tex) return strokeCanvas;
  const c = maskTmp.getContext('2d');
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  c.clearRect(r.x, r.y, r.w, r.h);
  c.drawImage(strokeCanvas, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
  if (tex) applyTexture(c, r, st.s);
  if (sel) {
    c.globalCompositeOperation = 'destination-in';
    c.drawImage(state.selection.mask, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
    c.globalCompositeOperation = 'source-over';
  }
  return maskTmp;
}

function render() {
  const doc = state.doc;
  let override = null;
  const st = state.stroke;
  const fl = state.floating;
  if (st && st.bbox) {
    const layer = state.strokeLayer;
    // 지난 프레임 이후 바뀐 부분만 다시 합성 (획이 길어져도 느려지지 않게)
    const r = st.dirty && clampRect(st.dirty, doc.width, doc.height);
    st.dirty = null;
    if (r) {
      // 주의: 'copy' 합성은 그린 영역 바깥을 전부 지우므로 쓰면 안 됨 (기존 선이 사라졌다 나타나는 버그)
      const sc = scratch.getContext('2d');
      sc.globalAlpha = 1;
      sc.globalCompositeOperation = 'source-over';
      sc.clearRect(r.x, r.y, r.w, r.h);
      sc.drawImage(layer.canvas, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
      sc.globalAlpha = st.s.opacity;
      sc.globalCompositeOperation = st.compositeOp(layer);
      sc.drawImage(strokeSource(r, st), r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
      sc.globalAlpha = 1;
      sc.globalCompositeOperation = 'source-over';
    }
    override = { layer, canvas: scratch };
  } else if (fl) {
    const sc = scratch.getContext('2d');
    sc.globalCompositeOperation = 'copy';
    sc.drawImage(fl.layer.canvas, 0, 0);
    sc.globalCompositeOperation = 'source-over';
    fl.drawTo(sc);
    override = { layer: fl.layer, canvas: scratch };
  }

  const showRuler = state.ruler.placed && (state.ruler.on || currentTool() === 'ruler');
  const vsel = validVsel();
  const docOverlay = (ctx) => {
    if (showRuler) state.ruler.draw(ctx, view.zoom, doc);
    if (vsel) drawVselPath(ctx);
    drawFrameOverlay(ctx);
    drawBalloonOverlay(ctx);
    if (hasSelection() && !fl) state.selection.drawOutline(ctx, view.zoom, antsPhase);
    const sd = state.selDrag;
    if (sd && sd.points.length > 1) {
      ctx.save();
      ctx.lineWidth = 1 / view.zoom;
      ctx.beginPath();
      sd.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      ctx.setLineDash([5 / view.zoom, 5 / view.zoom]);
      ctx.strokeStyle = sd.op === 'sub' ? '#d33' : '#000';
      ctx.stroke();
      ctx.restore();
    }
  };
  const rulerHandles = showRuler && currentTool() === 'ruler';
  const bselShown = currentTool() === 'balloon' && state.bsel;
  const screenOverlay = fl || rulerHandles || vsel || bselShown ? (ctx) => {
    if (vsel) drawVselHandles(ctx);
    if (bselShown) drawBalloonHandles(ctx);
    if (fl) fl.drawHandles(ctx, view.screenMapper(doc), state.penSeen ? 12 : 9);
    if (rulerHandles) state.ruler.drawHandles(ctx, view.screenMapper(doc), state.penSeen ? 11 : 7);
  } : null;

  const onion = doc.anim.onion && !state.playing ? { onion: true } : undefined;
  view.render(doc, override, docOverlay, screenOverlay, onion);
  $('zoomLabel').textContent = Math.round(view.zoom * 100) + '%';
  const deg = Math.round((view.rot * 180) / Math.PI);
  $('rotLabel').textContent = (((deg % 360) + 540) % 360) - 180 + '°';
}

// ------------------------------------------------------------------ 도구
const TOOL_NAMES = {
  brush: '브러시', eraser: '지우개', select: '선택 영역', transform: '이동/변형',
  fill: '채우기', eyedropper: '스포이드', hand: '손', shape: '도형', ruler: '자', vedit: '선 편집', frame: '컷', balloon: '말풍선', tone: '톤',
};

function currentTool() {
  return state.tempTool ?? state.tool;
}

let toolBeforeEraser = 'brush';

function setTool(tool) {
  const prevTool = state.tool;
  if (tool !== 'transform') commitFloating();
  if (tool === 'eraser' && state.tool !== 'eraser') toolBeforeEraser = state.tool;
  state.tool = tool;
  document.querySelectorAll('.tool').forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
  const qe = $('quickErase');
  qe.classList.toggle('active', tool === 'eraser');
  qe.querySelector('span').textContent = tool === 'eraser' ? '지우는 중' : '지우개';
  if (tool === 'transform') ensureFloating();
  if (tool === 'ruler' && prevTool !== 'ruler' && !state.ruler.on) {
    // 자 도구를 고르면 자를 켬 (없으면 가운데에 놓음)
    if (!state.ruler.placed) state.ruler.reset(state.doc);
    state.ruler.on = true;
    $('quickRuler').classList.add('active');
  }
  buildToolPanel();
  requestRender();
  updateCursorStyle();
}

function brushSettings(tool = currentTool()) {
  if (tool === 'eraser') return state.erasers[state.eraserIndex];
  return state.brushes[state.brushIndex];
}

function buttonRow(parent, items) {
  // items: [{label, active, onClick, title}]
  const row = document.createElement('div');
  row.id = '';
  row.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;margin:4px 0 8px';
  for (const it of items) {
    const b = document.createElement('button');
    b.textContent = it.label;
    if (it.title) b.title = it.title;
    b.classList.toggle('active', !!it.active);
    b.addEventListener('click', it.onClick);
    row.append(b);
  }
  parent.append(row);
}

function hint(parent, text) {
  const p = document.createElement('div');
  p.style.cssText = 'color:var(--muted);font-size:12px;margin-top:4px';
  p.textContent = text;
  parent.append(p);
}

function buildToolPanel() {
  const tool = state.tool;
  updateSideSliders();
  $('toolName').textContent = TOOL_NAMES[tool];
  const presets = $('brushPresets');
  const props = $('toolProps');
  presets.innerHTML = '';
  props.innerHTML = '';

  if (tool === 'brush' || tool === 'eraser') buildBrushPanel(tool, presets, props);
  else if (tool === 'shape') buildShapePanel(presets, props);
  else if (tool === 'ruler') buildRulerPanel(presets, props);
  else if (tool === 'vedit') buildVectorEditPanel(presets, props);
  else if (tool === 'frame') buildFramePanel(presets, props);
  else if (tool === 'balloon') buildBalloonPanel(presets, props);
  else if (tool === 'tone') buildTonePanel(presets, props);
  else if (tool === 'select') {
    buttonRow(presets, [
      { label: '사각형', active: state.selShape === 'rect', onClick: () => { state.selShape = 'rect'; saveSettings(); buildToolPanel(); } },
      { label: '올가미', active: state.selShape === 'lasso', onClick: () => { state.selShape = 'lasso'; saveSettings(); buildToolPanel(); } },
    ]);
    buttonRow(props, [
      { label: '새로 선택', active: state.selOp === 'new', onClick: () => { state.selOp = 'new'; buildToolPanel(); } },
      { label: '추가', title: 'Shift 누른 채 선택', active: state.selOp === 'add', onClick: () => { state.selOp = 'add'; buildToolPanel(); } },
      { label: '빼기', title: 'Alt 누른 채 선택', active: state.selOp === 'sub', onClick: () => { state.selOp = 'sub'; buildToolPanel(); } },
    ]);
    buttonRow(props, [
      { label: '전체 선택', title: 'Ctrl+A', onClick: () => commands.selectAll() },
      { label: '선택 해제', title: 'Ctrl+D', onClick: () => commands.deselect() },
      { label: '선택 범위 지우기', title: 'Delete', onClick: () => commands.layerClear() },
      { label: '변형하기', title: 'Ctrl+T', onClick: () => setTool('transform') },
    ]);
    hint(props, '선택 영역이 있으면 브러시·지우개·채우기가 그 안에만 칠해집니다. 빈 곳을 한 번 누르면 선택이 해제됩니다.');
  } else if (tool === 'transform') {
    if (state.floating) {
      buttonRow(props, [
        { label: '확정', title: 'Enter', active: true, onClick: () => { commitFloating(); setTool('brush'); } },
        { label: '취소', title: 'Esc', onClick: () => { cancelFloating(); setTool('brush'); } },
      ]);
      buttonRow(props, [
        { label: '좌우 반전', onClick: () => { state.floating.sx *= -1; requestRender(); } },
        { label: '상하 반전', onClick: () => { state.floating.sy *= -1; requestRender(); } },
        { label: '원래 크기', onClick: () => { state.floating.sx = Math.sign(state.floating.sx); state.floating.sy = Math.sign(state.floating.sy); state.floating.rot = 0; requestRender(); } },
      ]);
      hint(props, '안쪽 드래그: 이동 · 네모 손잡이: 크기 (Shift: 비율 유지) · 바깥쪽 드래그: 회전 (Shift: 15° 단위)');
    } else {
      hint(props, '현재 레이어(또는 선택 영역)에 옮길 그림이 없습니다.');
    }
  } else if (tool === 'fill') {
    addSlider(props, '허용 오차', state.fill, 'tolerance', 0, 255, 1, '');
    addSlider(props, '영역 확장', state.fill, 'expand', 0, 6, 1, 'px');
    addCheck(props, '모든 레이어 참조', state.fill, 'referAll');
  } else if (tool === 'eyedropper') {
    hint(props, '캔버스를 누르면 보이는 색을 가져옵니다. 브러시 사용 중 Alt를 누르고 있어도 됩니다.');
  } else if (tool === 'hand') {
    hint(props, '드래그해서 화면을 이동합니다. Space를 누른 채 드래그해도 됩니다. 휠: 확대/축소. 태블릿: 두 손가락으로 이동·확대·회전.');
  }
}

// ---------- 브러시 패널: 목록, 미리보기, 이름/복제/삭제, 설정 묶음
function buildBrushPanel(tool, presets, props) {
  const isBrush = tool === 'brush';
  const list = isBrush ? state.brushes : state.erasers;
  const idxKey = isBrush ? 'brushIndex' : 'eraserIndex';
  if (!(state[idxKey] < list.length)) state[idxKey] = 0;
  list.forEach((p, i) => {
    const b = document.createElement('button');
    b.textContent = p.name;
    b.classList.toggle('active', i === state[idxKey]);
    b.classList.toggle('custom', !!p.custom);
    if (p.custom) b.title = '직접 만든 브러시';
    b.addEventListener('click', () => {
      state[idxKey] = i;
      saveSettings();
      buildToolPanel();
      updateCursor();
    });
    presets.append(b);
  });
  const s = list[state[idxKey]];

  if (!isBrush) {
    const setMode = (m) => { state.vEraseMode = m; saveSettings(); buildToolPanel(); };
    buttonRow(props, [
      { label: '벡터: 선 통째로', title: '벡터 레이어에서 지우개에 닿은 선을 통째로 지움', active: state.vEraseMode === 'whole', onClick: () => setMode('whole') },
      { label: '벡터: 교차점까지', title: '벡터 레이어에서 다른 선과 만나는 곳까지만 지움', active: state.vEraseMode === 'cut', onClick: () => setMode('cut') },
    ]);
  }

  // 미리보기
  const pv = document.createElement('canvas');
  pv.id = 'brushPreview';
  pv.width = 560;
  pv.height = 110;
  props.append(pv);
  const refresh = () => refreshBrushPreview();

  // 이름 + 복제 / 삭제(초기화)
  const manage = document.createElement('div');
  manage.className = 'brush-manage';
  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.value = s.name;
  nameInput.maxLength = 24;
  nameInput.title = '브러시 이름';
  nameInput.addEventListener('change', () => {
    const v = nameInput.value.trim();
    if (v) s.name = v;
    saveSettings();
    buildToolPanel();
  });
  nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') nameInput.blur(); });
  const dup = document.createElement('button');
  dup.textContent = '복제';
  dup.title = '지금 설정으로 새 브러시 만들기';
  dup.addEventListener('click', () => {
    const copy = { ...s, name: s.name + ' 복사', custom: true };
    delete copy.key;
    list.splice(state[idxKey] + 1, 0, copy);
    state[idxKey]++;
    saveSettings();
    buildToolPanel();
    status(`'${copy.name}' 브러시를 만들었습니다. 이름을 바꿔 보세요.`);
  });
  const del = document.createElement('button');
  if (s.custom) {
    del.textContent = '삭제';
    del.title = '이 브러시 삭제';
    del.disabled = list.length <= 1;
    del.addEventListener('click', () => {
      const name = s.name;
      list.splice(state[idxKey], 1);
      state[idxKey] = Math.max(0, state[idxKey] - 1);
      saveSettings();
      buildToolPanel();
      updateCursor();
      status(`'${name}' 브러시를 삭제했습니다.`);
    });
  } else {
    del.textContent = '초기화';
    del.title = '처음 설정으로 되돌리기';
    del.addEventListener('click', () => {
      const d = (isBrush ? BRUSH_PRESETS : ERASER_PRESETS).find((x) => x.key === s.key);
      if (d) list[state[idxKey]] = { ...d };
      saveSettings();
      buildToolPanel();
      updateCursor();
    });
  }
  manage.append(nameInput, dup, del);
  props.append(manage);
  buttonRow(props, [
    { label: '브러시 내보내기', title: '이 브러시를 파일(.dsbrush)로 저장해 다른 기기와 나누기', onClick: () => exportBrush(s, isBrush) },
    { label: '브러시 가져오기', title: '.dsbrush 파일의 브러시를 목록에 더하기', onClick: () => importBrushes() },
  ]);

  // 필압 곡선 (모든 브러시 공통)
  const curveRow = document.createElement('div');
  curveRow.className = 'prop';
  curveRow.style.gridTemplateColumns = '76px 1fr';
  const curveLabel = document.createElement('span');
  curveLabel.textContent = '필압 곡선';
  const curveBtns = document.createElement('div');
  curveBtns.style.cssText = 'display:flex;gap:4px';
  for (const [key, label] of [['soft', '부드럽게'], ['normal', '보통'], ['hard', '단단하게']]) {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = 'flex:1;padding:3px 0;font-size:12px';
    b.classList.toggle('active', state.pressureCurve === key);
    b.addEventListener('click', () => { state.pressureCurve = key; saveSettings(); buildToolPanel(); });
    curveBtns.append(b);
  }
  curveRow.append(curveLabel, curveBtns);
  props.append(curveRow);

  propSection(props, 'basic', '기본', (box) => {
    addSizeSlider(box, s, refresh);
    addSlider(box, '불투명도', s, 'opacity', 0, 100, 100, '%', refresh);
    addSlider(box, '농도', s, 'flow', 1, 100, 100, '%', refresh);
    addSlider(box, '경도', s, 'hardness', 0, 100, 100, '%', () => { refresh(); });
    addSlider(box, '간격', s, 'spacing', 1, 100, 100, '%', refresh);
    addSlider(box, '손떨림 보정', s, 'stabilizer', 0, 100, 1, '');
  });
  propSection(props, 'pressure', '필압', (box) => {
    addCheck(box, '필압 → 크기', s, 'pressureSize', refresh);
    addSlider(box, '최소 크기', s, 'minSize', 0, 100, 100, '%', refresh);
    addCheck(box, '필압 → 불투명도', s, 'pressureOpacity', refresh);
  });
  if (isBrush) {
    propSection(props, 'mix', '색 혼합', (box) => {
      addSlider(box, '색 혼합', s, 'mix', 0, 100, 100, '%', refresh);
      addSlider(box, '물감 양', s, 'paint', 0, 100, 100, '%', refresh);
      addCheck(box, '아래 레이어 색도 섞기', s, 'mixAll');
      hint(box, '색 혼합: 지나가는 곳의 색을 묻혀 오는 정도. 물감 양 0%: 새 색 없이 손가락으로 문지르듯 번짐.' +
        (state.doc.active?.vector ? ' (벡터 레이어에서는 색 혼합이 꺼집니다)' : ''));
    });
  }
  propSection(props, 'tip', '끝 모양', (box) => {
    const cur = s.tip && s.tip !== 'round' && tipUrl(s.tip) ? s.tip : 'round';
    const grid = document.createElement('div');
    grid.className = 'tip-grid';
    const cell = (id, title, draw) => {
      const b = document.createElement('button');
      b.className = 'tip-cell';
      b.title = title;
      b.classList.toggle('active', cur === id);
      const cv = document.createElement('canvas');
      cv.width = cv.height = 36;
      draw(cv.getContext('2d'));
      b.append(cv);
      b.addEventListener('click', () => { s.tip = id; saveSettings(); buildToolPanel(); });
      grid.append(b);
    };
    cell('round', '둥근 끝 (경도로 부드러움 조절)', (c) => {
      c.fillStyle = '#dcdde1';
      c.beginPath();
      c.arc(18, 18, 13, 0, Math.PI * 2);
      c.fill();
    });
    for (const t of tipList()) {
      cell(t.id, '불러온 끝 모양', (c) => {
        c.drawImage(t.mask, 2, 2, 32, 32);
        c.globalCompositeOperation = 'source-in';
        c.fillStyle = '#dcdde1';
        c.fillRect(0, 0, 36, 36);
      });
    }
    const add = document.createElement('button');
    add.className = 'tip-cell tip-add';
    add.title = '그림 파일을 끝 모양으로 불러오기';
    add.innerHTML = icon('plus', 18);
    add.addEventListener('click', () => importTipImage(s));
    grid.append(add);
    box.append(grid);
    if (cur !== 'round') {
      addSlider(box, '각도', s, 'tipAngle', 0, 360, 1, '°', refresh);
      addCheck(box, '그리는 방향 따라 돌리기', s, 'tipFollow', refresh);
      addSlider(box, '각도 흔들림', s, 'tipJitter', 0, 100, 100, '%', refresh);
      buttonRow(box, [{ label: '이 모양 지우기', title: '목록에서 지움 (이 모양을 쓰던 브러시는 둥근 끝으로)', onClick: () => deleteTip(cur) }]);
    }
    hint(box, '흰 바탕에 검게 그린 그림이나 투명한 PNG를 불러오면 그 모양으로 찍혀요. 경도는 둥근 끝에만 쓰여요.');
  });
  propSection(props, 'texture', '질감', (box) => {
    const row = document.createElement('div');
    row.className = 'prop';
    row.style.gridTemplateColumns = '76px 1fr';
    const label = document.createElement('span');
    label.textContent = '종이';
    const sel = document.createElement('select');
    for (const [id, name] of TEXTURES) {
      const o = document.createElement('option');
      o.value = id;
      o.textContent = name;
      sel.append(o);
    }
    sel.value = s.texture || 'none';
    sel.addEventListener('change', () => { s.texture = sel.value; saveSettings(); refresh(); });
    row.append(label, sel);
    box.append(row);
    addSlider(box, '질감 강도', s, 'textureStrength', 0, 100, 100, '%', refresh);
    addSlider(box, '질감 크기', s, 'textureScale', 25, 400, 100, '%', refresh);
    addSlider(box, '얼룩', s, 'grain', 0, 100, 100, '%', refresh);
  });
  refreshBrushPreview();
}

// ---------- 브러시 끝 모양 이미지, 브러시 파일 주고받기
const TIP_KEY = 'drawingStudio.tips.v1';

/** 불러온 끝 모양 목록을 이 기기에 보관 */
function saveTips() {
  const out = {};
  for (const t of tipList()) out[t.id] = t.url;
  try {
    localStorage.setItem(TIP_KEY, JSON.stringify(out));
  } catch {
    status('끝 모양을 보관할 공간이 부족합니다. 안 쓰는 모양을 지워 주세요.');
  }
}

/** 시작할 때 보관해 둔 끝 모양 다시 등록 */
async function loadTips() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(TIP_KEY)) ?? {}; } catch { /* 없음 */ }
  for (const [id, url] of Object.entries(saved)) {
    try { await registerTip(id, url); } catch { /* 깨진 모양은 건너뜀 */ }
  }
  if (state.tool === 'brush' || state.tool === 'eraser') buildToolPanel();
}

function pickFile(accept) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.addEventListener('change', () => resolve(input.files[0] ?? null));
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

function readFile(file, as) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error('파일을 읽을 수 없습니다.'));
    if (as === 'text') r.readAsText(file);
    else r.readAsDataURL(file);
  });
}

async function importTipImage(s) {
  const file = await pickFile('image/png,image/jpeg,image/webp,image/gif,image/bmp');
  if (!file) return;
  try {
    const url = await makeTipFromImage(await readFile(file, 'url'));
    const id = tipIdFor(url);
    await registerTip(id, url);
    s.tip = id;
    saveTips();
    saveSettings();
    buildToolPanel();
    status('브러시 끝 모양을 불러왔습니다: ' + file.name);
  } catch (err) {
    alert('끝 모양을 불러오지 못했습니다.\n' + err.message);
  }
}

function deleteTip(id) {
  const users = [...state.brushes, ...state.erasers].filter((b) => b.tip === id);
  if (users.length > 1 && !confirm(`이 모양을 쓰는 브러시가 ${users.length}개 있어요. 모두 둥근 끝으로 바꾸고 지울까요?`)) return;
  for (const b of users) b.tip = 'round';
  removeTip(id);
  saveTips();
  saveSettings();
  buildToolPanel();
  status('끝 모양을 지웠습니다.');
}

const BRUSH_FILE = 'drawing-studio-brush';

async function exportBrush(s, isBrush) {
  const b = { ...s };
  delete b.key;
  delete b.custom;
  const tips = {};
  if (b.tip && b.tip !== 'round') {
    const url = tipUrl(b.tip);
    if (url) tips[b.tip] = url;
    else b.tip = 'round';
  }
  const json = JSON.stringify({ format: BRUSH_FILE, version: 1, tool: isBrush ? 'brush' : 'eraser', brushes: [b], tips });
  const name = s.name.replace(/[\\/:*?"<>|]/g, '_') + '.dsbrush';
  try {
    const path = await api.exportFile(new TextEncoder().encode(json), name, 'dsbrush');
    if (path) status(`'${s.name}' 브러시를 내보냈습니다.`);
  } catch (err) {
    alert('브러시를 내보내지 못했습니다.\n' + err.message);
  }
}

/** 파일에서 온 브러시 값은 아는 설정만, 맞는 종류로 받음 */
function cleanBrush(raw) {
  const b = { ...BRUSH_BASE };
  for (const k of Object.keys(BRUSH_BASE)) {
    if (typeof raw[k] === typeof BRUSH_BASE[k] && (typeof raw[k] !== 'number' || Number.isFinite(raw[k]))) b[k] = raw[k];
  }
  b.size = Math.max(1, Math.min(1000, b.size));
  b.name = String(raw.name || '가져온 브러시').trim().slice(0, 24) || '가져온 브러시';
  b.custom = true;
  return b;
}

async function importBrushes() {
  const file = await pickFile('.dsbrush,.json');
  if (!file) return;
  try {
    let data;
    try { data = JSON.parse(await readFile(file, 'text')); } catch { data = null; }
    if (data?.format !== BRUSH_FILE || !Array.isArray(data.brushes)) throw new Error('Drawing Studio 브러시 파일이 아닙니다.');
    if (data.version > 1) throw new Error('더 새로운 버전에서 만든 브러시입니다.');
    // 같은 그림이면 이미 있는 모양과 합침 (id는 그림으로 다시 계산)
    const tipMap = {};
    for (const [id, url] of Object.entries(data.tips ?? {})) {
      if (typeof url !== 'string' || !url.startsWith('data:image/')) continue;
      const nid = tipIdFor(url);
      await registerTip(nid, url);
      tipMap[id] = nid;
    }
    const isBrush = data.tool !== 'eraser';
    const list = isBrush ? state.brushes : state.erasers;
    const names = new Set(list.map((b) => b.name));
    let first = -1;
    for (const raw of data.brushes) {
      if (!raw || typeof raw !== 'object') continue;
      const b = cleanBrush(raw);
      b.tip = tipMap[raw.tip] ?? 'round';
      const base = b.name;
      for (let n = 2; names.has(b.name); n++) b.name = `${base} (${n})`;
      names.add(b.name);
      list.push(b);
      if (first < 0) first = list.length - 1;
    }
    if (first < 0) throw new Error('브러시가 들어 있지 않습니다.');
    state[isBrush ? 'brushIndex' : 'eraserIndex'] = first;
    saveTips();
    saveSettings();
    setTool(isBrush ? 'brush' : 'eraser');
    buildToolPanel();
    status(`'${list[first].name}' 브러시를 가져왔습니다.`);
  } catch (err) {
    alert('브러시를 가져오지 못했습니다.\n' + err.message);
  }
}

function buildShapePanel(presets, props) {
  const sh = state.shape;
  const set = (k, v) => { sh[k] = v; saveSettings(); buildToolPanel(); };
  for (const [kind, label] of [['line', '직선'], ['rect', '사각형'], ['ellipse', '타원']]) {
    const b = document.createElement('button');
    b.innerHTML = icon(kind, 16) + `<span>${label}</span>`;
    b.className = 'shape-btn';
    b.classList.toggle('active', sh.kind === kind);
    b.addEventListener('click', () => set('kind', kind));
    presets.append(b);
  }
  if (sh.kind === 'line') {
    addCheck(props, '양끝을 가늘게 (입·출)', sh, 'taper');
  } else {
    buttonRow(props, [
      { label: '선', active: sh.mode === 'stroke', onClick: () => set('mode', 'stroke') },
      { label: '채우기', active: sh.mode === 'fill', onClick: () => set('mode', 'fill') },
      { label: '선 + 채우기', active: sh.mode === 'both', onClick: () => set('mode', 'both') },
    ]);
  }
  const s = brushSettings('brush');
  hint(props, `선은 지금 브러시(${s.name}, ${s.size}px)로 그려집니다. Shift: ${sh.kind === 'line' ? '15° 단위' : '정사각형·원'} · Alt: 가운데에서부터`);
}

function buildRulerPanel(presets, props) {
  const r = state.ruler;
  for (const [kind, label] of RULER_KINDS) {
    const b = document.createElement('button');
    b.textContent = label;
    b.classList.toggle('active', r.kind === kind);
    b.addEventListener('click', () => {
      // 원근 자는 소실점 위치가 다르므로, 원근 자로/에서 바꿀 때는 새로 놓음
      const regroup = (r.kind === 'perspective') !== (kind === 'perspective');
      r.kind = kind;
      if (!r.placed || regroup) r.reset(state.doc);
      r.ensureCurve();
      r.on = true;
      syncRulerUI();
      requestRender();
    });
    presets.append(b);
  }
  if (r.kind === 'perspective') {
    buttonRow(props, [
      { label: '소실점 1개', active: r.vp === 1, onClick: () => { r.vp = 1; buildToolPanel(); requestRender(); } },
      { label: '소실점 2개', active: r.vp === 2, onClick: () => { r.vp = 2; buildToolPanel(); requestRender(); } },
      { label: '소실점 3개', title: '세로선도 위나 아래의 소실점으로 모임 (내려다보기·올려다보기)', active: r.vp === 3, onClick: () => { r.vp = 3; r.ensureThird(state.doc); buildToolPanel(); requestRender(); } },
    ]);
  }
  buttonRow(props, [
    { label: r.on ? '자 켜짐' : '자 꺼짐', active: r.on, title: '자에 맞춰 그리기', onClick: () => toggleRuler() },
    { label: '가운데에 다시 놓기', onClick: () => { r.reset(state.doc); requestRender(); } },
    { label: '자 치우기', onClick: () => { r.a = r.b = null; r.on = false; syncRulerUI(); requestRender(); } },
  ]);
  const tips = {
    line: '직선 자: 자 근처에서 그리기 시작하면 선이 자를 따라 곧게 그려집니다.',
    parallel: '평행선: 어디서 그리든 자와 같은 방향으로 곧게 그려집니다.',
    radial: '집중선: 보라색 점(중심)을 향하는 직선으로 그려집니다. 만화 집중선에 쓰세요.',
    curve: '곡선 자: 자 근처에서 그리기 시작하면 곡선을 따라 그려집니다. 네모 손잡이로 휘는 정도를 바꿉니다.',
    perspective: r.vp === 3
      ? '3점 원근: 처음 움직이는 방향을 보고 세 소실점 중 하나를 향해 곧게 그려집니다. 세 번째 소실점(아래쪽)을 수평선 위로 옮기면 올려다보는 구도가 됩니다. 화면을 줄이면 손잡이가 보여요.'
      : '원근 자: 처음 움직이는 방향을 보고 소실점 쪽 / 가로(1점) / 세로 중 하나로 곧게 그려집니다. 소실점은 손잡이로 옮깁니다.',
  };
  hint(props, tips[r.kind] + ' 손잡이를 끌어 옮기고(Shift: 15° 단위), 빈 곳을 끌면 새로 놓습니다. 캔버스 옆 자 버튼으로 켜고 끕니다.');
}

/** 접었다 펼 수 있는 설정 묶음 (펼친 상태는 기억) */
function propSection(parent, id, title, fill) {
  const d = document.createElement('details');
  d.className = 'prop-section';
  d.open = state.openSections.includes(id);
  const sum = document.createElement('summary');
  sum.textContent = title;
  d.append(sum);
  d.addEventListener('toggle', () => {
    state.openSections = state.openSections.filter((x) => x !== id);
    if (d.open) state.openSections.push(id);
    saveSettings();
  });
  fill(d);
  parent.append(d);
}

let previewQueued = false;
function refreshBrushPreview() {
  if (previewQueued) return;
  previewQueued = true;
  requestAnimationFrame(() => {
    previewQueued = false;
    const cv = $('brushPreview');
    const tool = state.tool;
    if (!cv || (tool !== 'brush' && tool !== 'eraser')) return;
    drawBrushPreview(cv, brushSettings(tool), tool === 'eraser');
  });
}

const PREVIEW_COLORS = ['#e8524a', '#f2c14e', '#4a8fe8'];
/** 브러시 미리보기: 물결 모양 획 하나 (필압이 0→1→0) */
function drawBrushPreview(cv, s, erase) {
  const w = cv.width, h = cv.height;
  const base = makeCanvas(w, h);
  const bc = base.getContext('2d');
  const mixing = !erase && (s.mix > 0 || s.paint < 1);
  if (erase) {
    bc.fillStyle = '#8e9297';
    bc.fillRect(0, h * 0.2, w, h * 0.6);
  } else if (mixing) {
    // 왼쪽은 흰 바탕(원래 색), 오른쪽에 색 띠를 깔아 섞이는 모습을 보여 줌
    const x0 = w * 0.4;
    const bw = (w - x0) / PREVIEW_COLORS.length;
    PREVIEW_COLORS.forEach((c, i) => {
      bc.fillStyle = c;
      bc.fillRect(x0 + i * bw, h * 0.22, bw + 1, h * 0.56);
    });
  }
  const sc = makeCanvas(w, h);
  const ps = { ...s, size: Math.min(s.size, h * 0.5), stabilizer: 0 };
  const st = new Stroke(ps, state.fg, sc, { erase, sampler: mixing ? new Sampler(base) : null });
  const N = 80;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const x = 16 + t * (w - 32);
    const y = h / 2 + Math.sin(t * Math.PI * 2) * h * 0.2;
    st.addPoint(x, y, 0.05 + 0.95 * Math.sin(t * Math.PI));
  }
  st.end();
  if (hasTexture(ps)) applyTexture(sc.getContext('2d'), { x: 0, y: 0, w, h }, ps);
  bc.globalAlpha = ps.opacity;
  bc.globalCompositeOperation = erase ? 'destination-out' : 'source-over';
  bc.drawImage(sc, 0, 0);
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(base, 0, 0);
}

let sizeSlider = null;
function addSizeSlider(parent, s, onInput) {
  // 크기는 로그 눈금 (작은 크기를 세밀하게)
  const MAX = 1000;
  const toSlider = (v) => Math.round((Math.log(v) / Math.log(MAX)) * 1000);
  const fromSlider = (t) => Math.max(1, Math.round(Math.pow(MAX, t / 1000) * 10) / 10);
  const row = document.createElement('div');
  row.className = 'prop';
  const label = document.createElement('span');
  label.textContent = '크기';
  const input = document.createElement('input');
  input.type = 'range';
  input.min = 0;
  input.max = 1000;
  input.value = toSlider(s.size);
  const val = document.createElement('span');
  val.className = 'val';
  val.textContent = s.size;
  input.addEventListener('input', () => {
    s.size = fromSlider(+input.value);
    val.textContent = s.size;
    updateCursor();
    onInput?.();
  });
  input.addEventListener('change', saveSettings);
  row.append(label, input, val);
  parent.append(row);
  sizeSlider = { input, val, toSlider, s };
}

function addSlider(parent, name, obj, key, min, max, scale, unit, onInput) {
  const row = document.createElement('div');
  row.className = 'prop';
  const label = document.createElement('span');
  label.textContent = name;
  const input = document.createElement('input');
  input.type = 'range';
  input.min = min;
  input.max = max;
  input.value = Math.round(obj[key] * scale);
  const val = document.createElement('span');
  val.className = 'val';
  val.textContent = input.value + unit;
  input.addEventListener('input', () => {
    obj[key] = +input.value / scale;
    val.textContent = input.value + unit;
    onInput?.();
  });
  input.addEventListener('change', saveSettings);
  row.append(label, input, val);
  parent.append(row);
}

function addCheck(parent, name, obj, key, onInput) {
  const label = document.createElement('label');
  label.className = 'check';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = !!obj[key];
  input.addEventListener('change', () => {
    obj[key] = input.checked;
    saveSettings();
    onInput?.();
  });
  label.append(input, document.createTextNode(name));
  parent.append(label);
}

function changeBrushSize(factor) {
  const tool = currentTool();
  if (tool !== 'brush' && tool !== 'eraser') return;
  const s = brushSettings(tool);
  s.size = Math.max(1, Math.min(1000, Math.round(s.size * factor * 10) / 10));
  if (sizeSlider && sizeSlider.s === s) {
    sizeSlider.input.value = sizeSlider.toSlider(s.size);
    sizeSlider.val.textContent = s.size;
  }
  updateSideSliders();
  refreshBrushPreview();
  updateCursor();
  saveSettings();
}

// ------------------------------------------------------------------ 색
function updateSwatches() {
  $('fgSwatch').style.background = state.fg;
  $('bgSwatch').style.background = state.bg;
}

function setFg(c) {
  state.fg = c;
  picker.setColor(c);
  updateSwatches();
  refreshBrushPreview();
  saveSettings();
}

function addRecent(c) {
  state.recent = [c, ...state.recent.filter((x) => x !== c)].slice(0, 24);
  renderRecent();
}

function renderRecent() {
  const box = $('recentColors');
  box.innerHTML = '';
  for (const c of state.recent) {
    const d = document.createElement('div');
    d.style.background = c;
    d.title = c;
    d.addEventListener('click', () => setFg(c));
    box.append(d);
  }
}

function pickColorAt(x, y) {
  const doc = state.doc;
  if (x < 0 || y < 0 || x >= doc.width || y >= doc.height) return;
  const c = makeCanvas(1, 1);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 1, 1);
  ctx.translate(-Math.floor(x), -Math.floor(y));
  doc.composite(ctx);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  setFg(rgbToHex(r, g, b));
}

// ------------------------------------------------------------------ 이동/변형
function ensureFloating() {
  if (state.floating) return state.floating;
  if (state.doc.activeFolder) {
    status('폴더가 선택되어 있어요. 변형할 레이어를 선택하세요.');
    return null;
  }
  const layer = state.doc.active;
  if (!layer.visible) {
    status('숨겨진 레이어는 변형할 수 없습니다.');
    return null;
  }
  if (layer.comic) {
    status(layer.comic.kind === 'frames' ? '컷 레이어는 변형할 수 없어요. 컷 도구로 칸을 고치세요.' : '말풍선은 말풍선 도구로 옮기고 크기를 바꾸세요.');
    return null;
  }
  const sel = hasSelection();
  if (sel && layer.vector) {
    status('벡터 레이어는 레이어 전체만 변형할 수 있어요. 선택을 해제하세요(Ctrl+D).');
    return null;
  }
  const rect = sel ? state.selection.bounds() : alphaBounds(layer.canvas);
  if (!rect) {
    status('옮길 그림이 없습니다.');
    return null;
  }
  state.floating = new Floating(layer, rect, sel ? state.selection.mask : null);
  state.floating.origin = { x: rect.x, y: rect.y };
  requestRender();
  return state.floating;
}

function commitFloating() {
  const fl = state.floating;
  if (!fl) return;
  state.floating = null;
  if (fl.layer.vector) {
    // 벡터 레이어: 점들을 옮기고 다시 그림 (깨끗한 선 유지)
    const m = fl.matrix().multiply(new DOMMatrix().translateSelf(-fl.origin.x, -fl.origin.y));
    const ident = Math.abs(m.a - 1) + Math.abs(m.b) + Math.abs(m.c) + Math.abs(m.d - 1) + Math.abs(m.e) + Math.abs(m.f) < 1e-6;
    if (ident) fl.cancel();
    else {
      const before = fl.layer.vector.strokes;
      pushVector(fl.layer, before, before.map((r) => transformRecord(r, m)), '변형');
    }
    if (state.tool === 'transform') buildToolPanel();
    requestRender();
    return;
  }
  const { before, after } = fl.commit();
  const W = state.doc.width, H = state.doc.height;
  pushPixels(fl.layer, { x: 0, y: 0, w: W, h: H }, before, after, '변형');
  state.selection.clear();
  if (state.tool === 'transform') buildToolPanel();
  requestRender();
}

function cancelFloating() {
  const fl = state.floating;
  if (!fl) return;
  state.floating = null;
  fl.cancel();
  layersPanel.refreshThumb(fl.layer);
  if (state.tool === 'transform') buildToolPanel();
  requestRender();
}

// ------------------------------------------------------------------ 레이어 명령
function propCommand(layer, key, before, after, label) {
  return {
    label,
    undo() { layer[key] = before; layersPanel.render(); requestRender(); },
    redo() { layer[key] = after; layersPanel.render(); requestRender(); },
  };
}

function structureCommand(label, apply, revert) {
  return {
    label,
    undo() { revert(); layersPanel.render(); requestRender(); },
    redo() { apply(); layersPanel.render(); requestRender(); },
  };
}

/** 레이어 순서와 폴더 소속을 한꺼번에 기록 (폴더 관련 명령용) */
function snapshotArrangement() {
  const doc = state.doc;
  return {
    layers: doc.layers.slice(),
    folders: doc.layers.map((l) => l.folder),
    active: doc.activeIndex,
    activeFolder: doc.activeFolder,
  };
}

function restoreArrangement(snap) {
  const doc = state.doc;
  doc.layers = snap.layers.slice();
  snap.layers.forEach((l, i) => (l.folder = snap.folders[i]));
  doc.activeIndex = snap.active;
  doc.activeFolder = snap.activeFolder;
}

function commitArrangement(label, mutate) {
  commitFloating();
  const before = snapshotArrangement();
  mutate();
  const after = snapshotArrangement();
  history.push(structureCommand(label, () => restoreArrangement(after), () => restoreArrangement(before)));
  layersPanel.render();
  markDirty();
}

function commitStructure(label, apply, revert) {
  apply();
  history.push(structureCommand(label, apply, revert));
  layersPanel.render();
  markDirty();
}

const layerOps = {
  layerAdd() {
    const doc = state.doc;
    const layer = doc.newLayer();
    const f = doc.activeFolder;
    commitArrangement('새 레이어', () => {
      // 폴더를 선택했으면 폴더 맨 위에, 아니면 선택한 레이어 바로 위(같은 폴더)에
      const index = f ? doc.folderRange(f)[1] : doc.activeIndex + 1;
      layer.folder = f ?? doc.active.folder;
      doc.layers.splice(index, 0, layer);
      doc.activeIndex = index;
      doc.activeFolder = null;
    });
  },
  layerAddVector() {
    const doc = state.doc;
    doc.layerCounter++;
    const layer = new Layer(doc.width, doc.height, `벡터 ${doc.layerCounter}`);
    layer.vector = { strokes: [] };
    const f = doc.activeFolder;
    commitArrangement('새 벡터 레이어', () => {
      const index = f ? doc.folderRange(f)[1] : doc.activeIndex + 1;
      layer.folder = f ?? doc.active.folder;
      doc.layers.splice(index, 0, layer);
      doc.activeIndex = index;
      doc.activeFolder = null;
    });
    status('벡터 레이어: 지우개가 닿은 선을 통째로 지우고, 변형해도 선이 깨지지 않아요.');
  },
  /** 선택한 레이어를 새 폴더로 묶기 / 선택한 폴더 풀기 */
  layerGroup() {
    const doc = state.doc;
    const f = doc.activeFolder ?? doc.active.folder;
    if (f) {
      commitArrangement('폴더 풀기', () => {
        for (const l of doc.layers) if (l.folder === f) l.folder = null;
        doc.activeFolder = null;
      });
      status(`"${f.name}" 폴더를 풀었습니다.`);
    } else {
      const nf = doc.newFolder();
      commitArrangement('폴더 만들기', () => {
        doc.active.folder = nf;
        doc.activeFolder = nf;
      });
    }
  },
  layerDup() {
    const doc = state.doc;
    const layer = doc.active.clone();
    const index = doc.activeIndex + 1;
    const prevActive = doc.activeIndex;
    commitStructure('레이어 복제',
      () => { doc.layers.splice(index, 0, layer); doc.activeIndex = index; },
      () => { doc.layers.splice(index, 1); doc.activeIndex = prevActive; });
  },
  layerDelete() {
    const doc = state.doc;
    if (doc.activeFolder) {
      const f = doc.activeFolder;
      const [s0, e0] = doc.folderRange(f);
      if (e0 - s0 >= doc.layers.length) return status('모든 레이어를 지울 수는 없습니다.');
      commitArrangement('폴더 삭제', () => {
        doc.layers.splice(s0, e0 - s0);
        doc.activeIndex = Math.max(0, s0 - 1);
        doc.activeFolder = null;
      });
      return;
    }
    if (doc.layers.length <= 1) return status('마지막 레이어는 삭제할 수 없습니다.');
    const index = doc.activeIndex;
    const layer = doc.active;
    commitStructure('레이어 삭제',
      () => { doc.layers.splice(index, 1); doc.activeIndex = Math.max(0, index - 1); },
      () => { doc.layers.splice(index, 0, layer); doc.activeIndex = index; });
  },
  layerUp() { moveLayer(1); },
  layerDown() { moveLayer(-1); },
  layerMerge() {
    const doc = state.doc;
    if (doc.activeFolder) return status('폴더 결합은 아직 지원하지 않아요. 레이어를 선택하세요.');
    const index = doc.activeIndex;
    if (index === 0) return status('아래에 레이어가 없습니다.');
    const upper = doc.layers[index];
    const lower = doc.layers[index - 1];
    const W = doc.width, H = doc.height;
    const before = lower.ctx.getImageData(0, 0, W, H);
    if (upper.visible) {
      let src = upper.canvas;
      if (upper.clip) {
        // 아래 레이어 그림 범위로 잘라낸 뒤 합침
        src = makeCanvas(W, H);
        const sc = src.getContext('2d');
        sc.drawImage(upper.canvas, 0, 0);
        sc.globalCompositeOperation = 'destination-in';
        sc.drawImage(lower.canvas, 0, 0);
      }
      lower.ctx.globalAlpha = upper.opacity;
      lower.ctx.globalCompositeOperation = lower.lockAlpha ? 'source-atop' : upper.blend;
      lower.ctx.drawImage(src, 0, 0);
      lower.ctx.globalAlpha = 1;
      lower.ctx.globalCompositeOperation = 'source-over';
    }
    const after = lower.ctx.getImageData(0, 0, W, H);
    lower.ctx.putImageData(before, 0, 0);
    // 벡터끼리(보통 합성·불투명도 100%)면 선 기록을 합치고, 아니면 일반 레이어가 됨
    const vBefore = lower.vector;
    const cBefore = lower.comic;
    const bothVector = lower.vector && upper.vector && upper.visible && !upper.clip &&
      upper.opacity === 1 && upper.blend === 'source-over';
    const vAfter = bothVector ? { strokes: [...lower.vector.strokes, ...upper.vector.strokes] } : null;
    commitStructure('아래 레이어와 결합',
      () => { lower.ctx.putImageData(after, 0, 0); lower.vector = vAfter; lower.comic = null; doc.layers.splice(index, 1); doc.activeIndex = index - 1; layersPanel.refreshThumb(lower); },
      () => { lower.ctx.putImageData(before, 0, 0); lower.vector = vBefore; lower.comic = cBefore; doc.layers.splice(index, 0, upper); doc.activeIndex = index; });
    if (vBefore && !vAfter) status('아래 벡터 레이어가 일반 레이어로 바뀌었어요.');
  },
  /** 선택 영역이 있으면 그 안만, 없으면 레이어 전체를 지움 */
  layerClear() {
    const doc = state.doc;
    if (doc.activeFolder) return status('폴더가 선택되어 있어요. 지울 레이어를 선택하세요.');
    const layer = doc.active;
    const sel = hasSelection();
    if (layer.comic) {
      const c = layer.comic;
      const empty = c.kind === 'frames' ? { ...c, panels: [] } : { ...c, items: [] };
      pushComic(layer, c, empty, c.kind === 'frames' ? '모든 칸 지우기' : '모든 말풍선 지우기');
      return;
    }
    if (layer.vector) {
      // 벡터: 선택 영역에 걸친 선(없으면 모든 선)을 지움
      const before = layer.vector.strokes;
      let after = [];
      if (sel) {
        const m = state.selection.mask;
        const md = m.getContext('2d').getImageData(0, 0, m.width, m.height).data;
        const inside = (x, y) => {
          const ix = Math.round(x), iy = Math.round(y);
          return ix >= 0 && iy >= 0 && ix < m.width && iy < m.height && md[(iy * m.width + ix) * 4 + 3] > 127;
        };
        after = before.filter((rec) => !rec.trace.some(([x, y]) => inside(x, y)));
      }
      if (after.length !== before.length) pushVector(layer, before, after, sel ? '선택 범위 선 지우기' : '레이어 지우기');
      return;
    }
    const rect = sel ? state.selection.bounds() : { x: 0, y: 0, w: doc.width, h: doc.height };
    if (!rect) return;
    const before = layer.ctx.getImageData(rect.x, rect.y, rect.w, rect.h);
    if (sel) {
      layer.ctx.globalCompositeOperation = 'destination-out';
      layer.ctx.drawImage(state.selection.mask, 0, 0);
      layer.ctx.globalCompositeOperation = 'source-over';
    } else {
      layer.ctx.clearRect(0, 0, rect.w, rect.h);
    }
    const after = layer.ctx.getImageData(rect.x, rect.y, rect.w, rect.h);
    pushPixels(layer, rect, before, after, sel ? '선택 범위 지우기' : '레이어 지우기');
  },
};

function moveLayer(dir) {
  const doc = state.doc;
  const L = doc.layers;
  // 폴더를 선택했으면 폴더째 한 칸(옆 레이어 또는 옆 폴더 하나) 이동
  if (doc.activeFolder) {
    const [s0, e0] = doc.folderRange(doc.activeFolder);
    const n = dir > 0 ? e0 : s0 - 1;
    if (n < 0 || n >= L.length) return;
    const unit = L[n].folder ? doc.folderRange(L[n].folder) : [n, n + 1];
    commitArrangement('폴더 순서', () => {
      const block = L.slice(s0, e0);
      const other = L.slice(unit[0], unit[1]);
      const lo = Math.min(s0, unit[0]);
      const arranged = dir > 0 ? [...other, ...block] : [...block, ...other];
      doc.layers.splice(lo, arranged.length, ...arranged);
      doc.activeIndex = doc.layers.indexOf(block[block.length - 1]);
    });
    return;
  }
  const from = doc.activeIndex;
  const me = L[from];
  const to = from + dir;
  const nb = L[to];
  if (me.folder && (!nb || nb.folder !== me.folder)) {
    // 폴더 맨 끝에서 더 가면 폴더 밖으로
    commitArrangement('폴더에서 빼기', () => { me.folder = null; });
    return;
  }
  if (!nb) return;
  if (!me.folder && nb.folder) {
    // 폴더 바로 옆에서 폴더 쪽으로 가면 폴더 안으로
    commitArrangement('폴더에 넣기', () => { me.folder = nb.folder; });
    return;
  }
  commitArrangement('레이어 순서', () => {
    [L[from], L[to]] = [L[to], L[from]];
    doc.activeIndex = to;
  });
}

function pushPixels(layer, rect, before, after, label, extra = null) {
  const cmd = pixelCommand(layer, rect, before, after, label);
  const wrap = {
    label,
    undo() { cmd.undo(); extra?.undo(); layersPanel.refreshThumb(layer); requestRender(); },
    redo() { cmd.redo(); extra?.redo(); layersPanel.refreshThumb(layer); requestRender(); },
  };
  history.push(wrap);
  layersPanel.refreshThumb(layer);
  markDirty();
}

// ------------------------------------------------------------------ 선택 명령
const selectionOps = {
  selectAll() {
    state.selection.selectAll();
    requestRender();
  },
  deselect() {
    state.selection.clear();
    requestRender();
  },
};

// ------------------------------------------------------------------ 입력 (펜/마우스/터치)
const stage = $('stage');
const cursorEl = $('cursor');
let lastPointer = null;

function localPoint(e) {
  const r = view.canvas.getBoundingClientRect();
  return { sx: e.clientX - r.left, sy: e.clientY - r.top };
}

// 필압 곡선: 부드럽게 = 살짝만 눌러도 굵게, 단단하게 = 세게 눌러야 굵게
const PRESSURE_GAMMA = { soft: 0.6, normal: 1, hard: 1.6 };
function pressureOf(e) {
  if (e.pointerType !== 'pen') return 1;
  const g = PRESSURE_GAMMA[state.pressureCurve] ?? 1;
  return Math.max(0.01, Math.pow(Math.min(1, e.pressure), g));
}

/**
 * 펜 버튼으로 지우기:
 *  - S펜 옆 버튼 / 와콤 펜 옆 버튼 → 보조 버튼 (button 2, buttons & 2)
 *  - 와콤 펜 뒤쪽 지우개 → button 5, buttons & 32
 */
function isPenEraser(e) {
  if (e.pointerType !== 'pen') return false;
  if (e.button === 2 || e.button === 5 || (e.buttons & 2) !== 0 || (e.buttons & 32) !== 0) return true;
  // 일부 기기: 펜을 띄운 상태(호버)에서만 버튼 신호가 오고, 닿는 순간엔 사라짐
  return penButtonHeld;
}

// 호버 중 펜 버튼 상태 추적
let penButtonHeld = false;
function trackPenHover(e) {
  if (e.pointerType !== 'pen' || e.pressure > 0) return;
  penButtonHeld = (e.buttons & 2) !== 0 || (e.buttons & 32) !== 0;
}
stage.addEventListener('pointerover', trackPenHover);
stage.addEventListener('pointerleave', (e) => { if (e.pointerType === 'pen') penButtonHeld = false; });

// ---------- 입력 확인용 기록 (주소 뒤에 ?debug)
const DEBUG = new URLSearchParams(location.search).has('debug');
const debugLines = [];
let debugBox = null;
let lastMoveSig = '';
function debugLog(type, e) {
  if (!DEBUG) return;
  if (!debugBox) {
    debugBox = document.createElement('div');
    debugBox.style.cssText = 'position:absolute;left:8px;top:8px;background:rgba(0,0,0,.75);color:#7f7;' +
      'font:12px/1.4 Consolas,monospace;padding:6px 8px;border-radius:4px;pointer-events:none;white-space:pre;z-index:5';
    stage.append(debugBox);
  }
  let line = type;
  if (e) {
    line += ` ${e.pointerType ?? ''} button=${e.button} buttons=${e.buttons}`;
    if (e.pressure !== undefined) line += ` p=${e.pressure.toFixed(2)}`;
    if (e.pointerType === 'pen') line += ` held=${penButtonHeld}`;
  }
  if (type === 'move') {
    const sig = `${e.pointerType}|${e.button}|${e.buttons}|${e.pressure > 0}`;
    if (sig === lastMoveSig) return; // 같은 상태 반복은 생략
    lastMoveSig = sig;
  }
  debugLines.push(line);
  if (debugLines.length > 12) debugLines.shift();
  debugBox.textContent = debugLines.join('\n');
}
if (DEBUG) {
  for (const t of ['pointercancel', 'contextmenu', 'auxclick']) {
    stage.addEventListener(t, (e) => debugLog(t.replace('pointer', ''), e), true);
  }
  window.addEventListener('keydown', (e) => debugLog(`key ${e.key} code=${e.code}`), true);
}

function busy() {
  return !!(state.stroke || state.pan || state.selDrag || state.floatId !== null || state.pickingId !== null ||
    state.shapeDrag || state.rulerDrag || state.vErase || state.vedit || state.frameDrag || state.bdrag);
}

stage.addEventListener('pointerdown', (e) => {
  debugLog('down', e);
  if (e.pointerType === 'pen' && !state.penSeen) {
    state.penSeen = true;
    updateFingerButton();
    if (state.fingerDraw === null && document.body.classList.contains('touch')) status('펜을 찾았어요. 이제 손가락은 화면 이동·확대에만 써요. (캔버스 왼쪽 아래 "손가락" 버튼으로 바꿀 수 있어요)');
  }
  if (e.pointerType === 'touch') markTouch();
  if (state.playing && e.pointerType !== 'touch') stopPlayback(); // 그리기 시작하면 재생 멈춤
  if (e.pointerType === 'touch' && handleTouchDown(e)) return;
  if (busy()) return;
  try { stage.setPointerCapture(e.pointerId); } catch { /* 이미 사라진 포인터 */ }
  const { sx, sy } = localPoint(e);
  const tool = currentTool();

  if (e.button === 1 || tool === 'hand') {
    startPan(e.pointerId, sx, sy);
    return;
  }
  const penErase = isPenEraser(e);
  if (e.button !== 0 && !penErase) return;
  if (state.doc.activeFolder && (penErase || ['brush', 'eraser', 'fill', 'transform', 'shape', 'vedit', 'tone'].includes(tool))) {
    status('폴더가 선택되어 있어요. 그릴 레이어를 선택하세요.');
    return;
  }

  const p = view.toDoc(state.doc, sx, sy);
  if (penErase) {
    // 펜 버튼을 누른 채 그리면 어떤 도구든 지우개로 지움
    if (state.doc.active.comic) return status(comicBlockMsg(state.doc.active));
    startStroke(e, p, true);
    return;
  }
  if (tool === 'eyedropper') {
    pickColorAt(p.x, p.y);
    state.pickingId = e.pointerId;
    return;
  }
  if (tool === 'select') {
    const op = e.shiftKey ? 'add' : e.altKey ? 'sub' : state.selOp;
    state.selDrag = { id: e.pointerId, start: p, points: [p], op, shape: state.selShape };
    return;
  }
  if (tool === 'transform') {
    const fl = ensureFloating();
    if (!fl) return;
    if (state.tool === 'transform') buildToolPanel();
    const radius = e.pointerType === 'touch' ? 24 : 12;
    const hit = fl.hitTest(view.screenMapper(state.doc), sx, sy, radius);
    fl.beginDrag(hit, p);
    state.floatId = e.pointerId;
    return;
  }

  if (tool === 'ruler') {
    startRulerDrag(e, sx, sy, p);
    return;
  }
  if (tool === 'vedit') {
    startVectorEdit(e, sx, sy, p);
    return;
  }
  if (tool === 'frame') {
    startFrame(e, p);
    return;
  }
  if (tool === 'balloon') {
    startBalloon(e, sx, sy, p);
    return;
  }
  if (tool === 'tone') {
    toneAt(p.x, p.y);
    return;
  }
  if (state.doc.active.comic && ['brush', 'eraser', 'fill', 'shape'].includes(tool)) {
    status(comicBlockMsg(state.doc.active));
    return;
  }
  if (tool === 'shape') {
    startShape(e, p);
    return;
  }
  if (tool === 'fill') {
    if (!state.doc.active.visible) return status('숨겨진 레이어에는 그릴 수 없습니다.');
    if (state.doc.active.vector) return status('벡터 레이어에는 채우기를 할 수 없어요. 일반 레이어를 선택하세요.');
    doFill(p.x, p.y);
    return;
  }
  startStroke(e, p, tool === 'eraser');
});

function startStroke(e, p, erase) {
  const layer = state.doc.active;
  if (!layer.visible) return status('숨겨진 레이어에는 그릴 수 없습니다.');
  if (state.floating) commitFloating();
  if (erase && layer.vector) return startVectorErase(e, p, layer);
  const settings = erase ? state.erasers[state.eraserIndex] : brushSettings('brush');
  const sampler = erase || layer.vector ? null : mixSampler(settings, layer);
  const stroke = new Stroke(settings, state.fg, strokeCanvas, { erase, sampler });
  stroke.noSel = !!layer.vector; // 벡터 선은 다시 그릴 수 있어야 하므로 선택 영역으로 자르지 않음
  state.snap = state.ruler.constraint(p, view.zoom);
  state.snapPending = null;
  if (state.snap?.pending) {
    // 원근 자: 어느 방향(소실점/세로)으로 그을지는 조금 움직여 본 뒤에 정함
    state.snapPending = { start: p, cands: state.snap.pending, queue: [[p.x, p.y, pressureOf(e)]] };
    state.snap = null;
  } else if (state.snap) p = Ruler.project(state.snap, p);
  state.stroke = stroke;
  state.strokeLayer = layer;
  state.strokeId = e.pointerId;
  state.strokeType = e.pointerType;
  // 미리보기용 scratch 를 현재 레이어로 초기화
  const sc = scratch.getContext('2d');
  sc.globalCompositeOperation = 'copy';
  sc.drawImage(layer.canvas, 0, 0);
  sc.globalCompositeOperation = 'source-over';
  if (!state.snapPending) stroke.addPoint(p.x, p.y, pressureOf(e));
  requestRender();
}

/** 색 혼합 브러시면 밑색을 읽을 곳: 현재 레이어, 또는 보이는 그림 전체 */
function mixSampler(s, layer) {
  if (!(s.mix > 0 || s.paint < 1)) return null;
  if (!s.mixAll) return new Sampler(layer.canvas);
  const doc = state.doc;
  if (!mixCanvas) mixCanvas = makeCanvas(doc.width, doc.height);
  const c = mixCanvas.getContext('2d');
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  c.clearRect(0, 0, doc.width, doc.height);
  doc.composite(c);
  return new Sampler(mixCanvas);
}

// ---------- 도형 도구
function startShape(e, p) {
  const layer = state.doc.active;
  if (!layer.visible) return status('숨겨진 레이어에는 그릴 수 없습니다.');
  if (state.floating) commitFloating();
  const settings = { ...brushSettings('brush'), stabilizer: 0 };
  const sampler = layer.vector ? null : mixSampler(settings, layer);
  state.shapeDrag = { id: e.pointerId, a: p, b: p, settings, sampler, layer };
  state.strokeLayer = layer;
  state.strokeType = e.pointerType;
  const sc = scratch.getContext('2d');
  sc.globalCompositeOperation = 'copy';
  sc.drawImage(layer.canvas, 0, 0);
  sc.globalCompositeOperation = 'source-over';
  updateShape(p, e);
}

/** Shift: 직선은 15° 단위, 사각형/타원은 정사각형/원. Alt: 가운데에서부터 */
function updateShape(p, e) {
  const sd = state.shapeDrag;
  const sh = state.shape;
  let a = sd.a;
  let b = { x: p.x, y: p.y };
  if (e.shiftKey) {
    const dx = b.x - a.x, dy = b.y - a.y;
    if (sh.kind === 'line') {
      const step = Math.PI / 12;
      const ang = Math.round(Math.atan2(dy, dx) / step) * step;
      const L = Math.hypot(dx, dy);
      b = { x: a.x + Math.cos(ang) * L, y: a.y + Math.sin(ang) * L };
    } else {
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      b = { x: a.x + Math.sign(dx || 1) * d, y: a.y + Math.sign(dy || 1) * d };
    }
  }
  if (e.altKey) a = { x: 2 * sd.a.x - b.x, y: 2 * sd.a.y - b.y };
  sd.b = b;
  sd.moved = sd.moved || Math.hypot(b.x - sd.a.x, b.y - sd.a.y) * view.zoom > 3;
  const outline = shapeOutline(sh.kind, a, b, { taper: sh.taper });
  const closed = sh.kind !== 'line';
  const shape = { ...outline, fill: closed && sh.mode !== 'stroke', stroke: !closed || sh.mode !== 'fill' };
  const prev = state.stroke?.bbox;
  const st = new Stroke(sd.settings, state.fg, strokeCanvas, { sampler: sd.sampler });
  st.noSel = !!sd.layer.vector;
  st.drawShape(shape);
  if (prev) {
    // 줄어든 부분도 다시 그리도록 이전 범위까지 포함
    const d = st.dirty ?? { ...prev };
    d.x0 = Math.min(d.x0, prev.x0); d.y0 = Math.min(d.y0, prev.y0);
    d.x1 = Math.max(d.x1, prev.x1); d.y1 = Math.max(d.y1, prev.y1);
    st.dirty = d;
  }
  state.stroke = st;
  requestRender();
}

function commitShape() {
  const sd = state.shapeDrag;
  state.shapeDrag = null;
  if (!sd.moved) {
    // 끌지 않고 한 번 누른 것은 무시
    cancelStroke();
    return;
  }
  commitStroke();
}

// ---------- 자
function startRulerDrag(e, sx, sy, p) {
  const r = state.ruler;
  const radius = e.pointerType === 'touch' ? 26 : 14;
  const hit = r.hitTest(view.screenMapper(state.doc), sx, sy, radius);
  if (hit) {
    state.rulerDrag = { id: e.pointerId, mode: hit, start: p, a0: { ...r.a }, b0: { ...r.b }, c0: r.c ? { ...r.c } : null, d0: r.d ? { ...r.d } : null };
  } else {
    // 빈 곳을 끌면 자를 새로 놓음 (집중선이면 누른 곳이 중심)
    r.a = { x: p.x, y: p.y };
    r.b = { x: p.x, y: p.y };
    r.c = null;
    r.d = null;
    r.on = true;
    state.rulerDrag = { id: e.pointerId, mode: 'b', fresh: true };
    syncRulerUI();
  }
  requestRender();
}

function moveRulerDrag(p, e) {
  const d = state.rulerDrag;
  const r = state.ruler;
  if (d.mode === 'body') {
    const dx = p.x - d.start.x, dy = p.y - d.start.y;
    r.a = { x: d.a0.x + dx, y: d.a0.y + dy };
    r.b = { x: d.b0.x + dx, y: d.b0.y + dy };
    if (d.c0) r.c = { x: d.c0.x + dx, y: d.c0.y + dy };
  } else if (d.mode === 'c' || d.mode === 'd') {
    r[d.mode] = { x: p.x, y: p.y };
  } else {
    let q = { x: p.x, y: p.y };
    const o = d.mode === 'a' ? r.b : r.a;
    if (e.shiftKey) {
      const step = Math.PI / 12;
      const ang = Math.round(Math.atan2(q.y - o.y, q.x - o.x) / step) * step;
      const L = Math.hypot(q.x - o.x, q.y - o.y);
      q = { x: o.x + Math.cos(ang) * L, y: o.y + Math.sin(ang) * L };
    }
    r[d.mode] = q;
  }
  requestRender();
}

function endRulerDrag() {
  const d = state.rulerDrag;
  state.rulerDrag = null;
  const r = state.ruler;
  if (d?.fresh && Math.hypot(r.b.x - r.a.x, r.b.y - r.a.y) * view.zoom < 10) {
    r.b = { x: r.a.x + (r.kind === 'perspective' ? 600 : 150) / view.zoom, y: r.a.y };
  }
  if (r.kind === 'perspective') r.ensureThird(state.doc);
  if (d?.fresh) { r.c = null; r.ensureCurve(); }
  requestRender();
}

function syncRulerUI() {
  $('quickRuler').classList.toggle('active', state.ruler.on);
  if (state.tool === 'ruler') buildToolPanel();
}

function toggleRuler() {
  const r = state.ruler;
  if (!r.placed) r.reset(state.doc);
  r.on = !r.on;
  syncRulerUI();
  status(r.on ? '자를 켰어요. 선이 자를 따라갑니다.' : '자를 껐어요.');
  requestRender();
}

// ---------- 벡터 레이어
let vecTmp = null;
/** 벡터 레이어 그림을 기록에서 다시 그림. keep: 남길 기록만 고르는 함수(지우는 중 미리보기) */
function rasterizeVector(layer, keep = null, swap = null) {
  const doc = state.doc;
  const W = doc.width, H = doc.height;
  if (!vecTmp || vecTmp.width !== W || vecTmp.height !== H) vecTmp = makeCanvas(W, H);
  const ctx = layer.ctx;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, W, H);
  for (const rec of layer.vector.strokes) {
    if (keep && !keep(rec)) continue;
    if (swap && swap.from === rec) { drawRecord(ctx, swap.to, W, H); continue; }
    const st = Stroke.replay(rec, vecTmp);
    // 흔적(지우개·선 편집 판정용)을 실제로 그려진 모양에 맞춤
    rec.trace = st.trace;
    rec.bounds = null;
    const r = st.bbox && clampRect(st.bbox, W, H);
    if (!r) continue;
    if (hasTexture(rec.s)) applyTexture(vecTmp.getContext('2d'), r, rec.s);
    ctx.globalAlpha = rec.s.opacity;
    ctx.drawImage(vecTmp, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
  }
  ctx.restore();
  layersPanel.refreshThumb(layer);
}

/** 기록 하나를 ctx 위에 그림 (흔적은 건드리지 않음: 미리보기용) */
function drawRecord(ctx, rec, W, H) {
  if (!vecTmp || vecTmp.width !== W || vecTmp.height !== H) vecTmp = makeCanvas(W, H);
  const st = Stroke.replay(rec, vecTmp);
  const r = st.bbox && clampRect(st.bbox, W, H);
  if (!r) return;
  if (hasTexture(rec.s)) applyTexture(vecTmp.getContext('2d'), r, rec.s);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = rec.s.opacity;
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(vecTmp, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
  ctx.restore();
}

/** 벡터 기록 변경을 실행 취소에 남김 */
function pushVector(layer, before, after, label, redrawNow = true) {
  const v = layer.vector;
  v.strokes = after;
  if (redrawNow) rasterizeVector(layer);
  history.push({
    label,
    undo() { v.strokes = before; rasterizeVector(layer); requestRender(); },
    redo() { v.strokes = after; rasterizeVector(layer); requestRender(); },
  });
  layersPanel.refreshThumb(layer);
  markDirty();
  requestRender();
}

/** 벡터 지우개: 닿은 선을 통째로 지움 */
function startVectorErase(e, p, layer) {
  const s = state.erasers[state.eraserIndex];
  state.vErase = {
    id: e.pointerId, layer, r: Math.max(1, s.size / 2), removed: new Set(), last: null,
    cut: state.vEraseMode === 'cut', before: layer.vector.strokes, changed: false,
  };
  vectorEraseTo(p);
}

function vectorEraseTo(p) {
  const ve = state.vErase;
  const pts = [];
  if (ve.last) {
    const step = Math.max(1, ve.r * 0.5);
    const d = Math.hypot(p.x - ve.last.x, p.y - ve.last.y);
    const n = Math.max(1, Math.ceil(d / step));
    for (let i = 1; i <= n; i++) pts.push({ x: ve.last.x + ((p.x - ve.last.x) * i) / n, y: ve.last.y + ((p.y - ve.last.y) * i) / n });
  } else pts.push(p);
  ve.last = p;
  if (ve.cut) return vectorCutAt(ve, pts);
  let hit = false;
  for (const rec of ve.layer.vector.strokes) {
    if (ve.removed.has(rec)) continue;
    if (pts.some((q) => traceHits(rec, q.x, q.y, ve.r))) {
      ve.removed.add(rec);
      hit = true;
    }
  }
  if (hit) {
    rasterizeVector(ve.layer, (rec) => !ve.removed.has(rec));
    requestRender();
  }
}

/** 교차점까지 지우기: 닿은 선을 양옆 교차점 사이만 잘라냄 */
function vectorCutAt(ve, pts) {
  const v = ve.layer.vector;
  let changed = false;
  for (const q of pts) {
    for (let i = v.strokes.length - 1; i >= 0; i--) {
      const rec = v.strokes[i];
      if (!traceHits(rec, q.x, q.y, ve.r)) continue;
      const next = cutRecord(rec, v.strokes, q);
      if (next === rec) continue;
      v.strokes = next ? v.strokes.map((r) => (r === rec ? next : r)) : v.strokes.filter((r) => r !== rec);
      changed = true;
      // 잘린 모양으로 흔적을 새로 만든 뒤 다음 판정
      rasterizeVector(ve.layer);
    }
  }
  if (changed) {
    ve.changed = true;
    requestRender();
  }
}

function commitVectorErase() {
  const ve = state.vErase;
  state.vErase = null;
  if (ve.cut) {
    if (!ve.changed) return;
    const after = ve.layer.vector.strokes;
    pushVector(ve.layer, ve.before, after, '교차점까지 지우기', false);
    return;
  }
  if (!ve.removed.size) return;
  const before = ve.layer.vector.strokes;
  pushVector(ve.layer, before, before.filter((r) => !ve.removed.has(r)), '선 지우기', false);
}

// ---------- 선 편집 (벡터 레이어의 선 고르기 · 옮기기 · 점 끌어 모양 고치기 · 굵기/색 바꾸기)
function validVsel() {
  const vs = state.vsel;
  if (!vs) return null;
  const layer = state.doc.active;
  if (vs.layer !== layer || !layer.vector || !layer.vector.strokes.includes(vs.rec)) {
    state.vsel = null;
    return null;
  }
  return currentTool() === 'vedit' ? vs : null;
}

const isClosed = (rec) => !!rec.shape?.closed;

/** 점마다 처음부터의 길이 */
function arcLengths(pts, closed) {
  const a = [0];
  for (let i = 1; i < pts.length; i++) a.push(a[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const n = pts.length;
  a.total = a[n - 1] + (closed && n > 1 ? Math.hypot(pts[0][0] - pts[n - 1][0], pts[0][1] - pts[n - 1][1]) : 0);
  return a;
}

/** 화면에 보일 손잡이 점 (너무 촘촘하지 않게 골라냄) */
function vselHandles(pts, closed) {
  if (!pts.length) return [];
  const step = 28 / view.zoom;
  const idx = [0];
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (acc >= step) { idx.push(i); acc = 0; }
  }
  const last = pts.length - 1;
  if (!closed && idx[idx.length - 1] !== last) {
    if (idx.length > 1 && acc < step * 0.4) idx[idx.length - 1] = last;
    else idx.push(last);
  }
  return idx;
}

function shownRec() {
  return state.vedit?.cur ?? state.vsel.rec;
}

function drawVselPath(ctx) {
  const rec = shownRec();
  const pts = recordPoints(rec);
  ctx.save();
  ctx.beginPath();
  pts.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
  if (isClosed(rec)) ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3 / view.zoom;
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.stroke();
  ctx.lineWidth = 1.5 / view.zoom;
  ctx.strokeStyle = '#2f80ff';
  ctx.stroke();
  ctx.restore();
}

function drawVselHandles(ctx) {
  const rec = shownRec();
  const pts = recordPoints(rec);
  const toS = view.screenMapper(state.doc);
  const size = state.penSeen ? 6 : 4.5;
  const active = state.vedit?.mode === 'point' ? state.vedit.index : -1;
  ctx.save();
  for (const i of vselHandles(pts, isClosed(rec))) {
    const q = toS({ x: pts[i][0], y: pts[i][1] });
    ctx.beginPath();
    ctx.arc(q.x, q.y, size, 0, Math.PI * 2);
    ctx.fillStyle = i === active ? '#2f80ff' : '#ffffff';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#2f80ff';
    ctx.stroke();
  }
  ctx.restore();
}

function startVectorEdit(e, sx, sy, p) {
  const layer = state.doc.active;
  if (!layer.vector) return status('선 편집은 벡터 레이어에서만 돼요. 레이어 목록 아래 펜촉 버튼으로 벡터 레이어를 만드세요.');
  if (!layer.visible) return status('숨겨진 레이어입니다.');
  if (state.veditMode === 'width') {
    const dir = state.widthEdit.dir;
    state.vedit = {
      id: e.pointerId, mode: 'width', layer, before: layer.vector.strokes, last: null, moved: false,
      dir: e.altKey && dir !== 'reset' ? (dir === 'thick' ? 'thin' : 'thick') : dir,
    };
    widthEditTo(p);
    return;
  }
  const rad = e.pointerType === 'touch' ? 22 : e.pointerType === 'pen' ? 14 : 10;
  const vs = validVsel();
  if (vs) {
    // 고른 선의 손잡이 점을 잡았는지
    const pts = recordPoints(vs.rec);
    const toS = view.screenMapper(state.doc);
    let best = -1, bd = rad;
    for (const i of vselHandles(pts, isClosed(vs.rec))) {
      const q = toS({ x: pts[i][0], y: pts[i][1] });
      const d = Math.hypot(q.x - sx, q.y - sy);
      if (d <= bd) { bd = d; best = i; }
    }
    if (best >= 0) {
      state.vedit = { id: e.pointerId, mode: 'point', index: best, start: p, rec: vs.rec, pts, arcs: arcLengths(pts, isClosed(vs.rec)), cur: null, moved: false };
      requestRender();
      return;
    }
  }
  // 선 고르기 (이미 고른 선이 닿으면 그 선 우선, 아니면 맨 위의 선)
  const r = rad / view.zoom;
  const strokes = layer.vector.strokes;
  let hit = vs && traceHits(vs.rec, p.x, p.y, r) ? vs.rec : null;
  for (let i = strokes.length - 1; i >= 0 && !hit; i--) if (traceHits(strokes[i], p.x, p.y, r)) hit = strokes[i];
  if (!hit) {
    state.vsel = null;
    buildToolPanel();
    requestRender();
    return;
  }
  state.vsel = { layer, rec: hit };
  state.vedit = { id: e.pointerId, mode: 'move', start: p, rec: hit, pts: recordPoints(hit), cur: null, moved: false };
  buildToolPanel();
  requestRender();
}

/**
 * 굵기 고치기: 펜이 지나간 곳 근처(범위 안) 점들의 굵기 배율(점의 4번째 값)을 바꿈.
 * 문지른 거리만큼 조금씩 바뀌어서, 여러 번 문지를수록 더 굵어/가늘어짐.
 */
let widthRasterQueued = false;
function widthEditTo(p) {
  const we = state.vedit;
  const R = Math.max(1, state.veditRange / view.zoom);
  const dist = we.last ? Math.hypot(p.x - we.last.x, p.y - we.last.y) : R * 0.25;
  we.last = p;
  requestRender(); // 범위 원 표시
  if (dist <= 0) return;
  const amt = state.widthEdit.strength * Math.min(1, dist / R) * 1.2;
  let changed = false;
  const next = we.layer.vector.strokes.map((rec) => {
    if (rec.shape?.fill && !rec.shape.stroke) return rec;
    if (!traceHits(rec, p.x, p.y, R)) return rec;
    let hit = false;
    const pts = recordPoints(rec).map((pt) => {
      const d = Math.hypot(pt[0] - p.x, pt[1] - p.y);
      if (d >= R) return pt;
      const w = 0.5 + 0.5 * Math.cos((Math.PI * d) / R);
      const k0 = pt[3] ?? 1;
      let k;
      if (we.dir === 'reset') k = k0 + (1 - k0) * Math.min(1, amt * w * 2);
      else k = k0 * Math.exp((we.dir === 'thin' ? -amt : amt) * w);
      k = Math.round(Math.max(0.05, Math.min(6, k)) * 1000) / 1000;
      if (k === k0) return pt;
      hit = true;
      const out = [pt[0], pt[1], pt[2]];
      if (k !== 1) out.push(k);
      return out;
    });
    if (!hit) return rec;
    changed = true;
    return withPoints(rec, pts);
  });
  if (!changed) return;
  we.layer.vector.strokes = next;
  we.moved = true;
  if (widthRasterQueued) return;
  widthRasterQueued = true;
  requestAnimationFrame(() => {
    widthRasterQueued = false;
    if (state.doc.layers.includes(we.layer)) rasterizeVector(we.layer);
    requestRender();
  });
}

function endWidthEdit(we) {
  if (!we.moved) { requestRender(); return; }
  const after = we.layer.vector.strokes;
  // 고른 선이 있었으면 바뀐 선으로 이어 줌 (순서는 그대로)
  if (state.vsel?.layer === we.layer) {
    const i = we.before.indexOf(state.vsel.rec);
    if (i >= 0) state.vsel = { layer: we.layer, rec: after[i] };
  }
  pushVector(we.layer, we.before, after, '선 굵기 고치기');
}

let editBase = null;
function moveVectorEdit(p) {
  const ve = state.vedit;
  if (ve.mode === 'width') return widthEditTo(p);
  const layer = state.vsel.layer;
  const dx = p.x - ve.start.x, dy = p.y - ve.start.y;
  if (!ve.moved) {
    if (Math.hypot(dx, dy) * view.zoom < 3) return;
    ve.moved = true;
    // 고친 선을 뺀 나머지를 한 번만 그려 둠 (끄는 동안은 그 위에 고친 선만 다시 그림)
    rasterizeVector(layer, (r) => r !== ve.rec);
    const W = state.doc.width, H = state.doc.height;
    if (!editBase || editBase.width !== W || editBase.height !== H) editBase = makeCanvas(W, H);
    const bc = editBase.getContext('2d');
    bc.clearRect(0, 0, W, H);
    bc.drawImage(layer.canvas, 0, 0);
  }
  const rnd = (v) => Math.round(v * 100) / 100;
  let pts;
  if (ve.mode === 'move') {
    pts = ve.pts.map(([x, y, ...rest]) => [rnd(x + dx), rnd(y + dy), ...rest]);
  } else {
    // 잡은 점에서 멀어질수록 덜 움직임 (부드럽게 휨)
    const R = Math.max(1, state.veditRange / view.zoom);
    const s0 = ve.arcs[ve.index], total = ve.arcs.total, closed = isClosed(ve.rec);
    pts = ve.pts.map(([x, y, ...rest], i) => {
      let d = Math.abs(ve.arcs[i] - s0);
      if (closed) d = Math.min(d, total - d);
      const w = i === ve.index ? 1 : d >= R ? 0 : 0.5 + 0.5 * Math.cos((Math.PI * d) / R);
      return w ? [rnd(x + dx * w), rnd(y + dy * w), ...rest] : [x, y, ...rest];
    });
  }
  ve.cur = withPoints(ve.rec, pts);
  const W = state.doc.width, H = state.doc.height;
  const ctx = layer.ctx;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'copy';
  ctx.drawImage(editBase, 0, 0);
  ctx.restore();
  drawRecord(ctx, ve.cur, W, H);
  requestRender();
}

function endVectorEdit() {
  const ve = state.vedit;
  state.vedit = null;
  if (ve.mode === 'width') return endWidthEdit(ve);
  if (!ve.moved || !ve.cur) { requestRender(); return; }
  const layer = state.vsel.layer;
  const before = layer.vector.strokes;
  pushVector(layer, before, before.map((r) => (r === ve.rec ? ve.cur : r)), ve.mode === 'move' ? '선 옮기기' : '선 모양 고치기');
  state.vsel = { layer, rec: ve.cur };
  buildToolPanel();
}

/** 고른 선의 속성 바꾸기 (commit=false 면 미리보기만) */
function changeSelectedLine(make, label, commit) {
  const vs = state.vsel;
  if (!vs) return;
  const next = make(vs.rec);
  if (!commit) {
    rasterizeVector(vs.layer, null, { from: vs.rec, to: next });
    requestRender();
    return;
  }
  const before = vs.layer.vector.strokes;
  pushVector(vs.layer, before, before.map((r) => (r === vs.rec ? next : r)), label);
  state.vsel = { layer: vs.layer, rec: next };
  buildToolPanel();
}

function deleteSelectedLine() {
  const vs = validVsel();
  if (!vs) return;
  const before = vs.layer.vector.strokes;
  pushVector(vs.layer, before, before.filter((r) => r !== vs.rec), '선 삭제');
  state.vsel = null;
  buildToolPanel();
}

function buildVectorEditPanel(presets, props) {
  const layer = state.doc.active;
  if (!layer?.vector) {
    hint(props, '선 편집은 벡터 레이어에서만 됩니다. 레이어 목록 아래 펜촉 버튼으로 벡터 레이어를 만들고 그 위에 그리세요.');
    return;
  }
  const setMode = (m) => { state.veditMode = m; saveSettings(); buildToolPanel(); updateCursorStyle(); requestRender(); };
  buttonRow(presets, [
    { label: '모양 고치기', title: '선을 골라 옮기고, 점을 끌어 휘기', active: state.veditMode !== 'width', onClick: () => setMode('shape') },
    { label: '굵기 고치기', title: '선 위를 문질러 그 부분만 굵게/가늘게', active: state.veditMode === 'width', onClick: () => setMode('width') },
  ]);
  if (state.veditMode === 'width') {
    const w = state.widthEdit;
    const setDir = (d) => { w.dir = d; saveSettings(); buildToolPanel(); };
    buttonRow(props, [
      { label: '굵게', active: w.dir === 'thick', onClick: () => setDir('thick') },
      { label: '가늘게', active: w.dir === 'thin', onClick: () => setDir('thin') },
      { label: '원래대로', title: '문지른 곳의 굵기를 처음 굵기로', active: w.dir === 'reset', onClick: () => setDir('reset') },
    ]);
    addSlider(props, '범위', state, 'veditRange', 5, 300, 1, 'px', () => updateCursor());
    addSlider(props, '세기', w, 'strength', 5, 100, 100, '%');
    hint(props, '이 레이어의 선 위를 펜으로 문지르면 닿은 부분만 굵어지거나 가늘어져요. 여러 번 문지를수록 더 바뀌어요. Alt를 누르고 있으면 반대로.');
    return;
  }
  addSlider(props, '끌기 범위', state, 'veditRange', 5, 300, 1, 'px');
  const vs = state.vsel && state.vsel.layer === layer && layer.vector.strokes.includes(state.vsel.rec) ? state.vsel : null;
  if (!vs) {
    hint(props, '선을 누르면 골라집니다. 고른 선을 끌면 통째로 옮겨지고, 파란 점을 끌면 그 근처가 부드럽게 휩니다(끌기 범위만큼).');
    return;
  }
  const rec = vs.rec;
  const sizeRow = (label, min, max, get, apply, fmt, log = false) => {
    const row = document.createElement('div');
    row.className = 'prop';
    const lab = document.createElement('span');
    lab.textContent = label;
    const input = document.createElement('input');
    input.type = 'range';
    const toS = log ? (v) => Math.round((Math.log(v) / Math.log(max)) * 1000) : (v) => v;
    const fromS = log ? (t) => Math.max(min, Math.round(Math.pow(max, t / 1000) * 10) / 10) : (t) => t;
    input.min = log ? 0 : min;
    input.max = log ? 1000 : max;
    input.value = toS(get());
    const val = document.createElement('span');
    val.className = 'val';
    val.textContent = fmt(get());
    input.addEventListener('input', () => {
      const v = fromS(+input.value);
      val.textContent = fmt(v);
      changeSelectedLine((r) => apply(r, v), label, false);
    });
    input.addEventListener('change', () => changeSelectedLine((r) => apply(r, fromS(+input.value)), '선 ' + label + ' 바꾸기', true));
    row.append(lab, input, val);
    props.append(row);
  };
  sizeRow('굵기', 1, 1000, () => rec.s.size, (r, v) => ({ ...r, s: { ...r.s, size: v }, bounds: null }), (v) => v, true);
  sizeRow('불투명도', 1, 100, () => Math.round(rec.s.opacity * 100), (r, v) => ({ ...r, s: { ...r.s, opacity: v / 100 } }), (v) => v + '%');
  const sw = document.createElement('span');
  sw.style.cssText = `display:inline-block;width:14px;height:14px;border-radius:3px;vertical-align:-2px;margin-right:6px;border:1px solid var(--line, #888);background:${rec.color}`;
  buttonRow(props, [
    { label: '지금 색으로 바꾸기', onClick: () => changeSelectedLine((r) => ({ ...r, color: state.fg }), '선 색 바꾸기', true) },
    { label: '선 삭제', title: 'Delete', onClick: () => deleteSelectedLine() },
    { label: '선택 해제', onClick: () => { state.vsel = null; buildToolPanel(); requestRender(); } },
  ]);
  props.lastChild.prepend(sw);
  hint(props, '선을 끌면 통째로 옮겨지고, 파란 점을 끌면 그 근처가 부드럽게 휩니다. 굵기·불투명도는 이 선에만 적용됩니다.');
}

// ---------- 만화: 컷 · 말풍선 · 톤
function docSize() {
  return [state.doc.width, state.doc.height];
}

/** 컷/말풍선 데이터 변경을 실행 취소에 남김 */
function pushComic(layer, before, after, label) {
  const [W, H] = docSize();
  const apply = (c) => {
    layer.comic = c;
    renderComic(layer, W, H);
    layersPanel.refreshThumb(layer);
    requestRender();
  };
  apply(after);
  history.push({
    label,
    undo() { apply(before); if (['frame', 'balloon'].includes(state.tool)) buildToolPanel(); },
    redo() { apply(after); if (['frame', 'balloon'].includes(state.tool)) buildToolPanel(); },
  });
  markDirty();
}

/** 컷/말풍선 레이어 새로 만들기 (atTop: 맨 위에) */
function addComicLayer(name, comic, atTop) {
  const doc = state.doc;
  const [W, H] = docSize();
  doc.layerCounter++;
  const layer = new Layer(W, H, name);
  layer.comic = comic;
  renderComic(layer, W, H);
  commitArrangement(`새 ${name} 레이어`, () => {
    const index = atTop ? doc.layers.length : doc.activeIndex + 1;
    layer.folder = atTop ? null : doc.active.folder;
    doc.layers.splice(index, 0, layer);
    doc.activeIndex = index;
    doc.activeFolder = null;
  });
  return layer;
}

function comicBlockMsg(layer) {
  return layer.comic.kind === 'frames'
    ? '컷 레이어에는 그릴 수 없어요. 컷 도구로 나누거나, 아래쪽 일반 레이어에 그리세요.'
    : '말풍선 레이어에는 그릴 수 없어요. 말풍선 도구를 쓰거나 일반 레이어를 선택하세요.';
}

// ----- 컷
function frameLayer(create) {
  const doc = state.doc;
  if (doc.active?.comic?.kind === 'frames' && !doc.activeFolder) return doc.active;
  const i = doc.layers.findIndex((l) => l.comic?.kind === 'frames');
  if (i >= 0) {
    doc.activeIndex = i;
    doc.activeFolder = null;
    layersPanel.render();
    return doc.layers[i];
  }
  if (!create) return null;
  const [W, H] = docSize();
  const l = addComicLayer('컷', newFrames(W, H), true);
  status('컷 레이어를 만들었어요. 칸을 가로지르게 선을 그으면 나눠집니다.');
  return l;
}

function validFsel() {
  const fs = state.fsel;
  if (!fs) return null;
  if (fs.layer !== state.doc.active || fs.layer.comic?.kind !== 'frames' || fs.index >= fs.layer.comic.panels.length) {
    state.fsel = null;
    return null;
  }
  return fs;
}

function startFrame(e, p) {
  const had = !!frameLayer(false);
  const layer = frameLayer(true);
  if (!had) { buildToolPanel(); requestRender(); return; }
  state.frameDrag = { id: e.pointerId, layer, a: p, b: p };
  requestRender();
}

function moveFrame(p, e) {
  const fd = state.frameDrag;
  fd.b = state.frameMode === 'cut' ? snapLine(fd.a, p, e.shiftKey) : p;
  requestRender();
}

function endFrame() {
  const fd = state.frameDrag;
  state.frameDrag = null;
  const { layer, a, b } = fd;
  const fr = layer.comic;
  if (Math.hypot(b.x - a.x, b.y - a.y) * view.zoom < 6) {
    // 누르기만 했으면 칸 고르기
    let idx = -1;
    fr.panels.forEach((poly, i) => { if (pointInPoly(poly, a.x, a.y)) idx = i; });
    state.fsel = idx >= 0 ? { layer, index: idx } : null;
    buildToolPanel();
    requestRender();
    return;
  }
  state.fsel = null;
  if (state.frameMode === 'cut') {
    const panels = cutPanels(fr, a, b);
    if (!panels) { status('자를 칸이 없어요. 칸을 가로지르게 그으세요.'); requestRender(); return; }
    pushComic(layer, fr, { ...fr, panels }, '컷 나누기');
  } else {
    if (Math.abs(b.x - a.x) < 10 || Math.abs(b.y - a.y) < 10) { requestRender(); return; }
    pushComic(layer, fr, { ...fr, panels: [...fr.panels, rectPanel(a, b)] }, '컷 추가');
  }
  buildToolPanel();
}

/** 칸 폴더: 칸 모양을 기억해서, 안의 그림이 칸 밖으로 나가면 가려짐. 컷 레이어 바로 아래에 만듦 */
function makePanelFolder(frameLayerRef, index) {
  const doc = state.doc;
  const poly = frameLayerRef.comic.panels[index].map(([x, y]) => [x, y]);
  const n = doc.folders().filter((f) => f.panel).length + 1;
  const folder = doc.newFolder(`칸 ${n}`);
  folder.panel = poly;
  const layer = doc.newLayer();
  layer.folder = folder;
  commitArrangement('칸 폴더 만들기', () => {
    const fi = doc.layers.indexOf(frameLayerRef);
    const at = fi >= 0 ? fi : doc.layers.length;
    doc.layers.splice(at, 0, layer);
    doc.activeIndex = at;
    doc.activeFolder = null;
  });
  state.fsel = null;
  setTool('brush');
  status(`"${folder.name}" 폴더를 만들었어요. 이 폴더 안에 그리면 칸 밖으로 나간 부분은 보이지 않아요.`);
}

function deleteSelectedPanel() {
  const fs = validFsel();
  if (!fs) return;
  const fr = fs.layer.comic;
  pushComic(fs.layer, fr, { ...fr, panels: fr.panels.filter((_, i) => i !== fs.index) }, '칸 삭제');
  state.fsel = null;
  buildToolPanel();
}

function drawFrameOverlay(ctx) {
  const z = view.zoom;
  const fs = validFsel();
  if (fs && currentTool() === 'frame') {
    ctx.save();
    polyPath(ctx, fs.layer.comic.panels[fs.index]);
    ctx.fillStyle = 'rgba(47,128,255,0.12)';
    ctx.fill();
    ctx.lineWidth = 2 / z;
    ctx.strokeStyle = '#2f80ff';
    ctx.stroke();
    ctx.restore();
  }
  const fd = state.frameDrag;
  if (fd) {
    ctx.save();
    ctx.lineWidth = 1.5 / z;
    ctx.setLineDash([6 / z, 4 / z]);
    ctx.strokeStyle = '#e0245e';
    ctx.beginPath();
    if (state.frameMode === 'cut') {
      ctx.moveTo(fd.a.x, fd.a.y);
      ctx.lineTo(fd.b.x, fd.b.y);
    } else {
      ctx.rect(Math.min(fd.a.x, fd.b.x), Math.min(fd.a.y, fd.b.y), Math.abs(fd.b.x - fd.a.x), Math.abs(fd.b.y - fd.a.y));
    }
    ctx.stroke();
    ctx.restore();
  }
}

/** 값 슬라이더 (onInput: 끄는 중, onChange: 놓았을 때) */
function numSlider(parent, label, min, max, value, unit, onInput, onChange) {
  const row = document.createElement('div');
  row.className = 'prop';
  const lab = document.createElement('span');
  lab.textContent = label;
  const input = document.createElement('input');
  input.type = 'range';
  input.min = min;
  input.max = max;
  input.value = value;
  const val = document.createElement('span');
  val.className = 'val';
  val.textContent = value + unit;
  input.addEventListener('input', () => { val.textContent = input.value + unit; onInput?.(+input.value); });
  input.addEventListener('change', () => onChange?.(+input.value));
  row.append(lab, input, val);
  parent.append(row);
}

function buildFramePanel(presets, props) {
  const setMode = (m) => { state.frameMode = m; saveSettings(); buildToolPanel(); };
  buttonRow(presets, [
    { label: '선 그어 나누기', active: state.frameMode === 'cut', onClick: () => setMode('cut') },
    { label: '네모 칸 추가', active: state.frameMode === 'rect', onClick: () => setMode('rect') },
  ]);
  const layer = frameLayer(false);
  if (!layer) {
    buttonRow(props, [{ label: '컷 레이어 만들기', active: true, onClick: () => { frameLayer(true); buildToolPanel(); requestRender(); } }]);
    hint(props, '페이지에 큰 칸 하나가 생기고, 칸을 가로질러 선을 그으면 둘로 나뉩니다. 캔버스를 눌러도 만들어집니다.');
    return;
  }
  const fr = () => layer.comic;
  numSlider(props, '테두리', 1, 40, fr().border, 'px',
    (v) => { const c = fr(); layer.comic = { ...c, border: v }; renderComic(layer, ...docSize()); layer.comic = c; requestRender(); },
    (v) => pushComic(layer, fr(), { ...fr(), border: v }, '테두리 굵기'));
  numSlider(props, '좌우 간격', 0, 200, fr().gutterX, 'px', null, (v) => { layer.comic = { ...fr(), gutterX: v }; markDirty(); });
  numSlider(props, '위아래 간격', 0, 200, fr().gutterY, 'px', null, (v) => { layer.comic = { ...fr(), gutterY: v }; markDirty(); });
  const cover = { v: fr().cover };
  addCheck(props, '칸 바깥을 흰색으로 덮기', cover, 'v', () => pushComic(layer, fr(), { ...fr(), cover: cover.v }, '칸 바깥 덮기'));
  const fs = validFsel();
  if (fs) {
    buttonRow(props, [
      { label: '이 칸을 선택 영역으로', title: '이 칸 안에만 칠하기', onClick: () => {
        state.selection.apply(fr().panels[fs.index].map(([x, y]) => ({ x, y })), 'new');
        status('칸을 선택 영역으로 만들었어요. 이제 이 칸 안에만 칠해집니다.');
        requestRender();
      } },
      { label: '이 칸 삭제', title: 'Delete', onClick: () => deleteSelectedPanel() },
    ]);
    buttonRow(props, [
      { label: '이 칸 폴더 만들기', title: '이 칸 밖으로 나간 그림은 자동으로 가려지는 폴더 + 새 레이어', active: true, onClick: () => makePanelFolder(layer, fs.index) },
    ]);
  }
  hint(props, state.frameMode === 'cut'
    ? '칸을 가로질러 선을 그으면 간격을 두고 둘로 나뉩니다 (Shift: 15° 단위, 거의 수평·수직이면 반듯하게). 칸을 누르면 골라집니다.'
    : '빈 곳을 끌어 네모 칸을 추가합니다. 칸을 누르면 골라집니다.');
}

// ----- 말풍선
function validBsel() {
  const bs = state.bsel;
  if (!bs) return null;
  const layer = state.doc.active;
  const b = bs.layer === layer && layer.comic?.kind === 'balloons' ? layer.comic.items.find((x) => x.id === bs.id) : null;
  if (!b) { state.bsel = null; return null; }
  return { layer, b };
}

let lastBalloonTap = { id: null, t: 0 };
function startBalloon(e, sx, sy, p) {
  const layer = state.doc.active.comic?.kind === 'balloons' && !state.doc.activeFolder ? state.doc.active : null;
  const rad = e.pointerType === 'touch' ? 24 : e.pointerType === 'pen' ? 16 : 11;
  const toS = view.screenMapper(state.doc);
  const near = (q) => { const s = toS(q); return Math.hypot(s.x - sx, s.y - sy) <= rad; };
  const base = { id: e.pointerId, start: p, cur: null, moved: false, layer };
  if (layer) {
    const sel = validBsel();
    if (sel) {
      const b = sel.b;
      if (b.tail && near(b.tail)) { state.bdrag = { ...base, mode: 'tail', orig: b }; return; }
      if (near({ x: b.cx + b.rx, y: b.cy + b.ry })) { state.bdrag = { ...base, mode: 'size', orig: b }; return; }
    }
    let hit = null;
    for (const b of layer.comic.items) if (balloonHit(b, p.x, p.y, rad / view.zoom)) hit = b;
    if (hit) {
      const now = performance.now();
      const dbl = lastBalloonTap.id === hit.id && now - lastBalloonTap.t < 450;
      lastBalloonTap = { id: hit.id, t: now };
      state.bsel = { layer, id: hit.id };
      buildToolPanel();
      requestRender();
      if (dbl) { openBalloonText(layer, hit.id); return; }
      state.bdrag = { ...base, mode: 'move', orig: hit };
      return;
    }
  }
  state.bsel = null;
  state.bdrag = { ...base, mode: 'create', end: p };
  buildToolPanel();
  requestRender();
}

function previewBalloon(layer, item) {
  const keep = layer.comic;
  layer.comic = { ...keep, items: keep.items.map((b) => (b.id === item.id ? item : b)) };
  renderComic(layer, ...docSize());
  layer.comic = keep;
}

function moveBalloon(p) {
  const d = state.bdrag;
  const dx = p.x - d.start.x, dy = p.y - d.start.y;
  if (!d.moved && Math.hypot(dx, dy) * view.zoom < 4) return;
  d.moved = true;
  const o = d.orig;
  if (d.mode === 'create') d.end = p;
  else if (d.mode === 'move') d.cur = { ...o, cx: o.cx + dx, cy: o.cy + dy, tail: o.tail && { x: o.tail.x + dx, y: o.tail.y + dy } };
  else if (d.mode === 'tail') d.cur = { ...o, tail: { x: p.x, y: p.y } };
  else if (d.mode === 'size') d.cur = { ...o, rx: Math.max(20, Math.abs(p.x - o.cx)), ry: Math.max(16, Math.abs(p.y - o.cy)) };
  if (d.cur) {
    const r = Math.round;
    d.cur = { ...d.cur, cx: r(d.cur.cx), cy: r(d.cur.cy), rx: r(d.cur.rx), ry: r(d.cur.ry), tail: d.cur.tail && { x: r(d.cur.tail.x), y: r(d.cur.tail.y) } };
    previewBalloon(d.layer, d.cur);
  }
  requestRender();
}

function endBalloon() {
  const d = state.bdrag;
  state.bdrag = null;
  if (d.mode === 'create') {
    const [W, H] = docSize();
    let cx = d.start.x, cy = d.start.y, rx, ry;
    if (d.moved) {
      cx = (d.start.x + d.end.x) / 2; cy = (d.start.y + d.end.y) / 2;
      rx = Math.max(20, Math.abs(d.end.x - d.start.x) / 2); ry = Math.max(16, Math.abs(d.end.y - d.start.y) / 2);
    } else {
      rx = Math.round(Math.min(W, H) * 0.09); ry = Math.round(rx * 0.65);
    }
    const layer = d.layer ?? addComicLayer('말풍선', newBalloons(), false);
    const item = makeBalloon(Math.round(cx), Math.round(cy), Math.round(rx), Math.round(ry), state.balloon);
    const c = layer.comic;
    pushComic(layer, c, { ...c, items: [...c.items, item] }, '말풍선');
    state.bsel = { layer, id: item.id };
    buildToolPanel();
    openBalloonText(layer, item.id);
    return;
  }
  if (!d.moved || !d.cur) { requestRender(); return; }
  replaceBalloon(d.layer, d.cur, { move: '말풍선 옮기기', tail: '꼬리 옮기기', size: '말풍선 크기' }[d.mode]);
}

function replaceBalloon(layer, item, label) {
  const c = layer.comic;
  pushComic(layer, c, { ...c, items: c.items.map((b) => (b.id === item.id ? item : b)) }, label);
}

let textTarget = null;
function openBalloonText(layer, id) {
  const b = layer.comic.items.find((x) => x.id === id);
  if (!b) return;
  textTarget = { layer, id };
  $('balloonText').value = b.text;
  $('textDialog').showModal();
  setTimeout(() => $('balloonText').focus(), 50);
}

$('textDialog').addEventListener('keydown', (e) => {
  e.stopPropagation();
  // Ctrl+Enter 로 바로 넣기
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('balloonTextOk').click(); }
});
$('textDialog').addEventListener('close', () => {
  const t = textTarget;
  textTarget = null;
  if (!t || $('textDialog').returnValue !== 'ok') return;
  const b = t.layer.comic.items.find((x) => x.id === t.id);
  if (!b) return;
  const text = $('balloonText').value.replace(/\s+$/, '');
  if (text === b.text) return;
  replaceBalloon(t.layer, fitBalloon(t.layer.ctx, { ...b, text }), '말풍선 글');
  buildToolPanel();
});

function deleteSelectedBalloon() {
  const s = validBsel();
  if (!s) return;
  const c = s.layer.comic;
  pushComic(s.layer, c, { ...c, items: c.items.filter((b) => b.id !== s.b.id) }, '말풍선 삭제');
  state.bsel = null;
  buildToolPanel();
}

function drawBalloonOverlay(ctx) {
  if (currentTool() !== 'balloon') return;
  const z = view.zoom;
  const d = state.bdrag;
  if (d?.mode === 'create' && d.moved) {
    ctx.save();
    ctx.lineWidth = 1.5 / z;
    ctx.setLineDash([6 / z, 4 / z]);
    ctx.strokeStyle = '#2f80ff';
    ctx.beginPath();
    ctx.ellipse((d.start.x + d.end.x) / 2, (d.start.y + d.end.y) / 2, Math.abs(d.end.x - d.start.x) / 2, Math.abs(d.end.y - d.start.y) / 2, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  const s = validBsel();
  if (!s) return;
  const b = d?.cur ?? s.b;
  ctx.save();
  ctx.lineWidth = 1.5 / z;
  ctx.setLineDash([5 / z, 4 / z]);
  ctx.strokeStyle = '#2f80ff';
  ctx.strokeRect(b.cx - b.rx, b.cy - b.ry, b.rx * 2, b.ry * 2);
  ctx.restore();
}

function drawBalloonHandles(ctx) {
  const s = validBsel();
  if (!s || currentTool() !== 'balloon') return;
  const b = state.bdrag?.cur ?? s.b;
  const toS = view.screenMapper(state.doc);
  const size = state.penSeen ? 7 : 5;
  ctx.save();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#2f80ff';
  if (b.tail) {
    const q = toS(b.tail);
    ctx.beginPath();
    ctx.arc(q.x, q.y, size, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.stroke();
  }
  const c = toS({ x: b.cx + b.rx, y: b.cy + b.ry });
  ctx.fillStyle = '#2f80ff';
  ctx.fillRect(c.x - size, c.y - size, size * 2, size * 2);
  ctx.restore();
}

function buildBalloonPanel(presets, props) {
  const sel = validBsel();
  const cur = sel ? sel.b : state.balloon;
  const setProp = (k, v, label) => {
    state.balloon[k] = v;
    saveSettings();
    if (sel) replaceBalloon(sel.layer, k === 'size' || k === 'vertical' ? fitBalloon(sel.layer.ctx, { ...sel.b, [k]: v }) : { ...sel.b, [k]: v }, label);
    buildToolPanel();
  };
  for (const [shape, label] of BALLOON_SHAPES) {
    const b = document.createElement('button');
    b.textContent = label;
    b.classList.toggle('active', cur.shape === shape);
    b.addEventListener('click', () => setProp('shape', shape, '말풍선 모양'));
    presets.append(b);
  }
  buttonRow(props, [
    { label: '가로쓰기', active: !cur.vertical, onClick: () => setProp('vertical', false, '가로쓰기') },
    { label: '세로쓰기', title: '오른쪽 줄부터 위에서 아래로 (Enter로 다음 줄)', active: !!cur.vertical, onClick: () => setProp('vertical', true, '세로쓰기') },
  ]);
  numSlider(props, '글자 크기', 10, 200, cur.size, 'px', null, (v) => setProp('size', v, '글자 크기'));
  numSlider(props, '선 굵기', 0, 20, cur.line, 'px', null, (v) => setProp('line', v, '말풍선 선 굵기'));
  if (sel) {
    buttonRow(props, [
      { label: '글 고치기', active: true, onClick: () => openBalloonText(sel.layer, sel.b.id) },
      { label: sel.b.tail ? '꼬리 없애기' : '꼬리 넣기', onClick: () => {
        const b = sel.b;
        replaceBalloon(sel.layer, { ...b, tail: b.tail ? null : { x: b.cx - b.rx * 0.4, y: b.cy + b.ry * 1.6 } }, '꼬리');
        buildToolPanel();
      } },
      { label: '삭제', title: 'Delete', onClick: () => deleteSelectedBalloon() },
    ]);
    hint(props, '말풍선을 끌어 옮기고, 흰 동그라미로 꼬리 끝, 파란 네모로 크기를 바꿉니다. 두 번 누르면 글 고치기.');
  } else {
    hint(props, '캔버스를 끌거나 누르면 말풍선이 생기고 글을 넣는 창이 뜹니다. 지금 레이어가 말풍선 레이어가 아니면 새로 만들어집니다.');
  }
}

// ----- 톤
function toneRgb() {
  return hexToRgb(state.fg);
}

/** 톤을 붙일 레이어 (지금 레이어가 톤 레이어가 아니면 바로 위에 새로 만듦) */
function toneTarget() {
  const doc = state.doc;
  if (doc.active.tone && !doc.activeFolder) return doc.active;
  const layer = doc.newLayer('톤');
  layer.tone = true;
  commitArrangement('새 톤 레이어', () => {
    const index = doc.activeIndex + 1;
    layer.folder = doc.active.folder;
    doc.layers.splice(index, 0, layer);
    doc.activeIndex = index;
    doc.activeFolder = null;
  });
  return layer;
}

function pasteTone(rect, canvas, label) {
  const layer = toneTarget();
  if (!layer.visible) return status('숨겨진 레이어입니다.');
  const before = layer.ctx.getImageData(rect.x, rect.y, rect.w, rect.h);
  layer.ctx.drawImage(canvas, rect.x, rect.y);
  const after = layer.ctx.getImageData(rect.x, rect.y, rect.w, rect.h);
  pushPixels(layer, rect, before, after, label);
}

function toneAt(x, y) {
  const doc = state.doc;
  const res = floodFill(doc, doc.active, x, y, '#000000', { ...state.fill, referAll: true });
  if (!res) return;
  const { rect, patch } = res;
  if (hasSelection()) {
    const pc = patch.getContext('2d');
    pc.globalCompositeOperation = 'destination-in';
    pc.drawImage(state.selection.mask, -rect.x, -rect.y);
  }
  pasteTone(rect, toneFill(state.tone, toneRgb(), rect, patch), '톤 붙이기');
}

function toneSelection() {
  if (!hasSelection()) return status('먼저 선택 영역을 만드세요.');
  const rect = state.selection.bounds();
  if (!rect) return;
  pasteTone(rect, toneFill(state.tone, toneRgb(), rect, state.selection.mask, { x: -rect.x, y: -rect.y }), '선택 영역에 톤');
}

function layerToTone() {
  const doc = state.doc;
  if (doc.activeFolder) return status('폴더가 선택되어 있어요. 레이어를 선택하세요.');
  const src = doc.active;
  if (src.comic) return status('컷·말풍선 레이어는 톤으로 바꿀 수 없어요.');
  status('톤으로 바꾸는 중…');
  const out = halftone(src.canvas, state.tone, toneRgb());
  const layer = doc.newLayer(`${src.name} 톤`);
  layer.tone = true;
  layer.ctx.drawImage(out, 0, 0);
  const idx = doc.activeIndex;
  const wasVisible = src.visible;
  commitStructure('그림을 톤으로',
    () => { layer.folder = src.folder; doc.layers.splice(idx + 1, 0, layer); src.visible = false; doc.activeIndex = idx + 1; doc.activeFolder = null; },
    () => { doc.layers.splice(idx + 1, 1); src.visible = wasVisible; doc.activeIndex = idx; });
  requestRender();
  status(`'${src.name}'을(를) 톤으로 바꾼 새 레이어를 만들고, 원래 레이어는 숨겼어요.`);
}

function buildTonePanel(presets, props) {
  const t = state.tone;
  const refresh = () => {
    const cv = $('tonePreview');
    if (!cv) return;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, cv.width, cv.height);
    const tile = toneFill(t, toneRgb(), { x: 0, y: 0, w: cv.width, h: cv.height }, null);
    ctx.drawImage(tile, 0, 0);
  };
  for (const [kind, label] of TONE_KINDS) {
    const b = document.createElement('button');
    b.textContent = label;
    b.classList.toggle('active', t.kind === kind);
    b.addEventListener('click', () => { t.kind = kind; saveSettings(); buildToolPanel(); });
    presets.append(b);
  }
  const pv = document.createElement('canvas');
  pv.id = 'tonePreview';
  pv.width = 280;
  pv.height = 56;
  props.append(pv);
  numSlider(props, '간격', 2, 40, t.spacing, 'px', (v) => { t.spacing = v; refresh(); }, saveSettings);
  numSlider(props, '농도', 1, 95, Math.round(t.density * 100), '%', (v) => { t.density = v / 100; refresh(); }, saveSettings);
  if (t.kind !== 'noise') numSlider(props, '각도', 0, 90, t.angle, '°', (v) => { t.angle = v; refresh(); }, saveSettings);
  buttonRow(props, [
    { label: '선택 영역에 톤 붙이기', onClick: () => toneSelection() },
    { label: '지금 레이어를 톤으로', title: '그림의 진하기에 따라 크기가 다른 망점으로 바꿈', onClick: () => layerToTone() },
  ]);
  hint(props, '선으로 둘러싸인 곳을 누르면 그 안에 톤이 붙습니다(“톤” 레이어에, 지금 그리기 색으로). 빈틈 처리는 채우기 도구의 설정을 따릅니다.');
  refresh();
}

function startPan(id, sx, sy) {
  state.pan = { sx, sy, panX: view.panX, panY: view.panY, id };
  updateCursorStyle();
}

stage.addEventListener('pointermove', (e) => {
  trackPenHover(e);
  debugLog('move', e);
  const { sx, sy } = localPoint(e);
  if (e.pointerType === 'touch') {
    if (handleTouchMove(e, sx, sy)) return;
  } else {
    lastPointer = { sx, sy };
    moveCursor(sx, sy);
  }

  if (state.pan && e.pointerId === state.pan.id) {
    view.panX = state.pan.panX + (sx - state.pan.sx);
    view.panY = state.pan.panY + (sy - state.pan.sy);
    requestRender();
    return;
  }
  if (state.pickingId === e.pointerId) {
    const p = view.toDoc(state.doc, sx, sy);
    pickColorAt(p.x, p.y);
    return;
  }
  if (state.selDrag && e.pointerId === state.selDrag.id) {
    const sd = state.selDrag;
    const p = view.toDoc(state.doc, sx, sy);
    if (sd.shape === 'rect') {
      sd.points = rectPoints(sd.start.x, sd.start.y, p.x, p.y);
    } else {
      const last = sd.points[sd.points.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) * view.zoom > 2) sd.points.push(p);
    }
    requestRender();
    return;
  }
  if (state.floating && state.floatId === e.pointerId) {
    state.floating.dragTo(view.toDoc(state.doc, sx, sy), e.shiftKey);
    requestRender();
    return;
  }
  if (state.shapeDrag && e.pointerId === state.shapeDrag.id) {
    updateShape(view.toDoc(state.doc, sx, sy), e);
    return;
  }
  if (state.rulerDrag && e.pointerId === state.rulerDrag.id) {
    moveRulerDrag(view.toDoc(state.doc, sx, sy), e);
    return;
  }
  if (state.vErase && e.pointerId === state.vErase.id) {
    vectorEraseTo(view.toDoc(state.doc, sx, sy));
    return;
  }
  if (state.vedit && e.pointerId === state.vedit.id) {
    moveVectorEdit(view.toDoc(state.doc, sx, sy));
    return;
  }
  if (state.frameDrag && e.pointerId === state.frameDrag.id) {
    moveFrame(view.toDoc(state.doc, sx, sy), e);
    return;
  }
  if (state.bdrag && e.pointerId === state.bdrag.id) {
    moveBalloon(view.toDoc(state.doc, sx, sy));
    return;
  }
  if (state.stroke && e.pointerId === state.strokeId) {
    const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    for (const ev of events.length ? events : [e]) {
      const lp = localPoint(ev);
      let p = view.toDoc(state.doc, lp.sx, lp.sy);
      const sp = state.snapPending;
      if (sp) {
        sp.queue.push([p.x, p.y, pressureOf(ev)]);
        if (Math.hypot(p.x - sp.start.x, p.y - sp.start.y) * view.zoom < 8) continue;
        state.snap = Ruler.choose(sp.cands, sp.start, p);
        state.snapPending = null;
        for (const [x, y, pr] of sp.queue) {
          const q = Ruler.project(state.snap, { x, y });
          state.stroke.addPoint(q.x, q.y, pr);
        }
        continue;
      }
      if (state.snap) p = Ruler.project(state.snap, p);
      state.stroke.addPoint(p.x, p.y, pressureOf(ev));
    }
    requestRender();
    return;
  }
  // 변형 도구: 마우스 위치에 따라 커서 모양
  if (currentTool() === 'transform' && state.floating && e.pointerType !== 'touch') {
    const hit = state.floating.hitTest(view.screenMapper(state.doc), sx, sy, 12);
    stage.style.cursor = hit.type === 'move' ? 'move' : hit.type === 'scale' ? 'nwse-resize' : 'alias';
  }
});

function endPointer(e) {
  if (e.type === 'pointerup') debugLog('up', e);
  if (e.pointerType === 'touch') handleTouchUp(e);
  if (state.pan && e.pointerId === state.pan.id) {
    state.pan = null;
    updateCursorStyle();
  }
  if (state.pickingId === e.pointerId) state.pickingId = null;
  if (state.selDrag && e.pointerId === state.selDrag.id) finishSelection();
  if (state.floatId === e.pointerId) {
    state.floatId = null;
    state.floating?.endDrag();
    markDirty();
  }
  if (state.shapeDrag && e.pointerId === state.shapeDrag.id) commitShape();
  else if (state.stroke && e.pointerId === state.strokeId) commitStroke();
  if (state.rulerDrag && e.pointerId === state.rulerDrag.id) endRulerDrag();
  if (state.vErase && e.pointerId === state.vErase.id) commitVectorErase();
  if (state.vedit && e.pointerId === state.vedit.id) endVectorEdit();
  if (state.frameDrag && e.pointerId === state.frameDrag.id) endFrame();
  if (state.bdrag && e.pointerId === state.bdrag.id) endBalloon();
}
stage.addEventListener('pointerup', endPointer);
stage.addEventListener('pointercancel', (e) => {
  // 시스템이 입력을 가로챘을 때: 그리던 획은 버림
  if (state.shapeDrag && e.pointerId === state.shapeDrag.id) { state.shapeDrag = null; cancelStroke(); }
  if (state.stroke && e.pointerId === state.strokeId) cancelStroke();
  endPointer(e);
});
stage.addEventListener('pointerleave', (e) => {
  if (e.pointerType !== 'touch') cursorEl.style.display = 'none';
});
stage.addEventListener('pointerenter', (e) => {
  if (e.pointerType === 'touch') return;
  const { sx, sy } = localPoint(e);
  lastPointer = { sx, sy };
  moveCursor(sx, sy);
});
stage.addEventListener('contextmenu', (e) => e.preventDefault());

function finishSelection() {
  const sd = state.selDrag;
  state.selDrag = null;
  const ok = state.selection.apply(sd.points, sd.op);
  // 드래그 없이 한 번 누르면 선택 해제
  if (!ok && sd.op === 'new') state.selection.clear();
  requestRender();
}

function cancelStroke() {
  state.stroke = null;
  state.strokeLayer = null;
  state.strokeId = null;
  requestRender();
}

function commitStroke() {
  const st = state.stroke;
  const layer = state.strokeLayer;
  if (state.snapPending) {
    // 거의 안 움직이고 뗐으면 점 하나만 찍음
    const [x, y, pr] = state.snapPending.queue[0];
    st.addPoint(x, y, pr);
    state.snapPending = null;
  }
  st.end();
  state.stroke = null;
  state.strokeLayer = null;
  state.strokeId = null;
  const doc = state.doc;
  const rect = st.bbox && clampRect(st.bbox, doc.width, doc.height);
  if (!rect) { requestRender(); return; }
  const src = strokeSource(rect, st);
  const before = layer.ctx.getImageData(rect.x, rect.y, rect.w, rect.h);
  layer.ctx.globalAlpha = st.s.opacity;
  layer.ctx.globalCompositeOperation = st.compositeOp(layer);
  layer.ctx.drawImage(src, rect.x, rect.y, rect.w, rect.h, rect.x, rect.y, rect.w, rect.h);
  layer.ctx.globalAlpha = 1;
  layer.ctx.globalCompositeOperation = 'source-over';
  const after = layer.ctx.getImageData(rect.x, rect.y, rect.w, rect.h);
  let extra = null;
  if (layer.vector && !st.erase) {
    // 벡터 레이어: 그린 결과와 함께 다시 그릴 수 있는 기록을 남김
    const v = layer.vector;
    const prev = v.strokes;
    const next = [...prev, st.record()];
    v.strokes = next;
    extra = { undo() { v.strokes = prev; }, redo() { v.strokes = next; } };
  }
  pushPixels(layer, rect, before, after, st.erase ? '지우기' : st.shape ? '도형' : '그리기', extra);
  if (!st.erase) addRecent(state.fg);
}

function doFill(x, y) {
  const doc = state.doc;
  const layer = doc.active;
  const res = floodFill(doc, layer, x, y, state.fg, state.fill);
  if (!res) return;
  const { rect, patch } = res;
  if (hasSelection()) {
    const pc = patch.getContext('2d');
    pc.globalCompositeOperation = 'destination-in';
    pc.drawImage(state.selection.mask, -rect.x, -rect.y);
  }
  const before = layer.ctx.getImageData(rect.x, rect.y, rect.w, rect.h);
  layer.ctx.globalCompositeOperation = layer.lockAlpha ? 'source-atop' : 'source-over';
  layer.ctx.drawImage(patch, rect.x, rect.y);
  layer.ctx.globalCompositeOperation = 'source-over';
  const after = layer.ctx.getImageData(rect.x, rect.y, rect.w, rect.h);
  pushPixels(layer, rect, before, after, '채우기');
  addRecent(state.fg);
}

// ---------- 터치: 두 손가락 이동·확대·회전, 두 손가락 탭 = 실행 취소, 세 손가락 탭 = 다시 실행
function handleTouchDown(e) {
  const { sx, sy } = localPoint(e);
  const touches = state.touches;
  touches.set(e.pointerId, { sx, sy, x0: sx, y0: sy });
  try { stage.setPointerCapture(e.pointerId); } catch { /* 무시 */ }

  if (touches.size === 1) {
    state.tap = { start: performance.now(), max: 1, moved: false };
    state.touchIgnore = false;
    startLongPress(e.pointerId, sx, sy);
    if (!fingerDraws() && !busy()) {
      // 손가락은 화면 이동만 (펜으로 그리는 중 손바닥 무시)
      startPan(e.pointerId, sx, sy);
      return true;
    }
    return false; // 손가락으로 그림
  }

  // 손가락 2개 이상: 진행 중이던 손가락 동작 취소 후 제스처 시작
  if (state.tap) state.tap.max = Math.max(state.tap.max, touches.size);
  clearTimeout(longPressTimer);
  if (state.stroke && state.strokeType === 'touch') cancelStroke();
  if (state.selDrag) state.selDrag = null;
  if (state.floatId !== null && state.floating) {
    state.floating.endDrag();
    state.floatId = null;
  }
  if (state.pan && touches.has(state.pan.id)) state.pan = null;
  state.pickingId = null;
  if (touches.size === 2) startGesture();
  return true;
}

/** 손가락이 그림을 그리는지: 직접 정했으면 그대로, 아니면 펜을 쓰기 전까지만 */
function fingerDraws() {
  return state.fingerDraw ?? !state.penSeen;
}

function markTouch() {
  if (document.body.classList.contains('touch')) return;
  document.body.classList.add('touch');
  updateFingerButton();
}

function updateFingerButton() {
  const b = $('quickFinger');
  if (!b) return;
  const draw = fingerDraws();
  b.classList.toggle('active', draw);
  b.querySelector('span').textContent = draw ? '손 그리기' : '손 이동';
  b.title = draw ? '지금: 손가락으로 그려요. 누르면 손가락은 화면 이동만' : '지금: 손가락은 화면 이동·확대만. 누르면 손가락으로도 그려요';
}

// 손가락으로 길게 누르면(움직이지 않고 0.5초) 그 자리 색을 고름
let longPressTimer = 0;
function startLongPress(id, sx, sy) {
  clearTimeout(longPressTimer);
  longPressTimer = setTimeout(() => {
    const t = state.touches.get(id);
    if (!t || state.touches.size !== 1 || !state.tap || state.tap.moved || state.gesture) return;
    if (!['brush', 'eraser', 'fill', 'eyedropper', 'hand', 'shape', 'tone'].includes(currentTool())) return;
    if (state.stroke && state.strokeType === 'touch') cancelStroke();
    if (state.pan?.id === id) state.pan = null;
    state.touchIgnore = true; // 손을 뗄 때까지 이 손가락은 무시
    state.tap = null;
    const p = view.toDoc(state.doc, sx, sy);
    pickColorAt(p.x, p.y);
    showPickRing(sx, sy);
    status('색을 골랐어요: ' + state.fg);
  }, 500);
}

function showPickRing(sx, sy) {
  let ring = $('pickRing');
  if (!ring) {
    ring = document.createElement('div');
    ring.id = 'pickRing';
    stage.append(ring);
  }
  ring.style.left = sx + 'px';
  ring.style.top = sy + 'px';
  ring.style.borderColor = state.fg;
  ring.style.opacity = 1;
  clearTimeout(showPickRing.t);
  showPickRing.t = setTimeout(() => { ring.style.opacity = 0; }, 700);
}

function startGesture() {
  const [a, b] = [...state.touches.values()];
  const mid = { x: (a.sx + b.sx) / 2, y: (a.sy + b.sy) / 2 };
  state.gesture = {
    d0: Math.hypot(b.sx - a.sx, b.sy - a.sy) || 1,
    a0: Math.atan2(b.sy - a.sy, b.sx - a.sx),
    z0: view.zoom,
    r0: view.rot,
    docMid: view.toDoc(state.doc, mid.x, mid.y),
  };
}

function handleTouchMove(e, sx, sy) {
  const t = state.touches.get(e.pointerId);
  if (!t) return false;
  t.sx = sx;
  t.sy = sy;
  if (state.tap && Math.hypot(sx - t.x0, sy - t.y0) > 10) state.tap.moved = true;
  const g = state.gesture;
  if (g && state.touches.size >= 2) {
    const [a, b] = [...state.touches.values()];
    const d = Math.hypot(b.sx - a.sx, b.sy - a.sy) || 1;
    const ang = Math.atan2(b.sy - a.sy, b.sx - a.sx);
    const mid = { x: (a.sx + b.sx) / 2, y: (a.sy + b.sy) / 2 };
    view.zoom = Math.max(0.02, Math.min(64, (g.z0 * d) / g.d0));
    let rot = g.r0 + (ang - g.a0);
    const snap = (5 * Math.PI) / 180;
    const nearest = Math.round(rot / (Math.PI / 2)) * (Math.PI / 2);
    if (Math.abs(rot - nearest) < snap) rot = nearest; // 0°, 90° 근처에서 딱 맞춤
    view.rot = rot;
    const q = view.matrix(state.doc).transformPoint(new DOMPoint(g.docMid.x, g.docMid.y));
    view.panX += mid.x - q.x;
    view.panY += mid.y - q.y;
    requestRender();
    return true;
  }
  // 제스처 후 손가락 하나만 남은 경우는 무시
  return state.touchIgnore || state.touches.size >= 2;
}

function handleTouchUp(e) {
  const touches = state.touches;
  if (!touches.has(e.pointerId)) return;
  touches.delete(e.pointerId);
  clearTimeout(longPressTimer);
  if (state.gesture && touches.size < 2) {
    state.gesture = null;
    state.touchIgnore = touches.size > 0;
  }
  if (touches.size === 0) {
    const tap = state.tap;
    state.tap = null;
    state.touchIgnore = false;
    if (tap && !tap.moved && performance.now() - tap.start < 350) {
      if (tap.max === 2) { commands.undo(); status('실행 취소'); }
      else if (tap.max === 3) { commands.redo(); status('다시 실행'); }
    }
  }
}

// 휠: 확대/축소, Shift+휠: 회전
stage.addEventListener('wheel', (e) => {
  e.preventDefault();
  const { sx, sy } = localPoint(e);
  if (e.shiftKey) {
    view.rotateBy(state.doc, (Math.sign(e.deltaY) * 5 * Math.PI) / 180);
  } else {
    const factor = Math.pow(1.0015, -e.deltaY);
    view.zoomAt(state.doc, factor, sx, sy);
  }
  updateCursor();
  requestRender();
}, { passive: false });

// ------------------------------------------------------------------ 커서
function moveCursor(sx, sy) {
  cursorEl.style.left = sx + 'px';
  cursorEl.style.top = sy + 'px';
  updateCursor();
}

function updateCursor() {
  const tool = currentTool();
  const widthMode = tool === 'vedit' && state.veditMode === 'width' && state.doc.active?.vector;
  const show = (tool === 'brush' || tool === 'eraser' || widthMode) && lastPointer;
  if (!show) {
    cursorEl.style.display = 'none';
    return;
  }
  const d = widthMode ? state.veditRange * 2 : brushSettings(tool).size * view.zoom;
  if (d < 4) {
    cursorEl.style.display = 'none';
    stage.className = 'cursor-cross';
    return;
  }
  stage.className = 'cursor-none';
  cursorEl.style.display = 'block';
  cursorEl.style.width = d + 'px';
  cursorEl.style.height = d + 'px';
}

function updateCursorStyle() {
  const tool = currentTool();
  stage.style.cursor = '';
  if (state.pan) stage.className = 'cursor-grabbing';
  else if (tool === 'hand') stage.className = 'cursor-grab';
  else if (tool === 'brush' || tool === 'eraser') stage.className = 'cursor-none';
  else if (tool === 'vedit' && state.veditMode === 'width') stage.className = 'cursor-none';
  else if (tool === 'transform' || tool === 'vedit' || tool === 'balloon') stage.className = '';
  else stage.className = 'cursor-cross';
  updateCursor();
  phoneSync();
}

// ------------------------------------------------------------------ 상태 표시
let statusTimer = null;
function status(msg) {
  $('status').textContent = msg;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => ($('status').textContent = ''), 2500);
}

// ------------------------------------------------------------------ 파일
function confirmDiscard() {
  if (!state.dirty) return true;
  return window.confirm('저장하지 않은 변경 사항이 사라집니다. 계속할까요?');
}

/** 열기 대화상자나 탐색기에서 받은 파일을 캔버스로 */
async function openResult(res) {
  if (!res) return;
  if (res.kind === 'project') {
    const { docs, index } = await deserializeBook(res.content);
    setBook(docs, index, res.filePath);
  } else {
    const name = res.filePath.split(/[\\/]/).pop();
    setDoc(await docFromImage(res.dataUrl, name), null);
    setDirty(true);
  }
  status('열었습니다: ' + fileName());
}

const fileOps = {
  async new() {
    if (!confirmDiscard()) return;
    $('newDialog').showModal();
  },
  async open() {
    if (!confirmDiscard()) return;
    try {
      await openResult(await api.openFile());
    } catch (err) {
      alert('파일을 열 수 없습니다.\n' + err.message);
    }
  },
  /** 파일 경로로 열기 (탐색기에서 더블클릭) */
  async openPath(filePath) {
    if (!confirmDiscard()) return;
    try {
      await openResult(await api.openPath(filePath));
    } catch (err) {
      alert('파일을 열 수 없습니다.\n' + err.message);
    }
  },
  async save(forceAs = false) {
    try {
      const path = await api.saveProject(
        serializeBook(pageDocs(), state.pageIndex),
        forceAs ? null : state.filePath,
        fileName().replace(/\.[^.]+$/, '') + '.dstd',
      );
      if (!path) return;
      state.filePath = path;
      setDirty(false);
      clearTimeout(autosaveTimer);
      clearSnapshot();
      $('autosaveLabel').textContent = '저장됨';
      status('저장했습니다: ' + fileName());
    } catch (err) {
      alert('저장하지 못했습니다.\n' + err.message);
    }
  },
  saveAs() { return fileOps.save(true); },
  export() {
    stopPlayback();
    const doc = state.doc;
    const anim = doc.animFolders().length > 0;
    $('animExport').hidden = !anim;
    $('pagesExport').hidden = state.pages.length < 2;
    $('pagesExportInfo').textContent = `· ${state.pages.length}쪽`;
    if (anim) {
      const n = doc.frameCount();
      $('animExportInfo').textContent = `· ${n}프레임 · ${doc.anim.fps}fps · ${(n / doc.anim.fps).toFixed(1)}초`;
      // 큰 그림은 GIF 가 무거우니 기본 크기를 줄여 둠
      const big = Math.max(doc.width, doc.height);
      $('animScale').value = big > 2400 ? '0.25' : big > 1200 ? '0.5' : '1';
      const vf = videoFormats();
      $('exportMp4').hidden = !vf.mp4;
      $('exportWebm').hidden = !vf.webm;
    }
    $('exportDialog').showModal();
  },
  async exportAnim(kind) {
    if (state.floating) commitFloating();
    const doc = state.doc;
    const scale = +$('animScale').value || 1;
    const video = kind === 'mp4' || kind === 'webm';
    const label = kind === 'gif' ? 'GIF' : video ? kind.toUpperCase() + ' 동영상' : 'PNG 연번';
    const base = fileName().replace(/\.[^.]+$/, '');
    status(label + ' 만드는 중… 0%');
    let bytes;
    try {
      const onProgress = (t) => status(label + ' 만드는 중… ' + Math.round(t * 100) + '%');
      let audio = null;
      if (video && doc.sound && !doc.sound.muted) {
        audio = { buffer: await decodeSound(doc.sound), offset: doc.sound.offset, volume: doc.sound.volume };
      }
      if (video) status(label + ' 녹화 중… (애니메이션 길이만큼 걸려요)');
      bytes = video
        ? await writeVideo(doc, { kind, scale, audio, onProgress: (t) => status(label + ' 만드는 중… ' + Math.round(t * 100) + '% (애니메이션 길이만큼 걸려요)') })
        : kind === 'gif'
        ? await writeGif(doc, { scale, onProgress })
        : await writePngZip(doc, { scale, baseName: base, onProgress });
    } catch (err) {
      alert(label + '을(를) 만들지 못했습니다.\n' + err.message);
      return;
    }
    const path = await api.exportFile(bytes, base + (video ? '.' + kind : kind === 'gif' ? '.gif' : '_frames.zip'), kind);
    status(path ? label + '(으)로 내보냈습니다: ' + path.split(/[\\/]/).pop() : '내보내기를 취소했습니다.');
  },
  async exportPsd() {
    if (state.floating) commitFloating();
    status('PSD 만드는 중… 0%');
    let bytes;
    try {
      bytes = await writePsd(state.doc, (t) => status('PSD 만드는 중… ' + Math.round(t * 100) + '%'));
    } catch (err) {
      alert('PSD를 만들지 못했습니다.\n' + err.message);
      return;
    }
    const path = await api.exportFile(bytes, fileName().replace(/\.[^.]+$/, '') + '.psd', 'psd');
    status(path ? 'PSD로 내보냈습니다: ' + path.split(/[\\/]/).pop() : '내보내기를 취소했습니다.');
  },
  /** 모든 쪽을 PNG 로, ZIP 하나에 */
  async exportPages() {
    if (state.floating) commitFloating();
    const base = fileName().replace(/\.[^.]+$/, '');
    const files = [];
    const n = state.pages.length;
    for (let i = 0; i < n; i++) {
      status(`모든 쪽 PNG 만드는 중… ${i + 1}/${n}`);
      const blob = await new Promise((res) => state.pages[i].doc.flatten().toBlob(res, 'image/png'));
      files.push({ name: `${base}_${String(i + 1).padStart(2, '0')}쪽.png`, data: new Uint8Array(await blob.arrayBuffer()) });
    }
    const path = await api.exportFile(makeZip(files), base + '_쪽.zip', 'zip');
    status(path ? `${n}쪽을 PNG(ZIP)로 내보냈습니다: ` + path.split(/[\\/]/).pop() : '내보내기를 취소했습니다.');
  },
  async exportPng() {
    const url = state.doc.flatten().toDataURL('image/png');
    const path = await api.exportImage(url, fileName().replace(/\.[^.]+$/, '') + '.png');
    if (path) status('내보냈습니다: ' + path.split(/[\\/]/).pop());
  },
};

$('newDialog').querySelectorAll('[data-size]').forEach((b) => {
  b.addEventListener('click', () => {
    const [w, h] = b.dataset.size.split('x');
    $('newW').value = w;
    $('newH').value = h;
  });
});
$('newDialog').addEventListener('close', () => {
  if ($('newDialog').returnValue !== 'ok') return;
  const w = Math.max(16, Math.min(8000, +$('newW').value | 0));
  const h = Math.max(16, Math.min(8000, +$('newH').value | 0));
  setDoc(new Doc(w, h, { paper: $('newPaper').checked }));
});
$('newDialog').addEventListener('keydown', (e) => e.stopPropagation());
$('pagesDialog').addEventListener('keydown', (e) => e.stopPropagation());
$('pagesDialog').querySelectorAll('[data-page]').forEach((b) => b.addEventListener('click', async () => {
  const a = b.dataset.page;
  if (a === 'left') commands.pageMove(-1);
  else if (a === 'right') commands.pageMove(1);
  else await commands[a]();
  renderPagesDialog();
}));
$('exportDialog').addEventListener('keydown', (e) => e.stopPropagation());
$('exportDialog').addEventListener('close', () => {
  const v = $('exportDialog').returnValue;
  if (v === 'png') commands.exportPng();
  else if (v === 'psd') commands.exportPsd();
  else if (v === 'gif' || v === 'zip' || v === 'mp4' || v === 'webm') commands.exportAnim(v);
  else if (v === 'pages') commands.exportPages();
});

// ------------------------------------------------------------------ 보기 명령
const viewOps = {
  togglePanels() { setPanelsHidden(!state.panelsHidden); },
  fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else document.documentElement.requestFullscreen?.().catch(() => status('전체 화면으로 바꿀 수 없어요.'));
  },
  undo() {
    if (state.floating) return cancelFloating();
    if (!busy() && history.undo()) markDirty();
  },
  redo() {
    if (state.floating) return;
    if (!busy() && history.redo()) markDirty();
  },
  zoomIn() { view.zoomAt(state.doc, 1.25, view.cssW / 2, view.cssH / 2); updateCursor(); requestRender(); },
  zoomOut() { view.zoomAt(state.doc, 0.8, view.cssW / 2, view.cssH / 2); updateCursor(); requestRender(); },
  fit() { view.fit(state.doc); updateCursor(); requestRender(); },
  rotateLeft() { view.rotateBy(state.doc, -Math.PI / 12); requestRender(); },
  rotateRight() { view.rotateBy(state.doc, Math.PI / 12); requestRender(); },
  flip() { view.toggleFlip(state.doc); requestRender(); status(view.flip ? '좌우 반전 보기' : '반전 해제'); },
  timeline() { showTimeline(!timeline.shown); },
  phone() { openPhoneDialog(); },
};

// 변형 중에 다른 편집 명령을 쓰면 먼저 확정
const NEEDS_COMMIT = new Set([...Object.keys(fileOps), ...Object.keys(layerOps), ...Object.keys(selectionOps), ...Object.keys(animOps), ...Object.keys(pageOps)]);
const rawCommands = { ...fileOps, ...viewOps, ...layerOps, ...selectionOps, ...animOps, ...pageOps };
const commands = {};
for (const [name, fn] of Object.entries(rawCommands)) {
  commands[name] = (...args) => {
    if (NEEDS_COMMIT.has(name)) commitFloating();
    return fn(...args);
  };
}
document.querySelectorAll('[data-cmd]').forEach((b) => {
  b.addEventListener('click', () => commands[b.dataset.cmd]?.());
});
document.querySelectorAll('.tool').forEach((b) => {
  b.addEventListener('click', () => setTool(b.dataset.tool));
});
// 캔버스 위 빠른 버튼: 누를 때 캔버스에 그려지지 않도록 이벤트를 막음
$('quickBar').addEventListener('pointerdown', (e) => e.stopPropagation());
$('quickRuler').addEventListener('click', () => toggleRuler());
$('quickErase').addEventListener('click', () => {
  if (state.tool === 'eraser') setTool(toolBeforeEraser === 'eraser' ? 'brush' : toolBeforeEraser);
  else setTool('eraser');
});
$('bgSwatch').addEventListener('click', swapColors);
$('fgSwatch').addEventListener('click', () => picker.hex.focus());

function swapColors() {
  [state.fg, state.bg] = [state.bg, state.fg];
  picker.setColor(state.fg);
  updateSwatches();
  saveSettings();
}

// ------------------------------------------------------------------ 단축키
function isTyping(e) {
  const t = e.target;
  return (t instanceof HTMLInputElement && (t.type === 'text' || t.type === 'number')) ||
    t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement;
}

window.addEventListener('keydown', (e) => {
  if (isTyping(e)) return;
  const k = e.key.toLowerCase();
  const ctrl = e.ctrlKey || e.metaKey;

  if (ctrl) {
    const map = {
      z: e.shiftKey ? 'redo' : 'undo',
      y: 'redo',
      s: e.shiftKey ? 'saveAs' : 'save',
      o: 'open',
      e: e.shiftKey ? 'layerMerge' : 'export',
      0: 'fit',
      a: 'selectAll',
      d: 'deselect',
    };
    if (k === 'n') {
      e.preventDefault();
      commands[e.shiftKey ? 'layerAdd' : 'new']();
      return;
    }
    if (k === 'g') {
      e.preventDefault();
      commands.layerGroup();
      return;
    }
    if (k === 't') {
      e.preventDefault();
      setTool('transform');
      return;
    }
    if (map[k]) {
      e.preventDefault();
      commands[map[k]]();
    }
    return;
  }

  if (e.code === 'Space' && !e.repeat) {
    e.preventDefault();
    if (!busy()) { state.tempTool = 'hand'; updateCursorStyle(); }
    return;
  }
  if (e.key === 'Alt') {
    e.preventDefault();
    if (!busy() && state.tempTool !== 'hand' && state.tool !== 'select' && state.tool !== 'transform') {
      state.tempTool = 'eyedropper';
      updateCursorStyle();
    }
    return;
  }
  if (e.repeat && !'[],.'.includes(e.key)) return;

  switch (e.key) {
    case 'Tab': e.preventDefault(); commands.togglePanels(); break;
    case 'PageUp': e.preventDefault(); commands.pagePrev(); break;
    case 'PageDown': e.preventDefault(); commands.pageNext(); break;
    case 'b': case 'B': setTool('brush'); break;
    case 'e': case 'E': $('quickErase').click(); break;
    case 'm': case 'M': setTool('select'); break;
    case 'v': case 'V': setTool('transform'); break;
    case 'g': case 'G': setTool('fill'); break;
    case 'i': case 'I': setTool('eyedropper'); break;
    case 'h': case 'H': setTool('hand'); break;
    case 'u': case 'U': setTool('shape'); break;
    case '/': toggleRuler(); break;
    case 'x': case 'X': swapColors(); break;
    case '[': changeBrushSize(1 / 1.15); break;
    case ']': changeBrushSize(1.15); break;
    case 'r': commands.rotateRight(); break;
    case 'R': commands.rotateLeft(); break;
    case 'f': case 'F': commands.flip(); break;
    case '+': case '=': commands.zoomIn(); break;
    case '-': commands.zoomOut(); break;
    case 'Delete':
      if (state.tool === 'vedit' && state.vsel) deleteSelectedLine();
      else if (state.tool === 'balloon' && validBsel()) deleteSelectedBalloon();
      else if (state.tool === 'frame' && validFsel()) deleteSelectedPanel();
      else commands.layerClear();
      break;
    case 'o': case 'O': setTool('vedit'); break;
    case ',': if (timeline.shown) setFrame(state.doc.anim.frame - 1, true); break;
    case '.': if (timeline.shown) setFrame(state.doc.anim.frame + 1, true); break;
    case 'p': case 'P': if (timeline.shown) togglePlayback(); break;
    case 'Enter':
      if (!state.floating) return;
      commitFloating();
      setTool('brush');
      break;
    case 'Escape':
      if (state.floating) { cancelFloating(); setTool('brush'); }
      else if (state.selDrag) { state.selDrag = null; requestRender(); }
      else if (hasSelection()) commands.deselect();
      else return;
      break;
    default: return;
  }
  e.preventDefault();
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'Space' && state.tempTool === 'hand') state.tempTool = null;
  else if (e.key === 'Alt' && state.tempTool === 'eyedropper') state.tempTool = null;
  else return;
  e.preventDefault();
  updateCursorStyle();
});
window.addEventListener('blur', () => {
  state.tempTool = null;
  updateCursorStyle();
});

// ------------------------------------------------------------------ 설정 저장 (localStorage)
function loadSettings() {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY)) ?? {};
  } catch {
    return {};
  }
}

let saveTimer = null;
function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    localStorage.setItem(STORE_KEY, JSON.stringify({
      fg: state.fg, bg: state.bg, recent: state.recent,
      brushes: state.brushes, erasers: state.erasers,
      brushIndex: state.brushIndex, eraserIndex: state.eraserIndex,
      fill: state.fill, selShape: state.selShape, pressureCurve: state.pressureCurve,
      openSections: state.openSections, shape: state.shape,
      vEraseMode: state.vEraseMode, veditRange: state.veditRange,
      veditMode: state.veditMode, widthEdit: state.widthEdit,
      frameMode: state.frameMode, balloon: state.balloon, tone: state.tone,
      fingerDraw: state.fingerDraw, panelsHidden: state.panelsHidden,
      phone: { room: state.phone.room, on: state.phone.on },
      v: SETTINGS_VERSION,
    }));
  }, 200);
}


// ------------------------------------------------------------------ 태블릿: 옆 슬라이더·패널 접기
const SIDE = {
  size: { max: 1000, to: (v) => Math.log(v) / Math.log(1000), from: (t) => Math.max(1, Math.round(Math.pow(1000, t) * 10) / 10) },
  opacity: { to: (v) => (v * 100 - 1) / 99, from: (t) => Math.round(1 + t * 99) / 100 },
};

/** 캔버스 왼쪽 세로 슬라이더를 지금 브러시 값에 맞춤 (브러시·지우개일 때만 보임) */
function updateSideSliders() {
  const tool = currentTool();
  const on = tool === 'brush' || tool === 'eraser';
  $('sideSliders').hidden = !on;
  if (!on) return;
  const s = brushSettings(tool);
  const set = (id, t) => {
    const el = $(id);
    t = Math.max(0, Math.min(1, t));
    // 위쪽 20px 는 이름 칸, 아래 6px 는 여백
    el.querySelector('.ss-fill').style.height = 'calc(6px + (100% - 26px) * ' + t + ')';
    el.querySelector('.ss-knob').style.bottom = 'calc(6px + (100% - 26px) * ' + t + ')';
  };
  set('sideSize', SIDE.size.to(s.size));
  set('sideOpacity', SIDE.opacity.to(s.opacity ?? 1));
}

function sideBubble(kind, s) {
  const b = $('sideBubble');
  if (kind === 'size') {
    const d = Math.max(2, Math.min(90, s.size * view.zoom));
    b.innerHTML = '<span class="dot" style="width:' + d + 'px;height:' + d + 'px"></span>' + '크기 ' + s.size + 'px';
  } else {
    b.textContent = '불투명도 ' + Math.round((s.opacity ?? 1) * 100) + '%';
  }
  const el = $(kind === 'size' ? 'sideSize' : 'sideOpacity');
  b.style.top = el.offsetTop + el.offsetHeight / 2 - 20 + 'px';
  b.hidden = false;
}

for (const [id, kind] of [['sideSize', 'size'], ['sideOpacity', 'opacity']]) {
  const el = $(id);
  const apply = (e) => {
    const r = el.getBoundingClientRect();
    const t = Math.max(0, Math.min(1, (r.bottom - 6 - e.clientY) / (r.height - 26)));
    const s = brushSettings();
    if (kind === 'size') s.size = SIDE.size.from(t);
    else s.opacity = SIDE.opacity.from(t);
    updateSideSliders();
    sideBubble(kind, s);
    refreshBrushPreview();
    updateCursor();
  };
  el.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    e.preventDefault();
    try { el.setPointerCapture(e.pointerId); } catch { /* 무시 */ }
    el.classList.add('active');
    el.dragging = true;
    apply(e);
  });
  el.addEventListener('pointermove', (e) => { if (el.dragging) apply(e); });
  const end = () => {
    if (!el.dragging) return;
    el.dragging = false;
    el.classList.remove('active');
    $('sideBubble').hidden = true;
    buildToolPanel(); // 오른쪽 패널의 슬라이더 값도 맞춤
    saveSettings();
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

function setPanelsHidden(hide, save = true) {
  state.panelsHidden = hide;
  document.body.classList.toggle('panels-hidden', hide);
  $('panelsBtn').classList.toggle('active', !hide);
  view.resize();
  requestRender();
  if (save) saveSettings();
}

$('quickFinger').addEventListener('click', () => {
  state.fingerDraw = !fingerDraws();
  updateFingerButton();
  saveSettings();
  status(state.fingerDraw ? '손가락으로도 그려요.' : '손가락은 화면 이동·확대에만 써요. (두 손가락 탭: 실행 취소, 길게 누르기: 색 고르기)');
});

document.addEventListener('fullscreenchange', () => {
  const on = !!document.fullscreenElement;
  $('fullscreenBtn').classList.toggle('active', on);
  $('fullscreenBtn').innerHTML = icon(on ? 'minimize' : 'maximize', 20);
  setTimeout(() => { view.resize(); requestRender(); }, 100);
});

// 버튼·패널을 길게 눌러도 메뉴가 뜨지 않게 (글 입력칸은 예외)
document.addEventListener('contextmenu', (e) => {
  if (!e.target.closest('input, textarea')) e.preventDefault();
});

// ------------------------------------------------------------------ 폰 단축키 패드 (js/pad.js 와 중계 서버로 이어짐)
const PHONE_TOOLS = new Set(['brush', 'eraser', 'select', 'transform', 'vedit', 'shape', 'ruler', 'frame', 'balloon', 'tone', 'fill', 'eyedropper', 'hand']);
const PHONE_ACTS = {
  undo: () => commands.undo(),
  redo: () => commands.redo(),
  save: () => commands.save(),
  eraseToggle: () => $('quickErase').click(),
  sizeUp: () => changeBrushSize(1.15),
  sizeDown: () => changeBrushSize(1 / 1.15),
  swapColors: () => swapColors(),
  flip: () => commands.flip(),
  fit: () => commands.fit(),
  zoomIn: () => commands.zoomIn(),
  zoomOut: () => commands.zoomOut(),
  rotateLeft: () => commands.rotateLeft(),
  rotateRight: () => commands.rotateRight(),
  ruler: () => toggleRuler(),
  togglePanels: () => commands.togglePanels(),
  deselect: () => commands.deselect(),
  selectAll: () => commands.selectAll(),
  layerAdd: () => commands.layerAdd(),
  play: () => { if (!timeline.shown) showTimeline(true); togglePlayback(); },
  framePrev: () => { if (timeline.shown) setFrame(state.doc.anim.frame - 1, true); },
  frameNext: () => { if (timeline.shown) setFrame(state.doc.anim.frame + 1, true); },
};

/** 폰에서 누르는 동안만 쓰는 도구 (키보드 Space·Alt 와 같음) */
function phoneHold(id, on) {
  if (id !== 'eyedropper' && id !== 'hand') return;
  if (on) {
    if (busy() || state.tempTool) return;
    if (id === 'eyedropper' && (state.tool === 'select' || state.tool === 'transform')) return;
    state.tempTool = id;
  } else if (state.tempTool === id) {
    state.tempTool = null;
  } else return;
  updateCursorStyle();
  updateSideSliders();
}

function phoneSet(k, v) {
  const tool = currentTool();
  v = Number(v);
  if ((tool !== 'brush' && tool !== 'eraser') || !Number.isFinite(v)) return;
  const s = brushSettings(tool);
  if (k === 'size') s.size = Math.max(1, Math.min(1000, Math.round(v * 10) / 10));
  else if (k === 'opacity') s.opacity = Math.max(0.01, Math.min(1, v));
  else return;
  updateSideSliders();
  refreshBrushPreview();
  updateCursor();
  clearTimeout(state.phone.panelTimer);
  state.phone.panelTimer = setTimeout(() => { buildToolPanel(); saveSettings(); }, 300);
}

function phoneMessage(m) {
  const P = state.phone;
  if (m.t === 'peers') {
    const before = P.pads;
    P.pads = Math.max(0, m.pads | 0);
    if (P.pads > before) { status('폰이 연결됐어요.'); P.last = ''; }
    else if (P.pads < before) { status('폰 연결이 끊겼어요.'); phoneHold(state.tempTool, false); }
    updatePhoneUI();
  } else if (m.t === 'replaced') {
    P.on = false;
    P.pads = 0;
    saveSettings();
    updatePhoneUI();
    status('다른 창에서 같은 폰 연결을 열어서, 이 창의 폰 연결은 껐어요.');
    return;
  } else if (m.t === 'hello') {
    P.last = '';
  } else if (m.t === 'act' && typeof m.id === 'string') {
    if (m.id.startsWith('tool:')) {
      if (PHONE_TOOLS.has(m.id.slice(5))) setTool(m.id.slice(5));
    } else if (m.id.startsWith('color:')) {
      const c = m.id.slice(6).toLowerCase();
      if (/^#[0-9a-f]{6}$/.test(c)) setFg(c);
    } else if (Object.hasOwn(PHONE_ACTS, m.id)) {
      PHONE_ACTS[m.id]();
    }
  } else if (m.t === 'hold') {
    phoneHold(m.id, !!m.on);
  } else if (m.t === 'set') {
    phoneSet(m.k, m.v);
  }
  phoneSync(true);
}

/** 지금 도구·크기·색을 폰에 알림 (바뀐 게 있을 때만, 잦은 호출은 묶어서) */
let phoneSyncTimer = null;
function phoneSync(now = false) {
  const P = state.phone;
  if (!P.sock || !P.pads) return;
  if (phoneSyncTimer && !now) return;
  clearTimeout(phoneSyncTimer);
  phoneSyncTimer = setTimeout(() => {
    phoneSyncTimer = null;
    const tool = currentTool();
    const s = tool === 'brush' || tool === 'eraser' ? brushSettings(tool) : null;
    const msg = {
      t: 'state', tool: state.tool, temp: state.tempTool, sizeable: !!s, size: s?.size ?? 0, opacity: s?.opacity ?? 1,
      fg: state.fg, recent: state.recent.slice(0, 8), ruler: !!state.ruler.on, flip: !!view.flip,
      playing: !!state.playing, panelsHidden: !!state.panelsHidden,
    };
    const j = JSON.stringify(msg);
    if (j === P.last) return;
    P.last = j;
    P.sock.send(msg);
  }, now ? 0 : 120);
}

function phoneStart() {
  const P = state.phone;
  P.on = true;
  if (!validRoom(P.room)) P.room = newRoom();
  if (!P.sock) P.sock = new RelaySocket('host', { onStatus: updatePhoneUI, onMessage: phoneMessage });
  P.sock.start(P.room);
  saveSettings();
  updatePhoneUI();
}

function phoneStop() {
  const P = state.phone;
  P.on = false;
  P.sock?.stop();
  P.pads = 0;
  phoneHold(state.tempTool, false);
  saveSettings();
  updatePhoneUI();
}

const padUrl = () => PAD_URL + '#' + state.phone.room;

function drawPhoneQr() {
  drawQr($('phoneQr'), padUrl(), 6);
  $('phoneUrl').textContent = padUrl();
}

function openPhoneDialog() {
  if (!state.phone.on) phoneStart();
  drawPhoneQr();
  updatePhoneUI();
  $('phoneDialog').showModal();
}

function updatePhoneUI() {
  const P = state.phone;
  $('phoneBtn').classList.toggle('active', P.on && P.pads > 0);
  $('phoneBtn').title = P.on && P.pads ? '폰 단축키 패드 연결됨 (' + P.pads + '대)' : '폰을 단축키 패드로 쓰기';
  const st = $('phoneStatus');
  st.className = 'phone-status ' + (!P.on ? 'off' : P.sock?.status !== 'on' ? 'wait' : P.pads ? 'on' : 'wait');
  st.textContent = !P.on ? '폰 연결이 꺼져 있어요.'
    : P.sock?.status !== 'on' ? '연결하는 중… (인터넷 연결을 확인해 주세요)'
      : P.pads ? '폰 ' + P.pads + '대 연결됨. 이제 폰 버튼을 눌러 보세요.'
        : '폰을 기다리는 중이에요. QR 코드를 찍어 주세요.';
  $('phoneToggle').textContent = P.on ? '연결 끄기' : '연결 켜기';
  $('phoneQrBox').classList.toggle('dim', !P.on);
}

$('phoneToggle').addEventListener('click', () => {
  if (state.phone.on) phoneStop();
  else { phoneStart(); drawPhoneQr(); }
});
$('phoneNew').addEventListener('click', () => {
  if (!confirm('새 코드를 만들면 지금 연결된 폰은 끊기고, 폰에서 새 QR 코드를 다시 찍어야 해요. 만들까요?')) return;
  state.phone.sock?.stop();
  state.phone.pads = 0;
  state.phone.room = newRoom();
  phoneStart();
  drawPhoneQr();
});
$('phoneCopy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(padUrl());
    status('패드 주소를 복사했어요.');
  } catch {
    status('복사할 수 없어요. 주소를 직접 옮겨 적어 주세요.');
  }
});
if (state.phone.on && validRoom(state.phone.room)) phoneStart();
updatePhoneUI();

if (navigator.maxTouchPoints > 0) markTouch();
setPanelsHidden(state.panelsHidden, false);
updateFingerButton();

// ------------------------------------------------------------------ 시작
window.addEventListener('resize', () => {
  view.resize();
  requestRender();
});

picker.setColor(state.fg);
updateSwatches();
renderRecent();
setDoc(new Doc(1920, 1080), null, { keepSnapshot: true });
setTool('brush');
loadTips();

// 시작: 탐색기에서 파일을 더블클릭해 켰으면 그 파일을, 아니면 자동 저장 복구를 묻는다
(async () => {
  const launch = await api.takeLaunchFile?.();
  if (launch) return fileOps.openPath(launch);
  const rec = await loadSnapshot();
  if (rec) offerRecovery(rec);
})();
// 앱이 켜져 있을 때 다른 파일을 더블클릭하면 이 창에서 연다
api.onLaunchFile?.((filePath) => fileOps.openPath(filePath));

// 개발/테스트용
window.__app = { state, view, history, commands, setTool, runAutosave, layersPanel, timeline, setFrame, togglePlayback, stopPlayback };
