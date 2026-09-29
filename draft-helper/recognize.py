"""
Распознавание драфта Captain's Mode по скриншоту Dota 2.

Читается панель справа («Силы света» / «Силы тьмы»): 24 ячейки, по 12 на сторону.
Пустые ячейки — чёрные прямоугольники; по ним определяется раскладка. Заполненные
ячейки сравниваются с картинками героев (баны серые с красным крестом слева).
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

import cv2
import numpy as np

# Порядок CM (патч 7.34+): True — ход команды с первым пиком (A), тип хода.
ORDER = [
    (True, 'b'), (True, 'b'), (False, 'b'), (False, 'b'), (True, 'b'), (False, 'b'), (False, 'b'),
    (True, 'p'), (False, 'p'),
    (True, 'b'), (True, 'b'), (False, 'b'),
    (False, 'p'), (True, 'p'), (True, 'p'), (False, 'p'), (False, 'p'), (True, 'p'),
    (True, 'b'), (False, 'b'), (True, 'b'), (False, 'b'),
    (True, 'p'), (False, 'p'),
]
A_STEPS = [i for i, (a, _) in enumerate(ORDER) if a]
B_STEPS = [i for i, (a, _) in enumerate(ORDER) if not a]
A_TYPES = [ORDER[i][1] for i in A_STEPS]
B_TYPES = [ORDER[i][1] for i in B_STEPS]
SKIPPED = -1  # пустой бан (время вышло / боты не банят)


@dataclass
class Rect:
    x: int
    y: int
    w: int
    h: int

    @property
    def cx(self) -> float:
        return self.x + self.w / 2

    @property
    def cy(self) -> float:
        return self.y + self.h / 2

    def to_list(self):
        return [self.x, self.y, self.w, self.h]


@dataclass
class Layout:
    """Раскладка ячеек: для каждого шага драфта (0..23) — прямоугольник и сторона."""
    rects: list[Rect]
    a_left: bool  # команда с первым пиком слева (Radiant)
    size: tuple[int, int]  # ширина, высота кадра

    def to_json(self):
        return {'rects': [r.to_list() for r in self.rects], 'a_left': self.a_left, 'size': list(self.size)}

    @staticmethod
    def from_json(d) -> 'Layout':
        return Layout([Rect(*r) for r in d['rects']], d['a_left'], tuple(d['size']))


# ---------------------------------------------------------------------------
# Поиск ячеек
# ---------------------------------------------------------------------------

def panel_roi(w: int, h: int) -> tuple[int, int, int, int]:
    """Область правой панели драфта (с запасом). Интерфейс Dota привязан к высоте кадра, панель — к правому краю."""
    x0 = int(w - h * 0.62)
    x1 = int(w - h * 0.06)
    y0 = int(h * 0.12)
    y1 = int(h * 0.88)
    return max(0, x0), y0, min(w, x1), y1


def find_empty_slots(img: np.ndarray) -> list[Rect]:
    """Чёрные прямоугольники пустых ячеек в панели."""
    h, w = img.shape[:2]
    x0, y0, x1, y1 = panel_roi(w, h)
    roi = img[y0:y1, x0:x1]
    mask = (roi.max(axis=2) < 28).astype(np.uint8) * 255
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    n, _, stats, _ = cv2.connectedComponentsWithStats(mask, 8)
    out = []
    for i in range(1, n):
        x, y, rw, rh, area = stats[i]
        if not (0.03 * h <= rw <= 0.14 * h and 0.012 * h <= rh <= 0.09 * h):
            continue
        if not (1.2 <= rw / rh <= 5.5):
            continue
        if area / (rw * rh) < 0.8:
            continue
        out.append(Rect(int(x + x0), int(y + y0), int(rw), int(rh)))
    return out


def split_columns(rects: list[Rect]) -> tuple[list[Rect], list[Rect]]:
    if not rects:
        return [], []
    xs = sorted(r.cx for r in rects)
    # Самый большой разрыв по X делит на две колонки
    gaps = [(xs[i + 1] - xs[i], i) for i in range(len(xs) - 1)]
    if not gaps or max(gaps)[0] < 20:
        mid = xs[0] + 1e9
    else:
        g, i = max(gaps)
        mid = (xs[i] + xs[i + 1]) / 2
    left = sorted([r for r in rects if r.cx < mid], key=lambda r: r.y)
    right = sorted([r for r in rects if r.cx >= mid], key=lambda r: r.y)
    return left, right


def classify_heights(rects: list[Rect]) -> list[str]:
    """Баны ниже пиков: делим высоты на две группы."""
    if not rects:
        return []
    hs = sorted(r.h for r in rects)
    lo, hi = hs[0], hs[-1]
    if hi - lo < max(4, lo * 0.25):
        return ['b'] * len(rects)
    thr = (lo + hi) / 2
    return ['p' if r.h > thr else 'b' for r in rects]


def fit_column(col: list[Rect], types: list[str]) -> list[Rect] | None:
    """
    Достраивает колонку до 12 ячеек по шаблону типов (ban/pick).
    Раскладка учится в начале драфта, поэтому не видны (заняты героем или кнопкой)
    только самые первые ходы колонки — их и достраиваем сверху.
    """
    n = len(types)
    k = n - len(col)
    if k < 0 or k > 5:
        return None
    got = classify_heights(col)
    rest = types[k:]
    if len(set(got)) > 1 and got != rest:
        return None
    if len(set(got)) == 1 and 'p' in rest and 'b' in rest:
        # Все одного размера — нельзя проверить типы, но число ячеек совпало
        pass
    if k == 0:
        return col
    ban = [r for r, t in zip(col, rest) if t == 'b']
    pick = [r for r, t in zip(col, rest) if t == 'p']
    bw = int(np.median([r.w for r in ban])) if ban else col[0].w
    bh = int(np.median([r.h for r in ban])) if ban else col[0].h
    pw = int(np.median([r.w for r in pick])) if pick else bw
    ph = int(np.median([r.h for r in pick])) if pick else int(bh * 1.7)
    x_center = float(np.median([r.cx for r in col]))
    gaps = [col[i + 1].y - (col[i].y + col[i].h) for i in range(len(col) - 1)]
    gap = int(np.median([g for g in gaps if g >= 0])) if gaps else 6
    top: list[Rect] = []
    y_next = col[0].y
    for ti in range(k - 1, -1, -1):
        w_, h_ = (pw, ph) if types[ti] == 'p' else (bw, bh)
        y = y_next - gap - h_
        top.insert(0, Rect(int(x_center - w_ / 2), int(y), w_, h_))
        y_next = y
    return top + col


def learn_layout(img: np.ndarray) -> Layout | None:
    """Раскладка по кадру в начале драфта (почти все ячейки пустые)."""
    empties = find_empty_slots(img)
    if len(empties) < 18:
        return None
    left, right = split_columns(empties)
    h, w = img.shape[:2]
    for a_left in (True, False):
        a_col, b_col = (left, right) if a_left else (right, left)
        fa = fit_column(a_col, A_TYPES)
        fb = fit_column(b_col, B_TYPES)
        if fa and fb:
            rects: list[Rect | None] = [None] * 24
            for i, s in enumerate(A_STEPS):
                rects[s] = fa[i]
            for i, s in enumerate(B_STEPS):
                rects[s] = fb[i]
            return Layout(rects, a_left, (w, h))  # type: ignore[arg-type]
    return None


# ---------------------------------------------------------------------------
# Герои
# ---------------------------------------------------------------------------

class HeroMatcher:
    """Сравнение ячейки с картинками героев (256×144, как на CDN Dota)."""

    def __init__(self, heroes: dict[int, np.ndarray]):
        self.gray = {hid: cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) for hid, img in heroes.items()}
        self.cache: dict[tuple[int, int], dict[int, np.ndarray]] = {}

    def _scaled(self, w: int, h: int) -> dict[int, np.ndarray]:
        key = (w, h)
        if key not in self.cache:
            out = {}
            for hid, g in self.gray.items():
                th, tw = g.shape
                # Картинка героя масштабируется так, чтобы накрыть ячейку целиком
                s = max(w / tw, h / th) * 1.04
                out[hid] = cv2.resize(g, (max(w, round(tw * s)), max(h, round(th * s))), interpolation=cv2.INTER_AREA)
            self.cache[key] = out
        return self.cache[key]

    def match(self, crop: np.ndarray, is_ban: bool) -> tuple[int | None, float, float]:
        """Лучший герой, его оценка и отрыв от второго."""
        g = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
        h, w = g.shape
        pad = max(2, round(h * 0.08))
        g = g[pad:h - pad, pad:w - pad]
        h, w = g.shape
        if h < 6 or w < 10:
            return None, 0.0, 0.0
        x0 = int(w * 0.3) if is_ban else 0  # слева на бане красный крест
        templ = g[:, x0:]
        scores = []
        for hid, big in self._scaled(w, h).items():
            src = big[:, x0:] if big.shape[1] == w else big
            if src.shape[0] < templ.shape[0] or src.shape[1] < templ.shape[1]:
                continue
            r = cv2.matchTemplate(src, templ, cv2.TM_CCOEFF_NORMED)
            scores.append((float(r.max()), hid))
        if not scores:
            return None, 0.0, 0.0
        scores.sort(reverse=True)
        best, second = scores[0], scores[1] if len(scores) > 1 else (0.0, None)
        return best[1], best[0], best[0] - second[0]


# ---------------------------------------------------------------------------
# Чтение состояния
# ---------------------------------------------------------------------------

@dataclass
class DraftRead:
    actions: list[int]
    radiant_first: bool
    our_side: str | None  # 'radiant' | 'dire' | None
    details: list[dict] = field(default_factory=list)


def is_empty(crop: np.ndarray) -> bool:
    return (crop.max(axis=2) < 32).mean() > 0.7


def our_side(img: np.ndarray, layout: Layout) -> str | None:
    """Своя сторона подсвечена зелёным фоном."""
    def greenness(rects: list[Rect]) -> float:
        xs = [r.x for r in rects] + [r.x + r.w for r in rects]
        ys = [r.y for r in rects] + [r.y + r.h for r in rects]
        x0, x1, y0, y1 = min(xs) - 12, max(xs) + 12, min(ys), max(ys)
        area = img[max(0, y0):y1, max(0, x0):x1].astype(np.int32)
        if area.size == 0:
            return 0.0
        b, g, r = area[..., 0], area[..., 1], area[..., 2]
        bright = area.max(axis=2) > 30
        return float(((g - np.maximum(r, b)) * bright).sum() / max(1, bright.sum()))

    a_rects = [layout.rects[i] for i in A_STEPS]
    b_rects = [layout.rects[i] for i in B_STEPS]
    left, right = (a_rects, b_rects) if layout.a_left else (b_rects, a_rects)
    gl, gr = greenness(left), greenness(right)
    if max(gl, gr) < 8 or abs(gl - gr) < 6:
        return None
    return 'radiant' if gl > gr else 'dire'


def is_hover(img: np.ndarray, r) -> bool:
    """
    Текущий ход: Dota показывает в ячейке героя, на которого капитан только навёл курсор, и обводит её голубой рамкой.
    Это ещё не пик/бан — такую ячейку не считаем.
    """
    h, w = img.shape[:2]
    x0, y0, x1, y1 = r.x - 2, r.y - 2, r.x + r.w + 2, r.y + r.h + 2
    if x0 < 0 or y0 < 0 or x1 >= w or y1 >= h:
        return False
    ring = np.concatenate([img[y0, x0:x1], img[y1, x0:x1], img[y0:y1, x0], img[y0:y1, x1]]).astype(float)
    b, g, rr = ring.mean(axis=0)
    return (b + g + rr) / 3 >= 70 and b - rr >= 25


def read_draft(img: np.ndarray, layout: Layout, matcher: HeroMatcher, min_score: float = 0.5) -> DraftRead:
    states: list[tuple[str, int | None, float]] = []
    details = []
    for i, r in enumerate(layout.rects):
        crop = img[r.y:r.y + r.h, r.x:r.x + r.w]
        if crop.size == 0 or is_empty(crop):
            states.append(('empty', None, 0.0))
            continue
        if is_hover(img, r):
            states.append(('other', None, 0.0))  # наведение на героя, ход ещё не сделан
            details.append({'step': i + 1, 'hover': True})
            continue
        g = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
        if g.std() < 18:
            # Однотонная ячейка — кнопка «Выбор/Запрет» или затемнение, а не герой
            states.append(('other', None, 0.0))
            continue
        hid, score, margin = matcher.match(crop, ORDER[i][1] == 'b')
        if hid is not None and score >= min_score and margin >= 0.02:
            states.append(('hero', hid, score))
        else:
            states.append(('other', None, score))  # кнопка «Выбор/Запрет» или анимация
        details.append({'step': i + 1, 'hero': hid, 'score': round(score, 3), 'margin': round(margin, 3)})
    # Один герой не может быть в драфте дважды: оставляем самое уверенное совпадение
    best_for: dict[int, int] = {}
    for i, (kind, hid, score) in enumerate(states):
        if kind == 'hero':
            j = best_for.get(hid)
            if j is None or score > states[j][2]:
                if j is not None:
                    states[j] = ('other', None, states[j][2])
                best_for[hid] = i
            else:
                states[i] = ('other', None, score)
    last = max((i for i, s in enumerate(states) if s[0] == 'hero'), default=-1)
    actions = [s[1] if s[0] == 'hero' else SKIPPED for s in states[:last + 1]]
    return DraftRead(actions, radiant_first=layout.a_left, our_side=our_side(img, layout), details=details)


def draw_debug(img: np.ndarray, layout: Layout | None, read: DraftRead | None, names: dict[int, str]) -> np.ndarray:
    out = img.copy()
    h, w = img.shape[:2]
    x0, y0, x1, y1 = panel_roi(w, h)
    cv2.rectangle(out, (x0, y0), (x1, y1), (255, 255, 0), 1)
    if layout:
        for i, r in enumerate(layout.rects):
            color = (0, 200, 255) if ORDER[i][1] == 'p' else (200, 200, 200)
            cv2.rectangle(out, (r.x, r.y), (r.x + r.w, r.y + r.h), color, 2)
            label = str(i + 1)
            if read and i < len(read.actions):
                a = read.actions[i]
                label += ' ' + (names.get(a, str(a)) if a != SKIPPED else '-')
            cv2.putText(out, label, (r.x, r.y - 3), cv2.FONT_HERSHEY_SIMPLEX, 0.4, color, 1, cv2.LINE_AA)
    return out


def save_layout(path: Path, layout: Layout):
    data = {}
    if path.exists():
        try:
            data = json.loads(path.read_text('utf-8'))
        except Exception:
            data = {}
    key = f"{layout.size[0]}x{layout.size[1]}:{'A-left' if layout.a_left else 'A-right'}"
    data[key] = layout.to_json()
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1), 'utf-8')


def load_layouts(path: Path, size: tuple[int, int]) -> list[Layout]:
    if not path.exists():
        return []
    try:
        data = json.loads(path.read_text('utf-8'))
    except Exception:
        return []
    return [Layout.from_json(v) for k, v in data.items() if k.startswith(f'{size[0]}x{size[1]}:')]
