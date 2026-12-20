//! Selección: crear y combinar máscaras, levantar el contenido para moverlo,
//! escalarlo o girarlo (contenido flotante), y cortar, copiar, pegar y borrar.
//!
//! Mientras algo flota, la imagen del cel ya muestra el resultado y la
//! selección sigue al contenido; nada entra en el historial hasta soltarlo
//! (`float_drop`), y entonces entra como un solo paso.

use crate::document::{flood, wrap, Document, Error, FillOpts, Rect};
use crate::history::{diff_tiles, Entry, Op};
use crate::model::{FrameIdx, Image, ImageId, Layer, LayerId, Mask, Rgba, SelectMode, Structure, TRANSPARENT};
use crate::rotate_hq::{self as hq, Cleanup, Method};
use crate::rotsprite::{self, enlarge, Big};
use serde::{Deserialize, Serialize};
use std::cell::OnceCell;

/// Caja de destino del contenido flotante, en píxeles finos, antes de girar.
/// El giro es en grados, en sentido horario, alrededor de (px, py).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Transform {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    pub angle: f32,
    pub px: f32,
    pub py: f32,
    pub flip_x: bool,
    pub flip_y: bool,
    /// Al girar, suavizar los bordes (`rotsprite`) en vez de tomar el píxel más cercano.
    #[serde(default)]
    pub rotsprite: bool,
    /// Otro método de `rotate_hq` para el giro: la cizalla o el color dominante.
    #[serde(default)]
    pub hq: Option<Method>,
}

/// Lo levantado (o pegado) en un cel.
struct Part {
    layer: LayerId,
    image: ImageId,
    /// La imagen vacía, si el cel se creó para esto.
    created: Option<Image>,
    /// El cel antes de levantar nada.
    before: Image,
    /// El cel sin lo levantado (igual que `before` si se copia).
    base: Image,
    /// Lo levantado, del tamaño de la selección.
    src: Image,
    /// Es un mapa de normales: al transformarlo, sus vectores se transforman con él.
    map: bool,
    /// `src` ampliada, la primera vez que hace falta para girar.
    big: OnceCell<Option<Big>>,
}

/// Contenido flotante: un trozo por cada capa, con la misma transformación.
pub(crate) struct Floating {
    parts: Vec<Part>,
    /// La estructura de antes, si hubo que crear cels o capas.
    s_before: Option<Box<Structure>>,
    src_mask: Mask,
    /// Cels de otros frames que cambian igual, al soltar.
    rest: Vec<(LayerId, FrameIdx)>,
    copy: bool,
    sel_before: Option<Mask>,
    pub(crate) t: Transform,
    label: &'static str,
    rev_before: u64,
    /// Rectángulo que ocupó el último dibujo, para restaurarlo desde `base`.
    last: Rect,
}

impl Transform {
    pub(crate) fn at(x: i32, y: i32, w: i32, h: i32) -> Transform {
        Transform { x, y, w, h, angle: 0.0, px: x as f32 + w as f32 / 2.0, py: y as f32 + h as f32 / 2.0, flip_x: false, flip_y: false, rotsprite: false, hq: None }
    }

    /// Los giros de 90° son exactos: no hay nada que suavizar.
    fn smooths(&self) -> bool {
        self.rotsprite && !self.exact() || self.votes()
    }

    fn exact(&self) -> bool {
        let a = self.angle.rem_euclid(90.0);
        !(a > 1e-4 && a < 90.0 - 1e-4)
    }

    /// Cada píxel toma el color de más área de la imagen ampliada.
    fn votes(&self) -> bool {
        self.hq == Some(Method::Dominant) && !self.exact()
    }

    /// Se gira la imagen entera con `rotate_hq` (cizalla o líneas limpias).
    fn windowed(&self) -> Option<Method> {
        self.hq.filter(|m| matches!(m, Method::Shear | Method::Edges) && !self.exact())
    }
}

/// Seno y coseno exactos en los múltiplos de 90°.
fn sin_cos(deg: f32) -> (f32, f32) {
    let a = deg.rem_euclid(360.0);
    for (q, sc) in [(0.0, (0.0, 1.0)), (90.0, (1.0, 0.0)), (180.0, (0.0, -1.0)), (270.0, (-1.0, 0.0)), (360.0, (0.0, 1.0))] {
        if (a - q).abs() < 1e-4 {
            return sc;
        }
    }
    a.to_radians().sin_cos()
}

/// El vector de un píxel de un mapa tras voltear y girar con `t` (el giro es
/// horario en pantalla, donde Y baja; en el mapa, Y sube).
pub(crate) fn turn_vector(p: Rgba, t: &Transform) -> Rgba {
    // Voltear y girar de 90° en 90° son operaciones exactas sobre los bytes.
    let [mut r, mut g, z, a] = p;
    if t.flip_x {
        r = 255 - r;
    }
    if t.flip_y {
        g = 255 - g;
    }
    let q = t.angle.rem_euclid(360.0) / 90.0;
    if (q - q.round()).abs() < 1e-4 {
        let (r, g) = match q.round() as u32 % 4 {
            1 => (g, 255 - r),
            2 => (255 - r, 255 - g),
            3 => (255 - g, r),
            _ => (r, g),
        };
        return [r, g, z, a];
    }
    let Some([x, y, z]) = crate::lighting::decode([r, g, z, a]) else { return p };
    let (s, c) = sin_cos(t.angle);
    let mut out = crate::lighting::encode([c * x + s * y, c * y - s * x, z]);
    out[3] = a;
    out
}

/// Deja el mapa de normales con normal justo donde `base` es opaco (en `rect`, o
/// en todo): donde falta, la normal opaca más cercana; donde sobra, nada. Sin
/// ninguna normal, la que mira de frente.
pub(crate) fn fit_normals(map: &mut Image, base: &Image, rect: Option<Rect>) {
    let src = map.clone();
    let r = rect.unwrap_or(Rect { x: 0, y: 0, w: map.width as i32, h: map.height as i32 });
    let opaque = |img: &Image, x: i32, y: i32| img.get(x, y).filter(|p| p[3] != 0);
    for y in r.y.max(0)..(r.y + r.h).min(map.height as i32) {
        for x in r.x.max(0)..(r.x + r.w).min(map.width as i32) {
            let want = opaque(base, x, y).is_some();
            match (want, opaque(&src, x, y)) {
                (false, Some(_)) => map.set(x, y, TRANSPARENT),
                (true, None) => {
                    let near = (1..=src.width.max(src.height) as i32).find_map(|d| {
                        let ring = (-d..=d).flat_map(move |i| [(i, -d), (i, d), (-d, i), (d, i)]);
                        ring.filter_map(|(dx, dy)| opaque(&src, x + dx, y + dy).map(|p| (dx * dx + dy * dy, p))).min_by_key(|e| e.0).map(|e| e.1)
                    });
                    map.set(x, y, near.unwrap_or([128, 128, 255, 255]));
                }
                _ => {}
            }
        }
    }
}

/// Dibuja `src` transformado sobre `img` (vecino más próximo; lo transparente
/// no tapa) y devuelve el rectángulo tocado y la máscara resultante. Con `big`,
/// los colores salen de la imagen ampliada.
fn paint_transformed(img: &mut Image, src: &Image, big: Option<&Big>, src_mask: &Mask, t: &Transform, map: bool) -> (Rect, Option<Mask>) {
    // El mapa de normales no pasa por ahí: hay que girar también sus vectores.
    if let (Some(m), true, false) = (t.windowed(), (t.w as i64 * t.h as i64) <= 1 << 22, map) {
        return paint_sheared(img, src, t, m);
    }
    let (s, c) = sin_cos(t.angle);
    let rot = |x: f32, y: f32| {
        let (dx, dy) = (x - t.px, y - t.py);
        (t.px + dx * c - dy * s, t.py + dx * s + dy * c)
    };
    let (x0, y0, x1, y1) = (t.x as f32, t.y as f32, (t.x + t.w) as f32, (t.y + t.h) as f32);
    let pts = [rot(x0, y0), rot(x1, y0), rot(x0, y1), rot(x1, y1)];
    let fx0 = pts.iter().map(|p| p.0).fold(f32::MAX, f32::min).floor().max(0.0) as i32;
    let fy0 = pts.iter().map(|p| p.1).fold(f32::MAX, f32::min).floor().max(0.0) as i32;
    let fx1 = (pts.iter().map(|p| p.0).fold(f32::MIN, f32::max).ceil() as i32).min(img.width as i32);
    let fy1 = (pts.iter().map(|p| p.1).fold(f32::MIN, f32::max).ceil() as i32).min(img.height as i32);
    if fx0 >= fx1 || fy0 >= fy1 {
        return (Rect::default(), None);
    }
    let (bw, bh) = ((fx1 - fx0) as u32, (fy1 - fy0) as u32);
    let (sw, sh) = (src.width as i32, src.height as i32);
    let mut hits = vec![false; (bw * bh) as usize];
    for y in fy0..fy1 {
        for x in fx0..fx1 {
            // Centro del píxel de destino, llevado al espacio de la caja sin girar.
            let (dx, dy) = (x as f32 + 0.5 - t.px, y as f32 + 0.5 - t.py);
            let (ux, uy) = (t.px + dx * c + dy * s, t.py - dx * s + dy * c);
            let u = (ux - t.x as f32) / t.w as f32;
            let v = (uy - t.y as f32) / t.h as f32;
            if !(0.0..1.0).contains(&u) || !(0.0..1.0).contains(&v) {
                continue;
            }
            let mut sx = ((u * sw as f32) as i32).min(sw - 1);
            let mut sy = ((v * sh as f32) as i32).min(sh - 1);
            if t.flip_x {
                sx = sw - 1 - sx;
            }
            if t.flip_y {
                sy = sh - 1 - sy;
            }
            let p = match big {
                Some(b) if t.votes() => vote(b, x, y, t, (s, c)),
                Some(b) => {
                    let at = |u: f32, n: u32, flip: bool| {
                        let i = ((u * n as f32) as u32).min(n - 1);
                        if flip { n - 1 - i } else { i }
                    };
                    b.get(at(u, b.w, t.flip_x), at(v, b.h, t.flip_y))
                }
                None => src.get(sx, sy).unwrap_or(TRANSPARENT),
            };
            // Lo suavizado puede salirse un poco de la selección: cuenta como dentro.
            if !src_mask.contains(src_mask.x + sx, src_mask.y + sy) && (big.is_none() || p[3] == 0) {
                continue;
            }
            hits[((y - fy0) as u32 * bw + (x - fx0) as u32) as usize] = true;
            if p[3] > 0 {
                img.set(x, y, if map { turn_vector(p, t) } else { p });
            }
        }
    }
    let mask = Mask::from_fn(fx0, fy0, bw, bh, |x, y| hits[((y - fy0) as u32 * bw + (x - fx0) as u32) as usize]);
    (Rect { x: fx0, y: fy0, w: bw as i32, h: bh as i32 }, mask.normalized(img.width, img.height))
}

