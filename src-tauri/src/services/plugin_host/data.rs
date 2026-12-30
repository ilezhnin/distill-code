//! A plugin's own state, kept in numbered generations below its `data`
//! folder. The registry record says which generation is current and which one
//! is set aside for the version an upgrade replaced. A folder the record does
//! not name is nobody's and is deleted.
//!
//! An upgrade never changes the current generation in place. It copies it,
//! lets the new version work on the copy under the next number, and sets the
//! original aside, so going back finds the old state byte for byte. Numbers
//! only rise: a generation that was discarded never lends its number to a
//! later one.

use serde::{Deserialize, Serialize};
use std::fmt;
use std::fs;
use std::path::{Path, PathBuf};

/// The most state a generation may hold when it is copied for an upgrade.
pub const SET_ASIDE_CAP_BYTES: u64 = 256 * 1024 * 1024;

/// One generation: its folder's number, the `dataSchema` its content has and
/// the plugin version that wrote it last.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Generation {
    pub number: u64,
    pub schema: u32,
    pub version: String,
}

/// What the registry record keeps about a plugin's data.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Generations {
    /// The highest number ever given out.
    pub counter: u64,
    pub current: Option<Generation>,
    pub set_aside: Option<Generation>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum DataError {
    Io(String),
    /// The state is too large to copy for an upgrade.
    TooLarge {
        bytes: u64,
    },
    /// The record and the folders do not fit together.
    Inconsistent(String),
}

impl fmt::Display for DataError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(reason) | Self::Inconsistent(reason) => f.write_str(reason),
            Self::TooLarge { bytes } => write!(
                f,
                "The plugin's data has {bytes} bytes, more than the {SET_ASIDE_CAP_BYTES} that can be set aside for an upgrade"
            ),
        }
    }
}

fn io_error(what: &str, error: impl fmt::Display) -> DataError {
    DataError::Io(format!("{what}: {error}"))
}

/// The folder of generation `number` below `data`.
pub fn folder(data: &Path, number: u64) -> PathBuf {
    data.join(number.to_string())
}

/// A copy of the current generation that no record names yet.
#[derive(Debug)]
pub struct Fork {
    /// The number it gets when it is committed.
    pub number: u64,
    /// Where the copy is until then.
    pub staged: PathBuf,
}

fn is_link(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // FILE_ATTRIBUTE_REPARSE_POINT: a symlink, a junction or a mount.
        metadata.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        metadata.file_type().is_symlink()
    }
}

/// The bytes of the files below `folder`. A link is an error: what it leads
/// to is not the plugin's state and would not be copied with it.
pub fn size(folder: &Path) -> Result<u64, DataError> {
    let mut total = 0_u64;
    for entry in fs::read_dir(folder).map_err(|error| io_error("Plugin data", error))? {
        let path = entry
            .map_err(|error| io_error("Plugin data", error))?
            .path();
        let metadata =
            fs::symlink_metadata(&path).map_err(|error| io_error("Plugin data", error))?;
        if is_link(&metadata) {
            return Err(DataError::Inconsistent(format!(
                "Plugin data holds a link: {}",
                path.display()
            )));
        }
        total += if metadata.is_dir() {
            size(&path)?
        } else {
            metadata.len()
        };
    }
    Ok(total)
}

fn copy_tree(from: &Path, to: &Path) -> Result<(), DataError> {
    fs::create_dir(to).map_err(|error| io_error("Plugin data copy", error))?;
    for entry in fs::read_dir(from).map_err(|error| io_error("Plugin data", error))? {
        let entry = entry.map_err(|error| io_error("Plugin data", error))?;
        let (source, target) = (entry.path(), to.join(entry.file_name()));
        let metadata =
            fs::symlink_metadata(&source).map_err(|error| io_error("Plugin data", error))?;
        if metadata.is_dir() {
            copy_tree(&source, &target)?;
        } else {
            fs::copy(&source, &target).map_err(|error| io_error("Plugin data copy", error))?;
            // Flushing needs a handle that may write.
            fs::OpenOptions::new()
                .write(true)
                .open(&target)
                .and_then(|file| file.sync_all())
                .map_err(|error| io_error("Plugin data copy", error))?;
        }
    }
    Ok(())
}

