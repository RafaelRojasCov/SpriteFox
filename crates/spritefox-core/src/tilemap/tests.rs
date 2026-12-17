use crate::document::{Background, BrushUnit, Document, FillOpts, StrokeSettings, Tool};
use crate::model::*;
use crate::tilemap::{PatternMirror, TileMode, TilePixelMode, TilesetProps};

const RED: Rgba = [255, 0, 0, 255];
const BLUE: Rgba = [0, 0, 255, 255];
const GREEN: Rgba = [0, 255, 0, 255];
const NONE: Rgba = [0; 4];

fn doc(w: u32, h: u32, sub: u8) -> Document {
    Document::new(w, h, ColorMode::Rgba, Background::Transparent, sub, 7).unwrap()
}

/// Comprueba el modelo y que deshacer y rehacer el último paso deja lo mismo.
#[track_caller]
fn ok(d: &mut Document) {
    d.sprite.validate().unwrap();
    let (s, images) = (d.sprite.s.clone(), shot(d));
    if d.undo().is_some() {
        d.sprite.validate().unwrap();
        d.redo().unwrap();
        d.sprite.validate().unwrap();
        assert_eq!(d.sprite.s, s, "rehacer deja la misma estructura");
        assert_eq!(shot(d), images, "rehacer deja los mismos píxeles");
    }
}

/// Lo que se ve en cada frame.
fn shot(d: &Document) -> Vec<Vec<u8>> {
    (0..d.sprite.s.frames.len() as u32)
        .map(|f| {
            let mut b = Vec::new();
            d.render(f, &mut b);
            b
        })
        .collect()
}

fn tiles(d: &mut Document, tw: u32, th: u32) -> (LayerId, TilesetId) {
    let l = d.layer_add_tilemap(None, None, tw, th).unwrap();
    ok(d);
    (l, d.sprite.layer(l).unwrap().tileset.unwrap())
}

fn pen(c: Rgba, mode: TilePixelMode) -> StrokeSettings {
    StrokeSettings { color: c, unit: BrushUnit::Pixel, tile_pixel_mode: mode, ..Default::default() }
}

/// Un trazo de lápiz en modo píxeles por esos píxeles (no sub-píxeles).
fn draw(d: &mut Document, l: LayerId, f: FrameIdx, pts: &[(i32, i32)], c: Rgba, mode: TilePixelMode) {
    let n = d.sprite.subdivision as i32;
    d.stroke_begin(l, f, pen(c, mode), pts[0].0 * n, pts[0].1 * n).unwrap();
    for &(x, y) in &pts[1..] {
        d.stroke_move(&[(x * n, y * n)]);
    }
    d.stroke_end();
}

fn grid(d: &Document, l: LayerId, f: FrameIdx) -> Vec<TileRef> {
    let c = d.sprite.s.cels[&(l, f)];
    d.sprite.s.grids[&c.image].cells.clone()
}

fn count(d: &Document, ts: TilesetId) -> usize {
    d.sprite.s.tilesets.iter().find(|t| t.id == ts).unwrap().tiles.len()
}

fn tile_pen(tile: TileRef) -> StrokeSettings {
    StrokeSettings { tool: Tool::Pencil, tile_mode: TileMode::Tiles, tile, ..Default::default() }
}

/// Un gesto en modo tiles por esos píxeles finos.
fn place(d: &mut Document, l: LayerId, f: FrameIdx, s: StrokeSettings, pts: &[(i32, i32)]) {
    d.stroke_begin(l, f, s, pts[0].0, pts[0].1).unwrap();
    d.stroke_move(&pts[1..]);
    d.stroke_end();
}

#[test]
fn new_tilemap_layer_brings_its_tileset_in_one_step() {
    let mut d = doc(8, 8, 1);
    let steps = d.history.undo.len();
    let (l, ts) = tiles(&mut d, 4, 4);
    assert_eq!(d.history.undo.len(), steps + 1);
    assert_eq!(count(&d, ts), 1, "solo el tile vacío");
    let m = d.meta();
    assert_eq!((m.tilesets.len(), m.tilesets[0].tile_w, m.tilesets[0].count), (1, 4, 1));
    assert_eq!(m.layers.iter().find(|x| x.id == l).unwrap().tileset, Some(ts));
    let json = serde_json::to_value(&m).unwrap();
    assert_eq!(json["layers"][1]["kind"], "tilemap");
    assert_eq!(d.undo().as_deref(), Some("nueva capa de tiles"));
    assert!(d.sprite.s.tilesets.is_empty() && d.sprite.layer(l).is_none());
    d.redo();
    // Otra capa con el mismo tileset.
    let l2 = d.layer_add_tilemap(Some(l), Some(ts), 0, 0).unwrap();
    ok(&mut d);
    assert_eq!((d.sprite.layer(l2).unwrap().tileset, d.sprite.s.tilesets.len()), (Some(ts), 1));
    assert!(d.layer_add_tilemap(None, Some(999), 0, 0).is_err());
    assert!(d.layer_add_tilemap(None, None, 0, 4).is_err());
}

