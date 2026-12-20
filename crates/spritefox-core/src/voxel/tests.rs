use super::*;
use crate::document::Background;
use crate::model::{ColorMode, Image};
use crate::Document;

const RED: Rgba = [200, 30, 30, 255];
const BLUE: Rgba = [30, 30, 200, 255];

fn filled(w: usize, h: usize, c: Rgba) -> View {
    View { w, h, px: vec![c; w * h] }
}

fn disc(n: usize) -> View {
    let mut v = View::new(n, n);
    let r = n as f64 / 2.0;
    for y in 0..n {
        for x in 0..n {
            if (x as f64 + 0.5 - r).powi(2) + (y as f64 + 0.5 - r).powi(2) <= r * r {
                v.px[y * n + x] = RED;
            }
        }
    }
    v
}

fn flat(c: &Carved, size: usize, cam: Camera) -> Image {
    render(c, &RenderOpts::new(size, size, cam))
}

#[test]
fn a1_a_rectangle_gives_a_box_and_a_circle_a_sphere() {
    let mut m = Model::new(filled(8, 6, RED)).unwrap();
    assert_eq!(m.carve().count(), 8 * 6 * 8);
    m.set_depth(5).unwrap();
    assert_eq!(m.carve().count(), 8 * 6 * 5);

    let mut m = Model::new(disc(16)).unwrap();
    m.thickness = Thickness::Round;
    let n = m.carve().count() as f64;
    let sphere = 4.0 / 3.0 * std::f64::consts::PI * 8.0f64.powi(3);
    assert!((n - sphere).abs() / sphere <= 0.05, "{n} celdas frente a {sphere:.0}");
    // Recto el mismo círculo es un cilindro, y Auto lo reconoce como redondo.
    m.thickness = Thickness::Straight;
    assert!(m.carve().count() as f64 > sphere * 1.3);
    m.thickness = Thickness::Auto;
    assert_eq!(m.carve().count() as f64, n);
    m.set_view(Face::Front, Some(filled(16, 16, RED))).unwrap();
    assert_eq!(m.carve().count(), 16 * 16 * 16, "un cuadrado no es una elipse");
}

#[test]
fn filling_a_side_from_the_automatic_shape_keeps_the_block() {
    let mut m = Model::new(disc(12)).unwrap();
    m.thickness = Thickness::Round;
    let before = m.carve();
    for f in [Face::Left, Face::Top, Face::Back] {
        let v = m.auto_view(f);
        m.set_view(f, Some(v)).unwrap();
    }
    let after = m.carve();
    assert_eq!(before.count(), after.count());
    assert!(before.count() > 0);
}

#[test]
fn max_depth_centers_the_automatic_thickness() {
    let mut m = Model::new(filled(6, 4, RED)).unwrap();
    m.set_max_depth(2);
    let c = m.carve();
    assert_eq!(c.count(), 6 * 4 * 2);
    assert!(c.is_solid_at(0, 0, 2) && c.is_solid_at(0, 0, 3) && !c.is_solid_at(0, 0, 1) && !c.is_solid_at(0, 0, 4));
}

#[test]
fn a2_a_hole_in_the_top_view_shows_from_above_and_below() {
    let mut m = Model::new(filled(8, 8, RED)).unwrap();
    let mut top = filled(8, 8, RED);
    for (x, z) in [(3, 3), (4, 3), (3, 4), (4, 4)] {
        top.px[z * 8 + x] = [0; 4];
    }
    m.set_view(Face::Top, Some(top)).unwrap();
    let c = m.carve();
    assert_eq!(c.count(), 8 * 8 * 8 - 4 * 8);
    for pitch in [90.0, -90.0] {
        let img = flat(&c, 8, Camera { yaw: 0.0, pitch, roll: 0.0, scale: 1.0 });
        let a = |x: usize, y: usize| img.data[(y * 8 + x) * 4 + 3];
        // Visto desde arriba o abajo el hueco deja pasar la luz; alrededor, no.
        let holes = (0..8).flat_map(|y| (0..8).map(move |x| (x, y))).filter(|&(x, y)| a(x, y) == 0).count();
        assert_eq!(holes, 4, "pitch {pitch}");
    }
    // De frente, nada se nota: el hueco es un túnel vertical entre arriba y abajo.
    assert!(flat(&c, 8, Camera::FRONT).data.chunks(4).all(|p| p[3] == 255));
}

