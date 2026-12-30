//! Per-instance discovery. Only the protected operator descriptor contains
//! a credential. The separate agent descriptor publishes a public route.
//!
//! The file lives under a base folder the host app names at `init` (the Flock
//! root: the one folder that is the same for every process on the machine,
//! see the app crate's `services::flockctl_discovery`); this module owns only
//! the names inside it.
//!
//! The path formula and protocol version are exported unconditionally (not
//! behind the `server` feature) so the app crate can compute the path for the
//! agent bridges' spawn env and the stale-file sweep without enabling the
//! broker.

use std::path::{Path, PathBuf};

/// Wire protocol version of the `/v1` HTTP surface, written to the discovery
/// file and echoed by `GET /v1/ping`. The flockctl CLI carries its own copy
/// (src-tauri/crates/flockctl); the CLI does not depend on this crate —
/// bump both together.
#[cfg_attr(not(feature = "server"), allow(dead_code))]
pub const PROTOCOL_VERSION: u32 = 9;

/// Directory under the host's base folder (the Flock root) holding the
/// per-instance discovery files.
pub const DISCOVERY_DIR_NAME: &str = "flockctl";

pub const AGENT_DIR_NAME: &str = "flockctl-agent";
pub fn agent_file_path(base: &Path, pid: u32) -> PathBuf {
    base.join(AGENT_DIR_NAME).join(format!("agent-{pid}.json"))
}

const DISCOVERY_FILE_PREFIX: &str = "control-";
const DISCOVERY_FILE_SUFFIX: &str = ".json";
/// A crash between the temp-file write and the atomic rename below leaves
/// `control-<pid>.json.tmp` behind; the app crate's stale-file sweep owns
/// those orphans too.
const DISCOVERY_TEMP_SUFFIX: &str = ".json.tmp";

/// `<base_dir>/flockctl/control-<pid>.json`. Per-instance (pid suffix): a
/// dev build beside the operator's app shares its root, so a well-known
/// filename would let two instances overwrite each other's file.
pub fn discovery_file_path(base_dir: &Path, pid: u32) -> PathBuf {
    base_dir.join(DISCOVERY_DIR_NAME).join(format!(
        "{DISCOVERY_FILE_PREFIX}{pid}{DISCOVERY_FILE_SUFFIX}"
    ))
}

/// Owning app pid encoded in a discovery file name: `control-<pid>.json` or
/// its orphaned temp form `control-<pid>.json.tmp`. `None` for anything else.
pub fn owner_pid_from_discovery_file_name(name: &str) -> Option<u32> {
    let stem = name
        .strip_prefix(DISCOVERY_FILE_PREFIX)
        .or_else(|| name.strip_prefix("agent-"))?;
    stem.strip_suffix(DISCOVERY_TEMP_SUFFIX)
        .or_else(|| stem.strip_suffix(DISCOVERY_FILE_SUFFIX))?
        .parse()
        .ok()
}

/// Atomically write the discovery file: private dir + temp file + fsync +
/// rename, so a CLI reading mid-write never sees partial JSON.
#[cfg(feature = "server")]
pub(crate) fn write_discovery_file(
    path: &Path,
    port: u16,
    pid: u32,
    generation: u64,
    token: &str,
) -> std::io::Result<()> {
    write_endpoint(path, port, pid, generation, Some(token))
}

