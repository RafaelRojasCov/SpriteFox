//! API del motor para la interfaz (wasm-bindgen). Los metadatos viajan como
//! JSON compacto; los píxeles no se copian: la interfaz los lee de la memoria
//! del wasm con `frame_ptr()` tras `render()`.

use spritefox_core::document::{LayerProps, StrokeSettings, TagProps};
use spritefox_core::export::{self, ExportOpts, SheetLayout};
use spritefox_core::model::{hex_to_rgba, rgba_to_hex, ColorMode};
use spritefox_core::model::Image;
use spritefox_core::{Background, Document, SelectMode, Transform};
use wasm_bindgen::prelude::*;

mod normals_api;
mod motion;
mod rig;
mod rotate;
mod tiles;
mod voxel;

fn js<E: std::fmt::Display>(e: E) -> JsError {
    JsError::new(&e.to_string())
}

/// Frames, capas o cels copiados: se puede pegar en cualquier documento.
#[wasm_bindgen]
pub struct Clip(spritefox_core::clip::Clip);

#[wasm_bindgen]
impl Clip {
    pub fn frames(&self) -> usize {
        self.0.frame_count()
    }

    pub fn layers(&self) -> usize {
        self.0.top_layers()
    }
}

enum Writer {
    Gif(export::GifWriter),
    Sheet(export::SheetWriter),
}

/// Una exportación a medias, para poder enseñar cómo va y cancelarla.
#[wasm_bindgen]
pub struct Exporter {
    writer: Option<Writer>,
    json: String,
    /// Con mapas de normales: el sprite de normales que se exporta en lugar del dibujo.
    normals: Option<spritefox_core::model::Sprite>,
}

#[wasm_bindgen]
impl Exporter {
    pub fn add(&mut self, e: &Engine, frame: u32) -> Result<(), JsError> {
        match &mut self.writer {
            Some(Writer::Gif(w)) => w.add(&e.doc.sprite, frame).map_err(js),
            Some(Writer::Sheet(w)) => w.add(self.normals.as_ref().unwrap_or(&e.doc.sprite), frame).map_err(js),
            None => Ok(()),
        }
    }

    /// Frames que una hoja deja fuera: su JSON sale como si no estuvieran.
    pub fn skip(&mut self, frames: &[u32]) {
        if let Some(Writer::Sheet(w)) = &mut self.writer {
            w.skip(frames);
        }
    }

    /// Los bytes del archivo. `name`: cómo se va a llamar la imagen de la hoja.
    pub fn finish(&mut self, e: &Engine, name: &str) -> Result<Vec<u8>, JsError> {
        match self.writer.take() {
            Some(Writer::Gif(w)) => w.finish().map_err(js),
            Some(Writer::Sheet(w)) => {
                let (png, json) = w.finish(self.normals.as_ref().unwrap_or(&e.doc.sprite), name).map_err(js)?;
                self.json = json;
                Ok(png)
            }
            None => Err(JsError::new("Esa exportación ya se ha terminado.")),
        }
    }

    /// El recurso de Godot (.tres) de una hoja sin terminar. `old`: el que había en su sitio.
    pub fn godot(&self, e: &Engine, name: &str, old: Option<String>) -> String {
        match &self.writer {
            Some(Writer::Sheet(w)) => w.godot(&e.doc.sprite, name, old.as_deref()),
            _ => String::new(),
        }
    }

    /// El JSON de la hoja, ya terminada.
    pub fn json(&self) -> String {
        self.json.clone()
    }
}

#[wasm_bindgen]
pub struct Engine {
    doc: Document,
    frame: Vec<u8>,
    /// Dónde estaba lo último que se copió: [x, y, w, h] en píxeles finos.
    copied: [i32; 4],
}

fn parse_bg(bg: &str) -> Background {
    match bg {
        "white" => Background::White,
        "black" => Background::Black,
        _ => Background::Transparent,
    }
}

fn mode(m: &str) -> SelectMode {
    match m {
        "add" => SelectMode::Add,
        "subtract" => SelectMode::Subtract,
        "intersect" => SelectMode::Intersect,
        _ => SelectMode::Replace,
    }
}

fn opts(scale: u32, pixel_resolution: bool, apply_ratio: Option<bool>) -> ExportOpts {
    ExportOpts { scale, pixel_resolution, apply_ratio: apply_ratio.unwrap_or(false) }
}

/// Una imagen pequeña, con su tamaño.
#[wasm_bindgen]
pub struct Thumbnail(Image);

#[wasm_bindgen]
impl Thumbnail {
    #[wasm_bindgen(getter)]
    pub fn width(&self) -> u32 {
        self.0.width
    }

    #[wasm_bindgen(getter)]
    pub fn height(&self) -> u32 {
        self.0.height
    }

    #[wasm_bindgen(getter)]
    pub fn data(&self) -> Vec<u8> {
        self.0.data.clone()
    }
}

#[wasm_bindgen]
impl Engine {
    /// Sprite nuevo. `width` y `height` en píxeles.
    #[wasm_bindgen(constructor)]
    pub fn new(width: u32, height: u32, background: &str, subdivision: u8, seed: f64, color_mode: &str) -> Result<Engine, JsError> {
        let mode = match color_mode {
            "grayscale" => ColorMode::Grayscale,
            "indexed" => ColorMode::Indexed,
            _ => ColorMode::Rgba,
        };
        let doc = Document::new(width, height, mode, parse_bg(background), subdivision, seed as u64).map_err(js)?;
        Ok(Engine { doc, frame: Vec::new(), copied: [0; 4] })
    }

    /// Abre un `.spritefox`, una PNG, un GIF o un `.ase`.
    pub fn open(bytes: &[u8], seed: f64) -> Result<Engine, JsError> {
        let doc = spritefox_core::open_bytes(bytes, seed as u64).map_err(js)?;
        Ok(Engine { doc, frame: Vec::new(), copied: [0; 4] })
    }

