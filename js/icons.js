// 선 아이콘 (24×24, 선 굵기 1.75). 대부분 Lucide 아이콘(ISC 라이선스) 모양을 바탕으로 함.
const P = {
  brush: ['M9.06 11.9l8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08',
    'M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02z'],
  eraser: ['m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21', 'M22 21H7', 'm5 11 9 9'],
  select: ['<rect x="3.5" y="3.5" width="17" height="17" rx="1.5" stroke-dasharray="3.2 2.6"/>'],
  move: ['M5 9l-3 3 3 3', 'M9 5l3-3 3 3', 'M15 19l-3 3-3-3', 'M19 9l3 3-3 3', 'M2 12h20', 'M12 2v20'],
  fill: ['m19 11-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0L19 11Z', 'm5 2 5 5', 'M2 13h15',
    'M22 20a2 2 0 1 1-4 0c0-1.6 1.7-2.4 2-4 .3 1.6 2 2.4 2 4Z'],
  eyedropper: ['m2 22 1-1h3l9-9', 'M3 21v-3l9-9',
    'm15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z'],
  hand: ['M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2', 'M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2',
    'M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8',
    'M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15'],
  shape: ['<rect x="3" y="11" width="10" height="10" rx="1"/>', '<circle cx="16" cy="8" r="5"/>'],
  ruler: ['M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.41 2.41 0 0 1 0-3.4l2.6-2.6a2.41 2.41 0 0 1 3.4 0Z',
    'm14.5 12.5 2-2', 'm11.5 9.5 2-2', 'm8.5 6.5 2-2', 'm17.5 15.5 2-2'],
  vector: ['M12 19l7-7 3 3-7 7-3-3z', 'M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z', 'M2 2l7.586 7.586', '<circle cx="11" cy="11" r="2"/>'],
  line: ['M4 20L20 4'],
  frame: ['<rect x="3" y="3" width="18" height="18" rx="1"/>', 'M3 10.5h18', 'M13 10.5V21'],
  balloon: ['M12 4c5 0 9 3.1 9 7s-4 7-9 7c-1 0-2-.1-2.9-.4L5 20l1.2-3.6C4.2 15 3 13.1 3 11c0-3.9 4-7 9-7z'],
  tone: ['<circle cx="6" cy="6" r="1"/>', '<circle cx="12" cy="6" r="1.5"/>', '<circle cx="18" cy="6" r="2"/>',
    '<circle cx="6" cy="12" r="1.5"/>', '<circle cx="12" cy="12" r="2"/>', '<circle cx="18" cy="12" r="2.6"/>',
    '<circle cx="6" cy="18" r="2"/>', '<circle cx="12" cy="18" r="2.6"/>', '<circle cx="18" cy="18" r="3"/>'],
  vedit: ['M4 19C7 7 17 17 20 5', '<circle cx="4" cy="19" r="2"/>', '<circle cx="20" cy="5" r="2"/>', '<rect x="10" y="10" width="4" height="4"/>'],
  rect: ['<rect x="4" y="5" width="16" height="14" rx="1"/>'],
  ellipse: ['<ellipse cx="12" cy="12" rx="9" ry="7"/>'],
  undo: ['M3 7v6h6', 'M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13'],
  redo: ['M21 7v6h-6', 'M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7'],
  rotateLeft: ['M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8', 'M3 3v5h5'],
  rotateRight: ['M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8', 'M21 3v5h-5'],
  flip: ['M8 3H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h3', 'M16 3h3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-3',
    'M12 20v2', 'M12 14v2', 'M12 8v2', 'M12 2v2'],
  zoomIn: ['<circle cx="11" cy="11" r="8"/>', 'm21 21-4.3-4.3', 'M11 8v6', 'M8 11h6'],
  zoomOut: ['<circle cx="11" cy="11" r="8"/>', 'm21 21-4.3-4.3', 'M8 11h6'],
  fit: ['M8 3H5a2 2 0 0 0-2 2v3', 'M21 8V5a2 2 0 0 0-2-2h-3', 'M3 16v3a2 2 0 0 0 2 2h3', 'M16 21h3a2 2 0 0 0 2-2v-3'],
  newFile: ['M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z', 'M14 2v6h6', 'M12 18v-6', 'M9 15h6'],
  open: ['m6 14 1.45-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.55 6a2 2 0 0 1-1.94 1.5H4a2 2 0 0 1-2-2V5c0-1.1.9-2 2-2h3.93a2 2 0 0 1 1.66.9l.82 1.2a2 2 0 0 0 1.66.9H18a2 2 0 0 1 2 2v2'],
  save: ['M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z', 'M17 21v-8H7v8', 'M7 3v5h8'],
  saveAs: ['M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v4', 'M7 3v5h8', 'M18 15v6', 'M15 18h6'],
  export: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'M7 10l5 5 5-5', 'M12 15V3'],
  plus: ['M12 5v14', 'M5 12h14'],
  film: ['<rect x="3" y="3" width="18" height="18" rx="2"/>', 'M7 3v18', 'M17 3v18', 'M3 7.5h4', 'M3 12h18', 'M3 16.5h4', 'M17 7.5h4', 'M17 16.5h4'],
  play: ['M7 4.5v15l12-7.5z'],
  music: ['M9 18V5l12-2v13', '<circle cx="6" cy="18" r="3"/>', '<circle cx="18" cy="16" r="3"/>'],
  volume: ['M11 5 6 9H2v6h4l5 4V5z', 'M15.5 8.5a5 5 0 0 1 0 7', 'M19 5a10 10 0 0 1 0 14'],
  volumeOff: ['M11 5 6 9H2v6h4l5 4V5z', 'm22 9-6 6', 'm16 9 6 6'],
  pause: ['<rect x="6" y="4.5" width="4" height="15" rx="1"/>', '<rect x="14" y="4.5" width="4" height="15" rx="1"/>'],
  skipBack: ['M19 20 9 12l10-8v16z', 'M5 19V5'],
  stepBack: ['M15 18l-6-6 6-6'],
  stepForward: ['M9 18l6-6-6-6'],
  close: ['M18 6 6 18', 'M6 6l12 12'],
  sidebar: ['<rect x="3" y="3" width="18" height="18" rx="2"/>', 'M15 3v18'],
  maximize: ['M8 3H3v5', 'M21 8V3h-5', 'M3 16v5h5', 'M16 21h5v-5'],
  minimize: ['M3 8h5V3', 'M16 3v5h5', 'M8 21v-5H3', 'M21 16h-5v5'],
  copy: ['<rect x="8" y="8" width="14" height="14" rx="2"/>', 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'],
  up: ['m5 12 7-7 7 7', 'M12 19V5'],
  down: ['M12 5v14', 'm19 12-7 7-7-7'],
  merge: ['M12 17V3', 'm6 11 6 6 6-6', 'M19 21H5'],
  clear: ['<rect x="3" y="3" width="18" height="18" rx="2"/>', 'm15 9-6 6', 'm9 9 6 6'],
  trash: ['M3 6h18', 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6', 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2'],
  eye: ['M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z', '<circle cx="12" cy="12" r="3"/>'],
  eyeOff: ['M9.88 9.88a3 3 0 1 0 4.24 4.24', 'M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68',
    'M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61', 'M2 2l20 20'],
  folder: ['M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z'],
  folderPlus: ['M12 10v6', 'M9 13h6',
    'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z'],
  chevronDown: ['m6 9 6 6 6-6'],
  chevronRight: ['m9 18 6-6-6-6'],
  grip: ['<circle cx="9" cy="6" r="1"/>', '<circle cx="15" cy="6" r="1"/>', '<circle cx="9" cy="12" r="1"/>',
    '<circle cx="15" cy="12" r="1"/>', '<circle cx="9" cy="18" r="1"/>', '<circle cx="15" cy="18" r="1"/>'],
  clipArrow: ['M15 10l5 5-5 5', 'M4 4v7a4 4 0 0 0 4 4h12'],
  lock: ['<rect x="3" y="11" width="18" height="11" rx="2"/>', 'M7 11V7a5 5 0 0 1 10 0v4'],
  phone: ['<rect x="6" y="2" width="12" height="20" rx="2"/>', 'M11 18h2'],
  minus: ['M5 12h14'],
  swap: ['M7 4 3 8l4 4', 'M3 8h14', 'M17 20l4-4-4-4', 'M21 16H7'],
  pencil: ['M17 3a2.8 2.8 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5Z', 'M15 5l4 4'],
  check: ['M20 6 9 17l-5-5'],
  deselect: ['M5 3a2 2 0 0 0-2 2', 'M19 3a2 2 0 0 1 2 2', 'M21 19a2 2 0 0 1-2 2', 'M5 21a2 2 0 0 1-2-2', 'M9 3h1', 'M9 21h1', 'M14 3h1', 'M14 21h1', 'M3 9v1', 'M21 9v1', 'M3 14v1', 'M21 14v1', 'M9 9l6 6', 'M15 9l-6 6'],
  selectAll: ['M5 3a2 2 0 0 0-2 2', 'M19 3a2 2 0 0 1 2 2', 'M21 19a2 2 0 0 1-2 2', 'M5 21a2 2 0 0 1-2-2', 'M9 3h1', 'M9 21h1', 'M14 3h1', 'M14 21h1', 'M3 9v1', 'M21 9v1', 'M3 14v1', 'M21 14v1', '<rect x="8" y="8" width="8" height="8" rx="1"/>'],
  layerAdd: ['M12 2 2 7l10 5 10-5-10-5Z', 'M2 17l10 5 10-5', 'M2 12l10 5 10-5'],
};

export function icon(name, size = 20) {
  const parts = P[name];
  if (!parts) return '';
  const body = parts.map((d) => (d.startsWith('<') ? d : `<path d="${d}"/>`)).join('');
  return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor"` +
    ` stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

/** data-icon="이름" 이 붙은 요소 앞쪽에 아이콘을 넣음 */
export function applyIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    if (el.querySelector(':scope > svg.icon')) return;
    const size = Number(el.dataset.iconSize) || 20;
    el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon, size));
  });
}
