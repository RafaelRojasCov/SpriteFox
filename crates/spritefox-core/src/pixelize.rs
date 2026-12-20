//! De la imagen de una IA a pixel art: reduce al tamaño pedido eligiendo en
//! cada celda el color dominante, quita un fondo liso si se pide y ajusta los
//! colores a una paleta o a un máximo de colores.
//!
//! La imagen viene de fuera: se trata como un dato no fiable (tamaño máximo,
//! PNG comprobada al decodificar).

use crate::format::decode_png;
use crate::model::{Image, Rgba};
use serde::Deserialize;
use std::collections::HashMap;

/// Lado máximo de la imagen de entrada y píxeles máximos en total.
pub const MAX_SIDE: u32 = 8192;
pub const MAX_PIXELS: u64 = 48_000_000;
/// Tamaño máximo del resultado.
pub const MAX_OUT: u32 = 1024;

#[derive(Debug, Clone, Deserialize)]
#[serde(default)]
pub struct Opts {
    pub width: u32,
    pub height: u32,
    /// Quitar un fondo liso (el color de las esquinas, si coinciden).
    pub remove_background: bool,
    /// 0 a 255: cuánto se puede alejar un color del fondo para contar como fondo.
    pub tolerance: u8,
    /// Colores `#rrggbb` de la paleta: todo se ajusta al más cercano.
    pub palette: Vec<String>,
    /// Máximo de colores (si no hay paleta). 0 = sin límite.
    pub max_colors: u32,
}

impl Default for Opts {
    fn default() -> Self {
        Opts { width: 32, height: 32, remove_background: false, tolerance: 24, palette: Vec::new(), max_colors: 0 }
    }
}

pub fn parse_hex(s: &str) -> Option<Rgba> {
    let h = s.trim().trim_start_matches('#');
    let v = |i: usize| u8::from_str_radix(h.get(i..i + 2)?, 16).ok();
    match h.len() {
        6 => Some([v(0)?, v(2)?, v(4)?, 255]),
        8 => Some([v(0)?, v(2)?, v(4)?, v(6)?]),
        _ => None,
    }
}

fn dist2(a: &Rgba, b: &Rgba) -> u32 {
    // Pesos de percepción aproximados (rojo y azul menos que verde).
    let d = |x: u8, y: u8| (x as i32 - y as i32).pow(2) as u32;
    d(a[0], b[0]) * 3 + d(a[1], b[1]) * 4 + d(a[2], b[2]) * 2
}

pub fn pixelize(png: &[u8], o: &Opts) -> Result<Image, String> {
    if o.width == 0 || o.height == 0 || o.width > MAX_OUT || o.height > MAX_OUT {
        return Err(format!("El tamaño tiene que estar entre 1 y {MAX_OUT} píxeles."));
    }
    if png.len() > 64 << 20 {
        return Err("La imagen es demasiado grande.".into());
    }
    let mut src = decode_png_limited(png)?;
    if o.remove_background {
        remove_flat_background(&mut src, o.tolerance);
    }
    let mut out = reduce(&src, o.width, o.height);
    let palette: Vec<Rgba> = o.palette.iter().filter_map(|c| parse_hex(c)).filter(|c| c[3] == 255).collect();
    if !palette.is_empty() {
        snap(&mut out, &palette);
    } else if o.max_colors > 0 {
        let p = median_cut(&out, o.max_colors as usize);
        snap(&mut out, &p);
    }
    Ok(out)
}

/// Mira el tamaño en la cabecera antes de gastar memoria decodificando.
fn decode_png_limited(png: &[u8]) -> Result<Image, String> {
    if png.len() < 24 || png[..8] != [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A] {
        return Err("Eso no es una PNG.".into());
    }
    let w = u32::from_be_bytes([png[16], png[17], png[18], png[19]]);
    let h = u32::from_be_bytes([png[20], png[21], png[22], png[23]]);
    if w == 0 || h == 0 || w > MAX_SIDE || h > MAX_SIDE || w as u64 * h as u64 > MAX_PIXELS {
        return Err(format!("La imagen mide {w}×{h}: es demasiado grande (máximo {MAX_SIDE} por lado)."));
    }
    decode_png(png).map_err(|e| e.0)
}

