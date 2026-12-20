//! Errores de la IA: siempre un mensaje en español claro, nunca con la clave.

use std::fmt;

#[derive(Debug, Clone, PartialEq)]
pub enum AiError {
    /// El proveedor no tiene clave guardada.
    NoKey,
    /// Cancelada por la persona.
    Cancelled,
    /// Pasó el tiempo límite.
    Timeout,
    /// Cualquier otro: ya redactado para mostrarse.
    Msg(String),
}

impl AiError {
    pub fn msg(s: impl Into<String>) -> Self {
        AiError::Msg(s.into())
    }
    /// El texto para la persona. Nunca lleva la clave (ver `scrub`).
    pub fn text(&self) -> String {
        match self {
            AiError::NoKey => "Falta la clave de este proveedor. Añádela en Ajustes › IA.".into(),
            AiError::Cancelled => "Cancelado.".into(),
            AiError::Timeout => "El proveedor tardó demasiado en contestar. Inténtalo otra vez.".into(),
            AiError::Msg(s) => s.clone(),
        }
    }
}

impl fmt::Display for AiError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.text())
    }
}

pub type AiResult<T> = Result<T, AiError>;

/// Texto de un servidor, recortado y sin la clave ni nada que lo parezca.
/// Quita la clave entera y también cualquier trozo largo de ella (los
/// servidores a veces devuelven la clave «enmascarada»).
pub fn scrub(text: &str, key: &str) -> String {
    let mut out: String = text.chars().filter(|c| !c.is_control() || *c == '\n').take(400).collect();
    if key.len() >= 6 {
        out = out.replace(key, "…");
        // Trozos de 6 o más caracteres de la clave.
        let chars: Vec<char> = key.chars().collect();
        for w in (6..=chars.len().min(12)).rev() {
            for i in 0..=chars.len() - w {
                let piece: String = chars[i..i + w].iter().collect();
                if out.contains(&piece) {
                    out = out.replace(&piece, "…");
                }
            }
        }
    }
    // Lo que parece una clave (sk-…, AIza…, xai-…) aunque no sea la nuestra.
    let mut words: Vec<String> = Vec::new();
    for w in out.split(' ') {
        let t = w.trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_');
        let keyish = t.len() >= 16 && t.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') && (t.starts_with("sk-") || t.starts_with("AIza") || t.starts_with("xai-") || t.starts_with("Bearer"));
        words.push(if keyish { w.replace(t, "…") } else { w.to_string() });
    }
    words.join(" ").trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scrub_removes_the_key_and_pieces_of_it() {
        let key = "sk-inventada-1234567890abcdef";
        let s = scrub(&format!("Incorrect key {key} and masked sk-inventada-12***"), key);
        assert!(!s.contains("inventada") && !s.contains("1234567890"), "{s}");
        assert!(scrub("hola", "").contains("hola"));
    }

    #[test]
    fn scrub_hides_things_that_look_like_keys() {
        let s = scrub("clave sk-proj-AAAAAAAAAAAAAAAAAAAA mala", "otra-cosa-larga");
        assert!(!s.contains("AAAA"), "{s}");
    }
}
