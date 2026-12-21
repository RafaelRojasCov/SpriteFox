//! El esqueleto dentro del documento: vive en la estructura, así que todo
//! cambio se deshace y se rehace como el de las etiquetas.

use crate::document::{Document, Error};
use crate::model::{Cel, FrameIdx, Image, LayerId, LayerKind, Sprite};
use std::collections::HashMap;
use serde::Serialize;
use crate::rig::{self, Bone, BoneId, Ease, Local, Piece, PieceSource, PoseKey, Rig, Stamp};
use crate::rotate_hq::Method;

fn no_rig() -> Error {
    Error::Invalid("Este sprite no tiene esqueleto.".into())
}

impl Document {
    pub fn rig(&self) -> Option<&Rig> {
        self.sprite.s.rig.as_ref()
    }

    /// Cambia el esqueleto en un paso de deshacer; error si no hay.
    fn rig_edit(&mut self, label: &str, f: impl FnOnce(&mut Rig)) -> Result<(), Error> {
        if self.sprite.s.rig.is_none() {
            return Err(no_rig());
        }
        self.structural(label, vec![], |sp, _| {
            if let Some(r) = sp.s.rig.as_mut() {
                f(r);
            }
        });
        Ok(())
    }

    fn bone_exists(&self, bone: BoneId) -> Result<(), Error> {
        let r = self.rig().ok_or_else(no_rig)?;
        r.bones.iter().any(|b| b.id == bone).then_some(()).ok_or_else(|| Error::Invalid("Esa pieza no existe.".into()))
    }

    /// Crea el esqueleto con una pieza por capa. Devuelve las capas que se
    /// ignoraron por no tener dibujo en el frame de reposo.
    pub fn rig_create(&mut self, layers: &[LayerId], rest_frame: FrameIdx) -> Result<Vec<LayerId>, Error> {
        if self.sprite.s.rig.is_some() {
            return Err(Error::Invalid("Este sprite ya tiene esqueleto.".into()));
        }
        if rest_frame as usize >= self.sprite.s.frames.len() {
            return Err(Error::Invalid("Ese frame no existe.".into()));
        }
        let mut bones = Vec::new();
        let mut skipped = Vec::new();
        for &l in layers {
            let piece = self.sprite.layer(l).filter(|x| x.kind == LayerKind::Image && x.normal_of.is_none());
            let cel = piece.and_then(|_| self.sprite.s.cels.get(&(l, rest_frame)));
            let bx = cel.and_then(|c| rig::opaque_box(&self.sprite.images[&c.image]).map(|b| (c, b)));
            match bx {
                Some((c, [x0, y0, x1, _])) => bones.push(Bone {
                    id: bones.len() as BoneId + 1,
                    layer: l,
                    parent: None,
                    joint: (c.x + ((x0 + x1) / 2) as i32, c.y + y0 as i32),
                }),
                None => skipped.push(l),
            }
        }
        if bones.len() < 2 {
            return Err(Error::Invalid("Hacen falta al menos dos capas con dibujo en este frame.".into()));
        }
        let r = Rig { rest_frame, method: Method::Edges, bones, keys: vec![], stamps: vec![] };
        self.structural("crear esqueleto", vec![], |sp, _| sp.s.rig = Some(r));
        Ok(skipped)
    }

    pub fn rig_set_parent(&mut self, bone: BoneId, parent: Option<BoneId>) -> Result<(), Error> {
        self.bone_exists(bone)?;
        if let Some(p) = parent {
            self.bone_exists(p)?;
            // Subir desde el padre nuevo: si se llega a `bone`, habría un ciclo.
            let r = self.rig().ok_or_else(no_rig)?;
            let mut at = Some(p);
            while let Some(a) = at {
                if a == bone {
                    return Err(Error::Invalid("Una pieza no puede colgar de sí misma ni de las que cuelgan de ella.".into()));
                }
                at = r.bones.iter().find(|b| b.id == a).and_then(|b| b.parent);
            }
        }
        self.rig_edit("colgar pieza", |r| {
            if let Some(b) = r.bones.iter_mut().find(|b| b.id == bone) {
                b.parent = parent;
            }
        })
    }

    pub fn rig_set_joint(&mut self, bone: BoneId, joint: (i32, i32)) -> Result<(), Error> {
        self.bone_exists(bone)?;
        self.rig_edit("mover articulación", |r| {
            if let Some(b) = r.bones.iter_mut().find(|b| b.id == bone) {
                b.joint = joint;
            }
        })
    }

    fn posable(&self, frame: FrameIdx) -> Result<(), Error> {
        let r = self.rig().ok_or_else(no_rig)?;
        if frame as usize >= self.sprite.s.frames.len() {
            return Err(Error::Invalid("Ese frame no existe.".into()));
        }
        if frame == r.rest_frame {
            return Err(Error::Invalid("En la pose de reposo no se posa: ahí se mueven las articulaciones.".into()));
        }
        Ok(())
    }

    pub fn rig_set_key(&mut self, frame: FrameIdx, bone: BoneId, angle: f64, dx: i32, dy: i32, ease: Ease) -> Result<(), Error> {
        self.bone_exists(bone)?;
        self.posable(frame)?;
        if !angle.is_finite() {
            return Err(Error::Invalid("Ángulo no válido.".into()));
        }
        self.rig_edit("posar", |r| {
            r.keys.retain(|k| (k.frame, k.bone) != (frame, bone));
            r.keys.push(PoseKey { frame, bone, angle, dx, dy, ease });
        })
    }

