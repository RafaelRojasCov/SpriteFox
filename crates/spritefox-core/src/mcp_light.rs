//! La herramienta MCP de la luz sobre el lienzo (ver `light`): `apply_light`.
//!
//! Las posiciones y distancias van en píxeles del sprite, no en sub-píxeles.

use crate::document::Document;
use crate::light::{presets, LightOpts, Volume, MAX_LIGHTS};
use crate::lighting::Light;
use crate::mcp::{frame_prop, int, layer_prop, layer_ref, target_frame, text, tool, Ctx, R};
use crate::model::{hex_to_rgba, LayerId, LayerKind};
use serde_json::{json, Value};

/// Las herramientas de este módulo.
pub const NAMES: &[&str] = &["apply_light"];

pub fn tools() -> Vec<Value> {
    vec![tool(
        "apply_light",
        "Pone luz sobre lo dibujado: cada foco aclara los píxeles cercanos (y, con `darken`, oscurece el resto). Cambia los colores, nunca el alfa ni los píxeles transparentes. Usa el mapa de normales de la capa si lo tiene; si no, `volume`. Respeta la selección y las capas bloqueadas u ocultas. Un solo paso de deshacer. Con `preset` se parte de un ajuste preparado (torch, moon, low_sun, backlight, neon) y lo demás lo cambia.",
        json!({
            "layer": layer_prop(), "frame": frame_prop(),
            "scope": { "type": "string", "enum": ["layer", "frame", "all"], "description": "Dónde: la capa (por defecto), todas las capas del frame, o todas las capas de todos los frames." },
            "as_layer": { "type": "boolean", "description": "Dejar la luz en una capa nueva recortada encima, sin tocar el dibujo." },
            "preset": { "type": "string", "enum": ["torch", "moon", "low_sun", "backlight", "neon"] },
            "lights": { "type": "array", "maxItems": MAX_LIGHTS, "items": { "type": "object", "properties": {
                "x": {"type": "number"}, "y": {"type": "number"},
                "height": {"type": "number", "minimum": 0, "description": "A qué altura del dibujo (en píxeles): baja, la luz llega rasante."},
                "radius": {"type": "number", "minimum": 0.5, "description": "Hasta dónde llega, en píxeles."},
                "intensity": {"type": "number", "minimum": 0, "maximum": 4}, "color": {"type": "string", "description": "#rrggbb"},
            }, "required": ["x", "y"] }, "description": "Hasta 4 focos. Sin `lights`, con `preset`, uno en el centro." },
            "ambient": {"type": "number", "minimum": 0, "maximum": 2, "description": "Luz de todas partes; 1 = el dibujo tal cual. Por debajo de 1 hace falta `darken`."},
            "darken": {"type": "boolean", "description": "Oscurecer además de aclarar."},
            "falloff": {"type": "number", "minimum": 0.5, "maximum": 4, "description": "Cómo se apaga hacia el borde: 2 es lo normal, menos es más dura."},
            "steps": {"type": "integer", "enum": [0, 2, 3, 4, 5, 6, 7, 8], "description": "Escalones de luz; 0 = seguida."},
            "dither": {"type": "boolean", "description": "Mezclar los escalones con tramado."},
            "volume": {"type": "string", "enum": ["flat", "rounded"], "description": "Sin mapa de normales: plano, o abombado según la forma."},
            "palette_only": {"type": "boolean", "description": "Solo colores de la paleta (siempre, en indexado)."},
            "hue_shift": {"type": "number", "minimum": 0, "maximum": 1, "description": "Sombras a frío y luces a cálido."},
            "protect": {"type": "integer", "minimum": 0, "maximum": 255, "description": "No toca los píxeles con menos luminosidad que esto (contornos)."},
            "selection_only": {"type": "boolean", "description": "Con selección, solo ahí (por defecto)."},
        }),
        &[],
    )]
}

fn num(a: &Value, k: &str) -> Option<f32> {
    a.get(k).and_then(Value::as_f64).map(|v| v as f32)
}

fn flag(a: &Value, k: &str) -> Option<bool> {
    a.get(k).and_then(Value::as_bool)
}

