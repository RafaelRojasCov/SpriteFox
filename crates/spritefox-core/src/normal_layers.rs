//! Los mapas de normales como capas: crearlos, borrarlos, invertirlos, importar
//! uno y suavizarlo, con su paso de deshacer; y lo que hay que cuidar para que
//! el mapa vaya siempre con su capa. Las cuentas están en `normals`.

use crate::document::{Document, Error};
use crate::history::{diff_tiles, Entry, Op};
use crate::model::*;
use crate::normals::{self, Params};
use std::collections::HashSet;

fn bad(s: &str) -> Error {
    Error::Invalid(s.into())
}

/// Las imágenes de los cels de los mapas de normales: lo que no se ajusta a la
/// paleta ni al gris, y lo que se voltea o gira con vectores.
pub(crate) fn map_images(sp: &Sprite) -> HashSet<ImageId> {
    let maps: HashSet<LayerId> = sp.s.layers.iter().filter(|l| l.normal_of.is_some()).map(|l| l.id).collect();
    sp.s.cels.iter().filter(|((l, _), _)| maps.contains(l)).map(|(_, c)| c.image).collect()
}

/// Cada mapa va justo encima de su capa y en su mismo grupo.
pub(crate) fn attach_maps(layers: &mut Vec<Layer>) {
    let parents: Vec<(LayerId, Option<LayerId>)> = layers.iter().map(|l| (l.id, l.parent)).collect();
    for l in layers.iter_mut() {
        if let Some(base) = l.normal_of {
            if let Some(&(_, p)) = parents.iter().find(|(id, _)| *id == base) {
                l.parent = p;
            }
        }
    }
    let maps: Vec<Layer> = layers.iter().filter(|l| l.normal_of.is_some()).cloned().collect();
    layers.retain(|l| l.normal_of.is_none());
    for m in maps {
        match layers.iter().position(|l| Some(l.id) == m.normal_of) {
            Some(i) => layers.insert(i + 1, m),
            None => layers.push(m),
        }
    }
}

impl Sprite {
    #[cfg(test)]
    pub(crate) fn layers_without_maps(&self) -> Vec<LayerId> {
        self.s.layers.iter().filter(|l| l.normal_of.is_none()).map(|l| l.id).collect()
    }

    /// Cada mapa de normales se cambia por su capa: las operaciones de capas
    /// siempre actúan sobre la capa y el mapa la acompaña.
    pub fn follow_bases(&self, ids: &[LayerId]) -> Vec<LayerId> {
        let mut out: Vec<LayerId> = Vec::new();
        for &id in ids {
            let id = self.layer(id).and_then(|l| l.normal_of).unwrap_or(id);
            if !out.contains(&id) {
                out.push(id);
            }
        }
        out
    }

    pub fn is_normal_map(&self, id: LayerId) -> bool {
        self.layer(id).is_some_and(|l| l.normal_of.is_some())
    }

    /// El cel de `layer` en `frame`, visto sobre el lienzo.
    pub fn cel_on_canvas(&self, layer: LayerId, frame: FrameIdx) -> Option<Image> {
        let c = self.s.cels.get(&(layer, frame))?;
        Some(crate::cels::crop(self.images.get(&c.image)?, -c.x, -c.y, self.width, self.height))
    }
}

impl Document {
    /// De esas capas, ellas y sus mapas de normales.
    pub(crate) fn with_maps(&self, layers: Vec<LayerId>) -> Vec<LayerId> {
        let mut out = layers.clone();
        out.extend(layers.iter().filter_map(|&l| self.sprite.normals_of(l)));
        out
    }

    /// Un color pasado al modo de `layer`: en un mapa de normales, tal cual.
    pub(crate) fn conform_on(&self, layer: LayerId, c: Rgba) -> Rgba {
        if self.sprite.is_normal_map(layer) { c } else { crate::color_mode::conform(&self.sprite, c) }
    }

    /// La capa de dibujo de un mapa, o la propia capa si no lo es.
    fn base_of(&self, layer: LayerId) -> Result<LayerId, Error> {
        let l = self.sprite.layer(layer).ok_or_else(|| bad("Esa capa no existe."))?;
        Ok(l.normal_of.unwrap_or(layer))
    }

