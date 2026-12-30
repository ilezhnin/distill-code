//! Reading and writing the app's own documents inside the Flock root.
//!
//! Deliberately a document store and not a file API: the renderer names a
//! relative path and gets JSON text back, and everything about *where* that
//! lands is decided here. The renderer cannot reach outside the root, cannot
//! write anything but `.json`, and cannot learn the root's contents beyond
//! what it asked for.
//!
//! This is what replaces `localStorage` for the planner, memory and the review
//! queue. Those were browser state: invisible to a backup, unreadable by a
//! person, and gone on a reinstall — the exact split the single root exists to
//! remove.

use std::fs;
use std::io::Write;
use std::path::Path;
use std::sync::Mutex;

use tauri::{Emitter, Manager, State};

use crate::services::flock_root::{
    ensure_root_layout, resolve_document_path, root_override, write_root_pointer,
};

/// The resolved root, held for the process's lifetime.
///
/// Resolved once at startup; a root that changed mid-run would leave parts
/// of the app writing to different folders.
pub struct FlockRootState {
    pub root: std::path::PathBuf,
    pub os_config_dir: std::path::PathBuf,
}

static SETTINGS_LOCK: Mutex<()> = Mutex::new(());

/// Merge only changed preferences, preserving edits and other windows' keys.
#[tauri::command]
pub async fn update_flock_settings(
    app: tauri::AppHandle,
    state: State<'_, FlockRootState>,
    mut patch: serde_json::Map<String, serde_json::Value>,
    only_missing: Option<bool>,
) -> Result<(), String> {
    let target = state.root.join("settings.json");
    if let Some(home) = dirs::home_dir() {
        let mut value = serde_json::Value::Object(patch);
        crate::services::root_migration::rebase_agent_references(&mut value, &home, &state.root);
        patch = value.as_object().cloned().unwrap_or_default();
    }
    tokio::task::spawn_blocking(move || {
        let _guard = SETTINGS_LOCK.lock().map_err(|error| error.to_string())?;
        let raw = read_document_capped(&target)?.unwrap_or_else(|| "{}".into());
        let mut settings: serde_json::Map<String, serde_json::Value> =
            serde_json::from_str(&raw)
                .map_err(|error| format!("Cannot parse settings.json: {error}"))?;
        for (key, value) in patch {
            if only_missing.unwrap_or(false) && settings.contains_key(&key) {
                continue;
            }
            if value.is_null() {
                settings.remove(&key);
            } else {
                settings.insert(key, value);
            }
        }
        let contents =
            serde_json::to_string_pretty(&settings).map_err(|error| error.to_string())?;
        write_document_at(&target, &contents)
    })
    .await
    .map_err(|error| error.to_string())??;
    let _ = app.emit("flock-settings-changed", ());
    Ok(())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FlockRootInfo {
    /// Absolute path of the folder holding everything Flock owns.
    pub root: String,
    /// True when an environment variable forced it, so the UI can say the
    /// setting is not in charge right now instead of pretending it is.
    pub forced_by_environment: bool,
}

#[tauri::command]
pub fn get_flock_root(state: State<'_, FlockRootState>) -> FlockRootInfo {
    FlockRootInfo {
        root: state.root.to_string_lossy().to_string(),
        forced_by_environment: root_override().is_some(),
    }
}

/// Records a new root for the next start.
///
/// Existing data is left where it is on purpose. Moving gigabytes while the
/// app runs, with files open, is how people lose a folder; the operator
/// copies it themselves and the app picks it up on restart. The UI says
/// exactly that.
#[tauri::command]
pub fn set_flock_root(state: State<'_, FlockRootState>, path: String) -> Result<(), String> {
    let root = std::path::PathBuf::from(path.trim());
    write_root_pointer(&state.os_config_dir, &root)?;
    ensure_root_layout(&root)
}

/// Largest document either store will read into memory.
///
/// The documents are written by the app, so the cap is not a policy about what
/// belongs in a planner — it is a refusal to turn an out-of-band replacement
/// (a `.distill/*.md` swapped for something enormous, a planner grown by a
/// runaway writer) into a multi-gigabyte `String` in the app's address space.
/// Far above anything the app itself produces, far below "unbounded".
pub(crate) const MAX_DOCUMENT_BYTES: u64 = 64 * 1024 * 1024;

/// Reads a store document with the size cap applied before the read.
///
/// A document that was never written is `None`, not an error — every caller's
/// first read is a miss. The metadata check happens first so an oversized file
/// is refused without allocating for it.
pub(crate) fn read_document_capped(target: &Path) -> Result<Option<String>, String> {
    match fs::metadata(target) {
        Ok(metadata) if metadata.len() > MAX_DOCUMENT_BYTES => {
            return Err(format!(
                "Cannot read '{}': the document is {} bytes, above the {MAX_DOCUMENT_BYTES} byte limit",
                target.display(),
                metadata.len()
            ));
        }
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("Cannot read '{}': {error}", target.display())),
    }
    match fs::read_to_string(target) {
        Ok(contents) => Ok(Some(contents)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("Cannot read '{}': {error}", target.display())),
    }
}

