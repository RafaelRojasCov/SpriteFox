//! Sprite de ejemplo propio (una maceta con un brote que se mece), para la
//! pantalla de inicio y los tests. Dibujado a mano para SpriteFox.

use crate::document::Document;
use crate::model::*;
use std::collections::HashMap;

const POT: [&str; 7] = [
    "....rrrrrrrr....",
    "....RRRRRRRR....",
    ".....rrrrrr.....",
    ".....rRRRRr.....",
    ".....rRRRRr.....",
    "......rrrr......",
    "................",
];

const SPROUT: [&str; 9] = [
    "................",
    ".......gg.......",
    "......gGGg......",
    ".....gGggG......",
    "......gGg..gg...",
    ".......g..gGGg..",
    ".......g.gGggg..",
    ".......gg.ggg...",
    "........g.......",
];

fn color(c: char) -> Option<Rgba> {
    match c {
        'g' => Some([47, 125, 70, 255]),
        'G' => Some([111, 207, 106, 255]),
        'r' => Some([122, 59, 34, 255]),
        'R' => Some([196, 105, 58, 255]),
        _ => None,
    }
}

fn paint(img: &mut Image, rows: &[&str], top: i32, dx: i32, sub: i32) {
    for (y, row) in rows.iter().enumerate() {
        for (x, ch) in row.chars().enumerate() {
            if let Some(c) = color(ch) {
                for yy in 0..sub {
                    for xx in 0..sub {
                        img.set((x as i32 + dx) * sub + xx, (y as i32 + top) * sub + yy, c);
                    }
                }
            }
        }
    }
}

/// 16×16 píxeles con subdivisión 2×2, dos capas, cuatro frames y una etiqueta.
pub fn sample(seed: u64) -> Document {
    let sub = 2;
    let mut ids = Ids::new(seed);
    let (w, h) = (16 * sub as u32, 16 * sub as u32);
    let pot_layer = ids.next_id();
    let sprout_layer = ids.next_id();
    let pot_img = ids.next_id();
    let mut images = HashMap::new();
    let mut cels = HashMap::new();
    let mut pot = Image::new(w, h);
    paint(&mut pot, &POT, 9, 0, sub);
    // Brillo fino de sub-píxel en el borde de la maceta.
    for (x, y) in [(10, 21), (11, 21), (10, 24)] {
        pot.set(x, y, [232, 154, 106, 255]);
    }
    images.insert(pot_img, pot);
    let sway = [0, 0, 1, 0];
    for (f, &dx) in sway.iter().enumerate() {
        cels.insert((pot_layer, f as u32), Cel { image: pot_img, x: 0, y: 0, opacity: 255 });
        let id = ids.next_id();
        let mut img = Image::new(w, h);
        paint(&mut img, &SPROUT, 0, dx, sub);
        img.set(15 + dx * sub, 4, [217, 247, 200, 255]);
        images.insert(id, img);
        cels.insert((sprout_layer, f as u32), Cel { image: id, x: 0, y: 0, opacity: 255 });
    }
    let layer = |id, uuid, name: &str, continuous| Layer {
        id,
        uuid,
        parent: None,
        kind: LayerKind::Image,
        name: name.into(),
        visible: true,
        locked: false,
        is_background: false,
        continuous,
        collapsed: false,
        reference: None,
        tileset: None,
        normal_of: None,
        clip: false,
        onion_ignore: false,
        blend: BlendMode::Normal,
        opacity: 255,
    };
    let sprite = Sprite {
        uuid: ids.uuid(),
        width: w,
        height: h,
        color_mode: ColorMode::Rgba,
        subdivision: sub as u8,
        pixel_ratio: (1, 1),
        grid: (8, 8),
        s: Structure {
            layers: vec![layer(pot_layer, ids.uuid(), "Maceta", true), layer(sprout_layer, ids.uuid(), "Brote", false)],
            frames: vec![Frame { duration_ms: 160 }; 4],
            cels,
            tags: vec![Tag { uuid: ids.uuid(), name: "Mecer".into(), from: 0, to: 3, direction: Direction::PingPong, repeat: 0, color: [111, 207, 106, 255] }],
            palette: default_palette(),
            palette_groups: vec![],
            palettes: vec![],
            palette_at: 0,
            tilesets: vec![],
            grids: Default::default(),
            motions: vec![],
            rig: None,
        },
        images,
        selection: None,
    };
    Document::from_sprite(sprite, ids)
}