#[test]
fn auto_mode_reuses_changes_in_place_or_adds() {
    let mut d = doc(8, 8, 1);
    let (l, ts) = tiles(&mut d, 4, 4);
    draw(&mut d, l, 0, &[(0, 0)], RED, TilePixelMode::Auto);
    ok(&mut d);
    assert_eq!(grid(&d, l, 0), vec![1, 0, 0, 0]);
    assert_eq!(count(&d, ts), 2);
    // El mismo dibujo en otra celda: el mismo tile.
    draw(&mut d, l, 0, &[(4, 0)], RED, TilePixelMode::Auto);
    ok(&mut d);
    assert_eq!((grid(&d, l, 0), count(&d, ts)), (vec![1, 1, 0, 0], 2));
    // Cambiar una celda cuyo tile usan dos: uno nuevo; la otra no cambia.
    draw(&mut d, l, 0, &[(3, 3)], BLUE, TilePixelMode::Auto);
    ok(&mut d);
    assert_eq!((grid(&d, l, 0), count(&d, ts)), (vec![2, 1, 0, 0], 3));
    assert_eq!((d.pick(0, 3, 3), d.pick(0, 7, 3), d.pick(0, 4, 0)), (BLUE, NONE, RED));
    // Ahora el tile 2 solo lo usa esa celda: se cambia en su sitio.
    draw(&mut d, l, 0, &[(1, 1)], GREEN, TilePixelMode::Auto);
    ok(&mut d);
    assert_eq!((grid(&d, l, 0), count(&d, ts)), (vec![2, 1, 0, 0], 3));
    // Borrarla entera la deja en el tile 0.
    let er = StrokeSettings { tool: Tool::Eraser, size: 4, ..pen(NONE, TilePixelMode::Auto) };
    d.stroke_begin(l, 0, er, 2, 2).unwrap();
    d.stroke_end();
    ok(&mut d);
    // Quedó solo el punto rojo de (0, 0): es el tile 1, que ya existía.
    assert_eq!((grid(&d, l, 0), count(&d, ts)), (vec![1, 1, 0, 0], 3));
    // Cada gesto, un paso.
    assert_eq!(d.undo().as_deref(), Some("borrado"));
    assert_eq!(grid(&d, l, 0), vec![2, 1, 0, 0]);
    assert_eq!(d.undo().as_deref(), Some("trazo de lápiz"));
    assert_eq!(d.pick(0, 1, 1), NONE);
}

#[test]
fn auto_mode_finds_flipped_and_turned_tiles() {
    let mut d = doc(8, 8, 1);
    let (l, ts) = tiles(&mut d, 4, 4);
    // Una «L» en la celda 0: no es simétrica de ninguna forma.
    draw(&mut d, l, 0, &[(0, 0), (0, 1), (0, 2), (1, 2)], RED, TilePixelMode::Auto);
    // Volteada en horizontal en la celda (1, 0).
    draw(&mut d, l, 0, &[(7, 0), (7, 1), (7, 2), (6, 2)], RED, TilePixelMode::Auto);
    // En vertical en la (0, 1).
    draw(&mut d, l, 0, &[(0, 7), (0, 6), (0, 5), (1, 5)], RED, TilePixelMode::Auto);
    // Girada un cuarto (trasponer y voltear) en la (1, 1).
    draw(&mut d, l, 0, &[(4, 4), (5, 4), (6, 4), (6, 5)], RED, TilePixelMode::Auto);
    ok(&mut d);
    assert_eq!(count(&d, ts), 2, "un solo tile para las cuatro");
    let g = grid(&d, l, 0);
    assert_eq!(g[..3], [1, 1 | TILE_FLIP_X, 1 | TILE_FLIP_Y]);
    assert_eq!(g[3] & TILE_INDEX, 1);
    assert!(g[3] & TILE_FLIP_D != 0);
    assert_eq!(d.pick(0, 6, 5), RED);
}

#[test]
fn manual_mode_changes_the_tile_everywhere() {
    let mut d = doc(8, 8, 1);
    let (l, ts) = tiles(&mut d, 4, 4);
    d.frame_add(0, false);
    draw(&mut d, l, 0, &[(0, 0)], RED, TilePixelMode::Auto);
    draw(&mut d, l, 0, &[(4, 0)], RED, TilePixelMode::Auto);
    draw(&mut d, l, 1, &[(4, 4)], RED, TilePixelMode::Auto);
    assert_eq!((grid(&d, l, 0), grid(&d, l, 1), count(&d, ts)), (vec![1, 1, 0, 0], vec![0, 0, 0, 1], 2));
    // Un punto en una celda cambia las tres, también la del otro frame.
    draw(&mut d, l, 0, &[(1, 1)], BLUE, TilePixelMode::Manual);
    ok(&mut d);
    assert_eq!(count(&d, ts), 2, "no se crean tiles");
    assert_eq!((d.pick(0, 1, 1), d.pick(0, 5, 1), d.pick(1, 5, 5)), (BLUE, BLUE, BLUE));
    // Un gesto que pasa por dos celdas con el mismo tile: se juntan los dos cambios.
    draw(&mut d, l, 0, &[(2, 0), (6, 3)], GREEN, TilePixelMode::Manual);
    ok(&mut d);
    let t = d.tile_image(ts, 1).unwrap().clone();
    assert_eq!((t.get(2, 0), t.get(2, 3), t.get(0, 0)), (Some(GREEN), Some(GREEN), Some(RED)));
    assert_eq!((d.pick(0, 2, 3), d.pick(0, 6, 0)), (GREEN, GREEN));
    // Con volteo, lo pintado va a su sitio en el tile.
    place(&mut d, l, 0, tile_pen(1 | TILE_FLIP_X), &[(0, 4)]);
    draw(&mut d, l, 0, &[(3, 7)], BLUE, TilePixelMode::Manual);
    ok(&mut d);
    assert_eq!(d.tile_image(ts, 1).unwrap().get(0, 3), Some(BLUE));
    assert_eq!((d.pick(0, 0, 3), d.pick(0, 3, 7)), (BLUE, BLUE));
    // En una celda vacía, lo pintado se descarta.
    let steps = d.history.undo.len();
    draw(&mut d, l, 1, &[(1, 1)], BLUE, TilePixelMode::Manual);
    ok(&mut d);
    assert_eq!((d.pick(1, 1, 1), grid(&d, l, 1)[0]), (NONE, 0));
    assert!(d.history.undo.len() <= steps + 1);
}

#[test]
fn stack_mode_always_adds() {
    let mut d = doc(8, 8, 1);
    let (l, ts) = tiles(&mut d, 4, 4);
    draw(&mut d, l, 0, &[(0, 0)], RED, TilePixelMode::Stack);
    draw(&mut d, l, 0, &[(4, 0)], RED, TilePixelMode::Stack);
    ok(&mut d);
    assert_eq!((grid(&d, l, 0), count(&d, ts)), (vec![1, 2, 0, 0], 3));
    // Repintar una celda que ya tiene tile: otro más, y el de antes se queda.
    draw(&mut d, l, 0, &[(1, 0)], RED, TilePixelMode::Stack);
    ok(&mut d);
    assert_eq!((grid(&d, l, 0), count(&d, ts)), (vec![3, 2, 0, 0], 4));
    assert_eq!(d.undo().as_deref(), Some("trazo de lápiz"));
    assert_eq!(count(&d, ts), 3);
}

