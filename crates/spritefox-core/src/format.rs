//! Formato de proyecto `.spritefox`: un ZIP con `manifest.json` (esquema en
//! docs/project-format.schema.json) y una PNG por imagen en `images/`.
//! También abre PNG sueltos.

use crate::model::*;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::io::{Cursor, Read, Write};

/// La 2 añade las capas de referencia, la 3, los tilesets y las capas de
/// tiles, la 4, los mapas de normales y la 5, los movimientos con curvas. Un proyecto que no los usa se sigue guardando con la versión de
/// antes, para que lo abran las versiones anteriores.
pub const FORMAT_VERSION: u32 = 6;

#[derive(Serialize, Deserialize)]
struct Manifest {
    format_version: u32,
    app: AppInfo,
    sprite: SpriteJson,
    palette: Vec<PaletteJson>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    palette_groups: Vec<PaletteGroupJson>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    palettes: Vec<ExtraPaletteJson>,
    #[serde(default, skip_serializing_if = "is_zero")]
    palette_at: usize,
    layers: Vec<LayerJson>,
    frames: Vec<FrameJson>,
    cels: Vec<CelJson>,
    images: Vec<ImageJson>,
    tags: Vec<TagJson>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    tilesets: Vec<TilesetJson>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    motions: Vec<crate::motion::Motion>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    rig: Option<RigJson>,
}

/// El esqueleto (ver `rig`): las capas van por uuid.
#[derive(Serialize, Deserialize)]
struct RigJson {
    rest_frame: u32,
    method: crate::rotate_hq::Method,
    bones: Vec<BoneJson>,
    #[serde(default)]
    keys: Vec<KeyJson>,
    #[serde(default)]
    stamps: Vec<StampJson>,
}

#[derive(Serialize, Deserialize)]
struct BoneJson {
    id: u32,
    layer: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    parent: Option<u32>,
    joint: (i32, i32),
}

#[derive(Serialize, Deserialize)]
struct KeyJson {
    frame: u32,
    bone: u32,
    angle: f64,
    #[serde(default)]
    dx: i32,
    #[serde(default)]
    dy: i32,
    #[serde(default)]
    ease: crate::rig::Ease,
}

#[derive(Serialize, Deserialize)]
struct StampJson {
    layer: String,
    frame: u32,
    /// En texto: un u64 no cabe entero en un número de JSON.
    hash: String,
}

fn rig_json(r: &crate::rig::Rig, layer_uuid: &HashMap<LayerId, &str>) -> RigJson {
    RigJson {
        rest_frame: r.rest_frame,
        method: r.method,
        bones: r
            .bones
            .iter()
            .filter_map(|b| Some(BoneJson { id: b.id, layer: layer_uuid.get(&b.layer)?.to_string(), parent: b.parent, joint: b.joint }))
            .collect(),
        keys: r.keys.iter().map(|k| KeyJson { frame: k.frame, bone: k.bone, angle: k.angle, dx: k.dx, dy: k.dy, ease: k.ease }).collect(),
        stamps: r
            .stamps
            .iter()
            .filter_map(|s| Some(StampJson { layer: layer_uuid.get(&s.layer)?.to_string(), frame: s.frame, hash: format!("{:016x}", s.hash) }))
            .collect(),
    }
}

