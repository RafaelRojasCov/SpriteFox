//! Las herramientas MCP de las capas de tiles (ver `mcp` y docs/tilemaps.md):
//! listar los tilesets, ver la cuadrícula de una capa, poner tiles en celdas y
//! crear una capa de tiles.
//!
//! Las celdas se cuentan en celdas (no en píxeles), desde (0, 0) arriba a la
//! izquierda. Una celda se escribe con el número del tile y, detrás, las letras
//! de sus volteos: `h` horizontal, `v` vertical y `d` por la diagonal
//! (`3`, `3h`, `12hv`). El tile 0 es el vacío.

use crate::document::{Document, LayerProps};
use crate::history::{diff_tiles, Entry, Op};
use crate::mcp::{frame_prop, int, layer_prop, layer_ref, target_frame, text, tool, Ctx, R};
use crate::model::*;
use crate::tilemap::{grid_size, index, layer_tileset, paint, tile_size};
use serde_json::{json, Value};

/// Las herramientas de este módulo.
pub const NAMES: &[&str] = &["list_tilesets", "get_tile_grid", "set_tiles", "add_tilemap_layer"];

/// Cuántas celdas, como mucho, se leen en una llamada (por lado).
const MAX_SIDE: u32 = 128;

fn tileset_prop() -> Value {
    json!({ "type": ["integer", "string"], "description": "Id o nombre de un tileset que ya existe (mira list_tilesets). Si falta, se crea uno nuevo." })
}

