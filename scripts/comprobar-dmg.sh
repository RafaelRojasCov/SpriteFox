#!/bin/bash
# Comprueba un instalador antes de repartirlo: ./scripts/comprobar-dmg.sh ruta/al.dmg
# Con FIRMADO=si exige además la firma de Apple y la notarización.
set -euo pipefail
cd "$(dirname "$0")/.."
dmg=${1:?Falta la ruta del .dmg}
version=$(sed -n '/^\[workspace.package\]/,/^\[/s/^version = "\(.*\)"/\1/p' Cargo.toml)
fallos=0
bien() { echo "  ✓ $1"; }
mal() { echo "  ✗ $1"; fallos=$((fallos + 1)); }

mnt=$(mktemp -d)
trap 'hdiutil detach "$mnt" -quiet || true; rmdir "$mnt" 2>/dev/null || true' EXIT
hdiutil verify -quiet "$dmg"
hdiutil attach "$dmg" -nobrowse -readonly -quiet -mountpoint "$mnt"
bien "se monta"

app="$mnt/SpriteFox.app"
plist() { /usr/libexec/PlistBuddy -c "Print :$1" "$app/Contents/Info.plist"; }

[ "$(readlink "$mnt/Applications")" = /Applications ] && bien "enlace a Aplicaciones" || mal "falta el enlace a Aplicaciones"
v=$(plist CFBundleShortVersionString)
[ "$v" = "$version" ] && bien "versión $v" || mal "versión $v en la app, $version en Cargo.toml"

archs=" $(lipo -archs "$app/Contents/MacOS/spritefox-app") "
for a in arm64 x86_64; do
  [[ $archs == *" $a "* ]] && bien "funciona en $a" || mal "no lleva $a"
done

for f in LICENSE; do
  cmp -s "$f" "$app/Contents/Resources/Licencias/$f.txt" && bien "licencia $f" || mal "falta la licencia $f, o no es la del repositorio"
done
[ -s "$app/Contents/Resources/Licencias/AVISOS-DE-TERCEROS.txt" ] && bien "avisos de terceros" || mal "faltan los avisos de terceros"

codesign --verify --deep --strict "$app" && bien "firma íntegra" || mal "firma rota: al descargarla saldría como «dañada»"
if [ "${FIRMADO:-}" = si ]; then
  spctl --assess --type execute "$app" && bien "macOS la acepta" || mal "macOS no la acepta"
  xcrun stapler validate -q "$app" && bien "notarizada" || mal "sin notarizar"
fi

[ "$fallos" = 0 ] || { echo "$fallos fallo(s)"; exit 1; }
