' Publicador: abre la app en su propia ventana y deja el publicador funcionando en segundo plano.
' Uso: Publicador.vbs          -> arranca (si hace falta) y abre la ventana
'      Publicador.vbs /fondo   -> solo arranca en segundo plano (para el inicio de Windows)
Option Explicit
Dim sh, fso, dir, url, soloFondo, i, logf
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = dir
url = "http://localhost:3000"
soloFondo = False
For i = 0 To WScript.Arguments.Count - 1
  If LCase(WScript.Arguments(i)) = "/fondo" Then soloFondo = True
Next
logf = sh.ExpandEnvironmentStrings("%TEMP%") & "\publicador-icono.log"
Anotar "Abriendo desde " & dir

If Activo() Then
  Anotar "La app ya estaba funcionando"
Else
  If Not fso.FileExists(dir & "\.env") And fso.FileExists(dir & "\.env.example") Then fso.CopyFile dir & "\.env.example", dir & "\.env"
  If Not fso.FolderExists(dir & "\node_modules\ffmpeg-static") Then
    Anotar "Instalando dependencias"
    sh.Run "cmd /c cd /d """ & dir & """ && title Instalando Publicador && echo Instalando por primera vez, espera un momento... && npm install", 1, True
  End If
  Anotar "Arrancando la app en segundo plano"
  sh.Run "cmd /c cd /d """ & dir & """ && node server.js >> ""%TEMP%\publicador-app.log"" 2>&1", 0, False
  For i = 1 To 20
    WScript.Sleep 500
    If Activo() Then Exit For
  Next
  If Activo() Then Anotar "App lista" Else Anotar "No pude confirmar que la app arranco; abro la ventana igual"
End If

If Not soloFondo Then AbrirVentana

' Comprueba si la app responde (mismo metodo que iniciar-windows.bat)
Function Activo()
  Dim code
  code = sh.Run("powershell -NoProfile -WindowStyle Hidden -Command ""try{$c=New-Object Net.Sockets.TcpClient('127.0.0.1',3000);$c.Close();exit 0}catch{exit 1}""", 0, True)
  Activo = (code = 0)
End Function

Sub AbrirVentana()
  Dim perfil, flags
  perfil = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Publicador\ventana"
  flags = " --app=" & url & " --user-data-dir=""" & perfil & """ --window-size=1320,880 --no-first-run --no-default-browser-check"
  On Error Resume Next
  sh.Run "msedge" & flags, 1, False
  If Err.Number <> 0 Then
    Anotar "Edge no disponible (" & Err.Description & "), pruebo Chrome"
    Err.Clear
    sh.Run "chrome" & flags, 1, False
    If Err.Number <> 0 Then
      Anotar "Chrome no disponible, abro el navegador predeterminado"
      Err.Clear
      sh.Run url, 1, False
    End If
  End If
  On Error GoTo 0
  Anotar "Ventana abierta"
End Sub

Sub Anotar(txt)
  On Error Resume Next
  Dim f
  Set f = fso.OpenTextFile(logf, 8, True)
  f.WriteLine Now & "  " & txt
  f.Close
  On Error GoTo 0
End Sub
