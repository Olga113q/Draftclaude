import { explorer, od } from './api';
import { finishTask, getState, setState, startTask, updateTask } from './store';
import { steam64, parseAccountId } from './steam';
import { hasStratz, resolveSteam, stratzLanes, stratzPlayer, stratzMatchups, stratzPositions, stratzWeekByBracket } from './stratz';
export { steam64, parseAccountId };
import type { Hero, HeroStat, LaneTable, PairTable, Player, PlayerHero, PosTable, WL } from './types';

// ---------------- Герои и мета ----------------

interface ODHeroStat {
  id: number;
  name: string;
  localized_name: string;
  primary_attr: string;
  attack_type: string;
  roles: string[];
  img: string;
  pro_pick?: number;
  pro_win?: number;
  pro_ban?: number;
  [k: string]: unknown;
}

export async function loadHeroStats(taskId?: number) {
  let rows: ODHeroStat[] = [];
  let odError = '';
  try {
    rows = await od<ODHeroStat[]>('/heroStats');
  } catch (e) {
    odError = (e as Error).message;
    if (!hasStratz()) throw e;
  }
  const stats: Record<number, HeroStat> = {};
  const heroes: Hero[] = [];
  for (const r of rows) {
    const pick: number[] = [];
    const win: number[] = [];
    for (let b = 1; b <= 8; b++) {
      pick.push(Number(r[`${b}_pick`] ?? 0));
      win.push(Number(r[`${b}_win`] ?? 0));
    }
    stats[r.id] = { pick, win, proPick: r.pro_pick ?? 0, proWin: r.pro_win ?? 0, proBan: r.pro_ban ?? 0 };
    heroes.push({
      id: r.id,
      key: r.name.replace('npc_dota_hero_', ''),
      name: r.localized_name,
      attr: (r.primary_attr as Hero['attr']) ?? 'all',
      roles: r.roles ?? [],
      attack: r.attack_type,
      img: (r.img ?? '').replace(/\?$/, ''),
    });
  }
  heroes.sort((a, b) => a.name.localeCompare(b.name));
  let source = 'OpenDota /heroStats (пабы за последние дни + про-сцена)';
  let note: string | undefined;
  // STRATZ: винрейт по рангам за последнюю неделю заменяет пабличную часть OpenDota
  if (hasStratz()) {
    try {
      if (taskId) updateTask(taskId, { message: 'STRATZ: винрейты по рангам за неделю…' });
      const week = await stratzWeekByBracket();
      for (const [id, v] of week) {
        const cur = stats[id] ?? { pick: [], win: [], proPick: 0, proWin: 0, proBan: 0 };
        stats[id] = { ...cur, pick: v.pick, win: v.win };
      }
      source = odError ? 'STRATZ (последняя неделя); про-сцена недоступна' : 'STRATZ (последняя неделя) + OpenDota (про-сцена)';
    } catch (e) {
      if (odError) throw new Error(`OpenDota: ${odError}; STRATZ: ${(e as Error).message}`);
      note = 'STRATZ не ответил, взяты данные OpenDota: ' + (e as Error).message;
    }
  }
  const patch: Parameters<typeof setState>[0] = { heroStats: { updatedAt: Date.now(), source, data: stats, note } };
  if (heroes.length) patch.heroes = heroes;
  setState(patch);
  if (taskId) updateTask(taskId, { message: `Героев: ${Object.keys(stats).length}` });
}

/** STRATZ: матчапы и синергия одним проходом */
async function loadStratzPairs(taskId: number) {
  const { heroes, settings } = getState();
  const r = await stratzMatchups(
    heroes.map(h => h.id),
    settings.brackets,
    (d, t) => updateTask(taskId, { message: `STRATZ: матчапы и синергия ${d}/${t}` }),
  );
  const source = 'STRATZ, пабы на выбранных рангах';
  setState({
    matchups: { updatedAt: Date.now(), source, data: r.vs },
    synergy: { updatedAt: Date.now(), source, data: r.with },
  });
}

// ---------------- Explorer-запросы по про-матчам ----------------

