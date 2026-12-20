//! Tallar: solo quedan las celdas que todas las vistas dibujadas permiten.

use super::{line_cells, Face, Model, Thickness, View};
use crate::lighting::{normalize, Normal};
use crate::model::Rgba;
use std::collections::HashMap;

pub struct Carved {
    pub w: usize,
    pub h: usize,
    pub d: usize,
    occ: Vec<bool>,
    count: usize,
    views: [Option<View>; 6],
    /// De qué forma es cada celda que no sale de las vistas (índice + 1; 0 = de las vistas).
    owner: Vec<u8>,
    shape_colors: Vec<Rgba>,
    /// Normal lisa de las caras de una escalera: (celda, cara).
    slopes: HashMap<(usize, Face), Normal>,
}

impl Carved {
    #[inline]
    pub fn index(&self, x: usize, y: usize, z: usize) -> usize {
        (z * self.h + y) * self.w + x
    }

    #[inline]
    pub fn solid(&self, x: i64, y: i64, z: i64) -> bool {
        x >= 0 && y >= 0 && z >= 0 && (x as usize) < self.w && (y as usize) < self.h && (z as usize) < self.d && self.occ[self.index(x as usize, y as usize, z as usize)]
    }

    pub fn count(&self) -> usize {
        self.count
    }

    pub fn dims(&self) -> (usize, usize, usize) {
        (self.w, self.h, self.d)
    }

    pub fn is_solid_at(&self, x: usize, y: usize, z: usize) -> bool {
        self.occ[self.index(x, y, z)]
    }

    /// La normal con que se ilumina una cara: la suya, o la de la pendiente si está en una línea recta.
    pub fn normal(&self, x: usize, y: usize, z: usize, f: Face) -> Normal {
        self.slopes.get(&(self.index(x, y, z), f)).copied().unwrap_or_else(|| f.normal())
    }

    /// El color de la cara `f` de una celda.
    pub fn face_color(&self, x: usize, y: usize, z: usize, f: Face) -> Rgba {
        let i = self.index(x, y, z);
        match self.owner.get(i) {
            Some(&o) if o != 0 => return self.shape_colors[o as usize - 1],
            _ => {}
        }
        let dims = (self.w, self.h, self.d);
        let pick = |g: Face| self.views[g.index()].as_ref().map(|v| {
            let (c, r) = g.project(dims, x, y, z);
            v.get(c, r)
        });
        let first = |a: Face, b: Face| pick(a).or_else(|| pick(b));
        let depth_share = || {
            // Con frente y atrás dibujados, la primera mitad (la mayor si es impar) es del frente.
            if z >= self.d.div_ceil(2) { first(Face::Back, Face::Front) } else { pick(Face::Front) }
        };
        let c = match f {
            Face::Front => pick(Face::Front),
            Face::Back => first(Face::Back, Face::Front),
            _ => first(f, f.opposite()).or_else(depth_share),
        };
        c.unwrap_or([255, 0, 255, 255])
    }

    /// La vista automática de una cara: lo que se ve del bloque mirando desde ahí.
    pub fn silhouette_view(&self, f: Face) -> View {
        let (vw, vh) = f.dims(self.w, self.h, self.d);
        let mut v = View::new(vw, vh);
        let dims = self.dims();
        // Las celdas más cercanas a quien mira van primero.
        let zs: Vec<usize> = if f == Face::Back { (0..self.d).rev().collect() } else { (0..self.d).collect() };
        let xs: Vec<usize> = if f == Face::Right { (0..self.w).rev().collect() } else { (0..self.w).collect() };
        let ys: Vec<usize> = if f == Face::Bottom { (0..self.h).rev().collect() } else { (0..self.h).collect() };
        for &z in &zs {
            for &y in &ys {
                for &x in &xs {
                    if !self.occ[self.index(x, y, z)] {
                        continue;
                    }
                    let (c, r) = f.project(dims, x, y, z);
                    if v.px[r * vw + c][3] == 0 {
                        v.px[r * vw + c] = self.face_color(x, y, z, f);
                    }
                }
            }
        }
        v
    }
}

/// Qué parte de la silueta cuenta como elipse para que `Auto` sea redondo.
const ROUND_AT: f64 = 0.85;

