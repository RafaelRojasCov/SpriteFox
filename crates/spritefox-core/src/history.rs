//! Deshacer y rehacer. Los cambios de píxeles guardan solo los mosaicos de
//! 64×64 que cambiaron (antes y después); los de estructura guardan la
//! estructura entera de antes y de después (no lleva píxeles, es pequeña);
//! los que reescriben todo (subdivisión, tamaño) guardan el sprite entero.

use crate::model::{Image, ImageId, Mask, Sprite, Structure};

pub const TILE: u32 = 64;

#[derive(Clone, Debug)]
pub struct Tile {
    pub x: u32,
    pub y: u32,
    pub w: u32,
    pub h: u32,
    pub before: Vec<u8>,
    pub after: Vec<u8>,
}

#[derive(Clone, Debug)]
pub enum Op {
    Pixels { image: ImageId, tiles: Vec<Tile> },
    Structure { before: Box<Structure>, after: Box<Structure> },
    /// Imágenes nuevas creadas por un comando (para que un rehacer las encuentre).
    AddImage { id: ImageId, image: Image },
    Sprite { before: Box<Sprite>, after: Box<Sprite> },
    /// Relación de aspecto de los píxeles: ni estructura ni píxeles.
    PixelRatio { before: (u8, u8), after: (u8, u8) },
    /// Cambio de la selección (va solo o junto a los píxeles que la movieron).
    Selection { before: Option<Mask>, after: Option<Mask> },
}

#[derive(Clone, Debug)]
pub struct Entry {
    pub label: String,
    pub ops: Vec<Op>,
}

impl Entry {
    /// ¿Cambia el dibujo, o solo lo seleccionado?
    fn draws(&self) -> bool {
        self.ops.iter().any(|op| !matches!(op, Op::Selection { .. }))
    }
}

#[derive(Default, Debug)]
pub struct History {
    pub undo: Vec<Entry>,
    pub redo: Vec<Entry>,
    /// Presupuesto aproximado en bytes; se descartan las entradas más antiguas.
    pub budget: usize,
    /// Entradas añadidas desde el principio (no baja al descartar ni al deshacer).
    pub pushed: u64,
    /// El número de cada entrada de `undo` y de `redo`.
    undo_ids: Vec<u64>,
    redo_ids: Vec<u64>,
    /// El último cambio del dibujo entre las entradas descartadas.
    dropped: u64,
}

fn copy_rect(img: &Image, x: u32, y: u32, w: u32, h: u32) -> Vec<u8> {
    let mut out = Vec::with_capacity((w * h * 4) as usize);
    for row in y..y + h {
        let i = ((row * img.width + x) * 4) as usize;
        out.extend_from_slice(&img.data[i..i + (w * 4) as usize]);
    }
    out
}

fn paste_rect(img: &mut Image, x: u32, y: u32, w: u32, h: u32, src: &[u8]) {
    for (r, row) in (y..y + h).enumerate() {
        let i = ((row * img.width + x) * 4) as usize;
        let j = r * (w * 4) as usize;
        img.data[i..i + (w * 4) as usize].copy_from_slice(&src[j..j + (w * 4) as usize]);
    }
}

/// Compara dos versiones de una imagen y devuelve solo los mosaicos distintos.
pub fn diff_tiles(before: &Image, after: &Image) -> Vec<Tile> {
    let mut tiles = Vec::new();
    let (w, h) = (after.width, after.height);
    let mut ty = 0;
    while ty < h {
        let th = TILE.min(h - ty);
        let mut tx = 0;
        while tx < w {
            let tw = TILE.min(w - tx);
            let b = copy_rect(before, tx, ty, tw, th);
            let a = copy_rect(after, tx, ty, tw, th);
            if a != b {
                tiles.push(Tile { x: tx, y: ty, w: tw, h: th, before: b, after: a });
            }
            tx += TILE;
        }
        ty += TILE;
    }
    tiles
}