#[test]
fn a3_painting_one_side_only_changes_that_side() {
    let mut m = Model::new(filled(6, 6, RED)).unwrap();
    m.set_view(Face::Left, Some(filled(6, 6, RED))).unwrap();
    m.set_view(Face::Right, Some(filled(6, 6, RED))).unwrap();
    let before = m.carve();
    let mut left = filled(6, 6, RED);
    left.px[2 * 6 + 3] = BLUE;
    m.set_view(Face::Left, Some(left)).unwrap();
    let after = m.carve();
    assert_eq!(before.count(), after.count());
    let mut changed = vec![];
    for z in 0..6 {
        for y in 0..6 {
            for x in 0..6 {
                for f in Face::ALL {
                    let n = f.normal();
                    if after.solid(x as i64 + n[0] as i64, y as i64 + n[1] as i64, z as i64 + n[2] as i64) {
                        continue; // Una cara tapada no se ve.
                    }
                    if before.face_color(x, y, z, f) != after.face_color(x, y, z, f) {
                        changed.push((x, y, z, f));
                    }
                }
            }
        }
    }
    // La celda azul está en la columna 3 (z = 6 − 1 − 3 = 2) y fila 2 de la izquierda.
    assert_eq!(changed, [(0, 2, 2, Face::Left)]);
}

#[test]
fn faces_without_a_view_borrow_from_the_opposite_one_then_the_front() {
    let mut m = Model::new(filled(4, 4, RED)).unwrap();
    let mut right = filled(4, 4, RED);
    right.px.iter_mut().for_each(|p| *p = BLUE);
    m.set_view(Face::Right, Some(right)).unwrap();
    let c = m.carve();
    assert_eq!(c.face_color(0, 0, 0, Face::Left), BLUE, "la opuesta");
    assert_eq!(c.face_color(0, 0, 0, Face::Top), RED, "el frente");
    // Con frente y atrás, cada uno cubre su mitad de la profundidad (la primera, la mayor).
    let mut m = Model::new(filled(5, 2, RED)).unwrap();
    m.set_view(Face::Back, Some(filled(5, 2, BLUE))).unwrap();
    let c = m.carve();
    assert_eq!([0, 1, 2, 3, 4].map(|z| c.face_color(0, 0, z, Face::Left)), [RED, RED, RED, BLUE, BLUE]);
}

#[test]
fn views_are_oriented_back_mirrored_sides_depth_by_height_top_front_down() {
    let mut m = Model::new(filled(3, 3, RED)).unwrap();
    // Atrás: solo la columna izquierda del dibujo. Se ve en x = 2, porque es un espejo.
    let mut back = View::new(3, 3);
    (0..3).for_each(|y| back.px[y * 3] = RED);
    m.set_view(Face::Back, Some(back)).unwrap();
    let c = m.carve();
    assert!((0..3).all(|y| c.is_solid_at(2, y, 0)) && !c.is_solid_at(0, 0, 0));
    // Izquierda con solo el borde derecho (frente) → z = 0.
    let mut m = Model::new(filled(3, 3, RED)).unwrap();
    let mut left = View::new(3, 3);
    (0..3).for_each(|y| left.px[y * 3 + 2] = RED);
    m.set_view(Face::Left, Some(left)).unwrap();
    assert!(m.carve().is_solid_at(1, 1, 0) && !m.carve().is_solid_at(1, 1, 1));
    // Derecha: el frente en el borde izquierdo.
    let mut m = Model::new(filled(3, 3, RED)).unwrap();
    let mut right = View::new(3, 3);
    (0..3).for_each(|y| right.px[y * 3] = RED);
    m.set_view(Face::Right, Some(right)).unwrap();
    assert!(m.carve().is_solid_at(1, 1, 0) && !m.carve().is_solid_at(1, 1, 1));
    // Arriba: el frente abajo (fila 2). Abajo: el frente arriba (fila 0).
    let mut m = Model::new(filled(3, 3, RED)).unwrap();
    let mut top = View::new(3, 3);
    (0..3).for_each(|x| top.px[2 * 3 + x] = RED);
    m.set_view(Face::Top, Some(top)).unwrap();
    assert!(m.carve().is_solid_at(1, 1, 0) && !m.carve().is_solid_at(1, 1, 1));
    let mut bottom = View::new(3, 3);
    (0..3).for_each(|x| bottom.px[x] = RED);
    m.set_view(Face::Top, None).unwrap();
    m.set_view(Face::Bottom, Some(bottom)).unwrap();
    assert!(m.carve().is_solid_at(1, 1, 0) && !m.carve().is_solid_at(1, 1, 1));
    // Un tamaño que no toca se rechaza.
    assert!(m.set_view(Face::Left, Some(filled(2, 3, RED))).is_err());
}

