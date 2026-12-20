//! Capas de tiles (el diseño está en docs/tilemaps.md).
//!
//! Un tileset es una lista de imágenes del mismo tamaño que viven en
//! `Sprite.images`, como las de los cels; `tiles[0]` es siempre el vacío. Cada
//! cel de una capa de tiles tiene su cuadrícula en `Structure.grids` (por
//! imagen) y su imagen es una caché: siempre igual a pintar la cuadrícula con
//! el tileset. Así, todo lo que solo lee píxeles (componer, exportar, el papel
//! cebolla, el cuentagotas…) funciona sin saber nada de tiles.
//!
//! Lo que cambia la caché sin saber de tiles (pintar en modo píxeles, voltear,
//! pegar, cambiar el tamaño…) se pasa a los tiles después: `Document::changed`
//! llama a `tiles_sync`, que mira qué imágenes tocaron las entradas nuevas del
//! historial, re-tesela esos cels y añade lo que hace a la misma entrada, para
//! que todo sea un solo paso de deshacer.

use crate::document::{Document, Error, Rect, StrokeSettings, Tool};
use crate::history::{diff_tiles, Entry, Op};
use crate::model::*;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

/// Espejado de una capa de patrón: qué columnas o filas impares se voltean.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum PatternMirror {
    #[default]
    None,
    X,
    Y,
    Xy,
}

/// Cómo trabajan las herramientas en una capa de tiles.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TileMode {
    /// Se pinta sobre la caché y, al acabar, se pasa a los tiles.
    #[default]
    Pixels,
    /// Las herramientas ponen tiles enteros en las celdas.
    Tiles,
}

/// Cómo se pasa a los tiles lo pintado en modo píxeles.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TilePixelMode {
    /// Se busca el tile igual (con volteos), se cambia el que solo usa esa
    /// celda o se crea uno nuevo.
    #[default]
    Auto,
    /// Se cambia el tile que tiene la celda, en todas las que lo usan.
    Manual,
    /// Cada celda cambiada recibe un tile nuevo.
    Stack,
}

/// Propiedades del tileset que la interfaz puede cambiar (todas opcionales).
#[derive(Deserialize, Default)]
pub struct TilesetProps {
    pub name: Option<String>,
    pub base_index: Option<i32>,
}

#[derive(Serialize)]
pub struct TilesetMeta {
    pub id: TilesetId,
    pub name: String,
    /// En píxeles.
    pub tile_w: u32,
    pub tile_h: u32,
    pub base_index: i32,
    /// Cuántos tiles tiene, contando el vacío.
    pub count: usize,
}

/// Lo que el documento recuerda de los tiles entre comando y comando.
#[derive(Default)]
pub(crate) struct TileState {
    stroke: Option<TileStroke>,
    /// Cómo pasar a los tiles lo que pinte el gesto en curso en modo píxeles.
    pub(crate) mode: TilePixelMode,
    /// `history.pushed` la última vez que se miró.
    synced: u64,
    /// Los `Matcher` de cada tileset, de un gesto al siguiente, con la lista
    /// de tiles para la que valen. Se olvidan cuando algo que no es el
    /// re-teselado cambia las imágenes de los tiles (ver `tiles_sync`).
    matchers: HashMap<TilesetId, (Vec<ImageId>, Matcher)>,
}

impl TileState {
    /// Deshacer y rehacer pueden cambiar las imágenes de los tiles.
    pub(crate) fn forget(&mut self) {
        self.matchers.clear();
    }
}

/// Un gesto del lápiz o del borrador en modo tiles.
struct TileStroke {
    layer: LayerId,
    image: ImageId,
    tile: TileRef,
    s_before: Box<Structure>,
    before: Image,
    /// La imagen del cel, si el gesto lo creó.
    created: Option<Image>,
    /// La última celda del gesto, sin envolver por el mosaico.
    last: (i32, i32),
    wrap: (bool, bool),
    label: &'static str,
}

/// El eco en vivo del modo píxeles manual: mientras dura el trazo, lo pintado
/// en una celda se copia a las demás celdas de la misma imagen que enseñan el
/// mismo tile (con sus volteos). Al acabar, el re-teselado lo pasa al tile y
/// sale igual. Solo toca la imagen del trazo, que vuelve entera al deshacer.
pub(crate) struct Echo {
    w: i32,
    h: i32,
    cols: i32,
    cells: Vec<TileRef>,
    /// Para cada tile, las celdas que lo enseñan.
    mates: HashMap<usize, Vec<usize>>,
    /// Lo que escribió el eco la última vez, por píxel de la imagen.
    wrote: HashMap<(i32, i32), Rgba>,
    /// Hasta dónde ha pintado el trazo.
    area: Rect,
}

impl Echo {
    pub(crate) fn new(sp: &Sprite, layer: LayerId, image: ImageId) -> Option<Echo> {
        let ts = layer_tileset(sp, layer)?;
        let (cols, rows) = grid_size(sp, ts);
        let grid = sp.s.grids.get(&image).filter(|g| (g.cols, g.rows) == (cols, rows) && g.cells.len() == (cols * rows) as usize)?;
        let mut mates: HashMap<usize, Vec<usize>> = HashMap::new();
        for (j, &r) in grid.cells.iter().enumerate() {
            if index(r) != 0 {
                mates.entry(index(r)).or_default().push(j);
            }
        }
        // Sin dos celdas con el mismo tile no hay nada que repetir.
        if mates.values().all(|m| m.len() < 2) {
            return None;
        }
        let (w, h) = tile_size(sp, ts);
        Some(Echo { w: w as i32, h: h as i32, cols: cols as i32, cells: grid.cells.clone(), mates, wrote: HashMap::new(), area: Rect::default() })
    }

    /// Rehace el eco después de que el trazo pintara en `dirty`: quita el de
    /// antes (donde el trazo no pintó encima) y copia todo lo que el trazo
    /// lleva cambiado. Devuelve lo que cambió en la imagen.
    pub(crate) fn apply(&mut self, img: &mut Image, before: &Image, dirty: Rect) -> Rect {
        let px = |x: i32, y: i32| Rect { x, y, w: 1, h: 1 };
        let mut out = dirty;
        for ((x, y), c) in std::mem::take(&mut self.wrote) {
            if img.get(x, y) == Some(c) {
                img.set(x, y, before.get(x, y).unwrap_or(TRANSPARENT));
                out = out.union(px(x, y));
            }
        }
        self.area = self.area.union(dirty);
        let a = self.area;
        let (x0, y0) = (a.x.max(0), a.y.max(0));
        let (x1, y1) = ((a.x + a.w).min(img.width as i32), (a.y + a.h).min(img.height as i32));
        let mut drawn: HashMap<(i32, i32), Rgba> = HashMap::new();
        for y in y0..y1 {
            for x in x0..x1 {
                let c = img.get(x, y).unwrap();
                if Some(c) != before.get(x, y) {
                    drawn.insert((x, y), c);
                }
            }
        }
        let (w, h) = (self.w, self.h);
        for (&(x, y), &c) in &drawn {
            let own = ((y / h) * self.cols + x / w) as usize;
            let Some(&r) = self.cells.get(own) else { continue };
            let Some(mates) = self.mates.get(&index(r)) else { continue };
            let (sx, sy) = source(r, x % w, y % h, w, h);
            for &j in mates.iter().filter(|&&j| j != own) {
                let (lx, ly) = shown_at(self.cells[j], sx, sy, w, h);
                let at = ((j as i32 % self.cols) * w + lx, (j as i32 / self.cols) * h + ly);
                // Lo que el trazo pintó en la otra celda manda sobre el eco.
                if img.get(at.0, at.1).is_none() || drawn.contains_key(&at) {
                    continue;
                }
                img.set(at.0, at.1, c);
                self.wrote.insert(at, c);
                out = out.union(px(at.0, at.1));
            }
        }
        out
    }
}

/* ───────────── Geometría ───────────── */

pub(crate) fn index(r: TileRef) -> usize {
    (r & TILE_INDEX) as usize
}