/// Lo que se pueda salvar de un esqueleto leído: sin capas que no existen,
/// padres válidos y sin ciclos, claves de piezas que existen.
fn rig_from_json(j: &RigJson, layer_id: &HashMap<String, LayerId>, frames: u32) -> Option<crate::rig::Rig> {
    use crate::rig::{Bone, PoseKey, Rig, Stamp};
    let mut bones: Vec<Bone> = Vec::new();
    for b in &j.bones {
        let Some(&layer) = layer_id.get(&b.layer) else { continue };
        if bones.iter().any(|o| o.id == b.id || o.layer == layer) {
            continue;
        }
        bones.push(Bone { id: b.id, layer, parent: b.parent, joint: b.joint });
    }
    if bones.is_empty() {
        return None;
    }
    let ids: Vec<u32> = bones.iter().map(|b| b.id).collect();
    for i in 0..bones.len() {
        if bones[i].parent.is_some_and(|p| !ids.contains(&p) || p == bones[i].id) {
            bones[i].parent = None;
        }
    }
    // Un ciclo se rompe en el primer hueso que se repite al subir.
    for i in 0..bones.len() {
        let mut seen = vec![bones[i].id];
        let mut at = bones[i].parent;
        while let Some(p) = at {
            if seen.contains(&p) {
                let last = *seen.last().unwrap_or(&p);
                if let Some(b) = bones.iter_mut().find(|b| b.id == last) {
                    b.parent = None;
                }
                break;
            }
            seen.push(p);
            at = bones.iter().find(|b| b.id == p).and_then(|b| b.parent);
        }
    }
    let rest_frame = if j.rest_frame < frames { j.rest_frame } else { 0 };
    let keys = j
        .keys
        .iter()
        .filter(|k| ids.contains(&k.bone) && k.frame < frames && k.frame != rest_frame && k.angle.is_finite())
        .map(|k| PoseKey { frame: k.frame, bone: k.bone, angle: k.angle, dx: k.dx, dy: k.dy, ease: k.ease })
        .collect();
    let stamps = j
        .stamps
        .iter()
        .filter_map(|s| Some(Stamp { layer: *layer_id.get(&s.layer)?, frame: s.frame, hash: u64::from_str_radix(&s.hash, 16).ok()? }))
        .collect();
    Some(Rig { rest_frame, method: j.method, bones, keys, stamps })
}

/// Las imágenes de los tiles van en `images/` y en la lista `images`.
#[derive(Serialize, Deserialize)]
struct TilesetJson {
    id: String,
    name: String,
    tile_width: u32,
    tile_height: u32,
    #[serde(default = "one_i32")]
    base_index: i32,
    /// Las imágenes de los tiles, en orden; la primera es el tile vacío.
    tiles: Vec<String>,
}

fn one_i32() -> i32 {
    1
}

/// La cuadrícula de un cel de una capa de tiles: índice y volteos de cada
/// celda, por filas (ver docs/tilemaps.md).
#[derive(Serialize, Deserialize)]
struct TileGridJson {
    cols: u32,
    rows: u32,
    cells: Vec<u32>,
}

#[derive(Serialize, Deserialize)]
struct PaletteGroupJson {
    name: String,
    start: usize,
}

#[derive(Serialize, Deserialize)]
struct ExtraPaletteJson {
    name: String,
    #[serde(default)]
    colors: Vec<String>,
}

fn is_zero(n: &usize) -> bool {
    *n == 0
}

#[derive(Serialize, Deserialize)]
struct AppInfo {
    name: String,
    version: String,
}

#[derive(Serialize, Deserialize)]
struct SpriteJson {
    id: String,
    width: u32,
    height: u32,
    color_mode: ColorMode,
    #[serde(default = "one")]
    subdivision: u8,
    #[serde(default = "square", skip_serializing_if = "is_square")]
    pixel_ratio: (u8, u8),
    #[serde(default)]
    grid: Option<GridJson>,
}

fn square() -> (u8, u8) {
    (1, 1)
}
fn is_square(r: &(u8, u8)) -> bool {
    *r == (1, 1)
}
fn one() -> u8 {
    1
}
fn full() -> u8 {
    255
}
fn yes() -> bool {
    true
}
fn hundred() -> u16 {
    100
}

#[derive(Serialize, Deserialize)]
struct GridJson {
    #[serde(default)]
    x: i32,
    #[serde(default)]
    y: i32,
    width: u32,
    height: u32,
}

#[derive(Serialize, Deserialize)]
struct PaletteJson {
    rgba: String,
}

#[derive(Serialize, Deserialize)]
struct LayerJson {
    id: String,
    #[serde(default)]
    parent: Option<String>,
    order: u32,
    kind: LayerKind,
    name: String,
    #[serde(default = "yes")]
    visible: bool,
    #[serde(default)]
    locked: bool,
    #[serde(default)]
    is_background: bool,
    #[serde(default)]
    continuous: bool,
    #[serde(default)]
    collapsed: bool,
    #[serde(default = "full")]
    opacity: u8,
    #[serde(default, skip_serializing_if = "is_false")]
    clip: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    onion_ignore: bool,
    #[serde(default, skip_serializing_if = "is_normal")]
    blend: BlendMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    reference: Option<ReferenceJson>,
    /// El tileset de una capa de tiles.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    tileset: Option<String>,
    /// De qué capa es este mapa de normales.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    normal_of: Option<String>,
}