/// Reads one document. A document that was never written is `None`, not an
/// error — every caller's first read is a miss.
///
/// `async` + `spawn_blocking`: a synchronous `#[tauri::command]` runs inline in
/// the WebView2 IPC callback, i.e. on the UI thread, so a read from a slow or
/// network drive would stall the window.
#[tauri::command]
pub async fn read_flock_document(
    state: State<'_, FlockRootState>,
    path: String,
    with_digest: Option<bool>,
) -> Result<Option<DocumentContents>, String> {
    let target = resolve_document_path(&state.root, &path)?;
    tokio::task::spawn_blocking(move || {
        Ok(read_document_capped(&target)?.map(|text| {
            if with_digest == Some(true) {
                let digest = document_digest(&text);
                DocumentContents::Versioned(text, digest)
            } else {
                DocumentContents::Text(text)
            }
        }))
    })
    .await
    .map_err(|error| format!("Cannot read '{path}': {error}"))?
}

#[derive(serde::Serialize)]
#[serde(untagged)]
pub enum DocumentContents {
    Text(String),
    Versioned(String, String),
}

/// Writes one document, atomically.
///
/// Temporary file then rename, so a crash mid-write leaves the previous
/// version intact rather than a half-written one. A planner truncated to
/// nothing by a power cut would be indistinguishable from a planner the
/// operator emptied.
///
/// `async` + `spawn_blocking`: this is the debounced planner/memory/queue
/// autosave path and it ends in an `fsync`. A synchronous `#[tauri::command]`
/// runs inline in the WebView2 IPC callback, so the flush would block the
/// window every time someone ticks a planner item.
///
/// CONTRACT: **the caller must serialise its writes per path.** A synchronous
/// command ran inline in the IPC callback and so completed in message order;
/// this one is spawned onto the Tokio pool, so two `invoke`s that are in flight
/// at the same time can land in either order and the older document can be the
/// one that survives. Every read-modify-write of a document therefore has to
/// await the previous write of that same document before starting the next —
/// which is what `flockDocument.ts` (a per-path promise chain),
/// `taskMemory.ts` (`documentQueues`) and `memoryStore.ts` (`enqueueFolderWork`)
/// do. A new caller that fires two writes of one path without awaiting is a
/// last-writer-wins bug, and nothing here can detect it.
#[tauri::command]
pub async fn write_flock_document(
    app: tauri::AppHandle,
    state: State<'_, FlockRootState>,
    path: String,
    contents: Option<String>,
    writer_id: Option<String>,
    usage_patch: Option<(String, String)>,
) -> Result<Option<String>, String> {
    let target = resolve_document_path(&state.root, &path)?;
    let ledger = path == "state/usage-ledger.json";
    let rebase = matches!(
        path.as_str(),
        "conductor/graph.json" | "conductor/waves.json"
    );
    let root = state.root.clone();
    let digest = tokio::task::spawn_blocking(move || match (contents, usage_patch) {
        (Some(contents), None) => {
            if ledger {
                write_document_at(&target, &contents)?;
                Ok(Some(document_digest(&contents)))
            } else {
                write_full_document(&target, contents, rebase.then_some(&root))?;
                Ok(None)
            }
        }
        (None, Some((base, patch))) if ledger => write_usage_patch(&target, &base, &patch),
        _ => Err("Expected a document or a usage ledger patch".to_owned()),
    })
    .await
    .map_err(|error| format!("Cannot write '{path}': {error}"))??;
    if !ledger || digest.is_some() {
        let _ = app.emit(
            "flock-document-changed",
            serde_json::json!({ "path": path, "writerId": writer_id }),
        );
    }
    Ok(digest)
}

