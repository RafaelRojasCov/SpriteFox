//! Composición en CPU (lo que se ve es lo que se exporta) y remuestreo de subdivisión.

use crate::blend::blend;
use crate::model::{BlendMode, FrameIdx, Image, Layer, LayerId, LayerKind, Rgba, Sprite};
use std::collections::HashMap;

/// Mezcla "normal" con alfa directa: `src` sobre `dst`, con opacidad extra 0..=255.
#[inline]
pub fn blend_over(dst: &mut [u8], src: &[u8], opacity: u32) {
    let sa = src[3] as u32 * opacity / 255;
    if sa == 0 {
        return;
    }
    let da = dst[3] as u32;
    if sa == 255 || da == 0 {
        dst[0] = src[0];
        dst[1] = src[1];
        dst[2] = src[2];
        dst[3] = sa as u8;
        return;
    }
    // out_a = sa + da·(1−sa)
    let oa = sa * 255 + da * (255 - sa);
    for i in 0..3 {
        let c = (src[i] as u32 * sa * 255 + dst[i] as u32 * da * (255 - sa)) / oa;
        dst[i] = c as u8;
    }
    dst[3] = (oa / 255) as u8;
}

/// Compone todas las capas visibles del frame en `out` (RGBA, width·height·4).
pub fn composite(sp: &Sprite, frame: FrameIdx, out: &mut Vec<u8>) {
    composite_with(sp, frame, out, |_| true);
}

/// Como `composite`, pero solo dibuja las capas que `draw` acepta.
pub fn composite_with(sp: &Sprite, frame: FrameIdx, out: &mut Vec<u8>, draw: impl Fn(&Layer) -> bool) {
    composite_plain(sp, frame, out, &draw, &[]);
}

/// Como `composite_with`, pero las capas de `plain` se ponen en modo normal, y
/// los grupos de `plain`, además, sin su opacidad.
pub fn composite_plain(sp: &Sprite, frame: FrameIdx, out: &mut Vec<u8>, draw: &dyn Fn(&Layer) -> bool, plain: &[LayerId]) {
    out.clear();
    out.resize((sp.width * sp.height * 4) as usize, 0);
    Compose { sp, frame, draw, plain }.children(None, out);
}

struct Compose<'a> {
    sp: &'a Sprite,
    frame: FrameIdx,
    draw: &'a dyn Fn(&Layer) -> bool,
    plain: &'a [LayerId],
}

impl Compose<'_> {
    /// Las capas de un grupo (o las de fuera de grupos), de abajo arriba.
    ///
    /// Recorte: una capa con `clip` solo se ve donde la capa base (la primera
    /// capa de imagen de debajo que no está recortada, en el mismo grupo) tiene
    /// píxeles; su alfa se multiplica por el de la base. Varias capas recortadas
    /// seguidas comparten la misma base. Si la base está oculta, las recortadas
    /// tampoco se ven. Sin base debajo, el recorte no tiene efecto.
    ///
    /// Grupos: uno normal y opaco no cambia nada; con modo u opacidad propios,
    /// sus capas se juntan aparte y el resultado se mezcla como si fuera una.
    fn children(&self, parent: Option<LayerId>, out: &mut [u8]) {
        let (w, h) = (self.sp.width, self.sp.height);
        let kids: Vec<&Layer> = self.sp.s.layers.iter().filter(|l| l.parent == parent && l.normal_of.is_none()).collect();
        let mut base: Option<Vec<u8>> = None;
        for (k, l) in kids.iter().enumerate() {
            if l.kind == LayerKind::Reference {
                continue;
            }
            let plain = self.plain.contains(&l.id);
            let mode = if plain { BlendMode::Normal } else { l.blend };
            if l.kind == LayerKind::Group {
                if !l.visible {
                    continue;
                }
                if plain || (mode == BlendMode::Normal && l.opacity == 255) {
                    self.children(Some(l.id), out);
                } else {
                    let mut own = vec![0; out.len()];
                    self.children(Some(l.id), &mut own);
                    for (d, s) in out.chunks_exact_mut(4).zip(own.chunks_exact(4)) {
                        blend(d, s, l.opacity as u32, mode);
                    }
                }
                continue;
            }
            let clipped = l.clip && !l.is_background && base.is_some();
            let cel = self.sp.s.cels.get(&(l.id, self.frame));
            let img = cel.and_then(|c| self.sp.images.get(&c.image));
            if !clipped {
                // Esta capa es la base de las recortadas que vengan justo encima.
                let next = kids[k + 1..].iter().find(|n| n.kind.has_pixels());
                base = next.is_some_and(|n| n.clip).then(|| {
                    let mut mask = vec![0u8; (w * h) as usize];
                    if let (true, Some(c), Some(img)) = (l.visible, cel, img) {
                        each_pixel(img, c.x, c.y, w, h, |si, di| mask[di / 4] = img.data[si + 3]);
                    }
                    mask
                });
            }
            if !l.visible || !(self.draw)(l) {
                continue;
            }
            let (Some(c), Some(img)) = (cel, img) else { continue };
            let op = l.opacity as u32 * c.opacity as u32 / 255;
            if op == 0 {
                continue;
            }
            let mask = if clipped { base.as_ref() } else { None };
            each_pixel(img, c.x, c.y, w, h, |si, di| {
                let mut src = [img.data[si], img.data[si + 1], img.data[si + 2], img.data[si + 3]];
                if let Some(m) = mask {
                    src[3] = (src[3] as u32 * m[di / 4] as u32 / 255) as u8;
                }
                blend(&mut out[di..di + 4], &src, op, mode);
            });
        }
    }
}

