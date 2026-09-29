"""
CM Draft — помощник драфта. Два режима:

- Captain's Mode (start_captains.bat / draft-helper-cm.exe): пики и баны турнирного драфта → вкладка «Драфт».
- Соло (start_solo.bat / draft-helper-solo.exe): пики обычной игры → вкладка «Соло».

Режим задаётся ключом --solo / --cm или названием exe-файла. Адрес сайта и код уже прописаны (DEFAULT_SITE, DEFAULT_CODE).
"""
from __future__ import annotations

import sys as _sys
for _s in (_sys.stdout, _sys.stderr):
    try:
        _s.reconfigure(encoding='utf-8', errors='replace')  # кириллица в консоли Windows
    except Exception:
        pass

import ctypes
import json
import re
import sys
import threading
import time
from pathlib import Path

import struct

import cv2
import numpy as np
import requests
import websocket

from realtime import RealtimeWatcher
from recognize import (
    DraftRead, HeroMatcher, Layout, draw_debug, find_empty_slots, learn_layout, load_layouts, read_draft, save_layout,
)

BASE = Path(sys.executable).parent if getattr(sys, 'frozen', False) else Path(__file__).parent
CONFIG = BASE / 'config.json'
CALIB = BASE / 'calibration.json'
HERO_DIR = BASE / 'heroes'
DEBUG_PNG = BASE / 'debug.png'
CDN = 'https://cdn.cloudflare.steamstatic.com/apps/dota2/images/dota_react/heroes/'
DEFAULT_SITE = 'https://siski.win'
DEFAULT_CODE = '6329'


LOG_LINES: list[str] = []


def log(*a):
    line = time.strftime('%H:%M:%S') + ' ' + ' '.join(str(x) for x in a)
    print(line, flush=True)
    LOG_LINES.append(line)
    del LOG_LINES[:-300]


class Reporter:
    """Раз в 20 секунд (если что-то изменилось) отправляет диагностику на сайт — её можно посмотреть без пересылки файлов."""

    def __init__(self, site: str, code: str):
        self.site = site
        self.code = code
        self.extra: dict = {}
        self._sent = ''
        threading.Thread(target=self._loop, daemon=True).start()

    def set(self, key: str, value):
        self.extra[key] = value

    def _loop(self):
        while True:
            time.sleep(20)
            payload = json.dumps(
                {'at': time.strftime('%Y-%m-%d %H:%M:%S'), 'log': LOG_LINES[-150:], **self.extra},
                ensure_ascii=False, default=str,
            )
            if payload[30:] == self._sent[30:]:
                continue
            try:
                requests.post(self.site + '/api/debug', data=payload.encode('utf-8'),
                              headers={'x-access-code': self.code, 'content-type': 'application/json'}, timeout=10)
                self._sent = payload
            except requests.RequestException:
                pass


# ---------------------------------------------------------------------------
# Настройки
# ---------------------------------------------------------------------------

def normalize_site(raw: str) -> str:
    """«siski.win», «https:||siski.win», «https:\\\\siski.win/» → https://siski.win"""
    import re
    s = raw.strip()
    s = re.sub(r'^[a-zA-Z]+:[\\/|.]*', '', s)  # схема с любыми «слешами»
    s = s.strip('\\/|. ')
    return 'https://' + s


def load_config() -> dict:
    cfg = {}
    if CONFIG.exists():
        try:
            cfg = json.loads(CONFIG.read_text('utf-8'))
        except Exception:
            cfg = {}
    changed = False
    # Адрес и код прописаны заранее; config.json нужен, только чтобы их поменять
    site = normalize_site(cfg.get('site') or DEFAULT_SITE)
    if '.' not in site[len('https://'):]:
        site = DEFAULT_SITE
    if site != cfg.get('site'):
        cfg['site'] = site
        changed = True
    if not str(cfg.get('code') or '').strip():
        cfg['code'] = DEFAULT_CODE
        changed = True
    cfg.setdefault('interval', 0.7)
    cfg.setdefault('debug', True)
    if changed:
        CONFIG.write_text(json.dumps(cfg, ensure_ascii=False, indent=1), 'utf-8')
    return cfg


