//! Girar pixel art sin perder calidad: función pura `rotate` con cuatro
//! métodos y una limpieza opcional. Nunca inventa colores: todo píxel de la
//! salida es una copia de uno de la entrada (o transparente).
//!
//! Convención: el pivote está en coordenadas de esquina (el centro del píxel
//! (x, y) es (x + 0.5, y + 0.5)); el ángulo es en grados, en sentido horario.
//! La salida mide lo mismo que la entrada; lo que se sale, se pierde.

use crate::model::{Image, Rgba};
use crate::rotsprite::{enlarge, Big, BUDGET};
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::cell::OnceCell;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Method {
    /// El píxel más cercano: rápido, con dientes.
    Nearest,
    /// Ampliar con Scale2x y tomar de ahí (el que ya trae la transformación).
    Rotsprite,
    /// Tres cizallas con desplazamientos enteros: conserva cada píxel y el tramado.
    Shear,
    /// Gana el color con más área dentro de cada píxel; nunca mezcla.
    Dominant,
    /// «Líneas limpias»: lee la vecindad de cada píxel, reconoce bordes de
    /// pendiente 1:1, 2:1 y 1:2 y toma siempre el color de su lado.
    Edges,
}

pub const METHODS: [Method; 5] = [Method::Nearest, Method::Rotsprite, Method::Shear, Method::Dominant, Method::Edges];

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Cleanup {
    /// Quitar los píxeles que quedan sueltos.
    #[serde(default)]
    pub strays: bool,
    /// Unir los contornos de 1 px que el giro cortó.
    #[serde(default)]
    pub joins: bool,
}

/// El giro es de 90°, 180° o 270° (con holgura para los decimales): cuántos cuartos.
pub fn quarter(angle: f32) -> Option<u8> {
    let q = angle / 90.0;
    ((q - q.round()).abs() < 1e-4).then(|| (q.round() as i64).rem_euclid(4) as u8)
}

fn sin_cos(q: u8) -> (f32, f32) {
    [(0.0, 1.0), (1.0, 0.0), (0.0, -1.0), (-1.0, 0.0)][q as usize]
}

fn snap(p: (f32, f32)) -> (f32, f32) {
    ((p.0 * 2.0).round() / 2.0, (p.1 * 2.0).round() / 2.0)
}

/// Gira `img` `angle`° alrededor de `pivot`.
pub fn rotate(img: &Image, angle: f32, pivot: (f32, f32), method: Method, cleanup: Cleanup) -> Image {
    Prepared::new(img).rotate(angle, pivot, method, cleanup)
}

/// Una imagen lista para girarla varias veces: la ampliación se hace una sola vez.
pub struct Prepared<'a> {
    img: Cow<'a, Image>,
    big: OnceCell<Option<Big>>,
}

impl<'a> Prepared<'a> {
    pub fn new(img: &'a Image) -> Self {
        Prepared { img: Cow::Borrowed(img), big: OnceCell::new() }
    }

    /// La imagen sin girar.
    pub fn image(&self) -> &Image {
        &self.img
    }

    /// Igual, pero dueña de la imagen (para guardarla entre giros).
    pub fn owned(img: Image) -> Prepared<'static> {
        Prepared { img: Cow::Owned(img), big: OnceCell::new() }
    }

    fn big(&self) -> Option<&Big> {
        self.big.get_or_init(|| enlarge(&self.img, BUDGET)).as_ref()
    }

    pub fn rotate(&self, angle: f32, pivot: (f32, f32), method: Method, cleanup: Cleanup) -> Image {
        let img: &Image = &self.img;
        if let Some(q) = quarter(angle) {
            // Exacto con cualquier método: ni se mezcla ni se limpia.
            return nearest(img, sin_cos(q), snap(pivot));
        }
        let a = angle.rem_euclid(360.0);
        let (s, c) = a.to_radians().sin_cos();
        let mut out = match (method, matches!(method, Method::Rotsprite | Method::Dominant).then(|| self.big()).flatten()) {
            (Method::Rotsprite, Some(big)) => sample_big(img, big, (s, c), pivot, 1),
            (Method::Dominant, Some(big)) => sample_big(img, big, (s, c), pivot, 4),
            (Method::Shear, _) => shear(img, a, pivot),
            (Method::Edges, _) => edges(img, (s, c), pivot),
            _ => nearest(img, (s, c), pivot),
        };
        if cleanup.strays {
            remove_strays(&mut out);
        }
        if cleanup.joins {
            join_outlines(&mut out);
        }
        out
    }
}

