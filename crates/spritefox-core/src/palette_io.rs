//! Paletas en archivo: .gpl (GIMP), .pal (texto JASC), .hex y los colores de
//! una imagen PNG.

use crate::document::{Document, Error};
use crate::model::*;

const MAX: usize = 256;

/// Lee una paleta; el formato se reconoce por el contenido.
pub fn read(bytes: &[u8]) -> Result<Vec<Rgba>, Error> {
    let bad = |m: &str| Error::Invalid(m.into());
    let colors = if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        from_image(&crate::format::decode_png(bytes).map_err(|e| bad(&e.to_string()))?)?
    } else {
        let text = std::str::from_utf8(bytes).map_err(|_| bad("No es una paleta que SpriteFox sepa leer: usa .gpl, .pal de texto, .hex o una PNG."))?;
        let text = text.trim_start_matches('\u{feff}').trim_start();
        let mut lines = text.lines().map(str::trim);
        if text.starts_with("GIMP Palette") {
            lines.skip(1).filter_map(|l| rgb(l, false)).collect()
        } else if text.starts_with("JASC-PAL") {
            lines.by_ref().take(3).for_each(drop);
            lines.filter_map(|l| rgb(l, true)).collect()
        } else {
            let mut out = Vec::new();
            for l in lines.filter(|l| !l.is_empty() && !l.starts_with(';') && !l.starts_with("//")) {
                let h = l.trim_start_matches('#');
                let c = (h.len() == 6 || h.len() == 8).then(|| hex_to_rgba(&format!("#{h}"))).flatten();
                out.push(c.ok_or_else(|| bad("No es una paleta que SpriteFox sepa leer: usa .gpl, .pal de texto, .hex o una PNG."))?);
            }
            out
        }
    };
    if colors.is_empty() {
        return Err(bad("La paleta no tiene ningún color."));
    }
    if colors.len() > MAX {
        return Err(bad("La paleta tiene más de 256 colores."));
    }
    Ok(colors)
}

/// «255 128 0 Nombre». Con `alpha`, un cuarto número es el alfa.
fn rgb(line: &str, alpha: bool) -> Option<Rgba> {
    let mut n = line.split_whitespace();
    let mut next = || n.next()?.parse::<u8>().ok();
    let c = [next()?, next()?, next()?];
    let a = if alpha { next().unwrap_or(255) } else { 255 };
    Some([c[0], c[1], c[2], a])
}

/// Los colores distintos de la imagen, en orden de lectura.
fn from_image(img: &Image) -> Result<Vec<Rgba>, Error> {
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for p in img.data.chunks_exact(4).filter(|p| p[3] > 0) {
        let c = [p[0], p[1], p[2], p[3]];
        if seen.insert(c) {
            out.push(c);
            if out.len() > MAX {
                return Err(Error::Invalid("La imagen tiene más de 256 colores: no sirve de paleta.".into()));
            }
        }
    }
    Ok(out)
}

/// Escribe la paleta como «gpl», «pal» o «hex». Solo .hex guarda el alfa.
pub fn write(colors: &[Rgba], format: &str, name: &str) -> String {
    let mut out = String::new();
    match format {
        "gpl" => {
            let name: String = name.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
            out += &format!("GIMP Palette\nName: {name}\nColumns: 8\n#\n");
            for (i, c) in colors.iter().enumerate() {
                out += &format!("{:3} {:3} {:3}\tColor {i}\n", c[0], c[1], c[2]);
            }
        }
        "pal" => {
            out += &format!("JASC-PAL\r\n0100\r\n{}\r\n", colors.len());
            for c in colors {
                out += &format!("{} {} {}\r\n", c[0], c[1], c[2]);
            }
        }
        _ => {
            for c in colors {
                let h = rgba_to_hex(*c);
                let h = h.trim_start_matches('#');
                out += if c[3] == 255 { &h[..6] } else { h };
                out.push('\n');
            }
        }
    }
    out
}

