// 자동 저장: 브라우저 저장소(IndexedDB)에 작업 중인 그림을 보관.
// 데스크톱 앱과 태블릿 브라우저 모두에서 동작. 저장하지 않고 닫거나 새로고침해도 다음에 복구할 수 있음.
import { Doc, Layer } from './document.js';
import { soundToRecord, soundFromRecord } from './sound.js';
import { serializeFolders, restoreFolders, restoreAnim, collectTips, restoreTips } from './fileio.js';

const DB_NAME = 'drawing-studio';
const STORE = 'autosave';
const KEY = 'current';

let dbPromise = null;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('이미지 변환 실패'))), 'image/png');
  });
}

/**
 * 현재 작품을 통째로 저장 (레이어는 PNG Blob).
 * meta.pages: 여러 쪽이면 모든 쪽 문서, meta.pageIndex: 지금 쪽
 */
export async function saveSnapshot(doc, meta = {}) {
  const { pages, pageIndex, ...rest } = meta;
  const cur = await pageRecord(doc);
  const record = { savedAt: Date.now(), ...cur, ...rest };
  if (pages && pages.length > 1) {
    record.pages = [];
    for (const d of pages) record.pages.push(d === doc ? cur : await pageRecord(d));
    record.pageIndex = pageIndex ?? pages.indexOf(doc);
  }
  await tx('readwrite', (s) => s.put(record, KEY));
  return record.savedAt;
}

async function pageRecord(doc) {
  const layers = [];
  for (const l of doc.layers) {
    layers.push({
      name: l.name, visible: l.visible, opacity: l.opacity, blend: l.blend,
      lockAlpha: l.lockAlpha, clip: l.clip, folder: l.folder ? l.folder.id : null,
      vector: l.vector ? l.vector.strokes : null,
      comic: l.comic,
      tone: l.tone,
      hold: l.hold,
      blob: await canvasToBlob(l.canvas),
    });
  }
  return {
    width: doc.width,
    height: doc.height,
    activeIndex: doc.activeIndex,
    layerCounter: doc.layerCounter,
    folderCounter: doc.folderCounter,
    folders: serializeFolders(doc),
    anim: { ...doc.anim },
    sound: soundToRecord(doc.sound),
    tips: collectTips(doc),
    layers,
  };
}

export async function loadSnapshot() {
  try {
    const rec = await tx('readonly', (s) => s.get(KEY));
    return rec && rec.layers?.length ? rec : null;
  } catch {
    return null;
  }
}

export async function clearSnapshot() {
  try {
    await tx('readwrite', (s) => s.delete(KEY));
  } catch { /* 무시 */ }
}

/** 자동 저장에서 작품 되살리기: { docs, index } */
export async function bookFromSnapshot(rec) {
  if (!Array.isArray(rec.pages) || rec.pages.length < 2) return { docs: [await docFromSnapshot(rec)], index: 0 };
  const docs = [];
  for (const p of rec.pages) docs.push(await docFromSnapshot(p));
  return { docs, index: Math.min(Math.max(0, rec.pageIndex | 0), docs.length - 1) };
}

export async function docFromSnapshot(rec) {
  const doc = new Doc(rec.width, rec.height, { paper: false });
  doc.layers = [];
  await restoreTips(rec.tips);
  const folders = restoreFolders(rec.folders);
  for (const ld of rec.layers) {
    const l = new Layer(rec.width, rec.height, ld.name);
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
    const bmp = await createImageBitmap(ld.blob);
    l.ctx.drawImage(bmp, 0, 0);
    bmp.close?.();
    doc.layers.push(l);
  }
  doc.layerCounter = rec.layerCounter ?? doc.layers.length;
  doc.folderCounter = rec.folderCounter ?? folders.size;
  doc.activeIndex = Math.min(Math.max(0, rec.activeIndex ?? 0), doc.layers.length - 1);
  doc.anim = restoreAnim(rec.anim, doc);
  doc.sound = soundFromRecord(rec.sound);
  return doc;
}
