@echo off
chcp 65001 >nul
cd /d "%~dp0"
title CM Draft - pomoshnik drafta

where python >nul 2>nul
if errorlevel 1 (
  echo Не найден Python. Установите Python 3.11+ с https://www.python.org/downloads/
  echo При установке отметьте галочку "Add python.exe to PATH".
  echo Или скачайте готовый draft-helper.exe из раздела Releases репозитория.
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
python helper.py
pause
