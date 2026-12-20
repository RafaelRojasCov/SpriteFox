//! De píxel a 3D: un bloque de celdas que sale de hasta seis vistas dibujadas,
//! se gira y se ilumina, y vuelve a ser pixel art. Todo es entero o `f64` con
//! orden fijo: el mismo modelo y la misma cámara dan siempre los mismos bytes.
//!
//! Coordenadas de una celda (x, y, z): x hacia la derecha y y hacia abajo,
//! como en el frente; z entra en el dibujo, con el frente en z = 0.

mod apply;
mod carve;
mod file;
mod glb;
mod raster;
mod shapes;

pub use carve::Carved;
pub use file::{open_3d, save_3d};
pub use glb::to_glb;
pub use raster::{fit_scale, reduce_colors, reduce_to_palette, render, render_turns, Camera, Outline, RenderOpts, Sun, Sunlight};
pub use shapes::{ShapeInst, ShapeKind};

use crate::model::Rgba;
use serde::{Deserialize, Serialize};
use std::fmt;

/// Lado máximo de una vista, y profundidad máxima.
pub const MAX: usize = 128;

#[derive(Debug, Clone, PartialEq)]
pub struct VoxelError(pub String);

impl fmt::Display for VoxelError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for VoxelError {}

pub(crate) fn bad<T>(msg: impl Into<String>) -> Result<T, VoxelError> {
    Err(VoxelError(msg.into()))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Face {
    Front,
    Back,
    Left,
    Right,
    Top,
    Bottom,
}

impl Face {
    pub const ALL: [Face; 6] = [Face::Front, Face::Back, Face::Left, Face::Right, Face::Top, Face::Bottom];

    pub fn index(self) -> usize {
        self as usize
    }

    pub fn from_index(i: usize) -> Option<Face> {
        Face::ALL.get(i).copied()
    }

    pub fn name(self) -> &'static str {
        ["front", "back", "left", "right", "top", "bottom"][self.index()]
    }

    pub fn from_name(s: &str) -> Option<Face> {
        Face::ALL.into_iter().find(|f| f.name() == s)
    }

    /// La cara contraria.
    pub fn opposite(self) -> Face {
        [Face::Back, Face::Front, Face::Right, Face::Left, Face::Bottom, Face::Top][self.index()]
    }

    /// Ancho y alto de su vista en un modelo de w×h×d.
    pub fn dims(self, w: usize, h: usize, d: usize) -> (usize, usize) {
        match self {
            Face::Front | Face::Back => (w, h),
            Face::Left | Face::Right => (d, h),
            Face::Top | Face::Bottom => (w, d),
        }
    }

    /// La normal hacia fuera de esa cara, en los ejes del modelo.
    pub fn normal(self) -> [f32; 3] {
        [[0.0, 0.0, -1.0], [0.0, 0.0, 1.0], [-1.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, -1.0, 0.0], [0.0, 1.0, 0.0]][self.index()]
    }

    /// Dónde cae la celda (x, y, z) en la vista (columna, fila).
    pub fn project(self, (w, _h, d): (usize, usize, usize), x: usize, y: usize, z: usize) -> (usize, usize) {
        match self {
            Face::Front => (x, y),
            Face::Back => (w - 1 - x, y),
            Face::Left => (d - 1 - z, y),
            Face::Right => (z, y),
            Face::Top => (x, d - 1 - z),
            Face::Bottom => (x, z),
        }
    }
}

/// Una vista dibujada: RGBA, transparente = sin celda.
#[derive(Clone, Debug, PartialEq)]
pub struct View {
    pub w: usize,
    pub h: usize,
    pub px: Vec<Rgba>,
}

impl View {
    pub fn new(w: usize, h: usize) -> View {
        View { w, h, px: vec![[0; 4]; w * h] }
    }

    /// De bytes RGBA.
    pub fn from_rgba(w: usize, h: usize, data: &[u8]) -> Result<View, VoxelError> {
        if data.len() != w * h * 4 {
            return bad("Los píxeles de la vista no miden lo que dice su tamaño.");
        }
        Ok(View { w, h, px: data.chunks_exact(4).map(|c| [c[0], c[1], c[2], c[3]]).collect() })
    }

    pub fn to_rgba(&self) -> Vec<u8> {
        self.px.iter().flatten().copied().collect()
    }

    pub fn get(&self, x: usize, y: usize) -> Rgba {
        self.px[y * self.w + x]
    }

