//! The pinned Cua Driver release: where it lives under the Flock root and how
//! it gets there.
//!
//! `cua-driver.lock.json` names one release archive per target with its exact
//! size and SHA-256. The archive is downloaded only when a chat turns computer
//! use on, checked against both before anything is unpacked, and only the
//! files the lock names are taken out of it: the driver itself and its
//! licence texts. The bundled uiAccess worker, cursor-theme compiler and SDK
//! library stay behind, since a chat never uses them.

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::time::Duration;

use futures_util::StreamExt;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;

const DRIVER_LOCK_JSON: &str = include_str!("../../../../cua-driver.lock.json");

/// The driver's file name inside an install, and the lock's key for it.
pub const DRIVER_FILE: &str = "cua-driver.exe";

/// Upper bound on one unpacked file; the driver is about 38 MB.
const MAX_FILE_BYTES: u64 = 256 * 1024 * 1024;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(30);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(10 * 60);
/// Both version and MCP initialization normally answer at once.
const PROBE_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriverLock {
    pub version: String,
    pub release: String,
    pub source_commit: String,
    pub signer: String,
    pub license: String,
    pub artifacts: BTreeMap<String, DriverArtifact>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriverArtifact {
    pub executable_sha256: String,
    pub url: String,
    pub sha256: String,
    pub size: u64,
    /// Installed file name → its path inside the archive.
    pub files: BTreeMap<String, String>,
}

pub fn driver_lock() -> &'static DriverLock {
    static LOCK: OnceLock<DriverLock> = OnceLock::new();
    LOCK.get_or_init(|| {
        serde_json::from_str(DRIVER_LOCK_JSON).expect("embedded cua-driver.lock.json must parse")
    })
}

fn current_artifact(lock: &DriverLock) -> Result<(&'static str, &DriverArtifact), String> {
    let unsupported = || "Computer use is available on 64-bit Windows only.".to_string();
    let target = crate::services::managed_node::current_target_triple().ok_or_else(unsupported)?;
    let artifact = lock.artifacts.get(target).ok_or_else(unsupported)?;
    Ok((target, artifact))
}

/// `<flock root>/cache/packages/cua-driver`: every installed driver version
/// lives under here.
pub fn driver_root<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<PathBuf, String> {
    let root = crate::services::flock_root::app_root(app)
        .map_err(|error| format!("The Flock folder is unavailable: {error}"))?;
    Ok(root.join("cache").join("packages").join("cua-driver"))
}

fn install_dir(root: &Path, version: &str, target: &str) -> PathBuf {
    root.join(version).join(target)
}

/// The folder the driver keeps its own state in, beside the installs so a
/// version change keeps it.
pub fn driver_home(root: &Path) -> PathBuf {
    root.join(HOME_DIR)
}

const HOME_DIR: &str = "home";

/// A command and the file handles that prevent writes and path substitution
/// until CreateProcess has opened the verified image.
pub(super) struct VerifiedDriver {
    path: PathBuf,
    _pins: Vec<File>,
}

pub(super) fn verified_driver(driver: &Path) -> Result<VerifiedDriver, String> {
    let (_, artifact) = current_artifact(driver_lock())?;
    verify(driver, &artifact.executable_sha256)
}

fn verify(driver: &Path, expected: &str) -> Result<VerifiedDriver, String> {
    let path = driver
        .canonicalize()
        .map_err(|e| format!("Cannot locate the computer use driver: {e}"))?;
    if path.file_name() != Some(DRIVER_FILE.as_ref()) {
        return Err("Unexpected computer use driver file name".into());
    }
    let mut pins = Vec::new();
    let mut options = File::options();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
        use windows_sys::Win32::Storage::FileSystem::{
            FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT,
            FILE_LIST_DIRECTORY, FILE_SHARE_READ, FILE_SHARE_WRITE,
        };
        // Pin each component from the volume down. Locking the file alone
        // does not protect the path passed to CreateProcess.
        let parents: Vec<_> = path
            .ancestors()
            .skip(1)
            .filter(|p| p.parent().is_some())
            .collect();
        for parent in parents.into_iter().rev() {
            let dir = File::options()
                .access_mode(FILE_LIST_DIRECTORY)
                .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
                .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
                .open(parent)
                .map_err(|e| format!("Cannot pin the driver directory: {e}"))?;
            let meta = dir.metadata().map_err(|e| e.to_string())?;
            if !meta.is_dir() || meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
                return Err("The driver directory changed during verification".into());
            }
            pins.push(dir);
        }
        options
            .share_mode(FILE_SHARE_READ)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    let mut image = options
        .open(&path)
        .map_err(|e| format!("Cannot pin the computer use driver: {e}"))?;
    let meta = image.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() > MAX_FILE_BYTES {
        return Err("Invalid computer use driver file".into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return Err("The driver file changed during verification".into());
        }
    }
    let mut hash = Sha256::new();
    std::io::copy(&mut image, &mut hash)
        .map_err(|e| format!("Cannot verify the computer use driver: {e}"))?;
    if hex::encode(hash.finalize()) != expected {
        return Err(
            "Computer use driver SHA-256 mismatch. Turn computer use on again to reinstall it."
                .into(),
        );
    }
    pins.push(image);
    Ok(VerifiedDriver { path, _pins: pins })
}

