@echo off
chcp 65001 >nul
cd /d "%~dp0"
title CM Draft

where node >nul 2>nul
if errorlevel 1 (
  echo Не найден Node.js. Установите версию LTS с https://nodejs.org и запустите этот файл снова.
  pause
  exit /b 1
)

where git >nul 2>nul
if errorlevel 1 (
  echo Обновления: нажмите Fetch origin / Pull origin в GitHub Desktop.
) else if exist .git (
  echo Проверяю обновления...
  git pull
)

echo Устанавливаю зависимости...
call npm install --no-audit --no-fund
if errorlevel 1 goto fail

echo Собираю приложение...
call npm run build
if errorlevel 1 goto fail

echo.
echo ================================================================
echo  Приложение запущено. Не закрывайте это окно.
echo  На компьютере откройте:  http://localhost:4173
echo  На телефоне (та же Wi-Fi сеть) — адрес Network из списка ниже.
echo ================================================================
echo.
start "" http://localhost:4173
call npx vite preview --host --port 4173
goto end

:fail
echo.
echo Что-то пошло не так — пришлите текст ошибки выше.
pause
:end
