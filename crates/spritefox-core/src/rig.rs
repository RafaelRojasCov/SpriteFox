//! Esqueleto: piezas (capas) colgadas de articulaciones, con poses clave en
//! frames. Puro: interpolar, calcular la pose del mundo y dibujar una pieza.
//! Lo que toca el documento está en `rig_doc`.
//!
//! Convenciones: ángulos en grados, **en sentido horario** en pantalla (como
//! `rotate_hq`); posiciones en píxeles finos (con sub-píxeles); el tiempo de un
//! frame es la suma de las duraciones de los anteriores, en milisegundos.

use crate::model::{FrameIdx, Image, LayerId, Structure};
use crate::motion::hermite;
use crate::rotate_hq::{Cleanup, Method, Prepared};
use serde::{Deserialize, Serialize};

pub type BoneId = u32;

/// Cómo se va de una clave a la siguiente del mismo hueso.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Ease {
    #[default]
    Smooth,
    Linear,
    Hold,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Bone {
    pub id: BoneId,
    pub layer: LayerId,
    pub parent: Option<BoneId>,
    /// La articulación en el frame de reposo.
    pub joint: (i32, i32),
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct PoseKey {
    pub frame: FrameIdx,
    pub bone: BoneId,
    pub angle: f64,
    pub dx: i32,
    pub dy: i32,
    pub ease: Ease,
}

/// Huella de un cel escrito al generar: si el cel ya no coincide, se retocó a mano.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Stamp {
    pub layer: LayerId,
    pub frame: FrameIdx,
    pub hash: u64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Rig {
    pub rest_frame: FrameIdx,
    pub method: Method,
    pub bones: Vec<Bone>,
    pub keys: Vec<PoseKey>,
    pub stamps: Vec<Stamp>,
}

/// La pose de un hueso respecto de su padre.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Local {
    pub angle: f64,
    pub dx: f64,
    pub dy: f64,
}

/// La pose de un hueso en el lienzo: ángulo acumulado y articulación redondeada.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct World {
    pub angle: f64,
    pub joint: (i32, i32),
}

/// El instante (ms) en que empieza cada frame.
fn start_ms(frame: FrameIdx, frame_ms: &[u16]) -> f64 {
    frame_ms.iter().take(frame as usize).map(|&d| d as f64).sum()
}

/// La pose local de `bone` en `frame`, interpolada entre sus claves.
pub fn local_pose(keys: &[PoseKey], bone: BoneId, frame: FrameIdx, frame_ms: &[u16]) -> Local {
    let mut ks: Vec<&PoseKey> = keys.iter().filter(|k| k.bone == bone).collect();
    ks.sort_by_key(|k| k.frame);
    let val = |k: &PoseKey| [k.angle, k.dx as f64, k.dy as f64];
    let out = |v: [f64; 3]| Local { angle: v[0], dx: v[1], dy: v[2] };
    let (Some(first), Some(last)) = (ks.first(), ks.last()) else { return Local::default() };
    if frame <= first.frame {
        return out(val(first));
    }
    if frame >= last.frame {
        return out(val(last));
    }
    let i = ks.iter().rposition(|k| k.frame <= frame).unwrap_or(0);
    let (a, b) = (ks[i], ks[i + 1]);
    if a.frame == frame {
        return out(val(a));
    }
    let t = |k: &PoseKey| start_ms(k.frame, frame_ms);
    let (ta, tb, tf) = (t(a), t(b), start_ms(frame, frame_ms));
    let h = tb - ta;
    let s = if h > 0.0 { (tf - ta) / h } else { 0.0 };
    // Tangente automática por tiempo (tipo Catmull-Rom); cero en los extremos.
    let tangent = |j: usize, c: usize| -> f64 {
        if j == 0 || j + 1 >= ks.len() {
            return 0.0;
        }
        let dt = t(ks[j + 1]) - t(ks[j - 1]);
        if dt > 0.0 { (val(ks[j + 1])[c] - val(ks[j - 1])[c]) / dt } else { 0.0 }
    };
    let (va, vb) = (val(a), val(b));
    let mut v = [0.0; 3];
    for c in 0..3 {
        v[c] = match a.ease {
            Ease::Hold => va[c],
            Ease::Linear => va[c] + (vb[c] - va[c]) * s,
            Ease::Smooth => hermite(va[c], tangent(i, c), vb[c], tangent(i + 1, c), h, s),
        };
    }
    out(v)
}