    pub fn solid(&self, x: usize, y: usize) -> bool {
        self.px[y * self.w + x][3] > 0
    }

    pub fn is_empty(&self) -> bool {
        self.px.iter().all(|p| p[3] == 0)
    }

    /// Recorta al contenido. Si pasa de `max` por algún lado, lo reduce (vecino más
    /// cercano) hasta que quepa. Devuelve la vista y dónde estaba su esquina.
    pub fn crop_content(data: &[u8], w: usize, h: usize, max: usize) -> Option<(View, usize, usize)> {
        if data.len() != w * h * 4 {
            return None;
        }
        let (mut x0, mut y0, mut x1, mut y1) = (w, h, 0, 0);
        for y in 0..h {
            for x in 0..w {
                if data[(y * w + x) * 4 + 3] > 0 {
                    (x0, y0, x1, y1) = (x0.min(x), y0.min(y), x1.max(x + 1), y1.max(y + 1));
                }
            }
        }
        if x1 <= x0 {
            return None;
        }
        let (cw, ch) = (x1 - x0, y1 - y0);
        let k = cw.max(ch).div_ceil(max.max(1)).max(1);
        let (nw, nh) = (cw.div_ceil(k), ch.div_ceil(k));
        let mut v = View::new(nw, nh);
        for y in 0..nh {
            for x in 0..nw {
                let i = ((y0 + y * k) * w + x0 + x * k) * 4;
                v.px[y * nw + x] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
            }
        }
        Some((v, x0, y0))
    }
}

/// Cuánto fondo se da a lo que ninguna otra vista fija.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Thickness {
    /// Una caja: el frente llega hasta el fondo.
    Straight,
    /// Cada tramo de fila es el diámetro de un disco.
    Round,
    /// Redondo si la silueta se parece a una elipse; si no, recto.
    Auto,
}

/// Una línea recta dibujada en una vista (en celdas): su escalera se ilumina como una pendiente lisa.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Line {
    pub face: Face,
    pub x0: i32,
    pub y0: i32,
    pub x1: i32,
    pub y1: i32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Model {
    pub w: usize,
    pub h: usize,
    pub d: usize,
    views: [Option<View>; 6],
    pub thickness: Thickness,
    /// Fondo máximo de lo automático, centrado en la profundidad.
    pub max_depth: usize,
    pub lines: Vec<Line>,
    pub shapes: Vec<ShapeInst>,
}

fn in_range(v: usize) -> bool {
    (1..=MAX).contains(&v)
}

impl Model {
    /// Un modelo con solo el frente. Su profundidad inicial es el ancho.
    pub fn new(front: View) -> Result<Model, VoxelError> {
        if !in_range(front.w) || !in_range(front.h) {
            return bad(format!("El frente mide de 1 a {MAX} celdas por lado."));
        }
        let d = front.w;
        let (w, h) = (front.w, front.h);
        let mut views: [Option<View>; 6] = Default::default();
        views[0] = Some(front);
        Ok(Model { w, h, d, views, thickness: Thickness::Straight, max_depth: d, lines: vec![], shapes: vec![] })
    }

    pub fn view(&self, f: Face) -> Option<&View> {
        self.views[f.index()].as_ref()
    }

    pub fn is_drawn(&self, f: Face) -> bool {
        self.views[f.index()].is_some()
    }

    pub fn dims(&self) -> (usize, usize, usize) {
        (self.w, self.h, self.d)
    }

    /// Dibuja (o, con `None`, deja automática) una vista. El frente no se puede quitar.
    pub fn set_view(&mut self, f: Face, v: Option<View>) -> Result<(), VoxelError> {
        match v {
            Some(v) => {
                if (v.w, v.h) != f.dims(self.w, self.h, self.d) {
                    return bad("La vista no mide lo que le toca a ese lado.");
                }
                self.views[f.index()] = Some(v);
            }
            None if f == Face::Front => return bad("El frente siempre está dibujado."),
            None => {
                self.views[f.index()] = None;
                self.lines.retain(|l| l.face != f);
            }
        }
        Ok(())
    }

