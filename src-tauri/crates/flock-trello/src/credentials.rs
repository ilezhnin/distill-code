use std::path::{Path, PathBuf};

#[cfg_attr(windows, derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(windows, serde(deny_unknown_fields))]
pub(super) struct Credentials {
    pub key: String,
    pub token: String,
}

impl Credentials {
    pub fn new(key: String, token: String) -> Result<Self, String> {
        let key = key.trim();
        let token = token.trim();
        let valid = |value: &str| {
            !value.is_empty()
                && value.len() <= 512
                && value.bytes().all(|byte| {
                    byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~')
                })
        };
        if !valid(key) || !valid(token) {
            return Err("Enter a valid Trello API key and token.".into());
        }
        Ok(Self {
            key: key.into(),
            token: token.into(),
        })
    }
}

const FILE_NAME: &str = "trello.credentials";

pub(super) fn path(root: &Path) -> PathBuf {
    root.join("extensions").join(FILE_NAME)
}

pub(super) use platform::{load, open_context, protect_context, remove, save};

#[cfg(windows)]
mod platform {
    use super::*;
    use std::{
        ffi::OsStr,
        fs::{self, File},
        io::{self, Read, Write},
        ptr::{null, null_mut},
    };
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{
            CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
        },
    };

    const MAX_BLOB_BYTES: usize = 16 * 1024;

    // DPAPI also integrity-protects the launch context. The helper accepts
    // neither a credentials directory nor a working directory from the shell.
    pub fn protect_context(bytes: &mut [u8]) -> Result<String, String> {
        Ok(hex::encode(crypt(bytes, true)?.bytes()))
    }

    pub fn open_context(input: &str) -> Result<Vec<u8>, String> {
        if input.len() > MAX_BLOB_BYTES * 2 {
            return Err("Invalid Trello launch context.".into());
        }
        let mut bytes = hex::decode(input).map_err(|_| "Invalid Trello launch context.")?;
        Ok(crypt(&mut bytes, false)?.bytes().to_vec())
    }

    fn directory(root: &Path, create: bool) -> Result<Option<PathBuf>, String> {
        let root = fs::canonicalize(root).map_err(|_| "Could not locate the Flock folder.")?;
        let directory = root.join("extensions");
        if create {
            match fs::create_dir(&directory) {
                Ok(()) => {}
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
                Err(_) => return Err("Could not create the Trello credential directory.".into()),
            }
        }
        match fs::canonicalize(directory) {
            Ok(directory)
                if directory.parent() == Some(root.as_path())
                    && directory.file_name().is_some_and(|name| {
                        name.eq_ignore_ascii_case(OsStr::new("extensions"))
                    })
                    && directory.is_dir() =>
            {
                Ok(Some(directory))
            }
            Ok(_) => Err("Invalid Trello credential directory.".into()),
            Err(error) if !create && error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(_) => Err("Could not open the Trello credential directory.".into()),
        }
    }

    pub fn load(root: &Path) -> Result<Option<Credentials>, String> {
        let Some(directory) = directory(root, false)? else {
            return Ok(None);
        };
        let path = directory.join(FILE_NAME);
        match fs::symlink_metadata(&path) {
            Ok(metadata) if metadata.is_file() && metadata.len() <= MAX_BLOB_BYTES as u64 => {}
            Ok(_) => return Err("Invalid Trello credential file.".into()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err("Could not read the Trello credential file.".into()),
        }
        let mut bytes = Vec::new();
        match File::open(path) {
            Ok(file) => file
                .take((MAX_BLOB_BYTES + 1) as u64)
                .read_to_end(&mut bytes)
                .map_err(|_| "Could not read the Trello credential file.")?,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err("Could not open the Trello credential file.".into()),
        };
        if bytes.is_empty() || bytes.len() > MAX_BLOB_BYTES {
            return Err("Invalid Trello credential file.".into());
        }
        let decrypted = crypt(&mut bytes, false)?;
        let stored: Credentials = serde_json::from_slice(decrypted.bytes())
            .map_err(|_| "Invalid Trello credential file.")?;
        Credentials::new(stored.key, stored.token).map(Some)
    }

    pub fn save(root: &Path, credentials: &Credentials) -> Result<(), String> {
        let directory = directory(root, true)?.ok_or("Missing Trello credential directory.")?;
        let mut plaintext =
            serde_json::to_vec(credentials).map_err(|_| "Could not encode Trello credentials.")?;
        let encrypted = crypt(&mut plaintext, true)?;
        let mut file = tempfile::NamedTempFile::new_in(&directory)
            .map_err(|_| "Could not create the Trello credential file.")?;
        file.write_all(encrypted.bytes())
            .and_then(|()| file.as_file().sync_all())
            .map_err(|_| "Could not write the Trello credential file.")?;
        file.persist(directory.join(FILE_NAME))
            .map_err(|_| "Could not save Trello credentials.")?;
        Ok(())
    }

    pub fn remove(root: &Path) -> Result<(), String> {
        let Some(directory) = directory(root, false)? else {
            return Ok(());
        };
        match fs::remove_file(directory.join(FILE_NAME)) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err("Could not remove the Trello credential file.".into()),
        }
    }

    struct DpapiOutput(CRYPT_INTEGER_BLOB);

    impl DpapiOutput {
        fn bytes(&self) -> &[u8] {
            // crypt validates both fields before returning a DPAPI allocation.
            unsafe { std::slice::from_raw_parts(self.0.pbData, self.0.cbData as usize) }
        }
    }

    impl Drop for DpapiOutput {
        fn drop(&mut self) {
            if !self.0.pbData.is_null() {
                unsafe { LocalFree(self.0.pbData.cast()) };
            }
        }
    }

    fn crypt(bytes: &mut [u8], encrypt: bool) -> Result<DpapiOutput, String> {
        let input = CRYPT_INTEGER_BLOB {
            cbData: u32::try_from(bytes.len())
                .map_err(|_| "Trello credential blob is too large.")?,
            pbData: bytes.as_mut_ptr(),
        };
        let mut output = DpapiOutput(CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: null_mut(),
        });
        // Both calls receive live buffers. Without the machine flag DPAPI
        // binds the result to the current Windows user.
        let success = unsafe {
            if encrypt {
                CryptProtectData(
                    &input,
                    null(),
                    null(),
                    null(),
                    null(),
                    CRYPTPROTECT_UI_FORBIDDEN,
                    &mut output.0,
                )
            } else {
                CryptUnprotectData(
                    &input,
                    null_mut(),
                    null(),
                    null(),
                    null(),
                    CRYPTPROTECT_UI_FORBIDDEN,
                    &mut output.0,
                )
            }
        };
        if success == 0 || output.0.pbData.is_null() || output.0.cbData as usize > MAX_BLOB_BYTES {
            return Err("Windows could not protect or open the saved Trello credentials.".into());
        }
        Ok(output)
    }
}

