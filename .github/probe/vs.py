"""Пара героев: матч, линия по позициям, синергия. A, B, POS из окружения."""
import json
import os
import urllib.request

HOST = 'https://siski.win'
H = {'x-access-code': '6329', 'User-Agent': 'probe'}
A, B, POS = int(os.environ['A']), int(os.environ['B']), os.environ.get('POS', '2')


def get(path):
    with urllib.request.urlopen(urllib.request.Request(HOST + path, headers=H), timeout=60) as r:
        return json.loads(r.read().decode('utf-8'))


def cell(t, a, b):
    x = (t.get(str(a)) or {}).get(str(b))
    if x and x[0]:
        return x[0], x[1] / x[0]
    y = (t.get(str(b)) or {}).get(str(a))
    if y and y[0]:
        return y[0], 1 - y[1] / y[0]
    return None


heroes = get('/api/sync?key=heroes') or []
N = {h['id']: h['name'] for h in heroes if isinstance(h, dict)}
vs = (get('/api/sync?key=matchups') or {}).get('data') or {}
lanes = get('/api/sync?key=lanes') or {}
fmt = lambda c: f'{c[1]*100:.1f}% ({c[0]} игр)' if c else 'нет данных'
print(f'== {N[A]} против {N[B]}')
print('матч:', fmt(cell(vs, A, B)))
print('линия, все позиции:', fmt(cell(lanes.get('data') or {}, A, B)))
for p in ('1', '2', '3', '4', '5'):
    x = ((lanes.get('byPos') or {}).get(p) or {}).get(str(A), {}).get(str(B))
    if x and x[0]:
        print(f'линия, {N[A]} на pos {p}: {x[1]/x[0]*100:.1f}% ({x[0]} игр)')
    y = ((lanes.get('byPos') or {}).get(p) or {}).get(str(B), {}).get(str(A))
    if y and y[0]:
        print(f'линия, {N[B]} на pos {p}: {y[1]/y[0]*100:.1f}% ({y[0]} игр) — с его стороны')
