//! Centrar en el lienzo lo seleccionado o todo el dibujo.

use crate::document::{Document, Error, Rect};
use crate::history::{Entry, Op};
use crate::model::*;

/// Caja que encierra los puntos, o None si no hay ninguno.
fn bounds(points: impl Iterator<Item = (i32, i32)>) -> Option<Rect> {
    let (mut x0, mut y0, mut x1, mut y1) = (i32::MAX, i32::MAX, i32::MIN, i32::MIN);
    for (x, y) in points {
        x0 = x0.min(x);
        y0 = y0.min(y);
        x1 = x1.max(x);
        y1 = y1.max(y);
    }
    (x0 <= x1).then(|| Rect { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 })
}

impl Document {
    /// Caja de lo pintado en esas capas (las que se pueden tocar) entre los frames `span`.
    pub fn content_rect(&self, layers: &[LayerId], span: (FrameIdx, FrameIdx)) -> Option<Rect> {
        let layers = self.editable(layers).ok()?;
        bounds(self.cels_in(&layers, span.0, span).into_iter().flat_map(|at| {
            let c = &self.sprite.s.cels[&at];
            let img = &self.sprite.images[&c.image];
            let opaque = img.data.chunks_exact(4).enumerate().filter(|(_, p)| p[3] > 0);
            opaque.map(move |(i, _)| (c.x + i as i32 % img.width as i32, c.y + i as i32 / img.width as i32))
        }))
    }

    /// Centra en el lienzo lo que se ve: si hay selección, lo seleccionado en
    /// `layers`; si no, todo el dibujo, en todas las capas y frames a la vez
    /// (así la animación no se descoloca). El fondo no se mueve. Se alinea a
    /// `unit` píxeles finos. False si ya estaba centrado o no hay nada.
    pub fn center(&mut self, layers: &[LayerId], frame: FrameIdx, horizontal: bool, vertical: bool, unit: i32) -> Result<bool, Error> {
        self.center_in(layers, frame, (frame, frame), horizontal, vertical, unit)
    }

