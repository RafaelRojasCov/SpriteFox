//! Pruebas de punta a punta con un servidor local de mentira: la red de verdad
//! (NSURLSession), el Llavero de verdad (con un servicio de prueba y un valor
//! inventado que se borra al acabar) y las órdenes tal como las llama la ventana.

use super::*;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::time::Duration;

const KEY: &str = "valor-inventado-ABCDEF123456";
const PNG: [u8; 12] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0];

type Handler = Box<dyn Fn(&str, &str) -> (u16, Vec<(String, String)>, Vec<u8>) + Send + Sync>;

/// Servidor mínimo: guarda cada petición cruda y contesta con `handler(ruta, petición)`.
struct Server {
    port: u16,
    seen: Arc<Mutex<Vec<String>>>,
}

impl Server {
    fn start(handler: Handler) -> Server {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let s2 = seen.clone();
        let handler = Arc::new(handler);
        std::thread::spawn(move || {
            for stream in l.incoming() {
                let Ok(mut st) = stream else { break };
                let (seen, handler) = (s2.clone(), handler.clone());
                std::thread::spawn(move || {
                    st.set_read_timeout(Some(Duration::from_secs(5))).ok();
                    let mut buf = Vec::new();
                    let mut tmp = [0u8; 8192];
                    loop {
                        let n = st.read(&mut tmp).unwrap_or(0);
                        buf.extend_from_slice(&tmp[..n]);
                        let text = String::from_utf8_lossy(&buf).into_owned();
                        if let Some(h) = text.find("\r\n\r\n") {
                            let len = text[..h].lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0))).unwrap_or(0);
                            if buf.len() >= h + 4 + len {
                                break;
                            }
                        }
                        if n == 0 {
                            break;
                        }
                    }
                    let req = String::from_utf8_lossy(&buf).into_owned();
                    let path = req.split_whitespace().nth(1).unwrap_or("/").to_string();
                    seen.lock().unwrap().push(req.clone());
                    let (status, headers, body) = handler(&path, &req);
                    let mut out = format!("HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n", body.len());
                    for (k, v) in headers {
                        out.push_str(&format!("{k}: {v}\r\n"));
                    }
                    out.push_str("\r\n");
                    let _ = st.write_all(out.as_bytes()).and_then(|_| st.write_all(&body));
                });
            }
        });
        Server { port, seen }
    }
    fn url(&self) -> String {
        format!("http://127.0.0.1:{}/v1", self.port)
    }
    fn origin(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }
    fn requests(&self) -> Vec<String> {
        self.seen.lock().unwrap().clone()
    }
}

fn json_reply(status: u16, v: serde_json::Value) -> (u16, Vec<(String, String)>, Vec<u8>) {
    (status, vec![("Content-Type".into(), "application/json".into())], v.to_string().into_bytes())
}

/// Deja el Llavero y el permiso listos para el servidor propio y lo limpia al acabar.
struct Setup {
    url: String,
}
impl Setup {
    fn new(server: &Server, with_key: bool) -> Setup {
        let url = server.url();
        let acc = account("custom", Some(&url)).unwrap();
        if with_key {
            ai_key_set("custom".into(), KEY.into(), Some(url.clone())).unwrap();
        } else {
            keychain::remove(&acc).unwrap();
        }
        ai_consent_set("custom".into(), Some(url.clone())).unwrap();
        Setup { url }
    }
}
impl Drop for Setup {
    fn drop(&mut self) {
        let _ = ai_key_delete("custom".into(), Some(self.url.clone()));
        let _ = std::fs::remove_file(consent_path());
    }
}

fn chat_args() -> ChatArgs {
    ChatArgs { prompt: "hola".into(), ..Default::default() }
}

// El Llavero y el archivo de permisos son comunes a todo el proceso de pruebas: una a una.
fn serial() -> std::sync::MutexGuard<'static, ()> {
    static L: Mutex<()> = Mutex::new(());
    L.lock().unwrap_or_else(|e| e.into_inner())
}

