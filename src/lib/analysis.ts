import type {
  Factor, Hero, HeroStat, LaneTable, PairTable, Player, Pos, PosTable, Score, Weights,
} from './types';

/** Сглаживание винрейта к базовому значению: малые выборки не дают экстремумов */
const K = 30;
const smooth = (wins: number, games: number, base: number, k = K) => (wins + base * k) / (games + k);
export const pct = (x: number, digits = 1) => `${(x * 100).toFixed(digits)}%`;
export const signed = (x: number, digits = 1) => `${x >= 0 ? '+' : ''}${x.toFixed(digits)}`;
export const fmtInt = (n: number) => Math.round(n).toLocaleString('ru-RU');
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

export const BRACKET_NAMES = ['Herald', 'Guardian', 'Crusader', 'Archon', 'Legend', 'Ancient', 'Divine', 'Immortal'];

export function rankName(tier?: number | null, leaderboard?: number | null): string {
  if (!tier) return 'Без ранга';
  const medal = Math.floor(tier / 10);
  const stars = tier % 10;
  const name = BRACKET_NAMES[medal - 1] ?? '?';
  if (medal === 8) return leaderboard ? `Immortal #${leaderboard}` : 'Immortal';
  return stars ? `${name} ${stars}` : name;
}

/** Противники на линии: какие позиции врага стоят против нашей позиции */
export const LANE_OPPONENTS: Record<Pos, Pos[]> = { 1: [3, 4], 2: [2], 3: [1, 5], 4: [1, 5], 5: [3, 4] };

/** Эвристика позиций по ролям — если данных о позициях нет */
function roleFit(hero: Hero | undefined): number[] {
  if (!hero) return [0.2, 0.2, 0.2, 0.2, 0.2];
  const r = new Set(hero.roles);
  const v = [
    (r.has('Carry') ? 1 : 0.05) * (r.has('Support') ? 0.3 : 1),
    (r.has('Nuker') ? 0.4 : 0.1) + (r.has('Carry') ? 0.3 : 0) + (r.has('Escape') ? 0.2 : 0),
    (r.has('Durable') ? 0.5 : 0.05) + (r.has('Initiator') ? 0.4 : 0) - (r.has('Support') ? 0.2 : 0),
    (r.has('Support') ? 0.5 : 0.05) + (r.has('Initiator') ? 0.2 : 0) + (r.has('Disabler') ? 0.2 : 0) + (r.has('Nuker') ? 0.1 : 0),
    (r.has('Support') ? 0.8 : 0.02) + (r.has('Disabler') ? 0.2 : 0) - (r.has('Carry') ? 0.3 : 0),
  ].map(x => Math.max(0.01, x));
  const s = v.reduce((a, b) => a + b, 0);
  return v.map(x => x / s);
}

export interface TeamCtx {
  picks: number[];
  pos: Record<number, Pos>;
  lineup: Partial<Record<Pos, Player>>;
  /** Свободные позиции */
  open: Pos[];
  /** Свободные с учётом героев с несколькими ролями (их позиция ещё может освободиться) */
  maybeOpen?: Pos[];
  name: string;
}

export interface AnalyzerData {
  heroes: Hero[];
  heroStats: Record<number, HeroStat> | null;
  matchups: PairTable | null;
  synergy: PairTable | null;
  lanes: LaneTable | null;
  /** Линии по позиции первого героя (STRATZ) */
  lanesByPos?: Record<number, LaneTable> | null;
  positions: PosTable | null;
  brackets: number[];
  weights: Weights;
}

export interface MetaInfo {
  wr: number;
  games: number;
  pickRate: number;
  proPick: number;
  proWin: number;
  proBan: number;
  proPresence: number;
}

export interface PairInfo {
  wr: number;
  games: number;
  wins: number;
  /** отклонение от ожидаемого (доля, 0.03 = +3%) */
  delta: number;
}

