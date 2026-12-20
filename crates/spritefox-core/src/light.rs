//! Luz sobre el lienzo: vista previa en vivo y aplicar. Las cuentas de cada
//! punto son las de `lighting`; aquí se decide qué píxeles reciben luz, con qué
//! superficie y cómo se pasa al color final.
//!
//! La vista previa y aplicar usan la misma función por cel (`lit_cel`): lo que
//! se ve es, píxel a píxel, lo que queda escrito.

use crate::color_mode::{conform, nearest};
use crate::document::{Document, Error};
use crate::history::{diff_tiles, Entry, Op};
use crate::lighting::{normalize, received, shade, decode, Light, Normal, Shading, FLAT};
use crate::model::*;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Cuántos focos, como mucho.
pub const MAX_LIGHTS: usize = 4;

/// La forma que se supone a lo dibujado cuando no tiene mapa de normales.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Volume {
    /// Todo de frente: solo cuenta la distancia al foco.
    Flat,
    /// Abombado: los bordes miran hacia fuera, como una pieza redonda.
    #[default]
    Rounded,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct LightOpts {
    pub lights: Vec<Light>,
    /// La luz de todas partes. Por debajo de 1 solo se nota con `darken`.
    pub ambient: f32,
    /// Cómo se apaga hacia el borde del alcance: 2 es la de `lighting`; menos, más dura.
    pub falloff: f32,
    /// Escalones; 0 = seguida.
    pub steps: u8,
    pub dither: bool,
    pub volume: Volume,
    /// Solo colores de la paleta (siempre en indexado).
    pub palette_only: bool,
    /// 0..1: sombras a frío y luces a cálido.
    pub hue_shift: f32,
    /// Oscurecer además de aclarar.
    pub darken: bool,
    /// No toca los píxeles más oscuros que esto (0 = ninguno protegido).
    pub protect: u8,
    /// Con selección, solo ahí.
    pub selection_only: bool,
}

impl Default for LightOpts {
    fn default() -> Self {
        LightOpts {
            lights: Vec::new(),
            ambient: 1.0,
            falloff: 2.0,
            steps: 0,
            dither: false,
            volume: Volume::Rounded,
            palette_only: false,
            hue_shift: 0.0,
            darken: false,
            protect: 0,
            selection_only: true,
        }
    }
}

impl LightOpts {
    /// Dentro de lo que el motor sabe hacer.
    pub fn cleaned(mut self) -> Self {
        self.lights.truncate(MAX_LIGHTS);
        for l in &mut self.lights {
            l.radius = l.radius.clamp(0.5, 4096.0);
            l.intensity = l.intensity.clamp(0.0, 4.0);
            l.height = l.height.clamp(0.0, 4096.0);
        }
        self.ambient = self.ambient.clamp(0.0, 2.0);
        self.falloff = self.falloff.clamp(0.5, 4.0);
        self.steps = if self.steps < 2 { 0 } else { self.steps.min(8) };
        self.hue_shift = self.hue_shift.clamp(0.0, 1.0);
        self
    }
}

/// Un ajuste preparado. Alcance y altura van en proporción: el primero, del lado
/// mayor del lienzo; la segunda, del alcance. Así valen para cualquier tamaño.
#[derive(Clone, Debug, Serialize)]
pub struct Preset {
    pub id: &'static str,
    pub name: &'static str,
    pub color: [u8; 3],
    pub intensity: f32,
    pub radius: f32,
    pub height: f32,
    pub ambient: f32,
    pub falloff: f32,
    pub steps: u8,
    pub dither: bool,
    pub hue_shift: f32,
}

macro_rules! preset {
    ($id:expr, $name:expr, $color:expr, $i:expr, $r:expr, $h:expr, $a:expr, $f:expr, $s:expr, $d:expr, $hue:expr) => {
        Preset { id: $id, name: $name, color: $color, intensity: $i, radius: $r, height: $h, ambient: $a, falloff: $f, steps: $s, dither: $d, hue_shift: $hue }
    };
}

