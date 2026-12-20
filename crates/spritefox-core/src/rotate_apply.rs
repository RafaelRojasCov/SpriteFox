//! «Girar sin perder calidad…» sobre el documento: la vista previa y la
//! comparación (que no tocan nada), aplicar el giro y crear las direcciones.
//!
//! Siempre se gira desde lo que hay en el documento: mientras el diálogo está
//! abierto no se escribe nada, así que el daño no se acumula.

use crate::document::{shift_frames, Document, Error};
use crate::history::{diff_tiles, Entry, Op};
use crate::model::*;
use crate::selection::{fit_normals, turn_vector, Transform};
use crate::rotate_hq::{detect_scale, recommend, Advice, Cleanup, Method, Prepared, Scale, METHODS};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize)]
pub struct RotateOpts {
    pub angle: f32,
    pub method: Method,
    #[serde(default)]
    pub cleanup: Cleanup,
    /// En píxeles finos del lienzo; por defecto, el centro de lo que se gira.
    #[serde(default)]
    pub pivot: Option<(f32, f32)>,
    /// Si el dibujo es una ampliación entera, girarlo en su tamaño real.
    #[serde(default)]
    pub real: bool,
}

/// Lo que se gira: un recorte cuadrado, centrado en el pivote, por capa.
struct Plan {
    /// Esquina del recorte, en coordenadas del lienzo.
    origin: (i32, i32),
    side: u32,
    /// Pivote dentro del recorte.
    pivot: (f32, f32),
    /// Radio de lo que se gira, sin margen.
    radius: f32,
    layers: Vec<(LayerId, Image)>,
    /// El mapa de normales de cada capa, si lo tiene en este frame: su cel y su recorte.
    maps: Vec<Option<(Cel, Image)>>,
    /// Si lo que se gira es una ampliación entera, en coordenadas del lienzo.
    scale: Option<Scale>,
}

impl Plan {
    /// El recorte del mapa de normales de la capa `i`, girado con sus vectores y
    /// con normal justo donde el dibujo girado (`turned`) es opaco.
    fn turn_map(&self, i: usize, turned: &Image, o: &RotateOpts, angle: f32) -> Option<Image> {
        let (_, win) = self.maps[i].as_ref()?;
        let mut m = self.turn(&Prepared::new(win), win, &RotateOpts { angle, ..*o }, Method::Nearest);
        let t = Transform::at(0, 0, 1, 1);
        for px in m.data.chunks_exact_mut(4).filter(|p| p[3] != 0) {
            let v = turn_vector([px[0], px[1], px[2], px[3]], &Transform { angle, ..t });
            px.copy_from_slice(&v);
        }
        fit_normals(&mut m, turned, None);
        Some(m)
    }

    /// Gira un recorte. En su tamaño real: se reduce, se gira y se vuelve a ampliar.
    fn turn(&self, prep: &Prepared, win: &Image, o: &RotateOpts, method: Method) -> Image {
        let Some(sc) = self.scale.filter(|_| o.real) else { return prep.rotate(o.angle, self.pivot, method, o.cleanup) };
        let k = sc.k as i32;
        let (rw, rh) = ((sc.x1 - sc.x0) / k, (sc.y1 - sc.y0) / k);
        let (ox, oy) = (sc.x0 - self.origin.0, sc.y0 - self.origin.1);
        let small = Image::from_fn_rgba(rw as u32, rh as u32, |i, j| win.get(ox + i * k, oy + j * k).unwrap_or(TRANSPARENT));
        let pr = ((self.pivot.0 - ox as f32) / k as f32, (self.pivot.1 - oy as f32) / k as f32);
        let radius = [(0, 0), (rw, 0), (0, rh), (rw, rh)].iter().map(|&(x, y)| ((x as f32 - pr.0).powi(2) + (y as f32 - pr.1).powi(2)).sqrt()).fold(0.0, f32::max);
        let r = radius.ceil() as i32 + 1;
        let (wx, wy) = (pr.0.floor() as i32 - r, pr.1.floor() as i32 - r);
        let side = (2 * r + 1) as u32;
        let square = Image::from_fn_rgba(side, side, |i, j| small.get(wx + i, wy + j).unwrap_or(TRANSPARENT));
        let turned = Prepared::new(&square).rotate(o.angle, (pr.0 - wx as f32, pr.1 - wy as f32), method, o.cleanup);
        Image::from_fn_rgba(win.width, win.height, |i, j| turned.get((i - ox).div_euclid(k) - wx, (j - oy).div_euclid(k) - wy).unwrap_or(TRANSPARENT))
    }
}

