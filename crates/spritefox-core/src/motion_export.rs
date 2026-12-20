//! Un movimiento como animación de Godot 4 (`.tres`), de Unity (`.anim` y su
//! `.meta`) o como JSON. Los valores del motor van en píxeles con Y hacia
//! arriba y el giro en horario (ver `motion`); cada destino los convierte:
//!
//! | | posición | giro | opacidad |
//! |---|---|---|---|
//! | Godot | píxeles, Y hacia abajo | radianes, horario | `modulate:a` |
//! | Unity | píxeles ÷ píxeles por unidad, Y hacia arriba | grados Euler en Z, antihorario | `m_Color.a` |

use crate::godot::{quoted, uid_of};
use crate::motion::{slopes, Mode, Motion, Prop, Track};
use std::fmt::Write;

/// Un número como lo escribe Godot: sin ceros de más y sin notación científica.
fn num(v: f64) -> String {
    let v = if v == 0.0 { 0.0 } else { v };
    let s = format!("{v:.6}");
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s.is_empty() || s == "-" || s == "-0" { "0".into() } else { s.into() }
}

/// Cómo se ve el valor de un motor en Godot: el signo de Y y los radianes.
fn godot_value(p: Prop, v: f64) -> f64 {
    match p {
        Prop::Y => -v,
        Prop::Rotation => v.to_radians(),
        _ => v,
    }
}

/// Lo mismo para una pendiente.
fn godot_slope(p: Prop, m: f64) -> f64 {
    godot_value(p, m)
}

pub struct GodotOpts<'a> {
    /// La ruta del nodo animado dentro del `AnimationPlayer` (`.` es el nodo raíz).
    pub node: &'a str,
    /// Dónde está el nodo en reposo: se suma a la posición.
    pub origin: [f64; 2],
}

impl Default for GodotOpts<'_> {
    fn default() -> Self {
        GodotOpts { node: ".", origin: [0.0, 0.0] }
    }
}

fn godot_path(node: &str, prop: Prop) -> String {
    let leaf = match prop {
        Prop::X => "position:x",
        Prop::Y => "position:y",
        Prop::Rotation => "rotation",
        Prop::ScaleX => "scale:x",
        Prop::ScaleY => "scale:y",
        Prop::Opacity => "modulate:a",
    };
    let node = if node.trim().is_empty() { "." } else { node.trim() };
    format!("{node}:{leaf}")
}

/// Las claves de una pista como pistas bezier de Godot. La curva de Hermite
/// es una Bézier con los puntos de control a un tercio del tramo, así que sale
/// idéntica. Un tramo constante se hace con una clave justo antes del salto.
fn godot_keys(tr: &Track, offset: f64) -> (Vec<f64>, Vec<[f64; 5]>) {
    let p = tr.prop;
    let mut times = Vec::new();
    let mut points = Vec::new();
    let n = tr.keys.len();
    let eps = 1e-3;
    let mut push = |t: f64, v: f64, hin: (f64, f64), hout: (f64, f64)| {
        times.push(t);
        points.push([v, hin.0, hin.1, hout.0, hout.1]);
    };
    for (i, k) in tr.keys.iter().enumerate() {
        let prev = i.checked_sub(1).map(|j| &tr.keys[j]);
        let next = tr.keys.get(i + 1);
        let v = godot_value(p, k.v) + offset;
        // Pendiente con la que llega a esta clave.
        let m_in = match prev {
            Some(a) => slopes(a, k).map(|(_, m1)| m1),
            None => Some(0.0),
        };
        let h_in = prev.map_or(0.0, |a| (k.t - a.t) / 3.0);
        let hin = m_in.map_or((0.0, 0.0), |m| (-h_in, -godot_slope(p, m) * h_in));
        let h_out = next.map_or(0.0, |b| (b.t - k.t) / 3.0);
        let m_out = next.and_then(|b| slopes(k, b).map(|(m0, _)| m0));
        let hout = m_out.map_or((0.0, 0.0), |m| (h_out, godot_slope(p, m) * h_out));
        push(k.t, v, if i == 0 { (0.0, 0.0) } else { hin }, if i + 1 == n { (0.0, 0.0) } else { hout });
        if let (Some(b), Mode::Constant) = (next, k.mode) {
            // El valor se mantiene hasta un instante antes de la siguiente.
            let t = (b.t - eps).max(k.t + eps / 2.0);
            if t < b.t {
                push(t, v, (0.0, 0.0), (0.0, 0.0));
            }
        }
    }
    (times, points)
}

