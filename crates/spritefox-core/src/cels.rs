//! Cels con posición propia.
//!
//! La imagen de un cel siempre cubre el lienzo entero y puede extenderse más
//! allá: lo que sale del lienzo al mover un cel se guarda ahí, invisible, y
//! vuelve a verse si se mueve de vuelta o se agranda el lienzo. `cel.x` y
//! `cel.y` (en píxeles finos, siempre ≤ 0) dicen dónde cae el píxel (0, 0) de
//! la imagen. Los cels enlazados comparten imagen y también posición.
//!
//! Pintar, rellenar y seleccionar trabajan en coordenadas del lienzo. Para no
//! traducirlas en cada sitio, mientras dura una edición sobre un cel desplazado
//! se abre una «ventana»: su imagen se cambia por el recorte del lienzo y su
//! posición pasa a (0, 0). Al cerrarla, el recorte vuelve a la imagen grande y
//! se corrigen las entradas de deshacer que se hicieron mientras estaba abierta.
//! Con un cel sin desplazar (lo normal) no se abre nada.

use crate::document::Document;
use crate::history::Op;
use crate::model::*;
use std::collections::HashMap;

pub(crate) struct Window {
    image: ImageId,
    big: Image,
    /// Posición real del cel (la que tiene fuera de la ventana).
    off: (i32, i32),
    /// Entradas de deshacer hechas antes de abrir.
    pushed: u64,
}

/// El recorte de `img` de `w`×`h` que empieza en (x, y) de la imagen.
pub(crate) fn crop(img: &Image, x: i32, y: i32, w: u32, h: u32) -> Image {
    Image::from_fn_rgba(w, h, |i, j| img.get(x + i, y + j).unwrap_or(TRANSPARENT))
}

/// Copia `src` dentro de `dst` con su (0, 0) en (x, y) de `dst`.
pub(crate) fn paste_into(dst: &mut Image, src: &Image, x: i32, y: i32) {
    for j in 0..src.height as i32 {
        for i in 0..src.width as i32 {
            dst.set(x + i, y + j, src.get(i, j).unwrap());
        }
    }
}

/// Reencuadra una imagen colocada en `off` para que cubra el lienzo `w`×`h` y
/// todo su contenido, sin más margen. Devuelve la imagen y su nueva posición.
pub(crate) fn reframe(img: &Image, off: (i32, i32), w: u32, h: u32) -> (Image, (i32, i32)) {
    let (mut x0, mut y0, mut x1, mut y1) = (0, 0, w as i32, h as i32);
    let iw = img.width as usize;
    for (i, px) in img.data.chunks_exact(4).enumerate() {
        if px[3] != 0 {
            let (x, y) = (off.0 + (i % iw) as i32, off.1 + (i / iw) as i32);
            x0 = x0.min(x);
            y0 = y0.min(y);
            x1 = x1.max(x + 1);
            y1 = y1.max(y + 1);
        }
    }
    if (x0, y0) == off && (x1 - x0, y1 - y0) == (img.width as i32, img.height as i32) {
        return (img.clone(), off);
    }
    let out = crop(img, x0 - off.0, y0 - off.1, (x1 - x0) as u32, (y1 - y0) as u32);
    (out, (x0, y0))
}

/// Agranda la imagen con transparente para que su posición y su tamaño sean
/// múltiplos de `k` (para trabajar por bloques de píxel).
pub(crate) fn align(img: &Image, off: (i32, i32), k: i32) -> (Image, (i32, i32)) {
    let x0 = off.0.div_euclid(k) * k;
    let y0 = off.1.div_euclid(k) * k;
    let x1 = (off.0 + img.width as i32 + k - 1).div_euclid(k) * k;
    let y1 = (off.1 + img.height as i32 + k - 1).div_euclid(k) * k;
    if (x0, y0) == off && (x1 - x0, y1 - y0) == (img.width as i32, img.height as i32) {
        return (img.clone(), off);
    }
    (crop(img, x0 - off.0, y0 - off.1, (x1 - x0) as u32, (y1 - y0) as u32), (x0, y0))
}

