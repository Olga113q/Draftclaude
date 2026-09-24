/**
 * Турниры (лиги Dota): загрузка матчей и статистика команд на турнире.
 * Источники по очереди: STRATZ → OpenDota Explorer → OpenDota /leagues + /matches.
 */
import { explorer, od } from './api';
import { refreshPlayers, savePlayer } from './loaders';
import { finishTask, getState, setState, startTask, updateTask } from './store';
import { gql, hasStratz } from './stratz';
import type { Pos, Team, TMatch, Tournament } from './types';

// ---------- Загрузка ----------

interface StratzLeagueMatch {
  id: number;
  didRadiantWin: boolean;
  startDateTime: number;
  radiantTeam?: { id: number; name: string } | null;
  direTeam?: { id: number; name: string } | null;
  players: { steamAccountId: number; heroId: number; isRadiant: boolean; position?: string | null }[];
}

/** POSITION_3 → 3 */
function stratzPos(v?: string | null): Pos | undefined {
  const m = v?.match(/POSITION_([1-5])/);
  return m ? (Number(m[1]) as Pos) : undefined;
}

async function fromStratz(leagueId: number, onPage: (n: number) => void): Promise<{ name?: string; matches: TMatch[] }> {
  const matches: TMatch[] = [];
  let name: string | undefined;
  for (let skip = 0; skip < 2000; skip += 100) {
    const data = await gql<{ league: { displayName?: string; matches: StratzLeagueMatch[] } | null }>(
      `query ($id: Int!, $skip: Int!) {
        league(id: $id) {
          displayName
          matches(request: { take: 100, skip: $skip }) {
            id didRadiantWin startDateTime
            radiantTeam { id name } direTeam { id name }
            players { steamAccountId heroId isRadiant position }
          }
        }
      }`,
      { id: leagueId, skip },
    );
    if (!data.league) throw new Error('STRATZ не знает этот турнир');
    name = data.league.displayName ?? name;
    const page = data.league.matches ?? [];
    for (const m of page) {
      matches.push({
        id: m.id,
        start: m.startDateTime,
        radiantWin: m.didRadiantWin,
        radiant: { id: m.radiantTeam?.id, name: m.radiantTeam?.name },
        dire: { id: m.direTeam?.id, name: m.direTeam?.name },
        players: m.players.map(p => ({ a: p.steamAccountId, h: p.heroId, r: p.isRadiant, p: stratzPos(p.position) })),
      });
    }
    onPage(matches.length);
    if (page.length < 100) break;
  }
  return { name, matches };
}

interface ExplorerRow {
  match_id: number;
  start_time: number;
  radiant_win: boolean;
  radiant_team_id: number | null;
  dire_team_id: number | null;
  rname: string | null;
  dname: string | null;
  account_id: number | null;
  hero_id: number;
  player_slot: number;
}

function groupRows(rows: ExplorerRow[]): TMatch[] {
  const map = new Map<number, TMatch>();
  for (const r of rows) {
    let m = map.get(r.match_id);
    if (!m) {
      m = {
        id: r.match_id,
        start: r.start_time,
        radiantWin: r.radiant_win,
        radiant: { id: r.radiant_team_id ?? undefined, name: r.rname ?? undefined },
        dire: { id: r.dire_team_id ?? undefined, name: r.dname ?? undefined },
        players: [],
      };
      map.set(r.match_id, m);
    }
    if (r.account_id) m.players.push({ a: r.account_id, h: r.hero_id, r: r.player_slot < 128 });
  }
  return [...map.values()];
}

async function fromExplorer(leagueId: number): Promise<TMatch[]> {
  const rows = await explorer<ExplorerRow>(`SELECT m.match_id, m.start_time, m.radiant_win, m.radiant_team_id, m.dire_team_id,
  rt.name rname, dt.name dname, pm.account_id, pm.hero_id, pm.player_slot
FROM matches m
JOIN player_matches pm ON pm.match_id = m.match_id
LEFT JOIN teams rt ON rt.team_id = m.radiant_team_id
LEFT JOIN teams dt ON dt.team_id = m.dire_team_id
WHERE m.leagueid = ${Math.floor(leagueId)}
ORDER BY m.start_time`);
  return groupRows(rows);
}

interface ODMatch {
  match_id: number;
  start_time: number;
  radiant_win: boolean;
  radiant_team?: { team_id?: number; name?: string };
  dire_team?: { team_id?: number; name?: string };
  radiant_team_id?: number;
  dire_team_id?: number;
  players: { account_id: number | null; hero_id: number; player_slot: number; isRadiant?: boolean }[];
  picks_bans?: { is_pick: boolean; hero_id: number; team: number; order: number }[] | null;
}