export interface LaneInfo {
  wr: number;
  games: number;
  /** Средняя разница золота к 10:00 — есть только в данных про-матчей OpenDota */
  gold: number | null;
  /** Если данные именно для этой позиции героя */
  pos?: Pos;
}

export class Analyzer {
  readonly heroById: Map<number, Hero>;
  private metaCache = new Map<number, MetaInfo | null>();
  private baseVs = new Map<number, number>();
  private baseWith = new Map<number, number>();
  private proMatches = 0;
  private bracketMatches = 0;
  readonly d: AnalyzerData;

  constructor(d: AnalyzerData) {
    this.d = d;
    this.heroById = new Map(d.heroes.map(h => [h.id, h]));
    if (d.heroStats) {
      const rows = Object.values(d.heroStats);
      this.proMatches = rows.reduce((a, r) => a + r.proPick, 0) / 10;
      this.bracketMatches = rows.reduce((a, r) => a + d.brackets.reduce((s, b) => s + (r.pick[b - 1] ?? 0), 0), 0) / 10;
    }
  }

  hero(id: number) {
    return this.heroById.get(id);
  }
  heroName(id: number) {
    return this.heroById.get(id)?.name ?? `#${id}`;
  }

  // ---------- Мета ----------
  meta(id: number): MetaInfo | null {
    if (this.metaCache.has(id)) return this.metaCache.get(id)!;
    const s = this.d.heroStats?.[id];
    let r: MetaInfo | null = null;
    if (s) {
      let g = 0;
      let w = 0;
      for (const b of this.d.brackets) {
        g += s.pick[b - 1] ?? 0;
        w += s.win[b - 1] ?? 0;
      }
      r = {
        wr: g ? w / g : 0.5,
        games: g,
        pickRate: this.bracketMatches ? g / this.bracketMatches : 0,
        proPick: s.proPick,
        proWin: s.proWin,
        proBan: s.proBan,
        proPresence: this.proMatches ? (s.proPick + s.proBan) / this.proMatches : 0,
      };
    }
    this.metaCache.set(id, r);
    return r;
  }

  // ---------- Позиции ----------
  /** Доля игр героя на позиции (0..1) и источник */
  posShare(id: number, p: Pos): { share: number; games: number; wr: number | null; fromData: boolean } {
    const row = this.d.positions?.[id];
    const total = row ? row.g.reduce((a, b) => a + b, 0) : 0;
    if (row && total >= 15) {
      const g = row.g[p - 1];
      return { share: g / total, games: g, wr: g ? row.w[p - 1] / g : null, fromData: true };
    }
    const fit = roleFit(this.hero(id));
    return { share: fit[p - 1], games: 0, wr: null, fromData: false };
  }

  posFit = (id: number, p: Pos) => this.posShare(id, p).share;

  hasPositions(): boolean {
    return !!this.d.positions && Object.keys(this.d.positions).length > 0;
  }

  bestPos(id: number, open: Pos[] = [1, 2, 3, 4, 5]): Pos {
    let best = open[0] ?? 1;
    let v = -1;
    for (const p of open) {
      const s = this.posFit(id, p);
      if (s > v) {
        v = s;
        best = p;
      }
    }
    return best;
  }

  // ---------- Пары ----------
  private minCache = new Map<string, number>();
  /**
   * Порог игр для списков «контрпики / силён против / союзники / линии»: пятая часть медианы
   * по всем парам героя (но не меньше 5), чтобы наверх не попадали пары с горсткой матчей.
   */
  minGames(kind: 'vs' | 'with' | 'lane', id: number): number {
    const key = kind + id;
    const cached = this.minCache.get(key);
    if (cached != null) return cached;
    const table = kind === 'vs' ? this.d.matchups : kind === 'with' ? this.d.synergy : this.d.lanes;
    const games = Object.values(table?.[id] ?? {})
      .map(c => c[0])
      .sort((x, y) => x - y);
    const med = games.length ? games[Math.floor(games.length / 2)] : 0;
    const v = Math.max(5, Math.round(med * 0.2));
    this.minCache.set(key, v);
    return v;
  }
  private base(table: PairTable | null, cache: Map<number, number>, id: number): number {
    if (cache.has(id)) return cache.get(id)!;
    const row = table?.[id];
    let g = 0;
    let w = 0;
    if (row) for (const [gg, ww] of Object.values(row)) {
      g += gg;
      w += ww;
    }
    const b = g ? w / g : 0.5;
    cache.set(id, b);
    return b;
  }