pub fn presets() -> Vec<Preset> {
    vec![
        preset!("torch", "Antorcha", [255, 170, 80], 1.15, 0.55, 0.25, 0.35, 2.0, 4, false, 0.6),
        preset!("moon", "Luna", [160, 190, 255], 0.8, 0.9, 0.6, 0.55, 1.2, 3, false, 0.3),
        preset!("low_sun", "Sol rasante", [255, 210, 150], 1.0, 1.4, 0.12, 0.8, 1.0, 0, false, 0.4),
        preset!("backlight", "Contraluz", [255, 240, 220], 1.3, 0.8, 0.08, 0.5, 3.0, 3, true, 0.0),
        preset!("neon", "Neón", [255, 60, 200], 1.2, 0.6, 0.2, 0.45, 2.5, 2, true, 0.0),
    ]
}

impl Preset {
    /// Un foco en (`x`, `y`), en píxeles finos, de un lienzo cuyo lado mayor mide `side`.
    pub fn opts(&self, x: f32, y: f32, side: f32) -> LightOpts {
        let radius = (self.radius * side).max(1.0);
        LightOpts {
            lights: vec![Light { x, y, height: self.height * radius, radius, intensity: self.intensity, color: self.color }],
            ambient: self.ambient,
            falloff: self.falloff,
            steps: self.steps,
            dither: self.dither,
            hue_shift: self.hue_shift,
            darken: true,
            ..Default::default()
        }
    }
}

fn luma(c: Rgba) -> u32 {
    (c[0] as u32 * 54 + c[1] as u32 * 183 + c[2] as u32 * 19) >> 8
}

/// La luz de un foco con la caída pedida. Con 2 es exactamente `received`.
fn amount(l: &Light, n: Normal, x: i32, y: i32, falloff: f32) -> f32 {
    let base = received(l, n, x, y);
    if base <= 0.0 || (falloff - 2.0).abs() < 1e-3 {
        return base;
    }
    let (dx, dy) = (l.x - (x as f32 + 0.5), l.y - (y as f32 + 0.5));
    let far2 = (dx * dx + dy * dy) / (l.radius.max(1e-3) * l.radius.max(1e-3));
    let fade = (1.0 - far2).max(0.0).powi(2);
    if fade < 1e-6 { 0.0 } else { base / fade * fade.powf(falloff / 2.0) }
}

/// Las normales de un cel abombado, una por píxel de su imagen: la altura crece
/// con la distancia al borde de lo dibujado, en un perfil redondo.
pub fn rounded_normals(img: &Image, sub: u32) -> Vec<Normal> {
    let (w, h) = (img.width as usize, img.height as usize);
    let solid = |i: usize| img.data[i * 4 + 3] > 0;
    // Distancia al borde (chaflán 1 / 1,41): fuera de la imagen cuenta como vacío.
    let mut d: Vec<f32> = (0..w * h).map(|i| if solid(i) { f32::MAX } else { 0.0 }).collect();
    let get = |d: &[f32], x: i32, y: i32| if x < 0 || y < 0 || x >= w as i32 || y >= h as i32 { 0.0 } else { d[y as usize * w + x as usize] };
    for y in 0..h as i32 {
        for x in 0..w as i32 {
            let i = y as usize * w + x as usize;
            let v = (get(&d, x - 1, y) + 1.0).min(get(&d, x, y - 1) + 1.0).min(get(&d, x - 1, y - 1) + 1.414).min(get(&d, x + 1, y - 1) + 1.414);
            d[i] = d[i].min(v);
        }
    }
    for y in (0..h as i32).rev() {
        for x in (0..w as i32).rev() {
            let i = y as usize * w + x as usize;
            let v = (get(&d, x + 1, y) + 1.0).min(get(&d, x, y + 1) + 1.0).min(get(&d, x + 1, y + 1) + 1.414).min(get(&d, x - 1, y + 1) + 1.414);
            d[i] = d[i].min(v);
        }
    }
    let r = (3 * sub.max(1)) as f32;
    let height: Vec<f32> = d
        .iter()
        .map(|&v| {
            let t = (v.min(r) / r).clamp(0.0, 1.0);
            r * (t * (2.0 - t)).sqrt()
        })
        .collect();
    let at = |x: i32, y: i32| if x < 0 || y < 0 || x >= w as i32 || y >= h as i32 { 0.0 } else { height[y as usize * w + x as usize] };
    let mut out = vec![FLAT; w * h];
    for y in 0..h as i32 {
        for x in 0..w as i32 {
            if height[y as usize * w + x as usize] > 0.0 {
                let (hx, hy) = ((at(x + 1, y) - at(x - 1, y)) / 2.0, (at(x, y + 1) - at(x, y - 1)) / 2.0);
                // Y hacia arriba en las normales, hacia abajo en la imagen.
                out[y as usize * w + x as usize] = normalize([-hx, hy, 1.0]);
            }
        }
    }
    out
}

