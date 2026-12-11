//! Conexión con Claude (Model Context Protocol).
//!
//! El mismo ejecutable de SpriteFox hace de servidor MCP por stdio cuando se
//! lanza como `spritefox-app mcp`:
//!
//! - **Con SpriteFox abierto** (por defecto): cada llamada viaja a la app que está
//!   abierta por un puente local (127.0.0.1, puerto al azar, token secreto en
//!   un archivo que solo lee el usuario). La app la ejecuta en el sprite de la
//!   pestaña activa: los cambios se ven al momento y se deshacen con ⌘Z.
//! - **Con archivos** (`spritefox-app mcp --files`): no hace falta la app; cada
//!   herramienta abre un `.spritefox`, lo cambia y lo guarda.
//!
//! Las herramientas sobre el documento son las de `spritefox_core::mcp`, las mismas
//! en los dos modos.

use spritefox_core::mcp::{self as tools, Ctx};
use spritefox_core::{Background, ColorMode, Document};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

pub const IDENTIFIER: &str = "app.spritefox.editor";

/// Carpeta de datos de la app (la misma que usa Tauri en cada sistema).
pub fn data_dir() -> PathBuf {
    // Para pruebas: otra carpeta, sin tocar la de la app de verdad.
    if let Some(d) = std::env::var_os("SPRITEFOX_DATA_DIR") {
        return PathBuf::from(d);
    }
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    if cfg!(target_os = "macos") {
        home.join("Library/Application Support").join(IDENTIFIER)
    } else if cfg!(windows) {
        std::env::var_os("APPDATA").map(PathBuf::from).unwrap_or(home).join(IDENTIFIER)
    } else {
        std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).unwrap_or_else(|| home.join(".local/share")).join(IDENTIFIER)
    }
}

/// Dónde deja la app abierta el puerto y el token del puente.
pub fn bridge_file() -> PathBuf {
    data_dir().join("claude-bridge.json")
}

/* ───────────── Servidor MCP por stdio ───────────── */

/// Atiende JSON-RPC por stdin/stdout hasta que se cierre la entrada.
pub fn serve(files: bool) {
    let stdin = std::io::stdin();
    let mut out = std::io::stdout();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let reply = match serde_json::from_str::<Value>(&line) {
            Ok(msg) => handle(&msg, files),
            Err(e) => Some(json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32700, "message": format!("JSON no válido: {e}") } })),
        };
        if let Some(r) = reply {
            let _ = writeln!(out, "{r}");
            let _ = out.flush();
        }
    }
}

/// Una petición JSON-RPC. Las notificaciones (sin id) no tienen respuesta.
pub fn handle(msg: &Value, files: bool) -> Option<Value> {
    let id = msg.get("id").cloned()?;
    let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
    let params = msg.get("params").cloned().unwrap_or(Value::Null);
    let result = match method {
        "initialize" => Ok(json!({
            "protocolVersion": params.get("protocolVersion").and_then(Value::as_str).unwrap_or("2025-06-18"),
            "capabilities": { "tools": {} },
            "serverInfo": { "name": "spritefox", "title": if files { "SpriteFox (archivos)" } else { "SpriteFox" }, "version": spritefox_core::version() },
            "instructions": tools::instructions(files),
        })),
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tools::tools(files) })),
        "tools/call" => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            let r = if files { call_files(name, &args) } else { call_live(name, &args) };
            Ok(match r {
                Ok(v) => json!({ "content": content(&v), "isError": false }),
                Err(e) => json!({ "content": [{ "type": "text", "text": e }], "isError": true }),
            })
        }
        _ => Err(json!({ "code": -32601, "message": format!("Método desconocido: {method}") })),
    };
    Some(match result {
        Ok(r) => json!({ "jsonrpc": "2.0", "id": id, "result": r }),
        Err(e) => json!({ "jsonrpc": "2.0", "id": id, "error": e }),
    })
}

