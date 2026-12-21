//! Capa de fondo, capa en solitario, grupos y combinar capas.

use crate::document::{over, Document, Error};
use crate::history::{Entry, Op};
use crate::model::*;

impl Document {
    /// Convierte una capa de imagen en el fondo: baja del todo, queda opaca y
    /// lo transparente se rellena con `bg`. Cada frame sin cel recibe uno lleno.
    pub fn layer_to_background(&mut self, id: LayerId, bg: Rgba) -> Result<(), Error> {
        let l = self.sprite.layer(id).ok_or_else(|| Error::Invalid("Esa capa no existe.".into()))?;
        if l.kind != LayerKind::Image || l.parent.is_some() || l.normal_of.is_some() {
            return Err(Error::Invalid("Solo una capa de imagen fuera de grupos puede ser el fondo.".into()));
        }
        if self.sprite.s.layers.iter().any(|l| l.is_background) {
            return Err(Error::Invalid("El sprite ya tiene una capa de fondo.".into()));
        }
        let bg = crate::color_mode::conform(&self.sprite, [bg[0], bg[1], bg[2], 255]);
        let frames = self.sprite.s.frames.len() as FrameIdx;
        let missing: Vec<FrameIdx> = (0..frames).filter(|f| !self.sprite.s.cels.contains_key(&(id, *f))).collect();
        let new_ids: Vec<ImageId> = missing.iter().map(|_| self.ids.next_id()).collect();
        self.whole("convertir en fondo", |sp| {
            let i = sp.layer_index(id).unwrap();
            let mut l = sp.s.layers.remove(i);
            l.is_background = true;
            l.opacity = 255;
            l.blend = BlendMode::Normal;
            l.visible = true;
            sp.s.layers.insert(0, l);
            crate::normal_layers::attach_maps(&mut sp.s.layers);
            let mut done = Vec::new();
            for f in 0..frames {
                if let Some(c) = sp.s.cels.get_mut(&(id, f)) {
                    c.opacity = 255;
                    if done.contains(&c.image) {
                        continue;
                    }
                    done.push(c.image);
                    let img = sp.images.get_mut(&c.image).unwrap();
                    for px in img.data.chunks_exact_mut(4) {
                        let c = over([px[0], px[1], px[2], px[3]], bg);
                        px.copy_from_slice(&c);
                    }
                }
            }
            for (f, img_id) in missing.into_iter().zip(new_ids) {
                sp.images.insert(img_id, Image::filled(sp.width, sp.height, bg));
                sp.s.cels.insert((id, f), Cel { image: img_id, x: 0, y: 0, opacity: 255 });
            }
        });
        Ok(())
    }

    /// El fondo vuelve a ser una capa normal: se puede mover y tener transparencia.
    pub fn background_to_layer(&mut self, id: LayerId) -> Result<(), Error> {
        if !self.sprite.layer(id).is_some_and(|l| l.is_background) {
            return Err(Error::Invalid("Esa capa no es el fondo.".into()));
        }
        self.structural("convertir en capa", vec![], |sp, _| {
            if let Some(l) = sp.s.layers.iter_mut().find(|l| l.id == id) {
                l.is_background = false;
            }
        });
        Ok(())
    }

    /// Ver solo esta capa: oculta las demás. Si ya estaba sola, vuelve a
    /// mostrarlas todas. Sus grupos padre y sus hijos siguen visibles.
    pub fn layer_solo(&mut self, id: LayerId) -> Result<(), Error> {
        if self.sprite.layer(id).is_none() {
            return Err(Error::Invalid("Esa capa no existe.".into()));
        }
        let sp = &self.sprite;
        let mut keep = vec![id];
        let mut cur = sp.layer(id).and_then(|l| l.parent);
        while let Some(p) = cur {
            keep.push(p);
            cur = sp.layer(p).and_then(|l| l.parent);
        }
        loop {
            let more: Vec<LayerId> = sp.s.layers.iter().filter(|l| l.parent.is_some_and(|p| keep.contains(&p)) && !keep.contains(&l.id)).map(|l| l.id).collect();
            if more.is_empty() {
                break;
            }
            keep.extend(more);
        }
        let alone = sp.s.layers.iter().all(|l| keep.contains(&l.id) || !l.visible);
        self.structural(if alone { "mostrar todas las capas" } else { "capa en solitario" }, vec![], |sp, _| {
            for l in sp.s.layers.iter_mut() {
                l.visible = alone || keep.contains(&l.id);
            }
        });
        Ok(())
    }
}

