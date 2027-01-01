//! Reads a package's `plugin.json`. A manifest is taken whole or refused with
//! the reason. What this build does not know is never skipped, except a
//! contribution its author marked optional.

use semver::{Version, VersionReq};
use serde::de::{Error, IgnoredAny, MapAccess, Visitor};
use serde::{Deserialize, Deserializer};
use serde_json::{Map, Value};
use std::collections::BTreeSet;
use std::fmt;
use std::fs;
use std::path::{Path, PathBuf};

use super::descriptors::{
    self, COLLECTION, COMMAND, ITEM_COMMANDS, ITEM_FORMS_SINCE, MAX_COLLECTIONS, SETTINGS,
    SIDEBAR_ITEM_SECTION, SIDEBAR_VIEW, WORKBENCH_SINCE,
};
use super::types::{is_slug, ApiVersion, Object, Permission, PluginId};
use crate::services::flock_root::reject_document_links;
use crate::services::windows_names::reject_unusable_windows_name;

pub(super) const MAX_MANIFEST_BYTES: usize = 64 * 1024;
pub(super) const MAX_VIEW_LABEL_CHARS: usize = 60;
pub(super) const MAX_VIEW_SECTIONS: usize = 6;
pub(super) const MAX_VIEW_SECTION_COMMANDS: usize = 12;
/// The most characters of the name a plugin shows to people.
const MAX_NAME_CHARS: usize = 64;
/// The most characters of the line that says what a plugin is for.
const MAX_DESCRIPTION_CHARS: usize = 200;

/// What the running app offers. An empty list offers nothing.
#[derive(Clone, Copy)]
pub struct Host<'a> {
    pub app: &'a Version,
    /// The newest version it serves of each major.
    pub api: &'a [ApiVersion],
    /// The contribution types it can show.
    pub contributions: &'a [&'a str],
}

/// Why a package was not taken. The text names what does not fit.
#[derive(Debug, PartialEq, Eq)]
pub enum ManifestError {
    /// This is no manifest, or one of its values is not allowed.
    Invalid(String),
    /// It belongs to another plugin or version than the registry says.
    WrongIdentity(String),
    /// It was made for another host API or for a newer app.
    Incompatible(String),
    /// It cannot do without something this app does not have.
    Unsupported(String),
}

impl fmt::Display for ManifestError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let (Self::Invalid(reason)
        | Self::WrongIdentity(reason)
        | Self::Incompatible(reason)
        | Self::Unsupported(reason)) = self;
        f.write_str(reason)
    }
}

/// A manifest this app can run.
#[derive(Debug, PartialEq, Eq)]
pub struct Manifest {
    pub id: PluginId,
    /// The name it shows to people. Without one the id is shown.
    pub name: Option<String>,
    /// One line on what it is for.
    pub description: Option<String>,
    pub install_terms: Option<InstallTerms>,
    pub version: Version,
    /// The host API version both sides will speak.
    pub api: ApiVersion,
    /// The oldest version this app serves that the plugin takes as well. One
    /// that would run with it knows nothing of what came later.
    pub oldest_api: ApiVersion,
    pub backend: Backend,
    /// What the plugin asks for. The operator decides what it gets.
    pub permissions: BTreeSet<Permission>,
    pub contributions: Vec<Contribution>,
    /// The shape of the plugin's own data. An upgrade to another number has
    /// to migrate it.
    pub data_schema: u32,
}

/// A publisher's pre-install disclosure. All documents belong to this package.
#[derive(Debug, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InstallTerms {
    pub en: String,
    pub es: String,
    pub files: Vec<String>,
}

fn install_terms<'de, D: Deserializer<'de>>(de: D) -> Result<Option<InstallTerms>, D::Error> {
    // Missing is allowed for existing packages. An explicit null is malformed.
    let Object(terms) = Object::<InstallTerms>::deserialize(de)?;
    for summary in [&terms.en, &terms.es] {
        if summary.trim().is_empty()
            || summary.trim() != summary
            || summary.chars().count() > 320
            || summary.chars().any(|c| {
                c.is_control() || matches!(c, '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
            })
        {
            return Err(D::Error::custom(
                "installTerms needs one plain line per language, up to 320 characters",
            ));
        }
    }
    let mut seen = BTreeSet::new();
    if !(1..=4).contains(&terms.files.len())
        || terms.files.iter().any(|file| {
            file.len() > 256
                || super::package::check_name(file).is_err()
                || !seen.insert(file.to_ascii_lowercase())
        })
    {
        return Err(D::Error::custom(
            "installTerms needs 1 to 4 distinct package paths, up to 256 bytes each",
        ));
    }
    Ok(Some(terms))
}

/// Something the plugin adds to the app.
#[derive(Debug, PartialEq, Eq)]
pub struct Contribution {
    pub kind: String,
    pub id: String,
    /// `false` for an optional one of a type this app does not have.
    pub available: bool,
    /// The descriptor as the package wrote it, a JSON object with `id` and
    /// `optional` among its members. The app reads what belongs to the type
    /// from here: label, description, icon, roles, the settings schema.
    pub descriptor: Value,
}

/// The program that runs the plugin.
#[derive(Debug, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Backend {
    pub kind: BackendKind,
    entry: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BackendKind {
    Exe,
    Node,
}

/// Who the package is and what it needs from the app.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Header {
    id: String,
    version: String,
    host_api: String,
    min_app: String,
}

#[derive(Deserialize)]
struct Declared {
    #[serde(default)]
    permissions: Vec<String>,
}

/// The whole manifest. Members that start with `_` are checked for their type
/// here and get a reader with the module that needs them.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Body {
    #[serde(rename = "id")]
    _id: IgnoredAny,
    #[serde(rename = "version")]
    _version: IgnoredAny,
    #[serde(rename = "hostApi")]
    _host_api: IgnoredAny,
    #[serde(rename = "minApp")]
    _min_app: IgnoredAny,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default, rename = "installTerms", deserialize_with = "install_terms")]
    install_terms: Option<InstallTerms>,
    backend: Object<Backend>,
    #[serde(default)]
    permissions: Vec<String>,
    #[serde(default, deserialize_with = "by_type")]
    contributes: ByType,
    #[serde(rename = "dataSchema")]
    data_schema: u32,
    #[serde(default, rename = "obligationKinds")]
    _obligation_kinds: Vec<String>,
    #[serde(default, rename = "activation")]
    _activation: Vec<String>,
    #[serde(default, rename = "locales")]
    _locales: Vec<String>,
    #[serde(default, rename = "stateCapMb")]
    _state_cap_mb: Option<u32>,
    #[serde(default, rename = "migrateTimeoutSec")]
    _migrate_timeout_sec: Option<u32>,
}

type ByType = Vec<(String, Vec<Descriptor>)>;

/// One contribution as it was written, and the members every one has read
/// out of it. The rest belongs to its type.
struct Descriptor {
    id: String,
    optional: bool,
    written: Value,
}

impl<'de> Deserialize<'de> for Descriptor {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        struct Common {
            id: String,
            #[serde(default)]
            optional: bool,
        }

        /// An object and nothing else. A member named twice is refused: a
        /// map would keep the second without a word.
        struct Members;
        impl<'de> Visitor<'de> for Members {
            type Value = Map<String, Value>;

            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("an object")
            }

            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut members = Map::new();
                while let Some((name, value)) = map.next_entry::<String, Value>()? {
                    if members.contains_key(&name) {
                        return Err(A::Error::custom(format!("duplicate member {name:?}")));
                    }
                    members.insert(name, value);
                }
                Ok(members)
            }
        }

        let written = Value::Object(deserializer.deserialize_map(Members)?);
        let Common { id, optional } = Common::deserialize(&written).map_err(D::Error::custom)?;
        Ok(Self {
            id,
            optional,
            written,
        })
    }
}