#[test]
fn tiles_mode_pencil_eraser_fill_and_pick() {
    let mut d = doc(8, 8, 1);
    let (l, ts) = tiles(&mut d, 4, 4);
    draw(&mut d, l, 0, &[(0, 0), (1, 0)], RED, TilePixelMode::Auto);
    let steps = d.history.undo.len();
    // Lápiz con el tile volteado, arrastrando por dos celdas: un paso.
    place(&mut d, l, 0, tile_pen(1 | TILE_FLIP_X), &[(0, 4), (5, 6)]);
    ok(&mut d);
    assert_eq!(d.history.undo.len(), steps + 1);
    assert_eq!(grid(&d, l, 0), vec![1, 0, 1 | TILE_FLIP_X, 1 | TILE_FLIP_X]);
    assert_eq!((d.pick(0, 3, 4), d.pick(0, 0, 4), d.pick(0, 7, 4)), (RED, NONE, RED));
    assert_eq!((d.tile_at(l, 0, 6, 6), d.tile_at(l, 0, 8, 0), d.tile_at(l, 1, 0, 0)), (Some(1 | TILE_FLIP_X), None, None));
    // Las demás herramientas no hacen nada en modo tiles.
    let line = StrokeSettings { tool: Tool::Line, ..tile_pen(1) };
    place(&mut d, l, 0, line, &[(4, 0), (7, 0)]);
    assert_eq!(d.history.undo.len(), steps + 1);
    // Borrador: el tile 0.
    place(&mut d, l, 0, StrokeSettings { tool: Tool::Eraser, ..tile_pen(1) }, &[(4, 4)]);
    ok(&mut d);
    assert_eq!(grid(&d, l, 0), vec![1, 0, 1 | TILE_FLIP_X, 0]);
    assert_eq!(d.undo().as_deref(), Some("borrar tiles"));
    d.redo();
    // Bote: las celdas contiguas con el mismo tile.
    let o = FillOpts { tile_mode: TileMode::Tiles, tile: 1 | TILE_FLIP_Y, ..Default::default() };
    assert!(d.fill_with(l, 0, 5, 1, RED, o).unwrap());
    ok(&mut d);
    assert_eq!(grid(&d, l, 0), vec![1, 1 | TILE_FLIP_Y, 1 | TILE_FLIP_X, 1 | TILE_FLIP_Y]);
    assert_eq!(d.undo().as_deref(), Some("rellenar tiles"));
    d.redo();
    // Lo mismo otra vez no cambia nada.
    assert!(!d.fill_with(l, 0, 5, 1, RED, o).unwrap());
    // Un frame sin cel: el lápiz lo crea.
    d.frame_add(0, false);
    place(&mut d, l, 1, tile_pen(1), &[(0, 0)]);
    ok(&mut d);
    assert_eq!(grid(&d, l, 1), vec![1, 0, 0, 0]);
    // Errores: tile que no existe; diagonal sin ser cuadrado.
    assert!(d.stroke_begin(l, 0, tile_pen(9), 0, 0).is_err());
    let (l2, _) = tiles(&mut d, 4, 2);
    draw(&mut d, l2, 0, &[(0, 0)], RED, TilePixelMode::Auto);
    assert!(d.stroke_begin(l2, 0, tile_pen(1 | TILE_FLIP_D), 0, 0).is_err());
    let _ = ts;
}

#[test]
fn tile_list_operations_renumber_cells() {
    let mut d = doc(8, 4, 1);
    let (l, ts) = tiles(&mut d, 4, 4);
    draw(&mut d, l, 0, &[(0, 0)], RED, TilePixelMode::Auto);
    draw(&mut d, l, 0, &[(4, 0)], BLUE, TilePixelMode::Auto);
    assert_eq!(grid(&d, l, 0), vec![1, 2]);
    // Uno vacío detrás del 0: los demás suben.
    assert_eq!(d.tile_add(ts, 0).unwrap(), 1);
    ok(&mut d);
    assert_eq!((grid(&d, l, 0), count(&d, ts)), (vec![2, 3], 4));
    assert_eq!(d.tile_duplicate(ts, 3).unwrap(), 4);
    ok(&mut d);
    assert_eq!(d.tile_image(ts, 4), d.tile_image(ts, 3));
    // Mover el 3 al 1: las celdas siguen viéndose igual.
    let before = shot(&d);
    d.tile_move(ts, 3, 1).unwrap();
    ok(&mut d);
    assert_eq!((grid(&d, l, 0), shot(&d)), (vec![3, 1], before));
    // Borrar el que usa una celda: queda vacía.
    d.tile_remove(ts, 3).unwrap();
    ok(&mut d);
    assert_eq!((grid(&d, l, 0), d.pick(0, 0, 0), d.pick(0, 4, 0)), (vec![0, 1], NONE, BLUE));
    assert_eq!(d.tiles_remove_unused(ts).unwrap(), 2);
    ok(&mut d);
    assert_eq!((grid(&d, l, 0), count(&d, ts)), (vec![0, 1], 2));
    assert_eq!(d.tiles_remove_unused(ts).unwrap(), 0);
    assert!(d.tile_remove(ts, 0).is_err() && d.tile_move(ts, 0, 1).is_err());
    d.tileset_set(ts, TilesetProps { name: Some("Suelo".into()), base_index: Some(0) }).unwrap();
    ok(&mut d);
    assert_eq!((d.meta().tilesets[0].name.as_str(), d.meta().tilesets[0].base_index), ("Suelo", 0));
    let strip = d.tileset_strip(ts).unwrap();
    assert_eq!((strip.width, strip.height, strip.get(4, 0)), (8, 4, Some(BLUE)));
}

