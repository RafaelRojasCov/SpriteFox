//! Copiar frames, capas o cels y pegarlos en el mismo sprite o en otro.
//!
//! Un `Clip` es una foto suelta de un trozo del documento: no cambia si el
//! original cambia o se cierra. Al pegar, las imágenes se adaptan al sprite de
//! destino (subdivisión, modo de color y tamaño del lienzo: se centran).

use crate::cels::{align, reframe};
use crate::document::{Document, Error};
use crate::history::{Entry, Op};
use crate::layers::relayout;
use crate::model::*;
use crate::selection::rescale;
use serde::Serialize;
use std::collections::HashMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ClipKind {
    /// Frames enteros, con todas sus capas.
    Frames,
    /// Capas enteras, con todos sus frames.
    Layers,
    /// Unos frames de unas capas.
    Cels,
}

#[derive(Clone, Debug)]
pub struct Clip {
    pub kind: ClipKind,
    width: u32,
    height: u32,
    subdivision: u8,
    /// En orden de árbol, de abajo arriba.
    layers: Vec<Layer>,
    frames: Vec<Frame>,
    /// El frame, contado desde el primero copiado.
    cels: HashMap<(LayerId, FrameIdx), Cel>,
    images: HashMap<ImageId, Image>,
    /// Los tilesets de las capas de tiles, con las imágenes de sus tiles, y
    /// las cuadrículas de sus cels: viajan con la capa.
    tilesets: Vec<(Tileset, Vec<Image>)>,
    grids: HashMap<ImageId, TileGrid>,
}

/// Dónde quedó lo pegado.
#[derive(Debug, PartialEq, Serialize)]
pub struct Pasted {
    /// Primer frame y cuántos.
    pub frame: FrameIdx,
    pub frames: u32,
    /// Las capas que recibieron algo (en `Layers`, las de fuera de los grupos).
    pub layers: Vec<LayerId>,
    /// Capas y frames que hubo que crear.
    pub new_layers: u32,
    pub new_frames: u32,
}

impl Clip {
    pub fn frame_count(&self) -> usize {
        self.frames.len()
    }

    /// Capas copiadas, sin contar las de dentro de los grupos.
    pub fn top_layers(&self) -> usize {
        self.tops().count()
    }

    fn tops(&self) -> impl Iterator<Item = &Layer> {
        self.layers.iter().filter(|l| !self.has(l.parent) && l.normal_of.is_none())
    }

    fn has(&self, id: Option<LayerId>) -> bool {
        id.is_some_and(|p| self.layers.iter().any(|l| l.id == p))
    }
}

impl Document {
    pub fn copy_frames(&mut self, from: FrameIdx, to: FrameIdx) -> Result<Clip, Error> {
        let layers = self.sprite.s.layers.clone();
        self.clip(ClipKind::Frames, layers, from, to)
    }

    /// Las capas `ids`; un grupo va con todo lo que tiene dentro.
    pub fn copy_layers(&mut self, ids: &[LayerId]) -> Result<Clip, Error> {
        let layers = self.chosen(&self.sprite.follow_bases(ids));
        let last = self.sprite.s.frames.len() as u32 - 1;
        self.clip(ClipKind::Layers, layers, 0, last)
    }

    pub fn copy_cels(&mut self, ids: &[LayerId], from: FrameIdx, to: FrameIdx) -> Result<Clip, Error> {
        let mut layers = self.chosen(ids);
        layers.retain(|l| l.kind.has_pixels());
        self.clip(ClipKind::Cels, layers, from, to)
    }

    fn chosen(&self, ids: &[LayerId]) -> Vec<Layer> {
        let sp = &self.sprite;
        let picked = |id: LayerId| ids.iter().any(|&i| i == id || sp.inside(id, i));
        // El mapa de normales va con su capa.
        sp.s.layers.iter().filter(|l| picked(l.id) || l.normal_of.is_some_and(picked)).cloned().collect()
    }

