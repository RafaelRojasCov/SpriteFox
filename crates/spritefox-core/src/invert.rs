//! Invertir los colores de lo seleccionado.

use crate::color_mode::nearest;
use crate::document::{Document, Error};
use crate::history::{diff_tiles, Entry, Op};
use crate::model::*;

/// El color contrario, con el mismo alfa. En indexado, el más parecido de la paleta.
fn inverted(mode: ColorMode, palette: &[Rgba], c: Rgba) -> Rgba {
    let opposite = [255 - c[0], 255 - c[1], 255 - c[2], c[3]];
    match mode {
        // Un gris sigue siendo gris.
        ColorMode::Rgba | ColorMode::Grayscale => opposite,
        // Se busca como opaco: un color translúcido no se vuelve transparente.
        ColorMode::Indexed => nearest(palette, [opposite[0], opposite[1], opposite[2], 255]),
    }
}

impl Document {
    /// Invierte los colores de lo seleccionado (o del cel entero) en las capas
    /// de `layers` en las que se puede dibujar, en todos los frames de `span`.
    /// Lo transparente no cambia. False si no había nada.
    pub fn invert_colors(&mut self, layers: &[LayerId], span: (FrameIdx, FrameIdx)) -> Result<bool, Error> {
        let floated = self.floating().is_some();
        self.float_drop();
        let sel = self.sprite.selection.clone();
        if floated && sel.is_none() {
            // Lo que flotaba quedó fuera del lienzo: no es lo mismo que no tener selección.
            return Ok(false);
        }
        let layers = self.editable(layers)?;
        // Con los cels enteros, también lo que se sale del lienzo.
        self.window_close();
        // `cels_in` da una sola vez la imagen que comparten los vinculados: dos veces se anularía.
        let cels: Vec<Cel> = self.cels_in(&layers, span.0, span).iter().map(|at| self.sprite.s.cels[at]).collect();
        let (mode, palette) = (self.sprite.color_mode, self.sprite.s.palette.clone());
        let mut ops = Vec::new();
        for c in cels {
            let Some(img) = self.sprite.images.get_mut(&c.image) else { continue };
            let before = img.clone();
            let w = img.width as usize;
            for (i, px) in img.data.chunks_exact_mut(4).enumerate() {
                let (x, y) = (c.x + (i % w) as i32, c.y + (i / w) as i32);
                if px[3] > 0 && sel.as_ref().is_none_or(|m| m.contains(x, y)) {
                    px.copy_from_slice(&inverted(mode, &palette, [px[0], px[1], px[2], px[3]]));
                }
            }
            let tiles = diff_tiles(&before, img);
            if !tiles.is_empty() {
                ops.push(Op::Pixels { image: c.image, tiles });
            }
        }
        let any = !ops.is_empty();
        if any {
            self.history.push(Entry { label: "invertir colores".into(), ops });
            self.changed();
        }
        Ok(any)
    }
}

#[cfg(test)]
mod tests {
    use crate::document::{Background, BrushUnit, Document, LayerProps, StrokeSettings};
    use crate::model::{ColorMode, LayerKind, Rgba, SelectMode};

    const A: Rgba = [10, 200, 255, 255];
    const NOT_A: Rgba = [245, 55, 0, 255];
    const NONE: Rgba = [0; 4];

    fn doc(mode: ColorMode) -> (Document, u32) {
        let d = Document::new(8, 8, mode, Background::Transparent, 1, 7).unwrap();
        let l = d.sprite.s.layers[0].id;
        (d, l)
    }

    fn dot(d: &mut Document, l: u32, f: u32, x: i32, color: Rgba) {
        d.stroke_begin(l, f, StrokeSettings { color, ..Default::default() }, x, 0).unwrap();
        d.stroke_end();
    }

    /// El color de (x, 0) en el cel, tal como está guardado.
    fn at(d: &Document, l: u32, f: u32, x: i32) -> Rgba {
        let c = d.sprite.s.cels[&(l, f)];
        d.sprite.images[&c.image].get(x - c.x, -c.y).unwrap_or(NONE)
    }

