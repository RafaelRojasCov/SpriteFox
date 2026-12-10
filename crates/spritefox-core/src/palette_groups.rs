//! Grupos con nombre en la paleta.
//!
//! La paleta sigue siendo una lista seguida de colores. Un grupo va desde su
//! `start` hasta el siguiente grupo (o el final); los colores de antes del
//! primero no tienen grupo. Para cambiarla se parte en secciones (la 0 es la
//! de sin grupo), se toca la que sea y se vuelve a unir.

use crate::document::{Document, Error};
use crate::model::*;

pub(crate) const MAX_GROUPS: usize = 64;

type Section = (Option<(u32, String)>, Vec<Rgba>);

pub(crate) fn sections(s: &Structure) -> Vec<Section> {
    let n = s.palette.len();
    let mut out: Vec<Section> = Vec::with_capacity(s.palette_groups.len() + 1);
    let mut at = 0;
    let mut head = None;
    for g in &s.palette_groups {
        let start = g.start.clamp(at, n);
        out.push((head.take(), s.palette[at..start].to_vec()));
        head = Some((g.id, g.name.clone()));
        at = start;
    }
    out.push((head, s.palette[at..].to_vec()));
    out
}

pub(crate) fn set_sections(s: &mut Structure, sections: Vec<Section>) {
    s.palette.clear();
    s.palette_groups.clear();
    for (head, colors) in sections {
        if let Some((id, name)) = head {
            s.palette_groups.push(PaletteGroup { id, name, start: s.palette.len() });
        }
        s.palette.extend(colors);
    }
}

pub(crate) fn clean_name(name: &str) -> Result<String, Error> {
    let n: String = name.trim().chars().take(64).collect();
    if n.is_empty() {
        return Err(Error::Invalid("Ponle un nombre al grupo.".into()));
    }
    Ok(n)
}

impl Document {
    fn palette_edit(&mut self, label: &str, f: impl FnOnce(&mut Vec<Section>)) {
        self.float_drop();
        self.structural(label, vec![], |sp, _| {
            let mut secs = sections(&sp.s);
            f(&mut secs);
            set_sections(&mut sp.s, secs);
        });
    }

    fn group_index(&self, id: u32) -> Result<usize, Error> {
        self.sprite.s.palette_groups.iter().position(|g| g.id == id).ok_or_else(|| Error::Invalid("Ese grupo no existe.".into()))
    }

    /// Grupo nuevo. Con `from`, se lleva los colores desde ese hasta el final
    /// de su sección; sin él, vacío y al final. Devuelve su id.
    pub fn palette_group_add(&mut self, name: &str, from: Option<usize>) -> Result<u32, Error> {
        let name = clean_name(name)?;
        if self.sprite.s.palette_groups.len() >= MAX_GROUPS {
            return Err(Error::Invalid(format!("Una paleta admite como mucho {MAX_GROUPS} grupos.")));
        }
        if from.is_some_and(|i| i >= self.sprite.s.palette.len()) {
            return Err(Error::Invalid("Ese color no está en la paleta.".into()));
        }
        let id = self.ids.next_id();
        self.palette_edit("nuevo grupo de colores", |secs| match from {
            None => secs.push((Some((id, name)), vec![])),
            Some(mut i) => {
                let k = secs.iter().position(|s| i < s.1.len() || { i -= s.1.len(); false }).unwrap();
                let rest = secs[k].1.split_off(i);
                secs.insert(k + 1, (Some((id, name)), rest));
            }
        });
        Ok(id)
    }

    pub fn palette_group_rename(&mut self, id: u32, name: &str) -> Result<(), Error> {
        let name = clean_name(name)?;
        let k = self.group_index(id)?;
        self.palette_edit("nombre del grupo de colores", |secs| secs[k + 1].0 = Some((id, name)));
        Ok(())
    }

    /// Quita el grupo; sus colores pasan al de antes (o a sin grupo).
    pub fn palette_group_remove(&mut self, id: u32) -> Result<(), Error> {
        let k = self.group_index(id)?;
        self.palette_edit("quitar grupo de colores", |secs| {
            let gone = secs.remove(k + 1);
            secs[k].1.extend(gone.1);
        });
        Ok(())
    }

    /// Cambia el grupo de sitio con el de antes (`dir` < 0) o el de después.
    pub fn palette_group_move(&mut self, id: u32, dir: i32) -> Result<(), Error> {
        let k = self.group_index(id)?;
        let to = k as i32 + dir.signum();
        if to < 0 || to >= self.sprite.s.palette_groups.len() as i32 {
            return Ok(());
        }
        self.palette_edit("mover grupo de colores", |secs| secs.swap(k + 1, to as usize + 1));
        Ok(())
    }

    /// Lleva el color `from` a la posición `pos` de la sección (0 = sin grupo,
    /// 1 = el primer grupo…). `pos` se cuenta sin el propio color. Devuelve su
    /// nueva posición en la paleta.
    pub fn palette_place(&mut self, from: usize, section: usize, pos: usize) -> Result<usize, Error> {
        if from >= self.sprite.s.palette.len() {
            return Err(Error::Invalid("Ese color no está en la paleta.".into()));
        }
        if section > self.sprite.s.palette_groups.len() {
            return Err(Error::Invalid("Ese grupo no existe.".into()));
        }
        let mut at = 0;
        self.palette_edit("mover color de la paleta", |secs| {
            let mut i = from;
            let k = secs.iter().position(|s| i < s.1.len() || { i -= s.1.len(); false }).unwrap();
            let c = secs[k].1.remove(i);
            let pos = pos.min(secs[section].1.len());
            secs[section].1.insert(pos, c);
            at = secs[..section].iter().map(|s| s.1.len()).sum::<usize>() + pos;
        });
        Ok(at)
    }

