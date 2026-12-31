//! A `.flockplugin` file and the folder it is unpacked to. The file is a zip
//! whose `SHA256SUMS` lists every other file with its SHA-256. A package is
//! taken whole or not at all: a name that could leave the folder, a link, a
//! file the list does not have, a listed file that is missing, anything under
//! `data/`, or content that does not hash to its line refuses it.

use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use crate::services::windows_names::reject_unusable_windows_name;

/// The list of every other file of a package, in the `sha256sum` format.
pub const SUMS: &str = "SHA256SUMS";
pub const MANIFEST: &str = "plugin.json";
/// The folder a plugin's own state lives in. A package never ships it.
const DATA: &str = "data";

const MAX_PACKAGE_BYTES: u64 = 512 * 1024 * 1024;
const MAX_UNPACKED_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_SUMS_BYTES: u64 = 1024 * 1024;
const MAX_FILES: usize = 4096;

/// Why a package was not taken, or an installed one not trusted.
#[derive(Debug, PartialEq, Eq)]
pub enum PackageError {
    /// The disk refused.
    Io(String),
    /// This is not a package this host accepts.
    Invalid(String),
    /// The content is not the one that was shown, listed or approved.
    Mismatch(String),
}

impl fmt::Display for PackageError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let (Self::Io(reason) | Self::Invalid(reason) | Self::Mismatch(reason)) = self;
        f.write_str(reason)
    }
}

fn io_error(what: &str, error: impl fmt::Display) -> PackageError {
    PackageError::Io(format!("{what}: {error}"))
}

/// The two hashes an approval records, in lowercase hex.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Digests {
    /// Of the package file. The operator can compare it with a hash computed
    /// outside Flock.
    pub package: String,
    /// Of `SHA256SUMS`. The unpacked package is held to it at every start,
    /// because the file itself is not kept.
    pub sums: String,
}

/// Copies `reader` to `writer` and returns the SHA-256 and the length of what
/// went through. More than `limit` bytes is an error.
fn hash_copy(
    reader: &mut impl Read,
    mut writer: Option<&mut dyn Write>,
    limit: u64,
) -> io::Result<(String, u64)> {
    let mut hasher = Sha256::new();
    let mut buffer = vec![0_u8; 64 * 1024];
    let mut total = 0_u64;
    loop {
        let room = (limit - total).saturating_add(1).min(buffer.len() as u64) as usize;
        let read = reader.read(&mut buffer[..room])?;
        if read == 0 {
            return Ok((hex::encode(hasher.finalize()), total));
        }
        total += read as u64;
        if total > limit {
            return Err(io::Error::other(format!("more than {limit} bytes")));
        }
        hasher.update(&buffer[..read]);
        if let Some(writer) = writer.as_mut() {
            writer.write_all(&buffer[..read])?;
        }
    }
}

/// Stage a local regular file without trusting its initial size.
pub(super) fn stage_copy(path: &Path, dest: &Path) -> Result<String, PackageError> {
    let invalid = || PackageError::Invalid("Choose a regular local package up to 512 MiB".into());
    if !path.is_absolute()
        || path
            .to_string_lossy()
            .replace('/', "\\")
            .starts_with("\\\\")
    {
        return Err(invalid());
    }
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};
        let Some(Component::Prefix(prefix)) = path.components().next() else {
            return Err(invalid());
        };
        let Prefix::Disk(drive) = prefix.kind() else {
            return Err(invalid());
        };
        let root = [drive as u16, 58, 92, 0];
        // SAFETY: root is a terminated drive root.
        if !matches!(
            unsafe { windows_sys::Win32::Storage::FileSystem::GetDriveTypeW(root.as_ptr()) },
            2 | 3 | 5 | 6
        ) {
            return Err(invalid());
        }
    }
    for parent in path.ancestors().skip(1) {
        if parent.has_root() {
            plain_entry(parent)?;
        }
    }
    let info = plain_entry(path)?;
    if !info.is_file() || info.len() > MAX_PACKAGE_BYTES {
        return Err(invalid());
    }
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(0x00200000); // FILE_FLAG_OPEN_REPARSE_POINT
    }
    let mut input = options.open(path).map_err(|e| io_error("Package", e))?;
    let meta = input.metadata().map_err(|e| io_error("Package", e))?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err(invalid());
        }
    }
    if !meta.is_file() || meta.len() > MAX_PACKAGE_BYTES {
        return Err(invalid());
    }
    let mut output = File::create_new(dest).map_err(|e| io_error("Staging", e))?;
    let copied = hash_copy(&mut input, Some(&mut output), MAX_PACKAGE_BYTES);
    drop(output);
    copied.map(|(digest, _)| digest).map_err(|e| {
        let _ = fs::remove_file(dest);
        io_error("Package", e)
    })
}