impl Document {
    /// Combina las capas de imagen elegidas en la más baja de ellas. El
    /// resultado se ve igual que antes: se compone tal como se ve en cada
    /// frame (opacidades y recortes incluidos), y la capa queda opaca al 100 %
    /// y sin recorte. Las capas ocultas no se combinan ni se vuelven visibles.
    /// La más baja conserva su modo de fusión. Un grupo elegido vale por las
    /// capas que contiene; si dentro solo queda la combinada, desaparece.
    pub fn layers_merge(&mut self, ids: &[LayerId], label: &str) -> Result<LayerId, Error> {
        let sp = &self.sprite;
        let mut chosen: Vec<LayerId> = sp
            .s
            .layers
            .iter()
            .filter(|l| l.kind.has_pixels() && l.normal_of.is_none() && sp.effectively_visible(l.id) && ids.iter().any(|&id| id == l.id || sp.inside(l.id, id)))
            .map(|l| l.id)
            .collect();
        chosen.dedup();
        let grouped = sp.s.layers.iter().any(|l| l.kind == LayerKind::Group && ids.contains(&l.id));
        if chosen.is_empty() || (chosen.len() < 2 && !grouped) {
            return Err(Error::Invalid("Para combinar hacen falta al menos dos capas de imagen visibles.".into()));
        }
        if let Some(l) = chosen.iter().filter_map(|id| sp.layer(*id)).find(|l| sp.effectively_locked(l.id)) {
            return Err(Error::Invalid(format!("«{}» está bloqueada. Desbloquéala para combinarla.", l.name)));
        }
        let target = chosen[0];
        let frames = sp.s.frames.len() as FrameIdx;
        let mut merged: Vec<(FrameIdx, Image)> = Vec::new();
        // El modo de la más baja y lo que hacen sus grupos se aplicará al resultado.
        // Si alguna viene de fuera de esos grupos, la combinada sale al grupo
        // que las contiene a todas y se lleva puesto lo que hacían los otros.
        let around = |id: LayerId| std::iter::successors(sp.layer(id).and_then(|l| l.parent), |&p| sp.layer(p).and_then(|l| l.parent));
        let common = around(target).find(|&g| chosen.iter().all(|&id| sp.inside(id, g)));
        let stays = sp.layer(target).unwrap().parent == common;
        let mut plain: Vec<LayerId> = common.into_iter().chain(common.into_iter().flat_map(around)).collect();
        if stays {
            plain.push(target);
        }
        let branch = around(target).take_while(|&g| Some(g) != common).last();
        let groups: Vec<LayerId> = sp.s.layers.iter().filter(|l| l.kind == LayerKind::Group && ids.contains(&l.id)).map(|l| l.id).collect();
        for f in 0..frames {
            if !chosen.iter().any(|id| sp.s.cels.contains_key(&(*id, f))) {
                continue;
            }
            let mut buf = Vec::new();
            crate::render::composite_plain(sp, f, &mut buf, &|l| chosen.contains(&l.id), &plain);
            merged.push((f, Image { width: sp.width, height: sp.height, data: buf }));
        }
        let new_ids: Vec<ImageId> = merged.iter().map(|_| self.ids.next_id()).collect();
        let rest: Vec<LayerId> = chosen[1..].to_vec();
        // Los mapas de normales: el de la combinada reúne los de todas, la de más arriba manda.
        let mut maps: Vec<(FrameIdx, Image)> = Vec::new();
        for f in 0..frames {
            let mut out = Image::new(sp.width, sp.height);
            let mut any = false;
            for &id in chosen.iter().rev() {
                let (Some(under), Some(norm)) = (sp.cel_on_canvas(id, f), sp.normals_of(id).and_then(|m| sp.cel_on_canvas(m, f))) else { continue };
                for (i, o) in out.data.chunks_exact_mut(4).enumerate() {
                    if o[3] == 0 && under.data[i * 4 + 3] > 0 && norm.data[i * 4 + 3] > 0 {
                        o.copy_from_slice(&norm.data[i * 4..i * 4 + 4]);
                        any = true;
                    }
                }
            }
            if any {
                maps.push((f, out));
            }
        }
        let map_ids: Vec<ImageId> = maps.iter().map(|_| self.ids.next_id()).collect();
        let new_map = (!maps.is_empty() && self.sprite.normals_of(target).is_none()).then(|| (self.ids.next_id(), self.ids.uuid()));
        self.whole(label, |sp| {
            let old_maps: Vec<LayerId> = sp.s.layers.iter().filter(|l| l.normal_of.is_some_and(|b| chosen.contains(&b))).map(|l| l.id).collect();
            if let Some((id, uuid)) = new_map {
                let name = format!("Normales de {}", sp.layer(target).map(|l| l.name.clone()).unwrap_or_default());
                let mut l = sp.layer(target).unwrap().clone();
                (l.id, l.uuid, l.name, l.normal_of, l.kind, l.tileset, l.reference) = (id, uuid, name, Some(target), LayerKind::Image, None, None);
                (l.is_background, l.clip, l.opacity, l.blend, l.visible, l.locked) = (false, false, 255, BlendMode::Normal, true, false);
                sp.s.layers.push(l);
            }
            if let Some(m) = sp.normals_of(target) {
                for (f, _) in &maps {
                    sp.s.cels.remove(&(m, *f));
                }
                for ((f, img), id) in maps.into_iter().zip(map_ids) {
                    sp.images.insert(id, img);
                    sp.s.cels.insert((m, f), Cel { image: id, x: 0, y: 0, opacity: 255 });
                }
            }
            // Los mapas de las que se van, se van con ellas; el de la combinada se queda.
            let gone: Vec<LayerId> = old_maps.into_iter().filter(|m| sp.layer(*m).is_some_and(|l| l.normal_of != Some(target))).collect();
            sp.s.layers.retain(|l| !gone.contains(&l.id));
            sp.s.cels.retain(|(l, _), _| !gone.contains(l));
            for (f, _) in &merged {
                sp.s.cels.remove(&(target, *f));
            }
            for ((f, img), id) in merged.into_iter().zip(new_ids) {
                sp.images.insert(id, img);
                sp.s.cels.insert((target, f), Cel { image: id, x: 0, y: 0, opacity: 255 });
            }
            crate::rig::drop_layers(&mut sp.s, &rest);
            sp.s.layers.retain(|l| !rest.contains(&l.id));
            sp.s.cels.retain(|(l, _), _| !rest.contains(l));
            if let Some(l) = sp.s.layers.iter_mut().find(|l| l.id == target) {
                l.opacity = 255;
                l.clip = false;
                // Lo combinado ya no son tiles: queda una capa de imagen.
                (l.kind, l.tileset) = (LayerKind::Image, None);
                if !stays {
                    l.blend = BlendMode::Normal;
                    l.parent = common;
                }
            }
            if let (false, Some(b)) = (stays, branch) {
                let i = sp.layer_index(target).unwrap();
                let l = sp.s.layers.remove(i);
                let at = sp.layer_index(b).unwrap() + 1;
                sp.s.layers.insert(at, l);
                relayout(&mut sp.s.layers);
            }
            // Los grupos elegidos que se quedan sin nada, o solo con la combinada, sobran.
            for &g in &groups {
                let kids: Vec<LayerId> = sp.s.layers.iter().filter(|l| l.parent == Some(g)).map(|l| l.id).collect();
                if kids.is_empty() || kids == [target] {
                    dissolve(&mut sp.s.layers, g);
                }
            }
            crate::normal_layers::attach_maps(&mut sp.s.layers);
            let used: std::collections::HashSet<ImageId> = sp.s.cels.values().map(|c| c.image).chain(crate::tilemap::tile_images(&sp.s)).collect();
            sp.images.retain(|id, _| used.contains(id));
        });
        Ok(target)
    }

