"""Проверка соло-режима помощника: python test_solo.py"""
import sys

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

import helper

sent = []


class FakeRoom:
    def send_msg(self, m):
        sent.append(m)
        return True


class FakeWatcher:
    def our_side(self):
        return None


s = helper.SoloSender(FakeRoom(), FakeWatcher(), {h['id']: h['name'] for h in helper.bundled_heroes()})
game = {'mode': 22, 'radiant': [74, 1], 'dire': [8], 'bans': [50], 'my_team': 2, 'my_hero': 74}
s.send(game)
s.send(game)  # без изменений — повторно не отправляется
assert len(sent) == 1, sent
solo = sent[0]['solo']
assert sent[0]['type'] == 'solo' and solo['allies'] == [1] and solo['enemies'] == [8] and solo['bans'] == [50], solo
assert solo['radiant'] == [74, 1] and solo['dire'] == [8], solo

# Сторона неизвестна — всё равно шлём героев по сторонам (сторону выбирают на сайте)
sent.clear()
s.send({'mode': None, 'radiant': [2], 'dire': [3, 4], 'bans': [], 'my_team': None, 'my_hero': None})
assert sent and sent[0]['solo']['radiant'] == [2] and 'allies' not in sent[0]['solo'], sent

# Режим по ключу или названию exe
for argv, want in ((['draft-helper-solo.exe'], True), (['draft-helper-cm.exe'], False), (['helper.py', '--solo'], True), (['helper.py'], False)):
    sys.argv = argv
    assert helper.solo_mode() is want, argv
print('Все проверки пройдены')