#[test]
fn audit_l_4_control() {
    let mut bytes = Vec::new();
    let (digest, length) = hash_copy(&mut &b"abcd"[..], Some(&mut bytes), 4).unwrap();
    assert_eq!(bytes, b"abcd");
    assert_eq!(length, 4);
    assert_eq!(digest, hex::encode(Sha256::digest(b"abcd")));
}

#[test]
fn audit_l_4_regression() {
    let root = tempfile::tempdir().unwrap();
    let source = root.path().join("oversize");
    let dest = root.path().join("staged");
    File::create(&source)
        .unwrap()
        .set_len(MAX_PACKAGE_BYTES + 1)
        .unwrap();
    for path in [
        source.as_path(),
        Path::new(r"\\server\share\plugin"),
        Path::new(r"\\.\pipe\plugin"),
    ] {
        assert!(matches!(
            stage_copy(path, &dest),
            Err(PackageError::Invalid(_))
        ));
        assert!(!dest.exists());
    }
    let mut bytes = Vec::new();
    let mut input = &b"abcdef"[..];
    assert!(hash_copy(&mut input, Some(&mut bytes), 4).is_err());
    assert!(bytes.len() <= 4);
    assert_eq!(input, b"f");
}

/// The SHA-256 of the package file at `path`.
#[cfg(test)]
pub fn file_digest(path: &Path) -> Result<String, PackageError> {
    let mut file = File::open(path).map_err(|error| io_error("Package file", error))?;
    hash_copy(&mut file, None, MAX_PACKAGE_BYTES)
        .map(|(digest, _)| digest)
        .map_err(|error| io_error("Package file", error))
}

/// Checks that `name` is a path below the package folder written with
/// characters that have no second meaning in a Windows path, and outside
/// `data/`.
pub(super) fn check_name(name: &str) -> Result<(), String> {
    for part in name.split('/') {
        let plain =
            |byte| matches!(byte, b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'.' | b'_' | b'-');
        if part.is_empty() || part == "." || part == ".." || !part.bytes().all(plain) {
            return Err("is not a plain relative path".into());
        }
        reject_unusable_windows_name(part, "is refused: a name in it")?;
    }
    let first = name.split('/').next().unwrap_or_default();
    if first.eq_ignore_ascii_case(DATA) {
        return Err("is under data/, which belongs to the installed plugin".into());
    }
    Ok(())
}

/// Reads `SHA256SUMS`: the digest each file must have, by its path.
fn read_sums(bytes: &[u8]) -> Result<BTreeMap<String, String>, PackageError> {
    let invalid = |reason: String| PackageError::Invalid(format!("{SUMS}: {reason}"));
    let text = std::str::from_utf8(bytes).map_err(|_| invalid("is not UTF-8".into()))?;
    let mut sums = BTreeMap::new();
    let mut seen = BTreeSet::new();
    for (index, line) in text.lines().enumerate() {
        let number = index + 1;
        let line = line.strip_suffix('\r').unwrap_or(line);
        if line.is_empty() {
            continue;
        }
        let digest = line.get(..64).filter(|digest| {
            digest
                .bytes()
                .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
        });
        // Two spaces for a text file, a space and a star for a binary one.
        let name = line
            .get(64..)
            .and_then(|rest| rest.strip_prefix("  ").or_else(|| rest.strip_prefix(" *")));
        let (Some(digest), Some(name)) = (digest, name) else {
            return Err(invalid(format!(
                "line {number} is not a SHA-256 and a path"
            )));
        };
        check_name(name).map_err(|reason| invalid(format!("line {number}: the path {reason}")))?;
        if name == SUMS {
            return Err(invalid(format!("line {number} lists the list itself")));
        }
        // Windows opens `A.txt` and `a.txt` as one file.
        if !seen.insert(name.to_ascii_lowercase()) {
            return Err(invalid(format!("line {number} names a file twice")));
        }
        if sums.len() == MAX_FILES {
            return Err(invalid(format!("lists more than {MAX_FILES} files")));
        }
        sums.insert(name.to_string(), digest.to_string());
    }
    if !sums.contains_key(MANIFEST) {
        return Err(invalid(format!("does not list {MANIFEST}")));
    }
    Ok(sums)
}

