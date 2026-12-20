//! Kling AI: solo imágenes. La API es asíncrona: se crea una tarea, se consulta
//! hasta que termina y se baja la imagen de la dirección que devuelve (esa
//! descarga va SIN la clave).
//! https://kling.ai/document-api/api/image/3-0-omni/image-generation

use super::*;
use serde_json::json;

pub const HOST: &str = "https://api-singapore.klingai.com";
const RATIOS: [&str; 8] = ["16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3", "21:9"];
const POLL_EVERY: Duration = Duration::from_secs(2);
const POLL_MAX: u32 = 90;

pub struct Kling {
    pub base: String,
    pub poll_every: Duration,
}

impl Kling {
    pub fn new() -> Self {
        Kling { base: HOST.into(), poll_every: POLL_EVERY }
    }
    fn req(&self, method: &'static str, path: &str, key: &str) -> HttpReq {
        HttpReq::new(method, format!("{}{}", self.base, path)).header("authorization", format!("Bearer {key}"))
    }
    fn check_code(v: &Value, key: &str) -> AiResult<()> {
        match v["code"].as_i64() {
            Some(0) | None => Ok(()),
            Some(c) => Err(AiError::Msg(format!("Kling rechazó la petición ({c}). {}", scrub(v["message"].as_str().unwrap_or(""), key)).trim().to_string())),
        }
    }
}

impl Provider for Kling {
    fn id(&self) -> &'static str {
        "kling"
    }
    fn caps(&self) -> Caps {
        Caps { chat: false, vision: false, image: true }
    }

    fn chat_request(&self, _: &str, _: &str, _: &ChatReq) -> AiResult<HttpReq> {
        Err(AiError::msg("Kling solo genera imágenes."))
    }
    fn parse_chat(&self, _: &[u8]) -> AiResult<String> {
        Err(AiError::msg("Kling solo genera imágenes."))
    }

    /// El modelo va en la ruta (`kling-3.0`).
    fn image_request(&self, key: &str, model: &str, req: &ImageReq) -> AiResult<HttpReq> {
        if model.is_empty() || !model.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-') {
            return Err(AiError::msg("El modelo de Kling tiene que ser algo como «kling-3.0»."));
        }
        let mut contents = vec![json!({"type": "prompt", "text": req.prompt.chars().take(2500).collect::<String>()})];
        if let Some(r) = &req.reference {
            contents.push(json!({"type": "refer_image", "url": b64::encode(r)}));
        }
        let body = json!({
            "contents": contents,
            "settings": {"result_type": "single", "n": 1, "resolution": "1k", "aspect_ratio": nearest_ratio(req.width, req.height, &RATIOS)},
        });
        Ok(self.req("POST", &format!("/image-generation/{model}"), key).json(&body).timeout(CHAT_TIMEOUT).max(MAX_TEXT))
    }

    fn parse_image(&self, _: &[u8]) -> AiResult<Vec<u8>> {
        Err(AiError::msg("Kling devuelve una tarea, no una imagen."))
    }

    /// Crear, esperar, descargar.
    fn image(&self, io: &mut dyn Io, key: &str, model: &str, req: &ImageReq) -> AiResult<Vec<u8>> {
        let create = self.image_request(key, model, req)?;
        let resp = io.send(&create)?;
        check_status(&resp, key)?;
        let v = json_body(&resp.body)?;
        Self::check_code(&v, key)?;
        let id = v["data"]["id"].as_str().filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')).ok_or_else(|| AiError::msg("Kling no devolvió el número de tarea."))?.to_string();

        for _ in 0..POLL_MAX {
            if !io.nap(self.poll_every) {
                return Err(AiError::Cancelled);
            }
            let q = io.send(&self.req("GET", &format!("/tasks?task_ids={id}"), key).max(MAX_TEXT))?;
            check_status(&q, key)?;
            let v = json_body(&q.body)?;
            Self::check_code(&v, key)?;
            let t = &v["data"][0];
            match t["status"].as_str() {
                Some("succeeded") => {
                    let url = t["outputs"].as_array().into_iter().flatten().find(|o| o["type"] == "image").and_then(|o| o["url"].as_str()).ok_or_else(|| AiError::msg("Kling terminó sin ninguna imagen."))?;
                    // La descarga NO lleva la clave: la dirección es de otro servidor (su CDN).
                    super::super::http::check_url(url).map_err(|_| AiError::msg("Kling devolvió una dirección de descarga no válida."))?;
                    if super::super::http::parse_origin(url).map(|o| o.scheme != "https").unwrap_or(true) {
                        return Err(AiError::msg("Kling devolvió una dirección de descarga que no es https."));
                    }
                    let dl = io.send(&HttpReq::new("GET", url).max(MAX_IMAGE_JSON).header("accept", "image/*"))?;
                    check_status(&dl, key)?;
                    validate_image(&dl.body)?;
                    return Ok(dl.body);
                }
                Some("failed") => return Err(AiError::Msg(format!("Kling no pudo generar la imagen. {}", scrub(t["message"].as_str().unwrap_or(""), key)).trim().to_string())),
                _ => {}
            }
        }
        Err(AiError::Timeout)
    }

    fn models_request(&self, _: &str) -> AiResult<HttpReq> {
        Err(AiError::msg("Kling no tiene lista de modelos."))
    }
    fn parse_models(&self, _: &[u8]) -> AiResult<Vec<String>> {
        Ok(vec!["kling-3.0".into()])
    }
    fn models(&self, _: &mut dyn Io, _: &str) -> AiResult<Vec<String>> {
        Ok(vec!["kling-3.0".into()])
    }
}

