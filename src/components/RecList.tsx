import { useState } from 'react';
import { HeroImg, ratingClass, wrClass } from './HeroIcon';
import { Factors } from './Factors';
import { signed } from '../lib/analysis';
import type { Analyzer } from '../lib/analysis';
import { openHero } from '../lib/ui';
import type { Score } from '../lib/types';

interface Props {
  a: Analyzer;
  scores: Score[];
  actionLabel?: string;
  onAction?: (s: Score) => void;
  empty?: string;
}

export function RecList({ a, scores, actionLabel, onAction, empty }: Props) {
  const [open, setOpen] = useState<number | null>(null);
  scores = scores.filter(s => s.factors.length > 0);
  if (!scores.length) return <p className="muted small">{empty ?? 'Нет рекомендаций'}</p>;
  return (
    <ol className="rec-list">
      {scores.map((s, i) => {
        const h = a.hero(s.heroId);
        if (!h) return null;
        const top = s.factors.filter(f => Math.abs(f.points) >= 1).slice(0, 3);
        const expanded = open === s.heroId;
        return (
          <li key={s.heroId} className={expanded ? 'expanded' : ''}>
            <div className="rec-row" onClick={() => setOpen(expanded ? null : s.heroId)}>
              <span className="rec-n">{i + 1}</span>
              <HeroImg hero={h} className="rec-img" />
              <div className="rec-main">
                <div className="rec-name">
                  {h.name}{' '}
                  {s.pos && a.hasPositions() && (
                    <span className="muted small" title="Доля игр героя на этой позиции (STRATZ)">
                      pos {s.pos} · {Math.round(a.posShare(h.id, s.pos).share * 100)}%
                    </span>
                  )}
                </div>
                <div className="rec-tags">
                  {top.map(f => (
                    <span key={f.key} className={`tag ${f.points >= 0 ? 'pos' : 'neg'}`}>
                      {f.label} {signed(f.points, 0)}
                    </span>
                  ))}
                </div>
              </div>
              <div className="rec-nums">
                <span className={`pill ${ratingClass(s.rating)}`}>{s.rating}</span>
                {s.wr != null && <span className={`small ${wrClass(s.wr)}`}>{(s.wr * 100).toFixed(1)}%</span>}
              </div>
            </div>
            {expanded && (
              <div className="rec-detail">
                <Factors score={s} />
                <div className="row gap">
                  {onAction && actionLabel && (
                    <button className="btn primary" onClick={() => onAction(s)}>
                      {actionLabel} {h.name}
                    </button>
                  )}
                  <button className="btn" onClick={() => openHero(s.heroId)}>
                    Подробная статистика
                  </button>
                </div>
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
