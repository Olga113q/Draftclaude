import { useMemo, useState } from 'react';
import { HeroImg, wrClass } from './HeroIcon';
import { useAnalyzer } from '../lib/hooks';
import { useStore } from '../lib/store';
import { openHero, openPlayer } from '../lib/ui';
import { pct } from '../lib/analysis';
import { draftHabits, teamHeroStats, teamMatches, type DraftHabits, type TeamMatch } from '../lib/tournament';
import type { Team } from '../lib/types';

function useTeamMatches(team: Team | undefined, leagueIds?: number[]) {
  const tournaments = useStore(s => s.tournaments);
  const teams = useStore(s => s.teams);
  return useMemo(() => (team ? teamMatches(team, tournaments, leagueIds, teams) : []), [team, tournaments, leagueIds, teams]);
}

const fmtDate = (ts: number) => new Date(ts * 1000).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });

/** Зелёные и красные точки: последние матчи команды на турнирах (новые слева) */
export function TeamDots({ team, max = 10 }: { team?: Team; max?: number }) {
  const list = useTeamMatches(team);
  if (!list.length) return null;
  const shown = list.slice(0, max);
  const w = list.filter(m => m.won).length;
  return (
    <span className="dots" title={`На турнирах: ${w}–${list.length - w}`} onClick={e => e.stopPropagation()}>
      {shown.map(m => (
        <span
          key={m.match.id}
          className={`dot ${m.won ? 'w' : 'l'}`}
          title={`${fmtDate(m.match.start)} · ${m.won ? 'победа' : 'поражение'} против ${m.opponent}`}
        />
      ))}
      <span className="dots-sum">
        {w}–{list.length - w}
      </span>
    </span>
  );
}

