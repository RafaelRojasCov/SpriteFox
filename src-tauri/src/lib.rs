//! Lado nativo de SpriteFox: menú de macOS, lectura y escritura atómica de archivos
//! y el puente con Claude (`mcp`).
//! El documento y los algoritmos viven en el webview (spritefox-core en wasm);
//! aquí solo hay sistema.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, RunEvent, Runtime};

mod ai;
mod clipboard;
mod folders;
pub mod mcp;
mod recovery;
mod rename;
mod tablet;

fn header_path(req: &Request) -> Result<PathBuf, String> {
    let raw = req.headers().get("path").and_then(|v| v.to_str().ok()).ok_or("falta la ruta")?;
    let decoded = percent_decode(raw);
    let p = PathBuf::from(decoded);
    if !p.is_absolute() {
        return Err("la ruta debe ser absoluta".into());
    }
    Ok(p)
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn describe(e: std::io::Error, p: &Path) -> String {
    use std::io::ErrorKind::*;
    let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    match e.kind() {
        NotFound => format!("No se encuentra {name}."),
        PermissionDenied => format!("No hay permiso para usar {name}. Elige otra carpeta."),
        StorageFull => "El disco está lleno. Libera espacio y vuelve a intentarlo.".into(),
        _ => format!("No se pudo usar {name}: {e}."),
    }
}

/// Lee un archivo que eligió el usuario (diálogo, recientes o abrir con); con `max`,
/// solo si no ocupa más. Fuera del hilo principal: macOS puede pedir permiso, y la
/// ventana no debe quedarse parada mientras.
#[tauri::command(async)]
fn file_read(path: String, max: Option<u64>) -> Result<Response, String> {
    let p = PathBuf::from(&path);
    if let Some(max) = max {
        let size = fs::metadata(&p).map_err(|e| describe(e, &p))?.len();
        if size > max {
            return Err("El archivo es demasiado grande.".into());
        }
    }
    fs::read(&p).map(Response::new).map_err(|e| describe(e, &p))
}

/// Nombre numerado: lo de antes del número, el número y cuántas cifras tiene.
fn numbered(stem: &str) -> Option<(&str, u64, usize)> {
    let prefix = stem.trim_end_matches(|c: char| c.is_ascii_digit());
    let digits = &stem[prefix.len()..];
    Some((prefix, digits.parse().ok()?, digits.len()))
}

/// Las imágenes numeradas seguidas de la que eligió el usuario, en su carpeta
/// (nave-01.png, nave-02.png…), con ella y por orden. Vacío si está sola.
#[tauri::command]
fn file_sequence(path: String) -> Vec<String> {
    let p = PathBuf::from(&path);
    let parts = |p: &Path| -> Option<(String, String)> { Some((p.file_stem()?.to_str()?.to_string(), p.extension()?.to_str()?.to_lowercase())) };
    let (Some((stem, ext)), Some(dir)) = (parts(&p), p.parent()) else { return vec![] };
    let Some((prefix, at, width)) = numbered(&stem) else { return vec![] };
    let mut found = std::collections::BTreeMap::<u64, PathBuf>::new();
    for f in fs::read_dir(dir).into_iter().flatten().flatten().map(|f| f.path()) {
        let Some((s, e)) = parts(&f) else { continue };
        let Some((pre, n, w)) = numbered(&s) else { continue };
        // Si hay un 1 y un 01, el que se escriba como el elegido.
        if e == ext && pre == prefix && (w == width || !found.contains_key(&n)) {
            found.insert(n, f);
        }
    }
    found.insert(at, p);
    let mut first = at;
    while first > 0 && found.contains_key(&(first - 1)) {
        first -= 1;
    }
    let run: Vec<String> = (first..).map_while(|n| found.get(&n)).map(|f| f.to_string_lossy().into_owned()).collect();
    if run.len() > 1 { run } else { vec![] }
}

/// Escribe con temporal en la misma carpeta + fsync + rename: un corte de luz
/// nunca deja el archivo a medias. Los bytes llegan en binario, sin JSON.
#[tauri::command]
fn file_write_atomic(request: Request<'_>) -> Result<(), String> {
    let path = header_path(&request)?;
    let InvokeBody::Raw(bytes) = request.body() else { return Err("se esperaban bytes".into()) };
    let dir = path.parent().ok_or("ruta sin carpeta")?;
    let tmp = dir.join(format!(".{}.tmp-{}", path.file_name().unwrap().to_string_lossy(), std::process::id()));
    let res = (|| {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        fs::rename(&tmp, &path)
    })();
    if let Err(e) = res {
        let _ = fs::remove_file(&tmp);
        return Err(describe(e, &path));
    }
    Ok(())
}

#[tauri::command]
fn reveal_in_finder(path: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open").arg("-R").arg(&path).spawn().map_err(|e| e.to_string())?;
    }
    let _ = path;
    Ok(())
}

