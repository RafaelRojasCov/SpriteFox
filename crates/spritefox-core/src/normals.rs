//! Mapas de normales: generarlos a partir del dibujo y transformarlos. Solo
//! cuentas sobre imágenes; las capas y el historial viven en `normal_layers`.
//!
//! Un mapa es una imagen cuyos píxeles son normales codificadas (ver
//! `lighting`): donde el dibujo es transparente no hay normal.

use crate::lighting::{decode, encode, normalize, Normal, FLAT};
use crate::model::{Image, Rgba};
use serde::{Deserialize, Serialize};

/// Ajustes de partida para `Params`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Preset {
    Organic,
    Hard,
    Stone,
    Architecture,
    BeveledFlat,
}

impl Preset {
    pub const ALL: [Preset; 5] = [Preset::Organic, Preset::Hard, Preset::Stone, Preset::Architecture, Preset::BeveledFlat];

    pub fn name(self) -> &'static str {
        match self {
            Preset::Organic => "Orgánico",
            Preset::Hard => "Duro o mecánico",
            Preset::Stone => "Piedra",
            Preset::Architecture => "Arquitectura",
            Preset::BeveledFlat => "Plano con bisel",
        }
    }

    pub fn params(self) -> Params {
        let base = Params::default();
        match self {
            Preset::Organic => base,
            Preset::Hard => Params { shape: 0.9, detail: 0.1, edge: 2, facets: 8, join: true, ..base },
            Preset::Stone => Params { shape: 0.6, detail: 0.9, edge: 3, ..base },
            Preset::Architecture => Params { shape: 1.0, detail: 0.1, edge: 2, facets: 4, join: true, ..base },
            Preset::BeveledFlat => Params { shape: 1.0, detail: 0.0, edge: 1, ..base },
        }
    }
}

/// Cómo se genera. `shape` y `detail` van de 0 a 2.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Params {
    /// Fuerza del volumen que sale de la distancia al borde.
    pub shape: f32,
    /// Fuerza del relieve que sale de la luminosidad del dibujo.
    pub detail: f32,
    /// Ancho del borde en píxeles: lo que tarda en subir hasta la meseta.
    pub edge: u32,
    /// Direcciones en que se agrupan las inclinaciones; 0 = sin agrupar.
    pub facets: u32,
    /// Los píxeles de línea oscura toman la normal de su vecino interior.
    pub join: bool,
    pub invert_x: bool,
    pub invert_y: bool,
}

impl Default for Params {
    fn default() -> Self {
        Params { shape: 1.0, detail: 0.3, edge: 4, facets: 0, join: false, invert_x: false, invert_y: false }
    }
}

/// Por debajo de esta luminosidad (0..1) un píxel cuenta como línea oscura.
const DARK: f32 = 0.22;

fn luminance(c: Rgba) -> f32 {
    (0.299 * c[0] as f32 + 0.587 * c[1] as f32 + 0.114 * c[2] as f32) / 255.0
}

/// Distancia de cada píxel opaco al píxel transparente más cercano (1 junto al
/// borde). Lo de fuera del lienzo cuenta como transparente.
fn edge_distance(img: &Image) -> Vec<f32> {
    let (w, h) = (img.width as i32, img.height as i32);
    let at = |d: &[f32], x: i32, y: i32| if x < 0 || y < 0 || x >= w || y >= h { 0.0 } else { d[(y * w + x) as usize] };
    let mut d: Vec<f32> = img.data.chunks_exact(4).map(|p| if p[3] > 0 { f32::MAX / 4.0 } else { 0.0 }).collect();
    const DIAG: f32 = std::f32::consts::SQRT_2;
    for y in 0..h {
        for x in 0..w {
            let i = (y * w + x) as usize;
            if d[i] == 0.0 {
                continue;
            }
            let v = [at(&d, x - 1, y) + 1.0, at(&d, x, y - 1) + 1.0, at(&d, x - 1, y - 1) + DIAG, at(&d, x + 1, y - 1) + DIAG];
            d[i] = v.into_iter().fold(d[i], f32::min);
        }
    }
    for y in (0..h).rev() {
        for x in (0..w).rev() {
            let i = (y * w + x) as usize;
            if d[i] == 0.0 {
                continue;
            }
            let v = [at(&d, x + 1, y) + 1.0, at(&d, x, y + 1) + 1.0, at(&d, x + 1, y + 1) + DIAG, at(&d, x - 1, y + 1) + DIAG];
            d[i] = v.into_iter().fold(d[i], f32::min);
        }
    }
    d
}

