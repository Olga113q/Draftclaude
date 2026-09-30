"""Линии наших матчей: кто выиграл к 10-й минуте, прогноз по статистике сайта и насколько «свой» герой у игрока."""
import json
import os
import time
import urllib.parse
import urllib.request

SITE = 'https://siski.win'
H = {'x-access-code': '6329', 'User-Agent': 'Mozilla/5.0 (CM Draft probe)'}
LEAGUE = int(os.environ.get('LEAGUE', '20255'))
TEAM = int(os.environ.get('TEAM', '10281449'))


def get(url, headers=None):
    for i in range(3):
        try:
            req = urllib.request.Request(url, headers=headers or {'User-Agent': 'Mozilla/5.0 (CM Draft probe)'})
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.loads(r.read().decode('utf-8'))
        except Exception as e:
            if i == 2:
                print('  ! не загрузилось', url[:80], e)
                return None
            time.sleep(3)


def wait_match(mid, minutes=float(os.environ.get('WAIT_MIN', '0'))):
    """Матч из OpenDota; если его ещё нет или он не разобран — просим разобрать и ждём до WAIT_MIN минут."""
    url = f'https://api.opendota.com/api/matches/{mid}'
    deadline = time.time() + minutes * 60
    asked = False
    while True:
        d = get(url)
        if d and d.get('version'):
            return d
        if not asked:
            try:
                urllib.request.urlopen(urllib.request.Request(f'https://api.opendota.com/api/request/{mid}', data=b'', method='POST'), timeout=30)
                print(f'  матч {mid} ещё не разобран OpenDota — запросил разбор')
            except Exception as e:
                print('  запрос разбора не прошёл:', e)
            asked = True
        if time.time() > deadline:
            return d
        time.sleep(45)


site = lambda p: get(SITE + p, H)
NAME = {h['id']: h['name'] for h in (site('/api/sync?key=heroes') or []) if isinstance(h, dict)}
lanes = site('/api/sync?key=lanes') or {}
BP = lanes.get('byPos') or {}
LALL = lanes.get('data') or {}
players = site('/api/sync?key=players') or {}


def lane_pred(a, pa, b):
    """Процент выигранных линий героем a на позиции pa против b (или общий)."""
    x = ((BP.get(str(pa)) or {}).get(str(a)) or {}).get(str(b))
    if x and x[0] >= 50:
        return x[1] / x[0], x[0]
    x = (LALL.get(str(a)) or {}).get(str(b))
    if x and x[0] >= 50:
        return x[1] / x[0], x[0]
    y = (LALL.get(str(b)) or {}).get(str(a))
    if y and y[0] >= 50:
        return 1 - y[1] / y[0], y[0]
    return None


def comfort(acc, hid):
    p = players.get(str(acc)) or {}
    a = (p.get('heroes') or {}).get(str(hid))
    r = (p.get('heroes60') or {}).get(str(hid))
    top = sorted((p.get('heroes') or {}).items(), key=lambda kv: -kv[1]['g'])
    rank = next((i + 1 for i, (k, _) in enumerate(top) if int(k) == hid), None)
    s = []
    if a:
        s.append(f"всего {a['g']} игр {a['w']*100//max(a['g'],1)}% (топ-{rank})")
    else:
        s.append('в пабах не играл' if p else 'нет данных игрока')
    if r:
        s.append(f"60д {r['g']}")
    return ', '.join(s), (a or {}).get('g', 0)


