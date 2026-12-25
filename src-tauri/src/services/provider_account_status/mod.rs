//! Account-scoped quota snapshots and routing. Reset credits are never consumed
//! by selection, polling, or dispatch; only the operator's explicit IPC can do so.

mod antigravity;
mod claude;
mod claude_resets;
mod codex;
pub(crate) mod grok;
mod kimi;
pub(crate) mod local_history;
mod openai_key;
mod types;
mod windows;
mod zai;

pub use types::*;

use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use futures_util::{stream, StreamExt};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncReadExt};
use tokio::sync::Mutex;

use crate::services::provider_accounts::{self, ConnectionFlow, ProviderAccount, Telemetry};

/// How long a read status answers every caller without a new provider
/// request. Usage windows move by the hour, and each provider counts usage
/// reads against the account, so one read per account per few minutes is
/// plenty; an explicit refresh still re-reads.
const CACHE_MS: i64 = 5 * 60_000;
/// A status older than this is shown as stale. It must outlast the cache
/// window, or every account looks stale between two scheduled reads.
const STALE_MS: i64 = 2 * CACHE_MS;
/// The share left, in percent, under which a Claude turn could meet the limit.
const NEAR_LIMIT_SHARE: f64 = 10.0;
const MAX_RESPONSE_BYTES: usize = 4 * 1024 * 1024;

/// Bound allocation while reading, including a provider that never sends a newline.
async fn read_response_line(
    reader: &mut (impl AsyncBufRead + Unpin),
) -> Result<Option<String>, String> {
    let mut line = String::new();
    let size = reader
        .take((MAX_RESPONSE_BYTES + 1) as u64)
        .read_line(&mut line)
        .await
        .map_err(|_| "Could not read account service response".to_string())?;
    if size > MAX_RESPONSE_BYTES {
        return Err("Account response exceeded the size limit".into());
    }
    Ok((size > 0).then_some(line))
}

#[derive(Default)]
pub struct ProviderAccountStatusState {
    native: AccountStatusCache,
    reset_lock: Mutex<()>,
}

#[derive(Default)]
struct AccountStatusCache {
    cache: Mutex<HashMap<String, ProviderAccountStatus>>,
    refreshes: Mutex<HashMap<String, Arc<AccountRefresh>>>,
    /// The last good usage reads, kept through later failed reads
    /// (see [`usage_headroom`]); an account's is forgotten with its status.
    good_reads: std::sync::Mutex<GoodReads>,
}

#[derive(Default)]
struct AccountRefresh {
    gate: Mutex<()>,
    completed: AtomicU64,
    observations: AtomicU64,
}

impl AccountStatusCache {
    async fn refresh_slot(&self, account_id: &str) -> Arc<AccountRefresh> {
        self.refreshes
            .lock()
            .await
            .entry(account_id.into())
            .or_default()
            .clone()
    }

    async fn refresh(
        &self,
        account: &ProviderAccount,
        force: bool,
        fetch: impl Future<Output = ProviderAccountStatus> + Send,
    ) -> ProviderAccountStatus {
        let slot = self.refresh_slot(&account.id).await;
        let completed = slot.completed.load(Ordering::SeqCst);
        let _guard = slot.gate.lock().await;
        {
            let cache = self.cache.lock().await;
            if let Some(status) = cache.get(&account.id).filter(|status| {
                // Even manual refresh must wait before starting another CLI.
                let cooling_down =
                    account.enabled && status.usage_retry_at.is_some_and(|until| until > now_ms());
                cooling_down
                    || (!refresh_needed(status, account, now_ms())
                        && (!force || slot.completed.load(Ordering::SeqCst) != completed))
            }) {
                return status.clone();
            }
        }
        let observations = slot.observations.load(Ordering::SeqCst);
        let fetched = fetch.await;
        let mut cache = self.cache.lock().await;
        let changed = slot.observations.load(Ordering::SeqCst) != observations;
        let status = match cache.get(&account.id) {
            // A rejection received during this refresh is stronger evidence
            // than telemetry that began before the rejected request.
            Some(old) if changed && old.state == AccountState::Limited => old.clone(),
            old => {
                let mut status = merge_refresh(old, fetched);
                if changed {
                    // A completed turn invalidated the sample while it was
                    // in flight. Let the next request obtain a newer sample.
                    status.last_attempt_at = 0;
                }
                status
            }
        };
        cache.insert(account.id.clone(), status.clone());
        self.remember_good_read(&status);
        slot.completed.fetch_add(1, Ordering::SeqCst);
        status
    }

    async fn invalidate(&self, account_id: &str) {
        let slot = self.refresh_slot(account_id).await;
        if let Some(status) = self.cache.lock().await.get_mut(account_id) {
            status.last_attempt_at = 0;
            slot.observations.fetch_add(1, Ordering::SeqCst);
        }
    }

    /// A turn of `model_id` on `account_id` ended and moved its usage, so the
    /// next one waits for a new sample: it can then go to a spare account
    /// instead of being refused or drawing on credits. Claude refuses reads
    /// that come this often (HTTP 429), on a busy account for twenty minutes
    /// on end, so there the scheduled read is soon enough while the last one
    /// leaves room.
    async fn turn_ended(&self, account_id: &str, model_id: Option<&str>) {
        let read_can_wait = self
            .cache
            .lock()
            .await
            .get(account_id)
            .is_some_and(|status| {
                status.provider_id == "claude-acp"
                    && status.state != AccountState::Limited
                    && headroom(status, model_id).is_some_and(|share| share >= NEAR_LIMIT_SHARE)
            });
        if !read_can_wait {
            self.invalidate(account_id).await;
        }
    }

    async fn record_limited(&self, account: &ProviderAccount) {
        let slot = self.refresh_slot(&account.id).await;
        let mut cache = self.cache.lock().await;
        let status = cache.entry(account.id.clone()).or_insert_with(|| {
            ProviderAccountStatus::empty(&account.id, &account.provider_id, now_ms())
        });
        status.state = AccountState::Limited;
        // A refusal outranks a credit balance the last sample reported.
        status.on_credits = false;
        status.last_attempt_at = now_ms();
        status.last_updated_at = now_ms();
        status.error = Some("The provider reported an exhausted usage allowance".into());
        slot.observations.fetch_add(1, Ordering::SeqCst);
    }

    /// The provider refused a request of `account` because one allowance of
    /// several is spent: `window` says which, and the account's others stand.
    async fn record_spent(&self, account: &ProviderAccount, mut window: AccountLimitWindow) {
        let slot = self.refresh_slot(&account.id).await;
        let mut cache = self.cache.lock().await;
        let status = cache.entry(account.id.clone()).or_insert_with(|| {
            // Nothing was read for this account yet, so the next reader does.
            let mut unread =
                ProviderAccountStatus::empty(&account.id, &account.provider_id, now_ms());
            unread.last_attempt_at = 0;
            unread
        });
        if status.last_attempt_at > 0 {
            status.last_attempt_at = now_ms();
        }
        status.last_updated_at = now_ms();
        match status.limits.iter_mut().find(|old| old.id == window.id) {
            Some(old) => {
                window.resets_at = window.resets_at.or(old.resets_at);
                *old = window;
            }
            None => status.limits.push(window),
        }
        slot.observations.fetch_add(1, Ordering::SeqCst);
    }

