//! Mapas de normales (ver `spritefox_core::normals`). Las coordenadas van en
//! píxeles finos del lienzo, como las de los trazos. Los parámetros viajan en
//! JSON; las vistas se dejan en el búfer del frame, como `render`.

use crate::{js, opts, Engine, Exporter, Writer};
use spritefox_core::export::{self, SheetLayout};
use spritefox_core::lighting::{decode, Light, Shading};
use spritefox_core::normal_export;
use spritefox_core::normals::{Params, Preset};
use wasm_bindgen::prelude::*;

fn params(json: &str) -> Result<Params, JsError> {
    serde_json::from_str(json).map_err(js)
}

/// Los trozos de mapa de `data` (uno por capa, seguidos): None donde no hay nada dibujado.
fn map_parts(n: usize, w: u32, h: u32, data: &[u8]) -> Result<Vec<Option<spritefox_core::model::Image>>, JsError> {
    if data.is_empty() {
        return Ok(Vec::new());
    }
    Ok(crate::split_images(n, w, h, data)?.into_iter().map(|i| i.data.chunks_exact(4).any(|p| p[3] > 0).then_some(i)).collect())
}

#[wasm_bindgen]
impl Engine {
    /// Lo seleccionado del mapa de normales de `layer`, con el rectángulo de `copy_selection`. Vacío si no tiene mapa.
    pub fn copy_selection_map(&mut self, layer: u32, frame: u32) -> Vec<u8> {
        self.doc.copy_selection_map(layer, frame).map(|i| i.data).unwrap_or_default()
    }

    /// Como `paste`, con los trozos de mapa de `maps` (uno por capa, seguidos; vacío si no hay).
    #[allow(clippy::too_many_arguments)]
    pub fn paste_with_maps(&mut self, layers: &[u32], frame: u32, w: u32, h: u32, data: &[u8], maps: &[u8], src_sub: u8, x: i32, y: i32) -> Result<(), JsError> {
        let imgs = crate::split_images(layers.len(), w, h, data)?;
        let maps = map_parts(layers.len(), w, h, maps)?;
        self.doc.paste_with_maps(layers.iter().copied().zip(imgs).collect(), maps, frame, src_sub, x, y).map_err(js)
    }

    /// Como `paste_as_layers`, con los trozos de mapa de `maps`.
    #[allow(clippy::too_many_arguments)]
    pub fn paste_as_layers_with_maps(&mut self, above: u32, names: &str, frame: u32, w: u32, h: u32, data: &[u8], maps: &[u8], src_sub: u8, x: i32, y: i32) -> Result<Vec<u32>, JsError> {
        let names: Vec<String> = serde_json::from_str(names).map_err(js)?;
        let imgs = crate::split_images(names.len(), w, h, data)?;
        let maps = map_parts(names.len(), w, h, maps)?;
        self.doc.paste_as_layers_with_maps(above, names.into_iter().zip(imgs).collect(), maps, frame, src_sub, x, y).map_err(js)
    }

    /// Los ajustes preparados: [{ id, name, params }].
    pub fn normals_presets() -> String {
        let list: Vec<_> = Preset::ALL
            .iter()
            .map(|p| serde_json::json!({ "id": serde_json::to_value(p).unwrap(), "name": p.name(), "params": p.params() }))
            .collect();
        serde_json::to_string(&list).unwrap()
    }

    /// La capa con el mapa de normales de `layer` (o `layer` misma si lo es).
    pub fn normals_layer(&self, layer: u32) -> Option<u32> {
        if self.doc.sprite.is_normal_map(layer) { Some(layer) } else { self.doc.normals_layer(layer) }
    }

    /// Genera el mapa de la capa en los frames `from..=to`. Devuelve la capa del mapa.
    pub fn normals_create(&mut self, layer: u32, from: u32, to: u32, params_json: &str) -> Result<u32, JsError> {
        self.doc.normals_create(layer, from, to, &params(params_json)?).map_err(js)
    }

    /// Deja en el búfer cómo saldría el mapa con esos ajustes (sin tocar nada).
    pub fn normals_preview(&mut self, layer: u32, frame: u32, params_json: &str) -> Result<*const u8, JsError> {
        self.frame = self.doc.normals_preview(layer, frame, &params(params_json)?).map_err(js)?.data;
        Ok(self.frame.as_ptr())
    }

