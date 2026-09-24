/**
 * STRATZ GraphQL. Запросы идут через /api/stratz (Cloudflare Worker), если сайт открыт на Cloudflare,
 * иначе — напрямую на api.stratz.com (может не пропустить браузерный запрос).
 * Токен хранится только в браузере пользователя (настройки), в коде его нет.
 */
import { getState } from './store';
import type { LaneTable, PairTable, PlayerHero, Pos, PosTable, WL } from './types';

let token = '';
export function setStratzToken(t: string) {
  token = t.trim();
}
let proxyOk: boolean | null = null;
let serverToken = false;

/** Есть ли сервер сайта (Cloudflare) и сохранён ли на нём токен STRATZ */
export async function detectServer(): Promise<{ proxy: boolean; serverToken: boolean }> {
  if (proxyOk == null) {
    try {
      const r = await fetch('/api/ping', { cache: 'no-store' });
      proxyOk = r.ok && (r.headers.get('content-type') ?? '').includes('json');
      if (proxyOk) serverToken = !!(await r.json()).stratzToken;
    } catch {
      proxyOk = false;
    }
  }
  return { proxy: proxyOk, serverToken };
}

export const hasStratz = () => !!token || serverToken;

let lastCall = 0;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function send(url: string, query: string, variables: Record<string, unknown>) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  return fetch(url, { method: 'POST', headers, body: JSON.stringify({ query, variables }) });
}

/** Ошибки GraphQL последнего запроса (часть полей может не существовать) — для диагностики */
export let lastGqlErrors: string[] = [];

export async function gql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const { proxy } = await detectServer();
  if (!hasStratz()) throw new Error('Не указан токен STRATZ (вкладка «Данные»)');
  const wait = lastCall + 350 - Date.now();
  if (wait > 0) await sleep(wait);
  lastCall = Date.now();
  // С токеном в браузере — сначала напрямую: сервер Cloudflare STRATZ не пускает («one Steam Account»)
  const routes: string[] = [];
  if (token) routes.push('https://api.stratz.com/graphql');
  if (proxy) routes.push('/api/stratz');
  const errors: string[] = [];
  for (const url of routes) {
    const where = url.startsWith('/') ? 'через сервер сайта' : 'из браузера';
    let res: Response;
    try {
      res = await send(url, query, variables);
    } catch (e) {
      errors.push(`${where}: ${(e as Error).message}`);
      continue;
    }
    const text = await res.text();
    let body: { data?: T; errors?: { message: string }[] };
    try {
      body = JSON.parse(text);
    } catch {
      errors.push(`${where}: ответ ${res.status}: ${text.slice(0, 120)}`);
      continue;
    }
    if (res.status === 401 || res.status === 403) {
      errors.push(`${where}: ${res.status} ${body.errors?.map(e => e.message).join('; ') || text.slice(0, 120)}`);
      continue;
    }
    lastGqlErrors = (body.errors ?? []).map(e => e.message);
    if (lastGqlErrors.length && !body.data) throw new Error('STRATZ: ' + lastGqlErrors.join('; '));
    if (!res.ok) {
      errors.push(`${where}: ответ ${res.status}`);
      continue;
    }
    return body.data as T;
  }
  throw new Error('STRATZ не ответил: ' + errors.join('; '));
}

// ---------- Ранги ----------
const BRACKETS = ['HERALD', 'GUARDIAN', 'CRUSADER', 'ARCHON', 'LEGEND', 'ANCIENT', 'DIVINE', 'IMMORTAL'];
const BASIC: Record<number, string> = {
  1: 'HERALD_GUARDIAN', 2: 'HERALD_GUARDIAN', 3: 'CRUSADER_ARCHON', 4: 'CRUSADER_ARCHON',
  5: 'LEGEND_ANCIENT', 6: 'LEGEND_ANCIENT', 7: 'DIVINE_IMMORTAL', 8: 'DIVINE_IMMORTAL',
};
export const basicBrackets = (brackets: number[]) => [...new Set(brackets.map(b => BASIC[b]))];

interface WinRow { heroId: number; winCount: number; matchCount: number; week?: number }