#[test]
fn convert_layer_to_tiles_and_back() {
    let mut d = doc(8, 8, 1);
    let l = d.sprite.s.layers[0].id;
    let paint = |d: &mut Document, f: FrameIdx, pts: &[(i32, i32)]| {
        for &(x, y) in pts {
            d.stroke_begin(l, f, pen(RED, TilePixelMode::Auto), x, y).unwrap();
            d.stroke_end();
        }
    };
    paint(&mut d, 0, &[(0, 0), (1, 0), (4, 0), (5, 0), (7, 4), (6, 4)]);
    d.frame_add(0, true);
    paint(&mut d, 1, &[(0, 7)]);
    let before = shot(&d);
    let steps = d.history.undo.len();
    let ts = d.layer_to_tilemap(l, 4, 4).unwrap();
    ok(&mut d);
    assert_eq!(d.history.undo.len(), steps + 1);
    assert_eq!(shot(&d), before, "se ve igual");
    // (0,0)-(1,0) y su copia y su reflejo son el mismo tile; el punto de abajo, otro.
    assert_eq!(count(&d, ts), 3);
    assert_eq!(grid(&d, l, 0), vec![1, 1, 0, 1 | TILE_FLIP_X]);
    assert_eq!(d.sprite.layer(l).unwrap().kind, LayerKind::Tilemap);
    d.layer_to_image(l).unwrap();
    ok(&mut d);
    assert_eq!((d.sprite.layer(l).unwrap().kind, shot(&d)), (LayerKind::Image, before.clone()));
    assert_eq!(d.sprite.s.tilesets.len(), 1, "el tileset se queda");
    d.undo();
    d.undo();
    assert_eq!(d.sprite.layer(l).unwrap().kind, LayerKind::Image);
    assert!(d.sprite.s.tilesets.is_empty());
    assert_eq!(shot(&d), before);
}

/// Una capa de tiles de 6×4 píxeles con tiles de 2×2 y algo dibujado.
fn painted(sub: u8) -> (Document, LayerId, TilesetId) {
    let mut d = doc(6, 4, sub);
    let (l, ts) = tiles(&mut d, 2, 2);
    draw(&mut d, l, 0, &[(0, 0), (1, 0), (1, 1)], RED, TilePixelMode::Auto);
    draw(&mut d, l, 0, &[(4, 2)], BLUE, TilePixelMode::Auto);
    d.frame_add(0, true);
    draw(&mut d, l, 1, &[(2, 2)], GREEN, TilePixelMode::Auto);
    ok(&mut d);
    (d, l, ts)
}

/// Lo que se ve en el frame `f`, en píxeles: (ancho, alto, colores por filas).
fn seen(d: &Document, f: FrameIdx) -> Vec<Rgba> {
    let mut b = Vec::new();
    d.render(f, &mut b);
    b.chunks_exact(4).map(|p| [p[0], p[1], p[2], p[3]]).collect()
}

#[test]
fn whole_sprite_changes_retile() {
    let (mut d, l, ts) = painted(1);
    let flipped: Vec<Rgba> = seen(&d, 0).chunks(6).flat_map(|r| r.iter().rev().copied().collect::<Vec<_>>()).collect();
    let tiles_before = count(&d, ts);
    d.flip(true, None).unwrap();
    ok(&mut d);
    assert_eq!(seen(&d, 0), flipped);
    assert_eq!(count(&d, ts), tiles_before, "volteado, se reutilizan los tiles con volteo");
    assert!(grid(&d, l, 0).iter().any(|&r| r & TILE_FLIP_X != 0));
    d.undo();
    // Girar un lienzo que no es cuadrado: la cuadrícula cambia de forma.
    d.rotate(1);
    ok(&mut d);
    assert_eq!((d.sprite.width, d.sprite.height), (4, 6));
    let c = d.sprite.s.cels[&(l, 0)];
    assert_eq!((d.sprite.s.grids[&c.image].cols, d.sprite.s.grids[&c.image].rows), (2, 3));
    assert_eq!(d.pick(0, 3, 0), RED);
    d.rotate(3);
    ok(&mut d);
    d.resize_canvas(1, 0, 1, 1).unwrap();
    ok(&mut d);
    assert_eq!((d.pick(0, 1, 0), d.pick(0, 5, 2)), (RED, BLUE));
    let c = d.sprite.s.cels[&(l, 0)];
    assert_eq!((d.sprite.s.grids[&c.image].cols, d.sprite.s.grids[&c.image].rows), (4, 3));
    d.resize_sprite(16, 10).unwrap();
    ok(&mut d);
    d.resize_sprite(8, 5).unwrap();
    ok(&mut d);
    assert!(d.trim().unwrap());
    ok(&mut d);
    d.set_color_mode(ColorMode::Grayscale, false);
    ok(&mut d);
}

#[test]
fn subdivision_keeps_tile_size_in_pixels() {
    let (mut d, l, ts) = painted(1);
    let before = seen(&d, 0);
    d.set_subdivision(2).unwrap();
    ok(&mut d);
    let t = d.tile_image(ts, 1).unwrap();
    assert_eq!((t.width, t.height), (4, 4));
    assert_eq!(d.pick(0, 2, 0), RED);
    // Un sub-píxel en una celda: sigue siendo de tiles.
    let s = StrokeSettings { unit: BrushUnit::Subpixel, ..pen(BLUE, TilePixelMode::Auto) };
    d.stroke_begin(l, 0, s, 11, 7).unwrap();
    d.stroke_end();
    ok(&mut d);
    assert_eq!((d.pick(0, 11, 7), d.pick(0, 10, 7)), (BLUE, NONE));
    d.undo();
    d.set_subdivision(1).unwrap();
    ok(&mut d);
    assert_eq!(seen(&d, 0), before);
}