/// La normal de cada píxel opaco de `img`, como imagen del mismo tamaño.
pub fn generate(img: &Image, p: &Params) -> Image {
    let (w, h) = (img.width as i32, img.height as i32);
    let dist = edge_distance(img);
    let edge = p.edge.max(1) as f32;
    let opaque = |x: i32, y: i32| x >= 0 && y >= 0 && x < w && y < h && img.data[((y * w + x) * 4 + 3) as usize] > 0;
    let dark = |x: i32, y: i32| {
        let i = ((y * w + x) * 4) as usize;
        p.join && luminance([img.data[i], img.data[i + 1], img.data[i + 2], 255]) < DARK
    };
    // Alturas: el borde sube como un cuarto de círculo hasta `edge` y de ahí es meseta.
    let mut height = vec![0.0f32; (w * h) as usize];
    for y in 0..h {
        for x in 0..w {
            if !opaque(x, y) {
                continue;
            }
            let i = (y * w + x) as usize;
            let t = (dist[i].min(edge + 1.0) / (edge + 1.0)).clamp(0.0, 1.0);
            let shape = (1.0 - (1.0 - t) * (1.0 - t)).sqrt() * (edge + 1.0) * p.shape;
            // Las líneas oscuras no aportan relieve propio: lo toman del vecino.
            let lum = if dark(x, y) { 0.5 } else { luminance([img.data[i * 4], img.data[i * 4 + 1], img.data[i * 4 + 2], 255]) };
            height[i] = shape + lum * p.detail * 4.0;
        }
    }
    let hv = |x: i32, y: i32| if opaque(x, y) { height[(y * w + x) as usize] } else { 0.0 };
    let mut out = Image::new(img.width, img.height);
    let mut tilt = vec![FLAT; (w * h) as usize];
    for y in 0..h {
        for x in 0..w {
            if !opaque(x, y) {
                continue;
            }
            let (gx, gy) = ((hv(x + 1, y) - hv(x - 1, y)) * 0.5, (hv(x, y + 1) - hv(x, y - 1)) * 0.5);
            tilt[(y * w + x) as usize] = facet(normalize([-gx, gy, 1.0]), p.facets);
        }
    }
    if p.join {
        let before = tilt.clone();
        for y in 0..h {
            for x in 0..w {
                if !opaque(x, y) || !dark(x, y) {
                    continue;
                }
                // El vecino claro más adentro.
                let mut best: Option<(f32, usize)> = None;
                for (dx, dy) in [(0, -1), (-1, 0), (1, 0), (0, 1), (-1, -1), (1, -1), (-1, 1), (1, 1)] {
                    let (nx, ny) = (x + dx, y + dy);
                    if opaque(nx, ny) && !dark(nx, ny) {
                        let j = (ny * w + nx) as usize;
                        if best.is_none_or(|(d, _)| dist[j] > d) {
                            best = Some((dist[j], j));
                        }
                    }
                }
                if let Some((_, j)) = best {
                    tilt[(y * w + x) as usize] = before[j];
                }
            }
        }
    }
    for y in 0..h {
        for x in 0..w {
            if opaque(x, y) {
                let mut n = tilt[(y * w + x) as usize];
                if p.invert_x {
                    n[0] = -n[0];
                }
                if p.invert_y {
                    n[1] = -n[1];
                }
                out.set(x, y, encode(n));
            }
        }
    }
    out
}