#[cfg(feature = "server")]
pub(crate) fn write_endpoint(
    path: &Path,
    port: u16,
    pid: u32,
    generation: u64,
    token: Option<&str>,
) -> std::io::Result<()> {
    use std::{
        fs,
        io::{Error, Write},
    };
    let dir = path
        .parent()
        .ok_or_else(|| Error::other("Missing endpoint directory"))?;
    let base = dir
        .parent()
        .ok_or_else(|| Error::other("Missing endpoint root"))?;
    fs::create_dir_all(base)?;
    let mut payload = serde_json::json!({"port":port,"pid":pid,"generation":generation,"protocolVersion":PROTOCOL_VERSION});
    if let Some(secret) = token {
        payload["token"] = secret.into();
    } else {
        payload["mode"] = "agent".into();
    }
    let tmp = path.with_extension("json.tmp");
    #[cfg(windows)]
    let security = windows_acl::Policy::new(token.is_none())?;
    #[cfg(windows)]
    let _directory = security.directory(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
        if !dir.exists() {
            fs::DirBuilder::new().mode(0o700).create(dir)?;
        }
        if !fs::symlink_metadata(dir)?.is_dir() {
            return Err(Error::other("Invalid discovery directory"));
        }
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700))?;
    }
    #[cfg(windows)]
    let mut file = security.create(&tmp)?;
    #[cfg(unix)]
    let mut file = {
        use std::os::unix::fs::OpenOptionsExt;
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&tmp)?
    };
    let result = (|| {
        #[cfg(windows)]
        security.verify(&file)?;
        file.write_all(payload.to_string().as_bytes())?;
        file.sync_all()?;
        fs::rename(&tmp, path)?;
        Ok(())
    })();
    if let Err(err) = result {
        drop(file);
        remove_discovery_file(&tmp);
        return Err(err);
    }
    #[cfg(windows)]
    if let Err(err) = security.published(path, &file) {
        drop(file);
        remove_discovery_file(path);
        return Err(err);
    }
    Ok(())
}

#[cfg(all(windows, feature = "server"))]
mod windows_acl {
    use std::{
        fs::File,
        io::{Error, Result},
        os::windows::{
            ffi::OsStrExt,
            io::{AsRawHandle, FromRawHandle, OwnedHandle},
        },
        path::Path,
        ptr::null_mut,
    };
    use windows_sys::Win32::{
        Foundation::*,
        Security::{Authorization::*, *},
        Storage::FileSystem::*,
        System::Threading::{
            GetCurrentProcess, GetCurrentThread, OpenProcessToken, OpenThreadToken,
        },
    };

    // Descriptors and SID strings returned by advapi32 belong to LocalFree.
    struct Local(HLOCAL);
    impl Drop for Local {
        fn drop(&mut self) {
            unsafe {
                LocalFree(self.0);
            }
        }
    }

    fn check(ok: BOOL) -> Result<()> {
        if ok == 0 {
            Err(Error::last_os_error())
        } else {
            Ok(())
        }
    }

    fn wide(path: &Path) -> Result<Vec<u16>> {
        let mut name: Vec<_> = path.as_os_str().encode_wide().collect();
        if name.contains(&0) {
            return Err(Error::other("Invalid endpoint path"));
        }
        name.push(0);
        Ok(name)
    }

    struct OwnerSids {
        user: String,
        default_owner: String,
    }

    impl OwnerSids {
        fn current() -> Result<Self> {
            unsafe {
                let mut raw = null_mut();
                if OpenThreadToken(GetCurrentThread(), TOKEN_QUERY, 1, &mut raw) == 0 {
                    let err = GetLastError();
                    if err != ERROR_NO_TOKEN {
                        return Err(Error::from_raw_os_error(err as i32));
                    }
                    check(OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut raw))?;
                }
                let token = OwnedHandle::from_raw_handle(raw);
                // Each result points into its aligned buffer. Copy the SID before reuse.
                let query = |class, buffer: &mut [usize; 32]| {
                    let mut used = 0;
                    check(GetTokenInformation(
                        token.as_raw_handle(),
                        class,
                        buffer.as_mut_ptr().cast(),
                        std::mem::size_of_val(buffer) as u32,
                        &mut used,
                    ))
                };
                let mut buffer = [0usize; 32];
                query(TokenUser, &mut buffer)?;
                let user = sid_string((*buffer.as_ptr().cast::<TOKEN_USER>()).User.Sid)?;
                query(TokenOwner, &mut buffer)?;
                let default_owner = sid_string((*buffer.as_ptr().cast::<TOKEN_OWNER>()).Owner)?;
                Ok(Self {
                    user,
                    default_owner,
                })
            }
        }

