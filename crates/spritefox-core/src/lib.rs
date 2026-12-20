//! spritefox-core: el motor del editor. Sin dependencias de interfaz; compila a
//! nativo (tests, futura CLI) y a wasm (dentro del webview).

pub mod ase;
pub mod blend;
mod cels;
pub mod clip;
pub mod frames_in;
mod from_selection;
pub mod godot;
mod gradient;
mod center;
mod image_layers;
mod invert;
mod layers;
pub mod light;
pub mod lighting;
mod normal_layers;
pub mod normal_export;
pub mod normals;
pub mod color_mode;
mod curve;
pub mod document;
pub mod empty;
pub mod export;
pub mod format;
pub mod history;
pub mod mcp;
mod mcp_light;
mod mcp_tiles;
pub mod model;
pub mod motion;
mod motion_bake;
mod motion_doc;
pub mod motion_export;
mod objects;
mod palette_groups;
mod polygon;
pub mod ratio;
pub mod palette_io;
pub mod palettes;
pub mod pen;
pub mod pixelize;
pub mod reference;
pub mod rig;
mod rig_doc;
pub mod render;
pub mod silhouette;
mod rotsprite;
pub mod rotate_hq;
pub mod rotate_apply;
pub mod sample;
pub mod selection;
mod shade;
pub mod tilemap;
pub mod tileset_export;
pub mod voxel;

pub use document::{brush_offsets, Background, BrushShape, BrushUnit, Document, FillOpts, Ink, StrokeSettings, TagProps, Tool};
pub use model::{ColorMode, Ids, Mask, SelectMode};
pub use selection::Transform;

pub fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

/// Abre bytes de un `.spritefox`, de una PNG, de un GIF o de un `.ase` y devuelve el documento.
pub fn open_bytes(bytes: &[u8], seed: u64) -> Result<Document, format::FormatError> {
    if bytes.starts_with(b"GIF8") {
        return frames_in::open_gif(bytes, seed);
    }
    if ase::is_ase(bytes) {
        return ase::open(bytes, seed);
    }
    let mut ids = Ids::new(seed);
    let sp = if bytes.starts_with(&[0x89, b'P', b'N', b'G']) { format::open_png(bytes, &mut ids)? } else { format::open(bytes, &mut ids)? };
    for id in sp.images.keys().chain(sp.s.layers.iter().map(|l| &l.id)) {
        ids.bump_past(*id);
    }
    Ok(Document::from_sprite(sp, ids))
}

impl Document {
    pub fn save_bytes(&mut self) -> Result<Vec<u8>, format::FormatError> {
        self.float_drop();
        let b = format::save(&self.sprite, &mut self.ids, version())?;
        self.mark_saved();
        Ok(b)
    }