    /// El mapa de normales visible del frame, en el búfer (transparente si no hay).
    pub fn render_normals(&mut self, frame: u32) -> *const u8 {
        let sp = &self.doc.sprite;
        self.frame = normal_export::normals_frame(sp, frame).map_or_else(|| vec![0; (sp.width * sp.height * 4) as usize], |i| i.data);
        self.frame.as_ptr()
    }

    /// El frame con una luz de prueba: { x, y, height, radius, intensity, color } y { ambient, steps, dither }.
    pub fn render_lit(&mut self, frame: u32, light: &str, shading: &str) -> Result<*const u8, JsError> {
        let (l, s): (Light, Shading) = (serde_json::from_str(light).map_err(js)?, serde_json::from_str(shading).map_err(js)?);
        self.frame = normal_export::lit(&self.doc.sprite, frame, &l, &s);
        Ok(self.frame.as_ptr())
    }

    pub fn normals_clear(&mut self, layer: u32) -> Result<(), JsError> {
        self.doc.float_drop();
        self.doc.normals_clear(layer).map_err(js)
    }

    pub fn normals_invert_y(&mut self, layer: u32) -> Result<(), JsError> {
        self.doc.normals_invert_y(layer).map_err(js)
    }

    /// Usa esa PNG (del tamaño del lienzo) como mapa de la capa en `frame`.
    pub fn normals_import_png(&mut self, layer: u32, frame: u32, png: &[u8]) -> Result<u32, JsError> {
        let img = spritefox_core::format::decode_png(png).map_err(js)?;
        self.doc.normals_import(layer, frame, img).map_err(js)
    }

    /// Suaviza alrededor de los puntos (pares x, y). Devuelve si cambió algo.
    pub fn normals_smooth(&mut self, layer: u32, frame: u32, points: &[i32], radius: i32, strength: f32) -> Result<bool, JsError> {
        let pts: Vec<(i32, i32)> = points.chunks_exact(2).map(|p| (p[0], p[1])).collect();
        self.doc.normals_smooth(layer, frame, &pts, radius, strength).map_err(js)
    }

    /// La dirección (x, y, z) del mapa de la capa en ese píxel; vacío si no hay.
    pub fn normals_pick(&self, layer: u32, frame: u32, x: i32, y: i32) -> Vec<f32> {
        let sp = &self.doc.sprite;
        let Some(map) = (if sp.is_normal_map(layer) { Some(layer) } else { sp.normals_of(layer) }) else { return Vec::new() };
        sp.cel_on_canvas(map, frame).and_then(|i| i.get(x, y)).and_then(decode).map(|n| n.to_vec()).unwrap_or_default()
    }

    /// El PNG de las normales de un frame, con las mismas medidas que `export_png`.
    pub fn export_png_normals(&self, frame: u32, scale: u32, pixel_resolution: bool, apply_ratio: Option<bool>) -> Result<Vec<u8>, JsError> {
        let n = normal_export::normals_sprite(&self.doc.sprite).ok_or_else(|| JsError::new("Ninguna capa tiene mapa de normales."))?;
        export::png(&n, frame, opts(scale, pixel_resolution, apply_ratio)).map_err(js)
    }

    /// Como `start_sheet`, pero con las normales: misma disposición que la del dibujo.
    #[allow(clippy::too_many_arguments)]
    pub fn start_sheet_normals(&self, count: u32, layout: &str, padding: u32, pow2: bool, scale: u32, pixel_resolution: bool, apply_ratio: Option<bool>) -> Result<Exporter, JsError> {
        let n = normal_export::normals_sprite(&self.doc.sprite).ok_or_else(|| JsError::new("Ninguna capa tiene mapa de normales."))?;
        let l = match layout {
            "vertical" => SheetLayout::Vertical,
            "grid" => SheetLayout::Grid,
            _ => SheetLayout::Horizontal,
        };
        let w = export::SheetWriter::new(&n, count, l, padding, pow2, opts(scale, pixel_resolution, apply_ratio)).map_err(js)?;
        Ok(Exporter { writer: Some(Writer::Sheet(w)), json: String::new(), normals: Some(n) })
    }

    /// El nombre del mapa que va con una imagen: `a.png` → `a_n.png`.
    pub fn normal_name(name: &str) -> String {
        normal_export::normal_name(name)
    }

    /// Un recurso CanvasTexture de Godot (.tres) con el dibujo y su mapa.
    pub fn canvas_texture(diffuse: &str, normal: &str) -> String {
        normal_export::canvas_texture(diffuse, normal)
    }
}