#[derive(Serialize)]
pub struct Preview {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
    /// Una por método, en el orden de `METHODS`.
    pub images: Vec<Vec<u8>>,
    pub advice: Advice,
    /// k, si el dibujo es una ampliación entera ×k; 0 si no.
    pub scale: u32,
}

impl Document {
    /// Los cels que se giran: de las capas de imagen elegidas en las que se
    /// puede dibujar, los del frame (uno por imagen, aunque estén vinculados).
    fn rotate_cels(&self, layers: &[LayerId], frame: FrameIdx) -> Result<Vec<(LayerId, Cel)>, Error> {
        // Un mapa de normales se gira con su capa de dibujo.
        let layers = self.sprite.follow_bases(layers);
        let editable: Vec<LayerId> = self.editable(&layers)?.into_iter().filter(|&l| self.sprite.layer(l).is_some_and(|l| l.kind == LayerKind::Image)).collect();
        if editable.is_empty() {
            return Err(Error::NotImage);
        }
        Ok(self.cels_in(&editable, frame, (frame, frame)).into_iter().map(|at| (at.0, self.sprite.s.cels[&at])).collect())
    }

    /// Lo seleccionado de un cel, del tamaño del lienzo.
    fn rotate_view(&self, c: Cel) -> Image {
        let (w, h) = (self.sprite.width, self.sprite.height);
        let img = &self.sprite.images[&c.image];
        let sel = self.sprite.selection.as_ref();
        Image::from_fn_rgba(w, h, |x, y| {
            if sel.is_some_and(|m| !m.contains(x, y)) {
                return TRANSPARENT;
            }
            img.get(x - c.x, y - c.y).unwrap_or(TRANSPARENT)
        })
    }

    fn window_of(v: &Image, origin: (i32, i32), side: u32) -> Image {
        Image::from_fn_rgba(side, side, |i, j| v.get(origin.0 + i, origin.1 + j).unwrap_or(TRANSPARENT))
    }

    fn rotate_plan(&self, layers: &[LayerId], frame: FrameIdx, pivot: Option<(f32, f32)>) -> Result<Option<Plan>, Error> {
        if frame as usize >= self.sprite.s.frames.len() {
            return Err(Error::Invalid("Ese frame no existe.".into()));
        }
        let views: Vec<(LayerId, Image)> = self.rotate_cels(layers, frame)?.into_iter().map(|(l, c)| (l, self.rotate_view(c))).collect();
        let w = self.sprite.width as i32;
        let (mut x0, mut y0, mut x1, mut y1) = (i32::MAX, i32::MAX, i32::MIN, i32::MIN);
        for (_, v) in &views {
            for (i, p) in v.data.chunks_exact(4).enumerate() {
                if p[3] != 0 {
                    let (x, y) = (i as i32 % w, i as i32 / w);
                    (x0, y0, x1, y1) = (x0.min(x), y0.min(y), x1.max(x + 1), y1.max(y + 1));
                }
            }
        }
        if x0 == i32::MAX {
            return Ok(None);
        }
        let pivot = pivot.unwrap_or(((x0 + x1) as f32 / 2.0, (y0 + y1) as f32 / 2.0));
        let radius = [(x0, y0), (x1, y0), (x0, y1), (x1, y1)].iter().map(|&(x, y)| ((x as f32 - pivot.0).powi(2) + (y as f32 - pivot.1).powi(2)).sqrt()).fold(0.0, f32::max);
        let r = radius.ceil() as i32 + 1;
        let origin = (pivot.0.floor() as i32 - r, pivot.1.floor() as i32 - r);
        let side = (2 * r + 1) as u32;
        if (side as u64) * (side as u64) > 1 << 24 {
            return Err(Error::Invalid("Es demasiado grande para girarlo con calidad.".into()));
        }
        let scale = detect_scale(&views.iter().map(|v| &v.1).collect::<Vec<_>>());
        let maps = views
            .iter()
            .map(|(l, _)| {
                let c = *self.sprite.normals_of(*l).and_then(|m| self.sprite.s.cels.get(&(m, frame)))?;
                Some((c, Self::window_of(&self.rotate_view(c), origin, side)))
            })
            .collect();
        let layers = views
            .into_iter()
            .map(|(l, v)| (l, Self::window_of(&v, origin, side)))
            .collect();
        Ok(Some(Plan { origin, side, pivot: (pivot.0 - origin.0 as f32, pivot.1 - origin.1 as f32), radius, layers, maps, scale }))
    }

