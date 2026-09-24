import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { HeroGrid } from '../components/HeroGrid';
import { HeroImg, ratingClass } from '../components/HeroIcon';
import { FriendsFoes, StatPills } from '../components/HeroBits';
import { Factors } from '../components/Factors';
import { useAnalyzer } from '../lib/hooks';
import { useStore } from '../lib/store';
import { assignPositions, openPositions } from '../lib/draft';
import { Analyzer, pct, signed, type TeamCtx } from '../lib/analysis';
import { onRoomStatus, roomStatus, useSoloLive } from '../lib/room';
import { POSITIONS, POS_NAMES, type Player, type Pos, type Score, type Weights } from '../lib/types';

/** Соло-игра: личные настройки хранятся только в этом браузере */
interface SoloState {
  pos: Pos;
  /** Моя сторона: Свет (слева) или Тьма (справа) */
  side: 'radiant' | 'dire';
  pool: number[];
  me: number | null;
  running: boolean;
  /** Когда нажали «Старт» (мс) — пики с ПК берём только новее */
  startedAt?: number;
  allies: number[];
  enemies: number[];
  bans: number[];
}
const KEY = 'cmdraft:solo';
const EMPTY: SoloState = { pos: 2, side: 'radiant', pool: [], me: null, running: false, allies: [], enemies: [], bans: [] };

