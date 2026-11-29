#!/data/data/com.termux/files/usr/bin/bash
# Mantiene Publicador funcionando en el celular (y el túnel para que Instagram y vos lleguen desde internet).
cd "$HOME/publicador" || exit 1
if pgrep -f "node server.js" >/dev/null; then echo "Publicador ya está funcionando."; exit 0; fi
termux-wake-lock 2>/dev/null || true
export TZ="America/Argentina/Buenos_Aires"
mkdir -p data
# Túnel de Cloudflare (gratis, sin cuenta). Guarda la dirección pública en data/public-url.txt
(
  while true; do
    cloudflared tunnel --no-autoupdate --url http://127.0.0.1:3000 2>&1 | while IFS= read -r linea; do
      u=$(printf '%s' "$linea" | grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' | head -1)
      [ -n "$u" ] && printf '%s' "$u" > data/public-url.txt
    done
    rm -f data/public-url.txt
    sleep 15
  done
) >/dev/null 2>&1 &
# La app: si se cierra por algo, vuelve a arrancar sola
while true; do
  node server.js >> data/app.log 2>&1
  sleep 3
done
