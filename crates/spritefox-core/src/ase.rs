//! Archivos `.ase`: se abren y se exportan.
//!
//! Escrito aquí a partir de cómo es el formato según su documentación pública.
//! Todo va en little-endian: una cabecera de 128 bytes y, por cada frame, otra
//! de 16 seguida de sus trozos (`u32` de tamaño, `u16` de tipo y datos).
//!
//! Lo que SpriteFox no tiene se dice en `Document::lost`; lo que el formato no tiene
//! (sub-píxeles, capas recortadas) se resuelve al exportar sin cambiar lo que
//! se ve.

use crate::cels::{align, crop};
use crate::document::Document;
use crate::format::FormatError;
use crate::frames_in::MAX_BYTES;
use crate::model::*;
use flate2::{read::ZlibDecoder, write::ZlibEncoder, Compression};
use std::collections::{BTreeMap, HashMap};
use std::io::{Read, Write};

const MAGIC: u16 = 0xA5E0;
const FRAME_MAGIC: u16 = 0xF1FA;

/// Tipos de trozo que se usan.
mod chunk {
    pub const OLD_PALETTE: u16 = 0x0004;
    pub const OLDER_PALETTE: u16 = 0x0011;
    pub const LAYER: u16 = 0x2004;
    pub const CEL: u16 = 0x2005;
    pub const CEL_EXTRA: u16 = 0x2006;
    pub const COLOR_PROFILE: u16 = 0x2007;
    pub const TAGS: u16 = 0x2018;
    pub const PALETTE: u16 = 0x2019;
    pub const USER_DATA: u16 = 0x2020;
    pub const SLICE: u16 = 0x2022;
    pub const TILESET: u16 = 0x2023;
}

/// Marcas de una capa.
mod flag {
    pub const VISIBLE: u16 = 1;
    pub const EDITABLE: u16 = 2;
    pub const BACKGROUND: u16 = 8;
    pub const CONTINUOUS: u16 = 16;
    pub const COLLAPSED: u16 = 32;
    pub const REFERENCE: u16 = 64;
}

/// Los modos de fusión, por su número en el archivo (el orden de `BlendMode`).
const BLENDS: [BlendMode; 19] = [
    BlendMode::Normal,
    BlendMode::Multiply,
    BlendMode::Screen,
    BlendMode::Overlay,
    BlendMode::Darken,
    BlendMode::Lighten,
    BlendMode::ColorDodge,
    BlendMode::ColorBurn,
    BlendMode::HardLight,
    BlendMode::SoftLight,
    BlendMode::Difference,
    BlendMode::Exclusion,
    BlendMode::Hue,
    BlendMode::Saturation,
    BlendMode::Color,
    BlendMode::Luminosity,
    BlendMode::Addition,
    BlendMode::Subtract,
    BlendMode::Divide,
];
const DIRECTIONS: [Direction; 4] = [Direction::Forward, Direction::Reverse, Direction::PingPong, Direction::PingPongReverse];

/// Los grupos dentro de grupos no pasan de aquí.
const MAX_DEPTH: usize = 64;

pub fn is_ase(bytes: &[u8]) -> bool {
    bytes.len() >= 128 && bytes[4..6] == MAGIC.to_le_bytes()
}

/* ───────────── Abrir ───────────── */

fn bad() -> FormatError {
    FormatError("El archivo .ase no es válido o está dañado.".into())
}

fn too_big() -> FormatError {
    FormatError("El sprite es demasiado grande para abrirlo.".into())
}

type Res<T> = Result<T, FormatError>;

/// Lectura que nunca se sale de los datos.
struct In<'a>(&'a [u8]);

impl<'a> In<'a> {
    fn take(&mut self, n: usize) -> Res<&'a [u8]> {
        if n > self.0.len() {
            return Err(bad());
        }
        let (a, b) = self.0.split_at(n);
        self.0 = b;
        Ok(a)
    }
    fn skip(&mut self, n: usize) -> Res<()> {
        self.take(n).map(|_| ())
    }
    fn u8(&mut self) -> Res<u8> {
        Ok(self.take(1)?[0])
    }
    fn u16(&mut self) -> Res<u16> {
        Ok(u16::from_le_bytes(self.take(2)?.try_into().unwrap()))
    }
    fn i16(&mut self) -> Res<i16> {
        Ok(self.u16()? as i16)
    }
    fn u32(&mut self) -> Res<u32> {
        Ok(u32::from_le_bytes(self.take(4)?.try_into().unwrap()))
    }
    fn rgba(&mut self) -> Res<Rgba> {
        Ok(self.take(4)?.try_into().unwrap())
    }
    fn text(&mut self) -> Res<String> {
        let n = self.u16()? as usize;
        Ok(String::from_utf8_lossy(self.take(n)?).into_owned())
    }
}

/// Descomprime exactamente `n` bytes.
fn inflate(data: &[u8], n: usize) -> Res<Vec<u8>> {
    let mut out = Vec::new();
    ZlibDecoder::new(data).take(n as u64).read_to_end(&mut out).map_err(|_| bad())?;
    if out.len() == n {
        Ok(out)
    } else {
        Err(bad())
    }
}

struct RawLayer {
    flags: u16,
    kind: u16,
    level: u16,
    blend: u16,
    opacity: u8,
    name: String,
    tileset: u32,
}

enum Content {
    Pixels { w: u32, h: u32, data: Vec<u8> },
    /// El mismo cel que en otro frame.
    Link(u32),
    Tiles { w: u32, h: u32, tiles: Vec<u32>, masks: Masks },
}

/// Qué bits de un tile son su número y cuáles dicen si va volteado.
#[derive(Clone, Copy)]
struct Masks {
    id: u32,
    flip_x: u32,
    flip_y: u32,
    flip_diagonal: u32,
}

struct RawCel {
    x: i32,
    y: i32,
    opacity: u8,
    content: Content,
}

struct Tileset {
    w: u32,
    h: u32,
    count: u32,
    /// El tile 0 es el hueco.
    zero_is_empty: bool,
    /// Uno debajo de otro; vacío si está en otro archivo.
    data: Vec<u8>,
}

#[derive(Default)]
struct Raw {
    durations: Vec<u16>,
    layers: Vec<RawLayer>,
    cels: BTreeMap<(u32, u32), RawCel>,
    /// Dónde va de verdad un cel, con decimales y escala: x, y, ancho, alto.
    bounds: HashMap<(u32, u32), [f64; 4]>,
    tilesets: HashMap<u32, Tileset>,
    palette: Vec<Rgba>,
    tags: Vec<Tag>,
    slices: bool,
    reordered: bool,
}

struct Reader {
    raw: Raw,
    bytes_per_pixel: usize,
    /// Bytes que aún se pueden descomprimir.
    budget: u64,
    /// La paleta nueva manda sobre las antiguas.
    new_palette: bool,
    /// Siguiente etiqueta que espera su color.
    tag_color: Option<usize>,
    last_cel: Option<(u32, u32)>,
}

impl Reader {
    fn spend(&mut self, w: u32, h: u32) -> Res<usize> {
        let n = w as u64 * h as u64 * 4;
        self.budget = self.budget.checked_sub(n).ok_or_else(too_big)?;
        Ok((n / 4) as usize)
    }