const since = (days: number) => `extract(epoch from now())::int - ${Math.round(days)} * 86400`;

function pairSql(days: number, sameTeam: boolean) {
  return `SELECT a.hero_id h1, b.hero_id h2, count(*) g,
  sum(case when (a.player_slot < 128) = m.radiant_win then 1 else 0 end) w
FROM matches m
JOIN player_matches a ON a.match_id = m.match_id
JOIN player_matches b ON b.match_id = m.match_id AND a.hero_id <> b.hero_id
  AND (a.player_slot < 128) ${sameTeam ? '=' : '<>'} (b.player_slot < 128)
WHERE m.start_time > ${since(days)}
GROUP BY a.hero_id, b.hero_id`;
}

function laneSql(days: number) {
  return `WITH p AS (
  SELECT pm.match_id, pm.hero_id, (pm.player_slot < 128) r, pm.lane, pm.gold_t[11] g10
  FROM player_matches pm JOIN matches m ON m.match_id = pm.match_id
  WHERE m.start_time > ${since(days)} AND pm.lane IN (1, 2, 3) AND pm.gold_t[11] IS NOT NULL
), l AS (
  SELECT match_id, r, lane, sum(g10) tg FROM p GROUP BY match_id, r, lane
)
SELECT a.hero_id h1, b.hero_id h2, count(*) g,
  sum(case when la.tg > lb.tg then 1 else 0 end) lw,
  sum(la.tg - lb.tg) gd
FROM p a
JOIN p b ON a.match_id = b.match_id AND a.lane = b.lane AND a.r <> b.r
JOIN l la ON la.match_id = a.match_id AND la.r = a.r AND la.lane = a.lane
JOIN l lb ON lb.match_id = b.match_id AND lb.r = b.r AND lb.lane = b.lane
GROUP BY a.hero_id, b.hero_id`;
}

/**
 * Позиция определяется по lane_role и GPM внутри линии:
 * лёгкая линия — лидер по GPM pos1, второй pos5; мид — pos2; сложная — pos3 и pos4; лес/роум — pos4.
 */
function positionSql(days: number) {
  return `WITH p AS (
  SELECT pm.hero_id, pm.lane_role lr, ((pm.player_slot < 128) = m.radiant_win) won,
    row_number() over (partition by pm.match_id, (pm.player_slot < 128), pm.lane_role order by pm.gold_per_min desc) rk
  FROM player_matches pm JOIN matches m ON m.match_id = pm.match_id
  WHERE m.start_time > ${since(days)} AND pm.lane_role IS NOT NULL
), q AS (
  SELECT hero_id, won,
    case when lr = 1 and rk = 1 then 1 when lr = 1 then 5 when lr = 2 and rk = 1 then 2
         when lr = 3 and rk = 1 then 3 else 4 end pos
  FROM p
)
SELECT hero_id, pos, count(*) g, sum(case when won then 1 else 0 end) w FROM q GROUP BY hero_id, pos`;
}

interface PairRow { h1: number; h2: number; g: string | number; w: string | number }

function toPairTable(rows: PairRow[]): PairTable {
  const t: PairTable = {};
  for (const r of rows) {
    (t[r.h1] ??= {})[r.h2] = [Number(r.g), Number(r.w)];
  }
  return t;
}