    pub fn rig_remove_key(&mut self, frame: FrameIdx, bone: BoneId) -> Result<(), Error> {
        self.rig_edit("quitar pose", |r| r.keys.retain(|k| (k.frame, k.bone) != (frame, bone)))
    }

    pub fn rig_clear_frame(&mut self, frame: FrameIdx) -> Result<(), Error> {
        self.rig_edit("pose de reposo", |r| r.keys.retain(|k| k.frame != frame))
    }

    /// La pose calculada de cada pieza en ese frame (para copiarla).
    pub fn rig_pose_at(&self, frame: FrameIdx) -> Vec<(BoneId, Local)> {
        let Some(r) = self.rig() else { return vec![] };
        let ms = self.frame_ms();
        r.bones.iter().map(|b| (b.id, rig::local_pose(&r.keys, b.id, frame, &ms))).collect()
    }

    pub fn rig_paste_pose(&mut self, frame: FrameIdx, pose: &[(BoneId, Local)]) -> Result<(), Error> {
        self.posable(frame)?;
        let pose: Vec<(BoneId, Local)> = pose.to_vec();
        self.rig_edit("pegar pose", |r| {
            for (bone, l) in pose {
                if !r.bones.iter().any(|b| b.id == bone) || !l.angle.is_finite() {
                    continue;
                }
                let ease = r.keys.iter().find(|k| (k.frame, k.bone) == (frame, bone)).map_or(Ease::Smooth, |k| k.ease);
                r.keys.retain(|k| (k.frame, k.bone) != (frame, bone));
                r.keys.push(PoseKey { frame, bone, angle: l.angle, dx: l.dx.round() as i32, dy: l.dy.round() as i32, ease });
            }
        })
    }

    pub fn rig_set_method(&mut self, m: Method) -> Result<(), Error> {
        self.rig_edit("método de giro", |r| r.method = m)
    }

    /// Borra el esqueleto. Los píxeles se quedan como están.
    pub fn rig_delete(&mut self) -> Result<(), Error> {
        if self.sprite.s.rig.is_none() {
            return Err(no_rig());
        }
        self.structural("borrar esqueleto", vec![], |sp, _| sp.s.rig = None);
        Ok(())
    }

    /// Cuántas entradas lleva el historial (para `history_join`).
    pub fn history_mark(&self) -> u64 {
        self.history.pushed
    }

    /// Junta en un paso de deshacer todo lo hecho desde `mark`.
    pub fn history_join(&mut self, mark: u64, label: &str) {
        self.history.join_since(mark, label);
    }

    /// La duración de cada frame, en milisegundos.
    pub(crate) fn frame_ms(&self) -> Vec<u16> {
        self.sprite.s.frames.iter().map(|f| f.duration_ms).collect()
    }
}

/// Lo que hizo «Generar frames».
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub struct GenReport {
    /// Frames con algún cel escrito.
    pub written: u32,
    /// Frames con algún cel retocado que se conservó.
    pub kept: u32,
    /// Cels que no se escribieron por estar su capa bloqueada.
    pub locked: u32,
    /// Algo quedó fuera del lienzo y se recortó.
    pub clipped: bool,
}

/// Huella estable de un cel (FNV-1a de 64 bits): ancho, alto, x, y, opacidad y píxeles.
pub(crate) fn stamp_of(img: &Image, x: i32, y: i32, opacity: u8) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    let head = [img.width.to_le_bytes(), img.height.to_le_bytes(), x.to_le_bytes(), y.to_le_bytes()];
    for b in head.iter().flatten().chain(std::iter::once(&opacity)).chain(img.data.iter()) {
        h ^= *b as u64;
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    h
}

/// La pieza puesta en una imagen del tamaño del lienzo (como todo cel del
/// motor, en (0, 0)). None si no queda nada dentro; y si algo quedó fuera.
fn on_canvas(p: &Piece, w: u32, h: u32) -> (Option<Image>, bool) {
    let cut = p.x < 0 || p.y < 0 || p.x + p.image.width as i32 > w as i32 || p.y + p.image.height as i32 > h as i32;
    let mut out = Image::new(w, h);
    let mut any = false;
    for y in 0..p.image.height as i32 {
        for x in 0..p.image.width as i32 {
            let (cx, cy) = (p.x + x, p.y + y);
            if cx < 0 || cy < 0 || cx >= w as i32 || cy >= h as i32 {
                continue;
            }
            if let Some(c) = p.image.get(x, y).filter(|c| c[3] != 0) {
                out.set(cx, cy, c);
                any = true;
            }
        }
    }
    (any.then_some(out), cut)
}

impl Document {
    /// Frames del tramo (sin el de reposo) con algún cel de pieza retocado a mano.
    pub fn rig_touched(&self, from: FrameIdx, to: FrameIdx) -> Vec<FrameIdx> {
        let Some(r) = self.rig() else { return vec![] };
        (from..=to).filter(|&f| f != r.rest_frame && r.bones.iter().any(|b| self.cel_touched(b.layer, f))).collect()
    }

