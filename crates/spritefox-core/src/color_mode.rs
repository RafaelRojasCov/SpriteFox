//! Modos de color. Los píxeles se guardan siempre en RGBA; el modo dice qué
//! colores pueden entrar:
//!
//! - **RGBA**: cualquiera.
//! - **Escala de grises**: solo grises (r = g = b), con su alfa. Un color se
//!   convierte a su luminancia al pintarlo.
//! - **Indexado**: solo los colores de la paleta, o transparente. Un color se
//!   cambia por el más parecido de la paleta, sin mezclas de alfa. Cambiar una
//!   entrada de la paleta recolorea los píxeles que la usan, y quitarla los
//!   pasa al color más parecido de los que quedan.

use crate::document::Document;
use crate::history::{diff_tiles, Entry, Op};
use crate::model::*;

/// Luminancia (pesos de Rec. 601) como gris, con el mismo alfa.
pub fn to_gray(c: Rgba) -> Rgba {
    let y = ((c[0] as u32 * 299 + c[1] as u32 * 587 + c[2] as u32 * 114 + 500) / 1000) as u8;
    [y, y, y, c[3]]
}

/// La entrada de la paleta más parecida (distancia RGB), o transparente si
/// el color lo es en más de la mitad. Sin paleta, el color tal cual.
pub fn nearest(palette: &[Rgba], c: Rgba) -> Rgba {
    if c[3] < 128 {
        return TRANSPARENT;
    }
    let d = |p: &Rgba| (0..3).map(|i| (p[i] as i32 - c[i] as i32).pow(2)).sum::<i32>();
    palette.iter().filter(|p| p[3] > 0).min_by_key(|p| d(p)).copied().unwrap_or([c[0], c[1], c[2], 255])
}

/// 16 grises de negro a blanco: la paleta de un sprite nuevo en escala de grises.
pub fn gray_palette() -> Vec<Rgba> {
    (0..16u8).map(|i| [i * 17, i * 17, i * 17, 255]).collect()
}

/// Un color pasado al modo de `sp`.
pub fn conform(sp: &Sprite, c: Rgba) -> Rgba {
    match sp.color_mode {
        ColorMode::Rgba => c,
        ColorMode::Grayscale => to_gray(c),
        ColorMode::Indexed => nearest(&sp.s.palette, c),
    }
}

/// Una imagen entera pasada al modo de `sp` (para lo que llega de fuera, como pegar).
pub fn conform_image(sp: &Sprite, img: &mut Image) {
    if sp.color_mode == ColorMode::Rgba {
        return;
    }
    for px in img.data.chunks_exact_mut(4) {
        if px[3] != 0 {
            let c = conform(sp, [px[0], px[1], px[2], px[3]]);
            px.copy_from_slice(&c);
        }
    }
}

/// Matriz de Bayer 4×4 para el tramado ordenado.
const BAYER: [[i32; 4]; 4] = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];

/// Pasa una imagen a `mode`. Con `dither` (solo a indexado), cada píxel se
/// desplaza un poco según su sitio en la matriz de Bayer antes de buscar el
/// color de la paleta, y los degradados quedan tramados en lugar de en bandas.
pub fn convert_image(img: &mut Image, mode: ColorMode, palette: &[Rgba], dither: bool) {
    let w = img.width as usize;
    for (i, px) in img.data.chunks_exact_mut(4).enumerate() {
        if px[3] == 0 {
            continue;
        }
        let mut c = [px[0], px[1], px[2], px[3]];
        c = match mode {
            ColorMode::Rgba => c,
            ColorMode::Grayscale => to_gray(c),
            ColorMode::Indexed => {
                if dither {
                    let k = (BAYER[(i / w) % 4][(i % w) % 4] * 2 - 15) * 2;
                    for ch in c.iter_mut().take(3) {
                        *ch = (*ch as i32 + k).clamp(0, 255) as u8;
                    }
                }
                nearest(palette, c)
            }
        };
        px.copy_from_slice(&c);
    }
}