    fn chunk(&mut self, kind: u16, mut d: In, frame: u32, ids: &mut Ids) -> Res<()> {
        let tag_color = if kind == chunk::USER_DATA { self.tag_color.take() } else { None };
        if kind != chunk::USER_DATA {
            self.tag_color = None;
        }
        match kind {
            chunk::LAYER => {
                let (flags, kind, level) = (d.u16()?, d.u16()?, d.u16()?);
                d.skip(4)?;
                let (blend, opacity) = (d.u16()?, d.u8()?);
                d.skip(3)?;
                let name = d.text()?;
                let tileset = if kind == 2 { d.u32()? } else { 0 };
                self.raw.layers.push(RawLayer { flags, kind, level, blend, opacity, name, tileset });
            }
            chunk::CEL => self.cel(d, frame)?,
            chunk::CEL_EXTRA => {
                if let (Some(cel), 1) = (self.last_cel, d.u32()? & 1) {
                    let mut fixed = || d.u32().map(|v| v as i32 as f64 / 65536.0);
                    self.raw.bounds.insert(cel, [fixed()?, fixed()?, fixed()?, fixed()?]);
                }
            }
            chunk::PALETTE => {
                let size = d.u32()?.min(256) as usize;
                let (first, last) = (d.u32()?, d.u32()?);
                d.skip(8)?;
                if !self.new_palette {
                    self.new_palette = true;
                    self.raw.palette.clear();
                }
                self.raw.palette.resize(size, [0, 0, 0, 255]);
                for i in first..=last.min(255) {
                    let named = d.u16()? & 1 != 0;
                    let c = d.rgba()?;
                    if named {
                        d.text()?;
                    }
                    if let Some(p) = self.raw.palette.get_mut(i as usize) {
                        *p = c;
                    }
                }
            }
            chunk::OLD_PALETTE | chunk::OLDER_PALETTE if !self.new_palette => {
                let packets = d.u16()?;
                let mut i = 0usize;
                for _ in 0..packets {
                    i += d.u8()? as usize;
                    let n = match d.u8()? {
                        0 => 256,
                        n => n as usize,
                    };
                    for _ in 0..n {
                        let mut c = [d.u8()?, d.u8()?, d.u8()?, 255];
                        if kind == chunk::OLDER_PALETTE {
                            // De 0 a 63.
                            for v in &mut c[..3] {
                                *v = (*v as u32 * 255 / 63).min(255) as u8;
                            }
                        }
                        if i < 256 {
                            if self.raw.palette.len() <= i {
                                self.raw.palette.resize(i + 1, [0, 0, 0, 255]);
                            }
                            self.raw.palette[i] = c;
                        }
                        i += 1;
                    }
                }
            }
            chunk::TAGS => {
                let n = d.u16()?;
                d.skip(8)?;
                let first = self.raw.tags.len();
                for _ in 0..n {
                    let (from, to, dir, repeat) = (d.u16()? as u32, d.u16()? as u32, d.u8()?, d.u16()?);
                    d.skip(6)?;
                    let rgb = d.take(3)?;
                    d.skip(1)?;
                    self.raw.tags.push(Tag {
                        uuid: ids.uuid(),
                        name: d.text()?,
                        from,
                        to,
                        direction: DIRECTIONS.get(dir as usize).copied().unwrap_or(Direction::Forward),
                        repeat,
                        color: [rgb[0], rgb[1], rgb[2], 255],
                    });
                }
                self.tag_color = (n > 0).then_some(first);
            }
            chunk::USER_DATA => {
                if let Some(i) = tag_color {
                    let flags = d.u32()?;
                    if flags & 1 != 0 {
                        d.text()?;
                    }
                    if flags & 2 != 0 {
                        let c = d.rgba()?;
                        self.raw.tags[i].color = [c[0], c[1], c[2], 255];
                    }
                    self.tag_color = (i + 1 < self.raw.tags.len()).then_some(i + 1);
                }
            }
            chunk::TILESET => {
                let (id, flags, count) = (d.u32()?, d.u32()?, d.u32()?);
                let (w, h) = (d.u16()? as u32, d.u16()? as u32);
                d.skip(16)?;
                d.text()?;
                if flags & 1 != 0 {
                    d.skip(8)?;
                }
                let mut data = Vec::new();
                if flags & 2 != 0 {
                    let n = d.u32()? as usize;
                    let px = self.spend(w, h.checked_mul(count).ok_or_else(too_big)?)?;
                    data = inflate(d.take(n)?, px * self.bytes_per_pixel)?;
                }
                self.raw.tilesets.insert(id, Tileset { w, h, count, zero_is_empty: flags & 4 != 0, data });
            }
            chunk::SLICE => self.raw.slices = true,
            _ => {}
        }
        Ok(())
    }

    fn cel(&mut self, mut d: In, frame: u32) -> Res<()> {
        let layer = d.u16()? as u32;
        let (x, y) = (d.i16()? as i32, d.i16()? as i32);
        let opacity = d.u8()?;
        let kind = d.u16()?;
        if d.i16()? != 0 {
            self.raw.reordered = true;
        }
        d.skip(5)?;
        let content = match kind {
            1 => Content::Link(d.u16()? as u32),
            0 | 2 => {
                let (w, h) = (d.u16()? as u32, d.u16()? as u32);
                let n = self.spend(w, h)? * self.bytes_per_pixel;
                let data = if kind == 0 { d.take(n)?.to_vec() } else { inflate(d.0, n)? };
                Content::Pixels { w, h, data }
            }
            3 => {
                let (w, h, bits) = (d.u16()? as u32, d.u16()? as u32, d.u16()?);
                let masks = Masks { id: d.u32()?, flip_x: d.u32()?, flip_y: d.u32()?, flip_diagonal: d.u32()? };
                d.skip(10)?;
                let size = match bits {
                    8 | 16 | 32 => bits as usize / 8,
                    _ => return Err(bad()),
                };
                let n = self.spend(w, h)?;
                let tile = |b: &[u8]| b.iter().rev().fold(0u32, |v, &x| v << 8 | x as u32);
                let tiles = inflate(d.0, n * size)?.chunks_exact(size).map(tile).collect();
                Content::Tiles { w, h, tiles, masks }
            }
            _ => return Ok(()),
        };
        self.last_cel = Some((layer, frame));
        self.raw.cels.insert((layer, frame), RawCel { x, y, opacity, content });
        Ok(())
    }
}

/// Los píxeles del archivo, en RGBA. `clear` es el índice transparente, si lo hay.
fn to_rgba(data: &[u8], bytes_per_pixel: usize, palette: &[Rgba], clear: Option<u8>) -> Vec<u8> {
    let mut out = Vec::with_capacity(data.len() / bytes_per_pixel * 4);
    for p in data.chunks_exact(bytes_per_pixel) {
        let c = match bytes_per_pixel {
            4 => [p[0], p[1], p[2], p[3]],
            2 => [p[0], p[0], p[0], p[1]],
            _ if Some(p[0]) == clear => TRANSPARENT,
            _ => palette.get(p[0] as usize).copied().unwrap_or(TRANSPARENT),
        };
        out.extend_from_slice(if c[3] == 0 { &TRANSPARENT } else { &c });
    }
    out
}

/// Un mapa de tiles, dibujado.
fn draw_tiles(w: u32, h: u32, tiles: &[u32], m: Masks, set: &Tileset, pixels: &Image) -> Image {
    let mut out = Image::new(w * set.w, h * set.h);
    for (i, &t) in tiles.iter().enumerate() {
        let id = t & m.id;
        if id >= set.count || (id == 0 && set.zero_is_empty) || t == u32::MAX {
            continue;
        }
        let (cx, cy) = ((i as u32 % w) * set.w, (i as u32 / w) * set.h);
        for y in 0..set.h {
            for x in 0..set.w {
                let (mut sx, mut sy) = (x, y);
                if t & m.flip_x != 0 {
                    sx = set.w - 1 - sx;
                }
                if t & m.flip_y != 0 {
                    sy = set.h - 1 - sy;
                }
                if t & m.flip_diagonal != 0 {
                    (sx, sy) = (sy.min(set.w - 1), sx.min(set.h - 1));
                }
                if let Some(c) = pixels.get(sx as i32, (id * set.h + sy) as i32) {
                    out.set((cx + x) as i32, (cy + y) as i32, c);
                }
            }
        }
    }
    out
}

