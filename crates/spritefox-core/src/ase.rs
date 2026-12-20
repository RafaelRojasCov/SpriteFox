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
    name: String,
    base_index: i16,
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
                let base_index = d.i16()?;
                d.skip(14)?;
                let name = d.text()?;
                if flags & 1 != 0 {
                    d.skip(8)?;
                }
                let mut data = Vec::new();
                if flags & 2 != 0 {
                    let n = d.u32()? as usize;
                    let px = self.spend(w, h.checked_mul(count).ok_or_else(too_big)?)?;
                    data = inflate(d.take(n)?, px * self.bytes_per_pixel)?;
                }
                self.raw.tilesets.insert(id, Tileset { name, base_index, w, h, count, zero_is_empty: flags & 4 != 0, data });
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

/// Los tiles de SpriteFox miden de 1 a esto, en píxeles.
const MAX_TILE: u32 = 1024;

/// Un tileset del archivo, ya como tileset de SpriteFox.
#[derive(Clone, Copy)]
struct Made {
    id: TilesetId,
    /// 1 si en el archivo el tile 0 es un tile de verdad: en SpriteFox va
    /// siempre un vacío delante, y todos los números suben uno.
    shift: u32,
    w: u32,
    h: u32,
    count: u32,
}

/// ¿Se puede abrir como tileset de SpriteFox? Si no, la capa queda como imagen.
fn native(s: &Tileset) -> bool {
    !s.data.is_empty() && s.count > 0 && (1..=MAX_TILE).contains(&s.w) && (1..=MAX_TILE).contains(&s.h)
}

/// Pasa un tileset del archivo (`pixels`: sus tiles uno debajo de otro) a SpriteFox.
fn make_tileset(set: &Tileset, pixels: &Image, n: usize, ids: &mut Ids, images: &mut HashMap<ImageId, Image>) -> (crate::model::Tileset, Made) {
    let shift = (!set.zero_is_empty) as u32;
    let len = (set.w * set.h * 4) as usize;
    let empty = ids.next_id();
    images.insert(empty, Image::new(set.w, set.h));
    let mut tiles = vec![empty];
    for i in (1 - shift) as usize..set.count as usize {
        let id = ids.next_id();
        let data = pixels.data.get(i * len..(i + 1) * len).map(<[u8]>::to_vec).unwrap_or_else(|| vec![0; len]);
        images.insert(id, Image { width: set.w, height: set.h, data });
        tiles.push(id);
    }
    let id = ids.next_id();
    let name: String = set.name.trim().chars().take(256).collect();
    let name = if name.is_empty() { format!("Tileset {}", n + 1) } else { name };
    let made = Made { id, shift, w: set.w, h: set.h, count: set.count };
    (crate::model::Tileset { id, uuid: ids.uuid(), name, tile_w: set.w, tile_h: set.h, base_index: set.base_index as i32, tiles }, made)
}

