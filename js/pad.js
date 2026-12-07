// 폰 단축키 패드: 그림 앱의 QR 코드로 열고, 버튼을 누르면 그림 앱에 명령을 보낸다
import { icon, applyIcons } from './icons.js';
import { RelaySocket, validRoom } from './phonelink.js';

const $ = (id) => document.getElementById(id);

// 넣을 수 있는 기능 [id, 이름, 아이콘, 묶음]
const ACTIONS = [
  ['undo', '실행 취소', 'undo', '기본'],
  ['redo', '다시 실행', 'redo', '기본'],
  ['save', '저장', 'save', '기본'],
  ['eraseToggle', '펜 ↔ 지우개', 'eraser', '도구'],
  ['tool:brush', '브러시', 'brush', '도구'],
  ['tool:eraser', '지우개', 'eraser', '도구'],
  ['tool:eyedropper', '스포이드', 'eyedropper', '도구'],
  ['tool:hand', '손', 'hand', '도구'],
  ['tool:fill', '채우기', 'fill', '도구'],
  ['tool:select', '선택 영역', 'select', '도구'],
  ['tool:transform', '이동/변형', 'move', '도구'],
  ['tool:shape', '도형', 'shape', '도구'],
  ['tool:vedit', '선 편집', 'vedit', '도구'],
  ['hold:eyedropper', '누르는 동안 스포이드', 'eyedropper', '누르는 동안'],
  ['hold:hand', '누르는 동안 손', 'hand', '누르는 동안'],
  ['sizeDown', '브러시 작게', 'minus', '브러시·색'],
  ['sizeUp', '브러시 크게', 'plus', '브러시·색'],
  ['swapColors', '색 바꾸기', 'swap', '브러시·색'],
  ['flip', '좌우 반전', 'flip', '보기'],
  ['fit', '화면 맞추기', 'fit', '보기'],
  ['zoomIn', '확대', 'zoomIn', '보기'],
  ['zoomOut', '축소', 'zoomOut', '보기'],
  ['rotateLeft', '왼쪽 회전', 'rotateLeft', '보기'],
  ['rotateRight', '오른쪽 회전', 'rotateRight', '보기'],
  ['ruler', '자 켜기/끄기', 'ruler', '보기'],
  ['togglePanels', '패널 접기', 'sidebar', '보기'],
  ['deselect', '선택 해제', 'deselect', '선택·레이어'],
  ['selectAll', '모두 선택', 'selectAll', '선택·레이어'],
  ['layerAdd', '새 레이어', 'layerAdd', '선택·레이어'],
  ['play', '재생/멈춤', 'play', '애니메이션'],
  ['framePrev', '앞 장면', 'stepBack', '애니메이션'],
  ['frameNext', '다음 장면', 'stepForward', '애니메이션'],
].map(([id, label, ic, group]) => ({ id, label, icon: ic, group }));
const BY_ID = new Map(ACTIONS.map((a) => [a.id, a]));
const REPEAT = new Set(['sizeUp', 'sizeDown', 'zoomIn', 'zoomOut', 'rotateLeft', 'rotateRight', 'framePrev', 'frameNext', 'undo', 'redo']);
const TOOL_NAMES = {
  brush: '브러시', eraser: '지우개', select: '선택', transform: '변형', vedit: '선 편집', shape: '도형', ruler: '자',
  frame: '컷', balloon: '말풍선', tone: '톤', fill: '채우기', eyedropper: '스포이드', hand: '손',
};

const LAYOUTS = { '3x3': [3, 3], '3x4': [3, 4], '3x5': [3, 5], '4x4': [4, 4], '4x5': [4, 5] };
const DEFAULT = {
  layout: '3x4',
  slots: ['undo', 'redo', 'eraseToggle', 'hold:eyedropper', 'hold:hand', 'swapColors',
    'sizeDown', 'sizeUp', 'tool:brush', 'flip', 'fit', 'deselect'],
};
const STORE = 'ds-pad';
const ROOM_STORE = 'ds-pad-room';

function loadConf() {
  try {
    const c = JSON.parse(localStorage.getItem(STORE));
    if (c && LAYOUTS[c.layout] && Array.isArray(c.slots)) return c;
  } catch { /* 처음 */ }
  return structuredClone(DEFAULT);
}
let conf = loadConf();
const saveConf = () => localStorage.setItem(STORE, JSON.stringify(conf));

// 방 코드: QR 주소의 #뒤 → 없으면 지난번 것
let room = location.hash.slice(1);
if (validRoom(room)) {
  localStorage.setItem(ROOM_STORE, room);
  history.replaceState(null, '', location.pathname);
} else {
  room = localStorage.getItem(ROOM_STORE);
  if (!validRoom(room)) room = null;
}

let host = {}; // 그림 앱이 보내 준 지금 상태
let hostOn = false;
let editing = false;

const sock = new RelaySocket('pad', {
  onStatus(s) {
    if (s !== 'on') hostOn = false;
    if (s === 'on') sock.send({ t: 'hello' });
    updateCover();
  },
  onMessage(m) {
    if (m.t === 'host') { hostOn = !!m.on; updateCover(); if (hostOn) sock.send({ t: 'hello' }); }
    else if (m.t === 'state') { host = m; hostOn = true; updateCover(); updateState(); }
  },
});