    /// Cambia la profundidad. Las vistas que la usan se recortan o se amplían desde el frente.
    pub fn set_depth(&mut self, d: usize) -> Result<(), VoxelError> {
        if !in_range(d) {
            return bad(format!("La profundidad va de 1 a {MAX} celdas."));
        }
        if d == self.d {
            return Ok(());
        }
        let keep_all = self.max_depth >= self.d;
        let (w, h, old) = (self.w, self.h, self.d);
        for f in [Face::Left, Face::Right, Face::Top, Face::Bottom] {
            let Some(v) = self.views[f.index()].take() else { continue };
            let (nw, nh) = f.dims(w, h, d);
            let mut n = View::new(nw, nh);
            // Cada capa de profundidad z se queda donde estaba, contada desde el frente.
            for z in 0..old.min(d) {
                match f {
                    Face::Left => (0..h).for_each(|y| n.px[y * nw + (d - 1 - z)] = v.px[y * v.w + (old - 1 - z)]),
                    Face::Right => (0..h).for_each(|y| n.px[y * nw + z] = v.px[y * v.w + z]),
                    Face::Top => (0..w).for_each(|x| n.px[(d - 1 - z) * nw + x] = v.px[(old - 1 - z) * v.w + x]),
                    _ => (0..w).for_each(|x| n.px[z * nw + x] = v.px[z * v.w + x]),
                }
            }
            self.views[f.index()] = Some(n);
        }
        self.d = d;
        self.max_depth = if keep_all { d } else { self.max_depth.min(d) };
        self.lines.retain(|l| !matches!(l.face, Face::Left | Face::Right | Face::Top | Face::Bottom));
        self.shapes.retain(|s| s.z < d as i32);
        Ok(())
    }

    pub fn set_max_depth(&mut self, m: usize) {
        self.max_depth = m.clamp(1, self.d);
    }

    /// Una línea recta en la vista `face`. Los extremos tienen que caer dentro.
    pub fn add_line(&mut self, face: Face, a: (i32, i32), b: (i32, i32)) -> Result<(), VoxelError> {
        let (vw, vh) = face.dims(self.w, self.h, self.d);
        let inside = |p: (i32, i32)| p.0 >= 0 && p.1 >= 0 && (p.0 as usize) < vw && (p.1 as usize) < vh;
        if !inside(a) || !inside(b) {
            return bad("La línea tiene que caer dentro de la vista.");
        }
        self.lines.push(Line { face, x0: a.0, y0: a.1, x1: b.0, y1: b.1 });
        Ok(())
    }

    pub fn clear_lines(&mut self) {
        self.lines.clear();
    }

    pub fn add_shape(&mut self, s: ShapeInst) {
        self.shapes.push(s);
    }

    /// Talla el bloque.
    pub fn carve(&self) -> Carved {
        carve::carve(self)
    }

    /// La vista automática de una cara: lo que se ve del bloque desde ahí.
    pub fn auto_view(&self, f: Face) -> View {
        self.carve().silhouette_view(f)
    }

    pub(crate) fn raw_views(&self) -> &[Option<View>; 6] {
        &self.views
    }

    pub(crate) fn from_parts(w: usize, h: usize, d: usize, views: [Option<View>; 6]) -> Result<Model, VoxelError> {
        if !in_range(w) || !in_range(h) || !in_range(d) {
            return bad("El modelo tiene un tamaño que no es válido.");
        }
        for f in Face::ALL {
            if let Some(v) = &views[f.index()] {
                if (v.w, v.h) != f.dims(w, h, d) {
                    return bad("Una vista del archivo no mide lo que le toca.");
                }
            }
        }
        if views[0].is_none() {
            return bad("Al archivo le falta el frente.");
        }
        Ok(Model { w, h, d, views, thickness: Thickness::Straight, max_depth: d, lines: vec![], shapes: vec![] })
    }
}

/// Los píxeles de una línea entre dos celdas (Bresenham), extremos incluidos.
pub fn line_cells(a: (i32, i32), b: (i32, i32)) -> Vec<(i32, i32)> {
    let (mut x, mut y) = a;
    let (dx, dy) = ((b.0 - a.0).abs(), -(b.1 - a.1).abs());
    let (sx, sy) = (if a.0 < b.0 { 1 } else { -1 }, if a.1 < b.1 { 1 } else { -1 });
    let mut err = dx + dy;
    let mut out = vec![(x, y)];
    while (x, y) != b {
        let e2 = 2 * err;
        if e2 >= dy {
            err += dy;
            x += sx;
        }
        if e2 <= dx {
            err += dx;
            y += sy;
        }
        out.push((x, y));
    }
    out
}

#[cfg(test)]
mod tests;
