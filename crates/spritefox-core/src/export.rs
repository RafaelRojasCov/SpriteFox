//! Exportación: PNG de un frame, GIF animado y sprite sheet con su JSON.
//! Todo sale de la misma composición que se ve en el lienzo.

use crate::format::{encode_png, FormatError};
use crate::godot::{sprite_frames, Cell};
use crate::model::{Direction, FrameIdx, Sprite, Tag};
use crate::render;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Clone, Copy, Debug, Deserialize)]
pub struct ExportOpts {
    /// Escala entera, 1..=64.
    pub scale: u32,
    /// true: un píxel de salida por píxel (cada bloque de sub-píxeles toma su color
    /// mayoritario). false: resolución de sub-píxel.
    pub pixel_resolution: bool,
    /// Ensancha o alarga los píxeles según la relación de aspecto del sprite.
    pub apply_ratio: bool,
}

impl ExportOpts {
    /// Píxeles de salida por cada píxel: a lo ancho y a lo alto.
    pub(crate) fn scales(self, sp: &Sprite) -> (u32, u32) {
        let k = self.scale.clamp(1, 64);
        let (rx, ry) = if self.apply_ratio { sp.pixel_ratio } else { (1, 1) };
        (k * rx as u32, k * ry as u32)
    }
}

/// Frame compuesto, ya reducido y escalado: (rgba, ancho, alto).
pub fn frame_rgba(sp: &Sprite, frame: FrameIdx, o: ExportOpts) -> (Vec<u8>, u32, u32) {
    let mut buf = Vec::new();
    render::composite(sp, frame, &mut buf);
    let (data, w, h) = if o.pixel_resolution {
        render::to_pixel_resolution(&buf, sp.width, sp.height, sp.subdivision as u32)
    } else {
        (buf, sp.width, sp.height)
    };
    let k = o.scales(sp);
    (render::scale_nearest(&data, w, h, k), w * k.0, h * k.1)
}

/// Ancho y alto de `frame_rgba`.
fn out_size(sp: &Sprite, o: ExportOpts) -> (u32, u32) {
    let sub = if o.pixel_resolution { sp.subdivision as u32 } else { 1 };
    let k = o.scales(sp);
    (sp.width / sub * k.0, sp.height / sub * k.1)
}

pub fn png(sp: &Sprite, frame: FrameIdx, o: ExportOpts) -> Result<Vec<u8>, FormatError> {
    let (d, w, h) = frame_rgba(sp, frame, o);
    encode_png(&d, w, h)
}

/// Orden de reproducción de un tramo según la dirección.
pub fn play_order(from: FrameIdx, to: FrameIdx, dir: Direction) -> Vec<FrameIdx> {
    let fwd: Vec<FrameIdx> = (from..=to).collect();
    let rev: Vec<FrameIdx> = fwd.iter().rev().copied().collect();
    match dir {
        Direction::Forward => fwd,
        Direction::Reverse => rev,
        Direction::PingPong => {
            let mut v = fwd.clone();
            if rev.len() > 2 {
                v.extend(&rev[1..rev.len() - 1]);
            }
            v
        }
        Direction::PingPongReverse => {
            let mut v = rev.clone();
            if fwd.len() > 2 {
                v.extend(&fwd[1..fwd.len() - 1]);
            }
            v
        }
    }
}

fn resized() -> FormatError {
    FormatError("El sprite ha cambiado mientras se exportaba.".into())
}

fn no_frames() -> FormatError {
    FormatError("No hay ningún frame que exportar.".into())
}

/// En un GIF, un píxel se ve desde este alfa; por debajo queda transparente.
pub const GIF_ALPHA: u8 = 128;

/// GIF animado en bucle infinito, frame a frame. Con 256 colores o menos los
/// conserva exactos; si hay más, cuantiza (NeuQuant).
pub struct GifWriter {
    enc: gif::Encoder<Vec<u8>>,
    size: (u32, u32),
    opts: ExportOpts,
    empty: bool,
}

