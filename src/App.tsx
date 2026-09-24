import { useEffect } from 'react';
import { loadPersisted, useStore } from './lib/store';
import { seedTournamentTeams, shouldSeed } from './lib/seed';
import { detectServer } from './lib/stratz';
import { setUI, useUI, type Tab } from './lib/ui';
import { TaskBar } from './components/TaskBar';
import { HeroModal } from './components/HeroModal';
import { PlayerModal } from './components/PlayerModal';
import { DraftPage } from './pages/DraftPage';
import { TeamsPage } from './pages/TeamsPage';
import { HeroesPage } from './pages/HeroesPage';
import { ComparePage } from './pages/ComparePage';
import { DataPage } from './pages/DataPage';

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'draft', label: 'Драфт', icon: '⚔' },
  { id: 'teams', label: 'Команды', icon: '👥' },
  { id: 'heroes', label: 'Герои', icon: '🛡' },
  { id: 'compare', label: 'Сравнение', icon: '⇄' },
  { id: 'data', label: 'Данные', icon: '⚙' },
];

export function App() {
  const loaded = useStore(s => s.loaded);
  const tab = useUI(s => s.tab);
  const hero = useUI(s => s.hero);
  const player = useUI(s => s.player);

  useEffect(() => {
    detectServer();
    loadPersisted().then(() => {
      if (shouldSeed()) seedTournamentTeams();
    });
  }, []);

  if (!loaded) return <div className="loading">Загрузка…</div>;

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          CM <span>Draft</span>
        </div>
        <nav className="tabs main-tabs">
          {TABS.map(t => (
            <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => setUI({ tab: t.id })}>
              <span className="tab-icon">{t.icon}</span>
              <span className="tab-label">{t.label}</span>
            </button>
          ))}
        </nav>
      </header>
      <main>
        {tab === 'draft' && <DraftPage />}
        {tab === 'teams' && <TeamsPage />}
        {tab === 'heroes' && <HeroesPage />}
        {tab === 'compare' && <ComparePage />}
        {tab === 'data' && <DataPage />}
      </main>
      <TaskBar />
      {hero != null && <HeroModal id={hero} />}
      {player != null && <PlayerModal id={player} />}
    </div>
  );
}
