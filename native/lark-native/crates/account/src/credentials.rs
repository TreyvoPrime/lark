//! OS-native secure credential storage (Windows Credential Manager, macOS Keychain, Linux Secret Service).

use std::collections::BTreeMap;
use std::io;
use std::sync::Mutex;

pub trait CredentialStore: Send + Sync {
    fn get_secret(&self, key: &str) -> io::Result<Option<String>>;
    fn set_secret(&self, key: &str, value: &str) -> io::Result<()>;
    fn delete_secret(&self, key: &str) -> io::Result<()>;
    fn backend_name(&self) -> &'static str;
}

/// In-memory credential store for unit tests and isolated sessions.
#[derive(Default)]
pub struct MemoryCredentialStore {
    entries: Mutex<BTreeMap<String, String>>,
}

impl CredentialStore for MemoryCredentialStore {
    fn get_secret(&self, key: &str) -> io::Result<Option<String>> {
        let guard = self.entries.lock().map_err(|_| io::Error::other("lock poisoned"))?;
        Ok(guard.get(key).cloned())
    }

    fn set_secret(&self, key: &str, value: &str) -> io::Result<()> {
        let mut guard = self.entries.lock().map_err(|_| io::Error::other("lock poisoned"))?;
        guard.insert(key.to_owned(), value.to_owned());
        Ok(())
    }

    fn delete_secret(&self, key: &str) -> io::Result<()> {
        let mut guard = self.entries.lock().map_err(|_| io::Error::other("lock poisoned"))?;
        guard.remove(key);
        Ok(())
    }

    fn backend_name(&self) -> &'static str {
        "memory-test"
    }
}

/// Production OS-native credential store.
pub struct OsCredentialStore {
    service: String,
}

impl Default for OsCredentialStore {
    fn default() -> Self {
        Self::new("LarkIDE")
    }
}

impl OsCredentialStore {
    pub fn new(service: &str) -> Self {
        Self {
            service: service.to_owned(),
        }
    }

    fn target_name(&self, key: &str) -> String {
        format!("{}:{}", self.service, key)
    }
}

impl CredentialStore for OsCredentialStore {
    fn get_secret(&self, key: &str) -> io::Result<Option<String>> {
        let target = self.target_name(key);
        #[cfg(windows)]
        {
            win32::read(&target)
        }
        #[cfg(target_os = "macos")]
        {
            macos::read(&self.service, key)
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            linux::read(&self.service, key, &target)
        }
    }

    fn set_secret(&self, key: &str, value: &str) -> io::Result<()> {
        let target = self.target_name(key);
        #[cfg(windows)]
        {
            win32::write(&target, value)
        }
        #[cfg(target_os = "macos")]
        {
            macos::write(&self.service, key, value)
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            linux::write(&self.service, key, &target, value)
        }
    }

    fn delete_secret(&self, key: &str) -> io::Result<()> {
        let target = self.target_name(key);
        #[cfg(windows)]
        {
            win32::delete(&target)
        }
        #[cfg(target_os = "macos")]
        {
            macos::delete(&self.service, key)
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            linux::delete(&self.service, key, &target)
        }
    }

    fn backend_name(&self) -> &'static str {
        #[cfg(windows)]
        {
            "windows-credential-manager"
        }
        #[cfg(target_os = "macos")]
        {
            "macos-keychain"
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            "linux-secret-service"
        }
    }
}

#[cfg(windows)]
mod win32 {
    use core::ffi::c_void;
    use std::io;

    const CRED_TYPE_GENERIC: u32 = 1;
    const CRED_PERSIST_LOCAL_MACHINE: u32 = 2;
    const ERROR_NOT_FOUND: i32 = 1168;

    #[repr(C)]
    struct CredentialW {
        flags: u32,
        cred_type: u32,
        target_name: *mut u16,
        comment: *mut u16,
        last_written: [u32; 2],
        credential_blob_size: u32,
        credential_blob: *mut u8,
        persist: u32,
        attribute_count: u32,
        attributes: *mut c_void,
        target_alias: *mut u16,
        user_name: *mut u16,
    }