    /// The provider refused a request of `account` for a reason no usage
    /// reset lifts (see [`is_lasting_quota_error`]), saying `words`.
    async fn record_refused(&self, account: &ProviderAccount, words: String) {
        let slot = self.refresh_slot(&account.id).await;
        let mut cache = self.cache.lock().await;
        let status = cache.entry(account.id.clone()).or_insert_with(|| {
            ProviderAccountStatus::empty(&account.id, &account.provider_id, now_ms())
        });
        refuse(status, words);
        status.last_attempt_at = now_ms();
        status.last_updated_at = now_ms();
        slot.observations.fetch_add(1, Ordering::SeqCst);
    }

    /// A turn on `account_id` was served: whatever refused it before no
    /// longer does. The next reader takes a new sample.
    async fn record_served(&self, account_id: &str) -> bool {
        let slot = self.refresh_slot(account_id).await;
        let mut cache = self.cache.lock().await;
        let Some(status) = cache
            .get_mut(account_id)
            .filter(|status| status.refused.is_some())
        else {
            return false;
        };
        status.refused = None;
        status.error = None;
        status.state = if status
            .limits
            .iter()
            .any(|limit| limit.used_percent.is_some_and(|used| used >= 100.0))
        {
            AccountState::Limited
        } else {
            AccountState::Ready
        };
        status.last_attempt_at = 0;
        slot.observations.fetch_add(1, Ordering::SeqCst);
        true
    }

    /// A telemetry cooldown must not conceal expired or removed authorization.
    async fn release_cooldown_for_expired_authorization(&self, account_id: &str, expired: bool) {
        if !expired {
            return;
        }
        if let Some(status) = self.cache.lock().await.get_mut(account_id) {
            if status.usage_retry_at.take().is_some() {
                status.last_attempt_at = 0;
            }
        }
    }

    /// Credentials are about to change: forget the old status and usage pause.
    async fn forget_account(&self, account_id: &str) {
        let slot = self.refresh_slot(account_id).await;
        let _guard = slot.gate.lock().await;
        self.cache.lock().await.remove(account_id);
        self.forget_good_read(account_id);
        claude_resets::clear_backoff(account_id);
        slot.observations.fetch_add(1, Ordering::SeqCst);
    }
}

fn refresh_needed(status: &ProviderAccountStatus, account: &ProviderAccount, now: i64) -> bool {
    status.last_attempt_at <= 0
        || !(0..CACHE_MS).contains(&(now - status.last_attempt_at))
        || (status.state == AccountState::Disabled) == account.enabled
}

pub(super) fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn home_dir() -> Option<std::path::PathBuf> {
    dirs::home_dir()
}

pub(super) fn timestamp(value: &Value) -> Option<i64> {
    if let Some(number) = value
        .as_f64()
        .filter(|number| number.is_finite() && *number > 0.0)
    {
        return Some(if number < 10_000_000_000.0 {
            (number * 1000.0) as i64
        } else {
            number as i64
        });
    }
    value
        .as_str()
        .and_then(|text| chrono::DateTime::parse_from_rfc3339(text).ok())
        .map(|time| time.timestamp_millis())
}

pub async fn invalidate(app: &AppHandle, account_id: &str) {
    if let Some(state) = app.try_state::<ProviderAccountStatusState>() {
        state.native.invalidate(account_id).await;
    }
}

/// See [`AccountStatusCache::turn_ended`].
pub(crate) async fn turn_ended(app: &AppHandle, account_id: &str, model_id: Option<&str>) {
    if let Some(state) = app.try_state::<ProviderAccountStatusState>() {
        state.native.turn_ended(account_id, model_id).await;
    }
}

/// Called after the registry mutation guard prevents any new scoped process.
/// Wait for the old telemetry process to exit before its credentials move.
pub async fn prepare_account_change(app: &AppHandle, account_id: &str) {
    if let Some(state) = app.try_state::<ProviderAccountStatusState>() {
        state.native.forget_account(account_id).await;
    }
}

pub async fn record_signed_out(app: &AppHandle, account: &ProviderAccount) {
    if let Some(state) = app.try_state::<ProviderAccountStatusState>() {
        let slot = state.native.refresh_slot(&account.id).await;
        let _guard = slot.gate.lock().await;
        let mut status = ProviderAccountStatus::empty(&account.id, &account.provider_id, now_ms());
        status.state = AccountState::NeedsAuth;
        state
            .native
            .cache
            .lock()
            .await
            .insert(account.id.clone(), status);
        state.native.forget_good_read(&account.id);
        slot.observations.fetch_add(1, Ordering::SeqCst);
    }
}

/// Whether `account` can be put to work at all: it is enabled and holds a
/// sign-in its provider takes. A signed-out account is offered nowhere: no
/// judge panel, no benchmark run and no chat's model list asks it anything
/// (owner, 11-14; a Codex account never signed in was asked for its models
/// on every pass of every answer that waited for judges). Decided by the
/// last known status and, where Flock keeps the sign-in itself, by whether
/// one is stored, so such an account is out before its first status read.
/// Reads the cache and the account's own folder only.
pub(crate) async fn signed_in(app: &AppHandle, account: &ProviderAccount) -> bool {
    let known = {
        let state = app.state::<ProviderAccountStatusState>();
        let cache = state.native.cache.lock().await;
        cache.get(&account.id).map(|status| status.state)
    };
    account.enabled
        && signed_in_by(known, || {
            if account.provider_id == crate::services::agent_host::antigravity::ID {
                return crate::services::flock_root::app_root(app)
                    .and_then(|root| {
                        crate::services::agent_host::antigravity::require_personal_grant(&root)
                    })
                    .is_ok();
            }
            // A sign-in its CLI keeps is known from its status alone, and
            // one that cannot be inspected is not called missing.
            provider_accounts::spec(&account.provider_id)
                .is_some_and(|spec| spec.connection == ConnectionFlow::Cli)
                || provider_accounts::account_has_credentials(app, account).unwrap_or(true)
        })
}

/// [`signed_in`] from what is known of the account: its last status, and
/// whether it stores a sign-in.
fn signed_in_by(known: Option<AccountState>, stores_sign_in: impl FnOnce() -> bool) -> bool {
    !matches!(
        known,
        Some(AccountState::NeedsAuth | AccountState::Disabled)
    ) && stores_sign_in()
}

/// What the provider of the account `account_id` of `provider_id` calls it
/// (an email, mostly), by its last known status; none while nothing is
/// known. Reads the cache only.
pub(crate) async fn account_label(
    app: &AppHandle,
    provider_id: &str,
    account_id: &str,
) -> Option<String> {
    let state = app.state::<ProviderAccountStatusState>();
    let cache = state.native.cache.lock().await;
    cache
        .get(account_id)
        .filter(|status| status.provider_id == provider_id)
        .and_then(|status| status.account_label.clone())
}

/// Whether the last known status of `account_id` has a usage window spent
/// now, counting a plan window its credits cover as spent unless `credits`
/// may be used; false while nothing is known. Reads the cache only.
pub(crate) async fn usage_spent(app: &AppHandle, account_id: &str, credits: bool) -> bool {
    let state = app.state::<ProviderAccountStatusState>();
    let cache = state.native.cache.lock().await;
    cache
        .get(account_id)
        .is_some_and(|status| blocked(status, None, credits, now_ms()).0)
}

