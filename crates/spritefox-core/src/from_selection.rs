//! Sprite nuevo con lo seleccionado.
//!
//! Lleva lo que se ve: las capas visibles, cada una en la suya y con su mezcla,
//! recortadas a la selección. Mide los píxeles enteros que la contienen, así
//! que los sub-píxeles sueltos siguen en su sitio dentro del píxel.

use crate::document::{Document, Error};
use crate::model::*;
use std::collections::{HashMap, HashSet};

/// Las capas de imagen que se ven. Una recortada a otra oculta no se ve.
fn seen(sp: &Sprite) -> HashSet<LayerId> {
    // La base de las recortadas que vengan encima, por grupo: ¿se ve?
    let mut base: HashMap<Option<LayerId>, bool> = HashMap::new();
    let images = sp.s.layers.iter().filter(|l| l.kind.has_pixels() && l.normal_of.is_none());
    images
        .filter(|l| {
            let visible = sp.effectively_visible(l.id);
            match base.get(&l.parent) {
                Some(&base) if l.clip && !l.is_background => visible && base,
                _ => {
                    base.insert(l.parent, visible);
                    visible
                }
            }
        })
        .map(|l| l.id)
        .collect()
}

impl Document {
    /// Sprite nuevo con lo seleccionado en los frames `span` (ambos incluidos).
    /// Este no cambia, salvo que suelta lo que flota.
    pub fn from_selection(&mut self, span: (FrameIdx, FrameIdx), seed: u64) -> Result<Document, Error> {
        self.float_drop();
        let sp = &self.sprite;
        let (from, to) = span;
        if from > to || to as usize >= sp.s.frames.len() {
            return Err(Error::Invalid("Esos frames no existen.".into()));
        }
        let Some(m) = sp.selection.as_ref().and_then(|m| m.normalized(sp.width, sp.height)) else {
            return Err(Error::Invalid("No hay nada seleccionado.".into()));
        };
        let mut images = seen(sp);
        let maps: Vec<LayerId> = sp.s.layers.iter().filter(|l| l.normal_of.is_some_and(|b| images.contains(&b))).map(|l| l.id).collect();
        images.extend(maps);
        if images.is_empty() {
            return Err(Error::Invalid("No hay ninguna capa visible.".into()));
        }

        let sub = sp.subdivision as i32;
        let out = |v: i32| (v + sub - 1).div_euclid(sub) * sub;
        let (x0, y0) = (m.x.div_euclid(sub) * sub, m.y.div_euclid(sub) * sub);
        let (w, h) = ((out(m.x + m.w as i32) - x0) as u32, (out(m.y + m.h as i32) - y0) as u32);

        let mut s = sp.s.clone();
        s.layers.retain(|l| match l.kind {
            LayerKind::Image | LayerKind::Tilemap => images.contains(&l.id),
            LayerKind::Reference => false, // No son del dibujo.
            LayerKind::Group => images.iter().any(|&i| sp.inside(i, l.id)),
        });
        s.frames = s.frames[from as usize..=to as usize].to_vec();
        s.tags.retain(|t| from < to && t.from <= to && t.to >= from);
        for t in &mut s.tags {
            t.from = t.from.max(from) - from;
            t.to = t.to.min(to) - from;
        }
        s.cels = s.cels.into_iter().filter(|((l, f), _)| images.contains(l) && (from..=to).contains(f)).map(|((l, f), c)| ((l, f - from), c)).collect();

        // Los cels enlazados comparten imagen y sitio: siguen enlazados.
        let mut cut = HashMap::new();
        for c in s.cels.values_mut() {
            let (x, y) = (x0 - c.x, y0 - c.y);
            cut.entry(c.image).or_insert_with(|| {
                let img = &sp.images[&c.image];
                Image::from_fn_rgba(w, h, |i, j| if m.contains(x0 + i, y0 + j) { img.get(x + i, y + j).unwrap_or(TRANSPARENT) } else { TRANSPARENT })
            });
            (c.x, c.y) = (0, 0);
        }
        // El fondo es opaco: con huecos, pasa a ser una capa.
        let full = (m.w, m.h) == (w, h) && m.bytes().iter().all(|&b| b > 0);
        for l in s.layers.iter_mut().filter(|_| !full) {
            l.is_background = false;
        }
        // Recortadas, las cuadrículas ya no casan: las capas de tiles pasan a ser de imagen.
        for l in s.layers.iter_mut().filter(|l| l.kind == LayerKind::Tilemap) {
            (l.kind, l.tileset) = (LayerKind::Image, None);
        }
        s.tilesets.clear();
        s.grids.clear();

        let mut ids = Ids::new(seed);
        for id in cut.keys().chain(s.layers.iter().map(|l| &l.id)).chain(s.palette_groups.iter().map(|g| &g.id)).chain(s.palettes.iter().map(|p| &p.id)) {
            ids.bump_past(*id);
        }
        s.layers.iter_mut().for_each(|l| l.uuid = ids.uuid());
        s.tags.iter_mut().for_each(|t| t.uuid = ids.uuid());
        let sprite = Sprite { uuid: ids.uuid(), width: w, height: h, color_mode: sp.color_mode, subdivision: sp.subdivision, pixel_ratio: sp.pixel_ratio, grid: sp.grid, s, images: cut, selection: None };
        let mut d = Document::from_sprite(sprite, ids);
        // Si se cierra sin guardar, pregunta.
        d.mark_unsaved();
        Ok(d)
    }
}

