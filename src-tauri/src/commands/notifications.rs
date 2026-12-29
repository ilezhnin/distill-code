//! The OS notification for a chat that finished while the window was not in
//! front, and what a click on it does.
//!
//! On Windows the toast is raised with `tauri-winrt-notification` directly
//! rather than through the notification plugin. The plugin's desktop `show`
//! drops the toast's activation handle, so a click could never reach the
//! app, and its `register_listener` command exists only on mobile, so the
//! renderer's `onAction` cannot subscribe to clicks either. Owning the toast
//! here gives the click a handler: it opens the chat the toast is about the
//! way a `flock://session/<id>` link does, then brings the window forward.
//!
//! A completion cue is played here too, beside a silent toast. A toast's own
//! `<audio>` cannot carry it: Windows accepts custom audio only as a package
//! resource (`ms-appx:`, `ms-resource:`), an NSIS or MSI install has no package
//! identity, and file paths are unsupported. Playing it ourselves makes us
//! responsible for the quiet a toast's sound would have kept, so the cue
//! sounds only when Windows would let this app's notification sound; see
//! [`cue::SoundPolicy`].

use tauri::{AppHandle, Runtime};

use crate::deep_links;
use crate::services::plugin_host::decoration::Key;

/// The title every completion toast carries.
const TOAST_TITLE: &str = "Levocat Flock";