    /// Animación a partir de imágenes sueltas: `bytes` son los archivos, seguidos,
    /// y `sizes` lo que ocupa cada uno.
    pub fn open_sequence(bytes: &[u8], sizes: &[u32], duration_ms: u16, seed: f64) -> Result<Engine, JsError> {
        if sizes.iter().map(|&n| n as usize).sum::<usize>() != bytes.len() {
            return Err(JsError::new("Los archivos no tienen el tamaño esperado."));
        }
        let mut rest = bytes;
        let files: Vec<&[u8]> = sizes
            .iter()
            .map(|&n| {
                let (f, r) = rest.split_at(n as usize);
                rest = r;
                f
            })
            .collect();
        let doc = spritefox_core::frames_in::open_sequence(&files, duration_ms, seed as u64).map_err(js)?;
        Ok(Engine { doc, frame: Vec::new(), copied: [0; 4] })
    }

    /// Sprite nuevo con una capa por imagen. Ver `add_images`.
    pub fn from_images(names: &str, sizes: &[u32], data: &[u8], seed: f64) -> Result<Engine, JsError> {
        let doc = Document::from_images(named_images(names, sizes, data)?, seed as u64).map_err(js)?;
        Ok(Engine { doc, frame: Vec::new(), copied: [0; 4] })
    }

    /// Columnas, filas y frames que saldrían de cortar esta hoja (`Slice` en JSON).
    pub fn slice_info(&self, opts: &str) -> Result<Vec<u32>, JsError> {
        let (c, r, n) = self.doc.slice_info(&serde_json::from_str(opts).map_err(js)?);
        Ok(vec![c, r, n])
    }

    /// Corta esta hoja en un sprite nuevo, con un frame por celda.
    pub fn slice(&self, opts: &str, seed: f64) -> Result<Engine, JsError> {
        let doc = self.doc.slice(&serde_json::from_str(opts).map_err(js)?, seed as u64).map_err(js)?;
        Ok(Engine { doc, frame: Vec::new(), copied: [0; 4] })
    }

    /// Añade cada imagen en una capa nueva encima de `above`. `names` en JSON,
    /// `sizes` es [ancho, alto, ancho, alto…] y `data` los píxeles, seguidos.
    pub fn add_images(&mut self, above: u32, frame: u32, names: &str, sizes: &[u32], data: &[u8]) -> Result<Vec<u32>, JsError> {
        self.doc.add_images(above, frame, named_images(names, sizes, data)?).map_err(js)
    }

    /// Sprite de ejemplo (datos semilla para la pantalla de inicio).
    pub fn sample(seed: f64) -> Engine {
        Engine { doc: spritefox_core::sample::sample(seed as u64), frame: Vec::new(), copied: [0; 4] }
    }

    pub fn version() -> String {
        spritefox_core::version().into()
    }

    /// Lo que devuelve una IA (una PNG) hecho pixel art: los píxeles RGBA de
    /// `width × height` (ver `pixelize::Opts`, en JSON).
    pub fn pixelize(png: &[u8], opts: &str) -> Result<Vec<u8>, JsError> {
        let o: spritefox_core::pixelize::Opts = serde_json::from_str(opts).map_err(js)?;
        Ok(spritefox_core::pixelize::pixelize(png, &o).map_err(|e| JsError::new(&e))?.data)
    }

    pub fn meta(&self) -> String {
        serde_json::to_string(&self.doc.meta()).unwrap()
    }

    pub fn revision(&self) -> f64 {
        self.doc.revision as f64
    }

    /// Compone el frame en el búfer interno y devuelve su puntero.
    pub fn render(&mut self, frame: u32) -> *const u8 {
        self.doc.render(frame, &mut self.frame);
        self.frame.as_ptr()
    }

    pub fn frame_len(&self) -> usize {
        self.frame.len()
    }

    /// Como `render`, pero sin las capas que ignoran el papel cebolla.
    pub fn render_onion(&mut self, frame: u32) -> *const u8 {
        self.doc.render_onion(frame, &mut self.frame);
        self.frame.as_ptr()
    }

    /// Como `render`, pero con lo dibujado en negro (de una capa o grupo, si se pide).
    pub fn silhouette(&mut self, frame: u32, layer: Option<u32>) -> *const u8 {
        self.doc.silhouette(frame, layer, &mut self.frame);
        self.frame.as_ptr()
    }

    /// Como `render`, pero solo lo que hay por encima de esa capa.
    pub fn render_above(&mut self, frame: u32, layer: u32) -> *const u8 {
        self.doc.render_above(frame, layer, &mut self.frame);
        self.frame.as_ptr()
    }

    /// Añade una capa de referencia con esa PNG, junto a la capa `near`.
    pub fn reference_add(&mut self, near: u32, name: &str, png: &[u8]) -> Result<u32, JsError> {
        self.doc.add_reference(near, name.into(), png.to_vec()).map_err(js)
    }

    /// La imagen de una capa de referencia, en PNG; vacía si no lo es.
    pub fn reference_png(&self, layer: u32) -> Vec<u8> {
        self.doc.sprite.layer(layer).and_then(|l| l.reference.as_ref()).map(|r| r.png.to_vec()).unwrap_or_default()
    }

