import { useState } from 'react';
import { HeroImg, ratingClass, wrClass } from './HeroIcon';
import { Factors } from './Factors';
import { LANE_OPPONENTS, fmtInt, pct } from '../lib/analysis';
import type { Analyzer } from '../lib/analysis';
import { openHero } from '../lib/ui';
import type { Player, Pos, Score } from '../lib/types';
import { useStore } from '../lib/store';
import { playerTournamentHeroes } from '../lib/signature';

/** Союзник по линии: 1↔5, 3↔4, мид один */
const LANE_ALLY: Record<Pos, Pos[]> = { 1: [5], 5: [1], 3: [4], 4: [3], 2: [] };

interface Props {
  a: Analyzer;
  scores: Score[];
  actionLabel?: string;
  onAction?: (s: Score) => void;
  empty?: string;
  /** Союзники и враги героя (для наших пиков — наши и их; для банов — наоборот) */
  allies: number[];
  enemies: number[];
  allyPos: Record<number, Pos>;
  enemyPos: Record<number, Pos>;
  /** Игроки, для которых подбираем героя (ник и статистика на герое) */
  playersFor?: (s: Score) => Player[];
  /** Все игроки этой команды — по галочке показать их игры на герое */
  teamPlayers?: Player[];
}

const dCls = (d: number) => (d >= 0.005 ? 'good' : d <= -0.005 ? 'bad' : 'muted');
const dTxt = (d: number) => `${d >= 0 ? '+' : ''}${(d * 100).toFixed(1)}`;

/** Мини-иконка героя с процентом под ней */
function Mini({ a, id, value, cls, title }: { a: Analyzer; id: number; value: string; cls: string; title: string }) {
  const h = a.hero(id);
  if (!h) return null;
  return (
    <span className="mini" title={title}>
      <HeroImg hero={h} className="mini-img" />
      <b className={cls}>{value}</b>
    </span>
  );
}