    #[test]
    fn only_what_is_selected_and_it_stays_selected() {
        let (mut d, l) = doc(ColorMode::Rgba);
        dot(&mut d, l, 0, 0, A);
        dot(&mut d, l, 0, 2, A);
        d.select_rect(0, 0, 2, 1, SelectMode::Replace);
        let sel = d.selection().cloned();
        assert!(d.invert_colors(&[l], (0, 0)).unwrap());
        assert_eq!([at(&d, l, 0, 0), at(&d, l, 0, 1), at(&d, l, 0, 2)], [NOT_A, NONE, A]);
        assert_eq!(d.selection().cloned(), sel);
        assert_eq!(d.undo().as_deref(), Some("invertir colores"));
        assert_eq!(at(&d, l, 0, 0), A);
        // Dos veces, como estaba.
        d.invert_colors(&[l], (0, 0)).unwrap();
        d.invert_colors(&[l], (0, 0)).unwrap();
        assert_eq!(at(&d, l, 0, 0), A);
    }

    #[test]
    fn without_a_selection_the_whole_cel_with_its_alpha() {
        let (mut d, l) = doc(ColorMode::Rgba);
        dot(&mut d, l, 0, 3, [10, 200, 255, 90]);
        let image = d.sprite.s.cels[&(l, 0)].image;
        // Transparente con color guardado debajo: no se toca.
        d.sprite.images.get_mut(&image).unwrap().set(5, 0, [9, 9, 9, 0]);
        assert!(d.invert_colors(&[l], (0, 0)).unwrap());
        assert_eq!((at(&d, l, 0, 3), at(&d, l, 0, 5)), ([245, 55, 0, 90], [9, 9, 9, 0]));
    }

    #[test]
    fn also_what_is_off_the_canvas() {
        let (mut d, l) = doc(ColorMode::Rgba);
        dot(&mut d, l, 0, 0, A);
        dot(&mut d, l, 0, 7, A);
        let shift = |d: &mut Document, dx: i32| {
            d.move_begin(&[l], 0, BrushUnit::Pixel, 0, 0).unwrap();
            d.stroke_move(&[(dx, 0)]);
            d.stroke_end();
        };
        shift(&mut d, -4);
        dot(&mut d, l, 0, 5, A); // ahora el cel es mayor que el lienzo
        assert!(d.invert_colors(&[l], (0, 0)).unwrap());
        d.undo();
        assert_eq!(d.pick(0, 3, 0), A);
        d.redo();
        shift(&mut d, 4);
        assert_eq!([d.pick(0, 0, 0), d.pick(0, 7, 0)], [NOT_A, NOT_A]);
        d.sprite.validate().unwrap();
        // Con selección, en su sitio aunque el cel esté desplazado.
        shift(&mut d, -4);
        d.select_rect(3, 0, 1, 1, SelectMode::Replace);
        assert!(d.invert_colors(&[l], (0, 0)).unwrap());
        assert_eq!((d.pick(0, 3, 0), d.pick(0, 5, 0)), (A, NOT_A));
    }

    #[test]
    fn linked_cels_once_and_every_frame() {
        let (mut d, l) = doc(ColorMode::Rgba);
        dot(&mut d, l, 0, 0, A);
        d.frame_add(0, true);
        d.frame_add(1, true);
        d.cel_link(l, 0, 1).unwrap();
        let n = d.history.undo.len();
        assert!(d.invert_colors(&[l], (0, 2)).unwrap());
        assert_eq!([0, 1, 2].map(|f| at(&d, l, f, 0)), [NOT_A; 3]);
        assert_eq!(d.history.undo.len(), n + 1);
        d.undo();
        // Solo los frames elegidos.
        assert!(d.invert_colors(&[l], (2, 2)).unwrap());
        assert_eq!([0, 1, 2].map(|f| at(&d, l, f, 0)), [A, A, NOT_A]);
    }

