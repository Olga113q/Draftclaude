import type { DraftState, DraftStep, Pos, TeamSide } from './types';

const B = (first: boolean): DraftStep => ({ first, type: 'ban' });
const P = (first: boolean): DraftStep => ({ first, type: 'pick' });

/**
 * Порядок Captain's Mode (патч 7.34+): 14 банов и 10 пиков.
 * Баны: первая пикающая команда 3-2-2, вторая 4-1-2. Пики 1-3-1.
 * Порядок редактируется в настройках, если Valve снова его изменит.
 */
export const DEFAULT_ORDER: DraftStep[] = [
  B(true), B(true), B(false), B(false), B(true), B(false), B(false),
  P(true), P(false),
  B(true), B(true), B(false),
  P(false), P(true), P(true), P(false), P(false), P(true),
  B(true), B(false), B(true), B(false),
  P(true), P(false),
];

/** Строка вида "A-ban B-pick ..." для редактора порядка */
export function orderToText(order: DraftStep[]): string {
  return order.map(s => `${s.first ? 'A' : 'B'}${s.type === 'ban' ? 'b' : 'p'}`).join(' ');
}

export function textToOrder(text: string): DraftStep[] | null {
  const tokens = text.trim().split(/[\s,]+/).filter(Boolean);
  const out: DraftStep[] = [];
  for (const t of tokens) {
    const m = /^([AB])([bp])$/i.exec(t);
    if (!m) return null;
    out.push({ first: m[1].toUpperCase() === 'A', type: m[2].toLowerCase() === 'b' ? 'ban' : 'pick' });
  }
  const picksA = out.filter(s => s.first && s.type === 'pick').length;
  const picksB = out.filter(s => !s.first && s.type === 'pick').length;
  if (picksA !== 5 || picksB !== 5) return null;
  return out;
}

export function emptyDraft(): DraftState {
  return {
    ourTeamId: null,
    enemyTeamId: null,
    ourSide: 'radiant',
    weFirst: true,
    actions: [],
    ourPos: {},
    enemyPos: {},
    ourLineup: {},
    enemyLineup: {},
  };
}

export interface ResolvedStep {
  index: number;
  team: TeamSide;
  type: 'ban' | 'pick';
  heroId?: number;
}

export function resolveSteps(d: DraftState, order: DraftStep[]): ResolvedStep[] {
  return order.map((s, i) => ({
    index: i,
    team: s.first === d.weFirst ? 'ours' : 'theirs',
    type: s.type,
    heroId: d.actions[i],
  }));
}

export interface DraftView {
  steps: ResolvedStep[];
  current: ResolvedStep | null;
  ourPicks: number[];
  enemyPicks: number[];
  ourBans: number[];
  enemyBans: number[];
  taken: Set<number>;
  done: boolean;
}

export function viewDraft(d: DraftState, order: DraftStep[]): DraftView {
  const steps = resolveSteps(d, order);
  // -1 — пустой ход (бан не сделан); в составы и баны не попадает
  const pick = (t: TeamSide, type: 'ban' | 'pick') =>
    steps.filter(s => s.team === t && s.type === type && s.heroId != null && s.heroId > 0).map(s => s.heroId!);
  return {
    steps,
    current: steps[d.actions.length] ?? null,
    ourPicks: pick('ours', 'pick'),
    enemyPicks: pick('theirs', 'pick'),
    ourBans: pick('ours', 'ban'),
    enemyBans: pick('theirs', 'ban'),
    taken: new Set(d.actions),
    done: d.actions.length >= order.length,
  };
}

/**
 * Лучшее распределение героев по позициям перебором перестановок.
 * fit(heroId, pos) — насколько герой подходит на позицию (0..1). Ручные назначения фиксируются.
 */
export function assignPositions(
  heroes: number[],
  fixed: Record<number, Pos>,
  fit: (h: number, p: Pos) => number,
): Record<number, Pos> {
  const result: Record<number, Pos> = {};
  const used = new Set<Pos>();
  const free: number[] = [];
  for (const h of heroes) {
    const p = fixed[h];
    if (p && !used.has(p)) {
      result[h] = p;
      used.add(p);
    } else free.push(h);
  }
  const open = ([1, 2, 3, 4, 5] as Pos[]).filter(p => !used.has(p));
  let best: Pos[] = [];
  let bestScore = -Infinity;
  const perm = (i: number, chosen: Pos[], score: number) => {
    if (i === free.length) {
      if (score > bestScore) {
        bestScore = score;
        best = chosen.slice();
      }
      return;
    }
    for (const p of open) {
      if (chosen.includes(p)) continue;
      chosen.push(p);
      perm(i + 1, chosen, score + Math.log(0.02 + fit(free[i], p)));
      chosen.pop();
    }
  };
  perm(0, [], 0);
  free.forEach((h, i) => {
    if (best[i]) result[h] = best[i];
  });
  return result;
}

/** Позиции, которые остались свободны у команды */
export function openPositions(picks: number[], assigned: Record<number, Pos>): Pos[] {
  const used = new Set(picks.map(h => assigned[h]).filter(Boolean));
  return ([1, 2, 3, 4, 5] as Pos[]).filter(p => !used.has(p));
}