impl VerifiedDriver {
    pub(super) fn command(&self, home: &Path) -> Command {
        let mut command = Command::new(&self.path);
        for (name, _) in std::env::vars_os() {
            if is_driver_setting(&name) {
                command.env_remove(name);
            }
        }
        command.envs(driver_env(home));
        crate::services::process::apply_no_window(&mut command);
        command
    }
}

// Attach never downloads or launches. The relay rechecks at process creation.
pub fn installed_driver(root: &Path) -> Option<PathBuf> {
    let lock = driver_lock();
    let (target, _) = current_artifact(lock).ok()?;
    let driver = install_dir(root, &lock.version, target).join(DRIVER_FILE);
    if !driver.is_file() {
        return None;
    }
    if let Err(error) = verified_driver(&driver) {
        log::warn!("[computer-use] {error}");
        return None;
    }
    Some(driver)
}

pub async fn ensure_driver_at(root: &Path, lock: &DriverLock) -> Result<PathBuf, String> {
    let (target, artifact) = current_artifact(lock)?;
    let final_dir = install_dir(root, &lock.version, target);
    let driver = final_dir.join(DRIVER_FILE);
    let home = driver_home(root);
    let _guard = install_serialization_lock().lock().await;
    if driver.is_file() {
        match probe(&driver, &home, &lock.version, artifact).await {
            Ok(()) => return Ok(driver),
            Err(reason) => log::warn!("[computer-use] {reason}; reinstalling"),
        }
    }
    log::info!(
        "[computer-use] installing Cua Driver {} ({} at {}, {} licence, signed by {})",
        lock.version,
        lock.release,
        lock.source_commit,
        lock.license,
        lock.signer
    );
    let replacement = install(&final_dir, artifact).await?;
    replacement.finish(probe(&driver, &home, &lock.version, artifact).await)?;
    prune_superseded(root, &lock.version);
    Ok(driver)
}

fn install_serialization_lock() -> &'static tokio::sync::Mutex<()> {
    static LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

/// The environment every driver process Flock starts gets, on top of an
/// inherited one cleared of the driver's own settings: no telemetry, no update
/// checks, the standard permission mode, and its state under the Flock root.
fn driver_env(home: &Path) -> Vec<(&'static str, std::ffi::OsString)> {
    vec![
        ("DO_NOT_TRACK", "1".into()),
        ("CUA_TELEMETRY", "0".into()),
        ("CUA_TELEMETRY_ENABLED", "false".into()),
        ("CUA_DRIVER_RS_TELEMETRY_ENABLED", "0".into()),
        ("CUA_DRIVER_RS_UPDATE_CHECK", "0".into()),
        ("CUA_DRIVER_PERMISSION_MODE", "standard".into()),
        ("CUA_DRIVER_RS_HOME", home.as_os_str().to_owned()),
    ]
}

/// Whether an inherited variable is one of the driver's own settings, which a
/// user's environment must not hand to the process Flock runs (an unrestricted
/// permission mode, a capability manifest, a debugging port).
fn is_driver_setting(name: &std::ffi::OsStr) -> bool {
    let name = name.to_string_lossy().to_ascii_uppercase();
    name.starts_with("CUA_") || name == "DO_NOT_TRACK"
}

