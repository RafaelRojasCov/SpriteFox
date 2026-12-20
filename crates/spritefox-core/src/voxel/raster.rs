//! Dibujar el bloque: cámara ortográfica, un rayo por píxel (se para en la
//! primera celda, así que no hace falta un z-buffer aparte), luz de sol por
//! caras con `lighting`, contorno y reducción de colores. Sin suavizado.

use super::{Carved, Face};
use crate::lighting::{self, normalize, Shading};
use crate::model::{Image, Rgba};

/// Grados. `scale` son píxeles de salida por celda.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Camera {
    /// Giro alrededor del eje vertical; positivo = se ve más el lado derecho.
    pub yaw: f32,
    /// Subir la cámara; positivo = se ve más la cara de arriba.
    pub pitch: f32,
    /// Girar la imagen sobre sí misma.
    pub roll: f32,
    pub scale: f32,
}

impl Camera {
    pub const FRONT: Camera = Camera { yaw: 0.0, pitch: 0.0, roll: 0.0, scale: 1.0 };
}

/// Una escala que hace que el bloque, girado como sea, quepa en `size` píxeles.
pub fn fit_scale(dims: (usize, usize, usize), size: usize) -> f32 {
    let (w, h, d) = (dims.0 as f32, dims.1 as f32, dims.2 as f32);
    (size as f32 / (w * w + h * h + d * d).sqrt()).max(1e-3)
}

/// De dónde viene la luz: `azimuth` 0 = de frente, positivo hacia la derecha; `elevation` 0 = rasante, 90 = desde arriba.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Sun {
    pub azimuth: f32,
    pub elevation: f32,
}