/// Unpacks the package file at `file` into the new folder `staging` and checks
/// every file against `SHA256SUMS`. `shown` is the SHA-256 the operator saw:
/// the file is hashed again through the handle it is then unpacked from, so
/// one that was swapped since is refused. Nothing is left in `staging` after
/// a refusal.
pub fn unpack(file: &Path, shown: &str, staging: &Path) -> Result<Digests, PackageError> {
    let mut source = File::open(file).map_err(|error| io_error("Package file", error))?;
    let (package, _) = hash_copy(&mut source, None, MAX_PACKAGE_BYTES)
        .map_err(|error| io_error("Package file", error))?;
    if package != shown {
        return Err(PackageError::Mismatch(
            "The package file is not the one that was shown".into(),
        ));
    }
    source
        .seek(SeekFrom::Start(0))
        .map_err(|error| io_error("Package file", error))?;
    fs::create_dir(staging).map_err(|error| io_error("Staging folder", error))?;
    let unpacked = unpack_into(source, staging);
    if unpacked.is_err() {
        // What was written so far is this call's own.
        let _ = fs::remove_dir_all(staging);
    }
    unpacked.map(|sums| Digests { package, sums })
}

/// Returns the SHA-256 of the package's `SHA256SUMS`.
fn unpack_into(source: File, staging: &Path) -> Result<String, PackageError> {
    let invalid = |reason: String| PackageError::Invalid(reason);
    let mut archive = zip::ZipArchive::new(source)
        .map_err(|error| invalid(format!("The package is not a zip archive: {error}")))?;
    if archive.len() > MAX_FILES {
        return Err(invalid(format!(
            "The package has more than {MAX_FILES} entries"
        )));
    }

    let mut list = Vec::new();
    {
        let mut entry = archive
            .by_name(SUMS)
            .map_err(|_| invalid(format!("The package has no {SUMS}")))?;
        hash_copy(&mut entry, Some(&mut list), MAX_SUMS_BYTES)
            .map_err(|error| invalid(format!("{SUMS}: {error}")))?;
    }
    let sums = read_sums(&list)?;
    let sums_digest = hex::encode(Sha256::digest(&list));

    let mut seen = BTreeSet::new();
    let mut budget = MAX_UNPACKED_BYTES;
    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|error| invalid(format!("Package entry {index}: {error}")))?;
        let name = entry
            .name()
            .map_err(|error| invalid(format!("Package entry {index}: {error}")))?
            .into_owned();
        if entry.is_symlink() {
            return Err(invalid(format!("{name:?} is a link")));
        }
        if entry.encrypted() {
            return Err(invalid(format!("{name:?} is encrypted")));
        }
        if entry.is_dir() {
            // Folders come from the files in them. An empty one is not kept.
            check_name(name.trim_end_matches('/'))
                .map_err(|reason| invalid(format!("{name:?} {reason}")))?;
            continue;
        }
        check_name(&name).map_err(|reason| invalid(format!("{name:?} {reason}")))?;
        if !seen.insert(name.to_ascii_lowercase()) {
            return Err(invalid(format!("{name:?} is in the package twice")));
        }
        let expected = match sums.get(&name) {
            Some(expected) => expected.as_str(),
            None if name == SUMS => sums_digest.as_str(),
            None => return Err(invalid(format!("{name:?} is not listed in {SUMS}"))),
        };
        let target = staging.join(name.split('/').collect::<PathBuf>());
        let parent = target.parent().unwrap_or(staging);
        fs::create_dir_all(parent).map_err(|error| io_error("Staging folder", error))?;
        let mut output = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
            .map_err(|error| io_error("Staging file", error))?;
        let (digest, length) = hash_copy(&mut entry, Some(&mut output), budget)
            .map_err(|error| invalid(format!("{name:?}: {error}")))?;
        output
            .sync_all()
            .map_err(|error| io_error("Staging file", error))?;
        budget -= length;
        if digest != expected {
            return Err(PackageError::Mismatch(format!(
                "{name:?} does not have the SHA-256 that {SUMS} lists"
            )));
        }
    }
    if let Some(missing) = sums
        .keys()
        .find(|name| !seen.contains(&name.to_ascii_lowercase()))
    {
        return Err(invalid(format!(
            "{missing:?} is listed in {SUMS} and missing"
        )));
    }
    Ok(sums_digest)
}

