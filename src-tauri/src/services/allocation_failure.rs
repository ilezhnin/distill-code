//! Survives, or at least records, a failed memory request.
//!
//! When the allocator returns null, `handle_alloc_error` aborts. Windows then
//! reports `0xc0000409` (fail-fast, `FAST_FAIL_FATAL_APP_EXIT`) with nothing
//! but the address of the abort, and the one line Rust prints about the size
//! goes to a stderr the windowed app does not have. Two crashes of the
//! installed app on 2026-11-28 and 2026-11-29 were exactly that: the address
//! resolved to `std::alloc::rust_oom`, nothing said which request failed or
//! how large it was, and every chat the app ran ended with it. The machine was
//! running memory-heavy jobs both times, and its system-managed page file had
//! grown to 55 GB since boot.
//!
//! [`ReportingAllocator`] is the system allocator with two additions:
//!
//! - A request it cannot satisfy is tried again for up to [`RETRY_FOR`] before
//!   the failure goes back to the caller. When the commit charge reaches its
//!   limit, Windows grows a system-managed page file, but a request made
//!   while it grows fails; other processes also free memory when they fail.
//!   A short stall rides that out, which is what Firefox's allocator does on
//!   Windows for the same reason. A request that keeps failing still fails:
//!   a runaway allocation costs a few more seconds, never the outcome.
//! - The failure is appended to `logs/allocation-failures.log` in the Flock
//!   root: its size, the requesting thread's call stack as `module+offset`
//!   lines (the build's PDB resolves the app's own frames), and how it ended.
//!   The record is written without allocating and without taking a lock: the
//!   failed request may be one of many when the machine is out of memory, and
//!   it may have been made by the logger itself. A small size means the
//!   machine ran out; a huge one means a bug in the caller.
//!
//! A failure the caller handles (`try_reserve`, which `std::fs::read` uses)
//! goes through the same retry and record; the process keeps running then.

use std::alloc::{GlobalAlloc, Layout, System};
use std::path::Path;
use std::ptr::null_mut;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

/// The file under the log folder that receives the records.
pub(crate) const FILE_NAME: &str = "allocation-failures.log";

/// How long a failed request is tried again before it fails.
const RETRY_FOR: Duration = Duration::from_secs(5);
/// The first pause between tries; each later pause doubles, up to
/// [`LONGEST_PAUSE`].
const FIRST_PAUSE: Duration = Duration::from_millis(50);
const LONGEST_PAUSE: Duration = Duration::from_secs(1);

/// Failures one process records. Past that the machine is out of memory for
/// many threads at once or a caller keeps hitting a failure it handles; more
/// copies add nothing.
const MAX_RECORDS: usize = 8;

/// The file, as a NUL-terminated wide path, once the app knows its log folder.
static RECORD_FILE: OnceLock<Vec<u16>> = OnceLock::new();
static RECORDS_WRITTEN: AtomicUsize = AtomicUsize::new(0);

/// The system allocator, retrying and recording the requests it cannot
/// satisfy at once.
pub struct ReportingAllocator;

// SAFETY: every method forwards to `System` with the caller's arguments
// unchanged and returns its result. A retry repeats the same call: a failed
// `alloc` returned nothing, and a failed `realloc` left the block where it was.
unsafe impl GlobalAlloc for ReportingAllocator {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        // SAFETY: the caller's contract for `alloc` is passed on as is, for
        // the first call and every retry.
        let call = || unsafe { System.alloc(layout) };
        let block = call();
        if !block.is_null() {
            return block;
        }
        after_failure(Request::New, layout.size(), layout.align(), call)
    }

    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        // SAFETY: the caller's contract for `alloc_zeroed` is passed on as is,
        // for the first call and every retry.
        let call = || unsafe { System.alloc_zeroed(layout) };
        let block = call();
        if !block.is_null() {
            return block;
        }
        after_failure(Request::New, layout.size(), layout.align(), call)
    }

    unsafe fn dealloc(&self, block: *mut u8, layout: Layout) {
        // SAFETY: `block` came from `System` through this allocator.
        unsafe { System.dealloc(block, layout) }
    }

    unsafe fn realloc(&self, block: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        // SAFETY: `block` came from `System` through this allocator, and the
        // caller's contract for `realloc` is passed on as is. A failed call
        // leaves `block` allocated and unchanged, so a retry passes it again.
        let call = || unsafe { System.realloc(block, layout, new_size) };
        let grown = call();
        if !grown.is_null() {
            return grown;
        }
        let request = Request::Resize {
            from: layout.size(),
        };
        after_failure(request, new_size, layout.align(), call)
    }
}