/// Dónde cae en la imagen de origen el punto (x, y) del destino.
fn source_of(x: f32, y: f32, (s, c): (f32, f32), (px, py): (f32, f32)) -> (f32, f32) {
    let (dx, dy) = (x - px, y - py);
    (px + dx * c + dy * s, py - dx * s + dy * c)
}

/// El color del píxel (x, y) para decidir bordes: lo transparente es uno solo; fuera, transparente.
fn key(img: &Image, x: i32, y: i32) -> Rgba {
    img.get(x, y).filter(|p| p[3] != 0).unwrap_or([0; 4])
}

/// Qué color hay en el punto (sx, sy) de la imagen, según los bordes que se
/// leen en la vecindad. Dentro de un píxel mira hacia qué esquina cae la
/// muestra (`u`, `v`: distancia al centro, de 0 a 0.5) y con sus vecinos:
/// `h` el de ese lado en horizontal, `w` en vertical y `d` en diagonal.
/// - 1:1: si `h` y `w` son iguales y sus opuestos distintos, la esquina es de `h`
///   cuando la muestra pasa de la diagonal.
/// - 2:1 y 1:2: si dos píxeles seguidos del mismo color tienen debajo (o al
///   lado) otro color que sigue más allá, el borde corre en pendiente suave y
///   la muestra cambia de color al cruzar esa recta.
fn edge_color(img: &Image, sx: f32, sy: f32) -> Rgba {
    let (px, py) = (sx.floor() as i32, sy.floor() as i32);
    let (u, v) = (sx - px as f32 - 0.5, sy - py as f32 - 0.5);
    let (su, sv) = (if u < 0.0 { -1 } else { 1 }, if v < 0.0 { -1 } else { 1 });
    let (au, av) = (u.abs(), v.abs());
    let at = |dx: i32, dy: i32| key(img, px + dx * su, py + dy * sv);
    let (p, h, w, d) = (at(0, 0), at(1, 0), at(0, 1), at(1, 1));
    if h == w && h != p && at(-1, 0) != h && at(0, -1) != w {
        if au + av > 0.5 {
            return h;
        }
    } else if w == d && w != p && h == p && at(2, 0) == w && at(2, 1) == w {
        // Borde suave en horizontal: sube hacia el lado de `h`.
        if 0.5 + av > 1.0 - (0.5 + au) / 2.0 {
            return w;
        }
    } else if h == d && h != p && w == p && at(0, 2) == h && at(1, 2) == h && 0.5 + au > 1.0 - (0.5 + av) / 2.0 {
        return h;
    }
    p
}


fn edges(img: &Image, sc: (f32, f32), pivot: (f32, f32)) -> Image {
    // 4×4 muestras, y cuenta como opaco con algo menos de la mitad: los datos
    // (ver las pruebas) mantienen enteras las líneas sin engordar los bordes.
    let (n, thr) = (4, 7);
    let mut out = Image::new(img.width, img.height);
    let mut votes: Vec<(Rgba, u32)> = Vec::new();
    for y in 0..img.height as i32 {
        for x in 0..img.width as i32 {
            votes.clear();
            let mut opaque = 0;
            let mut mid = [0; 4];
            for j in 0..n {
                for i in 0..n {
                    let (sx, sy) = source_of(x as f32 + (i as f32 + 0.5) / n as f32, y as f32 + (j as f32 + 0.5) / n as f32, sc, pivot);
                    let c = edge_color(img, sx, sy);
                    if i == n / 2 && j == n / 2 { mid = c; }
                    if c[3] == 0 { continue }
                    opaque += 1;
                    match votes.iter_mut().find(|v| v.0 == c) { Some(v) => v.1 += 1, None => votes.push((c, 1)) }
                }
            }
            if opaque < thr { continue }
            let best = votes.iter().map(|v| v.1).max().unwrap();
            let win = if votes.iter().any(|v| v.0 == mid && v.1 == best) { mid } else { votes.iter().find(|v| v.1 == best).unwrap().0 };
            out.set(x, y, win);
        }
    }
    out
}

