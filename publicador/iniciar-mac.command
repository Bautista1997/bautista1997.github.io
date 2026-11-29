#!/bin/bash
cd "$(dirname "$0")"
[ -f .env ] || cp .env.example .env
[ -d node_modules ] || { echo "Instalando por primera vez..."; npm install; }
(sleep 2; open http://localhost:3000) &
node server.js
