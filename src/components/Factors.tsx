import { ratingClass, wrClass } from './HeroIcon';
import { pct, signed, fmtInt } from '../lib/analysis';
import type { Score } from '../lib/types';

/** Подробное объяснение рекомендации: вклад каждого фактора */
export function Factors({ score, title }: { score: Score; title?: string }) {
  const max = Math.max(8, ...score.factors.map(f => Math.abs(f.points)));
  return (
    <div className="factors">
      <div className="factors-head">
        {title && <strong>{title}</strong>}
        <span className={`pill ${ratingClass(score.rating)}`}>Рейтинг {score.rating}</span>
        {score.pos && <span className="pill">pos {score.pos}</span>}
        {score.wr != null && (
          <span className={`pill ${wrClass(score.wr)}`}>
            {pct(score.wr)} {score.wrLabel} ({fmtInt(score.wrGames)} игр)
          </span>
        )}
      </div>
      {score.factors.length === 0 && <p className="muted">Нет данных для оценки — загрузите статистику.</p>}
      {score.factors.map(f => (
        <div key={f.key} className="factor">
          <div className="factor-top">
            <span className="factor-label">{f.label}</span>
            <span className={`factor-pts ${f.points >= 0 ? 'pos' : 'neg'}`}>{signed(f.points)}</span>
          </div>
          <div className="factor-bar">
            <div
              className={f.points >= 0 ? 'pos' : 'neg'}
              style={{ width: `${(Math.abs(f.points) / max) * 50}%`, [f.points >= 0 ? 'left' : 'right']: '50%' }}
            />
          </div>
          <div className="factor-detail">{f.detail}</div>
        </div>
      ))}
    </div>
  );
}