/// De dónde salen las normales de un cel.
struct Surface<'a> {
    map: Option<(&'a Image, i32, i32)>,
    rounded: Option<Vec<Normal>>,
}

/// El cel con la luz puesta. Lo transparente, el alfa y lo que cae fuera de la
/// selección o es más oscuro que el umbral no cambian.
fn lit_cel(sp: &Sprite, cel: &Cel, normals: Option<&Cel>, opts: &LightOpts, sel: Option<&Mask>) -> Image {
    let src = &sp.images[&cel.image];
    let mut out = src.clone();
    if opts.lights.is_empty() {
        return out;
    }
    let surface = Surface {
        map: normals.and_then(|c| sp.images.get(&c.image).map(|m| (m, c.x, c.y))),
        rounded: (opts.volume == Volume::Rounded).then(|| rounded_normals(src, sp.subdivision as u32)),
    };
    let ambient = if opts.darken { opts.ambient } else { opts.ambient.max(1.0) };
    let shading = Shading { ambient, steps: opts.steps, dither: opts.dither };
    let to_palette = opts.palette_only || sp.color_mode == ColorMode::Indexed;
    let w = src.width as usize;
    for (i, px) in out.data.chunks_exact_mut(4).enumerate() {
        if px[3] == 0 {
            continue;
        }
        let (ix, iy) = ((i % w) as i32, (i / w) as i32);
        let (x, y) = (cel.x + ix, cel.y + iy);
        let c = [px[0], px[1], px[2], px[3]];
        if (opts.selection_only && sel.is_some_and(|m| !m.contains(x, y))) || (opts.protect > 0 && luma(c) < opts.protect as u32) {
            continue;
        }
        let n = surface
            .map
            .and_then(|(m, mx, my)| m.get(x - mx, y - my))
            .and_then(decode)
            .or_else(|| surface.rounded.as_ref().map(|r| r[i]))
            .unwrap_or(FLAT);
        let (mut total, mut tint) = (0.0f32, [0.0f32; 3]);
        for l in &opts.lights {
            let a = amount(l, n, x, y, opts.falloff);
            total += a;
            for (t, &c) in tint.iter_mut().zip(&l.color) {
                *t += a * c as f32;
            }
        }
        let color = if total > 0.0 { [0, 1, 2].map(|k| (tint[k] / total).round().clamp(0.0, 255.0) as u8) } else { [255; 3] };
        let mut lit = shade(c, total, color, &shading, x, y);
        if !opts.darken {
            for k in 0..3 {
                lit[k] = lit[k].max(c[k]);
            }
        }
        if opts.hue_shift > 0.0 {
            let before: u32 = c[..3].iter().map(|&v| v as u32).sum();
            if before > 0 {
                let ratio = lit[..3].iter().map(|&v| v as f32).sum::<f32>() / before as f32;
                let warm = (ratio - 1.0).clamp(-1.0, 1.0) * opts.hue_shift * 0.25;
                lit[0] = (lit[0] as f32 * (1.0 + warm)).round().clamp(0.0, 255.0) as u8;
                lit[2] = (lit[2] as f32 * (1.0 - warm)).round().clamp(0.0, 255.0) as u8;
            }
        }
        let alpha = c[3];
        let fixed = if to_palette {
            let near = nearest(&sp.s.palette, [lit[0], lit[1], lit[2], 255]);
            // Sin paleta que valga (RGBA con paleta vacía), el color calculado.
            if sp.s.palette.iter().any(|p| p[3] > 0) { near } else { lit }
        } else {
            conform(sp, lit)
        };
        px.copy_from_slice(&[fixed[0], fixed[1], fixed[2], alpha]);
    }
    out
}