fn document_digest(text: &str) -> String {
    use sha2::{Digest, Sha256};
    hex::encode(Sha256::digest(text.as_bytes()))
}

/// A patch replaces all top-level fields but reuses unchanged session rows.
/// Keep those rows as raw JSON so we do not materialize every nested record.
/// None requests a complete snapshot without committing or announcing a patch.
fn write_usage_patch(target: &Path, base: &str, patch: &str) -> Result<Option<String>, String> {
    use serde_json::value::RawValue;
    use std::collections::BTreeMap;

    #[derive(serde::Deserialize)]
    struct Rows<'a> {
        #[serde(borrow)]
        sessions: BTreeMap<String, &'a RawValue>,
    }

    let Some(previous) = read_document_capped(target)? else {
        return Ok(None);
    };
    if document_digest(&previous) != base {
        return Ok(None);
    }
    let mut rows: Rows = serde_json::from_str(&previous).map_err(|e| e.to_string())?;
    let changes: Rows = serde_json::from_str(patch).map_err(|e| e.to_string())?;
    rows.sessions.extend(changes.sessions);
    let mut next: BTreeMap<String, &RawValue> =
        serde_json::from_str(patch).map_err(|e| e.to_string())?;
    let sessions = serde_json::value::to_raw_value(&rows.sessions).map_err(|e| e.to_string())?;
    next.insert("sessions".into(), &sessions);
    let text = serde_json::to_string(&next).map_err(|e| e.to_string())?;
    write_document_at(target, &text)?;
    Ok(Some(document_digest(&text)))
}

fn write_full_document(
    target: &Path,
    mut contents: String,
    rebase_root: Option<&Path>,
) -> Result<(), String> {
    if let Some(root) = rebase_root {
        if let (Some(home), Ok(mut value)) = (
            dirs::home_dir(),
            serde_json::from_str::<serde_json::Value>(&contents),
        ) {
            if crate::services::root_migration::rebase_agent_references(&mut value, &home, root) {
                contents = value.to_string();
            }
        }
    }
    write_document_at(target, &contents)
}

fn write_document_at(target: &Path, contents: &str) -> Result<(), String> {
    if contents.len() as u64 > MAX_DOCUMENT_BYTES {
        return Err(format!(
            "Cannot write '{}': the document is {} bytes, above the {MAX_DOCUMENT_BYTES} byte limit",
            target.display(), contents.len()
        ));
    }
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("Cannot create '{}': {error}", parent.display()))?;
    }
    let temporary = target.with_extension(format!("json.{}.tmp", uuid::Uuid::new_v4()));
    write_file_synced(&temporary, contents.as_bytes())
        .map_err(|error| format!("Cannot write '{}': {error}", temporary.display()))?;
    retry_document_rename(|| fs::rename(&temporary, target)).map_err(|error| {
        let message = format!("Cannot replace '{}': {error}", target.display());
        match fs::remove_file(&temporary) {
            Ok(()) => message,
            Err(cleanup) => format!(
                "{message}. Cannot remove '{}': {cleanup}",
                temporary.display()
            ),
        }
    })
}

// A Windows reader can briefly deny renaming the newly synced file. Both
// callers run on the blocking pool. Keep the settings lock across the rename
// and limit the total backoff to 150 ms.
fn retry_document_rename(mut rename: impl FnMut() -> std::io::Result<()>) -> std::io::Result<()> {
    #[cfg(windows)]
    for delay_ms in [10, 20, 40, 80] {
        use windows_sys::Win32::Foundation::ERROR_SHARING_VIOLATION;

        match rename() {
            Err(error) if error.raw_os_error() == Some(ERROR_SHARING_VIOLATION as i32) => {
                std::thread::sleep(std::time::Duration::from_millis(delay_ms));
            }
            result => return result,
        }
    }
    rename()
}

