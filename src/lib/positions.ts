/**
 * Позиции героев в драфте с учётом команды.
 * Порядок источников:
 * 1) куда эта команда брала героя на турнирах (позиция игрока, который его играл);
 * 2) на какую позицию команда обычно берёт героя на этом пике (1-й, 2-й… с первым/вторым пиком);
 * 3) общая статистика героя (STRATZ, пабы).
 * Позиция игрока — выставленная вручную в профиле команды, иначе самая частая по STRATZ.
 */
import type { Analyzer } from './analysis';
import { draftHabits, teamMatches } from './tournament';
import type { Player, Pos, Team, Tournament } from './types';

export function playerPos(p?: Player): Pos | undefined {
  if (!p) return undefined;
  if (p.mainPos) return p.mainPos;
  let best: Pos | undefined;
  let g = 0;
  for (const [k, v] of Object.entries(p.posStats ?? {})) {
    const n = (v?.w ?? 0) + (v?.l ?? 0);
    if (n > g) {
      g = n;
      best = Number(k) as Pos;
    }
  }
  return best;
}

export interface PosGuess {
  pos: Pos;
  /** Доля 0..1 среди позиций */
  share: number;
}

export interface TeamPositions {
  /** Насколько герой подходит на позицию (для распределения по позициям) */
  fit: (h: number, p: Pos) => number;
  /** Вероятные позиции уже выбранного героя и откуда это известно */
  guess: (h: number) => { list: PosGuess[]; why: string[] };
}

const norm = (v: number[]) => {
  const s = v.reduce((a, b) => a + b, 0);
  return s ? v.map(x => x / s) : null;
};

export function teamPositions(
  a: Analyzer,
  team: Team | undefined,
  picks: number[],
  firstPick: boolean,
  tournaments: Record<number, Tournament>,
  teams: Team[],
  players: Record<number, Player>,
): TeamPositions {
  const list = team ? teamMatches(team, tournaments, undefined, teams) : [];
  const posOf = (acc: number) => playerPos(players[acc]);
  // Куда команда брала каждого героя
  const heroPos = new Map<number, number[]>();
  for (const tm of list)
    for (const p of tm.ours) {
      const pos = posOf(p.a);
      if (!pos) continue;
      const e = heroPos.get(p.h) ?? [0, 0, 0, 0, 0];
      e[pos - 1]++;
      heroPos.set(p.h, e);
    }
  const habits = list.length ? draftHabits(list, posOf) : null;
  const byPick = habits && habits.pickPosMatches[firstPick ? 0 : 1] >= 2 ? habits.pickPos[firstPick ? 0 : 1] : null;

  const parts = (h: number) => {
    const global = norm([1, 2, 3, 4, 5].map(p => a.posFit(h, p as Pos)));
    const tc = heroPos.get(h);
    const team = tc ? norm(tc) : null;
    const idx = picks.indexOf(h);
    const pm = byPick && idx >= 0 && idx < 5 ? byPick[idx] : null;
    const pick = pm ? norm([1, 2, 3, 4, 5].map(p => pm.get(p) ?? 0)) : null;
    return { global, team, pick, teamGames: tc ? tc.reduce((x, y) => x + y, 0) : 0, idx };
  };

  const combined = (h: number): number[] => {
    const { global, team, pick } = parts(h);
    const g = global ?? [0.2, 0.2, 0.2, 0.2, 0.2];
    return [0, 1, 2, 3, 4].map(i =>
      team ? 0.55 * team[i] + 0.15 * (pick?.[i] ?? g[i]) + 0.3 * g[i] : pick ? 0.3 * pick[i] + 0.7 * g[i] : g[i],
    );
  };

  return {
    fit: (h, p) => combined(h)[p - 1],
    guess: h => {
      const c = norm(combined(h)) ?? [0.2, 0.2, 0.2, 0.2, 0.2];
      const { team: t, pick, teamGames, idx } = parts(h);
      const why: string[] = [];
      if (t) why.push(`«${team!.name}» брала героя на турнире: ${teamGames} игр`);
      if (pick) why.push(`на свой ${idx + 1}-й пик команда обычно берёт эти позиции`);
      why.push('общая статистика героя (STRATZ)');
      return {
        list: c
          .map((share, i) => ({ pos: (i + 1) as Pos, share }))
          .filter(x => x.share >= 0.05)
          .sort((x, y) => y.share - x.share)
          .slice(0, 3),
        why,
      };
    },
  };
}