    fn clip(&mut self, kind: ClipKind, layers: Vec<Layer>, from: FrameIdx, to: FrameIdx) -> Result<Clip, Error> {
        self.float_drop();
        let sp = &self.sprite;
        if from > to || to as usize >= sp.s.frames.len() {
            return Err(Error::Invalid("Esos frames no existen.".into()));
        }
        if layers.is_empty() {
            return Err(Error::Invalid("No hay ninguna capa que copiar.".into()));
        }
        let cels: HashMap<_, _> = sp
            .s
            .cels
            .iter()
            .filter(|((l, f), _)| (from..=to).contains(f) && layers.iter().any(|x| x.id == *l))
            .map(|(&(l, f), &c)| ((l, f - from), c))
            .collect();
        let images = cels.values().map(|c| (c.image, sp.images[&c.image].clone())).collect();
        let grids = cels.values().filter_map(|c| sp.s.grids.get(&c.image).map(|g| (c.image, g.clone()))).collect();
        let mut tilesets: Vec<(Tileset, Vec<Image>)> = Vec::new();
        for t in layers.iter().filter(|l| l.kind == LayerKind::Tilemap).filter_map(|l| l.tileset).filter_map(|t| crate::tilemap::tileset(sp, t)) {
            if !tilesets.iter().any(|(o, _)| o.id == t.id) {
                tilesets.push((t.clone(), t.tiles.iter().map(|id| sp.images[id].clone()).collect()));
            }
        }
        let mut frames = sp.s.frames[from as usize..=to as usize].to_vec();
        if kind == ClipKind::Layers {
            // Los frames del final en los que estas capas no tienen nada no cuentan.
            frames.truncate(cels.keys().map(|k| k.1 as usize + 1).max().unwrap_or(1));
        }
        Ok(Clip { kind, width: sp.width, height: sp.height, subdivision: sp.subdivision, layers, frames, cels, images, tilesets, grids })
    }

    /// Pega `clip` y devuelve dónde quedó, en un solo paso de deshacer.
    ///
    /// - Frames: detrás de `frame`. Cada capa va a la suya o a la que se llama
    ///   igual; si no hay, se crea.
    /// - Capas: encima de `target` (la última de la lista), siempre nuevas.
    /// - Cels: sobre las capas `target` a partir de `frame`, en lugar de lo que
    ///   hubiera. Con una sola, hacia arriba desde ella.
    pub fn paste_clip(&mut self, clip: &Clip, target: &[LayerId], frame: FrameIdx) -> Result<Pasted, Error> {
        self.paste_labeled(clip, target, frame, None)
    }

    /// Copias de las capas `ids`, justo encima.
    pub fn layers_duplicate(&mut self, ids: &[LayerId]) -> Result<Pasted, Error> {
        let clip = self.copy_layers(ids)?;
        let label = if clip.top_layers() > 1 { "duplicar capas" } else { "duplicar capa" };
        let above = clip.tops().last().map(|l| l.id);
        self.paste_labeled(&clip, above.as_slice(), 0, Some(label))
    }

