//! Herramientas para conectar SpriteFox con Claude (MCP).
//!
//! Este módulo es el único sitio donde viven las herramientas que actúan
//! sobre un documento: el modo «con SpriteFox abierto» las llama desde el webview
//! (a través del wasm) y el modo «con archivos» desde el binario nativo. Así
//! las dos conexiones hacen exactamente lo mismo.
//!
//! Las coordenadas siempre son píxeles del sprite (no sub-píxeles). Los
//! colores, `#rrggbb` o `#rrggbbaa`. Las capas se nombran por id o por nombre.

use crate::document::{BrushShape, BrushUnit, Document, Ink, LayerProps, StrokeSettings, Tool};
use crate::export::{self, ExportOpts};
use crate::model::{hex_to_rgba, Rgba};
use serde_json::{json, Map, Value};

/// Capa y frame que se usan cuando la llamada no los dice.
#[derive(Clone, Copy, Default)]
pub struct Ctx {
    pub layer: Option<u32>,
    pub frame: u32,
}

/// Herramientas que resuelve quien aloja el documento (abrir, guardar,
/// exportar a disco…), no este módulo.
pub const HOST_TOOLS: &[&str] = &["new_sprite", "open_file", "save_file", "export_png", "set_active"];

const BLENDS: [&str; 19] = [
    "normal", "multiply", "screen", "overlay", "darken", "lighten", "color_dodge", "color_burn", "hard_light", "soft_light", "difference",
    "exclusion", "hue", "saturation", "color", "luminosity", "addition", "subtract", "divide",
];

pub(crate) fn tool(name: &str, description: &str, props: Value, required: &[&str]) -> Value {
    json!({
        "name": name,
        "description": description,
        "inputSchema": { "type": "object", "properties": props, "required": required, "additionalProperties": false },
    })
}

pub(crate) fn layer_prop() -> Value {
    json!({ "type": ["integer", "string"], "description": "Id o nombre de la capa. Si falta, la capa activa (o la de imagen más alta)." })
}
pub(crate) fn frame_prop() -> Value {
    json!({ "type": "integer", "minimum": 0, "description": "Índice del frame, desde 0. Si falta, el frame activo (o el 0)." })
}
fn color_prop() -> Value {
    json!({ "type": "string", "description": "#rrggbb o #rrggbbaa. Alfa 00 borra." })
}

