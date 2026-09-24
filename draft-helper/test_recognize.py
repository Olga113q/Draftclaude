"""Проверка распознавания на синтетических кадрах: python test_recognize.py"""

import sys as _sys
for _s in (_sys.stdout, _sys.stderr):
    try:
        _s.reconfigure(encoding='utf-8', errors='replace')  # кириллица в консоли Windows
    except Exception:
        pass
import numpy as np
import cv2
from recognize import ORDER, A_STEPS, B_STEPS, SKIPPED, HeroMatcher, learn_layout, read_draft

rng = np.random.default_rng(1)


def fake_hero(seed):
    r = np.random.default_rng(seed)
    img = r.integers(0, 255, (18, 32, 3), dtype=np.uint8)
    img = cv2.resize(img, (256, 144), interpolation=cv2.INTER_CUBIC)
    for _ in range(6):
        c = tuple(int(v) for v in r.integers(0, 255, 3))
        cv2.circle(img, (int(r.integers(0, 256)), int(r.integers(0, 144))), int(r.integers(10, 50)), c, -1)
    return cv2.GaussianBlur(img, (5, 5), 0)


HEROES = {i: fake_hero(i) for i in range(1, 60)}


def slot_rects(a_left, W=1920, H=1080):
    lx, rx = 1420, 1585
    rects = {}
    bottom = {True: 0, False: 0}
    for i, (is_a, t) in enumerate(ORDER):
        left = is_a == a_left
        w, h = (85, 48) if t == 'p' else (85, 26)
        y = max(225 + i * 26 - h // 2, bottom[left] + 6)
        bottom[left] = y + h
        rects[i] = (lx if left else rx, y, w, h)
    return rects


def cover(img, w, h, crop_top=0.25):
    s = max(w / 256, h / 144)
    big = cv2.resize(img, (round(256 * s), round(144 * s)))
    y0 = int((big.shape[0] - h) * crop_top)
    x0 = (big.shape[1] - w) // 2
    return big[y0:y0 + h, x0:x0 + w]


def render(actions, a_left, our='radiant', active=True):
    W, H = 1920, 1080
    img = np.full((H, W, 3), (60, 45, 35), np.uint8)
    # зелёная подсветка своей стороны
    gx = 1360 if our == 'radiant' else 1530
    img[190:880, gx:gx + 170] = (40, 110, 40)
    rects = slot_rects(a_left)
    for i in range(24):
        x, y, w, h = rects[i]
        if i < len(actions):
            hid = actions[i]
            if hid == SKIPPED:
                img[y:y + h, x:x + w] = 8
                continue
            c = cover(HEROES[hid], w, h)
            if ORDER[i][1] == 'b':
                c = cv2.cvtColor(cv2.cvtColor(c, cv2.COLOR_BGR2GRAY), cv2.COLOR_GRAY2BGR)
                cv2.line(c, (2, 2), (20, h - 2), (0, 0, 255), 3)
                cv2.line(c, (20, 2), (2, h - 2), (0, 0, 255), 3)
            img[y:y + h, x:x + w] = c
        elif i == len(actions) and active:
            img[y:y + h, x:x + w] = (110, 95, 80)
            cv2.putText(img, 'BAN', (x + 20, y + h - 8), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (230, 230, 230), 1)
        else:
            img[y:y + h, x:x + w] = 5
    # шум сжатия
    img = cv2.imdecode(cv2.imencode('.jpg', img, [cv2.IMWRITE_JPEG_QUALITY, 85])[1], 1)
    return img


m = HeroMatcher(HEROES)
ok = True
for a_left in (True, False):
    start = render([], a_left)
    lay = learn_layout(start)
    assert lay is not None, 'раскладка не найдена'
    assert lay.a_left == a_left, 'не та сторона первого пика'
    exp = slot_rects(a_left)
    err = max(abs(lay.rects[i].y - exp[i][1]) for i in range(24))
    print('a_left', a_left, 'max y error', err)
    assert err <= 6
    seq = list(rng.choice(np.arange(1, 60), 24, replace=False))
    seq = [int(x) for x in seq]
    for n in (1, 5, 9, 14, 24):
        acts = seq[:n]
        if n >= 7:
            acts = acts.copy()
            acts[5] = SKIPPED  # пропущенный бан
        frame = render(acts, a_left, our='dire' if a_left else 'radiant', active=n < 24)
        r = read_draft(frame, lay, m)
        good = r.actions == acts
        ok &= good
        print(f'  шагов {n}: {"OK" if good else "ОШИБКА"} our_side={r.our_side}', '' if good else (r.actions, acts))
        assert r.our_side == ('dire' if a_left else 'radiant')
# Как в лобби с ботами: первый пик справа, боты (команда A) не банят — их баны пустые
lay = learn_layout(render([], False))
bot = [SKIPPED, SKIPPED, 11, 12, SKIPPED, 13, 14, 15, 16]
r = read_draft(render(bot, False, our='radiant'), lay, m)
print('  боты без банов:', 'OK' if r.actions == bot else ('ОШИБКА', r.actions))
ok &= r.actions == bot

# Один герой дважды быть не может: второе вхождение отбрасывается
dup = [21, 22, 23, 24, 25, 26, 27, 21]
r = read_draft(render(dup, True), learn_layout(render([], True)), m)
print('  повтор героя:', 'OK' if r.actions.count(21) == 1 else ('ОШИБКА', r.actions))
ok &= r.actions.count(21) == 1

print('Все проверки пройдены' if ok else 'Есть ошибки')
if not ok:
    raise SystemExit(1)
