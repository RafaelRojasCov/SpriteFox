//! Animaciones que vienen de fuera: cortar un sprite sheet y abrir un GIF.

use crate::document::{Background, Document, Error};
use crate::format::FormatError;
use crate::model::*;
use serde::Deserialize;
use std::io::Cursor;

/// Cómo se corta la hoja, en píxeles de la imagen.
#[derive(Clone, Copy, Debug, Deserialize)]
pub struct Slice {
    /// Esquina de la primera celda.
    pub x: u32,
    pub y: u32,
    /// Tamaño de cada celda.
    pub w: u32,
    pub h: u32,
    /// Hueco entre celdas.
    #[serde(default)]
    pub gap_x: u32,
    #[serde(default)]
    pub gap_y: u32,
    /// Columna a columna en vez de fila a fila.
    #[serde(default)]
    pub by_columns: bool,
    /// Sin las celdas transparentes.
    #[serde(default)]
    pub skip_empty: bool,
    #[serde(default = "hundred")]
    pub duration_ms: u16,
}

fn hundred() -> u16 {
    100
}

impl Slice {
    /// Celdas enteras que caben a lo ancho y a lo alto.
    fn grid(&self, width: u32, height: u32) -> (u32, u32) {
        let fit = |space: u32, at: u32, size: u32, gap: u32| if size == 0 || at.saturating_add(size) > space { 0 } else { (space - at - size) / (size + gap) + 1 };
        (fit(width, self.x, self.w, self.gap_x), fit(height, self.y, self.h, self.gap_y))
    }
}

/// Más de esto no cabría en la memoria del motor.
pub(crate) const MAX_BYTES: u64 = 1 << 30;
const MAX_FRAMES: u32 = 4096;

fn check_size(w: u32, h: u32, frames: u64) -> Result<(), Error> {
    if (w as u64 * h as u64 * 4).saturating_mul(frames) > MAX_BYTES {
        return Err(Error::Invalid(format!("Son demasiados frames para ese tamaño ({frames} de {w}×{h}).")));
    }
    Ok(())
}

impl Document {
    /// Sprite nuevo con una imagen por frame, todas del mismo tamaño.
    pub fn from_frames(w: u32, h: u32, frames: Vec<(Image, u16)>, seed: u64) -> Result<Document, Error> {
        if frames.is_empty() {
            return Err(Error::Invalid("No hay ningún frame que abrir.".into()));
        }
        let mut d = Document::new(w, h, ColorMode::Rgba, Background::Transparent, 1, seed)?;
        let layer = d.sprite.s.layers[0].id;
        d.sprite.s.frames.clear();
        for (f, (image, duration_ms)) in frames.into_iter().enumerate() {
            d.sprite.s.frames.push(Frame { duration_ms: duration_ms.max(1) });
            if !image.is_empty() {
                let id = d.ids.next_id();
                d.sprite.images.insert(id, image);
                d.sprite.s.cels.insert((layer, f as FrameIdx), Cel { image: id, x: 0, y: 0, opacity: 255 });
            }
        }
        d.mark_saved();
        Ok(d)
    }

    /// Las celdas de la hoja (lo que se ve en el primer frame), en orden.
    fn cells(&self, o: &Slice) -> Vec<Image> {
        let sp = &self.sprite;
        let (cols, rows) = o.grid(sp.width, sp.height);
        let mut data = Vec::new();
        crate::render::composite(sp, 0, &mut data);
        let cell = |c: u32, r: u32| {
            let (x, y) = (o.x + c * (o.w + o.gap_x), o.y + r * (o.h + o.gap_y));
            let mut img = Image { width: o.w, height: o.h, data: Vec::with_capacity((o.w * o.h * 4) as usize) };
            for ty in y..y + o.h {
                let at = ((ty * sp.width + x) * 4) as usize;
                img.data.extend_from_slice(&data[at..at + (o.w * 4) as usize]);
            }
            img
        };
        let at: Vec<(u32, u32)> = if o.by_columns {
            (0..cols).flat_map(|c| (0..rows).map(move |r| (c, r))).collect()
        } else {
            (0..rows).flat_map(|r| (0..cols).map(move |c| (c, r))).collect()
        };
        at.into_iter().map(|(c, r)| cell(c, r)).filter(|i| !o.skip_empty || !i.is_empty()).collect()
    }