/// Whether the entry at `path` is a regular file or folder and no link.
fn plain_entry(path: &Path) -> Result<fs::Metadata, PackageError> {
    let metadata =
        fs::symlink_metadata(path).map_err(|error| io_error("Installed package", error))?;
    #[cfg(windows)]
    let linked = {
        use std::os::windows::fs::MetadataExt;
        // FILE_ATTRIBUTE_REPARSE_POINT: a symlink, a junction or a mount.
        metadata.file_attributes() & 0x400 != 0
    };
    #[cfg(not(windows))]
    let linked = false;
    if linked || metadata.file_type().is_symlink() {
        return Err(PackageError::Mismatch(format!(
            "{} is a link",
            path.display()
        )));
    }
    Ok(metadata)
}

/// The files below `folder`, by their path from `root` with `/` between the
/// parts.
fn installed_files(
    root: &Path,
    folder: &Path,
    files: &mut BTreeSet<String>,
) -> Result<(), PackageError> {
    let entries = fs::read_dir(folder).map_err(|error| io_error("Installed package", error))?;
    for entry in entries {
        let path = entry
            .map_err(|error| io_error("Installed package", error))?
            .path();
        if plain_entry(&path)?.is_dir() {
            installed_files(root, &path, files)?;
            continue;
        }
        let relative = path
            .strip_prefix(root)
            .map_err(|error| io_error("Installed package", error))?;
        let parts: Option<Vec<&str>> = relative
            .components()
            .map(|part| part.as_os_str().to_str())
            .collect();
        let name = parts.map(|parts| parts.join("/")).ok_or_else(|| {
            PackageError::Mismatch(format!("{} has no plain name", path.display()))
        })?;
        if files.len() == MAX_FILES + 1 {
            return Err(PackageError::Mismatch(format!(
                "The installed package has more than {MAX_FILES} files"
            )));
        }
        files.insert(name);
    }
    Ok(())
}

/// Holds the package unpacked at `package` to the approved hash of its
/// `SHA256SUMS`: the list must be the approved one, every listed file must
/// hash to its line, and the folder must hold nothing else and no link.
pub fn verify_installed(package: &Path, approved_sums: &str) -> Result<(), PackageError> {
    plain_entry(package)?;
    let mut files = BTreeSet::new();
    installed_files(package, package, &mut files)?;
    if !files.remove(SUMS) {
        return Err(PackageError::Mismatch(format!(
            "The installed package has no {SUMS}"
        )));
    }
    let list = fs::read(package.join(SUMS)).map_err(|error| io_error(SUMS, error))?;
    if hex::encode(Sha256::digest(&list)) != approved_sums {
        return Err(PackageError::Mismatch(format!(
            "{SUMS} is not the one that was approved"
        )));
    }
    let sums = read_sums(&list)?;
    if let Some(extra) = files.iter().find(|name| !sums.contains_key(*name)) {
        return Err(PackageError::Mismatch(format!(
            "{extra:?} is not part of the approved package"
        )));
    }
    for (name, expected) in &sums {
        if !files.contains(name) {
            return Err(PackageError::Mismatch(format!("{name:?} is missing")));
        }
        let path = package.join(name.split('/').collect::<PathBuf>());
        let mut file = File::open(&path).map_err(|error| io_error("Installed file", error))?;
        let (digest, _) = hash_copy(&mut file, None, MAX_UNPACKED_BYTES)
            .map_err(|error| io_error("Installed file", error))?;
        if digest != *expected {
            return Err(PackageError::Mismatch(format!(
                "{name:?} was changed after it was approved"
            )));
        }
    }
    Ok(())
}

