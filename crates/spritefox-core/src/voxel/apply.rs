//! Llevar lo que sale del 3D al documento, siempre en un solo paso de deshacer.

use crate::document::{Document, Error};
use crate::model::*;

/// La imagen centrada en el lienzo (lo que no cabe se conserva fuera, como al añadir imágenes).
fn centered(sp: &Sprite, img: Image) -> (Image, (i32, i32)) {
    let sub = sp.subdivision as i32;
    let center = |space: u32, size: u32| ((space as i32 - size as i32) / 2).div_euclid(sub) * sub;
    let at = (center(sp.width, img.width), center(sp.height, img.height));
    crate::cels::reframe(&img, at, sp.width, sp.height)
}

impl Document {
    /// Añade la imagen en una capa nueva encima de `above`, en el frame `frame`.
    pub fn add_render_layer(&mut self, above: LayerId, frame: FrameIdx, name: &str, img: Image) -> Result<LayerId, Error> {
        let ids = self.add_images(above, frame, vec![(name.to_string(), img)])?;
        Ok(ids[0])
    }

    /// Añade un frame por cada imagen, al final, en la capa `layer`, y los junta bajo una etiqueta. Un solo paso.
    /// Devuelve el índice del primer frame nuevo.
    pub fn add_turns(&mut self, layer: LayerId, name: &str, imgs: Vec<Image>) -> Result<FrameIdx, Error> {
        self.float_drop();
        if imgs.is_empty() {
            return Err(Error::Invalid("No hay giros que añadir.".into()));
        }
        if !self.sprite.s.layers.iter().any(|l| l.id == layer && l.kind == LayerKind::Image) {
            return Err(Error::Invalid("Elige una capa de imagen para los giros.".into()));
        }
        let first = self.sprite.s.frames.len() as u32;
        let dur = self.sprite.s.frames.last().map_or(100, |f| f.duration_ms);
        let mut new_images = Vec::new();
        let mut cels = Vec::new();
        for img in imgs {
            let mut img = img;
            crate::color_mode::conform_image(&self.sprite, &mut img);
            let (img, at) = centered(&self.sprite, img);
            let id = self.ids.next_id();
            cels.push(Cel { image: id, x: at.0, y: at.1, opacity: 255 });
            new_images.push((id, img));
        }
        let n = cels.len() as u32;
        let uuid = self.ids.uuid();
        self.structural("crear giros", new_images, |sp, _| {
            for (i, c) in cels.into_iter().enumerate() {
                sp.s.frames.push(Frame { duration_ms: dur });
                sp.s.cels.insert((layer, first + i as u32), c);
            }
            sp.s.tags.push(Tag { uuid, name: name.into(), from: first, to: first + n - 1, direction: Direction::Forward, repeat: 0, color: [113, 161, 208, 255] });
        });
        Ok(first)
    }

    /// Sprite nuevo con la imagen en su única capa.
    pub fn from_render(img: Image, seed: u64) -> Result<Document, Error> {
        Document::from_images(vec![("Modelo 3D".into(), img)], seed)
    }
}