  private pair(table: PairTable | null, a: number, b: number): [number, number] | null {
    const x = table?.[a]?.[b];
    if (x) return x;
    const y = table?.[b]?.[a];
    if (y) return [y[0], y[0] - y[1]];
    return null;
  }

  /** Винрейт a против b и преимущество относительно обычного винрейта a */
  vs(a: number, b: number): PairInfo | null {
    const x = this.pair(this.d.matchups, a, b);
    if (!x) return null;
    const baseA = this.base(this.d.matchups, this.baseVs, a);
    const baseB = this.base(this.d.matchups, this.baseVs, b);
    const expected = clamp(0.5 + (baseA - 0.5) - (baseB - 0.5), 0.3, 0.7);
    const sm = smooth(x[1], x[0], expected);
    return { wr: x[0] ? x[1] / x[0] : 0.5, games: x[0], wins: x[1], delta: sm - expected };
  }

  /** Синергия: винрейт a вместе с b относительно ожидаемого */
  with(a: number, b: number): PairInfo | null {
    const x = this.d.synergy?.[a]?.[b] ?? this.d.synergy?.[b]?.[a];
    if (!x) return null;
    const baseA = this.base(this.d.synergy, this.baseWith, a);
    const baseB = this.base(this.d.synergy, this.baseWith, b);
    const expected = clamp(baseA + baseB - 0.5, 0.3, 0.7);
    const sm = smooth(x[1], x[0], expected);
    return { wr: x[0] ? x[1] / x[0] : 0.5, games: x[0], wins: x[1], delta: sm - expected };
  }

  /**
   * Линия a против b. С позицией — сначала данные, где a стоял на этой позиции (если игр хватает),
   * иначе все игры пары.
   */
  lane(a: number, b: number, pos?: Pos): LaneInfo | null {
    if (pos) {
      const p = this.d.lanesByPos?.[pos]?.[a]?.[b];
      if (p && p[0] >= 100) return { games: p[0], wr: smooth(p[1], p[0], 0.5, 10), gold: null, pos };
    }
    const x = this.d.lanes?.[a]?.[b];
    if (x) return { games: x[0], wr: smooth(x[1], x[0], 0.5, 10), gold: x[2] != null && x[0] ? x[2] / x[0] : null };
    const y = this.d.lanes?.[b]?.[a];
    if (y) return { games: y[0], wr: smooth(y[0] - y[1], y[0], 0.5, 10), gold: y[2] != null && y[0] ? -y[2] / y[0] : null };
    return null;
  }

  /** Лучшие контрпики против героя: кто выигрывает у него чаще всего */
  countersTo(target: number, exclude: Set<number> = new Set(), limit = 12) {
    const out: { id: number; info: PairInfo }[] = [];
    for (const h of this.d.heroes) {
      if (h.id === target || exclude.has(h.id)) continue;
      const info = this.vs(h.id, target);
      if (info && info.games >= this.minGames('vs', target)) out.push({ id: h.id, info });
    }
    return out.sort((a, b) => b.info.delta - a.info.delta).slice(0, limit);
  }

  bestAllies(target: number, exclude: Set<number> = new Set(), limit = 12) {
    const out: { id: number; info: PairInfo }[] = [];
    for (const h of this.d.heroes) {
      if (h.id === target || exclude.has(h.id)) continue;
      const info = this.with(target, h.id);
      if (info && info.games >= this.minGames('with', target)) out.push({ id: h.id, info });
    }
    return out.sort((a, b) => b.info.delta - a.info.delta).slice(0, limit);
  }