function odPicksBans(m: ODMatch): TMatch['pb'] {
  if (!m.picks_bans?.length) return undefined;
  return [...m.picks_bans]
    .sort((a, b) => a.order - b.order)
    .map(x => ({ h: x.hero_id, p: x.is_pick, r: x.team === 0 }));
}

async function fromOpenDota(leagueId: number, onProgress: (d: number, t: number) => void): Promise<TMatch[]> {
  const list = await od<{ match_id: number }[]>(`/leagues/${leagueId}/matches`);
  const out: TMatch[] = [];
  let i = 0;
  for (const { match_id } of list) {
    const m = await od<ODMatch>(`/matches/${match_id}`);
    out.push({
      id: m.match_id,
      start: m.start_time,
      radiantWin: m.radiant_win,
      radiant: { id: m.radiant_team?.team_id ?? m.radiant_team_id, name: m.radiant_team?.name },
      dire: { id: m.dire_team?.team_id ?? m.dire_team_id, name: m.dire_team?.name },
      players: m.players
        .filter(p => p.account_id)
        .map(p => ({ a: p.account_id!, h: p.hero_id, r: p.isRadiant ?? p.player_slot < 128 })),
      pb: odPicksBans(m),
    });
    onProgress(++i, list.length);
  }
  return out;
}

// ---------- Steam Web API (через сервер сайта, ключ Steam хранится там) ----------

function accessCode(): string {
  try {
    return localStorage.getItem('cmdraft:code') ?? '';
  } catch {
    return '';
  }
}

async function steamApi<T>(params: Record<string, string | number>): Promise<T> {
  const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
  const r = await fetch('/api/steamapi?' + q.toString(), { headers: { 'x-access-code': accessCode() }, cache: 'no-store' });
  if (!(r.headers.get('content-type') ?? '').includes('json')) throw new Error('сервер сайта недоступен');
  const body = await r.json();
  if (!r.ok) throw new Error(body?.error ?? `Steam ответил ${r.status}`);
  return body as T;
}

interface SteamHistoryMatch {
  match_id: number;
  start_time: number;
  radiant_team_id?: number;
  dire_team_id?: number;
  players: { account_id?: number; player_slot: number; team_number?: number; hero_id: number }[];
}


const ANON = 4294967295; // скрытый профиль

async function fromSteam(leagueId: number, onProgress: (msg: string) => void): Promise<TMatch[]> {
  const list: SteamHistoryMatch[] = [];
  let start: number | undefined;
  for (let page = 0; page < 10; page++) {
    const data = await steamApi<{ result?: { status?: number; statusDetail?: string; matches?: SteamHistoryMatch[]; results_remaining?: number } }>({
      method: 'GetMatchHistory',
      league_id: leagueId,
      matches_requested: 100,
      ...(start ? { start_at_match_id: start } : {}),
    });
    const res = data.result;
    if (!res || (res.status !== undefined && res.status !== 1)) throw new Error(res?.statusDetail || 'Steam не отдал матчи');
    const got = res.matches ?? [];
    list.push(...got);
    onProgress(`Steam: найдено матчей ${list.length}`);
    if (!got.length || !res.results_remaining) break;
    start = got[got.length - 1].match_id - 1;
  }
  // Результаты и драфт — из OpenDota по номеру матча (метод деталей Steam сейчас не работает).
  // Уже загруженные раньше матчи повторно не запрашиваем.
  const known = new Map((getState().tournaments[leagueId]?.matches ?? []).map(x => [x.id, x]));
  const out: TMatch[] = [];
  let i = 0;
  for (const m of list) {
    i++;
    const prev = known.get(m.match_id);
    if (prev) {
      out.push(prev);
      continue;
    }
    onProgress(`Результаты матчей: ${i}/${list.length}`);
    let odm: ODMatch | null = null;
    try {
      odm = await od<ODMatch>(`/matches/${m.match_id}`);
    } catch {
      /* OpenDota не знает матч — догрузится при следующем обновлении */
    }
    if (!odm || typeof odm.radiant_win !== 'boolean') continue;
    out.push({
      id: m.match_id,
      start: m.start_time,
      radiantWin: odm.radiant_win,
      radiant: { id: m.radiant_team_id || odm.radiant_team?.team_id, name: odm.radiant_team?.name },
      dire: { id: m.dire_team_id || odm.dire_team?.team_id, name: odm.dire_team?.name },
      players: m.players
        .filter(p => p.account_id && p.account_id !== ANON)
        .map(p => ({ a: p.account_id!, h: p.hero_id, r: p.team_number !== undefined ? p.team_number === 0 : p.player_slot < 128 })),
      pb: odPicksBans(odm),
    });
    // Сохраняем промежуточный результат: если закрыть вкладку, повторная загрузка продолжит с этого места
    if (out.length % 25 === 0) savePartial(leagueId, out);
  }
  return out;
}