/// Write records into `<log_dir>/allocation-failures.log` from now on. Called
/// once at start, as soon as the log folder is known.
pub(crate) fn record_into(log_dir: &Path) {
    RECORD_FILE.get_or_init(|| wide_path(&log_dir.join(FILE_NAME)));
}

#[derive(Clone, Copy)]
#[cfg_attr(not(windows), allow(dead_code))]
enum Request {
    New,
    Resize { from: usize },
}

#[cold]
#[inline(never)]
fn after_failure(
    request: Request,
    size: usize,
    align: usize,
    call: impl FnMut() -> *mut u8,
) -> *mut u8 {
    let file = RECORD_FILE
        .get()
        .filter(|_| RECORDS_WRITTEN.fetch_add(1, Ordering::Relaxed) < MAX_RECORDS);
    retry(
        file.map(Vec::as_slice),
        request,
        size,
        align,
        RETRY_FOR,
        call,
    )
}

/// Record the failure in `file`, try `call` again until it succeeds or
/// `retry_for` has passed, record how it ended, and return the last result.
/// Neither sleeping nor reading the clock allocates.
fn retry(
    file: Option<&[u16]>,
    request: Request,
    size: usize,
    align: usize,
    retry_for: Duration,
    mut call: impl FnMut() -> *mut u8,
) -> *mut u8 {
    if let Some(file) = file {
        record(file, request, size, align);
    }
    let started = Instant::now();
    let mut pause = FIRST_PAUSE;
    let mut block: *mut u8 = null_mut();
    while block.is_null() {
        let left = retry_for.saturating_sub(started.elapsed());
        if left.is_zero() {
            break;
        }
        std::thread::sleep(pause.min(left));
        block = call();
        pause = (pause * 2).min(LONGEST_PAUSE);
    }
    if let Some(file) = file {
        record_outcome(file, !block.is_null(), started.elapsed());
    }
    block
}

#[cfg(windows)]
fn wide_path(path: &Path) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    path.as_os_str().encode_wide().chain(Some(0)).collect()
}

#[cfg(not(windows))]
fn wide_path(_path: &Path) -> Vec<u16> {
    Vec::new()
}

#[cfg(not(windows))]
fn record(_file: &[u16], _request: Request, _size: usize, _align: usize) {}

#[cfg(not(windows))]
fn record_outcome(_file: &[u16], _served: bool, _after: Duration) {}

/// Write one record to `file` (a NUL-terminated wide path). Nothing in here
/// allocates.
#[cfg(windows)]
fn record(file: &[u16], request: Request, size: usize, align: usize) {
    let mut text = Record::new();
    windows::describe(&mut text, request, size, align);
    windows::append(file, text.finish());
}

/// Append how a recorded failure ended: served by a retry, or failed to the
/// caller (which aborts unless it handles the failure).
#[cfg(windows)]
fn record_outcome(file: &[u16], served: bool, after: Duration) {
    use std::fmt::Write;
    let mut text = Record::new();
    let thread = windows::current_thread();
    let after = after.as_millis();
    let _ = if served {
        writeln!(
            text,
            "  thread {thread}: served by a retry after {after} ms"
        )
    } else {
        writeln!(
            text,
            "  thread {thread}: still failing after {after} ms; failed to the caller"
        )
    };
    windows::append(file, text.finish());
}