        fn check(&self, actual: &str) -> Result<()> {
            // An elevated token can default to Administrators. Membership alone
            // never qualifies, and Everyone, Authenticated Users and Users are public.
            if matches!(actual, "S-1-1-0" | "S-1-5-11" | "S-1-5-32-545")
                || (actual != self.user && actual != self.default_owner)
            {
                return Err(Error::other("Discovery owner mismatch"));
            }
            Ok(())
        }
    }

    // The caller keeps the token buffer or security descriptor alive for this call.
    unsafe fn sid_string(raw: PSID) -> Result<String> {
        unsafe {
            let mut sid = null_mut();
            check(ConvertSidToStringSidW(raw, &mut sid))?;
            let _sid = Local(sid.cast());
            let mut len = 0;
            while *sid.add(len) != 0 {
                len += 1;
            }
            String::from_utf16(std::slice::from_raw_parts(sid, len)).map_err(Error::other)
        }
    }

    pub(super) struct Policy {
        descriptor: Local,
        owners: OwnerSids,
    }

    impl Policy {
        pub(super) fn new(public: bool) -> Result<Self> {
            let owners = OwnerSids::current()?;
            let sid = &owners.user;
            let read = if public { "(A;;0x1200a9;;;WD)" } else { "" };
            Self::from_sddl(
                &format!("O:{sid}D:P(A;;FA;;;{sid})(A;;FA;;;SY){read}"),
                owners,
            )
        }

        fn from_sddl(sddl: &str, owners: OwnerSids) -> Result<Self> {
            let mut raw = null_mut();
            unsafe {
                check(ConvertStringSecurityDescriptorToSecurityDescriptorW(
                    sddl.encode_utf16().chain([0]).collect::<Vec<_>>().as_ptr(),
                    SDDL_REVISION_1,
                    &mut raw,
                    null_mut(),
                ))?;
            }
            Ok(Self {
                descriptor: Local(raw),
                owners,
            })
        }

        fn attributes(&self) -> SECURITY_ATTRIBUTES {
            SECURITY_ATTRIBUTES {
                nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
                lpSecurityDescriptor: self.descriptor.0,
                bInheritHandle: 0,
            }
        }

        fn open(&self, path: &Path, access: u32, share: u32, creation: u32) -> Result<File> {
            let raw = unsafe {
                CreateFileW(
                    wide(path)?.as_ptr(),
                    access,
                    share,
                    &self.attributes(),
                    creation,
                    FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS,
                    null_mut(),
                )
            };
            if raw == INVALID_HANDLE_VALUE {
                return Err(Error::last_os_error());
            }
            Ok(unsafe { File::from_raw_handle(raw) })
        }

        fn info(file: &File) -> Result<BY_HANDLE_FILE_INFORMATION> {
            unsafe {
                let mut data = std::mem::zeroed();
                check(GetFileInformationByHandle(file.as_raw_handle(), &mut data))?;
                if data.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
                    return Err(Error::other("Discovery cannot use a reparse point"));
                }
                Ok(data)
            }
        }

        pub(super) fn directory(&self, dir: &Path) -> Result<File> {
            // Pin the directory against rename throughout creation and publication.
            let created = unsafe { CreateDirectoryW(wide(dir)?.as_ptr(), &self.attributes()) };
            if created == 0 && unsafe { GetLastError() } != ERROR_ALREADY_EXISTS {
                return Err(Error::last_os_error());
            }
            let file = self.open(
                dir,
                READ_CONTROL | WRITE_DAC | FILE_READ_ATTRIBUTES,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                OPEN_EXISTING,
            )?;
            if Self::info(&file)?.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY == 0 {
                return Err(Error::other("Expected discovery directory"));
            }
            self.check_owner(&file)?;
            if created == 0 {
                // Upgrade pre-v9 directories only after checking the actual owner.
                unsafe {
                    check(SetKernelObjectSecurity(
                        file.as_raw_handle(),
                        DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
                        self.descriptor.0,
                    ))?;
                }
            }
            self.verify(&file)?;
            Ok(file)
        }

        fn check_owner(&self, file: &File) -> Result<Local> {
            unsafe {
                let mut descriptor = null_mut();
                let mut owner = null_mut();
                let status = GetSecurityInfo(
                    file.as_raw_handle(),
                    SE_FILE_OBJECT,
                    OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
                    &mut owner,
                    null_mut(),
                    null_mut(),
                    null_mut(),
                    &mut descriptor,
                );
                if status != ERROR_SUCCESS {
                    return Err(Error::from_raw_os_error(status as i32));
                }
                let actual = Local(descriptor);
                if owner.is_null() {
                    return Err(Error::other("Discovery owner mismatch"));
                }
                self.owners.check(&sid_string(owner)?)?;
                Ok(actual)
            }
        }

        pub(super) fn verify(&self, file: &File) -> Result<()> {
            fn acl(sd: &Local) -> Result<&[u8]> {
                unsafe {
                    let (mut present, mut defaulted, mut control, mut rev) = (0, 0, 0, 0);
                    let mut acl = null_mut();
                    check(GetSecurityDescriptorControl(sd.0, &mut control, &mut rev))?;
                    check(GetSecurityDescriptorDacl(
                        sd.0,
                        &mut present,
                        &mut acl,
                        &mut defaulted,
                    ))?;
                    if control & SE_DACL_PROTECTED == 0
                        || present == 0
                        || acl.is_null()
                        || IsValidAcl(acl) == 0
                    {
                        return Err(Error::other("Unprotected discovery ACL"));
                    }
                    Ok(std::slice::from_raw_parts(
                        acl.cast(),
                        (*acl).AclSize as usize,
                    ))
                }
            }
            if acl(&self.check_owner(file)?)? != acl(&self.descriptor)? {
                return Err(Error::other("Unexpected discovery ACL"));
            }
            Ok(())
        }

        pub(super) fn create(&self, path: &Path) -> Result<File> {
            self.open(
                path,
                GENERIC_WRITE | READ_CONTROL | FILE_READ_ATTRIBUTES,
                FILE_SHARE_DELETE | FILE_SHARE_READ,
                CREATE_NEW,
            )
        }

        pub(super) fn published(&self, path: &Path, original: &File) -> Result<()> {
            let file = self.open(
                path,
                READ_CONTROL | FILE_READ_ATTRIBUTES,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                OPEN_EXISTING,
            )?;
            let identity = |i: BY_HANDLE_FILE_INFORMATION| {
                (i.dwVolumeSerialNumber, i.nFileIndexHigh, i.nFileIndexLow)
            };
            if identity(Self::info(&file)?) != identity(Self::info(original)?) {
                return Err(Error::other("Discovery file changed during publication"));
            }
            self.verify(&file)
        }
    }

    #[test]
    fn accepts_elevated_token_owner_and_user() -> Result<()> {
        let elevated = OwnerSids {
            user: "S-1-5-21-1-2-3-1001".into(),
            default_owner: "S-1-5-32-544".into(),
        };
        elevated.check(&elevated.user)?;
        elevated.check(&elevated.default_owner)
    }

    #[test]
    fn rejects_unrelated_discovery_owners() {
        let elevated = OwnerSids {
            user: "S-1-5-21-1-2-3-1001".into(),
            default_owner: "S-1-5-32-544".into(),
        };
        let refused = |owners: &OwnerSids, sid: &str| {
            assert_eq!(
                owners.check(sid).unwrap_err().to_string(),
                "Discovery owner mismatch"
            );
        };
        refused(&elevated, "S-1-5-21-1-2-3-1002");
        refused(&elevated, "S-1-5-18");
        for sid in ["S-1-1-0", "S-1-5-11", "S-1-5-32-545"] {
            refused(&elevated, sid);
            let broad = OwnerSids {
                user: elevated.user.clone(),
                default_owner: sid.into(),
            };
            refused(&broad, sid);
        }
        let standard = OwnerSids {
            user: elevated.user.clone(),
            default_owner: elevated.user,
        };
        refused(&standard, &elevated.default_owner);
    }

    #[cfg(test)]
    #[test]
    fn audit_f2_regression() -> Result<()> {
        fn rights(file: &File, account: &str) -> Result<Option<u32>> {
            let mut name = wide(Path::new(account))?;
            unsafe {
                let mut sd = null_mut();
                let mut acl = null_mut();
                let status = GetSecurityInfo(
                    file.as_raw_handle(),
                    SE_FILE_OBJECT,
                    DACL_SECURITY_INFORMATION,
                    null_mut(),
                    null_mut(),
                    &mut acl,
                    null_mut(),
                    &mut sd,
                );
                if status != ERROR_SUCCESS {
                    return Err(Error::from_raw_os_error(status as i32));
                }
                let _sd = Local(sd);
                let mut trustee = std::mem::zeroed();
                let _sid;
                if account.starts_with("S-") {
                    let mut sid = null_mut();
                    check(ConvertStringSidToSidW(name.as_ptr(), &mut sid))?;
                    _sid = Local(sid);
                    BuildTrusteeWithSidW(&mut trustee, sid);
                } else {
                    BuildTrusteeWithNameW(&mut trustee, name.as_mut_ptr());
                }
                let mut mask = 0;
                let status = GetEffectiveRightsFromAclW(acl, &trustee, &mut mask);
                match status {
                    ERROR_SUCCESS => Ok(Some(mask)),
                    ERROR_NONE_MAPPED => Ok(None),
                    _ => Err(Error::from_raw_os_error(status as i32)),
                }
            }
        }
        let base = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let path = super::discovery_file_path(&base, 123);
        let dir = path.parent().unwrap();
        let owners = OwnerSids::current()?;
        let sid = &owners.user;
        // An inherited Everyone read ACE includes both sandbox accounts.
        let parent = Policy::from_sddl(
            &format!("O:{sid}D:P(A;OICI;FA;;;{sid})(A;OICI;0x1200a9;;;WD)"),
            owners,
        )?;
        unsafe {
            check(CreateDirectoryW(
                wide(&base)?.as_ptr(),
                &parent.attributes(),
            ))?;
        }
        std::fs::create_dir(dir)?;
        let private = Policy::new(false)?;
        let open = |path: &Path| {
            private.open(
                path,
                READ_CONTROL | FILE_READ_ATTRIBUTES,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                OPEN_EXISTING,
            )
        };
        let before = open(dir)?;
        private.check_owner(&before)?;
        assert!(private.verify(&before).is_err());
        // Hosted runners may lack local sandbox accounts. Always check Everyone
        // and BUILTIN\Users by SID, plus each sandbox account present on this host.
        let mut accounts = vec!["S-1-1-0", "S-1-5-32-545"];
        for account in &accounts {
            let mask = rights(&before, account)?.expect("well-known trustee must resolve");
            assert_ne!(mask & FILE_READ_DATA, 0);
        }
        for name in ["CodexSandboxOffline", "CodexSandboxOnline"] {
            if let Some(mask) = rights(&before, name)? {
                assert_ne!(mask & FILE_READ_DATA, 0);
                accounts.push(name);
            }
        }
        drop(before);
        let temp = path.with_extension("json.tmp");
        let protected = private.directory(dir)?;
        let temporary = private.create(&temp)?;
        private.verify(&temporary)?;
        assert!(super::write_discovery_file(&path, 445, 123, 1, "fixture").is_err());
        assert!(!path.exists());
        for account in &accounts {
            assert_eq!(rights(&protected, account)?, Some(0));
            assert_eq!(rights(&temporary, account)?, Some(0));
        }
        drop(temporary);
        std::fs::remove_file(temp)?;
        drop(protected);
        super::write_discovery_file(&path, 445, 123, 1, "fixture")?;
        let published = open(&path)?;
        private.verify(&published)?;
        for account in &accounts {
            assert_eq!(rights(&published, account)?, Some(0));
        }
        println!(
            "Checked effective rights of Everyone, BUILTIN\\Users and {} sandbox accounts",
            accounts.len() - 2
        );
        drop(published);
        std::fs::remove_file(path.as_path())?;
        std::fs::remove_dir(dir)?;
        std::fs::remove_dir(base)?;
        Ok(())
    }
}

