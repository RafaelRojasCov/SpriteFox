//! Modelo del documento: sprite, capas, frames, cels, imágenes, tags y paleta.
//! Los píxeles se guardan en RGBA de 8 bits con alfa directa (no premultiplicada).

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub type LayerId = u32;
pub type ImageId = u32;
pub type FrameIdx = u32;
pub type Rgba = [u8; 4];

pub const TRANSPARENT: Rgba = [0, 0, 0, 0];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ColorMode {
    Rgba,
    Grayscale,
    Indexed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LayerKind {
    Image,
    Group,
    /// Una imagen guía, que no es parte del dibujo. Ver `reference`.
    Reference,
    /// Una cuadrícula de tiles en cada frame. Ver `tilemap`.
    Tilemap,
}

impl LayerKind {
    /// ¿Tiene cels con píxeles que se ven (de imagen o de tiles)?
    pub fn has_pixels(self) -> bool {
        matches!(self, LayerKind::Image | LayerKind::Tilemap)
    }
}

/// Cómo se mezcla una capa con lo de debajo. Ver `blend`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BlendMode {
    #[default]
    Normal,
    Multiply,
    Screen,
    Overlay,
    Darken,
    Lighten,
    ColorDodge,
    ColorBurn,
    HardLight,
    SoftLight,
    Difference,
    Exclusion,
    Hue,
    Saturation,
    Color,
    Luminosity,
    Addition,
    Subtract,
    Divide,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Direction {
    Forward,
    Reverse,
    PingPong,
    PingPongReverse,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Image {
    pub width: u32,
    pub height: u32,
    pub data: Vec<u8>,
}

impl Image {
    pub fn new(width: u32, height: u32) -> Self {
        Image { width, height, data: vec![0; (width * height * 4) as usize] }
    }

    pub fn from_fn_rgba(width: u32, height: u32, f: impl Fn(i32, i32) -> Rgba) -> Self {
        let mut img = Image::new(width, height);
        for y in 0..height as i32 {
            for x in 0..width as i32 {
                img.set(x, y, f(x, y));
            }
        }
        img
    }

    pub fn filled(width: u32, height: u32, c: Rgba) -> Self {
        let mut img = Image::new(width, height);
        for px in img.data.chunks_exact_mut(4) {
            px.copy_from_slice(&c);
        }
        img
    }

    #[inline]
    pub fn get(&self, x: i32, y: i32) -> Option<Rgba> {
        if x < 0 || y < 0 || x as u32 >= self.width || y as u32 >= self.height {
            return None;
        }
        let i = ((y as u32 * self.width + x as u32) * 4) as usize;
        Some([self.data[i], self.data[i + 1], self.data[i + 2], self.data[i + 3]])
    }

    #[inline]
    pub fn set(&mut self, x: i32, y: i32, c: Rgba) {
        if x < 0 || y < 0 || x as u32 >= self.width || y as u32 >= self.height {
            return;
        }
        let i = ((y as u32 * self.width + x as u32) * 4) as usize;
        self.data[i..i + 4].copy_from_slice(&c);
    }

    pub fn is_empty(&self) -> bool {
        self.data.chunks_exact(4).all(|p| p[3] == 0)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Layer {
    pub id: LayerId,
    pub uuid: String,
    pub parent: Option<LayerId>,
    pub kind: LayerKind,
    pub name: String,
    pub visible: bool,
    pub locked: bool,
    pub is_background: bool,
    pub continuous: bool,
    pub collapsed: bool,
    pub opacity: u8,
    /// Recortada a la capa de abajo: solo se ve donde esa capa tiene píxeles.
    #[serde(default)]
    pub clip: bool,
    /// No aparece en el papel cebolla.
    #[serde(default)]
    pub onion_ignore: bool,
    #[serde(default)]
    pub blend: BlendMode,
    /// La imagen de una capa de referencia.
    #[serde(skip)]
    pub reference: Option<crate::reference::Reference>,
    /// El tileset de una capa de tiles (solo ellas lo tienen).
    #[serde(default)]
    pub tileset: Option<TilesetId>,
    /// Si es un mapa de normales, de qué capa: sus píxeles son vectores (ver
    /// `lighting`), así que se pinta como cualquiera pero no sale en el dibujo.
    #[serde(default)]
    pub normal_of: Option<LayerId>,
}

pub type TilesetId = u32;

/// Una celda de una capa de tiles: el índice del tile en los bits bajos
/// (`TILE_INDEX`) y los volteos en los tres altos. Ver `tilemap`.
pub type TileRef = u32;

/// Los bits del índice de un `TileRef`.
pub const TILE_INDEX: u32 = 0x1FFF_FFFF;
/// Volteo horizontal.
pub const TILE_FLIP_X: u32 = 0x8000_0000;
/// Volteo vertical.
pub const TILE_FLIP_Y: u32 = 0x4000_0000;
/// Volteo por la diagonal (trasponer). Solo en tiles cuadrados.
pub const TILE_FLIP_D: u32 = 0x2000_0000;

/// Una lista de imágenes del mismo tamaño. `tiles[0]` es el tile vacío.
#[derive(Clone, Debug, PartialEq)]
pub struct Tileset {
    pub id: TilesetId,
    pub uuid: String,
    pub name: String,
    /// Tamaño de cada tile en píxeles (no en sub-píxeles): sus imágenes miden
    /// `tile_w·subdivision × tile_h·subdivision`.
    pub tile_w: u32,
    pub tile_h: u32,
    /// Con qué número se enseña el primer tile no vacío.
    pub base_index: i32,
    pub tiles: Vec<ImageId>,
}

/// La cuadrícula de un cel de una capa de tiles: `cols × rows` celdas, por filas.
#[derive(Clone, Debug, PartialEq)]
pub struct TileGrid {
    pub cols: u32,
    pub rows: u32,
    pub cells: Vec<TileRef>,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Frame {
    pub duration_ms: u16,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Cel {
    pub image: ImageId,
    pub x: i32,
    pub y: i32,
    pub opacity: u8,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Tag {
    pub uuid: String,
    pub name: String,
    pub from: FrameIdx,
    pub to: FrameIdx,
    pub direction: Direction,
    pub repeat: u16,
    pub color: Rgba,
}

/// Todo lo que no son píxeles. Los comandos de estructura (capas, frames,
/// tags, paleta) guardan el antes y el después de esto para deshacer.
#[derive(Clone, Debug, PartialEq)]
pub struct Structure {
    /// Árbol aplanado; índice 0 = abajo. Los hijos de un grupo van justo debajo de él.
    pub layers: Vec<Layer>,
    pub frames: Vec<Frame>,
    pub cels: HashMap<(LayerId, FrameIdx), Cel>,
    pub tags: Vec<Tag>,
    pub palette: Vec<Rgba>,
    /// Por orden; cada uno llega hasta donde empieza el siguiente.
    pub palette_groups: Vec<PaletteGroup>,
    /// Las demás paletas, para tenerlas a mano. Ver `palettes`.
    pub palettes: Vec<ExtraPalette>,
    /// Cuántas de las demás van antes que la del sprite.
    pub palette_at: usize,
    /// Los tilesets del sprite. Ver `tilemap`.
    pub tilesets: Vec<Tileset>,
    /// La cuadrícula de cada imagen de un cel de una capa de tiles (los cels
    /// enlazados comparten imagen y, por tanto, cuadrícula).
    pub grids: HashMap<ImageId, TileGrid>,
    /// Los movimientos con curvas. Ver `motion`.
    pub motions: Vec<crate::motion::Motion>,
    /// El esqueleto para animar por piezas. Ver `rig`.
    pub rig: Option<crate::rig::Rig>,
}

/// Una paleta que no es la del sprite. Ver `palettes`.
#[derive(Clone, Debug, PartialEq)]
pub struct ExtraPalette {
    pub id: u32,
    pub name: String,
    pub colors: Vec<Rgba>,
}

/// Grupo con nombre de la paleta. Ver `palette_groups`.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct PaletteGroup {
    pub id: u32,
    pub name: String,
    /// Posición en la paleta de su primer color.
    pub start: usize,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Sprite {
    pub uuid: String,
    /// Resolución fina (sub-píxeles). El tamaño en píxeles es width / subdivision.
    pub width: u32,
    pub height: u32,
    pub color_mode: ColorMode,
    pub subdivision: u8,
    pub grid: (u32, u32),
    /// Ancho y alto con que se ve cada píxel (2:1, el doble de ancho). No cambia los píxeles. Ver `ratio`.
    pub pixel_ratio: (u8, u8),
    pub s: Structure,
    pub images: HashMap<ImageId, Image>,
    /// Selección actual (no se guarda en el archivo).
    pub selection: Option<Mask>,
}

impl Sprite {
    pub fn layer(&self, id: LayerId) -> Option<&Layer> {
        self.s.layers.iter().find(|l| l.id == id)
    }

    /// La capa con el mapa de normales de `id`, si tiene.
    pub fn normals_of(&self, id: LayerId) -> Option<LayerId> {
        self.s.layers.iter().find(|l| l.normal_of == Some(id)).map(|l| l.id)
    }

    pub fn layer_index(&self, id: LayerId) -> Option<usize> {
        self.s.layers.iter().position(|l| l.id == id)
    }

    /// Visible de verdad: la capa y todos sus grupos padre.
    pub fn effectively_visible(&self, id: LayerId) -> bool {
        let mut cur = self.layer(id);
        while let Some(l) = cur {
            if !l.visible {
                return false;
            }
            cur = l.parent.and_then(|p| self.layer(p));
        }
        true
    }

    /// Bloqueada ella o alguno de sus grupos padre.
    pub fn effectively_locked(&self, id: LayerId) -> bool {
        let mut cur = self.layer(id);
        while let Some(l) = cur {
            if l.locked {
                return true;
            }
            cur = l.parent.and_then(|p| self.layer(p));
        }
        false
    }

    /// ¿`id` está dentro del grupo `group`, a cualquier profundidad?
    pub fn inside(&self, id: LayerId, group: LayerId) -> bool {
        let mut cur = self.layer(id).and_then(|l| l.parent);
        while let Some(p) = cur {
            if p == group {
                return true;
            }
            cur = self.layer(p).and_then(|l| l.parent);
        }
        false
    }

    pub fn depth(&self, id: LayerId) -> u32 {
        let mut d = 0;
        let mut cur = self.layer(id).and_then(|l| l.parent);
        while let Some(p) = cur {
            d += 1;
            cur = self.layer(p).and_then(|l| l.parent);
        }
        d
    }

    /// Comprueba las restricciones duras del modelo. Los tests la llaman tras cada comando.
    pub fn validate(&self) -> Result<(), String> {
        if self.width == 0 || self.height == 0 {
            return Err("el tamaño debe ser al menos 1".into());
        }
        let sub = self.subdivision as u32;
        if !(1..=4).contains(&sub) || !self.width.is_multiple_of(sub) || !self.height.is_multiple_of(sub) {
            return Err("la subdivisión debe dividir exacto el tamaño".into());
        }
        if !crate::ratio::PIXEL_RATIOS.contains(&self.pixel_ratio) {
            return Err("esa relación de aspecto de píxel no existe".into());
        }
        if self.s.frames.is_empty() || self.s.layers.is_empty() {
            return Err("hace falta al menos un frame y una capa".into());
        }
        let bgs: Vec<usize> = self.s.layers.iter().enumerate().filter(|(_, l)| l.is_background).map(|(i, _)| i).collect();
        if bgs.len() > 1 || bgs.first().is_some_and(|&i| i != 0) {
            return Err("como mucho una capa de fondo, y abajo del todo".into());
        }
        for l in &self.s.layers {
            if let Some(p) = l.parent {
                match self.layer(p) {
                    Some(g) if g.kind == LayerKind::Group => {}
                    _ => return Err(format!("la capa {} tiene un padre que no es un grupo", l.name)),
                }
            }
            if (l.kind == LayerKind::Reference) != l.reference.is_some() {
                return Err(format!("a la capa de referencia {} le falta su imagen", l.name));
            }
            if let Some(of) = l.normal_of {
                if l.kind != LayerKind::Image || self.layer(of).is_none_or(|b| !b.kind.has_pixels() || b.normal_of.is_some()) {
                    return Err(format!("el mapa de normales {} no es de ninguna capa", l.name));
                }
                if self.normals_of(of) != Some(l.id) {
                    return Err("una capa tiene más de un mapa de normales".into());
                }
            }
            if (l.kind == LayerKind::Tilemap) != l.tileset.is_some() {
                return Err(format!("a la capa de tiles {} le falta su tileset", l.name));
            }
        }
        let n = self.s.frames.len() as u32;
        for t in &self.s.tags {
            if t.from > t.to || t.to >= n {
                return Err(format!("la etiqueta {} se sale de los frames", t.name));
            }
        }
        for f in &self.s.frames {
            if f.duration_ms == 0 {
                return Err("la duración de un frame es al menos 1 ms".into());
            }
        }
        for ((l, f), c) in &self.s.cels {
            if *f >= n || self.layer(*l).is_none_or(|l| l.kind == LayerKind::Reference) || !self.images.contains_key(&c.image) {
                return Err("un cel apunta a algo que no existe".into());
            }
        }
        crate::tilemap::validate(self)
    }
}

/// Generador de identificadores con forma de UUID v4. Determinista a partir
/// de una semilla (la pone la interfaz), así que no necesita `getrandom` en wasm.
#[derive(Clone, Debug)]
pub struct Ids {
    state: u64,
    next: u32,
}

impl Ids {
    pub fn new(seed: u64) -> Self {
        Ids { state: seed | 1, next: 1 }
    }

    pub fn next_id(&mut self) -> u32 {
        let id = self.next;
        self.next += 1;
        id
    }

    pub fn bump_past(&mut self, id: u32) {
        if id >= self.next {
            self.next = id + 1;
        }
    }

    fn rand(&mut self) -> u64 {
        // xorshift64*
        let mut x = self.state;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.state = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }

    pub fn uuid(&mut self) -> String {
        let a = self.rand();
        let b = self.rand();
        let mut bytes = [0u8; 16];
        bytes[..8].copy_from_slice(&a.to_le_bytes());
        bytes[8..].copy_from_slice(&b.to_le_bytes());
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        let h: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
        format!("{}-{}-{}-{}-{}", &h[0..8], &h[8..12], &h[12..16], &h[16..20], &h[20..32])
    }
}

pub fn rgba_to_hex(c: Rgba) -> String {
    format!("#{:02x}{:02x}{:02x}{:02x}", c[0], c[1], c[2], c[3])
}

pub fn hex_to_rgba(s: &str) -> Option<Rgba> {
    let s = s.strip_prefix('#')?;
    let p = |i: usize| u8::from_str_radix(s.get(i..i + 2)?, 16).ok();
    match s.len() {
        6 => Some([p(0)?, p(2)?, p(4)?, 255]),
        8 => Some([p(0)?, p(2)?, p(4)?, p(6)?]),
        _ => None,
    }
}

/// Paleta inicial propia: grises y cuatro rampas con desplazamiento de tono.
pub fn default_palette() -> Vec<Rgba> {
    fn hsl(h: f32, s: f32, l: f32) -> Rgba {
        let k = |n: f32| (n + h / 30.0) % 12.0;
        let a = s * l.min(1.0 - l);
        let f = |n: f32| l - a * (-1.0f32).max((k(n) - 3.0).min((9.0 - k(n)).min(1.0)));
        let to = |x: f32| (x * 255.0).round() as u8;
        [to(f(0.0)), to(f(8.0)), to(f(4.0)), 255]
    }
    let mut p = Vec::with_capacity(32);
    for i in 0..8 {
        p.push(hsl(0.0, 0.0, i as f32 / 7.0));
    }
    for i in 0..8 {
        p.push(hsl(10.0 + i as f32 * 6.0, 0.65, 0.18 + i as f32 * 0.09));
    }
    for i in 0..8 {
        p.push(hsl(150.0 - i as f32 * 8.0, 0.45, 0.16 + i as f32 * 0.09));
    }
    for i in 0..8 {
        p.push(hsl(235.0 - i as f32 * 5.0, 0.5, 0.18 + i as f32 * 0.09));
    }
    p
}

/* ───────────── Máscara de selección ───────────── */

/// Máscara de selección en píxeles finos: un rectángulo envolvente y un bit
/// por sub-píxel dentro de él.
#[derive(Clone, Debug, PartialEq)]
pub struct Mask {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
    bits: Vec<bool>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SelectMode {
    Replace,
    Add,
    Subtract,
    Intersect,
}

impl Mask {
    pub fn rect(x: i32, y: i32, w: u32, h: u32) -> Mask {
        Mask { x, y, w, h, bits: vec![true; (w * h) as usize] }
    }

    pub fn from_fn(x: i32, y: i32, w: u32, h: u32, f: impl Fn(i32, i32) -> bool) -> Mask {
        let mut bits = Vec::with_capacity((w * h) as usize);
        for ly in 0..h as i32 {
            for lx in 0..w as i32 {
                bits.push(f(x + lx, y + ly));
            }
        }
        Mask { x, y, w, h, bits }
    }

    #[inline]
    pub fn contains(&self, x: i32, y: i32) -> bool {
        let (lx, ly) = (x - self.x, y - self.y);
        lx >= 0 && ly >= 0 && (lx as u32) < self.w && (ly as u32) < self.h && self.bits[(ly as u32 * self.w + lx as u32) as usize]
    }

    /// Recorta al lienzo y ajusta el rectángulo a lo seleccionado. None si queda vacía.
    pub fn normalized(&self, cw: u32, ch: u32) -> Option<Mask> {
        let (mut x0, mut y0, mut x1, mut y1) = (i32::MAX, i32::MAX, i32::MIN, i32::MIN);
        for ly in 0..self.h as i32 {
            for lx in 0..self.w as i32 {
                let (x, y) = (self.x + lx, self.y + ly);
                if x < 0 || y < 0 || x >= cw as i32 || y >= ch as i32 || !self.bits[(ly as u32 * self.w + lx as u32) as usize] {
                    continue;
                }
                x0 = x0.min(x);
                y0 = y0.min(y);
                x1 = x1.max(x);
                y1 = y1.max(y);
            }
        }
        if x0 > x1 {
            return None;
        }
        Some(Mask::from_fn(x0, y0, (x1 - x0 + 1) as u32, (y1 - y0 + 1) as u32, |x, y| self.contains(x, y)))
    }

    /// Combina `cur` (la selección actual, si hay) con `new` según el modo.
    pub fn combine(cur: Option<&Mask>, new: &Mask, mode: SelectMode) -> Option<Mask> {
        match (mode, cur) {
            (SelectMode::Replace, _) | (SelectMode::Add, None) => Some(new.clone()),
            (SelectMode::Subtract | SelectMode::Intersect, None) => None,
            (SelectMode::Add, Some(a)) => {
                let x0 = a.x.min(new.x);
                let y0 = a.y.min(new.y);
                let x1 = (a.x + a.w as i32).max(new.x + new.w as i32);
                let y1 = (a.y + a.h as i32).max(new.y + new.h as i32);
                Some(Mask::from_fn(x0, y0, (x1 - x0) as u32, (y1 - y0) as u32, |x, y| a.contains(x, y) || new.contains(x, y)))
            }
            (SelectMode::Subtract, Some(a)) => Some(Mask::from_fn(a.x, a.y, a.w, a.h, |x, y| a.contains(x, y) && !new.contains(x, y))),
            (SelectMode::Intersect, Some(a)) => Some(Mask::from_fn(a.x, a.y, a.w, a.h, |x, y| a.contains(x, y) && new.contains(x, y))),
        }
    }

    /// Un byte por sub-píxel del rectángulo (255 = seleccionado), para la interfaz.
    pub fn bytes(&self) -> Vec<u8> {
        self.bits.iter().map(|&b| if b { 255 } else { 0 }).collect()
    }

    pub fn len_bytes(&self) -> usize {
        self.bits.len()
    }
}
