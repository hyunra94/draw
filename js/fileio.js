// 작업 파일(.dstd) 저장/불러오기
// 형식: JSON. 레이어마다 PNG(data URL)와 속성을 담는다.
import { Doc, Layer, Folder, defaultAnim } from './document.js';
import { tipUrl, registerTip } from './brush.js';
import { soundToJSON, soundFromJSON } from './sound.js';

export const FORMAT = 'drawing-studio';
export const VERSION = 2; // 2: 여러 쪽(pages). 한 쪽짜리는 예전처럼 1로 저장해 옛 버전에서도 열림

export function serialize(doc) {
  return JSON.stringify({ format: FORMAT, version: 1, ...pageData(doc) });
}

/** 여러 쪽 작품 저장. 한 쪽이면 예전 형식 그대로 */
export function serializeBook(docs, index = 0) {
  if (docs.length === 1) return serialize(docs[0]);
  return JSON.stringify({ format: FORMAT, version: VERSION, pageIndex: index, pages: docs.map(pageData) });
}

function pageData(doc) {
  return {
    width: doc.width,
    height: doc.height,
    activeIndex: doc.activeIndex,
    layerCounter: doc.layerCounter,
    folderCounter: doc.folderCounter,
    folders: serializeFolders(doc),
    anim: doc.anim,
    sound: soundToJSON(doc.sound),
    tips: collectTips(doc),
    layers: doc.layers.map((l) => ({
      folder: l.folder ? l.folder.id : null,
      name: l.name,
      visible: l.visible,
      opacity: l.opacity,
      blend: l.blend,
      lockAlpha: l.lockAlpha,
      clip: l.clip,
      vector: l.vector ? l.vector.strokes : null,
      comic: l.comic,
      tone: l.tone || undefined,
      hold: l.hold !== 1 ? l.hold : undefined,
      png: l.canvas.toDataURL('image/png'),
    })),
  };
}

/** 작품 열기: { docs: [쪽...], index: 열려 있던 쪽 } */
export async function deserializeBook(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('Drawing Studio 파일이 아닙니다.'); }
  if (data?.format !== FORMAT) throw new Error('Drawing Studio 파일이 아닙니다.');
  if (data.version > VERSION) throw new Error('더 새로운 버전에서 저장된 파일입니다.');
  if (!Array.isArray(data.pages)) return { docs: [await docFromData(data)], index: 0 };
  if (!data.pages.length) throw new Error('쪽이 하나도 없습니다.');
  const docs = [];
  for (const p of data.pages) docs.push(await docFromData(p));
  return { docs, index: Math.min(Math.max(0, data.pageIndex | 0), docs.length - 1) };
}

export async function deserialize(text) {
  const { docs, index } = await deserializeBook(text);
  return docs[index];
}

async function docFromData(data) {
  const doc = new Doc(data.width, data.height, { paper: false });
  doc.layers = [];
  await restoreTips(data.tips);
  const folders = restoreFolders(data.folders);
  for (const ld of data.layers) {
    const l = new Layer(data.width, data.height, ld.name);
    l.folder = folders.get(ld.folder) ?? null;
    l.visible = ld.visible;
    l.opacity = ld.opacity;
    l.blend = ld.blend;
    l.lockAlpha = !!ld.lockAlpha;
    l.clip = !!ld.clip;
    if (Array.isArray(ld.vector)) l.vector = { strokes: ld.vector };
    if (ld.comic) l.comic = ld.comic;
    l.tone = !!ld.tone;
    l.hold = Math.max(1, ld.hold | 0 || 1);
    const img = await loadImage(ld.png);
    l.ctx.drawImage(img, 0, 0);
    doc.layers.push(l);
  }
  doc.layerCounter = data.layerCounter ?? doc.layers.length;
  doc.folderCounter = data.folderCounter ?? folders.size;
  doc.activeIndex = Math.min(Math.max(0, data.activeIndex ?? 0), doc.layers.length - 1);
  doc.anim = restoreAnim(data.anim, doc);
  doc.sound = soundFromJSON(data.sound);
  return doc;
}

/** 벡터 선이 쓰는 브러시 끝 모양 이미지 (다른 기기에서 열어도 다시 그릴 수 있게 파일에 함께 넣음) */
export function collectTips(doc) {
  const out = {};
  for (const l of doc.layers) {
    for (const rec of l.vector?.strokes ?? []) {
      const id = rec.s?.tip;
      if (id && id !== 'round' && !out[id]) {
        const url = tipUrl(id);
        if (url) out[id] = url;
      }
    }
  }
  return Object.keys(out).length ? out : undefined;
}

export async function restoreTips(tips) {
  if (!tips || typeof tips !== 'object') return;
  for (const [id, url] of Object.entries(tips)) {
    try { await registerTip(id, url); } catch { /* 못 읽은 모양은 둥근 끝으로 */ }
  }
}

/** 저장된 애니메이션 설정 (없는 값은 기본값) */
export function restoreAnim(a, doc) {
  const anim = { ...defaultAnim(), ...(a || {}) };
  anim.frame = Math.min(Math.max(0, anim.frame | 0), doc.frameCount() - 1);
  return anim;
}

export async function docFromImage(dataUrl, name) {
  const img = await loadImage(dataUrl);
  const doc = new Doc(img.naturalWidth, img.naturalHeight, { paper: false });
  const base = new Layer(doc.width, doc.height, name || '이미지');
  base.ctx.drawImage(img, 0, 0);
  doc.layers.unshift(base);
  doc.activeIndex = doc.layers.length - 1;
  return doc;
}

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('이미지를 읽을 수 없습니다.'));
    img.src = src;
  });
}

/** 폴더 정보 (레이어에는 folder id 만 저장) */
export function serializeFolders(doc) {
  return doc.folders().map((f) => ({
    id: f.id, name: f.name, visible: f.visible, opacity: f.opacity, blend: f.blend, collapsed: f.collapsed,
    anim: f.anim || undefined,
    panel: f.panel || undefined,
  }));
}

/** 저장된 폴더 목록 → Map(저장된 id → Folder) */
export function restoreFolders(list = []) {
  const map = new Map();
  for (const fd of list) {
    const f = new Folder(fd.name);
    f.visible = fd.visible;
    f.opacity = fd.opacity;
    f.blend = fd.blend;
    f.collapsed = !!fd.collapsed;
    f.anim = !!fd.anim;
    if (Array.isArray(fd.panel) && fd.panel.length >= 3) f.panel = fd.panel;
    map.set(fd.id, f);
  }
  return map;
}