export async function loadMatchups(taskId: number) {
  const { settings, heroes } = getState();
  try {
    updateTask(taskId, { message: 'Матчапы: запрос к Explorer…' });
    const rows = await explorer<PairRow>(pairSql(settings.explorerDays, false));
    if (rows.length < 1000) throw new Error('слишком мало данных');
    setState({
      matchups: {
        updatedAt: Date.now(),
        source: `Про-матчи OpenDota за ${settings.explorerDays} дн.`,
        data: toPairTable(rows),
      },
    });
    return;
  } catch (e) {
    updateTask(taskId, { message: `Explorer недоступен (${(e as Error).message}), загружаю матчапы по каждому герою…` });
  }
  // Запасной путь: /heroes/{id}/matchups по каждому герою
  const data: PairTable = {};
  let i = 0;
  const failed: string[] = [];
  for (const h of heroes) {
    try {
      const rows = await od<{ hero_id: number; games_played: number; wins: number }[]>(`/heroes/${h.id}/matchups`);
      data[h.id] = {};
      for (const r of rows) data[h.id][r.hero_id] = [r.games_played, r.wins];
    } catch {
      failed.push(h.name);
    }
    i++;
    updateTask(taskId, { message: `Матчапы: ${h.name} (${i}/${heroes.length})` });
  }
  setState({
    matchups: {
      updatedAt: Date.now(),
      source: 'OpenDota /heroes/{id}/matchups',
      data,
      note: failed.length ? `Не загружены: ${failed.join(', ')}` : undefined,
    },
  });
}

export async function loadSynergy() {
  const { settings } = getState();
  const rows = await explorer<PairRow>(pairSql(settings.explorerDays, true));
  setState({
    synergy: { updatedAt: Date.now(), source: `Про-матчи OpenDota за ${settings.explorerDays} дн.`, data: toPairTable(rows) },
  });
}

export async function loadLanes() {
  const { settings } = getState();
  const rows = await explorer<{ h1: number; h2: number; g: string; lw: string; gd: string }>(laneSql(settings.explorerDays));
  const t: LaneTable = {};
  for (const r of rows) (t[r.h1] ??= {})[r.h2] = [Number(r.g), Number(r.lw), Number(r.gd)];
  setState({
    lanes: {
      updatedAt: Date.now(),
      source: `Про-матчи за ${settings.explorerDays} дн.: золото линии на 10-й минуте`,
      data: t,
    },
  });
}

export async function loadPositions() {
  const { settings } = getState();
  const rows = await explorer<{ hero_id: number; pos: number; g: string; w: string }>(positionSql(settings.explorerDays));
  const t: PosTable = {};
  for (const r of rows) {
    const e = (t[r.hero_id] ??= { g: [0, 0, 0, 0, 0], w: [0, 0, 0, 0, 0] });
    e.g[r.pos - 1] += Number(r.g);
    e.w[r.pos - 1] += Number(r.w);
  }
  setState({
    positions: { updatedAt: Date.now(), source: `Про-матчи за ${settings.explorerDays} дн. (линия + GPM)`, data: t },
  });
}

export type GlobalPart = 'heroStats' | 'matchups' | 'synergy' | 'lanes' | 'positions';
export const PART_NAMES: Record<GlobalPart, string> = {
  heroStats: 'Герои и мета (винрейты по рангам, про-сцена)',
  matchups: 'Матчапы (герой против героя)',
  synergy: 'Синергия (герои в одной команде)',
  lanes: 'Линии (преимущество на 10-й минуте)',
  positions: 'Позиции героев',
};

