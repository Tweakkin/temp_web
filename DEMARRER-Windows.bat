@echo off
chcp 65001 >nul
cd /d "%~dp0"
title OCTOSPIKE - Tableau de score (NE PAS FERMER)
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js n'est pas installe sur cet ordinateur.
  echo   Installez la version LTS depuis https://nodejs.org puis relancez ce fichier.
  echo.
  start https://nodejs.org
  pause
  exit /b
)
start "" cmd /c "timeout /t 2 >nul & start http://localhost:3000/admin"
node server.js
pause