    /// Combina la capa con la de debajo (la hermana anterior en su grupo).
    pub fn layer_merge_down(&mut self, id: LayerId) -> Result<LayerId, Error> {
        let sp = &self.sprite;
        let l = sp.layer(id).ok_or_else(|| Error::Invalid("Esa capa no existe.".into()))?;
        let i = sp.layer_index(id).unwrap();
        let below = sp.s.layers[..i].iter().rev().find(|o| o.parent == l.parent && o.kind != LayerKind::Reference && o.normal_of.is_none());
        match below {
            Some(b) if b.kind.has_pixels() => {
                let b = b.id;
                self.layers_merge(&[b, id], "combinar hacia abajo")
            }
            Some(_) => Err(Error::Invalid("Debajo hay un grupo: no se puede combinar con él.".into())),
            None => Err(Error::Invalid("No hay ninguna capa debajo con la que combinarla.".into())),
        }
    }

    /// Combina todas las capas de imagen visibles.
    pub fn layers_merge_visible(&mut self) -> Result<LayerId, Error> {
        let ids: Vec<LayerId> = self.sprite.s.layers.iter().map(|l| l.id).collect();
        self.layers_merge(&ids, "combinar las capas visibles")
    }
}

/* ───────────── Grupos ───────────── */

/// Pone la lista en orden de árbol (los hijos de un grupo, justo debajo de
/// él) respetando el orden entre hermanas que trae.
pub(crate) fn relayout(layers: &mut Vec<Layer>) {
    crate::normal_layers::attach_maps(layers);
    fn push(parent: Option<LayerId>, from: &[Layer], out: &mut Vec<Layer>) {
        for l in from.iter().filter(|l| l.parent == parent) {
            if l.kind == LayerKind::Group {
                push(Some(l.id), from, out);
            }
            out.push(l.clone());
        }
    }
    let mut out = Vec::with_capacity(layers.len());
    push(None, layers, &mut out);
    *layers = out;
}