/// Reads `contributes`: lists of descriptors by type. A map type would let a
/// second list of the same type replace the first without a word.
fn by_type<'de, D: Deserializer<'de>>(deserializer: D) -> Result<ByType, D::Error> {
    struct Types;
    impl<'de> Visitor<'de> for Types {
        type Value = ByType;

        fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str("lists of contributions by type")
        }

        fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<ByType, A::Error> {
            let mut types = ByType::new();
            while let Some((kind, descriptors)) = map.next_entry::<String, _>()? {
                if types.iter().any(|(known, _)| *known == kind) {
                    return Err(A::Error::custom(format!("duplicate type {kind:?}")));
                }
                types.push((kind, descriptors));
            }
            Ok(types)
        }
    }
    deserializer.deserialize_map(Types)
}

/// A text the manifest shows to people: one line of at most `limit`
/// characters, with something to read in it and no control character.
fn shown(
    member: &str,
    text: Option<String>,
    limit: usize,
) -> Result<Option<String>, ManifestError> {
    let Some(text) = text else {
        return Ok(None);
    };
    let count = text.chars().count();
    if text.trim().is_empty() || text != text.trim() {
        return Err(ManifestError::Invalid(format!(
            "{member} is empty or starts or ends with a blank"
        )));
    }
    if count > limit {
        return Err(ManifestError::Invalid(format!(
            "{member} has {count} characters, more than {limit}"
        )));
    }
    if text.chars().any(char::is_control) {
        return Err(ManifestError::Invalid(format!(
            "{member} is not one line of plain text"
        )));
    }
    Ok(Some(text))
}

fn parse<'a, T: Deserialize<'a>>(bytes: &'a [u8]) -> Result<T, ManifestError> {
    serde_json::from_slice(bytes)
        .map(|Object(value)| value)
        .map_err(|error| ManifestError::Invalid(format!("plugin.json: {error}")))
}

impl Manifest {
    /// `installed` is the id and version the registry keeps for the package.
    /// It is `None` only for a package that is being installed: there is no
    /// record yet to hold it to.
    pub fn read(
        bytes: &[u8],
        installed: Option<(&PluginId, &Version)>,
        host: Host,
    ) -> Result<Self, ManifestError> {
        use ManifestError::{Incompatible, Invalid, Unsupported, WrongIdentity};

        if bytes.len() > MAX_MANIFEST_BYTES {
            return Err(Invalid(format!(
                "plugin.json has {} bytes, more than {MAX_MANIFEST_BYTES}",
                bytes.len()
            )));
        }

        // Read apart from the rest, which a newer app may have extended: the
        // operator then learns that the versions do not fit, not that the
        // file is broken.
        let header: Header = parse(bytes)?;
        let id = PluginId::parse(&header.id)
            .ok_or_else(|| Invalid(format!("{:?} cannot be a plugin id", header.id)))?;
        if header.version.len() > 64 {
            return Err(Invalid("Version exceeds 64 characters".into()));
        }
        let version = Version::parse(&header.version)
            .map_err(|error| Invalid(format!("version {:?}: {error}", header.version)))?;
        if let Some((known_id, known_version)) = installed {
            if (known_id, known_version) != (&id, &version) {
                return Err(WrongIdentity(format!(
                    "plugin.json says {id} {version}, but {known_id} {known_version} is installed"
                )));
            }
        }

        let wanted = VersionReq::parse(&header.host_api)
            .map_err(|error| Invalid(format!("hostApi {:?}: {error}", header.host_api)))?;
        let taken = || {
            host.api
                .iter()
                .copied()
                .filter(|api| wanted.matches(&Version::new(api.0, api.1, 0)))
        };
        let (Some(api), Some(oldest_api)) = (taken().max(), taken().min()) else {
            let served: Vec<String> = host.api.iter().map(ApiVersion::to_string).collect();
            return Err(Incompatible(format!(
                "{id} {version} needs host API {wanted}, this app has [{}]",
                served.join(", ")
            )));
        };
        let min_app = Version::parse(&header.min_app)
            .map_err(|error| Invalid(format!("minApp {:?}: {error}", header.min_app)))?;
        if host.app.cmp_precedence(&min_app).is_lt() {
            return Err(Incompatible(format!(
                "{id} {version} needs app {min_app} or newer, this is {}",
                host.app
            )));
        }

        // Select the strict parser without first turning descriptors into
        // maps. A pack without the matching grant is refused below.
        let declared: Declared = parse(bytes)?;
        let decorates = declared
            .permissions
            .iter()
            .any(|name| name == "decoration.render");
        if decorates && !super::rpc::unique_members(bytes) {
            return Err(Invalid(
                "Expected unique JSON members in plugin.json".into(),
            ));
        }
        let body: Body = parse(bytes)?;
        let name = shown("name", body.name, MAX_NAME_CHARS)?;
        let description = shown("description", body.description, MAX_DESCRIPTION_CHARS)?;
        let Object(backend) = body.backend;
        backend
            .check()
            .map_err(|reason| Invalid(format!("backend entry {:?} {reason}", backend.entry)))?;

        let mut permissions = BTreeSet::new();
        for name in body.permissions {
            match Permission::parse(&name) {
                Some((permission, since)) if api.includes(since) => permissions.insert(permission),
                _ => {
                    return Err(Unsupported(format!(
                        "host API {api} has no permission {name:?}"
                    )))
                }
            };
        }

        if body
            .contributes
            .iter()
            .any(|(kind, _)| kind == descriptors::DECORATION)
        {
            let since = ApiVersion(1, 6);
            if !api.includes(since)
                || !oldest_api.includes(since)
                || backend.kind != BackendKind::Node
                || !permissions.contains(&Permission::DecorationRender)
            {
                return Err(Unsupported(
                    "decoration.pack requires Node, host API 1.6 minimum and decoration.render"
                        .into(),
                ));
            }
        } else if permissions.contains(&Permission::DecorationRender)
            || permissions.contains(&Permission::DecorationCompletion)
        {
            return Err(Invalid(
                "Decoration permissions require decoration.pack".into(),
            ));
        }

        let mut contributions: Vec<Contribution> = Vec::new();
        for (kind, descriptors) in body.contributes {
            if kind == descriptors::DECORATION && descriptors.len() != 1 {
                return Err(Invalid("Declare exactly one decoration.pack".into()));
            }
            let since = match kind.as_str() {
                SIDEBAR_ITEM_SECTION => Some(ITEM_FORMS_SINCE),
                COLLECTION => Some(WORKBENCH_SINCE),
                _ => None,
            }
            .filter(|since| !api.includes(*since));
            let available = host.contributions.contains(&kind.as_str()) && since.is_none();
            if available && kind == SIDEBAR_ITEM_SECTION && descriptors.len() > MAX_VIEW_SECTIONS {
                return Err(Invalid(format!(
                    "A plugin can declare at most {MAX_VIEW_SECTIONS} sidebar.itemSection entries"
                )));
            }
            if available && kind == COLLECTION && descriptors.len() > MAX_COLLECTIONS {
                return Err(Invalid(format!(
                    "A plugin can declare at most {MAX_COLLECTIONS} collection entries"
                )));
            }
            for Descriptor {
                id,
                optional,
                written,
            } in descriptors
            {
                if !is_slug(&id) {
                    return Err(Invalid(format!("{id:?} cannot be a contribution id")));
                }
                if contributions.iter().any(|known| known.id == id) {
                    return Err(Invalid(format!("two contributions have the id {id:?}")));
                }
                if !available && !optional {
                    if let Some(since) = since {
                        return Err(Unsupported(format!(
                            "{kind} {id:?} requires host API {since} or newer"
                        )));
                    }
                    return Err(Unsupported(format!(
                        "contribution {id:?} is required, and this app has no {kind:?}"
                    )));
                }
                descriptors::check(api, &kind, &id, &written).map_err(Invalid)?;
                contributions.push(Contribution {
                    kind: kind.clone(),
                    id,
                    available,
                    descriptor: written,
                });
            }
        }

        if api.includes(ITEM_FORMS_SINCE) {
            check_references(api, &contributions).map_err(Invalid)?;
        }

        let manifest = Self {
            id,
            name,
            description,
            install_terms: body.install_terms,
            version,
            api,
            oldest_api,
            backend,
            permissions,
            contributions,
            data_schema: body.data_schema,
        };
        if decorates {
            super::decoration::effective(&manifest, &Map::new()).map_err(Invalid)?;
        }
        Ok(manifest)
    }
}

