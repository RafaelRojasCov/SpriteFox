//! Exportar un tileset: un PNG con sus tiles (en una fila o en una rejilla de N
//! columnas, con o sin el tile 0) y, para Godot 4, un `TileSet` en texto
//! (`.tres`) que recorta los tiles de ese PNG.
//!
//! Los tiles salen como se ven, a la misma escala y resolución que las demás
//! exportaciones (`ExportOpts`): a píxel o a sub-píxel, y con la relación de
//! aspecto si se pide. El tile con número `i` queda en la casilla `j`: con el
//! tile 0, `j = i`; sin él, `j = i - 1`.

use crate::export::ExportOpts;
use crate::format::{encode_png, FormatError};
use crate::godot::{quoted, uid_of};
use crate::model::{Image, Sprite, Tileset, TilesetId};
use crate::render;
use serde::Deserialize;
use std::fmt::Write;

/// Píxeles que puede tener la imagen.
const MAX_PIXELS: u64 = 1 << 26;

/// Cómo se colocan los tiles en la imagen.
#[derive(Clone, Copy, Debug, Deserialize)]
pub struct TilesetLayout {
    /// Casillas por fila. 0: todos en una sola fila.
    pub columns: u32,
    /// Deja la casilla del tile 0 (el vacío) como primera.
    pub include_empty: bool,
}

/// Dónde va cada tile y cuánto mide.
struct Plan<'a> {
    ts: &'a Tileset,
    /// Número del primer tile que se exporta (0 o 1).
    first: usize,
    cols: u32,
    rows: u32,
    /// Tamaño de cada tile de salida.
    tile: (u32, u32),
}

