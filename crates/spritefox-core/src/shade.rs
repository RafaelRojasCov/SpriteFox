//! Tinta de sombreado: en vez de poner un color, cada píxel pasa al siguiente
//! de una rampa (o al anterior). Los de otros colores no cambian.

use crate::document::{Document, Error, Ink, StrokeSettings, Tool};
use crate::model::*;

/// A qué color pasa cada uno de la rampa.
#[derive(Default)]
pub(crate) struct Shade(std::collections::HashMap<Rgba, Rgba>);

impl Shade {
    pub(crate) fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// Como `StrokeSettings::ink_pixel`, también para esta tinta.
    pub(crate) fn ink_pixel(&self, s: &StrokeSettings, under: Rgba, mixes: bool) -> Option<Rgba> {
        if s.ink == Ink::Shade && s.tool != Tool::Eraser {
            return self.0.get(&under).copied();
        }
        s.ink_pixel(under, mixes)
    }
}

impl Document {
    /// La rampa de los próximos trazos con la tinta de sombreado; con `back`,
    /// al revés. Lo transparente y los colores repetidos se saltan.
    pub fn set_shade(&mut self, ramp: &[Rgba], back: bool) {
        let mut colors: Vec<Rgba> = Vec::new();
        for &c in ramp {
            // Un color de la paleta, tal cual: en indexado, `conform` podría cambiarlo.
            let c = if self.sprite.s.palette.contains(&c) { c } else { crate::color_mode::conform(&self.sprite, c) };
            if c[3] > 0 && !colors.contains(&c) {
                colors.push(c);
            }
        }
        if back {
            colors.reverse();
        }
        self.shade = Shade(colors.windows(2).map(|w| (w[0], w[1])).collect());
    }