/// When the spent usage limit of `account_id` for `model_id` resets, by its
/// last known status: the latest reset among its spent windows, while every
/// one of them names a reset still ahead; none while no window shows spent.
/// Reads the cache only.
pub(crate) async fn spent_until(
    app: &AppHandle,
    account_id: &str,
    model_id: Option<&str>,
) -> Option<i64> {
    let state = app.state::<ProviderAccountStatusState>();
    let cache = state.native.cache.lock().await;
    match blocked(cache.get(account_id)?, model_id, false, now_ms()) {
        (true, reset) => reset,
        (false, _) => None,
    }
}

/// The least share left, in percent, across the last known usage windows of
/// `account_id` that apply to `model_id`; `None` while nothing is known.
/// Reads the cache only.
pub(crate) async fn usage_headroom(
    app: &AppHandle,
    account_id: &str,
    model_id: Option<&str>,
) -> Option<Headroom> {
    let state = app.state::<ProviderAccountStatusState>();
    let cache = state.native.cache.lock().await;
    let status = cache.get(account_id);
    if let Some(status) = status.filter(|status| !status.limits.is_empty()) {
        return headroom(status, model_id).map(|share| Headroom {
            share,
            read_at: status.last_updated_at,
        });
    }
    drop(cache);
    // A status with no usage windows (an error before any read since the
    // status was replaced) falls back to the last read that had
    // them, while that read is recent enough to rank by.
    let (limits, read_at) = state
        .native
        .good_read(account_id)
        .filter(|(_, read_at)| now_ms() - read_at < GOOD_READ_MAX_AGE_MS)?;
    windows_headroom(&limits, model_id).map(|share| Headroom { share, read_at })
}

/// [`usage_headroom`] while the last word on the account is a usage read
/// that shows it ready. A turn the provider refused since then marks the
/// account limited and keeps the windows read before, which say nothing of
/// what is left now, so there is none until the next read. Reads the cache
/// only.
pub(crate) async fn uncontradicted_headroom(
    app: &AppHandle,
    account_id: &str,
    model_id: Option<&str>,
) -> Option<Headroom> {
    let state = app.state::<ProviderAccountStatusState>();
    let cache = state.native.cache.lock().await;
    ready_headroom(cache.get(account_id)?, model_id)
}

fn ready_headroom(status: &ProviderAccountStatus, model_id: Option<&str>) -> Option<Headroom> {
    if status.state != AccountState::Ready {
        return None;
    }
    headroom(status, model_id).map(|share| Headroom {
        share,
        read_at: status.last_updated_at,
    })
}

/// How long a last good usage read may stand in for a status without usage
/// windows: past it the account's headroom is unknown.
const GOOD_READ_MAX_AGE_MS: i64 = 6 * 60 * 60 * 1000;

/// The share left on an account (see [`usage_headroom`]) and when the usage
/// it comes from was read.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Headroom {
    pub share: f64,
    pub read_at: i64,
}

/// By account, the usage windows of its last good read and when it was taken.
type GoodReads = HashMap<String, (Vec<AccountLimitWindow>, i64)>;

impl AccountStatusCache {
    fn good_reads(&self) -> std::sync::MutexGuard<'_, GoodReads> {
        self.good_reads
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn remember_good_read(&self, status: &ProviderAccountStatus) {
        if status.state != AccountState::Error && !status.stale && !status.limits.is_empty() {
            self.good_reads().insert(
                status.account_id.clone(),
                (status.limits.clone(), status.last_updated_at),
            );
        }
    }

    fn forget_good_read(&self, account_id: &str) {
        self.good_reads().remove(account_id);
    }

    fn good_read(&self, account_id: &str) -> Option<(Vec<AccountLimitWindow>, i64)> {
        self.good_reads().get(account_id).cloned()
    }
}

fn headroom(status: &ProviderAccountStatus, model_id: Option<&str>) -> Option<f64> {
    windows_headroom(&status.limits, model_id)
}

fn windows_headroom(limits: &[AccountLimitWindow], model_id: Option<&str>) -> Option<f64> {
    limits
        .iter()
        .filter(|window| applies(window, model_id))
        .filter_map(|window| window.used_percent)
        .map(|used| (100.0 - used).max(0.0))
        .reduce(f64::min)
}

/// Whether a turn of `model_id` on `status` can run only on the account's
/// credits: plan usage is spent and its credits cover it. Also gives when plan
/// usage resets, where every spent window names it.
pub(crate) fn credits_only(
    status: &ProviderAccountStatus,
    model_id: Option<&str>,
    now: i64,
) -> (bool, Option<i64>) {
    let (spent, reset) = exhausted(status, model_id, now);
    (spent && !blocked(status, model_id, true, now).0, reset)
}

/// Whether purchased credits can keep `provider_id`'s accounts usable past
/// spent plan windows. Only Codex credits do.
pub(crate) fn plan_credits_supported(provider_id: &str) -> bool {
    provider_id == "codex-acp"
}

/// The purchased credit balance that can cover spent plan windows, as the
/// provider last reported it.
pub(crate) fn plan_credit_balance(status: &ProviderAccountStatus) -> Option<f64> {
    if !plan_credits_supported(&status.provider_id) {
        return None;
    }
    status
        .credits
        .as_ref()?
        .iter()
        .find(|credit| credit.id == "credits")?
        .balance
        .as_deref()?
        .trim()
        .parse::<f64>()
        .ok()
        .filter(|balance| balance.is_finite())
}

/// The status of `account_id` dispatch decides on: the cached one while it
/// is fresh, else a new provider sample.
pub(crate) async fn account_status(
    app: &AppHandle,
    account_id: &str,
) -> Result<ProviderAccountStatus, String> {
    let account = provider_accounts::account(app, account_id)?;
    Ok(refresh_account(app, &account, false).await)
}

/// A new provider sample of `account_id`, taken after a turn on it ended.
pub(crate) async fn account_status_after_turn(
    app: &AppHandle,
    account_id: &str,
) -> Result<ProviderAccountStatus, String> {
    invalidate(app, account_id).await;
    account_status(app, account_id).await
}

/// Reads every account's status: the accounts Flock stores and the CLI
/// sign-in identity of every provider whose CLI keeps its own.
/// The host owns the usage schedule: one read per account every `CACHE_MS`
/// for as long as the app runs, plus whatever the operator asks for by hand.
/// Every other reader (the settings cards, the status bar, dispatch and the
/// benchmark seats) takes the cached snapshot the reads leave behind.
pub fn start_schedule(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_millis(CACHE_MS as u64)).await;
            if let Err(error) = fetch_snapshot(&app, false).await {
                log::warn!("[account-status] the scheduled usage read failed: {error}");
            }
        }
    });
}

pub async fn fetch_snapshot(
    app: &AppHandle,
    force: bool,
) -> Result<ProviderAccountStatusSnapshot, String> {
    let accounts = provider_accounts::view(app)?.accounts;
    stream::iter(accounts)
        .map(|account| async move { refresh_account(app, &account, force).await })
        .buffer_unordered(4)
        .collect::<Vec<_>>()
        .await;
    emit_cached_snapshot(app).await
}