/// Dónde está cada imagen (la de cualquiera de los cels que la usan).
pub(crate) fn image_offsets(sp: &Sprite) -> HashMap<ImageId, (i32, i32)> {
    sp.s.cels.values().map(|c| (c.image, (c.x, c.y))).collect()
}

/// Pone en `off` todos los cels que usan `image`.
pub(crate) fn place(s: &mut Structure, image: ImageId, off: (i32, i32)) {
    for c in s.cels.values_mut().filter(|c| c.image == image) {
        c.x = off.0;
        c.y = off.1;
    }
}

/// Asegura que cada imagen cubre el lienzo (archivos de fuera o antiguos).
pub(crate) fn normalize(sp: &mut Sprite) {
    let (w, h) = (sp.width, sp.height);
    for (id, off) in image_offsets(sp) {
        let Some(img) = sp.images.get(&id) else { continue };
        let covers = off.0 <= 0 && off.1 <= 0 && off.0 + img.width as i32 >= w as i32 && off.1 + img.height as i32 >= h as i32;
        if !covers {
            let (out, o) = reframe(img, off, w, h);
            sp.images.insert(id, out);
            place(&mut sp.s, id, o);
        }
    }
}

impl Document {
    /// Abre la ventana sobre el cel (layer, frame) si está desplazado o es más
    /// grande que el lienzo. Cierra antes cualquier otra.
    pub(crate) fn window_open(&mut self, layer: LayerId, frame: FrameIdx) {
        self.window_close();
        self.window_push(layer, frame);
    }

    /// Como `window_open`, pero sin cerrar las que ya hay (varias capas a la vez).
    pub(crate) fn window_push(&mut self, layer: LayerId, frame: FrameIdx) {
        let Some(c) = self.sprite.s.cels.get(&(layer, frame)).copied() else { return };
        let (w, h) = (self.sprite.width, self.sprite.height);
        let Some(img) = self.sprite.images.get(&c.image) else { return };
        if c.x == 0 && c.y == 0 && img.width == w && img.height == h {
            return;
        }
        let view = crop(img, -c.x, -c.y, w, h);
        let big = std::mem::replace(self.sprite.images.get_mut(&c.image).unwrap(), view);
        place(&mut self.sprite.s, c.image, (0, 0));
        self.windows.push(Window { image: c.image, big, off: (c.x, c.y), pushed: self.history.pushed });
    }

    /// Cierra las ventanas: el recorte vuelve a la imagen grande y las entradas
    /// de deshacer hechas mientras estaba abierta pasan a sus coordenadas.
    pub(crate) fn window_close(&mut self) {
        for w in std::mem::take(&mut self.windows) {
            self.window_restore(w);
        }
        // Lo pintado en una capa de tiles se pasa a los tiles al cerrar.
        self.tiles_sync();
    }

    fn window_restore(&mut self, w: Window) {
        let (dx, dy) = (-w.off.0, -w.off.1);
        if let Some(view) = self.sprite.images.remove(&w.image) {
            let mut big = w.big;
            paste_into(&mut big, &view, dx, dy);
            self.sprite.images.insert(w.image, big);
        }
        place(&mut self.sprite.s, w.image, w.off);
        let k = (self.history.pushed - w.pushed) as usize;
        let n = self.history.undo.len();
        for e in &mut self.history.undo[n.saturating_sub(k)..] {
            for op in &mut e.ops {
                match op {
                    Op::Pixels { image, tiles } if *image == w.image => {
                        for t in tiles {
                            t.x = (t.x as i32 + dx) as u32;
                            t.y = (t.y as i32 + dy) as u32;
                        }
                    }
                    Op::Structure { before, after } => {
                        place(before, w.image, w.off);
                        place(after, w.image, w.off);
                    }
                    _ => {}
                }
            }
        }
    }
}

/* ───────────── Duplicar, vincular y desvincular cels ───────────── */