#[test]
fn a4_the_front_render_without_light_is_the_front_drawing() {
    let mut front = View::new(7, 5);
    for (i, p) in front.px.iter_mut().enumerate() {
        if i % 4 != 0 {
            *p = [(i * 7) as u8, (i * 13) as u8, (i * 29) as u8, 255];
        }
    }
    let mut m = Model::new(front.clone()).unwrap();
    m.thickness = Thickness::Round;
    let img = render(&m.carve(), &RenderOpts::new(7, 5, Camera::FRONT));
    assert_eq!(img.data, front.to_rgba());
}

#[test]
fn a5_same_model_and_camera_same_bytes() {
    let mut m = Model::new(disc(20)).unwrap();
    m.thickness = Thickness::Round;
    m.add_shape(ShapeInst::dragged(ShapeKind::Torus, (2, 2), (10, 10), 20, BLUE, false));
    let o = RenderOpts {
        light: Some(Sunlight { steps: 4, dither: true, ..Default::default() }),
        outline: Outline::Darker(0.5),
        ..RenderOpts::new(40, 40, Camera { yaw: 33.0, pitch: 21.0, roll: 7.0, scale: 1.4 })
    };
    let a = render(&m.carve(), &o);
    let b = render(&m.carve(), &o);
    assert_eq!(a.data, b.data);
    assert!(a.data.chunks(4).any(|p| p[3] > 0));
}

#[test]
fn light_changes_with_the_face_and_turning_shows_the_side() {
    let m = Model::new(filled(6, 6, RED)).unwrap();
    let c = m.carve();
    let lit = RenderOpts { light: Some(Sunlight::default()), ..RenderOpts::new(24, 24, Camera { yaw: 35.0, pitch: 25.0, roll: 0.0, scale: 24.0 / 11.0 }) };
    let img = render(&c, &lit);
    let mut colors: Vec<[u8; 4]> = img.data.chunks(4).filter(|p| p[3] > 0).map(|p| [p[0], p[1], p[2], p[3]]).collect();
    colors.sort();
    colors.dedup();
    assert_eq!(colors.len(), 3, "tres caras a la vista, tres tonos");
    // Con escalones el mismo modelo tiene pocos tonos; sin luz, uno.
    let flat_img = render(&c, &RenderOpts::new(24, 24, lit.camera));
    assert!(flat_img.data.chunks(4).filter(|p| p[3] > 0).all(|p| p[..4] == RED));
}

#[test]
fn shapes_add_and_erase_cells() {
    let mut m = Model::new(filled(8, 8, RED)).unwrap();
    m.set_max_depth(1);
    let base = m.carve().count();
    m.add_shape(ShapeInst { kind: ShapeKind::Box, x: 2, y: 2, z: 0, sx: 2, sy: 2, sz: 2, color: BLUE, erase: false });
    // El bloque de 1 de fondo está en z = 3; la caja ocupa z = 0 y 1: no se solapan.
    assert_eq!(m.carve().count(), base + 4 * 2);
    let mut m = Model::new(filled(8, 8, RED)).unwrap();
    m.add_shape(ShapeInst { kind: ShapeKind::Cylinder, x: 2, y: 0, z: 2, sx: 4, sy: 8, sz: 4, color: BLUE, erase: true });
    let c = m.carve();
    assert!(c.count() < 8 * 8 * 8 && !c.is_solid_at(4, 4, 4) && c.is_solid_at(0, 0, 0));
    // Cada forma tiene celdas y todas caben en su caja.
    for k in [ShapeKind::Box, ShapeKind::Sphere, ShapeKind::Cylinder, ShapeKind::Cone, ShapeKind::Pyramid, ShapeKind::Capsule, ShapeKind::Torus] {
        let s = ShapeInst { kind: k, x: 0, y: 0, z: 0, sx: 10, sy: 10, sz: 10, color: BLUE, erase: false };
        let n = (0..10).flat_map(|z| (0..10).flat_map(move |y| (0..10).map(move |x| (x, y, z)))).filter(|&(x, y, z)| s.contains(x, y, z)).count();
        assert!(n > 20 && n <= 1000, "{k:?}: {n}");
        assert_eq!(ShapeKind::from_name(k.name()), Some(k));
    }
}

