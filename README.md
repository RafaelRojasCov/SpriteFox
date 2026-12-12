# SpriteFox

Editor de pixel art y animación para macOS.

![SpriteFox con un sprite de ejemplo abierto](docs/editor.png)

## Qué hace

- **Sub-píxeles**: cada píxel se puede dividir en 2×2, 3×3 o 4×4 para el detalle fino, con su propia rejilla y su propio pincel.
- **Dibujo**: lápiz, borrador, bote, degradado con tramado, línea, curva, rectángulo (con esquinas rectas o redondeadas), elipse, contorno y polígono; simetría, trazo limpio, modo mosaico, tinta de sombreado y presión del lápiz de una tableta.
- **Selección**: marco, lazo y varita; mover, escalar, girar y sacar lo elegido a un sprite nuevo.
- **Capas y animación**: grupos, modos de fusión, máscaras de recorte, imágenes de referencia, frames, etiquetas y papel cebolla.
- **Capas de tiles**: un tileset compartido entre capas; se pintan tiles enteros, con volteos y giros, o píxeles dentro de ellos, que pasan a los tiles de forma automática, manual o apilando. El tileset se exporta como PNG o como `TileSet` de Godot 4. Ver [`docs/tilemaps.md`](docs/tilemaps.md).
- **Vista**: silueta en negro para juzgar la forma, y una vista previa que flota o se ancla, con su propio zoom.
- **Color**: selector HSL y RGB, paletas con grupos y un gestor de paletas. Varias paletas a la vez, y los colores se arrastran de una a otra o fuera para quitarlos.
- **Archivos**: guarda en `.spritefox` y como sprite listo para Godot 4 (`.tres` + `.png`, con una animación por etiqueta); abre y exporta PNG, GIF y `.ase` (con sus capas de tiles), y exporta sprite sheets, con los frames vacíos o sin ellos. Píxeles cuadrados, 2:1 o 1:2.
- **Conexión con Claude**: un servidor MCP integrado para que Claude lea y dibuje tus sprites.

## Compilar

Hace falta macOS, [Rust](https://rustup.rs), Node 22 y `wasm-bindgen`:

```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130
npm install
npm run wasm
npx tauri build --bundles app
```

La app queda en `target/release/bundle/macos/SpriteFox.app`. Para trabajar en ella, `npx tauri dev`.

Para sacar una versión, mira [`docs/publicar.md`](docs/publicar.md).

## Pruebas

```bash
cargo test --workspace
npx playwright install chromium webkit
npx playwright test
```

## Cómo está hecho

| Carpeta | Qué contiene |
| --- | --- |
| `crates/spritefox-core` | El motor: documento, herramientas, formatos. Rust. |
| `crates/spritefox-wasm` | El motor compilado para la interfaz. |
| `src` | La interfaz. React y TypeScript. |
| `src-tauri` | La app de escritorio. Tauri 2. |
| `e2e` | Pruebas de extremo a extremo. Playwright. |

El formato de archivo está descrito en [`docs/project-format.schema.json`](docs/project-format.schema.json).

## Licencia

[GNU AGPL v3.0 o posterior](LICENSE) (`AGPL-3.0-or-later`).

Puedes usar, estudiar, modificar y redistribuir SpriteFox. Si distribuyes una versión modificada, o la ofreces a otras personas por la red (por ejemplo, alojada en una web), tienes que publicar su código fuente bajo esta misma licencia.
