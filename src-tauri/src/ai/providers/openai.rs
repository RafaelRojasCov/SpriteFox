//! OpenAI (ChatGPT) y Grok: los dos hablan la API «Responses» para el texto.
//! Las imágenes: OpenAI con `/v1/images/generations` y `/v1/images/edits`
//! (JSON); Grok con las mismas rutas pero con `aspect_ratio` y la imagen de
//! partida como `{url, type}`.
//! https://developers.openai.com/api/reference/resources/images
//! https://docs.grok.com/developers/model-capabilities/images/generation

use super::*;
use serde_json::json;

pub const OPENAI_HOST: &str = "https://api.openai.com";
pub const GROK_HOST: &str = "https://api.grok.com";

#[derive(Clone, Copy, PartialEq)]
pub enum Flavor {
    OpenAi,
    Grok,
}

pub struct OpenAi {
    pub flavor: Flavor,
    pub base: String,
}

impl OpenAi {
    pub fn official() -> Self {
        OpenAi { flavor: Flavor::OpenAi, base: OPENAI_HOST.into() }
    }
    pub fn grok() -> Self {
        OpenAi { flavor: Flavor::Grok, base: GROK_HOST.into() }
    }
    fn req(&self, method: &'static str, path: &str, key: &str) -> HttpReq {
        HttpReq::new(method, format!("{}{}", self.base, path)).header("authorization", format!("Bearer {key}"))
    }
}

const GROK_RATIOS: [&str; 12] = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "2:1", "1:2", "21:9", "5:2", "20:9"];

