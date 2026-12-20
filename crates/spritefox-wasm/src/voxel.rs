//! De píxel a 3D para la interfaz. `Voxel` guarda un modelo y su bloque tallado;
//! las vistas y las imágenes viajan como bytes RGBA, y las opciones como JSON.

use crate::{js, Engine};
use serde::Deserialize;
use spritefox_core::model::{hex_to_rgba, Image};
use spritefox_core::voxel::{self, Camera, Carved, Face, Model, Outline, RenderOpts, ShapeInst, ShapeKind, Sun, Sunlight, Thickness, View};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct Voxel {
    model: Model,
    carved: Option<Carved>,
}

fn face(i: u8) -> Result<Face, JsError> {
    Face::from_index(i as usize).ok_or_else(|| JsError::new("Esa vista no existe."))
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct LightJson {
    azimuth: f32,
    elevation: f32,
    ambient: f32,
    intensity: f32,
    steps: u8,
    dither: bool,
}

#[derive(Deserialize)]
#[serde(default)]
struct OutlineJson {
    /// "none", "color" o "dark".
    kind: String,
    color: String,
    amount: f32,
}

impl Default for OutlineJson {
    fn default() -> Self {
        OutlineJson { kind: "none".into(), color: "#000000".into(), amount: 0.5 }
    }
}

#[derive(Deserialize)]
#[serde(default)]
struct RenderJson {
    width: usize,
    height: usize,
    yaw: f32,
    pitch: f32,
    roll: f32,
    /// Píxeles por celda; 0 = lo que haga falta para que el bloque quepa girado.
    scale: f32,
    light: Option<LightJson>,
    outline: OutlineJson,
    highlight: Option<(u8, usize, usize)>,
    /// Reducir a tantos colores…
    colors: Option<usize>,
    /// …o a esta paleta (hex).
    palette: Option<Vec<String>>,
}

impl Default for RenderJson {
    fn default() -> Self {
        RenderJson { width: 64, height: 64, yaw: 0.0, pitch: 0.0, roll: 0.0, scale: 0.0, light: None, outline: OutlineJson::default(), highlight: None, colors: None, palette: None }
    }
}

impl Voxel {
    fn carved(&mut self) -> &Carved {
        let m = &self.model;
        self.carved.get_or_insert_with(|| m.carve())
    }

    fn opts(&mut self, j: &RenderJson) -> Result<RenderOpts, JsError> {
        if j.width == 0 || j.height == 0 || j.width > 1024 || j.height > 1024 {
            return Err(JsError::new("La imagen mide de 1 a 1024 píxeles por lado."));
        }
        let dims = self.model.dims();
        let scale = if j.scale > 0.0 { j.scale } else { voxel::fit_scale(dims, j.width.min(j.height)) };
        let o = RenderOpts {
            width: j.width,
            height: j.height,
            camera: Camera { yaw: j.yaw, pitch: j.pitch, roll: j.roll, scale },
            light: j.light.as_ref().map(|l| Sunlight { sun: Sun { azimuth: l.azimuth, elevation: l.elevation }, ambient: l.ambient, intensity: l.intensity, steps: l.steps, dither: l.dither, color: [255; 3] }),
            outline: match j.outline.kind.as_str() {
                "color" => Outline::Color(hex_to_rgba(&j.outline.color).ok_or_else(|| JsError::new("Color de contorno no válido."))?),
                "dark" => Outline::Darker(j.outline.amount.clamp(0.0, 1.0)),
                _ => Outline::None,
            },
            highlight: match j.highlight {
                Some((f, c, r)) => Some((face(f)?, c, r)),
                None => None,
            },
        };
        Ok(o)
    }

    fn finish(j: &RenderJson, img: &mut Image) -> Result<(), JsError> {
        if let Some(p) = &j.palette {
            let pal: Vec<_> = p.iter().filter_map(|h| hex_to_rgba(h)).collect();
            voxel::reduce_to_palette(img, &pal);
        } else if let Some(n) = j.colors {
            voxel::reduce_colors(img, n);
        }
        Ok(())
    }
}

#[wasm_bindgen]
impl Voxel {
    /// Un modelo cuyo frente son estos píxeles, tal cual.
    pub fn from_front(rgba: &[u8], w: u32, h: u32) -> Result<Voxel, JsError> {
        let v = View::from_rgba(w as usize, h as usize, rgba).map_err(js)?;
        Ok(Voxel { model: Model::new(v).map_err(js)?, carved: None })
    }

    /// Un modelo con la imagen recortada a su contenido (como mucho 128 por lado).
    /// `origin()` dice dónde estaba la esquina del recorte.
    pub fn from_image(rgba: &[u8], w: u32, h: u32) -> Result<Voxel, JsError> {
        let (v, _, _) = View::crop_content(rgba, w as usize, h as usize, voxel::MAX).ok_or_else(|| JsError::new("No hay nada dibujado que convertir en 3D."))?;
        Ok(Voxel { model: Model::new(v).map_err(js)?, carved: None })
    }

    pub fn open(bytes: &[u8]) -> Result<Voxel, JsError> {
        Ok(Voxel { model: voxel::open_3d(bytes).map_err(js)?, carved: None })
    }

    pub fn save(&self) -> Result<Vec<u8>, JsError> {
        voxel::save_3d(&self.model).map_err(js)
    }

    pub fn glb(&mut self) -> Result<Vec<u8>, JsError> {
        voxel::to_glb(self.carved()).map_err(js)
    }

    pub fn width(&self) -> u32 {
        self.model.w as u32
    }

    pub fn height(&self) -> u32 {
        self.model.h as u32
    }

    pub fn depth(&self) -> u32 {
        self.model.d as u32
    }

    pub fn set_depth(&mut self, d: u32) -> Result<(), JsError> {
        self.model.set_depth(d as usize).map_err(js)?;
        self.carved = None;
        Ok(())
    }

    pub fn max_depth(&self) -> u32 {
        self.model.max_depth as u32
    }

    pub fn set_max_depth(&mut self, d: u32) {
        self.model.set_max_depth(d as usize);
        self.carved = None;
    }

    /// "straight", "round" o "auto".
    pub fn thickness(&self) -> String {
        match self.model.thickness {
            Thickness::Straight => "straight",
            Thickness::Round => "round",
            Thickness::Auto => "auto",
        }
        .into()
    }

    pub fn set_thickness(&mut self, t: &str) -> Result<(), JsError> {
        self.model.thickness = match t {
            "straight" => Thickness::Straight,
            "round" => Thickness::Round,
            "auto" => Thickness::Auto,
            _ => return Err(JsError::new("Grosor no válido: usa straight, round o auto.")),
        };
        self.carved = None;
        Ok(())
    }

    /// Ancho de la vista `f` (0 frente, 1 atrás, 2 izquierda, 3 derecha, 4 arriba, 5 abajo).
    pub fn view_w(&self, f: u8) -> Result<u32, JsError> {
        Ok(face(f)?.dims(self.model.w, self.model.h, self.model.d).0 as u32)
    }

    pub fn view_h(&self, f: u8) -> Result<u32, JsError> {
        Ok(face(f)?.dims(self.model.w, self.model.h, self.model.d).1 as u32)
    }

    pub fn is_drawn(&self, f: u8) -> Result<bool, JsError> {
        Ok(self.model.is_drawn(face(f)?))
    }

    /// Los píxeles de la vista, solo si está dibujada.
    pub fn view(&self, f: u8) -> Result<Option<Vec<u8>>, JsError> {
        Ok(self.model.view(face(f)?).map(|v| v.to_rgba()))
    }

    /// Dibuja la vista con estos píxeles.
    pub fn set_view(&mut self, f: u8, rgba: &[u8]) -> Result<(), JsError> {
        let f = face(f)?;
        let (w, h) = f.dims(self.model.w, self.model.h, self.model.d);
        self.model.set_view(f, Some(View::from_rgba(w, h, rgba).map_err(js)?)).map_err(js)?;
        self.carved = None;
        Ok(())
    }

    /// Vuelve a dejarla automática.
    pub fn clear_view(&mut self, f: u8) -> Result<(), JsError> {
        self.model.set_view(face(f)?, None).map_err(js)?;
        self.carved = None;
        Ok(())
    }

    /// Lo que se vería de esa cara con la forma actual (con sus colores).
    pub fn auto_view(&mut self, f: u8) -> Result<Vec<u8>, JsError> {
        Ok(self.carved().silhouette_view(face(f)?).to_rgba())
    }

    pub fn add_line(&mut self, f: u8, x0: i32, y0: i32, x1: i32, y1: i32) -> Result<(), JsError> {
        self.model.add_line(face(f)?, (x0, y0), (x1, y1)).map_err(js)?;
        self.carved = None;
        Ok(())
    }

    /// Quita la última línea (para deshacerla).
    pub fn remove_last_line(&mut self) {
        self.model.lines.pop();
        self.carved = None;
    }

    pub fn clear_lines(&mut self) {
        self.model.clear_lines();
        self.carved = None;
    }

    /// Una forma arrastrada sobre el frente. `kind`: box, sphere, cylinder, cone, pyramid, capsule o torus.
    /// `rect` es [x, y, ancho, alto] en celdas.
    pub fn add_shape(&mut self, kind: &str, rect: &[i32], color: &str, erase: bool) -> Result<(), JsError> {
        let [x, y, w, h] = rect else { return Err(JsError::new("La caja de la forma son cuatro números.")) };
        let (w, h) = ((*w).max(1) as u32, (*h).max(1) as u32);
        let kind = ShapeKind::from_name(kind).ok_or_else(|| JsError::new("Esa forma no existe."))?;
        let c = hex_to_rgba(color).ok_or_else(|| JsError::new("Color no válido."))?;
        self.model.add_shape(ShapeInst::dragged(kind, (*x, *y), (w, h), self.model.d, c, erase));
        self.carved = None;
        Ok(())
    }

    pub fn shape_count(&self) -> usize {
        self.model.shapes.len()
    }

    pub fn remove_last_shape(&mut self) {
        self.model.shapes.pop();
        self.carved = None;
    }

    /// Cuántas celdas tiene el bloque.
    pub fn cells(&mut self) -> usize {
        self.carved().count()
    }

    /// La imagen del bloque, RGBA de `width`×`height`. Opciones en JSON.
    pub fn render(&mut self, opts: &str) -> Result<Vec<u8>, JsError> {
        let j: RenderJson = serde_json::from_str(opts).map_err(js)?;
        let o = self.opts(&j)?;
        let mut img = voxel::render(self.carved(), &o);
        Voxel::finish(&j, &mut img)?;
        Ok(img.data)
    }

    /// `n` imágenes girando una vuelta a partir de la cámara dada, una tras otra.
    pub fn render_turns(&mut self, opts: &str, n: u32) -> Result<Vec<u8>, JsError> {
        if !(1..=64).contains(&n) {
            return Err(JsError::new("Los giros van de 1 a 64."));
        }
        let j: RenderJson = serde_json::from_str(opts).map_err(js)?;
        let o = self.opts(&j)?;
        let mut out = Vec::new();
        for mut img in voxel::render_turns(self.carved(), &o, n as usize) {
            Voxel::finish(&j, &mut img)?;
            out.extend(img.data);
        }
        Ok(out)
    }
}

#[wasm_bindgen]
impl Engine {
    /// Añade los giros (`n` imágenes de `w`×`h`, seguidas) como frames nuevos al final, en la capa `layer`, con una etiqueta.
    /// Un solo paso de deshacer. Devuelve el primer frame nuevo.
    pub fn add_turns(&mut self, layer: u32, name: &str, w: u32, h: u32, n: u32, data: &[u8]) -> Result<u32, JsError> {
        let size = (w * h * 4) as usize;
        if size == 0 || data.len() != size * n as usize {
            return Err(JsError::new("Los giros no miden lo que dicen."));
        }
        let imgs = data.chunks_exact(size).map(|c| Image { width: w, height: h, data: c.to_vec() }).collect();
        self.doc.add_turns(layer, name, imgs).map_err(js)
    }
}
