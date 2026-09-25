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
players = get('/api/sync?key=players') or {}
from collections import Counter
print('игроки:', len(players), 'источники:', dict(Counter(str(p.get('source')) for p in players.values())),
      'с позициями:', sum(1 for p in players.values() if p.get('posStats')), 'с ошибкой:', [p.get('error') for p in players.values() if p.get('error')][:5])
for p in list(players.values())[:3]:
    print('  ', p.get('name'), p.get('source'), 'wl', p.get('wl'), 'pos', p.get('posStats'), 'heroes', len(p.get('heroes') or {}))
tours = get('/api/sync?key=tournaments') or {}
for lid, t in tours.items():
    ms = t.get('matches', [])
    withpos = sum(1 for m in ms if any(p.get('p') for p in m.get('players', [])))
    withpb = sum(1 for m in ms if m.get('pb'))
    print(f"турнир {lid} {t.get('name')!r}: матчей {len(ms)}, с позициями {withpos}, с пиками/банами {withpb}, "
          f"source={t.get('source')!r}, posMatches={t.get('posMatches')} posNote={t.get('posNote')!r}")
site = get('/api/debug').get('site')
print('\n== Отчёт сайта (Проверить STRATZ)')
if isinstance(site, dict) and isinstance(site.get('stratz'), dict):
    site = site['stratz']
if not site:
    print('нет отчёта')
else:
    for k, v in site.items():
        if not isinstance(v, dict) or 'ok' not in v:
            print(f'{k}: {json.dumps(v, ensure_ascii=False)[:300]}')
            continue
        data = v.get('data')
        if k.startswith('schema_'):
            t = (data or {}).get('__type') or {}
            fields = [f['name'] + ('(' + ','.join(a['name'] for a in f.get('args') or []) + ')' if f.get('args') else '') for f in (t.get('fields') or [])]
            inputs = [f['name'] for f in (t.get('inputFields') or [])]
            print(f"{k}: fields={fields} inputs={inputs}"[:3000])
        else:
            print(f"{k}: ok={v.get('ok')} errors={v.get('errors') or v.get('error')} data={json.dumps(data, ensure_ascii=False)[:1500]}")

# Доли позиций героев (для проверки рекомендаций)
pos = (get('/api/sync?key=positions') or {}).get('data') or {}
for hid, name in ((11, 'Shadow Fiend'), (74, 'Invoker'), (2, 'Axe')):
    r = pos.get(str(hid))
    if r:
        tot = sum(r['g']) or 1
        print(name, 'позиции:', ', '.join(f"pos{i+1} {r['g'][i]*100/tot:.1f}% ({r['g'][i]} игр)" for i in range(5)))

st = get('/api/sync?key=settings') or {}
print('веса факторов:', st.get('weights'), '| ранги:', st.get('brackets'))

# Гостевой код: что отдаёт сервер
for path in ('/api/sync', '/api/sync?key=teams'):
    req = urllib.request.Request(HOST + path, headers={'x-access-code': '111', 'User-Agent': 'probe'})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            body = r.read().decode('utf-8')
            print('guest', path, r.status, body[:300])
    except urllib.error.HTTPError as e:
        print('guest', path, e.code, e.read().decode()[:300])