impl Generations {
    /// The record after the first generation was made for a plugin that has
    /// no data: an empty folder under the next number.
    pub fn create(&self, data: &Path, schema: u32, version: &str) -> Result<Self, DataError> {
        if self.current.is_some() {
            return Err(DataError::Inconsistent(
                "The plugin already has data".into(),
            ));
        }
        let number = self.counter + 1;
        fs::create_dir_all(folder(data, number)).map_err(|error| io_error("Plugin data", error))?;
        Ok(Self {
            counter: number,
            current: Some(Generation {
                number,
                schema,
                version: version.to_string(),
            }),
            set_aside: self.set_aside.clone(),
        })
    }

    /// Copies the current generation to `staged` for an upgrade. Nothing the
    /// record names is touched, so giving up is deleting the copy.
    pub fn fork(&self, data: &Path, staged: &Path) -> Result<Fork, DataError> {
        let current = self.current.as_ref().ok_or_else(|| {
            DataError::Inconsistent("The plugin has no data to carry over".into())
        })?;
        let source = folder(data, current.number);
        let bytes = size(&source)?;
        if bytes > SET_ASIDE_CAP_BYTES {
            return Err(DataError::TooLarge { bytes });
        }
        if let Err(error) = copy_tree(&source, staged) {
            let _ = fs::remove_dir_all(staged);
            return Err(error);
        }
        Ok(Fork {
            number: self.counter + 1,
            staged: staged.to_path_buf(),
        })
    }

    /// Gives the copy its number and returns the record that names it: the
    /// copy is current, what was current is set aside, and what was set aside
    /// before is nobody's. The folder is in place before the record that
    /// names it is written.
    pub fn commit(
        &self,
        data: &Path,
        fork: Fork,
        schema: u32,
        version: &str,
    ) -> Result<Self, DataError> {
        if fork.number != self.counter + 1 {
            return Err(DataError::Inconsistent(
                "The data changed while it was being copied".into(),
            ));
        }
        fs::rename(&fork.staged, folder(data, fork.number))
            .map_err(|error| io_error("Plugin data generation", error))?;
        Ok(Self {
            counter: fork.number,
            current: Some(Generation {
                number: fork.number,
                schema,
                version: version.to_string(),
            }),
            set_aside: self.current.clone(),
        })
    }

    /// The record after going back: what was set aside is current again, and
    /// what the newer version wrote is set aside for it. No folder moves.
    pub fn flip(&self) -> Result<Self, DataError> {
        let (Some(current), Some(set_aside)) = (&self.current, &self.set_aside) else {
            return Err(DataError::Inconsistent(
                "No data is set aside to go back to".into(),
            ));
        };
        if current.number == set_aside.number {
            return Err(DataError::Inconsistent(
                "Rollback requires separate data generations".into(),
            ));
        }
        Ok(Self {
            counter: self.counter,
            current: Some(set_aside.clone()),
            set_aside: Some(current.clone()),
        })
    }

    /// The record without its set-aside generation.
    pub fn without_set_aside(&self) -> Self {
        Self {
            set_aside: None,
            ..self.clone()
        }
    }