/// La imagen está en `images/`, pero no en la lista `images`: no es del dibujo.
#[derive(Serialize, Deserialize)]
struct ReferenceJson {
    image: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    #[serde(default, skip_serializing_if = "is_false")]
    flip: bool,
    #[serde(default)]
    turn: u8,
}

fn is_normal(b: &BlendMode) -> bool {
    *b == BlendMode::Normal
}

fn is_false(v: &bool) -> bool {
    !*v
}

#[derive(Serialize, Deserialize)]
struct FrameJson {
    #[serde(default = "hundred")]
    duration_ms: u16,
}

#[derive(Serialize, Deserialize)]
struct CelJson {
    layer: String,
    frame: u32,
    image: String,
    x: i32,
    y: i32,
    #[serde(default = "full")]
    opacity: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    tiles: Option<TileGridJson>,
}

#[derive(Serialize, Deserialize)]
struct ImageJson {
    id: String,
    width: u32,
    height: u32,
    format: String,
}

#[derive(Serialize, Deserialize)]
struct TagJson {
    id: String,
    name: String,
    from: u32,
    to: u32,
    #[serde(default = "fwd")]
    direction: Direction,
    #[serde(default)]
    repeat: u16,
    #[serde(default)]
    color: Option<String>,
}

fn fwd() -> Direction {
    Direction::Forward
}

#[derive(Debug)]
pub struct FormatError(pub String);

impl std::fmt::Display for FormatError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

fn err<E: std::fmt::Display>(what: &str) -> impl Fn(E) -> FormatError + '_ {
    move |e| FormatError(format!("{what}: {e}"))
}

pub fn encode_png(data: &[u8], w: u32, h: u32) -> Result<Vec<u8>, FormatError> {
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, w, h);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        enc.set_compression(png::Compression::Default);
        let mut wr = enc.write_header().map_err(err("No se pudo escribir la PNG"))?;
        wr.write_image_data(data).map_err(err("No se pudo escribir la PNG"))?;
    }
    Ok(out)
}

/// Lee una PNG y la devuelve en RGBA de 8 bits con alfa directa.
pub fn decode_png(bytes: &[u8]) -> Result<Image, FormatError> {
    let mut dec = png::Decoder::new(Cursor::new(bytes));
    dec.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = dec.read_info().map_err(err("No es una PNG válida"))?;
    let mut buf = vec![0; reader.output_buffer_size()];
    let info = reader.next_frame(&mut buf).map_err(err("La PNG está dañada"))?;
    let (w, h) = (info.width, info.height);
    let src = &buf[..info.buffer_size()];
    let data = match info.color_type {
        png::ColorType::Rgba => src.to_vec(),
        png::ColorType::Rgb => src.chunks_exact(3).flat_map(|p| [p[0], p[1], p[2], 255]).collect(),
        png::ColorType::GrayscaleAlpha => src.chunks_exact(2).flat_map(|p| [p[0], p[0], p[0], p[1]]).collect(),
        png::ColorType::Grayscale => src.iter().flat_map(|&g| [g, g, g, 255]).collect(),
        png::ColorType::Indexed => return Err(FormatError("PNG indexada sin expandir".into())),
    };
    Ok(Image { width: w, height: h, data })
}