impl Provider for OpenAi {
    fn id(&self) -> &'static str {
        if self.flavor == Flavor::OpenAi { "openai" } else { "grok" }
    }
    fn caps(&self) -> Caps {
        Caps { chat: true, vision: true, image: true }
    }

    fn chat_request(&self, key: &str, model: &str, req: &ChatReq) -> AiResult<HttpReq> {
        check_model(model)?;
        let mut content = vec![json!({"type": "input_text", "text": req.prompt})];
        content.extend(req.images.iter().map(|i| json!({"type": "input_image", "image_url": data_url(i)})));
        let mut body = json!({
            "model": model,
            "input": [{"role": "user", "content": content}],
            "max_output_tokens": req.max_tokens.clamp(16, 32_000),
        });
        if let Some(s) = &req.system {
            body["instructions"] = json!(s);
        }
        if let Some(schema) = &req.schema {
            body["text"] = json!({"format": {"type": "json_schema", "name": "respuesta", "schema": schema, "strict": false}});
        }
        Ok(self.req("POST", "/v1/responses", key).json(&body).timeout(CHAT_TIMEOUT).max(MAX_TEXT))
    }

    fn parse_chat(&self, body: &[u8]) -> AiResult<String> {
        let v = json_body(body)?;
        let mut text = String::new();
        for item in v["output"].as_array().into_iter().flatten().filter(|i| i["type"] == "message") {
            for c in item["content"].as_array().into_iter().flatten() {
                match c["type"].as_str() {
                    Some("output_text") => text.push_str(c["text"].as_str().unwrap_or("")),
                    Some("refusal") => return Err(AiError::msg("El modelo no quiso responder a esto. Cambia el texto e inténtalo otra vez.")),
                    _ => {}
                }
            }
        }
        if v["status"] == "incomplete" && text.is_empty() {
            return Err(AiError::msg("La respuesta se cortó por ser demasiado larga. Pide algo más pequeño."));
        }
        if text.is_empty() {
            return Err(AiError::msg("El modelo no devolvió texto."));
        }
        Ok(text)
    }

    fn image_request(&self, key: &str, model: &str, req: &ImageReq) -> AiResult<HttpReq> {
        check_model(model)?;
        let edit = req.reference.is_some();
        let path = if edit { "/v1/images/edits" } else { "/v1/images/generations" };
        let mut body = json!({"model": model, "prompt": req.prompt, "n": 1});
        match self.flavor {
            Flavor::OpenAi => {
                // Los modelos de la serie 2.x admiten medidas libres (múltiplos de 16); los demás, tres.
                let size = if model.starts_with("gpt-image-2.") {
                    let (w, h) = fit_size(req.width, req.height, 655_360, 4_000_000, 16);
                    format!("{w}x{h}")
                } else if req.width > req.height * 5 / 4 {
                    "1536x1024".into()
                } else if req.height > req.width * 5 / 4 {
                    "1024x1536".into()
                } else {
                    "1024x1024".into()
                };
                body["size"] = json!(size);
                body["output_format"] = json!("png");
                if let Some(r) = &req.reference {
                    body["images"] = json!([{"image_url": data_url(r)}]);
                }
            }
            Flavor::Grok => {
                body["aspect_ratio"] = json!(nearest_ratio(req.width, req.height, &GROK_RATIOS));
                body["response_format"] = json!("b64_json");
                if let Some(r) = &req.reference {
                    body["image"] = json!({"url": data_url(r), "type": "image_url"});
                }
            }
        }
        Ok(self.req("POST", path, key).json(&body).timeout(IMAGE_TIMEOUT).max(MAX_IMAGE_JSON))
    }

    fn parse_image(&self, body: &[u8]) -> AiResult<Vec<u8>> {
        let v = json_body(body)?;
        let first = &v["data"][0];
        match first["b64_json"].as_str() {
            Some(s) => decode_b64_image(s),
            None => Err(AiError::msg("El proveedor no devolvió ninguna imagen.")),
        }
    }

    fn models_request(&self, key: &str) -> AiResult<HttpReq> {
        Ok(self.req("GET", "/v1/models", key).timeout(MODELS_TIMEOUT).max(MAX_TEXT))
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
    const SAMPLE: &str = r#"{"status":"completed","output":[{"type":"reasoning"},{"type":"message","content":[{"type":"output_text","text":"{\"a\":1}"}]}]}"#;

    #[test]
    fn a1_exact_chat_request_openai_and_grok() {
        for (p, host) in [(OpenAi::official(), "https://api.openai.com"), (OpenAi::grok(), "https://api.grok.com")] {
            let r = p.chat_request("K-1", "m-1", &chat()).unwrap();
            assert_eq!((r.method, r.url.clone()), ("POST", format!("{host}/v1/responses")));
            assert_eq!(header(&r, "authorization"), Some("Bearer K-1"));
            assert_eq!(header(&r, "x-api-key"), None);
            assert_eq!(
                body(&r),
                json!({
                    "model": "m-1", "max_output_tokens": 500, "instructions": "sé breve",
                    "input": [{"role": "user", "content": [
                        {"type": "input_text", "text": "di hola"},
                        {"type": "input_image", "image_url": format!("data:image/png;base64,{}", b64::encode(&PNG))}]}],
                    "text": {"format": {"type": "json_schema", "name": "respuesta", "schema": {"type": "object"}, "strict": false}}
                })
            );
            let mut io = MockIo::with(vec![(200, SAMPLE)]);
            assert_eq!(p.chat(&mut io, "K", "m", &chat()).unwrap(), r#"{"a":1}"#);
            assert_errors(&p, "K-LARGA-123456", &chat());
        }
    }

    #[test]
    fn a1_exact_image_requests() {
        let p = OpenAi::official();
        let gen = ImageReq { prompt: "un zorro".into(), reference: None, width: 64, height: 64 };
        let r = p.image_request("K-1", "gpt-image-2.6-flare", &gen).unwrap();
        assert_eq!(r.url, "https://api.openai.com/v1/images/generations");
        assert_eq!(header(&r, "authorization"), Some("Bearer K-1"));
        let b = body(&r);
        assert_eq!((b["model"].clone(), b["prompt"].clone(), b["n"].clone(), b["output_format"].clone()), (json!("gpt-image-2.6-flare"), json!("un zorro"), json!(1), json!("png")));
        assert_eq!(b["size"], "1024x1024");
        // Sin lista de medidas libres: la más cercana de las tres.
        assert_eq!(body(&p.image_request("K", "gpt-image-1", &ImageReq { width: 96, height: 32, ..gen.clone() }).unwrap())["size"], "1536x1024");
        let edit = ImageReq { reference: Some(PNG.to_vec()), ..gen.clone() };
        let r = p.image_request("K-1", "gpt-image-2.6-flare", &edit).unwrap();
        assert_eq!(r.url, "https://api.openai.com/v1/images/edits");
        assert_eq!(body(&r)["images"], json!([{"image_url": format!("data:image/png;base64,{}", b64::encode(&PNG))}]));

        let g = OpenAi::grok();
        let r = g.image_request("K-2", "grok-imagine-image-2.0", &ImageReq { width: 160, height: 90, ..gen.clone() }).unwrap();
        assert_eq!(r.url, "https://api.grok.com/v1/images/generations");
        assert_eq!(header(&r, "authorization"), Some("Bearer K-2"));
        assert_eq!(body(&r), json!({"model": "grok-imagine-image-2.0", "prompt": "un zorro", "n": 1, "aspect_ratio": "16:9", "response_format": "b64_json"}));
        let r = g.image_request("K-2", "grok-imagine-image-2.0", &edit).unwrap();
        assert_eq!(r.url, "https://api.grok.com/v1/images/edits");
        assert_eq!(body(&r)["image"], json!({"url": format!("data:image/png;base64,{}", b64::encode(&PNG)), "type": "image_url"}));
    }

    #[test]
    fn a1_image_response_and_a8_bad_ones() {
        let p = OpenAi::official();
        let ok = format!(r#"{{"created":1,"data":[{{"b64_json":"{}"}}]}}"#, b64::encode(&PNG));
        let req = ImageReq { prompt: "x".into(), width: 8, height: 8, ..Default::default() };
        assert_eq!(p.image(&mut MockIo::with(vec![(200, &ok)]), "K", "gpt-image-2.6-flare", &req).unwrap(), PNG);
        // A8: lo que llega no es una imagen.
        let txt = format!(r#"{{"data":[{{"b64_json":"{}"}}]}}"#, b64::encode(b"hola, soy texto"));
        assert!(p.image(&mut MockIo::with(vec![(200, &txt)]), "K", "m", &req).unwrap_err().text().contains("no devolvió una imagen válida"));
        assert!(p.image(&mut MockIo::with(vec![(200, r#"{"data":[]}"#)]), "K", "m", &req).unwrap_err().text().contains("ninguna imagen"));
        assert!(p.image(&mut MockIo::with(vec![(200, "<html>")]), "K", "m", &req).unwrap_err().text().contains("no es JSON"));
        // Errores del servidor en imágenes.
        for s in [401, 429, 500] {
            assert!(p.image(&mut MockIo::with(vec![(s, "{}")]), "K", "m", &req).is_err());
        }
    }

    #[test]
    fn a1_models() {
        let mut io = MockIo::with(vec![(200, r#"{"object":"list","data":[{"id":"a"},{"id":"b"}]}"#)]);
        assert_eq!(OpenAi::grok().models(&mut io, "K").unwrap(), ["a", "b"]);
        assert_eq!(io.sent[0].url, "https://api.grok.com/v1/models");
    }
}