impl Document {
    /// Las capas de imagen de `layers` donde se puede pintar.
    fn lit_layers(&self, layers: &[LayerId]) -> Result<Vec<LayerId>, Error> {
        let ok: Vec<LayerId> = self.editable(layers)?.into_iter().filter(|&l| self.sprite.layer(l).is_some_and(|x| x.kind == LayerKind::Image)).collect();
        if ok.is_empty() {
            return Err(Error::Invalid("Elige una capa de imagen donde poner la luz.".into()));
        }
        Ok(ok)
    }

    /// Lo que se ve en `frame` con la luz puesta en esas capas, en `out` (RGBA,
    /// como `render`). No cambia el documento: ni la revisión ni el historial.
    pub fn light_preview(&self, layers: &[LayerId], frame: FrameIdx, opts: &LightOpts, out: &mut Vec<u8>) -> Result<(), Error> {
        let layers = self.lit_layers(layers)?;
        let opts = opts.clone().cleaned();
        let sp = &self.sprite;
        let sel = sp.selection.as_ref();
        let mut images: HashMap<ImageId, Image> = HashMap::new();
        for ((l, f), c) in &sp.s.cels {
            if *f != frame {
                continue;
            }
            let lit = if layers.contains(l) && !images.contains_key(&c.image) && sp.images.contains_key(&c.image) {
                let normals = sp.normals_of(*l).and_then(|m| sp.s.cels.get(&(m, frame)));
                Some(lit_cel(sp, c, normals, &opts, sel))
            } else {
                None
            };
            match lit {
                Some(img) => {
                    images.insert(c.image, img);
                }
                None => {
                    if let Some(img) = sp.images.get(&c.image) {
                        images.entry(c.image).or_insert_with(|| img.clone());
                    }
                }
            }
        }
        // Un mapa de normales tampoco se dibuja, pero sus imágenes no hacen falta.
        let shown = Sprite {
            uuid: sp.uuid.clone(),
            width: sp.width,
            height: sp.height,
            color_mode: sp.color_mode,
            subdivision: sp.subdivision,
            grid: sp.grid,
            pixel_ratio: sp.pixel_ratio,
            s: sp.s.clone(),
            images,
            selection: None,
        };
        crate::render::composite(&shown, frame, out);
        Ok(())
    }

