# Capas de tiles (tilemaps)

Diseño de las capas de tiles de SpriteFox. Es el contrato que siguen todas las
partes (motor, archivos, interfaz). Si una parte necesita cambiarlo, se cambia
aquí primero.

## Qué es

- Un **tileset** es una lista de imágenes del mismo tamaño (los *tiles*). El
  tile 0 es siempre el vacío (transparente) y no se puede editar ni borrar.
- Una **capa de tiles** es una capa cuyo dibujo, en cada frame, es una
  **cuadrícula** de celdas. Cada celda guarda qué tile va ahí y si va volteado.
- Varias capas pueden compartir tileset: cambiar un tile cambia todas las
  celdas que lo usan, en todas las capas y frames.

## Modelo (motor)

- `LayerKind::Tilemap`. La capa guarda `tileset: Option<TilesetId>` (solo las
  de tiles lo tienen; `validate()` lo exige).
- `Structure.tilesets: Vec<Tileset>`:
  `Tileset { id, uuid, name, tile_w, tile_h, base_index, tiles: Vec<ImageId> }`.
  - `tile_w`, `tile_h` en **píxeles** (no sub-píxeles). Las imágenes de los
    tiles van en resolución fina: `tile_w·subdivision × tile_h·subdivision`.
  - `tiles[0]` es el tile vacío. Las imágenes de los tiles viven en
    `Sprite.images`, como las de los cels: así el deshacer de píxeles sirve
    también para ellas y la estructura sigue sin llevar píxeles.
  - `base_index` (por defecto 1): con qué número se enseña el primer tile no
    vacío. Solo afecta a cómo se muestra.
- `Structure.grids: HashMap<ImageId, TileGrid>`, con la clave en la imagen del
  cel (los cels enlazados comparten imagen y, por tanto, cuadrícula).
  `TileGrid { cols, rows, cells: Vec<TileRef> }`.
- `TileRef` es un `u32`: los bits bajos (`0x1FFF_FFFF`) son el índice del tile
  y los tres altos son volteos: `0x8000_0000` horizontal, `0x4000_0000`
  vertical y `0x2000_0000` diagonal (trasponer). Las rotaciones de 90° salen de
  combinarlos. Se aplica primero la diagonal, luego H y luego V.
- La cuadrícula empieza en el (0, 0) del lienzo y lo cubre entero:
  `cols = ceil(ancho_px / tile_w)`, `rows = ceil(alto_px / tile_h)`. El cel de
  una capa de tiles está siempre en (0, 0).
- **La imagen del cel es una caché**: siempre es igual a pintar su cuadrícula
  con su tileset (`cols·tile_w × rows·tile_h` en resolución fina). Gracias a
  eso, componer, exportar, el papel cebolla, la silueta, la vista previa y el
  cuentagotas siguen funcionando sin saber nada de tiles. `validate()`
  comprueba esta regla en las pruebas.

## Editar

Hay dos modos, que elige la interfaz y viajan en los ajustes del trazo:

### Modo tiles

Las herramientas trabajan sobre celdas, no sobre píxeles:

- **Lápiz**: pone el tile elegido (con sus volteos) en las celdas que toca.
- **Borrador**: pone el tile 0.
- **Bote**: rellena las celdas contiguas que tienen el mismo `TileRef`.
- **Cuentagotas**: elige el tile de la celda (con sus volteos).
- Las demás herramientas no hacen nada en este modo.

Cada gesto es un paso de deshacer. Cambia la cuadrícula y se vuelve a pintar
la caché de ese cel.

### Modo píxeles

Se dibuja con cualquier herramienta, como en una capa normal, sobre la caché.
Al terminar el gesto, el motor compara la caché con la de antes, mira qué
celdas cambiaron y lo pasa a los tiles según el sub-modo:

- **Automático** (por defecto): para cada celda cambiada, si su contenido
  nuevo es vacío, la celda pasa al tile 0; si es igual a un tile que ya existe
  (con cualquier combinación de volteos), se usa ese; si el tile de la celda
  solo se usa en esa celda, se cambia en su sitio; si no, se crea uno nuevo
  al final del tileset.
- **Manual**: lo pintado se escribe en el tile que ya tiene la celda (sin
  voltear), y por tanto cambia en todas las celdas que lo usan. En las celdas
  con el tile 0 lo pintado se descarta. Nunca se crean tiles.
- **Apilar**: cada celda cambiada recibe un tile nuevo, aunque sea igual a
  otro.

Después se vuelven a pintar las cachés de **todos** los cels que usan ese
tileset. Todo el gesto (tiles nuevos, tiles cambiados, cuadrícula y cachés) es
un solo paso de deshacer.

### Operaciones que no saben de tiles

