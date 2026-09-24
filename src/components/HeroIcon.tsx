import { useState } from 'react';
import type { Hero, Score } from '../lib/types';

const CDN = 'https://cdn.cloudflare.steamstatic.com';

export function heroImg(h: Hero) {
  return h.img ? CDN + h.img : `${CDN}/apps/dota2/images/dota_react/heroes/${h.key}.png`;
}

export function ratingClass(r: number) {
  if (r >= 70) return 'r-great';
  if (r >= 58) return 'r-good';
  if (r >= 45) return 'r-mid';
  return 'r-bad';
}

export function wrClass(wr: number) {
  if (wr >= 0.53) return 'wr-good';
  if (wr <= 0.47) return 'wr-bad';
  return 'wr-mid';
}

export function HeroImg({ hero, className }: { hero: Hero; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return <div className={'hero-fallback ' + (className ?? '')}>{hero.name.slice(0, 3)}</div>;
  }
  return <img className={className} src={heroImg(hero)} alt={hero.name} loading="lazy" onError={() => setFailed(true)} />;
}

interface Props {
  hero: Hero;
  score?: Score;
  wr?: number | null;
  selected?: boolean;
  disabled?: boolean;
  label?: string;
  onClick?: () => void;
  onDoubleClick?: () => void;
  onInfo?: () => void;
}

export function HeroIcon({ hero, score, wr, selected, disabled, label, onClick, onDoubleClick, onInfo }: Props) {
  const shownWr = score?.wr ?? wr ?? null;
  return (
    <div
      className={`hero-icon ${selected ? 'selected' : ''} ${disabled ? 'disabled' : ''}`}
      onClick={disabled ? undefined : onClick}
      onDoubleClick={disabled ? undefined : onDoubleClick}
      title={hero.name + (score ? ` — рейтинг ${score.rating}` : '')}
      role="button"
      tabIndex={0}
      onKeyDown={e => {
        if (e.key === 'Enter') onClick?.();
      }}
    >
      <HeroImg hero={hero} />
      {score && score.factors.length > 0 && !disabled && <span className={`badge rating ${ratingClass(score.rating)}`}>{score.rating}</span>}
      {shownWr != null && !disabled && (
        <span className={`badge wr ${wrClass(shownWr)}`} title={score?.wrLabel}>
          {(shownWr * 100).toFixed(1)}
        </span>
      )}
      {onInfo && (
        <button
          className="info-btn"
          title="Подробная статистика"
          onClick={e => {
            e.stopPropagation();
            onInfo();
          }}
        >
          i
        </button>
      )}
      <span className="hero-name">{label ?? hero.name}</span>
    </div>
  );
}
