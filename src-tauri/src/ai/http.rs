//! Red de la IA: todas las peticiones salen de aquí, con `NSURLSession`.
//!
//! - Sesión efímera: sin caché, sin cookies, sin credenciales guardadas.
//! - Solo `https`; `http` únicamente hacia localhost / 127.0.0.1 / [::1].
//! - Una redirección al mismo origen se sigue; a otro origen NO se sigue (así
//!   la clave nunca sale hacia otro servidor) y se avisa.
//! - Tope de tamaño de la respuesta, tiempo límite y cancelación.

use super::error::{AiError, AiResult};
use block2::DynBlock;
use objc2::rc::Retained;
use objc2::runtime::ProtocolObject;
use objc2::{define_class, msg_send, AnyThread, DefinedClass};
use objc2_foundation::*;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Cabeceras que llevan la clave: nunca salen en un `Debug`.
const SECRET_HEADERS: [&str; 4] = ["authorization", "x-api-key", "x-goog-api-key", "api-key"];

#[derive(Clone)]
pub struct HttpReq {
    pub method: &'static str,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
    pub timeout: Duration,
    pub max_response: usize,
}

impl std::fmt::Debug for HttpReq {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let headers: Vec<(&str, &str)> = self.headers.iter().map(|(k, v)| (k.as_str(), if SECRET_HEADERS.contains(&k.to_ascii_lowercase().as_str()) { "«oculta»" } else { v.as_str() })).collect();
        f.debug_struct("HttpReq").field("method", &self.method).field("url", &self.url).field("headers", &headers).field("body_len", &self.body.len()).finish()
    }
}

impl HttpReq {
    pub fn new(method: &'static str, url: impl Into<String>) -> Self {
        HttpReq { method, url: url.into(), headers: Vec::new(), body: Vec::new(), timeout: Duration::from_secs(120), max_response: 8 << 20 }
    }
    pub fn header(mut self, k: &str, v: impl Into<String>) -> Self {
        self.headers.push((k.to_string(), v.into()));
        self
    }
    pub fn json(mut self, v: &serde_json::Value) -> Self {
        self.body = serde_json::to_vec(v).unwrap_or_default();
        self.header("content-type", "application/json")
    }
    pub fn timeout(mut self, d: Duration) -> Self {
        self.timeout = d;
        self
    }
    pub fn max(mut self, bytes: usize) -> Self {
        self.max_response = bytes;
        self
    }
}

#[derive(Debug, Clone, Default)]
pub struct HttpResp {
    pub status: u16,
    pub body: Vec<u8>,
}

/// Lo que los proveedores necesitan de la red. En las pruebas hay uno de mentira.
pub trait Io {
    fn send(&mut self, req: &HttpReq) -> AiResult<HttpResp>;
    /// Espera; false si se canceló mientras tanto.
    fn nap(&mut self, d: Duration) -> bool;
    fn cancelled(&self) -> bool;
}

/* ───────────── URL ───────────── */

#[derive(Debug, Clone, PartialEq)]
pub struct Origin {
    pub scheme: String,
    pub host: String,
    pub port: u16,
}

pub fn is_local_host(host: &str) -> bool {
    matches!(host, "localhost" | "127.0.0.1" | "[::1]" | "::1")
}

/// Descompone una URL absoluta http(s). Rechaza usuario:clave@, espacios y esquemas raros.
pub fn parse_origin(url: &str) -> Result<Origin, String> {
    if url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("La dirección no puede llevar espacios.".into());
    }
    let (scheme, rest) = url.split_once("://").ok_or("La dirección debe empezar por https://")?;
    let scheme = scheme.to_ascii_lowercase();
    if scheme != "https" && scheme != "http" {
        return Err("La dirección debe empezar por https://".into());
    }
    let auth = rest.split(['/', '?', '#']).next().unwrap_or("");
    if auth.is_empty() {
        return Err("Falta el servidor en la dirección.".into());
    }
    if auth.contains('@') {
        return Err("La dirección no puede llevar usuario ni clave.".into());
    }
    let (host, port) = if let Some(r) = auth.strip_prefix('[') {
        let (h, after) = r.split_once(']').ok_or("Dirección no válida.")?;
        (format!("[{h}]"), after.strip_prefix(':').map(str::to_string))
    } else if let Some((h, p)) = auth.rsplit_once(':') {
        (h.to_string(), Some(p.to_string()))
    } else {
        (auth.to_string(), None)
    };
    let port = match port {
        Some(p) => p.parse::<u16>().map_err(|_| "El puerto no es válido.")?,
        None => if scheme == "https" { 443 } else { 80 },
    };
    Ok(Origin { scheme, host: host.to_ascii_lowercase(), port })
}

