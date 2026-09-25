import { useGuest } from '../lib/access';
import { useMemo, useState } from 'react';
import { HeroImg, wrClass } from '../components/HeroIcon';
import { useAnalyzer } from '../lib/hooks';
import { useStore } from '../lib/store';
import { openHero } from '../lib/ui';
import { pct } from '../lib/analysis';
import { adjustedWr, leagueTeams, loadTournament, tournamentHeroes, type TourHero } from '../lib/tournament';

type Sort = 'wr' | 'picks' | 'bans' | 'contest';
const MIN_GAMES = [1, 3, 5, 10];

/** Мета турнира: какие герои берут и банят и как они выигрывают — по всем матчам лиги */
export function TournamentPage() {
  const guest = useGuest();
  const a = useAnalyzer();
  const tournaments = useStore(s => s.tournaments);
  const leagueIds = useStore(s => s.settings.leagueIds);
  const withData = leagueIds.filter(id => tournaments[id]?.matches.length);
  const [league, setLeague] = useState<number | null>(null);
  const current = league != null && withData.includes(league) ? league : withData[0] ?? null;
  const [minGames, setMinGames] = useState(3);
  const [sort, setSort] = useState<Sort>('wr');
  const [showAll, setShowAll] = useState(false);

  const t = current != null ? tournaments[current] : undefined;
  const { heroes, matches } = useMemo(() => (t ? tournamentHeroes([t]) : { heroes: [], matches: 0 }), [t]);
  const teamsCount = useMemo(() => (t ? leagueTeams(t).length : 0), [t]);

  const key = (h: TourHero) =>
    sort === 'wr' ? adjustedWr(h.wins, h.picks) : sort === 'picks' ? h.picks : sort === 'bans' ? h.bans : h.picks + h.bans;
  const rows = heroes
    .filter(h => (sort === 'bans' ? h.bans > 0 : h.picks >= minGames))
    .sort((x, y) => key(y) - key(x) || y.picks - x.picks);
  const shown = showAll ? rows : rows.slice(0, 25);

  if (!t) {
    return (
      <section className="card">
        <h2>Турнир</h2>
        <p className="muted">Матчи турнира ещё не загружены.</p>
        {leagueIds[0] != null && (
          <button className="btn primary" onClick={() => loadTournament(leagueIds[0])}>
            ⟳ Загрузить матчи
          </button>
        )}
      </section>
    );
  }

  return (
    <div className="tour-page">
      <section className="card">
        <div className="row between wrap">
          <h2>{t.name ?? `Турнир ${t.leagueId}`}</h2>
          {!guest && (
            <button className="btn sm" onClick={() => loadTournament(t.leagueId)} title="Загрузить новые матчи">
              ⟳ Обновить матчи
            </button>
          )}
        </div>
        {withData.length > 1 && (
          <div className="chips">
            {withData.map(id => (
              <button key={id} className={`chip ${id === current ? 'on' : ''}`} onClick={() => setLeague(id)}>
                {tournaments[id]?.name ?? id}
              </button>
            ))}
          </div>
        )}
        <div className="tour-summary">
          <div>
            <b>{matches}</b> <span className="muted">матчей</span>
          </div>
          <div>
            <b>{teamsCount}</b> <span className="muted">команд</span>
          </div>
          <div>
            <b>{heroes.filter(h => h.picks).length}</b> <span className="muted">героев брали</span>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="row between wrap">
          <h3>Герои турнира</h3>
          <div className="seg">
            {(
              [
                ['wr', 'Винрейт'],
                ['picks', 'Пики'],
                ['bans', 'Баны'],
                ['contest', 'Пик+бан'],
              ] as [Sort, string][]
            ).map(([k, l]) => (
              <button key={k} className={sort === k ? 'on' : ''} onClick={() => setSort(k)}>
                {l}
              </button>
            ))}
          </div>
        </div>
        {sort !== 'bans' && (
          <div className="row gap wrap small">
            <span className="muted">Минимум игр:</span>
            <div className="chips">
              {MIN_GAMES.map(n => (
                <button key={n} className={`chip ${minGames === n ? 'on' : ''}`} onClick={() => setMinGames(n)}>
                  {n}
                </button>
              ))}
            </div>
          </div>
        )}
        {sort === 'wr' && (
          <p className="small muted">
            Порядок — по винрейту с поправкой на малую выборку: к играм героя добавляются 10 игр с 50%, поэтому 1 победа из 1
            игры не поднимается наверх.
          </p>
        )}
        <div className="tbl-wrap">
          <table className="tbl tour-heroes">
            <thead>
              <tr>
                <th>Герой</th>
                <th>Игр</th>
                <th className="nowrap">W–L</th>
                <th>WR</th>
                <th>Баны</th>
                <th>Пик+бан</th>
              </tr>
            </thead>
            <tbody>
              {shown.map(h => {
                const hero = a.hero(h.h);
                return (
                  <tr key={h.h}>
                    <td>
                      <span className="link row gap" onClick={() => openHero(h.h)}>
                        {hero && <HeroImg hero={hero} className="tiny" />}
                        {a.heroName(h.h)}
                      </span>
                    </td>
                    <td>{h.picks}</td>
                    <td className="nowrap">
                      {h.wins}–{h.picks - h.wins}
                    </td>
                    <td className={h.picks ? wrClass(h.wins / h.picks) : ''}>{h.picks ? pct(h.wins / h.picks, 0) : '—'}</td>
                    <td>{h.bans || '—'}</td>
                    <td className="muted">{matches ? pct((h.picks + h.bans) / matches, 0) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {rows.length > 25 && (
          <button className="btn sm" onClick={() => setShowAll(!showAll)}>
            {showAll ? 'Свернуть' : `Все герои (${rows.length})`}
          </button>
        )}
      </section>
    </div>
  );
}
