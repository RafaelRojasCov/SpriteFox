//! Servidor compatible con OpenAI (Ollama, OpenRouter, LM Studio…): URL propia.
//! Usa `/chat/completions`, `/images/generations` y `/models` bajo la URL base
//! que dé la persona (p. ej. `https://openrouter.ai/api/v1` o
//! `http://localhost:11434/v1`). La clave es opcional.

use super::*;
use serde_json::json;

#[derive(Debug)]
pub struct Compat {
    pub base: String,
}

impl Compat {
    /// La URL base se valida aquí: https, o http solo en este equipo.
    pub fn new(base: &str) -> AiResult<Self> {
        let base = base.trim().trim_end_matches('/').to_string();
        super::super::http::check_url(&base).map_err(AiError::Msg)?;
        if base.contains('?') || base.contains('#') {
            return Err(AiError::msg("La dirección no puede llevar «?» ni «#»."));
        }
        Ok(Compat { base })
    }
    fn req(&self, method: &'static str, path: &str, key: &str) -> HttpReq {
        let r = HttpReq::new(method, format!("{}{}", self.base, path));
        if key.is_empty() { r } else { r.header("authorization", format!("Bearer {key}")) }
    }
}

impl Provider for Compat {
    fn id(&self) -> &'static str {
        "custom"
    }
    fn caps(&self) -> Caps {
        Caps { chat: true, vision: true, image: true }
    }

    fn chat_request(&self, key: &str, model: &str, req: &ChatReq) -> AiResult<HttpReq> {
        check_model(model)?;
        let mut messages = Vec::new();
        if let Some(s) = &req.system {
            messages.push(json!({"role": "system", "content": s}));
        }
        let content = if req.images.is_empty() {
            json!(req.prompt)
        } else {
            let mut c = vec![json!({"type": "text", "text": req.prompt})];
            c.extend(req.images.iter().map(|i| json!({"type": "image_url", "image_url": {"url": data_url(i)}})));
            json!(c)
        };
        messages.push(json!({"role": "user", "content": content}));
        let mut body = json!({"model": model, "messages": messages, "max_tokens": req.max_tokens.clamp(16, 32_000)});
        if let Some(s) = &req.schema {
            body["response_format"] = json!({"type": "json_schema", "json_schema": {"name": "respuesta", "schema": s, "strict": false}});
        }
        Ok(self.req("POST", "/chat/completions", key).json(&body).timeout(CHAT_TIMEOUT).max(MAX_TEXT))
    }

    fn parse_chat(&self, body: &[u8]) -> AiResult<String> {
        let v = json_body(body)?;
        let c = &v["choices"][0];
        let text = c["message"]["content"].as_str().unwrap_or("");
        if text.is_empty() {
            return Err(AiError::msg(if c["finish_reason"] == "length" { "La respuesta se cortó por ser demasiado larga. Pide algo más pequeño." } else { "El modelo no devolvió texto." }));
        }
        Ok(text.to_string())
    }

    fn image_request(&self, key: &str, model: &str, req: &ImageReq) -> AiResult<HttpReq> {
        check_model(model)?;
        if req.reference.is_some() {
            return Err(AiError::msg("Este servidor no admite partir de una imagen. Desactiva «Partir de la capa actual»."));
        }
        let size = if req.width > req.height * 5 / 4 { "1536x1024" } else if req.height > req.width * 5 / 4 { "1024x1536" } else { "1024x1024" };
        let body = json!({"model": model, "prompt": req.prompt, "n": 1, "size": size, "response_format": "b64_json"});
        Ok(self.req("POST", "/images/generations", key).json(&body).timeout(IMAGE_TIMEOUT).max(MAX_IMAGE_JSON))
    }

    fn parse_image(&self, body: &[u8]) -> AiResult<Vec<u8>> {
        let v = json_body(body)?;
        match v["data"][0]["b64_json"].as_str() {
            Some(s) => decode_b64_image(s),
            None => Err(AiError::msg("El servidor no devolvió ninguna imagen (tiene que admitir b64_json).")),
        }
    }

    fn models_request(&self, key: &str) -> AiResult<HttpReq> {
        Ok(self.req("GET", "/models", key).timeout(MODELS_TIMEOUT).max(MAX_TEXT))
    }
    fn parse_models(&self, body: &[u8]) -> AiResult<Vec<String>> {
        let v = json_body(body)?;
        Ok(v["data"].as_array().into_iter().flatten().filter_map(|m| m["id"].as_str().map(str::to_string)).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::testing::*;
    use super::*;

    fn chat() -> ChatReq {
        ChatReq { system: Some("sé breve".into()), prompt: "di hola".into(), images: vec![PNG.to_vec()], schema: Some(json!({"type": "object"})), max_tokens: 500 }
    }

    #[test]
    fn a3_url_policy() {
        assert!(Compat::new("https://openrouter.ai/api/v1/").is_ok());
        assert!(Compat::new("http://localhost:11434/v1").is_ok());
        assert!(Compat::new("http://127.0.0.1:1234/v1").is_ok());
        assert!(Compat::new("http://ejemplo.com/v1").unwrap_err().text().contains("https://"));
        assert!(Compat::new("http://192.168.1.5:11434/v1").is_err());
        assert!(Compat::new("https://usuario:clave@ejemplo.com/v1").is_err());
        assert!(Compat::new("https://ejemplo.com/v1?x=1").is_err());
    }

    #[test]
    fn a1_exact_requests() {
        let p = Compat::new("http://localhost:11434/v1/").unwrap();
        let r = p.chat_request("K-1", "llama3.2-vision:11b", &chat()).unwrap();
        assert_eq!((r.method, r.url.as_str()), ("POST", "http://localhost:11434/v1/chat/completions"));
        assert_eq!(header(&r, "authorization"), Some("Bearer K-1"));
        assert_eq!(
            body(&r),
            json!({
                "model": "llama3.2-vision:11b", "max_tokens": 500,
                "messages": [
                    {"role": "system", "content": "sé breve"},
                    {"role": "user", "content": [{"type": "text", "text": "di hola"}, {"type": "image_url", "image_url": {"url": format!("data:image/png;base64,{}", b64::encode(&PNG))}}]}],
                "response_format": {"type": "json_schema", "json_schema": {"name": "respuesta", "schema": {"type": "object"}, "strict": false}}
            })
        );
        // Sin clave (Ollama): sin cabecera de autorización.
        assert_eq!(header(&p.chat_request("", "m", &chat()).unwrap(), "authorization"), None);
        let r = p.image_request("K", "m", &ImageReq { prompt: "zorro".into(), width: 64, height: 64, reference: None }).unwrap();
        assert_eq!(r.url, "http://localhost:11434/v1/images/generations");
        assert_eq!(body(&r), json!({"model": "m", "prompt": "zorro", "n": 1, "size": "1024x1024", "response_format": "b64_json"}));
        assert!(p.image_request("K", "m", &ImageReq { reference: Some(PNG.to_vec()), ..Default::default() }).is_err());
    }

    #[test]
    fn a1_responses_and_errors() {
        let p = Compat::new("https://openrouter.ai/api/v1").unwrap();
        let ok = r#"{"choices":[{"message":{"role":"assistant","content":"{\"a\":1}"},"finish_reason":"stop"}]}"#;
        assert_eq!(p.chat(&mut MockIo::with(vec![(200, ok)]), "K", "m", &chat()).unwrap(), r#"{"a":1}"#);
        assert_errors(&p, "K-LARGA-123456", &chat());
        let mut io = MockIo::with(vec![(200, r#"{"data":[{"id":"x"}]}"#)]);
        assert_eq!(p.models(&mut io, "").unwrap(), ["x"]);
        assert_eq!(io.sent[0].url, "https://openrouter.ai/api/v1/models");
    }
}
