/**
 * Живая комната драфта: WebSocket к серверу сайта (Cloudflare Durable Object).
 * Любое изменение драфта у одного — за доли секунды у всех остальных.
 */
import { useSyncExternalStore } from 'react';
import { applyRemote, getState, onLocalChange } from './store';
import type { DraftState } from './types';
import { isGuest } from './access';

/** Один id на вкладку: переподключения не считаются новыми людьми */
const clientId = (() => {
  try {
    const saved = sessionStorage.getItem('cmdraft:cid');
    if (saved) return saved;
    const id = Math.random().toString(36).slice(2, 10);
    sessionStorage.setItem('cmdraft:cid', id);
    return id;
  } catch {
    return Math.random().toString(36).slice(2, 10);
  }
})();
let ws: WebSocket | null = null;
let code = '';
let seq = 0;
/** Номер последнего своего отправленного изменения */
let sentSeq = 0;
let appliedTs = 0;
let retry = 0;
let pingTimer: ReturnType<typeof setInterval> | undefined;

export interface RoomStatus {
  state: 'off' | 'connecting' | 'live' | 'offline';
  peers: number;
  /** Сколько программ-помощников подключено */
  helpers: number;
}
let status: RoomStatus = { state: 'off', peers: 0, helpers: 0 };
const ls = new Set<() => void>();
export const roomStatus = () => status;
export function onRoomStatus(fn: () => void) {
  ls.add(fn);
  return () => ls.delete(fn);
}
function setStatus(p: Partial<RoomStatus>) {
  status = { ...status, ...p };
  ls.forEach(f => f());
}

/** Последнее состояние, согласованное с сервером */
let synced: DraftState | null = null;

/** Отправляем только изменённые поля драфта — чужие изменения других полей не затираются */
function send(draft: DraftState, full = false) {
  if (isGuest()) return false; // гость смотрит драфт, но не меняет его у других
  if (ws?.readyState !== WebSocket.OPEN) return false;
  const patch: Partial<Record<keyof DraftState, unknown>> = {};
  for (const k of Object.keys(draft) as (keyof DraftState)[]) {
    if (full || !synced || JSON.stringify(draft[k]) !== JSON.stringify(synced[k])) patch[k] = draft[k];
  }
  if (!Object.keys(patch).length) return true;
  synced = draft;
  sentSeq = ++seq;
  ws.send(JSON.stringify({ type: 'patch', patch, from: clientId, seq: sentSeq }));
  return true;
}

// ---------- Пики обычной игры от помощника (вкладка «Соло») ----------
export interface SoloLive {
  /** Герои Света и Тьмы (как на экране: слева и справа) */
  radiant?: number[];
  dire?: number[];
  /** Если помощник сам знает сторону */
  allies?: number[];
  enemies?: number[];
  bans: number[];
  myHero: number | null;
  mode: number | null;
  /** Когда помощник прислал (мс) */
  at: number;
}
let soloLive: SoloLive | null = null;
const soloListeners = new Set<() => void>();
export function useSoloLive(): SoloLive | null {
  return useSyncExternalStore(
    (cb: () => void) => {
      soloListeners.add(cb);
      return () => {
        soloListeners.delete(cb);
      };
    },
    () => soloLive,
  );
}

function connect() {
  setStatus({ state: 'connecting' });
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const sock = new WebSocket(
    `${proto}//${location.host}/api/room?code=${encodeURIComponent(code)}&client=site&cid=${clientId}`,
  );
  ws = sock;
  let first = true;
  sock.onopen = () => {
    retry = 0;
    setStatus({ state: 'live' });
    clearInterval(pingTimer);
    pingTimer = setInterval(() => sock.readyState === WebSocket.OPEN && sock.send('{"type":"ping"}'), 25000);
  };
  sock.onmessage = ev => {
    let msg: {
      type: string;
      draft?: DraftState | null;
      ts?: number;
      from?: string | null;
      seq?: number;
      n?: number;
      helpers?: number;
      solo?: SoloLive;
    };
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (msg.type === 'peers') setStatus({ peers: msg.n ?? 0, helpers: msg.helpers ?? 0 });
    if (msg.type === 'solo' && msg.solo) {
      soloLive = msg.solo;
      soloListeners.forEach(f => f());
      return;
    }
    if (msg.type !== 'draft') return;
    const ts = msg.ts ?? 0;
    if (first) {
      first = false;
      // В комнате пусто — отдаём свой драфт
      if (!msg.draft || !Object.keys(msg.draft).length) {
        send(getState().draft, true);
        return;
      }
    }
    if (!msg.draft || ts <= appliedTs) return;
    appliedTs = ts;
    // Своё эхо применяем, только если после него мы ничего не меняли
    if (msg.from === clientId && msg.seq !== sentSeq) return;
    const draft = { ...getState().draft, ...msg.draft } as DraftState;
    synced = draft;
    if (JSON.stringify(draft) !== JSON.stringify(getState().draft)) applyRemote({ draft });
  };
  sock.onclose = () => {
    clearInterval(pingTimer);
    if (ws !== sock) return;
    ws = null;
    setStatus({ state: 'offline', peers: 0, helpers: 0 });
    const delay = Math.min(15000, 1000 * 2 ** retry++);
    setTimeout(connect, delay);
  };
  sock.onerror = () => sock.close();
}

let started = false;
export function startRoom(accessCode: string) {
  if (started || typeof WebSocket === 'undefined') return;
  started = true;
  code = accessCode;
  onLocalChange(k => {
    if (k === 'draft') send(getState().draft);
  });
  connect();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !ws) connect();
  });
}