/// Guarda el sprite como `.spritefox`. Solo guarda las imágenes que usa algún cel.
pub fn save(sp: &Sprite, ids: &mut Ids, app_version: &str) -> Result<Vec<u8>, FormatError> {
    let used: HashSet<ImageId> = sp.s.cels.values().map(|c| c.image).chain(crate::tilemap::tile_images(&sp.s)).collect();
    let mut image_uuid: HashMap<ImageId, String> = HashMap::new();
    let mut used_sorted: Vec<ImageId> = used.into_iter().collect();
    used_sorted.sort();
    for id in &used_sorted {
        image_uuid.insert(*id, ids.uuid());
    }
    let layer_uuid: HashMap<LayerId, &str> = sp.s.layers.iter().map(|l| (l.id, l.uuid.as_str())).collect();

    // order = posición entre hermanas
    let mut order_of: HashMap<LayerId, u32> = HashMap::new();
    let mut counters: HashMap<Option<LayerId>, u32> = HashMap::new();
    for l in &sp.s.layers {
        let c = counters.entry(l.parent).or_insert(0);
        order_of.insert(l.id, *c);
        *c += 1;
    }

    // Dos capas con la misma imagen la comparten.
    let mut guides: HashMap<&str, (String, &crate::reference::Reference)> = HashMap::new();
    for r in sp.s.layers.iter().filter_map(|l| l.reference.as_ref()) {
        guides.entry(&r.key).or_insert_with(|| (ids.uuid(), r));
    }

    let mut cels: Vec<CelJson> = sp
        .s
        .cels
        .iter()
        .map(|(&(l, f), c)| CelJson {
            layer: layer_uuid[&l].to_string(),
            frame: f,
            image: image_uuid[&c.image].clone(),
            x: c.x,
            y: c.y,
            opacity: c.opacity,
            tiles: sp
                .layer(l)
                .filter(|l| l.kind == LayerKind::Tilemap)
                .and_then(|_| sp.s.grids.get(&c.image))
                .map(|g| TileGridJson { cols: g.cols, rows: g.rows, cells: g.cells.clone() }),
        })
        .collect();
    let tileset_uuid: HashMap<TilesetId, &str> = sp.s.tilesets.iter().map(|t| (t.id, t.uuid.as_str())).collect();
    cels.sort_by(|a, b| (a.frame, &a.layer).cmp(&(b.frame, &b.layer)));

    let manifest = Manifest {
        format_version: if sp.s.rig.is_some() {
            FORMAT_VERSION
        } else if !sp.s.motions.is_empty() {
            5
        } else if sp.s.layers.iter().any(|l| l.normal_of.is_some()) {
            4
        } else if !sp.s.tilesets.is_empty() {
            3
        } else if !guides.is_empty() {
            2
        } else {
            1
        },
        app: AppInfo { name: "SpriteFox".into(), version: app_version.into() },
        sprite: SpriteJson {
            id: sp.uuid.clone(),
            width: sp.width,
            height: sp.height,
            color_mode: sp.color_mode,
            subdivision: sp.subdivision,
            pixel_ratio: sp.pixel_ratio,
            grid: Some(GridJson { x: 0, y: 0, width: sp.grid.0, height: sp.grid.1 }),
        },
        palette: sp.s.palette.iter().map(|&c| PaletteJson { rgba: rgba_to_hex(c) }).collect(),
        palette_groups: sp.s.palette_groups.iter().map(|g| PaletteGroupJson { name: g.name.clone(), start: g.start }).collect(),
        palettes: sp.s.palettes.iter().map(|p| ExtraPaletteJson { name: p.name.clone(), colors: p.colors.iter().map(|&c| rgba_to_hex(c)).collect() }).collect(),
        palette_at: sp.s.palette_at,
        layers: sp
            .s
            .layers
            .iter()
            .map(|l| LayerJson {
                id: l.uuid.clone(),
                parent: l.parent.map(|p| layer_uuid[&p].to_string()),
                order: order_of[&l.id],
                kind: l.kind,
                name: l.name.clone(),
                visible: l.visible,
                locked: l.locked,
                is_background: l.is_background,
                continuous: l.continuous,
                collapsed: l.collapsed,
                clip: l.clip,
                onion_ignore: l.onion_ignore,
                blend: l.blend,
                opacity: l.opacity,
                reference: l.reference.as_ref().map(|r| ReferenceJson { image: guides[r.key.as_str()].0.clone(), x: r.x, y: r.y, width: r.w, height: r.h, flip: r.flip, turn: r.turn }),
                tileset: l.tileset.and_then(|t| tileset_uuid.get(&t)).map(|u| u.to_string()),
                normal_of: l.normal_of.map(|b| layer_uuid[&b].to_string()),
            })
            .collect(),
        tilesets: sp
            .s
            .tilesets
            .iter()
            .map(|t| TilesetJson {
                id: t.uuid.clone(),
                name: t.name.clone(),
                tile_width: t.tile_w,
                tile_height: t.tile_h,
                base_index: t.base_index,
                tiles: t.tiles.iter().map(|id| image_uuid[id].clone()).collect(),
            })
            .collect(),
        motions: sp.s.motions.clone(),
        rig: sp.s.rig.as_ref().map(|r| rig_json(r, &layer_uuid)),
        frames: sp.s.frames.iter().map(|f| FrameJson { duration_ms: f.duration_ms }).collect(),
        cels,
        images: used_sorted
            .iter()
            .map(|id| {
                let img = &sp.images[id];
                ImageJson { id: image_uuid[id].clone(), width: img.width, height: img.height, format: "rgba8".into() }
            })
            .collect(),
        tags: sp
            .s
            .tags
            .iter()
            .map(|t| TagJson { id: t.uuid.clone(), name: t.name.clone(), from: t.from, to: t.to, direction: t.direction, repeat: t.repeat, color: Some(rgba_to_hex(t.color)) })
            .collect(),
    };

    let mut out = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(Cursor::new(&mut out));
        let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        // Las PNG ya van comprimidas.
        let stored = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        zip.start_file("manifest.json", opts).map_err(err("No se pudo crear el archivo"))?;
        let json = serde_json::to_vec_pretty(&manifest).map_err(err("No se pudo crear el manifiesto"))?;
        zip.write_all(&json).map_err(err("No se pudo escribir"))?;
        for id in &used_sorted {
            let img = &sp.images[id];
            zip.start_file(format!("images/{}.png", image_uuid[id]), stored).map_err(err("No se pudo crear el archivo"))?;
            zip.write_all(&encode_png(&img.data, img.width, img.height)?).map_err(err("No se pudo escribir"))?;
        }
        for (uuid, r) in guides.values() {
            zip.start_file(format!("images/{uuid}.png"), stored).map_err(err("No se pudo crear el archivo"))?;
            zip.write_all(&r.png).map_err(err("No se pudo escribir"))?;
        }
        zip.finish().map_err(err("No se pudo cerrar el archivo"))?;
    }
    Ok(out)
}

