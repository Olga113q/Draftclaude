/**
 * Прогноз драфта соперника: кого он скорее всего возьмёт и забанит следующим.
 * Основа — реальный порядок его пиков и банов на турнирах, частота героев и сигнатурки игроков.
 */
import type { Analyzer, TeamCtx } from './analysis';
import type { TeamPositions } from './positions';
import { draftHabits, teamHeroStats, teamMatches } from './tournament';
import type { Team, Tournament } from './types';

export interface ForecastItem {
  id: number;
  score: number;
  /** Короткая метка под иконкой */
  tag: string;
  /** Подробности для подсказки */
  why: string[];
}

export interface Forecast {
  /** На скольких матчах соперника с пиками и банами */
  matches: number;
  /** Что сейчас по счёту: «1-й пик», «2–4-й пики», «последний пик» */
  pickPhase: string;
  banPhase: string;
  picks: ForecastItem[];
  bans: ForecastItem[];
}

export function forecastEnemy(
  a: Analyzer,
  enemy: Team | undefined,
  them: TeamCtx,
  taken: Set<number>,
  anyPick: boolean,
  tournaments: Record<number, Tournament>,
  teams: Team[],
  positions?: TeamPositions,
): Forecast | null {
  if (!enemy) return null;
  const list = teamMatches(enemy, tournaments, undefined, teams);
  const habits = draftHabits(list);
  const n = Math.max(1, habits.matches);
  const played = new Map(teamHeroStats(list).map(h => [h.h, h.games]));
  const picked = them.picks.length;
  const [phaseMap, pickPhase] =
    picked === 0 ? [habits.early, '1-й пик'] : picked < 4 ? [habits.mid, '2–4-й пики'] : [habits.last, 'последний пик'];
  const [banMap, banPhase] = anyPick ? [habits.banLate, 'поздние баны'] : [habits.banEarly, 'баны до пиков'];

  // Сигнатурки игроков соперника на свободных позициях
  const sig = new Map<number, { v: number; who: string }>();
  for (const p of them.open) {
    const pl = them.lineup[p];
    if (!pl) continue;
    for (const s of a.signatureHeroes(pl, 8)) {
      const cur = sig.get(s.id);
      if (!cur || s.sig > cur.v) sig.set(s.id, { v: s.sig, who: pl.name });
    }
  }

  const pickIds = new Set<number>([...phaseMap.keys(), ...played.keys(), ...sig.keys()]);
  const picks: ForecastItem[] = [];
  // Позиции, которые у соперника ещё свободны (с учётом героев с несколькими ролями)
  const open = them.maybeOpen?.length ? them.maybeOpen : them.open;
  for (const id of pickIds) {
    if (taken.has(id)) continue;
    // Герой должен подходить на свободную позицию: по тому, куда его брала эта команда, и по общей статистике
    let fit = 1;
    let fitPos: number | null = null;
    if (positions && open.length < 5) {
      const g = positions.guess(id).list.filter(x => open.includes(x.pos) && x.share >= 0.12 && a.posAllowed(id, x.pos, them.lineup[x.pos]));
      if (!g.length) continue;
      fit = 0.5 + g[0].share;
      fitPos = g[0].pos;
    }
    const ph = phaseMap.get(id) ?? 0;
    const g = played.get(id) ?? 0;
    const sg = sig.get(id);
    const score = ((3 * ph) / n + (1.5 * g) / n + 2 * (sg?.v ?? 0)) * fit;
    const why: string[] = [];
    if (fitPos) why.push(`на свободную pos ${fitPos}`);
    if (ph) why.push(`${ph} раз из ${habits.matches} брали на этом этапе (${pickPhase})`);
    if (g) why.push(`${g} игр на турнире`);
    if (sg && sg.v > 0.3) why.push(`сигнатурка ${sg.who}`);
    if (why.length === (fitPos ? 1 : 0)) continue;
    picks.push({ id, score, tag: ph ? `×${ph}` : g ? `игр ${g}` : 'сигн.', why });
  }

  const bans: ForecastItem[] = [];
  for (const [id, c] of banMap) {
    if (taken.has(id)) continue;
    bans.push({ id, score: c / n, tag: `×${c}`, why: [`${c} раз из ${habits.matches} банили на этом этапе (${banPhase})`] });
  }

  const byScore = (x: ForecastItem, y: ForecastItem) => y.score - x.score;
  return {
    matches: habits.matches,
    pickPhase,
    banPhase,
    picks: picks.sort(byScore).slice(0, 8),
    bans: bans.sort(byScore).slice(0, 8),
  };
}