/// Habilita o deshabilita ítems del menú según el contexto: { id: enabled }.
#[tauri::command]
fn menu_set_state<R: Runtime>(app: AppHandle<R>, state: std::collections::HashMap<String, bool>) {
    let Some(menu) = app.menu() else { return };
    for (id, enabled) in state {
        if let Some(item) = find_item(&menu, &id) {
            let _ = item.set_enabled(enabled);
        }
    }
}

/// Cambia los atajos del menú: { id: atajo, o nada si se queda sin él }.
#[tauri::command]
fn menu_set_keys<R: Runtime>(app: AppHandle<R>, keys: std::collections::HashMap<String, Option<String>>) {
    let Some(menu) = app.menu() else { return };
    for (id, key) in keys {
        if let Some(item) = find_item(&menu, &id) {
            // Uno que el menú no entienda no se enseña; la interfaz lo atiende igual.
            if item.set_accelerator(key).is_err() {
                let _ = item.set_accelerator(None::<&str>);
            }
        }
    }
}

fn find_item<R: Runtime>(menu: &Menu<R>, id: &str) -> Option<MenuItem<R>> {
    for kind in menu.items().ok()? {
        if let Some(sub) = kind.as_submenu() {
            for k in sub.items().ok()? {
                if let Some(mi) = k.as_menuitem() {
                    if mi.id().as_ref() == id {
                        return Some(mi.clone());
                    }
                }
            }
        }
    }
    None
}

fn item<R: Runtime>(app: &AppHandle<R>, id: &str, label: &str, accel: Option<&str>) -> tauri::Result<MenuItem<R>> {
    MenuItem::with_id(app, id, label, true, accel)
}

