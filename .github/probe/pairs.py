"""Линии и матчапы для конкретных пар героев (данные сайта)."""
import json
import urllib.request

HOST = 'https://siski.win'
H = {'x-access-code': '6329', 'User-Agent': 'probe'}


def get(path):
    with urllib.request.urlopen(urllib.request.Request(HOST + path, headers=H), timeout=60) as r:
        return json.loads(r.read().decode('utf-8'))


lanes = get('/api/sync?key=lanes') or {}
vs = (get('/api/sync?key=matchups') or {}).get('data') or {}
syn = (get('/api/sync?key=synergy') or {}).get('data') or {}
print('линии:', lanes.get('source'))
L, BP = lanes.get('data') or {}, lanes.get('byPos') or {}
N = {1: 'Anti-Mage', 5: 'Crystal Maiden', 36: 'Necrophos', 84: 'Ogre Magi', 101: 'Skywrath Mage'}


def cell(t, a, b):
    x = (t.get(str(a)) or {}).get(str(b))
    if x:
        return x[0], x[1] / x[0]
    y = (t.get(str(b)) or {}).get(str(a))
    if y:
        return y[0], 1 - y[1] / y[0]
    return None


def lane(a, b, pos=None):
    out = []
    c = cell(L, a, b)
    if c:
        out.append(f'все позиции: {c[1]*100:.1f}% ({c[0]} игр)')
    if pos:
        t = BP.get(str(pos)) or {}
        x = (t.get(str(a)) or {}).get(str(b))
        if x:
            out.append(f'{N[a]} на pos {pos}: {x[1]/x[0]*100:.1f}% ({x[0]} игр)')
    return '; '.join(out) or 'нет данных'


def pair(t, a, b):
    c = cell(t, a, b)
    return f'{c[1]*100:.1f}% ({c[0]} игр)' if c else 'нет данных'


print('\n== Лёгкая: Anti-Mage (1) + Crystal Maiden (5) против Necrophos (3) + Ogre Magi (4)')
for a, pa in ((1, 1), (5, 5)):
    for b in (36, 84):
        print(f'  линия {N[a]} vs {N[b]}: {lane(a, b, pa)} | матч {pair(vs, a, b)}')
print('  синергия AM+CM:', pair(syn, 1, 5), '| Necro+Ogre:', pair(syn, 36, 84))
print('\n== Мид: Necrophos (2) против Skywrath Mage (2)')
print('  линия Necrophos vs Skywrath:', lane(36, 101, 2), '| матч', pair(vs, 36, 101))
print('  линия Skywrath vs Necrophos:', lane(101, 36, 2))