/// Una celda del archivo, como celda de SpriteFox. `lossy` se pone si hubo que quitarle algo.
fn cell(t: u32, m: Masks, set: &Made, lossy: &mut bool) -> TileRef {
    let id = t & m.id;
    if t == u32::MAX || id >= set.count {
        return 0;
    }
    let index = id + set.shift;
    if index == 0 {
        return 0;
    }
    let on = |mask: u32| mask != 0 && t & mask != 0;
    let mut flips = 0;
    if on(m.flip_x) {
        flips |= TILE_FLIP_X;
    }
    if on(m.flip_y) {
        flips |= TILE_FLIP_Y;
    }
    if on(m.flip_diagonal) {
        if set.w == set.h {
            flips |= TILE_FLIP_D;
        } else {
            *lossy = true;
        }
    }
    index | flips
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
    let mut images = HashMap::new();
    // Los tilesets que usan las capas de tiles, por su número en el archivo.
    let mut tilesets: Vec<crate::model::Tileset> = Vec::new();
    let mut made: HashMap<u32, Made> = HashMap::new();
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
        let mut tileset = None;
        if l.kind == 2 && !group {
            match raw.tilesets.get(&l.tileset) {
                Some(set) if native(set) => {
                    let m = *made.entry(l.tileset).or_insert_with(|| {
                        let pixels = Image { width: set.w, height: set.h * set.count, data: to_rgba(&set.data, bytes_per_pixel, &raw.palette, Some(clear)) };
                        let (ts, m) = make_tileset(set, &pixels, tilesets.len(), &mut ids, &mut images);
                        tilesets.push(ts);
                        m
                    });
                    tileset = Some(m.id);
                }
                Some(set) if !set.data.is_empty() => note(true, "los tiles de más de 1024 píxeles (quedan como imágenes)"),
                _ => note(true, "los tiles que están en otro archivo"),
            }
        }
        let mixes = !is_background && flags & if group { 2 } else { 1 } != 0;
        flat.push(Layer {
            id,
            uuid: ids.uuid(),
            parent,
            kind: if group { LayerKind::Group } else if guide.is_some() { LayerKind::Reference } else if tileset.is_some() { LayerKind::Tilemap } else { LayerKind::Image },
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
            tileset,
            normal_of: None,
        });
        if group && open_groups.len() < MAX_DEPTH {
            open_groups.push((l.level, id));
        }
    }
    if !flat.iter().any(|l| l.kind.has_pixels()) {
        return Err(FormatError("El archivo no tiene ninguna capa que se pueda abrir.".into()));
    }
    let mut layers = Vec::new();
    place(None, &flat, &mut layers);

    // Píxeles.
    let mut cels: HashMap<(LayerId, FrameIdx), Cel> = HashMap::new();
    let mut grids: HashMap<ImageId, TileGrid> = HashMap::new();
    let mut total = 0u64;
    // Los cels de tiles que no encajan en la cuadrícula se vuelven a teselar al final.
    let mut retile = false;
    let mut lossy = false;
    for (&(l, f), c) in &raw.cels {
        let (Some(Some(id)), Some(layer)) = (layer_ids.get(l as usize), raw.layers.get(l as usize)) else { continue };
        if layer.flags & flag::REFERENCE != 0 && layer.kind == 0 {
            continue;
        }
        let background = flat.iter().any(|x| x.id == *id && x.is_background);
        let clear = (!background).then_some(clear);
        let set = if layer.kind == 2 { made.get(&layer.tileset).copied() } else { None };
        let image = match (&c.content, set) {
            (Content::Link(_), _) => continue,
            (Content::Pixels { .. }, Some(_)) => continue,
            (Content::Pixels { w: pw, h: ph, data }, None) => Image { width: *pw, height: *ph, data: to_rgba(data, bytes_per_pixel, &raw.palette, clear) },
            (Content::Tiles { w: mw, h: mh, tiles, masks }, set) => {
                let Some(raw_set) = raw.tilesets.get(&layer.tileset).filter(|s| !s.data.is_empty()) else { continue };
                if let Some(m) = set.filter(|m| c.x as i64 % m.w as i64 == 0 && c.y as i64 % m.h as i64 == 0) {
                    // Cae justo en la cuadrícula: solo se desplazan las celdas.
                    let (cols, rows) = (w.div_ceil(m.w), h.div_ceil(m.h));
                    let (ox, oy) = (c.x as i64 / m.w as i64, c.y as i64 / m.h as i64);
                    let mut cells = vec![0; (cols * rows) as usize];
                    for gy in 0..rows {
                        for gx in 0..cols {
                            let (sx, sy) = (gx as i64 - ox, gy as i64 - oy);
                            if (0..*mw as i64).contains(&sx) && (0..*mh as i64).contains(&sy) {
                                cells[(gy * cols + gx) as usize] = cell(tiles[(sy * *mw as i64 + sx) as usize], *masks, &m, &mut lossy);
                            }
                        }
                    }
                    let key = ids.next_id();
                    grids.insert(key, TileGrid { cols, rows, cells });
                    // La imagen se pinta desde la cuadrícula al terminar.
                    images.insert(key, Image::new(cols * m.w, rows * m.h));
                    cels.insert((*id, f), Cel { image: key, x: 0, y: 0, opacity: c.opacity });
                    continue;
                }
                total = total.saturating_add(*mw as u64 * *mh as u64 * raw_set.w as u64 * raw_set.h as u64 * 4);
                if total > MAX_BYTES {
                    return Err(too_big());
                }
                // Desplazado, o con tiles que SpriteFox no admite: se dibuja y, si es de tiles, se tesela.
                retile |= set.is_some();
                let pixels = Image { width: raw_set.w, height: raw_set.h * raw_set.count, data: to_rgba(&raw_set.data, bytes_per_pixel, &raw.palette, clear) };
                draw_tiles(*mw, *mh, tiles, *masks, raw_set, &pixels)
            }
        };
        if image.width == 0 || image.height == 0 {
            continue;
        }
        let key = ids.next_id();
        images.insert(key, image);
        cels.insert((*id, f), Cel { image: key, x: c.x, y: c.y, opacity: c.opacity });
    }
    note(lossy, "el volteo por la diagonal en tiles que no son cuadrados");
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
    let mut sprite = Sprite {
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
            tilesets,
            grids,
            motions: vec![],
            rig: None,
        },
        images,
        selection: None,
    };
    // La imagen de un cel de tiles es una caché de su cuadrícula.
    crate::tilemap::repaint_all(&mut sprite);
    let mut doc = Document::from_sprite(sprite, ids);
    if retile {
        // El motor tesela en automático lo que no tiene cuadrícula o no está en (0, 0).
        // Es parte de abrir el archivo: no se queda en el historial.
        doc.history.pushed += 1;
        doc.tiles_sync();
        doc.history = crate::history::History::new();
        doc.tiles = Default::default();
    }
    doc.sprite.validate().map_err(|_| bad())?;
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
    /// Un mapa de tiles: siempre en (0, 0) y con la cuadrícula tal cual.
    Tiles { opacity: u8, cols: u32, rows: u32, cells: Vec<TileRef> },
}

