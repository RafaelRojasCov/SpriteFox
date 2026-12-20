//! «Girar sin perder calidad…»: vista previa, aplicar y crear giros.
//! Las opciones van en JSON: { angle, method, cleanup: { strays, joins }, pivot }.

use crate::{js, Engine};
use spritefox_core::rotate_apply::RotateOpts;
use spritefox_core::rotate_hq::METHODS;
use wasm_bindgen::prelude::*;

fn parse(opts: &str) -> Result<RotateOpts, JsError> {
    serde_json::from_str(opts).map_err(js)
}

#[wasm_bindgen]
impl Engine {
    /// Cómo queda el giro con cada método, sin cambiar nada. Vacío si no hay
    /// nada que girar. Si no: x, y, ancho, alto, el método recomendado (índice
    /// en nearest, rotsprite, shear, dominant, edges), la longitud de su porqué y la
    /// ampliación k (0 si no es una; cada uno u32 en little endian), luego las cinco imágenes RGBA y al final el porqué en UTF-8.
    pub fn rotate_hq_preview(&self, layers: &[u32], frame: u32, opts: &str) -> Result<Vec<u8>, JsError> {
        let Some(p) = self.doc.rotate_hq_preview(layers, frame, &parse(opts)?).map_err(js)? else { return Ok(Vec::new()) };
        let advised = METHODS.iter().position(|m| *m == p.advice.method).unwrap_or(1) as u32;
        let mut out = Vec::new();
        for v in [p.x as u32, p.y as u32, p.w, p.h, advised, p.advice.reason.len() as u32, p.scale] {
            out.extend_from_slice(&v.to_le_bytes());
        }
        for img in &p.images {
            out.extend_from_slice(img);
        }
        out.extend_from_slice(p.advice.reason.as_bytes());
        Ok(out)
    }

    /// Gira lo seleccionado (o el cel) de esas capas en un paso. False si no había nada.
    pub fn rotate_hq_apply(&mut self, layers: &[u32], frame: u32, opts: &str) -> Result<bool, JsError> {
        self.doc.rotate_hq_apply(layers, frame, &parse(opts)?).map_err(js)
    }

    /// Crea `n` frames con las direcciones, cada uno desde el original. Devuelve el primero.
    pub fn rotate_hq_directions(&mut self, layers: &[u32], frame: u32, n: u32, grow: bool, opts: &str) -> Result<u32, JsError> {
        self.doc.rotate_hq_directions(layers, frame, n, grow, &parse(opts)?).map_err(js)
    }
}