async fn probe(
    driver: &Path,
    home: &Path,
    version: &str,
    artifact: &DriverArtifact,
) -> Result<(), String> {
    for arg in ["--version", "mcp"] {
        let driver = driver.to_owned();
        let digest = artifact.executable_sha256.clone();
        let verified = tokio::task::spawn_blocking(move || verify(&driver, &digest))
            .await
            .map_err(|e| format!("Driver verification stopped: {e}"))??;
        let mut child = tokio::process::Command::from(verified.command(home))
            .arg(arg)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|e| format!("Cannot start the driver {arg} probe: {e}"))?;
        drop(verified);
        let run = async {
            if arg == "mcp" {
                let request = concat!(
                    r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"flock","version":"1"}}}"#,
                    "\n"
                );
                child
                    .stdin
                    .take()
                    .unwrap()
                    .write_all(request.as_bytes())
                    .await?;
            }
            child.wait_with_output().await
        };
        let output = tokio::time::timeout(PROBE_TIMEOUT, run)
            .await
            .map_err(|_| format!("The driver {arg} probe timed out"))?
            .map_err(|e| format!("The driver {arg} probe failed: {e}"))?;
        let valid = if arg == "--version" {
            String::from_utf8_lossy(&output.stdout).trim() == format!("cua-driver {version}")
        } else {
            serde_json::from_slice::<serde_json::Value>(&output.stdout).is_ok_and(|reply| {
                reply["jsonrpc"] == "2.0"
                    && reply["id"] == 1
                    && reply["result"]["capabilities"]["tools"].is_object()
            })
        };
        if !output.status.success() || !valid {
            return Err(format!("The computer use driver failed its {arg} probe"));
        }
    }
    Ok(())
}

/// Download the archive, unpack the files the lock names into a fresh folder
/// beside `final_dir`, and swap that folder into place.
async fn install(final_dir: &Path, artifact: &DriverArtifact) -> Result<Replacement, String> {
    let parent = final_dir
        .parent()
        .ok_or("The driver folder has no parent")?;
    fs::create_dir_all(parent)
        .map_err(|error| format!("Could not create {}: {error}", parent.display()))?;
    let archive = download(&artifact.url, &artifact.sha256, artifact.size).await?;
    let staged = final_dir.with_extension(format!("tmp-{}", uuid::Uuid::new_v4()));
    let files = artifact.files.clone();
    let digest = artifact.executable_sha256.clone();
    let destination = staged.clone();
    let result = tokio::task::spawn_blocking(move || {
        unpack(archive, &destination, &files)?;
        verify(&destination.join(DRIVER_FILE), &digest).map(|_| ())
    })
    .await
    .map_err(|error| format!("Unpacking the driver stopped: {error}"));
    let result = result
        .and_then(|unpacked| unpacked)
        .and_then(|()| swap_into_place(&staged, final_dir));
    if result.is_err() && staged.exists() {
        discard(&staged);
    }
    result
}

async fn download(url: &str, sha256: &str, size: u64) -> Result<Vec<u8>, String> {
    let failed = |error: &dyn std::fmt::Display| {
        format!("Could not download the computer use driver: {error}")
    };
    let client = reqwest::Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(DOWNLOAD_TIMEOUT)
        .build()
        .map_err(|error| failed(&error))?;
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|error| failed(&error))?;
    let status = response.status();
    if !status.is_success() {
        return Err(failed(&format!("the server answered {status}")));
    }
    if response
        .content_length()
        .is_some_and(|length| length != size)
    {
        return Err(failed(&"the archive is not the size Flock pins"));
    }
    let mut archive = Vec::with_capacity(
        size.try_into()
            .map_err(|_| failed(&"invalid archive size"))?,
    );
    let mut stream = response.bytes_stream();
    let mut hasher = Sha256::new();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|error| failed(&error))?;
        if (archive.len() + chunk.len()) as u64 > size {
            return Err(failed(&"the archive is larger than the one Flock pins"));
        }
        hasher.update(&chunk);
        archive.extend_from_slice(&chunk);
    }
    if archive.len() as u64 != size {
        return Err(failed(&"the archive is smaller than the one Flock pins"));
    }
    let actual = hex::encode(hasher.finalize());
    if !actual.eq_ignore_ascii_case(sha256) {
        return Err(failed(&format!(
            "the archive's SHA-256 is {actual}, not the pinned {sha256}"
        )));
    }
    Ok(archive)
}