impl Document {
    /// Los colores del dibujo (todas las capas y frames), del más usado al que menos.
    pub fn used_colors(&self) -> Result<Vec<Rgba>, Error> {
        let mut n: std::collections::HashMap<Rgba, usize> = Default::default();
        for id in crate::cels::image_offsets(&self.sprite).keys() {
            let Some(img) = self.sprite.images.get(id) else { continue };
            for p in img.data.chunks_exact(4).filter(|p| p[3] > 0) {
                *n.entry([p[0], p[1], p[2], p[3]]).or_default() += 1;
            }
        }
        if n.len() > MAX {
            return Err(Error::Invalid("El dibujo tiene más de 256 colores: no caben en una paleta.".into()));
        }
        let mut out: Vec<(Rgba, usize)> = n.into_iter().collect();
        out.sort_by_key(|&(c, k)| (std::cmp::Reverse(k), c));
        Ok(out.into_iter().map(|(c, _)| c).collect())
    }

    /// Añade los colores que falten: detrás del color `after` (en su mismo
    /// grupo) o al final. Devuelve cuántos ha añadido.
    pub fn palette_extend(&mut self, after: Option<usize>, colors: &[Rgba]) -> Result<usize, Error> {
        let gray = self.sprite.color_mode == ColorMode::Grayscale;
        let mut add: Vec<Rgba> = Vec::new();
        for &c in colors {
            let c = if gray { crate::color_mode::to_gray(c) } else { c };
            if !add.contains(&c) && !self.sprite.s.palette.contains(&c) {
                add.push(c);
            }
        }
        let len = self.sprite.s.palette.len();
        if len + add.len() > MAX {
            return Err(Error::Invalid("La paleta admite como mucho 256 colores.".into()));
        }
        let n = add.len();
        self.palette_change(
            "añadir colores a la paleta",
            |s| match after.filter(|&i| i < len) {
                Some(i) => {
                    s.palette.splice(i + 1..i + 1, add);
                    s.palette_groups.iter_mut().filter(|g| g.start > i).for_each(|g| g.start += n);
                }
                None => s.palette.extend(add),
            },
            |c, _| c,
        );
        Ok(n)
    }

    /// Cambia la paleta entera (y se pierden sus grupos). En indexado, los
    /// píxeles de los colores que ya no están pasan al más parecido.
    pub fn palette_load(&mut self, colors: &[Rgba]) -> Result<(), Error> {
        self.palette_load_groups(colors, &[])
    }

