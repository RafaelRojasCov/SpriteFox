//! glTF binario: una malla con las caras que se ven y su color en cada vértice.
//! Ejes de glTF: y hacia arriba, el frente hacia +z, centrado en el origen.

use super::{bad, Carved, Face, VoxelError};
use serde_json::json;

/// Esquinas de la cara `f` de la celda (x, y, z), en sentido antihorario visto desde fuera (ejes del modelo).
fn quad(x: usize, y: usize, z: usize, f: Face) -> [[f32; 3]; 4] {
    let n = f.normal();
    let a = (0..3).find(|&i| n[i] != 0.0).unwrap();
    let (u, v) = ((a + 1) % 3, (a + 2) % 3);
    let base = [x as f32, y as f32, z as f32];
    let at = |du: f32, dv: f32| {
        let mut p = base;
        p[a] += if n[a] > 0.0 { 1.0 } else { 0.0 };
        p[u] += du;
        p[v] += dv;
        p
    };
    let q = [at(0.0, 0.0), at(1.0, 0.0), at(1.0, 1.0), at(0.0, 1.0)];
    // u × v apunta a +a: con la normal negativa hay que invertir el orden.
    if n[a] > 0.0 { q } else { [q[0], q[3], q[2], q[1]] }
}

pub fn to_glb(c: &Carved) -> Result<Vec<u8>, VoxelError> {
    let (mut pos, mut nor, mut col, mut idx): (Vec<f32>, Vec<f32>, Vec<u8>, Vec<u32>) = Default::default();
    let (w, h, d) = (c.w as f32, c.h as f32, c.d as f32);
    for z in 0..c.d {
        for y in 0..c.h {
            for x in 0..c.w {
                if !c.is_solid_at(x, y, z) {
                    continue;
                }
                for f in Face::ALL {
                    let n = f.normal();
                    if c.solid(x as i64 + n[0] as i64, y as i64 + n[1] as i64, z as i64 + n[2] as i64) {
                        continue;
                    }
                    let first = (pos.len() / 3) as u32;
                    let ns = c.normal(x, y, z, f);
                    let color = c.face_color(x, y, z, f);
                    for p in quad(x, y, z, f) {
                        pos.extend([p[0] - w / 2.0, h / 2.0 - p[1], d / 2.0 - p[2]]);
                        nor.extend([ns[0], -ns[1], -ns[2]]);
                        col.extend(color);
                    }
                    idx.extend([first, first + 1, first + 2, first, first + 2, first + 3]);
                }
            }
        }
    }
    if idx.is_empty() {
        return bad("El modelo no tiene ninguna celda: no hay nada que exportar.");
    }
    let nv = pos.len() / 3;
    let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
    for p in pos.chunks_exact(3) {
        for i in 0..3 {
            lo[i] = lo[i].min(p[i]);
            hi[i] = hi[i].max(p[i]);
        }
    }
    let mut bin = Vec::with_capacity(nv * 28 + idx.len() * 4);
    let (pos_len, nor_len, col_len) = (nv * 12, nv * 12, nv * 4);
    for v in &pos {
        bin.extend(v.to_le_bytes());
    }
    for v in &nor {
        bin.extend(v.to_le_bytes());
    }
    bin.extend(&col);
    for v in &idx {
        bin.extend(v.to_le_bytes());
    }
    let json = json!({
        "asset": { "version": "2.0", "generator": "SpriteFox" },
        "scene": 0,
        "scenes": [{ "nodes": [0] }],
        "nodes": [{ "mesh": 0, "name": "modelo" }],
        "meshes": [{ "primitives": [{ "attributes": { "POSITION": 0, "NORMAL": 1, "COLOR_0": 2 }, "indices": 3, "material": 0, "mode": 4 }] }],
        "materials": [{ "pbrMetallicRoughness": { "baseColorFactor": [1, 1, 1, 1], "metallicFactor": 0.0, "roughnessFactor": 1.0 }, "alphaMode": "MASK", "doubleSided": false }],
        "buffers": [{ "byteLength": bin.len() }],
        "bufferViews": [
            { "buffer": 0, "byteOffset": 0, "byteLength": pos_len, "target": 34962 },
            { "buffer": 0, "byteOffset": pos_len, "byteLength": nor_len, "target": 34962 },
            { "buffer": 0, "byteOffset": pos_len + nor_len, "byteLength": col_len, "target": 34962 },
            { "buffer": 0, "byteOffset": pos_len + nor_len + col_len, "byteLength": idx.len() * 4, "target": 34963 },
        ],
        "accessors": [
            { "bufferView": 0, "componentType": 5126, "count": nv, "type": "VEC3", "min": lo, "max": hi },
            { "bufferView": 1, "componentType": 5126, "count": nv, "type": "VEC3" },
            { "bufferView": 2, "componentType": 5121, "normalized": true, "count": nv, "type": "VEC4" },
            { "bufferView": 3, "componentType": 5125, "count": idx.len(), "type": "SCALAR" },
        ],
    });
    let mut js = serde_json::to_vec(&json).map_err(|e| VoxelError(e.to_string()))?;
    while js.len() % 4 != 0 {
        js.push(b' ');
    }
    while bin.len() % 4 != 0 {
        bin.push(0);
    }
    let total = 12 + 8 + js.len() + 8 + bin.len();
    let mut out = Vec::with_capacity(total);
    out.extend(b"glTF");
    out.extend(2u32.to_le_bytes());
    out.extend((total as u32).to_le_bytes());
    out.extend((js.len() as u32).to_le_bytes());
    out.extend(0x4E4F534Au32.to_le_bytes());
    out.extend(&js);
    out.extend((bin.len() as u32).to_le_bytes());
    out.extend(0x004E4942u32.to_le_bytes());
    out.extend(&bin);
    Ok(out)
}
