//! What the modules of the plugin host share.

use serde::de::value::MapAccessDeserializer;
use serde::de::{MapAccess, Visitor};
use serde::{Deserialize, Deserializer};
use serde_json::{json, Value};
use std::fmt;
use std::marker::PhantomData;
use std::sync::atomic::{AtomicU64, Ordering};

use crate::services::agent_host::protocol;
use crate::services::windows_names::is_reserved_windows_device_name;

/// A number nothing else in this process has been given. Epochs, chat grants
/// and calls are told apart by one, so none of them can pass for an earlier
/// one or for another plugin's.
pub fn unique() -> u64 {
    static LAST: AtomicU64 = AtomicU64::new(0);
    LAST.fetch_add(1, Ordering::Relaxed) + 1
}

/// 1 to 32 characters of `a-z`, `0-9` and `-`.
pub fn is_slug(text: &str) -> bool {
    (1..=32).contains(&text.len())
        && text
            .bytes()
            .all(|byte| matches!(byte, b'a'..=b'z' | b'0'..=b'9' | b'-'))
}

pub(super) fn is_file_slug(text: &str) -> bool {
    is_slug(text) && !is_reserved_windows_device_name(text)
}

#[cfg(test)]
pub(super) const SLUG_CASES: &[(&str, bool, bool)] = &[
    ("", false, false),
    ("a", true, true),
    ("a-123456789012345678901234567890", true, true),
    ("a-1234567890123456789012345678901", false, false),
    ("a/b", false, false),
    ("Upper", false, false),
    ("con", true, false),
    ("com1", true, false),
];

/// `text` as one line of at most `limit` characters, for a place that shows
/// what a plugin wrote: control characters and runs of blanks become one
/// space, and with `paths` whatever reads as a file path becomes `[path]`.
/// `None` when nothing is left to show.
pub fn safe_line(text: &str, limit: usize, paths: bool) -> Option<String> {
    let plain: String = text
        .chars()
        .map(|char| if char.is_control() { ' ' } else { char })
        .collect();
    let words: Vec<&str> = plain
        .split_whitespace()
        .map(|word| {
            if paths && is_path(word) {
                "[path]"
            } else {
                word
            }
        })
        .collect();
    let mut line = String::new();
    for word in words {
        // A path with blanks in it is one mark, not one for each part.
        if word == "[path]" && line.ends_with("[path]") {
            continue;
        }
        if !line.is_empty() {
            line.push(' ');
        }
        line.push_str(word);
    }
    let line: String = line.chars().take(limit).collect();
    let line = line.trim_end();
    (!line.is_empty()).then(|| line.to_string())
}

/// Whether `word` reads as a file path: a backslash anywhere, a drive, a home
/// folder, a `file:` address, or a rooted path of two parts or more.
fn is_path(word: &str) -> bool {
    let word =
        word.trim_start_matches(|char: char| !char.is_alphanumeric() && !"/\\~.".contains(char));
    let bytes = word.as_bytes();
    let drive = bytes.len() > 2
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && matches!(bytes[2], b'/' | b'\\');
    let rooted = word.starts_with('/') && word[1..].contains('/');
    word.contains('\\')
        || drive
        || rooted
        || word.starts_with("~/")
        || word.starts_with("./")
        || word.starts_with("../")
        || word.to_ascii_lowercase().starts_with("file:")
}

/// Only objects are accepted on the wire. The manager checks the negotiated
/// version and rejects empty identities before reserving the turn.
#[derive(Debug, Deserialize)]
#[serde(remote = "Self", rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct ChatSendGuard {
    pub version: u8,
    pub revision: String,
    pub provider: String,
    pub account: String,
    pub attempt_id: String,
    /// Show the host's activity label instead of conversational text.
    #[serde(default)]
    pub activity: bool,
}

impl<'de> Deserialize<'de> for ChatSendGuard {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Guard;
        impl<'de> Visitor<'de> for Guard {
            type Value = ChatSendGuard;

            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("a chat send guard object")
            }

            fn visit_map<A: MapAccess<'de>>(self, members: A) -> Result<Self::Value, A::Error> {
                ChatSendGuard::deserialize(MapAccessDeserializer::new(members))
            }
        }
        deserializer.deserialize_map(Guard)
    }
}

/// A plugin's id: a slug that Windows can also store as a file name, because
/// the plugin's folders and files are named after it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginId(String);

impl PluginId {
    pub fn parse(text: &str) -> Option<Self> {
        is_file_slug(text).then(|| Self(text.to_string()))
    }
}

impl fmt::Display for PluginId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

/// A version of the host API: major and minor.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct ApiVersion(pub u64, pub u64);

impl ApiVersion {
    /// Whether this version has what `since` brought. A new major starts
    /// empty: nothing carries over from the one before it unasked.
    pub fn includes(self, since: Self) -> bool {
        self.0 == since.0 && self.1 >= since.1
    }
}

impl fmt::Display for ApiVersion {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}.{}", self.0, self.1)
    }
}