  /** Есть ли у линий разбивка по позициям (STRATZ) */
  hasLanePositions(): boolean {
    return !!this.d.lanesByPos && Object.keys(this.d.lanesByPos).length > 0;
  }

  laneMatchups(target: number, pos?: Pos) {
    const out: { id: number; info: LaneInfo }[] = [];
    // Для позиции берём только игры героя на ней, без подмены общими
    const table = pos ? this.d.lanesByPos?.[pos] : null;
    for (const h of this.d.heroes) {
      if (h.id === target) continue;
      let info: LaneInfo | null;
      if (pos) {
        const c = table?.[target]?.[h.id];
        info = c ? { games: c[0], wr: smooth(c[1], c[0], 0.5, 10), gold: null, pos } : null;
      } else info = this.lane(target, h.id);
      if (info && info.games >= (pos ? 100 : Math.max(200, this.minGames('lane', target)))) out.push({ id: h.id, info });
    }
    return out.sort((a, b) => b.info.wr - a.info.wr);
  }

  // ---------- Игроки ----------
  /** Сила героя в пуле игрока (0..1) */
  signature(pl: Player | undefined, id: number): number {
    if (!pl?.heroes) return 0;
    const a = pl.heroes[id];
    const r = pl.heroes60?.[id];
    if (!a && !r) return 0;
    const g = a?.g ?? 0;
    const w = a?.w ?? 0;
    const wr = smooth(w, g, 0.5, 10);
    return (
      0.45 * Math.min(Math.log(1 + g) / Math.log(1 + 200), 1) +
      0.35 * Math.min((r?.g ?? 0) / 20, 1) +
      0.2 * clamp((wr - 0.45) / 0.2, 0, 1)
    );
  }

  signatureHeroes(pl: Player, limit = 10) {
    const ids = new Set<number>([...Object.keys(pl.heroes ?? {}), ...Object.keys(pl.heroes60 ?? {})].map(Number));
    return [...ids]
      .map(id => ({ id, sig: this.signature(pl, id), all: pl.heroes?.[id], recent: pl.heroes60?.[id] }))
      .filter(x => x.sig > 0.15)
      .sort((a, b) => b.sig - a.sig)
      .slice(0, limit);
  }

  private playerFactor(pl: Player, id: number, pos: Pos, weight: number, enemy: boolean): Factor | null {
    if (!pl.heroes) return null;
    const a = pl.heroes[id];
    const r = pl.heroes60?.[id];
    const g = a?.g ?? 0;
    const g60 = r?.g ?? 0;
    let pts: number;
    let detail: string;
    if (!g) {
      pts = -4;
      detail = `${pl.name} (pos ${pos}) ни разу не играл на этом герое`;
    } else {
      const wr = smooth(a!.w, g, 0.5, 10);
      pts =
        Math.min(Math.log(1 + g) / Math.log(1 + 150), 1) * 6 +
        (g >= 5 ? clamp((wr - 0.5) * 30, -4, 4) : 0) +
        (Math.min(g60, 15) / 15) * 3;
      detail = `${pl.name} (pos ${pos}): ${fmtInt(g)} игр, ${pct(a!.w / g)} побед` +
        (g60 ? `; за 60 дней ${g60} игр, ${pct(r!.w / g60)}` : '; за 60 дней не играл');
    }
    return {
      key: 'player',
      label: enemy ? 'Сигнатурка соперника' : 'Опыт игрока',
      points: pts * weight,
      detail,
    };
  }

