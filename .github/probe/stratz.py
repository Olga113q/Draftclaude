"""Проверка STRATZ через сервер сайта: какие данные отдаются и сколько в них матчей."""
import json
import sys
import urllib.request

SITE = 'https://siski.win'
CODE = '6329'


def gql(name, query):
    req = urllib.request.Request(
        SITE + '/api/stratz',
        data=json.dumps({'query': query}).encode(),
        headers={'content-type': 'application/json', 'x-access-code': CODE, 'user-agent': 'Mozilla/5.0 (CM Draft probe)'},
        method='POST',
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            body = r.read().decode()
            status = r.status
            hdr = r.headers
    except urllib.error.HTTPError as e:
        body = e.read().decode()
        status = e.code
        hdr = e.headers
    print(f'\n===== {name}: HTTP {status}  upstream={hdr.get("x-upstream-status")} server={hdr.get("x-upstream-server")} cf-ray={hdr.get("cf-ray")}')
    try:
        data = json.loads(body)
    except ValueError:
        print(body[:1500])
        return None
    text = json.dumps(data, ensure_ascii=False)
    print(text[:6000] + (' …' if len(text) > 6000 else ''))
    return data


# 0. Сайт отвечает этому скрипту?
try:
    with urllib.request.urlopen(urllib.request.Request(SITE + '/api/ping', headers={'user-agent': 'Mozilla/5.0 (CM Draft probe)'}), timeout=30) as r:
        print('ping:', r.status, r.read().decode()[:300])
except urllib.error.HTTPError as e:
    print('ping HTTP', e.code, e.read().decode()[:300])

# 1. Винрейт героев за неделю (Divine+Immortal)
gql('winWeek', '{ heroStats { winWeek(take: 1, bracketIds: [DIVINE, IMMORTAL]) { heroId week matchCount winCount } } }')

# 2. Матчапы Axe (id 2) — как их запрашивает сайт
gql('heroVsHeroMatchup Axe', '''{ heroStats { heroVsHeroMatchup(heroId: 2, bracketBasicIds: [DIVINE_IMMORTAL], take: 200) {
  advantage { heroId matchCountVs matchCountWith vs { heroId2 matchCount winCount synergy } with { heroId2 matchCount winCount synergy } }
} } }''')

# 3. Какие поля есть у heroStats и у матчапов (схема)
for t in ('HeroStatsQuery', 'HeroDryadType', 'HeroStatsHeroDryadType', 'HeroPositionTimeDetailType', 'HeroLaneOutcomeType'):
    gql(f'schema {t}', '{ __type(name: "%s") { name fields { name args { name type { name kind ofType { name } } } type { name kind ofType { name kind ofType { name } } } } } }' % t)
