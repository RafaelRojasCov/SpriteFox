//! Gemini: `generateContent` (v1beta), clave en la cabecera `x-goog-api-key`
//! (nunca en la URL, que acaba en registros).
//! https://aistudio.google.com/api-reference/generate-content

use super::*;
use serde_json::json;

pub const HOST: &str = "https://generativelanguage.googleapis.com";
const RATIOS: [&str; 10] = ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"];

pub struct Gemini {
    pub base: String,
}

impl Gemini {
    pub fn new() -> Self {
        Gemini { base: HOST.into() }
    }
    fn req(&self, method: &'static str, path: &str, key: &str) -> HttpReq {
        HttpReq::new(method, format!("{}{}", self.base, path)).header("x-goog-api-key", key)
    }
    fn parts(prompt: &str, images: &[Vec<u8>]) -> Vec<Value> {
        let mut parts = vec![json!({"text": prompt})];
        parts.extend(images.iter().map(|i| json!({"inlineData": {"mimeType": image_kind(i).unwrap_or("image/png"), "data": b64::encode(i)}})));
        parts
    }
    fn check_blocked(v: &Value) -> AiResult<()> {
        if let Some(r) = v["promptFeedback"]["blockReason"].as_str() {
            return Err(AiError::msg(format!("Gemini bloqueó la petición ({r}). Cambia el texto e inténtalo otra vez.")));
        }
        Ok(())
    }
}

