#!/data/data/com.termux/files/usr/bin/bash
# Instala Publicador en un celular Android con Termux.
# Uso (en Termux):  curl -fsSL https://bautista1997.github.io/instalar-celular.sh | bash
set -e
ZIP_URL="${PUBLICADOR_ZIP:-https://bautista1997.github.io/publicador-nube.zip}"
APP="$HOME/publicador"

echo "==> Instalando programas (puede tardar 5 a 10 minutos)"
pkg update -y -o Dpkg::Options::="--force-confnew" || true
pkg upgrade -y -o Dpkg::Options::="--force-confnew" || true
pkg install -y nodejs-lts ffmpeg unzip curl cloudflared procps

echo "==> Descargando Publicador"
curl -fsSL "$ZIP_URL" -o "$TMPDIR/publicador.zip"
rm -rf "$TMPDIR/pub-nuevo" && mkdir -p "$TMPDIR/pub-nuevo"
unzip -q "$TMPDIR/publicador.zip" -d "$TMPDIR/pub-nuevo"
mkdir -p "$APP"
cp -r "$TMPDIR/pub-nuevo/publicador/." "$APP"/
cd "$APP"
echo "==> Instalando la app"
npm install --omit=dev --ignore-scripts --no-audit --no-fund

NUEVA_CLAVE=""
if [ ! -f .env ] || ! grep -q '^APP_PASSWORD=.\+' .env; then
  NUEVA_CLAVE="$(tr -dc 'a-km-zA-HJ-NP-Z2-9' </dev/urandom | head -c 12)"
  cat > .env <<EOT
PORT=3000
HOST=0.0.0.0
APP_PASSWORD=$NUEVA_CLAVE
TIKTOK_MODE=inbox
FFMPEG_PATH=$PREFIX/bin/ffmpeg
FFPROBE_PATH=$PREFIX/bin/ffprobe
FFMPEG_PRESET=veryfast
EOT
fi
chmod +x celular-iniciar.sh

echo "==> Arranque automático al prender el celular (requiere la app Termux:Boot)"
mkdir -p "$HOME/.termux/boot"
cat > "$HOME/.termux/boot/publicador" <<'EOT'
#!/data/data/com.termux/files/usr/bin/sh
termux-wake-lock
nohup bash "$HOME/publicador/celular-iniciar.sh" >/dev/null 2>&1 &
EOT
chmod +x "$HOME/.termux/boot/publicador"

echo "==> Arrancando Publicador"
pkill -f "node server.js" 2>/dev/null || true
pkill -f "cloudflared tunnel" 2>/dev/null || true
nohup bash "$APP/celular-iniciar.sh" >/dev/null 2>&1 &
sleep 25

IP="$(ip -4 addr show wlan0 2>/dev/null | grep -o 'inet [0-9.]*' | cut -d' ' -f2 || true)"
PUB="$(cat "$APP/data/public-url.txt" 2>/dev/null || true)"
echo ""
echo "============================================================"
echo "  Publicador está funcionando en este celular."
if [ -n "$IP" ]; then
echo "  Desde la compu (misma red wifi):  http://$IP:3000"
else
echo "  Desde la compu: http://IP-DEL-CELULAR:3000"
echo "  (la IP está en Configuración > Wi-Fi > tu red > Avanzado)"
fi
[ -n "$PUB" ] && echo "  Desde internet:                   $PUB"
if [ -n "$NUEVA_CLAVE" ]; then
echo "  Contraseña:  $NUEVA_CLAVE   (anotala)"
fi
echo "  Dejá el celular enchufado y con wifi. Podés cerrar Termux con"
echo "  el botón de inicio: la app sigue funcionando."
echo "============================================================"