    #[test]
    fn every_chosen_layer_but_not_the_locked_ones() {
        let (mut d, a) = doc(ColorMode::Rgba);
        dot(&mut d, a, 0, 0, A);
        let b = d.layer_add(Some(a), false);
        dot(&mut d, b, 0, 1, A);
        d.layer_set(a, LayerProps { locked: Some(true), ..Default::default() }).unwrap();
        assert!(d.invert_colors(&[a, b], (0, 0)).unwrap());
        assert_eq!((at(&d, a, 0, 0), at(&d, b, 0, 1)), (A, NOT_A));
        assert!(d.invert_colors(&[a], (0, 0)).is_err(), "bloqueada");
        assert_eq!(at(&d, a, 0, 0), A);
    }

    #[test]
    fn grays_stay_gray_and_indexed_stays_in_the_palette() {
        let (mut d, l) = doc(ColorMode::Grayscale);
        dot(&mut d, l, 0, 0, [40, 40, 40, 255]);
        d.invert_colors(&[l], (0, 0)).unwrap();
        assert_eq!(at(&d, l, 0, 0), [215, 215, 215, 255]);

        let (mut d, l) = doc(ColorMode::Indexed);
        d.set_palette(&[[0, 0, 0, 255], [250, 250, 240, 255], [200, 10, 10, 60]]).unwrap();
        dot(&mut d, l, 0, 0, [0, 0, 0, 255]);
        dot(&mut d, l, 0, 1, [250, 250, 240, 255]);
        assert!(d.invert_colors(&[l], (0, 0)).unwrap());
        assert_eq!((at(&d, l, 0, 0), at(&d, l, 0, 1)), ([250, 250, 240, 255], [0, 0, 0, 255]));
        // Con un solo color no hay otro al que cambiar.
        let (mut d, l) = doc(ColorMode::Indexed);
        d.set_palette(&[[0, 0, 0, 255]]).unwrap();
        dot(&mut d, l, 0, 0, [0, 0, 0, 255]);
        assert!(!d.invert_colors(&[l], (0, 0)).unwrap());
        assert_eq!(at(&d, l, 0, 0), [0, 0, 0, 255]);
    }

    #[test]
    fn nothing_there_changes_nothing() {
        let (mut d, l) = doc(ColorMode::Rgba);
        let n = d.history.undo.len();
        assert!(!d.invert_colors(&[l], (0, 0)).unwrap());
        assert_eq!(d.history.undo.len(), n);
        dot(&mut d, l, 0, 0, A);
        d.select_rect(4, 4, 2, 2, SelectMode::Replace);
        let n = d.history.undo.len();
        assert!(!d.invert_colors(&[l], (0, 0)).unwrap());
        assert_eq!(d.history.undo.len(), n);
    }

    #[test]
    fn what_floats_is_dropped_where_it_is() {
        let (mut d, l) = doc(ColorMode::Rgba);
        dot(&mut d, l, 0, 0, A);
        dot(&mut d, l, 0, 5, A);
        let float = |d: &mut Document, dx: i32| {
            d.select_rect(0, 0, 1, 1, SelectMode::Replace);
            d.float_begin(&[l], 0, false).unwrap();
            let t = d.floating().unwrap();
            d.float_set(crate::Transform { x: t.x + dx, px: t.px + dx as f32, ..t }).unwrap();
        };
        float(&mut d, 3);
        assert!(d.invert_colors(&[l], (0, 0)).unwrap());
        assert_eq!([0, 3, 5].map(|x| at(&d, l, 0, x)), [NONE, NOT_A, A]);
        d.undo();
        d.undo();
        // Fuera del lienzo no hay nada que invertir, y lo demás se queda.
        float(&mut d, 40);
        assert!(!d.invert_colors(&[l], (0, 0)).unwrap());
        assert_eq!(at(&d, l, 0, 5), A);
    }

    #[test]
    fn reference_images_are_not_touched() {
        let (mut d, l) = doc(ColorMode::Rgba);
        dot(&mut d, l, 0, 0, A);
        let i = d.sprite.layer_index(l).unwrap();
        d.sprite.s.layers[i].kind = LayerKind::Reference;
        assert!(d.invert_colors(&[l], (0, 0)).is_err());
        assert_eq!(at(&d, l, 0, 0), A);
    }
}
