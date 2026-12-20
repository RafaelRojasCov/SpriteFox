//! `.spritefox3d`: un ZIP con el manifiesto y una PNG por cada vista dibujada.

use super::{bad, Face, Line, Model, ShapeInst, Thickness, View, VoxelError};
use crate::format::{decode_png, encode_png};
use serde::{Deserialize, Serialize};
use std::io::{Cursor, Read, Write};

#[derive(Serialize, Deserialize)]
struct Manifest {
    format: String,
    version: u32,
    w: usize,
    h: usize,
    d: usize,
    thickness: Thickness,
    max_depth: usize,
    drawn: Vec<Face>,
    lines: Vec<Line>,
    shapes: Vec<ShapeInst>,
}

const FORMAT: &str = "spritefox3d";

fn io<E: std::fmt::Display>(what: &'static str) -> impl Fn(E) -> VoxelError {
    move |e| VoxelError(format!("{what}: {e}"))
}

pub fn save_3d(m: &Model) -> Result<Vec<u8>, VoxelError> {
    let drawn: Vec<Face> = Face::ALL.into_iter().filter(|f| m.is_drawn(*f)).collect();
    let man = Manifest { format: FORMAT.into(), version: 1, w: m.w, h: m.h, d: m.d, thickness: m.thickness, max_depth: m.max_depth, drawn: drawn.clone(), lines: m.lines.clone(), shapes: m.shapes.clone() };
    let mut out = Vec::new();
    {
        let mut zip = zip::ZipWriter::new(Cursor::new(&mut out));
        let deflate = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        let stored = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        zip.start_file("manifest.json", deflate).map_err(io("No se pudo crear el archivo"))?;
        zip.write_all(&serde_json::to_vec_pretty(&man).map_err(io("No se pudo crear el manifiesto"))?).map_err(io("No se pudo escribir"))?;
        for f in drawn {
            let v = m.view(f).unwrap();
            zip.start_file(format!("views/{}.png", f.name()), stored).map_err(io("No se pudo crear el archivo"))?;
            let png = encode_png(&v.to_rgba(), v.w as u32, v.h as u32).map_err(|e| VoxelError(e.to_string()))?;
            zip.write_all(&png).map_err(io("No se pudo escribir"))?;
        }
        zip.finish().map_err(io("No se pudo cerrar el archivo"))?;
    }
    Ok(out)
}

pub fn open_3d(bytes: &[u8]) -> Result<Model, VoxelError> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| VoxelError("El archivo no es un modelo .spritefox3d (no es un ZIP).".into()))?;
    let man: Manifest = {
        let mut f = zip.by_name("manifest.json").map_err(|_| VoxelError("Al modelo le falta el manifiesto.".into()))?;
        let mut s = String::new();
        f.read_to_string(&mut s).map_err(io("No se pudo leer el manifiesto"))?;
        serde_json::from_str(&s).map_err(io("El manifiesto no es válido"))?
    };
    if man.format != FORMAT || man.version != 1 {
        return bad("Este archivo no es un modelo de SpriteFox que se pueda abrir.");
    }
    let mut views: [Option<View>; 6] = Default::default();
    for f in &man.drawn {
        let mut file = zip.by_name(&format!("views/{}.png", f.name())).map_err(|_| VoxelError(format!("Falta la vista «{}».", f.name())))?;
        let mut png = Vec::new();
        file.read_to_end(&mut png).map_err(io("No se pudo leer una vista"))?;
        let img = decode_png(&png).map_err(|e| VoxelError(e.to_string()))?;
        views[f.index()] = Some(View::from_rgba(img.width as usize, img.height as usize, &img.data)?);
    }
    let mut m = Model::from_parts(man.w, man.h, man.d, views)?;
    m.thickness = man.thickness;
    m.max_depth = man.max_depth.clamp(1, man.d);
    for l in man.lines {
        m.add_line(l.face, (l.x0, l.y0), (l.x1, l.y1))?;
    }
    m.shapes = man.shapes;
    Ok(m)
}