/// Agrupa la dirección de la inclinación en `n` sectores; la inclinación se mantiene.
fn facet(n: Normal, n_dirs: u32) -> Normal {
    if n_dirs < 2 {
        return n;
    }
    let tilt = (n[0] * n[0] + n[1] * n[1]).sqrt();
    if tilt < 1e-6 {
        return n;
    }
    let step = std::f32::consts::TAU / n_dirs as f32;
    let a = (n[1].atan2(n[0]) / step).round() * step;
    normalize([a.cos() * tilt, a.sin() * tilt, n[2]])
}

/* ───────────── Transformaciones de los vectores ───────────── */

/// Cambia el signo de un eje en los bytes: es su propia inversa, así que
/// voltear dos veces deja el mapa idéntico.
fn flip_byte(b: u8) -> u8 {
    255 - b
}

fn each_opaque(img: &mut Image, mut f: impl FnMut(&mut [u8])) {
    for p in img.data.chunks_exact_mut(4).filter(|p| p[3] > 0) {
        f(p);
    }
}

/// Tras voltear el dibujo en horizontal: X cambia de signo.
pub fn mirror_x(img: &mut Image) {
    each_opaque(img, |p| p[0] = flip_byte(p[0]));
}

/// Tras voltear el dibujo en vertical: Y cambia de signo.
pub fn mirror_y(img: &mut Image) {
    each_opaque(img, |p| p[1] = flip_byte(p[1]));
}

/// Tras girar el dibujo `quarter` cuartos de vuelta en sentido horario.
pub fn turn(img: &mut Image, quarter: u8) {
    each_opaque(img, |p| {
        let (x, y) = (p[0], p[1]);
        // En horario, lo que miraba a la derecha mira abajo (Y hacia arriba).
        (p[0], p[1]) = match quarter % 4 {
            1 => (y, flip_byte(x)),
            2 => (flip_byte(x), flip_byte(y)),
            3 => (flip_byte(y), x),
            _ => (x, y),
        };
    });
}

/// Pasa el mapa de OpenGL a DirectX o al revés: Y cambia de signo.
pub fn invert_y(img: &mut Image) {
    mirror_y(img);
}

/// La normal de un píxel, si hay.
pub fn at(img: &Image, x: i32, y: i32) -> Option<Normal> {
    img.get(x, y).and_then(decode)
}