    /// Cómo queda con cada método (en el orden de `METHODS`) y cuál se recomienda.
    /// No cambia nada. None si no hay nada que girar.
    pub fn rotate_hq_preview(&self, layers: &[LayerId], frame: FrameIdx, o: &RotateOpts) -> Result<Option<Preview>, Error> {
        if !o.angle.is_finite() {
            return Err(Error::Invalid("Ángulo no válido.".into()));
        }
        let Some(plan) = self.rotate_plan(layers, frame, o.pivot)? else { return Ok(None) };
        let prepared: Vec<Prepared> = plan.layers.iter().map(|(_, w)| Prepared::new(w)).collect();
        let n = (plan.side * plan.side) as usize;
        let mut images = Vec::new();
        for m in METHODS {
            // De abajo arriba: lo opaco de arriba tapa.
            let mut out = vec![0u8; n * 4];
            for (p, (_, win)) in prepared.iter().zip(&plan.layers) {
                let r = plan.turn(p, win, o, m);
                for (dst, src) in out.chunks_exact_mut(4).zip(r.data.chunks_exact(4)) {
                    if src[3] != 0 {
                        dst.copy_from_slice(src);
                    }
                }
            }
            images.push(out);
        }
        let mut merged = Image::new(plan.side, plan.side);
        for (_, w) in &plan.layers {
            for (dst, src) in merged.data.chunks_exact_mut(4).zip(w.data.chunks_exact(4)) {
                if src[3] != 0 {
                    dst.copy_from_slice(src);
                }
            }
        }
        let advice = recommend(&merged, o.angle);
        Ok(Some(Preview { x: plan.origin.0, y: plan.origin.1, w: plan.side, h: plan.side, images, advice, scale: plan.scale.map_or(0, |s| s.k) }))
    }

    /// Gira lo seleccionado (o el cel entero) de esas capas en un solo paso.
    /// False si no había nada que girar.
    pub fn rotate_hq_apply(&mut self, layers: &[LayerId], frame: FrameIdx, o: &RotateOpts) -> Result<bool, Error> {
        if !o.angle.is_finite() {
            return Err(Error::Invalid("Ángulo no válido.".into()));
        }
        self.float_drop();
        let Some(plan) = self.rotate_plan(layers, frame, o.pivot)? else { return Ok(false) };
        let cels = self.rotate_cels(layers, frame)?;
        let (cw, ch) = (self.sprite.width as i32, self.sprite.height as i32);
        let sel = self.sprite.selection.clone();
        let mut ops = Vec::new();
        for (i, ((layer, win), (l2, c))) in plan.layers.iter().zip(&cels).enumerate() {
            debug_assert_eq!(layer, l2);
            let turned = plan.turn(&Prepared::new(win), win, o, o.method);
            let map = plan.turn_map(i, &turned, o, o.angle).zip(plan.maps[i].as_ref().map(|m| m.0));
            for (turned, c) in std::iter::once((turned, *c)).chain(map) {
                let before = self.sprite.images[&c.image].clone();
                let img = self.sprite.images.get_mut(&c.image).unwrap();
                // Se levanta lo seleccionado (o lo del lienzo entero) y se deja lo girado.
                for y in 0..ch {
                    for x in 0..cw {
                        if sel.as_ref().is_none_or(|m| m.contains(x, y)) {
                            img.set(x - c.x, y - c.y, TRANSPARENT);
                        }
                    }
                }
                for j in 0..plan.side as i32 {
                    for i in 0..plan.side as i32 {
                        let (x, y) = (plan.origin.0 + i, plan.origin.1 + j);
                        let p = turned.get(i, j).unwrap();
                        if p[3] != 0 && x >= 0 && y >= 0 && x < cw && y < ch {
                            img.set(x - c.x, y - c.y, p);
                        }
                    }
                }
                let tiles = diff_tiles(&before, img);
                if !tiles.is_empty() {
                    ops.push(Op::Pixels { image: c.image, tiles });
                }
            }
        }
        // La selección gira con lo seleccionado.
        if let Some(m) = &sel {
            let mask = Image::from_fn_rgba(plan.side, plan.side, |i, j| if m.contains(plan.origin.0 + i, plan.origin.1 + j) { [0, 0, 0, 255] } else { TRANSPARENT });
            let turned = crate::rotate_hq::rotate(&mask, o.angle, plan.pivot, Method::Nearest, Cleanup::default());
            let after = Mask::from_fn(plan.origin.0, plan.origin.1, plan.side, plan.side, |x, y| turned.get(x - plan.origin.0, y - plan.origin.1).is_some_and(|p| p[3] != 0))
                .normalized(self.sprite.width, self.sprite.height);
            if after.as_ref() != Some(m) {
                self.last_selection = Some(m.clone());
                self.sprite.selection = after.clone();
                ops.push(Op::Selection { before: sel.clone(), after });
            }
        }
        if ops.is_empty() {
            return Ok(false);
        }
        self.history.push(Entry { label: "girar sin perder calidad".into(), ops });
        self.changed();
        Ok(true)
    }

