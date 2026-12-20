//! «Convertir en frames»: cuece un movimiento en frames nuevos del sprite. El
//! frame de partida se compone, se mueve, se gira y se escala en cada
//! instante, con la posición redondeada a píxel entero, y los resultados van a
//! una capa nueva al final de la animación, con una etiqueta.

use crate::document::{Document, Error};
use crate::history::{Entry, Op};
use crate::model::{Cel, Frame, FrameIdx, Image, ImageId, Sprite, Tag};
use crate::motion::{Motion, Pose};
use crate::rotsprite::{self, Big};
use crate::model::Direction;

pub const MAX_FPS: u32 = 120;
/// Frames que se pueden cocer de una vez.
pub const MAX_FRAMES: u32 = 600;

/// Cuántos frames salen: duración × frames por segundo, redondeado.
pub fn frame_count(m: &Motion, fps: u32) -> u32 {
    ((m.duration * fps as f64).round() as u32).clamp(1, MAX_FRAMES)
}

/// El instante de cada frame. Si el movimiento no es de bucle, el último frame
/// es el final de la curva; si lo es, el final es el principio y no se repite.
pub fn frame_times(m: &Motion, fps: u32) -> Vec<f64> {
    let n = frame_count(m, fps);
    (0..n).map(|k| if m.looped || n == 1 { m.duration * k as f64 / n as f64 } else { m.duration * k as f64 / (n - 1) as f64 }).collect()
}

/// Lo que se desplaza un frame, en píxeles finos: posición redondeada a píxel entero.
fn shift(p: &Pose, sub: i32) -> (i32, i32) {
    ((p.x.round() as i32) * sub, (-p.y.round() as i32) * sub)
}

/// Las esquinas de `rect` (x0, y0, x1, y1 en píxeles finos) tras la pose.
fn moved_corners(rect: [f64; 4], pivot: [f64; 2], p: &Pose, sub: i32) -> [(f64, f64); 4] {
    let (dx, dy) = shift(p, sub);
    let (s, c) = p.rotation.to_radians().sin_cos();
    let [x0, y0, x1, y1] = rect;
    [(x0, y0), (x1, y0), (x0, y1), (x1, y1)].map(|(x, y)| {
        let (qx, qy) = ((x - pivot[0]) * p.scale_x, (y - pivot[1]) * p.scale_y);
        (pivot[0] + qx * c - qy * s + dx as f64, pivot[1] + qx * s + qy * c + dy as f64)
    })
}

/// La caja de lo que está dibujado, o `None` si no hay nada.
fn content_box(img: &Image) -> Option<[u32; 4]> {
    let (mut x0, mut y0, mut x1, mut y1) = (u32::MAX, u32::MAX, 0, 0);
    for y in 0..img.height {
        for x in 0..img.width {
            if img.data[((y * img.width + x) * 4 + 3) as usize] != 0 {
                (x0, y0, x1, y1) = (x0.min(x), y0.min(y), x1.max(x + 1), y1.max(y + 1));
            }
        }
    }
    (x1 > x0).then_some([x0, y0, x1, y1])
}