/// El tile 0 no tiene volteos: cualquier referencia a él es 0.
pub(crate) fn norm(r: TileRef) -> TileRef {
    if index(r) == 0 {
        0
    } else {
        r
    }
}

/// Tamaño de un tile en píxeles finos.
pub(crate) fn tile_size(sp: &Sprite, ts: &Tileset) -> (u32, u32) {
    let sub = sp.subdivision as u32;
    (ts.tile_w * sub, ts.tile_h * sub)
}

/// Columnas y filas que cubren el lienzo.
pub(crate) fn grid_size(sp: &Sprite, ts: &Tileset) -> (u32, u32) {
    let (w, h) = tile_size(sp, ts);
    (sp.width.div_ceil(w), sp.height.div_ceil(h))
}

pub(crate) fn tileset(sp: &Sprite, id: TilesetId) -> Option<&Tileset> {
    sp.s.tilesets.iter().find(|t| t.id == id)
}

/// El tileset de una capa de tiles.
pub(crate) fn layer_tileset(sp: &Sprite, layer: LayerId) -> Option<&Tileset> {
    sp.layer(layer).filter(|l| l.kind == LayerKind::Tilemap).and_then(|l| l.tileset).and_then(|id| tileset(sp, id))
}

/// Dónde se lee, en la imagen del tile, el píxel (x, y) de una celda de
/// `w`×`h` que lo enseña con los volteos de `r`. Al enseñarlo se aplica
/// primero la diagonal, luego H y luego V; aquí se deshacen al revés.
fn source(r: TileRef, x: i32, y: i32, w: i32, h: i32) -> (i32, i32) {
    let (mut x, mut y) = (x, y);
    if r & TILE_FLIP_Y != 0 {
        y = h - 1 - y;
    }
    if r & TILE_FLIP_X != 0 {
        x = w - 1 - x;
    }
    if r & TILE_FLIP_D != 0 {
        std::mem::swap(&mut x, &mut y);
    }
    (x, y)
}

/// Al revés que `source`: en qué píxel de la celda se ve el (x, y) del tile.
fn shown_at(r: TileRef, x: i32, y: i32, w: i32, h: i32) -> (i32, i32) {
    let (mut x, mut y) = (x, y);
    if r & TILE_FLIP_D != 0 {
        std::mem::swap(&mut x, &mut y);
    }
    if r & TILE_FLIP_X != 0 {
        x = w - 1 - x;
    }
    if r & TILE_FLIP_Y != 0 {
        y = h - 1 - y;
    }
    (x, y)
}

/// El tile tal como se ve con los volteos de `r`.
fn shown(tile: &Image, r: TileRef) -> Image {
    if r & !TILE_INDEX == 0 {
        return tile.clone();
    }
    let (w, h) = (tile.width as i32, tile.height as i32);
    Image::from_fn_rgba(tile.width, tile.height, |x, y| {
        let (sx, sy) = source(r, x, y, w, h);
        tile.get(sx, sy).unwrap_or(TRANSPARENT)
    })
}

/// Los volteos que caben en un tile: con la diagonal, solo si es cuadrado.
fn flips(square: bool) -> &'static [u32] {
    const ALL: [u32; 8] = [
        0,
        TILE_FLIP_X,
        TILE_FLIP_Y,
        TILE_FLIP_X | TILE_FLIP_Y,
        TILE_FLIP_D,
        TILE_FLIP_D | TILE_FLIP_X,
        TILE_FLIP_D | TILE_FLIP_Y,
        TILE_FLIP_D | TILE_FLIP_X | TILE_FLIP_Y,
    ];
    if square {
        &ALL
    } else {
        &ALL[..4]
    }
}

/// Lo que hay en la celda (cx, cy) de una imagen colocada en `off` del lienzo.
fn cell_content(img: &Image, off: (i32, i32), cx: u32, cy: u32, w: u32, h: u32) -> Image {
    let (x0, y0) = ((cx * w) as i32 - off.0, (cy * h) as i32 - off.1);
    if off == (0, 0) && x0 as u32 + w <= img.width && y0 as u32 + h <= img.height {
        // Lo normal: copiar filas enteras.
        let mut out = Image::new(w, h);
        for y in 0..h {
            let i = (((y0 as u32 + y) * img.width + x0 as u32) * 4) as usize;
            let j = (y * w * 4) as usize;
            out.data[j..j + (w * 4) as usize].copy_from_slice(&img.data[i..i + (w * 4) as usize]);
        }
        return out;
    }
    Image::from_fn_rgba(w, h, |x, y| img.get(x0 + x, y0 + y).unwrap_or(TRANSPARENT))
}

/// Copia `src` en `dst` con su (0, 0) en (x0, y0).
fn put(dst: &mut Image, src: &Image, x0: u32, y0: u32) {
    let w = src.width.min(dst.width.saturating_sub(x0));
    for y in 0..src.height.min(dst.height.saturating_sub(y0)) {
        let i = (((y0 + y) * dst.width + x0) * 4) as usize;
        let j = (y * src.width * 4) as usize;
        dst.data[i..i + (w * 4) as usize].copy_from_slice(&src.data[j..j + (w * 4) as usize]);
    }
}

/// La imagen del tile `r` tal como se ve, o transparente si no existe.
fn shown_ref(sp: &Sprite, ts: &Tileset, r: TileRef) -> Image {
    let (w, h) = tile_size(sp, ts);
    match ts.tiles.get(index(r)).and_then(|id| sp.images.get(id)) {
        Some(t) if index(r) > 0 => shown(t, r),
        _ => Image::new(w, h),
    }
}

/// La cuadrícula pintada con el tileset: lo que debe valer la caché.
pub(crate) fn paint(sp: &Sprite, ts: &Tileset, grid: &TileGrid) -> Image {
    let (w, h) = tile_size(sp, ts);
    let mut out = Image::new(grid.cols * w, grid.rows * h);
    let mut cache: HashMap<TileRef, Image> = HashMap::new();
    for (i, &r) in grid.cells.iter().enumerate() {
        if index(r) == 0 {
            continue;
        }
        let t = cache.entry(r).or_insert_with(|| shown_ref(sp, ts, r));
        let (cx, cy) = (i as u32 % grid.cols, i as u32 / grid.cols);
        put(&mut out, t, cx * w, cy * h);
    }
    out
}

/* ───────────── Buscar tiles iguales ───────────── */

fn hash(data: &[u8]) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    data.hash(&mut h);
    h.finish()
}

/// Busca entre los tiles (con todos sus volteos) uno igual a un dibujo.
struct Matcher {
    seen: HashMap<u64, Vec<TileRef>>,
    square: bool,
}

impl Matcher {
    fn new(sp: &Sprite, ts: &Tileset) -> Matcher {
        let (w, h) = tile_size(sp, ts);
        let mut m = Matcher { seen: HashMap::new(), square: w == h };
        for (i, id) in ts.tiles.iter().enumerate().skip(1) {
            if let Some(t) = sp.images.get(id) {
                m.add(i, t);
            }
        }
        m
    }

    fn add(&mut self, i: usize, tile: &Image) {
        for &f in flips(self.square) {
            let v = self.seen.entry(hash(&shown(tile, f).data)).or_default();
            if !v.contains(&(i as u32 | f)) {
                v.push(i as u32 | f);
            }
        }
    }

    /// El primero igual: el de número más bajo y, de ese, sin volteos si puede ser.
    fn find(&self, sp: &Sprite, ts: &Tileset, c: &Image) -> Option<TileRef> {
        let mut found: Vec<TileRef> = self.seen.get(&hash(&c.data))?.iter().copied().filter(|&r| index(r) < ts.tiles.len()).collect();
        found.sort_by_key(|&r| (index(r), r & !TILE_INDEX));
        // El tile pudo cambiar después de apuntarlo: se comprueba.
        found.into_iter().find(|&r| sp.images.get(&ts.tiles[index(r)]).is_some_and(|t| shown(t, r) == *c))
    }
}

