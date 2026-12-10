//! Silueta: lo dibujado, en negro, para juzgar su forma. Solo es una vista.

use crate::model::{FrameIdx, Image, LayerId, Rgba, Sprite};
use crate::render::composite_with;
use std::collections::HashMap;

const BLACK: Rgba = [0, 0, 0, 255];

/// Pinta en `out` (RGBA, width·height·4) lo dibujado en el frame: negro donde
/// hay algo y transparente donde no. Con `layer`, solo esa capa o ese grupo.
///
/// La capa de fondo es opaca entera: de ella cuenta lo que no es del color que
/// más se repite, que hace de papel.
pub fn silhouette(sp: &Sprite, frame: FrameIdx, layer: Option<LayerId>, out: &mut Vec<u8>) {
    composite_with(sp, frame, out, |l| !l.is_background && layer.is_none_or(|id| within(sp, l.id, id)));
    for p in out.chunks_exact_mut(4).filter(|p| p[3] > 0) {
        p.copy_from_slice(&BLACK);
    }
    let Some(bg) = sp.s.layers.iter().find(|l| l.is_background && l.visible && layer.is_none_or(|id| id == l.id)) else { return };
    let Some(cel) = sp.s.cels.get(&(bg.id, frame)) else { return };
    let Some(img) = sp.images.get(&cel.image) else { return };
    let paper = most_common(img);
    for y in 0..sp.height as i32 {
        for x in 0..sp.width as i32 {
            if img.get(x - cel.x, y - cel.y).is_some_and(|c| c[3] > 0 && c != paper) {
                let i = ((y as u32 * sp.width + x as u32) * 4) as usize;
                out[i..i + 4].copy_from_slice(&BLACK);
            }
        }
    }
}

/// ¿Es `id` la capa `of`, o está dentro de ella?
fn within(sp: &Sprite, id: LayerId, of: LayerId) -> bool {
    let mut at = Some(id);
    while let Some(i) = at {
        if i == of {
            return true;
        }
        at = sp.s.layers.iter().find(|l| l.id == i).and_then(|l| l.parent);
    }
    false
}

fn most_common(img: &Image) -> Rgba {
    let mut seen: HashMap<Rgba, usize> = HashMap::new();
    for p in img.data.chunks_exact(4) {
        *seen.entry([p[0], p[1], p[2], p[3]]).or_default() += 1;
    }
    // A igualdad, el color más bajo: que no dependa del orden del mapa.
    seen.into_iter().max_by_key(|&(c, n)| (n, std::cmp::Reverse(c))).map_or([0; 4], |(c, _)| c)
}

#[cfg(test)]
mod tests {
    use crate::document::{Background, BrushUnit, Document, StrokeSettings};
    use crate::model::ColorMode;

    const RED: [u8; 4] = [255, 0, 0, 255];
    const WHITE: [u8; 4] = [255; 4];

    fn doc(bg: Background) -> Document {
        Document::new(4, 2, ColorMode::Rgba, bg, 1, 7).unwrap()
    }
    fn dot(d: &mut Document, layer: u32, color: [u8; 4], x: i32, y: i32) {
        d.stroke_begin(layer, 0, StrokeSettings { color, unit: BrushUnit::Pixel, ..Default::default() }, x, y).unwrap();
        d.stroke_end();
    }
    /// Una fila por línea: `#` negro, `.` nada, `?` otra cosa.
    fn look(d: &Document, layer: Option<u32>) -> Vec<String> {
        let mut out = Vec::new();
        d.silhouette(0, layer, &mut out);
        out.chunks_exact(4)
            .map(|p| match p { [0, 0, 0, 255] => '#', [_, _, _, 0] => '.', _ => '?' })
            .collect::<Vec<_>>()
            .chunks(4)
            .map(|r| r.iter().collect())
            .collect()
    }

    #[test]
    fn anything_drawn_is_black_whatever_its_color() {
        let mut d = doc(Background::Transparent);
        let l = d.sprite.s.layers[0].id;
        assert_eq!(look(&d, None), ["....", "...."]);
        dot(&mut d, l, RED, 0, 0);
        dot(&mut d, l, WHITE, 1, 0);
        dot(&mut d, l, [0, 0, 255, 20], 2, 1);
        let rev = d.revision;
        assert_eq!(look(&d, None), ["##..", "..#."]);
        // Es una vista: el dibujo no cambia.
        assert_eq!((d.revision, d.pick(0, 0, 0)), (rev, RED));
    }

    #[test]
    fn one_layer_a_group_or_everything() {
        let mut d = doc(Background::Transparent);
        let a = d.sprite.s.layers[0].id;
        let b = d.layer_add(Some(a), false);
        dot(&mut d, a, RED, 0, 0);
        dot(&mut d, b, RED, 3, 1);
        assert_eq!(look(&d, None), ["#...", "...#"]);
        assert_eq!(look(&d, Some(a)), ["#...", "...."]);
        assert_eq!(look(&d, Some(b)), ["....", "...#"]);
        let g = d.layer_add(Some(b), true);
        d.layer_place(b, Some(g), 0).unwrap();
        assert_eq!(look(&d, Some(g)), ["....", "...#"]);
        // Lo oculto no hace sombra.
        d.sprite.s.layers.iter_mut().find(|l| l.id == b).unwrap().visible = false;
        assert_eq!(look(&d, None), ["#...", "...."]);
    }

    #[test]
    fn the_background_is_paper_except_what_is_drawn_on_it() {
        let mut d = doc(Background::White);
        let bg = d.sprite.s.layers[0].id;
        assert!(d.sprite.s.layers[0].is_background);
        assert_eq!(look(&d, None), ["....", "...."]);
        dot(&mut d, bg, RED, 1, 1);
        let top = d.layer_add(Some(bg), false);
        dot(&mut d, top, WHITE, 3, 0);
        assert_eq!(look(&d, None), ["...#", ".#.."]);
        assert_eq!(look(&d, Some(bg)), ["....", ".#.."]);
        assert_eq!(look(&d, Some(top)), ["...#", "...."]);
    }
}
