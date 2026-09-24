import { useMemo, useState } from 'react';
import { HeroGrid } from '../components/HeroGrid';
import { useAnalyzer } from '../lib/hooks';
import { openHero } from '../lib/ui';
import { POSITIONS, type Pos, type Score } from '../lib/types';
import type { TeamCtx } from '../lib/analysis';

const EMPTY: TeamCtx = { picks: [], pos: {}, lineup: {}, open: [1, 2, 3, 4, 5], name: '' };

export function HeroesPage() {
  const a = useAnalyzer();
  const [pos, setPos] = useState<Pos | null>(null);

  // Рейтинг вне драфта: мета + пригодность к выбранной позиции
  const scores = useMemo(() => {
    const m = new Map<number, Score>();
    for (const h of a.d.heroes) m.set(h.id, a.scorePick(h.id, EMPTY, EMPTY, pos ?? undefined));
    return m;
  }, [a, pos]);

  const heroes = useMemo(
    () => (pos && a.hasPositions() ? a.d.heroes.filter(h => a.posFit(h.id, pos) >= 0.1) : a.d.heroes),
    [a, pos],
  );

  return (
    <div className="card">
      <div className="row between wrap">
        <h2>Герои Dota 2 <span className="muted small">{a.d.heroes.length}</span></h2>
        <div className="chips">
          <button className={`chip ${pos == null ? 'on' : ''}`} onClick={() => setPos(null)}>
            Все позиции
          </button>
          {POSITIONS.map(p => (
            <button key={p} className={`chip ${pos === p ? 'on' : ''}`} onClick={() => setPos(p)}>
              pos {p}
            </button>
          ))}
        </div>
      </div>
      <p className="muted small">
        На иконке: слева — рейтинг (мета{pos ? ` + пригодность к pos ${pos}` : ''}), справа — винрейт на выбранных рангах. Нажмите на героя для подробностей.
      </p>
      <HeroGrid heroes={heroes} scores={scores} onSelect={openHero} onInfo={openHero} />
    </div>
  );
}