  // ---------- Оценка пика ----------
  /**
   * Оценка героя для команды `us` против `them` на позиции `pos` (или лучшей свободной).
   * enemyView — считаем за соперника (для банов и прогноза их пиков).
   */
  /**
   * Можно ли предлагать героя на позицию: его берут туда хотя бы в 8% игр,
   * или сам игрок на этой позиции сыграл на нём там хотя бы 5 игр и это больше 10% его игр на герое.
   */
  posAllowed(id: number, p: Pos, pl?: Player): boolean {
    if (!this.hasPositions()) return true;
    const ps = this.posShare(id, p);
    if (!ps.fromData || ps.share >= 0.08) return true;
    const hp = pl?.heroes?.[id]?.pos;
    const tot = hp ? hp.reduce((x, y) => x + y, 0) : 0;
    return !!hp && tot > 0 && hp[p - 1] >= 5 && hp[p - 1] / tot > 0.1;
  }

  scorePick(id: number, us: TeamCtx, them: TeamCtx, pos?: Pos, enemyView = false): Score {
    if (!pos) {
      const base = us.maybeOpen?.length ? us.maybeOpen : us.open;
      const open = base.length ? base : ([1, 2, 3, 4, 5] as Pos[]);
      // Без статистики позиций позицию только угадываем по ролям и не сравниваем оценки
      if (!this.hasPositions()) return this.scorePick(id, us, them, this.bestPos(id, open), enemyView);
      const allowed = open.filter(p => this.posAllowed(id, p, us.lineup[p]));
      const opts = (allowed.length ? allowed : open).map(p => this.scorePick(id, us, them, p, enemyView));
      return opts.reduce((a, b) => (b.raw > a.raw ? b : a));
    }
    const w = this.d.weights;
    const factors: Factor[] = [];

    // Мета
    const m = this.meta(id);
    if (m) {
      const wrPts = (m.wr - 0.5) * 100 * 0.8;
      const proPts = Math.min(m.proPresence, 0.8) * 6;
      const brNames = this.d.brackets.map(b => BRACKET_NAMES[b - 1]).join('/');
      factors.push({
        key: 'meta',
        label: 'Мета',
        points: (wrPts + proPts) * w.meta,
        detail: `WR ${pct(m.wr)} (${brNames})` + (this.proMatches ? ` · про-сцена ${pct(m.proPresence, 0)} пик+бан` : ''),
      });
    }

    // Позиция — только по реальной статистике
    const ps = this.posShare(id, pos);
    if (ps.fromData) {
      // Редкая для героя позиция — сильный штраф: такие пики почти никогда не играют
      const posPts =
        ps.share >= 0.15 ? (Math.min(ps.share, 0.6) / 0.6) * 6 : ps.share >= 0.08 ? -4 : ps.share >= 0.03 ? -12 : -25;
      factors.push({
        key: 'position',
        label: `Позиция ${pos}`,
        // Штраф за чужую позицию действует всегда, вес из настроек меняет только бонус
        points: posPts >= 0 ? posPts * w.position : posPts,
        detail: `На pos ${pos} в ${pct(ps.share, 0)} матчей героя (${fmtInt(ps.games)} игр${ps.wr != null ? `, винрейт ${pct(ps.wr)}` : ''})`,
      });
    }

    // Игрок
    const pl = us.lineup[pos];
    if (pl) {
      const f = this.playerFactor(pl, id, pos, enemyView ? w.player * w.signature : w.player, enemyView);
      if (f) factors.push(f);
    }

    // Контрпики
    let wrSum = 0;
    let wrN = 0;
    let wrGames = 0;
    if (them.picks.length) {
      let pts = 0;
      const parts: string[] = [];
      for (const e of them.picks) {
        const v = this.vs(id, e);
        if (!v) continue;
        pts += clamp(v.delta * 100 * 0.7, -6, 6);
        wrSum += smooth(v.wins, v.games, 0.5);
        wrN++;
        wrGames += v.games;
        parts.push(`${this.heroName(e)}: ${pct(v.wr)} (${fmtInt(v.games)} игр, ${signed(v.delta * 100)}%)`);
      }
      if (parts.length) {
        factors.push({ key: 'counter', label: 'Против врагов', points: pts * w.counter, detail: parts.join('; ') });
      }
    }

    // Линия
    const laneEnemies = them.picks.filter(e => them.pos[e] && LANE_OPPONENTS[pos].includes(them.pos[e]));
    if (laneEnemies.length) {
      let pts = 0;
      const parts: string[] = [];
      for (const e of laneEnemies) {
        const l = this.lane(id, e, pos);
        if (!l) continue;
        pts += clamp((l.wr - 0.5) * 100 * 0.4, -6, 6);
        parts.push(`${this.heroName(e)} (pos ${them.pos[e]}): ${l.pos ? `на pos ${l.pos} ` : ''}линия выиграна в ${pct(l.wr, 0)} из ${l.games} игр${l.gold != null ? `, ${signed(l.gold, 0)} золота к 10:00` : ''}`);
      }
      if (parts.length) factors.push({ key: 'lane', label: 'Линия', points: pts * w.lane, detail: parts.join('; ') });
    }

    // Синергия
    if (us.picks.length) {
      let pts = 0;
      const parts: string[] = [];
      for (const a of us.picks) {
        const s = this.with(id, a);
        if (!s) continue;
        pts += clamp(s.delta * 100 * 0.7, -5, 5);
        parts.push(`${this.heroName(a)}: ${pct(s.wr)} вместе (${fmtInt(s.games)} игр, ${signed(s.delta * 100)}%)`);
      }
      if (parts.length) factors.push({ key: 'synergy', label: 'Синергия', points: pts * w.synergy, detail: parts.join('; ') });
    }

    // Отбор героя у соперника / у нас
    let bestDeny = 0;
    let denyText = '';
    for (const p of them.open) {
      const opp = them.lineup[p];
      if (!opp) continue;
      const sig = this.signature(opp, id) * (this.hasPositions() ? Math.min(1, this.posFit(id, p) * 4) : 1);
      if (sig > bestDeny) {
        bestDeny = sig;
        const a = opp.heroes?.[id];
        denyText = `${opp.name} (pos ${p}) ${a ? `— ${a.g} игр, ${pct(a.w / a.g)}` : ''}`;
      }
    }
    if (bestDeny > 0.2) {
      factors.push({
        key: 'deny',
        label: enemyView ? 'Нужен нам' : 'Отбираем у соперника',
        points: (enemyView ? -bestDeny * 3 : bestDeny * 4) * w.signature,
        detail: enemyView
          ? `Наш ${denyText} хорошо играет на герое — его можно забрать себе, а не банить`
          : `Сигнатурка соперника: ${denyText}`,
      });
    }

    const raw = factors.reduce((a, f) => a + f.points, 0);
    const wr = wrN ? wrSum / wrN : m ? m.wr : null;
    return {
      heroId: id,
      pos,
      raw,
      rating: Math.round(clamp(50 + raw, 0, 100)),
      blocked: !this.posAllowed(id, pos, us.lineup[pos]),
      wr,
      wrLabel: wrN ? `против ${wrN} врагов` : 'общий винрейт',
      wrGames: wrN ? wrGames : m?.games ?? 0,
      factors: factors.sort((a, b) => Math.abs(b.points) - Math.abs(a.points)),
    };
  }

