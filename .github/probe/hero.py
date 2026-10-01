"""Против кого хорош герой: матч (пабы STRATZ) и линия на выбранной позиции. HERO и POS из окружения."""
import json
import os
import urllib.request

HOST = 'https://siski.win'
H = {'x-access-code': '6329', 'User-Agent': 'probe'}
HERO = int(os.environ.get('HERO', '36'))
POS = os.environ.get('POS', '1')


def get(path):
    with urllib.request.urlopen(urllib.request.Request(HOST + path, headers=H), timeout=60) as r:
        return json.loads(r.read().decode('utf-8'))


heroes = get('/api/sync?key=heroes') or []
if isinstance(heroes, dict):
    heroes = heroes.get('data') or list(heroes.values())
NAME = {h['id']: h.get('name') for h in heroes if isinstance(h, dict)}
vs = (get('/api/sync?key=matchups') or {}).get('data') or {}
syn = (get('/api/sync?key=synergy') or {}).get('data') or {}
lanes = get('/api/sync?key=lanes') or {}
BP = (lanes.get('byPos') or {}).get(POS) or {}
meta = get('/api/sync?key=heroStats') or {}


def cell(t, a, b):
    x = (t.get(str(a)) or {}).get(str(b))
    if x and x[0]:
        return x[0], x[1] / x[0]
    y = (t.get(str(b)) or {}).get(str(a))
    if y and y[0]:
        return y[0], 1 - y[1] / y[0]
    return None


pos = get('/api/sync?key=positions') or {}
r = (pos.get('data') or {}).get(str(HERO))
if r:
    tot = sum(r['g']) or 1
    print(NAME[HERO], 'позиции:', ', '.join(f"pos{i+1} {r['g'][i]*100/tot:.1f}%" + (f" WR {r['w'][i]/r['g'][i]*100:.1f}%" if r.get('w') and r['g'][i] else '') for i in range(5)))

rows = []
for b in NAME:
    c = cell(vs, HERO, b)
    if c and c[0] >= 150 and b != HERO:
        rows.append((c[1], c[0], b))
rows.sort(reverse=True)
print(f'\n== {NAME[HERO]}: лучшие матчапы (матч)')
for wr, g, b in rows[:20]:
    print(f'  {NAME[b]:<20} {wr*100:.1f}% ({g})')
print(f'\n== {NAME[HERO]}: худшие матчапы (матч)')
for wr, g, b in rows[-12:][::-1]:
    print(f'  {NAME[b]:<20} {wr*100:.1f}% ({g})')

me = BP.get(str(HERO)) or {}
lrows = sorted(((v[1] / v[0], v[0], int(b)) for b, v in me.items() if v[0] >= 100), reverse=True)
print(f'\n== Линия {NAME[HERO]} на pos {POS}: лучшие')
for wr, g, b in lrows[:15]:
    m = cell(vs, HERO, b)
    print(f'  {NAME.get(b, b):<20} линия {wr*100:.0f}% ({g})  матч {m[1]*100:.0f}%' if m else f'  {NAME.get(b, b):<20} линия {wr*100:.0f}% ({g})')
print(f'\n== Линия {NAME[HERO]} на pos {POS}: худшие')
for wr, g, b in lrows[-10:][::-1]:
    print(f'  {NAME.get(b, b):<20} линия {wr*100:.0f}% ({g})')

srows = sorted(((c[1], c[0], b) for b in NAME if b != HERO and (c := cell(syn, HERO, b)) and c[0] >= 150), reverse=True)
print(f'\n== {NAME[HERO]}: лучшие союзники')
for wr, g, b in srows[:10]:
    print(f'  {NAME[b]:<20} {wr*100:.1f}% ({g})')

# Наши игроки на героях, против которых этот герой хуже всего (линия на POS и матч)
TEAM = os.environ.get('TEAM')
if TEAM:
    teams = get('/api/sync?key=teams') or []
    players = get('/api/sync?key=players') or {}
    team = next((t for t in teams if t['name'] == TEAM), None)
    bad = [b for _, _, b in lrows[-12:]] + [b for _, _, b in rows[-12:]]
    seen = []
    print(f'\n== Кто из «{TEAM}» играет контрпики {NAME[HERO]} (пабы: игр, винрейт)')
    for b in bad:
        if b in seen:
            continue
        seen.append(b)
        line = []
        for a in (team or {}).get('playerIds', []):
            p = players.get(str(a)) or {}
            h = (p.get('heroes') or {}).get(str(b))
            if h and h['g'] >= 8:
                line.append(f"{p.get('name')}: {h['g']} · {h['w']*100//h['g']}%")
        if line:
            print(f'  {NAME.get(b)} → ' + ' | '.join(line))