#[test]
fn selection_moves_clears_and_pastes_retile() {
    let (mut d, l, _) = painted(1);
    d.select_rect(0, 0, 2, 2, SelectMode::Replace);
    d.float_begin(&[l], 0, false).unwrap();
    let mut t = d.floating().unwrap();
    t.x += 3;
    t.y += 1;
    d.float_set(t).unwrap();
    d.float_drop();
    ok(&mut d);
    assert_eq!((d.pick(0, 0, 0), d.pick(0, 3, 1), d.pick(0, 4, 2)), (NONE, RED, RED));
    d.select_rect(4, 2, 2, 2, SelectMode::Replace);
    assert!(d.clear_selection(&[l], 0, "borrar").unwrap());
    ok(&mut d);
    assert_eq!(d.pick(0, 4, 2), NONE);
    d.flip(false, Some((&[l], 0, (0, 1)))).unwrap();
    ok(&mut d);
    d.deselect();
    let (r, img) = d.copy_selection(l, 1);
    d.paste(vec![(l, img)], 0, 1, r.x + 1, r.y).unwrap();
    d.float_drop();
    ok(&mut d);
    // Mover el cel: la capa de tiles se queda en (0, 0) y se re-tesela.
    d.stroke_begin(l, 1, StrokeSettings { tool: Tool::Move, ..Default::default() }, 0, 0).unwrap();
    d.stroke_move(&[(1, 0)]);
    d.stroke_end();
    ok(&mut d);
    assert_eq!(d.pick(1, 3, 2), GREEN);
    d.center(&[l], 1, true, true, 1).unwrap();
    ok(&mut d);
    d.invert_colors(&[l], (0, 1)).unwrap();
    ok(&mut d);
    // Con un lienzo que no es múltiplo del tile, la caché es más grande que él.
    let mut d = doc(5, 5, 1);
    let (l, _) = tiles(&mut d, 2, 2);
    draw(&mut d, l, 0, &[(4, 4)], RED, TilePixelMode::Auto);
    draw(&mut d, l, 0, &[(0, 0)], RED, TilePixelMode::Auto);
    ok(&mut d);
    let c = d.sprite.s.cels[&(l, 0)];
    assert_eq!(d.sprite.images[&c.image].width, 6);
    assert!(d.fill_with(l, 0, 3, 3, BLUE, FillOpts::default()).unwrap());
    ok(&mut d);
    assert_eq!((d.pick(0, 4, 4), d.pick(0, 3, 3), d.pick(0, 1, 1)), (RED, BLUE, BLUE));
}

#[test]
fn frames_links_and_layers_keep_grids() {
    let (mut d, l, ts) = painted(1);
    let g = grid(&d, l, 0);
    d.frame_add(1, true);
    ok(&mut d);
    assert_eq!(grid(&d, l, 2), grid(&d, l, 1));
    d.cel_copy(l, 0, 2).unwrap();
    ok(&mut d);
    assert_eq!(grid(&d, l, 2), g);
    d.cel_link(l, 0, 1).unwrap();
    ok(&mut d);
    // Pintar en uno de los enlazados cambia los dos.
    draw(&mut d, l, 1, &[(5, 3)], GREEN, TilePixelMode::Auto);
    ok(&mut d);
    assert_eq!((d.pick(0, 5, 3), grid(&d, l, 0)), (GREEN, grid(&d, l, 1)));
    d.cel_unlink(l, 1).unwrap();
    ok(&mut d);
    assert_eq!(grid(&d, l, 0), grid(&d, l, 1));
    // Duplicar la capa: mismo tileset.
    let p = d.layers_duplicate(&[l]).unwrap();
    ok(&mut d);
    let dup = p.layers[0];
    assert_eq!((d.sprite.layer(dup).unwrap().tileset, d.sprite.s.tilesets.len()), (Some(ts), 1));
    assert_eq!(grid(&d, dup, 0), grid(&d, l, 0));
    // Borrar las capas: el tileset se queda y entonces se puede borrar.
    assert!(d.tileset_remove(ts).is_err());
    d.layer_remove(dup).unwrap();
    d.layer_remove(l).unwrap();
    ok(&mut d);
    assert_eq!(d.sprite.s.tilesets.len(), 1);
    d.tileset_remove(ts).unwrap();
    ok(&mut d);
    assert!(d.sprite.s.tilesets.is_empty());
}

#[test]
fn copy_and_paste_take_the_tileset_along() {
    let (mut d, l, ts) = painted(1);
    let clip = d.copy_layers(&[l]).unwrap();
    // En otro sprite, el tileset viaja con la capa.
    let mut e = doc(6, 4, 1);
    let p = e.paste_clip(&clip, &[e.sprite.s.layers[0].id], 0).unwrap();
    ok(&mut e);
    let nl = p.layers[0];
    let ets = e.sprite.layer(nl).unwrap().tileset.unwrap();
    assert_eq!((e.sprite.s.tilesets.len(), count(&e, ets)), (1, count(&d, ts)));
    assert_eq!((grid(&e, nl, 0), shot(&e)[0].clone()), (grid(&d, l, 0), shot(&d)[0].clone()));
    // Pegarla otra vez usa ese mismo tileset.
    e.paste_clip(&clip, &[nl], 0).unwrap();
    ok(&mut e);
    assert_eq!(e.sprite.s.tilesets.len(), 1);
    // En uno con otra subdivisión, el tileset se adapta.
    let mut f = doc(6, 4, 2);
    f.paste_clip(&clip, &[f.sprite.s.layers[0].id], 0).unwrap();
    ok(&mut f);
    assert_eq!(f.tile_image(f.sprite.s.tilesets[0].id, 1).unwrap().width, 4);
    assert_eq!(f.pick(0, 2, 0), RED);
    // Cels de tiles pegados en una capa de imagen: son píxeles.
    let cels = d.copy_cels(&[l], 0, 0).unwrap();
    let img_layer = d.sprite.s.layers[0].id;
    d.paste_clip(&cels, &[img_layer], 1).unwrap();
    ok(&mut d);
    assert_eq!(d.sprite.layer(img_layer).unwrap().kind, LayerKind::Image);
    // Frames enteros, en el mismo sprite.
    let fr = d.copy_frames(0, 0).unwrap();
    d.paste_clip(&fr, &[], 1).unwrap();
    ok(&mut d);
    assert_eq!(grid(&d, l, 2), grid(&d, l, 0));
}

