//! Only the hide list and PIN verifier survive a restart.
use super::sidebar_chats::{read, save};
use ring::pbkdf2;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    hidden_ids: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pin_salt_hex: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pin_hash_hex: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Visibility {
    pub hidden_ids: Vec<String>,
    pub has_pin: bool,
    pub revealed: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PinAction {
    Keep,
    Set(String),
    Remove,
}

pub enum Change {
    Update {
        hidden_ids: Vec<String>,
        pin_action: PinAction,
        current_pin: Option<String>,
        reveal: bool,
    },
    Unlock(String),
    Lock,
}

#[derive(Clone)]
pub(super) struct SidebarVisibility {
    path: PathBuf,
    settings: BTreeMap<String, Settings>,
    revealed: HashMap<String, bool>,
    attempts: HashMap<String, (u32, Instant)>,
}

// Keep the existing salt, output size and iteration count for old PINs.
fn derive(pin: &str, salt: &[u8]) -> [u8; 32] {
    let mut result = [0; 32];
    pbkdf2::derive(
        pbkdf2::PBKDF2_HMAC_SHA256,
        std::num::NonZeroU32::new(100_000).unwrap(),
        salt,
        pin.as_bytes(),
        &mut result,
    );
    result
}

impl Settings {
    fn verify(&self, pin: &str) -> Result<(), String> {
        let (Some(salt), Some(hash)) = (&self.pin_salt_hex, &self.pin_hash_hex) else {
            return Err("No PIN is set".into());
        };
        let salt = hex::decode(salt).map_err(|e| e.to_string())?;
        let mut expected = [0u8; 32];
        hex::decode_to_slice(hash, &mut expected).map_err(|e| e.to_string())?;
        let mut diff = 0u8;
        for (a, b) in derive(pin.trim(), &salt).into_iter().zip(expected) {
            diff |= std::hint::black_box(a ^ b);
        }
        if diff != 0 {
            return Err("Incorrect PIN".into());
        }
        Ok(())
    }
}

impl SidebarVisibility {
    pub fn open(folder: &Path) -> Result<Self, String> {
        let path = folder.join("sidebar-visibility.json");
        let settings: BTreeMap<String, Settings> = read(&path)?;
        if settings
            .values()
            .any(|s| s.pin_hash_hex.is_some() != s.pin_salt_hex.is_some())
        {
            return Err("Incomplete sidebar PIN settings".into());
        }
        Ok(Self {
            path,
            settings,
            revealed: HashMap::new(),
            attempts: HashMap::new(),
        })
    }

    fn shown(&self, key: &str) -> bool {
        self.revealed.get(key).copied().unwrap_or(false)
    }

    pub fn visible(&self, key: &str, item: &str) -> bool {
        self.shown(key)
            || !self
                .settings
                .get(key)
                .is_some_and(|s| s.hidden_ids.iter().any(|id| id == item))
    }

    pub fn snapshot(&self) -> BTreeMap<String, Visibility> {
        self.settings
            .iter()
            .map(|(key, s)| {
                (
                    key.clone(),
                    Visibility {
                        hidden_ids: s.hidden_ids.clone(),
                        has_pin: s.pin_hash_hex.is_some(),
                        revealed: self.shown(key),
                    },
                )
            })
            .collect()
    }

    pub fn lock_plugin(&mut self, plugin: &str) {
        let prefix = format!("{plugin}/");
        self.revealed.retain(|key, _| !key.starts_with(&prefix));
    }

    fn verify(
        &mut self,
        key: &str,
        settings: &Settings,
        pin: &str,
        now: Instant,
    ) -> Result<(), String> {
        let retry = |delay: Duration| {
            format!(
                "PIN locked. Retry at {}",
                (chrono::Local::now() + delay).format("%H:%M:%S")
            )
        };
        let (count, until) = self.attempts.get(key).copied().unwrap_or((0, now));
        if until > now {
            return Err(retry(until - now));
        }
        if settings.verify(pin).is_err() {
            let delay = Duration::from_secs(if count >= 4 { 300 } else { 1 << count });
            self.attempts
                .insert(key.into(), (count.saturating_add(1), now + delay));
            return Err(retry(delay));
        }
        self.attempts.remove(key);
        Ok(())
    }

    pub fn change(&mut self, key: String, change: Change) -> Result<(), String> {
        self.change_at(key, change, Instant::now())
    }

    fn change_at(&mut self, key: String, change: Change, now: Instant) -> Result<(), String> {
        let mut settings = self.settings.get(&key).cloned().unwrap_or_default();
        let revealed = match change {
            Change::Lock => false,
            Change::Unlock(pin) => {
                if settings.pin_hash_hex.is_some() {
                    self.verify(&key, &settings, &pin, now)?;
                }
                true
            }
            Change::Update {
                hidden_ids,
                pin_action,
                current_pin,
                reveal,
            } => {
                if settings.pin_hash_hex.is_some() && !self.shown(&key) {
                    self.verify(
                        &key,
                        &settings,
                        current_pin.as_deref().ok_or("Enter the current PIN")?,
                        now,
                    )?;
                }
                match pin_action {
                    PinAction::Keep => {}
                    PinAction::Remove => {
                        settings.pin_hash_hex = None;
                        settings.pin_salt_hex = None;
                    }
                    PinAction::Set(pin) => {
                        let pin = pin.trim();
                        if !(6..=32).contains(&pin.chars().count()) {
                            return Err("Use 6 to 32 characters for the PIN".into());
                        }
                        let salt = uuid::Uuid::new_v4();
                        settings.pin_salt_hex = Some(hex::encode(salt.as_bytes()));
                        settings.pin_hash_hex = Some(hex::encode(derive(pin, salt.as_bytes())));
                    }
                }
                settings.hidden_ids = hidden_ids;
                let mut next = self.settings.clone();
                next.insert(key.clone(), settings);
                save(&self.path, &next)?;
                self.settings = next;
                reveal
            }
        };
        self.revealed.insert(key, revealed);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_pbkdf2_sha256() {
        assert_eq!(
            hex::encode(derive("1234", b"salt")),
            "75ff064daa1fe105ae6e533281eb461ce4524c04a6e707aad1f0d342c5c72377"
        );
    }

    #[test]
    fn audit_l_3_regression() {
        let dir = tempfile::tempdir().unwrap();
        let mut state = SidebarVisibility::open(dir.path()).unwrap();
        let key = "echo/shelf";
        let mut now = Instant::now();
        let update = |pin: &str| Change::Update {
            hidden_ids: vec!["item".into()],
            pin_action: PinAction::Set(pin.into()),
            current_pin: Some("wrong".into()),
            reveal: false,
        };
        assert!(state.change_at(key.into(), update("12345"), now).is_err());
        state.change_at(key.into(), update("123456"), now).unwrap();
        for (index, seconds) in [1, 2, 4, 8, 300].into_iter().enumerate() {
            let attempt = if index % 2 == 0 {
                Change::Unlock("wrong".into())
            } else {
                update("654321")
            };
            let error = state.change_at(key.into(), attempt, now).unwrap_err();
            assert!(error.starts_with("PIN locked. Retry at "));
            assert!(!error.contains("wrong"));
            now += Duration::from_secs(seconds);
            assert_eq!(state.attempts[key].1, now);
            assert!(state
                .change_at(
                    key.into(),
                    Change::Unlock("123456".into()),
                    now - Duration::from_millis(1)
                )
                .is_err());
            assert!(!state.visible(key, "item"));
        }
        state
            .change_at(key.into(), Change::Unlock("123456".into()), now)
            .unwrap();
        assert!(state.visible(key, "item"));
        assert!(!state.attempts.contains_key(key));
    }

    #[test]
    fn audit_l_3_control() {
        let dir = tempfile::tempdir().unwrap();
        let mut state = SidebarVisibility::open(dir.path()).unwrap();
        let key = "echo/shelf";
        state.settings.insert(
            key.into(),
            Settings {
                hidden_ids: vec!["item".into()],
                pin_salt_hex: Some(hex::encode(b"salt")),
                pin_hash_hex: Some(hex::encode(derive("1234", b"salt"))),
            },
        );
        let now = Instant::now();
        assert!(state
            .change_at(key.into(), Change::Unlock("wrong".into()), now)
            .is_err());
        let ready = now + Duration::from_secs(1);
        state
            .change_at(key.into(), Change::Unlock("1234".into()), ready)
            .unwrap();
        state
            .change_at(
                key.into(),
                Change::Update {
                    hidden_ids: vec!["item".into()],
                    pin_action: PinAction::Set("654321".into()),
                    current_pin: Some("1234".into()),
                    reveal: false,
                },
                ready,
            )
            .unwrap();
        let mut reopened = SidebarVisibility::open(dir.path()).unwrap();
        assert!(!reopened.visible(key, "item"));
        reopened
            .change(key.into(), Change::Unlock("654321".into()))
            .unwrap();
        assert!(reopened.visible(key, "item"));
        assert!(!serde_json::to_string(&reopened.snapshot())
            .unwrap()
            .contains("654321"));
    }

    #[test]
    fn audit_l_3_reopening_locks_and_protects_the_list() {
        let dir = tempfile::tempdir().unwrap();
        let mut state = SidebarVisibility::open(dir.path()).unwrap();
        let key = "echo/shelf";
        let update = |pin_action| Change::Update {
            hidden_ids: vec!["first".into()],
            pin_action,
            current_pin: None,
            reveal: true,
        };
        assert!(state
            .change(key.into(), update(PinAction::Set(" abc ".into())))
            .is_err());
        state
            .change(key.into(), update(PinAction::Set("private-pin".into())))
            .unwrap();
        assert!(state.snapshot()[key].revealed);
        assert!(!std::fs::read_to_string(&state.path)
            .unwrap()
            .contains("private-pin"));
        let mut state = SidebarVisibility::open(dir.path()).unwrap();
        assert!(!state.snapshot()[key].revealed);
        assert!(state.change(key.into(), update(PinAction::Remove)).is_err());
        assert!(state
            .change(key.into(), Change::Unlock("wrong".into()))
            .is_err());
        assert!(!state.snapshot()[key].revealed);
        assert!(state
            .change(key.into(), Change::Unlock("private-pin".into()))
            .is_err());
        state
            .change_at(
                key.into(),
                Change::Unlock("private-pin".into()),
                Instant::now() + Duration::from_secs(2),
            )
            .unwrap();
        assert!(state.snapshot()[key].revealed);
        state.change(key.into(), Change::Lock).unwrap();
        assert!(!state.snapshot()[key].revealed);
    }
}