/// Lista de herramientas para `tools/list`. Con `files`, cada una pide el
/// archivo `.spritefox` con el que trabaja y no hay herramientas de la ventana.
pub fn tools(files: bool) -> Value {
    let mut list = vec![
        tool("get_document", "Describe el sprite: tamaño en píxeles, subdivisión, capas (de arriba abajo, con su id; las de tipo reference son imágenes guía: no son parte del dibujo ni se puede pintar en ellas), frames, tags, paleta y qué se puede deshacer.", json!({}), &[]),
        tool(
            "read_pixels",
            "Lee los colores que se ven en un área del frame (todas las capas visibles, a resolución de píxel). Devuelve una leyenda de letras a colores y una fila de texto por cada línea; «.» es transparente. Como mucho 128×128.",
            json!({ "x": {"type": "integer", "minimum": 0}, "y": {"type": "integer", "minimum": 0}, "width": {"type": "integer", "minimum": 1}, "height": {"type": "integer", "minimum": 1}, "frame": frame_prop() }),
            &[],
        ),
        tool(
            "set_pixels",
            "Pone colores exactos en píxeles de una capa (reemplaza, no mezcla). Dos formas, combinables: `pixels` con {x, y, color}, o un bloque de texto con `rows` (una cadena por línea, empezando en x, y), `colors` (letra → color) y «.» o espacio para no tocar. Un solo paso de deshacer.",
            json!({
                "layer": layer_prop(), "frame": frame_prop(),
                "pixels": { "type": "array", "items": { "type": "object", "properties": { "x": {"type": "integer"}, "y": {"type": "integer"}, "color": color_prop() }, "required": ["x", "y", "color"] } },
                "x": {"type": "integer", "description": "Esquina del bloque `rows`."}, "y": {"type": "integer"},
                "rows": { "type": "array", "items": {"type": "string"} },
                "colors": { "type": "object", "additionalProperties": {"type": "string"}, "description": "Letra → color para `rows`." },
            }),
            &[],
        ),
        tool(
            "draw",
            "Dibuja con las herramientas de spritefox: `line`, `rectangle` o `ellipse` entre dos puntos (esquinas para las formas), `polygon` con una esquina por punto (se cierra solo), `curve` del primer punto al segundo, doblada hasta el tercero, `gradient` de un punto a otro, o `pencil` por una lista de puntos.",
            json!({
                "shape": { "type": "string", "enum": ["pencil", "line", "rectangle", "ellipse", "polygon", "curve", "gradient"] },
                "points": { "type": "array", "items": { "type": "array", "items": {"type": "integer"}, "minItems": 2, "maxItems": 2 }, "minItems": 1, "description": "[[x, y], …]. Para `curve`, tres: principio, final y el punto hasta el que se dobla." },
                "color": color_prop(),
                "size": { "type": "integer", "minimum": 1, "maximum": 64, "description": "Grosor en píxeles (1 por defecto)." },
                "filled": { "type": "boolean", "description": "Rectángulo, elipse o polígono rellenos." },
                "radius": { "type": "integer", "minimum": 0, "maximum": 64, "description": "Rectángulo: radio de las esquinas en píxeles (0, rectas, por defecto)." },
                "color2": { "type": "string", "description": "Degradado: color final (por defecto, transparente). Llena el lienzo o lo seleccionado, del primer punto al segundo." },
                "radial": { "type": "boolean", "description": "Degradado en círculo alrededor del primer punto." },
                "dither": { "type": "integer", "enum": [0, 2, 4, 8], "description": "Degradado: tramado de Bayer con solo los dos colores; 0 los mezcla." },
                "ramp": { "type": "array", "items": { "type": "string" }, "minItems": 2, "description": "Sombrear: en vez de poner `color` (que sobra), cada píxel que tenga uno de estos colores pasa al siguiente; los demás no cambian. No vale con gradient." },
                "back": { "type": "boolean", "description": "Con `ramp`: al color anterior." },
                "layer": layer_prop(), "frame": frame_prop(),
            }),
            &["shape", "points"],
        ),
        tool(
            "fill",
            "Bote de pintura: rellena desde un punto la zona del mismo color (o todo ese color en la capa con contiguous=false).",
            json!({ "x": {"type": "integer"}, "y": {"type": "integer"}, "color": color_prop(), "contiguous": {"type": "boolean"}, "tolerance": {"type": "integer", "minimum": 0, "maximum": 255}, "layer": layer_prop(), "frame": frame_prop() }),
            &["x", "y", "color"],
        ),
        tool("add_layer", "Añade una capa de imagen encima de otra (o de la activa). Devuelve su id.", json!({ "name": {"type": "string"}, "above": layer_prop() }), &[]),
        tool(
            "set_layer",
            "Cambia propiedades de una capa: nombre, visible, bloqueada, opacidad (0–100), recortada a la de abajo, fuera del papel cebolla.",
            json!({ "layer": layer_prop(), "name": {"type": "string"}, "visible": {"type": "boolean"}, "locked": {"type": "boolean"}, "opacity": {"type": "integer", "minimum": 0, "maximum": 100}, "clip": {"type": "boolean"}, "onion_ignore": {"type": "boolean"}, "blend": {"type": "string", "enum": BLENDS, "description": "Modo de fusión."} }),
            &["layer"],
        ),
        tool("remove_layer", "Borra una capa (se puede deshacer).", json!({ "layer": layer_prop() }), &["layer"]),
        tool(
            "generate_normals",
            "Crea (o rehace) el mapa de normales de una capa a partir de su forma y su luminosidad. Un mapa no sale en el dibujo ni al exportarlo. preset: organic, hard, stone, architecture o beveled_flat; el resto de campos cambian ese ajuste.",
            json!({ "layer": layer_prop(), "preset": {"type": "string", "enum": ["organic", "hard", "stone", "architecture", "beveled_flat"]}, "shape": {"type": "number", "minimum": 0, "maximum": 2}, "detail": {"type": "number", "minimum": 0, "maximum": 2}, "edge": {"type": "integer", "minimum": 1, "maximum": 16}, "facets": {"type": "integer", "minimum": 0, "maximum": 16}, "join": {"type": "boolean"}, "invert_x": {"type": "boolean"}, "invert_y": {"type": "boolean"}, "all_frames": {"type": "boolean", "description": "Todos los frames de la capa (por defecto, solo el activo)."}, "frame": frame_prop() }),
            &[],
        ),
        tool("clear_normals", "Quita el mapa de normales de una capa.", json!({ "layer": layer_prop() }), &[]),
        tool(
            "merge_layers",
            "Combina capas en una sin cambiar lo que se ve: las de `layers`, o con mode=down la capa con la de abajo, o con mode=visible todas las visibles.",
            json!({ "layers": { "type": "array", "items": { "type": ["integer", "string"] } }, "mode": { "type": "string", "enum": ["down", "visible"] }, "layer": layer_prop() }),
            &[],
        ),
        tool(
            "add_frame",
            "Añade un frame después de otro (o del activo). Con copy=true copia sus cels. Devuelve su índice.",
            json!({ "after": frame_prop(), "copy": {"type": "boolean"}, "duration_ms": {"type": "integer", "minimum": 1, "maximum": 65535} }),
            &[],
        ),
        tool("remove_frame", "Borra un frame (se puede deshacer).", json!({ "frame": frame_prop() }), &["frame"]),
        tool("set_frame_duration", "Cambia cuánto dura un frame, en milisegundos.", json!({ "frame": frame_prop(), "duration_ms": {"type": "integer", "minimum": 1, "maximum": 65535} }), &["duration_ms"]),
        tool("set_palette", "Reemplaza la paleta del sprite (hasta 256 colores). No cambia los píxeles pintados.", json!({ "colors": { "type": "array", "items": color_prop(), "maxItems": 256 } }), &["colors"]),
        tool("undo", "Deshace el último cambio.", json!({}), &[]),
        tool("redo", "Rehace lo último que se deshizo.", json!({}), &[]),
        tool(
            "render_png",
            "Devuelve una imagen PNG del frame, ampliada para verla bien (sirve para revisar lo dibujado).",
            json!({ "frame": frame_prop(), "scale": {"type": "integer", "minimum": 1, "maximum": 32} }),
            &[],
        ),
        tool(
            "new_sprite",
            if files { "Crea un archivo .spritefox nuevo y vacío." } else { "Abre un sprite nuevo en una pestaña de SpriteFox." },
            json!({ "width": {"type": "integer", "minimum": 1, "maximum": 4096}, "height": {"type": "integer", "minimum": 1, "maximum": 4096}, "background": {"type": "string", "enum": ["transparent", "white", "black"]}, "subdivision": {"type": "integer", "enum": [1, 2, 3, 4]} }),
            &["width", "height"],
        ),
        tool(
            "export_png",
            "Guarda el frame como PNG en disco.",
            json!({
                "path": {"type": "string", "description": "Ruta absoluta del .png."}, "frame": frame_prop(), "scale": {"type": "integer", "minimum": 1, "maximum": 32},
                "skip_empty": {"type": "boolean", "description": "Si en el frame no se ve nada, no guarda el archivo y lo dice (false por defecto)."},
            }),
            &["path"],
        ),
    ];
    list.extend(crate::mcp_tiles::tools());
    list.extend(crate::mcp_light::tools());
    if files {
        // Cada herramienta trabaja sobre un archivo; los cambios se guardan solos.
        for t in &mut list {
            let schema = &mut t["inputSchema"];
            schema["properties"]["file"] = json!({ "type": "string", "description": "Ruta absoluta del archivo .spritefox (o .png para leer)." });
            schema["required"].as_array_mut().unwrap().insert(0, json!("file"));
        }
    } else {
        list.push(tool("open_file", "Abre un .spritefox, una PNG, un GIF (cada imagen, un frame) o un .ase en una pestaña nueva de SpriteFox.", json!({ "path": {"type": "string"} }), &["path"]));
        list.push(tool("save_file", "Guarda el sprite activo. Sin `path`, en su archivo; con `path`, como ese archivo .spritefox.", json!({ "path": {"type": "string"} }), &[]));
        list.push(tool("set_active", "Elige la capa y el frame activos en la ventana de SpriteFox.", json!({ "layer": layer_prop(), "frame": frame_prop() }), &[]));
    }
    json!(list)
}