#[test]
fn save_and_open_keep_tiles() {
    let (mut d, l, ts) = painted(2);
    place(&mut d, l, 0, tile_pen(1 | TILE_FLIP_X | TILE_FLIP_D), &[(0, 4)]);
    d.cel_link(l, 0, 1).unwrap();
    let l2 = d.layer_add_tilemap(Some(l), Some(ts), 0, 0).unwrap();
    place(&mut d, l2, 0, tile_pen(2 | TILE_FLIP_Y), &[(8, 0)]);
    d.tileset_set(ts, TilesetProps { name: Some("Muro".into()), base_index: Some(5) }).unwrap();
    d.tile_add(ts, 9).unwrap();
    ok(&mut d);
    let bytes = d.save_bytes().unwrap();
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
    let mut json = String::new();
    std::io::Read::read_to_string(&mut zip.by_name("manifest.json").unwrap(), &mut json).unwrap();
    let m: serde_json::Value = serde_json::from_str(&json).unwrap();
    assert_eq!(m["format_version"], 3);
    assert_eq!(m["tilesets"][0]["name"], "Muro");
    let e = crate::open_bytes(&bytes, 3).unwrap();
    e.sprite.validate().unwrap();
    assert_eq!(shot(&e), shot(&d));
    let (et, dt) = (&e.sprite.s.tilesets[0], &d.sprite.s.tilesets[0]);
    assert_eq!((et.name.as_str(), et.base_index, et.tile_w, et.tiles.len()), ("Muro", 5, 2, dt.tiles.len()));
    for i in 0..dt.tiles.len() {
        assert_eq!(e.tile_image(et.id, i), d.tile_image(dt.id, i));
    }
    let el = e.sprite.s.layers.iter().find(|x| x.name == d.sprite.layer(l).unwrap().name).unwrap().id;
    assert_eq!(grid(&e, el, 0), grid(&d, l, 0));
    assert!(e.meta().cels.iter().any(|c| c.layer == el && c.linked), "siguen enlazados");
    // Sin tiles se guarda con la versión de antes.
    let mut plain = doc(4, 4, 1);
    let bytes = plain.save_bytes().unwrap();
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
    let mut json = String::new();
    std::io::Read::read_to_string(&mut zip.by_name("manifest.json").unwrap(), &mut json).unwrap();
    assert_eq!(serde_json::from_str::<serde_json::Value>(&json).unwrap()["format_version"], 1);
}

#[test]
fn merge_and_other_documents() {
    let (mut d, l, ts) = painted(1);
    let base = d.sprite.s.layers[0].id;
    let before = shot(&d);
    let m = d.layer_merge_down(l).unwrap();
    ok(&mut d);
    assert_eq!((m, d.sprite.layer(m).unwrap().kind, shot(&d)), (base, LayerKind::Image, before));
    assert!(d.tile_image(ts, 1).is_some(), "el tileset sigue con sus tiles");
    d.undo();
    // Un sprite nuevo con lo seleccionado: las capas de tiles son de imagen.
    d.select_rect(1, 0, 3, 3, SelectMode::Replace);
    let e = d.from_selection((0, 1), 9).unwrap();
    e.sprite.validate().unwrap();
    assert!(e.sprite.s.tilesets.is_empty());
    assert_eq!(e.pick(0, 0, 0), RED);
    // Exportar a .ase, de momento como capa de imagen.
    let ase = crate::ase::save(&d.sprite, false).unwrap();
    let back = crate::open_bytes(&ase, 4).unwrap();
    assert_eq!(back.pick(0, 1, 1), RED);
}

#[test]
fn wrap_crosses_the_edge_one_cell_at_a_time() {
    let mut d = doc(32, 8, 1);
    let (l, ts) = tiles(&mut d, 8, 8);
    d.tile_add(ts, 0).unwrap();
    let pen = StrokeSettings { tile_x: true, ..tile_pen(1) };
    place(&mut d, l, 0, pen, &[(31, 0), (33, 0)]);
    ok(&mut d);
    assert_eq!(grid(&d, l, 0), vec![1, 0, 0, 1]);
    // Más lejos: las celdas de en medio, envueltas una a una.
    place(&mut d, l, 0, StrokeSettings { tile_x: true, ..tile_pen(0) }, &[(-9, 0), (-1, 0)]);
    ok(&mut d);
    assert_eq!(grid(&d, l, 0), vec![1, 0, 0, 0]);
    // Sin mosaico, lo de fuera no cuenta pero la línea sigue entrando.
    place(&mut d, l, 0, tile_pen(1), &[(-20, 0), (20, 0)]);
    ok(&mut d);
    assert_eq!(grid(&d, l, 0), vec![1, 1, 1, 0]);
    // El bote con mosaico, desde fuera del lienzo.
    let o = FillOpts { tile_mode: TileMode::Tiles, tile: 0, tile_x: true, ..Default::default() };
    assert!(d.fill_with(l, 0, 33, 0, RED, o).unwrap());
    ok(&mut d);
    assert_eq!(grid(&d, l, 0), vec![0, 0, 0, 0]);
}

#[test]
fn pasting_tiles_follows_the_color_mode_and_leaves_no_strays() {
    let (mut d, l, _) = painted(1);
    // En un sprite de grises: los tiles y la imagen del cel, en grises.
    let mut e = Document::new(6, 4, ColorMode::Grayscale, Background::Transparent, 1, 9).unwrap();
    let clip = d.copy_layers(&[l]).unwrap();
    let p = e.paste_clip(&clip, &[e.sprite.s.layers[0].id], 0).unwrap();
    ok(&mut e);
    let px = e.pick(0, 0, 0);
    assert!(px[0] == px[1] && px[1] == px[2] && px[3] == 255, "{px:?}");
    // Y los cels sueltos, sobre esa capa (la cuadrícula se copia y se pinta aquí).
    let nl = p.layers[0];
    let cels = d.copy_cels(&[l], 0, 0).unwrap();
    e.paste_clip(&cels, &[nl], 0).unwrap();
    ok(&mut e);
    let px = e.pick(0, 0, 0);
    assert!(px[0] == px[1] && px[1] == px[2], "{px:?}");
    assert_eq!(e.sprite.s.tilesets.len(), 1);
    // Cels sobre una capa de tiles con otro tileset: se re-tesela con el suyo
    // y no queda un tileset de más.
    let mut f = doc(6, 4, 1);
    let (fl, fts) = tiles(&mut f, 2, 2);
    f.paste_clip(&cels, &[fl], 0).unwrap();
    ok(&mut f);
    assert_eq!(f.sprite.s.tilesets.len(), 1);
    assert_eq!(f.sprite.layer(fl).unwrap().tileset, Some(fts));
    assert_eq!(shot(&f)[0], shot(&d)[0]);
    let _ = &mut d;
}

