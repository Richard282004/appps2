#!/usr/bin/env bash
# Empaqueta app.asar y genera updates/latest.json para que la app se actualice sola.
# Uso: scripts/publish-update.sh "Notas de la versión"
set -euo pipefail
cd "$(dirname "$0")/.."
VER=$(node -p "require('./package.json').version")
npx electron-builder --win dir --x64 >/dev/null
FILE="app-$VER.asar"
cp "dist/win-unpacked/resources/app.asar" "updates/$FILE"
SHA=$(sha256sum "updates/$FILE" | cut -d' ' -f1)
node -e "require('fs').writeFileSync('updates/latest.json', JSON.stringify({version:'$VER',file:'$FILE',sha256:'$SHA',notes:process.argv[1]||''},null,2))" "${1:-}"
echo "Listo: updates/$FILE ($VER). Ahora: git add updates && git commit && git push"
