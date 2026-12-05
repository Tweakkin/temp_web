#!/bin/bash
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo ""
  echo "  Node.js n'est pas installé sur ce Mac."
  echo "  Installez la version LTS depuis https://nodejs.org puis relancez ce fichier."
  open "https://nodejs.org"
  read -p "  Appuyez sur Entrée pour fermer."
  exit 1
fi
(sleep 2; open "http://localhost:3000/admin") &
node server.js
read -p "  Appuyez sur Entrée pour fermer."
