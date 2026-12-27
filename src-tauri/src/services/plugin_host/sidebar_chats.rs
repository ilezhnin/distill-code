//! Local sidebar state lives beside the installed packages, outside their data.
use serde::{de::DeserializeOwned, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

pub(super) fn read<T: DeserializeOwned + Default>(path: &Path) -> Result<T, String> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| format!("{}: {e}", path.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(T::default()),
        Err(e) => Err(format!("{}: {e}", path.display())),
    }
}

pub(super) fn save(path: &Path, value: &impl Serialize) -> Result<(), String> {
    let bytes = serde_json::to_vec(value).map_err(|e| e.to_string())?;
    let temp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    let result = fs::create_dir_all(path.parent().unwrap())
        .and_then(|()| fs::write(&temp, bytes))
        .and_then(|()| fs::rename(&temp, path));
    if let Err(e) = result {
        let _ = fs::remove_file(temp);
        return Err(format!("{}: {e}", path.display()));
    }
    Ok(())
}

type Chats = BTreeSet<String>;
pub(super) struct SidebarChats {
    path: PathBuf,
    owned: BTreeMap<String, Chats>,
    lists: BTreeMap<String, BTreeMap<String, Chats>>,
}

impl SidebarChats {
    pub fn open(folder: &Path) -> Result<Self, String> {
        let path = folder.join("sidebar-chats.json");
        Ok(Self {
            owned: read(&path)?,
            path,
            lists: BTreeMap::new(),
        })
    }

    pub fn get(&self, plugin: &str) -> Chats {
        self.owned.get(plugin).cloned().unwrap_or_default()
    }

    fn put(&mut self, plugin: &str, ids: Chats) -> Result<bool, String> {
        if self.get(plugin) == ids {
            return Ok(false);
        }
        let mut next = self.owned.clone();
        if ids.is_empty() {
            next.remove(plugin);
        } else {
            next.insert(plugin.into(), ids);
        }
        save(&self.path, &next)?;
        self.owned = next;
        Ok(true)
    }

    pub fn forget(&mut self, plugin: &str) -> Result<(), String> {
        self.lists.remove(plugin);
        self.put(plugin, Chats::new()).map(|_| ())
    }

    pub fn bind(&mut self, plugin: &str, chat: &str) -> Result<bool, String> {
        let mut ids = self.get(plugin);
        ids.insert(chat.into());
        self.put(plugin, ids)
    }

    pub fn listed(
        &mut self,
        plugin: &str,
        commands: &[&str],
        command: &str,
        items: &[serde_json::Value],
        bound: Chats,
    ) -> Result<bool, String> {
        let mut ids = self.get(plugin);
        let lists = self.lists.entry(plugin.into()).or_default();
        lists.insert(
            command.into(),
            items
                .iter()
                .filter_map(|item| {
                    let id = item["chatId"].as_str()?.trim();
                    (!id.is_empty()).then(|| id.to_owned())
                })
                .collect(),
        );
        // One view must never prune another view's chats before its first read.
        if commands.iter().all(|id| lists.contains_key(*id)) {
            ids = bound;
        }
        for id in commands {
            if let Some(list) = lists.get(*id) {
                ids.extend(list.iter().cloned());
            }
        }
        self.put(plugin, ids)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn list_reconciliation_survives_reopen_and_preserves_other_views_and_bindings() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = SidebarChats::open(dir.path()).unwrap();
        store.bind("echo", "first").unwrap();
        store.bind("echo", "stale").unwrap();
        let mut store = SidebarChats::open(dir.path()).unwrap();
        assert!(store.get("echo").contains("first"));
        let commands = ["one", "two"];
        store
            .listed(
                "echo",
                &commands,
                "one",
                &[json!({"chatId":"second"})],
                Chats::new(),
            )
            .unwrap();
        assert!(store.get("echo").contains("first"));
        store
            .listed("echo", &commands, "two", &[], Chats::from(["first".into()]))
            .unwrap();
        let reopened = SidebarChats::open(dir.path()).unwrap();
        assert_eq!(
            reopened.get("echo"),
            Chats::from(["first".into(), "second".into()])
        );
    }
}