/* ───────────── Comprobar ───────────── */

/// Las reglas de los tiles (ver `Sprite::validate`).
pub(crate) fn validate(sp: &Sprite) -> Result<(), String> {
    let mut seen = HashSet::new();
    for ts in &sp.s.tilesets {
        if !seen.insert(ts.id) {
            return Err(format!("hay dos tilesets con el número {}", ts.id));
        }
        if !sane(ts.tile_w, ts.tile_h) || ts.tiles.is_empty() {
            return Err(format!("el tileset {} no tiene un tamaño válido o le falta el tile vacío", ts.name));
        }
        let (w, h) = tile_size(sp, ts);
        for (i, id) in ts.tiles.iter().enumerate() {
            let Some(t) = sp.images.get(id) else { return Err(format!("al tileset {} le falta la imagen de un tile", ts.name)) };
            if (t.width, t.height) != (w, h) {
                return Err(format!("un tile del tileset {} no mide lo que sus tiles", ts.name));
            }
            if i == 0 && !t.is_empty() {
                return Err(format!("el tile 0 del tileset {} no está vacío", ts.name));
            }
        }
    }
    for l in sp.s.layers.iter().filter(|l| l.kind == LayerKind::Tilemap) {
        let Some(ts) = l.tileset.and_then(|id| tileset(sp, id)) else {
            return Err(format!("el tileset de la capa {} no existe", l.name));
        };
        let (w, h) = tile_size(sp, ts);
        let (cols, rows) = grid_size(sp, ts);
        for (_, c) in sp.s.cels.iter().filter(|((id, _), _)| *id == l.id) {
            if (c.x, c.y) != (0, 0) {
                return Err(format!("un cel de la capa de tiles {} no está en (0, 0)", l.name));
            }
            let Some(g) = sp.s.grids.get(&c.image) else { return Err(format!("a un cel de la capa de tiles {} le falta la cuadrícula", l.name)) };
            if (g.cols, g.rows) != (cols, rows) || g.cells.len() != (cols * rows) as usize {
                return Err(format!("la cuadrícula de un cel de {} no cubre el lienzo", l.name));
            }
            if g.cells.iter().any(|&r| index(r) >= ts.tiles.len() || (r & TILE_FLIP_D != 0 && w != h)) {
                return Err(format!("una celda de {} apunta a un tile que no existe", l.name));
            }
            let img = &sp.images[&c.image];
            if (img.width, img.height) != (cols * w, rows * h) || *img != paint(sp, ts, g) {
                return Err(format!("la imagen de un cel de {} no es su cuadrícula pintada", l.name));
            }
        }
    }
    Ok(())
}

/// Pinta de nuevo todas las cachés desde sus cuadrículas (al abrir un
/// archivo). Las que no cubren el lienzo se quedan: `validate` las rechaza.
pub(crate) fn repaint_all(sp: &mut Sprite) {
    let mut done = HashSet::new();
    let cels: Vec<(LayerId, Cel)> = sp.s.cels.iter().map(|(&(l, _), &c)| (l, c)).collect();
    for (l, c) in cels {
        let Some(ts) = layer_tileset(sp, l).filter(|t| sane(t.tile_w, t.tile_h)) else { continue };
        let size = grid_size(sp, ts);
        let Some(g) = sp.s.grids.get_mut(&c.image).filter(|g| (g.cols, g.rows) == size && g.cells.len() == (size.0 * size.1) as usize) else { continue };
        for r in g.cells.iter_mut() {
            *r = norm(*r);
        }
        if done.insert(c.image) {
            let ts = layer_tileset(sp, l).unwrap();
            let img = paint(sp, ts, &sp.s.grids[&c.image]);
            sp.images.insert(c.image, img);
        }
    }
}

/// Las imágenes de los tiles, fuera del sprite, para lo que cambia todas las
/// imágenes (voltear o girar el sprite, cambiar su tamaño) y no debe tocarlas.
pub(crate) fn take_tiles(sp: &mut Sprite) -> Vec<(ImageId, Image)> {
    let ids: Vec<ImageId> = sp.s.tilesets.iter().flat_map(|t| t.tiles.iter().copied()).collect();
    ids.into_iter().filter_map(|id| sp.images.remove(&id).map(|img| (id, img))).collect()
}

pub(crate) fn put_tiles(sp: &mut Sprite, tiles: Vec<(ImageId, Image)>) {
    sp.images.extend(tiles);
}

/// La imagen `to` es una copia de `from`: también su cuadrícula, si tiene.
pub(crate) fn copy_grid(s: &mut Structure, from: ImageId, to: ImageId) {
    if let Some(g) = s.grids.get(&from).cloned() {
        s.grids.insert(to, g);
    }
}

/// Las imágenes de los tiles de todos los tilesets.
pub(crate) fn tile_images(s: &Structure) -> impl Iterator<Item = ImageId> + '_ {
    s.tilesets.iter().flat_map(|t| t.tiles.iter().copied())
}

/* ───────────── Re-teselar ───────────── */

/// Una celda cuyo dibujo ya no es el de su tile.
struct Changed {
    image: ImageId,
    cell: usize,
    content: Image,
    old: TileRef,
    painted: Image,
}

/// Las imágenes de los cels de las capas que usan el tileset, cada una una vez.
fn cel_images(sp: &Sprite, ts: TilesetId) -> Vec<(ImageId, (i32, i32))> {
    let layers: HashSet<LayerId> = sp.s.layers.iter().filter(|l| l.kind == LayerKind::Tilemap && l.tileset == Some(ts)).map(|l| l.id).collect();
    let mut out: Vec<(ImageId, (i32, i32))> = sp.s.cels.iter().filter(|((l, _), _)| layers.contains(l)).map(|(_, c)| (c.image, (c.x, c.y))).collect();
    out.sort();
    out.dedup_by_key(|c| c.0);
    out
}

impl Document {
    /// Pasa a los tiles lo que cambió en las cachés desde la última vez (lo
    /// llama `changed`). Espera a que acaben el trazo, lo que flota y las
    /// ventanas sobre cels desplazados.
    pub(crate) fn tiles_sync(&mut self) {
        if self.stroke_active() || self.floating.is_some() || !self.windows.is_empty() {
            return;
        }
        let pushed = self.history.pushed;
        if pushed == self.tiles.synced {
            return;
        }
        let k = pushed.saturating_sub(self.tiles.synced) as usize;
        self.tiles.synced = pushed;
        let mode = std::mem::take(&mut self.tiles.mode);
        if self.sprite.s.tilesets.is_empty() {
            return;
        }
        let mut all = false;
        let mut touched = HashSet::new();
        let tiles: HashSet<ImageId> = tile_images(&self.sprite.s).collect();
        let n = self.history.undo.len();
        for e in &self.history.undo[n.saturating_sub(k)..] {
            for op in &e.ops {
                match op {
                    Op::Pixels { image, .. } => {
                        if tiles.contains(image) {
                            self.tiles.matchers.clear();
                        }
                        touched.insert(*image);
                    }
                    Op::AddImage { id, .. } => {
                        touched.insert(*id);
                    }
                    Op::Sprite { .. } => {
                        all = true;
                        self.tiles.matchers.clear();
                    }
                    _ => {}
                }
            }
        }
        let ops = self.retile(mode, |id| all || touched.contains(&id));
        if !ops.is_empty() {
            if let Some(e) = self.history.undo.last_mut() {
                e.ops.extend(ops);
            }
        }
    }