#[test]
fn a_straight_line_lights_its_staircase_as_one_slope() {
    // Un triángulo en la vista izquierda: la diagonal es una escalera.
    let mut left = View::new(6, 6);
    for y in 0..6 {
        for x in (5 - y)..6 {
            left.px[y * 6 + x] = RED;
        }
    }
    let mut m = Model::new(filled(6, 6, RED)).unwrap();
    m.set_view(Face::Left, Some(left)).unwrap();
    let stairs = m.carve();
    // En el escalón, la cara de arriba mira recta hacia arriba…
    assert_eq!(stairs.normal(0, 3, 3, Face::Top), Face::Top.normal());
    m.add_line(Face::Left, (0, 5), (5, 0)).unwrap();
    let smooth = m.carve();
    let n = smooth.normal(0, 3, 3, Face::Top);
    // …y con la línea, mira en diagonal, igual que la de las demás celdas de la escalera.
    assert!(n[1] < -0.6 && n[2] > 0.6, "{n:?}");
    assert_eq!(n, smooth.normal(0, 2, 2, Face::Top));
    assert_eq!(n, smooth.normal(0, 2, 2, Face::Back));
    // Quitar la vista quita sus líneas.
    m.set_view(Face::Left, None).unwrap();
    assert!(m.lines.is_empty());
}

#[test]
fn outline_and_color_reduction() {
    let m = Model::new(filled(4, 4, RED)).unwrap();
    let c = m.carve();
    let o = RenderOpts { outline: Outline::Color([0, 0, 0, 255]), ..RenderOpts::new(6, 6, Camera { scale: 1.0, ..Camera::FRONT }) };
    let img = render(&c, &o);
    let at = |x: usize, y: usize| &img.data[(y * 6 + x) * 4..(y * 6 + x) * 4 + 4];
    assert_eq!(at(0, 0), [0, 0, 0, 0], "las esquinas no tocan el borde de lado");
    assert_eq!(at(0, 1), [0, 0, 0, 255]);
    assert_eq!(at(1, 1), RED);
    let mut img = Image::new(2, 1);
    img.data = vec![250, 0, 0, 255, 10, 10, 10, 0];
    reduce_to_palette(&mut img, &[[255, 0, 0, 255], [0, 0, 255, 255]]);
    assert_eq!(&img.data[..4], [255, 0, 0, 255]);
    assert_eq!(&img.data[4..], [10, 10, 10, 0], "lo transparente no cambia");
    let mut img = Image::new(4, 1);
    img.data = vec![255, 0, 0, 255, 250, 5, 0, 255, 0, 0, 255, 255, 0, 5, 250, 255];
    assert_eq!(reduce_colors(&mut img, 2).len(), 2);
}

