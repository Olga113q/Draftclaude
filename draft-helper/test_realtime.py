"""Проверка разбора server_log.txt и ответа GetRealtimeStats: python test_realtime.py"""
import sys
import tempfile
from pathlib import Path

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

from realtime import extract_draft, parse_server_log, server_id64

# [A:1:1830400001:12345] → 64-битный ID анонимного игрового сервера
assert server_id64(1830400001, 12345) == (1 << 56 | 4 << 52 | 12345 << 32 | 1830400001)

log = Path(tempfile.mkdtemp()) / 'server_log.txt'
log.write_text(
    '09/24/2026 - 16:00:00: =[A:1:111:1] (Lobby 1 DOTA_GAMEMODE_AP 0:[U:1:5])\n'
    '09/24/2026 - 17:00:00: =[A:1:1830400001:12345] (Lobby 27000000000 DOTA_GAMEMODE_CM '
    '0:[U:1:101] 1:[U:1:102] 2:[U:1:103] 3:[U:1:104] 4:[U:1:105] 5:[U:1:201] 6:[U:1:202] 7:[U:1:203] 8:[U:1:204] 9:[U:1:205])\n',
    'utf-8',
)
info = parse_server_log(log)
assert info and info['server'] == server_id64(1830400001, 12345), info
assert info['slots'][0] == 101 and info['slots'][9] == 205

# Первый бан у Dire → Dire пикает первым; порядок CM: A A B B A B B, A B, ...
resp = {
    'match': {
        'bans': [{'hero': 1, 'team': 3}, {'hero': 2, 'team': 3}, {'hero': 3, 'team': 2}, {'hero': 4, 'team': 2},
                 {'hero': 5, 'team': 3}, {'hero': 6, 'team': 2}, {'hero': 7, 'team': 2}],
        'picks': [{'hero': 8, 'team': 3}, {'hero': 9, 'team': 2}],
    }
}
d = extract_draft(resp)
assert d['radiant_first'] is False, d
assert d['actions'] == [1, 2, 3, 4, 5, 6, 7, 8, 9], d
assert extract_draft({'match': {}}) is None

# Реальный ответ Steam во время драфта (лобби с ботами): два бана Radiant
real = {
    'match': {'server_steam_id': '90293354292727818', 'game_state': 6, 'lobby_type': 1,
              'bans': [{'hero': 136, 'team': 2}, {'hero': 16, 'team': 2}]},
    'teams': [{'team_number': 2, 'players': [{'accountid': 343529803, 'team': 2, 'heroid': 0}]}],
}
d = extract_draft(real)
assert d['actions'] == [136, 16] and d['radiant_first'] is True, d
assert d['players'] == {343529803: 2}, d
print('Все проверки пройдены')
