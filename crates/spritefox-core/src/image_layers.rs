//! Imágenes como capas: cada una en la suya, centrada en el lienzo.

use crate::document::{Background, Document, Error};
use crate::history::{Entry, History, Op};
use crate::model::*;

impl Document {
    /// Añade cada imagen en una capa nueva encima de `above`, en el frame
    /// `frame`. La primera queda debajo. Un píxel de la imagen es un píxel del
    /// sprite, salvo que la imagen mida justo lo que el lienzo en sub-píxeles.
    /// Lo que no cabe en el lienzo se conserva fuera. Devuelve las capas.
    pub fn add_images(&mut self, above: LayerId, frame: FrameIdx, items: Vec<(String, Image)>) -> Result<Vec<LayerId>, Error> {
        self.float_drop();
        if frame as usize >= self.sprite.s.frames.len() {
            return Err(Error::Invalid("Ese frame no existe.".into()));
        }
        let before = Box::new(self.sprite.s.clone());
        let (w, h, sub) = (self.sprite.width, self.sprite.height, self.sprite.subdivision as u32);
        let label = if items.len() == 1 { "añadir imagen" } else { "añadir imágenes" };
        let mut ops = Vec::new();
        let mut layers = Vec::new();
        let mut top = above;
        for (name, img) in items {
            let mut img = if sub == 1 || (img.width, img.height) == (w, h) { img } else { crate::selection::rescale(&img, img.width * sub, img.height * sub) };
            crate::color_mode::conform_image(&self.sprite, &mut img);
            let center = |space: u32, size: u32| ((space as i32 - size as i32) / 2).div_euclid(sub as i32) * sub as i32;
            let (img, at) = crate::cels::reframe(&img, (center(w, img.width), center(h, img.height)), w, h);
            top = self.insert_layer(Some(top), false, name);
            let id = self.ids.next_id();
            self.sprite.images.insert(id, img.clone());
            self.sprite.s.cels.insert((top, frame), Cel { image: id, x: at.0, y: at.1, opacity: 255 });
            ops.push(Op::AddImage { id, image: img });
            layers.push(top);
        }
        if !layers.is_empty() {
            ops.push(Op::Structure { before, after: Box::new(self.sprite.s.clone()) });
            self.history.push(Entry { label: label.into(), ops });
            self.changed();
        }
        Ok(layers)
    }

    /// Sprite nuevo con una capa por imagen, del tamaño de la más grande.
    pub fn from_images(items: Vec<(String, Image)>, seed: u64) -> Result<Document, Error> {
        let w = items.iter().map(|i| i.1.width).max().unwrap_or(0);
        let h = items.iter().map(|i| i.1.height).max().unwrap_or(0);
        let mut d = Document::new(w, h, ColorMode::Rgba, Background::Transparent, 1, seed)?;
        let base = d.sprite.s.layers[0].id;
        d.add_images(base, 0, items)?;
        d.sprite.s.layers.retain(|l| l.id != base);
        // Recién abierto: no hay nada que deshacer ni que guardar.
        d.history = History::new();
        d.tiles = Default::default();
        d.mark_saved();
        Ok(d)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const RED: Rgba = [255, 0, 0, 255];
    const BLUE: Rgba = [0, 0, 255, 255];

    #[test]
    fn each_image_gets_its_own_centered_layer() {
        let mut d = Document::new(8, 8, ColorMode::Rgba, Background::Transparent, 2, 7).unwrap();
        let base = d.sprite.s.layers[0].id;
        let ids = d.add_images(base, 0, vec![("a".into(), Image::filled(2, 2, RED)), ("b".into(), Image::filled(16, 16, BLUE))]).unwrap();
        assert_eq!(d.sprite.s.layers.iter().map(|l| l.name.as_str()).skip(1).collect::<Vec<_>>(), ["a", "b"]);
        // «b» mide justo los 16×16 sub-píxeles: no se agranda.
        assert_eq!(d.sprite.images[&d.sprite.s.cels[&(ids[1], 0)].image].width, 16);
        // «a», 2×2 píxeles en el centro de 8×8.
        let img = &d.sprite.images[&d.sprite.s.cels[&(ids[0], 0)].image];
        assert_eq!((img.get(6, 6), img.get(9, 9), img.get(5, 6), img.get(10, 9)), (Some(RED), Some(RED), Some(TRANSPARENT), Some(TRANSPARENT)));
        d.undo();
        assert_eq!(d.sprite.s.layers.len(), 1);
        d.redo();
        assert_eq!(d.pick(0, 0, 0), BLUE);
    }

    #[test]
    fn what_does_not_fit_is_kept_outside() {
        let mut d = Document::new(4, 4, ColorMode::Rgba, Background::Transparent, 1, 7).unwrap();
        let base = d.sprite.s.layers[0].id;
        let id = d.add_images(base, 0, vec![("a".into(), Image::filled(7, 2, RED))]).unwrap()[0];
        let c = d.sprite.s.cels[&(id, 0)];
        assert_eq!((c.x, c.y, d.sprite.images[&c.image].width), (-1, 0, 7));
    }

    #[test]
    fn a_new_sprite_from_images() {
        let d = Document::from_images(vec![("a".into(), Image::filled(4, 2, RED)), ("b".into(), Image::filled(2, 6, BLUE))], 7).unwrap();
        assert_eq!((d.sprite.width, d.sprite.height, d.sprite.s.layers.len()), (4, 6, 2));
        assert!(!d.is_dirty() && d.history.undo.is_empty());
        assert!(Document::from_images(vec![], 7).is_err());
    }
}
