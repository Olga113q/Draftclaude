export type Pos = 1 | 2 | 3 | 4 | 5;
export const POSITIONS: Pos[] = [1, 2, 3, 4, 5];
export const POS_NAMES: Record<Pos, string> = {
  1: 'Керри (1)',
  2: 'Мид (2)',
  3: 'Оффлейн (3)',
  4: 'Роумер (4)',
  5: 'Саппорт (5)',
};
export const POS_SHORT: Record<Pos, string> = { 1: 'Pos 1', 2: 'Pos 2', 3: 'Pos 3', 4: 'Pos 4', 5: 'Pos 5' };

export type Attr = 'str' | 'agi' | 'int' | 'all';
export const ATTR_NAMES: Record<Attr, string> = {
  str: 'Сила',
  agi: 'Ловкость',
  int: 'Интеллект',
  all: 'Универсальные',
};

export interface Hero {
  id: number;
  key: string;
  name: string;
  attr: Attr;
  roles: string[];
  attack: string;
  img: string;
}

/** Статистика героя из OpenDota /heroStats. Массивы — по брекетам 1..8 (Herald..Immortal). */
export interface HeroStat {
  pick: number[];
  win: number[];
  proPick: number;
  proWin: number;
  proBan: number;
}

/** [игр, побед] для пары героев */
export type Pair = [number, number];
export type PairTable = Record<number, Record<number, Pair>>;
/** [игр, выигранных линий (ничья = 0.5), суммарная разница золота линии на 10-й минуте или null, если источник её не даёт] */
export type LaneCell = [number, number, number | null];
export type LaneTable = Record<number, Record<number, LaneCell>>;
/** Игры и победы героя на позициях 1..5 (индексы 0..4) */
export type PosTable = Record<number, { g: number[]; w: number[] }>;

export interface Dataset<T> {
  updatedAt: number;
  source: string;
  data: T;
  note?: string;
}

/** Линии: все игры пары и (из STRATZ) по позиции первого героя 1..5 */
export type LaneData = Dataset<LaneTable> & { byPos?: Record<number, LaneTable> };

export interface PlayerHero {
  g: number;
  w: number;
  last?: number;
  /** Игр на позициях 1..5 (индексы 0..4) — из STRATZ */
  pos?: number[];
}

export interface WL {
  w: number;
  l: number;
}

export interface Player {
  /** account_id (32-бит Steam ID). Отрицательный — игрок, добавленный вручную без Steam. */
  id: number;
  name: string;
  avatar?: string;
  profileUrl?: string;
  rankTier?: number | null;
  leaderboard?: number | null;
  mainPos?: Pos;
  altPos?: Pos[];
  notes?: string;
  wl?: WL;
  wl60?: WL;
  heroes?: Record<number, PlayerHero>;
  heroes60?: Record<number, PlayerHero>;
  laneRoles?: Record<number, WL>;
  /** Игры на позициях 1..5 — из STRATZ (матчи с неизвестной позицией не входят) */
  posStats?: Partial<Record<Pos, WL>>;
  /** Откуда матчи игрока: STRATZ или OpenDota */
  source?: string;
  updatedAt?: number;
  error?: string;
}

export interface DraftPlan {
  /** Кого баним в первую очередь */
  bans: number[];
  /** Кого хотим забрать */
  picks: number[];
  notes?: string;
}

export interface Team {
  id: string;
  name: string;
  /** ID команды в Dota (из матчей турнира) */
  dotaTeamIds?: number[];
  tag?: string;
  isMine: boolean;
  playerIds: number[];
  notes?: string;
  /** Наш план на драфт против этой команды */
  plan?: DraftPlan;
  createdAt: number;
}

export type TeamSide = 'ours' | 'theirs';
export type Side = 'radiant' | 'dire';

export interface DraftStep {
  /** true — ход команды с первым пиком */
  first: boolean;
  type: 'ban' | 'pick';
}

export interface DraftState {
  ourTeamId: string | null;
  enemyTeamId: string | null;
  ourSide: Side;
  weFirst: boolean;
  /** hero id по порядку шагов */
  actions: number[];
  ourPos: Record<number, Pos>;
  enemyPos: Record<number, Pos>;
  /** Дополнительные роли выбранных героев (герой может уйти и на них) */
  ourAlt?: Record<number, Pos[]>;
  enemyAlt?: Record<number, Pos[]>;
  ourLineup: Partial<Record<Pos, number>>;
  enemyLineup: Partial<Record<Pos, number>>;
  /** Когда помощник последний раз прислал драфт из лобби (мс) */
  lobbyAt?: number;
  /** Игроки в лобби по сторонам (от помощника на ПК) */
  lobby?: { radiant: number[]; dire: number[]; at: number };
  /** Тестовый режим: данные помощника идут в test, настоящий драфт и команды не меняются */
  lobbyTest?: boolean;
  /** Что прислал помощник в тестовом режиме */
  test?: {
    lobby?: { radiant: number[]; dire: number[]; at: number };
    actions?: number[];
    ourSide?: Side;
    weFirst?: boolean;
    lobbyAt?: number;
  };
}

export interface Weights {
  meta: number;
  position: number;
  player: number;
  counter: number;
  lane: number;
  synergy: number;
  signature: number;
}

export interface Settings {
  apiKey: string;
  /** Токен STRATZ — хранится только в браузере */
  stratzToken: string;
  /** Брекеты (1..8) для расчёта мета-винрейта */
  brackets: number[];
  /** Период (дней) для запросов по про-матчам (матчапы, синергия, линии, позиции) */
  explorerDays: number;
  /** ID турниров Dota (league id): первый — текущий турнир */
  leagueIds: number[];
  weights: Weights;
  draftOrder: DraftStep[];
}

export interface Factor {
  key: string;
  label: string;
  points: number;
  detail: string;
}

export interface Score {
  heroId: number;
  rating: number;
  raw: number;
  /** Винрейт для иконки: против выбранных врагов или общий */
  wr: number | null;
  wrLabel: string;
  wrGames: number;
  factors: Factor[];
  pos?: Pos;
  /** Героя почти не играют на этой позиции — в рекомендации не показываем */
  blocked?: boolean;
}

/** Матч турнира (лиги Dota) */
export interface TMatch {
  id: number;
  start: number;
  radiantWin: boolean;
  radiant: { id?: number; name?: string };
  dire: { id?: number; name?: string };
  /** a — account id, h — герой, r — за Radiant */
  players: { a: number; h: number; r: boolean }[];
  /** Пики и баны по порядку: h — герой, p — пик (иначе бан), r — ход Radiant */
  pb?: { h: number; p: boolean; r: boolean }[];
}

export interface Tournament {
  leagueId: number;
  name?: string;
  matches: TMatch[];
  updatedAt: number;
  source: string;
}