    /// Ajustes en JSON: { tool, color: "#rrggbbaa", size, shape, unit, pixel_perfect }.
    pub fn stroke_begin(&mut self, layer: u32, frame: u32, settings: &str, x: i32, y: i32) -> Result<(), JsError> {
        #[derive(serde::Deserialize)]
        struct S {
            tool: spritefox_core::Tool,
            color: String,
            size: u32,
            shape: spritefox_core::BrushShape,
            #[serde(default)]
            angle: i32,
            unit: spritefox_core::BrushUnit,
            pixel_perfect: bool,
            #[serde(default)]
            filled: bool,
            #[serde(default)]
            radius: u32,
            #[serde(default = "opaque")]
            opacity: u8,
            #[serde(default)]
            ink: spritefox_core::Ink,
            /// Tinta de sombreado: los colores de la rampa, y si va al revés.
            #[serde(default)]
            ramp: Vec<String>,
            #[serde(default)]
            back: bool,
            #[serde(default)]
            mirror_x: Option<i32>,
            #[serde(default)]
            mirror_y: Option<i32>,
            #[serde(default)]
            diagonal: Option<spritefox_core::document::Diagonal>,
            #[serde(default)]
            color2: Option<String>,
            #[serde(default)]
            radial: bool,
            #[serde(default)]
            dither: u8,
            #[serde(default)]
            tile_x: bool,
            #[serde(default)]
            tile_y: bool,
            #[serde(default)]
            pen: Option<spritefox_core::pen::Pen>,
            /// Capas de tiles: "pixels" o "tiles", "auto", "manual" o "stack", y el tile del lápiz.
            #[serde(default)]
            tile_mode: spritefox_core::tilemap::TileMode,
            #[serde(default)]
            tile_pixel_mode: spritefox_core::tilemap::TilePixelMode,
            #[serde(default)]
            tile: u32,
        }
        fn opaque() -> u8 {
            255
        }
        let s: S = serde_json::from_str(settings).map_err(js)?;
        let color = hex_to_rgba(&s.color).ok_or_else(|| JsError::new("color no válido"))?;
        let st = StrokeSettings {
            tool: s.tool,
            color,
            size: s.size,
            shape: s.shape,
            angle: s.angle,
            unit: s.unit,
            pixel_perfect: s.pixel_perfect,
            filled: s.filled,
            radius: s.radius,
            opacity: s.opacity,
            ink: s.ink,
            mirror_x: s.mirror_x,
            mirror_y: s.mirror_y,
            diagonal: s.diagonal,
            color2: s.color2.as_deref().and_then(hex_to_rgba).unwrap_or([0; 4]),
            radial: s.radial,
            dither: s.dither,
            tile_x: s.tile_x,
            tile_y: s.tile_y,
            pen: s.pen,
            tile_mode: s.tile_mode,
            tile_pixel_mode: s.tile_pixel_mode,
            tile: s.tile,
        };
        if st.ink == spritefox_core::Ink::Shade {
            let ramp: Vec<_> = s.ramp.iter().filter_map(|c| hex_to_rgba(c)).collect();
            self.doc.set_shade(&ramp, s.back);
        }
        self.doc.stroke_begin(layer, frame, st, x, y).map_err(js)?;
        Ok(())
    }

    /// El próximo trazo de lápiz o borrador usa este dibujo (RGBA) como pincel.
    pub fn brush_set(&mut self, w: u32, h: u32, data: &[u8], sub: u8, pattern: bool) -> Result<(), JsError> {
        if w == 0 || h == 0 || data.len() != (w * h * 4) as usize {
            return Err(JsError::new("Ese pincel no es válido."));
        }
        self.doc.set_brush(spritefox_core::document::BrushImage { image: Image { width: w, height: h, data: data.to_vec() }, sub, pattern });
        Ok(())
    }

    /// Empieza a mover los cels de `layers`; sigue con `stroke_move` y `stroke_end`.
    #[allow(clippy::too_many_arguments)]
    pub fn move_begin(&mut self, layers: &[u32], frame: u32, from: u32, to: u32, subpixel: bool, x: i32, y: i32) -> Result<(), JsError> {
        let unit = if subpixel { spritefox_core::BrushUnit::Subpixel } else { spritefox_core::BrushUnit::Pixel };
        self.doc.move_begin_in(layers, frame, (from, to), unit, x, y).map_err(js)
    }

    /// Puntos en píxeles finos, aplanados: [x0, y0, x1, y1, …].
    pub fn stroke_move(&mut self, points: &[i32]) {
        let pts: Vec<(i32, i32)> = points.chunks_exact(2).map(|p| (p[0], p[1])).collect();
        self.doc.stroke_move(&pts);
    }

    /// Como `stroke_move`, con la presión del lápiz (0–1) en cada punto.
    pub fn stroke_move_pen(&mut self, points: &[i32], pressures: &[f32]) {
        let pts: Vec<(i32, i32, f32)> = points.chunks_exact(2).zip(pressures).map(|(p, &f)| (p[0], p[1], f)).collect();
        self.doc.stroke_move_pen(&pts);
    }

    /// Polígono: todos sus puntos, aplanados como en `stroke_move`. Curva:
    /// principio, final y hasta dónde se dobla.
    pub fn stroke_path(&mut self, points: &[i32]) {
        let pts: Vec<(i32, i32)> = points.chunks_exact(2).map(|p| (p[0], p[1])).collect();
        self.doc.stroke_path(&pts);
    }

    /// Deja el trazo en nada.
    pub fn stroke_cancel(&mut self) {
        self.doc.stroke_cancel();
    }

    pub fn stroke_anchor(&mut self, x: i32, y: i32) {
        self.doc.stroke_anchor(x, y);
    }

    /// Caja de lo pintado en esas capas: [x, y, w, h], o nada.
    pub fn content_rect(&self, layers: &[u32], from: u32, to: u32) -> Vec<i32> {
        self.doc.content_rect(layers, (from, to)).map(|r| vec![r.x, r.y, r.w, r.h]).unwrap_or_default()
    }

    pub fn stroke_end(&mut self) {
        self.doc.stroke_end();
    }

    #[allow(clippy::too_many_arguments)]
    pub fn fill(&mut self, layer: u32, frame: u32, x: i32, y: i32, color: &str, contiguous: bool, tolerance: u8) -> Result<bool, JsError> {
        let c = hex_to_rgba(color).ok_or_else(|| JsError::new("color no válido"))?;
        self.doc.fill(layer, frame, x, y, c, contiguous, tolerance).map_err(js)
    }

    /// Bote con opciones en JSON: { contiguous, tolerance, diagonal, all_layers, stop_at_grid, cell, opacity,
    /// tile_mode, tile_pixel_mode, tile }. En una capa de tiles con tile_mode "tiles" rellena celdas con `tile`.
    pub fn fill_with(&mut self, layer: u32, frame: u32, x: i32, y: i32, color: &str, opts: &str) -> Result<bool, JsError> {
        let c = hex_to_rgba(color).ok_or_else(|| JsError::new("color no válido"))?;
        let o: spritefox_core::FillOpts = serde_json::from_str(opts).map_err(js)?;
        self.doc.fill_with(layer, frame, x, y, c, o).map_err(js)
    }