#[cfg(test)]
mod tests {
    use crate::document::{Background, BrushUnit, Document, StrokeSettings};
    use crate::model::*;
    use crate::selection::Transform;

    const RED: Rgba = [255, 0, 0, 255];
    const BLUE: Rgba = [0, 0, 255, 255];
    const WHITE: Rgba = [255, 255, 255, 255];

    fn doc(w: u32, h: u32, sub: u8) -> Document {
        Document::new(w, h, ColorMode::Rgba, Background::Transparent, sub, 7).unwrap()
    }
    fn first(d: &Document) -> LayerId {
        d.sprite.s.layers[0].id
    }
    fn dots(d: &mut Document, l: LayerId, f: FrameIdx, at: &[(i32, i32)], c: Rgba) {
        for &(x, y) in at {
            let s = StrokeSettings { color: c, unit: BrushUnit::Subpixel, ..Default::default() };
            d.stroke_begin(l, f, s, x, y).unwrap();
            d.stroke_end();
        }
    }
    fn px(d: &Document, f: FrameIdx, x: i32, y: i32) -> Rgba {
        d.pick(f, x, y)
    }
    fn size(d: &Document) -> (u32, u32) {
        (d.sprite.width, d.sprite.height)
    }
    fn names(d: &Document) -> Vec<&str> {
        d.sprite.s.layers.iter().map(|l| l.name.as_str()).collect()
    }
    fn new(d: &mut Document, from: u32, to: u32) -> Document {
        let n = d.from_selection((from, to), 99).unwrap();
        n.sprite.validate().unwrap();
        n
    }
    fn shift(d: &mut Document, dx: i32, dy: i32) {
        let t = d.floating().unwrap();
        d.float_set(Transform { x: t.x + dx, y: t.y + dy, px: t.px + dx as f32, py: t.py + dy as f32, ..t }).unwrap();
    }

    #[test]
    fn the_size_of_the_selection_and_the_original_untouched() {
        let mut d = Document::new(8, 8, ColorMode::Indexed, Background::Transparent, 2, 7).unwrap();
        let l = first(&d);
        let c = d.sprite.s.palette[9];
        d.set_palette(&[c, [1, 2, 3, 255]]).unwrap();
        d.palette_group_add("piel", Some(1)).unwrap();
        d.sprite.grid = (4, 3);
        dots(&mut d, l, 0, &[(4, 4), (0, 0)], c);
        d.select_rect(4, 4, 6, 4, SelectMode::Replace);
        let (before, undo, rev) = (d.sprite.clone(), d.history.undo.len(), d.meta().revision);
        let n = new(&mut d, 0, 0);
        assert_eq!((size(&n), n.sprite.subdivision, n.sprite.color_mode, n.sprite.grid), ((6, 4), 2, ColorMode::Indexed, (4, 3)));
        assert_eq!((&n.sprite.s.palette, &n.sprite.s.palette_groups), (&before.s.palette, &before.s.palette_groups));
        assert_eq!((px(&n, 0, 0, 0), px(&n, 0, 1, 0)), (c, TRANSPARENT));
        assert!(n.selection().is_none() && n.is_dirty() && n.history.undo.is_empty());
        assert_ne!((&n.sprite.uuid, &n.sprite.s.layers[0].uuid), (&before.uuid, &before.s.layers[0].uuid));
        assert_eq!(d.sprite, before);
        assert_eq!((d.history.undo.len(), d.meta().revision), (undo, rev));
    }