/// Something a plugin asks the operator for in its manifest.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Permission {
    Ui,
    ChatEvents,
    ChatMessage,
    ChatInput,
    ChatHistory,
    ChatSend,
    ChatActivity,
    Notify,
    DecorationRender,
    DecorationCompletion,
    DeviceAudio,
    Network,
    ProcessSpawn,
    Background,
}

impl Permission {
    /// Each permission, its name in a manifest and the API version that
    /// brought it. The last four open no method: they are statements by the
    /// plugin's author, which the host shows and cannot enforce.
    pub const ALL: [(Self, &'static str, ApiVersion); 14] = [
        (Self::Ui, "ui", ApiVersion(1, 0)),
        (Self::ChatEvents, "chat.events:text", ApiVersion(1, 0)),
        (Self::ChatMessage, "chat.message:read", ApiVersion(1, 0)),
        (Self::ChatInput, "chat.input", ApiVersion(1, 1)),
        (Self::ChatHistory, "chat.history:read", ApiVersion(1, 2)),
        (Self::ChatSend, "chat.send", ApiVersion(1, 2)),
        (Self::ChatActivity, "chat.send:activity", ApiVersion(1, 5)),
        (Self::Notify, "notify", ApiVersion(1, 2)),
        (
            Self::DecorationRender,
            "decoration.render",
            ApiVersion(1, 6),
        ),
        (
            Self::DecorationCompletion,
            "decoration.completion",
            ApiVersion(1, 6),
        ),
        (Self::DeviceAudio, "device.audio", ApiVersion(1, 0)),
        (Self::Network, "network", ApiVersion(1, 0)),
        (Self::ProcessSpawn, "process.spawn", ApiVersion(1, 0)),
        (Self::Background, "background", ApiVersion(1, 0)),
    ];

    /// The permission a manifest names, with the API version that brought it.
    pub fn parse(name: &str) -> Option<(Self, ApiVersion)> {
        Self::ALL
            .into_iter()
            .find(|(_, known, _)| *known == name)
            .map(|(permission, _, since)| (permission, since))
    }

    /// Its name in a manifest and in the registry record.
    pub fn name(self) -> &'static str {
        Self::ALL
            .into_iter()
            .find(|(permission, ..)| *permission == self)
            .map_or("", |(_, name, _)| name)
    }
}

/// Why the host did not do what a message asked, or did not take an answer.
/// It never carries text from the message: a refusal may be logged, and a
/// plugin's output may not.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    Malformed,
    RequestRequired,
    DuplicateId,
    TooManyCalls,
    IdentityClaim,
    ForeignPipe,
    StaleEpoch,
    UnknownMethod,
    WrongDirection,
    ApiVersion,
    NotServing,
    PermissionDenied,
    InvalidParams,
    ChatNotEnabled,
    NotAvailable,
    Cancelled,
    NotOpen,
    PluginUnavailable,
    MessageNotGranted,
    Stopped,
}

impl Refusal {
    /// The code a program reads and the sentence a plugin's author reads.
    pub fn text(self) -> (&'static str, &'static str) {
        match self {
            Self::Malformed => ("malformed", "This line is not one JSON-RPC 2.0 message"),
            Self::RequestRequired => (
                "request_required",
                "Only $/cancel may be sent without an id",
            ),
            Self::DuplicateId => ("duplicate_id", "A request with this id is still open"),
            Self::TooManyCalls => ("too_many_calls", "Too many requests are open on this pipe"),
            Self::IdentityClaim => ("identity_claim", "A message may not say who sends it"),
            Self::ForeignPipe => ("foreign_pipe", "This pipe belongs to another plugin"),
            Self::StaleEpoch => (
                "stale_epoch",
                "This backend was stopped or replaced, or its permissions changed",
            ),
            Self::UnknownMethod => ("unknown_method", "The host API has no such method"),
            Self::WrongDirection => (
                "wrong_direction",
                "This method is for the other side to call",
            ),
            Self::ApiVersion => (
                "api_version",
                "The method is not in the agreed version of the host API",
            ),
            Self::NotServing => ("not_serving", "The plugin has not finished starting"),
            Self::PermissionDenied => (
                "permission_denied",
                "The plugin was not granted the permission for this method",
            ),
            Self::InvalidParams => ("invalid_params", "The params do not fit the method"),
            Self::ChatNotEnabled => (
                "chat_not_enabled",
                "The plugin is not switched on for this chat",
            ),
            Self::NotAvailable => ("not_available", "This host cannot carry the method out yet"),
            Self::Cancelled => ("cancelled", "The request was cancelled"),
            Self::NotOpen => ("not_open", "No request with this id is open"),
            Self::PluginUnavailable => ("plugin_unavailable", "The plugin's process is gone"),
            Self::MessageNotGranted => (
                "message_not_granted",
                "The plugin has no open grant for this message",
            ),
            Self::Stopped => (
                "stopped",
                "The operator stopped this chat. New work waits for the operator",
            ),
        }
    }

