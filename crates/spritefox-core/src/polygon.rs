//! Formas cerradas por una lista de puntos: el lazo, el contorno y el polígono.

use crate::document::line;

/// Las unidades de la forma: su borde, cerrado, y con `fill` también lo de
/// dentro. Solo las que caen en `clip` (x0, y0, x1, y1; las dos últimas,
/// excluidas). Alguna puede salir repetida.
pub(crate) fn units(points: &[(i32, i32)], fill: bool, clip: (i32, i32, i32, i32)) -> Vec<(i32, i32)> {
    let mut pts = points.to_vec();
    pts.dedup();
    let Some(&first) = pts.first() else { return vec![] };
    pts.push(first);
    let (x0, y0, x1, y1) = clip;
    let mut out: Vec<(i32, i32)> = pts
        .windows(2)
        .flat_map(|e| line(e[0], e[1]))
        .filter(|&(x, y)| x >= x0 && x < x1 && y >= y0 && y < y1)
        .collect();
    if !fill {
        return out;
    }
    let top = pts.iter().map(|p| p.1).min().unwrap_or(0).max(y0);
    let bottom = pts.iter().map(|p| p.1 + 1).max().unwrap_or(0).min(y1);
    // El interior, fila a fila. Cuenta vueltas (no pares): cruzarse no abre huecos.
    for y in top..bottom {
        let mut cross: Vec<(f32, i32)> = pts
            .windows(2)
            .filter(|e| (e[0].1 <= y) != (e[1].1 <= y))
            .map(|e| {
                let ((ax, ay), (bx, by)) = (e[0], e[1]);
                let t = (y - ay) as f32 / (by - ay) as f32;
                (ax as f32 + t * (bx - ax) as f32, if by > ay { 1 } else { -1 })
            })
            .collect();
        cross.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut turns = 0;
        for c in cross.windows(2) {
            turns += c[0].1;
            if turns != 0 {
                out.extend(((c[0].0.ceil() as i32).max(x0)..=(c[1].0.floor() as i32).min(x1 - 1)).map(|x| (x, y)));
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use crate::document::{Background, BrushUnit, Document, StrokeSettings, Tool};
    use crate::model::*;

    const RED: Rgba = [255, 0, 0, 255];

    fn doc(sub: u8) -> (Document, LayerId) {
        let d = Document::new(8, 8, ColorMode::Rgba, Background::Transparent, sub, 3).unwrap();
        let l = d.sprite.s.layers[0].id;
        (d, l)
    }
    /// Cómo queda el lienzo, fila a fila.
    fn rows(d: &Document) -> Vec<String> {
        (0..d.sprite.height as i32).map(|y| (0..d.sprite.width as i32).map(|x| if d.pick(0, x, y)[3] > 0 { '#' } else { '.' }).collect()).collect()
    }
    fn tool(tool: Tool, filled: bool) -> StrokeSettings {
        StrokeSettings { tool, color: RED, filled, ..Default::default() }
    }

    #[test]
    fn a_polygon_is_closed_and_filled() {
        let (mut d, l) = doc(1);
        d.stroke_begin(l, 0, tool(Tool::Polygon, true), 1, 1).unwrap();
        d.stroke_path(&[(1, 1), (5, 1), (1, 5)]);
        d.stroke_end();
        assert_eq!(rows(&d)[..7], ["........", ".#####..", ".####...", ".###....", ".##.....", ".#......", "........"]);
        assert_eq!(d.undo().as_deref(), Some("polígono"));
        assert!(d.sprite.s.cels.is_empty());
    }

    #[test]
    fn without_fill_only_the_edge() {
        let (mut d, l) = doc(1);
        d.stroke_begin(l, 0, tool(Tool::Polygon, false), 1, 1).unwrap();
        d.stroke_path(&[(1, 1), (4, 1), (4, 4), (1, 4)]);
        d.stroke_end();
        assert_eq!(rows(&d)[1..5], [".####...", ".#..#...", ".#..#...", ".####..."]);
    }

    #[test]
    fn a_contour_follows_the_hand_and_closes() {
        let (mut d, l) = doc(1);
        d.stroke_begin(l, 0, tool(Tool::Contour, true), 2, 1).unwrap();
        d.stroke_move(&[(5, 1), (5, 4)]);
        d.stroke_move(&[(2, 4)]);
        d.stroke_end();
        assert_eq!(rows(&d)[..6], ["........", "..####..", "..####..", "..####..", "..####..", "........"]);
        // Fuera del lienzo no pasa nada, y lo de dentro se pinta.
        d.stroke_begin(l, 0, tool(Tool::Contour, true), -30, 6).unwrap();
        d.stroke_move(&[(40, 6), (40, 90), (-30, 90)]);
        d.stroke_end();
        assert_eq!(rows(&d)[5..], ["........", "########", "########"]);
    }

    #[test]
    fn by_pixel_it_fills_whole_blocks() {
        let (mut d, l) = doc(2);
        d.stroke_begin(l, 0, tool(Tool::Polygon, true), 3, 3).unwrap();
        d.stroke_path(&[(3, 3), (6, 3)]);
        d.stroke_end();
        assert_eq!(rows(&d)[1..5], ["................", "..######........", "..######........", "................"]);
        d.undo();
        d.stroke_begin(l, 0, StrokeSettings { unit: BrushUnit::Subpixel, ..tool(Tool::Polygon, true) }, 3, 3).unwrap();
        d.stroke_path(&[(3, 3), (6, 3)]);
        d.stroke_end();
        assert_eq!(rows(&d)[2..5], ["................", "...####.........", "................"]);
    }

    #[test]
    fn cancelling_leaves_no_trace() {
        let (mut d, l) = doc(1);
        let before = (d.revision, d.is_dirty());
        d.stroke_begin(l, 0, tool(Tool::Polygon, true), 1, 1).unwrap();
        d.stroke_path(&[(1, 1), (5, 1), (1, 5)]);
        assert!(rows(&d).concat().contains('#'));
        d.stroke_cancel();
        assert_eq!((d.revision, d.is_dirty()), before);
        assert!(d.sprite.s.cels.is_empty() && !d.stroke_active());
        d.sprite.validate().unwrap();
    }
}