/// El `.tres` de una `Animation` de Godot 4. `old`: el `.tres` que había, para
/// conservar el identificador con el que lo conocen las escenas.
pub fn godot_animation(m: &Motion, o: &GodotOpts, old: Option<&str>) -> String {
    let uid = old.and_then(uid_of).map(|u| format!(" uid=\"{u}\"")).unwrap_or_default();
    let mut s = format!("[gd_resource type=\"Animation\" format=3{uid}]\n\n[resource]\n");
    writeln!(s, "resource_name = {}", quoted(&m.name)).unwrap();
    writeln!(s, "length = {}", num(m.duration)).unwrap();
    writeln!(s, "loop_mode = {}", if m.looped { 1 } else { 0 }).unwrap();
    for (i, tr) in m.tracks.iter().enumerate() {
        let offset = match tr.prop {
            Prop::X => o.origin[0],
            Prop::Y => o.origin[1],
            _ => 0.0,
        };
        let (times, points) = godot_keys(tr, offset);
        let n = times.len();
        writeln!(s, "tracks/{i}/type = \"bezier\"\ntracks/{i}/imported = false\ntracks/{i}/enabled = true").unwrap();
        writeln!(s, "tracks/{i}/path = NodePath({})", quoted(&godot_path(o.node, tr.prop))).unwrap();
        writeln!(s, "tracks/{i}/interp = 1\ntracks/{i}/loop_wrap = true").unwrap();
        let pts: Vec<String> = points.iter().flat_map(|p| p.iter().map(|v| num(*v))).collect();
        let ts: Vec<String> = times.iter().map(|t| num(*t)).collect();
        writeln!(
            s,
            "tracks/{i}/keys = {{\n\"handle_modes\": PackedInt32Array({}),\n\"points\": PackedFloat32Array({}),\n\"times\": PackedFloat32Array({})\n}}",
            vec!["0"; n].join(", "),
            pts.join(", "),
            ts.join(", ")
        )
        .unwrap();
    }
    s
}

pub struct UnityOpts {
    /// Píxeles por unidad del sprite (100 es lo que Unity propone).
    pub pixels_per_unit: f64,
}

impl Default for UnityOpts {
    fn default() -> Self {
        UnityOpts { pixels_per_unit: 100.0 }
    }
}

/// El guid del `.meta`: se saca del identificador del movimiento, así que no
/// cambia entre exportaciones. Si ya había un `.meta`, se queda con el suyo.
pub fn unity_guid(m: &Motion, old_meta: Option<&str>) -> String {
    if let Some(g) = old_meta.and_then(guid_of) {
        return g;
    }
    // Dos FNV-1a de 64 bits con semillas distintas.
    let h = |seed: u64| m.id.bytes().fold(seed, |a, b| (a ^ b as u64).wrapping_mul(0x100000001b3));
    format!("{:016x}{:016x}", h(0xcbf29ce484222325), h(0x84222325cbf29ce4))
}

fn guid_of(meta: &str) -> Option<String> {
    let g = meta.lines().find_map(|l| l.strip_prefix("guid: "))?.trim();
    (g.len() == 32 && g.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())).then(|| g.to_string())
}

pub fn unity_meta(m: &Motion, old_meta: Option<&str>) -> String {
    format!(
        "fileFormatVersion: 2\nguid: {}\nNativeFormatImporter:\n  externalObjects: {{}}\n  mainObjectFileID: 7400000\n  userData: \n  assetBundleName: \n  assetBundleVariant: \n",
        unity_guid(m, old_meta)
    )
}

