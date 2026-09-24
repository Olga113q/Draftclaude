/**
 * Серверная часть на Cloudflare Workers.
 * /api/stratz — посредник к STRATZ GraphQL (браузер не может сам выставить нужный User-Agent).
 * /api/steam  — распознаёт Steam-профиль (в том числе короткие ссылки /id/имя) через XML Steam Community.
 * Всё остальное — статические файлы приложения.
 */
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
    headers: { 'content-type': res.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' },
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

function authorized(request, env) {
  const code = String(env.ACCESS_CODE || '').trim();
  return !!code && request.headers.get('x-access-code') === code;
}

async function sync(request, env, url) {
  if (!env.DATA) return json({ error: 'Хранилище не подключено' }, 503);
  if (!authorized(request, env)) return json({ error: 'Неверный код доступа' }, 401);
  if (request.method === 'GET') {
    const key = url.searchParams.get('key');
    if (!key) return json({ manifest: (await env.DATA.get('m', 'json')) || {} });
    if (!SYNC_KEYS.has(key)) return json({ error: 'Неизвестный ключ' }, 400);
    const raw = await env.DATA.get('d:' + key);
    return new Response(raw ?? 'null', { headers: JSON_HEADERS });
  }
  if (request.method === 'PUT') {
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/api/stratz') return await stratz(request, env);
      if (url.pathname === '/api/steam') return await steam(url);
      if (url.pathname === '/api/ping') return json({ ok: true, stratzToken: !!env.STRATZ_TOKEN, sync: !!env.DATA });
      if (url.pathname === '/api/sync') return await sync(request, env, url);
    } catch (e) {
      return json({ error: String(e && e.message ? e.message : e) }, 502);
    }
    return env.ASSETS.fetch(request);
  },
};