/// El color con más área dentro del píxel (x, y) de destino, de la imagen
/// ampliada (4×4 muestras); nunca mezcla.
fn vote(b: &Big, x: i32, y: i32, t: &Transform, (s, c): (f32, f32)) -> [u8; 4] {
    let mut votes: Vec<([u8; 4], u32)> = Vec::new();
    let mut opaque = 0;
    for j in 0..4 {
        for i in 0..4 {
            let (dx, dy) = (x as f32 + (i as f32 + 0.5) / 4.0 - t.px, y as f32 + (j as f32 + 0.5) / 4.0 - t.py);
            let (ux, uy) = (t.px + dx * c + dy * s, t.py - dx * s + dy * c);
            let (u, v) = ((ux - t.x as f32) / t.w as f32, (uy - t.y as f32) / t.h as f32);
            if !(0.0..1.0).contains(&u) || !(0.0..1.0).contains(&v) {
                continue;
            }
            let at = |u: f32, n: u32, flip: bool| {
                let i = ((u * n as f32) as u32).min(n - 1);
                if flip { n - 1 - i } else { i }
            };
            let p = b.get(at(u, b.w, t.flip_x), at(v, b.h, t.flip_y));
            if p[3] == 0 {
                continue;
            }
            opaque += 1;
            match votes.iter_mut().find(|e| e.0 == p) {
                Some(e) => e.1 += 1,
                None => votes.push((p, 1)),
            }
        }
    }
    if opaque < 9 {
        return [0; 4];
    }
    let best = votes.iter().map(|e| e.1).max().unwrap_or(0);
    votes.iter().find(|e| e.1 == best).map_or([0; 4], |e| e.0)
}

/// Gira con la cizalla o con líneas limpias: primero se lleva `src` al tamaño y volteo de la caja,
/// y se gira esa imagen entera, sin mezclar ni perder píxeles.
fn paint_sheared(img: &mut Image, src: &Image, t: &Transform, method: Method) -> (Rect, Option<Mask>) {
    let (sw, sh) = (src.width as i64, src.height as i64);
    let boxed = Image::from_fn_rgba(t.w as u32, t.h as u32, |x, y| {
        let mut sx = ((x as i64 * sw) / t.w as i64).min(sw - 1) as i32;
        let mut sy = ((y as i64 * sh) / t.h as i64).min(sh - 1) as i32;
        if t.flip_x {
            sx = sw as i32 - 1 - sx;
        }
        if t.flip_y {
            sy = sh as i32 - 1 - sy;
        }
        src.get(sx, sy).unwrap_or(TRANSPARENT)
    });
    let far = [(t.x, t.y), (t.x + t.w, t.y), (t.x, t.y + t.h), (t.x + t.w, t.y + t.h)]
        .iter()
        .map(|&(x, y)| ((x as f32 - t.px).powi(2) + (y as f32 - t.py).powi(2)).sqrt())
        .fold(0.0, f32::max);
    let r = far.ceil() as i32 + 1;
    let (ox, oy) = (t.px.floor() as i32 - r, t.py.floor() as i32 - r);
    let side = (2 * r + 1) as u32;
    if (side as u64).pow(2) > 1 << 24 {
        return (Rect::default(), None);
    }
    let pivot = (t.px - ox as f32, t.py - oy as f32);
    let mut win = Image::new(side, side);
    let mut area = Image::new(side, side);
    for y in 0..t.h {
        for x in 0..t.w {
            let at = (t.x - ox + x, t.y - oy + y);
            win.set(at.0, at.1, boxed.get(x, y).unwrap());
            area.set(at.0, at.1, [0, 0, 0, 255]);
        }
    }
    let turned = hq::rotate(&win, t.angle, pivot, method, Cleanup::default());
    let covered = hq::rotate(&area, t.angle, pivot, Method::Nearest, Cleanup::default());
    let (fx0, fy0) = (ox.max(0), oy.max(0));
    let (fx1, fy1) = ((ox + side as i32).min(img.width as i32), (oy + side as i32).min(img.height as i32));
    if fx0 >= fx1 || fy0 >= fy1 {
        return (Rect::default(), None);
    }
    let (bw, bh) = ((fx1 - fx0) as u32, (fy1 - fy0) as u32);
    for y in fy0..fy1 {
        for x in fx0..fx1 {
            let p = turned.get(x - ox, y - oy).unwrap();
            if p[3] > 0 {
                img.set(x, y, p);
            }
        }
    }
    let mask = Mask::from_fn(fx0, fy0, bw, bh, |x, y| covered.get(x - ox, y - oy).is_some_and(|p| p[3] != 0));
    (Rect { x: fx0, y: fy0, w: bw as i32, h: bh as i32 }, mask.normalized(img.width, img.height))
}

/// Lo seleccionado de un cel y el cel sin ello (entero si es una copia).
fn lift(cel: &Image, sel: &Mask, copy: bool) -> (Image, Image) {
    let src = Image::from_fn_rgba(sel.w, sel.h, |lx, ly| {
        let (x, y) = (sel.x + lx, sel.y + ly);
        if sel.contains(x, y) { cel.get(x, y).unwrap_or(TRANSPARENT) } else { TRANSPARENT }
    });
    let mut base = cel.clone();
    if !copy {
        for y in sel.y..sel.y + sel.h as i32 {
            for x in sel.x..sel.x + sel.w as i32 {
                if sel.contains(x, y) {
                    base.set(x, y, TRANSPARENT);
                }
            }
        }
    }
    (src, base)
}

fn restore(img: &mut Image, base: &Image, r: Rect) {
    for y in r.y.max(0)..(r.y + r.h).min(img.height as i32) {
        for x in r.x.max(0)..(r.x + r.w).min(img.width as i32) {
            img.set(x, y, base.get(x, y).unwrap());
        }
    }
}

/// Vecino más próximo, para pegar entre sprites con distinta subdivisión.
pub(crate) fn rescale(img: &Image, w: u32, h: u32) -> Image {
    let mut out = Image::new(w, h);
    for y in 0..h {
        for x in 0..w {
            let c = img.get((x * img.width / w) as i32, (y * img.height / h) as i32).unwrap();
            out.set(x as i32, y as i32, c);
        }
    }
    out
}

impl Document {
    pub fn selection(&self) -> Option<&Mask> {
        self.sprite.selection.as_ref()
    }

    /// Cambia la selección con deshacer. Devuelve false si no cambió nada.
    fn set_selection(&mut self, new: Option<Mask>, label: &str) -> bool {
        self.float_drop();
        if new == self.sprite.selection {
            return false;
        }
        let clean = !self.is_dirty();
        let before = std::mem::replace(&mut self.sprite.selection, new.clone());
        if before.is_some() {
            self.last_selection = before.clone();
        }
        self.history.push(Entry { label: label.into(), ops: vec![Op::Selection { before, after: new }] });
        self.changed();
        // Lo seleccionado no va en el archivo: no hay nada nuevo que guardar.
        if clean {
            self.still_saved();
        }
        true
    }

    fn canvas_mask(&self) -> Mask {
        Mask::rect(0, 0, self.sprite.width, self.sprite.height)
    }

    /// Selección rectangular en píxeles finos. Un rectángulo vacío en modo
    /// reemplazar quita la selección (un clic fuera deselecciona).
    pub fn select_rect(&mut self, x: i32, y: i32, w: i32, h: i32, mode: SelectMode) -> bool {
        let (cw, ch) = (self.sprite.width, self.sprite.height);
        let new = if w <= 0 || h <= 0 {
            match mode {
                SelectMode::Replace => None,
                _ => return false,
            }
        } else {
            let r = Mask::rect(x, y, w as u32, h as u32);
            Mask::combine(self.sprite.selection.as_ref(), &r, mode).and_then(|m| m.normalized(cw, ch))
        };
        self.set_selection(new, "seleccionar")
    }

    pub fn select_all(&mut self) -> bool {
        let m = self.canvas_mask();
        self.set_selection(Some(m), "seleccionar todo")
    }

    pub fn deselect(&mut self) -> bool {
        self.set_selection(None, "deseleccionar")
    }

    pub fn reselect(&mut self) -> bool {
        let Some(m) = self.last_selection.clone() else { return false };
        let m = m.normalized(self.sprite.width, self.sprite.height);
        self.set_selection(m, "volver a seleccionar")
    }

    /// Invierte la selección. Sin selección, selecciona todo.
    pub fn invert_selection(&mut self) -> bool {
        let (cw, ch) = (self.sprite.width, self.sprite.height);
        let new = match &self.sprite.selection {
            None => Some(self.canvas_mask()),
            Some(cur) => Mask::from_fn(0, 0, cw, ch, |x, y| !cur.contains(x, y)).normalized(cw, ch),
        };
        self.set_selection(new, "invertir selección")
    }

    /// Selecciona los píxeles no transparentes del cel (layer, frame).
    pub fn select_layer(&mut self, layer: LayerId, frame: FrameIdx, mode: SelectMode) -> bool {
        let (cw, ch) = (self.sprite.width, self.sprite.height);
        let Some((img, c)) = self.sprite.s.cels.get(&(layer, frame)).and_then(|c| self.sprite.images.get(&c.image).map(|i| (i, *c))) else {
            return if mode == SelectMode::Replace { self.deselect() } else { false };
        };
        let m = Mask::from_fn(0, 0, cw, ch, |x, y| img.get(x - c.x, y - c.y).is_some_and(|p| p[3] > 0));
        let new = m.normalized(cw, ch).and_then(|m| Mask::combine(self.sprite.selection.as_ref(), &m, mode)).and_then(|m| m.normalized(cw, ch));
        self.set_selection(new, "seleccionar píxeles de la capa")
    }

