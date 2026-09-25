import { DraftPlanPanel, EnemyForecast } from '../components/DraftExtras';
import { useEffect, useMemo, useState } from 'react';
import { HeroGrid } from '../components/HeroGrid';
import { HeroImg, wrClass } from '../components/HeroIcon';
import { RecDetail, RecList } from '../components/RecList';
import { Modal } from '../components/Modal';
import { TeamDots } from '../components/TeamTournament';
import { RoomBadge } from '../components/RoomBadge';
import { Factors } from '../components/Factors';
import { fmtInt, pct, signed, type TeamCtx } from '../lib/analysis';
import { defaultLineup, useDraftContext } from '../lib/hooks';
import { getState, setState, useStore } from '../lib/store';
import { openHero, openPlayer, setUI } from '../lib/ui';
import { POSITIONS, type DraftState, type Player, type Pos, type Score, type Team, type TeamSide } from '../lib/types';

function patchDraft(p: Partial<DraftState> | ((d: DraftState) => Partial<DraftState>)) {
  setState(s => ({ draft: { ...s.draft, ...(typeof p === 'function' ? p(s.draft) : p) } }));
}

type Role = 'best' | 1 | 2 | 3 | 'sup';
const ROLES: Exclude<Role, 'best'>[] = [1, 2, 3, 'sup'];
const rolePositions = (r: Role): Pos[] => (r === 'best' ? [] : r === 'sup' ? [4, 5] : [r]);