async fn refresh_account(
    app: &AppHandle,
    account: &ProviderAccount,
    force: bool,
) -> ProviderAccountStatus {
    let state = app.state::<ProviderAccountStatusState>();
    state
        .native
        .release_cooldown_for_expired_authorization(
            &account.id,
            provider_accounts::spec(&account.provider_id)
                .is_some_and(|spec| spec.telemetry == Telemetry::Claude)
                && account.auth_method == provider_accounts::AuthMethod::OAuth
                && claude::authorization_needs_refresh(app, account).unwrap_or(false),
        )
        .await;
    state
        .native
        .refresh(account, force, async {
            // A queued refresh must observe changes made while its account
            // gate was held, including account removal or disabling.
            match provider_accounts::account(app, &account.id) {
                Ok(current) => fetch_account(app, &current).await,
                Err(_) => {
                    let mut status =
                        ProviderAccountStatus::empty(&account.id, &account.provider_id, now_ms());
                    status.state = AccountState::Disabled;
                    status
                }
            }
        })
        .await
}

async fn emit_cached_snapshot(app: &AppHandle) -> Result<ProviderAccountStatusSnapshot, String> {
    let accounts = provider_accounts::view(app)?.accounts;
    let state = app.state::<ProviderAccountStatusState>();
    let now = now_ms();
    let mut cache = state.native.cache.lock().await;
    cache.retain(|id, _| accounts.iter().any(|account| &account.id == id));
    let snapshot = ProviderAccountStatusSnapshot {
        accounts: accounts
            .iter()
            .filter_map(|account| cache.get(&account.id).cloned())
            .map(|mut status| {
                status.stale |= now - status.last_updated_at > STALE_MS;
                status
            })
            .collect(),
        updated_at: now_ms(),
    };
    drop(cache);
    let _ = app.emit("provider-account-statuses", &snapshot);
    Ok(snapshot)
}

/// A telemetry error is not evidence that an exhausted account refilled.
/// Preserve its last known values while exposing the failed attempt separately.
/// Marks `status` refused by its provider, saying `words` (see
/// [`ProviderAccountStatus::refused`]). Nothing is waited for: no reset lifts
/// it, so the account is no longer shown or chosen as one with room.
fn refuse(status: &mut ProviderAccountStatus, words: String) {
    status.state = AccountState::Error;
    status.on_credits = false;
    status.error = Some(refusal_notice(&status.provider_id, &words));
    status.refused = Some(words);
}

fn merge_refresh(
    old: Option<&ProviderAccountStatus>,
    status: ProviderAccountStatus,
) -> ProviderAccountStatus {
    let Some((old, words)) = old.and_then(|old| Some((old, old.refused.clone()?))) else {
        return merge_read(old, status);
    };
    // A sign-in that ended outranks the refusal of the requests it made.
    if matches!(
        status.state,
        AccountState::NeedsAuth | AccountState::Disabled
    ) {
        return status;
    }
    // A usage read does not show what the provider does with a request:
    // Z.ai reports the account's plan untouched while it refuses a key with
    // no balance to spend. Keep what the read says, and the refusal.
    let mut earlier = old.clone();
    earlier.refused = None;
    let mut status = merge_read(Some(&earlier), status);
    refuse(&mut status, words);
    status
}

fn merge_read(
    old: Option<&ProviderAccountStatus>,
    mut status: ProviderAccountStatus,
) -> ProviderAccountStatus {
    if let Some(old) = old.filter(|old| {
        old.state == AccountState::Limited && old.last_updated_at > status.last_attempt_at
    }) {
        // The running agent learned about quota after this request began.
        // An older response cannot undo that newer observation.
        return old.clone();
    }
    if status.state == AccountState::Error {
        if let Some(old) = old.filter(|old| {
            old.state != AccountState::NeedsAuth && old.state != AccountState::Disabled
        }) {
            status.subscription = status.subscription.or_else(|| old.subscription.clone());
            status.account_label = status.account_label.or_else(|| old.account_label.clone());
            status.limits = old.limits.clone();
            status.reset_tokens = old.reset_tokens.clone();
            status.credits = old.credits.clone();
            status.on_credits = old.on_credits;
            status.key_verified |= old.key_verified;
            status.spend = status.spend.or_else(|| old.spend.clone());
            status.last_updated_at = old.last_updated_at;
            if old.state == AccountState::Limited {
                status.state = AccountState::Limited;
            }
        }
        status.stale = true;
    }
    status
}

/// One status read for every provider: the adapter its spec names reads
/// the account's sign-in state and usage, and the caller keeps the last
/// known values when that read fails.
async fn fetch_account(app: &AppHandle, account: &ProviderAccount) -> ProviderAccountStatus {
    let mut empty = ProviderAccountStatus::empty(&account.id, &account.provider_id, now_ms());
    if !account.enabled {
        empty.state = AccountState::Disabled;
        return empty;
    }
    let Some(spec) = provider_accounts::spec(&account.provider_id) else {
        return empty;
    };
    // An isolated run must never probe the user's own CLI sign-ins merely by
    // opening the window; stored accounts live in its own run root.
    let isolated = app
        .try_state::<crate::services::e2e_mode::E2eMode>()
        .is_some();
    if spec.connection == ConnectionFlow::Cli && isolated {
        return empty;
    }
    let api_key = account.auth_method == provider_accounts::AuthMethod::ApiKey
        && spec.connection == ConnectionFlow::BrowserOrApiKey;
    // OpenAI is asked whether it accepts a Codex key; an isolated run's
    // fixture key is never sent anywhere.
    if api_key && (spec.telemetry != Telemetry::Codex || isolated) {
        // A metered key has no plan window; its presence is the whole status.
        empty.subscription = Some("API".into());
        empty.state = match provider_accounts::account_has_credentials(app, account) {
            Ok(true) => AccountState::Ready,
            Ok(false) => AccountState::NeedsAuth,
            Err(_) => AccountState::Error,
        };
        return empty;
    }
    let result = match spec.telemetry {
        Telemetry::Antigravity => antigravity::fetch(app, account).await,
        Telemetry::Codex if api_key => openai_key::fetch(app, account).await,
        Telemetry::Codex => codex::fetch(app, account).await,
        Telemetry::Claude => claude::fetch(app, account).await,
        Telemetry::Zai => zai::fetch(app, account).await,
        Telemetry::Grok => grok::fetch(app, account).await,
        Telemetry::Kimi => kimi::fetch(app, account).await,
        Telemetry::None => Ok(empty.clone()),
    };
    let started = empty.last_attempt_at;
    let mut result = result.unwrap_or_else(|error| {
        empty.state = AccountState::Error;
        empty.error = Some(error);
        empty.stale = true;
        empty
    });
    // Adapters timestamp their completed response. Keep the request start as
    // well so a concurrent quota rejection cannot be overwritten by old data.
    result.last_attempt_at = started;
    result
}

/// Selection never calls a credit redemption endpoint. A wait is a real wait,
/// including when the selected account has earned reset credits available.
/// `credits` lets a turn draw on purchased credits once plan usage is spent;
/// plan usage on any eligible account still goes first.
pub async fn select_account(
    app: &AppHandle,
    provider_id: &str,
    current_account_id: Option<&str>,
    auto_switch: bool,
    model_id: Option<&str>,
    credits: bool,
) -> Result<AccountSelection, String> {
    select_account_excluding(
        app,
        provider_id,
        current_account_id,
        auto_switch,
        model_id,
        credits,
        &HashSet::new(),
    )
    .await
}

