import { useMemo, useState } from 'react';
import { HeroImg, wrClass } from '../components/HeroIcon';
import { BRACKET_NAMES, fmtInt, pct, signed } from '../lib/analysis';
import { useAnalyzer } from '../lib/hooks';
import { openHero } from '../lib/ui';
import { POSITIONS, type Pos } from '../lib/types';
import type { Analyzer } from '../lib/analysis';

function HeroSelect({ a, value, onChange, placeholder }: { a: Analyzer; value: number | null; onChange: (id: number | null) => void; placeholder: string }) {
  const [text, setText] = useState(value != null ? a.heroName(value) : '');
  const listId = 'heroes-datalist';
  return (
    <div className="hero-select">
      {value != null && a.hero(value) && <HeroImg hero={a.hero(value)!} className="rec-img" />}
      <input
        list={listId}
        placeholder={placeholder}
        value={text}
        onChange={e => {
          setText(e.target.value);
          const h = a.d.heroes.find(x => x.name.toLowerCase() === e.target.value.trim().toLowerCase());
          onChange(h ? h.id : null);
        }}
      />
    </div>
  );
}

export function ComparePage() {
  const a = useAnalyzer();
  const [h1, setH1] = useState<number | null>(null);
  const [h2, setH2] = useState<number | null>(null);
  const [laneHero, setLaneHero] = useState<number | null>(null);
  const [laneFilter, setLaneFilter] = useState('');
  const [lanePos, setLanePos] = useState<Pos | null>(null);

  const both = h1 != null && h2 != null;
  const vs = both ? a.vs(h1!, h2!) : null;
  const vsBack = both ? a.vs(h2!, h1!) : null;
  const lane = both ? a.lane(h1!, h2!) : null;
  const syn = both ? a.with(h1!, h2!) : null;

  const laneRows = useMemo(() => {
    if (laneHero == null) return [];
    const q = laneFilter.trim().toLowerCase();
    return a
      .laneMatchups(laneHero, lanePos ?? undefined)
      .filter(r => !q || a.heroName(r.id).toLowerCase().includes(q))
      .map(r => ({ ...r, vs: a.vs(laneHero, r.id) }));
  }, [a, laneHero, laneFilter, lanePos]);

  const metaCol = (id: number | null) => {
    if (id == null) return null;
    const s = a.d.heroStats?.[id];
    return s;
  };
  const s1 = metaCol(h1);
  const s2 = metaCol(h2);

  return (
    <div className="compare-page">
      <datalist id="heroes-datalist">
        {a.d.heroes.map(h => (
          <option key={h.id} value={h.name} />
        ))}
      </datalist>
      <section className="card">
        <h2>Сравнение героев</h2>
        <div className="row gap wrap">
          <HeroSelect a={a} value={h1} onChange={setH1} placeholder="Герой 1" />
          <span className="muted">vs</span>
          <HeroSelect a={a} value={h2} onChange={setH2} placeholder="Герой 2" />
        </div>
        {both && (
          <div className="compare-grid">
            <div className="stat-box">
              <div className="lbl">Лицом к лицу</div>
              {vs ? (
                <>
                  <div className={`big-num ${wrClass(vs.wr)}`}>{pct(vs.wr)}</div>
                  <div className="small">
                    {a.heroName(h1!)} побеждает {a.heroName(h2!)} в {fmtInt(vs.wins)} из {fmtInt(vs.games)} игр
                  </div>
                  <div className="small">
                    Преимущество {a.heroName(h1!)}: <b className={vs.delta >= 0 ? 'good' : 'bad'}>{signed(vs.delta * 100)}%</b>
                    {vsBack && (
                      <>
                        , {a.heroName(h2!)}: <b className={vsBack.delta >= 0 ? 'good' : 'bad'}>{signed(vsBack.delta * 100)}%</b>
                      </>
                    )}
                  </div>
                </>
              ) : (
                <div className="muted">Нет данных</div>
              )}
            </div>
            <div className="stat-box">
              <div className="lbl">Линия</div>
              {lane ? (
                <>
                  <div className={`big-num ${wrClass(lane.wr)}`}>{pct(lane.wr, 0)}</div>
                  <div className="small">
                    выигранных линий у {a.heroName(h1!)} ({lane.games} игр){lane.gold != null && `, золото к 10:00: ${signed(lane.gold, 0)}`}
                  </div>
                </>
              ) : (
                <div className="muted">Нет данных (герои редко встречаются на одной линии)</div>
              )}
            </div>
            <div className="stat-box">
              <div className="lbl">В одной команде</div>
              {syn ? (
                <>
                  <div className={`big-num ${wrClass(syn.wr)}`}>{pct(syn.wr)}</div>
                  <div className="small">
                    {fmtInt(syn.games)} игр, синергия <b className={syn.delta >= 0 ? 'good' : 'bad'}>{signed(syn.delta * 100)}%</b>
                  </div>
                </>
              ) : (
                <div className="muted">Нет данных</div>
              )}
            </div>
          </div>
        )}
        {(h1 != null || h2 != null) && (
          <table className="tbl compare-tbl">
            <thead>
              <tr>
                <th />
                <th>{h1 != null ? <span className="link" onClick={() => openHero(h1)}>{a.heroName(h1)}</span> : '—'}</th>
                <th>{h2 != null ? <span className="link" onClick={() => openHero(h2)}>{a.heroName(h2)}</span> : '—'}</th>
              </tr>
            </thead>
            <tbody>
              {BRACKET_NAMES.map((b, i) => (
                <tr key={b} className={a.d.brackets.includes(i + 1) ? 'hl' : ''}>
                  <td>{b}</td>
                  {[s1, s2].map((s, j) => (
                    <td key={j} className={s && s.pick[i] ? wrClass(s.win[i] / s.pick[i]) : ''}>
                      {s && s.pick[i] ? `${pct(s.win[i] / s.pick[i])} · ${fmtInt(s.pick[i])}` : '—'}
                    </td>
                  ))}
                </tr>
              ))}
              <tr>
                <td>Про: пики/баны</td>
                {[s1, s2].map((s, j) => (
                  <td key={j}>{s ? `${s.proPick} / ${s.proBan}${s.proPick ? ` · ${pct(s.proWin / s.proPick)}` : ''}` : '—'}</td>
                ))}
              </tr>
              {POSITIONS.map(p => (
                <tr key={p}>
                  <td>Доля pos {p}</td>
                  {[h1, h2].map((h, j) => (
                    <td key={j}>{h != null ? pct(a.posShare(h, p).share, 0) : '—'}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card">
        <h2>Матчапы на линии</h2>
        <div className="row gap wrap">
          <HeroSelect a={a} value={laneHero} onChange={setLaneHero} placeholder="Выберите героя" />
          <input placeholder="Фильтр соперника" value={laneFilter} onChange={e => setLaneFilter(e.target.value)} />
        </div>
        {a.hasLanePositions() && (
          <div className="chips lane-pos">
            <span className="small muted">Герой на позиции:</span>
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
        {laneHero != null && !a.d.lanes && <p className="muted">Статистика линий не загружена (вкладка «Данные»).</p>}
        {laneRows.length > 0 && (
          <table className="tbl">
            <thead>
              <tr>
                <th>Против</th>
                <th>Линия выиграна</th>
                {laneRows.some(r => r.info.gold != null) && <th>Золото 10:00</th>}
                <th>Игр на линии</th>
                <th>WR матча</th>
              </tr>
            </thead>
            <tbody>
              {laneRows.map(r => (
                <tr key={r.id}>
                  <td>
                    <span className="link" onClick={() => openHero(r.id)}>
                      {a.heroName(r.id)}
                    </span>
                  </td>
                  <td className={wrClass(r.info.wr)}>{pct(r.info.wr, 0)}</td>
                  {r.info.gold != null && <td className={r.info.gold >= 0 ? 'good' : 'bad'}>{signed(r.info.gold, 0)}</td>}
                  <td>{r.info.games}</td>
                  <td className={r.vs ? wrClass(r.vs.wr) : ''}>{r.vs ? `${pct(r.vs.wr)} (${r.vs.games})` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
