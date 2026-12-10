//! Capas de referencia: una imagen guía (una foto, un boceto) para calcar.
//!
//! No es parte del dibujo: no tiene cels, no entra en la composición y por eso
//! no sale al exportar, ni en las miniaturas, ni con el cuentagotas. Quien
//! enseña el lienzo la pinta aparte, a su propia resolución y en todos los
//! frames. La imagen se guarda tal como llegó, en PNG: ni el modo de color ni
//! el tamaño del sprite la cambian. Al girar o voltear el sprite solo cambia
//! cómo está puesta.

use crate::document::{Document, Error};
use crate::format::{decode_png, FormatError};
use crate::history::{Entry, Op};
use crate::model::*;
use serde::Serialize;
use std::sync::Arc;

/// Lo más grande que se admite, en píxeles.
const MAX_PIXELS: u64 = 64_000_000;
/// Lo más lejos que llega su caja, en píxeles finos: lo que cabe en un `.ase`.
const FAR: f64 = 32_000.0;

/// La imagen de una capa de referencia y dónde está.
#[derive(Clone, Debug)]
pub struct Reference {
    pub png: Arc<Vec<u8>>,
    /// La misma para la misma imagen.
    pub key: String,
    pub image_width: u32,
    pub image_height: u32,
    /// Su caja en el lienzo, en píxeles finos.
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    /// Cómo está puesta: en espejo y, después, girada `turn` cuartos a la derecha.
    pub flip: bool,
    pub turn: u8,
}

/// Lo mismo, para la interfaz.
#[derive(Serialize)]
pub struct ReferenceMeta {
    pub key: String,
    pub image_width: u32,
    pub image_height: u32,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub flip: bool,
    pub turn: u8,
}

impl PartialEq for Reference {
    fn eq(&self, o: &Self) -> bool {
        self.key == o.key && self.place() == o.place() && (self.flip, self.turn) == (o.flip, o.turn)
    }
}

impl Reference {
    /// Comprueba que la PNG vale y la deja en (0, 0), a su tamaño.
    pub fn new(png: Vec<u8>) -> Result<Reference, FormatError> {
        let bad = || FormatError("La imagen de referencia no es una PNG válida.".into());
        let info = png::Decoder::new(std::io::Cursor::new(&png)).read_info().map_err(|_| bad())?;
        let (w, h) = (info.info().width, info.info().height);
        drop(info);
        if w as u64 * h as u64 > MAX_PIXELS {
            return Err(FormatError("La imagen de referencia es demasiado grande: usa una más pequeña.".into()));
        }
        let mut crc = flate2::Crc::new();
        crc.update(&png);
        let key = format!("{:08x}-{}", crc.sum(), png.len());
        Ok(Reference { png: Arc::new(png), key, image_width: w, image_height: h, x: 0.0, y: 0.0, w: w as f64, h: h as f64, flip: false, turn: 0 })
    }

    pub fn place(&self) -> [f64; 4] {
        [self.x, self.y, self.w, self.h]
    }

    /// La pone ahí, si es un sitio posible.
    pub fn set_place(&mut self, to: [f64; 4]) {
        if to.iter().all(|v| v.is_finite()) {
            let [x, y, w, h] = to;
            (self.x, self.y) = (x.clamp(-FAR, FAR), y.clamp(-FAR, FAR));
            (self.w, self.h) = (w.clamp(1.0, FAR), h.clamp(1.0, FAR));
        }
    }

    pub(crate) fn shift(&mut self, dx: f64, dy: f64) {
        self.set_place([self.x + dx, self.y + dy, self.w, self.h]);
    }

    /// El lienzo crece `kx` veces a lo ancho y `ky` a lo alto.
    pub(crate) fn stretch(&mut self, kx: f64, ky: f64) {
        self.set_place([self.x * kx, self.y * ky, self.w * kx, self.h * ky]);
    }