    /// Copia de seguridad: como guardar, pero sin cambiar nada (ni suelta lo
    /// que flota, que ya está en la imagen, ni lo da por guardado).
    pub fn backup_bytes(&mut self) -> Result<Vec<u8>, format::FormatError> {
        format::save(&self.sprite, &mut self.ids, version())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::export::ExportOpts;

    const RED: [u8; 4] = [255, 0, 0, 255];
    const BLUE: [u8; 4] = [0, 0, 255, 255];

    fn pencil(color: [u8; 4], unit: BrushUnit) -> StrokeSettings {
        StrokeSettings { tool: Tool::Pencil, color, size: 1, shape: BrushShape::Square, angle: 0, unit, pixel_perfect: false, filled: false, ..Default::default() }
    }

    fn doc(w: u32, h: u32, sub: u8) -> Document {
        Document::new(w, h, ColorMode::Rgba, Background::Transparent, sub, 42).unwrap()
    }

    fn px(d: &Document, x: i32, y: i32) -> [u8; 4] {
        d.pick(0, x, y)
    }

    fn layer(d: &Document) -> u32 {
        d.sprite.s.layers[0].id
    }

    #[test]
    fn new_document_is_valid() {
        let d = doc(16, 8, 1);
        d.sprite.validate().unwrap();
        assert_eq!((d.sprite.width, d.sprite.height), (16, 8));
        assert!(!d.is_dirty());
        let w = Document::new(4, 4, ColorMode::Rgba, Background::White, 2, 1).unwrap();
        assert_eq!((w.sprite.width, w.sprite.height), (8, 8));
        assert_eq!(w.pick(0, 7, 7), [255, 255, 255, 255]);
        assert!(w.sprite.s.layers[0].is_background);
        assert!(Document::new(0, 4, ColorMode::Rgba, Background::White, 1, 1).is_err());
    }

    #[test]
    fn stroke_without_gaps_and_undo() {
        let mut d = doc(16, 16, 1);
        let l = layer(&d);
        d.stroke_begin(l, 0, pencil(RED, BrushUnit::Pixel), 0, 0).unwrap();
        d.stroke_move(&[(10, 5)]);
        d.stroke_end();
        // Bresenham: 11 píxeles contiguos de (0,0) a (10,5).
        let painted = (0..16).flat_map(|y| (0..16).map(move |x| (x, y))).filter(|&(x, y)| px(&d, x, y) == RED).count();
        assert_eq!(painted, 11);
        assert!(d.is_dirty());
        assert_eq!(d.undo().as_deref(), Some("trazo de lápiz"));
        assert_eq!(px(&d, 0, 0), [0, 0, 0, 0]);
        // El cel creado por el trazo desaparece al deshacer.
        assert!(d.sprite.s.cels.is_empty());
        assert!(!d.is_dirty());
        d.redo();
        assert_eq!(px(&d, 10, 5), RED);
        d.sprite.validate().unwrap();
    }

    /// Sprite de 1 capa y 4 frames; cada frame tiene un píxel de un color distinto en (0, 0).
    fn four_frames() -> (Document, [[u8; 4]; 4]) {
        let mut d = doc(4, 4, 1);
        let l = layer(&d);
        let colors = [RED, BLUE, [0, 255, 0, 255], [9, 9, 9, 255]];
        for (f, &c) in colors.iter().enumerate() {
            if f > 0 {
                d.frame_add(f as u32 - 1, false);
            }
            d.stroke_begin(l, f as u32, pencil(c, BrushUnit::Pixel), 0, 0).unwrap();
            d.stroke_end();
        }
        (d, colors)
    }

    #[test]
    fn frames_move_as_a_block_and_undo_in_one_step() {
        let (mut d, c) = four_frames();
        d.frame_set_duration(0, 10).unwrap();
        // Frames 1 y 2 (índices) al final: 0 3 1 2.
        assert_eq!(d.frame_move(1, 2, 4).unwrap(), 2);
        let got: Vec<[u8; 4]> = (0..4).map(|f| d.pick(f, 0, 0)).collect();
        assert_eq!(got, vec![c[0], c[3], c[1], c[2]]);
        // El frame 3 al principio.
        assert_eq!(d.frame_move(3, 3, 0).unwrap(), 0);
        assert_eq!(d.pick(0, 0, 0), c[2]);
        assert_eq!(d.sprite.s.frames[1].duration_ms, 10, "la duración viaja con su frame");
        // Soltar dentro del propio tramo no cambia nada.
        let rev = d.meta().revision;
        d.frame_move(1, 2, 2).unwrap();
        assert_eq!(d.meta().revision, rev);
        assert_eq!(d.undo().as_deref(), Some("mover frame"));
        assert_eq!(d.undo().as_deref(), Some("mover frames"));
        let got: Vec<[u8; 4]> = (0..4).map(|f| d.pick(f, 0, 0)).collect();
        assert_eq!(got, c.to_vec());
        d.sprite.validate().unwrap();
    }

    #[test]
    fn duration_and_removal_for_a_range_of_frames() {
        let (mut d, c) = four_frames();
        d.frame_set_duration_range(1, 3, 250).unwrap();
        let ms: Vec<u16> = d.sprite.s.frames.iter().map(|f| f.duration_ms).collect();
        assert_eq!(ms, vec![100, 250, 250, 250]);
        assert_eq!(d.undo().as_deref(), Some("duración de los frames"));
        assert!(d.frame_set_duration_range(2, 9, 50).is_err());
        assert!(d.frame_set_duration_range(0, 0, 0).is_err());
        assert!(d.frame_remove_range(0, 3).is_err(), "no se pueden borrar todos");
        d.tag_add(2, 3, "fin").unwrap();
        d.frame_remove_range(1, 2).unwrap();
        assert_eq!(d.sprite.s.frames.len(), 2);
        assert_eq!((d.pick(0, 0, 0), d.pick(1, 0, 0)), (c[0], c[3]));
        assert_eq!((d.sprite.s.tags[0].from, d.sprite.s.tags[0].to), (1, 1));
        assert_eq!(d.undo().as_deref(), Some("borrar frames"));
        assert_eq!(d.sprite.s.frames.len(), 4);
        d.sprite.validate().unwrap();
    }

    #[test]
    fn a_tag_loses_the_frames_that_are_removed() {
        let (mut d, _) = four_frames();
        for (from, to, name) in [(1, 1, "sola"), (0, 1, "acaba"), (1, 2, "empieza"), (2, 3, "después")] {
            d.tag_add(from, to, name).unwrap();
        }
        d.frame_remove(1).unwrap();
        let tags: Vec<_> = d.sprite.s.tags.iter().map(|t| (t.name.as_str(), t.from, t.to)).collect();
        assert_eq!(tags, [("acaba", 0, 0), ("empieza", 1, 1), ("después", 1, 2)]);
        d.undo();
        assert_eq!(d.sprite.s.tags.len(), 4);
    }

    #[test]
    fn only_what_goes_in_the_file_is_unsaved() {
        let mut d = doc(4, 4, 1);
        let l = layer(&d);
        let dot = |d: &mut Document, x: i32| {
            d.stroke_begin(l, 0, StrokeSettings { color: [255, 0, 0, 255], ..Default::default() }, x, 0).unwrap();
            d.stroke_end();
        };
        dot(&mut d, 0);
        d.mark_saved();
        // Lo seleccionado no se guarda.
        d.select_all();
        assert!(!d.is_dirty());
        dot(&mut d, 1);
        assert!(d.is_dirty());
        d.undo();
        assert!(!d.is_dirty());
        d.undo();
        assert!(!d.is_dirty());
        d.undo();
        assert!(d.is_dirty(), "sin lo que se guardó");
        // Tantos pasos como al guardar, pero no los mismos.
        dot(&mut d, 2);
        dot(&mut d, 3);
        d.undo();
        assert!(d.is_dirty());
    }

    #[test]
    fn layers_move_several_places_in_one_step() {
        let mut d = doc(4, 4, 1);
        let a = layer(&d);
        let b = d.layer_add(Some(a), false);
        let c = d.layer_add(Some(b), false);
        let order = |d: &Document| d.sprite.s.layers.iter().map(|l| l.id).collect::<Vec<_>>();
        assert_eq!(order(&d), vec![a, b, c]);
        d.layer_move(c, -2).unwrap();
        assert_eq!(order(&d), vec![c, a, b]);
        d.layer_move(c, 9).unwrap();
        assert_eq!(order(&d), vec![a, b, c], "se detiene arriba del todo");
        d.undo();
        assert_eq!(order(&d), vec![c, a, b]);
        d.undo();
        assert_eq!(order(&d), vec![a, b, c]);
    }

    #[test]
    fn tags_can_be_edited_and_removed() {
        let (mut d, _) = four_frames();
        d.tag_add(0, 1, "andar").unwrap();
        let p = TagProps { name: Some(" correr ".into()), to: Some(3), direction: Some(model::Direction::PingPong), repeat: Some(3), color: Some([1, 2, 3, 255]), ..Default::default() };
        d.tag_set(0, p).unwrap();
        let t = &d.sprite.s.tags[0];
        assert_eq!((t.name.as_str(), t.from, t.to, t.direction, t.repeat, t.color), ("correr", 0, 3, model::Direction::PingPong, 3, [1, 2, 3, 255]));
        assert_eq!(d.meta().tags[0].repeat, 3);
        assert!(d.tag_set(0, TagProps { from: Some(3), to: Some(1), ..Default::default() }).is_err());
        assert!(d.tag_set(0, TagProps { name: Some("  ".into()), ..Default::default() }).is_err());
        assert!(d.tag_set(5, TagProps::default()).is_err());
        d.tag_remove(0).unwrap();
        assert!(d.sprite.s.tags.is_empty());
        assert_eq!(d.undo().as_deref(), Some("borrar etiqueta"));
        assert_eq!(d.undo().as_deref(), Some("propiedades de etiqueta"));
        assert_eq!(d.sprite.s.tags[0].name, "andar");
    }

    #[test]
    fn translucent_colour_blends_once_per_stroke() {
        let mut d = doc(4, 1, 1);
        let l = layer(&d);
        d.stroke_begin(l, 0, pencil(BLUE, BrushUnit::Pixel), 0, 0).unwrap();
        d.stroke_move(&[(1, 0)]);
        d.stroke_end();
        let half_red = [255, 0, 0, 128];
        // Pasa dos veces por (0, 0) y (1, 0): la mezcla no se acumula.
        d.stroke_begin(l, 0, pencil(half_red, BrushUnit::Pixel), 0, 0).unwrap();
        d.stroke_move(&[(2, 0), (0, 0), (2, 0)]);
        d.stroke_end();
        let mixed = px(&d, 0, 0);
        assert_eq!(mixed[3], 255);
        assert!(mixed[0] > 120 && mixed[0] < 135 && mixed[2] > 120 && mixed[2] < 135, "mitad rojo, mitad azul: {mixed:?}");
        assert_eq!(px(&d, 1, 0), mixed);
        // Sobre transparente queda el color tal cual, con su alfa.
        assert_eq!(px(&d, 2, 0), half_red);
        assert_eq!(px(&d, 3, 0), [0; 4]);
        // El bote también mezcla.
        d.fill(l, 0, 3, 0, [0, 0, 255, 128], true, 0).unwrap();
        assert_eq!(px(&d, 3, 0), [0, 0, 255, 128]);
        d.fill(l, 0, 3, 0, [0, 0, 255, 128], true, 0).unwrap();
        assert!(px(&d, 3, 0)[3] > 128, "rellenar otra vez sobre el mismo color lo vuelve más opaco");
    }

    #[test]
    fn fill_tolerance_takes_near_colours() {
        let mut d = doc(4, 1, 1);
        let l = layer(&d);
        for (x, c) in [(0, [100, 100, 100, 255]), (1, [110, 100, 95, 255]), (2, [140, 100, 100, 255]), (3, [100, 100, 100, 255])] {
            d.stroke_begin(l, 0, pencil(c, BrushUnit::Pixel), x, 0).unwrap();
            d.stroke_end();
        }
        // Tolerancia 0: solo el mismo color, y contiguo se para en (1, 0).
        d.fill(l, 0, 0, 0, RED, true, 0).unwrap();
        assert_eq!(px(&d, 1, 0), [110, 100, 95, 255]);
        d.undo();
        // Tolerancia 10: entra (1, 0), no (2, 0), así que (3, 0) no se alcanza.
        d.fill(l, 0, 0, 0, RED, true, 10).unwrap();
        assert_eq!([px(&d, 0, 0), px(&d, 1, 0)], [RED, RED]);
        assert_eq!(px(&d, 2, 0), [140, 100, 100, 255]);
        assert_eq!(px(&d, 3, 0), [100, 100, 100, 255]);
        d.undo();
        // Global con tolerancia 10: también (3, 0).
        d.fill(l, 0, 0, 0, RED, false, 10).unwrap();
        assert_eq!(px(&d, 3, 0), RED);
        assert_eq!(px(&d, 2, 0), [140, 100, 100, 255]);
        // Rellenar sin cambiar nada no deja historial.
        let before = d.history.undo.len();
        assert!(!d.fill(l, 0, 0, 0, RED, true, 0).unwrap());
        assert_eq!(d.history.undo.len(), before);
    }

    /// Trazo en mosaico por esos puntos (píxeles finos).
    fn tiled(d: &mut Document, s: StrokeSettings, pts: &[(i32, i32)]) -> document::Rect {
        let l = layer(d);
        let first = d.stroke_begin(l, 0, StrokeSettings { tile_x: true, tile_y: true, ..s }, pts[0].0, pts[0].1).unwrap();
        let r = first.union(d.stroke_move(&pts[1..]));
        d.stroke_end();
        r
    }

    /// Los píxeles finos pintados, por filas.
    fn map(d: &Document) -> Vec<String> {
        let sp = &d.sprite;
        (0..sp.height as i32).map(|y| (0..sp.width as i32).map(|x| if px(d, x, y)[3] > 0 { '#' } else { '.' }).collect()).collect()
    }

    #[test]
    fn tiled_strokes_come_back_on_the_other_side() {
        let pen = pencil(RED, BrushUnit::Pixel);
        // Por cada borde, y en un solo paso de deshacer.
        let mut d = doc(4, 4, 1);
        let r = tiled(&mut d, pen, &[(2, 1), (5, 1)]);
        assert_eq!(map(&d), ["....", "####", "....", "...."]);
        assert_eq!((r.x, r.w, r.y, r.h), (0, 4, 1, 1), "toca la fila entera");
        d.undo();
        assert!(d.history.undo.is_empty());
        tiled(&mut d, pen, &[(0, 2), (-1, 2)]);
        tiled(&mut d, pen, &[(1, 0), (1, -1)]);
        tiled(&mut d, pen, &[(2, 3), (2, 4)]);
        assert_eq!(map(&d), [".##.", "....", "#..#", ".##."]);
        // Empezando en una copia, en diagonal y lejos.
        let mut d = doc(4, 4, 1);
        tiled(&mut d, pen, &[(-3, 6), (-4, 7)]);
        assert_eq!(map(&d), ["....", "....", ".#..", "#..."]);
        // Un pincel gordo se reparte por las esquinas; el borrador, igual.
        let mut d = doc(5, 5, 1);
        let fat = StrokeSettings { size: 3, ..pen };
        tiled(&mut d, fat, &[(0, 0)]);
        assert_eq!(map(&d), ["##..#", "##..#", ".....", ".....", "##..#"]);
        tiled(&mut d, StrokeSettings { tool: Tool::Eraser, ..fat }, &[(5, 4)]);
        assert_eq!(map(&d), [".....", "##..#", ".....", ".....", "....."]);
        // Solo en una dirección: por la otra se pierde, como siempre.
        let mut d = doc(3, 3, 1);
        let l = layer(&d);
        d.stroke_begin(l, 0, StrokeSettings { tile_x: true, ..pen }, 2, 2).unwrap();
        d.stroke_move(&[(4, 4)]);
        d.stroke_end();
        assert_eq!(map(&d), ["...", "...", "..#"]);
    }

    #[test]
    fn tiled_shapes_symmetry_selection_and_subpixels() {
        let pen = pencil(RED, BrushUnit::Pixel);
        let mut d = doc(5, 5, 1);
        tiled(&mut d, StrokeSettings { tool: Tool::Rectangle, ..pen }, &[(3, 3), (6, 6)]);
        assert_eq!(map(&d), [".#.#.", "##.##", ".....", "##.##", ".#.#."]);
        // La simetría se refleja y luego da la vuelta.
        let mut d = doc(6, 1, 1);
        tiled(&mut d, StrokeSettings { mirror_x: Some(6), ..pen }, &[(-2, 0)]);
        assert_eq!(map(&d), [".#..#."]);
        // Con selección, solo dentro.
        let mut d = doc(4, 2, 1);
        d.select_rect(0, 0, 2, 2, model::SelectMode::Replace);
        tiled(&mut d, pen, &[(2, 1), (5, 1)]);
        assert_eq!(map(&d), ["....", "##.."]);
        // Con sub-píxeles: bloques enteros, o de uno en uno.
        let mut d = doc(2, 2, 2);
        tiled(&mut d, pen, &[(5, 0)]);
        tiled(&mut d, pencil(RED, BrushUnit::Subpixel), &[(-1, -1)]);
        assert_eq!(map(&d), ["##..", "##..", "....", "...#"]);
        // Trazo limpio: la esquina del otro lado se quita, salvo que el trazo ya pasara por ahí.
        let neat = StrokeSettings { pixel_perfect: true, ..pen };
        let mut d = doc(4, 2, 1);
        tiled(&mut d, neat, &[(3, 0), (4, 0), (4, 1)]);
        assert_eq!(map(&d), ["...#", "#..."]);
        let mut d = doc(4, 2, 1);
        tiled(&mut d, neat, &[(0, 0), (4, 0), (4, 1)]);
        assert_eq!(map(&d), ["####", "#..."]);
        // Pincel con dibujo: estampado a caballo del borde, o fijo al lienzo.
        const BLUE: [u8; 4] = [0, 0, 255, 255];
        let l = layer(&d);
        let stamp = |pattern: bool, w: u32, x: i32| {
            let mut d = doc(w, 1, 1);
            d.set_brush(document::BrushImage { image: model::Image { width: 2, height: 1, data: [RED, BLUE].concat() }, sub: 1, pattern });
            let r = tiled(&mut d, pen, &[(x, 0)]);
            assert_eq!((r.x, r.w), (0, w as i32));
            ([px(&d, 0, 0), px(&d, w as i32 - 1, 0)], px(&d, 2, 0))
        };
        assert_eq!(stamp(false, 4, 3).0, [BLUE, RED]);
        assert_eq!(stamp(true, 4, 5).1, RED);
        // El bote y la varita pasan al otro lado.
        let wall = || {
            let mut d = doc(5, 1, 1);
            d.stroke_begin(l, 0, pen, 2, 0).unwrap();
            d.stroke_end();
            d
        };
        for (tile_x, x, out) in [(false, 1, "##..."), (true, 1, "##.##"), (true, -4, "##.##")] {
            let o = FillOpts { tile_x, ..FillOpts::default() };
            let mut d = wall();
            d.fill_with(l, 0, x, 0, BLUE, o).unwrap();
            let got: String = (0..5).map(|x| if px(&d, x, 0) == BLUE { '#' } else { '.' }).collect();
            assert_eq!(got, out);
            let mut d = wall();
            d.select_color(l, 0, x, 0, o, model::SelectMode::Replace);
            let got: String = (0..5).map(|x| if d.selection().unwrap().contains(x, 0) { '#' } else { '.' }).collect();
            assert_eq!(got, out);
        }
    }

    #[test]
    fn brush_with_a_drawing() {
        const BLUE: [u8; 4] = [0, 0, 255, 255];
        let mut d = doc(8, 8, 1);
        let l = layer(&d);
        // Dos píxeles: rojo, azul; debajo, nada y rojo.
        let image = model::Image { width: 2, height: 2, data: [RED, BLUE, [0; 4], RED].concat() };
        let brush = |pattern| document::BrushImage { image: image.clone(), sub: 1, pattern };
        let at = |d: &Document, x: i32, y: i32| px(d, x, y);
        d.set_brush(brush(false));
        d.stroke_begin(l, 0, pencil([9, 9, 9, 255], BrushUnit::Pixel), 2, 2).unwrap();
        d.stroke_end();
        assert_eq!([at(&d, 2, 2), at(&d, 3, 2), at(&d, 2, 3), at(&d, 3, 3)], [RED, BLUE, [0; 4], RED]);
        // Solo vale para un trazo.
        d.stroke_begin(l, 0, pencil([9, 9, 9, 255], BrushUnit::Pixel), 6, 6).unwrap();
        d.stroke_end();
        assert_eq!((at(&d, 6, 6), at(&d, 7, 6)), ([9, 9, 9, 255], [0; 4]));
        // El borrador quita su silueta.
        d.set_brush(brush(false));
        d.stroke_begin(l, 0, StrokeSettings { tool: Tool::Eraser, ..pencil(RED, BrushUnit::Pixel) }, 3, 2).unwrap();
        d.stroke_end();
        assert_eq!([at(&d, 2, 2), at(&d, 3, 2), at(&d, 3, 3)], [RED, [0; 4], RED]);
        // Fijo al lienzo: da igual por dónde pase, el dibujo casa.
        let mut d = doc(8, 8, 1);
        for x in [0, 3, 4] {
            d.set_brush(brush(true));
            d.stroke_begin(l, 0, pencil(RED, BrushUnit::Pixel), x, 0).unwrap();
            d.stroke_end();
        }
        assert_eq!([0, 1, 3, 4, 5].map(|x| at(&d, x, 0)), [RED, BLUE, BLUE, RED, BLUE]);
        // En un sprite con sub-píxeles, crece con él y se pone sobre píxeles enteros.
        let mut d = doc(8, 8, 2);
        d.set_brush(brush(false));
        d.stroke_begin(l, 0, pencil(RED, BrushUnit::Pixel), 5, 5).unwrap();
        d.stroke_end();
        assert_eq!([at(&d, 4, 4), at(&d, 5, 5), at(&d, 6, 4), at(&d, 4, 6)], [RED, RED, BLUE, [0; 4]]);
    }

    #[test]
    fn line_brush_follows_its_angle() {
        let set = |a: i32, size: u32| {
            let mut o = brush_offsets(BrushShape::Line, size, a);
            o.sort();
            o
        };
        assert_eq!(set(0, 5), vec![(-2, 0), (-1, 0), (0, 0), (1, 0), (2, 0)]);
        assert_eq!(set(90, 5), vec![(0, -2), (0, -1), (0, 0), (0, 1), (0, 2)]);
        assert_eq!(set(45, 3), vec![(-1, 1), (0, 0), (1, -1)]);
        assert_eq!(set(135, 3), vec![(-1, -1), (0, 0), (1, 1)]);
        // Tamaño par: igual que el cuadrado, el centro queda arriba a la izquierda.
        assert_eq!(set(0, 4), vec![(-1, 0), (0, 0), (1, 0), (2, 0)]);
        assert_eq!(set(0, 1), vec![(0, 0)]);
        // Pintado: un punto con pincel de línea a 90° deja una columna.
        let mut d = doc(5, 5, 1);
        let l = layer(&d);
        let s = StrokeSettings { size: 3, shape: BrushShape::Line, angle: 90, ..pencil(RED, BrushUnit::Pixel) };
        d.stroke_begin(l, 0, s, 2, 2).unwrap();
        d.stroke_end();
        assert_eq!([px(&d, 2, 1), px(&d, 2, 2), px(&d, 2, 3)], [RED; 3]);
        assert_eq!([px(&d, 1, 2), px(&d, 3, 2)], [[0; 4]; 2]);
    }

    #[test]
    fn palette_entries_can_be_removed_and_reordered() {
        let mut d = doc(4, 4, 1);
        let p0 = d.sprite.s.palette.clone();
        d.palette_place(0, 0, 2).unwrap();
        assert_eq!(&d.sprite.s.palette[..3], &[p0[1], p0[2], p0[0]]);
        d.palette_remove(1).unwrap();
        assert_eq!(d.sprite.s.palette.len(), p0.len() - 1);
        assert_eq!(&d.sprite.s.palette[..2], &[p0[1], p0[0]]);
        assert!(d.palette_remove(999).is_err());
        assert!(d.palette_place(999, 0, 0).is_err());
        assert_eq!(d.undo().as_deref(), Some("quitar color de la paleta"));
        assert_eq!(d.undo().as_deref(), Some("mover color de la paleta"));
        assert_eq!(d.sprite.s.palette, p0);
    }

    #[test]
    fn pixel_perfect_does_not_punch_holes_in_earlier_parts_of_the_stroke() {
        let mut d = doc(8, 8, 1);
        let l = layer(&d);
        let s = StrokeSettings { pixel_perfect: true, ..pencil(RED, BrushUnit::Pixel) };
        d.stroke_begin(l, 0, s, 2, 0).unwrap();
        // Baja por x = 2, da la vuelta y vuelve a cruzar (2, 2) haciendo una esquina.
        for p in [(2, 4), (4, 4), (4, 2), (2, 2), (2, 1)] {
            d.stroke_move(&[p]);
        }
        d.stroke_end();
        for y in 0..4 {
            assert_eq!(px(&d, 2, y), RED, "(2, {y}) se pintó en la primera pasada y no debe borrarse");
        }
        // Las esquinas que el trazo pisa una sola vez sí se limpian.
        assert_eq!(px(&d, 2, 4), [0; 4]);
        assert_eq!(px(&d, 4, 2), [0; 4]);
    }

    #[test]
    fn pixel_unit_paints_blocks_and_subpixel_paints_one() {
        let mut d = doc(4, 4, 2);
        let l = layer(&d);
        d.stroke_begin(l, 0, pencil(RED, BrushUnit::Pixel), 3, 3).unwrap();
        d.stroke_end();
        for (x, y) in [(2, 2), (3, 2), (2, 3), (3, 3)] {
            assert_eq!(px(&d, x, y), RED);
        }
        assert_eq!(px(&d, 4, 4), [0; 4]);
        d.stroke_begin(l, 0, pencil(BLUE, BrushUnit::Subpixel), 3, 3).unwrap();
        d.stroke_end();
        assert_eq!(px(&d, 3, 3), BLUE);
        assert_eq!(px(&d, 2, 2), RED);
        assert_eq!(d.subpixel_detail(), 1);
    }

    #[test]
    fn subdivision_up_is_lossless_and_down_takes_majority() {
        let mut d = doc(4, 4, 2);
        let l = layer(&d);
        // Bloque (1,1): 3 rojos y 1 azul.
        d.stroke_begin(l, 0, pencil(RED, BrushUnit::Pixel), 2, 2).unwrap();
        d.stroke_end();
        d.stroke_begin(l, 0, pencil(BLUE, BrushUnit::Subpixel), 3, 3).unwrap();
        d.stroke_end();
        d.set_subdivision(4).unwrap();
        assert_eq!((d.sprite.width, d.sprite.height), (16, 16));
        assert_eq!(px(&d, 7, 7), BLUE);
        assert_eq!(px(&d, 4, 4), RED);
        d.undo();
        assert_eq!(d.sprite.subdivision, 2);
        d.set_subdivision(1).unwrap();
        assert_eq!((d.sprite.width, d.sprite.height), (4, 4));
        assert_eq!(px(&d, 1, 1), RED);
        d.undo();
        assert_eq!(px(&d, 3, 3), BLUE);
        d.sprite.validate().unwrap();
    }

    #[test]
    fn eraser_and_locked_layer() {
        let mut d = doc(8, 8, 1);
        let l = layer(&d);
        d.stroke_begin(l, 0, pencil(RED, BrushUnit::Pixel), 1, 1).unwrap();
        d.stroke_end();
        let mut er = pencil(RED, BrushUnit::Pixel);
        er.tool = Tool::Eraser;
        d.stroke_begin(l, 0, er, 1, 1).unwrap();
        d.stroke_end();
        assert_eq!(px(&d, 1, 1), [0; 4]);
        d.layer_set(l, document::LayerProps { locked: Some(true), ..Default::default() }).unwrap();
        assert_eq!(d.stroke_begin(l, 0, pencil(RED, BrushUnit::Pixel), 1, 1), Err(document::Error::Locked));
    }

    #[test]
    fn pixel_perfect_removes_l_corners() {
        let mut d = doc(8, 8, 1);
        let l = layer(&d);
        let mut s = pencil(RED, BrushUnit::Pixel);
        s.pixel_perfect = true;
        d.stroke_begin(l, 0, s, 0, 0).unwrap();
        d.stroke_move(&[(1, 0), (1, 1), (2, 1)]);
        d.stroke_end();
        assert_eq!(px(&d, 1, 0), [0; 4], "la esquina de la L se quita");
        assert_eq!(px(&d, 1, 1), RED);
    }

    #[test]
    fn layers_frames_and_compositing() {
        let mut d = doc(4, 4, 1);
        let base = layer(&d);
        d.stroke_begin(base, 0, pencil(RED, BrushUnit::Pixel), 0, 0).unwrap();
        d.stroke_end();
        let top = d.layer_add(Some(base), false);
        d.stroke_begin(top, 0, pencil([0, 0, 255, 128], BrushUnit::Pixel), 0, 0).unwrap();
        d.stroke_end();
        let c = px(&d, 0, 0);
        assert!(c[0] > 100 && c[2] > 100 && c[3] == 255, "mezcla 50 %: {c:?}");
        d.layer_set(top, document::LayerProps { visible: Some(false), ..Default::default() }).unwrap();
        assert_eq!(px(&d, 0, 0), RED);
        // Frame copiado: cel independiente.
        let f1 = d.frame_add(0, true);
        assert_eq!(f1, 1);
        assert_eq!(d.pick(1, 0, 0), RED);
        d.stroke_begin(base, 1, pencil(BLUE, BrushUnit::Pixel), 0, 0).unwrap();
        d.stroke_end();
        assert_eq!(d.pick(0, 0, 0), RED);
        assert_eq!(d.pick(1, 0, 0), BLUE);
        d.tag_add(0, 1, "Andar").unwrap();
        d.frame_remove(0).unwrap();
        assert_eq!(d.sprite.s.frames.len(), 1);
        assert_eq!(d.pick(0, 0, 0), BLUE);
        d.sprite.validate().unwrap();
        d.undo();
        assert_eq!(d.pick(0, 0, 0), RED);
        assert_eq!(d.sprite.s.tags[0].to, 1);
        assert!(d.frame_remove(0).is_ok());
        assert!(d.frame_remove(0).is_err(), "no se borra el último frame");
        let l2 = d.layer_add(None, false);
        d.layer_remove(l2).unwrap();
        d.sprite.validate().unwrap();
    }

    #[test]
    fn save_and_reopen_round_trip() {
        let mut d = doc(8, 4, 2);
        let l = layer(&d);
        d.stroke_begin(l, 0, pencil(RED, BrushUnit::Subpixel), 5, 3).unwrap();
        d.stroke_end();
        d.frame_add(0, true);
        d.frame_set_duration(1, 250).unwrap();
        d.tag_add(0, 1, "Idle").unwrap();
        let g = d.layer_add(Some(l), true);
        d.layer_set(g, document::LayerProps { name: Some("Grupo 60 caracteres ".repeat(3)), ..Default::default() }).unwrap();
        let bytes = d.save_bytes().unwrap();
        assert!(!d.is_dirty());
        let r = open_bytes(&bytes, 7).unwrap();
        assert_eq!((r.sprite.width, r.sprite.height, r.sprite.subdivision), (16, 8, 2));
        assert_eq!(r.sprite.s.frames[1].duration_ms, 250);
        assert_eq!(r.sprite.s.tags[0].name, "Idle");
        assert_eq!(r.pick(1, 5, 3), RED);
        assert_eq!(r.sprite.s.layers.len(), 2);
        assert!(open_bytes(b"no soy un zip", 1).is_err());
    }

    #[test]
    fn clip_and_onion_ignore_survive_save() {
        let mut d = doc(4, 4, 1);
        let base = layer(&d);
        let top = d.layer_add(Some(base), false);
        d.layer_set(top, document::LayerProps { clip: Some(true), onion_ignore: Some(true), ..Default::default() }).unwrap();
        let r = open_bytes(&d.save_bytes().unwrap(), 3).unwrap();
        let l = &r.sprite.s.layers[1];
        assert!(l.clip && l.onion_ignore);
        assert!(!r.sprite.s.layers[0].clip && !r.sprite.s.layers[0].onion_ignore);
    }

    #[test]
    fn export_png_gif_and_sheet() {
        let mut d = doc(4, 4, 2);
        let l = layer(&d);
        d.stroke_begin(l, 0, pencil(RED, BrushUnit::Pixel), 0, 0).unwrap();
        d.stroke_end();
        d.frame_add(0, true);
        let o = ExportOpts { scale: 3, pixel_resolution: true, apply_ratio: false };
        let (_, w, h) = export::frame_rgba(&d.sprite, 0, o);
        assert_eq!((w, h), (12, 12));
        let o2 = ExportOpts { scale: 1, pixel_resolution: false, apply_ratio: false };
        assert_eq!(export::frame_rgba(&d.sprite, 0, o2).1, 8);
        let png = export::png(&d.sprite, 0, o).unwrap();
        let back = format::decode_png(&png).unwrap();
        assert_eq!(back.get(0, 0), Some(RED));
        assert_eq!(back.get(3, 3), Some([0; 4]));
        let gif = export::gif(&d.sprite, &[0, 1], o).unwrap();
        assert_eq!(&gif[..6], b"GIF89a");
        let (sheet, json) = export::sheet(&d.sprite, &[0, 1], export::SheetLayout::Horizontal, 1, false, o, "a.png").unwrap();
        let s = format::decode_png(&sheet).unwrap();
        assert_eq!((s.width, s.height), (25, 12));
        assert!(json.contains("\"spritefox-sheet/1\""));
        let (sheet, json) = export::sheet(&d.sprite, &[0, 1], export::SheetLayout::Horizontal, 1, true, o, "a.png").unwrap();
        let s = format::decode_png(&sheet).unwrap();
        assert_eq!((s.width, s.height), (32, 16), "potencia de dos");
        assert!(json.contains("\"size\": [\n    32,\n    16\n  ]"), "{json}");
        // A medias: si el sprite cambia de tamaño o pierde el frame, se dice.
        let mut w = export::SheetWriter::new(&d.sprite, 2, export::SheetLayout::Grid, 0, false, o).unwrap();
        w.add(&d.sprite, 0).unwrap();
        assert!(w.add(&d.sprite, 9).is_err());
        assert!(export::SheetWriter::new(&d.sprite, 4000, export::SheetLayout::Horizontal, 0, false, export::ExportOpts { scale: 64, pixel_resolution: false, apply_ratio: false }).is_err());
        assert_eq!(export::play_order(0, 3, model::Direction::PingPong), vec![0, 1, 2, 3, 2, 1]);
    }

    #[test]
    fn shapes_preview_and_commit() {
        let mut d = doc(8, 8, 1);
        let l = layer(&d);
        let mut s = pencil(RED, BrushUnit::Pixel);
        s.tool = Tool::Rectangle;
        d.stroke_begin(l, 0, s, 1, 1).unwrap();
        d.stroke_move(&[(6, 6)]);
        d.stroke_move(&[(4, 4)]); // la vista previa se rehace, no se acumula
        d.stroke_end();
        assert_eq!(px(&d, 1, 1), RED);
        assert_eq!(px(&d, 4, 1), RED);
        assert_eq!(px(&d, 2, 2), [0; 4], "contorno, no relleno");
        assert_eq!(px(&d, 6, 6), [0; 4], "la vista previa anterior se borró");
        s.tool = Tool::Line;
        s.color = BLUE;
        d.stroke_begin(l, 0, s, 0, 7).unwrap();
        d.stroke_move(&[(7, 7)]);
        d.stroke_end();
        assert_eq!(px(&d, 5, 7), BLUE);
        s.tool = Tool::Ellipse;
        s.filled = true;
        d.stroke_begin(l, 0, s, 0, 0).unwrap();
        d.stroke_move(&[(6, 4)]);
        d.stroke_end();
        assert_eq!(px(&d, 3, 2), BLUE);
        assert_eq!(px(&d, 0, 0), [0; 4], "la esquina queda fuera de la elipse");
        assert_eq!(d.undo().as_deref(), Some("elipse"));
    }

    #[test]
    fn transforms_and_move() {
        let mut d = doc(4, 2, 1);
        let l = layer(&d);
        d.stroke_begin(l, 0, pencil(RED, BrushUnit::Pixel), 0, 0).unwrap();
        d.stroke_end();
        d.flip(true, None).unwrap();
        assert_eq!(px(&d, 3, 0), RED);
        d.flip(false, Some((&[l], 0, (0, 0)))).unwrap();
        assert_eq!(px(&d, 3, 1), RED);
        d.rotate(1);
        assert_eq!((d.sprite.width, d.sprite.height), (2, 4));
        assert_eq!(px(&d, 0, 3), RED);
        d.undo();
        assert_eq!((d.sprite.width, d.sprite.height), (4, 2));
        d.resize_sprite(8, 4).unwrap();
        assert_eq!(px(&d, 7, 3), RED);
        assert_eq!(px(&d, 6, 2), RED);
        d.resize_canvas(1, 0, 0, 0).unwrap();
        assert_eq!(d.sprite.width, 9);
        assert_eq!(px(&d, 8, 3), RED);
        assert!(d.trim().unwrap());
        assert_eq!((d.sprite.width, d.sprite.height), (2, 2));
        d.sprite.validate().unwrap();
        // Mover cel en unidades de píxel con subdivisión.
        let mut d = doc(4, 4, 2);
        let l = layer(&d);
        d.stroke_begin(l, 0, pencil(RED, BrushUnit::Pixel), 0, 0).unwrap();
        d.stroke_end();
        let mut s = pencil(RED, BrushUnit::Pixel);
        s.tool = Tool::Move;
        d.stroke_begin(l, 0, s, 1, 1).unwrap();
        d.stroke_move(&[(3, 5)]);
        d.stroke_end();
        assert_eq!(px(&d, 0, 0), [0; 4]);
        assert_eq!(px(&d, 2, 4), RED, "se movió 1 píxel (2 sub-píxeles) a la derecha y 2 abajo");
        assert_eq!(d.undo().as_deref(), Some("mover cel"));
    }

    #[test]
    fn sample_is_valid() {
        let d = sample::sample(3);
        d.sprite.validate().unwrap();
        assert!(d.sprite.s.frames.len() >= 4);
        assert!(!d.is_dirty());
    }

    #[test]
    fn fill_contiguous_and_global() {
        let mut d = doc(4, 4, 1);
        let l = layer(&d);
        d.stroke_begin(l, 0, pencil(RED, BrushUnit::Pixel), 2, 0).unwrap();
        d.stroke_move(&[(2, 3)]);
        d.stroke_end();
        d.fill(l, 0, 0, 0, BLUE, true, 0).unwrap();
        assert_eq!(px(&d, 1, 3), BLUE);
        assert_eq!(px(&d, 3, 0), [0; 4]);
        d.fill(l, 0, 3, 0, BLUE, false, 0).unwrap();
        assert_eq!(px(&d, 3, 3), BLUE);
        assert_eq!(px(&d, 2, 1), RED);
    }

    fn stroke(d: &mut Document, s: StrokeSettings, pts: &[(i32, i32)]) {
        let l = layer(d);
        d.stroke_begin(l, 0, s, pts[0].0, pts[0].1).unwrap();
        d.stroke_move(&pts[1..]);
        d.stroke_end();
    }

    #[test]
    fn tool_opacity_and_inks() {
        let mut d = doc(4, 1, 1);
        // Opacidad 50 %: el rojo opaco queda a medio alfa sobre transparente.
        stroke(&mut d, StrokeSettings { opacity: 128, ..pencil(RED, BrushUnit::Pixel) }, &[(0, 0)]);
        assert_eq!(px(&d, 0, 0), [255, 0, 0, 128]);
        // Componer sobre ese rojo mezcla; reemplazar copia el alfa tal cual.
        let half_blue = [0, 0, 255, 128];
        stroke(&mut d, pencil(half_blue, BrushUnit::Pixel), &[(0, 0)]);
        assert!(px(&d, 0, 0)[3] > 128, "componer suma alfa");
        stroke(&mut d, StrokeSettings { ink: Ink::Replace, ..pencil(half_blue, BrushUnit::Pixel) }, &[(0, 0)]);
        assert_eq!(px(&d, 0, 0), half_blue);
        // Bloquear alfa: no pinta en lo transparente y conserva el alfa.
        stroke(&mut d, StrokeSettings { ink: Ink::LockAlpha, ..pencil(RED, BrushUnit::Pixel) }, &[(0, 0), (1, 0)]);
        assert_eq!(px(&d, 0, 0), [255, 0, 0, 128]);
        assert_eq!(px(&d, 1, 0), [0; 4]);
        // Borrador al 50 %: quita la mitad del alfa.
        stroke(&mut d, StrokeSettings { tool: Tool::Eraser, opacity: 128, ..pencil(RED, BrushUnit::Pixel) }, &[(0, 0)]);
        assert_eq!(px(&d, 0, 0), [255, 0, 0, 64]);
    }

    #[test]
    fn symmetry_mirrors_strokes() {
        let mut d = doc(8, 6, 2);
        // Eje vertical en el centro (x = 4 px → 8 sub-píxeles, suma 16) y
        // horizontal en y = 2 px (suma 8).
        let s = StrokeSettings { mirror_x: Some(16), mirror_y: Some(8), ..pencil(RED, BrushUnit::Pixel) };
        stroke(&mut d, s, &[(2, 2), (4, 2)]);
        for (x, y) in [(1, 1), (2, 1), (6, 1), (5, 1), (1, 2), (6, 2)] {
            assert_eq!(px(&d, x * 2, y * 2), RED, "({x}, {y})");
        }
        assert_eq!(px(&d, 6, 2), [0; 4]);
        // Una sola entrada de deshacer para el trazo y sus reflejos.
        d.undo();
        assert_eq!(px(&d, 12, 2), [0; 4]);
        // Formas también: una línea con simetría horizontal.
        let line = StrokeSettings { tool: Tool::Line, mirror_x: Some(16), ..pencil(RED, BrushUnit::Pixel) };
        stroke(&mut d, line, &[(0, 0), (0, 10)]);
        assert_eq!(px(&d, 14, 10), RED);
    }

    #[test]
    fn rounded_rectangle() {
        // Lo pintado, una fila por línea.
        let draw = |w: u32, h: u32, sub: u8, s: StrokeSettings, to: (i32, i32)| {
            let mut d = doc(w, h, sub);
            stroke(&mut d, s, &[(0, 0), to]);
            let (fw, fh) = ((w * sub as u32) as i32, (h * sub as u32) as i32);
            (0..fh).map(|y| (0..fw).map(|x| if px(&d, x, y) == RED { '#' } else { '.' }).collect::<String>()).collect::<Vec<_>>()
        };
        let rect = |radius, filled| StrokeSettings { tool: Tool::Rectangle, radius, filled, ..pencil(RED, BrushUnit::Pixel) };
        let at = |radius, filled| draw(10, 10, 1, rect(radius, filled), (9, 9));
        // Cuánto se recorta por la izquierda en cada fila, desde arriba.
        let cuts = |radius| at(radius, true).iter().map(|r| r.find('#').unwrap()).take(5).collect::<Vec<_>>();
        assert_eq!(cuts(0), [0, 0, 0, 0, 0]);
        assert_eq!(cuts(1), [1, 0, 0, 0, 0]);
        assert_eq!(cuts(2), [2, 1, 0, 0, 0]);
        assert_eq!(cuts(3), [3, 1, 1, 0, 0]);
        assert_eq!(cuts(4), [3, 2, 1, 0, 0]);
        // Más allá de medio lado ya no cambia.
        assert_eq!(at(64, true), at(4, true));
        // Solo el borde: de un píxel y sin huecos.
        assert_eq!(draw(7, 6, 1, rect(2, false), (6, 5)), ["..###..", ".#...#.", "#.....#", "#.....#", ".#...#.", "..###.."]);
        for (w, h) in (1..=12).flat_map(|w| (1..=12).map(move |h| (w, h))) {
            for r in 0..8 {
                let to = (w as i32 - 1, h as i32 - 1);
                let (full, edge) = (draw(w, h, 1, rect(r, true), to), draw(w, h, 1, rect(r, false), to));
                // Llega a los cuatro lados y es simétrico.
                for g in [&full, &edge] {
                    let turn = |g: &Vec<String>| g.iter().rev().map(|r| r.chars().rev().collect::<String>()).collect::<Vec<_>>();
                    assert!(g[0].contains('#') && g.iter().any(|r| r.starts_with('#')), "{w}×{h} r{r}");
                    assert_eq!(*g, turn(g), "{w}×{h} r{r}");
                }
                // El borde son los de dentro que tocan fuera.
                let on = |g: &Vec<String>, x: i32, y: i32| y >= 0 && g.get(y as usize).is_some_and(|r| x >= 0 && r.as_bytes().get(x as usize) == Some(&b'#'));
                for (x, y) in (0..h as i32).flat_map(|y| (0..w as i32).map(move |x| (x, y))) {
                    let rim = [(1, 0), (-1, 0), (0, 1), (0, -1)].iter().any(|d| !on(&full, x + d.0, y + d.1));
                    assert_eq!(on(&edge, x, y), on(&full, x, y) && rim, "{w}×{h} r{r} ({x}, {y})");
                }
            }
        }
        // Da igual desde qué esquina se arrastre.
        let mut d = doc(10, 10, 1);
        stroke(&mut d, rect(3, true), &[(9, 0), (0, 9)]);
        assert_eq!((px(&d, 2, 0), px(&d, 3, 0)), ([0; 4], RED));
        // En píxeles, bloques enteros; en sub-píxeles, más fino.
        assert_eq!(draw(4, 4, 2, rect(1, true), (7, 7))[..3], ["..####..", "..####..", "########"]);
        let fine = StrokeSettings { unit: BrushUnit::Subpixel, ..rect(1, true) };
        assert_eq!(draw(4, 4, 2, fine, (7, 7))[..2], [".######.", "########"]);
        // La elipse no hace caso.
        let oval = |radius| draw(9, 9, 1, StrokeSettings { tool: Tool::Ellipse, ..rect(radius, true) }, (8, 8));
        assert_eq!(oval(3), oval(0));
    }

    #[test]
    fn diagonal_symmetry() {
        use crate::document::Diagonal;
        // Los píxeles (no los sub-píxeles) que pinta un clic en `at`.
        let points = |w: u32, h: u32, sub: u8, s: StrokeSettings, at: (i32, i32)| {
            let mut d = doc(w, h, sub);
            let n = sub as i32;
            stroke(&mut d, s, &[(at.0 * n, at.1 * n)]);
            let (w, h) = (w as i32, h as i32);
            let out: Vec<(i32, i32)> = (0..h).flat_map(|y| (0..w).map(move |x| (x, y))).filter(|&(x, y)| px(&d, x * n, y * n) == RED).collect();
            // Bloques enteros, sin píxeles a medias.
            let fine = (0..h * n).flat_map(|y| (0..w * n).map(move |x| (x, y))).filter(|&(x, y)| px(&d, x, y) == RED).count();
            assert_eq!(fine as i32, out.len() as i32 * n * n);
            out
        };
        let pen = pencil(RED, BrushUnit::Pixel);
        let dia = |down, up, x, y| StrokeSettings { diagonal: Some(Diagonal { down, up, x, y }), ..pen };
        for sub in [1u8, 2, 3] {
            let c = 8 * sub as i32;
            assert_eq!(points(8, 8, sub, dia(true, false, c, c), (1, 3)), [(3, 1), (1, 3)]);
            assert_eq!(points(8, 8, sub, dia(false, true, c, c), (1, 3)), [(1, 3), (4, 6)]);
            assert_eq!(points(8, 8, sub, dia(true, true, c, c), (1, 3)), [(3, 1), (1, 3), (6, 4), (4, 6)]);
            let eight = [(3, 1), (4, 1), (1, 3), (6, 3), (1, 4), (6, 4), (3, 6), (4, 6)];
            for (down, up) in [(true, false), (false, true), (true, true)] {
                for (h, v) in [(true, false), (false, true), (true, true)] {
                    let s = StrokeSettings { mirror_x: h.then_some(c), mirror_y: v.then_some(c), ..dia(down, up, c, c) };
                    assert_eq!(points(8, 8, sub, s, (1, 3)), eight, "{down} {up} {h} {v}");
                }
            }
            // Apagadas las dos, como si no estuviera.
            assert_eq!(points(8, 8, sub, dia(false, false, c, c), (1, 3)), [(1, 3)]);
        }
        // En un lienzo que no es cuadrado, por su centro.
        assert_eq!(points(8, 4, 1, dia(true, false, 8, 4), (2, 1)), [(3, 0), (2, 1)]);
        assert_eq!(points(8, 4, 1, dia(false, true, 8, 4), (2, 1)), [(2, 1), (4, 3)]);
        assert_eq!(points(8, 4, 1, dia(true, false, 8, 4), (0, 0)), [(0, 0)], "el reflejo cae fuera");
        // Lo que se dibuja fuera también se refleja dentro.
        let s = StrokeSettings { tool: Tool::Contour, filled: true, ..dia(true, false, 4, 40) };
        let mut d = doc(4, 40, 1);
        stroke(&mut d, s, &[(18, 18), (19, 18), (19, 19), (18, 19)]);
        assert_eq!(px(&d, 0, 36), RED);
        // Un trazo y sus reflejos, un paso de deshacer; y en mosaico sigue valiendo.
        let mut d = doc(8, 8, 1);
        stroke(&mut d, StrokeSettings { tile_x: true, ..dia(true, false, 8, 8) }, &[(-1, 2)]);
        assert_eq!((px(&d, 7, 2), px(&d, 2, 7)), (RED, [0; 4]), "el reflejo queda encima, donde no hay mosaico");
        d.undo();
        assert_eq!(px(&d, 7, 2), [0; 4]);
    }

    #[test]
    fn fill_options() {
        // Diagonal: dos píxeles que solo se tocan en esquina.
        let mut d = doc(3, 3, 1);
        let l = layer(&d);
        stroke(&mut d, pencil(RED, BrushUnit::Pixel), &[(0, 0)]);
        stroke(&mut d, pencil(RED, BrushUnit::Pixel), &[(1, 1)]);
        d.fill_with(l, 0, 0, 0, BLUE, FillOpts::default()).unwrap();
        assert_eq!(px(&d, 1, 1), RED, "4 vecinos: no cruza la esquina");
        d.undo();
        d.fill_with(l, 0, 0, 0, BLUE, FillOpts { diagonal: true, ..FillOpts::default() }).unwrap();
        assert_eq!(px(&d, 1, 1), BLUE, "8 vecinos: sí");

        // Parar en la grilla de 2×2: el relleno no sale de la celda.
        let mut d = doc(4, 4, 1);
        let l = layer(&d);
        d.sprite.grid = (2, 2);
        // De la celda que diga la interfaz, no de la del sprite.
        d.fill_with(l, 0, 0, 0, BLUE, FillOpts { stop_at_grid: true, cell: 3, ..FillOpts::default() }).unwrap();
        assert_eq!((d.pick(0, 2, 2), d.pick(0, 3, 2)), (BLUE, [0, 0, 0, 0]));
        d.undo();
        d.fill_with(l, 0, 0, 0, BLUE, FillOpts { stop_at_grid: true, ..FillOpts::default() }).unwrap();
        assert_eq!((px(&d, 1, 1), px(&d, 2, 0), px(&d, 0, 2)), (BLUE, [0; 4], [0; 4]));

        // Todas las capas: una línea en otra capa corta el relleno de esta.
        let mut d = doc(4, 1, 1);
        let base = layer(&d);
        let top = d.layer_add(None, false);
        d.stroke_begin(top, 0, pencil(RED, BrushUnit::Pixel), 2, 0).unwrap();
        d.stroke_end();
        d.fill_with(base, 0, 0, 0, BLUE, FillOpts { all_layers: true, ..FillOpts::default() }).unwrap();
        let only_base = |d: &Document, x| d.sprite.images[&d.sprite.s.cels[&(base, 0)].image].get(x, 0).unwrap();
        assert_eq!((only_base(&d, 1), only_base(&d, 3)), (BLUE, [0; 4]));
        // Opacidad del bote.
        d.undo();
        d.fill_with(base, 0, 0, 0, BLUE, FillOpts { opacity: 128, ..FillOpts::default() }).unwrap();
        assert_eq!(only_base(&d, 0), [0, 0, 255, 128]);
    }
}