    #[test]
    fn it_looks_the_same_layer_by_layer() {
        let mut d = doc(6, 6, 1);
        let a = first(&d);
        let b = d.layer_add(Some(a), false);
        let c = d.layer_add(Some(b), false);
        let g = d.layer_add(Some(c), true);
        let all: Vec<_> = (0..36).map(|i| (i % 6, i / 6)).collect();
        dots(&mut d, a, 0, &all, [200, 100, 50, 255]);
        dots(&mut d, b, 0, &all[7..20], BLUE);
        dots(&mut d, c, 0, &all[10..30], RED);
        for l in &mut d.sprite.s.layers {
            l.opacity = 180;
            l.parent = if l.id == c { Some(g) } else { None };
            l.blend = if l.id == b { BlendMode::Multiply } else { BlendMode::Normal };
        }
        d.select_rect(1, 1, 3, 4, SelectMode::Replace);
        let n = new(&mut d, 0, 0);
        assert_eq!(names(&n), names(&d));
        for (x, y) in (0..3).flat_map(|x| (0..4).map(move |y| (x, y))) {
            assert_eq!(px(&n, 0, x, y), px(&d, 0, x + 1, y + 1), "({x}, {y})");
        }
    }

    #[test]
    fn outside_an_irregular_selection_is_transparent() {
        let mut d = Document::new(6, 6, ColorMode::Rgba, Background::White, 1, 7).unwrap();
        d.select_rect(1, 1, 4, 2, SelectMode::Replace);
        // Rectangular: el fondo sigue siendo el fondo.
        assert!(new(&mut d, 0, 0).sprite.s.layers[0].is_background);
        d.select_rect(1, 1, 2, 1, SelectMode::Subtract);
        let n = new(&mut d, 0, 0);
        assert_eq!(size(&n), (4, 2));
        assert_eq!([px(&n, 0, 0, 0), px(&n, 0, 1, 0), px(&n, 0, 2, 0), px(&n, 0, 0, 1)], [TRANSPARENT, TRANSPARENT, WHITE, WHITE]);
        // Con huecos, el fondo ya no puede ser opaco: pasa a ser una capa.
        assert!(!n.sprite.s.layers[0].is_background);
    }

    #[test]
    fn loose_subpixels_stay_in_their_place_inside_the_pixel() {
        let mut d = doc(4, 4, 3);
        let l = first(&d);
        dots(&mut d, l, 0, &[(4, 2), (5, 2), (6, 3), (3, 3)], RED);
        d.select_rect(4, 2, 3, 2, SelectMode::Replace);
        let n = new(&mut d, 0, 0);
        // De los píxeles (1..=2, 0..=1), completos: 6×6 sub-píxeles.
        assert_eq!(size(&n), (6, 6));
        let painted: Vec<_> = (0..36).map(|i| (i % 6, i / 6)).filter(|&(x, y)| px(&n, 0, x, y)[3] > 0).collect();
        assert_eq!(painted, [(1, 2), (2, 2), (3, 3)]);
    }

    #[test]
    fn a_background_with_loose_subpixels_is_a_layer() {
        let mut d = Document::new(4, 4, ColorMode::Rgba, Background::White, 2, 7).unwrap();
        d.select_rect(1, 0, 3, 2, SelectMode::Replace);
        let n = new(&mut d, 0, 0);
        assert_eq!((size(&n), n.sprite.s.layers[0].is_background, px(&n, 0, 0, 0)), ((4, 2), false, TRANSPARENT));
    }

    #[test]
    fn several_frames_with_their_times_links_and_tags() {
        let mut d = doc(4, 4, 1);
        let l = first(&d);
        dots(&mut d, l, 0, &[(1, 1)], BLUE);
        for f in 0..4 {
            d.frame_add(f, false);
            dots(&mut d, l, f + 1, &[(1, 1)], if f == 3 { BLUE } else { RED });
            d.frame_set_duration(f + 1, 200 + f as u16).unwrap();
        }
        let shared = d.sprite.s.cels[&(l, 1)];
        d.sprite.s.cels.insert((l, 2), shared);
        d.tag_add(0, 2, "andar").unwrap();
        d.tag_add(4, 4, "quieto").unwrap();
        d.select_rect(1, 1, 2, 2, SelectMode::Replace);
        let n = new(&mut d, 1, 3);
        assert_eq!(n.sprite.s.frames.iter().map(|f| f.duration_ms).collect::<Vec<_>>(), [200, 201, 202]);
        assert!((0..3).all(|f| px(&n, f, 0, 0) == RED));
        let image = |f| n.sprite.s.cels[&(l, f)].image;
        assert!(image(0) == image(1) && image(1) != image(2) && n.sprite.images.len() == 2);
        assert_eq!(n.sprite.s.tags.iter().map(|t| (t.name.as_str(), t.from, t.to)).collect::<Vec<_>>(), [("andar", 0, 1)]);
        // Un solo frame no necesita etiquetas.
        let one = new(&mut d, 4, 4);
        assert_eq!((one.sprite.s.frames.len(), one.sprite.s.tags.len(), px(&one, 0, 0, 0)), (1, 0, BLUE));
    }

