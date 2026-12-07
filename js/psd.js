// PSD 내보내기: 레이어·폴더·합성 모드·불투명도·클리핑·숨김을 살려서
// 포토샵, 클립 스튜디오 등에서 레이어째 열 수 있게 저장한다.
// 형식: Adobe Photoshop File Format (8비트 RGB, RLE 압축)
import { makeCanvas } from './document.js';

const BLEND_KEYS = {
  'source-over': 'norm', multiply: 'mul ', screen: 'scrn', overlay: 'over',
  darken: 'dark', lighten: 'lite', 'color-dodge': 'div ', 'color-burn': 'idiv',
  'hard-light': 'hLit', 'soft-light': 'sLit', difference: 'diff',
  hue: 'hue ', saturation: 'sat ', color: 'colr', luminosity: 'lum ',
};

/** 자라는 바이트 버퍼 (빅 엔디언) */
class Writer {
  constructor(size = 1 << 16) {
    this.buf = new Uint8Array(size);
    this.dv = new DataView(this.buf.buffer);
    this.pos = 0;
  }
  ensure(n) {
    if (this.pos + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.pos + n) size *= 2;
    const nb = new Uint8Array(size);
    nb.set(this.buf.subarray(0, this.pos));
    this.buf = nb;
    this.dv = new DataView(nb.buffer);
  }
  u8(v) { this.ensure(1); this.buf[this.pos++] = v & 255; }
  u16(v) { this.ensure(2); this.dv.setUint16(this.pos, v & 0xffff); this.pos += 2; }
  i16(v) { this.ensure(2); this.dv.setInt16(this.pos, v); this.pos += 2; }
  u32(v) { this.ensure(4); this.dv.setUint32(this.pos, v >>> 0); this.pos += 4; }
  i32(v) { this.ensure(4); this.dv.setInt32(this.pos, v); this.pos += 4; }
  ascii(s) { for (let i = 0; i < s.length; i++) this.u8(s.charCodeAt(i)); }
  bytes(b) { this.ensure(b.length); this.buf.set(b, this.pos); this.pos += b.length; }
  zeros(n) { this.ensure(n); this.buf.fill(0, this.pos, this.pos + n); this.pos += n; }
  pad(mult) { while (this.pos % mult) this.u8(0); }
  /** 길이(u32)를 앞에 붙이는 묶음. pad: 내용 길이를 이 배수로 맞춤 */
  section(fn, pad = 1) {
    const at = this.pos;
    this.u32(0);
    fn();
    while ((this.pos - at - 4) % pad) this.u8(0);
    this.dv.setUint32(at, this.pos - at - 4);
  }
  result() { return this.buf.slice(0, this.pos); }
}

/** PackBits 압축 (한 줄). src[off .. off+len) 의 stride 간격 값들 */
function packRow(src, off, len, stride, out) {
  const start = out.pos;
  out.ensure(len + Math.ceil(len / 128) + 2);
  const b = out.buf;
  let o = out.pos;
  const at = (i) => src[off + i * stride];
  let i = 0;
  while (i < len) {
    // 같은 값이 3번 이상 이어지면 반복으로
    let run = 1;
    const v = at(i);
    while (i + run < len && run < 128 && at(i + run) === v) run++;
    if (run >= 3) {
      b[o++] = (257 - run) & 255;
      b[o++] = v;
      i += run;
      continue;
    }
    // 아니면 그대로 복사 (다음 반복 구간 직전까지)
    const s = i;
    let n = 0;
    while (i < len && n < 128) {
      if (i + 2 < len && at(i) === at(i + 1) && at(i) === at(i + 2)) break;
      i++;
      n++;
    }
    b[o++] = n - 1;
    for (let k = s; k < s + n; k++) b[o++] = at(k);
  }
  out.pos = o;
  return o - start;
}

/**
 * RGBA 픽셀(가로 w, 세로 h)의 채널 하나를 RLE 로 압축.
 * 돌려줌: 압축 방식(2바이트) + 줄마다 길이 + 데이터
 */
function encodeChannel(data, w, h, ch) {
  const out = new Writer(w * h + 64);
  out.u16(1); // RLE
  const countsAt = out.pos;
  out.zeros(h * 2);
  for (let y = 0; y < h; y++) {
    const n = packRow(data, y * w * 4 + ch, w, 4, out);
    out.dv.setUint16(countsAt + y * 2, n);
  }
  return out.result();
}

