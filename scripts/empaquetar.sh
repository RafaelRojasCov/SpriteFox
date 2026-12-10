#!/bin/bash
# Empaqueta el .dmg universal ya compilado. Con los cinco secretos de Apple, lo
# firma y lo notariza; sin ninguno, sale con firma local. Ver docs/publicar.md.
set -euo pipefail
cd "$(dirname "$0")/.."

puestos=0 faltan=
for v in APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD APPLE_ID APPLE_PASSWORD APPLE_TEAM_ID; do
  # Un secreto que no existe llega vacío, y Tauri lo tomaría por bueno.
  if [ -n "${!v:-}" ]; then puestos=$((puestos + 1)); else unset "$v"; faltan="$faltan $v"; fi
done

case $puestos in
  5)
    echo "Firma de Apple y notarización."
    export APPLE_SIGNING_IDENTITY="Developer ID Application" FIRMADO=si
    ;;
  0)
    echo "::notice::Sin cuenta de Apple: el .dmg sale sin notarizar."
    unset APPLE_SIGNING_IDENTITY
    ;;
  *)
    echo "::error::La firma de Apple está a medias. Faltan estos secretos:$faltan"
    exit 1
    ;;
esac

npx tauri bundle --target universal-apple-darwin --bundles app,dmg
./scripts/comprobar-dmg.sh "$(ls -t target/universal-apple-darwin/release/bundle/dmg/*.dmg | head -1)"
