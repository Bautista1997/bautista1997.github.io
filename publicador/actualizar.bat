@echo off
title Actualizando Publicador
cd /d "%~dp0"
echo Cerrando Publicador...
taskkill /F /IM node.exe >nul 2>&1
echo Instalando lo nuevo (puede tardar un par de minutos la primera vez)...
call npm install --omit=dev --no-audit --no-fund
if not %errorlevel%==0 (
  echo.
  echo Hubo un problema al instalar. Sacale una captura a esta ventana.
  pause
  exit /b 1
)
echo.
echo Listo. Abri Publicador desde el icono del escritorio y reinicia Claude Desktop.
pause
