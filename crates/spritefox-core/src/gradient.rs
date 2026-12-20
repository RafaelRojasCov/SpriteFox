//! Degradado lineal o radial, mezclado o con tramado ordenado de Bayer.

use crate::document::{Ink, StrokeSettings};
use crate::model::*;

/// Posición 0..k² de (x, y) en la matriz de Bayer de lado `k` (2, 4 u 8).
pub(crate) fn bayer(x: i32, y: i32, k: i32) -> i32 {
    let bits = k.trailing_zeros();
    (0..bits).fold(0, |v, i| {
        let cell = match ((x >> i) & 1, (y >> i) & 1) {
            (0, 0) => 0,
            (1, 0) => 2,
            (0, 1) => 3,
            _ => 1,
        };
        v * 4 + cell
    })
}

/// Mezcla con el alfa premultiplicado: hacia transparente no se oscurece.
fn mix(a: Rgba, b: Rgba, t: f32) -> Rgba {
    let (wa, wb) = (a[3] as f32 * (1.0 - t), b[3] as f32 * t);
    let alpha = wa + wb;
    if alpha < 0.5 {
        return TRANSPARENT;
    }
    let ch = |i: usize| ((a[i] as f32 * wa + b[i] as f32 * wb) / alpha).round() as u8;
    [ch(0), ch(1), ch(2), alpha.round() as u8]
}

/// Los 256 pasos del degradado, ya en el modo de color del sprite.
pub(crate) fn colors(sp: &Sprite, s: &StrokeSettings) -> Vec<Rgba> {
    (0..256)
        .map(|i| crate::color_mode::conform(sp, mix(s.color, s.color2, i as f32 / 255.0)))
        .collect()
}