function savePartial(leagueId: number, matches: TMatch[]) {
  const prev = getState().tournaments[leagueId];
  const merged = new Map((prev?.matches ?? []).map(m => [m.id, m]));
  for (const m of matches) merged.set(m.id, m);
  setState(s => ({
    tournaments: {
      ...s.tournaments,
      [leagueId]: {
        leagueId,
        name: prev?.name,
        matches: [...merged.values()].sort((a, b) => a.start - b.start),
        updatedAt: Date.now(),
        source: 'Steam (загружается…)',
      },
    },
  }));
}

/**
 * Позиции игроков (1–5) из STRATZ: у OpenDota и Steam их нет для непарсенных матчей.
 * Запрос идёт из браузера (с сервера Cloudflare STRATZ не пускает). STRATZ знает не все
 * любительские матчи — такие остаются без позиций.
 */
async function stratzEnrich(matches: TMatch[], onProgress: (msg: string) => void): Promise<{ found: number; note: string }> {
  // Матчи без позиций; если STRATZ уже не знал матч, спрашиваем снова не чаще раза в сутки
  const now = Date.now();
  const need = matches.filter(m => !m.players.some(p => p.p) && (!m.sq || now - m.sq > 86400_000));
  const byId = new Map(matches.map((m, i) => [m.id, i]));
  let found = 0;
  let known = 0;
  for (let i = 0; i < need.length; i += 10) {
    const ids = need.slice(i, i + 10).map(m => m.id);
    onProgress(`STRATZ: позиции ${Math.min(i + 10, need.length)}/${need.length}`);
    const data = await gql<{ matches: ({ id: number; players: { steamAccountId: number; position?: string | null }[] } | null)[] | null }>(
      `query ($ids: [Long]!) { matches(ids: $ids) { id players { steamAccountId position } } }`,
      { ids },
    );
    // Отмечаем только после ответа STRATZ: при ошибке сети матч спросим при следующем обновлении
    for (const id of ids) {
      const idx = byId.get(id)!;
      matches[idx] = { ...matches[idx], sq: now };
    }
    for (const sm of data.matches ?? []) {
      const idx = sm ? byId.get(sm.id) : undefined;
      if (!sm || idx == null) continue;
      known++;
      const pos = new Map(sm.players.map(p => [p.steamAccountId, stratzPos(p.position)]));
      const players = matches[idx].players.map(p => ({ ...p, p: pos.get(p.a) ?? p.p }));
      if (players.some(p => p.p)) found++;
      matches[idx] = { ...matches[idx], players };
    }
  }
  return { found, note: `спросили ${need.length} матчей, STRATZ знает ${known}, с позициями ${found}` };
}

