//! Frames vacíos: los que no enseñan nada tal como se exportan. Sirve para
//! saltárselos en el GIF, la secuencia de PNG y el sprite sheet.

use crate::export::{frame_rgba, ExportOpts};
use crate::model::{BlendMode, FrameIdx, Layer, LayerKind, Sprite};

/// De `frames`, los vacíos, en el mismo orden. `min_alpha`: desde qué alfa se
/// ve un píxel en ese formato (1, o `export::GIF_ALPHA` en un GIF).
pub fn empty_frames(sp: &Sprite, frames: &[FrameIdx], o: ExportOpts, min_alpha: u8) -> Vec<FrameIdx> {
    frames.iter().copied().filter(|&f| is_empty(sp, f, o, min_alpha)).collect()
}

pub fn is_empty(sp: &Sprite, frame: FrameIdx, o: ExportOpts, min_alpha: u8) -> bool {
    if !sp.s.layers.iter().any(|l| sp.s.cels.contains_key(&(l.id, frame))) {
        return true;
    }
    // Al reducir a píxeles, un bloque casi transparente desaparece: hay que componerlo.
    if (!o.pixel_resolution || sp.subdivision == 1) && seen_at_once(sp, frame, min_alpha) {
        return false;
    }
    let (data, _, _) = frame_rgba(sp, frame, ExportOpts { scale: 1, ..o });
    data.chunks_exact(4).all(|p| p[3] < min_alpha)
}

