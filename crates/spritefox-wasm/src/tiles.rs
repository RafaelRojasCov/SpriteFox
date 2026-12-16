//! Capas de tiles (ver docs/tilemaps.md). Los tiles se cuentan desde 0, el
//! vacío; un `TileRef` es el número del tile con los volteos en los bits
//! altos (0x80000000 horizontal, 0x40000000 vertical, 0x20000000 diagonal).
//! Las coordenadas van en píxeles finos, como las de los trazos.

use crate::{js, opts, Engine, Thumbnail};
use spritefox_core::tilemap::{PatternMirror, TilesetProps};
use spritefox_core::tileset_export::{self, TilesetLayout};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
impl Engine {
    /// Un tileset nuevo, solo con el tile vacío. Tamaño del tile en píxeles. Devuelve su id.
    pub fn tileset_add(&mut self, name: &str, tile_w: u32, tile_h: u32) -> Result<u32, JsError> {
        self.doc.tileset_add(name, tile_w, tile_h).map_err(js)
    }

    /// Propiedades en JSON (opcionales): { name, base_index }.
    pub fn tileset_set(&mut self, id: u32, props: &str) -> Result<(), JsError> {
        let p: TilesetProps = serde_json::from_str(props).map_err(js)?;
        self.doc.tileset_set(id, p).map_err(js)
    }

    /// Borra un tileset que no usa ninguna capa.
    pub fn tileset_remove(&mut self, id: u32) -> Result<(), JsError> {
        self.doc.tileset_remove(id).map_err(js)
    }

    /// Capa de tiles nueva y vacía encima de `above`. Con `tileset`, usa ese;
    /// si no, crea uno con tiles de `tile_w`×`tile_h` píxeles. Devuelve la capa.
    pub fn layer_add_tilemap(&mut self, above: Option<u32>, tileset: Option<u32>, tile_w: u32, tile_h: u32) -> Result<u32, JsError> {
        self.doc.layer_add_tilemap(above, tileset, tile_w, tile_h).map_err(js)
    }

    /// Capa de patrón en `frame`: tile 1 repetido por todo el lienzo; `mirror`
    /// es "none", "x", "y" o "xy".
    pub fn layer_add_pattern(&mut self, above: Option<u32>, frame: u32, tile_w: u32, tile_h: u32, mirror: &str) -> Result<u32, JsError> {
        let mirror = match mirror {
            "none" => PatternMirror::None,
            "x" => PatternMirror::X,
            "y" => PatternMirror::Y,
            "xy" => PatternMirror::Xy,
            _ => return Err(JsError::new("Espejado no válido: usa none, x, y o xy.")),
        };
        self.doc.layer_add_pattern(above, frame, tile_w, tile_h, mirror).map_err(js)
    }

    /// Convierte una capa de imagen en una de tiles con un tileset nuevo. Devuelve el tileset.
    pub fn layer_to_tilemap(&mut self, layer: u32, tile_w: u32, tile_h: u32) -> Result<u32, JsError> {
        self.doc.layer_to_tilemap(layer, tile_w, tile_h).map_err(js)
    }

    /// Convierte una capa de tiles en una de imagen (se queda con lo que se ve).
    pub fn layer_to_image(&mut self, layer: u32) -> Result<(), JsError> {
        self.doc.layer_to_image(layer).map_err(js)
    }

    /// Tile vacío nuevo detrás del `after`. Devuelve su número.
    pub fn tile_add(&mut self, tileset: u32, after: usize) -> Result<usize, JsError> {
        self.doc.tile_add(tileset, after).map_err(js)
    }

    /// Copia del tile `index`, justo detrás. Devuelve su número.
    pub fn tile_duplicate(&mut self, tileset: u32, index: usize) -> Result<usize, JsError> {
        self.doc.tile_duplicate(tileset, index).map_err(js)
    }

    /// Borra el tile: sus celdas quedan vacías y los de detrás bajan uno.
    pub fn tile_remove(&mut self, tileset: u32, index: usize) -> Result<(), JsError> {
        self.doc.tile_remove(tileset, index).map_err(js)
    }

    /// Lleva el tile `from` al puesto `to`; las celdas siguen viéndose igual.
    pub fn tile_move(&mut self, tileset: u32, from: usize, to: usize) -> Result<(), JsError> {
        self.doc.tile_move(tileset, from, to).map_err(js)
    }