export function RecList({ a, scores, actionLabel, onAction, empty, allies, enemies, allyPos, enemyPos, playersFor, teamPlayers }: Props) {
  const [open, setOpen] = useState<number | null>(null);
  scores = scores.filter(s => s.factors.length > 0);
  if (!scores.length) return <p className="muted small">{empty ?? 'Нет рекомендаций'}</p>;
  return (
    <ol className="rec-list">
      {scores.map((s, i) => {
        const h = a.hero(s.heroId);
        if (!h) return null;
        const id = h.id;
        const expanded = open === id;
        const meta = a.meta(id);
        const vs = enemies.map(e => ({ e, v: a.vs(id, e) }));
        const withA = allies.filter(x => x !== id).map(x => ({ x, v: a.with(id, x) }));
        // Винрейт против всех выбранных врагов (среднее по парам)
        const vsKnown = vs.filter(x => x.v);
        const vsAll = vsKnown.length ? vsKnown.reduce((t, x) => t + x.v!.wr, 0) / vsKnown.length : null;
        const pos = s.pos;
        return (
          <li key={id} className={expanded ? 'expanded' : ''}>
            <div className="rec-row" onClick={() => setOpen(expanded ? null : id)}>
              <span className="rec-n">{i + 1}</span>
              <HeroImg hero={h} className="rec-img" />
              <div className="rec-main">
                <div className="rec-name">
                  {h.name} {pos && <span className="muted small">pos {pos}</span>}
                </div>
                <div className="rec-ff">
                  <span className="ff-side">
                    {!expanded &&
                      withA.map(({ x, v }) => (
                        <Mini key={x} a={a} id={x} value={v ? dTxt(v.delta) : '—'} cls={v ? dCls(v.delta) : 'muted'}
                          title={v ? `С ${a.heroName(x)}: ${pct(v.wr)} в ${fmtInt(v.games)} играх` : a.heroName(x)} />
                      ))}
                  </span>
                  <span className="ff-mid">
                    {meta && <span className="muted">WR {pct(meta.wr, 1)}</span>}
                    {vsAll != null && <b className={wrClass(vsAll)}>{pct(vsAll, 1)}</b>}
                  </span>
                  <span className="ff-side right">
                    {!expanded &&
                      vs.map(({ e, v }) => (
                        <Mini key={e} a={a} id={e} value={v ? dTxt(v.delta) : '—'} cls={v ? dCls(v.delta) : 'muted'}
                          title={v ? `Против ${a.heroName(e)}: ${pct(v.wr)} в ${fmtInt(v.games)} играх` : a.heroName(e)} />
                      ))}
                  </span>
                </div>
              </div>
              <div className="rec-nums">
                <span className={`pill ${ratingClass(s.rating)}`}>{s.rating}</span>
              </div>
            </div>
            {expanded && (
              <RecDetail
                a={a}
                s={s}
                allies={allies}
                enemies={enemies}
                allyPos={allyPos}
                enemyPos={enemyPos}
                players={playersFor?.(s) ?? []}
                teamPlayers={teamPlayers ?? []}
                actionLabel={actionLabel}
                onAction={onAction}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}


interface DetailProps {
  a: Analyzer;
  s: Score;
  allies: number[];
  enemies: number[];
  allyPos: Record<number, Pos>;
  enemyPos: Record<number, Pos>;
  players: Player[];
  teamPlayers: Player[];
  actionLabel?: string;
  onAction?: (s: Score) => void;
}

/** Подробности героя: враги, союзники, линия, игроки команды на этом герое */
export function RecDetail({ a, s, allies, enemies, allyPos, enemyPos, players, teamPlayers, actionLabel, onAction }: DetailProps) {
  const tournaments = useStore(st => st.tournaments);
  const [full, setFull] = useState(false);
  const [others, setOthers] = useState(false);
  const id = s.heroId;
  const h = a.hero(id);
  if (!h) return null;
  const meta = a.meta(id);
  const pos = s.pos;
  const vsKnown = enemies.map(e => ({ e, v: a.vs(id, e) })).filter(x => x.v);
  const vsAll = vsKnown.length ? vsKnown.reduce((t, x) => t + x.v!.wr, 0) / vsKnown.length : null;
  const withA = allies.filter(x => x !== id).map(x => ({ x, v: a.with(id, x) })).filter(x => x.v);
  const laneEnemies = pos ? enemies.filter(e => enemyPos[e] && LANE_OPPONENTS[pos].includes(enemyPos[e])) : [];
  const laneAllies = pos ? allies.filter(x => x !== id && allyPos[x] && LANE_ALLY[pos].includes(allyPos[x])) : [];
  const rest = teamPlayers.filter(p => !players.some(x => x.id === p.id));

  const playerBadge = (pl: Player) => {
    const parts: [string, { g: number; w: number } | undefined][] = [
      ['всё время', pl.heroes?.[id]],
      ['60 дней', pl.heroes60?.[id]],
      ['турнир', playerTournamentHeroes(pl.id, tournaments).get(id)],
    ];
    const known = parts.filter(([, x]) => x && x.g > 0);
    return (
      <>
        <b className="rd-nick">{pl.name}</b>
        {known.length ? (
          known.map(([label, x]) => (
            <span key={label}>
              {label} {x!.g} · <b className={wrClass(x!.w / x!.g)}>{pct(x!.w / x!.g, 0)}</b>
            </span>
          ))
        ) : (
          <span className="muted">игр нет</span>
        )}
      </>
    );
  };

  return (
    <div className="rec-detail">
      <div className="rd-grid">
        {meta && (
          <div>
            <span className="muted">Винрейт героя</span> <b className={wrClass(meta.wr)}>{pct(meta.wr, 1)}</b>
          </div>
        )}
        {vsAll != null && (
          <div>
            <span className="muted">Против всех врагов</span> <b className={wrClass(vsAll)}>{pct(vsAll, 1)}</b>
          </div>
        )}
      </div>
      {vsKnown.length > 0 && (
        <div className="rd-line">
          <span className="rd-label">Враги</span>
          {vsKnown.map(({ e, v }) => (
            <Mini key={e} a={a} id={e} value={`${dTxt(v!.delta)}%`} cls={dCls(v!.delta)} title={`${pct(v!.wr)} в ${fmtInt(v!.games)} играх`} />
          ))}
        </div>
      )}
      {withA.length > 0 && (
        <div className="rd-line">
          <span className="rd-label">Союзники</span>
          {withA.map(({ x, v }) => (
            <Mini key={x} a={a} id={x} value={`${dTxt(v!.delta)}%`} cls={dCls(v!.delta)} title={`Вместе ${pct(v!.wr)} в ${fmtInt(v!.games)} играх`} />
          ))}
        </div>
      )}
      {pos && (
        <div className="rd-line">
          <span className="rd-label">Линия</span>
          {laneEnemies.map(e => {
            const l = a.lane(id, e, pos);
            return l ? (
              <Mini key={e} a={a} id={e} value={`${dTxt(l.wr - 0.5)}%`} cls={dCls(l.wr - 0.5)}
                title={`Линия против ${a.heroName(e)}: выиграна в ${pct(l.wr, 0)} из ${fmtInt(l.games)} игр`} />
            ) : (
              <Mini key={e} a={a} id={e} value="нет данных" cls="muted" title="Нет статистики линии для этой пары" />
            );
          })}
          {!laneEnemies.length && (
            <span className="small muted">
              соперников на линии пока нет ({pos === 2 ? 'мид' : LANE_OPPONENTS[pos].map(p => `pos ${p}`).join(', ')})
            </span>
          )}
          {laneAllies.map(x => {
            const v = a.with(id, x);
            return v ? (
              <span key={x} className="rd-with">
                <span className="muted">с</span>
                <Mini a={a} id={x} value={`${dTxt(v.delta)}%`} cls={dCls(v.delta)} title={`Вместе с ${a.heroName(x)}: ${pct(v.wr)} в ${fmtInt(v.games)} играх`} />
              </span>
            ) : null;
          })}
        </div>
      )}
      {players.map((pl, i) => (
        <div key={pl.id} className="rd-player">
          {playerBadge(pl)}
          {i === players.length - 1 && rest.length > 0 && (
            <button className="rd-more" title="Остальные игроки команды на этом герое" onClick={() => setOthers(!others)}>
              {others ? '▴' : '▾'}
            </button>
          )}
        </div>
      ))}
      {!players.length && rest.length > 0 && (
        <button className="btn sm" onClick={() => setOthers(!others)}>
          {others ? 'Скрыть игроков' : 'Игроки команды на герое ▾'}
        </button>
      )}
      {others &&
        rest.map(pl => (
          <div key={pl.id} className="rd-player other">
            {playerBadge(pl)}
          </div>
        ))}
      <div className="row gap wrap">
        {onAction && actionLabel && (
          <button className="btn primary" onClick={() => onAction(s)}>
            {actionLabel} {h.name}
          </button>
        )}
        <button className="btn" onClick={() => openHero(id)}>
          Подробнее
        </button>
        <button className="btn sm" onClick={() => setFull(!full)}>
          {full ? 'Скрыть факторы' : 'Все факторы'}
        </button>
      </div>
      {full && <Factors score={s} />}
    </div>
  );
}