    /// Convierte el sprite: "rgba", "grayscale" o "indexed"; `dither` solo a indexado.
    pub fn set_color_mode(&mut self, mode: &str, dither: bool) {
        let m = match mode {
            "grayscale" => ColorMode::Grayscale,
            "indexed" => ColorMode::Indexed,
            _ => ColorMode::Rgba,
        };
        self.doc.set_color_mode(m, dither);
    }

    pub fn layer_to_background(&mut self, id: u32, bg: &str) -> Result<(), JsError> {
        self.doc.float_drop();
        let c = hex_to_rgba(bg).ok_or_else(|| JsError::new("color no válido"))?;
        self.doc.layer_to_background(id, c).map_err(js)
    }

    pub fn background_to_layer(&mut self, id: u32) -> Result<(), JsError> {
        self.doc.float_drop();
        self.doc.background_to_layer(id).map_err(js)
    }

    pub fn layer_solo(&mut self, id: u32) -> Result<(), JsError> {
        self.doc.float_drop();
        self.doc.layer_solo(id).map_err(js)
    }

    /// Combina las capas elegidas (lista JSON de ids) en la más baja. Devuelve su id.
    pub fn layers_merge(&mut self, ids: &str) -> Result<u32, JsError> {
        let ids: Vec<u32> = serde_json::from_str(ids).map_err(|e| JsError::new(&e.to_string()))?;
        self.doc.float_drop();
        self.doc.layers_merge(&ids, "combinar capas").map_err(js)
    }

    pub fn layer_merge_down(&mut self, id: u32) -> Result<u32, JsError> {
        self.doc.float_drop();
        self.doc.layer_merge_down(id).map_err(js)
    }

    pub fn layers_merge_visible(&mut self) -> Result<u32, JsError> {
        self.doc.float_drop();
        self.doc.layers_merge_visible().map_err(js)
    }

    pub fn cel_copy(&mut self, layer: u32, from: u32, to: u32) -> Result<(), JsError> {
        self.doc.cel_copy(layer, from, to).map_err(js)
    }

    pub fn cel_link(&mut self, layer: u32, from: u32, to: u32) -> Result<(), JsError> {
        self.doc.cel_link(layer, from, to).map_err(js)
    }

    /// Miniatura de un cel en RGBA: el lado mayor del lienzo mide `max` como mucho.
    pub fn cel_thumbnail(&self, layer: u32, frame: u32, max: u32) -> Thumbnail {
        Thumbnail(spritefox_core::render::thumbnail(&self.doc.sprite, layer, frame, max).unwrap_or(Image::new(0, 0)))
    }

    /// Opacidad (0–255) de los cels de `layers` entre dos frames.
    pub fn cels_opacity(&mut self, layers: &[u32], from: u32, to: u32, opacity: u8) -> Result<(), JsError> {
        self.doc.cels_opacity(layers, from, to, opacity).map_err(js)
    }

    pub fn cel_unlink(&mut self, layer: u32, frame: u32) -> Result<(), JsError> {
        self.doc.cel_unlink(layer, frame).map_err(js)
    }

    /// Historial: { undo: [más antiguo … más reciente], redo: [siguiente … último] }.
    pub fn history(&self) -> String {
        let h = &self.doc.history;
        serde_json::json!({
            "undo": h.undo.iter().map(|e| e.label.as_str()).collect::<Vec<_>>(),
            "redo": h.redo.iter().rev().map(|e| e.label.as_str()).collect::<Vec<_>>(),
        })
        .to_string()
    }

    pub fn pick(&self, frame: u32, x: i32, y: i32) -> String {
        rgba_to_hex(self.doc.pick(frame, x, y))
    }

    pub fn undo(&mut self) -> Option<String> {
        self.doc.undo()
    }

    pub fn redo(&mut self) -> Option<String> {
        self.doc.redo()
    }

    pub fn layer_add(&mut self, above: Option<u32>, group: bool) -> u32 {
        self.doc.float_drop();
        self.doc.layer_add(above, group)
    }

    pub fn layer_remove(&mut self, id: u32) -> Result<(), JsError> {
        self.doc.float_drop();
        self.doc.layer_remove(id).map_err(js)
    }

    /// Propiedades en JSON (todas opcionales): { name, visible, locked, continuous, collapsed, opacity, clip, onion_ignore, blend }.
    pub fn layer_set(&mut self, id: u32, props: &str) -> Result<(), JsError> {
        self.doc.float_drop();
        let p: LayerProps = serde_json::from_str(props).map_err(js)?;
        self.doc.layer_set(id, p).map_err(js)
    }

    /// Mete las capas (lista JSON de ids) en un grupo nuevo. Devuelve su id.
    pub fn layers_group(&mut self, ids: &str) -> Result<u32, JsError> {
        let ids: Vec<u32> = serde_json::from_str(ids).map_err(js)?;
        self.doc.float_drop();
        self.doc.layers_group(&ids).map_err(js)
    }

    pub fn layer_ungroup(&mut self, id: u32) -> Result<(), JsError> {
        self.doc.float_drop();
        self.doc.layer_ungroup(id).map_err(js)
    }

    /// Lleva la capa al grupo `parent`, en el puesto `index` de abajo arriba (contado sin ella).
    pub fn layer_place(&mut self, id: u32, parent: Option<u32>, index: usize) -> Result<(), JsError> {
        self.doc.float_drop();
        self.doc.layer_place(id, parent, index).map_err(js)
    }

    pub fn layer_fold(&mut self, id: u32, folded: bool) {
        self.doc.layer_fold(id, folded);
    }

    pub fn layer_move(&mut self, id: u32, delta: i32) -> Result<(), JsError> {
        self.doc.float_drop();
        self.doc.layer_move(id, delta).map_err(js)
    }

    pub fn frame_add(&mut self, after: u32, copy: bool) -> u32 {
        self.doc.float_drop();
        self.doc.frame_add(after, copy)
    }

    pub fn frame_remove(&mut self, idx: u32) -> Result<(), JsError> {
        self.doc.float_drop();
        self.doc.frame_remove(idx).map_err(js)
    }

    pub fn frame_set_duration(&mut self, idx: u32, ms: u16) -> Result<(), JsError> {
        self.doc.float_drop();
        self.doc.frame_set_duration(idx, ms).map_err(js)
    }

