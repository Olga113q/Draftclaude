import { useEffect, useMemo, useState } from 'react';
import { HeroImg } from '../components/HeroIcon';
import { useAnalyzer } from '../lib/hooks';
import { fetchPlayer } from '../lib/loaders';
import { lineupFromLobby, pickTeam } from '../lib/lobby';
import { playerPos } from '../lib/positions';
import { setState, useStore } from '../lib/store';
import { pct, rankName } from '../lib/analysis';
import { POSITIONS, type Player, type Pos, type Team } from '../lib/types';

type Probe = { state: 'loading' } | { state: 'ok'; p: Player; ms: number } | { state: 'error'; error: string };
type Lobby = { radiant: number[]; dire: number[]; at: number };

// Профили, загруженные для теста, — только в памяти вкладки, на сайт не сохраняются
const probes = new Map<number, Probe>();

const parseIds = (text: string) =>
  text
    .split(/[\s,;]+/)
    .map(x => Number(x))
    .filter(x => Number.isInteger(x) && x > 0);

/**
 * Тест лобби: что прислал помощник, смогут ли загрузиться профили незнакомых аккаунтов
 * и какой состав получился бы в драфте. Пока включён тестовый режим, помощник пишет только сюда.
 */
export function TestLobbyPage() {
  const a = useAnalyzer();
  const draft = useStore(s => s.draft);
  const players = useStore(s => s.players);
  const teams = useStore(s => s.teams);
  const [ver, rerender] = useState(0);
  const [manual, setManual] = useState<Lobby | null>(null);
  const [radText, setRadText] = useState('');
  const [direText, setDireText] = useState('');

  const test = draft.test ?? {};
  const lobby: Lobby | undefined = manual ?? test.lobby;
  const side = test.ourSide ?? draft.ourSide;
  const accs = useMemo(() => (lobby ? [...lobby.radiant, ...lobby.dire] : []), [lobby]);

  // Каждый аккаунт лобби загружаем заново (как будто его ещё нет на сайте)
  useEffect(() => {
    for (const id of accs) {
      if (probes.has(id)) continue;
      probes.set(id, { state: 'loading' });
      rerender(n => n + 1);
      const t0 = performance.now();
      fetchPlayer({ id, name: `Игрок ${id}` })
        .then(p => probes.set(id, { state: 'ok', p, ms: Math.round(performance.now() - t0) }))
        .catch(e => probes.set(id, { state: 'error', error: (e as Error).message }))
        .finally(() => rerender(n => n + 1));
    }
  }, [accs]);

  const setTest = (on: boolean) => setState(s => ({ draft: { ...s.draft, lobbyTest: on } }));
  const clearTest = () => setState(s => ({ draft: { ...s.draft, test: {} } }));
  const reload = () => {
    for (const id of accs) probes.delete(id);
    rerender(n => n + 1);
    setManual(m => (m ? { ...m, at: Date.now() } : m));
  };

  // Игроки для расчёта состава: с сайта, а незнакомые — из тестовой загрузки
  const known = useMemo(() => {
    const out: Record<number, Player> = { ...players };
    for (const id of accs) {
      const pr = probes.get(id);
      if (!out[id] && pr?.state === 'ok') out[id] = pr.p;
    }
    return out;
  }, [players, accs, ver]); // eslint-disable-line react-hooks/exhaustive-deps

  const sideView = (name: 'radiant' | 'dire') => {
    const list = lobby?.[name] ?? [];
    const ours = side === name;
    const team = list.length
      ? pickTeam(list, ours ? draft.ourTeamId : draft.enemyTeamId, teams, null, ours)
      : undefined;
    const lineup = lineupFromLobby(list, {}, known);
    return { list, ours, team, lineup };
  };

  return (
    <div className="test-lobby">
      <section className="card">
        <div className="row between wrap">
          <h2>Тест лобби</h2>
          <div className="row gap">
            <label className="check">
              <input type="checkbox" checked={!!draft.lobbyTest} onChange={e => setTest(e.target.checked)} /> тестовый режим
            </label>
            <button className="btn sm" onClick={clearTest} title="Убрать лобби и ходы прошлого теста">
              Очистить
            </button>
          </div>
        </div>
        {draft.lobbyTest ? (
          <p className="small good">
            Включён: всё, что присылает программа с ПК (игроки лобби и пики), идёт только сюда. Настоящий драфт и команды не
            меняются. После теста выключите режим.
          </p>
        ) : (
          <p className="small bad">
            Выключен: лобби от программы сразу меняет состав драфта и добавляет новых игроков в команды. Для теста включите режим.
          </p>
        )}
        <p className="small muted">
          Программа: {test.lobby ? `лобби получено ${ago(test.lobby.at)}` : 'лобби пока не приходило'}
          {test.actions?.length ? ` · ходов драфта: ${test.actions.length}${test.lobbyAt ? ` (${ago(test.lobbyAt)})` : ''}` : ''}
          {test.ourSide ? ` · наша сторона: ${test.ourSide === 'radiant' ? 'Radiant' : 'Dire'}` : ''}
        </p>
      </section>

      <section className="card">
        <h3>Проверить без программы</h3>
        <p className="small muted">Account ID (Steam32 или ссылка не нужна — только числа), через пробел или запятую.</p>
        <div className="row gap wrap">
          <input placeholder="Radiant: 123 456" value={radText} onChange={e => setRadText(e.target.value)} />
          <input placeholder="Dire: 789" value={direText} onChange={e => setDireText(e.target.value)} />
          <button
            className="btn primary"
            disabled={!parseIds(radText).length && !parseIds(direText).length}
            onClick={() => setManual({ radiant: parseIds(radText), dire: parseIds(direText), at: Date.now() })}
          >
            Проверить
          </button>
          {manual && (
            <button className="btn" onClick={() => setManual(null)}>
              ← Данные программы
            </button>
          )}
          {accs.length > 0 && (
            <button className="btn sm" onClick={reload}>
              ⟳ Загрузить профили заново
            </button>
          )}
        </div>
      </section>

      {!lobby ? (
        <section className="card">
          <p className="muted">
            Жду лобби. Включите тестовый режим, запустите draft-helper-cm.exe (Dota с параметром -condebug) и зайдите в лобби —
            игроки появятся здесь через несколько секунд.
          </p>
        </section>
      ) : (
        (['radiant', 'dire'] as const).map(name => {
          const v = sideView(name);
          return (
            <section key={name} className="card">
              <h3>
                {name === 'radiant' ? 'Radiant' : 'Dire'} {v.ours && <span className="pill">мы</span>}{' '}
                <span className="muted small">{v.list.length} игроков</span>
              </h3>
              {!v.list.length && <p className="muted small">никого</p>}
              {v.list.map(id => (
                <AccountRow key={id} id={id} site={players[id]} teams={teams} probe={probes.get(id)} a={a} />
              ))}
              {v.list.length > 0 && (
                <>
                  <h4>Что было бы в драфте</h4>
                  <p className="small">
                    Команда:{' '}
                    {v.team ? (
                      <b>{v.team.name}</b>
                    ) : (
                      <span className="muted">не определена (нужно минимум 2 её игрока в лобби или 1 у уже выбранной) — игроки встанут в состав, но в команды не добавятся</span>
                    )}
                  </p>
                  <div className="test-lineup">
                    {POSITIONS.map(pos => {
                      const id = v.lineup[pos];
                      const p = id != null ? known[id] : undefined;
                      const fresh = id != null && !players[id];
                      return (
                        <div key={pos} className={`test-slot ${id == null ? 'empty' : ''}`}>
                          <span className="muted small">pos {pos}</span>
                          {p?.avatar ? <img className="avatar sm" src={p.avatar} alt="" /> : <div className="avatar sm av-empty">?</div>}
                          <span className="small">{id == null ? '—' : p?.name ?? `Игрок ${id}`}</span>
                          {fresh && <span className="pill small" title="Аккаунта не было на сайте">новый</span>}
                          {v.team && id != null && !v.team.playerIds.includes(id) && (
                            <span className="small muted">+ в «{v.team.name}»</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </section>
          );
        })
      )}

      {!!test.actions?.length && (
        <section className="card">
          <h3>Ходы драфта от программы (тест)</h3>
          <div className="row gap wrap">
            {test.actions.map((h, i) => {
              const hero = h > 0 ? a.hero(h) : undefined;
              return hero ? (
                <HeroImg key={i} hero={hero} className="pool-img" />
              ) : (
                <span key={i} className="muted small">
                  —
                </span>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

function AccountRow({ id, site, teams, probe, a }: { id: number; site?: Player; teams: Team[]; probe?: Probe; a: ReturnType<typeof useAnalyzer> }) {
  const team = teams.find(t => t.playerIds.includes(id));
  const p = probe?.state === 'ok' ? probe.p : undefined;
  const top = p?.heroes
    ? Object.entries(p.heroes)
        .sort((x, y) => y[1].g - x[1].g)
        .slice(0, 6)
    : [];
  const games = p?.wl ? p.wl.w + p.wl.l : 0;
  const pos: Pos | undefined = p ? playerPos(p) : undefined;
  return (
    <div className="test-acc">
      {p?.avatar ? <img className="avatar" src={p.avatar} alt="" /> : <div className="avatar av-empty">?</div>}
      <div className="test-acc-main">
        <div>
          <b>{p?.name ?? site?.name ?? `Игрок ${id}`}</b> <span className="muted small">#{id}</span>{' '}
          {site ? (
            <span className="pill small">на сайте{team ? `: ${team.name}` : ', без команды'}</span>
          ) : (
            <span className="pill small warn">новый аккаунт</span>
          )}
        </div>
        <div className="small">
          {!probe || probe.state === 'loading' ? (
            <span className="muted">загружаю профиль…</span>
          ) : probe.state === 'error' ? (
            <span className="bad">не загрузился: {probe.error}</span>
          ) : (
            <span className="good">
              загружен за {(probe.ms / 1000).toFixed(1)} с ({p!.source ?? '—'}) · {rankName(p!.rankTier, p!.leaderboard)}
              {games > 0 && ` · ${games} матчей · ${pct(p!.wl!.w / games)}`}
              {pos && ` · pos ${pos}`}
              {!games && !top.length && ' · матчей не видно (скрытый профиль?)'}
            </span>
          )}
        </div>
        {top.length > 0 && (
          <div className="row gap wrap test-heroes">
            {top.map(([hid, s]) => {
              const hero = a.hero(Number(hid));
              return hero ? (
                <span key={hid} title={`${hero.name}: ${s.g} игр, ${pct(s.w / s.g, 0)}`}>
                  <HeroImg hero={hero} className="pool-img" />
                </span>
              ) : null;
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function ago(at: number) {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  return s < 60 ? `${s} с назад` : s < 3600 ? `${Math.round(s / 60)} мин назад` : 'давно';
}