Lo que reescribe imágenes enteras (voltear o girar el sprite, cambiar su
tamaño o el del lienzo, recortar, cambiar la subdivisión, mover un cel,
transformar una selección, pegar) trabaja sobre la caché, y después la capa se
**re-tesela** en modo automático: la imagen se parte en celdas y cada una se
busca en el tileset o se añade. Si una operación cambia el tamaño del lienzo,
la cuadrícula se ajusta a él.

## Operaciones del motor

Nombres definitivos. Todas son métodos de `Document` (en
`crates/spritefox-core/src/tilemap.rs`), cada una es un paso de deshacer y las
coordenadas `x`, `y` son píxeles finos (sub-píxeles) del lienzo. En wasm
(`crates/spritefox-wasm/src/tiles.rs`) tienen el mismo nombre y los ids son
`u32`; en la interfaz, `src/state/tiles.ts` las llama sobre el documento activo.

| Motor | wasm | Store (`src/state/tiles.ts`) |
| --- | --- | --- |
| `tileset_add(name, tile_w, tile_h) -> TilesetId` | igual | `addTileset(name, w, h)` |
| `tileset_set(id, TilesetProps { name, base_index })` | `tileset_set(id, json)` | `setTileset(id, props)` |
| `tileset_remove(id)`: error si alguna capa lo usa | igual | `removeTileset(id)` |
| `layer_add_tilemap(above, tileset, tile_w, tile_h) -> LayerId`: con `tileset = None` crea uno de `tile_w×tile_h` en el mismo paso | igual | `addTilemapLayer(w, h, tileset?)` |
| `layer_add_pattern(above, frame, tile_w, tile_h, mirror) -> LayerId`: capa con tileset nuevo y el tile 1 vacío repetido en todas las celdas del frame; `mirror` (`None`, `X`, `Y`, `Xy`; en wasm `"none"`, `"x"`, `"y"`, `"xy"`) voltea las columnas o filas impares; un solo paso | igual | `addPatternLayer(cols, rows, mirror)` |
| `layer_to_tilemap(layer, tile_w, tile_h) -> TilesetId`: tileset nuevo con los tiles distintos de todos sus frames | igual | `toTilemap(w, h)` |
| `layer_to_image(layer)`: se queda con la caché | igual | `toImageLayer()` |
| `tile_add(ts, after) -> usize`: tile vacío detrás de `after` | igual | `addTile()` (tras el elegido) |
| `tile_duplicate(ts, i) -> usize`: la copia va detrás | igual | `duplicateTile()` |
| `tile_remove(ts, i)`: sus celdas pasan al 0 y los de detrás bajan uno | igual | `removeTile()` |
| `tile_move(ts, from, to)`: las celdas se renumeran | igual | `moveTile(from, to)` |
| `tiles_remove_unused(ts) -> usize`: cuántos borró | igual | `removeUnusedTiles()` |
| `tiles_begin(layer, frame, tile, x, y, wrap) / tiles_move(points) / tiles_end() / tiles_cancel()` | `tiles_begin(layer, frame, tile, x, y, tile_x, tile_y)`; mover, acabar y cancelar son los del trazo | — |
| `tiles_fill(layer, frame, x, y, tile, contiguous, wrap) -> bool` | `tiles_fill(…, tile_x, tile_y)` | — |
| `tile_at(layer, frame, x, y) -> Option<TileRef>`: `None` fuera de la cuadrícula o si no es de tiles; 0 sin cel | igual | `pickTile(x, y)` (cuentagotas) |
| `tile_image(ts, i) -> Option<&Image>` | `tile_image(ts, i) -> Thumbnail` (RGBA) | `tileImage(doc, ts, i) -> ImageData` |
| `tileset_strip(ts) -> Option<Image>`: los tiles en una fila | `tileset_image(ts) -> Thumbnail` | `tilesetImage(doc, ts)` |

- Los trazos no necesitan llamadas aparte: `stroke_begin` y `fill_with` miran
  `StrokeSettings` / `FillOpts`, que llevan `tile_mode: "pixels" | "tiles"`,
  `tile_pixel_mode: "auto" | "manual" | "stack"` y `tile: TileRef`. En modo
  tiles y sobre una capa de tiles, el lápiz pone `tile`, el borrador pone 0, el
  bote rellena celdas y las demás herramientas no hacen nada; `stroke_move`,
  `stroke_end` y `stroke_cancel` siguen sirviendo. En una capa normal el modo
  tiles no cambia nada. En modo píxeles el sub-modo se aplica al acabar el
  trazo o el relleno.
- Lo que no sabe de tiles (voltear, girar o cambiar el tamaño del sprite o del
  lienzo, recortar, la subdivisión, el modo de color, mover un cel, la
  selección flotante, borrar, pegar…) no necesita nada: al cerrar el paso,
  `Document::changed()` re-tesela en automático las capas tocadas y añade el
  cambio al mismo paso de deshacer. Las imágenes de los tiles no se voltean ni
  se giran con el sprite; con la subdivisión se re-muestrean (el tamaño del
  tile en píxeles no cambia).