/// Quita el grupo y saca a sus capas, que heredan lo que el grupo les hacía.
fn dissolve(layers: &mut Vec<Layer>, id: LayerId) {
    let Some(i) = layers.iter().position(|l| l.id == id) else { return };
    let g = layers.remove(i);
    let alone = layers.iter().filter(|l| l.parent == Some(id)).count() == 1;
    for l in layers.iter_mut().filter(|l| l.parent == Some(id)) {
        l.parent = g.parent;
        l.opacity = (l.opacity as u32 * g.opacity as u32 / 255) as u8;
        l.visible &= g.visible;
        l.locked |= g.locked;
        // Aparte, dentro del grupo, no tenía nada debajo con qué mezclarse.
        if alone && (g.blend != BlendMode::Normal || g.opacity != 255) {
            l.blend = g.blend;
        }
    }
    relayout(layers);
}

impl Document {
    /// Mete las capas elegidas en un grupo nuevo, donde estaba la de más
    /// arriba. El fondo se queda fuera. Devuelve el grupo.
    pub fn layers_group(&mut self, ids: &[LayerId]) -> Result<LayerId, Error> {
        let ids = &self.sprite.follow_bases(ids)[..];
        let sp = &self.sprite;
        let tops: Vec<LayerId> =
            sp.s.layers.iter().filter(|l| ids.contains(&l.id) && !l.is_background && !ids.iter().any(|&g| sp.inside(l.id, g))).map(|l| l.id).collect();
        let Some(&anchor) = tops.last() else {
            return Err(Error::Invalid("La capa de fondo no puede ir en un grupo.".into()));
        };
        let n = sp.s.layers.iter().filter(|l| l.kind == LayerKind::Group).count() + 1;
        let before = Box::new(sp.s.clone());
        let id = self.insert_layer(Some(anchor), true, format!("Grupo {n}"));
        let s = &mut self.sprite.s;
        for l in s.layers.iter_mut().filter(|l| tops.contains(&l.id)) {
            l.parent = Some(id);
        }
        relayout(&mut s.layers);
        let after = Box::new(s.clone());
        self.history.push(Entry { label: "agrupar capas".into(), ops: vec![Op::Structure { before, after }] });
        self.changed();
        Ok(id)
    }

    /// Deshace el grupo: sus capas se quedan donde estaba.
    pub fn layer_ungroup(&mut self, id: LayerId) -> Result<(), Error> {
        let Some(g) = self.sprite.layer(id).filter(|l| l.kind == LayerKind::Group) else {
            return Err(Error::Invalid("Elige un grupo para desagruparlo.".into()));
        };
        if !self.sprite.s.layers.iter().any(|l| l.parent == Some(g.id)) {
            return Err(Error::Invalid("El grupo está vacío: bórralo.".into()));
        }
        self.structural("desagrupar capas", vec![], |sp, _| dissolve(&mut sp.s.layers, id));
        Ok(())
    }