    /// Lazo: lo que encierra el dibujo a mano alzada, con su borde. Los puntos
    /// van en píxeles finos; `subpixel` selecciona sub-píxeles sueltos.
    pub fn select_lasso(&mut self, points: &[(i32, i32)], subpixel: bool, mode: SelectMode) -> bool {
        let n = if subpixel { 1 } else { self.sprite.subdivision as i32 };
        if points.is_empty() {
            return false;
        }
        let pts: Vec<(i32, i32)> = points.iter().map(|p| (p.0.div_euclid(n), p.1.div_euclid(n))).collect();
        let (cw, ch) = (self.sprite.width, self.sprite.height);
        let (uw, uh) = (cw as i32 / n, ch as i32 / n);
        let mut hit = vec![false; (uw * uh) as usize];
        for (x, y) in crate::polygon::units(&pts, true, (0, 0, uw, uh)) {
            hit[(y * uw + x) as usize] = true;
        }
        let m = Mask::from_fn(0, 0, cw, ch, |x, y| {
            let (ux, uy) = (x / n, y / n);
            ux < uw && uy < uh && hit[(uy * uw + ux) as usize]
        });
        self.select_mask(m, mode, "lazo")
    }

    /// Varita: los píxeles del color que hay en (x, y), con las opciones del
    /// bote. Mira el cel de la capa o, con `all_layers`, lo que se ve.
    pub fn select_color(&mut self, layer: LayerId, frame: FrameIdx, x: i32, y: i32, o: FillOpts, mode: SelectMode) -> bool {
        self.float_drop();
        let (cw, ch) = (self.sprite.width, self.sprite.height);
        let group = self.sprite.s.layers.iter().any(|l| l.id == layer && !l.kind.has_pixels());
        let src = if o.all_layers || group {
            let mut data = Vec::new();
            self.render(frame, &mut data);
            Image { width: cw, height: ch, data }
        } else {
            let mut img = Image::new(cw, ch);
            if let Some(c) = self.sprite.s.cels.get(&(layer, frame)) {
                let cel = &self.sprite.images[&c.image];
                for yy in 0..ch as i32 {
                    for xx in 0..cw as i32 {
                        if let Some(p) = cel.get(xx - c.x, yy - c.y) {
                            img.set(xx, yy, p);
                        }
                    }
                }
            }
            img
        };
        let (x, y) = wrap((x, y), (o.tile_x, o.tile_y), cw as i32, ch as i32);
        let Some(target) = src.get(x, y) else { return false };
        let cell = self.fill_cell(x, y, o);
        let hit = flood(&src, (x, y), target, o, |px, py| cell.is_none_or(|c| c.contains(px, py)));
        let m = Mask::from_fn(0, 0, cw, ch, |px, py| hit[(py as u32 * cw + px as u32) as usize]);
        self.select_mask(m, mode, "varita mágica")
    }

    pub(crate) fn select_mask(&mut self, m: Mask, mode: SelectMode, label: &str) -> bool {
        let (cw, ch) = (self.sprite.width, self.sprite.height);
        let new = m.normalized(cw, ch).map_or_else(
            // Fuera del lienzo no hay nada que elegir.
            || if matches!(mode, SelectMode::Replace | SelectMode::Intersect) { None } else { self.sprite.selection.clone() },
            |m| Mask::combine(self.sprite.selection.as_ref(), &m, mode).and_then(|m| m.normalized(cw, ch)),
        );
        self.set_selection(new, label)
    }

    /* ───────────── Contenido flotante ───────────── */

    pub fn floating(&self) -> Option<Transform> {
        self.floating.as_ref().map(|f| f.t)
    }

    /// De las capas elegidas, aquellas en las que se puede dibujar, de abajo
    /// arriba. Un grupo vale por las capas que contiene. Si ninguna sirve,
    /// el error dice por qué.
    pub(crate) fn editable(&self, layers: &[LayerId]) -> Result<Vec<LayerId>, Error> {
        let chosen = |l: &Layer| {
            let mut cur = Some(l);
            while let Some(x) = cur {
                if layers.contains(&x.id) {
                    return true;
                }
                cur = x.parent.and_then(|p| self.sprite.layer(p));
            }
            false
        };
        let out: Vec<LayerId> =
            self.sprite.s.layers.iter().filter(|l| l.kind.has_pixels() && chosen(l) && self.drawable(l.id).is_ok()).map(|l| l.id).collect();
        if out.is_empty() {
            self.drawable(*layers.first().unwrap_or(&LayerId::MAX))?;
        }
        Ok(out)
    }

    /// Abre los cels de `layers` para dibujar en ellos, creando los que falten.
    /// Devuelve la imagen de cada uno, con la vacía de los creados.
    pub(crate) fn open_cels(&mut self, layers: &[LayerId], frame: FrameIdx) -> Vec<(ImageId, Option<Image>)> {
        self.window_close();
        for &l in layers {
            self.window_push(l, frame);
        }
        layers
            .iter()
            .map(|&l| {
                let (id, created) = self.ensure_cel(l, frame);
                (id, created.map(|(_, img)| img))
            })
            .collect()
    }

    /// Los cels de esas capas entre los frames `span` (ambos incluidos), los de
    /// `frame` primero. De los vinculados, que comparten dibujo, solo uno.
    pub(crate) fn cels_in(&self, layers: &[LayerId], frame: FrameIdx, span: (FrameIdx, FrameIdx)) -> Vec<(LayerId, FrameIdx)> {
        let last = (self.sprite.s.frames.len() as FrameIdx).saturating_sub(1);
        let mut seen = std::collections::HashSet::new();
        std::iter::once(frame)
            .chain((span.0..=span.1.min(last)).filter(|&f| f != frame))
            .flat_map(|f| layers.iter().map(move |&l| (l, f)))
            .filter(|at| self.sprite.s.cels.get(at).is_some_and(|c| seen.insert(c.image)))
            .collect()
    }

    /// Abre esos cels para cambiarlos. Devuelve sus imágenes.
    pub(crate) fn open_existing(&mut self, cels: &[(LayerId, FrameIdx)]) -> Vec<ImageId> {
        self.window_close();
        for &(l, f) in cels {
            self.window_push(l, f);
        }
        cels.iter().map(|at| self.sprite.s.cels[at].image).collect()
    }

    /// Levanta lo seleccionado de los cels de `layers` para transformarlo. Con
    /// `copy`, el original se queda.
    pub fn float_begin(&mut self, layers: &[LayerId], frame: FrameIdx, copy: bool) -> Result<(), Error> {
        self.float_begin_in(layers, frame, (frame, frame), copy)
    }

    /// Como `float_begin`, en todos los frames de `span`: mientras flota se ve
    /// en `frame`, y los demás cambian igual al soltarlo.
    pub fn float_begin_in(&mut self, layers: &[LayerId], frame: FrameIdx, span: (FrameIdx, FrameIdx), copy: bool) -> Result<(), Error> {
        if self.floating.is_some() {
            return Ok(());
        }
        let Some(sel) = self.sprite.selection.clone() else {
            return Err(Error::Invalid("No hay nada seleccionado.".into()));
        };
        // Las operaciones sobre un mapa actúan sobre su capa; el mapa la acompaña.
        let layers = self.sprite.follow_bases(layers);
        let mut layers = self.editable(&layers)?;
        layers = self.with_maps(layers);
        if frame as usize >= self.sprite.s.frames.len() {
            return Err(Error::Invalid("Ese frame no existe.".into()));
        }
        // Con varias, solo cuentan las que tienen algo en este frame.
        let (here, rest): (Vec<_>, Vec<_>) = self.cels_in(&layers, frame, span).into_iter().partition(|c| c.1 == frame);
        if here.is_empty() {
            layers.truncate(1);
        } else {
            layers = here.into_iter().map(|c| c.0).collect();
        }
        let rev_before = self.revision;
        let s0 = self.sprite.s.clone();
        let cels = self.open_cels(&layers, frame);
        let s_before = cels.iter().any(|c| c.1.is_some()).then(|| Box::new(s0));
        let parts = cels
            .into_iter()
            .zip(&layers)
            .map(|((image, created), &l)| {
                let before = self.sprite.images[&image].clone();
                let (src, base) = lift(&before, &sel, copy);
                Part { layer: l, image, created, before, base, src, map: self.sprite.is_normal_map(l), big: OnceCell::new() }
            })
            .collect();
        self.floating = Some(Floating {
            parts,
            s_before,
            src_mask: sel.clone(),
            rest,
            copy,
            sel_before: Some(sel.clone()),
            t: Transform::at(sel.x, sel.y, sel.w as i32, sel.h as i32),
            label: if copy { "copiar selección" } else { "mover selección" },
            rev_before,
            last: Rect { x: sel.x, y: sel.y, w: sel.w as i32, h: sel.h as i32 },
        });
        self.render_floating();
        Ok(())
    }

    fn render_floating(&mut self) {
        let Some(f) = self.floating.as_mut() else { return };
        let mut now = (Rect::default(), None);
        let budget = rotsprite::BUDGET / f.parts.len().max(1);
        for p in &f.parts {
            let img = self.sprite.images.get_mut(&p.image).unwrap();
            restore(img, &p.base, f.last);
            let big = (f.t.smooths() && !p.map).then(|| p.big.get_or_init(|| enlarge(&p.src, budget)).as_ref()).flatten();
            let drawn = paint_transformed(img, &p.src, big, &f.src_mask, &f.t, p.map);
            // La selección es la de la capa de dibujo; el mapa solo la acompaña.
            if !p.map || now.1.is_none() {
                now = drawn;
            }
        }
        // Con otro método de giro el dibujo ocupa otros píxeles que el mapa: se ajusta.
        if f.t.hq.is_some() || f.t.rotsprite {
            for p in f.parts.iter().filter(|p| p.map) {
                let Some(base) = self.sprite.layer(p.layer).and_then(|l| l.normal_of).and_then(|b| f.parts.iter().find(|q| q.layer == b)) else { continue };
                let base = self.sprite.images[&base.image].clone();
                fit_normals(self.sprite.images.get_mut(&p.image).unwrap(), &base, Some(now.0));
            }
        }
        f.last = now.0;
        self.sprite.selection = now.1;
        self.changed();
    }

