//! Decorations belong to one serving backend. The plugin lock protects both
//! the pending revision and the published one. No package or pipe I/O runs
//! inside that lock.
use super::super::decoration_pack::{self, PackError, ValidatedPack};
use super::super::types::{is_file_slug, Permission};
use super::*;
use serde::Deserialize;
use tokio::sync::watch;
use tokio::time::Instant as Tick;

pub(crate) use super::super::decoration_pack::ResourceKind;

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(crate) struct Key {
    pub plugin_id: String,
    pub contribution_id: String,
    pub activation_id: String,
    pub revision: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct Controls {
    atmosphere: bool,
    surface_decoration: bool,
    avatar_decoration: bool,
    rare_scenes: bool,
    intensity: f64,
    min_minutes: u8,
    max_minutes: u8,
    sound_enabled: bool,
    volume: f64,
}

impl Default for Controls {
    fn default() -> Self {
        Self {
            atmosphere: true,
            surface_decoration: true,
            avatar_decoration: true,
            rare_scenes: true,
            intensity: 0.5,
            min_minutes: 5,
            max_minutes: 10,
            sound_enabled: false,
            volume: 0.5,
        }
    }
}

pub(crate) fn contributes(manifest: &Manifest) -> bool {
    manifest.permissions.contains(&Permission::DecorationRender)
}

fn valid_option_list(field: &Value) -> bool {
    let mut choices = BTreeSet::new();
    field["options"].as_array().is_some_and(|list| {
        !list.is_empty()
            && list.iter().all(|item| {
                item.as_object().is_some_and(|members| members.len() == 2)
                    && item["value"].as_str().is_some_and(|v| choices.insert(v))
                    && descriptors::check_line("label", &item["label"], 80).is_ok()
            })
    })
}

fn check_field(api: ApiVersion, key: &str, field: &Value, completion: bool) -> Result<(), String> {
    let kind = field["type"].as_str().ok_or("Missing setting type")?;
    let expected = match key {
        "soundEnabled" | "atmosphere" | "surfaceDecoration" | "avatarDecoration" | "rareScenes" => {
            "boolean"
        }
        "volume" | "intensity" | "minMinutes" | "maxMinutes" => "number",
        _ => kind,
    };
    let allowed = |member: &str| match member {
        "key" | "type" | "default" | "label" | "group" | "description" | "visibleWhen" => true,
        "min" | "max" | "step" => kind == "number",
        "control" | "displayFormat" | "unit" => {
            kind == "number" && api.includes(descriptors::WORKBENCH_SINCE)
        }
        "options" => kind == "select",
        "placeholder" => kind == "string",
        _ => false,
    };
    if kind != expected
        || !field
            .as_object()
            .is_some_and(|m| m.keys().all(|name| allowed(name)))
        || !descriptors::takes(field, &field["default"])
        || ["label", "description", "placeholder"].iter().any(|name| {
            field
                .get(*name)
                .is_some_and(|v| descriptors::check_line(name, v, 200).is_err())
        })
        || (kind == "select" && !valid_option_list(field))
        || ["min", "max", "step"]
            .iter()
            .any(|name| field.get(*name).is_some_and(|v| !v.is_number()))
        || field["step"].as_f64().is_some_and(|step| step <= 0.)
        || (key == "soundEnabled"
            && (field["default"] != false || field.get("visibleWhen").is_some()))
        || (completion && key == "volume" && field["default"].as_f64() != Some(0.5))
    {
        return Err(format!("Invalid decoration setting {key}"));
    }
    Ok(())
}

/// Run on defaults alone, on load and on the actual candidate before both
/// the backend check and the write. Unrelated number fields can be fractional.
pub(crate) fn effective(
    manifest: &Manifest,
    stored: &Map<String, Value>,
) -> Result<(Map<String, Value>, Controls), String> {
    let completion = manifest
        .permissions
        .contains(&Permission::DecorationCompletion);
    let mut values = Map::new();
    for page in manifest
        .contributions
        .iter()
        .filter(|item| item.kind == SETTINGS)
    {
        let fields = page.descriptor["fields"]
            .as_array()
            .filter(|_| page.available)
            .ok_or("Unavailable decoration settings")?;
        for field in fields {
            let key = field["key"]
                .as_str()
                .filter(|key| is_arg_key(key))
                .ok_or("Invalid decoration setting key")?;
            if values.len() >= 64 || values.contains_key(key) {
                return Err("Expected at most 64 distinct decoration settings".into());
            }
            check_field(manifest.api, key, field, completion)?;
            let value = stored.get(key).unwrap_or(&field["default"]);
            check_setting(field, value)?;
            values.insert(key.into(), value.clone());
        }
    }
    if stored.keys().any(|key| !values.contains_key(key)) {
        return Err("Undeclared decoration setting".into());
    }
    if completion && (!values.contains_key("soundEnabled") || !values.contains_key("volume")) {
        return Err("Completion sounds require explicit sound and volume settings".into());
    }
    if serde_json::to_vec(&values)
        .map_err(|_| "Invalid settings")?
        .len()
        > 16 * 1024
    {
        return Err("Decoration settings exceed 16 KiB".into());
    }
    let mut controls: Controls = serde_json::from_value(Value::Object(values.clone()))
        .map_err(|_| "Invalid decoration control. Minutes must be whole numbers from 1 to 120.")?;
    if controls.min_minutes == 0
        || controls.max_minutes > 120
        || controls.min_minutes > controls.max_minutes
    {
        return Err("Choose whole minutes from 1 to 120 with minimum at most maximum.".into());
    }
    if !(0.0..=1.0).contains(&controls.intensity) || !(0.0..=1.0).contains(&controls.volume) {
        return Err("Intensity and volume must be between 0 and 1.".into());
    }
    controls.sound_enabled &= completion;
    Ok((values, controls))
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct DecorationError {
    code: &'static str,
    message: &'static str,
}
impl DecorationError {
    pub const DENIED: Self = Self {
        code: "denied",
        message: "Decoration access denied.",
    };
    pub const UNAVAILABLE: Self = Self {
        code: "unavailable",
        message: "Decoration host unavailable.",
    };
    pub const INVALID: Self = Self {
        code: "invalid",
        message: "Invalid decoration request.",
    };
    const STALE: Self = Self {
        code: "stale",
        message: "This decoration is no longer active.",
    };
    const CONFLICT: Self = Self {
        code: "conflict",
        message: "Multiple plugins selected a decoration.",
    };
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DecorationState {
    sequence: String,
    active: Option<Selection>,
    providers: Vec<Provider>,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Selection {
    key: Key,
    pack_id: String,
    next_change_ms: Option<u64>,
    controls: Controls,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Provider {
    plugin_id: String,
    contribution_id: String,
    status: &'static str,
    current_label: Option<String>,
    next_label: Option<String>,
    next_change_ms: Option<u64>,
    message: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Reply {
    key: Key,
    pack_id: Option<String>,
    next_change_ms: Option<u64>,
    current_label: Option<String>,
    next_label: Option<String>,
}

fn plain(label: &str) -> bool {
    label.trim() == label
        && (1..=80).contains(&label.chars().count())
        && !label.chars().any(|c| {
            c.is_control()
                || matches!(c, '<' | '>' | '\u{061c}' | '\u{200e}' | '\u{200f}'
                | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
}

impl Reply {
    fn parse(value: Value, key: &Key, now: u64) -> Option<Self> {
        // Option means nullable, never absent. A struct also accepts a
        // positional sequence, which is not a wire object.
        if value.as_object()?.len() != 5 || !value["key"].is_object() {
            return None;
        }
        let reply: Self = serde_json::from_value(value).ok()?;
        if &reply.key != key
            || reply.pack_id.as_ref().is_some_and(|id| !is_file_slug(id))
            || reply.pack_id.is_some() != reply.current_label.is_some()
            || reply.next_change_ms.is_none() && reply.next_label.is_some()
            || reply
                .next_change_ms
                .is_some_and(|ms| ms <= now || ms > 8_640_000_000_000_000)
            || reply
                .current_label
                .iter()
                .chain(&reply.next_label)
                .any(|label| !plain(label))
        {
            return None;
        }
        Some(reply)
    }
    fn expired(&self, now: u64) -> bool {
        self.next_change_ms.is_some_and(|ms| ms <= now)
    }
}

const RESOLVE_TIMEOUT: &str =
    "The plugin did not select a decoration within 5 seconds. Restart it to retry.";
const PACK_TIMEOUT: &str =
    "Decoration verification exceeded 10 seconds. Restart the plugin to retry.";
const MALFORMED: &str =
    "The plugin returned an invalid decoration selection. Check for a plugin update.";
const BACKEND: &str = "The plugin could not select a decoration. Restart the plugin to retry.";
const INVALID_PACK: &str = "The selected decoration pack is invalid. Check for a plugin update.";
const VERIFY_STOPPED: &str =
    "The decoration verification task stopped. Restart the plugin to retry.";
const EXPIRED: &str = "The plugin repeatedly selected an expired decoration. Restart it to retry.";

fn wall_ms() -> u64 {
    chrono::Utc::now().timestamp_millis().max(0) as u64
}

#[derive(Clone, Copy)]
struct Attempt {
    revision: u64,
    after: Tick,
    retry: bool,
}

/// The watch receiver belongs to exactly one driver. Replacing the attempt
/// wakes it even during I/O. Dropping the sender ends the driver.
pub(super) struct Session {
    activation: u64,
    epoch: Weak<u64>,
    clock: u64,
    approval: Record,
    root: PathBuf,
    contribution: String,
    completion: bool,
    controls: Controls,
    request: watch::Sender<Attempt>,
    last_call: Option<Tick>,
    resolving: bool,
    conflict: bool,
    error: Option<&'static str>,
    tampered: bool,
    current: Option<Reply>,
    pack: Option<Arc<ValidatedPack>>,
}

impl Session {
    fn clear(&mut self) {
        self.current = None;
        self.pack = None;
    }
    fn refresh(&mut self, transition: bool, retry: bool) {
        if self.tampered {
            return;
        }
        self.resolving = true;
        self.error = None;
        let now = Tick::now();
        let after = if transition {
            self.last_call
                .map_or(now, |last| last + Duration::from_secs(1))
        } else {
            now
        };
        self.request.send_replace(Attempt {
            revision: unique(),
            after,
            retry,
        });
    }
    pub(super) fn settings_changed(&mut self, controls: Controls) {
        self.controls = controls;
        self.refresh(false, false);
    }
    fn refuse(&mut self, reason: &'static str) {
        self.clear();
        self.error = Some(reason);
        self.resolving = false;
    }
    fn selects(&self) -> bool {
        self.current.as_ref().is_some_and(|r| r.pack_id.is_some())
    }
    fn selection(&self) -> Option<Selection> {
        if self.conflict {
            return None;
        }
        self.pack.as_ref()?;
        let reply = self.current.as_ref()?;
        Some(Selection {
            key: reply.key.clone(),
            pack_id: reply.pack_id.clone()?,
            next_change_ms: reply.next_change_ms,
            controls: self.controls.clone(),
        })
    }
    fn provider(&self, plugin_id: &str, names: &str) -> Provider {
        let (status, message) = if self.conflict {
            (
                "conflict",
                Some(
                    format!("Disable one of these decoration plugins: {names}")
                        .chars()
                        .take(200)
                        .collect::<String>()
                        .trim_end()
                        .to_owned(),
                ),
            )
        } else if let Some(reason) = self.error {
            ("error", Some(reason.to_string()))
        } else if self.resolving {
            ("resolving", None)
        } else if self.selects() {
            ("active", None)
        } else {
            ("inactive", None)
        };
        let reply = self.current.as_ref().filter(|_| !self.resolving);
        Provider {
            plugin_id: plugin_id.into(),
            contribution_id: self.contribution.clone(),
            status,
            message,
            current_label: reply.and_then(|r| r.current_label.clone()),
            next_label: reply.and_then(|r| r.next_label.clone()),
            next_change_ms: reply.and_then(|r| r.next_change_ms),
        }
    }
    fn valid(&self, plugin: &Plugin) -> bool {
        // Registry mutations replace the in-memory record under the same
        // lock. Comparing it includes approvals, both digests and data generation.
        self.epoch.strong_count() != 0
            && plugin.record == self.approval
            && plugin.record.startable()
            && plugin.backend.as_ref().is_some_and(|b| {
                b.id == self.activation && b.alive.load(Ordering::Acquire) && !b.orders.is_closed()
            })
            && plugin.manifest.as_ref().is_some_and(|m| {
                contributes(m)
                    && m.contributions.iter().any(|c| {
                        c.available
                            && c.kind == descriptors::DECORATION
                            && c.id == self.contribution
                    })
            })
    }
}

type Plugins = BTreeMap<String, Plugin>;

impl Inner {
    pub(super) fn start_decoration(
        self: &Arc<Self>,
        mut plugins: MutexGuard<'_, Plugins>,
        registry: &Registry,
        id: &str,
        epoch: Weak<u64>,
    ) -> Result<(), PluginError> {
        let plugin = plugins
            .get_mut(id)
            .ok_or_else(|| PluginError::NotInstalled(id.into()))?;
        let manifest = plugin
            .manifest
            .as_ref()
            .ok_or_else(|| PluginError::NotInstalled(id.into()))?;
        let contribution = manifest
            .contributions
            .iter()
            .find(|c| c.available && c.kind == descriptors::DECORATION)
            .ok_or_else(|| PluginError::Refused("Decoration not registered".into()))?;
        let (_, controls) = effective(manifest, &plugin.settings).map_err(PluginError::Refused)?;
        let backend = plugin
            .backend
            .as_ref()
            .ok_or_else(|| PluginError::Refused(STOPPED.into()))?;
        let active = plugin
            .record
            .active
            .as_ref()
            .ok_or_else(|| PluginError::NotInstalled(id.into()))?;
        let (request, receiver) = watch::channel(Attempt {
            revision: unique(),
            after: Tick::now(),
            retry: false,
        });
        plugin.decoration = Some(Session {
            activation: backend.id,
            epoch,
            clock: *CLOCK.borrow(),
            approval: plugin.record.clone(),
            root: registry.package_folder(&plugin.id, active),
            contribution: contribution.id.clone(),
            completion: manifest
                .permissions
                .contains(&Permission::DecorationCompletion),
            controls,
            request,
            last_call: None,
            resolving: true,
            conflict: false,
            error: None,
            tampered: false,
            current: None,
            pack: None,
        });
        self.publish_decorations(plugins, true);
        tokio::spawn(drive(Arc::downgrade(self), id.into(), receiver));
        Ok(())
    }

    /// Recompute the winner before any read or event. A conflicted pack
    /// loses its bytes and key. A surviving provider must resolve afresh.
    fn reconcile(&self, plugins: &mut Plugins) -> bool {
        let now = wall_ms();
        let clock = *CLOCK.borrow();
        let mut changed = false;
        let mut count = 0;
        for plugin in plugins.values_mut() {
            let Some(s) = &plugin.decoration else {
                continue;
            };
            if self.closing.load(Ordering::Acquire) || !s.valid(plugin) {
                plugin.decoration = None;
                changed = true;
                continue;
            }
            let Some(s) = &mut plugin.decoration else {
                continue;
            };
            if s.clock != clock {
                s.clock = clock;
                s.clear();
                s.refresh(false, false);
                changed = true;
            } else if s.current.as_ref().is_some_and(|r| r.expired(now)) {
                let pending = *s.request.borrow();
                let validating = s.resolving
                    && s.current
                        .as_ref()
                        .is_some_and(|r| r.key.revision == pending.revision.to_string());
                s.clear();
                if validating && pending.retry {
                    s.refuse(EXPIRED)
                } else {
                    // A refresh dispatched before this boundary cannot
                    // answer for the new time, even if its pack id repeats.
                    s.refresh(true, validating)
                }
                changed = true;
            }
            count += usize::from(s.selects());
        }
        for s in plugins.values_mut().filter_map(|p| p.decoration.as_mut()) {
            let conflict = count > 1 && s.selects();
            if conflict != s.conflict {
                changed = true;
                s.conflict = conflict;
                s.pack = None;
                if !conflict && s.selects() && !s.resolving {
                    s.clear();
                    s.refresh(false, false);
                }
            }
        }
        changed
    }

    fn decoration_snapshot(&self, plugins: &Plugins) -> DecorationState {
        let names = plugins
            .iter()
            .filter(|(_, p)| p.decoration.as_ref().is_some_and(|s| s.conflict))
            .map(|(id, p)| {
                p.manifest
                    .as_ref()
                    .and_then(|m| m.name.as_deref())
                    .filter(|n| plain(n) && !n.contains(['/', '\\', ':']))
                    .unwrap_or(id)
            })
            .collect::<Vec<_>>()
            .join(", ");
        let sessions = plugins
            .iter()
            .filter_map(|(id, p)| p.decoration.as_ref().map(|s| (id, s)));
        DecorationState {
            sequence: self.decoration_sequence.load(Ordering::Relaxed).to_string(),
            active: sessions.clone().find_map(|(_, s)| s.selection()),
            providers: sessions.map(|(id, s)| s.provider(id, &names)).collect(),
        }
    }

    pub(super) fn publish_decorations(&self, mut plugins: MutexGuard<'_, Plugins>, changed: bool) {
        if self.reconcile(&mut plugins) || changed {
            self.decoration_sequence.fetch_add(1, Ordering::Relaxed);
            let state = self.decoration_snapshot(&plugins);
            drop(plugins);
            self.chats.decoration_changed(state);
        }
    }

    fn inspect<T>(&self, read: impl FnOnce(&Plugins) -> T) -> T {
        let mut plugins = self.plugins();
        let changed = self.reconcile(&mut plugins);
        if changed {
            self.decoration_sequence.fetch_add(1, Ordering::Relaxed);
        }
        let value = read(&plugins);
        if changed {
            let state = self.decoration_snapshot(&plugins);
            drop(plugins);
            self.chats.decoration_changed(state);
        }
        value
    }

    fn update<T>(
        &self,
        id: &str,
        revision: u64,
        change: impl FnOnce(&mut Session) -> T,
    ) -> Option<T> {
        let mut plugins = self.plugins();
        let changed = self.reconcile(&mut plugins);
        let result = plugins
            .get_mut(id)
            .and_then(|p| p.decoration.as_mut())
            .filter(|s| s.resolving && s.request.borrow().revision == revision)
            .map(change);
        self.publish_decorations(plugins, changed || result.is_some());
        result
    }
}

impl PluginManager {
    pub(crate) fn decoration_state(&self) -> DecorationState {
        self.inner
            .inspect(|plugins| self.inner.decoration_snapshot(plugins))
    }
    fn authorized(
        &self,
        key: &Key,
        cue: bool,
    ) -> Result<(Arc<ValidatedPack>, f64), DecorationError> {
        self.inner.inspect(|plugins| {
            let session = plugins
                .get(&key.plugin_id)
                .and_then(|p| p.decoration.as_ref())
                .ok_or(DecorationError::STALE)?;
            if session.conflict {
                return Err(DecorationError::CONFLICT);
            }
            if !session.current.as_ref().is_some_and(|r| &r.key == key) {
                return Err(DecorationError::STALE);
            }
            if cue && !(session.completion && session.controls.sound_enabled) {
                return Err(DecorationError::DENIED);
            }
            Ok((
                session.pack.clone().ok_or(DecorationError::STALE)?,
                session.controls.volume,
            ))
        })
    }
    pub(crate) fn decoration_pack(&self, key: &Key) -> Result<Value, DecorationError> {
        let document = self.authorized(key, false)?.0.document().clone();
        self.authorized(key, false)?;
        Ok(document)
    }
    pub(crate) fn decoration_resource(
        &self,
        key: &Key,
        kind: ResourceKind,
        id: &str,
    ) -> Result<Vec<u8>, DecorationError> {
        if !is_file_slug(id) {
            return Err(DecorationError::INVALID);
        }
        let cue = kind == ResourceKind::Cue;
        let bytes = self
            .authorized(key, cue)?
            .0
            .resource(kind, id)
            .ok_or(DecorationError::DENIED)?
            .to_vec();
        self.authorized(key, cue)?;
        Ok(bytes)
    }
    pub(crate) fn decoration_volume(&self, key: &Key, id: &str) -> Result<f64, DecorationError> {
        let (pack, volume) = self.authorized(key, true)?;
        pack.resource(ResourceKind::Cue, id)
            .ok_or(DecorationError::DENIED)?;
        Ok(volume)
    }
    pub(crate) fn decoration_cue(
        &self,
        key: &Key,
        id: &str,
    ) -> Result<(Vec<u8>, f64), DecorationError> {
        let bytes = self.decoration_resource(key, ResourceKind::Cue, id)?;
        Ok((bytes, self.decoration_volume(key, id)?))
    }
}

// Windows can switch between zones that currently have the same offset.
#[cfg(windows)]
fn zone_name() -> Option<Vec<u16>> {
    use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ};
    let key: Vec<_> = "SYSTEM\\CurrentControlSet\\Control\\TimeZoneInformation\0"
        .encode_utf16()
        .collect();
    let name: Vec<_> = "TimeZoneKeyName\0".encode_utf16().collect();
    let mut zone = vec![0u16; 128];
    let mut size = (zone.len() * 2) as u32;
    // SAFETY: both names are terminated and the output covers size bytes.
    let status = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            key.as_ptr(),
            name.as_ptr(),
            RRF_RT_REG_SZ,
            std::ptr::null_mut(),
            zone.as_mut_ptr().cast(),
            &mut size,
        )
    };
    (status == 0).then_some(zone)
}
#[cfg(not(windows))]
fn zone_name() -> Option<std::ffi::OsString> {
    std::env::var_os("TZ").or_else(|| {
        std::fs::read_link("/etc/localtime")
            .ok()
            .map(PathBuf::into_os_string)
    })
}

async fn drive(weak: Weak<Inner>, id: String, mut receiver: watch::Receiver<Attempt>) {
    let mut clock = CLOCK.subscribe();
    let mut zone = zone_name();
    let mut offset = chrono::Local::now().offset().local_minus_utc();
    let mut base = (wall_ms(), Tick::now());
    loop {
        let request = *receiver.borrow_and_update();
        let attempt = resolve(&weak, &id, request);
        tokio::pin!(attempt);
        let mut done = false;
        loop {
            let Some(host) = weak.upgrade() else { return };
            let due = host.inspect(|plugins| {
                plugins
                    .get(&id)?
                    .decoration
                    .as_ref()?
                    .current
                    .as_ref()?
                    .next_change_ms
            });
            drop(host);
            let wait = due.map_or(60_000, |ms| ms.saturating_sub(wall_ms()).min(60_000));
            tokio::select! {
                biased;
                _=clock.changed()=>{
                    base=(wall_ms(),Tick::now());
                    zone=zone_name();
                    offset=chrono::Local::now().offset().local_minus_utc();
                    // The next inspection revokes all affected sessions
                    // together, including inactive providers with timers.
                }
                change=receiver.changed()=> {
                    if change.is_err(){return}
                    break
                }
                ()=&mut attempt, if !done=>done=true,
                ()=tokio::time::sleep(Duration::from_millis(wait))=>{
                    let current_zone=zone_name();
                    let current_offset=chrono::Local::now().offset().local_minus_utc();
                    let now=wall_ms();
                    let drift=now.abs_diff(base.0.saturating_add(base.1.elapsed().as_millis() as u64));
                    if drift>2000 || zone!=current_zone || offset!=current_offset {
                        base=(now,Tick::now());
                        zone=current_zone;
                        offset=current_offset;
                        let Some(inner)=weak.upgrade() else {return};
                        let mut plugins=inner.plugins();
                        if let Some(s)=plugins.get_mut(&id).and_then(|p|p.decoration.as_mut())
                            .filter(|s|s.request.borrow().revision==request.revision) {
                            s.clear();
                            s.refresh(false,false);
                            inner.publish_decorations(plugins,true);
                        }
                    }
                }
            }
        }
    }
}

struct Dispatch {
    key: Key,
    orders: mpsc::UnboundedSender<Order>,
    settings: Map<String, Value>,
}

impl Inner {
    fn dispatch_decoration(&self, id: &str, revision: u64) -> Option<Dispatch> {
        let mut plugins = self.plugins();
        let plugin = plugins.get_mut(id)?;
        let s = plugin.decoration.as_ref()?;
        if self.closing.load(Ordering::Acquire)
            || !s.valid(plugin)
            || !s.resolving
            || s.request.borrow().revision != revision
        {
            return None;
        }
        let settings = plugin.settings_values();
        let orders = plugin.backend.as_ref()?.orders.clone();
        let s = plugin.decoration.as_mut()?;
        s.last_call = Some(Tick::now());
        let key = Key {
            plugin_id: id.into(),
            contribution_id: s.contribution.clone(),
            activation_id: s.activation.to_string(),
            revision: revision.to_string(),
        };
        Some(Dispatch {
            key,
            orders,
            settings,
        })
    }

    async fn decoration_tampered(&self, id: PluginId, activation: u64) {
        let mut registry = self.registry.lock().await;
        if self
            .plugins()
            .get(&id.to_string())
            .and_then(|p| p.backend.as_ref())
            .is_none_or(|b| b.id != activation)
        {
            return;
        }
        self.stop(&id).await;
        if self.load(&mut registry, &id).is_err() {
            log::error!("[plugin-host] Could not reverify the installed decoration");
        }
        if let Some(plugin) = self.plugins().get_mut(&id.to_string()) {
            plugin.status = PluginStatus::Tampered;
            plugin.detail =
                Some("Decoration package verification failed. Reinstall the plugin.".into());
            plugin.manifest = None;
            plugin.authority = None;
        }
        drop(registry);
        self.emit();
    }
}

async fn select_pack(
    orders: &mpsc::UnboundedSender<Order>,
    params: Map<String, Value>,
    key: &Key,
    now: u64,
) -> Result<Reply, &'static str> {
    let deadline = Tick::now() + Duration::from_secs(5);
    match ask(orders, "decoration.resolve", params, deadline).await {
        Err(Failure::Timeout(_)) => Err(RESOLVE_TIMEOUT),
        Err(_) => Err(BACKEND),
        Ok(_) if Tick::now() > deadline => Err(RESOLVE_TIMEOUT),
        Ok(value) => Reply::parse(value, key, now).ok_or(MALFORMED),
    }
}

enum VerificationError {
    Tampered,
    Failed(&'static str),
}

async fn verify_pack(
    validation: Arc<Mutex<()>>,
    load: impl FnOnce() -> Result<ValidatedPack, PackError> + Send + 'static,
) -> Result<ValidatedPack, VerificationError> {
    use VerificationError::{Failed, Tampered};
    let deadline = Tick::now() + Duration::from_secs(10);
    // Include queuing in the limit. A superseded blocking decoder
    // keeps the permit until it exits, even if its waiter is gone.
    let task = async {
        let permit = validation.lock_owned().await;
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            load()
        })
        .await
    };
    match tokio::time::timeout_at(deadline, task).await {
        Ok(Ok(Err(PackError::Tampered))) => Err(Tampered),
        Ok(Ok(Err(PackError::Invalid))) => Err(Failed(INVALID_PACK)),
        Ok(Err(_)) => Err(Failed(VERIFY_STOPPED)),
        Ok(Ok(Ok(pack))) if Tick::now() <= deadline => Ok(pack),
        _ => Err(Failed(PACK_TIMEOUT)),
    }
}

async fn resolve(weak: &Weak<Inner>, id: &str, attempt: Attempt) {
    let revision = attempt.revision;
    if attempt.after > Tick::now() {
        tokio::time::sleep_until(attempt.after).await
    }
    let Some(call) = weak
        .upgrade()
        .and_then(|inner| inner.dispatch_decoration(id, revision))
    else {
        return;
    };
    let now = wall_ms();
    let params = Map::from_iter([
        ("key".into(), json!(call.key)),
        ("nowMs".into(), now.into()),
        ("settings".into(), Value::Object(call.settings)),
    ]);
    let reply = select_pack(&call.orders, params, &call.key, now).await;
    let Some(inner) = weak.upgrade() else { return };
    let load = inner
        .update(id, revision, |s| {
            let reply = match reply {
                Ok(reply) => reply,
                Err(reason) => {
                    s.refuse(reason);
                    return None;
                }
            };
            if reply.expired(wall_ms()) {
                s.clear();
                if attempt.retry {
                    s.refuse(EXPIRED)
                } else {
                    s.refresh(true, true)
                }
                return None;
            }
            // Only a still-published, verified pack in this activation can
            // survive the key swap. A different selection clears before I/O.
            let same = s.pack.is_some()
                && s.current
                    .as_ref()
                    .is_some_and(|r| r.pack_id == reply.pack_id);
            let pack_id = reply.pack_id.clone();
            s.current = Some(reply);
            s.resolving = false;
            if same {
                return None;
            }
            s.pack = None;
            let pack_id = pack_id?;
            let approved = s.approval.active.as_ref()?;
            s.resolving = true;
            Some((s.root.clone(), approved.sums.clone(), pack_id, s.completion))
        })
        .flatten();
    let Some((root, sums, pack_id, completion)) = load else {
        return;
    };
    let validation = inner.decoration_validation.clone();
    let contribution = call.key.contribution_id;
    let checked = verify_pack(validation, move || {
        decoration_pack::load(&root, &sums, &contribution, &pack_id, completion)
    })
    .await;
    let tamper = inner
        .update(id, revision, |s| {
            s.resolving = false;
            match checked {
                Ok(pack) => {
                    if !s.conflict && s.selects() {
                        s.pack = Some(Arc::new(pack))
                    }
                }
                Err(VerificationError::Tampered) => {
                    s.tampered = true;
                    s.refuse("Decoration package verification failed. Reinstall the plugin.");
                    return Some(s.activation);
                }
                Err(VerificationError::Failed(reason)) => s.refuse(reason),
            }
            None
        })
        .flatten();
    if let (Some(activation), Some(plugin)) = (tamper, PluginId::parse(id)) {
        tokio::spawn(async move {
            inner.decoration_tampered(plugin, activation).await;
        });
    }
}

/// The desktop event loop does not forward Windows power broadcasts.
/// Keep the window callback independent of both the manager and its locks.
static CLOCK: std::sync::LazyLock<watch::Sender<u64>> =
    std::sync::LazyLock::new(|| watch::channel(0).0);

pub(crate) fn clock_changed() {
    CLOCK.send_replace(unique());
}

#[cfg(windows)]
pub(crate) fn follow_clock(hwnd: windows_sys::Win32::Foundation::HWND) -> Result<(), &'static str> {
    use windows_sys::Win32::{
        Foundation::{HWND, LPARAM, LRESULT, WPARAM},
        UI::{
            Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
            WindowsAndMessaging::{
                PBT_APMRESUMEAUTOMATIC, WM_NCDESTROY, WM_POWERBROADCAST, WM_TIMECHANGE,
            },
        },
    };
    unsafe extern "system" fn observe(
        window: HWND,
        message: u32,
        w: WPARAM,
        l: LPARAM,
        id: usize,
        _: usize,
    ) -> LRESULT {
        if message == WM_TIMECHANGE
            || (message == WM_POWERBROADCAST && w == PBT_APMRESUMEAUTOMATIC as usize)
        {
            clock_changed();
        }
        // SAFETY: forward the exact callback arguments. Unhook while the
        // native window is still valid, on its owning thread.
        unsafe {
            if message == WM_NCDESTROY {
                RemoveWindowSubclass(window, Some(observe), id);
            }
            DefSubclassProc(window, message, w, l)
        }
    }
    // SAFETY: the main window is live on this setup thread. The callback
    // has static lifetime and carries no pointers to application state.
    if unsafe { SetWindowSubclass(hwnd, Some(observe), 1, 0) } == 0 {
        return Err("Could not subscribe to system clock and resume events");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn manifest(text: &str) -> Result<Manifest, super::super::super::manifest::ManifestError> {
        Manifest::read(
            text.as_bytes(),
            None,
            Host {
                app: &Version::new(1, 0, 0),
                api: &API,
                contributions: &CONTRIBUTIONS,
            },
        )
    }

    fn paper() -> Value {
        json!({"id":"paper-demo","version":"1.0.0","hostApi":"^1.6","minApp":"0.6.2",
            "backend":{"kind":"node","entry":"backend/index.mjs"},"dataSchema":1,
            "permissions":["decoration.render"],
            "contributes":{"decoration.pack":[{"id":"paper","format":"DecorationPack/1"}]}})
    }

    #[test]
    fn descriptor_needs_an_explicit_minimum_and_grant() {
        let good = paper();
        let read = manifest(&good.to_string()).unwrap();
        assert_eq!(
            effective(&read, &Map::new()).unwrap(),
            (Map::new(), Controls::default())
        );
        for (path, value) in [
            ("/hostApi", json!("^1.5")),
            ("/permissions", json!(["ui"])),
            ("/permissions", json!(["decoration.completion"])),
            (
                "/permissions",
                json!(["decoration.render", "decoration.completion"]),
            ),
            ("/contributes", json!({})),
            ("/contributes/decoration.pack", json!([])),
            ("/contributes/decoration.pack/0/id", json!("con")),
            (
                "/contributes/decoration.pack/0/format",
                json!("DecorationPack/2"),
            ),
            (
                "/backend",
                json!({"kind":"exe","entry":"backend/entry.exe"}),
            ),
        ] {
            let mut bad = good.clone();
            *bad.pointer_mut(path).unwrap() = value;
            assert!(manifest(&bad.to_string()).is_err(), "{bad}");
        }
        for (key, value) in [("optional", json!(true)), ("path", json!(null))] {
            let mut bad = good.clone();
            bad["contributes"]["decoration.pack"][0][key] = value;
            assert!(manifest(&bad.to_string()).is_err());
        }
    }

    #[test]
    fn settings_are_validated_before_projection_and_before_map_conversion() {
        let mut schema = paper();
        schema["contributes"]["settings.schema"] = json!([{"id":"controls","fields":[
            {"key":"maxMinutes","type":"number","default":10},
            {"key":"minMinutes","type":"number","default":5}
        ]}]);
        let text = schema.to_string();
        let read = manifest(&text).unwrap();
        assert!(
            manifest(&text.replace(r#""default":5"#, r#""default":5,"defa\u0075lt":5"#)).is_err()
        );
        let folder = tempfile::tempdir().unwrap();
        for raw in [
            r#"{"maxMinutes":5,"max\u004dinutes":5}"#,
            r#"{"minMinutes":5.5}"#,
            r#"{"minMinutes":15}"#,
            r#"{"other":1}"#,
            r#"{"minMinutes":"5"}"#,
        ] {
            std::fs::write(folder.path().join(SETTINGS_FILE), raw).unwrap();
            assert!(read_settings(folder.path(), Some(&read)).is_err(), "{raw}");
        }
        for bad in [
            json!({"key":"maxMinutes","type":"number","default":10}),
            json!({"key":"intensity","type":"boolean","default":false}),
            json!({"key":"intensity","type":"number","default":1.1}),
            json!({"key":"soundEnabled","type":"boolean","default":true}),
            json!({"key":"volume","type":"number"}),
            json!({"key":"minMinutes","type":"number","default":11}),
        ] {
            schema["contributes"]["settings.schema"][0]["fields"][1] = bad;
            assert!(manifest(&schema.to_string()).is_err());
        }
    }

    #[tokio::test]
    async fn audit_native_28_regression() {
        let key = paper_key();
        let (orders, mut queue) = mpsc::unbounded_channel();
        for (answer, expected) in [
            (Ok(json!({})), MALFORMED),
            (Err(Failure::Plugin("decoration.resolve", None)), BACKEND),
        ] {
            let (reply, ()) = tokio::join!(select_pack(&orders, Map::new(), &key, 10), async {
                let Some(Order::Call { answer: tx, .. }) = queue.recv().await else {
                    panic!()
                };
                tx.send(answer).unwrap();
            });
            assert_eq!(reply.unwrap_err(), expected);
        }
        let lock = Arc::new(Mutex::new(()));
        for (panic, expected) in [(false, INVALID_PACK), (true, VERIFY_STOPPED)] {
            let result = verify_pack(lock.clone(), move || {
                assert!(!panic, "synthetic verification task failure");
                Err(PackError::Invalid)
            })
            .await;
            assert!(matches!(result, Err(VerificationError::Failed(reason)) if reason == expected));
        }
        let errors = BTreeSet::from([MALFORMED, BACKEND, INVALID_PACK, VERIFY_STOPPED]);
        assert_eq!(errors.len(), 4);
        assert!(errors.iter().all(|message| !message.contains("seconds")));
    }

    #[tokio::test]
    async fn audit_native_28_control() {
        let key = paper_key();
        let (orders, _queue) = mpsc::unbounded_channel();
        let lock = Arc::new(Mutex::new(()));
        let permit = lock.lock().await;
        let start = Tick::now();
        let (reply, pack) = tokio::join!(
            select_pack(&orders, Map::new(), &key, 10),
            verify_pack(lock.clone(), || panic!("blocked by the decoder permit")),
        );
        assert!(start.elapsed() >= Duration::from_secs(10));
        assert_eq!(reply.unwrap_err(), RESOLVE_TIMEOUT);
        assert!(matches!(pack, Err(VerificationError::Failed(PACK_TIMEOUT))));
        drop(permit);
        assert!(matches!(
            verify_pack(lock, || Err(PackError::Tampered)).await,
            Err(VerificationError::Tampered)
        ));
    }

    fn paper_key() -> Key {
        Key {
            plugin_id: "paper-demo".into(),
            contribution_id: "paper".into(),
            activation_id: "17".into(),
            revision: "31".into(),
        }
    }

    #[test]
    fn audit_native_27_control() {
        let key = paper_key();
        for &(id, _, file) in super::super::super::types::SLUG_CASES {
            let reply = json!({"key":key,"packId":id,"currentLabel":"Blue","nextChangeMs":null,"nextLabel":null});
            assert_eq!(Reply::parse(reply, &key, 10).is_some(), file, "{id}");
            assert_eq!(PluginId::parse(id).is_some(), file);
        }
    }

    #[test]
    fn only_exact_echoes_with_a_valid_future_and_plain_labels_are_accepted() {
        let key = paper_key();
        let good = json!({"key":key,"packId":"blue","currentLabel":"Blue","nextChangeMs":11,"nextLabel":null});
        assert!(Reply::parse(good.clone(), &key, 10).unwrap().expired(11));
        for (member, value) in [
            ("packId", json!("../blue")),
            ("packId", json!("con")),
            ("packId", json!("x".repeat(33))),
            ("currentLabel", json!(null)),
            ("currentLabel", json!("<picture>")),
            ("currentLabel", json!("x\u{202e}")),
            ("nextChangeMs", json!(10)),
            ("nextChangeMs", json!(10.5)),
            ("nextChangeMs", json!(8_640_000_000_000_001_u64)),
            ("nextLabel", json!("next ")),
            ("extra", json!(null)),
            ("key", json!(["paper-demo", "paper", "17", "31"])),
        ] {
            let mut bad = good.clone();
            bad[member] = value;
            assert!(Reply::parse(bad, &key, 10).is_none());
        }
        let mut bad = good.clone();
        bad["key"]["revision"] = json!("30");
        assert!(Reply::parse(bad, &key, 10).is_none());
        for name in ["nextChangeMs", "nextLabel"] {
            let mut bad = good.clone();
            bad.as_object_mut().unwrap().remove(name);
            assert!(Reply::parse(bad, &key, 10).is_none());
        }
    }

    #[test]
    fn number_controls_need_api_1_7_and_options_stay_fixed() {
        let pack = |host_api: &str, field: Value| {
            let mut written = paper();
            written["hostApi"] = json!(host_api);
            written["contributes"]["settings.schema"] = json!([{"id":"controls","fields":[field]}]);
            written["contributes"]["command"] = json!([{"id":"list"}]);
            manifest(&written.to_string()).map_err(|error| error.to_string())
        };
        let refused = "Invalid decoration setting";
        let plain =
            json!({"key":"intensity","type":"number","min":0,"max":1,"step":0.05,"default":0.5});
        pack("~1.6", plain.clone()).unwrap();
        for (member, values) in [
            ("control", &["slider", "input"][..]),
            (
                "displayFormat",
                &["number", "percent", "multiplier", "signed"],
            ),
            ("unit", &["dB"]),
        ] {
            for value in values {
                let mut field = plain.clone();
                field[member] = json!(value);
                pack("^1.7", field.clone()).unwrap();
                let error = pack("~1.6", field).unwrap_err();
                assert!(error.contains(refused), "{member}: {error}");
            }
            let mut field = plain.clone();
            field[member] = json!("");
            assert!(pack("^1.7", field).is_err(), "{member}");
            let field =
                json!({"key":"atmosphere","type":"boolean","default":true,member:values[0]});
            assert!(pack("^1.7", field).is_err(), "{member}");
        }
        let fixed = json!({"key":"look","type":"select","default":"a",
            "options":[{"value":"a","label":"A"}]});
        pack("^1.7", fixed).unwrap();
        let varying = json!({"key":"look","type":"select","default":"a","optionsCommand":"list"});
        for host_api in ["^1.7", "^1.6", "~1.6"] {
            let error = pack(host_api, varying.clone()).unwrap_err();
            assert!(error.contains(refused), "{host_api}: {error}");
        }
    }
}