export function DraftPage() {
  const ctx = useDraftContext();
  const { analyzer: a, draft, view, us, them, order, ourTeam, enemyTeam } = ctx;
  const teams = useStore(s => s.teams);
  const hasStats = useStore(s => !!s.heroStats);
  const [selected, setSelected] = useState<number | null>(null);
  // Роль, под которую сейчас подбираем: лучшие / 1 / 2 / 3 / саппорты (4 и 5 вместе)
  const [recTab, setRecTab] = useState<Role>('best');
  // Игрок, под которого подбираем (null — все)
  const [recPlayer, setRecPlayer] = useState<number | null>(null);
  const [setupOpen, setSetupOpen] = useState(draft.actions.length === 0);
  const [counterFor, setCounterFor] = useState<number | null>(null);
  // Уже выбранный герой на доске — то же окно, что у рекомендации
  const [pickedView, setPickedView] = useState<{ h: number; side: TeamSide } | null>(null);
  const players = useStore(s => s.players);

  const cur = view.current;
  const available = useMemo(() => a.d.heroes.filter(h => !view.taken.has(h.id)), [a, view.taken]);

  useEffect(() => setSelected(null), [draft.actions.length]);

  // Оценки для текущего действия
  const mode: 'ourPick' | 'ourBan' | 'enemyPick' | 'enemyBan' | 'done' = !cur
    ? 'done'
    : cur.team === 'ours'
      ? cur.type === 'pick' ? 'ourPick' : 'ourBan'
      : cur.type === 'pick' ? 'enemyPick' : 'enemyBan';

  // Для своих пиков роли — наши свободные позиции, для банов и пиков соперника — его позиции
  const roleSide = mode === 'ourBan' || mode === 'enemyPick' ? them : us;

  const roleFree = (r: Role) => rolePositions(r).some(p => (roleSide.maybeOpen ?? roleSide.open).includes(p));
  // Игроки стороны, для которой сейчас рекомендации (наша или соперника)
  const sideTeam = mode === 'ourBan' || mode === 'enemyPick' ? enemyTeam : ourTeam;
  const sidePlayers = useMemo(
    () => (sideTeam?.playerIds ?? []).map(id => players[id]).filter((p): p is Player => !!p),
    [sideTeam, players],
  );
  // Игрок уже с героем: стоит в составе на позиции, где уже выбран герой
  const playerBusy = (id: number) =>
    roleSide.picks.some(h => {
      const p = roleSide.pos[h];
      return p != null && roleSide.lineup[p]?.id === id;
    });
  useEffect(() => {
    if (recPlayer != null && !sidePlayers.some(p => p.id === recPlayer)) setRecPlayer(null);
  }, [sidePlayers, recPlayer]);

  const scores = useMemo(() => {
    const m = new Map<number, Score>();
    for (const h of available) {
      let s: Score;
      if (mode === 'ourBan' || mode === 'enemyPick') s = a.scoreBan(h.id, us, them);
      else s = a.scorePick(h.id, us, them);
      // Выбраны роль и/или игрок: роль может быть и занятой (посмотреть замену).
      // Роль без игрока — общий рейтинг героев на позицию; игрок — его опыт на героях на этих позициях
      const pl = recPlayer != null ? players[recPlayer] : undefined;
      const ps = recTab !== 'best' ? rolePositions(recTab) : pl ? (roleSide.maybeOpen?.length ? roleSide.maybeOpen : POSITIONS) : [];
      if (ps.length) {
        const enemySide = mode === 'ourBan' || mode === 'enemyPick';
        const withPlayer = (t: TeamCtx, p: Pos): TeamCtx => ({ ...t, lineup: pl ? { [p]: pl } : {} });
        const opts = ps.map(p =>
          enemySide ? a.scoreBan(h.id, us, withPlayer(them, p), p) : a.scorePick(h.id, withPlayer(us, p), them, p),
        );
        const ok = opts.filter(x => !x.blocked);
        s = (ok.length ? ok : opts).reduce((x, y) => (y.raw > x.raw ? y : x));
      }
      m.set(h.id, s);
    }
    return m;
  }, [a, available, mode, us, them, recTab, recPlayer, players, roleSide]);

  // Героев на чужих для них позициях (меньше 8% игр) в рекомендации не берём
  const top = useMemo(
    () => [...scores.values()].filter(x => !x.blocked).sort((x, y) => y.raw - x.raw).slice(0, 12),
    [scores],
  );
  const evaluation = useMemo(() => a.evaluate(us, them), [a, us, them]);

  const act = (heroId: number, pos?: Pos) => {
    if (!cur || view.taken.has(heroId)) return;
    patchDraft(d => {
      const next: Partial<DraftState> = { actions: [...d.actions, heroId] };
      if (cur.type === 'pick' && pos) {
        if (cur.team === 'ours') next.ourPos = { ...d.ourPos, [heroId]: pos };
        else next.enemyPos = { ...d.enemyPos, [heroId]: pos };
      }
      return next;
    });
  };

  const undo = () =>
    patchDraft(d => {
      if (!d.actions.length) return {};
      const last = d.actions[d.actions.length - 1];
      const ourPos = { ...d.ourPos };
      const enemyPos = { ...d.enemyPos };
      delete ourPos[last];
      delete enemyPos[last];
      return { actions: d.actions.slice(0, -1), ourPos, enemyPos };
    });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        undo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const reset = () => {
    if (draft.actions.length && !confirm('Начать драфт заново? Все пики и баны будут сброшены.')) return;
    patchDraft({ actions: [], ourPos: {}, enemyPos: {}, ourAlt: {}, enemyAlt: {} });
    setSetupOpen(true);
  };

  const setTeam = (side: TeamSide, id: string) => {
    const team = teams.find(t => t.id === id);
    const lineup = defaultLineup(team, getState().players);
    if (side === 'ours') patchDraft({ ourTeamId: id || null, ourLineup: lineup });
    else patchDraft({ enemyTeamId: id || null, enemyLineup: lineup });
  };

  const setPos = (side: TeamSide, hero: number, p: Pos) => {
    const key = side === 'ours' ? 'ourPos' : 'enemyPos';
    const ctxT = side === 'ours' ? us : them;
    patchDraft(d => {
      const map: Record<number, Pos> = { ...d[key] };
      // Меняем местами с героем, который занимал эту позицию
      const other = ctxT.picks.find(h => h !== hero && ctxT.pos[h] === p);
      if (other != null && ctxT.pos[hero]) map[other] = ctxT.pos[hero];
      map[hero] = p;
      return { [key]: map };
    });
  };

  // Дополнительные роли героя: отметить/снять
  const toggleAlt = (side: TeamSide, hero: number, p: Pos) => {
    const key = side === 'ours' ? 'ourAlt' : 'enemyAlt';
    patchDraft(d => {
      const map = { ...(d[key] ?? {}) };
      const cur = map[hero] ?? [];
      map[hero] = cur.includes(p) ? cur.filter(x => x !== p) : [...cur, p].sort();
      if (!map[hero].length) delete map[hero];
      return { [key]: map };
    });
  };

  const turnText = !cur
    ? 'Драфт завершён'
    : `${cur.type === 'ban' ? 'Бан' : 'Пик'} — ${cur.team === 'ours' ? us.name : them.name}`;

  const actionLabel = mode === 'ourBan' || mode === 'enemyBan' ? 'Забанить' : 'Пикнуть';
  const selHero = selected != null ? a.hero(selected) : null;

  const recTitle: Record<typeof mode, string> = {
    ourPick: 'Рекомендуемые пики',
    ourBan: `Рекомендуемые баны против «${them.name}»`,
    enemyPick: `Вероятные пики соперника`,
    enemyBan: `Что соперник может забанить у нас`,
    done: 'Итог драфта',
  };

  return (
    <div className="draft-page">
      {!hasStats && (
        <div className="notice">
          Статистика героев не загружена — рекомендации будут неполными.{' '}
          <span className="link" onClick={() => setUI({ tab: 'data' })}>
            Загрузить на вкладке «Данные»
          </span>
        </div>
      )}

      <section className="card">
        <div className="row between wrap">
          <h2 className="clickable" onClick={() => setSetupOpen(!setupOpen)}>
            Настройка драфта {setupOpen ? '▾' : '▸'}
          </h2>
          <div className="row gap wrap">
            <RoomBadge />
            <LobbyBadge at={draft.lobbyAt} />
            <button className="btn" onClick={undo} disabled={!draft.actions.length} title="Ctrl+Z">
              ↶ Отменить
            </button>
            <button className="btn danger" onClick={reset}>
              Новый драфт
            </button>
          </div>
        </div>
        {setupOpen && (
          <div className="setup">
            <div className="setup-grid">
              <label>
                Моя команда
                <select value={draft.ourTeamId ?? ''} onChange={e => setTeam('ours', e.target.value)}>
                  <option value="">— не выбрана —</option>
                  {teams.map(t => (
                    <option key={t.id} value={t.id}>
                      {t.isMine ? '★ ' : ''}
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Соперник
                <select value={draft.enemyTeamId ?? ''} onChange={e => setTeam('theirs', e.target.value)}>
                  <option value="">— не выбран —</option>
                  {teams
                    .filter(t => t.id !== draft.ourTeamId)
                    .map(t => (
                      <option key={t.id} value={t.id}>
                        {t.isMine ? '★ ' : ''}
                        {t.name}
                      </option>
                    ))}
                </select>
              </label>
              <div>
                <span className="lbl">Наша сторона</span>
                <div className="seg">
                  <button className={draft.ourSide === 'radiant' ? 'on radiant' : ''} onClick={() => patchDraft({ ourSide: 'radiant' })}>
                    Radiant
                  </button>
                  <button className={draft.ourSide === 'dire' ? 'on dire' : ''} onClick={() => patchDraft({ ourSide: 'dire' })}>
                    Dire
                  </button>
                </div>
              </div>
              <div>
                <span className="lbl">Первый пик</span>
                <div className="seg">
                  <button
                    className={draft.weFirst ? 'on' : ''}
                    onClick={() => (draft.actions.length ? alert('Сначала сбросьте драфт') : patchDraft({ weFirst: true }))}
                  >
                    Мы
                  </button>
                  <button
                    className={!draft.weFirst ? 'on' : ''}
                    onClick={() => (draft.actions.length ? alert('Сначала сбросьте драфт') : patchDraft({ weFirst: false }))}
                  >
                    Соперник
                  </button>
                </div>
              </div>
            </div>
            <div className="cols-2">
              <LineupEditor side="ours" team={ourTeam} lineup={draft.ourLineup} />
              <LineupEditor side="theirs" team={enemyTeam} lineup={draft.enemyLineup} />
            </div>
            {!teams.length && (
              <p className="muted small">
                Команд пока нет — можно драфтить и без них, но рекомендации по игрокам появятся после{' '}
                <span className="link" onClick={() => setUI({ tab: 'teams' })}>
                  добавления команд
                </span>
                .
              </p>
            )}
          </div>
        )}
      </section>

      <section className={`turn-bar ${cur?.team ?? 'done'} ${cur ? 't-' + cur.type : ''}`}>
        <div>
          <div className="turn-step">
            {cur ? `Шаг ${cur.index + 1} из ${order.length}` : `${order.length} из ${order.length}`}
          </div>
          <div className="turn-text">{turnText}</div>
        </div>
        <EvalBar prob={evaluation.prob} us={us.name} them={them.name} side={draft.ourSide} />
      </section>

      <div className="order-strip">
        {view.steps.map(s => {
          const h = s.heroId != null ? a.hero(s.heroId) : null;
          return (
            <div
              key={s.index}
              className={`os ${s.team} ${s.type} ${s.index === draft.actions.length ? 'now' : ''}`}
              title={`${s.index + 1}. ${s.type === 'ban' ? 'Бан' : 'Пик'} ${s.team === 'ours' ? us.name : them.name}`}
              onClick={() => h && openHero(h.id)}
            >
              {h ? <HeroImg hero={h} /> : <span>{s.heroId === -1 ? '—' : s.index + 1}</span>}
            </div>
          );
        })}
      </div>

      <div className="board">
        <TeamBoard
          team={ourTeam}
          ctx={us}
          side="ours"
          sideName={draft.ourSide}
          bans={view.ourBans}
          onPos={(h, p) => setPos('ours', h, p)}
          alt={draft.ourAlt}
          onAlt={(h, p) => toggleAlt('ours', h, p)}
          onHero={id => setPickedView({ h: id, side: 'ours' })}
        />
        <TeamBoard
          team={enemyTeam}
          ctx={them}
          side="theirs"
          sideName={draft.ourSide === 'radiant' ? 'dire' : 'radiant'}
          bans={view.enemyBans}
          onPos={(h, p) => setPos('theirs', h, p)}
          alt={draft.enemyAlt}
          onAlt={(h, p) => toggleAlt('theirs', h, p)}
          onHero={id => {
            setCounterFor(id);
            setPickedView({ h: id, side: 'theirs' });
          }}
        />
      </div>

      <div className="draft-main">
        <section className="card recs">
          <h3>{recTitle[mode]}</h3>
          {mode !== 'done' && (
            <div className="tabs small-tabs role-tabs">
              <span className="rt-label">Роль</span>
              <button className={recTab === 'best' ? 'on' : ''} onClick={() => setRecTab('best')}>
                Все
              </button>
              {ROLES.map(r => (
                <button
                  key={r}
                  className={`${recTab === r ? 'on' : ''} ${roleFree(r) ? '' : 'filled'}`}
                  onClick={() => setRecTab(recTab === r ? 'best' : r)}
                  title={roleFree(r) ? '' : 'Позиция уже занята — можно посмотреть замену'}
                >
                  {mode === 'ourBan' || mode === 'enemyPick' ? 'их ' : ''}
                  {r === 'sup' ? '4/5' : `pos ${r}`}
                </button>
              ))}
            </div>
          )}
          {mode !== 'done' && sidePlayers.length > 0 && (
            <div className="tabs small-tabs role-tabs">
              <span className="rt-label">Игрок</span>
              <button className={recPlayer == null ? 'on' : ''} onClick={() => setRecPlayer(null)}>
                Все
              </button>
              {sidePlayers.map(p => (
                <button
                  key={p.id}
                  className={`${recPlayer === p.id ? 'on' : ''} ${playerBusy(p.id) ? 'filled' : ''}`}
                  onClick={() => setRecPlayer(recPlayer === p.id ? null : p.id)}
                  title={playerBusy(p.id) ? 'У игрока уже есть герой — можно посмотреть замену' : ''}
                >
                  {p.name}
                </button>
              ))}
            </div>
          )}
          {mode === 'done' ? (
            <div>
              <Factors
                score={{ heroId: 0, rating: Math.round(evaluation.prob * 100), raw: evaluation.total, wr: null, wrLabel: '', wrGames: 0, factors: evaluation.parts }}
                title="Оценка составов"
              />
              <p className="muted small">Рейтинг здесь — оценка шанса на победу нашего состава в процентах.</p>
            </div>
          ) : (
            <RecList
              a={a}
              scores={top}
              actionLabel={actionLabel}
              onAction={s => act(s.heroId, mode === 'ourPick' || mode === 'enemyPick' ? s.pos : undefined)}
              empty={hasStats ? 'Недостаточно данных для рекомендаций' : 'Нет данных — загрузите статистику на вкладке «Данные»'}
              allies={mode === 'ourBan' || mode === 'enemyPick' ? them.picks : us.picks}
              enemies={mode === 'ourBan' || mode === 'enemyPick' ? us.picks : them.picks}
              allyPos={mode === 'ourBan' || mode === 'enemyPick' ? them.pos : us.pos}
              enemyPos={mode === 'ourBan' || mode === 'enemyPick' ? us.pos : them.pos}
              teamPlayers={sidePlayers}
              playersFor={sc => {
                // Выбран игрок — только он; саппорты — оба; иначе игрок на позиции героя
                if (recPlayer != null && players[recPlayer]) return [players[recPlayer]];
                const ps: Pos[] = !sc.pos ? [] : sc.pos === 4 || sc.pos === 5 ? [4, 5] : [sc.pos];
                return ps.map(p => roleSide.lineup[p]).filter((p): p is Player => !!p);
              }}
            />
          )}
          {mode === 'enemyPick' && <p className="muted small">Отметьте героя, которого взял соперник, в списке или в сетке ниже.</p>}
        </section>

        <section className="card side-info">
          <EnemyForecast a={a} enemy={enemyTeam} them={them} taken={view.taken} anyPick={us.picks.length + them.picks.length > 0} positions={ctx.enemyPositions} />
          <DraftPlanPanel a={a} enemy={enemyTeam} taken={view.taken} />
          {them.picks.length > 0 && (
            <CounterPanel
              ctx={ctx}
              target={counterFor != null && them.picks.includes(counterFor) ? counterFor : them.picks[them.picks.length - 1]}
              onTarget={setCounterFor}
            />
          )}
          <h3>Сигнатурки соперника</h3>
          <SignaturePanel team={them} taken={view.taken} a={a} />
          {mode !== 'done' && (us.picks.length > 0 || them.picks.length > 0) && (
            <>
              <h3>Оценка составов</h3>
              <Factors
                score={{ heroId: 0, rating: Math.round(evaluation.prob * 100), raw: evaluation.total, wr: null, wrLabel: '', wrGames: 0, factors: evaluation.parts }}
              />
            </>
          )}
        </section>
      </div>

      <section className="card">
        <h3>Все герои {cur && <span className="muted small">— нажмите на героя, затем подтвердите (двойной клик — сразу)</span>}</h3>
        <HeroGrid
          heroes={a.d.heroes}
          scores={cur ? scores : undefined}
          wr={id => a.meta(id)?.wr ?? null}
          disabled={view.taken}
          selected={selected}
          onSelect={id => setSelected(id === selected ? null : id)}
          onConfirm={id => act(id, scores.get(id)?.pos)}
          onInfo={id => openHero(id)}
        />
      </section>

      {pickedView && (() => {
        const { h, side } = pickedView;
        const mine = side === 'ours' ? us : them;
        const other = side === 'ours' ? them : us;
        if (!mine.picks.includes(h)) return null;
        const picks = mine.picks.filter(x => x !== h);
        const self = { ...mine, picks, open: POSITIONS.filter(p => !picks.some(x => mine.pos[x] === p)) };
        const p = mine.pos[h];
        const sc = a.scorePick(h, self, other, p, side === 'theirs');
        const lineupPs: Pos[] = !p ? [] : p === 4 || p === 5 ? [4, 5] : [p];
        const team = side === 'ours' ? ourTeam : enemyTeam;
        const hero = a.hero(h);
        return (
          <Modal title={`${hero?.name ?? ''}${p ? ` · pos ${p}` : ''} — ${mine.name}`} onClose={() => setPickedView(null)}>
            <RecDetail
              a={a}
              s={sc}
              allies={mine.picks}
              enemies={other.picks}
              allyPos={mine.pos}
              enemyPos={other.pos}
              players={lineupPs.map(x => mine.lineup[x]).filter((x): x is Player => !!x)}
              teamPlayers={(team?.playerIds ?? []).map(id => players[id]).filter((x): x is Player => !!x)}
            />
          </Modal>
        );
      })()}

      {selHero && cur && (
        <div className="action-bar">
          <HeroImg hero={selHero} className="rec-img" />
          <div className="grow">
            <strong>{selHero.name}</strong>
            <div className="small muted">
              {turnText}
              {scores.get(selHero.id) && ` · рейтинг ${scores.get(selHero.id)!.rating}`}
            </div>
          </div>
          {cur.type === 'pick' && (
            <select
              value={scores.get(selHero.id)?.pos ?? ''}
              onChange={e => {
                act(selHero.id, Number(e.target.value) as Pos);
              }}
              title="Пикнуть на позицию"
            >
              <option value="" disabled>
                позиция…
              </option>
              {(cur.team === 'ours' ? us.open : them.open).map(p => (
                <option key={p} value={p}>
                  pos {p}
                </option>
              ))}
            </select>
          )}
          <button className="btn" onClick={() => openHero(selHero.id)}>
            i
          </button>
          <button className="btn primary" onClick={() => act(selHero.id, scores.get(selHero.id)?.pos)}>
            {actionLabel}
          </button>
          <button className="icon-btn" onClick={() => setSelected(null)}>
            ✕
          </button>
        </div>
      )}
    </div>
  );
}

function EvalBar({ prob, us, them, side }: { prob: number; us: string; them: string; side: string }) {
  return (
    <div className="eval">
      <div className="eval-labels">
        <span>
          {us} {pct(prob, 0)}
        </span>
        <span>
          {pct(1 - prob, 0)} {them}
        </span>
      </div>
      <div className={`eval-bar ${side}`}>
        <div style={{ width: `${prob * 100}%` }} />
      </div>
    </div>
  );
}

function LineupEditor({ side, team, lineup }: { side: TeamSide; team?: Team; lineup: Partial<Record<Pos, number>> }) {
  const players = useStore(s => s.players);
  if (!team) return <div className="lineup muted small">{side === 'ours' ? 'Выберите свою команду' : 'Выберите соперника'}</div>;
  const roster = team.playerIds.map(id => players[id]).filter(Boolean);
  const key = side === 'ours' ? 'ourLineup' : 'enemyLineup';
  return (
    <div className="lineup">
      <div className="lbl">Состав «{team.name}» по позициям</div>
      {POSITIONS.map(p => (
        <div key={p} className="lineup-row">
          <span className="pos-chip">pos {p}</span>
          <select
            value={lineup[p] ?? ''}
            onChange={e => {
              const v = e.target.value ? Number(e.target.value) : undefined;
              patchDraft(d => {
                const next = { ...d[key] };
                for (const q of POSITIONS) if (v != null && next[q] === v) delete next[q];
                if (v == null) delete next[p];
                else next[p] = v;
                return { [key]: next };
              });
            }}
          >
            <option value="">— нет —</option>
            {roster.map(pl => (
              <option key={pl.id} value={pl.id}>
                {pl.name}
                {pl.mainPos ? ` (осн. ${pl.mainPos})` : ''}
              </option>
            ))}
          </select>
        </div>
      ))}
    </div>
  );
}

function TeamBoard({
  team, ctx, side, sideName, bans, onPos, onHero, alt = {}, onAlt,
}: {
  team?: Team;
  ctx: TeamCtx;
  side: TeamSide;
  sideName: string;
  bans: number[];
  onPos: (h: number, p: Pos) => void;
  onHero: (h: number) => void;
  alt?: Record<number, Pos[]>;
  onAlt?: (h: number, p: Pos) => void;
}) {
  const { analyzer: a } = useDraftContext();
  // Ячейки привязаны к позициям: всегда видно, кто на какой роли, герой встаёт в ячейку своей позиции
  const slots: Pos[] = [5, 4, 3, 2, 1];
  return (
    <section className={`team-board ${side} ${sideName}`}>
      <div className="team-board-head">
        <strong>
          {ctx.name} <TeamDots team={team} max={8} />
        </strong>
        <span className={`side-tag ${sideName}`}>{sideName === 'radiant' ? 'Radiant' : 'Dire'}</span>
      </div>
      <div className="picks">
        {slots.map(p => {
          const h = ctx.picks.find(x => ctx.pos[x] === p);
          const hero = h != null ? a.hero(h) : null;
          const pl = ctx.lineup[p];
          const ph = h != null ? pl?.heroes?.[h] : undefined;
          const who = (
            <div className="slot-player">
              <b>pos {p}</b>
              {pl && (
                <span className="link" onClick={() => openPlayer(pl.id)}>
                  {pl.name}
                </span>
              )}
            </div>
          );
          if (!hero || h == null)
            return (
              <div key={p} className="pick-slot empty">
                {who}
                <span className="muted small">—</span>
              </div>
            );
          return (
            <div key={p} className="pick-slot">
              {who}
              <div onClick={() => onHero(h)} className="clickable">
                <HeroImg hero={hero} />
              </div>
              <div className="pick-info">
                <div className="pick-name">{hero.name}</div>
                <select value={p} onChange={e => onPos(h, Number(e.target.value) as Pos)} title="Перенести героя на другую позицию">
                  {POSITIONS.map(x => (
                    <option key={x} value={x}>
                      pos {x}
                    </option>
                  ))}
                </select>
                {onAlt && (
                  <div className="alt-roles" title="Герой может играть и на других ролях — отметьте их">
                    <span className="muted">ещё:</span>
                    {POSITIONS.filter(x => x !== p).map(x => (
                      <button key={x} className={alt[h]?.includes(x) ? 'on' : ''} onClick={() => onAlt(h, x)}>
                        {x}
                      </button>
                    ))}
                  </div>
                )}
                {pl && (
                  <div className="small">
                    {ph ? (
                      <span className={wrClass(ph.w / ph.g)}>{ph.g} игр, {pct(ph.w / ph.g, 0)}</span>
                    ) : (
                      pl.heroes && <span className="bad">не играл</span>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div className="bans">
        {bans.map(b => {
          const hero = a.hero(b);
          return hero ? (
            <div key={b} className="ban-slot" onClick={() => openHero(b)} title={hero.name}>
              <HeroImg hero={hero} />
            </div>
          ) : null;
        })}
        {!bans.length && <span className="muted small">Банов нет</span>}
      </div>
    </section>
  );
}

function CounterPanel({
  ctx, target, onTarget,
}: {
  ctx: ReturnType<typeof useDraftContext>;
  target: number;
  onTarget: (id: number) => void;
}) {
  const { analyzer: a, them, view } = ctx;
  const list = a.countersTo(target, view.taken, 8);
  return (
    <div>
      <h3>Лучшие контрпики</h3>
      <div className="chips">
        {them.picks.map(h => (
          <button key={h} className={`chip ${h === target ? 'on' : ''}`} onClick={() => onTarget(h)}>
            {a.heroName(h)}
          </button>
        ))}
      </div>
      {list.length ? (
        <table className="tbl">
          <tbody>
            {list.map(c => (
              <tr key={c.id}>
                <td>
                  <span className="link" onClick={() => openHero(c.id)}>
                    {a.heroName(c.id)}
                  </span>
                </td>
                <td className={wrClass(c.info.wr)}>{pct(c.info.wr)}</td>
                <td className="muted">{fmtInt(c.info.games)} игр</td>
                <td className="good">{signed(c.info.delta * 100)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted small">Нет данных матчапов — загрузите статистику.</p>
      )}
    </div>
  );
}

function SignaturePanel({ team, taken, a }: { team: TeamCtx; taken: Set<number>; a: ReturnType<typeof useDraftContext>['analyzer'] }) {
  const entries = POSITIONS.map(p => ({ p, pl: team.lineup[p] })).filter(x => x.pl);
  if (!entries.length) return <p className="muted small">Выберите соперника и его состав в настройке драфта.</p>;
  return (
    <div className="sig-list">
      {entries.map(({ p, pl }) => {
        const sig = a.signatureHeroes(pl!, 6);
        const filled = !team.open.includes(p);
        return (
          <div key={p} className={`sig-row ${filled ? 'filled' : ''}`}>
            <div className="sig-player">
              <span className="pos-chip">pos {p}</span>
              <span className="link" onClick={() => openPlayer(pl!.id)}>
                {pl!.name}
              </span>
              {filled && <span className="muted small"> · позиция закрыта</span>}
            </div>
            <div className="sig-heroes">
              {!pl!.heroes && <span className="muted small">статистика не загружена</span>}
              {sig.map(s => {
                const h = a.hero(s.id);
                if (!h) return null;
                return (
                  <div
                    key={s.id}
                    className={`sig-hero ${taken.has(s.id) ? 'taken' : ''}`}
                    onClick={() => openHero(s.id)}
                    title={`${h.name}: ${s.all ? `${s.all.g} игр, ${pct(s.all.w / s.all.g)}` : ''}${s.recent ? `; 60 дн: ${s.recent.g} игр` : ''}`}
                  >
                    <HeroImg hero={h} />
                    <span>{s.all?.g ?? 0}</span>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}


/** Горит, пока помощник на ПК присылает драфт из лобби Dota */
function LobbyBadge({ at }: { at?: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(t);
  }, []);
  if (!at || now - at > 40000) return null;
  return (
    <span className="room-badge live" title="Пики и баны читаются из лобби Dota программой-помощником">
      <span className="dot" /> Из лобби
    </span>
  );
}
