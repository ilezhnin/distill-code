//! Windows scratch capabilities. Keep every ancestor open without write or
//! delete sharing. Inspect the opened object, never follow a reparse point,
//! and mark that same handle for deletion. No recursive path-based removal.
use super::{Allocation, Prompt};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Error, ErrorKind, Read, Write};
use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
use std::path::{Component, Path, PathBuf};
use windows_sys::Win32::Storage::FileSystem::*;

const FLAGS: u32 = FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT;
const OWNER: &str = "owner.v1";

struct Entry {
    file: File,
    id: String,
    directory: bool,
    size: u64,
}

impl Entry {
    fn open(path: &Path, access: u32) -> io::Result<Self> {
        let file = OpenOptions::new()
            .access_mode(access)
            .share_mode(FILE_SHARE_READ)
            .custom_flags(FLAGS)
            .open(path)?;
        Self::inspect(file)
    }

    fn inspect(file: File) -> io::Result<Self> {
        let mut info = std::mem::MaybeUninit::<BY_HANDLE_FILE_INFORMATION>::uninit();
        // SAFETY: file stays open and the output is read only on success.
        let info = unsafe {
            if GetFileInformationByHandle(file.as_raw_handle(), info.as_mut_ptr()) == 0 {
                return Err(Error::last_os_error());
            }
            info.assume_init()
        };
        let directory = info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0;
        if info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
            || (!directory && info.nNumberOfLinks != 1)
            || (info.nFileIndexHigh == 0 && info.nFileIndexLow == 0)
        {
            return Err(Error::other("Scratch link or ambiguous file identity"));
        }
        Ok(Self {
            file,
            directory,
            size: (u64::from(info.nFileSizeHigh) << 32) | u64::from(info.nFileSizeLow),
            id: format!(
                "{}:{}:{}:{}:{}",
                info.dwVolumeSerialNumber,
                info.nFileIndexHigh,
                info.nFileIndexLow,
                info.ftCreationTime.dwHighDateTime,
                info.ftCreationTime.dwLowDateTime
            ),
        })
    }

    fn folder(self) -> io::Result<Self> {
        if !self.directory {
            return Err(Error::other("Expected a scratch directory"));
        }
        Ok(self)
    }

    fn remove(self) -> io::Result<()> {
        let disposition = FILE_DISPOSITION_INFO { DeleteFile: 1 };
        // SAFETY: the input structure matches the information class, and the
        // checked handle and structure live through this synchronous call.
        if unsafe {
            SetFileInformationByHandle(
                self.file.as_raw_handle(),
                FileDispositionInfo,
                std::ptr::from_ref(&disposition).cast(),
                std::mem::size_of_val(&disposition) as u32,
            )
        } == 0
        {
            return Err(Error::last_os_error());
        }
        Ok(())
    }
}

fn pin_root(root: &Path) -> io::Result<Vec<Entry>> {
    if !root.is_absolute() || root.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(Error::other("Invalid Flock root"));
    }
    let mut pins = Vec::new();
    for parent in root.ancestors().collect::<Vec<_>>().into_iter().rev() {
        pins.push(Entry::open(parent, FILE_READ_ATTRIBUTES | FILE_LIST_DIRECTORY)?.folder()?);
    }
    Ok(pins)
}

// One shared lease per host, including while a detached provider can send
// unsolicited activity. Never clean while a second host can have unseen work.
// A separate upgrade lock prevents two hosts dropping their shares together.
pub(super) struct Hosts {
    shared: File,
    upgrade: File,
}

pub(super) struct Exclusive<'a>(&'a Hosts);

impl Hosts {
    pub(super) fn join(root: &Path) -> io::Result<Self> {
        let _pins = pin_root(root)?;
        let sessions = root.join("sessions");
        let _dir = Entry::open(&sessions, FILE_READ_ATTRIBUTES)?.folder()?;
        let open = |name: &str| -> io::Result<File> {
            let f = OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
                .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
                .open(sessions.join(name))?;
            Ok(Entry::inspect(f)?.file)
        };
        let shared = open("scratch.lock")?;
        let upgrade = open("scratch-upgrade.lock")?;
        shared.lock_shared()?;
        Ok(Self { shared, upgrade })
    }

    pub(super) fn exclusive(&self) -> io::Result<Exclusive<'_>> {
        self.upgrade.try_lock().map_err(Error::other)?;
        let guard = Exclusive(self);
        self.shared.unlock()?;
        self.shared
            .try_lock()
            .map_err(|_| Error::other("Another Flock host may be active"))?;
        Ok(guard)
    }
}