/// Un número de YAML de Unity (que escribe los float con precisión de f32).
fn y(v: f64) -> String {
    if v.is_infinite() {
        return if v > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    // Como f32, que es lo que guarda Unity: 0.8 y no 0.800000011920929.
    let v = if v == 0.0 { 0.0f32 } else { v as f32 };
    let s = format!("{v}");
    if s.contains('e') || s.contains('E') { format!("{v:.9}").trim_end_matches('0').trim_end_matches('.').to_string() } else { s }
}

/// El valor de una propiedad en Unity, con sus unidades.
fn unity_value(p: Prop, v: f64, ppu: f64) -> f64 {
    match p {
        Prop::X | Prop::Y => v / ppu,
        // Unity gira en sentido contrario a las agujas del reloj.
        Prop::Rotation => -v,
        _ => v,
    }
}

/// Una clave de Unity, con la pendiente de entrada y de salida ya en sus unidades.
struct UKey {
    t: f64,
    v: f64,
    m_in: f64,
    m_out: f64,
}

fn unity_keys(tr: &Track, ppu: f64, times: &[f64]) -> Vec<UKey> {
    let conv = |v: f64| unity_value(tr.prop, v, ppu);
    times
        .iter()
        .map(|&t| {
            let constant_out = tr.keys.iter().rev().find(|k| k.t <= t).is_some_and(|k| k.mode == Mode::Constant && k.t < tr.keys.last().map_or(0.0, |l| l.t));
            let before_constant = tr.keys.iter().rev().find(|k| k.t < t).is_some_and(|k| k.mode == Mode::Constant);
            let m_in = if before_constant { f64::INFINITY } else { conv(tr.slope(t, false)) };
            let m_out = if constant_out { f64::INFINITY } else { conv(tr.slope(t, true)) };
            UKey { t, v: conv(tr.eval(t)), m_in, m_out }
        })
        .collect()
}

fn vec3(a: f64, b: f64, c: f64) -> String {
    format!("{{x: {}, y: {}, z: {}}}", y(a), y(b), y(c))
}

fn curve3(out: &mut String, label: &str, keys: &[[UKey; 3]]) {
    writeln!(out, "  {label}:\n  - curve:\n      serializedVersion: 2\n      m_Curve:").unwrap();
    for k in keys {
        writeln!(
            out,
            "      - serializedVersion: 3\n        time: {}\n        value: {}\n        inSlope: {}\n        outSlope: {}\n        tangentMode: 0\n        weightedMode: 0\n        inWeight: {}\n        outWeight: {}",
            y(k[0].t),
            vec3(k[0].v, k[1].v, k[2].v),
            vec3(k[0].m_in, k[1].m_in, k[2].m_in),
            vec3(k[0].m_out, k[1].m_out, k[2].m_out),
            vec3(1.0 / 3.0, 1.0 / 3.0, 1.0 / 3.0),
            vec3(1.0 / 3.0, 1.0 / 3.0, 1.0 / 3.0),
        )
        .unwrap();
    }
    writeln!(out, "      m_PreInfinity: 2\n      m_PostInfinity: 2\n      m_RotationOrder: 4\n    path: ").unwrap();
}

/// Los instantes en que hay clave en alguna de las pistas dadas.
fn union_times(tracks: &[Option<&Track>]) -> Vec<f64> {
    let mut t: Vec<f64> = tracks.iter().flatten().flat_map(|tr| tr.keys.iter().map(|k| k.t)).collect();
    t.sort_by(f64::total_cmp);
    t.dedup();
    t
}

/// Una curva de tres componentes a partir de hasta tres pistas (las que faltan
/// valen `rest`). `None` si no hay ninguna.
fn vec3_curve(tracks: [Option<&Track>; 3], props: [Prop; 3], ppu: f64, rest: [f64; 3]) -> Option<Vec<[UKey; 3]>> {
    let times = union_times(&tracks);
    if times.is_empty() {
        return None;
    }
    let comp: Vec<Vec<UKey>> = (0..3)
        .map(|c| match tracks[c] {
            Some(tr) => unity_keys(tr, ppu, &times),
            None => times.iter().map(|&t| UKey { t, v: unity_value(props[c], rest[c], ppu), m_in: 0.0, m_out: 0.0 }).collect(),
        })
        .collect();
    let at = |c: usize, i: usize| UKey { t: comp[c][i].t, v: comp[c][i].v, m_in: comp[c][i].m_in, m_out: comp[c][i].m_out };
    Some((0..times.len()).map(|i| [at(0, i), at(1, i), at(2, i)]).collect())
}

/// El `.anim` de Unity (YAML de un `AnimationClip`).
pub fn unity_anim(m: &Motion, o: &UnityOpts) -> String {
    let ppu = if o.pixels_per_unit.is_finite() && o.pixels_per_unit > 0.0 { o.pixels_per_unit } else { 100.0 };
    let t = |p| m.track(p);
    let mut s = String::new();
    s.push_str("%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n--- !u!74 &7400000\nAnimationClip:\n");
    s.push_str("  m_ObjectHideFlags: 0\n  m_CorrespondingSourceObject: {fileID: 0}\n  m_PrefabInstance: {fileID: 0}\n  m_PrefabAsset: {fileID: 0}\n");
    writeln!(s, "  m_Name: {}", yaml_text(&m.name)).unwrap();
    s.push_str("  serializedVersion: 7\n  m_Legacy: 0\n  m_Compressed: 0\n  m_UseHighQualityCurve: 1\n  m_RotationCurves: []\n  m_CompressedRotationCurves: []\n");
    match t(Prop::Rotation).and_then(|r| vec3_curve([None, None, Some(r)], [Prop::Rotation; 3], ppu, [0.0; 3])) {
        Some(k) => curve3(&mut s, "m_EulerCurves", &k),
        None => s.push_str("  m_EulerCurves: []\n"),
    }
    match vec3_curve([t(Prop::X), t(Prop::Y), None], [Prop::X, Prop::Y, Prop::X], ppu, [0.0; 3]) {
        Some(k) => curve3(&mut s, "m_PositionCurves", &k),
        None => s.push_str("  m_PositionCurves: []\n"),
    }
    match vec3_curve([t(Prop::ScaleX), t(Prop::ScaleY), None], [Prop::ScaleX; 3], ppu, [1.0; 3]) {
        Some(k) => curve3(&mut s, "m_ScaleCurves", &k),
        None => s.push_str("  m_ScaleCurves: []\n"),
    }
    match t(Prop::Opacity) {
        Some(tr) => {
            s.push_str("  m_FloatCurves:\n  - curve:\n      serializedVersion: 2\n      m_Curve:\n");
            let times: Vec<f64> = tr.keys.iter().map(|k| k.t).collect();
            for k in unity_keys(tr, ppu, &times) {
                writeln!(
                    s,
                    "      - serializedVersion: 3\n        time: {}\n        value: {}\n        inSlope: {}\n        outSlope: {}\n        tangentMode: 0\n        weightedMode: 0\n        inWeight: 0.33333334\n        outWeight: 0.33333334",
                    y(k.t),
                    y(k.v),
                    y(k.m_in),
                    y(k.m_out)
                )
                .unwrap();
            }
            s.push_str("      m_PreInfinity: 2\n      m_PostInfinity: 2\n      m_RotationOrder: 4\n    attribute: m_Color.a\n    path: \n    classID: 212\n    script: {fileID: 0}\n    flags: 0\n");
        }
        None => s.push_str("  m_FloatCurves: []\n"),
    }
    s.push_str("  m_PPtrCurves: []\n  m_SampleRate: 60\n  m_WrapMode: 0\n");
    s.push_str("  m_Bounds:\n    m_Center: {x: 0, y: 0, z: 0}\n    m_Extent: {x: 0, y: 0, z: 0}\n");
    s.push_str("  m_ClipBindingConstant:\n    genericBindings: []\n    pptrCurveMapping: []\n");
    s.push_str("  m_AnimationClipSettings:\n    serializedVersion: 2\n    m_AdditiveReferencePoseClip: {fileID: 0}\n    m_AdditiveReferencePoseTime: 0\n    m_StartTime: 0\n");
    writeln!(s, "    m_StopTime: {}", y(m.duration)).unwrap();
    writeln!(s, "    m_OrientationOffsetY: 0\n    m_Level: 0\n    m_CycleOffset: 0\n    m_HasAdditiveReferencePose: 0\n    m_LoopTime: {}", u8::from(m.looped)).unwrap();
    s.push_str("    m_LoopBlend: 0\n    m_LoopBlendOrientation: 0\n    m_LoopBlendPositionY: 0\n    m_LoopBlendPositionXZ: 0\n    m_KeepOriginalOrientation: 0\n    m_KeepOriginalPositionY: 1\n    m_KeepOriginalPositionXZ: 0\n    m_HeightFromFeet: 0\n    m_Mirror: 0\n");
    s.push_str("  m_EditorCurves: []\n  m_EulerEditorCurves: []\n  m_HasGenericRootTransform: 0\n  m_HasMotionFloatCurves: 0\n  m_Events: []\n");
    s
}

/// Un texto de YAML: entre comillas si lleva algo que pueda confundirse.
fn yaml_text(s: &str) -> String {
    let plain = !s.is_empty() && s.chars().all(|c| c.is_alphanumeric() || c == ' ' || c == '_' || c == '-') && !s.starts_with(' ') && !s.ends_with(' ') && !s.starts_with('-');
    if plain {
        return s.to_string();
    }
    let mut o = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => o.push_str("\\\""),
            '\\' => o.push_str("\\\\"),
            c if c.is_control() => o.push(' '),
            c => o.push(c),
        }
    }
    o.push('"');
    o
}

