"""
Драфт из живой статистики Steam (GetRealtimeStats).

1. Dota записывает сервер текущего матча в server_log.txt: «[A:1:<id>:<instance>]».
2. Steam ID сервера (64 бит) отправляется на сайт, сайт спрашивает Steam (ключ хранится на сервере сайта).
3. Из ответа берутся пики и баны; ответ сохраняется в realtime.json для проверки.
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
from pathlib import Path

import requests

from recognize import ORDER

SERVER_RE = re.compile(r'\[A:1:(\d+):(\d+)\]')
SLOT_RE = re.compile(r'(\d+):\[U:1:(\d+)\]')


def server_id64(account: int, instance: int) -> int:
    """[A:1:account:instance] → 64-битный Steam ID анонимного игрового сервера."""
    return (1 << 56) | (4 << 52) | (instance << 32) | account


def steam_path() -> Path | None:
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r'Software\Valve\Steam') as k:
            return Path(winreg.QueryValueEx(k, 'SteamPath')[0])
    except Exception:
        for p in (r'C:\Program Files (x86)\Steam', r'C:\Program Files\Steam'):
            if Path(p).exists():
                return Path(p)
    return None


def find_dota_dir() -> Path | None:
    """Папка game/dota во всех библиотеках Steam."""
    sp = steam_path()
    libs: list[Path] = [sp] if sp else []
    if sp:
        vdf = sp / 'steamapps' / 'libraryfolders.vdf'
        if vdf.exists():
            for m in re.finditer(r'"path"\s+"([^"]+)"', vdf.read_text('utf-8', errors='ignore')):
                libs.append(Path(m.group(1).replace('\\\\', '\\')))
    # Частые места, если реестр не прочитался
    for drive in 'CDEFGH':
        for sub in ('Program Files (x86)/Steam', 'Program Files/Steam', 'Steam', 'SteamLibrary', 'Games/Steam', 'Games/SteamLibrary'):
            libs.append(Path(f'{drive}:/') / sub)
    for lib in libs:
        d = lib / 'steamapps' / 'common' / 'dota 2 beta' / 'game' / 'dota'
        if d.exists():
            return d
    return None


LOG_NAMES = ('server_log.txt', 'console.log')


def log_candidates(override: str | None = None, dota_dir: Path | None = None) -> list[Path]:
    """Файлы, где Dota пишет сервер матча: server_log.txt и console.log (при запуске с -condebug)."""
    if override:
        p = Path(override)
        return [p / n for n in LOG_NAMES] if p.is_dir() else [p]
    d = dota_dir or find_dota_dir()
    return [d / n for n in LOG_NAMES] if d else []


def find_server_log(override: str | None = None, dota_dir: Path | None = None) -> Path | None:
    """Самый свежий из существующих файлов."""
    files = [p for p in log_candidates(override, dota_dir) if p.exists()]
    return max(files, key=lambda p: p.stat().st_mtime) if files else None


def my_account_id() -> int | None:
    """Аккаунт, под которым последний раз входили в Steam (loginusers.vdf)."""
    sp = steam_path()
    if not sp:
        return None
    f = sp / 'config' / 'loginusers.vdf'
    if not f.exists():
        return None
    text = f.read_text('utf-8', errors='ignore')
    best = None
    for m in re.finditer(r'"(\d{17})"\s*\{([^}]*)\}', text):
        if re.search(r'"MostRecent"\s+"1"', m.group(2)):
            best = m.group(1)
    if not best:
        m = re.search(r'"(\d{17})"', text)
        best = m.group(1) if m else None
    return int(best) - 76561197960265728 if best else None


def parse_server_log(path: Path) -> dict | None:
    """Последний сервер из server_log.txt и игроки по слотам (0–4 Radiant, 5–9 Dire)."""
    try:
        with open(path, 'rb') as f:
            f.seek(0, os.SEEK_END)
            size = f.tell()
            f.seek(max(0, size - 400_000))  # console.log бывает большим — хватает хвоста
            lines = f.read().decode('utf-8', errors='ignore').splitlines()
    except Exception:
        return None
    for line in reversed(lines):
        m = SERVER_RE.search(line)
        if m:
            slots = {int(s): int(a) for s, a in SLOT_RE.findall(line)}
            return {
                'server': server_id64(int(m.group(1)), int(m.group(2))),
                'raw': m.group(0),
                'slots': slots,
                'line': line.strip()[:400],
            }
    return None


def _hero(x: dict) -> int | None:
    for k in ('hero', 'hero_id', 'heroid', 'heroId'):
        if isinstance(x.get(k), int) and x[k] > 0:
            return x[k]
    return None


def _team(x: dict) -> int | None:
    for k in ('team', 'team_number', 'teamNumber'):
        if isinstance(x.get(k), int):
            return x[k]
    return None


def extract_draft(data: dict) -> dict | None:
    """
    Пики и баны из ответа GetRealtimeStats. Формат ответа Steam не документирован,
    поэтому ищем массивы picks/bans в match и в teams.
    Команда 2 — Radiant, 3 — Dire.
    """
    if not isinstance(data, dict):
        return None
    match = data.get('match') or {}
    picks: list[tuple[int, int]] = []
    bans: list[tuple[int, int]] = []
    for key, out in (('picks', picks), ('bans', bans)):
        for item in match.get(key) or []:
            if isinstance(item, dict) and _hero(item) and _team(item) in (2, 3):
                out.append((_team(item), _hero(item)))
    if not picks and not bans:
        for t in data.get('teams') or []:
            tn = _team(t)
            for key, out in (('picks', picks), ('bans', bans)):
                for item in t.get(key) or []:
                    if isinstance(item, dict) and _hero(item):
                        out.append((tn, _hero(item)))
            if not t.get('picks'):
                for p in t.get('players') or []:
                    if isinstance(p, dict) and _hero(p):
                        picks.append((tn, _hero(p)))
    if not picks and not bans:
        return None
    # Кто за какую команду (для определения своей стороны)
    players = {}
    for t in data.get('teams') or []:
        for p in t.get('players') or []:
            if isinstance(p, dict) and isinstance(p.get('accountid'), int):
                players[p['accountid']] = p.get('team') or _team(t)
    # Первый бан (или пик) делает команда с первым пиком
    first = (bans or picks)[0][0]
    radiant_first = first == 2
    queues = {(t, kind): [h for tt, h in lst if tt == t] for kind, lst in (('b', bans), ('p', picks)) for t in (2, 3)}
    a_team, b_team = (2, 3) if radiant_first else (3, 2)
    actions: list[int] = []
    for is_a, kind in ORDER:
        q = queues[(a_team if is_a else b_team, kind)]
        if not q:
            break
        actions.append(q.pop(0))
    return {'actions': actions, 'radiant_first': radiant_first, 'picks': len(picks), 'bans': len(bans), 'players': players}


CM_MODE = 2  # DOTA_GAMEMODE_CM


def extract_lobby(data: dict) -> dict | None:
    """Аккаунты игроков по сторонам (2 — Radiant, 3 — Dire). Есть в ответе Steam ещё до первого бана."""
    if not isinstance(data, dict):
        return None
    sides: dict[int, list[int]] = {2: [], 3: []}
    for t in data.get('teams') or []:
        tn = _team(t)
        for p in t.get('players') or []:
            if not isinstance(p, dict):
                continue
            acc = p.get('accountid')
            team = p.get('team') if p.get('team') in (2, 3) else tn
            if isinstance(acc, int) and acc > 0 and team in (2, 3) and acc not in sides[team]:
                sides[team].append(acc)
    if not sides[2] and not sides[3]:
        return None
    return {'radiant': sides[2], 'dire': sides[3]}


def extract_solo(data: dict, me: int | None) -> dict | None:
    """
    Обычная игра (All Pick и др.): пики каждой команды, баны и свой герой.
    Команда 2 — Radiant, 3 — Dire. Если режим неизвестен, mode = None.
    """
    if not isinstance(data, dict):
        return None
    match = data.get('match') or {}
    mode = match.get('game_mode')
    picks: dict[int, list[int]] = {2: [], 3: []}
    bans: list[int] = []
    for item in match.get('picks') or []:
        if isinstance(item, dict) and _hero(item) and _team(item) in (2, 3):
            picks[_team(item)].append(_hero(item))
    for item in match.get('bans') or []:
        if isinstance(item, dict) and _hero(item):
            bans.append(_hero(item))
    my_team = None
    my_hero = None
    for t in data.get('teams') or []:
        tn = _team(t)
        for p in t.get('players') or []:
            if not isinstance(p, dict):
                continue
            team = p.get('team') if p.get('team') in (2, 3) else tn
            h = _hero(p)
            if h and team in (2, 3) and h not in picks[team]:
                picks[team].append(h)
            if me is not None and p.get('accountid') == me:
                my_team, my_hero = team, h
    if not picks[2] and not picks[3] and not bans and my_team is None:
        return None
    return {
        'mode': mode if isinstance(mode, int) else None,
        'radiant': picks[2],
        'dire': picks[3],
        'bans': bans,
        'my_team': my_team,
        'my_hero': my_hero,
    }


class RealtimeWatcher:
    """Фоновая проверка: server_log.txt → сайт → Steam. Последний результат в self.result."""

    def __init__(self, site: str, code: str, log, base: Path, override_log: str | None = None, reporter=None):
        self.reporter = reporter
        self.site = site
        self.code = code
        self.log = log
        self.base = base
        self.override = override_log
        self.dota_dir = None if override_log else find_dota_dir()
        self.path = find_server_log(override_log, self.dota_dir)
        self.me = my_account_id()
        self.result: dict | None = None
        self.result_at = 0.0
        self.solo: dict | None = None
        self.solo_at = 0.0
        self.lobby: dict | None = None
        self.lobby_at = 0.0
        self.server: dict | None = None
        self.server_at = 0.0
        self._last_status = ''
        if self.dota_dir or override_log:
            for p in log_candidates(override_log, self.dota_dir):
                log(f"Слежу за {p} — {'есть' if p.exists() else 'пока нет'}")
            log('Сервер матча появится в этих файлах, когда вы зайдёте в лобби/матч на сервере Valve.')
        else:
            log('Папка Dota не найдена. Укажите её в config.json: "server_log": "D:/…/dota 2 beta/game/dota"')
        threading.Thread(target=self._loop, daemon=True).start()

    def _status(self, s: str):
        if s != self._last_status:
            self.log('Steam:', s)
            self._last_status = s

    def our_side(self) -> str | None:
        if self.me is None:
            return None
        # 1) По ответу Steam: команда 2 — Radiant, 3 — Dire
        team = (self.result or {}).get('players', {}).get(self.me)
        if team in (2, 3):
            return 'radiant' if team == 2 else 'dire'
        # 2) По слотам лобби из server_log.txt (0–4 Radiant, 5–9 Dire)
        for slot, acc in (self.server or {}).get('slots', {}).items():
            if acc == self.me:
                return 'radiant' if slot < 5 else 'dire'
        return None

    def in_lobby(self) -> bool:
        """Недавно (30 минут) заходили на сервер лобби/матча."""
        return time.time() - self.server_at < 30 * 60

    def fresh(self) -> dict | None:
        return self.result if self.result and time.time() - self.result_at < 8 else None

    def fresh_lobby(self) -> dict | None:
        """Игроки текущего лобби (для состава драфта на сайте)."""
        return self.lobby if self.lobby and time.time() - self.lobby_at < 8 else None

    def fresh_solo(self) -> dict | None:
        """Пики обычной игры (не Captain's Mode) — для вкладки «Соло» на сайте."""
        s = self.solo
        if not s or time.time() - self.solo_at >= 8 or s.get('mode') == CM_MODE:
            return None
        return s

    def _loop(self):
        self._last_mtime = 0.0
        while True:
            time.sleep(2)
            try:
                self._step()
            except Exception as e:  # поток не должен тихо умирать
                self._status(f'ошибка: {e!r}')

    def _step(self):
        last_mtime = self._last_mtime
        newest = find_server_log(self.override, self.dota_dir)
        if newest and newest != self.path:
            self.path = newest
            last_mtime = 0.0
        if not self.path:
            return
        try:
            mtime = os.path.getmtime(self.path)
        except OSError:
            return
        if mtime != last_mtime:
            self._last_mtime = mtime
            info = parse_server_log(self.path)
            if not info:
                self._status(f'в {self.path.name} пока нет сервера матча')
            if info and (not self.server or info['server'] != self.server['server']):
                self.server = info
                self.server_at = time.time()
                self.log(f"Новый сервер матча {info['raw']} → {info['server']}")
        if not self.server:
            return
        # Старые записи (больше 3 часов) не опрашиваем: файл не обновляется — сервер матча там прошлый
        if time.time() - mtime > 3 * 3600:
            when = time.strftime('%d.%m %H:%M', time.localtime(mtime))
            hint = ' — Dota пишет его только с параметром запуска -condebug' if self.path.name == 'console.log' else ''
            self._status(f'{self.path.name} не обновлялся с {when}{hint}. Драфт читаю только с экрана.')
            return
        try:
            r = requests.get(
                f"{self.site}/api/realtime",
                params={'server': self.server['server']},
                headers={'x-access-code': self.code},
                timeout=10,
            )
            text = r.text
            try:
                data = r.json()
            except ValueError:
                data = None
            report = {'status': r.status_code, 'server': self.server, 'response': data if data is not None else text[:2000]}
            if isinstance(data, dict):
                data.pop('graph_data', None)  # длинный график золота не нужен
            (self.base / 'realtime.json').write_text(json.dumps(report, ensure_ascii=False, indent=1), 'utf-8')
            if self.reporter:
                self.reporter.set('realtime', report)
                self.reporter.set('realtime_draft', extract_draft(data) if isinstance(data, dict) else None)
            if r.status_code != 200:
                err = data.get('error') if isinstance(data, dict) else text[:120]
                self._status(f'ответ {r.status_code}: {err}')
                return
            lobby = extract_lobby(data) if isinstance(data, dict) else None
            if lobby:
                self.lobby = lobby
                self.lobby_at = time.time()
            solo = extract_solo(data, self.me) if isinstance(data, dict) else None
            if solo:
                self.solo = solo
                self.solo_at = time.time()
            draft = extract_draft(data) if isinstance(data, dict) else None
            if draft:
                self.result = draft
                self.result_at = time.time()
                self._status(f"драфт получен (пиков {draft['picks']}, банов {draft['bans']})")
            else:
                self._status('матч найден, но пиков и банов в ответе нет (см. realtime.json)')
        except requests.RequestException as e:
            self._status(f'нет связи с сайтом: {e}')
