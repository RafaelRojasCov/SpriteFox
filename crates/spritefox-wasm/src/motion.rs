//! Movimiento con curvas (ver spritefox-core `motion`). Los movimientos viajan
//! como JSON; el tiempo va en segundos, X e Y en píxeles con Y hacia arriba y el
//! giro en grados en sentido horario.

use crate::{js, Engine};
use spritefox_core::motion::{self, Motion, Params, Prop};
use spritefox_core::motion_export::{self, GodotOpts, UnityOpts};
use wasm_bindgen::prelude::*;

/// Los ajustes preparados con lo que usa cada uno y sus valores de partida, en JSON.
#[wasm_bindgen]
pub fn motion_presets() -> String {
    #[derive(serde::Serialize)]
    struct Item<'a> {
        #[serde(flatten)]
        info: &'a motion::PresetInfo,
        defaults: Params,
    }
    let items: Vec<Item> = motion::PRESETS.iter().map(|i| Item { info: i, defaults: Params::defaults(i.id) }).collect();
    serde_json::to_string(&items).unwrap_or_default()
}

fn prop(name: &str) -> Result<Prop, JsError> {
    serde_json::from_value(serde_json::Value::String(name.into())).map_err(|_| JsError::new("Esa propiedad no existe."))
}

#[wasm_bindgen]
impl Engine {
    /// Todos los movimientos del sprite, en JSON.
    pub fn motions(&self) -> String {
        serde_json::to_string(self.doc.motions()).unwrap_or_else(|_| "[]".into())
    }

    /// Un movimiento nuevo desde su JSON. Devuelve su posición.
    pub fn motion_add(&mut self, json: &str) -> Result<usize, JsError> {
        let m: Motion = serde_json::from_str(json).map_err(js)?;
        self.doc.motion_add(m).map_err(js)
    }

    /// Un ajuste preparado como movimiento nuevo; `params` en JSON (altura, distancia, duración, rebotes, aplastar).
    pub fn motion_add_preset(&mut self, id: &str, params: &str) -> Result<usize, JsError> {
        let p: Params = serde_json::from_str(params).map_err(js)?;
        self.doc.motion_add_preset(id, p).map_err(js)
    }

    /// Cambia el movimiento `i` (un paso de deshacer con el nombre `label`).
    pub fn motion_set(&mut self, i: usize, json: &str, label: &str) -> Result<(), JsError> {
        let m: Motion = serde_json::from_str(json).map_err(js)?;
        self.doc.motion_set(i, m, label).map_err(js)
    }

    pub fn motion_duplicate(&mut self, i: usize) -> Result<usize, JsError> {
        self.doc.motion_duplicate(i).map_err(js)
    }

    pub fn motion_remove(&mut self, i: usize) -> Result<(), JsError> {
        self.doc.motion_remove(i).map_err(js)
    }

    /// La pose en el instante `t`: [x, y, giro, escala x, escala y, opacidad].
    pub fn motion_pose(&self, i: usize, t: f64) -> Result<Vec<f64>, JsError> {
        let m = self.doc.motions().get(i).ok_or_else(|| JsError::new("Ese movimiento no existe."))?;
        let p = m.pose(t);
        Ok(vec![p.x, p.y, p.rotation, p.scale_x, p.scale_y, p.opacity])
    }

    /// Una propiedad muestreada en `n + 1` instantes repartidos por la duración.
    pub fn motion_curve(&self, i: usize, prop_name: &str, n: usize) -> Result<Vec<f64>, JsError> {
        let m = self.doc.motions().get(i).ok_or_else(|| JsError::new("Ese movimiento no existe."))?;
        let p = prop(prop_name)?;
        let n = n.clamp(1, 4096);
        Ok((0..=n).map(|k| m.eval(p, m.duration * k as f64 / n as f64)).collect())
    }

    /// El `.tres` de Godot 4. `node`: la ruta del nodo; `old`: el `.tres` anterior, para conservar su uid.
    pub fn motion_export_godot(&self, i: usize, node: &str, origin_x: f64, origin_y: f64, old: Option<String>) -> Result<String, JsError> {
        let m = self.doc.motions().get(i).ok_or_else(|| JsError::new("Ese movimiento no existe."))?;
        let o = GodotOpts { node, origin: [origin_x, origin_y] };
        Ok(motion_export::godot_animation(m, &o, old.as_deref()))
    }

    /// El `.anim` de Unity.
    pub fn motion_export_unity(&self, i: usize, pixels_per_unit: f64) -> Result<String, JsError> {
        let m = self.doc.motions().get(i).ok_or_else(|| JsError::new("Ese movimiento no existe."))?;
        Ok(motion_export::unity_anim(m, &UnityOpts { pixels_per_unit }))
    }

    /// El `.meta` del `.anim`, con un guid que no cambia entre exportaciones.
    pub fn motion_export_unity_meta(&self, i: usize, old: Option<String>) -> Result<String, JsError> {
        let m = self.doc.motions().get(i).ok_or_else(|| JsError::new("Ese movimiento no existe."))?;
        Ok(motion_export::unity_meta(m, old.as_deref()))
    }

    pub fn motion_export_json(&self, i: usize) -> Result<String, JsError> {
        let m = self.doc.motions().get(i).ok_or_else(|| JsError::new("Ese movimiento no existe."))?;
        Ok(motion_export::json(m))
    }

    /// Cuece el movimiento en frames nuevos desde `frame`. Devuelve [primer frame nuevo, cuántos].
    pub fn motion_bake(&mut self, i: usize, frame: u32, fps: u32) -> Result<Vec<u32>, JsError> {
        let b = self.doc.motion_bake(i, frame, fps).map_err(js)?;
        Ok(vec![b.first, b.count])
    }
}
