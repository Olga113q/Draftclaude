"""Сводка общих данных сайта (синхронизация) и отчёт «Проверить STRATZ»."""
import json
import urllib.request

HOST = 'https://siski.win'
H = {'x-access-code': '6329', 'User-Agent': 'probe'}


def get(path):
    req = urllib.request.Request(HOST + path, headers=H)
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode('utf-8'))


def cells(table):
    n = pairs = 0
    games = []
    for a, row in (table or {}).items():
        for b, c in row.items():
            pairs += 1
            games.append(c[0])
    games.sort()
    med = games[len(games) // 2] if games else 0
    return f'пар {pairs}, игр в паре: медиана {med}, макс {games[-1] if games else 0}'


manifest = get('/api/sync')['manifest']
print('manifest:', json.dumps(manifest))
for key in ('matchups', 'synergy', 'lanes', 'positions'):
    ds = get('/api/sync?key=' + key)
    if not ds:
        print(f'{key}: нет')
        continue
    data = ds.get('data')
    extra = cells(data) if key != 'positions' else f'героев {len(data or {})}'
    print(f"{key}: source={ds.get('source')!r} note={ds.get('note')!r} {extra}")
tours = get('/api/sync?key=tournaments') or {}
for lid, t in tours.items():
    ms = t.get('matches', [])
    withpos = sum(1 for m in ms if any(p.get('p') for p in m.get('players', [])))
    withpb = sum(1 for m in ms if m.get('pb'))
    print(f"турнир {lid} {t.get('name')!r}: матчей {len(ms)}, с позициями {withpos}, с пиками/банами {withpb}, "
          f"source={t.get('source')!r}, posMatches={t.get('posMatches')} posNote={t.get('posNote')!r}")
site = get('/api/debug').get('site')
print('\n== Отчёт сайта (Проверить STRATZ)')
print(json.dumps(site, ensure_ascii=False, indent=1)[:12000])