pub async fn select_account_excluding(
    app: &AppHandle,
    provider_id: &str,
    current_account_id: Option<&str>,
    auto_switch: bool,
    model_id: Option<&str>,
    credits: bool,
    excluded: &HashSet<String>,
) -> Result<AccountSelection, String> {
    let registry = provider_accounts::snapshot(app)?;
    let current = provider_accounts::resolve_account(app, provider_id, current_account_id)?;
    {
        let state = app.state::<ProviderAccountStatusState>();
        let cache = state.native.cache.lock().await;
        if cache
            .get(&current.id)
            .is_some_and(|status| current_status_ready(status, model_id, now_ms()))
        {
            // An unrelated account's status request cannot delay dispatch.
            return Ok(AccountSelection::Ready {
                account_id: current.id,
            });
        }
    }
    let current_status = refresh_account(app, &current, false).await;
    let mut statuses = vec![current_status.clone()];
    let selection = choose(
        &registry.accounts,
        &statuses,
        &current.id,
        false,
        model_id,
        credits,
        now_ms(),
    );
    // Credits on the current account wait until the spares are known: one
    // with plan usage left runs the turn instead.
    if !auto_switch || matches!(selection, Ok((AccountSelection::Ready { .. }, false))) {
        let _ = emit_cached_snapshot(app).await;
        return selection.map(|(selection, _)| selection);
    }
    let current_api = api_billed(&current, Some(&current_status));
    let candidates: Vec<_> = registry
        .accounts
        .iter()
        .filter(|account| {
            !excluded.contains(&account.id) && fallback_candidate(account, &current, current_api)
        })
        .cloned()
        .collect();
    // Look at already-fresh candidates first. A slow unavailable spare must
    // not delay a switch to another account whose allowance is known.
    {
        let state = app.state::<ProviderAccountStatusState>();
        let cache = state.native.cache.lock().await;
        for candidate in &candidates {
            if let Some(status) = cache.get(&candidate.id).filter(|status| {
                !refresh_needed(status, candidate, now_ms())
                    && current_status_ready(status, model_id, now_ms())
            }) {
                statuses.push(status.clone());
            }
        }
    }
    if let Ok((ready @ AccountSelection::Ready { .. }, false)) = choose(
        &registry.accounts,
        &statuses,
        &current.id,
        true,
        model_id,
        credits,
        now_ms(),
    ) {
        let _ = emit_cached_snapshot(app).await;
        return Ok(ready);
    }
    let mut pending = stream::iter(candidates)
        .map(|account| {
            let app = app.clone();
            async move { refresh_account(&app, &account, false).await }
        })
        .buffer_unordered(4);
    while let Some(status) = pending.next().await {
        statuses.retain(|old| old.account_id != status.account_id);
        statuses.push(status);
        if let Ok((ready @ AccountSelection::Ready { .. }, false)) = choose(
            &registry.accounts,
            &statuses,
            &current.id,
            true,
            model_id,
            credits,
            now_ms(),
        ) {
            let _ = emit_cached_snapshot(app).await;
            return Ok(ready);
        }
    }
    let _ = emit_cached_snapshot(app).await;
    choose(
        &registry.accounts,
        &statuses,
        &current.id,
        true,
        model_id,
        credits,
        now_ms(),
    )
    .map(|(selection, _)| selection)
}

/// Owned sandbox sessions (repository and tool-free text) keep their frozen
/// account. They run on leases of the app's own sign-in, so the account's
/// status in the app is theirs: one sign-in and one allowance.
pub(crate) async fn select_owned_account(
    app: &AppHandle,
    provider_id: &str,
    account_id: &str,
    model_id: Option<&str>,
    credits: bool,
) -> Result<AccountSelection, String> {
    let account = provider_accounts::resolve_account(app, provider_id, Some(account_id))?;
    let status = refresh_account(app, &account, false).await;
    let _ = emit_cached_snapshot(app).await;
    choose(
        &[account],
        &[status],
        account_id,
        false,
        model_id,
        credits,
        now_ms(),
    )
    .map(|(selection, _)| selection)
}

/// The choice the first prompt of a new chat of `provider_id` on `model_id`
/// would meet now, made as its dispatch makes it (`prepare_session_account`):
/// the provider's default account, or its CLI sign-in, and the spares
/// automatic switching allows. `None` when Flock reads no allowance for the
/// provider or cannot read it now; the dispatch then lets the bridge answer.
/// A caller starting a chat for an agent learns here, before the chat exists,
/// that its message would only wait for a reset.
pub async fn new_chat_selection(
    app: &AppHandle,
    provider_id: &str,
    model_id: Option<&str>,
) -> Option<AccountSelection> {
    if let Some(identity) = provider_accounts::cli_login_account_id(provider_id) {
        return select_owned_account(app, provider_id, &identity, model_id, true)
            .await
            .ok();
    }
    if !provider_accounts::supports_managed_accounts(provider_id) {
        return None;
    }
    let automatic = provider_accounts::snapshot(app)
        .ok()?
        .automatic_switching
        .get(provider_id)
        .copied()
        .unwrap_or(false);
    select_account(app, provider_id, None, automatic, model_id, true)
        .await
        .ok()
}

fn api_billed(account: &ProviderAccount, status: Option<&ProviderAccountStatus>) -> bool {
    if provider_accounts::spec(&account.provider_id)
        .is_some_and(|spec| spec.connection == ConnectionFlow::ApiKey)
    {
        return false;
    }
    account.auth_method == provider_accounts::AuthMethod::ApiKey
        || status.is_some_and(|status| status.subscription.as_deref() == Some("API"))
}

fn fallback_candidate(
    account: &ProviderAccount,
    current: &ProviderAccount,
    current_api: bool,
) -> bool {
    account.id != current.id
        && account.enabled
        && account.auto_switch
        && account.provider_id == current.provider_id
        && api_billed(account, None) == current_api
}

fn current_status_ready(status: &ProviderAccountStatus, model_id: Option<&str>, now: i64) -> bool {
    !status.stale
        && status.last_attempt_at > 0
        && (0..CACHE_MS).contains(&(now - status.last_attempt_at))
        && (0..STALE_MS).contains(&(now - status.last_updated_at))
        && matches!(status.state, AccountState::Ready | AccountState::Unknown)
        && !exhausted(status, model_id, now).0
}

fn applies(window: &AccountLimitWindow, model_id: Option<&str>) -> bool {
    let Some(scope) = &window.model_id else {
        return true;
    };
    model_id.is_some_and(|model| {
        model
            .to_ascii_lowercase()
            .contains(&scope.to_ascii_lowercase())
    })
}

/// Whether `status` has plan usage spent for `model_id`, and when it resets.
fn exhausted(
    status: &ProviderAccountStatus,
    model_id: Option<&str>,
    now: i64,
) -> (bool, Option<i64>) {
    blocked(status, model_id, false, now)
}

