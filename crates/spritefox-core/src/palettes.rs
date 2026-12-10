//! Las paletas que acompañan a la del sprite.
//!
//! La del sprite (`Structure::palette`, con sus grupos) es la que manda: en
//! indexado, la que pone los colores. Las demás solo están a mano: no se miran
//! entre ellas ni cambian el dibujo. Todas van en fila, y `palette_at` dice
//! cuántas hay antes de la del sprite. En esta API la del sprite es `SPRITE`.

use crate::document::{Document, Error};
use crate::model::*;
use crate::palette_groups::{sections, set_sections};

/// Como mucho, además de la del sprite.
pub const MAX_PALETTES: usize = 16;
const MAX_COLORS: usize = 256;
/// El id de la del sprite: los de las demás empiezan en 1.
pub const SPRITE: u32 = 0;

fn bad<T>(m: &str) -> Result<T, Error> {
    Err(Error::Invalid(m.into()))
}

pub(crate) fn clean_name(name: &str) -> Result<String, Error> {
    let n: String = name.trim().chars().take(64).collect();
    if n.is_empty() {
        return bad("Ponle un nombre a la paleta.");
    }
    Ok(n)
}

/// Quita el color `i` de una paleta que existe.
fn take(s: &mut Structure, id: u32, i: usize) {
    if id != SPRITE {
        if let Some(p) = s.palettes.iter_mut().find(|p| p.id == id) {
            p.colors.remove(i);
        }
        return;
    }
    s.palette.remove(i);
    for g in s.palette_groups.iter_mut().filter(|g| g.start > i) {
        g.start -= 1;
    }
}

/// Pone `c` en la posición `pos` de una sección; si la paleta ya lo tenía, lo
/// trae de donde estuviera. Devuelve su posición en la paleta.
fn put(s: &mut Structure, id: u32, section: usize, pos: usize, c: Rgba) -> usize {
    let mut secs = match s.palettes.iter().find(|p| p.id == id) {
        Some(p) => vec![(None, p.colors.clone())],
        None => sections(s),
    };
    let mut pos = pos.min(secs[section].1.len());
    if let Some((k, j)) = secs.iter().enumerate().find_map(|(k, sec)| sec.1.iter().position(|&x| x == c).map(|j| (k, j))) {
        secs[k].1.remove(j);
        if k == section && j < pos {
            pos -= 1;
        }
    }
    secs[section].1.insert(pos, c);
    let at = secs[..section].iter().map(|x| x.1.len()).sum::<usize>() + pos;
    match s.palettes.iter_mut().find(|p| p.id == id) {
        Some(p) => p.colors = secs.remove(0).1,
        None => set_sections(s, secs),
    }
    at
}

impl Document {
    fn palettes_edit(&mut self, label: &str, f: impl FnOnce(&mut Structure)) {
        self.float_drop();
        self.structural(label, vec![], |sp, _| f(&mut sp.s));
    }

    fn extra(&self, id: u32) -> Result<usize, Error> {
        self.sprite.s.palettes.iter().position(|p| p.id == id).ok_or_else(|| Error::Invalid("Esa paleta no existe.".into()))
    }

    fn colors_of(&self, id: u32) -> Result<&[Rgba], Error> {
        Ok(if id == SPRITE { &self.sprite.s.palette } else { &self.sprite.s.palettes[self.extra(id)?].colors })
    }

    /// Paleta nueva, detrás de todas. Devuelve su id.
    pub fn palettes_add(&mut self, name: &str, colors: &[Rgba]) -> Result<u32, Error> {
        let name = clean_name(name)?;
        if self.sprite.s.palettes.len() >= MAX_PALETTES {
            return bad("Un sprite admite como mucho 16 paletas, además de la suya.");
        }
        if colors.len() > MAX_COLORS {
            return bad("Una paleta admite como mucho 256 colores.");
        }
        let id = self.ids.next_id();
        self.palettes_edit("añadir paleta", |s| s.palettes.push(ExtraPalette { id, name, colors: colors.to_vec() }));
        Ok(id)
    }

    pub fn palettes_remove(&mut self, id: u32) -> Result<(), Error> {
        let k = self.extra(id)?;
        self.palettes_edit("quitar paleta", |s| {
            s.palettes.remove(k);
            if k < s.palette_at {
                s.palette_at -= 1;
            }
        });
        Ok(())
    }

