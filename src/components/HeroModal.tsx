import { useState } from 'react';
import { Modal } from './Modal';
import { HeroImg, wrClass } from './HeroIcon';
import { Factors } from './Factors';
import { PosMark } from './PosMark';
import { BRACKET_NAMES, fmtInt, pct, signed, type PairInfo } from '../lib/analysis';
import { useDraftContext } from '../lib/hooks';
import { useStore } from '../lib/store';
import { openHero, openPlayer, setUI, useUI } from '../lib/ui';
import { ATTR_NAMES, POSITIONS, type Player, type Pos } from '../lib/types';

export function HeroModal({ id }: { id: number }) {
  const { analyzer: a, us, them, view, ourTeam, enemyTeam } = useDraftContext();
  const players = useStore(s => s.players);
  const tab = useUI(s => s.tab);
  const [lanePos, setLanePos] = useState<Pos | null>(null);
  const vsSource = useStore(s => s.matchups?.source);
  const laneSource = useStore(s => s.lanes?.source);
  const hero = a.hero(id);
  if (!hero) return null;
  const close = () => setUI({ hero: null });
  const m = a.meta(id);
  const stats = a.d.heroStats?.[id];
  // Оценка пика и бана нужна только во время драфта, а не при простом просмотре героя
  const inDraft = tab === 'draft';
  // Для уже выбранного героя оцениваем его на назначенной позиции, без него самого в составе
  const without = (t: typeof us) => {
    const picks = t.picks.filter(h => h !== id);
    return { ...t, picks, open: POSITIONS.filter(p => !picks.some(h => t.pos[h] === p)) };
  };
  const ours = us.picks.includes(id);
  const theirs = them.picks.includes(id);
  const pickScore = ours || !theirs ? a.scorePick(id, without(us), them, ours ? us.pos[id] : undefined) : null;
  const banScore = theirs || !ours ? a.scorePick(id, without(them), us, theirs ? them.pos[id] : undefined, true) : null;

  const pairRow = (other: number, info: PairInfo | null, kind: 'vs' | 'with') => (
    <tr key={other}>
      <td>
        <span className="link" onClick={() => openHero(other)}>
          {a.heroName(other)}
        </span>
      </td>
      <td className={info ? wrClass(info.wr) : ''}>{info ? pct(info.wr) : '—'}</td>
      <td>{info ? fmtInt(info.games) : '—'}</td>
      <td className={info && info.delta >= 0 ? 'good' : 'bad'}>{info ? signed(info.delta * 100) + '%' : '—'}</td>
      <td className="muted small">{kind === 'vs' ? 'против' : 'вместе'}</td>
    </tr>
  );

  const roster = (team: typeof ourTeam) =>
    (team?.playerIds ?? []).map(pid => players[pid]).filter((p): p is Player => !!p);
  const playerRows = [...roster(ourTeam).map(p => ({ p, side: 'Мы' })), ...roster(enemyTeam).map(p => ({ p, side: 'Соперник' }))]
    .filter(x => x.p.heroes?.[id] || x.p.heroes60?.[id]);

  const counters = a.countersTo(id, new Set(), 10);
  const victims = a.d.heroes
    .map(h => ({ id: h.id, info: a.vs(id, h.id) }))
    .filter((x): x is { id: number; info: PairInfo } => !!x.info && x.info.games >= a.minGames('vs', id))
    .sort((x, y) => y.info.delta - x.info.delta)
    .slice(0, 10);
  const allies = a.bestAllies(id, new Set(), 10);
  const lanes = a.laneMatchups(id, lanePos ?? undefined);

  const posRow = a.d.positions?.[id];
  const posTotal = posRow ? posRow.g.reduce((x, y) => x + y, 0) : 0;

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
      <div className="cols-2">
        <div>
          {inDraft && (
            <>
              {pickScore && <Factors score={pickScore} title={ours ? `Выбран «${us.name}»` : `Пик для «${us.name}»`} />}
              {banScore && <Factors score={banScore} title={theirs ? `Выбран «${them.name}»` : `Угроза от «${them.name}» (бан)`} />}
            </>
          )}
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
                <tr>
                  <td>Про-сцена</td>
                  <td>
                    {stats.proPick} пиков / {stats.proBan} банов
                  </td>
                  <td>{stats.proPick ? pct(stats.proWin / stats.proPick) : '—'}</td>
                </tr>
              </tbody>
            </table>
          ) : (
            <p className="muted">Статистика не загружена (вкладка «Данные»).</p>
          )}
          {m && (
            <p className="small muted">
              Выбранные ранги: {pct(m.wr)} в {fmtInt(m.games)} матчах, пикрейт {pct(m.pickRate)}, присутствие на про-сцене{' '}
              {pct(m.proPresence, 0)}.
            </p>
          )}

          <h3>Позиции</h3>
          {posTotal > 0 ? (
          <div className="pos-bars">
            {POSITIONS.map(p => {
              const s = a.posShare(id, p);
              return (
                <div key={p} className="pos-bar">
                  <span>pos {p}</span>
                  <div className="bar">
                    <div style={{ width: `${s.share * 100}%` }} />
                  </div>
                  <span className="small">
                    {pct(s.share, 0)}
                    {` · ${fmtInt(s.games)} игр`}
                    {s.wr != null && ` · ${pct(s.wr)}`}
                  </span>
                </div>
              );
            })}
          </div>
          ) : (
            <p className="small muted">Статистика позиций не загружена.</p>
          )}

          {playerRows.length > 0 && (
            <>
              <h3>Игроки турнира на герое</h3>
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Игрок</th>
                    <th>Всё время</th>
                    <th>60 дней</th>
                  </tr>
                </thead>
                <tbody>
                  {playerRows.map(({ p, side }) => {
                    const all = p.heroes?.[id];
                    const r = p.heroes60?.[id];
                    return (
                      <tr key={p.id + side}>
                        <td>
                          <span className="link" onClick={() => openPlayer(p.id)}>
                            {p.name}
                            <PosMark pos={all?.pos} />
                          </span>{' '}
                          <span className="muted small">{side}</span>
                        </td>
                        <td>{all ? `${all.g} игр · ${pct(all.w / all.g)}` : '—'}</td>
                        <td>{r ? `${r.g} игр · ${pct(r.w / r.g)}` : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          )}
        </div>

        <div>
          {them.picks.length > 0 && (
            <>
              <h3>Против выбранных врагов</h3>
              <table className="tbl">
                <tbody>{them.picks.map(e => pairRow(e, a.vs(id, e), 'vs'))}</tbody>
              </table>
            </>
          )}
          {us.picks.filter(x => x !== id).length > 0 && (
            <>
              <h3>С выбранными союзниками</h3>
              <table className="tbl">
                <tbody>{us.picks.filter(x => x !== id).map(x => pairRow(x, a.with(id, x), 'with'))}</tbody>
              </table>
            </>
          )}
          <h3>Лучшие контрпики против {hero.name}</h3>
          {vsSource && (
            <p className="small muted src-line">
              {vsSource} · в списках пары от {fmtInt(a.minGames('vs', id))} игр
            </p>
          )}
          {counters.length ? (
            <table className="tbl">
              <thead>
                <tr>
                  <th>Герой</th>
                  <th>WR против</th>
                  <th>Игр</th>
                  <th>Δ</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {counters.map(c => (
                  <tr key={c.id} className={view.taken.has(c.id) ? 'taken' : ''}>
                    <td>
                      <span className="link" onClick={() => openHero(c.id)}>
                        {a.heroName(c.id)}
                      </span>
                    </td>
                    <td className={wrClass(c.info.wr)}>{pct(c.info.wr)}</td>
                    <td>{fmtInt(c.info.games)}</td>
                    <td className="good">{signed(c.info.delta * 100)}%</td>
                    <td className="muted small">{view.taken.has(c.id) ? 'занят' : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted small">Нет данных матчапов.</p>
          )}
          {victims.length > 0 && (
            <>
              <h3>{hero.name} силён против</h3>
              <table className="tbl">
                <tbody>{victims.map(v => pairRow(v.id, v.info, 'vs'))}</tbody>
              </table>
            </>
          )}
          {allies.length > 0 && (
            <>
              <h3>Лучшие союзники</h3>
              <table className="tbl">
                <tbody>{allies.map(v => pairRow(v.id, v.info, 'with'))}</tbody>
              </table>
            </>
          )}
          {(lanes.length > 0 || lanePos) && (
            <>
              <h3>Линия: лучшие и худшие матчапы</h3>
              {laneSource && (
                <p className="small muted src-line">
                  {laneSource} · от {lanePos ? 20 : fmtInt(a.minGames('lane', id))} игр
                </p>
              )}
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
              {lanePos && !lanes.length && <p className="small muted">На pos {lanePos} мало игр.</p>}
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Против</th>
                    <th>Линия выиграна</th>
                    {lanes.some(l => l.info.gold != null) && <th>Золото 10:00</th>}
                    <th>Игр</th>
                  </tr>
                </thead>
                <tbody>
                  {[...lanes.slice(0, 6), ...lanes.slice(-6).filter(x => !lanes.slice(0, 6).includes(x))].map(l => (
                    <tr key={l.id}>
                      <td>
                        <span className="link" onClick={() => openHero(l.id)}>
                          {a.heroName(l.id)}
                        </span>
                      </td>
                      <td className={wrClass(l.info.wr)}>{pct(l.info.wr, 0)}</td>
                      {l.info.gold != null && <td className={l.info.gold >= 0 ? 'good' : 'bad'}>{signed(l.info.gold, 0)}</td>}
                      <td>{l.info.games}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