/// La política de red: https siempre; http solo en esta máquina.
pub fn check_url(url: &str) -> Result<Origin, String> {
    let o = parse_origin(url)?;
    if o.scheme == "http" && !is_local_host(&o.host) {
        return Err("Una dirección fuera de este equipo tiene que ser https://. Solo localhost y 127.0.0.1 admiten http://.".into());
    }
    Ok(o)
}

/* ───────────── NSURLSession ───────────── */

struct Inner {
    status: Option<u16>,
    body: Vec<u8>,
    max: usize,
    too_big: bool,
    error: Option<String>,
    origin: Origin,
    headers: Vec<(String, String)>,
    done: bool,
}

struct Shared {
    inner: Mutex<Inner>,
    tx: Mutex<Option<Sender<()>>>,
}

impl Shared {
    fn finish(&self) {
        self.inner.lock().unwrap().done = true;
        if let Some(tx) = self.tx.lock().unwrap().as_ref() {
            let _ = tx.send(());
        }
    }
}

define_class!(
    #[unsafe(super(NSObject))]
    #[name = "SpriteFoxAiHttpDelegate"]
    #[ivars = Arc<Shared>]
    struct Delegate;

    unsafe impl NSObjectProtocol for Delegate {}
    unsafe impl NSURLSessionDelegate for Delegate {}

    unsafe impl NSURLSessionTaskDelegate for Delegate {
        #[unsafe(method(URLSession:task:willPerformHTTPRedirection:newRequest:completionHandler:))]
        fn will_redirect(&self, _s: &NSURLSession, _t: &NSURLSessionTask, response: &NSHTTPURLResponse, request: &NSURLRequest, done: &DynBlock<dyn Fn(*mut NSURLRequest)>) {
            let shared = self.ivars();
            let same = request.URL()
                .and_then(|u| u.absoluteString())
                .and_then(|s| parse_origin(&s.to_string()).ok())
                .map(|o| o == shared.inner.lock().unwrap().origin)
                .unwrap_or(false);
            if same {
                // Mismo servidor: se sigue y se vuelven a poner las cabeceras originales
                // (el sistema quita algunas, como Authorization, en ciertas redirecciones).
                let next = request.mutableCopy();
                for (k, v) in shared.inner.lock().unwrap().headers.iter() {
                    next.setValue_forHTTPHeaderField(Some(&NSString::from_str(v)), &NSString::from_str(k));
                }
                done.call((&*next as *const NSMutableURLRequest as *mut NSURLRequest,));
            } else {
                // No se sigue: la clave no viaja a otro servidor.
                let _ = response;
                done.call((std::ptr::null_mut(),));
            }
        }

        #[unsafe(method(URLSession:task:didCompleteWithError:))]
        fn did_complete(&self, _s: &NSURLSession, _t: &NSURLSessionTask, error: Option<&NSError>) {
            let shared = self.ivars();
            if let Some(e) = error {
                let mut i = shared.inner.lock().unwrap();
                if !i.too_big {
                    i.error = Some(format!("{}", e.localizedDescription()));
                }
            }
            shared.finish();
        }
    }

    unsafe impl NSURLSessionDataDelegate for Delegate {
        #[unsafe(method(URLSession:dataTask:didReceiveResponse:completionHandler:))]
        fn did_response(&self, _s: &NSURLSession, _t: &NSURLSessionDataTask, response: &NSURLResponse, done: &DynBlock<dyn Fn(NSURLSessionResponseDisposition)>) {
            let shared = self.ivars();
            let mut i = shared.inner.lock().unwrap();
            if let Some(h) = response.downcast_ref::<NSHTTPURLResponse>() {
                i.status = Some(h.statusCode() as u16);
            }
            let declared = response.expectedContentLength();
            let big = declared > 0 && declared as u64 > i.max as u64;
            if big {
                i.too_big = true;
            }
            drop(i);
            done.call((if big { NSURLSessionResponseDisposition::Cancel } else { NSURLSessionResponseDisposition::Allow },));
        }

        #[unsafe(method(URLSession:dataTask:didReceiveData:))]
        fn did_data(&self, _s: &NSURLSession, task: &NSURLSessionDataTask, data: &NSData) {
            let shared = self.ivars();
            let mut i = shared.inner.lock().unwrap();
            if i.too_big {
                return;
            }
            if i.body.len() + data.length() > i.max {
                i.too_big = true;
                i.body.clear();
                drop(i);
                task.cancel();
                return;
            }
            i.body.extend_from_slice(&data.to_vec());
        }
    }
);

impl Delegate {
    fn new(shared: Arc<Shared>) -> Retained<Self> {
        let this = Self::alloc().set_ivars(shared);
        unsafe { msg_send![super(this), init] }
    }
}