#[cfg(test)]
mod tests {
    use super::testing::*;
    use super::*;

    fn req() -> ImageReq {
        ImageReq { prompt: "zorro".into(), reference: Some(PNG.to_vec()), width: 64, height: 64 }
    }

    #[test]
    fn a1_exact_create_request() {
        let r = Kling::new().image_request("K-1", "kling-3.0", &req()).unwrap();
        assert_eq!((r.method, r.url.as_str()), ("POST", "https://api-singapore.klingai.com/image-generation/kling-3.0"));
        assert_eq!(header(&r, "authorization"), Some("Bearer K-1"));
        assert_eq!(
            body(&r),
            json!({"contents": [{"type": "prompt", "text": "zorro"}, {"type": "refer_image", "url": b64::encode(&PNG)}],
                   "settings": {"result_type": "single", "n": 1, "resolution": "1k", "aspect_ratio": "1:1"}})
        );
        assert!(Kling::new().image_request("K", "../x", &req()).is_err());
    }

    #[test]
    fn a1_full_flow_and_the_download_has_no_key() {
        let png = String::from_utf8(PNG.to_vec()).unwrap_or_default();
        let _ = png;
        let mut io = MockIo::with(vec![
            (200, r#"{"code":0,"message":"SUCCEED","data":{"id":"t-1","status":"submitted"}}"#),
            (200, r#"{"code":0,"data":[{"id":"t-1","status":"processing"}]}"#),
            (200, r#"{"code":0,"data":[{"id":"t-1","status":"succeeded","outputs":[{"type":"image","url":"https://cdn.example.com/a.png"}]}]}"#),
        ]);
        io.replies.push_back(HttpResp { status: 200, body: PNG.to_vec() });
        let mut k = Kling::new();
        k.poll_every = Duration::from_millis(1);
        assert_eq!(k.image(&mut io, "K-1", "kling-3.0", &req()).unwrap(), PNG);
        assert_eq!(io.sent[1].url, "https://api-singapore.klingai.com/tasks?task_ids=t-1");
        assert_eq!(header(&io.sent[1], "authorization"), Some("Bearer K-1"));
        assert_eq!(io.sent[3].url, "https://cdn.example.com/a.png");
        assert!(io.sent[3].headers.iter().all(|(k, _)| !k.eq_ignore_ascii_case("authorization")), "la descarga no lleva la clave");
    }

    #[test]
    fn a1_errors() {
        let k = Kling::new();
        for s in [401, 429, 500] {
            assert!(k.image(&mut MockIo::with(vec![(s, "{}")]), "K-LARGA-123456", "kling-3.0", &req()).is_err());
        }
        let mut io = MockIo::with(vec![(200, r#"{"code":1001,"message":"auth failed K-LARGA-123456"}"#)]);
        let e = k.image(&mut io, "K-LARGA-123456", "kling-3.0", &req()).unwrap_err().text();
        assert!(e.contains("1001") && !e.contains("LARGA"), "{e}");
        let mut io = MockIo::with(vec![(200, r#"{"code":0,"data":{"id":"t"}}"#), (200, r#"{"code":0,"data":[{"status":"failed","message":"contenido no permitido"}]}"#)]);
        let mut k2 = Kling::new();
        k2.poll_every = Duration::from_millis(1);
        assert!(k2.image(&mut io, "K", "kling-3.0", &req()).unwrap_err().text().contains("contenido no permitido"));
        // Descarga que no es https o que no es una imagen.
        let ok = |url: &str| {
            let mut io = MockIo::with(vec![(200, r#"{"code":0,"data":{"id":"t"}}"#)]);
            io.replies.push_back(HttpResp { status: 200, body: format!(r#"{{"code":0,"data":[{{"status":"succeeded","outputs":[{{"type":"image","url":"{url}"}}]}}]}}"#).into_bytes() });
            io.replies.push_back(HttpResp { status: 200, body: b"<html>no".to_vec() });
            let mut k = Kling::new();
            k.poll_every = Duration::from_millis(1);
            k.image(&mut io, "K", "kling-3.0", &req()).unwrap_err().text()
        };
        assert!(ok("http://localhost:9/a.png").contains("no es https"));
        assert!(ok("https://cdn.example.com/a.png").contains("no devolvió una imagen válida"));
    }
}