    /// Lleva una capa (o un grupo entero) al grupo `parent`, en el puesto
    /// `index` de abajo arriba, contado sin ella. El fondo siempre va debajo.
    pub fn layer_place(&mut self, id: LayerId, parent: Option<LayerId>, index: usize) -> Result<(), Error> {
        let sp = &self.sprite;
        let l = sp.layer(id).ok_or_else(|| Error::Invalid("Esa capa no existe.".into()))?;
        if l.is_background {
            return Err(Error::Invalid("La capa de fondo no se mueve.".into()));
        }
        if l.normal_of.is_some() {
            return Err(Error::Invalid("El mapa de normales va siempre con su capa.".into()));
        }
        if let Some(p) = parent {
            if !sp.layer(p).is_some_and(|g| g.kind == LayerKind::Group) {
                return Err(Error::Invalid("Ese grupo no existe.".into()));
            }
            if p == id || sp.inside(p, id) {
                return Err(Error::Invalid("Un grupo no puede ir dentro de sí mismo.".into()));
            }
        }
        let mut layers = sp.s.layers.clone();
        let mut l = layers.remove(sp.layer_index(id).unwrap());
        l.parent = parent;
        let sib: Vec<usize> = layers.iter().enumerate().filter(|(_, x)| x.parent == parent).map(|(i, _)| i).collect();
        let floor = sib.first().is_some_and(|&i| layers[i].is_background) as usize;
        let at = sib.get(index.max(floor)).copied().unwrap_or(layers.len());
        layers.insert(at, l);
        relayout(&mut layers);
        if layers != sp.s.layers {
            self.structural("mover capa", vec![], |sp, _| sp.s.layers = layers);
        }
        Ok(())
    }

