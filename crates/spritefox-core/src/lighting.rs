//! Luz sobre píxeles: normales guardadas como colores y cuánta luz llega a cada
//! punto. Solo cuentas; quién las usa y cómo se deshace va en otros módulos.
//!
//! Ejes: X hacia la derecha e Y hacia arriba en las normales (lo que esperan
//! Godot y Unity), Z hacia quien mira. Las posiciones van en píxeles finos,
//! con Y hacia abajo, como en el resto del motor.

use crate::gradient::bayer;
use crate::model::Rgba;
use serde::{Deserialize, Serialize};

/// Un vector de longitud 1.
pub type Normal = [f32; 3];

/// La de una superficie plana, de frente.
pub const FLAT: Normal = [0.0, 0.0, 1.0];

/// Con longitud 1. Si no apunta a ningún sitio, `FLAT`.
pub fn normalize([x, y, z]: [f32; 3]) -> Normal {
    let len = (x * x + y * y + z * z).sqrt();
    if len.is_finite() && len > 1e-6 { [x / len, y / len, z / len] } else { FLAT }
}

/// La normal como color opaco: de −1..1 a 0..255.
pub fn encode(n: Normal) -> Rgba {
    let [r, g, b] = normalize(n).map(|v| ((v * 0.5 + 0.5) * 255.0).round() as u8);
    [r, g, b, 255]
}

/// La normal de un color. None si es transparente: ahí no hay superficie.
pub fn decode(c: Rgba) -> Option<Normal> {
    // 128 es lo que `encode` da para 0; con 127,5 una plana saldría torcida.
    let axis = |v: u8| if v == 128 { 0.0 } else { v as f32 / 127.5 - 1.0 };
    (c[3] > 0).then(|| normalize([axis(c[0]), axis(c[1]), axis(c[2])]))
}

/// Un foco redondo.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Light {
    pub x: f32,
    pub y: f32,
    /// A qué altura está sobre el dibujo: baja, la luz llega rasante.
    pub height: f32,
    /// Hasta dónde llega: el radio de la circunferencia. Fuera no alumbra.
    pub radius: f32,
    /// 1 = a plena luz, el color del dibujo queda como está.
    pub intensity: f32,
    pub color: [u8; 3],
}

/// Cómo se convierte la luz en color.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Shading {
    /// La luz que hay en todas partes; 1 = el dibujo tal cual.
    pub ambient: f32,
    /// En cuántos escalones; 0 = seguida.
    pub steps: u8,
    /// Mezclar los escalones con tramado.
    pub dither: bool,
}

/// Cuánta luz del foco llega al centro del píxel (x, y): de 0 a `intensity`.
pub fn received(l: &Light, n: Normal, x: i32, y: i32) -> f32 {
    let (dx, dy) = (l.x - (x as f32 + 0.5), l.y - (y as f32 + 0.5));
    let far = (dx * dx + dy * dy).sqrt() / l.radius.max(1e-3);
    if far >= 1.0 {
        return 0.0;
    }
    let to = normalize([dx, -dy, l.height.max(0.0)]);
    let facing = (n[0] * to[0] + n[1] * to[1] + n[2] * to[2]).max(0.0);
    // Cae con suavidad y llega a 0 justo en el borde del radio.
    let fade = (1.0 - far * far).powi(2);
    facing * fade * l.intensity.max(0.0)
}

/// El color de un píxel con la luz `amount` (la de `received`). El alfa no cambia.
pub fn shade(c: Rgba, amount: f32, color: [u8; 3], s: &Shading, x: i32, y: i32) -> Rgba {
    let mut amount = amount;
    if s.steps > 0 {
        let n = s.steps as f32;
        let edge = if s.dither { (bayer(x, y, 4) as f32 + 0.5) / 16.0 } else { 0.5 };
        amount = (amount * n + edge).floor() / n;
    }
    let mut out = c;
    for i in 0..3 {
        let lit = c[i] as f32 * (s.ambient.max(0.0) + amount * color[i] as f32 / 255.0);
        out[i] = lit.round().clamp(0.0, 255.0) as u8;
    }
    out
}