/// El frame en una pose. `origin`: dónde queda el lienzo viejo dentro del nuevo.
///
/// Aquí está el giro de buena calidad: con ángulos que no son múltiplos de 90°
/// se toma el píxel de la imagen ampliada ×8 con Scale2x (RotSprite). Para
/// cambiarlo por otro método, basta con sustituir `smooth_source`.
fn pose_image(src: &Image, big: Option<&Big>, p: &Pose, pivot: [f64; 2], sub: i32, origin: (i32, i32), (w, h): (u32, u32)) -> Image {
    let (dx, dy) = shift(p, sub);
    let (s, c) = p.rotation.to_radians().sin_cos();
    let mut out = Image::new(w, h);
    let alpha = p.opacity.clamp(0.0, 1.0);
    if alpha <= 0.0 || p.scale_x == 0.0 || p.scale_y == 0.0 {
        return out;
    }
    let k = big.map_or(1.0, |b| b.w as f64 / src.width as f64);
    for oy in 0..h {
        for ox in 0..w {
            // Del lienzo nuevo hacia atrás: lo contrario de mover, girar y escalar.
            let (ax, ay) = (ox as f64 + 0.5 - origin.0 as f64 - pivot[0] - dx as f64, oy as f64 + 0.5 - origin.1 as f64 - pivot[1] - dy as f64);
            let (qx, qy) = ((ax * c + ay * s) / p.scale_x, (-ax * s + ay * c) / p.scale_y);
            let (sx, sy) = (qx + pivot[0], qy + pivot[1]);
            if sx < 0.0 || sy < 0.0 || sx >= src.width as f64 || sy >= src.height as f64 {
                continue;
            }
            let px = match big {
                Some(b) => b.get((sx * k) as u32, (sy * k) as u32),
                None => src.get(sx as i32, sy as i32).unwrap_or([0; 4]),
            };
            if px[3] == 0 {
                continue;
            }
            let a = (px[3] as f64 * alpha).round() as u8;
            out.set(ox as i32, oy as i32, [px[0], px[1], px[2], a]);
        }
    }
    out
}

/// La imagen ampliada para girar con buena calidad. Solo cuando el giro la necesita.
fn smooth_source(src: &Image, rotation: f64) -> Option<Big> {
    let a = rotation.rem_euclid(90.0);
    (a > 1e-4 && a < 90.0 - 1e-4).then(|| rotsprite::enlarge(src, rotsprite::BUDGET)).flatten()
}

pub struct Baked {
    /// El primer frame nuevo.
    pub first: FrameIdx,
    pub count: u32,
}