const running = new Set<number>();
export async function loadTournament(leagueId: number) {
  if (running.has(leagueId)) return;
  running.add(leagueId);
  const task = startTask(`Матчи турнира ${leagueId}`, 1);
  const errors: string[] = [];
  let result: { name?: string; matches: TMatch[]; source: string } | null = null;

  let steamEmpty = false;
  // Steam знает все матчи лиги, в том числе любительских турниров
  try {
    const matches = await fromSteam(leagueId, msg => updateTask(task, { message: msg }));
    if (matches.length) result = { matches, source: 'Steam' };
    else {
      steamEmpty = true;
      errors.push('Steam: матчей пока нет');
    }
  } catch (e) {
    errors.push('Steam: ' + (e as Error).message);
  }
  if (!result && hasStratz()) {
    try {
      const r = await fromStratz(leagueId, n => updateTask(task, { message: `STRATZ: ${n} матчей…` }));
      if (r.matches.length) result = { ...r, source: 'STRATZ' };
      else errors.push('STRATZ: матчей нет');
    } catch (e) {
      errors.push('STRATZ: ' + (e as Error).message);
    }
  }
  if (!result) {
    try {
      updateTask(task, { message: 'OpenDota Explorer…' });
      const matches = await fromExplorer(leagueId);
      if (matches.length) result = { matches, source: 'OpenDota Explorer' };
      else errors.push('OpenDota Explorer: матчей нет');
    } catch (e) {
      errors.push('OpenDota Explorer: ' + (e as Error).message);
    }
  }
  if (!result) {
    try {
      const matches = await fromOpenDota(leagueId, (d, t) => updateTask(task, { message: `OpenDota: матч ${d}/${t}` }));
      if (matches.length) result = { matches, source: 'OpenDota' };
      else errors.push('OpenDota: матчей нет');
    } catch (e) {
      errors.push('OpenDota: ' + (e as Error).message);
    }
  }
  let name = result?.name;
  if (result && !name) {
    try {
      name = (await od<{ name?: string }>(`/leagues/${leagueId}`)).name;
    } catch {
      /* без названия */
    }
  }
  // Позиции игроков — из STRATZ, если есть токен (при ошибке турнир всё равно сохраняется)
  let posNote = hasStratz() ? '' : 'нет токена STRATZ в этом браузере';
  if (result && hasStratz() && result.source !== 'STRATZ') {
    try {
      posNote = (await stratzEnrich(result.matches, msg => updateTask(task, { message: msg }))).note;
    } catch (e) {
      posNote = 'ошибка: ' + (e as Error).message.slice(0, 300);
    }
  }
  if (result) {
    const t: Tournament = {
      leagueId,
      name,
      matches: result.matches.sort((a, b) => a.start - b.start),
      updatedAt: Date.now(),
      source: result.source,
      posMatches: result.matches.filter(m => m.players.some(p => p.p)).length,
      posNote: posNote || undefined,
    };
    setState(s => ({ tournaments: { ...s.tournaments, [leagueId]: t } }));
    updateTask(task, { done: 1 });
    finishTask(task, 'ok', `${name ?? leagueId}: ${t.matches.length} матчей (${result.source})${posNote ? `\nПозиции STRATZ: ${posNote}` : ''}`);
  } else if (steamEmpty) {
    // Турнир есть, но матчей ещё не было — сохраняем пустым, чтобы не повторять загрузку при каждом запуске
    setState(s => ({ tournaments: { ...s.tournaments, [leagueId]: { leagueId, name, matches: [], updatedAt: Date.now(), source: 'Steam' } } }));
    finishTask(task, 'ok', `Турнир ${leagueId}: матчей пока нет`);
  } else {
    finishTask(task, 'error', 'Матчи не найдены.\n' + errors.join('\n'));
  }
  running.delete(leagueId);
}

/** При запуске загружаем турниры, которых ещё нет */
export async function autoLoadTournaments() {
  removeOldSeason();
  const { settings, tournaments } = getState();
  for (const id of settings.leagueIds) {
    if (!tournaments[id]) await loadTournament(id);
  }
}

/** Прошлый сезон (18494) больше не нужен: убираем турнир, его ID из настроек и тестовую команду */
const OLD_LEAGUE = 18494;
function removeOldSeason() {
  const s = getState();
  if (!s.settings.leagueIds.includes(OLD_LEAGUE) && !s.tournaments[OLD_LEAGUE] && !s.teams.some(t => t.name.includes('(тест'))) return;
  const test = new Set(s.teams.filter(t => t.name.includes('(тест')).map(t => t.id));
  const { [OLD_LEAGUE]: _old, ...rest } = s.tournaments;
  setState(st => ({
    settings: { ...st.settings, leagueIds: st.settings.leagueIds.filter(id => id !== OLD_LEAGUE) },
    tournaments: rest,
    teams: st.teams.filter(t => !test.has(t.id)),
    draft: {
      ...st.draft,
      ourTeamId: st.draft.ourTeamId && test.has(st.draft.ourTeamId) ? null : st.draft.ourTeamId,
      enemyTeamId: st.draft.enemyTeamId && test.has(st.draft.enemyTeamId) ? null : st.draft.enemyTeamId,
    },
  }));
}

// ---------- Команды турнира ----------

export interface LeagueTeam {
  key: string;
  id?: number;
  name: string;
  matches: number;
  wins: number;
  /** Игроки по числу матчей за команду */
  roster: { a: number; games: number }[];
}

