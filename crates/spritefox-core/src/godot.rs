//! El sprite como recurso de Godot 4: un `SpriteFrames` en texto (`.tres`), con
//! una animación por etiqueta, que recorta sus frames de la hoja que lleva al lado.

use crate::export::play_order;
use crate::model::{FrameIdx, Sprite};
use std::collections::HashSet;
use std::fmt::Write;

/// Dónde está un frame en la hoja.
#[derive(Clone, Copy, Debug)]
pub struct Cell {
    pub frame: FrameIdx,
    pub x: u32,
    pub y: u32,
    pub w: u32,
    pub h: u32,
}

/// Entradas que puede tener una animación: una etiqueta puede pedir 65 535 vueltas.
const MAX_ENTRIES: usize = 10_000;
/// Godot no admite frames que duren menos que esto, en frames.
const MIN_DURATION: f64 = 0.01;

struct Animation {
    name: String,
    /// Celdas, en el orden en que se ven.
    cells: Vec<usize>,
    looped: bool,
}

/// El `.tres`. `texture`: el nombre de la imagen, que va en su misma carpeta.
/// `old`: el `.tres` que había, para conservar el identificador con el que lo conocen las escenas.
pub fn sprite_frames(sp: &Sprite, cells: &[Cell], texture: &str, old: Option<&str>) -> String {
    let uid = old.and_then(uid_of).map(|u| format!(" uid=\"{u}\"")).unwrap_or_default();
    let mut o = format!("[gd_resource type=\"SpriteFrames\" load_steps={} format=3{uid}]\n\n", cells.len() + 2);
    writeln!(o, "[ext_resource type=\"Texture2D\" path={} id=\"1\"]\n", quoted(texture)).unwrap();
    for (i, c) in cells.iter().enumerate() {
        writeln!(o, "[sub_resource type=\"AtlasTexture\" id=\"f{i}\"]\natlas = ExtResource(\"1\")\nregion = Rect2({}, {}, {}, {})\n", c.x, c.y, c.w, c.h).unwrap();
    }
    let ms = |i: &usize| sp.s.frames.get(cells[*i].frame as usize).map_or(100, |f| f.duration_ms.max(1));
    let anims: Vec<String> = animations(sp, cells)
        .iter()
        .map(|a| {
            let all: Vec<u16> = a.cells.iter().map(ms).collect();
            let base = base_ms(&all);
            let frames: Vec<String> = a
                .cells
                .iter()
                .zip(&all)
                .map(|(i, &d)| format!("{{\n\"duration\": {:?},\n\"texture\": SubResource(\"f{i}\")\n}}", d as f64 / base))
                .collect();
            // Un frame dura `duration / speed` segundos.
            format!("{{\n\"frames\": [{}],\n\"loop\": {},\n\"name\": &{},\n\"speed\": {:?}\n}}", frames.join(", "), a.looped, quoted(&a.name), 1000.0 / base)
        })
        .collect();
    writeln!(o, "[resource]\nanimations = [{}]", anims.join(", ")).unwrap();
    o
}

/// Los milisegundos que cuentan como un frame entero: los más repetidos, para
/// que casi todos duren 1; si con eso alguno sale demasiado corto, los menos.
fn base_ms(all: &[u16]) -> f64 {
    let mut times = std::collections::BTreeMap::<u16, usize>::new();
    for &v in all {
        *times.entry(v).or_default() += 1;
    }
    let min = times.keys().next().copied().unwrap_or(100) as f64;
    // A igualdad, el más corto.
    let common = times.iter().rev().max_by_key(|(_, &n)| n).map_or(min, |(&v, _)| v as f64);
    if min < common * MIN_DURATION { min } else { common }
}

fn animations(sp: &Sprite, cells: &[Cell]) -> Vec<Animation> {
    let mut used = HashSet::new();
    let mut tagged = HashSet::new();
    let mut out = Vec::new();
    for t in &sp.s.tags {
        let inside: Vec<usize> = (0..cells.len()).filter(|&i| (t.from..=t.to).contains(&cells[i].frame)).collect();
        let Some(last) = inside.len().checked_sub(1) else { continue };
        tagged.extend(inside.iter().copied());
        let lap: Vec<usize> = play_order(0, last as u32, t.direction).into_iter().map(|i| inside[i as usize]).collect();
        let laps = (t.repeat.max(1) as usize).min((MAX_ENTRIES / lap.len()).max(1));
        out.push(Animation { name: unique(&t.name, &mut used), cells: lap.repeat(laps), looped: t.repeat == 0 });
    }
    if tagged.len() < cells.len() {
        out.push(Animation { name: unique("default", &mut used), cells: (0..cells.len()).collect(), looped: true });
    }
    out
}

