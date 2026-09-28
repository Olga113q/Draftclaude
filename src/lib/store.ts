import { useSyncExternalStore } from 'react';
import { get, set, del } from 'idb-keyval';
import bundledHeroes from '../data/heroes.json';
import { DEFAULT_ORDER, emptyDraft } from './draft';
import { setApiKey } from './api';
import { setStratzToken } from './stratz';
import type {
  Dataset, DraftState, Hero, HeroStat, LaneData, PairTable, Player, PosTable, Settings, Team, Tournament,
} from './types';

export interface Task {
  id: number;
  label: string;
  done: number;
  total: number;
  status: 'running' | 'ok' | 'error' | 'cancelled';
  message?: string;
}

export interface AppState {
  loaded: boolean;
  heroes: Hero[];
  heroStats: Dataset<Record<number, HeroStat>> | null;
  matchups: Dataset<PairTable> | null;
  synergy: Dataset<PairTable> | null;
  lanes: LaneData | null;
  positions: Dataset<PosTable> | null;
  players: Record<number, Player>;
  teams: Team[];
  settings: Settings;
  draft: DraftState;
  tournaments: Record<number, Tournament>;
  tasks: Task[];
}

export const DEFAULT_SETTINGS: Settings = {
  apiKey: '',
  stratzToken: '',
  brackets: [6, 7, 8],
  explorerDays: 120,
  leagueIds: [20255],
  weights: { meta: 1, position: 1, player: 1, counter: 1, lane: 1, synergy: 1, signature: 1 },
  draftOrder: DEFAULT_ORDER,
};

/** Ключи, которые сохраняются в IndexedDB */
export const PERSISTED = ['heroes', 'heroStats', 'matchups', 'synergy', 'lanes', 'positions', 'players', 'teams', 'settings', 'draft', 'tournaments'] as const;
export type PersistedKey = (typeof PERSISTED)[number];
const DB_PREFIX = 'cmdraft:';

let state: AppState = {
  loaded: false,
  heroes: bundledHeroes as Hero[],
  heroStats: null,
  matchups: null,
  synergy: null,
  lanes: null,
  positions: null,
  players: {},
  teams: [],
  settings: DEFAULT_SETTINGS,
  draft: emptyDraft(),
  tournaments: {},
  tasks: [],
};

const listeners = new Set<() => void>();
const saveTimers: Partial<Record<PersistedKey, ReturnType<typeof setTimeout>>> = {};

export function getState() {
  return state;
}

/** Подписка на локальные изменения сохраняемых ключей (для синхронизации) */
const changeHooks = new Set<(k: PersistedKey) => void>();
export function onLocalChange(fn: (k: PersistedKey) => void) {
  changeHooks.add(fn);
  return () => changeHooks.delete(fn);
}
let applyingRemote = false;
/** Применить данные с сервера: сохраняются локально, но не отправляются обратно */
export function applyRemote(patch: Partial<AppState>) {
  applyingRemote = true;
  try {
    setState(patch);
  } finally {
    applyingRemote = false;
  }
}

export function setState(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
  const p = typeof patch === 'function' ? patch(state) : patch;
  const prev = state;
  state = { ...state, ...p };
  if (state.loaded) {
    for (const k of PERSISTED) {
      if (prev[k] !== state[k]) {
        scheduleSave(k);
        if (!applyingRemote) changeHooks.forEach(fn => fn(k));
      }
    }
  }
  if (p.settings) {
    setApiKey(state.settings.apiKey);
    setStratzToken(state.settings.stratzToken);
  }
  listeners.forEach(l => l());
}

function scheduleSave(k: PersistedKey) {
  clearTimeout(saveTimers[k]);
  saveTimers[k] = setTimeout(() => {
    set(DB_PREFIX + k, state[k]).catch(e => console.error('Не удалось сохранить', k, e));
  }, 300);
}

/** Подписка на любые изменения состояния (вне React) */
export function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useStore<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(
    cb => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => selector(state),
  );
}

export async function loadPersisted() {
  const patch: Partial<AppState> = {};
  for (const k of PERSISTED) {
    try {
      const v = await get(DB_PREFIX + k);
      if (v !== undefined) (patch as Record<string, unknown>)[k] = v;
    } catch (e) {
      console.error('Ошибка чтения', k, e);
    }
  }
  if (patch.settings) {
    patch.settings = {
      ...DEFAULT_SETTINGS,
      ...patch.settings,
      weights: { ...DEFAULT_SETTINGS.weights, ...patch.settings.weights },
    };
  }
  if (patch.draft) patch.draft = { ...emptyDraft(), ...patch.draft };
  if (patch.heroes && (patch.heroes as Hero[]).length < (bundledHeroes as Hero[]).length) delete patch.heroes;
  state = { ...state, ...patch, loaded: true };
  setApiKey(state.settings.apiKey);
  setStratzToken(state.settings.stratzToken);
  listeners.forEach(l => l());
}

// ---------- Задачи и прогресс ----------
let taskSeq = 0;
export function startTask(label: string, total: number): number {
  const id = ++taskSeq;
  setState(s => ({ tasks: [...s.tasks.filter(t => t.status === 'running'), { id, label, done: 0, total, status: 'running' }] }));
  return id;
}
export function updateTask(id: number, patch: Partial<Task>) {
  setState(s => ({ tasks: s.tasks.map(t => (t.id === id ? { ...t, ...patch } : t)) }));
}
export function finishTask(id: number, status: Task['status'], message?: string) {
  updateTask(id, { status, message });
  if (status === 'ok') {
    setTimeout(() => setState(s => ({ tasks: s.tasks.filter(t => t.id !== id) })), 4000);
  }
}
export function dismissTask(id: number) {
  setState(s => ({ tasks: s.tasks.filter(t => t.id !== id) }));
}

// ---------- Резервная копия ----------
export function exportBackup(): string {
  const out: Record<string, unknown> = { app: 'cm-draft', version: 1, exportedAt: new Date().toISOString() };
  for (const k of PERSISTED) out[k] = state[k];
  // Ключи доступа в файл не попадают
  out.settings = { ...state.settings, apiKey: '', stratzToken: '' };
  return JSON.stringify(out);
}

export function importBackup(json: string) {
  const data = JSON.parse(json);
  if (data?.app !== 'cm-draft') throw new Error('Это не файл резервной копии CM Draft');
  const patch: Partial<AppState> = {};
  for (const k of PERSISTED) if (data[k] !== undefined) (patch as Record<string, unknown>)[k] = data[k];
  if (patch.settings) {
    patch.settings = {
      ...DEFAULT_SETTINGS,
      ...patch.settings,
      apiKey: patch.settings.apiKey || state.settings.apiKey,
      stratzToken: patch.settings.stratzToken || state.settings.stratzToken,
    };
  }
  setState(patch);
}

export async function clearAll() {
  for (const k of PERSISTED) await del(DB_PREFIX + k);
  location.reload();
}

export function heroMap(heroes: Hero[]): Map<number, Hero> {
  return new Map(heroes.map(h => [h.id, h]));
}