/// `{ text, image? }` → contenido MCP.
fn content(v: &Value) -> Value {
    let mut c = vec![json!({ "type": "text", "text": v.get("text").and_then(Value::as_str).unwrap_or("Hecho.") })];
    if let Some(img) = v.get("image").and_then(Value::as_str) {
        c.push(json!({ "type": "image", "data": img, "mimeType": "image/png" }));
    }
    json!(c)
}

/* ───────────── Modo con archivos ───────────── */

fn abs_path(a: &Value, key: &str) -> Result<PathBuf, String> {
    let s = a.get(key).and_then(Value::as_str).ok_or_else(|| format!("Falta «{key}»: la ruta absoluta del archivo."))?;
    let p = PathBuf::from(s);
    if !p.is_absolute() {
        return Err(format!("«{s}» no es una ruta absoluta."));
    }
    Ok(p)
}

/// Un proyecto, también con la extensión de antes.
fn is_project(p: &Path) -> bool {
    is_ext(p, "spritefox") || is_ext(p, "pxed")
}

fn is_ext(p: &Path, ext: &str) -> bool {
    p.extension().is_some_and(|e| e.eq_ignore_ascii_case(ext))
}

fn seed() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos() as u64).unwrap_or(1) ^ std::process::id() as u64
}

fn describe(e: std::io::Error, p: &Path) -> String {
    let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    match e.kind() {
        std::io::ErrorKind::NotFound => format!("No se encuentra {name}."),
        std::io::ErrorKind::PermissionDenied => format!("No hay permiso para usar {name}."),
        _ => format!("No se pudo usar {name}: {e}."),
    }
}

/// Escribe con temporal + rename, como al guardar desde la app.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let dir = path.parent().ok_or("La ruta no tiene carpeta.")?;
    let tmp = dir.join(format!(".{}.tmp-{}", path.file_name().unwrap_or_default().to_string_lossy(), std::process::id()));
    let res = (|| {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        fs::rename(&tmp, path)
    })();
    res.map_err(|e| {
        let _ = fs::remove_file(&tmp);
        describe(e, path)
    })
}

fn open_doc(path: &Path) -> Result<Document, String> {
    let bytes = fs::read(path).map_err(|e| describe(e, path))?;
    spritefox_core::open_bytes(&bytes, seed()).map_err(|e| format!("No se pudo abrir {}: {e}", path.display()))
}

pub fn call_files(name: &str, a: &Value) -> Result<Value, String> {
    let file = abs_path(a, "file")?;
    match name {
        "new_sprite" => {
            if !is_project(&file) {
                return Err("El archivo nuevo tiene que terminar en .spritefox.".into());
            }
            if file.exists() {
                return Err(format!("{} ya existe: elige otro nombre o bórralo antes.", file.display()));
            }
            let int = |k: &str| a.get(k).and_then(Value::as_u64);
            let bg = match a.get("background").and_then(Value::as_str) {
                Some("white") => Background::White,
                Some("black") => Background::Black,
                _ => Background::Transparent,
            };
            let mut doc = Document::new(
                int("width").ok_or("Falta «width».")? as u32,
                int("height").ok_or("Falta «height».")? as u32,
                ColorMode::Rgba,
                bg,
                int("subdivision").unwrap_or(1).clamp(1, 4) as u8,
                seed(),
            )
            .map_err(|e| e.to_string())?;
            write_atomic(&file, &doc.save_bytes().map_err(|e| e.to_string())?)?;
            Ok(json!({ "text": format!("Creado {}.", file.display()) }))
        }
        "export_png" => {
            let doc = open_doc(&file)?;
            let out = abs_path(a, "path")?;
            if !is_ext(&out, "png") {
                return Err("La ruta de la PNG tiene que terminar en .png.".into());
            }
            let n = doc.sprite.s.frames.len() as u64;
            let frame = a.get("frame").and_then(Value::as_u64).unwrap_or(0);
            if frame >= n {
                return Err(format!("El sprite tiene {n} frames."));
            }
            let scale = a.get("scale").and_then(Value::as_u64).unwrap_or(1).clamp(1, 32) as u32;
            let opts = spritefox_core::export::ExportOpts { scale, pixel_resolution: false, apply_ratio: false };
            if a.get("skip_empty") == Some(&json!(true)) && spritefox_core::empty::is_empty(&doc.sprite, frame as u32, opts, 1) {
                return Ok(json!({ "text": format!("El frame {frame} está vacío: no se ha exportado.") }));
            }
            let png = spritefox_core::export::png(&doc.sprite, frame as u32, opts).map_err(|e| e.to_string())?;
            write_atomic(&out, &png)?;
            Ok(json!({ "text": format!("Exportado {}.", out.display()) }))
        }
        n if tools::HOST_TOOLS.contains(&n) => Err(format!("«{n}» solo existe con SpriteFox abierto.")),
        _ => {
            let mut doc = open_doc(&file)?;
            let before = doc.revision;
            let out = tools::call(&mut doc, name, a, Ctx::default())?;
            if doc.revision != before {
                if !is_project(&file) {
                    return Err("Los cambios solo se guardan en archivos .spritefox: crea uno con new_sprite o abre la PNG en SpriteFox y guárdala como .spritefox.".into());
                }
                write_atomic(&file, &doc.save_bytes().map_err(|e| e.to_string())?)?;
            }
            Ok(out)
        }
    }
}

