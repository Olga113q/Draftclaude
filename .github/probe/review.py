"""Разбор матчей нашей команды на турнире: драфт, линии, золото, драки, объекты (Steam + OpenDota + данные сайта)."""
import json
import os
import time
import urllib.parse
import urllib.request

SITE = 'https://siski.win'
H = {'x-access-code': '6329', 'User-Agent': 'Mozilla/5.0 (CM Draft probe)'}
LEAGUE = int(os.environ.get('LEAGUE', '20255'))
TEAM = int(os.environ.get('TEAM', '10281449'))


def get(url, headers=None, tries=3):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers=headers or {'User-Agent': 'Mozilla/5.0 (CM Draft probe)'})
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.loads(r.read().decode('utf-8'))
        except Exception as e:
            if i == tries - 1:
                print('  ! не загрузилось', url[:90], e)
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


def site(path):
    return get(SITE + path, H)


heroes = site('/api/sync?key=heroes') or []
NAME = {h['id']: h['name'] for h in heroes if isinstance(h, dict)}
vs = (site('/api/sync?key=matchups') or {}).get('data') or {}
syn = (site('/api/sync?key=synergy') or {}).get('data') or {}
players_site = site('/api/sync?key=players') or {}
teams = site('/api/sync?key=teams') or []


def cell(t, a, b):
    x = (t.get(str(a)) or {}).get(str(b))
    if x and x[0]:
        return x[0], x[1] / x[0]
    y = (t.get(str(b)) or {}).get(str(a))
    if y and y[0]:
        return y[0], 1 - y[1] / y[0]
    return None


q = urllib.parse.urlencode({'method': 'GetMatchHistory', 'league_id': LEAGUE, 'matches_requested': 100})
hist = site('/api/steamapi?' + q) or {}
ms = [m for m in hist.get('result', {}).get('matches', []) if TEAM in (m.get('radiant_team_id'), m.get('dire_team_id'))]
ms.sort(key=lambda m: m['start_time'])
ms = ms[-int(os.environ['LAST']):] if os.environ.get('LAST') else ms
print(f'Матчей нашей команды ({TEAM}) в лиге {LEAGUE}: {len(ms)}')