impl<'a> Plan<'a> {
    fn new(sp: &'a Sprite, id: TilesetId, l: TilesetLayout, o: ExportOpts) -> Result<Plan<'a>, FormatError> {
        let ts = sp.s.tilesets.iter().find(|t| t.id == id).ok_or_else(|| FormatError("Ese tileset no existe.".into()))?;
        let first = if l.include_empty { 0 } else { 1 };
        let n = ts.tiles.len().saturating_sub(first) as u32;
        if n == 0 {
            return Err(FormatError("El tileset no tiene tiles que exportar: dibuja alguno o incluye el tile vacío.".into()));
        }
        let cols = if l.columns == 0 { n } else { l.columns.min(n) };
        let rows = n.div_ceil(cols);
        let sub = if o.pixel_resolution { sp.subdivision as u32 } else { 1 };
        let k = o.scales(sp);
        let tile = (ts.tile_w * sp.subdivision as u32 / sub * k.0, ts.tile_h * sp.subdivision as u32 / sub * k.1);
        let size = (cols as u64 * tile.0 as u64) * (rows as u64 * tile.1 as u64);
        if size > MAX_PIXELS || cols as u64 * tile.0 as u64 > u32::MAX as u64 || rows as u64 * tile.1 as u64 > u32::MAX as u64 {
            return Err(FormatError("La imagen del tileset es demasiado grande: baja la escala o usa más columnas.".into()));
        }
        Ok(Plan { ts, first, cols, rows, tile })
    }

    /// Un tile a la resolución y escala de salida.
    fn tile_rgba(&self, sp: &Sprite, i: usize, o: ExportOpts) -> Vec<u8> {
        let (w, h) = (self.ts.tile_w * sp.subdivision as u32, self.ts.tile_h * sp.subdivision as u32);
        let blank = Image::new(w, h);
        let img = self.ts.tiles.get(i).and_then(|id| sp.images.get(id)).filter(|t| (t.width, t.height) == (w, h)).unwrap_or(&blank);
        let (data, w, h) = if o.pixel_resolution { render::to_pixel_resolution(&img.data, w, h, sp.subdivision as u32) } else { (img.data.clone(), w, h) };
        render::scale_nearest(&data, w, h, o.scales(sp))
    }

    fn image(&self, sp: &Sprite, o: ExportOpts) -> (Vec<u8>, u32, u32) {
        let (tw, th) = self.tile;
        let (w, h) = (self.cols * tw, self.rows * th);
        let mut out = vec![0u8; w as usize * h as usize * 4];
        for j in 0..(self.ts.tiles.len() - self.first) {
            let t = self.tile_rgba(sp, self.first + j, o);
            let (x0, y0) = (j as u32 % self.cols * tw, j as u32 / self.cols * th);
            for y in 0..th {
                let (s, d) = ((y * tw * 4) as usize, (((y0 + y) * w + x0) * 4) as usize);
                out[d..d + (tw * 4) as usize].copy_from_slice(&t[s..s + (tw * 4) as usize]);
            }
        }
        (out, w, h)
    }
}

/// El PNG con los tiles del tileset.
pub fn png(sp: &Sprite, tileset: TilesetId, l: TilesetLayout, o: ExportOpts) -> Result<Vec<u8>, FormatError> {
    let plan = Plan::new(sp, tileset, l, o)?;
    let (data, w, h) = plan.image(sp, o);
    encode_png(&data, w, h)
}

/// Tamaño del PNG y de cada tile, sin dibujarlo: (ancho, alto, ancho del tile, alto del tile).
pub fn size(sp: &Sprite, tileset: TilesetId, l: TilesetLayout, o: ExportOpts) -> Result<(u32, u32, u32, u32), FormatError> {
    let p = Plan::new(sp, tileset, l, o)?;
    Ok((p.cols * p.tile.0, p.rows * p.tile.1, p.tile.0, p.tile.1))
}

/// El `TileSet` de Godot 4 (`.tres`). `texture`: el nombre del PNG, que va en
/// su misma carpeta. `old`: el `.tres` que había, para conservar el
/// identificador con el que lo conocen las escenas. Los tiles con dibujo y
/// los que se han añadido vacíos son casillas del atlas; el tile 0 no.
pub fn godot(sp: &Sprite, tileset: TilesetId, l: TilesetLayout, o: ExportOpts, texture: &str, old: Option<&str>) -> Result<String, FormatError> {
    let p = Plan::new(sp, tileset, l, o)?;
    let uid = old.and_then(uid_of).map(|u| format!(" uid=\"{u}\"")).unwrap_or_default();
    let (tw, th) = p.tile;
    let mut s = format!("[gd_resource type=\"TileSet\" load_steps=3 format=3{uid}]\n\n");
    writeln!(s, "[ext_resource type=\"Texture2D\" path={} id=\"1\"]\n", quoted(texture)).unwrap();
    writeln!(s, "[sub_resource type=\"TileSetAtlasSource\" id=\"TileSetAtlasSource_1\"]\ntexture = ExtResource(\"1\")\ntexture_region_size = Vector2i({tw}, {th})").unwrap();
    for i in p.first.max(1)..p.ts.tiles.len() {
        let j = (i - p.first) as u32;
        writeln!(s, "{}:{}/0 = 0", j % p.cols, j / p.cols).unwrap();
    }
    writeln!(s, "\n[resource]\ntile_size = Vector2i({tw}, {th})\nsources/0 = SubResource(\"TileSetAtlasSource_1\")").unwrap();
    Ok(s)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::{Background, BrushUnit, Document, StrokeSettings};
    use crate::format::decode_png;
    use crate::model::ColorMode;

    const RED: [u8; 4] = [255, 0, 0, 255];
    const BLUE: [u8; 4] = [0, 0, 255, 255];
    const OFF: ExportOpts = ExportOpts { scale: 1, pixel_resolution: false, apply_ratio: false };

    /// Un sprite con un tileset de 2×2 y tres tiles: el vacío, uno rojo arriba a la izquierda y uno azul abajo a la derecha.
    fn doc(sub: u8) -> (Document, TilesetId) {
        let mut d = Document::new(8, 8, ColorMode::Rgba, Background::Transparent, sub, 7).unwrap();
        let l = d.layer_add_tilemap(None, None, 2, 2).unwrap();
        let n = sub as i32;
        for (x, y, c) in [(0, 0, RED), (3, 1, BLUE)] {
            // El segundo, en otra celda para que sea otro tile.
            let (x, y) = if c == BLUE { (x + 2, y + 2) } else { (x, y) };
            let st = StrokeSettings { color: c, unit: BrushUnit::Pixel, ..Default::default() };
            d.stroke_begin(l, 0, st, x * n, y * n).unwrap();
            d.stroke_end();
        }
        let ts = d.sprite.layer(l).unwrap().tileset.unwrap();
        assert_eq!(d.sprite.s.tilesets[0].tiles.len(), 3);
        (d, ts)
    }

    fn at(img: &Image, x: i32, y: i32) -> [u8; 4] {
        img.get(x, y).unwrap()
    }

    #[test]
    fn row_with_and_without_the_empty_tile() {
        let (d, ts) = doc(1);
        let all = decode_png(&png(&d.sprite, ts, TilesetLayout { columns: 0, include_empty: true }, OFF).unwrap()).unwrap();
        assert_eq!((all.width, all.height), (6, 2));
        assert_eq!([at(&all, 0, 0), at(&all, 2, 0), at(&all, 5, 1), at(&all, 4, 0)], [[0; 4], RED, BLUE, [0; 4]]);
        let some = decode_png(&png(&d.sprite, ts, TilesetLayout { columns: 0, include_empty: false }, OFF).unwrap()).unwrap();
        assert_eq!((some.width, some.height), (4, 2));
        assert_eq!([at(&some, 0, 0), at(&some, 3, 1)], [RED, BLUE]);
    }

    #[test]
    fn grid_of_n_columns() {
        let (d, ts) = doc(1);
        let g = decode_png(&png(&d.sprite, ts, TilesetLayout { columns: 2, include_empty: true }, OFF).unwrap()).unwrap();
        // Tres casillas en dos columnas: la tercera, abajo a la izquierda.
        assert_eq!((g.width, g.height), (4, 4));
        assert_eq!([at(&g, 2, 0), at(&g, 1, 3), at(&g, 3, 3), at(&g, 3, 1)], [RED, BLUE, [0; 4], [0; 4]]);
        // Más columnas de las que hay tiles: una fila.
        let g = decode_png(&png(&d.sprite, ts, TilesetLayout { columns: 9, include_empty: false }, OFF).unwrap()).unwrap();
        assert_eq!((g.width, g.height), (4, 2));
        assert_eq!(size(&d.sprite, ts, TilesetLayout { columns: 1, include_empty: false }, OFF).unwrap(), (2, 4, 2, 2));
    }

    #[test]
    fn scale_pixels_and_subpixels() {
        let (d, ts) = doc(2);
        let l = TilesetLayout { columns: 0, include_empty: false };
        // A sub-píxel: los tiles miden el doble.
        let f = decode_png(&png(&d.sprite, ts, l, ExportOpts { scale: 3, pixel_resolution: false, apply_ratio: false }).unwrap()).unwrap();
        assert_eq!((f.width, f.height), (2 * 4 * 3, 4 * 3));
        // A píxel: cada bloque pasa a un píxel.
        let p = decode_png(&png(&d.sprite, ts, l, ExportOpts { scale: 3, pixel_resolution: true, apply_ratio: false }).unwrap()).unwrap();
        assert_eq!((p.width, p.height), (2 * 2 * 3, 2 * 3));
        assert_eq!([at(&p, 0, 0), at(&p, 2, 2), at(&p, 3, 0)], [RED, RED, [0; 4]]);
        // Con la relación de aspecto de los píxeles.
        let mut d = d;
        d.sprite.pixel_ratio = (2, 1);
        let r = decode_png(&png(&d.sprite, ts, l, ExportOpts { scale: 1, pixel_resolution: true, apply_ratio: true }).unwrap()).unwrap();
        assert_eq!((r.width, r.height), (2 * 4, 2));
    }

    #[test]
    fn godot_resource() {
        let (d, ts) = doc(1);
        let t = godot(&d.sprite, ts, TilesetLayout { columns: 2, include_empty: false }, ExportOpts { scale: 2, ..OFF }, "mi \"mapa\".png", Some("[gd_resource type=\"TileSet\" format=3 uid=\"uid://b8x2\"]")).unwrap();
        assert!(t.starts_with("[gd_resource type=\"TileSet\" load_steps=3 format=3 uid=\"uid://b8x2\"]\n"), "{t}");
        assert!(t.contains("[ext_resource type=\"Texture2D\" path=\"mi \\\"mapa\\\".png\" id=\"1\"]"), "{t}");
        assert!(t.contains("texture_region_size = Vector2i(4, 4)\n0:0/0 = 0\n1:0/0 = 0\n"), "{t}");
        assert!(t.contains("[resource]\ntile_size = Vector2i(4, 4)\nsources/0 = SubResource(\"TileSetAtlasSource_1\")"), "{t}");
        // Con el tile 0 en la imagen, los tiles siguen en su casilla pero el vacío no es un tile.
        let t = godot(&d.sprite, ts, TilesetLayout { columns: 0, include_empty: true }, OFF, "a.png", None).unwrap();
        assert!(t.starts_with("[gd_resource type=\"TileSet\" load_steps=3 format=3]\n"), "{t}");
        assert!(t.contains("\n1:0/0 = 0\n2:0/0 = 0\n") && !t.contains("0:0/0"), "{t}");
        // Con columnas, la casilla de cada uno es (columna, fila).
        let t = godot(&d.sprite, ts, TilesetLayout { columns: 2, include_empty: true }, OFF, "a.png", None).unwrap();
        assert!(t.contains("\n1:0/0 = 0\n0:1/0 = 0\n"), "{t}");
    }

    #[test]
    fn nothing_to_export_and_unknown_tilesets() {
        let mut d = Document::new(4, 4, ColorMode::Rgba, Background::Transparent, 1, 7).unwrap();
        let ts = d.tileset_add("vacío", 2, 2).unwrap();
        assert!(png(&d.sprite, ts, TilesetLayout { columns: 0, include_empty: false }, OFF).is_err());
        assert!(godot(&d.sprite, ts, TilesetLayout { columns: 0, include_empty: false }, OFF, "a.png", None).is_err());
        // Con el vacío sí hay una casilla.
        let p = decode_png(&png(&d.sprite, ts, TilesetLayout { columns: 0, include_empty: true }, OFF).unwrap()).unwrap();
        assert_eq!((p.width, p.height), (2, 2));
        assert!(png(&d.sprite, 99, TilesetLayout { columns: 0, include_empty: true }, OFF).is_err());
        // Demasiado grande.
        let big = d.tileset_add("grande", 1024, 1024).unwrap();
        d.tile_add(big, 0).unwrap();
        let e = png(&d.sprite, big, TilesetLayout { columns: 0, include_empty: false }, ExportOpts { scale: 64, ..OFF }).unwrap_err();
        assert!(e.0.contains("demasiado grande"), "{}", e.0);
    }
}
