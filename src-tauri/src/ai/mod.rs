//! Proveedores de IA con la clave propia de la persona.
//!
//! Seguridad (ver docs/ai.md):
//! - La clave vive solo en el Llavero de macOS y solo Rust la lee (`keychain::get`
//!   es privado a este módulo). La ventana puede guardarla, borrarla y preguntar
//!   si existe; ningún comando la devuelve.
//! - Las peticiones salen de aquí (`http.rs`, NSURLSession). Cada proveedor tiene
//!   su servidor fijo; el compatible con OpenAI lleva la clave atada a su
//!   dirección, así que cambiar la dirección obliga a pegarla otra vez.
//! - Nada se envía sin que la persona haya aceptado el aviso de ese proveedor.
//! - Lo que responde la IA es un dato no fiable: tamaño máximo y comprobación de imagen.

pub mod b64;
pub mod error;
pub mod http;
pub mod keychain;
pub mod providers;

use error::{scrub, AiError, AiResult};
use http::{Io, NsIo};
use providers::{claude::Claude, compat::Compat, gemini::Gemini, kling::Kling, openai::OpenAi, ChatReq, ImageReq, Provider};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

/* ───────────── Proveedores ───────────── */

struct Info {
    id: &'static str,
    name: &'static str,
    host: &'static str,
}

const PROVIDERS: [Info; 6] = [
    Info { id: "claude", name: "Claude", host: "api.anthropic.com" },
    Info { id: "openai", name: "ChatGPT (OpenAI)", host: "api.openai.com" },
    Info { id: "gemini", name: "Gemini", host: "generativelanguage.googleapis.com" },
    Info { id: "grok", name: "Grok", host: "api.grok.com" },
    Info { id: "kling", name: "Kling AI", host: "api-singapore.klingai.com" },
    Info { id: "custom", name: "Servidor compatible con OpenAI", host: "" },
];

fn make(id: &str, custom_url: Option<&str>) -> AiResult<Box<dyn Provider>> {
    Ok(match id {
        "claude" => Box::new(Claude::new()),
        "openai" => Box::new(OpenAi::official()),
        "gemini" => Box::new(Gemini::new()),
        "grok" => Box::new(OpenAi::grok()),
        "kling" => Box::new(Kling::new()),
        "custom" => Box::new(Compat::new(custom_url.ok_or_else(|| AiError::msg("Escribe primero la dirección del servidor."))?)?),
        _ => return Err(AiError::msg("Proveedor desconocido.")),
    })
}

/// Con qué nombre se guarda la clave en el Llavero. La del servidor propio va
/// atada a su origen: con otra dirección es otra clave.
fn account(id: &str, custom_url: Option<&str>) -> AiResult<String> {
    if id != "custom" {
        PROVIDERS.iter().find(|p| p.id == id).ok_or_else(|| AiError::msg("Proveedor desconocido."))?;
        return Ok(id.to_string());
    }
    let o = http::check_url(custom_url.unwrap_or("")).map_err(AiError::Msg)?;
    Ok(format!("custom@{}://{}:{}", o.scheme, o.host, o.port))
}

fn needs_key(id: &str) -> bool {
    id != "custom"
}

/* ───────────── Permiso del aviso ───────────── */

fn consent_path() -> std::path::PathBuf {
    #[cfg(test)]
    return std::env::temp_dir().join(format!("spritefox-ai-consent-{}.json", std::process::id()));
    #[cfg(not(test))]
    return crate::mcp::data_dir().join("ai-consent.json");
}

