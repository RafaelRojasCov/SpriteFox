//! Presión del lápiz de una tableta: cuánto pinta cada toque, entre un mínimo
//! (sin apretar) y el tamaño y la opacidad elegidos (apretando del todo).

use crate::document::StrokeSettings;
use serde::{Deserialize, Serialize};

/// Con qué presión empieza el trazo y qué cambia con ella.
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct Pen {
    /// De 0 a 1.
    pub pressure: f32,
    /// Tamaño del pincel con la presión a cero; `None`: no cambia.
    #[serde(default)]
    pub size: Option<u32>,
    /// Opacidad (0–255) con la presión a cero; `None`: no cambia.
    #[serde(default)]
    pub opacity: Option<u8>,
}

/// La presión durante un trazo.
pub(crate) struct Live {
    pen: Pen,
    width: usize,
    /// La mayor opacidad que ha llegado a cada píxel fino: repasar flojo no
    /// aclara lo que se pintó fuerte. Vacío si la opacidad no cambia.
    cover: Vec<u8>,
}

impl Live {
    pub fn new(mut pen: Pen, (w, h): (u32, u32)) -> Self {
        pen.pressure = unit(pen.pressure);
        let cover = if pen.opacity.is_some() { vec![0; (w * h) as usize] } else { vec![] };
        Live { pen, width: w as usize, cover }
    }

    pub fn pressure(&self) -> f32 {
        self.pen.pressure
    }

    pub fn press(&mut self, p: f32) {
        self.pen.pressure = unit(p);
    }

    fn between(&self, min: u32, max: u32) -> u32 {
        let min = min.clamp(1, max.max(1));
        min + ((max.max(1) - min) as f32 * self.pen.pressure).round() as u32
    }

    /// Los ajustes del trazo con la presión de ahora.
    pub fn apply(&self, mut s: StrokeSettings) -> StrokeSettings {
        if let Some(min) = self.pen.size {
            s.size = self.between(min, s.size);
        }
        if let Some(min) = self.pen.opacity {
            s.color[3] = self.fade(s.color[3], s.opacity);
            s.opacity = self.between(min as u32, s.opacity as u32) as u8;
        }
        s
    }

    /// Un alfa que ya cuenta con la opacidad elegida (`top`), con la presión de ahora.
    pub fn fade(&self, a: u8, top: u8) -> u8 {
        let (Some(min), true) = (self.pen.opacity, a > 0 && top > 0) else { return a };
        let now = self.between(min as u32, top as u32);
        ((a as u32 * now + top as u32 / 2) / top as u32).max(1) as u8
    }

    /// ¿Pinta este píxel con esa opacidad? No, si el trazo ya lo pintó con más.
    pub fn covers(&mut self, x: i32, y: i32, opacity: u8) -> bool {
        let Some(c) = self.cover.get_mut(y as usize * self.width + x as usize) else { return true };
        let more = opacity >= *c;
        *c = opacity.max(*c);
        more
    }

    /// El trazo limpio ha devuelto este píxel a como estaba.
    pub fn uncover(&mut self, x: i32, y: i32) {
        if let Some(c) = self.cover.get_mut(y as usize * self.width + x as usize) {
            *c = 0;
        }
    }
}