/// Menú nativo. Los ids son los mismos que el registro de comandos de la interfaz.
fn build_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let about = AboutMetadata { name: Some("SpriteFox".into()), version: Some(env!("CARGO_PKG_VERSION").into()), ..Default::default() };
    let app_menu = Submenu::with_items(
        app,
        "SpriteFox",
        true,
        &[
            &PredefinedMenuItem::about(app, Some("Acerca de SpriteFox"), Some(about))?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "app.preferences", "Ajustes…", Some("CmdOrCtrl+,"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, Some("Ocultar SpriteFox"))?,
            &PredefinedMenuItem::hide_others(app, Some("Ocultar otros"))?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "app.quit", "Salir de SpriteFox", Some("CmdOrCtrl+Q"))?,
        ],
    )?;
    let file = Submenu::with_items(
        app,
        "Archivo",
        true,
        &[
            &item(app, "file.new", "Nuevo sprite…", Some("CmdOrCtrl+N"))?,
            &item(app, "file.newFromClipboard", "Nuevo sprite con lo copiado", None)?,
            &item(app, "file.newFromSelection", "Nuevo sprite desde la selección", None)?,
            &item(app, "file.open", "Abrir…", Some("CmdOrCtrl+O"))?,
            &item(app, "file.openAsLayers", "Abrir imágenes como capas…", None)?,
            &item(app, "file.openSequence", "Abrir imágenes como animación…", None)?,
            &item(app, "file.importSheet", "Importar sprite sheet…", None)?,
            &item(app, "file.recovery", "Recuperar trabajo sin guardar…", None)?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "file.close", "Cerrar", Some("CmdOrCtrl+W"))?,
            &item(app, "file.save", "Guardar", Some("CmdOrCtrl+S"))?,
            &item(app, "file.saveAs", "Guardar como…", Some("CmdOrCtrl+Shift+S"))?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "file.export", "Exportar…", Some("CmdOrCtrl+Alt+Shift+S"))?,
            &item(app, "file.exportSheet", "Exportar sprite sheet…", Some("CmdOrCtrl+E"))?,
            &item(app, "file.exportTileset", "Exportar tileset…", None)?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "Edición",
        true,
        &[
            &item(app, "edit.undo", "Deshacer", Some("CmdOrCtrl+Z"))?,
            &item(app, "edit.redo", "Rehacer", Some("CmdOrCtrl+Shift+Z"))?,
            &item(app, "edit.history", "Historial…", None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, Some("Cortar"))?,
            &PredefinedMenuItem::copy(app, Some("Copiar"))?,
            &PredefinedMenuItem::paste(app, Some("Pegar"))?,
            &item(app, "edit.clear", "Borrar", None)?,
            &item(app, "edit.transform", "Transformar", Some("CmdOrCtrl+T"))?,
            &item(app, "edit.invertColors", "Invertir los colores", Some("CmdOrCtrl+I"))?,
            &item(app, "tool.light", "Luz sobre el lienzo", None)?,
            &item(app, "light.apply", "Aplicar la luz", None)?,
            &item(app, "brush.fromSelection", "Pincel con lo seleccionado", None)?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "cel.flipH", "Voltear en horizontal", None)?,
            &item(app, "cel.flipV", "Voltear en vertical", None)?,
        ],
    )?;
    let select = Submenu::with_items(
        app,
        "Seleccionar",
        true,
        &[
            &item(app, "select.all", "Seleccionar todo", Some("CmdOrCtrl+A"))?,
            &item(app, "select.none", "Deseleccionar", Some("CmdOrCtrl+D"))?,
            &item(app, "select.reselect", "Volver a seleccionar", Some("Shift+CmdOrCtrl+D"))?,
            &item(app, "select.invert", "Invertir", Some("Shift+CmdOrCtrl+I"))?,
        ],
    )?;
    let sprite = Submenu::with_items(
        app,
        "Sprite",
        true,
        &[
            &item(app, "sprite.size", "Tamaño del sprite…", Some("Alt+CmdOrCtrl+I"))?,
            &item(app, "sprite.canvas", "Tamaño del lienzo…", Some("Alt+CmdOrCtrl+C"))?,
            &item(app, "sprite.trim", "Recortar al contenido", None)?,
            &item(app, "sprite.center", "Centrar en el lienzo", None)?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "sprite.rotateCW", "Girar 90° a la derecha", None)?,
            &item(app, "sprite.rotateCCW", "Girar 90° a la izquierda", None)?,
            &item(app, "sprite.rotate180", "Girar 180°", None)?,
            &item(app, "sprite.rotateHq", "Girar sin perder calidad…", None)?,
            &item(app, "sprite.flipH", "Voltear en horizontal", None)?,
            &item(app, "sprite.flipV", "Voltear en vertical", None)?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "sprite.resolution", "Resolución…", None)?,
            &item(app, "sprite.colorMode", "Modo de color…", None)?,
            &item(app, "sprite.properties", "Propiedades…", None)?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "sprite.to3d", "De píxel a 3D…", None)?,
        ],
    )?;
    let layer = Submenu::with_items(
        app,
        "Capa",
        true,
        &[
            &item(app, "layer.new", "Nueva capa", Some("Shift+CmdOrCtrl+N"))?,
            &item(app, "layer.newTilemap", "Crear tileset…", None)?,
            &item(app, "layer.newPattern", "Crear tileset automático…", None)?,
            &item(app, "layer.addReference", "Añadir imagen de referencia…", None)?,
            &item(app, "layer.properties", "Propiedades de capa…", None)?,
            &item(app, "layer.duplicate", "Duplicar capa", Some("CmdOrCtrl+J"))?,
            &item(app, "layer.delete", "Borrar capa", None)?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "layer.group", "Agrupar capas", Some("CmdOrCtrl+G"))?,
            &item(app, "layer.ungroup", "Desagrupar capas", Some("Shift+CmdOrCtrl+G"))?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "layer.merge", "Combinar capas", Some("Shift+CmdOrCtrl+E"))?,
            &item(app, "layer.mergeVisible", "Combinar las visibles", Some("Alt+Shift+CmdOrCtrl+E"))?,
            &item(app, "layer.clip", "Recortar a la capa de abajo", Some("Alt+CmdOrCtrl+G"))?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "layer.normalsCreate", "Crear mapa de normales…", None)?,
            &item(app, "layer.normalsImport", "Importar mapa de normales…", None)?,
            &item(app, "view.normals", "Ver normales", None)?,
            &item(app, "layer.normalsInvertY", "Invertir Y del mapa de normales", None)?,
            &item(app, "layer.normalsClear", "Borrar mapa de normales", None)?,
        ],
    )?;
    let frame = Submenu::with_items(
        app,
        "Frame",
        true,
        &[
            &item(app, "frame.new", "Nuevo frame", Some("Alt+N"))?,
            &item(app, "frame.newEmpty", "Nuevo frame vacío", Some("Alt+Shift+N"))?,
            &item(app, "frame.copy", "Copiar frame", None)?,
            &item(app, "frame.delete", "Borrar frame", None)?,
            &item(app, "frame.properties", "Duración del frame…", None)?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "tag.loop", "Sección de loop", None)?,
            &item(app, "tag.new", "Nueva etiqueta…", None)?,
            &item(app, "motion.open", "Movimiento…", None)?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "frame.play", "Reproducir", None)?,
        ],
    )?;
    let view = Submenu::with_items(
        app,
        "Ver",
        true,
        &[
            &item(app, "view.grids", "Rejillas", Some("CmdOrCtrl+'"))?,
            &item(app, "view.snap", "Ajustar a la rejilla", None)?,
            &item(app, "view.onion", "Papel cebolla", Some("F3"))?,
            &item(app, "view.thumbnails", "Miniaturas en la timeline", None)?,
            &item(app, "view.silhouette", "Silueta en negro", None)?,
            &item(app, "view.preview", "Vista previa", Some("F7"))?,
            &item(app, "view.tiled", "Modo mosaico", None)?,
            &item(app, "view.flip", "Vista en espejo", None)?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "view.zoomIn", "Acercar", Some("CmdOrCtrl+="))?,
            &item(app, "view.zoomOut", "Alejar", Some("CmdOrCtrl+-"))?,
            &item(app, "view.zoomFit", "Ajustar a la ventana", Some("CmdOrCtrl+0"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::fullscreen(app, Some("Pantalla completa"))?,
        ],
    )?;
    let ai = Submenu::with_items(
        app,
        "IA",
        true,
        &[
            &item(app, "ai.generate", "Generar con IA…", None)?,
            &item(app, "ai.chat", "Asistente de dibujo…", None)?,
            &PredefinedMenuItem::separator(app)?,
            &item(app, "ai.settings", "Proveedores de IA…", None)?,
        ],
    )?;
    let window = Submenu::with_items(app, "Ventana", true, &[&PredefinedMenuItem::minimize(app, Some("Minimizar"))?, &PredefinedMenuItem::maximize(app, Some("Zoom"))?])?;
    let help = Submenu::with_items(app, "Ayuda", true, &[
            &item(app, "view.palette", "Buscar un comando…", None)?,
            &item(app, "help.guide", "Primeros pasos", None)?,
            &item(app, "help.claude", "Usar SpriteFox con Claude (MCP)", None)?,
            &item(app, "help.shortcuts", "Atajos de teclado", Some("CmdOrCtrl+Alt+Shift+K"))?,
        ])?;
    Menu::with_items(app, &[&app_menu, &file, &edit, &select, &sprite, &layer, &frame, &view, &ai, &window, &help])
}