    fn paste_labeled(&mut self, clip: &Clip, target: &[LayerId], frame: FrameIdx, label: Option<&str>) -> Result<Pasted, Error> {
        self.float_drop();
        if frame as usize >= self.sprite.s.frames.len() {
            return Err(Error::Invalid("Ese frame no existe.".into()));
        }
        let n = clip.frames.len() as u32;
        let before = Box::new(self.sprite.s.clone());
        let had: std::collections::HashSet<ImageId> = self.sprite.images.keys().copied().collect();
        let label = label.unwrap_or(match (clip.kind, n, clip.top_layers()) {
            (ClipKind::Frames, 1, _) => "pegar frame",
            (ClipKind::Frames, ..) => "pegar frames",
            (ClipKind::Layers, _, 1) => "pegar capa",
            (ClipKind::Layers, ..) => "pegar capas",
            (ClipKind::Cels, ..) if clip.cels.len() == 1 => "pegar cel",
            (ClipKind::Cels, ..) => "pegar cels",
        });

        // De cada capa copiada, a qué capa va.
        let map = match clip.kind {
            ClipKind::Frames => self.match_layers(clip),
            ClipKind::Layers => {
                let above = target.iter().filter_map(|&t| self.sprite.layer_index(t)).max();
                self.create_layers(clip, &clip.layers.iter().collect::<Vec<_>>(), HashMap::new(), above)
            }
            ClipKind::Cels => self.cel_layers(clip, target)?,
        };
        let new_layers = (self.sprite.s.layers.len() - before.layers.len()) as u32;

        // Hueco para los frames.
        let base = match clip.kind {
            ClipKind::Frames => frame + 1,
            ClipKind::Layers => 0,
            ClipKind::Cels => frame,
        };
        let new_frames = if clip.kind == ClipKind::Frames {
            crate::document::shift_frames(&mut self.sprite, base, n as i32);
            self.sprite.s.frames.splice(base as usize..base as usize, clip.frames.iter().copied());
            n
        } else {
            let have = self.sprite.s.frames.len() as u32;
            let extra = (base + n).saturating_sub(have);
            self.sprite.s.frames.extend_from_slice(&clip.frames[(n - extra) as usize..]);
            extra
        };
        if clip.kind == ClipKind::Cels {
            for l in map.values() {
                for f in base..base + n {
                    self.sprite.s.cels.remove(&(*l, f));
                }
            }
        }

        // Las imágenes, adaptadas a este sprite. Las vinculadas lo siguen estando.
        let mut ops = Vec::new();
        let mut images = HashMap::new();
        let mut cels: Vec<_> = clip.cels.iter().collect();
        cels.sort_by_key(|(k, _)| **k);
        for (&(l, f), c) in cels {
            let Some(&to) = map.get(&l) else { continue };
            if let std::collections::hash_map::Entry::Vacant(e) = images.entry(c.image) {
                // Una cuadrícula que casa con el tileset de la capa de destino se
                // copia y su imagen se pinta con los tiles de aquí (ya en el modo
                // de color de este sprite); si no, la capa de tiles se re-tesela
                // con lo pegado (ver `tilemap`).
                let grid = self.grid_for(clip, l, c.image, to);
                let (img, at) = match &grid {
                    Some((ts, g)) => (crate::tilemap::paint(&self.sprite, crate::tilemap::tileset(&self.sprite, *ts).unwrap(), g), (0, 0)),
                    None => self.fit_image(clip, &clip.images[&c.image], (c.x, c.y), self.sprite.is_normal_map(to)),
                };
                let id = self.ids.next_id();
                if let Some((_, g)) = grid {
                    self.sprite.s.grids.insert(id, g);
                }
                self.sprite.images.insert(id, img.clone());
                ops.push(Op::AddImage { id, image: img });
                e.insert((id, at));
            }
            let (id, at) = images[&c.image];
            let opacity = if self.sprite.layer(to).is_some_and(|l| l.is_background) { 255 } else { c.opacity };
            self.sprite.s.cels.insert((to, base + f), Cel { image: id, x: at.0, y: at.1, opacity });
        }
        let layers = match clip.kind {
            ClipKind::Layers => clip.tops().map(|l| map[&l.id]).collect(),
            _ => clip.layers.iter().filter_map(|l| map.get(&l.id).copied()).collect(),
        };
        // Las imágenes de los tiles de los tilesets que vinieron con lo pegado.
        let mut fresh: Vec<ImageId> = self.sprite.images.keys().copied().filter(|id| !had.contains(id) && !images.values().any(|v| v.0 == *id)).collect();
        fresh.sort();
        ops.extend(fresh.into_iter().map(|id| Op::AddImage { id, image: self.sprite.images[&id].clone() }));
        ops.push(Op::Structure { before, after: Box::new(self.sprite.s.clone()) });
        self.history.push(Entry { label: label.into(), ops });
        self.changed();
        Ok(Pasted { frame: base, frames: n, layers, new_layers, new_frames })
    }