for m in ms:
    mid = m['match_id']
    rad = m.get('radiant_team_id') == TEAM
    print('\n' + '=' * 100)
    print(f"МАТЧ {mid}  {time.strftime('%d.%m %H:%M', time.gmtime(m['start_time'] + 3 * 3600))} МСК  серия {m.get('series_id')}  мы за {'Radiant' if rad else 'Dire'}")
    d = wait_match(mid)
    if not d:
        # Только то, что знает Steam: кто на ком и насколько это «свой» герой
        for p in m.get('players', []):
            our = (p.get('team_number') == 0) == rad
            acc = p.get('account_id')
            pl = players_site.get(str(acc)) or {}
            h = (pl.get('heroes') or {}).get(str(p.get('hero_id'))) or {}
            top = sorted((pl.get('heroes') or {}).items(), key=lambda kv: -kv[1]['g'])
            rank = next((i + 1 for i, (k, _) in enumerate(top) if int(k) == p.get('hero_id')), None)
            print(f"  {'МЫ ' if our else 'ОНИ'} {NAME.get(p.get('hero_id'), p.get('hero_id')):<20} {str(pl.get('name') or acc)[:18]:<18} "
                  + (f"пабов на герое {h.get('g')} · {h.get('w', 0) * 100 // max(h.get('g', 1), 1)}% (топ-{rank})" if h else 'на герое в пабах не видно'))
        print('  соперник: team_id', m.get('dire_team_id') if rad else m.get('radiant_team_id'))
        continue
    if not d.get('version'):
        # Не разобран — просим OpenDota разобрать (данные появятся позже)
        try:
            urllib.request.urlopen(urllib.request.Request(f'https://api.opendota.com/api/request/{mid}', data=b'', method='POST'), timeout=30)
            print('  матч ещё не разобран OpenDota — отправил запрос на разбор')
        except Exception as e:
            print('  запрос разбора не прошёл', e)
    win = d.get('radiant_win') == rad
    rn, dn = d.get('radiant_name') or d.get('radiant_team', {}).get('name'), d.get('dire_name') or d.get('dire_team', {}).get('name')
    print(f"  {'ПОБЕДА' if win else 'ПОРАЖЕНИЕ'}  {rn} {d.get('radiant_score')} : {d.get('dire_score')} {dn}  длительность {d.get('duration', 0)//60}:{d.get('duration', 0)%60:02d}")
    # Драфт
    pb = d.get('picks_bans') or []
    ours_team = 0 if rad else 1
    line = []
    for x in pb:
        tag = ('МЫ' if x['team'] == ours_team else 'ОНИ') + (' пик' if x['is_pick'] else ' бан')
        line.append(f"{x['order']+1}.{tag}:{NAME.get(x['hero_id'], x['hero_id'])}")
    print('  ДРАФТ:', ' | '.join(line))
    ps = d.get('players') or []
    our = [p for p in ps if p.get('isRadiant') == rad]
    their = [p for p in ps if p.get('isRadiant') != rad]

    def row(p):
        items = [p.get(f'item_{i}') for i in range(6)]
        nm = p.get('personaname') or (players_site.get(str(p.get('account_id'))) or {}).get('name') or p.get('account_id')
        lane = {1: 'bot', 2: 'mid', 3: 'top', 4: 'jungle'}.get(p.get('lane'), p.get('lane'))
        role = p.get('lane_role')
        le = p.get('lane_efficiency_pct')
        bm = p.get('benchmarks') or {}
        gpm_pct = (bm.get('gold_per_min') or {}).get('pct')
        return (f"    {NAME.get(p['hero_id'], p['hero_id']):<18} {str(nm)[:16]:<16} линия={lane} роль={role} "
                f"K/D/A {p.get('kills')}/{p.get('deaths')}/{p.get('assists')} GPM {p.get('gold_per_min')} XPM {p.get('xp_per_min')} "
                f"LH@10 {(p.get('lh_t') or [None]*11)[10] if p.get('lh_t') and len(p['lh_t'])>10 else '?'} "
                f"LE {le}% NW {p.get('net_worth')} урон {p.get('hero_damage')} башни {p.get('tower_damage')} "
                f"GPMпроц {round(gpm_pct*100) if gpm_pct is not None else '?'} стаки {p.get('camps_stacked')} варды {p.get('obs_placed')}/{p.get('sen_placed')} "
                f"предметы {[i for i in items if i]}")
    print('  НАШИ:')
    for p in our:
        print(row(p))
    print('  ИХ:')
    for p in their:
        print(row(p))
    # Золото/опыт по минутам (плюс — в нашу пользу)
    ga = d.get('radiant_gold_adv') or []
    xa = d.get('radiant_xp_adv') or []
    sgn = 1 if rad else -1
    pts = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50]
    print('  ЗОЛОТО (мы−они):', ', '.join(f'{t}м {sgn*ga[t]:+}' for t in pts if t < len(ga)), f'| конец {sgn*ga[-1]:+}' if ga else '')
    print('  ОПЫТ   (мы−они):', ', '.join(f'{t}м {sgn*xa[t]:+}' for t in pts if t < len(xa)))
    # Линии: золото игрока на 10-й минуте против оппонента на той же линии
    # Объекты
    obj = d.get('objectives') or []
    ev = []
    for o in obj:
        t = o.get('time', 0) // 60
        typ = o.get('type')
        if typ in ('CHAT_MESSAGE_FIRSTBLOOD', 'CHAT_MESSAGE_ROSHAN_KILL', 'CHAT_MESSAGE_AEGIS', 'building_kill', 'CHAT_MESSAGE_COURIER_LOST'):
            who = o.get('team')
            key = o.get('key') or ''
            if typ == 'building_kill':
                if 'tower' not in key and 'rax' not in key and 'fort' not in key:
                    continue
                side_lost = 'наша' if (('goodguys' in key) == rad) else 'их'
                ev.append(f'{t}м пала {side_lost} {key.replace("npc_dota_", "").replace("goodguys_", "").replace("badguys_", "")}')
            elif typ == 'CHAT_MESSAGE_ROSHAN_KILL':
                ev.append(f"{t}м Рошан — {'мы' if (who == 2) == rad else 'они'}")
            elif typ == 'CHAT_MESSAGE_FIRSTBLOOD':
                ev.append(f"{t}м первая кровь")
            elif typ == 'CHAT_MESSAGE_AEGIS':
                pass
    print('  ОБЪЕКТЫ:', '; '.join(ev[:40]))
    # Драки
    tf = d.get('teamfights') or []
    tfs = []
    for f in tf:
        # сторона по игрокам: первые 5 — radiant
        pl = f.get('players') or []
        if len(pl) != 10:
            continue
        rd = sum(p.get('deaths', 0) for p in pl[:5])
        dd = sum(p.get('deaths', 0) for p in pl[5:])
        our_d, their_d = (rd, dd) if rad else (dd, rd)
        gold = sum(p.get('gold_delta', 0) for p in pl[:5]) - sum(p.get('gold_delta', 0) for p in pl[5:])
        tfs.append(f"{f['start']//60}м {their_d}:{our_d}{' ✓' if their_d > our_d else ' ✗' if our_d > their_d else ''}")
    print('  ДРАКИ (убили:потеряли):', ', '.join(tfs))
    # Драфт по статистике сайта
    oh = [p['hero_id'] for p in our]
    th = [p['hero_id'] for p in their]
    cnt = []
    for a in oh:
        s = [cell(vs, a, b) for b in th]
        s = [x for x in s if x]
        avg = sum(x[1] for x in s) / len(s) if s else None
        worst = min(((cell(vs, a, b) or (0, 0.5))[1], NAME.get(b)) for b in th)
        cnt.append(f"{NAME.get(a)} {avg*100:.1f}% (хуже всего vs {worst[1]} {worst[0]*100:.0f}%)" if avg else NAME.get(a))
    print('  МАТЧАПЫ наших против их пятёрки (пабы):', '; '.join(cnt))
    tot_our = [cell(vs, a, b) for a in oh for b in th]
    tot_our = [x[1] for x in tot_our if x]
    if tot_our:
        print(f'  СРЕДНИЙ матчап драфта: {sum(tot_our)/len(tot_our)*100:.1f}% за нас')
    s_our = [cell(syn, a, b) for i, a in enumerate(oh) for b in oh[i+1:]]
    s_th = [cell(syn, a, b) for i, a in enumerate(th) for b in th[i+1:]]
    s_our = [x[1] for x in s_our if x]
    s_th = [x[1] for x in s_th if x]
    if s_our and s_th:
        print(f'  СИНЕРГИЯ: наша {sum(s_our)/len(s_our)*100:.1f}%, их {sum(s_th)/len(s_th)*100:.1f}%')
    deaths = []
    for p in their:
        for k in p.get('kills_log') or []:
            deaths.append(k['time'] // 60)
    deaths.sort()
    if deaths:
        print('  НАШИ СМЕРТИ по минутам:', deaths)
    time.sleep(1.2)