    pub fn tag_add(&mut self, from: u32, to: u32, name: &str) -> Result<(), JsError> {
        self.doc.float_drop();
        self.doc.tag_add(from, to, name).map_err(js)
    }

    /// Borra los frames `from..=to` (un paso del historial).
    pub fn frame_remove_range(&mut self, from: u32, to: u32) -> Result<(), JsError> {
        self.doc.float_drop();
        self.doc.frame_remove_range(from, to).map_err(js)
    }

    /// Mueve los frames `from..=to` delante de `before`; devuelve dónde empieza el tramo.
    pub fn frame_move(&mut self, from: u32, to: u32, before: u32) -> Result<u32, JsError> {
        self.doc.float_drop();
        self.doc.frame_move(from, to, before).map_err(js)
    }

    pub fn frame_set_duration_range(&mut self, from: u32, to: u32, ms: u16) -> Result<(), JsError> {
        self.doc.float_drop();
        self.doc.frame_set_duration_range(from, to, ms).map_err(js)
    }

    /// Propiedades en JSON (todas opcionales): { name, from, to, direction, repeat, color: "#rrggbb" }.
    pub fn tag_set(&mut self, i: usize, props: &str) -> Result<(), JsError> {
        self.doc.float_drop();
        let mut p: TagProps = serde_json::from_str(props).map_err(js)?;
        let v: serde_json::Value = serde_json::from_str(props).map_err(js)?;
        if let Some(c) = v.get("color").and_then(|c| c.as_str()) {
            p.color = Some(hex_to_rgba(c).ok_or_else(|| JsError::new("color no válido"))?);
        }
        self.doc.tag_set(i, p).map_err(js)
    }

    pub fn tag_remove(&mut self, i: usize) -> Result<(), JsError> {
        self.doc.float_drop();
        self.doc.tag_remove(i).map_err(js)
    }

    pub fn palette_remove(&mut self, i: usize) -> Result<(), JsError> {
        self.doc.float_drop();
        self.doc.palette_remove(i).map_err(js)
    }

    /// Lleva el color `from` a la posición `pos` de la sección (0 = sin grupo).
    pub fn palette_place(&mut self, from: usize, section: usize, pos: usize) -> Result<usize, JsError> {
        self.doc.palette_place(from, section, pos).map_err(js)
    }

    pub fn palette_add(&mut self, color: &str, section: usize) -> Result<(), JsError> {
        let c = hex_to_rgba(color).ok_or_else(|| JsError::new("color no válido"))?;
        self.doc.palette_add(c, section).map_err(js)
    }

    /// La paleta del sprite vuelve a ser la de un sprite nuevo.
    pub fn palette_reset(&mut self) {
        self.doc.palette_reset();
    }

    /// Paleta nueva, al final; un color por línea (o ninguno). Devuelve su id.
    pub fn palettes_add(&mut self, name: &str, colors: &str) -> Result<u32, JsError> {
        let colors = if colors.trim().is_empty() { vec![] } else { spritefox_core::palette_io::read(colors.as_bytes()).map_err(js)? };
        self.doc.palettes_add(name, &colors).map_err(js)
    }

    pub fn palettes_remove(&mut self, id: u32) -> Result<(), JsError> {
        self.doc.palettes_remove(id).map_err(js)
    }

    pub fn palettes_rename(&mut self, id: u32, name: &str) -> Result<(), JsError> {
        self.doc.palettes_rename(id, name).map_err(js)
    }

    /// Lleva una paleta (0 = la del sprite) al puesto `to`, contado sin ella.
    pub fn palettes_move(&mut self, id: u32, to: usize) -> Result<(), JsError> {
        self.doc.palettes_move(id, to).map_err(js)
    }

    /// Esa paleta pasa a ser la del sprite, y la del sprite se queda con las demás, con el nombre `name`.
    pub fn palettes_use(&mut self, id: u32, name: &str) -> Result<(), JsError> {
        self.doc.palettes_use(id, name).map_err(js)
    }

    pub fn palettes_color_add(&mut self, id: u32, color: &str) -> Result<(), JsError> {
        let c = hex_to_rgba(color).ok_or_else(|| JsError::new("color no válido"))?;
        self.doc.palettes_color_add(id, c).map_err(js)
    }

    pub fn palettes_color_remove(&mut self, id: u32, i: usize) -> Result<(), JsError> {
        self.doc.palettes_color_remove(id, i).map_err(js)
    }

    /// Lleva el color `i` de una paleta a la posición `pos` de otra (o de la misma, sin contarlo a él). Devuelve dónde queda.
    pub fn palettes_color_move(&mut self, from: u32, i: usize, to: u32, section: usize, pos: usize) -> Result<usize, JsError> {
        self.doc.palettes_color_move(from, i, to, section, pos).map_err(js)
    }

    pub fn palette_group_add(&mut self, name: &str, from: Option<usize>) -> Result<u32, JsError> {
        self.doc.palette_group_add(name, from).map_err(js)
    }

    pub fn palette_group_rename(&mut self, id: u32, name: &str) -> Result<(), JsError> {
        self.doc.palette_group_rename(id, name).map_err(js)
    }

    pub fn palette_group_remove(&mut self, id: u32) -> Result<(), JsError> {
        self.doc.palette_group_remove(id).map_err(js)
    }

    pub fn palette_group_move(&mut self, id: u32, dir: i32) -> Result<(), JsError> {
        self.doc.palette_group_move(id, dir).map_err(js)
    }

    /// Carga una paleta de un archivo (.gpl, .pal, .hex o PNG). Devuelve cuántos colores tiene.
    pub fn palette_read(&mut self, bytes: &[u8]) -> Result<usize, JsError> {
        let colors = spritefox_core::palette_io::read(bytes).map_err(js)?;
        self.doc.palette_load(&colors).map_err(js)?;
        Ok(colors.len())
    }

    /// Cambia la paleta: un color por línea, y sus grupos como JSON `[["nombre", inicio], …]`.
    pub fn palette_load(&mut self, colors: &str, groups: &str) -> Result<(), JsError> {
        let groups: Vec<(String, usize)> = serde_json::from_str(groups).map_err(js)?;
        let colors = spritefox_core::palette_io::read(colors.as_bytes()).map_err(js)?;
        self.doc.palette_load_groups(&colors, &groups).map_err(js)
    }