/// La red de verdad. `cancel` se pone en true desde otro hilo para cortar.
pub struct NsIo {
    pub cancel: Arc<AtomicBool>,
}

impl NsIo {
    pub fn new(cancel: Arc<AtomicBool>) -> Self {
        NsIo { cancel }
    }
}

impl Io for NsIo {
    fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::Relaxed)
    }

    fn nap(&mut self, d: Duration) -> bool {
        let end = Instant::now() + d;
        while Instant::now() < end {
            if self.cancelled() {
                return false;
            }
            std::thread::sleep(Duration::from_millis(40));
        }
        !self.cancelled()
    }

    fn send(&mut self, req: &HttpReq) -> AiResult<HttpResp> {
        if self.cancelled() {
            return Err(AiError::Cancelled);
        }
        let origin = check_url(&req.url).map_err(AiError::Msg)?;
        let shared = Arc::new(Shared {
            inner: Mutex::new(Inner { status: None, body: Vec::new(), max: req.max_response, too_big: false, error: None, origin, headers: req.headers.clone(), done: false }),
            tx: Mutex::new(None),
        });
        let (tx, rx) = channel();
        *shared.tx.lock().unwrap() = Some(tx);
        let delegate = Delegate::new(shared.clone());

        unsafe {
            let config = NSURLSessionConfiguration::ephemeralSessionConfiguration();
            config.setHTTPShouldSetCookies(false);
            config.setTimeoutIntervalForRequest(req.timeout.as_secs_f64());
            config.setTimeoutIntervalForResource(req.timeout.as_secs_f64());
            let session = NSURLSession::sessionWithConfiguration_delegate_delegateQueue(&config, Some(ProtocolObject::from_ref(&*delegate)), None);

            let url = NSURL::URLWithString(&NSString::from_str(&req.url)).ok_or_else(|| AiError::msg("Dirección no válida."))?;
            let request = NSMutableURLRequest::requestWithURL(&url);
            request.setHTTPMethod(&NSString::from_str(req.method));
            request.setTimeoutInterval(req.timeout.as_secs_f64());
            for (k, v) in &req.headers {
                request.setValue_forHTTPHeaderField(Some(&NSString::from_str(v)), &NSString::from_str(k));
            }
            if !req.body.is_empty() {
                request.setHTTPBody(Some(&NSData::with_bytes(&req.body)));
            }
            let task = session.dataTaskWithRequest(&request);
            task.resume();

            let deadline = Instant::now() + req.timeout + Duration::from_secs(5);
            let mut outcome: Option<AiError> = None;
            loop {
                match rx.recv_timeout(Duration::from_millis(40)) {
                    Ok(()) => break,
                    Err(_) => {
                        if shared.inner.lock().unwrap().done {
                            break;
                        }
                        if self.cancelled() {
                            outcome = Some(AiError::Cancelled);
                        } else if Instant::now() > deadline {
                            outcome = Some(AiError::Timeout);
                        }
                        if outcome.is_some() {
                            task.cancel();
                            break;
                        }
                    }
                }
            }
            session.invalidateAndCancel();
            if let Some(e) = outcome {
                return Err(e);
            }
        }

        let i = shared.inner.lock().unwrap();
        if i.too_big {
            return Err(AiError::msg("La respuesta del proveedor es demasiado grande y se descartó."));
        }
        if let Some(err) = &i.error {
            if self.cancelled() {
                return Err(AiError::Cancelled);
            }
            return Err(AiError::Msg(format!("No se pudo conectar con el proveedor: {}", super::error::scrub(err, ""))));
        }
        let status = i.status.ok_or_else(|| AiError::msg("El proveedor no contestó."))?;
        Ok(HttpResp { status, body: i.body.clone() })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn url_policy() {
        assert!(check_url("https://api.example.com/v1").is_ok());
        assert!(check_url("http://localhost:11434/v1").is_ok());
        assert!(check_url("http://127.0.0.1:8080").is_ok());
        assert!(check_url("http://[::1]:8080/x").is_ok());
        assert!(check_url("http://ejemplo.com/v1").is_err());
        assert!(check_url("http://localhost.evil.com/v1").is_err());
        assert!(check_url("https://user:pw@host.com").is_err());
        assert!(check_url("ftp://host.com").is_err());
        assert!(check_url("https://host .com").is_err());
        assert!(check_url("file:///etc/passwd").is_err());
    }

    #[test]
    fn debug_hides_secret_headers() {
        let r = HttpReq::new("POST", "https://x.test/").header("Authorization", "Bearer SECRETO123").header("x-api-key", "SECRETO123").header("accept", "a/b");
        let s = format!("{r:?}");
        assert!(!s.contains("SECRETO123") && s.contains("a/b"), "{s}");
    }
}