/// El nombre de una animación, sin repetir. Los caracteres que el editor de
/// Godot no deja usar se cambian como hace él.
fn unique(name: &str, used: &mut HashSet<String>) -> String {
    let clean: String = name
        .chars()
        .map(|c| match c {
            '/' => '_',
            ',' => ' ',
            c if c.is_control() => ' ',
            c => c,
        })
        .collect();
    let base = if clean.trim().is_empty() { "animación" } else { clean.trim() };
    let mut name = base.to_string();
    let mut n = 1;
    while !used.insert(name.clone()) {
        n += 1;
        name = format!("{base} {n}");
    }
    name
}

/// Un texto entre comillas, como lo lee Godot.
pub(crate) fn quoted(s: &str) -> String {
    format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\""))
}

/// El identificador que Godot le puso a un recurso, si lo tiene.
pub(crate) fn uid_of(tres: &str) -> Option<&str> {
    let head = tres.lines().next().filter(|l| l.starts_with("[gd_resource"))?;
    let uid = head.split_once(" uid=\"")?.1.split('"').next()?;
    let id = uid.strip_prefix("uid://")?;
    (!id.is_empty() && id.bytes().all(|b| b.is_ascii_alphanumeric())).then_some(uid)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::Document;
    use crate::export::{ExportOpts, SheetLayout, SheetWriter};
    use crate::model::{ColorMode, Direction, Tag};
    use crate::Background;

    /// Un sprite de 4×2 con estas duraciones.
    fn sprite(ms: &[u16]) -> Document {
        let mut d = Document::new(4, 2, ColorMode::Rgba, Background::Transparent, 1, 1).unwrap();
        for (i, &v) in ms.iter().enumerate() {
            if i > 0 {
                d.frame_add(i as u32 - 1, false);
            }
            d.frame_set_duration(i as u32, v).unwrap();
        }
        d
    }

    fn tag(d: &mut Document, name: &str, from: u32, to: u32, direction: Direction, repeat: u16) {
        d.sprite.s.tags.push(Tag { uuid: name.into(), name: name.into(), from, to, direction, repeat, color: [0; 4] });
    }

    fn tres(d: &Document, frames: &[u32]) -> String {
        let o = ExportOpts { scale: 2, pixel_resolution: false, apply_ratio: false };
        let mut w = SheetWriter::new(&d.sprite, frames.len() as u32, SheetLayout::Grid, 0, false, o).unwrap();
        for &f in frames {
            w.add(&d.sprite, f).unwrap();
        }
        w.godot(&d.sprite, "mi \"héroe\".png", None)
    }

    #[derive(Debug, PartialEq)]
    struct Anim {
        name: String,
        cells: String,
        durations: Vec<f64>,
        looped: bool,
        speed: f64,
    }

    fn read(t: &str) -> Vec<Anim> {
        let field = |s: &str, k: &str| s.split_once(&format!("\"{k}\": ")).unwrap().1.split('\n').next().unwrap().trim_end_matches(',').to_string();
        t.split("\"frames\": [")
            .skip(1)
            .map(|a| {
                let (frames, rest) = a.split_once("],\n").unwrap();
                let each = |start: &str| frames.split(start).skip(1).map(|x| x.split([',', '"']).next().unwrap().to_string()).collect::<Vec<_>>();
                Anim {
                    name: field(rest, "name"),
                    cells: each("SubResource(\"").join(" "),
                    durations: each("\"duration\": ").iter().map(|x| x.parse().unwrap()).collect(),
                    looped: field(rest, "loop") == "true",
                    speed: field(rest, "speed").parse().unwrap(),
                }
            })
            .collect()
    }

    #[test]
    fn without_tags_everything_is_default() {
        let t = tres(&sprite(&[100, 100, 250]), &[0, 1, 2]);
        assert!(t.starts_with("[gd_resource type=\"SpriteFrames\" load_steps=5 format=3]\n"), "{t}");
        assert!(t.contains("path=\"mi \\\"héroe\\\".png\" id=\"1\""), "{t}");
        // En matriz de 2×2 a escala 2.
        assert!(t.contains("id=\"f2\"]\natlas = ExtResource(\"1\")\nregion = Rect2(0, 4, 8, 4)"), "{t}");
        assert_eq!(read(&t), [Anim { name: "&\"default\"".into(), cells: "f0 f1 f2".into(), durations: vec![1.0, 1.0, 2.5], looped: true, speed: 10.0 }]);
    }

    #[test]
    fn one_animation_per_tag() {
        const MS: [u16; 4] = [120, 120, 60, 100];
        let mut d = sprite(&MS);
        tag(&mut d, "ida y vuelta", 0, 2, Direction::PingPong, 0);
        tag(&mut d, "golpe", 1, 2, Direction::Reverse, 2);
        let a = read(&tres(&d, &[0, 1, 2, 3]));
        assert_eq!(a[0], Anim { name: "&\"ida y vuelta\"".into(), cells: "f0 f1 f2 f1".into(), durations: vec![1.0, 1.0, 0.5, 1.0], looped: true, speed: 1000.0 / 120.0 });
        // Con vueltas contadas: se repiten y no se queda en bucle.
        assert_eq!((a[1].name.as_str(), a[1].cells.as_str(), a[1].looped), ("&\"golpe\"", "f2 f1 f2 f1", false));
        // El cuarto no lleva etiqueta: salen todos.
        assert_eq!((a.len(), a[2].name.as_str(), a[2].cells.as_str()), (3, "&\"default\"", "f0 f1 f2 f3"));
        for x in &a {
            for (c, dur) in x.cells.split(' ').zip(&x.durations) {
                let want = MS[c[1..].parse::<usize>().unwrap()] as f64;
                assert!((dur / x.speed * 1000.0 - want).abs() < 1e-9, "{} {c}", x.name);
            }
        }
        // Con todos etiquetados, «default» sobra.
        tag(&mut d, "fin", 3, 3, Direction::Forward, 0);
        assert!(!tres(&d, &[0, 1, 2, 3]).contains("default"));
    }

    #[test]
    fn names_are_unique_and_escaped() {
        let mut d = sprite(&[100, 100, 100]);
        for n in ["default", "andar", "andar", "a/b, \"c\"\\\n", "  "] {
            tag(&mut d, n, 0, 0, Direction::Forward, 0);
        }
        let names: Vec<String> = read(&tres(&d, &[0, 1, 2])).into_iter().map(|a| a.name).collect();
        assert_eq!(names, [r#"&"default""#, r#"&"andar""#, r#"&"andar 2""#, r#"&"a_b  \"c\"\\""#, r#"&"animación""#, r#"&"default 2""#]);
    }

    #[test]
    fn only_the_frames_in_the_sheet() {
        let mut d = sprite(&[100; 5]);
        tag(&mut d, "fuera", 0, 0, Direction::Forward, 0);
        tag(&mut d, "corta", 1, 3, Direction::Reverse, 0);
        let a = read(&tres(&d, &[1, 3]));
        assert_eq!((a.len(), a[0].name.as_str(), a[0].cells.as_str()), (1, "&\"corta\"", "f1 f0"));
    }

    #[test]
    fn extreme_durations_and_laps() {
        // Con 60 s de base, uno de 50 ms se quedaría por debajo de lo que Godot admite.
        let a = read(&tres(&sprite(&[60000, 60000, 50]), &[0, 1, 2]));
        assert_eq!((&a[0].durations[..], a[0].speed), (&[1200.0, 1200.0, 1.0][..], 20.0));
        let mut d = sprite(&[100, 100]);
        tag(&mut d, "mucho", 0, 1, Direction::Forward, 65535);
        assert_eq!(read(&tres(&d, &[0, 1]))[0].durations.len(), MAX_ENTRIES);
    }

    #[test]
    fn keeps_the_uid() {
        let d = sprite(&[100]);
        let t = |old| sprite_frames(&d.sprite, &[Cell { frame: 0, x: 0, y: 0, w: 4, h: 2 }], "a.png", Some(old)).lines().next().unwrap().to_string();
        assert!(t("[gd_resource type=\"SpriteFrames\" format=3 uid=\"uid://b8x2\"]\n").ends_with("format=3 uid=\"uid://b8x2\"]"));
        for old in ["", "otra cosa uid=\"uid://b8x2\"", "[gd_resource type=\"SpriteFrames\" format=3]\nuid=\"uid://b\"", "[gd_resource uid=\"uid://\"]", "[gd_resource uid=\"uid://a]b\"]"] {
            assert!(t(old).ends_with("format=3]"), "{old}");
        }
    }
}