impl Document {
    /// Cuece el movimiento `i` a partir del frame `frame`: añade `n = duración × fps`
    /// frames al final, en una capa nueva, con una etiqueta. Un solo paso de deshacer.
    pub fn motion_bake(&mut self, i: usize, frame: FrameIdx, fps: u32) -> Result<Baked, Error> {
        let Some(m) = self.sprite.s.motions.get(i).cloned() else { return Err(Error::Invalid("Ese movimiento no existe.".into())) };
        if frame as usize >= self.sprite.s.frames.len() {
            return Err(Error::Invalid("Ese frame no existe.".into()));
        }
        if !(1..=MAX_FPS).contains(&fps) {
            return Err(Error::Invalid(format!("Los frames por segundo tienen que estar entre 1 y {MAX_FPS}.")));
        }
        self.float_drop();
        let (sw, sh, sub) = (self.sprite.width, self.sprite.height, self.sprite.subdivision as i32);
        let mut data = Vec::new();
        self.render(frame, &mut data);
        let src = Image { width: sw, height: sh, data };
        let Some(bx) = content_box(&src) else { return Err(Error::Invalid("Ese frame está vacío: no hay nada que mover.".into())) };
        let rect = [bx[0] as f64, bx[1] as f64, bx[2] as f64, bx[3] as f64];
        let pivot = [m.pivot[0] * sw as f64, m.pivot[1] * sh as f64];
        let times = frame_times(&m, fps);
        let poses: Vec<Pose> = times.iter().map(|&t| m.pose(t)).collect();

        // Cuánto crece el lienzo para que no se corte nada, en píxeles enteros.
        let (mut minx, mut miny, mut maxx, mut maxy) = (0.0f64, 0.0f64, sw as f64, sh as f64);
        for p in &poses {
            for (x, y) in moved_corners(rect, pivot, p, sub) {
                (minx, miny, maxx, maxy) = (minx.min(x), miny.min(y), maxx.max(x), maxy.max(y));
            }
        }
        let grow = |v: f64| (v / sub as f64 - 1e-9).ceil().max(0.0) as i32;
        let (left, top) = (grow(-minx), grow(-miny));
        let (right, bottom) = (grow(maxx - sw as f64), grow(maxy - sh as f64));
        let (pw, ph) = (sw as i32 / sub + left + right, sh as i32 / sub + top + bottom);
        if pw > 16384 || ph > 16384 {
            return Err(Error::Invalid("El movimiento se sale tanto del lienzo que no cabe: el lienzo pasaría de 16384 píxeles.".into()));
        }
        let (nw, nh) = ((pw * sub) as u32, (ph * sub) as u32);
        let origin = (left * sub, top * sub);

        // Los frames, uno por instante.
        let mut big: Option<Big> = None;
        let mut images: Vec<(ImageId, Image)> = Vec::new();
        for p in &poses {
            let smooth = smooth_source(&src, p.rotation);
            let b = match &smooth {
                Some(_) => smooth.as_ref(),
                None => None,
            };
            if b.is_some() && big.is_none() {
                big = rotsprite::enlarge(&src, rotsprite::BUDGET);
            }
            let img = pose_image(&src, if b.is_some() { big.as_ref() } else { None }, p, pivot, sub, origin, (nw, nh));
            images.push((self.ids.next_id(), img));
        }
        let tag_uuid = self.ids.uuid();

        let before = Box::new(self.sprite.clone());
        let layer = self.insert_layer(None, false, format!("Movimiento: {}", m.name));
        let sp: &mut Sprite = &mut self.sprite;
        if (left, top, right, bottom) != (0, 0, 0, 0) {
            let (dx, dy) = (left * sub, top * sub);
            crate::reference::all(&mut sp.s).for_each(|r| r.shift(dx as f64, dy as f64));
            let tiles = crate::tilemap::take_tiles(sp);
            let offs = crate::cels::image_offsets(sp);
            for (id, img) in sp.images.iter_mut() {
                let (ox, oy) = offs.get(id).copied().unwrap_or((0, 0));
                let (out, o) = crate::cels::reframe(img, (ox + dx, oy + dy), nw, nh);
                *img = out;
                crate::cels::place(&mut sp.s, *id, o);
            }
            sp.width = nw;
            sp.height = nh;
            crate::tilemap::put_tiles(sp, tiles);
        }
        let first = sp.s.frames.len() as u32;
        let ms = ((1000.0 / fps as f64).round() as u16).max(1);
        for (k, (id, img)) in images.into_iter().enumerate() {
            sp.s.frames.push(Frame { duration_ms: ms });
            sp.images.insert(id, img);
            sp.s.cels.insert((layer, first + k as u32), Cel { image: id, x: 0, y: 0, opacity: 255 });
        }
        let count = poses.len() as u32;
        let color = [216, 182, 74, 255];
        sp.s.tags.push(Tag { uuid: tag_uuid, name: m.name.clone(), from: first, to: first + count - 1, direction: Direction::Forward, repeat: 0, color });
        sp.selection = None;
        let after = Box::new(self.sprite.clone());
        self.history.push(Entry { label: "convertir movimiento en frames".into(), ops: vec![Op::Sprite { before, after }] });
        self.changed();
        Ok(Baked { first, count })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::ColorMode;
    use crate::motion::{preset, Key, Params, Prop, Track};
    use crate::Background;

    /// Un sprite de 8×8 con un cuadrado rojo de 2×2 en el centro.
    fn doc() -> Document {
        let mut d = Document::new(8, 8, ColorMode::Rgba, Background::Transparent, 1, 3).unwrap();
        let l = d.sprite.s.layers[0].id;
        let px: Vec<(i32, i32, [u8; 4])> = (3..5).flat_map(|y| (3..5).map(move |x| (x, y, [255, 0, 0, 255]))).collect();
        d.set_pixels(l, 0, &px, "cuadrado").unwrap();
        d
    }

    fn pixels(d: &Document, f: u32) -> Vec<(i32, i32)> {
        let mut out = Vec::new();
        d.render(f, &mut out);
        let w = d.sprite.width as i32;
        (0..out.len() / 4).filter(|&i| out[i * 4 + 3] != 0).map(|i| (i as i32 % w, i as i32 / w)).collect()
    }

    #[test]
    fn frame_count_is_duration_times_fps_in_one_undo_step() {
        let mut d = doc();
        let m = preset("jump", Params { height: 6.0, distance: 0.0, duration: 0.5, squash: 0.0, ..Params::defaults("jump") }).unwrap();
        d.motion_add(m).unwrap();
        let steps = d.history.undo.len();
        let b = d.motion_bake(0, 0, 12).unwrap();
        assert_eq!((b.first, b.count), (1, 6));
        assert_eq!(d.sprite.s.frames.len(), 7);
        assert_eq!(d.history.undo.len(), steps + 1);
        assert_eq!(d.sprite.s.frames[1].duration_ms, 83);
        let t = d.sprite.s.tags.last().unwrap();
        assert_eq!((t.name.as_str(), t.from, t.to), ("Saltar", 1, 6));
        // El lienzo crece hacia arriba lo justo para que quepa el salto (el cuadrado empieza en la fila 3 y sube 6), sin tocar los lados.
        assert_eq!((d.sprite.width, d.sprite.height), (8, 11));
        // El primer frame cocido es el original, 3 filas más abajo.
        let mut a = pixels(&d, 1);
        a.sort();
        assert_eq!(a, [(3, 6), (3, 7), (4, 6), (4, 7)]);
        // En el pico sube 6 píxeles, hasta la primera fila.
        let top = (1..=6).map(|f| pixels(&d, f).iter().map(|p| p.1).min().unwrap()).min().unwrap();
        assert_eq!(top, 0);
        // Un solo deshacer lo quita todo.
        d.undo();
        assert_eq!((d.sprite.s.frames.len(), d.sprite.width, d.sprite.height, d.sprite.s.layers.len()), (1, 8, 8, 1));
        assert!(d.sprite.s.tags.is_empty());
        d.redo();
        assert_eq!((d.sprite.s.frames.len(), d.sprite.height), (7, 11));
    }

    #[test]
    fn positions_round_to_whole_pixels_and_rotation_keeps_the_colors() {
        let mut d = doc();
        let x = Track { prop: Prop::X, keys: vec![Key::linear(0.0, 0.0), Key::linear(1.0, 2.6)] };
        let m = Motion { id: String::new(), name: "mover".into(), duration: 1.0, looped: false, pivot: [0.5, 0.5], tracks: vec![x] };
        d.motion_add(m).unwrap();
        let b = d.motion_bake(0, 0, 2).unwrap();
        assert_eq!(b.count, 2);
        // 2.6 px → 3 px a la derecha; el cuadrado todavía cabe, así que el lienzo no crece.
        assert_eq!(d.sprite.width, 8);
        let mut last = pixels(&d, 2);
        last.sort();
        assert_eq!(last, [(6, 3), (6, 4), (7, 3), (7, 4)]);
        // Un giro de 45°: solo salen los colores que había (más transparente) y no se pierde el cuadrado.
        let mut d = doc();
        let r = Track { prop: Prop::Rotation, keys: vec![Key::linear(0.0, 45.0), Key::linear(1.0, 45.0)] };
        d.motion_add(Motion { id: String::new(), name: "girar".into(), duration: 1.0, looped: false, pivot: [0.5, 0.5], tracks: vec![r] }).unwrap();
        d.motion_bake(0, 0, 1).unwrap();
        let mut out = Vec::new();
        d.render(1, &mut out);
        let colors: std::collections::BTreeSet<[u8; 4]> = out.chunks(4).filter(|p| p[3] != 0).map(|p| [p[0], p[1], p[2], p[3]]).collect();
        assert_eq!(colors.into_iter().collect::<Vec<_>>(), [[255, 0, 0, 255]]);
        assert!(pixels(&d, 1).len() >= 3);
    }

    #[test]
    fn errors_leave_the_sprite_alone() {
        let mut d = doc();
        assert!(d.motion_bake(0, 0, 12).is_err());
        d.motion_add_preset("jump", Params::defaults("jump")).unwrap();
        assert!(d.motion_bake(0, 0, 0).is_err());
        assert!(d.motion_bake(0, 9, 12).is_err());
        let steps = d.history.undo.len();
        let mut empty = Document::new(4, 4, ColorMode::Rgba, Background::Transparent, 1, 3).unwrap();
        empty.motion_add_preset("fade", Params::defaults("fade")).unwrap();
        assert!(empty.motion_bake(0, 0, 12).is_err());
        assert_eq!(d.history.undo.len(), steps);
        assert_eq!(d.sprite.s.frames.len(), 1);
    }
}