impl Provider for Gemini {
    fn id(&self) -> &'static str {
        "gemini"
    }
    fn caps(&self) -> Caps {
        Caps { chat: true, vision: true, image: true }
    }

    fn chat_request(&self, key: &str, model: &str, req: &ChatReq) -> AiResult<HttpReq> {
        check_model(model)?;
        let mut cfg = json!({"maxOutputTokens": req.max_tokens.clamp(16, 32_000)});
        if let Some(s) = &req.schema {
            cfg["responseMimeType"] = json!("application/json");
            cfg["responseJsonSchema"] = s.clone();
        }
        let mut body = json!({"contents": [{"role": "user", "parts": Self::parts(&req.prompt, &req.images)}], "generationConfig": cfg});
        if let Some(s) = &req.system {
            body["systemInstruction"] = json!({"parts": [{"text": s}]});
        }
        Ok(self.req("POST", &format!("/v1beta/models/{model}:generateContent"), key).json(&body).timeout(CHAT_TIMEOUT).max(MAX_TEXT))
    }

    fn parse_chat(&self, body: &[u8]) -> AiResult<String> {
        let v = json_body(body)?;
        Self::check_blocked(&v)?;
        let c = &v["candidates"][0];
        let text: String = c["content"]["parts"].as_array().into_iter().flatten().filter_map(|p| p["text"].as_str()).collect();
        if text.is_empty() {
            return Err(AiError::msg(match c["finishReason"].as_str() {
                Some("MAX_TOKENS") => "La respuesta se cortó por ser demasiado larga. Pide algo más pequeño.".to_string(),
                Some(r) => format!("Gemini no devolvió texto ({r})."),
                None => "Gemini no devolvió texto.".to_string(),
            }));
        }
        Ok(text)
    }

    fn image_request(&self, key: &str, model: &str, req: &ImageReq) -> AiResult<HttpReq> {
        check_model(model)?;
        let images: Vec<Vec<u8>> = req.reference.iter().cloned().collect();
        let body = json!({
            "contents": [{"role": "user", "parts": Self::parts(&req.prompt, &images)}],
            "generationConfig": {"responseModalities": ["TEXT", "IMAGE"], "imageConfig": {"aspectRatio": nearest_ratio(req.width, req.height, &RATIOS)}},
        });
        Ok(self.req("POST", &format!("/v1beta/models/{model}:generateContent"), key).json(&body).timeout(IMAGE_TIMEOUT).max(MAX_IMAGE_JSON))
    }

    fn parse_image(&self, body: &[u8]) -> AiResult<Vec<u8>> {
        let v = json_body(body)?;
        Self::check_blocked(&v)?;
        let c = &v["candidates"][0];
        for p in c["content"]["parts"].as_array().into_iter().flatten() {
            let d = if p["inlineData"].is_object() { &p["inlineData"] } else { &p["inline_data"] };
            if let Some(s) = d["data"].as_str() {
                return decode_b64_image(s);
            }
        }
        Err(AiError::msg(match c["finishReason"].as_str() {
            Some(r @ ("IMAGE_SAFETY" | "NO_IMAGE" | "SAFETY" | "PROHIBITED_CONTENT")) => format!("Gemini no devolvió una imagen ({r}). Cambia el texto e inténtalo otra vez."),
            _ => "Gemini no devolvió ninguna imagen.".to_string(),
        }))
    }

    fn models_request(&self, key: &str) -> AiResult<HttpReq> {
        Ok(self.req("GET", "/v1beta/models?pageSize=200", key).timeout(MODELS_TIMEOUT).max(MAX_TEXT))
    }
    fn parse_models(&self, body: &[u8]) -> AiResult<Vec<String>> {
        let v = json_body(body)?;
        Ok(v["models"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|m| m["supportedGenerationMethods"].as_array().is_none_or(|a| a.iter().any(|x| x == "generateContent")))
            .filter_map(|m| m["name"].as_str().map(|n| n.trim_start_matches("models/").to_string()))
            .collect())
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
    fn a1_exact_requests() {
        let p = Gemini::new();
        let r = p.chat_request("K-1", "gemini-3.8-flash", &chat()).unwrap();
        assert_eq!((r.method, r.url.as_str()), ("POST", "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent"));
        assert_eq!(header(&r, "x-goog-api-key"), Some("K-1"));
        assert!(!r.url.contains("K-1") && !r.url.contains("key="), "la clave no va en la URL");
        assert_eq!(
            body(&r),
            json!({
                "contents": [{"role": "user", "parts": [{"text": "di hola"}, {"inlineData": {"mimeType": "image/png", "data": b64::encode(&PNG)}}]}],
                "generationConfig": {"maxOutputTokens": 500, "responseMimeType": "application/json", "responseJsonSchema": {"type": "object"}},
                "systemInstruction": {"parts": [{"text": "sé breve"}]}
            })
        );
        let r = p.image_request("K-1", "gemini-3.1-flash-image", &ImageReq { prompt: "zorro".into(), reference: Some(PNG.to_vec()), width: 160, height: 90 }).unwrap();
        assert_eq!(r.url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image:generateContent");
        assert_eq!(
            body(&r),
            json!({
                "contents": [{"role": "user", "parts": [{"text": "zorro"}, {"inlineData": {"mimeType": "image/png", "data": b64::encode(&PNG)}}]}],
                "generationConfig": {"responseModalities": ["TEXT", "IMAGE"], "imageConfig": {"aspectRatio": "16:9"}}
            })
        );
        assert!(p.chat_request("K", "../x", &chat()).is_err());
    }

    #[test]
    fn a1_responses_and_errors() {
        let p = Gemini::new();
        let ok = r#"{"candidates":[{"content":{"parts":[{"text":"{\"a\":1}"}]},"finishReason":"STOP"}]}"#;
        assert_eq!(p.chat(&mut MockIo::with(vec![(200, ok)]), "K", "m", &chat()).unwrap(), r#"{"a":1}"#);
        assert_errors(&p, "K-LARGA-123456", &chat());
        let blocked = r#"{"promptFeedback":{"blockReason":"SAFETY"}}"#;
        assert!(p.chat(&mut MockIo::with(vec![(200, blocked)]), "K", "m", &chat()).unwrap_err().text().contains("bloqueó"));
        let img = format!(r#"{{"candidates":[{{"content":{{"parts":[{{"text":"ahí va"}},{{"inlineData":{{"mimeType":"image/png","data":"{}"}}}}]}}}}]}}"#, b64::encode(&PNG));
        let req = ImageReq { prompt: "x".into(), width: 8, height: 8, ..Default::default() };
        assert_eq!(p.image(&mut MockIo::with(vec![(200, &img)]), "K", "m", &req).unwrap(), PNG);
        let none = r#"{"candidates":[{"finishReason":"IMAGE_SAFETY"}]}"#;
        assert!(p.image(&mut MockIo::with(vec![(200, none)]), "K", "m", &req).unwrap_err().text().contains("IMAGE_SAFETY"));
        let mut io = MockIo::with(vec![(200, r#"{"models":[{"name":"models/a","supportedGenerationMethods":["generateContent"]},{"name":"models/emb","supportedGenerationMethods":["embedContent"]}]}"#)]);
        assert_eq!(p.models(&mut io, "K").unwrap(), ["a"]);
    }
}
