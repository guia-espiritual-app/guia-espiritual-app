#!/bin/bash
# Publica una nueva versión del juego (export HTML5 de GDevelop) con el puente de la app.
#
# Uso:
#   ./juego-puente/publicar-juego.sh ~/Downloads/juego-v-nuevo
#   ./juego-puente/publicar-juego.sh ~/Downloads/juego-v-nuevo --sin-subir   (solo prepara, no sube)
#
# Qué hace:
#   1. Copia el export a ~/Proyectos/juego-hosting/public (guarda copia de la versión anterior)
#   2. Agrega el puente (puente-gu.js) al index.html
#   3. Comprime las imágenes PNG si tienes pngquant
#   4. Sube a Firebase Hosting (sitio guia-espirit-juego)

set -euo pipefail

ORIGEN="${1:-}"
MODO="${2:-}"
DIR_SCRIPT="$(cd "$(dirname "$0")" && pwd)"
HOSTING="$HOME/Proyectos/juego-hosting"
DESTINO="$HOSTING/public"

if [ -z "$ORIGEN" ] || [ ! -f "$ORIGEN/index.html" ] || [ ! -f "$ORIGEN/data.js" ]; then
  echo "❌ Indica la carpeta del export HTML5 (debe tener index.html y data.js)."
  echo "   Ejemplo: ./juego-puente/publicar-juego.sh ~/Downloads/juego-v-nuevo"
  exit 1
fi

if [ ! -f "$HOSTING/firebase.json" ]; then
  echo "❌ No encuentro $HOSTING/firebase.json"
  exit 1
fi

echo "📦 1/4 Copiando el juego..."
if [ -d "$DESTINO" ]; then
  RESPALDO="$HOSTING/public-respaldo-$(date +%Y%m%d-%H%M%S)"
  mv "$DESTINO" "$RESPALDO"
  echo "   Versión anterior guardada en: $RESPALDO"
fi
mkdir -p "$DESTINO"
cp -R "$ORIGEN"/. "$DESTINO"/

echo "🌉 2/4 Agregando el puente..."
cp "$DIR_SCRIPT/puente.js" "$DESTINO/puente-gu.js"
INDEX="$DESTINO/index.html"

# Expone el juego al puente (justo después de crearlo).
if ! grep -q "window.__guGame" "$INDEX"; then
  perl -0pi -e 's/(var game = new gdjs\.RuntimeGame\([^;]*\);)/$1\n        window.__guGame = game;/' "$INDEX"
fi
# Carga el puente antes que el juego.
if ! grep -q "puente-gu.js" "$INDEX"; then
  perl -0pi -e 's#</head>#\t<script src="puente-gu.js"></script>\n</head>#' "$INDEX"
fi
# El juego espera a que el avance del usuario esté restaurado.
if ! grep -q "__guEsperarAvance" "$INDEX"; then
  perl -0pi -e 's/game\.startGameLoop\(\);/(window.__guEsperarAvance || function (f) { f(); })(function () { game.startGameLoop(); });/' "$INDEX"
fi
# Número de versión en los .js para que ningún teléfono mezcle archivos viejos con nuevos.
SELLO="$(date +%Y%m%d%H%M%S)"
perl -pi -e "s/(<script src=\"[^\"?]+\.js)\"/\$1?v=$SELLO\"/g" "$INDEX"

if ! grep -q "window.__guGame = game" "$INDEX" || ! grep -q "puente-gu.js" "$INDEX" || ! grep -q "__guEsperarAvance" "$INDEX"; then
  echo "❌ No pude agregar el puente al index.html. Avísale a Claude."
  exit 1
fi
echo "   ✅ Puente agregado"

echo "🗜️  3/4 Comprimiendo imágenes..."
if command -v pngquant >/dev/null 2>&1; then
  # --output al mismo archivo conserva el nombre exacto (.PNG o .png); Firebase distingue mayúsculas.
  find "$DESTINO" -iname "*.png" -print0 | while IFS= read -r -d '' f; do
    pngquant --force --skip-if-larger --quality=65-85 --output "$f" -- "$f" 2>/dev/null || true
  done
  echo "   ✅ Listo"
else
  echo "   (pngquant no está instalado, se omite)"
fi
echo "   Tamaño final: $(du -sh "$DESTINO" | cut -f1)"

if [ "$MODO" = "--sin-subir" ]; then
  echo "⏸️  Preparado sin subir. Para subir: cd $HOSTING && firebase deploy --only hosting --project guia-espirit-app"
  exit 0
fi

echo "🚀 4/4 Subiendo a Firebase..."
cd "$HOSTING"
firebase deploy --only hosting --project guia-espirit-app
echo "✅ Juego publicado: https://guia-espirit-juego.web.app"