    /// Pliega o despliega un grupo. No es un cambio del dibujo: no se deshace.
    pub fn layer_fold(&mut self, id: LayerId, folded: bool) {
        if let Some(l) = self.sprite.s.layers.iter_mut().find(|l| l.id == id) {
            l.collapsed = folded;
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::document::{Background, Document, LayerProps};
    use crate::model::*;

    #[test]
    fn background_round_trip() {
        let mut d = Document::new(2, 2, ColorMode::Rgba, Background::Transparent, 1, 3).unwrap();
        let top = d.layer_add(None, false);
        d.frame_add(0, false);
        let l = d.sprite.s.layers[0].id;
        let red = [255, 0, 0, 255];
        d.fill(top, 0, 0, 0, [0, 0, 255, 128], true, 0).unwrap();
        d.layer_to_background(top, [255, 255, 255, 255]).unwrap();
        assert_eq!(d.sprite.s.layers[0].id, top, "baja del todo");
        assert!(d.sprite.s.layers[0].is_background);
        assert!(d.sprite.validate().is_ok());
        assert_eq!(d.pick(0, 0, 0), [127, 127, 255, 255], "lo semitransparente se aplana sobre blanco");
        assert_eq!(d.pick(1, 0, 0), [255, 255, 255, 255], "el frame sin cel queda lleno");
        assert!(d.layer_to_background(l, red).is_err(), "solo un fondo");
        assert!(d.layer_move(top, 1).is_err());
        d.background_to_layer(top).unwrap();
        assert!(!d.sprite.s.layers[0].is_background);
        d.layer_move(top, 1).unwrap();
        d.undo();
        d.undo();
        d.undo();
        assert_eq!(d.sprite.s.layers[1].id, top);
        assert!(!d.sprite.s.layers.iter().any(|l| l.is_background));
    }

    #[test]
    fn solo_toggles() {
        let mut d = Document::new(2, 2, ColorMode::Rgba, Background::Transparent, 1, 3).unwrap();
        let a = d.sprite.s.layers[0].id;
        let b = d.layer_add(None, false);
        let g = d.layer_add(None, true);
        d.layer_solo(b).unwrap();
        let vis = |d: &Document| d.sprite.s.layers.iter().map(|l| (l.id, l.visible)).collect::<Vec<_>>();
        assert_eq!(vis(&d), vec![(a, false), (b, true), (g, false)]);
        d.layer_solo(b).unwrap();
        assert!(d.sprite.s.layers.iter().all(|l| l.visible));
        assert_eq!(d.undo().as_deref(), Some("mostrar todas las capas"));
        assert_eq!(d.undo().as_deref(), Some("capa en solitario"));
    }

    fn px(d: &Document, f: u32, x: i32, y: i32) -> Rgba {
        d.pick(f, x, y)
    }

    #[test]
    fn merge_keeps_the_look_and_hidden_layers() {
        let mut d = Document::new(4, 4, ColorMode::Rgba, Background::Transparent, 1, 3).unwrap();
        let a = d.sprite.s.layers[0].id;
        let b = d.layer_add(Some(a), false);
        let c = d.layer_add(Some(b), false);
        d.fill(a, 0, 0, 0, [255, 0, 0, 255], false, 0).unwrap();
        d.fill(b, 0, 1, 1, [0, 0, 255, 255], false, 0).unwrap();
        d.layer_set(b, LayerProps { opacity: Some(128), ..Default::default() }).unwrap();
        d.fill(c, 0, 2, 2, [0, 255, 0, 255], false, 0).unwrap();
        d.layer_set(c, LayerProps { visible: Some(false), ..Default::default() }).unwrap();
        let before = px(&d, 0, 1, 1);
        let t = d.layers_merge(&[a, b, c], "combinar capas").unwrap();
        assert_eq!(t, a);
        assert_eq!(px(&d, 0, 1, 1), before);
        assert!(d.sprite.layer(b).is_none(), "la capa de arriba desaparece");
        let hidden = d.sprite.layer(c).unwrap();
        assert!(!hidden.visible, "la oculta sigue oculta y aparte");
        assert_eq!(d.sprite.layer(a).unwrap().opacity, 255);
        d.undo();
        assert!(d.sprite.layer(b).is_some());
        assert!(d.layers_merge(&[a, c], "combinar capas").is_err(), "una sola capa visible no basta");
    }

    #[test]
    fn merge_down_and_visible() {
        let mut d = Document::new(2, 2, ColorMode::Rgba, Background::Transparent, 1, 3).unwrap();
        let a = d.sprite.s.layers[0].id;
        assert!(d.layer_merge_down(a).is_err());
        let b = d.layer_add(Some(a), false);
        let c = d.layer_add(Some(b), false);
        d.fill(c, 0, 0, 0, [9, 9, 9, 255], false, 0).unwrap();
        assert_eq!(d.layer_merge_down(c).unwrap(), b);
        assert_eq!(d.sprite.s.layers.len(), 2);
        assert_eq!(d.layers_merge_visible().unwrap(), a);
        assert_eq!(d.sprite.s.layers.len(), 1);
        assert_eq!(px(&d, 0, 1, 1), [9, 9, 9, 255]);
    }

    fn dot(d: &mut Document, l: LayerId, x: i32, y: i32, color: Rgba) {
        use crate::document::{BrushShape, BrushUnit, StrokeSettings, Tool};
        let st = StrokeSettings { tool: Tool::Pencil, color, size: 1, shape: BrushShape::Square, angle: 0, unit: BrushUnit::Pixel, pixel_perfect: false, filled: false, ..Default::default() };
        d.stroke_begin(l, 0, st, x, y).unwrap();
        d.stroke_end();
    }

    #[test]
    fn clipping_mask_follows_the_base() {
        let mut d = Document::new(4, 1, ColorMode::Rgba, Background::Transparent, 1, 3).unwrap();
        let base = d.sprite.s.layers[0].id;
        let top = d.layer_add(Some(base), false);
        // La base solo tiene el píxel 1; la de arriba pinta todo de verde.
        dot(&mut d, base, 1, 0, [255, 0, 0, 255]);
        d.fill(top, 0, 0, 0, [0, 255, 0, 255], false, 0).unwrap();
        assert_eq!(px(&d, 0, 3, 0), [0, 255, 0, 255], "sin recorte la verde lo tapa todo");
        d.layer_set(top, LayerProps { clip: Some(true), ..Default::default() }).unwrap();
        assert_eq!(px(&d, 0, 3, 0), [0, 0, 0, 0], "fuera de la base no se ve");
        assert_eq!(px(&d, 0, 1, 0), [0, 255, 0, 255], "dentro de la base sí");
        d.layer_set(base, LayerProps { visible: Some(false), ..Default::default() }).unwrap();
        assert_eq!(px(&d, 0, 1, 0), [0, 0, 0, 0], "base oculta: la recortada tampoco se ve");
        d.layer_set(base, LayerProps { visible: Some(true), ..Default::default() }).unwrap();
        let t = d.layers_merge(&[base, top], "combinar capas").unwrap();
        assert_eq!(px(&d, 0, 1, 0), [0, 255, 0, 255], "combinar conserva el aspecto");
        assert_eq!(px(&d, 0, 3, 0), [0, 0, 0, 0]);
        assert!(!d.sprite.layer(t).unwrap().clip);
    }

    #[test]
    fn onion_ignore_skips_the_layer() {
        let mut d = Document::new(1, 1, ColorMode::Rgba, Background::Transparent, 1, 3).unwrap();
        let a = d.sprite.s.layers[0].id;
        d.fill(a, 0, 0, 0, [1, 2, 3, 255], false, 0).unwrap();
        let mut out = Vec::new();
        d.render_onion(0, &mut out);
        assert_eq!(out, vec![1, 2, 3, 255]);
        d.layer_set(a, LayerProps { onion_ignore: Some(true), ..Default::default() }).unwrap();
        d.render_onion(0, &mut out);
        assert_eq!(out, vec![0, 0, 0, 0]);
        d.render(0, &mut out);
        assert_eq!(out, vec![1, 2, 3, 255], "en el lienzo se sigue viendo");
    }

    /// Cuatro capas de 1×1 de un color; devuelve sus ids, de abajo arriba.
    fn stack() -> (Document, Vec<LayerId>) {
        let mut d = Document::new(1, 1, ColorMode::Rgba, Background::Transparent, 1, 3).unwrap();
        let mut ids = vec![d.sprite.s.layers[0].id];
        for _ in 0..3 {
            ids.push(d.layer_add(ids.last().copied(), false));
        }
        for (i, &id) in ids.iter().enumerate() {
            d.layer_set(id, LayerProps { name: Some(format!("{i}")), ..Default::default() }).unwrap();
            let img = d.ids.next_id();
            d.sprite.images.insert(img, Image::filled(1, 1, [[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255], [255, 255, 0, 255]][i]));
            d.sprite.s.cels.insert((id, 0), Cel { image: img, x: 0, y: 0, opacity: 255 });
        }
        (d, ids)
    }
    /// «0 1 (2 3)»: de abajo arriba, los grupos entre paréntesis.
    fn tree(d: &Document) -> String {
        fn walk(d: &Document, p: Option<LayerId>) -> String {
            let kids: Vec<String> = d.sprite.s.layers.iter().filter(|l| l.parent == p).map(|l| if l.kind == LayerKind::Group { format!("({})", walk(d, Some(l.id))) } else { l.name.clone() }).collect();
            kids.join(" ")
        }
        // El orden aplanado es el de árbol: los hijos, justo debajo de su grupo.
        let mut flat = d.sprite.s.layers.clone();
        super::relayout(&mut flat);
        assert_eq!(flat, d.sprite.s.layers);
        d.sprite.validate().unwrap();
        walk(d, None)
    }

    #[test]
    fn groups_make_move_and_break() {
        let (mut d, l) = stack();
        let g = d.layers_group(&[l[0], l[2]]).unwrap();
        assert_eq!(tree(&d), "1 (0 2) 3");
        d.layer_move(g, 1).unwrap();
        assert_eq!(tree(&d), "1 3 (0 2)");
        d.layer_move(g, -9).unwrap();
        assert_eq!(tree(&d), "(0 2) 1 3");
        d.layer_place(l[3], Some(g), 1).unwrap();
        assert_eq!(tree(&d), "(0 3 2) 1");
        let h = d.layers_group(&[l[3], l[2]]).unwrap();
        assert_eq!(tree(&d), "(0 (3 2)) 1");
        assert!(d.layer_place(g, Some(h), 0).is_err() && d.layer_place(g, Some(g), 0).is_err() && d.layer_place(l[0], Some(l[1]), 0).is_err());
        let n = d.history.undo.len();
        d.layer_place(h, Some(g), 9).unwrap();
        assert_eq!(d.history.undo.len(), n, "quedarse en el sitio no es un cambio");
        d.layer_place(h, None, 0).unwrap();
        assert_eq!(tree(&d), "(3 2) (0) 1");
        d.layer_ungroup(h).unwrap();
        assert_eq!(tree(&d), "3 2 (0) 1");
        assert!(d.layer_ungroup(l[0]).is_err());
        d.layer_remove(g).unwrap();
        assert_eq!(tree(&d), "3 2 1");
        for _ in 0..3 {
            d.undo();
        }
        assert_eq!(tree(&d), "(0 (3 2)) 1");
        // Se guarda y se abre igual; plegarlo no se deshace.
        d.layer_fold(g, true);
        let r = crate::open_bytes(&d.save_bytes().unwrap(), 9).unwrap();
        assert_eq!(tree(&r), "(0 (3 2)) 1");
        assert!(r.sprite.s.layers.iter().any(|l| l.collapsed));
        // Elegir un grupo y una de sus capas es elegir el grupo.
        let k = d.layers_group(&[g, l[0], l[1]]).unwrap();
        assert_eq!(tree(&d), "((0 (3 2)) 1)");
        assert!(d.layer_remove(k).is_err(), "no puede quedarse sin capas de imagen");
    }

    #[test]
    fn the_background_stays_below_groups() {
        let mut d = Document::new(1, 1, ColorMode::Rgba, Background::White, 1, 3).unwrap();
        let bg = d.sprite.s.layers[0].id;
        let a = d.layer_add(Some(bg), false);
        assert!(d.layers_group(&[bg]).is_err());
        let g = d.layers_group(&[bg, a]).unwrap();
        d.layer_place(g, None, 0).unwrap();
        assert!(d.sprite.s.layers[0].is_background);
        assert!(d.sprite.inside(a, g) && !d.sprite.inside(bg, g));
    }

    #[test]
    fn group_opacity_and_mode_act_on_the_whole() {
        let (mut d, l) = stack();
        // Rojo debajo; verde y azul, en un grupo al 50 %: solo cuenta el azul.
        d.layer_remove(l[3]).unwrap();
        let g = d.layers_group(&[l[1], l[2]]).unwrap();
        d.layer_set(g, LayerProps { opacity: Some(128), ..Default::default() }).unwrap();
        let p = d.pick(0, 0, 0);
        assert!(p[0].abs_diff(127) <= 1 && p[1] == 0 && p[2].abs_diff(128) <= 1, "{p:?}");
        d.layer_set(g, LayerProps { blend: Some(BlendMode::Multiply), opacity: Some(255), ..Default::default() }).unwrap();
        assert_eq!(d.pick(0, 0, 0), [0, 0, 0, 255], "rojo × azul");
        let r = crate::open_bytes(&d.save_bytes().unwrap(), 9).unwrap();
        assert_eq!(r.pick(0, 0, 0), [0, 0, 0, 255]);
        // Combinar el grupo: queda una capa que hace lo mismo.
        d.layers_merge(&[g], "x").unwrap();
        assert_eq!(tree(&d), "0 1");
        assert_eq!(d.pick(0, 0, 0), [0, 0, 0, 255]);
        // Bloquear u ocultar el grupo vale para lo de dentro.
        let g = d.layers_group(&[l[1]]).unwrap();
        d.layer_set(g, LayerProps { locked: Some(true), ..Default::default() }).unwrap();
        assert!(d.editable(&[l[1]]).is_err());
        d.layer_set(g, LayerProps { visible: Some(false), ..Default::default() }).unwrap();
        assert_eq!(d.pick(0, 0, 0), [255, 0, 0, 255]);
    }

    #[test]
    fn merging_across_groups_looks_the_same() {
        let (mut d, l) = stack();
        let g = d.layers_group(&[l[0], l[1]]).unwrap();
        d.layer_set(g, LayerProps { opacity: Some(100), ..Default::default() }).unwrap();
        for id in [l[2], l[3]] {
            d.layer_set(id, LayerProps { opacity: Some(60), blend: Some(BlendMode::Screen), ..Default::default() }).unwrap();
        }
        let before = d.pick(0, 0, 0);
        d.layers_merge_visible().unwrap();
        assert_eq!(tree(&d), "0");
        assert!((0..4).all(|i| before[i].abs_diff(d.pick(0, 0, 0)[i]) <= 1), "{before:?}");
    }

    #[test]
    fn merging_bakes_modes_and_keeps_the_lowest() {
        let (mut d, l) = stack();
        for id in [l[1], l[2]] {
            d.layer_set(id, LayerProps { blend: Some(BlendMode::Addition), ..Default::default() }).unwrap();
        }
        d.layer_remove(l[3]).unwrap();
        assert_eq!(d.pick(0, 0, 0), [255, 255, 255, 255]);
        d.layers_merge(&[l[1], l[2]], "x").unwrap();
        assert_eq!(d.sprite.layer(l[1]).unwrap().blend, BlendMode::Addition);
        assert_eq!(d.pick(0, 0, 0), [255, 255, 255, 255]);
        d.layers_merge_visible().unwrap();
        assert_eq!(d.pick(0, 0, 0), [255, 255, 255, 255]);
    }
}