    /// Como `palette_load`, con sus grupos: el nombre y la posición donde empieza cada uno.
    pub fn palette_load_groups(&mut self, colors: &[Rgba], groups: &[(String, usize)]) -> Result<(), Error> {
        if colors.is_empty() || colors.len() > MAX {
            return Err(Error::Invalid("Una paleta tiene entre 1 y 256 colores.".into()));
        }
        let mut at = 0;
        let mut heads = Vec::new();
        for (name, start) in groups.iter().take(crate::palette_groups::MAX_GROUPS) {
            at = (*start).clamp(at, colors.len());
            heads.push(PaletteGroup { id: self.ids.next_id(), name: crate::palette_groups::clean_name(name)?, start: at });
        }
        let groups = heads;
        self.palette_change(
            "cargar paleta",
            |s| {
                s.palette = colors.to_vec();
                s.palette_groups = groups;
            },
            |c, new| crate::color_mode::nearest(new, c),
        );
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::Background;
    const A: Rgba = [255, 0, 10, 255];
    const B: Rgba = [1, 2, 3, 255];

    #[test]
    fn what_is_written_reads_back() {
        for f in ["gpl", "pal", "hex"] {
            assert_eq!(read(write(&[A, B, A], f, "Mi\npaleta").as_bytes()).unwrap(), [A, B, A], "{f}");
        }
        assert_eq!(read(write(&[[1, 2, 3, 128]], "hex", "").as_bytes()).unwrap(), [[1, 2, 3, 128]]);
    }

    #[test]
    fn reads_what_others_write() {
        assert_eq!(read(b"GIMP Palette\r\nName: x\r\nColumns: 4\r\n# hola\r\n255   0  10  Rojo vivo\r\n  1 2 3\r\n").unwrap(), [A, B]);
        assert_eq!(read(b"\xef\xbb\xbfJASC-PAL\r\n0100\r\n2\r\n255 0 10\r\n1 2 3 255\r\n").unwrap(), [A, B]);
        assert_eq!(read(b";Paint.NET\nff000a\n\n#010203\n").unwrap(), [A, B]);
        let mut img = Image::new(3, 1);
        img.set(0, 0, A);
        img.set(2, 0, B);
        assert_eq!(read(&crate::format::encode_png(&img.data, 3, 1).unwrap()).unwrap(), [A, B]);
        for no in [&b""[..], b"hola que tal", b"GIMP Palette\nnada", &[0xff, 0xfe, 0x00], b"\x89PNG rota", "ñandú".as_bytes()] {
            assert!(read(no).is_err(), "{no:?}");
        }
        assert!(read("000000\n".repeat(257).as_bytes()).is_err());
    }

    #[test]
    fn loading_replaces_and_recolours_indexed() {
        let mut d = Document::new(2, 1, ColorMode::Indexed, Background::Black, 1, 1).unwrap();
        d.palette_group_add("g", Some(1)).unwrap();
        let old = d.sprite.s.palette.clone();
        d.palette_load(&[B, [255, 255, 255, 255]]).unwrap();
        assert_eq!((d.sprite.s.palette.len(), d.sprite.s.palette_groups.len()), (2, 0));
        assert_eq!(d.pick(0, 0, 0), B);
        d.undo();
        assert_eq!((d.sprite.s.palette.clone(), d.sprite.s.palette_groups.len()), (old, 1));
        assert_eq!(d.pick(0, 0, 0), [0, 0, 0, 255]);
        assert!(d.palette_load(&[]).is_err());
    }

    #[test]
    fn loading_brings_its_groups() {
        let mut d = Document::new(2, 1, ColorMode::Rgba, Background::Transparent, 1, 1).unwrap();
        let g = |d: &Document| d.sprite.s.palette_groups.iter().map(|g| (g.name.clone(), g.start)).collect::<Vec<_>>();
        d.palette_load_groups(&[A, B], &[("Piel".into(), 1), ("Vacío".into(), 9)]).unwrap();
        assert_eq!(g(&d), [("Piel".to_string(), 1), ("Vacío".to_string(), 2)]);
        assert!(d.palette_load_groups(&[A], &[("  ".into(), 0)]).is_err());
        d.undo();
        assert!(g(&d).is_empty());
    }

    #[test]
    fn extending_skips_repeats_and_stays_in_the_group() {
        let mut d = Document::new(2, 1, ColorMode::Rgba, Background::Transparent, 1, 1).unwrap();
        let c = |n: u8| [n, n, n, 255];
        d.palette_load_groups(&[c(0), c(1), c(2)], &[("g".into(), 2), ("vacío".into(), 3)]).unwrap();
        assert_eq!(d.palette_extend(Some(1), &[c(1), c(5), c(5), c(6)]).unwrap(), 2);
        assert_eq!(d.sprite.s.palette, [c(0), c(1), c(5), c(6), c(2)]);
        assert_eq!(d.sprite.s.palette_groups.iter().map(|g| g.start).collect::<Vec<_>>(), [4, 5]);
        d.undo();
        assert_eq!(d.sprite.s.palette.len(), 3);
        // Detrás del último de un grupo, aunque el siguiente esté vacío.
        d.palette_extend(Some(2), &[c(7)]).unwrap();
        assert_eq!(d.sprite.s.palette_groups.iter().map(|g| g.start).collect::<Vec<_>>(), [2, 4]);
        assert_eq!(d.palette_extend(None, &[c(7)]).unwrap(), 0);
        let many: Vec<Rgba> = (0..=255u8).map(|n| [n, 1, 0, 255]).collect();
        assert!(d.palette_extend(None, &many).is_err());
    }

    #[test]
    fn used_colours_most_used_first() {
        let mut d = Document::new(3, 1, ColorMode::Rgba, Background::Transparent, 1, 1).unwrap();
        assert!(d.used_colors().unwrap().is_empty());
        let id = *crate::cels::image_offsets(&d.sprite).keys().next().unwrap_or(&0);
        if id == 0 {
            // Sin cel todavía: un fondo negro sí lo tiene.
            d = Document::new(3, 1, ColorMode::Rgba, Background::Black, 1, 1).unwrap();
        }
        let id = *crate::cels::image_offsets(&d.sprite).keys().next().unwrap();
        let img = d.sprite.images.get_mut(&id).unwrap();
        for (x, c) in [(0, A), (1, B), (2, B)] {
            img.set(x, 0, c);
        }
        assert_eq!(d.used_colors().unwrap(), [B, A]);
    }
}
