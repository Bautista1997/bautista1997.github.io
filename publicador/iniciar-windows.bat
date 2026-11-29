@echo off
title Publicador (no cierres esta ventana: es la app funcionando)
cd /d "%~dp0"
rem Si la app ya esta abierta, solo abre el navegador
powershell -NoProfile -Command "try{$c=New-Object Net.Sockets.TcpClient('127.0.0.1',3000);$c.Close();exit 0}catch{exit 1}" >nul 2>&1
if %errorlevel%==0 (
  start "" http://localhost:3000
  exit /b
)
if not exist .env copy .env.example .env >nul
if not exist node_modules\ffmpeg-static (
  echo Instalando por primera vez, espera un momento...
  call npm install
)
start "" http://localhost:3000
node server.js
pause
