import { useMemo, useState } from 'react';
import { useStore } from '../lib/store';
import { addLeagueTeam, leagueTeams, loadTournament } from '../lib/tournament';
import { pct } from '../lib/analysis';

/** Список команд турнира с кнопкой «Добавить» — для соперников из своей сетки */
export function LeagueTeams() {
  const tournaments = useStore(s => s.tournaments);
  const leagueIds = useStore(s => s.settings.leagueIds);
  const teams = useStore(s => s.teams);
  const [open, setOpen] = useState(false);
  const [league, setLeague] = useState<number>(leagueIds[0]);
  const [q, setQ] = useState('');
  const t = tournaments[league];
  const list = useMemo(() => (t ? leagueTeams(t) : []), [t]);
  const filtered = list.filter(x => !q.trim() || x.name.toLowerCase().includes(q.trim().toLowerCase()));

  const added = (key: string, id?: number, name?: string) =>
    teams.some(x => (id && x.dotaTeamIds?.includes(id)) || x.name === name || key === `n:${x.name}`);

  return (
    <section className="card">
      <div className="row between wrap clickable" onClick={() => setOpen(!open)}>
        <h3>
          Команды турнира {open ? '▾' : '▸'}
        </h3>
        <span className="muted small">
          {t ? `${t.name ?? league}: ${list.length} команд, ${t.matches.length} матчей` : 'матчи не загружены'}
        </span>
      </div>
      {open && (
        <>
          <div className="row gap wrap">
            {leagueIds.length > 1 && (
              <select value={league} onChange={e => setLeague(Number(e.target.value))}>
                {leagueIds.map(id => (
                  <option key={id} value={id}>
                    {tournaments[id]?.name ?? `Турнир ${id}`}
                  </option>
                ))}
              </select>
            )}
            <input placeholder="Поиск команды" value={q} onChange={e => setQ(e.target.value)} />
            <button className="btn" onClick={() => loadTournament(league)}>
              ⟳ Обновить матчи
            </button>
          </div>
          {!t && <p className="muted small">Нажмите «Обновить матчи», чтобы загрузить турнир.</p>}
          {t && !list.length && <p className="muted small">В матчах турнира нет названий команд.</p>}
          <div className="league-teams">
            {filtered.map(lt => {
              const isAdded = added(lt.key, lt.id, lt.name);
              return (
                <div key={lt.key} className="league-team">
                  <div className="grow">
                    <div className="player-name">{lt.name}</div>
                    <div className="small muted">
                      {lt.matches} матчей · {lt.wins}–{lt.matches - lt.wins} · {pct(lt.wins / lt.matches, 0)}
                    </div>
                  </div>
                  <button className="btn sm" disabled={isAdded} onClick={() => addLeagueTeam(lt)}>
                    {isAdded ? 'Добавлена' : 'Добавить'}
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