let globalRunning = false;
export async function refreshGlobal(parts: GlobalPart[] = ['heroStats', 'matchups', 'synergy', 'lanes', 'positions']) {
  if (globalRunning) return;
  globalRunning = true;
  const id = startTask('Обновление статистики героев', parts.length);
  const errors: string[] = [];
  let done = 0;
  let stratzPairsDone = false;
  const viaStratz = async (label: string, stratzFn: () => Promise<void>, fallback: () => Promise<void>) => {
    if (hasStratz()) {
      try {
        await stratzFn();
        return;
      } catch (e) {
        errors.push(`${label}: STRATZ не ответил (${(e as Error).message}), взяты данные OpenDota`);
      }
    }
    await fallback();
  };
  for (const part of parts) {
    updateTask(id, { message: PART_NAMES[part] + '…' });
    try {
      if (part === 'heroStats') await loadHeroStats(id);
      if (part === 'matchups' || part === 'synergy') {
        if (hasStratz() && !stratzPairsDone) {
          try {
            await loadStratzPairs(id);
            stratzPairsDone = true;
          } catch (e) {
            errors.push(`Матчапы/синергия: STRATZ не ответил (${(e as Error).message}), взяты данные OpenDota`);
          }
        }
        if (!stratzPairsDone) {
          if (part === 'matchups') await loadMatchups(id);
          else await loadSynergy();
        }
      }
      if (part === 'lanes') {
        await viaStratz(
          'Линии',
          async () => {
            const { heroes, settings } = getState();
            const { all, byPos } = await stratzLanes(
              heroes.map(h => h.id),
              settings.brackets,
              (d, n) => updateTask(id, { message: `Линии STRATZ: ${d}/${n}` }),
            );
            const withPos = Object.keys(byPos).length > 0;
            setState({
              lanes: {
                updatedAt: Date.now(),
                source: `STRATZ, пабы на выбранных рангах за 2 недели: исход линии${withPos ? ', по позициям' : ''}`,
                data: all,
                byPos: withPos ? byPos : undefined,
              },
            });
          },
          loadLanes,
        );
      }
      if (part === 'positions') {
        await viaStratz(
          'Позиции',
          async () => {
            const data = await stratzPositions(getState().settings.brackets);
            setState({ positions: { updatedAt: Date.now(), source: 'STRATZ, пабы за последнюю неделю', data } });
          },
          loadPositions,
        );
      }
    } catch (e) {
      errors.push(`${PART_NAMES[part]}: ${(e as Error).message}`);
    }
    updateTask(id, { done: ++done });
  }
  globalRunning = false;
  finishTask(id, errors.length ? 'error' : 'ok', errors.length ? errors.join('\n') : 'Статистика обновлена');
}

// ---------------- Игроки ----------------

interface ODPlayer {
  profile?: { account_id: number; personaname: string; avatarfull: string; profileurl: string } | null;
  rank_tier?: number | null;
  leaderboard_rank?: number | null;
}

interface ODPlayerHero {
  hero_id: number | string;
  games: number;
  win: number;
  last_played: number;
}

function heroesToMap(rows: ODPlayerHero[]): Record<number, PlayerHero> {
  const out: Record<number, PlayerHero> = {};
  for (const r of rows) if (r.games > 0) out[Number(r.hero_id)] = { g: r.games, w: r.win, last: r.last_played };
  return out;
}

export async function searchPlayers(q: string) {
  return od<{ account_id: number; personaname: string; avatarfull: string; last_match_time?: string }[]>('/search', { q });
}

/** Загружает профиль, W/L, героев (всё время и 60 дней) и распределение по линиям */
async function fetchPlayerOD(base: Player, onStep?: (label: string) => void): Promise<Player> {
  const id = base.id;
  onStep?.('профиль');
  const p = await od<ODPlayer>(`/players/${id}`);
  if (!p.profile) {
    // OpenDota не знает игрока — берём ник и аватар из Steam
    let steamName = '';
    try {
      const sp = await resolveSteam({ id64: steam64(id) });
      steamName = sp.name ?? '';
      if (sp.name || sp.avatar) {
        savePlayer({ ...base, name: sp.name ?? base.name, avatar: sp.avatar ?? base.avatar, profileUrl: `https://steamcommunity.com/profiles/${steam64(id)}` });
      }
    } catch {
      /* сервер сайта недоступен */
    }
    throw new Error(
      `${steamName ? steamName + ': ' : ''}нет данных матчей в OpenDota. Игроку нужно включить в Dota 2 «Общедоступная история матчей» и сыграть матч`,
    );
  }
  onStep?.('победы/поражения');
  const wl = await od<WL & { win?: number; lose?: number }>(`/players/${id}/wl`);
  const wl60 = await od<WL & { win?: number; lose?: number }>(`/players/${id}/wl`, { date: 60 });
  onStep?.('герои за всё время');
  const heroes = await od<ODPlayerHero[]>(`/players/${id}/heroes`);
  onStep?.('герои за 60 дней');
  const heroes60 = await od<ODPlayerHero[]>(`/players/${id}/heroes`, { date: 60 });
  onStep?.('позиции');
  let laneRoles: Record<number, WL> | undefined;
  try {
    const counts = await od<{ lane_role?: Record<string, { games: number; win: number }> }>(`/players/${id}/counts`);
    laneRoles = {};
    for (const [k, v] of Object.entries(counts.lane_role ?? {})) {
      laneRoles[Number(k)] = { w: v.win, l: v.games - v.win };
    }
  } catch {
    laneRoles = base.laneRoles;
  }
  const toWL = (x: { win?: number; lose?: number }): WL => ({ w: x.win ?? 0, l: x.lose ?? 0 });
  return {
    ...base,
    name: p.profile.personaname || base.name,
    avatar: p.profile.avatarfull,
    profileUrl: p.profile.profileurl,
    rankTier: p.rank_tier ?? null,
    leaderboard: p.leaderboard_rank ?? null,
    wl: toWL(wl),
    wl60: toWL(wl60),
    heroes: heroesToMap(heroes),
    heroes60: heroesToMap(heroes60),
    laneRoles,
    updatedAt: Date.now(),
    error: undefined,
  };
}