/// Cuánta luz de un sol (luz paralela) recibe una superficie: `to_light` es la
/// dirección hacia la luz. De 0 a `intensity`.
pub fn directional(to_light: Normal, n: Normal, intensity: f32) -> f32 {
    let facing = n[0] * to_light[0] + n[1] * to_light[1] + n[2] * to_light[2];
    facing.max(0.0) * intensity.max(0.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    const LIGHT: Light = Light { x: 8.0, y: 8.0, height: 8.0, radius: 8.0, intensity: 1.0, color: [255; 3] };

    #[test]
    fn normals_survive_as_colors() {
        assert_eq!(encode(FLAT), [128, 128, 255, 255]);
        assert_eq!(decode(encode(FLAT)), Some(FLAT));
        assert_eq!(decode([128, 128, 255, 0]), None);
        for v in [[1.0, 0.0, 0.0], [0.0, -1.0, 0.0], [0.5, 0.5, 0.7]] {
            let (a, b) = (normalize(v), decode(encode(v)).unwrap());
            assert!((0..3).all(|i| (a[i] - b[i]).abs() < 0.02), "{a:?} {b:?}");
        }
        assert_eq!(normalize([0.0; 3]), FLAT);
    }

    #[test]
    fn light_fades_to_nothing_at_the_radius_and_hits_what_faces_it() {
        let flat = |x| received(&LIGHT, FLAT, x, 8);
        assert!(flat(8) > flat(11) && flat(11) > flat(14) && flat(14) > 0.0);
        assert_eq!(flat(17), 0.0);
        // A la izquierda del foco: más luz si la superficie mira a la derecha.
        let side = |nx| received(&LIGHT, normalize([nx, 0.0, 1.0]), 3, 8);
        assert!(side(1.0) > side(0.0) && side(0.0) > side(-1.0));
        // Por debajo del foco (más y), la que mira hacia arriba.
        let up = |ny| received(&LIGHT, normalize([0.0, ny, 1.0]), 8, 13);
        assert!(up(1.0) > up(-1.0));
    }

    #[test]
    fn steps_make_bands_and_alpha_stays() {
        let s = Shading { ambient: 0.0, steps: 2, dither: false };
        let mut seen: Vec<u8> = (0..=100).map(|i| shade([200, 0, 0, 90], i as f32 / 100.0, [255; 3], &s, 0, 0)[0]).collect();
        seen.dedup();
        assert_eq!(seen, [0, 100, 200]);
        let plain = Shading { ambient: 1.0, steps: 0, dither: false };
        assert_eq!(shade([200, 10, 0, 90], 0.0, [255; 3], &plain, 0, 0), [200, 10, 0, 90]);
    }

    #[test]
    fn a_normal_map_is_kept_with_its_layer_but_not_drawn() {
        use crate::{document::Background, ColorMode, Document};
        let mut d = Document::new(2, 1, ColorMode::Rgba, Background::Transparent, 1, 1).unwrap();
        let base = d.sprite.s.layers[0].id;
        let map = d.layer_add(Some(base), false);
        d.set_pixels(map, 0, &[(0, 0, encode(FLAT))], "x").unwrap();
        d.sprite.s.layers.iter_mut().find(|l| l.id == map).unwrap().normal_of = Some(base);
        d.sprite.validate().unwrap();
        assert_eq!(d.pick(0, 0, 0)[3], 0);
        let back = crate::open_bytes(&d.save_bytes().unwrap(), 2).unwrap();
        back.sprite.validate().unwrap();
        let of = back.sprite.s.layers.iter().find(|l| l.normal_of.is_some()).unwrap();
        assert_eq!(back.sprite.normals_of(of.normal_of.unwrap()), Some(of.id));
        // No cuenta como dibujo: la última capa de verdad no se puede borrar, y al borrarla se iría con ella.
        assert!(d.layer_remove(base).is_err());
        d.layer_add(Some(map), false);
        d.layer_remove(base).unwrap();
        assert_eq!(d.sprite.s.layers.len(), 1);
        d.sprite.validate().unwrap();
    }
}