impl Drop for Exclusive<'_> {
    fn drop(&mut self) {
        // No other host can upgrade until this share is restored. On a
        // broken lease keep the upgrade gate closed until process exit.
        let _ = self.0.shared.unlock();
        if let Err(e) = self
            .0
            .shared
            .lock_shared()
            .and_then(|_| self.0.upgrade.unlock())
        {
            log::error!("[scratch] cannot restore host lease: {e}");
        }
    }
}

fn base(root: &Path, row: &Allocation, create: bool) -> io::Result<(Vec<Entry>, PathBuf)> {
    let id = uuid::Uuid::parse_str(&row.generation).map_err(Error::other)?;
    if id.to_string() != row.generation || id.get_version_num() != 4 {
        return Err(Error::other("Invalid scratch generation"));
    }
    let mut pins = pin_root(root)?;
    let mut path = root.to_owned();
    for part in ["scratch", "sessions"] {
        path.push(part);
        if create {
            if let Err(error) = fs::create_dir(&path) {
                if error.kind() != ErrorKind::AlreadyExists {
                    return Err(error);
                }
            }
        }
        pins.push(Entry::open(&path, FILE_READ_ATTRIBUTES | FILE_LIST_DIRECTORY)?.folder()?);
    }
    path.push(id.to_string());
    Ok((pins, path))
}

fn marker(row: &Allocation, folder: &str, work: &str) -> Vec<u8> {
    serde_json::json!([
        1,
        row.generation,
        row.nonce,
        row.session_id,
        row.parent_session_id,
        row.conductor_session_id,
        row.root_request_id,
        row.wave_id,
        folder,
        work
    ])
    .to_string()
    .into_bytes()
}

fn verify(entry: &mut Entry, expected: &[u8]) -> io::Result<()> {
    if entry.directory || entry.size != expected.len() as u64 {
        return Err(Error::other("Unexpected scratch marker"));
    }
    let mut bytes = vec![0; expected.len()];
    entry.file.read_exact(&mut bytes)?;
    if bytes != expected {
        return Err(Error::other("Scratch marker mismatch"));
    }
    Ok(())
}

pub(super) fn provision(root: &Path, row: &Allocation, admission: bool) -> io::Result<Prompt> {
    let creating = admission && matches!(row.state.as_str(), "bound" | "reserved");
    let (_pins, path) = base(root, row, creating)?;
    let work = path.join("work");
    let owner = path.join(OWNER);
    // A crash before mkdir leaves only the reservation. On retry create
    // exclusively, or require the complete preexisting proof below.
    let fresh = if creating {
        match fs::create_dir(&path) {
            Ok(()) => true,
            Err(e) if row.state == "reserved" && e.kind() == ErrorKind::AlreadyExists => false,
            Err(e) => return Err(e),
        }
    } else {
        false
    };
    let folder = Entry::open(&path, FILE_READ_ATTRIBUTES | FILE_LIST_DIRECTORY)?.folder()?;
    if fresh {
        if fs::read_dir(&path)?.next().is_some() {
            return Err(Error::other(
                "Unexpected contents in new scratch allocation",
            ));
        }
        fs::create_dir(&work)?;
    }
    let payload = Entry::open(&work, FILE_READ_ATTRIBUTES | FILE_LIST_DIRECTORY)?.folder()?;
    let expected = marker(row, &folder.id, &payload.id);
    if fresh {
        if fs::read_dir(&work)?.next().is_some() {
            return Err(Error::other("Unexpected contents in new scratch workspace"));
        }
        let mut f = OpenOptions::new()
            .write(true)
            .create_new(true)
            .share_mode(0)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(&owner)?;
        f.write_all(&expected)?;
        f.sync_all()?;
    }
    let mut lease = Entry::open(&owner, FILE_GENERIC_READ)?;
    verify(&mut lease, &expected)?;
    if row.folder_id.as_ref().is_some_and(|id| id != &folder.id)
        || row.work_id.as_ref().is_some_and(|id| id != &payload.id)
    {
        return Err(Error::other("Replaced scratch directory"));
    }
    // Taken while `payload` still pins the checked directory. Others may
    // write to it, and none may delete or rename it.
    let held = OpenOptions::new()
        .access_mode(FILE_READ_ATTRIBUTES | FILE_LIST_DIRECTORY)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
        .custom_flags(FLAGS)
        .open(&work)?;
    Ok(Prompt {
        generation: row.generation.clone(),
        path: work,
        folder_id: folder.id,
        work_id: payload.id,
        _lease: lease.file,
        _work: held,
    })
}