# ---------------------------------------------------------------------------
# Герои: список и картинки (кэшируются в папке heroes)
# ---------------------------------------------------------------------------

def strip_iccp(data: bytes) -> bytes:
    """Убирает из PNG цветовой профиль iCCP — из-за него libpng печатает предупреждения."""
    if not data.startswith(b'\x89PNG\r\n\x1a\n'):
        return data
    out = [data[:8]]
    i = 8
    while i + 8 <= len(data):
        length = struct.unpack('>I', data[i:i + 4])[0]
        kind = data[i + 4:i + 8]
        end = i + 12 + length
        if kind != b'iCCP':
            out.append(data[i:end])
        i = end
    return b''.join(out)


def bundled_heroes() -> list[dict]:
    """Список героев, встроенный в программу (не зависит от OpenDota)."""
    base = Path(getattr(sys, '_MEIPASS', Path(__file__).parent))
    for p in (base / 'heroes_list.json', Path(__file__).parent / 'heroes_list.json'):
        if p.exists():
            return json.loads(p.read_text('utf-8'))
    return []


def load_heroes() -> tuple[dict[int, np.ndarray], dict[int, str]]:
    HERO_DIR.mkdir(exist_ok=True)
    heroes = {h['id']: h for h in bundled_heroes()}
    # Новые герои, которых ещё нет во встроенном списке, — из OpenDota (если он доступен)
    try:
        r = requests.get('https://api.opendota.com/api/heroes', timeout=8)
        r.raise_for_status()
        for h in r.json():
            heroes.setdefault(h['id'], {'id': h['id'], 'key': h['name'].replace('npc_dota_hero_', ''), 'name': h['localized_name']})
    except Exception as e:
        log('OpenDota недоступен, использую встроенный список героев:', e)
    if not heroes:
        raise SystemExit('Нет списка героев (heroes_list.json рядом с программой).')
    heroes = list(heroes.values())
    images: dict[int, np.ndarray] = {}
    names: dict[int, str] = {}
    missing = [h for h in heroes if not (HERO_DIR / f"{h['key']}.png").exists()]
    if missing:
        log(f'Скачиваю картинки героев: {len(missing)}…')
    for h in missing:
        try:
            r = requests.get(CDN + h['key'] + '.png', timeout=20)
            r.raise_for_status()
            (HERO_DIR / f"{h['key']}.png").write_bytes(strip_iccp(r.content))
        except Exception as e:
            log('  не скачалась картинка', h['name'], e)
    for h in heroes:
        p = HERO_DIR / f"{h['key']}.png"
        if not p.exists():
            continue
        raw = p.read_bytes()
        clean = strip_iccp(raw)
        if clean != raw:
            p.write_bytes(clean)  # скачанные раньше картинки чистим один раз
        img = cv2.imdecode(np.frombuffer(clean, np.uint8), cv2.IMREAD_COLOR)
        if img is not None:
            images[h['id']] = cv2.resize(img, (256, 144), interpolation=cv2.INTER_AREA)
            names[h['id']] = h['name']
    log(f'Героев загружено: {len(images)}')
    return images, names


# ---------------------------------------------------------------------------
# Захват окна Dota 2 (работает, даже если окно перекрыто другими, но не свёрнуто)
# ---------------------------------------------------------------------------

