//! Proveedores de IA. Cada uno traduce una petición común (`ChatReq`,
//! `ImageReq`) a su API y su respuesta de vuelta. Los pasos puros (construir la
//! petición, leer la respuesta) están separados de la red para probarlos.

use super::b64;
use super::error::{scrub, AiError, AiResult};
use super::http::{HttpReq, HttpResp, Io};
use serde_json::Value;
use std::time::Duration;

pub mod claude;
pub mod compat;
pub mod gemini;
pub mod kling;
pub mod openai;

pub const CHAT_TIMEOUT: Duration = Duration::from_secs(120);
pub const IMAGE_TIMEOUT: Duration = Duration::from_secs(240);
pub const MODELS_TIMEOUT: Duration = Duration::from_secs(30);
/// Lo máximo que se lee de una respuesta de texto y de una de imagen (JSON con base64).
pub const MAX_TEXT: usize = 4 << 20;
pub const MAX_IMAGE_JSON: usize = 40 << 20;
/// Lo máximo que puede pesar una imagen ya decodificada.
pub const MAX_IMAGE: usize = 24 << 20;

#[derive(Debug, Clone, Default)]
pub struct ChatReq {
    pub system: Option<String>,
    pub prompt: String,
    /// PNG.
    pub images: Vec<Vec<u8>>,
    /// Si hay esquema, la respuesta es JSON que lo cumple.
    pub schema: Option<Value>,
    pub max_tokens: u32,
}

#[derive(Debug, Clone, Default)]
pub struct ImageReq {
    pub prompt: String,
    /// PNG de partida.
    pub reference: Option<Vec<u8>>,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Caps {
    pub chat: bool,
    pub vision: bool,
    pub image: bool,
}

pub trait Provider {
    #[allow(dead_code)]
    fn id(&self) -> &'static str;
    fn caps(&self) -> Caps;

    fn chat_request(&self, key: &str, model: &str, req: &ChatReq) -> AiResult<HttpReq>;
    fn parse_chat(&self, body: &[u8]) -> AiResult<String>;
    fn image_request(&self, key: &str, model: &str, req: &ImageReq) -> AiResult<HttpReq>;
    /// PNG/JPEG/WebP en bruto, aún sin validar.
    fn parse_image(&self, body: &[u8]) -> AiResult<Vec<u8>>;
    fn models_request(&self, key: &str) -> AiResult<HttpReq>;
    fn parse_models(&self, body: &[u8]) -> AiResult<Vec<String>>;

    fn chat(&self, io: &mut dyn Io, key: &str, model: &str, req: &ChatReq) -> AiResult<String> {
        if !self.caps().chat {
            return Err(AiError::msg("Este proveedor no sirve para texto."));
        }
        if !req.images.is_empty() && !self.caps().vision {
            return Err(AiError::msg("Este proveedor no entiende imágenes."));
        }
        let r = self.chat_request(key, model, req)?;
        let resp = io.send(&r)?;
        check_status(&resp, key)?;
        self.parse_chat(&resp.body)
    }

    fn image(&self, io: &mut dyn Io, key: &str, model: &str, req: &ImageReq) -> AiResult<Vec<u8>> {
        if !self.caps().image {
            return Err(AiError::msg("Este proveedor no genera imágenes."));
        }
        let r = self.image_request(key, model, req)?;
        let resp = io.send(&r)?;
        check_status(&resp, key)?;
        let bytes = self.parse_image(&resp.body)?;
        validate_image(&bytes)?;
        Ok(bytes)
    }

