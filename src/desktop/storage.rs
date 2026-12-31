use crate::Result;
use std::{
    fs,
    os::windows::ffi::OsStrExt,
    path::{Path, PathBuf},
    ptr::{null, null_mut},
};
use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
    },
    Storage::FileSystem::{MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH, MoveFileExW},
    System::Registry::{HKEY_CURRENT_USER, RRF_RT_REG_SZ, RegGetValueW},
};

pub fn key(id: &str) -> Option<String> {
    let name = format!("{}_API_KEY", id.to_ascii_uppercase());
    let name_w: Vec<_> = name.encode_utf16().chain([0]).collect();
    let mut buf = [0u16; 8192];
    let mut size = std::mem::size_of_val(&buf) as u32;
    // SAFETY: Both strings are null terminated and size is the output buffer in bytes.
    let result = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            windows_sys::core::w!("Environment"),
            name_w.as_ptr(),
            RRF_RT_REG_SZ,
            null_mut(),
            buf.as_mut_ptr().cast(),
            &mut size,
        )
    };
    let value = if result == 0 {
        String::from_utf16(&buf[..(size as usize / 2).saturating_sub(1)]).ok()
    } else {
        std::env::var(&name).ok()
    };
    buf.fill(0);
    value.filter(|s| !s.trim().is_empty())
}

fn transform(input: &[u8], protect: bool) -> Result<Vec<u8>> {
    if input.is_empty() || input.len() > 32 * 1024 * 1024 {
        return Err("Workspace must be between 1 byte and 32 MiB.".into());
    }
    let src = CRYPT_INTEGER_BLOB {
        cbData: input.len() as u32,
        pbData: input.as_ptr().cast_mut(),
    };
    let mut dst = CRYPT_INTEGER_BLOB::default();
    // SAFETY: DPAPI borrows the immutable input only during the call. The
    // output belongs to LocalFree. No machine-wide or UI flags are enabled.
    unsafe {
        let ok = if protect {
            CryptProtectData(
                &src,
                null(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut dst,
            )
        } else {
            CryptUnprotectData(
                &src,
                null_mut(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut dst,
            )
        };
        if ok == 0 || dst.pbData.is_null() {
            return Err(
                "Windows could not access the protected workspace for this account.".into(),
            );
        }
        let data = std::slice::from_raw_parts(dst.pbData, dst.cbData as usize).to_vec();
        LocalFree(dst.pbData.cast());
        Ok(data)
    }
}

pub fn folder() -> Result<PathBuf> {
    let dir = PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or("Missing LOCALAPPDATA")?)
        .join("Redloop");
    fs::create_dir_all(&dir).map_err(|_| "Could not open Redloop's local folder.")?;
    Ok(dir)
}

pub fn read(dir: &Path) -> Result<serde_json::Value> {
    let bytes = match fs::read(dir.join("workspace.bin")) {
        Ok(v) => v,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(serde_json::Value::Null),
        _ => return Err("Cannot read workspace.".into()),
    };
    serde_json::from_slice(&transform(&bytes, false)?)
        .map_err(|_| "Invalid local workspace.".into())
}

pub fn save(dir: &Path, state: &serde_json::Value) -> Result<()> {
    let data = serde_json::to_string(state).map_err(|_| "Invalid workspace.")?;
    if super::engine::mentions_key(&data) {
        return Err(
            "A draft or session contains a configured provider key. Remove it before saving."
                .into(),
        );
    }
    write_protected(dir, data.as_bytes())
}

// Only native provider credentials go through this path. Normal workspace
// writes always pass the key check above, including private browser state.
pub(super) fn save_providers(dir: &Path, data: &[u8]) -> Result<()> {
    let vault = dir.join("Providers");
    fs::create_dir_all(&vault).map_err(|_| "Cannot create the provider vault.")?;
    write_protected(&vault, data)
}

fn write_protected(dir: &Path, data: &[u8]) -> Result<()> {
    let protected = transform(data, true)?;
    let tmp = dir.join(format!("pending-{}.bin", std::process::id()));
    let target = dir.join("workspace.bin");
    fs::write(&tmp, protected).map_err(|_| "Couldn't save changes to the local workspace.")?;
    let wide = |path: &Path| {
        path.as_os_str()
            .encode_wide()
            .chain([0])
            .collect::<Vec<u16>>()
    };
    // SAFETY: Both path buffers remain alive through this synchronous call.
    if unsafe {
        MoveFileExW(
            wide(&tmp).as_ptr(),
            wide(&target).as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    } == 0
    {
        let _ = fs::remove_file(tmp);
        return Err("Couldn't replace the local workspace. Your previous copy is intact.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn protected_workspace_round_trip() {
        let clear = br#"{"test":"fictional report used by a local test"}"#;
        let bytes = transform(clear, true).unwrap();
        assert!(!bytes.windows(clear.len()).any(|w| w == clear));
        assert_eq!(transform(&bytes, false).unwrap(), clear);
    }
}