    /// Columnas, filas y frames que saldrían de cortar la hoja.
    pub fn slice_info(&self, o: &Slice) -> (u32, u32, u32) {
        let (cols, rows) = o.grid(self.sprite.width, self.sprite.height);
        let n = if o.skip_empty && cols * rows <= MAX_FRAMES { self.cells(o).len() as u32 } else { cols * rows };
        (cols, rows, n)
    }

    /// Corta la hoja en un sprite nuevo, con un frame por celda.
    pub fn slice(&self, o: &Slice, seed: u64) -> Result<Document, Error> {
        let (cols, rows) = o.grid(self.sprite.width, self.sprite.height);
        if cols * rows > MAX_FRAMES {
            return Err(Error::Invalid(format!("Son demasiados frames: {}. Como mucho, {MAX_FRAMES}.", cols * rows)));
        }
        let frames = self.cells(o);
        if frames.is_empty() {
            return Err(Error::Invalid("Con esas medidas no sale ningún frame.".into()));
        }
        check_size(o.w, o.h, frames.len() as u64)?;
        Document::from_frames(o.w, o.h, frames.into_iter().map(|i| (i, o.duration_ms)).collect(), seed)
    }
}

/// Una animación a partir de imágenes sueltas: cada una, un frame. El sprite
/// mide lo que la más ancha y la más alta; las demás van centradas.
pub fn open_sequence(files: &[&[u8]], duration_ms: u16, seed: u64) -> Result<Document, FormatError> {
    if files.len() > MAX_FRAMES as usize {
        return Err(FormatError(format!("Son demasiadas imágenes: {}. Como mucho, {MAX_FRAMES}.", files.len())));
    }
    let mut images = Vec::with_capacity(files.len());
    let (mut w, mut h) = (0, 0);
    for bytes in files {
        let sp = crate::open_bytes(bytes, seed)?.sprite;
        (w, h) = (w.max(sp.width), h.max(sp.height));
        // Antes de seguir acumulando.
        check_size(w, h, images.len() as u64 + 1).map_err(|e| FormatError(e.to_string()))?;
        let mut data = Vec::new();
        crate::render::composite(&sp, 0, &mut data);
        images.push(Image { width: sp.width, height: sp.height, data });
    }
    let frames = images
        .into_iter()
        .map(|img| {
            let at = ((w - img.width) as i32 / 2, (h - img.height) as i32 / 2);
            let img = if (img.width, img.height) == (w, h) { img } else { crate::cels::reframe(&img, at, w, h).0 };
            (img, duration_ms)
        })
        .collect();
    Document::from_frames(w, h, frames, seed).map_err(|e| FormatError(e.to_string()))
}