    fn models(&self, io: &mut dyn Io, key: &str) -> AiResult<Vec<String>> {
        let r = self.models_request(key)?;
        let resp = io.send(&r)?;
        check_status(&resp, key)?;
        self.parse_models(&resp.body)
    }
}

/* ───────────── Ayudas comunes ───────────── */

/// El texto de error que manda el servidor, de donde suela estar.
fn server_message(body: &[u8]) -> Option<String> {
    let v: Value = serde_json::from_slice(body).ok()?;
    let v = if let Some(a) = v.as_array() { a.first()?.clone() } else { v };
    let e = v.get("error").unwrap_or(&v);
    e.as_str().or_else(|| e.get("message").and_then(Value::as_str)).or_else(|| v.get("message").and_then(Value::as_str)).map(str::to_string)
}

/// Traduce el estado HTTP a un mensaje claro. La clave nunca sale en él.
pub fn check_status(resp: &HttpResp, key: &str) -> AiResult<()> {
    let s = resp.status;
    if (200..300).contains(&s) {
        return Ok(());
    }
    if (300..400).contains(&s) {
        return Err(AiError::msg("El proveedor redirigió la petición a otro servidor. No se siguió para que tu clave no salga de allí."));
    }
    let detail = server_message(&resp.body).map(|m| scrub(&m, key)).filter(|m| !m.is_empty());
    let with = |base: &str| match &detail {
        Some(d) => format!("{base} Dice: «{d}»"),
        None => base.to_string(),
    };
    Err(AiError::Msg(match s {
        401 | 403 => "El proveedor rechazó la clave (401). Comprueba que es la correcta y que tiene permiso.".to_string(),
        429 => with("El proveedor limitó las peticiones o te quedaste sin saldo (429). Espera un poco o revisa tu plan."),
        500..=599 => format!("El servidor del proveedor falló ({s}). Inténtalo más tarde."),
        _ => with(&format!("El proveedor rechazó la petición ({s}).")),
    }))
}

/// ¿Qué imagen es? Solo estas se aceptan.
pub fn image_kind(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        Some("image/png")
    } else if b.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if b.len() > 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

pub fn validate_image(b: &[u8]) -> AiResult<()> {
    if b.len() > MAX_IMAGE {
        return Err(AiError::msg("La imagen que devolvió el proveedor es demasiado grande y se descartó."));
    }
    if image_kind(b).is_none() {
        return Err(AiError::msg("El proveedor no devolvió una imagen válida (no es PNG, JPEG ni WebP). No se cambió nada."));
    }
    Ok(())
}

pub fn data_url(png: &[u8]) -> String {
    format!("data:{};base64,{}", image_kind(png).unwrap_or("image/png"), b64::encode(png))
}

pub fn decode_b64_image(s: &str) -> AiResult<Vec<u8>> {
    let s = s.split_once(',').filter(|(h, _)| h.starts_with("data:")).map_or(s, |(_, d)| d);
    b64::decode(s).ok_or_else(|| AiError::msg("El proveedor devolvió una imagen mal codificada."))
}

pub fn json_body(body: &[u8]) -> AiResult<Value> {
    serde_json::from_slice(body).map_err(|_| AiError::msg("El proveedor devolvió algo que no es JSON."))
}

/// Un modelo no puede traer barras ni caracteres raros (va en una ruta o en un cuerpo).
pub fn check_model(model: &str) -> AiResult<()> {
    if model.is_empty() {
        return Err(AiError::msg("Elige un modelo en Ajustes › IA."));
    }
    if model.len() > 120 || !model.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ':' | '/' | '@')) || model.contains("..") {
        return Err(AiError::msg("El nombre del modelo tiene caracteres no válidos."));
    }
    Ok(())
}

/// Tamaño de generación: respeta la proporción pedida, con múltiplos de `mult`
/// y entre `min_px` y `max_px` píxeles en total.
pub fn fit_size(w: u32, h: u32, min_px: u64, max_px: u64, mult: u32) -> (u32, u32) {
    let (w, h) = (w.max(1) as f64, h.max(1) as f64);
    let target = (min_px as f64 * 1.6).min(max_px as f64);
    let k = (target / (w * h)).sqrt();
    let round = |v: f64| (((v / mult as f64).round() as u32).max(1)) * mult;
    let (mut a, mut b) = (round(w * k), round(h * k));
    while (a as u64 * b as u64) < min_px {
        a += mult;
        b += mult;
    }
    (a, b)
}

/// La relación de aspecto de una lista que más se parece.
pub fn nearest_ratio<'a>(w: u32, h: u32, options: &[&'a str]) -> &'a str {
    let want = (w.max(1) as f64 / h.max(1) as f64).ln();
    options
        .iter()
        .min_by(|a, b| {
            let d = |r: &str| {
                let (x, y) = r.split_once(':').unwrap();
                ((x.parse::<f64>().unwrap() / y.parse::<f64>().unwrap()).ln() - want).abs()
            };
            d(a).partial_cmp(&d(b)).unwrap()
        })
        .copied()
        .unwrap_or("1:1")
}