fn nearest(img: &Image, sc: (f32, f32), pivot: (f32, f32)) -> Image {
    let mut out = Image::new(img.width, img.height);
    for y in 0..img.height as i32 {
        for x in 0..img.width as i32 {
            let (sx, sy) = source_of(x as f32 + 0.5, y as f32 + 0.5, sc, pivot);
            if let Some(p) = img.get(sx.floor() as i32, sy.floor() as i32) {
                out.set(x, y, p);
            }
        }
    }
    out
}

/// Toma los colores de la imagen ampliada, con `n`×`n` muestras por píxel. Con
/// una sola es RotSprite; con varias, gana el color de más área.
fn sample_big(img: &Image, big: &Big, sc: (f32, f32), pivot: (f32, f32), n: u32) -> Image {
    let mut out = Image::new(img.width, img.height);
    let scale = (big.w / img.width) as f32;
    let (bw, bh) = (big.w as i32, big.h as i32);
    let at = |x: f32, y: f32| -> Rgba {
        let (sx, sy) = source_of(x, y, sc, pivot);
        let (bx, by) = ((sx * scale).floor() as i32, (sy * scale).floor() as i32);
        if bx < 0 || by < 0 || bx >= bw || by >= bh { [0; 4] } else { big.get(bx as u32, by as u32) }
    };
    let total = (n * n) as usize;
    let mut votes: Vec<(Rgba, u32)> = Vec::with_capacity(total);
    for y in 0..img.height as i32 {
        for x in 0..img.width as i32 {
            if n == 1 {
                out.set(x, y, at(x as f32 + 0.5, y as f32 + 0.5));
                continue;
            }
            votes.clear();
            let mut opaque = 0;
            let mut middle = [0; 4];
            for j in 0..n {
                for i in 0..n {
                    let p = at(x as f32 + (i as f32 + 0.5) / n as f32, y as f32 + (j as f32 + 0.5) / n as f32);
                    if i == n / 2 && j == n / 2 {
                        middle = p;
                    }
                    if p[3] == 0 {
                        continue;
                    }
                    opaque += 1;
                    match votes.iter_mut().find(|v| v.0 == p) {
                        Some(v) => v.1 += 1,
                        None => votes.push((p, 1)),
                    }
                }
            }
            // Una línea de 1 px casi nunca llena medio píxel: basta con algo menos de la mitad.
            if opaque * 16 < total as u32 * 9 {
                continue;
            }
            let best = votes.iter().map(|v| v.1).max().unwrap();
            let winner = if votes.iter().any(|v| v.0 == middle && v.1 == best) { middle } else { votes.iter().find(|v| v.1 == best).unwrap().0 };
            out.set(x, y, winner);
        }
    }
    out
}

/// Tres cizallas enteras (x, y, x). Cada píxel opaco se mueve sin cambiar; el
/// giro de más de 45° empieza por un giro exacto de 90°.
fn shear(img: &Image, angle: f32, pivot: (f32, f32)) -> Image {
    let pivot = snap(pivot);
    let q = ((angle / 90.0).round() as i64).rem_euclid(4) as u8;
    let resid = (angle - (angle / 90.0).round() * 90.0).to_radians();
    let (t, s) = ((resid / 2.0).tan(), resid.sin());
    let (qs, qc) = sin_cos(q);
    let (w, h) = (img.width as usize, img.height as usize);
    let mut px: Vec<(i32, i32, Rgba)> = Vec::new();
    for y in 0..h {
        for x in 0..w {
            let p = img.get(x as i32, y as i32).unwrap();
            if p[3] == 0 {
                continue;
            }
            // Giro exacto de los cuartos, sobre el centro del píxel.
            let (cx, cy) = (x as f32 + 0.5 - pivot.0, y as f32 + 0.5 - pivot.1);
            let (rx, ry) = (cx * qc - cy * qs, cx * qs + cy * qc);
            px.push(((pivot.0 + rx).floor() as i32, (pivot.1 + ry).floor() as i32, p));
        }
    }
    let rel = |v: i32, p: f32| v as f32 + 0.5 - p;
    for p in &mut px {
        p.0 += (-t * rel(p.1, pivot.1)).round() as i32;
    }
    for p in &mut px {
        p.1 += (s * rel(p.0, pivot.0)).round() as i32;
    }
    for p in &mut px {
        p.0 += (-t * rel(p.1, pivot.1)).round() as i32;
    }
    let mut out = Image::new(img.width, img.height);
    for (x, y, c) in px {
        out.set(x, y, c);
    }
    out
}