impl Op {
    fn size(&self) -> usize {
        match self {
            Op::Pixels { tiles, .. } => tiles.iter().map(|t| t.before.len() * 2).sum(),
            Op::Structure { .. } => 4096,
            Op::PixelRatio { .. } => 64,
            Op::AddImage { image, .. } => image.data.len(),
            Op::Sprite { before, after } => {
                before.images.values().map(|i| i.data.len()).sum::<usize>() + after.images.values().map(|i| i.data.len()).sum::<usize>()
            }
            Op::Selection { before, after } => 64 + before.as_ref().map_or(0, Mask::len_bytes) + after.as_ref().map_or(0, Mask::len_bytes),
        }
    }

    pub fn apply(&self, sprite: &mut Sprite, forward: bool) {
        match self {
            Op::Pixels { image, tiles } => {
                if let Some(img) = sprite.images.get_mut(image) {
                    for t in tiles {
                        paste_rect(img, t.x, t.y, t.w, t.h, if forward { &t.after } else { &t.before });
                    }
                }
            }
            Op::Structure { before, after } => {
                sprite.s = if forward { (**after).clone() } else { (**before).clone() };
            }
            Op::AddImage { id, image } => {
                // Las imágenes no se borran al deshacer: un cel que ya no existe
                // simplemente deja de apuntarlas. Rehacer las vuelve a poner.
                sprite.images.entry(*id).or_insert_with(|| image.clone());
            }
            Op::Sprite { before, after } => {
                *sprite = if forward { (**after).clone() } else { (**before).clone() };
            }
            Op::PixelRatio { before, after } => {
                sprite.pixel_ratio = if forward { *after } else { *before };
            }
            Op::Selection { before, after } => {
                sprite.selection = if forward { after.clone() } else { before.clone() };
            }
        }
    }
}

impl History {
    pub fn new() -> Self {
        History { budget: 256 * 1024 * 1024, ..Default::default() }
    }

    pub fn push(&mut self, entry: Entry) {
        if entry.ops.is_empty() {
            return;
        }
        self.redo.clear();
        self.redo_ids.clear();
        self.undo.push(entry);
        self.pushed += 1;
        self.undo_ids.push(self.pushed);
        let mut total: usize = self.undo.iter().flat_map(|e| e.ops.iter()).map(Op::size).sum();
        while total > self.budget && self.undo.len() > 1 {
            let old = self.undo.remove(0);
            let id = self.undo_ids.remove(0);
            if old.draws() {
                self.dropped = id;
            }
            total -= old.ops.iter().map(Op::size).sum::<usize>();
        }
    }

    pub fn undo(&mut self, sprite: &mut Sprite) -> Option<String> {
        let e = self.undo.pop()?;
        for op in e.ops.iter().rev() {
            op.apply(sprite, false);
        }
        let label = e.label.clone();
        self.redo.push(e);
        self.redo_ids.extend(self.undo_ids.pop());
        Some(label)
    }

    pub fn redo(&mut self, sprite: &mut Sprite) -> Option<String> {
        let e = self.redo.pop()?;
        for op in &e.ops {
            op.apply(sprite, true);
        }
        let label = e.label.clone();
        self.undo.push(e);
        self.undo_ids.extend(self.redo_ids.pop());
        Some(label)
    }

    /// Junta en una sola entrada (con `label`) las que se añadieron después de
    /// `since` (un valor de `pushed`), para que un gesto se deshaga de una vez.
    pub fn join_since(&mut self, since: u64, label: &str) {
        let n = self.undo_ids.iter().rev().take_while(|&&id| id > since).count();
        if n < 2 {
            return;
        }
        let at = self.undo.len() - n;
        let ops = self.undo.drain(at..).flat_map(|e| e.ops).collect();
        let id = *self.undo_ids.last().unwrap();
        self.undo_ids.truncate(at);
        self.undo.push(Entry { label: label.into(), ops });
        self.undo_ids.push(id);
    }

    /// El último cambio del dibujo que está hecho (0 si ninguno). Dos veces el
    /// mismo número es el mismo dibujo; lo seleccionado no cuenta.
    pub fn mark(&self) -> u64 {
        self.undo.iter().zip(&self.undo_ids).rev().find(|(e, _)| e.draws()).map_or(self.dropped, |(_, &id)| id)
    }
}