/// Raises the toast, then plays the cue if there is one.
///
/// An `Err` means the toast itself failed. The returned string is the reason a
/// cue that Windows permitted did not play; the toast is up in that case.
#[tauri::command]
pub async fn show_completion_notification(
    app: AppHandle,
    webview: tauri::Webview,
    session_id: String,
    body: String,
    sound: Option<String>,
    decoration_cue: Option<serde_json::Value>,
) -> Result<Option<String>, String> {
    if webview.label() != "main" || webview.window().label() != "main" {
        return Err("Only the main window may show completion notifications.".into());
    }
    let click = ToastClick::for_session(&session_id);
    let Some(value) = decoration_cue else {
        show_toast(app, click, body, sound)?;
        return Ok(None);
    };
    // Even a malformed, revoked or conflicting cue gets one silent toast.
    show_toast(app.clone(), click, body, None)?;
    let played = tauri::async_runtime::spawn_blocking(move || {
        let request = decoration_request(value, sound.is_some())?;
        play_decoration(&app, request)
    })
    .await
    .map_err(|_| "The completion audio task failed.".to_owned())
    .and_then(|result| result);
    Ok(played.err().inspect(|error| {
        log::warn!("The completion cue did not play: {error}");
    }))
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct DecorationCue {
    key: Key,
    id: String,
}

fn decoration_request(value: serde_json::Value, ordinary: bool) -> Result<DecorationCue, String> {
    const INVALID: &str = "Invalid completion cue request.";
    if ordinary || !value.is_object() || !value["key"].is_object() {
        return Err(INVALID.into());
    }
    serde_json::from_value(value).map_err(|_| INVALID.into())
}

#[cfg(windows)]
fn play_decoration(app: &AppHandle, request: DecorationCue) -> Result<(), String> {
    use super::plugins::PluginHost;
    use tauri::Manager;

    let host = app
        .try_state::<PluginHost>()
        .ok_or("Completion audio unavailable.")?;
    let (wav, volume) = host
        .decoration_cue(&request.key, &request.id)
        .map_err(|_| "Completion cue unavailable.")?;
    cue::play_if_allowed(
        CompletionCue {
            wav,
            volume: volume as f32,
        },
        || {
            current_toast_app_id(app)
                .and_then(|id| cue::SoundPolicy::read(&id))
                .map_err(|_| "Cannot verify notification sound policy.".to_owned())
        },
        |prepared| {
            cue::play_owned(prepared, || {
                host.decoration_volume(&request.key, &request.id).ok() == Some(volume)
            })
        },
    )
}

#[cfg(not(windows))]
fn play_decoration(_app: &AppHandle, _request: DecorationCue) -> Result<(), String> {
    Err("Desktop completion cues require Windows.".into())
}

#[cfg(windows)]
struct CompletionCue {
    /// The bytes of a PCM WAV file.
    wav: Vec<u8>,
    /// Linear gain between 0 and 1, as an HTML media element applies it.
    volume: f32,
}

/// What a click on a completion toast does.
#[derive(Debug, Clone, PartialEq, Eq)]
enum ToastClick {
    /// Open the chat the toast is about, then bring the window forward.
    OpenSession(String),
    /// Bring the window forward only: the toast named no chat.
    FocusWindow,
}

impl ToastClick {
    fn for_session(session_id: &str) -> Self {
        let session_id = session_id.trim();
        if session_id.is_empty() {
            Self::FocusWindow
        } else {
            Self::OpenSession(session_id.to_owned())
        }
    }

    /// Runs on the thread Windows delivers the activation on; every call
    /// below hands its work to the event loop or the async runtime.
    fn run<R: Runtime>(&self, app: &AppHandle<R>) {
        if let Self::OpenSession(session_id) = self {
            log::info!("Completion toast clicked; opening session {session_id}");
            deep_links::open_session(app.clone(), session_id.clone());
        }
        deep_links::focus_main_window(app, true);
    }
}

#[cfg(windows)]
fn show_toast(
    app: AppHandle,
    click: ToastClick,
    body: String,
    sound: Option<String>,
) -> Result<(), String> {
    use std::str::FromStr;
    use tauri_winrt_notification::{Duration, Sound, Toast};

    let app_id = current_toast_app_id(&app)?;
    // Windows toasts play only the system notification sounds; a bundled
    // sound file is not one of them, so that choice leaves the toast silent,
    // as it did through the plugin.
    let sound = sound.as_deref().and_then(|name| Sound::from_str(name).ok());
    Toast::new(&app_id)
        .title(TOAST_TITLE)
        .text1(&body)
        .duration(Duration::Short)
        .sound(sound)
        .on_activated(move |_arguments| {
            click.run(&app);
            Ok(())
        })
        .show()
        .map_err(|error| error.to_string())
}

#[cfg(windows)]
fn current_toast_app_id(app: &AppHandle) -> Result<String, String> {
    let exe = tauri::utils::platform::current_exe().map_err(|error| error.to_string())?;
    let exe_dir = exe
        .parent()
        .ok_or_else(|| "the executable has no parent directory".to_owned())?;
    Ok(toast_app_id(&app.config().identifier, exe_dir))
}

/// The AppUserModelID the toast is raised under.
///
/// Windows shows a toast only under an id it has a shortcut for. The
/// installed app's identifier is registered by its Start menu shortcut; a
/// binary run from cargo's target directory has no shortcut and borrows
/// PowerShell's id instead, the rule the notification plugin applies, so a
/// dev build keeps showing toasts. The click handler lives on the toast
/// object in this process, not on the id.
#[cfg(windows)]
fn toast_app_id(identifier: &str, exe_dir: &std::path::Path) -> String {
    use std::ffi::OsStr;
    use tauri_winrt_notification::Toast;

    let profile = exe_dir.file_name().and_then(OsStr::to_str);
    let in_cargo_target = matches!(profile, Some("debug" | "release"))
        && exe_dir.parent().and_then(std::path::Path::file_name) == Some(OsStr::new("target"));
    if in_cargo_target {
        Toast::POWERSHELL_APP_ID.to_owned()
    } else {
        identifier.to_owned()
    }
}

/// Off Windows the plugin raises the toast; its desktop toast has no click
/// handler, so a click does whatever the OS does on its own.
#[cfg(not(windows))]
fn show_toast(
    app: AppHandle,
    _click: ToastClick,
    body: String,
    sound: Option<String>,
) -> Result<(), String> {
    use tauri_plugin_notification::NotificationExt;

    let mut builder = app.notification().builder().title(TOAST_TITLE).body(body);
    if let Some(sound) = sound {
        builder = builder.sound(sound);
    }
    builder.show().map_err(|error| error.to_string())
}

/// Playing a completion cue under the rules a toast's own sound follows.
#[cfg(windows)]
mod cue {
    use std::sync::{Arc, Mutex};
    use windows::core::HSTRING;
    use windows::UI::Notifications::{
        NotificationSetting, ToastNotificationManager, ToastNotificationMode,
    };
    use windows_sys::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS};
    use windows_sys::Win32::Media::Audio::{
        PlaySoundW, SND_ASYNC, SND_MEMORY, SND_NODEFAULT, SND_NOSTOP, SND_SYSTEM,
    };
    use windows_sys::Win32::System::Registry::{
        RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RRF_RT_REG_SZ,
    };
    use windows_sys::Win32::UI::Shell::{
        SHQueryUserNotificationState, QUERY_USER_NOTIFICATION_STATE, QUNS_ACCEPTS_NOTIFICATIONS,
    };

    use super::CompletionCue;

    /// Where Windows Settings keeps its per-user notification switches.
    const SETTINGS_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Notifications\Settings";

    /// What Windows says about this app's notifications at one moment.
    #[derive(Debug, Clone, Copy)]
    pub(super) struct SoundPolicy {
        /// Whether the user or an administrator turned the app's toasts off.
        pub setting: NotificationSetting,
        /// Do Not Disturb, set by hand or by one of its automatic rules.
        pub mode: ToastNotificationMode,
        /// Full-screen apps, presentations, a locked or absent session.
        pub presence: QUERY_USER_NOTIFICATION_STATE,
        /// "Allow notifications to play sounds", for every app.
        pub sounds_on: bool,
        /// "Play a sound when a notification arrives", for this app.
        pub app_sound_on: bool,
    }

    impl SoundPolicy {
        /// Reads the policy after the toast is up: Windows knows no setting
        /// for an app that has never raised one. A question it cannot answer
        /// is an error, not permission to play.
        pub fn read(app_id: &str) -> Result<Self, String> {
            let describe = |error: windows::core::Error| error.to_string();
            let setting =
                ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(app_id))
                    .and_then(|notifier| notifier.Setting())
                    .map_err(describe)?;
            let mode = ToastNotificationManager::GetDefault()
                .and_then(|manager| manager.NotificationMode())
                .map_err(describe)?;
            let mut presence = 0;
            // SAFETY: `presence` is a valid out pointer for the call.
            let status = unsafe { SHQueryUserNotificationState(&mut presence) };
            if status < 0 {
                return Err(format!(
                    "Windows did not report the notification state: {status:#010x}"
                ));
            }
            Ok(Self {
                setting,
                mode,
                presence,
                sounds_on: sounds_on()?,
                app_sound_on: app_sound_on(app_id)?,
            })
        }

        pub fn allows_sound(&self) -> bool {
            self.setting == NotificationSetting::Enabled
                && self.mode == ToastNotificationMode::Unrestricted
                && self.presence == QUNS_ACCEPTS_NOTIFICATIONS
                && self.sounds_on
                && self.app_sound_on
        }
    }

    /// Windows has no API for its two sound switches, only for the ones that
    /// hide toasts. These are the values its Settings app writes; a value that
    /// is absent leaves the sound on.
    fn sounds_on() -> Result<bool, String> {
        let mut value = 0u32;
        let found = read_setting(
            SETTINGS_KEY,
            "NOC_GLOBAL_SETTING_ALLOW_NOTIFICATION_SOUND",
            RRF_RT_REG_DWORD,
            (&raw mut value).cast(),
            size_of::<u32>(),
        )?;
        Ok(!found || value != 0)
    }

    /// See [`sounds_on`]. Turning an app's sound off empties its `SoundFile`.
    pub(super) fn app_sound_on(app_id: &str) -> Result<bool, String> {
        let mut value = [0u16; 1024];
        let found = read_setting(
            &format!(r"{SETTINGS_KEY}\{app_id}"),
            "SoundFile",
            RRF_RT_REG_SZ,
            value.as_mut_ptr().cast(),
            size_of_val(&value),
        )?;
        Ok(!found || value[0] != 0)
    }

    /// Reads one value into `data`; false when the user never set it.
    fn read_setting(
        key: &str,
        name: &str,
        kind: u32,
        data: *mut core::ffi::c_void,
        size: usize,
    ) -> Result<bool, String> {
        let (key, wide_name) = (HSTRING::from(key), HSTRING::from(name));
        let mut size = size as u32;
        // SAFETY: both strings are NUL-terminated and outlive the call, and
        // `data` points at `size` writable bytes owned by the caller.
        let status = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                key.as_ptr(),
                wide_name.as_ptr(),
                kind,
                std::ptr::null_mut(),
                data,
                &mut size,
            )
        };
        match status {
            ERROR_SUCCESS => Ok(true),
            ERROR_FILE_NOT_FOUND => Ok(false),
            status => Err(format!("cannot read the {name} setting: error {status}")),
        }
    }

    /// Plays the cue once when the policy allows it. Quiet is not a failure.
    pub(super) fn play_if_allowed(
        cue: CompletionCue,
        read_policy: impl FnOnce() -> Result<SoundPolicy, String>,
        play: impl FnOnce(Vec<u8>) -> Result<(), String>,
    ) -> Result<(), String> {
        let CompletionCue { wav, volume } = cue;
        if volume == 0.0 {
            return Ok(());
        }
        let policy = read_policy()?;
        if !policy.allows_sound() {
            log::info!("Windows keeps notifications quiet; no completion cue: {policy:?}");
            return Ok(());
        }
        play(prepare(&wav, volume)?)
    }

    // PlaySound has one process-wide slot. Keep the async buffer alive even
    // if cancellation fails. A superseded worker must never stop its successor.
    static OWNED: Mutex<Option<Arc<Vec<u8>>>> = Mutex::new(None);

    pub(super) fn play_owned(wav: Vec<u8>, authorized: impl Fn() -> bool) -> Result<(), String> {
        use std::time::{Duration, Instant};

        // Verified 48 kHz stereo PCM16 including prepare's lead-in.
        let duration = Duration::from_secs_f64((wav.len() - 44) as f64 / 192_000.0);
        let buffer = Arc::new(wav);
        let lock = || OWNED.lock().map_err(|_| "Completion audio unavailable.");
        {
            let mut slot = lock()?;
            let flags = SND_MEMORY
                | SND_ASYNC
                | SND_NODEFAULT
                | SND_SYSTEM
                | if slot.is_none() { SND_NOSTOP } else { 0 };
            if !authorized() {
                return Err("Completion cue authorization changed.".into());
            }
            // SAFETY: WinMM reads the immutable WAV until stopped or replaced.
            // Only a successful call transfers ownership to the static slot.
            if unsafe { PlaySoundW(buffer.as_ptr().cast(), std::ptr::null_mut(), flags) } == 0 {
                return Err("Windows could not play the completion cue.".into());
            }
            *slot = Some(buffer.clone());
        }
        let deadline = Instant::now() + duration + Duration::from_millis(100);
        loop {
            std::thread::sleep(Duration::from_millis(20));
            let mut slot = lock()?;
            if !slot
                .as_ref()
                .is_some_and(|current| Arc::ptr_eq(current, &buffer))
            {
                return Ok(());
            }
            if Instant::now() < deadline && authorized() {
                continue;
            }
            // SAFETY: the null call stops this process's async PlaySound.
            // The lock and pointer comparison exclude every other player here.
            if unsafe { PlaySoundW(std::ptr::null(), std::ptr::null_mut(), 0) } == 0 {
                return Err("Windows could not stop the completion cue.".into());
            }
            *slot = None;
            return Ok(());
        }
    }

    /// The WAV to play: the cue at `volume`, after a tenth of a second of
    /// silence.
    ///
    /// Neither a toast nor `PlaySoundW` takes a volume, so the samples carry
    /// it. The silence is there because Windows sometimes drops about 30 ms
    /// right after a stream starts, which would otherwise cut the cue's attack.
    pub(super) fn prepare(wav: &[u8], volume: f32) -> Result<Vec<u8>, String> {
        if !(volume > 0.0 && volume <= 1.0) {
            return Err(format!("the cue volume {volume} is outside 0 to 1"));
        }
        let (format, samples) = pcm_samples(wav)?;
        let bytes_per_second = u32::from_le_bytes([format[8], format[9], format[10], format[11]]);
        let frame = usize::from(u16::from_le_bytes([format[12], format[13]])).max(1);
        let lead_in = (bytes_per_second as usize / 10).next_multiple_of(frame);
        let data_size = lead_in + samples.len();

        let mut out = Vec::with_capacity(44 + data_size);
        out.extend_from_slice(b"RIFF");
        out.extend_from_slice(&(36 + data_size as u32).to_le_bytes());
        out.extend_from_slice(b"WAVEfmt ");
        out.extend_from_slice(&16u32.to_le_bytes());
        out.extend_from_slice(format);
        out.extend_from_slice(b"data");
        out.extend_from_slice(&(data_size as u32).to_le_bytes());
        out.resize(44 + lead_in, 0);
        match u16::from_le_bytes([format[14], format[15]]) {
            16 => {
                for sample in samples.chunks_exact(2) {
                    let value = f32::from(i16::from_le_bytes([sample[0], sample[1]]));
                    out.extend_from_slice(&((value * volume).round() as i16).to_le_bytes());
                }
            }
            24 => {
                for sample in samples.chunks_exact(3) {
                    // The sample fills the top three bytes, which carries its sign.
                    let value = i32::from_le_bytes([0, sample[0], sample[1], sample[2]]) >> 8;
                    let scaled = (f64::from(value) * f64::from(volume)).round() as i32;
                    out.extend_from_slice(&scaled.to_le_bytes()[..3]);
                }
            }
            bits => return Err(format!("the cue has unsupported {bits}-bit samples")),
        }
        Ok(out)
    }

    /// The 16 format bytes and the sample bytes of a PCM WAV.
    fn pcm_samples(wav: &[u8]) -> Result<(&[u8], &[u8]), String> {
        const PCM: [u8; 2] = 1u16.to_le_bytes();

        if wav.len() < 12 || &wav[..4] != b"RIFF" || &wav[8..12] != b"WAVE" {
            return Err("the cue is not a WAV file".to_owned());
        }
        let mut format = None;
        let mut chunks = &wav[12..];
        while chunks.len() >= 8 {
            let (header, rest) = chunks.split_at(8);
            let size = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
            if size > rest.len() {
                return Err("the cue is cut short".to_owned());
            }
            match &header[..4] {
                b"fmt " if size >= 16 && rest[..2] == PCM => format = Some(&rest[..16]),
                b"data" => {
                    let format = format.ok_or("the cue is not PCM audio")?;
                    return Ok((format, &rest[..size]));
                }
                _ => {}
            }
            // Chunks are padded to an even length.
            chunks = &rest[(size + size % 2).min(rest.len())..];
        }
        Err("the cue has no samples".to_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_decoration_accepts_only_the_key_and_cue_id_and_replaces_other_sound() {
        let request = serde_json::json!({
            "key": { "pluginId": "paper-demo", "contributionId": "paper",
                     "activationId": "17", "revision": "31" },
            "id": "first",
        });
        let cue = decoration_request(request.clone(), false).unwrap();
        assert_eq!(cue.id, "first");
        assert_eq!(cue.key.revision, "31");
        assert!(decoration_request(request.clone(), true).is_err());
        for extra in ["wav", "volume", "path"] {
            let mut invalid = request.clone();
            invalid[extra] = serde_json::json!("private");
            assert!(decoration_request(invalid, false).is_err());
        }
        for bad_key in [
            serde_json::json!(["paper-demo", "paper", "17", "31"]),
            serde_json::json!({"pluginId":"paper-demo","contributionId":"paper",
                               "activationId":"17","revision":31}),
        ] {
            let mut invalid = request.clone();
            invalid["key"] = bad_key;
            assert!(decoration_request(invalid, false).is_err());
        }
    }

    #[test]
    fn a_click_opens_the_chat_the_toast_names() {
        assert_eq!(
            ToastClick::for_session("session-1"),
            ToastClick::OpenSession("session-1".to_owned())
        );
        assert_eq!(
            ToastClick::for_session("  session-1\n"),
            ToastClick::OpenSession("session-1".to_owned())
        );
    }

    #[test]
    fn a_click_on_a_toast_naming_no_chat_only_brings_the_window_forward() {
        for session_id in ["", "   "] {
            assert_eq!(
                ToastClick::for_session(session_id),
                ToastClick::FocusWindow,
                "{session_id:?}"
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn an_installed_build_raises_the_toast_under_its_own_identifier() {
        use std::path::Path;

        for exe_dir in [
            r"C:\Program Files\Levocat Flock",
            r"C:\Users\someone\AppData\Local\Programs\Levocat Flock",
            r"E:\tools\release",
            r"E:\target\nightly\debug",
        ] {
            assert_eq!(
                toast_app_id("com.levocat.flock", Path::new(exe_dir)),
                "com.levocat.flock",
                "{exe_dir}"
            );
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_cargo_build_borrows_the_powershell_identifier() {
        use std::path::Path;
        use tauri_winrt_notification::Toast;

        for exe_dir in [
            r"E:\repo\src-tauri\target\debug",
            r"E:\repo\src-tauri\target\release",
        ] {
            assert_eq!(
                toast_app_id("com.levocat.flock.dev", Path::new(exe_dir)),
                Toast::POWERSHELL_APP_ID,
                "{exe_dir}"
            );
        }
    }

    #[cfg(windows)]
    mod cue {
        use windows::UI::Notifications::{NotificationSetting, ToastNotificationMode};
        use windows_sys::Win32::UI::Shell::{
            QUNS_ACCEPTS_NOTIFICATIONS, QUNS_BUSY, QUNS_NOT_PRESENT, QUNS_PRESENTATION_MODE,
            QUNS_QUIET_TIME, QUNS_RUNNING_D3D_FULL_SCREEN,
        };

        use super::super::cue::{play_if_allowed, play_owned, prepare, SoundPolicy};
        use super::super::CompletionCue;

        const HEADER: usize = 44;
        const BYTES_PER_SECOND: usize = 48_000 * 4;
        const ALLOWED: SoundPolicy = SoundPolicy {
            setting: NotificationSetting::Enabled,
            mode: ToastNotificationMode::Unrestricted,
            presence: QUNS_ACCEPTS_NOTIFICATIONS,
            sounds_on: true,
            app_sound_on: true,
        };

        fn stereo_pcm(samples: &[i16]) -> Vec<u8> {
            assert_eq!(samples.len() % 2, 0);
            let size = samples.len() as u32 * 2;
            let mut wav = b"RIFF".to_vec();
            wav.extend_from_slice(&(36 + size).to_le_bytes());
            wav.extend_from_slice(b"WAVEfmt \x10\0\0\0\x01\0\x02\0");
            wav.extend_from_slice(&48_000u32.to_le_bytes());
            wav.extend_from_slice(&(BYTES_PER_SECOND as u32).to_le_bytes());
            wav.extend_from_slice(b"\x04\0\x10\0data");
            wav.extend_from_slice(&size.to_le_bytes());
            for sample in samples {
                wav.extend_from_slice(&sample.to_le_bytes());
            }
            wav
        }

        fn test_cue(volume: f32) -> CompletionCue {
            CompletionCue {
                wav: stereo_pcm(&[i16::MIN, i16::MAX, -3, 3, -1, 0, 1, 2]),
                volume,
            }
        }

        /// The samples of a prepared WAV after its tenth of a second of silence.
        fn after_lead_in(prepared: &[u8], bytes_per_second: usize) -> &[u8] {
            let samples = &prepared[HEADER..];
            let size = u32::from_le_bytes(prepared[40..44].try_into().unwrap());
            assert_eq!(size as usize, samples.len());
            let riff_size = u32::from_le_bytes(prepared[4..8].try_into().unwrap());
            assert_eq!(riff_size as usize, prepared.len() - 8);
            let (silence, cue) = samples.split_at(bytes_per_second / 10);
            assert!(silence.iter().all(|byte| *byte == 0));
            cue
        }

        fn samples_16(samples: &[u8]) -> Vec<i32> {
            samples
                .chunks_exact(2)
                .map(|sample| i16::from_le_bytes([sample[0], sample[1]]).into())
                .collect()
        }

        fn samples_24(samples: &[u8]) -> Vec<i32> {
            samples
                .chunks_exact(3)
                .map(|sample| i32::from_le_bytes([0, sample[0], sample[1], sample[2]]) >> 8)
                .collect()
        }

        /// Half a sample, rounded away from zero as `prepare` rounds it.
        fn half(sample: i32) -> i32 {
            (sample + sample.signum()) / 2
        }

        #[test]
        fn stereo_pcm_keeps_its_format_and_scales_after_100_ms_of_silence() {
            let wav = test_cue(1.0).wav;
            let source = &wav[HEADER..];
            for volume in [0.5, 1.0] {
                let prepared = prepare(&wav, volume).unwrap();
                assert_eq!(&prepared[12..36], &wav[12..36]);
                let output = after_lead_in(&prepared, BYTES_PER_SECOND);
                if volume == 1.0 {
                    assert_eq!(output, source);
                } else {
                    assert_eq!(
                        samples_16(output),
                        samples_16(source).into_iter().map(half).collect::<Vec<_>>()
                    );
                }
            }
        }

        #[test]
        fn an_allowed_cue_plays_once_at_the_set_volume() {
            let original = test_cue(1.0).wav;
            let mut played = Vec::new();
            play_if_allowed(
                test_cue(0.5),
                || Ok(ALLOWED),
                |wav| {
                    played.push(wav);
                    Ok(())
                },
            )
            .unwrap();

            assert_eq!(played.len(), 1);
            assert_eq!(played[0][12..36], original[12..36], "the format is kept");
            let source = samples_16(&original[HEADER..]);
            let output = samples_16(after_lead_in(&played[0], BYTES_PER_SECOND));
            assert_eq!(source.len(), output.len());
            assert!(source.iter().any(|sample| *sample != 0));
            for (source, output) in source.iter().zip(&output) {
                assert!((source - 2 * output).abs() <= 1, "{source} became {output}");
            }
        }

        #[test]
        fn a_cue_stays_quiet_whenever_windows_would_silence_the_toast() {
            let mut quiet = vec![
                SoundPolicy {
                    sounds_on: false,
                    ..ALLOWED
                },
                SoundPolicy {
                    app_sound_on: false,
                    ..ALLOWED
                },
            ];
            for setting in [
                NotificationSetting::DisabledForApplication,
                NotificationSetting::DisabledForUser,
                NotificationSetting::DisabledByGroupPolicy,
                NotificationSetting::DisabledByManifest,
            ] {
                quiet.push(SoundPolicy { setting, ..ALLOWED });
            }
            for mode in [
                ToastNotificationMode::PriorityOnly,
                ToastNotificationMode::AlarmsOnly,
            ] {
                quiet.push(SoundPolicy { mode, ..ALLOWED });
            }
            for presence in [
                QUNS_NOT_PRESENT,
                QUNS_BUSY,
                QUNS_RUNNING_D3D_FULL_SCREEN,
                QUNS_PRESENTATION_MODE,
                QUNS_QUIET_TIME,
            ] {
                quiet.push(SoundPolicy {
                    presence,
                    ..ALLOWED
                });
            }
            for policy in quiet {
                let result = play_if_allowed(
                    test_cue(0.5),
                    || Ok(policy),
                    |_| panic!("played under {policy:?}"),
                );
                assert_eq!(result, Ok(()), "{policy:?}");
            }
        }

        #[test]
        fn zero_volume_plays_nothing() {
            let result = play_if_allowed(test_cue(0.0), || Ok(ALLOWED), |_| panic!("played"));
            assert_eq!(result, Ok(()));
        }

        #[test]
        fn a_queued_cue_rechecks_authority_before_touching_the_device() {
            assert_eq!(
                play_owned(vec![0; 48], || false),
                Err("Completion cue authorization changed.".to_owned())
            );
        }

        #[test]
        #[ignore = "needs a Windows audio device, uses only silent PCM"]
        fn revocation_stops_an_owned_sound_and_releases_the_slot() {
            use std::time::{Duration, Instant};

            let wav = stereo_pcm(&vec![0; 48_000 * 2 * 2]);
            for _ in 0..2 {
                let start = Instant::now();
                play_owned(wav.clone(), || start.elapsed() < Duration::from_millis(150)).unwrap();
                assert!(start.elapsed() < Duration::from_secs(1));
            }
        }

        #[test]
        fn an_unreadable_policy_is_reported_and_plays_nothing() {
            let result = play_if_allowed(
                test_cue(0.5),
                || Err("no policy".to_owned()),
                |_| panic!("played"),
            );
            assert_eq!(result, Err("no policy".to_owned()));
        }

        #[test]
        fn a_failed_playback_is_reported() {
            let result = play_if_allowed(
                test_cue(0.5),
                || Ok(ALLOWED),
                |_| Err("no output device".to_owned()),
            );
            assert_eq!(result, Err("no output device".to_owned()));
        }

        #[test]
        fn a_damaged_cue_is_reported_instead_of_played() {
            let original = test_cue(1.0).wav;
            for (wav, expected) in [
                (b"not audio".to_vec(), "not a WAV"),
                (original[..original.len() - 1].to_vec(), "cut short"),
                (original[..HEADER - 8].to_vec(), "no samples"),
            ] {
                let error = play_if_allowed(
                    CompletionCue { wav, volume: 0.5 },
                    || Ok(ALLOWED),
                    |_| panic!("played"),
                )
                .unwrap_err();
                assert!(error.contains(expected), "{error}");
            }
            for volume in [-0.5, 1.5, f32::NAN] {
                assert!(prepare(&original, volume).is_err());
            }
        }

        #[test]
        fn a_24_bit_cue_is_scaled_with_its_sign() {
            let source: Vec<i32> = (-0x80_0000..=0x7f_ffff).step_by(4_095).collect();
            assert_eq!(source.last(), Some(&0x7f_ffff));
            let mut wav = stereo_pcm(&[]);
            wav[28..32].copy_from_slice(&(48_000u32 * 6).to_le_bytes());
            wav[32..36].copy_from_slice(&[6, 0, 24, 0]);
            let size = 3 * source.len() as u32;
            wav[4..8].copy_from_slice(&(36 + size).to_le_bytes());
            wav[40..44].copy_from_slice(&size.to_le_bytes());
            for sample in &source {
                wav.extend_from_slice(&sample.to_le_bytes()[..3]);
            }

            let prepared = prepare(&wav, 0.5).unwrap();
            assert_eq!(&prepared[12..36], &wav[12..36], "the format is kept");
            let output = samples_24(after_lead_in(&prepared, 48_000 * 6));
            assert_eq!(source.len(), output.len());
            for (input, output) in source.into_iter().zip(output) {
                assert_eq!(output, half(input), "{input}");
            }
        }
    }
}