/** Команды турнира по ID команды (или названию) и их основные игроки */
export function leagueTeams(t: Tournament): LeagueTeam[] {
  const map = new Map<string, LeagueTeam & { rosterMap: Map<number, number> }>();
  for (const m of t.matches) {
    for (const side of ['radiant', 'dire'] as const) {
      const info = m[side];
      if (!info.id && !info.name) continue;
      const key = info.id ? `id:${info.id}` : `n:${info.name}`;
      let e = map.get(key);
      if (!e) {
        e = { key, id: info.id, name: info.name ?? `Команда ${info.id}`, matches: 0, wins: 0, roster: [], rosterMap: new Map() };
        map.set(key, e);
      }
      if (info.name) e.name = info.name;
      e.matches++;
      if ((side === 'radiant') === m.radiantWin) e.wins++;
      for (const p of m.players) if (p.r === (side === 'radiant')) e.rosterMap.set(p.a, (e.rosterMap.get(p.a) ?? 0) + 1);
    }
  }
  return [...map.values()]
    .map(({ rosterMap, ...e }) => ({
      ...e,
      roster: [...rosterMap.entries()].map(([a, games]) => ({ a, games })).sort((x, y) => y.games - x.games),
    }))
    .sort((a, b) => b.matches - a.matches || b.wins - a.wins);
}

export function addLeagueTeam(lt: LeagueTeam, name = lt.name): Team {
  const ids = lt.roster.slice(0, 7).map(r => r.a);
  for (const a of ids) if (!getState().players[a]) savePlayer({ id: a, name: `Игрок ${a}` });
  const team: Team = {
    id: Math.random().toString(36).slice(2, 10),
    name,
    isMine: false,
    playerIds: ids,
    dotaTeamIds: lt.id ? [lt.id] : undefined,
    createdAt: Date.now(),
  };
  setState(s => ({ teams: [...s.teams, team] }));
  // Ники, аватары и статистика игроков
  refreshPlayers(ids, `Игроки «${name}»`);
  return team;
}

// ---------- Статистика команды на турнире ----------

export interface TeamMatch {
  match: TMatch;
  leagueId: number;
  radiant: boolean;
  won: boolean;
  opponent: string;
  ours: { a: number; h: number; p?: Pos }[];
  theirs: { a: number; h: number; p?: Pos }[];
}

const byPos = (x: { p?: Pos }, y: { p?: Pos }) => (x.p ?? 9) - (y.p ?? 9);

/**
 * Матчи команды: по ID команды в Dota или если за одну сторону играли минимум 3 игрока из состава.
 */
export function teamMatches(
  team: Team,
  tournaments: Record<number, Tournament>,
  leagueIds?: number[],
  allTeams: Team[] = [],
): TeamMatch[] {
  const roster = new Set(team.playerIds);
  const out: TeamMatch[] = [];
  for (const t of Object.values(tournaments)) {
    if (leagueIds && !leagueIds.includes(t.leagueId)) continue;
    for (const m of t.matches) {
      let side: boolean | null = null;
      if (team.dotaTeamIds?.length) {
        if (m.radiant.id && team.dotaTeamIds.includes(m.radiant.id)) side = true;
        else if (m.dire.id && team.dotaTeamIds.includes(m.dire.id)) side = false;
      }
      if (side == null) {
        const r = m.players.filter(p => p.r && roster.has(p.a)).length;
        const d = m.players.filter(p => !p.r && roster.has(p.a)).length;
        if (r >= 3 && r >= d) side = true;
        else if (d >= 3) side = false;
      }
      if (side == null) continue;
      const opp = side ? m.dire : m.radiant;
      // Без названия в матче — ищем соперника среди своих команд по игрокам (минимум трое)
      const oppIds = new Set(m.players.filter(p => p.r !== side).map(p => p.a));
      const known = !opp.name ? allTeams.find(t => t.id !== team.id && t.playerIds.filter(a => oppIds.has(a)).length >= 3) : undefined;
      out.push({
        match: m,
        leagueId: t.leagueId,
        radiant: side,
        won: m.radiantWin === side,
        opponent: opp.name ?? known?.name ?? (opp.id ? `Команда ${opp.id}` : 'Без названия'),
        ours: m.players.filter(p => p.r === side).map(p => ({ a: p.a, h: p.h, p: p.p })).sort(byPos),
        theirs: m.players.filter(p => p.r !== side).map(p => ({ a: p.a, h: p.h, p: p.p })).sort(byPos),
      });
    }
  }
  return out.sort((a, b) => b.match.start - a.match.start);
}

export interface TeamHeroStat {
  h: number;
  games: number;
  wins: number;
  /** Кто играл: account id → игр */
  by: Map<number, number>;
}

