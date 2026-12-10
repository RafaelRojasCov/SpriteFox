//! Selección mágica: de un rectángulo, lo que no es fondo.
//!
//! El fondo son los píxeles transparentes. Si en el borde del rectángulo no hay
//! ninguno (un dibujo sobre un fondo pintado), también lo es el color que más
//! sale en ese borde, hasta donde llega sin cortes desde él: lo de ese mismo
//! color encerrado dentro de un objeto es del objeto.

use crate::document::Document;
use crate::model::*;
use std::collections::HashMap;

impl Document {
    /// Selecciona los objetos que se ven dentro del rectángulo (en píxeles
    /// finos), nunca nada de fuera. False si no hay ninguno; entonces, en modo
    /// reemplazar, deselecciona.
    pub fn select_objects(&mut self, frame: FrameIdx, x: i32, y: i32, w: i32, h: i32, mode: SelectMode) -> bool {
        self.float_drop();
        let (cw, ch) = (self.sprite.width as i32, self.sprite.height as i32);
        let (x0, y0) = (x.max(0), y.max(0));
        let (x1, y1) = (x.saturating_add(w).min(cw), y.saturating_add(h).min(ch));
        if x0 < x1 && y0 < y1 {
            let mut data = Vec::new();
            self.render(frame, &mut data);
            let seen = Image { width: cw as u32, height: ch as u32, data };
            let (rw, rh) = ((x1 - x0) as usize, (y1 - y0) as usize);
            let hit = objects(rw, rh, |i| seen.get(x0 + (i % rw) as i32, y0 + (i / rw) as i32).unwrap_or(TRANSPARENT));
            if hit.contains(&true) {
                let m = Mask::from_fn(x0, y0, rw as u32, rh as u32, |px, py| hit[(py - y0) as usize * rw + (px - x0) as usize]);
                self.select_mask(m, mode, "selección mágica");
                return true;
            }
        }
        if mode == SelectMode::Replace {
            self.deselect();
        }
        false
    }
}

/// De un rectángulo de `w`×`h`, qué píxeles son objeto.
fn objects(w: usize, h: usize, px: impl Fn(usize) -> Rgba) -> Vec<bool> {
    let mut hit: Vec<bool> = (0..w * h).map(|i| px(i)[3] > 0).collect();
    let edge: Vec<usize> = (0..w * h).filter(|i| i % w == 0 || i % w == w - 1 || i / w == 0 || i / w == h - 1).collect();
    if edge.iter().any(|&i| !hit[i]) {
        return hit;
    }
    let mut count: HashMap<Rgba, usize> = HashMap::new();
    for &i in &edge {
        *count.entry(px(i)).or_default() += 1;
    }
    // A igualdad, el que sale antes (desde la esquina de arriba a la izquierda).
    let Some(back) = edge.iter().map(|&i| px(i)).reduce(|a, b| if count[&b] > count[&a] { b } else { a }) else { return hit };
    let mut todo: Vec<usize> = edge.into_iter().filter(|&i| px(i) == back).collect();
    for &i in &todo {
        hit[i] = false;
    }
    while let Some(i) = todo.pop() {
        let (x, y) = (i % w, i / w);
        let near = [(x > 0).then(|| i - 1), (x + 1 < w).then_some(i + 1), (y > 0).then(|| i - w), (y + 1 < h).then_some(i + w)];
        for n in near.into_iter().flatten() {
            if hit[n] && px(n) == back {
                hit[n] = false;
                todo.push(n);
            }
        }
    }
    hit
}

#[cfg(test)]
mod tests {
    use crate::document::{Background, Document, LayerProps, StrokeSettings};
    use crate::model::{ColorMode, SelectMode};

    const RED: [u8; 4] = [255, 0, 0, 255];
    const BLUE: [u8; 4] = [0, 0, 255, 255];

