@echo off
chcp 65001 >nul
cd /d "%~dp0"
title CM Draft - Captain's Mode

where python >nul 2>nul
if errorlevel 1 (
  echo Не найден Python.
  echo Проще всего без него: скачайте готовый draft-helper-cm.exe из раздела Releases репозитория
  echo ^(Releases - helper-latest^) и запустите его двойным кликом.
  echo Или установите Python 3.11+ с https://www.python.org/downloads/ ^(галочка "Add python.exe to PATH"^).
  pause
  exit /b 1
)

if not exist .venv (
  echo Первый запуск: готовлю окружение, это займёт минуту...
  python -m venv .venv
)
call .venv\Scripts\activate.bat
python -m pip install --disable-pip-version-check -q -r requirements.txt
if errorlevel 1 (
  echo Не удалось установить зависимости.
  pause
  exit /b 1
)
python helper.py --cm
pause
