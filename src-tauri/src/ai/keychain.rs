//! Llavero de macOS (Security.framework) por FFI, sin dependencias nuevas.
//!
//! Las claves viven SOLO aquí. `get` es `pub(super)`: lo usa Rust para firmar
//! una petición y no hay ningún comando que se lo devuelva a la ventana.

use super::error::{AiError, AiResult};

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2_foundation::{NSData, NSDictionary, NSNumber, NSString};
    use std::ffi::c_void;

    #[link(name = "Security", kind = "framework")]
    unsafe extern "C" {
        static kSecClass: *const c_void;
        static kSecClassGenericPassword: *const c_void;
        static kSecAttrService: *const c_void;
        static kSecAttrAccount: *const c_void;
        static kSecValueData: *const c_void;
        static kSecReturnData: *const c_void;
        static kSecMatchLimit: *const c_void;
        static kSecMatchLimitOne: *const c_void;
        fn SecItemAdd(attributes: *const c_void, result: *mut *const c_void) -> i32;
        fn SecItemCopyMatching(query: *const c_void, result: *mut *const c_void) -> i32;
        fn SecItemUpdate(query: *const c_void, attributes: *const c_void) -> i32;
        fn SecItemDelete(query: *const c_void) -> i32;
    }

    const ERR_SEC_ITEM_NOT_FOUND: i32 = -25300;
    const ERR_SEC_DUPLICATE_ITEM: i32 = -25299;

    /// Una constante `CFStringRef` de Security vista como NSString (están unidos sin coste).
    unsafe fn cf<'a>(p: *const c_void) -> &'a AnyObject {
        unsafe { &*(p as *const AnyObject) }
    }

    fn dict(pairs: &[(*const c_void, &AnyObject)]) -> Retained<NSDictionary<NSString, AnyObject>> {
        let keys: Vec<&NSString> = pairs.iter().map(|(k, _)| unsafe { &*(*k as *const NSString) }).collect();
        let vals: Vec<&AnyObject> = pairs.iter().map(|(_, v)| *v).collect();
        NSDictionary::from_slices(&keys, &vals)
    }

    fn describe(code: i32) -> AiError {
        AiError::msg(format!("El Llavero de macOS no lo permitió (código {code})."))
    }

    fn base<'a>(service: &'a NSString, account: &'a NSString) -> Vec<(*const c_void, &'a AnyObject)> {
        unsafe { vec![(kSecClass, cf(kSecClassGenericPassword)), (kSecAttrService, service.as_ref()), (kSecAttrAccount, account.as_ref())] }
    }

    pub fn set(service: &str, account: &str, secret: &str) -> AiResult<()> {
        let (service, account) = (NSString::from_str(service), NSString::from_str(account));
        let data = NSData::with_bytes(secret.as_bytes());
        let mut add = base(&service, &account);
        add.push((unsafe { kSecValueData }, data.as_ref()));
        let status = unsafe { SecItemAdd(Retained::as_ptr(&dict(&add)) as *const c_void, std::ptr::null_mut()) };
        if status == 0 {
            return Ok(());
        }
        if status != ERR_SEC_DUPLICATE_ITEM {
            return Err(describe(status));
        }
        let query = dict(&base(&service, &account));
        let change = dict(&[(unsafe { kSecValueData }, data.as_ref())]);
        let status = unsafe { SecItemUpdate(Retained::as_ptr(&query) as *const c_void, Retained::as_ptr(&change) as *const c_void) };
        if status == 0 { Ok(()) } else { Err(describe(status)) }
    }

    pub fn get(service: &str, account: &str) -> AiResult<Option<String>> {
        let (service, account) = (NSString::from_str(service), NSString::from_str(account));
        let yes = NSNumber::numberWithBool(true);
        let mut q = base(&service, &account);
        q.push((unsafe { kSecReturnData }, yes.as_ref()));
        q.push((unsafe { kSecMatchLimit }, unsafe { cf(kSecMatchLimitOne) }));
        let query = dict(&q);
        let mut out: *const c_void = std::ptr::null();
        let status = unsafe { SecItemCopyMatching(Retained::as_ptr(&query) as *const c_void, &mut out) };
        if status == ERR_SEC_ITEM_NOT_FOUND {
            return Ok(None);
        }
        if status != 0 || out.is_null() {
            return Err(describe(status));
        }
        // El resultado es un CFData con +1: se toma su propiedad.
        let data: Retained<NSData> = unsafe { Retained::from_raw(out as *mut NSData) }.ok_or_else(|| describe(status))?;
        Ok(Some(String::from_utf8_lossy(&data.to_vec()).into_owned()))
    }

    pub fn exists(service: &str, account: &str) -> AiResult<bool> {
        let (service, account) = (NSString::from_str(service), NSString::from_str(account));
        // Sin pedir el dato: así macOS no pregunta por la contraseña solo para saber si existe.
        let query = dict(&base(&service, &account));
        let status = unsafe { SecItemCopyMatching(Retained::as_ptr(&query) as *const c_void, std::ptr::null_mut()) };
        match status {
            0 => Ok(true),
            ERR_SEC_ITEM_NOT_FOUND => Ok(false),
            s => Err(describe(s)),
        }
    }

    pub fn delete(service: &str, account: &str) -> AiResult<()> {
        let (service, account) = (NSString::from_str(service), NSString::from_str(account));
        let query = dict(&base(&service, &account));
        let status = unsafe { SecItemDelete(Retained::as_ptr(&query) as *const c_void) };
        if status == 0 || status == ERR_SEC_ITEM_NOT_FOUND { Ok(()) } else { Err(describe(status)) }
    }
}