class Capture:
    def __init__(self):
        import win32gui  # noqa: F401  (проверяем, что pywin32 установлен)
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except Exception:
            pass
        self.hwnd = None
        self.warned_min = False

    def find(self):
        import win32gui
        hwnd = win32gui.FindWindow(None, 'Dota 2')
        if not hwnd:
            found = []

            def cb(h, _):
                if win32gui.IsWindowVisible(h) and win32gui.GetWindowText(h).strip() == 'Dota 2':
                    found.append(h)
            win32gui.EnumWindows(cb, None)
            hwnd = found[0] if found else None
        self.hwnd = hwnd
        return hwnd

    def grab(self) -> np.ndarray | None:
        import win32gui
        import win32ui
        if not self.hwnd or not win32gui.IsWindow(self.hwnd):
            if not self.find():
                return None
        if win32gui.IsIconic(self.hwnd):
            if not self.warned_min:
                log('Dota свёрнута. Разверните её — её можно держать за другими окнами или на другом мониторе.')
                self.warned_min = True
            return None
        if self.warned_min:
            log('Dota развёрнута — снова смотрю на экран.')
        self.warned_min = False
        l, t, r, b = win32gui.GetClientRect(self.hwnd)
        w, h = r - l, b - t
        if w < 200 or h < 200:
            return None
        hdc = win32gui.GetWindowDC(self.hwnd)
        mfc = win32ui.CreateDCFromHandle(hdc)
        mem = mfc.CreateCompatibleDC()
        bmp = win32ui.CreateBitmap()
        bmp.CreateCompatibleBitmap(mfc, w, h)
        mem.SelectObject(bmp)
        # 1 = только клиентская область, 2 = PW_RENDERFULLCONTENT (для DirectX/Vulkan окон)
        ctypes.windll.user32.PrintWindow(self.hwnd, mem.GetSafeHdc(), 3)
        raw = bmp.GetBitmapBits(True)
        img = np.frombuffer(raw, np.uint8).reshape(h, w, 4)[:, :, :3].copy()
        win32gui.DeleteObject(bmp.GetHandle())
        mem.DeleteDC()
        mfc.DeleteDC()
        win32gui.ReleaseDC(self.hwnd, hdc)
        if img.mean() < 2:
            return self.grab_screen()
        return img

    def grab_screen(self) -> np.ndarray | None:
        """Запасной способ: снимок области экрана, где окно (только если оно видно)."""
        import mss
        import win32gui
        # Свёрнутое окно Windows уносит на (-32000, -32000) — снимать нечего
        if win32gui.IsIconic(self.hwnd):
            return None
        l, t, r, b = win32gui.GetClientRect(self.hwnd)
        x, y = win32gui.ClientToScreen(self.hwnd, (0, 0))
        if r - l < 200 or b - t < 200 or x <= -30000 or y <= -30000:
            return None
        try:
            with (mss.MSS() if hasattr(mss, 'MSS') else mss.mss()) as s:
                shot = s.grab({'left': x, 'top': y, 'width': r - l, 'height': b - t})
        except Exception:
            return None
        return np.array(shot)[:, :, :3].copy()


# ---------------------------------------------------------------------------
# Связь с сайтом: живая комната драфта
# ---------------------------------------------------------------------------

class Room:
    def __init__(self, site: str, code: str):
        base = site.replace('https://', 'wss://').replace('http://', 'ws://')
        self.url = f'{base}/api/room?code={requests.utils.quote(code)}&client=helper'
        self.ws: websocket.WebSocketApp | None = None
        self.connected = False
        self.seq = 0
        self.lock = threading.Lock()
        threading.Thread(target=self._run, daemon=True).start()

    def _run(self):
        while True:
            self.ws = websocket.WebSocketApp(
                self.url,
                on_open=lambda ws: self._state(True),
                on_close=lambda ws, *a: self._state(False),
                on_error=lambda ws, e: log('Связь с сайтом:', e),
            )
            self.ws.run_forever(ping_interval=25, ping_timeout=10)
            self._state(False)
            time.sleep(3)

    def _state(self, ok: bool):
        if ok != self.connected:
            log('Сайт: подключено' if ok else 'Сайт: нет связи, переподключаюсь…')
        self.connected = ok

    def send_msg(self, msg: dict) -> bool:
        with self.lock:
            if not (self.ws and self.connected):
                return False
            try:
                self.ws.send(json.dumps(msg))
                return True
            except Exception as e:
                log('Не отправилось:', e)
                return False

    def send(self, patch: dict) -> bool:
        with self.lock:
            if not (self.ws and self.connected):
                return False
            self.seq += 1
            try:
                self.ws.send(json.dumps({'type': 'patch', 'patch': patch, 'from': 'lobby-helper', 'seq': self.seq}))
                return True
            except Exception as e:
                log('Не отправилось:', e)
                return False