/// Texto para `instructions` del servidor MCP.
pub fn instructions(files: bool) -> &'static str {
    if files {
        "SpriteFox (con archivos): cada herramienta recibe `file`, la ruta de un .spritefox, y guarda los cambios en él. Empieza con get_document; revisa con render_png. Coordenadas en píxeles del sprite, colores #rrggbb o #rrggbbaa."
    } else {
        "SpriteFox (con la app abierta): las herramientas actúan sobre el sprite de la pestaña activa y los cambios se ven al momento; el usuario puede deshacerlos con ⌘Z. Empieza con get_document; revisa con render_png. Coordenadas en píxeles del sprite, colores #rrggbb o #rrggbbaa."
    }
}

/* ───────────── Llamadas ───────────── */

pub(crate) type R = Result<Value, String>;

pub(crate) fn text(s: impl Into<String>) -> R {
    Ok(json!({ "text": s.into() }))
}

pub(crate) fn int(a: &Value, k: &str) -> Option<i64> {
    a.get(k).and_then(Value::as_i64)
}

fn need_int(a: &Value, k: &str) -> Result<i64, String> {
    int(a, k).ok_or_else(|| format!("Falta «{k}» (un número)."))
}

fn color(v: Option<&Value>) -> Result<Rgba, String> {
    let s = v.and_then(Value::as_str).ok_or("Falta el color (#rrggbb o #rrggbbaa).")?;
    hex_to_rgba(s).ok_or_else(|| format!("«{s}» no es un color: usa #rrggbb o #rrggbbaa."))
}

pub(crate) fn layer_ref(doc: &Document, v: &Value) -> Result<u32, String> {
    let layers = &doc.sprite.s.layers;
    let found = match v {
        Value::Number(n) => n.as_u64().and_then(|id| layers.iter().find(|l| l.id as u64 == id)),
        Value::String(s) => {
            let s = s.trim();
            layers.iter().rev().find(|l| l.name.eq_ignore_ascii_case(s)).or_else(|| s.parse::<u32>().ok().and_then(|id| layers.iter().find(|l| l.id == id)))
        }
        _ => None,
    };
    found.map(|l| l.id).ok_or_else(|| format!("No hay ninguna capa {v}. Mira get_document para ver las capas."))
}

/// La capa de la llamada, la del contexto o la de imagen más alta.
fn target_layer(doc: &Document, a: &Value, cx: Ctx) -> Result<u32, String> {
    if let Some(v) = a.get("layer") {
        return layer_ref(doc, v);
    }
    let layers = &doc.sprite.s.layers;
    if let Some(id) = cx.layer.filter(|id| layers.iter().any(|l| l.id == *id && l.kind.has_pixels())) {
        return Ok(id);
    }
    layers
        .iter()
        .rev()
        .find(|l| doc.drawable(l.id).is_ok())
        .map(|l| l.id)
        .ok_or_else(|| "No hay ninguna capa de imagen visible y desbloqueada. Crea una con add_layer.".into())
}