/* ───────────── Modo con SpriteFox abierto: cliente del puente ───────────── */

const NOT_OPEN: &str = "SpriteFox no está abierto. Ábrelo y vuelve a intentarlo (o conecta el modo con archivos: «spritefox-app mcp --files»).";

fn call_live(name: &str, args: &Value) -> Result<Value, String> {
    let info: Value = fs::read_to_string(bridge_file()).ok().and_then(|s| serde_json::from_str(&s).ok()).ok_or(NOT_OPEN)?;
    let port = info["port"].as_u64().ok_or(NOT_OPEN)?;
    let token = info["token"].as_str().ok_or(NOT_OPEN)?;
    let mut s = TcpStream::connect(("127.0.0.1", port as u16)).map_err(|_| NOT_OPEN)?;
    s.set_read_timeout(Some(Duration::from_secs(90))).ok();
    let body = json!({ "tool": name, "args": args }).to_string();
    write!(s, "POST /call HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer {token}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
        .map_err(|_| NOT_OPEN)?;
    let mut resp = String::new();
    s.read_to_string(&mut resp).map_err(|_| "SpriteFox no respondió a tiempo.".to_string())?;
    let (head, body) = resp.split_once("\r\n\r\n").ok_or("Respuesta del puente no válida.")?;
    if head.starts_with("HTTP/1.1 401") {
        return Err("El token del puente no coincide: cierra y vuelve a abrir SpriteFox.".into());
    }
    let v: Value = serde_json::from_str(body).map_err(|_| "Respuesta del puente no válida.".to_string())?;
    match v.get("error").and_then(Value::as_str) {
        Some(e) => Err(e.into()),
        None => Ok(v.get("result").cloned().unwrap_or_else(|| json!({ "text": "Hecho." }))),
    }
}

/* ───────────── Modo con SpriteFox abierto: el puente dentro de la app ───────────── */

type Pending = Mutex<HashMap<u64, Sender<String>>>;

fn pending() -> &'static Pending {
    static P: OnceLock<Pending> = OnceLock::new();
    P.get_or_init(Default::default)
}

static NEXT: AtomicU64 = AtomicU64::new(1);
static PORT: AtomicU64 = AtomicU64::new(0);

/// Token al azar: RandomState se siembra con aleatoriedad del sistema.
fn token() -> String {
    use std::hash::{BuildHasher, Hasher};
    (0..4)
        .map(|i| {
            let mut h = std::collections::hash_map::RandomState::new().build_hasher();
            h.write_u64(i ^ seed());
            format!("{:016x}", h.finish())
        })
        .collect()
}