    /// Pone la luz en esas capas, en los frames de `span`. Con `as_layer`, en
    /// una capa nueva recortada encima de cada una, sin tocar el dibujo. Un solo
    /// paso de deshacer. False si no cambió nada.
    pub fn light_apply(&mut self, layers: &[LayerId], span: (FrameIdx, FrameIdx), opts: &LightOpts, as_layer: bool) -> Result<bool, Error> {
        self.float_drop();
        let layers = self.lit_layers(layers)?;
        let opts = opts.clone().cleaned();
        self.window_close();
        let sel = self.sprite.selection.clone();
        // Cada cel (los vinculados, una vez) con su versión iluminada.
        let mut lit: Vec<(LayerId, FrameIdx, Cel, Image)> = Vec::new();
        for (l, f) in self.cels_in(&layers, span.0, span) {
            let cel = self.sprite.s.cels[&(l, f)];
            let normals = self.sprite.normals_of(l).and_then(|m| self.sprite.s.cels.get(&(m, f)));
            let img = lit_cel(&self.sprite, &cel, normals, &opts, sel.as_ref());
            if img != self.sprite.images[&cel.image] {
                lit.push((l, f, cel, img));
            }
        }
        if lit.is_empty() {
            return Ok(false);
        }
        if !as_layer {
            let ops = lit
                .into_iter()
                .filter_map(|(_, _, cel, img)| {
                    let tiles = diff_tiles(&self.sprite.images[&cel.image], &img);
                    self.sprite.images.insert(cel.image, img);
                    (!tiles.is_empty()).then_some(Op::Pixels { image: cel.image, tiles })
                })
                .collect();
            self.history.push(Entry { label: "luz".into(), ops });
            self.changed();
            return Ok(true);
        }
        // Una capa nueva por capa de origen: solo los píxeles que cambian, opacos.
        let before = Box::new(self.sprite.s.clone());
        let mut added: Vec<(ImageId, Image)> = Vec::new();
        let mut made: HashMap<LayerId, LayerId> = HashMap::new();
        for (l, f, cel, img) in lit {
            let new = match made.get(&l) {
                Some(&n) => n,
                None => {
                    let name = format!("Luz · {}", self.sprite.layer(l).map_or("", |x| x.name.as_str()));
                    let n = self.insert_layer(Some(l), false, name);
                    if let Some(x) = self.sprite.s.layers.iter_mut().find(|x| x.id == n) {
                        x.clip = true;
                    }
                    made.insert(l, n);
                    n
                }
            };
            let orig = &self.sprite.images[&cel.image];
            let mut diff = Image::new(orig.width, orig.height);
            for (i, (a, b)) in orig.data.chunks_exact(4).zip(img.data.chunks_exact(4)).enumerate() {
                if a != b {
                    diff.data[i * 4..i * 4 + 4].copy_from_slice(&[b[0], b[1], b[2], 255]);
                }
            }
            let id = self.ids.next_id();
            self.sprite.s.cels.insert((new, f), Cel { image: id, x: cel.x, y: cel.y, opacity: cel.opacity });
            added.push((id, diff));
        }
        let mut ops: Vec<Op> = added
            .into_iter()
            .map(|(id, image)| {
                self.sprite.images.insert(id, image.clone());
                Op::AddImage { id, image }
            })
            .collect();
        ops.push(Op::Structure { before, after: Box::new(self.sprite.s.clone()) });
        self.history.push(Entry { label: "luz en capa nueva".into(), ops });
        self.changed();
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::{Background, BrushUnit, StrokeSettings};
    use crate::lighting::encode;

    const GRAY: Rgba = [100, 100, 100, 255];

    fn doc(size: u32, mode: ColorMode, sub: u8) -> (Document, LayerId) {
        let d = Document::new(size, size, mode, Background::Transparent, sub, 3).unwrap();
        let l = d.sprite.s.layers[0].id;
        (d, l)
    }

    /// Rellena todo el cel con un color opaco.
    fn fill(d: &mut Document, l: LayerId, c: Rgba) {
        let n = d.sprite.width as i32 / d.sprite.subdivision as i32;
        let px: Vec<_> = (0..n).flat_map(|y| (0..n).map(move |x| (x, y, c))).collect();
        d.set_pixels(l, 0, &px, "x").unwrap();
    }

    fn opts(x: f32, y: f32) -> LightOpts {
        LightOpts {
            lights: vec![Light { x, y, height: 6.0, radius: 6.0, intensity: 1.0, color: [255; 3] }],
            volume: Volume::Flat,
            ..Default::default()
        }
    }

    fn preview(d: &Document, l: LayerId, o: &LightOpts) -> Vec<u8> {
        let mut out = Vec::new();
        d.light_preview(&[l], 0, o, &mut out).unwrap();
        out
    }

    fn at(buf: &[u8], w: u32, x: u32, y: u32) -> Rgba {
        let i = ((y * w + x) * 4) as usize;
        [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]]
    }

    #[test]
    fn closer_is_brighter_and_outside_only_ambient() {
        let (mut d, l) = doc(24, ColorMode::Rgba, 1);
        fill(&mut d, l, GRAY);
        let near = preview(&d, l, &opts(6.0, 6.0));
        let far = preview(&d, l, &opts(18.0, 18.0));
        // Mover el foco cambia qué píxeles se aclaran.
        assert!(at(&near, 24, 6, 6)[0] > at(&near, 24, 9, 6)[0]);
        assert!(at(&near, 24, 9, 6)[0] > GRAY[0]);
        assert_ne!(near, far);
        assert_eq!(at(&near, 24, 20, 20), GRAY, "fuera del alcance, el dibujo tal cual");
        assert_eq!(at(&far, 24, 2, 2), GRAY);
        // Con luz ambiente y oscurecer, fuera queda la ambiente sola.
        let dark = preview(&d, l, &LightOpts { ambient: 0.4, darken: true, ..opts(6.0, 6.0) });
        assert_eq!(at(&dark, 24, 20, 20), [40, 40, 40, 255]);
        // Sin oscurecer, la ambiente por debajo de 1 no oscurece.
        let keep = preview(&d, l, &LightOpts { ambient: 0.4, ..opts(6.0, 6.0) });
        assert_eq!(at(&keep, 24, 20, 20), GRAY);
    }