impl GifWriter {
    pub fn new(sp: &Sprite, opts: ExportOpts) -> Result<Self, FormatError> {
        let fail = |e| FormatError(format!("No se pudo crear el GIF: {e}"));
        let size = out_size(sp, opts);
        if size.0 > u16::MAX as u32 || size.1 > u16::MAX as u32 {
            return Err(FormatError("Es demasiado grande para un GIF: baja la escala.".into()));
        }
        let mut enc = gif::Encoder::new(Vec::new(), size.0 as u16, size.1 as u16, &[]).map_err(fail)?;
        enc.set_repeat(gif::Repeat::Infinite).map_err(|e| FormatError(format!("No se pudo crear el GIF: {e}")))?;
        Ok(GifWriter { enc, size, opts, empty: true })
    }

    pub fn add(&mut self, sp: &Sprite, f: FrameIdx) -> Result<(), FormatError> {
        if out_size(sp, self.opts) != self.size {
            return Err(resized());
        }
        let (mut d, w, h) = frame_rgba(sp, f, self.opts);
        for p in d.chunks_exact_mut(4) {
            p[3] = if p[3] < GIF_ALPHA { 0 } else { 255 };
        }
        let mut fr = gif::Frame::from_rgba_speed(w as u16, h as u16, &mut d, 10);
        let ms = sp.s.frames.get(f as usize).map_or(100, |x| x.duration_ms) as u32;
        fr.delay = (ms.div_ceil(10)).max(2) as u16;
        fr.dispose = gif::DisposalMethod::Background;
        self.empty = false;
        self.enc.write_frame(&fr).map_err(|e| FormatError(format!("No se pudo escribir el GIF: {e}")))
    }

    pub fn finish(self) -> Result<Vec<u8>, FormatError> {
        if self.empty {
            return Err(no_frames());
        }
        self.enc.into_inner().map_err(|e| FormatError(format!("No se pudo terminar el GIF: {e}")))
    }
}

