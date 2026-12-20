//! Los movimientos dentro del documento: se guardan en la estructura, así que
//! todo cambio se deshace y se rehace como los de las etiquetas.

use crate::document::{Document, Error};
use crate::model::Ids;
use crate::motion::{self, Motion, Params};

pub const MAX_MOTIONS: usize = 64;

/// Los movimientos de un archivo: saneados, con identificador y sin repetir nombre.
pub(crate) fn clean_all(list: Vec<Motion>, ids: &mut Ids) -> Vec<Motion> {
    let mut out: Vec<Motion> = Vec::new();
    for mut m in list.into_iter().take(MAX_MOTIONS) {
        m.sanitize();
        if m.id.trim().is_empty() || out.iter().any(|o| o.id == m.id) {
            m.id = ids.uuid();
        }
        out.push(m);
    }
    out
}

/// `base`, o `base 2`, `base 3`… si ya está.
fn unique_name(base: &str, taken: impl Fn(&str) -> bool) -> String {
    let mut name = base.to_string();
    if !taken(&name) {
        return name;
    }
    // «Saltar 2» ocupado pasa a «Saltar 3», no a «Saltar 2 2».
    let stem = base.trim_end_matches(|c: char| c.is_ascii_digit()).trim_end();
    let base = if stem.is_empty() || stem.len() == base.len() { base } else { stem };
    let mut n = 1;
    while taken(&name) {
        n += 1;
        name = format!("{base} {n}");
    }
    name
}

impl Document {
    pub fn motions(&self) -> &[Motion] {
        &self.sprite.s.motions
    }

    /// Añade un movimiento (con identificador nuevo) y devuelve su posición.
    pub fn motion_add(&mut self, mut m: Motion) -> Result<usize, Error> {
        if self.sprite.s.motions.len() >= MAX_MOTIONS {
            return Err(Error::Invalid(format!("Un sprite no puede tener más de {MAX_MOTIONS} movimientos.")));
        }
        m.sanitize();
        m.id = self.ids.uuid();
        m.name = unique_name(&m.name, |n| self.sprite.s.motions.iter().any(|o| o.name == n));
        let i = self.sprite.s.motions.len();
        self.structural("nuevo movimiento", vec![], |sp, _| sp.s.motions.push(m));
        Ok(i)
    }

    /// Un ajuste preparado, como movimiento nuevo.
    pub fn motion_add_preset(&mut self, id: &str, p: Params) -> Result<usize, Error> {
        let m = motion::preset(id, p).ok_or_else(|| Error::Invalid("Ese ajuste de movimiento no existe.".into()))?;
        self.motion_add(m)
    }

    /// Cambia el movimiento `i` por `m` (se queda con su identificador). Un paso de deshacer.
    pub fn motion_set(&mut self, i: usize, mut m: Motion, label: &str) -> Result<(), Error> {
        let Some(old) = self.sprite.s.motions.get(i) else { return Err(Error::Invalid("Ese movimiento no existe.".into())) };
        m.sanitize();
        m.id = old.id.clone();
        if self.sprite.s.motions.iter().enumerate().any(|(j, o)| j != i && o.name == m.name) {
            m.name = unique_name(&m.name, |n| self.sprite.s.motions.iter().enumerate().any(|(j, o)| j != i && o.name == n));
        }
        self.structural(label, vec![], |sp, _| sp.s.motions[i] = m);
        Ok(())
    }

    pub fn motion_duplicate(&mut self, i: usize) -> Result<usize, Error> {
        let Some(m) = self.sprite.s.motions.get(i).cloned() else { return Err(Error::Invalid("Ese movimiento no existe.".into())) };
        let copy = Motion { name: format!("{} copia", m.name), ..m };
        self.motion_add(copy)
    }