/// Bytes of one record: the header line and up to [`windows::MAX_FRAMES`]
/// frame lines of a module file name and an offset each.
#[cfg(windows)]
const RECORD_BYTES: usize = 8 * 1024;

/// A record built on the stack. Text past its end is cut off; the last byte
/// is kept for the line break [`Record::finish`] may have to add.
#[cfg(windows)]
struct Record {
    bytes: [u8; RECORD_BYTES],
    len: usize,
}

#[cfg(windows)]
impl Record {
    fn new() -> Self {
        Self {
            bytes: [0; RECORD_BYTES],
            len: 0,
        }
    }

    /// The text, ending in a line break even when it was cut off.
    fn finish(&mut self) -> &[u8] {
        if self.len > 0 && self.bytes[self.len - 1] != b'\n' {
            self.bytes[self.len] = b'\n';
            self.len += 1;
        }
        &self.bytes[..self.len]
    }
}

#[cfg(windows)]
impl std::fmt::Write for Record {
    fn write_str(&mut self, text: &str) -> std::fmt::Result {
        let room = RECORD_BYTES - 1 - self.len;
        let mut take = text.len().min(room);
        while !text.is_char_boundary(take) {
            take -= 1;
        }
        self.bytes[self.len..self.len + take].copy_from_slice(&text.as_bytes()[..take]);
        self.len += take;
        if take == text.len() {
            Ok(())
        } else {
            Err(std::fmt::Error)
        }
    }
}

#[cfg(windows)]
mod windows {
    use std::ffi::c_void;
    use std::fmt::Write;
    use std::ptr::{null, null_mut};

    use windows_sys::Win32::Foundation::{HMODULE, INVALID_HANDLE_VALUE, MAX_PATH, SYSTEMTIME};
    use windows_sys::Win32::Storage::FileSystem::{
        CreateFileW, FILE_APPEND_DATA, FILE_ATTRIBUTE_NORMAL, FILE_SHARE_READ, FILE_SHARE_WRITE,
        OPEN_ALWAYS,
    };
    use windows_sys::Win32::System::Diagnostics::Debug::RtlCaptureStackBackTrace;
    use windows_sys::Win32::System::LibraryLoader::{
        GetModuleFileNameW, GetModuleHandleExW, GetModuleHandleW,
        GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS, GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
    };
    use windows_sys::Win32::System::SystemInformation::GetSystemTime;
    use windows_sys::Win32::System::Threading::GetCurrentThreadId;

    use super::{Record, Request};

    /// Frames of the failing thread's stack kept in a record. The allocator
    /// and `std::alloc` take the first few; the caller is right behind them.
    pub(super) const MAX_FRAMES: usize = 48;

    pub(super) fn describe(text: &mut Record, request: Request, size: usize, align: usize) {
        // A record cut off by a full buffer is still worth writing, so the
        // `fmt::Error` a full buffer returns is dropped on every line.
        let mut now = SYSTEMTIME {
            wYear: 0,
            wMonth: 0,
            wDayOfWeek: 0,
            wDay: 0,
            wHour: 0,
            wMinute: 0,
            wSecond: 0,
            wMilliseconds: 0,
        };
        // SAFETY: `now` is a valid SYSTEMTIME for the call to fill.
        unsafe { GetSystemTime(&mut now) };
        let _ = write!(
            text,
            "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z ",
            now.wYear, now.wMonth, now.wDay, now.wHour, now.wMinute, now.wSecond, now.wMilliseconds
        );
        let _ = match request {
            Request::New => write!(text, "allocation of {size} bytes (align {align}) failed"),
            Request::Resize { from } => write!(
                text,
                "resizing an allocation from {from} to {size} bytes (align {align}) failed"
            ),
        };
        let thread = current_thread();
        // SAFETY: a null name asks for the executable's own module.
        let exe = unsafe { GetModuleHandleW(null()) };
        let _ = write!(text, " on thread {thread}");
        if let Some(stamp) = image_timestamp(exe) {
            // The PE timestamp names the build, and so the PDB that resolves
            // its frames.
            let _ = write!(text, " in build {stamp:08x}");
        }
        let _ = writeln!(text);

        let mut frames = [null_mut::<c_void>(); MAX_FRAMES];
        // SAFETY: `frames` holds MAX_FRAMES pointers, the count asked for, and
        // the hash output is optional.
        let captured = unsafe {
            RtlCaptureStackBackTrace(0, MAX_FRAMES as u32, frames.as_mut_ptr(), null_mut())
        };
        for frame in &frames[..usize::from(captured).min(MAX_FRAMES)] {
            describe_frame(text, *frame);
        }
    }