/// Removes what is left of an allocation whose `work` directory is gone: its
/// own marker and the empty folder around it. A `work` that is there, a
/// marker or folder that is not the registered one and any other entry are
/// refused and stay.
pub(super) fn clear_lost(root: &Path, row: &Allocation) -> io::Result<()> {
    // A cleanup may have taken the directories above it as well.
    let (_pins, path) = base(root, row, true)?;
    let folder = match Entry::open(&path, FILE_READ_ATTRIBUTES | DELETE) {
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()),
        result => result?.folder()?,
    };
    if row.folder_id.as_ref() != Some(&folder.id) {
        return Err(Error::other("Scratch allocation identity changed"));
    }
    for file in fs::read_dir(&path)? {
        if file?.file_name().to_str() != Some(OWNER) {
            return Err(Error::other("Unregistered scratch sibling"));
        }
    }
    match Entry::open(&path.join(OWNER), FILE_GENERIC_READ | DELETE) {
        Err(e) if e.kind() == ErrorKind::NotFound => {}
        result => {
            let mut owner = result?;
            let id = row
                .work_id
                .as_deref()
                .ok_or_else(|| Error::other("Missing work identity"))?;
            verify(&mut owner, &marker(row, &folder.id, id))?;
            owner.remove()?;
        }
    }
    folder.remove()
}

#[derive(Default)]
pub(super) struct Removed {
    pub files: u64,
    pub bytes: u64,
}

// Verify the whole payload before unlinking anything. Keep the checked
// handles in postorder, so a protected entry vetoes its entire allocation.
fn collect(path: &Path, depth: usize, entries: &mut Vec<Entry>) -> io::Result<()> {
    if depth > 64 {
        return Err(Error::other("Scratch nesting limit exceeded"));
    }
    for child in fs::read_dir(path)? {
        if entries.len() >= 32768 {
            return Err(Error::other("Scratch handle budget exceeded"));
        }
        let child = child?;
        let name = child.file_name();
        let name = name
            .to_str()
            .ok_or_else(|| Error::other("Unknown scratch filename"))?;
        if name.ends_with([' ', '.'])
            || name.contains([':', '/', '\\'])
            || matches!(
                name.to_ascii_lowercase().as_str(),
                ".git"
                    | ".distill"
                    | "status.md"
                    | ".ssh"
                    | ".credentials.json"
                    | ".env"
                    | "credentials"
                    | "auth.json"
                    | "provider-accounts"
            )
        {
            return Err(Error::other("Protected or ambiguous scratch entry"));
        }
        let target = child.path();
        let entry = Entry::open(&target, FILE_READ_ATTRIBUTES | DELETE)?;
        if entry.directory {
            collect(&target, depth + 1, entries)?;
        }
        entries.push(entry);
    }
    Ok(())
}

pub(super) fn retire(root: &Path, row: &Allocation, removed: &mut Removed) -> io::Result<()> {
    let (_pins, path) = base(root, row, false)?;
    let access = FILE_READ_ATTRIBUTES | DELETE;
    let folder = match Entry::open(&path, access) {
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()),
        result => result?.folder()?,
    };
    if row.folder_id.as_ref() != Some(&folder.id) {
        return Err(Error::other("Scratch allocation identity changed"));
    }
    let work = path.join("work");
    let payload = match Entry::open(&work, access) {
        Err(e) if e.kind() == ErrorKind::NotFound => None,
        result => Some(result?.folder()?),
    };
    let mut owner = match Entry::open(&path.join(OWNER), FILE_GENERIC_READ | DELETE) {
        Err(e) if e.kind() == ErrorKind::NotFound && payload.is_none() => return folder.remove(),
        result => result?,
    };
    let id = row
        .work_id
        .as_deref()
        .ok_or_else(|| Error::other("Missing work identity"))?;
    verify(&mut owner, &marker(row, &folder.id, id))?;
    for file in fs::read_dir(&path)? {
        if !matches!(file?.file_name().to_str(), Some("work" | OWNER)) {
            return Err(Error::other("Unregistered scratch sibling"));
        }
    }
    if let Some(payload) = payload {
        if id != payload.id {
            return Err(Error::other("Scratch work identity changed"));
        }
        let mut entries = Vec::new();
        collect(&work, 0, &mut entries)?;
        for entry in entries {
            let regular_size = (!entry.directory).then_some(entry.size);
            entry.remove()?;
            if let Some(size) = regular_size {
                removed.files += 1;
                removed.bytes += size;
            }
        }
        payload.remove()?;
    }
    owner.remove()?;
    folder.remove()
}