    /// Sus píxeles, ya volteados y girados.
    pub fn pixels(&self) -> Result<Image, FormatError> {
        let mut img = decode_png(&self.png)?;
        if self.flip {
            img = Image::from_fn_rgba(img.width, img.height, |x, y| img.get(img.width as i32 - 1 - x, y).unwrap());
        }
        for _ in 0..self.turn {
            img = Image::from_fn_rgba(img.height, img.width, |x, y| img.get(y, img.height as i32 - 1 - x).unwrap());
        }
        Ok(img)
    }

    pub fn meta(&self) -> ReferenceMeta {
        let Reference { key, image_width, image_height, x, y, w, h, flip, turn, .. } = self.clone();
        ReferenceMeta { key, image_width, image_height, x, y, w, h, flip, turn }
    }

    /// El lienzo, de `cw`×`ch`, se voltea.
    pub(crate) fn mirror(&mut self, horizontal: bool, cw: f64, ch: f64) {
        if horizontal {
            self.x = cw - self.x - self.w;
            self.turn = (4 - self.turn) % 4;
        } else {
            self.y = ch - self.y - self.h;
            self.turn = (6 - self.turn) % 4;
        }
        self.flip = !self.flip;
    }

    /// El lienzo, de `cw`×`ch`, gira `quarter` cuartos a la derecha.
    pub(crate) fn rotate(&mut self, quarter: u8, cw: f64, ch: f64) {
        let [x, y, w, h] = self.place();
        (self.x, self.y, self.w, self.h) = match quarter % 4 {
            1 => (ch - y - h, x, h, w),
            2 => (cw - x - w, ch - y - h, w, h),
            3 => (y, cw - x - w, h, w),
            _ => (x, y, w, h),
        };
        self.turn = (self.turn + quarter) % 4;
    }
}

/// Las de un sprite, para cambiarlas con él.
pub(crate) fn all(s: &mut Structure) -> impl Iterator<Item = &mut Reference> {
    s.layers.iter_mut().filter_map(|l| l.reference.as_mut())
}

impl Document {
    /// Como `render`, pero solo las capas que están por encima de `layer`: lo
    /// que tapa a esa referencia en el lienzo.
    pub fn render_above(&self, frame: FrameIdx, layer: LayerId, out: &mut Vec<u8>) {
        let layers = &self.sprite.s.layers;
        let at = layers.iter().position(|l| l.id == layer).unwrap_or(layers.len());
        let above: Vec<LayerId> = layers.iter().skip(at + 1).map(|l| l.id).collect();
        crate::render::composite_with(&self.sprite, frame, out, |l| above.contains(&l.id));
    }