    #[link(name = "advapi32")]
    extern "system" {
        fn CredWriteW(credential: *const CredentialW, flags: u32) -> i32;
        fn CredReadW(
            target_name: *const u16,
            cred_type: u32,
            flags: u32,
            credential: *mut *mut CredentialW,
        ) -> i32;
        fn CredDeleteW(target_name: *const u16, cred_type: u32, flags: u32) -> i32;
        fn CredFree(buffer: *mut c_void);
    }

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn write(target: &str, secret: &str) -> io::Result<()> {
        let mut target_w = to_wide(target);
        let mut user_w = to_wide("lark");
        let mut bytes = secret.as_bytes().to_vec();
        let cred = CredentialW {
            flags: 0,
            cred_type: CRED_TYPE_GENERIC,
            target_name: target_w.as_mut_ptr(),
            comment: core::ptr::null_mut(),
            last_written: [0, 0],
            credential_blob_size: u32::try_from(bytes.len())
                .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "secret too large"))?,
            credential_blob: bytes.as_mut_ptr(),
            persist: CRED_PERSIST_LOCAL_MACHINE,
            attribute_count: 0,
            attributes: core::ptr::null_mut(),
            target_alias: core::ptr::null_mut(),
            user_name: user_w.as_mut_ptr(),
        };
        let ok = unsafe { CredWriteW(&cred, 0) };
        if ok == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    pub fn read(target: &str) -> io::Result<Option<String>> {
        let target_w = to_wide(target);
        let mut ptr: *mut CredentialW = core::ptr::null_mut();
        let ok = unsafe { CredReadW(target_w.as_ptr(), CRED_TYPE_GENERIC, 0, &mut ptr) };
        if ok == 0 {
            let err = io::Error::last_os_error();
            if err.raw_os_error() == Some(ERROR_NOT_FOUND) {
                return Ok(None);
            }
            return Err(err);
        }
        let result = unsafe {
            let cred = &*ptr;
            if cred.credential_blob.is_null() || cred.credential_blob_size == 0 {
                Ok(Some(String::new()))
            } else {
                let slice = std::slice::from_raw_parts(
                    cred.credential_blob,
                    cred.credential_blob_size as usize,
                );
                String::from_utf8(slice.to_vec())
                    .map(Some)
                    .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
            }
        };
        unsafe { CredFree(ptr as *mut c_void) };
        result
    }

    pub fn delete(target: &str) -> io::Result<()> {
        let target_w = to_wide(target);
        let ok = unsafe { CredDeleteW(target_w.as_ptr(), CRED_TYPE_GENERIC, 0) };
        if ok == 0 {
            let err = io::Error::last_os_error();
            if err.raw_os_error() == Some(ERROR_NOT_FOUND) {
                return Ok(());
            }
            return Err(err);
        }
        Ok(())
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use std::io;
    use std::process::{Command, Stdio};

    pub fn write(service: &str, account: &str, secret: &str) -> io::Result<()> {
        let status = Command::new("security")
            .args([
                "add-generic-password",
                "-U",
                "-s",
                service,
                "-a",
                account,
                "-w",
                secret,
            ])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()?;
        if status.success() {
            Ok(())
        } else {
            Err(io::Error::other("security add-generic-password failed"))
        }
    }

    pub fn read(service: &str, account: &str) -> io::Result<Option<String>> {
        let out = Command::new("security")
            .args(["find-generic-password", "-s", service, "-a", account, "-w"])
            .output()?;
        if out.status.success() {
            let val = String::from_utf8_lossy(&out.stdout)
                .trim_end_matches(['\r', '\n'])
                .to_owned();
            Ok(Some(val))
        } else {
            Ok(None)
        }
    }

    pub fn delete(service: &str, account: &str) -> io::Result<()> {
        let _ = Command::new("security")
            .args(["delete-generic-password", "-s", service, "-a", account])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()?;
        Ok(())
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
mod linux {
    use std::fs;
    use std::io::{self, Write};
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;
    use std::process::{Command, Stdio};

    fn fallback_path(target: &str) -> PathBuf {
        let home = std::env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("/tmp"));
        let safe = target.replace(['/', '\\', ':'], "_");
        home.join(".lark").join("credentials").join(safe)
    }

    pub fn write(service: &str, account: &str, target: &str, secret: &str) -> io::Result<()> {
        if let Ok(mut child) = Command::new("secret-tool")
            .args([
                "store",
                "--label",
                "Lark Account Session",
                "service",
                service,
                "account",
                account,
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        {
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(secret.as_bytes());
            }
            if let Ok(status) = child.wait() {
                if status.success() {
                    return Ok(());
                }
            }
        }
        let path = fallback_path(target);
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(&path, secret.as_bytes())?;
        let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
        Ok(())
    }

    pub fn read(service: &str, account: &str, target: &str) -> io::Result<Option<String>> {
        if let Ok(out) = Command::new("secret-tool")
            .args(["lookup", "service", service, "account", account])
            .output()
        {
            if out.status.success() {
                return Ok(Some(String::from_utf8_lossy(&out.stdout).into_owned()));
            }
        }
        let path = fallback_path(target);
        match fs::read_to_string(&path) {
            Ok(s) => Ok(Some(s)),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e),
        }
    }

    pub fn delete(service: &str, account: &str, target: &str) -> io::Result<()> {
        let _ = Command::new("secret-tool")
            .args(["clear", "service", service, "account", account])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        let path = fallback_path(target);
        if path.exists() {
            let _ = fs::remove_file(path);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_store_roundtrip() {
        let store = MemoryCredentialStore::default();
        assert_eq!(store.get_secret("session").unwrap(), None);
        store.set_secret("session", "tok_123").unwrap();
        assert_eq!(store.get_secret("session").unwrap().as_deref(), Some("tok_123"));
        store.delete_secret("session").unwrap();
        assert_eq!(store.get_secret("session").unwrap(), None);
    }
}