pub fn gif(sp: &Sprite, frames: &[FrameIdx], o: ExportOpts) -> Result<Vec<u8>, FormatError> {
    let mut w = GifWriter::new(sp, o)?;
    for &f in frames {
        w.add(sp, f)?;
    }
    w.finish()
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SheetLayout {
    Horizontal,
    Vertical,
    Grid,
}

#[derive(Serialize)]
pub struct SheetFrame {
    pub frame: FrameIdx,
    pub x: u32,
    pub y: u32,
    pub w: u32,
    pub h: u32,
    pub duration_ms: u16,
}

#[derive(Serialize)]
pub struct SheetTag {
    pub name: String,
    pub from: FrameIdx,
    pub to: FrameIdx,
    pub direction: Direction,
}

/// JSON propio del sprite sheet (documentado en docs/sprite-sheet.md).
#[derive(Serialize)]
pub struct SheetJson {
    pub format: &'static str,
    pub image: String,
    pub size: (u32, u32),
    pub frames: Vec<SheetFrame>,
    pub tags: Vec<SheetTag>,
}

/// Píxeles que puede tener una hoja (con potencia de dos, hasta cuatro veces más).
const MAX_SHEET: u64 = 1 << 26;

/// Sprite sheet, frame a frame. `padding` en píxeles de salida entre frames.
/// Con `pow2`, el ancho y el alto de la hoja suben a la potencia de dos
/// siguiente (lo que sobra queda transparente, abajo y a la derecha).
pub struct SheetWriter {
    opts: ExportOpts,
    cols: u32,
    padding: u32,
    /// Tamaño de cada frame y de la hoja.
    frame: (u32, u32),
    size: (u32, u32),
    out: Vec<u8>,
    frames: Vec<SheetFrame>,
    /// Los mismos, con el número que tienen en el sprite.
    cells: Vec<Cell>,
    skipped: BTreeSet<FrameIdx>,
}

impl SheetWriter {
    /// Hoja para `count` frames.
    pub fn new(sp: &Sprite, count: u32, layout: SheetLayout, padding: u32, pow2: bool, opts: ExportOpts) -> Result<Self, FormatError> {
        let n = count.max(1);
        let (cols, rows) = match layout {
            SheetLayout::Horizontal => (n, 1),
            SheetLayout::Vertical => (1, n),
            SheetLayout::Grid => {
                let c = (n as f64).sqrt().ceil() as u32;
                (c, n.div_ceil(c))
            }
        };
        let (fw, fh) = out_size(sp, opts);
        let side = |n: u32, len: u32| n as u64 * len as u64 + padding as u64 * (n as u64 - 1);
        let (sw, sh) = (side(cols, fw), side(rows, fh));
        if sw.saturating_mul(sh) > MAX_SHEET {
            return Err(FormatError("La hoja es demasiado grande: baja la escala o elige menos frames.".into()));
        }
        let (mut sw, mut sh) = (sw as u32, sh as u32);
        if pow2 {
            (sw, sh) = (sw.next_power_of_two(), sh.next_power_of_two());
        }
        Ok(SheetWriter { opts, cols, padding, frame: (fw, fh), size: (sw, sh), out: vec![0u8; sw as usize * sh as usize * 4], frames: Vec::new(), cells: Vec::new(), skipped: BTreeSet::new() })
    }

    /// Frames que se dejan fuera. El JSON sale como si el sprite no los tuviera:
    /// los demás se numeran seguidos, cada etiqueta cubre los que le quedan y la
    /// que se queda sin ninguno no sale.
    pub fn skip(&mut self, frames: &[FrameIdx]) {
        self.skipped.extend(frames);
    }

    /// Número de un frame sin contar los saltados. El de uno saltado es el del siguiente que queda.
    fn number(&self, f: FrameIdx) -> FrameIdx {
        f - self.skipped.range(..f).count() as u32
    }

    fn tag(&self, t: &Tag) -> Option<SheetTag> {
        // Uno más allá del último, para que `to` sea el último que queda.
        let (from, end) = (self.number(t.from), self.number(t.to + 1));
        (from < end).then(|| SheetTag { name: t.name.clone(), from, to: end - 1, direction: t.direction })
    }

    pub fn add(&mut self, sp: &Sprite, f: FrameIdx) -> Result<(), FormatError> {
        let (fw, fh) = self.frame;
        let Some(info) = sp.s.frames.get(f as usize).filter(|_| out_size(sp, self.opts) == (fw, fh)) else {
            return Err(resized());
        };
        let (d, _, _) = frame_rgba(sp, f, self.opts);
        let i = self.frames.len() as u32;
        let (ox, oy) = (i % self.cols * (fw + self.padding), i / self.cols * (fh + self.padding));
        for y in 0..fh {
            let s = ((y * fw) * 4) as usize;
            let t = (((oy + y) * self.size.0 + ox) * 4) as usize;
            self.out[t..t + (fw * 4) as usize].copy_from_slice(&d[s..s + (fw * 4) as usize]);
        }
        self.cells.push(Cell { frame: f, x: ox, y: oy, w: fw, h: fh });
        self.frames.push(SheetFrame { frame: self.number(f), x: ox, y: oy, w: fw, h: fh, duration_ms: info.duration_ms });
        Ok(())
    }

    /// El recurso de Godot que usa esta hoja (ver `godot`).
    pub fn godot(&self, sp: &Sprite, image_name: &str, old: Option<&str>) -> String {
        sprite_frames(sp, &self.cells, image_name, old)
    }

    /// (png, json).
    pub fn finish(self, sp: &Sprite, image_name: &str) -> Result<(Vec<u8>, String), FormatError> {
        if self.frames.is_empty() {
            return Err(no_frames());
        }
        let tags = sp.s.tags.iter().filter_map(|t| self.tag(t)).collect();
        let json = SheetJson {
            format: "spritefox-sheet/1",
            image: image_name.into(),
            size: self.size,
            frames: self.frames,
            tags,
        };
        Ok((encode_png(&self.out, self.size.0, self.size.1)?, serde_json::to_string_pretty(&json).unwrap()))
    }
}

pub fn sheet(sp: &Sprite, frames: &[FrameIdx], layout: SheetLayout, padding: u32, pow2: bool, o: ExportOpts, image_name: &str) -> Result<(Vec<u8>, String), FormatError> {
    let mut w = SheetWriter::new(sp, frames.len() as u32, layout, padding, pow2, o)?;
    for &f in frames {
        w.add(sp, f)?;
    }
    w.finish(sp, image_name)
}