    /// Añade los colores (uno por línea) que falten, detrás del color `after` o al final. Devuelve cuántos.
    pub fn palette_extend(&mut self, after: Option<usize>, colors: &str) -> Result<usize, JsError> {
        let colors = spritefox_core::palette_io::read(colors.as_bytes()).map_err(js)?;
        self.doc.palette_extend(after, &colors).map_err(js)
    }

    /// Los colores del dibujo, uno por línea, del más usado al que menos.
    pub fn used_colors(&self) -> Result<String, JsError> {
        Ok(spritefox_core::palette_io::write(&self.doc.used_colors().map_err(js)?, "hex", ""))
    }

    /// La paleta como archivo «gpl», «pal» o «hex».
    pub fn palette_write(&self, format: &str, name: &str) -> String {
        spritefox_core::palette_io::write(&self.doc.sprite.s.palette, format, name)
    }

    pub fn set_palette_entry(&mut self, i: usize, color: &str) -> Result<(), JsError> {
        self.doc.float_drop();
        let c = hex_to_rgba(color).ok_or_else(|| JsError::new("color no válido"))?;
        self.doc.set_palette_entry(i, c);
        Ok(())
    }

    pub fn stroke_active(&self) -> bool {
        self.doc.stroke_active()
    }

    pub fn is_dirty(&self) -> bool {
        self.doc.is_dirty()
    }

    pub fn subpixel_detail(&self) -> u32 {
        self.doc.subpixel_detail() as u32
    }

    /// Con qué ancho y alto se ve cada píxel: 1:1, 2:1 o 1:2.
    pub fn set_pixel_ratio(&mut self, w: u8, h: u8) -> Result<(), JsError> {
        self.doc.set_pixel_ratio((w, h)).map_err(js)
    }

    pub fn set_subdivision(&mut self, n: u8) -> Result<(), JsError> {
        self.doc.set_subdivision(n).map_err(js)
    }

    /// Voltea el sprite entero, o solo los cels de `layers` si no es None.
    pub fn flip(&mut self, horizontal: bool, layers: Option<Vec<u32>>, frame: u32, from: u32, to: u32) -> Result<(), JsError> {
        self.doc.flip(horizontal, layers.as_deref().map(|l| (l, frame, (from, to)))).map_err(js)
    }

    pub fn rotate(&mut self, quarter: u8) {
        self.doc.rotate(quarter)
    }

    pub fn resize_sprite(&mut self, w: u32, h: u32) -> Result<(), JsError> {
        self.doc.resize_sprite(w, h).map_err(js)
    }

    pub fn resize_canvas(&mut self, left: i32, top: i32, right: i32, bottom: i32) -> Result<(), JsError> {
        self.doc.resize_canvas(left, top, right, bottom).map_err(js)
    }

    /// Centra lo seleccionado en `layers`, o todo el dibujo. Ver `Document::center`.
    #[allow(clippy::too_many_arguments)]
    pub fn center(&mut self, layers: &[u32], frame: u32, from: u32, to: u32, horizontal: bool, vertical: bool, unit: i32) -> Result<bool, JsError> {
        self.doc.center_in(layers, frame, (from, to), horizontal, vertical, unit).map_err(js)
    }

    pub fn trim(&mut self) -> Result<bool, JsError> {
        self.doc.trim().map_err(js)
    }

    /* ───────────── Selección ───────────── */

    /// Rectángulo en píxeles finos. `mode`: replace, add, subtract, intersect.
    pub fn select_rect(&mut self, x: i32, y: i32, w: i32, h: i32, mode_: &str) -> bool {
        self.doc.select_rect(x, y, w, h, mode(mode_))
    }

    /// Lazo. Puntos en píxeles finos, aplanados: [x0, y0, x1, y1, …].
    pub fn select_lasso(&mut self, points: &[i32], subpixel: bool, mode_: &str) -> bool {
        let pts: Vec<(i32, i32)> = points.chunks_exact(2).map(|p| (p[0], p[1])).collect();
        self.doc.select_lasso(&pts, subpixel, mode(mode_))
    }

    /// Varita, con las opciones del bote en JSON (ver `fill_with`).
    pub fn select_color(&mut self, layer: u32, frame: u32, x: i32, y: i32, opts: &str, mode_: &str) -> Result<bool, JsError> {
        let o: spritefox_core::FillOpts = serde_json::from_str(opts).map_err(js)?;
        Ok(self.doc.select_color(layer, frame, x, y, o, mode(mode_)))
    }

    /// Selección mágica: los objetos que se ven dentro del rectángulo. False si no hay ninguno.
    pub fn select_objects(&mut self, frame: u32, x: i32, y: i32, w: i32, h: i32, mode_: &str) -> bool {
        self.doc.select_objects(frame, x, y, w, h, mode(mode_))
    }

    pub fn select_all(&mut self) -> bool {
        self.doc.select_all()
    }

    pub fn deselect(&mut self) -> bool {
        self.doc.deselect()
    }

    pub fn reselect(&mut self) -> bool {
        self.doc.reselect()
    }

    pub fn invert_selection(&mut self) -> bool {
        self.doc.invert_selection()
    }

    pub fn select_layer(&mut self, layer: u32, frame: u32, mode_: &str) -> bool {
        self.doc.select_layer(layer, frame, mode(mode_))
    }

    /// [x, y, w, h] de la selección en píxeles finos; vacío sin selección.
    pub fn selection_rect(&self) -> Vec<i32> {
        self.doc.selection().map(|m| vec![m.x, m.y, m.w as i32, m.h as i32]).unwrap_or_default()
    }

    /// Un byte por sub-píxel del rectángulo de la selección (meta.selection); vacío sin selección.
    pub fn selection_mask(&self) -> Vec<u8> {
        self.doc.selection().map(|m| m.bytes()).unwrap_or_default()
    }

    pub fn float_begin(&mut self, layers: &[u32], frame: u32, from: u32, to: u32, copy: bool) -> Result<(), JsError> {
        self.doc.float_begin_in(layers, frame, (from, to), copy).map_err(js)
    }