    /// El tileset de este sprite que hace de `id` del portapapeles: el mismo
    /// (mismo uuid y tamaño de tile) si ya está; si no, una copia nueva.
    fn import_tileset(&mut self, clip: &Clip, id: TilesetId) -> Option<TilesetId> {
        if let Some(o) = self.same_tileset(clip, id) {
            return Some(o);
        }
        let (t, imgs) = clip.tilesets.iter().find(|(t, _)| t.id == id)?;
        let sub = self.sprite.subdivision as u32;
        let (w, h) = (t.tile_w * sub, t.tile_h * sub);
        let mut tiles = Vec::new();
        for img in imgs {
            let mut img = if (img.width, img.height) == (w, h) { img.clone() } else { rescale(img, w, h) };
            crate::color_mode::conform_image(&self.sprite, &mut img);
            let id = self.ids.next_id();
            self.sprite.images.insert(id, img);
            tiles.push(id);
        }
        let new = self.ids.next_id();
        self.sprite.s.tilesets.push(Tileset { id: new, tiles, ..t.clone() });
        Some(new)
    }

    /// El tileset de este sprite que es el `id` del portapapeles (mismo uuid y
    /// tamaño de tile), si ya está. No crea nada.
    fn same_tileset(&self, clip: &Clip, id: TilesetId) -> Option<TilesetId> {
        let (t, _) = clip.tilesets.iter().find(|(t, _)| t.id == id)?;
        self.sprite.s.tilesets.iter().find(|o| o.uuid == t.uuid && (o.tile_w, o.tile_h) == (t.tile_w, t.tile_h)).map(|o| o.id)
    }

    /// La cuadrícula del cel copiado `image` (de la capa `from` del
    /// portapapeles) si sirve tal cual en la capa `to`: el mismo lienzo y
    /// sub-píxel, la capa de destino con ese mismo tileset y todas sus celdas
    /// con tiles que existen aquí. Con su tileset.
    fn grid_for(&self, clip: &Clip, from: LayerId, image: ImageId, to: LayerId) -> Option<(TilesetId, TileGrid)> {
        let g = clip.grids.get(&image)?;
        if clip.subdivision != self.sprite.subdivision || (clip.width, clip.height) != (self.sprite.width, self.sprite.height) {
            return None;
        }
        let to_ts = self.sprite.layer(to).filter(|x| x.kind == LayerKind::Tilemap).and_then(|x| x.tileset)?;
        let from_ts = clip.layers.iter().find(|x| x.id == from).and_then(|x| x.tileset)?;
        if self.same_tileset(clip, from_ts) != Some(to_ts) {
            return None;
        }
        let ts = crate::tilemap::tileset(&self.sprite, to_ts)?;
        let (w, h) = crate::tilemap::tile_size(&self.sprite, ts);
        let fits = g.cells.iter().all(|&r| crate::tilemap::index(r) < ts.tiles.len() && (r & crate::model::TILE_FLIP_D == 0 || w == h));
        fits.then(|| (to_ts, g.clone()))
    }

    /// La imagen de un cel copiado, con el sub-píxel, el tamaño y el modo de color de este sprite.
    fn fit_image(&self, clip: &Clip, img: &Image, off: (i32, i32), raw: bool) -> (Image, (i32, i32)) {
        let sp = &self.sprite;
        let (from, to) = (clip.subdivision as u32, sp.subdivision as u32);
        let k = |v: i32| v * to as i32 / from as i32;
        let (mut img, off) = if from == to {
            (img.clone(), off)
        } else {
            let (img, off) = align(img, off, from as i32);
            (rescale(&img, img.width * to / from, img.height * to / from), (k(off.0), k(off.1)))
        };
        if !raw {
            crate::color_mode::conform_image(sp, &mut img);
        }
        let center = |space: u32, size: u32| (space as i32 - k(size as i32)).div_euclid(2).div_euclid(to as i32) * to as i32;
        let at = (off.0 + center(sp.width, clip.width), off.1 + center(sp.height, clip.height));
        reframe(&img, at, sp.width, sp.height)
    }