    /// Cambia la transformación del contenido flotante (vista previa en vivo).
    pub fn float_set(&mut self, t: Transform) -> Result<(), Error> {
        let Some(f) = self.floating.as_mut() else {
            return Err(Error::Invalid("No hay nada flotando.".into()));
        };
        if !t.angle.is_finite() || !t.px.is_finite() || !t.py.is_finite() {
            return Err(Error::Invalid("Transformación no válida.".into()));
        }
        f.t = Transform { w: t.w.clamp(1, 1 << 16), h: t.h.clamp(1, 1 << 16), ..t };
        self.render_floating();
        Ok(())
    }

    /// Suelta el contenido flotante: entra en el historial como un solo paso.
    /// Cierra también la ventana de un cel desplazado (salvo a mitad de un trazo).
    pub fn float_drop(&mut self) {
        self.float_drop_inner();
        if !self.stroke_active() {
            self.window_close();
        }
    }

    fn float_drop_inner(&mut self) {
        let Some(f) = self.floating.take() else { return };
        let sel_after = self.sprite.selection.clone();
        let mut ops = Vec::new();
        let mut pixels = Vec::new();
        let budget = rotsprite::BUDGET / f.parts.len().max(1);
        for p in f.parts {
            let after = &self.sprite.images[&p.image];
            if let Some(image) = p.created {
                if after.is_empty() {
                    // Un cel nuevo que quedó vacío no se guarda.
                    self.sprite.s.cels.retain(|_, c| c.image != p.image);
                    self.sprite.images.remove(&p.image);
                    continue;
                }
                ops.push(Op::AddImage { id: p.image, image });
            }
            let tiles = diff_tiles(&p.before, &self.sprite.images[&p.image]);
            if !tiles.is_empty() {
                pixels.push(Op::Pixels { image: p.image, tiles });
            }
        }
        // Los otros frames: lo mismo, de una vez. Primero se pinta todo y luego se
        // ajustan los mapas de normales a su dibujo.
        let mut painted: Vec<(LayerId, FrameIdx, ImageId, Image, Image)> = Vec::new();
        for at in f.rest {
            let Some(image) = self.sprite.s.cels.get(&at).map(|c| c.image) else { continue };
            self.window_push(at.0, at.1);
            let before = self.sprite.images[&image].clone();
            let (src, mut img) = lift(&before, &f.src_mask, f.copy);
            let map = self.sprite.is_normal_map(at.0);
            let big = if f.t.smooths() && !map { enlarge(&src, budget) } else { None };
            paint_transformed(&mut img, &src, big.as_ref(), &f.src_mask, &f.t, map);
            painted.push((at.0, at.1, image, before, img));
        }
        if f.t.hq.is_some() || f.t.rotsprite {
            for i in 0..painted.len() {
                let Some(b) = self.sprite.layer(painted[i].0).and_then(|l| l.normal_of) else { continue };
                let Some(base) = painted.iter().find(|q| q.0 == b && q.1 == painted[i].1).map(|q| q.4.clone()) else { continue };
                fit_normals(&mut painted[i].4, &base, None);
            }
        }
        for (_, _, image, before, img) in painted {
            let tiles = diff_tiles(&before, &img);
            if !tiles.is_empty() {
                self.sprite.images.insert(image, img);
                pixels.push(Op::Pixels { image, tiles });
            }
        }
        if let Some(before) = f.s_before {
            if ops.is_empty() {
                // No quedó nada de lo creado: tampoco las capas nuevas.
                self.sprite.s = *before;
            } else {
                ops.push(Op::Structure { before, after: Box::new(self.sprite.s.clone()) });
            }
        }
        ops.extend(pixels);
        if sel_after != f.sel_before {
            if f.sel_before.is_some() {
                self.last_selection = f.sel_before.clone();
            }
            ops.push(Op::Selection { before: f.sel_before, after: sel_after });
        }
        if ops.is_empty() {
            self.revision = f.rev_before;
            return;
        }
        self.history.push(Entry { label: f.label.into(), ops });
        self.changed();
    }

    /// Cancela: todo vuelve a como estaba antes de levantar.
    pub fn float_cancel(&mut self) {
        let Some(f) = self.floating.take() else { return };
        if let Some(s) = f.s_before {
            self.sprite.s = *s;
        }
        for p in f.parts {
            if p.created.is_some() {
                self.sprite.images.remove(&p.image);
            } else {
                self.sprite.images.insert(p.image, p.before);
            }
        }
        self.sprite.selection = f.sel_before;
        self.revision = f.rev_before;
        self.window_close();
    }

    pub(crate) fn float_label(&mut self, label: &'static str) {
        if let Some(f) = self.floating.as_mut() {
            f.label = label;
        }
    }

    /// Voltea solo lo seleccionado, en su sitio.
    pub(crate) fn flip_selection(&mut self, layers: &[LayerId], frame: FrameIdx, span: (FrameIdx, FrameIdx), horizontal: bool) -> Result<(), Error> {
        self.float_drop();
        self.float_begin_in(layers, frame, span, false)?;
        if let Some(f) = self.floating.as_mut() {
            if horizontal {
                f.t.flip_x = !f.t.flip_x;
            } else {
                f.t.flip_y = !f.t.flip_y;
            }
        }
        self.float_label(if horizontal { "voltear selección en horizontal" } else { "voltear selección en vertical" });
        self.render_floating();
        self.float_drop();
        Ok(())
    }

    /* ───────────── Portapapeles ───────────── */

    /// Lo seleccionado del cel (o el cel entero sin selección), recortado a su
    /// rectángulo. Devuelve dónde estaba y sus píxeles.
    pub fn copy_selection(&mut self, layer: LayerId, frame: FrameIdx) -> (Rect, Image) {
        self.float_drop();
        self.copy_cel(layer, frame)
    }

    /// Lo mismo del mapa de normales de `layer`, con el mismo rectángulo.
    /// None si la capa no tiene mapa.
    pub fn copy_selection_map(&mut self, layer: LayerId, frame: FrameIdx) -> Option<Image> {
        self.float_drop();
        let map = self.sprite.normals_of(layer)?;
        Some(self.copy_cel(map, frame).1)
    }

    fn copy_cel(&self, layer: LayerId, frame: FrameIdx) -> (Rect, Image) {
        let m = self.sprite.selection.clone().unwrap_or_else(|| self.canvas_mask());
        let cel = self.sprite.s.cels.get(&(layer, frame)).and_then(|c| self.sprite.images.get(&c.image).map(|i| (i, *c)));
        let out = Image::from_fn_rgba(m.w, m.h, |lx, ly| {
            let (x, y) = (m.x + lx, m.y + ly);
            if m.contains(x, y) { cel.and_then(|(i, c)| i.get(x - c.x, y - c.y)).unwrap_or(TRANSPARENT) } else { TRANSPARENT }
        });
        (Rect { x: m.x, y: m.y, w: m.w as i32, h: m.h as i32 }, out)
    }

    /// Borra lo seleccionado (o los cels enteros sin selección) en `layers`.
    /// False si no había nada.
    pub fn clear_selection(&mut self, layers: &[LayerId], frame: FrameIdx, label: &str) -> Result<bool, Error> {
        self.clear_selection_in(layers, (frame, frame), label)
    }

    /// Como `clear_selection`, en todos los frames de `span`.
    pub fn clear_selection_in(&mut self, layers: &[LayerId], span: (FrameIdx, FrameIdx), label: &str) -> Result<bool, Error> {
        self.float_drop();
        let layers = self.sprite.follow_bases(layers);
        let layers = self.with_maps(self.editable(&layers)?);
        let cels = self.cels_in(&layers, span.0, span);
        let m = self.sprite.selection.clone();
        let ops: Vec<Op> = self
            .open_existing(&cels)
            .into_iter()
            .filter_map(|image| {
                let img = self.sprite.images.get_mut(&image).unwrap();
                let before = img.clone();
                let w = img.width as usize;
                for (i, px) in img.data.chunks_exact_mut(4).enumerate() {
                    if m.as_ref().is_none_or(|m| m.contains((i % w) as i32, (i / w) as i32)) {
                        px.copy_from_slice(&TRANSPARENT);
                    }
                }
                let tiles = diff_tiles(&before, img);
                (!tiles.is_empty()).then_some(Op::Pixels { image, tiles })
            })
            .collect();
        let any = !ops.is_empty();
        if any {
            self.history.push(Entry { label: label.into(), ops });
            self.changed();
        }
        self.window_close();
        Ok(any)
    }

    /// Pega cada imagen en su capa (todas del mismo tamaño, copiadas de un
    /// sprite con `src_sub` sub-píxeles por lado) en (x, y) como contenido
    /// flotante, listo para moverlo antes de soltarlo.
    pub fn paste(&mut self, parts: Vec<(LayerId, Image)>, frame: FrameIdx, src_sub: u8, x: i32, y: i32) -> Result<(), Error> {
        self.paste_with_maps(parts, Vec::new(), frame, src_sub, x, y)
    }

    /// Como `paste`, y el trozo de mapa de cada capa (si lo trae) va al mapa
    /// de esa capa, si lo tiene; si no, solo se pega el dibujo.
    pub fn paste_with_maps(&mut self, mut parts: Vec<(LayerId, Image)>, maps: Vec<Option<Image>>, frame: FrameIdx, src_sub: u8, x: i32, y: i32) -> Result<(), Error> {
        self.float_drop();
        for (l, _) in &parts {
            self.drawable(*l)?;
        }
        let extra: Vec<(LayerId, Image)> = parts
            .iter()
            .zip(maps)
            .filter_map(|((l, _), m)| Some((self.sprite.normals_of(*l)?, m?)))
            .filter(|(m, _)| self.drawable(*m).is_ok())
            .collect();
        parts.extend(extra);
        self.paste_floating(parts, None, frame, src_sub, x, y)
    }