# ---------------------------------------------------------------------------
# Основной цикл
# ---------------------------------------------------------------------------

def check_site(site: str, code: str):
    try:
        r = requests.get(site + '/api/sync', headers={'x-access-code': code}, timeout=10)
        if r.status_code == 401:
            raise SystemExit('Неверный код доступа. Исправьте его в config.json и запустите заново.')
    except requests.RequestException as e:
        log('Сайт не отвечает (продолжаю, буду переподключаться):', e)


class SoloSender:
    """Обычная игра → вкладка «Соло» на сайте: союзники, враги, баны."""

    def __init__(self, room: 'Room', watcher: RealtimeWatcher, names: dict[int, str]):
        self.room = room
        self.watcher = watcher
        self.names = names
        self.last: tuple | None = None
        self.last_at = 0.0

    def send(self, solo: dict) -> None:
        """
        Отправляем героев по сторонам (Свет/Тьма). Свою сторону пользователь выбирает на сайте;
        если она известна и здесь, дополнительно шлём союзников и врагов.
        """
        team = solo.get('my_team')
        if team not in (2, 3):
            side = self.watcher.our_side()
            team = 2 if side == 'radiant' else 3 if side == 'dire' else None
        payload = {'radiant': solo['radiant'], 'dire': solo['dire'], 'bans': solo['bans'],
                   'myHero': solo.get('my_hero') or None, 'mode': solo.get('mode'), 'at': int(time.time() * 1000)}
        allies: list[int] = []
        theirs: list[int] = []
        if team in (2, 3):
            mine = solo['radiant'] if team == 2 else solo['dire']
            theirs = solo['dire'] if team == 2 else solo['radiant']
            allies = [h for h in mine if h != solo.get('my_hero')]
            payload.update({'allies': allies, 'enemies': theirs})
        key = (tuple(solo['radiant']), tuple(solo['dire']), tuple(solo['bans']), solo.get('my_hero'))
        now = time.time()
        if key == self.last and now - self.last_at <= 15:
            return
        if self.room.send_msg({'type': 'solo', 'solo': payload}):
            if key != self.last:
                nm = lambda xs: ', '.join(self.names.get(h, str(h)) for h in xs) or '—'
                mine_txt = f" | мой герой: {self.names.get(solo['my_hero'], '')}" if solo.get('my_hero') else ''
                log(f'[Соло] Свет: {nm(solo["radiant"])} | Тьма: {nm(solo["dire"])} | баны: {nm(solo["bans"])}{mine_txt}')
            self.last, self.last_at = key, now


def upload_shot(site: str, code: str, img: np.ndarray, slot: int, note: str) -> str | None:
    """Снимок экрана → сайт (ячейка 0..11). Возвращает текст ошибки или None."""
    h, w = img.shape[:2]
    if w > 1920:  # 2K/4K уменьшаем до 1920 по ширине — чтобы снимок не был слишком большим
        img = cv2.resize(img, (1920, round(h * 1920 / w)), interpolation=cv2.INTER_AREA)
    ok, jpg = cv2.imencode('.jpg', img, [cv2.IMWRITE_JPEG_QUALITY, 85])
    if not ok:
        return 'не удалось сжать снимок'
    try:
        r = requests.post(
            f'{site}/api/shot', params={'i': slot, 'note': note},
            data=jpg.tobytes(), headers={'x-access-code': code, 'content-type': 'image/jpeg'}, timeout=30,
        )
    except requests.RequestException as e:
        return f'сайт не ответил: {e}'
    if r.status_code != 200:
        return f'сайт не принял снимок: {r.status_code} {r.text[:150]}'
    return None