pub(crate) fn target_frame(doc: &Document, a: &Value, k: &str, cx: Ctx) -> Result<u32, String> {
    let n = doc.sprite.s.frames.len() as u32;
    let f = int(a, k).map(|f| f as u32).unwrap_or(cx.frame.min(n - 1));
    if f >= n {
        return Err(format!("El sprite tiene {n} frame{}: usa un índice de 0 a {}.", if n == 1 { "" } else { "s" }, n - 1));
    }
    Ok(f)
}

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// Ejecuta una herramienta del documento. Devuelve `{ text }` o
/// `{ text, image }` (la imagen, PNG en base64).
pub fn call(doc: &mut Document, name: &str, a: &Value, cx: Ctx) -> R {
    let empty = Value::Object(Map::new());
    let a = if a.is_object() { a } else { &empty };
    let sub = doc.sprite.subdivision as i32;
    match name {
        "get_document" => Ok(json!({ "text": serde_json::to_string_pretty(&info(doc, cx)).unwrap() })),
        "read_pixels" => read_pixels(doc, a, cx),
        "set_pixels" => {
            let layer = target_layer(doc, a, cx)?;
            let frame = target_frame(doc, a, "frame", cx)?;
            let mut px: Vec<(i32, i32, Rgba)> = Vec::new();
            if let Some(list) = a.get("pixels").and_then(Value::as_array) {
                for p in list {
                    let (Some(x), Some(y)) = (int(p, "x"), int(p, "y")) else { return Err("Cada píxel necesita x, y y color.".into()) };
                    px.push((x as i32, y as i32, color(p.get("color"))?));
                }
            }
            if let Some(rows) = a.get("rows").and_then(Value::as_array) {
                let legend = a.get("colors").and_then(Value::as_object).ok_or("Con «rows» hace falta «colors»: letra → color.")?;
                let mut map = std::collections::HashMap::new();
                for (k, v) in legend {
                    let mut ch = k.chars();
                    let (Some(c), None) = (ch.next(), ch.next()) else { return Err(format!("La clave «{k}» de colors debe ser una sola letra.")) };
                    map.insert(c, color(Some(v))?);
                }
                let (ox, oy) = (int(a, "x").unwrap_or(0) as i32, int(a, "y").unwrap_or(0) as i32);
                for (j, row) in rows.iter().enumerate() {
                    let row = row.as_str().ok_or("Cada fila de «rows» es una cadena.")?;
                    for (i, c) in row.chars().enumerate() {
                        if c == '.' || c == ' ' {
                            continue;
                        }
                        let col = map.get(&c).ok_or_else(|| format!("La letra «{c}» no está en colors."))?;
                        px.push((ox + i as i32, oy + j as i32, *col));
                    }
                }
            }
            if px.is_empty() {
                return Err("No hay píxeles: usa «pixels» o «rows» con «colors».".into());
            }
            let n = doc.set_pixels(layer, frame, &px, "píxeles desde Claude").map_err(err)?;
            text(format!("{n} píxeles cambiados en la capa {layer}, frame {frame}."))
        }
        "draw" => {
            let layer = target_layer(doc, a, cx)?;
            let frame = target_frame(doc, a, "frame", cx)?;
            let shape = a.get("shape").and_then(Value::as_str).unwrap_or("");
            let tool = match shape {
                "pencil" => Tool::Pencil,
                "line" => Tool::Line,
                "rectangle" => Tool::Rectangle,
                "ellipse" => Tool::Ellipse,
                "polygon" => Tool::Polygon,
                "curve" => Tool::Curve,
                "gradient" => Tool::Gradient,
                _ => return Err("shape debe ser pencil, line, rectangle, ellipse, polygon, curve o gradient.".into()),
            };
            let pts: Vec<(i32, i32)> = a
                .get("points")
                .and_then(Value::as_array)
                .map(|l| l.iter().filter_map(|p| Some((p.get(0)?.as_i64()? as i32, p.get(1)?.as_i64()? as i32))).collect())
                .unwrap_or_default();
            if pts.is_empty() || (tool != Tool::Pencil && pts.len() < 2) {
                return Err("Hacen falta puntos: dos para line, rectangle, ellipse y gradient, y dos o más para polygon.".into());
            }
            if tool == Tool::Curve && pts.len() != 3 {
                return Err("La curva lleva tres puntos: principio, final y hasta dónde se dobla.".into());
            }
            let path = matches!(tool, Tool::Polygon | Tool::Curve);
            // Al centro del bloque del píxel: el pincel en píxeles lo ajusta.
            let fine = |(x, y): (i32, i32)| (x * sub + sub / 2, y * sub + sub / 2);
            let ramp = match a.get("ramp").and_then(Value::as_array) {
                Some(_) if tool == Tool::Gradient => return Err("Un degradado no puede sombrear con ramp.".into()),
                Some(l) => Some(l.iter().map(|c| color(Some(c))).collect::<Result<Vec<_>, _>>()?),
                None => None,
            };
            if let Some(ramp) = &ramp {
                doc.set_shade(ramp, a.get("back").and_then(Value::as_bool).unwrap_or(false));
            }
            let st = StrokeSettings {
                tool,
                color: if ramp.is_some() { [0; 4] } else { color(a.get("color"))? },
                size: int(a, "size").unwrap_or(1).clamp(1, 64) as u32,
                shape: BrushShape::Square,
                unit: BrushUnit::Pixel,
                filled: a.get("filled").and_then(Value::as_bool).unwrap_or(false),
                radius: int(a, "radius").unwrap_or(0).clamp(0, 64) as u32,
                ink: if ramp.is_some() { Ink::Shade } else { Ink::Compose },
                color2: a.get("color2").map_or(Ok([0; 4]), |c| color(Some(c)))?,
                radial: a.get("radial").and_then(Value::as_bool).unwrap_or(false),
                dither: int(a, "dither").unwrap_or(0).clamp(0, 8) as u8,
                ..Default::default()
            };
            let before = doc.revision;
            let (x0, y0) = fine(pts[0]);
            doc.stroke_begin(layer, frame, st, x0, y0).map_err(err)?;
            if path {
                doc.stroke_path(&pts.iter().map(|&p| fine(p)).collect::<Vec<_>>());
            }
            let rest: Vec<(i32, i32)> = if path {
                vec![]
            } else if tool == Tool::Pencil { pts[1..].iter().map(|&p| fine(p)).collect() } else { vec![fine(pts[1])] };
            if !rest.is_empty() {
                doc.stroke_move(&rest);
            }
            doc.stroke_end();
            text(if doc.revision == before { "No cambió nada (¿fuera del lienzo o del área seleccionada?)." } else { "Dibujado." })
        }
        "fill" => {
            let layer = target_layer(doc, a, cx)?;
            let frame = target_frame(doc, a, "frame", cx)?;
            let (x, y) = (need_int(a, "x")? as i32, need_int(a, "y")? as i32);
            let c = color(a.get("color"))?;
            let contiguous = a.get("contiguous").and_then(Value::as_bool).unwrap_or(true);
            let tol = int(a, "tolerance").unwrap_or(0).clamp(0, 255) as u8;
            let changed = doc.fill(layer, frame, x * sub + sub / 2, y * sub + sub / 2, c, contiguous, tol).map_err(err)?;
            text(if changed { "Relleno hecho." } else { "No cambió nada: ese punto ya tenía el color o cae fuera." })
        }
        "add_layer" => {
            let above = match a.get("above") {
                Some(v) => Some(layer_ref(doc, v)?),
                None => cx.layer.filter(|id| doc.sprite.s.layers.iter().any(|l| l.id == *id)),
            };
            let id = doc.layer_add(above, false);
            if let Some(n) = a.get("name").and_then(Value::as_str) {
                doc.layer_set(id, LayerProps { name: Some(n.into()), ..Default::default() }).map_err(err)?;
            }
            Ok(json!({ "text": format!("Capa {id} añadida."), "layer": id }))
        }
        "set_layer" => {
            let id = layer_ref(doc, a.get("layer").ok_or("Falta «layer».")?)?;
            let b = |k: &str| a.get(k).and_then(Value::as_bool);
            let p = LayerProps {
                name: a.get("name").and_then(Value::as_str).map(Into::into),
                visible: b("visible"),
                locked: b("locked"),
                opacity: int(a, "opacity").map(|o| ((o.clamp(0, 100) * 255 + 50) / 100) as u8),
                clip: b("clip"),
                onion_ignore: b("onion_ignore"),
                blend: match a.get("blend").and_then(Value::as_str) {
                    Some(s) => Some(serde_json::from_value(json!(s)).map_err(|_| format!("«{s}» no es un modo de fusión."))?),
                    None => None,
                },
                ..Default::default()
            };
            doc.layer_set(id, p).map_err(err)?;
            text(format!("Capa {id} cambiada."))
        }
        "remove_layer" => {
            let id = layer_ref(doc, a.get("layer").ok_or("Falta «layer».")?)?;
            doc.layer_remove(id).map_err(err)?;
            text(format!("Capa {id} borrada."))
        }
        "generate_normals" => {
            let layer = target_layer(doc, a, cx)?;
            let mut p = match a.get("preset").and_then(Value::as_str) {
                Some("hard") => crate::normals::Preset::Hard,
                Some("stone") => crate::normals::Preset::Stone,
                Some("architecture") => crate::normals::Preset::Architecture,
                Some("beveled_flat") => crate::normals::Preset::BeveledFlat,
                _ => crate::normals::Preset::Organic,
            }
            .params();
            let num = |k: &str| a.get(k).and_then(Value::as_f64).map(|v| v as f32);
            p.shape = num("shape").unwrap_or(p.shape).clamp(0.0, 2.0);
            p.detail = num("detail").unwrap_or(p.detail).clamp(0.0, 2.0);
            p.edge = int(a, "edge").map_or(p.edge, |v| v.clamp(1, 16) as u32);
            p.facets = int(a, "facets").map_or(p.facets, |v| v.clamp(0, 16) as u32);
            for (k, slot) in [("join", &mut p.join), ("invert_x", &mut p.invert_x), ("invert_y", &mut p.invert_y)] {
                if let Some(v) = a.get(k).and_then(Value::as_bool) {
                    *slot = v;
                }
            }
            let frame = target_frame(doc, a, "frame", cx)?;
            let (from, to) = if a.get("all_frames").and_then(Value::as_bool).unwrap_or(false) { (0, doc.sprite.s.frames.len() as u32 - 1) } else { (frame, frame) };
            let map = doc.normals_create(layer, from, to, &p).map_err(err)?;
            text(format!("Mapa de normales listo en la capa {map}."))
        }
        "clear_normals" => {
            let layer = target_layer(doc, a, cx)?;
            doc.normals_clear(layer).map_err(err)?;
            text("Mapa de normales borrado.")
        }
        "merge_layers" => {
            let id = if let Some(list) = a.get("layers").and_then(Value::as_array) {
                let ids = list.iter().map(|v| layer_ref(doc, v)).collect::<Result<Vec<_>, _>>()?;
                doc.layers_merge(&ids, "combinar capas").map_err(err)?
            } else {
                match a.get("mode").and_then(Value::as_str) {
                    Some("visible") => doc.layers_merge_visible().map_err(err)?,
                    Some("down") | None => {
                        let l = target_layer(doc, a, cx)?;
                        doc.layer_merge_down(l).map_err(err)?
                    }
                    Some(m) => return Err(format!("mode «{m}» no existe: usa down o visible.")),
                }
            };
            Ok(json!({ "text": format!("Combinadas en la capa {id}."), "layer": id }))
        }
        "add_frame" => {
            let after = target_frame(doc, a, "after", cx)?;
            let idx = doc.frame_add(after, a.get("copy").and_then(Value::as_bool).unwrap_or(false));
            if let Some(ms) = int(a, "duration_ms") {
                doc.frame_set_duration(idx, ms.clamp(1, 65535) as u16).map_err(err)?;
            }
            Ok(json!({ "text": format!("Frame {idx} añadido."), "frame": idx }))
        }
        "remove_frame" => {
            let f = target_frame(doc, a, "frame", cx)?;
            doc.frame_remove(f).map_err(err)?;
            text(format!("Frame {f} borrado."))
        }
        "set_frame_duration" => {
            let f = target_frame(doc, a, "frame", cx)?;
            doc.frame_set_duration(f, need_int(a, "duration_ms")?.clamp(1, 65535) as u16).map_err(err)?;
            text(format!("El frame {f} dura ahora {} ms.", doc.sprite.s.frames[f as usize].duration_ms))
        }
        "set_palette" => {
            let list = a.get("colors").and_then(Value::as_array).ok_or("Falta «colors».")?;
            let colors = list.iter().map(|v| color(Some(v))).collect::<Result<Vec<_>, _>>()?;
            doc.set_palette(&colors).map_err(err)?;
            text(format!("Paleta de {} colores.", colors.len()))
        }
        "undo" => text(match doc.undo() {
            Some(l) => format!("Deshecho: {l}."),
            None => "No hay nada que deshacer.".into(),
        }),
        "redo" => text(match doc.redo() {
            Some(l) => format!("Rehecho: {l}."),
            None => "No hay nada que rehacer.".into(),
        }),
        "render_png" => {
            let frame = target_frame(doc, a, "frame", cx)?;
            let (w, h) = (doc.sprite.width, doc.sprite.height);
            let scale = int(a, "scale").map(|s| s.clamp(1, 32) as u32).unwrap_or_else(|| (512 / w.max(h).max(1)).clamp(1, 16));
            let png = export::png(&doc.sprite, frame, ExportOpts { scale, pixel_resolution: false, apply_ratio: false }).map_err(err)?;
            Ok(json!({ "text": format!("Frame {frame}, ampliado ×{scale}."), "image": base64(&png) }))
        }
        other if crate::mcp_tiles::NAMES.contains(&other) => crate::mcp_tiles::call(doc, other, a, cx),
        other if crate::mcp_light::NAMES.contains(&other) => crate::mcp_light::call(doc, other, a, cx),
        other if HOST_TOOLS.contains(&other) => Err(format!("«{other}» no se puede usar en esta conexión.")),
        other => Err(format!("No existe la herramienta «{other}».")),
    }
}

