//! El esqueleto dentro del documento: vive en la estructura, así que todo
//! cambio se deshace y se rehace como el de las etiquetas.

use crate::document::{Document, Error};
use crate::model::{FrameIdx, LayerId, LayerKind};
use crate::rig::{self, Bone, BoneId, Ease, Local, PoseKey, Rig};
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

    /// La duración de cada frame, en milisegundos.
    pub(crate) fn frame_ms(&self) -> Vec<u16> {
        self.sprite.s.frames.iter().map(|f| f.duration_ms).collect()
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
}