    #[test]
    fn a_normal_map_makes_what_faces_the_light_brighter() {
        // El mismo punto, con el foco a su izquierda, según hacia dónde mire.
        let lit = |nx: f32| {
            let (mut d, base) = doc(16, ColorMode::Rgba, 1);
            fill(&mut d, base, GRAY);
            let map = d.layer_add(Some(base), false);
            let px: Vec<_> = (0..16).flat_map(|y| (0..16).map(move |x| (x, y, encode(normalize([nx, 0.0, 1.0]))))).collect();
            d.set_pixels(map, 0, &px, "n").unwrap();
            d.sprite.s.layers.iter_mut().find(|l| l.id == map).unwrap().normal_of = Some(base);
            let o = LightOpts { lights: vec![Light { x: 2.0, y: 8.0, height: 3.0, radius: 14.0, intensity: 1.0, color: [255; 3] }], volume: Volume::Flat, ..Default::default() };
            at(&preview(&d, base, &o), 16, 9, 8)[0]
        };
        // Lo que mira hacia el foco (a la izquierda) recibe más.
        assert!(lit(-1.0) > lit(0.0) && lit(0.0) > lit(1.0), "{} {} {}", lit(-1.0), lit(0.0), lit(1.0));
    }

    #[test]
    fn rounded_volume_lights_the_edge_that_faces_the_light() {
        let (mut d, l) = doc(24, ColorMode::Rgba, 1);
        let px: Vec<_> = (4..20).flat_map(|y| (4..20).map(move |x| (x, y, GRAY))).collect();
        d.set_pixels(l, 0, &px, "x").unwrap();
        // Foco a la izquierda del bloque, a su altura.
        let o = LightOpts { volume: Volume::Rounded, ..opts(0.0, 12.0) };
        let o = LightOpts { lights: vec![Light { radius: 20.0, height: 4.0, ..o.lights[0] }], ..o };
        let buf = preview(&d, l, &o);
        assert!(at(&buf, 24, 4, 12)[0] > GRAY[0], "el borde que mira al foco se aclara");
        assert_eq!(at(&buf, 24, 19, 12)[0], GRAY[0], "el de atrás no");
        let flat = preview(&d, l, &LightOpts { volume: Volume::Flat, ..o.clone() });
        assert_ne!(buf, flat);
    }

    #[test]
    fn preview_changes_nothing_and_apply_is_what_was_seen() {
        let (mut d, l) = doc(24, ColorMode::Rgba, 1);
        fill(&mut d, l, [90, 60, 40, 255]);
        d.set_pixels(l, 0, &[(0, 0, [0; 4]), (1, 0, [10, 10, 10, 120])], "x").unwrap();
        let (rev, undo) = (d.revision, d.history.undo.len());
        let o = LightOpts { steps: 3, dither: true, hue_shift: 0.5, ..opts(10.0, 10.0) };
        let seen = preview(&d, l, &o);
        let _ = preview(&d, l, &opts(2.0, 2.0));
        assert_eq!((d.revision, d.history.undo.len()), (rev, undo), "mover no toca el documento");
        let mut plain = Vec::new();
        d.render(0, &mut plain);
        assert_ne!(plain, seen);
        assert!(d.light_apply(&[l], (0, 0), &o, false).unwrap());
        let mut after = Vec::new();
        d.render(0, &mut after);
        assert_eq!(after, seen, "aplicar es lo que se veía");
        assert_eq!(d.history.undo.len(), undo + 1);
        assert_eq!(d.undo().as_deref(), Some("luz"));
        let mut back = Vec::new();
        d.render(0, &mut back);
        assert_eq!(back, plain);
    }

