//! Los mapas de normales al exportar: un sprite con los mapas en lugar del
//! dibujo, que pasa por los mismos exportadores (misma disposición y tamaño).

use crate::model::*;
use std::collections::HashMap;

/// Las capas de dibujo visibles que tienen mapa, de abajo arriba: (dibujo, mapa).
fn pairs(sp: &Sprite) -> Vec<(LayerId, LayerId)> {
    sp.s.layers.iter().filter_map(|m| m.normal_of.map(|b| (b, m.id))).filter(|(b, _)| sp.effectively_visible(*b)).collect()
}

/// Las normales de un frame sobre el lienzo (RGBA): en cada píxel, la del mapa
/// de la capa visible más alta que tiene dibujo ahí. None si no hay ninguna.
pub fn normals_frame(sp: &Sprite, frame: FrameIdx) -> Option<Image> {
    let mut out = Image::new(sp.width, sp.height);
    let mut any = false;
    // De arriba abajo: la primera con dibujo en el píxel manda.
    for &(base, map) in pairs(sp).iter().rev() {
        let (Some(under), Some(norm)) = (sp.cel_on_canvas(base, frame), sp.cel_on_canvas(map, frame)) else { continue };
        for (i, o) in out.data.chunks_exact_mut(4).enumerate() {
            if o[3] == 0 && under.data[i * 4 + 3] > 0 && norm.data[i * 4 + 3] > 0 {
                o.copy_from_slice(&norm.data[i * 4..i * 4 + 4]);
                any = true;
            }
        }
    }
    any.then_some(out)
}

/// Un sprite igual al de `sp` (frames, etiquetas, tamaño) cuyo único dibujo son
/// las normales. None si no hay ningún mapa.
pub fn normals_sprite(sp: &Sprite) -> Option<Sprite> {
    pairs(sp).first()?;
    let mut s = sp.s.clone();
    let mut layer = sp.s.layers.iter().find(|l| l.normal_of.is_some())?.clone();
    (layer.normal_of, layer.parent, layer.name) = (None, None, "Normales".into());
    (layer.opacity, layer.blend, layer.clip, layer.visible, layer.is_background, layer.locked) = (255, BlendMode::Normal, false, true, false, false);
    s.layers = vec![layer.clone()];
    s.cels.clear();
    s.grids.clear();
    s.tilesets.clear();
    let mut images = HashMap::new();
    let mut next = 1;
    for f in 0..sp.s.frames.len() as FrameIdx {
        if let Some(out) = normals_frame(sp, f) {
            images.insert(next, out);
            s.cels.insert((layer.id, f), Cel { image: next, x: 0, y: 0, opacity: 255 });
            next += 1;
        }
    }
    Some(Sprite { uuid: sp.uuid.clone(), width: sp.width, height: sp.height, color_mode: ColorMode::Rgba, subdivision: sp.subdivision, pixel_ratio: sp.pixel_ratio, grid: sp.grid, s, images, selection: None })
}

/// El frame con una luz de prueba sobre las normales (sin mapa, de frente).
pub fn lit(sp: &Sprite, frame: FrameIdx, light: &crate::lighting::Light, shading: &crate::lighting::Shading) -> Vec<u8> {
    let mut buf = Vec::new();
    crate::render::composite(sp, frame, &mut buf);
    let norms = normals_frame(sp, frame);
    let w = sp.width as i32;
    for (i, p) in buf.chunks_exact_mut(4).enumerate() {
        if p[3] == 0 {
            continue;
        }
        let n = norms.as_ref().and_then(|m| crate::lighting::decode([m.data[i * 4], m.data[i * 4 + 1], m.data[i * 4 + 2], m.data[i * 4 + 3]])).unwrap_or(crate::lighting::FLAT);
        let (x, y) = (i as i32 % w, i as i32 / w);
        let amount = crate::lighting::received(light, n, x, y);
        let c = crate::lighting::shade([p[0], p[1], p[2], p[3]], amount, light.color, shading, x, y);
        p.copy_from_slice(&c);
    }
    buf
}

/// El nombre del mapa que va con `name`: `heroe.png` → `heroe_n.png`.
pub fn normal_name(name: &str) -> String {
    match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => format!("{stem}_n.{ext}"),
        _ => format!("{name}_n"),
    }
}

/// Un recurso `CanvasTexture` de Godot con el dibujo y su mapa.
pub fn canvas_texture(diffuse: &str, normal: &str) -> String {
    let q = |s: &str| s.replace('\\', "\\\\").replace('"', "\\\"");
    format!(
        "[gd_resource type=\"CanvasTexture\" load_steps=3 format=3]\n\n[ext_resource type=\"Texture2D\" path=\"{}\" id=\"1_diffuse\"]\n[ext_resource type=\"Texture2D\" path=\"{}\" id=\"2_normal\"]\n\n[resource]\ndiffuse_texture = ExtResource(\"1_diffuse\")\nnormal_texture = ExtResource(\"2_normal\")\n",
        q(diffuse),
        q(normal)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_godot_resource() {
        assert_eq!(normal_name("heroe.png"), "heroe_n.png");
        assert_eq!(normal_name("a.b.png"), "a.b_n.png");
        assert_eq!(normal_name("heroe"), "heroe_n");
        let t = canvas_texture("res://h.png", "res://h_n.png");
        assert!(t.contains("type=\"CanvasTexture\"") && t.contains("normal_texture = ExtResource(\"2_normal\")"));
    }
}