export function teamHeroStats(list: TeamMatch[]): TeamHeroStat[] {
  const map = new Map<number, TeamHeroStat>();
  for (const tm of list) {
    for (const p of tm.ours) {
      const e = map.get(p.h) ?? { h: p.h, games: 0, wins: 0, by: new Map() };
      e.games++;
      if (tm.won) e.wins++;
      e.by.set(p.a, (e.by.get(p.a) ?? 0) + 1);
      map.set(p.h, e);
    }
  }
  return [...map.values()].sort((a, b) => b.games - a.games || b.wins - a.wins);
}

/** Позиции игроков на турнирах: account id → игр на позициях 1..5 (индексы 0..4) */
export function tournamentPositions(tournaments: Record<number, Tournament>): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (const t of Object.values(tournaments)) {
    for (const m of t.matches) {
      for (const p of m.players) {
        if (!p.p) continue;
        const e = out.get(p.a) ?? [0, 0, 0, 0, 0];
        e[p.p - 1]++;
        out.set(p.a, e);
      }
    }
  }
  return out;
}

/** Основная позиция игрока на турнирах и число игр на ней */
export function mainTournamentPos(counts?: number[]): { pos: Pos; games: number; total: number } | null {
  if (!counts) return null;
  const total = counts.reduce((x, y) => x + y, 0);
  if (!total) return null;
  const i = counts.indexOf(Math.max(...counts));
  return { pos: (i + 1) as Pos, games: counts[i], total };
}

// ---------- Порядок драфта команды ----------

export interface DraftHabits {
  /** Сколько матчей с известными пиками и банами */
  matches: number;
  /** Первый пик у команды */
  firstPick: number;
  /** Пики по фазам: 1-я фаза (1-й пик команды), 2-я (2–4-й), последний (5-й) */
  early: Map<number, number>;
  mid: Map<number, number>;
  last: Map<number, number>;
  /** Баны до первого пика и после */
  banEarly: Map<number, number>;
  banLate: Map<number, number>;
}

/** Что команда берёт и банит в начале и в конце драфта — по пикам и банам матчей турнира */
export function draftHabits(list: TeamMatch[]): DraftHabits {
  const out: DraftHabits = { matches: 0, firstPick: 0, early: new Map(), mid: new Map(), last: new Map(), banEarly: new Map(), banLate: new Map() };
  const inc = (m: Map<number, number>, h: number) => m.set(h, (m.get(h) ?? 0) + 1);
  for (const tm of list) {
    const pb = tm.match.pb;
    if (!pb?.length || pb.filter(x => x.p).length < 10) continue;
    out.matches++;
    const firstPick = pb.find(x => x.p);
    if (firstPick && firstPick.r === tm.radiant) out.firstPick++;
    let ourPicks = 0;
    let anyPick = false;
    for (const x of pb) {
      if (x.p) anyPick = true;
      if (x.r !== tm.radiant || x.h <= 0) continue;
      if (x.p) {
        inc(ourPicks === 0 ? out.early : ourPicks < 4 ? out.mid : out.last, x.h);
        ourPicks++;
      } else inc(anyPick ? out.banLate : out.banEarly, x.h);
    }
  }
  return out;
}

// ---------- Герои турнира ----------

export interface TourHero {
  h: number;
  picks: number;
  wins: number;
  bans: number;
}

/** Пики, победы и баны героев по всем матчам турниров */
export function tournamentHeroes(list: Tournament[]): { heroes: TourHero[]; matches: number } {
  const map = new Map<number, TourHero>();
  const get = (h: number) => {
    let e = map.get(h);
    if (!e) map.set(h, (e = { h, picks: 0, wins: 0, bans: 0 }));
    return e;
  };
  let matches = 0;
  for (const t of list) {
    for (const m of t.matches) {
      matches++;
      for (const p of m.players) {
        if (p.h <= 0) continue;
        const e = get(p.h);
        e.picks++;
        if (p.r === m.radiantWin) e.wins++;
      }
      for (const x of m.pb ?? []) if (!x.p && x.h > 0) get(x.h).bans++;
    }
  }
  return { heroes: [...map.values()], matches };
}

/**
 * Винрейт с поправкой на малую выборку: к играм героя добавляются 10 «средних» игр с 50%.
 * 1 победа из 1 игры → 55%, 8 из 10 → 65%, 40 из 60 → 63%.
 */
export const adjustedWr = (wins: number, games: number, k = 10) => (wins + k * 0.5) / (games + k);