/// Abre un `.spritefox`. Comprueba las restricciones antes de devolverlo.
pub fn open(bytes: &[u8], ids: &mut Ids) -> Result<Sprite, FormatError> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| FormatError("El archivo no es un proyecto .spritefox (no es un ZIP).".into()))?;
    let mut json = Vec::new();
    zip.by_name("manifest.json")
        .map_err(|_| FormatError("Al proyecto le falta manifest.json.".into()))?
        .read_to_end(&mut json)
        .map_err(err("No se pudo leer el manifiesto"))?;
    let m: Manifest = serde_json::from_slice(&json).map_err(err("El manifiesto no es válido"))?;
    if m.format_version > FORMAT_VERSION {
        return Err(FormatError(format!(
            "Este proyecto se guardó con una versión más nueva de SpriteFox (formato {}). Actualiza la app para abrirlo.",
            m.format_version
        )));
    }

    let mut images = HashMap::new();
    let mut image_id: HashMap<String, ImageId> = HashMap::new();
    for ij in &m.images {
        let mut png = Vec::new();
        zip.by_name(&format!("images/{}.png", ij.id))
            .map_err(|_| FormatError(format!("Falta la imagen {} dentro del proyecto.", ij.id)))?
            .read_to_end(&mut png)
            .map_err(err("No se pudo leer una imagen"))?;
        let img = decode_png(&png)?;
        let id = ids.next_id();
        image_id.insert(ij.id.clone(), id);
        images.insert(id, img);
    }

    let mut guides: HashMap<String, crate::reference::Reference> = HashMap::new();
    for l in &m.layers {
        let Some(j) = l.reference.as_ref().filter(|_| l.kind == LayerKind::Reference) else { continue };
        let mut png = Vec::new();
        zip.by_name(&format!("images/{}.png", j.image))
            .map_err(|_| FormatError(format!("Falta la imagen de la capa de referencia {} dentro del proyecto.", l.name)))?
            .read_to_end(&mut png)
            .map_err(err("No se pudo leer una imagen"))?;
        let mut r = crate::reference::Reference::new(png)?;
        r.set_place([j.x, j.y, j.width, j.height]);
        (r.flip, r.turn) = (j.flip, j.turn % 4);
        guides.insert(l.id.clone(), r);
    }

    let mut tilesets = Vec::new();
    let mut tileset_id: HashMap<String, TilesetId> = HashMap::new();
    for t in &m.tilesets {
        if !crate::tilemap::sane(t.tile_width, t.tile_height) {
            return Err(FormatError(format!("El tileset {} tiene un tamaño de tile que no vale.", t.name)));
        }
        let tiles = t.tiles.iter().map(|u| image_id.get(u).copied()).collect::<Option<Vec<ImageId>>>();
        let Some(tiles) = tiles.filter(|t| !t.is_empty()) else {
            return Err(FormatError(format!("Al tileset {} le faltan imágenes.", t.name)));
        };
        let id = ids.next_id();
        tileset_id.insert(t.id.clone(), id);
        tilesets.push(Tileset { id, uuid: t.id.clone(), name: t.name.clone(), tile_w: t.tile_width, tile_h: t.tile_height, base_index: t.base_index, tiles });
    }

    // Las capas vienen con order entre hermanas; se aplanan en orden de árbol (abajo → arriba).
    let mut layer_id: HashMap<String, LayerId> = HashMap::new();
    for l in &m.layers {
        layer_id.insert(l.id.clone(), ids.next_id());
    }
    fn place(parent: Option<&str>, m: &Manifest, ids: &HashMap<String, LayerId>, tilesets: &HashMap<String, TilesetId>, out: &mut Vec<Layer>, depth: u32) {
        if depth > 64 {
            return;
        }
        let mut kids: Vec<&LayerJson> = m.layers.iter().filter(|l| l.parent.as_deref() == parent).collect();
        kids.sort_by_key(|l| l.order);
        for l in kids {
            // Hijos de un grupo van justo debajo de él.
            if l.kind == LayerKind::Group {
                place(Some(&l.id), m, ids, tilesets, out, depth + 1);
            }
            out.push(Layer {
                id: ids[&l.id],
                uuid: l.id.clone(),
                parent: l.parent.as_ref().and_then(|p| ids.get(p).copied()),
                kind: l.kind,
                name: l.name.clone(),
                visible: l.visible,
                locked: l.locked,
                is_background: l.is_background,
                continuous: l.continuous,
                collapsed: l.collapsed,
                reference: None, // Se pone abajo.
                tileset: l.tileset.as_ref().and_then(|t| tilesets.get(t).copied()).filter(|_| l.kind == LayerKind::Tilemap),
                normal_of: l.normal_of.as_ref().and_then(|b| ids.get(b).copied()),
                clip: l.clip,
                onion_ignore: l.onion_ignore,
                blend: if l.is_background { BlendMode::Normal } else { l.blend },
                opacity: l.opacity,
            });
        }
    }
    let mut layers = Vec::new();
    place(None, &m, &layer_id, &tileset_id, &mut layers, 0);
    for l in &mut layers {
        l.reference = guides.remove(&l.uuid);
    }

    let motions = crate::motion_doc::clean_all(m.motions.clone(), ids);
    let mut cels = HashMap::new();
    let mut grids = HashMap::new();
    for c in &m.cels {
        let (Some(&l), Some(&img)) = (layer_id.get(&c.layer), image_id.get(&c.image)) else {
            return Err(FormatError("Un cel apunta a una capa o imagen que no existe.".into()));
        };
        cels.insert((l, c.frame), Cel { image: img, x: c.x, y: c.y, opacity: c.opacity });
        if let Some(g) = &c.tiles {
            grids.insert(img, TileGrid { cols: g.cols, rows: g.rows, cells: g.cells.clone() });
        }
    }

    let sprite = Sprite {
        uuid: m.sprite.id.clone(),
        width: m.sprite.width,
        height: m.sprite.height,
        color_mode: m.sprite.color_mode,
        subdivision: m.sprite.subdivision,
        pixel_ratio: crate::ratio::known(m.sprite.pixel_ratio).unwrap_or((1, 1)),
        grid: m.sprite.grid.as_ref().map_or((16, 16), |g| (g.width, g.height)),
        s: Structure {
            layers,
            frames: m.frames.iter().map(|f| Frame { duration_ms: f.duration_ms.max(1) }).collect(),
            cels,
            tags: m
                .tags
                .iter()
                .map(|t| Tag {
                    uuid: t.id.clone(),
                    name: t.name.clone(),
                    from: t.from,
                    to: t.to,
                    direction: t.direction,
                    repeat: t.repeat,
                    color: t.color.as_deref().and_then(hex_to_rgba).unwrap_or([113, 161, 208, 255]),
                })
                .collect(),
            palette: {
                let p: Vec<Rgba> = m.palette.iter().filter_map(|e| hex_to_rgba(&e.rgba)).collect();
                if p.is_empty() {
                    default_palette()
                } else {
                    p
                }
            },
            palette_groups: {
                // Los de un archivo retocado a mano se ordenan y no pasan del final.
                let mut g: Vec<_> = m.palette_groups.iter().take(64).map(|g| PaletteGroup { id: ids.next_id(), name: g.name.clone(), start: g.start.min(m.palette.len()) }).collect();
                g.sort_by_key(|g| g.start);
                g
            },
            palettes: m
                .palettes
                .iter()
                .take(crate::palettes::MAX_PALETTES)
                .map(|p| ExtraPalette {
                    id: ids.next_id(),
                    name: crate::palettes::clean_name(&p.name).unwrap_or_else(|_| "Paleta".into()),
                    colors: p.colors.iter().filter_map(|c| hex_to_rgba(c)).take(256).collect(),
                })
                .collect(),
            palette_at: m.palette_at.min(m.palettes.len().min(crate::palettes::MAX_PALETTES)),
            tilesets,
            grids,
            motions,
            rig: m.rig.as_ref().and_then(|r| rig_from_json(r, &layer_id, m.frames.len() as u32)),
        },
        images,
        selection: None,
    };
    let mut sprite = sprite;
    // La imagen de un cel de tiles es una caché: se rehace desde su cuadrícula.
    crate::tilemap::repaint_all(&mut sprite);
    sprite.validate().map_err(|e| FormatError(format!("El proyecto no es válido: {e}.")))?;
    Ok(sprite)
}