impl Document {
    /// Copia el cel de (layer, from) en el frame `to` de la misma capa, con su
    /// propia imagen (no vinculado). Sustituye lo que hubiera allí.
    pub fn cel_copy(&mut self, layer: LayerId, from: FrameIdx, to: FrameIdx) -> Result<(), crate::document::Error> {
        use crate::document::Error;
        self.float_drop();
        if to as usize >= self.sprite.s.frames.len() || from == to {
            return Err(Error::Invalid("Ese frame no existe.".into()));
        }
        let Some(c) = self.sprite.s.cels.get(&(layer, from)).copied() else {
            return Err(Error::Invalid("En ese frame la capa está vacía.".into()));
        };
        let id = self.ids.next_id();
        let img = self.sprite.images[&c.image].clone();
        self.structural("duplicar cel", vec![(id, img)], |sp, _| {
            sp.s.cels.insert((layer, to), Cel { image: id, ..c });
            crate::tilemap::copy_grid(&mut sp.s, c.image, id);
        });
        Ok(())
    }

    /// Vincula los cels de la capa entre los frames `from` y `to`: todos pasan
    /// a compartir la imagen y la posición del cel de `from`.
    pub fn cel_link(&mut self, layer: LayerId, from: FrameIdx, to: FrameIdx) -> Result<(), crate::document::Error> {
        use crate::document::Error;
        self.float_drop();
        let (a, b) = (from.min(to), from.max(to));
        if b as usize >= self.sprite.s.frames.len() || a == b {
            return Err(Error::Invalid("Elige al menos dos frames.".into()));
        }
        let Some(c) = self.sprite.s.cels.get(&(layer, a)).copied() else {
            return Err(Error::Invalid("En el primer frame la capa está vacía.".into()));
        };
        self.structural("vincular cels", vec![], |sp, _| {
            for f in a + 1..=b {
                sp.s.cels.insert((layer, f), c);
            }
        });
        Ok(())
    }

    /// Opacidad de los cels de `layers` entre los frames `from` y `to`. Los
    /// vinculados comparten dibujo, pero cada uno tiene la suya (para fundidos).
    pub fn cels_opacity(&mut self, layers: &[LayerId], from: FrameIdx, to: FrameIdx, opacity: u8) -> Result<(), crate::document::Error> {
        use crate::document::Error;
        self.float_drop();
        let layers: Vec<LayerId> = layers.iter().copied().filter(|&l| self.sprite.layer(l).is_some_and(|l| !l.is_background)).collect();
        let hit = |l: LayerId, f: FrameIdx| layers.contains(&l) && (from..=to).contains(&f);
        let n = self.sprite.s.cels.keys().filter(|&&(l, f)| hit(l, f)).count();
        if n == 0 {
            return Err(Error::Invalid("Ahí no hay ningún cel al que cambiarle la opacidad.".into()));
        }
        self.structural(if n > 1 { "opacidad de los cels" } else { "opacidad del cel" }, vec![], |sp, _| {
            for (_, c) in sp.s.cels.iter_mut().filter(|(&(l, f), _)| hit(l, f)) {
                c.opacity = opacity;
            }
        });
        Ok(())
    }

