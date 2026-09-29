/**
 * Игроки из лобби (помощник на ПК присылает их аккаунты) → состав драфта.
 * - Команда стороны: выбранная, если в лобби хотя бы двое её игроков, иначе команда с наибольшим числом игроков в лобби
 *   (минимум двое); выбранная остаётся, только если в лобби есть хотя бы один её игрок.
 * - Состав: игроки, которые уже стоят на позициях и есть в лобби, остаются; остальные встают на свою позицию
 *   (вручную указанную или самую частую по STRATZ) или на свободную. Когда в лобби все пятеро — лишние из состава убираются.
 * - Незнакомые аккаунты добавляются в игроки и в команду, их статистика загружается.
 */
import { isGuest } from './access';
import { refreshPlayers, savePlayer } from './loaders';
import { playerPos } from './positions';
import { getState, setState, subscribe } from './store';
import { POSITIONS, type Player, type Pos, type Team } from './types';

type Lineup = Partial<Record<Pos, number>>;

export function lineupFromLobby(accs: number[], current: Lineup, players: Record<number, Player>): Lineup {
  const inLobby = new Set(accs);
  const out: Lineup = {};
  // Все пятеро в лобби — состав ровно из них; иначе недостающих пока оставляем
  const full = accs.length >= 5;
  for (const p of POSITIONS) {
    const id = current[p];
    if (id != null && (inLobby.has(id) || !full)) out[p] = id;
  }
  const placed = new Set(Object.values(out));
  const rest = accs.filter(a => !placed.has(a));
  // Игрок, которого нет в лобби, уступает место тому, кто пришёл
  const freeUp = (p: Pos) => {
    const id = out[p];
    if (id != null && !inLobby.has(id)) {
      delete out[p];
      placed.delete(id);
    }
  };
  for (const a of rest) {
    const pref = playerPos(players[a]);
    if (pref) freeUp(pref);
    if (pref && out[pref] == null) {
      out[pref] = a;
      placed.add(a);
    }
  }
  for (const a of rest) {
    if (placed.has(a)) continue;
    let free = POSITIONS.find(p => out[p] == null);
    if (!free) {
      free = POSITIONS.find(p => out[p] != null && !inLobby.has(out[p]!));
      if (free) freeUp(free);
    }
    if (free) {
      out[free] = a;
      placed.add(a);
    }
  }
  return out;
}

export function pickTeam(accs: number[], currentId: string | null, teams: Team[], other: string | null, mine: boolean): Team | undefined {
  const overlap = (t: Team) => t.playerIds.filter(id => accs.includes(id)).length;
  const cur = teams.find(t => t.id === currentId);
  if (cur && overlap(cur) >= 2) return cur;
  const best = teams
    .filter(t => t.id !== other)
    .map(t => ({ t, n: overlap(t) + (t.isMine === mine ? 0.5 : 0) }))
    .filter(x => x.n >= 2)
    .sort((x, y) => y.n - x.n)[0];
  // Выбранная команда без единого своего игрока в лобби — не она: незнакомцев в неё не добавляем
  return best?.t ?? (cur && overlap(cur) >= 1 ? cur : undefined);
}

let lastAt = 0;
function apply() {
  if (isGuest()) return;
  const s = getState();
  if (s.draft.lobbyTest) return; // тестовый режим: только вкладка «Тест лобби»
  const lobby = s.draft.lobby;
  // Старое лобби (больше 30 минут) не применяем
  if (!lobby || lobby.at <= lastAt || Date.now() - lobby.at > 30 * 60_000) return;
  lastAt = lobby.at;
  const draft = s.draft;
  const ourAccs = draft.ourSide === 'radiant' ? lobby.radiant : lobby.dire;
  const enemyAccs = draft.ourSide === 'radiant' ? lobby.dire : lobby.radiant;

  const ourTeam = ourAccs.length ? pickTeam(ourAccs, draft.ourTeamId, s.teams, null, true) : undefined;
  const enemyTeam = enemyAccs.length ? pickTeam(enemyAccs, draft.enemyTeamId, s.teams, ourTeam?.id ?? null, false) : undefined;

  // Незнакомые аккаунты: создаём игроков и добавляем в команду стороны
  const newIds: number[] = [];
  const teamAdds = new Map<string, number[]>();
  for (const [accs, team] of [[ourAccs, ourTeam], [enemyAccs, enemyTeam]] as [number[], Team | undefined][]) {
    for (const a of accs) {
      if (!getState().players[a]) {
        savePlayer({ id: a, name: `Игрок ${a}` });
        newIds.push(a);
      }
      if (team && !team.playerIds.includes(a)) teamAdds.set(team.id, [...(teamAdds.get(team.id) ?? []), a]);
    }
  }
  if (teamAdds.size) {
    setState(st => ({
      teams: st.teams.map(t => (teamAdds.has(t.id) ? { ...t, playerIds: [...t.playerIds, ...teamAdds.get(t.id)!] } : t)),
    }));
  }

  const players = getState().players;
  const ourLineup = ourAccs.length ? lineupFromLobby(ourAccs, draft.ourLineup, players) : draft.ourLineup;
  const enemyLineup = enemyAccs.length ? lineupFromLobby(enemyAccs, draft.enemyLineup, players) : draft.enemyLineup;
  const next = {
    ourTeamId: ourTeam?.id ?? draft.ourTeamId,
    enemyTeamId: enemyTeam?.id ?? draft.enemyTeamId,
    ourLineup,
    enemyLineup,
  };
  const cur = getState().draft;
  if (
    next.ourTeamId !== cur.ourTeamId ||
    next.enemyTeamId !== cur.enemyTeamId ||
    JSON.stringify(ourLineup) !== JSON.stringify(cur.ourLineup) ||
    JSON.stringify(enemyLineup) !== JSON.stringify(cur.enemyLineup)
  ) {
    setState(st => ({ draft: { ...st.draft, ...next } }));
  }
  // Ники, аватары и статистика новых игроков
  if (newIds.length) refreshPlayers(newIds, `Новые игроки из лобби: ${newIds.length}`);
}

let started = false;
export function startLobbyWatch() {
  if (started) return;
  started = true;
  subscribe(apply);
  apply();
}