/// Whether `key` can name a member of a command's `args`.
pub(super) fn is_arg_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 40
        && key
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || char == '_' || char == '-')
}

/// What a contribution of this package can name: its available commands and
/// collections, and none of another package.
struct Local<'a>(&'a [Contribution]);

impl<'a> Local<'a> {
    fn find(&self, kind: &str, id: &Value) -> Option<&'a Value> {
        self.0
            .iter()
            .find(|entry| entry.available && entry.kind == kind && *id == entry.id)
            .map(|entry| &entry.descriptor)
    }

    /// The command `id`, which `member` names.
    fn command(&self, member: &str, id: &Value) -> Result<&'a Value, String> {
        let command = self
            .find(COMMAND, id)
            .ok_or_else(|| format!("{member} must name a local command, got {id}"))?;
        if let Some(label) = command.get("label") {
            descriptors::check_line("label", label, MAX_VIEW_LABEL_CHARS)
                .map_err(|why| format!("command {id}: {why}"))?;
        }
        for field in command["fields"].as_array().into_iter().flatten() {
            if !field["key"].as_str().is_some_and(is_arg_key) {
                return Err(format!(
                    "command {id} has an invalid argument key {}",
                    field["key"]
                ));
            }
        }
        Ok(command)
    }

    /// The commands `owner` names in those of `members` it has.
    fn commands(&self, owner: &Value, members: &[&str]) -> Result<(), String> {
        for member in members {
            if let Some(id) = owner.get(*member) {
                self.command(member, id)?;
            }
        }
        Ok(())
    }

    fn collection(&self, member: &str, id: &Value) -> Result<(), String> {
        match self.find(COLLECTION, id) {
            Some(_) => Ok(()),
            None => Err(format!("{member} must name a local collection, got {id}")),
        }
    }
}

/// Resolve references only after reading every contribution, within this package.
fn check_references(api: ApiVersion, contributions: &[Contribution]) -> Result<(), String> {
    let local = Local(contributions);
    let workbench = api.includes(WORKBENCH_SINCE);
    for entry in contributions.iter().filter(|entry| entry.available) {
        let descriptor = &entry.descriptor;
        match entry.kind.as_str() {
            SIDEBAR_VIEW => check_view(&local, descriptor),
            SIDEBAR_ITEM_SECTION => check_section(&local, descriptor, workbench),
            SETTINGS | COMMAND if workbench => check_fields(&local, descriptor),
            COLLECTION => check_collection(&local, descriptor),
            _ => Ok(()),
        }
        .map_err(|why| format!("{} {:?}: {why}", entry.kind, entry.id))?;
    }
    Ok(())
}

fn check_view(local: &Local, view: &Value) -> Result<(), String> {
    if !ITEM_COMMANDS
        .iter()
        .any(|member| view.get(*member).is_some())
    {
        return Ok(());
    }
    if let Some(label) = view.get("label") {
        descriptors::check_line("label", label, MAX_VIEW_LABEL_CHARS)?;
    }
    if let Some(arg) = view.get("itemArg") {
        if !arg.as_str().is_some_and(is_arg_key) {
            return Err("itemArg is not a valid argument key".into());
        }
    }
    local.commands(view, &ITEM_COMMANDS)
}

fn check_section(local: &Local, section: &Value, workbench: bool) -> Result<(), String> {
    descriptors::check_line("title", &section["title"], MAX_VIEW_LABEL_CHARS)?;
    let bound = workbench && section.get("binding").is_some();
    if !bound || section.get("commands").is_some() {
        let ids = section["commands"]
            .as_array()
            .filter(|ids| (1..=MAX_VIEW_SECTION_COMMANDS).contains(&ids.len()))
            .ok_or_else(|| format!("expected 1 to {MAX_VIEW_SECTION_COMMANDS} commands"))?;
        for id in ids {
            local.command("commands", id)?;
        }
    }
    local.commands(section, &["detailCommand"])?;
    if !workbench {
        return Ok(());
    }
    if let Some(binding) = section.get("binding") {
        local
            .commands(binding, &["optionsCommand", "saveCommand"])
            .map_err(|why| format!("binding: {why}"))?;
    }
    for action in section["quickActions"].as_array().into_iter().flatten() {
        local
            .commands(action, &["command"])
            .map_err(|why| format!("quickActions: {why}"))?;
    }
    match section["manageLink"].get("collectionId") {
        Some(id) => local.collection("manageLink: collectionId", id),
        None => Ok(()),
    }
}

/// What the fields of settings or of a command name.
fn check_fields(local: &Local, form: &Value) -> Result<(), String> {
    for field in form["fields"].as_array().into_iter().flatten() {
        check_field(local, field).map_err(|why| format!("field {}: {why}", field["key"]))?;
    }
    Ok(())
}

fn check_field(local: &Local, field: &Value) -> Result<(), String> {
    local.commands(field, &["optionsCommand"])?;
    if let Some(id) = field.get("saveCommand") {
        let command = local.command("saveCommand", id)?;
        let arg = &field["saveArgKey"];
        let takes_arg = command["fields"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|known| known["key"] == *arg);
        if !takes_arg {
            return Err(format!("saveArgKey {arg} is no field of the command {id}"));
        }
    }
    match field.get("manageCollectionId") {
        Some(id) => local.collection("manageCollectionId", id),
        None => Ok(()),
    }
}

fn check_collection(local: &Local, collection: &Value) -> Result<(), String> {
    local.commands(
        collection,
        &["listCommand", "createCommand", "deleteCommand"],
    )?;
    if let Some(children) = collection.get("children") {
        local
            .commands(
                children,
                &[
                    "listCommand",
                    "createCommand",
                    "deleteCommand",
                    "previewCommand",
                ],
            )
            .map_err(|why| format!("children: {why}"))?;
    }
    for action in collection["actions"].as_array().into_iter().flatten() {
        let check = || {
            let command = local.command("command", &action["command"])?;
            if action["mode"] != "instant" {
                return Ok(());
            }
            // Nobody fills in a form, so what it requires has to be here.
            let item = action.get("argKey").unwrap_or(&collection["itemArg"]);
            let missing = command["fields"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|field| field["required"] == true)
                .map(|field| &field["key"])
                .find(|key| {
                    let fixed = key
                        .as_str()
                        .is_some_and(|key| action["fixedArgs"].get(key).is_some());
                    *key != item && !fixed
                });
            match missing {
                Some(key) => Err(format!("instant leaves the required field {key} empty")),
                None => Ok(()),
            }
        };
        check().map_err(|why: String| format!("action {}: {why}", action["id"]))?;
    }
    Ok(())
}

impl Backend {
    /// The entry must be a path below the package's `backend` folder, written
    /// with characters that have no second meaning in a Windows path. That
    /// leaves no way to climb out or to name a drive, a stream, a device or a
    /// short 8.3 name.
    fn check(&self) -> Result<(), String> {
        let path = self
            .entry
            .strip_prefix("backend/")
            .ok_or("does not start with \"backend/\"")?;
        for part in path.split('/') {
            let plain =
                |byte| matches!(byte, b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'.' | b'_' | b'-');
            if part.is_empty() || !part.bytes().all(plain) {
                return Err("is not a plain relative path".into());
            }
            reject_unusable_windows_name(part, "is refused: a name in it")?;
        }
        let extension = Path::new(path).extension().and_then(|name| name.to_str());
        match (self.kind, extension) {
            (BackendKind::Exe, Some("exe")) | (BackendKind::Node, Some("js" | "cjs" | "mjs")) => {
                Ok(())
            }
            (kind, _) => Err(format!("is not a file for kind {kind:?}")),
        }
    }