#[cfg(not(windows))]
mod platform {
    use super::*;

    const UNAVAILABLE: &str = "Trello credential storage requires Windows.";

    pub fn protect_context(_bytes: &mut [u8]) -> Result<String, String> {
        Err(UNAVAILABLE.into())
    }

    pub fn open_context(_input: &str) -> Result<Vec<u8>, String> {
        Err(UNAVAILABLE.into())
    }

    pub fn load(_root: &Path) -> Result<Option<Credentials>, String> {
        Err(UNAVAILABLE.into())
    }

    pub fn save(_root: &Path, _credentials: &Credentials) -> Result<(), String> {
        Err(UNAVAILABLE.into())
    }

    pub fn remove(_root: &Path) -> Result<(), String> {
        Err(UNAVAILABLE.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_pasted_credentials_and_rejects_header_delimiters() {
        let credentials =
            Credentials::new(" example-key\r\n".into(), "token_value ".into()).unwrap();
        assert_eq!(credentials.key, "example-key");
        assert_eq!(credentials.token, "token_value");
        for invalid in ["", "a b", "a,b", "a\r\nb", "a\"b", "a\\b", "á"] {
            assert!(Credentials::new(invalid.into(), "valid-token".into()).is_err());
            assert!(Credentials::new("valid-key".into(), invalid.into()).is_err());
        }
    }

    #[cfg(windows)]
    #[test]
    fn protects_rotates_and_removes_credentials() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path();
        assert!(load(root).unwrap().is_none());
        for token in ["example-original-token", "example-replacement-token"] {
            let credentials = Credentials::new("example-api-key".into(), token.into()).unwrap();
            save(root, &credentials).unwrap();
            let persisted = std::fs::read(path(root)).unwrap();
            for value in [&credentials.key, &credentials.token] {
                assert!(!persisted
                    .windows(value.len())
                    .any(|window| window == value.as_bytes()));
            }
            let loaded = load(root).unwrap().unwrap();
            assert_eq!(loaded.key, credentials.key);
            assert_eq!(loaded.token, credentials.token);
        }
        std::fs::write(path(root), b"invalid ciphertext").unwrap();
        assert!(load(root).is_err());
        remove(root).unwrap();
        remove(root).unwrap();
        assert!(load(root).unwrap().is_none());
    }
}