pub fn open(bytes: &[u8], seed: u64) -> Res<Document> {
    let mut ids = Ids::new(seed);
    let mut d = In(bytes);
    d.skip(4)?;
    if d.u16()? != MAGIC {
        return Err(bad());
    }
    let frames = d.u16()? as u32;
    let (w, h) = (d.u16()? as u32, d.u16()? as u32);
    let (bytes_per_pixel, color_mode) = match d.u16()? {
        32 => (4, ColorMode::Rgba),
        16 => (2, ColorMode::Grayscale),
        8 => (1, ColorMode::Indexed),
        _ => return Err(bad()),
    };
    let flags = d.u32()?;
    let speed = d.u16()?;
    d.skip(8)?;
    let clear = d.u8()?;
    d.skip(3 + 2)?;
    let ratio = (d.u8()?, d.u8()?);
    d.skip(4)?;
    let grid = (d.u16()? as u32, d.u16()? as u32);
    d.skip(84)?;
    if frames == 0 || w == 0 || h == 0 {
        return Err(bad());
    }

    let mut r = Reader { raw: Raw::default(), bytes_per_pixel, budget: MAX_BYTES, new_palette: false, tag_color: None, last_cel: None };
    for f in 0..frames {
        let size = d.u32()? as usize;
        let mut body = In(d.take(size.checked_sub(4).ok_or_else(bad)?)?);
        if body.u16()? != FRAME_MAGIC {
            return Err(bad());
        }
        let old = body.u16()? as u32;
        let ms = body.u16()?;
        body.skip(2)?;
        let new = body.u32()?;
        r.raw.durations.push([ms, speed, 100].into_iter().find(|&t| t > 0).unwrap());
        for _ in 0..if new == 0 { old } else { new } {
            let size = body.u32()? as usize;
            let kind = body.u16()?;
            let data = body.take(size.checked_sub(6).ok_or_else(bad)?)?;
            r.chunk(kind, In(data), f, &mut ids)?;
        }
    }
    let raw = r.raw;

    // Cada imagen acaba ocupando el lienzo entero.
    let images_n = raw.cels.values().filter(|c| !matches!(c.content, Content::Link(_))).count().max(1) as u64;
    if (w as u64 * h as u64 * 4).saturating_mul(images_n) > MAX_BYTES {
        return Err(too_big());
    }

    let mut lost: Vec<&'static str> = Vec::new();
    let mut note = |on: bool, what: &'static str| {
        if on && !lost.contains(&what) {
            lost.push(what);
        }
    };
    let pixel_ratio = crate::ratio::known(ratio);
    note(pixel_ratio.is_none(), "la relación de aspecto de los píxeles");
    note(raw.slices, "las zonas con nombre (slices)");
    note(raw.reordered, "el orden propio de algunos cels");

    // Las capas de referencia tienen una sola imagen, en todos los frames.
    let mut guides: HashMap<u32, (crate::reference::Reference, u8)> = HashMap::new();
    for (&(l, f), c) in &raw.cels {
        if raw.layers.get(l as usize).is_none_or(|x| x.flags & flag::REFERENCE == 0 || x.kind != 0) {
            continue;
        }
        let Content::Pixels { w, h, data } = &c.content else { continue };
        if *w == 0 || *h == 0 {
            continue;
        }
        if guides.contains_key(&l) {
            note(true, "las demás imágenes de las capas de referencia");
            continue;
        }
        let png = crate::format::encode_png(&to_rgba(data, bytes_per_pixel, &raw.palette, Some(clear)), *w, *h)?;
        let mut r = crate::reference::Reference::new(png)?;
        r.set_place(raw.bounds.get(&(l, f)).copied().unwrap_or([c.x as f64, c.y as f64, *w as f64, *h as f64]));
        guides.insert(l, (r, c.opacity));
    }

    // Capas: de la lista con niveles a un árbol.
    let layer_ids: Vec<Option<LayerId>> = raw
        .layers
        .iter()
        .enumerate()
        .map(|(i, l)| {
            let i = i as u32;
            // Las de referencia, si tienen imagen.
            (l.flags & flag::REFERENCE == 0 || guides.contains_key(&i)).then(|| ids.next_id())
        })
        .collect();
    let mut open_groups: Vec<(u16, LayerId)> = Vec::new();
    let mut flat: Vec<Layer> = Vec::new();
    for (i, (l, id)) in raw.layers.iter().zip(&layer_ids).enumerate() {
        while open_groups.last().is_some_and(|g| g.0 >= l.level) {
            open_groups.pop();
        }
        let Some(id) = *id else { continue };
        let group = l.kind == 1;
        let parent = open_groups.last().map(|g| g.1);
        let is_background = l.flags & flag::BACKGROUND != 0 && l.flags & flag::REFERENCE == 0 && !group && flat.is_empty();
        // Archivos antiguos: la opacidad solo vale si lo dice la cabecera.
        let guide = guides.remove(&(i as u32));
        let mixes = !is_background && flags & if group { 2 } else { 1 } != 0;
        flat.push(Layer {
            id,
            uuid: ids.uuid(),
            parent,
            kind: if group { LayerKind::Group } else if guide.is_some() { LayerKind::Reference } else { LayerKind::Image },
            name: if l.name.is_empty() { format!("Capa {}", flat.len() + 1) } else { l.name.clone() },
            visible: l.flags & flag::VISIBLE != 0,
            locked: l.flags & flag::EDITABLE == 0,
            is_background,
            continuous: l.flags & flag::CONTINUOUS != 0,
            collapsed: l.flags & flag::COLLAPSED != 0,
            clip: false,
            onion_ignore: false,
            blend: if is_background || (group && !mixes) { BlendMode::Normal } else { BLENDS.get(l.blend as usize).copied().unwrap_or_default() },
            opacity: (if mixes { l.opacity } else { 255 } as u32 * guide.as_ref().map_or(255, |g| g.1) as u32 / 255) as u8,
            reference: guide.map(|g| g.0),
            tileset: None,
        });
        if group && open_groups.len() < MAX_DEPTH {
            open_groups.push((l.level, id));
        }
    }
    if !flat.iter().any(|l| l.kind == LayerKind::Image) {
        return Err(FormatError("El archivo no tiene ninguna capa que se pueda abrir.".into()));
    }
    let mut layers = Vec::new();
    place(None, &flat, &mut layers);

    // Píxeles.
    let mut cels: HashMap<(LayerId, FrameIdx), Cel> = HashMap::new();
    let mut images = HashMap::new();
    let mut total = 0u64;
    for (&(l, f), c) in &raw.cels {
        let (Some(Some(id)), Some(layer)) = (layer_ids.get(l as usize), raw.layers.get(l as usize)) else { continue };
        if layer.flags & flag::REFERENCE != 0 && layer.kind == 0 {
            continue;
        }
        let background = flat.iter().any(|x| x.id == *id && x.is_background);
        let clear = (!background).then_some(clear);
        let image = match &c.content {
            Content::Link(_) => continue,
            Content::Pixels { w, h, data } => Image { width: *w, height: *h, data: to_rgba(data, bytes_per_pixel, &raw.palette, clear) },
            Content::Tiles { w, h, tiles, masks } => {
                let Some(set) = raw.tilesets.get(&layer.tileset).filter(|s| !s.data.is_empty()) else {
                    note(true, "los tiles que están en otro archivo");
                    continue;
                };
                note(true, "los mapas de tiles (quedan como imágenes)");
                total = total.saturating_add(*w as u64 * *h as u64 * set.w as u64 * set.h as u64 * 4);
                if total > MAX_BYTES {
                    return Err(too_big());
                }
                let pixels = Image { width: set.w, height: set.h * set.count, data: to_rgba(&set.data, bytes_per_pixel, &raw.palette, clear) };
                draw_tiles(*w, *h, tiles, *masks, set, &pixels)
            }
        };
        if image.width == 0 || image.height == 0 {
            continue;
        }
        let key = ids.next_id();
        images.insert(key, image);
        cels.insert((*id, f), Cel { image: key, x: c.x, y: c.y, opacity: c.opacity });
    }
    // Los vinculados comparten imagen, sitio y opacidad con el suyo.
    for (&(l, f), c) in &raw.cels {
        let Some(Some(id)) = layer_ids.get(l as usize) else { continue };
        let mut content = &c.content;
        for _ in 0..frames {
            let Content::Link(to) = content else { break };
            if let Some(&cel) = cels.get(&(*id, *to)) {
                cels.insert((*id, f), cel);
                break;
            }
            match raw.cels.get(&(l, *to)) {
                Some(next) => content = &next.content,
                None => break,
            }
        }
    }

    let mut palette = raw.palette;
    // El hueco que hace de transparente no es un color.
    if color_mode == ColorMode::Indexed && palette.get(clear as usize).is_some_and(|c| c[3] == 0) {
        palette.remove(clear as usize);
    }
    if color_mode == ColorMode::Grayscale {
        let mut seen = std::collections::HashSet::new();
        palette = palette.into_iter().map(crate::color_mode::to_gray).filter(|c| seen.insert(*c)).collect();
    }
    if palette.is_empty() {
        palette = default_palette();
    }
    let tags = raw.tags.into_iter().filter(|t| t.from <= t.to && t.to < frames).collect();
    let sprite = Sprite {
        uuid: ids.uuid(),
        width: w,
        height: h,
        color_mode,
        subdivision: 1,
        pixel_ratio: pixel_ratio.unwrap_or((1, 1)),
        grid: if grid.0 > 0 && grid.1 > 0 { grid } else { (16, 16) },
        s: Structure {
            layers,
            frames: raw.durations.into_iter().map(|duration_ms| Frame { duration_ms }).collect(),
            cels,
            tags,
            palette,
            palette_groups: vec![],
            palettes: vec![],
            palette_at: 0,
            tilesets: vec![],
            grids: HashMap::new(),
        },
        images,
        selection: None,
    };
    sprite.validate().map_err(|_| bad())?;
    let mut doc = Document::from_sprite(sprite, ids);
    doc.lost = lost;
    Ok(doc)
}