/// Atajo para no componer frames enteros: una capa sin recorte, fuera de grupos
/// con mezcla propia, tiene un píxel que se ve. Lo que se ponga encima nunca le
/// quita alfa, así que con eso basta. Si da false, no se sabe.
fn seen_at_once(sp: &Sprite, frame: FrameIdx, min_alpha: u8) -> bool {
    let as_is = |l: &Layer| {
        let mut up = l.parent;
        while let Some(g) = up.and_then(|id| sp.s.layers.iter().find(|x| x.id == id)) {
            if !g.visible || g.blend != BlendMode::Normal || g.opacity != 255 {
                return false;
            }
            up = g.parent;
        }
        l.kind == LayerKind::Image && l.visible && !l.clip
    };
    sp.s.layers.iter().filter(|l| as_is(l)).any(|l| {
        let Some(c) = sp.s.cels.get(&(l.id, frame)) else { return false };
        let Some(img) = sp.images.get(&c.image) else { return false };
        let op = l.opacity as u32 * c.opacity as u32 / 255;
        img.data.chunks_exact(4).enumerate().any(|(i, p)| {
            let i = i as u32;
            let (x, y) = ((i % img.width) as i32 + c.x, (i / img.width) as i32 + c.y);
            p[3] as u32 * op / 255 >= min_alpha as u32 && x >= 0 && y >= 0 && x < sp.width as i32 && y < sp.height as i32
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::{Background, BrushUnit, Document, LayerProps, StrokeSettings, TagProps};
    use crate::export::{self, play_order, SheetLayout, SheetWriter, GIF_ALPHA};
    use crate::model::{ColorMode, Direction};

    const FINE: ExportOpts = ExportOpts { scale: 3, pixel_resolution: false, apply_ratio: false };
    const PIXEL: ExportOpts = ExportOpts { scale: 3, pixel_resolution: true, apply_ratio: false };

    /// `n` frames de 2×2 píxeles; en los de `painted`, un punto.
    fn doc(n: u32, painted: &[u32], sub: u8) -> Document {
        let mut d = Document::new(2, 2, ColorMode::Rgba, Background::Transparent, sub, 7).unwrap();
        for f in 1..n {
            d.frame_add(f - 1, false);
        }
        for f in 0..n {
            d.frame_set_duration(f, 100 + f as u16).unwrap();
        }
        let l = d.sprite.s.layers[0].id;
        for &f in painted {
            dot(&mut d, l, f, [255, 0, 0, 255], BrushUnit::Pixel);
        }
        d
    }

    fn dot(d: &mut Document, layer: u32, f: u32, color: [u8; 4], unit: BrushUnit) {
        d.stroke_begin(layer, f, StrokeSettings { color, unit, ..Default::default() }, 0, 0).unwrap();
        d.stroke_end();
    }

    fn empty(d: &Document, o: ExportOpts, min: u8) -> Vec<u32> {
        let all: Vec<u32> = (0..d.sprite.s.frames.len() as u32).collect();
        empty_frames(&d.sprite, &all, o, min)
    }

    /// Como compone el frame entero, sin atajos.
    fn slow(d: &Document, o: ExportOpts, min: u8) -> Vec<u32> {
        (0..d.sprite.s.frames.len() as u32).filter(|&f| frame_rgba(&d.sprite, f, o).0.chunks_exact(4).all(|p| p[3] < min)).collect()
    }

    fn check(d: &Document, want: &[u32], why: &str) {
        assert_eq!(empty(d, FINE, 1), want, "{why}");
        assert_eq!(slow(d, FINE, 1), want, "{why} (componiendo)");
    }

    #[test]
    fn nothing_to_see_is_empty() {
        let mut d = doc(4, &[0, 2], 1);
        check(&d, &[1, 3], "sin cel");
        assert_eq!(empty_frames(&d.sprite, &[3, 2, 1, 2], FINE, 1), [3, 1], "solo los pedidos, en su orden");
        // Borrado a mano: hay cel, pero no se ve nada.
        let l = d.sprite.s.layers[0].id;
        dot(&mut d, l, 1, [0, 255, 0, 255], BrushUnit::Pixel);
        for c in d.sprite.s.cels.iter().filter(|((_, f), _)| *f == 1).map(|(_, c)| *c).collect::<Vec<_>>() {
            d.sprite.images.get_mut(&c.image).unwrap().data.fill(0);
        }
        check(&d, &[1, 3], "cel transparente");
        // Todo fuera del lienzo.
        d.sprite.s.cels.get_mut(&(l, 2)).unwrap().x = 40;
        check(&d, &[1, 2, 3], "cel fuera del lienzo");
        // Cel a opacidad 0.
        d.sprite.s.cels.get_mut(&(l, 0)).unwrap().opacity = 0;
        check(&d, &[0, 1, 2, 3], "cel a opacidad 0");
    }

    #[test]
    fn only_the_exported_layers_count() {
        let mut d = doc(2, &[0, 1], 1);
        let base = d.sprite.s.layers[0].id;
        let top = d.layer_add(Some(base), false);
        dot(&mut d, top, 1, [0, 0, 255, 255], BrushUnit::Pixel);
        d.layer_set(base, LayerProps { visible: Some(false), ..Default::default() }).unwrap();
        check(&d, &[0], "la base, oculta");
        d.layer_set(top, LayerProps { opacity: Some(0), ..Default::default() }).unwrap();
        check(&d, &[0, 1], "y la otra, a opacidad 0");
        // Recortada a una base que no tiene nada: no se ve.
        d.layer_set(top, LayerProps { opacity: Some(255), clip: Some(true), ..Default::default() }).unwrap();
        check(&d, &[0, 1], "recortada a una oculta");
        d.layer_set(base, LayerProps { visible: Some(true), ..Default::default() }).unwrap();
        d.sprite.s.cels.remove(&(base, 1));
        check(&d, &[1], "recortada a una vacía");
    }

    #[test]
    fn groups_hide_what_they_hold() {
        let mut d = doc(1, &[0], 1);
        let l = d.sprite.s.layers[0].id;
        let g = d.layer_add(Some(l), true);
        d.layer_place(l, Some(g), 0).unwrap();
        check(&d, &[], "dentro de un grupo");
        d.layer_set(g, LayerProps { opacity: Some(0), ..Default::default() }).unwrap();
        check(&d, &[0], "grupo a opacidad 0");
        d.layer_set(g, LayerProps { opacity: Some(255), visible: Some(false), ..Default::default() }).unwrap();
        check(&d, &[0], "grupo oculto");
    }

    #[test]
    fn a_background_is_never_empty() {
        let d = Document::new(2, 2, ColorMode::Rgba, Background::White, 1, 7).unwrap();
        check(&d, &[], "fondo blanco");
    }

    #[test]
    fn it_depends_on_how_it_is_exported() {
        // Un sub-píxel de cuatro: a resolución de píxel, el bloque queda transparente.
        let mut d = doc(2, &[0], 2);
        let l = d.sprite.s.layers[0].id;
        dot(&mut d, l, 1, [255, 0, 0, 255], BrushUnit::Subpixel);
        assert_eq!(empty(&d, FINE, 1), [0u32; 0]);
        assert_eq!(empty(&d, PIXEL, 1), [1]);
        assert_eq!(slow(&d, PIXEL, 1), [1]);
        // Translúcido: se ve en un PNG, pero el GIF no tiene medias transparencias.
        let mut d = doc(2, &[0], 1);
        let l = d.sprite.s.layers[0].id;
        dot(&mut d, l, 1, [255, 0, 0, 100], BrushUnit::Pixel);
        assert_eq!(empty(&d, FINE, 1), [0u32; 0]);
        assert_eq!(empty(&d, FINE, GIF_ALPHA), [1]);
        assert_eq!(slow(&d, FINE, GIF_ALPHA), [1]);
    }

    fn sheet_json(d: &Document, range: std::ops::RangeInclusive<u32>, skip: bool) -> serde_json::Value {
        let all: Vec<u32> = range.collect();
        let gone = if skip { empty_frames(&d.sprite, &all, FINE, 1) } else { vec![] };
        let frames: Vec<u32> = all.into_iter().filter(|f| !gone.contains(f)).collect();
        let mut w = SheetWriter::new(&d.sprite, frames.len() as u32, SheetLayout::Horizontal, 0, false, FINE).unwrap();
        w.skip(&gone);
        for &f in &frames {
            w.add(&d.sprite, f).unwrap();
        }
        serde_json::from_str(&w.finish(&d.sprite, "a.png").unwrap().1).unwrap()
    }

    /// (frame, x, duración) de cada uno, y (etiqueta, from, to).
    #[allow(clippy::type_complexity)]
    fn summary(j: &serde_json::Value) -> (Vec<(u64, u64, u64)>, Vec<(String, u64, u64)>) {
        let n = |v: &serde_json::Value| v.as_u64().unwrap();
        (
            j["frames"].as_array().unwrap().iter().map(|f| (n(&f["frame"]), n(&f["x"]), n(&f["duration_ms"]))).collect(),
            j["tags"].as_array().unwrap().iter().map(|t| (t["name"].as_str().unwrap().into(), n(&t["from"]), n(&t["to"]))).collect(),
        )
    }

    fn tagged() -> Document {
        // Vacíos: 0, 3, 4 y 6.
        let mut d = doc(8, &[1, 2, 5, 7], 1);
        for (name, from, to) in [("todo", 0, 7), ("principio", 0, 1), ("final", 2, 4), ("nada", 3, 4), ("hueco", 2, 5), ("último", 7, 7)] {
            d.tag_add(from, to, name).unwrap();
        }
        d
    }

    #[test]
    fn the_sheet_json_still_matches() {
        let (frames, tags) = summary(&sheet_json(&tagged(), 0..=7, true));
        assert_eq!(frames, [(0, 0, 101), (1, 6, 102), (2, 12, 105), (3, 18, 107)], "seguidos, cada uno con su duración");
        let t = |n: &str, a, b| (n.to_string(), a, b);
        // «nada» se queda sin frames y no sale; las demás cubren los que les quedan.
        assert_eq!(tags, [t("todo", 0, 3), t("principio", 0, 0), t("final", 1, 1), t("hueco", 1, 2), t("último", 3, 3)]);
    }

    #[test]
    fn the_sheet_of_one_tag_still_matches() {
        let d = tagged();
        // Solo se exportan los frames 2 a 5: los vacíos de fuera ni se miran.
        let (frames, tags) = summary(&sheet_json(&d, 2..=5, true));
        assert_eq!(frames, [(2, 0, 102), (3, 6, 105)]);
        let t = |n: &str, a, b| (n.to_string(), a, b);
        assert_eq!(tags, [t("todo", 0, 5), t("principio", 0, 1), t("final", 2, 2), t("hueco", 2, 3), t("último", 5, 5)]);
    }

    #[test]
    fn with_none_empty_the_sheet_is_the_same() {
        let mut d = doc(4, &[0, 1, 2, 3], 1);
        d.tag_add(1, 2, "a").unwrap();
        assert_eq!(sheet_json(&d, 1..=2, true), sheet_json(&d, 1..=2, false));
        // Y sin la opción, los vacíos salen como siempre.
        let (frames, tags) = summary(&sheet_json(&tagged(), 0..=7, false));
        assert_eq!((frames.len(), tags.len()), (8, 6));
    }

    #[test]
    fn a_file_without_frames_is_an_error() {
        let d = doc(2, &[], 1);
        assert!(export::gif(&d.sprite, &[], FINE).is_err());
        assert!(export::sheet(&d.sprite, &[], SheetLayout::Grid, 0, false, FINE, "a.png").is_err());
        assert_eq!(play_order(0, 0, Direction::PingPong), [0]);
    }

    #[test]
    fn the_direction_of_a_tag_does_not_matter_here() {
        let mut d = tagged();
        d.tag_set(0, TagProps { direction: Some(Direction::Reverse), ..Default::default() }).unwrap();
        assert_eq!(sheet_json(&d, 0..=7, true)["tags"][0]["direction"], "reverse");
    }
}
