/**
 * Сигнатурные герои команды: у кого из игроков и почему.
 * Правила:
 * - за всё время — герой в топ-30 игрока по числу игр и сыграно больше 10;
 * - за 60 дней — герой в топ-15 игрока и сыграно больше 4;
 * - на турнире — игрок брал героя в матчах команды (показывается первым).
 */
import type { Player, PlayerHero, Team, Tournament } from './types';
import { teamMatches } from './tournament';

export interface GW {
  g: number;
  w: number;
}
export interface SigLine {
  player: Player;
  tour?: GW;
  all?: GW & { rank: number };
  recent?: GW & { rank: number };
}
export interface TeamSigHero {
  id: number;
  lines: SigLine[];
  score: number;
}

function ranks(heroes: Record<number, PlayerHero> | undefined, top: number, minGames: number): Map<number, GW & { rank: number }> {
  const list = Object.entries(heroes ?? {})
    .map(([id, h]) => ({ id: Number(id), g: h.g, w: h.w }))
    .sort((a, b) => b.g - a.g)
    .slice(0, top);
  const out = new Map<number, GW & { rank: number }>();
  list.forEach((h, i) => {
    if (h.g > minGames) out.set(h.id, { g: h.g, w: h.w, rank: i + 1 });
  });
  return out;
}

/** Игры игрока на героях во всех загруженных турнирах: герой → игры и победы */
export function playerTournamentHeroes(accountId: number, tournaments: Record<number, Tournament>): Map<number, GW> {
  const out = new Map<number, GW>();
  for (const t of Object.values(tournaments))
    for (const m of t.matches)
      for (const p of m.players) {
        if (p.a !== accountId || p.h <= 0) continue;
        const e = out.get(p.h) ?? { g: 0, w: 0 };
        e.g++;
        if (p.r === m.radiantWin) e.w++;
        out.set(p.h, e);
      }
  return out;
}

export function teamSignatures(
  team: Team,
  roster: Player[],
  tournaments: Record<number, Tournament>,
  teams: Team[],
): TeamSigHero[] {
  // Кто что брал в матчах команды на турнирах
  const tour = new Map<number, Map<number, GW>>();
  for (const tm of teamMatches(team, tournaments, undefined, teams))
    for (const p of tm.ours) {
      const m = tour.get(p.a) ?? new Map<number, GW>();
      const e = m.get(p.h) ?? { g: 0, w: 0 };
      e.g++;
      if (tm.won) e.w++;
      m.set(p.h, e);
      tour.set(p.a, m);
    }

  const heroes = new Map<number, SigLine[]>();
  for (const pl of roster) {
    const all = ranks(pl.heroes, 30, 10);
    const recent = ranks(pl.heroes60, 15, 4);
    const t = tour.get(pl.id) ?? new Map<number, GW>();
    for (const id of new Set([...all.keys(), ...recent.keys(), ...t.keys()])) {
      const line: SigLine = { player: pl, tour: t.get(id), all: all.get(id), recent: recent.get(id) };
      heroes.set(id, [...(heroes.get(id) ?? []), line]);
    }
  }
  return [...heroes.entries()]
    .map(([id, lines]) => {
      // Турнир важнее всего, потом свежая форма, потом опыт
      const score = lines.reduce(
        (s, l) => s + (l.tour ? 3 + l.tour.g : 0) + (l.recent ? 2 + (15 - l.recent.rank) / 7 : 0) + (l.all ? 1 + (30 - l.all.rank) / 30 : 0),
        0,
      );
      lines.sort((a, b) => (b.tour?.g ?? 0) - (a.tour?.g ?? 0) || (b.recent?.g ?? 0) - (a.recent?.g ?? 0));
      return { id, lines, score };
    })
    .sort((a, b) => b.score - a.score);
}