/// Quita las piezas de esas capas (se borraron): sus hijas cuelgan del padre
/// de la borrada. Sin piezas, el esqueleto se va.
pub(crate) fn drop_layers(s: &mut Structure, gone: &[LayerId]) {
    let Some(r) = s.rig.as_mut() else { return };
    let removed: Vec<(BoneId, Option<BoneId>)> = r.bones.iter().filter(|b| gone.contains(&b.layer)).map(|b| (b.id, b.parent)).collect();
    if removed.is_empty() {
        return;
    }
    let up = |mut p: Option<BoneId>| {
        while let Some(id) = p {
            match removed.iter().find(|(r, _)| *r == id) {
                Some((_, next)) => p = *next,
                None => break,
            }
        }
        p
    };
    for b in r.bones.iter_mut() {
        b.parent = up(b.parent);
    }
    r.bones.retain(|b| !gone.contains(&b.layer));
    r.keys.retain(|k| !removed.iter().any(|(id, _)| *id == k.bone));
    r.stamps.retain(|st| !gone.contains(&st.layer));
    if r.bones.is_empty() {
        s.rig = None;
    }
}

/// Sigue un cambio de frames: `map` da dónde queda cada frame viejo (None =
/// se borró); `dup = (de, a)` copia las claves y huellas de un frame a otro
/// (en índices nuevos).
pub(crate) fn remap_frames(s: &mut Structure, map: &dyn Fn(FrameIdx) -> Option<FrameIdx>, dup: Option<(FrameIdx, FrameIdx)>) {
    let Some(r) = s.rig.as_mut() else { return };
    // El reposo borrado pasa al frame anterior que quede (o al 0).
    r.rest_frame = (0..=r.rest_frame).rev().find_map(map).unwrap_or(0);
    r.keys = r.keys.iter().filter_map(|k| map(k.frame).map(|frame| PoseKey { frame, ..*k })).collect();
    r.stamps = r.stamps.iter().filter_map(|st| map(st.frame).map(|frame| Stamp { frame, ..*st })).collect();
    if let Some((from, to)) = dup {
        let keys: Vec<PoseKey> = r.keys.iter().filter(|k| k.frame == from).map(|k| PoseKey { frame: to, ..*k }).collect();
        let stamps: Vec<Stamp> = r.stamps.iter().filter(|st| st.frame == from).map(|st| Stamp { frame: to, ..*st }).collect();
        r.keys.extend(keys);
        r.stamps.extend(stamps);
    }
}

/// Gira (x, y) `deg` grados en sentido horario en pantalla (y hacia abajo).
pub fn rot((x, y): (f64, f64), deg: f64) -> (f64, f64) {
    let (s, c) = deg.to_radians().sin_cos();
    (x * c - y * s, x * s + y * c)
}

/// La pose del mundo de cada hueso (mismo orden que `rig.bones`). `over`
/// sustituye la pose local de un hueso (la vista previa de un arrastre).
pub fn world_pose(rig: &Rig, frame: FrameIdx, frame_ms: &[u16], over: Option<(BoneId, Local)>) -> Vec<World> {
    let n = rig.bones.len();
    // Ángulo y articulación en decimales: se redondea solo al devolver.
    let mut exact: Vec<Option<(f64, (f64, f64))>> = vec![None; n];
    let index = |id: BoneId| rig.bones.iter().position(|b| b.id == id);
    // Padres primero: se repite hasta resolver todos (un ciclo deja al hueso como raíz).
    for _ in 0..=n {
        let mut progress = false;
        for (i, b) in rig.bones.iter().enumerate() {
            if exact[i].is_some() {
                continue;
            }
            let local = match over {
                Some((id, l)) if id == b.id => l,
                _ => local_pose(&rig.keys, b.id, frame, frame_ms),
            };
            let parent = b.parent.and_then(index);
            let base = match parent {
                None => Some((0.0, (b.joint.0 as f64, b.joint.1 as f64))),
                Some(p) => exact[p].map(|(pa, pj)| {
                    let pb = &rig.bones[p];
                    let off = rot(((b.joint.0 - pb.joint.0) as f64, (b.joint.1 - pb.joint.1) as f64), pa);
                    (pa, (pj.0 + off.0, pj.1 + off.1))
                }),
            };
            if let Some((pa, j)) = base {
                let d = rot((local.dx, local.dy), pa);
                exact[i] = Some((pa + local.angle, (j.0 + d.0, j.1 + d.1)));
                progress = true;
            }
        }
        if !progress {
            break;
        }
    }
    rig.bones
        .iter()
        .zip(exact)
        .map(|(b, e)| {
            let (angle, j) = e.unwrap_or((0.0, (b.joint.0 as f64, b.joint.1 as f64)));
            World { angle, joint: (j.0.round() as i32, j.1.round() as i32) }
        })
        .collect()
}