    /// Añade un color al final de la sección. Si ya está en la paleta, se mueve.
    pub fn palette_add(&mut self, c: Rgba, section: usize) -> Result<(), Error> {
        let c = if self.sprite.color_mode == ColorMode::Grayscale { crate::color_mode::to_gray(c) } else { c };
        if let Some(i) = self.sprite.s.palette.iter().position(|&p| p == c) {
            return self.palette_place(i, section, usize::MAX).map(|_| ());
        }
        if section > self.sprite.s.palette_groups.len() {
            return Err(Error::Invalid("Ese grupo no existe.".into()));
        }
        if self.sprite.s.palette.len() >= 256 {
            return Err(Error::Invalid("La paleta admite como mucho 256 colores.".into()));
        }
        self.palette_edit("añadir color a la paleta", |secs| secs[section].1.push(c));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use crate::document::{Background, Document};
    use crate::model::*;

    fn c(n: u8) -> Rgba {
        [n, 0, 0, 255]
    }
    /// Paleta 0 1 2 3 4 5 con los grupos «a» (desde 2) y «b» (desde 4).
    fn doc() -> (Document, u32, u32) {
        let mut d = Document::new(4, 4, ColorMode::Rgba, Background::Transparent, 1, 7).unwrap();
        d.set_palette(&[c(0), c(1), c(2), c(3), c(4), c(5)]).unwrap();
        let a = d.palette_group_add("a", Some(2)).unwrap();
        let b = d.palette_group_add(" b ", Some(4)).unwrap();
        (d, a, b)
    }
    /// «01|a:23|b:45»
    fn show(d: &Document) -> String {
        super::sections(&d.sprite.s)
            .into_iter()
            .map(|(h, cs)| h.map(|h| format!("{}:", h.1)).unwrap_or_default() + &cs.iter().map(|c| c[0].to_string()).collect::<String>())
            .collect::<Vec<_>>()
            .join("|")
    }

    #[test]
    fn groups_split_rename_move_and_dissolve() {
        let (mut d, a, b) = doc();
        assert_eq!(show(&d), "01|a:23|b:45");
        d.palette_group_move(b, -1).unwrap();
        assert_eq!(show(&d), "01|b:45|a:23");
        d.palette_group_move(b, -1).unwrap();
        assert_eq!(show(&d), "01|b:45|a:23", "el primero no sube más");
        d.palette_group_rename(a, "piel").unwrap();
        assert!(d.palette_group_rename(a, "  ").is_err());
        d.palette_group_remove(b).unwrap();
        assert_eq!(show(&d), "0145|piel:23");
        d.undo();
        d.undo();
        d.undo();
        assert_eq!(show(&d), "01|a:23|b:45");
    }

    #[test]
    fn colors_move_between_groups() {
        let (mut d, _, b) = doc();
        assert_eq!(d.palette_place(0, 2, 1).unwrap(), 4);
        assert_eq!(show(&d), "1|a:23|b:405");
        // Cruzar la frontera sin cambiar de sitio en la lista.
        assert_eq!(d.palette_place(2, 2, 0).unwrap(), 2);
        assert_eq!(show(&d), "1|a:2|b:3405");
        assert_eq!(d.palette_place(0, 0, 9).unwrap(), 0);
        d.palette_add(c(9), 1).unwrap();
        d.palette_add(c(4), 1).unwrap();
        assert_eq!(show(&d), "1|a:294|b:305");
        // Quitar un color no descoloca los grupos, y uno puede quedar vacío.
        d.palette_remove(0).unwrap();
        for _ in 0..3 {
            d.palette_remove(0).unwrap();
        }
        assert_eq!(show(&d), "|a:|b:305");
        d.palette_add(c(7), 1).unwrap();
        d.set_palette_entry(99, c(8));
        assert_eq!(show(&d), "|a:7|b:3058");
        assert!(d.palette_place(0, 5, 0).is_err() && d.palette_place(99, 0, 0).is_err());
        assert!(d.palette_group_add("x", Some(99)).is_err() && d.palette_group_remove(b + 99).is_err());
        d.set_palette(&[c(1)]).unwrap();
        assert_eq!(show(&d), "1");
    }

    #[test]
    fn groups_survive_saving_and_grayscale() {
        let (mut d, ..) = doc();
        let bytes = d.save_bytes().unwrap();
        let mut e = crate::open_bytes(&bytes, 3).unwrap();
        assert_eq!(show(&e), "01|a:23|b:45");
        e.set_palette_entry(3, c(2)); // dos iguales: en grises queda uno
        e.set_color_mode(ColorMode::Grayscale, false);
        let names: Vec<&str> = e.sprite.s.palette_groups.iter().map(|g| g.name.as_str()).collect();
        assert_eq!(names, ["a", "b"]);
        assert!(e.sprite.s.palette_groups.iter().all(|g| g.start <= e.sprite.s.palette.len()));
    }
}
