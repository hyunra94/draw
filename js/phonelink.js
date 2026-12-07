// 폰 단축키 패드 연결: 그림 앱과 폰 패드가 중계 서버(relay/worker.js)의 같은 방에 들어가 글을 주고받는다

export const RELAY = 'wss://draw-relay.hyunra94.workers.dev/r/';
export const PAD_URL = 'https://hyunra.kr/draw/pad.html';

/** 다른 사람이 맞힐 수 없는 방 코드 (22글자) */
export function newRoom() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const validRoom = (r) => typeof r === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(r);

/**
 * 끊기면 스스로 다시 잇는 웹소켓.
 * onStatus('connecting' | 'on' | 'off'), onMessage(obj)
 */
export class RelaySocket {
  constructor(role, { onStatus = () => {}, onMessage = () => {} } = {}) {
    this.role = role;
    this.onStatus = onStatus;
    this.onMessage = onMessage;
    this.room = null;
    this.ws = null;
    this.retry = 0;
    this.timer = null;
    this.ping = null;
    this.status = 'off';
    // 화면이 다시 보이거나 인터넷이 돌아오면 바로 다시 연결
    const wake = () => { if (this.room && this.status !== 'on' && document.visibilityState === 'visible') this.connectNow(); };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
  }

  setStatus(s) {
    if (this.status === s) return;
    this.status = s;
    this.onStatus(s);
  }

  start(room) {
    if (this.room === room && this.ws) return;
    this.stop();
    this.room = room;
    this.connectNow();
  }

  stop() {
    this.room = null;
    clearTimeout(this.timer);
    clearInterval(this.ping);
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      ws.onclose = ws.onmessage = ws.onerror = null;
      try { ws.close(1000, 'bye'); } catch { /* 이미 닫힘 */ }
    }
    this.setStatus('off');
  }

  connectNow() {
    clearTimeout(this.timer);
    if (!this.room) return;
    if (this.ws && this.ws.readyState <= 1) return;
    this.setStatus('connecting');
    let ws;
    try {
      ws = new WebSocket(RELAY + this.room + '?role=' + this.role);
    } catch {
      return this.later();
    }
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.setStatus('on');
      clearInterval(this.ping);
      this.ping = setInterval(() => { if (ws.readyState === 1) ws.send('ping'); }, 25000);
    };
    ws.onmessage = (e) => {
      if (e.data === 'pong') return;
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m && typeof m === 'object') this.onMessage(m);
    };
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      this.ws = null;
      clearInterval(this.ping);
      // 같은 방에 그림 앱이 새로 들어와 이 연결이 밀려났으면 다시 붙지 않음 (서로 밀어내기 방지)
      if (e.code === 4000) { this.room = null; this.setStatus('off'); this.onMessage({ t: 'replaced' }); return; }
      this.later();
    };
    ws.onerror = () => {};
  }

  later() {
    this.setStatus('connecting');
    const wait = Math.min(15000, 800 * 2 ** this.retry++);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.connectNow(), wait);
  }

  send(obj) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj));
  }
}