/// Take exactly the named entries out of the archive into `dest`, each under
/// its plain installed name and within the size bound.
fn unpack(archive: Vec<u8>, dest: &Path, files: &BTreeMap<String, String>) -> Result<(), String> {
    let failed = |error: &dyn std::fmt::Display| format!("Could not unpack the driver: {error}");
    let reader = std::io::Cursor::new(archive);
    let mut zip = zip::ZipArchive::new(reader).map_err(|error| failed(&error))?;
    fs::create_dir(dest).map_err(|error| failed(&error))?;
    for (installed, entry_name) in files {
        if !is_plain_file_name(installed) {
            return Err(failed(&format!("`{installed}` is not a plain file name")));
        }
        let mut entry = zip
            .by_name(entry_name)
            .map_err(|error| failed(&format!("{entry_name}: {error}")))?;
        if entry.is_dir() {
            return Err(failed(&format!("{entry_name} is a folder")));
        }
        let out_path = dest.join(installed);
        let mut out = File::create_new(&out_path).map_err(|error| failed(&error))?;
        let mut limited = std::io::Read::take(&mut entry, MAX_FILE_BYTES + 1);
        let copied = std::io::copy(&mut limited, &mut out).map_err(|error| failed(&error))?;
        if copied > MAX_FILE_BYTES {
            return Err(failed(&format!("{entry_name} is too large")));
        }
    }
    Ok(())
}

fn is_plain_file_name(name: &str) -> bool {
    let path = Path::new(name);
    !name.is_empty()
        && !name.contains(['/', '\\', ':'])
        && path.file_name().is_some_and(|file_name| file_name == name)
        && name != "."
        && name != ".."
}

fn discard(path: &Path) {
    if let Err(error) = fs::remove_dir_all(path) {
        log::warn!(
            "[computer-use] Could not remove {}: {error}",
            path.display()
        );
    }
}

#[derive(Debug)]
struct Replacement {
    target: PathBuf,
    old: Option<PathBuf>,
    pending: bool,
}

impl Replacement {
    fn finish(mut self, result: Result<(), String>) -> Result<(), String> {
        self.pending = false;
        match result {
            Ok(()) => {
                if let Some(old) = &self.old {
                    discard(old);
                }
                Ok(())
            }
            Err(error) => Err(self.restore(error)),
        }
    }

    fn restore(&self, error: String) -> String {
        let failed = self
            .target
            .with_extension(format!("failed-{}", uuid::Uuid::new_v4()));
        if let Err(move_error) = fs::rename(&self.target, &failed) {
            let recovery = self.old.as_ref().map_or(String::new(), |old| {
                format!("; previous driver retained at {}", old.display())
            });
            return format!(
                "{error}; could not move the failed driver aside: {move_error}{recovery}"
            );
        }
        let reason = restore_old(self.old.as_deref(), &self.target, error);
        discard(&failed);
        reason
    }
}

impl Drop for Replacement {
    fn drop(&mut self) {
        if self.pending {
            log::warn!(
                "[computer-use] {}",
                self.restore("Driver installation cancelled".into())
            );
        }
    }
}

fn restore_old(old: Option<&Path>, target: &Path, error: String) -> String {
    if let Some(old) = old {
        if let Err(restore) = fs::rename(old, target) {
            return format!(
                "{error}; could not restore the previous driver from {}: {restore}",
                old.display()
            );
        }
    }
    error
}

fn swap_into_place(staged: &Path, target: &Path) -> Result<Replacement, String> {
    let old = if target.try_exists().map_err(|e| e.to_string())? {
        let backup = target.with_extension(format!("old-{}", uuid::Uuid::new_v4()));
        fs::rename(target, &backup)
            .map_err(|error| format!("Could not move the previous driver aside: {error}"))?;
        Some(backup)
    } else {
        None
    };
    if let Err(error) = fs::rename(staged, target) {
        return Err(restore_old(
            old.as_deref(),
            target,
            format!("Could not put the driver in place: {error}"),
        ));
    }
    Ok(Replacement {
        target: target.to_owned(),
        old,
        pending: true,
    })
}

