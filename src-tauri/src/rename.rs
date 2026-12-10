//! La app se llamaba pxed. La primera vez que se abre con su nombre de ahora,
//! los ajustes, los pinceles, las paletas y las copias de recuperación de
//! antes se copian a su sitio nuevo; los de antes se quedan donde estaban.

use crate::mcp::IDENTIFIER;
use std::path::Path;
use std::{fs, io};

const OLD: &str = "app.pxed.editor";

/// Antes de abrir la ventana: el webview ya tiene que encontrarlos.
pub fn adopt() {
    if let (true, Some(home)) = (cfg!(target_os = "macos"), std::env::var_os("HOME")) {
        adopt_in(&Path::new(&home).join("Library"));
    }
}

fn adopt_in(library: &Path) {
    for place in ["WebKit", "Application Support"] {
        let (old, new) = (library.join(place).join(OLD), library.join(place).join(IDENTIFIER));
        if !old.is_dir() || new.exists() {
            continue;
        }
        // Con otro nombre hasta tenerlo todo: a medias no cuenta.
        let part = new.with_extension(format!("part-{}", std::process::id()));
        if let Err(e) = copy(&old, &part).and_then(|_| fs::rename(&part, &new)) {
            eprintln!("SpriteFox: no se pudieron traer los datos de antes: {e}");
            let _ = fs::remove_dir_all(&part);
        }
    }
}

fn copy(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for e in fs::read_dir(from)? {
        let (e, kind) = e.and_then(|e| e.file_type().map(|k| (e, k)))?;
        let name = e.path();
        let target = match name.extension() {
            Some(x) if x == "pxed" => to.join(e.file_name()).with_extension("spritefox"),
            _ => to.join(e.file_name()),
        };
        if kind.is_dir() {
            copy(&e.path(), &target)?;
        } else if kind.is_file() && e.file_name() != "claude-bridge.json" {
            fs::copy(e.path(), target)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_data_is_copied_once() {
        let lib = std::env::temp_dir().join(format!("spritefox-rename-{}", std::process::id()));
        let old = lib.join("Application Support").join(OLD);
        fs::create_dir_all(old.join("recovery/1-2")).unwrap();
        fs::write(old.join("recovery/1-2/a.pxed"), b"copia").unwrap();
        fs::write(old.join("claude-bridge.json"), b"{}").unwrap();
        adopt_in(&lib);
        let new = lib.join("Application Support").join(IDENTIFIER);
        assert_eq!(fs::read(new.join("recovery/1-2/a.spritefox")).unwrap(), b"copia");
        assert!(!new.join("claude-bridge.json").exists());
        assert!(old.join("recovery/1-2/a.pxed").exists());
        // Otra vez no: lo que haya en el sitio nuevo se respeta.
        fs::write(old.join("recovery/1-2/b.pxed"), b"x").unwrap();
        adopt_in(&lib);
        assert!(!new.join("recovery/1-2/b.spritefox").exists());
        fs::remove_dir_all(&lib).unwrap();
    }
}