#[test]
fn tileset_changes_wait_for_the_stroke() {
    let (mut d, l, ts) = painted(1);
    let before = d.history.undo.len();
    d.stroke_begin(l, 0, tile_pen(1), 4, 0).unwrap();
    assert!(d.tile_remove(ts, 1).is_err());
    assert!(d.tile_add(ts, 0).is_err());
    assert!(d.tile_move(ts, 1, 2).is_err());
    assert!(d.tiles_remove_unused(ts).is_err());
    assert!(d.tileset_add("", 2, 2).is_err());
    assert!(d.tileset_set(ts, TilesetProps::default()).is_err());
    assert!(d.layer_add_tilemap(None, Some(ts), 0, 0).is_err());
    assert!(d.layer_to_image(l).is_err());
    assert!(d.tiles_fill(l, 0, 0, 0, 1, true, (false, false)).is_err());
    d.stroke_move(&[(5, 0)]);
    d.stroke_end();
    ok(&mut d);
    assert_eq!(d.history.undo.len(), before + 1);
    // Lo mismo con un trazo de píxeles a medias.
    d.stroke_begin(l, 0, pen(BLUE, TilePixelMode::Auto), 0, 0).unwrap();
    assert!(d.tile_remove(ts, 1).is_err());
    assert!(d.stroke_begin(l, 0, tile_pen(1), 0, 0).is_err());
    d.stroke_end();
    ok(&mut d);
}

#[test]
fn a_document_made_from_images_can_take_tiles() {
    let img = |c| {
        let mut i = Image::new(4, 4);
        i.set(0, 0, c);
        i
    };
    let mut d = Document::from_images(vec![("a".into(), img(RED)), ("b".into(), img(BLUE)), ("c".into(), img(GREEN))], 3).unwrap();
    let (l, _) = tiles(&mut d, 2, 2);
    draw(&mut d, l, 0, &[(0, 0)], RED, TilePixelMode::Auto);
    ok(&mut d);
    assert_eq!(grid(&d, l, 0), vec![1, 0, 0, 0]);
}

#[test]
fn the_empty_tile_has_no_flips() {
    let mut d = doc(8, 4, 1);
    let (l, _) = tiles(&mut d, 4, 4);
    draw(&mut d, l, 0, &[(0, 0)], RED, TilePixelMode::Auto);
    place(&mut d, l, 0, tile_pen(TILE_FLIP_X | TILE_FLIP_Y), &[(4, 0)]);
    ok(&mut d);
    assert_eq!(grid(&d, l, 0), vec![1, 0]);
    // El borrador sobre una celda vacía no deja nada que deshacer.
    let steps = d.history.undo.len();
    place(&mut d, l, 0, tile_pen(TILE_FLIP_D), &[(4, 0)]);
    assert_eq!(d.history.undo.len(), steps);
    let o = FillOpts { tile_mode: TileMode::Tiles, tile: TILE_FLIP_X, ..Default::default() };
    assert!(d.fill_with(l, 0, 0, 0, RED, o).unwrap());
    ok(&mut d);
    assert_eq!(grid(&d, l, 0), vec![0, 0]);
    assert_eq!(d.tile_at(l, 0, 0, 0), Some(0));
    // Una celda guardada así se abre como 0.
    let c = d.sprite.s.cels[&(l, 0)];
    d.sprite.s.grids.get_mut(&c.image).unwrap().cells[1] = TILE_FLIP_Y;
    assert_eq!(d.tile_at(l, 0, 4, 0), Some(0));
    crate::tilemap::repaint_all(&mut d.sprite);
    assert_eq!(grid(&d, l, 0), vec![0, 0]);
}

#[test]
fn limits_do_not_overflow() {
    let mut d = doc(8, 4, 1);
    let (l, ts) = tiles(&mut d, 4, 4);
    assert_eq!(d.tile_add(ts, usize::MAX).unwrap(), 1);
    ok(&mut d);
    d.sprite.s.tilesets[0].tile_w = u32::MAX;
    assert!(d.sprite.validate().is_err());
    d.sprite.s.tilesets[0].tile_w = 4;
    // Un archivo con un tile enorme no se abre.
    let bytes = d.save_bytes().unwrap();
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
    let mut out = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).unwrap();
        let name = f.name().unwrap().to_string();
        let mut data = Vec::new();
        std::io::Read::read_to_end(&mut f, &mut data).unwrap();
        if name == "manifest.json" {
            let text = String::from_utf8(data).unwrap();
            assert!(text.contains("\"tile_width\""));
            let mut m: serde_json::Value = serde_json::from_str(&text).unwrap();
            m["tilesets"][0]["tile_width"] = 4_000_000_000u32.into();
            data = serde_json::to_vec(&m).unwrap();
        }
        out.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
        std::io::Write::write_all(&mut out, &data).unwrap();
    }
    let bad = out.finish().unwrap().into_inner();
    assert!(crate::open_bytes(&bad, 3).is_err());
    let _ = l;
}

#[test]
fn reuse_survives_undo_redo_and_tile_changes() {
    let mut d = doc(16, 4, 1);
    let (l, ts) = tiles(&mut d, 4, 4);
    draw(&mut d, l, 0, &[(0, 0)], RED, TilePixelMode::Auto);
    draw(&mut d, l, 0, &[(4, 0)], BLUE, TilePixelMode::Auto);
    // Cambiado en su sitio y deshecho: el rojo vuelve a ser el tile 1.
    draw(&mut d, l, 0, &[(1, 1)], GREEN, TilePixelMode::Auto);
    assert_eq!(grid(&d, l, 0), vec![1, 2, 0, 0]);
    d.undo();
    draw(&mut d, l, 0, &[(8, 0)], RED, TilePixelMode::Auto);
    ok(&mut d);
    assert_eq!(grid(&d, l, 0), vec![1, 2, 1, 0]);
    // Con los tiles cambiados de sitio, se encuentra el bueno.
    d.tile_move(ts, 1, 2).unwrap();
    draw(&mut d, l, 0, &[(12, 0)], BLUE, TilePixelMode::Auto);
    ok(&mut d);
    assert_eq!(grid(&d, l, 0), vec![2, 1, 2, 1]);
    // Uno cambiado a mano (en todas sus celdas) también.
    draw(&mut d, l, 0, &[(1, 0)], RED, TilePixelMode::Manual);
    let g = grid(&d, l, 0);
    d.frame_add(0, false);
    draw(&mut d, l, 1, &[(0, 0), (1, 0)], RED, TilePixelMode::Auto);
    ok(&mut d);
    assert_eq!(grid(&d, l, 1)[0], g[0]);
    assert_eq!(count(&d, ts), 3);
}

