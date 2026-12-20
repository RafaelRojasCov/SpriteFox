#!/bin/sh
# Compila spritefox-core a wasm y genera los bindings para la interfaz.
set -e
cd "$(dirname "$0")"
cargo build -p spritefox-wasm --target wasm32-unknown-unknown --release
wasm-bindgen "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/release/spritefox_wasm.wasm" --out-dir src/engine/pkg --target web --typescript