    /// Para pegar frames: la misma capa, el fondo con el fondo, o la que se
    /// llama igual. Las que no están se crean arriba, si traen algo.
    fn match_layers(&mut self, clip: &Clip) -> HashMap<LayerId, LayerId> {
        let mut map: HashMap<LayerId, LayerId> = HashMap::new();
        let tests: [fn(&Layer, &Layer) -> bool; 3] = [
            |a, b| a.uuid == b.uuid && a.normal_of.is_some() == b.normal_of.is_some(),
            |a, b| a.is_background && b.is_background,
            |a, b| a.kind == b.kind && a.name == b.name && !a.is_background && !b.is_background && a.normal_of.is_some() == b.normal_of.is_some(),
        ];
        for same in tests {
            // De arriba abajo, para que dos capas con el mismo nombre no se crucen.
            for l in clip.layers.iter().rev() {
                if !map.contains_key(&l.id) {
                    let found = self.sprite.s.layers.iter().rev().find(|o| same(l, o) && !map.values().any(|&v| v == o.id));
                    if let Some(o) = found {
                        map.insert(l.id, o.id);
                    }
                }
            }
        }
        // Un mapa casa con el de la capa que le tocó, y solo con ese.
        for m in clip.layers.iter().filter(|l| l.normal_of.is_some()) {
            if let Some(&t) = map.get(&m.id) {
                if self.sprite.layer(t).and_then(|x| x.normal_of) != m.normal_of.and_then(|b| map.get(&b).copied()) {
                    map.remove(&m.id);
                }
            }
        }
        let mut new: Vec<&Layer> = clip.layers.iter().filter(|l| !map.contains_key(&l.id) && clip.cels.keys().any(|k| k.0 == l.id)).collect();
        // Un mapa nuevo solo si su capa está (ya o también nueva) y no tiene ya el suyo.
        let maps_ok: Vec<LayerId> = new
            .iter()
            .filter(|l| l.normal_of.is_some_and(|b| new.iter().any(|x| x.id == b) || map.get(&b).is_some_and(|&t| self.sprite.normals_of(t).is_none())))
            .map(|l| l.id)
            .collect();
        new.retain(|l| l.normal_of.is_none() || maps_ok.contains(&l.id));
        // Y los grupos que las contienen.
        let mut i = 0;
        while let Some(l) = new.get(i) {
            let group = l.parent.and_then(|p| clip.layers.iter().find(|g| g.id == p));
            if let Some(g) = group.filter(|g| !map.contains_key(&g.id) && !new.iter().any(|x| x.id == g.id)) {
                new.push(g);
            }
            i += 1;
        }
        self.create_layers(clip, &new, map, None)
    }

    /// Crea las capas `new` de `clip` encima de la posición `above` (o arriba
    /// del todo), y las añade a `map`.
    fn create_layers(&mut self, clip: &Clip, new: &[&Layer], mut map: HashMap<LayerId, LayerId>, above: Option<usize>) -> HashMap<LayerId, LayerId> {
        let (at, parent) = match above {
            Some(i) => (i + 1, self.sprite.s.layers[i].parent),
            None => (self.sprite.s.layers.len(), None),
        };
        let mut made = Vec::new();
        for l in new {
            let id = self.ids.next_id();
            let twin = !clip.has(l.parent) && self.sprite.s.layers.iter().any(|o| o.uuid == l.uuid);
            let name = if twin { format!("{} copia", l.name) } else { l.name.clone() };
            map.insert(l.id, id);
            let mut reference = l.reference.clone();
            if let Some(r) = &mut reference {
                let (to, from) = (self.sprite.subdivision as i32, clip.subdivision as i32);
                let k = to as f64 / from as f64;
                // Como `fit_image`: en el centro, sin partir píxeles.
                let center = |space: u32, size: u32| ((space as f64 - size as f64 * k) / 2.0 / to as f64).floor() * to as f64;
                r.stretch(k, k);
                r.shift(center(self.sprite.width, clip.width), center(self.sprite.height, clip.height));
            }
            let tileset = l.tileset.filter(|_| l.kind == LayerKind::Tilemap).and_then(|t| self.import_tileset(clip, t));
            let kind = if l.kind == LayerKind::Tilemap && tileset.is_none() { LayerKind::Image } else { l.kind };
            made.push(Layer { id, uuid: self.ids.uuid(), name, is_background: false, reference, tileset, kind, ..(*l).clone() });
        }
        for l in &mut made {
            l.parent = l.parent.and_then(|p| map.get(&p).copied()).or(parent);
            // Sin su capa, un mapa no es de nadie: queda como imagen suelta.
            l.normal_of = l.normal_of.and_then(|b| map.get(&b).copied());
        }
        let layers = &mut self.sprite.s.layers;
        layers.splice(at..at, made);
        relayout(layers);
        map
    }