pub fn tools() -> Vec<Value> {
    vec![
        tool(
            "list_tilesets",
            "Lista los tilesets del sprite: id, nombre, tamaño de sus tiles en píxeles, cuántos tiles tiene (el 0 es siempre el vacío) y qué capas de tiles lo usan.",
            json!({}),
            &[],
        ),
        tool(
            "get_tile_grid",
            "Lee la cuadrícula de una capa de tiles en un frame: el tile de cada celda. `cells` trae una cadena por fila con los números separados por espacios; el 0 es el vacío y las letras h, v y d detrás del número son los volteos (`3h`, `12vd`). Como mucho 128×128 celdas.",
            json!({
                "layer": layer_prop(), "frame": frame_prop(),
                "x": {"type": "integer", "minimum": 0, "description": "Primera columna de celdas."}, "y": {"type": "integer", "minimum": 0, "description": "Primera fila de celdas."},
                "width": {"type": "integer", "minimum": 1, "description": "Cuántas columnas."}, "height": {"type": "integer", "minimum": 1, "description": "Cuántas filas."},
            }),
            &[],
        ),
        tool(
            "set_tiles",
            "Pone tiles en celdas de una capa de tiles (celdas, no píxeles). Dos formas, combinables: `tiles` con {x, y, tile}, o un bloque de texto `rows` (una cadena por fila de celdas, empezando en x, y) con los números separados por espacios; «.» no toca la celda y 0 la vacía. Los volteos van detrás del número: h, v, d. Un solo paso de deshacer. Los tiles tienen que existir: para crearlos, pinta en la capa con set_pixels.",
            json!({
                "layer": layer_prop(), "frame": frame_prop(),
                "tiles": { "type": "array", "items": { "type": "object", "properties": {
                    "x": {"type": "integer", "minimum": 0}, "y": {"type": "integer", "minimum": 0}, "tile": {"type": "integer", "minimum": 0},
                    "flip_x": {"type": "boolean"}, "flip_y": {"type": "boolean"}, "flip_diagonal": {"type": "boolean"},
                }, "required": ["x", "y", "tile"] } },
                "x": {"type": "integer", "minimum": 0, "description": "Columna de la esquina del bloque `rows`."}, "y": {"type": "integer", "minimum": 0, "description": "Fila de la esquina del bloque `rows`."},
                "rows": { "type": "array", "items": {"type": "string"} },
            }),
            &[],
        ),
        tool(
            "add_tilemap_layer",
            "Añade una capa de tiles encima de otra (o de la activa), vacía. Con `tileset` usa uno que ya existe; si no, crea uno nuevo con tiles de `tile_width`×`tile_height` píxeles (16×16 por defecto). Devuelve su id y el del tileset.",
            json!({
                "name": {"type": "string"}, "above": layer_prop(), "tileset": tileset_prop(),
                "tile_width": {"type": "integer", "minimum": 1, "maximum": 1024}, "tile_height": {"type": "integer", "minimum": 1, "maximum": 1024},
                "tileset_name": {"type": "string", "description": "Nombre del tileset nuevo."},
            }),
            &[],
        ),
    ]
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// La capa de tiles de la llamada, la del contexto o la más alta que se pueda dibujar.
fn tile_layer(doc: &Document, a: &Value, cx: Ctx) -> Result<LayerId, String> {
    let layers = &doc.sprite.s.layers;
    let is_tiles = |id: LayerId| layers.iter().any(|l| l.id == id && l.kind == LayerKind::Tilemap);
    let id = if let Some(v) = a.get("layer") {
        layer_ref(doc, v)?
    } else if let Some(id) = cx.layer.filter(|&id| is_tiles(id)) {
        id
    } else {
        layers
            .iter()
            .rev()
            .find(|l| l.kind == LayerKind::Tilemap && doc.drawable(l.id).is_ok())
            .map(|l| l.id)
            .ok_or("No hay ninguna capa de tiles visible y desbloqueada. Crea una con add_tilemap_layer.")?
    };
    if !is_tiles(id) {
        return Err(format!("La capa {id} no es de tiles."));
    }
    Ok(id)
}

/// Una celda como texto: el número y las letras de sus volteos.
fn word(r: TileRef) -> String {
    let mut s = index(r).to_string();
    for (flag, c) in [(TILE_FLIP_X, 'h'), (TILE_FLIP_Y, 'v'), (TILE_FLIP_D, 'd')] {
        if r & flag != 0 {
            s.push(c);
        }
    }
    s
}

/// Lo contrario de `word`.
fn parse(w: &str) -> Result<TileRef, String> {
    let digits = w.chars().take_while(char::is_ascii_digit).count();
    let n: u32 = w[..digits].parse().ok().filter(|&n| n <= TILE_INDEX).ok_or_else(|| format!("«{w}» no es una celda: un número y, detrás, h, v o d."))?;
    let mut r = n;
    for c in w[digits..].chars() {
        r |= match c {
            'h' => TILE_FLIP_X,
            'v' => TILE_FLIP_Y,
            'd' => TILE_FLIP_D,
            _ => return Err(format!("«{w}» no es una celda: un número y, detrás, h, v o d.")),
        };
    }
    Ok(r)
}

pub fn call(doc: &mut Document, name: &str, a: &Value, cx: Ctx) -> R {
    match name {
        "list_tilesets" => {
            let list: Vec<Value> = doc
                .tilesets_meta()
                .iter()
                .map(|t| {
                    let layers: Vec<Value> = doc.sprite.s.layers.iter().filter(|l| l.tileset == Some(t.id) && l.kind == LayerKind::Tilemap).map(|l| json!({ "id": l.id, "name": l.name })).collect();
                    json!({ "id": t.id, "name": t.name, "tile_width": t.tile_w, "tile_height": t.tile_h, "tile_count": t.count, "base_index": t.base_index, "layers": layers })
                })
                .collect();
            text(serde_json::to_string_pretty(&json!({ "tilesets": list })).unwrap())
        }
        "get_tile_grid" => get_grid(doc, a, cx),
        "set_tiles" => set_tiles(doc, a, cx),
        "add_tilemap_layer" => add_layer(doc, a, cx),
        other => Err(format!("No existe la herramienta «{other}».")),
    }
}

fn get_grid(doc: &Document, a: &Value, cx: Ctx) -> R {
    let layer = tile_layer(doc, a, cx)?;
    let frame = target_frame(doc, a, "frame", cx)?;
    let sp = &doc.sprite;
    let ts = layer_tileset(sp, layer).ok_or("Esa capa no tiene tileset.")?;
    let (cols, rows) = grid_size(sp, ts);
    let grid = sp.s.cels.get(&(layer, frame)).and_then(|c| sp.s.grids.get(&c.image));
    let x0 = int(a, "x").unwrap_or(0).clamp(0, cols as i64) as u32;
    let y0 = int(a, "y").unwrap_or(0).clamp(0, rows as i64) as u32;
    let w = (int(a, "width").unwrap_or(cols as i64).max(1) as u32).min(cols - x0).min(MAX_SIDE);
    let h = (int(a, "height").unwrap_or(rows as i64).max(1) as u32).min(rows - y0).min(MAX_SIDE);
    let cells: Vec<String> = (y0..y0 + h)
        .map(|y| (x0..x0 + w).map(|x| grid.map_or(0, |g| g.cells[(y * cols + x) as usize])).map(word).collect::<Vec<_>>().join(" "))
        .collect();
    let out = json!({
        "layer": layer, "frame": frame, "tileset": ts.id, "tile_width": ts.tile_w, "tile_height": ts.tile_h,
        "columns": cols, "rows": rows, "x": x0, "y": y0, "width": w, "height": h, "empty": grid.is_none(), "cells": cells,
    });
    text(serde_json::to_string(&out).unwrap())
}

fn set_tiles(doc: &mut Document, a: &Value, cx: Ctx) -> R {
    let layer = tile_layer(doc, a, cx)?;
    let frame = target_frame(doc, a, "frame", cx)?;
    let mut cells: Vec<(u32, u32, TileRef)> = Vec::new();
    if let Some(list) = a.get("tiles").and_then(Value::as_array) {
        for t in list {
            let (Some(x), Some(y), Some(tile)) = (int(t, "x"), int(t, "y"), int(t, "tile")) else { return Err("Cada celda necesita x, y y tile.".into()) };
            if x < 0 || y < 0 || !(0..=TILE_INDEX as i64).contains(&tile) {
                return Err("x, y y tile no pueden ser negativos.".into());
            }
            let flip = |k: &str, f: u32| if t.get(k).and_then(Value::as_bool).unwrap_or(false) { f } else { 0 };
            cells.push((x as u32, y as u32, tile as u32 | flip("flip_x", TILE_FLIP_X) | flip("flip_y", TILE_FLIP_Y) | flip("flip_diagonal", TILE_FLIP_D)));
        }
    }
    if let Some(rows) = a.get("rows").and_then(Value::as_array) {
        let (ox, oy) = (int(a, "x").unwrap_or(0).max(0) as u32, int(a, "y").unwrap_or(0).max(0) as u32);
        for (j, row) in rows.iter().enumerate() {
            let row = row.as_str().ok_or("Cada fila de «rows» es una cadena.")?;
            for (i, w) in row.split_whitespace().enumerate() {
                if w != "." {
                    cells.push((ox + i as u32, oy + j as u32, parse(w)?));
                }
            }
        }
    }
    if cells.is_empty() {
        return Err("No hay celdas: usa «tiles» o «rows».".into());
    }
    let n = put_cells(doc, layer, frame, &cells)?;
    text(format!("{n} celdas cambiadas en la capa {layer}, frame {frame}."))
}

/// Pone las celdas en la cuadrícula del cel (lo crea si no existe) y repinta su
/// imagen: un solo paso de deshacer. Devuelve cuántas celdas cambiaron.
fn put_cells(doc: &mut Document, layer: LayerId, frame: FrameIdx, cells: &[(u32, u32, TileRef)]) -> Result<usize, String> {
    doc.drawable(layer).map_err(err)?;
    let sp = &doc.sprite;
    let ts = layer_tileset(sp, layer).ok_or("Esa capa no es de tiles.")?;
    let ((cols, rows), (tw, th)) = (grid_size(sp, ts), tile_size(sp, ts));
    for &(x, y, r) in cells {
        if x >= cols || y >= rows {
            return Err(format!("La celda ({x}, {y}) cae fuera de la cuadrícula, que es de {cols}×{rows} celdas."));
        }
        if index(r) >= ts.tiles.len() {
            return Err(format!("El tile {} no existe: el tileset tiene {} (de 0 a {}).", index(r), ts.tiles.len(), ts.tiles.len() - 1));
        }
        if r & TILE_FLIP_D != 0 && tw != th {
            return Err("Un tile que no es cuadrado no se puede voltear por la diagonal.".into());
        }
    }
    doc.float_drop();
    let s_before = Box::new(doc.sprite.s.clone());
    let (image, created) = match doc.sprite.s.cels.get(&(layer, frame)) {
        Some(c) => (c.image, None),
        None => {
            let id = doc.ids.next_id();
            let img = Image::new(cols * tw, rows * th);
            doc.sprite.images.insert(id, img.clone());
            doc.sprite.s.cels.insert((layer, frame), Cel { image: id, x: 0, y: 0, opacity: 255 });
            doc.sprite.s.grids.insert(id, TileGrid { cols, rows, cells: vec![0; (cols * rows) as usize] });
            (id, Some(img))
        }
    };
    let mut grid = doc.sprite.s.grids[&image].clone();
    let mut changed = 0;
    for &(x, y, r) in cells {
        let c = &mut grid.cells[(y * cols + x) as usize];
        // El tile 0 no lleva volteos.
        let r = if index(r) == 0 { 0 } else { r };
        if *c != r {
            *c = r;
            changed += 1;
        }
    }
    let rollback = |doc: &mut Document, s: Box<Structure>| {
        doc.sprite.s = *s;
        if created.is_some() {
            doc.sprite.images.remove(&image);
        }
    };
    if changed == 0 || (created.is_some() && grid.cells.iter().all(|&r| index(r) == 0)) {
        rollback(doc, s_before);
        return Ok(0);
    }
    let before = doc.sprite.images[&image].clone();
    let ts = layer_tileset(&doc.sprite, layer).unwrap();
    let img = paint(&doc.sprite, ts, &grid);
    let tiles = diff_tiles(&before, &img);
    doc.sprite.images.insert(image, img);
    doc.sprite.s.grids.insert(image, grid);
    let mut ops = Vec::new();
    if let Some(i) = created {
        ops.push(Op::AddImage { id: image, image: i });
    }
    ops.push(Op::Structure { before: s_before, after: Box::new(doc.sprite.s.clone()) });
    if !tiles.is_empty() {
        ops.push(Op::Pixels { image, tiles });
    }
    doc.history.push(Entry { label: "poner tiles desde Claude".into(), ops });
    doc.changed();
    Ok(changed)
}

fn add_layer(doc: &mut Document, a: &Value, cx: Ctx) -> R {
    let above = match a.get("above") {
        Some(v) => Some(layer_ref(doc, v)?),
        None => cx.layer.filter(|id| doc.sprite.s.layers.iter().any(|l| l.id == *id)),
    };
    let existing = match a.get("tileset") {
        Some(v) => {
            let list = &doc.sprite.s.tilesets;
            let found = match v {
                Value::Number(n) => n.as_u64().and_then(|id| list.iter().find(|t| t.id as u64 == id)),
                Value::String(s) => list.iter().find(|t| t.name.eq_ignore_ascii_case(s.trim())),
                _ => None,
            };
            Some(found.map(|t| t.id).ok_or_else(|| format!("No hay ningún tileset {v}. Mira list_tilesets."))?)
        }
        None => None,
    };
    let size = |k: &str| int(a, k).unwrap_or(16).clamp(1, 1024) as u32;
    let id = doc.layer_add_tilemap(above, existing, size("tile_width"), size("tile_height")).map_err(err)?;
    let ts = doc.sprite.layer(id).and_then(|l| l.tileset).unwrap();
    if let Some(n) = a.get("name").and_then(Value::as_str) {
        doc.layer_set(id, LayerProps { name: Some(n.into()), ..Default::default() }).map_err(err)?;
    }
    if let (Some(n), None) = (a.get("tileset_name").and_then(Value::as_str), existing) {
        doc.tileset_set(ts, crate::tilemap::TilesetProps { name: Some(n.into()), base_index: None }).map_err(err)?;
    }
    Ok(json!({ "text": format!("Capa de tiles {id} añadida, con el tileset {ts}."), "layer": id, "tileset": ts }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp::{call, info, tools};
    use crate::{Background, ColorMode};

    fn doc() -> Document {
        Document::new(8, 8, ColorMode::Rgba, Background::Transparent, 1, 1).unwrap()
    }

    fn run(d: &mut Document, name: &str, a: Value) -> Result<Value, String> {
        call(d, name, &a, Ctx::default())
    }

    fn grid(d: &mut Document, layer: u32) -> Value {
        let r = run(d, "get_tile_grid", json!({ "layer": layer })).unwrap();
        serde_json::from_str(r["text"].as_str().unwrap()).unwrap()
    }

    #[test]
    fn the_tools_are_offered_in_both_modes() {
        for files in [false, true] {
            let t = tools(files);
            for n in NAMES {
                let t = t.as_array().unwrap().iter().find(|t| t["name"] == *n).unwrap_or_else(|| panic!("falta {n}"));
                assert_eq!(t["inputSchema"]["required"][0] == "file", files);
            }
        }
    }

    #[test]
    fn create_paint_list_and_place_tiles() {
        let mut d = doc();
        let r = run(&mut d, "add_tilemap_layer", json!({ "name": "Suelo", "tile_width": 2, "tile_height": 2, "tileset_name": "Hierba" })).unwrap();
        let (layer, ts) = (r["layer"].as_u64().unwrap() as u32, r["tileset"].as_u64().unwrap());
        assert_eq!(d.sprite.layer(layer).unwrap().name, "Suelo");
        // Un tile con dibujo: se pinta en la capa y el motor lo crea.
        run(&mut d, "set_pixels", json!({ "layer": layer, "pixels": [{ "x": 0, "y": 0, "color": "#ff0000" }, { "x": 1, "y": 0, "color": "#0000ff" }] })).unwrap();
        let list: Value = serde_json::from_str(run(&mut d, "list_tilesets", json!({})).unwrap()["text"].as_str().unwrap()).unwrap();
        assert_eq!(list["tilesets"][0], json!({ "id": ts, "name": "Hierba", "tile_width": 2, "tile_height": 2, "tile_count": 2, "base_index": 1, "layers": [{ "id": layer, "name": "Suelo" }] }));
        let g = grid(&mut d, layer);
        assert_eq!((g["columns"].clone(), g["rows"].clone(), g["cells"][0].clone()), (json!(4), json!(4), json!("1 0 0 0")));
        // Con letras, con lista, un paso de deshacer.
        let steps = d.history.undo.len();
        let r = run(&mut d, "set_tiles", json!({ "layer": "suelo", "x": 1, "y": 1, "rows": ["1h 1v", ". 1d"], "tiles": [{ "x": 3, "y": 3, "tile": 1, "flip_x": true, "flip_y": true }] })).unwrap();
        assert!(r["text"].as_str().unwrap().starts_with("4 celdas"), "{r}");
        assert_eq!(d.history.undo.len(), steps + 1);
        let g = grid(&mut d, layer);
        assert_eq!(g["cells"], json!(["1 0 0 0", "0 1h 1v 0", "0 0 1d 0", "0 0 0 1hv"]));
        let cells = d.sprite.s.grids.values().next().unwrap().cells.clone();
        assert_eq!(cells[5], 1 | TILE_FLIP_X);
        // Se ve en el sprite (el tile 1 volteado en horizontal: azul a la izquierda).
        assert_eq!((d.pick(0, 2, 2), d.pick(0, 3, 2)), ([0, 0, 255, 255], [255, 0, 0, 255]));
        d.sprite.validate().unwrap();
        // Vaciar y pedir una ventana.
        run(&mut d, "set_tiles", json!({ "layer": layer, "rows": ["0 0 0 0"], "x": 0, "y": 0 })).unwrap();
        let r = run(&mut d, "get_tile_grid", json!({ "layer": layer, "x": 1, "y": 1, "width": 2, "height": 2 })).unwrap();
        let g: Value = serde_json::from_str(r["text"].as_str().unwrap()).unwrap();
        assert_eq!((g["cells"].clone(), g["width"].clone()), (json!(["1h 1v", "0 1d"]), json!(2)));
        // Deshacer devuelve lo de antes, y el sprite sigue siendo válido.
        run(&mut d, "undo", json!({})).unwrap();
        run(&mut d, "undo", json!({})).unwrap();
        assert_eq!(grid(&mut d, layer)["cells"][0], json!("1 0 0 0"));
        d.sprite.validate().unwrap();
        run(&mut d, "redo", json!({})).unwrap();
        d.sprite.validate().unwrap();
    }

    #[test]
    fn a_frame_without_a_cel_reads_empty_and_gets_one_when_written() {
        let mut d = doc();
        let layer = run(&mut d, "add_tilemap_layer", json!({ "tile_width": 4, "tile_height": 4 })).unwrap()["layer"].as_u64().unwrap() as u32;
        run(&mut d, "set_pixels", json!({ "layer": layer, "pixels": [{ "x": 0, "y": 0, "color": "#ff0000" }] })).unwrap();
        run(&mut d, "add_frame", json!({})).unwrap();
        let g: Value = serde_json::from_str(run(&mut d, "get_tile_grid", json!({ "layer": layer, "frame": 1 })).unwrap()["text"].as_str().unwrap()).unwrap();
        assert_eq!((g["empty"].clone(), g["cells"].clone()), (json!(true), json!(["0 0", "0 0"])));
        // Escribir un 0 en un frame sin cel no crea nada.
        let n = d.sprite.s.cels.len();
        run(&mut d, "set_tiles", json!({ "layer": layer, "frame": 1, "tiles": [{ "x": 0, "y": 0, "tile": 0 }] })).unwrap();
        assert_eq!(d.sprite.s.cels.len(), n);
        run(&mut d, "set_tiles", json!({ "layer": layer, "frame": 1, "tiles": [{ "x": 1, "y": 1, "tile": 1 }] })).unwrap();
        assert_eq!(d.sprite.s.cels.len(), n + 1);
        d.sprite.validate().unwrap();
        run(&mut d, "undo", json!({})).unwrap();
        assert_eq!(d.sprite.s.cels.len(), n);
        d.sprite.validate().unwrap();
    }

    #[test]
    fn mistakes_are_explained_and_change_nothing() {
        let mut d = doc();
        let img = run(&mut d, "add_layer", json!({})).unwrap()["layer"].as_u64().unwrap() as u32;
        let layer = run(&mut d, "add_tilemap_layer", json!({ "tile_width": 2, "tile_height": 3 })).unwrap()["layer"].as_u64().unwrap() as u32;
        let before = d.sprite.s.clone();
        let bad = |d: &mut Document, a: Value| run(d, "set_tiles", a).unwrap_err();
        assert!(bad(&mut d, json!({ "layer": img, "tiles": [{ "x": 0, "y": 0, "tile": 0 }] })).contains("no es de tiles"));
        assert!(bad(&mut d, json!({ "layer": layer, "tiles": [{ "x": 4, "y": 0, "tile": 0 }] })).contains("fuera de la cuadrícula"));
        assert!(bad(&mut d, json!({ "layer": layer, "tiles": [{ "x": 0, "y": 0, "tile": 5 }] })).contains("no existe"));
        assert!(bad(&mut d, json!({ "layer": layer, "tiles": [{ "x": 0, "y": 0, "tile": 0 }, { "x": 1, "y": 0, "tile": 1 }] })).contains("no existe"));
        assert!(bad(&mut d, json!({ "layer": layer, "rows": ["1x"] })).contains("no es una celda"));
        assert!(bad(&mut d, json!({ "layer": layer, "rows": ["99999999999"] })).contains("no es una celda"));
        assert!(bad(&mut d, json!({ "layer": layer })).contains("No hay celdas"));
        assert!(bad(&mut d, json!({ "layer": layer, "frame": 7, "rows": ["0"] })).contains("frame"));
        assert!(run(&mut d, "get_tile_grid", json!({ "layer": img })).is_err());
        assert!(run(&mut d, "add_tilemap_layer", json!({ "tileset": "no existe" })).is_err());
        assert_eq!(d.sprite.s, before);
        // Un tile no cuadrado no se voltea por la diagonal, ni aunque exista.
        d.tile_add(d.sprite.s.tilesets[0].id, 0).unwrap();
        assert!(bad(&mut d, json!({ "layer": layer, "tiles": [{ "x": 0, "y": 0, "tile": 1, "flip_diagonal": true }] })).contains("diagonal"));
        // Sin capa de tiles bloqueada y sin decir cuál, usa la más alta de tiles.
        let r = run(&mut d, "set_tiles", json!({ "tiles": [{ "x": 0, "y": 0, "tile": 1 }] })).unwrap();
        assert!(r["text"].as_str().unwrap().contains(&format!("capa {layer}")), "{r}");
    }

    #[test]
    fn a_second_layer_can_share_the_tileset_and_get_document_shows_tiles() {
        let mut d = doc();
        let a = run(&mut d, "add_tilemap_layer", json!({ "tile_width": 2, "tile_height": 2, "tileset_name": "Uno" })).unwrap();
        let (l1, ts) = (a["layer"].as_u64().unwrap(), a["tileset"].as_u64().unwrap());
        let b = run(&mut d, "add_tilemap_layer", json!({ "tileset": "uno", "name": "Otra" })).unwrap();
        assert_eq!(b["tileset"].as_u64().unwrap(), ts);
        assert_ne!(b["layer"].as_u64().unwrap(), l1);
        assert_eq!(d.sprite.s.tilesets.len(), 1);
        let by_id = run(&mut d, "add_tilemap_layer", json!({ "tileset": ts })).unwrap();
        assert_eq!(by_id["tileset"].as_u64().unwrap(), ts);
        let i = info(&d, Ctx::default());
        assert_eq!(i["layers"][0]["kind"], json!("tilemap"));
        assert_eq!(i["layers"][0]["tileset"], json!(ts));
        assert_eq!(i["tilesets"][0]["name"], json!("Uno"));
    }
}