/// Lo que macOS ha pedido abrir (doble clic en el Finder, «Abrir con»…) y el
/// webview aún no ha recogido: al arrancar, llega antes de que escuche.
#[derive(Default)]
struct Opened(std::sync::Mutex<Vec<String>>);

#[tauri::command]
fn opened_take(opened: tauri::State<'_, Opened>) -> Vec<String> {
    std::mem::take(&mut *opened.0.lock().unwrap())
}

/// El webview contesta una llamada de Claude.
#[tauri::command]
fn mcp_reply(id: u64, reply: String) {
    mcp::reply(id, reply);
}

/// Lo que Ajustes necesita para explicar la conexión con Claude.
#[tauri::command]
fn mcp_info() -> serde_json::Value {
    let exe = std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    serde_json::json!({ "exe": exe, "port": mcp::bridge_port() })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    rename::adopt();
    tauri::Builder::default()
        .manage(Opened::default())
        .menu(build_menu)
        .on_menu_event(|app, event| {
            let id = event.id().as_ref().to_string();
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.emit("menu:command", id);
            }
        })
        .setup(|app| {
            let handle = app.handle().clone();
            let started = mcp::start_bridge(move |id, tool, args| {
                if let Some(w) = handle.get_webview_window("main") {
                    let _ = w.emit("mcp:call", serde_json::json!({ "id": id, "tool": tool, "args": args }));
                } else {
                    mcp::reply(id, serde_json::json!({ "error": "La ventana de SpriteFox está cerrada." }).to_string());
                }
            });
            if let Err(e) = started {
                eprintln!("SpriteFox: no se pudo abrir el puente con Claude: {e}");
            }
            // El ritmo de las copias de recuperación. Lo marca Rust porque, con la
            // ventana tapada, macOS congela los temporizadores del webview.
            let handle = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(4));
                if let Some(w) = handle.get_webview_window("main") {
                    let _ = w.emit("recovery:tick", ());
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![ai::ai_status, ai::ai_key_set, ai::ai_key_delete, ai::ai_consent_set, ai::ai_models, ai::ai_chat, ai::ai_image, ai::ai_cancel, clipboard::clipboard_image, clipboard::clipboard_copied, file_read, opened_take, file_sequence, file_write_atomic, folders::folder_places, folders::folder_list, folders::folder_create, folders::folder_check, reveal_in_finder, menu_set_state, menu_set_keys, mcp_reply, mcp_info, recovery::recovery_write, recovery::recovery_remove, recovery::recovery_list, recovery::recovery_read, recovery::recovery_discard, tablet::tablet_listen])
        .build(tauri::generate_context!())
        .expect("no se pudo arrancar SpriteFox")
        .run(|app, e| match e {
            RunEvent::Exit => mcp::stop_bridge(),
            #[cfg(target_os = "macos")]
            RunEvent::Opened { urls } => {
                let paths = urls.iter().filter_map(|u| u.to_file_path().ok()).map(|p| p.to_string_lossy().into_owned());
                app.state::<Opened>().0.lock().unwrap().extend(paths);
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.unminimize();
                    let _ = w.emit("files:opened", ());
                }
            }
            _ => {}
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_up_to_a_size() {
        let p = std::env::temp_dir().join(format!("spritefox-tope-{}", std::process::id()));
        fs::write(&p, [7; 10]).unwrap();
        let read = |max| file_read(p.to_string_lossy().into_owned(), max).is_ok();
        assert_eq!([read(None), read(Some(10)), read(Some(9))], [true, true, false]);
        fs::remove_file(&p).unwrap();
        assert!(!read(None) && !read(Some(10)));
    }

    #[test]
    fn finds_the_numbered_images_next_to_one() {
        let dir = std::env::temp_dir().join(format!("spritefox-secuencia-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        for n in ["nave-08.png", "nave-09.PNG", "nave-10.png", "nave-9.png", "nave-12.png", "nave-11.gif", "otra-11.png", "sola.png", "suelta-1.png"] {
            fs::write(dir.join(n), "").unwrap();
        }
        let seq = |n: &str| file_sequence(dir.join(n).to_string_lossy().into_owned()).iter().map(|p| p.rsplit('/').next().unwrap().to_string()).collect::<Vec<_>>();
        assert_eq!(seq("nave-09.PNG"), ["nave-08.png", "nave-09.PNG", "nave-10.png"]);
        assert_eq!(seq("nave-10.png"), ["nave-08.png", "nave-09.PNG", "nave-10.png"]);
        assert!(seq("nave-12.png").is_empty() && seq("sola.png").is_empty() && seq("suelta-1.png").is_empty() && seq("no-esta-5.png").is_empty());
        fs::remove_dir_all(&dir).unwrap();
    }
}
