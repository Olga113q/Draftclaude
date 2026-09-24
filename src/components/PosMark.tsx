/**
 * Маленькая отметка позиции: на какой позиции игрок играет героя (по матчам STRATZ).
 * Вторая позиция показывается, если на ней не меньше трети игр: «3/4».
 */
export function PosMark({ pos }: { pos?: number[] }) {
  if (!pos) return null;
  const total = pos.reduce((x, y) => x + y, 0);
  if (!total) return null;
  const order = pos.map((g, i) => ({ g, p: i + 1 })).filter(x => x.g).sort((a, b) => b.g - a.g);
  const shown = order.filter((x, i) => i === 0 || (i === 1 && x.g / total >= 0.33));
  const title = 'Позиции: ' + order.map(x => `pos ${x.p} — ${x.g}`).join(', ');
  return (
    <span className="pos-mark" title={title}>
      {shown.map(x => x.p).join('/')}
    </span>
  );
}