    /// Re-tesela los cels de tiles cuya imagen pudo cambiar (`touched`) o no
    /// está como debe (sin cuadrícula, desplazada, de otro tamaño). Devuelve
    /// lo hecho, para el historial.
    fn retile(&mut self, mode: TilePixelMode, touched: impl Fn(ImageId) -> bool) -> Vec<Op> {
        let s_before = Box::new(self.sprite.s.clone());
        let mut news = Vec::new();
        let mut pixels = Vec::new();
        for ti in 0..self.sprite.s.tilesets.len() {
            let sp = &self.sprite;
            let ts = &sp.s.tilesets[ti];
            let (cols, rows) = grid_size(sp, ts);
            let (w, h) = tile_size(sp, ts);
            let images = cel_images(sp, ts.id);
            let odd = |id: ImageId, off: (i32, i32)| {
                off != (0, 0)
                    || sp.s.grids.get(&id).is_none_or(|g| (g.cols, g.rows) != (cols, rows))
                    || sp.images.get(&id).is_none_or(|i| (i.width, i.height) != (cols * w, rows * h))
            };
            let todo: Vec<(ImageId, (i32, i32))> = images.iter().copied().filter(|&(id, off)| touched(id) || odd(id, off)).collect();
            if todo.is_empty() {
                continue;
            }
            // 1. Qué celdas cambiaron, comparadas con los tiles de antes.
            let mut originals: HashMap<TileRef, Image> = HashMap::new();
            let square = w == h;
            let mut grids: HashMap<ImageId, Vec<TileRef>> = HashMap::new();
            let mut changed = Vec::new();
            for &(image, off) in &todo {
                let Some(img) = sp.images.get(&image) else { continue };
                let grid = sp.s.grids.get(&image).filter(|g| (g.cols, g.rows) == (cols, rows) && g.cells.len() == (cols * rows) as usize);
                let mut cells = Vec::with_capacity((cols * rows) as usize);
                for cy in 0..rows {
                    for cx in 0..cols {
                        let i = (cy * cols + cx) as usize;
                        let mut old = grid.map_or(0, |g| g.cells[i]);
                        let bad = index(old) >= ts.tiles.len() || (old & TILE_FLIP_D != 0 && !square);
                        if bad {
                            old = 0;
                        }
                        let content = cell_content(img, off, cx, cy, w, h);
                        let painted = originals.entry(old).or_insert_with(|| shown_ref(sp, ts, old));
                        let painted = painted.clone();
                        if bad || content != painted {
                            changed.push(Changed { image, cell: i, content, old, painted });
                        }
                        cells.push(old);
                    }
                }
                grids.insert(image, cells);
            }
            // 2. Pasarlas a los tiles según el modo.
            let mut uses = vec![0usize; ts.tiles.len()];
            for &(id, _) in &images {
                let cells = grids.get(&id).or_else(|| sp.s.grids.get(&id).map(|g| &g.cells));
                for &r in cells.into_iter().flatten() {
                    if let Some(u) = uses.get_mut(index(r)) {
                        *u += 1;
                    }
                }
            }
            let mut matcher = (mode == TilePixelMode::Auto).then(|| match self.tiles.matchers.remove(&ts.id) {
                Some((ids, m)) if ids == ts.tiles => m,
                _ => Matcher::new(sp, ts),
            });
            let mut edited: HashMap<ImageId, Image> = HashMap::new();
            let mut ts = ts.clone();
            for ch in changed {
                let empty = ch.content.is_empty();
                let i = index(ch.old);
                let new = match mode {
                    TilePixelMode::Manual if i == 0 => 0,
                    TilePixelMode::Manual => {
                        let id = ts.tiles[i];
                        edited.entry(id).or_insert_with(|| self.sprite.images[&id].clone());
                        let tile = self.sprite.images.get_mut(&id).unwrap();
                        for y in 0..h as i32 {
                            for x in 0..w as i32 {
                                let c = ch.content.get(x, y).unwrap();
                                if Some(c) != ch.painted.get(x, y) {
                                    let (sx, sy) = source(ch.old, x, y, w as i32, h as i32);
                                    tile.set(sx, sy, c);
                                }
                            }
                        }
                        ch.old
                    }
                    _ if empty => 0,
                    TilePixelMode::Auto => {
                        let m = matcher.as_mut().unwrap();
                        if let Some(r) = m.find(&self.sprite, &ts, &ch.content) {
                            r
                        } else if i != 0 && uses[i] == 1 {
                            // Solo lo usa esta celda: se cambia en su sitio.
                            let id = ts.tiles[i];
                            edited.entry(id).or_insert_with(|| self.sprite.images[&id].clone());
                            let tile = self.sprite.images.get_mut(&id).unwrap();
                            for y in 0..h as i32 {
                                for x in 0..w as i32 {
                                    let (sx, sy) = source(ch.old, x, y, w as i32, h as i32);
                                    tile.set(sx, sy, ch.content.get(x, y).unwrap());
                                }
                            }
                            m.add(i, &self.sprite.images[&id]);
                            ch.old
                        } else {
                            let id = self.ids.next_id();
                            self.sprite.images.insert(id, ch.content.clone());
                            news.push(Op::AddImage { id, image: ch.content.clone() });
                            ts.tiles.push(id);
                            uses.push(0);
                            m.add(ts.tiles.len() - 1, &ch.content);
                            (ts.tiles.len() - 1) as u32
                        }
                    }
                    TilePixelMode::Stack => {
                        let id = self.ids.next_id();
                        self.sprite.images.insert(id, ch.content.clone());
                        news.push(Op::AddImage { id, image: ch.content.clone() });
                        ts.tiles.push(id);
                        uses.push(0);
                        (ts.tiles.len() - 1) as u32
                    }
                };
                uses[i] = uses[i].saturating_sub(1);
                uses[index(new)] += 1;
                grids.get_mut(&ch.image).unwrap()[ch.cell] = new;
            }
            // El `Matcher`, al día con los tiles cambiados, para el próximo gesto.
            let changed_tiles: HashSet<usize> = ts.tiles.iter().enumerate().filter(|(_, id)| edited.contains_key(id)).map(|(i, _)| i).collect();
            let cached = matcher.or_else(|| self.tiles.matchers.remove(&ts.id).filter(|(ids, _)| *ids == ts.tiles).map(|(_, m)| m));
            if let Some(mut m) = cached {
                for &i in &changed_tiles {
                    m.add(i, &self.sprite.images[&ts.tiles[i]]);
                }
                self.tiles.matchers.insert(ts.id, (ts.tiles.clone(), m));
            }
            // 3. Guardar las cuadrículas y pintar de nuevo las cachés: las
            //    tocadas y las que usan algún tile que cambió.
            let tsid = ts.id;
            self.sprite.s.tilesets[ti] = ts;
            for (image, cells) in grids {
                self.sprite.s.grids.insert(image, TileGrid { cols, rows, cells });
            }
            for (id, before) in &edited {
                let tiles = diff_tiles(before, &self.sprite.images[id]);
                if !tiles.is_empty() {
                    pixels.push(Op::Pixels { image: *id, tiles });
                }
            }
            let repaint = if changed_tiles.is_empty() {
                todo
            } else {
                let sp = &self.sprite;
                cel_images(sp, tsid)
                    .into_iter()
                    .filter(|c| todo.contains(c) || sp.s.grids.get(&c.0).is_some_and(|g| g.cells.iter().any(|&r| changed_tiles.contains(&index(r)))))
                    .collect()
            };
            self.repaint(tsid, &repaint, &mut news, &mut pixels);
        }
        if self.sprite.s == *s_before && news.is_empty() && pixels.is_empty() {
            return Vec::new();
        }
        news.push(Op::Structure { before: s_before, after: Box::new(self.sprite.s.clone()) });
        news.extend(pixels);
        news
    }