q = urllib.parse.urlencode({'method': 'GetMatchHistory', 'league_id': LEAGUE, 'matches_requested': 100})
ms = [m for m in (site('/api/steamapi?' + q) or {}).get('result', {}).get('matches', []) if TEAM in (m.get('radiant_team_id'), m.get('dire_team_id'))]
ms.sort(key=lambda m: m['start_time'])
ms = ms[-int(os.environ['LAST']):] if os.environ.get('LAST') else ms
total = {'won': 0, 'lost': 0, 'even': 0}
pred_total = {'fav': 0, 'unfav': 0, 'even': 0}
comfort_rows = []
for n, m in enumerate(ms, 1):
    rad = m.get('radiant_team_id') == TEAM
    d = wait_match(m['match_id'])
    if not d:
        continue
    opp = d.get('dire_name') if rad else d.get('radiant_name')
    print(f"\n==== Карта {n} против {opp} (мы {'Radiant' if rad else 'Dire'})")
    ps = d['players']
    # Линии по сторонам: 1 — нижняя, 2 — мид, 3 — верхняя (lane из OpenDota)
    for lane_id, lname in ((2, 'МИД'), (1, 'НИЗ'), (3, 'ВЕРХ')):
        ours = [p for p in ps if p['isRadiant'] == rad and p.get('lane') == lane_id]
        theirs = [p for p in ps if p['isRadiant'] != rad and p.get('lane') == lane_id]
        if not ours and not theirs:
            continue
        g = lambda arr, k: sum((p.get(k) or [0] * 11)[10] if len(p.get(k) or []) > 10 else 0 for p in arr)
        dg = g(ours, 'gold_t') - g(theirs, 'gold_t')
        dx = g(ours, 'xp_t') - g(theirs, 'xp_t')
        dl = g(ours, 'lh_t') - g(theirs, 'lh_t')
        # Смерти на линии до 10 минут
        our_ids = {p['hero_id'] for p in ours}
        th_ids = {p['hero_id'] for p in theirs}
        our_d = sum(1 for p in theirs for k in (p.get('kills_log') or []) if k['time'] < 600)
        their_d = sum(1 for p in ours for k in (p.get('kills_log') or []) if k['time'] < 600)
        res = 'ВЫИГРАНА' if dg > 700 else 'ПРОИГРАНА' if dg < -700 else 'ровно'
        total['won' if res == 'ВЫИГРАНА' else 'lost' if res == 'ПРОИГРАНА' else 'even'] += 1
        # Прогноз: средний по парам наш герой против их героев на линии
        preds = []
        for p in ours:
            for e in theirs:
                pr = lane_pred(p['hero_id'], p.get('lane_role') or 1, e['hero_id'])
                if pr:
                    preds.append(pr[0])
        pv = sum(preds) / len(preds) if preds else None
        if pv is not None:
            pred_total['fav' if pv >= 0.53 else 'unfav' if pv <= 0.47 else 'even'] += 1
        names = lambda arr: ' + '.join(f"{NAME.get(p['hero_id'])}" for p in arr) or '—'
        print(f"  {lname}: {names(ours)}  vs  {names(theirs)}")
        print(f"     к 10:00 золото {dg:+}, опыт {dx:+}, добивания {dl:+}, смерти до 10 мин {their_d}:{our_d} (убили:умерли) → {res}"
              + (f" | прогноз статистики: {pv*100:.0f}% за нас" if pv is not None else ' | прогноза нет'))
    for p in ps:
        if p['isRadiant'] != rad:
            continue
        txt, games = comfort(p.get('account_id'), p['hero_id'])
        nm = (players.get(str(p.get('account_id'))) or {}).get('name') or p.get('personaname') or p.get('account_id')
        comfort_rows.append((n, nm, NAME.get(p['hero_id']), p.get('lane_role'), games, txt, p.get('win')))
        print(f"   игрок {str(nm)[:18]:<18} {NAME.get(p['hero_id']):<18} роль {p.get('lane_role')}: {txt}")
    time.sleep(1.2)

print('\n==== ИТОГ ЛИНИЙ:', total, '| прогноз статистики по этим линиям:', pred_total)
print('Героев, на которых у игрока < 20 пабов:', sum(1 for r in comfort_rows if r[4] < 20), 'из', len(comfort_rows))
print('Героев, на которых у игрока ≥ 100 пабов:', sum(1 for r in comfort_rows if r[4] >= 100), 'из', len(comfort_rows))