pub fn call(doc: &mut Document, _name: &str, a: &Value, cx: Ctx) -> R {
    let sub = doc.sprite.subdivision as f32;
    let (w, h) = (doc.sprite.width as f32, doc.sprite.height as f32);
    let mut o = match a.get("preset").and_then(Value::as_str) {
        Some(id) => presets().iter().find(|p| p.id == id).ok_or_else(|| format!("No hay ningún preset «{id}»."))?.opts(w / 2.0, h / 2.0, w.max(h)),
        None => LightOpts { darken: false, ..Default::default() },
    };
    if let Some(list) = a.get("lights").and_then(Value::as_array) {
        let base = o.lights.first().copied();
        o.lights = list
            .iter()
            .take(MAX_LIGHTS)
            .map(|l| {
                let (x, y) = (num(l, "x").ok_or("Cada foco necesita x e y.")?, num(l, "y").ok_or("Cada foco necesita x e y.")?);
                let color = match l.get("color").and_then(Value::as_str) {
                    Some(c) => hex_to_rgba(c).map(|c| [c[0], c[1], c[2]]).ok_or_else(|| format!("«{c}» no es un color: usa #rrggbb."))?,
                    None => base.map_or([255; 3], |b| b.color),
                };
                let radius = num(l, "radius").map_or(base.map_or(w.max(h) / 2.0, |b| b.radius / sub), |r| r) * sub;
                Ok(Light {
                    x: (x + 0.5) * sub,
                    y: (y + 0.5) * sub,
                    radius,
                    height: num(l, "height").map_or(base.map_or(radius / 2.0, |b| b.height), |v| v * sub),
                    intensity: num(l, "intensity").unwrap_or(base.map_or(1.0, |b| b.intensity)),
                    color,
                })
            })
            .collect::<Result<_, String>>()?;
    }
    if o.lights.is_empty() {
        return Err("Hace falta al menos un foco (`lights`) o un `preset`.".into());
    }
    o.ambient = num(a, "ambient").unwrap_or(o.ambient);
    o.falloff = num(a, "falloff").unwrap_or(o.falloff);
    o.hue_shift = num(a, "hue_shift").unwrap_or(o.hue_shift);
    o.steps = int(a, "steps").map_or(o.steps, |v| v.clamp(0, 8) as u8);
    o.protect = int(a, "protect").map_or(o.protect, |v| v.clamp(0, 255) as u8);
    o.dither = flag(a, "dither").unwrap_or(o.dither);
    o.darken = flag(a, "darken").unwrap_or(o.darken);
    o.palette_only = flag(a, "palette_only").unwrap_or(o.palette_only);
    o.selection_only = flag(a, "selection_only").unwrap_or(o.selection_only);
    match a.get("volume").and_then(Value::as_str) {
        Some("flat") => o.volume = Volume::Flat,
        Some("rounded") => o.volume = Volume::Rounded,
        Some(other) => return Err(format!("volume es flat o rounded, no «{other}».")),
        None => {}
    }
    let frame = target_frame(doc, a, "frame", cx)?;
    let scope = a.get("scope").and_then(Value::as_str).unwrap_or("layer");
    let images = |doc: &Document| -> Vec<LayerId> { doc.sprite.s.layers.iter().filter(|l| l.kind == LayerKind::Image).map(|l| l.id).collect() };
    let (layers, span) = match scope {
        "layer" => {
            let id = match a.get("layer") {
                Some(v) => layer_ref(doc, v)?,
                None => cx.layer.filter(|id| doc.sprite.layer(*id).is_some_and(|l| l.kind == LayerKind::Image)).or_else(|| images(doc).last().copied()).ok_or("No hay ninguna capa de imagen.")?,
            };
            (vec![id], (frame, frame))
        }
        "frame" => (images(doc), (frame, frame)),
        "all" => (images(doc), (0, doc.sprite.s.frames.len() as u32 - 1)),
        other => return Err(format!("scope es layer, frame o all, no «{other}».")),
    };
    let changed = doc.light_apply(&layers, span, &o, flag(a, "as_layer").unwrap_or(false)).map_err(|e| e.to_string())?;
    text(if changed { "Luz puesta." } else { "No cambió nada: el alcance no toca ningún píxel (¿fuera de la selección o del dibujo?)." })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::Background;
    use crate::model::ColorMode;

    #[test]
    fn it_lights_the_layer_and_undoes_in_one_step() {
        let mut d = Document::new(16, 16, ColorMode::Rgba, Background::Transparent, 1, 1).unwrap();
        let l = d.sprite.s.layers[0].id;
        let px: Vec<_> = (0..16).flat_map(|y| (0..16).map(move |x| (x, y, [90, 90, 90, 255]))).collect();
        d.set_pixels(l, 0, &px, "x").unwrap();
        let before = d.pick(0, 8, 8);
        let a = json!({ "lights": [{ "x": 8, "y": 8, "radius": 6, "height": 4 }], "volume": "flat" });
        crate::mcp::call(&mut d, "apply_light", &a, Ctx::default()).unwrap();
        assert!(d.pick(0, 8, 8)[0] > before[0]);
        assert_eq!(d.pick(0, 15, 15), before);
        assert_eq!(d.undo().as_deref(), Some("luz"));
        assert_eq!(d.pick(0, 8, 8), before);
        // Con un preset y sin focos, uno en el centro; un nombre malo se explica.
        crate::mcp::call(&mut d, "apply_light", &json!({ "preset": "torch", "scope": "frame" }), Ctx::default()).unwrap();
        assert!(crate::mcp::call(&mut d, "apply_light", &json!({ "preset": "nope" }), Ctx::default()).is_err());
        assert!(crate::mcp::call(&mut d, "apply_light", &json!({}), Ctx::default()).is_err());
    }
}