    /// Antes de un trazo: con esta tinta hace falta una rampa. El degradado no la usa.
    pub(crate) fn shade_begin(&self, s: &mut StrokeSettings) -> Result<(), Error> {
        if s.ink != Ink::Shade || matches!(s.tool, Tool::Eraser | Tool::Move) {
            return Ok(());
        }
        if s.tool == Tool::Gradient {
            s.ink = Ink::Compose;
            return Ok(());
        }
        if self.shade.is_empty() {
            return Err(Error::Invalid("Para sombrear hace falta una rampa de dos colores o más.".into()));
        }
        // Se pasa al color siguiente o no: no hay medias tintas.
        s.opacity = 255;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::{Background, BrushImage, BrushUnit, Diagonal};
    use crate::{ColorMode, Mask};

    const A: Rgba = [20, 20, 60, 255];
    const B: Rgba = [60, 70, 140, 255];
    const C: Rgba = [120, 150, 220, 255];
    const OTHER: Rgba = [200, 30, 30, 255];
    const RAMP: [Rgba; 3] = [A, B, C];

    fn doc(w: u32, h: u32, sub: u8) -> Document {
        Document::new(w, h, ColorMode::Rgba, Background::Transparent, sub, 1).unwrap()
    }
    fn put(d: &mut Document, px: &[(i32, i32, Rgba)]) {
        let l = d.sprite.s.layers[0].id;
        d.set_pixels(l, 0, px, "x").unwrap();
    }
    fn pen() -> StrokeSettings {
        StrokeSettings { ink: Ink::Shade, color: OTHER, ..Default::default() }
    }
    fn stroke(d: &mut Document, s: StrokeSettings, pts: &[(i32, i32)]) {
        let l = d.sprite.s.layers[0].id;
        d.stroke_begin(l, 0, s, pts[0].0, pts[0].1).unwrap();
        d.stroke_move(&pts[1..]);
        d.stroke_end();
    }
    fn row(d: &Document, n: i32) -> Vec<Rgba> {
        (0..n).map(|x| d.pick(0, x, 0)).collect()
    }

    #[test]
    fn each_pixel_takes_one_step_and_the_rest_stay() {
        let mut d = doc(5, 1, 1);
        put(&mut d, &[(0, 0, A), (1, 0, B), (2, 0, C), (3, 0, OTHER)]);
        let start = row(&d, 5);
        d.set_shade(&RAMP, false);
        // Ida y vuelta: aunque repase, un solo paso.
        stroke(&mut d, pen(), &[(0, 0), (4, 0), (0, 0), (4, 0)]);
        assert_eq!(row(&d, 5), [B, C, C, OTHER, TRANSPARENT]);
        // Otro trazo, otro paso.
        stroke(&mut d, pen(), &[(0, 0), (4, 0)]);
        assert_eq!(row(&d, 5), [C, C, C, OTHER, TRANSPARENT]);
        d.undo();
        assert_eq!(row(&d, 5), [B, C, C, OTHER, TRANSPARENT]);
        d.undo();
        assert_eq!(row(&d, 5), start);
    }

    #[test]
    fn back_goes_the_other_way() {
        let mut d = doc(3, 1, 1);
        put(&mut d, &[(0, 0, A), (1, 0, B), (2, 0, C)]);
        d.set_shade(&RAMP, true);
        stroke(&mut d, pen(), &[(0, 0), (2, 0)]);
        assert_eq!(row(&d, 3), [A, A, B]);
    }

    #[test]
    fn without_a_ramp_it_says_so_and_paints_nothing() {
        let mut d = doc(2, 1, 1);
        put(&mut d, &[(0, 0, A)]);
        let (l, rev) = (d.sprite.s.layers[0].id, d.revision);
        for ramp in [&[][..], &[A], &[A, A], &[A, TRANSPARENT]] {
            d.set_shade(ramp, false);
            assert!(d.stroke_begin(l, 0, pen(), 0, 0).is_err(), "{ramp:?}");
            assert!(!d.stroke_active());
        }
        assert_eq!((row(&d, 2), d.revision), (vec![A, TRANSPARENT], rev));
        // El borrador y el degradado no la usan.
        d.stroke_begin(l, 0, StrokeSettings { tool: Tool::Eraser, ..pen() }, 0, 0).unwrap();
        d.stroke_end();
        assert_eq!(d.pick(0, 0, 0), TRANSPARENT);
        stroke(&mut d, StrokeSettings { tool: Tool::Gradient, color2: OTHER, ..pen() }, &[(0, 0), (1, 0)]);
        assert_eq!(d.pick(0, 0, 0), OTHER);
    }

    #[test]
    fn an_empty_cel_leaves_no_undo_step() {
        let mut d = doc(2, 1, 1);
        d.set_shade(&RAMP, false);
        stroke(&mut d, pen(), &[(0, 0), (1, 0)]);
        assert_eq!(d.undo(), None);
        assert!(d.sprite.s.cels.is_empty());
    }

    #[test]
    fn opacity_and_repeated_colors_do_not_count() {
        let mut d = doc(3, 1, 1);
        put(&mut d, &[(0, 0, A), (1, 0, B), (2, 0, C)]);
        // B sale dos veces: vale la primera.
        d.set_shade(&[A, B, C, B], false);
        stroke(&mut d, StrokeSettings { opacity: 10, ..pen() }, &[(0, 0), (2, 0)]);
        assert_eq!(row(&d, 3), [B, C, C]);
    }

    #[test]
    fn pixels_and_subpixels() {
        let mut d = doc(2, 1, 2);
        put(&mut d, &[(0, 0, A)]); // el píxel entero: 2×2 finos
        d.set_shade(&RAMP, false);
        stroke(&mut d, StrokeSettings { unit: BrushUnit::Subpixel, ..pen() }, &[(1, 1)]);
        assert_eq!([(0, 0), (1, 0), (0, 1), (1, 1)].map(|(x, y)| d.pick(0, x, y)), [A, A, A, B]);
        // El píxel entero: cada sub-píxel avanza desde donde está.
        stroke(&mut d, pen(), &[(0, 0)]);
        assert_eq!([(0, 0), (1, 0), (0, 1), (1, 1)].map(|(x, y)| d.pick(0, x, y)), [B, B, B, C]);
    }

    #[test]
    fn symmetry_steps_once_where_reflections_meet() {
        let mut d = doc(3, 3, 1);
        let all: Vec<_> = (0..9).map(|i| (i % 3, i / 3, A)).collect();
        put(&mut d, &all);
        d.set_shade(&RAMP, false);
        let s = StrokeSettings { mirror_x: Some(3), mirror_y: Some(3), diagonal: Some(Diagonal { down: true, up: true, x: 3, y: 3 }), ..pen() };
        stroke(&mut d, s, &[(0, 0), (1, 1)]);
        let look: Vec<_> = (0..9).map(|i| d.pick(0, i % 3, i / 3)).collect();
        assert_eq!(look, [B, A, B, A, B, A, B, A, B]);
    }

    #[test]
    fn selection_and_tiling() {
        let mut d = doc(4, 1, 1);
        put(&mut d, &[(0, 0, A), (1, 0, A), (2, 0, A), (3, 0, A)]);
        d.set_shade(&RAMP, false);
        d.sprite.selection = Some(Mask::rect(1, 0, 1, 1));
        stroke(&mut d, pen(), &[(0, 0), (3, 0)]);
        assert_eq!(row(&d, 4), [A, B, A, A]);
        d.sprite.selection = None;
        // De un borde al otro, y otra vez por el mismo sitio.
        stroke(&mut d, StrokeSettings { tile_x: true, ..pen() }, &[(3, 0), (5, 0), (7, 0)]);
        assert_eq!(row(&d, 4), [B, C, B, B]);
    }

    #[test]
    fn shapes_and_drawn_brushes() {
        let mut d = doc(3, 1, 1);
        put(&mut d, &[(0, 0, A), (1, 0, B), (2, 0, OTHER)]);
        d.set_shade(&RAMP, false);
        // La forma se redibuja al arrastrar: sigue siendo un paso.
        stroke(&mut d, StrokeSettings { tool: Tool::Line, ..pen() }, &[(0, 0), (1, 0), (2, 0)]);
        assert_eq!(row(&d, 3), [B, C, OTHER]);
        // Un pincel con dibujo sombrea con su silueta, no con sus colores.
        let mut image = Image::new(3, 1);
        image.set(0, 0, OTHER);
        d.set_brush(BrushImage { image, sub: 1, pattern: false });
        stroke(&mut d, pen(), &[(1, 0)]);
        assert_eq!(row(&d, 3), [C, C, OTHER]);
    }

    #[test]
    fn clean_stroke_gives_the_corner_back() {
        let mut d = doc(2, 2, 1);
        put(&mut d, &[(0, 0, A), (1, 0, A), (1, 1, A)]);
        d.set_shade(&RAMP, false);
        stroke(&mut d, StrokeSettings { pixel_perfect: true, ..pen() }, &[(0, 0), (1, 0), (1, 1)]);
        assert_eq!([(0, 0), (1, 0), (1, 1)].map(|(x, y)| d.pick(0, x, y)), [B, A, B]);
    }

    #[test]
    fn gray_and_indexed() {
        let mut d = doc(2, 1, 1);
        put(&mut d, &[(0, 0, [85, 85, 85, 255]), (1, 0, OTHER)]);
        d.set_color_mode(ColorMode::Grayscale, false);
        // La rampa también pasa a gris.
        d.set_shade(&[[85, 85, 85, 255], [0, 255, 0, 255]], false);
        stroke(&mut d, pen(), &[(0, 0)]);
        assert_eq!(d.pick(0, 0, 0), [150, 150, 150, 255]);

        let mut d = doc(3, 1, 1);
        d.palette_load(&RAMP).unwrap();
        put(&mut d, &[(0, 0, A), (1, 0, B), (2, 0, C)]);
        d.set_color_mode(ColorMode::Indexed, false);
        // Un color que no está en la paleta es el más parecido de ella.
        d.set_shade(&[A, [62, 71, 141, 255], C], false);
        stroke(&mut d, pen(), &[(0, 0), (2, 0)]);
        assert_eq!(row(&d, 3), [B, C, C]);
    }
}