/// Pinta en `img` el degradado de `from` a `to` (en unidades de n×n píxeles
/// finos). `before` es la imagen de antes del trazo, sobre la que se combina.
#[allow(clippy::too_many_arguments)]
pub(crate) fn paint(img: &mut Image, before: &Image, sel: Option<&Mask>, s: &StrokeSettings, lut: &[Rgba], mixes: bool, n: i32, from: (i32, i32), to: (i32, i32)) {
    let (dx, dy) = ((to.0 - from.0) as f32, (to.1 - from.1) as f32);
    let len2 = dx * dx + dy * dy;
    let k = match s.dither {
        2 | 4 | 8 => s.dither as i32,
        _ => 0,
    };
    for y in 0..img.height as i32 {
        for x in 0..img.width as i32 {
            if !sel.is_none_or(|m| m.contains(x, y)) {
                continue;
            }
            let (ux, uy) = (x.div_euclid(n), y.div_euclid(n));
            let (px, py) = ((ux - from.0) as f32, (uy - from.1) as f32);
            let t = if s.radial { (px * px + py * py).sqrt() / len2.sqrt() } else { (px * dx + py * dy) / len2 };
            let t = t.clamp(0.0, 1.0);
            let step = if k > 0 {
                let edge = (bayer(ux, uy, k) as f32 + 0.5) / (k * k) as f32;
                if t > edge { 255 } else { 0 }
            } else {
                (t * 255.0).round() as usize
            };
            let c = lut[step];
            if c[3] == 0 && s.ink != Ink::Replace {
                continue;
            }
            let under = before.get(x, y).unwrap_or(TRANSPARENT);
            if let Some(c) = (StrokeSettings { color: c, ..*s }).ink_pixel(under, mixes) {
                img.set(x, y, c);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::document::{Background, BrushUnit, Document, Ink, StrokeSettings, Tool};
    use crate::model::{ColorMode, SelectMode};

    const BLACK: [u8; 4] = [0, 0, 0, 255];
    const WHITE: [u8; 4] = [255, 255, 255, 255];
    const NONE: [u8; 4] = [0; 4];

    fn doc(w: u32, h: u32, sub: u8) -> Document {
        Document::new(w, h, ColorMode::Rgba, Background::Transparent, sub, 7).unwrap()
    }
    fn grad(d: &mut Document, s: StrokeSettings, from: (i32, i32), to: (i32, i32)) {
        let id = d.sprite.s.layers[0].id;
        d.stroke_begin(id, 0, StrokeSettings { tool: Tool::Gradient, color: BLACK, ..s }, from.0, from.1).unwrap();
        d.stroke_move(&[(3, 3), to]);
        d.stroke_end();
    }
    fn row(d: &Document, y: i32) -> Vec<u8> {
        (0..d.sprite.width as i32).map(|x| d.pick(0, x, y)[0]).collect()
    }
    fn bw() -> StrokeSettings {
        StrokeSettings { color2: WHITE, ..Default::default() }
    }

    #[test]
    fn linear_goes_from_one_color_to_the_other_and_undoes() {
        let mut d = doc(16, 4, 1);
        grad(&mut d, bw(), (2, 0), (12, 0));
        assert_eq!(d.pick(0, 0, 3), BLACK, "antes del inicio, el primer color");
        assert_eq!(d.pick(0, 2, 0), BLACK);
        assert_eq!(d.pick(0, 7, 2), [128, 128, 128, 255]);
        assert_eq!(d.pick(0, 12, 0), WHITE);
        assert_eq!(d.pick(0, 15, 0), WHITE, "después del final, el segundo");
        assert!(d.undo().is_some());
        assert_eq!(d.pick(0, 7, 2), NONE);
        assert!(d.undo().is_none(), "un solo paso");
    }

    #[test]
    fn a_click_paints_nothing() {
        let mut d = doc(8, 8, 1);
        grad(&mut d, bw(), (2, 2), (2, 2));
        assert_eq!(d.pick(0, 2, 2), NONE);
        assert!(d.undo().is_none());
    }

    #[test]
    fn radial_depends_on_the_distance() {
        let mut d = doc(17, 17, 1);
        grad(&mut d, StrokeSettings { radial: true, ..bw() }, (8, 8), (16, 8));
        assert_eq!(d.pick(0, 8, 8), BLACK);
        assert_eq!(d.pick(0, 8, 0), WHITE);
        assert_eq!(d.pick(0, 12, 8), d.pick(0, 8, 4));
        assert_eq!(d.pick(0, 0, 0), WHITE);
    }

    #[test]
    fn dither_uses_only_the_two_colors_in_the_right_amount() {
        for k in [2u8, 4, 8] {
            let mut d = doc(64, 64, 1);
            grad(&mut d, StrokeSettings { dither: k, ..bw() }, (0, 0), (63, 0));
            let all: Vec<u8> = (0..64).flat_map(|y| row(&d, y)).collect();
            assert!(all.iter().all(|&v| v == 0 || v == 255), "{k}: solo dos colores");
            let white = all.iter().filter(|&&v| v == 255).count();
            assert!((1946..=2150).contains(&white), "{k}: la mitad de cada color ({white})");
            assert!((0..64).all(|y| d.pick(0, 0, y) == BLACK && d.pick(0, 63, y) == WHITE));
        }
        // La matriz tiene cada valor una vez.
        for k in [2, 4, 8] {
            let mut v: Vec<i32> = (0..k * k).map(|i| super::bayer(i % k, i / k, k)).collect();
            v.sort();
            assert_eq!(v, (0..k * k).collect::<Vec<_>>());
        }
    }

    #[test]
    fn to_transparent_keeps_the_hue_and_respects_the_selection() {
        let mut d = doc(11, 2, 1);
        d.select_rect(0, 0, 11, 1, SelectMode::Replace);
        let id = d.sprite.s.layers[0].id;
        d.stroke_begin(id, 0, StrokeSettings { tool: Tool::Gradient, color: [200, 10, 10, 255], ..Default::default() }, 0, 0).unwrap();
        d.stroke_move(&[(10, 0)]);
        d.stroke_end();
        assert_eq!(d.pick(0, 5, 0), [200, 10, 10, 127]);
        assert_eq!(d.pick(0, 10, 0), NONE);
        assert_eq!(d.pick(0, 0, 1), NONE, "fuera de la selección no pinta");
    }

    #[test]
    fn lock_alpha_only_paints_over_what_is_there() {
        let mut d = doc(8, 1, 1);
        let id = d.sprite.s.layers[0].id;
        d.set_pixels(id, 0, &[(7, 0, [1, 2, 3, 255])], "x").unwrap();
        grad(&mut d, StrokeSettings { ink: Ink::LockAlpha, ..bw() }, (0, 0), (7, 0));
        assert_eq!(d.pick(0, 7, 0), WHITE);
        assert_eq!(d.pick(0, 0, 0), NONE);
    }

    #[test]
    fn pixel_unit_paints_whole_pixels_and_subpixel_each_part() {
        let mut d = doc(4, 1, 2);
        grad(&mut d, bw(), (0, 0), (7, 0));
        let r = row(&d, 0);
        assert!(r.chunks(2).all(|p| p[0] == p[1]), "{r:?}");
        let mut d = doc(4, 1, 2);
        grad(&mut d, StrokeSettings { unit: BrushUnit::Subpixel, ..bw() }, (0, 0), (7, 0));
        let r = row(&d, 0);
        assert!(r.windows(2).all(|p| p[0] < p[1]), "{r:?}");
    }

    #[test]
    fn indexed_lands_on_the_palette() {
        let mut d = doc(16, 1, 1);
        d.set_color_mode(ColorMode::Indexed, false);
        let pal = d.sprite.s.palette.clone();
        grad(&mut d, bw(), (0, 0), (15, 0));
        assert!((0..16).all(|x| pal.contains(&d.pick(0, x, 0))));
    }
}
