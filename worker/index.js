import { DurableObject } from 'cloudflare:workers';

/**
 * Серверная часть на Cloudflare Workers.
 * /api/stratz — посредник к STRATZ GraphQL (браузер не может сам выставить нужный User-Agent).
 * /api/steam  — распознаёт Steam-профиль (в том числе короткие ссылки /id/имя) через XML Steam Community.
 * Всё остальное — статические файлы приложения.
 */
/** Версия серверной части — видна в /api/ping, чтобы понимать, что выкатилось */
const VERSION = '2026-09-29.1';

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });

async function stratz(request, env) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, 405);
  // Токен из браузера или сохранённый на сервере (секрет STRATZ_TOKEN в настройках Cloudflare)
  const auth = request.headers.get('authorization') || (env.STRATZ_TOKEN ? `Bearer ${env.STRATZ_TOKEN.trim()}` : null);
  if (!auth) return json({ error: 'Нет токена STRATZ' }, 401);
  const body = await request.text();
  const res = await fetch('https://api.stratz.com/graphql', {
    method: 'POST',
    headers: {
      authorization: auth,
      'content-type': 'application/json',
      'user-agent': 'STRATZ_API',
    },
    body,
  });
  const text = await res.text();
  return new Response(text, {
    status: res.status,
    headers: {
      'content-type': res.headers.get('content-type') || 'application/json',
      'cache-control': 'no-store',
      // Откуда ответ (для диагностики блокировок)
      'x-upstream-status': String(res.status),
      'x-upstream-server': res.headers.get('server') || '',
    },
  });
}

function pick(xml, tag) {
  const m = new RegExp(`<${tag}>\\s*(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?\\s*</${tag}>`).exec(xml);
  return m ? m[1].trim() : null;
}

async function steam(url) {
  const vanity = url.searchParams.get('vanity');
  const id64 = url.searchParams.get('id64');
  let target;
  if (vanity && /^[\w.-]{1,64}$/.test(vanity)) target = `https://steamcommunity.com/id/${vanity}/?xml=1`;
  else if (id64 && /^\d{17}$/.test(id64)) target = `https://steamcommunity.com/profiles/${id64}/?xml=1`;
  else return json({ error: 'Нужен параметр vanity или id64' }, 400);
  const res = await fetch(target, { headers: { 'user-agent': 'Mozilla/5.0 (CM Draft)' } });
  const xml = await res.text();
  const steamID64 = pick(xml, 'steamID64');
  if (!steamID64) return json({ error: pick(xml, 'error') || 'Профиль Steam не найден' }, 404);
  const accountId = Number(BigInt(steamID64) - 76561197960265728n);
  return json({
    steamID64,
    accountId,
    name: pick(xml, 'steamID'),
    avatar: pick(xml, 'avatarFull'),
  });
}

// ---------- Общие данные (Cloudflare KV) ----------
// Ключи: m — манифест {ключ: время изменения}, d:<ключ> — данные.
const SYNC_KEYS = new Set([
  'teams', 'players', 'settings', 'draft', 'heroes', 'heroStats', 'matchups', 'synergy', 'lanes', 'positions', 'tournaments',
]);

/** full — основной код, guest — гостевой (только просмотр), null — неверный */
function roleOfCode(code, env) {
  const full = String(env.ACCESS_CODE || '').trim();
  const guest = String(env.GUEST_CODE || '111').trim();
  if (!code) return null;
  if (full && code === full) return 'full';
  if (guest && code === guest) return 'guest';
  return null;
}

/** Все служебные запросы — только по основному коду */
function authorized(request, env) {
  return roleOfCode(request.headers.get('x-access-code'), env) === 'full';
}

async function sync(request, env, url) {
  if (!env.DATA) return json({ error: 'Хранилище не подключено' }, 503);
  const role = roleOfCode(request.headers.get('x-access-code'), env);
  if (!role) return json({ error: 'Неверный код доступа' }, 401);
  if (request.method === 'GET') {
    const key = url.searchParams.get('key');
    if (!key) return json({ manifest: (await env.DATA.get('m', 'json')) || {}, role });
    if (!SYNC_KEYS.has(key)) return json({ error: 'Неизвестный ключ' }, 400);
    const raw = await env.DATA.get('d:' + key);
    return new Response(raw ?? 'null', { headers: JSON_HEADERS });
  }
  if (request.method === 'PUT') {
    if (role !== 'full') return json({ error: 'Гостевой доступ — только просмотр' }, 403);
    const body = await request.json();
    const items = Array.isArray(body.items) ? body.items : [];
    const manifest = (await env.DATA.get('m', 'json')) || {};
    const written = {};
    for (const it of items) {
      if (!SYNC_KEYS.has(it.key) || typeof it.ts !== 'number') continue;
      // Более новая версия с другого устройства не перезаписывается старой
      if ((manifest[it.key] || 0) > it.ts) continue;
      await env.DATA.put('d:' + it.key, JSON.stringify(it.data ?? null));
      manifest[it.key] = it.ts;
      written[it.key] = it.ts;
    }
    if (Object.keys(written).length) await env.DATA.put('m', JSON.stringify(manifest));
    return json({ manifest, written });
  }
  return json({ error: 'GET или PUT' }, 405);
}