class DraftShots:
    """
    Captain's Mode: если занятая ячейка драфта несколько кадров подряд не узнаётся — пишем об этом в лог
    и отправляем снимок драфта на сайт (не чаще раза в 20 секунд, до 12 за запуск), чтобы донастроить распознавание.
    """

    def __init__(self, site: str, code: str, enabled: bool):
        self.site = site
        self.code = code
        self.enabled = enabled
        self.misses: dict[int, int] = {}
        self.logged: set[int] = set()
        self.sent = 0
        self.idle_sent = 0
        self.last = 0.0

    def reset(self):
        self.misses.clear()
        self.logged.clear()

    def idle(self, img: np.ndarray, in_lobby: bool):
        """Лобби есть, а драфта на экране не видно — раз в минуту (до 3 раз) отправляем снимок: что видит программа."""
        now = time.time()
        if not self.enabled or not in_lobby or self.idle_sent >= 3 or now - self.last < 60:
            return
        self.last = now
        self.idle_sent += 1
        slot = self.sent % 12
        self.sent += 1
        note = f'CM драфт не найден {time.strftime("%H:%M:%S")}'

        def send():
            err = upload_shot(self.site, self.code, img, slot, note)
            log(f'Снимок экрана (драфт не найден): {err}' if err else 'Снимок экрана отправлен на сайт: драфт на нём не найден')

        threading.Thread(target=send, daemon=True).start()

    def check(self, img: np.ndarray, read: DraftRead, names: dict[int, str]):
        bad = {d['step']: d for d in read.details if not d.get('hover') and (d['score'] < 0.5 or d['margin'] < 0.02)}
        self.misses = {k: self.misses.get(k, 0) + 1 for k in bad}
        stuck = [k for k, n in self.misses.items() if n >= 3]
        for k in stuck:
            if k not in self.logged:
                self.logged.add(k)
                d = bad[k]
                guess = names.get(d['hero'], '?') if d['hero'] is not None else '?'
                log(f'Ход {k}: не узнаю героя (ближе всего {guess}, совпадение {d["score"]:.2f}, отрыв {d["margin"]:.3f})')
        now = time.time()
        if not stuck or not self.enabled or self.sent >= 12 or now - self.last < 20:
            return
        self.last = now
        slot = self.sent
        self.sent += 1
        note = f'CM ходы {",".join(map(str, stuck))} {time.strftime("%H:%M:%S")}'

        def send():
            err = upload_shot(self.site, self.code, img, slot, note)
            log(f'Снимок драфта для настройки: {err}' if err else f'Снимок драфта отправлен на сайт ({slot + 1}/12)')

        threading.Thread(target=send, daemon=True).start()


class ShotSender:
    """
    Снимки окна Dota для настройки чтения соло-пиков с экрана: раз в 15 секунд, по кругу 12 штук на сайте.
    Отправляются, только если картинка заметно поменялась. Выключить: "shots": false в config.json.
    """

    def __init__(self, site: str, code: str):
        self.site = site
        self.code = code
        self.slot = 0
        self.sent = 0
        self.prev: np.ndarray | None = None
        self.state: dict[str, str] = {}
        try:
            self.cap = Capture()
        except Exception as e:
            log('Снимки экрана недоступны:', e)
            return
        threading.Thread(target=self._loop, daemon=True).start()

    def _note(self, key: str, text: str):
        """Одно сообщение на каждое новое состояние — чтобы было видно, где застряло, без спама."""
        if self.state.get(key) != text:
            self.state[key] = text
            log('Снимки:', text)

    def _frame(self) -> np.ndarray | None:
        img = None
        try:
            img = self.cap.grab()
        except Exception as e:
            self._note('grab', f'окно Dota не снимается ({e}), снимаю весь экран')
        if img is None:
            # Окно не нашлось по заголовку или не снимается — берём весь основной монитор
            import mss
            with (mss.MSS() if hasattr(mss, 'MSS') else mss.mss()) as sct:
                shot = sct.grab(sct.monitors[1])
            img = np.array(shot)[:, :, :3].copy()
            self._note('grab', 'окно «Dota 2» не найдено — снимаю весь экран')
        else:
            self._note('grab', f'окно Dota найдено, снимок {img.shape[1]}x{img.shape[0]}')
        return img

    def _loop(self):
        while True:
            time.sleep(15)
            try:
                self._tick()
            except Exception as e:
                import traceback
                self._note('error', f'ошибка: {e!r}')
                self.state['trace'] = traceback.format_exc()[-1500:]

    def _tick(self):
        img = self._frame()
        if img is None:
            return
        h, w = img.shape[:2]
        if w > 1920:  # 2K/4K уменьшаем до 1920 по ширине — чтобы снимок не был слишком большим
            img = cv2.resize(img, (1920, round(h * 1920 / w)), interpolation=cv2.INTER_AREA)
        small = cv2.resize(img, (160, 90))
        if self.prev is not None and float(np.abs(small.astype(int) - self.prev.astype(int)).mean()) < 4:
            return  # экран почти не изменился
        err = upload_shot(self.site, self.code, img, self.slot, f'{w}x{h} {time.strftime("%H:%M:%S")}')
        if err:
            self._note('post', err)
            return
        self._note('post', 'отправка работает')
        self.prev = small
        self.slot = (self.slot + 1) % 12
        self.sent += 1
        if self.sent in (1, 12) or self.sent % 20 == 0:
            log(f'Снимков экрана для настройки отправлено: {self.sent}')


