//! Movimiento con curvas: cómo se mueve un objeto en el tiempo (saltar,
//! rebotar…). Pistas de posición, giro, escala y opacidad con claves de
//! tangentes, evaluadas con la Hermite cúbica que usan los motores de juego.
//! Puro: no sabe nada del documento (ver `motion_doc`) ni de los formatos de
//! exportación (ver `motion_export`).
//!
//! Convenciones: el tiempo va en segundos; X e Y en píxeles del sprite, con X a
//! la derecha e **Y hacia arriba**; el giro en grados, **en sentido horario**;
//! la escala es un factor (1 = tamaño normal) y la opacidad va de 0 a 1.
//! Las tangentes son pendientes: unidades por segundo.

use serde::{Deserialize, Serialize};

/// Lo que se anima.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Prop {
    X,
    Y,
    Rotation,
    ScaleX,
    ScaleY,
    Opacity,
}

impl Prop {
    pub const ALL: [Prop; 6] = [Prop::X, Prop::Y, Prop::Rotation, Prop::ScaleX, Prop::ScaleY, Prop::Opacity];

    /// El valor cuando no hay pista.
    pub fn rest(self) -> f64 {
        match self {
            Prop::ScaleX | Prop::ScaleY | Prop::Opacity => 1.0,
            _ => 0.0,
        }
    }

    /// Paso del ajuste a valores redondos (y de las flechas del teclado).
    pub fn step(self) -> f64 {
        match self {
            Prop::X | Prop::Y | Prop::Rotation => 1.0,
            Prop::ScaleX | Prop::ScaleY | Prop::Opacity => 0.05,
        }
    }
}

/// Cómo sale una clave hacia la siguiente.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    /// Con las tangentes de las dos claves.
    #[default]
    Free,
    /// Recta hasta la siguiente.
    Linear,
    /// Se queda quieta hasta la siguiente y salta.
    Constant,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Key {
    pub t: f64,
    pub v: f64,
    /// Pendiente con la que llega.
    #[serde(rename = "in", default)]
    pub tan_in: f64,
    /// Pendiente con la que sale.
    #[serde(rename = "out", default)]
    pub tan_out: f64,
    #[serde(default, skip_serializing_if = "is_free")]
    pub mode: Mode,
}

fn is_free(m: &Mode) -> bool {
    *m == Mode::Free
}

