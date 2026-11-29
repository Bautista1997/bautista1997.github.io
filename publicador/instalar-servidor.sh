#!/usr/bin/env bash
# Instala Publicador en un servidor Ubuntu (por ejemplo Oracle Cloud "Always Free").
# Uso:  curl -fsSL https://bautista1997.github.io/instalar-publicador.sh | sudo bash
# Se puede volver a ejecutar para actualizar la app: no toca tus datos ni tu contraseña.
set -euo pipefail

ZIP_URL="${PUBLICADOR_ZIP:-https://bautista1997.github.io/publicador-nube.zip}"
APP=/opt/publicador
ZONA="America/Argentina/Buenos_Aires"

if [ "$(id -u)" != "0" ]; then echo "Ejecutalo con sudo."; exit 1; fi
export DEBIAN_FRONTEND=noninteractive
echo "==> Actualizando el sistema (puede tardar unos minutos)"
apt-get update -y
apt-get install -y curl unzip ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https

echo "==> Zona horaria: $ZONA"
timedatectl set-timezone "$ZONA" || true

# Servidores chicos (1 GB de RAM): memoria extra para que no se corte la instalación
if [ "$(awk '/MemTotal/{print $2}' /proc/meminfo)" -lt 2000000 ] && [ ! -f /swapfile ]; then
  echo "==> Agregando 2 GB de memoria de intercambio"
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  echo "==> Instalando Node.js 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

if ! command -v caddy >/dev/null; then
  echo "==> Instalando Caddy (https automático)"
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

echo "==> Abriendo los puertos 80 y 443"
for p in 80 443; do
  iptables -C INPUT -p tcp -m state --state NEW --dport "$p" -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -p tcp -m state --state NEW --dport "$p" -j ACCEPT
done
if command -v netfilter-persistent >/dev/null; then netfilter-persistent save || true; fi

echo "==> Descargando Publicador"
curl -fsSL "$ZIP_URL" -o /tmp/publicador.zip
rm -rf /tmp/publicador-nuevo && mkdir -p /tmp/publicador-nuevo
unzip -q /tmp/publicador.zip -d /tmp/publicador-nuevo
mkdir -p "$APP"
cp -r /tmp/publicador-nuevo/publicador/. "$APP"/
id publicador >/dev/null 2>&1 || useradd --system --home "$APP" --shell /usr/sbin/nologin publicador
cd "$APP"
npm install --omit=dev --no-audit --no-fund

IP="$(curl -fsS https://api.ipify.org || curl -fsS https://ifconfig.me)"
DOMINIO="${PUBLICADOR_DOMINIO:-${IP//./-}.sslip.io}"
NUEVA_CLAVE=""
if [ ! -f "$APP/.env" ] || ! grep -q '^APP_PASSWORD=.\+' "$APP/.env"; then
  NUEVA_CLAVE="$(tr -dc 'a-km-zA-HJ-NP-Z2-9' </dev/urandom | head -c 14)"
  cat > "$APP/.env" <<EOF
PORT=3000
HOST=127.0.0.1
BASE_URL=https://$DOMINIO
APP_PASSWORD=$NUEVA_CLAVE
TIKTOK_MODE=inbox
EOF
else
  sed -i "s#^BASE_URL=.*#BASE_URL=https://$DOMINIO#" "$APP/.env"
fi
mkdir -p "$APP/data/media"
chown -R publicador:publicador "$APP"

echo "==> Configurando el servicio (arranca solo y se reinicia si falla)"
cat > /etc/systemd/system/publicador.service <<EOF
[Unit]
Description=Publicador
After=network-online.target
Wants=network-online.target

[Service]
User=publicador
WorkingDirectory=$APP
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=3
Environment=TZ=$ZONA
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
EOF

cat > /etc/caddy/Caddyfile <<EOF
$DOMINIO {
  encode gzip
  reverse_proxy 127.0.0.1:3000
}
EOF

systemctl daemon-reload
systemctl enable --now publicador
systemctl restart publicador
systemctl restart caddy

echo ""
echo "============================================================"
echo "  Publicador quedó instalado."
echo "  Dirección:   https://$DOMINIO"
if [ -n "$NUEVA_CLAVE" ]; then
echo "  Contraseña:  $NUEVA_CLAVE"
echo "  (Guardala. Para cambiarla: sudo nano $APP/.env y después"
echo "   sudo systemctl restart publicador)"
fi
echo "  El certificado https puede tardar 1 o 2 minutos la primera vez."
echo "============================================================"