// ---------- Живая комната драфта (Durable Object + WebSocket) ----------
export class DraftRoom extends DurableObject {
  async fetch(request) {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const url = new URL(request.url);
    // Кто подключился: вкладка сайта (с её id) или программа-помощник
    server.serializeAttachment({
      // guest ставит сам сервер (по гостевому коду): такие клиенты только смотрят
      guest: url.searchParams.get('access') === 'guest',
      role: url.searchParams.get('client') === 'helper' ? 'helper' : 'site',
      cid: (url.searchParams.get('cid') || '').slice(0, 40) || crypto.randomUUID(),
    });
    this.ctx.acceptWebSocket(server);
    const current = (await this.ctx.storage.get('draft')) ?? null;
    server.send(JSON.stringify({ type: 'draft', draft: current?.draft ?? null, ts: current?.ts ?? 0, from: null }));
    const solo = (await this.ctx.storage.get('solo')) ?? null;
    if (solo) server.send(JSON.stringify({ type: 'solo', solo }));
    this.broadcastPeers();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    let msg;
    try {
      msg = JSON.parse(message);
    } catch {
      return;
    }
    const who = ws.deserializeAttachment() || {};
    if (who.guest && (msg.type === 'patch' || msg.type === 'solo')) return; // гость ничего не меняет
    if (msg.type === 'patch' && msg.patch && typeof msg.patch === 'object') {
      // Изменённые поля драфта сливаются с текущим состоянием; порядок задаёт сервер
      const cur = (await this.ctx.storage.get('draft')) ?? { ts: 0, draft: {} };
      const ts = Math.max(Date.now(), (cur.ts ?? 0) + 1);
      // Тестовый режим: всё от помощника (лобби, пики) — только во вкладку «Тест лобби», настоящий драфт не трогаем
      const toTest = who.role === 'helper' && cur.draft?.lobbyTest;
      const draft = toTest
        ? { ...(cur.draft ?? {}), test: { ...(cur.draft?.test ?? {}), ...msg.patch } }
        : { ...(cur.draft ?? {}), ...msg.patch };
      await this.ctx.storage.put('draft', { draft, ts });
      const out = JSON.stringify({ type: 'draft', draft, ts, from: msg.from ?? null, seq: msg.seq ?? null });
      for (const s of this.ctx.getWebSockets()) {
        try {
          s.send(out);
        } catch {
          /* соединение закрыто */
        }
      }
    } else if (msg.type === 'solo' && msg.solo && typeof msg.solo === 'object') {
      // Пики обычной игры от помощника — для вкладки «Соло»
      await this.ctx.storage.put('solo', msg.solo);
      const out = JSON.stringify({ type: 'solo', solo: msg.solo });
      for (const s of this.ctx.getWebSockets()) {
        try {
          s.send(out);
        } catch {
          /* соединение закрыто */
        }
      }
    } else if (msg.type === 'ping') {
      ws.send(JSON.stringify({ type: 'pong' }));
    }
  }

  webSocketClose(ws) {
    try {
      ws.close();
    } catch {
      /* уже закрыто */
    }
    this.broadcastPeers();
  }

  webSocketError() {
    this.broadcastPeers();
  }

  broadcastPeers() {
    const sockets = this.ctx.getWebSockets().filter(s => s.readyState === 1);
    // Люди — это разные вкладки сайта; помощник на ПК считается отдельно
    const sites = new Set();
    let helpers = 0;
    for (const s of sockets) {
      const a = s.deserializeAttachment() || {};
      if (a.role === 'helper') helpers++;
      else sites.add(a.cid);
    }
    const out = JSON.stringify({ type: 'peers', n: sites.size, helpers });
    for (const s of sockets) {
      try {
        s.send(out);
      } catch {
        /* ignore */
      }
    }
  }
}

function room(request, env, url) {
  if (!env.ROOM) return json({ error: 'Комната не подключена' }, 503);
  const role = roleOfCode(url.searchParams.get('code'), env);
  if (!role) return json({ error: 'Неверный код доступа' }, 401);
  if (request.headers.get('upgrade') !== 'websocket') return json({ error: 'Нужен WebSocket' }, 426);
  const stub = env.ROOM.get(env.ROOM.idFromName('main'));
  // Роль передаёт сам сервер, клиент подделать её не может
  const inner = new URL(request.url);
  inner.searchParams.set('access', role);
  return stub.fetch(new Request(inner.toString(), request));
}