    /// Transformación en JSON: { x, y, w, h, angle, px, py, flip_x, flip_y }.
    pub fn float_set(&mut self, t: &str) -> Result<(), JsError> {
        let t: Transform = serde_json::from_str(t).map_err(js)?;
        self.doc.float_set(t).map_err(js)
    }

    pub fn float_drop(&mut self) {
        self.doc.float_drop()
    }

    pub fn float_cancel(&mut self) {
        self.doc.float_cancel()
    }

    /// Píxeles RGBA de lo seleccionado en el cel (o del cel entero); su sitio queda en `copied_rect`.
    pub fn copy_selection(&mut self, layer: u32, frame: u32) -> Vec<u8> {
        let (r, img) = self.doc.copy_selection(layer, frame);
        self.copied = [r.x, r.y, r.w, r.h];
        img.data
    }

    pub fn copied_rect(&self) -> Vec<i32> {
        self.copied.to_vec()
    }

    /// Sprite nuevo con lo que se ve en lo seleccionado, en los frames `from..=to`.
    pub fn from_selection(&mut self, from: u32, to: u32, seed: f64) -> Result<Engine, JsError> {
        let doc = self.doc.from_selection((from, to), seed as u64).map_err(js)?;
        Ok(Engine { doc, frame: Vec::new(), copied: [0; 4] })
    }

    pub fn clear_selection(&mut self, layers: &[u32], from: u32, to: u32, label: &str) -> Result<bool, JsError> {
        self.doc.clear_selection_in(layers, (from, to), label).map_err(js)
    }

    /// Invierte los colores de lo seleccionado (o del cel entero). False si no había nada.
    pub fn invert_colors(&mut self, layers: &[u32], from: u32, to: u32) -> Result<bool, JsError> {
        self.doc.invert_colors(layers, (from, to)).map_err(js)
    }

    /// Como `render`, pero con la luz de `opts` (JSON de `LightOpts`) puesta en esas capas. No cambia el documento.
    pub fn light_preview(&mut self, layers: &[u32], frame: u32, opts: &str) -> Result<*const u8, JsError> {
        let o: spritefox_core::light::LightOpts = serde_json::from_str(opts).map_err(js)?;
        self.doc.light_preview(layers, frame, &o, &mut self.frame).map_err(js)?;
        Ok(self.frame.as_ptr())
    }

    /// Pone esa luz en las capas y los frames de `from` a `to`; con `as_layer`, en una capa nueva. False si no cambió nada.
    pub fn light_apply(&mut self, layers: &[u32], from: u32, to: u32, opts: &str, as_layer: bool) -> Result<bool, JsError> {
        let o: spritefox_core::light::LightOpts = serde_json::from_str(opts).map_err(js)?;
        self.doc.light_apply(layers, (from, to), &o, as_layer).map_err(js)
    }

    /// Los ajustes preparados de la luz, en JSON.
    pub fn light_presets() -> String {
        serde_json::to_string(&spritefox_core::light::presets()).unwrap()
    }

    /// Pega una imagen en cada capa de `layers`: `data` son sus píxeles, seguidos.
    #[allow(clippy::too_many_arguments)]
    pub fn paste(&mut self, layers: &[u32], frame: u32, w: u32, h: u32, data: &[u8], src_sub: u8, x: i32, y: i32) -> Result<(), JsError> {
        let imgs = split_images(layers.len(), w, h, data)?;
        self.doc.paste(layers.iter().copied().zip(imgs).collect(), frame, src_sub, x, y).map_err(js)
    }

    /// Como `paste`, en capas nuevas encima de `above` con los nombres de `names` (JSON).
    #[allow(clippy::too_many_arguments)]
    pub fn paste_as_layers(&mut self, above: u32, names: &str, frame: u32, w: u32, h: u32, data: &[u8], src_sub: u8, x: i32, y: i32) -> Result<Vec<u32>, JsError> {
        let names: Vec<String> = serde_json::from_str(names).map_err(js)?;
        let imgs = split_images(names.len(), w, h, data)?;
        self.doc.paste_as_layers(above, names.into_iter().zip(imgs).collect(), frame, src_sub, x, y).map_err(js)
    }

    pub fn copy_frames(&mut self, from: u32, to: u32) -> Result<Clip, JsError> {
        self.doc.copy_frames(from, to).map(Clip).map_err(js)
    }

    pub fn copy_layers(&mut self, layers: &[u32]) -> Result<Clip, JsError> {
        self.doc.copy_layers(layers).map(Clip).map_err(js)
    }

    pub fn copy_cels(&mut self, layers: &[u32], from: u32, to: u32) -> Result<Clip, JsError> {
        self.doc.copy_cels(layers, from, to).map(Clip).map_err(js)
    }

    /// Pega `clip` en las capas `target` y el frame `frame`. Devuelve dónde quedó, en JSON.
    pub fn paste_clip(&mut self, clip: &Clip, target: &[u32], frame: u32) -> Result<String, JsError> {
        let p = self.doc.paste_clip(&clip.0, target, frame).map_err(js)?;
        serde_json::to_string(&p).map_err(js)
    }

    /// Duplica las capas; devuelve dónde quedó, como `paste_clip`.
    pub fn layers_duplicate(&mut self, layers: &[u32]) -> Result<String, JsError> {
        let p = self.doc.layers_duplicate(layers).map_err(js)?;
        serde_json::to_string(&p).map_err(js)
    }

    /// Herramienta de Claude (MCP) sobre este documento. `args` en JSON;
    /// devuelve `{ text, image? }` en JSON. `layer` y `frame`: los activos.
    pub fn mcp_call(&mut self, tool: &str, args: &str, layer: Option<u32>, frame: u32) -> Result<String, JsError> {
        self.doc.float_drop();
        let a: serde_json::Value = serde_json::from_str(args).map_err(js)?;
        let out = spritefox_core::mcp::call(&mut self.doc, tool, &a, spritefox_core::mcp::Ctx { layer, frame }).map_err(|e| JsError::new(&e))?;
        Ok(out.to_string())
    }

    /// Las herramientas que el servidor MCP le ofrece a Claude, en JSON.
    pub fn mcp_tools(files: bool) -> String {
        spritefox_core::mcp::tools(files).to_string()
    }

