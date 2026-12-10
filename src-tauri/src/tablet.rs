//! Presión de las tabletas gráficas. WKWebView da el lápiz por un ratón y no
//! cuenta cuánto se aprieta; AppKit sí lo sabe. Mientras la interfaz lo pida,
//! se mira cada evento de ratón que venga de una tableta y se le manda la
//! presión, justo antes de que el evento le llegue a ella. Los eventos siguen
//! su camino sin cambios.

use block2::RcBlock;
use objc2::MainThreadMarker;
use objc2_app_kit::{NSEvent, NSEventMask, NSEventSubtype, NSEventType};
use std::ptr::NonNull;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Once;
use tauri::{AppHandle, Emitter, Manager};

static ON: AtomicBool = AtomicBool::new(false);

/// ¿Es de un lápiz? El ratón y el trackpad también dicen una presión, que no vale.
/// `subtype` solo se puede preguntar a los eventos de ratón.
fn from_pen(kind: NSEventType, subtype: impl Fn() -> NSEventSubtype) -> bool {
    match kind {
        NSEventType::TabletPoint => true,
        NSEventType::LeftMouseDown | NSEventType::LeftMouseDragged | NSEventType::RightMouseDown | NSEventType::RightMouseDragged => {
            subtype() == NSEventSubtype::TabletPoint
        }
        _ => false,
    }
}

/// Dónde está el lápiz (en puntos, desde la esquina de arriba a la izquierda
/// de la ventana) y cuánto aprieta, de 0 a 1.
fn reading(e: &NSEvent) -> Option<(f64, f64, f32)> {
    if !from_pen(e.r#type(), || e.subtype()) {
        return None;
    }
    let height = e.window(MainThreadMarker::new()?)?.contentView()?.frame().size.height;
    let at = e.locationInWindow();
    Some((at.x, height - at.y, e.pressure().clamp(0.0, 1.0)))
}

fn watch(app: AppHandle) {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        let block = RcBlock::new(move |e: NonNull<NSEvent>| -> *mut NSEvent {
            if ON.load(Ordering::Relaxed) {
                // SAFETY: AppKit da un evento válido mientras dura la llamada.
                if let Some(pen) = reading(unsafe { e.as_ref() }) {
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.emit("tablet:pen", pen);
                    }
                }
            }
            e.as_ptr()
        });
        let mask = NSEventMask::LeftMouseDown | NSEventMask::LeftMouseDragged | NSEventMask::RightMouseDown | NSEventMask::RightMouseDragged | NSEventMask::TabletPoint;
        // SAFETY: el bloque devuelve el mismo evento que recibe.
        let monitor = unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(mask, &block) };
        // Dura lo que la app.
        std::mem::forget(monitor);
    });
}

/// La interfaz empieza o deja de escuchar la presión.
#[tauri::command]
pub fn tablet_listen(app: AppHandle, on: bool) -> Result<(), String> {
    ON.store(on, Ordering::Relaxed);
    if on {
        let handle = app.clone();
        app.run_on_main_thread(move || watch(handle)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_pen_has_pressure() {
        let pen = || NSEventSubtype::TabletPoint;
        for kind in [NSEventType::LeftMouseDown, NSEventType::LeftMouseDragged, NSEventType::RightMouseDown, NSEventType::RightMouseDragged] {
            assert!(from_pen(kind, pen));
            // Ratón (0) y trackpad (3).
            assert!(!from_pen(kind, || NSEventSubtype(0)));
            assert!(!from_pen(kind, || NSEventSubtype(3)));
        }
        // A estos no se les pregunta el subtipo: AppKit lanzaría una excepción.
        let never = || -> NSEventSubtype { panic!("no se pregunta") };
        assert!(from_pen(NSEventType::TabletPoint, never));
        assert!(!from_pen(NSEventType::KeyDown, never));
        assert!(!from_pen(NSEventType::TabletProximity, never));
    }
}