    /// Pinta de nuevo las cachés de esas imágenes de cels del tileset. La que
    /// no tiene el tamaño o la posición de su cuadrícula pasa a una imagen
    /// nueva (`news`); las demás cambian en su sitio (`pixels`).
    fn repaint(&mut self, ts: TilesetId, images: &[(ImageId, (i32, i32))], news: &mut Vec<Op>, pixels: &mut Vec<Op>) {
        for &(image, off) in images {
            let sp = &self.sprite;
            let (Some(t), Some(g)) = (tileset(sp, ts), sp.s.grids.get(&image)) else { continue };
            let img = paint(sp, t, g);
            match sp.images.get(&image) {
                Some(old) if off == (0, 0) && (old.width, old.height) == (img.width, img.height) => {
                    let tiles = diff_tiles(old, &img);
                    if !tiles.is_empty() {
                        pixels.push(Op::Pixels { image, tiles });
                        self.sprite.images.insert(image, img);
                    }
                }
                _ => {
                    let id = self.ids.next_id();
                    let g = self.sprite.s.grids.remove(&image).unwrap();
                    self.sprite.s.grids.insert(id, g);
                    for c in self.sprite.s.cels.values_mut().filter(|c| c.image == image) {
                        *c = Cel { image: id, x: 0, y: 0, ..*c };
                    }
                    self.sprite.images.insert(id, img.clone());
                    news.push(Op::AddImage { id, image: img });
                }
            }
        }
    }

    /// Un cambio de tilesets o de cuadrículas con deshacer: `f` cambia el
    /// sprite (las imágenes nuevas que meta se apuntan solas) y después se
    /// pintan de nuevo las cachés de los tilesets `ts`.
    fn tile_change<R>(&mut self, label: &str, ts: &[TilesetId], f: impl FnOnce(&mut Sprite, &mut Ids) -> R) -> R {
        self.float_drop();
        let s_before = Box::new(self.sprite.s.clone());
        let had: HashSet<ImageId> = self.sprite.images.keys().copied().collect();
        let r = f(&mut self.sprite, &mut self.ids);
        let mut fresh: Vec<ImageId> = self.sprite.images.keys().copied().filter(|id| !had.contains(id)).collect();
        fresh.sort();
        let mut news: Vec<Op> = fresh.into_iter().map(|id| Op::AddImage { id, image: self.sprite.images[&id].clone() }).collect();
        let mut pixels = Vec::new();
        for &t in ts {
            let images = cel_images(&self.sprite, t);
            self.repaint(t, &images, &mut news, &mut pixels);
        }
        if self.sprite.s == *s_before && news.is_empty() && pixels.is_empty() {
            return r;
        }
        news.push(Op::Structure { before: s_before, after: Box::new(self.sprite.s.clone()) });
        news.extend(pixels);
        self.history.push(Entry { label: label.into(), ops: news });
        self.changed();
        r
    }
}

/* ───────────── Tilesets y capas ───────────── */

fn bad(msg: &str) -> Error {
    Error::Invalid(msg.into())
}

/// Un tamaño de tile que vale: de 1 a 1024 píxeles por lado.
pub(crate) fn sane(tile_w: u32, tile_h: u32) -> bool {
    (1..=1024).contains(&tile_w) && (1..=1024).contains(&tile_h)
}

fn check_size(tile_w: u32, tile_h: u32) -> Result<(), Error> {
    if !sane(tile_w, tile_h) {
        return Err(bad("El tile tiene que medir entre 1 y 1024 píxeles."));
    }
    Ok(())
}

/// Un tileset nuevo y vacío (solo con el tile 0), dentro del sprite.
fn new_tileset(sp: &mut Sprite, ids: &mut Ids, name: &str, tile_w: u32, tile_h: u32) -> TilesetId {
    let sub = sp.subdivision as u32;
    let id = ids.next_id();
    let empty = ids.next_id();
    sp.images.insert(empty, Image::new(tile_w * sub, tile_h * sub));
    let name = name.trim();
    let name = if name.is_empty() { format!("Tileset {}", sp.s.tilesets.len() + 1) } else { name.chars().take(256).collect() };
    sp.s.tilesets.push(Tileset { id, uuid: ids.uuid(), name, tile_w, tile_h, base_index: 1, tiles: vec![empty] });
    id
}

/// Cambia los índices de todas las celdas que usan el tileset: `f` recibe el
/// índice y devuelve el nuevo (con 0, la celda queda vacía y sin volteos).
fn renumber(sp: &mut Sprite, ts: TilesetId, f: impl Fn(usize) -> usize) {
    for (id, _) in cel_images(sp, ts) {
        if let Some(g) = sp.s.grids.get_mut(&id) {
            for r in g.cells.iter_mut() {
                let i = f(index(*r));
                *r = if i == 0 { 0 } else { (*r & !TILE_INDEX) | i as u32 };
            }
        }
    }
}

impl Document {
    /// Las operaciones de tilesets y de capas de tiles esperan a que acabe
    /// el trazo en curso: lo cambiarían a medias.
    fn idle(&self) -> Result<(), Error> {
        if self.stroke_active() {
            return Err(bad("Termina antes el trazo."));
        }
        Ok(())
    }

    fn tileset_check(&self, id: TilesetId) -> Result<&Tileset, Error> {
        tileset(&self.sprite, id).ok_or_else(|| bad("Ese tileset no existe."))
    }

    /// Un tileset nuevo, solo con el tile vacío. `tile_w` y `tile_h` en píxeles.
    pub fn tileset_add(&mut self, name: &str, tile_w: u32, tile_h: u32) -> Result<TilesetId, Error> {
        self.idle()?;
        check_size(tile_w, tile_h)?;
        Ok(self.tile_change("nuevo tileset", &[], |sp, ids| new_tileset(sp, ids, name, tile_w, tile_h)))
    }

    /// Nombre y número del primer tile.
    pub fn tileset_set(&mut self, id: TilesetId, p: TilesetProps) -> Result<(), Error> {
        self.idle()?;
        self.tileset_check(id)?;
        if p.base_index.is_some_and(|b| b.unsigned_abs() > 1 << 16) {
            return Err(bad("Ese número de tile no vale."));
        }
        self.tile_change("propiedades del tileset", &[], |sp, _| {
            let t = sp.s.tilesets.iter_mut().find(|t| t.id == id).unwrap();
            if let Some(name) = p.name.as_deref().map(str::trim).filter(|n| !n.is_empty()) {
                t.name = name.chars().take(256).collect();
            }
            if let Some(b) = p.base_index {
                t.base_index = b;
            }
        });
        Ok(())
    }

    /// Borra un tileset que no usa ninguna capa.
    pub fn tileset_remove(&mut self, id: TilesetId) -> Result<(), Error> {
        self.idle()?;
        self.tileset_check(id)?;
        if self.sprite.s.layers.iter().any(|l| l.tileset == Some(id)) {
            return Err(bad("Ese tileset lo usa alguna capa: bórrala o conviértela antes."));
        }
        self.tile_change("borrar tileset", &[], |sp, _| sp.s.tilesets.retain(|t| t.id != id));
        Ok(())
    }

    /// Una capa de tiles nueva y vacía encima de `above` (o arriba del todo).
    /// Usa el tileset `tileset` o, sin él, uno nuevo con tiles de
    /// `tile_w`×`tile_h` píxeles. Devuelve la capa.
    pub fn layer_add_tilemap(&mut self, above: Option<LayerId>, tileset: Option<TilesetId>, tile_w: u32, tile_h: u32) -> Result<LayerId, Error> {
        self.add_tilemap_layer("nueva capa de tiles", above, tileset, tile_w, tile_h, |_, _, _| Vec::new())
    }