/** Берём последнюю неделю по каждому герою */
function latest(rows: WinRow[] | null | undefined): Map<number, WinRow> {
  const m = new Map<number, WinRow>();
  for (const r of rows ?? []) {
    const cur = m.get(r.heroId);
    if (!cur || (r.week ?? 0) > (cur.week ?? 0)) m.set(r.heroId, r);
  }
  return m;
}

/** Винрейт героев за последнюю неделю по каждому из 8 рангов */
export async function stratzWeekByBracket(): Promise<Map<number, { pick: number[]; win: number[] }>> {
  const fields = BRACKETS.map(
    (b, i) => `b${i + 1}: winWeek(take: 1, bracketIds: [${b}]) { heroId winCount matchCount week }`,
  ).join('\n');
  const data = await gql<{ heroStats: Record<string, WinRow[]> }>(`query { heroStats { ${fields} } }`);
  const out = new Map<number, { pick: number[]; win: number[] }>();
  BRACKETS.forEach((_, i) => {
    for (const [id, r] of latest(data.heroStats[`b${i + 1}`])) {
      const e = out.get(id) ?? { pick: Array(8).fill(0), win: Array(8).fill(0) };
      e.pick[i] = r.matchCount;
      e.win[i] = r.winCount;
      out.set(id, e);
    }
  });
  if (!out.size) throw new Error('STRATZ вернул пустую статистику героев');
  return out;
}

/** Игры и победы героев на каждой позиции за последнюю неделю */
export async function stratzPositions(brackets: number[]): Promise<PosTable> {
  const br = [...new Set(brackets.map(b => BRACKETS[b - 1]))].join(', ');
  const fields = [1, 2, 3, 4, 5]
    .map(p => `p${p}: winWeek(take: 1, bracketIds: [${br}], positionIds: [POSITION_${p}]) { heroId winCount matchCount week }`)
    .join('\n');
  const data = await gql<{ heroStats: Record<string, WinRow[]> }>(`query { heroStats { ${fields} } }`);
  const t: PosTable = {};
  for (let p = 1; p <= 5; p++) {
    // Несколько рангов → суммируем строки одной недели
    const rows = data.heroStats[`p${p}`] ?? [];
    const maxWeek = Math.max(0, ...rows.map(r => r.week ?? 0));
    for (const r of rows) {
      if ((r.week ?? 0) !== maxWeek) continue;
      const e = (t[r.heroId] ??= { g: [0, 0, 0, 0, 0], w: [0, 0, 0, 0, 0] });
      e.g[p - 1] += r.matchCount;
      e.w[p - 1] += r.winCount;
    }
  }
  if (!Object.keys(t).length) throw new Error('STRATZ вернул пустую статистику позиций');
  return t;
}

interface DryadRow { heroId1?: number; heroId2: number; matchCount: number; winCount: number }
interface MatchupRow { heroId: number; vs?: DryadRow[]; with?: DryadRow[] }

/** Матчапы и синергия всех героев (пачками по 8 героев в одном запросе) */
export async function stratzMatchups(
  heroIds: number[],
  brackets: number[],
  onProgress: (done: number, total: number) => void,
): Promise<{ vs: PairTable; with: PairTable }> {
  const vs: PairTable = {};
  const withT: PairTable = {};
  const br = basicBrackets(brackets).join(', ');
  const chunk = 8;
  for (let i = 0; i < heroIds.length; i += chunk) {
    const part = heroIds.slice(i, i + chunk);
    const fields = part
      .map(
        id => `h${id}: heroVsHeroMatchup(heroId: ${id}, bracketBasicIds: [${br}], take: 200) {
          advantage { heroId vs { heroId2 matchCount winCount } with { heroId2 matchCount winCount } }
        }`,
      )
      .join('\n');
    const data = await gql<{ heroStats: Record<string, { advantage: MatchupRow[] } | null> }>(
      `query { heroStats { ${fields} } }`,
    );
    for (const id of part) {
      const adv = data.heroStats[`h${id}`]?.advantage?.[0];
      if (!adv) continue;
      vs[id] = {};
      withT[id] = {};
      for (const r of adv.vs ?? []) vs[id][r.heroId2] = [r.matchCount, r.winCount];
      for (const r of adv.with ?? []) withT[id][r.heroId2] = [r.matchCount, r.winCount];
    }
    onProgress(Math.min(i + chunk, heroIds.length), heroIds.length);
  }
  if (!Object.keys(vs).length) throw new Error('STRATZ вернул пустые матчапы');
  return { vs, with: withT };
}