/// La caja [x0, y0, x1, y1) de lo opaco, o None si no hay nada.
pub fn opaque_box(img: &Image) -> Option<[u32; 4]> {
    let (mut x0, mut y0, mut x1, mut y1) = (u32::MAX, u32::MAX, 0, 0);
    for y in 0..img.height {
        for x in 0..img.width {
            if img.data[((y * img.width + x) * 4 + 3) as usize] != 0 {
                (x0, y0, x1, y1) = (x0.min(x), y0.min(y), x1.max(x + 1), y1.max(y + 1));
            }
        }
    }
    (x1 > x0).then_some([x0, y0, x1, y1])
}

/// Una pieza dibujada: imagen recortada a lo opaco, en coordenadas del lienzo.
#[derive(Clone, Debug, PartialEq)]
pub struct Piece {
    pub image: Image,
    pub x: i32,
    pub y: i32,
}

/// El dibujo de una pieza en reposo, en un cuadrado con margen centrado en su
/// articulación: girarlo nunca corta esquinas. Se prepara una vez por gesto.
pub struct PieceSource {
    prepared: Prepared<'static>,
    /// Del borde del cuadrado al píxel de la articulación.
    half: i32,
    joint: (i32, i32),
}

impl PieceSource {
    pub fn new(cel_image: &Image, cel_x: i32, cel_y: i32, joint: (i32, i32)) -> PieceSource {
        // Radio = la esquina de lo dibujado más lejana del centro del píxel de la
        // articulación (el cel puede ser del tamaño del lienzo).
        let (cx, cy) = (joint.0 as f64 + 0.5, joint.1 as f64 + 0.5);
        let [bx0, by0, bx1, by1] = opaque_box(cel_image).unwrap_or([0; 4]);
        let (x0, y0, x1, y1) = ((cel_x + bx0 as i32) as f64, (cel_y + by0 as i32) as f64, (cel_x + bx1 as i32) as f64, (cel_y + by1 as i32) as f64);
        let r = [(x0, y0), (x1, y0), (x0, y1), (x1, y1)].iter().map(|&(x, y)| (x - cx).hypot(y - cy)).fold(0.0, f64::max);
        let half = r.ceil() as i32 + 1;
        let side = (2 * half + 1) as u32;
        let mut sq = Image::new(side, side);
        let (ox, oy) = (cel_x - (joint.0 - half), cel_y - (joint.1 - half));
        for y in by0 as i32..by1 as i32 {
            for x in bx0 as i32..bx1 as i32 {
                if let Some(c) = cel_image.get(x, y).filter(|c| c[3] != 0) {
                    sq.set(ox + x, oy + y, c);
                }
            }
        }
        PieceSource { prepared: Prepared::owned(sq), half, joint }
    }

    /// La pieza con esa pose, o None si no queda nada.
    pub fn draw(&self, world: &World, method: Method) -> Option<Piece> {
        let h = self.half as f32 + 0.5;
        let turned;
        let img = if world.angle.rem_euclid(360.0) == 0.0 {
            self.prepared.image()
        } else {
            turned = self.prepared.rotate(world.angle as f32, (h, h), method, Cleanup::default());
            &turned
        };
        let [bx0, by0, bx1, by1] = opaque_box(img)?;
        let mut out = Image::new(bx1 - bx0, by1 - by0);
        for y in by0..by1 {
            for x in bx0..bx1 {
                out.set((x - bx0) as i32, (y - by0) as i32, img.get(x as i32, y as i32).unwrap_or([0; 4]));
            }
        }
        Some(Piece { image: out, x: world.joint.0 - self.half + bx0 as i32, y: world.joint.1 - self.half + by0 as i32 })
    }