    pub(super) fn current_thread() -> u32 {
        // SAFETY: takes no arguments and only reads the calling thread's id.
        unsafe { GetCurrentThreadId() }
    }

    fn describe_frame(text: &mut Record, frame: *mut c_void) {
        let mut module: HMODULE = null_mut();
        // SAFETY: with FROM_ADDRESS the name argument is an address inside a
        // module, which `frame`, a return address, is; UNCHANGED_REFCOUNT
        // leaves the module's load count alone.
        let found = unsafe {
            GetModuleHandleExW(
                GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS
                    | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                frame as *const u16,
                &mut module,
            )
        } != 0;
        if !found {
            let _ = writeln!(text, "  {frame:p}");
            return;
        }
        let mut name = [0u16; MAX_PATH as usize];
        // SAFETY: `name` holds MAX_PATH wide characters, the size passed.
        let len = unsafe { GetModuleFileNameW(module, name.as_mut_ptr(), MAX_PATH) } as usize;
        let path = &name[..len.min(name.len())];
        let file_name_start = path
            .iter()
            .rposition(|unit| *unit == u16::from(b'\\') || *unit == u16::from(b'/'))
            .map_or(0, |separator| separator + 1);
        let _ = text.write_str("  ");
        for character in char::decode_utf16(path[file_name_start..].iter().copied()) {
            let _ = text.write_char(character.unwrap_or(char::REPLACEMENT_CHARACTER));
        }
        let _ = writeln!(text, "+{:#x}", frame as usize - module as usize);
    }

    /// The `TimeDateStamp` of a loaded image's PE header.
    fn image_timestamp(module: HMODULE) -> Option<u32> {
        if module.is_null() {
            return None;
        }
        let base = module as *const u8;
        // SAFETY: a module handle is the base of a mapped PE image: its DOS
        // header holds the offset of the PE header at 0x3c, and the
        // timestamp sits 8 bytes into the PE header.
        unsafe {
            let pe_header = base.add(0x3c).cast::<u32>().read_unaligned() as usize;
            Some(base.add(pe_header + 8).cast::<u32>().read_unaligned())
        }
    }