#[test]
fn a6_turns_are_one_undo_step_and_frame_zero_is_the_view() {
    let mut m = Model::new(disc(12)).unwrap();
    m.thickness = Thickness::Round;
    let c = m.carve();
    let cam = Camera { yaw: 20.0, pitch: 15.0, roll: 0.0, scale: fit_scale(c.dims(), 16) };
    let o = RenderOpts { light: Some(Sunlight::default()), ..RenderOpts::new(16, 16, cam) };
    let turns = render_turns(&c, &o, 8);
    assert_eq!(turns.len(), 8);
    assert_eq!(turns[0].data, render(&c, &o).data);
    assert_ne!(turns[0].data, turns[2].data);
    let mut d = Document::new(16, 16, ColorMode::Rgba, Background::Transparent, 1, 1).unwrap();
    let layer = d.sprite.s.layers[0].id;
    let before = d.meta().undo_label;
    let first = d.add_turns(layer, "Giro", turns.clone()).unwrap();
    assert_eq!((first, d.sprite.s.frames.len()), (1, 9));
    assert_eq!(d.sprite.s.tags.len(), 1);
    assert_eq!((d.sprite.s.tags[0].from, d.sprite.s.tags[0].to), (1, 8));
    assert_eq!(d.pick(1, 8, 8), [turns[0].data[(8 * 16 + 8) * 4], turns[0].data[(8 * 16 + 8) * 4 + 1], turns[0].data[(8 * 16 + 8) * 4 + 2], 255]);
    d.undo();
    assert_eq!((d.sprite.s.frames.len(), d.sprite.s.tags.len(), d.meta().undo_label), (1, 0, before));
    d.redo();
    assert_eq!(d.sprite.s.frames.len(), 9);
    // Una capa nueva con el render, también en un paso.
    let l = d.add_render_layer(layer, 0, "Modelo 3D", turns[0].clone()).unwrap();
    d.undo();
    assert!(!d.sprite.s.layers.iter().any(|x| x.id == l));
}

#[test]
fn a7_save_open_keeps_the_model_and_the_glb_is_valid() {
    let mut m = Model::new(disc(10)).unwrap();
    m.thickness = Thickness::Round;
    m.set_depth(7).unwrap();
    m.set_max_depth(5);
    let mut left = filled(7, 10, RED);
    left.px[3] = [0; 4];
    m.set_view(Face::Left, Some(left)).unwrap();
    m.add_line(Face::Left, (0, 0), (6, 9)).unwrap();
    m.add_shape(ShapeInst::dragged(ShapeKind::Capsule, (1, 1), (4, 6), 7, BLUE, false));
    let bytes = save_3d(&m).unwrap();
    assert_eq!(open_3d(&bytes).unwrap(), m);
    assert!(open_3d(b"no soy un zip").is_err());

    let c = m.carve();
    let glb = to_glb(&c).unwrap();
    assert_eq!(&glb[..4], b"glTF");
    let u32_at = |i: usize| u32::from_le_bytes(glb[i..i + 4].try_into().unwrap()) as usize;
    assert_eq!((u32_at(4), u32_at(8)), (2, glb.len()));
    let json_len = u32_at(12);
    assert_eq!(u32_at(16), 0x4E4F534A);
    assert_eq!(json_len % 4, 0);
    let json: serde_json::Value = serde_json::from_slice(&glb[20..20 + json_len]).unwrap();
    let bin_at = 20 + json_len;
    assert_eq!(u32_at(bin_at + 4), 0x004E4942);
    let bin_len = u32_at(bin_at);
    assert_eq!(bin_at + 8 + bin_len, glb.len());
    assert_eq!(json["buffers"][0]["byteLength"].as_u64().unwrap() as usize, bin_len);
    let bin = &glb[bin_at + 8..];
    let acc = |i: usize| (json["accessors"][i]["count"].as_u64().unwrap() as usize, json["bufferViews"][i]["byteOffset"].as_u64().unwrap() as usize, json["bufferViews"][i]["byteLength"].as_u64().unwrap() as usize);
    let (nv, _, pos_bytes) = acc(0);
    let (ni, ioff, ilen) = acc(3);
    assert_eq!((pos_bytes, ilen), (nv * 12, ni * 4));
    assert_eq!(ni % 6, 0);
    assert!(ioff + ilen <= bin_len);
    let idx: Vec<usize> = (0..ni).map(|i| u32::from_le_bytes(bin[ioff + i * 4..ioff + i * 4 + 4].try_into().unwrap()) as usize).collect();
    assert!(idx.iter().all(|&i| i < nv));
    // Cada triángulo mira hacia fuera: su normal geométrica coincide con la de la cara (que va en NORMAL).
    let pos = |i: usize| -> [f32; 3] { std::array::from_fn(|k| f32::from_le_bytes(bin[i * 12 + k * 4..i * 12 + k * 4 + 4].try_into().unwrap())) };
    let nor_off = nv * 12;
    let nor = |i: usize| -> [f32; 3] { std::array::from_fn(|k| f32::from_le_bytes(bin[nor_off + i * 12 + k * 4..nor_off + i * 12 + k * 4 + 4].try_into().unwrap())) };
    for t in idx.chunks(3) {
        let (a, b, c3) = (pos(t[0]), pos(t[1]), pos(t[2]));
        let (u, v) = ([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c3[0] - a[0], c3[1] - a[1], c3[2] - a[2]]);
        let g = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        let n = nor(t[0]);
        assert!(g[0] * n[0] + g[1] * n[1] + g[2] * n[2] > 0.0);
    }
    // Un modelo vacío no se exporta.
    let mut e = Model::new(filled(2, 2, RED)).unwrap();
    e.add_shape(ShapeInst { kind: ShapeKind::Box, x: 0, y: 0, z: 0, sx: 2, sy: 2, sz: 2, color: RED, erase: true });
    assert!(to_glb(&e.carve()).is_err());
}