    pub fn motion_remove(&mut self, i: usize) -> Result<(), Error> {
        if i >= self.sprite.s.motions.len() {
            return Err(Error::Invalid("Ese movimiento no existe.".into()));
        }
        self.structural("borrar movimiento", vec![], |sp, _| {
            sp.s.motions.remove(i);
        });
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::ColorMode;
    use crate::motion::{Key, Prop};
    use crate::Background;

    fn doc() -> Document {
        Document::new(8, 8, ColorMode::Rgba, Background::Transparent, 1, 7).unwrap()
    }

    fn y_of(d: &Document, i: usize, t: f64) -> f64 {
        d.motions()[i].eval(Prop::Y, t)
    }

    #[test]
    fn editing_a_key_undoes_and_redoes() {
        let mut d = doc();
        let i = d.motion_add_preset("jump", Params::defaults("jump")).unwrap();
        let before = d.motions()[i].clone();
        let peak = y_of(&d, i, before.duration / 2.0);
        let mut m = before.clone();
        let tr = m.tracks.iter_mut().find(|t| t.prop == Prop::Y).unwrap();
        tr.keys[2] = Key::new(tr.keys[2].t, 50.0, 0.0);
        d.motion_set(i, m, "mover clave").unwrap();
        assert_eq!(y_of(&d, i, before.duration / 2.0), 50.0);
        assert_eq!(d.undo().as_deref(), Some("mover clave"));
        assert_eq!(d.motions()[i], before);
        assert_eq!(y_of(&d, i, before.duration / 2.0), peak);
        d.redo();
        assert_eq!(y_of(&d, i, before.duration / 2.0), 50.0);
        // Borrar y deshacer.
        d.motion_remove(i).unwrap();
        assert!(d.motions().is_empty());
        d.undo();
        assert_eq!(d.motions().len(), 1);
        // Errores claros, sin tocar nada.
        assert!(d.motion_set(5, before.clone(), "x").is_err());
        assert!(d.motion_remove(5).is_err());
        assert!(d.motion_add_preset("nada", Params::defaults("jump")).is_err());
    }

    #[test]
    fn names_stay_unique_and_ids_stay_put() {
        let mut d = doc();
        let a = d.motion_add_preset("jump", Params::defaults("jump")).unwrap();
        let b = d.motion_add_preset("jump", Params::defaults("jump")).unwrap();
        assert_eq!((d.motions()[a].name.as_str(), d.motions()[b].name.as_str()), ("Saltar", "Saltar 2"));
        let id = d.motions()[a].id.clone();
        assert_ne!(id, d.motions()[b].id);
        let mut m = d.motions()[a].clone();
        m.id = "otro".into();
        m.name = "Saltar 2".into();
        d.motion_set(a, m, "propiedades").unwrap();
        assert_eq!((d.motions()[a].id.as_str(), d.motions()[a].name.as_str()), (id.as_str(), "Saltar 3"));
    }

    fn manifest(bytes: &[u8]) -> serde_json::Value {
        let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
        serde_json::from_reader(z.by_name("manifest.json").unwrap()).unwrap()
    }

    #[test]
    fn save_and_open_keep_the_motions_and_old_files_are_unchanged() {
        let mut d = doc();
        // Sin movimientos: el archivo es el de antes (formato 1, sin el campo).
        let plain = d.save_bytes().unwrap();
        let m = manifest(&plain);
        assert_eq!(m["format_version"], 1);
        assert!(m.get("motions").is_none());
        assert!(crate::open_bytes(&plain, 1).unwrap().motions().is_empty());
        // Con movimientos: formato 5, y vuelven iguales.
        d.motion_add_preset("bounce", Params::defaults("bounce")).unwrap();
        d.motion_add_preset("spin", Params::defaults("spin")).unwrap();
        let bytes = d.save_bytes().unwrap();
        assert_eq!(manifest(&bytes)["format_version"], 5);
        let back = crate::open_bytes(&bytes, 2).unwrap();
        assert_eq!(back.motions(), d.motions());
        assert_eq!(back.motions()[0].name, "Rebotar");
        // Un archivo retocado a mano con datos rotos se sanea al abrir.
        let mut json = manifest(&bytes);
        json["motions"][0]["duration"] = serde_json::json!(-5);
        json["motions"][1]["id"] = json["motions"][0]["id"].clone();
        let mut out = Vec::new();
        {
            use std::io::Write;
            let mut w = zip::ZipWriter::new(std::io::Cursor::new(&mut out));
            w.start_file("manifest.json", zip::write::SimpleFileOptions::default()).unwrap();
            w.write_all(json.to_string().as_bytes()).unwrap();
            w.finish().unwrap();
        }
        let fixed = crate::open_bytes(&out, 3).unwrap();
        assert!(fixed.motions()[0].duration >= crate::motion::MIN_DURATION);
        assert_ne!(fixed.motions()[0].id, fixed.motions()[1].id);
        // Deshacer y guardar: tras deshacer el alta, otra vez formato 1.
        d.undo();
        d.undo();
        assert_eq!(manifest(&d.save_bytes().unwrap())["format_version"], 1);
    }
}
