//! Formas sólidas que se suman al bloque (o, con `erase`, lo perforan).

use crate::model::Rgba;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ShapeKind {
    Box,
    Sphere,
    Cylinder,
    Cone,
    Pyramid,
    Capsule,
    Torus,
}

impl ShapeKind {
    pub fn from_name(s: &str) -> Option<ShapeKind> {
        use ShapeKind::*;
        [Box, Sphere, Cylinder, Cone, Pyramid, Capsule, Torus].into_iter().find(|k| k.name() == s)
    }

    pub fn name(self) -> &'static str {
        match self {
            ShapeKind::Box => "box",
            ShapeKind::Sphere => "sphere",
            ShapeKind::Cylinder => "cylinder",
            ShapeKind::Cone => "cone",
            ShapeKind::Pyramid => "pyramid",
            ShapeKind::Capsule => "capsule",
            ShapeKind::Torus => "torus",
        }
    }
}

/// Una forma en su caja: esquina mínima (x, y, z) y tamaño (sx, sy, sz), en celdas.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ShapeInst {
    pub kind: ShapeKind,
    pub x: i32,
    pub y: i32,
    pub z: i32,
    pub sx: u32,
    pub sy: u32,
    pub sz: u32,
    pub color: Rgba,
    pub erase: bool,
}

impl ShapeInst {
    /// Una forma arrastrada sobre el frente: el fondo es la media de ancho y alto y queda centrada en `depth`.
    pub fn dragged(kind: ShapeKind, (x, y): (i32, i32), (sx, sy): (u32, u32), depth: usize, color: Rgba, erase: bool) -> ShapeInst {
        let sz = ((sx + sy) / 2).clamp(1, depth as u32);
        let z = (depth as i32 - sz as i32) / 2;
        ShapeInst { kind, x, y, z, sx: sx.max(1), sy: sy.max(1), sz, color, erase }
    }

    /// ¿Contiene la celda (x, y, z)? Se mira su centro.
    pub fn contains(&self, x: i32, y: i32, z: i32) -> bool {
        let q = |v: i32, o: i32, s: u32| ((v - o) as f64 + 0.5) / s as f64 * 2.0 - 1.0;
        let (qx, qy, qz) = (q(x, self.x, self.sx), q(y, self.y, self.sy), q(z, self.z, self.sz));
        if qx.abs() > 1.0 || qy.abs() > 1.0 || qz.abs() > 1.0 {
            return false;
        }
        let eps = 1e-9;
        let ring = (qx * qx + qz * qz).sqrt();
        match self.kind {
            ShapeKind::Box => true,
            ShapeKind::Sphere => qx * qx + qy * qy + qz * qz <= 1.0 + eps,
            ShapeKind::Cylinder => ring <= 1.0 + eps,
            // La punta arriba (y pequeña).
            ShapeKind::Cone => ring <= (qy + 1.0) / 2.0 + eps,
            ShapeKind::Pyramid => qx.abs().max(qz.abs()) <= (qy + 1.0) / 2.0 + eps,
            ShapeKind::Capsule => {
                // Los casquetes son medias esferas del radio más pequeño de la caja.
                let (rx, rz) = (self.sx as f64 / 2.0, self.sz as f64 / 2.0);
                let ry = rx.min(rz).min(self.sy as f64 / 2.0);
                let py = (qy + 1.0) / 2.0 * self.sy as f64;
                let off = if py < ry { ry - py } else if py > self.sy as f64 - ry { py - (self.sy as f64 - ry) } else { 0.0 };
                qx * qx + qz * qz + (off / ry) * (off / ry) <= 1.0 + eps
            }
            ShapeKind::Torus => (ring - 0.65).powi(2) + (qy * 0.35).powi(2) <= 0.35f64.powi(2) + eps,
        }
    }
}