    /// La articulación en reposo con que se preparó.
    pub fn joint(&self) -> (i32, i32) {
        self.joint
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(frame: FrameIdx, angle: f64, ease: Ease) -> PoseKey {
        PoseKey { frame, bone: 1, angle, dx: 0, dy: 0, ease }
    }

    fn close(a: f64, b: f64) {
        assert!((a - b).abs() < 1e-9, "{a} != {b}");
    }

    #[test]
    fn hold_keeps_value() {
        let k = [key(0, 40.0, Ease::Hold), key(4, 80.0, Ease::Hold)];
        close(local_pose(&k, 1, 2, &[100; 5]).angle, 40.0);
    }

    #[test]
    fn linear_is_halfway_in_time() {
        let k = [key(0, 0.0, Ease::Linear), key(4, 80.0, Ease::Linear)];
        close(local_pose(&k, 1, 2, &[100; 5]).angle, 40.0);
        close(local_pose(&k, 1, 2, &[100, 300, 100, 100, 100]).angle, 80.0 * 400.0 / 600.0);
    }

    #[test]
    fn smooth_matches_hand_hermite() {
        let k = [key(0, 0.0, Ease::Smooth), key(2, 90.0, Ease::Smooth), key(4, 0.0, Ease::Smooth)];
        close(local_pose(&k, 1, 1, &[100; 5]).angle, 45.0);
        let k = [key(0, 0.0, Ease::Smooth), key(2, 90.0, Ease::Smooth), key(4, 180.0, Ease::Smooth)];
        close(local_pose(&k, 1, 1, &[100; 5]).angle, hermite(0.0, 0.0, 90.0, 180.0 / 400.0, 200.0, 0.5));
    }

    #[test]
    fn before_first_and_after_last_hold_edge_values() {
        let k = [key(2, 30.0, Ease::Linear), key(4, 60.0, Ease::Linear)];
        close(local_pose(&k, 1, 0, &[100; 6]).angle, 30.0);
        close(local_pose(&k, 1, 5, &[100; 6]).angle, 60.0);
    }

    #[test]
    fn no_keys_is_rest() {
        assert_eq!(local_pose(&[], 1, 3, &[100; 5]), Local::default());
    }

    #[test]
    fn angles_do_not_wrap() {
        let k = [key(0, 350.0, Ease::Linear), key(2, 10.0, Ease::Linear)];
        close(local_pose(&k, 1, 1, &[100; 3]).angle, 180.0);
    }

    fn leg() -> Rig {
        Rig {
            rest_frame: 0,
            method: Method::Edges,
            bones: vec![Bone { id: 1, layer: 10, parent: None, joint: (10, 20) }, Bone { id: 2, layer: 11, parent: Some(1), joint: (10, 26) }],
            keys: vec![],
            stamps: vec![],
        }
    }

    #[test]
    fn child_follows_parent() {
        let mut r = leg();
        r.keys.push(PoseKey { frame: 1, bone: 1, angle: 90.0, dx: 0, dy: 0, ease: Ease::Linear });
        let w = world_pose(&r, 1, &[100; 2], None);
        assert_eq!(w[0], World { angle: 90.0, joint: (10, 20) });
        assert_eq!(w[1], World { angle: 90.0, joint: (4, 20) });
        // Girar solo la canilla no mueve el muslo.
        let w = world_pose(&r, 1, &[100; 2], Some((2, Local { angle: 30.0, dx: 0.0, dy: 0.0 })));
        assert_eq!(w[0], World { angle: 90.0, joint: (10, 20) });
        assert_eq!(w[1].angle, 120.0);
    }

    #[test]
    fn rounding_only_at_the_end() {
        let r = Rig {
            rest_frame: 0,
            method: Method::Edges,
            bones: vec![
                Bone { id: 1, layer: 1, parent: None, joint: (0, 0) },
                Bone { id: 2, layer: 2, parent: Some(1), joint: (0, 3) },
                Bone { id: 3, layer: 3, parent: Some(2), joint: (0, 6) },
            ],
            keys: (1..=3).map(|b| PoseKey { frame: 1, bone: b, angle: 45.0, dx: 0, dy: 0, ease: Ease::Linear }).collect(),
            stamps: vec![],
        };
        let w = world_pose(&r, 1, &[100; 2], None);
        // Exacto: (0,3) girado 45° + (0,3) girado 90°.
        let a = rot((0.0, 3.0), 45.0);
        let b = rot((0.0, 3.0), 90.0);
        assert_eq!(w[2].joint, ((a.0 + b.0).round() as i32, (a.1 + b.1).round() as i32));
        assert_eq!(w[2].angle, 135.0);
    }

    /// Una pieza de `w`×`h` con colores distintos por fila, en (x, y).
    fn bar(w: u32, h: u32) -> Image {
        Image::from_fn_rgba(w, h, |x, y| [(40 + y * 15) as u8, (60 + x * 50) as u8, 90, 255])
    }

    fn opaque(p: &Piece) -> Vec<(i32, i32, [u8; 4])> {
        let mut v = Vec::new();
        for y in 0..p.image.height as i32 {
            for x in 0..p.image.width as i32 {
                let c = p.image.get(x, y).unwrap();
                if c[3] != 0 {
                    v.push((p.x + x, p.y + y, c));
                }
            }
        }
        v
    }

    #[test]
    fn rest_is_exact_copy() {
        let img = bar(3, 10);
        let s = PieceSource::new(&img, 5, 7, (6, 7));
        let p = s.draw(&World { angle: 0.0, joint: (6, 7) }, Method::Edges).unwrap();
        assert_eq!(p, Piece { image: img, x: 5, y: 7 });
    }

    #[test]
    fn move_without_turn_shifts_exactly() {
        let img = bar(3, 10);
        let s = PieceSource::new(&img, 5, 7, (6, 7));
        let p = s.draw(&World { angle: 0.0, joint: (9, 5) }, Method::Edges).unwrap();
        assert_eq!(p, Piece { image: img, x: 8, y: 5 });
    }

    #[test]
    fn quarter_turn_is_exact() {
        // Columna 1×3 colgando del píxel (0,0): a 90° horario queda tendida hacia la izquierda.
        let img = bar(1, 3);
        let s = PieceSource::new(&img, 0, 0, (0, 0));
        let p = s.draw(&World { angle: 90.0, joint: (10, 10) }, Method::Edges).unwrap();
        let got = opaque(&p);
        let want: Vec<(i32, i32, [u8; 4])> = (0..3).map(|y| (10 - y, 10, img.get(0, y).unwrap())).collect();
        let mut got = got;
        got.sort_by_key(|v| (v.0, v.1));
        let mut want = want;
        want.sort_by_key(|v| (v.0, v.1));
        assert_eq!(got, want);
    }

    #[test]
    fn turn_never_clips_corners() {
        let img = bar(2, 12);
        let s = PieceSource::new(&img, 0, 0, (0, 0));
        let p = s.draw(&World { angle: 45.0, joint: (0, 0) }, Method::Edges).unwrap();
        let n = opaque(&p).len();
        assert!(n * 10 >= 24 * 8, "quedaron {n} de 24 píxeles");
        // Gira hacia abajo a la izquierda: llega más lejos que el lado del cuadrado si cortara.
        assert!(p.y + p.image.height as i32 >= 7, "{p:?}");
    }

    #[test]
    fn no_new_colors() {
        let img = bar(3, 9);
        let colors: std::collections::HashSet<[u8; 4]> = img.data.chunks_exact(4).map(|c| [c[0], c[1], c[2], c[3]]).collect();
        let s = PieceSource::new(&img, 4, 4, (5, 4));
        for m in crate::rotate_hq::METHODS {
            let p = s.draw(&World { angle: 30.0, joint: (5, 4) }, m).unwrap();
            for (_, _, c) in opaque(&p) {
                assert!(colors.contains(&c), "{m:?} inventó {c:?}");
            }
        }
    }

    #[test]
    fn subpixel_doc_moves_and_quarter_turns_scale() {
        // Con 2 sub-píxeles por píxel, la misma pieza ampliada ×2 se mueve y gira igual, ×2.
        let small = bar(1, 3);
        let big = Image::from_fn_rgba(2, 6, |x, y| small.get(x / 2, y / 2).unwrap());
        let s = PieceSource::new(&big, 0, 0, (0, 0));
        let p = s.draw(&World { angle: 0.0, joint: (6, 4) }, Method::Edges).unwrap();
        assert_eq!((p.x, p.y), (6, 4));
        let q = s.draw(&World { angle: 180.0, joint: (10, 10) }, Method::Edges).unwrap();
        assert_eq!((q.image.width, q.image.height), (2, 6));
    }

    #[test]
    fn canvas_sized_cel_pads_around_the_drawing() {
        // Los cels del motor son del tamaño del lienzo: el margen sale de lo dibujado.
        let bar = bar(2, 4);
        let mut canvas = Image::new(256, 256);
        for y in 0..4 {
            for x in 0..2 {
                canvas.set(100 + x, 50 + y, bar.get(x, y).unwrap());
            }
        }
        let s = PieceSource::new(&canvas, 0, 0, (100, 50));
        assert!(s.half <= 6, "margen {}", s.half);
        let p = s.draw(&World { angle: 0.0, joint: (100, 50) }, Method::Edges).unwrap();
        assert_eq!(p, Piece { image: bar, x: 100, y: 50 });
    }
}