#[cfg(not(target_os = "macos"))]
mod mac {
    use super::*;
    pub fn set(_: &str, _: &str, _: &str) -> AiResult<()> {
        Err(AiError::msg("Guardar claves solo funciona en macOS."))
    }
    pub fn get(_: &str, _: &str) -> AiResult<Option<String>> {
        Ok(None)
    }
    pub fn exists(_: &str, _: &str) -> AiResult<bool> {
        Ok(false)
    }
    pub fn delete(_: &str, _: &str) -> AiResult<()> {
        Ok(())
    }
}

/// El servicio del Llavero. Las pruebas usan siempre otro, para no tocar claves reales.
pub fn service() -> String {
    #[cfg(test)]
    return tests::test_service();
    #[cfg(not(test))]
    return "app.spritefox.editor.ai".to_string();
}

pub fn save(provider: &str, key: &str) -> AiResult<()> {
    mac::set(&service(), provider, key)
}
pub(super) fn get(provider: &str) -> AiResult<Option<String>> {
    mac::get(&service(), provider)
}
pub fn has(provider: &str) -> AiResult<bool> {
    mac::exists(&service(), provider)
}
pub fn remove(provider: &str) -> AiResult<()> {
    mac::delete(&service(), provider)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// Un servicio de prueba propio: nunca el de las claves de verdad.
    pub fn test_service() -> String {
        format!("app.spritefox.editor.ai.prueba-{}", std::process::id())
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn keychain_round_trip_with_an_invented_value() {
        let svc = test_service();
        let (acc, v1, v2) = ("prueba", "valor-inventado-111", "valor-inventado-222");
        assert!(!mac::exists(&svc, acc).unwrap());
        mac::set(&svc, acc, v1).unwrap();
        assert!(mac::exists(&svc, acc).unwrap());
        assert_eq!(mac::get(&svc, acc).unwrap().as_deref(), Some(v1));
        mac::set(&svc, acc, v2).unwrap(); // actualiza
        assert_eq!(mac::get(&svc, acc).unwrap().as_deref(), Some(v2));
        mac::delete(&svc, acc).unwrap();
        assert_eq!(mac::get(&svc, acc).unwrap(), None);
        mac::delete(&svc, acc).unwrap(); // borrar lo que no hay no falla
    }
}
