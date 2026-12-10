//! Portapapeles de macOS: leer la imagen que se copió en otra app y dejar ahí
//! lo que se copia en SpriteFox.

use objc2::rc::Retained;
use objc2_app_kit::{
    NSBitmapImageFileType, NSBitmapImageRep, NSColorRenderingIntent, NSColorSpace, NSPasteboard, NSPasteboardTypeFileURL, NSPasteboardTypePNG,
    NSPasteboardTypeTIFF,
};
use objc2_foundation::{NSData, NSDictionary, NSURL};
use std::path::Path;
use std::sync::atomic::{AtomicIsize, Ordering};
use tauri::ipc::{InvokeBody, Request, Response};

/// Cómo estaba el portapapeles (su contador de cambios) al copiar en SpriteFox por
/// última vez: si sigue igual, lo último que se copió es de SpriteFox.
static MINE: AtomicIsize = AtomicIsize::new(-1);

const IMAGES: [&str; 9] = ["png", "jpg", "jpeg", "gif", "tif", "tiff", "bmp", "webp", "heic"];

/// La imagen como PNG. Una PNG sin perfil de color va tal cual; lo demás se
/// convierte a sRGB, que es como pinta SpriteFox.
fn to_png(data: &NSData) -> Option<Vec<u8>> {
    let bytes = data.to_vec();
    if bytes.starts_with(b"\x89PNG") {
        let head = bytes.windows(4).position(|c| c == b"IDAT").unwrap_or(bytes.len());
        if !bytes[..head].windows(4).any(|c| c == b"iCCP") {
            return Some(bytes);
        }
    }
    let rep = NSBitmapImageRep::imageRepWithData(data)?;
    let rep: Retained<NSBitmapImageRep> =
        rep.bitmapImageRepByConvertingToColorSpace_renderingIntent(&NSColorSpace::sRGBColorSpace(), NSColorRenderingIntent::Default).unwrap_or(rep);
    // SAFETY: sin propiedades, no hay nada de un tipo que no sea el suyo.
    unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) }.map(|d| d.to_vec())
}

/// La imagen del portapapeles, si la hay y no es de SpriteFox.
fn image(pb: &NSPasteboard, mine: isize) -> Option<Vec<u8>> {
    if pb.changeCount() == mine {
        return None;
    }
    // SAFETY: constantes de AppKit.
    let (file_url, png, tiff) = unsafe { (NSPasteboardTypeFileURL, NSPasteboardTypePNG, NSPasteboardTypeTIFF) };
    // Un archivo copiado en el Finder también trae su icono: vale el archivo.
    if let Some(url) = pb.stringForType(file_url) {
        let path = NSURL::URLWithString(&url)?.path()?.to_string();
        let ext = Path::new(&path).extension()?.to_str()?.to_lowercase();
        if !IMAGES.contains(&ext.as_str()) {
            return None;
        }
        return to_png(&NSData::with_bytes(&std::fs::read(&path).ok()?));
    }
    [png, tiff].into_iter().find_map(|t| pb.dataForType(t)).and_then(|d| to_png(&d))
}

fn put(pb: &NSPasteboard, png: &[u8]) {
    pb.clearContents();
    // SAFETY: constante de AppKit.
    pb.setData_forType(Some(&NSData::with_bytes(png)), unsafe { NSPasteboardTypePNG });
}

/// La imagen que se copió en otra app después de lo último que se copió en
/// SpriteFox, como PNG; vacío si no la hay.
#[tauri::command]
pub fn clipboard_image() -> Response {
    Response::new(image(&NSPasteboard::generalPasteboard(), MINE.load(Ordering::Relaxed)).unwrap_or_default())
}

/// Se ha copiado algo en SpriteFox. Con una PNG, queda también para las demás apps.
#[tauri::command]
pub fn clipboard_copied(request: Request<'_>) {
    let pb = NSPasteboard::generalPasteboard();
    if let InvokeBody::Raw(png) = request.body() {
        if !png.is_empty() {
            put(&pb, png);
        }
    }
    MINE.store(pb.changeCount(), Ordering::Relaxed);
}

#[cfg(test)]
mod tests {
    use super::*;
    use objc2_foundation::NSString;
    use spritefox_core::format::{decode_png, encode_png};

    /// Uno propio: los tests no tocan el portapapeles de verdad.
    fn board() -> Retained<NSPasteboard> {
        NSPasteboard::pasteboardWithUniqueName()
    }
    /// 2×1: rojo opaco y transparente.
    const PX: [u8; 8] = [255, 0, 0, 255, 0, 0, 0, 0];

    #[test]
    fn someone_elses_image_is_read_and_ours_is_not() {
        let pb = board();
        assert!(image(&pb, -1).is_none(), "vacío");
        let png = encode_png(&PX, 2, 1).unwrap();
        put(&pb, &png);
        assert_eq!(image(&pb, -1), Some(png.clone()));
        assert!(image(&pb, pb.changeCount()).is_none(), "lo copió SpriteFox");
        let mine = pb.changeCount();
        put(&pb, &png);
        assert!(image(&pb, mine).is_some(), "se copió otra cosa después");
    }

    #[test]
    fn tiff_becomes_png() {
        let pb = board();
        let rep = NSBitmapImageRep::imageRepWithData(&NSData::with_bytes(&encode_png(&PX, 2, 1).unwrap())).unwrap();
        let tiff = unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::TIFF, &NSDictionary::new()) }.unwrap();
        pb.clearContents();
        pb.setData_forType(Some(&tiff), unsafe { NSPasteboardTypeTIFF });
        let img = decode_png(&image(&pb, -1).unwrap()).unwrap();
        assert_eq!((img.width, img.height, img.data.as_slice()), (2, 1, PX.as_slice()));
    }

    #[test]
    fn a_copied_file_is_its_image_and_not_its_icon() {
        let dir = std::env::temp_dir().join(format!("spritefox clip ñ {}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let png = encode_png(&PX, 2, 1).unwrap();
        for (name, want) in [("a.png", true), ("notas.txt", false)] {
            let path = dir.join(name);
            std::fs::write(&path, &png).unwrap();
            let pb = board();
            pb.clearContents();
            // El icono que pone el Finder.
            pb.setData_forType(Some(&NSData::with_bytes(&encode_png(&[9; 4], 1, 1).unwrap())), unsafe { NSPasteboardTypePNG });
            let url = NSURL::fileURLWithPath(&NSString::from_str(path.to_str().unwrap()));
            pb.setString_forType(&url.absoluteString().unwrap(), unsafe { NSPasteboardTypeFileURL });
            assert_eq!(image(&pb, -1), want.then(|| png.clone()), "{name}");
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn other_things_are_not_images() {
        let pb = board();
        pb.clearContents();
        pb.setData_forType(Some(&NSData::with_bytes(b"hola")), unsafe { NSPasteboardTypeTIFF });
        assert!(image(&pb, -1).is_none());
    }
}