/// A registry-approved directory and its pinned index, for a single batch of
/// reads. No file name supplied by a plugin is interpreted as a path here.
pub(super) struct ApprovedPackage {
    root: File,
    sums: BTreeMap<String, String>,
}

impl ApprovedPackage {
    pub(super) fn open(path: &Path, approved_sums: &str) -> Result<Self, PackageError> {
        let root = confined::directory(path).map_err(read_error)?;
        let bytes = verified_read(&root, SUMS, approved_sums, MAX_SUMS_BYTES)?;
        let sums = read_sums(&bytes)?;
        Ok(Self { root, sums })
    }

    pub(super) fn read(&self, name: &str, limit: u64) -> Result<Vec<u8>, PackageError> {
        // read_sums already checked every component with check_name. Require
        // the exact spelling even on a case-insensitive volume.
        let expected = self.sums.get(name).ok_or_else(|| {
            PackageError::Invalid("Resource is not listed in the approved package".into())
        })?;
        verified_read(&self.root, name, expected, limit)
    }
}

fn read_error(error: io::Error) -> PackageError {
    io_error("Approved package entry", error)
}

fn verified_read(
    root: &File,
    name: &str,
    expected: &str,
    limit: u64,
) -> Result<Vec<u8>, PackageError> {
    let mut file = confined::file(root, name).map_err(read_error)?;
    let len = file.metadata().map_err(read_error)?.len();
    if len > limit {
        return Err(PackageError::Invalid(
            "Package entry exceeds its size limit".into(),
        ));
    }
    let mut bytes = Vec::with_capacity(len as usize);
    let (digest, _) = hash_copy(&mut file, Some(&mut bytes), limit).map_err(read_error)?;
    if digest != expected {
        return Err(PackageError::Mismatch(
            "Package entry changed after approval".into(),
        ));
    }
    Ok(bytes)
}

#[cfg(windows)]
mod confined {
    use super::*;
    use std::ffi::OsString;
    use std::os::windows::{ffi::OsStringExt, fs::OpenOptionsExt, io::AsRawHandle};
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, GetFileType, GetFinalPathNameByHandleW,
        BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT,
        FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ, FILE_TYPE_DISK,
    };

    fn final_path(file: &File) -> io::Result<PathBuf> {
        let mut path = vec![0_u16; 32768];
        // SAFETY: a live file and a writable buffer of the indicated length.
        let n = unsafe {
            GetFinalPathNameByHandleW(
                file.as_raw_handle(),
                path.as_mut_ptr(),
                path.len() as u32,
                0,
            )
        } as usize;
        if n == 0 || n >= path.len() {
            return Err(io::Error::other("Cannot establish package containment"));
        }
        Ok(OsString::from_wide(&path[..n]).into())
    }

    fn open(path: &Path, directory: bool) -> io::Result<File> {
        let handle = fs::OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
            .open(path)?;
        // SAFETY: all-zero integer fields are valid and the file owns the
        // handle throughout both calls. Inspect only successful output.
        let info = unsafe {
            let mut info: BY_HANDLE_FILE_INFORMATION = std::mem::zeroed();
            if GetFileType(handle.as_raw_handle()) != FILE_TYPE_DISK
                || GetFileInformationByHandle(handle.as_raw_handle(), &mut info) == 0
            {
                return Err(io::Error::other("Cannot inspect package entry"));
            }
            info
        };
        if info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
            || (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0) != directory
            || (!directory && info.nNumberOfLinks != 1)
        {
            return Err(io::Error::other("Not a plain package entry"));
        }
        Ok(handle)
    }

    pub(super) fn directory(path: &Path) -> io::Result<File> {
        open(path, true)
    }

    pub(super) fn file(root: &File, name: &str) -> io::Result<File> {
        // Resolve only one new component per open. Pin every parent against
        // rename and write until the final handle is checked. Compare actual
        // names (including case) to reject short names and other aliases.
        let mut parents = Vec::new();
        let mut path = final_path(root)?;
        let mut parts = name.split('/').peekable();
        while let Some(part) = parts.next() {
            path.push(part);
            let directory = parts.peek().is_some();
            let handle = open(&path, directory)?;
            if final_path(&handle)?.as_os_str() != path.as_os_str() {
                return Err(io::Error::other("Package path does not match"));
            }
            if !directory {
                return Ok(handle);
            }
            parents.push(handle);
        }
        Err(io::Error::other("Missing package entry"))
    }
}