#[test]
fn a1_real_transport_sends_the_exact_request_and_reads_the_answer() {
    let _g = serial();
    let srv = Server::start(Box::new(|_, _| json_reply(200, serde_json::json!({"choices": [{"message": {"content": "{\"ok\":true}"}, "finish_reason": "stop"}]}))));
    let s = Setup::new(&srv, true);
    let mut io = NsIo::new(Arc::new(AtomicBool::new(false)));
    let out = run_chat(&mut io, "custom", Some(&s.url), "m-1", chat_args()).unwrap();
    assert_eq!(out, "{\"ok\":true}");
    let req = srv.requests().remove(0);
    assert!(req.starts_with("POST /v1/chat/completions HTTP/1.1"), "{req}");
    let low = req.to_ascii_lowercase();
    assert!(low.contains(&format!("authorization: bearer {}", KEY.to_ascii_lowercase())), "{req}");
    assert!(low.contains("content-type: application/json"));
    assert!(req.contains(r#""model":"m-1""#) && req.contains(r#""content":"hola""#), "{req}");
}

#[test]
fn a1_real_transport_http_errors() {
    let _g = serial();
    for (status, needle) in [(401, "rechazó la clave"), (429, "429"), (500, "falló (500)")] {
        let srv = Server::start(Box::new(move |_, _| json_reply(status, serde_json::json!({"error": {"message": "algo falló"}}))));
        let s = Setup::new(&srv, true);
        let mut io = NsIo::new(Arc::new(AtomicBool::new(false)));
        let e = run_chat(&mut io, "custom", Some(&s.url), "m", chat_args()).unwrap_err().text();
        assert!(e.contains(needle), "{status}: {e}");
    }
}

#[test]
fn a2_the_key_never_appears_in_outputs_even_if_the_server_echoes_it() {
    let _g = serial();
    // Un servidor malicioso/torpe que devuelve la clave en el error y en las cabeceras.
    let srv = Server::start(Box::new(|_, req| {
        let echoed = req.lines().find(|l| l.to_ascii_lowercase().starts_with("authorization")).unwrap_or("").to_string();
        (400, vec![("X-Eco".into(), echoed.clone())], serde_json::json!({"error": {"message": format!("tu cabecera fue: {echoed}, clave {}", KEY)}}).to_string().into_bytes())
    }));
    let s = Setup::new(&srv, true);
    let mut io = NsIo::new(Arc::new(AtomicBool::new(false)));
    let mut seen = Vec::new();
    seen.push(run_chat(&mut io, "custom", Some(&s.url), "m", chat_args()).unwrap_err().text());
    seen.push(run_models(&mut io, "custom", Some(&s.url)).unwrap_err().text());
    seen.push(format!("{:?}", run_image(&mut io, "custom", Some(&s.url), "m", ImageArgs { prompt: "x".into(), width: 8, height: 8, ..Default::default() })));
    // Las órdenes que ve la ventana, serializadas tal cual salen.
    seen.push(serde_json::to_string(&ai_status(Some(s.url.clone()))).unwrap());
    seen.push(format!("{:?}", ai_chat(1, "custom".into(), "m".into(), Some(s.url.clone()), chat_args())));
    seen.push(format!("{:?}", ai_models(2, "custom".into(), Some(s.url.clone()))));
    seen.push(format!("{:?}", ai_key_set("custom".into(), KEY.into(), Some(s.url.clone()))));
    // Las peticiones guardan la clave en cabeceras, pero su Debug no la enseña.
    let r = providers::compat::Compat::new(&s.url).unwrap().chat_request(KEY, "m", &ChatReq { prompt: "x".into(), max_tokens: 20, ..Default::default() }).unwrap();
    seen.push(format!("{r:?}"));
    for text in &seen {
        assert!(!text.contains(KEY) && !text.contains("ABCDEF123456") && !text.contains("inventado-ABC"), "la clave salió: {text}");
    }
    // Y el estado dice que hay clave, sin decir cuál.
    let st = ai_status(Some(s.url.clone()));
    assert!(st.iter().find(|p| p.id == "custom").unwrap().has_key);
}

#[test]
fn a2_no_command_returns_a_key_and_there_is_no_getter() {
    // `keychain::get` es privado al módulo `ai`: ninguna orden de Tauri puede devolver una clave.
    let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/ai/mod.rs")).unwrap();
    let commands: Vec<&str> = src.split("#[tauri::command").skip(1).map(|c| c.split("\n}\n").next().unwrap_or("")).collect();
    assert!(commands.len() >= 8);
    assert!(commands.iter().all(|c| !c.contains("keychain::get") && !c.contains("key_for(")), "ninguna orden lee la clave");
    let kc = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/ai/keychain.rs")).unwrap();
    assert!(kc.contains("pub(super) fn get") && !kc.lines().any(|l| l.starts_with("pub fn get")));
    let lib = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs")).unwrap();
    assert!(lib.contains("ai::ai_status") && !lib.contains("ai::ai_key_get") && !lib.contains("ai::ai_key_read"));
}

#[test]
fn a2_no_logging_in_the_ai_module() {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/src/ai");
    fn walk(d: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
        for e in std::fs::read_dir(d).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() { walk(&p, out) } else if p.extension().is_some_and(|x| x == "rs") { out.push(p) }
        }
    }
    let mut files = Vec::new();
    walk(std::path::Path::new(dir), &mut files);
    for f in files.into_iter().filter(|f| !f.ends_with("tests.rs")) {
        let s = std::fs::read_to_string(&f).unwrap();
        let prod = s.split("#[cfg(test)]").next().unwrap();
        for bad in ["println!", "eprintln!", "dbg!", "log::", "tracing::"] {
            assert!(!prod.contains(bad), "{} usa {bad}", f.display());
        }
    }
}

#[test]
fn a3_http_to_a_remote_host_is_rejected_and_local_http_works() {
    let _g = serial();
    assert!(ai_key_set("custom".into(), "x-inventado-123456".into(), Some("http://ejemplo.com/v1".into())).unwrap_err().contains("https://"));
    assert!(ai_consent_set("custom".into(), Some("http://192.168.1.4/v1".into())).is_err());
    let mut io = NsIo::new(Arc::new(AtomicBool::new(false)));
    // El transporte también lo rechaza aunque alguien se lo salte.
    let e = io.send(&http::HttpReq::new("GET", "http://ejemplo.com/x")).unwrap_err().text();
    assert!(e.contains("https://"), "{e}");
}

#[test]
fn a3_redirect_to_another_origin_does_not_carry_the_key() {
    let _g = serial();
    let other = Server::start(Box::new(|_, _| json_reply(200, serde_json::json!({"choices": [{"message": {"content": "no debería llegar"}}]}))));
    let target = other.origin();
    let srv = Server::start(Box::new(move |_, _| (307, vec![("Location".into(), format!("{target}/robada"))], vec![])));
    let s = Setup::new(&srv, true);
    let mut io = NsIo::new(Arc::new(AtomicBool::new(false)));
    let e = run_chat(&mut io, "custom", Some(&s.url), "m", chat_args()).unwrap_err().text();
    assert!(e.contains("otro servidor"), "{e}");
    std::thread::sleep(Duration::from_millis(300));
    assert!(other.requests().is_empty(), "el otro servidor no debe recibir nada: {:?}", other.requests());
    assert!(!other.requests().iter().any(|r| r.contains(KEY)));
}

#[test]
fn a3_redirect_to_the_same_origin_is_followed_with_the_key() {
    let _g = serial();
    let srv = Server::start(Box::new(|path, _| {
        if path.ends_with("/chat/completions") {
            (307, vec![("Location".into(), "/v1/aqui".into())], vec![])
        } else {
            json_reply(200, serde_json::json!({"choices": [{"message": {"content": "llegó"}}]}))
        }
    }));
    let s = Setup::new(&srv, true);
    let mut io = NsIo::new(Arc::new(AtomicBool::new(false)));
    assert_eq!(run_chat(&mut io, "custom", Some(&s.url), "m", chat_args()).unwrap(), "llegó");
    assert!(srv.requests()[1].to_ascii_lowercase().contains("authorization: bearer"));
}

#[test]
fn a5_cancel_cuts_a_slow_request_fast() {
    let _g = serial();
    let srv = Server::start(Box::new(|_, _| {
        std::thread::sleep(Duration::from_secs(8));
        json_reply(200, serde_json::json!({}))
    }));
    let s = Setup::new(&srv, true);
    let flag = Arc::new(AtomicBool::new(false));
    let f2 = flag.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(400));
        f2.store(true, Ordering::Relaxed);
    });
    let t = std::time::Instant::now();
    let e = run_chat(&mut NsIo::new(flag), "custom", Some(&s.url), "m", chat_args()).unwrap_err();
    assert_eq!(e, AiError::Cancelled);
    assert!(t.elapsed() < Duration::from_secs(3), "tardó {:?}", t.elapsed());
}