    /// Una capa de patrón: tileset nuevo de `tile_w`×`tile_h` píxeles con un
    /// único tile (el 1, vacío) y, en `frame`, una cuadrícula que cubre el
    /// lienzo con ese tile en todas las celdas. Con `mirror`, las columnas
    /// impares se voltean en horizontal y las filas impares en vertical:
    /// dibujar en el tile 1 repite el dibujo, espejado, por todo el lienzo.
    /// Todo en un solo paso de deshacer. Devuelve la capa.
    pub fn layer_add_pattern(&mut self, above: Option<LayerId>, frame: FrameIdx, tile_w: u32, tile_h: u32, mirror: PatternMirror) -> Result<LayerId, Error> {
        if frame as usize >= self.sprite.s.frames.len() {
            return Err(bad("Ese frame no existe."));
        }
        self.add_tilemap_layer("nuevo patrón de tiles", above, None, tile_w, tile_h, |d, layer, ts| {
            let tile = d.ids.next_id();
            let t = d.sprite.s.tilesets.iter_mut().find(|t| t.id == ts).unwrap();
            t.tiles.push(tile);
            let t = d.sprite.s.tilesets.iter().find(|t| t.id == ts).unwrap();
            let (w, h) = tile_size(&d.sprite, t);
            let (cols, rows) = grid_size(&d.sprite, t);
            let mut ops = Vec::new();
            d.sprite.images.insert(tile, Image::new(w, h));
            ops.push(Op::AddImage { id: tile, image: d.sprite.images[&tile].clone() });
            let (fx, fy) = (matches!(mirror, PatternMirror::X | PatternMirror::Xy), matches!(mirror, PatternMirror::Y | PatternMirror::Xy));
            let cells = (0..rows * cols)
                .map(|i| {
                    let (c, r) = (i % cols, i / cols);
                    1 | if fx && c % 2 == 1 { TILE_FLIP_X } else { 0 } | if fy && r % 2 == 1 { TILE_FLIP_Y } else { 0 }
                })
                .collect();
            let grid = TileGrid { cols, rows, cells };
            let img = paint(&d.sprite, t, &grid);
            let image = d.ids.next_id();
            d.sprite.images.insert(image, img.clone());
            d.sprite.s.cels.insert((layer, frame), Cel { image, x: 0, y: 0, opacity: 255 });
            d.sprite.s.grids.insert(image, grid);
            ops.push(Op::AddImage { id: image, image: img });
            ops
        })
    }

    /// Lo común de las capas de tiles nuevas: valida, crea el tileset si hace
    /// falta y la capa; `extra` añade lo suyo (devuelve las imágenes nuevas)
    /// antes de guardar la estructura. Un solo paso de deshacer.
    fn add_tilemap_layer(
        &mut self,
        label: &str,
        above: Option<LayerId>,
        tileset: Option<TilesetId>,
        tile_w: u32,
        tile_h: u32,
        extra: impl FnOnce(&mut Document, LayerId, TilesetId) -> Vec<Op>,
    ) -> Result<LayerId, Error> {
        self.idle()?;
        match tileset {
            Some(t) => {
                self.tileset_check(t)?;
            }
            None => check_size(tile_w, tile_h)?,
        }
        self.float_drop();
        let n = self.sprite.s.layers.iter().filter(|l| l.kind == LayerKind::Tilemap).count() + 1;
        let s_before = Box::new(self.sprite.s.clone());
        let mut news = Vec::new();
        let ts = match tileset {
            Some(t) => t,
            None => {
                let t = new_tileset(&mut self.sprite, &mut self.ids, "", tile_w, tile_h);
                let empty = self.sprite.s.tilesets.last().unwrap().tiles[0];
                news.push(Op::AddImage { id: empty, image: self.sprite.images[&empty].clone() });
                t
            }
        };
        let id = self.insert_layer(above, false, format!("Tiles {n}"));
        let l = self.sprite.s.layers.iter_mut().find(|l| l.id == id).unwrap();
        l.kind = LayerKind::Tilemap;
        l.tileset = Some(ts);
        news.extend(extra(self, id, ts));
        news.push(Op::Structure { before: s_before, after: Box::new(self.sprite.s.clone()) });
        self.history.push(Entry { label: label.into(), ops: news });
        self.changed();
        Ok(id)
    }

    /// Convierte una capa de imagen en una de tiles, con un tileset nuevo de
    /// tiles de `tile_w`×`tile_h` píxeles con los dibujos distintos de todos
    /// sus frames (con volteos). Devuelve el tileset.
    pub fn layer_to_tilemap(&mut self, layer: LayerId, tile_w: u32, tile_h: u32) -> Result<TilesetId, Error> {
        self.idle()?;
        check_size(tile_w, tile_h)?;
        let l = self.sprite.layer(layer).ok_or_else(|| bad("Esa capa no existe."))?;
        if l.kind != LayerKind::Image || l.is_background || l.normal_of.is_some() {
            return Err(bad("Solo una capa de imagen que no sea el fondo se puede convertir en capa de tiles."));
        }
        if self.sprite.effectively_locked(layer) {
            return Err(Error::Locked);
        }
        self.float_drop();
        let s_before = Box::new(self.sprite.s.clone());
        let name = self.sprite.layer(layer).unwrap().name.clone();
        let ts = new_tileset(&mut self.sprite, &mut self.ids, &name, tile_w, tile_h);
        let empty = self.sprite.s.tilesets.last().unwrap().tiles[0];
        let l = self.sprite.s.layers.iter_mut().find(|l| l.id == layer).unwrap();
        l.kind = LayerKind::Tilemap;
        l.tileset = Some(ts);
        // Cada cel sin cuadrícula: se tesela entero en modo automático.
        let mut ops = vec![Op::AddImage { id: empty, image: self.sprite.images[&empty].clone() }];
        let rest = self.retile(TilePixelMode::Auto, |_| true);
        // `retile` trae su propia estructura de antes: se cambia por la de verdad.
        for op in rest {
            match op {
                Op::Structure { after, .. } => ops.push(Op::Structure { before: s_before.clone(), after }),
                op => ops.push(op),
            }
        }
        if !ops.iter().any(|o| matches!(o, Op::Structure { .. })) {
            ops.push(Op::Structure { before: s_before, after: Box::new(self.sprite.s.clone()) });
        }
        self.history.push(Entry { label: "convertir en capa de tiles".into(), ops });
        self.changed();
        Ok(ts)
    }

    /// Convierte una capa de tiles en una de imagen: se queda con lo que se ve.
    /// El tileset sigue en el sprite.
    pub fn layer_to_image(&mut self, layer: LayerId) -> Result<(), Error> {
        self.idle()?;
        let l = self.sprite.layer(layer).ok_or_else(|| bad("Esa capa no existe."))?;
        if l.kind != LayerKind::Tilemap {
            return Err(bad("Esa capa no es de tiles."));
        }
        self.tile_change("convertir en capa normal", &[], |sp, _| {
            let images: Vec<ImageId> = sp.s.cels.iter().filter(|((l, _), _)| *l == layer).map(|(_, c)| c.image).collect();
            for id in images {
                sp.s.grids.remove(&id);
            }
            let l = sp.s.layers.iter_mut().find(|l| l.id == layer).unwrap();
            l.kind = LayerKind::Image;
            l.tileset = None;
        });
        Ok(())
    }

    /// Un tile vacío nuevo detrás del tile `after`. Devuelve su número.
    pub fn tile_add(&mut self, ts: TilesetId, after: usize) -> Result<usize, Error> {
        self.idle()?;
        let t = self.tileset_check(ts)?;
        let at = after.saturating_add(1).clamp(1, t.tiles.len());
        let (w, h) = tile_size(&self.sprite, t);
        self.tile_change("nuevo tile", &[ts], |sp, ids| {
            let id = ids.next_id();
            sp.images.insert(id, Image::new(w, h));
            renumber(sp, ts, |i| if i >= at { i + 1 } else { i });
            sp.s.tilesets.iter_mut().find(|t| t.id == ts).unwrap().tiles.insert(at, id);
        });
        Ok(at)
    }

    /// Una copia del tile `i`, justo detrás. Devuelve su número.
    pub fn tile_duplicate(&mut self, ts: TilesetId, i: usize) -> Result<usize, Error> {
        self.idle()?;
        let t = self.tileset_check(ts)?;
        if i == 0 || i >= t.tiles.len() {
            return Err(bad("Ese tile no existe o es el vacío."));
        }
        let img = self.sprite.images[&t.tiles[i]].clone();
        self.tile_change("duplicar tile", &[ts], |sp, ids| {
            let id = ids.next_id();
            sp.images.insert(id, img);
            renumber(sp, ts, |j| if j > i { j + 1 } else { j });
            sp.s.tilesets.iter_mut().find(|t| t.id == ts).unwrap().tiles.insert(i + 1, id);
        });
        Ok(i + 1)
    }