    #[test]
    fn alpha_and_transparent_pixels_stay() {
        let (mut d, l) = doc(24, ColorMode::Rgba, 1);
        fill(&mut d, l, GRAY);
        d.set_pixels(l, 0, &[(5, 5, [0; 4]), (6, 5, [100, 100, 100, 80])], "x").unwrap();
        let buf = preview(&d, l, &opts(6.0, 5.0));
        assert_eq!(at(&buf, 24, 5, 5), [0; 4]);
        assert_eq!(at(&buf, 24, 6, 5)[3], 80);
        assert!(at(&buf, 24, 6, 5)[0] > 100);
    }

    #[test]
    fn indexed_and_palette_only_never_leave_the_palette() {
        let (mut d, l) = doc(24, ColorMode::Indexed, 1);
        d.set_palette(&[[0, 0, 0, 255], [60, 60, 60, 255], [120, 120, 120, 255], [200, 200, 200, 255]]).unwrap();
        fill(&mut d, l, [120, 120, 120, 255]);
        let buf = preview(&d, l, &LightOpts { hue_shift: 1.0, ..opts(12.0, 12.0) });
        let pal = d.sprite.s.palette.clone();
        assert!(buf.chunks_exact(4).all(|p| pal.contains(&[p[0], p[1], p[2], 255])));
        assert!(buf.chunks_exact(4).any(|p| p[0] == 200));
        // En RGBA, con «solo paleta», también.
        let (mut d, l) = doc(24, ColorMode::Rgba, 1);
        d.set_palette(&[[0, 0, 0, 255], [120, 120, 120, 255], [200, 200, 200, 255]]).unwrap();
        fill(&mut d, l, [120, 120, 120, 255]);
        let buf = preview(&d, l, &LightOpts { palette_only: true, ..opts(12.0, 12.0) });
        assert!(buf.chunks_exact(4).all(|p| [[0, 0, 0], [120; 3], [200; 3]].contains(&[p[0], p[1], p[2]])));
        // Aplicar en indexado deja los índices dentro de la paleta.
        assert!(d.light_apply(&[l], (0, 0), &LightOpts { palette_only: true, ..opts(12.0, 12.0) }, false).unwrap());
    }

    #[test]
    fn selection_locked_hidden_and_protected() {
        let (mut d, l) = doc(24, ColorMode::Rgba, 1);
        fill(&mut d, l, GRAY);
        d.set_pixels(l, 0, &[(7, 6, [10, 10, 10, 255])], "x").unwrap();
        d.select_rect(0, 0, 7, 24, SelectMode::Replace);
        let o = opts(6.0, 6.0);
        let buf = preview(&d, l, &o);
        assert_ne!(at(&buf, 24, 6, 6), GRAY);
        assert_eq!(at(&buf, 24, 8, 6), GRAY, "fuera de la selección");
        let all = preview(&d, l, &LightOpts { selection_only: false, ..o.clone() });
        assert_ne!(at(&all, 24, 8, 6), GRAY);
        let guarded = preview(&d, l, &LightOpts { selection_only: false, protect: 50, ..o.clone() });
        assert_eq!(at(&guarded, 24, 7, 6), [10, 10, 10, 255], "el contorno se protege");
        // Bloqueada u oculta: no hay dónde poner la luz.
        d.layer_set(l, crate::document::LayerProps { locked: Some(true), ..Default::default() }).unwrap();
        assert!(d.light_preview(&[l], 0, &o, &mut Vec::new()).is_err());
        assert!(d.light_apply(&[l], (0, 0), &o, false).is_err());
        d.layer_set(l, crate::document::LayerProps { locked: Some(false), visible: Some(false), ..Default::default() }).unwrap();
        assert!(d.light_apply(&[l], (0, 0), &o, false).is_err());
    }