impl Key {
    pub fn new(t: f64, v: f64, slope: f64) -> Key {
        Key { t, v, tan_in: slope, tan_out: slope, mode: Mode::Free }
    }
    /// Con pendientes distintas a cada lado (un golpe contra el suelo).
    pub fn corner(t: f64, v: f64, tan_in: f64, tan_out: f64) -> Key {
        Key { t, v, tan_in, tan_out, mode: Mode::Free }
    }
    pub fn linear(t: f64, v: f64) -> Key {
        Key { t, v, tan_in: 0.0, tan_out: 0.0, mode: Mode::Linear }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Track {
    pub prop: Prop,
    pub keys: Vec<Key>,
}

/// Dónde está el objeto en un instante.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Pose {
    pub x: f64,
    pub y: f64,
    pub rotation: f64,
    pub scale_x: f64,
    pub scale_y: f64,
    pub opacity: f64,
}

impl Pose {
    pub const REST: Pose = Pose { x: 0.0, y: 0.0, rotation: 0.0, scale_x: 1.0, scale_y: 1.0, opacity: 1.0 };
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Motion {
    /// Identificador estable: de él sale el guid de Unity.
    #[serde(default)]
    pub id: String,
    pub name: String,
    /// En segundos.
    pub duration: f64,
    #[serde(rename = "loop", default)]
    pub looped: bool,
    /// El punto alrededor del que se gira y se escala, como fracción del sprite
    /// (0,0 arriba a la izquierda; 0.5,1 los pies; 0.5,0.5 el centro).
    #[serde(default = "feet")]
    pub pivot: [f64; 2],
    pub tracks: Vec<Track>,
}

pub fn feet() -> [f64; 2] {
    [0.5, 1.0]
}

pub const MAX_KEYS: usize = 512;
pub const MAX_DURATION: f64 = 600.0;
pub const MIN_DURATION: f64 = 0.01;

/// La interpolación Hermite cúbica entre dos claves (`h` segundos entre ellas,
/// `s` de 0 a 1). Es la misma fórmula de los curvas de Unity y de Godot.
pub fn hermite(v0: f64, m0: f64, v1: f64, m1: f64, h: f64, s: f64) -> f64 {
    let (s2, s3) = (s * s, s * s * s);
    (2.0 * s3 - 3.0 * s2 + 1.0) * v0 + (s3 - 2.0 * s2 + s) * h * m0 + (-2.0 * s3 + 3.0 * s2) * v1 + (s3 - s2) * h * m1
}

/// Las pendientes con que se recorre el tramo de `a` a `b`; `None` si es constante.
pub fn slopes(a: &Key, b: &Key) -> Option<(f64, f64)> {
    match a.mode {
        Mode::Free => Some((a.tan_out, b.tan_in)),
        Mode::Linear => {
            let h = b.t - a.t;
            let m = if h > 0.0 { (b.v - a.v) / h } else { 0.0 };
            Some((m, m))
        }
        Mode::Constant => None,
    }
}

impl Track {
    pub fn eval(&self, t: f64) -> f64 {
        let k = &self.keys;
        let (Some(first), Some(last)) = (k.first(), k.last()) else { return self.prop.rest() };
        if t <= first.t {
            return first.v;
        }
        if t >= last.t {
            return last.v;
        }
        // La última clave que no pasa de t.
        let i = k.partition_point(|x| x.t <= t) - 1;
        let (a, b) = (&k[i], &k[i + 1]);
        let h = b.t - a.t;
        match slopes(a, b) {
            None => a.v,
            Some((m0, m1)) if h > 0.0 => hermite(a.v, m0, b.v, m1, h, (t - a.t) / h),
            Some(_) => b.v,
        }
    }

    /// La derivada en `t`; por la derecha si `after`, por la izquierda si no.
    pub fn slope(&self, t: f64, after: bool) -> f64 {
        let k = &self.keys;
        let (Some(first), Some(last)) = (k.first(), k.last()) else { return 0.0 };
        if t < first.t || t > last.t || (t == first.t && !after) || (t == last.t && after) {
            return 0.0;
        }
        let i = if after { k.partition_point(|x| x.t <= t) - 1 } else { k.partition_point(|x| x.t < t).saturating_sub(1) };
        let i = i.min(k.len() - 2);
        let (a, b) = (&k[i], &k[i + 1]);
        let h = b.t - a.t;
        let Some((m0, m1)) = slopes(a, b) else { return 0.0 };
        if h <= 0.0 {
            return 0.0;
        }
        let s = ((t - a.t) / h).clamp(0.0, 1.0);
        let (s2, d) = (s * s, 1.0 / h);
        let dh00 = (6.0 * s2 - 6.0 * s) * d;
        let dh10 = 3.0 * s2 - 4.0 * s + 1.0;
        let dh01 = (-6.0 * s2 + 6.0 * s) * d;
        let dh11 = 3.0 * s2 - 2.0 * s;
        dh00 * a.v + dh10 * m0 + dh01 * b.v + dh11 * m1
    }
}

impl Motion {
    pub fn track(&self, p: Prop) -> Option<&Track> {
        self.tracks.iter().find(|t| t.prop == p)
    }

    pub fn eval(&self, p: Prop, t: f64) -> f64 {
        self.track(p).map_or(p.rest(), |tr| tr.eval(t))
    }

