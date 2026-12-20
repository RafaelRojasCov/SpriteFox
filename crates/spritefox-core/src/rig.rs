//! Esqueleto: piezas (capas) colgadas de articulaciones, con poses clave en
//! frames. Puro: interpolar, calcular la pose del mundo y dibujar una pieza.
//! Lo que toca el documento está en `rig_doc`.
//!
//! Convenciones: ángulos en grados, **en sentido horario** en pantalla (como
//! `rotate_hq`); posiciones en píxeles finos (con sub-píxeles); el tiempo de un
//! frame es la suma de las duraciones de los anteriores, en milisegundos.

use crate::model::{FrameIdx, LayerId};
use crate::motion::hermite;
use crate::rotate_hq::Method;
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

#[derive(Clone, Debug, PartialEq)]
pub struct Bone {
    pub id: BoneId,
    pub layer: LayerId,
    pub parent: Option<BoneId>,
    /// La articulación en el frame de reposo.
    pub joint: (i32, i32),
}

#[derive(Clone, Copy, Debug, PartialEq)]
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
#[derive(Clone, Copy, Debug, Default, PartialEq)]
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
}
