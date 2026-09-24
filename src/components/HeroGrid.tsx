import { useMemo, useState } from 'react';
import { HeroIcon } from './HeroIcon';
import { ATTR_NAMES, type Attr, type Hero, type Score } from '../lib/types';

interface Props {
  heroes: Hero[];
  scores?: Map<number, Score>;
  wr?: (id: number) => number | null;
  disabled?: Set<number>;
  selected?: number | null;
  onSelect?: (id: number) => void;
  onConfirm?: (id: number) => void;
  onInfo?: (id: number) => void;
  /** Режим сортировки по умолчанию */
  defaultSort?: 'attr' | 'rating' | 'name' | 'wr';
}

const ATTRS: Attr[] = ['str', 'agi', 'int', 'all'];

export function HeroGrid({ heroes, scores, wr, disabled, selected, onSelect, onConfirm, onInfo, defaultSort = 'attr' }: Props) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'attr' | 'rating' | 'name' | 'wr'>(defaultSort);
  const [hideTaken, setHideTaken] = useState(false);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return heroes.filter(h => {
      if (hideTaken && disabled?.has(h.id)) return false;
      if (!s) return true;
      return h.name.toLowerCase().includes(s) || h.key.includes(s) || initials(h.name).startsWith(s);
    });
  }, [heroes, q, hideTaken, disabled]);

  const getWr = (id: number) => scores?.get(id)?.wr ?? wr?.(id) ?? null;
  const sorted = useMemo(() => {
    const arr = [...filtered];
    if (sort === 'rating' && scores) arr.sort((a, b) => (scores.get(b.id)?.raw ?? -99) - (scores.get(a.id)?.raw ?? -99));
    else if (sort === 'wr') arr.sort((a, b) => (getWr(b.id) ?? 0) - (getWr(a.id) ?? 0));
    else arr.sort((a, b) => a.name.localeCompare(b.name));
    return arr;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, sort, scores, wr]);

  const icon = (h: Hero) => (
    <HeroIcon
      key={h.id}
      hero={h}
      score={scores?.get(h.id)}
      wr={wr?.(h.id)}
      disabled={disabled?.has(h.id)}
      selected={selected === h.id}
      onClick={() => (onSelect ? onSelect(h.id) : onInfo?.(h.id))}
      onDoubleClick={() => onConfirm?.(h.id)}
      onInfo={onInfo ? () => onInfo(h.id) : undefined}
    />
  );

  return (
    <div className="hero-grid-wrap">
      <div className="grid-toolbar">
        <input
          className="search"
          placeholder="Поиск героя (напр. «am», «pudge»)…"
          value={q}
          onChange={e => setQ(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && sorted.length) {
              const first = sorted.find(h => !disabled?.has(h.id));
              if (first) onSelect ? onSelect(first.id) : onInfo?.(first.id);
            }
          }}
        />
        <select value={sort} onChange={e => setSort(e.target.value as typeof sort)}>
          <option value="attr">По атрибутам</option>
          {scores && <option value="rating">По рейтингу</option>}
          <option value="wr">По винрейту</option>
          <option value="name">По алфавиту</option>
        </select>
        {disabled && (
          <label className="check">
            <input type="checkbox" checked={hideTaken} onChange={e => setHideTaken(e.target.checked)} /> скрыть занятых
          </label>
        )}
      </div>
      {sort === 'attr' ? (
        ATTRS.map(a => {
          const list = sorted.filter(h => h.attr === a);
          if (!list.length) return null;
          return (
            <section key={a} className={`attr-group attr-${a}`}>
              <h4>
                {ATTR_NAMES[a]} <span className="muted">{list.length}</span>
              </h4>
              <div className="hero-grid">{list.map(icon)}</div>
            </section>
          );
        })
      ) : (
        <div className="hero-grid">{sorted.map(icon)}</div>
      )}
      {!sorted.length && <p className="muted">Ничего не найдено</p>}
    </div>
  );
}

function initials(name: string) {
  return name
    .toLowerCase()
    .split(/[\s-]+/)
    .map(w => w[0])
    .join('');
}