/** 불투명한 부분의 범위 (없으면 null) */
function alphaBox(data, W, H) {
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) {
    const row = y * W * 4;
    let first = -1, last = -1;
    for (let x = 0; x < W; x++) {
      if (data[row + x * 4 + 3]) { if (first < 0) first = x; last = x; }
    }
    if (first < 0) continue;
    if (first < x0) x0 = first;
    if (last > x1) x1 = last;
    if (y < y0) y0 = y;
    y1 = y;
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** 레이어 이름: 옛 형식(파스칼 문자열, 영문만)과 유니코드('luni') 둘 다 씀 */
function writeName(w, name) {
  const ascii = name.replace(/[^\x20-\x7e]/g, '?').slice(0, 255);
  const at = w.pos;
  w.u8(ascii.length);
  w.ascii(ascii);
  while ((w.pos - at) % 4) w.u8(0);
}

function writeUnicodeName(w, name) {
  w.ascii('8BIM');
  w.ascii('luni');
  w.section(() => {
    w.u32(name.length);
    for (let i = 0; i < name.length; i++) w.u16(name.charCodeAt(i));
  }, 4);
}

/**
 * 문서 → PSD 바이트.
 * onProgress(0~1): 큰 그림에서 진행 표시용
 */
export async function writePsd(doc, onProgress) {
  const W = doc.width, H = doc.height;

  // 1) 레이어 목록을 PSD 순서(아래 → 위)로 펼치기. 폴더 = [구분선, 속한 레이어들, 폴더 머리]
  const entries = [];
  const layers = doc.layers;
  for (let i = 0; i < layers.length; i++) {
    const l = layers[i];
    const f = l.folder;
    if (f && (i === 0 || layers[i - 1].folder !== f)) {
      entries.push({ kind: 'end', name: '</Layer group>' });
    }
    entries.push({ kind: 'layer', layer: l });
    if (f && (i === layers.length - 1 || layers[i + 1].folder !== f)) {
      entries.push({ kind: 'group', folder: f });
    }
  }

  // 2) 레이어 픽셀 압축
  const tmp = makeCanvas(1, 1);
  let done = 0;
  for (const e of entries) {
    if (e.kind !== 'layer') { e.box = null; continue; }
    const data = e.layer.ctx.getImageData(0, 0, W, H).data;
    const box = alphaBox(data, W, H);
    e.box = box;
    if (box) {
      // 범위만 잘라서 압축
      tmp.width = box.w;
      tmp.height = box.h;
      const tc = tmp.getContext('2d');
      tc.clearRect(0, 0, box.w, box.h);
      tc.drawImage(e.layer.canvas, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
      const px = tc.getImageData(0, 0, box.w, box.h).data;
      // 캔버스는 미리 곱하지 않은 RGBA 를 돌려줌. 완전히 투명한 곳 색은 0 으로 (압축 잘 되게)
      for (let i = 0; i < px.length; i += 4) if (!px[i + 3]) px[i] = px[i + 1] = px[i + 2] = 0;
      e.channels = [-1, 0, 1, 2].map((id) => ({ id, bytes: encodeChannel(px, box.w, box.h, id < 0 ? 3 : id) }));
    }
    done++;
    onProgress?.(done / (layers.length + 1));
    await new Promise((r) => setTimeout(r)); // 화면이 멈추지 않게
  }

  const w = new Writer(1 << 20);
  // 머리
  w.ascii('8BPS');
  w.u16(1);
  w.zeros(6);
  w.u16(3); // 합친 그림: RGB 3채널
  w.u32(H);
  w.u32(W);
  w.u16(8);
  w.u16(3); // RGB
  w.u32(0); // 색상 모드 데이터 없음
  w.u32(0); // 이미지 리소스 없음

  // 레이어와 마스크 정보
  w.section(() => {
    w.section(() => {
      w.i16(entries.length);
      // 레이어 기록
      for (const e of entries) {
        const box = e.box;
        if (box) { w.i32(box.y); w.i32(box.x); w.i32(box.y + box.h); w.i32(box.x + box.w); }
        else { w.i32(0); w.i32(0); w.i32(0); w.i32(0); }
        w.u16(4);
        for (const id of [-1, 0, 1, 2]) {
          w.i16(id);
          const ch = e.channels?.find((c) => c.id === id);
          w.u32(ch ? ch.bytes.length : 2);
        }
        let visible = true, opacity = 1, blend = 'source-over', clip = false, name;
        if (e.kind === 'layer') {
          ({ visible, opacity, blend, clip, name } = e.layer);
          if (!doc.celShown(e.layer)) visible = false; // 애니메이션: 지금 프레임의 셀만 보이게
        } else if (e.kind === 'group') {
          ({ visible, opacity, blend, name } = e.folder);
        } else name = e.name;
        w.ascii('8BIM');
        w.ascii(BLEND_KEYS[blend] || 'norm');
        w.u8(Math.round(opacity * 255));
        w.u8(clip ? 1 : 0);
        w.u8(visible ? 0 : 2);
        w.u8(0);
        w.section(() => {
          w.u32(0); // 레이어 마스크 없음
          w.u32(0); // 혼합 범위 없음
          writeName(w, name);
          writeUnicodeName(w, name);
          if (e.kind !== 'layer') {
            // 폴더 머리(1 = 펼침, 2 = 접힘) / 폴더 끝 구분선(3)
            w.ascii('8BIM');
            w.ascii('lsct');
            w.section(() => {
              w.u32(e.kind === 'end' ? 3 : e.folder.collapsed ? 2 : 1);
              if (e.kind === 'group') {
                w.ascii('8BIM');
                w.ascii(BLEND_KEYS[blend] || 'norm');
              }
            });
          }
        });
      }
      // 채널 픽셀
      for (const e of entries) {
        for (const id of [-1, 0, 1, 2]) {
          const ch = e.channels?.find((c) => c.id === id);
          if (ch) w.bytes(ch.bytes);
          else w.u16(0);
        }
      }
    }, 4);
    w.u32(0); // 전체 레이어 마스크 없음
  });

  // 합친 그림 (레이어를 못 읽는 프로그램·미리보기용). 흰 바탕 위에 합침
  const flat = makeCanvas(W, H);
  const fc = flat.getContext('2d');
  fc.fillStyle = '#ffffff';
  fc.fillRect(0, 0, W, H);
  fc.drawImage(doc.flatten(), 0, 0);
  const px = fc.getImageData(0, 0, W, H).data;
  w.u16(1);
  const countsAt = w.pos;
  w.zeros(H * 3 * 2);
  for (let c = 0; c < 3; c++) {
    for (let y = 0; y < H; y++) {
      const n = packRow(px, y * W * 4 + c, W, 4, w);
      w.dv.setUint16(countsAt + (c * H + y) * 2, n);
    }
  }
  onProgress?.(1);
  return w.result();
}
