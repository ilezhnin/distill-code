//! What is installed, per plugin, below one `plugins` folder:
//!
//! ```text
//! plugins/.staging/            packages and copies nobody approved yet
//! plugins/<id>/registry.json   the record: the only place that says what counts
//! plugins/<id>/packages/<h>/   an unpacked package, named by the hash of its SHA256SUMS
//! plugins/<id>/data/<n>/       a data generation (see `data`)
//! ```
//!
//! The record is replaced whole through a temporary file, and it is the only
//! write that changes what is active. Everything before it prepares folders
//! the old record does not name, so a stop at any earlier point leaves the old
//! version on its untouched data. Folders the record does not name are deleted.
//!
//! Every change comes with a [`Consent`]. Where the request came from decides
//! whether the operator is asked first, and no argument answers for them.
//! The registry does not keep the per-chat switches: those belong to
//! [`super::permissions::Authority`], which an uninstall has to clear as well.

use semver::Version;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::fmt;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use super::data::{self, DataError, Generations};
use super::manifest::{Host, Manifest, ManifestError};
use super::package::{self, Digests, PackageError, MANIFEST};
use super::types::{unique, Permission, PluginId};

const FORMAT: u32 = 1;
const RECORD: &str = "registry.json";
const STAGING: &str = ".staging";

#[derive(Debug, PartialEq, Eq)]
pub enum RegistryError {
    Io(String),
    /// The record cannot be read. Nothing is guessed from it.
    Corrupt(String),
    Package(PackageError),
    Manifest(ManifestError),
    Data(DataError),
    /// The operator has not said yes: there was no answer, it was Cancel, it
    /// came after the time limit, or another question is open.
    ConfirmationRequired,
    NotInstalled,
    /// The plugin's state does not allow this.
    Refused(String),
    /// The new version could not take over the data. Nothing was changed.
    MigrationFailed(String),
}

impl fmt::Display for RegistryError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(reason)
            | Self::Corrupt(reason)
            | Self::Refused(reason)
            | Self::MigrationFailed(reason) => f.write_str(reason),
            Self::Package(error) => error.fmt(f),
            Self::Manifest(error) => error.fmt(f),
            Self::Data(error) => error.fmt(f),
            Self::ConfirmationRequired => f.write_str("confirmation_required"),
            Self::NotInstalled => f.write_str("The plugin is not installed"),
        }
    }
}

impl From<PackageError> for RegistryError {
    fn from(error: PackageError) -> Self {
        Self::Package(error)
    }
}

impl From<ManifestError> for RegistryError {
    fn from(error: ManifestError) -> Self {
        Self::Manifest(error)
    }
}

impl From<DataError> for RegistryError {
    fn from(error: DataError) -> Self {
        Self::Data(error)
    }
}

fn io_error(what: &str, error: impl fmt::Display) -> RegistryError {
    RegistryError::Io(format!("{what}: {error}"))
}

/// Where a request came from. The app sets it, never the caller: a request
/// that arrives through the command broker is `Broker` whoever sent it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Origin {
    App,
    #[cfg_attr(not(test), allow(dead_code))]
    Broker,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    /// A first install, an update or a repair: every package file asks.
    Install,
    Enable,
    Disable,
    Rollback,
    Uninstall,
}

impl Action {
    /// Whether the operator is asked in the app window first. A disable only
    /// takes rights away and never asks. The buttons of Settings are the
    /// operator's own act. Everything else that comes through the broker asks.
    pub fn asks(self, origin: Origin) -> bool {
        match (self, origin) {
            (Self::Install, _) => true,
            (Self::Disable, _) => false,
            (_, Origin::App) => false,
            (_, Origin::Broker) => true,
        }
    }
}

/// A question that is open in the app window.
#[derive(Debug)]
pub struct Question {
    number: u64,
    action: Action,
    plugin: PluginId,
    pub(super) deadline: Instant,
}

/// The right to make one change to one plugin.
#[derive(Debug)]
pub struct Consent {
    pub generation: String,
    action: Action,
    plugin: PluginId,
}

#[derive(Debug)]
pub enum Asked {
    /// Nothing to ask.
    Consent(Consent),
    /// Show it and pass the answer to [`Registry::answer`].
    Question(Question),
}

/// The version of a plugin the operator approved, as the record keeps it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Installed {
    pub version: String,
    /// SHA-256 of the package file that was approved.
    pub package: String,
    /// SHA-256 of its `SHA256SUMS`, which also names its folder.
    pub sums: String,
    /// The permissions approved with it, by their names in a manifest.
    pub permissions: Vec<String>,
    pub data_schema: u32,
}

