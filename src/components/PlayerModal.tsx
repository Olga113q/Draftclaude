import { heroMatches } from '../lib/heroSearch';
import { useGuest } from '../lib/access';
import { useMemo, useState } from 'react';
import { playerTournamentHeroes } from '../lib/signature';
import { Modal } from './Modal';
import { HeroImg, wrClass } from './HeroIcon';
import { PosMark } from './PosMark';
import { pct, rankName } from '../lib/analysis';
import { useAnalyzer } from '../lib/hooks';
import { refreshPlayers, savePlayer, steam64 } from '../lib/loaders';
import { getState, useStore } from '../lib/store';
import { openHero, setUI } from '../lib/ui';
import { POSITIONS, POS_NAMES, type Pos, type WL } from '../lib/types';

const LANE_ROLE_NAMES: Record<number, string> = { 1: 'Лёгкая линия', 2: 'Мид', 3: 'Сложная линия', 4: 'Лес' };

export function PlayerModal({ id }: { id: number }) {
  const p = useStore(s => s.players[id]);
  const guest = useGuest();
  const teams = useStore(s => s.teams);
  const a = useAnalyzer();
  const tournaments = useStore(s => s.tournaments);
  const [period, setPeriod] = useState<'all' | '60' | 'tour'>('all');
  const tourHeroes = useMemo(() => playerTournamentHeroes(id, tournaments), [id, tournaments]);
  const [sort, setSort] = useState<'g' | 'wr' | 'last'>('g');
  const [q, setQ] = useState('');
  const [showAll, setShowAll] = useState(false);
  const close = () => setUI({ player: null });
  if (!p) return null;
  const set = (patch: Partial<typeof p>) => savePlayer({ ...getState().players[id], ...patch });

  const wlText = (wl?: WL) => {
    if (!wl) return '—';
    const g = wl.w + wl.l;
    return g ? `${g} матчей · ${wl.w}–${wl.l} · ${pct(wl.w / g)}` : '0 матчей';
  };

  const tour = period === 'tour';
  const src = tour
    ? (Object.fromEntries(tourHeroes) as Record<number, { g: number; w: number; last?: number }>)
    : period === 'all' ? p.heroes : p.heroes60;
  const sortBy = tour && sort === 'last' ? 'g' : sort;
  const rows = Object.entries(src ?? {})
    .map(([hid, h]) => ({ id: Number(hid), ...h }))
    .sort((x, y) =>
      sortBy === 'g' ? y.g - x.g : sortBy === 'wr' ? y.w / y.g - x.w / x.g || y.g - x.g : (y.last ?? 0) - (x.last ?? 0),
    );
  // По умолчанию топ-30; поиск ищет по всем героям
  const needle = q.trim().toLowerCase();
  const shown = needle
    ? rows.filter(r => {
        const h = a.hero(r.id);
        return h ? heroMatches(h, needle) : false;
      })
    : showAll
      ? rows
      : rows.slice(0, 30);
  const sig = a.signatureHeroes(p, 10);
  const inTeams = teams.filter(t => t.playerIds.includes(id));
  // Линии OpenDota: 0 — неизвестно, такие матчи не показываем
  const lanes = Object.entries(p.laneRoles ?? {}).filter(([k, v]) => Number(k) > 0 && v.w + v.l > 0);
  const laneTotal = lanes.reduce((s, [, x]) => s + x.w + x.l, 0);
  const posRows = POSITIONS.filter(x => p.posStats?.[x]).map(x => ({ pos: x, wl: p.posStats![x]! }));
  const posTotal = posRows.reduce((s, r) => s + r.wl.w + r.wl.l, 0);

  return (
    <Modal
      wide
      onClose={close}
      title={
        <div className="hero-head">
          {p.avatar ? <img src={p.avatar} className="avatar lg" alt="" /> : <div className="avatar lg av-empty">{p.name[0]}</div>}
          <div>
            <div className="hero-head-name">{p.name}</div>
            <div className="muted small">
              {rankName(p.rankTier, p.leaderboard)} · {inTeams.map(t => t.name).join(', ') || 'без команды'}
            </div>
          </div>
        </div>
      }
    >
      <div className="cols-2">
        <div>
          {p.id > 0 && (
            <div className="links">
              <a href={p.profileUrl ?? `https://steamcommunity.com/profiles/${steam64(p.id)}`} target="_blank" rel="noreferrer">
                Steam
              </a>
              <a href={`https://www.opendota.com/players/${p.id}`} target="_blank" rel="noreferrer">
                OpenDota
              </a>
              <a href={`https://www.dotabuff.com/players/${p.id}`} target="_blank" rel="noreferrer">
                Dotabuff
              </a>
              <a href={`https://stratz.com/players/${p.id}`} target="_blank" rel="noreferrer">
                Stratz
              </a>
              <span className="muted small">Friend ID {p.id}</span>
            </div>
          )}
          <table className="tbl">
            <tbody>
              <tr>
                <td>Всё время</td>
                <td>{wlText(p.wl)}</td>
              </tr>
              <tr>
                <td>60 дней</td>
                <td>{wlText(p.wl60)}</td>
              </tr>
              <tr>
                <td>Обновлено</td>
                <td>{p.updatedAt ? new Date(p.updatedAt).toLocaleString('ru-RU') : 'никогда'}</td>
              </tr>
              {p.source && (
                <tr>
                  <td>Источник</td>
                  <td className="small">{p.source}</td>
                </tr>
              )}
            </tbody>
          </table>
          {p.error && <p className="bad small">{p.error}</p>}
          {!guest && <div className="row gap wrap">
            <label>
              Основная позиция
              <select value={p.mainPos ?? ''} onChange={e => set({ mainPos: e.target.value ? (Number(e.target.value) as Pos) : undefined })}>
                <option value="">—</option>
                {POSITIONS.map(x => (
                  <option key={x} value={x}>
                    {POS_NAMES[x]}
                  </option>
                ))}
              </select>
            </label>
            <div>
              <span className="lbl">Может играть</span>
              <div className="chips">
                {POSITIONS.map(x => (
                  <button
                    key={x}
                    className={`chip ${p.altPos?.includes(x) ? 'on' : ''}`}
                    onClick={() =>
                      set({ altPos: p.altPos?.includes(x) ? p.altPos.filter(y => y !== x) : [...(p.altPos ?? []), x] })
                    }
                  >
                    {x}
                  </button>
                ))}
              </div>
            </div>
          </div>}
          {p.id > 0 && !guest && (
            <button className="btn" onClick={() => refreshPlayers([p.id], `Обновление ${p.name}`)}>
              ⟳ Обновить статистику
            </button>
          )}

          {posTotal > 0 && (
            <>
              <h3>Позиции</h3>
              <div className="pos-bars">
                {posRows.map(({ pos, wl }) => {
                  const g = wl.w + wl.l;
                  return (
                    <div key={pos} className="pos-bar">
                      <span>{POS_NAMES[pos]}</span>
                      <div className="bar">
                        <div style={{ width: `${(g / posTotal) * 100}%` }} />
                      </div>
                      <span className="small">
                        {g} игр · {pct(wl.w / g)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          )}
          {!posTotal && laneTotal > 0 && (
            <>
              <h3>Линии (по разобранным матчам)</h3>
              <div className="pos-bars">
                {lanes.map(([k, v]) => {
                  const g = v.w + v.l;
                  return (
                    <div key={k} className="pos-bar">
                      <span>{LANE_ROLE_NAMES[Number(k)] ?? k}</span>
                      <div className="bar">
                        <div style={{ width: `${(g / laneTotal) * 100}%` }} />
                      </div>
                      <span className="small">
                        {g} игр · {g ? pct(v.w / g) : '—'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {sig.length > 0 && (
            <>
              <h3>Сигнатурные герои</h3>
              <div className="sig-heroes wrap">
                {sig.map(s => {
                  const h = a.hero(s.id);
                  return h ? (
                    <div key={s.id} className="sig-hero big" onClick={() => openHero(s.id)} title={h.name}>
                      <HeroImg hero={h} />
                      <span>
                        {s.all?.g ?? 0} · {s.all ? pct(s.all.w / s.all.g, 0) : '—'}
                      </span>
                    </div>
                  ) : null;
                })}
              </div>
            </>
          )}
{guest ? (
            p.notes && <p className="team-notes">{p.notes}</p>
          ) : (
          <textarea
            className="notes"
            placeholder="Заметки об игроке"
            value={p.notes ?? ''}
            onChange={e => set({ notes: e.target.value })}
          />
          )}
        </div>
        <div>
          <div className="row between wrap">
            <h3>Герои</h3>
            <div className="seg">
              <button className={period === 'all' ? 'on' : ''} onClick={() => setPeriod('all')}>
                Всё время
              </button>
              <button className={period === '60' ? 'on' : ''} onClick={() => setPeriod('60')}>
                60 дней
              </button>
              {tourHeroes.size > 0 && (
                <button className={tour ? 'on' : ''} onClick={() => setPeriod('tour')}>
                  Турнир
                </button>
              )}
            </div>
          </div>
          {src && (
            <input className="hero-search" placeholder="Поиск героя" value={q} onChange={e => setQ(e.target.value)} />
          )}
          {!src ? (
            <p className="muted">Статистика не загружена.</p>
          ) : (
            <table className="tbl heroes-tbl">
              <thead>
                <tr>
                  <th>Герой</th>
                  <th className="clickable" onClick={() => setSort('g')}>
                    {tour ? 'Пиков' : 'Игр'} {sortBy === 'g' && '▾'}
                  </th>
                  <th className="clickable" onClick={() => setSort('wr')}>
                    Винрейт {sortBy === 'wr' && '▾'}
                  </th>
                  {tour ? (
                    <th>Всего</th>
                  ) : (
                    <th className="clickable" onClick={() => setSort('last')}>
                      Последняя {sortBy === 'last' && '▾'}
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {shown.map(r => {
                  const h = a.hero(r.id);
                  return (
                    <tr key={r.id}>
                      <td>
                        <span className="link row gap" onClick={() => openHero(r.id)}>
                          {h && <HeroImg hero={h} className="tiny" />}
                          {a.heroName(r.id)}
                          <PosMark pos={p.heroes?.[r.id]?.pos} />
                        </span>
                      </td>
                      <td>{r.g}</td>
                      <td className={wrClass(r.w / r.g)}>{pct(r.w / r.g)}</td>
                      {tour ? (
                        <td className="small muted">
                          {p.heroes?.[r.id] ? `${p.heroes[r.id].g} · ${pct(p.heroes[r.id].w / p.heroes[r.id].g, 0)}` : '—'}
                        </td>
                      ) : (
                        <td className="small muted">{r.last ? new Date(r.last * 1000).toLocaleDateString('ru-RU') : '—'}</td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {!q.trim() && rows.length > 30 && (
            <button className="btn sm" onClick={() => setShowAll(!showAll)}>
              {showAll ? 'Свернуть' : `Все герои (${rows.length})`}
            </button>
          )}
          {q.trim() && !shown.length && <p className="muted small">Не найдено.</p>}
        </div>
      </div>
    </Modal>
  );
}