    /// El cel existe y no es el que se generó: sin huella, con otra huella o
    /// enlazado. Una copia sin tocar del cel de reposo no cuenta.
    fn cel_touched(&self, layer: LayerId, frame: FrameIdx) -> bool {
        let Some(c) = self.sprite.s.cels.get(&(layer, frame)) else { return false };
        let rest = self.rig().and_then(|r| self.sprite.s.cels.get(&(layer, r.rest_frame)));
        if let Some(rc) = rest {
            let same = |a: &Cel, b: &Cel| (a.x, a.y, a.opacity) == (b.x, b.y, b.opacity) && (a.image == b.image || self.sprite.images.get(&a.image) == self.sprite.images.get(&b.image));
            if same(c, rc) {
                return false;
            }
        }
        let linked = self.sprite.s.cels.iter().any(|(k, o)| *k != (layer, frame) && o.image == c.image);
        let stamp = self.rig().and_then(|r| r.stamps.iter().find(|st| (st.layer, st.frame) == (layer, frame)));
        linked || stamp.is_none_or(|st| self.sprite.images.get(&c.image).is_none_or(|img| stamp_of(img, c.x, c.y, c.opacity) != st.hash))
    }

    /// El dibujo de reposo de cada pieza (None si su capa no tiene dibujo ahí) y su opacidad.
    fn rig_sources(&self) -> Vec<Option<(PieceSource, u8)>> {
        let Some(r) = self.rig() else { return vec![] };
        r.bones
            .iter()
            .map(|b| {
                let c = self.sprite.s.cels.get(&(b.layer, r.rest_frame))?;
                let img = self.sprite.images.get(&c.image)?;
                Some((PieceSource::new(img, c.x, c.y, b.joint), c.opacity))
            })
            .collect()
    }

    /// Escribe la pose de cada pieza en su capa, en cada frame del tramo salvo
    /// el de reposo. Con `replace`, también donde hay retoques. Un paso de deshacer.
    pub fn rig_generate(&mut self, from: FrameIdx, to: FrameIdx, replace: bool) -> Result<GenReport, Error> {
        let r = self.rig().ok_or_else(no_rig)?.clone();
        if from > to || to as usize >= self.sprite.s.frames.len() {
            return Err(Error::Invalid("Esos frames no existen.".into()));
        }
        self.float_drop();
        let ms = self.frame_ms();
        let sources = self.rig_sources();
        let (w, h) = (self.sprite.width, self.sprite.height);
        let mut report = GenReport::default();
        let mut new_images = Vec::new();
        let mut cels: Vec<((LayerId, FrameIdx), Option<Cel>)> = Vec::new();
        let mut stamps: Vec<Stamp> = Vec::new();
        for f in (from..=to).filter(|&f| f != r.rest_frame) {
            let world = rig::world_pose(&r, f, &ms, None);
            let (mut wrote, mut kept) = (false, false);
            for (i, b) in r.bones.iter().enumerate() {
                let Some((src, opacity)) = &sources[i] else { continue };
                if self.sprite.effectively_locked(b.layer) {
                    report.locked += 1;
                    continue;
                }
                if !replace && self.cel_touched(b.layer, f) {
                    kept = true;
                    continue;
                }
                let (piece, cut) = src.draw(&world[i], r.method).map_or((None, false), |p| on_canvas(&p, w, h));
                report.clipped |= cut;
                wrote = true;
                match piece {
                    Some(img) => {
                        let id = self.ids.next_id();
                        stamps.push(Stamp { layer: b.layer, frame: f, hash: stamp_of(&img, 0, 0, *opacity) });
                        cels.push(((b.layer, f), Some(Cel { image: id, x: 0, y: 0, opacity: *opacity })));
                        new_images.push((id, img));
                    }
                    None => cels.push(((b.layer, f), None)),
                }
            }
            report.written += wrote as u32;
            report.kept += kept as u32;
        }
        self.structural("generar frames", new_images, |sp, _| {
            for (k, c) in &cels {
                match c {
                    Some(c) => {
                        sp.s.cels.insert(*k, *c);
                    }
                    None => {
                        sp.s.cels.remove(k);
                    }
                }
            }
            if let Some(r) = sp.s.rig.as_mut() {
                r.stamps.retain(|st| !cels.iter().any(|(k, _)| *k == (st.layer, st.frame)));
                r.stamps.extend(stamps);
            }
        });
        Ok(report)
    }

