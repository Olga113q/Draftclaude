"""Проверка матчей турнира через Steam Web API (через сервер сайта) и OpenDota."""
import json
import urllib.parse
import urllib.request

SITE = 'https://siski.win'
HDR = {'x-access-code': '6329', 'user-agent': 'Mozilla/5.0 (CM Draft probe)'}


def get(url, headers=None):
    req = urllib.request.Request(url, headers=headers or {'user-agent': 'Mozilla/5.0 (CM Draft probe)'})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


def steam(method, **params):
    q = urllib.parse.urlencode({'method': method, **params})
    status, body = get(f'{SITE}/api/steamapi?{q}', HDR)
    try:
        return status, json.loads(body)
    except ValueError:
        return status, body[:500]


for league in (20255, 18494):
    print(f'\n===== GetMatchHistory league {league}')
    st, data = steam('GetMatchHistory', league_id=league, matches_requested=100)
    if not isinstance(data, dict):
        print(st, data)
        continue
    res = data.get('result', {})
    matches = res.get('matches', [])
    print('HTTP', st, 'status', res.get('status'), 'matches', len(matches), 'remaining', res.get('results_remaining'),
          res.get('statusDetail', ''))
    if matches:
        m = matches[0]
        print('первый матч:', json.dumps(m, ensure_ascii=False)[:800])
        mid = m['match_id']
        print(f'\n----- GetMatchDetails {mid}')
        st, det = steam('GetMatchDetails', match_id=mid)
        print('HTTP', st, json.dumps(det, ensure_ascii=False)[:1500] if isinstance(det, dict) else det)
        print(f'\n----- OpenDota /matches/{mid}')
        st, body = get(f'https://api.opendota.com/api/matches/{mid}')
        print('HTTP', st, body[:600])