def main_solo():
    print('CM Draft — СОЛО: пики обычной игры на вкладку «Соло»\n')
    try:
        ctypes.windll.kernel32.SetConsoleTitleW('CM Draft - Solo')
    except Exception:
        pass
    cfg = load_config()
    check_site(cfg['site'], cfg['code'])
    names = {h['id']: h['name'] for h in bundled_heroes()}
    room = Room(cfg['site'], cfg['code'])
    reporter = Reporter(cfg['site'], cfg['code'])
    watcher = RealtimeWatcher(cfg['site'], cfg['code'], log, BASE, cfg.get('server_log'), reporter)
    sender = SoloSender(room, watcher, names)
    if cfg.get('shots', True):
        ShotSender(cfg['site'], cfg['code'])
        log('Отправляю снимки экрана Dota на сайт — по ним настраивается чтение пиков в обычной игре.')
    log('Жду начала пиков в игре. На сайте откройте «Соло» и нажмите «▶ Старт».')
    cm_logged = False
    while True:
        time.sleep(1.5)
        solo = watcher.fresh_solo()
        if solo:
            cm_logged = False
            sender.send(solo)
        elif watcher.fresh() and not cm_logged:
            log('Это Captain\'s Mode — для него запустите start_captains.bat (draft-helper-cm.exe).')
            cm_logged = True