/// Abre un GIF: cada imagen, un frame, ya compuesto con las anteriores.
pub fn open_gif(bytes: &[u8], seed: u64) -> Result<Document, FormatError> {
    let bad = |_| FormatError("No es un GIF válido o está dañado.".into());
    let mut opts = gif::DecodeOptions::new();
    opts.set_color_output(gif::ColorOutput::RGBA);
    let mut dec = opts.read_info(Cursor::new(bytes)).map_err(bad)?;
    let (w, h) = (dec.width() as u32, dec.height() as u32);
    if w == 0 || h == 0 {
        return Err(FormatError("El GIF está vacío.".into()));
    }
    let mut canvas = Image::new(w, h);
    let mut frames: Vec<(Image, u16)> = Vec::new();
    while let Some(f) = dec.read_next_frame().map_err(bad)? {
        check_size(w, h, frames.len() as u64 + 1).map_err(|e| FormatError(e.to_string()))?;
        let before = (f.dispose == gif::DisposalMethod::Previous).then(|| canvas.clone());
        let (fw, fh, left, top) = (f.width as i32, f.height as i32, f.left as i32, f.top as i32);
        for y in 0..fh {
            for x in 0..fw {
                let i = ((y * fw + x) * 4) as usize;
                if f.buffer[i + 3] != 0 {
                    canvas.set(left + x, top + y, [f.buffer[i], f.buffer[i + 1], f.buffer[i + 2], 255]);
                }
            }
        }
        // Sin duración, o casi: la que usan los navegadores.
        let ms = if f.delay < 2 { 100 } else { (f.delay as u32 * 10).min(65535) as u16 };
        frames.push((canvas.clone(), ms));
        match f.dispose {
            gif::DisposalMethod::Background => {
                for y in top..top + fh {
                    for x in left..left + fw {
                        canvas.set(x, y, TRANSPARENT);
                    }
                }
            }
            gif::DisposalMethod::Previous => canvas = before.unwrap(),
            _ => {}
        }
    }
    Document::from_frames(w, h, frames, seed).map_err(|e| FormatError(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::export::{gif, ExportOpts};
    const RED: Rgba = [255, 0, 0, 255];
    const BLUE: Rgba = [0, 0, 255, 255];

    /// Hoja de 7×5: celdas de 2×2 con hueco de 1, desde (1, 0). 2×2 celdas; la última, vacía.
    fn sheet() -> Document {
        let mut img = Image::new(7, 5);
        for (x, y, c) in [(1, 0, RED), (4, 0, BLUE), (1, 3, [0, 255, 0, 255])] {
            for (dx, dy) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
                img.set(x + dx, y + dy, c);
            }
        }
        img.set(0, 0, [9, 9, 9, 255]);
        Document::from_images(vec![("hoja".into(), img)], 5).unwrap()
    }
    const CUT: Slice = Slice { x: 1, y: 0, w: 2, h: 2, gap_x: 1, gap_y: 1, by_columns: false, skip_empty: false, duration_ms: 80 };

    #[test]
    fn a_sheet_becomes_frames() {
        let s = sheet();
        assert_eq!(s.slice_info(&CUT), (2, 2, 4));
        let d = s.slice(&CUT, 1).unwrap();
        assert_eq!((d.sprite.width, d.sprite.height, d.sprite.s.frames.len(), d.sprite.s.frames[3].duration_ms), (2, 2, 4, 80));
        assert_eq!([0, 1, 2, 3].map(|f| d.pick(f, 1, 1)), [RED, BLUE, [0, 255, 0, 255], TRANSPARENT]);
        assert_eq!(d.sprite.s.cels.len(), 3, "la vacía no lleva cel");
        d.sprite.validate().unwrap();
        assert!(!d.is_dirty());
        let o = Slice { by_columns: true, skip_empty: true, ..CUT };
        assert_eq!(s.slice_info(&o), (2, 2, 3));
        let d = s.slice(&o, 1).unwrap();
        assert_eq!([0, 1, 2].map(|f| d.pick(f, 0, 0)), [RED, [0, 255, 0, 255], BLUE]);
    }

    #[test]
    fn loose_images_become_frames() {
        let png = |w, h, c| crate::export::png(&Document::from_images(vec![("a".into(), Image::filled(w, h, c))], 1).unwrap().sprite, 0, ExportOpts { scale: 1, pixel_resolution: false, apply_ratio: false }).unwrap();
        let (a, b, e) = (png(4, 2, RED), png(2, 4, BLUE), png(1, 1, TRANSPARENT));
        let d = open_sequence(&[&a, &b, &e], 60, 9).unwrap();
        assert_eq!((d.sprite.width, d.sprite.height, d.sprite.s.frames.len(), d.sprite.s.frames[2].duration_ms), (4, 4, 3, 60));
        // Centradas en el lienzo, del ancho de una y el alto de la otra.
        assert_eq!([(0, 0, 0), (0, 0, 1), (0, 3, 2), (1, 0, 0), (1, 1, 0), (1, 2, 3)].map(|(f, x, y)| d.pick(f, x, y)), [TRANSPARENT, RED, RED, TRANSPARENT, BLUE, BLUE]);
        assert_eq!(d.sprite.s.cels.len(), 2, "la vacía no lleva cel");
        d.sprite.validate().unwrap();
        assert!(!d.is_dirty());
        assert!(open_sequence(&[], 60, 9).is_err());
        assert!(open_sequence(&[&a, b"hola"], 60, 9).is_err());
    }

    #[test]
    fn cells_must_fit_whole() {
        let s = sheet();
        for (o, want) in [
            (Slice { x: 0, w: 7, h: 5, ..CUT }, (1, 1, 1)),
            (Slice { w: 8, ..CUT }, (0, 2, 0)),
            (Slice { w: 0, ..CUT }, (0, 2, 0)),
            (Slice { x: u32::MAX, ..CUT }, (0, 2, 0)),
        ] {
            assert_eq!(s.slice_info(&o), want, "{o:?}");
        }
        assert!(s.slice(&Slice { w: 8, ..CUT }, 1).is_err());
    }

    #[test]
    fn a_gif_comes_back_as_frames() {
        let mut d = sheet().slice(&CUT, 1).unwrap();
        d.frame_set_duration_range(1, 1, 250).unwrap();
        let bytes = gif(&d.sprite, &[0, 1, 2, 3], ExportOpts { scale: 2, pixel_resolution: false, apply_ratio: false }).unwrap();
        let r = crate::open_bytes(&bytes, 3).unwrap();
        assert_eq!((r.sprite.width, r.sprite.s.frames.len()), (4, 4));
        assert_eq!(r.sprite.s.frames.iter().map(|f| f.duration_ms).collect::<Vec<_>>(), [80, 250, 80, 80]);
        assert_eq!([0, 1, 2, 3].map(|f| r.pick(f, 3, 3)), [RED, BLUE, [0, 255, 0, 255], TRANSPARENT]);
        assert!(crate::open_bytes(&bytes[..20], 3).is_err());
        assert!(crate::open_bytes(b"GIF89a", 3).is_err());
    }

    #[test]
    fn gif_frames_build_on_each_other() {
        // 2×1: rojo a la izquierda; después, azul a la derecha con cada forma de retirar.
        let build = |dispose| {
            let mut out = Vec::new();
            let mut e = ::gif::Encoder::new(&mut out, 2, 1, &[]).unwrap();
            for (left, c, dispose) in [(0u16, RED, ::gif::DisposalMethod::Keep), (1, BLUE, dispose), (0, RED, ::gif::DisposalMethod::Keep)] {
                let mut px = c.to_vec();
                let mut f = ::gif::Frame::from_rgba(1, 1, &mut px);
                (f.left, f.dispose) = (left, dispose);
                e.write_frame(&f).unwrap();
            }
            drop(e);
            open_gif(&out, 1).unwrap()
        };
        for (dispose, third) in [(::gif::DisposalMethod::Keep, BLUE), (::gif::DisposalMethod::Background, TRANSPARENT), (::gif::DisposalMethod::Previous, TRANSPARENT)] {
            let d = build(dispose);
            assert_eq!((d.pick(0, 1, 0), d.pick(1, 0, 0), d.pick(1, 1, 0)), (TRANSPARENT, RED, BLUE));
            assert_eq!((d.pick(2, 0, 0), d.pick(2, 1, 0)), (RED, third), "{dispose:?}");
        }
    }
}
