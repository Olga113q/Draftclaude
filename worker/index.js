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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/api/stratz') return await stratz(request, env);
      if (url.pathname === '/api/steam') return await steam(url);
      if (url.pathname === '/api/ping') return json({ ok: true, stratzToken: !!env.STRATZ_TOKEN });
    } catch (e) {
      return json({ error: String(e && e.message ? e.message : e) }, 502);
    }
    return env.ASSETS.fetch(request);
  },
};