/// Miniatura de un cel: el lienzo entero con solo ese cel, en RGBA, con el lado
/// mayor de `max` píxeles como mucho (nunca lo agranda).
pub fn thumbnail(sp: &Sprite, layer: LayerId, frame: FrameIdx, max: u32) -> Option<Image> {
    let c = sp.s.cels.get(&(layer, frame))?;
    let img = sp.images.get(&c.image)?;
    let (w, h) = (sp.width, sp.height);
    let long = w.max(h);
    let to = max.clamp(1, long);
    let fit = |v: u32| ((v * to + long / 2) / long).max(1);
    let (tw, th) = (fit(w), fit(h));
    // Como mucho 4×4 muestras por píxel: en sprites grandes basta y no se nota el coste.
    let samples = |a: u32, b: u32| (a..b.max(a + 1)).step_by(((b.max(a + 1) - a).div_ceil(4)) as usize);
    let mut out = Vec::with_capacity((tw * th * 4) as usize);
    for y in 0..th {
        for x in 0..tw {
            let (mut sum, mut n) = ([0u32; 4], 0);
            for sy in samples(y * h / th, (y + 1) * h / th) {
                for sx in samples(x * w / tw, (x + 1) * w / tw) {
                    let p = img.get(sx as i32 - c.x, sy as i32 - c.y).unwrap_or([0; 4]);
                    for i in 0..3 {
                        sum[i] += p[i] as u32 * p[3] as u32;
                    }
                    sum[3] += p[3] as u32;
                    n += 1;
                }
            }
            let a = sum[3].max(1);
            out.extend([sum[0] / a, sum[1] / a, sum[2] / a, sum[3] / n * c.opacity as u32 / 255].map(|v| v as u8));
        }
    }
    Some(Image { width: tw, height: th, data: out })
}

/// Recorre los píxeles de `img` puesta en (`ox`, `oy`) que caen dentro del
/// lienzo `w`×`h`: `f(índice en img, índice en el lienzo)`, ambos en bytes.
fn each_pixel(img: &Image, ox: i32, oy: i32, w: u32, h: u32, mut f: impl FnMut(usize, usize)) {
    for y in 0..img.height as i32 {
        let ty = y + oy;
        if ty < 0 || ty >= h as i32 {
            continue;
        }
        for x in 0..img.width as i32 {
            let tx = x + ox;
            if tx < 0 || tx >= w as i32 {
                continue;
            }
            f(((y as u32 * img.width + x as u32) * 4) as usize, ((ty as u32 * w + tx as u32) * 4) as usize);
        }
    }
}

/// Cambia una imagen de `from` a `to` sub-píxeles por lado. `pw`×`ph` es el
/// tamaño en píxeles (no cambia). Cada sub-píxel nuevo cubre una región de la
/// imagen vieja; toma el color que más se repite en ella (empate: el primero
/// en orden de lectura, es decir, el de arriba a la izquierda).
pub fn resample(img: &Image, pw: u32, ph: u32, from: u32, to: u32) -> Image {
    let mut out = Image::new(pw * to, ph * to);
    for ny in 0..ph * to {
        for nx in 0..pw * to {
            // Región en coordenadas viejas: [nx·from/to, (nx+1)·from/to)
            let x0 = nx * from / to;
            let x1 = ((nx + 1) * from).div_ceil(to).max(x0 + 1);
            let y0 = ny * from / to;
            let y1 = ((ny + 1) * from).div_ceil(to).max(y0 + 1);
            let mut counts: Vec<(Rgba, u32)> = Vec::new();
            for y in y0..y1 {
                for x in x0..x1 {
                    let c = img.get(x as i32, y as i32).unwrap_or([0; 4]);
                    match counts.iter_mut().find(|(k, _)| *k == c) {
                        Some((_, n)) => *n += 1,
                        None => counts.push((c, 1)),
                    }
                }
            }
            let mut best = counts[0];
            for &c in &counts[1..] {
                if c.1 > best.1 {
                    best = c;
                }
            }
            out.set(nx as i32, ny as i32, best.0);
        }
    }
    out
}

/// Reduce la imagen compuesta a resolución de píxel (cada bloque sub×sub → su color mayoritario).
pub fn to_pixel_resolution(data: &[u8], w: u32, h: u32, sub: u32) -> (Vec<u8>, u32, u32) {
    if sub == 1 {
        return (data.to_vec(), w, h);
    }
    let img = Image { width: w, height: h, data: data.to_vec() };
    let r = resample(&img, w / sub, h / sub, sub, 1);
    (r.data, r.width, r.height)
}

/// Escala entera con vecino más próximo, a lo ancho y a lo alto.
pub fn scale_nearest(data: &[u8], w: u32, h: u32, (kx, ky): (u32, u32)) -> Vec<u8> {
    if (kx, ky) == (1, 1) {
        return data.to_vec();
    }
    let (nw, nh) = (w * kx, h * ky);
    let mut out = vec![0u8; (nw * nh * 4) as usize];
    for y in 0..nh {
        for x in 0..nw {
            let si = (((y / ky) * w + x / kx) * 4) as usize;
            let di = ((y * nw + x) * 4) as usize;
            out[di..di + 4].copy_from_slice(&data[si..si + 4]);
        }
    }
    out
}

/// Colores distintos de una imagen (para comprobar si cabe en un GIF sin cuantizar).
pub fn unique_colors(data: &[u8], limit: usize) -> Option<HashMap<Rgba, u8>> {
    let mut map = HashMap::new();
    for p in data.chunks_exact(4) {
        if p[3] < 128 {
            continue;
        }
        let c = [p[0], p[1], p[2], 255];
        if !map.contains_key(&c) {
            if map.len() >= limit {
                return None;
            }
            let i = map.len() as u8;
            map.insert(c, i);
        }
    }
    Some(map)
}