interface LaneOutcomeRow {
  heroId1: number;
  heroId2: number;
  matchCount: number;
  winCount: number;
  drawCount: number;
  lossCount: number;
}

/** Линии: все игры пары и, если STRATZ разбивает по позициям, отдельно по позиции героя (1..5) */
export interface StratzLanes {
  all: LaneTable;
  byPos: Record<number, LaneTable>;
}

/**
 * Исходы линий (победа / ничья / поражение на линии) герой против героя в пабах на выбранных рангах
 * за две последние недели STRATZ. Запрашиваем каждую позицию героя отдельно: из них складываются
 * и позиционные таблицы, и общая. Золота к 10:00 STRATZ здесь не даёт — в ячейке null.
 * Ничья считается половиной победы.
 */
export async function stratzLanes(
  heroIds: number[],
  brackets: number[],
  onProgress: (done: number, total: number) => void,
): Promise<StratzLanes> {
  const all: LaneTable = {};
  const byPos: Record<number, LaneTable> = {};
  const add = (t: LaneTable, a: number, b: number, g: number, w: number) => {
    const row = (t[a] ??= {});
    const c = row[b] ?? [0, 0, null];
    row[b] = [c[0] + g, c[1] + w, null];
  };
  const br = basicBrackets(brackets).join(', ');
  // Последняя неделя, по которой у STRATZ есть статистика
  const wk = await gql<{ heroStats: { winWeek: { week: number }[] } }>(`query { heroStats { winWeek(take: 1, heroIds: [1]) { week } } }`);
  const last = Math.max(0, ...(wk.heroStats.winWeek ?? []).map(r => r.week ?? 0));
  const weeks = last ? [last, last - 7 * 86400] : [0];
  const chunk = 3;
  for (let i = 0; i < heroIds.length; i += chunk) {
    const part = heroIds.slice(i, i + chunk);
    const fields: string[] = [];
    for (const id of part)
      for (const p of [1, 2, 3, 4, 5])
        weeks.forEach((w, wi) =>
          fields.push(`h${id}p${p}w${wi}: laneOutcome(heroId: ${id}, isWith: false, bracketBasicIds: [${br}], positionIds: [POSITION_${p}]${w ? `, week: ${w}` : ''}) {
            heroId1 heroId2 matchCount winCount drawCount lossCount
          }`),
        );
    const data = await gql<{ heroStats: Record<string, LaneOutcomeRow[] | null> }>(`query { heroStats { ${fields.join('\n')} } }`);
    for (const id of part)
      for (const p of [1, 2, 3, 4, 5])
        weeks.forEach((_, wi) => {
          for (const r of data.heroStats[`h${id}p${p}w${wi}`] ?? []) {
            const mine = r.heroId1 === id;
            const other = mine ? r.heroId2 : r.heroId1;
            const wins = (mine ? r.winCount : r.lossCount) + r.drawCount / 2;
            const games = r.winCount + r.drawCount + r.lossCount || r.matchCount;
            if (!games || other === id) continue;
            add(all, id, other, games, wins);
            add((byPos[p] ??= {}), id, other, games, wins);
          }
        });
    onProgress(Math.min(i + chunk, heroIds.length), heroIds.length);
  }
  if (!Object.keys(all).length) throw new Error('STRATZ вернул пустые линии');
  return { all, byPos };
}

interface PerfRow { heroId: number; matchCount: number; winCount: number; lastPlayedDateTime?: number | null }
export interface StratzPlayer {
  name?: string;
  avatar?: string;
  wl: WL;
  wl60: WL;
  heroes: Record<number, PlayerHero>;
  heroes60: Record<number, PlayerHero>;
  posStats: Partial<Record<Pos, WL>>;
}