    /// La pose en el instante `t`. Si el movimiento es de bucle, `t` da la vuelta.
    pub fn pose(&self, t: f64) -> Pose {
        let t = if self.looped && self.duration > 0.0 { t.rem_euclid(self.duration) } else { t };
        Pose {
            x: self.eval(Prop::X, t),
            y: self.eval(Prop::Y, t),
            rotation: self.eval(Prop::Rotation, t),
            scale_x: self.eval(Prop::ScaleX, t),
            scale_y: self.eval(Prop::ScaleY, t),
            opacity: self.eval(Prop::Opacity, t),
        }
    }

    /// Deja el movimiento en un estado que los exportadores y el editor pueden
    /// dar por bueno: números finitos, claves ordenadas y dentro de la duración,
    /// una pista por propiedad, nombre con texto.
    pub fn sanitize(&mut self) {
        let fin = |v: f64, d: f64| if v.is_finite() { v } else { d };
        self.duration = fin(self.duration, 1.0).clamp(MIN_DURATION, MAX_DURATION);
        self.name = self.name.trim().chars().take(128).collect();
        if self.name.is_empty() {
            self.name = "Movimiento".into();
        }
        // A millonésimas: así el archivo y los exportadores no arrastran ruido de coma flotante.
        let r6 = |v: f64| (v * 1e6).round() / 1e6;
        self.duration = r6(self.duration).max(MIN_DURATION);
        self.pivot = [r6(fin(self.pivot[0], 0.5).clamp(-4.0, 5.0)), r6(fin(self.pivot[1], 1.0).clamp(-4.0, 5.0))];
        let mut seen = Vec::new();
        let dur = self.duration;
        self.tracks.retain_mut(|tr| {
            if seen.contains(&tr.prop) {
                return false;
            }
            seen.push(tr.prop);
            tr.keys.truncate(MAX_KEYS);
            for k in &mut tr.keys {
                k.t = r6(fin(k.t, 0.0).clamp(0.0, dur));
                k.v = r6(fin(k.v, tr.prop.rest()).clamp(-1e6, 1e6));
                k.tan_in = r6(fin(k.tan_in, 0.0).clamp(-1e7, 1e7));
                k.tan_out = r6(fin(k.tan_out, 0.0).clamp(-1e7, 1e7));
            }
            tr.keys.sort_by(|a, b| a.t.total_cmp(&b.t));
            // Dos claves en el mismo instante no se pueden evaluar: queda la última.
            tr.keys.dedup_by(|b, a| {
                let same = a.t == b.t;
                if same {
                    *a = *b;
                }
                same
            });
            !tr.keys.is_empty()
        });
        self.tracks.sort_by_key(|t| Prop::ALL.iter().position(|p| *p == t.prop));
    }