/// El movimiento como JSON, con claves y tangentes (ver docs/movimiento.md).
pub fn json(m: &Motion) -> String {
    #[derive(serde::Serialize)]
    struct Out<'a> {
        format: &'static str,
        units: Units,
        motion: &'a Motion,
    }
    #[derive(serde::Serialize)]
    struct Units {
        time: &'static str,
        position: &'static str,
        y_axis: &'static str,
        rotation: &'static str,
        scale: &'static str,
        opacity: &'static str,
        tangents: &'static str,
    }
    let out = Out {
        format: "spritefox-motion/1",
        units: Units {
            time: "seconds",
            position: "pixels",
            y_axis: "up",
            rotation: "degrees, clockwise",
            scale: "factor, 1 = normal size",
            opacity: "0 to 1",
            tangents: "slope in units per second; Hermite cubic",
        },
        motion: m,
    };
    serde_json::to_string_pretty(&out).unwrap_or_default() + "\n"
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::motion::{preset, Params};

    fn jump() -> Motion {
        let mut m = preset("jump", Params { height: 50.0, distance: 0.0, ..Params::defaults("jump") }).unwrap();
        m.id = "abc".into();
        m
    }

    /// El número que sigue a `label` en la primera línea que lo lleva.
    fn field(s: &str, label: &str) -> f64 {
        s.lines().find_map(|l| l.trim().strip_prefix(label)).unwrap().trim().parse().unwrap()
    }

    #[test]
    fn unity_clip_has_up_y_in_units_and_a_stable_guid() {
        let m = jump();
        let a = unity_anim(&m, &UnityOpts::default());
        assert!(a.starts_with("%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n--- !u!74 &7400000\nAnimationClip:\n"));
        // El pico (50 px a 100 px por unidad) es 0.5 hacia arriba.
        let apex = a.lines().find(|l| l.trim().starts_with("value: {x: 0, y: 0.5,")).expect(&a);
        assert!(apex.contains("z: 0"), "{apex}");
        assert!(!a.contains("value: {x: 0, y: -"), "ningún valor de Y es negativo: el salto va hacia arriba");
        // Con 16 píxeles por unidad, 50 px son 3.125.
        let b = unity_anim(&m, &UnityOpts { pixels_per_unit: 16.0 });
        assert!(b.contains("value: {x: 0, y: 3.125, z: 0}"), "{b}");
        assert_eq!(field(&a, "m_StopTime:"), 0.8);
        assert_eq!(field(&a, "m_LoopTime:"), 0.0);
        assert!(a.contains("  m_ScaleCurves:\n") && a.contains("  m_EulerCurves: []\n") && a.contains("  m_FloatCurves: []\n"));
        // El guid no cambia entre exportaciones ni entre ajustes; sí entre movimientos.
        let g = unity_guid(&m, None);
        assert_eq!((g.len(), unity_guid(&m, None)), (32, g.clone()));
        assert_eq!(unity_guid(&Motion { name: "otro".into(), ..m.clone() }, None), g);
        assert_ne!(unity_guid(&Motion { id: "xyz".into(), ..m.clone() }, None), g);
        assert!(unity_meta(&m, None).contains(&format!("guid: {g}\n")));
        // Un .meta que ya existe manda.
        let old = "fileFormatVersion: 2\nguid: 0123456789abcdef0123456789abcdef\n";
        assert_eq!(unity_guid(&m, Some(old)), "0123456789abcdef0123456789abcdef");
        assert_eq!(unity_guid(&m, Some("guid: roto")), g);
    }

    /// Una comprobación de forma del YAML: sangría de pares, sin tabuladores, `clave: valor` o `- `.
    fn well_formed(y: &str) {
        let mut prev_indent = 0;
        for (n, l) in y.lines().enumerate().skip(3) {
            assert!(!l.contains('\t'), "tab en {n}");
            let ind = l.len() - l.trim_start().len();
            assert_eq!(ind % 2, 0, "{n}: {l}");
            assert!(ind <= prev_indent + 4, "salto de sangría en {n}: {l}");
            let body = l.trim_start().trim_start_matches("- ");
            assert!(body.contains(':') || body.is_empty(), "{n}: {l}");
            let braces: i32 = body.chars().map(|c| if c == '{' || c == '[' { 1 } else if c == '}' || c == ']' { -1 } else { 0 }).sum();
            assert_eq!(braces, 0, "{n}: {l}");
            prev_indent = ind;
        }
    }

    #[test]
    fn unity_yaml_is_well_formed_for_every_preset() {
        for i in crate::motion::PRESETS {
            let m = preset(i.id, Params::defaults(i.id)).unwrap();
            well_formed(&unity_anim(&m, &UnityOpts::default()));
        }
        let mut m = jump();
        m.name = "con: \"comillas\" y # raro".into();
        let a = unity_anim(&m, &UnityOpts::default());
        assert!(a.contains("m_Name: \"con: \\\"comillas\\\" y # raro\""));
        // El giro es antihorario en Unity: 90° horarios son -90.
        let spin = preset("spin", Params { distance: 90.0, bounces: 1, ..Params::defaults("spin") }).unwrap();
        assert!(unity_anim(&spin, &UnityOpts::default()).contains("value: {x: 0, y: 0, z: -90}"));
        let fade = preset("fade", Params::defaults("fade")).unwrap();
        let f = unity_anim(&fade, &UnityOpts::default());
        assert!(f.contains("attribute: m_Color.a") && f.contains("classID: 212"));
    }

    /// Lee las pistas de un `.tres`: (ruta, tiempos, puntos).
    fn tracks(t: &str) -> Vec<(String, Vec<f64>, Vec<f64>)> {
        let list = |l: &str, key: &str| -> Vec<f64> {
            let inner = l.split_once(&format!("\"{key}\": PackedFloat32Array(")).unwrap().1.split(')').next().unwrap();
            inner.split(", ").filter(|x| !x.is_empty()).map(|x| x.parse().unwrap()).collect()
        };
        let mut out: Vec<(String, Vec<f64>, Vec<f64>)> = Vec::new();
        for l in t.lines() {
            if let Some(p) = l.split_once("/path = NodePath(\"").map(|x| x.1.trim_end_matches("\")")) {
                out.push((p.to_string(), vec![], vec![]));
            }
            if l.starts_with("\"points\"") {
                out.last_mut().unwrap().2 = list(l, "points");
            }
            if l.starts_with("\"times\"") {
                out.last_mut().unwrap().1 = list(l, "times");
            }
        }
        out
    }

    #[test]
    fn godot_animation_has_tracks_times_and_down_y() {
        let m = jump();
        let t = godot_animation(&m, &GodotOpts::default(), None);
        assert!(t.starts_with("[gd_resource type=\"Animation\" format=3]\n\n[resource]\nresource_name = \"Saltar\"\nlength = 0.8\nloop_mode = 0\n"), "{t}");
        let tr = tracks(&t);
        let y = tr.iter().find(|x| x.0 == ".:position:y").expect(&t);
        assert_eq!(y.1, [0.0, 0.08, 0.4, 0.72, 0.8]);
        // Valor, y asa de entrada y de salida (tiempo, valor) por clave: el pico está a -50 (Y hacia abajo).
        assert_eq!(y.2.len(), 25);
        assert_eq!(y.2[2 * 5], -50.0);
        // Asas a un tercio del tramo: 0.32/3 antes del pico y la pendiente es 0 en el pico.
        assert!((y.2[2 * 5 + 1] + 0.32 / 3.0).abs() < 1e-5 && y.2[2 * 5 + 2].abs() < 1e-9 && y.2[2 * 5 + 4].abs() < 1e-9);
        // Al despegar sube: la asa de salida (key 1) tiene valor negativo (arriba en Godot).
        assert!(y.2[5 + 4] < 0.0);
        assert!(tr.iter().any(|x| x.0 == ".:scale:x") && tr.iter().any(|x| x.0 == ".:scale:y"));
        // Giro en radianes, horario; opacidad en modulate:a; ruta del nodo propia.
        let mut r = preset("spin", Params { distance: 180.0, bounces: 1, ..Params::defaults("spin") }).unwrap();
        r.looped = true;
        let t = godot_animation(&r, &GodotOpts { node: "Sprite2D", origin: [10.0, 20.0] }, None);
        let tr = tracks(&t);
        assert_eq!(tr[0].0, "Sprite2D:rotation");
        assert!((tr[0].2[5] - std::f64::consts::PI).abs() < 1e-5, "{:?}", tr[0].2);
        assert!(t.contains("loop_mode = 1"));
        let fade = godot_animation(&preset("fade", Params::defaults("fade")).unwrap(), &GodotOpts::default(), None);
        assert!(fade.contains("NodePath(\".:modulate:a\")"));
        // El origen se suma a la posición (Y hacia abajo).
        let o = godot_animation(&jump(), &GodotOpts { node: ".", origin: [10.0, 20.0] }, None);
        assert_eq!(tracks(&o).iter().find(|x| x.0 == ".:position:y").unwrap().2[0], 20.0);
        // Conserva el uid.
        let u = godot_animation(&m, &GodotOpts::default(), Some("[gd_resource type=\"Animation\" format=3 uid=\"uid://b8x2\"]\n"));
        assert!(u.lines().next().unwrap().ends_with("format=3 uid=\"uid://b8x2\"]"));
    }

    #[test]
    fn godot_bezier_equals_hermite() {
        // Evalúa a mano la Bézier de un tramo y la compara con el motor.
        let m = jump();
        let (times, pts) = godot_keys(m.track(Prop::Y).unwrap(), 0.0);
        let (i, t) = (1usize, 0.2);
        let (t0, t1) = (times[i], times[i + 1]);
        let (p0, p3) = (pts[i], pts[i + 1]);
        let (c1, c2) = (pts[i][4] + p0[0], pts[i + 1][2] + p3[0]);
        let s = (t - t0) / (t1 - t0);
        let b = (1.0 - s).powi(3) * p0[0] + 3.0 * (1.0 - s).powi(2) * s * c1 + 3.0 * (1.0 - s) * s * s * c2 + s.powi(3) * p3[0];
        assert!((b + m.eval(Prop::Y, t)).abs() < 1e-9, "{b} vs {}", m.eval(Prop::Y, t));
    }

    #[test]
    fn json_lists_keys_and_tangents() {
        let j: serde_json::Value = serde_json::from_str(&json(&jump())).unwrap();
        assert_eq!(j["motion"]["name"], "Saltar");
        assert_eq!(j["units"]["y_axis"], "up");
        let keys = &j["motion"]["tracks"].as_array().unwrap().iter().find(|t| t["prop"] == "y").unwrap()["keys"];
        assert_eq!(keys[2]["v"], 50.0);
        assert!(keys[1]["out"].as_f64().unwrap() > 0.0);
        let back: Motion = serde_json::from_value(j["motion"].clone()).unwrap();
        assert_eq!(back, jump());
    }
}