/**
 * Матчи игрока из STRATZ: герои за всё время и за 60 дней, позиции (всего и по каждому герою).
 * STRATZ находит больше матчей, чем OpenDota, и сам определяет позицию игрока в матче.
 */
export async function stratzPlayer(accountId: number): Promise<StratzPlayer> {
  const since = Math.floor(Date.now() / 1000) - 60 * 86400;
  const perf = (alias: string, extra: string) =>
    `${alias}: heroesPerformance(request: { take: 100000${extra} }, take: 200) { heroId matchCount winCount lastPlayedDateTime }`;
  const q = `query ($id: Long!) { player(steamAccountId: $id) {
    steamAccount { name avatar }
    ${perf('all', '')}
    ${perf('recent', `, startDateTime: ${since}`)}
    ${[1, 2, 3, 4, 5].map(p => perf(`p${p}`, `, positionIds: [POSITION_${p}]`)).join('\n')}
  } }`;
  const data = await gql<{
    player: ({ steamAccount?: { name?: string; avatar?: string } | null } & Record<string, PerfRow[] | null>) | null;
  }>(q, { id: accountId });
  const pl = data.player;
  if (!pl) throw new Error('STRATZ не знает игрока');
  const rows = (k: string) => ((pl as Record<string, unknown>)[k] as PerfRow[] | null) ?? [];
  const toMap = (list: PerfRow[]) => {
    const m: Record<number, PlayerHero> = {};
    for (const r of list) if (r.matchCount) m[r.heroId] = { g: r.matchCount, w: r.winCount, last: r.lastPlayedDateTime ?? undefined };
    return m;
  };
  const sum = (list: PerfRow[]): WL => {
    const g = list.reduce((x, r) => x + r.matchCount, 0);
    const w = list.reduce((x, r) => x + r.winCount, 0);
    return { w, l: g - w };
  };
  const heroes = toMap(rows('all'));
  if (!Object.keys(heroes).length) throw new Error('STRATZ: у игрока нет матчей');
  const posStats: Partial<Record<Pos, WL>> = {};
  for (const p of [1, 2, 3, 4, 5] as Pos[]) {
    const list = rows(`p${p}`);
    const wl = sum(list);
    if (wl.w + wl.l) posStats[p] = wl;
    for (const r of list) {
      const h = heroes[r.heroId];
      if (!h || !r.matchCount) continue;
      (h.pos ??= [0, 0, 0, 0, 0])[p - 1] = r.matchCount;
    }
  }
  const avatar = pl.steamAccount?.avatar;
  return {
    name: pl.steamAccount?.name ?? undefined,
    avatar: avatar ? (avatar.startsWith('http') ? avatar : `https://avatars.steamstatic.com/${avatar}`) : undefined,
    wl: sum(rows('all')),
    wl60: sum(rows('recent')),
    heroes,
    heroes60: toMap(rows('recent')),
    posStats,
  };
}

/** Быстрая проверка: топ героев по винрейту за последнюю неделю (Divine + Immortal) */
export async function stratzCheck(): Promise<{ heroId: number; wr: number; games: number }[]> {
  const data = await gql<{ heroStats: { w: WinRow[] } }>(
    `query { heroStats { w: winWeek(take: 1, bracketIds: [DIVINE, IMMORTAL]) { heroId winCount matchCount week } } }`,
  );
  const sum = new Map<number, { g: number; w: number }>();
  const rows = data.heroStats.w ?? [];
  const maxWeek = Math.max(0, ...rows.map(r => r.week ?? 0));
  for (const r of rows) {
    if ((r.week ?? 0) !== maxWeek) continue;
    const e = sum.get(r.heroId) ?? { g: 0, w: 0 };
    e.g += r.matchCount;
    e.w += r.winCount;
    sum.set(r.heroId, e);
  }
  return [...sum.entries()]
    .filter(([, v]) => v.g >= 100)
    .map(([heroId, v]) => ({ heroId, wr: v.w / v.g, games: v.g }))
    .sort((a, b) => b.wr - a.wr);
}

