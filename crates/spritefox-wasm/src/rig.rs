//! Esqueleto (ver spritefox-core `rig` y `rig_doc`). El esqueleto viaja como
//! JSON con las capas por id numérico; ángulos en grados en sentido horario y
//! posiciones en píxeles finos.

use crate::{js, Engine};
use spritefox_core::rig::{self, Bone, BoneId, Ease, Local, PoseKey};
use spritefox_core::rotate_hq::Method;
use wasm_bindgen::prelude::*;

/// Lo que la ventana ve del esqueleto (sin las huellas, que son del motor).
#[derive(serde::Serialize)]
struct RigView<'a> {
    rest_frame: u32,
    method: Method,
    bones: &'a [Bone],
    keys: &'a [PoseKey],
}

fn named<T: serde::de::DeserializeOwned>(name: &str, what: &str) -> Result<T, JsError> {
    serde_json::from_value(serde_json::Value::String(name.into())).map_err(|_| JsError::new(&format!("{what} no válido.")))
}

#[wasm_bindgen]
impl Engine {
    /// El esqueleto en JSON, o `null`.
    pub fn rig(&self) -> String {
        match self.doc.rig() {
            Some(r) => serde_json::to_string(&RigView { rest_frame: r.rest_frame, method: r.method, bones: &r.bones, keys: &r.keys }).unwrap_or_else(|_| "null".into()),
            None => "null".into(),
        }
    }

    /// Marca del historial antes de un gesto (ver `history_join`).
    pub fn history_mark(&self) -> f64 {
        self.doc.history_mark() as f64
    }

    /// Junta en un paso de deshacer todo lo hecho desde `mark`.
    pub fn history_join(&mut self, mark: f64, label: &str) {
        self.doc.history_join(mark as u64, label);
    }

    /// Crea el esqueleto. Devuelve las capas que se ignoraron por no tener dibujo.
    pub fn rig_create(&mut self, layers: &[u32], rest: u32) -> Result<Vec<u32>, JsError> {
        self.doc.rig_create(layers, rest).map_err(js)
    }

    /// `parent` −1 = sin padre.
    pub fn rig_set_parent(&mut self, bone: BoneId, parent: i32) -> Result<(), JsError> {
        self.doc.rig_set_parent(bone, u32::try_from(parent).ok()).map_err(js)
    }

    pub fn rig_set_joint(&mut self, bone: BoneId, x: i32, y: i32) -> Result<(), JsError> {
        self.doc.rig_set_joint(bone, (x, y)).map_err(js)
    }

    /// `ease`: smooth, linear o hold.
    pub fn rig_set_key(&mut self, frame: u32, bone: BoneId, angle: f64, dx: i32, dy: i32, ease: &str) -> Result<(), JsError> {
        let ease: Ease = named(ease, "Transición")?;
        self.doc.rig_set_key(frame, bone, angle, dx, dy, ease).map_err(js)
    }

    pub fn rig_remove_key(&mut self, frame: u32, bone: BoneId) -> Result<(), JsError> {
        self.doc.rig_remove_key(frame, bone).map_err(js)
    }

    pub fn rig_clear_frame(&mut self, frame: u32) -> Result<(), JsError> {
        self.doc.rig_clear_frame(frame).map_err(js)
    }

    /// La pose de cada pieza en el frame: `[[bone, {angle, dx, dy}], …]`.
    pub fn rig_pose_at(&self, frame: u32) -> String {
        serde_json::to_string(&self.doc.rig_pose_at(frame)).unwrap_or_else(|_| "[]".into())
    }

    /// Pega una pose copiada con `rig_pose_at`.
    pub fn rig_paste_pose(&mut self, frame: u32, json: &str) -> Result<(), JsError> {
        let pose: Vec<(BoneId, Local)> = serde_json::from_str(json).map_err(js)?;
        self.doc.rig_paste_pose(frame, &pose).map_err(js)
    }

    /// `m`: nearest, rotsprite, shear, dominant o edges.
    pub fn rig_set_method(&mut self, m: &str) -> Result<(), JsError> {
        let m: Method = named(m, "Método")?;
        self.doc.rig_set_method(m).map_err(js)
    }

    pub fn rig_delete(&mut self) -> Result<(), JsError> {
        self.doc.rig_delete().map_err(js)
    }

    /// Por hueso, en el orden de `rig().bones`: ángulo, x e y de la articulación.
    pub fn rig_world(&self, frame: u32) -> Vec<f64> {
        let Some(r) = self.doc.rig() else { return vec![] };
        let ms: Vec<u16> = self.doc.sprite.s.frames.iter().map(|f| f.duration_ms).collect();
        rig::world_pose(r, frame, &ms, None).iter().flat_map(|w| [w.angle, w.joint.0 as f64, w.joint.1 as f64]).collect()
    }

    /// Frames del tramo con algún retoque a mano en las piezas.
    pub fn rig_touched(&self, from: u32, to: u32) -> Vec<u32> {
        self.doc.rig_touched(from, to)
    }

    /// Escribe los frames del tramo. Devuelve el informe en JSON.
    pub fn rig_generate(&mut self, from: u32, to: u32, replace: bool) -> Result<String, JsError> {
        let r = self.doc.rig_generate(from, to, replace).map_err(js)?;
        serde_json::to_string(&r).map_err(js)
    }

    /// El frame con las piezas posadas, en RGBA; `bone` −1 = sin sustituir ninguna.
    pub fn rig_preview(&self, frame: u32, bone: i32, angle: f64, dx: i32, dy: i32) -> Vec<u8> {
        let over = u32::try_from(bone).ok().map(|b| (b, Local { angle, dx: dx as f64, dy: dy as f64 }));
        self.doc.rig_preview(frame, over)
    }
}