    #[test]
    fn only_what_is_seen() {
        let mut d = doc(4, 4, 1);
        let a = first(&d);
        let b = d.layer_add(Some(a), false);
        let c = d.layer_add(Some(b), false);
        let h = d.layer_add(Some(c), false);
        let g = d.layer_add(Some(h), true);
        for l in [a, b, c, h] {
            dots(&mut d, l, 0, &[(0, 0), (1, 1)], RED);
        }
        for l in &mut d.sprite.s.layers {
            l.name = [(a, "a"), (b, "b"), (c, "c"), (g, "g"), (h, "h")].iter().find(|n| n.0 == l.id).unwrap().1.into();
            l.visible = l.id != b && l.id != g;
            l.parent = if l.id == h { Some(g) } else { None };
            // «c» va recortada a «b», que no se ve: tampoco se ve «c».
            l.clip = l.id == c;
        }
        d.select_rect(0, 0, 2, 2, SelectMode::Replace);
        assert_eq!(names(&new(&mut d, 0, 0)), ["a"]);
        d.sprite.s.layers.iter_mut().for_each(|l| l.visible = false);
        assert!(d.from_selection((0, 0), 1).is_err());
    }

    #[test]
    fn cels_out_of_the_canvas_keep_only_what_is_inside() {
        let mut d = doc(4, 4, 1);
        let l = first(&d);
        dots(&mut d, l, 0, &[(0, 1), (2, 1)], RED);
        d.move_begin(&[l], 0, BrushUnit::Pixel, 0, 0).unwrap();
        d.stroke_move(&[(-1, 0)]);
        d.stroke_end();
        d.select_all();
        let n = new(&mut d, 0, 0);
        let c = n.sprite.s.cels[&(l, 0)];
        assert_eq!((size(&n), c.x, n.sprite.images[&c.image].width), ((4, 4), 0, 4));
        assert_eq!((px(&n, 0, 1, 1), px(&n, 0, 0, 1)), (RED, TRANSPARENT));
    }

    #[test]
    fn half_way_through_a_transform_it_takes_what_is_seen() {
        let mut d = doc(6, 6, 1);
        let l = first(&d);
        for f in 0..2 {
            if f > 0 {
                d.frame_add(0, false);
            }
            dots(&mut d, l, f, &[(1, 1)], RED);
        }
        d.select_rect(1, 1, 2, 2, SelectMode::Replace);
        let undo = d.history.undo.len();
        d.float_begin_in(&[l], 0, (0, 1), false).unwrap();
        // Un trozo se sale por la derecha: se queda lo de dentro.
        shift(&mut d, 4, 2);
        let n = new(&mut d, 0, 1);
        assert_eq!(size(&n), (1, 2));
        assert_eq!((px(&n, 0, 0, 0), px(&n, 1, 0, 0)), (RED, RED));
        // El original lo suelta donde estaba, en un paso.
        assert!(d.floating().is_none());
        assert_eq!((px(&d, 0, 5, 3), d.history.undo.len()), (RED, undo + 1));
    }

    #[test]
    fn nothing_selected_or_frames_that_do_not_exist() {
        let mut d = doc(4, 4, 1);
        assert!(d.from_selection((0, 0), 1).is_err());
        d.select_all();
        assert!(d.from_selection((0, 1), 1).is_err());
        assert!(d.from_selection((1, 0), 1).is_err());
        // Un trozo vacío es un sprite vacío.
        assert_eq!(size(&new(&mut d, 0, 0)), (4, 4));
        // Lo que se sale del lienzo no cuenta.
        d.select_rect(2, -3, 9, 5, SelectMode::Replace);
        assert_eq!(size(&new(&mut d, 0, 0)), (2, 2));
    }
}
