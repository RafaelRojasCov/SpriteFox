//! Copias de recuperación (S30): mientras hay cambios sin guardar, la ventana
//! manda una copia del sprite cada pocos segundos. Si SpriteFox se cierra de golpe,
//! al volver a abrirlo se ofrecen.
//!
//! Cada proceso guarda las suyas en `recovery/<sesión>/` y mantiene bloqueado
//! el archivo `lock` mientras vive. El sistema suelta el bloqueo aunque el
//! proceso muera, así que una carpeta sin bloquear es de una sesión que se
//! cerró sin limpiar: esas copias son las que se recuperan.

use crate::mcp::{data_dir, write_atomic};
use serde_json::{json, Value};
use std::fs::{self, File, TryLockError};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::UNIX_EPOCH;
use tauri::ipc::{InvokeBody, Request, Response};

fn root() -> PathBuf {
    data_dir().join("recovery")
}

struct Session {
    dir: PathBuf,
    /// Bloqueado mientras vive el proceso.
    _lock: File,
}

fn start_session(root: &Path) -> Result<Session, String> {
    let millis = std::time::SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let dir = root.join(format!("{millis}-{}", std::process::id()));
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let lock = File::create(dir.join("lock")).map_err(|e| e.to_string())?;
    lock.try_lock().map_err(|e| e.to_string())?;
    Ok(Session { dir, _lock: lock })
}

fn session() -> Result<&'static Session, String> {
    static S: OnceLock<Result<Session, String>> = OnceLock::new();
    S.get_or_init(|| start_session(&root())).as_ref().map_err(Clone::clone)
}

/// Solo letras, números y guiones: nunca sale de la carpeta de copias.
fn safe(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// `sesión/clave` → carpeta de la sesión y clave.
fn locate(root: &Path, id: &str) -> Result<(PathBuf, String), String> {
    match id.split_once('/') {
        Some((s, k)) if safe(s) && safe(k) => Ok((root.join(s), k.into())),
        _ => Err("Esa copia no existe.".into()),
    }
}

fn put(dir: &Path, key: &str, info: &Value, bytes: &[u8]) -> Result<(), String> {
    if !safe(key) {
        return Err("clave no válida".into());
    }
    // Primero los datos y luego la ficha: una ficha siempre tiene su copia.
    write_atomic(&dir.join(format!("{key}.spritefox")), bytes)?;
    write_atomic(&dir.join(format!("{key}.json")), info.to_string().as_bytes())
}

fn take(dir: &Path, key: &str) {
    if safe(key) {
        let _ = fs::remove_file(dir.join(format!("{key}.json")));
        let _ = fs::remove_file(dir.join(format!("{key}.spritefox")));
    }
}

/// ¿Hay un SpriteFox vivo usando esta carpeta?
fn in_use(dir: &Path) -> bool {
    match File::open(dir.join("lock")) {
        Ok(f) => matches!(f.try_lock(), Err(TryLockError::WouldBlock)),
        Err(_) => false,
    }
}

/// Copias de sesiones que ya no están vivas, la más reciente primero. Las
/// carpetas sin copias se borran.
fn orphans(root: &Path, own: Option<&Path>) -> Vec<Value> {
    let mut out: Vec<(u128, Value)> = Vec::new();
    for e in fs::read_dir(root).into_iter().flatten().flatten() {
        let dir = e.path();
        let name = e.file_name().to_string_lossy().into_owned();
        if !dir.is_dir() || !safe(&name) || own == Some(dir.as_path()) || in_use(&dir) {
            continue;
        }
        let mut any = false;
        for f in fs::read_dir(&dir).into_iter().flatten().flatten() {
            let p = f.path();
            if p.extension().is_none_or(|x| x != "spritefox") {
                continue;
            }
            any = true;
            let key = p.file_stem().unwrap_or_default().to_string_lossy().into_owned();
            let at = f.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis());
            let info: Value = fs::read(p.with_extension("json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);
            out.push((at, json!({
                "id": format!("{name}/{key}"),
                "name": info["name"].as_str().unwrap_or("Sin título"),
                "path": info["path"],
                "savedAt": at as u64,
            })));
        }
        if !any {
            let _ = fs::remove_dir_all(&dir);
        }
    }
    out.sort_by_key(|(at, _)| std::cmp::Reverse(*at));
    out.into_iter().map(|(_, v)| v).collect()
}

/* ───────────── Comandos ───────────── */

fn header(req: &Request, k: &str) -> Result<String, String> {
    req.headers().get(k).and_then(|v| v.to_str().ok()).map(crate::percent_decode).ok_or_else(|| format!("falta {k}"))
}

#[tauri::command(async)]
pub fn recovery_write(request: Request<'_>) -> Result<(), String> {
    let key = header(&request, "key")?;
    let info: Value = serde_json::from_str(&header(&request, "info")?).map_err(|e| e.to_string())?;
    let InvokeBody::Raw(bytes) = request.body() else { return Err("se esperaban bytes".into()) };
    put(&session()?.dir, &key, &info, bytes)
}

#[tauri::command(async)]
pub fn recovery_remove(key: String) -> Result<(), String> {
    take(&session()?.dir, &key);
    Ok(())
}

#[tauri::command(async)]
pub fn recovery_list() -> Vec<Value> {
    orphans(&root(), session().ok().map(|s| s.dir.as_path()))
}

#[tauri::command(async)]
pub fn recovery_read(id: String) -> Result<Response, String> {
    let (dir, key) = locate(&root(), &id)?;
    fs::read(dir.join(format!("{key}.spritefox"))).map(Response::new).map_err(|_| "Esa copia ya no existe.".into())
}

#[tauri::command(async)]
pub fn recovery_discard(id: String) -> Result<(), String> {
    let (dir, key) = locate(&root(), &id)?;
    take(&dir, &key);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_dead_sessions_are_offered() {
        let root = std::env::temp_dir().join(format!("spritefox-recovery-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let s = start_session(&root).unwrap();
        put(&s.dir, "doc-1", &json!({ "name": "nave", "path": null }), b"copia").unwrap();
        assert!(orphans(&root, None).is_empty(), "la sesión sigue viva");
        let dir = s.dir.clone();
        drop(s); // como si el proceso muriera: el sistema suelta el bloqueo
        let list = orphans(&root, None);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0]["name"], "nave");
        let (d, k) = locate(&root, list[0]["id"].as_str().unwrap()).unwrap();
        assert_eq!(fs::read(d.join(format!("{k}.spritefox"))).unwrap(), b"copia");
        // Sin ficha, la copia se ofrece igual: es lo que importa.
        fs::remove_file(dir.join("doc-1.json")).unwrap();
        assert_eq!(orphans(&root, None)[0]["name"], "Sin título");
        take(&d, &k);
        assert!(orphans(&root, None).is_empty());
        assert!(!dir.exists(), "la carpeta vacía se borra");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn ids_never_leave_the_folder() {
        for bad in ["..", "../x", "a/../b", "a/b/c", "/etc/passwd", "a/", "a/b.spritefox"] {
            assert!(locate(Path::new("/r"), bad).is_err(), "{bad}");
        }
    }
}