#[test]
fn a5_ai_cancel_command_flags_the_job() {
    let flag = Arc::new(AtomicBool::new(false));
    jobs().lock().unwrap().insert(77, flag.clone());
    ai_cancel(77);
    assert!(flag.load(Ordering::Relaxed));
    jobs().lock().unwrap().remove(&77);
    ai_cancel(78); // un trabajo que no existe no hace nada
}

#[test]
fn a8_huge_and_non_image_responses_are_refused() {
    let _g = serial();
    // Enorme: más que el tope de texto.
    let srv = Server::start(Box::new(|_, _| (200, vec![], vec![b'a'; providers::MAX_TEXT + 1024])));
    let s = Setup::new(&srv, true);
    let mut io = NsIo::new(Arc::new(AtomicBool::new(false)));
    let e = run_chat(&mut io, "custom", Some(&s.url), "m", chat_args()).unwrap_err().text();
    assert!(e.contains("demasiado grande"), "{e}");
    // Una imagen que no lo es.
    let fake = b64::encode(b"esto no es una imagen");
    let srv = Server::start(Box::new(move |_, _| json_reply(200, serde_json::json!({"data": [{"b64_json": fake}]}))));
    let s = Setup::new(&srv, true);
    let args = ImageArgs { prompt: "x".into(), width: 16, height: 16, ..Default::default() };
    let e = run_image(&mut io, "custom", Some(&s.url), "m", args).unwrap_err().text();
    assert!(e.contains("no devolvió una imagen válida"), "{e}");
    // Y una buena pasa, con su tipo.
    let ok = b64::encode(&PNG);
    let srv = Server::start(Box::new(move |_, _| json_reply(200, serde_json::json!({"data": [{"b64_json": ok}]}))));
    let s = Setup::new(&srv, true);
    let args = ImageArgs { prompt: "x".into(), width: 16, height: 16, ..Default::default() };
    let out = run_image(&mut io, "custom", Some(&s.url), "m", args).unwrap();
    assert_eq!((out.mime.as_str(), b64::decode(&out.png).unwrap()), ("image/png", PNG.to_vec()));
}