/// Whether a turn of `model_id` cannot run on `status`, and when that ends.
/// With `credits`, a spent window the account's credits cover does not block.
fn blocked(
    status: &ProviderAccountStatus,
    model_id: Option<&str>,
    credits: bool,
    now: i64,
) -> (bool, Option<i64>) {
    let windows: Vec<_> = status
        .limits
        .iter()
        .filter(|window| {
            applies(window, model_id)
                && window.used_percent.is_some_and(|used| used >= 100.0)
                && !(credits && window.covered_by_credits)
        })
        .collect();
    if windows.is_empty() {
        return (status.state == AccountState::Limited, None);
    }
    // Do not assume a quota refilled merely because a cached countdown elapsed.
    // A fresh provider snapshot will establish availability before dispatch.
    let next_reset = if windows
        .iter()
        .all(|window| window.resets_at.is_some_and(|reset| reset > now))
    {
        windows.iter().filter_map(|window| window.resets_at).max()
    } else {
        None
    };
    (true, next_reset)
}

/// [`choose`] for a turn that may draw on credits.
#[cfg(test)]
pub(crate) fn choose_account(
    accounts: &[ProviderAccount],
    statuses: &[ProviderAccountStatus],
    current_id: &str,
    auto_switch: bool,
    model_id: Option<&str>,
    now: i64,
) -> Result<AccountSelection, String> {
    choose(
        accounts,
        statuses,
        current_id,
        auto_switch,
        model_id,
        true,
        now,
    )
    .map(|(selection, _)| selection)
}

/// The account a turn runs on, and whether it runs on that account's
/// credits: plan usage on the current account, then on a spare, and only
/// then, when `credits` allows it, credits on the current account or a spare.
fn choose(
    accounts: &[ProviderAccount],
    statuses: &[ProviderAccountStatus],
    current_id: &str,
    auto_switch: bool,
    model_id: Option<&str>,
    credits: bool,
    now: i64,
) -> Result<(AccountSelection, bool), String> {
    let current = accounts
        .iter()
        .find(|account| account.id == current_id)
        .ok_or("Selected account no longer exists")?;
    if !current.enabled {
        return Err("The selected account is disabled".into());
    }
    let find_status = |id: &str| statuses.iter().find(|status| status.account_id == id);
    let current_status = find_status(current_id);
    let current_blocked = |credits: bool| {
        current_status.is_some_and(|status| blocked(status, model_id, credits, now).0)
    };
    let current_auth_missing = current_status.is_some_and(|status| {
        matches!(
            status.state,
            AccountState::NeedsAuth | AccountState::Disabled
        )
    });
    // A refused account gives way to any spare, but no reset ends a refusal:
    // with nothing else to wait for, the turn goes to it and the provider
    // says again why it refuses.
    let current_refused = current_status.is_some_and(|status| status.refused.is_some());
    let ready = |account_id: &str, on_credits: bool| {
        Ok((
            AccountSelection::Ready {
                account_id: account_id.into(),
            },
            on_credits,
        ))
    };
    if !current_auth_missing && !current_refused && !current_blocked(false) {
        return ready(current_id, false);
    }
    let same_billing = |account: &ProviderAccount| {
        api_billed(account, find_status(&account.id)) == api_billed(current, current_status)
    };
    let candidates: Vec<_> = accounts
        .iter()
        .filter(|account| {
            account.enabled
                && account.provider_id == current.provider_id
                && same_billing(account)
                && (account.id == current_id || (auto_switch && account.auto_switch))
        })
        .collect();
    let spare = |credits: bool| {
        candidates
            .iter()
            .filter(|_| auto_switch)
            .find(|candidate| {
                find_status(&candidate.id).is_some_and(|status| {
                    !status.stale
                        && status.state == AccountState::Ready
                        && !blocked(status, model_id, credits, now).0
                })
            })
            .map(|candidate| candidate.id.as_str())
    };
    if let Some(account_id) = spare(false) {
        return ready(account_id, false);
    }
    if credits {
        if !current_auth_missing && !current_refused && !current_blocked(true) {
            return ready(current_id, true);
        }
        if let Some(account_id) = spare(true) {
            return ready(account_id, true);
        }
    }
    let mut waits: Vec<_> = candidates
        .iter()
        .filter_map(|account| {
            let status = find_status(&account.id)?;
            let (spent, reset) = blocked(status, model_id, credits, now);
            spent.then_some((account, status, reset))
        })
        .collect();
    waits.sort_by_key(|(_, _, reset)| reset.unwrap_or(i64::MAX));
    if let Some((account, _, next_reset)) = waits.first() {
        let reset_tokens_available = waits.iter().any(|(_, status, _)| {
            !status.stale
                && status
                    .reset_tokens
                    .as_ref()
                    .is_some_and(|tokens| tokens.available > 0)
        });
        return Ok((
            AccountSelection::Wait {
                account_id: account.id.clone(),
                next_reset: *next_reset,
                reset_tokens_available,
            },
            false,
        ));
    }
    if current_refused && !current_auth_missing {
        return ready(current_id, false);
    }
    Err("No authenticated account is available for this provider".into())
}

pub(crate) fn is_quota_error(error: &Value) -> bool {
    let quota_kind = |kind: &str| {
        matches!(
            kind.to_ascii_lowercase().as_str(),
            "quota_exhausted"
                | "usagelimitexceeded"
                | "usage_limit_reached"
                | "quota_exceeded"
                | "insufficient_quota"
                | "billing_error"
                | "account_on_hold"
        )
    };
    let mut typed_quota = false;
    for path in [
        "/data/errorKind",
        "/errorKind",
        "/data/codexErrorInfo",
        "/codexErrorInfo",
        "/data/code",
        "/error/code",
        "/code",
    ] {
        if let Some(kind) = error
            .pointer(path)
            .filter(|value| !value.is_null() && !value.is_number())
        {
            // Any explicit non-quota kind wins over prose, even if a provider
            // includes usage-limit advice in a temporary or contextual error.
            if !kind.as_str().is_some_and(quota_kind) {
                return false;
            }
            typed_quota = true;
        }
    }
    for path in [
        "/data/sessionFailure",
        "/_meta/jetbrains/air/sessionFailure",
        "/data/_meta/jetbrains/air/sessionFailure",
    ] {
        if let Some(failure) = error.pointer(path).filter(|value| !value.is_null()) {
            if failure["severity"] != "error"
                || failure["category"] != "limit"
                || !failure["actions"].as_array().is_some_and(Vec::is_empty)
            {
                return false;
            }
            typed_quota = true;
        }
    }
    if typed_quota {
        return true;
    }
    // Grok Build reports an exhausted subscription allowance as HTTP 402.
    // A payment status alone does not establish a usage limit.
    if error.pointer("/data/http_status").and_then(Value::as_u64) == Some(402)
        && error
            .pointer("/data/message")
            .and_then(Value::as_str)
            .is_some_and(|message| {
                message
                    .to_ascii_lowercase()
                    .contains("usage balance exhausted")
            })
    {
        return true;
    }
    // Legacy bridges may only provide text. Restrict fallback to diagnostic
    // fields; arbitrary metadata and quoted transcript content are not errors.
    [
        error.as_str(),
        error.pointer("/message").and_then(Value::as_str),
        error.pointer("/data/message").and_then(Value::as_str),
        error
            .pointer("/data/additionalDetails")
            .and_then(Value::as_str),
    ]
    .into_iter()
    .flatten()
    .any(|text| {
        let text = text.to_ascii_lowercase();
        [
            "quota_exhausted",
            "usagelimitexceeded",
            "usage_limit_reached",
            "quota_exceeded",
            "insufficient_quota",
            "usage limit",
            "hit your limit",
            "weekly limit reached",
            "weekly/monthly limit exhausted",
        ]
        .iter()
        .chain(&LASTING_QUOTA_WORDS)
        .any(|needle| text.contains(needle))
    })
}