const ready = () => sock.status === 'on' && hostOn;
const send = (m) => { if (ready()) sock.send(m); };
const buzz = () => navigator.vibrate?.(8);
const isHex = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);

// ---------------------------------------------------------------- 버튼 칸
function slotInfo(v) {
  if (typeof v === 'string' && v.startsWith('color:')) return isHex(v.slice(6)) ? { id: v, label: '', color: v.slice(6) } : null;
  return BY_ID.get(v) ?? null;
}

function renderGrid() {
  const [cols, rows] = LAYOUTS[conf.layout];
  const grid = $('grid');
  grid.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
  grid.style.gridTemplateRows = `repeat(${rows}, 1fr)`;
  grid.innerHTML = '';
  for (let i = 0; i < cols * rows; i++) {
    const info = slotInfo(conf.slots[i]);
    const b = document.createElement('button');
    b.className = 'pad-btn';
    b.dataset.i = i;
    if (!info) {
      b.classList.add('empty');
      b.innerHTML = editing ? icon('plus', 22) : '';
    } else if (info.color) {
      b.classList.add('color');
      b.innerHTML = `<span class="chip" style="background:${info.color}"></span><span class="lbl">${info.color}</span>`;
    } else {
      b.dataset.id = info.id;
      b.innerHTML = icon(info.icon, 26) + `<span class="lbl">${info.label}</span>`;
    }
    grid.append(b);
  }
  updateState();
}

function updateState() {
  const tool = host.tool;
  document.querySelectorAll('.pad-btn[data-id]').forEach((b) => {
    const id = b.dataset.id;
    let on = false;
    if (id.startsWith('tool:')) on = tool === id.slice(5);
    else if (id === 'eraseToggle') on = tool === 'eraser';
    else if (id === 'ruler') on = !!host.ruler;
    else if (id === 'flip') on = !!host.flip;
    else if (id === 'play') on = !!host.playing;
    else if (id === 'togglePanels') on = !!host.panelsHidden;
    b.classList.toggle('on', on);
  });
  $('toolName').textContent = TOOL_NAMES[host.temp ?? tool] ?? '';
  $('fgNow').style.background = isHex(host.fg) ? host.fg : 'transparent';

  // 크기·불투명도 (브러시·지우개일 때만)
  const can = !!host.sizeable;
  $('bottom').classList.toggle('off', !can);
  if (can && !dragging.size) {
    $('sizeIn').value = Math.round(Math.log(host.size) / Math.log(1000) * 1000);
    $('sizeVal').textContent = host.size + 'px';
  }
  if (can && !dragging.opacity) {
    $('opIn').value = Math.round(((host.opacity * 100 - 1) / 99) * 1000);
    $('opVal').textContent = Math.round(host.opacity * 100) + '%';
  }
  if (!can) { $('sizeVal').textContent = ''; $('opVal').textContent = ''; }

  const rc = $('recent');
  const list = (host.recent ?? []).filter(isHex);
  if (rc.dataset.list !== list.join()) {
    rc.dataset.list = list.join();
    rc.innerHTML = '';
    for (const c of list) {
      const d = document.createElement('button');
      d.className = 'rc';
      d.style.background = c;
      d.setAttribute('aria-label', c);
      d.addEventListener('click', () => { buzz(); send({ t: 'act', id: 'color:' + c }); });
      rc.append(d);
    }
  }
}

function updateCover() {
  const dot = $('dot');
  const ok = ready();
  dot.className = 'dot ' + (ok ? 'on' : sock.status === 'on' ? 'wait' : 'off');
  let text;
  if (!room) text = '그림 앱에서 <b>폰 연결</b> 버튼을 누르고, 나오는 QR 코드를 폰 카메라로 찍어 주세요.';
  else if (sock.status !== 'on') text = '연결하는 중이에요…<br><small>인터넷 연결을 확인해 주세요.</small>';
  else if (!hostOn) text = '그림 앱이 꺼져 있거나 폰 연결이 꺼져 있어요.<br><small>그림 앱에서 <b>폰 연결</b>을 눌러 켜 주세요.</small>';
  $('statusText').textContent = ok ? '연결됨' : !room ? '연결 안 됨' : sock.status !== 'on' ? '연결 중…' : '그림 앱 기다리는 중';
  $('cover').hidden = ok || editing;
  if (text) $('coverText').innerHTML = text;
  if (ok) keepAwake();
}

