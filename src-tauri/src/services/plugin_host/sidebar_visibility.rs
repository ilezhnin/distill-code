//! Only the hide list and PIN verifier survive a restart.
use super::sidebar_chats::{read, save};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};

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
}

// PBKDF2-HMAC-SHA256, one 32-byte output block. Reuse the keyed hash states.
fn derive(pin: &str, salt: &[u8]) -> [u8; 32] {
    let mut key = [0u8; 64];
    if pin.len() > key.len() {
        key[..32].copy_from_slice(&Sha256::digest(pin.as_bytes()));
    } else {
        key[..pin.len()].copy_from_slice(pin.as_bytes());
    }
    let inner = Sha256::new().chain_update(key.map(|b| b ^ 0x36));
    let outer = Sha256::new().chain_update(key.map(|b| b ^ 0x5c));
    let mac = |data: &[u8]| -> [u8; 32] {
        let hash = inner.clone().chain_update(data).finalize();
        outer.clone().chain_update(hash).finalize().into()
    };
    let mut u = mac(&[salt, &1u32.to_be_bytes()].concat());
    let mut result = u;
    for _ in 1..100_000 {
        u = mac(&u);
        for (byte, part) in result.iter_mut().zip(u) {
            *byte ^= part;
        }
    }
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
        })
    }

    fn shown(&self, key: &str) -> bool {
        self.revealed.get(key).copied().unwrap_or(false)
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

    pub fn change(&mut self, key: String, change: Change) -> Result<(), String> {
        let mut settings = self.settings.get(&key).cloned().unwrap_or_default();
        let revealed = match change {
            Change::Lock => false,
            Change::Unlock(pin) => {
                if settings.pin_hash_hex.is_some() {
                    settings.verify(&pin)?;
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
                    settings.verify(current_pin.as_deref().ok_or("Enter the current PIN")?)?;
                }
                match pin_action {
                    PinAction::Keep => {}
                    PinAction::Remove => {
                        settings.pin_hash_hex = None;
                        settings.pin_salt_hex = None;
                    }
                    PinAction::Set(pin) => {
                        let pin = pin.trim();
                        if !(4..=32).contains(&pin.chars().count()) {
                            return Err("Use 4 to 32 characters for the PIN".into());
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
    fn reopening_locks_and_protects_the_list() {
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
        state
            .change(key.into(), Change::Unlock("private-pin".into()))
            .unwrap();
        assert!(state.snapshot()[key].revealed);
        state.change(key.into(), Change::Lock).unwrap();
        assert!(!state.snapshot()[key].revealed);
    }
}