/// Comparación sin atajos (no revela cuántos caracteres coinciden).
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// Abre el puente y deja el puerto y el token en `bridge_file()`. `emit`
/// manda la llamada al webview: `(id, tool, args)`.
pub fn start_bridge(emit: impl Fn(u64, &str, &Value) + Send + Sync + 'static) -> Result<u16, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let secret = token();
    let file = bridge_file();
    fs::create_dir_all(file.parent().unwrap()).map_err(|e| e.to_string())?;
    write_atomic(&file, json!({ "port": port, "token": secret, "pid": std::process::id() }).to_string().as_bytes())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&file, fs::Permissions::from_mode(0o600));
    }
    PORT.store(port as u64, Ordering::Relaxed);
    let emit = std::sync::Arc::new(emit);
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let (emit, secret) = (emit.clone(), secret.clone());
            std::thread::spawn(move || {
                let _ = serve_one(stream, &secret, |id, tool, args| emit(id, tool, args));
            });
        }
    });
    Ok(port)
}

/// Quita el archivo del puente si es de este proceso (al salir).
pub fn stop_bridge() {
    let file = bridge_file();
    let mine = fs::read_to_string(&file).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok()).is_some_and(|v| v["pid"].as_u64() == Some(std::process::id() as u64));
    if mine {
        let _ = fs::remove_file(file);
    }
}

pub fn bridge_port() -> u16 {
    PORT.load(Ordering::Relaxed) as u16
}

