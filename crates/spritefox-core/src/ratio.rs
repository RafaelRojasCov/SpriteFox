//! Relación de aspecto de los píxeles: con qué ancho y alto se ve cada uno.
//! Los píxeles del sprite no cambian; cambia cómo se enseñan y, si se pide,
//! cómo se exportan.

use crate::document::{Document, Error};
use crate::history::{Entry, Op};

/// Cuadrados, el doble de anchos y el doble de altos.
pub const PIXEL_RATIOS: [(u8, u8); 3] = [(1, 1), (2, 1), (1, 2)];

/// La relación equivalente de las que hay (4:2 es 2:1), o None. Con un cero, como
/// en los `.ase` que no la dicen, es 1:1.
pub fn known((w, h): (u8, u8)) -> Option<(u8, u8)> {
    if w == 0 || h == 0 {
        return Some((1, 1));
    }
    let same = |&(a, b): &(u8, u8)| w as u32 * b as u32 == h as u32 * a as u32;
    PIXEL_RATIOS.into_iter().find(same)
}

impl Document {
    pub fn set_pixel_ratio(&mut self, to: (u8, u8)) -> Result<(), Error> {
        if !PIXEL_RATIOS.contains(&to) {
            return Err(Error::Invalid("La relación de los píxeles es 1:1, 2:1 o 1:2.".into()));
        }
        let before = self.sprite.pixel_ratio;
        if before == to {
            return Ok(());
        }
        // Lo que esté flotando se queda puesto: es un paso aparte.
        self.float_drop();
        self.sprite.pixel_ratio = to;
        self.history.push(Entry { label: "relación de píxel".into(), ops: vec![Op::PixelRatio { before, after: to }] });
        self.changed();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::Background;
    use crate::export::{self, ExportOpts};
    use crate::model::{ColorMode, Rgba};
    use crate::{ase, open_bytes};
    use std::io::{Cursor, Read, Write};

    const RED: Rgba = [255, 0, 0, 255];

    fn doc(sub: u8) -> Document {
        let mut d = Document::new(4, 3, ColorMode::Rgba, Background::Transparent, sub, 7).unwrap();
        let l = d.sprite.s.layers[0].id;
        d.set_pixels(l, 0, &[(1, 2, RED)], "x").unwrap();
        d
    }

    /// El archivo, con su manifiesto retocado.
    fn patched(bytes: &[u8], f: impl Fn(&mut serde_json::Value)) -> Vec<u8> {
        let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
        let mut out = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for i in 0..zip.len() {
            let mut e = zip.by_index(i).unwrap();
            let name = e.name().unwrap().into_owned();
            let mut data = Vec::new();
            e.read_to_end(&mut data).unwrap();
            if name == "manifest.json" {
                let mut m: serde_json::Value = serde_json::from_slice(&data).unwrap();
                f(&mut m);
                data = serde_json::to_vec(&m).unwrap();
            }
            out.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
            out.write_all(&data).unwrap();
        }
        out.finish().unwrap().into_inner()
    }

    #[test]
    fn it_changes_no_pixels_and_undoes_in_one_step() {
        let mut d = doc(2);
        let images = d.sprite.images.clone();
        d.mark_saved();
        let steps = d.history.undo.len();
        d.set_pixel_ratio((2, 1)).unwrap();
        assert!(d.is_dirty());
        assert_eq!(d.meta().pixel_ratio, (2, 1));
        assert_eq!((d.sprite.images.clone(), d.history.undo.len()), (images, steps + 1));
        // Otra vez lo mismo no es un paso.
        d.set_pixel_ratio((2, 1)).unwrap();
        assert_eq!(d.history.undo.len(), steps + 1);
        d.set_pixel_ratio((1, 2)).unwrap();
        assert_eq!(d.undo().as_deref(), Some("relación de píxel"));
        assert_eq!(d.sprite.pixel_ratio, (2, 1));
        d.undo();
        assert_eq!(d.sprite.pixel_ratio, (1, 1));
        assert!(!d.is_dirty());
        d.redo();
        assert_eq!(d.sprite.pixel_ratio, (2, 1));
        assert!(d.set_pixel_ratio((3, 2)).is_err() && d.set_pixel_ratio((0, 1)).is_err());
        d.sprite.validate().unwrap();
        // Aguanta los cambios que reescriben el sprite, en los dos sentidos.
        d.set_subdivision(3).unwrap();
        d.rotate(1);
        assert_eq!(d.sprite.pixel_ratio, (2, 1));
        d.undo();
        assert_eq!(d.sprite.pixel_ratio, (2, 1));
    }

    #[test]
    fn spritefox_files_keep_it_and_old_ones_open() {
        let mut d = doc(1);
        let plain = d.save_bytes().unwrap();
        // Sin tocarla, el archivo queda como siempre.
        patched(&plain, |m| assert!(m["sprite"].get("pixel_ratio").is_none()));
        assert_eq!(open_bytes(&plain, 1).unwrap().sprite.pixel_ratio, (1, 1));
        for r in PIXEL_RATIOS {
            d.set_pixel_ratio(r).unwrap();
            assert_eq!(open_bytes(&d.save_bytes().unwrap(), 1).unwrap().sprite.pixel_ratio, r);
            assert_eq!(open_bytes(&d.backup_bytes().unwrap(), 1).unwrap().sprite.pixel_ratio, r);
        }
        // Retocado a mano: una que no hay es 1:1.
        for bad in [[7, 5], [0, 0]] {
            let b = patched(&plain, |m| m["sprite"]["pixel_ratio"] = serde_json::json!(bad));
            assert_eq!(open_bytes(&b, 1).unwrap().sprite.pixel_ratio, (1, 1));
        }
    }

    #[test]
    fn ase_files_keep_it() {
        let mut d = doc(1);
        for r in PIXEL_RATIOS {
            d.set_pixel_ratio(r).unwrap();
            let back = open_bytes(&ase::save(&d.sprite, false).unwrap(), 1).unwrap();
            assert_eq!((back.sprite.pixel_ratio, back.lost.len()), (r, 0));
        }
        let mut file = ase::save(&d.sprite, false).unwrap();
        // Ancho y alto del píxel, en la cabecera.
        assert_eq!(file[34..36], [1, 2]);
        for (header, ratio, lost) in [([0, 0], (1, 1), 0), ([4, 2], (2, 1), 0), ([5, 3], (1, 1), 1)] {
            file[34..36].copy_from_slice(&header);
            let back = open_bytes(&file, 1).unwrap();
            assert_eq!((back.sprite.pixel_ratio, back.lost.len()), (ratio, lost), "{header:?}");
        }
    }

    #[test]
    fn exporting_applies_it_or_not() {
        let mut d = doc(1);
        let o = |apply_ratio| ExportOpts { scale: 3, pixel_resolution: false, apply_ratio };
        let size = |d: &Document, a| {
            let (_, w, h) = export::frame_rgba(&d.sprite, 0, o(a));
            (w, h)
        };
        assert_eq!((size(&d, false), size(&d, true)), ((12, 9), (12, 9)));
        d.set_pixel_ratio((2, 1)).unwrap();
        assert_eq!((size(&d, false), size(&d, true)), ((12, 9), (24, 9)));
        // El píxel (1, 2) ocupa de (6, 6) a (11, 8).
        let img = crate::format::decode_png(&export::png(&d.sprite, 0, o(true)).unwrap()).unwrap();
        for (x, y, on) in [(6, 6, true), (11, 8, true), (5, 6, false), (12, 8, false), (6, 5, false)] {
            assert_eq!(img.get(x, y) == Some(RED), on, "{x},{y}");
        }
        d.set_pixel_ratio((1, 2)).unwrap();
        assert_eq!(size(&d, true), (12, 18));
        let gif = export::gif(&d.sprite, &[0], o(true)).unwrap();
        assert_eq!(gif[6..10], [12, 0, 18, 0]);
        let (png, json) = export::sheet(&d.sprite, &[0, 0], export::SheetLayout::Vertical, 1, false, o(true), "a.png").unwrap();
        let s = crate::format::decode_png(&png).unwrap();
        assert_eq!((s.width, s.height), (12, 37));
        assert!(json.contains("\"h\": 18"), "{json}");
    }
}