    /// Como `center`; lo seleccionado, en todos los frames de `span`.
    pub fn center_in(&mut self, layers: &[LayerId], frame: FrameIdx, span: (FrameIdx, FrameIdx), horizontal: bool, vertical: bool, unit: i32) -> Result<bool, Error> {
        self.float_drop();
        let (cw, ch) = (self.sprite.width as i32, self.sprite.height as i32);
        let unit = unit.max(1);
        let shift = |space: i32, at: i32, size: i32, on: bool| if on { (space - size - 2 * at).div_euclid(2 * unit) * unit } else { 0 };
        if let Some(sel) = self.sprite.selection.clone() {
            let layers = self.editable(layers)?;
            let opaque = self.cels_in(&layers, frame, span).into_iter().flat_map(|at| {
                let c = &self.sprite.s.cels[&at];
                let (img, sel) = (&self.sprite.images[&c.image], &sel);
                (sel.y..sel.y + sel.h as i32)
                    .flat_map(move |y| (sel.x..sel.x + sel.w as i32).map(move |x| (x, y)))
                    .filter(move |&(x, y)| sel.contains(x, y) && img.get(x - c.x, y - c.y).is_some_and(|p| p[3] > 0))
            });
            let Some(b) = bounds(opaque) else { return Ok(false) };
            let (dx, dy) = (shift(cw, b.x, b.w, horizontal), shift(ch, b.y, b.h, vertical));
            if (dx, dy) == (0, 0) {
                return Ok(false);
            }
            self.float_begin_in(&layers, frame, span, false)?;
            let t = self.floating().unwrap();
            self.float_set(crate::selection::Transform { x: t.x + dx, y: t.y + dy, px: t.px + dx as f32, py: t.py + dy as f32, ..t })?;
            self.float_label("centrar selección");
            self.float_drop();
            return Ok(true);
        }
        let mut buf = Vec::new();
        let mut seen = Vec::new();
        for f in 0..self.sprite.s.frames.len() as u32 {
            crate::render::composite_with(&self.sprite, f, &mut buf, |l| !l.is_background);
            let opaque = buf.chunks_exact(4).enumerate().filter(|(_, p)| p[3] > 0).map(|(i, _)| (i as i32 % cw, i as i32 / cw));
            if let Some(b) = bounds(opaque) {
                seen.extend([(b.x, b.y), (b.x + b.w - 1, b.y + b.h - 1)]);
            }
        }
        let Some(b) = bounds(seen.into_iter()) else { return Ok(false) };
        let (dx, dy) = (shift(cw, b.x, b.w, horizontal), shift(ch, b.y, b.h, vertical));
        if (dx, dy) == (0, 0) {
            return Ok(false);
        }
        let before = Box::new(self.sprite.s.clone());
        let fixed: Vec<LayerId> = self.sprite.s.layers.iter().filter(|l| l.is_background).map(|l| l.id).collect();
        let mut images: Vec<(ImageId, (i32, i32))> = self.sprite.s.cels.iter().filter(|(k, _)| !fixed.contains(&k.0)).map(|(_, c)| (c.image, (c.x, c.y))).collect();
        images.sort();
        images.dedup();
        let mut ops = Vec::new();
        for (image, (x, y)) in images {
            let (img, at) = crate::cels::reframe(&self.sprite.images[&image], (x + dx, y + dy), self.sprite.width, self.sprite.height);
            let id = self.ids.next_id();
            self.sprite.images.insert(id, img.clone());
            for c in self.sprite.s.cels.values_mut().filter(|c| c.image == image) {
                *c = Cel { image: id, x: at.0, y: at.1, ..*c };
            }
            ops.push(Op::AddImage { id, image: img });
        }
        ops.push(Op::Structure { before, after: Box::new(self.sprite.s.clone()) });
        self.history.push(Entry { label: "centrar en el lienzo".into(), ops });
        self.changed();
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use crate::document::{Background, BrushShape, BrushUnit, Document, StrokeSettings, Tool};
    use crate::model::{ColorMode, SelectMode};

    const RED: [u8; 4] = [255, 0, 0, 255];
    const WHITE: [u8; 4] = [255; 4];
    const NONE: [u8; 4] = [0; 4];

    fn doc(bg: Background) -> Document {
        Document::new(8, 8, ColorMode::Rgba, bg, 1, 7).unwrap()
    }
    fn dot(d: &mut Document, l: u32, f: u32, x: i32, y: i32) {
        let s = StrokeSettings { tool: Tool::Pencil, color: RED, size: 1, shape: BrushShape::Square, unit: BrushUnit::Pixel, ..Default::default() };
        d.stroke_begin(l, f, s, x, y).unwrap();
        d.stroke_end();
    }

    #[test]
    fn centers_every_layer_and_frame_together_but_not_the_background() {
        let mut d = doc(Background::White);
        let bg = d.sprite.s.layers[0].id;
        let l = d.layer_add(Some(bg), false);
        dot(&mut d, l, 0, 0, 0);
        let f = d.frame_add(0, false);
        dot(&mut d, l, f, 1, 1);
        // El conjunto ocupa (0, 0)–(1, 1): en el centro, (3, 3)–(4, 4).
        assert!(d.center(&[l], 0, true, true, 1).unwrap());
        assert_eq!((d.pick(0, 3, 3), d.pick(f, 4, 4), d.pick(0, 0, 0)), (RED, RED, WHITE));
        assert!(!d.center(&[l], 0, true, true, 1).unwrap(), "ya está centrado");
        d.undo();
        assert_eq!((d.pick(0, 0, 0), d.pick(f, 1, 1)), (RED, RED));
    }

    #[test]
    fn centers_the_selection_on_one_axis() {
        let mut d = doc(Background::Transparent);
        let l = d.sprite.s.layers[0].id;
        dot(&mut d, l, 0, 0, 0);
        dot(&mut d, l, 0, 1, 0);
        dot(&mut d, l, 0, 0, 7);
        d.select_rect(0, 0, 4, 2, SelectMode::Replace);
        let n = d.history.undo.len();
        assert!(d.center(&[l], 0, true, false, 1).unwrap());
        assert_eq!((d.pick(0, 3, 0), d.pick(0, 4, 0), d.pick(0, 0, 0), d.pick(0, 0, 7)), (RED, RED, NONE, RED));
        assert_eq!(d.history.undo.len(), n + 1);
        d.select_rect(6, 4, 2, 2, SelectMode::Replace);
        assert!(!d.center(&[l], 0, true, true, 1).unwrap(), "ahí no hay nada");
    }

    #[test]
    fn with_subpixels_it_stays_on_whole_pixels() {
        let mut d = Document::new(4, 4, ColorMode::Rgba, Background::Transparent, 2, 7).unwrap();
        let l = d.sprite.s.layers[0].id;
        dot(&mut d, l, 0, 0, 0); // un píxel: (0, 0)–(1, 1) fino
        assert!(d.center(&[l], 0, true, true, 2).unwrap());
        assert_eq!((d.pick(0, 2, 2), d.pick(0, 3, 3), d.pick(0, 1, 1)), (RED, RED, NONE));
        assert!(!d.center(&[l], 0, true, true, 2).unwrap());
    }
}
