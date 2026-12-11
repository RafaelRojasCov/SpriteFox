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

Nombres orientativos; la sesión del motor fija los definitivos y los apunta
aquí.

- `tileset_add(name, tile_w, tile_h) -> TilesetId`
- `layer_add_tilemap(above, tileset)`: capa de tiles nueva y vacía.
- `layer_to_tilemap(layer, tile_w, tile_h)`: convierte una capa de imagen;
  crea un tileset con los tiles distintos de todos sus frames.
- `layer_to_image(layer)`: convierte una capa de tiles en una normal (se queda
  con la caché).
- `tileset_set(id, props)`: nombre y `base_index`.
- `tile_add(tileset, after)`, `tile_duplicate`, `tile_remove(tileset, index)`
  (las celdas que lo usaban pasan al 0 y los índices de detrás bajan uno),
  `tile_move(tileset, from, to)` (las celdas se renumeran),
  `tiles_remove_unused(tileset)`.
- `tiles_begin / tiles_move / tiles_end` para el lápiz y el borrador del modo
  tiles; `tiles_fill(layer, frame, col, row, tile)`; `tile_at(layer, frame, x, y)`.
- En `StrokeSettings`: `tile_mode: Pixels | Tiles`, `tile_pixel_mode: Auto |
  Manual | Stack`, `tile: TileRef`.
- `Meta` añade `tilesets` (id, nombre, tamaño, `base_index`, número de tiles)
  y en cada `LayerMeta` de tiles su `tileset`. La interfaz pide las imágenes de
  los tiles con una función aparte (`tileset_png` o los RGBA de un tile).

## Archivos

- **`.spritefox`**: el manifiesto lleva `tilesets` (con la lista de imágenes de
  cada uno) y, en cada cel de una capa de tiles, su cuadrícula. Las imágenes
  de los tiles van en `images/` como las demás. Un proyecto con tiles sube la
  versión del formato; uno sin tiles se sigue guardando con la de antes.
  `docs/project-format.schema.json` se actualiza.
- **`.ase`**: al abrir, las capas de tiles quedan como capas de tiles (ya no
  se aplanan) y los tilesets se conservan. Al exportar, se escriben como capas
  de tiles con sus tilesets.
- **Exportar tileset**: PNG con los tiles en una fila o en rejilla, y para
  Godot 4 un `TileSet` (`.tres`) con su PNG.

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