// ---------- Диагностика программы-помощника ----------
// POST — помощник присылает последние строки лога и ответы; GET — посмотреть (по коду доступа).
// ---------- Снимки экрана Dota от помощника (для настройки чтения соло-пиков) ----------
// POST ?i=0..11 — JPEG; GET без i — список; GET ?i= — картинка.
async function shot(request, env, url) {
  if (!env.DATA) return json({ error: 'Хранилище не подключено' }, 503);
  if (!authorized(request, env)) return json({ error: 'Неверный код доступа' }, 401);
  const i = url.searchParams.get('i');
  if (request.method === 'POST') {
    if (!/^([0-9]|1[01])$/.test(i || '')) return json({ error: 'i = 0..11' }, 400);
    const body = await request.arrayBuffer();
    if (body.byteLength > 3_000_000) return json({ error: 'Слишком большой снимок' }, 413);
    await env.DATA.put('shot:' + i, body, { metadata: { at: Date.now(), size: body.byteLength, note: url.searchParams.get('note') || '' } });
    return json({ ok: true });
  }
  if (i != null) {
    const v = await env.DATA.get('shot:' + i, 'arrayBuffer');
    return v ? new Response(v, { headers: { 'content-type': 'image/jpeg' } }) : json({ error: 'нет снимка' }, 404);
  }
  const list = await env.DATA.list({ prefix: 'shot:' });
  return json({ shots: list.keys.map(k => ({ i: k.name.slice(5), ...(k.metadata || {}) })) });
}

async function debug(request, env, url) {
  if (!env.DATA) return json({ error: 'Хранилище не подключено' }, 503);
  if (!authorized(request, env)) return json({ error: 'Неверный код доступа' }, 401);
  const kind = url.searchParams.get('kind') === 'site' ? 'site' : 'helper';
  if (request.method === 'POST') {
    const text = await request.text();
    if (text.length > 900_000) return json({ error: 'Слишком большой отчёт' }, 413);
    await env.DATA.put('debug:' + kind, text);
    return json({ ok: true });
  }
  const [helper, site] = await Promise.all([env.DATA.get('debug:helper'), env.DATA.get('debug:site')]);
  return new Response(`{"helper":${helper || 'null'},"site":${site || 'null'}}`, { headers: JSON_HEADERS });
}

// ---------- Steam Web API: матчи турнира ----------
const STEAM_METHODS = {
  GetMatchHistory: 'IDOTA2Match_570/GetMatchHistory/v1',
  GetMatchDetails: 'IDOTA2Match_570/GetMatchDetails/v1',
};
const STEAM_PARAMS = ['league_id', 'matches_requested', 'start_at_match_id', 'match_id', 'account_id'];

async function steamApi(request, env, url) {
  if (!authorized(request, env)) return json({ error: 'Неверный код доступа' }, 401);
  if (!env.STEAM_API_KEY) return json({ error: 'На сервере сайта нет ключа Steam API' }, 503);
  const path = STEAM_METHODS[url.searchParams.get('method') || ''];
  if (!path) return json({ error: 'Неизвестный метод' }, 400);
  const q = new URLSearchParams({ key: String(env.STEAM_API_KEY).trim() });
  for (const p of STEAM_PARAMS) {
    const v = url.searchParams.get(p);
    if (v && /^\d{1,20}$/.test(v)) q.set(p, v);
  }
  const res = await fetch(`https://api.steampowered.com/${path}/?${q}`, { headers: { 'user-agent': 'CM Draft' } });
  const text = await res.text();
  return new Response(text || 'null', {
    status: res.status,
    headers: { 'content-type': res.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' },
  });
}

// ---------- Живая статистика матча Steam (GetRealtimeStats) ----------
// Ключ Steam Web API задаётся секретом STEAM_API_KEY в настройках Cloudflare.
async function realtime(request, env, url) {
  if (!authorized(request, env)) return json({ error: 'Неверный код доступа' }, 401);
  if (!env.STEAM_API_KEY) {
    return json({ error: 'На сервере сайта нет ключа Steam API (секрет STEAM_API_KEY в Cloudflare)' }, 503);
  }
  const server = url.searchParams.get('server') || '';
  if (!/^\d{15,20}$/.test(server)) return json({ error: 'Нужен server (Steam ID сервера, 64 бит)' }, 400);
  const api =
    'https://api.steampowered.com/IDOTA2MatchStats_570/GetRealtimeStats/v1/?key=' +
    encodeURIComponent(String(env.STEAM_API_KEY).trim()) +
    '&server_steam_id=' +
    server;
  const res = await fetch(api, { headers: { 'user-agent': 'CM Draft' } });
  const text = await res.text();
  return new Response(text || 'null', {
    status: res.status,
    headers: { 'content-type': res.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/api/stratz') return await stratz(request, env);
      if (url.pathname === '/api/steam') return await steam(url);
      if (url.pathname === '/api/ping') return json({ ok: true, version: VERSION, stratzToken: !!env.STRATZ_TOKEN, sync: !!env.DATA, room: !!env.ROOM, steam: !!env.STEAM_API_KEY });
      if (url.pathname === '/api/sync') return await sync(request, env, url);
      if (url.pathname === '/api/room') return room(request, env, url);
      if (url.pathname === '/api/realtime') return await realtime(request, env, url);
      if (url.pathname === '/api/debug') return await debug(request, env, url);
      if (url.pathname === '/api/shot') return await shot(request, env, url);
      if (url.pathname === '/api/steamapi') return await steamApi(request, env, url);
    } catch (e) {
      return json({ error: String(e && e.message ? e.message : e) }, 502);
    }
    return env.ASSETS.fetch(request);
  },
};