def main():
    print('CM Draft — CAPTAIN\'S MODE: чтение драфта из Dota 2\n')
    try:
        ctypes.windll.kernel32.SetConsoleTitleW("CM Draft - Captain's Mode")
    except Exception:
        pass
    cfg = load_config()
    check_site(cfg['site'], cfg['code'])
    images, names = load_heroes()
    matcher = HeroMatcher(images)
    cap = Capture()
    room = Room(cfg['site'], cfg['code'])
    reporter = Reporter(cfg['site'], cfg['code'])
    watcher = RealtimeWatcher(cfg['site'], cfg['code'], log, BASE, cfg.get('server_log'), reporter)
    shots = DraftShots(cfg['site'], cfg['code'], cfg.get('shots', True))

    layout: Layout | None = None
    last_sent: tuple | None = None
    pending: tuple | None = None
    pending_count = 0
    accepted: list[int] = []  # принятые ходы текущего драфта (только растут)
    last_heartbeat = 0.0
    no_window_logged = False
    idle_logged = False
    grab_error_logged = False
    last_error = ''
    read_side: str | None = None

    def send_state(state: tuple, source: str) -> bool:
        nonlocal last_sent, last_heartbeat
        actions, radiant_first, side = state
        now = time.time()
        if state == last_sent and now - last_heartbeat <= 15:
            return False
        patch = {'actions': list(actions), 'lobbyAt': int(now * 1000)}
        if side:
            patch['ourSide'] = side
            patch['weFirst'] = (side == 'radiant') == radiant_first
        if not room.send(patch):
            return False
        if state != last_sent:
            shown = ', '.join(names.get(a, '—') if a >= 0 else '—' for a in actions)
            log(f'[{source}] ходов: {len(actions)} → {shown or "пока пусто"}')
        last_sent = state
        last_heartbeat = now
        return True

    last_lobby: tuple | None = None
    last_lobby_at = 0.0

    def send_lobby(lobby: dict) -> None:
        """Игроки лобби → сайт: он сам расставит состав драфта и добавит незнакомых."""
        nonlocal last_lobby, last_lobby_at
        key = (tuple(lobby['radiant']), tuple(lobby['dire']))
        now = time.time()
        if key == last_lobby and now - last_lobby_at <= 30:
            return
        side = watcher.our_side()
        patch = {'lobby': {'radiant': lobby['radiant'], 'dire': lobby['dire'], 'at': int(now * 1000)}}
        if side:
            patch['ourSide'] = side
        if room.send(patch):
            if key != last_lobby:
                log(f"[Лобби] Radiant: {len(lobby['radiant'])} игроков, Dire: {len(lobby['dire'])} игроков")
            last_lobby, last_lobby_at = key, now

    log('Жду окно Dota 2 и начало драфта Captain\'s Mode…')
    while True:
        time.sleep(cfg['interval'])
        # Любая неожиданная ошибка — пропускаем кадр, программа не закрывается
        try:
            # Обычная игра (не Captain's Mode) — это работа соло-помощника, драфт CM не трогаем
            solo = watcher.fresh_solo()
            if solo and solo.get('mode') is not None:
                continue
            lobby = watcher.fresh_lobby()
            if lobby:
                send_lobby(lobby)
            # 1) Живая статистика Steam — точные ходы, но с задержкой зрителя (~2 минуты); Dota может быть свёрнута.
            #    Экран — без задержки. Отправляем Steam, дополненный свежими ходами с экрана.
            rt = watcher.fresh()
            try:
                # 2) Чтение с экрана
                try:
                    img = cap.grab()
                except Exception as e:  # окно в переходном состоянии (сворачивается, меняет размер) — пропускаем кадр
                    if not grab_error_logged:
                        log('Снимок окна не удался, пробую дальше:', e)
                        grab_error_logged = True
                    continue
                grab_error_logged = False
                if img is None:
                    if not cap.hwnd and not no_window_logged:
                        log('Окно Dota 2 не найдено.')
                        no_window_logged = True
                    continue
                no_window_logged = False
                h, w = img.shape[:2]

                # Раскладку учим только в самом начале драфта (пустые почти все 24 ячейки).
                # Посреди драфта не переучиваем: пропущенные баны тоже чёрные и сбивают разметку.
                empties = find_empty_slots(img)
                if len(empties) >= 21:
                    fresh = learn_layout(img)
                    if fresh:
                        new_draft = not layout or fresh.a_left != layout.a_left or fresh.size != layout.size or len(empties) >= 22
                        if new_draft and (not layout or accepted):
                            log('Драфт найден: первый пик у ' + ('Radiant (слева)' if fresh.a_left else 'Dire (справа)'))
                            accepted = []
                            shots.reset()
                        layout = fresh
                        save_layout(CALIB, fresh)
                if layout is None or layout.size != (w, h):
                    layout = pick_saved_layout(img, (w, h))

                if layout is None:
                    if not idle_logged:
                        log(f'Драфт на экране не найден (жду Captain\'s Mode). Кадр {w}x{h}, пустых ячеек: {len(empties)}.')
                        idle_logged = True
                    shots.idle(img, watcher.in_lobby())
                    continue

                read = read_draft(img, layout, matcher)
                if not read.actions and len(empties) < 6:
                    # Экран без панели драфта (игра, меню)
                    if not idle_logged:
                        log(f'Драфт на экране не найден (жду Captain\'s Mode). Кадр {w}x{h}, пустых ячеек: {len(empties)}.')
                        idle_logged = True
                    shots.idle(img, watcher.in_lobby())
                    layout = None
                    continue
                idle_logged = False
                shots.check(img, read, names)

                acts = list(read.actions)
                # Анимации: учитываем кадр, только если он повторился
                key = (tuple(acts), read.radiant_first, read.our_side)
                if key != pending:
                    pending, pending_count = key, 1
                    reporter.set('screen_read', {'at': time.strftime('%H:%M:%S'), 'read': acts, 'accepted': accepted, 'slots': read.details})
                    continue
                pending_count += 1
                if len(accepted) >= 24:
                    continue  # драфт завершён — ждём начала нового (все ячейки снова пустые)
                if acts[:len(accepted)] == accepted:
                    accepted = acts  # драфт продвинулся (или не изменился)
                elif accepted[:len(acts)] == acts:
                    pass  # на мгновение не видно последних героев (анимация, наведение) — ничего не откатываем
                elif (
                    pending_count >= 4
                    and len(acts) >= len(accepted)
                    and sum(1 for x, y in zip(acts, accepted) if x != y) <= 2
                ):
                    accepted = acts  # поправка 1–2 героев, держится несколько кадров
                else:
                    if pending_count == 4:
                        log('На экране драфт не сходится с уже принятым — жду:', acts)
                    continue  # что-то постороннее на экране (смена экрана после драфта и т.п.)
                state = (tuple(accepted), read.radiant_first, read.our_side)
                read_side = read.our_side
                changed = state != last_sent
                if not rt:
                    send_state(state, 'экран')
                if changed:
                    reporter.set('screen', {
                        'size': [w, h], 'a_left': layout.a_left, 'accepted': accepted, 'read': acts,
                        'our_side': read.our_side, 'slots': read.details,
                    })
                if changed and cfg.get('debug'):
                    cv2.imwrite(str(DEBUG_PNG), draw_debug(img, layout, read, names))
            finally:
                if rt:
                    acts = merge_steam_screen(list(rt['actions']), accepted if layout else [])
                    src = 'Steam + экран' if len(acts) > len(rt['actions']) else 'Steam'
                    send_state((tuple(acts), rt['radiant_first'], watcher.our_side() or (read_side if layout else None)), src)
        except Exception as e:
            import traceback
            key = repr(e)
            if key != last_error:
                log('Ошибка в цикле, продолжаю работу:', key)
                reporter.set('error', traceback.format_exc()[-1500:])
                last_error = key