    /// Cambia la duración llevando las claves a su sitio proporcional.
    pub fn retime(&mut self, duration: f64) {
        let f = duration / self.duration;
        for tr in &mut self.tracks {
            for k in &mut tr.keys {
                k.t *= f;
                k.tan_in /= f;
                k.tan_out /= f;
            }
        }
        self.duration = duration;
    }
}

/* ───────────── Ajustes preparados ───────────── */

/// Parámetros de un ajuste. No todos valen para todos: ver `PresetInfo::uses`.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Params {
    /// Altura en píxeles.
    pub height: f64,
    /// Distancia en píxeles (o grados, en Girar y Péndulo).
    pub distance: f64,
    /// Duración en segundos.
    pub duration: f64,
    /// Rebotes (o sacudidas, latidos, oscilaciones).
    pub bounces: u32,
    /// Cuánto se aplasta y se estira, de 0 (nada) a 1.
    pub squash: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct PresetInfo {
    pub id: &'static str,
    pub name: &'static str,
    /// Qué parámetros usa, en este orden: altura, distancia, duración, rebotes, aplastar.
    pub uses: [bool; 5],
    /// Cómo se llama la distancia y los rebotes en este ajuste.
    pub distance_label: &'static str,
    pub bounces_label: &'static str,
}

const fn info(id: &'static str, name: &'static str, uses: [bool; 5], distance_label: &'static str, bounces_label: &'static str) -> PresetInfo {
    PresetInfo { id, name, uses, distance_label, bounces_label }
}

pub const PRESETS: [PresetInfo; 12] = [
    info("jump", "Saltar", [true, true, true, false, true], "Distancia", ""),
    info("bounce", "Rebotar", [true, true, true, true, true], "Distancia", "Rebotes"),
    info("float", "Flotar", [true, false, true, false, false], "", ""),
    info("shake", "Temblar", [false, true, true, true, false], "Amplitud", "Sacudidas"),
    info("hit", "Golpe y retroceso", [false, true, true, false, true], "Retroceso", ""),
    info("dash", "Embestida", [false, true, true, false, true], "Distancia", ""),
    info("fall", "Caída", [true, false, true, false, true], "", ""),
    info("appear", "Aparecer con rebote", [false, false, true, false, false], "", ""),
    info("fade", "Desvanecer", [false, false, true, false, false], "", ""),
    info("spin", "Girar", [false, true, true, true, false], "Grados por vuelta", "Vueltas"),
    info("pulse", "Latido", [false, false, true, true, true], "", "Latidos"),
    info("pendulum", "Péndulo", [false, true, true, true, false], "Ángulo", "Oscilaciones"),
];

impl Params {
    pub fn defaults(id: &str) -> Params {
        let base = Params { height: 24.0, distance: 0.0, duration: 0.8, bounces: 3, squash: 0.2 };
        match id {
            "jump" => Params { distance: 16.0, ..base },
            "bounce" => Params { height: 32.0, distance: 0.0, duration: 1.2, ..base },
            "float" => Params { height: 4.0, duration: 2.0, ..base },
            "shake" => Params { distance: 3.0, duration: 0.4, bounces: 8, ..base },
            "hit" => Params { distance: 8.0, duration: 0.4, ..base },
            "dash" => Params { distance: 32.0, duration: 0.6, ..base },
            "fall" => Params { height: 48.0, duration: 0.6, ..base },
            "appear" => Params { duration: 0.6, ..base },
            "fade" => Params { duration: 0.6, ..base },
            "spin" => Params { distance: 360.0, duration: 0.8, bounces: 1, ..base },
            "pulse" => Params { duration: 0.8, bounces: 2, squash: 0.15, ..base },
            "pendulum" => Params { distance: 30.0, duration: 2.0, bounces: 4, ..base },
            _ => base,
        }
    }

