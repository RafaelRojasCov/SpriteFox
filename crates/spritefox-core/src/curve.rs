//! Curva de un doblez: una línea de un punto a otro, doblada hasta un tercero.

use crate::document::line;

type P = (f64, f64);

/// Las unidades de la curva de `points[0]` a `points[1]`, doblada hasta
/// `points[2]` (sin él, recta): de una de ancho, sin huecos ni esquinas en L.
/// Solo las que caen en `clip` (x0, y0, x1, y1; las dos últimas, excluidas).
pub(crate) fn units(points: &[(i32, i32)], clip: (i32, i32, i32, i32)) -> Vec<(i32, i32)> {
    let mut out = match *points {
        [] => vec![],
        [a] => vec![a],
        [a, b] => line(a, b),
        [a, b, c, ..] => bent(a, b, c, clip),
    };
    let (x0, y0, x1, y1) = clip;
    out.retain(|&(x, y)| x >= x0 && x < x1 && y >= y0 && y < y1);
    out
}

fn bent(a: (i32, i32), b: (i32, i32), to: (i32, i32), clip: (i32, i32, i32, i32)) -> Vec<(i32, i32)> {
    let f = |p: (i32, i32)| (p.0 as f64, p.1 as f64);
    let (pa, pb, pm) = (f(a), f(b), f(to));
    let (dx, dy) = (pb.0 - pa.0, pb.1 - pa.1);
    let (mx, my) = (pm.0 - pa.0, pm.1 - pa.1);
    let (dot, cross, len) = (mx * dx + my * dy, mx * dy - my * dx, dx * dx + dy * dy);
    if cross == 0.0 && (0.0..=len).contains(&dot) {
        return line(a, b);
    }
    // El punto de control: a lo largo de la recta, el propio punto; hacia el
    // lado, el doble. Así la curva llega a la altura del punto (y por el medio
    // pasa justo por él) y, sobre un extremo, se queda recta.
    let k = if len > 0.0 { dot / len } else { 0.0 };
    let pc = (2.0 * pm.0 - pa.0 - k * dx, 2.0 * pm.1 - pa.1 - k * dy);

    let at = |t: f64| -> P {
        let u = 1.0 - t;
        let q = |a: f64, c: f64, b: f64| u * u * a + 2.0 * u * t * c + t * t * b;
        (q(pa.0, pc.0, pb.0), q(pa.1, pc.1, pb.1))
    };
    // Los empates van hacia el centro de la recta: al derecho, al revés y en
    // espejo sale el mismo dibujo.
    let round = |v: f64, mid: f64| (v + (mid - v) * 1e-9).round() as i32;
    let unit = |p: P| (round(p.0, (pa.0 + pb.0) / 2.0), round(p.1, (pa.1 + pb.1) / 2.0));

    // Se parte donde la pendiente pasa por 45°. En cada tramo hay una unidad por
    // columna o por fila, según hacia dónde vaya más deprisa.
    let (p, q) = ((pc.0 - pa.0, pc.1 - pa.1), (pb.0 - pc.0, pb.1 - pc.1));
    let turn = |s: f64| {
        let (e, g) = (p.0 + s * p.1, q.0 + s * q.1);
        e / (e - g)
    };
    let mut ts: Vec<f64> = [turn(1.0), turn(-1.0)].into_iter().filter(|t| *t > 0.0 && *t < 1.0).collect();
    ts.sort_by(f64::total_cmp);
    ts.push(1.0);

    let mut out = vec![a];
    let mut cuts = vec![];
    let mut t0 = 0.0;
    for t1 in ts {
        let t = (t0 + t1) / 2.0;
        let (vx, vy) = (p.0 + (q.0 - p.0) * t, p.1 + (q.1 - p.1) * t);
        let wide = vx.abs() >= vy.abs();
        let major = |p: P| if wide { p.0 } else { p.1 };
        let (m0, m1) = (major(at(t0)), major(at(t1)));
        let (lo, hi) = if wide { (clip.0, clip.2) } else { (clip.1, clip.3) };
        let first = (m0.min(m1).floor() + 1.0).max(lo as f64 - 1.0) as i32;
        let last = (m0.max(m1).ceil() - 1.0).min(hi as f64) as i32;
        let mut part: Vec<(i32, i32)> = (first..=last)
            .map(|k| {
                let (mut l, mut h) = (t0, t1);
                for _ in 0..60 {
                    let t = (l + h) / 2.0;
                    if (major(at(t)) < k as f64) == (m0 < m1) {
                        l = t;
                    } else {
                        h = t;
                    }
                }
                let u = unit(at((l + h) / 2.0));
                if wide { (k, u.1) } else { (u.0, k) }
            })
            .collect();
        if m0 > m1 {
            part.reverse();
        }
        if t1 == 1.0 {
            part.push(b);
        }
        // Entre dos tramos, la unidad del corte solo si hace falta para no dejar un hueco.
        let near = |p: (i32, i32), q: (i32, i32)| (p.0 - q.0).abs().max((p.1 - q.1).abs()) <= 1;
        if let (Some(&last), Some(&next)) = (out.last(), part.first()) {
            if !near(last, next) {
                out.append(&mut cuts);
            }
            cuts.clear();
        }
        out.append(&mut part);
        cuts.push(unit(at(t1)));
        t0 = t1;
    }
    clean(out)
}

