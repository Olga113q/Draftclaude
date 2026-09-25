/**
 * Синхронизация данных между устройствами через сервер сайта (Cloudflare KV).
 * Каждый ключ (команды, игроки, статистика, драфт…) хранится с временем изменения; побеждает более новая версия.
 */
import { get, set } from 'idb-keyval';
import { isGuest, setRole } from './access';
import { applyRemote, getState, onLocalChange, PERSISTED as ALL_KEYS, type AppState, type PersistedKey } from './store';

/** Драфт идёт через живую комнату (room.ts), остальное — через это хранилище */
const PERSISTED = ALL_KEYS.filter(k => k !== 'draft');

const CODE_KEY = 'cmdraft:code';
const META_KEY = 'cmdraft:syncmeta';

export function savedCode(): string {
  try {
    return localStorage.getItem(CODE_KEY) ?? '';
  } catch {
    return '';
  }
}
function storeCode(code: string) {
  try {
    localStorage.setItem(CODE_KEY, code);
  } catch {
    /* ignore */
  }
}

/** Проверка кода на сервере: true — верный, false — неверный, null — сервер недоступен */
export async function checkCode(code: string): Promise<boolean | null> {
  try {
    const r = await fetch('/api/sync', { headers: { 'x-access-code': code }, cache: 'no-store' });
    if (r.status === 401) return false;
    if (!(r.headers.get('content-type') ?? '').includes('json')) return null;
    if (r.ok || r.status === 503) {
      storeCode(code);
      // Сервер говорит, какой это код: основной или гостевой
      const body = r.ok ? await r.json().catch(() => ({})) : {};
      setRole(body.role === 'guest' ? 'guest' : 'full');
      return true;
    }
    return null;
  } catch {
    return null;
  }
}

type Meta = Partial<Record<PersistedKey, number>>;
let meta: Meta = {};
let code = '';
let enabled = false;
const dirty = new Set<PersistedKey>();
let pushTimer: ReturnType<typeof setTimeout> | undefined;
let status: { state: 'off' | 'ok' | 'error' | 'syncing'; at?: number; message?: string } = { state: 'off' };
const statusListeners = new Set<() => void>();

export function syncStatus() {
  return status;
}
export function onSyncStatus(fn: () => void) {
  statusListeners.add(fn);
  return () => statusListeners.delete(fn);
}
function setStatus(s: typeof status) {
  status = s;
  statusListeners.forEach(f => f());
}

/** Что отправляем на сервер: ключи доступа остаются только на устройстве */
function outgoing(k: PersistedKey): unknown {
  const v = getState()[k];
  if (k === 'settings') return { ...(v as AppState['settings']), apiKey: '', stratzToken: '' };
  return v;
}

function incoming(k: PersistedKey, v: unknown): Partial<AppState> {
  if (k === 'settings') {
    const cur = getState().settings;
    return { settings: { ...cur, ...(v as AppState['settings']), apiKey: cur.apiKey, stratzToken: cur.stratzToken } };
  }
  return { [k]: v } as Partial<AppState>;
}

async function api(method: 'GET' | 'PUT', query = '', body?: unknown) {
  const r = await fetch('/api/sync' + query, {
    method,
    headers: { 'x-access-code': code, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  if (!r.ok) {
    let msg = `сервер ответил ${r.status}`;
    try {
      msg = (await r.json()).error ?? msg;
    } catch {
      /* not json */
    }
    throw new Error(msg);
  }
  return r.json();
}

async function saveMeta() {
  await set(META_KEY, meta).catch(() => undefined);
}

/** Забрать с сервера всё, что новее локального */
export async function pull() {
  if (!enabled) return;
  try {
    const { manifest } = (await api('GET')) as { manifest: Meta };
    const newer = PERSISTED.filter(k => (manifest[k] ?? 0) > (meta[k] ?? 0) && !dirty.has(k));
    if (newer.length) setStatus({ state: 'syncing' });
    for (const k of newer) {
      const data = await api('GET', '?key=' + k);
      if (data !== null) applyRemote(incoming(k, data));
      meta[k] = manifest[k];
    }
    // Первое устройство: на сервере пусто — отправляем своё (гость ничего не отправляет)
    for (const k of isGuest() ? [] : PERSISTED) {
      if (manifest[k] == null && hasContent(k)) {
        dirty.add(k);
        meta[k] ??= Date.now();
      }
    }
    await saveMeta();
    if (dirty.size) schedulePush(0);
    setStatus({ state: 'ok', at: Date.now() });
  } catch (e) {
    setStatus({ state: 'error', at: Date.now(), message: (e as Error).message });
  }
}

function hasContent(k: PersistedKey): boolean {
  const v = getState()[k] as unknown;
  if (v == null) return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v as object).length > 0;
  return true;
}

function schedulePush(delay = 2500) {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(push, delay);
}

async function push() {
  if (!enabled || !dirty.size || isGuest()) return;
  const keys = [...dirty];
  dirty.clear();
  const items = keys.map(k => ({ key: k, ts: meta[k] ?? Date.now(), data: outgoing(k) }));
  setStatus({ state: 'syncing' });
  try {
    await api('PUT', '', { items });
    await saveMeta();
    setStatus({ state: 'ok', at: Date.now() });
  } catch (e) {
    keys.forEach(k => dirty.add(k));
    setStatus({ state: 'error', at: Date.now(), message: (e as Error).message });
    schedulePush(15000);
  }
}

let started = false;
/** Запуск синхронизации (после загрузки локальных данных и проверки кода) */
export async function startSync(accessCode: string) {
  if (started) return;
  started = true;
  code = accessCode;
  enabled = true;
  meta = ((await get(META_KEY).catch(() => undefined)) as Meta | undefined) ?? {};
  onLocalChange(k => {
    // Гость только смотрит: его изменения никуда не отправляются
    if (k === 'draft' || isGuest()) return;
    meta[k] = Date.now();
    dirty.add(k);
    schedulePush();
  });
  await pull();
  // Проверка обновлений с других устройств
  setInterval(() => {
    if (document.visibilityState === 'visible') pull();
  }, 20000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') pull();
    else if (dirty.size) push();
  });
  window.addEventListener('pagehide', () => {
    if (dirty.size) push();
  });
}
