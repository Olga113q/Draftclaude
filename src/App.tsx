import { startLobbyWatch } from './lib/lobby';
import { isGuest, useGuest } from './lib/access';
import { useEffect, useState } from 'react';
import { loadPersisted, useStore } from './lib/store';
import { seedTournamentTeams, shouldSeed } from './lib/seed';
import { detectServer } from './lib/stratz';
import { checkCode, savedCode, startSync } from './lib/sync';
import { startRoom } from './lib/room';
import { autoLoadTournaments } from './lib/tournament';
import { SyncBadge } from './components/SyncBadge';
import { setUI, useUI, type Tab } from './lib/ui';
import { TaskBar } from './components/TaskBar';
import { HeroModal } from './components/HeroModal';
import { PlayerModal } from './components/PlayerModal';
import { DraftPage } from './pages/DraftPage';
import { TeamsPage } from './pages/TeamsPage';
import { HeroesPage } from './pages/HeroesPage';
import { SoloPage } from './pages/SoloPage';
import { DataPage } from './pages/DataPage';
import { TournamentPage } from './pages/TournamentPage';
import { TestLobbyPage } from './pages/TestLobbyPage';

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'draft', label: 'Драфт', icon: '⚔' },
  { id: 'teams', label: 'Команды', icon: '👥' },
  { id: 'tournament', label: 'Турнир', icon: '🏆' },
  { id: 'heroes', label: 'Герои', icon: '🛡' },
  { id: 'solo', label: 'Соло', icon: '🎯' },
  { id: 'data', label: 'Данные', icon: '⚙' },
  { id: 'test', label: 'Тест лобби', icon: '🧪' },
];

export function App() {
  const loaded = useStore(s => s.loaded);
  const tab = useUI(s => s.tab);
  const hero = useUI(s => s.hero);
  const player = useUI(s => s.player);
  const guest = useGuest();
  // Гостю недоступны «Соло», «Данные» и «Тест лобби»
  const tabs = guest ? TABS.filter(t => t.id !== 'solo' && t.id !== 'data' && t.id !== 'test') : TABS;
  const shownTab = tabs.some(t => t.id === tab) ? tab : 'draft';

  // checking — проверяем сервер и код; need — нужен код; ok — работаем
  const [gate, setGate] = useState<'checking' | 'need' | 'ok'>('checking');

  useEffect(() => {
    (async () => {
      const [server] = await Promise.all([detectServer(), loadPersisted()]);
      if (!server.proxy) {
        // Открыто локально (файл или start.bat) — без кода и синхронизации
        setGate('ok');
        afterStart();
        return;
      }
      const code = savedCode();
      const ok = code ? await checkCode(code) : false;
      if (ok === false) setGate('need');
      else enter(code, ok === true);
    })();
  }, []);

  const enter = async (code: string, sync: boolean) => {
    setGate('ok');
    if (sync) {
      startRoom(code);
      await startSync(code);
      startLobbyWatch();
    }
    afterStart();
  };

  if (!loaded || gate === 'checking') return <div className="loading">Загрузка…</div>;
  if (gate === 'need') return <CodeGate onOk={code => enter(code, true)} />;

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          CM <span>Draft</span>
        </div>
        <SyncBadge />
        <nav className="tabs main-tabs">
          {tabs.map(t => (
            <button key={t.id} className={shownTab === t.id ? 'on' : ''} onClick={() => setUI({ tab: t.id })}>
              <span className="tab-icon">{t.icon}</span>
              <span className="tab-label">{t.label}</span>
            </button>
          ))}
        </nav>
      </header>
      <main>
        {shownTab === 'draft' && <DraftPage />}
        {shownTab === 'teams' && <TeamsPage />}
        {shownTab === 'heroes' && <HeroesPage />}
        {shownTab === 'solo' && <SoloPage />}
        {shownTab === 'tournament' && <TournamentPage />}
        {shownTab === 'data' && <DataPage />}
        {shownTab === 'test' && <TestLobbyPage />}
      </main>
      <TaskBar />
      {hero != null && <HeroModal id={hero} />}
      {player != null && <PlayerModal id={player} />}
    </div>
  );
}

function afterStart() {
  if (isGuest()) return; // гость только смотрит общие данные
  if (shouldSeed()) seedTournamentTeams();
  autoLoadTournaments();
}

function CodeGate({ onOk }: { onOk: (code: string) => void }) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    const ok = await checkCode(code.trim());
    setBusy(false);
    if (ok) onOk(code.trim());
    else setErr(ok === false ? 'Неверный код' : 'Сервер не отвечает, попробуйте ещё раз');
  };
  return (
    <div className="gate">
      <form className="gate-box" onSubmit={submit}>
        <div className="brand">
          CM <span>Draft</span>
        </div>
        <label htmlFor="gate-code">Код доступа</label>
        <input
          id="gate-code"
          inputMode="numeric"
          autoComplete="off"
          autoFocus
          value={code}
          onChange={e => setCode(e.target.value)}
          placeholder="••••"
        />
        {err && <p className="bad small">{err}</p>}
        <button className="btn primary" disabled={!code.trim() || busy}>
          {busy ? 'Проверяю…' : 'Войти'}
        </button>
      </form>
    </div>
  );
}