    /// Cómo se ve el frame con las piezas posadas (y `over` sustituyendo la
    /// pose de una), sin escribir nada.
    pub fn rig_preview(&self, frame: FrameIdx, over: Option<(BoneId, Local)>) -> Vec<u8> {
        let mut out = Vec::new();
        let Some(r) = self.rig() else {
            self.render(frame, &mut out);
            return out;
        };
        // Un sprite de paso con solo este frame: los cels de las piezas, posados.
        let mut s = self.sprite.s.clone();
        s.cels.retain(|(_, f), _| *f == frame);
        let mut images: HashMap<u32, Image> = s.cels.values().filter_map(|c| self.sprite.images.get(&c.image).map(|i| (c.image, i.clone()))).collect();
        let world = rig::world_pose(r, frame, &self.frame_ms(), over);
        for (i, (b, src)) in r.bones.iter().zip(self.rig_sources()).enumerate() {
            let Some((src, opacity)) = src else { continue };
            s.cels.remove(&(b.layer, frame));
            if let Some(img) = src.draw(&world[i], r.method).and_then(|p| on_canvas(&p, self.sprite.width, self.sprite.height).0) {
                let id = u32::MAX - i as u32;
                images.insert(id, img);
                s.cels.insert((b.layer, frame), Cel { image: id, x: 0, y: 0, opacity });
            }
        }
        let sp = &self.sprite;
        let tmp = Sprite {
            uuid: String::new(),
            width: sp.width,
            height: sp.height,
            color_mode: sp.color_mode,
            subdivision: sp.subdivision,
            grid: sp.grid,
            pixel_ratio: sp.pixel_ratio,
            s,
            images,
            selection: None,
        };
        crate::render::composite(&tmp, frame, &mut out);
        out
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::model::ColorMode;
    use crate::Background;

    /// Un sprite de 16×16 con dos capas: «muslo» (barra 2×5 desde (7,4)) y «canilla» (2×5 desde (7,9)).
    pub(crate) fn leg_doc() -> (Document, LayerId, LayerId) {
        let mut d = Document::new(16, 16, ColorMode::Rgba, Background::Transparent, 1, 7).unwrap();
        let thigh = d.sprite.s.layers[0].id;
        let shin = d.layer_add(Some(thigh), false);
        let px = |x0: i32, y0: i32, c: [u8; 4]| (y0..y0 + 5).flat_map(move |y| (x0..x0 + 2).map(move |x| (x, y, c))).collect::<Vec<_>>();
        d.set_pixels(thigh, 0, &px(7, 4, [200, 50, 50, 255]), "muslo").unwrap();
        d.set_pixels(shin, 0, &px(7, 9, [50, 50, 200, 255]), "canilla").unwrap();
        (d, thigh, shin)
    }

    fn rigged() -> (Document, LayerId, LayerId) {
        let (mut d, a, b) = leg_doc();
        d.frame_add(0, true);
        d.frame_add(1, true);
        d.rig_create(&[a, b], 0).unwrap();
        (d, a, b)
    }

    #[test]
    fn create_skips_empty_pieces_and_reports_them() {
        let (mut d, a, b) = leg_doc();
        let empty = d.layer_add(Some(b), false);
        let skipped = d.rig_create(&[a, b, empty], 0).unwrap();
        assert_eq!(skipped, vec![empty]);
        let r = d.rig().unwrap();
        assert_eq!(r.bones.len(), 2);
        // Centro del borde superior de lo dibujado.
        assert_eq!(r.bones[0].joint, (8, 4));
        assert_eq!(r.bones[1].joint, (8, 9));
        assert_eq!(r.method, Method::Edges);
    }

    #[test]
    fn create_needs_two_pieces() {
        let (mut d, a, _) = leg_doc();
        assert!(d.rig_create(&[a], 0).is_err());
        assert!(d.rig().is_none());
    }

    #[test]
    fn create_twice_fails() {
        let (mut d, a, b) = rigged();
        assert!(d.rig_create(&[a, b], 0).is_err());
    }

    #[test]
    fn parent_cycle_is_rejected() {
        let (mut d, _, _) = rigged();
        let [x, y] = [d.rig().unwrap().bones[0].id, d.rig().unwrap().bones[1].id];
        d.rig_set_parent(y, Some(x)).unwrap();
        assert!(d.rig_set_parent(x, Some(y)).is_err());
        assert!(d.rig_set_parent(x, Some(x)).is_err());
        assert_eq!(d.rig().unwrap().bones[1].parent, Some(x));
    }

    #[test]
    fn key_in_rest_frame_is_rejected() {
        let (mut d, _, _) = rigged();
        let x = d.rig().unwrap().bones[0].id;
        assert!(d.rig_set_key(0, x, 30.0, 0, 0, Ease::Smooth).is_err());
        d.rig_set_key(1, x, 30.0, 0, 0, Ease::Smooth).unwrap();
        // Una clave por (frame, hueso): la segunda la sustituye.
        d.rig_set_key(1, x, 45.0, 1, 0, Ease::Linear).unwrap();
        let k = &d.rig().unwrap().keys;
        assert_eq!(k.len(), 1);
        assert_eq!((k[0].angle, k[0].dx, k[0].ease), (45.0, 1, Ease::Linear));
    }

    #[test]
    fn every_edit_is_one_undo_step() {
        let (mut d, a, b) = leg_doc();
        d.frame_add(0, true);
        d.rig_create(&[a, b], 0).unwrap();
        let x = d.rig().unwrap().bones[0].id;
        d.rig_set_key(1, x, 30.0, 0, 0, Ease::Smooth).unwrap();
        d.undo();
        assert!(d.rig().unwrap().keys.is_empty());
        d.undo();
        assert!(d.rig().is_none());
        d.redo();
        d.redo();
        assert_eq!(d.rig().unwrap().keys.len(), 1);
    }

    #[test]
    fn removing_a_layer_reattaches_children() {
        let (mut d, a, b) = leg_doc();
        let foot = d.layer_add(Some(b), false);
        d.set_pixels(foot, 0, &[(8, 14, [9, 9, 9, 255])], "pie").unwrap();
        d.rig_create(&[a, b, foot], 0).unwrap();
        let ids: Vec<BoneId> = d.rig().unwrap().bones.iter().map(|b| b.id).collect();
        d.rig_set_parent(ids[1], Some(ids[0])).unwrap();
        d.rig_set_parent(ids[2], Some(ids[1])).unwrap();
        d.layer_remove(b).unwrap();
        let r = d.rig().unwrap();
        assert_eq!(r.bones.len(), 2);
        assert_eq!(r.bones.iter().find(|x| x.layer == foot).unwrap().parent, Some(ids[0]));
        d.layer_remove(foot).unwrap();
        // Con una sola pieza el esqueleto sigue; sin ninguna, se borra.
        assert_eq!(d.rig().unwrap().bones.len(), 1);
    }

    #[test]
    fn merging_a_piece_down_reattaches_children() {
        let (mut d, a, b) = leg_doc();
        let foot = d.layer_add(Some(b), false);
        d.set_pixels(foot, 0, &[(8, 14, [9, 9, 9, 255])], "pie").unwrap();
        d.rig_create(&[a, b, foot], 0).unwrap();
        let ids: Vec<BoneId> = d.rig().unwrap().bones.iter().map(|b| b.id).collect();
        d.rig_set_parent(ids[1], Some(ids[0])).unwrap();
        d.rig_set_parent(ids[2], Some(ids[1])).unwrap();
        d.layer_merge_down(b).unwrap();
        let r = d.rig().unwrap();
        assert!(r.bones.iter().all(|x| x.layer != b));
        assert_eq!(r.bones.iter().find(|x| x.layer == foot).unwrap().parent, Some(ids[0]));
        d.undo();
        assert_eq!(d.rig().unwrap().bones.len(), 3);
    }

    #[test]
    fn pose_and_generate_join_into_one_undo_step() {
        let (mut d, a, _) = rigged();
        let x = d.rig().unwrap().bones[0].id;
        let before = opaque_at(&d, a, 1);
        let mark = d.history_mark();
        d.rig_set_key(1, x, 90.0, 0, 0, Ease::Smooth).unwrap();
        d.rig_generate(1, 1, false).unwrap();
        d.history_join(mark, "posar");
        assert_ne!(opaque_at(&d, a, 1), before);
        d.undo();
        assert!(d.rig().unwrap().keys.is_empty());
        assert_eq!(opaque_at(&d, a, 1), before);
        d.redo();
        assert_eq!(d.rig().unwrap().keys.len(), 1);
    }

    #[test]
    fn paste_pose_keys_every_bone() {
        let (mut d, _, _) = rigged();
        let x = d.rig().unwrap().bones[0].id;
        d.rig_set_key(1, x, 30.0, 0, 0, Ease::Smooth).unwrap();
        let pose = d.rig_pose_at(1);
        assert_eq!(pose.len(), 2);
        d.rig_paste_pose(2, &pose).unwrap();
        let on2: Vec<&PoseKey> = d.rig().unwrap().keys.iter().filter(|k| k.frame == 2).collect();
        assert_eq!(on2.len(), 2);
        assert!(on2.iter().any(|k| k.bone == x && k.angle == 30.0));
        d.rig_clear_frame(2).unwrap();
        assert!(d.rig().unwrap().keys.iter().all(|k| k.frame != 2));
    }

    #[test]
    fn normal_map_layers_are_not_pieces() {
        let (mut d, a, b) = leg_doc();
        let m = d.normals_create(a, 0, 0, &crate::normals::Params::default()).unwrap();
        let skipped = d.rig_create(&[a, b, m], 0).unwrap();
        assert_eq!(skipped, vec![m]);
    }

    #[test]
    fn delete_keeps_pixels() {
        let (mut d, a, _) = rigged();
        let before = d.sprite.s.cels.len();
        d.rig_set_method(Method::Nearest).unwrap();
        assert_eq!(d.rig().unwrap().method, Method::Nearest);
        d.rig_delete().unwrap();
        assert!(d.rig().is_none());
        assert_eq!(d.sprite.s.cels.len(), before);
        assert!(d.sprite.s.cels.contains_key(&(a, 0)));
    }

    fn keyed(d: &mut Document, frame: FrameIdx, angle: f64) -> BoneId {
        let x = d.rig().unwrap().bones[0].id;
        d.rig_set_key(frame, x, angle, 0, 0, Ease::Linear).unwrap();
        x
    }

    fn frames_of(d: &Document) -> Vec<(FrameIdx, f64)> {
        let mut v: Vec<(FrameIdx, f64)> = d.rig().unwrap().keys.iter().map(|k| (k.frame, k.angle)).collect();
        v.sort_by_key(|k| k.0);
        v
    }

    #[test]
    fn insert_frame_keeps_keys_on_their_frames() {
        let (mut d, _, _) = rigged();
        keyed(&mut d, 2, 30.0);
        d.frame_add(0, false);
        assert_eq!(frames_of(&d), vec![(3, 30.0)]);
        assert_eq!(d.rig().unwrap().rest_frame, 0);
    }

    #[test]
    fn duplicate_copies_keys_and_stamps() {
        let (mut d, a, _) = rigged();
        keyed(&mut d, 1, 30.0);
        d.sprite.s.rig.as_mut().unwrap().stamps.push(rig::Stamp { layer: a, frame: 1, hash: 77 });
        d.frame_add(1, true);
        assert_eq!(frames_of(&d), vec![(1, 30.0), (2, 30.0)]);
        let st: Vec<FrameIdx> = d.rig().unwrap().stamps.iter().map(|s| s.frame).collect();
        assert_eq!(st, vec![1, 2]);
    }

    #[test]
    fn delete_frame_drops_its_keys() {
        let (mut d, _, _) = rigged();
        let x = keyed(&mut d, 1, 30.0);
        d.rig_set_key(2, x, 60.0, 0, 0, Ease::Linear).unwrap();
        d.frame_remove(1).unwrap();
        assert_eq!(frames_of(&d), vec![(1, 60.0)]);
    }

    #[test]
    fn delete_rest_frame_moves_rest_back_in_one_undo() {
        let (mut d, _, _) = rigged();
        d.frame_add(2, true);
        d.sprite.s.rig.as_mut().unwrap().rest_frame = 2;
        d.frame_remove(2).unwrap();
        assert_eq!(d.rig().unwrap().rest_frame, 1);
        d.undo();
        assert_eq!(d.rig().unwrap().rest_frame, 2);
        // Sin frames antes, el reposo queda en el 0.
        d.sprite.s.rig.as_mut().unwrap().rest_frame = 0;
        d.frame_remove(0).unwrap();
        assert_eq!(d.rig().unwrap().rest_frame, 0);
    }

    #[test]
    fn move_frames_moves_keys() {
        let (mut d, _, _) = rigged();
        keyed(&mut d, 2, 30.0);
        // El frame 2 pasa delante del 1.
        d.frame_move(2, 2, 1).unwrap();
        assert_eq!(frames_of(&d), vec![(1, 30.0)]);
        d.frame_move(0, 0, 3).unwrap();
        assert_eq!(d.rig().unwrap().rest_frame, 2);
    }

    /// Como `rigged`, pero los frames 1 y 2 nacen vacíos.
    fn rigged_empty() -> (Document, LayerId, LayerId) {
        let (mut d, a, b) = leg_doc();
        d.frame_add(0, false);
        d.frame_add(1, false);
        d.rig_create(&[a, b], 0).unwrap();
        (d, a, b)
    }

    fn opaque_at(d: &Document, layer: LayerId, frame: FrameIdx) -> Vec<(i32, i32, [u8; 4])> {
        let Some(c) = d.sprite.s.cels.get(&(layer, frame)) else { return vec![] };
        let img = &d.sprite.images[&c.image];
        let mut v = Vec::new();
        for y in 0..img.height as i32 {
            for x in 0..img.width as i32 {
                let p = img.get(x, y).unwrap();
                if p[3] != 0 {
                    v.push((c.x + x, c.y + y, p));
                }
            }
        }
        v
    }

    #[test]
    fn generate_writes_every_frame_of_range() {
        let (mut d, a, b) = rigged_empty();
        keyed(&mut d, 2, 90.0);
        let r = d.rig_generate(0, 2, false).unwrap();
        assert_eq!(r, GenReport { written: 2, kept: 0, locked: 0, clipped: false });
        for f in [1, 2] {
            assert!(!opaque_at(&d, a, f).is_empty() && !opaque_at(&d, b, f).is_empty(), "frame {f}");
        }
        d.undo();
        assert!(opaque_at(&d, a, 1).is_empty() && opaque_at(&d, a, 2).is_empty());
    }

    #[test]
    fn all_zero_keys_reproduce_rest() {
        let (mut d, a, b) = rigged_empty();
        d.rig_generate(0, 2, false).unwrap();
        for l in [a, b] {
            assert_eq!(opaque_at(&d, l, 1), opaque_at(&d, l, 0));
        }
    }

    #[test]
    fn retouched_cel_is_kept_unless_replace() {
        let (mut d, a, _) = rigged_empty();
        d.rig_generate(0, 2, false).unwrap();
        assert!(d.rig_touched(0, 2).is_empty());
        d.set_pixels(a, 1, &[(0, 0, [1, 2, 3, 255])], "retoque").unwrap();
        assert_eq!(d.rig_touched(0, 2), vec![1]);
        keyed(&mut d, 1, 90.0);
        let r = d.rig_generate(0, 2, false).unwrap();
        assert_eq!((r.kept, r.written), (1, 2));
        assert!(opaque_at(&d, a, 1).contains(&(0, 0, [1, 2, 3, 255])));
        d.rig_generate(0, 2, true).unwrap();
        assert!(!opaque_at(&d, a, 1).contains(&(0, 0, [1, 2, 3, 255])));
        assert!(d.rig_touched(0, 2).is_empty());
    }

    #[test]
    fn linked_cel_counts_as_touched_and_generate_unlinks() {
        let (mut d, a, _) = rigged_empty();
        // Un dibujo propio en el frame 2, enlazado al 1: es un retoque.
        d.set_pixels(a, 2, &[(1, 1, [7, 7, 7, 255])], "otro").unwrap();
        let other = d.sprite.s.cels[&(a, 2)];
        d.sprite.s.cels.insert((a, 1), other);
        assert_eq!(d.rig_touched(0, 2), vec![1, 2]);
        d.rig_generate(0, 2, true).unwrap();
        assert_ne!(d.sprite.s.cels[&(a, 1)].image, other.image);
        // Enlazado al reposo y sin tocar: no es un retoque, y generar lo separa.
        let rest = d.sprite.s.cels[&(a, 0)];
        d.sprite.s.cels.insert((a, 1), rest);
        assert!(d.rig_touched(0, 2).is_empty());
        d.rig_generate(0, 2, false).unwrap();
        assert_ne!(d.sprite.s.cels[&(a, 1)].image, rest.image);
        assert_eq!(d.sprite.s.cels[&(a, 0)].image, rest.image);
    }

    #[test]
    fn copy_of_rest_is_not_a_retouch() {
        // Frames duplicados del reposo: se posan sin preguntar.
        let (mut d, a, _) = rigged();
        assert!(d.rig_touched(0, 2).is_empty());
        keyed(&mut d, 2, 90.0);
        let r = d.rig_generate(0, 2, false).unwrap();
        assert_eq!(r.kept, 0);
        assert_ne!(opaque_at(&d, a, 2), opaque_at(&d, a, 0));
    }

    #[test]
    fn rest_redraw_regenerates_without_asking() {
        let (mut d, a, _) = rigged_empty();
        d.rig_generate(0, 2, false).unwrap();
        d.set_pixels(a, 0, &[(8, 6, [9, 200, 9, 255])], "retoque del reposo").unwrap();
        assert!(d.rig_touched(0, 2).is_empty());
        let r = d.rig_generate(0, 2, false).unwrap();
        assert_eq!(r.kept, 0);
        assert!(opaque_at(&d, a, 1).contains(&(8, 6, [9, 200, 9, 255])));
    }

    #[test]
    fn locked_layer_is_skipped_and_counted() {
        let (mut d, a, b) = rigged_empty();
        d.layer_set(a, crate::document::LayerProps { locked: Some(true), ..Default::default() }).unwrap();
        let r = d.rig_generate(0, 2, false).unwrap();
        assert_eq!(r.locked, 2);
        assert!(opaque_at(&d, a, 1).is_empty());
        assert!(!opaque_at(&d, b, 1).is_empty());
    }

    #[test]
    fn hidden_layer_is_generated() {
        let (mut d, a, _) = rigged_empty();
        d.layer_set(a, crate::document::LayerProps { visible: Some(false), ..Default::default() }).unwrap();
        d.rig_generate(0, 2, false).unwrap();
        assert!(!opaque_at(&d, a, 1).is_empty());
    }

    #[test]
    fn piece_off_canvas_is_clipped_not_an_error() {
        let (mut d, a, _) = rigged_empty();
        let x = d.rig().unwrap().bones[0].id;
        d.rig_set_key(1, x, 0.0, 100, 0, Ease::Hold).unwrap();
        d.rig_set_key(2, x, 0.0, 7, 0, Ease::Hold).unwrap();
        let r = d.rig_generate(0, 2, false).unwrap();
        assert!(r.clipped);
        assert!(opaque_at(&d, a, 1).is_empty());
        // A medias: queda la parte que cabe.
        assert!(opaque_at(&d, a, 2).iter().all(|p| p.0 < 16));
        assert!(!opaque_at(&d, a, 2).is_empty());
    }

    #[test]
    fn stamp_is_stable() {
        let img = Image::from_fn_rgba(1, 1, |_, _| [1, 2, 3, 255]);
        assert_eq!(stamp_of(&img, 4, 5, 255), 9_699_148_404_004_121_248);
    }

    #[test]
    fn preview_equals_generated() {
        let (mut d, _, _) = rigged_empty();
        keyed(&mut d, 1, 45.0);
        let preview = d.rig_preview(1, None);
        d.rig_generate(1, 1, true).unwrap();
        let mut out = Vec::new();
        d.render(1, &mut out);
        assert_eq!(preview, out);
        // Con `over`, la vista previa cambia sin escribir nada.
        let x = d.rig().unwrap().bones[0].id;
        let rev = d.revision;
        assert_ne!(d.rig_preview(1, Some((x, Local { angle: 90.0, dx: 0.0, dy: 0.0 }))), out);
        assert_eq!(d.revision, rev);
    }

    /// Un personaje de 64 px en 10 piezas, 60 frames, en menos de un segundo (en release).
    #[test]
    #[ignore]
    fn generate_is_fast_enough() {
        let mut d = Document::new(256, 256, ColorMode::Rgba, Background::Transparent, 1, 7).unwrap();
        let mut layers = vec![d.sprite.s.layers[0].id];
        for _ in 1..10 {
            layers.push(d.layer_add(layers.last().copied(), false));
        }
        for (i, &l) in layers.iter().enumerate() {
            let px: Vec<_> = (0..20).flat_map(|y| (0..12).map(move |x| (20 * i as i32 + x, 60 + y, [i as u8 * 20, 90, 200, 255]))).collect();
            d.set_pixels(l, 0, &px, "pieza").unwrap();
        }
        for f in 0..59 {
            d.frame_add(f, false);
        }
        d.rig_create(&layers, 0).unwrap();
        let ids: Vec<BoneId> = d.rig().unwrap().bones.iter().map(|b| b.id).collect();
        for &b in &ids {
            d.rig_set_key(59, b, 37.0, 2, 0, Ease::Smooth).unwrap();
        }
        let t = std::time::Instant::now();
        d.rig_generate(0, 59, true).unwrap();
        assert!(t.elapsed().as_secs_f64() < 1.0, "{:?}", t.elapsed());
    }

    #[test]
    #[ignore = "rendimiento: cargo test --release -- --ignored"]
    fn preview_during_a_gesture_is_fast_enough() {
        let mut d = Document::new(160, 160, ColorMode::Rgba, Background::Transparent, 1, 7).unwrap();
        let mut layers = vec![d.sprite.s.layers[0].id];
        for _ in 1..10 {
            layers.push(d.layer_add(layers.last().copied(), false));
        }
        for (i, &l) in layers.iter().enumerate() {
            let px: Vec<_> = (0..40).flat_map(|y| (0..14).map(move |x| (14 * i as i32 + x, 40 + y, [i as u8 * 20, 90, 200, 255]))).collect();
            d.set_pixels(l, 0, &px, "pieza").unwrap();
        }
        d.frame_add(0, true);
        d.rig_create(&layers, 0).unwrap();
        let b = d.rig().unwrap().bones[3].id;
        d.rig_preview(1, Some((b, Local { angle: 1.0, dx: 0.0, dy: 0.0 })));
        let t = std::time::Instant::now();
        for i in 0..30 {
            d.rig_preview(1, Some((b, Local { angle: i as f64 * 3.0, dx: 0.0, dy: 0.0 })));
        }
        let each = t.elapsed().as_secs_f64() / 30.0;
        assert!(each < 0.016, "{:.1} ms por vista previa", each * 1000.0);
    }

    fn manifest(bytes: &[u8]) -> serde_json::Value {
        let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
        serde_json::from_reader(z.by_name("manifest.json").unwrap()).unwrap()
    }

    /// Reescribe el manifiesto de un archivo guardado (las imágenes se copian tal cual).
    fn with_manifest(bytes: &[u8], f: impl FnOnce(&mut serde_json::Value)) -> Vec<u8> {
        use std::io::{Read, Write};
        let mut json = manifest(bytes);
        f(&mut json);
        let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
        let mut out = Vec::new();
        {
            let mut w = zip::ZipWriter::new(std::io::Cursor::new(&mut out));
            for i in 0..z.len() {
                let mut e = z.by_index(i).unwrap();
                let name = e.name().unwrap().to_string();
                let mut data = Vec::new();
                e.read_to_end(&mut data).unwrap();
                w.start_file(&name, zip::write::SimpleFileOptions::default()).unwrap();
                w.write_all(if name == "manifest.json" { json.to_string().into_bytes() } else { data }.as_slice()).unwrap();
            }
            w.finish().unwrap();
        }
        out
    }

    #[test]
    fn rig_round_trips() {
        let (mut d, a, _) = rigged_empty();
        let ids: Vec<BoneId> = d.rig().unwrap().bones.iter().map(|b| b.id).collect();
        d.rig_set_parent(ids[1], Some(ids[0])).unwrap();
        d.rig_set_key(2, ids[0], 33.5, 1, -2, Ease::Hold).unwrap();
        d.rig_set_method(Method::Shear).unwrap();
        d.rig_generate(0, 2, false).unwrap();
        let bytes = d.save_bytes().unwrap();
        assert_eq!(manifest(&bytes)["format_version"], 6);
        let mut back = crate::open_bytes(&bytes, 9).unwrap();
        let (r, r2) = (d.rig().unwrap(), back.rig().unwrap());
        assert_eq!((r2.rest_frame, r2.method, r2.bones.len(), r2.keys.len(), r2.stamps.len()), (r.rest_frame, r.method, 2, 1, r.stamps.len()));
        assert_eq!(r2.keys[0].angle, 33.5);
        assert_eq!(r2.bones.iter().map(|b| b.joint).collect::<Vec<_>>(), r.bones.iter().map(|b| b.joint).collect::<Vec<_>>());
        assert_eq!(r2.bones[1].parent, Some(r2.bones[0].id));
        // Las huellas siguen valiendo: nada retocado hasta que se retoca.
        assert!(back.rig_touched(0, 2).is_empty());
        let name = d.sprite.layer(a).unwrap().name.clone();
        let a2 = back.sprite.s.layers.iter().find(|l| l.name == name).unwrap().id;
        back.set_pixels(a2, 1, &[(0, 0, [1, 2, 3, 255])], "retoque").unwrap();
        assert_eq!(back.rig_touched(0, 2), vec![1]);
    }

    #[test]
    fn no_rig_keeps_old_version_and_bytes() {
        let (mut d, _, _) = leg_doc();
        d.motion_add_preset("bounce", crate::motion::Params::defaults("bounce")).unwrap();
        let one = d.save_bytes().unwrap();
        let m = manifest(&one);
        assert_eq!(m["format_version"], 5);
        assert!(m.get("rig").is_none());
        // Mismos campos que antes del esqueleto.
        let keys: Vec<String> = m.as_object().unwrap().keys().cloned().collect();
        assert_eq!(keys, ["app", "cels", "format_version", "frames", "images", "layers", "motions", "palette", "sprite", "tags"]);
    }

    #[test]
    fn broken_rig_is_cleaned_on_open() {
        let (mut d, _, _) = rigged();
        let ids: Vec<BoneId> = d.rig().unwrap().bones.iter().map(|b| b.id).collect();
        d.rig_set_parent(ids[1], Some(ids[0])).unwrap();
        d.rig_set_key(1, ids[1], 10.0, 0, 0, Ease::Smooth).unwrap();
        let bytes = d.save_bytes().unwrap();
        let broken = with_manifest(&bytes, |m| {
            let r = &mut m["rig"];
            r["rest_frame"] = serde_json::json!(99);
            // Ciclo: la primera cuelga de la segunda, que ya cuelga de la primera.
            r["bones"][0]["parent"] = r["bones"][1]["id"].clone();
            let mut ghost = r["bones"][1].clone();
            ghost["id"] = serde_json::json!(50);
            ghost["layer"] = serde_json::json!("00000000-0000-4000-8000-000000000000");
            r["bones"].as_array_mut().unwrap().push(ghost);
            r["keys"].as_array_mut().unwrap().push(serde_json::json!({"frame": 1, "bone": 50, "angle": 5.0, "dx": 0, "dy": 0, "ease": "linear"}));
        });
        let back = crate::open_bytes(&broken, 4).unwrap();
        let r = back.rig().unwrap();
        assert_eq!(r.rest_frame, 0);
        assert_eq!(r.bones.len(), 2);
        assert_eq!(r.keys.len(), 1);
        // Sin ciclo: alguna pieza queda sin padre y la pose se calcula.
        assert!(r.bones.iter().any(|b| b.parent.is_none()));
        let _ = crate::rig::world_pose(r, 1, &back.frame_ms(), None);
    }

    #[test]
    fn newer_version_still_rejected() {
        let (mut d, _, _) = rigged();
        let bytes = with_manifest(&d.save_bytes().unwrap(), |m| m["format_version"] = serde_json::json!(7));
        assert!(crate::open_bytes(&bytes, 4).is_err());
    }
}