- Copiar y pegar, y duplicar capas o frames, llevan el tileset: si se pega en
  otro documento, el tileset viaja con los cels (se reutiliza si ya está, por
  su uuid y tamaño).
- `Meta.tilesets`: `[{ id, name, tile_w, tile_h, base_index, count }]`, y
  `LayerMeta.tileset` en las capas de tiles (`kind: "tilemap"`).
- En TypeScript (`src/engine/engine.ts`): `TilesetMeta`, `TileRef`,
  `TILE_INDEX`, `TILE_FLIP_X`, `TILE_FLIP_Y`, `TILE_FLIP_D` y `tileIndex(r)`.
- Estado de la interfaz (`src/state/store.ts`): `tileMode: "pixels" | "tiles"`
  (por defecto `"pixels"`), `tilePixelMode: "auto" | "manual" | "stack"` (por
  defecto `"auto"`) y `tile: number` (por defecto 1). Se cambian con
  `setTileMode`, `setTilePixelMode` y `chooseTile`; `transformChosenTile("x" |
  "y" | "d" | "cw" | "ccw")` voltea o gira el tile elegido.

## Archivos

- **`.spritefox`**: el manifiesto lleva `tilesets` (con la lista de imágenes de
  cada uno) y, en cada cel de una capa de tiles, su cuadrícula (`tiles: { cols,
  rows, cells }`). Las imágenes de los tiles van en `images/` como las demás.
  Un proyecto con tiles se guarda con la versión 3 del formato; uno sin tiles,
  con la de antes. Al abrir, las cachés se vuelven a pintar desde las
  cuadrículas. Ver `docs/project-format.schema.json`.
- **`.ase`**: al abrir, las capas de tiles quedan como capas de tiles (ya no
  se aplanan), con sus tilesets (nombre, tamaño, número base y tiles), sus
  cuadrículas y sus volteos. Los tilesets que viven en otro archivo siguen
  anotándose como perdidos y su capa queda vacía.
  - Si el mapa de un cel no empieza en (0, 0) o no cubre el lienzo, se adapta a
    la regla de arriba: si el desplazamiento es múltiplo del tile, se mueve la
    cuadrícula (lo que cae fuera del lienzo se pierde y lo que falta son celdas
    vacías); si no, se pinta la imagen y el motor la vuelve a teselar en modo
    automático.
  - Si en el archivo el tile 0 no es el vacío, SpriteFox pone un vacío delante y
    todos los números suben uno. El volteo por la diagonal en un tile que no es
    cuadrado se pierde (y se dice). Un tile de más de 1024 píxeles deja la capa
    como imagen.
  - Al exportar, las capas de tiles se escriben como capas de tiles, con su
    chunk de tileset (tiles incrustados, el 0 como vacío) y sus cels de
    tilemap (32 bits por celda, con los mismos bits de volteo que `TileRef`).
    Como con las imágenes, con «a píxel» los tiles bajan a píxeles. Una capa de
    tiles recortada o de fondo se escribe como imagen.
- **Exportar tileset** (`tileset_export.rs`): PNG con los tiles en una fila o
  en una rejilla de N columnas, con o sin el tile 0, a escala de píxel o de
  sub-píxel como las demás exportaciones; y para Godot 4 un `TileSet` (`.tres`)
  con ese PNG. En el `.tres` cada tile (el 0 no) es una casilla del atlas.
  Wasm: `export_tileset_png`, `export_tileset_godot` y `tileset_export_size`.
- **MCP**: `list_tilesets`, `get_tile_grid`, `set_tiles` y `add_tilemap_layer`
  (`mcp_tiles.rs`). Las celdas se cuentan en celdas y se escriben como el número
  del tile con las letras `h`, `v` y `d` de sus volteos.

## Interfaz

- **Capas**: «Nueva capa de tiles» (tamaño del tile y tileset nuevo o uno que
  ya existe), «Convertir en capa de tiles» y «Convertir en capa normal». Las
  capas de tiles tienen su propio icono.
- **Panel de tileset**, en el panel lateral, cuando la capa activa es de
  tiles: los tiles en mosaico (el elegido, marcado; cada uno con su número),
  conmutador **Píxeles / Tiles**, sub-modo **Automático / Manual / Apilar**,
  volteos del tile elegido (H, V y diagonal, y girar), y menú con añadir,
  duplicar, borrar, borrar los que no se usan, y propiedades del tileset.
- **Lienzo**: con una capa de tiles activa se ve su cuadrícula. En modo tiles
  se resalta la celda bajo el puntero y se ve el tile que se va a poner.
- Comandos en la búsqueda, y atajos libres para cambiar de modo y para voltear
  el tile elegido.

## Lo que no entra

- Cuadrícula con origen desplazado o tiles que no cubren el lienzo entero.
- Tilesets en otro archivo.
- Tiles con datos propios (colisiones, propiedades).
