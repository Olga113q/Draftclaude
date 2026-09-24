import { useState } from 'react';
import { HeroImg, ratingClass, wrClass } from './HeroIcon';
import { Factors } from './Factors';
import { fmtInt, pct, signed, type Analyzer } from '../lib/analysis';
import { openHero } from '../lib/ui';
import type { Score } from '../lib/types';

/** Иконка героя с цифрой под ней — как в «Друзьях и врагах» Dota Plus */
export function HeroTile({ a, id, value, cls, title }: { a: Analyzer; id: number; value: string; cls?: string; title?: string }) {
  const h = a.hero(id);
  if (!h) return null;
  return (
    <div className="htile" title={title ?? h.name} onClick={() => openHero(id)}>
      <HeroImg hero={h} className="htile-img" />
      <span className={`htile-val ${cls ?? ''}`}>{value}</span>
    </div>
  );
}

export interface TileItem {
  id: number;
  value: string;
  cls?: string;
  title?: string;
}

export function TileRow({ a, label, items, empty }: { a: Analyzer; label: string; items: TileItem[]; empty?: string }) {
  if (!items.length && !empty) return null;
  return (
    <div className="tile-row">
      <div className="tile-label">{label}</div>
      <div className="tiles">
        {items.length ? items.map(x => <HeroTile key={x.id} a={a} {...x} />) : <span className="small muted">{empty}</span>}
      </div>
    </div>
  );
}

const deltaCls = (d: number) => (d >= 0.005 ? 'good' : d <= -0.005 ? 'bad' : 'muted');
const deltaText = (d: number) => `${signed(d * 100)}%`;

/** Друзья и враги: насколько герой лучше/хуже обычного с каждым союзником и против каждого врага */
export function FriendsFoes({ a, id, allies, enemies }: { a: Analyzer; id: number; allies: number[]; enemies: number[] }) {
  const al = allies.filter(x => x !== id);
  if (!al.length && !enemies.length) return null;
  const allyItems: TileItem[] = al.map(x => {
    const s = a.with(id, x);
    return s
      ? { id: x, value: deltaText(s.delta), cls: deltaCls(s.delta), title: `${a.heroName(x)}: вместе ${pct(s.wr)} в ${fmtInt(s.games)} играх` }
      : { id: x, value: '—', cls: 'muted' };
  });
  const enemyItems: TileItem[] = enemies.map(x => {
    const v = a.vs(id, x);
    return v
      ? { id: x, value: deltaText(v.delta), cls: deltaCls(v.delta), title: `Против ${a.heroName(x)}: ${pct(v.wr)} в ${fmtInt(v.games)} играх` }
      : { id: x, value: '—', cls: 'muted' };
  });
  return (
    <div className="friends-foes">
      <h3>Друзья и враги</h3>
      <TileRow a={a} label="Союзники" items={allyItems} empty="пока нет" />
      <TileRow a={a} label="Враги" items={enemyItems} empty="пока нет" />
    </div>
  );
}

/** Короткая оценка: рейтинг и факторы одной строкой, подробности — по кнопке */
export function ScoreChips({ score, title }: { score: Score; title: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="score-chips">
      <div className="sc-head">
        <span className={`sc-rating ${ratingClass(score.rating)}`}>{score.rating}</span>
        <div className="sc-body">
          <div className="sc-title">
            {title}
            {score.pos && <span className="muted"> · pos {score.pos}</span>}
          </div>
          <div className="sc-factors">
            {score.factors.map(f => (
              <span key={f.key} className={`sc-f ${f.points >= 0 ? 'pos' : 'neg'}`} title={f.detail}>
                {f.label} {signed(f.points, 0)}
              </span>
            ))}
          </div>
        </div>
        <button className="btn sm" onClick={() => setOpen(!open)}>
          {open ? 'Скрыть' : 'Почему'}
        </button>
      </div>
      {open && <Factors score={score} />}
    </div>
  );
}

/** Маленькие плашки «WR патч 51% · турнир 3–1» */
export function StatPills({ items }: { items: { label: string; value: string; wr?: number; title?: string }[] }) {
  if (!items.length) return null;
  return (
    <div className="stat-pills">
      {items.map(x => (
        <span key={x.label} className="stat-pill" title={x.title}>
          <span className="muted">{x.label}</span> <b className={x.wr != null ? wrClass(x.wr) : ''}>{x.value}</b>
        </span>
      ))}
    </div>
  );
}