impl Document {
    /// Convierte el sprite a otro modo de color (S22), en un solo paso de
    /// deshacer. A escala de grises, los colores y la paleta pasan a su gris;
    /// a indexado, cada píxel toma el color más parecido de la paleta. Volver a
    /// RGBA no cambia ningún píxel.
    pub fn set_color_mode(&mut self, mode: ColorMode, dither: bool) {
        if mode == self.sprite.color_mode {
            return;
        }
        self.whole("modo de color", |sp| {
            sp.color_mode = mode;
            if mode == ColorMode::Grayscale {
                let mut seen = Vec::new();
                let mut secs = crate::palette_groups::sections(&sp.s);
                for (_, colors) in &mut secs {
                    colors.iter_mut().for_each(|c| *c = to_gray(*c));
                    colors.retain(|c| {
                        let new = !seen.contains(c);
                        seen.push(*c);
                        new
                    });
                }
                crate::palette_groups::set_sections(&mut sp.s, secs);
            }
            let palette = sp.s.palette.clone();
            let maps = crate::normal_layers::map_images(sp);
            for (id, img) in sp.images.iter_mut().filter(|(id, _)| !maps.contains(id)) {
                let _ = id;
                convert_image(img, mode, &palette, dither);
            }
        });
    }

    /// Cambia la paleta con `f` y, en modo indexado, recolorea los píxeles:
    /// cada color que estaba en la paleta y ya no está pasa a `remap` de él.
    /// Todo en un solo paso de deshacer.
    pub(crate) fn palette_change(&mut self, label: &str, f: impl FnOnce(&mut Structure), remap: impl Fn(Rgba, &[Rgba]) -> Rgba) {
        self.float_drop();
        let before = Box::new(self.sprite.s.clone());
        let old = self.sprite.s.palette.clone();
        f(&mut self.sprite.s);
        if self.sprite.color_mode == ColorMode::Grayscale {
            for c in self.sprite.s.palette.iter_mut() {
                *c = to_gray(*c);
            }
        }
        if self.sprite.s == *before {
            return;
        }
        let mut ops = vec![Op::Structure { before, after: Box::new(self.sprite.s.clone()) }];
        if self.sprite.color_mode == ColorMode::Indexed {
            let new = self.sprite.s.palette.clone();
            let gone: Vec<Rgba> = old.iter().copied().filter(|c| !new.contains(c)).collect();
            if !gone.is_empty() {
                let maps = crate::normal_layers::map_images(&self.sprite);
                let mut ids: Vec<ImageId> = self.sprite.images.keys().copied().filter(|id| !maps.contains(id)).collect();
                ids.sort();
                for id in ids {
                    let img = self.sprite.images.get_mut(&id).unwrap();
                    let prev = img.clone();
                    for px in img.data.chunks_exact_mut(4) {
                        let c = [px[0], px[1], px[2], px[3]];
                        if c[3] != 0 && gone.contains(&c) {
                            px.copy_from_slice(&remap(c, &new));
                        }
                    }
                    let tiles = diff_tiles(&prev, img);
                    if !tiles.is_empty() {
                        ops.push(Op::Pixels { image: id, tiles });
                    }
                }
            }
        }
        self.history.push(Entry { label: label.into(), ops });
        self.changed();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::{Background, BrushShape, BrushUnit, StrokeSettings, Tool};

    const RED: Rgba = [255, 0, 0, 255];

    fn doc(mode: ColorMode) -> Document {
        Document::new(4, 4, mode, Background::Transparent, 1, 5).unwrap()
    }
    fn dot(d: &mut Document, x: i32, y: i32, c: Rgba) {
        let l = d.sprite.s.layers[0].id;
        let s = StrokeSettings { tool: Tool::Pencil, color: c, size: 1, shape: BrushShape::Square, angle: 0, unit: BrushUnit::Pixel, pixel_perfect: false, filled: false, ..Default::default() };
        d.stroke_begin(l, 0, s, x, y).unwrap();
        d.stroke_end();
    }

    #[test]
    fn grayscale_paints_and_fills_in_gray() {
        let mut d = doc(ColorMode::Grayscale);
        assert_eq!(d.sprite.s.palette, gray_palette());
        dot(&mut d, 0, 0, RED);
        assert_eq!(d.pick(0, 0, 0), [76, 76, 76, 255]);
        let l = d.sprite.s.layers[0].id;
        d.fill(l, 0, 1, 1, [0, 0, 255, 128], true, 0).unwrap();
        assert_eq!(d.pick(0, 2, 2), [29, 29, 29, 128], "conserva el alfa");
        // Pegar algo de color lo pasa a gris.
        let img = Image::filled(1, 1, [0, 255, 0, 255]);
        d.paste(vec![(l, img)], 0, 1, 3, 3).unwrap();
        d.float_drop();
        assert_eq!(d.pick(0, 3, 3), [150, 150, 150, 255]);
        // Una entrada de paleta de color se guarda en gris.
        d.set_palette_entry(0, RED);
        assert_eq!(d.sprite.s.palette[0], [76, 76, 76, 255]);
    }

    #[test]
    fn indexed_keeps_pixels_on_the_palette() {
        let mut d = doc(ColorMode::Indexed);
        let pal = d.sprite.s.palette.clone();
        dot(&mut d, 0, 0, [250, 10, 10, 255]);
        let c = d.pick(0, 0, 0);
        assert!(pal.contains(&c), "{c:?} está en la paleta");
        // Medio transparente no mezcla: o color de la paleta o nada.
        dot(&mut d, 1, 0, [255, 255, 255, 200]);
        assert_eq!(d.pick(0, 1, 0), [255, 255, 255, 255]);
        dot(&mut d, 2, 0, [255, 255, 255, 60]);
        assert_eq!(d.pick(0, 2, 0), TRANSPARENT);
        let l = d.sprite.s.layers[0].id;
        d.fill(l, 0, 3, 3, [1, 2, 3, 255], true, 0).unwrap();
        assert_eq!(d.pick(0, 3, 3), [0, 0, 0, 255]);
    }

    #[test]
    fn indexed_palette_edits_recolor_pixels() {
        let mut d = doc(ColorMode::Indexed);
        let white = [255, 255, 255, 255];
        let i = d.sprite.s.palette.iter().position(|&c| c == white).unwrap();
        dot(&mut d, 0, 0, white);
        dot(&mut d, 1, 0, [0, 0, 0, 255]);
        d.set_palette_entry(i, RED);
        assert_eq!(d.pick(0, 0, 0), RED, "cambiar la entrada recolorea");
        assert_eq!(d.pick(0, 1, 0), [0, 0, 0, 255], "los demás no cambian");
        assert_eq!(d.undo().as_deref(), Some("color de la paleta"));
        assert_eq!((d.pick(0, 0, 0), d.sprite.s.palette[i]), (white, white));
        // Quitar la entrada: sus píxeles pasan a la más parecida que queda.
        d.palette_remove(i).unwrap();
        let c = d.pick(0, 0, 0);
        assert!(d.sprite.s.palette.contains(&c) && c != white, "{c:?}");
        d.undo();
        assert_eq!(d.pick(0, 0, 0), white);
        // Mover entradas no cambia ningún píxel.
        d.palette_place(0, 0, 5).unwrap();
        assert_eq!(d.pick(0, 0, 0), white);
    }

    #[test]
    fn convert_between_modes() {
        let mut d = doc(ColorMode::Rgba);
        dot(&mut d, 0, 0, RED);
        dot(&mut d, 1, 0, [250, 240, 10, 255]);
        d.set_color_mode(ColorMode::Grayscale, false);
        assert_eq!(d.sprite.color_mode, ColorMode::Grayscale);
        assert_eq!(d.pick(0, 0, 0), [76, 76, 76, 255]);
        assert!(d.sprite.s.palette.iter().all(|c| c[0] == c[1] && c[1] == c[2]));
        assert_eq!(d.undo().as_deref(), Some("modo de color"));
        assert_eq!((d.sprite.color_mode, d.pick(0, 0, 0)), (ColorMode::Rgba, RED));
        d.set_color_mode(ColorMode::Indexed, false);
        let pal = d.sprite.s.palette.clone();
        assert!(pal.contains(&d.pick(0, 1, 0)));
        // Con tramado, un área de un solo color intermedio usa más de un color.
        let mut e = doc(ColorMode::Rgba);
        let l = e.sprite.s.layers[0].id;
        e.fill(l, 0, 0, 0, [120, 60, 60, 255], true, 0).unwrap();
        e.set_color_mode(ColorMode::Indexed, true);
        let used: std::collections::HashSet<Rgba> = (0..4).flat_map(|y| (0..4).map(move |x| (x, y))).map(|(x, y)| e.pick(0, x, y)).collect();
        assert!(used.len() > 1, "{used:?}");
        assert!(used.iter().all(|c| e.sprite.s.palette.contains(c)));
    }
}