#[test]
fn model_limits_and_cropping() {
    assert!(Model::new(View::new(129, 4)).is_err());
    assert!(Model::new(View::new(0, 4)).is_err());
    let mut m = Model::new(filled(4, 4, RED)).unwrap();
    assert!(m.set_depth(0).is_err() && m.set_depth(129).is_err());
    assert!(m.set_view(Face::Front, None).is_err());
    // Recortar al contenido: 5×4 con un cuadro de 2×2 en (1, 2).
    let mut data = vec![0u8; 5 * 4 * 4];
    for (x, y) in [(1, 2), (2, 2), (1, 3), (2, 3)] {
        data[(y * 5 + x) * 4..(y * 5 + x) * 4 + 4].copy_from_slice(&RED);
    }
    let (v, x0, y0) = View::crop_content(&data, 5, 4, 128).unwrap();
    assert_eq!((v.w, v.h, x0, y0), (2, 2, 1, 2));
    assert!(View::crop_content(&[0; 16], 2, 2, 128).is_none());
    // Más grande que 128: se reduce para que quepa.
    let big = vec![255u8; 200 * 10 * 4];
    let (v, ..) = View::crop_content(&big, 200, 10, 128).unwrap();
    assert!(v.w <= 128 && v.h >= 1);
    // Cambiar la profundidad conserva lo dibujado a partir del frente.
    let mut m = Model::new(filled(3, 3, RED)).unwrap();
    let mut left = filled(3, 3, RED);
    left.px[0] = [0; 4]; // z = 2, la más lejana
    m.set_view(Face::Left, Some(left)).unwrap();
    m.set_depth(5).unwrap();
    let l = m.view(Face::Left).unwrap();
    assert_eq!((l.w, l.get(4, 1)[3], l.get(2, 0)[3], l.get(2, 1)[3]), (5, 255, 0, 255));
}

#[test]
fn a8_big_models_are_fast_in_release() {
    let mut m = Model::new(disc(128)).unwrap();
    m.thickness = Thickness::Round;
    let t = std::time::Instant::now();
    let c = m.carve();
    let img = render(&c, &RenderOpts { light: Some(Sunlight::default()), ..RenderOpts::new(128, 128, Camera { yaw: 30.0, pitch: 20.0, roll: 0.0, scale: fit_scale(c.dims(), 128) }) });
    let ms = t.elapsed().as_millis();
    assert!(img.data.chunks(4).any(|p| p[3] > 0));
    // En depuración no se mide: el límite es del binario optimizado.
    if !cfg!(debug_assertions) {
        assert!(ms < 120, "{ms} ms");
    }
    let m = Model::new(filled(32, 32, RED)).unwrap();
    let t = std::time::Instant::now();
    let c = m.carve();
    render(&c, &RenderOpts::new(32, 32, Camera { yaw: 30.0, pitch: 20.0, roll: 0.0, scale: fit_scale(c.dims(), 32) }));
    if !cfg!(debug_assertions) {
        assert!(t.elapsed().as_millis() < 16);
    }
}