/// Resumen del documento para Claude (capas de arriba abajo).
pub fn info(doc: &Document, cx: Ctx) -> Value {
    let m = serde_json::to_value(doc.meta()).unwrap();
    let sub = doc.sprite.subdivision as u32;
    let layers: Vec<Value> = m["layers"]
        .as_array()
        .unwrap()
        .iter()
        .rev()
        .map(|l| {
            let mut out = json!({
                "id": l["id"], "name": l["name"], "kind": l["kind"], "parent": l["parent"],
                "visible": l["visible"], "locked": l["locked"], "background": l["is_background"],
                "opacity": (l["opacity"].as_u64().unwrap_or(255) * 100 + 127) / 255,
                "clip": l["clip"], "onion_ignore": l["onion_ignore"], "blend": l["blend"],
            });
            if let Some(t) = l.get("tileset") {
                out["tileset"] = t.clone();
            }
            if let Some(r) = l.get("reference") {
                let px = |k: &str| r[k].as_f64().unwrap_or(0.0) / sub as f64;
                out["reference"] = json!({ "x": px("x"), "y": px("y"), "width": px("w"), "height": px("h"), "image_width": r["image_width"], "image_height": r["image_height"] });
            }
            out
        })
        .collect();
    let frames: Vec<Value> = doc.sprite.s.frames.iter().enumerate().map(|(i, f)| json!({ "index": i, "duration_ms": f.duration_ms })).collect();
    json!({
        "width": doc.sprite.width / sub, "height": doc.sprite.height / sub,
        "subdivision": sub, "color_mode": m["color_mode"], "grid": m["grid"], "pixel_ratio": m["pixel_ratio"],
        "active_layer": cx.layer, "active_frame": cx.frame,
        "layers": layers, "tilesets": m["tilesets"], "frames": frames, "tags": m["tags"], "palette": m["palette"], "palette_groups": m["palette_groups"],
        "undo": m["undo_label"], "redo": m["redo_label"], "unsaved_changes": m["dirty"],
    })
}