    /// El cel de (layer, frame) deja de compartir imagen: se queda con una copia.
    pub fn cel_unlink(&mut self, layer: LayerId, frame: FrameIdx) -> Result<(), crate::document::Error> {
        use crate::document::Error;
        self.float_drop();
        let Some(c) = self.sprite.s.cels.get(&(layer, frame)).copied() else {
            return Err(Error::Invalid("En ese frame la capa está vacía.".into()));
        };
        let shared = self.sprite.s.cels.values().filter(|o| o.image == c.image).count() > 1;
        if !shared {
            return Ok(());
        }
        let id = self.ids.next_id();
        let img = self.sprite.images[&c.image].clone();
        self.structural("desvincular cel", vec![(id, img)], |sp, _| {
            sp.s.cels.insert((layer, frame), Cel { image: id, ..c });
            crate::tilemap::copy_grid(&mut sp.s, c.image, id);
        });
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use crate::document::{Background, BrushShape, BrushUnit, Document, StrokeSettings, Tool};
    use crate::model::{ColorMode, Rgba, SelectMode};

    const RED: Rgba = [255, 0, 0, 255];
    const BLUE: Rgba = [0, 0, 255, 255];
    const NONE: Rgba = [0; 4];

    fn doc(w: u32, h: u32, sub: u8) -> Document {
        Document::new(w, h, ColorMode::Rgba, Background::Transparent, sub, 7).unwrap()
    }
    fn tool(t: Tool, c: Rgba) -> StrokeSettings {
        StrokeSettings { tool: t, color: c, size: 1, shape: BrushShape::Square, angle: 0, unit: BrushUnit::Pixel, pixel_perfect: false, filled: false, ..Default::default() }
    }
    fn dot(d: &mut Document, x: i32, y: i32, c: Rgba) {
        let l = d.sprite.s.layers[0].id;
        d.stroke_begin(l, 0, tool(Tool::Pencil, c), x, y).unwrap();
        d.stroke_end();
    }
    /// Mueve el cel del frame `f` (dx, dy) píxeles.
    fn mv(d: &mut Document, f: u32, dx: i32, dy: i32) {
        let l = d.sprite.s.layers[0].id;
        d.stroke_begin(l, f, tool(Tool::Move, RED), 0, 0).unwrap();
        d.stroke_move(&[(dx * d.sprite.subdivision as i32, dy * d.sprite.subdivision as i32)]);
        d.stroke_end();
    }
    fn px(d: &Document, x: i32, y: i32) -> Rgba {
        d.pick(0, x, y)
    }
    fn cel(d: &Document) -> (i32, i32, u32, u32) {
        let c = d.sprite.s.cels[&(d.sprite.s.layers[0].id, 0)];
        let i = &d.sprite.images[&c.image];
        (c.x, c.y, i.width, i.height)
    }

    #[test]
    fn cel_opacity_fades_linked_cels_one_by_one() {
        let mut d = doc(2, 2, 1);
        let l = d.sprite.s.layers[0].id;
        dot(&mut d, 0, 0, RED);
        d.frame_add(0, true);
        d.cel_link(l, 0, 1).unwrap();
        let steps = d.history.undo.len();
        d.cels_opacity(&[l], 1, 1, 128).unwrap();
        assert_eq!((d.pick(0, 0, 0), d.pick(1, 0, 0)), (RED, [255, 0, 0, 128]));
        assert!(d.meta().cels[1].linked, "sigue compartiendo el dibujo");
        // Pintar en uno cambia el dibujo de los dos y respeta la opacidad de cada uno.
        dot(&mut d, 1, 1, BLUE);
        assert_eq!((d.pick(0, 1, 1), d.pick(1, 1, 1)), (BLUE, [0, 0, 255, 128]));
        // Se guarda en el archivo.
        let e = crate::open_bytes(&d.save_bytes().unwrap(), 3).unwrap();
        assert_eq!(e.pick(1, 0, 0), [255, 0, 0, 128]);
        // Poner la que ya tiene no cuenta como cambio; deshacer la devuelve.
        d.undo();
        d.cels_opacity(&[l], 1, 1, 128).unwrap();
        assert_eq!(d.history.undo.len(), steps + 1);
        assert_eq!(d.undo().as_deref(), Some("opacidad del cel"));
        assert_eq!(d.pick(1, 0, 0), RED);
        d.cels_opacity(&[l], 0, 1, 0).unwrap();
        assert_eq!((d.pick(0, 0, 0), d.pick(1, 0, 0)), (NONE, NONE));
        assert_eq!(d.undo().as_deref(), Some("opacidad de los cels"));
        // El fondo es siempre opaco: ni se le cambia ni se queda con la que traía.
        d.cels_opacity(&[l], 0, 1, 10).unwrap();
        d.layer_to_background(l, BLUE).unwrap();
        assert_eq!(d.pick(0, 0, 0), RED);
        assert!(d.cels_opacity(&[l], 0, 0, 10).is_err());
        assert!(d.cels_opacity(&[l], 7, 9, 10).is_err());
    }

    #[test]
    fn thumbnail_is_the_cel_alone_and_small() {
        let mut d = doc(40, 20, 1);
        let l = d.sprite.s.layers[0].id;
        dot(&mut d, 0, 0, RED);
        dot(&mut d, 39, 19, BLUE);
        let t = crate::render::thumbnail(&d.sprite, l, 0, 100).unwrap();
        assert_eq!((t.width, t.height), (40, 20), "no se agranda");
        assert_eq!((t.get(0, 0), t.get(39, 19)), (Some(RED), Some(BLUE)));
        // Reducida 4 veces: cada píxel es la media de 16, sin ensuciar el color con lo transparente.
        let t = crate::render::thumbnail(&d.sprite, l, 0, 10).unwrap();
        assert_eq!((t.width, t.height, t.get(0, 0)), (10, 5, Some([255, 0, 0, 15])));
        // El cel movido se ve donde está, con su opacidad.
        mv(&mut d, 0, 3, 2);
        d.cels_opacity(&[l], 0, 0, 100).unwrap();
        let t = crate::render::thumbnail(&d.sprite, l, 0, 40).unwrap();
        assert_eq!((t.get(0, 0), t.get(3, 2)), (Some(NONE), Some([255, 0, 0, 100])));
        assert!(crate::render::thumbnail(&d.sprite, l, 5, 10).is_none());
    }

    #[test]
    fn moving_off_the_canvas_and_back_loses_nothing() {
        let mut d = doc(4, 4, 1);
        dot(&mut d, 3, 1, RED);
        dot(&mut d, 0, 0, BLUE);
        mv(&mut d, 0, 2, 0);
        assert_eq!(px(&d, 3, 1), NONE, "el rojo salió por la derecha");
        assert_eq!(px(&d, 2, 0), BLUE);
        assert_eq!(cel(&d), (0, 0, 6, 4), "la imagen guarda lo que salió");
        d.sprite.validate().unwrap();
        mv(&mut d, 0, -2, 0);
        assert_eq!(px(&d, 3, 1), RED, "vuelve al moverlo de vuelta");
        assert_eq!(cel(&d), (0, 0, 4, 4), "sin margen de sobra");
        // Mover a la izquierda: la imagen empieza antes del lienzo.
        mv(&mut d, 0, -1, 0);
        assert_eq!(cel(&d), (-1, 0, 5, 4));
        assert_eq!(px(&d, 2, 1), RED);
        assert_eq!(d.undo().as_deref(), Some("mover cel"));
        assert_eq!(d.undo().as_deref(), Some("mover cel"));
        assert_eq!(px(&d, 3, 1), NONE);
        assert_eq!(d.undo().as_deref(), Some("mover cel"));
        assert_eq!((px(&d, 3, 1), px(&d, 0, 0)), (RED, BLUE));
        d.redo();
        d.redo();
        assert_eq!(px(&d, 3, 1), RED);
        // Un clic sin arrastrar no deja historial.
        let n = d.history.undo.len();
        mv(&mut d, 0, 0, 0);
        assert_eq!(d.history.undo.len(), n);
    }

    #[test]
    fn painting_filling_and_clearing_a_moved_cel_keep_the_hidden_part() {
        let mut d = doc(4, 4, 1);
        let l = d.sprite.s.layers[0].id;
        dot(&mut d, 0, 1, RED);
        dot(&mut d, 3, 3, BLUE);
        mv(&mut d, 0, -2, 0); // el rojo queda en x = −2, escondido
        dot(&mut d, 3, 0, BLUE);
        assert_eq!(px(&d, 3, 0), BLUE);
        assert_eq!(px(&d, 1, 3), BLUE, "el azul movido sigue en su sitio");
        d.fill(l, 0, 0, 0, RED, true, 0).unwrap();
        assert_eq!(px(&d, 0, 0), RED);
        assert_eq!(px(&d, 1, 3), BLUE, "el relleno no pasa por encima del azul");
        // Borrar el cel entero (sin selección) solo borra lo visible.
        assert!(d.clear_selection(&[l], 0, "borrar").unwrap());
        assert_eq!(px(&d, 1, 3), NONE);
        mv(&mut d, 0, 2, 0);
        assert_eq!(px(&d, 0, 1), RED, "lo escondido sobrevive a pintar, rellenar y borrar");
        assert_eq!(px(&d, 3, 3), NONE);
        // Deshacer todo hasta antes de mover.
        for _ in 0..5 {
            d.undo();
        }
        assert_eq!((px(&d, 0, 1), px(&d, 3, 3), px(&d, 0, 0)), (RED, BLUE, NONE));
        for _ in 0..5 {
            d.redo();
        }
        assert_eq!((px(&d, 0, 1), px(&d, 3, 3)), (RED, NONE));
        d.sprite.validate().unwrap();
    }

    #[test]
    fn selection_moves_and_reads_on_a_moved_cel() {
        let mut d = doc(6, 6, 1);
        let l = d.sprite.s.layers[0].id;
        dot(&mut d, 0, 0, RED);
        dot(&mut d, 5, 5, BLUE);
        mv(&mut d, 0, -1, -1); // rojo escondido en (−1, −1); azul en (4, 4)
        d.select_layer(l, 0, SelectMode::Replace);
        let m = d.selection().unwrap();
        assert!(m.contains(4, 4) && !m.contains(0, 0));
        let (r, img) = d.copy_selection(l, 0);
        assert_eq!((r.x, r.y, img.get(0, 0)), (4, 4, Some(BLUE)));
        // Mover lo seleccionado 1 a la izquierda.
        d.float_begin(&[l], 0, false).unwrap();
        let t = d.floating().unwrap();
        d.float_set(crate::Transform { x: t.x - 1, px: t.px - 1.0, ..t }).unwrap();
        d.float_drop();
        assert_eq!((px(&d, 3, 4), px(&d, 4, 4)), (BLUE, NONE));
        d.deselect();
        mv(&mut d, 0, 1, 1);
        assert_eq!((px(&d, 0, 0), px(&d, 4, 5)), (RED, BLUE));
        d.undo();
        d.undo();
        d.undo();
        assert_eq!(px(&d, 4, 4), BLUE, "deshacer vuelve a antes de mover la selección");
    }

    #[test]
    fn bigger_canvas_shows_what_was_outside() {
        let mut d = doc(4, 4, 1);
        dot(&mut d, 3, 0, RED);
        mv(&mut d, 0, 2, 0); // rojo en x = 5
        d.resize_canvas(0, 0, 2, 0).unwrap();
        assert_eq!(px(&d, 5, 0), RED);
        // Recortar no lo destruye: vuelve a aparecer al agrandar otra vez.
        d.resize_canvas(0, 0, -3, 0).unwrap();
        assert_eq!(px(&d, 2, 0), NONE);
        d.resize_canvas(1, 0, 3, 0).unwrap();
        assert_eq!(px(&d, 6, 0), RED, "un píxel más a la derecha por el margen izquierdo");
        d.sprite.validate().unwrap();
    }

    #[test]
    fn hidden_part_survives_save_and_open() {
        let mut d = doc(4, 4, 2);
        dot(&mut d, 7, 0, RED); // sub-píxel en la última columna
        mv(&mut d, 0, 1, 0);
        let bytes = d.save_bytes().unwrap();
        let mut e = crate::open_bytes(&bytes, 3).unwrap();
        assert_eq!(cel(&e), cel(&d));
        mv(&mut e, 0, -1, 0);
        assert_eq!(e.pick(0, 7, 0), RED);
    }

    #[test]
    fn whole_sprite_transforms_carry_the_hidden_part() {
        // Voltear: lo escondido a la derecha pasa a la izquierda.
        let mut d = doc(4, 2, 1);
        dot(&mut d, 3, 0, RED);
        mv(&mut d, 0, 2, 0); // x = 5
        d.flip(true, None).unwrap();
        assert_eq!(cel(&d).0, -2);
        d.resize_canvas(2, 0, 0, 0).unwrap();
        assert_eq!(px(&d, 0, 0), RED);

        // Girar 90° a la derecha: lo de la derecha queda abajo.
        let mut d = doc(4, 2, 1);
        dot(&mut d, 3, 0, RED);
        mv(&mut d, 0, 2, 0); // (5, 0)
        d.rotate(1);
        assert_eq!((d.sprite.width, d.sprite.height), (2, 4));
        d.resize_canvas(0, 0, 0, 2).unwrap();
        assert_eq!(px(&d, 1, 5), RED);

        // Escalar ×2: lo escondido también se escala.
        let mut d = doc(4, 4, 1);
        dot(&mut d, 3, 0, RED);
        mv(&mut d, 0, 1, 0); // x = 4
        d.resize_sprite(8, 8).unwrap();
        mv(&mut d, 0, -2, 0);
        assert_eq!((px(&d, 6, 0), px(&d, 7, 1)), (RED, RED));

        // Subdivisión 2 → 4 con el cel movido un sub-píxel.
        let mut d = doc(4, 4, 2);
        dot(&mut d, 0, 0, RED);
        let l = d.sprite.s.layers[0].id;
        let sub = StrokeSettings { unit: BrushUnit::Subpixel, ..tool(Tool::Move, RED) };
        d.stroke_begin(l, 0, sub, 0, 0).unwrap();
        d.stroke_move(&[(-1, 0)]);
        d.stroke_end();
        assert_eq!(cel(&d).0, -1);
        d.set_subdivision(4).unwrap();
        assert_eq!(cel(&d).0 % 2, 0, "posición alineada a la nueva rejilla");
        assert_eq!(d.pick(0, 0, 0), RED);
        d.sprite.validate().unwrap();
    }

    #[test]
    fn linked_cels_move_together() {
        let mut d = doc(4, 4, 1);
        dot(&mut d, 1, 1, RED);
        d.sprite.s.layers[0].continuous = true;
        d.frame_add(0, true);
        let l = d.sprite.s.layers[0].id;
        assert_eq!(d.sprite.s.cels[&(l, 0)].image, d.sprite.s.cels[&(l, 1)].image, "frame enlazado");
        mv(&mut d, 1, 1, 0);
        assert_eq!(d.pick(0, 2, 1), RED);
        assert_eq!(d.pick(1, 2, 1), RED);
    }

    #[test]
    fn copy_link_unlink() {
        let mut d = doc(4, 4, 1);
        let l = d.sprite.s.layers[0].id;
        let dot = |d: &mut Document, l, f, x, y, c| {
            d.stroke_begin(l, f, tool(Tool::Pencil, c), x, y).unwrap();
            d.stroke_end();
        };
        d.frame_add(0, false);
        d.frame_add(1, false);
        dot(&mut d, l, 0, 1, 1, RED);
        d.cel_copy(l, 0, 1).unwrap();
        assert_eq!(d.pick(1, 1, 1), RED);
        assert_ne!(d.sprite.s.cels[&(l, 0)].image, d.sprite.s.cels[&(l, 1)].image, "copia, no vínculo");
        d.cel_link(l, 0, 2).unwrap();
        let img = d.sprite.s.cels[&(l, 0)].image;
        assert!((0..3).all(|f| d.sprite.s.cels[&(l, f)].image == img));
        // Pintar en uno de los vinculados se ve en todos.
        dot(&mut d, l, 2, 0, 0, RED);
        assert_eq!(d.pick(0, 0, 0), RED);
        d.cel_unlink(l, 1).unwrap();
        assert_ne!(d.sprite.s.cels[&(l, 1)].image, img);
        dot(&mut d, l, 1, 2, 2, RED);
        assert_eq!(d.pick(0, 2, 2), NONE, "desvinculado: ya no comparte");
        assert_eq!(d.undo().as_deref(), Some("trazo de lápiz"));
        assert_eq!(d.undo().as_deref(), Some("desvincular cel"));
        assert_eq!(d.sprite.s.cels[&(l, 1)].image, img);
        assert!(d.cel_link(l, 1, 1).is_err());
    }
}
