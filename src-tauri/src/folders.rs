//! Las carpetas, para abrir y guardar: sitios, qué hay en una, crear otra
//! y qué se va a reemplazar. Los archivos los escribe `file_write_atomic`.
//!
//! Las órdenes son asíncronas: un disco de red puede tardar, y la primera vez
//! que se mira en Documentos o en el Escritorio, macOS pide permiso.

use serde::Serialize;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

#[derive(Serialize, Debug, PartialEq)]
pub struct Place {
    name: String,
    path: String,
    kind: &'static str,
}

#[derive(Serialize, Debug, Default, PartialEq)]
pub struct Contents {
    folders: Vec<String>,
    files: Vec<String>,
}

fn absolute(path: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(path);
    if p.is_absolute() { Ok(p) } else { Err("la ruta debe ser absoluta".into()) }
}

fn describe(e: std::io::Error, p: &Path) -> String {
    let name = p.file_name().map_or_else(|| p.to_string_lossy(), |n| n.to_string_lossy());
    match e.kind() {
        ErrorKind::NotFound | ErrorKind::NotADirectory => format!("La carpeta {name} ya no existe. Elige otra."),
        ErrorKind::PermissionDenied => format!("No hay permiso para usar la carpeta {name}. Elige otra o dáselo a SpriteFox en Ajustes del Sistema › Privacidad y seguridad › Archivos y carpetas."),
        ErrorKind::ReadOnlyFilesystem => format!("En {name} no se puede escribir. Elige otra carpeta."),
        ErrorKind::StorageFull => "El disco está lleno. Libera espacio y vuelve a intentarlo.".into(),
        _ => format!("No se pudo usar la carpeta {name}: {e}."),
    }
}

fn hidden(entry: &fs::DirEntry) -> bool {
    if entry.file_name().to_string_lossy().starts_with('.') {
        return true;
    }
    #[cfg(target_os = "macos")]
    {
        use std::os::macos::fs::MetadataExt;
        const UF_HIDDEN: u32 = 0x8000;
        if entry.metadata().is_ok_and(|m| m.st_flags() & UF_HIDDEN != 0) {
            return true;
        }
    }
    false
}

/// Dónde se suelen tener las cosas: lo del usuario y los discos.
#[tauri::command(async)]
pub fn folder_places() -> Vec<Place> {
    let home = std::env::var_os("HOME").map(PathBuf::from).filter(|h| h.is_absolute());
    places(home.as_deref(), Path::new("/Volumes"))
}

fn places(home: Option<&Path>, volumes: &Path) -> Vec<Place> {
    let place = |name: String, path: &Path, kind| Some(Place { name, path: path.to_str()?.into(), kind });
    let mut out = Vec::new();
    if let Some(home) = home {
        out.extend(place("Inicio".into(), home, "home"));
        for (name, dir, kind) in [("Escritorio", "Desktop", "desktop"), ("Documentos", "Documents", "documents"), ("Descargas", "Downloads", "downloads"), ("iCloud Drive", "Library/Mobile Documents/com~apple~CloudDocs", "cloud")] {
            let p = home.join(dir);
            if p.is_dir() {
                out.extend(place(name.into(), &p, kind));
            }
        }
    }
    let mut disks: Vec<_> = fs::read_dir(volumes).into_iter().flatten().flatten().filter(|e| !hidden(e)).collect();
    disks.sort_by_key(|e| e.file_name());
    for d in disks {
        // El del sistema es un enlace a la raíz.
        let path = fs::canonicalize(d.path()).unwrap_or_else(|_| d.path());
        if path.is_dir() {
            out.extend(place(d.file_name().to_string_lossy().into_owned(), &path, "disk"));
        }
    }
    out
}

/// Lo que hay en una carpeta, sin los ocultos y sin ordenar.
#[tauri::command(async)]
pub fn folder_list(path: String) -> Result<Contents, String> {
    let dir = absolute(&path)?;
    let mut out = Contents::default();
    for e in fs::read_dir(&dir).map_err(|e| describe(e, &dir))?.flatten() {
        let Ok(name) = e.file_name().into_string() else { continue };
        if hidden(&e) {
            continue;
        }
        // Los enlaces cuentan como aquello a lo que llevan.
        let is_dir = e.path().is_dir();
        // Las apps son carpetas, pero no para guardar dentro.
        if is_dir && !name.to_lowercase().ends_with(".app") {
            out.folders.push(name);
        } else {
            out.files.push(name);
        }
    }
    Ok(out)
}

/// Crea una carpeta (solo la última de la ruta).
#[tauri::command(async)]
pub fn folder_create(path: String) -> Result<(), String> {
    let dir = absolute(&path)?;
    fs::create_dir(&dir).map_err(|e| match e.kind() {
        ErrorKind::AlreadyExists => "Ya hay algo con ese nombre.".into(),
        _ => describe(e, dir.parent().unwrap_or(&dir)),
    })
}