#[test]
fn nothing_is_sent_without_a_key_or_without_consent() {
    let _g = serial();
    let srv = Server::start(Box::new(|_, _| json_reply(200, serde_json::json!({"choices": [{"message": {"content": "x"}}]}))));
    let mut io = NsIo::new(Arc::new(AtomicBool::new(false)));
    // Un proveedor con clave obligatoria y sin ella: falta la clave, y no sale nada.
    assert_eq!(run_chat(&mut io, "claude", None, "m", chat_args()).unwrap_err(), AiError::NoKey);
    // Servidor propio con clave opcional pero sin aceptar el aviso: tampoco sale nada.
    let url = srv.url();
    let _ = std::fs::remove_file(consent_path());
    let e = run_chat(&mut io, "custom", Some(&url), "m", chat_args()).unwrap_err().text();
    assert!(e.contains("aceptar el aviso"), "{e}");
    assert!(srv.requests().is_empty());
    // Con el aviso aceptado y sin clave (Ollama) sí.
    let _s = Setup::new(&srv, false);
    assert!(run_chat(&mut io, "custom", Some(&url), "m", chat_args()).is_ok());
    assert!(!srv.requests()[0].to_ascii_lowercase().contains("authorization"));
}

#[test]
fn the_custom_key_is_tied_to_its_address() {
    let _g = serial();
    let a = Server::start(Box::new(|_, _| json_reply(200, serde_json::json!({"data": []}))));
    let b = Server::start(Box::new(|_, _| json_reply(200, serde_json::json!({"data": []}))));
    let _sa = Setup::new(&a, true);
    let st = |u: &str| ai_status(Some(u.to_string())).into_iter().find(|p| p.id == "custom").unwrap().has_key;
    assert!(st(&a.url()));
    assert!(!st(&b.url()), "con otra dirección la clave guardada no existe");
    ai_key_delete("custom".into(), Some(a.url())).unwrap();
    assert!(!st(&a.url()));
}

#[test]
fn input_images_and_prompts_are_checked() {
    assert!(decode_input(&["no es base64!".into()]).is_err());
    assert!(decode_input(&[b64::encode(b"texto")]).is_err());
    assert!(decode_input(&[b64::encode(&PNG)]).is_ok());
    assert!(decode_input(&vec![b64::encode(&PNG); 5]).is_err());
    assert!(ai_key_set("claude".into(), "con espacios".into(), None).is_err());
    assert!(ai_key_set("claude".into(), "".into(), None).is_err());
    assert!(ai_key_set("nadie".into(), "abc-inventada".into(), None).is_err());
}