    /// The JSON-RPC answer that refuses request `id`.
    pub fn reply(self, id: Value) -> String {
        // The first code JSON-RPC leaves to the server. The text code in
        // `data` says which refusal it is.
        const REFUSED: i64 = -32000;
        let (code, message) = self.text();
        let number = match self {
            Self::UnknownMethod => protocol::METHOD_NOT_FOUND,
            Self::InvalidParams => protocol::INVALID_PARAMS,
            _ => REFUSED,
        };
        let error = protocol::error_with_data(number, message, json!({ "code": code }));
        protocol::error_response(id, error)
    }
}

/// `T` read from a JSON object and nothing else. A derived struct also takes
/// an array and fills its fields by position, a shape neither a message nor a
/// manifest may have.
pub struct Object<T>(pub T);

impl<'de, T: Deserialize<'de>> Deserialize<'de> for Object<T> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Members<T>(PhantomData<T>);
        impl<'de, T: Deserialize<'de>> Visitor<'de> for Members<T> {
            type Value = Object<T>;

            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("an object")
            }

            fn visit_map<A: MapAccess<'de>>(self, members: A) -> Result<Object<T>, A::Error> {
                T::deserialize(MapAccessDeserializer::new(members)).map(Object)
            }
        }
        deserializer.deserialize_map(Members(PhantomData))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    #[test]
    fn send_guard_requires_exact_object_members() {
        let mut value =
            json!({"version":1,"revision":"r","provider":"p","account":"a","attemptId":"t"});
        let guard: ChatSendGuard = serde_json::from_value(value.clone()).unwrap();
        assert_eq!(guard.attempt_id, "t");
        assert!(!guard.activity);
        value["activity"] = json!("true");
        assert!(serde_json::from_value::<ChatSendGuard>(value.clone()).is_err());
        value["activity"] = json!(true);
        assert!(
            serde_json::from_value::<ChatSendGuard>(value.clone())
                .unwrap()
                .activity
        );
        for field in ["revision", "account", "provider", "attemptId", "version"] {
            let mut missing = value.clone();
            missing.as_object_mut().unwrap().remove(field);
            assert!(serde_json::from_value::<ChatSendGuard>(missing).is_err());
        }
        value["extra"] = json!(true);
        assert!(serde_json::from_value::<ChatSendGuard>(value).is_err());
        assert!(serde_json::from_value::<ChatSendGuard>(json!([1, "r", "p", "a", "t"])).is_err());
        assert!(serde_json::from_str::<ChatSendGuard>(
            r#"{"version":1,"revision":"r","provider":"p","account":"a","attempt_id":"t"}"#
        )
        .is_err());
    }

    #[test]
    fn each_refusal_has_a_code_of_its_own() {
        let codes = [
            Refusal::Malformed,
            Refusal::RequestRequired,
            Refusal::DuplicateId,
            Refusal::TooManyCalls,
            Refusal::IdentityClaim,
            Refusal::ForeignPipe,
            Refusal::StaleEpoch,
            Refusal::UnknownMethod,
            Refusal::WrongDirection,
            Refusal::ApiVersion,
            Refusal::NotServing,
            Refusal::PermissionDenied,
            Refusal::InvalidParams,
            Refusal::ChatNotEnabled,
            Refusal::NotAvailable,
            Refusal::Cancelled,
            Refusal::NotOpen,
            Refusal::PluginUnavailable,
            Refusal::MessageNotGranted,
            Refusal::Stopped,
        ]
        .map(|refusal| refusal.text().0);
        assert_eq!(BTreeSet::from(codes).len(), codes.len());
    }

    #[test]
    fn a_plugin_s_text_is_shown_as_one_bounded_line_without_paths() {
        assert_eq!(
            safe_line("No companion\r\nis bound\u{7}\tyet.  ", 200, true).as_deref(),
            Some("No companion is bound yet.")
        );
        for path in [
            r"C:\Users\mira\secret.txt",
            "D:/data/x.db",
            r"\\server\share\x",
            "/home/mira/.ssh/id",
            "~/notes.md",
            "file:///c:/x",
            r"(C:\Program Files\Echo\echo.exe)",
        ] {
            let line = safe_line(&format!("Could not open {path} today"), 200, true).unwrap();
            assert!(line.starts_with("Could not open [path]"), "{line}");
            assert!(!line.contains("mira") && !line.contains("Echo"), "{line}");
        }
        // A slash command and a fraction are not paths.
        assert_eq!(
            safe_line("Use /bind first, 1/2 done", 200, true).as_deref(),
            Some("Use /bind first, 1/2 done")
        );
        assert_eq!(
            safe_line(r"kept C:\x\y", 200, false).as_deref(),
            Some(r"kept C:\x\y")
        );
        assert_eq!(safe_line(&"a".repeat(300), 200, true).unwrap().len(), 200);
        assert_eq!(safe_line(" \n\t ", 200, true), None);
    }

    #[test]
    fn a_permission_is_recorded_under_the_name_a_manifest_uses() {
        for (permission, name, _) in Permission::ALL {
            assert_eq!(permission.name(), name);
            assert_eq!(
                Permission::parse(name).map(|(found, _)| found),
                Some(permission)
            );
        }
    }
}