/// Pone transparente el fondo liso: el color de las cuatro esquinas, si
/// coinciden, y lo que lo toca desde el borde con un color parecido.
pub fn remove_flat_background(img: &mut Image, tol: u8) {
    let (w, h) = (img.width as usize, img.height as usize);
    if w < 2 || h < 2 {
        return;
    }
    let px = |x: usize, y: usize| -> Rgba { let i = (y * w + x) * 4; [img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]] };
    let corners = [px(0, 0), px(w - 1, 0), px(0, h - 1), px(w - 1, h - 1)];
    if corners.iter().any(|c| c[3] < 255) {
        return; // ya hay transparencia: no hay fondo que quitar
    }
    let limit = (tol as u32 * tol as u32) * 9;
    let bg = corners[0];
    if corners.iter().any(|c| dist2(c, &bg) > limit) {
        return; // las esquinas no coinciden: no es un fondo liso
    }
    let mut seen = vec![false; w * h];
    let mut stack: Vec<(usize, usize)> = Vec::new();
    let push = |x: usize, y: usize, stack: &mut Vec<(usize, usize)>, seen: &mut Vec<bool>| {
        if !seen[y * w + x] && dist2(&px(x, y), &bg) <= limit {
            seen[y * w + x] = true;
            stack.push((x, y));
        }
    };
    for x in 0..w {
        push(x, 0, &mut stack, &mut seen);
        push(x, h - 1, &mut stack, &mut seen);
    }
    for y in 0..h {
        push(0, y, &mut stack, &mut seen);
        push(w - 1, y, &mut stack, &mut seen);
    }
    while let Some((x, y)) = stack.pop() {
        if x > 0 { push(x - 1, y, &mut stack, &mut seen); }
        if x + 1 < w { push(x + 1, y, &mut stack, &mut seen); }
        if y > 0 { push(x, y - 1, &mut stack, &mut seen); }
        if y + 1 < h { push(x, y + 1, &mut stack, &mut seen); }
    }
    for (i, s) in seen.iter().enumerate() {
        if *s {
            img.data[i * 4..i * 4 + 4].copy_from_slice(&[0, 0, 0, 0]);
        }
    }
}

/// Reduce por color dominante: el color más repetido de cada celda (agrupando
/// colores casi iguales), promediado dentro de su grupo. Una celda con menos
/// de la mitad de píxeles opacos queda transparente.
pub fn reduce(src: &Image, dw: u32, dh: u32) -> Image {
    let mut out = Image::new(dw, dh);
    let (sw, sh) = (src.width as u64, src.height as u64);
    for y in 0..dh as u64 {
        let (y0, y1) = (y * sh / dh as u64, ((y + 1) * sh / dh as u64).max(y * sh / dh as u64 + 1).min(sh));
        for x in 0..dw as u64 {
            let (x0, x1) = (x * sw / dw as u64, ((x + 1) * sw / dw as u64).max(x * sw / dw as u64 + 1).min(sw));
            // grupo (4 bits por canal) → (cuántos, suma r, g, b)
            let mut groups: HashMap<u16, (u32, u32, u32, u32)> = HashMap::new();
            let (mut total, mut opaque) = (0u32, 0u32);
            for sy in y0..y1 {
                for sx in x0..x1 {
                    total += 1;
                    let i = ((sy * sw + sx) * 4) as usize;
                    let p = &src.data[i..i + 4];
                    if p[3] < 128 {
                        continue;
                    }
                    opaque += 1;
                    let k = ((p[0] >> 4) as u16) << 8 | ((p[1] >> 4) as u16) << 4 | (p[2] >> 4) as u16;
                    let g = groups.entry(k).or_default();
                    *g = (g.0 + 1, g.1 + p[0] as u32, g.2 + p[1] as u32, g.3 + p[2] as u32);
                }
            }
            if total == 0 || opaque * 2 < total {
                continue;
            }
            // El más repetido; a igualdad, el de menor clave (resultado estable).
            let (_, &(n, r, g, b)) = groups.iter().max_by(|a, b| a.1 .0.cmp(&b.1 .0).then(b.0.cmp(a.0))).unwrap();
            let o = ((y * dw as u64 + x) * 4) as usize;
            out.data[o..o + 4].copy_from_slice(&[(r / n) as u8, (g / n) as u8, (b / n) as u8, 255]);
        }
    }
    out
}