    /// Un sprite con los píxeles de `rows`: «.» nada, «r» rojo, «b» azul, «w» blanco.
    fn doc(rows: &[&str], sub: u8) -> Document {
        let (w, h) = (rows[0].len() as u32, rows.len() as u32);
        let mut d = Document::new(w / sub as u32, h / sub as u32, ColorMode::Rgba, Background::Transparent, sub, 7).unwrap();
        let l = d.sprite.s.layers[0].id;
        dot(&mut d, l, 0, 0, RED);
        let image = d.sprite.s.cels[&(l, 0)].image;
        let img = d.sprite.images.get_mut(&image).unwrap();
        for (y, row) in rows.iter().enumerate() {
            for (x, c) in row.chars().enumerate() {
                let color = match c {
                    'r' => RED,
                    'b' => BLUE,
                    'w' => [255; 4],
                    _ => [0; 4],
                };
                img.set(x as i32, y as i32, color);
            }
        }
        d
    }

    fn dot(d: &mut Document, l: u32, x: i32, y: i32, color: [u8; 4]) {
        d.stroke_begin(l, 0, StrokeSettings { color, ..Default::default() }, x, y).unwrap();
        d.stroke_end();
    }

    /// Lo seleccionado, con «#».
    fn shown(d: &Document) -> Vec<String> {
        (0..d.sprite.height as i32)
            .map(|y| (0..d.sprite.width as i32).map(|x| if d.selection().is_some_and(|m| m.contains(x, y)) { '#' } else { '.' }).collect())
            .collect()
    }

    fn all(d: &mut Document) -> bool {
        let (w, h) = (d.sprite.width as i32, d.sprite.height as i32);
        d.select_objects(0, 0, 0, w, h, SelectMode::Replace)
    }

    #[test]
    fn over_nothing_it_hugs_what_is_drawn() {
        let mut d = doc(&["......", ".rr...", ".rb.b.", "......"], 1);
        assert!(all(&mut d));
        assert_eq!(shown(&d), ["......", ".##...", ".##.#.", "......"]);
        // Un paso, y deshacer la quita.
        assert_eq!(d.undo().as_deref(), Some("selección mágica"));
        assert!(d.selection().is_none());
    }

    #[test]
    fn never_outside_the_rectangle() {
        let mut d = doc(&["rrrr", "rrr.", "rrrr", "...."], 1);
        // Llega más allá del lienzo: cuenta lo de dentro.
        assert!(d.select_objects(0, 2, 1, 90, 90, SelectMode::Replace));
        assert_eq!(shown(&d), ["....", "..#.", "..##", "...."]);
        assert!(!d.select_objects(0, 50, 50, 4, 4, SelectMode::Replace), "todo fuera del lienzo");
        assert!(d.selection().is_none());
        assert!(!d.select_objects(0, i32::MAX - 1, 0, i32::MAX, 4, SelectMode::Replace));
        assert!(!d.select_objects(0, -3, -3, 4, 4, SelectMode::Replace), "dentro, un solo píxel");
    }

    #[test]
    fn over_a_painted_background_its_color_goes_but_not_what_is_enclosed() {
        let mut d = doc(&["wwwwww", "wbbbww", "wbwbww", "wbbbww", "wwwwww"], 1);
        assert!(all(&mut d));
        assert_eq!(shown(&d), ["......", ".###..", ".###..", ".###..", "......"]);
        // Un hueco transparente dentro es fondo.
        let mut d = doc(&["wwwww", "wbbbw", "wb.bw", "wbbbw", "wwwww"], 1);
        assert!(all(&mut d));
        assert_eq!(shown(&d), [".....", ".###.", ".#.#.", ".###.", "....."]);
        // En diagonal no se tocan: por la esquina no se cuela.
        let mut d = doc(&["wwwww", "wwbbw", "wbwbw", "wbbbw", "wwwww"], 1);
        assert!(all(&mut d));
        assert_eq!(shown(&d), [".....", "..##.", ".###.", ".###.", "....."]);
    }

