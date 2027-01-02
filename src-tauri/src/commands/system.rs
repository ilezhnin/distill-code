use base64::Engine;
use nucleo_matcher::pattern::{Atom, AtomKind, CaseMatching, Normalization};
use nucleo_matcher::{Config, Matcher, Utf32Str};
use serde::{Deserialize, Serialize};
use tauri::Window;
use tauri_plugin_dialog::DialogExt;

use std::cmp::Ordering;
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const DEFAULT_FILE_MENTION_LIMIT: usize = 12;
const MAX_FILE_MENTION_LIMIT: usize = 32;
const MAX_SCAN_DEPTH: usize = 8;
const MAX_FILE_MENTION_INDEX_ENTRIES: usize = 100_000;
const MAX_FILESYSTEM_PATH_LOOKUP_ENTRIES: usize = 5000;
const FILE_MENTION_INDEX_CACHE_LIMIT: usize = 8;
const FILE_MENTION_INDEX_CACHE_TTL: Duration = Duration::from_secs(60);
const MIN_FILE_MENTION_FUZZY_QUERY_CHARS: usize = 3;
/// IPC guard: the renderer caps mention queries at 256 chars; reject
/// anything materially larger before scanning the index.
const MAX_FILE_MENTION_QUERY_BYTES: usize = 1024;
const MAX_IMAGE_ATTACHMENT_BYTES: u64 = 20 * 1024 * 1024;
/// Cap for in-app text/markdown viewing. Larger files fall back to
/// "open externally" in the renderer rather than being read into memory.
const MAX_TEXT_FILE_BYTES: u64 = 2 * 1024 * 1024;
/// Number of leading bytes inspected for a NUL byte to classify a file as
/// binary (and therefore not safe to render as text).
const TEXT_FILE_BINARY_SNIFF_BYTES: usize = 8192;

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileTreeEntry {
    pub name: String,
    pub path: String,
    pub kind: String,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentPathInfo {
    pub name: String,
    pub path: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mime_type: Option<String>,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum FileMentionHighlightTarget {
    Filename,
    Path,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileMentionMatchHighlight {
    /// Which rendered string the indices apply to.
    pub target: FileMentionHighlightTarget,
    /// Char indices (not bytes) of matched characters in the target string.
    pub indices: Vec<u32>,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileMentionPathEntry {
    pub resolved_path: String,
    pub display_path: String,
    pub filename: String,
    pub kind: String,
    pub source: String,
    /// Match tier assigned by the native matcher (lower is better).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub match_rank: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub match_highlight: Option<FileMentionMatchHighlight>,
}

#[derive(Clone, Debug)]
struct IndexedFileMentionEntry {
    entry: FileMentionPathEntry,
    normalized_filename: String,
    normalized_relative_path: String,
    is_directory: bool,
    depth: usize,
}

#[derive(Clone, Debug)]
struct FileMentionIndex {
    canonical_root: PathBuf,
    entries: Vec<IndexedFileMentionEntry>,
}

#[derive(Clone)]
struct CachedFileMentionIndex {
    built_at: Instant,
    index: Arc<FileMentionIndex>,
}

#[derive(Default)]
struct FileMentionBuildSignal {
    completed: Mutex<bool>,
    ready: Condvar,
}

impl FileMentionBuildSignal {
    fn wait(&self) {
        let mut completed = self.completed.lock().expect("file mention build lock");
        while !*completed {
            completed = self.ready.wait(completed).expect("file mention build wait");
        }
    }

    fn finish(&self) {
        {
            let mut completed = self.completed.lock().expect("file mention build lock");
            *completed = true;
        }
        self.ready.notify_all();
    }
}

#[derive(Default)]
struct FileMentionIndexCache {
    order: VecDeque<String>,
    entries: HashMap<String, CachedFileMentionIndex>,
    building: HashMap<String, Arc<FileMentionBuildSignal>>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
struct FileMentionScore {
    rank: u8,
    match_position: usize,
    /// Nucleo fuzzy score; higher is better, 0 for non-fuzzy ranks.
    fuzzy_score: u16,
    directory_penalty: u8,
    depth: usize,
    path_len: usize,
}

#[derive(Clone)]
struct FileMentionCandidate {
    entry: FileMentionPathEntry,
    normalized_resolved_path: String,
    normalized_relative_path: String,
    score: FileMentionScore,
}

#[derive(Clone, Copy)]
struct IndexedFileMentionCandidate<'a> {
    entry: &'a IndexedFileMentionEntry,
    score: FileMentionScore,
    match_kind: FileMentionMatchKind,
}

static FILE_MENTION_INDEX_CACHE: OnceLock<Mutex<FileMentionIndexCache>> = OnceLock::new();

fn file_mention_index_cache() -> &'static Mutex<FileMentionIndexCache> {
    FILE_MENTION_INDEX_CACHE.get_or_init(|| Mutex::new(FileMentionIndexCache::default()))
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ImageAttachmentPayload {
    pub base64: String,
    pub mime_type: String,
}

#[tauri::command]
pub fn get_home_dir() -> Result<String, String> {
    let home_dir = dirs::home_dir().ok_or("Could not determine home directory")?;
    Ok(home_dir.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn save_exported_agent_file(
    window: Window,
    default_filename: String,
    contents: String,
) -> Result<Option<String>, String> {
    let desktop =
        dirs::desktop_dir().unwrap_or_else(|| dirs::home_dir().unwrap_or_default().join("Desktop"));

    let mut dialog = window
        .dialog()
        .file()
        .set_title("Export Agent")
        .set_file_name(default_filename)
        .set_directory(desktop)
        .add_filter("Markdown", &["md"]);

    #[cfg(desktop)]
    {
        dialog = dialog.set_parent(&window);
    }

    let Some(path) = dialog.blocking_save_file() else {
        return Ok(None);
    };

    let path = path
        .into_path()
        .map_err(|_| "Selected save path is not available".to_string())?;
    std::fs::write(&path, contents)
        .map_err(|e| format!("Failed to write file '{}': {}", path.display(), e))?;

    Ok(Some(path.to_string_lossy().into_owned()))
}

#[tauri::command]
pub async fn save_exported_session_file(
    window: Window,
    default_filename: String,
    contents: String,
) -> Result<Option<String>, String> {
    let desktop =
        dirs::desktop_dir().unwrap_or_else(|| dirs::home_dir().unwrap_or_default().join("Desktop"));

    let mut dialog = window
        .dialog()
        .file()
        .set_title("Export Session")
        .set_file_name(default_filename)
        .set_directory(desktop)
        .add_filter("JSON", &["json"]);

    #[cfg(desktop)]
    {
        dialog = dialog.set_parent(&window);
    }

    let Some(path) = dialog.blocking_save_file() else {
        return Ok(None);
    };

    let path = path
        .into_path()
        .map_err(|_| "Selected save path is not available".to_string())?;
    std::fs::write(&path, contents)
        .map_err(|e| format!("Failed to write file '{}': {}", path.display(), e))?;

    Ok(Some(path.to_string_lossy().into_owned()))
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SessionExportItem {
    pub filename: String,
    pub contents: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SessionExportBatchResult {
    pub folder: String,
    pub files: Vec<String>,
}

#[tauri::command]
pub async fn save_exported_session_files(
    window: Window,
    items: Vec<SessionExportItem>,
) -> Result<Option<SessionExportBatchResult>, String> {
    if items.is_empty() {
        return Ok(None);
    }

    let desktop =
        dirs::desktop_dir().unwrap_or_else(|| dirs::home_dir().unwrap_or_default().join("Desktop"));

    let mut dialog = window
        .dialog()
        .file()
        .set_title("Export chats")
        .set_directory(desktop);

    #[cfg(desktop)]
    {
        dialog = dialog.set_parent(&window);
    }

    let Some(folder) = dialog.blocking_pick_folder() else {
        return Ok(None);
    };

    let folder_path = folder
        .into_path()
        .map_err(|_| "Selected folder path is not available".to_string())?;

    let mut written: Vec<String> = Vec::with_capacity(items.len());

    for item in items {
        let filename = plain_export_filename(&item.filename);
        let resolved = write_new_export(&folder_path, &filename, &item.contents)?;
        written.push(resolved);
    }

    Ok(Some(SessionExportBatchResult {
        folder: folder_path.to_string_lossy().into_owned(),
        files: written,
    }))
}

/// Reduces a renderer-supplied export name to a bare file name.
///
/// The names are joined onto the folder the operator picked; a name carrying
/// separators, `..` or a drive (`C:x.json` replaces the base path on join)
/// would write somewhere else. Only the last path segment is kept and colons
/// are replaced, since Windows reads them as a drive or a data stream.
fn plain_export_filename(raw: &str) -> String {
    let last_segment = raw.rsplit(['/', '\\']).next().unwrap_or_default();
    let name = last_segment.replace(':', "-");
    let name = name.trim();
    if name.is_empty() || name == "." || name == ".." {
        "session.json".to_string()
    } else {
        name.to_string()
    }
}

fn write_new_export(folder: &Path, filename: &str, contents: &str) -> Result<String, String> {
    use std::io::Write;
    crate::services::windows_names::reject_unusable_windows_name(filename, "Export filename")?;
    let (stem, ext) = match filename.rsplit_once('.') {
        Some((s, e)) => (s.to_string(), format!(".{}", e)),
        None => (filename.to_string(), String::new()),
    };

    for n in 1..=9999 {
        let candidate = if n == 1 {
            filename.to_string()
        } else {
            format!("{stem}-{n}{ext}")
        };
        let path = folder.join(&candidate);
        // Reserve atomically: another export or a newly created symlink must
        // never turn the name check into permission to overwrite existing data.
        let mut file = match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => {
                return Err(format!(
                    "Cannot create export '{}': {error}",
                    path.display()
                ))
            }
        };
        let saved = file
            .write_all(contents.as_bytes())
            .and_then(|()| file.sync_all());
        drop(file);
        if let Err(error) = saved {
            let _ = std::fs::remove_file(&path);
            return Err(format!("Cannot save export '{}': {error}", path.display()));
        }
        return Ok(candidate);
    }
    Err("All export filenames already exist; choose another folder".into())
}

/// Inspect from the root down. Even a metadata query through a junction
/// could reach a network share or leave the workspace.
fn local_metadata(path: &Path) -> io::Result<fs::Metadata> {
    let unsafe_path = || io::Error::new(io::ErrorKind::InvalidInput, "Expected a plain local path");
    if !path.is_absolute() || path.to_string_lossy().replace('\\', "/").starts_with("//") {
        return Err(unsafe_path());
    }
    #[cfg(windows)]
    {
        let Some(Component::Prefix(prefix)) = path.components().next() else {
            return Err(unsafe_path());
        };
        let std::path::Prefix::Disk(drive) = prefix.kind() else {
            return Err(unsafe_path());
        };
        let root = [drive as u16, 58, 92, 0];
        // SAFETY: root is a null-terminated drive root. Only local drives qualify.
        if !matches!(
            unsafe { windows_sys::Win32::Storage::FileSystem::GetDriveTypeW(root.as_ptr()) },
            2 | 3 | 5 | 6
        ) {
            return Err(unsafe_path());
        }
    }
    for component in path.components() {
        match component {
            Component::Normal(name) => {
                let name = name.to_str().ok_or_else(unsafe_path)?;
                let stem = name.split('.').next().unwrap_or_default().trim_end();
                if name.contains([':', '?', '*', '<', '>', '"', '|'])
                    || name.chars().any(char::is_control)
                    || crate::services::windows_names::is_reserved_windows_device_name(stem)
                    || crate::services::windows_names::has_trailing_windows_dot_or_space(name)
                {
                    return Err(unsafe_path());
                }
            }
            Component::ParentDir | Component::CurDir => return Err(unsafe_path()),
            _ => {}
        }
    }

    let mut result = None;
    for entry in path.ancestors().collect::<Vec<_>>().into_iter().rev() {
        let info = fs::symlink_metadata(entry)?;
        if info.is_symlink() {
            return Err(unsafe_path());
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if info.file_attributes() & 0x400 != 0 {
                return Err(unsafe_path());
            }
        }
        result = Some(info);
    }
    result.ok_or_else(unsafe_path)
}

fn checked_exists(path: &Path, local_only: bool) -> io::Result<bool> {
    if !local_only {
        return path.try_exists();
    }
    match local_metadata(path) {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

/// A failed lookup or worker is never evidence of absence.
#[tauri::command]
pub async fn path_exists(path: String, local_only: Option<bool>) -> Result<bool, String> {
    tokio::task::spawn_blocking(move || {
        checked_exists(Path::new(&path), local_only.unwrap_or(false))
    })
    .await
    .map_err(|_| "Path lookup did not finish".to_string())?
    .map_err(|error| format!("Cannot check path: {error}"))
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum LocalOpen {
    Inspect { path: PathBuf },
    Open { path: PathBuf },
    Downloads {},
    Logs {},
}

fn local_open_target(path: &Path) -> Result<fs::Metadata, String> {
    let info = local_metadata(path).map_err(|e| e.to_string())?;
    let actual = dunce::canonicalize(path).map_err(|e| e.to_string())?;
    if actual != path || !(info.is_dir() || info.is_file()) {
        return Err("Cannot verify the local target".into());
    }
    Ok(info)
}

// Only PDFs need the OS viewer. Other documents are previewed in Flock or revealed.
fn check_external_file(path: &Path) -> Result<(), String> {
    use std::io::Read;
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or_default();
    if !name
        .split_once('.')
        .is_some_and(|(stem, ext)| !stem.trim().is_empty() && ext.eq_ignore_ascii_case("pdf"))
        || !local_open_target(path)?.is_file()
    {
        return Err("This file cannot be opened externally".into());
    }
    let mut header = [0; 5];
    fs::File::open(path)
        .and_then(|mut file| file.read_exact(&mut header))
        .map_err(|e| e.to_string())?;
    if &header != b"%PDF-" {
        return Err("The file is not a PDF document".into());
    }
    Ok(())
}

fn checked_folder(folder: tauri::Result<PathBuf>) -> Result<PathBuf, String> {
    let path = folder.map_err(|e| e.to_string())?;
    if !local_open_target(&path)?.is_dir() {
        return Err("The application folder is unavailable".into());
    }
    Ok(path)
}

#[tauri::command]
pub async fn open_local_file_checked(
    app: tauri::AppHandle,
    request: LocalOpen,
) -> Result<Option<&'static str>, String> {
    use tauri::Manager;
    tokio::task::spawn_blocking(move || {
        let path = match request {
            LocalOpen::Inspect { path } => {
                return local_open_target(&path)
                    .map(|info| Some(if info.is_file() { "file" } else { "directory" }))
            }
            LocalOpen::Open { path } => {
                check_external_file(&path)?;
                path
            }
            LocalOpen::Downloads {} => checked_folder(app.path().download_dir())?,
            LocalOpen::Logs {} => checked_folder(app.path().app_log_dir())?,
        };
        tauri_plugin_opener::open_path(path, None::<&str>)
            .map(|_| None)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "Local file check did not finish".to_string())?
}

/// One process a renderer record names: its id and the latest moment (seconds
/// since the epoch) it can have started, so a later process given the same id
/// is not taken for it.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessProbe {
    pid: u32,
    started_by_secs: u64,
}

/// Bounds one call: the renderer checks its running `flock-monitor` jobs,
/// which the job record already caps at a few hundred.
const MAX_PROCESS_PROBES: usize = 512;

/// For each probe, whether its process still runs. The `flock-monitor` job
/// watch asks this so a job whose monitor died, or that ended while the app
/// was closed, does not stay "running". Off the main thread: a process
/// snapshot is a system call per process.
#[tauri::command]
pub async fn processes_alive(probes: Vec<ProcessProbe>) -> Result<Vec<bool>, String> {
    if probes.len() > MAX_PROCESS_PROBES {
        return Err(format!(
            "at most {MAX_PROCESS_PROBES} processes can be checked at once"
        ));
    }
    let probes: Vec<(u32, u64)> = probes
        .into_iter()
        .map(|probe| (probe.pid, probe.started_by_secs))
        .collect();
    tokio::task::spawn_blocking(move || {
        crate::services::process::processes_started_by_alive(&probes)
    })
    .await
    .map_err(|error| format!("process check failed: {error}"))
}

/// Lets the `asset:` scheme serve files under the open chat's folders. The
/// static scope covers only $HOME, $TEMP and the Flock root, while most
/// projects live on other drives, so images and artifacts in them failed to
/// load. The renderer passes the folders it already trusts for the chat (its
/// working folder and attached folders); anything that is not an existing,
/// absolute, local directory is ignored. A UNC path would make the asset
/// request reach out to another machine, so none is accepted.
///
/// Returns the subset of requested paths that existed as local directories and
/// were added to the scope, so the renderer does not cache a missing folder
/// that may be created later in the run.
#[tauri::command]
pub async fn allow_asset_directories(app: tauri::AppHandle, paths: Vec<String>) -> Vec<String> {
    let directories = tokio::task::spawn_blocking(move || {
        paths
            .into_iter()
            .filter_map(|raw| {
                let path = PathBuf::from(&raw);
                is_local_absolute_directory(&path).then_some((raw, path))
            })
            .collect::<Vec<_>>()
    })
    .await
    .unwrap_or_default();
    use tauri::Manager;
    let scope = app.asset_protocol_scope();
    let mut allowed = Vec::with_capacity(directories.len());
    for (raw, directory) in directories {
        match scope.allow_directory(&directory, true) {
            Ok(()) => allowed.push(raw),
            Err(error) => {
                log::warn!(
                    "[asset] cannot allow {} for the asset scheme: {error}",
                    directory.display()
                );
            }
        }
    }
    allowed
}

/// Image extensions the in-app artifact viewer renders through `asset:`.
/// Kept in lockstep with `IMAGE_EXTENSIONS` in `artifactViewerTypes.ts`.
const VIEWABLE_ASSET_IMAGE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "svg"];

fn is_viewable_asset_image_name(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|value| value.to_str()) else {
        return false;
    };
    if name.contains(':') {
        return false;
    }
    let Some((stem, extension)) = name.split_once('.') else {
        return false;
    };
    !stem.trim().is_empty()
        && VIEWABLE_ASSET_IMAGE_EXTENSIONS
            .iter()
            .any(|allowed| extension.eq_ignore_ascii_case(allowed))
}

/// Validates a single local image file before adding it to Tauri's `asset:`
/// protocol scope. Runs lexical type checks and `local_open_target` before
/// touching `flock_root::reject_plugin_storage` so a UNC or symlinked path
/// never causes filesystem canonicalization to leave the local machine.
fn validated_asset_image_path(path: &Path, flock_root: Option<&Path>) -> Result<PathBuf, String> {
    if !is_viewable_asset_image_name(path) {
        return Err("This file cannot be previewed as an image".into());
    }
    let info = local_open_target(path)?;
    if !info.is_file() {
        return Err("Asset target must be a file".into());
    }
    let canonical = dunce::canonicalize(path).map_err(|error| error.to_string())?;
    crate::services::flock_root::reject_plugin_storage(flock_root, &canonical)?;
    Ok(canonical)
}

/// Lets the `asset:` scheme serve one user-confirmed image file outside the
/// chat's trusted folders. Grants only the single verified file (never its
/// parent directory), re-checks local path safety after confirmation, and
/// refuses plugin host storage and non-image file types.
#[tauri::command]
pub async fn allow_asset_file(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let canonical = tokio::task::spawn_blocking(move || {
        validated_asset_image_path(Path::new(&path), crate::services::flock_root::current())
    })
    .await
    .map_err(|_| "Asset file check did not finish".to_string())??;

    use tauri::Manager;
    app.asset_protocol_scope()
        .allow_file(&canonical)
        .map_err(|error| {
            log::warn!(
                "[asset] cannot allow {} for the asset scheme: {error}",
                canonical.display()
            );
            format!("Cannot allow image preview: {error}")
        })
}

fn is_local_absolute_directory(path: &Path) -> bool {
    let unc = matches!(
        path.components().next(),
        Some(Component::Prefix(prefix))
            if matches!(
                prefix.kind(),
                std::path::Prefix::UNC(..)
                    | std::path::Prefix::VerbatimUNC(..)
                    | std::path::Prefix::DeviceNS(..)
            )
    );
    !unc && path.is_absolute() && path.is_dir()
}

fn ensure_directory_path(path: &Path) -> Result<(), String> {
    if path.as_os_str().is_empty() {
        return Err("Directory path cannot be empty".to_string());
    }

    fs::create_dir_all(path)
        .map_err(|error| format!("Failed to create directory '{}': {}", path.display(), error))?;

    let metadata = fs::metadata(path).map_err(|error| {
        format!(
            "Failed to inspect directory '{}': {}",
            path.display(),
            error
        )
    })?;
    if !metadata.is_dir() {
        return Err(format!("Path is not a directory: {}", path.display()));
    }

    Ok(())
}

/// Off the main thread; see `path_exists`.
#[tauri::command]
pub async fn ensure_directory(path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let trimmed = path.trim();
        if trimmed.is_empty() {
            return Err("Directory path cannot be empty".to_string());
        }

        ensure_directory_path(Path::new(trimmed))
    })
    .await
    .map_err(|error| format!("Failed to create the directory: {error}"))?
}

fn read_directory_entries(path: &Path) -> Result<Vec<FileTreeEntry>, String> {
    if !path.exists() {
        return Err(format!("Directory does not exist: {}", path.display()));
    }

    let metadata = fs::metadata(path)
        .map_err(|error| format!("Failed to inspect '{}': {}", path.display(), error))?;
    if !metadata.is_dir() {
        return Err(format!("Path is not a directory: {}", path.display()));
    }

    let mut entries = Vec::new();
    let reader = fs::read_dir(path)
        .map_err(|error| format!("Failed to read directory '{}': {}", path.display(), error))?;

    for entry in reader {
        let Ok(entry) = entry else {
            continue;
        };
        let name = entry.file_name().to_string_lossy().into_owned();
        if name == ".git" {
            continue;
        }
        let Some(file_tree_entry) = build_file_tree_entry(entry.path(), name) else {
            continue;
        };

        entries.push(file_tree_entry);
    }

    entries.sort_by(|a, b| {
        let a_rank = if a.kind == "directory" { 0 } else { 1 };
        let b_rank = if b.kind == "directory" { 0 } else { 1 };
        a_rank
            .cmp(&b_rank)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });

    Ok(entries)
}

fn build_file_tree_entry(path: PathBuf, name: String) -> Option<FileTreeEntry> {
    let metadata = fs::symlink_metadata(&path).ok()?;
    let file_type = metadata.file_type();

    Some(FileTreeEntry {
        name,
        path: path.to_string_lossy().into_owned(),
        kind: if file_type.is_dir() {
            "directory".to_string()
        } else {
            "file".to_string()
        },
    })
}

/// Off the main thread: the folder is unbounded and may live on a network
/// share, so a synchronous `#[tauri::command]` would freeze the window for the
/// whole `readdir` plus the per-entry metadata calls.
#[tauri::command]
pub async fn list_directory_entries(path: String) -> Result<Vec<FileTreeEntry>, String> {
    tokio::task::spawn_blocking(move || read_directory_entries(Path::new(&path)))
        .await
        .map_err(|error| format!("Failed to list the directory: {error}"))?
}

fn inspect_attachment_path(path: &Path) -> Result<AttachmentPathInfo, String> {
    if !path.exists() {
        return Err(format!(
            "Attachment path does not exist: {}",
            path.display()
        ));
    }

    let metadata = fs::metadata(path)
        .map_err(|error| format!("Failed to inspect '{}': {}", path.display(), error))?;
    let name = path
        .file_name()
        .map(|value| value.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string_lossy().into_owned());

    Ok(AttachmentPathInfo {
        name,
        path: path.to_string_lossy().into_owned(),
        kind: if metadata.is_dir() {
            "directory".to_string()
        } else {
            "file".to_string()
        },
        mime_type: if metadata.is_file() {
            mime_guess::from_path(path)
                .first_raw()
                .map(std::borrow::ToOwned::to_owned)
        } else {
            None
        },
    })
}

fn normalized_path_key(path: &Path) -> String {
    if let Ok(canonical) = dunce::canonicalize(path) {
        return canonical.to_string_lossy().into_owned();
    }

    let raw = path.to_string_lossy().into_owned();
    #[cfg(target_os = "windows")]
    {
        raw.to_lowercase()
    }
    #[cfg(not(target_os = "windows"))]
    {
        raw
    }
}

fn normalize_attachment_paths(paths: Vec<String>) -> Vec<PathBuf> {
    let mut seen = HashSet::new();
    let mut normalized = Vec::new();

    for raw_path in paths {
        let trimmed = raw_path.trim();
        if trimmed.is_empty() {
            continue;
        }

        let path = PathBuf::from(trimmed);
        let key = normalized_path_key(&path);
        if seen.insert(key) {
            normalized.push(path);
        }
    }

    normalized
}

/// Off the main thread: one metadata call per dropped path, any of which can
/// wait on a removable or network drive.
#[tauri::command]
pub async fn inspect_attachment_paths(
    paths: Vec<String>,
) -> Result<Vec<AttachmentPathInfo>, String> {
    tokio::task::spawn_blocking(move || {
        let mut attachments = Vec::new();

        for path in normalize_attachment_paths(paths) {
            if let Ok(attachment) = inspect_attachment_path(&path) {
                attachments.push(attachment);
            }
        }

        Ok(attachments)
    })
    .await
    .map_err(|error| format!("Failed to inspect the attachments: {error}"))?
}

/// Off the main thread: up to `MAX_IMAGE_ATTACHMENT_BYTES` of reading plus the
/// base64 encode of the same, which a synchronous `#[tauri::command]` would run
/// inline in the WebView2 IPC callback.
#[tauri::command]
pub async fn read_image_attachment(path: String) -> Result<ImageAttachmentPayload, String> {
    tokio::task::spawn_blocking(move || read_image_attachment_blocking(path))
        .await
        .map_err(|error| format!("Failed to read the image attachment: {error}"))?
}

fn read_image_attachment_blocking(path: String) -> Result<ImageAttachmentPayload, String> {
    let attachment = inspect_attachment_path(Path::new(&path))?;
    let mime_type = attachment
        .mime_type
        .ok_or_else(|| format!("Unable to determine image type for '{}'", attachment.path))?;

    if !mime_type.starts_with("image/") {
        return Err(format!("Attachment is not an image: {}", attachment.path));
    }

    let metadata = fs::metadata(&attachment.path)
        .map_err(|error| format!("Failed to inspect image '{}': {}", attachment.path, error))?;
    if metadata.len() > MAX_IMAGE_ATTACHMENT_BYTES {
        return Err(format!(
            "Image attachment '{}' exceeds the {} byte limit",
            attachment.path, MAX_IMAGE_ATTACHMENT_BYTES
        ));
    }

    let bytes = fs::read(&attachment.path)
        .map_err(|error| format!("Failed to read image '{}': {}", attachment.path, error))?;

    Ok(ImageAttachmentPayload {
        base64: base64::engine::general_purpose::STANDARD.encode(bytes),
        mime_type,
    })
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TextFilePayload {
    pub contents: String,
    pub byte_size: u64,
    pub truncated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mime_type: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileStatPayload {
    /// Decimal strings preserve exact identity across the JSON/JavaScript
    /// boundary, including nanosecond timestamp precision and large files.
    pub byte_size: String,
    pub modified_at_ns: String,
    /// Change time catches same-size rewrites whose modification time was
    /// restored. It is available on Unix and Windows; other platforms omit it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub changed_at_ns: Option<String>,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum FileStatErrorKind {
    /// The path does not exist. Deleted artifacts get distinct messaging in
    /// the viewer, so this case must survive the IPC boundary.
    Missing,
    /// Any other metadata failure (permissions, transient I/O, not a file).
    Other,
}

/// Structured `stat_file` failure. Tauri serializes the command's `Err`
/// payload into the JavaScript rejection value, so the renderer can
/// distinguish a deleted file from other metadata failures.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileStatError {
    pub kind: FileStatErrorKind,
    pub message: String,
}

impl FileStatError {
    fn missing(message: String) -> Self {
        Self {
            kind: FileStatErrorKind::Missing,
            message,
        }
    }

    fn other(message: String) -> Self {
        Self {
            kind: FileStatErrorKind::Other,
            message,
        }
    }
}

fn signed_unix_timestamp_ns(time: SystemTime) -> String {
    match time.duration_since(UNIX_EPOCH) {
        Ok(duration) => duration.as_nanos().to_string(),
        Err(error) => format!("-{}", error.duration().as_nanos()),
    }
}

#[cfg(windows)]
fn windows_file_change_time_ns(path: &Path) -> Result<String, String> {
    use std::fs::File;
    use std::mem::{size_of, zeroed};
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        FileBasicInfo, GetFileInformationByHandleEx, FILE_BASIC_INFO,
    };

    let file = File::open(path).map_err(|error| {
        format!(
            "Failed to open '{}' for change time: {}",
            path.display(),
            error
        )
    })?;
    let mut info: FILE_BASIC_INFO = unsafe { zeroed() };
    let succeeded = unsafe {
        GetFileInformationByHandleEx(
            file.as_raw_handle(),
            FileBasicInfo,
            (&raw mut info).cast(),
            size_of::<FILE_BASIC_INFO>() as u32,
        )
    };
    if succeeded == 0 {
        return Err(format!(
            "Failed to read change time for '{}': {}",
            path.display(),
            io::Error::last_os_error()
        ));
    }

    // Windows reports signed 100ns ticks from 1601. It is an opaque token for
    // equality comparisons, so preserving that epoch avoids lossy conversion.
    Ok((i128::from(info.ChangeTime) * 100).to_string())
}

fn stat_file_blocking(path: String) -> Result<FileStatPayload, FileStatError> {
    let target = Path::new(&path);
    let metadata = fs::metadata(target).map_err(|error| {
        let message = format!("Failed to inspect '{}': {}", target.display(), error);
        if error.kind() == io::ErrorKind::NotFound {
            FileStatError::missing(message)
        } else {
            FileStatError::other(message)
        }
    })?;
    if !metadata.is_file() {
        return Err(FileStatError::other(format!(
            "Path is not a file: {}",
            target.display()
        )));
    }

    let modified_at_ns = metadata
        .modified()
        .map(signed_unix_timestamp_ns)
        .map_err(|error| {
            FileStatError::other(format!(
                "Failed to read modification time for '{}': {}",
                target.display(),
                error
            ))
        })?;

    #[cfg(unix)]
    let changed_at_ns = {
        use std::os::unix::fs::MetadataExt;
        let nanoseconds =
            i128::from(metadata.ctime()) * 1_000_000_000 + i128::from(metadata.ctime_nsec());
        Some(nanoseconds.to_string())
    };
    #[cfg(windows)]
    let changed_at_ns = Some(windows_file_change_time_ns(target).map_err(FileStatError::other)?);
    #[cfg(not(any(unix, windows)))]
    let changed_at_ns = None;

    Ok(FileStatPayload {
        byte_size: metadata.len().to_string(),
        modified_at_ns,
        changed_at_ns,
    })
}

async fn stat_file_with<F>(path: String, operation: F) -> Result<FileStatPayload, FileStatError>
where
    F: FnOnce(String) -> Result<FileStatPayload, FileStatError> + Send + 'static,
{
    tokio::task::spawn_blocking(move || operation(path))
        .await
        .map_err(|error| {
            FileStatError::other(format!("Failed to inspect file metadata: {error}"))
        })?
}

/// Return the metadata identity used by open artifact viewers to detect writes
/// that do not appear in the main ACP session's tool events. Filesystem metadata
/// calls are blocking and may wait on remote or removable filesystems, so keep
/// them off Tauri's async command thread.
#[tauri::command]
pub async fn stat_file(path: String) -> Result<FileStatPayload, FileStatError> {
    stat_file_with(path, stat_file_blocking).await
}

fn looks_binary(bytes: &[u8]) -> bool {
    bytes
        .iter()
        .take(TEXT_FILE_BINARY_SNIFF_BYTES)
        .any(|&byte| byte == 0)
}

/// Read a UTF-8 text file for in-app viewing. Rejects directories, binary
/// files, and files that exceed `MAX_TEXT_FILE_BYTES` so the renderer can
/// fall back to opening them externally.
#[tauri::command]
pub async fn read_text_file(path: String) -> Result<TextFilePayload, String> {
    tokio::task::spawn_blocking(move || read_text_file_blocking(&path))
        .await
        .map_err(|error| format!("Failed to read the file: {error}"))?
}

fn read_text_file_blocking(path: &str) -> Result<TextFilePayload, String> {
    read_text_file_outside_plugin_storage(path, crate::services::flock_root::current())
}

/// Reads a text file unless it lies in the plugin host's folders of
/// `flock_root`: a plugin's program, record and data are not the window's.
fn read_text_file_outside_plugin_storage(
    path: &str,
    flock_root: Option<&Path>,
) -> Result<TextFilePayload, String> {
    let target = Path::new(path);
    crate::services::flock_root::reject_plugin_storage(flock_root, target)?;
    if !target.exists() {
        return Err(format!("File does not exist: {}", target.display()));
    }

    let metadata = fs::metadata(target)
        .map_err(|error| format!("Failed to inspect '{}': {}", target.display(), error))?;
    if metadata.is_dir() {
        return Err(format!("Path is a directory: {}", target.display()));
    }

    let byte_size = metadata.len();
    if byte_size > MAX_TEXT_FILE_BYTES {
        return Err(format!(
            "File '{}' exceeds the {} byte text-viewing limit",
            target.display(),
            MAX_TEXT_FILE_BYTES
        ));
    }

    let bytes = fs::read(target)
        .map_err(|error| format!("Failed to read '{}': {}", target.display(), error))?;

    if looks_binary(&bytes) {
        return Err(format!("File appears to be binary: {}", target.display()));
    }

    let contents = String::from_utf8(bytes)
        .map_err(|_| format!("File is not valid UTF-8 text: {}", target.display()))?;

    let mime_type = mime_guess::from_path(target)
        .first_raw()
        .map(std::borrow::ToOwned::to_owned);

    Ok(TextFilePayload {
        contents,
        byte_size,
        truncated: false,
        mime_type,
    })
}

fn normalize_roots(roots: Vec<String>) -> Vec<PathBuf> {
    let mut dedup = HashSet::new();
    let mut normalized = Vec::new();
    for root in roots {
        let trimmed = root.trim();
        if trimmed.is_empty() {
            continue;
        }
        let path = PathBuf::from(trimmed);
        let key = normalized_path_key(&path);
        if dedup.insert(key) {
            normalized.push(path);
        }
    }
    normalized
}

fn file_name_for_path(path: &Path) -> String {
    path.file_name()
        .and_then(|name| name.to_str())
        .map(str::to_owned)
        .unwrap_or_else(|| path.to_string_lossy().into_owned())
}

fn display_path_for_mention(path: &Path, root: &Path) -> String {
    let root_name = file_name_for_path(root);
    match path.strip_prefix(root) {
        Ok(relative) if relative.as_os_str().is_empty() => root_name,
        Ok(relative) => format!("{}/{}", root_name, normalize_relative_path(relative)),
        Err(_) => path.to_string_lossy().into_owned(),
    }
}

fn normalize_relative_path(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

fn has_hidden_path_segment(path: &str) -> bool {
    path.split('/')
        .any(|segment| segment.starts_with('.') && segment != "." && segment != "..")
}

fn relative_depth(relative_path: &str) -> usize {
    relative_path
        .split('/')
        .filter(|segment| !segment.is_empty())
        .count()
}

fn is_safe_relative_file_mention_path(path: &str) -> bool {
    Path::new(path)
        .components()
        .all(|component| matches!(component, Component::Normal(_)))
}

fn build_file_mention_entry(path: &Path, root: &Path, is_directory: bool) -> FileMentionPathEntry {
    FileMentionPathEntry {
        resolved_path: path.to_string_lossy().into_owned(),
        display_path: display_path_for_mention(path, root),
        filename: file_name_for_path(path),
        kind: if is_directory { "folder" } else { "file" }.to_owned(),
        source: "project".to_owned(),
        match_rank: None,
        match_highlight: None,
    }
}

fn filesystem_display_path_for_query(query: &str, path: &Path) -> String {
    if query.starts_with("~/") || query.starts_with("~\\") {
        if let Some(home) = dirs::home_dir() {
            if let Ok(relative_path) = path.strip_prefix(home) {
                if relative_path.as_os_str().is_empty() {
                    return "~".to_string();
                }
                return format!("~/{}", normalize_relative_path(relative_path));
            }
        }
    }

    path.to_string_lossy().into_owned()
}

fn build_filesystem_file_mention_entry(
    path: &Path,
    display_path: String,
    is_directory: bool,
) -> FileMentionPathEntry {
    FileMentionPathEntry {
        resolved_path: path.to_string_lossy().into_owned(),
        display_path,
        filename: file_name_for_path(path),
        kind: if is_directory { "folder" } else { "file" }.to_owned(),
        source: "filesystem".to_owned(),
        match_rank: None,
        match_highlight: None,
    }
}

fn insert_file_mention_index_entry(
    entries: &mut Vec<IndexedFileMentionEntry>,
    seen: &mut HashSet<String>,
    root_path: &Path,
    relative_path: &str,
) {
    let normalized_relative_path = relative_path.trim_matches('/').replace('\\', "/");
    let depth = relative_depth(&normalized_relative_path);
    if entries.len() >= MAX_FILE_MENTION_INDEX_ENTRIES
        || depth == 0
        || depth > MAX_SCAN_DEPTH
        || !is_safe_relative_file_mention_path(&normalized_relative_path)
        || has_hidden_path_segment(&normalized_relative_path)
        || !seen.insert(normalized_relative_path.clone())
    {
        return;
    }

    // Join segment by segment: a "/"-separated relative path pushed as one
    // component keeps its slashes on Windows and yields mixed separators.
    let path = normalized_relative_path
        .split('/')
        .fold(root_path.to_path_buf(), |acc, segment| acc.join(segment));
    let Ok(metadata) = fs::symlink_metadata(&path) else {
        return;
    };
    let file_type = metadata.file_type();
    if file_type.is_symlink() || (!file_type.is_dir() && !file_type.is_file()) {
        return;
    }

    let actual_is_directory = file_type.is_dir();
    let entry = build_file_mention_entry(&path, root_path, actual_is_directory);
    entries.push(IndexedFileMentionEntry {
        normalized_filename: entry.filename.to_lowercase(),
        normalized_relative_path: normalized_relative_path.to_lowercase(),
        entry,
        is_directory: actual_is_directory,
        depth,
    });
}

fn insert_parent_file_mention_directories(
    entries: &mut Vec<IndexedFileMentionEntry>,
    seen: &mut HashSet<String>,
    root_path: &Path,
    relative_path: &str,
) {
    let mut current = Path::new(relative_path).parent();
    while let Some(parent) = current {
        if entries.len() >= MAX_FILE_MENTION_INDEX_ENTRIES {
            break;
        }
        if parent.as_os_str().is_empty() {
            break;
        }
        let normalized_parent = normalize_relative_path(parent);
        insert_file_mention_index_entry(entries, seen, root_path, &normalized_parent);
        current = parent.parent();
    }
}

fn load_git_file_mention_paths(root_path: &Path) -> Option<Vec<String>> {
    const LS_FILES_ARGS: [&str; 7] = [
        "ls-files",
        "-z",
        "--cached",
        "--others",
        "--exclude-standard",
        "--",
        ".",
    ];
    let git = crate::services::dir_env::resolve_control_executable("git")?;
    let mut command = Command::new(git);
    // Same overrides as every other git call: the indexed folder may not be
    // one the user trusts, and reading its index must not run its config.
    command
        .args(super::git::git_hardening_args(&LS_FILES_ARGS))
        .arg("-C")
        .arg(root_path)
        .args(LS_FILES_ARGS);
    crate::services::process::apply_no_window(&mut command);
    let output = command.output().ok()?;

    if !output.status.success() {
        return None;
    }

    let mut paths = Vec::new();
    for entry in output.stdout.split(|byte| *byte == 0) {
        if entry.is_empty() {
            continue;
        }
        let value = String::from_utf8_lossy(entry).trim().to_string();
        if !value.is_empty() {
            paths.push(value);
        }
    }

    Some(paths)
}

fn insert_walk_file_mention_directories(
    entries: &mut Vec<IndexedFileMentionEntry>,
    seen: &mut HashSet<String>,
    root_path: &Path,
) {
    let mut builder = ignore::WalkBuilder::new(root_path);
    builder
        .max_depth(Some(MAX_SCAN_DEPTH))
        .follow_links(false)
        .hidden(true)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true);

    for result in builder.build() {
        if entries.len() >= MAX_FILE_MENTION_INDEX_ENTRIES {
            break;
        }

        let Ok(entry) = result else {
            continue;
        };
        let path = entry.path();
        if path == root_path {
            continue;
        }
        let Some(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_dir() {
            continue;
        }
        let Ok(relative_path) = path.strip_prefix(root_path) else {
            continue;
        };
        let normalized_relative_path = normalize_relative_path(relative_path);
        insert_file_mention_index_entry(entries, seen, root_path, &normalized_relative_path);
    }
}

fn build_git_file_mention_index(root_path: &Path) -> Option<Vec<IndexedFileMentionEntry>> {
    let git_paths = load_git_file_mention_paths(root_path)?;
    let mut entries = Vec::new();
    let mut seen = HashSet::new();

    for relative_path in git_paths {
        if entries.len() >= MAX_FILE_MENTION_INDEX_ENTRIES {
            break;
        }

        insert_file_mention_index_entry(&mut entries, &mut seen, root_path, &relative_path);
        if entries.len() >= MAX_FILE_MENTION_INDEX_ENTRIES {
            break;
        }
        insert_parent_file_mention_directories(&mut entries, &mut seen, root_path, &relative_path);
    }

    if entries.len() < MAX_FILE_MENTION_INDEX_ENTRIES {
        insert_walk_file_mention_directories(&mut entries, &mut seen, root_path);
    }

    Some(entries)
}

fn build_walk_file_mention_index(root_path: &Path) -> Vec<IndexedFileMentionEntry> {
    let mut builder = ignore::WalkBuilder::new(root_path);
    builder
        .max_depth(Some(MAX_SCAN_DEPTH))
        .follow_links(false)
        .hidden(true)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true);

    let mut entries = Vec::new();
    let mut seen = HashSet::new();

    for result in builder.build() {
        if entries.len() >= MAX_FILE_MENTION_INDEX_ENTRIES {
            break;
        }

        let Ok(entry) = result else {
            continue;
        };
        let path = entry.path();
        if path == root_path {
            continue;
        }
        let Some(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_dir() && !file_type.is_file() {
            continue;
        }
        let Ok(relative_path) = path.strip_prefix(root_path) else {
            continue;
        };
        let normalized_relative_path = normalize_relative_path(relative_path);
        insert_file_mention_index_entry(
            &mut entries,
            &mut seen,
            root_path,
            &normalized_relative_path,
        );
    }

    entries
}

fn build_file_mention_index(root_path: &Path) -> Result<FileMentionIndex, String> {
    let canonical_root = dunce::canonicalize(root_path).map_err(|error| {
        format!(
            "Failed to resolve root '{}': {}",
            root_path.display(),
            error
        )
    })?;
    if !canonical_root.is_dir() {
        return Err(format!("Root is not a directory: {}", root_path.display()));
    }

    let entries = build_git_file_mention_index(&canonical_root)
        .unwrap_or_else(|| build_walk_file_mention_index(&canonical_root));

    Ok(FileMentionIndex {
        canonical_root,
        entries,
    })
}

fn touch_file_mention_cache_key(order: &mut VecDeque<String>, key: &str) {
    if let Some(index) = order.iter().position(|entry| entry == key) {
        order.remove(index);
    }
    order.push_back(key.to_string());
}

fn remove_file_mention_cache_key(cache: &mut FileMentionIndexCache, key: &str) {
    cache.entries.remove(key);
    if let Some(index) = cache.order.iter().position(|entry| entry == key) {
        cache.order.remove(index);
    }
}

enum FileMentionBuildSlot {
    Wait(Arc<FileMentionBuildSignal>),
    Leader(Arc<FileMentionBuildSignal>),
}

struct FileMentionBuildGuard<'a> {
    cache: &'a Mutex<FileMentionIndexCache>,
    cache_key: String,
    signal: Arc<FileMentionBuildSignal>,
}

impl Drop for FileMentionBuildGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut cache) = self.cache.lock() {
            if cache
                .building
                .get(&self.cache_key)
                .is_some_and(|signal| Arc::ptr_eq(signal, &self.signal))
            {
                cache.building.remove(&self.cache_key);
            }
        }
        self.signal.finish();
    }
}

fn get_or_build_file_mention_index(root_path: &Path) -> Result<Arc<FileMentionIndex>, String> {
    get_or_build_file_mention_index_from_cache(
        file_mention_index_cache(),
        root_path,
        build_file_mention_index,
    )
}

fn get_or_build_file_mention_index_from_cache<F>(
    cache: &Mutex<FileMentionIndexCache>,
    root_path: &Path,
    build_file_mention_index: F,
) -> Result<Arc<FileMentionIndex>, String>
where
    F: Fn(&Path) -> Result<FileMentionIndex, String>,
{
    let canonical_root = dunce::canonicalize(root_path).map_err(|error| {
        format!(
            "Failed to resolve root '{}': {}",
            root_path.display(),
            error
        )
    })?;
    if !canonical_root.is_dir() {
        return Err(format!("Root is not a directory: {}", root_path.display()));
    }
    let cache_key = normalized_path_key(&canonical_root);

    let build_signal = loop {
        let build_slot = {
            let mut cache = cache.lock().expect("file mention cache lock");
            let cached_index = cache.entries.get(&cache_key).and_then(|cached| {
                (cached.built_at.elapsed() <= FILE_MENTION_INDEX_CACHE_TTL)
                    .then(|| Arc::clone(&cached.index))
            });
            if let Some(index) = cached_index {
                touch_file_mention_cache_key(&mut cache.order, &cache_key);
                return Ok(index);
            }

            remove_file_mention_cache_key(&mut cache, &cache_key);
            if let Some(signal) = cache.building.get(&cache_key) {
                FileMentionBuildSlot::Wait(Arc::clone(signal))
            } else {
                let signal = Arc::new(FileMentionBuildSignal::default());
                cache
                    .building
                    .insert(cache_key.clone(), Arc::clone(&signal));
                FileMentionBuildSlot::Leader(signal)
            }
        };

        match build_slot {
            FileMentionBuildSlot::Wait(signal) => signal.wait(),
            FileMentionBuildSlot::Leader(signal) => break signal,
        }
    };

    let _build_guard = FileMentionBuildGuard {
        cache,
        cache_key: cache_key.clone(),
        signal: Arc::clone(&build_signal),
    };
    let index = build_file_mention_index(&canonical_root).map(Arc::new);
    {
        let mut cache = cache.lock().expect("file mention cache lock");
        if let Ok(index) = &index {
            cache.entries.insert(
                cache_key.clone(),
                CachedFileMentionIndex {
                    built_at: Instant::now(),
                    index: Arc::clone(index),
                },
            );
            touch_file_mention_cache_key(&mut cache.order, &cache_key);
            while cache.order.len() > FILE_MENTION_INDEX_CACHE_LIMIT {
                if let Some(oldest_key) = cache.order.pop_front() {
                    cache.entries.remove(&oldest_key);
                }
            }
        }
    }

    index
}

fn find_file_mention_segment_prefix(path: &str, query: &str) -> Option<usize> {
    for (index, segment) in path.split('/').enumerate() {
        if segment.starts_with(query) {
            return Some(index);
        }
    }
    None
}

/// Reusable nucleo matcher state for one query across all index entries.
struct FileMentionQueryMatcher {
    matcher: Matcher,
    haystack_buf: Vec<char>,
    /// Present only when the query qualifies for fuzzy matching.
    fuzzy_atom: Option<Atom>,
}

fn file_mention_atom(query: &str, kind: AtomKind) -> Atom {
    Atom::new(
        query,
        CaseMatching::Ignore,
        Normalization::Smart,
        kind,
        false,
    )
}

impl FileMentionQueryMatcher {
    fn new(normalized_query: &str) -> Self {
        let mut config = Config::DEFAULT.match_paths();
        config.prefer_prefix = true;
        let fuzzy_enabled = !normalized_query.contains('/')
            && normalized_query.chars().count() >= MIN_FILE_MENTION_FUZZY_QUERY_CHARS;
        Self {
            matcher: Matcher::new(config),
            haystack_buf: Vec::new(),
            fuzzy_atom: fuzzy_enabled.then(|| file_mention_atom(normalized_query, AtomKind::Fuzzy)),
        }
    }

    fn fuzzy_score(&mut self, haystack: &str) -> Option<u16> {
        let atom = self.fuzzy_atom.as_ref()?;
        let haystack = Utf32Str::new(haystack, &mut self.haystack_buf);
        atom.score(haystack, &mut self.matcher)
    }

    /// Char indices of the matched characters in `haystack`, for UI highlighting.
    ///
    /// Restricted to ASCII haystacks: nucleo's index space only equals
    /// codepoint indices for pure-ASCII strings — for others it can be UTF-8
    /// byte offsets (NFD text) or grapheme positions (emoji), which would
    /// highlight the wrong characters. Non-ASCII names still match and rank;
    /// they just render without the cosmetic highlight.
    fn match_indices(&mut self, haystack: &str, query: &str, kind: AtomKind) -> Option<Vec<u32>> {
        if !haystack.is_ascii() {
            return None;
        }
        let rebuilt;
        let atom = match (kind, &self.fuzzy_atom) {
            (AtomKind::Fuzzy, Some(fuzzy_atom)) => fuzzy_atom,
            _ => {
                rebuilt = file_mention_atom(query, kind);
                &rebuilt
            }
        };
        let haystack = Utf32Str::new(haystack, &mut self.haystack_buf);
        let mut indices = Vec::new();
        atom.indices(haystack, &mut self.matcher, &mut indices)?;
        indices.sort_unstable();
        indices.dedup();
        Some(indices)
    }
}

/// How an entry matched: which rendered string to highlight and with what
/// nucleo atom. Produced by scoring so highlighting never re-derives it.
#[derive(Clone, Copy)]
struct FileMentionMatchKind {
    target: FileMentionHighlightTarget,
    atom_kind: AtomKind,
}

const MATCH_FILENAME_PREFIX: FileMentionMatchKind = FileMentionMatchKind {
    target: FileMentionHighlightTarget::Filename,
    atom_kind: AtomKind::Prefix,
};
const MATCH_FILENAME_FUZZY: FileMentionMatchKind = FileMentionMatchKind {
    target: FileMentionHighlightTarget::Filename,
    atom_kind: AtomKind::Fuzzy,
};
const MATCH_PATH_SUBSTRING: FileMentionMatchKind = FileMentionMatchKind {
    target: FileMentionHighlightTarget::Path,
    atom_kind: AtomKind::Substring,
};
const MATCH_PATH_FUZZY: FileMentionMatchKind = FileMentionMatchKind {
    target: FileMentionHighlightTarget::Path,
    atom_kind: AtomKind::Fuzzy,
};

/// The root-relative portion of a project entry's display path
/// (`display_path` is `<root name>/<relative path>`).
fn relative_display_path(entry: &FileMentionPathEntry) -> &str {
    entry
        .display_path
        .split_once('/')
        .map_or(entry.display_path.as_str(), |(_, relative)| relative)
}

fn score_file_mention_entry(
    entry: &IndexedFileMentionEntry,
    normalized_query: &str,
    query_matcher: &mut FileMentionQueryMatcher,
) -> Option<(FileMentionScore, FileMentionMatchKind)> {
    if normalized_query.contains('/') {
        if entry.normalized_relative_path == normalized_query {
            return Some((file_mention_score(entry, 0, 0, 0), MATCH_PATH_SUBSTRING));
        }
        if entry.normalized_relative_path.starts_with(normalized_query) {
            return Some((file_mention_score(entry, 1, 0, 0), MATCH_PATH_SUBSTRING));
        }
        let match_position = entry.normalized_relative_path.find(normalized_query)?;
        return Some((
            file_mention_score(entry, 3, match_position, 0),
            MATCH_PATH_SUBSTRING,
        ));
    }

    if entry.normalized_filename == normalized_query {
        return Some((file_mention_score(entry, 0, 0, 0), MATCH_FILENAME_PREFIX));
    }
    if entry.normalized_filename.starts_with(normalized_query) {
        return Some((file_mention_score(entry, 1, 0, 0), MATCH_FILENAME_PREFIX));
    }
    if let Some(match_position) =
        find_file_mention_segment_prefix(&entry.normalized_relative_path, normalized_query)
    {
        return Some((
            file_mention_score(entry, 2, match_position, 0),
            MATCH_PATH_SUBSTRING,
        ));
    }
    if let Some(match_position) = entry.normalized_relative_path.find(normalized_query) {
        return Some((
            file_mention_score(entry, 3, match_position, 0),
            MATCH_PATH_SUBSTRING,
        ));
    }

    // Fuzzy tiers score against original-case strings so nucleo's
    // word-boundary bonuses see camelCase humps.
    if let Some(score) = query_matcher.fuzzy_score(&entry.entry.filename) {
        return Some((file_mention_score(entry, 4, 0, score), MATCH_FILENAME_FUZZY));
    }
    if let Some(score) = query_matcher.fuzzy_score(relative_display_path(&entry.entry)) {
        return Some((file_mention_score(entry, 5, 0, score), MATCH_PATH_FUZZY));
    }

    None
}

/// Compute where the match landed in the rendered string, for dropdown
/// highlighting. Path matches are located in the root-relative portion —
/// the same string scoring matched, so the root name can't shadow the real
/// match — then offset to indices into the rendered `display_path`.
fn file_mention_match_highlight(
    query_matcher: &mut FileMentionQueryMatcher,
    entry: &FileMentionPathEntry,
    kind: FileMentionMatchKind,
    normalized_query: &str,
) -> Option<FileMentionMatchHighlight> {
    let (haystack, char_offset) = match kind.target {
        FileMentionHighlightTarget::Filename => (entry.filename.as_str(), 0),
        FileMentionHighlightTarget::Path => {
            let relative = relative_display_path(entry);
            let prefix = &entry.display_path[..entry.display_path.len() - relative.len()];
            (relative, prefix.chars().count() as u32)
        }
    };
    let mut indices = query_matcher.match_indices(haystack, normalized_query, kind.atom_kind)?;
    if char_offset > 0 {
        for index in &mut indices {
            *index += char_offset;
        }
    }
    Some(FileMentionMatchHighlight {
        target: kind.target,
        indices,
    })
}

fn file_mention_score(
    entry: &IndexedFileMentionEntry,
    rank: u8,
    match_position: usize,
    fuzzy_score: u16,
) -> FileMentionScore {
    FileMentionScore {
        rank,
        match_position,
        fuzzy_score,
        directory_penalty: if entry.is_directory { 0 } else { 1 },
        depth: entry.depth,
        path_len: entry.normalized_relative_path.len(),
    }
}

fn compare_indexed_file_mention_candidates(
    left: IndexedFileMentionCandidate<'_>,
    right: IndexedFileMentionCandidate<'_>,
) -> Ordering {
    compare_file_mention_scores(left.score, right.score).then_with(|| {
        left.entry
            .normalized_relative_path
            .cmp(&right.entry.normalized_relative_path)
    })
}

fn compare_file_mention_candidates(
    left: &FileMentionCandidate,
    right: &FileMentionCandidate,
) -> Ordering {
    compare_file_mention_scores(left.score, right.score).then_with(|| {
        left.normalized_relative_path
            .cmp(&right.normalized_relative_path)
    })
}

fn compare_file_mention_scores(left: FileMentionScore, right: FileMentionScore) -> Ordering {
    left.rank
        .cmp(&right.rank)
        .then_with(|| left.match_position.cmp(&right.match_position))
        .then_with(|| right.fuzzy_score.cmp(&left.fuzzy_score))
        .then_with(|| left.directory_penalty.cmp(&right.directory_penalty))
        .then_with(|| left.depth.cmp(&right.depth))
        .then_with(|| left.path_len.cmp(&right.path_len))
}

fn canonicalize_existing_path_prefix(path: &Path) -> Option<PathBuf> {
    let mut existing = path.to_path_buf();
    let mut missing_segments = Vec::new();

    while !existing.exists() {
        let name = existing.file_name()?.to_os_string();
        missing_segments.push(name);
        existing = existing.parent()?.to_path_buf();
    }

    let mut canonical = dunce::canonicalize(&existing).ok()?;
    for segment in missing_segments.iter().rev() {
        canonical.push(segment);
    }
    Some(canonical)
}

fn expand_file_mention_query_path(query: &str) -> PathBuf {
    if let Some(rest) = query
        .strip_prefix("~/")
        .or_else(|| query.strip_prefix("~\\"))
    {
        if let Some(home) = dirs::home_dir() {
            return home.join(rest);
        }
    }

    PathBuf::from(query)
}

fn normalize_file_mention_query_for_root(root_path: &Path, query: &str) -> Option<String> {
    let normalized_query = query.trim().replace('\\', "/");
    if normalized_query.is_empty() {
        return Some(String::new());
    }

    let expanded_query = expand_file_mention_query_path(&normalized_query);
    if expanded_query.is_absolute() {
        let canonical_query = canonicalize_existing_path_prefix(&expanded_query)?;
        let query_path = canonical_query.to_string_lossy().replace('\\', "/");
        let root = root_path.to_string_lossy().replace('\\', "/");
        let normalized_query_path = query_path.to_lowercase();
        let normalized_root = root.trim_end_matches('/').to_lowercase();
        let root_with_slash = format!("{}/", normalized_root);
        if normalized_query_path == normalized_root {
            return Some(String::new());
        }
        if normalized_query_path.starts_with(&root_with_slash) {
            return Some(normalized_query_path[root_with_slash.len()..].to_string());
        }
        return None;
    }

    let root = root_path.to_string_lossy().replace('\\', "/");
    let root_with_slash = format!("{}/", root.trim_end_matches('/'));
    if normalized_query == root {
        return Some(String::new());
    }
    if normalized_query.starts_with(&root_with_slash) {
        return Some(normalized_query[root_with_slash.len()..].to_lowercase());
    }

    Some(normalized_query.trim_start_matches('/').to_lowercase())
}

fn search_file_mention_index(
    index: &FileMentionIndex,
    query: &str,
    max_results: usize,
) -> Vec<FileMentionCandidate> {
    let Some(normalized_query) =
        normalize_file_mention_query_for_root(&index.canonical_root, query)
    else {
        return Vec::new();
    };
    if max_results == 0 {
        return Vec::new();
    }
    if normalized_query.is_empty() {
        let mut matches = Vec::new();
        for entry in index.entries.iter().filter(|entry| {
            entry.depth == 1 && !has_hidden_path_segment(&entry.normalized_relative_path)
        }) {
            let mut path_entry = entry.entry.clone();
            path_entry.match_rank = Some(0);
            path_entry.match_highlight = None;
            let candidate = FileMentionCandidate {
                normalized_resolved_path: normalized_path_key(Path::new(&path_entry.resolved_path)),
                normalized_relative_path: entry.normalized_relative_path.clone(),
                entry: path_entry,
                score: file_mention_score(entry, 0, 0, 0),
            };
            insert_ranked_file_mention_candidate(&mut matches, candidate, max_results);
        }
        return matches;
    }

    let mut query_matcher = FileMentionQueryMatcher::new(&normalized_query);

    let mut matches: Vec<IndexedFileMentionCandidate<'_>> = Vec::new();
    for entry in &index.entries {
        let Some((score, match_kind)) =
            score_file_mention_entry(entry, &normalized_query, &mut query_matcher)
        else {
            continue;
        };
        let candidate = IndexedFileMentionCandidate {
            entry,
            score,
            match_kind,
        };
        let insert_at = matches
            .iter()
            .position(|existing| {
                compare_indexed_file_mention_candidates(candidate, *existing).is_lt()
            })
            .unwrap_or(matches.len());
        if insert_at >= max_results {
            continue;
        }
        matches.insert(insert_at, candidate);
        if matches.len() > max_results {
            matches.pop();
        }
    }

    matches
        .into_iter()
        .map(|candidate| {
            let mut entry = candidate.entry.entry.clone();
            entry.match_rank = Some(candidate.score.rank);
            entry.match_highlight = file_mention_match_highlight(
                &mut query_matcher,
                &entry,
                candidate.match_kind,
                &normalized_query,
            );
            FileMentionCandidate {
                normalized_resolved_path: normalized_path_key(Path::new(&entry.resolved_path)),
                normalized_relative_path: candidate.entry.normalized_relative_path.clone(),
                entry,
                score: candidate.score,
            }
        })
        .collect()
}

fn should_search_file_mention_root(
    root_path: &Path,
    query: &str,
    is_filesystem_query: bool,
) -> bool {
    if !is_filesystem_query {
        return true;
    }

    let Ok(canonical_root) = dunce::canonicalize(root_path) else {
        return false;
    };

    normalize_file_mention_query_for_root(&canonical_root, query).is_some()
}

fn insert_ranked_file_mention_candidate(
    matches: &mut Vec<FileMentionCandidate>,
    candidate: FileMentionCandidate,
    max_results: usize,
) {
    if let Some(existing_index) = matches.iter().position(|existing| {
        existing.normalized_resolved_path == candidate.normalized_resolved_path
    }) {
        // The same path can match under multiple roots (e.g. nested roots)
        // with different scores; keep whichever scored better.
        if compare_file_mention_candidates(&candidate, &matches[existing_index]).is_lt() {
            matches.remove(existing_index);
        } else {
            return;
        }
    }

    let insert_at = matches
        .iter()
        .position(|existing| compare_file_mention_candidates(&candidate, existing).is_lt())
        .unwrap_or(matches.len());
    if insert_at >= max_results {
        return;
    }
    matches.insert(insert_at, candidate);
    if matches.len() > max_results {
        matches.pop();
    }
}

fn is_filesystem_file_mention_query(query: &str) -> bool {
    let trimmed = query.trim();
    trimmed.starts_with("~/") || trimmed.starts_with("~\\") || Path::new(trimmed).is_absolute()
}

fn expand_filesystem_file_mention_query(query: &str) -> Option<PathBuf> {
    let trimmed = query.trim();
    if let Some(rest) = trimmed
        .strip_prefix("~/")
        .or_else(|| trimmed.strip_prefix("~\\"))
    {
        return dirs::home_dir().map(|home| home.join(rest));
    }

    let path = PathBuf::from(trimmed);
    path.is_absolute().then_some(path)
}

fn filesystem_file_mention_lookup(query: &str) -> Option<(PathBuf, String)> {
    let expanded = expand_filesystem_file_mention_query(query)?;
    let parent = expanded.parent()?.to_path_buf();

    if query.ends_with('/') || query.ends_with('\\') {
        return Some((expanded, String::new()));
    }

    let partial = expanded
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default()
        .to_string();
    Some((parent, partial))
}

fn filesystem_file_mention_candidate_score(
    path: &Path,
    name: &str,
    partial: &str,
    is_directory: bool,
) -> Option<FileMentionScore> {
    let normalized_name = name.to_lowercase();
    let normalized_partial = partial.to_lowercase();
    let (rank, match_position) = if normalized_partial.is_empty() {
        (2, 0)
    } else if normalized_name == normalized_partial {
        (0, 0)
    } else if normalized_name.starts_with(&normalized_partial) {
        (1, 0)
    } else if normalized_partial.len() >= 2 {
        let position = normalized_name.find(&normalized_partial)?;
        (3, position)
    } else {
        return None;
    };

    Some(FileMentionScore {
        rank,
        match_position,
        fuzzy_score: 0,
        directory_penalty: if is_directory { 0 } else { 1 },
        depth: path.components().count(),
        // Use the parent directory's length so entries from the same listing
        // tie here and fall through to the lexicographic comparison —
        // directory listings should read alphabetically, not shortest-first.
        path_len: path.parent().map_or(0, |dir| dir.to_string_lossy().len()),
    })
}

/// Filesystem-mode matches are exact/prefix/substring on the filename, so the
/// highlight is the contiguous run the scorer already located — no second
/// matching pass needed. ASCII-only for the same reason as `match_indices`:
/// `match_position` is a byte offset into the lowercased name, which only
/// equals a char index in the original-case name when both are ASCII.
fn filesystem_file_mention_highlight(
    name: &str,
    partial: &str,
    score: FileMentionScore,
) -> Option<FileMentionMatchHighlight> {
    if partial.is_empty() || !name.is_ascii() || !partial.is_ascii() {
        return None;
    }
    let start = match score.rank {
        0 | 1 => 0,
        3 => score.match_position,
        _ => return None,
    } as u32;
    let len = partial.chars().count() as u32;
    Some(FileMentionMatchHighlight {
        target: FileMentionHighlightTarget::Filename,
        indices: (start..start + len).collect(),
    })
}

fn search_filesystem_path_mentions(query: &str, max_results: usize) -> Vec<FileMentionCandidate> {
    if max_results == 0 {
        return Vec::new();
    }

    let Some((lookup_dir, partial)) = filesystem_file_mention_lookup(query) else {
        return Vec::new();
    };
    if dunce::canonicalize(&lookup_dir).map_or(true, |path| !path.is_dir()) {
        return Vec::new();
    }

    let Ok(entries) = fs::read_dir(&lookup_dir) else {
        return Vec::new();
    };

    let mut matches = Vec::new();
    for result in entries.take(MAX_FILESYSTEM_PATH_LOOKUP_ENTRIES) {
        let Ok(entry) = result else {
            continue;
        };
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.is_empty() || (name.starts_with('.') && !partial.starts_with('.')) {
            continue;
        }

        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() || (!file_type.is_dir() && !file_type.is_file()) {
            continue;
        }

        let path = lookup_dir.join(&name);
        let Some(score) =
            filesystem_file_mention_candidate_score(&path, &name, &partial, file_type.is_dir())
        else {
            continue;
        };
        let normalized_resolved_path = normalized_path_key(&path);
        let candidate = FileMentionCandidate {
            entry: build_filesystem_file_mention_entry(
                &path,
                filesystem_display_path_for_query(query, &path),
                file_type.is_dir(),
            ),
            normalized_relative_path: normalized_resolved_path.clone(),
            normalized_resolved_path,
            score,
        };
        insert_ranked_file_mention_candidate(&mut matches, candidate, max_results);
    }

    for candidate in &mut matches {
        candidate.entry.match_rank = Some(candidate.score.rank);
        candidate.entry.match_highlight =
            filesystem_file_mention_highlight(&candidate.entry.filename, &partial, candidate.score);
    }

    matches
}

fn search_file_mentions_blocking(
    roots: Vec<String>,
    query: String,
    max_results: Option<usize>,
) -> Vec<FileMentionPathEntry> {
    let roots = normalize_roots(roots);
    let query = query.trim();
    if query.is_empty() || query.len() > MAX_FILE_MENTION_QUERY_BYTES {
        return Vec::new();
    }

    let limit = max_results
        .unwrap_or(DEFAULT_FILE_MENTION_LIMIT)
        .clamp(1, MAX_FILE_MENTION_LIMIT);
    let is_filesystem_query = is_filesystem_file_mention_query(query);

    if roots.is_empty() && !is_filesystem_query {
        return Vec::new();
    }

    let mut matches = Vec::new();
    for root in roots {
        if !should_search_file_mention_root(&root, query, is_filesystem_query) {
            continue;
        }
        let Ok(index) = get_or_build_file_mention_index(&root) else {
            continue;
        };
        for candidate in search_file_mention_index(&index, query, limit) {
            insert_ranked_file_mention_candidate(&mut matches, candidate, limit);
        }
    }

    if is_filesystem_query && matches.is_empty() {
        for candidate in search_filesystem_path_mentions(query, limit) {
            insert_ranked_file_mention_candidate(&mut matches, candidate, limit);
        }
    }

    matches
        .into_iter()
        .map(|candidate| candidate.entry)
        .collect()
}

#[tauri::command]
pub async fn search_file_mentions(
    roots: Vec<String>,
    query: String,
    max_results: Option<usize>,
) -> Result<Vec<FileMentionPathEntry>, String> {
    tokio::task::spawn_blocking(move || search_file_mentions_blocking(roots, query, max_results))
        .await
        .map_err(|error| format!("Failed to search files for mentions: {}", error))
}

#[cfg(test)]
mod tests {
    use super::{
        build_file_mention_index, get_or_build_file_mention_index_from_cache,
        is_local_absolute_directory, normalize_attachment_paths, normalize_roots,
        plain_export_filename, read_image_attachment_blocking, read_text_file_blocking,
        read_text_file_outside_plugin_storage, search_file_mentions_blocking,
        FileMentionIndexCache, MAX_IMAGE_ATTACHMENT_BYTES, MAX_TEXT_FILE_BYTES,
    };
    use std::fs;
    use std::panic::{self, AssertUnwindSafe};
    use std::path::{Path, PathBuf};
    use std::process::Command;
    use std::sync::{
        atomic::{AtomicUsize, Ordering as AtomicOrdering},
        Arc, Barrier, Mutex,
    };
    use std::thread;
    use std::time::Duration;
    use tempfile::tempdir;

    #[test]
    fn audit_l_1_regression() {
        let dir = tempdir().unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        for name in [
            "file",
            "macro.xlsm",
            "link.lnk",
            "run.exe.pdf",
            "project.sln",
            ".pdf",
            "x.unknown",
        ] {
            let file = root.join(name);
            fs::write(&file, b"%PDF-1.7").unwrap();
            assert!(super::check_external_file(&file).is_err());
        }
        let safe = root.join("report.PDF");
        fs::write(&safe, b"wrong format").unwrap();
        assert!(super::check_external_file(&safe).is_err());
        fs::create_dir(root.join("folder.pdf")).unwrap();
        assert!(super::check_external_file(&root.join("folder.pdf")).is_err());
        for path in [r"\\server\share\a.pdf", r"\\?\C:\a.pdf", "relative.pdf"] {
            assert!(super::local_open_target(Path::new(path)).is_err());
        }
        assert!(!include_str!("../../capabilities/default.json").contains("allow-open-path"));
    }

    #[test]
    fn audit_l_1_control() {
        let dir = tempdir().unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        let safe = root.join("report.PDF");
        fs::write(&safe, b"%PDF-1.7").unwrap();
        super::check_external_file(&safe).unwrap();
        let rendered = safe.to_string_lossy().replace('\\', "/");
        super::check_external_file(Path::new(&rendered)).unwrap();
        assert_eq!(super::checked_folder(Ok(root.clone())).unwrap(), root);
        assert!(super::checked_folder(Ok(safe)).is_err());
        for action in ["downloads", "logs"] {
            assert!(serde_json::from_value::<super::LocalOpen>(
                serde_json::json!({"action":action})
            )
            .is_ok());
            assert!(serde_json::from_value::<super::LocalOpen>(
                serde_json::json!({"action":action,"path":"elsewhere"})
            )
            .is_err());
        }
    }

    #[tokio::test]
    async fn audit_fe_02_regression() {
        let root = tempdir().unwrap();
        let present = root.path().join("found.txt");
        fs::write(&present, b"here").unwrap();
        let probe = |name: &str| {
            super::path_exists(
                root.path().join(name).to_string_lossy().into_owned(),
                Some(true),
            )
        };
        assert!(probe("found.txt").await.unwrap());
        assert!(!probe("missing.txt").await.unwrap());
        assert!(probe("../outside")
            .await
            .unwrap_err()
            .contains("Cannot check path"));
    }

    #[tokio::test]
    async fn audit_fe_02_control() {
        let root = tempdir().unwrap();
        let path = root.path().join("file.txt");
        let probe = || super::path_exists(path.to_string_lossy().into_owned(), Some(true));
        assert!(!probe().await.unwrap());
        fs::write(&path, b"here").unwrap();
        assert!(probe().await.unwrap());
        fs::remove_file(&path).unwrap();
        assert!(!probe().await.unwrap());
    }

    #[test]
    fn only_local_absolute_directories_reach_the_asset_scope() {
        let dir = tempdir().unwrap();
        let file = dir.path().join("image.png");
        fs::write(&file, b"png").unwrap();
        assert!(is_local_absolute_directory(dir.path()));
        assert!(!is_local_absolute_directory(&file));
        assert!(!is_local_absolute_directory(Path::new("relative/folder")));
        assert!(!is_local_absolute_directory(Path::new(
            r"\\server\share\project"
        )));
        assert!(!is_local_absolute_directory(Path::new(
            r"\\?\UNC\server\share\project"
        )));
    }

    #[test]
    fn allow_asset_file_accepts_only_verified_local_images_outside_plugin_storage() {
        let dir = tempdir().unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();

        for name in [
            "shot.png",
            "frame.JPG",
            "banner.jpeg",
            "anim.gif",
            "tile.webp",
            "icon.svg",
        ] {
            let file = root.join(name);
            fs::write(&file, b"image-bytes").unwrap();
            assert_eq!(
                super::validated_asset_image_path(&file, Some(&root)).unwrap(),
                file
            );
            let slash_form = file.to_string_lossy().replace('\\', "/");
            assert_eq!(
                super::validated_asset_image_path(Path::new(&slash_form), Some(&root)).unwrap(),
                file
            );
        }

        // Reject non-image types, double extensions, empty stems, and directories.
        for name in [
            "notes.txt",
            "secret.json",
            "report.pdf",
            "run.exe.png",
            "shot.png.exe",
            ".png",
            "noext",
        ] {
            let file = root.join(name);
            fs::write(&file, b"data").unwrap();
            assert!(
                super::validated_asset_image_path(&file, Some(&root)).is_err(),
                "{name} must not be allowed as an asset image"
            );
        }
        let dir_named_png = root.join("folder.png");
        fs::create_dir(&dir_named_png).unwrap();
        assert!(super::validated_asset_image_path(&dir_named_png, Some(&root)).is_err());

        // Reject missing, relative, UNC, verbatim, and ADS paths.
        for rejected in [
            root.join("missing.png").to_string_lossy().into_owned(),
            "relative.png".into(),
            r"\\server\share\shot.png".into(),
            r"\\?\C:\shot.png".into(),
            format!("{}\\shot.png::$DATA", root.display()),
        ] {
            assert!(
                super::validated_asset_image_path(Path::new(&rejected), Some(&root)).is_err(),
                "{rejected} must be rejected"
            );
        }

        // Reject images inside plugin host storage even when the file exists.
        let plugin_icon = root.join("plugins").join("echo").join("icon.png");
        let plugin_cache_icon = root
            .join("cache")
            .join("plugins")
            .join("echo")
            .join("thumb.png");
        fs::create_dir_all(plugin_icon.parent().unwrap()).unwrap();
        fs::create_dir_all(plugin_cache_icon.parent().unwrap()).unwrap();
        fs::write(&plugin_icon, b"png").unwrap();
        fs::write(&plugin_cache_icon, b"png").unwrap();
        for forbidden in [&plugin_icon, &plugin_cache_icon] {
            let error = super::validated_asset_image_path(forbidden, Some(&root))
                .expect_err("plugin storage image must be refused");
            assert!(error.contains("plugin host"), "unexpected error: {error}");
        }
    }

    /// Create a temp dir with `git init` so the ignore crate picks up `.gitignore`.
    fn git_tempdir() -> tempfile::TempDir {
        let dir = tempdir().expect("tempdir");
        Command::new("git")
            .args(["init", "--quiet"])
            .current_dir(dir.path())
            .output()
            .expect("git init");
        dir
    }

    fn search_mentions(
        root: &Path,
        query: &str,
        max_results: usize,
    ) -> Vec<super::FileMentionPathEntry> {
        search_file_mentions_blocking(
            vec![root.to_string_lossy().to_string()],
            query.to_string(),
            Some(max_results),
        )
    }

    #[test]
    fn concurrent_exports_never_overwrite_existing_files() {
        let dir = tempdir().unwrap();
        fs::write(dir.path().join("chat.json"), "original").unwrap();
        let barrier = Arc::new(Barrier::new(2));
        let workers: Vec<_> = ["first", "second"]
            .into_iter()
            .map(|contents| {
                let folder = dir.path().to_owned();
                let barrier = Arc::clone(&barrier);
                thread::spawn(move || {
                    barrier.wait();
                    let name = super::write_new_export(&folder, "chat.json", contents).unwrap();
                    assert_eq!(fs::read_to_string(folder.join(&name)).unwrap(), contents);
                    name
                })
            })
            .collect();
        let names: Vec<_> = workers
            .into_iter()
            .map(|worker| worker.join().unwrap())
            .collect();
        assert_ne!(names[0], names[1]);
        assert_eq!(
            fs::read_to_string(dir.path().join("chat.json")).unwrap(),
            "original"
        );
        assert!(super::write_new_export(dir.path(), "NUL.json", "data").is_err());
        assert!(super::write_new_export(dir.path(), "chat.json.", "data").is_err());
    }

    #[test]
    fn export_names_stay_inside_the_chosen_folder() {
        assert_eq!(plain_export_filename("chat.json"), "chat.json");
        assert_eq!(plain_export_filename("../../escape.json"), "escape.json");
        assert_eq!(plain_export_filename("..\\..\\escape.json"), "escape.json");
        assert_eq!(plain_export_filename("C:escape.json"), "C-escape.json");
        assert_eq!(plain_export_filename(".."), "session.json");
        assert_eq!(plain_export_filename("dir/"), "session.json");
    }

    #[test]
    fn matches_project_paths_case_insensitively() {
        let dir = git_tempdir();
        let root = dir.path();
        let api = root.join("Src").join("API");

        fs::create_dir_all(&api).expect("api dir");
        fs::write(api.join("Client.ts"), "").expect("client file");

        let entries = search_mentions(root, "src/api", 50);

        assert!(
            entries.iter().any(|entry| {
                entry.display_path.ends_with("/Src/API/Client.ts") && entry.filename == "Client.ts"
            }),
            "expected mixed-case path to match lowercase query: {entries:?}"
        );
    }

    #[test]
    fn coalesces_concurrent_file_mention_index_builds() {
        let dir = tempdir().expect("tempdir");
        let root = dir.path().to_path_buf();
        fs::write(root.join("main.ts"), "").expect("source file");

        let cache = Arc::new(Mutex::new(FileMentionIndexCache::default()));
        let build_count = Arc::new(AtomicUsize::new(0));
        let barrier = Arc::new(Barrier::new(6));
        let mut handles = Vec::new();

        for _ in 0..6 {
            let cache = Arc::clone(&cache);
            let build_count = Arc::clone(&build_count);
            let barrier = Arc::clone(&barrier);
            let root = root.clone();
            handles.push(thread::spawn(move || {
                barrier.wait();
                get_or_build_file_mention_index_from_cache(&cache, &root, |path| {
                    build_count.fetch_add(1, AtomicOrdering::SeqCst);
                    thread::sleep(Duration::from_millis(25));
                    build_file_mention_index(path)
                })
                .expect("index")
            }));
        }

        let indexes = handles
            .into_iter()
            .map(|handle| handle.join().expect("worker"))
            .collect::<Vec<_>>();

        assert_eq!(build_count.load(AtomicOrdering::SeqCst), 1);
        assert!(indexes.iter().all(|index| Arc::ptr_eq(index, &indexes[0])));
    }

    #[test]
    fn clears_file_mention_build_slot_after_builder_panic() {
        let dir = tempdir().expect("tempdir");
        let root = dir.path().to_path_buf();
        fs::write(root.join("main.ts"), "").expect("source file");

        let cache = Mutex::new(FileMentionIndexCache::default());
        let panic_result = panic::catch_unwind(AssertUnwindSafe(|| {
            let _ = get_or_build_file_mention_index_from_cache(&cache, &root, |_| {
                panic!("index builder panic")
            });
        }));

        assert!(panic_result.is_err());

        let index =
            get_or_build_file_mention_index_from_cache(&cache, &root, build_file_mention_index)
                .expect("index");
        assert!(index
            .entries
            .iter()
            .any(|entry| entry.entry.filename == "main.ts"));
    }

    #[test]
    fn read_text_file_refuses_the_plugin_hosts_folders() {
        let dir = tempdir().expect("tempdir");
        let root = dir.path();
        let package = root.join("plugins").join("echo").join("packages");
        let cache = root.join("cache").join("plugins").join("echo");
        fs::create_dir_all(&package).expect("package");
        fs::create_dir_all(&cache).expect("cache");
        fs::write(package.join("main.js"), "// program").expect("write");
        fs::write(
            root.join("plugins").join("echo").join("registry.json"),
            "{}",
        )
        .expect("write");
        fs::write(cache.join("notes.md"), "cached").expect("write");
        fs::write(root.join("notes.md"), "plain").expect("write");

        for refused in [
            package.join("main.js"),
            root.join("plugins").join("echo").join("registry.json"),
            root.join("PLUGINS").join("echo").join("registry.json"),
            root.join("plugins")
                .join("..")
                .join("plugins")
                .join("echo")
                .join("registry.json"),
            cache.join("notes.md"),
        ] {
            let error =
                read_text_file_outside_plugin_storage(&refused.to_string_lossy(), Some(root))
                    .expect_err("a plugin host file was read");
            assert!(error.contains("plugin host"), "unexpected error: {error}");
        }
        let plain = read_text_file_outside_plugin_storage(
            &root.join("notes.md").to_string_lossy(),
            Some(root),
        )
        .expect("a plain file is read");
        assert_eq!(plain.contents, "plain");
        // Without a root there is nothing to keep apart.
        read_text_file_outside_plugin_storage(&cache.join("notes.md").to_string_lossy(), None)
            .expect("no root, no refusal");
    }

    #[test]
    fn read_text_file_rejects_files_over_limit() {
        let dir = tempdir().expect("tempdir");
        let path = dir.path().join("big.md");
        fs::write(&path, vec![b'a'; (MAX_TEXT_FILE_BYTES as usize) + 1]).expect("write");

        let error =
            read_text_file_blocking(&path.to_string_lossy()).expect_err("oversized should error");
        assert!(error.contains("limit"), "unexpected error: {error}");
    }

    #[test]
    fn dedupes_attachment_paths_using_platform_path_rules() {
        let normalized = normalize_attachment_paths(vec![
            "/tmp/Readme.md".into(),
            "/tmp/README.md".into(),
            "/tmp/Readme.md".into(),
        ]);

        if cfg!(target_os = "windows") {
            assert_eq!(normalized, vec![PathBuf::from("/tmp/Readme.md")]);
        } else {
            assert_eq!(
                normalized,
                vec![
                    PathBuf::from("/tmp/Readme.md"),
                    PathBuf::from("/tmp/README.md")
                ]
            );
        }
    }

    #[test]
    fn dedupes_mention_roots_using_platform_path_rules() {
        let normalized = normalize_roots(vec![
            "/tmp/Workspace".into(),
            "/tmp/workspace".into(),
            "/tmp/Workspace".into(),
        ]);

        if cfg!(target_os = "windows") {
            assert_eq!(normalized, vec![PathBuf::from("/tmp/Workspace")]);
        } else {
            assert_eq!(
                normalized,
                vec![
                    PathBuf::from("/tmp/Workspace"),
                    PathBuf::from("/tmp/workspace")
                ]
            );
        }
    }

    #[test]
    fn rejects_oversized_image_attachment_payloads() {
        let dir = tempdir().expect("tempdir");
        let image = dir.path().join("huge.png");
        fs::write(
            &image,
            vec![0_u8; (MAX_IMAGE_ATTACHMENT_BYTES as usize) + 1],
        )
        .expect("oversized image file");

        let error = read_image_attachment_blocking(image.to_string_lossy().into_owned())
            .expect_err("size limit");

        assert!(error.contains(&format!(
            "exceeds the {} byte limit",
            MAX_IMAGE_ATTACHMENT_BYTES
        )));
    }
}