#[cfg(unix)]
mod confined {
    use super::*;
    use std::ffi::CString;
    use std::os::unix::{
        fs::{MetadataExt, OpenOptionsExt},
        io::{AsRawFd, FromRawFd},
    };

    pub(super) fn directory(path: &Path) -> io::Result<File> {
        fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
            .open(path)
    }

    pub(super) fn file(root: &File, name: &str) -> io::Result<File> {
        let mut parent = root.try_clone()?;
        let mut parts = name.split('/').peekable();
        while let Some(part) = parts.next() {
            let part = CString::new(part)?;
            let mut flags = libc::O_NOFOLLOW | libc::O_RDONLY | libc::O_CLOEXEC | libc::O_NONBLOCK;
            if parts.peek().is_some() {
                flags |= libc::O_DIRECTORY;
            }
            // SAFETY: the parent and NUL-terminated single component live
            // through openat. Transfer ownership only on success.
            let fd = unsafe { libc::openat(parent.as_raw_fd(), part.as_ptr(), flags) };
            if fd < 0 {
                return Err(io::Error::last_os_error());
            }
            parent = unsafe { File::from_raw_fd(fd) };
        }
        let meta = parent.metadata()?;
        if !meta.is_file() || meta.nlink() != 1 {
            return Err(io::Error::other("Not a plain package file"));
        }
        Ok(parent)
    }
}

/// Builds package files for the tests of this module and its neighbours.
#[cfg(test)]
pub mod fixture {
    use super::*;
    use std::io::Cursor;
    use zip::write::SimpleFileOptions;

    /// One entry of a package under construction.
    pub enum Entry<'a> {
        File(&'a str, &'a [u8]),
        Link(&'a str, &'a str),
    }

    pub fn sums_of(files: &[(&str, &[u8])]) -> String {
        files
            .iter()
            .map(|(name, bytes)| format!("{}  {name}\n", hex::encode(Sha256::digest(bytes))))
            .collect()
    }

    /// A zip with exactly `entries`, valid or not.
    pub fn zip_of(entries: &[Entry]) -> Vec<u8> {
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let options =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for entry in entries {
            match entry {
                Entry::File(name, bytes) => {
                    writer.start_file(*name, options).unwrap();
                    writer.write_all(bytes).unwrap();
                }
                Entry::Link(name, target) => {
                    writer.add_symlink(*name, *target, options).unwrap();
                }
            }
        }
        writer.finish().unwrap().into_inner()
    }

    /// A well-formed package holding `files` and the list of them.
    pub fn package_of(files: &[(&str, &[u8])]) -> Vec<u8> {
        let sums = sums_of(files);
        let mut entries: Vec<Entry> = files
            .iter()
            .map(|(name, bytes)| Entry::File(name, bytes))
            .collect();
        entries.push(Entry::File(SUMS, sums.as_bytes()));
        zip_of(&entries)
    }

    /// Writes `bytes` as a package file in `folder`: its path and SHA-256.
    pub fn write(folder: &Path, name: &str, bytes: &[u8]) -> (PathBuf, String) {
        let path = folder.join(name);
        fs::write(&path, bytes).unwrap();
        (path, hex::encode(Sha256::digest(bytes)))
    }
}