    /// Borra los tiles que no usa ninguna celda. Devuelve cuántos.
    pub fn tiles_remove_unused(&mut self, tileset: u32) -> Result<usize, JsError> {
        self.doc.tiles_remove_unused(tileset).map_err(js)
    }

    /// Empieza a poner `tile` (0 borra) en las celdas; sigue con `stroke_move`
    /// y `stroke_end`. Lo mismo que `stroke_begin` con tile_mode "tiles".
    #[allow(clippy::too_many_arguments)]
    pub fn tiles_begin(&mut self, layer: u32, frame: u32, tile: u32, x: i32, y: i32, tile_x: bool, tile_y: bool) -> Result<(), JsError> {
        self.doc.tiles_begin(layer, frame, tile, x, y, (tile_x, tile_y)).map(|_| ()).map_err(js)
    }

    /// Bote de tiles: pone `tile` en las celdas con el mismo tile que la de
    /// (x, y), contiguas o todas. Devuelve si cambió algo.
    #[allow(clippy::too_many_arguments)]
    pub fn tiles_fill(&mut self, layer: u32, frame: u32, x: i32, y: i32, tile: u32, contiguous: bool, tile_x: bool, tile_y: bool) -> Result<bool, JsError> {
        self.doc.tiles_fill(layer, frame, x, y, tile, contiguous, (tile_x, tile_y)).map_err(js)
    }

    /// El tile (con volteos) de la celda bajo (x, y); 0 si el frame no tiene
    /// cel; nada fuera de la cuadrícula o si la capa no es de tiles.
    pub fn tile_at(&self, layer: u32, frame: u32, x: i32, y: i32) -> Option<u32> {
        self.doc.tile_at(layer, frame, x, y)
    }

    /// Los píxeles RGBA de un tile (sin volteos), en resolución fina.
    pub fn tile_image(&self, tileset: u32, index: usize) -> Option<Thumbnail> {
        self.doc.tile_image(tileset, index).cloned().map(Thumbnail)
    }

    /// Todos los tiles del tileset en una fila, el vacío el primero (RGBA, resolución fina).
    pub fn tileset_image(&self, tileset: u32) -> Option<Thumbnail> {
        self.doc.tileset_strip(tileset).map(Thumbnail)
    }

    /// El PNG con los tiles del tileset. `columns` 0 los pone en una fila; con
    /// `include_empty` va también el tile 0, el vacío. La escala y la resolución
    /// son las de las demás exportaciones.
    #[allow(clippy::too_many_arguments)]
    pub fn export_tileset_png(&self, tileset: u32, columns: u32, include_empty: bool, scale: u32, pixel_resolution: bool, apply_ratio: Option<bool>) -> Result<Vec<u8>, JsError> {
        tileset_export::png(&self.doc.sprite, tileset, TilesetLayout { columns, include_empty }, opts(scale, pixel_resolution, apply_ratio)).map_err(js)
    }

    /// El `TileSet` de Godot 4 (`.tres`) para ese PNG, que va en su misma carpeta
    /// con el nombre `image_name`. `old`: el `.tres` anterior, para conservar su uid.
    #[allow(clippy::too_many_arguments)]
    pub fn export_tileset_godot(&self, tileset: u32, columns: u32, include_empty: bool, scale: u32, pixel_resolution: bool, apply_ratio: Option<bool>, image_name: &str, old: Option<String>) -> Result<String, JsError> {
        tileset_export::godot(&self.doc.sprite, tileset, TilesetLayout { columns, include_empty }, opts(scale, pixel_resolution, apply_ratio), image_name, old.as_deref()).map_err(js)
    }

    /// Cuánto mide el PNG del tileset y cada tile en él, `[ancho, alto, ancho del tile, alto del tile]`, o error si no cabe.
    #[allow(clippy::too_many_arguments)]
    pub fn tileset_export_size(&self, tileset: u32, columns: u32, include_empty: bool, scale: u32, pixel_resolution: bool, apply_ratio: Option<bool>) -> Result<Vec<u32>, JsError> {
        let (w, h, tw, th) = tileset_export::size(&self.doc.sprite, tileset, TilesetLayout { columns, include_empty }, opts(scale, pixel_resolution, apply_ratio)).map_err(js)?;
        Ok(vec![w, h, tw, th])
    }
}