    /// The file to start in the package unpacked at `package`. It must be a
    /// regular file, reached without a link that could lead out of there.
    pub fn locate(&self, package: &Path) -> Result<PathBuf, String> {
        let refused = |reason: String| format!("Backend entry {}: {reason}", self.entry);
        let path = package.join(self.entry.split('/').collect::<PathBuf>());
        reject_document_links(package, &path).map_err(refused)?;
        let metadata = fs::symlink_metadata(&path).map_err(|error| refused(error.to_string()))?;
        if !metadata.is_file() {
            return Err(refused("not a file".into()));
        }
        Ok(path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const APP: Version = Version::new(1, 4, 0);
    const HOST: Host<'static> = Host {
        app: &APP,
        api: &[ApiVersion(1, 1)],
        contributions: &["settings.page", "composer.action"],
    };

    const SIDEBAR_HOST: Host<'static> = Host {
        app: &APP,
        api: &[ApiVersion(1, 4), ApiVersion(1, 5)],
        contributions: &[COMMAND, SIDEBAR_VIEW, SIDEBAR_ITEM_SECTION],
    };

    fn sidebar(contributes: Value) -> Result<Manifest, ManifestError> {
        let written = with("contributes", contributes);
        Manifest::read(written.to_string().as_bytes(), None, SIDEBAR_HOST)
    }