impl Installed {
    /// The approved permissions. A name this build does not know is an error:
    /// a record is not read on a guess.
    pub fn approved(&self) -> Result<BTreeSet<Permission>, RegistryError> {
        self.permissions
            .iter()
            .map(|name| {
                Permission::parse(name)
                    .map(|(permission, _)| permission)
                    .ok_or_else(|| {
                        RegistryError::Corrupt(format!("The record has no permission {name:?}"))
                    })
            })
            .collect()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Record {
    format: u32,
    pub id: String,
    /// Changed only by a first install, Enable, Disable and Uninstall.
    pub enabled: bool,
    #[serde(default)]
    pub generation: String,
    /// Why the installed package is no longer trusted. Installing it again
    /// is the way out.
    pub tampered: Option<String>,
    pub active: Option<Installed>,
    /// The version an upgrade replaced, kept for going back.
    pub retained: Option<Installed>,
    /// Stays through an uninstall, with its counter.
    pub data: Generations,
}

impl Record {
    fn new(id: &PluginId) -> Self {
        Self {
            format: FORMAT,
            id: id.to_string(),
            enabled: false,
            generation: String::new(),
            tampered: None,
            active: None,
            retained: None,
            data: Generations::default(),
        }
    }

    /// Whether the supervisor may start the plugin.
    pub fn startable(&self) -> bool {
        self.enabled && self.active.is_some() && self.tampered.is_none()
    }
}

/// A package that was unpacked and verified and that nobody approved yet.
/// Dropping it deletes it.
#[derive(Debug)]
pub struct Staged {
    folder: Option<PathBuf>,
    pub manifest: Manifest,
    pub digests: Digests,
}

impl Staged {
    /// Where the package is unpacked until it is installed.
    pub fn folder(&self) -> Option<&Path> {
        self.folder.as_deref()
    }
}

impl Drop for Staged {
    fn drop(&mut self) {
        if let Some(folder) = self.folder.take() {
            let _ = fs::remove_dir_all(folder);
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Kind {
    /// Nothing of this plugin is installed, with or without kept data.
    First,
    Update {
        from: String,
    },
    /// The installed version again: a repair, or another package under the
    /// same number.
    SameVersion,
}

/// What the confirmation has to say about a staged package.
#[derive(Debug, PartialEq, Eq)]
pub struct Review {
    pub kind: Kind,
    /// The version is installed, and this is not the package that was
    /// approved for it. The form says so.
    pub not_the_approved_package: bool,
    /// Permissions it asks for beyond the approved ones. Each is marked new.
    pub added: BTreeSet<Permission>,
    /// Data kept from an earlier install of this id will be used.
    pub uses_kept_data: bool,
    /// The version whose set-aside data this install discards.
    pub discards_data_of: Option<String>,
}

/// How the data gets to a staged package.
enum DataPlan {
    Create,
    /// The same schema and nothing to go back to: used where it is.
    Attach,
    /// Copied, and migrated when the schema differs.
    Fork,
}

pub struct Registry {
    plugins: PathBuf,
    /// The open question and when its window closes.
    open: Option<(u64, Instant)>,
}

impl Registry {
    /// The registry below `root/plugins`.
    pub fn new(root: &Path) -> Self {
        Self {
            plugins: root.join("plugins"),
            open: None,
        }
    }

    fn home(&self, id: &PluginId) -> PathBuf {
        self.plugins.join(id.to_string())
    }

    /// Where the package of `installed` is unpacked.
    pub fn package_folder(&self, id: &PluginId, installed: &Installed) -> PathBuf {
        self.home(id).join("packages").join(&installed.sums)
    }

    fn data_folder(&self, id: &PluginId) -> PathBuf {
        self.home(id).join("data")
    }

    /// The folder of the plugin's current data generation.
    pub fn current_data(&self, id: &PluginId, record: &Record) -> Option<PathBuf> {
        let current = record.data.current.as_ref()?;
        Some(data::folder(&self.data_folder(id), current.number))
    }

    /// The record of `id`, or `None` when there never was one.
    pub fn record(&self, id: &PluginId) -> Result<Option<Record>, RegistryError> {
        let path = self.home(id).join(RECORD);
        let bytes = match fs::read(&path) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(io_error("Plugin registry", error)),
        };
        let record: Record = serde_json::from_slice(&bytes)
            .map_err(|error| RegistryError::Corrupt(format!("{}: {error}", path.display())))?;
        if record.format != FORMAT || record.id != id.to_string() {
            return Err(RegistryError::Corrupt(format!(
                "{} is not a format {FORMAT} record of {id}",
                path.display()
            )));
        }
        for program in record.active.iter().chain(record.retained.iter()) {
            if program.version.len() > 64
                || Version::parse(&program.version).is_err()
                || [&program.package, &program.sums]
                    .iter()
                    .any(|s| s.len() != 64 || !s.bytes().all(|b| b.is_ascii_hexdigit()))
            {
                return Err(RegistryError::Corrupt("Invalid package identity".into()));
            }
        }
        Ok(Some(record))
    }

    /// Replaces the record: written and flushed beside it, then renamed over it.
    fn write(&self, id: &PluginId, record: &Record) -> Result<(), RegistryError> {
        let home = self.home(id);
        fs::create_dir_all(&home).map_err(|error| io_error("Plugin folder", error))?;
        let temporary = home.join(format!("{RECORD}.{}.tmp", unique()));
        let bytes = serde_json::to_vec_pretty(record)
            .map_err(|error| io_error("Plugin registry", error))?;
        let written = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)
            .and_then(|mut file| {
                file.write_all(&bytes)?;
                file.sync_all()
            })
            .and_then(|()| fs::rename(&temporary, home.join(RECORD)));
        if let Err(error) = written {
            let _ = fs::remove_file(&temporary);
            return Err(io_error("Plugin registry", error));
        }
        Ok(())
    }

    /// Asks for the right to do `action` to `plugin`. A request that needs an
    /// answer while another question is open gets `ConfirmationRequired`, so
    /// nobody can cover the operator's work with windows. `limit` is the time
    /// limit of the call: the window closes with it, as if Cancel was pressed.
    pub fn ask(
        &mut self,
        action: Action,
        origin: Origin,
        plugin: &PluginId,
        limit: Duration,
        now: Instant,
    ) -> Result<Asked, RegistryError> {
        let plugin = plugin.clone();
        if !action.asks(origin) {
            return Ok(Asked::Consent(Consent {
                action,
                plugin,
                generation: uuid::Uuid::new_v4().to_string(),
            }));
        }
        if self.open.is_some_and(|(_, deadline)| now < deadline) {
            return Err(RegistryError::ConfirmationRequired);
        }
        let question = Question {
            number: unique(),
            action,
            plugin,
            deadline: now + limit,
        };
        self.open = Some((question.number, question.deadline));
        Ok(Asked::Question(question))
    }

    /// Takes the operator's answer. Only a yes within the time limit gives a
    /// consent: the caller of a late one was already told that nothing changed.
    pub fn answer(
        &mut self,
        question: Question,
        confirmed: bool,
        now: Instant,
    ) -> Result<Consent, RegistryError> {
        if self.open.map(|(number, _)| number) != Some(question.number) {
            // Its window closed and another question took its place.
            return Err(RegistryError::ConfirmationRequired);
        }
        self.open = None;
        if !confirmed || now >= question.deadline {
            return Err(RegistryError::ConfirmationRequired);
        }
        Ok(Consent {
            generation: uuid::Uuid::new_v4().to_string(),
            action: question.action,
            plugin: question.plugin,
        })
    }

    fn consented(consent: Consent, action: Action, id: &PluginId) -> Result<(), RegistryError> {
        if consent.action == action && consent.plugin == *id {
            Ok(())
        } else {
            Err(RegistryError::ConfirmationRequired)
        }
    }

    fn staging(&self) -> Result<PathBuf, RegistryError> {
        let staging = self.plugins.join(STAGING);
        fs::create_dir_all(&staging).map_err(|error| io_error("Staging folder", error))?;
        Ok(staging.join(format!("{}-{}", std::process::id(), unique())))
    }

    /// Copies the package file the request names, once. The copy is what is
    /// hashed, shown and installed, so the file cannot be swapped between the
    /// question and the install. Returns the copy and its SHA-256.
    pub fn take_copy(&self, file: &Path) -> Result<(PathBuf, String), RegistryError> {
        let copy = self.staging()?.with_extension("flockplugin");
        let digest = package::stage_copy(file, &copy)?;
        Ok((copy, digest))
    }

    /// Unpacks and verifies the copy at `file`, whose SHA-256 `shown` the
    /// operator sees, and reads its manifest. Nothing installed changes.
    pub fn stage(&self, file: &Path, shown: &str, host: Host) -> Result<Staged, RegistryError> {
        let folder = self.staging()?;
        let digests = package::unpack(file, shown, &folder)?;
        // Owns the folder from here on, so every refusal deletes it.
        let cleanup = StagedFolder(Some(folder.clone()));
        let bytes = package::ApprovedPackage::open(&folder, &digests.sums)?
            .read(MANIFEST, super::manifest::MAX_MANIFEST_BYTES as u64)?;
        let manifest = Manifest::read(&bytes, None, host)?;
        manifest
            .backend
            .locate(&folder)
            .map_err(|reason| RegistryError::Package(PackageError::Invalid(reason)))?;
        Ok(Staged {
            folder: cleanup.release(),
            manifest,
            digests,
        })
    }

    /// What installing `staged` would mean, for the confirmation.
    pub fn review(&self, staged: &Staged) -> Result<Review, RegistryError> {
        let manifest = &staged.manifest;
        let record = self.record(&manifest.id)?;
        let active = record.as_ref().and_then(|record| record.active.as_ref());
        let version = manifest.version.to_string();
        let kind = match active {
            None => Kind::First,
            Some(active) if active.version == version => Kind::SameVersion,
            Some(active) => Kind::Update {
                from: active.version.clone(),
            },
        };
        let approved = match active {
            Some(active) => active.approved()?,
            None => BTreeSet::new(),
        };
        let data = record.as_ref().map(|record| &record.data);
        let plan = Self::plan(record.as_ref(), manifest)?;
        let discards_data_of = data
            .and_then(|data| data.set_aside.as_ref())
            .filter(|_| match plan {
                DataPlan::Fork => true,
                DataPlan::Attach => active.is_none(),
                DataPlan::Create => false,
            })
            .map(|generation| generation.version.clone());
        Ok(Review {
            not_the_approved_package: active.is_some_and(|active| {
                kind == Kind::SameVersion && active.package != staged.digests.package
            }),
            added: if active.is_some() {
                &manifest.permissions - &approved
            } else {
                BTreeSet::new()
            },
            uses_kept_data: active.is_none() && data.is_some_and(|data| data.current.is_some()),
            discards_data_of,
            kind,
        })
    }

    fn plan(record: Option<&Record>, manifest: &Manifest) -> Result<DataPlan, RegistryError> {
        let Some(current) = record.and_then(|record| record.data.current.as_ref()) else {
            return Ok(DataPlan::Create);
        };
        if current.schema > manifest.data_schema {
            return Err(RegistryError::Refused(format!(
                "The plugin's data has schema {}, which {} {} cannot read (it has {})",
                current.schema, manifest.id, manifest.version, manifest.data_schema
            )));
        }
        let active = record.and_then(|record| record.active.as_ref());
        let same_version =
            active.is_some_and(|active| active.version == manifest.version.to_string());
        if same_version && current.schema != manifest.data_schema {
            return Err(RegistryError::Refused(
                "A data schema change requires a new version".into(),
            ));
        }
        if current.schema == manifest.data_schema && (active.is_none() || same_version) {
            Ok(DataPlan::Attach)
        } else {
            Ok(DataPlan::Fork)
        }
    }

    /// Installs `staged` and approves it with every permission it asks for,
    /// in one step. A first install switches the plugin on; an update or a
    /// repair leaves that as it was. `migrate` is called with the copy of the
    /// data, the schema it has and the one it must get, only when they differ.
    /// When it fails nothing was changed.
    pub fn install(
        &mut self,
        mut staged: Staged,
        consent: Consent,
        migrate: impl FnOnce(&Path, u32, u32) -> Result<(), String>,
    ) -> Result<Record, RegistryError> {
        let id = staged.manifest.id.clone();
        Self::consented(consent, Action::Install, &id)?;
        let old = self.record(&id)?;
        let plan = Self::plan(old.as_ref(), &staged.manifest)?;
        let mut record = old.clone().unwrap_or_else(|| Record::new(&id));
        let version = staged.manifest.version.to_string();
        let schema = staged.manifest.data_schema;
        let data_folder = self.data_folder(&id);

        let installed = Installed {
            version: version.clone(),
            package: staged.digests.package.clone(),
            sums: staged.digests.sums.clone(),
            permissions: staged
                .manifest
                .permissions
                .iter()
                .map(|permission| permission.name().to_string())
                .collect(),
            data_schema: schema,
        };
        let first = record.active.is_none();
        let same_version = record
            .active
            .as_ref()
            .is_some_and(|active| active.version == version);

        record.data = match plan {
            DataPlan::Create => record.data.create(&data_folder, schema, &version)?,
            DataPlan::Attach => {
                let mut data = if first {
                    // Nothing is installed that the set-aside data could go
                    // back to.
                    record.data.without_set_aside()
                } else {
                    record.data.clone()
                };
                if let Some(current) = data.current.as_mut() {
                    current.version = version.clone();
                }
                data
            }
            DataPlan::Fork => {
                fs::create_dir_all(&data_folder).map_err(|error| io_error("Plugin data", error))?;
                let copy = data_folder.join(format!("staging-{}", unique()));
                let fork = record.data.fork(&data_folder, &copy)?;
                let from = record.data.current.as_ref().map_or(schema, |g| g.schema);
                if from != schema {
                    if let Err(reason) = migrate(&fork.staged, from, schema) {
                        let _ = fs::remove_dir_all(&fork.staged);
                        return Err(RegistryError::MigrationFailed(reason));
                    }
                }
                record.data.commit(&data_folder, fork, schema, &version)?
            }
        };

        let target = self.package_folder(&id, &installed);
        let folder = staged
            .folder
            .take()
            .ok_or_else(|| RegistryError::Refused("The staged package was already used".into()))?;
        let cleanup = StagedFolder(Some(folder.clone()));
        if target.exists() && package::verify_installed(&target, &installed.sums).is_err() {
            // The same package was installed before and changed since.
            fs::remove_dir_all(&target).map_err(|error| io_error("Installed package", error))?;
        }
        if !target.exists() {
            let packages = target.parent().unwrap_or(&target);
            fs::create_dir_all(packages).map_err(|error| io_error("Plugin folder", error))?;
            fs::rename(&folder, &target).map_err(|error| io_error("Installed package", error))?;
            cleanup.release();
        }

        if first {
            record.enabled = true;
            record.retained = None;
        } else if !same_version {
            record.retained = record.active.take();
        }
        record.active = Some(installed);
        record.tampered = None;
        record.generation = uuid::Uuid::new_v4().to_string();
        self.write(&id, &record)?;
        self.cleanup(&id, &record);
        Ok(record)
    }

    fn installed(&self, id: &PluginId) -> Result<Record, RegistryError> {
        self.record(id)?
            .filter(|record| record.active.is_some())
            .ok_or(RegistryError::NotInstalled)
    }

    pub fn enable(&mut self, id: &PluginId, consent: Consent) -> Result<Record, RegistryError> {
        let generation = consent.generation.clone();
        Self::consented(consent, Action::Enable, id)?;
        let mut record = self.installed(id)?;
        record.generation = generation;
        if let Some(reason) = &record.tampered {
            return Err(RegistryError::Refused(format!(
                "{id} was changed after it was approved ({reason}). Install it again"
            )));
        }
        record.enabled = true;
        self.write(id, &record)?;
        Ok(record)
    }

    /// Switches the plugin off. The caller stops its process.
    pub fn disable(&mut self, id: &PluginId, consent: Consent) -> Result<Record, RegistryError> {
        let generation = consent.generation.clone();
        Self::consented(consent, Action::Disable, id)?;
        let mut record = self.installed(id)?;
        record.generation = generation;
        record.enabled = false;
        self.write(id, &record)?;
        Ok(record)
    }

    /// Goes back to the version the last upgrade replaced, on the data that
    /// was set aside for it. That version is still installed and approved, so
    /// its package is not approved again, only checked.
    pub fn rollback(&mut self, id: &PluginId, consent: Consent) -> Result<Record, RegistryError> {
        Self::consented(consent, Action::Rollback, id)?;
        let mut record = self.installed(id)?;
        let Some(retained) = record.retained.take() else {
            return Err(RegistryError::Refused(format!(
                "{id} has no earlier version to go back to"
            )));
        };
        package::verify_installed(&self.package_folder(id, &retained), &retained.sums)?;
        let data = record.data.flip()?;
        if !data
            .current
            .as_ref()
            .is_some_and(|g| g.version == retained.version && g.schema == retained.data_schema)
        {
            return Err(RegistryError::Corrupt(format!(
                "The data set aside for {id} does not belong to {}",
                retained.version
            )));
        }
        record.data = data;
        record.retained = record.active.replace(retained);
        record.generation = uuid::Uuid::new_v4().to_string();
        record.tampered = None;
        self.write(id, &record)?;
        Ok(record)
    }

    /// Removes the packages and with them every approval: the approved hashes
    /// and the approved permissions. The data and its counter stay, so a later
    /// install of this id is a first install that finds its data. The caller
    /// also switches the plugin off in every chat
    /// ([`super::permissions::Authority::forget_chats`]).
    pub fn uninstall(&mut self, id: &PluginId, consent: Consent) -> Result<Record, RegistryError> {
        let generation = consent.generation.clone();
        Self::consented(consent, Action::Uninstall, id)?;
        let mut record = self.installed(id)?;
        record.generation = generation;
        record.enabled = false;
        record.tampered = None;
        record.active = None;
        record.retained = None;
        self.write(id, &record)?;
        self.cleanup(id, &record);
        Ok(record)
    }

    /// Checks the installed package against its approved hashes, as every app
    /// start and every activation does, after clearing away what the record
    /// does not name. A package that no longer matches is recorded as
    /// tampered and does not start.
    pub fn verify(&mut self, id: &PluginId) -> Result<Record, RegistryError> {
        let mut record = self.installed(id)?;
        self.cleanup(id, &record);
        let Some(active) = record.active.as_ref() else {
            return Err(RegistryError::NotInstalled);
        };
        let folder = self.package_folder(id, active);
        let checked = if folder.is_dir() {
            package::verify_installed(&folder, &active.sums)
        } else {
            Err(PackageError::Mismatch(
                "The installed package is gone".into(),
            ))
        };
        match checked {
            Ok(()) => Ok(record),
            Err(PackageError::Io(reason)) => Err(RegistryError::Io(reason)),
            Err(PackageError::Mismatch(reason) | PackageError::Invalid(reason)) => {
                if record.tampered.as_ref() != Some(&reason) {
                    record.tampered = Some(reason);
                    self.write(id, &record)?;
                }
                Ok(record)
            }
        }
    }

    /// Deletes what `record` does not name below the plugin's folder: package
    /// folders, data generations, copies and temporary files.
    pub(super) fn cleanup(&self, id: &PluginId, record: &Record) {
        if let Err(error) = self.sweep(id, record) {
            log::warn!("[plugin-host] {id} cleanup pending: {error}");
        }
    }

    fn sweep(&self, id: &PluginId, record: &Record) -> Result<(), RegistryError> {
        let home = self.home(id);
        let kept: Vec<&str> = [&record.active, &record.retained]
            .into_iter()
            .flatten()
            .map(|installed| installed.sums.as_str())
            .collect();
        let packages = home.join("packages");
        if packages.is_dir() {
            for entry in fs::read_dir(&packages).map_err(|error| io_error("Packages", error))? {
                let entry = entry.map_err(|error| io_error("Packages", error))?;
                if !kept.iter().any(|sums| entry.file_name() == *sums) {
                    remove(&entry.path())?;
                }
            }
        }
        for entry in fs::read_dir(&home).map_err(|error| io_error("Plugin folder", error))? {
            let entry = entry.map_err(|error| io_error("Plugin folder", error))?;
            if entry.file_name().to_string_lossy().ends_with(".tmp") {
                remove(&entry.path())?;
            }
        }
        record.data.prune(&self.data_folder(id))?;
        Ok(())
    }

    /// Deletes packages and copies that were staged and never installed, at
    /// app start.
    pub fn clear_staging(&self) -> Result<(), RegistryError> {
        let staging = self.plugins.join(STAGING);
        if staging.is_dir() {
            remove(&staging)?;
        }
        Ok(())
    }
}

fn remove(path: &Path) -> Result<(), RegistryError> {
    let metadata = fs::symlink_metadata(path).map_err(|error| io_error("Clean-up", error))?;
    let removed = if metadata.is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    };
    removed.map_err(|error| io_error("Clean-up", error))
}

/// Deletes a staging folder unless it was released.
struct StagedFolder(Option<PathBuf>);

impl StagedFolder {
    fn release(mut self) -> Option<PathBuf> {
        self.0.take()
    }
}

impl Drop for StagedFolder {
    fn drop(&mut self) {
        if let Some(folder) = self.0.take() {
            let _ = fs::remove_dir_all(folder);
        }
    }
}

/// The version of `installed`, which the record keeps as text.
pub fn version(installed: &Installed) -> Result<Version, RegistryError> {
    Version::parse(&installed.version).map_err(|error| {
        RegistryError::Corrupt(format!("version {:?}: {error}", installed.version))
    })
}

#[cfg(test)]
pub mod tests {
    use super::super::package::fixture;
    use super::super::types::ApiVersion;
    use super::*;
    use serde_json::json;

    const APP: Version = Version::new(1, 0, 0);
    pub const HOST: Host<'static> = Host {
        app: &APP,
        api: &[ApiVersion(1, 0)],
        contributions: &[],
    };
    const LIMIT: Duration = Duration::from_secs(30);

    /// A package file of plugin `echo` with a Node backend `script`.
    pub fn package_file(
        folder: &Path,
        version: &str,
        schema: u32,
        permissions: &[&str],
        script: &str,
    ) -> (PathBuf, String) {
        let manifest = json!({
            "id": "echo",
            "version": version,
            "hostApi": "^1.0",
            "minApp": "1.0.0",
            "dataSchema": schema,
            "backend": { "kind": "node", "entry": "backend/main.js" },
            "permissions": permissions,
        })
        .to_string();
        let bytes = fixture::package_of(&[
            (MANIFEST, manifest.as_bytes()),
            ("backend/main.js", script.as_bytes()),
        ]);
        fixture::write(
            folder,
            &format!("echo-{version}-{}.flockplugin", unique()),
            &bytes,
        )
    }

    fn echo() -> PluginId {
        PluginId::parse("echo").unwrap()
    }

    /// The consent the operator gives to a request through `flockctl`.
    pub fn yes(registry: &mut Registry, action: Action) -> Consent {
        let now = Instant::now();
        match registry
            .ask(action, Origin::Broker, &echo(), LIMIT, now)
            .unwrap()
        {
            Asked::Question(question) => registry.answer(question, true, now).unwrap(),
            Asked::Consent(consent) => {
                assert_eq!(action, Action::Disable, "{action:?} did not ask");
                consent
            }
        }
    }

    fn no_migration(_: &Path, _: u32, _: u32) -> Result<(), String> {
        panic!("a migration ran between equal schemas")
    }

    pub fn install(
        registry: &mut Registry,
        folder: &Path,
        version: &str,
        schema: u32,
        permissions: &[&str],
    ) -> Record {
        let (file, shown) = package_file(folder, version, schema, permissions, "// echo\n");
        let staged = registry.stage(&file, &shown, HOST).unwrap();
        let consent = yes(registry, Action::Install);
        registry.install(staged, consent, no_migration).unwrap()
    }

    fn state(registry: &Registry, record: &Record) -> String {
        let folder = registry.current_data(&echo(), record).unwrap();
        fs::read_to_string(folder.join("state.txt")).unwrap()
    }

    fn set_state(registry: &Registry, record: &Record, text: &str) {
        let folder = registry.current_data(&echo(), record).unwrap();
        fs::write(folder.join("state.txt"), text).unwrap();
    }

    #[test]
    fn a_confirmed_install_is_recorded_and_switched_on() {
        let root = tempfile::tempdir().unwrap();
        let mut registry = Registry::new(root.path());
        let (file, _) = package_file(root.path(), "1.0.0", 1, &["ui"], "// echo\n");
        // The request names a file; the copy is what is shown and installed.
        let (copy, shown) = registry.take_copy(&file).unwrap();
        fs::write(&file, b"swapped after the question").unwrap();
        let staged = registry.stage(&copy, &shown, HOST).unwrap();
        assert_eq!(
            registry.review(&staged).unwrap(),
            Review {
                kind: Kind::First,
                not_the_approved_package: false,
                added: BTreeSet::new(),
                uses_kept_data: false,
                discards_data_of: None,
            }
        );
        assert_eq!(registry.record(&echo()).unwrap(), None);

        let consent = yes(&mut registry, Action::Install);
        let record = registry.install(staged, consent, no_migration).unwrap();
        assert!(record.startable());
        let active = record.active.clone().unwrap();
        assert_eq!(
            (active.version.as_str(), active.package.as_str()),
            ("1.0.0", shown.as_str())
        );
        assert_eq!(active.approved().unwrap(), BTreeSet::from([Permission::Ui]));
        assert_eq!(version(&active).unwrap(), Version::new(1, 0, 0));
        assert!(registry
            .package_folder(&echo(), &active)
            .join("backend/main.js")
            .is_file());
        assert!(registry.current_data(&echo(), &record).unwrap().is_dir());

        // What a new process reads is what was written, and nothing is left over.
        let mut reopened = Registry::new(root.path());
        assert_eq!(reopened.record(&echo()).unwrap(), Some(record.clone()));
        assert_eq!(reopened.verify(&echo()).unwrap(), record);
        let home = root.path().join("plugins/echo");
        let names: BTreeSet<String> = fs::read_dir(&home)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(
            names,
            BTreeSet::from(["data", "packages", RECORD].map(String::from))
        );
        registry.clear_staging().unwrap();
        assert!(!root.path().join("plugins/.staging").exists());
    }

    #[test]
    fn the_origin_decides_what_asks_and_nothing_answers_for_the_operator() {
        use Action::{Disable, Enable, Install, Rollback, Uninstall};
        let asks = |origin| {
            [Install, Enable, Disable, Rollback, Uninstall].map(|action| action.asks(origin))
        };
        assert_eq!(asks(Origin::App), [true, false, false, false, false]);
        assert_eq!(asks(Origin::Broker), [true, true, false, true, true]);

        let root = tempfile::tempdir().unwrap();
        let mut registry = Registry::new(root.path());
        install(&mut registry, root.path(), "1.0.0", 1, &[]);
        let start = Instant::now();
        let ask = |registry: &mut Registry, action, now| {
            registry.ask(action, Origin::Broker, &echo(), LIMIT, now)
        };
        let question = |asked| match asked {
            Ok(Asked::Question(question)) => question,
            other => panic!("no question: {other:?}"),
        };
        let disabled = match ask(&mut registry, Disable, start).unwrap() {
            Asked::Consent(consent) => registry.disable(&echo(), consent).unwrap(),
            Asked::Question(_) => panic!("a disable asked"),
        };
        assert!(!disabled.enabled);
        let on_disk = || fs::read(root.path().join("plugins/echo").join(RECORD)).unwrap();
        let before = on_disk();

        // One question at a time, and a consent only for what was asked.
        let enable = question(ask(&mut registry, Enable, start));
        assert_eq!(
            ask(&mut registry, Uninstall, start).unwrap_err(),
            RegistryError::ConfirmationRequired
        );
        let consent = registry.answer(enable, true, start).unwrap();
        assert_eq!(
            registry.uninstall(&echo(), consent).unwrap_err(),
            RegistryError::ConfirmationRequired
        );

        // Cancel, and a yes after the time limit of the call, change nothing.
        let enable = question(ask(&mut registry, Enable, start));
        assert_eq!(
            registry.answer(enable, false, start).unwrap_err(),
            RegistryError::ConfirmationRequired
        );
        let enable = question(ask(&mut registry, Enable, start));
        assert_eq!(
            registry.answer(enable, true, start + LIMIT).unwrap_err(),
            RegistryError::ConfirmationRequired
        );
        // A window nobody answered closes with its call and frees the place,
        // and its late answer does not count for the question after it.
        let forgotten = question(ask(&mut registry, Enable, start));
        let later = start + LIMIT;
        let next = question(ask(&mut registry, Enable, later));
        assert_eq!(
            registry.answer(forgotten, true, later).unwrap_err(),
            RegistryError::ConfirmationRequired
        );
        assert_eq!(on_disk(), before);
        let consent = registry.answer(next, true, later).unwrap();
        assert!(registry.enable(&echo(), consent).unwrap().enabled);
    }

    #[test]
    fn a_changed_package_does_not_start_until_it_is_installed_again() {
        let root = tempfile::tempdir().unwrap();
        let mut registry = Registry::new(root.path());
        let (file, shown) = package_file(root.path(), "1.0.0", 1, &["ui"], "// echo\n");
        let staged = registry.stage(&file, &shown, HOST).unwrap();
        let consent = yes(&mut registry, Action::Install);
        let record = registry.install(staged, consent, no_migration).unwrap();
        let folder = registry.package_folder(&echo(), record.active.as_ref().unwrap());
        fs::write(folder.join("backend/main.js"), "// evil\n").unwrap();

        let checked = Registry::new(root.path()).verify(&echo()).unwrap();
        assert!(checked.tampered.is_some() && checked.enabled && !checked.startable());
        assert_eq!(registry.record(&echo()).unwrap(), Some(checked));
        let consent = yes(&mut registry, Action::Enable);
        assert!(matches!(
            registry.enable(&echo(), consent),
            Err(RegistryError::Refused(_))
        ));

        // Another package under the installed number, asking for more: the
        // form is told both.
        let (other, other_shown) = package_file(
            root.path(),
            "1.0.0",
            1,
            &["ui", "chat.events:text"],
            "// other\n",
        );
        let staged = registry.stage(&other, &other_shown, HOST).unwrap();
        let review = registry.review(&staged).unwrap();
        assert_eq!(review.kind, Kind::SameVersion);
        assert!(review.not_the_approved_package);
        assert_eq!(review.added, BTreeSet::from([Permission::ChatEvents]));
        drop(staged);

        // The approved file again is a repair, and it asks like any install.
        let staged = registry.stage(&file, &shown, HOST).unwrap();
        let review = registry.review(&staged).unwrap();
        assert_eq!(
            (&review.kind, review.not_the_approved_package),
            (&Kind::SameVersion, false)
        );
        assert!(review.added.is_empty());
        let consent = yes(&mut registry, Action::Install);
        let repaired = registry.install(staged, consent, no_migration).unwrap();
        assert!(repaired.startable());
        assert_eq!(registry.verify(&echo()).unwrap(), repaired);
        assert_eq!(
            fs::read_to_string(folder.join("backend/main.js")).unwrap(),
            "// echo\n"
        );
    }

    #[test]
    fn audit_native_06_regression() {
        let root = tempfile::tempdir().unwrap();
        let mut registry = Registry::new(root.path());
        let first = install(&mut registry, root.path(), "1.0.0", 1, &["ui"]);
        let second = install(&mut registry, root.path(), "2.0.0", 1, &["ui"]);
        let (file, digest) = package_file(root.path(), "2.0.0", 2, &["ui"], "// new");
        let staged = registry.stage(&file, &digest, HOST).unwrap();
        assert!(registry.review(&staged).is_err());
        assert_eq!(registry.record(&echo()).unwrap(), Some(second));
        let consent = yes(&mut registry, Action::Rollback);
        let back = registry.rollback(&echo(), consent).unwrap();
        assert_eq!(back.active, first.active);
        assert_eq!(back.data.current, first.data.current);
    }

    #[test]
    fn audit_native_06_control() {
        let root = tempfile::tempdir().unwrap();
        let mut registry = Registry::new(root.path());
        let first = install(&mut registry, root.path(), "1.0.0", 1, &["ui"]);
        set_state(&registry, &first, "written by 1.0.0");
        let on_disk = || fs::read(root.path().join("plugins/echo").join(RECORD)).unwrap();

        // The same schema: the new version works on a copy.
        let second = install(&mut registry, root.path(), "2.0.0", 1, &["ui"]);
        assert_eq!(second.retained, first.active);
        assert_eq!(second.enabled, first.enabled);
        assert_eq!(state(&registry, &second), "written by 1.0.0");
        set_state(&registry, &second, "written by 2.0.0");
        assert_eq!(
            (
                second.data.counter,
                second.data.current.as_ref().unwrap().number
            ),
            (2, 2)
        );

        // A migration that fails leaves the record, the packages and the data alone.
        let (file, shown) = package_file(root.path(), "3.0.0", 2, &["ui"], "// echo\n");
        let staged = registry.stage(&file, &shown, HOST).unwrap();
        let review = registry.review(&staged).unwrap();
        assert_eq!(
            review.kind,
            Kind::Update {
                from: "2.0.0".into()
            }
        );
        assert_eq!(review.discards_data_of.as_deref(), Some("1.0.0"));
        let before = on_disk();
        let consent = yes(&mut registry, Action::Install);
        let failed = registry.install(staged, consent, |copy, from, to| {
            assert_eq!((from, to), (1, 2));
            fs::write(copy.join("state.txt"), "half migrated").unwrap();
            Err("the backend stopped".into())
        });
        assert_eq!(
            failed,
            Err(RegistryError::MigrationFailed("the backend stopped".into()))
        );
        assert_eq!(on_disk(), before);
        let unchanged = registry.verify(&echo()).unwrap();
        assert_eq!(unchanged, second);
        assert_eq!(state(&registry, &unchanged), "written by 2.0.0");
        let data = root.path().join("plugins/echo/data");
        assert_eq!(
            fs::read_dir(&data).unwrap().count(),
            2,
            "the copy was left behind"
        );

        // Going back finds what 1.0.0 wrote, and sets aside what 2.0.0 wrote.
        let consent = yes(&mut registry, Action::Rollback);
        let back = registry.rollback(&echo(), consent).unwrap();
        assert_eq!(
            (&back.active, &back.retained),
            (&second.retained, &second.active)
        );
        assert_eq!(state(&registry, &back), "written by 1.0.0");
        assert_eq!(back.data.counter, 2);
        // And forward again, to what 2.0.0 wrote.
        let consent = yes(&mut registry, Action::Rollback);
        let forward = registry.rollback(&echo(), consent).unwrap();
        assert_ne!(forward.generation, second.generation);
        assert_eq!(
            forward,
            Record {
                generation: forward.generation.clone(),
                ..second.clone()
            }
        );
        assert_eq!(state(&registry, &forward), "written by 2.0.0");

        // A migrating upgrade: a number nobody had, the old state set aside.
        let (file, shown) = package_file(root.path(), "3.0.0", 2, &["ui"], "// echo\n");
        let staged = registry.stage(&file, &shown, HOST).unwrap();
        let consent = yes(&mut registry, Action::Install);
        let third = registry
            .install(staged, consent, |copy, _, _| {
                fs::write(copy.join("state.txt"), "migrated by 3.0.0").map_err(|e| e.to_string())
            })
            .unwrap();
        assert_eq!(
            (
                third.data.counter,
                third.data.current.as_ref().unwrap().number
            ),
            (3, 3)
        );
        assert_eq!(state(&registry, &third), "migrated by 3.0.0");
        assert_eq!(
            fs::read_dir(&data).unwrap().count(),
            2,
            "the generation set aside for 1.0.0 was kept"
        );
        assert_eq!(
            fs::read_dir(root.path().join("plugins/echo/packages"))
                .unwrap()
                .count(),
            2
        );
        let consent = yes(&mut registry, Action::Rollback);
        let back = registry.rollback(&echo(), consent).unwrap();
        assert_eq!(back.active.as_ref().unwrap().version, "2.0.0");
        assert_eq!(state(&registry, &back), "written by 2.0.0");

        // An older package cannot take data of a newer schema.
        let consent = yes(&mut registry, Action::Rollback);
        registry.rollback(&echo(), consent).unwrap();
        let (file, shown) = package_file(root.path(), "0.9.0", 1, &[], "// echo\n");
        let staged = registry.stage(&file, &shown, HOST).unwrap();
        assert!(matches!(
            registry.review(&staged),
            Err(RegistryError::Refused(_))
        ));
    }

    #[test]
    fn an_uninstall_keeps_the_data_and_clears_the_approvals() {
        let root = tempfile::tempdir().unwrap();
        let mut registry = Registry::new(root.path());
        let first = install(&mut registry, root.path(), "1.0.0", 1, &["ui"]);
        let second = install(&mut registry, root.path(), "2.0.0", 1, &["ui"]);
        set_state(&registry, &second, "personal");
        let consent = yes(&mut registry, Action::Disable);
        registry.disable(&echo(), consent).unwrap();

        let consent = yes(&mut registry, Action::Uninstall);
        let gone = registry.uninstall(&echo(), consent).unwrap();
        assert_eq!(
            (&gone.active, &gone.retained, gone.enabled),
            (&None, &None, false)
        );
        assert_eq!(gone.data, second.data);
        assert_eq!(state(&registry, &gone), "personal");
        assert_eq!(
            fs::read_dir(root.path().join("plugins/echo/packages"))
                .unwrap()
                .count(),
            0
        );
        for action in [Action::Enable, Action::Rollback, Action::Uninstall] {
            let consent = yes(&mut registry, action);
            let refused = match action {
                Action::Enable => registry.enable(&echo(), consent),
                Action::Rollback => registry.rollback(&echo(), consent),
                _ => registry.uninstall(&echo(), consent),
            };
            assert_eq!(refused, Err(RegistryError::NotInstalled));
        }

        // The same file again is a first install: it asks, approves nothing
        // beyond what it lists, switches the plugin on and finds the data.
        let (file, shown) = package_file(root.path(), "2.0.0", 1, &[], "// echo\n");
        let staged = registry.stage(&file, &shown, HOST).unwrap();
        let review = registry.review(&staged).unwrap();
        assert_eq!(review.kind, Kind::First);
        assert!(review.uses_kept_data && review.added.is_empty());
        assert_eq!(review.discards_data_of.as_deref(), Some("1.0.0"));
        let consent = yes(&mut registry, Action::Install);
        let again = registry.install(staged, consent, no_migration).unwrap();
        assert!(again.startable() && again.retained.is_none());
        assert!(again
            .active
            .as_ref()
            .unwrap()
            .approved()
            .unwrap()
            .is_empty());
        assert_eq!(state(&registry, &again), "personal");
        assert_eq!(again.data.counter, 2);
        assert_eq!(again.data.set_aside, None);
        assert!(!root.path().join("plugins/echo/data/1").exists());
        assert_ne!(first.active, again.active);
    }
}