/// A provider's refusal of too many requests at once — HTTP 429, or the
/// provider's own words for it — that is not a spent quota (see
/// [`is_quota_error`]). It passes by itself and says nothing about the
/// account. Codex reports one it gave up retrying as "exceeded retry limit,
/// last status: 429 Too Many Requests".
pub(crate) fn is_rate_limit_error(error: &Value) -> bool {
    if is_quota_error(error) {
        return false;
    }
    let rate_kind = |kind: &str| {
        matches!(
            kind.to_ascii_lowercase().as_str(),
            "rate_limit"
                | "ratelimitexceeded"
                | "rate_limit_exceeded"
                | "rate_limit_error"
                | "too_many_requests"
        )
    };
    let typed = [
        "/data/errorKind",
        "/errorKind",
        "/data/codexErrorInfo",
        "/codexErrorInfo",
        "/data/error/type",
        "/error/type",
    ]
    .iter()
    .filter_map(|path| error.pointer(path).and_then(Value::as_str))
    .any(rate_kind);
    let said = [
        error.as_str(),
        error.pointer("/message").and_then(Value::as_str),
        error.pointer("/data/message").and_then(Value::as_str),
        error.pointer("/data/refused").and_then(Value::as_str),
    ]
    .into_iter()
    .flatten()
    .any(|text| {
        let text = text.to_ascii_lowercase();
        text.contains("too many requests")
            || text.contains("rate limit")
            || text.contains("rate-limit")
            || names_status(&text, "429")
    });
    typed || http_statuses(error).any(|status| status == 429) || said
}

/// The HTTP statuses a bridge states in a field of its own.
fn http_statuses(error: &Value) -> impl Iterator<Item = u64> + '_ {
    let direct = [
        "/data/http_status",
        "/data/httpStatus",
        "/data/httpStatusCode",
        "/data/status",
        "/data/kimiTurnError/statusCode",
    ]
    .into_iter()
    .filter_map(|path| error.pointer(path));
    let codex = ["/data/codexErrorInfo", "/codexErrorInfo"]
        .into_iter()
        .filter_map(|path| error.pointer(path).and_then(Value::as_object))
        .flat_map(|info| info.values())
        .flat_map(|detail| {
            ["httpStatusCode", "http_status_code"]
                .into_iter()
                .filter_map(|key| detail.get(key))
        });
    direct.chain(codex).filter_map(Value::as_u64)
}

/// The provider's service failed the request on its own side (overloaded, a
/// passing HTTP 5xx, no model list) and may serve the same request later. A
/// spent quota and a rate limit are not one, nor is a connection that never
/// reached the provider. A kind the bridge names wins over the words beside it.
pub(crate) fn is_outage_error(error: &Value) -> bool {
    if is_quota_error(error) || is_rate_limit_error(error) {
        return false;
    }
    if error.pointer("/data/modelsUnavailable") == Some(&Value::Bool(true))
        // 501 and 505 to 511 answer the same request the same way every time;
        // 520 to 530 are a proxy's (529 is Anthropic's) for a failing origin.
        || http_statuses(error).any(|status| matches!(status, 500 | 502..=504 | 520..=530))
    {
        return true;
    }
    let kinds = [
        "/data/errorKind",
        "/errorKind",
        "/data/codexErrorInfo",
        "/codexErrorInfo",
        "/data/error/type",
        "/error/type",
    ]
    .into_iter()
    .filter_map(|path| error.pointer(path).and_then(Value::as_str))
    .map(str::to_ascii_lowercase)
    // The bridges' names for a failure they could not tell apart.
    .filter(|kind| !matches!(kind.as_str(), "provider_failure" | "unknown" | "other"))
    .collect::<Vec<_>>();
    if !kinds.is_empty() {
        return kinds.iter().any(|kind| {
            matches!(
                kind.as_str(),
                "overloaded"
                    | "overloaded_error"
                    | "server_error"
                    | "serveroverloaded"
                    | "server_overloaded"
                    | "internalservererror"
                    | "internal_server_error"
            )
        });
    }
    // So does a refusal stated without a kind: by the category of a session
    // failure, or by an HTTP status that is no outage. Its words may hold any
    // number, as "messages.503.content" does.
    if matches!(
        error
            .pointer("/data/sessionFailure/category")
            .and_then(Value::as_str),
        Some("request" | "access" | "limit")
    ) || http_statuses(error).any(|status| (400..=599).contains(&status))
    {
        return false;
    }
    [
        error.as_str(),
        error.pointer("/message").and_then(Value::as_str),
        error.pointer("/data/message").and_then(Value::as_str),
    ]
    .into_iter()
    .flatten()
    .any(|text| {
        let text = text.to_ascii_lowercase();
        [
            "overloaded",
            // Codex, whose bridge passes on its words and no kind.
            "at capacity",
            "experiencing high demand",
            // `agy`.
            "(code 500)",
            "service unavailable",
            "temporarily unavailable",
            "bad gateway",
            "gateway timeout",
            "internal server error",
        ]
        .iter()
        .any(|words| text.contains(words))
            || (502..=504)
                .chain(520..=530)
                .any(|status| names_status(&text, &status.to_string()))
    })
}

/// Whether `text` names the HTTP `status` as a number of its own, not as part
/// of a longer one.
fn names_status(text: &str, status: &str) -> bool {
    let bytes = text.as_bytes();
    text.match_indices(status).any(|(at, _)| {
        let before = at.checked_sub(1).map(|index| bytes[index]);
        let after = bytes.get(at + status.len()).copied();
        !before.is_some_and(|byte| byte.is_ascii_alphanumeric())
            && !after.is_some_and(|byte| byte.is_ascii_alphanumeric())
    })
}

/// The quota kinds of an account that no usage reset brings back: billing,
/// an account on hold, no credit left. A change with the provider (a top-up,
/// a plan) does, so they are never waited out, only reported.
pub(crate) const LASTING_QUOTA_KINDS: [&str; 3] =
    ["billing_error", "account_on_hold", "insufficient_quota"];

/// How a provider says a key has nothing to spend, where it names no kind:
/// Z.ai's "Insufficient balance or no resource package. Please recharge."
/// (its code 1113). Z.ai bills by the key: a Standard key spends the
/// account's pay-as-you-go balance on every endpoint, a Coding Plan key the
/// plan. Either can be the user's intent, so Flock reports it as said.
const LASTING_QUOTA_WORDS: [&str; 2] = ["insufficient balance", "no resource package"];