    #[test]
    fn sidebar_commands_resolve_locally_in_either_declaration_order() {
        let sections = r#""sidebar.itemSection":[{"id":"tab","title":"Tab","commands":["edit"],"detailCommand":"edit"}]"#;
        let commands = r#""command":[{"id":"edit"}]"#;
        for members in [
            format!("{sections},{commands}"),
            format!("{commands},{sections}"),
        ] {
            let written = with("contributes", json!({})).to_string().replace(
                r#""contributes":{}"#,
                &format!(r#""contributes":{{{members}}}"#),
            );
            let read = Manifest::read(written.as_bytes(), None, SIDEBAR_HOST).unwrap();
            assert_eq!(read.contributions.len(), 2);
        }
        let good = json!({
            "command": [{"id": "list"}, {"id": "edit", "fields": [{"key": "itemId", "type": "string"}]}],
            "sidebar.view": [{"id": "page", "listCommand": "list", "itemArg": "itemId", "detailCommand": "edit"}],
            "sidebar.itemSection": [{"id": "tab", "title": "Tab", "commands": ["edit"], "detailCommand": "edit"}]
        });
        sidebar(good.clone()).unwrap();
        for invalid in [
            json!("missing"),
            json!("other:edit"),
            json!("tab"),
            json!({"plugin": "other", "id": "edit"}),
            json!(null),
        ] {
            for member in ITEM_COMMANDS {
                let mut bad = good.clone();
                bad[SIDEBAR_VIEW][0][member] = invalid.clone();
                let error = sidebar(bad).unwrap_err().to_string();
                assert!(
                    error.contains(member) && error.contains("local command"),
                    "{error}"
                );
            }
            for (member, value) in [("commands", json!([invalid])), ("detailCommand", invalid)] {
                let mut bad = good.clone();
                bad[SIDEBAR_ITEM_SECTION][0][member] = value;
                let error = sidebar(bad).unwrap_err().to_string();
                assert!(
                    error.contains(member) && error.contains("local command"),
                    "{error}"
                );
            }
        }
        for arg in ["", "a.b", "a b", &"k".repeat(41)] {
            let mut bad = good.clone();
            bad[SIDEBAR_VIEW][0]["itemArg"] = json!(arg);
            assert!(sidebar(bad).unwrap_err().to_string().contains("itemArg"));
            let mut bad = good.clone();
            bad[COMMAND][1]["fields"][0]["key"] = json!(arg);
            assert!(sidebar(bad)
                .unwrap_err()
                .to_string()
                .contains("argument key"));
        }
        for label in ["", " A", "a\nb", &"a".repeat(61)] {
            for (kind, index, member) in [
                (SIDEBAR_ITEM_SECTION, 0, "title"),
                (SIDEBAR_VIEW, 0, "label"),
                (COMMAND, 1, "label"),
            ] {
                let mut bad = good.clone();
                bad[kind][index][member] = json!(label);
                assert!(sidebar(bad).unwrap_err().to_string().contains(member));
            }
        }
    }

    #[test]
    fn item_sections_are_bounded_and_need_api_1_5() {
        let tabs = |count: usize, commands: usize| {
            let sections: Vec<_> = (0..count).map(|i| json!({
                "id": format!("tab-{i}"), "title": "é".repeat(60), "commands": vec!["edit"; commands]
            })).collect();
            json!({"command": [{"id": "edit"}], "sidebar.itemSection": sections})
        };
        sidebar(tabs(6, 12)).unwrap();
        for invalid in [tabs(7, 1), tabs(1, 13), tabs(1, 0)] {
            assert!(matches!(sidebar(invalid), Err(ManifestError::Invalid(_))));
        }
        let mut written = with("contributes", tabs(1, 1));
        written["hostApi"] = json!("~1.4");
        let read = |value: &Value| Manifest::read(value.to_string().as_bytes(), None, SIDEBAR_HOST);
        assert!(matches!(read(&written), Err(ManifestError::Unsupported(_))));
        written["contributes"][SIDEBAR_ITEM_SECTION][0]["optional"] = json!(true);
        let old = read(&written).unwrap();
        assert!(old
            .contributions
            .iter()
            .any(|c| c.kind == SIDEBAR_ITEM_SECTION && !c.available));
    }

    /// Every member the package format has.
    fn echo() -> Value {
        json!({
            "id": "echo",
            "version": "0.2.0",
            "hostApi": "^1.0",
            "minApp": "1.4.0",
            "dataSchema": 1,
            "obligationKinds": ["forget"],
            "backend": { "kind": "exe", "entry": "backend/echo.exe" },
            "permissions": ["ui", "chat.events:text"],
            "contributes": {
                "settings.page": [{
                    "id": "main",
                    "label": "Echo",
                    "description": "Says it again",
                    "fields": [{ "key": "volume", "type": "number", "default": 0.5 }],
                }],
                "composer.action": [{
                    "id": "toggle",
                    "optional": true,
                    "icon": "waves",
                    "roles": ["writer"],
                }],
            },
            "activation": ["chat.enabled"],
            "locales": ["en"],
            "stateCapMb": 16,
            "migrateTimeoutSec": 30,
        })
    }

    fn with(member: &str, value: Value) -> Value {
        let mut manifest = echo();
        manifest[member] = value;
        manifest
    }

    fn read(manifest: &Value) -> Result<Manifest, ManifestError> {
        Manifest::read(manifest.to_string().as_bytes(), None, HOST)
    }

    /// The refusal of `manifest`, which must be of the kind `expected` builds.
    fn refusal(manifest: &Value, host: Host, expected: fn(String) -> ManifestError) -> String {
        let error = Manifest::read(manifest.to_string().as_bytes(), None, host).unwrap_err();
        let text = error.to_string();
        assert_eq!(error, expected(text.clone()), "{manifest}");
        text
    }

    #[test]
    fn a_manifest_with_every_planned_member_is_read() {
        let manifest = read(&echo()).unwrap();
        assert_eq!(manifest.id.to_string(), "echo");
        assert_eq!(manifest.version, Version::new(0, 2, 0));
        assert_eq!(manifest.api, ApiVersion(1, 1));
        assert_eq!(manifest.backend.kind, BackendKind::Exe);
        assert_eq!(
            manifest.permissions,
            BTreeSet::from([Permission::Ui, Permission::ChatEvents])
        );
        let contributions: BTreeSet<_> = manifest
            .contributions
            .iter()
            .map(|entry| (entry.kind.as_str(), entry.id.as_str(), entry.available))
            .collect();
        assert_eq!(
            contributions,
            BTreeSet::from([
                ("composer.action", "toggle", true),
                ("settings.page", "main", true)
            ])
        );
    }

    #[test]
    fn a_contribution_keeps_its_descriptor_as_it_was_written() {
        let written = echo();
        let manifest = read(&written).unwrap();
        for entry in &manifest.contributions {
            let descriptors = written["contributes"][&entry.kind].as_array().unwrap();
            let descriptor = descriptors
                .iter()
                .find(|descriptor| descriptor["id"] == entry.id.as_str())
                .unwrap();
            assert_eq!(&entry.descriptor, descriptor);
        }
        let of = |id: &str| {
            let entry = manifest.contributions.iter().find(|entry| entry.id == id);
            &entry.unwrap().descriptor
        };
        let page = of("main");
        assert_eq!(page["label"], "Echo");
        assert_eq!(page["fields"][0]["default"], 0.5);
        let action = of("toggle");
        assert_eq!(action["optional"], true);
        assert_eq!(action["roles"], json!(["writer"]));

        // One of a type this app does not have keeps its own as well.
        let manifest = read(&with(
            "contributes",
            json!({ "side.panel": [{ "id": "panel", "optional": true, "label": "Side" }] }),
        ))
        .unwrap();
        assert_eq!(manifest.contributions[0].descriptor["label"], "Side");

        // A member written twice has no one value to keep.
        let twice =
            written
                .to_string()
                .replacen(r#""icon":"waves""#, r#""icon":"waves","icon":"moon""#, 1);
        assert_ne!(twice, written.to_string());
        let error = Manifest::read(twice.as_bytes(), None, HOST).unwrap_err();
        assert!(
            matches!(&error, ManifestError::Invalid(text) if text.contains("icon")),
            "{error:?}"
        );
    }

    #[test]
    fn install_terms_require_local_files_and_bounded_summaries() {
        let terms = json!({"en":"Read before use.", "es":"Leer antes de usar.", "files":["docs/LICENSE.md"]});
        read(&with("installTerms", terms.clone())).unwrap();
        for bad in [
            Value::Null,
            json!([terms["en"], terms["es"], terms["files"]]),
            json!({"en":"x","es":"y","files":[]}),
            json!({"en":"x","es":"y","files":["../outside.txt"]}),
            json!({"en":"x","es":"y","files":["x","x"]}),
            json!({"en":"x","files":["LICENSE"]}),
            json!({"en":"x","es":"y","files":["LICENSE"],"url":"x"}),
            json!({"en":"x\nInstall","es":"y","files":["LICENSE"]}),
            json!({"en":"x","es":"x".repeat(321),"files":["LICENSE"]}),
        ] {
            assert!(read(&with("installTerms", bad.clone())).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_name_and_a_description_are_one_bounded_line_each() {
        let manifest = read(&echo()).unwrap();
        assert_eq!((manifest.name, manifest.description), (None, None));
        let mut named = with("name", json!("Echo Chamber"));
        named["description"] = json!("Says it again.");
        let manifest = read(&named).unwrap();
        assert_eq!(manifest.name.as_deref(), Some("Echo Chamber"));
        assert_eq!(manifest.description.as_deref(), Some("Says it again."));
        read(&with("name", json!("é".repeat(64)))).unwrap();
        read(&with("description", json!("d".repeat(200)))).unwrap();
        for name in [
            json!(""),
            json!("  "),
            json!(" Echo"),
            json!("Echo\nChamber"),
            json!("Echo\u{7}"),
            json!("n".repeat(65)),
        ] {
            let error = refusal(&with("name", name), HOST, ManifestError::Invalid);
            assert!(error.contains("name"), "{error}");
        }
        // Anything but a text is no manifest at all.
        refusal(&with("name", json!(7)), HOST, ManifestError::Invalid);
        refusal(
            &with("description", json!(["a"])),
            HOST,
            ManifestError::Invalid,
        );
        for description in [json!("line\nline"), json!("d".repeat(201))] {
            let error = refusal(
                &with("description", description),
                HOST,
                ManifestError::Invalid,
            );
            assert!(error.contains("description"), "{error}");
        }
    }

    #[test]
    fn a_manifest_may_leave_out_what_it_does_not_use() {
        let manifest = read(&json!({
            "id": "echo",
            "version": "0.2.0",
            "hostApi": "1",
            "minApp": "1.0.0",
            "dataSchema": 1,
            "backend": { "kind": "node", "entry": "backend/main.mjs" },
        }))
        .unwrap();
        assert!(manifest.permissions.is_empty());
        assert!(manifest.contributions.is_empty());

        for member in [
            "id",
            "version",
            "hostApi",
            "minApp",
            "dataSchema",
            "backend",
        ] {
            let mut manifest = echo();
            manifest.as_object_mut().unwrap().remove(member);
            let error = refusal(&manifest, HOST, ManifestError::Invalid);
            assert!(error.contains(member), "{error}");
        }
    }

    #[test]
    fn only_a_slug_that_can_name_a_folder_is_an_id() {
        let longest = "a".repeat(32);
        for id in ["echo", "a", "0", "echo-2", "console", &longest] {
            assert_eq!(read(&with("id", json!(id))).unwrap().id.to_string(), id);
        }
        let too_long = "a".repeat(33);
        for id in [
            "", "Echo", "echo ", "echo.b", "echo_b", "echo/b", "..", "эхо", "con", "nul", "com1",
            &too_long,
        ] {
            refusal(&with("id", json!(id)), HOST, ManifestError::Invalid);
        }
        refusal(&with("id", json!(7)), HOST, ManifestError::Invalid);
    }

    #[test]
    fn audit_l_5_regression() {
        let version = format!("1.0.0+{}", "a".repeat(58));
        read(&with("version", json!(version))).unwrap();
        refusal(
            &with("version", json!(format!("{version}b"))),
            HOST,
            ManifestError::Invalid,
        );
    }

    #[test]
    fn a_version_is_a_whole_semantic_version() {
        for version in ["1.0.0", "1.0.0-rc.1", "1.0.0+build.5"] {
            read(&with("version", json!(version))).unwrap();
        }
        for version in ["", "1", "1.0", "v1.0.0", "01.0.0", "1.0.0 ", "../1.0.0"] {
            refusal(
                &with("version", json!(version)),
                HOST,
                ManifestError::Invalid,
            );
        }
    }

    #[test]
    fn an_installed_package_must_be_who_the_registry_says() {
        let echo_id = PluginId::parse("echo").unwrap();
        let other_id = PluginId::parse("echo-b").unwrap();
        let version = Version::new(0, 2, 0);
        let bytes = echo().to_string();
        let read = |id: &PluginId, version: &Version| {
            Manifest::read(bytes.as_bytes(), Some((id, version)), HOST).map(|_| ())
        };

        assert_eq!(read(&echo_id, &version), Ok(()));
        for (id, version) in [
            (&other_id, version.clone()),
            (&echo_id, Version::new(0, 2, 1)),
            (&echo_id, Version::parse("0.2.0-rc.1").unwrap()),
            (&echo_id, Version::parse("0.2.0+other").unwrap()),
        ] {
            let error = read(id, &version).unwrap_err();
            let text = error.to_string();
            assert_eq!(error, ManifestError::WrongIdentity(text.clone()));
            assert!(text.contains("echo 0.2.0"), "{text}");
            assert!(text.contains(&format!("{id} {version}")), "{text}");
        }
    }

    #[test]
    fn a_backend_entry_stays_inside_the_backend_folder() {
        let backend =
            |kind: &str, entry: &str| with("backend", json!({ "kind": kind, "entry": entry }));
        for (kind, entry) in [
            ("exe", "backend/echo.exe"),
            ("exe", "backend/win-x64/Echo_1.0.exe"),
            ("node", "backend/main.js"),
            ("node", "backend/dist/main.cjs"),
            ("node", "backend/main.mjs"),
        ] {
            read(&backend(kind, entry)).unwrap();
        }
        for entry in [
            "",
            "echo.exe",
            "backend",
            "backend/",
            "backend/.exe",
            "/backend/echo.exe",
            "./backend/echo.exe",
            "Backend/echo.exe",
            "backend2/echo.exe",
            "ui/echo.exe",
            "../backend/echo.exe",
            "backend/../echo.exe",
            "backend/../../other/backend/echo.exe",
            "backend/./echo.exe",
            "backend/.../echo.exe",
            "backend//echo.exe",
            "backend\\echo.exe",
            "backend/..\\echo.exe",
            "C:/backend/echo.exe",
            "backend/C:/echo.exe",
            "\\\\server\\share\\echo.exe",
            "//server/share/echo.exe",
            "\\\\?\\C:\\echo.exe",
            "backend/echo.exe:stream",
            "backend/note.txt:echo.exe",
            "backend/ECHOLO~1.exe",
            "backend/%TEMP%/echo.exe",
            "backend/nul.exe",
            "backend/CON/echo.exe",
            "backend/dir./echo.exe",
            "backend/dir /echo.exe",
            "backend/echo.exe.",
            "backend/echo.exe ",
            "backend/echo\n.exe",
            "backend/echo\0.exe",
            "backend/эхо.exe",
        ] {
            refusal(&backend("exe", entry), HOST, ManifestError::Invalid);
        }
    }

    #[test]
    fn a_backend_is_one_of_the_known_kinds_and_its_file_fits() {
        for backend in [
            json!({ "kind": "exe", "entry": "backend/main.js" }),
            json!({ "kind": "exe", "entry": "backend/echo.bat" }),
            json!({ "kind": "exe", "entry": "backend/echo" }),
            json!({ "kind": "node", "entry": "backend/echo.exe" }),
            json!({ "kind": "node", "entry": "backend/main.ts" }),
            json!({ "kind": "python", "entry": "backend/main.py" }),
            json!({ "kind": "exe" }),
            json!({ "entry": "backend/echo.exe" }),
            json!({ "kind": "exe", "entry": "backend/echo.exe", "args": ["--debug"] }),
            json!(["exe", "backend/echo.exe"]),
            json!("backend/echo.exe"),
        ] {
            refusal(&with("backend", backend), HOST, ManifestError::Invalid);
        }
    }

    #[test]
    fn a_backend_is_a_real_file_of_its_package() {
        let folder = tempfile::tempdir().unwrap();
        let package = folder.path().join("package");
        let backend = read(&echo()).unwrap().backend;
        fs::create_dir_all(package.join("backend")).unwrap();
        let missing = backend.locate(&package).unwrap_err();
        assert!(missing.contains("backend/echo.exe"), "{missing}");

        let entry = package.join("backend").join("echo.exe");
        fs::write(&entry, "synthetic").unwrap();
        assert_eq!(backend.locate(&package), Ok(entry.clone()));

        fs::remove_file(&entry).unwrap();
        fs::create_dir(&entry).unwrap();
        assert!(backend.locate(&package).unwrap_err().contains("not a file"));
    }

    #[cfg(windows)]
    #[test]
    fn a_backend_behind_a_junction_is_refused() {
        let folder = tempfile::tempdir().unwrap();
        let package = folder.path().join("package");
        let elsewhere = folder.path().join("elsewhere");
        fs::create_dir_all(&package).unwrap();
        fs::create_dir_all(&elsewhere).unwrap();
        fs::write(elsewhere.join("echo.exe"), "synthetic").unwrap();
        let linked = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(package.join("backend"))
            .arg(&elsewhere)
            .output()
            .unwrap();
        assert!(linked.status.success(), "{linked:?}");
        assert!(package.join("backend/echo.exe").is_file());

        let error = read(&echo()).unwrap().backend.locate(&package).unwrap_err();
        assert!(error.contains("link or junction"), "{error}");
    }

    #[test]
    fn the_newest_host_api_both_sides_have_is_agreed() {
        let agreed = |wanted: &str, api: &[ApiVersion]| {
            let mut manifest = with("hostApi", json!(wanted));
            manifest["permissions"] = json!([]);
            let host = Host { api, ..HOST };
            Manifest::read(manifest.to_string().as_bytes(), None, host).map(|read| read.api)
        };
        let (v1, v2) = (ApiVersion(1, 4), ApiVersion(2, 0));
        assert_eq!(agreed("^1.0", &[v1]), Ok(v1));
        assert_eq!(agreed("1.4", &[v1]), Ok(v1));
        assert_eq!(agreed(">=1.2, <3", &[v1, v2]), Ok(v2));
        assert_eq!(agreed(">=1.2, <3", &[v2, v1]), Ok(v2));
        // A host that already speaks 2 still serves a plugin made for 1.
        assert_eq!(agreed("^1.0", &[v1, v2]), Ok(v1));

        for (wanted, api) in [
            ("^1.5", [v1].as_slice()),
            ("~1.3", &[v1]),
            ("^2", &[v1]),
            ("^1", &[v2]),
            ("^3", &[v1, v2]),
            ("*", &[]),
        ] {
            let host = Host { api, ..HOST };
            let error = refusal(
                &with("hostApi", json!(wanted)),
                host,
                ManifestError::Incompatible,
            );
            assert!(error.contains(wanted), "{error}");
            for version in api {
                assert!(error.contains(&version.to_string()), "{error}");
            }
        }
        for wanted in ["", "one", "1.x.y.z", "^1.0 || ^2.0"] {
            refusal(
                &with("hostApi", json!(wanted)),
                HOST,
                ManifestError::Invalid,
            );
        }
    }

    #[test]
    fn the_oldest_host_api_a_plugin_takes_is_read_beside_the_agreed_one() {
        // The app's list is in no order, and neither end of it is assumed.
        let served = [2, 4, 0, 3, 1].map(|minor| ApiVersion(1, minor));
        for (wanted, oldest, agreed) in [
            ("^1.0", 0, 4),
            ("^1.3", 3, 4),
            ("~1.2", 2, 2),
            (">=1.1, <1.4", 1, 3),
            ("^1.4", 4, 4),
        ] {
            let mut manifest = with("hostApi", json!(wanted));
            manifest["permissions"] = json!([]);
            let host = Host {
                api: &served,
                ..HOST
            };
            let read = Manifest::read(manifest.to_string().as_bytes(), None, host).unwrap();
            assert_eq!(
                (read.oldest_api, read.api),
                (ApiVersion(1, oldest), ApiVersion(1, agreed)),
                "{wanted}"
            );
        }
    }

    #[test]
    fn an_app_older_than_the_plugin_needs_is_named() {
        for min_app in ["0.9.0", "1.4.0", "1.4.0-rc.1", "1.4.0+build"] {
            read(&with("minApp", json!(min_app))).unwrap();
        }
        for min_app in ["1.4.1", "1.5.0-rc.1", "2.0.0"] {
            let error = refusal(
                &with("minApp", json!(min_app)),
                HOST,
                ManifestError::Incompatible,
            );
            assert!(
                error.contains(min_app) && error.contains("1.4.0"),
                "{error}"
            );
        }
        // A preview of the wanted version is still older than it.
        let preview = Version::parse("1.4.0-rc.1").unwrap();
        let host = Host {
            app: &preview,
            ..HOST
        };
        refusal(&echo(), host, ManifestError::Incompatible);
        refusal(&with("minApp", json!("1.4")), HOST, ManifestError::Invalid);
    }

    #[test]
    fn a_manifest_made_for_a_newer_app_is_incompatible_not_broken() {
        let mut manifest = with("hostApi", json!("^9.0"));
        manifest["backend"] = json!([{ "kind": "wasm" }]);
        manifest["sandbox"] = json!(true);
        refusal(&manifest, HOST, ManifestError::Incompatible);
        // The same members under an API this app has are a mistake.
        manifest["hostApi"] = json!("^1.0");
        refusal(&manifest, HOST, ManifestError::Invalid);
    }

    #[test]
    fn an_unknown_contribution_is_refused_unless_it_is_optional() {
        let contributes = |entries: Value| with("contributes", entries);
        let error = refusal(
            &contributes(json!({ "side.panel": [{ "id": "panel" }] })),
            HOST,
            ManifestError::Unsupported,
        );
        assert!(
            error.contains("side.panel") && error.contains("panel"),
            "{error}"
        );
        refusal(
            &contributes(json!({ "side.panel": [{ "id": "panel", "optional": false }] })),
            HOST,
            ManifestError::Unsupported,
        );
        // One optional entry does not cover a required one beside it.
        refusal(
            &contributes(json!({
                "side.panel": [{ "id": "a", "optional": true }, { "id": "b" }]
            })),
            HOST,
            ManifestError::Unsupported,
        );

        let manifest = read(&contributes(json!({
            "side.panel": [{ "id": "panel", "optional": true }],
            "settings.page": [{ "id": "main" }],
        })))
        .unwrap();
        let unavailable: Vec<_> = manifest
            .contributions
            .iter()
            .filter(|entry| !entry.available)
            .map(|entry| (entry.kind.as_str(), entry.id.as_str()))
            .collect();
        assert_eq!(unavailable, [("side.panel", "panel")]);
        assert_eq!(manifest.contributions.len(), 2);

        // A host that can show nothing takes no required contribution.
        let host = Host {
            contributions: &[],
            ..HOST
        };
        refusal(&echo(), host, ManifestError::Unsupported);
    }

    #[test]
    fn a_contribution_needs_an_id_of_its_own_and_the_right_shape() {
        for entries in [
            json!({ "settings.page": [{ "id": "main" }, { "id": "main" }] }),
            json!({ "settings.page": [{ "id": "a" }], "composer.action": [{ "id": "a" }] }),
            json!({ "settings.page": [{ "id": "Main" }] }),
            json!({ "settings.page": [{ "id": "" }] }),
            json!({ "settings.page": [{}] }),
            json!({ "settings.page": [{ "id": "main", "optional": "yes" }] }),
            json!({ "settings.page": [["main", true]] }),
            json!({ "settings.page": { "id": "main" } }),
            json!([{ "id": "main" }]),
            json!(null),
        ] {
            refusal(&with("contributes", entries), HOST, ManifestError::Invalid);
        }
    }

    #[test]
    fn a_permission_outside_the_agreed_api_is_refused() {
        let read_on = |permission: &str, api: ApiVersion| {
            let manifest = with("permissions", json!([permission])).to_string();
            let host = Host {
                api: &[api],
                ..HOST
            };
            Manifest::read(manifest.as_bytes(), None, host).map(|read| read.permissions)
        };
        // Listed here once more: names taken from the table alone would hide a
        // slip in one of its rows.
        let since_1_0 = [
            "ui",
            "chat.events:text",
            "chat.message:read",
            "device.audio",
            "network",
            "process.spawn",
            "background",
        ];
        let since_1_1 = ["chat.input"];
        let since_1_2 = ["chat.history:read", "chat.send", "notify"];
        for (minor, names) in [(0, &since_1_0[..]), (1, &since_1_1), (2, &since_1_2)] {
            for name in names {
                let (permission, _) = Permission::parse(name).unwrap();
                for served in 0..=3 {
                    let read = read_on(name, ApiVersion(1, served));
                    if served >= minor {
                        assert_eq!(read, Ok(BTreeSet::from([permission])));
                    } else {
                        let error = read.unwrap_err();
                        assert!(
                            matches!(&error, ManifestError::Unsupported(text) if text.contains(name)),
                            "{error}"
                        );
                    }
                }
                // A new major has nothing until a row says so.
                read_on(name, ApiVersion(2, 5)).unwrap_err();
            }
        }
        let listed = since_1_0.len() + since_1_1.len() + since_1_2.len();
        for name in ["decoration.render", "decoration.completion"] {
            assert_eq!(Permission::parse(name).unwrap().1, ApiVersion(1, 6));
            read_on(name, ApiVersion(1, 5)).unwrap_err();
            read_on(name, ApiVersion(1, 6)).unwrap_err();
        }
        read_on("chat.send:activity", ApiVersion(1, 4)).unwrap_err();
        read_on("chat.send:activity", ApiVersion(1, 5)).unwrap();
        assert_eq!(listed + 3, Permission::ALL.len());

        for name in ["", "UI", "chat.events", "chat.*", "operator"] {
            refusal(
                &with("permissions", json!([name])),
                HOST,
                ManifestError::Unsupported,
            );
        }
        refusal(
            &with("permissions", json!("ui")),
            HOST,
            ManifestError::Invalid,
        );
    }

    #[test]
    fn a_file_that_is_not_one_plain_manifest_is_refused() {
        let echo = echo().to_string();
        let twice = |member: &str| echo.replacen('{', &format!("{{{member},"), 1);
        for bytes in [
            String::new(),
            "null".into(),
            "[]".into(),
            // Every member by position, as a derived reader would take it.
            r#"["echo","0.2.0","^1.0","1.4.0",{"kind":"exe","entry":"backend/echo.exe"},[],{},1]"#
                .into(),
            format!("[{echo}]"),
            format!("{echo}{echo}"),
            echo[..echo.len() - 1].to_string(),
            twice(r#""id":"echo-b""#),
            twice(r#""hostApi":"*""#),
            twice(r#""permissions":[]"#),
            twice(r#""unknown":1"#),
            echo.replace(
                r#""contributes":{"#,
                r#""contributes":{"settings.page":[],"#,
            ),
        ] {
            let error = Manifest::read(bytes.as_bytes(), None, HOST).unwrap_err();
            assert!(
                matches!(error, ManifestError::Invalid(_)),
                "{bytes}: {error:?}"
            );
        }
        for (member, value) in [
            ("dataSchema", json!(1.5)),
            ("dataSchema", json!(-1)),
            ("obligationKinds", json!("forget")),
            ("activation", json!([1])),
            ("locales", json!({})),
            ("stateCapMb", json!("16")),
            ("migrateTimeoutSec", json!([])),
        ] {
            refusal(&with(member, value), HOST, ManifestError::Invalid);
        }
    }

    #[test]
    fn a_manifest_over_the_size_limit_is_not_parsed() {
        let mut bytes = echo().to_string().into_bytes();
        bytes.resize(MAX_MANIFEST_BYTES, b' ');
        Manifest::read(&bytes, None, HOST).unwrap();
        bytes.push(b' ');
        let error = Manifest::read(&bytes, None, HOST).unwrap_err();
        assert!(error.to_string().contains("65537 bytes"), "{error}");
    }

    const WORKBENCH_HOST: Host<'static> = Host {
        app: &APP,
        api: &[ApiVersion(1, 6), ApiVersion(1, 7)],
        contributions: &[
            COMMAND,
            SETTINGS,
            COLLECTION,
            SIDEBAR_VIEW,
            SIDEBAR_ITEM_SECTION,
        ],
    };

    /// A package whose contributions name commands and collections wherever
    /// they can.
    fn workbench() -> Value {
        let item = json!({ "key": "item", "type": "string", "required": true });
        let mut manifest = with(
            "contributes",
            json!({
                "settings.schema": [{ "id": "settings", "fields": [
                    { "key": "pick", "type": "select", "optionsCommand": "options",
                      "saveCommand": "save", "saveArgKey": "item", "manageCollectionId": "items" }] }],
                "collection": [{ "id": "items", "label": "Items", "singularLabel": "item",
                    "itemArg": "item", "listCommand": "options", "createCommand": "create",
                    "deleteCommand": "save",
                    "actions": [{ "id": "use", "label": "Use", "command": "save",
                        "mode": "instant" }],
                    "children": { "label": "Parts", "singularLabel": "part",
                        "listCommand": "options", "parentArg": "item", "createCommand": "create",
                        "deleteCommand": "save", "deleteArg": "item",
                        "previewCommand": "save", "previewArg": "item" } }],
                "sidebar.itemSection": [{ "id": "tab", "title": "Tab", "detailCommand": "options",
                    "binding": { "label": "Item", "optionsCommand": "options", "valueKey": "item",
                        "saveCommand": "save", "saveArgKey": "item" },
                    "quickActions": [{ "command": "create", "label": "New" }],
                    "manageLink": { "label": "All", "collectionId": "items" } }],
                "command": [
                    { "id": "options" },
                    { "id": "save", "fields": [item, { "key": "to", "type": "string" }] },
                    { "id": "create", "fields": [
                        { "key": "name", "type": "string", "required": true },
                        { "key": "like", "type": "select", "optionsCommand": "options" }] },
                ],
            }),
        );
        manifest["hostApi"] = json!("^1.7");
        manifest
    }

    fn at(pointer: &str, value: Value) -> Value {
        let mut manifest = workbench();
        let (owner, member) = pointer.rsplit_once('/').unwrap();
        let owner = manifest["contributes"].pointer_mut(owner).unwrap();
        owner.as_object_mut().unwrap().insert(member.into(), value);
        manifest
    }

    fn take(manifest: &Value) -> Manifest {
        Manifest::read(manifest.to_string().as_bytes(), None, WORKBENCH_HOST)
            .unwrap_or_else(|error| panic!("{error}: {manifest}"))
    }

    #[test]
    fn what_1_7_members_name_is_in_the_same_package() {
        take(&workbench());
        for pointer in [
            "/settings.schema/0/fields/0/optionsCommand",
            "/settings.schema/0/fields/0/saveCommand",
            "/command/2/fields/1/optionsCommand",
            "/collection/0/listCommand",
            "/collection/0/createCommand",
            "/collection/0/deleteCommand",
            "/collection/0/actions/0/command",
            "/collection/0/children/listCommand",
            "/collection/0/children/createCommand",
            "/collection/0/children/deleteCommand",
            "/collection/0/children/previewCommand",
            "/sidebar.itemSection/0/detailCommand",
            "/sidebar.itemSection/0/binding/optionsCommand",
            "/sidebar.itemSection/0/binding/saveCommand",
            "/sidebar.itemSection/0/quickActions/0/command",
        ] {
            // One nobody declared, and one that is no command.
            for id in ["missing", "items"] {
                let wrong = at(pointer, json!(id));
                let error = refusal(&wrong, WORKBENCH_HOST, ManifestError::Invalid);
                let (_, member) = pointer.rsplit_once('/').unwrap();
                assert!(
                    error.contains(&format!("{member} must name a local command")),
                    "{pointer}: {error}"
                );
            }
        }
        for pointer in [
            "/settings.schema/0/fields/0/manageCollectionId",
            "/sidebar.itemSection/0/manageLink/collectionId",
        ] {
            for id in ["missing", "save"] {
                let wrong = at(pointer, json!(id));
                let error = refusal(&wrong, WORKBENCH_HOST, ManifestError::Invalid);
                assert!(
                    error.contains("must name a local collection"),
                    "{pointer}: {error}"
                );
            }
        }
        let wrong = at("/settings.schema/0/fields/0/saveArgKey", json!("other"));
        let error = refusal(&wrong, WORKBENCH_HOST, ManifestError::Invalid);
        assert!(error.contains("saveArgKey"), "{error}");
        // An agreement without these members looks for nothing they name.
        let mut older = at("/command/2/fields/1/optionsCommand", json!("missing"));
        older["hostApi"] = json!("~1.6");
        let contributes = older["contributes"].as_object_mut().unwrap();
        contributes.remove(COLLECTION);
        contributes.remove(SIDEBAR_ITEM_SECTION);
        assert_eq!(take(&older).api, ApiVersion(1, 6));
    }

    #[test]
    fn an_action_without_a_form_has_all_its_command_requires() {
        let action = |more: Value| {
            let mut action = json!({ "id": "use", "label": "Use", "command": "save",
                "mode": "instant" });
            let members = more.as_object().unwrap().clone();
            action.as_object_mut().unwrap().extend(members);
            at("/collection/0/actions", json!([action]))
        };
        for covered in [
            json!({}),
            json!({ "argKey": "item" }),
            json!({ "argKey": "to", "fixedArgs": { "item": "all" } }),
            json!({ "command": "create", "fixedArgs": { "name": "New" } }),
            json!({ "command": "create", "argKey": "name" }),
            json!({ "command": "options" }),
            // A form asks for what is missing.
            json!({ "command": "create", "mode": "dialog" }),
        ] {
            take(&action(covered));
        }
        for (open, key) in [
            (json!({ "argKey": "to" }), "item"),
            (json!({ "command": "create" }), "name"),
            (
                json!({ "command": "create", "fixedArgs": { "like": "a" } }),
                "name",
            ),
            // The title only fills in a form.
            (
                json!({ "command": "create", "seedTitleArg": "name" }),
                "name",
            ),
        ] {
            let error = refusal(&action(open), WORKBENCH_HOST, ManifestError::Invalid);
            assert!(
                error.contains(&format!("required field \"{key}\"")),
                "{error}"
            );
        }
    }

    #[test]
    fn collections_are_bounded_and_need_api_1_7() {
        let collections = |count: usize, optional: bool| {
            let entries: Vec<_> = (0..count)
                .map(|at| {
                    json!({ "id": format!("items-{at}"), "label": "Items", "singularLabel": "item",
                    "itemArg": "item", "listCommand": "list", "optional": optional })
                })
                .collect();
            let mut manifest = with(
                "contributes",
                json!({ "command": [{ "id": "list" }], "collection": entries }),
            );
            manifest["hostApi"] = json!("^1.6");
            manifest
        };
        let available = |manifest: &Value| -> Vec<bool> {
            let manifest = take(manifest);
            let collections = manifest.contributions.iter();
            collections
                .filter(|entry| entry.kind == COLLECTION)
                .map(|entry| entry.available)
                .collect()
        };
        assert_eq!(
            available(&collections(MAX_COLLECTIONS, false)),
            [true; MAX_COLLECTIONS]
        );
        let error = refusal(
            &collections(MAX_COLLECTIONS + 1, false),
            WORKBENCH_HOST,
            ManifestError::Invalid,
        );
        assert!(error.contains("at most 4 collection"), "{error}");

        let mut older = collections(1, false);
        older["hostApi"] = json!("~1.6");
        let error = refusal(&older, WORKBENCH_HOST, ManifestError::Unsupported);
        assert!(error.contains("requires host API 1.7"), "{error}");
        let mut older = collections(1, true);
        older["hostApi"] = json!("~1.6");
        assert_eq!(available(&older), [false]);
    }

    #[test]
    fn a_section_without_commands_needs_a_binding_and_api_1_7() {
        let section = "/sidebar.itemSection/0/commands";
        take(&at(section, json!(["create"])));
        for commands in [
            json!([]),
            json!(null),
            json!(["missing"]),
            json!(vec!["create"; 13]),
        ] {
            let error = refusal(
                &at(section, commands),
                WORKBENCH_HOST,
                ManifestError::Invalid,
            );
            assert!(error.contains("commands"), "{error}");
        }
        let mut older = workbench();
        older["hostApi"] = json!("~1.6");
        older["contributes"][COLLECTION][0]["optional"] = json!(true);
        let error = refusal(&older, WORKBENCH_HOST, ManifestError::Invalid);
        assert!(error.contains("expected 1 to 12 commands"), "{error}");
        older["contributes"][SIDEBAR_ITEM_SECTION][0]["commands"] = json!(["create"]);
        take(&older);
    }
}