// 누르기: 바로 보내고, 크기·확대 같은 건 누르고 있으면 반복
$('grid').addEventListener('pointerdown', (e) => {
  const b = e.target.closest('.pad-btn');
  if (!b) return;
  e.preventDefault();
  const i = Number(b.dataset.i);
  if (editing) return openSheet(i);
  const v = conf.slots[i];
  if (!v || !ready()) return;
  try { b.setPointerCapture(e.pointerId); } catch { /* 무시 */ }
  buzz();
  b.classList.add('down');
  let timer = null;
  const isHold = v.startsWith('hold:');
  if (isHold) send({ t: 'hold', id: v.slice(5), on: true });
  else {
    send({ t: 'act', id: v });
    if (REPEAT.has(v)) {
      timer = setTimeout(function rep() {
        send({ t: 'act', id: v });
        timer = setTimeout(rep, v.startsWith('size') ? 70 : 140);
      }, 450);
    }
  }
  const up = () => {
    b.classList.remove('down');
    clearTimeout(timer);
    if (isHold) send({ t: 'hold', id: v.slice(5), on: false });
    b.removeEventListener('pointerup', up);
    b.removeEventListener('pointercancel', up);
  };
  b.addEventListener('pointerup', up);
  b.addEventListener('pointercancel', up);
});

// ---------------------------------------------------------------- 크기·불투명도
const dragging = { size: false, opacity: false };
let pending = null;
function sendSoon(k, v) {
  const first = !pending;
  pending = { k, v };
  if (first) setTimeout(() => { send({ t: 'set', ...pending }); pending = null; }, 33); // 1초에 30번까지
}
for (const [id, k] of [['sizeIn', 'size'], ['opIn', 'opacity']]) {
  const el = $(id);
  el.addEventListener('pointerdown', () => { dragging[k] = true; });
  const end = () => { dragging[k] = false; };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('change', end);
  el.addEventListener('input', () => {
    const t = el.value / 1000;
    if (k === 'size') {
      const v = Math.max(1, Math.round(Math.pow(1000, t) * 10) / 10);
      $('sizeVal').textContent = v + 'px';
      sendSoon('size', v);
    } else {
      const v = Math.round(1 + t * 99) / 100;
      $('opVal').textContent = Math.round(v * 100) + '%';
      sendSoon('opacity', v);
    }
  });
}

// ---------------------------------------------------------------- 편집
function setEditing(on) {
  editing = on;
  document.body.classList.toggle('editing', on);
  $('editBar').hidden = !on;
  $('editBtn').hidden = on;
  $('layoutSel').value = conf.layout;
  renderGrid();
  updateCover();
}
$('editBtn').addEventListener('click', () => setEditing(true));
$('doneBtn').addEventListener('click', () => setEditing(false));
$('layoutSel').addEventListener('change', (e) => { conf.layout = e.target.value; saveConf(); renderGrid(); });
$('resetBtn').addEventListener('click', () => {
  if (!confirm('버튼 배치를 처음 상태로 되돌릴까요?')) return;
  conf = structuredClone(DEFAULT);
  saveConf();
  $('layoutSel').value = conf.layout;
  renderGrid();
});

let sheetSlot = -1;
function openSheet(i) {
  sheetSlot = i;
  const list = $('sheetList');
  list.innerHTML = '';
  const item = (html, cls, onPick) => {
    const b = document.createElement('button');
    b.className = 'sheet-item ' + (cls || '');
    b.innerHTML = html;
    b.addEventListener('click', () => { onPick(); closeSheet(); });
    list.append(b);
  };
  const head = (t) => { const h = document.createElement('div'); h.className = 'sheet-group'; h.textContent = t; list.append(h); };
  head('색');
  if (isHex(host.fg)) {
    item(`<span class="chip" style="background:${host.fg}"></span>지금 그리기 색 (${host.fg})`, '', () => setSlot('color:' + host.fg));
  } else {
    const p = document.createElement('div');
    p.className = 'sheet-note';
    p.textContent = '그림 앱과 연결되면 지금 쓰는 색을 버튼으로 넣을 수 있어요.';
    list.append(p);
  }
  let group = '';
  for (const a of ACTIONS) {
    if (a.group !== group) head((group = a.group));
    item(icon(a.icon, 20) + a.label, conf.slots[i] === a.id ? 'cur' : '', () => setSlot(a.id));
  }
  head('');
  item(icon('trash', 20) + '이 칸 비우기', 'danger', () => setSlot(null));
  $('sheet').hidden = false;
}
function setSlot(v) {
  while (conf.slots.length <= sheetSlot) conf.slots.push(null);
  conf.slots[sheetSlot] = v;
  saveConf();
  renderGrid();
}
function closeSheet() { $('sheet').hidden = true; }
$('sheetClose').addEventListener('click', closeSheet);
$('sheet').addEventListener('click', (e) => { if (e.target === $('sheet')) closeSheet(); });

// ---------------------------------------------------------------- 화면 꺼짐 막기 (연결돼 있는 동안)
let lock = null;
async function keepAwake() {
  if (lock || document.visibilityState !== 'visible' || !navigator.wakeLock) return;
  try {
    lock = await navigator.wakeLock.request('screen');
    lock.addEventListener('release', () => { lock = null; });
  } catch { /* 배터리 절약 모드 등 */ }
}
document.addEventListener('visibilitychange', () => { if (ready()) keepAwake(); });
document.addEventListener('contextmenu', (e) => e.preventDefault());

applyIcons();
renderGrid();
updateCover();
if (room) sock.start(room);

// 개발/테스트용
window.__pad = { sock, get host() { return host; }, conf: () => conf };