const N8: [(i32, i32); 8] = [(-1, -1), (0, -1), (1, -1), (-1, 0), (1, 0), (-1, 1), (0, 1), (1, 1)];

fn opaque_at(img: &Image, x: i32, y: i32) -> bool {
    img.get(x, y).is_some_and(|p| p[3] != 0)
}

/// Quita lo opaco que no toca nada (ni en diagonal).
pub fn remove_strays(img: &mut Image) {
    let src = img.clone();
    for y in 0..img.height as i32 {
        for x in 0..img.width as i32 {
            if opaque_at(&src, x, y) && !N8.iter().any(|(dx, dy)| opaque_at(&src, x + dx, y + dy)) {
                img.set(x, y, [0; 4]);
            }
        }
    }
}

/// Rellena un hueco de 1 px en medio de una línea de 1 px: dos vecinos opuestos
/// del mismo color y nada más alrededor.
pub fn join_outlines(img: &mut Image) {
    let src = img.clone();
    for y in 0..img.height as i32 {
        for x in 0..img.width as i32 {
            if opaque_at(&src, x, y) {
                continue;
            }
            let on: Vec<usize> = (0..8).filter(|&i| opaque_at(&src, x + N8[i].0, y + N8[i].1)).collect();
            if on.len() == 2 && on[0] + on[1] == 7 {
                let (a, b) = (N8[on[0]], N8[on[1]]);
                let (ca, cb) = (src.get(x + a.0, y + a.1).unwrap(), src.get(x + b.0, y + b.1).unwrap());
                if ca == cb {
                    img.set(x, y, ca);
                }
            }
        }
    }
}

/// Una ampliación entera: cada píxel real mide `k`×`k`, con la rejilla anclada
/// en la esquina del contenido (así vale también si no cae en el origen).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Scale {
    pub k: u32,
    pub x0: i32,
    pub y0: i32,
    pub x1: i32,
    pub y1: i32,
}

/// Detecta si el contenido de todas esas imágenes (del mismo tamaño) es una
/// ampliación entera, la mayor posible (k ≥ 2). Un solo color, o nada, no cuenta.
pub fn detect_scale(imgs: &[&Image]) -> Option<Scale> {
    let (mut x0, mut y0, mut x1, mut y1) = (i32::MAX, i32::MAX, i32::MIN, i32::MIN);
    for img in imgs {
        for y in 0..img.height as i32 {
            for x in 0..img.width as i32 {
                if opaque_at(img, x, y) {
                    (x0, y0, x1, y1) = (x0.min(x), y0.min(y), x1.max(x + 1), y1.max(y + 1));
                }
            }
        }
    }
    if x0 == i32::MAX {
        return None;
    }
    let (bw, bh) = (x1 - x0, y1 - y0);
    let g = (1..=bw.min(bh)).rev().find(|g| bw % g == 0 && bh % g == 0)?;
    'k: for k in (2..=g).rev().filter(|k| g % k == 0) {
        let mut opaque = std::collections::HashSet::new();
        for img in imgs {
            for by in 0..bh / k {
                for bx in 0..bw / k {
                    let first = key(img, x0 + bx * k, y0 + by * k);
                    for j in 0..k {
                        for i in 0..k {
                            if key(img, x0 + bx * k + i, y0 + by * k + j) != first {
                                continue 'k;
                            }
                        }
                    }
                    if first[3] != 0 {
                        opaque.insert(first);
                    }
                }
            }
        }
        return (opaque.len() >= 2).then_some(Scale { k: k as u32, x0, y0, x1, y1 });
    }
    None
}

/// Lo que la función aconseja, y por qué (para mostrarlo tal cual).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Advice {
    pub method: Method,
    pub reason: &'static str,
}