/** Вкладка «Турнир» в профиле команды */
export function TeamTournament({ team }: { team: Team }) {
  const a = useAnalyzer();
  const tournaments = useStore(s => s.tournaments);
  const players = useStore(s => s.players);
  const all = useTeamMatches(team);
  const leagues = useMemo(() => [...new Set(all.map(m => m.leagueId))], [all]);
  const [league, setLeague] = useState<number | 'all'>('all');
  const [showAllHeroes, setShowAllHeroes] = useState(false);
  const [showAllMatches, setShowAllMatches] = useState(false);

  const list = league === 'all' ? all : all.filter(m => m.leagueId === league);
  const heroes = useMemo(() => teamHeroStats(list), [list]);
  // Позиция игрока: указанная в составе или самая частая по STRATZ
  const posOf = (acc: number) => {
    const pl = players[acc];
    if (pl?.mainPos) return pl.mainPos;
    const best = Object.entries(pl?.posStats ?? {}).sort((x, y) => y[1]!.w + y[1]!.l - (x[1]!.w + x[1]!.l))[0];
    return best ? Number(best[0]) : undefined;
  };
  const habits = useMemo(() => draftHabits(list, posOf), [list, players]);

  if (!Object.keys(tournaments).length) {
    return <p className="muted small">Матчи турниров ещё не загружены (вкладка «Данные» → «Турниры»).</p>;
  }
  if (!all.length) {
    return (
      <p className="muted small">
        Матчей этой команды на турнирах не найдено. Матч засчитывается команде, если за одну сторону играли минимум трое из её состава.
      </p>
    );
  }

  const wins = list.filter(m => m.won).length;
  const name = (id: number) => players[id]?.name ?? `#${id}`;

  return (
    <div className="team-tour">
      {leagues.length > 1 && (
        <div className="chips">
          <button className={`chip ${league === 'all' ? 'on' : ''}`} onClick={() => setLeague('all')}>
            Все турниры
          </button>
          {leagues.map(id => (
            <button key={id} className={`chip ${league === id ? 'on' : ''}`} onClick={() => setLeague(id)}>
              {tournaments[id]?.name ?? id}
            </button>
          ))}
        </div>
      )}

      <div className="tour-summary">
        <div>
          <b>{list.length}</b> <span className="muted">матчей</span>
        </div>
        <div>
          <b className="good">{wins}</b>–<b className="bad">{list.length - wins}</b>
        </div>
        <div className={wrClass(wins / list.length)}>
          <b>{pct(wins / list.length, 0)}</b> <span className="muted">побед</span>
        </div>
        <div>
          <b>{heroes.length}</b> <span className="muted">героев</span>
        </div>
      </div>

      <h4>Герои на турнире</h4>
      <div className="tbl-wrap">
        <table className="tbl tour-heroes">
          <tbody>
            {(showAllHeroes ? heroes : heroes.slice(0, 8)).map(s => {
              const h = a.hero(s.h);
              const who = [...s.by.entries()].sort((x, y) => y[1] - x[1]);
              return (
                <tr key={s.h}>
                  <td>
                    <span className="link row gap" onClick={() => openHero(s.h)}>
                      {h && <HeroImg hero={h} className="tiny" />}
                      {a.heroName(s.h)}
                    </span>
                  </td>
                  <td className="nowrap">
                    {s.wins}–{s.games - s.wins}
                  </td>
                  <td className={wrClass(s.wins / s.games)}>{pct(s.wins / s.games, 0)}</td>
                  <td className="small muted">
                    {who.map(([id, g], i) => (
                      <span key={id}>
                        {i > 0 && ', '}
                        <span className="link" onClick={() => openPlayer(id)}>
                          {name(id)}
                        </span>
                        {who.length > 1 && ` ×${g}`}
                      </span>
                    ))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {heroes.length > 8 && (
        <button className="btn sm" onClick={() => setShowAllHeroes(!showAllHeroes)}>
          {showAllHeroes ? 'Свернуть' : `Все герои (${heroes.length})`}
        </button>
      )}

      {habits.matches >= 2 && <DraftOrder habits={habits} />}

      <h4>Матчи</h4>
      <div className="tour-matches">
        {(showAllMatches ? list : list.slice(0, 6)).map(m => (
          <MatchRow key={m.match.id} m={m} />
        ))}
      </div>
      {list.length > 6 && (
        <button className="btn sm" onClick={() => setShowAllMatches(!showAllMatches)}>
          {showAllMatches ? 'Свернуть' : `Все матчи (${list.length})`}
        </button>
      )}
    </div>
  );
}

/** Что команда берёт и банит в начале и в конце драфта */
function DraftOrder({ habits }: { habits: DraftHabits }) {
  const a = useAnalyzer();
  const rows: [string, Map<number, number>][] = [
    ['Баны до пиков', habits.banEarly],
    ['1-й пик', habits.early],
    ['2–4-й пики', habits.mid],
    ['Последний пик', habits.last],
    ['Поздние баны', habits.banLate],
  ];
  return (
    <>
      <h4>
        Порядок драфта{' '}
        <span className="muted small">
          {habits.matches} матчей · первый пик: {habits.firstPick} из {habits.matches}
        </span>
      </h4>
      <PickPositions habits={habits} />
      <div className="draft-order">
        {rows.map(([label, m]) => {
          const top = [...m.entries()].sort((x, y) => y[1] - x[1]).slice(0, 8);
          if (!top.length) return null;
          return (
            <div key={label} className="do-row">
              <div className="do-label">{label}</div>
              <div className="do-heroes">
                {top.map(([h, n]) => {
                  const hero = a.hero(h);
                  return hero ? (
                    <span key={h} className="do-hero" title={`${hero.name}: ${n} раз`} onClick={() => openHero(h)}>
                      <HeroImg hero={hero} className="tiny" />
                      <b>{n > 1 ? `×${n}` : ''}</b>
                    </span>
                  ) : null;
                })}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

/** Какую позицию команда берёт на каждом своём пике — отдельно при первом и втором пике */
function PickPositions({ habits }: { habits: DraftHabits }) {
  const blocks = ([0, 1] as const).filter(i => habits.pickPosMatches[i] > 0);
  if (!blocks.length) return null;
  return (
    <div className="pick-pos">
      {blocks.map(i => (
        <div key={i} className="pp-block">
          <div className="pp-title">
            {i === 0 ? 'Когда первый пик у них' : 'Когда второй пик'} <span className="muted">· {habits.pickPosMatches[i]} матчей</span>
          </div>
          <div className="pp-row">
            {habits.pickPos[i].map((m, k) => {
              const total = [...m.values()].reduce((x, y) => x + y, 0);
              const opts = [...m.entries()].sort((x, y) => y[1] - x[1]).slice(0, 3);
              return (
                <div key={k} className="pp-cell">
                  <div className="pp-opts">
                    {total ? (
                      [...opts].reverse().map(([pos, n], j) => (
                        <div key={pos} className={j === opts.length - 1 ? 'pp-main' : 'pp-alt'}>
                          {pos} <span>{Math.round((n / total) * 100)}%</span>
                        </div>
                      ))
                    ) : (
                      <div className="pp-alt">—</div>
                    )}
                  </div>
                  <div className="pp-label">{k + 1} пик</div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

function MatchRow({ m }: { m: TeamMatch }) {
  const a = useAnalyzer();
  return (
    <div className="tour-match">
      <span className={`res ${m.won ? 'w' : 'l'}`}>{m.won ? 'W' : 'L'}</span>
      <div className="tm-main">
        <div className="tm-top">
          <span className="tm-opp">vs {m.opponent}</span>
          <span className="muted small">
            {fmtDate(m.match.start)} · {m.radiant ? 'Radiant' : 'Dire'}
          </span>
          <a className="small" href={`https://www.dotabuff.com/matches/${m.match.id}`} target="_blank" rel="noreferrer">
            матч
          </a>
        </div>
        <div className="tm-heroes">
          {m.ours.map(p => {
            const h = a.hero(p.h);
            return h ? (
              <span key={p.a} onClick={() => openHero(p.h)} title={h.name}>
                <HeroImg hero={h} className="tiny" />
              </span>
            ) : null;
          })}
          <span className="tm-vs muted">vs</span>
          {m.theirs.map(p => {
            const h = a.hero(p.h);
            return h ? (
              <span key={p.a} onClick={() => openHero(p.h)} title={h.name} className="theirs">
                <HeroImg hero={h} className="tiny" />
              </span>
            ) : null;
          })}
        </div>
      </div>
    </div>
  );
}