    /// Añade una capa de referencia con esa PNG, centrada. Si no cabe en el
    /// lienzo, se encoge hasta que quepa. Va debajo de la capa `near`, para
    /// calcar en ella; si es el fondo, un grupo u otra referencia, encima.
    pub fn add_reference(&mut self, near: LayerId, name: String, png: Vec<u8>) -> Result<LayerId, Error> {
        self.float_drop();
        let bad = |e: FormatError| Error::Invalid(e.0);
        let mut r = Reference::new(png).map_err(bad)?;
        // Al abrir un proyecto no se mira entera; al añadirla, sí.
        decode_png(&r.png).map_err(bad)?;
        let sp = &self.sprite;
        let (cw, ch) = (sp.width as f64, sp.height as f64);
        // Con píxeles 2:1 o 1:2, que en pantalla no salga estirada.
        let (rw, rh) = (r.w / sp.pixel_ratio.0 as f64, r.h / sp.pixel_ratio.1 as f64);
        let k = (sp.subdivision as f64).min(cw / rw).min(ch / rh);
        let (w, h) = (rw * k, rh * k);
        r.set_place([(cw - w) / 2.0, (ch - h) / 2.0, w, h]);
        let before = Box::new(sp.s.clone());
        let under = sp.layer(near).is_some_and(|l| l.kind == LayerKind::Image && !l.is_background);
        let id = self.insert_layer(Some(near), false, name);
        let layers = &mut self.sprite.s.layers;
        let i = layers.iter().position(|l| l.id == id).unwrap();
        let l = &mut layers[i];
        (l.kind, l.opacity, l.reference) = (LayerKind::Reference, 128, Some(r));
        if under {
            layers.swap(i - 1, i);
        }
        let after = Box::new(self.sprite.s.clone());
        self.history.push(Entry { label: "añadir referencia".into(), ops: vec![Op::Structure { before, after }] });
        self.changed();
        Ok(id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::{Background, BrushUnit, LayerProps, StrokeSettings};
    use crate::export::{self, ExportOpts};
    use crate::format::encode_png;
    use serde_json::json;

    const RED: Rgba = [255, 0, 0, 255];
    const BLUE: Rgba = [0, 0, 255, 255];
    const GREEN: Rgba = [0, 255, 0, 255];

    fn doc(w: u32, h: u32, sub: u8) -> Document {
        Document::new(w, h, ColorMode::Rgba, Background::Transparent, sub, 7).unwrap()
    }
    fn png(img: &Image) -> Vec<u8> {
        encode_png(&img.data, img.width, img.height).unwrap()
    }
    fn red(w: u32, h: u32) -> Vec<u8> {
        png(&Image::filled(w, h, RED))
    }
    fn first(d: &Document) -> LayerId {
        d.sprite.s.layers[0].id
    }
    fn place(d: &Document, id: LayerId) -> [f64; 4] {
        d.sprite.layer(id).unwrap().reference.as_ref().unwrap().place()
    }
    fn names(d: &Document) -> Vec<&str> {
        d.sprite.s.layers.iter().map(|l| l.name.as_str()).collect()
    }
    fn dot(d: &mut Document, l: LayerId, x: i32, y: i32, c: Rgba) {
        d.set_pixels(l, 0, &[(x, y, c)], "x").unwrap();
    }
    fn seen(d: &Document) -> Vec<u8> {
        let mut v = Vec::new();
        d.render(0, &mut v);
        v
    }
    fn again(d: &mut Document) -> Document {
        let r = crate::open_bytes(&d.save_bytes().unwrap(), 9).unwrap();
        r.sprite.validate().unwrap();
        r
    }
    /// 3×2: rojo, verde, azul arriba; transparente abajo.
    fn strip() -> Image {
        Image::from_fn_rgba(3, 2, |x, y| if y == 1 { TRANSPARENT } else { [RED, GREEN, BLUE][x as usize] })
    }

    #[test]
    fn is_added_below_the_active_layer_and_fits_the_canvas() {
        let mut d = doc(16, 8, 1);
        let a = first(&d);
        let r = d.add_reference(a, "foto".into(), red(100, 100)).unwrap();
        assert_eq!(names(&d), ["foto", "Capa 1"]);
        assert_eq!(place(&d, r), [4.0, 0.0, 8.0, 8.0]);
        let l = d.sprite.layer(r).unwrap();
        assert_eq!((l.kind, l.opacity, l.reference.as_ref().unwrap().image_width), (LayerKind::Reference, 128, 100));
        d.sprite.validate().unwrap();
        assert_eq!(d.undo().as_deref(), Some("añadir referencia"));
        assert_eq!(names(&d), ["Capa 1"]);
        d.redo();
        assert_eq!(place(&d, r), [4.0, 0.0, 8.0, 8.0]);
    }

    #[test]
    fn a_small_one_keeps_its_size_in_pixels() {
        let mut d = doc(16, 8, 2);
        let a = first(&d);
        let r = d.add_reference(a, "boceto".into(), red(4, 2)).unwrap();
        // 4×2 píxeles son 8×4 sub-píxeles, en el centro de 32×16.
        assert_eq!(place(&d, r), [12.0, 6.0, 8.0, 4.0]);
    }

    #[test]
    fn goes_above_the_background() {
        let mut d = Document::new(4, 4, ColorMode::Rgba, Background::White, 1, 7).unwrap();
        let bg = first(&d);
        let r = d.add_reference(bg, "a".into(), red(2, 2)).unwrap();
        d.add_reference(r, "b".into(), red(2, 2)).unwrap();
        let g = d.layer_add(None, true);
        d.add_reference(g, "c".into(), red(2, 2)).unwrap();
        assert_eq!(names(&d), ["Fondo", "a", "b", "Grupo", "c"]);
        d.sprite.validate().unwrap();
    }

    #[test]
    fn what_is_not_a_png_is_refused() {
        let mut d = doc(4, 4, 1);
        let a = first(&d);
        assert!(d.add_reference(a, "x".into(), b"hola".to_vec()).is_err());
        // Una cabecera que promete una imagen descomunal.
        let mut huge = red(2, 2);
        huge[16..24].copy_from_slice(&[0, 0, 0xff, 0xff, 0, 0, 0xff, 0xff]);
        assert!(d.add_reference(a, "x".into(), huge).is_err());
        assert!(d.history.undo.is_empty());
    }

    #[test]
    fn is_not_part_of_the_drawing() {
        let mut d = doc(4, 4, 1);
        let a = first(&d);
        dot(&mut d, a, 1, 1, BLUE);
        let top = d.layer_add(Some(a), false);
        dot(&mut d, top, 1, 1, [0, 255, 0, 128]);
        d.layer_set(top, LayerProps { blend: Some(BlendMode::Multiply), clip: Some(true), ..Default::default() }).unwrap();
        let before = seen(&d);
        let r = d.add_reference(top, "foto".into(), red(4, 4)).unwrap();
        assert_eq!(names(&d), ["Capa 1", "foto", "Capa 2"]);
        assert_eq!(seen(&d), before, "ni en la mezcla ni en el recorte a la capa de abajo");
        assert_eq!(d.pick(0, 0, 0), TRANSPARENT);
        let opts = ExportOpts { scale: 1, pixel_resolution: true, apply_ratio: false };
        assert_eq!(export::frame_rgba(&d.sprite, 0, opts).0, before);
        assert!(crate::render::thumbnail(&d.sprite, r, 0, 16).is_none());
        // Ni cuenta para recortar, ni para combinar.
        d.layer_merge_down(top).unwrap();
        assert_eq!(names(&d), ["Capa 1", "foto"]);
        assert_eq!(seen(&d), before);
        assert!(d.layer_merge_down(r).is_err());
        assert!(d.layer_remove(a).is_err(), "hace falta una capa de imagen");
    }

    #[test]
    fn the_layers_above_can_be_drawn_alone() {
        let mut d = doc(4, 4, 1);
        let a = first(&d);
        dot(&mut d, a, 0, 0, BLUE);
        let top = d.layer_add(Some(a), false);
        dot(&mut d, top, 1, 1, GREEN);
        let r = d.add_reference(top, "foto".into(), red(4, 4)).unwrap();
        let mut v = Vec::new();
        d.render_above(0, r, &mut v);
        assert_eq!(v.chunks_exact(4).filter(|c| c[3] > 0).collect::<Vec<_>>(), [&GREEN[..]]);
        assert_eq!(&v[20..24], &GREEN);
        d.undo();
        d.render_above(0, r, &mut v);
        assert!(v.iter().all(|&b| b == 0), "sin esa capa, nada");
    }

    #[test]
    fn is_not_painted_on() {
        let mut d = doc(4, 4, 1);
        let a = first(&d);
        let r = d.add_reference(a, "foto".into(), red(4, 4)).unwrap();
        let st = StrokeSettings { color: BLUE, unit: BrushUnit::Pixel, ..Default::default() };
        assert_eq!(d.stroke_begin(r, 0, st, 0, 0), Err(Error::Reference));
        assert_eq!(d.fill(r, 0, 0, 0, BLUE, true, 0), Err(Error::Reference));
        assert!(d.set_pixels(r, 0, &[(0, 0, BLUE)], "x").is_err());
        assert!(d.cel_copy(r, 0, 0).is_err() && d.layer_to_background(r, BLUE).is_err());
        assert!(d.sprite.s.cels.is_empty());
        assert_eq!(d.history.undo.len(), 1);
    }

    #[test]
    fn moves_and_scales_in_one_step() {
        let mut d = doc(8, 8, 1);
        let a = first(&d);
        let r = d.add_reference(a, "foto".into(), red(4, 4)).unwrap();
        d.layer_set(r, LayerProps { place: Some([1.5, -2.0, 12.0, 6.0]), ..Default::default() }).unwrap();
        assert_eq!(place(&d, r), [1.5, -2.0, 12.0, 6.0]);
        d.layer_set(r, LayerProps { opacity: Some(40), name: Some("x".into()), place: Some([0.0, 0.0, 4.0, 4.0]), ..Default::default() }).unwrap();
        d.undo();
        assert_eq!((place(&d, r), d.sprite.layer(r).unwrap().opacity), ([1.5, -2.0, 12.0, 6.0], 128));
        assert_eq!(d.undo().as_deref(), Some("colocar la referencia"));
        assert_eq!(place(&d, r), [2.0, 2.0, 4.0, 4.0]);
        // Lo imposible no la pierde.
        d.layer_set(r, LayerProps { place: Some([f64::NAN, 0.0, 4.0, 4.0]), ..Default::default() }).unwrap();
        d.layer_set(r, LayerProps { place: Some([1e9, 0.0, -3.0, 0.0]), ..Default::default() }).unwrap();
        let [x, _, w, h] = place(&d, r);
        assert!(x <= FAR && w >= 1.0 && h >= 1.0);
        // Ni se mezcla ni se recorta, ni se mueve estando bloqueada.
        d.layer_set(r, LayerProps { clip: Some(true), blend: Some(BlendMode::Screen), locked: Some(true), ..Default::default() }).unwrap();
        let l = d.sprite.layer(r).unwrap();
        assert!(!l.clip && l.blend == BlendMode::Normal);
        assert_eq!(d.layer_set(r, LayerProps { place: Some([0.0; 4]), ..Default::default() }), Err(Error::Locked));
    }

    #[test]
    fn follows_the_sprite() {
        let mut d = doc(8, 4, 1);
        let a = first(&d);
        let r = d.add_reference(a, "foto".into(), png(&strip())).unwrap();
        d.layer_set(r, LayerProps { place: Some([1.0, 0.0, 3.0, 2.0]), ..Default::default() }).unwrap();
        let check = |d: &mut Document, want: [f64; 4]| {
            assert_eq!(place(d, r), want);
            d.undo();
            assert_eq!(place(d, r), [1.0, 0.0, 3.0, 2.0]);
        };
        d.set_subdivision(2).unwrap();
        check(&mut d, [2.0, 0.0, 6.0, 4.0]);
        d.resize_sprite(16, 4).unwrap();
        check(&mut d, [2.0, 0.0, 6.0, 2.0]);
        d.resize_canvas(2, 1, 0, 0).unwrap();
        check(&mut d, [3.0, 1.0, 3.0, 2.0]);
        d.flip(true, None).unwrap();
        check(&mut d, [4.0, 0.0, 3.0, 2.0]);
        d.flip(false, None).unwrap();
        check(&mut d, [1.0, 2.0, 3.0, 2.0]);
        d.rotate(1);
        check(&mut d, [2.0, 1.0, 2.0, 3.0]);
        d.rotate(2);
        check(&mut d, [4.0, 2.0, 3.0, 2.0]);
        d.rotate(3);
        check(&mut d, [0.0, 4.0, 2.0, 3.0]);
        // El modo de color no la toca.
        d.set_color_mode(ColorMode::Grayscale, false);
        assert_eq!(d.sprite.layer(r).unwrap().reference.as_ref().unwrap().pixels().unwrap(), strip());
    }

    /// Girar y voltear el sprite gira y voltea la imagen como si estuviera pintada.
    #[test]
    fn turns_with_the_sprite() {
        for path in [vec![1], vec![9, 1], vec![1, 9], vec![8, 3, 9, 1], vec![2, 8], vec![3, 3, 9]] {
            let mut d = doc(3, 2, 1);
            let a = first(&d);
            let img = strip();
            for y in 0..2 {
                for x in 0..3 {
                    dot(&mut d, a, x, y, img.get(x, y).unwrap());
                }
            }
            let r = d.add_reference(a, "foto".into(), png(&img)).unwrap();
            for &op in &path {
                match op {
                    8 => d.flip(true, None).unwrap(),
                    9 => d.flip(false, None).unwrap(),
                    q => d.rotate(q),
                }
            }
            let got = d.sprite.layer(r).unwrap().reference.as_ref().unwrap().pixels().unwrap();
            assert_eq!((got.width, got.height), (d.sprite.width, d.sprite.height), "{path:?}");
            assert_eq!(got.data, seen(&d), "{path:?}");
        }
    }

    #[test]
    fn is_saved_and_opened() {
        let mut d = doc(8, 4, 1);
        let a = first(&d);
        let r = d.add_reference(a, "foto".into(), png(&strip())).unwrap();
        d.layer_set(r, LayerProps { place: Some([1.5, -2.25, 30.0, 20.0]), opacity: Some(77), ..Default::default() }).unwrap();
        d.rotate(1);
        d.flip(true, None).unwrap();
        let back = again(&mut d);
        let (was, now) = (&d.sprite.s.layers[0], &back.sprite.s.layers[0]);
        assert_eq!((now.kind, now.opacity, now.name.as_str()), (LayerKind::Reference, 77, "foto"));
        let (was, now) = (was.reference.as_ref().unwrap(), now.reference.as_ref().unwrap());
        assert_eq!(was, now);
        assert_eq!(was.png, now.png, "la misma PNG, byte a byte");
        assert!(back.sprite.images.is_empty(), "no es una imagen del dibujo");
        // Una copia de seguridad también la lleva.
        assert_eq!(crate::open_bytes(&d.backup_bytes().unwrap(), 9).unwrap().sprite.s.layers.len(), 2);
    }

    fn manifest(bytes: &[u8]) -> serde_json::Value {
        let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
        serde_json::from_reader(z.by_name("manifest.json").unwrap()).unwrap()
    }

    #[test]
    fn only_files_with_one_need_a_newer_version() {
        let mut d = doc(4, 4, 1);
        let a = first(&d);
        dot(&mut d, a, 0, 0, RED);
        let m = manifest(&d.save_bytes().unwrap());
        assert_eq!(m["format_version"], 1);
        assert!(m["layers"][0].get("reference").is_none());
        d.add_reference(a, "foto".into(), red(2, 2)).unwrap();
        assert_eq!(manifest(&d.save_bytes().unwrap())["format_version"], 2);
    }

    #[test]
    fn is_kept_in_ase() {
        for mode in [ColorMode::Rgba, ColorMode::Grayscale, ColorMode::Indexed] {
            let mut d = doc(8, 4, 1);
            let a = first(&d);
            dot(&mut d, a, 0, 0, RED);
            d.frame_add(0, true);
            let r = d.add_reference(a, "foto".into(), png(&strip())).unwrap();
            d.layer_set(r, LayerProps { place: Some([1.5, -2.25, 30.0, 20.5]), opacity: Some(77), visible: Some(false), ..Default::default() }).unwrap();
            d.set_color_mode(mode, false);
            let before = seen(&d);
            let back = crate::open_bytes(&crate::ase::save(&d.sprite, false).unwrap(), 9).unwrap();
            back.sprite.validate().unwrap();
            assert!(back.lost.is_empty(), "{:?}", back.lost);
            assert_eq!(seen(&back), before, "{mode:?}");
            assert_eq!(names(&back), ["foto", "Capa 1"]);
            let l = &back.sprite.s.layers[0];
            assert_eq!((l.kind, l.opacity, l.visible, place(&back, l.id)), (LayerKind::Reference, 77, false, [1.5, -2.25, 30.0, 20.5]));
            let img = l.reference.as_ref().unwrap().pixels().unwrap();
            assert_eq!((img.width, img.height, img.get(1, 1)), (3, 2, Some(TRANSPARENT)), "{mode:?}");
        }
    }

    #[test]
    fn ase_in_pixels_halves_its_place() {
        let mut d = doc(8, 4, 2);
        let a = first(&d);
        let r = d.add_reference(a, "foto".into(), red(4, 4)).unwrap();
        d.layer_set(r, LayerProps { place: Some([2.0, 4.0, 10.0, 6.0]), ..Default::default() }).unwrap();
        d.rotate(2);
        let [x, y, w, h] = place(&d, r);
        let back = crate::open_bytes(&crate::ase::save(&d.sprite, true).unwrap(), 9).unwrap();
        assert_eq!(place(&back, first(&back)), [x / 2.0, y / 2.0, w / 2.0, h / 2.0]);
    }

    #[test]
    fn is_copied_to_another_sprite() {
        let mut d = doc(8, 8, 1);
        let a = first(&d);
        let r = d.add_reference(a, "foto".into(), red(4, 4)).unwrap();
        let clip = d.copy_layers(&[r]).unwrap();
        let mut other = doc(16, 8, 2);
        let o = first(&other);
        other.paste_clip(&clip, &[o], 0).unwrap();
        let l = other.sprite.s.layers.iter().find(|l| l.kind == LayerKind::Reference).unwrap();
        // 4×4 píxeles en el centro de un lienzo de 32×16 sub-píxeles.
        assert_eq!(l.reference.as_ref().unwrap().place(), [12.0, 4.0, 8.0, 8.0]);
        other.sprite.validate().unwrap();
        // Copiar frames no la arrastra.
        let frames = d.copy_frames(0, 0).unwrap();
        let mut third = doc(8, 8, 1);
        third.paste_clip(&frames, &[], 0).unwrap();
        assert!(third.sprite.s.layers.iter().all(|l| l.kind == LayerKind::Image));
    }

    #[test]
    fn claude_sees_it_and_cannot_paint_on_it() {
        let mut d = doc(8, 8, 2);
        let a = first(&d);
        let r = d.add_reference(a, "foto".into(), red(4, 4)).unwrap();
        let cx = crate::mcp::Ctx { layer: Some(r), frame: 0 };
        let info = crate::mcp::info(&d, cx);
        let l = info["layers"].as_array().unwrap().iter().find(|l| l["id"] == r).unwrap();
        assert_eq!(l["kind"], "reference");
        assert_eq!(l["reference"], json!({ "x": 2.0, "y": 2.0, "width": 4.0, "height": 4.0, "image_width": 4, "image_height": 4 }));
        assert!(info["layers"].as_array().unwrap().iter().find(|l| l["id"] == a).unwrap().get("reference").is_none());
        // Con ella activa, se dibuja en la capa de imagen.
        crate::mcp::call(&mut d, "set_pixels", &json!({ "pixels": [{ "x": 0, "y": 0, "color": "#0000ff" }] }), cx).unwrap();
        assert_eq!(d.pick(0, 0, 0), BLUE);
        let e = crate::mcp::call(&mut d, "set_pixels", &json!({ "layer": "foto", "pixels": [{ "x": 0, "y": 0, "color": "#0000ff" }] }), cx).unwrap_err();
        assert!(e.contains("referencia"), "{e}");
        crate::mcp::call(&mut d, "set_layer", &json!({ "layer": "foto", "opacity": 20, "blend": "multiply" }), cx).unwrap();
        crate::mcp::call(&mut d, "read_pixels", &json!({}), cx).unwrap();
    }
}