/// Remove driver versions other than the pin. Best effort: a version a running
/// chat still holds open stays until the next install.
fn prune_superseded(root: &Path, version: &str) {
    let Ok(entries) = std::fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name();
        if name == version
            || semver::Version::parse(&name.to_string_lossy()).is_err()
            || !path.is_dir()
            || !fs::read_dir(&path).is_ok_and(|mut entries| {
                entries.all(|entry| {
                    entry.is_ok_and(|item| !item.file_name().to_string_lossy().contains(".old-"))
                })
            })
        {
            continue;
        }
        if let Err(error) = std::fs::remove_dir_all(&path) {
            log::info!(
                "[computer-use] kept superseded driver {}: {error}",
                path.display()
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write as _;
    use tokio::io::AsyncReadExt;

    fn sha256_hex(bytes: &[u8]) -> String {
        hex::encode(Sha256::digest(bytes))
    }

    async fn serve_once(body: Vec<u8>) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = [0_u8; 1024];
            let _ = socket.read(&mut request).await;
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            socket.write_all(head.as_bytes()).await.unwrap();
            socket.write_all(&body).await.unwrap();
            let _ = socket.shutdown().await;
        });
        format!("http://{addr}/driver.zip")
    }

    fn release_zip(image: &[u8]) -> Vec<u8> {
        use zip::write::SimpleFileOptions;
        let mut writer = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let options = SimpleFileOptions::default();
        for (name, contents) in [
            ("release/cua-driver.exe", image),
            ("release/cua-driver-uia.exe", b"MZ worker"),
            ("release/LICENSE", b"MIT"),
        ] {
            writer.start_file(name, options).unwrap();
            writer.write_all(contents).unwrap();
        }
        writer.finish().unwrap().into_inner()
    }

    fn artifact(url: String, body: &[u8]) -> DriverArtifact {
        DriverArtifact {
            url,
            sha256: sha256_hex(body),
            executable_sha256: sha256_hex(b"MZ driver"),
            size: body.len() as u64,
            files: BTreeMap::from([
                (
                    DRIVER_FILE.to_string(),
                    "release/cua-driver.exe".to_string(),
                ),
                ("LICENSE".to_string(), "release/LICENSE".to_string()),
            ]),
        }
    }

    #[cfg(all(windows, target_arch = "x86_64"))]
    async fn fixture_lock(root: &Path) -> DriverLock {
        // The fake driver records every launch, including a failed startup.
        let source = root.join("fixture.rs");
        let exe = root.join("fixture.exe");
        fs::write(&source, r###"
            fn main() {
                let home = std::path::PathBuf::from(std::env::var_os("CUA_DRIVER_RS_HOME").unwrap());
                let arg = std::env::args().nth(1).unwrap();
                std::fs::write(home.join(&arg), "ran").unwrap();
                if arg == "--version" {
                    println!("cua-driver 9.9.9");
                } else if !home.join("fail").exists() {
                    let mut request = String::new();
                    std::io::stdin().read_line(&mut request).unwrap();
                    assert!(request.contains("initialize"));
                    println!("{}", r#"{"jsonrpc":"2.0","id":1,"result":{"capabilities":{"tools":{}}}}"#);
                }
            }
        "###).unwrap();
        let mut cmd = Command::new("rustc");
        crate::services::process::apply_no_window(&mut cmd);
        assert!(cmd
            .arg(source)
            .arg("-o")
            .arg(&exe)
            .status()
            .unwrap()
            .success());
        let bytes = fs::read(exe).unwrap();
        let body = release_zip(&bytes);
        let mut release = artifact(serve_once(body.clone()).await, &body);
        release.executable_sha256 = sha256_hex(&bytes);
        let mut lock: DriverLock = serde_json::from_str(DRIVER_LOCK_JSON).unwrap();
        lock.version = "9.9.9".into();
        lock.artifacts
            .insert("x86_64-pc-windows-msvc".into(), release);
        fs::create_dir(driver_home(root)).unwrap();
        lock
    }

    #[cfg(all(windows, target_arch = "x86_64"))]
    #[tokio::test]
    async fn audit_native_19_regression() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let lock = fixture_lock(root).await;
        let (target, _) = current_artifact(&lock).unwrap();
        let path = install_dir(root, &lock.version, target);
        fs::create_dir_all(path.join("nested")).unwrap();
        fs::write(path.join(DRIVER_FILE), b"previous").unwrap();
        fs::write(path.join("nested/original"), [0, 255, 128]).unwrap();
        fs::write(driver_home(root).join("fail"), []).unwrap();
        let error = ensure_driver_at(root, &lock).await.unwrap_err();
        assert!(error.contains("mcp"), "{error}");
        assert!(driver_home(root).join("--version").exists());
        assert_eq!(fs::read(path.join(DRIVER_FILE)).unwrap(), b"previous");
        assert_eq!(
            fs::read(path.join("nested/original")).unwrap(),
            [0, 255, 128]
        );
        assert!(!path.join("LICENSE").exists());
        assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);

        let occupied = root.join("occupied");
        fs::create_dir(&occupied).unwrap();
        fs::write(occupied.join("keep"), []).unwrap();
        let error = restore_old(Some(&path), &occupied, error);
        assert!(
            error.contains("mcp") && error.contains("could not restore"),
            "{error}"
        );
        assert_eq!(fs::read(path.join(DRIVER_FILE)).unwrap(), b"previous");
    }

    #[test]
    fn audit_native_19_control() {
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("driver");
        let staged = target.with_extension("tmp");
        fs::create_dir(&target).unwrap();
        fs::write(target.join(DRIVER_FILE), b"previous").unwrap();
        fs::create_dir(&staged).unwrap();
        fs::write(staged.join(DRIVER_FILE), b"new").unwrap();
        let replacement = swap_into_place(&staged, &target).unwrap();
        let old = replacement.old.clone().unwrap();
        assert_eq!(fs::read(old.join(DRIVER_FILE)).unwrap(), b"previous");
        replacement.finish(Ok(())).unwrap();
        assert!(!old.exists());
        assert_eq!(fs::read(target.join(DRIVER_FILE)).unwrap(), b"new");
    }

    #[cfg(all(windows, target_arch = "x86_64"))]
    #[tokio::test]
    async fn audit_f5_regression() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let lock = fixture_lock(root).await;
        let (target, release) = current_artifact(&lock).unwrap();
        let home = driver_home(root);
        let path = install_dir(root, &driver_lock().version, target);
        fs::create_dir_all(&path).unwrap();
        let driver = path.join(DRIVER_FILE);
        fs::copy(root.join("fixture.exe"), &driver).unwrap();
        fs::OpenOptions::new()
            .append(true)
            .open(&driver)
            .unwrap()
            .write_all(b"changed")
            .unwrap();
        assert!(installed_driver(root).is_none());
        assert!(probe(&driver, &home, &lock.version, release)
            .await
            .unwrap_err()
            .contains("SHA-256"));
        assert_eq!(
            super::super::proxy::run(&[
                "--driver".into(),
                driver.display().to_string(),
                "--home".into(),
                home.display().to_string()
            ]),
            69
        );
        assert_eq!(fs::read_dir(&home).unwrap().count(), 0);
    }

    #[cfg(all(windows, target_arch = "x86_64"))]
    #[tokio::test]
    async fn audit_f5_control() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let lock = fixture_lock(root).await;
        let (target, release) = current_artifact(&lock).unwrap();
        let path = install_dir(root, &lock.version, target);
        fs::create_dir_all(&path).unwrap();
        fs::write(path.join(DRIVER_FILE), b"changed").unwrap();
        let driver = ensure_driver_at(root, &lock).await.unwrap();
        assert!(driver_home(root).join("mcp").exists());
        assert_eq!(ensure_driver_at(root, &lock).await.unwrap(), driver);
        let pinned = verify(&driver, &release.executable_sha256).unwrap();
        assert!(fs::write(&driver, b"changed").is_err());
        assert!(fs::rename(&driver, root.join("other.exe")).is_err());
        assert!(fs::rename(&path, root.join("other")).is_err());
        drop(pinned);
        fs::write(&driver, b"changed").unwrap();
        // The one-shot server is gone. A failed reinstall cannot bless the changed bytes.
        assert!(ensure_driver_at(root, &lock).await.is_err());
        assert!(verify(&driver, &release.executable_sha256).is_err());
    }

    #[test]
    fn the_embedded_lock_pins_a_signed_windows_release() {
        let lock = driver_lock();
        let windows = &lock.artifacts["x86_64-pc-windows-msvc"];
        assert_eq!(hex::decode(&windows.executable_sha256).unwrap().len(), 32);
        assert_eq!(windows.sha256.len(), 64);
        assert!(windows.sha256.chars().all(|c| c.is_ascii_hexdigit()));
        assert!(windows
            .url
            .starts_with("https://github.com/trycua/cua/releases/download/"));
        assert!(windows.url.contains(&lock.release));
        assert!(lock
            .signer
            .ends_with(&format!("@refs/tags/{}", lock.release)));
        assert_eq!(lock.source_commit.len(), 40);
        assert_eq!(lock.license, "MIT");
        assert!(windows.files.contains_key(DRIVER_FILE));
        assert!(windows.files.keys().all(|name| is_plain_file_name(name)));
    }

    #[tokio::test]
    async fn install_takes_only_the_named_files() {
        let root = tempfile::tempdir().unwrap();
        let body = release_zip(b"MZ driver");
        let artifact = artifact(serve_once(body.clone()).await, &body);
        let final_dir = install_dir(root.path(), "9.9.9", "test-target");
        install(&final_dir, &artifact)
            .await
            .unwrap()
            .finish(Ok(()))
            .unwrap();
        assert_eq!(
            std::fs::read(final_dir.join(DRIVER_FILE)).unwrap(),
            b"MZ driver"
        );
        assert_eq!(std::fs::read(final_dir.join("LICENSE")).unwrap(), b"MIT");
        assert!(!final_dir.join("cua-driver-uia.exe").exists());
        assert_eq!(
            fs::read_dir(final_dir.parent().unwrap()).unwrap().count(),
            usize::from(final_dir.exists())
        );
    }

    #[tokio::test]
    async fn a_wrong_checksum_installs_nothing() {
        let root = tempfile::tempdir().unwrap();
        let body = release_zip(b"MZ driver");
        let mut artifact = artifact(serve_once(body.clone()).await, &body);
        artifact.sha256 = "0".repeat(64);
        let final_dir = install_dir(root.path(), "9.9.9", "test-target");
        let error = install(&final_dir, &artifact).await.unwrap_err();
        assert!(error.contains("SHA-256"), "{error}");
        assert!(!final_dir.exists());
    }

    #[tokio::test]
    async fn an_archive_of_another_size_installs_nothing() {
        let root = tempfile::tempdir().unwrap();
        let body = release_zip(b"MZ driver");
        let mut artifact = artifact(serve_once(body.clone()).await, &body);
        artifact.size -= 1;
        let final_dir = install_dir(root.path(), "9.9.9", "test-target");
        let error = install(&final_dir, &artifact).await.unwrap_err();
        assert!(error.contains("size"), "{error}");
        assert!(!final_dir.exists());
    }

    #[tokio::test]
    async fn a_named_file_missing_from_the_archive_installs_nothing() {
        let root = tempfile::tempdir().unwrap();
        let body = release_zip(b"MZ driver");
        let mut artifact = artifact(serve_once(body.clone()).await, &body);
        artifact
            .files
            .insert("THIRD_PARTY_NOTICES.md".into(), "release/NOTICES.md".into());
        let final_dir = install_dir(root.path(), "9.9.9", "test-target");
        assert!(install(&final_dir, &artifact).await.is_err());
        assert!(!final_dir.exists());
        assert_eq!(
            fs::read_dir(final_dir.parent().unwrap()).unwrap().count(),
            usize::from(final_dir.exists())
        );
    }

    #[test]
    fn installed_names_must_be_plain() {
        assert!(is_plain_file_name("cua-driver.exe"));
        for name in ["", ".", "..", "../x.exe", "a/b", "a\\b", "C:x.exe"] {
            assert!(!is_plain_file_name(name), "{name}");
        }
    }

    #[test]
    fn the_driver_env_turns_telemetry_and_updates_off() {
        let env: BTreeMap<_, _> = driver_env(Path::new("home")).into_iter().collect();
        assert_eq!(env["DO_NOT_TRACK"], "1");
        assert_eq!(env["CUA_DRIVER_RS_TELEMETRY_ENABLED"], "0");
        assert_eq!(env["CUA_TELEMETRY_ENABLED"], "false");
        assert_eq!(env["CUA_DRIVER_RS_UPDATE_CHECK"], "0");
        assert_eq!(env["CUA_DRIVER_PERMISSION_MODE"], "standard");
        assert!(is_driver_setting(std::ffi::OsStr::new(
            "cua_driver_dangerously_bypass_approvals"
        )));
        assert!(!is_driver_setting(std::ffi::OsStr::new("PATH")));
    }

    #[test]
    fn prune_keeps_the_pinned_version() {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(root.path().join("1.0.0").join("t")).unwrap();
        std::fs::create_dir_all(root.path().join("0.9.0").join("t")).unwrap();
        std::fs::create_dir_all(driver_home(root.path())).unwrap();
        prune_superseded(root.path(), "1.0.0");
        assert!(root.path().join("1.0.0").exists());
        assert!(driver_home(root.path()).exists());
        assert!(!root.path().join("0.9.0").exists());
    }
}