fn consent_list() -> Vec<String> {
    std::fs::read(consent_path()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn has_consent(account: &str) -> bool {
    consent_list().iter().any(|a| a == account)
}

fn give_consent(account: &str) -> AiResult<()> {
    let mut l = consent_list();
    if !l.iter().any(|a| a == account) {
        l.push(account.to_string());
    }
    crate::mcp::write_atomic(&consent_path(), &serde_json::to_vec(&l).unwrap_or_default()).map_err(|_| AiError::msg("No se pudo guardar tu permiso."))
}

/* ───────────── Lo que hace cada orden ───────────── */

/// La clave del proveedor, para firmar UNA petición. Nunca sale de aquí.
fn key_for(id: &str, account: &str) -> AiResult<String> {
    match keychain::get(account)? {
        Some(k) if !k.is_empty() => Ok(k),
        _ if !needs_key(id) => Ok(String::new()),
        _ => Err(AiError::NoKey),
    }
}

fn gate(id: &str, account: &str) -> AiResult<()> {
    if needs_key(id) && !keychain::has(account)? {
        return Err(AiError::NoKey);
    }
    if !has_consent(account) {
        return Err(AiError::msg("Antes de enviar nada tienes que aceptar el aviso de este proveedor."));
    }
    Ok(())
}

#[derive(Debug, Deserialize, Default)]
pub struct ChatArgs {
    pub system: Option<String>,
    pub prompt: String,
    #[serde(default)]
    pub images: Vec<String>,
    pub schema: Option<serde_json::Value>,
    pub max_tokens: Option<u32>,
}

#[derive(Debug, Deserialize, Default)]
pub struct ImageArgs {
    pub prompt: String,
    pub reference: Option<String>,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct ImageOut {
    pub png: String,
    pub mime: String,
}

const MAX_PROMPT: usize = 60_000;
const MAX_INPUT_IMAGE: usize = 8 << 20;

fn decode_input(imgs: &[String]) -> AiResult<Vec<Vec<u8>>> {
    if imgs.len() > 4 {
        return Err(AiError::msg("Demasiadas imágenes en una sola petición."));
    }
    imgs.iter()
        .map(|s| {
            let b = b64::decode(s).ok_or_else(|| AiError::msg("Imagen mal codificada."))?;
            if b.len() > MAX_INPUT_IMAGE || providers::image_kind(&b).is_none() {
                return Err(AiError::msg("La imagen que se iba a enviar no es válida o es demasiado grande."));
            }
            Ok(b)
        })
        .collect()
}

pub fn run_chat(io: &mut dyn Io, id: &str, custom: Option<&str>, model: &str, a: ChatArgs) -> AiResult<String> {
    let acc = account(id, custom)?;
    gate(id, &acc)?;
    if a.prompt.is_empty() || a.prompt.len() > MAX_PROMPT || a.system.as_ref().is_some_and(|s| s.len() > MAX_PROMPT) {
        return Err(AiError::msg("El texto está vacío o es demasiado largo."));
    }
    let key = key_for(id, &acc)?;
    let req = ChatReq { system: a.system, prompt: a.prompt, images: decode_input(&a.images)?, schema: a.schema, max_tokens: a.max_tokens.unwrap_or(4096) };
    make(id, custom)?.chat(io, &key, model, &req).map_err(|e| sanitize(e, &key))
}

pub fn run_image(io: &mut dyn Io, id: &str, custom: Option<&str>, model: &str, a: ImageArgs) -> AiResult<ImageOut> {
    let acc = account(id, custom)?;
    gate(id, &acc)?;
    if a.prompt.is_empty() || a.prompt.len() > MAX_PROMPT || a.width == 0 || a.height == 0 || a.width > 4096 || a.height > 4096 {
        return Err(AiError::msg("El texto está vacío o el tamaño no es válido."));
    }
    let key = key_for(id, &acc)?;
    let reference = match &a.reference {
        Some(r) => decode_input(std::slice::from_ref(r))?.pop(),
        None => None,
    };
    let req = ImageReq { prompt: a.prompt, reference, width: a.width, height: a.height };
    let bytes = make(id, custom)?.image(io, &key, model, &req).map_err(|e| sanitize(e, &key))?;
    Ok(ImageOut { mime: providers::image_kind(&bytes).unwrap_or("image/png").into(), png: b64::encode(&bytes) })
}

pub fn run_models(io: &mut dyn Io, id: &str, custom: Option<&str>) -> AiResult<Vec<String>> {
    let acc = account(id, custom)?;
    gate(id, &acc)?;
    let key = key_for(id, &acc)?;
    make(id, custom)?.models(io, &key).map_err(|e| sanitize(e, &key))
}

/// Última barrera: ningún error sale con la clave dentro.
fn sanitize(e: AiError, key: &str) -> AiError {
    match e {
        AiError::Msg(m) => AiError::Msg(scrub(&m, key)),
        e => e,
    }
}

/* ───────────── Órdenes de Tauri ───────────── */

#[derive(Serialize)]
pub struct ProviderStatus {
    id: &'static str,
    name: &'static str,
    host: &'static str,
    chat: bool,
    vision: bool,
    image: bool,
    needs_key: bool,
    has_key: bool,
    consent: bool,
    error: Option<String>,
}

fn jobs() -> &'static Mutex<HashMap<u32, Arc<AtomicBool>>> {
    static J: OnceLock<Mutex<HashMap<u32, Arc<AtomicBool>>>> = OnceLock::new();
    J.get_or_init(Default::default)
}

fn with_job<T>(job: u32, f: impl FnOnce(&mut NsIo) -> AiResult<T>) -> Result<T, String> {
    let flag = Arc::new(AtomicBool::new(false));
    jobs().lock().unwrap().insert(job, flag.clone());
    let out = f(&mut NsIo::new(flag));
    jobs().lock().unwrap().remove(&job);
    out.map_err(|e| e.text())
}

/// Estado de cada proveedor. Sin claves: solo si hay una guardada.
#[tauri::command(async)]
pub fn ai_status(custom_url: Option<String>) -> Vec<ProviderStatus> {
    PROVIDERS
        .iter()
        .map(|p| {
            let caps = make(p.id, custom_url.as_deref().or(Some("https://ejemplo.com"))).map(|x| x.caps());
            let caps = caps.unwrap_or(providers::Caps { chat: true, vision: true, image: true });
            let acc = account(p.id, custom_url.as_deref());
            let (has_key, error) = match &acc {
                Ok(a) => match keychain::has(a) {
                    Ok(h) => (h, None),
                    Err(e) => (false, Some(e.text())),
                },
                Err(e) => (false, if p.id == "custom" && custom_url.as_deref().is_some_and(|u| !u.is_empty()) { Some(e.text()) } else { None }),
            };
            ProviderStatus {
                id: p.id,
                name: p.name,
                host: p.host,
                chat: caps.chat,
                vision: caps.vision,
                image: caps.image,
                needs_key: needs_key(p.id),
                has_key,
                consent: acc.as_ref().map(|a| has_consent(a)).unwrap_or(false),
                error,
            }
        })
        .collect()
}

#[tauri::command(async)]
pub fn ai_key_set(provider: String, key: String, custom_url: Option<String>) -> Result<(), String> {
    let key = key.trim();
    if key.is_empty() || key.len() > 4096 || key.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("La clave no es válida: no puede tener espacios ni saltos de línea.".into());
    }
    let acc = account(&provider, custom_url.as_deref()).map_err(|e| e.text())?;
    keychain::save(&acc, key).map_err(|e| e.text())
}

#[tauri::command(async)]
pub fn ai_key_delete(provider: String, custom_url: Option<String>) -> Result<(), String> {
    let acc = account(&provider, custom_url.as_deref()).map_err(|e| e.text())?;
    keychain::remove(&acc).map_err(|e| e.text())
}

/// La persona aceptó el aviso de este proveedor.
#[tauri::command(async)]
pub fn ai_consent_set(provider: String, custom_url: Option<String>) -> Result<(), String> {
    let acc = account(&provider, custom_url.as_deref()).map_err(|e| e.text())?;
    give_consent(&acc).map_err(|e| e.text())
}

#[tauri::command(async)]
pub fn ai_models(job: u32, provider: String, custom_url: Option<String>) -> Result<Vec<String>, String> {
    with_job(job, |io| run_models(io, &provider, custom_url.as_deref()))
}

#[tauri::command(async)]
pub fn ai_chat(job: u32, provider: String, model: String, custom_url: Option<String>, args: ChatArgs) -> Result<String, String> {
    with_job(job, |io| run_chat(io, &provider, custom_url.as_deref(), &model, args))
}

#[tauri::command(async)]
pub fn ai_image(job: u32, provider: String, model: String, custom_url: Option<String>, args: ImageArgs) -> Result<ImageOut, String> {
    with_job(job, |io| run_image(io, &provider, custom_url.as_deref(), &model, args))
}

#[tauri::command]
pub fn ai_cancel(job: u32) {
    if let Some(f) = jobs().lock().unwrap().get(&job) {
        f.store(true, Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests;