#[cfg(test)]
mod tests {
    use super::fixture::{package_of, sums_of, write, zip_of, Entry};
    use super::*;

    const MANIFEST_BYTES: &[u8] = br#"{"id":"echo"}"#;
    const BACKEND: &[u8] = b"process.stdin.resume();\n";

    fn files() -> Vec<(&'static str, &'static [u8])> {
        vec![(MANIFEST, MANIFEST_BYTES), ("backend/main.js", BACKEND)]
    }

    /// Unpacks `bytes` the way an install does, after the operator saw them.
    fn unpacked(bytes: &[u8]) -> (tempfile::TempDir, Result<Digests, PackageError>) {
        let folder = tempfile::tempdir().unwrap();
        let (path, digest) = write(folder.path(), "echo.flockplugin", bytes);
        let result = unpack(&path, &digest, &folder.path().join("staging"));
        (folder, result)
    }

    fn refusal(entries: &[Entry]) -> PackageError {
        let (folder, result) = unpacked(&zip_of(entries));
        let refused = result.unwrap_err();
        assert!(
            !folder.path().join("staging").exists(),
            "a refused package left files behind"
        );
        refused
    }

    #[test]
    fn a_package_is_unpacked_and_verified() {
        let bytes = package_of(&files());
        let (folder, result) = unpacked(&bytes);
        let digests = result.unwrap();
        let staging = folder.path().join("staging");
        assert_eq!(digests.package, hex::encode(Sha256::digest(&bytes)));
        assert_eq!(
            digests.sums,
            hex::encode(Sha256::digest(sums_of(&files()).as_bytes()))
        );
        assert_eq!(fs::read(staging.join(MANIFEST)).unwrap(), MANIFEST_BYTES);
        assert_eq!(fs::read(staging.join("backend/main.js")).unwrap(), BACKEND);
        assert_eq!(
            file_digest(&folder.path().join("echo.flockplugin")).unwrap(),
            digests.package
        );
        verify_installed(&staging, &digests.sums).unwrap();
    }

    #[test]
    fn a_file_swapped_after_it_was_shown_is_refused() {
        let folder = tempfile::tempdir().unwrap();
        let (path, shown) = write(folder.path(), "echo.flockplugin", &package_of(&files()));
        let other = [
            (MANIFEST, MANIFEST_BYTES),
            ("backend/main.js", &b"evil"[..]),
        ];
        fs::write(&path, package_of(&other)).unwrap();
        let staging = folder.path().join("staging");
        let refused = unpack(&path, &shown, &staging).unwrap_err();
        assert!(matches!(refused, PackageError::Mismatch(_)), "{refused}");
        assert!(!staging.exists());
    }

    #[test]
    fn a_path_that_leaves_the_folder_is_refused() {
        for name in [
            "../evil.js",
            "backend/../../evil.js",
            "/evil.js",
            "C:/evil.js",
            "backend\\evil.js",
            "backend//evil.js",
            "backend/./evil.js",
            "backend/nul.js",
            "backend/evil.js.",
            "backend/evil.js:stream",
        ] {
            let sums = format!(
                "{}{}  {name}\n",
                sums_of(&files()),
                hex::encode(Sha256::digest(b"x"))
            );
            let refused = refusal(&[
                Entry::File(MANIFEST, MANIFEST_BYTES),
                Entry::File("backend/main.js", BACKEND),
                Entry::File(name, b"x"),
                Entry::File(SUMS, sums.as_bytes()),
            ]);
            assert!(
                matches!(refused, PackageError::Invalid(_)),
                "{name}: {refused}"
            );
        }
    }

