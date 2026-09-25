import { useMemo, useState } from 'react';
import { Modal } from './Modal';
import { HeroImg, wrClass } from './HeroIcon';
import { PosMark } from './PosMark';
import { FriendsFoes, ScoreChips, StatPills, TileRow, type TileItem } from './HeroBits';
import { BRACKET_NAMES, fmtInt, pct, signed, type LaneInfo, type PairInfo } from '../lib/analysis';
import { useDraftContext } from '../lib/hooks';
import { useStore } from '../lib/store';
import { openPlayer, setUI, useUI } from '../lib/ui';
import { teamHeroStats, teamMatches, tournamentHeroes } from '../lib/tournament';
import { ATTR_NAMES, POSITIONS, type Player, type Pos, type Team } from '../lib/types';

export function HeroModal({ id }: { id: number }) {
  const { analyzer: a, us, them, ourTeam, enemyTeam, ourPositions, enemyPositions } = useDraftContext();
  const tab = useUI(s => s.tab);
  const tournaments = useStore(s => s.tournaments);
  const leagueIds = useStore(s => s.settings.leagueIds);
  const teams = useStore(s => s.teams);
  const players = useStore(s => s.players);
  const vsSource = useStore(s => s.matchups?.source);
  const laneSource = useStore(s => s.lanes?.source);
  const [lanePos, setLanePos] = useState<Pos | null>(null);

  // Герой на текущем турнире и у команд драфта
  const tour = useMemo(() => {
    const t = tournaments[leagueIds[0]];
    return t ? tournamentHeroes([t]).heroes.find(h => h.h === id) : undefined;
  }, [tournaments, leagueIds, id]);
  const teamStat = (team?: Team) => (team ? teamHeroStats(teamMatches(team, tournaments, undefined, teams)).find(h => h.h === id) : undefined);

  const hero = a.hero(id);
  if (!hero) return null;
  const close = () => setUI({ hero: null });
  const m = a.meta(id);
  const stats = a.d.heroStats?.[id];
  // Оценка пика/бана, союзники и враги — только во время драфта
  const inDraft = tab === 'draft';

  // Для уже выбранного героя оцениваем его на назначенной позиции, без него самого в составе
  const without = (t: typeof us) => {
    const picks = t.picks.filter(h => h !== id);
    return { ...t, picks, open: POSITIONS.filter(p => !picks.some(h => t.pos[h] === p)) };
  };
  const ours = us.picks.includes(id);
  const theirs = them.picks.includes(id);
  // Одна оценка: у соперника — насколько он опасен, иначе — пик для нас
  const score = inDraft
    ? theirs
      ? a.scorePick(id, without(them), us, them.pos[id], true)
      : a.scorePick(id, without(us), them, ours ? us.pos[id] : undefined)
    : null;

  const pills: { label: string; value: string; wr?: number; title?: string }[] = [];
  if (m) pills.push({ label: 'WR патч', value: pct(m.wr, 1), wr: m.wr, title: `${fmtInt(m.games)} матчей на выбранных рангах, пикрейт ${pct(m.pickRate)}` });
  if (tour?.picks) pills.push({ label: 'Турнир', value: `${tour.wins}–${tour.picks - tour.wins}`, wr: tour.wins / tour.picks, title: `${pct(tour.wins / tour.picks, 0)} побед, банов ${tour.bans}` });
  else if (tour?.bans) pills.push({ label: 'Турнир', value: `банов ${tour.bans}` });
  if (inDraft) {
    for (const team of [enemyTeam, ourTeam]) {
      const s = teamStat(team);
      if (s) pills.push({ label: team!.name, value: `${s.games} игр · ${pct(s.wins / s.games, 0)}`, wr: s.wins / s.games, title: 'На турнире' });
    }
  }

  // Игроки матча на герое (только в драфте)
  const lineupPlayers = (lineup: Partial<Record<Pos, Player>>, team?: Team) => {
    const list = Object.values(lineup).filter((p): p is Player => !!p);
    return list.length ? list : (team?.playerIds ?? []).map(pid => players[pid]).filter((p): p is Player => !!p);
  };
  const matchPlayers = inDraft
    ? [...lineupPlayers(us.lineup, ourTeam), ...lineupPlayers(them.lineup, enemyTeam)].filter(p => p.heroes?.[id])
    : [];

  const pairItem = (x: { id: number; info: PairInfo }, kind: 'vs' | 'with' | 'counter'): TileItem => ({
    id: x.id,
    value: `${signed(x.info.delta * 100)}%`,
    cls: kind === 'counter' ? 'bad' : 'good',
    title: `${a.heroName(x.id)}: ${pct(x.info.wr)} в ${fmtInt(x.info.games)} играх`,
  });
  const counters = a.countersTo(id, new Set(), 10).map(c => pairItem(c, 'counter'));
  const victims = a.d.heroes
    .map(h => ({ id: h.id, info: a.vs(id, h.id) }))
    .filter((x): x is { id: number; info: PairInfo } => !!x.info && x.info.games >= a.minGames('vs', id))
    .sort((x, y) => y.info.delta - x.info.delta)
    .slice(0, 10)
    .map(v => pairItem(v, 'vs'));
  const allies = a.bestAllies(id, new Set(), 10).map(v => pairItem(v, 'with'));

  const lanes = a.laneMatchups(id, lanePos ?? undefined);
  const laneItem = (l: { id: number; info: LaneInfo }): TileItem => ({
    id: l.id,
    value: pct(l.info.wr, 0),
    cls: wrClass(l.info.wr),
    title: `${a.heroName(l.id)}: линия выиграна в ${pct(l.info.wr, 0)} из ${fmtInt(l.info.games)} игр`,
  });
  const laneBest = lanes.slice(0, 8).filter(l => l.info.wr >= 0.5).map(laneItem);
  const laneWorst = lanes.slice(-8).reverse().filter(l => l.info.wr < 0.5).map(laneItem);

  return (
    <Modal
      wide
      onClose={close}
      title={
        <div className="hero-head">
          <HeroImg hero={hero} className="hero-head-img" />
          <div>
            <div className="hero-head-name">{hero.name}</div>
            <div className="muted small">
              {ATTR_NAMES[hero.attr]} · {hero.attack} · {hero.roles.join(', ')}
            </div>
          </div>
        </div>
      }
    >
      <StatPills items={pills} />
      {inDraft && (ours || theirs) && (() => {
        // Уже выбранный герой: где он скорее всего играет в этой команде
        const g = (theirs ? enemyPositions : ourPositions).guess(id);
        const cur = (theirs ? them : us).pos[id];
        return (
          <div className="likely-pos" title={'Откуда:\n' + g.why.join('\n')}>
            <span className="muted small">Вероятная позиция{cur ? ` (сейчас pos ${cur})` : ''}:</span>
            {g.list.map(x => (
              <span key={x.pos} className={`lp ${x.pos === cur ? 'cur' : ''}`}>
                <b>{x.pos}</b> {Math.round(x.share * 100)}%
              </span>
            ))}
            <span className="muted small lp-why">{g.why[0]}</span>
          </div>
        );
      })()}
      <div className="cols-2">
        <div>
          {score && <ScoreChips score={score} title={theirs ? `Сила у «${them.name}»` : `Пик для «${us.name}»`} />}
          {inDraft && <FriendsFoes a={a} id={id} allies={theirs ? them.picks : us.picks} enemies={theirs ? us.picks : them.picks} />}
          {matchPlayers.length > 0 && (
            <>
              <h3>Игроки матча на герое</h3>
              <div className="match-players">
                {matchPlayers.map(p => {
                  const all = p.heroes![id];
                  return (
                    <span key={p.id} className="mp" onClick={() => openPlayer(p.id)}>
                      <span className="link">{p.name}</span>
                      <PosMark pos={all.pos} /> <span className="muted">{all.g} игр</span>{' '}
                      <b className={wrClass(all.w / all.g)}>{pct(all.w / all.g, 0)}</b>
                    </span>
                  );
                })}
              </div>
            </>
          )}

          {!inDraft && (
            <>
              <h3>Мета по рангам</h3>
              {stats ? (
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Ранг</th>
                      <th>Матчи</th>
                      <th>Винрейт</th>
                    </tr>
                  </thead>
                  <tbody>
                    {BRACKET_NAMES.map((b, i) => (
                      <tr key={b} className={a.d.brackets.includes(i + 1) ? 'hl' : ''}>
                        <td>{b}</td>
                        <td>{fmtInt(stats.pick[i])}</td>
                        <td className={wrClass(stats.pick[i] ? stats.win[i] / stats.pick[i] : 0.5)}>
                          {stats.pick[i] ? pct(stats.win[i] / stats.pick[i]) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="muted">Статистика не загружена (вкладка «Данные»).</p>
              )}
            </>
          )}

          <h3>Линия</h3>
          {laneSource && <p className="small muted src-line">{laneSource}</p>}
          {a.hasLanePositions() && (
            <div className="chips lane-pos">
              <button className={`chip ${lanePos == null ? 'on' : ''}`} onClick={() => setLanePos(null)}>
                Все
              </button>
              {POSITIONS.map(p => (
                <button key={p} className={`chip ${lanePos === p ? 'on' : ''}`} onClick={() => setLanePos(p)}>
                  pos {p}
                </button>
              ))}
            </div>
          )}
          {laneBest.length || laneWorst.length ? (
            <>
              <TileRow a={a} label="Выигрывает" items={laneBest} />
              <TileRow a={a} label="Проигрывает" items={laneWorst} />
            </>
          ) : (
            <p className="small muted">{lanePos ? `На pos ${lanePos} мало игр.` : 'Нет данных линий.'}</p>
          )}
        </div>

        <div>
          {vsSource && <p className="small muted src-line">{vsSource}</p>}
          <TileRow a={a} label="Его контрят" items={counters} empty="нет данных" />
          <TileRow a={a} label="Силён против" items={victims} />
          <TileRow a={a} label="Союзники" items={allies} />
        </div>
      </div>
    </Modal>
  );
}
