//! Claude (Anthropic): API de mensajes. Solo texto y visión.
//! https://platform.claude.com/docs/en/api/messages

use super::*;
use serde_json::json;

pub const HOST: &str = "https://api.anthropic.com";
/// Versión de la API vigente en la documentación (diciembre de 2026).
pub const API_VERSION: &str = "2026-10-21";

pub struct Claude {
    pub base: String,
}

impl Claude {
    pub fn new() -> Self {
        Claude { base: HOST.into() }
    }
    fn req(&self, method: &'static str, path: &str, key: &str) -> HttpReq {
        HttpReq::new(method, format!("{}{}", self.base, path)).header("x-api-key", key).header("anthropic-version", API_VERSION)
    }
}

impl Provider for Claude {
    fn id(&self) -> &'static str {
        "claude"
    }
    fn caps(&self) -> Caps {
        Caps { chat: true, vision: true, image: false }
    }

    fn chat_request(&self, key: &str, model: &str, req: &ChatReq) -> AiResult<HttpReq> {
        check_model(model)?;
        let mut content: Vec<Value> = req.images.iter().map(|i| json!({"type": "image", "source": {"type": "base64", "media_type": image_kind(i).unwrap_or("image/png"), "data": b64::encode(i)}})).collect();
        content.push(json!({"type": "text", "text": req.prompt}));
        let mut body = json!({
            "model": model,
            "max_tokens": req.max_tokens.clamp(16, 32_000),
            "messages": [{"role": "user", "content": content}],
        });
        if let Some(s) = &req.system {
            body["system"] = json!(s);
        }
        if let Some(schema) = &req.schema {
            body["output_config"] = json!({"format": {"type": "json_schema", "schema": schema}});
        }
        Ok(self.req("POST", "/v1/messages", key).json(&body).timeout(CHAT_TIMEOUT).max(MAX_TEXT))
    }

    fn parse_chat(&self, body: &[u8]) -> AiResult<String> {
        let v = json_body(body)?;
        match v["stop_reason"].as_str() {
            Some("refusal") => return Err(AiError::msg("Claude no quiso responder a esto. Cambia el texto e inténtalo otra vez.")),
            Some("max_tokens") => return Err(AiError::msg("La respuesta se cortó por ser demasiado larga. Pide algo más pequeño.")),
            _ => {}
        }
        let text: String = v["content"].as_array().into_iter().flatten().filter(|b| b["type"] == "text").filter_map(|b| b["text"].as_str()).collect();
        if text.is_empty() {
            return Err(AiError::msg("Claude no devolvió texto."));
        }
        Ok(text)
    }

    fn image_request(&self, _: &str, _: &str, _: &ImageReq) -> AiResult<HttpReq> {
        Err(AiError::msg("Claude no genera imágenes."))
    }
    fn parse_image(&self, _: &[u8]) -> AiResult<Vec<u8>> {
        Err(AiError::msg("Claude no genera imágenes."))
    }

    fn models_request(&self, key: &str) -> AiResult<HttpReq> {
        Ok(self.req("GET", "/v1/models?limit=100", key).timeout(MODELS_TIMEOUT).max(MAX_TEXT))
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
    fn a1_exact_chat_request() {
        let r = Claude::new().chat_request("K-1", "claude-sonnet-5-5", &chat()).unwrap();
        assert_eq!((r.method, r.url.as_str()), ("POST", "https://api.anthropic.com/v1/messages"));
        assert_eq!(header(&r, "x-api-key"), Some("K-1"));
        assert_eq!(header(&r, "anthropic-version"), Some("2026-10-21"));
        assert_eq!(header(&r, "content-type"), Some("application/json"));
        assert_eq!(header(&r, "authorization"), None);
        assert_eq!(
            body(&r),
            json!({
                "model": "claude-sonnet-5-5", "max_tokens": 500, "system": "sé breve",
                "messages": [{"role": "user", "content": [
                    {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": b64::encode(&PNG)}},
                    {"type": "text", "text": "di hola"}]}],
                "output_config": {"format": {"type": "json_schema", "schema": {"type": "object"}}}
            })
        );
    }

    #[test]
    fn a1_response_and_errors() {
        let mut io = MockIo::with(vec![(200, r#"{"stop_reason":"end_turn","content":[{"type":"text","text":"{\"a\":1}"}]}"#)]);
        assert_eq!(Claude::new().chat(&mut io, "K", "m", &chat()).unwrap(), r#"{"a":1}"#);
        assert_errors(&Claude::new(), "K-LARGA-123456", &chat());
        let mut io = MockIo::with(vec![(200, r#"{"stop_reason":"refusal","content":[]}"#)]);
        assert!(Claude::new().chat(&mut io, "K", "m", &chat()).unwrap_err().text().contains("no quiso"));
    }

    #[test]
    fn a1_models() {
        let mut io = MockIo::with(vec![(200, r#"{"data":[{"id":"claude-opus-5-5"},{"id":"claude-sonnet-5-5"}]}"#)]);
        assert_eq!(Claude::new().models(&mut io, "K").unwrap(), ["claude-opus-5-5", "claude-sonnet-5-5"]);
        assert_eq!(io.sent[0].url, "https://api.anthropic.com/v1/models?limit=100");
        assert!(Claude::new().image(&mut io, "K", "m", &ImageReq::default()).is_err());
    }
}