fn read_pixels(doc: &Document, a: &Value, cx: Ctx) -> R {
    let frame = target_frame(doc, a, "frame", cx)?;
    let (data, w, h) = export::frame_rgba(&doc.sprite, frame, ExportOpts { scale: 1, pixel_resolution: true, apply_ratio: false });
    let x0 = int(a, "x").unwrap_or(0).clamp(0, w as i64) as u32;
    let y0 = int(a, "y").unwrap_or(0).clamp(0, h as i64) as u32;
    let rw = (int(a, "width").unwrap_or(w as i64).max(1) as u32).min(w - x0).min(128);
    let rh = (int(a, "height").unwrap_or(h as i64).max(1) as u32).min(h - y0).min(128);
    const KEYS: &str = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#@$%&*+=";
    let keys: Vec<char> = KEYS.chars().collect();
    let mut legend: Vec<Rgba> = Vec::new();
    let mut rows = Vec::with_capacity(rh as usize);
    for y in y0..y0 + rh {
        let mut row = String::with_capacity(rw as usize);
        for x in x0..x0 + rw {
            let i = ((y * w + x) * 4) as usize;
            let c: Rgba = [data[i], data[i + 1], data[i + 2], data[i + 3]];
            if c[3] == 0 {
                row.push('.');
                continue;
            }
            let k = match legend.iter().position(|l| *l == c) {
                Some(k) => k,
                None => {
                    if legend.len() == keys.len() {
                        return Err(format!("Esa área tiene más de {} colores distintos: lee un área más pequeña.", keys.len()));
                    }
                    legend.push(c);
                    legend.len() - 1
                }
            };
            row.push(keys[k]);
        }
        rows.push(row);
    }
    let colors: Map<String, Value> = legend.iter().enumerate().map(|(i, c)| (keys[i].to_string(), json!(crate::model::rgba_to_hex(*c)))).collect();
    let out = json!({ "x": x0, "y": y0, "width": rw, "height": rh, "frame": frame, "colors": colors, "rows": rows });
    text(serde_json::to_string(&out).unwrap())
}

