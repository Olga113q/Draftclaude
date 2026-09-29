import { findHero } from '../lib/heroSearch';
import { useGuest } from '../lib/access';
import { useMemo, useState } from 'react';
import { HeroImg } from './HeroIcon';
import { TileRow } from './HeroBits';
import { forecastEnemy } from '../lib/forecast';
import { setState, useStore } from '../lib/store';
import { openHero } from '../lib/ui';
import type { Analyzer, TeamCtx } from '../lib/analysis';
import type { DraftPlan, Team } from '../lib/types';
import type { TeamPositions } from '../lib/positions';

/** Прогноз: кого соперник скорее всего возьмёт и забанит на текущем этапе */
export function EnemyForecast({ a, enemy, them, taken, anyPick, positions }: { a: Analyzer; enemy?: Team; them: TeamCtx; taken: Set<number>; anyPick: boolean; positions?: TeamPositions }) {
  const tournaments = useStore(s => s.tournaments);
  const teams = useStore(s => s.teams);
  const f = useMemo(() => forecastEnemy(a, enemy, them, taken, anyPick, tournaments, teams, positions), [a, enemy, them, taken, anyPick, tournaments, teams, positions]);
  if (!enemy || !f || (!f.picks.length && !f.bans.length)) return null;
  const item = (x: (typeof f.picks)[number]) => ({ id: x.id, value: x.tag, title: `${a.heroName(x.id)}\n${x.why.join('\n')}` });
  return (
    <div className="forecast">
      <h3>
        Прогноз «{enemy.name}»{' '}
        <span className="muted small">{f.matches ? `по ${f.matches} матчам` : 'по сигнатуркам игроков'}</span>
      </h3>
      {f.picks.length > 0 && <TileRow a={a} label={`Возьмут · ${f.pickPhase}`} items={f.picks.slice(0, 6).map(item)} />}
      {f.bans.length > 0 && <TileRow a={a} label={`Забанят · ${f.banPhase}`} items={f.bans.slice(0, 6).map(item)} />}
    </div>
  );
}

/** План на драфт против соперника: приоритетные баны и пики, взятые/забаненные вычёркиваются сами */
export function DraftPlanPanel({ a, enemy, taken }: { a: Analyzer; enemy?: Team; taken: Set<number> }) {
  const guest = useGuest();
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState('');
  if (!enemy) return null;
  const plan: DraftPlan = enemy.plan ?? { bans: [], picks: [] };
  const save = (p: Partial<DraftPlan>) =>
    setState(s => ({ teams: s.teams.map(t => (t.id === enemy.id ? { ...t, plan: { ...plan, ...p } } : t)) }));
  const found = findHero(a.d.heroes, text);
  const add = (k: 'bans' | 'picks') => {
    if (!found || plan[k].includes(found.id)) return;
    save({ [k]: [...plan[k], found.id] });
    setText('');
  };
  const empty = !plan.bans.length && !plan.picks.length && !plan.notes;
  if (guest && empty) return null;

  const row = (k: 'bans' | 'picks', label: string) =>
    (plan[k].length > 0 || edit) && (
      <div className="plan-row">
        <span className="tile-label">{label}</span>
        <div className="plan-heroes">
          {plan[k].map(id => {
            const h = a.hero(id);
            if (!h) return null;
            return (
              <span
                key={id}
                className={`plan-hero ${taken.has(id) ? 'done' : ''}`}
                title={edit ? `Убрать ${h.name}` : `${h.name}${taken.has(id) ? ' — уже взят или забанен' : ''}`}
                onClick={() => (edit ? save({ [k]: plan[k].filter(x => x !== id) }) : openHero(id))}
              >
                <HeroImg hero={h} className="pool-img" />
                {edit && <b>✕</b>}
              </span>
            );
          })}
          {!plan[k].length && <span className="small muted">пусто</span>}
        </div>
      </div>
    );

  return (
    <div className="draft-plan">
      <div className="row between">
        <h3>План против «{enemy.name}»</h3>
        {!guest && <button className="btn sm" onClick={() => setEdit(!edit)}>
          {edit ? '✓ Готово' : empty ? '+ Составить' : '✎'}
        </button>}
      </div>
      {row('bans', 'Баним')}
      {row('picks', 'Берём')}
      {edit && (
        <div className="row gap wrap plan-add">
          <input list="plan-heroes" placeholder="Герой" value={text} onChange={e => setText(e.target.value)} />
          <datalist id="plan-heroes">
            {a.d.heroes.map(h => (
              <option key={h.id} value={h.name} />
            ))}
          </datalist>
          {text.trim() && <span className={`small ${found ? 'good' : 'muted'}`}>{found ? found.name : 'не найден'}</span>}
          <button className="btn sm" disabled={!found} onClick={() => add('bans')}>
            + в баны
          </button>
          <button className="btn sm" disabled={!found} onClick={() => add('picks')}>
            + в пики
          </button>
        </div>
      )}
      {edit ? (
        <textarea className="notes" placeholder="Заметки: как драфтим против них" value={plan.notes ?? ''} onChange={e => save({ notes: e.target.value })} />
      ) : (
        plan.notes && <p className="team-notes small">{plan.notes}</p>
      )}
    </div>
  );
}