/// Suaviza `img` en los píxeles de `centers` (discos de `radius`): cada uno
/// pasa a la media renormalizada de sus vecinos opacos de 3×3. Devuelve
/// si algo cambió.
pub fn smooth(img: &mut Image, centers: &[(i32, i32)], radius: i32, strength: f32, keep: &dyn Fn(i32, i32) -> bool) -> bool {
    let src = img.clone();
    let mut touched = std::collections::HashSet::new();
    for &(cx, cy) in centers {
        for dy in -radius..=radius {
            for dx in -radius..=radius {
                if dx * dx + dy * dy <= radius * radius + radius {
                    touched.insert((cx + dx, cy + dy));
                }
            }
        }
    }
    let mut changed = false;
    for (x, y) in touched {
        let Some(own) = at(&src, x, y).filter(|_| keep(x, y)) else { continue };
        let mut sum = [0.0f32; 3];
        for dy in -1..=1 {
            for dx in -1..=1 {
                if let Some(n) = at(&src, x + dx, y + dy) {
                    (0..3).for_each(|i| sum[i] += n[i]);
                }
            }
        }
        let avg = normalize(sum);
        let t = strength.clamp(0.0, 1.0);
        let n = normalize([0, 1, 2].map(|i| own[i] * (1.0 - t) + avg[i] * t));
        let c = encode(n);
        if img.get(x, y) != Some(c) {
            img.set(x, y, c);
            changed = true;
        }
    }
    changed
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lighting::decode;

    fn disc(r: i32) -> Image {
        let s = (r * 2 + 3) as u32;
        let c = r + 1;
        Image::from_fn_rgba(s, s, |x, y| if (x - c).pow(2) + (y - c).pow(2) <= r * r { [180, 120, 90, 255] } else { [0; 4] })
    }

    #[test]
    fn a_flat_disc_faces_outward_at_the_rim_and_forward_in_the_middle() {
        let img = disc(9);
        let n = generate(&img, &Params { detail: 0.0, ..Params::default() });
        let c = 10;
        let at = |x, y| decode(n.get(x, y).unwrap()).unwrap();
        assert!(at(c - 9, c)[0] < -0.5, "izquierda {:?}", at(c - 9, c));
        assert!(at(c + 9, c)[0] > 0.5);
        assert!(at(c, c - 9)[1] > 0.5, "arriba mira hacia +Y");
        assert!(at(c, c + 9)[1] < -0.5);
        let mid = at(c, c);
        assert!(mid[2] > 0.98, "centro {mid:?}");
    }

    #[test]
    fn every_normal_has_length_one_and_none_sits_on_transparency() {
        let img = disc(7);
        for preset in Preset::ALL {
            let n = generate(&img, &preset.params());
            for (i, (a, b)) in img.data.chunks_exact(4).zip(n.data.chunks_exact(4)).enumerate() {
                if a[3] == 0 {
                    assert_eq!(b[3], 0, "{preset:?} píxel {i}");
                } else {
                    let v = decode([b[0], b[1], b[2], b[3]]).unwrap();
                    let len = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
                    assert!((len - 1.0).abs() < 0.01 && v[2] > 0.0, "{preset:?} {v:?}");
                }
            }
        }
    }

    #[test]
    fn facets_and_inversions_work() {
        let img = disc(8);
        let a = generate(&img, &Params { facets: 4, detail: 0.0, ..Params::default() });
        let n = decode(a.get(4, 10).unwrap()).unwrap();
        assert!(n[1].abs() < 0.05, "con 4 facetas, el lado izquierdo mira justo a la izquierda: {n:?}");
        let b = generate(&img, &Params { invert_x: true, ..Params::default() });
        let c = generate(&img, &Params::default());
        assert!(decode(b.get(3, 9).unwrap()).unwrap()[0] > 0.0 && decode(c.get(3, 9).unwrap()).unwrap()[0] < 0.0);
    }

    #[test]
    fn dark_outline_takes_the_inner_neighbour() {
        let mut img = disc(8);
        for y in 0..img.height as i32 {
            for x in 0..img.width as i32 {
                let c = img.get(x, y).unwrap();
                if c[3] > 0 && ((x - 9).pow(2) + (y - 9).pow(2)) > 49 {
                    img.set(x, y, [10, 10, 10, 255]);
                }
            }
        }
        let n = generate(&img, &Params { join: true, ..Params::default() });
        let rim = decode(n.get(1, 9).unwrap()).unwrap();
        assert!(rim[0] < 0.0);
    }

    #[test]
    fn mirrors_and_turns_are_exact_and_signed() {
        let right = encode([0.8, 0.1, 0.6]);
        let mut m = Image::from_fn_rgba(1, 1, |_, _| right);
        mirror_x(&mut m);
        assert!(decode(m.get(0, 0).unwrap()).unwrap()[0] < 0.0);
        mirror_x(&mut m);
        assert_eq!(m.get(0, 0), Some(right));
        // Girar a la derecha: lo que miraba a la derecha mira hacia abajo.
        let mut t = Image::from_fn_rgba(1, 1, |_, _| encode([1.0, 0.0, 0.01]));
        turn(&mut t, 1);
        assert!(decode(t.get(0, 0).unwrap()).unwrap()[1] < -0.9);
        let orig = Image::from_fn_rgba(1, 1, |_, _| right);
        let mut four = orig.clone();
        for _ in 0..4 {
            turn(&mut four, 1);
        }
        assert_eq!(four, orig);
    }

    #[test]
    fn smoothing_evens_out_neighbours() {
        let mut m = Image::from_fn_rgba(5, 1, |x, _| encode([if x < 2 { -0.9 } else { 0.9 }, 0.0, 0.4]));
        assert!(smooth(&mut m, &[(2, 0)], 0, 1.0, &|_, _| true));
        let mid = decode(m.get(2, 0).unwrap()).unwrap();
        assert!(mid[0].abs() < 0.9);
    }
}