impl Sun {
    /// El vector hacia la luz, en los ejes del modelo (y hacia abajo, z hacia dentro).
    pub fn to_light(self) -> [f32; 3] {
        let (az, el) = (self.azimuth.to_radians(), self.elevation.to_radians());
        normalize([az.sin() * el.cos(), -el.sin(), -az.cos() * el.cos()])
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Sunlight {
    pub sun: Sun,
    /// 0..1 (en la interfaz, de 0 a 100).
    pub ambient: f32,
    pub intensity: f32,
    pub steps: u8,
    pub dither: bool,
    pub color: [u8; 3],
}

impl Default for Sunlight {
    fn default() -> Self {
        Sunlight { sun: Sun { azimuth: -35.0, elevation: 40.0 }, ambient: 0.5, intensity: 0.7, steps: 0, dither: false, color: [255; 3] }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Outline {
    None,
    Color(Rgba),
    /// El color del píxel vecino por este factor (0..1).
    Darker(f32),
}

#[derive(Clone, Debug)]
pub struct RenderOpts {
    pub width: usize,
    pub height: usize,
    pub camera: Camera,
    /// Sin luz el color sale tal cual.
    pub light: Option<Sunlight>,
    pub outline: Outline,
    /// Marca las celdas que caen en esa celda (columna, fila) de una vista.
    pub highlight: Option<(Face, usize, usize)>,
}

impl RenderOpts {
    pub fn new(width: usize, height: usize, camera: Camera) -> RenderOpts {
        RenderOpts { width, height, camera, light: None, outline: Outline::None, highlight: None }
    }
}

type V3 = [f64; 3];

fn scale(a: V3, k: f64) -> V3 {
    [a[0] * k, a[1] * k, a[2] * k]
}

fn add(a: V3, b: V3) -> V3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

/// (derecha, abajo, adelante) de la cámara.
fn basis(c: &Camera) -> (V3, V3, V3) {
    let (y, p, r) = ((c.yaw as f64).to_radians(), (c.pitch as f64).to_radians(), (c.roll as f64).to_radians());
    // Guiñada: gira derecha y adelante en el plano x-z.
    let right = [y.cos(), 0.0, y.sin()];
    let fwd0 = [-y.sin(), 0.0, y.cos()];
    let down = [0.0, 1.0, 0.0];
    // Cabeceo alrededor de «derecha».
    let fwd = add(scale(fwd0, p.cos()), scale(down, p.sin()));
    let down = add(scale(down, p.cos()), scale(fwd0, -p.sin()));
    // Alabeo alrededor de «adelante».
    let right2 = add(scale(right, r.cos()), scale(down, r.sin()));
    let down2 = add(scale(down, r.cos()), scale(right, -r.sin()));
    (right2, down2, fwd)
}

/// La primera celda que toca el rayo y por qué cara entra.
fn cast(c: &Carved, o: V3, dir: V3) -> Option<(usize, usize, usize, Face)> {
    let size = [c.w as f64, c.h as f64, c.d as f64];
    let (mut t0, mut t1) = (f64::NEG_INFINITY, f64::INFINITY);
    let mut entry = 0usize;
    for a in 0..3 {
        if dir[a].abs() < 1e-12 {
            if o[a] < 0.0 || o[a] >= size[a] {
                return None;
            }
            continue;
        }
        let (ta, tb) = ((0.0 - o[a]) / dir[a], (size[a] - o[a]) / dir[a]);
        let (near, far) = if ta < tb { (ta, tb) } else { (tb, ta) };
        if near > t0 {
            t0 = near;
            entry = a;
        }
        t1 = t1.min(far);
    }
    if t0 > t1 || t1 < 0.0 {
        return None;
    }
    let p = add(o, scale(dir, t0));
    let mut cell = [0i64; 3];
    for a in 0..3 {
        cell[a] = (p[a].floor() as i64).clamp(0, size[a] as i64 - 1);
    }
    // La cara de entrada: si el rayo avanza en +a, entra por el lado bajo.
    let mut hit_axis = entry;
    let mut positive = dir[entry] > 0.0;
    let mut step = [0i64; 3];
    let mut t_max = [f64::INFINITY; 3];
    let mut t_delta = [f64::INFINITY; 3];
    for a in 0..3 {
        if dir[a] > 1e-12 {
            step[a] = 1;
            t_delta[a] = 1.0 / dir[a];
            t_max[a] = (cell[a] as f64 + 1.0 - o[a]) / dir[a];
        } else if dir[a] < -1e-12 {
            step[a] = -1;
            t_delta[a] = -1.0 / dir[a];
            t_max[a] = (cell[a] as f64 - o[a]) / dir[a];
        }
    }
    if t0 < 0.0 {
        // Empieza dentro: sin cara de entrada real; basta con la contraria al avance.
        hit_axis = 2;
        positive = dir[2] > 0.0;
    }
    loop {
        if c.solid(cell[0], cell[1], cell[2]) {
            let face = match (hit_axis, positive) {
                (0, true) => Face::Left,
                (0, false) => Face::Right,
                (1, true) => Face::Top,
                (1, false) => Face::Bottom,
                (_, true) => Face::Front,
                (_, false) => Face::Back,
            };
            return Some((cell[0] as usize, cell[1] as usize, cell[2] as usize, face));
        }
        let a = if t_max[0] <= t_max[1] && t_max[0] <= t_max[2] { 0 } else if t_max[1] <= t_max[2] { 1 } else { 2 };
        if step[a] == 0 {
            return None;
        }
        cell[a] += step[a];
        if cell[a] < 0 || cell[a] >= size[a] as i64 {
            return None;
        }
        t_max[a] += t_delta[a];
        hit_axis = a;
        positive = step[a] > 0;
    }
}

fn mix(c: Rgba, with: Rgba, k: f32) -> Rgba {
    let m = |a: u8, b: u8| (a as f32 + (b as f32 - a as f32) * k).round().clamp(0.0, 255.0) as u8;
    [m(c[0], with[0]), m(c[1], with[1]), m(c[2], with[2]), c[3]]
}

/// La imagen del bloque. RGBA, `width`×`height`, sin suavizar.
pub fn render(c: &Carved, o: &RenderOpts) -> Image {
    let mut img = Image::new(o.width as u32, o.height as u32);
    let (right, down, fwd) = basis(&o.camera);
    let center = [c.w as f64 / 2.0, c.h as f64 / 2.0, c.d as f64 / 2.0];
    let reach = ((c.w * c.w + c.h * c.h + c.d * c.d) as f64).sqrt();
    let s = (o.camera.scale as f64).max(1e-6);
    let light = o.light.map(|l| (l, l.sun.to_light(), Shading { ambient: l.ambient, steps: l.steps, dither: l.dither }));
    let dims = c.dims();
    for py in 0..o.height {
        for px in 0..o.width {
            let u = (px as f64 + 0.5 - o.width as f64 / 2.0) / s;
            let v = (py as f64 + 0.5 - o.height as f64 / 2.0) / s;
            let origin = add(add(center, add(scale(right, u), scale(down, v))), scale(fwd, -reach));
            let Some((x, y, z, face)) = cast(c, origin, fwd) else { continue };
            let mut col = c.face_color(x, y, z, face);
            if let Some((l, to_light, shading)) = &light {
                let amount = lighting::directional(*to_light, c.normal(x, y, z, face), l.intensity);
                col = lighting::shade(col, amount, l.color, shading, px as i32, py as i32);
            }
            if let Some((f, hc, hr)) = o.highlight {
                if f.project(dims, x, y, z) == (hc, hr) {
                    col = mix(col, [255, 255, 255, 255], 0.6);
                }
            }
            let i = (py * o.width + px) * 4;
            img.data[i..i + 4].copy_from_slice(&col);
        }
    }
    apply_outline(&mut img, o.outline);
    img
}

/// `n` imágenes girando una vuelta entera a partir de la cámara dada.
pub fn render_turns(c: &Carved, o: &RenderOpts, n: usize) -> Vec<Image> {
    (0..n)
        .map(|i| {
            let mut oi = o.clone();
            oi.camera.yaw = o.camera.yaw + 360.0 * i as f32 / n as f32;
            render(c, &oi)
        })
        .collect()
}

/// Contorno de 1 px por fuera. Un píxel vacío con un vecino (arriba, izquierda, derecha, abajo) lleno.
fn apply_outline(img: &mut Image, outline: Outline) {
    if outline == Outline::None {
        return;
    }
    let (w, h) = (img.width as i64, img.height as i64);
    let src = img.data.clone();
    let at = |x: i64, y: i64| -> Option<Rgba> {
        if x < 0 || y < 0 || x >= w || y >= h {
            return None;
        }
        let i = ((y * w + x) * 4) as usize;
        (src[i + 3] > 0).then(|| [src[i], src[i + 1], src[i + 2], src[i + 3]])
    };
    for y in 0..h {
        for x in 0..w {
            if at(x, y).is_some() {
                continue;
            }
            let near = [(0, -1), (-1, 0), (1, 0), (0, 1)].iter().find_map(|(dx, dy)| at(x + dx, y + dy));
            if let Some(n) = near {
                let col = match outline {
                    Outline::Color(c) => c,
                    Outline::Darker(k) => [(n[0] as f32 * k) as u8, (n[1] as f32 * k) as u8, (n[2] as f32 * k) as u8, 255],
                    Outline::None => unreachable!(),
                };
                let i = ((y * w + x) * 4) as usize;
                img.data[i..i + 4].copy_from_slice(&col);
            }
        }
    }
}

fn dist2(a: Rgba, b: Rgba) -> i64 {
    (0..3).map(|i| (a[i] as i64 - b[i] as i64).pow(2)).sum()
}

/// Cada píxel visible pasa al color más cercano de la paleta (el primero si empatan).
pub fn reduce_to_palette(img: &mut Image, palette: &[Rgba]) {
    if palette.is_empty() {
        return;
    }
    for px in img.data.chunks_exact_mut(4) {
        if px[3] == 0 {
            continue;
        }
        let c = [px[0], px[1], px[2], px[3]];
        let best = palette.iter().min_by_key(|p| dist2(c, **p)).unwrap();
        px[..3].copy_from_slice(&best[..3]);
    }
}

/// Reduce a `n` colores (corte por la mediana) y devuelve la paleta que usó.
pub fn reduce_colors(img: &mut Image, n: usize) -> Vec<Rgba> {
    let mut counts = std::collections::BTreeMap::new();
    for px in img.data.chunks_exact(4).filter(|p| p[3] > 0) {
        *counts.entry([px[0], px[1], px[2]]).or_insert(0usize) += 1;
    }
    let mut boxes: Vec<Vec<([u8; 3], usize)>> = vec![counts.into_iter().collect()];
    let n = n.max(1);
    while boxes.len() < n {
        // La caja con más rango de color (y con más de un color) se parte.
        let range = |b: &Vec<([u8; 3], usize)>| -> (u8, usize) {
            (0..3)
                .map(|ch| {
                    let (lo, hi) = b.iter().fold((255u8, 0u8), |(lo, hi), (c, _)| (lo.min(c[ch]), hi.max(c[ch])));
                    (hi - lo, ch)
                })
                .max_by_key(|r| r.0)
                .unwrap_or((0, 0))
        };
        let Some(i) = (0..boxes.len()).filter(|&i| boxes[i].len() > 1).max_by_key(|&i| range(&boxes[i]).0) else { break };
        let mut b = boxes.swap_remove(i);
        let ch = range(&b).1;
        b.sort_by_key(|(c, _)| (c[ch], c[(ch + 1) % 3], c[(ch + 2) % 3]));
        let total: usize = b.iter().map(|x| x.1).sum();
        let (mut acc, mut cut) = (0, 1);
        for (j, (_, k)) in b.iter().enumerate() {
            acc += k;
            if acc * 2 >= total {
                cut = (j + 1).clamp(1, b.len() - 1);
                break;
            }
        }
        let rest = b.split_off(cut);
        boxes.push(b);
        boxes.push(rest);
    }
    let mut palette: Vec<Rgba> = boxes
        .iter()
        .map(|b| {
            let total: usize = b.iter().map(|x| x.1).sum::<usize>().max(1);
            let avg = |ch: usize| (b.iter().map(|(c, k)| c[ch] as usize * k).sum::<usize>() as f64 / total as f64).round() as u8;
            [avg(0), avg(1), avg(2), 255]
        })
        .collect();
    palette.sort();
    palette.dedup();
    reduce_to_palette(img, &palette);
    palette
}
