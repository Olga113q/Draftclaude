import { explorer, od } from './api';
import { finishTask, getState, setState, startTask, updateTask } from './store';
import { steam64, parseAccountId } from './steam';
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
  const rows = await od<ODHeroStat[]>('/heroStats');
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
  setState({ heroes, heroStats: { updatedAt: Date.now(), source: 'OpenDota /heroStats', data: stats } });
  if (taskId) updateTask(taskId, { message: `Героев: ${heroes.length}` });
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
  for (const part of parts) {
    updateTask(id, { message: PART_NAMES[part] + '…' });
    try {
      if (part === 'heroStats') await loadHeroStats(id);
      if (part === 'matchups') await loadMatchups(id);
      if (part === 'synergy') await loadSynergy();
      if (part === 'lanes') await loadLanes();
      if (part === 'positions') await loadPositions();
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
export async function fetchPlayer(base: Player, onStep?: (label: string) => void): Promise<Player> {
  if (base.id <= 0) return base;
  const id = base.id;
  onStep?.('профиль');
  const p = await od<ODPlayer>(`/players/${id}`);
  if (!p.profile) throw new Error('Профиль скрыт или не найден (включите «Expose Public Match Data» в Dota 2)');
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
