@echo off
cd /d "%~dp0"
echo Creando el icono "Publicador" en el escritorio y en el menu Inicio...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$app='%~dp0'; $sh=New-Object -ComObject WScript.Shell; foreach($dir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))){ $l=$sh.CreateShortcut((Join-Path $dir 'Publicador.lnk')); $l.TargetPath=(Join-Path $env:WINDIR 'System32\wscript.exe'); $l.Arguments='\"'+(Join-Path $app 'Publicador.vbs')+'\"'; $l.WorkingDirectory=$app; $l.IconLocation=(Join-Path $app 'publicador.ico')+',0'; $l.Description='Publicador: programa tus publicaciones'; $l.Save() }"
if not %errorlevel%==0 (
  echo No se pudo crear el icono.
  pause
  exit /b 1
)
echo Listo: ya tenes "Publicador" en el escritorio y en el menu Inicio.
echo.
choice /c SN /m "Queres que Publicador arranque solo (en segundo plano) al prender la compu"
if errorlevel 2 goto fin
powershell -NoProfile -ExecutionPolicy Bypass -Command "$app='%~dp0'; $sh=New-Object -ComObject WScript.Shell; $l=$sh.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'Publicador.lnk')); $l.TargetPath=(Join-Path $env:WINDIR 'System32\wscript.exe'); $l.Arguments='\"'+(Join-Path $app 'Publicador.vbs')+'\" /fondo'; $l.WorkingDirectory=$app; $l.IconLocation=(Join-Path $app 'publicador.ico')+',0'; $l.Save()"
echo Listo: va a arrancar solo con Windows, sin abrir ninguna ventana.
:fin
echo.
echo Si moves la carpeta del Publicador, volve a ejecutar este archivo.
pause