/// Whether a quota error names a limit no reset lifts (see
/// [`LASTING_QUOTA_KINDS`] and [`LASTING_QUOTA_WORDS`]), in a typed field or
/// the provider's message.
pub(crate) fn is_lasting_quota_error(error: &Value) -> bool {
    let typed = [
        "/data/errorKind",
        "/errorKind",
        "/data/codexErrorInfo",
        "/codexErrorInfo",
        "/data/code",
        "/error/code",
        "/code",
    ];
    let said = ["/message", "/data/message"];
    typed
        .iter()
        .filter_map(|path| error.pointer(path).and_then(Value::as_str))
        .map(str::to_ascii_lowercase)
        .any(|kind| LASTING_QUOTA_KINDS.contains(&kind.as_str()))
        || said
            .iter()
            .filter_map(|path| error.pointer(path).and_then(Value::as_str))
            .map(str::to_ascii_lowercase)
            .any(|text| {
                LASTING_QUOTA_KINDS
                    .iter()
                    .chain(&LASTING_QUOTA_WORDS)
                    .any(|kind| text.contains(kind))
            })
}

/// The provider's own sentence in a refusal, without the bridge's
/// "Internal error:" wrapper; never more than a few hundred characters. The
/// host keeps it as `data.refused` once it has put its notice in
/// `data.message`.
pub(crate) fn refusal_words(error: &Value) -> String {
    let said = ["/data/refused", "/data/message", "/message"]
        .iter()
        .filter_map(|path| error.pointer(path).and_then(Value::as_str))
        .map(str::trim)
        .find(|text| !text.is_empty())
        .unwrap_or("The provider refused the request");
    let said = said
        .strip_prefix("Internal error:")
        .map(str::trim_start)
        .unwrap_or(said);
    said.chars().take(300).collect()
}

/// What the operator reads about an account of `provider_id` its provider
/// refused (see [`ProviderAccountStatus::refused`]): the provider's words,
/// and what can change the answer, without guessing which the user meant.
pub(crate) fn refusal_notice(provider_id: &str, words: &str) -> String {
    if provider_id == "zai-acp" {
        // Z.ai bills by the key, not the endpoint: a Standard key spends the
        // pay-as-you-go balance, a Coding Plan key the plan. Its usage read
        // reports the account's plan whichever key asks.
        return format!(
            "Z.ai refused this account's request: \u{201c}{words}\u{201d} A usage reset \
             will not change that. Z.ai bills by the key: a Standard API key spends the \
             account's pay-as-you-go balance, a Personal Coding Plan key spends the GLM \
             Coding Plan. Top up the balance or use a Coding Plan key, whichever you \
             intend, then send again."
        );
    }
    format!(
        "The provider refused this account's request: \u{201c}{words}\u{201d} A usage \
         reset will not change that. Once the account's balance, plan or key is in \
         order with the provider, send again."
    )
}

/// Renews the app's own grant of `account` on Windows (see the agent host's
/// `app_sign_in`): Claude's from its stored refresh token, or with `natural`
/// the CLI's own refresh inside its window; Codex's through its native
/// account read with a refresh.
/// Settles a Claude renewal a stopped app left behind in `home` (see the
/// Claude status adapter): before the grant there is read.
pub(crate) fn recover_claude_renewal(home: &std::path::Path) -> Result<(), String> {
    claude::recover_renewal_copy(home)
}

pub(crate) async fn renew_app_grant(
    app: &AppHandle,
    account: &ProviderAccount,
    natural: bool,
) -> Result<(), String> {
    match account.provider_id.as_str() {
        "claude-acp" if natural => claude::refresh_in_window(app, account).await,
        "claude-acp" => claude::renew_grant(app, account).await,
        "codex-acp" => codex::refresh_grant(app, account).await,
        _ => Err("Flock does not renew this provider's sign-in".into()),
    }
}

/// Notes on `account_id` that its provider refused a turn of `model_id` for a
/// spent allowance. `false` when `error` says no such thing.
pub(crate) async fn record_quota_error(
    app: &AppHandle,
    account_id: &str,
    model_id: Option<&str>,
    error: &Value,
) -> bool {
    if !is_quota_error(error) {
        return false;
    }
    let Ok(account) = provider_accounts::account(app, account_id) else {
        return false;
    };
    let state = app.state::<ProviderAccountStatusState>();
    if is_lasting_quota_error(error) {
        state
            .native
            .record_refused(&account, refusal_words(error))
            .await;
    } else if let Some(window) = (account.provider_id
        == crate::services::agent_host::antigravity::ID)
        .then(|| antigravity::spent_window(model_id, error, now_ms()))
        .flatten()
    {
        state.native.record_spent(&account, window).await;
    } else {
        state.native.record_limited(&account).await;
    }
    let _ = emit_cached_snapshot(app).await;
    true
}

/// A turn on `account_id` was served: a refusal recorded for the account
/// (see [`ProviderAccountStatus::refused`]) is over.
pub(crate) async fn record_served(app: &AppHandle, account_id: &str) {
    let Some(state) = app.try_state::<ProviderAccountStatusState>() else {
        return;
    };
    if state.native.record_served(account_id).await {
        let _ = emit_cached_snapshot(app).await;
    }
}

/// The models the provider itself lists for a stored subscription account, by
/// id and the name it gives each, read with the account's own sign-in. Empty
/// for an account whose provider or billing has no such list to read.
pub(crate) async fn account_models(
    app: &AppHandle,
    account_id: &str,
) -> Result<Vec<(String, Option<String>)>, String> {
    let account = provider_accounts::account(app, account_id)?;
    let claude = provider_accounts::spec(&account.provider_id)
        .is_some_and(|spec| spec.telemetry == Telemetry::Claude);
    if !claude || account.auth_method == provider_accounts::AuthMethod::ApiKey || !account.enabled {
        return Ok(Vec::new());
    }
    claude_resets::fetch_models(app, &account)
        .await
        .map_err(|error| error.to_string())
}

pub async fn consume_reset(
    app: &AppHandle,
    account_id: &str,
    idempotency_key: &str,
    credit_id: Option<&str>,
) -> Result<ResetResult, String> {
    // This method is only exposed by the explicit operator command. No routing
    // setting enables it and neither status refresh nor selection calls it.
    uuid::Uuid::parse_str(idempotency_key)
        .map_err(|_| "A reset requires a valid operation identifier".to_string())?;
    if credit_id.is_some_and(|id| id.trim().is_empty() || id.len() > 512) {
        return Err("Invalid reset credit identifier".into());
    }
    let account = provider_accounts::account(app, account_id)?;
    // The adapter that reads an account's resets is the one that redeems them.
    let telemetry = provider_accounts::spec(&account.provider_id).map(|spec| spec.telemetry);
    if !matches!(telemetry, Some(Telemetry::Claude | Telemetry::Codex))
        || account.auth_method == provider_accounts::AuthMethod::ApiKey
        || !account.enabled
    {
        return Err("This account does not support earned limit resets".into());
    }
    let state = app.state::<ProviderAccountStatusState>();
    let _guard = state.reset_lock.lock().await;
    let slot = state.native.refresh_slot(account_id).await;
    let refresh_guard = slot.gate.lock().await;
    let result = match telemetry {
        Some(Telemetry::Claude) => {
            claude::consume(app, &account, idempotency_key, credit_id).await?
        }
        _ => codex::consume(app, &account, idempotency_key, credit_id).await?,
    };
    drop(refresh_guard);
    invalidate(app, account_id).await;
    // Keep the redemption outcome authoritative even if the subsequent status
    // read fails. A retry must reuse its original idempotency key.
    let _ = fetch_snapshot(app, true).await;
    Ok(result)
}

#[cfg(test)]
mod tests;