    pub fn palettes_rename(&mut self, id: u32, name: &str) -> Result<(), Error> {
        let name = clean_name(name)?;
        let k = self.extra(id)?;
        self.palettes_edit("nombre de la paleta", |s| s.palettes[k].name = name);
        Ok(())
    }

    /// Lleva una paleta (también la del sprite) al puesto `to` de la fila,
    /// contado sin ella.
    pub fn palettes_move(&mut self, id: u32, to: usize) -> Result<(), Error> {
        let k = if id == SPRITE { None } else { Some(self.extra(id)?) };
        self.palettes_edit("mover paleta", |s| match k {
            None => s.palette_at = to.min(s.palettes.len()),
            Some(k) => {
                let mut row: Vec<Option<ExtraPalette>> = s.palettes.drain(..).map(Some).collect();
                row.insert(s.palette_at, None);
                let moved = row.remove(k + (k >= s.palette_at) as usize);
                row.insert(to.min(row.len()), moved);
                s.palette_at = row.iter().position(Option::is_none).unwrap_or(0);
                s.palettes = row.into_iter().flatten().collect();
            }
        });
        Ok(())
    }

    /// Esa paleta pasa a ser la del sprite, y la del sprite (sin sus grupos) a
    /// ser una de las demás, con el nombre `name`. Cada una sigue en su puesto.
    /// En indexado, los píxeles pasan al color más parecido.
    pub fn palettes_use(&mut self, id: u32, name: &str) -> Result<(), Error> {
        let k = self.extra(id)?;
        let name = clean_name(name)?;
        if self.sprite.s.palettes[k].colors.is_empty() {
            return bad("Esa paleta está vacía: añádele algún color antes.");
        }
        let id = self.ids.next_id();
        self.palette_change(
            "usar otra paleta",
            |s| {
                let mut row: Vec<Option<ExtraPalette>> = s.palettes.drain(..).map(Some).collect();
                row.insert(s.palette_at, None);
                let slot = k + (k >= s.palette_at) as usize;
                let new = row[slot].take().map(|p| p.colors).unwrap_or_default();
                let colors = std::mem::replace(&mut s.palette, new);
                row[s.palette_at] = Some(ExtraPalette { id, name, colors });
                s.palette_groups.clear();
                s.palette_at = slot;
                s.palettes = row.into_iter().flatten().collect();
            },
            |c, new| crate::color_mode::nearest(new, c),
        );
        Ok(())
    }

    /// Añade un color al final de una paleta, si no lo tiene ya.
    pub fn palettes_color_add(&mut self, id: u32, c: Rgba) -> Result<(), Error> {
        if id == SPRITE {
            return self.palette_add(c, self.sprite.s.palette_groups.len());
        }
        let k = self.extra(id)?;
        let colors = &self.sprite.s.palettes[k].colors;
        if colors.contains(&c) {
            return Ok(());
        }
        if colors.len() >= MAX_COLORS {
            return bad("Una paleta admite como mucho 256 colores.");
        }
        self.palettes_edit("añadir color a una paleta", |s| s.palettes[k].colors.push(c));
        Ok(())
    }

    /// Quita el color `i` de una paleta.
    pub fn palettes_color_remove(&mut self, id: u32, i: usize) -> Result<(), Error> {
        if id == SPRITE {
            return self.palette_remove(i);
        }
        if i >= self.colors_of(id)?.len() {
            return bad("Ese color no está en la paleta.");
        }
        self.palettes_edit("quitar color de una paleta", |s| take(s, id, i));
        Ok(())
    }

