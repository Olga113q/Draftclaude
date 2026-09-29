import { useSyncExternalStore } from 'react';

export type Tab = 'draft' | 'teams' | 'heroes' | 'solo' | 'tournament' | 'data' | 'test';

interface UIState {
  tab: Tab;
  hero: number | null;
  player: number | null;
  /** Герои, выбранные для сравнения */
  compare: number[];
}

let ui: UIState = { tab: 'draft', hero: null, player: null, compare: [] };
try {
  const t = localStorage.getItem('cmdraft:tab') as Tab | null;
  if (t && ['draft', 'teams', 'heroes', 'solo', 'tournament', 'data', 'test'].includes(t)) ui.tab = t;
} catch {
  /* нет доступа к localStorage */
}

const ls = new Set<() => void>();
export function setUI(p: Partial<UIState>) {
  ui = { ...ui, ...p };
  if (p.tab) {
    try {
      localStorage.setItem('cmdraft:tab', p.tab);
    } catch {
      /* ignore */
    }
  }
  ls.forEach(l => l());
}
export function useUI<T>(sel: (s: UIState) => T): T {
  return useSyncExternalStore(
    cb => {
      ls.add(cb);
      return () => ls.delete(cb);
    },
    () => sel(ui),
  );
}
export const openHero = (id: number) => setUI({ hero: id });
export const openPlayer = (id: number) => setUI({ player: id });