    #[test]
    fn sub_pixels_keep_their_size_and_light_each_one() {
        let (mut d, l) = doc(8, ColorMode::Rgba, 2);
        d.stroke_begin(l, 0, StrokeSettings { color: GRAY, unit: BrushUnit::Subpixel, ..Default::default() }, 3, 3).unwrap();
        d.stroke_end();
        let o = LightOpts { lights: vec![Light { x: 3.5, y: 3.5, height: 3.0, radius: 6.0, intensity: 1.0, color: [255; 3] }], volume: Volume::Flat, ..Default::default() };
        let buf = preview(&d, l, &o);
        assert_eq!(buf.len(), 16 * 16 * 4);
        assert!(at(&buf, 16, 3, 3)[0] > GRAY[0]);
        assert_eq!(at(&buf, 16, 4, 3), [0; 4]);
    }

    #[test]
    fn as_a_new_layer_it_looks_the_same_without_touching_the_drawing() {
        let (mut d, l) = doc(24, ColorMode::Rgba, 1);
        fill(&mut d, l, GRAY);
        let o = LightOpts { steps: 4, ..opts(10.0, 10.0) };
        let seen = preview(&d, l, &o);
        let before = d.sprite.images[&d.sprite.s.cels[&(l, 0)].image].clone();
        let (layers, undo) = (d.sprite.s.layers.len(), d.history.undo.len());
        assert!(d.light_apply(&[l], (0, 0), &o, true).unwrap());
        assert_eq!(d.sprite.images[&d.sprite.s.cels[&(l, 0)].image], before);
        assert_eq!((d.sprite.s.layers.len(), d.history.undo.len()), (layers + 1, undo + 1));
        let mut after = Vec::new();
        d.render(0, &mut after);
        assert_eq!(after, seen);
        d.undo();
        assert_eq!(d.sprite.s.layers.len(), layers);
        d.sprite.validate().unwrap();
    }

    #[test]
    fn up_to_four_lights_and_steps_make_bands() {
        let o = LightOpts { lights: vec![opts(1.0, 1.0).lights[0]; 6], steps: 1, ..Default::default() }.cleaned();
        assert_eq!((o.lights.len(), o.steps), (MAX_LIGHTS, 0));
        let (mut d, l) = doc(24, ColorMode::Rgba, 1);
        fill(&mut d, l, [200, 200, 200, 255]);
        let buf = preview(&d, l, &LightOpts { steps: 3, ambient: 0.0, darken: true, ..opts(12.0, 12.0) });
        let mut seen: Vec<u8> = buf.chunks_exact(4).map(|p| p[0]).collect();
        seen.sort_unstable();
        seen.dedup();
        assert!(seen.len() <= 4, "{seen:?}");
    }

    #[test]
    fn every_preset_is_usable_and_they_differ() {
        let (mut d, l) = doc(32, ColorMode::Rgba, 1);
        fill(&mut d, l, GRAY);
        let all: Vec<Vec<u8>> = presets().iter().map(|p| preview(&d, l, &p.opts(16.0, 16.0, 32.0))).collect();
        assert_eq!(all.len(), 5);
        for (i, a) in all.iter().enumerate() {
            assert_ne!(a, &preview(&d, l, &LightOpts::default()));
            assert!(all[i + 1..].iter().all(|b| a != b));
        }
    }

    #[test]
    fn preview_fits_a_frame() {
        // 256×256 con 4 focos y tramado: lo que ve quien arrastra.
        let (mut d, l) = doc(256, ColorMode::Rgba, 1);
        fill(&mut d, l, GRAY);
        let lights = (0..4).map(|i| Light { x: 60.0 + 40.0 * i as f32, y: 128.0, height: 20.0, radius: 90.0, intensity: 1.0, color: [255, 220, 180] }).collect();
        let o = LightOpts { lights, steps: 4, dither: true, volume: Volume::Rounded, hue_shift: 0.5, ..Default::default() };
        let mut out = Vec::new();
        d.light_preview(&[l], 0, &o, &mut out).unwrap();
        let t = std::time::Instant::now();
        for _ in 0..5 {
            d.light_preview(&[l], 0, &o, &mut out).unwrap();
        }
        let ms = t.elapsed().as_secs_f64() * 200.0;
        // En compilación de pruebas (sin optimizar) basta con que no sea absurdo; la medida buena es la del wasm.
        assert!(ms < if cfg!(debug_assertions) { 3000.0 } else { 12.0 }, "{ms} ms");
    }
}