/// Antes de guardar: si en la carpeta se puede escribir y qué hay ya con esos
/// nombres («file», «folder» o nada).
#[tauri::command(async)]
pub fn folder_check(path: String, names: Vec<String>) -> Result<Vec<Option<&'static str>>, String> {
    let dir = absolute(&path)?;
    if names.iter().any(|n| n.is_empty() || n.contains('/')) {
        return Err("nombre no válido".into());
    }
    // Los permisos no lo dicen todo (macOS puede negarlo aparte): se prueba.
    let probe = dir.join(format!(".spritefox-{}.tmp", std::process::id()));
    fs::File::create(&probe).map_err(|e| describe(e, &dir))?;
    let _ = fs::remove_file(&probe);
    let kind = |n: &String| {
        let p = dir.join(n);
        // Un enlace roto también ocupa el nombre.
        fs::symlink_metadata(&p).ok().map(|_| if p.is_dir() { "folder" } else { "file" })
    };
    Ok(names.iter().map(kind).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Temp(PathBuf);
    impl Temp {
        fn new(name: &str) -> Temp {
            let dir = std::env::temp_dir().join(format!("spritefox-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            Temp(dir)
        }
        fn at(&self, name: &str) -> String {
            self.0.join(name).to_string_lossy().into_owned()
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn lists_a_folder_without_the_hidden() {
        let t = Temp::new("lista");
        for d in ["juego", ".git", "Otra.app"] {
            fs::create_dir(t.at(d)).unwrap();
        }
        for f in ["héroe.png", ".DS_Store"] {
            fs::write(t.at(f), "").unwrap();
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(t.at("juego"), t.at("enlace")).unwrap();
            std::os::unix::fs::symlink(t.at("nada"), t.at("roto")).unwrap();
        }
        let mut c = folder_list(t.at("")).unwrap();
        c.folders.sort();
        c.files.sort();
        assert_eq!((c.folders, c.files), (vec!["enlace".to_string(), "juego".into()], vec!["Otra.app".to_string(), "héroe.png".into(), "roto".into()]));
        assert!(folder_list(t.at("nada")).unwrap_err().contains("nada ya no existe"));
        assert!(folder_list(t.at("héroe.png")).unwrap_err().contains("ya no existe"));
        assert!(folder_list("juego".into()).is_err() && folder_list("".into()).is_err(), "solo rutas absolutas");
    }

    #[test]
    fn creates_folders() {
        let t = Temp::new("crear");
        folder_create(t.at("nueva")).unwrap();
        assert!(t.0.join("nueva").is_dir());
        assert_eq!(folder_create(t.at("nueva")).unwrap_err(), "Ya hay algo con ese nombre.");
        assert!(folder_create(t.at("no/está")).unwrap_err().contains("no ya no existe"));
        assert!(folder_create("suelta".into()).is_err());
    }

    #[test]
    fn says_what_would_be_replaced() {
        let t = Temp::new("existe");
        fs::write(t.at("a.png"), "").unwrap();
        fs::create_dir(t.at("b.png")).unwrap();
        let check = |dir: String, names: &[&str]| folder_check(dir, names.iter().map(|n| n.to_string()).collect());
        assert_eq!(check(t.at(""), &["a.png", "b.png", "c.png"]).unwrap(), [Some("file"), Some("folder"), None]);
        assert_eq!(fs::read_dir(&t.0).unwrap().count(), 2, "la prueba de escritura no deja nada");
        assert!(check(t.at("nada"), &["a.png"]).unwrap_err().contains("ya no existe"));
        assert!(check(t.at(""), &["../a.png"]).is_err() && check("x".into(), &["a.png"]).is_err());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let locked = t.at("cerrada");
            fs::create_dir(&locked).unwrap();
            fs::set_permissions(&locked, fs::Permissions::from_mode(0o500)).unwrap();
            assert!(check(locked, &["a.png"]).unwrap_err().contains("No hay permiso"));
        }
    }

    #[test]
    fn the_usual_places() {
        let t = Temp::new("sitios");
        for d in ["casa/Desktop", "casa/Downloads", "casa/Library/Mobile Documents/com~apple~CloudDocs", "discos/Pendrive"] {
            fs::create_dir_all(t.at(d)).unwrap();
        }
        let got = places(Some(Path::new(&t.at("casa"))), Path::new(&t.at("discos")));
        assert_eq!(got.iter().map(|p| (p.name.as_str(), p.kind)).collect::<Vec<_>>(), [("Inicio", "home"), ("Escritorio", "desktop"), ("Descargas", "downloads"), ("iCloud Drive", "cloud"), ("Pendrive", "disk")]);
        assert!(got.iter().all(|p| p.path.starts_with('/')));
        assert!(places(None, Path::new(&t.at("no"))).is_empty());
    }
}