/// De abajo arriba, con cada grupo detrás de lo suyo.
fn place(parent: Option<LayerId>, flat: &[Layer], out: &mut Vec<Layer>) {
    for l in flat.iter().filter(|l| l.parent == parent) {
        if l.kind == LayerKind::Group {
            place(Some(l.id), flat, out);
        }
        out.push(l.clone());
    }
}

/* ───────────── Exportar ───────────── */

#[derive(Default)]
struct Out(Vec<u8>);

impl Out {
    fn u8(&mut self, v: u8) -> &mut Self {
        self.0.push(v);
        self
    }
    fn u16(&mut self, v: u16) -> &mut Self {
        self.bytes(&v.to_le_bytes())
    }
    fn u32(&mut self, v: u32) -> &mut Self {
        self.bytes(&v.to_le_bytes())
    }
    fn bytes(&mut self, b: &[u8]) -> &mut Self {
        self.0.extend_from_slice(b);
        self
    }
    fn zeros(&mut self, n: usize) -> &mut Self {
        self.0.resize(self.0.len() + n, 0);
        self
    }
    /// Con decimales: 16 bits enteros y 16 de fracción.
    fn fixed(&mut self, v: f64) -> &mut Self {
        self.u32((v * 65536.0).round() as i32 as u32)
    }
    fn text(&mut self, s: &str) -> &mut Self {
        let mut n = s.len().min(u16::MAX as usize);
        while !s.is_char_boundary(n) {
            n -= 1;
        }
        self.u16(n as u16).bytes(&s.as_bytes()[..n])
    }
}

/// Un cel listo para escribir.
enum Ready {
    Link { frame: u16 },
    Image { x: i16, y: i16, opacity: u8, image: Image },
}

/// Lo que hace iguales a dos cels: si coinciden, el segundo va vinculado.
type CelKey = (ImageId, i32, i32, u8, Option<(ImageId, i32, i32)>);

struct Writer<'a> {
    sp: &'a Sprite,
    /// Píxeles finos por píxel del archivo.
    k: u32,
}