def merge_steam_screen(steam: list[int], screen: list[int]) -> list[int]:
    """
    Steam отстаёт, экран — нет. Если экран не противоречит Steam в общих ходах (нераспознанные −1 не в счёт),
    берём ходы Steam и дописываем более новые ходы с экрана. Иначе (экран от прошлого драфта, ошибка) — только Steam.
    """
    if len(screen) <= len(steam):
        return steam
    for a, b in zip(steam, screen):
        if a > 0 and b > 0 and a != b:
            return steam
    return steam + screen[len(steam):]


def pick_saved_layout(img: np.ndarray, size: tuple[int, int]) -> Layout | None:
    """Если помощник запущен посреди драфта — берём сохранённую раскладку, лучше всего совпадающую с пустыми ячейками."""
    saved = load_layouts(CALIB, size)
    if not saved:
        return None
    empties = find_empty_slots(img)
    if len(empties) < 3:
        return None

    def fit(lay: Layout) -> int:
        n = 0
        for e in empties:
            for r in lay.rects:
                if abs(e.cx - r.cx) < 8 and abs(e.cy - r.cy) < 8:
                    n += 1
                    break
        return n

    best = max(saved, key=fit)
    return best if fit(best) >= min(len(empties), 3) else None


def solo_mode() -> bool:
    """Режим: ключ --solo/--cm или название exe (draft-helper-solo.exe)."""
    if '--solo' in sys.argv:
        return True
    if '--cm' in sys.argv:
        return False
    return 'solo' in Path(sys.argv[0]).name.lower()


if __name__ == '__main__':
    try:
        main_solo() if solo_mode() else main()
    except KeyboardInterrupt:
        pass
    except SystemExit as e:
        print(e)
        input('\nНажмите Enter, чтобы закрыть…')
    except Exception as e:
        import traceback
        traceback.print_exc()
        input('\nОшибка. Нажмите Enter, чтобы закрыть…')