    /// Lleva el color `i` de la paleta `from` a la posición `pos` de la sección
    /// `section` de `to` (en las que no son la del sprite, siempre la 0). Si
    /// `to` ya lo tenía, se recoloca. Dentro de la misma paleta, `pos` se
    /// cuenta sin el propio color. Devuelve su nueva posición.
    pub fn palettes_color_move(&mut self, from: u32, i: usize, to: u32, section: usize, pos: usize) -> Result<usize, Error> {
        if from == SPRITE && to == SPRITE {
            return self.palette_place(i, section, pos);
        }
        let Some(&c) = self.colors_of(from)?.get(i) else {
            return bad("Ese color no está en la paleta.");
        };
        if section > if to == SPRITE { self.sprite.s.palette_groups.len() } else { 0 } {
            return bad("Ese grupo no existe.");
        }
        let c = if to == SPRITE && self.sprite.color_mode == ColorMode::Grayscale { crate::color_mode::to_gray(c) } else { c };
        let dest = self.colors_of(to)?;
        if from != to && dest.len() >= MAX_COLORS && !dest.contains(&c) {
            return bad("Esa paleta está llena: admite como mucho 256 colores.");
        }
        let mut at = 0;
        let moving = |s: &mut Structure| {
            take(s, from, i);
            at = put(s, to, section, pos, c);
        };
        if from == to {
            self.palettes_edit("mover color de la paleta", moving);
        } else {
            // Si sale de la del sprite, en indexado hay píxeles que recolorear.
            self.palette_change("mover color a otra paleta", moving, |c, new| crate::color_mode::nearest(new, c));
        }
        Ok(at)
    }

