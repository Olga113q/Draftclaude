"""Хускар: его контрпики и кто из игроков команд на них играет (данные сайта + матчи турнира из Steam)."""
import json
import urllib.parse
import urllib.request
from collections import defaultdict

HOST = 'https://siski.win'
H = {'x-access-code': '6329', 'User-Agent': 'probe'}
LEAGUE = 20255
HUSKAR = 59
FOCUS = [47, 36, 68, 69, 21]  # Viper, Necrophos, Ancient Apparition, Doom, Windranger


def get(path):
    with urllib.request.urlopen(urllib.request.Request(HOST + path, headers=H), timeout=60) as r:
        return json.loads(r.read().decode('utf-8'))


heroes = get('/api/sync?key=heroes') or []
if isinstance(heroes, dict):
    heroes = heroes.get('data') or heroes.get('heroes') or list(heroes.values())
NAME = {h['id']: h.get('name') or h.get('localized_name') for h in heroes if isinstance(h, dict)}
vs = (get('/api/sync?key=matchups') or {}).get('data') or {}
lanes = get('/api/sync?key=lanes') or {}
L, BP = lanes.get('data') or {}, lanes.get('byPos') or {}


def cell(t, a, b):
    x = (t.get(str(a)) or {}).get(str(b))
    if x and x[0]:
        return x[0], x[1] / x[0]
    y = (t.get(str(b)) or {}).get(str(a))
    if y and y[0]:
        return y[0], 1 - y[1] / y[0]
    return None


def lane_txt(b):
    out = []
    for pos in ('2', '1'):
        x = ((BP.get(pos) or {}).get(str(HUSKAR)) or {}).get(str(b))
        if x and x[0] >= 100:
            out.append(f'линия Хускара pos {pos}: {x[1] / x[0] * 100:.0f}% ({x[0]})')
    return '; '.join(out)


print('== Хускар против героев (матч, пабы STRATZ): худшие для Хускара')
rows = []
for b in NAME:
    c = cell(vs, HUSKAR, b)
    if c and c[0] >= 150 and b != HUSKAR:
        rows.append((c[1], c[0], b))
rows.sort()
for wr, g, b in rows[:20]:
    print(f'  {NAME[b]:<20} Хускар {wr * 100:.1f}% ({g} игр)  {lane_txt(b)}')
print('\nФокусные герои:')
for b in FOCUS:
    c = cell(vs, HUSKAR, b)
    print(f'  {NAME.get(b)}: Хускар {c[1] * 100:.1f}% ({c[0]} игр)' if c else f'  {NAME.get(b)}: нет данных', lane_txt(b))
counters = [b for _, _, b in rows[:12]]
focus = FOCUS + [b for b in counters if b not in FOCUS]

# Турнир из Steam: кто на каком герое
q = urllib.parse.urlencode({'method': 'GetMatchHistory', 'league_id': LEAGUE, 'matches_requested': 100})
tour = defaultdict(lambda: defaultdict(int))
try:
    ms = get('/api/steamapi?' + q).get('result', {}).get('matches', [])
    for m in ms:
        for p in m.get('players', []):
            if p.get('hero_id'):
                tour[p['account_id']][p['hero_id']] += 1
    print(f'\nТурнир {LEAGUE}: матчей {len(ms)}')
except Exception as e:
    print('Steam:', e)

teams = get('/api/sync?key=teams') or []
players = get('/api/sync?key=players') or {}
draft = get('/api/sync?key=draft') or {}
tid = {t['id']: t['name'] for t in teams}
print('Драфт на сайте: мы', tid.get(draft.get('ourTeamId')), '| соперник', tid.get(draft.get('enemyTeamId')))
print('Команды:', ', '.join(f"{t['name']}{' ★' if t.get('isMine') else ''} ({len(t['playerIds'])})" for t in teams))

for t in teams:
    if t.get('isMine'):
        continue
    print(f"\n######## {t['name']}")
    for a in t['playerIds']:
        p = players.get(str(a)) or {}
        tg = sum(tour[a].values())
        print(f"  игрок {p.get('name', a)} [{a}] турнир {tg} игр, позиции {p.get('posStats')}")
    for b in focus:
        lines = []
        for a in t['playerIds']:
            p = players.get(str(a)) or {}
            al = (p.get('heroes') or {}).get(str(b))
            r = (p.get('heroes60') or {}).get(str(b))
            tg = tour[a].get(b, 0)
            if (al and al.get('g', 0) >= 5) or (r and r.get('g', 0) >= 2) or tg:
                parts = []
                if al:
                    parts.append(f"всё время {al['g']} · {al['w'] / al['g'] * 100:.0f}%")
                if r:
                    parts.append(f"60 дн {r['g']} · {r['w'] / r['g'] * 100:.0f}%")
                if tg:
                    parts.append(f'турнир {tg}')
                lines.append(f"{p.get('name', a)}: " + ', '.join(parts))
        if lines:
            print(f'  {NAME.get(b)} → ' + ' | '.join(lines))