    fn check_base(&self, layer: LayerId) -> Result<LayerId, Error> {
        let base = self.base_of(layer)?;
        let l = self.sprite.layer(base).unwrap();
        if l.kind == LayerKind::Reference || !l.kind.has_pixels() {
            return Err(Error::NotImage);
        }
        Ok(base)
    }

    /// La capa con el mapa de normales de `layer` (o de la capa de la que `layer` es mapa).
    pub fn normals_layer(&self, layer: LayerId) -> Option<LayerId> {
        let base = self.base_of(layer).ok()?;
        self.sprite.normals_of(base)
    }

    /// Los mapas que saldrían de generar, sobre el lienzo, sin tocar nada.
    pub fn normals_preview(&self, layer: LayerId, frame: FrameIdx, p: &Params) -> Result<Image, Error> {
        let base = self.check_base(layer)?;
        let img = self.sprite.cel_on_canvas(base, frame).ok_or_else(|| bad("Ese frame no tiene dibujo en esta capa."))?;
        Ok(normals::generate(&img, p))
    }

    /// Genera el mapa de normales de la capa en los frames `from..=to` (crea
    /// la capa del mapa si hace falta; si ya hay uno, lo sustituye), en un solo
    /// paso de deshacer. Devuelve la capa del mapa.
    pub fn normals_create(&mut self, layer: LayerId, from: FrameIdx, to: FrameIdx, p: &Params) -> Result<LayerId, Error> {
        let base = self.check_base(layer)?;
        let last = self.sprite.s.frames.len() as FrameIdx - 1;
        if from > to || to > last {
            return Err(bad("Esos frames no existen."));
        }
        if self.sprite.effectively_locked(base) {
            return Err(Error::Locked);
        }
        if let Some(m) = self.sprite.normals_of(base) {
            if self.sprite.effectively_locked(m) {
                return Err(Error::Locked);
            }
        }
        self.float_drop();
        // Un dibujo vinculado en varios frames se calcula una sola vez.
        let mut made: Vec<(FrameIdx, ImageId, Image)> = Vec::new();
        let mut by_image: Vec<(ImageId, ImageId)> = Vec::new();
        for f in from..=to {
            let Some(c) = self.sprite.s.cels.get(&(base, f)).copied() else { continue };
            if let Some(&(_, id)) = by_image.iter().find(|(src, _)| *src == c.image) {
                made.push((f, id, Image::new(0, 0)));
                continue;
            }
            let Some(img) = self.sprite.cel_on_canvas(base, f) else { continue };
            let id = self.ids.next_id();
            by_image.push((c.image, id));
            made.push((f, id, normals::generate(&img, p)));
        }
        if made.is_empty() {
            return Err(bad("No hay dibujo en esa capa."));
        }
        let before = Box::new(self.sprite.s.clone());
        let map = match self.sprite.normals_of(base) {
            Some(m) => m,
            None => {
                let name: String = format!("Normales de {}", self.sprite.layer(base).unwrap().name).chars().take(256).collect();
                let m = self.insert_layer(Some(base), false, name);
                self.sprite.s.layers.iter_mut().find(|l| l.id == m).unwrap().normal_of = Some(base);
                m
            }
        };
        let mut new_images = Vec::new();
        for (f, id, img) in made {
            if img.width > 0 {
                new_images.push((id, img));
            }
            self.sprite.s.cels.insert((map, f), Cel { image: id, x: 0, y: 0, opacity: 255 });
        }
        Ok(self.commit_map("crear mapa de normales", before, new_images, map))
    }

    fn commit_map(&mut self, label: &str, before: Box<Structure>, new_images: Vec<(ImageId, Image)>, map: LayerId) -> LayerId {
        let mut ops: Vec<Op> = new_images
            .into_iter()
            .map(|(id, image)| {
                self.sprite.images.insert(id, image.clone());
                Op::AddImage { id, image }
            })
            .collect();
        ops.push(Op::Structure { before, after: Box::new(self.sprite.s.clone()) });
        self.history.push(Entry { label: label.into(), ops });
        self.changed();
        map
    }

