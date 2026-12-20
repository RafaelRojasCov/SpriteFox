//! El documento abierto: el sprite, su historial y los comandos que lo cambian.
//! Todo comando que modifica algo entra en el historial y sube `revision`.

use crate::history::{diff_tiles, Entry, History, Op};
use crate::model::*;
use crate::render;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Tool {
    Pencil,
    Eraser,
    Line,
    Rectangle,
    Ellipse,
    /// A mano alzada: al soltar se cierra.
    Contour,
    /// Una esquina por punto: ver `stroke_path`.
    Polygon,
    /// Una línea doblada, de un punto a otro: ver `stroke_path`.
    Curve,
    /// Mover el contenido del cel (en unidades del pincel: píxeles o sub-píxeles).
    Move,
    /// Degradado de `color` a `color2`, desde donde se empieza hasta donde se suelta.
    Gradient,
}

impl Tool {
    fn is_shape(self) -> bool {
        matches!(self, Tool::Line | Tool::Rectangle | Tool::Ellipse | Tool::Move | Tool::Gradient)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BrushShape {
    Square,
    Circle,
    /// Un trazo recto de `size` unidades girado `angle` grados (caligrafía).
    Line,
}

/// Desplazamientos (en unidades) que cubre el pincel alrededor de su centro.
pub fn brush_offsets(shape: BrushShape, size: u32, angle: i32) -> Vec<(i32, i32)> {
    let size = size.max(1) as i32;
    let r0 = -(size - 1) / 2;
    match shape {
        BrushShape::Line => {
            // Extremos a ±(size−1)/2 del centro; 0° es horizontal y crece en sentido antihorario.
            let a = (angle as f32).to_radians();
            let h = (size - 1) as f32 / 2.0;
            let (cx, cy) = (a.cos() * h, -a.sin() * h);
            // Las mitades se redondean hacia arriba a la izquierda, como el pincel cuadrado de tamaño par.
            let r = |v: f32| r0 + (v - 0.5 - 1e-4).ceil() as i32;
            let p0 = (r(h - cx), r(h - cy));
            let p1 = (r(h + cx), r(h + cy));
            line(p0, p1)
        }
        _ => {
            let mut v = Vec::with_capacity((size * size) as usize);
            for dy in r0..r0 + size {
                for dx in r0..r0 + size {
                    if shape == BrushShape::Circle && size > 2 {
                        let c = (size as f32 - 1.0) / 2.0 + r0 as f32;
                        let (fx, fy) = (dx as f32 - c, dy as f32 - c);
                        if fx * fx + fy * fy > (size as f32 / 2.0).powi(2) {
                            continue;
                        }
                    }
                    v.push((dx, dy));
                }
            }
            v
        }
    }
}

/// Qué unidades caen dentro del rectángulo de `a` a `b` (incluidos) con las
/// esquinas redondeadas. El radio no pasa de la mitad del lado corto; con 1 se
/// va solo la unidad de cada esquina.
fn rounded(a: (i32, i32), b: (i32, i32), radius: u32) -> impl Fn(i32, i32) -> bool {
    let (w, h) = ((b.0 - a.0 + 1) as f32, (b.1 - a.1 + 1) as f32);
    let r = if radius == 0 { 0.0 } else { (radius as f32 + 1.0).min(w / 2.0).min(h / 2.0) };
    move |x, y| {
        if x < a.0 || x > b.0 || y < a.1 || y > b.1 {
            return false;
        }
        // Cuánto se mete en la esquina el centro de la unidad; negativo, fuera de ella.
        let dx = r - (x - a.0).min(b.0 - x) as f32 - 0.5;
        let dy = r - (y - a.1).min(b.1 - y) as f32 - 0.5;
        // Un pelo menos que el radio: así cada radio da una curva distinta.
        dx <= 0.0 || dy <= 0.0 || dx * dx + dy * dy <= (r - 0.25).powi(2)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BrushUnit {
    /// Bloques alineados de subdivision × subdivision.
    Pixel,
    /// Cada sub-píxel.
    Subpixel,
}

/// Cómo se combina el color del pincel con lo que ya hay.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Ink {
    /// El color se mezcla con lo de debajo según su alfa.
    #[default]
    Compose,
    /// Copia color y alfa tal cual: deja el píxel semitransparente.
    Replace,
    /// Solo pinta donde ya hay color, y cada píxel conserva su alfa.
    LockAlpha,
    /// Cada píxel pasa al siguiente color de una rampa (ver `shade`).
    Shade,
}

fn opaque() -> u8 {
    255
}

/// Opciones del bote de pintura.
#[derive(Clone, Copy, Debug, Deserialize)]
pub struct FillOpts {
    /// Solo el área conectada (si no, todos los píxeles de ese color).
    pub contiguous: bool,
    pub tolerance: u8,
    /// Conectar también en diagonal (8 vecinos en lugar de 4).
    #[serde(default)]
    pub diagonal: bool,
    /// Decidir el área por lo que se ve (todas las capas visibles), no por la capa.
    #[serde(default)]
    pub all_layers: bool,
    /// No salir de la celda de la grilla donde empieza.
    #[serde(default)]
    pub stop_at_grid: bool,
    /// Lado de esa celda, en píxeles; 0 = la del sprite.
    #[serde(default)]
    pub cell: u32,
    #[serde(default = "opaque")]
    pub opacity: u8,
    /// Modo mosaico: el área sigue por el borde contrario.
    #[serde(default)]
    pub tile_x: bool,
    #[serde(default)]
    pub tile_y: bool,
    /// Capas de tiles: rellenar celdas (con `tile`) o píxeles, y cómo pasar
    /// esos píxeles a los tiles. Ver `tilemap`.
    #[serde(default)]
    pub tile_mode: crate::tilemap::TileMode,
    #[serde(default)]
    pub tile_pixel_mode: crate::tilemap::TilePixelMode,
    #[serde(default)]
    pub tile: TileRef,
}

/// Modo mosaico: un punto de una copia del lienzo, en el lienzo.
pub(crate) fn wrap((x, y): (i32, i32), (tile_x, tile_y): (bool, bool), w: i32, h: i32) -> (i32, i32) {
    (if tile_x { x.rem_euclid(w) } else { x }, if tile_y { y.rem_euclid(h) } else { y })
}

impl Default for FillOpts {
    fn default() -> Self {
        FillOpts {
            contiguous: true,
            tolerance: 0,
            diagonal: false,
            all_layers: false,
            stop_at_grid: false,
            cell: 0,
            opacity: 255,
            tile_x: false,
            tile_y: false,
            tile_mode: Default::default(),
            tile_pixel_mode: Default::default(),
            tile: 0,
        }
    }
}

/// Los píxeles de `src` parecidos a `target` (bote y varita): los conectados con
/// `start` o, si no es contiguo, todos. `inside` dice por dónde se puede pasar.
pub(crate) fn flood(src: &Image, start: (i32, i32), target: Rgba, o: FillOpts, inside: impl Fn(i32, i32) -> bool) -> Vec<bool> {
    let tol = o.tolerance as i32;
    let near = |c: Rgba| (0..4).all(|i| (c[i] as i32 - target[i] as i32).abs() <= tol);
    let (w, h) = (src.width as i32, src.height as i32);
    let mut hit = vec![false; (w * h) as usize];
    if o.contiguous {
        let mut stack = vec![start];
        while let Some(p) = stack.pop() {
            let (x, y) = wrap(p, (o.tile_x, o.tile_y), w, h);
            if x < 0 || y < 0 || x >= w || y >= h {
                continue;
            }
            let i = (y * w + x) as usize;
            if hit[i] || !inside(x, y) || !near(src.get(x, y).unwrap()) {
                continue;
            }
            hit[i] = true;
            stack.extend([(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)]);
            if o.diagonal {
                stack.extend([(x + 1, y + 1), (x - 1, y - 1), (x - 1, y + 1), (x + 1, y - 1)]);
            }
        }
    } else {
        for (i, px) in src.data.chunks_exact(4).enumerate() {
            let (x, y) = ((i as i32) % w, (i as i32) / w);
            hit[i] = near([px[0], px[1], px[2], px[3]]) && inside(x, y);
        }
    }
    hit
}

/// Simetría por las diagonales que pasan por (x/2, y/2) píxeles finos. Para que
/// los reflejos casen, `y - x` debe ser el doble de un número entero de unidades.
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct Diagonal {
    /// De arriba a la izquierda a abajo a la derecha.
    pub down: bool,
    /// De abajo a la izquierda a arriba a la derecha.
    pub up: bool,
    pub x: i32,
    pub y: i32,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct StrokeSettings {
    pub tool: Tool,
    pub color: Rgba,
    /// En unidades del pincel (píxeles o sub-píxeles).
    pub size: u32,
    pub shape: BrushShape,
    /// Ángulo del pincel de línea, en grados.
    #[serde(default)]
    pub angle: i32,
    pub unit: BrushUnit,
    pub pixel_perfect: bool,
    /// Rectángulo y elipse rellenos.
    #[serde(default)]
    pub filled: bool,
    /// Rectángulo: radio de las esquinas, en unidades del pincel.
    #[serde(default)]
    pub radius: u32,
    /// Opacidad de la herramienta (0–255): multiplica el alfa del color, o
    /// cuánto quita el borrador.
    #[serde(default = "opaque")]
    pub opacity: u8,
    #[serde(default)]
    pub ink: Ink,
    /// Simetría: el píxel fino x también se pinta en `mirror_x - 1 - x` (el
    /// eje está en `mirror_x / 2`). Igual en vertical con `mirror_y`.
    #[serde(default)]
    pub mirror_x: Option<i32>,
    #[serde(default)]
    pub mirror_y: Option<i32>,
    #[serde(default)]
    pub diagonal: Option<Diagonal>,
    /// Degradado: color final, forma y tramado.
    #[serde(default)]
    pub color2: Rgba,
    #[serde(default)]
    pub radial: bool,
    /// Lado de la matriz de Bayer (2, 4 u 8), o 0 para mezclar los colores.
    #[serde(default)]
    pub dither: u8,
    /// Modo mosaico: lo que sale por un borde entra por el contrario.
    #[serde(default)]
    pub tile_x: bool,
    #[serde(default)]
    pub tile_y: bool,
    /// Presión de la tableta (lápiz y borrador).
    #[serde(default)]
    pub pen: Option<crate::pen::Pen>,
    /// Capas de tiles: poner tiles enteros o pintar píxeles, cómo pasar esos
    /// píxeles a los tiles y qué tile pone el lápiz. Ver `tilemap`.
    #[serde(default)]
    pub tile_mode: crate::tilemap::TileMode,
    #[serde(default)]
    pub tile_pixel_mode: crate::tilemap::TilePixelMode,
    #[serde(default)]
    pub tile: TileRef,
}

impl Default for StrokeSettings {
    fn default() -> Self {
        StrokeSettings {
            tool: Tool::Pencil,
            color: [0, 0, 0, 255],
            size: 1,
            shape: BrushShape::Square,
            angle: 0,
            unit: BrushUnit::Pixel,
            pixel_perfect: false,
            filled: false,
            radius: 0,
            opacity: 255,
            ink: Ink::Compose,
            mirror_x: None,
            mirror_y: None,
            diagonal: None,
            color2: TRANSPARENT,
            radial: false,
            dither: 0,
            tile_x: false,
            tile_y: false,
            pen: None,
            tile_mode: Default::default(),
            tile_pixel_mode: Default::default(),
            tile: 0,
        }
    }
}

impl StrokeSettings {
    /// Modo mosaico: un punto de una copia, en el lienzo de `w`×`h`.
    fn wrap(&self, p: (i32, i32), w: i32, h: i32) -> (i32, i32) {
        wrap(p, (self.tile_x, self.tile_y), w, h)
    }

    /// El bloque de n×n que empieza en (x, y) y sus reflejos por los ejes de
    /// simetría, sin envolver. Puede salir alguno repetido.
    fn images(&self, x: i32, y: i32, n: i32) -> impl Iterator<Item = (i32, i32)> {
        let mut out = [(x, y); 8];
        let mut k = 1;
        let mut add = |f: &dyn Fn((i32, i32)) -> (i32, i32)| {
            for i in 0..k {
                out[k + i] = f(out[i]);
            }
            k *= 2;
        };
        let (mut ax, mut ay) = (self.mirror_x, self.mirror_y);
        if let Some(d) = self.diagonal.filter(|d| d.down || d.up) {
            let s = (d.y - d.x).div_euclid(2);
            let turn = |p: (i32, i32)| (d.x - n - p.0, d.y - n - p.1);
            let swap = |p: (i32, i32)| (p.1 - s, p.0 + s);
            let both = ax.is_some() || ay.is_some() || (d.down && d.up);
            if d.down || both {
                add(&swap);
            } else {
                add(&|p| turn(swap(p)));
            }
            if ax.is_some() || ay.is_some() {
                // Una diagonal y otro eje: el dibujo se repite en las ocho partes.
                (ax, ay) = (Some(d.x), Some(d.y));
            } else if both {
                add(&turn);
            }
        }
        if let Some(a) = ax {
            add(&|p| (a - n - p.0, p.1));
        }
        if let Some(a) = ay {
            add(&|p| (p.0, a - n - p.1));
        }
        out.into_iter().take(k)
    }

    /// El píxel fino y sus reflejos, en el lienzo de `w`×`h`.
    fn mirrors(&self, x: i32, y: i32, (w, h): (i32, i32)) -> impl Iterator<Item = (i32, i32)> {
        let tile = (self.tile_x, self.tile_y);
        self.images(x, y, 1).map(move |p| wrap(p, tile, w, h))
    }

    /// Lo que toca en el lienzo un rectángulo sin envolver: si cruza un borde
    /// del mosaico, todo ese lado.
    fn wrap_rect(&self, r: Rect, (w, h): (i32, i32)) -> Rect {
        let axis = |tile: bool, at: i32, len: i32, max: i32| if tile && (at < 0 || at + len > max) { (0, max) } else { (at, len) };
        let ((x, rw), (y, rh)) = (axis(self.tile_x, r.x, r.w, w), axis(self.tile_y, r.y, r.h, h));
        Rect { x, y, w: rw, h: rh }
    }

    /// El bloque de n×n que empieza en (bx, by) y sus reflejos.
    fn mirror_blocks(self, bx: i32, by: i32, n: i32, canvas: (i32, i32)) -> impl Iterator<Item = Rect> {
        self.images(bx, by, n).map(move |(x, y)| self.wrap_rect(Rect { x, y, w: n, h: n }, canvas))
    }

    /// El color que queda en un píxel que tenía `under` antes del trazo, o
    /// `None` si este píxel no se toca. `mixes` es falso en indexado.
    pub(crate) fn ink_pixel(&self, under: Rgba, mixes: bool) -> Option<Rgba> {
        let c = self.color;
        if self.tool == Tool::Eraser {
            if self.opacity == 255 || !mixes {
                return Some(TRANSPARENT);
            }
            let a = (under[3] as u32 * (255 - self.opacity as u32) + 127) / 255;
            return Some(if a == 0 { TRANSPARENT } else { [under[0], under[1], under[2], a as u8] });
        }
        match self.ink {
            Ink::LockAlpha if under[3] == 0 => None,
            Ink::LockAlpha if !mixes => Some(c),
            Ink::LockAlpha => {
                let m = over(c, [under[0], under[1], under[2], 255]);
                Some([m[0], m[1], m[2], under[3]])
            }
            Ink::Replace => Some(c),
            Ink::Compose if c[3] == 255 || !mixes => Some(c),
            Ink::Compose => Some(over(c, under)),
            Ink::Shade => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Background {
    Transparent,
    White,
    Black,
}

/// Rectángulo en píxeles finos, para decir al renderer qué subir.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

impl Rect {
    pub fn contains(self, x: i32, y: i32) -> bool {
        x >= self.x && y >= self.y && x < self.x + self.w && y < self.y + self.h
    }

    pub fn union(self, o: Rect) -> Rect {
        if self.w <= 0 || self.h <= 0 {
            return o;
        }
        if o.w <= 0 || o.h <= 0 {
            return self;
        }
        let x0 = self.x.min(o.x);
        let y0 = self.y.min(o.y);
        let x1 = (self.x + self.w).max(o.x + o.w);
        let y1 = (self.y + self.h).max(o.y + o.h);
        Rect { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
    }
}

/// Pincel con dibujo propio, para el próximo trazo.
pub struct BrushImage {
    pub image: Image,
    /// Subdivisión del sprite del que salió.
    pub sub: u8,
    /// El dibujo está fijo en el lienzo y el pincel lo va descubriendo; si no,
    /// cada toque estampa el dibujo entero.
    pub pattern: bool,
}

struct Stroke {
    settings: StrokeSettings,
    /// El dibujo del pincel, ya en la resolución y los colores del sprite.
    brush: Option<BrushImage>,
    image: ImageId,
    before: Image,
    created: Option<(Box<Structure>, Image)>,
    /// Primera y última posición en unidades del pincel.
    start: (i32, i32),
    last: (i32, i32),
    /// Contorno, polígono y curva: los puntos, en unidades del pincel.
    path: Vec<(i32, i32)>,
    /// Últimas unidades pintadas, para el trazo limpio (pixel-perfect).
    recent: Vec<(i32, i32)>,
    /// Veces que el trazo pasó por cada unidad: el trazo limpio solo devuelve
    /// una esquina a como estaba si el trazo no la había pintado antes.
    hits: std::collections::HashMap<(i32, i32), u32>,
    label: &'static str,
    /// Mover cel: posición de partida y estructura de antes.
    moving: Option<(Vec<CelAt>, Box<Structure>)>,
    /// Presión de la tableta, si el trazo es de un lápiz.
    pen: Option<crate::pen::Live>,
    /// Modo píxeles manual en una capa de tiles: lo pintado se repite en vivo.
    echo: Option<crate::tilemap::Echo>,
}

/// Capas, el frame a la vista y el tramo de frames (ambos incluidos).
pub type CelSpan<'a> = (&'a [LayerId], FrameIdx, (FrameIdx, FrameIdx));

/// La imagen de un cel y su posición.
type CelAt = (ImageId, (i32, i32));

/// Metadatos para la interfaz: sin píxeles, se serializan a JSON tras cada comando.
#[derive(Serialize)]
pub struct Meta {
    pub width: u32,
    pub height: u32,
    pub subdivision: u8,
    pub color_mode: ColorMode,
    pub grid: (u32, u32),
    pub pixel_ratio: (u8, u8),
    pub layers: Vec<LayerMeta>,
    pub frames: Vec<Frame>,
    pub cels: Vec<CelMeta>,
    pub tags: Vec<TagMeta>,
    pub palette: Vec<String>,
    pub palette_groups: Vec<PaletteGroup>,
    pub palettes: Vec<PaletteMeta>,
    pub palette_at: usize,
    pub revision: u64,
    pub dirty: bool,
    pub undo_label: Option<String>,
    pub redo_label: Option<String>,
    /// Rectángulo de la selección, en píxeles finos.
    pub selection: Option<Rect>,
    /// Transformación en curso del contenido flotante.
    pub floating: Option<crate::selection::Transform>,
    /// Los tilesets. Ver `tilemap`.
    pub tilesets: Vec<crate::tilemap::TilesetMeta>,
}

#[derive(Serialize)]
pub struct PaletteMeta {
    pub id: u32,
    pub name: String,
    pub colors: Vec<String>,
}

#[derive(Serialize)]
pub struct LayerMeta {
    pub id: LayerId,
    pub parent: Option<LayerId>,
    pub kind: LayerKind,
    pub name: String,
    pub visible: bool,
    pub locked: bool,
    pub is_background: bool,
    pub continuous: bool,
    pub collapsed: bool,
    pub opacity: u8,
    pub clip: bool,
    pub onion_ignore: bool,
    pub blend: BlendMode,
    pub depth: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reference: Option<crate::reference::ReferenceMeta>,
    /// El tileset de una capa de tiles.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tileset: Option<TilesetId>,
    /// De qué capa es este mapa de normales.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub normal_of: Option<LayerId>,
}

#[derive(Serialize)]
pub struct CelMeta {
    pub layer: LayerId,
    pub frame: FrameIdx,
    /// Comparte imagen con el cel del frame anterior.
    pub linked: bool,
    pub empty: bool,
    pub opacity: u8,
}

#[derive(Serialize)]
pub struct TagMeta {
    pub name: String,
    pub from: FrameIdx,
    pub to: FrameIdx,
    pub direction: Direction,
    pub repeat: u16,
    pub color: String,
}

/// Propiedades de etiqueta que la interfaz puede cambiar (todas opcionales).
#[derive(Deserialize, Default)]
pub struct TagProps {
    pub name: Option<String>,
    pub from: Option<FrameIdx>,
    pub to: Option<FrameIdx>,
    pub direction: Option<Direction>,
    /// 0 = sin fin.
    pub repeat: Option<u16>,
    #[serde(skip)]
    pub color: Option<Rgba>,
}

/// Propiedades de capa que la interfaz puede cambiar (todas opcionales).
#[derive(Deserialize, Default)]
pub struct LayerProps {
    pub name: Option<String>,
    pub visible: Option<bool>,
    pub locked: Option<bool>,
    pub continuous: Option<bool>,
    pub collapsed: Option<bool>,
    pub opacity: Option<u8>,
    pub clip: Option<bool>,
    pub onion_ignore: Option<bool>,
    pub blend: Option<BlendMode>,
    /// Dónde va una referencia: [x, y, ancho, alto] en píxeles finos.
    pub place: Option<[f64; 4]>,
}

pub struct Document {
    pub sprite: Sprite,
    pub history: History,
    pub ids: Ids,
    pub revision: u64,
    saved_revision: u64,
    /// Por dónde iba el historial al guardar (ver `History::mark`).
    saved_mark: u64,
    stroke: Option<Stroke>,
    /// Contenido de la selección levantado para moverlo, escalarlo o girarlo.
    pub(crate) floating: Option<crate::selection::Floating>,
    /// La última selección que hubo, para «Volver a seleccionar».
    pub(crate) last_selection: Option<Mask>,
    /// El dibujo del pincel del próximo trazo.
    brush: Option<BrushImage>,
    /// La rampa de la tinta de sombreado.
    pub(crate) shade: crate::shade::Shade,
    /// Cel desplazado que se está editando en coordenadas del lienzo (ver `cels`).
    pub(crate) windows: Vec<crate::cels::Window>,
    /// Lo que traía el archivo y SpriteFox no tiene (al abrir un `.ase`).
    pub lost: Vec<&'static str>,
    /// El gesto en modo tiles y lo que falta pasar a los tiles. Ver `tilemap`.
    pub(crate) tiles: crate::tilemap::TileState,
}

#[derive(Debug, PartialEq)]
pub enum Error {
    Invalid(String),
    Locked,
    Hidden,
    NotImage,
    Reference,
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::Invalid(s) => write!(f, "{s}"),
            Error::Locked => write!(f, "La capa está bloqueada."),
            Error::Hidden => write!(f, "La capa está oculta."),
            Error::NotImage => write!(f, "En un grupo no se puede dibujar: elige una capa de imagen."),
            Error::Reference => write!(f, "La capa de referencia es solo una guía: para dibujar, elige otra capa."),
        }
    }
}

impl Document {
    /// `width` y `height` en píxeles; el documento guarda width·subdivision.
    pub fn new(width: u32, height: u32, color_mode: ColorMode, bg: Background, subdivision: u8, seed: u64) -> Result<Self, Error> {
        if !(1..=65535).contains(&width) || !(1..=65535).contains(&height) {
            return Err(Error::Invalid("Usa un tamaño entre 1 y 65535 píxeles.".into()));
        }
        if !(1..=4).contains(&subdivision) {
            return Err(Error::Invalid("La subdivisión va de 1 a 4.".into()));
        }
        let sub = subdivision as u32;
        let (fw, fh) = (width * sub, height * sub);
        let mut ids = Ids::new(seed);
        let layer_id = ids.next_id();
        let image_id = ids.next_id();
        let (fill, is_bg, name) = match bg {
            Background::Transparent => (TRANSPARENT, false, "Capa 1"),
            Background::White => ([255, 255, 255, 255], true, "Fondo"),
            Background::Black => ([0, 0, 0, 255], true, "Fondo"),
        };
        let palette = if color_mode == ColorMode::Grayscale { crate::color_mode::gray_palette() } else { default_palette() };
        // En indexado, el fondo también es un color de la paleta.
        let fill = if color_mode == ColorMode::Indexed && fill[3] != 0 { crate::color_mode::nearest(&palette, fill) } else { fill };
        let mut cels = HashMap::new();
        let mut images = HashMap::new();
        if is_bg {
            images.insert(image_id, Image::filled(fw, fh, fill));
            cels.insert((layer_id, 0), Cel { image: image_id, x: 0, y: 0, opacity: 255 });
        }
        let sprite = Sprite {
            uuid: ids.uuid(),
            width: fw,
            height: fh,
            color_mode,
            subdivision,
            pixel_ratio: (1, 1),
            grid: (16, 16),
            s: Structure {
                layers: vec![Layer {
                    id: layer_id,
                    uuid: ids.uuid(),
                    parent: None,
                    kind: LayerKind::Image,
                    name: name.into(),
                    visible: true,
                    locked: false,
                    is_background: is_bg,
                    continuous: false,
                    collapsed: false,
                    reference: None,
                    tileset: None,
                    normal_of: None,
                    clip: false,
                    onion_ignore: false,
                    blend: BlendMode::Normal,
                    opacity: 255,
                }],
                frames: vec![Frame { duration_ms: 100 }],
                cels,
                tags: vec![],
                palette,
                palette_groups: vec![],
                palettes: vec![],
                palette_at: 0,
                tilesets: vec![],
                grids: HashMap::new(),
                motions: vec![],
            rig: None,
            },
            images,
            selection: None,
        };
        Ok(Document::from_sprite(sprite, ids))
    }

    pub fn from_sprite(mut sprite: Sprite, ids: Ids) -> Self {
        crate::cels::normalize(&mut sprite);
        Document { sprite, history: History::new(), ids, revision: 1, saved_revision: 1, saved_mark: 0, stroke: None, floating: None, last_selection: None, brush: None, shade: Default::default(), windows: Vec::new(), lost: Vec::new(), tiles: Default::default() }
    }

    pub fn is_dirty(&self) -> bool {
        self.revision != self.saved_revision
    }

    pub fn mark_saved(&mut self) {
        self.saved_revision = self.revision;
        self.saved_mark = self.history.mark();
    }

    /// Ha cambiado algo que no va en el archivo.
    pub(crate) fn still_saved(&mut self) {
        self.saved_revision = self.revision;
    }

    /// Lo abierto viene de una copia de recuperación: aún no está guardado.
    pub fn mark_unsaved(&mut self) {
        self.saved_revision = 0;
    }

    pub(crate) fn changed(&mut self) {
        self.revision += 1;
        self.tiles_sync();
    }

    pub fn meta(&self) -> Meta {
        let sp = &self.sprite;
        let mut cels: Vec<CelMeta> = sp
            .s
            .cels
            .iter()
            .map(|(&(layer, frame), c)| CelMeta {
                layer,
                frame,
                linked: frame > 0 && sp.s.cels.get(&(layer, frame - 1)).is_some_and(|p| p.image == c.image),
                empty: sp.images.get(&c.image).is_none_or(Image::is_empty),
                opacity: c.opacity,
            })
            .collect();
        cels.sort_by_key(|c| (c.layer, c.frame));
        Meta {
            width: sp.width,
            height: sp.height,
            subdivision: sp.subdivision,
            color_mode: sp.color_mode,
            grid: sp.grid,
            pixel_ratio: sp.pixel_ratio,
            layers: sp
                .s
                .layers
                .iter()
                .map(|l| LayerMeta {
                    id: l.id,
                    parent: l.parent,
                    kind: l.kind,
                    name: l.name.clone(),
                    visible: l.visible,
                    locked: l.locked,
                    is_background: l.is_background,
                    continuous: l.continuous,
                    collapsed: l.collapsed,
                    clip: l.clip,
                    onion_ignore: l.onion_ignore,
                    blend: l.blend,
                    opacity: l.opacity,
                    depth: sp.depth(l.id),
                    reference: l.reference.as_ref().map(|r| r.meta()),
                    tileset: l.tileset,
                    normal_of: l.normal_of,
                })
                .collect(),
            frames: sp.s.frames.clone(),
            cels,
            tags: sp
                .s
                .tags
                .iter()
                .map(|t| TagMeta { name: t.name.clone(), from: t.from, to: t.to, direction: t.direction, repeat: t.repeat, color: rgba_to_hex(t.color) })
                .collect(),
            palette: sp.s.palette.iter().map(|&c| rgba_to_hex(c)).collect(),
            palette_groups: sp.s.palette_groups.clone(),
            palettes: sp.s.palettes.iter().map(|p| PaletteMeta { id: p.id, name: p.name.clone(), colors: p.colors.iter().map(|&c| rgba_to_hex(c)).collect() }).collect(),
            palette_at: sp.s.palette_at,
            revision: self.revision,
            dirty: self.is_dirty(),
            undo_label: self.history.undo.last().map(|e| e.label.clone()),
            redo_label: self.history.redo.last().map(|e| e.label.clone()),
            selection: sp.selection.as_ref().map(|m| Rect { x: m.x, y: m.y, w: m.w as i32, h: m.h as i32 }),
            floating: self.floating.as_ref().map(|f| f.t),
            tilesets: self.tilesets_meta(),
        }
    }

    /* ───────────── Composición ───────────── */

    pub fn render(&self, frame: FrameIdx, out: &mut Vec<u8>) {
        render::composite(&self.sprite, frame, out);
    }

    /// Lo que se ve de un frame en el papel cebolla: sin las capas que lo ignoran.
    pub fn render_onion(&self, frame: FrameIdx, out: &mut Vec<u8>) {
        render::composite_with(&self.sprite, frame, out, |l| !l.onion_ignore);
    }

    /// Lo dibujado en un frame, en negro; con `layer`, solo esa capa o grupo.
    pub fn silhouette(&self, frame: FrameIdx, layer: Option<LayerId>, out: &mut Vec<u8>) {
        crate::silhouette::silhouette(&self.sprite, frame, layer, out);
    }

    /// Color compuesto (lo que se ve) en un píxel fino.
    pub fn pick(&self, frame: FrameIdx, x: i32, y: i32) -> Rgba {
        let mut buf = Vec::new();
        self.render(frame, &mut buf);
        let img = Image { width: self.sprite.width, height: self.sprite.height, data: buf };
        img.get(x, y).unwrap_or(TRANSPARENT)
    }

    /* ───────────── Trazos ───────────── */

    pub(crate) fn drawable(&self, layer: LayerId) -> Result<(), Error> {
        let l = self.sprite.layer(layer).ok_or_else(|| Error::Invalid("Esa capa no existe.".into()))?;
        if l.kind == LayerKind::Reference {
            return Err(Error::Reference);
        }
        if !l.kind.has_pixels() {
            return Err(Error::NotImage);
        }
        if self.sprite.effectively_locked(layer) {
            return Err(Error::Locked);
        }
        if !self.sprite.effectively_visible(layer) {
            return Err(Error::Hidden);
        }
        Ok(())
    }

    /// Devuelve la imagen del cel, creándolo si hace falta. Si lo crea, devuelve
    /// también la estructura de antes y la imagen nueva para el historial.
    pub(crate) fn ensure_cel(&mut self, layer: LayerId, frame: FrameIdx) -> (ImageId, Option<(Box<Structure>, Image)>) {
        if let Some(c) = self.sprite.s.cels.get(&(layer, frame)) {
            return (c.image, None);
        }
        let before = Box::new(self.sprite.s.clone());
        let id = self.ids.next_id();
        let img = Image::new(self.sprite.width, self.sprite.height);
        self.sprite.images.insert(id, img.clone());
        self.sprite.s.cels.insert((layer, frame), Cel { image: id, x: 0, y: 0, opacity: 255 });
        (id, Some((before, img)))
    }

    fn unit_size(&self, s: &StrokeSettings) -> i32 {
        match s.unit {
            BrushUnit::Pixel => self.sprite.subdivision as i32,
            BrushUnit::Subpixel => 1,
        }
    }

    /// El próximo trazo de lápiz o borrador usa este dibujo como pincel.
    pub fn set_brush(&mut self, b: BrushImage) {
        self.brush = Some(b);
    }

    fn fit_brush(&self, mut b: BrushImage, s: &StrokeSettings, layer: LayerId) -> BrushImage {
        let (to, from) = (self.sprite.subdivision as u32, b.sub.max(1) as u32);
        if to != from {
            let side = |v: u32| (v * to / from).max(1);
            b.image = crate::selection::rescale(&b.image, side(b.image.width), side(b.image.height));
        }
        if s.tool != Tool::Eraser && s.opacity < 255 {
            for p in b.image.data.chunks_exact_mut(4) {
                p[3] = ((p[3] as u32 * s.opacity as u32 + 127) / 255) as u8;
            }
        }
        if !self.sprite.is_normal_map(layer) {
            crate::color_mode::conform_image(&self.sprite, &mut b.image);
        }
        b
    }

    /// Como `dab`, con el dibujo del pincel centrado en la unidad `u`.
    fn stamp(&mut self, u: (i32, i32)) -> Rect {
        let mut pen = self.stroke.as_mut().unwrap().pen.take();
        let st = self.stroke.as_ref().unwrap();
        let (top, b) = (st.settings, st.brush.as_ref().unwrap());
        let s = pen.as_ref().map_or(top, |p| p.apply(top));
        let n = self.unit_size(&s);
        let (w, h) = (b.image.width as i32, b.image.height as i32);
        // Como el pincel cuadrado: con un número par de unidades, la mitad de abajo a la derecha es la mayor.
        let at = |u: i32, len: i32| (u - ((len + n - 1) / n - 1) / 2) * n;
        let (x0, y0) = (at(u.0, w), at(u.1, h));
        let mixes = self.sprite.color_mode != ColorMode::Indexed;
        let sel = self.sprite.selection.as_ref();
        let canvas = (self.sprite.width as i32, self.sprite.height as i32);
        let img = self.sprite.images.get_mut(&st.image).unwrap();
        for yy in y0..y0 + h {
            for xx in x0..x0 + w {
                let from = if b.pattern {
                    let (cx, cy) = s.wrap((xx, yy), canvas.0, canvas.1);
                    (cx.rem_euclid(w), cy.rem_euclid(h))
                } else {
                    (xx - x0, yy - y0)
                };
                let Some(mut color) = b.image.get(from.0, from.1).filter(|c| c[3] > 0) else { continue };
                if let Some(p) = &pen {
                    color[3] = p.fade(color[3], top.opacity);
                }
                let ink = StrokeSettings { color, ..s };
                for (x, y) in s.mirrors(xx, yy, canvas) {
                    if !sel.is_none_or(|m| m.contains(x, y)) {
                        continue;
                    }
                    if let Some(c) = st.before.get(x, y).and_then(|under| self.shade.ink_pixel(&ink, under, mixes)) {
                        if pen.as_mut().is_none_or(|p| p.covers(x, y, s.opacity)) {
                            img.set(x, y, c);
                        }
                    }
                }
            }
        }
        self.stroke.as_mut().unwrap().pen = pen;
        // Las dos esquinas, sin envolver: lo de en medio también cuenta.
        let flat = StrokeSettings { tile_x: false, tile_y: false, ..s };
        let all = flat.mirror_blocks(x0, y0, 1, canvas).chain(flat.mirror_blocks(x0 + w - 1, y0 + h - 1, 1, canvas)).fold(Rect::default(), Rect::union);
        s.wrap_rect(all, canvas)
    }

    pub fn stroke_begin(&mut self, layer: LayerId, frame: FrameIdx, mut settings: StrokeSettings, x: i32, y: i32) -> Result<Rect, Error> {
        if let Some(r) = self.tiles_route(layer, frame, &settings, x, y) {
            return r;
        }
        self.float_drop();
        let brush = self.brush.take().filter(|_| matches!(settings.tool, Tool::Pencil | Tool::Eraser));
        self.shade_begin(&mut settings)?;
        if settings.tool != Tool::Eraser && settings.opacity < 255 {
            for c in [&mut settings.color, &mut settings.color2] {
                c[3] = ((c[3] as u32 * settings.opacity as u32 + 127) / 255) as u8;
            }
        }
        settings.color = self.conform_on(layer, settings.color);
        settings.color2 = self.conform_on(layer, settings.color2);
        self.drawable(layer)?;
        if frame as usize >= self.sprite.s.frames.len() {
            return Err(Error::Invalid("Ese frame no existe.".into()));
        }
        let n = self.unit_size(&settings);
        let u = (x.div_euclid(n), y.div_euclid(n));
        if settings.tool == Tool::Move {
            self.move_begin(&[layer], frame, settings.unit, x, y)?;
            return Ok(Rect::default());
        }
        self.window_open(layer, frame);
        let (image, created) = self.ensure_cel(layer, frame);
        let before = self.sprite.images[&image].clone();
        let brush = brush.map(|b| self.fit_brush(b, &settings, layer));
        let pen = settings.pen.filter(|_| matches!(settings.tool, Tool::Pencil | Tool::Eraser)).map(|mut p| {
            if self.sprite.color_mode == ColorMode::Indexed {
                p.opacity = None; // Sin medias tintas.
            }
            crate::pen::Live::new(p, (self.sprite.width, self.sprite.height))
        });
        self.tiles.mode = settings.tile_pixel_mode;
        let echo = (settings.tile_pixel_mode == crate::tilemap::TilePixelMode::Manual).then(|| crate::tilemap::Echo::new(&self.sprite, layer, image)).flatten();
        self.stroke = Some(Stroke {
            echo,
            pen,
            settings,
            brush,
            image,
            before,
            created,
            start: u,
            last: u,
            path: vec![u],
            recent: vec![u],
            hits: std::collections::HashMap::from([(settings.wrap(u, self.sprite.width as i32 / n, self.sprite.height as i32 / n), 1)]),
            label: match settings.tool {
                Tool::Pencil => "trazo de lápiz",
                Tool::Eraser => "borrado",
                Tool::Line => "línea",
                Tool::Rectangle => "rectángulo",
                Tool::Ellipse => "elipse",
                Tool::Contour => "contorno",
                Tool::Polygon => "polígono",
                Tool::Curve => "curva",
                Tool::Move => "mover cel",
                Tool::Gradient => "degradado",
            },
            moving: None,
        });
        // Un clic con el degradado no pinta nada: hace falta arrastrar.
        if settings.tool == Tool::Gradient {
            return Ok(Rect::default());
        }
        let dirty = self.dab(u);
        Ok(self.echoed(dirty))
    }

    /// Repite en vivo lo pintado, si el trazo lo pide (ver `tilemap::Echo`).
    fn echoed(&mut self, dirty: Rect) -> Rect {
        let Some(st) = self.stroke.as_mut() else { return dirty };
        let Some(echo) = st.echo.as_mut() else { return dirty };
        let Some(img) = self.sprite.images.get_mut(&st.image) else { return dirty };
        echo.apply(img, &st.before, dirty)
    }

    /// Mover los cels de `layers`: cambia su posición; los píxeles no se tocan
    /// hasta soltar.
    pub fn move_begin(&mut self, layers: &[LayerId], frame: FrameIdx, unit: BrushUnit, x: i32, y: i32) -> Result<(), Error> {
        self.move_begin_in(layers, frame, (frame, frame), unit, x, y)
    }

    /// Como `move_begin`, en todos los frames de `span`.
    pub fn move_begin_in(&mut self, layers: &[LayerId], frame: FrameIdx, span: (FrameIdx, FrameIdx), unit: BrushUnit, x: i32, y: i32) -> Result<(), Error> {
        self.float_drop();
        let layers = self.editable(layers)?;
        let settings = StrokeSettings { tool: Tool::Move, unit, ..Default::default() };
        let n = self.unit_size(&settings);
        let u = (x.div_euclid(n), y.div_euclid(n));
        let from: Vec<CelAt> = self.cels_in(&layers, frame, span).iter().map(|at| self.sprite.s.cels[at]).map(|c| (c.image, (c.x, c.y))).collect();
        let Some(&(image, _)) = from.first() else { return Ok(()) };
        self.stroke = Some(Stroke {
            settings,
            brush: None,
            image,
            before: Image::new(0, 0),
            created: None,
            start: u,
            last: u,
            path: vec![],
            recent: vec![],
            hits: HashMap::new(),
            label: "mover cel",
            pen: None,
            echo: None,
            moving: Some((from, Box::new(self.sprite.s.clone()))),
        });
        Ok(())
    }

    pub fn stroke_move(&mut self, points: &[(i32, i32)]) -> Rect {
        if self.tiles_stroke_active() {
            return self.tiles_move(points);
        }
        let dirty = self.stroke_move_inner(points);
        self.echoed(dirty)
    }

    fn stroke_move_inner(&mut self, points: &[(i32, i32)]) -> Rect {
        let Some(st) = &self.stroke else { return Rect::default() };
        let n = self.unit_size(&st.settings);
        if st.settings.tool.is_shape() {
            let Some(&(x, y)) = points.last() else { return Rect::default() };
            return self.shape_to((x.div_euclid(n), y.div_euclid(n)));
        }
        if st.settings.tool == Tool::Contour {
            let path = &mut self.stroke.as_mut().unwrap().path;
            path.extend(points.iter().map(|&(x, y)| (x.div_euclid(n), y.div_euclid(n))));
            path.dedup();
            return self.draw_path();
        }
        let mut dirty = Rect::default();
        for &(x, y) in points {
            let to = (x.div_euclid(n), y.div_euclid(n));
            let from = self.stroke.as_ref().unwrap().last;
            if to == from {
                continue;
            }
            for u in line(from, to).into_iter().skip(1) {
                dirty = dirty.union(self.dab(u));
                dirty = dirty.union(self.pixel_perfect(u));
            }
            self.stroke.as_mut().unwrap().last = to;
        }
        dirty
    }

    /// Como `stroke_move`, con la presión (0–1) en cada punto: entre dos puntos
    /// cambia poco a poco.
    pub fn stroke_move_pen(&mut self, points: &[(i32, i32, f32)]) -> Rect {
        if self.tiles_stroke_active() {
            return self.tiles_move(&points.iter().map(|p| (p.0, p.1)).collect::<Vec<_>>());
        }
        let mut dirty = Rect::default();
        for &(x, y, to_p) in points {
            let Some(st) = &self.stroke else { return dirty };
            let Some(from_p) = st.pen.as_ref().map(|p| p.pressure()) else {
                dirty = dirty.union(self.stroke_move(&[(x, y)]));
                continue;
            };
            let n = self.unit_size(&st.settings);
            let to = (x.div_euclid(n), y.div_euclid(n));
            let units = line(st.last, to);
            let steps = (units.len() - 1).max(1) as f32;
            let press = |d: &mut Self, p: f32| d.stroke.as_mut().unwrap().pen.as_mut().unwrap().press(p);
            for (i, &u) in units.iter().enumerate().skip(1) {
                press(self, from_p + (to_p - from_p) * i as f32 / steps);
                dirty = dirty.union(self.dab(u));
                dirty = dirty.union(self.pixel_perfect(u));
            }
            press(self, to_p);
            if units.len() == 1 && to_p > from_p {
                // Apretar más sin moverse.
                dirty = dirty.union(self.dab(to));
            }
            self.stroke.as_mut().unwrap().last = to;
        }
        self.echoed(dirty)
    }

    /// Cambia dónde empieza la forma que se está dibujando (píxeles finos). Se
    /// ve con el siguiente `stroke_move`.
    pub fn stroke_anchor(&mut self, x: i32, y: i32) {
        let Some(n) = self.stroke.as_ref().map(|st| self.unit_size(&st.settings)) else { return };
        self.stroke.as_mut().unwrap().start = (x.div_euclid(n), y.div_euclid(n));
    }

    /// Polígono: cambia todos sus puntos (píxeles finos). Curva: su principio,
    /// su final y hasta dónde se dobla.
    pub fn stroke_path(&mut self, points: &[(i32, i32)]) -> Rect {
        let Some(n) = self.stroke.as_ref().map(|st| self.unit_size(&st.settings)) else { return Rect::default() };
        self.stroke.as_mut().unwrap().path = points.iter().map(|&(x, y)| (x.div_euclid(n), y.div_euclid(n))).collect();
        let dirty = self.draw_path();
        self.echoed(dirty)
    }

    /// Vuelve a la imagen de antes y pinta la forma que cierran los puntos, o la curva.
    fn draw_path(&mut self) -> Rect {
        let st = self.stroke.as_ref().unwrap();
        let n = self.unit_size(&st.settings);
        let (w, h) = (self.sprite.width as i32, self.sprite.height as i32);
        // Un lienzo más a cada lado: con simetría o en mosaico, lo de fuera puede caer dentro.
        let far = w.max(h);
        let clip = (-far / n, -far / n, (w + far) / n, (h + far) / n);
        let units = match st.settings.tool {
            Tool::Curve => crate::curve::units(&st.path, clip),
            _ => crate::polygon::units(&st.path, st.settings.filled, clip),
        };
        self.sprite.images.get_mut(&st.image).unwrap().data.copy_from_slice(&st.before.data);
        for u in units {
            self.dab(u);
        }
        Rect { x: 0, y: 0, w, h }
    }

    pub fn stroke_end(&mut self) {
        self.tiles_end();
        self.stroke_end_inner();
        self.window_close();
        self.tiles.mode = Default::default();
    }

    /// Deja el trazo en nada, como si no se hubiera empezado.
    pub fn stroke_cancel(&mut self) {
        self.tiles_cancel();
        if let Some(st) = self.stroke.as_ref().filter(|st| st.moving.is_none()) {
            self.sprite.images.get_mut(&st.image).unwrap().data.copy_from_slice(&st.before.data);
        }
        self.stroke_end();
    }

    fn stroke_end_inner(&mut self) {
        let Some(st) = self.stroke.take() else { return };
        if let Some((from, s_before)) = st.moving {
            self.move_end(&from, s_before);
            return;
        }
        let after = &self.sprite.images[&st.image];
        let tiles = diff_tiles(&st.before, after);
        let mut ops = Vec::new();
        if let Some((before_s, img)) = st.created {
            if tiles.is_empty() || after.is_empty() {
                // Un cel nuevo que quedó vacío no se guarda.
                self.sprite.s = *before_s;
                self.sprite.images.remove(&st.image);
                return;
            }
            ops.push(Op::AddImage { id: st.image, image: img });
            ops.push(Op::Structure { before: before_s, after: Box::new(self.sprite.s.clone()) });
        }
        if tiles.is_empty() && ops.is_empty() {
            return;
        }
        ops.push(Op::Pixels { image: st.image, tiles });
        self.history.push(Entry { label: st.label.into(), ops });
        self.changed();
    }

    /// Herramientas de forma: vuelve a la imagen de antes y dibuja la forma
    /// desde el inicio hasta `to` (vista previa en vivo mientras se arrastra).
    fn shape_to(&mut self, to: (i32, i32)) -> Rect {
        let st = self.stroke.as_mut().unwrap();
        st.last = to;
        let (tool, filled, from, settings) = (st.settings.tool, st.settings.filled, st.start, st.settings);
        let before = st.before.data.clone();
        let image = st.image;
        if let Some(cels) = st.moving.as_ref().map(|m| m.0.clone()) {
            // Vista previa: solo cambia la posición del cel (y la de sus enlazados).
            let n = self.unit_size(&settings);
            for (image, o) in cels {
                let off = (o.0 + (to.0 - from.0) * n, o.1 + (to.1 - from.1) * n);
                crate::cels::place(&mut self.sprite.s, image, off);
            }
            self.changed();
            return Rect { x: 0, y: 0, w: self.sprite.width as i32, h: self.sprite.height as i32 };
        }
        self.sprite.images.get_mut(&image).unwrap().data.copy_from_slice(&before);
        if tool == Tool::Gradient {
            if to != from {
                let n = self.unit_size(&settings);
                let st = self.stroke.as_ref().unwrap();
                let lut = crate::gradient::colors(&self.sprite, &settings);
                let sel = self.sprite.selection.as_ref();
                let mixes = self.sprite.color_mode != ColorMode::Indexed;
                let img = self.sprite.images.get_mut(&image).unwrap();
                crate::gradient::paint(img, &st.before, sel, &settings, &lut, mixes, n, from, to);
            }
            return Rect { x: 0, y: 0, w: self.sprite.width as i32, h: self.sprite.height as i32 };
        }
        let (x0, x1) = (from.0.min(to.0), from.0.max(to.0));
        let (y0, y1) = (from.1.min(to.1), from.1.max(to.1));
        let units: Vec<(i32, i32)> = match tool {
            Tool::Line => line(from, to),
            Tool::Rectangle => {
                let inside = rounded((x0, y0), (x1, y1), settings.radius);
                (y0..=y1)
                    .flat_map(|y| (x0..=x1).map(move |x| (x, y)))
                    .filter(|&(x, y)| inside(x, y) && (filled || !inside(x + 1, y) || !inside(x - 1, y) || !inside(x, y + 1) || !inside(x, y - 1)))
                    .collect()
            }
            _ => {
                let (cx, cy) = ((x0 + x1) as f32 / 2.0, (y0 + y1) as f32 / 2.0);
                let (rx, ry) = ((x1 - x0) as f32 / 2.0 + 0.5, (y1 - y0) as f32 / 2.0 + 0.5);
                let inside = |x: i32, y: i32| {
                    let (dx, dy) = ((x as f32 - cx) / rx, (y as f32 - cy) / ry);
                    dx * dx + dy * dy <= 1.0
                };
                (y0..=y1)
                    .flat_map(|y| (x0..=x1).map(move |x| (x, y)))
                    .filter(|&(x, y)| inside(x, y) && (filled || !inside(x + 1, y) || !inside(x - 1, y) || !inside(x, y + 1) || !inside(x, y - 1)))
                    .collect()
            }
        };
        for u in units {
            self.dab(u);
        }
        let n = self.unit_size(&self.stroke.as_ref().unwrap().settings);
        Rect { x: 0, y: 0, w: self.sprite.width as i32, h: self.sprite.height as i32 }.union(Rect { x: x0 * n, y: y0 * n, w: 1, h: 1 })
    }

    /// Termina de mover un cel: la imagen se reencuadra para cubrir el lienzo
    /// y todo su contenido (nada se pierde) y entra en el historial.
    fn move_end(&mut self, from: &[CelAt], s_before: Box<Structure>) {
        let offs = crate::cels::image_offsets(&self.sprite);
        if from.iter().all(|(image, o)| offs.get(image).is_none_or(|at| at == o)) {
            self.sprite.s = *s_before;
            return;
        }
        let (w, h) = (self.sprite.width, self.sprite.height);
        let mut ops = Vec::new();
        for (image, o) in from {
            let (img, at) = crate::cels::reframe(&self.sprite.images[image], *offs.get(image).unwrap_or(o), w, h);
            let id = self.ids.next_id();
            self.sprite.images.insert(id, img.clone());
            for c in self.sprite.s.cels.values_mut().filter(|c| c.image == *image) {
                *c = Cel { image: id, x: at.0, y: at.1, ..*c };
            }
            ops.push(Op::AddImage { id, image: img });
        }
        ops.push(Op::Structure { before: s_before, after: Box::new(self.sprite.s.clone()) });
        let label = if from.len() > 1 { "mover cels" } else { "mover cel" };
        self.history.push(Entry { label: label.into(), ops });
        self.changed();
    }

    pub fn stroke_active(&self) -> bool {
        self.stroke.is_some() || self.tiles_stroke_active()
    }

    /// Pinta el pincel en la unidad `u` (y sus reflejos) y devuelve el
    /// rectángulo tocado.
    fn dab(&mut self, u: (i32, i32)) -> Rect {
        let st = self.stroke.as_ref().unwrap();
        if st.brush.is_some() {
            return self.stamp(u);
        }
        let s = st.pen.as_ref().map_or(st.settings, |p| p.apply(st.settings));
        let mut pen = self.stroke.as_mut().unwrap().pen.take();
        let st = self.stroke.as_ref().unwrap();
        let n = self.unit_size(&s);
        let offsets = brush_offsets(s.shape, s.size, s.angle);
        let image = st.image;
        // El color se combina con lo que había antes del trazo (no con lo ya
        // pintado en este trazo, para que repasar no oscurezca).
        let before = &st.before;
        let mixes = self.sprite.color_mode != ColorMode::Indexed;
        let sel = self.sprite.selection.as_ref();
        let canvas = (self.sprite.width as i32, self.sprite.height as i32);
        let img = self.sprite.images.get_mut(&image).unwrap();
        let mut dirty = Rect::default();
        for (dx, dy) in offsets {
            let (bx, by) = ((u.0 + dx) * n, (u.1 + dy) * n);
            for yy in by..by + n {
                for xx in bx..bx + n {
                    for (x, y) in s.mirrors(xx, yy, canvas) {
                        // Con selección, solo se pinta dentro.
                        if !sel.is_none_or(|m| m.contains(x, y)) {
                            continue;
                        }
                        if let Some(c) = before.get(x, y).and_then(|under| self.shade.ink_pixel(&s, under, mixes)) {
                            if pen.as_mut().is_none_or(|p| p.covers(x, y, s.opacity)) {
                                img.set(x, y, c);
                            }
                        }
                    }
                }
            }
            for r in s.mirror_blocks(bx, by, n, canvas) {
                dirty = dirty.union(r);
            }
        }
        self.stroke.as_mut().unwrap().pen = pen;
        dirty
    }

    /// Trazo limpio: si las tres últimas unidades forman una esquina en L, se
    /// devuelve la del medio a como estaba (solo con pincel de 1).
    fn pixel_perfect(&mut self, u: (i32, i32)) -> Rect {
        let st = self.stroke.as_mut().unwrap();
        if !st.settings.pixel_perfect || st.settings.size != 1 || st.brush.is_some() || st.settings.tool != Tool::Pencil {
            return Rect::default();
        }
        let n = match st.settings.unit {
            BrushUnit::Pixel => self.sprite.subdivision as i32,
            BrushUnit::Subpixel => 1,
        };
        let canvas = (self.sprite.width as i32, self.sprite.height as i32);
        let s = st.settings;
        // En el mosaico, pasar por una copia es pasar por el lienzo.
        let spot = |u| s.wrap(u, canvas.0 / n, canvas.1 / n);
        st.recent.push(u);
        *st.hits.entry(spot(u)).or_insert(0) += 1;
        if st.recent.len() < 3 {
            return Rect::default();
        }
        let k = st.recent.len();
        let (a, b, c) = (st.recent[k - 3], st.recent[k - 2], st.recent[k - 1]);
        let corner = (a.0 == b.0 || a.1 == b.1) && (c.0 == b.0 || c.1 == b.1) && a.0 != c.0 && a.1 != c.1;
        if !corner {
            return Rect::default();
        }
        st.recent.remove(k - 2);
        let left = st.hits.get_mut(&spot(b)).map(|h| {
            *h -= 1;
            *h
        });
        if left != Some(0) {
            // El trazo ya había pasado por aquí: ese píxel se queda.
            return Rect::default();
        }
        let (bx, by) = (b.0 * n, b.1 * n);
        let before = st.before.clone();
        let img = self.sprite.images.get_mut(&st.image).unwrap();
        let mut dirty = Rect::default();
        for yy in by..by + n {
            for xx in bx..bx + n {
                for (x, y) in s.mirrors(xx, yy, canvas) {
                    if let Some(c) = before.get(x, y) {
                        img.set(x, y, c);
                        if let Some(p) = &mut st.pen {
                            p.uncover(x, y);
                        }
                    }
                }
            }
        }
        for r in s.mirror_blocks(bx, by, n, canvas) {
            dirty = dirty.union(r);
        }
        dirty
    }

    /* ───────────── Bote de pintura ───────────── */

    /// Rellena el área del color bajo (x, y) en la capa (contigua o global).
    /// `tolerance` (0–255) acepta colores cuyo canal más distinto no se aleja
    /// más que eso del color de partida.
    #[allow(clippy::too_many_arguments)]
    pub fn fill(&mut self, layer: LayerId, frame: FrameIdx, x: i32, y: i32, color: Rgba, contiguous: bool, tolerance: u8) -> Result<bool, Error> {
        self.fill_with(layer, frame, x, y, color, FillOpts { contiguous, tolerance, ..FillOpts::default() })
    }

    /// Bote con todas las opciones (ver `FillOpts`).
    pub fn fill_with(&mut self, layer: LayerId, frame: FrameIdx, x: i32, y: i32, mut color: Rgba, o: FillOpts) -> Result<bool, Error> {
        if o.tile_mode == crate::tilemap::TileMode::Tiles && crate::tilemap::layer_tileset(&self.sprite, layer).is_some() {
            return self.tiles_fill(layer, frame, x, y, o.tile, o.contiguous, (o.tile_x, o.tile_y));
        }
        self.float_drop();
        self.drawable(layer)?;
        // Con «todas las capas», el área sale de lo que se ve (antes de abrir
        // la ventana del cel: el lienzo compuesto ya está en sus coordenadas).
        let reference = o.all_layers.then(|| {
            let mut buf = Vec::new();
            self.render(frame, &mut buf);
            Image { width: self.sprite.width, height: self.sprite.height, data: buf }
        });
        self.window_open(layer, frame);
        if o.opacity < 255 {
            color[3] = ((color[3] as u32 * o.opacity as u32 + 127) / 255) as u8;
        }
        let color = self.conform_on(layer, color);
        self.tiles.mode = o.tile_pixel_mode;
        let r = self.fill_inner(layer, frame, x, y, color, o, reference);
        self.window_close();
        self.tiles.mode = Default::default();
        r
    }

    /// Parar en la grilla: la celda donde empieza, de la que no se sale.
    pub(crate) fn fill_cell(&self, x: i32, y: i32, o: FillOpts) -> Option<Rect> {
        let sub = self.sprite.subdivision as i32;
        let (w, h) = if o.cell > 0 { (o.cell, o.cell) } else { self.sprite.grid };
        let (w, h) = (w as i32 * sub, h as i32 * sub);
        (o.stop_at_grid && w > 0 && h > 0).then(|| Rect { x: x.div_euclid(w) * w, y: y.div_euclid(h) * h, w, h })
    }

    #[allow(clippy::too_many_arguments)]
    fn fill_inner(&mut self, layer: LayerId, frame: FrameIdx, x: i32, y: i32, color: Rgba, o: FillOpts, reference: Option<Image>) -> Result<bool, Error> {
        let (x, y) = wrap((x, y), (o.tile_x, o.tile_y), self.sprite.width as i32, self.sprite.height as i32);
        let (image, created) = self.ensure_cel(layer, frame);
        let before = self.sprite.images[&image].clone();
        let src = reference.as_ref().unwrap_or(&before);
        let sel = self.sprite.selection.clone();
        let cell = self.fill_cell(x, y, o);
        let inside = |px: i32, py: i32| sel.as_ref().is_none_or(|m| m.contains(px, py)) && cell.is_none_or(|c| c.contains(px, py));
        let undo_created = |d: &mut Self, created: Option<(Box<Structure>, Image)>| {
            if let Some((s, _)) = created {
                d.sprite.s = *s;
                d.sprite.images.remove(&image);
            }
        };
        let Some(target) = src.get(x, y).filter(|_| inside(x, y)) else {
            undo_created(self, created);
            return Ok(false);
        };
        let hit = flood(src, (x, y), target, o, inside);
        // Con alfa, cada píxel se mezcla con el color que tenía (salvo en indexado).
        let mixes = self.sprite.color_mode != ColorMode::Indexed;
        let img = self.sprite.images.get_mut(&image).unwrap();
        for (i, px) in img.data.chunks_exact_mut(4).enumerate() {
            if hit[i] {
                let c = if mixes { over(color, [px[0], px[1], px[2], px[3]]) } else { color };
                px.copy_from_slice(&c);
            }
        }
        if img.data == before.data {
            undo_created(self, created);
            return Ok(false);
        }
        let tiles = diff_tiles(&before, &self.sprite.images[&image]);
        let mut ops = Vec::new();
        if let Some((s, img)) = created {
            ops.push(Op::AddImage { id: image, image: img });
            ops.push(Op::Structure { before: s, after: Box::new(self.sprite.s.clone()) });
        }
        ops.push(Op::Pixels { image, tiles });
        self.history.push(Entry { label: "relleno".into(), ops });
        self.changed();
        Ok(true)
    }

    /// Pone colores exactos en píxeles del sprite (coordenadas en píxeles,
    /// no sub-píxeles: cada uno cubre su bloque entero). Reemplaza, no mezcla:
    /// un color con alfa 0 borra. Un solo paso de deshacer. Devuelve cuántos
    /// píxeles cambiaron; los que caen fuera del lienzo se ignoran.
    pub fn set_pixels(&mut self, layer: LayerId, frame: FrameIdx, pixels: &[(i32, i32, Rgba)], label: &str) -> Result<usize, Error> {
        self.float_drop();
        self.drawable(layer)?;
        let sub = self.sprite.subdivision as i32;
        let (pw, ph) = (self.sprite.width as i32 / sub, self.sprite.height as i32 / sub);
        let pixels: Vec<(i32, i32, Rgba)> = pixels
            .iter()
            .filter(|(x, y, _)| *x >= 0 && *y >= 0 && *x < pw && *y < ph)
            .map(|&(x, y, c)| (x, y, if c[3] == 0 { [0; 4] } else { self.conform_on(layer, c) }))
            .collect();
        if pixels.is_empty() {
            return Ok(0);
        }
        self.window_open(layer, frame);
        let (image, created) = self.ensure_cel(layer, frame);
        let before = self.sprite.images[&image].clone();
        let img = self.sprite.images.get_mut(&image).unwrap();
        for &(x, y, c) in &pixels {
            for dy in 0..sub {
                for dx in 0..sub {
                    img.set(x * sub + dx, y * sub + dy, c);
                }
            }
        }
        let changed = pixels.iter().filter(|(x, y, c)| before.get(x * sub, y * sub) != Some(*c)).count();
        if img.data == before.data {
            if let Some((s, _)) = created {
                self.sprite.s = *s;
                self.sprite.images.remove(&image);
            }
            self.window_close();
            return Ok(0);
        }
        let tiles = diff_tiles(&before, &self.sprite.images[&image]);
        let mut ops = Vec::new();
        if let Some((s, img)) = created {
            ops.push(Op::AddImage { id: image, image: img });
            ops.push(Op::Structure { before: s, after: Box::new(self.sprite.s.clone()) });
        }
        ops.push(Op::Pixels { image, tiles });
        self.history.push(Entry { label: label.into(), ops });
        self.window_close();
        self.changed();
        Ok(changed)
    }

    /// Cambia la paleta entera (como mucho 256 colores). No toca los píxeles.
    pub fn set_palette(&mut self, colors: &[Rgba]) -> Result<(), Error> {
        if colors.len() > 256 {
            return Err(Error::Invalid("La paleta admite como mucho 256 colores.".into()));
        }
        let gray = self.sprite.color_mode == ColorMode::Grayscale;
        let colors: Vec<Rgba> = colors.iter().map(|&c| if gray { crate::color_mode::to_gray(c) } else { c }).collect();
        self.structural("cambiar la paleta", vec![], |sp, _| {
            sp.s.palette = colors;
            sp.s.palette_groups.clear();
        });
        Ok(())
    }

    /* ───────────── Estructura: capas, frames, tags, paleta ───────────── */

    /// Aplica un cambio de estructura con deshacer.
    pub(crate) fn structural(&mut self, label: &str, new_images: Vec<(ImageId, Image)>, f: impl FnOnce(&mut Sprite, &mut Ids)) {
        let before = Box::new(self.sprite.s.clone());
        f(&mut self.sprite, &mut self.ids);
        if self.sprite.s == *before && new_images.is_empty() {
            return;
        }
        let mut ops: Vec<Op> = new_images
            .into_iter()
            .map(|(id, image)| {
                self.sprite.images.insert(id, image.clone());
                Op::AddImage { id, image }
            })
            .collect();
        ops.push(Op::Structure { before, after: Box::new(self.sprite.s.clone()) });
        self.history.push(Entry { label: label.into(), ops });
        self.changed();
    }

    /// Añade una capa de imagen encima de `above` (o arriba del todo). Devuelve su id.
    pub fn layer_add(&mut self, above: Option<LayerId>, group: bool) -> LayerId {
        let n = self.sprite.s.layers.iter().filter(|l| l.kind == LayerKind::Image).count() + 1;
        let label = if group { "nuevo grupo" } else { "nueva capa" };
        let name = if group { "Grupo".into() } else { format!("Capa {n}") };
        let before = Box::new(self.sprite.s.clone());
        let id = self.insert_layer(above, group, name);
        self.history.push(Entry { label: label.into(), ops: vec![Op::Structure { before, after: Box::new(self.sprite.s.clone()) }] });
        self.changed();
        id
    }

    /// Mete una capa nueva en la estructura, sin anotarlo en el historial.
    pub(crate) fn insert_layer(&mut self, above: Option<LayerId>, group: bool, name: String) -> LayerId {
        let id = self.ids.next_id();
        let uuid = self.ids.uuid();
        let sp = &mut self.sprite;
        let (idx, parent) = match above.and_then(|a| sp.layer_index(a)) {
            Some(i) => (i + 1, sp.s.layers[i].parent),
            None => (sp.s.layers.len(), None),
        };
        sp.s.layers.insert(
            idx,
            Layer {
                id,
                uuid,
                parent,
                kind: if group { LayerKind::Group } else { LayerKind::Image },
                name,
                visible: true,
                locked: false,
                is_background: false,
                continuous: false,
                collapsed: false,
                reference: None,
                tileset: None,
                normal_of: None,
                clip: false,
                onion_ignore: false,
                blend: BlendMode::Normal,
                opacity: 255,
            },
        );
        id
    }

    pub fn layer_remove(&mut self, id: LayerId) -> Result<(), Error> {
        let images = self.sprite.s.layers.iter().filter(|l| l.kind.has_pixels() && l.normal_of.is_none() && l.id != id && !self.sprite.inside(l.id, id)).count();
        if images == 0 {
            return Err(Error::Invalid("El sprite necesita al menos una capa de imagen.".into()));
        }
        self.structural("borrar capa", vec![], |sp, _| {
            let mut gone = vec![id];
            // Un grupo se lleva a sus hijos, y una capa, su mapa de normales.
            loop {
                let more: Vec<LayerId> = sp.s.layers.iter().filter(|l| [l.parent, l.normal_of].iter().flatten().any(|p| gone.contains(p)) && !gone.contains(&l.id)).map(|l| l.id).collect();
                if more.is_empty() {
                    break;
                }
                gone.extend(more);
            }
            sp.s.layers.retain(|l| !gone.contains(&l.id));
            sp.s.cels.retain(|(l, _), _| !gone.contains(l));
            crate::rig::drop_layers(&mut sp.s, &gone);
        });
        Ok(())
    }

    pub fn layer_set(&mut self, id: LayerId, p: LayerProps) -> Result<(), Error> {
        if self.sprite.layer(id).is_none() {
            return Err(Error::Invalid("Esa capa no existe.".into()));
        }
        if p.place.is_some() && self.sprite.effectively_locked(id) {
            return Err(Error::Locked);
        }
        let label = if p.name.is_some() {
            "renombrar capa"
        } else if p.visible.is_some() {
            "visibilidad de capa"
        } else if p.locked.is_some() {
            "bloqueo de capa"
        } else if p.clip.is_some() {
            "recortar a la capa de abajo"
        } else if p.onion_ignore.is_some() {
            "papel cebolla de la capa"
        } else if p.blend.is_some() {
            "modo de fusión"
        } else if p.place.is_some() {
            "colocar la referencia"
        } else {
            "propiedades de capa"
        };
        self.structural(label, vec![], |sp, _| {
            let l = sp.s.layers.iter_mut().find(|l| l.id == id).unwrap();
            let guide = l.kind == LayerKind::Reference;
            if let (Some(r), Some(v)) = (&mut l.reference, p.place) {
                r.set_place(v);
            }
            if let Some(v) = p.name {
                let v = v.trim();
                if !v.is_empty() {
                    l.name = v.chars().take(256).collect();
                }
            }
            if let Some(v) = p.visible {
                l.visible = v;
            }
            if let Some(v) = p.locked {
                l.locked = v;
            }
            if let Some(v) = p.continuous {
                l.continuous = v;
            }
            if let Some(v) = p.collapsed {
                l.collapsed = v;
            }
            if let Some(v) = p.clip {
                l.clip = v && !l.is_background && !guide;
            }
            if let Some(v) = p.onion_ignore {
                l.onion_ignore = v;
            }
            if let Some(v) = p.blend {
                if !l.is_background && !guide {
                    l.blend = v;
                }
            }
            if let Some(v) = p.opacity {
                if !l.is_background {
                    l.opacity = v;
                }
            }
        });
        Ok(())
    }

    /// Mueve una capa `delta` posiciones entre sus hermanas (+ arriba, − abajo),
    /// en un solo paso del historial. Se detiene en los bordes y en la capa de fondo.
    pub fn layer_move(&mut self, id: LayerId, delta: i32) -> Result<(), Error> {
        let id = self.sprite.follow_bases(&[id])[0];
        let Some(i) = self.sprite.layer_index(id) else { return Err(Error::Invalid("Esa capa no existe.".into())) };
        let l = &self.sprite.s.layers[i];
        if l.is_background {
            return Err(Error::Invalid("La capa de fondo no se mueve.".into()));
        }
        let parent = l.parent;
        let pos = self.sprite.s.layers.iter().filter(|x| x.parent == parent).position(|x| x.id == id).unwrap() as i32;
        self.layer_place(id, parent, (pos + delta).max(0) as usize)
    }

    /// Añade un frame después de `after`. Con `copy`, cada capa continua vincula
    /// su cel y las demás lo copian; sin `copy`, el frame queda vacío.
    pub fn frame_add(&mut self, after: FrameIdx, copy: bool) -> FrameIdx {
        let at = (after + 1).min(self.sprite.s.frames.len() as u32);
        let dur = self.sprite.s.frames.get(after as usize).map_or(100, |f| f.duration_ms);
        let mut new_images = Vec::new();
        let mut new_cels = Vec::new();
        if copy {
            for l in &self.sprite.s.layers {
                if let Some(c) = self.sprite.s.cels.get(&(l.id, after)) {
                    if l.continuous {
                        new_cels.push((l.id, *c, None));
                    } else {
                        let id = self.ids.next_id();
                        new_images.push((id, self.sprite.images[&c.image].clone()));
                        new_cels.push((l.id, Cel { image: id, ..*c }, Some(c.image)));
                    }
                }
            }
        }
        self.structural("nuevo frame", new_images, |sp, _| {
            shift_frames(sp, at, 1);
            sp.s.frames.insert(at as usize, Frame { duration_ms: dur });
            crate::rig::remap_frames(&mut sp.s, &|f| Some(if f >= at { f + 1 } else { f }), copy.then_some((after, at)));
            for (l, c, from) in new_cels {
                sp.s.cels.insert((l, at), c);
                if let Some(from) = from {
                    crate::tilemap::copy_grid(&mut sp.s, from, c.image);
                }
            }
        });
        at
    }

    pub fn frame_remove(&mut self, idx: FrameIdx) -> Result<(), Error> {
        self.frame_remove_range(idx, idx)
    }

    /// Borra los frames `from..=to` en un solo paso del historial.
    pub fn frame_remove_range(&mut self, from: FrameIdx, to: FrameIdx) -> Result<(), Error> {
        let n = self.sprite.s.frames.len() as u32;
        if from > to || to >= n {
            return Err(Error::Invalid("Esos frames no existen.".into()));
        }
        if to - from + 1 >= n {
            return Err(Error::Invalid("El sprite necesita al menos un frame.".into()));
        }
        let label = if from == to { "borrar frame" } else { "borrar frames" };
        self.structural(label, vec![], |sp, _| {
            for idx in (from..=to).rev() {
                remove_frame(sp, idx);
            }
        });
        Ok(())
    }

    /// Mueve los frames `from..=to` para que queden delante del frame `before`
    /// (con `before` = número de frames, al final). Devuelve dónde empieza el
    /// tramo movido. Las etiquetas se quedan en sus posiciones.
    pub fn frame_move(&mut self, from: FrameIdx, to: FrameIdx, before: FrameIdx) -> Result<FrameIdx, Error> {
        let n = self.sprite.s.frames.len() as u32;
        if from > to || to >= n || before > n {
            return Err(Error::Invalid("Esos frames no existen.".into()));
        }
        if (from..=to + 1).contains(&before) {
            return Ok(from);
        }
        let moved: Vec<u32> = (from..=to).collect();
        let rest: Vec<u32> = (0..n).filter(|f| !moved.contains(f)).collect();
        let at = rest.iter().filter(|&&f| f < before).count();
        let mut order = rest;
        order.splice(at..at, moved.iter().copied());
        // order[nuevo] = viejo  →  nuevo de cada viejo
        let mut new_of = vec![0u32; n as usize];
        for (new, &old) in order.iter().enumerate() {
            new_of[old as usize] = new as u32;
        }
        let label = if from == to { "mover frame" } else { "mover frames" };
        self.structural(label, vec![], |sp, _| {
            let frames = sp.s.frames.clone();
            sp.s.frames = order.iter().map(|&o| frames[o as usize]).collect();
            let cels = std::mem::take(&mut sp.s.cels);
            sp.s.cels = cels.into_iter().map(|((l, f), c)| ((l, new_of[f as usize]), c)).collect();
            crate::rig::remap_frames(&mut sp.s, &|f| new_of.get(f as usize).copied(), None);
        });
        Ok(at as u32)
    }

    pub fn frame_set_duration(&mut self, idx: FrameIdx, ms: u16) -> Result<(), Error> {
        self.frame_set_duration_range(idx, idx, ms)
    }

    /// La misma duración para los frames `from..=to`, en un solo paso.
    pub fn frame_set_duration_range(&mut self, from: FrameIdx, to: FrameIdx, ms: u16) -> Result<(), Error> {
        if ms == 0 {
            return Err(Error::Invalid("Usa una duración de al menos 1 ms.".into()));
        }
        if from > to || to as usize >= self.sprite.s.frames.len() {
            return Err(Error::Invalid("Esos frames no existen.".into()));
        }
        let label = if from == to { "duración del frame" } else { "duración de los frames" };
        self.structural(label, vec![], |sp, _| {
            for f in &mut sp.s.frames[from as usize..=to as usize] {
                f.duration_ms = ms;
            }
        });
        Ok(())
    }

    pub fn tag_add(&mut self, from: FrameIdx, to: FrameIdx, name: &str) -> Result<(), Error> {
        let n = self.sprite.s.frames.len() as u32;
        if from > to || to >= n {
            return Err(Error::Invalid("La etiqueta tiene que estar dentro de los frames.".into()));
        }
        let uuid = self.ids.uuid();
        let colors: [Rgba; 4] = [[111, 207, 106, 255], [196, 105, 58, 255], [113, 161, 208, 255], [216, 182, 74, 255]];
        let color = colors[self.sprite.s.tags.len() % colors.len()];
        self.structural("nueva etiqueta", vec![], |sp, _| {
            sp.s.tags.push(Tag { uuid, name: name.into(), from, to, direction: Direction::Forward, repeat: 0, color });
        });
        Ok(())
    }

    /// Cambia nombre, tramo, dirección, repeticiones o color de la etiqueta `i`.
    pub fn tag_set(&mut self, i: usize, p: TagProps) -> Result<(), Error> {
        let n = self.sprite.s.frames.len() as u32;
        let Some(t) = self.sprite.s.tags.get(i) else { return Err(Error::Invalid("Esa etiqueta no existe.".into())) };
        let (from, to) = (p.from.unwrap_or(t.from), p.to.unwrap_or(t.to));
        if from > to || to >= n {
            return Err(Error::Invalid("La etiqueta tiene que estar dentro de los frames.".into()));
        }
        if let Some(name) = &p.name {
            if name.trim().is_empty() {
                return Err(Error::Invalid("Ponle un nombre a la etiqueta.".into()));
            }
        }
        self.structural("propiedades de etiqueta", vec![], |sp, _| {
            let t = &mut sp.s.tags[i];
            if let Some(v) = p.name {
                t.name = v.trim().chars().take(256).collect();
            }
            t.from = from;
            t.to = to;
            if let Some(v) = p.direction {
                t.direction = v;
            }
            if let Some(v) = p.repeat {
                t.repeat = v;
            }
            if let Some(v) = p.color {
                t.color = v;
            }
        });
        Ok(())
    }

    pub fn tag_remove(&mut self, i: usize) -> Result<(), Error> {
        if i >= self.sprite.s.tags.len() {
            return Err(Error::Invalid("Esa etiqueta no existe.".into()));
        }
        self.structural("borrar etiqueta", vec![], |sp, _| {
            sp.s.tags.remove(i);
        });
        Ok(())
    }

    /// Quita la entrada `i` de la paleta. En RGBA y grises los píxeles no
    /// cambian; en indexado, los de ese color pasan al más parecido que queda.
    pub fn palette_remove(&mut self, i: usize) -> Result<(), Error> {
        if i >= self.sprite.s.palette.len() {
            return Err(Error::Invalid("Ese color no está en la paleta.".into()));
        }
        self.palette_change("quitar color de la paleta", |s| {
            s.palette.remove(i);
            for g in s.palette_groups.iter_mut().filter(|g| g.start > i) {
                g.start -= 1;
            }
        }, |c, new| crate::color_mode::nearest(new, c));
        Ok(())
    }

    /// Cambia (o añade al final) una entrada. En indexado, los píxeles del
    /// color de antes pasan al nuevo.
    pub fn set_palette_entry(&mut self, i: usize, c: Rgba) {
        let c = if self.sprite.color_mode == ColorMode::Grayscale { crate::color_mode::to_gray(c) } else { c };
        self.palette_change("color de la paleta", |s| {
            let p = &mut s.palette;
            if i < p.len() {
                p[i] = c;
            } else if p.len() < 256 {
                p.push(c);
            }
        }, |_, _| c);
    }

    /* ───────────── Subdivisión ───────────── */

    /// Píxeles cuyo bloque de sub-píxeles no es de un solo color, en todas las imágenes.
    pub fn subpixel_detail(&self) -> usize {
        let sub = self.sprite.subdivision as i32;
        if sub == 1 {
            return 0;
        }
        let mut n = 0;
        let offs = crate::cels::image_offsets(&self.sprite);
        for (id, img) in &self.sprite.images {
            // Los bloques van alineados al lienzo, no a la imagen.
            let (img, _) = crate::cels::align(img, offs.get(id).copied().unwrap_or((0, 0)), sub);
            for py in 0..img.height as i32 / sub {
                for px in 0..img.width as i32 / sub {
                    let first = img.get(px * sub, py * sub);
                    if (0..sub).any(|y| (0..sub).any(|x| img.get(px * sub + x, py * sub + y) != first)) {
                        n += 1;
                    }
                }
            }
        }
        n
    }

    /// Cambia los sub-píxeles por lado. Subir a un múltiplo es exacto; si no, cada
    /// región toma el color que más se repite (empate: el de arriba a la izquierda).
    pub fn set_subdivision(&mut self, to: u8) -> Result<(), Error> {
        if !(1..=4).contains(&to) {
            return Err(Error::Invalid("La subdivisión va de 1 a 4.".into()));
        }
        let from = self.sprite.subdivision;
        if from == to {
            return Ok(());
        }
        self.float_drop();
        let before = Box::new(self.sprite.clone());
        self.sprite.selection = None;
        let (pw, ph) = (self.sprite.width / from as u32, self.sprite.height / from as u32);
        let offs = crate::cels::image_offsets(&self.sprite);
        let (f, t) = (from as i32, to as i32);
        for (id, img) in self.sprite.images.iter_mut() {
            let (a, o) = crate::cels::align(img, offs.get(id).copied().unwrap_or((0, 0)), f);
            *img = render::resample(&a, a.width / f as u32, a.height / f as u32, f as u32, t as u32);
            crate::cels::place(&mut self.sprite.s, *id, (o.0 / f * t, o.1 / f * t));
        }
        self.sprite.width = pw * to as u32;
        self.sprite.height = ph * to as u32;
        self.sprite.subdivision = to;
        let k = to as f64 / from as f64;
        crate::reference::all(&mut self.sprite.s).for_each(|r| r.stretch(k, k));
        let after = Box::new(self.sprite.clone());
        self.history.push(Entry { label: "subdivisión".into(), ops: vec![Op::Sprite { before, after }] });
        self.changed();
        Ok(())
    }

    /* ───────────── Transformaciones de todo el sprite ───────────── */

    /// Reemplaza el sprite entero con deshacer (para cambios que tocan tamaño o todas las imágenes).
    pub(crate) fn whole(&mut self, label: &str, f: impl FnOnce(&mut Sprite)) {
        self.float_drop();
        let before = Box::new(self.sprite.clone());
        f(&mut self.sprite);
        // El tamaño o la orientación cambian: la selección ya no vale.
        self.sprite.selection = None;
        let after = Box::new(self.sprite.clone());
        self.history.push(Entry { label: label.into(), ops: vec![Op::Sprite { before, after }] });
        self.changed();
    }

    /// Voltea todo el sprite o, si se dan, los cels de esas capas en un tramo
    /// de frames; con selección, solo lo seleccionado.
    pub fn flip(&mut self, horizontal: bool, cels: Option<CelSpan>) -> Result<(), Error> {
        let flip_img = |img: &mut Image| {
            let src = img.clone();
            let (w, h) = (img.width as i32, img.height as i32);
            for y in 0..h {
                for x in 0..w {
                    let c = if horizontal { src.get(w - 1 - x, y) } else { src.get(x, h - 1 - y) };
                    img.set(x, y, c.unwrap());
                }
            }
        };
        let label = if horizontal { "voltear en horizontal" } else { "voltear en vertical" };
        match cels {
            Some((layers, frame, span)) if self.sprite.selection.is_some() => self.flip_selection(layers, frame, span, horizontal)?,
            Some((layers, frame, span)) => {
                let layers = self.editable(layers)?;
                let layers = self.with_maps(layers);
                // Se voltea lo que se ve en el lienzo; lo que está fuera se queda.
                self.float_drop();
                let mut ops = Vec::new();
                let cels = self.cels_in(&layers, frame, span);
                let maps = crate::normal_layers::map_images(&self.sprite);
                for image in self.open_existing(&cels) {
                    let img = self.sprite.images.get_mut(&image).unwrap();
                    let before = img.clone();
                    flip_img(img);
                    if maps.contains(&image) {
                        if horizontal { crate::normals::mirror_x(img) } else { crate::normals::mirror_y(img) }
                    }
                    ops.push(Op::Pixels { image, tiles: diff_tiles(&before, img) });
                }
                if !ops.is_empty() {
                    self.history.push(Entry { label: label.into(), ops });
                    self.changed();
                }
                self.window_close();
            }
            None => self.whole(label, |sp| {
                // Los tiles no se voltean: la capa de tiles se re-tesela después.
                let tiles = crate::tilemap::take_tiles(sp);
                let (cw, ch) = (sp.width as i32, sp.height as i32);
                crate::reference::all(&mut sp.s).for_each(|r| r.mirror(horizontal, cw as f64, ch as f64));
                let offs = crate::cels::image_offsets(sp);
                let maps = crate::normal_layers::map_images(sp);
                for (id, img) in sp.images.iter_mut() {
                    flip_img(img);
                    if maps.contains(id) {
                        if horizontal { crate::normals::mirror_x(img) } else { crate::normals::mirror_y(img) }
                    }
                    if let Some(&(x, y)) = offs.get(id) {
                        let o = if horizontal { (cw - x - img.width as i32, y) } else { (x, ch - y - img.height as i32) };
                        crate::cels::place(&mut sp.s, *id, o);
                    }
                }
                crate::tilemap::put_tiles(sp, tiles);
            }),
        }
        Ok(())
    }

    /// Gira todo el sprite `quarter` cuartos de vuelta en sentido horario (1, 2 o 3).
    pub fn rotate(&mut self, quarter: u8) {
        let q = quarter % 4;
        if q == 0 {
            return;
        }
        let label = match q {
            1 => "girar 90° a la derecha",
            2 => "girar 180°",
            _ => "girar 90° a la izquierda",
        };
        self.whole(label, |sp| {
            let tiles = crate::tilemap::take_tiles(sp);
            let (cw, ch) = (sp.width as i32, sp.height as i32);
            crate::reference::all(&mut sp.s).for_each(|r| r.rotate(q, cw as f64, ch as f64));
            let offs = crate::cels::image_offsets(sp);
            let maps = crate::normal_layers::map_images(sp);
            for (id, img) in sp.images.iter_mut() {
                if let Some(&(ox, oy)) = offs.get(id) {
                    let (w, h) = (img.width as i32, img.height as i32);
                    let o = match q {
                        1 => (ch - oy - h, ox),
                        2 => (cw - ox - w, ch - oy - h),
                        _ => (oy, cw - ox - w),
                    };
                    crate::cels::place(&mut sp.s, *id, o);
                }
                let src = img.clone();
                let (w, h) = (src.width as i32, src.height as i32);
                let mut out = if q == 2 { Image::new(src.width, src.height) } else { Image::new(src.height, src.width) };
                for y in 0..h {
                    for x in 0..w {
                        let c = src.get(x, y).unwrap();
                        let (nx, ny) = match q {
                            1 => (h - 1 - y, x),
                            2 => (w - 1 - x, h - 1 - y),
                            _ => (y, w - 1 - x),
                        };
                        out.set(nx, ny, c);
                    }
                }
                if maps.contains(id) {
                    crate::normals::turn(&mut out, q);
                }
                *img = out;
            }
            if q != 2 {
                std::mem::swap(&mut sp.width, &mut sp.height);
            }
            crate::tilemap::put_tiles(sp, tiles);
        });
    }

    /// Escala el sprite a `w`×`h` píxeles con vecino más próximo.
    pub fn resize_sprite(&mut self, w: u32, h: u32) -> Result<(), Error> {
        if !(1..=16384).contains(&w) || !(1..=16384).contains(&h) {
            return Err(Error::Invalid("Usa un tamaño entre 1 y 16384 píxeles.".into()));
        }
        let sub = self.sprite.subdivision as u32;
        let (fw, fh) = (w * sub, h * sub);
        if (fw, fh) == (self.sprite.width, self.sprite.height) {
            return Ok(());
        }
        self.whole("tamaño del sprite", |sp| {
            // Los tiles miden lo mismo: la capa de tiles se re-tesela después.
            let tiles = crate::tilemap::take_tiles(sp);
            let (ow, oh) = (sp.width as i32, sp.height as i32);
            crate::reference::all(&mut sp.s).for_each(|r| r.stretch(fw as f64 / ow as f64, fh as f64 / oh as f64));
            let (s, opw, oph, w, h) = (sub as i32, ow / sub as i32, oh / sub as i32, w as i32, h as i32);
            // Se muestrea en bloques de sub-píxel para no partir píxeles al escalar.
            let back = |v: i32, op: i32, np: i32| (v.div_euclid(s) * op).div_euclid(np) * s + v.rem_euclid(s);
            let offs = crate::cels::image_offsets(sp);
            for (id, img) in sp.images.iter_mut() {
                let (ox, oy) = offs.get(id).copied().unwrap_or((0, 0));
                // La imagen escalada cubre lo que cubría la original, también fuera del lienzo.
                let nx0 = (ox * fw as i32).div_euclid(ow);
                let ny0 = (oy * fh as i32).div_euclid(oh);
                let nx1 = -((-(ox + img.width as i32) * fw as i32).div_euclid(ow));
                let ny1 = -((-(oy + img.height as i32) * fh as i32).div_euclid(oh));
                let src = img.clone();
                *img = Image::from_fn_rgba((nx1 - nx0) as u32, (ny1 - ny0) as u32, |i, j| {
                    let (x, y) = (nx0 + i, ny0 + j);
                    src.get(back(x, opw, w) - ox, back(y, oph, h) - oy).unwrap_or(TRANSPARENT)
                });
                crate::cels::place(&mut sp.s, *id, (nx0, ny0));
            }
            sp.width = fw;
            sp.height = fh;
            crate::tilemap::put_tiles(sp, tiles);
        });
        Ok(())
    }

    /// Cambia el área de dibujo: márgenes en píxeles (negativos recortan).
    pub fn resize_canvas(&mut self, left: i32, top: i32, right: i32, bottom: i32) -> Result<(), Error> {
        let sub = self.sprite.subdivision as i32;
        let pw = self.sprite.width as i32 / sub + left + right;
        let ph = self.sprite.height as i32 / sub + top + bottom;
        if !(1..=16384).contains(&pw) || !(1..=16384).contains(&ph) {
            return Err(Error::Invalid("El lienzo resultante tiene que medir entre 1 y 16384 píxeles.".into()));
        }
        if left == 0 && top == 0 && right == 0 && bottom == 0 {
            return Ok(());
        }
        let (fw, fh) = ((pw * sub) as u32, (ph * sub) as u32);
        let (dx, dy) = (left * sub, top * sub);
        self.whole("tamaño del lienzo", |sp| {
            // Los cels no se recortan: lo que queda fuera del lienzo se guarda y
            // vuelve a verse si el lienzo crece.
            crate::reference::all(&mut sp.s).for_each(|r| r.shift(dx as f64, dy as f64));
            let tiles = crate::tilemap::take_tiles(sp);
            let offs = crate::cels::image_offsets(sp);
            for (id, img) in sp.images.iter_mut() {
                let (ox, oy) = offs.get(id).copied().unwrap_or((0, 0));
                let (out, o) = crate::cels::reframe(img, (ox + dx, oy + dy), fw, fh);
                *img = out;
                crate::cels::place(&mut sp.s, *id, o);
            }
            sp.width = fw;
            sp.height = fh;
            crate::tilemap::put_tiles(sp, tiles);
        });
        Ok(())
    }

    /// Recorta el lienzo al contenido visible de todos los frames (alineado a píxel).
    pub fn trim(&mut self) -> Result<bool, Error> {
        let sub = self.sprite.subdivision as i32;
        let (mut x0, mut y0, mut x1, mut y1) = (i32::MAX, i32::MAX, i32::MIN, i32::MIN);
        let mut buf = Vec::new();
        for f in 0..self.sprite.s.frames.len() as u32 {
            self.render(f, &mut buf);
            let w = self.sprite.width as i32;
            for (i, px) in buf.chunks_exact(4).enumerate() {
                if px[3] != 0 {
                    let (x, y) = (i as i32 % w, i as i32 / w);
                    x0 = x0.min(x);
                    y0 = y0.min(y);
                    x1 = x1.max(x);
                    y1 = y1.max(y);
                }
            }
        }
        if x0 == i32::MAX {
            return Err(Error::Invalid("El sprite está vacío: no hay nada que recortar.".into()));
        }
        let (l, t) = (x0 / sub, y0 / sub);
        let (r, b) = (x1 / sub, y1 / sub);
        let pw = self.sprite.width as i32 / sub;
        let ph = self.sprite.height as i32 / sub;
        if l == 0 && t == 0 && r == pw - 1 && b == ph - 1 {
            return Ok(false);
        }
        self.resize_canvas(-l, -t, -(pw - 1 - r), -(ph - 1 - b))?;
        Ok(true)
    }

    /* ───────────── Deshacer ───────────── */

    pub fn undo(&mut self) -> Option<String> {
        if self.stroke_active() {
            return None;
        }
        // Deshacer con algo flotando deshace la transformación entera.
        self.float_drop();
        let r = self.history.undo(&mut self.sprite);
        if r.is_some() {
            self.tiles.forget();
            self.changed();
            self.saved_again();
        }
        r
    }

    pub fn redo(&mut self) -> Option<String> {
        if self.stroke_active() {
            return None;
        }
        self.float_drop();
        let r = self.history.redo(&mut self.sprite);
        if r.is_some() {
            self.tiles.forget();
            self.changed();
            self.saved_again();
        }
        r
    }

    /// Si al deshacer o rehacer se ha vuelto a lo guardado, no hay nada por guardar.
    fn saved_again(&mut self) {
        if self.saved_revision != 0 && self.history.mark() == self.saved_mark {
            self.saved_revision = self.revision;
        }
    }
}

/// `src` sobre `dst` con alfa directa.
pub(crate) fn over(src: Rgba, dst: Rgba) -> Rgba {
    let mut out = dst;
    render::blend_over(&mut out, &src, 255);
    out
}

/// Quita el frame `idx`: sus cels, y recoloca los frames y las etiquetas de después.
fn remove_frame(sp: &mut Sprite, idx: FrameIdx) {
    sp.s.cels.retain(|(_, f), _| *f != idx);
    sp.s.frames.remove(idx as usize);
    shift_frames(sp, idx + 1, -1);
    crate::rig::remap_frames(&mut sp.s, &|f| if f == idx { None } else { Some(f - (f > idx) as u32) }, None);
    sp.s.tags.retain_mut(|t| {
        // La que solo tenía ese frame se va con él.
        if (t.from, t.to) == (idx, idx) {
            return false;
        }
        t.from -= (t.from > idx) as u32;
        t.to -= (t.to >= idx) as u32;
        true
    });
}

pub(crate) fn shift_frames(sp: &mut Sprite, from: FrameIdx, delta: i32) {
    let moved: Vec<((LayerId, FrameIdx), Cel)> = sp.s.cels.iter().filter(|((_, f), _)| *f >= from).map(|(k, v)| (*k, *v)).collect();
    for (k, _) in &moved {
        sp.s.cels.remove(k);
    }
    for ((l, f), c) in moved {
        sp.s.cels.insert((l, (f as i32 + delta) as u32), c);
    }
    if delta > 0 {
        for t in &mut sp.s.tags {
            if t.from >= from {
                t.from += delta as u32;
            }
            if t.to >= from {
                t.to += delta as u32;
            }
        }
    }
}

/// Bresenham entre dos puntos, ambos incluidos.
pub fn line(a: (i32, i32), b: (i32, i32)) -> Vec<(i32, i32)> {
    let (mut x0, mut y0) = a;
    let (x1, y1) = b;
    let dx = (x1 - x0).abs();
    let dy = -(y1 - y0).abs();
    let sx = if x0 < x1 { 1 } else { -1 };
    let sy = if y0 < y1 { 1 } else { -1 };
    let mut err = dx + dy;
    let mut out = Vec::new();
    loop {
        out.push((x0, y0));
        if x0 == x1 && y0 == y1 {
            break;
        }
        let e2 = 2 * err;
        if e2 >= dy {
            err += dy;
            x0 += sx;
        }
        if e2 <= dx {
            err += dx;
            y0 += sy;
        }
    }
    out
}