    /// Como `paste`, pero cada imagen va a una capa nueva encima de `above`.
    /// Devuelve las capas nuevas, de abajo arriba.
    pub fn paste_as_layers(&mut self, above: LayerId, parts: Vec<(String, Image)>, frame: FrameIdx, src_sub: u8, x: i32, y: i32) -> Result<Vec<LayerId>, Error> {
        self.paste_as_layers_with_maps(above, parts, Vec::new(), frame, src_sub, x, y)
    }

    /// Como `paste_as_layers`; la capa nueva que trae un trozo de mapa recibe
    /// también su mapa de normales.
    #[allow(clippy::too_many_arguments)]
    pub fn paste_as_layers_with_maps(&mut self, above: LayerId, parts: Vec<(String, Image)>, maps: Vec<Option<Image>>, frame: FrameIdx, src_sub: u8, x: i32, y: i32) -> Result<Vec<LayerId>, Error> {
        self.float_drop();
        let s_before = Box::new(self.sprite.s.clone());
        let mut top = above;
        let mut placed = Vec::new();
        let mut extra = Vec::new();
        let mut maps = maps.into_iter();
        for (name, img) in parts {
            top = self.insert_layer(Some(top), false, name.clone());
            placed.push((top, img));
            if let Some(map) = maps.next().flatten() {
                let base = top;
                let label: String = format!("Normales de {name}").chars().take(256).collect();
                top = self.insert_layer(Some(base), false, label);
                self.sprite.s.layers.iter_mut().find(|l| l.id == top).unwrap().normal_of = Some(base);
                extra.push((top, map));
            }
        }
        let ids: Vec<LayerId> = placed.iter().map(|p| p.0).collect();
        placed.extend(extra);
        let hidden = placed.iter().find_map(|p| self.drawable(p.0).err());
        let r = match hidden {
            // Dentro de un grupo oculto no se vería lo pegado.
            Some(e) => Err(e),
            None => self.paste_floating(placed, Some(s_before.clone()), frame, src_sub, x, y),
        };
        if r.is_err() {
            self.sprite.s = *s_before;
        }
        r.map(|_| ids)
    }