impl Writer<'_> {
    /// Las capas como van en el archivo: de abajo arriba y cada grupo delante de lo suyo.
    fn layers(&self) -> Vec<(&Layer, u16)> {
        fn walk<'a>(sp: &'a Sprite, parent: Option<LayerId>, level: u16, out: &mut Vec<(&'a Layer, u16)>) {
            for l in sp.s.layers.iter().filter(|l| l.parent == parent) {
                out.push((l, level));
                if l.kind == LayerKind::Group {
                    walk(sp, Some(l.id), level + 1, out);
                }
            }
        }
        let mut out = Vec::new();
        walk(self.sp, None, 0, &mut out);
        out
    }

    /// La capa a la que está recortada `l`, si lo está (ver `render`).
    fn clip_base(&self, l: &Layer) -> Option<&Layer> {
        if !l.clip || l.is_background {
            return None;
        }
        let below = self.sp.s.layers.iter().take_while(|x| x.id != l.id);
        below.filter(|x| x.parent == l.parent && x.kind.has_pixels() && (!x.clip || x.is_background)).last()
    }

    /// Los píxeles de un cel, ya recortados y a la resolución de salida.
    fn image(&self, l: &Layer, c: &Cel, base: Option<Option<&Cel>>) -> Option<(i16, i16, Image)> {
        let sp = self.sp;
        let mut img = sp.images.get(&c.image)?.clone();
        let mut off = (c.x, c.y);
        if let Some(base) = base {
            let mask = base.and_then(|b| sp.images.get(&b.image).map(|i| (i, b.x, b.y)));
            let w = img.width as usize;
            for (i, px) in img.data.chunks_exact_mut(4).enumerate() {
                let (x, y) = (off.0 + (i % w) as i32, off.1 + (i / w) as i32);
                let a = mask.and_then(|(m, mx, my)| m.get(x - mx, y - my)).map_or(0, |p| p[3]);
                px[3] = (px[3] as u32 * a as u32 / 255) as u8;
            }
        }
        if l.is_background {
            img = crop(&img, -off.0, -off.1, sp.width, sp.height);
            off = (0, 0);
        }
        if self.k > 1 {
            let k = self.k as i32;
            let (big, at) = align(&img, off, k);
            let (data, width, height) = crate::render::to_pixel_resolution(&big.data, big.width, big.height, self.k);
            (img, off) = (Image { width, height, data }, (at.0 / k, at.1 / k));
        }
        if l.is_background {
            return Some((0, 0, img));
        }
        // Solo lo pintado, y sin pasarse de lo que cabe en el archivo.
        let w = img.width as usize;
        let (mut x0, mut y0, mut x1, mut y1) = (i32::MAX, i32::MAX, i32::MIN, i32::MIN);
        for (i, px) in img.data.chunks_exact(4).enumerate() {
            let (x, y) = (off.0 + (i % w) as i32, off.1 + (i / w) as i32);
            if px[3] > 0 && x.abs() <= 32767 && y.abs() <= 32767 {
                (x0, y0, x1, y1) = (x0.min(x), y0.min(y), x1.max(x), y1.max(y));
            }
        }
        (x0 <= x1).then(|| (x0 as i16, y0 as i16, crop(&img, x0 - off.0, y0 - off.1, (x1 - x0 + 1) as u32, (y1 - y0 + 1) as u32)))
    }

    /// La imagen de una referencia, con colores del sprite.
    fn guide(&self, r: &crate::reference::Reference) -> Option<Image> {
        let mut img = r.pixels().ok().filter(|i| i.width.max(i.height) <= u16::MAX as u32)?;
        let mut known: HashMap<Rgba, Rgba> = HashMap::new();
        for px in img.data.chunks_exact_mut(4).filter(|px| px[3] > 0) {
            let c: Rgba = (&*px).try_into().unwrap();
            px.copy_from_slice(known.entry(c).or_insert_with(|| crate::color_mode::conform(self.sp, c)));
        }
        Some(img)
    }

    /// Todos los cels, por frame y capa.
    fn cels(&self, layers: &[(&Layer, u16)]) -> BTreeMap<(u16, u16), Ready> {
        let sp = self.sp;
        let mut out = BTreeMap::new();
        for (i, &(l, _)) in layers.iter().enumerate() {
            let Some((r, image)) = l.reference.as_ref().and_then(|r| Some((r, self.guide(r)?))) else { continue };
            let [x, y, ..] = r.place().map(|v| (v / self.k as f64).round() as i16);
            out.insert((0, i as u16), Ready::Image { x, y, opacity: 255, image });
            for f in 1..sp.s.frames.len() {
                out.insert((f as u16, i as u16), Ready::Link { frame: 0 });
            }
        }
        for (i, &(l, _)) in layers.iter().enumerate().filter(|(_, x)| x.0.kind.has_pixels()) {
            let base = self.clip_base(l).filter(|b| b.visible);
            let mut seen: HashMap<CelKey, u16> = HashMap::new();
            for f in 0..sp.s.frames.len() as u32 {
                let Some(c) = sp.s.cels.get(&(l.id, f)) else { continue };
                let mask = base.map(|b| sp.s.cels.get(&(b.id, f)));
                let key = (c.image, c.x, c.y, c.opacity, mask.flatten().map(|m| (m.image, m.x, m.y)));
                // Sin máscara en este frame no es lo mismo que sin recortar.
                let ready = match seen.get(&key) {
                    Some(&frame) => Ready::Link { frame },
                    None => match self.image(l, c, mask) {
                        Some((x, y, image)) => {
                            seen.insert(key, f as u16);
                            Ready::Image { x, y, opacity: c.opacity, image }
                        }
                        None => continue,
                    },
                };
                out.insert((f as u16, i as u16), ready);
            }
        }
        out
    }
}

/// Los colores de un sprite indexado, cada uno con su número.
struct Table {
    colors: Vec<Rgba>,
    index: HashMap<Rgba, u8>,
    clear: u8,
}

impl Table {
    fn new(palette: &[Rgba], cels: &BTreeMap<(u16, u16), Ready>) -> Res<Table> {
        let full = || FormatError("Entre los colores y el transparente pasan de 256: quita alguno de la paleta o pasa el sprite a RGBA.".into());
        let mut colors = palette.to_vec();
        let mut index = HashMap::new();
        for (i, c) in colors.iter().enumerate().take(256) {
            index.entry(*c).or_insert(i as u8);
        }
        let mut used = [false; 256];
        for c in cels.values() {
            let Ready::Image { image, .. } = c else { continue };
            for p in image.data.chunks_exact(4) {
                let c: Rgba = p.try_into().unwrap();
                if c[3] == 0 {
                    continue;
                }
                let i = match index.get(&c) {
                    Some(&i) => i,
                    None if colors.len() < 256 => {
                        colors.push(c);
                        index.insert(c, (colors.len() - 1) as u8);
                        (colors.len() - 1) as u8
                    }
                    None => return Err(full()),
                };
                used[i as usize] = true;
            }
        }
        let clear = match colors.iter().position(|c| c[3] == 0) {
            Some(i) => i,
            None if colors.len() < 256 => {
                colors.push(TRANSPARENT);
                colors.len() - 1
            }
            None => used.iter().position(|u| !u).ok_or_else(full)?,
        };
        Ok(Table { colors, index, clear: clear as u8 })
    }
}

/// El sprite como `.ase`. Con `pixel_resolution`, un píxel por cada bloque de
/// sub-píxeles; si no, uno por sub-píxel.
pub fn save(sp: &Sprite, pixel_resolution: bool) -> Res<Vec<u8>> {
    let w = Writer { sp, k: if pixel_resolution { sp.subdivision as u32 } else { 1 } };
    let (width, height, frames) = (sp.width / w.k, sp.height / w.k, sp.s.frames.len());
    if [width, height, frames as u32, sp.s.layers.len() as u32].iter().any(|&n| n > u16::MAX as u32) {
        return Err(too_big());
    }
    let layers = w.layers();
    let cels = w.cels(&layers);
    let table = if sp.color_mode == ColorMode::Indexed { Some(Table::new(&sp.s.palette, &cels)?) } else { None };
    let palette = table.as_ref().map_or(&sp.s.palette, |t| &t.colors);

    let mut file = Out::default();
    file.u32(0).u16(MAGIC).u16(frames as u16).u16(width as u16).u16(height as u16);
    file.u16(match sp.color_mode {
        ColorMode::Rgba => 32,
        ColorMode::Grayscale => 16,
        ColorMode::Indexed => 8,
    });
    // La opacidad de las capas (1) y la de los grupos (2) valen.
    file.u32(1 | 2).u16(100).zeros(8).u8(table.as_ref().map_or(0, |t| t.clear)).zeros(3);
    file.u16(palette.len() as u16).u8(sp.pixel_ratio.0).u8(sp.pixel_ratio.1).zeros(4).u16(sp.grid.0 as u16).u16(sp.grid.1 as u16).zeros(84);

    for (f, frame) in sp.s.frames.iter().enumerate() {
        let mut chunks: Vec<(u16, Out)> = Vec::new();
        if f == 0 {
            head(sp, &layers, &w, palette, &mut chunks);
        }
        for (&(_, layer), cel) in cels.range((f as u16, 0)..=(f as u16, u16::MAX)) {
            let mut o = Out::default();
            o.u16(layer);
            match cel {
                Ready::Link { frame } => {
                    let Some(Ready::Image { x, y, opacity, .. }) = cels.get(&(*frame, layer)) else { continue };
                    o.u16(*x as u16).u16(*y as u16).u8(*opacity).u16(1).zeros(7).u16(*frame);
                }
                Ready::Image { x, y, opacity, image } => {
                    o.u16(*x as u16).u16(*y as u16).u8(*opacity).u16(2).zeros(7).u16(image.width as u16).u16(image.height as u16);
                    let px = image.data.chunks_exact(4);
                    let data: Vec<u8> = match (&table, sp.color_mode) {
                        (Some(t), _) => px.map(|p| if p[3] == 0 { t.clear } else { t.index[&[p[0], p[1], p[2], p[3]]] }).collect(),
                        (None, ColorMode::Grayscale) => px.flat_map(|p| [p[0], p[3]]).collect(),
                        _ => image.data.clone(),
                    };
                    let mut z = ZlibEncoder::new(&mut o.0, Compression::default());
                    z.write_all(&data).and_then(|_| z.finish().map(|_| ())).map_err(|e| FormatError(format!("No se pudo comprimir: {e}")))?;
                }
            }
            chunks.push((chunk::CEL, o));
            if let Some(r) = &layers[layer as usize].0.reference {
                let mut o = Out::default();
                o.u32(1);
                for v in r.place() {
                    o.fixed(v / w.k as f64);
                }
                o.zeros(16);
                chunks.push((chunk::CEL_EXTRA, o));
            }
        }
        let size = 16 + chunks.iter().map(|(_, o)| 6 + o.0.len()).sum::<usize>();
        file.u32(size as u32).u16(FRAME_MAGIC).u16(chunks.len().min(0xFFFF) as u16).u16(frame.duration_ms).zeros(2).u32(chunks.len() as u32);
        for (kind, o) in chunks {
            file.u32(6 + o.0.len() as u32).u16(kind).bytes(&o.0);
        }
    }
    let size = u32::try_from(file.0.len()).map_err(|_| too_big())?;
    file.0[..4].copy_from_slice(&size.to_le_bytes());
    Ok(file.0)
}