function load(): SoloState {
  try {
    return { ...EMPTY, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return EMPTY;
  }
}

/**
 * В соло главное — контрпики против уже выбранных врагов и синергия с союзниками.
 * Мета (общий винрейт) — на втором плане; позиция отсекает героев не своей роли.
 */
const SOLO_WEIGHTS: Weights = { meta: 0.35, position: 1, player: 0.6, counter: 2, lane: 1.2, synergy: 1.8, signature: 0 };

type Target = 'allies' | 'enemies' | 'bans';
const TARGETS: [Target, string, number][] = [
  ['enemies', 'Враги', 5],
  ['allies', 'Союзники', 4],
  ['bans', 'Баны', 16],
];

export function SoloPage() {
  const base = useAnalyzer();
  const a = useMemo(() => new Analyzer({ ...base.d, weights: SOLO_WEIGHTS }), [base]);
  const live = useSoloLive();
  const room = useSyncExternalStore(onRoomStatus, roomStatus);
  const [, tick] = useState(0);
  const players = useStore(s => s.players);
  const [st, setSt] = useState<SoloState>(load);
  const [target, setTarget] = useState<Target>('enemies');
  const [editPool, setEditPool] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const set = (p: Partial<SoloState>) => setSt(s => ({ ...s, ...p }));
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(st));
    } catch {
      /* без сохранения */
    }
  }, [st]);

  // Пики с ПК: помощник читает обычную игру и присылает союзников, врагов и баны
  useEffect(() => {
    if (!live || !st.running || live.at < (st.startedAt ?? 0)) return;
    setSt(s => {
      // Герои по сторонам: свои и чужие — по выбранной стороне
      if (live.radiant && live.dire) {
        const mine = s.side === 'radiant' ? live.radiant : live.dire;
        const theirs = s.side === 'radiant' ? live.dire : live.radiant;
        return { ...s, allies: mine.filter(h => h !== live.myHero), enemies: theirs, bans: live.bans };
      }
      return { ...s, allies: live.allies ?? s.allies, enemies: live.enemies ?? s.enemies, bans: live.bans };
    });
  }, [live, st.running, st.startedAt, st.side]);
  useEffect(() => {
    const t = setInterval(() => tick(x => x + 1), 5000);
    return () => clearInterval(t);
  }, []);
  const liveAge = live && st.running && live.at >= (st.startedAt ?? 0) ? Math.round((Date.now() - live.at) / 1000) : null;

  const me: Player | undefined = st.me != null ? players[st.me] : undefined;
  const taken = useMemo(() => new Set([...st.allies, ...st.enemies, ...st.bans]), [st.allies, st.enemies, st.bans]);

  // Составы для оценки: союзники занимают остальные позиции, враги — свои лучшие
  const ctx = useMemo(() => {
    // Моя позиция занята «мной» (id -1), союзники распределяются по остальным
    const allyPos = assignPositions([-1, ...st.allies], { [-1]: st.pos }, a.posFit);
    delete allyPos[-1];
    const enemyPos = assignPositions(st.enemies, {}, a.posFit);
    const us: TeamCtx = { picks: st.allies, pos: allyPos, lineup: me ? { [st.pos]: me } : {}, open: [st.pos], name: 'Мы' };
    const them: TeamCtx = { picks: st.enemies, pos: enemyPos, lineup: {}, open: openPositions(st.enemies, enemyPos), name: 'Враги' };
    return { us, them };
  }, [a, st.allies, st.enemies, st.pos, me]);

  // Кандидаты: пул или все герои, которые реально играются на моей позиции
  const candidates = useMemo(() => {
    const base = st.pool.length ? st.pool : a.d.heroes.filter(h => !a.hasPositions() || a.posFit(h.id, st.pos) >= 0.1).map(h => h.id);
    return base.filter(id => !taken.has(id));
  }, [a, st.pool, st.pos, taken]);

  const recs = useMemo(
    () =>
      candidates
        .map(id => a.scorePick(id, ctx.us, ctx.them, st.pos))
        .sort((x, y) => y.raw - x.raw),
    [a, candidates, ctx, st.pos],
  );

  const toggle = (list: Target, id: number) => {
    const cur = st[list];
    if (cur.includes(id)) set({ [list]: cur.filter(x => x !== id) } as Partial<SoloState>);
    else {
      const max = TARGETS.find(t => t[0] === list)![2];
      if (cur.length < max) set({ [list]: [...cur, id] } as Partial<SoloState>);
    }
  };
  const togglePool = (id: number) => set({ pool: st.pool.includes(id) ? st.pool.filter(x => x !== id) : [...st.pool, id] });
  const myPlayers = Object.values(players)
    .filter(p => p.id > 0)
    .sort((x, y) => x.name.localeCompare(y.name));

  return (
    <div className="solo-page">
      <section className="card">
        <div className="row between wrap">
          <h2>Соло-пик</h2>
          {st.running ? (
            <button className="btn danger" onClick={() => set({ running: false })}>
              ■ Стоп
            </button>
          ) : (
            <button className="btn primary" onClick={() => set({ running: true, startedAt: Date.now(), allies: [], enemies: [], bans: [] })}>
              ▶ Старт
            </button>
          )}
        </div>
        <div className="solo-settings">
          <div>
            <div className="small muted">Моя позиция</div>
            <div className="seg">
              {POSITIONS.map(p => (
                <button key={p} className={st.pos === p ? 'on' : ''} onClick={() => set({ pos: p })} title={POS_NAMES[p]}>
                  {p}
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="small muted">Я играю за</div>
            <div className="seg">
              <button className={st.side === 'radiant' ? 'on radiant' : ''} onClick={() => set({ side: 'radiant' })}>
                Свет (слева)
              </button>
              <button className={st.side === 'dire' ? 'on dire' : ''} onClick={() => set({ side: 'dire' })}>
                Тьма (справа)
              </button>
            </div>
          </div>
          <div>
            <div className="small muted">Я (для опыта на героях)</div>
            <select value={st.me ?? ''} onChange={e => set({ me: e.target.value ? Number(e.target.value) : null })}>
              <option value="">не выбран</option>
              {myPlayers.map(p => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grow">
            <div className="small muted">
              Пул героев {st.pool.length ? `(${st.pool.length})` : '— не задан, советую из всех героев позиции'}
            </div>
            <div className="pool-row">
              {st.pool.map(id => {
                const h = a.hero(id);
                return h ? <HeroImg key={id} hero={h} className="pool-img" /> : null;
              })}
              <button className="btn sm" onClick={() => setEditPool(!editPool)}>
                {editPool ? 'Готово' : '✎ Пул'}
              </button>
            </div>
          </div>
        </div>
        {editPool && <PoolPicker pool={st.pool} onToggle={togglePool} onClear={() => set({ pool: [] })} />}
      </section>

      {st.running && (
        <section className="card">
          <p className="small muted solo-live">
            {liveAge != null
              ? `● Пики с ПК: обновлено ${liveAge} сек назад${live?.myHero ? ` · вы выбрали ${a.heroName(live.myHero)}` : ''}`
              : room.helpers
                ? '● Помощник на ПК подключён — жду начала пиков в игре. Можно отмечать и вручную.'
                : 'Помощник на ПК не запущен — отмечайте героев вручную.'}
          </p>
          <div className="solo-board">
            {TARGETS.map(([k, label]) => (
              <div key={k} className={`solo-line ${target === k ? 'on' : ''}`} onClick={() => setTarget(k)}>
                <span className="solo-line-label">{label}</span>
                <div className="solo-line-heroes">
                  {st[k].map(id => {
                    const h = a.hero(id);
                    return h ? (
                      <span key={id} title="Убрать" onClick={e => (e.stopPropagation(), toggle(k, id))}>
                        <HeroImg hero={h} className="pool-img" />
                      </span>
                    ) : null;
                  })}
                  {!st[k].length && <span className="small muted">нажмите и выберите героев ниже</span>}
                </div>
              </div>
            ))}
          </div>
          <details className="solo-grid" open>
            <summary>Добавить героя в «{TARGETS.find(t => t[0] === target)![1]}»</summary>
            <HeroGrid heroes={a.d.heroes} disabled={taken} onSelect={id => toggle(target, id)} onConfirm={id => toggle(target, id)} />
          </details>
        </section>
      )}

      <section className="card">
        <h3>
          Лучшие герои на pos {st.pos}{' '}
          <span className="muted small">
            {st.enemies.length || st.allies.length
              ? `контрпики против ${st.enemies.length} врагов и синергия с ${st.allies.length} союзниками`
              : 'пока нет пиков — по мете и опыту'}
          </span>
        </h3>
        <div className="solo-recs">
          {recs.slice(0, 20).map((s, i) => (
            <SoloRec
              key={s.heroId}
              place={i + 1}
              score={s}
              open={open === s.heroId}
              onToggle={() => setOpen(open === s.heroId ? null : s.heroId)}
              allies={st.allies}
              enemies={st.enemies}
            />
          ))}
          {!recs.length && <p className="muted">Нет героев: выберите позицию или пул.</p>}
        </div>
      </section>
    </div>
  );
}

function SoloRec({ place, score, open, onToggle, allies, enemies }: { place: number; score: Score; open: boolean; onToggle: () => void; allies: number[]; enemies: number[] }) {
  const a = useAnalyzer();
  const h = a.hero(score.heroId);
  if (!h) return null;
  const m = a.meta(h.id);
  const top = score.factors.slice(0, 3);
  return (
    <div className={`solo-rec ${open ? 'open' : ''}`}>
      <div className="solo-rec-head" onClick={onToggle}>
        <span className="muted small">{place}</span>
        <HeroImg hero={h} className="rec-img" />
        <div className="grow">
          <div className="player-name">{h.name}</div>
          <div className="sc-factors">
            {top.map(f => (
              <span key={f.key} className={`sc-f ${f.points >= 0 ? 'pos' : 'neg'}`}>
                {f.label} {signed(f.points, 0)}
              </span>
            ))}
          </div>
        </div>
        <span className={`sc-rating ${ratingClass(score.rating)}`}>{score.rating}</span>
      </div>
      {open && (
        <div className="solo-rec-body">
          <StatPills
            items={[
              ...(m ? [{ label: 'WR патч', value: pct(m.wr, 1), wr: m.wr }] : []),
              ...(score.wr != null && enemies.length ? [{ label: 'против врагов', value: pct(score.wr, 1), wr: score.wr }] : []),
            ]}
          />
          <FriendsFoes a={a} id={h.id} allies={allies} enemies={enemies} />
          <Factors score={score} title="Почему этот герой" />
        </div>
      )}
    </div>
  );
}

/** Выбор пула: клик по герою добавляет или убирает его */
function PoolPicker({ pool, onToggle, onClear }: { pool: number[]; onToggle: (id: number) => void; onClear: () => void }) {
  const a = useAnalyzer();
  const [q, setQ] = useState('');
  const list = a.d.heroes
    .filter(h => !q.trim() || h.name.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((x, y) => x.name.localeCompare(y.name));
  return (
    <div className="pool-picker">
      <div className="row gap wrap">
        <input placeholder="Поиск героя" value={q} onChange={e => setQ(e.target.value)} />
        <button className="btn sm" onClick={onClear} disabled={!pool.length}>
          Очистить пул
        </button>
      </div>
      <div className="pool-grid">
        {list.map(h => (
          <div key={h.id} className={`pool-item ${pool.includes(h.id) ? 'on' : ''}`} onClick={() => onToggle(h.id)} title={h.name}>
            <HeroImg hero={h} className="pool-img" />
            <span>{h.name}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