    /// Crea `n` frames nuevos, uno por dirección (0°, 360°/n, …), cada uno girado
    /// desde el original y con su etiqueta. Con `grow`, el lienzo se agranda para
    /// que quepan todos. Todo en un solo paso. Devuelve el primer frame nuevo.
    pub fn rotate_hq_directions(&mut self, layers: &[LayerId], frame: FrameIdx, n: u32, grow: bool, o: &RotateOpts) -> Result<FrameIdx, Error> {
        if !(2..=64).contains(&n) {
            return Err(Error::Invalid("Elige entre 2 y 64 direcciones.".into()));
        }
        self.float_drop();
        let Some(plan) = self.rotate_plan(layers, frame, o.pivot)? else {
            return Err(Error::Invalid("No hay nada que girar.".into()));
        };
        let cels = self.rotate_cels(layers, frame)?;
        let sub = self.sprite.subdivision.max(1) as i32;
        let (cw, ch) = (self.sprite.width as i32, self.sprite.height as i32);
        // Margen que hace falta por cada lado, en píxeles enteros.
        let (px, py) = (plan.pivot.0 + plan.origin.0 as f32, plan.pivot.1 + plan.origin.1 as f32);
        let need = |d: f32| ((d.ceil() as i32).max(0) + sub - 1) / sub;
        let (gl, gt, gr, gb) = if grow {
            let r = plan.radius;
            (need(r - px), need(r - py), need(px + r - cw as f32), need(py + r - ch as f32))
        } else {
            (0, 0, 0, 0)
        };
        let (nw, nh) = (cw / sub + gl + gr, ch / sub + gt + gb);
        if !(1..=16384).contains(&nw) || !(1..=16384).contains(&nh) {
            return Err(Error::Invalid("El lienzo resultante tiene que medir entre 1 y 16384 píxeles.".into()));
        }
        let (dx, dy) = (gl * sub, gt * sub);
        let (fw, fh) = ((nw * sub) as u32, (nh * sub) as u32);
        let at = frame + 1;
        let duration_ms = self.sprite.s.frames[frame as usize].duration_ms;
        let ids: Vec<Vec<ImageId>> = (0..n).map(|_| cels.iter().map(|_| self.ids.next_id()).collect()).collect();
        let map_ids: Vec<Vec<ImageId>> = (0..n).map(|_| cels.iter().map(|_| self.ids.next_id()).collect()).collect();
        let map_layers: Vec<Option<LayerId>> = cels.iter().map(|(l, _)| self.sprite.normals_of(*l)).collect();
        let uuids: Vec<String> = (0..n).map(|_| self.ids.uuid()).collect();
        // Cada dirección, de un original que no cambia.
        let prepared: Vec<Prepared> = plan.layers.iter().map(|(_, w)| Prepared::new(w)).collect();
        let step = 360.0 / n as f32;
        let colors: [Rgba; 4] = [[111, 207, 106, 255], [196, 105, 58, 255], [113, 161, 208, 255], [216, 182, 74, 255]];
        let tags0 = self.sprite.s.tags.len();
        self.whole("crear giros", |sp| {
            if grow && (gl, gt, gr, gb) != (0, 0, 0, 0) {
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
            }
            shift_frames(sp, at, n as i32);
            for k in 0..n {
                let angle = o.angle + step * k as f32;
                sp.s.frames.insert((at + k) as usize, Frame { duration_ms });
                for (i, (((layer, win), (_, c)), (p, id))) in plan.layers.iter().zip(&cels).zip(prepared.iter().zip(&ids[k as usize])).enumerate() {
                    let turned = plan.turn(p, win, &RotateOpts { angle, ..*o }, o.method);
                    // Cada capa y, si lo tiene, su mapa de normales (con los vectores girados).
                    let map = plan.turn_map(i, &turned, o, angle).zip(map_layers[i]).zip(plan.maps[i].as_ref());
                    let pieces = std::iter::once((turned, *layer, *id, c.opacity)).chain(map.map(|((m, l), (mc, _))| (m, l, map_ids[k as usize][i], mc.opacity)));
                    for (turned, layer, id, opacity) in pieces {
                        let mut img = Image::new(fw, fh);
                        for j in 0..plan.side as i32 {
                            for i in 0..plan.side as i32 {
                                let q = turned.get(i, j).unwrap();
                                if q[3] != 0 {
                                    img.set(plan.origin.0 + dx + i, plan.origin.1 + dy + j, q);
                                }
                            }
                        }
                        sp.images.insert(id, img);
                        sp.s.cels.insert((layer, at + k), Cel { image: id, x: 0, y: 0, opacity });
                    }
                }
                let deg = (angle.rem_euclid(360.0) * 100.0).round() / 100.0;
                sp.s.tags.push(Tag {
                    uuid: uuids[k as usize].clone(),
                    name: format!("Giro {deg}°"),
                    from: at + k,
                    to: at + k,
                    direction: Direction::Forward,
                    repeat: 0,
                    color: colors[(tags0 + k as usize) % colors.len()],
                });
            }
        });
        // `whole` guarda las imágenes nuevas dentro del sprite; hay que registrarlas para rehacer.
        Ok(at)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::{Background, Document, LayerProps, StrokeSettings};

    const RED: Rgba = [200, 30, 30, 255];
    const BLUE: Rgba = [30, 60, 200, 255];

    fn doc(mode: ColorMode, size: u32) -> (Document, LayerId) {
        let d = Document::new(size, size, mode, Background::Transparent, 1, 7).unwrap();
        let l = d.sprite.s.layers[0].id;
        (d, l)
    }

    fn dot(d: &mut Document, l: LayerId, x: i32, y: i32, color: Rgba) {
        d.stroke_begin(l, 0, StrokeSettings { color, ..Default::default() }, x, y).unwrap();
        d.stroke_end();
    }

    fn at(d: &Document, l: LayerId, f: FrameIdx, x: i32, y: i32) -> Rgba {
        let c = d.sprite.s.cels[&(l, f)];
        d.sprite.images[&c.image].get(x - c.x, y - c.y).unwrap_or(TRANSPARENT)
    }

    fn opts(angle: f32, method: Method) -> RotateOpts {
        RotateOpts { angle, method, cleanup: Cleanup::default(), pivot: None, real: false }
    }

    fn colors(d: &Document, l: LayerId, f: FrameIdx) -> std::collections::BTreeSet<Rgba> {
        let c = d.sprite.s.cels[&(l, f)];
        d.sprite.images[&c.image].data.chunks_exact(4).filter(|p| p[3] != 0).map(|p| [p[0], p[1], p[2], p[3]]).collect()
    }

    fn picture() -> (Document, LayerId) {
        let (mut d, l) = doc(ColorMode::Rgba, 24);
        for y in 8..16 {
            for x in 6..18 {
                dot(&mut d, l, x, y, if (x + y) % 3 == 0 { BLUE } else { RED });
            }
        }
        (d, l)
    }

    #[test]
    fn apply_is_one_undo_step_and_cancel_changes_nothing() {
        let (mut d, l) = picture();
        let before = d.sprite.images[&d.sprite.s.cels[&(l, 0)].image].clone();
        let depth = d.history.undo.len();
        // Ver la vista previa, con cualquier ángulo, no escribe nada.
        for a in [10.0, 33.0, 77.0] {
            let p = d.rotate_hq_preview(&[l], 0, &opts(a, Method::Shear)).unwrap().unwrap();
            assert_eq!(p.images.len(), 5);
        }
        assert_eq!((d.history.undo.len(), d.sprite.images[&d.sprite.s.cels[&(l, 0)].image].clone()), (depth, before.clone()));
        assert!(d.rotate_hq_apply(&[l], 0, &opts(30.0, Method::Dominant)).unwrap());
        assert_eq!(d.history.undo.len(), depth + 1);
        assert_ne!(d.sprite.images[&d.sprite.s.cels[&(l, 0)].image], before);
        assert_eq!(d.undo().as_deref(), Some("girar sin perder calidad"));
        assert_eq!(d.sprite.images[&d.sprite.s.cels[&(l, 0)].image], before);
        d.redo();
        assert_ne!(d.sprite.images[&d.sprite.s.cels[&(l, 0)].image], before);
    }

    #[test]
    fn the_selection_rotates_and_the_rest_stays() {
        let (mut d, l) = picture();
        dot(&mut d, l, 1, 1, RED);
        d.select_rect(5, 7, 14, 10, SelectMode::Replace);
        assert!(d.rotate_hq_apply(&[l], 0, &opts(90.0, Method::Rotsprite)).unwrap());
        // Lo de fuera de la selección no se mueve.
        assert_eq!(at(&d, l, 0, 1, 1), RED);
        // El rectángulo de 12×8 pasa a 8×12 alrededor de su centro.
        assert_ne!(at(&d, l, 0, 12, 6), TRANSPARENT);
        assert_eq!(at(&d, l, 0, 6, 12), TRANSPARENT);
        let m = d.selection().unwrap();
        assert_eq!((m.w, m.h), (10, 14));
        d.undo();
        assert_eq!(d.selection().map(|m| (m.w, m.h)), Some((14, 10)));
    }

    #[test]
    fn quarter_turn_of_the_whole_cel_is_lossless() {
        let (mut d, l) = picture();
        let img = d.sprite.images[&d.sprite.s.cels[&(l, 0)].image].clone();
        for _ in 0..4 {
            d.rotate_hq_apply(&[l], 0, &opts(90.0, Method::Dominant)).unwrap();
        }
        // El centro del contenido no está en el del lienzo: vuelve igual.
        assert_eq!(d.sprite.images[&d.sprite.s.cels[&(l, 0)].image], img);
    }

    #[test]
    fn locked_layers_say_so_and_nothing_changes() {
        let (mut d, l) = picture();
        d.layer_set(l, LayerProps { locked: Some(true), ..Default::default() }).unwrap();
        assert_eq!(d.rotate_hq_apply(&[l], 0, &opts(30.0, Method::Shear)), Err(Error::Locked));
        assert_eq!(d.rotate_hq_preview(&[l], 0, &opts(30.0, Method::Shear)).err(), Some(Error::Locked));
    }

    #[test]
    fn indexed_and_gray_never_leave_their_colors() {
        for mode in [ColorMode::Indexed, ColorMode::Grayscale] {
            let (mut d, l) = doc(mode, 24);
            for y in 8..16 {
                for x in 6..18 {
                    let c = if (x + y) % 3 == 0 { [255, 255, 255, 255] } else { [0, 0, 0, 255] };
                    dot(&mut d, l, x, y, c);
                }
            }
            let input = colors(&d, l, 0);
            for m in crate::rotate_hq::METHODS {
                assert!(d.rotate_hq_apply(&[l], 0, &opts(37.0, m)).unwrap());
                assert!(colors(&d, l, 0).is_subset(&input), "{mode:?} {m:?}");
                d.undo();
            }
        }
    }

    #[test]
    fn eight_directions_are_eight_tagged_frames_in_one_step() {
        let (mut d, l) = picture();
        let depth = d.history.undo.len();
        let img = d.sprite.images[&d.sprite.s.cels[&(l, 0)].image].clone();
        let first = d.rotate_hq_directions(&[l], 0, 8, false, &opts(0.0, Method::Dominant)).unwrap();
        assert_eq!((first, d.sprite.s.frames.len(), d.sprite.s.tags.len(), d.history.undo.len()), (1, 9, 8, depth + 1));
        assert_eq!(d.sprite.s.tags[1].name, "Giro 45°");
        assert_eq!((d.sprite.s.tags[1].from, d.sprite.s.tags[1].to), (2, 2));
        // La dirección 0° es el original; las demás salen del original, no de la anterior.
        assert_eq!(d.sprite.images[&d.sprite.s.cels[&(l, 1)].image], img);
        let again = d.rotate_hq_preview(&[l], 0, &opts(45.0, Method::Dominant)).unwrap().unwrap();
        let c = d.sprite.s.cels[&(l, 2)];
        let got = &d.sprite.images[&c.image];
        let (ox, oy) = (again.x, again.y);
        for j in 0..again.h as i32 {
            for i in 0..again.w as i32 {
                let k = ((j as u32 * again.w + i as u32) * 4) as usize;
                let want = &again.images[3][k..k + 4];
                let have = got.get(ox + i, oy + j).unwrap_or(TRANSPARENT);
                if want[3] != 0 || have[3] != 0 {
                    assert_eq!(have, [want[0], want[1], want[2], want[3]]);
                }
            }
        }
        d.undo();
        assert_eq!((d.sprite.s.frames.len(), d.sprite.s.tags.len()), (1, 0));
        d.redo();
        assert_eq!(d.sprite.s.frames.len(), 9);
    }

    #[test]
    fn growing_the_canvas_makes_room_for_every_direction() {
        let (mut d, l) = doc(ColorMode::Rgba, 16);
        for y in 0..16 {
            for x in 0..16 {
                dot(&mut d, l, x, y, RED);
            }
        }
        let depth = d.history.undo.len();
        d.rotate_hq_directions(&[l], 0, 4, true, &opts(45.0, Method::Nearest)).unwrap();
        assert!(d.sprite.width > 16 && d.sprite.width == d.sprite.height);
        assert_eq!(d.history.undo.len(), depth + 1);
        // A 45° las esquinas llegan más lejos: el lienzo las recoge.
        let c = d.sprite.s.cels[&(l, 1)];
        let img = &d.sprite.images[&c.image];
        let lit = img.data.chunks_exact(4).filter(|p| p[3] != 0).count();
        assert!(lit >= 200, "{lit}");
        d.undo();
        assert_eq!((d.sprite.width, d.sprite.s.frames.len()), (16, 1));
    }

    #[test]
    fn the_free_transform_accepts_the_new_methods_and_keeps_the_colors() {
        for m in [Method::Shear, Method::Dominant, Method::Edges] {
            let (mut d, l) = picture();
            let input = colors(&d, l, 0);
            d.select_rect(4, 6, 16, 12, SelectMode::Replace);
            d.float_begin(&[l], 0, false).unwrap();
            let t = d.floating().unwrap();
            d.float_set(crate::Transform { angle: 33.0, hq: Some(m), ..t }).unwrap();
            let out = colors(&d, l, 0);
            assert!(!out.is_empty() && out.is_subset(&input), "{m:?}");
            let steps = d.history.undo.len();
            d.float_drop();
            assert_eq!(d.history.undo.len(), steps + 1);
        }
    }

    /// Un documento de `size` con `art` (16×16) ampliado ×`k` a partir de (at, at).
    fn enlarged(size: u32, k: i32, at: i32) -> (Document, LayerId) {
        let (mut d, l) = doc(ColorMode::Rgba, size);
        dot(&mut d, l, 0, 0, RED);
        let id = d.sprite.s.cels[&(l, 0)].image;
        let img = d.sprite.images.get_mut(&id).unwrap();
        img.set(0, 0, TRANSPARENT);
        for y in 0..16 {
            for x in 0..16 {
                let c = match (x * 5 + y * 3 + x * y) % 4 {
                    0 => RED,
                    1 => BLUE,
                    2 => [20, 180, 60, 255],
                    _ => TRANSPARENT,
                };
                for j in 0..k {
                    for i in 0..k {
                        img.set(at + x * k + i, at + y * k + j, c);
                    }
                }
            }
        }
        (d, l)
    }

    #[test]
    fn an_enlarged_sprite_is_detected_and_turned_at_its_real_size() {
        let (mut big, lb) = enlarged(512, 16, 128);
        let (mut small, ls) = enlarged(32, 1, 8);
        let p = big.rotate_hq_preview(&[lb], 0, &opts(33.0, Method::Edges)).unwrap().unwrap();
        assert_eq!(p.scale, 16);
        assert_eq!(small.rotate_hq_preview(&[ls], 0, &opts(33.0, Method::Edges)).unwrap().unwrap().scale, 0);
        let depth = big.history.undo.len();
        let real = RotateOpts { real: true, ..opts(33.0, Method::Edges) };
        assert!(big.rotate_hq_apply(&[lb], 0, &real).unwrap());
        assert_eq!(big.history.undo.len(), depth + 1);
        assert!(small.rotate_hq_apply(&[ls], 0, &opts(33.0, Method::Edges)).unwrap());
        // Cada píxel del de 16×16 girado es un bloque de 16×16 del grande.
        for y in 0..32 {
            for x in 0..32 {
                let want = at(&small, ls, 0, x, y);
                for (i, j) in [(0, 0), (15, 15), (7, 9)] {
                    assert_eq!(at(&big, lb, 0, x * 16 + i, y * 16 + j), want, "({x},{y})");
                }
            }
        }
        big.undo();
        assert_eq!(at(&big, lb, 0, 128, 128), at(&big, lb, 0, 128 + 15, 128 + 15));
        // Un sprite sin ampliar o de un solo color no avisa.
        let (mut flat, lf) = doc(ColorMode::Rgba, 64);
        for y in 10..40 {
            for x in 10..40 {
                dot(&mut flat, lf, x, y, RED);
            }
        }
        assert_eq!(flat.rotate_hq_preview(&[lf], 0, &opts(20.0, Method::Edges)).unwrap().unwrap().scale, 0);
    }

    /// Cada píxel opaco del dibujo tiene normal y ninguno transparente la tiene.
    fn matched(d: &Document, base: LayerId, map: LayerId, f: FrameIdx) -> bool {
        let (b, m) = (d.sprite.cel_on_canvas(base, f).unwrap(), d.sprite.cel_on_canvas(map, f).unwrap());
        b.data.chunks_exact(4).zip(m.data.chunks_exact(4)).all(|(b, m)| (b[3] != 0) == (m[3] != 0))
    }

    fn with_map() -> (Document, LayerId, LayerId) {
        let (mut d, l) = picture();
        let m = d.normals_create(l, 0, 0, &crate::normals::Params::default()).unwrap();
        (d, l, m)
    }

    #[test]
    fn the_normal_map_turns_with_its_layer_in_one_step_for_every_method() {
        for method in crate::rotate_hq::METHODS {
            let (mut d, l, m) = with_map();
            let depth = d.history.undo.len();
            let before = d.sprite.cel_on_canvas(m, 0).unwrap();
            // Pasando el mapa como capa activa, también gira la capa de dibujo.
            assert!(d.rotate_hq_apply(&[m], 0, &opts(37.0, method)).unwrap());
            assert_eq!(d.history.undo.len(), depth + 1);
            assert!(matched(&d, l, m, 0), "{method:?}");
            assert_ne!(d.sprite.cel_on_canvas(m, 0).unwrap(), before);
            d.sprite.validate().unwrap();
            d.undo();
            assert_eq!(d.sprite.cel_on_canvas(m, 0).unwrap(), before);
        }
    }

    #[test]
    fn a_quarter_turn_rotates_the_vectors_exactly_and_the_selection_is_respected() {
        let (mut d, l, m) = with_map();
        let before = d.sprite.cel_on_canvas(m, 0).unwrap();
        let t = crate::Transform { angle: 90.0, ..crate::selection::Transform::at(0, 0, 1, 1) };
        assert!(d.rotate_hq_apply(&[l], 0, &opts(90.0, Method::Nearest)).unwrap());
        let after = d.sprite.cel_on_canvas(m, 0).unwrap();
        // El contenido es 12×8 centrado en (12, 12): (x, y) pasa a (24 - y, x).
        let (x, y) = (7, 9);
        assert_eq!(after.get(24 - y - 1, x).unwrap(), crate::selection::turn_vector(before.get(x, y).unwrap(), &t));
        assert!(matched(&d, l, m, 0));
        // Con selección: lo de fuera no se toca, ni en el dibujo ni en el mapa.
        let (mut d, l) = picture();
        dot(&mut d, l, 1, 1, RED);
        let m = d.normals_create(l, 0, 0, &crate::normals::Params::default()).unwrap();
        let outside = d.sprite.cel_on_canvas(m, 0).unwrap();
        d.select_rect(5, 7, 14, 10, SelectMode::Replace);
        assert!(d.rotate_hq_apply(&[l], 0, &opts(25.0, Method::Edges)).unwrap());
        assert_eq!(d.sprite.cel_on_canvas(m, 0).unwrap().get(1, 1), outside.get(1, 1));
        assert!(matched(&d, l, m, 0));
    }

    #[test]
    fn the_directions_get_their_own_normal_map_cel() {
        let (mut d, l, m) = with_map();
        let depth = d.history.undo.len();
        d.rotate_hq_directions(&[l], 0, 8, true, &opts(0.0, Method::Dominant)).unwrap();
        assert_eq!(d.history.undo.len(), depth + 1);
        for f in 1..=8 {
            assert!(matched(&d, l, m, f), "frame {f}");
        }
        d.sprite.validate().unwrap();
        d.undo();
        d.sprite.validate().unwrap();
    }

    #[test]
    fn real_size_keeps_the_map_matched_and_the_free_transform_too() {
        let (mut d, l, m) = with_map();
        d.select_rect(4, 6, 16, 12, SelectMode::Replace);
        d.float_begin(&[l], 0, false).unwrap();
        let t = d.floating().unwrap();
        for hq in [Method::Shear, Method::Edges, Method::Dominant] {
            d.float_set(crate::Transform { angle: 33.0, hq: Some(hq), ..t }).unwrap();
            assert!(matched(&d, l, m, 0), "{hq:?}");
        }
        d.float_set(crate::Transform { angle: 33.0, rotsprite: true, ..t }).unwrap();
        assert!(matched(&d, l, m, 0));
        d.float_drop();
        d.sprite.validate().unwrap();
    }
}