/**
 * Игрок: профиль и ранг — OpenDota, матчи и позиции — STRATZ (если есть токен),
 * иначе всё из OpenDota. Если STRATZ вдруг нашёл меньше матчей, остаются герои OpenDota,
 * а из STRATZ берутся только позиции.
 */
export async function fetchPlayer(base: Player, onStep?: (label: string) => void): Promise<Player> {
  if (base.id <= 0) return base;
  let odp: Player | null = null;
  let odErr: unknown = null;
  try {
    odp = await fetchPlayerOD(base, onStep);
  } catch (e) {
    odErr = e;
  }
  if (!hasStratz()) {
    if (odp) return { ...odp, source: 'OpenDota' };
    throw odErr;
  }
  let sp;
  try {
    onStep?.('матчи и позиции из STRATZ');
    sp = await stratzPlayer(base.id);
  } catch (e) {
    if (odp) return { ...odp, source: `OpenDota (STRATZ: ${(e as Error).message.slice(0, 80)})` };
    throw odErr;
  }
  const b = odp ?? base;
  const total = (wl?: WL) => (wl ? wl.w + wl.l : 0);
  const stratzBetter = !odp || total(sp.wl) >= total(odp.wl);
  const heroes = stratzBetter ? sp.heroes : { ...odp!.heroes };
  if (!stratzBetter) for (const [hid, h] of Object.entries(heroes)) if (sp.heroes[Number(hid)]?.pos) heroes[Number(hid)] = { ...h, pos: sp.heroes[Number(hid)].pos };
  return {
    ...b,
    name: odp ? b.name : sp.name ?? b.name,
    avatar: b.avatar ?? sp.avatar,
    wl: stratzBetter ? sp.wl : odp!.wl,
    wl60: stratzBetter ? sp.wl60 : odp!.wl60,
    heroes,
    heroes60: stratzBetter ? sp.heroes60 : odp!.heroes60,
    posStats: sp.posStats,
    source: stratzBetter ? 'STRATZ' : 'OpenDota + позиции STRATZ',
    updatedAt: Date.now(),
    error: undefined,
  };
}

export function savePlayer(p: Player) {
  setState(s => ({ players: { ...s.players, [p.id]: p } }));
}

export async function refreshPlayers(ids: number[], label = 'Обновление игроков') {
  const list = ids.map(id => getState().players[id]).filter((p): p is Player => !!p && p.id > 0);
  if (!list.length) return;
  const id = startTask(label, list.length);
  const errors: string[] = [];
  let done = 0;
  for (const p of list) {
    try {
      const fresh = await fetchPlayer(getState().players[p.id] ?? p, step =>
        updateTask(id, { message: `${p.name}: ${step}` }),
      );
      savePlayer(fresh);
    } catch (e) {
      errors.push(`${p.name}: ${(e as Error).message}`);
      savePlayer({ ...(getState().players[p.id] ?? p), error: (e as Error).message });
    }
    updateTask(id, { done: ++done });
  }
  finishTask(id, errors.length ? 'error' : 'ok', errors.length ? errors.join('\n') : `Обновлено игроков: ${done}`);
}