fn unit(p: f32) -> f32 {
    if p.is_finite() { p.clamp(0.0, 1.0) } else { 1.0 }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::{Background, BrushImage, BrushUnit, Document, Tool};
    use crate::model::*;

    const RED: Rgba = [255, 0, 0, 255];

    fn doc(w: u32, h: u32, sub: u8) -> Document {
        Document::new(w, h, ColorMode::Rgba, Background::Transparent, sub, 1).unwrap()
    }
    fn layer(d: &Document) -> LayerId {
        d.sprite.s.layers.last().unwrap().id
    }
    fn at(d: &Document, x: u32, y: u32) -> Rgba {
        let mut buf = Vec::new();
        d.render(0, &mut buf);
        let i = ((y * d.sprite.width + x) * 4) as usize;
        [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]]
    }
    /// Cuántos píxeles hay pintados en cada columna.
    fn columns(d: &Document) -> Vec<usize> {
        (0..d.sprite.width).map(|x| (0..d.sprite.height).filter(|&y| at(d, x, y)[3] > 0).count()).collect()
    }
    fn thick(size: u32) -> StrokeSettings {
        StrokeSettings { color: RED, size, pen: Some(Pen { pressure: 0.0, size: Some(1), opacity: None }), ..Default::default() }
    }
    fn soft() -> StrokeSettings {
        StrokeSettings { color: RED, pen: Some(Pen { pressure: 0.0, size: None, opacity: Some(51) }), ..Default::default() }
    }
    fn go(d: &mut Document, s: StrokeSettings, pts: &[(i32, i32, f32)]) {
        let l = layer(d);
        let mut s = s;
        if let Some(p) = &mut s.pen {
            p.pressure = pts[0].2;
        }
        d.stroke_begin(l, 0, s, pts[0].0, pts[0].1).unwrap();
        d.stroke_move_pen(&pts[1..]);
        d.stroke_end();
    }

    #[test]
    fn size_grows_along_the_stroke_and_undoes_at_once() {
        let mut d = doc(16, 9, 1);
        go(&mut d, thick(5), &[(1, 4, 0.0), (13, 4, 1.0)]);
        let c = columns(&d);
        assert_eq!(c[1], 1, "sin apretar, el mínimo");
        assert_eq!(c[13], 5, "apretando del todo, el elegido");
        assert!(c[1..14].windows(2).all(|w| w[0] <= w[1]), "crece poco a poco: {c:?}");
        assert!(c.contains(&3), "pasa por los tamaños de en medio: {c:?}");
        assert!(d.undo().is_some());
        assert_eq!(columns(&d), vec![0; 16]);
        assert!(d.undo().is_none(), "era un solo paso");
    }

    #[test]
    fn full_pressure_paints_like_no_pressure_at_all() {
        for tool in [Tool::Pencil, Tool::Eraser] {
            let base = StrokeSettings { tool, color: [255, 0, 0, 200], size: 4, opacity: 100, ..Default::default() };
            let paint = |pen| {
                let mut d = doc(16, 8, 1);
                let l = layer(&d);
                d.fill(l, 0, 0, 0, [0, 0, 255, 255], true, 0).unwrap();
                go(&mut d, StrokeSettings { pen, ..base }, &[(2, 3, 1.0), (12, 5, 1.0)]);
                (0..16 * 8).map(|i| at(&d, i % 16, i / 16)).collect::<Vec<_>>()
            };
            assert_eq!(paint(None), paint(Some(Pen { pressure: 1.0, size: Some(1), opacity: Some(10) })));
        }
    }

    #[test]
    fn pressing_harder_without_moving_grows_the_dab() {
        let mut d = doc(9, 9, 1);
        go(&mut d, thick(5), &[(4, 4, 0.0), (4, 4, 0.5), (4, 4, 1.0), (4, 4, 0.1)]);
        assert_eq!(columns(&d), [0, 0, 5, 5, 5, 5, 5, 0, 0], "y aflojar no lo encoge");
    }

    #[test]
    fn opacity_follows_pressure_and_never_lightens() {
        let mut d = doc(11, 1, 1);
        go(&mut d, soft(), &[(0, 0, 0.0), (10, 0, 1.0), (0, 0, 0.0)]);
        assert_eq!(at(&d, 0, 0), [255, 0, 0, 51]);
        assert_eq!(at(&d, 5, 0), [255, 0, 0, 153]);
        assert_eq!(at(&d, 10, 0), RED);
        // Volver flojo por donde se pasó fuerte no aclara.
        let mut d = doc(3, 1, 1);
        go(&mut d, soft(), &[(0, 0, 1.0), (2, 0, 1.0), (0, 0, 0.0)]);
        assert_eq!((0..3).map(|x| at(&d, x, 0)[3]).collect::<Vec<_>>(), [255, 255, 255]);
        // Y con la opacidad elegida a la mitad, es el máximo.
        let mut d = doc(1, 1, 1);
        go(&mut d, StrokeSettings { opacity: 128, ..soft() }, &[(0, 0, 1.0)]);
        assert_eq!(at(&d, 0, 0)[3], 128);
    }

    #[test]
    fn the_eraser_also_listens() {
        let mut d = doc(2, 1, 1);
        let l = layer(&d);
        d.fill(l, 0, 0, 0, RED, true, 0).unwrap();
        go(&mut d, StrokeSettings { tool: Tool::Eraser, ..soft() }, &[(0, 0, 0.0)]);
        assert_eq!(at(&d, 0, 0)[3], 204);
        go(&mut d, StrokeSettings { tool: Tool::Eraser, ..soft() }, &[(1, 0, 1.0)]);
        assert_eq!(at(&d, 1, 0), [0; 4]);
    }

    #[test]
    fn symmetry_selection_tiles_and_subpixels() {
        let mut d = doc(16, 5, 1);
        go(&mut d, StrokeSettings { mirror_x: Some(16), ..thick(3) }, &[(1, 2, 0.0), (6, 2, 1.0)]);
        let c = columns(&d);
        assert!(c.iter().eq(c.iter().rev()), "{c:?}");
        assert_eq!((c[1], c[6]), (1, 3));

        let mut d = doc(8, 5, 1);
        d.select_rect(0, 2, 8, 1, SelectMode::Replace);
        go(&mut d, thick(5), &[(1, 2, 1.0), (6, 2, 1.0)]);
        assert!(columns(&d).iter().all(|&n| n <= 1), "no se sale de la selección");

        let mut d = doc(4, 4, 1);
        go(&mut d, StrokeSettings { tile_x: true, tile_y: true, ..thick(3) }, &[(4, 4, 1.0)]);
        assert_eq!(columns(&d), [3, 3, 0, 3], "en el mosaico, por los dos lados");
        go(&mut d, StrokeSettings { tile_x: true, ..soft() }, &[(6, 2, 0.0)]);
        assert_eq!(at(&d, 2, 2)[3], 51);

        let mut d = doc(4, 4, 4);
        go(&mut d, StrokeSettings { unit: BrushUnit::Subpixel, ..thick(3) }, &[(8, 8, 0.0)]);
        assert_eq!(columns(&d).iter().sum::<usize>(), 1, "un sub-píxel");
        let mut d = doc(4, 4, 4);
        go(&mut d, thick(3), &[(8, 8, 0.0)]);
        assert_eq!(columns(&d).iter().sum::<usize>(), 16, "un píxel entero");
    }

    #[test]
    fn a_neat_stroke_takes_its_corners_back() {
        let mut d = doc(3, 3, 1);
        go(&mut d, StrokeSettings { pixel_perfect: true, ..soft() }, &[(0, 0, 1.0), (1, 0, 1.0), (1, 1, 1.0), (1, 0, 0.0)]);
        // La esquina se quitó y se volvió a pintar, floja.
        assert_eq!(at(&d, 1, 0)[3], 51);
    }

    #[test]
    fn a_drawn_brush_keeps_its_size() {
        let mut d = doc(6, 2, 1);
        d.set_brush(BrushImage { image: Image { width: 2, height: 1, data: [RED, [0, 0, 255, 255]].concat() }, sub: 1, pattern: false });
        let pen = Some(Pen { pressure: 0.0, size: Some(1), opacity: Some(51) });
        go(&mut d, StrokeSettings { size: 5, pen, ..Default::default() }, &[(2, 0, 0.0)]);
        assert_eq!(columns(&d), [0, 0, 1, 1, 0, 0]);
        assert_eq!(at(&d, 3, 0), [0, 0, 255, 51]);
    }

    #[test]
    fn indexed_sprites_have_no_half_tones() {
        let mut d = doc(2, 1, 1);
        d.set_palette(&[RED]).unwrap();
        d.set_color_mode(ColorMode::Indexed, false);
        go(&mut d, soft(), &[(0, 0, 0.0)]);
        assert_eq!(at(&d, 0, 0), RED, "se pinta, pero opaco");
    }

    #[test]
    fn other_tools_and_odd_numbers() {
        // Las formas no miran la presión.
        let mut d = doc(5, 5, 1);
        go(&mut d, StrokeSettings { tool: Tool::Line, ..soft() }, &[(0, 0, 0.0), (4, 0, 0.2)]);
        assert_eq!(at(&d, 2, 0), RED);
        // Un mínimo mayor que el elegido no pasa de él, y lo que no es un número es «del todo».
        let mut d = doc(9, 9, 1);
        let pen = Some(Pen { pressure: f32::NAN, size: Some(60), opacity: Some(255) });
        go(&mut d, StrokeSettings { size: 3, pen, ..thick(3) }, &[(4, 4, f32::NAN), (4, 4, 7.0)]);
        assert_eq!(columns(&d).iter().sum::<usize>(), 9);
        // Sin trazo, nada.
        d.stroke_move_pen(&[(1, 1, 1.0)]);
    }
}