    /// Borra el tile `i`: las celdas que lo usaban quedan vacías y los de
    /// detrás bajan un número.
    pub fn tile_remove(&mut self, ts: TilesetId, i: usize) -> Result<(), Error> {
        self.idle()?;
        let t = self.tileset_check(ts)?;
        if i == 0 || i >= t.tiles.len() {
            return Err(bad("Ese tile no existe o es el vacío."));
        }
        self.tile_change("borrar tile", &[ts], |sp, _| {
            renumber(sp, ts, |j| match j.cmp(&i) {
                std::cmp::Ordering::Less => j,
                std::cmp::Ordering::Equal => 0,
                std::cmp::Ordering::Greater => j - 1,
            });
            sp.s.tilesets.iter_mut().find(|t| t.id == ts).unwrap().tiles.remove(i);
        });
        Ok(())
    }

    /// Lleva el tile `from` al puesto `to` (contado con él ya quitado); las
    /// celdas siguen enseñando lo mismo.
    pub fn tile_move(&mut self, ts: TilesetId, from: usize, to: usize) -> Result<(), Error> {
        self.idle()?;
        let t = self.tileset_check(ts)?;
        let n = t.tiles.len();
        if from == 0 || from >= n || to == 0 || to >= n {
            return Err(bad("Ese tile no existe o es el vacío."));
        }
        let mut order: Vec<usize> = (0..n).collect();
        let x = order.remove(from);
        order.insert(to, x);
        let mut new_of = vec![0; n];
        for (new, &old) in order.iter().enumerate() {
            new_of[old] = new;
        }
        self.tile_change("mover tile", &[ts], |sp, _| {
            renumber(sp, ts, |j| new_of[j]);
            let t = sp.s.tilesets.iter_mut().find(|t| t.id == ts).unwrap();
            t.tiles = order.iter().map(|&o| t.tiles[o]).collect();
        });
        Ok(())
    }

    /// Borra los tiles que no usa ninguna celda. Devuelve cuántos.
    pub fn tiles_remove_unused(&mut self, ts: TilesetId) -> Result<usize, Error> {
        self.idle()?;
        let t = self.tileset_check(ts)?;
        let n = t.tiles.len();
        let mut used = vec![false; n];
        used[0] = true;
        for (id, _) in cel_images(&self.sprite, ts) {
            for &r in self.sprite.s.grids.get(&id).map(|g| g.cells.as_slice()).unwrap_or(&[]) {
                if let Some(u) = used.get_mut(index(r)) {
                    *u = true;
                }
            }
        }
        let gone = used.iter().filter(|u| !**u).count();
        if gone == 0 {
            return Ok(0);
        }
        let mut new_of = vec![0; n];
        let mut k = 0;
        for (i, &u) in used.iter().enumerate() {
            if u {
                new_of[i] = k;
                k += 1;
            }
        }
        self.tile_change("borrar los tiles sin usar", &[ts], |sp, _| {
            renumber(sp, ts, |j| new_of[j]);
            let t = sp.s.tilesets.iter_mut().find(|t| t.id == ts).unwrap();
            t.tiles = t.tiles.iter().zip(&used).filter(|(_, &u)| u).map(|(&id, _)| id).collect();
        });
        Ok(gone)
    }

    /// Los píxeles RGBA de un tile, tal como está guardado (sin volteos), en
    /// resolución fina.
    pub fn tile_image(&self, ts: TilesetId, i: usize) -> Option<&Image> {
        tileset(&self.sprite, ts).and_then(|t| t.tiles.get(i)).and_then(|id| self.sprite.images.get(id))
    }

    /// Todos los tiles del tileset en una fila, el vacío el primero.
    pub fn tileset_strip(&self, ts: TilesetId) -> Option<Image> {
        let t = tileset(&self.sprite, ts)?;
        let (w, h) = tile_size(&self.sprite, t);
        let mut out = Image::new(w * t.tiles.len() as u32, h);
        for (i, id) in t.tiles.iter().enumerate() {
            put(&mut out, self.sprite.images.get(id)?, i as u32 * w, 0);
        }
        Some(out)
    }

    /// El tile (con sus volteos) de la celda bajo el píxel fino (x, y) de una
    /// capa de tiles; 0 si el frame no tiene cel. `None` fuera de la
    /// cuadrícula o si la capa no es de tiles.
    pub fn tile_at(&self, layer: LayerId, frame: FrameIdx, x: i32, y: i32) -> Option<TileRef> {
        let sp = &self.sprite;
        let ts = layer_tileset(sp, layer)?;
        let (w, h) = tile_size(sp, ts);
        let (cols, rows) = grid_size(sp, ts);
        if frame as usize >= sp.s.frames.len() || x < 0 || y < 0 || x as u32 >= cols * w || y as u32 >= rows * h {
            return None;
        }
        let Some(c) = sp.s.cels.get(&(layer, frame)) else { return Some(0) };
        let g = sp.s.grids.get(&c.image)?;
        g.cells.get(((y as u32 / h) * g.cols + x as u32 / w) as usize).copied().map(norm)
    }

    pub fn tilesets_meta(&self) -> Vec<TilesetMeta> {
        self.sprite
            .s
            .tilesets
            .iter()
            .map(|t| TilesetMeta { id: t.id, name: t.name.clone(), tile_w: t.tile_w, tile_h: t.tile_h, base_index: t.base_index, count: t.tiles.len() })
            .collect()
    }
}

/* ───────────── Modo tiles: lápiz, borrador y bote ───────────── */

impl Document {
    /// Empieza a poner tiles con el lápiz (`tile`) o el borrador (0) en la
    /// capa de tiles: la celda bajo el píxel fino (x, y). `wrap`: modo mosaico.
    pub fn tiles_begin(&mut self, layer: LayerId, frame: FrameIdx, tile: TileRef, x: i32, y: i32, wrap: (bool, bool)) -> Result<Rect, Error> {
        self.idle()?;
        let tile = norm(tile);
        self.float_drop();
        self.drawable(layer)?;
        if frame as usize >= self.sprite.s.frames.len() {
            return Err(bad("Ese frame no existe."));
        }
        let ts = layer_tileset(&self.sprite, layer).ok_or_else(|| bad("Esa capa no es de tiles."))?;
        if index(tile) >= ts.tiles.len() {
            return Err(bad("Ese tile no existe."));
        }
        let (w, h) = tile_size(&self.sprite, ts);
        if tile & TILE_FLIP_D != 0 && w != h {
            return Err(bad("Un tile que no es cuadrado no se puede voltear por la diagonal."));
        }
        let (cols, rows) = grid_size(&self.sprite, ts);
        let s_before = Box::new(self.sprite.s.clone());
        let (image, created) = match self.sprite.s.cels.get(&(layer, frame)) {
            Some(c) => (c.image, None),
            None => {
                let id = self.ids.next_id();
                let img = Image::new(cols * w, rows * h);
                self.sprite.images.insert(id, img.clone());
                self.sprite.s.cels.insert((layer, frame), Cel { image: id, x: 0, y: 0, opacity: 255 });
                self.sprite.s.grids.insert(id, TileGrid { cols, rows, cells: vec![0; (cols * rows) as usize] });
                (id, Some(img))
            }
        };
        let before = self.sprite.images[&image].clone();
        let at = self.cell_at(layer, x, y, wrap);
        self.tiles.stroke = Some(TileStroke {
            layer,
            image,
            tile,
            s_before,
            before,
            created,
            last: (x.div_euclid(w as i32), y.div_euclid(h as i32)),
            wrap,
            label: if index(tile) == 0 { "borrar tiles" } else { "poner tiles" },
        });
        Ok(at.map_or(Rect::default(), |c| self.put_tile(layer, c)))
    }

    /// La celda de la cuadrícula que hace de la celda `c` (sin envolver, puede
    /// estar fuera): con el mosaico, la que le toca al envolver su esquina.
    fn wrap_cell(&self, layer: LayerId, c: (i32, i32), wrap: (bool, bool)) -> Option<(i32, i32)> {
        let ts = layer_tileset(&self.sprite, layer)?;
        let (w, h) = tile_size(&self.sprite, ts);
        self.cell_at(layer, c.0 * w as i32, c.1 * h as i32, wrap)
    }