    fn clean(self) -> Params {
        let f = |v: f64, d: f64, lo: f64, hi: f64| if v.is_finite() { v.clamp(lo, hi) } else { d };
        Params {
            height: f(self.height, 24.0, 0.0, 4096.0),
            distance: f(self.distance, 0.0, -4096.0, 4096.0),
            duration: f(self.duration, 0.8, MIN_DURATION, MAX_DURATION),
            bounces: self.bounces.clamp(1, 32),
            squash: f(self.squash, 0.2, 0.0, 1.0),
        }
    }
}

fn track(prop: Prop, keys: Vec<Key>) -> Track {
    Track { prop, keys }
}

/// Una pista con `n` claves sacadas de una función y su derivada.
fn sampled(prop: Prop, duration: f64, n: usize, f: impl Fn(f64) -> (f64, f64)) -> Track {
    let keys = (0..=n)
        .map(|i| {
            let t = duration * i as f64 / n as f64;
            let (v, m) = f(t);
            Key::new(t, v, m)
        })
        .collect();
    track(prop, keys)
}

/// Escala X que acompaña a una escala Y para conservar el volumen (aprox.).
fn volume(sy: f64) -> f64 {
    2.0 - sy
}

fn scale_tracks(pairs: &[(f64, f64)]) -> [Track; 2] {
    let sy = pairs.iter().map(|&(t, v)| Key::new(t, v, 0.0)).collect();
    let sx = pairs.iter().map(|&(t, v)| Key::new(t, volume(v), 0.0)).collect();
    [track(Prop::ScaleX, sx), track(Prop::ScaleY, sy)]
}

/// Crea el movimiento de un ajuste. Los valores salen como claves normales,
/// para editarlas. `None` si el ajuste no existe.
pub fn preset(id: &str, p: Params) -> Option<Motion> {
    let name = PRESETS.iter().find(|i| i.id == id)?.name;
    let p = p.clean();
    let d = p.duration;
    let (h, s) = (p.height, p.squash);
    let mut pivot = feet();
    let mut looped = false;
    let mut tracks: Vec<Track> = Vec::new();
    match id {
        "jump" => {
            // Se agacha, vuela (parábola exacta) y cae con un aplastón.
            let air = 0.8 * d;
            let m = if air > 0.0 { 4.0 * h / air } else { 0.0 };
            tracks.push(track(Prop::Y, vec![Key::new(0.0, 0.0, 0.0), Key::corner(0.1 * d, 0.0, 0.0, m), Key::new(0.5 * d, h, 0.0), Key::corner(0.9 * d, 0.0, -m, 0.0), Key::new(d, 0.0, 0.0)]));
            if p.distance != 0.0 {
                tracks.push(track(Prop::X, vec![Key::linear(0.0, 0.0), Key::linear(0.1 * d, 0.0), Key::linear(0.9 * d, p.distance), Key::linear(d, p.distance)]));
            }
            tracks.extend(scale_tracks(&[(0.0, 1.0), (0.1 * d, 1.0 - s), (0.2 * d, 1.0 + 0.6 * s), (0.5 * d, 1.0), (0.8 * d, 1.0 + 0.4 * s), (0.9 * d, 1.0 - s), (d, 1.0)]));
        }
        "bounce" => {
            // Cae desde `height` y rebota perdiendo la mitad de la altura cada vez.
            let n = p.bounces as usize;
            let heights: Vec<f64> = (0..=n).map(|i| h * 0.5f64.powi(i as i32)).collect();
            // El tiempo de caída crece con la raíz de la altura.
            let fall: Vec<f64> = heights.iter().map(|h| h.max(1e-6).sqrt()).collect();
            let total = fall[0] + 2.0 * fall[1..].iter().sum::<f64>();
            let k = d / total;
            let tau: Vec<f64> = fall.iter().map(|f| f * k).collect();
            let mut ys = vec![Key::new(0.0, h, 0.0)];
            let mut at = tau[0];
            let mut hits = vec![at];
            let mut prev_slope = -2.0 * h / tau[0];
            for i in 1..=n {
                let up = 2.0 * heights[i] / tau[i];
                ys.push(Key::corner(at, 0.0, prev_slope, up));
                ys.push(Key::new(at + tau[i], heights[i], 0.0));
                at += 2.0 * tau[i];
                hits.push(at);
                prev_slope = -up;
            }
            ys.push(Key::corner(at, 0.0, prev_slope, 0.0));
            tracks.push(track(Prop::Y, ys));
            if p.distance != 0.0 {
                tracks.push(track(Prop::X, vec![Key::linear(0.0, 0.0), Key::linear(d, p.distance)]));
            }
            let mut pairs = vec![(0.0, 1.0)];
            for (i, &t) in hits.iter().enumerate() {
                let sq = s * (heights[i] / h.max(1e-9)).sqrt().min(1.0) * 1.5;
                let around = (0.03 * d).min(tau[i.min(n)] * 0.3);
                pairs.push((t - around, 1.0));
                pairs.push((t, 1.0 - sq.min(0.9)));
                pairs.push((t + around, 1.0));
            }
            // Si dos claves caen en el mismo instante (ajustes extremos), `sanitize` deja una.
            tracks.extend(scale_tracks(&pairs));
        }
        "float" => {
            looped = true;
            let w = std::f64::consts::TAU / d;
            tracks.push(sampled(Prop::Y, d, 8, |t| (h * (w * t).sin(), h * w * (w * t).cos())));
        }
        "shake" => {
            let n = p.bounces as usize;
            let a = p.distance;
            let step = d / (n as f64 + 1.0);
            let mut xs = vec![Key::linear(0.0, 0.0)];
            let mut ys = vec![Key::linear(0.0, 0.0)];
            for i in 1..=n {
                let decay = 1.0 - (i as f64 - 1.0) / n as f64;
                let sign = if i % 2 == 1 { 1.0 } else { -1.0 };
                xs.push(Key::linear(step * i as f64, sign * a * decay));
                ys.push(Key::linear(step * i as f64, -sign * a * 0.3 * decay));
            }
            xs.push(Key::linear(d, 0.0));
            ys.push(Key::linear(d, 0.0));
            tracks.push(track(Prop::X, xs));
            tracks.push(track(Prop::Y, ys));
        }
        "hit" => {
            // Sale despedido hacia atrás, se aplasta y vuelve.
            tracks.push(track(Prop::X, vec![Key::new(0.0, 0.0, 0.0), Key::new(0.15 * d, -p.distance, 0.0), Key::new(d, 0.0, 0.0)]));
            tracks.push(track(Prop::Rotation, vec![Key::new(0.0, 0.0, 0.0), Key::new(0.15 * d, -10.0 * (s * 5.0).min(1.5), 0.0), Key::new(d, 0.0, 0.0)]));
            tracks.extend(scale_tracks(&[(0.0, 1.0), (0.15 * d, 1.0 - s * 0.6), (0.4 * d, 1.0 + s * 0.2), (d, 1.0)]));
        }
        "dash" => {
            // Se echa hacia atrás, embiste, se queda un momento y vuelve.
            let a = p.distance;
            tracks.push(track(Prop::X, vec![Key::new(0.0, 0.0, 0.0), Key::new(0.25 * d, -0.2 * a, 0.0), Key::new(0.45 * d, a, 0.0), Key::new(0.6 * d, a, 0.0), Key::new(d, 0.0, 0.0)]));
            let sx = vec![Key::new(0.0, 1.0, 0.0), Key::new(0.25 * d, 1.0 - 0.3 * s, 0.0), Key::new(0.4 * d, 1.0 + s * 1.5, 0.0), Key::new(0.6 * d, 1.0, 0.0), Key::new(d, 1.0, 0.0)];
            let sy = sx.iter().map(|k| Key::new(k.t, volume(k.v), 0.0)).collect();
            tracks.push(track(Prop::ScaleX, sx));
            tracks.push(track(Prop::ScaleY, sy));
        }
        "fall" => {
            // Gravedad: y = h·(1 − s²); al llegar se aplasta y se recompone.
            let fall = 0.8 * d;
            tracks.push(track(Prop::Y, vec![Key::new(0.0, h, 0.0), Key::corner(fall, 0.0, -2.0 * h / fall, 0.0), Key::new(d, 0.0, 0.0)]));
            tracks.extend(scale_tracks(&[(0.0, 1.0), (fall * 0.9, 1.0 + s * 0.5), (fall, 1.0 - s * 1.5), (d, 1.0)]));
        }
        "appear" => {
            pivot = [0.5, 0.5];
            let sc = [(0.0, 0.0), (0.4 * d, 1.2), (0.7 * d, 0.92), (d, 1.0)];
            for prop in [Prop::ScaleX, Prop::ScaleY] {
                tracks.push(track(prop, sc.iter().map(|&(t, v)| Key::new(t, v, 0.0)).collect()));
            }
            tracks.push(track(Prop::Opacity, vec![Key::new(0.0, 0.0, 0.0), Key::new(0.25 * d, 1.0, 0.0), Key::new(d, 1.0, 0.0)]));
        }
        "fade" => {
            tracks.push(track(Prop::Opacity, vec![Key::new(0.0, 1.0, 0.0), Key::new(d, 0.0, 0.0)]));
        }
        "spin" => {
            pivot = [0.5, 0.5];
            let total = p.distance * p.bounces as f64;
            tracks.push(track(Prop::Rotation, vec![Key::linear(0.0, 0.0), Key::linear(d, total)]));
        }
        "pulse" => {
            // Cada latido: sube rápido y baja despacio.
            pivot = [0.5, 0.5];
            looped = true;
            let n = p.bounces as usize;
            let mut keys = Vec::new();
            for i in 0..n {
                let t0 = d * i as f64 / n as f64;
                let beat = d / n as f64;
                keys.push(Key::new(t0, 1.0, 0.0));
                keys.push(Key::new(t0 + 0.25 * beat, 1.0 + s, 0.0));
            }
            keys.push(Key::new(d, 1.0, 0.0));
            tracks.push(track(Prop::ScaleX, keys.clone()));
            tracks.push(track(Prop::ScaleY, keys));
        }
        "pendulum" => {
            // Un péndulo que se va parando, colgado de arriba.
            pivot = [0.5, 0.0];
            let n = p.bounces as f64;
            let a = p.distance;
            let w = std::f64::consts::TAU * n / d;
            let k = 2.5 / d;
            tracks.push(sampled(Prop::Rotation, d, 8 * p.bounces as usize, |t| {
                let e = (-k * t).exp();
                (a * e * (w * t).sin(), a * e * (w * (w * t).cos() - k * (w * t).sin()))
            }));
        }
        _ => return None,
    }
    let mut m = Motion { id: String::new(), name: name.into(), duration: d, looped, pivot, tracks };
    m.sanitize();
    Some(m)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tr(keys: Vec<Key>) -> Track {
        Track { prop: Prop::Y, keys }
    }

    fn peaks(m: &Motion, n: usize) -> Vec<f64> {
        let v: Vec<f64> = (0..=n).map(|i| m.eval(Prop::Y, m.duration * i as f64 / n as f64)).collect();
        (1..n).filter(|&i| v[i] > v[i - 1] && v[i] >= v[i + 1] && v[i] > 1e-6).map(|i| v[i]).collect()
    }

    #[test]
    fn evaluates_hermite_by_hand() {
        // Tangentes cero: a mitad, el punto medio.
        let a = tr(vec![Key::new(0.0, 0.0, 0.0), Key::new(1.0, 10.0, 0.0)]);
        assert_eq!(a.eval(0.5), 5.0);
        // v0=0 m0=2, v1=1 m1=0, h=1, s=.5: 0.125·2 + 0.5·1 = 0.75.
        let b = tr(vec![Key { t: 0.0, v: 0.0, tan_in: 0.0, tan_out: 2.0, mode: Mode::Free }, Key::new(1.0, 1.0, 0.0)]);
        assert!((b.eval(0.5) - 0.75).abs() < 1e-12);
        // Con h=2 las pendientes pesan el doble: t=1 → s=.5 → 0.125·2·2 + 0.5 = 1.0.
        let c = tr(vec![Key { t: 0.0, v: 0.0, tan_in: 0.0, tan_out: 2.0, mode: Mode::Free }, Key::new(2.0, 1.0, 0.0)]);
        assert!((c.eval(1.0) - 1.0).abs() < 1e-12);
        // Fuera de las claves se queda con la primera y la última.
        assert_eq!((a.eval(-3.0), a.eval(9.0)), (0.0, 10.0));
        // Lineal y constante.
        let d = tr(vec![Key::linear(0.0, 0.0), Key { mode: Mode::Constant, ..Key::new(1.0, 4.0, 0.0) }, Key::new(2.0, 8.0, 0.0)]);
        assert_eq!((d.eval(0.25), d.eval(1.5), d.eval(2.0)), (1.0, 4.0, 8.0));
        // La derivada coincide con una diferencia finita.
        let e = 1e-6;
        assert!((b.slope(0.3, true) - (b.eval(0.3 + e) - b.eval(0.3 - e)) / (2.0 * e)).abs() < 1e-5);
    }

    #[test]
    fn jump_peaks_at_the_asked_height_in_the_middle() {
        for h in [8.0, 24.0, 100.0] {
            let m = preset("jump", Params { height: h, ..Params::defaults("jump") }).unwrap();
            let d = m.duration;
            assert_eq!((m.eval(Prop::Y, 0.0), m.eval(Prop::Y, d)), (0.0, 0.0));
            assert!((m.eval(Prop::Y, d / 2.0) - h).abs() < 1e-9);
            let top = (0..=1000).map(|i| m.eval(Prop::Y, d * i as f64 / 1000.0)).fold(f64::MIN, f64::max);
            assert!((top - h).abs() < 1e-9, "{top} != {h}");
            // Es una parábola: a un cuarto del vuelo (0.1d + 0.2d de 0.8d) vale ¾ de la altura.
            assert!((m.eval(Prop::Y, 0.3 * d) - 0.75 * h).abs() < 1e-9);
        }
    }

    #[test]
    fn bounce_loses_energy_and_never_goes_under_the_floor() {
        for bounces in [1, 3, 6] {
            let m = preset("bounce", Params { bounces, ..Params::defaults("bounce") }).unwrap();
            let n = 20_000;
            assert!((0..=n).all(|i| m.eval(Prop::Y, m.duration * i as f64 / n as f64) >= -1e-9));
            let top = m.eval(Prop::Y, 0.0);
            assert_eq!(top, 32.0);
            let p = peaks(&m, n);
            assert_eq!(p.len(), bounces as usize, "{p:?}");
            let all: Vec<f64> = std::iter::once(top).chain(p).collect();
            assert!(all.windows(2).all(|w| w[1] < w[0]), "{all:?}");
            assert_eq!(m.eval(Prop::Y, m.duration), 0.0);
        }
    }

    #[test]
    fn every_preset_builds_clean_motion() {
        for info in PRESETS {
            let m = preset(info.id, Params::defaults(info.id)).unwrap_or_else(|| panic!("{}", info.id));
            assert_eq!(m.name, info.name);
            assert!(!m.tracks.is_empty(), "{}", info.id);
            let mut again = m.clone();
            again.sanitize();
            assert_eq!(m, again, "{} no queda estable", info.id);
            for tr in &m.tracks {
                assert!(tr.keys.windows(2).all(|w| w[0].t < w[1].t), "{} {:?}", info.id, tr.prop);
                assert!(tr.keys.iter().all(|k| k.t >= 0.0 && k.t <= m.duration));
            }
            // Un instante cualquiera da números finitos.
            let p = m.pose(m.duration * 0.37);
            assert!([p.x, p.y, p.rotation, p.scale_x, p.scale_y, p.opacity].iter().all(|v| v.is_finite()));
        }
        assert!(preset("nada", Params::defaults("jump")).is_none());
    }

    #[test]
    fn looped_motion_wraps_and_sanitize_fixes_bad_input() {
        let m = preset("float", Params::defaults("float")).unwrap();
        assert!(m.looped);
        assert!((m.pose(0.3).y - m.pose(0.3 + m.duration).y).abs() < 1e-9);
        let mut bad = Motion {
            id: String::new(),
            name: "  ".into(),
            duration: f64::NAN,
            looped: false,
            pivot: [f64::NAN, 9.0],
            tracks: vec![tr(vec![Key::new(5.0, f64::INFINITY, 0.0), Key::new(-1.0, 2.0, 0.0), Key::new(0.0, 7.0, 0.0)]), tr(vec![])],
        };
        bad.sanitize();
        assert_eq!((bad.name.as_str(), bad.duration, bad.pivot), ("Movimiento", 1.0, [0.5, 5.0]));
        assert_eq!(bad.tracks.len(), 1);
        let t: Vec<f64> = bad.tracks[0].keys.iter().map(|k| k.t).collect();
        assert_eq!(t, [0.0, 1.0]);
        assert_eq!(bad.tracks[0].keys[0].v, 7.0);
    }
}