    /// Para pegar cels: las capas elegidas si son tantas como las copiadas; si
    /// no, desde la más baja de ellas hacia arriba.
    fn cel_layers(&mut self, clip: &Clip, target: &[LayerId]) -> Result<HashMap<LayerId, LayerId>, Error> {
        let sp = &self.sprite;
        // Los mapas siguen a su capa; solo un portapapeles de puros mapas va a mapas.
        let only_maps = clip.layers.iter().all(|l| l.normal_of.is_some());
        let main: Vec<&Layer> = clip.layers.iter().filter(|l| l.normal_of.is_none() || only_maps).collect();
        let images: Vec<LayerId> = sp.s.layers.iter().filter(|l| l.kind.has_pixels() && l.normal_of.is_some() == only_maps).map(|l| l.id).collect();
        let chosen: Vec<LayerId> = images.iter().copied().filter(|l| target.contains(l)).collect();
        let Some(&first) = chosen.first() else { return Err(Error::NotImage) };
        let rows = if chosen.len() == main.len() { chosen } else { images.iter().copied().skip_while(|&l| l != first).collect() };
        let mut map: HashMap<LayerId, LayerId> = main.iter().map(|l| l.id).zip(rows).collect();
        for m in clip.layers.iter().filter(|l| l.normal_of.is_some() && !only_maps) {
            if let Some(e) = m.normal_of.and_then(|b| map.get(&b)).and_then(|&t| sp.normals_of(t)) {
                map.insert(m.id, e);
            }
        }
        if map.values().any(|&l| sp.effectively_locked(l)) {
            return Err(Error::Locked);
        }
        let mut new: Vec<&Layer> = main.iter().copied().filter(|l| !map.contains_key(&l.id)).collect();
        if !only_maps {
            // Un mapa nuevo, para la capa que no tenía.
            let maps: Vec<&Layer> = clip.layers.iter().filter(|l| !map.contains_key(&l.id) && l.normal_of.is_some_and(|b| map.contains_key(&b) || new.iter().any(|x| x.id == b))).collect();
            new.extend(maps);
        }
        Ok(self.create_layers(clip, &new, map, None))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::{Background, LayerProps};

    const RED: Rgba = [255, 0, 0, 255];
    const BLUE: Rgba = [0, 0, 255, 255];
    const NONE: Rgba = [0; 4];

    fn doc(w: u32, h: u32, sub: u8, seed: u64) -> Document {
        Document::new(w, h, ColorMode::Rgba, Background::Transparent, sub, seed).unwrap()
    }
    fn first(d: &Document) -> LayerId {
        d.sprite.s.layers[0].id
    }
    fn dot(d: &mut Document, l: LayerId, f: u32, x: i32, y: i32, c: Rgba) {
        d.set_pixels(l, f, &[(x, y, c)], "x").unwrap();
    }
    fn names(d: &Document) -> Vec<&str> {
        d.sprite.s.layers.iter().map(|l| l.name.as_str()).collect()
    }
    fn name(d: &mut Document, l: LayerId, n: &str) {
        d.layer_set(l, LayerProps { name: Some(n.into()), ..Default::default() }).unwrap();
    }

    #[test]
    fn frames_inside_the_same_sprite() {
        let mut d = doc(4, 4, 1, 1);
        let l = first(&d);
        dot(&mut d, l, 0, 0, 0, RED);
        d.frame_add(0, false);
        dot(&mut d, l, 1, 1, 0, BLUE);
        d.frame_set_duration(1, 250).unwrap();
        let clip = d.copy_frames(0, 1).unwrap();
        dot(&mut d, l, 0, 3, 3, RED); // lo copiado ya no cambia
        let p = d.paste_clip(&clip, &[l], 1).unwrap();
        assert_eq!(p, Pasted { frame: 2, frames: 2, layers: vec![l], new_layers: 0, new_frames: 2 });
        assert_eq!(d.sprite.s.frames.iter().map(|f| f.duration_ms).collect::<Vec<_>>(), [100, 250, 100, 250]);
        assert_eq!((d.pick(2, 0, 0), d.pick(2, 3, 3), d.pick(3, 1, 0)), (RED, NONE, BLUE));
        // No están vinculados con los de origen.
        dot(&mut d, l, 2, 0, 0, BLUE);
        assert_eq!(d.pick(0, 0, 0), RED);
        d.undo();
        d.undo();
        assert_eq!(d.sprite.s.frames.len(), 2);
        d.redo();
        assert_eq!(d.pick(3, 1, 0), BLUE);
        d.sprite.validate().unwrap();
    }

    #[test]
    fn frames_to_another_sprite_find_their_layers() {
        let mut a = doc(4, 4, 1, 1);
        let body = first(&a);
        name(&mut a, body, "cuerpo");
        let arm = a.layer_add(Some(body), false);
        name(&mut a, arm, "brazo");
        let g = a.layers_group(&[arm]).unwrap();
        let empty = a.layer_add(None, false);
        name(&mut a, empty, "vacía");
        dot(&mut a, body, 0, 0, 0, RED);
        dot(&mut a, arm, 0, 1, 0, BLUE);
        let clip = a.copy_frames(0, 0).unwrap();

        let mut b = doc(6, 6, 1, 2);
        let l = first(&b);
        name(&mut b, l, "cuerpo");
        let p = b.paste_clip(&clip, &[l], 0).unwrap();
        // «cuerpo» va a la suya; «brazo» llega con su grupo; la vacía, no.
        assert_eq!(names(&b), ["cuerpo", "brazo", &a.sprite.layer(g).unwrap().name]);
        assert_eq!((p.new_layers, p.frame), (2, 1));
        // 4×4 en 6×6: centrado.
        assert_eq!((b.pick(1, 1, 1), b.pick(1, 2, 1), b.pick(0, 1, 1)), (RED, BLUE, NONE));
        b.sprite.validate().unwrap();
        // Otra vez: ya están todas.
        assert_eq!(b.paste_clip(&clip, &[l], 0).unwrap().new_layers, 0);
        b.undo();
        b.undo();
        assert_eq!((names(&b), b.sprite.s.frames.len()), (vec!["cuerpo"], 1));
    }

    #[test]
    fn layers_go_above_with_their_whole_animation() {
        let mut a = doc(2, 2, 1, 1);
        let l = first(&a);
        dot(&mut a, l, 0, 0, 0, RED);
        a.frame_add(0, false);
        a.frame_add(1, false);
        dot(&mut a, l, 1, 1, 1, BLUE);
        a.layer_set(l, LayerProps { opacity: Some(128), blend: Some(BlendMode::Multiply), ..Default::default() }).unwrap();
        let clip = a.copy_layers(&[l]).unwrap();
        assert_eq!(clip.frame_count(), 2, "el tercero está vacío en esa capa");

        let mut b = doc(2, 2, 1, 2);
        let base = first(&b);
        let p = b.paste_clip(&clip, &[base], 0).unwrap();
        assert_eq!((p.new_layers, p.new_frames), (1, 1));
        let n = b.sprite.layer(p.layers[0]).unwrap();
        assert_eq!((n.opacity, n.blend, n.name.as_str()), (128, BlendMode::Multiply, "Capa 1"));
        assert_eq!(b.pick(1, 1, 1), [0, 0, 255, 128]);
        b.undo();
        assert_eq!((b.sprite.s.layers.len(), b.sprite.s.frames.len()), (1, 1));
    }

    #[test]
    fn duplicating_a_group_keeps_its_tree() {
        let mut d = doc(2, 2, 1, 1);
        let l = first(&d);
        dot(&mut d, l, 0, 0, 0, RED);
        let g = d.layers_group(&[l]).unwrap();
        let top = d.layer_add(None, false);
        let p = d.layers_duplicate(&[g]).unwrap();
        assert_eq!(names(&d), ["Capa 1", "Grupo 1", "Capa 1", "Grupo 1 copia", "Capa 2"]);
        assert_eq!(d.sprite.s.layers[2].parent, Some(p.layers[0]));
        assert_eq!(d.sprite.s.layers[4].id, top);
        assert_eq!(d.sprite.s.cels.len(), 2);
        d.sprite.validate().unwrap();
        assert_eq!(d.undo().as_deref(), Some("duplicar capa"));
        // El fondo se duplica como capa normal.
        let mut d = Document::new(2, 2, ColorMode::Rgba, Background::White, 1, 1).unwrap();
        d.layers_duplicate(&[first(&d)]).unwrap();
        assert!(d.sprite.s.layers[0].is_background && !d.sprite.s.layers[1].is_background);
        d.sprite.validate().unwrap();
    }

    #[test]
    fn cels_replace_what_was_there_and_grow_the_sprite() {
        let mut d = doc(2, 2, 1, 1);
        let l = first(&d);
        dot(&mut d, l, 0, 0, 0, RED);
        d.frame_add(0, false); // vacío
        d.frame_add(1, false);
        dot(&mut d, l, 2, 1, 1, BLUE);
        let top = d.layer_add(None, false);
        let clip = d.copy_cels(&[l], 0, 1).unwrap();
        // En la otra capa, desde el último frame: hace falta uno más.
        let p = d.paste_clip(&clip, &[top], 2).unwrap();
        assert_eq!((p.frame, p.new_frames, p.layers), (2, 1, vec![top]));
        assert_eq!((d.pick(2, 0, 0), d.pick(2, 1, 1)), (RED, BLUE));
        // En la misma, sustituye; un cel vacío copiado vacía.
        d.undo();
        d.paste_clip(&clip, &[l], 1).unwrap();
        assert_eq!((d.pick(1, 0, 0), d.pick(2, 1, 1)), (RED, NONE));
        // Dos capas copiadas y una elegida: hacia arriba, y la que falta se crea.
        let two = d.copy_cels(&[l, top], 0, 0).unwrap();
        assert_eq!(d.paste_clip(&two, &[top], 0).unwrap().new_layers, 1);
        d.layer_set(l, LayerProps { locked: Some(true), ..Default::default() }).unwrap();
        let rev = d.revision;
        assert_eq!(d.paste_clip(&clip, &[l], 0), Err(Error::Locked));
        assert_eq!(d.revision, rev, "si falla, no cambia nada");
    }

    #[test]
    fn linked_cels_stay_linked() {
        let mut d = doc(2, 2, 1, 1);
        let l = first(&d);
        dot(&mut d, l, 0, 0, 0, RED);
        d.frame_add(0, false);
        d.cel_link(l, 0, 1).unwrap();
        let clip = d.copy_frames(0, 1).unwrap();
        d.paste_clip(&clip, &[l], 1).unwrap();
        let img = |f| d.sprite.s.cels[&(l, f)].image;
        assert_eq!(img(2), img(3));
        assert_ne!(img(0), img(2));
    }

    #[test]
    fn it_adapts_to_subpixels_and_color_mode() {
        let mut a = doc(2, 2, 1, 1);
        let l = first(&a);
        dot(&mut a, l, 0, 1, 0, RED);
        let clip = a.copy_layers(&[l]).unwrap();
        let mut b = doc(2, 2, 3, 2);
        b.set_color_mode(ColorMode::Grayscale, false);
        let base = first(&b);
        b.paste_clip(&clip, &[base], 0).unwrap();
        let gray = crate::color_mode::to_gray(RED);
        assert_eq!((b.pick(0, 2, 0), b.pick(0, 3, 0), b.pick(0, 5, 2), b.pick(0, 3, 3)), (NONE, gray, gray, NONE));
        // Y de vuelta, de 3×3 a 2×2.
        let top = b.sprite.s.layers[1].id;
        let clip = b.copy_layers(&[top]).unwrap();
        let mut c = doc(2, 2, 2, 3);
        let base = first(&c);
        c.paste_clip(&clip, &[base], 0).unwrap();
        assert_eq!((c.pick(0, 1, 0), c.pick(0, 2, 0), c.pick(0, 3, 1), c.pick(0, 2, 2)), (NONE, gray, gray, NONE));
    }
}