    /// Quita el mapa de normales de la capa.
    pub fn normals_clear(&mut self, layer: LayerId) -> Result<(), Error> {
        let base = self.base_of(layer)?;
        let Some(map) = self.sprite.normals_of(base) else { return Err(bad("Esa capa no tiene mapa de normales.")) };
        self.layer_remove(map)?;
        if let Some(e) = self.history.undo.last_mut() {
            e.label = "borrar mapa de normales".into();
        }
        Ok(())
    }

    /// Cambia el signo de Y en todo el mapa (OpenGL ↔ DirectX).
    pub fn normals_invert_y(&mut self, layer: LayerId) -> Result<(), Error> {
        let base = self.base_of(layer)?;
        let Some(map) = self.sprite.normals_of(base) else { return Err(bad("Esa capa no tiene mapa de normales.")) };
        if self.sprite.effectively_locked(map) {
            return Err(Error::Locked);
        }
        self.float_drop();
        let mut ids: Vec<ImageId> = self.sprite.s.cels.iter().filter(|((l, _), _)| *l == map).map(|(_, c)| c.image).collect();
        ids.sort();
        ids.dedup();
        let mut ops = Vec::new();
        for image in ids {
            let img = self.sprite.images.get_mut(&image).unwrap();
            let before = img.clone();
            normals::invert_y(img);
            let tiles = diff_tiles(&before, img);
            if !tiles.is_empty() {
                ops.push(Op::Pixels { image, tiles });
            }
        }
        if !ops.is_empty() {
            self.history.push(Entry { label: "invertir Y del mapa de normales".into(), ops });
            self.changed();
        }
        Ok(())
    }

    /// Usa `img` (del mismo tamaño que el lienzo) como mapa de normales de la
    /// capa en `frame`. Los píxeles transparentes del dibujo no llevan normal.
    pub fn normals_import(&mut self, layer: LayerId, frame: FrameIdx, mut img: Image) -> Result<LayerId, Error> {
        let base = self.check_base(layer)?;
        if (img.width, img.height) != (self.sprite.width, self.sprite.height) {
            return Err(bad("El mapa debe medir lo mismo que el lienzo."));
        }
        if frame as usize >= self.sprite.s.frames.len() {
            return Err(bad("Ese frame no existe."));
        }
        if self.sprite.effectively_locked(base) {
            return Err(Error::Locked);
        }
        self.float_drop();
        let under = self.sprite.cel_on_canvas(base, frame);
        for (i, p) in img.data.chunks_exact_mut(4).enumerate() {
            let covered = under.as_ref().is_none_or(|u| u.data[i * 4 + 3] > 0);
            if !covered || p[3] == 0 {
                p.copy_from_slice(&[0; 4]);
            } else {
                let c = crate::lighting::encode(crate::lighting::decode([p[0], p[1], p[2], 255]).unwrap());
                p.copy_from_slice(&c);
            }
        }
        let before = Box::new(self.sprite.s.clone());
        let map = match self.sprite.normals_of(base) {
            Some(m) => m,
            None => {
                let name: String = format!("Normales de {}", self.sprite.layer(base).unwrap().name).chars().take(256).collect();
                let m = self.insert_layer(Some(base), false, name);
                self.sprite.s.layers.iter_mut().find(|l| l.id == m).unwrap().normal_of = Some(base);
                m
            }
        };
        let id = self.ids.next_id();
        self.sprite.s.cels.insert((map, frame), Cel { image: id, x: 0, y: 0, opacity: 255 });
        Ok(self.commit_map("importar mapa de normales", before, vec![(id, img)], map))
    }