/// Base64 estándar (para la imagen de render_png).
pub fn base64(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for c in bytes.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        s.push(T[(n >> 18) as usize & 63] as char);
        s.push(T[(n >> 12) as usize & 63] as char);
        s.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        s.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Background, ColorMode};

    fn doc() -> Document {
        Document::new(8, 8, ColorMode::Rgba, Background::Transparent, 2, 1).unwrap()
    }

    #[test]
    fn rows_round_trip_through_read_pixels() {
        let mut d = doc();
        let cx = Ctx::default();
        let r = call(&mut d, "set_pixels", &json!({ "x": 1, "y": 2, "rows": ["ab", ".a"], "colors": { "a": "#ff0000", "b": "#00ff00" } }), cx).unwrap();
        assert!(r["text"].as_str().unwrap().starts_with("3 píxeles"));
        let r = call(&mut d, "read_pixels", &json!({ "x": 1, "y": 2, "width": 2, "height": 2 }), cx).unwrap();
        let v: Value = serde_json::from_str(r["text"].as_str().unwrap()).unwrap();
        assert_eq!(v["rows"], json!(["ab", ".a"]));
        assert_eq!(v["colors"]["a"], json!("#ff0000ff"));
        // Un solo paso de deshacer.
        call(&mut d, "undo", &json!({}), cx).unwrap();
        let r = call(&mut d, "read_pixels", &json!({ "width": 8, "height": 8 }), cx).unwrap();
        let v: Value = serde_json::from_str(r["text"].as_str().unwrap()).unwrap();
        assert_eq!(v["colors"], json!({}));
    }

    #[test]
    fn draw_layers_frames_and_render() {
        let mut d = doc();
        let cx = Ctx::default();
        call(&mut d, "draw", &json!({ "shape": "gradient", "points": [[0, 0], [7, 0]], "color": "#000000", "color2": "#ffffff", "dither": 2 }), cx).unwrap();
        assert_eq!((d.pick(0, 0, 0), d.pick(0, 14, 2)), ([0, 0, 0, 255], [255; 4]));
        d.undo();
        call(&mut d, "draw", &json!({ "shape": "polygon", "points": [[0, 0], [3, 0], [0, 3]], "color": "#654321", "filled": true }), cx).unwrap();
        assert_eq!((d.pick(0, 1, 1), d.pick(0, 7, 7)), ([0x65, 0x43, 0x21, 255], [0; 4]));
        d.undo();
        call(&mut d, "draw", &json!({ "shape": "curve", "points": [[0, 6], [6, 6], [3, 1]], "color": "#654321" }), cx).unwrap();
        assert_eq!([[0, 6], [6, 6], [3, 1], [3, 6]].map(|[x, y]| d.pick(0, x * 2, y * 2)[3]), [255, 255, 255, 0]);
        d.undo();
        assert!(call(&mut d, "draw", &json!({ "shape": "curve", "points": [[0, 6], [6, 6]], "color": "#654321" }), cx).is_err());
        call(&mut d, "draw", &json!({ "shape": "rectangle", "points": [[0, 0], [3, 3]], "color": "#123456", "filled": true }), cx).unwrap();
        let r = call(&mut d, "read_pixels", &json!({ "width": 5, "height": 1 }), cx).unwrap();
        assert!(r["text"].as_str().unwrap().contains("aaaa."), "{r}");
        d.undo();
        call(&mut d, "draw", &json!({ "shape": "rectangle", "points": [[0, 0], [3, 3]], "color": "#123456", "filled": true, "radius": 1 }), cx).unwrap();
        let r = call(&mut d, "read_pixels", &json!({ "width": 5, "height": 1 }), cx).unwrap();
        assert!(r["text"].as_str().unwrap().contains(".aa.."), "{r}");
        let id = call(&mut d, "add_layer", &json!({ "name": "Sombra" }), cx).unwrap()["layer"].as_u64().unwrap();
        call(&mut d, "set_layer", &json!({ "layer": "sombra", "opacity": 50 }), cx).unwrap();
        assert_eq!(d.sprite.s.layers.iter().find(|l| l.id as u64 == id).unwrap().opacity, 128);
        call(&mut d, "set_pixels", &json!({ "layer": id, "pixels": [{ "x": 7, "y": 7, "color": "#ffffff" }] }), cx).unwrap();
        call(&mut d, "merge_layers", &json!({ "mode": "visible" }), cx).unwrap();
        assert_eq!(d.sprite.s.layers.len(), 1);
        assert_eq!(call(&mut d, "add_frame", &json!({ "copy": true, "duration_ms": 80 }), cx).unwrap()["frame"], json!(1));
        let r = call(&mut d, "render_png", &json!({ "frame": 1 }), cx).unwrap();
        assert!(r["image"].as_str().unwrap().starts_with("iVBORw0KGgo"));
        assert!(call(&mut d, "set_pixels", &json!({ "frame": 5, "pixels": [{ "x": 0, "y": 0, "color": "#fff" }] }), cx).is_err());
        let info = info(&d, cx);
        assert_eq!(info["width"], json!(8));
        assert_eq!(info["frames"][1]["duration_ms"], json!(80));
    }

    #[test]
    fn normals_can_be_generated_and_cleared() {
        let mut d = doc();
        let cx = Ctx::default();
        let pixels: Vec<Value> = (0..6).flat_map(|y| (0..6).map(move |x| json!({ "x": x, "y": y, "color": "#cc8844" }))).collect();
        call(&mut d, "set_pixels", &json!({ "pixels": pixels }), cx).unwrap();
        call(&mut d, "generate_normals", &json!({ "preset": "hard", "facets": 4 }), cx).unwrap();
        assert_eq!(d.sprite.s.layers.iter().filter(|l| l.normal_of.is_some()).count(), 1);
        d.sprite.validate().unwrap();
        call(&mut d, "clear_normals", &json!({}), cx).unwrap();
        assert_eq!(d.sprite.s.layers.len(), 1);
    }

    #[test]
    fn draw_shades_along_a_ramp() {
        let mut d = doc();
        let cx = Ctx::default();
        let pixels = json!([{ "x": 0, "y": 0, "color": "#111111" }, { "x": 1, "y": 0, "color": "#555555" }, { "x": 2, "y": 0, "color": "#ff0000" }]);
        call(&mut d, "set_pixels", &json!({ "pixels": pixels }), cx).unwrap();
        let row = |d: &Document| [0, 1, 2, 3].map(|x| crate::model::rgba_to_hex(d.pick(0, x * 2, 0)));
        // Sin color: con una rampa no hace falta.
        let shade = |back: bool| json!({ "shape": "line", "points": [[0, 0], [3, 0]], "ramp": ["#111111", "#555555", "#999999"], "back": back });
        call(&mut d, "draw", &shade(false), cx).unwrap();
        assert_eq!(row(&d), ["#555555ff", "#999999ff", "#ff0000ff", "#00000000"]);
        call(&mut d, "draw", &shade(true), cx).unwrap();
        assert_eq!(row(&d), ["#111111ff", "#555555ff", "#ff0000ff", "#00000000"]);
        for bad in [json!({ "shape": "line", "points": [[0, 0], [3, 0]], "ramp": ["#111111"] }), json!({ "shape": "gradient", "points": [[0, 0], [3, 0]], "ramp": ["#111111", "#555555"] }), json!({ "shape": "line", "points": [[0, 0], [3, 0]] })] {
            assert!(call(&mut d, "draw", &bad, cx).is_err(), "{bad}");
        }
        assert_eq!(row(&d), ["#111111ff", "#555555ff", "#ff0000ff", "#00000000"]);
    }

    #[test]
    fn base64_matches_known_values() {
        assert_eq!(base64(b"Man"), "TWFu");
        assert_eq!(base64(b"Ma"), "TWE=");
        assert_eq!(base64(b"M"), "TQ==");
    }

    #[test]
    fn files_mode_asks_for_the_file() {
        let t = tools(true);
        assert!(t.as_array().unwrap().iter().all(|t| t["inputSchema"]["required"][0] == "file"));
        assert!(tools(false).as_array().unwrap().iter().any(|t| t["name"] == "set_active"));
    }
}