fn looks_round(front: &View) -> bool {
    let (mut x0, mut y0, mut x1, mut y1) = (front.w, front.h, 0, 0);
    for y in 0..front.h {
        for x in 0..front.w {
            if front.solid(x, y) {
                (x0, y0, x1, y1) = (x0.min(x), y0.min(y), x1.max(x + 1), y1.max(y + 1));
            }
        }
    }
    if x1 <= x0 {
        return false;
    }
    let (cx, cy) = ((x0 + x1) as f64 / 2.0, (y0 + y1) as f64 / 2.0);
    let (a, b) = ((x1 - x0) as f64 / 2.0, (y1 - y0) as f64 / 2.0);
    let (mut both, mut either) = (0usize, 0usize);
    for y in y0..y1 {
        for x in x0..x1 {
            let ell = ((x as f64 + 0.5 - cx) / a).powi(2) + ((y as f64 + 0.5 - cy) / b).powi(2) <= 1.0;
            let s = front.solid(x, y);
            both += (ell && s) as usize;
            either += (ell || s) as usize;
        }
    }
    both as f64 / either as f64 >= ROUND_AT
}

/// Para cada (x, y): el grosor de lo automático, como una lista de intervalos z (inicio, fin) o un disco.
struct Auto {
    /// Por celda (x, y): cuántas celdas de fondo, y el centro del disco.
    round: Vec<Option<(f64, f64)>>, // (semiancho a, centro cx) por celda, para mirar z
    z_lo: usize,
    z_hi: usize,
    b: Vec<f64>,
}

fn auto_mask(m: &Model, front: &View) -> Auto {
    let round = match m.thickness {
        Thickness::Straight => false,
        Thickness::Round => true,
        Thickness::Auto => looks_round(front),
    };
    let depth = m.max_depth.clamp(1, m.d);
    let z_lo = (m.d - depth) / 2;
    let mut a = Auto { round: vec![None; m.w * m.h], z_lo, z_hi: z_lo + depth, b: vec![0.0; m.w * m.h] };
    if !round {
        return a;
    }
    for y in 0..m.h {
        let mut x = 0;
        while x < m.w {
            if !front.solid(x, y) {
                x += 1;
                continue;
            }
            let start = x;
            while x < m.w && front.solid(x, y) {
                x += 1;
            }
            let run = (x - start) as f64;
            let cx = start as f64 + run / 2.0;
            // Un cuarto de celda menos que la mitad: el tramo entero sobrepasa la cuerda real
            // de la esfera y, sin esto, saldría un 8 % más gorda.
            let b = (run.min(depth as f64) / 2.0 - 0.25).max(0.5);
            let semi = (run / 2.0 - 0.25).max(0.5);
            for i in start..x {
                a.round[y * m.w + i] = Some((semi, cx));
                a.b[y * m.w + i] = b;
            }
        }
    }
    a
}

pub fn carve(m: &Model) -> Carved {
    let (w, h, d) = (m.w, m.h, m.d);
    let views = m.raw_views();
    let front = views[0].as_ref().expect("el frente siempre existe");
    let get = |f: Face| views[f.index()].as_ref();
    let (back, left, right, top, bottom) = (get(Face::Back), get(Face::Left), get(Face::Right), get(Face::Top), get(Face::Bottom));
    // Si ninguna vista fija el fondo, lo pone el grosor automático.
    let free_depth = left.is_none() && right.is_none() && top.is_none() && bottom.is_none();
    let auto = auto_mask(m, front);
    let mut occ = vec![false; w * h * d];
    let mut count = 0usize;
    for z in 0..d {
        for y in 0..h {
            for x in 0..w {
                if !front.solid(x, y) || back.is_some_and(|v| !v.solid(w - 1 - x, y)) {
                    continue;
                }
                if left.is_some_and(|v| !v.solid(d - 1 - z, y)) || right.is_some_and(|v| !v.solid(z, y)) {
                    continue;
                }
                if top.is_some_and(|v| !v.solid(x, d - 1 - z)) || bottom.is_some_and(|v| !v.solid(x, z)) {
                    continue;
                }
                if free_depth {
                    if z < auto.z_lo || z >= auto.z_hi {
                        continue;
                    }
                    if let Some((a, cx)) = auto.round[y * w + x] {
                        let b = auto.b[y * w + x];
                        let zc = d as f64 / 2.0;
                        let q = ((x as f64 + 0.5 - cx) / a).powi(2) + ((z as f64 + 0.5 - zc) / b).powi(2);
                        if q > 1.0 + 1e-4 {
                            continue;
                        }
                    }
                }
                occ[(z * h + y) * w + x] = true;
                count += 1;
            }
        }
    }

    // Formas: suman o perforan, en el orden en que se hicieron.
    let mut owner = vec![0u8; if m.shapes.is_empty() { 0 } else { w * h * d }];
    let mut shape_colors = Vec::new();
    if !m.shapes.is_empty() {
        for s in &m.shapes {
            let tag = if s.erase { 0 } else { shape_colors.len() as u8 + 1 };
            if !s.erase {
                shape_colors.push(s.color);
            }
            let (x0, x1) = (s.x.max(0) as usize, ((s.x + s.sx as i32).max(0) as usize).min(w));
            let (y0, y1) = (s.y.max(0) as usize, ((s.y + s.sy as i32).max(0) as usize).min(h));
            let (z0, z1) = (s.z.max(0) as usize, ((s.z + s.sz as i32).max(0) as usize).min(d));
            for z in z0..z1 {
                for y in y0..y1 {
                    for x in x0..x1 {
                        if !s.contains(x as i32, y as i32, z as i32) {
                            continue;
                        }
                        let i = (z * h + y) * w + x;
                        if s.erase {
                            if occ[i] {
                                occ[i] = false;
                                count -= 1;
                            }
                            owner[i] = 0;
                        } else {
                            if !occ[i] {
                                occ[i] = true;
                                count += 1;
                            }
                            owner[i] = tag;
                        }
                    }
                }
            }
        }
        // Una forma que pasa de 255 colores no cabe en `owner`; las demás se ignoran.
    }
    let mut c = Carved { w, h, d, occ, count, views: views.clone(), owner, shape_colors, slopes: HashMap::new() };
    smooth_lines(m, &mut c);
    c
}