/// Writes `bytes` to `path` and flushes them to disk before returning.
///
/// The temporary file of a write-then-rename must be durable before the
/// rename: otherwise a power cut can persist the rename but not the data,
/// and the document comes back empty instead of in its previous version.
pub(crate) fn write_file_synced(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut file = fs::File::create(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

/// Resolves the root at startup and creates it.
pub fn initialize(app: &tauri::App) -> Result<FlockRootState, String> {
    let os_config_dir = app
        .path()
        .app_config_dir()
        .map_err(|error| format!("No config directory: {error}"))?;
    let home_dir = app
        .path()
        .home_dir()
        .map_err(|error| format!("No home directory: {error}"))?;
    let env_value = root_override();

    let root = app
        .try_state::<crate::services::e2e_mode::E2eMode>()
        .map(|mode| mode.flock_root())
        .unwrap_or_else(|| {
            crate::services::flock_root::resolve_root(
                env_value.as_deref(),
                &os_config_dir,
                &home_dir,
            )
        });
    ensure_root_layout(&root)?;
    crate::services::flock_root::register_current(&root);

    if let Err(error) = record_root(env_value.as_deref(), &os_config_dir, &root) {
        log::warn!("Could not record the Flock root: {error}");
    }

    Ok(FlockRootState {
        root,
        os_config_dir,
    })
}

/// Records the resolved root so the choice survives, including the
/// fresh-install case where nobody chose anything and the default was simply
/// free to take, and the upgraded-install case where `~/.distill` was adopted
/// in place and later starts must take the pointer rather than look again.
///
/// Not when the environment forced the root: a portable run or a test must
/// not leave its folder behind as the operator's default. Returns whether
/// the pointer was written.
fn record_root(
    override_value: Option<&str>,
    os_config_dir: &Path,
    root: &Path,
) -> Result<bool, String> {
    if override_value.is_some() {
        return Ok(false);
    }
    write_root_pointer(os_config_dir, root).map(|()| true)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp() -> tempfile::TempDir {
        tempfile::tempdir().unwrap()
    }

    fn check_write_boundary(extra: usize) {
        let dir = temp();
        let file = dir.path().join("ledger.json");
        let base = r#"{"sessions":{"a":"\u00e9"}}"#;
        let patch = r#"{"sessions":{"b":""}}"#;
        let merged = r#"{"sessions":{"a":"\u00e9","b":""}}"#;
        let filler = "x".repeat(MAX_DOCUMENT_BYTES as usize + extra - merged.len() - 2);
        let fill = |s: &str| s.replace("\"\"", &format!("\"{filler}\u{e9}\""));
        let full = fill(merged);
        for partial in [false, true] {
            write_document_at(&file, base).unwrap();
            let result = if partial {
                write_usage_patch(&file, &document_digest(base), &fill(patch)).map(|_| ())
            } else {
                write_full_document(&file, full.clone(), None)
            };
            if extra == 0 {
                result.unwrap();
                assert!(read_document_capped(&file).unwrap().unwrap() == full);
            } else {
                assert!(result.unwrap_err().contains("limit"));
                assert_eq!(read_document_capped(&file).unwrap().unwrap(), base);
            }
        }
    }

    #[test]
    fn audit_native_17_regression() {
        check_write_boundary(1);
    }

    #[test]
    fn audit_native_17_control() {
        check_write_boundary(0);
    }

    #[test]
    fn usage_patch_requires_the_exact_base_and_preserves_unmodified_sessions() {
        let dir = temp();
        let file = dir.path().join("ledger.json");
        let base = r#"{"sessions":{"a":{"spent":2},"b":{"spent":1}},"daily":{},"archived":{}}"#;
        let patch = r#"{"sessions":{"a":{"spent":3},"c":{}},"daily":{"today":4}}"#;
        let digest = document_digest(base);
        assert_eq!(write_usage_patch(&file, &digest, patch).unwrap(), None);
        write_document_at(&file, base).unwrap();
        assert!(write_usage_patch(&file, &digest, "{}").is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), base);
        let updated = write_usage_patch(&file, &digest, patch).unwrap();
        assert_eq!(write_usage_patch(&file, &digest, patch).unwrap(), None);
        let contents = fs::read_to_string(&file).unwrap();
        assert_eq!(updated, Some(document_digest(&contents)));
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&contents).unwrap(),
            serde_json::json!({"sessions":{"a":{"spent":3},"b":{"spent":1},"c":{}},"daily":{"today":4}})
        );
    }

    #[test]
    fn a_document_never_written_reads_as_nothing() {
        let dir = temp();
        let root = dir.path();
        assert_eq!(
            read_document_capped(&root.join("planner.json")).unwrap(),
            None
        );
    }

    #[test]
    fn writes_and_reads_back_a_document() {
        let dir = temp();
        let root = dir.path();
        let target = root.join("nested").join("planner.json");
        write_document_at(&target, "{\"a\":1}").unwrap();
        assert_eq!(
            read_document_capped(&target).unwrap().as_deref(),
            Some("{\"a\":1}")
        );
    }

    #[cfg(windows)]
    #[test]
    fn replaces_the_synced_file_after_a_brief_windows_sharing_violation() {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Foundation::ERROR_SHARING_VIOLATION;

        let dir = temp();
        let target = dir.path().join("settings.json");
        let staged = dir.path().join("settings.json.tmp");
        fs::write(&target, "old").unwrap();
        write_file_synced(&staged, b"new").unwrap();
        let mut reader = Some(
            fs::OpenOptions::new()
                .read(true)
                .share_mode(0)
                .open(&staged)
                .unwrap(),
        );
        retry_document_rename(|| {
            let result = fs::rename(&staged, &target);
            if let Some(handle) = reader.take() {
                assert_eq!(
                    result.as_ref().unwrap_err().raw_os_error(),
                    Some(ERROR_SHARING_VIOLATION as i32)
                );
                assert_eq!(fs::read_to_string(&target).unwrap(), "old");
                drop(handle);
            }
            result
        })
        .unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), "new");
        assert!(!staged.exists());
    }

    #[cfg(windows)]
    #[test]
    fn only_sharing_violations_get_bounded_rename_retries() {
        use windows_sys::Win32::Foundation::{ERROR_ACCESS_DENIED, ERROR_SHARING_VIOLATION};

        for (code, expected) in [(ERROR_ACCESS_DENIED, 1), (ERROR_SHARING_VIOLATION, 5)] {
            let mut attempts = 0;
            let error = retry_document_rename(|| {
                attempts += 1;
                Err(std::io::Error::from_raw_os_error(code as i32))
            })
            .unwrap_err();
            assert_eq!(error.raw_os_error(), Some(code as i32));
            assert_eq!(attempts, expected);
        }
    }

    /// A forced root is used but never recorded; an unforced one is, so the
    /// next start takes the pointer whether it was the fresh default or the
    /// `~/.distill` an upgraded install keeps.
    #[test]
    fn a_forced_root_is_never_recorded_as_the_default() {
        let dir = temp();
        let config = dir.path().join("config");
        let root = dir.path().join("root");

        assert!(!record_root(Some(r"C:\forced"), &config, &root).unwrap());
        assert!(!config.join("root-path").exists());

        assert!(record_root(None, &config, &root).unwrap());
        assert_eq!(
            fs::read_to_string(config.join("root-path")).unwrap(),
            root.to_string_lossy()
        );
    }

    #[test]
    fn refuses_a_document_above_the_size_cap_without_reading_it() {
        let dir = temp();
        let root = dir.path();
        let target = root.join("planner.json");
        // Sparse where the filesystem supports it: the point is the declared
        // length, not writing 64 MiB of bytes.
        let file = fs::File::create(&target).unwrap();
        file.set_len(MAX_DOCUMENT_BYTES + 1).unwrap();
        drop(file);

        let error = read_document_capped(&target).unwrap_err();
        assert!(error.contains("above the"), "{error}");
        assert!(error.contains(&MAX_DOCUMENT_BYTES.to_string()), "{error}");
    }
}
