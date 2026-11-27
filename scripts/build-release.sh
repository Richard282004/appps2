#!/usr/bin/env bash
# Compila la app para Windows: exe con ícono y metadatos, instalador NSIS y zip portable.
set -euo pipefail
cd "$(dirname "$0")/.."
VER=$(node -p "require('./package.json').version")
npx electron-builder --win dir --x64 >/dev/null
node scripts/patch-exe.js "dist/win-unpacked/OPL Transfer.exe"
makensis -V2 -DVERSION="$VER" installer.nsi
rm -rf "dist/OPL Transfer" && cp -r dist/win-unpacked "dist/OPL Transfer"
(cd dist && rm -f "OPL-Transfer-$VER-portable.zip" && zip -qr -9 "OPL-Transfer-$VER-portable.zip" "OPL Transfer")
ls -la dist/*.exe dist/*.zip