/// El método que mejor le va a este dibujo en este ángulo.
pub fn recommend(img: &Image, angle: f32) -> Advice {
    if quarter(angle).is_some() {
        return Advice { method: Method::Nearest, reason: "Un giro de 90° es exacto con cualquier método: no cambia ni un píxel." };
    }
    let (mut opaque, mut checker, mut thin) = (0u32, 0u32, 0u32);
    for y in 0..img.height as i32 {
        for x in 0..img.width as i32 {
            let Some(p) = img.get(x, y).filter(|p| p[3] != 0) else { continue };
            opaque += 1;
            let around = [(0, -1), (1, 0), (0, 1), (-1, 0)].map(|(dx, dy)| img.get(x + dx, y + dy).filter(|q| q[3] != 0));
            if around.iter().all(|n| n.is_some_and(|q| q != p)) {
                checker += 1;
            }
            let free = |a: Option<Rgba>, b: Option<Rgba>| a.is_none() && b.is_none();
            if free(around[0], around[2]) || free(around[1], around[3]) {
                thin += 1;
            }
        }
    }
    if opaque == 0 {
        return Advice { method: Method::Rotsprite, reason: "No hay nada que girar." };
    }
    if checker * 100 >= opaque * 6 {
        return Advice { method: Method::Shear, reason: "Tiene tramado: la cizalla mueve cada píxel sin mezclarlo y conserva el patrón." };
    }
    if thin * 100 >= opaque * 40 {
        return Advice { method: Method::Edges, reason: "Tiene líneas finas: Líneas limpias las mantiene enteras y con la pendiente que traían." };
    }
    Advice { method: Method::Dominant, reason: "Son áreas de color con contorno: elegir el color de más área deja los bordes con menos dientes." }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    const RED: Rgba = [200, 30, 30, 255];
    const BLUE: Rgba = [30, 60, 200, 255];
    const GREEN: Rgba = [20, 180, 60, 128];

    fn art(n: u32) -> Image {
        Image::from_fn_rgba(n, n, |x, y| match (x * 7 + y * 3 + x * y) % 5 {
            0 => RED,
            1 => BLUE,
            2 => GREEN,
            _ => [0; 4],
        })
    }

    fn colors(img: &Image) -> BTreeSet<Rgba> {
        img.data.chunks_exact(4).map(|p| if p[3] == 0 { [0; 4] } else { [p[0], p[1], p[2], p[3]] }).collect()
    }

    fn center(img: &Image) -> (f32, f32) {
        (img.width as f32 / 2.0, img.height as f32 / 2.0)
    }

    #[test]
    fn quarter_turns_are_exact_and_four_of_them_return_the_original() {
        let img = art(17);
        let c = center(&img);
        for m in METHODS {
            for cleanup in [Cleanup::default(), Cleanup { strays: true, joins: true }] {
                let mut cur = img.clone();
                for _ in 0..4 {
                    cur = rotate(&cur, 90.0, c, m, cleanup);
                }
                assert_eq!(cur, img, "{m:?}");
                assert_eq!(rotate(&rotate(&img, 180.0, c, m, cleanup), 180.0, c, m, cleanup), img);
                assert_eq!(rotate(&rotate(&img, 270.0, c, m, cleanup), 90.0, c, m, cleanup), img);
                assert_eq!(rotate(&img, -90.0, c, m, cleanup), rotate(&img, 270.0, c, m, cleanup));
            }
        }
        // 90° a la derecha: lo de arriba a la izquierda pasa arriba a la derecha.
        let mut one = Image::new(4, 4);
        one.set(0, 0, RED);
        assert_eq!(rotate(&one, 90.0, (2.0, 2.0), Method::Nearest, Cleanup::default()).get(3, 0), Some(RED));
    }

    #[test]
    fn no_method_invents_colors_at_any_angle() {
        let img = art(24);
        let input = colors(&img);
        let c = center(&img);
        for m in METHODS {
            for a in (0..=360).step_by(7).chain([1, 44, 46, 89, 91, 359]) {
                for cleanup in [Cleanup::default(), Cleanup { strays: true, joins: true }] {
                    let out = rotate(&img, a as f32 + 0.37, (c.0 + 0.3, c.1 - 0.2), m, cleanup);
                    assert!(colors(&out).is_subset(&input), "{m:?} {a}°");
                    let out = rotate(&img, a as f32, c, m, cleanup);
                    assert!(colors(&out).is_subset(&input), "{m:?} {a}°");
                }
            }
        }
    }

    #[test]
    fn shear_keeps_every_pixel_and_the_count_per_color() {
        // Un dibujo con margen para que nada se salga.
        let inner = art(12);
        let mut img = Image::new(40, 40);
        for y in 0..12 {
            for x in 0..12 {
                img.set(14 + x, 14 + y, inner.get(x, y).unwrap());
            }
        }
        let count = |i: &Image| {
            let mut m = std::collections::BTreeMap::new();
            for p in i.data.chunks_exact(4).filter(|p| p[3] != 0) {
                *m.entry([p[0], p[1], p[2], p[3]]).or_insert(0u32) += 1;
            }
            m
        };
        for a in [-170.0, -77.0, -30.0, 5.0, 17.5, 45.0, 60.0, 123.0, 200.0, 333.0] {
            let out = rotate(&img, a, (20.0, 20.0), Method::Shear, Cleanup::default());
            assert_eq!(count(&out), count(&img), "{a}°");
        }
    }

    /// Dientes de una línea fina: los cortes (trozos de más que no se tocan,
    /// ni en diagonal) y los píxeles sueltos. Una línea entera da 0.
    fn teeth(img: &Image) -> usize {
        let (w, h) = (img.width as i32, img.height as i32);
        let mut seen = vec![false; (w * h) as usize];
        let (mut parts, mut alone) = (0usize, 0usize);
        for y in 0..h {
            for x in 0..w {
                if !opaque_at(img, x, y) || seen[(y * w + x) as usize] {
                    continue;
                }
                parts += 1;
                let (mut size, mut stack) = (0, vec![(x, y)]);
                while let Some((a, b)) = stack.pop() {
                    if !opaque_at(img, a, b) || std::mem::replace(&mut seen[(b * w + a) as usize], true) {
                        continue;
                    }
                    size += 1;
                    stack.extend(N8.iter().map(|(dx, dy)| (a + dx, b + dy)));
                }
                alone += (size == 1) as usize;
            }
        }
        parts.saturating_sub(1) + alone
    }

    #[test]
    fn dominant_and_rotsprite_leave_fewer_teeth_than_nearest_on_a_diagonal_line() {
        // Líneas de 1 px a 45° y a ~26°, giradas unos grados: el vecino más
        // cercano las corta en trozos.
        let lines = [
            Image::from_fn_rgba(48, 48, |x, y| if x == y && (4..44).contains(&x) { RED } else { [0; 4] }),
            Image::from_fn_rgba(48, 48, |x, y| if y == (x - 4) / 2 + 4 && (4..44).contains(&x) { RED } else { [0; 4] }),
        ];
        let (mut nearest_t, mut rotsprite_t, mut dominant_t) = (0, 0, 0);
        for line in &lines {
            for a in [5.0, 10.0, 15.0, 22.0, 30.0, 37.0] {
                let t = |m| teeth(&rotate(line, a, (24.0, 24.0), m, Cleanup::default()));
                nearest_t += t(Method::Nearest);
                rotsprite_t += t(Method::Rotsprite);
                dominant_t += t(Method::Dominant);
            }
        }
        assert!(nearest_t >= 30, "nearest {nearest_t}");
        assert!(dominant_t * 3 < nearest_t, "dominant {dominant_t} vs nearest {nearest_t}");
        assert!(rotsprite_t * 3 < nearest_t, "rotsprite {rotsprite_t} vs nearest {nearest_t}");
    }

    /// Puntas: opacos con menos de dos vecinos de lado (en un borde, los dientes que asoman).
    fn spurs(img: &Image) -> usize {
        let mut n = 0;
        for y in 0..img.height as i32 {
            for x in 0..img.width as i32 {
                if opaque_at(img, x, y) && [(1, 0), (-1, 0), (0, 1), (0, -1)].iter().filter(|(a, b)| opaque_at(img, x + a, y + b)).count() < 2 {
                    n += 1;
                }
            }
        }
        n
    }

    #[test]
    fn edges_leaves_fewer_teeth_than_nearest_on_lines_and_on_a_diagonal_border() {
        let lines = [
            Image::from_fn_rgba(48, 48, |x, y| if x == y && (4..44).contains(&x) { RED } else { [0; 4] }),
            Image::from_fn_rgba(48, 48, |x, y| if y == (x - 4) / 2 + 4 && (4..44).contains(&x) { RED } else { [0; 4] }),
        ];
        // Un borde en escalera de 2:1 y otro de 1:1, y un aro de 1 px.
        let borders = [
            Image::from_fn_rgba(48, 48, |x, y| if y >= 12 + x / 2 && y < 40 && x < 40 { BLUE } else { [0; 4] }),
            Image::from_fn_rgba(48, 48, |x, y| if y >= 8 + x && y < 40 && x < 40 { BLUE } else { [0; 4] }),
            Image::from_fn_rgba(40, 40, |x, y| if (13.0..14.5).contains(&(x as f32 - 19.5).hypot(y as f32 - 19.5)) { RED } else { [0; 4] }),
        ];
        let angles = [5.0, 10.0, 15.0, 22.0, 30.0, 37.0];
        let sum = |imgs: &[Image], m: Method, f: &dyn Fn(&Image) -> usize| {
            imgs.iter().map(|i| angles.iter().map(|&a| f(&rotate(i, a, (i.width as f32 / 2.0, i.height as f32 / 2.0), m, Cleanup::default()))).sum::<usize>()).sum::<usize>()
        };
        let (n, e) = (sum(&lines, Method::Nearest, &teeth), sum(&lines, Method::Edges, &teeth));
        assert!(e * 3 < n, "líneas: edges {e} frente a nearest {n}");
        let (n, e) = (sum(&borders, Method::Nearest, &spurs), sum(&borders, Method::Edges, &spurs));
        assert!(e < n, "bordes: edges {e} frente a nearest {n}");
    }

    #[test]
    fn it_detects_an_enlarged_sprite_even_off_the_grid_and_ignores_the_rest() {
        let small = art(16);
        let big = |k: i32, ox: i32, oy: i32| Image::from_fn_rgba(16 * k as u32 + 40, 16 * k as u32 + 40, |x, y| small.get((x - ox).div_euclid(k), (y - oy).div_euclid(k)).filter(|_| x >= ox && y >= oy && x < ox + 16 * k && y < oy + 16 * k).unwrap_or([0; 4]));
        let found = detect_scale(&[&big(16, 0, 0)]).unwrap();
        assert_eq!(found.k, 16);
        // Con la rejilla desplazada.
        assert_eq!(detect_scale(&[&big(3, 7, 5)]).map(|s| (s.k, s.x0 % 3, s.y0 % 3)), Some((3, 1, 2)));
        // Sin ampliar, de un solo color y vacío: nada.
        assert_eq!(detect_scale(&[&small]), None);
        assert_eq!(detect_scale(&[&Image::filled(32, 32, RED)]), None);
        assert_eq!(detect_scale(&[&Image::new(8, 8)]), None);
    }

    #[test]
    fn cleanup_removes_strays_and_joins_cut_lines() {
        let mut img = Image::new(9, 5);
        for x in [1, 2, 4, 5] {
            img.set(x, 2, RED);
        }
        img.set(8, 0, BLUE);
        let mut cut = img.clone();
        remove_strays(&mut cut);
        assert_eq!(cut.get(8, 0), Some([0; 4]));
        assert_eq!(cut.get(1, 2), Some(RED));
        join_outlines(&mut cut);
        assert_eq!(cut.get(3, 2), Some(RED));
        // Entre dos líneas paralelas no se rellena.
        let mut two = Image::new(5, 3);
        for x in 0..5 {
            two.set(x, 0, RED);
            two.set(x, 2, RED);
        }
        let before = two.clone();
        join_outlines(&mut two);
        assert_eq!(two, before);
    }

    #[test]
    fn it_recommends_by_what_the_drawing_has() {
        let dither = Image::from_fn_rgba(16, 16, |x, y| if (x + y) % 2 == 0 { RED } else { BLUE });
        assert_eq!(recommend(&dither, 30.0).method, Method::Shear);
        let lines = Image::from_fn_rgba(16, 16, |x, y| if y % 4 == 1 && x > 1 && x < 14 { RED } else { [0; 4] });
        assert_eq!(recommend(&lines, 30.0).method, Method::Edges);
        let blob = Image::from_fn_rgba(16, 16, |x, y| if (3..13).contains(&x) && (3..13).contains(&y) { RED } else { [0; 4] });
        assert_eq!(recommend(&blob, 30.0).method, Method::Dominant);
        assert_eq!(recommend(&blob, 90.0).method, Method::Nearest);
    }
}