    /// Copia de seguridad: los bytes de un `.spritefox`, sin darlo por guardado.
    pub fn backup(&mut self) -> Result<Vec<u8>, JsError> {
        self.doc.backup_bytes().map_err(js)
    }

    pub fn mark_unsaved(&mut self) {
        self.doc.mark_unsaved();
    }

    pub fn save(&mut self) -> Result<Vec<u8>, JsError> {
        self.doc.float_drop();
        self.doc.save_bytes().map_err(js)
    }

    pub fn export_png(&self, frame: u32, scale: u32, pixel_resolution: bool, apply_ratio: Option<bool>) -> Result<Vec<u8>, JsError> {
        export::png(&self.doc.sprite, frame, opts(scale, pixel_resolution, apply_ratio)).map_err(js)
    }

    pub fn export_gif(&self, frames: &[u32], scale: u32, pixel_resolution: bool, apply_ratio: Option<bool>) -> Result<Vec<u8>, JsError> {
        export::gif(&self.doc.sprite, frames, opts(scale, pixel_resolution, apply_ratio)).map_err(js)
    }

    /// De `frames`, los que no enseñan nada exportados así.
    pub fn empty_frames(&self, frames: &[u32], pixel_resolution: bool, gif: bool) -> Vec<u32> {
        let min_alpha = if gif { export::GIF_ALPHA } else { 1 };
        spritefox_core::empty::empty_frames(&self.doc.sprite, frames, opts(1, pixel_resolution, None), min_alpha)
    }

    /// Lo que traía el archivo abierto y SpriteFox no tiene.
    pub fn lost(&self) -> Vec<String> {
        self.doc.lost.iter().map(|s| s.to_string()).collect()
    }

    pub fn export_ase(&self, pixel_resolution: bool) -> Result<Vec<u8>, JsError> {
        spritefox_core::ase::save(&self.doc.sprite, pixel_resolution).map_err(js)
    }

    /// Empieza un GIF: luego, un `Exporter.add` por frame.
    pub fn start_gif(&self, scale: u32, pixel_resolution: bool, apply_ratio: Option<bool>) -> Result<Exporter, JsError> {
        let w = export::GifWriter::new(&self.doc.sprite, opts(scale, pixel_resolution, apply_ratio)).map_err(js)?;
        Ok(Exporter { writer: Some(Writer::Gif(w)), json: String::new(), normals: None })
    }

    /// Empieza un sprite sheet de `count` frames.
    #[allow(clippy::too_many_arguments)]
    pub fn start_sheet(&self, count: u32, layout: &str, padding: u32, pow2: bool, scale: u32, pixel_resolution: bool, apply_ratio: Option<bool>) -> Result<Exporter, JsError> {
        let l = match layout {
            "vertical" => SheetLayout::Vertical,
            "grid" => SheetLayout::Grid,
            _ => SheetLayout::Horizontal,
        };
        let w = export::SheetWriter::new(&self.doc.sprite, count, l, padding, pow2, opts(scale, pixel_resolution, apply_ratio)).map_err(js)?;
        Ok(Exporter { writer: Some(Writer::Sheet(w)), json: String::new(), normals: None })
    }

    /// Orden de reproducción de un tramo (dirección: forward, reverse, ping_pong, ping_pong_reverse).
    pub fn play_order(from: u32, to: u32, direction: &str) -> Vec<u32> {
        let d = serde_json::from_str(&format!("\"{direction}\"")).unwrap_or(spritefox_core::model::Direction::Forward);
        export::play_order(from, to, d)
    }
}

/// Celdas que cubre el pincel (pares x, y alrededor del centro), para la vista previa de S12.
#[wasm_bindgen]
pub fn brush_offsets(shape: &str, size: u32, angle: i32) -> Result<Vec<i32>, JsError> {
    let shape: spritefox_core::BrushShape = serde_json::from_str(&format!("\"{shape}\"")).map_err(js)?;
    Ok(spritefox_core::brush_offsets(shape, size.clamp(1, 64), angle).into_iter().flat_map(|(x, y)| [x, y]).collect())
}

/// Los colores de un archivo de paleta (.gpl, .pal, .hex o PNG), uno por línea.
#[wasm_bindgen]
pub fn palette_colors(bytes: &[u8]) -> Result<String, JsError> {
    Ok(spritefox_core::palette_io::write(&spritefox_core::palette_io::read(bytes).map_err(js)?, "hex", ""))
}

/// Unos colores (uno por línea) como archivo de paleta «gpl», «pal» o «hex».
#[wasm_bindgen]
pub fn palette_file(colors: &str, format: &str, name: &str) -> Result<String, JsError> {
    Ok(spritefox_core::palette_io::write(&spritefox_core::palette_io::read(colors.as_bytes()).map_err(js)?, format, name))
}

/// Parte `data` en `n` imágenes de `w`×`h`.
pub(crate) fn split_images(n: usize, w: u32, h: u32, data: &[u8]) -> Result<Vec<Image>, JsError> {
    let size = (w as usize) * (h as usize) * 4;
    if n == 0 || size == 0 || data.len() != size * n {
        return Err(JsError::new("El portapapeles no tiene el tamaño esperado."));
    }
    Ok(data.chunks_exact(size).map(|d| Image { width: w, height: h, data: d.to_vec() }).collect())
}

fn named_images(names: &str, sizes: &[u32], data: &[u8]) -> Result<Vec<(String, Image)>, JsError> {
    let names: Vec<String> = serde_json::from_str(names).map_err(js)?;
    let total: usize = sizes.chunks(2).map(|s| s.iter().map(|&n| n as usize).product::<usize>() * 4).sum();
    if sizes.len() != names.len() * 2 || data.len() != total {
        return Err(JsError::new("Las imágenes no tienen el tamaño esperado."));
    }
    let mut rest = data;
    Ok(names
        .into_iter()
        .zip(sizes.chunks_exact(2))
        .map(|(name, s)| {
            let (d, r) = rest.split_at(s[0] as usize * s[1] as usize * 4);
            rest = r;
            (name, Image { width: s[0], height: s[1], data: d.to_vec() })
        })
        .collect())
}