#[cfg(test)]
pub mod testing {
    use super::*;
    use std::collections::VecDeque;

    /// Red de mentira: guarda lo que se pide y contesta lo que se le deje.
    #[derive(Default)]
    pub struct MockIo {
        pub sent: Vec<HttpReq>,
        pub replies: VecDeque<HttpResp>,
    }

    impl MockIo {
        pub fn with(replies: Vec<(u16, &str)>) -> Self {
            MockIo { sent: vec![], replies: replies.into_iter().map(|(status, b)| HttpResp { status, body: b.as_bytes().to_vec() }).collect() }
        }
    }

    impl Io for MockIo {
        fn send(&mut self, req: &HttpReq) -> AiResult<HttpResp> {
            self.sent.push(req.clone());
            self.replies.pop_front().ok_or_else(|| AiError::msg("sin respuesta de prueba"))
        }
        fn nap(&mut self, _: Duration) -> bool {
            true
        }
        fn cancelled(&self) -> bool {
            false
        }
    }

    pub fn header<'a>(r: &'a HttpReq, name: &str) -> Option<&'a str> {
        r.headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }

    pub fn body(r: &HttpReq) -> Value {
        serde_json::from_slice(&r.body).unwrap()
    }

    pub const PNG: [u8; 12] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0];

    /// Los tres errores que toda API debe entenderse: 401, 429 y 500.
    pub fn assert_errors(p: &dyn Provider, key: &str, req: &ChatReq) {
        for (status, body, needle) in [
            (401, r#"{"error":{"message":"bad key CLAVE-MUY-SECRETA-9999"}}"#, "rechazó la clave"),
            (429, r#"{"error":{"message":"cuota agotada"}}"#, "429"),
            (500, "boom", "falló (500)"),
        ] {
            let mut io = MockIo::with(vec![(status, body)]);
            let e = p.chat(&mut io, key, "m", req).unwrap_err().text();
            assert!(e.contains(needle), "{status}: {e}");
            assert!(!e.contains(key) && !e.contains("MUY-SECRETA"), "la clave salió en el error: {e}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_mapping_never_leaks_the_key() {
        let key = "CLAVE-MUY-SECRETA-9999";
        let r = |s, b: &str| HttpResp { status: s, body: b.as_bytes().to_vec() };
        let e = check_status(&r(401, &format!(r#"{{"error":{{"message":"mala {key}"}}}}"#)), key).unwrap_err().text();
        assert!(e.contains("rechazó la clave") && !e.contains("SECRETA"), "{e}");
        let e = check_status(&r(400, &format!(r#"{{"error":{{"message":"x {key}"}}}}"#)), key).unwrap_err().text();
        assert!(e.contains("(400)") && !e.contains("SECRETA"), "{e}");
        assert!(check_status(&r(200, ""), key).is_ok());
        assert!(check_status(&r(302, ""), key).unwrap_err().text().contains("otro servidor"));
    }

    #[test]
    fn image_validation() {
        assert_eq!(image_kind(&testing::PNG), Some("image/png"));
        assert!(validate_image(b"<html>no soy una imagen</html>").unwrap_err().text().contains("no devolvió una imagen válida"));
        assert!(validate_image(&vec![0x89; MAX_IMAGE + 1]).unwrap_err().text().contains("demasiado grande"));
    }

    #[test]
    fn sizes_and_ratios() {
        let (w, h) = fit_size(64, 64, 655_360, 8_294_400, 16);
        assert!(w % 16 == 0 && h % 16 == 0 && (w as u64 * h as u64) >= 655_360 && w == h, "{w}x{h}");
        let (w, h) = fit_size(96, 32, 655_360, 8_294_400, 16);
        assert!((w as u64 * h as u64) >= 655_360 && w > h * 2, "{w}x{h}");
        assert_eq!(nearest_ratio(64, 64, &["1:1", "16:9"]), "1:1");
        assert_eq!(nearest_ratio(160, 90, &["1:1", "16:9", "9:16"]), "16:9");
    }

    #[test]
    fn models_are_checked() {
        assert!(check_model("gpt-image-2.6-flare").is_ok());
        assert!(check_model("").is_err() && check_model("a b").is_err() && check_model("../x").is_err() && check_model("a?b=1").is_err());
    }
}