/// Abre una PNG como sprite de una capa y un frame.
pub fn open_png(bytes: &[u8], ids: &mut Ids) -> Result<Sprite, FormatError> {
    let img = decode_png(bytes)?;
    let (w, h) = (img.width, img.height);
    let layer = ids.next_id();
    let image = ids.next_id();
    let mut images = HashMap::new();
    images.insert(image, img);
    let mut cels = HashMap::new();
    cels.insert((layer, 0), Cel { image, x: 0, y: 0, opacity: 255 });
    Ok(Sprite {
        uuid: ids.uuid(),
        width: w,
        height: h,
        color_mode: ColorMode::Rgba,
        subdivision: 1,
        pixel_ratio: (1, 1),
        grid: (16, 16),
        s: Structure {
            layers: vec![Layer {
                id: layer,
                uuid: ids.uuid(),
                parent: None,
                kind: LayerKind::Image,
                name: "Capa 1".into(),
                visible: true,
                locked: false,
                is_background: false,
                continuous: false,
                collapsed: false,
                reference: None,
                tileset: None,
                normal_of: None,
                clip: false,
                onion_ignore: false,
                blend: BlendMode::Normal,
                opacity: 255,
            }],
            frames: vec![Frame { duration_ms: 100 }],
            cels,
            tags: vec![],
            palette: default_palette(),
            palette_groups: vec![],
            palettes: vec![],
            palette_at: 0,
            tilesets: vec![],
            grids: HashMap::new(),
            motions: vec![],
            rig: None,
        },
        images,
        selection: None,
    })
}