/// Lo que va una vez, en el primer frame: color, paleta, capas y etiquetas.
fn head(sp: &Sprite, layers: &[(&Layer, u16)], w: &Writer, palette: &[Rgba], chunks: &mut Vec<(u16, Out)>) {
    let mut add = |kind: u16, f: &dyn Fn(&mut Out)| {
        let mut o = Out::default();
        f(&mut o);
        chunks.push((kind, o));
    };
    // sRGB.
    add(chunk::COLOR_PROFILE, &|o| {
        o.u16(1).zeros(14);
    });
    if !palette.is_empty() {
        add(chunk::PALETTE, &|o| {
            o.u32(palette.len() as u32).u32(0).u32(palette.len() as u32 - 1).zeros(8);
            for c in palette {
                o.u16(0).bytes(c);
            }
        });
    }
    for &(l, level) in layers {
        let shown = l.visible && w.clip_base(l).is_none_or(|b| b.visible);
        let marks = [
            (shown, flag::VISIBLE),
            (!l.locked, flag::EDITABLE),
            (l.is_background, flag::BACKGROUND),
            (l.continuous, flag::CONTINUOUS),
            (l.collapsed && l.kind == LayerKind::Group, flag::COLLAPSED),
            (l.reference.is_some(), flag::REFERENCE),
        ];
        add(chunk::LAYER, &|o| {
            o.u16(marks.iter().filter(|m| m.0).map(|m| m.1).sum());
            o.u16((l.kind == LayerKind::Group) as u16).u16(level).zeros(4);
            o.u16(BLENDS.iter().position(|&b| b == l.blend).unwrap_or(0) as u16).u8(l.opacity).zeros(3).text(&l.name);
        });
    }
    if !sp.s.tags.is_empty() {
        add(chunk::TAGS, &|o| {
            o.u16(sp.s.tags.len() as u16).zeros(8);
            for t in &sp.s.tags {
                let dir = DIRECTIONS.iter().position(|&d| d == t.direction).unwrap_or(0);
                o.u16(t.from as u16).u16(t.to as u16).u8(dir as u8).u16(t.repeat).zeros(6).bytes(&t.color[..3]).u8(0).text(&t.name);
            }
        });
        for t in &sp.s.tags {
            add(chunk::USER_DATA, &|o| {
                o.u32(2).bytes(&[t.color[0], t.color[1], t.color[2], 255]);
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::{Background, LayerProps};
    use crate::{open_bytes, render};

    const RED: Rgba = [255, 0, 0, 255];
    const BLUE: Rgba = [0, 0, 255, 255];
    const NONE: Rgba = TRANSPARENT;

    fn seen(sp: &Sprite, f: FrameIdx) -> Vec<u8> {
        let mut v = Vec::new();
        render::composite(sp, f, &mut v);
        v
    }
    /// Pone una imagen del tamaño del lienzo en un cel.
    fn put(d: &mut Document, l: LayerId, f: FrameIdx, px: impl Fn(i32, i32) -> Rgba) -> ImageId {
        let id = d.ids.next_id();
        let img = Image::from_fn_rgba(d.sprite.width, d.sprite.height, px);
        d.sprite.images.insert(id, img);
        d.sprite.s.cels.insert((l, f), Cel { image: id, x: 0, y: 0, opacity: 255 });
        id
    }
    fn again(d: &Document) -> Document {
        let r = open_bytes(&save(&d.sprite, false).unwrap(), 9).unwrap();
        r.sprite.validate().unwrap();
        r
    }
    fn new(mode: ColorMode, bg: Background, sub: u8) -> Document {
        Document::new(4, 4, mode, bg, sub, 7).unwrap()
    }

    /* ── Archivos hechos a mano ── */

    fn chunk(kind: u16, f: impl Fn(&mut Out)) -> Vec<u8> {
        let mut o = Out::default();
        f(&mut o);
        let mut c = Out::default();
        c.u32(6 + o.0.len() as u32).u16(kind).bytes(&o.0);
        c.0
    }
    fn file(depth: u16, flags: u32, clear: u8, frames: &[Vec<Vec<u8>>]) -> Vec<u8> {
        let mut o = Out::default();
        o.u32(0).u16(MAGIC).u16(frames.len() as u16).u16(4).u16(4).u16(depth).u32(flags).u16(80).zeros(8).u8(clear).zeros(99);
        assert_eq!(o.0.len(), 128);
        for chunks in frames {
            let body = chunks.concat();
            o.u32(16 + body.len() as u32).u16(FRAME_MAGIC).u16(chunks.len() as u16).u16(0).zeros(6).bytes(&body);
        }
        o.0
    }
    fn layer(flags: u16, kind: u16, level: u16, blend: u16, opacity: u8, name: &str) -> Vec<u8> {
        chunk(chunk::LAYER, |o| {
            o.u16(flags).u16(kind).u16(level).zeros(4).u16(blend).u8(opacity).zeros(3).text(name);
            if kind == 2 {
                o.u32(5);
            }
        })
    }
    fn zip(data: &[u8]) -> Vec<u8> {
        let mut z = ZlibEncoder::new(Vec::new(), Compression::default());
        z.write_all(data).unwrap();
        z.finish().unwrap()
    }
    /// Cel sin comprimir.
    fn raw(layer: u16, x: i16, y: i16, w: u16, h: u16, data: &[u8]) -> Vec<u8> {
        chunk(chunk::CEL, |o| {
            o.u16(layer).u16(x as u16).u16(y as u16).u8(255).u16(0).zeros(7).u16(w).u16(h).bytes(data);
        })
    }
    fn pal(colors: &[Rgba]) -> Vec<u8> {
        chunk(chunk::PALETTE, |o| {
            o.u32(colors.len() as u32).u32(0).u32(colors.len() as u32 - 1).zeros(8);
            for c in colors {
                o.u16(1).bytes(c).text("con nombre");
            }
        })
    }

    #[test]
    fn everything_survives_a_round_trip() {
        let mut d = new(ColorMode::Rgba, Background::White, 1);
        let bg = d.sprite.s.layers[0].id;
        let a = d.layer_add(Some(bg), false);
        let b = d.layer_add(Some(a), false);
        d.layer_set(a, LayerProps { name: Some("Ñandú 🦤".into()), opacity: Some(100), blend: Some(BlendMode::Multiply), ..Default::default() }).unwrap();
        let g = d.layers_group(&[a, b]).unwrap();
        d.layer_set(g, LayerProps { opacity: Some(200), blend: Some(BlendMode::Divide), ..Default::default() }).unwrap();
        d.frame_add(0, true);
        let _ = d.frame_set_duration(1, 250);
        let image = put(&mut d, a, 0, |x, y| if (x, y) == (1, 2) { [10, 20, 30, 128] } else { NONE });
        d.sprite.s.cels.insert((a, 1), Cel { image, x: 0, y: 0, opacity: 255 });
        put(&mut d, b, 1, |x, _| if x > 1 { RED } else { NONE });
        d.sprite.s.cels.get_mut(&(b, 1)).unwrap().opacity = 77;
        d.sprite.s.layers.iter_mut().find(|l| l.id == b).unwrap().locked = true;
        d.sprite.s.tags.push(Tag { uuid: "t".into(), name: "Andar".into(), from: 0, to: 1, direction: Direction::PingPongReverse, repeat: 3, color: [9, 8, 7, 255] });

        let r = again(&d);
        let (x, y) = (&d.sprite, &r.sprite);
        assert!(r.lost.is_empty() && !r.is_dirty());
        assert_eq!((y.width, y.height, y.color_mode), (4, 4, ColorMode::Rgba));
        assert_eq!(y.s.frames, x.s.frames);
        assert_eq!(y.s.palette, x.s.palette);
        assert_eq!((&y.s.tags[0].name, y.s.tags[0].direction, y.s.tags[0].repeat, y.s.tags[0].color), (&"Andar".to_string(), Direction::PingPongReverse, 3, [9, 8, 7, 255]));
        let what = |sp: &Sprite| -> Vec<_> { sp.s.layers.iter().map(|l| (l.name.clone(), l.kind, l.opacity, l.blend, l.locked, l.is_background, sp.depth(l.id))).collect() };
        assert_eq!(what(y), what(x));
        for f in 0..2 {
            assert_eq!(seen(y, f), seen(x, f), "frame {f}");
        }
        // El cel vinculado sigue vinculado.
        let a2 = y.s.layers.iter().find(|l| l.name == "Ñandú 🦤").unwrap().id;
        assert_eq!(y.s.cels[&(a2, 0)].image, y.s.cels[&(a2, 1)].image);
        assert_ne!(y.s.cels[&(y.s.layers[0].id, 0)].image, y.s.cels[&(a2, 0)].image);
    }

    #[test]
    fn what_sticks_out_of_the_canvas_is_kept() {
        let mut d = new(ColorMode::Rgba, Background::Transparent, 1);
        let l = d.sprite.s.layers[0].id;
        let id = d.ids.next_id();
        d.sprite.images.insert(id, Image::from_fn_rgba(6, 4, |x, _| if x == 0 { BLUE } else { NONE }));
        d.sprite.s.cels.insert((l, 0), Cel { image: id, x: -2, y: 0, opacity: 255 });
        let r = again(&d);
        let c = r.sprite.s.cels.values().next().unwrap();
        assert_eq!(c.x, -2);
        assert_eq!(r.sprite.images[&c.image].get(0, 0), Some(BLUE));
    }

    #[test]
    fn gray_and_indexed_survive() {
        let mut d = new(ColorMode::Grayscale, Background::Transparent, 1);
        let l = d.sprite.s.layers[0].id;
        put(&mut d, l, 0, |x, y| [(x * 20) as u8, (x * 20) as u8, (x * 20) as u8, (y * 80) as u8]);
        let r = again(&d);
        assert_eq!((r.sprite.color_mode, seen(&r.sprite, 0)), (ColorMode::Grayscale, seen(&d.sprite, 0)));
        assert_eq!(r.sprite.s.palette, d.sprite.s.palette);

        let mut d = new(ColorMode::Indexed, Background::Transparent, 1);
        let l = d.sprite.s.layers[0].id;
        let pal = d.sprite.s.palette.clone();
        put(&mut d, l, 0, |x, y| if x == y { NONE } else { pal[(x + 4 * y) as usize] });
        let r = again(&d);
        assert_eq!((r.sprite.color_mode, seen(&r.sprite, 0)), (ColorMode::Indexed, seen(&d.sprite, 0)));
        // El transparente no se queda como un color más.
        assert_eq!(r.sprite.s.palette, pal);
    }

    #[test]
    fn a_full_palette_still_finds_room_for_transparent() {
        let mut d = new(ColorMode::Indexed, Background::Transparent, 1);
        let l = d.sprite.s.layers[0].id;
        let pal: Vec<Rgba> = (0..=255u8).map(|i| [i, 0, 0, 255]).collect();
        d.sprite.s.palette = pal.clone();
        put(&mut d, l, 0, |x, y| if (x, y) == (0, 0) { NONE } else { pal[(x + 4 * y) as usize] });
        assert_eq!(seen(&again(&d).sprite, 0), seen(&d.sprite, 0));
        // Si se usan todos, no cabe, y lo dice.
        let mut d = Document::new(16, 17, ColorMode::Indexed, Background::Transparent, 1, 7).unwrap();
        let l = d.sprite.s.layers[0].id;
        d.sprite.s.palette = pal.clone();
        put(&mut d, l, 0, |x, y| if y == 16 { NONE } else { pal[(x + 16 * y) as usize] });
        assert!(save(&d.sprite, false).is_err());
    }

    #[test]
    fn subpixels_and_clipped_layers_look_the_same() {
        let mut d = new(ColorMode::Rgba, Background::Transparent, 2);
        let a = d.sprite.s.layers[0].id;
        let b = d.layer_add(Some(a), false);
        put(&mut d, a, 0, |x, _| if x < 4 { BLUE } else { NONE });
        put(&mut d, b, 0, |_, y| if y < 4 { RED } else { NONE });
        d.layer_set(b, LayerProps { clip: Some(true), ..Default::default() }).unwrap();
        let r = again(&d);
        assert_eq!((r.sprite.width, r.sprite.subdivision), (8, 1));
        assert_eq!(seen(&r.sprite, 0), seen(&d.sprite, 0));
        let r = open_bytes(&save(&d.sprite, true).unwrap(), 3).unwrap();
        assert_eq!((r.sprite.width, r.sprite.height), (4, 4));
        assert_eq!([r.pick(0, 1, 1), r.pick(0, 3, 1), r.pick(0, 1, 3)], [RED, NONE, BLUE]);
        // Con la base oculta, tampoco se ve la recortada, pero sus píxeles van.
        d.layer_set(a, LayerProps { visible: Some(false), ..Default::default() }).unwrap();
        let r = again(&d);
        assert_eq!(seen(&r.sprite, 0), seen(&d.sprite, 0));
        assert_eq!(r.sprite.s.cels.len(), 2);
    }

    #[test]
    fn indexed_files_from_elsewhere() {
        let colors = [[1, 1, 1, 255], RED, BLUE];
        // El índice 1 es el transparente, menos en el fondo.
        let f = file(8, 1, 1, &[vec![pal(&colors), layer(15, 0, 0, 0, 255, "Fondo"), layer(3, 0, 0, 0, 255, "Dibujo"), raw(0, 0, 0, 4, 4, &[1; 16]), raw(1, 1, 1, 2, 1, &[1, 2])]]);
        let d = open_bytes(&f, 3).unwrap();
        assert_eq!([d.pick(0, 0, 0), d.pick(0, 1, 1), d.pick(0, 2, 1)], [RED, RED, BLUE]);
        assert!(d.sprite.s.layers[0].is_background);
        assert_eq!(d.sprite.s.palette, colors);
        // Sin duración en el frame, la de la cabecera.
        assert_eq!(d.sprite.s.frames[0].duration_ms, 80);

        // Paletas antiguas: dos paquetes, y la de 0 a 63.
        let old = chunk(chunk::OLD_PALETTE, |o| {
            o.u16(2).u8(0).u8(1).bytes(&[5, 6, 7]).u8(1).u8(1).bytes(&[8, 9, 10]);
        });
        let d = open_bytes(&file(8, 1, 0, &[vec![old, layer(3, 0, 0, 0, 255, ""), raw(0, 0, 0, 1, 1, &[2])]]), 3).unwrap();
        assert_eq!(d.sprite.s.palette, [[5, 6, 7, 255], [0, 0, 0, 255], [8, 9, 10, 255]]);
        assert_eq!((d.pick(0, 0, 0), d.sprite.s.layers[0].name.as_str()), ([8, 9, 10, 255], "Capa 1"));
        let older = chunk(chunk::OLDER_PALETTE, |o| {
            o.u16(1).u8(0).u8(1).bytes(&[63, 0, 63]);
        });
        let d = open_bytes(&file(8, 1, 9, &[vec![older, layer(3, 0, 0, 0, 255, "a")]]), 3).unwrap();
        assert_eq!(d.sprite.s.palette, [[255, 0, 255, 255]]);
    }

    #[test]
    fn groups_references_links_and_old_opacity() {
        let link = chunk(chunk::CEL, |o| {
            o.u16(3).u16(0).u16(0).u8(255).u16(1).zeros(7).u16(0);
        });
        let layers = [layer(1 | 32, 1, 0, 1, 50, "Grupo"), layer(1, 0, 1, 1, 50, "Dentro"), layer(3 | 64, 0, 0, 0, 255, "Foto"), layer(1, 0, 0, 0, 255, "Fuera")];
        let mut first = layers.to_vec();
        first.push(raw(2, 1, 0, 1, 1, &BLUE));
        first.push(raw(3, 2, 2, 1, 1, &RED));
        first.push(chunk(chunk::SLICE, |o| {
            o.u32(0);
        }));
        let d = open_bytes(&file(32, 0, 0, &[first, vec![raw(2, 0, 0, 1, 1, &RED), link]]), 3).unwrap();
        let l = &d.sprite.s.layers;
        assert_eq!(l.iter().map(|l| l.name.as_str()).collect::<Vec<_>>(), ["Dentro", "Grupo", "Foto", "Fuera"]);
        assert_eq!(l[0].parent, Some(l[1].id));
        assert!(l[1].collapsed && l[0].locked);
        // La cabecera no dice que las opacidades valgan; el modo de la capa sí.
        assert_eq!((l[0].opacity, l[0].blend, l[1].opacity, l[1].blend), (255, BlendMode::Multiply, 255, BlendMode::Normal));
        assert_eq!(d.pick(1, 2, 2), RED);
        // La referencia se ve, pero no es del dibujo; solo queda su primera imagen.
        let photo = l[2].reference.as_ref().unwrap();
        assert_eq!((photo.place(), photo.pixels().unwrap().data.as_slice()), ([1.0, 0.0, 1.0, 1.0], &BLUE[..]));
        assert_eq!(d.pick(0, 1, 0), NONE);
        assert_eq!(d.lost, ["las zonas con nombre (slices)", "las demás imágenes de las capas de referencia"]);
    }

    #[test]
    fn tilemaps_become_images() {
        // Tiles de 2×2: el 0, vacío; el 1, con rojo arriba a la izquierda y azul a su derecha.
        let mut px = vec![0u8; 16];
        for c in [RED, BLUE, NONE, NONE] {
            px.extend(c);
        }
        let set = chunk(chunk::TILESET, |o| {
            let z = zip(&px);
            o.u32(5).u32(2 | 4).u32(2).u16(2).u16(2).zeros(16).text("").u32(z.len() as u32).bytes(&z);
        });
        let (x, y, g) = (0x8000_0000u32, 0x4000_0000u32, 0x2000_0000u32);
        let map = chunk(chunk::CEL, |o| {
            o.u16(0).u16(0).u16(0).u8(255).u16(3).zeros(7).u16(2).u16(2).u16(32).u32(0x1FFF_FFFF).u32(x).u32(y).u32(g).zeros(10);
            let tiles: Vec<u8> = [1, 1 | x, 1 | y, 1 | g].iter().flat_map(|t| t.to_le_bytes()).collect();
            o.bytes(&zip(&tiles));
        });
        let d = open_bytes(&file(32, 1, 0, &[vec![set, layer(3, 2, 0, 0, 255, "Suelo"), map]]), 3).unwrap();
        let p = |x, y| d.pick(0, x, y);
        assert_eq!([p(0, 0), p(1, 0), p(0, 1)], [RED, BLUE, NONE]);
        assert_eq!([p(2, 0), p(3, 0)], [BLUE, RED]);
        assert_eq!([p(0, 2), p(0, 3), p(1, 3)], [NONE, RED, BLUE]);
        assert_eq!([p(2, 2), p(2, 3), p(3, 2)], [RED, BLUE, NONE]);
        assert_eq!(d.lost, ["los mapas de tiles (quedan como imágenes)"]);
        // Sin el tileset, la capa queda vacía y se dice.
        let map = chunk(chunk::CEL, |o| {
            o.u16(0).zeros(4).u8(255).u16(3).zeros(7).u16(0).u16(0).u16(32).zeros(26).bytes(&zip(&[]));
        });
        let d = open_bytes(&file(32, 1, 0, &[vec![layer(3, 2, 0, 0, 255, "Suelo"), map]]), 3).unwrap();
        assert_eq!(d.lost, ["los tiles que están en otro archivo"]);
    }

    #[test]
    fn damaged_files_never_panic() {
        let mut d = crate::sample::sample(3);
        d.sprite.s.tags.push(Tag { uuid: "t".into(), name: "x".into(), from: 0, to: 1, direction: Direction::Forward, repeat: 0, color: RED });
        let good = save(&d.sprite, false).unwrap();
        assert!(open(&good, 1).is_ok());
        for n in 0..good.len() {
            assert!(open(&good[..n], 1).is_err(), "cortado en {n}");
        }
        // Un byte cambiado cada vez: puede abrirse o no, pero no romperse.
        for i in 0..good.len().min(3000) {
            for v in [0, 1, 0x7F, 0xFF] {
                let mut b = good.clone();
                b[i] = v;
                let _ = open(&b, 1);
            }
        }
        // Una bomba: dice medir mucho y trae poco.
        let bomb = chunk(chunk::CEL, |o| {
            o.u16(0).zeros(4).u8(255).u16(2).zeros(7).u16(65535).u16(65535).bytes(&zip(&[0; 64]));
        });
        assert!(open(&file(32, 1, 0, &[vec![layer(3, 0, 0, 0, 255, "a"), bomb]]), 1).is_err());
        // Grupos dentro de grupos, sin fin.
        let deep: Vec<Vec<u8>> = (0..5000).map(|i| layer(3, 1, i, 0, 255, "g")).chain([layer(3, 0, 5000, 0, 255, "c")]).collect();
        assert!(open(&file(32, 1, 0, &[deep]), 1).is_ok());
    }
}