/// Convierte la escalera de cada línea en una pendiente: sus caras se iluminan con una sola normal.
fn smooth_lines(m: &Model, c: &mut Carved) {
    let dims = (m.w, m.h, m.d);
    for l in &m.lines {
        // Las dos direcciones del plano de la vista, y cómo pasan de (col, fila) al mundo.
        let world = |col: f64, row: f64| -> [f64; 3] {
            let (w, d) = (m.w as f64, m.d as f64);
            match l.face {
                Face::Front => [col, row, 0.0],
                Face::Back => [w - 1.0 - col, row, 0.0],
                Face::Left => [0.0, row, d - 1.0 - col],
                Face::Right => [0.0, row, col],
                Face::Top => [col, 0.0, d - 1.0 - row],
                Face::Bottom => [col, 0.0, row],
            }
        };
        let (a, b) = (world(l.x0 as f64, l.y0 as f64), world(l.x1 as f64, l.y1 as f64));
        let dir = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        if dir.iter().all(|v| v.abs() < 1e-9) {
            continue;
        }
        // El eje que no cambia en esta vista es el que se extruye.
        let axis = match l.face {
            Face::Front | Face::Back => 2,
            Face::Left | Face::Right => 0,
            Face::Top | Face::Bottom => 1,
        };
        let mut n = [-dir[1], dir[0], 0.0];
        if axis == 0 {
            n = [0.0, -dir[2], dir[1]];
        } else if axis == 1 {
            n = [-dir[2], 0.0, dir[0]];
        }
        let n = normalize([n[0] as f32, n[1] as f32, n[2] as f32]);
        let cells: std::collections::HashSet<(i32, i32)> = line_cells((l.x0, l.y0), (l.x1, l.y1)).into_iter().collect();
        for z in 0..m.d {
            for y in 0..m.h {
                for x in 0..m.w {
                    let i = c.index(x, y, z);
                    if !c.occ[i] {
                        continue;
                    }
                    let (col, row) = l.face.project(dims, x, y, z);
                    if !cells.contains(&(col as i32, row as i32)) {
                        continue;
                    }
                    for f in Face::ALL {
                        let fnorm = f.normal();
                        // Solo las caras del plano de la línea, y solo las que dan al aire.
                        let in_plane = fnorm[axis] == 0.0;
                        let (nx, ny, nz) = (x as i64 + fnorm[0] as i64, y as i64 + fnorm[1] as i64, z as i64 + fnorm[2] as i64);
                        if !in_plane || c.solid(nx, ny, nz) {
                            continue;
                        }
                        let dot = n[0] * fnorm[0] + n[1] * fnorm[1] + n[2] * fnorm[2];
                        if dot.abs() < 1e-6 {
                            continue;
                        }
                        let s = if dot > 0.0 { n } else { [-n[0], -n[1], -n[2]] };
                        c.slopes.insert((i, f), s);
                    }
                }
            }
        }
    }
}