// ---------- Steam ----------
export interface SteamProfile {
  accountId: number;
  name: string | null;
  avatar: string | null;
}

/** Короткая ссылка steamcommunity.com/id/имя → account id (через сервер сайта) */
export async function resolveSteam(q: { vanity?: string; id64?: string }): Promise<SteamProfile> {
  const params = new URLSearchParams(q as Record<string, string>);
  let res: Response;
  try {
    res = await fetch('/api/steam?' + params.toString(), { cache: 'no-store' });
  } catch {
    throw new Error('Короткие ссылки Steam распознаются только на сайте Cloudflare');
  }
  const ct = res.headers.get('content-type') ?? '';
  if (!ct.includes('json')) throw new Error('Короткие ссылки Steam распознаются только на сайте Cloudflare');
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? 'Steam не ответил');
  return body as SteamProfile;
}

/** Проверка STRATZ из браузера: какие запросы работают и сколько в них данных. Отчёт уходит на сервер сайта. */
export async function stratzDiagnostics(): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = { at: new Date().toISOString(), token: !!token, server: await detectServer() };
  const run = async (name: string, q: string) => {
    try {
      const data = await gql<unknown>(q);
      out[name] = { ok: true, errors: lastGqlErrors, data };
    } catch (e) {
      out[name] = { ok: false, error: (e as Error).message };
    }
  };
  await run('matchup_axe', `{ heroStats { heroVsHeroMatchup(heroId: 2, bracketBasicIds: [DIVINE_IMMORTAL], take: 10) {
    advantage { heroId matchCountVs matchCountWith vs { heroId2 matchCount winCount synergy } with { heroId2 matchCount winCount synergy } }
  } } }`);
  await run('positions_week', `{ heroStats { winWeek(take: 1, bracketIds: [DIVINE], positionIds: [POSITION_1]) { heroId week matchCount winCount } } }`);
  await run('league_20255', `{ league(id: 20255) { id displayName matches(request: { take: 3, skip: 0 }) { id didRadiantWin } } }`);
  await run('league_18494', `{ league(id: 18494) { id displayName matches(request: { take: 3, skip: 0 }) { id didRadiantWin } } }`);
  await run('lane_axe', `{ heroStats { laneOutcome(heroId: 2, isWith: false, bracketBasicIds: [DIVINE_IMMORTAL]) {
    heroId1 heroId2 position week matchCount winCount drawCount lossCount } } }`);
  await run('lane_axe_pos3', `{ heroStats { laneOutcome(heroId: 2, isWith: false, bracketBasicIds: [DIVINE_IMMORTAL], positionIds: [POSITION_3]) {
    heroId1 heroId2 position week matchCount winCount drawCount lossCount } } }`);
  const someone = Object.values(getState().players).find(p => p.id > 0);
  if (someone) {
    await run('player_perf', `{ player(steamAccountId: ${someone.id}) { steamAccount { name avatar }
      all: heroesPerformance(request: { take: 100000 }, take: 3) { heroId matchCount winCount lastPlayedDateTime }
      p1: heroesPerformance(request: { take: 100000, positionIds: [POSITION_1] }, take: 3) { heroId matchCount winCount } } }`);
  }
  for (const t of ['HeroStatsQuery', 'HeroLaneOutcomeType', 'MatchPlayerType', 'PlayerType', 'PlayerHeroesPerformanceMatchesRequestType', 'PlayerHeroesPerformanceType', 'HeroDryadType', 'HeroStatsHeroDryadType', 'LeagueType', 'LeagueMatchesRequestType']) {
    await run('schema_' + t, `{ __type(name: "${t}") { name fields { name args { name } } inputFields { name } } }`);
  }
  // Отчёт на сервер сайта, чтобы его можно было посмотреть без пересылки файлов
  try {
    await fetch('/api/debug?kind=site', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-access-code': localStorage.getItem('cmdraft:code') ?? '' },
      body: JSON.stringify({ stratz: out }).slice(0, 850_000),
    });
  } catch {
    /* сервер недоступен */
  }
  return out;
}
