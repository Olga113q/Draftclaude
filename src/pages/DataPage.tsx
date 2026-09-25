import { useEffect, useState } from 'react';
import { od } from '../lib/api';
import { useAnalyzer } from '../lib/hooks';
import { detectServer, stratzCheck, stratzDiagnostics } from '../lib/stratz';
import { loadTestTeam, loadTournament } from '../lib/tournament';
import { BRACKET_NAMES } from '../lib/analysis';
import { orderToText, textToOrder, DEFAULT_ORDER } from '../lib/draft';
import { PART_NAMES, refreshGlobal, type GlobalPart } from '../lib/loaders';
import { clearAll, DEFAULT_SETTINGS, exportBackup, importBackup, setState, useStore } from '../lib/store';
import type { Weights } from '../lib/types';

const WEIGHT_NAMES: Record<keyof Weights, string> = {
  meta: 'Мета и общий винрейт',
  position: 'Соответствие позиции',
  player: 'Личный опыт игрока',
  counter: 'Контрпики (против врагов)',
  lane: 'Линия',
  synergy: 'Синергия с союзниками',
  signature: 'Сигнатурки соперника',
};

function ago(ts?: number) {
  if (!ts) return 'не загружено';
  const d = new Date(ts);
  const days = Math.floor((Date.now() - ts) / 86400000);
  return `${d.toLocaleString('ru-RU')}${days > 0 ? ` (${days} дн. назад)` : ''}`;
}