/// Best-effort removal (stop / app exit); missing files are expected.
#[cfg(feature = "server")]
pub(crate) fn remove_discovery_file(path: &Path) {
    if let Err(err) = std::fs::remove_file(path) {
        if err.kind() != std::io::ErrorKind::NotFound {
            log::warn!(
                "[flockctl] failed to remove discovery file {}: {err}",
                path.display()
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const API_SURFACE: &str = include_str!("../../../crates/flockctl/api-surface.json");

    #[test]
    fn parses_owner_pid_from_file_name() {
        assert_eq!(
            owner_pid_from_discovery_file_name("control-1234.json"),
            Some(1234)
        );
        assert_eq!(
            owner_pid_from_discovery_file_name("control-1234.json.tmp"),
            Some(1234)
        );
        assert_eq!(owner_pid_from_discovery_file_name("other.json"), None);
        assert_eq!(owner_pid_from_discovery_file_name("control-1234.tmp"), None);

        // The parser round-trips the name `discovery_file_path` writes.
        let path = discovery_file_path(Path::new("/data"), 4242);
        let name = path.file_name().unwrap().to_str().unwrap();
        assert_eq!(owner_pid_from_discovery_file_name(name), Some(4242));
    }

    #[test]
    fn api_surface_protocol_version_matches_the_plugin() {
        let api: serde_json::Value =
            serde_json::from_str(API_SURFACE).expect("api-surface.json parses");
        let api_protocol_version = api
            .get("protocolVersion")
            .and_then(serde_json::Value::as_u64)
            .expect("api-surface.json has protocolVersion");
        assert_eq!(
            api_protocol_version, PROTOCOL_VERSION as u64,
            "bump protocolVersion in contract.ts and both discovery.rs copies together"
        );
    }

    #[cfg(feature = "server")]
    #[test]
    fn audit_f2_no_secret_in_agent_file_and_no_temp_overwrite() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let path = agent_file_path(&root, 12);
        write_endpoint(&path, 123, 12, 4, None).unwrap();
        let json: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(
            json,
            serde_json::json!({"port":123,"pid":12,"generation":4,"protocolVersion":9,"mode":"agent"})
        );
        let tmp = path.with_extension("json.tmp");
        std::fs::write(&tmp, "occupied").unwrap();
        assert!(write_endpoint(&path, 123, 12, 4, None).is_err());
        assert_eq!(std::fs::read(&tmp).unwrap(), b"occupied");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(feature = "server")]
    #[test]
    fn audit_f2_control() {
        let base =
            std::env::temp_dir().join(format!("flockctl-discovery-test-{}", std::process::id()));
        std::fs::remove_dir_all(&base).ok();
        let path = discovery_file_path(&base, 4242);

        write_discovery_file(&path, 8080, 4242, 7, "first").unwrap();
        let parsed: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(parsed["port"], 8080);
        assert_eq!(parsed["pid"], 4242);
        assert_eq!(parsed["generation"], 7);
        assert_eq!(parsed["protocolVersion"], PROTOCOL_VERSION);
        assert_eq!(parsed["token"], "first");
        // The temp file is renamed away, never left behind.
        assert!(!path.with_file_name("control-4242.json.tmp").exists());

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let dir_mode = std::fs::metadata(path.parent().unwrap())
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(dir_mode & 0o777, 0o700);
            let file_mode = std::fs::metadata(&path).unwrap().permissions().mode();
            assert_eq!(file_mode & 0o777, 0o600);
        }

        // Restart case: a rewrite replaces the content atomically.
        write_discovery_file(&path, 9090, 4242, 8, "second").unwrap();
        let parsed: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(parsed["port"], 9090);
        assert_eq!(parsed["generation"], 8);
        assert_eq!(parsed["token"], "second");

        remove_discovery_file(&path);
        assert!(!path.exists());
        // Removing an already-removed file is a quiet no-op.
        remove_discovery_file(&path);

        std::fs::remove_dir_all(&base).ok();
    }
}