/// Medida a mano (`cargo test --release -- --ignored --nocapture cost`): un
/// trazo en modo píxeles con 48 frames y unos 1.500 tiles.
#[test]
#[ignore]
fn cost_of_a_stroke() {
    let mut d = doc(256, 256, 1);
    let l = d.sprite.s.layers[0].id;
    for f in 0..47 {
        d.frame_add(f, false);
    }
    // Cada celda de 8×8, un dibujo distinto (su número en binario).
    let mut k = 0u32;
    for f in 0..48u32 {
        let mut img = Image::new(256, 256);
        for cy in 0..32 {
            for cx in 0..32 {
                if (cx + cy) % 3 == 0 {
                    k = k % 1500 + 1;
                    for b in 0..16 {
                        if k >> b & 1 == 1 {
                            img.set(cx * 8 + b % 8, cy * 8 + b / 8, RED);
                        }
                    }
                }
            }
        }
        let id = d.ids.next_id();
        d.sprite.images.insert(id, img);
        d.sprite.s.cels.insert((l, f), Cel { image: id, x: 0, y: 0, opacity: 255 });
    }
    let ts = d.layer_to_tilemap(l, 8, 8).unwrap();
    eprintln!("tiles: {}", count(&d, ts));
    for (m, mode) in [TilePixelMode::Auto, TilePixelMode::Manual, TilePixelMode::Stack].into_iter().enumerate() {
        let t = std::time::Instant::now();
        for i in 0..20 {
            draw(&mut d, l, 5, &[(25 + i % 6, 6)], [10 * i as u8, 80 * m as u8, 0, 255], mode);
        }
        eprintln!("{mode:?}: {:.2} ms por trazo, {} tiles, pasos: {}", t.elapsed().as_secs_f64() * 1000.0 / 20.0, count(&d, ts), d.history.undo.len());
    }
}

#[test]
fn pattern_layer_fills_the_canvas_with_mirrored_tile_one() {
    let mut d = doc(8, 4, 1);
    let l = d.layer_add_pattern(None, 0, 2, 2, PatternMirror::Xy).unwrap();
    ok(&mut d);
    let ts = d.sprite.layer(l).unwrap().tileset.unwrap();
    assert_eq!(count(&d, ts), 2, "el vacío y el tile 1");
    let (x, y) = (TILE_FLIP_X, TILE_FLIP_Y);
    assert_eq!(grid(&d, l, 0), vec![1, 1 | x, 1, 1 | x, 1 | y, 1 | x | y, 1 | y, 1 | x | y]);
    // Los tiles pintados en modo manual se repiten, espejados, por todas las celdas.
    draw(&mut d, l, 0, &[(0, 0)], RED, TilePixelMode::Manual);
    ok(&mut d);
    let c = d.sprite.s.cels[&(l, 0)];
    let img = &d.sprite.images[&c.image];
    let red: Vec<(u32, u32)> = (0..4).flat_map(|y| (0..8).map(move |x| (x, y))).filter(|&(x, y)| img.get(x as i32, y as i32) == Some(RED)).collect();
    assert_eq!(red, vec![(0, 0), (3, 0), (4, 0), (7, 0), (0, 3), (3, 3), (4, 3), (7, 3)]);
}

#[test]
fn pattern_layer_is_one_undo_step() {
    let mut d = doc(8, 8, 1);
    let steps = d.history.undo.len();
    let before = d.sprite.s.clone();
    let l = d.layer_add_pattern(None, 0, 4, 4, PatternMirror::None).unwrap();
    assert_eq!(d.history.undo.len(), steps + 1);
    assert!(grid(&d, l, 0).iter().all(|&r| r == 1));
    assert_eq!(d.undo().as_deref(), Some("nuevo patrón de tiles"));
    assert_eq!(d.sprite.s, before);
    d.redo();
    d.sprite.validate().unwrap();
    assert_eq!(grid(&d, l, 0).len(), 4);
    assert!(d.layer_add_pattern(None, 5, 4, 4, PatternMirror::None).is_err());
}

#[test]
fn manual_mode_repeats_the_stroke_live() {
    let mut d = doc(8, 4, 1);
    let l = d.layer_add_pattern(None, 0, 4, 4, PatternMirror::X).unwrap();
    let at = |d: &Document, x: i32, y: i32| d.sprite.images[&d.sprite.s.cels[&(l, 0)].image].get(x, y);
    // Mientras dura el trazo, lo pintado ya sale espejado en la otra celda.
    let dirty = d.stroke_begin(l, 0, pen(RED, TilePixelMode::Manual), 0, 0).unwrap();
    assert_eq!((at(&d, 0, 0), at(&d, 7, 0)), (Some(RED), Some(RED)));
    assert!(dirty.contains(7, 0), "lo repetido también se redibuja");
    d.stroke_move(&[(5, 1)]);
    assert_eq!((at(&d, 5, 1), at(&d, 2, 1)), (Some(RED), Some(RED)), "pintar en la otra celda también se repite");
    d.stroke_end();
    ok(&mut d);
    let ts = d.sprite.layer(l).unwrap().tileset.unwrap();
    assert_eq!(count(&d, ts), 2, "sigue habiendo un solo tile");
    assert_eq!(at(&d, 7, 0), Some(RED));
    // Cancelar no deja nada, ni lo repetido.
    d.stroke_begin(l, 0, pen(BLUE, TilePixelMode::Manual), 1, 3).unwrap();
    assert_eq!(at(&d, 6, 3), Some(BLUE));
    d.stroke_cancel();
    assert_eq!((at(&d, 1, 3), at(&d, 6, 3)), (Some(NONE), Some(NONE)));
}