/// Quita lo repetido y la unidad del medio de cada esquina en L.
fn clean(points: Vec<(i32, i32)>) -> Vec<(i32, i32)> {
    let mut out: Vec<(i32, i32)> = Vec::with_capacity(points.len());
    for p in points {
        if out.last() == Some(&p) {
            continue;
        }
        if let [.., a, b] = out[..] {
            let step = |a: (i32, i32), b: (i32, i32)| (a.0 - b.0).abs() + (a.1 - b.1).abs() == 1;
            if step(a, b) && step(b, p) && a.0 != p.0 && a.1 != p.1 {
                out.pop();
            }
        }
        out.push(p);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::units;
    use crate::document::{line, Background, BrushUnit, Document, StrokeSettings, Tool};
    use crate::model::*;

    type P = (i32, i32);
    const RED: Rgba = [255, 0, 0, 255];
    const ALL: (i32, i32, i32, i32) = (-1000, -1000, 1000, 1000);

    fn doc(sub: u8) -> (Document, LayerId) {
        let d = Document::new(9, 9, ColorMode::Rgba, Background::Transparent, sub, 3).unwrap();
        let l = d.sprite.s.layers[0].id;
        (d, l)
    }
    /// Cómo queda el lienzo, fila a fila.
    fn rows(d: &Document) -> Vec<String> {
        (0..d.sprite.height as i32).map(|y| (0..d.sprite.width as i32).map(|x| if d.pick(0, x, y)[3] > 0 { '#' } else { '.' }).collect()).collect()
    }
    fn curve() -> StrokeSettings {
        StrokeSettings { tool: Tool::Curve, color: RED, ..Default::default() }
    }
    fn sorted(mut v: Vec<P>) -> Vec<P> {
        v.sort();
        v.dedup();
        v
    }

    #[test]
    fn it_bends_through_the_point_and_undoes_in_one_step() {
        let (mut d, l) = doc(1);
        d.stroke_begin(l, 0, curve(), 0, 8).unwrap();
        d.stroke_path(&[(0, 8), (8, 8), (4, 2)]);
        d.stroke_end();
        let r = rows(&d);
        assert_eq!([&r[8][0..1], &r[8][8..9], &r[2][4..5]], ["#"; 3], "{r:#?}");
        // Simétrica, y por encima del doblez no hay nada.
        assert!(r.iter().all(|r| r.chars().rev().collect::<String>() == *r), "{r:#?}");
        assert_eq!(r[..2].concat(), ".".repeat(18));
        assert_eq!(d.undo().as_deref(), Some("curva"));
        assert!(d.sprite.s.cels.is_empty());
    }

    /// Por cada columna o fila pasa la unidad más cercana a la curva, también
    /// donde la pendiente cambia de unas a otras.
    #[test]
    fn a_small_arc_stays_round() {
        let (mut d, l) = doc(1);
        d.stroke_begin(l, 0, curve(), 0, 8).unwrap();
        d.stroke_path(&[(0, 8), (8, 8), (4, 2)]);
        d.stroke_end();
        let arc = ["...###...", "..#...#..", "..#...#..", ".#.....#.", ".#.....#.", "#.......#", "#.......#"];
        assert_eq!(rows(&d)[2..], arc);
    }

    #[test]
    fn unbent_it_is_the_line() {
        for b in [(9, 0), (9, 4), (9, 9), (-7, 3), (2, -8), (0, 0)] {
            assert_eq!(units(&[(0, 0), b], ALL), line((0, 0), b));
            // Doblarla hasta uno de sus extremos la deja recta.
            assert_eq!(units(&[(0, 0), b, b], ALL), line((0, 0), b));
            assert_eq!(units(&[(0, 0), b, (0, 0)], ALL), line((0, 0), b));
        }
        assert_eq!(units(&[(3, 4)], ALL), [(3, 4)]);
        assert!(units(&[], ALL).is_empty());
    }

    #[test]
    fn one_pixel_wide_without_gaps_or_doubles() {
        for b in [(20, 0), (20, 7), (13, 13), (3, 18), (-16, 9)] {
            for bx in -30..30 {
                for by in -30..30 {
                    let v = units(&[(0, 0), b, (bx, by)], ALL);
                    assert_eq!((v[0], v[v.len() - 1]), ((0, 0), b), "{b:?} {bx},{by}");
                    for w in v.windows(2) {
                        let (dx, dy) = ((w[1].0 - w[0].0).abs(), (w[1].1 - w[0].1).abs());
                        assert_eq!(dx.max(dy), 1, "{b:?} {bx},{by}: {w:?}");
                    }
                    for w in v.windows(3) {
                        let (dx, dy) = ((w[2].0 - w[0].0).abs(), (w[2].1 - w[0].1).abs());
                        assert!((dx, dy) != (1, 1), "{b:?} {bx},{by}: {w:?}");
                    }
                }
            }
        }
    }

    #[test]
    fn the_same_backwards_and_mirrored() {
        for (b, c) in [((20, 0), (10, 9)), ((20, 7), (4, 15)), ((13, 13), (12, 1)), ((20, 0), (3, 12)), ((7, 0), (3, 30))] {
            let there = sorted(units(&[(0, 0), b, c], ALL));
            assert_eq!(there, sorted(units(&[b, (0, 0), c], ALL)), "{b:?} {c:?}");
            let mirrored = units(&[(0, 0), (-b.0, b.1), (-c.0, c.1)], ALL).into_iter().map(|(x, y)| (-x, y)).collect();
            assert_eq!(there, sorted(mirrored), "{b:?} {c:?}");
        }
    }

    #[test]
    fn far_away_it_stays_inside_the_clip() {
        let v = units(&[(0, 0), (8, 0), (4, 1_000_000_000)], (0, 0, 9, 9));
        assert!(!v.is_empty() && v.len() < 100);
        assert!(v.iter().all(|&(x, y)| (0..9).contains(&x) && (0..9).contains(&y)));
    }

    #[test]
    fn by_pixel_it_paints_blocks_and_by_subpixel_the_detail() {
        let (mut d, l) = doc(2);
        let path = [(1, 9), (9, 9), (5, 3)];
        d.stroke_begin(l, 0, curve(), 1, 9).unwrap();
        d.stroke_path(&path);
        d.stroke_end();
        let r = rows(&d);
        // Bloques de 2×2: cada par de filas y de columnas es igual.
        assert!(r.chunks(2).all(|p| p[0] == p[1] && p[0].as_bytes().chunks(2).all(|c| c[0] == c[1])), "{r:#?}");
        assert_eq!(&r[2][4..6], "##");
        d.undo();
        d.stroke_begin(l, 0, StrokeSettings { unit: BrushUnit::Subpixel, ..curve() }, 1, 9).unwrap();
        d.stroke_path(&path);
        d.stroke_end();
        let r = rows(&d);
        assert_eq!((&r[9][0..3], &r[3][5..6], &r[2][..]), (".#.", "#", &*".".repeat(18)), "{r:#?}");
    }

    #[test]
    fn it_mirrors_and_stays_inside_the_selection() {
        let (mut d, l) = doc(1);
        // Un arco en la mitad de arriba, reflejado abajo.
        d.stroke_begin(l, 0, StrokeSettings { mirror_y: Some(9), ..curve() }, 0, 3).unwrap();
        d.stroke_path(&[(0, 3), (8, 3), (4, 0)]);
        d.stroke_end();
        let r = rows(&d);
        assert!((0..9).all(|y| r[y] == r[8 - y]) && r[0].contains('#'), "{r:#?}");
        d.undo();
        d.select_rect(0, 0, 4, 9, SelectMode::Replace);
        d.stroke_begin(l, 0, curve(), 0, 3).unwrap();
        d.stroke_path(&[(0, 3), (8, 3), (4, 0)]);
        d.stroke_end();
        let r = rows(&d);
        assert!(r.iter().all(|r| !r[4..].contains('#')) && r.concat().contains('#'), "{r:#?}");
    }

    #[test]
    fn where_it_doubles_back_the_opacity_does_not_add_up() {
        let (mut d, l) = doc(1);
        d.stroke_begin(l, 0, StrokeSettings { opacity: 128, ..curve() }, 4, 8).unwrap();
        d.stroke_path(&[(4, 8), (5, 8), (4, 0)]);
        d.stroke_end();
        let alphas: std::collections::BTreeSet<u8> = (0..81).map(|i| d.pick(0, i % 9, i / 9)[3]).collect();
        assert_eq!(alphas.into_iter().collect::<Vec<_>>(), [0, 128]);
    }

    #[test]
    fn cancelling_leaves_no_trace() {
        let (mut d, l) = doc(1);
        let before = (d.revision, d.is_dirty());
        d.stroke_begin(l, 0, curve(), 0, 8).unwrap();
        d.stroke_path(&[(0, 8), (8, 8), (4, 2)]);
        assert!(rows(&d).concat().contains('#'));
        d.stroke_cancel();
        assert_eq!((d.revision, d.is_dirty()), before);
        assert!(d.sprite.s.cels.is_empty() && !d.stroke_active());
    }
}
