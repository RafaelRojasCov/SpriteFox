#!/bin/sh
# Instala el wasm-bindgen que pide Cargo.lock: otra versión no sirve.
set -e
cd "$(dirname "$0")/.."
v=$(sed -n '/^name = "wasm-bindgen"$/{n;s/^version = "\(.*\)"/\1/p;}' Cargo.lock)
cargo install wasm-bindgen-cli --version "$v" --locked