  /** Оценка бана: насколько герой опасен в руках соперника */
  scoreBan(id: number, us: TeamCtx, them: TeamCtx, pos?: Pos): Score {
    const s = this.scorePick(id, them, us, pos, true);
    return {
      ...s,
      factors: s.factors.map(f => ({
        ...f,
        label:
          f.key === 'counter' ? 'Контрит наших' :
          f.key === 'synergy' ? 'Синергия с врагами' :
          f.key === 'position' ? `Позиция ${s.pos} у соперника` :
          f.key === 'lane' ? 'Линия против наших' : f.label,
      })),
    };
  }

  // ---------- Оценка составов ----------
  evaluate(us: TeamCtx, them: TeamCtx) {
    const parts: Factor[] = [];
    let counter = 0;
    let n = 0;
    for (const a of us.picks) for (const b of them.picks) {
      const v = this.vs(a, b);
      if (v) {
        counter += v.delta * 100;
        n++;
      }
    }
    if (n) parts.push({ key: 'counter', label: 'Матчапы', points: counter / 2.5, detail: `${n} пар герой-против-героя, сумма ${signed(counter)}%` });

    const syn = (t: TeamCtx) => {
      let s = 0;
      for (let i = 0; i < t.picks.length; i++) for (let j = i + 1; j < t.picks.length; j++) {
        const v = this.with(t.picks[i], t.picks[j]);
        if (v) s += v.delta * 100;
      }
      return s;
    };
    const sU = syn(us);
    const sT = syn(them);
    if (us.picks.length > 1 || them.picks.length > 1) {
      parts.push({ key: 'synergy', label: 'Синергия', points: (sU - sT) / 3, detail: `наша ${signed(sU)}%, соперника ${signed(sT)}%` });
    }

    const metaSum = (t: TeamCtx) => t.picks.reduce((a, h) => a + ((this.meta(h)?.wr ?? 0.5) - 0.5) * 100, 0);
    const mU = metaSum(us);
    const mT = metaSum(them);
    if (this.d.heroStats && (us.picks.length || them.picks.length)) {
      parts.push({ key: 'meta', label: 'Сила героев (мета)', points: (mU - mT) / 2, detail: `наши ${signed(mU)}%, соперника ${signed(mT)}% к 50%` });
    }

    const comfort = (t: TeamCtx) => {
      let s = 0;
      let c = 0;
      for (const h of t.picks) {
        const p = t.pos[h];
        const pl = p ? t.lineup[p] : undefined;
        if (!pl?.heroes) continue;
        s += this.signature(pl, h);
        c++;
      }
      return { s, c };
    };
    const cU = comfort(us);
    const cT = comfort(them);
    if (cU.c || cT.c) {
      parts.push({ key: 'player', label: 'Опыт игроков', points: (cU.s - cT.s) * 3, detail: `комфорт наших ${cU.s.toFixed(2)} (${cU.c} героев), соперника ${cT.s.toFixed(2)} (${cT.c})` });
    }

    const posPenalty = (t: TeamCtx) =>
      this.hasPositions() ? t.picks.reduce((a, h) => a + (t.pos[h] && this.posFit(h, t.pos[h]) < 0.05 ? 1 : 0), 0) : 0;
    const ppU = posPenalty(us);
    const ppT = posPenalty(them);
    if (ppU || ppT) parts.push({ key: 'position', label: 'Нестандартные позиции', points: (ppT - ppU) * 2, detail: `у нас ${ppU}, у соперника ${ppT} героев не на своей позиции` });

    // Линии: сравнение по каждой линии
    const laneParts: string[] = [];
    let lanePts = 0;
    const laneGroups: [string, Pos[], Pos[]][] = [
      ['лёгкая', [1, 5], [3, 4]],
      ['мид', [2], [2]],
      ['сложная', [3, 4], [1, 5]],
    ];
    const byPos = (t: TeamCtx, ps: Pos[]) => t.picks.filter(h => t.pos[h] && ps.includes(t.pos[h]));
    for (const [name, ours, theirs] of laneGroups) {
      const a = byPos(us, ours);
      const b = byPos(them, theirs);
      let s = 0;
      let c = 0;
      for (const x of a) for (const y of b) {
        const l = this.lane(x, y, us.pos[x]);
        if (l) {
          s += l.wr - 0.5;
          c++;
        }
      }
      if (c) {
        lanePts += (s / c) * 100 * 0.3;
        laneParts.push(`${name}: ${pct(0.5 + s / c, 0)}`);
      }
    }
    if (laneParts.length) parts.push({ key: 'lane', label: 'Линии', points: lanePts, detail: laneParts.join(', ') });

    const total = parts.reduce((a, p) => a + p.points, 0);
    return { total, prob: 1 / (1 + Math.exp(-total / 12)), parts };
  }
}