    /// Suaviza el mapa alrededor de `points` (píxeles finos del lienzo), con
    /// discos de `radius`. Respeta la selección. Devuelve si cambió algo; si
    /// es así, es un paso de deshacer.
    pub fn normals_smooth(&mut self, layer: LayerId, frame: FrameIdx, points: &[(i32, i32)], radius: i32, strength: f32) -> Result<bool, Error> {
        let base = self.base_of(layer)?;
        let Some(map) = self.sprite.normals_of(base) else { return Err(bad("Esa capa no tiene mapa de normales.")) };
        self.drawable(map)?;
        let Some(c) = self.sprite.s.cels.get(&(map, frame)).copied() else { return Ok(false) };
        self.float_drop();
        let sel = self.sprite.selection.clone();
        let img = self.sprite.images.get_mut(&c.image).unwrap();
        let before = img.clone();
        let pts: Vec<(i32, i32)> = points.iter().map(|&(x, y)| (x - c.x, y - c.y)).collect();
        let keep = |x: i32, y: i32| sel.as_ref().is_none_or(|m| m.contains(x + c.x, y + c.y));
        normals::smooth(img, &pts, radius.clamp(0, 64), strength, &keep);
        let tiles = diff_tiles(&before, img);
        if tiles.is_empty() {
            return Ok(false);
        }
        self.history.push(Entry { label: "suavizar normales".into(), ops: vec![Op::Pixels { image: c.image, tiles }] });
        self.changed();
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::{Background, StrokeSettings};
    use crate::lighting::{decode, encode, FLAT};

    fn doc() -> (Document, LayerId) {
        let mut d = Document::new(24, 24, ColorMode::Rgba, Background::Transparent, 1, 5).unwrap();
        let l = d.sprite.s.layers[0].id;
        let mut px = Vec::new();
        for y in 6..18 {
            for x in 6..18 {
                if (x - 12) * (x - 12) + (y - 12) * (y - 12) <= 36 {
                    px.push((x, y, [200, 100, 50, 255]));
                }
            }
        }
        d.set_pixels(l, 0, &px, "x").unwrap();
        (d, l)
    }

    fn map_px(d: &Document, map: LayerId, x: i32, y: i32) -> Rgba {
        d.sprite.cel_on_canvas(map, 0).unwrap().get(x, y).unwrap()
    }

    #[test]
    fn create_clear_and_invert_are_single_undo_steps() {
        let (mut d, l) = doc();
        let m = d.normals_create(l, 0, 0, &Params::default()).unwrap();
        d.sprite.validate().unwrap();
        assert_eq!(d.sprite.normals_of(l), Some(m));
        assert_eq!(d.pick(0, 12, 12)[3], 255);
        let left = decode(map_px(&d, m, 6, 12)).unwrap();
        assert!(left[0] < -0.4);
        d.normals_invert_y(m).unwrap();
        let top = decode(map_px(&d, m, 12, 6)).unwrap();
        assert!(top[1] < 0.0, "con Y invertida, arriba mira hacia −Y");
        d.undo();
        assert!(decode(map_px(&d, m, 12, 6)).unwrap()[1] > 0.0);
        d.undo();
        assert!(d.sprite.normals_of(l).is_none());
        d.redo();
        d.redo();
        d.normals_clear(l).unwrap();
        assert!(d.sprite.normals_of(l).is_none());
        d.sprite.validate().unwrap();
        d.undo();
        assert!(d.sprite.normals_of(l).is_some());
        d.sprite.validate().unwrap();
    }

    #[test]
    fn import_needs_the_canvas_size_and_keeps_only_drawn_pixels() {
        let (mut d, l) = doc();
        assert!(d.normals_import(l, 0, Image::new(3, 3)).is_err());
        let img = Image::from_fn_rgba(24, 24, |_, _| encode([0.6, 0.0, 0.8]));
        let m = d.normals_import(l, 0, img).unwrap();
        assert_eq!(map_px(&d, m, 0, 0)[3], 0);
        assert!(decode(map_px(&d, m, 12, 12)).unwrap()[0] > 0.5);
        assert_eq!(decode(encode(FLAT)), Some(FLAT));
    }

    #[test]
    fn smoothing_is_one_undo_step() {
        let (mut d, l) = doc();
        let m = d.normals_create(l, 0, 0, &Params::default()).unwrap();
        let before = map_px(&d, m, 7, 12);
        assert!(d.normals_smooth(m, 0, &[(7, 12), (8, 12)], 2, 1.0).unwrap());
        assert_ne!(map_px(&d, m, 7, 12), before);
        d.undo();
        assert_eq!(map_px(&d, m, 7, 12), before);
    }

    fn manifest_version(bytes: &[u8]) -> u64 {
        use std::io::Read;
        let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
        let mut t = String::new();
        z.by_name("manifest.json").unwrap().read_to_string(&mut t).unwrap();
        serde_json::from_str::<serde_json::Value>(&t).unwrap()["format_version"].as_u64().unwrap()
    }

    #[test]
    fn flips_and_turns_move_the_vectors_with_the_drawing() {
        let (mut d, l) = doc();
        let m = d.normals_create(l, 0, 0, &Params::default()).unwrap();
        let nx = |d: &Document, x, y| decode(d.sprite.cel_on_canvas(d.sprite.normals_of(l).unwrap(), 0).unwrap().get(x, y).unwrap()).unwrap();
        let orig = d.sprite.cel_on_canvas(m, 0).unwrap();
        assert!(nx(&d, 6, 12)[0] < -0.4);
        d.flip(true, None).unwrap();
        // El borde izquierdo ahora es el derecho, y mira a la derecha.
        assert!(nx(&d, 17, 12)[0] > 0.4, "{:?}", nx(&d, 17, 12));
        d.flip(true, None).unwrap();
        assert_eq!(d.sprite.cel_on_canvas(m, 0).unwrap(), orig);
        d.flip(false, None).unwrap();
        assert!(nx(&d, 12, 17)[1] < -0.4, "el borde de arriba pasó abajo y ahora mira hacia abajo");
        d.flip(false, None).unwrap();
        // Girar a la derecha: lo de arriba (mira a +Y) pasa a la derecha y mira a +X.
        d.rotate(1);
        assert!(nx(&d, 17, 12)[0] > 0.4 && nx(&d, 17, 12)[1].abs() < 0.3, "{:?}", nx(&d, 17, 12));
        for _ in 0..3 {
            d.rotate(1);
        }
        assert_eq!(d.sprite.cel_on_canvas(m, 0).unwrap(), orig);
        d.rotate(2);
        d.rotate(2);
        assert_eq!(d.sprite.cel_on_canvas(m, 0).unwrap(), orig);
        d.sprite.validate().unwrap();
    }

    #[test]
    fn a_selection_takes_its_piece_of_the_map_along() {
        let (mut d, l) = doc();
        d.normals_create(l, 0, 0, &Params::default()).unwrap();
        let map = |d: &Document| d.sprite.cel_on_canvas(d.sprite.normals_of(d.sprite.layers_without_maps()[0]).unwrap(), 0).unwrap();
        let orig = map(&d);
        // Todo seleccionado: igual que voltear el sprite.
        let mut whole = crate::open_bytes(&d.save_bytes().unwrap(), 9).unwrap();
        whole.flip(true, None).unwrap();
        d.select_all();
        d.flip(true, Some((&[l], 0, (0, 0)))).unwrap();
        {
            let (a, b) = (map(&d), map(&whole));
            let diff: Vec<_> = (0..24).flat_map(|y| (0..24).map(move |x| (x, y))).filter(|&(x, y)| a.get(x, y) != b.get(x, y)).take(5).map(|(x, y)| (x, y, a.get(x, y), b.get(x, y))).collect();
            assert!(diff.is_empty(), "{diff:?}");
        }
        d.undo();
        assert_eq!(map(&d), orig, "un solo deshacer devuelve dibujo y mapa");
        // Solo la mitad izquierda: el borde izquierdo (6, 12) cae en 5 y mira a la derecha.
        d.select_rect(0, 0, 12, 24, crate::model::SelectMode::Replace);
        d.flip(true, Some((&[l], 0, (0, 0)))).unwrap();
        let n = |d: &Document, x, y| decode(map(d).get(x, y).unwrap()).unwrap();
        assert!(n(&d, 5, 12)[0] > 0.4, "{:?}", n(&d, 5, 12));
        assert_eq!(n(&d, 17, 12), decode(orig.get(17, 12).unwrap()).unwrap(), "lo de fuera no cambia");
        d.sprite.validate().unwrap();
        d.undo();
        assert_eq!(map(&d), orig);
    }

    #[test]
    fn a_floating_selection_turns_the_vectors_and_cancel_or_drop_keep_them_straight() {
        let (mut d, l) = doc();
        d.normals_create(l, 0, 0, &Params::default()).unwrap();
        let map = |d: &Document| d.sprite.cel_on_canvas(d.sprite.normals_of(d.sprite.layers_without_maps()[0]).unwrap(), 0).unwrap();
        let orig = map(&d);
        let mut whole = crate::open_bytes(&d.save_bytes().unwrap(), 9).unwrap();
        whole.rotate(1);
        d.select_all();
        d.float_begin(&[l], 0, false).unwrap();
        let t = d.floating().unwrap();
        d.float_set(crate::selection::Transform { angle: 90.0, ..t }).unwrap();
        assert_eq!(map(&d), map(&whole), "girar 90° la selección es girar el sprite");
        d.float_cancel();
        assert_eq!(map(&d), orig);
        // Un ángulo libre gira también el vector: el borde de arriba (+Y) pasa a mirar a la derecha-abajo.
        d.float_begin(&[l], 0, false).unwrap();
        let t = d.floating().unwrap();
        d.float_set(crate::selection::Transform { angle: 45.0, ..t }).unwrap();
        d.float_drop();
        let up = decode(orig.get(12, 6).unwrap()).unwrap();
        let moved = (0..24).flat_map(|y| (0..24).map(move |x| (x, y))).filter_map(|(x, y)| decode(map(&d).get(x, y).unwrap())).any(|v| (v[0] - up[1] * std::f32::consts::FRAC_1_SQRT_2).abs() < 0.15 && (v[1] - up[1] * std::f32::consts::FRAC_1_SQRT_2).abs() < 0.15);
        assert!(moved, "algún píxel tiene el vector de arriba girado 45°");
        d.sprite.validate().unwrap();
        d.undo();
        assert_eq!(map(&d), orig);
    }

    #[test]
    fn copy_and_paste_carry_the_piece_of_the_map() {
        let (mut d, l) = doc();
        let m = d.normals_create(l, 0, 0, &Params::default()).unwrap();
        d.select_rect(4, 4, 16, 16, crate::model::SelectMode::Replace);
        let (_, img) = d.copy_selection(l, 0);
        let map = d.copy_selection_map(l, 0).expect("la capa tiene mapa");
        assert_eq!((map.width, map.height), (img.width, img.height));
        // A una capa nueva: trae su propio mapa, en un solo deshacer.
        let layers_before = d.sprite.s.layers.len();
        let new = d.paste_as_layers_with_maps(l, vec![("Copia".into(), img.clone())], vec![Some(map.clone())], 0, 1, 4, 4).unwrap();
        d.float_drop();
        assert_eq!(d.sprite.s.layers.len(), layers_before + 2);
        let nm = d.sprite.normals_of(new[0]).expect("la capa nueva tiene mapa");
        assert_eq!(d.sprite.cel_on_canvas(nm, 0).unwrap().get(10, 16), d.sprite.cel_on_canvas(m, 0).unwrap().get(10, 16));
        d.sprite.validate().unwrap();
        d.undo();
        assert_eq!(d.sprite.s.layers.len(), layers_before);
        d.sprite.validate().unwrap();
        // A una capa con mapa: el trozo va a su mapa, movido con el dibujo.
        d.paste_with_maps(vec![(l, img.clone())], vec![Some(map.clone())], 0, 1, 6, 4).unwrap();
        d.float_drop();
        assert_eq!(d.sprite.cel_on_canvas(m, 0).unwrap().get(12, 10).map(|c| c[3]), Some(255));
        d.sprite.validate().unwrap();
        d.undo();
        // A una capa sin mapa: solo el dibujo.
        let plain = d.paste_as_layers(l, vec![("Otra".into(), img.clone())], 0, 1, 0, 0).unwrap();
        d.float_drop();
        d.paste_with_maps(vec![(plain[0], img)], vec![Some(map)], 0, 1, 0, 0).unwrap();
        d.float_drop();
        assert!(d.sprite.normals_of(plain[0]).is_none());
        d.sprite.validate().unwrap();
    }

    #[test]
    fn save_keeps_the_map_and_a_sprite_without_one_keeps_the_old_format() {
        let (mut d, l) = doc();
        let v = manifest_version(&d.save_bytes().unwrap());
        assert!(v < 4, "sin mapa sigue en el formato de antes: {v}");
        let m = d.normals_create(l, 0, 0, &Params::default()).unwrap();
        let bytes = d.save_bytes().unwrap();
        assert_eq!(manifest_version(&bytes), 4);
        let back = crate::open_bytes(&bytes, 9).unwrap();
        back.sprite.validate().unwrap();
        let bm = back.sprite.normals_of(back.sprite.layers_without_maps()[0]).unwrap();
        assert_eq!(back.sprite.cel_on_canvas(bm, 0), d.sprite.cel_on_canvas(m, 0));
    }

    #[test]
    fn exporting_the_drawing_leaves_the_map_out_and_the_normals_match_in_size() {
        let (mut d, l) = doc();
        let plain = crate::export::png(&d.sprite, 0, OPTS).unwrap();
        d.normals_create(l, 0, 0, &Params::default()).unwrap();
        assert_eq!(crate::export::png(&d.sprite, 0, OPTS).unwrap(), plain);
        let n = crate::normal_export::normals_sprite(&d.sprite).unwrap();
        let a = crate::format::decode_png(&plain).unwrap();
        let b = crate::format::decode_png(&crate::export::png(&n, 0, OPTS).unwrap()).unwrap();
        assert_eq!((a.width, a.height), (b.width, b.height));
        let (sa, _) = crate::export::sheet(&d.sprite, &[0], crate::export::SheetLayout::Horizontal, 1, false, OPTS, "a.png").unwrap();
        let (sb, jb) = crate::export::sheet(&n, &[0], crate::export::SheetLayout::Horizontal, 1, false, OPTS, "a_n.png").unwrap();
        let (da, db) = (crate::format::decode_png(&sa).unwrap(), crate::format::decode_png(&sb).unwrap());
        assert_eq!((da.width, da.height), (db.width, db.height));
        assert!(jb.contains("a_n.png"));
        // Donde el dibujo es transparente no hay normal.
        assert!(a.data.chunks_exact(4).zip(b.data.chunks_exact(4)).all(|(x, y)| x[3] > 0 || y[3] == 0));
        // El .ase no lleva el mapa como capa.
        let ase = crate::ase::save(&d.sprite, false).unwrap();
        let back = crate::ase::open(&ase, 3).unwrap();
        assert_eq!(back.sprite.s.layers.len(), 1);
    }

    #[test]
    fn long_sequences_of_layer_operations_stay_valid() {
        let (mut d, a) = doc();
        let m = d.normals_create(a, 0, 0, &Params::default()).unwrap();
        let b = d.layer_add(Some(m), false);
        d.set_pixels(b, 0, &[(1, 1, [9, 9, 9, 255]), (2, 1, [9, 9, 9, 255])], "x").unwrap();
        d.normals_create(b, 0, 0, &Params { shape: 0.5, ..Params::default() }).unwrap();
        d.sprite.validate().unwrap();
        let ok = |d: &Document| d.sprite.validate().unwrap();
        // Duplicar, mover, agrupar, desagrupar.
        let dup = d.layers_duplicate(&[a]).unwrap();
        ok(&d);
        assert_eq!(d.sprite.s.layers.iter().filter(|l| l.normal_of.is_some()).count(), 3);
        let a2 = dup.layers[0];
        d.layer_move(a2, 1).unwrap();
        ok(&d);
        for l in &d.sprite.s.layers {
            if let Some(base) = l.normal_of {
                let i = d.sprite.layer_index(base).unwrap();
                assert_eq!(d.sprite.s.layers[i + 1].id, l.id, "cada mapa justo encima de su capa");
            }
        }
        let g = d.layers_group(&[a2, b]).unwrap();
        ok(&d);
        let (pm, pb) = (d.sprite.normals_of(b).unwrap(), b);
        assert_eq!(d.sprite.layer(pm).unwrap().parent, d.sprite.layer(pb).unwrap().parent, "el mapa va al grupo con su capa");
        d.layer_ungroup(g).unwrap();
        ok(&d);
        // Copiar y pegar capas y cels.
        let clip = d.copy_layers(&[a]).unwrap();
        d.paste_clip(&clip, &[b], 0).unwrap();
        ok(&d);
        let cels = d.copy_cels(&[a], 0, 0).unwrap();
        d.paste_clip(&cels, &[b], 0).unwrap();
        ok(&d);
        // Frames.
        d.frame_add(0, true);
        let fr = d.copy_frames(0, 0).unwrap();
        d.paste_clip(&fr, &[a], 1).unwrap();
        ok(&d);
        // Combinar y borrar.
        d.layer_merge_down(b).ok();
        ok(&d);
        let all: Vec<LayerId> = d.sprite.s.layers.iter().map(|l| l.id).collect();
        d.layers_merge(&all, "x").unwrap();
        ok(&d);
        assert!(d.sprite.normals_of(d.sprite.s.layers.iter().find(|l| l.normal_of.is_none()).unwrap().id).is_some(), "la combinada tiene mapa");
        d.layer_to_background(d.sprite.s.layers.iter().find(|l| l.normal_of.is_none()).unwrap().id, [0, 0, 0, 255]).unwrap();
        ok(&d);
        d.normals_clear(d.sprite.s.layers[0].id).unwrap();
        ok(&d);
        let before = d.sprite.s.layers.len();
        while d.undo().is_some() {
            ok(&d);
        }
        while d.redo().is_some() {
            ok(&d);
        }
        assert_eq!(d.sprite.s.layers.len(), before);
        d.sprite.selection = Some(Mask::rect(0, 0, 24, 24));
        let sel = d.from_selection((0, 0), 4).unwrap();
        sel.sprite.validate().unwrap();
    }

    #[test]
    fn indexed_and_gray_leave_the_map_alone() {
        for mode in [ColorMode::Indexed, ColorMode::Grayscale] {
            let (mut d, l) = doc();
            let m = d.normals_create(l, 0, 0, &Params::default()).unwrap();
            let before = d.sprite.cel_on_canvas(m, 0).unwrap();
            d.set_color_mode(mode, false);
            assert_eq!(d.sprite.cel_on_canvas(m, 0).unwrap(), before, "{mode:?}: convertir");
            let dir = encode([0.3, -0.4, 0.8]);
            d.set_pixels(m, 0, &[(12, 12, dir)], "x").unwrap();
            assert_eq!(d.sprite.cel_on_canvas(m, 0).unwrap().get(12, 12), Some(dir), "{mode:?}: pintar");
            d.fill(m, 0, 12, 12, encode([-0.5, 0.2, 0.7]), false, 0).unwrap();
            assert_eq!(d.sprite.cel_on_canvas(m, 0).unwrap().get(12, 12), Some(encode([-0.5, 0.2, 0.7])), "{mode:?}: bote");
            let clip = d.copy_cels(&[m], 0, 0).unwrap();
            d.paste_clip(&clip, &[m], 0).unwrap();
            assert_eq!(d.sprite.cel_on_canvas(m, 0).unwrap().get(12, 12), Some(encode([-0.5, 0.2, 0.7])), "{mode:?}: pegar");
            d.sprite.validate().unwrap();
        }
    }

    #[test]
    fn painting_a_direction_with_the_pencil_is_one_undo_step() {
        let (mut d, l) = doc();
        let m = d.normals_create(l, 0, 0, &Params::default()).unwrap();
        let before = d.sprite.cel_on_canvas(m, 0).unwrap();
        let s = StrokeSettings { color: encode([0.5, 0.5, 0.7]), size: 3, ..Default::default() };
        d.stroke_begin(m, 0, s, 10, 10).unwrap();
        d.stroke_move(&[(12, 10), (14, 12)]);
        d.stroke_end();
        assert_ne!(d.sprite.cel_on_canvas(m, 0).unwrap(), before);
        d.undo();
        assert_eq!(d.sprite.cel_on_canvas(m, 0).unwrap(), before);
    }

    const OPTS: crate::export::ExportOpts = crate::export::ExportOpts { scale: 1, pixel_resolution: false, apply_ratio: false };
}