export function DataPage() {
  const s = useStore(x => x);
  const settings = s.settings;
  const running = s.tasks.some(t => t.status === 'running' && t.label === 'Обновление статистики героев');
  const [orderText, setOrderText] = useState(orderToText(settings.draftOrder));
  const [orderErr, setOrderErr] = useState('');

  const setSettings = (patch: Partial<typeof settings>) => setState(st => ({ settings: { ...st.settings, ...patch } }));

  const parts: GlobalPart[] = ['heroStats', 'matchups', 'synergy', 'lanes', 'positions'];
  const ds = { heroStats: s.heroStats, matchups: s.matchups, synergy: s.synergy, lanes: s.lanes, positions: s.positions };

  const download = () => {
    const blob = new Blob([exportBackup()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const el = document.createElement('a');
    el.href = url;
    el.download = `cm-draft-backup-${new Date().toISOString().slice(0, 10)}.json`;
    el.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const upload = (f: File) => {
    f.text()
      .then(t => {
        importBackup(t);
        alert('Данные импортированы');
      })
      .catch(e => alert('Ошибка импорта: ' + e.message));
  };

  return (
    <div className="data-page">
      <section className="card">
        <div className="row between wrap">
          <h2>Статистика героев</h2>
          <span className="small muted" title="Если время старое — обновите страницу (Ctrl+F5)">
            версия сайта от {new Date(__BUILD_TIME__).toLocaleString('ru-RU')}
          </span>
          <button className="btn primary" disabled={running} onClick={() => refreshGlobal()}>
            ⟳ Обновить всё
          </button>
        </div>
        <p className="muted small">
          Данные сохраняются в браузере — после загрузки драфт работает без интернета. С токеном STRATZ винрейты, матчапы, синергия и
          позиции берутся из STRATZ (обычные матчи на выбранных рангах), без него — из OpenDota (про-матчи за {settings.explorerDays} дн.).
          Линии всегда считаются по про-матчам OpenDota. Полная загрузка занимает от 10 секунд до пары минут.
        </p>
        <table className="tbl">
          <tbody>
            {parts.map(p => (
              <tr key={p}>
                <td>{PART_NAMES[p]}</td>
                <td className="small">
                  {ago(ds[p]?.updatedAt)}
                  {ds[p] && <div className="muted">{ds[p]!.source}</div>}
                  {ds[p]?.note && <div className="bad">{ds[p]!.note}</div>}
                </td>
                <td>
                  <button className="btn sm" disabled={running} onClick={() => refreshGlobal([p])}>
                    ⟳
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <TournamentSection />

      <StratzSection token={settings.stratzToken} onToken={t => setSettings({ stratzToken: t })} />

      <section className="card">
        <h2>Параметры расчёта</h2>
        <div className="lbl">Ранги для мета-винрейта</div>
        <div className="chips">
          {BRACKET_NAMES.map((b, i) => {
            const on = settings.brackets.includes(i + 1);
            return (
              <button
                key={b}
                className={`chip ${on ? 'on' : ''}`}
                onClick={() => {
                  const next = on ? settings.brackets.filter(x => x !== i + 1) : [...settings.brackets, i + 1].sort();
                  if (next.length) setSettings({ brackets: next });
                }}
              >
                {b}
              </button>
            );
          })}
        </div>
        <label className="mt">
          Период для про-статистики (дней)
          <input
            type="number"
            min={14}
            max={730}
            value={settings.explorerDays}
            onChange={e => setSettings({ explorerDays: Math.max(14, Math.min(730, Number(e.target.value) || 120)) })}
          />
        </label>
        <p className="muted small">Короче период — точнее под текущий патч, но меньше матчей. После изменения нажмите «Обновить всё».</p>

        <h3>Веса факторов рекомендаций</h3>
        {(Object.keys(WEIGHT_NAMES) as (keyof Weights)[]).map(k => (
          <div key={k} className="weight-row">
            <span>{WEIGHT_NAMES[k]}</span>
            <input
              type="range"
              min={0}
              max={2.5}
              step={0.1}
              value={settings.weights[k]}
              onChange={e => setSettings({ weights: { ...settings.weights, [k]: Number(e.target.value) } })}
            />
            <span className="small">×{settings.weights[k].toFixed(1)}</span>
          </div>
        ))}
        <button className="btn sm" onClick={() => setSettings({ weights: DEFAULT_SETTINGS.weights })}>
          Сбросить веса
        </button>

        <h3>OpenDota API-ключ (необязательно)</h3>
        <p className="muted small">Без ключа — не больше 60 запросов в минуту. С ключом загрузка идёт быстрее.</p>
        <input
          className="grow"
          type="password"
          placeholder="api_key"
          value={settings.apiKey}
          onChange={e => setSettings({ apiKey: e.target.value })}
        />
      </section>

      <section className="card">
        <h2>Порядок Captain's Mode</h2>
        <p className="muted small">
          A — команда с первым пиком, B — со вторым; b — бан, p — пик. По умолчанию стоит порядок патча 7.34+ (баны 3-2-2 / 4-1-2, пики
          1-3-1). Если Valve изменит порядок, его можно поправить здесь.
        </p>
        <textarea className="mono" rows={3} value={orderText} onChange={e => setOrderText(e.target.value)} />
        {orderErr && <p className="bad small">{orderErr}</p>}
        <div className="row gap">
          <button
            className="btn"
            onClick={() => {
              const o = textToOrder(orderText);
              if (!o) {
                setOrderErr('Неверный формат: нужны токены Ab/Ap/Bb/Bp и ровно по 5 пиков на команду');
                return;
              }
              setOrderErr('');
              setSettings({ draftOrder: o });
            }}
          >
            Применить
          </button>
          <button
            className="btn"
            onClick={() => {
              setOrderText(orderToText(DEFAULT_ORDER));
              setSettings({ draftOrder: DEFAULT_ORDER });
            }}
          >
            По умолчанию
          </button>
        </div>
      </section>

      <section className="card">
        <h2>Резервная копия</h2>
        <p className="muted small">Команды, игроки, статистика и настройки. Файл можно перенести на другое устройство — например, с ПК на телефон.</p>
        <div className="row gap wrap">
          <button className="btn" onClick={download}>
            Экспорт в файл
          </button>
          <label className="btn">
            Импорт из файла
            <input type="file" accept="application/json" hidden onChange={e => e.target.files?.[0] && upload(e.target.files[0])} />
          </label>
          <button
            className="btn danger"
            onClick={() => confirm('Удалить все данные приложения (команды, игроков, статистику)?') && clearAll()}
          >
            Очистить всё
          </button>
        </div>
      </section>
    </div>
  );
}

function StratzSection({ token, onToken }: { token: string; onToken: (t: string) => void }) {
  const a = useAnalyzer();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ heroId: number; wr: number; games: number }[] | null>(null);
  const [err, setErr] = useState('');
  const [od0, setOd0] = useState('');
  const [serverToken, setServerToken] = useState(false);
  useEffect(() => {
    detectServer().then(r => setServerToken(r.serverToken));
  }, []);

  const check = async () => {
    setBusy(true);
    setErr('');
    setResult(null);
    try {
      setResult(await stratzCheck());
    } catch (e) {
      setErr((e as Error).message);
    }
    // Подробная проверка (матчапы, позиции, турниры) — отчёт уходит на сервер для разбора
    await stratzDiagnostics().catch(() => undefined);
    setBusy(false);
  };

  const checkOd = async () => {
    setOd0('проверяю…');
    try {
      const r = await od<unknown[]>('/heroes');
      setOd0(`OpenDota работает: героев ${r.length}`);
    } catch (e) {
      setOd0('OpenDota: ' + (e as Error).message);
    }
  };

  return (
    <section className="card">
      <h2>STRATZ</h2>
      <p className="muted small">
        С токеном STRATZ винрейты по рангам (за последнюю неделю), матчапы, синергия и позиции берутся из обычных матчей на выбранных
        рангах — это точнее, чем про-матчи OpenDota. Токен: stratz.com/api (вход через Steam). Он хранится только в этом браузере.
      </p>
      <div className="row gap wrap">
        <input
          id="stratz-token"
          className="grow"
          type="password"
          placeholder={serverToken ? 'Токен сохранён на сервере сайта' : 'Токен STRATZ'}
          value={token}
          onChange={e => onToken(e.target.value)}
        />
        <button className="btn" disabled={(!token && !serverToken) || busy} onClick={check}>
          {busy ? 'Проверяю…' : 'Проверить STRATZ'}
        </button>
        <button className="btn" onClick={checkOd}>
          Проверить OpenDota
        </button>
      </div>
      {serverToken && (
        <p className="good small">Токен STRATZ сохранён на сервере сайта — вводить его не нужно, работает на всех устройствах.</p>
      )}
      {od0 && <p className="small">{od0}</p>}
      {err && <p className="bad small">{err}</p>}
      {result && (
        <>
          <p className="good small">
            STRATZ работает. Лучшие винрейты за последнюю неделю (Divine + Immortal, от 100 матчей), героев в ответе: {result.length}
          </p>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Герой</th>
                  <th>Винрейт</th>
                  <th>Матчей</th>
                </tr>
              </thead>
              <tbody>
                {result.slice(0, 15).map(r => (
                  <tr key={r.heroId}>
                    <td>{a.heroName(r.heroId)}</td>
                    <td className={r.wr >= 0.5 ? 'good' : 'bad'}>{(r.wr * 100).toFixed(1)}%</td>
                    <td>{r.games.toLocaleString('ru-RU')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">Чтобы применить данные STRATZ в рекомендациях, нажмите «Обновить всё» выше.</p>
        </>
      )}
    </section>
  );
}

function TournamentSection() {
  const leagueIds = useStore(s => s.settings.leagueIds);
  const tournaments = useStore(s => s.tournaments);
  const [text, setText] = useState(leagueIds.join(', '));
  const apply = () => {
    const ids = [...new Set(text.split(/[\s,;]+/).map(x => Number(x.replace(/\D/g, ''))).filter(x => x > 0))];
    if (ids.length) setState(st => ({ settings: { ...st.settings, leagueIds: ids } }));
  };
  return (
    <section className="card">
      <h2>Турниры</h2>
      <p className="muted small">
        ID турниров Dota (число из ссылки Dotabuff: /esports/leagues/<b>20255</b>-…). Первый — текущий турнир. Матчи нужны для точек
        побед/поражений и вкладки «Турнир» у команд.
      </p>
      <div className="row gap wrap">
        <input id="league-ids" value={text} onChange={e => setText(e.target.value)} onBlur={apply} />
        <button className="btn" onClick={apply}>
          Сохранить
        </button>
      </div>
      <div className="tbl-wrap">
        <table className="tbl">
          <tbody>
            {leagueIds.map(id => {
              const t = tournaments[id];
              return (
                <tr key={id}>
                  <td>
                    <a href={`https://www.dotabuff.com/esports/leagues/${id}`} target="_blank" rel="noreferrer">
                      {t?.name ?? `Турнир ${id}`}
                    </a>
                  </td>
                  <td className="small">
                    {t ? `${t.matches.length} матчей · ${t.source}` : 'не загружен'}
                    {t && <div className="muted">{ago(t.updatedAt)}</div>}
                  </td>
                  <td>
                    <button className="btn sm" onClick={() => loadTournament(id)}>
                      ⟳
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <TestTeamRow />
    </section>
  );
}

/** Тестовая команда из прошлого сезона — посмотреть прогноз и порядок драфта на реальных матчах */
function TestTeamRow() {
  const test = useStore(s => s.teams.find(t => t.name.includes('(тест')));
  const [busy, setBusy] = useState(false);
  return (
    <div className="row gap wrap test-team-row">
      <span className="small muted">
        {test ? `Тестовая команда: ${test.name}` : 'Тестовая команда из прошлого сезона — чтобы посмотреть, как выглядит прогноз драфта.'}
      </span>
      {!test && (
        <button
          className="btn sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await loadTestTeam();
            setBusy(false);
          }}
        >
          {busy ? 'Загружаю…' : 'Добавить тестовую команду'}
        </button>
      )}
    </div>
  );
}