/// Cada píxel opaco pasa al color más cercano de la paleta.
pub fn snap(img: &mut Image, palette: &[Rgba]) {
    for p in img.data.chunks_exact_mut(4) {
        if p[3] == 0 {
            continue;
        }
        let c = [p[0], p[1], p[2], 255];
        let best = palette.iter().min_by_key(|q| dist2(&c, q)).unwrap();
        p.copy_from_slice(best);
    }
}

/// Paleta de como mucho `n` colores por corte mediano (determinista).
pub fn median_cut(img: &Image, n: usize) -> Vec<Rgba> {
    let mut counts: HashMap<[u8; 3], u32> = HashMap::new();
    for p in img.data.chunks_exact(4).filter(|p| p[3] != 0) {
        *counts.entry([p[0], p[1], p[2]]).or_default() += 1;
    }
    let mut colors: Vec<([u8; 3], u32)> = counts.into_iter().collect();
    colors.sort();
    if colors.is_empty() || n == 0 {
        return Vec::new();
    }
    let mut boxes: Vec<Vec<([u8; 3], u32)>> = vec![colors];
    while boxes.len() < n {
        // La caja con más rango de color que se pueda partir.
        let range = |b: &Vec<([u8; 3], u32)>| (0..3).map(|c| b.iter().map(|x| x.0[c]).max().unwrap() as i32 - b.iter().map(|x| x.0[c]).min().unwrap() as i32).max().unwrap();
        let Some((i, _)) = boxes.iter().enumerate().filter(|(_, b)| b.len() > 1).max_by_key(|(i, b)| (range(b), std::cmp::Reverse(*i))) else { break };
        let mut b = boxes.swap_remove(i);
        let ch = (0..3).max_by_key(|&c| b.iter().map(|x| x.0[c]).max().unwrap() as i32 - b.iter().map(|x| x.0[c]).min().unwrap() as i32).unwrap();
        b.sort_by_key(|x| (x.0[ch], x.0));
        let half: u32 = b.iter().map(|x| x.1).sum::<u32>() / 2;
        let (mut acc, mut cut) = (0, 1);
        for (j, x) in b.iter().enumerate() {
            acc += x.1;
            if acc >= half {
                cut = (j + 1).clamp(1, b.len() - 1);
                break;
            }
        }
        let right = b.split_off(cut);
        boxes.push(b);
        boxes.push(right);
    }
    let mut out: Vec<Rgba> = boxes
        .iter()
        .map(|b| {
            let t: u64 = b.iter().map(|x| x.1 as u64).sum();
            let avg = |c: usize| (b.iter().map(|x| x.0[c] as u64 * x.1 as u64).sum::<u64>() / t) as u8;
            [avg(0), avg(1), avg(2), 255]
        })
        .collect();
    out.sort();
    out.dedup();
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    fn png_of(img: &Image) -> Vec<u8> {
        let mut out = Vec::new();
        {
            let mut enc = png::Encoder::new(&mut out, img.width, img.height);
            enc.set_color(png::ColorType::Rgba);
            enc.set_depth(png::BitDepth::Eight);
            enc.write_header().unwrap().write_image_data(&img.data).unwrap();
        }
        out
    }

    /// 64×64 con un fondo azul liso y un cuadrado con degradado suave.
    fn photo_like() -> Image {
        Image::from_fn_rgba(64, 64, |x, y| {
            if (16..48).contains(&x) && (16..48).contains(&y) {
                [200 + (x % 5) as u8, 40 + (y % 7) as u8, 30 + (x % 3) as u8, 255]
            } else {
                [20, 40, 220, 255]
            }
        })
    }

    #[test]
    fn a4_size_and_max_colors() {
        let o = Opts { width: 16, height: 16, max_colors: 4, ..Default::default() };
        let out = pixelize(&png_of(&photo_like()), &o).unwrap();
        assert_eq!((out.width, out.height), (16, 16));
        let colors: HashSet<[u8; 3]> = out.data.chunks_exact(4).filter(|p| p[3] != 0).map(|p| [p[0], p[1], p[2]]).collect();
        assert!(!colors.is_empty() && colors.len() <= 4, "{} colores", colors.len());
    }

    #[test]
    fn dominant_color_wins_over_the_average() {
        // Celda 4×4: 12 píxeles rojos y 4 azules: sale rojo (no un morado).
        let img = Image::from_fn_rgba(4, 4, |x, _| if x == 3 { [0, 0, 255, 255] } else { [255, 0, 0, 255] });
        let out = reduce(&img, 1, 1);
        assert_eq!(&out.data, &[255, 0, 0, 255]);
    }

    #[test]
    fn removes_a_flat_background_but_not_an_inner_island() {
        let mut img = photo_like();
        // Una isla del color del fondo dentro del cuadrado: se queda.
        for y in 30..34 {
            for x in 30..34 {
                let i = (y * 64 + x) * 4;
                img.data[i..i + 4].copy_from_slice(&[20, 40, 220, 255]);
            }
        }
        remove_flat_background(&mut img, 24);
        assert_eq!(img.data[3], 0, "la esquina queda transparente");
        assert_eq!(img.data[(32 * 64 + 32) * 4 + 3], 255, "la isla interior no se toca");
        let o = Opts { width: 16, height: 16, remove_background: true, ..Default::default() };
        let out = pixelize(&png_of(&photo_like()), &o).unwrap();
        assert_eq!(out.data[3], 0);
        assert_eq!(out.data[(8 * 16 + 8) * 4 + 3], 255);
    }

    #[test]
    fn does_not_remove_when_corners_differ() {
        let mut img = Image::from_fn_rgba(8, 8, |x, y| [(x * 30) as u8, (y * 30) as u8, 90, 255]);
        let before = img.clone();
        remove_flat_background(&mut img, 10);
        assert_eq!(img, before);
    }

    #[test]
    fn fits_to_a_palette() {
        let o = Opts { width: 8, height: 8, palette: vec!["#000000".into(), "#ff0000".into(), "#0000ff".into()], ..Default::default() };
        let out = pixelize(&png_of(&photo_like()), &o).unwrap();
        for p in out.data.chunks_exact(4).filter(|p| p[3] != 0) {
            assert!([[0, 0, 0], [255, 0, 0], [0, 0, 255]].contains(&[p[0], p[1], p[2]]), "{p:?}");
        }
    }

    #[test]
    fn rejects_bad_input() {
        let o = Opts::default();
        assert!(pixelize(b"no soy una png", &o).is_err());
        assert!(pixelize(&png_of(&photo_like()), &Opts { width: 0, ..Opts::default() }).is_err());
        assert!(pixelize(&png_of(&photo_like()), &Opts { width: 5000, ..Opts::default() }).is_err());
        // Cabecera que dice 60000×60000: se rechaza sin decodificar.
        let mut big = png_of(&photo_like());
        big[16..20].copy_from_slice(&60000u32.to_be_bytes());
        big[20..24].copy_from_slice(&60000u32.to_be_bytes());
        assert!(pixelize(&big, &o).unwrap_err().contains("demasiado grande"));
    }

    #[test]
    fn is_deterministic() {
        let o = Opts { width: 16, height: 16, max_colors: 6, remove_background: true, ..Default::default() };
        let p = png_of(&photo_like());
        assert_eq!(pixelize(&p, &o).unwrap(), pixelize(&p, &o).unwrap());
    }
}