    /// La celda bajo el píxel fino (x, y), si cae en la cuadrícula.
    fn cell_at(&self, layer: LayerId, x: i32, y: i32, wrap: (bool, bool)) -> Option<(i32, i32)> {
        let sp = &self.sprite;
        let ts = layer_tileset(sp, layer)?;
        let (w, h) = tile_size(sp, ts);
        let (cols, rows) = grid_size(sp, ts);
        let (x, y) = crate::document::wrap((x, y), wrap, sp.width as i32, sp.height as i32);
        let c = (x.div_euclid(w as i32), y.div_euclid(h as i32));
        (c.0 >= 0 && c.1 >= 0 && c.0 < cols as i32 && c.1 < rows as i32).then_some(c)
    }

    /// Pone el tile del gesto en la celda y pinta esa celda de la caché.
    fn put_tile(&mut self, layer: LayerId, (cx, cy): (i32, i32)) -> Rect {
        let Some(st) = &self.tiles.stroke else { return Rect::default() };
        let (image, tile) = (st.image, st.tile);
        let sp = &self.sprite;
        let ts = layer_tileset(sp, layer).unwrap();
        let (w, h) = tile_size(sp, ts);
        let shown = shown_ref(sp, ts, tile);
        let g = self.sprite.s.grids.get_mut(&image).unwrap();
        let i = (cy as u32 * g.cols + cx as u32) as usize;
        if g.cells[i] == tile {
            return Rect::default();
        }
        g.cells[i] = tile;
        let img = self.sprite.images.get_mut(&image).unwrap();
        put(img, &shown, cx as u32 * w, cy as u32 * h);
        Rect { x: cx * w as i32, y: cy * h as i32, w: w as i32, h: h as i32 }
    }

    /// Sigue el gesto por estos puntos (píxeles finos), celda a celda: sin
    /// saltarse ninguna y, con el mosaico, envolviendo cada una (como los
    /// trazos de píxeles), no la línea entera.
    pub fn tiles_move(&mut self, points: &[(i32, i32)]) -> Rect {
        let Some((layer, wrap)) = self.tiles.stroke.as_ref().map(|s| (s.layer, s.wrap)) else { return Rect::default() };
        let Some(ts) = layer_tileset(&self.sprite, layer) else { return Rect::default() };
        let (w, h) = tile_size(&self.sprite, ts);
        let mut dirty = Rect::default();
        for &(x, y) in points {
            let to = (x.div_euclid(w as i32), y.div_euclid(h as i32));
            let from = self.tiles.stroke.as_ref().unwrap().last;
            if to == from {
                continue;
            }
            for c in crate::document::line(from, to).into_iter().skip(1) {
                if let Some(c) = self.wrap_cell(layer, c, wrap) {
                    dirty = dirty.union(self.put_tile(layer, c));
                }
            }
            self.tiles.stroke.as_mut().unwrap().last = to;
        }
        dirty
    }

    /// Termina el gesto: un paso de deshacer.
    pub fn tiles_end(&mut self) {
        let Some(st) = self.tiles.stroke.take() else { return };
        let same = self.sprite.s.grids.get(&st.image) == st.s_before.grids.get(&st.image);
        if same || (st.created.is_some() && self.sprite.s.grids[&st.image].cells.iter().all(|&r| index(r) == 0)) {
            // Nada cambió, o un cel nuevo que quedó vacío: como si no hubiera pasado.
            self.sprite.s = *st.s_before;
            if st.created.is_some() {
                self.sprite.images.remove(&st.image);
            } else {
                self.sprite.images.insert(st.image, st.before);
            }
            return;
        }
        let mut ops = Vec::new();
        if let Some(img) = st.created {
            ops.push(Op::AddImage { id: st.image, image: img });
        }
        ops.push(Op::Structure { before: st.s_before, after: Box::new(self.sprite.s.clone()) });
        let tiles = diff_tiles(&st.before, &self.sprite.images[&st.image]);
        if !tiles.is_empty() {
            ops.push(Op::Pixels { image: st.image, tiles });
        }
        self.history.push(Entry { label: st.label.into(), ops });
        self.changed();
    }

    /// Deja el gesto en nada.
    pub fn tiles_cancel(&mut self) {
        let Some(st) = self.tiles.stroke.take() else { return };
        self.sprite.s = *st.s_before;
        if st.created.is_some() {
            self.sprite.images.remove(&st.image);
        } else {
            self.sprite.images.insert(st.image, st.before);
        }
    }

    /// Un trazo en una capa de tiles en modo tiles: el lápiz pone el tile de
    /// los ajustes, el borrador el vacío y lo demás no hace nada. `None` si
    /// el trazo es de píxeles.
    pub(crate) fn tiles_route(&mut self, layer: LayerId, frame: FrameIdx, s: &StrokeSettings, x: i32, y: i32) -> Option<Result<Rect, Error>> {
        if s.tile_mode != TileMode::Tiles || layer_tileset(&self.sprite, layer).is_none() {
            return None;
        }
        Some(match s.tool {
            Tool::Pencil => self.tiles_begin(layer, frame, s.tile, x, y, (s.tile_x, s.tile_y)),
            Tool::Eraser => self.tiles_begin(layer, frame, 0, x, y, (s.tile_x, s.tile_y)),
            _ => Ok(Rect::default()),
        })
    }

    pub(crate) fn tiles_stroke_active(&self) -> bool {
        self.tiles.stroke.is_some()
    }

    /// Bote en modo tiles: pone `tile` en las celdas con el mismo tile (y los
    /// mismos volteos) que la de debajo del píxel fino (x, y): las contiguas
    /// o, si no, todas. Devuelve si cambió algo.
    #[allow(clippy::too_many_arguments)]
    pub fn tiles_fill(&mut self, layer: LayerId, frame: FrameIdx, x: i32, y: i32, tile: TileRef, contiguous: bool, wrap: (bool, bool)) -> Result<bool, Error> {
        self.tiles_begin(layer, frame, tile, x, y, wrap)?;
        let Some(start) = self.cell_at(layer, x, y, wrap) else {
            self.tiles_cancel();
            return Ok(false);
        };
        let image = self.tiles.stroke.as_ref().unwrap().image;
        let g = &self.tiles.stroke.as_ref().unwrap().s_before.grids;
        let (cols, rows) = { let g = &self.sprite.s.grids[&image]; (g.cols as i32, g.rows as i32) };
        // La cuadrícula de antes: la de ahora ya tiene puesta la primera celda.
        let old: Vec<TileRef> = g.get(&image).map(|g| g.cells.clone()).unwrap_or_else(|| vec![0; (cols * rows) as usize]);
        let target = old[(start.1 * cols + start.0) as usize];
        let mut hit = vec![false; old.len()];
        if contiguous {
            let mut stack = vec![start];
            while let Some((cx, cy)) = stack.pop() {
                let (cx, cy) = (if wrap.0 { cx.rem_euclid(cols) } else { cx }, if wrap.1 { cy.rem_euclid(rows) } else { cy });
                if cx < 0 || cy < 0 || cx >= cols || cy >= rows {
                    continue;
                }
                let i = (cy * cols + cx) as usize;
                if hit[i] || old[i] != target {
                    continue;
                }
                hit[i] = true;
                stack.extend([(cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)]);
            }
        } else {
            for (i, &r) in old.iter().enumerate() {
                hit[i] = r == target;
            }
        }
        for (i, _) in hit.iter().enumerate().filter(|(_, &h)| h) {
            self.put_tile(layer, (i as i32 % cols, i as i32 / cols));
        }
        self.tiles.stroke.as_mut().unwrap().label = "rellenar tiles";
        let pushed = self.history.pushed;
        self.tiles_end();
        Ok(self.history.pushed != pushed)
    }
}

#[cfg(test)]
mod tests;
