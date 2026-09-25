import { useMemo } from 'react';
import { Analyzer, type TeamCtx } from './analysis';
import { assignPositions, openPositions, viewDraft } from './draft';
import { useStore } from './store';
import { teamPositions } from './positions';
import type { Player, Pos, Team } from './types';

export function useAnalyzer(): Analyzer {
  const heroes = useStore(s => s.heroes);
  const heroStats = useStore(s => s.heroStats);
  const matchups = useStore(s => s.matchups);
  const synergy = useStore(s => s.synergy);
  const lanes = useStore(s => s.lanes);
  const positions = useStore(s => s.positions);
  const settings = useStore(s => s.settings);
  return useMemo(
    () =>
      new Analyzer({
        heroes,
        heroStats: heroStats?.data ?? null,
        matchups: matchups?.data ?? null,
        synergy: synergy?.data ?? null,
        lanes: lanes?.data ?? null,
        lanesByPos: lanes?.byPos ?? null,
        positions: positions?.data ?? null,
        brackets: settings.brackets,
        weights: settings.weights,
      }),
    [heroes, heroStats, matchups, synergy, lanes, positions, settings.brackets, settings.weights],
  );
}

/** Состав на драфт: позиция → игрок. По умолчанию — по основной позиции игроков команды. */
export function defaultLineup(team: Team | undefined, players: Record<number, Player>): Partial<Record<Pos, number>> {
  const out: Partial<Record<Pos, number>> = {};
  if (!team) return out;
  const roster = team.playerIds.map(id => players[id]).filter(Boolean);
  for (const p of roster) if (p.mainPos && out[p.mainPos] == null) out[p.mainPos] = p.id;
  for (const p of roster) {
    if (Object.values(out).includes(p.id)) continue;
    const alt = p.altPos?.find(x => out[x] == null);
    if (alt) out[alt] = p.id;
  }
  // Позиция не указана вручную — самая частая позиция игрока по матчам STRATZ
  for (const p of roster) {
    if (Object.values(out).includes(p.id) || !p.posStats) continue;
    const best = (Object.entries(p.posStats) as [string, { w: number; l: number }][])
      .map(([k, v]) => ({ pos: Number(k) as Pos, g: v.w + v.l }))
      .filter(x => out[x.pos] == null)
      .sort((x, y) => y.g - x.g)[0];
    if (best) out[best.pos] = p.id;
  }
  return out;
}

export function useDraftContext() {
  const analyzer = useAnalyzer();
  const draft = useStore(s => s.draft);
  const order = useStore(s => s.settings.draftOrder);
  const teams = useStore(s => s.teams);
  const players = useStore(s => s.players);
  const tournaments = useStore(s => s.tournaments);

  return useMemo(() => {
    const view = viewDraft(draft, order);
    const ourTeam = teams.find(t => t.id === draft.ourTeamId);
    const enemyTeam = teams.find(t => t.id === draft.enemyTeamId);
    const lineup = (map: Partial<Record<Pos, number>>) => {
      const out: Partial<Record<Pos, Player>> = {};
      for (const [p, id] of Object.entries(map)) if (id != null && players[id]) out[Number(p) as Pos] = players[id];
      return out;
    };
    // Позиции с учётом того, куда команда брала героя на турнире и что обычно берёт на этом пике
    const ourPositions = teamPositions(analyzer, ourTeam, view.ourPicks, draft.weFirst, tournaments, teams, players);
    const enemyPositions = teamPositions(analyzer, enemyTeam, view.enemyPicks, !draft.weFirst, tournaments, teams, players);
    const ourPos = assignPositions(view.ourPicks, draft.ourPos, ourPositions.fit);
    const enemyPos = assignPositions(view.enemyPicks, draft.enemyPos, enemyPositions.fit);
    // Позиция героя с несколькими ролями ещё может освободиться — он уйдёт на другую
    const maybeOpen = (picks: number[], pos: Record<number, Pos>, alt: Record<number, Pos[]> = {}) => {
      const open = new Set(openPositions(picks, pos));
      for (const h of picks) if (alt[h]?.some(p => p !== pos[h]) && pos[h]) open.add(pos[h]);
      return [...open].sort() as Pos[];
    };
    const us: TeamCtx = {
      picks: view.ourPicks,
      pos: ourPos,
      lineup: lineup(draft.ourLineup),
      open: openPositions(view.ourPicks, ourPos),
      maybeOpen: maybeOpen(view.ourPicks, ourPos, draft.ourAlt),
      name: ourTeam?.name ?? 'Мы',
    };
    const them: TeamCtx = {
      picks: view.enemyPicks,
      pos: enemyPos,
      lineup: lineup(draft.enemyLineup),
      open: openPositions(view.enemyPicks, enemyPos),
      maybeOpen: maybeOpen(view.enemyPicks, enemyPos, draft.enemyAlt),
      name: enemyTeam?.name ?? 'Соперник',
    };
    return { analyzer, draft, order, view, us, them, ourTeam, enemyTeam, ourPositions, enemyPositions };
  }, [analyzer, draft, order, teams, players, tournaments]);
}