    #[test]
    fn the_background_is_the_color_the_border_has_most() {
        // Un objeto cortado por el borde del rectángulo.
        let mut d = doc(&["wwwww", "wwbbb", "wwbbb", "wwwww"], 1);
        assert!(all(&mut d));
        assert_eq!(shown(&d), [".....", "..###", "..###", "....."]);
        // Con un píxel transparente en el borde, lo pintado es todo objeto.
        let mut d = doc(&["wwww.", "wwbbb", "wwbbb", "wwwww"], 1);
        assert!(all(&mut d));
        assert_eq!(shown(&d), ["####.", "#####", "#####", "#####"]);
    }

    #[test]
    fn one_color_or_nothing_is_no_object() {
        let mut d = doc(&["rrr", "rrr", "..."], 1);
        for (x, y, w, h) in [(0, 0, 3, 2), (1, 1, 1, 1), (0, 2, 3, 1), (0, 0, 0, 3), (0, 0, -4, -4)] {
            d.select_all();
            for mode in [SelectMode::Add, SelectMode::Subtract, SelectMode::Intersect] {
                assert!(!d.select_objects(0, x, y, w, h, mode), "{x} {y} {w} {h}");
                assert_eq!(shown(&d), ["###", "###", "###"], "se queda como estaba");
            }
            assert!(!d.select_objects(0, x, y, w, h, SelectMode::Replace));
            assert!(d.selection().is_none());
        }
        // Un solo píxel de ancho también vale.
        assert!(d.select_objects(0, 1, 1, 1, 2, SelectMode::Replace));
        assert_eq!(shown(&d), ["...", ".#.", "..."]);
    }

    #[test]
    fn it_adds_and_takes_away() {
        let mut d = doc(&["r....b", "r....b"], 1);
        let mut go = |x: i32, w: i32, mode| {
            assert!(d.select_objects(0, x, 0, w, 2, mode));
            shown(&d)
        };
        assert_eq!(go(0, 3, SelectMode::Replace), ["#.....", "#....."]);
        assert_eq!(go(3, 3, SelectMode::Add), ["#....#", "#....#"]);
        assert_eq!(go(0, 2, SelectMode::Subtract), [".....#", ".....#"]);
        assert_eq!(go(0, 6, SelectMode::Intersect), [".....#", ".....#"]);
    }

    #[test]
    fn it_looks_at_every_visible_layer() {
        let mut d = doc(&["r...", "....", "...."], 1);
        let l = d.layer_add(None, false);
        dot(&mut d, l, 2, 1, BLUE);
        assert!(all(&mut d));
        assert_eq!(shown(&d), ["#...", "..#.", "...."]);
        d.layer_set(l, LayerProps { visible: Some(false), ..Default::default() }).unwrap();
        assert!(all(&mut d));
        assert_eq!(shown(&d), ["#...", "....", "...."]);
        // Y solo al frame que se ve.
        d.frame_add(0, false);
        assert!(!d.select_objects(1, 0, 0, 4, 3, SelectMode::Replace));
    }

    #[test]
    fn subpixels_count_one_by_one() {
        let mut d = doc(&["......", ".r....", "..bb..", "......"], 2);
        assert!(all(&mut d));
        assert_eq!(shown(&d), ["......", ".#....", "..##..", "......"]);
    }

    #[test]
    fn what_floats_is_dropped_first() {
        let mut d = doc(&["rr....", "......"], 1);
        let l = d.sprite.s.layers[0].id;
        d.select_rect(0, 0, 2, 1, SelectMode::Replace);
        d.float_begin(&[l], 0, false).unwrap();
        let t = d.floating().unwrap();
        d.float_set(crate::Transform { x: t.x + 3, px: t.px + 3.0, ..t }).unwrap();
        assert!(all(&mut d));
        assert!(d.floating().is_none());
        assert_eq!(shown(&d), ["...##.", "......"]);
    }
}
