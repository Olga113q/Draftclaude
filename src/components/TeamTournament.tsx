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
  const habits = useMemo(() => draftHabits(list), [list]);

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
  // Позиции игроков в этих матчах (есть, только если STRATZ знает матчи)
  const posBy = new Map<number, number[]>();
  for (const m of list)
    for (const p of m.ours) {
      if (!p.p) continue;
      const e = posBy.get(p.a) ?? [0, 0, 0, 0, 0];
      e[p.p - 1]++;
      posBy.set(p.a, e);
    }
  const mainIdx = (c: number[]) => c.indexOf(Math.max(...c));
  const posRows = [...posBy.entries()].sort((x, y) => mainIdx(x[1]) - mainIdx(y[1]));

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

      {posRows.length > 0 && (
        <>
          <h4>Позиции на турнире</h4>
          <div className="tour-pos">
            {posRows.map(([id, c]) => {
              const multi = c.filter(Boolean).length > 1;
              return (
                <span key={id} className="pos-chip">
                  <span className="link" onClick={() => openPlayer(id)}>
                    {name(id)}
                  </span>{' '}
                  {c.map((g, i) => (g ? `pos ${i + 1}${multi ? ` ×${g}` : ''}` : '')).filter(Boolean).join(', ')}
                </span>
              );
            })}
          </div>
        </>
      )}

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
      <div className="draft-order">
        {rows.map(([label, m]) => {
          const top = [...m.entries()].sort((x, y) => y[1] - x[1]).slice(0, 6);
          if (!top.length) return null;
          return (
            <div key={label} className="do-row">
              <span className="do-label small muted">{label}</span>
              <div className="do-heroes">
                {top.map(([h, n]) => {
                  const hero = a.hero(h);
                  return hero ? (
                    <span key={h} className="do-hero" title={`${hero.name}: ${n} раз`} onClick={() => openHero(h)}>
                      <HeroImg hero={hero} className="tiny" />
                      {n > 1 && <b>×{n}</b>}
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
              <span key={p.a} onClick={() => openHero(p.h)} title={p.p ? `${h.name} · pos ${p.p}` : h.name}>
                <HeroImg hero={h} className="tiny" />
              </span>
            ) : null;
          })}
          <span className="tm-vs muted">vs</span>
          {m.theirs.map(p => {
            const h = a.hero(p.h);
            return h ? (
              <span key={p.a} onClick={() => openHero(p.h)} title={p.p ? `${h.name} · pos ${p.p}` : h.name} className="theirs">
                <HeroImg hero={h} className="tiny" />
              </span>
            ) : null;
          })}
        </div>
      </div>
    </div>
  );
}