    /// Deletes every folder below `data` that this record does not name:
    /// discarded generations and copies that were never committed.
    pub fn prune(&self, data: &Path) -> Result<(), DataError> {
        let kept: Vec<String> = [&self.current, &self.set_aside]
            .into_iter()
            .flatten()
            .map(|generation| generation.number.to_string())
            .collect();
        let entries = match fs::read_dir(data) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(io_error("Plugin data", error)),
        };
        for entry in entries {
            let entry = entry.map_err(|error| io_error("Plugin data", error))?;
            if kept.iter().any(|name| entry.file_name() == name.as_str()) {
                continue;
            }
            let path = entry.path();
            let metadata =
                fs::symlink_metadata(&path).map_err(|error| io_error("Plugin data", error))?;
            let removed = if metadata.is_dir() && !is_link(&metadata) {
                fs::remove_dir_all(&path)
            } else if metadata.is_dir() {
                // A link to a folder: the link goes, its target is not ours.
                fs::remove_dir(&path)
            } else {
                fs::remove_file(&path)
            };
            removed.map_err(|error| io_error("Plugin data clean-up", error))?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(data: &Path, number: u64, text: &str) {
        fs::write(folder(data, number).join("state.txt"), text).unwrap();
    }

    fn read(data: &Path, number: u64) -> String {
        fs::read_to_string(folder(data, number).join("state.txt")).unwrap()
    }

    fn numbers(generations: &Generations) -> (u64, Option<u64>, Option<u64>) {
        let number = |generation: &Option<Generation>| generation.as_ref().map(|g| g.number);
        (
            generations.counter,
            number(&generations.current),
            number(&generations.set_aside),
        )
    }

    #[test]
    fn an_upgrade_works_on_a_copy_and_going_back_finds_the_old_state() {
        let root = tempfile::tempdir().unwrap();
        let data = root.path().join("data");
        let first = Generations::default().create(&data, 1, "1.0.0").unwrap();
        write(&data, 1, "one");

        let fork = first.fork(&data, &data.join("staging")).unwrap();
        fs::write(fork.staged.join("state.txt"), "two").unwrap();
        let second = first.commit(&data, fork, 2, "2.0.0").unwrap();
        second.prune(&data).unwrap();
        assert_eq!(numbers(&second), (2, Some(2), Some(1)));
        assert_eq!(
            (read(&data, 1), read(&data, 2)),
            ("one".into(), "two".into())
        );

        let back = second.flip().unwrap();
        assert_eq!(numbers(&back), (2, Some(1), Some(2)));
        assert_eq!(back.current.as_ref().unwrap().schema, 1);
        back.prune(&data).unwrap();
        assert_eq!(read(&data, 1), "one");

        // The next upgrade takes a number nobody had, and the data set aside
        // for 2.0.0 is discarded.
        let fork = back.fork(&data, &data.join("staging")).unwrap();
        let third = back.commit(&data, fork, 3, "3.0.0").unwrap();
        assert_eq!(numbers(&third), (3, Some(3), Some(1)));
        third.prune(&data).unwrap();
        assert!(!folder(&data, 2).exists());
        assert_eq!(read(&data, 3), "one");
    }

    #[test]
    fn a_copy_that_was_never_committed_is_cleaned_up_and_its_number_stays_free() {
        let root = tempfile::tempdir().unwrap();
        let data = root.path().join("data");
        let first = Generations::default().create(&data, 1, "1.0.0").unwrap();
        write(&data, 1, "one");
        let fork = first.fork(&data, &data.join("staging")).unwrap();
        assert_eq!(fork.number, 2);
        first.prune(&data).unwrap();
        assert!(!data.join("staging").exists());
        assert_eq!(read(&data, 1), "one");
        assert_eq!(
            first.flip().unwrap_err().to_string(),
            "No data is set aside to go back to"
        );
    }

    #[test]
    fn state_over_the_cap_is_not_copied() {
        let root = tempfile::tempdir().unwrap();
        let data = root.path().join("data");
        let first = Generations::default().create(&data, 1, "1.0.0").unwrap();
        // A sparse file: the length counts, the disk is not filled.
        let file = fs::File::create(folder(&data, 1).join("big.bin")).unwrap();
        file.set_len(SET_ASIDE_CAP_BYTES + 1).unwrap();
        drop(file);
        let refused = first.fork(&data, &data.join("staging")).unwrap_err();
        assert_eq!(
            refused,
            DataError::TooLarge {
                bytes: SET_ASIDE_CAP_BYTES + 1
            }
        );
        assert!(!data.join("staging").exists());
    }
}