    /// La paleta del sprite vuelve a ser la de uno nuevo, sin grupos. Las demás
    /// no se tocan. En indexado, los píxeles pasan al color más parecido.
    pub fn palette_reset(&mut self) {
        let colors = if self.sprite.color_mode == ColorMode::Grayscale { crate::color_mode::gray_palette() } else { default_palette() };
        self.palette_change(
            "restablecer la paleta",
            |s| {
                s.palette = colors;
                s.palette_groups.clear();
            },
            |c, new| crate::color_mode::nearest(new, c),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::{Background, StrokeSettings};

    const A: Rgba = [255, 0, 0, 255];
    const B: Rgba = [0, 255, 0, 255];
    const C: Rgba = [0, 0, 255, 255];

    fn doc(mode: ColorMode) -> Document {
        Document::new(4, 4, mode, Background::Transparent, 1, 7).unwrap()
    }
    fn dot(d: &mut Document, c: Rgba) {
        let l = d.sprite.s.layers[0].id;
        d.stroke_begin(l, 0, StrokeSettings { color: c, ..Default::default() }, 0, 0).unwrap();
        d.stroke_end();
    }
    /// «a * b», con la del sprite como «*».
    fn row(d: &Document) -> String {
        let mut names: Vec<&str> = d.sprite.s.palettes.iter().map(|p| p.name.as_str()).collect();
        names.insert(d.sprite.s.palette_at, "*");
        names.join(" ")
    }
    fn colors(d: &Document, id: u32) -> Vec<Rgba> {
        d.colors_of(id).unwrap().to_vec()
    }

    #[test]
    fn add_rename_sort_and_remove() {
        let mut d = doc(ColorMode::Rgba);
        let pal = d.sprite.s.palette.clone();
        let a = d.palettes_add(" a ", &[A]).unwrap();
        let b = d.palettes_add("b", &[]).unwrap();
        assert_eq!(row(&d), "* a b");
        d.palettes_move(SPRITE, 9).unwrap();
        assert_eq!(row(&d), "a b *");
        d.palettes_move(a, 2).unwrap();
        assert_eq!(row(&d), "b * a");
        d.palettes_move(a, 0).unwrap();
        assert_eq!(row(&d), "a b *");
        d.palettes_rename(b, "otra").unwrap();
        d.palettes_remove(a).unwrap();
        assert_eq!(row(&d), "otra *");
        for want in ["a otra *", "a b *", "b * a", "a b *", "* a b", "* a", "*"] {
            d.undo();
            assert_eq!(row(&d), want);
        }
        for _ in 0..7 {
            d.redo();
        }
        assert_eq!(row(&d), "otra *");
        assert_eq!(d.sprite.s.palette, pal);
        assert!(d.palettes_rename(b, "  ").is_err() && d.palettes_add("", &[]).is_err());
        assert!(d.palettes_remove(SPRITE).is_err() && d.palettes_remove(a).is_err() && d.palettes_move(a, 0).is_err());
        for i in 1..MAX_PALETTES {
            d.palettes_add(&i.to_string(), &[]).unwrap();
        }
        assert!(d.palettes_add("17", &[]).is_err());
        d.palettes_remove(b).unwrap();
        assert!(d.palettes_add("x", &[A; 257]).is_err());
    }

    #[test]
    fn colors_come_and_go() {
        let mut d = doc(ColorMode::Rgba);
        let p = d.palettes_add("p", &[]).unwrap();
        d.palettes_color_add(p, A).unwrap();
        d.palettes_color_add(p, B).unwrap();
        d.palettes_color_add(p, A).unwrap();
        assert_eq!(colors(&d, p), [A, B]);
        d.palettes_color_remove(p, 0).unwrap();
        assert_eq!(colors(&d, p), [B]);
        assert!(d.palettes_color_remove(p, 1).is_err());
        let n = d.sprite.s.palette.len();
        d.palettes_color_add(SPRITE, A).unwrap();
        assert_eq!(d.sprite.s.palette.len(), n + 1);
        d.palettes_color_remove(SPRITE, n).unwrap();
        assert_eq!(d.sprite.s.palette.len(), n);
        d.palettes_color_remove(p, 0).unwrap();
        assert!(colors(&d, p).is_empty());
    }

    #[test]
    fn a_full_palette_takes_no_more() {
        let mut d = doc(ColorMode::Rgba);
        let full: Vec<Rgba> = (0..=255u8).map(|n| [n, 1, 0, 255]).collect();
        let f = d.palettes_add("llena", &full).unwrap();
        let o = d.palettes_add("otra", &[A, full[255]]).unwrap();
        let before = d.sprite.s.clone();
        assert!(d.palettes_color_add(f, A).is_err());
        assert!(d.palettes_color_move(o, 0, f, 0, 0).is_err());
        assert_eq!(d.sprite.s, before, "sin cambios");
        // El que ya tiene sí cabe: solo cambia de sitio.
        assert_eq!(d.palettes_color_move(o, 1, f, 0, 0).unwrap(), 0);
        assert_eq!((colors(&d, f).len(), colors(&d, f)[0], colors(&d, o)), (256, full[255], vec![A]));
    }

    #[test]
    fn colors_move_between_palettes() {
        let mut d = doc(ColorMode::Rgba);
        d.palette_load_groups(&[A, B, C], &[("g".into(), 1)]).unwrap();
        let p = d.palettes_add("p", &[[1, 1, 1, 255], B]).unwrap();
        // De la del sprite a otra que ya lo tiene, detrás de sí mismo.
        assert_eq!(d.palettes_color_move(SPRITE, 1, p, 0, 2).unwrap(), 1);
        assert_eq!((colors(&d, SPRITE), colors(&d, p)), (vec![A, C], vec![[1, 1, 1, 255], B]));
        assert_eq!(d.sprite.s.palette_groups[0].start, 1);
        // Y de vuelta, a su grupo.
        assert_eq!(d.palettes_color_move(p, 0, SPRITE, 1, 0).unwrap(), 1);
        assert_eq!((colors(&d, SPRITE), colors(&d, p)), (vec![A, [1, 1, 1, 255], C], vec![B]));
        assert_eq!(d.sprite.s.palette_groups[0].start, 1);
        d.undo();
        d.undo();
        assert_eq!((colors(&d, SPRITE), colors(&d, p).len()), (vec![A, B, C], 2), "un paso cada uno");
        // Dentro de la misma.
        assert_eq!(d.palettes_color_move(p, 0, p, 0, 9).unwrap(), 1);
        assert_eq!(colors(&d, p), [B, [1, 1, 1, 255]]);
        assert_eq!(d.palettes_color_move(SPRITE, 0, SPRITE, 1, 0).unwrap(), 0);
        assert!(d.palettes_color_move(p, 5, SPRITE, 0, 0).is_err());
        assert!(d.palettes_color_move(p, 0, SPRITE, 2, 0).is_err() && d.palettes_color_move(SPRITE, 0, p, 1, 0).is_err());
        assert!(d.palettes_color_move(p, 0, 999, 0, 0).is_err());
    }

    #[test]
    fn indexed_and_gray_keep_their_rules() {
        let mut d = doc(ColorMode::Indexed);
        d.palette_load(&[A, [250, 0, 0, 255], C]).unwrap();
        dot(&mut d, A);
        let p = d.palettes_add("p", &[B]).unwrap();
        d.palettes_color_move(SPRITE, 0, p, 0, 0).unwrap();
        assert_eq!(d.pick(0, 0, 0), [250, 0, 0, 255], "al más parecido");
        d.undo();
        assert_eq!((d.pick(0, 0, 0), colors(&d, p)), (A, vec![B]), "en un paso");
        d.palettes_use(p, "vieja").unwrap();
        assert_eq!(d.pick(0, 0, 0), B);
        d.undo();
        d.palette_reset();
        assert_eq!(d.sprite.s.palette, default_palette());
        assert!(default_palette().contains(&d.pick(0, 0, 0)));
        assert_eq!(d.sprite.s.palettes.len(), 1);

        let mut g = doc(ColorMode::Grayscale);
        let p = g.palettes_add("p", &[A]).unwrap();
        assert_eq!(g.palettes_color_move(p, 0, SPRITE, 0, 0).unwrap(), 0);
        assert_eq!(g.sprite.s.palette[0], crate::color_mode::to_gray(A));
        g.palette_reset();
        assert_eq!(g.sprite.s.palette, crate::color_mode::gray_palette());
    }

    #[test]
    fn using_one_swaps_them_in_place() {
        let mut d = doc(ColorMode::Rgba);
        d.palette_load_groups(&[A, B], &[("g".into(), 1)]).unwrap();
        let x = d.palettes_add("x", &[]).unwrap();
        let y = d.palettes_add("y", &[C]).unwrap();
        d.palettes_use(y, "vieja").unwrap();
        assert_eq!((row(&d).as_str(), colors(&d, SPRITE)), ("vieja x *", vec![C]));
        assert_eq!((d.sprite.s.palettes[0].colors.clone(), d.sprite.s.palette_groups.len()), (vec![A, B], 0));
        assert!(d.palettes_use(x, "n").is_err(), "vacía");
        d.palettes_use(d.sprite.s.palettes[0].id, "y").unwrap();
        assert_eq!((row(&d).as_str(), colors(&d, SPRITE)), ("* x y", vec![A, B]));
        d.undo();
        d.undo();
        assert_eq!((row(&d).as_str(), d.sprite.s.palette_groups.len()), ("* x y", 1));
    }

    #[test]
    fn reset_takes_the_groups_and_undoes() {
        let mut d = doc(ColorMode::Rgba);
        d.palette_group_add("g", Some(2)).unwrap();
        d.palette_remove(0).unwrap();
        let before = d.sprite.s.clone();
        d.palette_reset();
        assert_eq!((d.sprite.s.palette.clone(), d.sprite.s.palette_groups.len()), (default_palette(), 0));
        let at = d.revision;
        d.palette_reset();
        assert_eq!(d.revision, at, "ya lo era");
        d.undo();
        assert_eq!(d.sprite.s, before);
    }

    #[test]
    fn they_are_saved_and_old_files_open() {
        let mut d = doc(ColorMode::Rgba);
        let plain = d.save_bytes().unwrap();
        assert!(crate::open_bytes(&plain, 3).unwrap().sprite.s.palettes.is_empty());
        d.palettes_add("a", &[A, [1, 2, 3, 128]]).unwrap();
        d.palettes_add("vacía", &[]).unwrap();
        d.palettes_move(SPRITE, 1).unwrap();
        let mut e = crate::open_bytes(&d.save_bytes().unwrap(), 3).unwrap();
        assert_eq!(row(&e), "a * vacía");
        assert_eq!(e.sprite.s.palettes[0].colors, [A, [1, 2, 3, 128]]);
        let meta = e.meta();
        assert_eq!((meta.palettes[0].name.as_str(), meta.palettes[0].colors[1].as_str(), meta.palette_at), ("a", "#01020380", 1));
        // Los ids no chocan con lo que se añada después.
        let mut seen: Vec<u32> = e.sprite.s.palettes.iter().map(|p| p.id).collect();
        seen.push(e.palettes_add("b", &[]).unwrap());
        seen.push(e.palette_group_add("g", None).unwrap());
        seen.sort();
        seen.dedup();
        assert_eq!(seen.len(), 4);
    }
}