/// Un tileset listo para escribir: sus tiles a la resolución de salida.
struct OutSet<'a> {
    ts: &'a crate::model::Tileset,
    w: u32,
    h: u32,
    tiles: Vec<Image>,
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
            // El mapa de normales no es dibujo: no va al .ase.
            for l in sp.s.layers.iter().filter(|l| l.parent == parent && l.normal_of.is_none()) {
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
        below.filter(|x| x.parent == l.parent && x.kind.has_pixels() && x.normal_of.is_none() && (!x.clip || x.is_background)).last()
    }

    /// ¿Se escribe como capa de tiles? Una recortada, o la de fondo, no puede:
    /// se escribe como imagen, como las demás.
    fn as_tiles(&self, l: &Layer) -> bool {
        l.kind == LayerKind::Tilemap && !l.is_background && self.clip_base(l).is_none() && l.tileset.is_some_and(|t| self.sp.s.tilesets.iter().any(|s| s.id == t))
    }

    /// Los tilesets de las capas que se escriben como tiles, por orden de uso.
    fn tilesets(&self, layers: &[(&Layer, u16)]) -> Vec<OutSet<'_>> {
        let mut out: Vec<OutSet> = Vec::new();
        for &(l, _) in layers.iter().filter(|(l, _)| self.as_tiles(l)) {
            let Some(ts) = self.sp.s.tilesets.iter().find(|t| Some(t.id) == l.tileset) else { continue };
            if out.iter().any(|o| o.ts.id == ts.id) {
                continue;
            }
            let sub = self.sp.subdivision as u32;
            let tiles: Vec<Image> = ts
                .tiles
                .iter()
                .map(|id| {
                    let img = self.sp.images.get(id).cloned().unwrap_or_else(|| Image::new(ts.tile_w * sub, ts.tile_h * sub));
                    if self.k > 1 {
                        let (data, width, height) = crate::render::to_pixel_resolution(&img.data, img.width, img.height, self.k);
                        Image { width, height, data }
                    } else {
                        img
                    }
                })
                .collect();
            let (w, h) = tiles.first().map_or((ts.tile_w, ts.tile_h), |t| (t.width, t.height));
            out.push(OutSet { ts, w, h, tiles });
        }
        out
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
            let tiles = self.as_tiles(l);
            let mut seen: HashMap<CelKey, u16> = HashMap::new();
            for f in 0..sp.s.frames.len() as u32 {
                let Some(c) = sp.s.cels.get(&(l.id, f)) else { continue };
                let mask = base.map(|b| sp.s.cels.get(&(b.id, f)));
                let key = (c.image, c.x, c.y, c.opacity, mask.flatten().map(|m| (m.image, m.x, m.y)));
                // Sin máscara en este frame no es lo mismo que sin recortar.
                let ready = match seen.get(&key) {
                    Some(&frame) => Ready::Link { frame },
                    None if tiles => match sp.s.grids.get(&c.image) {
                        Some(g) => {
                            seen.insert(key, f as u16);
                            Ready::Tiles { opacity: c.opacity, cols: g.cols, rows: g.rows, cells: g.cells.clone() }
                        }
                        None => continue,
                    },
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
    fn new(palette: &[Rgba], cels: &BTreeMap<(u16, u16), Ready>, sets: &[OutSet]) -> Res<Table> {
        let full = || FormatError("Entre los colores y el transparente pasan de 256: quita alguno de la paleta o pasa el sprite a RGBA.".into());
        let mut colors = palette.to_vec();
        let mut index = HashMap::new();
        for (i, c) in colors.iter().enumerate().take(256) {
            index.entry(*c).or_insert(i as u8);
        }
        let mut used = [false; 256];
        let images = cels.values().filter_map(|c| if let Ready::Image { image, .. } = c { Some(image) } else { None });
        for image in images.chain(sets.iter().flat_map(|s| s.tiles.iter())) {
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

/// Comprime con zlib.
fn zip(data: &[u8]) -> Res<Vec<u8>> {
    let mut z = ZlibEncoder::new(Vec::new(), Compression::default());
    z.write_all(data).and_then(|_| z.finish()).map_err(|e| FormatError(format!("No se pudo comprimir: {e}")))
}

/// Los píxeles RGBA como van en el archivo según el modo de color.
fn pixel_bytes(rgba: &[u8], table: Option<&Table>, mode: ColorMode) -> Vec<u8> {
    let px = rgba.chunks_exact(4);
    match (table, mode) {
        (Some(t), _) => px.map(|p| if p[3] == 0 { t.clear } else { t.index[&[p[0], p[1], p[2], p[3]]] }).collect(),
        (None, ColorMode::Grayscale) => px.flat_map(|p| [p[0], p[3]]).collect(),
        _ => rgba.to_vec(),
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
    let sets = w.tilesets(&layers);
    let table = if sp.color_mode == ColorMode::Indexed { Some(Table::new(&sp.s.palette, &cels, &sets)?) } else { None };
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
            head(sp, &layers, &w, palette, &sets, &|d| pixel_bytes(d, table.as_ref(), sp.color_mode), &mut chunks)?;
        }
        for (&(_, layer), cel) in cels.range((f as u16, 0)..=(f as u16, u16::MAX)) {
            let mut o = Out::default();
            o.u16(layer);
            match cel {
                Ready::Link { frame } => {
                    let (x, y, opacity) = match cels.get(&(*frame, layer)) {
                        Some(Ready::Image { x, y, opacity, .. }) => (*x, *y, *opacity),
                        Some(Ready::Tiles { opacity, .. }) => (0, 0, *opacity),
                        _ => continue,
                    };
                    o.u16(x as u16).u16(y as u16).u8(opacity).u16(1).zeros(7).u16(*frame);
                }
                Ready::Image { x, y, opacity, image } => {
                    o.u16(*x as u16).u16(*y as u16).u8(*opacity).u16(2).zeros(7).u16(image.width as u16).u16(image.height as u16);
                    o.bytes(&zip(&pixel_bytes(&image.data, table.as_ref(), sp.color_mode))?);
                }
                Ready::Tiles { opacity, cols, rows, cells } => {
                    o.u16(0).u16(0).u8(*opacity).u16(3).zeros(7).u16(*cols as u16).u16(*rows as u16).u16(32);
                    o.u32(TILE_INDEX).u32(TILE_FLIP_X).u32(TILE_FLIP_Y).u32(TILE_FLIP_D).zeros(10);
                    let raw: Vec<u8> = cells.iter().flat_map(|c| c.to_le_bytes()).collect();
                    o.bytes(&zip(&raw)?);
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
fn head(sp: &Sprite, layers: &[(&Layer, u16)], w: &Writer, palette: &[Rgba], sets: &[OutSet], pixels: &dyn Fn(&[u8]) -> Vec<u8>, chunks: &mut Vec<(u16, Out)>) -> Res<()> {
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
    // Los tilesets van antes de las capas que los usan; su número es su puesto.
    for (n, set) in sets.iter().enumerate() {
        let mut data = Vec::new();
        for t in &set.tiles {
            data.extend(pixels(&t.data));
        }
        let zipped = zip(&data)?;
        add(chunk::TILESET, &|o| {
            // Con los tiles dentro (2) y el 0 como vacío (4).
            o.u32(n as u32).u32(2 | 4).u32(set.tiles.len() as u32).u16(set.w as u16).u16(set.h as u16);
            o.u16(set.ts.base_index.clamp(i16::MIN as i32, i16::MAX as i32) as i16 as u16).zeros(14).text(&set.ts.name);
            o.u32(zipped.len() as u32).bytes(&zipped);
        });
    }
    for &(l, level) in layers {
        let tiles = w.as_tiles(l).then(|| sets.iter().position(|s| Some(s.ts.id) == l.tileset)).flatten();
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
            o.u16(match (l.kind, tiles) {
                (LayerKind::Group, _) => 1,
                (_, Some(_)) => 2,
                _ => 0,
            });
            o.u16(level).zeros(4);
            o.u16(BLENDS.iter().position(|&b| b == l.blend).unwrap_or(0) as u16).u8(l.opacity).zeros(3).text(&l.name);
            if let Some(n) = tiles {
                o.u32(n as u32);
            }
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
    Ok(())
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

    const FLIP_X: u32 = 0x8000_0000;
    const FLIP_Y: u32 = 0x4000_0000;
    const FLIP_D: u32 = 0x2000_0000;

    /// Un tileset de `w`×`h` con estos tiles (cada uno, sus píxeles), con el 0 vacío (o no, según `flags`).
    fn tileset(id: u32, flags: u32, base: i16, name: &str, w: u16, h: u16, tiles: &[Vec<Rgba>]) -> Vec<u8> {
        let px: Vec<u8> = tiles.iter().flatten().flatten().copied().collect();
        chunk(chunk::TILESET, |o| {
            let z = zip(&px);
            o.u32(id).u32(flags | 2).u32(tiles.len() as u32).u16(w).u16(h).u16(base as u16).zeros(14).text(name).u32(z.len() as u32).bytes(&z);
        })
    }
    /// Un mapa de tiles de `w`×`h` celdas con la esquina en (x, y).
    fn map(layer: u16, x: i16, y: i16, w: u16, h: u16, cells: &[u32]) -> Vec<u8> {
        chunk(chunk::CEL, |o| {
            o.u16(layer).u16(x as u16).u16(y as u16).u8(255).u16(3).zeros(7).u16(w).u16(h).u16(32);
            o.u32(0x1FFF_FFFF).u32(FLIP_X).u32(FLIP_Y).u32(FLIP_D).zeros(10);
            o.bytes(&zip(&cells.iter().flat_map(|t| t.to_le_bytes()).collect::<Vec<u8>>()));
        })
    }
    /// Un tile de 2×2: rojo arriba a la izquierda y azul a su derecha.
    fn rb() -> Vec<Rgba> {
        vec![RED, BLUE, NONE, NONE]
    }
    fn open_map(frames: &[Vec<Vec<u8>>]) -> Document {
        let d = open_bytes(&file(32, 1, 0, frames), 3).unwrap();
        d.sprite.validate().unwrap();
        d
    }
    fn tile_layers(d: &Document) -> Vec<&Layer> {
        d.sprite.s.layers.iter().filter(|l| l.kind == LayerKind::Tilemap).collect()
    }
    fn cells(d: &Document, layer: &Layer, f: FrameIdx) -> Vec<u32> {
        d.sprite.s.grids[&d.sprite.s.cels[&(layer.id, f)].image].cells.clone()
    }

    #[test]
    fn tilemaps_open_as_tilemaps() {
        let set = tileset(5, 4, 3, "Suelo", 2, 2, &[vec![NONE; 4], rb()]);
        let cel = map(0, 0, 0, 2, 2, &[1, 1 | FLIP_X, 1 | FLIP_Y, 1 | FLIP_D]);
        let d = open_map(&[vec![set, layer(3, 2, 0, 0, 255, "Suelo"), cel]]);
        let layers = tile_layers(&d);
        assert_eq!(layers.len(), 1);
        let ts = &d.sprite.s.tilesets[0];
        assert_eq!((ts.name.as_str(), ts.tile_w, ts.tile_h, ts.base_index, ts.tiles.len()), ("Suelo", 2, 2, 3, 2));
        assert_eq!(layers[0].tileset, Some(ts.id));
        assert_eq!(d.sprite.images[&ts.tiles[1]].data, rb().concat());
        assert!(d.sprite.images[&ts.tiles[0]].is_empty());
        assert_eq!(cells(&d, layers[0], 0), [1, 1 | FLIP_X, 1 | FLIP_Y, 1 | FLIP_D]);
        let p = |x, y| d.pick(0, x, y);
        assert_eq!([p(0, 0), p(1, 0), p(0, 1)], [RED, BLUE, NONE]);
        assert_eq!([p(2, 0), p(3, 0)], [BLUE, RED]);
        assert_eq!([p(0, 2), p(0, 3), p(1, 3)], [NONE, RED, BLUE]);
        assert_eq!([p(2, 2), p(2, 3), p(3, 2)], [RED, BLUE, NONE]);
        assert!(d.lost.is_empty(), "{:?}", d.lost);
        // Sin el tileset (está en otro archivo), la capa queda vacía y se dice.
        let cel = chunk(chunk::CEL, |o| {
            o.u16(0).zeros(4).u8(255).u16(3).zeros(7).u16(0).u16(0).u16(32).zeros(26).bytes(&zip(&[]));
        });
        let d = open_map(&[vec![layer(3, 2, 0, 0, 255, "Suelo"), cel]]);
        assert_eq!(d.lost, ["los tiles que están en otro archivo"]);
        assert!(tile_layers(&d).is_empty() && d.sprite.s.tilesets.is_empty());
    }

    #[test]
    fn a_tileset_with_a_real_tile_zero_gets_an_empty_one_in_front() {
        let set = tileset(5, 0, 1, "", 2, 2, &[rb()]);
        let cel = map(0, 0, 0, 2, 2, &[0, FLIP_X, 7, u32::MAX]);
        let d = open_map(&[vec![set, layer(3, 2, 0, 0, 255, "Suelo"), cel]]);
        let ts = &d.sprite.s.tilesets[0];
        assert_eq!((ts.name.as_str(), ts.tiles.len()), ("Tileset 1", 2));
        // Los que no existen, o que son «nada», quedan vacíos.
        assert_eq!(cells(&d, tile_layers(&d)[0], 0), [1, 1 | FLIP_X, 0, 0]);
        assert_eq!(d.pick(0, 0, 0), RED);
    }

    #[test]
    fn tilemaps_that_move_by_whole_tiles_move_their_grid() {
        let set = tileset(5, 4, 1, "t", 2, 2, &[vec![NONE; 4], rb(), vec![BLUE; 4]]);
        // Un mapa de una columna y dos filas, una celda a la derecha.
        let a = open_map(&[vec![set.clone(), layer(3, 2, 0, 0, 255, "a"), map(0, 2, 0, 1, 2, &[1, 2])]]);
        assert_eq!(cells(&a, tile_layers(&a)[0], 0), [0, 1, 0, 2]);
        // Uno de dos columnas, medio fuera por la izquierda y con celdas fuera por abajo.
        let b = open_map(&[vec![set.clone(), layer(3, 2, 0, 0, 255, "b"), map(0, -2, 2, 2, 2, &[1, 2, 2, 1])]]);
        assert_eq!(cells(&b, tile_layers(&b)[0], 0), [0, 0, 2, 0]);
        assert_eq!(b.pick(0, 0, 2), BLUE);
        let l = tile_layers(&b)[0];
        assert_eq!(b.sprite.s.cels[&(l.id, 0)].x, 0);
        // Del todo fuera: la capa se queda vacía.
        let c = open_map(&[vec![set, layer(3, 2, 0, 0, 255, "c"), map(0, 40, 0, 1, 1, &[1])]]);
        assert_eq!(cells(&c, tile_layers(&c)[0], 0), [0; 4]);
    }

    #[test]
    fn tilemaps_that_do_not_fall_on_the_grid_are_cut_again() {
        let set = tileset(5, 4, 1, "t", 2, 2, &[vec![NONE; 4], rb()]);
        let mut d = open_map(&[vec![set, layer(3, 2, 0, 0, 255, "a"), map(0, 1, 0, 2, 2, &[1, 1, 1, 1])]]);
        let l = tile_layers(&d)[0].clone();
        let p = |x, y| d.pick(0, x, y);
        // Lo mismo que habría dibujado el mapa en (1, 0), recortado al lienzo.
        assert_eq!([p(0, 0), p(1, 0), p(2, 0), p(3, 0)], [NONE, RED, BLUE, RED]);
        assert_eq!([p(1, 2), p(2, 2), p(3, 2), p(1, 1)], [RED, BLUE, RED, NONE]);
        let cel = d.sprite.s.cels[&(l.id, 0)];
        assert_eq!((cel.x, cel.y), (0, 0));
        assert_eq!(cells(&d, &l, 0).len(), 4);
        assert!(d.sprite.s.tilesets[0].tiles.len() > 2, "salen tiles nuevos");
        assert!(d.history.undo.is_empty(), "abrir no deja pasos que deshacer");
        // Y se puede seguir editando.
        d.tiles_begin(l.id, 0, 1, 0, 0, (false, false)).unwrap();
        d.tiles_end();
        d.sprite.validate().unwrap();
        assert!(d.undo().is_some());
        d.sprite.validate().unwrap();
    }

    #[test]
    fn tiles_that_do_not_divide_the_canvas_or_are_not_square() {
        // Tiles de 3×3 en un lienzo de 4×4: la cuadrícula es de 2×2.
        let red = vec![RED; 9];
        let set = tileset(5, 4, 1, "t", 3, 3, &[vec![NONE; 9], red.clone()]);
        let d = open_map(&[vec![set, layer(3, 2, 0, 0, 255, "a"), map(0, 0, 0, 2, 2, &[1, 0, 0, 1])]]);
        assert_eq!(cells(&d, tile_layers(&d)[0], 0), [1, 0, 0, 1]);
        assert_eq!((d.pick(0, 2, 2), d.pick(0, 3, 0), d.pick(0, 3, 3)), (RED, NONE, RED));
        // Con tiles de 3×2 la diagonal no vale: se pierde y se dice, sin romper nada.
        let set = tileset(5, 4, 1, "t", 3, 2, &[vec![NONE; 6], vec![RED; 6]]);
        let d = open_map(&[vec![set, layer(3, 2, 0, 0, 255, "a"), map(0, 0, 0, 2, 2, &[1 | FLIP_D, 1 | FLIP_X, 0, 1])]]);
        assert_eq!(cells(&d, tile_layers(&d)[0], 0), [1, 1 | FLIP_X, 0, 1]);
        assert_eq!(d.lost, ["el volteo por la diagonal en tiles que no son cuadrados"]);
        // Un tile más grande de lo que admite SpriteFox queda como imagen.
        let set = tileset(5, 4, 1, "t", 2000, 1, &[vec![NONE; 2000], vec![RED; 2000]]);
        let d = open_map(&[vec![set, layer(3, 2, 0, 0, 255, "a"), map(0, 0, 0, 1, 4, &[1, 0, 1, 0])]]);
        assert!(tile_layers(&d).is_empty() && d.sprite.s.tilesets.is_empty());
        assert_eq!((d.pick(0, 0, 0), d.pick(0, 0, 1), d.pick(0, 3, 2)), (RED, NONE, RED));
        assert_eq!(d.lost, ["los tiles de más de 1024 píxeles (quedan como imágenes)"]);
    }

    #[test]
    fn layers_share_tilesets_and_frames_share_grids() {
        let set = tileset(5, 4, 1, "t", 2, 2, &[vec![NONE; 4], rb()]);
        let second = layer(3, 2, 0, 0, 255, "b");
        let link = chunk(chunk::CEL, |o| {
            o.u16(0).zeros(4).u8(255).u16(1).zeros(7).u16(0);
        });
        let d = open_map(&[
            vec![set, layer(3, 2, 0, 0, 255, "a"), second, map(0, 0, 0, 2, 2, &[1, 0, 0, 1]), map(1, 0, 0, 2, 2, &[0, 1, 1, 0])],
            vec![link],
        ]);
        assert_eq!(d.sprite.s.tilesets.len(), 1);
        let l = tile_layers(&d);
        assert!(l.len() == 2 && l[0].tileset.is_some() && l[0].tileset == l[1].tileset);
        assert_eq!(cells(&d, l[0], 0), cells(&d, l[0], 1));
        assert_eq!(d.sprite.s.cels[&(l[0].id, 0)].image, d.sprite.s.cels[&(l[0].id, 1)].image);
        assert_ne!(cells(&d, l[0], 0), cells(&d, l[1], 0));
    }

    #[test]
    fn damaged_tilemaps_never_panic() {
        let set = tileset(5, 4, 1, "Suelo", 2, 2, &[vec![NONE; 4], rb()]);
        let files = [
            file(32, 1, 0, &[vec![set.clone(), layer(3, 2, 0, 0, 255, "a"), map(0, 0, 0, 2, 2, &[1, 1 | FLIP_X, 1 | FLIP_D, 9])]]),
            file(32, 1, 0, &[vec![set, layer(3, 2, 0, 0, 255, "a"), map(0, -3, 1, 2, 2, &[1, 1, 1, 1])]]),
        ];
        for good in files {
            assert!(open_bytes(&good, 1).is_ok());
            for n in 0..good.len() {
                assert!(open_bytes(&good[..n], 1).is_err(), "cortado en {n}");
            }
            for i in 0..good.len() {
                for v in [0, 1, 0x7F, 0x80, 0xFF] {
                    let mut b = good.clone();
                    b[i] = v;
                    if let Ok(d) = open_bytes(&b, 1) {
                        d.sprite.validate().unwrap();
                    }
                }
            }
        }
        // Mapas y tiles que dicen medir una barbaridad, o nada.
        let huge = |tw: u16, th: u16, count: u32, w: u16, h: u16| {
            let set = chunk(chunk::TILESET, |o| {
                let z = zip(&[0; 64]);
                o.u32(5).u32(2 | 4).u32(count).u16(tw).u16(th).zeros(16).text("x").u32(z.len() as u32).bytes(&z);
            });
            file(32, 1, 0, &[vec![set, layer(3, 2, 0, 0, 255, "a"), map(0, 0, 0, w, h, &[1; 4])]])
        };
        for (tw, th, count, w, h) in [(65535, 65535, 65535, 2, 2), (0, 0, 1, 2, 2), (2, 2, 0, 2, 2), (2, 2, u32::MAX, 2, 2), (1024, 1024, 2, 65535, 65535), (2, 2, 4, 65535, 65535)] {
            let _ = open_bytes(&huge(tw, th, count, w, h), 1);
        }
    }

    /* ── Exportar capas de tiles ── */

    /// Un sprite con una capa de tiles de 2×2 en dos frames (el segundo, con el
    /// mismo cel vinculado) y otra capa que usa el mismo tileset.
    fn with_tiles(mode: ColorMode, sub: u8) -> Document {
        // En grises, los colores de las pruebas ya son grises.
        let (c1, c2) = if mode == ColorMode::Grayscale { ([200, 200, 200, 255], [50, 50, 50, 255]) } else { (RED, BLUE) };
        let mut d = Document::new(8, 8, mode, Background::Transparent, sub, 7).unwrap();
        let a = d.layer_add_tilemap(None, None, 2, 2).unwrap();
        d.layer_set(a, LayerProps { name: Some("Suelo".into()), ..Default::default() }).unwrap();
        let ts = d.sprite.layer(a).unwrap().tileset.unwrap();
        d.tileset_set(ts, crate::tilemap::TilesetProps { name: Some("Hierba".into()), base_index: Some(4) }).unwrap();
        // Dos tiles distintos, pintados en modo píxeles.
        let n = sub as i32;
        for (x, y, c) in [(0, 0, c1), (1, 0, c2), (2, 0, c2), (3, 1, c1)] {
            let st = crate::document::StrokeSettings { color: c, unit: crate::document::BrushUnit::Pixel, ..Default::default() };
            d.stroke_begin(a, 0, st, x * n, y * n).unwrap();
            d.stroke_end();
        }
        // Y el primero, repetido con volteos.
        for (x, y, t) in [(2, 2, 1 | FLIP_X), (3, 2, 1 | FLIP_Y), (2, 3, 1 | FLIP_D), (3, 3, 2 | FLIP_X | FLIP_Y)] {
            d.tiles_begin(a, 0, t, x * 2 * n, y * 2 * n, (false, false)).unwrap();
            d.tiles_end();
        }
        // El segundo frame repite el cel; la otra capa usa el mismo tileset.
        d.frame_add(0, true);
        let b = d.layer_add_tilemap(None, Some(ts), 2, 2).unwrap();
        d.tiles_begin(b, 1, 2, 0, 0, (false, false)).unwrap();
        d.tiles_end();
        d.layer_set(b, LayerProps { opacity: Some(128), ..Default::default() }).unwrap();
        d.sprite.validate().unwrap();
        d
    }

    /// Lo que debe conservarse: tilesets, y por capa y frame, su cuadrícula.
    type Sets = Vec<(String, u32, u32, i32, Vec<Vec<u8>>)>;
    type Maps = Vec<(String, u8, Vec<Option<Vec<u32>>>)>;
    fn tiles_of(d: &Document) -> (Sets, Maps) {
        let sets = d.sprite.s.tilesets.iter().map(|t| (t.name.clone(), t.tile_w, t.tile_h, t.base_index, t.tiles.iter().map(|i| d.sprite.images[i].data.clone()).collect())).collect();
        let layers = d
            .sprite
            .s
            .layers
            .iter()
            .filter(|l| l.kind == LayerKind::Tilemap)
            .map(|l| (l.name.clone(), l.opacity, (0..d.sprite.s.frames.len() as u32).map(|f| d.sprite.s.cels.get(&(l.id, f)).map(|c| d.sprite.s.grids[&c.image].cells.clone())).collect()))
            .collect();
        (sets, layers)
    }

    #[test]
    fn tilemaps_survive_a_round_trip() {
        for mode in [ColorMode::Rgba, ColorMode::Indexed, ColorMode::Grayscale] {
            let d = with_tiles(mode, 1);
            let r = again(&d);
            assert_eq!(tiles_of(&r), tiles_of(&d), "{mode:?}");
            assert_eq!(r.sprite.s.tilesets.len(), 1);
            assert!(d.lost.is_empty() && r.lost.is_empty());
            for f in 0..2 {
                assert_eq!(seen(&r.sprite, f), seen(&d.sprite, f), "{mode:?} frame {f}");
            }
            let cels = |d: &Document| d.sprite.s.cels.values().filter(|c| d.sprite.s.grids.contains_key(&c.image)).count();
            assert_eq!(cels(&r), cels(&d));
        }
    }

    #[test]
    fn tilemaps_are_written_as_tilemaps() {
        let d = with_tiles(ColorMode::Rgba, 1);
        let bytes = save(&d.sprite, false).unwrap();
        // Lo que va en el archivo: una capa de tiles y un tileset con sus tiles dentro.
        let mut kinds = Vec::new();
        let mut sets = Vec::new();
        let mut cel_kinds = Vec::new();
        let mut body = In(&bytes[128..]);
        for _ in 0..2 {
            let size = body.u32().unwrap() as usize;
            let mut f = In(body.take(size - 4).unwrap());
            f.skip(2).unwrap();
            let old = f.u16().unwrap();
            f.skip(4).unwrap();
            let new = f.u32().unwrap();
            for _ in 0..if new == 0 { old as u32 } else { new } {
                let size = f.u32().unwrap() as usize;
                let kind = f.u16().unwrap();
                let mut c = In(f.take(size - 6).unwrap());
                match kind {
                    chunk::LAYER => {
                        c.skip(2).unwrap();
                        kinds.push(c.u16().unwrap());
                    }
                    chunk::TILESET => sets.push((c.u32().unwrap(), c.u32().unwrap(), c.u32().unwrap())),
                    chunk::CEL => {
                        c.skip(7).unwrap();
                        cel_kinds.push(c.u16().unwrap());
                    }
                    _ => {}
                }
            }
        }
        // La de fondo, de imagen, y las dos de tiles.
        assert_eq!(kinds, [0, 2, 2]);
        // Un solo tileset, con el 0 vacío (4) y los tiles dentro (2): el vacío y dos más.
        assert_eq!(sets, [(0, 6, 3)]);
        assert!(cel_kinds.iter().all(|&k| k == 3 || k == 1), "{cel_kinds:?}");
    }

    #[test]
    fn tilemaps_follow_the_subdivision() {
        let d = with_tiles(ColorMode::Rgba, 2);
        // A píxeles: los mismos tiles de 2×2 y la misma cuadrícula.
        let r = open_bytes(&save(&d.sprite, true).unwrap(), 9).unwrap();
        r.sprite.validate().unwrap();
        let (sets, layers) = (tiles_of(&r), tiles_of(&d));
        assert_eq!(sets.1, layers.1);
        assert_eq!((sets.0[0].1, sets.0[0].2, sets.0[0].4.len()), (2, 2, 3));
        for f in 0..2 {
            let out = |sp: &Sprite| crate::export::frame_rgba(sp, f, crate::export::ExportOpts { scale: 1, pixel_resolution: true, apply_ratio: false }).0;
            assert_eq!(out(&r.sprite), out(&d.sprite), "frame {f}");
        }
        // A sub-píxeles: los tiles miden lo que miden sus imágenes y la cuadrícula es la misma.
        let r = open_bytes(&save(&d.sprite, false).unwrap(), 9).unwrap();
        r.sprite.validate().unwrap();
        assert_eq!(tiles_of(&r).1, layers.1);
        assert_eq!((r.sprite.s.tilesets[0].tile_w, r.sprite.s.tilesets[0].tile_h), (4, 4));
        assert_eq!(seen(&r.sprite, 0), seen(&d.sprite, 0));
    }

    #[test]
    fn a_clipped_tilemap_goes_as_an_image() {
        let mut d = with_tiles(ColorMode::Rgba, 1);
        let top = d.sprite.s.layers.last().unwrap().id;
        d.layer_set(top, LayerProps { clip: Some(true), ..Default::default() }).unwrap();
        let r = again(&d);
        // La de abajo sigue siendo de tiles; la recortada, ya recortada, como imagen.
        assert_eq!(r.sprite.s.layers.iter().filter(|l| l.kind == LayerKind::Tilemap).count(), 1);
        // La de fondo y la recortada.
        assert_eq!(r.sprite.s.layers.iter().filter(|l| l.kind == LayerKind::Image).count(), 2);
        for f in 0..2 {
            assert_eq!(seen(&r.sprite, f), seen(&d.sprite, f));
        }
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