    #[test]
    fn links_data_and_unlisted_files_are_refused() {
        let listed = sums_of(&files());
        let with = |extra: Entry<'static>, sums: &'static str| -> PackageError {
            let sums = format!("{}{sums}", sums_of(&files()));
            refusal(&[
                Entry::File(MANIFEST, MANIFEST_BYTES),
                Entry::File("backend/main.js", BACKEND),
                extra,
                Entry::File(SUMS, sums.as_bytes()),
            ])
        };
        let digest = "2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881";
        assert_eq!(hex::encode(Sha256::digest(b"x")), digest);

        // A link, listed or not.
        let refused = with(Entry::Link("backend/link.js", "../../outside.js"), "");
        assert!(refused.to_string().contains("is a link"), "{refused}");
        // A file nobody listed.
        let refused = with(Entry::File("backend/extra.js", b"x"), "");
        assert!(refused.to_string().contains("not listed"), "{refused}");
        // State that would replace the plugin's own.
        let refused = with(
            Entry::File("data/state.json", b"x"),
            "2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881  data/state.json\n",
        );
        assert!(refused.to_string().contains("data/"), "{refused}");
        let refused = with(Entry::File("Data/state.json", b"x"), "");
        assert!(refused.to_string().contains("data/"), "{refused}");

        // A listed file that is not there, and a package without a list.
        let refused = refusal(&[
            Entry::File(MANIFEST, MANIFEST_BYTES),
            Entry::File(SUMS, listed.as_bytes()),
        ]);
        assert!(refused.to_string().contains("missing"), "{refused}");
        let refused = refusal(&[Entry::File(MANIFEST, MANIFEST_BYTES)]);
        assert!(refused.to_string().contains(SUMS), "{refused}");
        // The same file twice, as Windows reads the names.
        let refused = refusal(&[
            Entry::File(MANIFEST, MANIFEST_BYTES),
            Entry::File("backend/main.js", BACKEND),
            Entry::File("backend/MAIN.js", BACKEND),
            Entry::File(SUMS, listed.as_bytes()),
        ]);
        assert!(matches!(refused, PackageError::Invalid(_)), "{refused}");
    }

    #[test]
    fn content_that_does_not_match_its_line_is_refused() {
        let listed = sums_of(&files());
        let refused = refusal(&[
            Entry::File(MANIFEST, MANIFEST_BYTES),
            Entry::File("backend/main.js", b"something else"),
            Entry::File(SUMS, listed.as_bytes()),
        ]);
        assert!(matches!(refused, PackageError::Mismatch(_)), "{refused}");

        for bad in [
            "not a list\n".to_string(),
            listed.to_uppercase(),
            listed.replace("  ", " "),
            format!("{listed}{listed}"),
            sums_of(&[("backend/main.js", BACKEND)]),
            format!("{listed}{}  {SUMS}\n", "0".repeat(64)),
        ] {
            let refused = refusal(&[
                Entry::File(MANIFEST, MANIFEST_BYTES),
                Entry::File("backend/main.js", BACKEND),
                Entry::File(SUMS, bad.as_bytes()),
            ]);
            assert!(
                matches!(refused, PackageError::Invalid(_)),
                "{bad}: {refused}"
            );
        }
    }

    #[test]
    fn an_installed_package_that_was_changed_is_not_trusted() {
        type Change = fn(&Path);
        let changes: [(&str, Change); 5] = [
            ("a changed file", |package| {
                fs::write(package.join("backend/main.js"), b"evil").unwrap();
            }),
            ("an added file", |package| {
                fs::write(package.join("backend/extra.js"), b"evil").unwrap();
            }),
            ("a removed file", |package| {
                fs::remove_file(package.join("backend/main.js")).unwrap();
            }),
            ("a list rewritten to fit", |package| {
                fs::write(package.join("backend/main.js"), b"evil").unwrap();
                let sums = sums_of(&[(MANIFEST, MANIFEST_BYTES), ("backend/main.js", b"evil")]);
                fs::write(package.join(SUMS), sums).unwrap();
            }),
            ("a removed list", |package| {
                fs::remove_file(package.join(SUMS)).unwrap();
            }),
        ];
        for (what, change) in changes {
            let (folder, result) = unpacked(&package_of(&files()));
            let digests = result.unwrap();
            let staging = folder.path().join("staging");
            change(&staging);
            let refused = verify_installed(&staging, &digests.sums).unwrap_err();
            assert!(
                matches!(refused, PackageError::Mismatch(_)),
                "{what}: {refused}"
            );
        }
    }
}
