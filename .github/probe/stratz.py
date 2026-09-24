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
        headers={'content-type': 'application/json', 'x-access-code': CODE},
        method='POST',
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            body = r.read().decode()
            status = r.status
    except urllib.error.HTTPError as e:
        body = e.read().decode()
        status = e.code
    print(f'\n===== {name}: HTTP {status}')
    try:
        data = json.loads(body)
    except ValueError:
        print(body[:1500])
        return None
    text = json.dumps(data, ensure_ascii=False)
    print(text[:6000] + (' …' if len(text) > 6000 else ''))
    return data


# 1. Винрейт героев за неделю (Divine+Immortal)
gql('winWeek', '{ heroStats { winWeek(take: 1, bracketIds: [DIVINE, IMMORTAL]) { heroId week matchCount winCount } } }')

# 2. Матчапы Axe (id 2) — как их запрашивает сайт
gql('heroVsHeroMatchup Axe', '''{ heroStats { heroVsHeroMatchup(heroId: 2, bracketBasicIds: [DIVINE_IMMORTAL], take: 200) {
  advantage { heroId matchCountVs matchCountWith vs { heroId2 matchCount winCount synergy } with { heroId2 matchCount winCount synergy } }
} } }''')

# 3. Какие поля есть у heroStats и у матчапов (схема)
for t in ('HeroStatsQuery', 'HeroDryadType', 'HeroStatsHeroDryadType', 'HeroPositionTimeDetailType', 'HeroLaneOutcomeType'):
    gql(f'schema {t}', '{ __type(name: "%s") { name fields { name args { name type { name kind ofType { name } } } type { name kind ofType { name kind ofType { name } } } } } }' % t)