    fn paste_floating(&mut self, parts: Vec<(LayerId, Image)>, s_before: Option<Box<Structure>>, frame: FrameIdx, src_sub: u8, x: i32, y: i32) -> Result<(), Error> {
        let Some((w, h)) = parts.first().map(|p| (p.1.width, p.1.height)).filter(|s| s.0 > 0 && s.1 > 0) else {
            return Err(Error::Invalid("El portapapeles está vacío.".into()));
        };
        if frame as usize >= self.sprite.s.frames.len() {
            return Err(Error::Invalid("Ese frame no existe.".into()));
        }
        let sub = self.sprite.subdivision as u32;
        let src_sub = src_sub.max(1) as u32;
        let (w, h) = if src_sub == sub { (w, h) } else { ((w * sub / src_sub).max(1), (h * sub / src_sub).max(1)) };
        let rev_before = self.revision;
        let s0 = self.sprite.s.clone();
        let (layers, images): (Vec<LayerId>, Vec<Image>) = parts.into_iter().unzip();
        let cels = self.open_cels(&layers, frame);
        let s_before = s_before.or_else(|| cels.iter().any(|c| c.1.is_some()).then(|| Box::new(s0)));
        let parts = cels
            .into_iter()
            .zip(images)
            .zip(&layers)
            .map(|(((image, created), img), &l)| {
                let mut src = if (img.width, img.height) == (w, h) { img } else { rescale(&img, w, h) };
                let map = self.sprite.is_normal_map(l);
                if !map {
                    crate::color_mode::conform_image(&self.sprite, &mut src);
                }
                let before = self.sprite.images[&image].clone();
                Part { layer: l, image, created, base: before.clone(), before, src, map, big: OnceCell::new() }
            })
            .collect();
        self.floating = Some(Floating {
            parts,
            s_before,
            src_mask: Mask::rect(0, 0, w, h),
            rest: Vec::new(),
            copy: true,
            sel_before: self.sprite.selection.clone(),
            t: Transform::at(x, y, w as i32, h as i32),
            label: "pegar",
            rev_before,
            last: Rect::default(),
        });
        self.render_floating();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use crate::document::{Background, BrushShape, BrushUnit, Document, StrokeSettings, Tool};
    use crate::model::{ColorMode, Image, Rgba, SelectMode};
    use crate::selection::Transform;

    const RED: [u8; 4] = [255, 0, 0, 255];
    const BLUE: [u8; 4] = [0, 0, 255, 255];
    const NONE: [u8; 4] = [0, 0, 0, 0];

    fn doc(w: u32, h: u32, sub: u8) -> Document {
        Document::new(w, h, ColorMode::Rgba, Background::Transparent, sub, 7).unwrap()
    }
    fn l(d: &Document) -> u32 {
        d.sprite.s.layers[0].id
    }
    fn px(d: &Document, x: i32, y: i32) -> [u8; 4] {
        d.pick(0, x, y)
    }
    fn dot(d: &mut Document, x: i32, y: i32, c: [u8; 4]) {
        let s = StrokeSettings { tool: Tool::Pencil, color: c, size: 1, shape: BrushShape::Square, angle: 0, unit: BrushUnit::Subpixel, pixel_perfect: false, filled: false, ..Default::default() };
        let id = l(d);
        d.stroke_begin(id, 0, s, x, y).unwrap();
        d.stroke_end();
    }
    fn bounds(d: &Document) -> Option<(i32, i32, u32, u32)> {
        d.selection().map(|m| (m.x, m.y, m.w, m.h))
    }
    fn picked(d: &Document) -> Vec<String> {
        (0..d.sprite.height as i32)
            .map(|y| (0..d.sprite.width as i32).map(|x| if d.selection().is_some_and(|m| m.contains(x, y)) { '#' } else { '.' }).collect())
            .collect()
    }

    #[test]
    fn lasso_takes_the_inside_and_the_edge() {
        let mut d = doc(6, 5, 1);
        // Un triángulo: (0,0) → (4,0) → (0,4), y se cierra solo.
        assert!(d.select_lasso(&[(0, 0), (4, 0), (0, 4)], false, SelectMode::Replace));
        assert_eq!(picked(&d), ["#####.", "####..", "###...", "##....", "#....."]);
        d.select_lasso(&[(0, 0), (1, 0)], false, SelectMode::Subtract);
        assert_eq!(picked(&d)[0], "..###.");
        assert!(d.undo().is_some());
        assert_eq!(picked(&d)[0], "#####.");
        // Se sale del lienzo: se queda con lo de dentro; todo fuera, deselecciona.
        d.select_lasso(&[(3, -9), (20, -9), (20, 20), (3, 20)], false, SelectMode::Replace);
        assert_eq!(bounds(&d), Some((3, 0, 3, 5)));
        d.select_lasso(&[(30, 30), (40, 30), (40, 40)], false, SelectMode::Add);
        assert_eq!(bounds(&d), Some((3, 0, 3, 5)));
        d.select_lasso(&[(30, 30), (40, 30), (40, 40)], false, SelectMode::Replace);
        assert_eq!(bounds(&d), None);
    }

    #[test]
    fn lasso_that_crosses_itself_has_no_holes() {
        let mut d = doc(9, 9, 1);
        // Dos vueltas al mismo cuadrado.
        let r = [(1, 1), (7, 1), (7, 7), (1, 7)];
        d.select_lasso(&[r, r].concat(), false, SelectMode::Replace);
        assert_eq!(picked(&d).concat().matches('#').count(), 49);
    }

    #[test]
    fn lasso_by_pixel_takes_whole_blocks() {
        let mut d = doc(4, 4, 2);
        d.select_lasso(&[(3, 3), (3, 4)], false, SelectMode::Replace);
        assert_eq!(bounds(&d), Some((2, 2, 2, 4)));
        d.select_lasso(&[(3, 3), (3, 4)], true, SelectMode::Replace);
        assert_eq!(bounds(&d), Some((3, 3, 1, 2)));
    }

    #[test]
    fn wand_takes_the_same_color() {
        use crate::document::FillOpts;
        let mut d = doc(5, 1, 1);
        let id = l(&d);
        for (x, c) in [(0, RED), (1, RED), (3, RED), (4, [250, 0, 0, 255])] {
            dot(&mut d, x, 0, c);
        }
        let mut go = |o: FillOpts, x: i32, mode| {
            d.select_color(id, 0, x, 0, o, mode);
            picked(&d)[0].clone()
        };
        let o = FillOpts::default();
        assert_eq!(go(o, 0, SelectMode::Replace), "##...");
        assert_eq!(go(FillOpts { contiguous: false, ..o }, 0, SelectMode::Replace), "##.#.");
        assert_eq!(go(FillOpts { contiguous: false, tolerance: 5, ..o }, 0, SelectMode::Replace), "##.##");
        assert_eq!(go(o, 0, SelectMode::Subtract), "...##");
        assert_eq!(go(o, 2, SelectMode::Add), "..###");
        assert_eq!(go(o, 99, SelectMode::Replace), "..###", "fuera del lienzo no cambia nada");
    }

    #[test]
    fn wand_looks_at_the_moved_cel_or_at_everything() {
        use crate::document::FillOpts;
        let mut d = doc(4, 1, 1);
        let id = l(&d);
        dot(&mut d, 0, 0, RED);
        d.move_begin(&[id], 0, BrushUnit::Pixel, 0, 0).unwrap();
        d.stroke_move(&[(2, 0)]);
        d.stroke_end();
        let top = d.layer_add(Some(id), false);
        let o = FillOpts::default();
        d.select_color(id, 0, 2, 0, o, SelectMode::Replace);
        assert_eq!(picked(&d)[0], "..#.");
        d.select_color(top, 0, 2, 0, o, SelectMode::Replace);
        assert_eq!(picked(&d)[0], "####", "la capa vacía es toda del mismo color");
        d.select_color(top, 0, 2, 0, FillOpts { all_layers: true, ..o }, SelectMode::Replace);
        assert_eq!(picked(&d)[0], "..#.");
    }

    #[test]
    fn modes_all_none_reselect_invert_and_undo() {
        let mut d = doc(16, 16, 1);
        assert!(d.select_rect(2, 2, 4, 4, SelectMode::Replace));
        assert_eq!(bounds(&d), Some((2, 2, 4, 4)));
        d.select_rect(4, 4, 4, 4, SelectMode::Add);
        assert_eq!(bounds(&d), Some((2, 2, 6, 6)));
        let m = d.selection().unwrap();
        assert!(m.contains(2, 2) && m.contains(7, 7) && !m.contains(7, 2));
        d.select_rect(2, 2, 2, 2, SelectMode::Subtract);
        assert!(!d.selection().unwrap().contains(2, 2) && d.selection().unwrap().contains(4, 2));
        d.select_rect(5, 5, 10, 10, SelectMode::Intersect);
        assert_eq!(bounds(&d), Some((5, 5, 3, 3)));
        // Recorta al lienzo.
        d.select_rect(-4, 12, 10, 10, SelectMode::Replace);
        assert_eq!(bounds(&d), Some((0, 12, 6, 4)));
        // Un clic (rectángulo vacío) deselecciona; volver a seleccionar la recupera.
        assert!(d.select_rect(3, 3, 0, 0, SelectMode::Replace));
        assert_eq!(bounds(&d), None);
        assert!(d.reselect());
        assert_eq!(bounds(&d), Some((0, 12, 6, 4)));
        d.invert_selection();
        let m = d.selection().unwrap();
        assert!(m.contains(0, 0) && !m.contains(0, 12) && m.contains(6, 12));
        d.select_all();
        assert_eq!(bounds(&d), Some((0, 0, 16, 16)));
        assert!(d.deselect());
        assert!(!d.deselect(), "deseleccionar dos veces no añade pasos");
        // Deshacer recorre las selecciones.
        d.undo();
        assert_eq!(bounds(&d), Some((0, 0, 16, 16)));
        d.undo();
        assert!(!d.selection().unwrap().contains(0, 12));
        assert_eq!(d.history.undo.last().unwrap().label, "invertir selección");
    }

    #[test]
    fn painting_and_fill_stay_inside_the_selection() {
        let mut d = doc(8, 8, 1);
        d.select_rect(2, 0, 3, 8, SelectMode::Replace);
        let s = StrokeSettings { tool: Tool::Pencil, color: RED, size: 1, shape: BrushShape::Square, angle: 0, unit: BrushUnit::Pixel, pixel_perfect: false, filled: false, ..Default::default() };
        let id = l(&d);
        d.stroke_begin(id, 0, s, 0, 3).unwrap();
        d.stroke_move(&[(7, 3)]);
        d.stroke_end();
        assert_eq!(px(&d, 1, 3), NONE);
        assert_eq!(px(&d, 2, 3), RED);
        assert_eq!(px(&d, 4, 3), RED);
        assert_eq!(px(&d, 5, 3), NONE);
        d.fill(id, 0, 3, 0, BLUE, true, 0).unwrap();
        assert_eq!(px(&d, 3, 0), BLUE);
        assert_eq!(px(&d, 0, 0), NONE, "el relleno no sale de la selección");
        assert_eq!(px(&d, 3, 3), RED);
        // Fuera de la selección, el bote no hace nada.
        assert!(!d.fill(id, 0, 0, 0, BLUE, true, 0).unwrap());
        d.fill(id, 0, 3, 7, RED, false, 0).unwrap();
        assert_eq!(px(&d, 0, 7), NONE);
    }

    #[test]
    fn move_selection_is_one_undo_step() {
        let mut d = doc(8, 8, 1);
        dot(&mut d, 1, 1, RED);
        dot(&mut d, 2, 1, BLUE);
        d.select_rect(1, 1, 2, 1, SelectMode::Replace);
        let id = l(&d);
        let steps = d.history.undo.len();
        d.float_begin(&[id], 0, false).unwrap();
        let mut t = d.floating().unwrap();
        t.x += 3;
        t.y += 4;
        d.float_set(t).unwrap();
        // Vista previa en vivo antes de soltar.
        assert_eq!(px(&d, 4, 5), RED);
        assert_eq!(px(&d, 1, 1), NONE);
        assert_eq!(d.history.undo.len(), steps);
        d.float_drop();
        assert_eq!(d.history.undo.len(), steps + 1);
        assert_eq!(d.history.undo.last().unwrap().label, "mover selección");
        assert_eq!((px(&d, 4, 5), px(&d, 5, 5), px(&d, 1, 1)), (RED, BLUE, NONE));
        assert_eq!(bounds(&d), Some((4, 5, 2, 1)), "la selección se mueve con el contenido");
        d.undo();
        assert_eq!((px(&d, 1, 1), px(&d, 2, 1), px(&d, 4, 5)), (RED, BLUE, NONE));
        assert_eq!(bounds(&d), Some((1, 1, 2, 1)));
        d.redo();
        assert_eq!(px(&d, 4, 5), RED);
    }

    #[test]
    fn copy_move_keeps_original_and_cancel_restores() {
        let mut d = doc(8, 8, 1);
        dot(&mut d, 0, 0, RED);
        d.select_rect(0, 0, 1, 1, SelectMode::Replace);
        let id = l(&d);
        d.float_begin(&[id], 0, true).unwrap();
        let mut t = d.floating().unwrap();
        t.x = 5;
        d.float_set(t).unwrap();
        d.float_drop();
        assert_eq!((px(&d, 0, 0), px(&d, 5, 0)), (RED, RED));
        assert_eq!(d.history.undo.last().unwrap().label, "copiar selección");

        let rev = d.revision;
        let dirty = d.is_dirty();
        d.float_begin(&[id], 0, false).unwrap();
        let mut t = d.floating().unwrap();
        t.y = 6;
        d.float_set(t).unwrap();
        d.float_cancel();
        assert_eq!((px(&d, 5, 0), px(&d, 5, 6)), (RED, NONE));
        assert_eq!(bounds(&d), Some((5, 0, 1, 1)));
        assert_eq!((d.revision, d.is_dirty()), (rev, dirty));
        assert!(d.floating().is_none());
    }

    #[test]
    fn scale_and_rotate() {
        let mut d = doc(16, 16, 1);
        // Una L de 2×2 en (2,2): rojo arriba a la izquierda y abajo, azul arriba a la derecha.
        dot(&mut d, 2, 2, RED);
        dot(&mut d, 3, 2, BLUE);
        dot(&mut d, 2, 3, RED);
        d.select_rect(2, 2, 2, 2, SelectMode::Replace);
        let id = l(&d);
        d.float_begin(&[id], 0, false).unwrap();
        let mut t = d.floating().unwrap();
        t.w = 4;
        t.h = 4;
        d.float_set(t).unwrap();
        assert_eq!((px(&d, 2, 2), px(&d, 3, 3), px(&d, 4, 2), px(&d, 5, 3), px(&d, 4, 4)), (RED, RED, BLUE, BLUE, NONE));
        assert_eq!(bounds(&d), Some((2, 2, 4, 4)));
        // 90° a la derecha alrededor del centro (4, 4): lo de arriba a la derecha pasa abajo a la derecha.
        t.angle = 90.0;
        t.px = 4.0;
        t.py = 4.0;
        d.float_set(t).unwrap();
        assert_eq!(px(&d, 5, 5), BLUE);
        assert_eq!(px(&d, 2, 2), RED);
        assert_eq!(px(&d, 5, 2), RED, "lo de arriba a la izquierda pasa arriba a la derecha");
        d.float_drop();
        assert_eq!(d.history.undo.len(), 5);
        d.undo();
        assert_eq!((px(&d, 3, 2), px(&d, 4, 2)), (BLUE, NONE));
        // 45°: no se pierde contenido ni se sale del lienzo.
        d.float_begin(&[id], 0, false).unwrap();
        let mut t = d.floating().unwrap();
        t.angle = 45.0;
        d.float_set(t).unwrap();
        d.float_drop();
        d.sprite.validate().unwrap();
    }

    #[test]
    fn rotsprite_turns_without_teeth() {
        // Un aro, mitad rojo y mitad azul: al girarlo rápido le salen dientes.
        let turned = |angle: f32, rotsprite: bool| {
            let mut d = doc(24, 24, 1);
            for i in 0..16 * 16 {
                let (x, y) = (i % 16, i / 16);
                let r = (x as f32 - 7.5).hypot(y as f32 - 7.5);
                if (6.5..8.0).contains(&r) {
                    dot(&mut d, x + 4, y + 4, if y < 8 { RED } else { BLUE });
                }
            }
            d.select_rect(4, 4, 16, 16, SelectMode::Replace);
            let id = l(&d);
            d.float_begin(&[id], 0, false).unwrap();
            let t = Transform { angle, rotsprite, ..d.floating().unwrap() };
            d.float_set(t).unwrap();
            let img: Vec<Rgba> = (0..24 * 24).map(|i| px(&d, i % 24, i / 24)).collect();
            (d, img)
        };
        // Píxeles que asoman solos: pintados, con tres lados vacíos.
        let teeth = |img: &[Rgba]| {
            let on = |x: i32, y: i32| (0..24).contains(&x) && (0..24).contains(&y) && img[(y * 24 + x) as usize][3] > 0;
            (0..24 * 24).filter(|i| on(i % 24, i / 24) && [(1, 0), (-1, 0), (0, 1), (0, -1)].iter().filter(|(a, b)| on(i % 24 + a, i / 24 + b)).count() < 2).count()
        };
        let (mut d, smooth) = turned(30.0, true);
        let (_, fast) = turned(30.0, false);
        assert!(teeth(&smooth) == 0 && teeth(&fast) > 0, "{} frente a {}", teeth(&smooth), teeth(&fast));
        assert!(smooth.iter().all(|p| [RED, BLUE, NONE].contains(p)), "sin colores nuevos");
        // Se puede cambiar de idea sobre la marcha, y entra como un solo paso.
        let t = d.floating().unwrap();
        d.float_set(Transform { rotsprite: false, ..t }).unwrap();
        assert_eq!((0..24 * 24).map(|i| px(&d, i % 24, i / 24)).collect::<Vec<_>>(), fast);
        let steps = d.history.undo.len();
        d.float_drop();
        assert_eq!(d.history.undo.len(), steps + 1);
        // En los giros de 90° no cambia nada.
        assert_eq!(turned(90.0, true).1, turned(90.0, false).1);
        assert_eq!(turned(0.0, true).1, turned(0.0, false).1);
        d.sprite.validate().unwrap();
    }

    #[test]
    fn flip_only_inside_selection() {
        let mut d = doc(8, 2, 1);
        dot(&mut d, 0, 0, RED);
        dot(&mut d, 6, 0, BLUE);
        d.select_rect(0, 0, 3, 1, SelectMode::Replace);
        let id = l(&d);
        d.flip(true, Some((&[id], 0, (0, 0)))).unwrap();
        assert_eq!((px(&d, 0, 0), px(&d, 2, 0), px(&d, 6, 0)), (NONE, RED, BLUE));
        assert_eq!(d.history.undo.last().unwrap().label, "voltear selección en horizontal");
        assert_eq!(bounds(&d), Some((0, 0, 3, 1)));
    }

    #[test]
    fn cut_copy_paste_and_clear() {
        let mut d = doc(8, 8, 2);
        dot(&mut d, 2, 2, RED);
        dot(&mut d, 3, 2, BLUE);
        d.select_rect(2, 2, 2, 2, SelectMode::Replace);
        let id = l(&d);
        let (r, img) = d.copy_selection(id, 0);
        assert_eq!((r.x, r.y, img.width, img.height), (2, 2, 2, 2));
        assert_eq!(img.get(1, 0), Some(BLUE));
        assert!(d.clear_selection(&[id], 0, "cortar").unwrap());
        assert_eq!(px(&d, 2, 2), NONE);
        assert!(!d.clear_selection(&[id], 0, "borrar").unwrap(), "borrar lo ya vacío no añade pasos");
        d.paste(vec![(id, img.clone())], 0, 2, 10, 10).unwrap();
        assert_eq!((px(&d, 10, 10), px(&d, 11, 10)), (RED, BLUE));
        assert_eq!(bounds(&d), Some((10, 10, 2, 2)));
        d.float_drop();
        assert_eq!(d.history.undo.last().unwrap().label, "pegar");
        // De un sprite con subdivisión 1 a este con 2: cada píxel ocupa 2×2.
        let one = Image::from_fn_rgba(1, 1, |_, _| BLUE);
        d.paste(vec![(id, one)], 0, 1, 0, 0).unwrap();
        d.float_drop();
        assert_eq!((px(&d, 1, 1), px(&d, 2, 0)), (BLUE, NONE));
        // Sin selección, copiar toma el cel entero.
        d.deselect();
        let (r, _) = d.copy_selection(id, 0);
        assert_eq!((r.w, r.h), (16, 16));
        // Pegar en un cel que no existía lo crea, y deshacer lo quita.
        let f = d.frame_add(0, false);
        let img2 = Image::from_fn_rgba(1, 1, |_, _| RED);
        d.paste(vec![(id, img2)], f, 2, 0, 0).unwrap();
        d.float_drop();
        assert!(d.sprite.s.cels.contains_key(&(id, f)));
        d.undo();
        assert!(!d.sprite.s.cels.contains_key(&(id, f)));
    }

    #[test]
    fn undo_while_floating_and_commands_drop_first() {
        let mut d = doc(8, 8, 1);
        dot(&mut d, 0, 0, RED);
        d.select_rect(0, 0, 1, 1, SelectMode::Replace);
        let id = l(&d);
        d.float_begin(&[id], 0, false).unwrap();
        let mut t = d.floating().unwrap();
        t.x = 4;
        d.float_set(t).unwrap();
        assert_eq!(d.undo().as_deref(), Some("mover selección"));
        assert_eq!((px(&d, 0, 0), px(&d, 4, 0)), (RED, NONE));
        assert!(d.floating().is_none());
        // Pintar con algo flotando lo suelta antes.
        d.float_begin(&[id], 0, false).unwrap();
        let mut t = d.floating().unwrap();
        t.x = 6;
        d.float_set(t).unwrap();
        dot(&mut d, 6, 7, BLUE);
        assert!(d.floating().is_none());
        assert_eq!(px(&d, 6, 0), RED);
        // Girar el sprite quita la selección.
        d.rotate(1);
        assert!(d.selection().is_none());
        d.undo();
        assert!(d.selection().is_some());
    }

    #[test]
    fn subpixel_selection_and_layer_pixels() {
        let mut d = doc(4, 4, 2);
        dot(&mut d, 1, 1, RED);
        let id = l(&d);
        assert!(d.select_layer(id, 0, SelectMode::Replace));
        assert_eq!(bounds(&d), Some((1, 1, 1, 1)));
        d.float_begin(&[id], 0, false).unwrap();
        let mut t = d.floating().unwrap();
        t.x += 2; // un píxel = 2 sub-píxeles
        d.float_set(t).unwrap();
        d.float_drop();
        assert_eq!((px(&d, 3, 1), px(&d, 1, 1)), (RED, NONE));
        // Sin nada en el frame 1 (o sin cel), seleccionar la capa deselecciona.
        assert!(d.select_layer(id, 5, SelectMode::Replace));
        assert!(d.selection().is_none());
        assert!(d.float_begin(&[id], 0, false).is_err());
    }

    /// Dos capas con un punto cada una: rojo en (1, 1) abajo y azul en (2, 1) arriba.
    fn two_layers() -> (Document, u32, u32) {
        let mut d = Document::new(8, 8, ColorMode::Rgba, Background::Transparent, 1, 7).unwrap();
        let a = d.sprite.s.layers[0].id;
        let b = d.layer_add(Some(a), false);
        for (l, x, color) in [(a, 1, RED), (b, 2, BLUE)] {
            let s = StrokeSettings { tool: Tool::Pencil, color, size: 1, shape: BrushShape::Square, unit: BrushUnit::Pixel, ..Default::default() };
            d.stroke_begin(l, 0, s, x, 1).unwrap();
            d.stroke_end();
        }
        (d, a, b)
    }
    fn at(d: &Document, l: u32, x: i32, y: i32) -> [u8; 4] {
        let c = d.sprite.s.cels[&(l, 0)];
        d.sprite.images[&c.image].get(x - c.x, y - c.y).unwrap()
    }

    #[test]
    fn several_layers_move_together_in_one_step() {
        let (mut d, a, b) = two_layers();
        d.select_rect(0, 0, 4, 4, SelectMode::Replace);
        let n = d.history.undo.len();
        d.float_begin(&[a, b], 0, false).unwrap();
        let t = d.floating().unwrap();
        d.float_set(crate::selection::Transform { y: t.y + 3, py: t.py + 3.0, ..t }).unwrap();
        d.float_drop();
        assert_eq!((at(&d, a, 1, 4), at(&d, b, 2, 4)), (RED, BLUE));
        assert_eq!((at(&d, a, 1, 1), at(&d, b, 2, 1)), (NONE, NONE));
        assert_eq!(d.history.undo.len(), n + 1);
        d.undo();
        assert_eq!((at(&d, a, 1, 1), at(&d, b, 2, 1)), (RED, BLUE));
        d.redo();
        assert_eq!((at(&d, a, 1, 4), at(&d, b, 2, 4)), (RED, BLUE));
        // Cancelar deja las dos como estaban.
        let rev = d.revision;
        d.float_begin(&[a, b], 0, false).unwrap();
        d.float_cancel();
        assert_eq!((at(&d, a, 1, 4), at(&d, b, 2, 4), d.revision), (RED, BLUE, rev));
    }

    #[test]
    fn several_cels_move_flip_and_clear() {
        let (mut d, a, b) = two_layers();
        // Mover los cels (sin selección), y volver: lo que sale del lienzo no se pierde.
        for dx in [-2, 2] {
            d.move_begin(&[a, b], 0, BrushUnit::Pixel, 4, 4).unwrap();
            d.stroke_move(&[(4 + dx, 4)]);
            d.stroke_end();
        }
        assert_eq!((at(&d, a, 1, 1), at(&d, b, 2, 1)), (RED, BLUE));
        // Con los cels desplazados, la selección sigue editando los dos.
        d.move_begin(&[a, b], 0, BrushUnit::Pixel, 0, 0).unwrap();
        d.stroke_move(&[(-1, 0)]);
        d.stroke_end();
        d.select_rect(0, 1, 2, 1, SelectMode::Replace);
        d.float_begin(&[a, b], 0, false).unwrap();
        let t = d.floating().unwrap();
        d.float_set(crate::selection::Transform { x: t.x + 4, px: t.px + 4.0, ..t }).unwrap();
        d.float_drop();
        assert_eq!((at(&d, a, 4, 1), at(&d, b, 5, 1)), (RED, BLUE));
        d.undo();
        d.deselect();
        assert_eq!((at(&d, a, 0, 1), at(&d, b, 1, 1)), (RED, BLUE));
        d.flip(true, Some((&[a, b], 0, (0, 0)))).unwrap();
        assert_eq!((at(&d, a, 7, 1), at(&d, b, 6, 1)), (RED, BLUE));
        let n = d.history.undo.len();
        assert!(d.clear_selection(&[a, b], 0, "borrar").unwrap());
        assert_eq!((at(&d, a, 7, 1), at(&d, b, 6, 1)), (NONE, NONE));
        assert_eq!(d.history.undo.len(), n + 1);
        d.undo();
        assert_eq!((at(&d, a, 7, 1), at(&d, b, 6, 1)), (RED, BLUE));
    }

    /// Tres frames en una capa: un punto rojo en (f, 0) del frame f.
    fn three_frames(sub: u8) -> Document {
        let mut d = doc(8, 8, sub);
        let l = l(&d);
        for f in 0..3u32 {
            if f > 0 {
                d.frame_add(f - 1, false);
            }
            d.stroke_begin(l, f, StrokeSettings { color: RED, ..Default::default() }, f as i32 * sub as i32, 0).unwrap();
            d.stroke_end();
        }
        d
    }
    /// Los píxeles finos pintados de cada frame.
    fn painted(d: &Document) -> Vec<Vec<(i32, i32)>> {
        let (w, h) = (d.sprite.width as i32, d.sprite.height as i32);
        (0..d.sprite.s.frames.len() as u32)
            .map(|f| (0..h).flat_map(|y| (0..w).map(move |x| (x, y))).filter(|&(x, y)| d.pick(f, x, y)[3] > 0).collect())
            .collect()
    }
    fn shift(d: &mut Document, dx: i32, dy: i32) {
        let t = d.floating().unwrap();
        d.float_set(Transform { x: t.x + dx, y: t.y + dy, px: t.px + dx as f32, py: t.py + dy as f32, ..t }).unwrap();
    }

    #[test]
    fn several_frames_transform_together_in_one_step() {
        let mut d = three_frames(1);
        let l = l(&d);
        d.select_rect(0, 0, 4, 1, SelectMode::Replace);
        let steps = d.history.undo.len();
        d.float_begin_in(&[l], 1, (1, 2), false).unwrap();
        shift(&mut d, 2, 3);
        assert_eq!(painted(&d), [[(0, 0)], [(3, 3)], [(2, 0)]], "los demás, al soltar");
        d.float_drop();
        assert_eq!(painted(&d), [[(0, 0)], [(3, 3)], [(4, 3)]]);
        assert_eq!(d.history.undo.len(), steps + 1);
        assert_eq!(d.undo().as_deref(), Some("mover selección"));
        assert_eq!(painted(&d), [[(0, 0)], [(1, 0)], [(2, 0)]]);
        d.redo();
        assert_eq!(painted(&d)[2], [(4, 3)]);
        d.undo();
        // Girar media vuelta, escalar al doble y copiar también.
        d.float_begin_in(&[l], 0, (0, 2), false).unwrap();
        let t = d.floating().unwrap();
        d.float_set(Transform { angle: 180.0, ..t }).unwrap();
        d.float_drop();
        assert_eq!(painted(&d), [[(3, 0)], [(2, 0)], [(1, 0)]]);
        d.undo();
        d.float_begin_in(&[l], 0, (0, 2), true).unwrap();
        shift(&mut d, 0, 2);
        d.float_drop();
        assert_eq!(painted(&d), [[(0, 0), (0, 2)], [(1, 0), (1, 2)], [(2, 0), (2, 2)]]);
        d.undo();
        // Cancelar, o soltarlo donde estaba, no deja nada.
        let rev = d.revision;
        d.float_begin_in(&[l], 0, (0, 2), false).unwrap();
        shift(&mut d, 1, 1);
        d.float_cancel();
        d.float_begin_in(&[l], 0, (0, 2), false).unwrap();
        d.float_drop();
        assert_eq!((d.revision, painted(&d).concat()), (rev, vec![(0, 0), (1, 0), (2, 0)]));
        // Un frame de más no rompe nada, y en uno sin dibujo no se crea nada.
        d.frame_add(2, false);
        d.float_begin_in(&[l], 3, (0, 9), false).unwrap();
        shift(&mut d, 0, 1);
        d.float_drop();
        assert_eq!(painted(&d).concat(), [(0, 1), (1, 1), (2, 1)]);
        assert!(!d.sprite.s.cels.contains_key(&(l, 3)));
        d.sprite.validate().unwrap();
    }

    #[test]
    fn several_frames_with_linked_and_displaced_cels() {
        let mut d = three_frames(2);
        let l = l(&d);
        d.cel_link(l, 0, 1).unwrap();
        // El del frame 2, desplazado: parte de su imagen queda fuera del lienzo.
        d.move_begin(&[l], 2, BrushUnit::Pixel, 0, 0).unwrap();
        d.stroke_move(&[(-4, 2)]);
        d.stroke_end();
        d.move_begin(&[l], 2, BrushUnit::Pixel, 0, 0).unwrap();
        d.stroke_move(&[(-2, 0)]);
        d.stroke_end();
        d.stroke_begin(l, 2, StrokeSettings { color: BLUE, ..Default::default() }, 2, 2).unwrap();
        d.stroke_end();
        let block = |x: i32, y: i32| vec![(x, y), (x + 1, y), (x, y + 1), (x + 1, y + 1)];
        let was = [block(0, 0), block(0, 0), block(2, 2)];
        assert_eq!(painted(&d), was);
        let cel = d.sprite.s.cels[&(l, 2)];
        assert!(cel.x < 0, "{cel:?}");
        // Los vinculados se mueven una sola vez.
        d.select_rect(0, 0, 8, 8, SelectMode::Replace);
        for copy in [false, true] {
            d.float_begin_in(&[l], 0, (0, 2), copy).unwrap();
            shift(&mut d, 4, 0);
            d.float_drop();
            let moved = painted(&d);
            assert!(block(4, 0).iter().all(|p| moved[0].contains(p) && moved[1].contains(p)));
            assert!(block(6, 2).iter().all(|p| moved[2].contains(p)));
            assert_eq!(moved[2].contains(&(2, 2)), copy);
            assert_eq!((d.sprite.s.cels[&(l, 2)].x, d.sprite.s.cels[&(l, 0)].image), (cel.x, d.sprite.s.cels[&(l, 1)].image));
            d.undo();
            assert_eq!(painted(&d), was);
        }
        // Lo que estaba fuera del lienzo sigue ahí.
        d.redo();
        d.move_begin(&[l], 2, BrushUnit::Pixel, 0, 0).unwrap();
        d.stroke_move(&[(2, 0)]);
        d.stroke_end();
        assert_eq!(d.pick(2, 0, 2), RED);
        d.sprite.validate().unwrap();
    }

    #[test]
    fn several_frames_clear_flip_center_and_move() {
        let mut d = three_frames(1);
        let l = l(&d);
        let was = painted(&d);
        d.select_rect(0, 0, 2, 1, SelectMode::Replace);
        assert!(d.clear_selection_in(&[l], (0, 2), "borrar").unwrap());
        assert_eq!(painted(&d), [vec![], vec![], vec![(2, 0)]]);
        d.undo();
        d.flip(true, Some((&[l], 0, (0, 1)))).unwrap();
        assert_eq!(painted(&d), [[(1, 0)], [(0, 0)], [(2, 0)]], "dentro de lo seleccionado");
        d.undo();
        d.deselect();
        d.flip(true, Some((&[l], 2, (1, 2)))).unwrap();
        assert_eq!(painted(&d), [[(0, 0)], [(6, 0)], [(5, 0)]]);
        assert_eq!(d.undo().as_deref(), Some("voltear en horizontal"));
        // Con la herramienta de mover; los vinculados, una vez.
        d.cel_link(l, 0, 1).unwrap();
        d.move_begin_in(&[l], 2, (0, 2), BrushUnit::Pixel, 0, 0).unwrap();
        d.stroke_move(&[(1, 4)]);
        d.stroke_end();
        assert_eq!(painted(&d), [[(1, 4)], [(1, 4)], [(3, 4)]]);
        assert_eq!(d.undo().as_deref(), Some("mover cels"));
        d.undo();
        assert_eq!(painted(&d), was);
        // Centrar lo seleccionado: todos a la vez, sin descolocarse entre ellos.
        d.select_rect(0, 0, 8, 1, SelectMode::Replace);
        assert!(d.center_in(&[l], 0, (0, 2), false, true, 1).unwrap());
        let y = painted(&d)[0][0].1;
        assert!(y == 3 || y == 4);
        assert_eq!(painted(&d), [[(0, y)], [(1, y)], [(2, y)]]);
        d.sprite.validate().unwrap();
    }

    #[test]
    fn locked_layers_stay_and_groups_stand_for_their_children() {
        let (mut d, a, b) = two_layers();
        let g = d.layer_add(Some(b), true);
        for l in [a, b] {
            let i = d.sprite.layer_index(l).unwrap();
            d.sprite.s.layers[i].parent = Some(g);
        }
        assert_eq!(d.editable(&[g]).unwrap(), [a, b]);
        let i = d.sprite.layer_index(a).unwrap();
        d.sprite.s.layers[i].locked = true;
        assert_eq!(d.editable(&[a, b]).unwrap(), [b]);
        assert!(d.editable(&[a]).is_err());
    }

    #[test]
    fn pasting_layers_puts_each_in_its_own() {
        let (mut d, a, b) = two_layers();
        d.select_rect(0, 0, 4, 4, SelectMode::Replace);
        let imgs: Vec<Image> = [a, b].iter().map(|&l| d.copy_selection(l, 0).1).collect();
        let n = d.history.undo.len();
        // En sus capas.
        d.paste(vec![(a, imgs[0].clone()), (b, imgs[1].clone())], 0, 1, 4, 4).unwrap();
        d.float_drop();
        assert_eq!((at(&d, a, 5, 5), at(&d, b, 6, 5)), (RED, BLUE));
        d.undo();
        // En capas nuevas: un solo paso, y deshacer las quita.
        let parts = vec![("Uno".to_string(), imgs[0].clone()), ("Dos".to_string(), imgs[1].clone())];
        let new = d.paste_as_layers(b, parts.clone(), 0, 1, 0, 4).unwrap();
        d.float_drop();
        assert_eq!(d.sprite.s.layers.iter().map(|l| l.id).collect::<Vec<_>>(), [a, b, new[0], new[1]]);
        assert_eq!((at(&d, new[0], 1, 5), at(&d, new[1], 2, 5)), (RED, BLUE));
        assert_eq!(d.history.undo.len(), n + 1);
        d.undo();
        assert_eq!(d.sprite.s.layers.len(), 2);
        d.redo();
        assert_eq!(at(&d, new[1], 2, 5), BLUE);
        d.undo();
        // Cancelar tampoco las deja.
        d.paste_as_layers(b, parts, 0, 1, 0, 4).unwrap();
        d.float_cancel();
        assert_eq!(d.sprite.s.layers.len(), 2);
    }
}