fn respond(s: &mut TcpStream, status: &str, body: &str) -> std::io::Result<()> {
    write!(s, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
}

fn serve_one(mut s: TcpStream, secret: &str, emit: impl Fn(u64, &str, &Value)) -> std::io::Result<()> {
    s.set_read_timeout(Some(Duration::from_secs(10)))?;
    let mut r = BufReader::new(s.try_clone()?);
    let mut line = String::new();
    r.read_line(&mut line)?;
    let (mut len, mut auth, mut origin) = (0usize, String::new(), false);
    loop {
        let mut h = String::new();
        if r.read_line(&mut h)? == 0 || h.trim().is_empty() {
            break;
        }
        let (k, v) = h.split_once(':').unwrap_or((&h, ""));
        match k.trim().to_ascii_lowercase().as_str() {
            "content-length" => len = v.trim().parse().unwrap_or(0),
            "authorization" => auth = v.trim().trim_start_matches("Bearer ").to_string(),
            // Una página web no puede usar el puente.
            "origin" => origin = true,
            _ => {}
        }
    }
    if !line.starts_with("POST /call ") || origin || len > 8 << 20 {
        return respond(&mut s, "404 Not Found", r#"{"error":"no"}"#);
    }
    if !same(&auth, secret) {
        return respond(&mut s, "401 Unauthorized", r#"{"error":"token"}"#);
    }
    let mut body = vec![0; len];
    r.read_exact(&mut body)?;
    let Ok(req) = serde_json::from_slice::<Value>(&body) else { return respond(&mut s, "400 Bad Request", r#"{"error":"JSON no válido"}"#) };
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let (tx, rx) = channel();
    pending().lock().unwrap().insert(id, tx);
    emit(id, req["tool"].as_str().unwrap_or(""), &req["args"]);
    let reply = rx.recv_timeout(Duration::from_secs(60));
    pending().lock().unwrap().remove(&id);
    match reply {
        Ok(b) => respond(&mut s, "200 OK", &b),
        Err(_) => respond(&mut s, "200 OK", &json!({ "error": "SpriteFox no respondió a tiempo (¿hay un diálogo abierto?)." }).to_string()),
    }
}

/// El webview contesta una llamada: `reply` es `{ result }` o `{ error }` en JSON.
pub fn reply(id: u64, reply: String) {
    if let Some(tx) = pending().lock().unwrap().remove(&id) {
        let _ = tx.send(reply);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn handshake_and_tool_list() {
        let r = handle(&json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-06-18" } }), false).unwrap();
        assert_eq!(r["result"]["serverInfo"]["name"], "spritefox");
        assert!(handle(&json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }), false).is_none());
        let r = handle(&json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }), true).unwrap();
        assert!(r["result"]["tools"].as_array().unwrap().len() > 10);
        let r = handle(&json!({ "jsonrpc": "2.0", "id": 3, "method": "nope" }), true).unwrap();
        assert_eq!(r["error"]["code"], -32601);
    }

    #[test]
    fn files_mode_creates_draws_and_saves() {
        let dir = std::env::temp_dir().join(format!("spritefox-mcp-{}", seed()));
        fs::create_dir_all(&dir).unwrap();
        let f = dir.join("prueba.spritefox");
        let file = f.to_string_lossy().to_string();
        let call = |name: &str, mut a: Value| {
            a["file"] = json!(file);
            handle(&json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": name, "arguments": a } }), true).unwrap()["result"].clone()
        };
        assert_eq!(call("new_sprite", json!({ "width": 4, "height": 4 }))["isError"], false);
        assert_eq!(call("new_sprite", json!({ "width": 4, "height": 4 }))["isError"], true, "no pisa un archivo que ya existe");
        assert_eq!(call("set_pixels", json!({ "pixels": [{ "x": 1, "y": 1, "color": "#ff0000" }] }))["isError"], false);
        // Se guardó: otra llamada (que vuelve a abrir el archivo) lo lee.
        let r = call("read_pixels", json!({}));
        assert!(r["content"][0]["text"].as_str().unwrap().contains(".a.."), "{r}");
        let r = call("render_png", json!({}));
        assert_eq!(r["content"][1]["type"], "image");
        let png = dir.join("prueba.png");
        assert_eq!(call("export_png", json!({ "path": png.to_string_lossy() }))["isError"], false);
        assert!(fs::read(&png).unwrap().starts_with(b"\x89PNG"));
        // Un frame vacío: se guarda como siempre, salvo que se pida saltarlo.
        assert_eq!(call("add_frame", json!({}))["isError"], false);
        let empty = dir.join("vacio.png");
        let mut a = json!({ "path": empty.to_string_lossy(), "frame": 1, "skip_empty": true });
        let r = call("export_png", a.clone());
        assert_eq!(r["isError"], false);
        assert!(r["content"][0]["text"].as_str().unwrap().contains("El frame 1 está vacío"), "{r}");
        assert!(!empty.exists());
        a["skip_empty"] = json!(false);
        assert!(call("export_png", a)["content"][0]["text"].as_str().unwrap().starts_with("Exportado"));
        assert!(empty.exists());
        // Con algo que se ve, pedirlo no cambia nada.
        let seen = dir.join("visto.png");
        assert_eq!(call("export_png", json!({ "path": seen.to_string_lossy(), "skip_empty": true }))["isError"], false);
        assert!(seen.exists());
        assert_eq!(call("save_file", json!({}))["isError"], true);
        // Cada llamada vuelve a abrir el archivo: no hay pasos que deshacer (lo dice la ayuda).
        assert_eq!(call("undo", json!({}))["content"][0]["text"], "No hay nada que deshacer.");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn bridge_relays_to_the_window_and_checks_the_token() {
        let dir = std::env::temp_dir().join(format!("spritefox-bridge-{}", seed()));
        #[allow(unused_unsafe)]
        unsafe {
            std::env::set_var("SPRITEFOX_DATA_DIR", &dir);
        }
        // El «webview» de la prueba contesta en otro hilo.
        let port = start_bridge(|id, tool, _| {
            let t = tool.to_string();
            std::thread::spawn(move || reply(id, json!({ "result": { "text": format!("ok {t}") } }).to_string()));
        });
        let port = port.unwrap();
        assert_eq!(bridge_port(), port);
        let r = call_live("get_document", &json!({})).unwrap();
        assert_eq!(r["text"], "ok get_document");
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        write!(s, "POST /call HTTP/1.1\r\nAuthorization: Bearer mal\r\nContent-Length: 2\r\n\r\n{{}}").unwrap();
        let mut out = String::new();
        s.read_to_string(&mut out).unwrap();
        assert!(out.starts_with("HTTP/1.1 401"));
        stop_bridge();
        assert!(!bridge_file().exists());
        let _ = fs::remove_dir_all(dir);
    }
}