    /// Append `bytes` to the file. A failure to open or write it cannot be
    /// reported anywhere: this runs while memory is failing, often in the
    /// moment before the process ends. The file is opened by its wide path
    /// directly because `OpenOptions::open` allocates to convert the path;
    /// writing through `File` does not.
    pub(super) fn append(file: &[u16], bytes: &[u8]) {
        use std::io::Write;
        use std::os::windows::io::FromRawHandle;

        // SAFETY: `file` is a NUL-terminated wide path; the security
        // attributes and template handle are optional.
        let handle = unsafe {
            CreateFileW(
                file.as_ptr(),
                FILE_APPEND_DATA,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                null(),
                OPEN_ALWAYS,
                FILE_ATTRIBUTE_NORMAL,
                null_mut(),
            )
        };
        if handle == INVALID_HANDLE_VALUE {
            return;
        }
        // SAFETY: `handle` was just opened here and is owned by nothing else;
        // the `File` closes it when dropped.
        let mut opened = unsafe { std::fs::File::from_raw_handle(handle) };
        let _ = opened.write_all(bytes);
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn a_failed_request_is_recorded_with_its_size_and_the_calling_stack() {
        let dir = tempfile::tempdir().unwrap();
        let file = wide_path(&dir.path().join(FILE_NAME));

        record(&file, Request::New, 123_456_789, 8);
        record(&file, Request::Resize { from: 64 }, 128, 16);

        let text = std::fs::read_to_string(dir.path().join(FILE_NAME)).unwrap();
        let mut records = text.split("Z ").skip(1);
        let first = records.next().unwrap();
        assert!(
            first.starts_with("allocation of 123456789 bytes (align 8) failed on thread "),
            "{first}"
        );
        assert!(first.contains(" in build "), "{first}");
        let test_binary = std::env::current_exe().unwrap();
        let test_binary = test_binary.file_name().unwrap().to_string_lossy();
        assert!(
            first
                .lines()
                .skip(1)
                .any(|frame| frame.starts_with(&format!("  {test_binary}+0x"))),
            "{first}"
        );
        let second = records.next().unwrap();
        assert!(
            second.starts_with("resizing an allocation from 64 to 128 bytes (align 16) failed"),
            "{second}"
        );
        assert!(text.ends_with('\n'));
    }

    #[test]
    fn a_request_a_retry_serves_is_returned_and_recorded_as_served() {
        let dir = tempfile::tempdir().unwrap();
        let file = wide_path(&dir.path().join(FILE_NAME));
        let served = std::ptr::NonNull::<u8>::dangling().as_ptr();
        let mut calls = 0;

        let block = retry(
            Some(&file),
            Request::New,
            4096,
            8,
            Duration::from_secs(5),
            || {
                calls += 1;
                if calls < 3 {
                    null_mut()
                } else {
                    served
                }
            },
        );

        assert_eq!(block, served);
        assert_eq!(calls, 3);
        let text = std::fs::read_to_string(dir.path().join(FILE_NAME)).unwrap();
        assert!(
            text.contains("allocation of 4096 bytes (align 8) failed"),
            "{text}"
        );
        assert!(text.contains(": served by a retry after "), "{text}");
    }

    #[test]
    fn a_request_that_keeps_failing_fails_once_the_retry_window_has_passed() {
        let dir = tempfile::tempdir().unwrap();
        let file = wide_path(&dir.path().join(FILE_NAME));
        let window = Duration::from_millis(300);
        let started = Instant::now();

        let block = retry(Some(&file), Request::New, 1 << 46, 8, window, null_mut);

        assert!(block.is_null());
        let took = started.elapsed();
        assert!(took >= window && took < window * 4, "{took:?}");
        let text = std::fs::read_to_string(dir.path().join(FILE_NAME)).unwrap();
        assert!(text.contains(": still failing after "), "{text}");
    }

    #[test]
    fn a_failure_with_no_record_file_is_still_retried() {
        let mut calls = 0;
        let block = retry(
            None,
            Request::New,
            64,
            8,
            Duration::from_millis(200),
            || {
                calls += 1;
                null_mut()
            },
        );
        assert!(block.is_null());
        assert!(calls >= 2, "{calls}");
    }

    #[test]
    fn a_record_cut_off_by_a_full_buffer_still_ends_its_line() {
        use std::fmt::Write;
        let mut text = Record::new();
        let long = "é".repeat(RECORD_BYTES);
        assert!(text.write_str(&long).is_err());
        let bytes = text.finish();
        // The last two-byte character that would not fit is left out whole.
        assert_eq!(bytes.len(), RECORD_BYTES - 1);
        assert_eq!(bytes.last(), Some(&b'\n'));
        let cut = std::str::from_utf8(&bytes[..bytes.len() - 1]).unwrap();
        assert!(cut.chars().all(|character| character == 'é'));
    }
}
