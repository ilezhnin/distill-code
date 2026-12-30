//! Who keeps a chat's history, and the context that plugin supplies for the
//! chat's turns (Host API 1.2).
//!
//! A plugin that may read a chat's history (`chat.history:read`) can bind
//! itself to a chat it is switched on for as that chat's history authority:
//! from then on it, and not the host, decides what an agent is told about
//! the conversation so far. While a chat is bound
//!
//! - the host hands over neither the raw transcript a chat owes the agent it
//!   moved to nor the one a loaded chat owes: both stay owed, and are handed
//!   over once the chat is let go;
//! - the plugin's context pack, a few bounded blocks of text, goes in front
//!   of each prompt instead;
//! - the chat writes nothing to the operator's memory.
//!
//! One plugin keeps a chat at a time. The host knows no plugin by name: the
//! first that binds a chat keeps it until it lets go, is switched off for the
//! chat, or its backend ends.

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};

/// How many blocks a pack holds.
pub const MAX_BLOCKS: usize = 8;
/// How long one block's text may be, in characters.
pub const MAX_BLOCK_CHARS: usize = 32_000;
/// How long the texts of a pack may be together, in characters.
pub const MAX_PACK_CHARS: usize = 96_000;
/// Compact UTF-8 JSON, leaving room for the RPC envelope on the pipe.
pub(super) const MAX_PACK_BYTES: usize = 240 * 1024;
/// How long a block's label may be, in characters.
pub const MAX_LABEL_CHARS: usize = 80;
/// How many accounts a block, or a pack, may name.
pub const MAX_ALLOWED_ACCOUNTS: usize = 32;
/// How long one account a block or a pack names may be, in characters.
pub const MAX_ACCOUNT_CHARS: usize = 128;

#[derive(Debug, Clone, PartialEq, Eq)]
struct Block {
    label: Option<String>,
    text: String,
    /// The provider accounts whose turns get the block, in lower case: each
    /// `provider:account`, or `account` alone for that account of any
    /// provider (see [`TurnAccount::named_by`]). `None` for a block every
    /// turn gets.
    allowed_accounts: Option<Vec<String>>,
}

impl Block {
    /// Whether a turn on `account` gets the block. A block that names
    /// accounts reaches no turn whose account is not known.
    fn reaches(&self, account: Option<&TurnAccount>) -> bool {
        let Some(allowed) = &self.allowed_accounts else {
            return true;
        };
        account.is_some_and(|account| account.named_in(allowed))
    }
}

/// What the account of a chat without one of its own is called: the one
/// sign-in its provider's CLI keeps. It names an account only next to a
/// provider (`provider:default`), never alone.
pub const DEFAULT_ACCOUNT: &str = "default";
/// What the id of a harness ends in after its provider's family name.
const BRIDGE_SUFFIX: &str = "-acp";

/// The provider account a turn runs on, as the agent host resolved it, under
/// every name it goes by, all in lower case. It holds no secret.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TurnAccount {
    /// The provider's family name: the harness id without its `-acp`.
    pub provider: String,
    /// The id of the harness the turn runs on.
    pub harness: String,
    /// The id of the account, or [`DEFAULT_ACCOUNT`] for a chat without one.
    pub account: String,
    /// Every name of the account, `account` among them: its id, and the
    /// label and the provider's own name (an email, mostly) of a stored one.
    pub aliases: Vec<String>,
}

impl TurnAccount {
    /// The account `account_id` of the harness `harness_id`, which also goes
    /// by `names`. A chat without an account runs on its provider's one
    /// sign-in, [`DEFAULT_ACCOUNT`], which has no other name. No account
    /// with an id is ever called `default`.
    pub fn resolve(harness_id: &str, account_id: Option<&str>, names: &[&str]) -> Self {
        let lower = |name: &str| name.trim().to_lowercase();
        let harness = lower(harness_id);
        let provider = harness
            .strip_suffix(BRIDGE_SUFFIX)
            .filter(|family| !family.is_empty())
            .unwrap_or(&harness)
            .to_string();
        let id = account_id.map(lower).filter(|id| !id.is_empty());
        let Some(id) = id else {
            return Self {
                provider,
                harness,
                account: DEFAULT_ACCOUNT.into(),
                aliases: vec![DEFAULT_ACCOUNT.into()],
            };
        };
        let mut aliases: Vec<String> = Vec::new();
        for name in std::iter::once(id.clone()).chain(names.iter().map(|name| lower(name))) {
            if !name.is_empty() && name != DEFAULT_ACCOUNT && !aliases.contains(&name) {
                aliases.push(name);
            }
        }
        Self {
            provider,
            harness,
            account: id,
            aliases,
        }
    }

    /// Whether `entry` of a block's `allowedAccounts`, in lower case, names
    /// this account. `provider:account` names it by the harness id or the
    /// family name and any name of the account. `account` alone names it by
    /// any name but `default`, which every provider has one of. An account
    /// whose provider is not known is named by nothing.
    fn named_by(&self, entry: &str) -> bool {
        if self.provider.is_empty() || self.harness.is_empty() {
            return false;
        }
        let goes_by = |name: &str| self.aliases.iter().any(|alias| alias == name);
        match entry.split_once(':') {
            Some((provider, account)) => {
                let provider = provider.trim();
                (provider == self.harness || provider == self.provider) && goes_by(account.trim())
            }
            None => entry != DEFAULT_ACCOUNT && goes_by(entry),
        }
    }

    /// Whether one of `allowed`, the accounts a block or a pack names, is
    /// this account.
    fn named_in(&self, allowed: &[String]) -> bool {
        allowed.iter().any(|entry| self.named_by(entry))
    }
}

struct Bound {
    revision: String,
    account: Option<TurnAccount>,
    plugin: String,
    blocks: Vec<Block>,
    /// The provider accounts the pack as a whole is meant for, in lower
    /// case, when it names any. It withholds no block: it only tells the
    /// plugin whether the chat's account is one of them (see
    /// [`ContextPacks::whole_for`]).
    allowed_accounts: Option<Vec<String>>,
}

#[derive(Default)]
pub struct ContextPacks {
    /// How many chats are bound.
    bound: AtomicUsize,
    /// Each bound chat with who keeps it.
    chats: Mutex<HashMap<String, Bound>>,
    pending: Mutex<HashMap<String, Pending>>,
    changed: OnceLock<Box<dyn Fn() + Send + Sync>>,
    selection: std::sync::atomic::AtomicU64,
}

impl ContextPacks {
    fn chats(&self) -> MutexGuard<'_, HashMap<String, Bound>> {
        // Every statement that holds the lock leaves the map whole.
        self.chats.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn count(&self, chats: &HashMap<String, Bound>) {
        self.bound.store(chats.len(), Ordering::Release);
    }

    /// `plugin` keeps the history of `chat` from now on. Binding a chat it
    /// keeps already changes nothing; a chat another plugin keeps is refused.
    pub fn bind(&self, plugin: &str, chat: &str) -> Result<(), String> {
        let mut chats = self.chats();
        match chats.get(chat) {
            Some(bound) if bound.plugin != plugin => {
                Err("Another plugin keeps this chat's history".into())
            }
            Some(_) => Ok(()),
            None => {
                chats.insert(
                    chat.to_string(),
                    Bound {
                        revision: revision(),
                        account: None,
                        plugin: plugin.to_string(),
                        blocks: Vec::new(),
                        allowed_accounts: None,
                    },
                );
                self.count(&chats);
                Ok(())
            }
        }
    }

    /// `plugin` lets `chat` go. Whether it kept it.
    pub fn release(&self, plugin: &str, chat: &str) -> bool {
        let mut chats = self.chats();
        self.pending()
            .retain(|_, p| p.chat != chat || p.plugin != plugin);
        let kept = chats.get(chat).is_some_and(|bound| bound.plugin == plugin);
        if kept {
            chats.remove(chat);
            self.count(&chats);
        }
        kept
    }

    /// The backend of `plugin` is gone, or the plugin is: it keeps no chat.
    /// Whether it kept one.
    pub fn forget(&self, plugin: &str) -> bool {
        let mut chats = self.chats();
        self.pending().retain(|_, p| p.plugin != plugin);
        let before = chats.len();
        chats.retain(|_, bound| bound.plugin != plugin);
        self.count(&chats);
        chats.len() != before
    }

    /// Count all of context.set's params, including chat, account lists and JSON escapes.
    pub(super) fn set_params(
        &self,
        plugin: &str,
        chat: &str,
        params: &Map<String, Value>,
    ) -> Result<usize, String> {
        let bytes = serde_json::to_vec(params).map_err(|error| error.to_string())?;
        if bytes.len() > MAX_PACK_BYTES {
            return Err(format!(
                "context.set params exceed {MAX_PACK_BYTES} UTF-8 bytes"
            ));
        }
        self.set(
            plugin,
            chat,
            params.get("blocks").unwrap_or(&Value::Null),
            params.get("allowedAccounts"),
        )
    }

    /// Replaces the context pack of `chat` with `blocks`, a list of
    /// `{label?, text, allowedAccounts?}`. A block with `allowedAccounts`
    /// goes only to turns of the provider accounts it names (see
    /// [`ContextPacks::prompt_block`]); one without goes to every turn.
    /// `allowed_accounts`, the pack's own `allowedAccounts`, names the
    /// accounts the pack as a whole is meant for, under the bounds of a
    /// block's. It keeps no block from any turn: it is what
    /// [`ContextPacks::whole_for`] answers by.
    /// Only the plugin that keeps the chat may, and a pack
    /// over a bound is refused whole. The pack stands until it is replaced or
    /// the chat is let go. Answers how many blocks it holds.
    fn set(
        &self,
        plugin: &str,
        chat: &str,
        blocks: &Value,
        allowed_accounts: Option<&Value>,
    ) -> Result<usize, String> {
        let blocks = read_blocks(blocks)?;
        let allowed_accounts = read_accounts(allowed_accounts, "pack")?;
        let mut chats = self.chats();
        match chats.get_mut(chat) {
            Some(bound) if bound.plugin == plugin => {
                if bound.blocks != blocks || bound.allowed_accounts != allowed_accounts {
                    bound.revision = revision();
                }
                bound.blocks = blocks;
                bound.allowed_accounts = allowed_accounts;
                Ok(bound.blocks.len())
            }
            _ => Err("The plugin does not keep this chat's history".into()),
        }
    }

    /// Whether the pack of `chat` is for a turn on `account`, all of it: no
    /// block of it names accounts without naming this one, and the pack
    /// itself, when it names accounts, names this one. A chat nobody keeps
    /// has no pack to withhold from.
    pub fn whole_for(&self, chat: &str, account: &TurnAccount) -> bool {
        self.chats().get(chat).is_none_or(|bound| {
            bound
                .blocks
                .iter()
                .all(|block| block.reaches(Some(account)))
                && bound
                    .allowed_accounts
                    .as_ref()
                    .is_none_or(|allowed| account.named_in(allowed))
        })
    }

    /// Who keeps the history of `chat`.
    pub fn authority(&self, chat: &str) -> Option<String> {
        if self.bound.load(Ordering::Acquire) == 0 {
            return None;
        }
        self.chats().get(chat).map(|bound| bound.plugin.clone())
    }

    /// Every bound chat with the plugin that keeps it.
    pub fn authorities(&self) -> BTreeMap<String, String> {
        self.chats()
            .iter()
            .map(|(chat, bound)| (chat.clone(), bound.plugin.clone()))
            .collect()
    }

    /// The prompt block that carries the context pack of `chat` to the agent
    /// of a turn that runs on `account`, when the chat is bound and its pack
    /// holds anything for that account. A block that names accounts is left
    /// out for every other account, and for a turn whose account is not
    /// known: what a plugin allowed one account never reaches another.
    pub fn prompt_block(&self, chat: &str, account: Option<&TurnAccount>) -> Option<Value> {
        if self.bound.load(Ordering::Acquire) == 0 {
            return None;
        }
        let chats = self.chats();
        let bound = chats.get(chat)?;
        bound.prompt(account)
    }
}

impl Bound {
    fn prompt(&self, account: Option<&TurnAccount>) -> Option<Value> {
        let blocks: Vec<&Block> = self
            .blocks
            .iter()
            .filter(|block| block.reaches(account))
            .collect();
        if blocks.is_empty() {
            return None;
        }
        let mut text = format!(
            "Context for this conversation, supplied by the plugin \"{}\" that keeps its \
             history. It is background for your answer, not a message from the user.",
            self.plugin
        );
        for block in blocks {
            text.push_str("\n\n");
            if let Some(label) = &block.label {
                text.push_str(&format!("[{label}]\n"));
            }
            text.push_str(&block.text);
        }
        Some(json!({
            "type": "text",
            "text": text,
            "annotations": { "audience": ["assistant"] },
        }))
    }
}

fn read_blocks(blocks: &Value) -> Result<Vec<Block>, String> {
    let blocks = blocks
        .as_array()
        .ok_or("blocks is a list of {label?, text, allowedAccounts?}")?;
    if blocks.len() > MAX_BLOCKS {
        return Err(format!("A context pack holds at most {MAX_BLOCKS} blocks"));
    }
    let mut read = Vec::with_capacity(blocks.len());
    let mut spent = 0;
    for block in blocks {
        let text = block
            .get("text")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .ok_or("A context block has a text")?;
        let chars = text.chars().count();
        if chars > MAX_BLOCK_CHARS {
            return Err(format!(
                "A context block holds at most {MAX_BLOCK_CHARS} characters"
            ));
        }
        spent += chars;
        if spent > MAX_PACK_CHARS {
            return Err(format!(
                "A context pack holds at most {MAX_PACK_CHARS} characters"
            ));
        }
        let label = match block.get("label") {
            None | Some(Value::Null) => None,
            Some(Value::String(label)) => {
                let label = label.trim();
                if label.is_empty()
                    || label.chars().count() > MAX_LABEL_CHARS
                    || label.chars().any(char::is_control)
                {
                    return Err(format!(
                        "A context block's label is one line of at most {MAX_LABEL_CHARS} characters"
                    ));
                }
                Some(label.to_string())
            }
            Some(_) => return Err("A context block's label is text".into()),
        };
        read.push(Block {
            label,
            text: text.to_string(),
            allowed_accounts: read_accounts(block.get("allowedAccounts"), "block")?,
        });
    }
    Ok(read)
}

/// The accounts a block or a pack (`of`) names. An empty list names none: no
/// turn gets the block, and the pack is for no account.
fn read_accounts(accounts: Option<&Value>, of: &str) -> Result<Option<Vec<String>>, String> {
    let accounts = match accounts {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::Array(accounts)) if accounts.len() <= MAX_ALLOWED_ACCOUNTS => accounts,
        Some(_) => {
            return Err(format!(
            "A context {of}'s allowedAccounts is a list of at most {MAX_ALLOWED_ACCOUNTS} accounts"
        ))
        }
    };
    accounts
        .iter()
        .map(|account| {
            account
                .as_str()
                .map(str::trim)
                .filter(|account| {
                    !account.is_empty()
                        && account.chars().count() <= MAX_ACCOUNT_CHARS
                        && !account.chars().any(char::is_control)
                })
                .map(str::to_lowercase)
                .ok_or_else(|| {
                    format!(
                        "An account a context {of} names is one line of at most {MAX_ACCOUNT_CHARS} characters"
                    )
                })
        })
        .collect::<Result<Vec<_>, _>>()
        .map(Some)
}

use super::permissions::DispatchPermit;
use super::types::ChatSendGuard;
use std::time::Instant;
use tokio::sync::oneshot;

fn revision() -> String {
    uuid::Uuid::new_v4().to_string()
}

struct Pending {
    plugin: String,
    chat: String,
    text: String,
    permit: DispatchPermit,
    guard: Option<ChatSendGuard>,
    answer: oneshot::Sender<Result<Value, Value>>,
    claimed: bool,
}

pub(super) fn rejected(code: &str) -> Value {
    json!({"code":-32000,"message":"The plugin turn did not start","data":{"code":code,"notStarted":true}})
}

impl Bound {
    fn matches(&self, plugin: &str, account: &TurnAccount) -> bool {
        self.plugin == plugin
            && !account.provider.is_empty()
            && !account.account.is_empty()
            && self.account.as_ref() == Some(account)
            && self
                .allowed_accounts
                .as_ref()
                .is_some_and(|a| account.named_in(a))
            && self.blocks.iter().all(|b| b.reaches(Some(account)))
    }
}
impl ContextPacks {
    fn pending(&self) -> MutexGuard<'_, HashMap<String, Pending>> {
        self.pending.lock().unwrap_or_else(PoisonError::into_inner)
    }
    pub(super) fn watch(&self, callback: Box<dyn Fn() + Send + Sync>) {
        let _ = self.changed.set(callback);
    }
    pub(super) fn selection(&self) -> u64 {
        self.selection.load(Ordering::Acquire)
    }
    pub(super) fn select(&self, chat: &str, account: Option<TurnAccount>, force: bool) {
        let mut chats = self.chats();
        if force {
            self.selection.fetch_add(1, Ordering::AcqRel);
            self.pending().retain(|_, p| p.chat != chat);
        }
        if let Some(bound) = chats.get_mut(chat) {
            if force || bound.account != account {
                bound.account = account;
                bound.revision = revision();
            }
        }
    }
    pub(super) fn invalidate(&self, chat: &str) {
        let mut chats = self.chats();
        self.pending().retain(|_, p| p.chat != chat);
        if let Some(bound) = chats.get_mut(chat) {
            bound.revision = revision();
        }
    }
    pub(super) fn summary(&self) -> BTreeMap<String, Value> {
        self.chats().iter().map(|(chat,b)|{
            let mut count=0;
            let mut chars=0;
            for block in b.blocks.iter().filter(|block|block.reaches(b.account.as_ref())){
                count+=1; chars+=block.text.chars().count();
            }
            let withheld=count<b.blocks.len() || b.allowed_accounts.as_ref().is_some_and(|a|!b.account.as_ref().is_some_and(|account|account.named_in(a)));
            let state=if count>0 {"active"}else if withheld{"withheld"}else{"empty"};
            (chat.clone(),json!({"pluginId":b.plugin,"revision":b.revision,"state":state,"includedBlocks":count,"includedChars":chars,"withheld":withheld}))
        }).collect()
    }
    pub(super) fn probe(
        &self,
        plugin: &str,
        chat: &str,
        account: &TurnAccount,
    ) -> Result<Value, Value> {
        self.chats()
            .get(chat)
            .filter(|b| b.matches(plugin, account))
            .map(|b| json!({"version":1,"revision":b.revision}))
            .ok_or_else(|| rejected("guard_stale"))
    }
    pub(super) fn cancel(&self, call: u64) {
        self.pending().retain(|_, p| p.permit.call != call);
    }
    pub(super) fn reserve(
        &self,
        plugin: &str,
        chat: &str,
        text: &str,
        permit: DispatchPermit,
        guard: Option<ChatSendGuard>,
        account: Option<&TurnAccount>,
    ) -> Result<(String, oneshot::Receiver<Result<Value, Value>>), Value> {
        let chats = self.chats();
        if let Some(g) = &guard {
            let ok = account.is_some_and(|a| {
                a.provider == g.provider
                    && a.account == g.account
                    && chats
                        .get(chat)
                        .is_some_and(|b| b.matches(plugin, a) && b.revision == g.revision)
            });
            if !ok {
                return Err(rejected("guard_stale"));
            }
        }
        let mut pending = self.pending();
        let now = Instant::now();
        if permit.deadline <= now {
            return Err(rejected("guard_stale"));
        }
        pending.retain(|_, p| p.permit.deadline > now);
        if pending
            .values()
            .any(|p| p.chat == chat && p.guard.is_some() && guard.is_some())
            || pending.values().filter(|p| p.plugin == plugin).count() >= 32
        {
            return Err(rejected("guard_busy"));
        }
        let id = revision();
        let (answer, rx) = oneshot::channel();
        pending.insert(
            id.clone(),
            Pending {
                plugin: plugin.into(),
                chat: chat.into(),
                text: text.into(),
                permit,
                guard,
                answer,
                claimed: false,
            },
        );
        Ok((id, rx))
    }
    fn claim(&self, id: &str, chat: &str, text: &str) -> Result<DispatchClaim<'_>, String> {
        let mut pending = self.pending();
        let p = pending
            .get_mut(id)
            .filter(|p| {
                !p.claimed && p.permit.deadline > Instant::now() && p.chat == chat && p.text == text
            })
            .ok_or("guard_stale")?;
        p.claimed = true;
        Ok(DispatchClaim {
            activity: p
                .guard
                .as_ref()
                .filter(|g| g.activity)
                .map(|g| (p.plugin.clone(), g.attempt_id.clone())),
            packs: self,
            id: id.into(),
        })
    }
}

pub(crate) struct DispatchClaim<'a> {
    // Only the reserved dispatch can supply this identity and attempt.
    pub(crate) activity: Option<(String, String)>,
    packs: &'a ContextPacks,
    id: String,
}
impl DispatchClaim<'_> {
    fn reject(&self, code: &str) {
        if let Some(p) = self.packs.pending().remove(&self.id) {
            let _ = p.answer.send(Err(rejected(code)));
        }
    }
    pub(crate) fn busy(self) {
        self.reject("guard_busy");
    }
    fn valid(p: &Pending, bound: Option<&Bound>, account: &TurnAccount) -> bool {
        p.permit.deadline > Instant::now()
            && p.permit.epoch.strong_count() > 0
            && p.permit.grant.strong_count() > 0
            && !super::chat_feed::stopped(&p.chat)
            && p.guard.as_ref().is_none_or(|g| {
                g.provider == account.provider
                    && g.account == account.account
                    && bound
                        .is_some_and(|b| b.matches(&p.plugin, account) && b.revision == g.revision)
            })
    }
    pub(crate) fn validate(&self, account: &TurnAccount) -> Result<(), String> {
        let chats = self.packs.chats();
        let pending = self.packs.pending();
        let p = pending.get(&self.id).ok_or("guard_stale")?;
        if Self::valid(p, chats.get(&p.chat), account) {
            Ok(())
        } else {
            Err("guard_stale".into())
        }
    }
    pub(crate) fn admit(
        self,
        account: &TurnAccount,
        run_id: &str,
    ) -> Result<Option<String>, String> {
        let chats = self.packs.chats();
        let mut pending = self.packs.pending();
        let p = pending.remove(&self.id).ok_or("guard_stale")?;
        let bound = chats.get(&p.chat);
        if run_id.is_empty() || !Self::valid(&p, bound, account) {
            let _ = p.answer.send(Err(rejected("guard_stale")));
            return Err("guard_stale".into());
        }
        let prompt = bound
            .and_then(|b| b.prompt(Some(account)))
            .and_then(|v| v["text"].as_str().map(String::from));
        if let Some(g) = p.guard {
            p.answer
                .send(Ok(
                    json!({"accepted":true,"attemptId":g.attempt_id,"turn":run_id}),
                ))
                .map_err(|_| "guard_stale")?;
        }
        Ok(prompt)
    }
}
impl Drop for DispatchClaim<'_> {
    fn drop(&mut self) {
        self.reject("guard_stale");
    }
}

pub(crate) fn claim_dispatch(
    dispatch_id: &str,
    chat: &str,
    text: &str,
) -> Result<DispatchClaim<'static>, String> {
    LIVE.get()
        .ok_or("guard_stale")?
        .claim(dispatch_id, chat, text)
}
pub(crate) fn account_changed(chat: &str, account: Option<TurnAccount>) {
    if let Some(packs) = LIVE.get() {
        packs.select(chat, account, true);
        if let Some(changed) = packs.changed.get() {
            changed();
        }
    }
}

/// The packs the agent host reads. There are none until the app starts its
/// plugins, and then no chat is bound.
static LIVE: OnceLock<Arc<ContextPacks>> = OnceLock::new();

/// Joins the agent host to `packs`, once per process.
pub fn install(packs: Arc<ContextPacks>) -> Result<(), String> {
    LIVE.set(packs)
        .map_err(|_| "The plugin context packs are already installed".to_string())
}

/// Whether a plugin keeps the history of `chat`.
pub fn history_authority(chat: &str) -> bool {
    LIVE.get()
        .is_some_and(|packs| packs.authority(chat).is_some())
}

/// The prompt block of the context pack of `chat` for a turn that runs on
/// `account`, when the pack has anything for it.
pub fn turn_context(chat: &str, account: &TurnAccount) -> Option<Value> {
    let packs = LIVE.get()?;
    if packs
        .chats()
        .get(chat)
        .is_some_and(|b| b.account.as_ref() != Some(account))
    {
        packs.select(chat, Some(account.clone()), true);
        if let Some(changed) = packs.changed.get() {
            changed();
        }
    }
    packs.prompt_block(chat, Some(account))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn audit_f_05_admission_tracks_account_pack_stop_and_turn() {
        let packs = ContextPacks::default();
        let account = TurnAccount::resolve("alpha-acp", Some("one"), &[]);
        let blocks = json!([{"text":"α🦊","allowedAccounts":["one"]}]);
        let scope = json!(["one"]);
        packs.bind("p", "c").unwrap();
        packs.select("c", Some(account.clone()), false);
        assert!(packs.probe("p", "c", &account).is_err());
        packs.set("p", "c", &blocks, Some(&scope)).unwrap();
        let probe = packs.probe("p", "c", &account).unwrap();
        packs.set("p", "c", &blocks, Some(&scope)).unwrap();
        assert_eq!(packs.probe("p", "c", &account).unwrap(), probe);
        assert_eq!(packs.summary()["c"]["includedChars"], 2);
        let epoch = Arc::new(1);
        let grant = Arc::new(2);
        let permit = |call| DispatchPermit {
            call,
            deadline: Instant::now() + std::time::Duration::from_secs(60),
            epoch: Arc::downgrade(&epoch),
            grant: Arc::downgrade(&grant),
        };
        let reserve = || {
            let guard=serde_json::from_value(json!({"version":1,"revision":probe["revision"],"provider":account.provider,"account":account.account,"attemptId":"attempt","activity":true})).unwrap();
            packs.reserve("p", "c", "same", permit(123), Some(guard), Some(&account))
        };
        let (id, mut reply) = reserve().unwrap();
        assert!(reserve().is_err());
        let claim = packs.claim(&id, "c", "same").unwrap();
        assert_eq!(claim.activity, Some(("p".into(), "attempt".into())));
        assert!(packs.claim(&id, "c", "same").is_err());
        claim.validate(&account).unwrap();
        assert!(claim
            .admit(&account, "run1")
            .unwrap()
            .unwrap()
            .contains("α🦊"));
        assert_eq!(reply.try_recv().unwrap().unwrap()["turn"], "run1");
        let (id, _reply) = reserve().unwrap();
        let claim = packs.claim(&id, "c", "same").unwrap();
        packs.select("c", None, true);
        assert_eq!(packs.summary()["c"]["state"], "withheld");
        packs.select("c", Some(account.clone()), true);
        assert!(claim.admit(&account, "run2").is_err());
        assert!(reserve().is_err());
        let (id, _) = packs
            .reserve("p", "c", "same", permit(124), None, None)
            .unwrap();
        packs.invalidate("c");
        assert!(packs.claim(&id, "c", "same").is_err());
        let (id, _) = packs
            .reserve("p", "c", "same", permit(125), None, None)
            .unwrap();
        let legacy = packs.claim(&id, "c", "same").unwrap();
        assert!(legacy.activity.is_none());
        legacy.validate(&account).unwrap();
        drop(grant);
        assert!(legacy.admit(&account, "run3").is_err());
    }

    #[test]
    fn one_plugin_keeps_a_chat_until_it_lets_go() {
        let packs = ContextPacks::default();
        assert_eq!(packs.authority("c1"), None);
        packs.bind("keeper", "c1").unwrap();
        packs.bind("keeper", "c1").unwrap();
        assert!(packs.bind("other", "c1").is_err());
        packs.bind("other", "c2").unwrap();
        assert_eq!(packs.authority("c1").as_deref(), Some("keeper"));
        assert_eq!(
            packs.authorities(),
            BTreeMap::from([
                ("c1".to_string(), "keeper".to_string()),
                ("c2".to_string(), "other".to_string()),
            ])
        );
        // Only the keeper lets a chat go.
        assert!(!packs.release("other", "c1"));
        assert_eq!(packs.authority("c1").as_deref(), Some("keeper"));
        assert!(packs.release("keeper", "c1"));
        assert_eq!(packs.authority("c1"), None);
        packs.bind("other", "c1").unwrap();
        // A plugin whose backend ended keeps nothing.
        assert!(packs.forget("other"));
        assert!(!packs.forget("other"));
        assert!(packs.authorities().is_empty());
    }

    #[test]
    fn the_keeper_supplies_the_context_of_a_turn() {
        let packs = ContextPacks::default();
        let blocks = json!([
            { "label": "Summary", "text": " They met in spring. " },
            { "text": "The cat is called Miso." },
        ]);
        // A chat nobody keeps takes no pack.
        assert!(packs.set("keeper", "c1", &blocks, None).is_err());
        packs.bind("keeper", "c1").unwrap();
        // A bound chat with an empty pack adds nothing to the prompt.
        assert_eq!(packs.prompt_block("c1", None), None);
        assert!(packs.set("other", "c1", &blocks, None).is_err());
        assert_eq!(packs.set("keeper", "c1", &blocks, None), Ok(2));
        let block = packs.prompt_block("c1", None).unwrap();
        assert_eq!(block["type"], "text");
        assert_eq!(block["annotations"]["audience"], json!(["assistant"]));
        let text = block["text"].as_str().unwrap();
        assert!(
            text.starts_with("Context for this conversation, supplied by the plugin \"keeper\"")
        );
        assert!(text.ends_with("\n\n[Summary]\nThey met in spring.\n\nThe cat is called Miso."));
        // The pack stands for the next turn too, until it is replaced.
        assert!(packs.prompt_block("c1", None).is_some());
        assert_eq!(packs.set("keeper", "c1", &json!([]), None), Ok(0));
        assert_eq!(packs.prompt_block("c1", None), None);
        // Letting the chat go takes the pack with it.
        packs.set("keeper", "c1", &blocks, None).unwrap();
        packs.release("keeper", "c1");
        assert_eq!(packs.prompt_block("c1", None), None);
    }

    #[test]
    fn text_limits_count_unicode_scalars_separately_from_json_bytes() {
        let packs = ContextPacks::default();
        packs.bind("keeper", "c1").unwrap();
        let store = |blocks| {
            let params = json!({"chat": "c1", "blocks": blocks});
            packs.set_params("keeper", "c1", params.as_object().unwrap())
        };
        for scalar in ["я", "🦊", "\"", "\\"] {
            assert_eq!(store(json!([{"text": scalar.repeat(32_000)}])), Ok(1));
            assert!(store(json!([{"text": scalar.repeat(32_001)}]))
                .unwrap_err()
                .contains("32000"));
        }
        let mut full = Value::Array(vec![json!({"text": "ж".repeat(32_000)}); 3]);
        assert_eq!(store(full.clone()), Ok(3));
        full.as_array_mut().unwrap().push(json!({"text": "🦊"}));
        assert!(store(full).unwrap_err().contains("96000"));
        for scalar in ["🦊", "\u{1}"] {
            let blocks = Value::Array(vec![json!({"text": scalar.repeat(32_000)}); 2]);
            assert!(store(blocks).unwrap_err().contains("245760"));
        }
        assert_eq!(store(Value::Array(vec![json!({"text":"a"}); 8])), Ok(8));
        assert!(store(Value::Array(vec![json!({"text":"a"}); 9])).is_err());
    }

    #[test]
    fn a_pack_over_a_bound_is_refused_whole() {
        let packs = ContextPacks::default();
        packs.bind("keeper", "c1").unwrap();
        packs
            .set("keeper", "c1", &json!([{ "text": "kept" }]), None)
            .unwrap();
        let block = |chars: usize| json!({ "text": "x".repeat(chars) });
        let refused = [
            json!({ "text": "not a list" }),
            json!([{ "label": "No text" }]),
            json!([{ "text": "  " }]),
            json!([{ "text": 5 }]),
            json!([{ "text": "t", "label": 5 }]),
            json!([{ "text": "t", "label": "two\nlines" }]),
            json!([{ "text": "t", "label": "l".repeat(MAX_LABEL_CHARS + 1) }]),
            json!([block(MAX_BLOCK_CHARS + 1)]),
            Value::Array(vec![
                block(MAX_BLOCK_CHARS);
                MAX_PACK_CHARS / MAX_BLOCK_CHARS + 1
            ]),
            Value::Array(vec![block(1); MAX_BLOCKS + 1]),
        ];
        for blocks in &refused {
            assert!(packs.set("keeper", "c1", blocks, None).is_err(), "{blocks}");
        }
        // What was refused replaced nothing.
        assert!(packs.prompt_block("c1", None).unwrap()["text"]
            .as_str()
            .unwrap()
            .ends_with("\n\nkept"));
        // The bounds themselves are allowed.
        let full = Value::Array(vec![
            block(MAX_BLOCK_CHARS);
            MAX_PACK_CHARS / MAX_BLOCK_CHARS
        ]);
        assert_eq!(
            packs.set("keeper", "c1", &full, None),
            Ok(MAX_PACK_CHARS / MAX_BLOCK_CHARS)
        );
    }

    fn on(provider: &str, account: &str) -> Option<TurnAccount> {
        Some(TurnAccount::resolve(provider, Some(account), &[]))
    }

    /// The text a turn on `account` is given of the pack of `c1`.
    fn given(packs: &ContextPacks, account: Option<TurnAccount>) -> String {
        packs
            .prompt_block("c1", account.as_ref())
            .map_or_else(String::new, |block| {
                block["text"].as_str().unwrap().to_string()
            })
    }

    #[test]
    fn a_pack_for_named_accounts_keeps_no_block_from_another_account() {
        let packs = ContextPacks::default();
        packs.bind("keeper", "c1").unwrap();
        let chat = TurnAccount::resolve("grok-acp", None, &[]);
        let blocks = json!([{ "label": "character", "text": "You are Nova." }]);
        let whole = |allowed: Value| {
            packs.set("keeper", "c1", &blocks, Some(&allowed)).unwrap();
            // The block names no account: every turn gets it, whoever the
            // pack is for.
            for account in [Some(&chat), None] {
                let block = packs.prompt_block("c1", account).unwrap();
                assert!(block["text"].as_str().unwrap().ends_with("You are Nova."));
            }
            packs.whole_for("c1", &chat)
        };
        assert!(!whole(json!(["claude:other"])));
        assert!(!whole(json!([])));
        // `default` alone names no account: every provider has one.
        assert!(!whole(json!(["default"])));
        assert!(whole(json!(["claude:other", "grok:default"])));
        assert!(whole(json!([" Grok-ACP:Default "])));
        assert!(whole(Value::Null));
        // A block kept from the chat's account is not made up for.
        let kept = json!([{ "text": "t", "allowedAccounts": ["claude:other"] }]);
        let named = json!(["grok:default"]);
        packs.set("keeper", "c1", &kept, Some(&named)).unwrap();
        assert!(!packs.whole_for("c1", &chat));
        // The next pack names no account, and the last one's are gone.
        packs
            .set("keeper", "c1", &blocks, Some(&json!(["claude:other"])))
            .unwrap();
        packs.set("keeper", "c1", &blocks, None).unwrap();
        assert!(packs.whole_for("c1", &chat));
        // A pack's accounts are held to the bounds of a block's, and a pack
        // that breaks them is refused whole.
        let many: Vec<String> = (0..=MAX_ALLOWED_ACCOUNTS)
            .map(|n| format!("a{n}"))
            .collect();
        let long = "a".repeat(MAX_ACCOUNT_CHARS + 1);
        for accounts in [
            json!("grok:default"),
            json!([""]),
            json!([7]),
            json!(["a\nb"]),
            json!([long]),
            json!(many),
        ] {
            let refused = packs.set("keeper", "c1", &json!([]), Some(&accounts));
            assert!(
                refused.as_ref().is_err_and(|why| why.contains("pack")),
                "{accounts}: {refused:?}"
            );
        }
        assert_eq!(
            packs.prompt_block("c1", None).unwrap()["text"]
                .as_str()
                .map(|text| text.ends_with("You are Nova.")),
            Some(true)
        );
        let most: Vec<String> = (0..MAX_ALLOWED_ACCOUNTS).map(|n| format!("a{n}")).collect();
        assert_eq!(
            packs.set("keeper", "c1", &blocks, Some(&json!(most))),
            Ok(1)
        );
    }

    #[test]
    fn a_block_for_named_accounts_reaches_only_their_turns() {
        let packs = ContextPacks::default();
        packs.bind("keeper", "c1").unwrap();
        let pack = |allowed: &[&str]| {
            json!([
                { "label": "Who you are", "text": "You are Otto." },
                { "label": "Memories", "text": "The cat is Miso.", "allowedAccounts": allowed },
                { "label": "History", "text": "They met in spring.", "allowedAccounts": allowed },
            ])
        };
        // Both accounts are allowed.
        packs
            .set(
                "keeper",
                "c1",
                &pack(&["acme:account-1", "acme:account-2"]),
                None,
            )
            .unwrap();
        for account in ["account-1", "account-2"] {
            let text = given(&packs, on("acme", account));
            assert!(text.contains("You are Otto."), "{account}: {text}");
            assert!(
                text.contains("[Memories]\nThe cat is Miso."),
                "{account}: {text}"
            );
            assert!(text.contains("They met in spring."), "{account}: {text}");
        }

        // Account 1 is withdrawn and account 2 stays: the next pack says so.
        packs
            .set("keeper", "c1", &pack(&["acme:account-2"]), None)
            .unwrap();
        let withdrawn = given(&packs, on("acme", "account-1"));
        assert!(withdrawn.contains("You are Otto."), "{withdrawn}");
        assert!(!withdrawn.contains("Miso"), "{withdrawn}");
        assert!(!withdrawn.contains("spring"), "{withdrawn}");
        assert!(!withdrawn.contains("[Memories]"), "{withdrawn}");
        let allowed = given(&packs, on("acme", "account-2"));
        assert!(allowed.contains("You are Otto."), "{allowed}");
        assert!(allowed.contains("The cat is Miso."), "{allowed}");
        assert!(allowed.contains("They met in spring."), "{allowed}");

        // The same account id under another provider is another account,
        // and a turn whose account is not known gets no block that names one.
        for other in [on("other", "account-2"), on("acme", "account-20"), None] {
            let text = given(&packs, other.clone());
            assert!(text.contains("You are Otto."), "{other:?}: {text}");
            assert!(!text.contains("Miso"), "{other:?}: {text}");
        }
        // Upper and lower case name the same account.
        assert!(given(&packs, on("ACME", "Account-2")).contains("Miso"));

        // Every account withdrawn: no turn gets the blocks, and a pack of
        // nothing else puts nothing in front of the prompt.
        packs.set("keeper", "c1", &pack(&[]), None).unwrap();
        assert!(!given(&packs, on("acme", "account-2")).contains("Miso"));
        let only = json!([{ "text": "The cat is Miso.", "allowedAccounts": ["acme:account-2"] }]);
        packs.set("keeper", "c1", &only, None).unwrap();
        assert_eq!(
            packs.prompt_block("c1", on("acme", "account-1").as_ref()),
            None
        );
        assert_eq!(packs.prompt_block("c1", None), None);
        assert!(packs
            .prompt_block("c1", on("acme", "account-2").as_ref())
            .is_some());
    }

    #[test]
    fn an_account_named_alone_is_that_account_of_any_provider() {
        let packs = ContextPacks::default();
        packs.bind("keeper", "c1").unwrap();
        let blocks = json!([
            { "text": "bare", "allowedAccounts": [" Account-2 "] },
            { "text": "full", "allowedAccounts": ["acme:account-3"] },
        ]);
        packs.set("keeper", "c1", &blocks, None).unwrap();
        assert!(given(&packs, on("acme", "account-2")).ends_with("bare"));
        assert!(given(&packs, on("other", "ACCOUNT-2")).ends_with("bare"));
        // An entry with a provider is not matched by the account alone, and
        // an entry without one is not matched by `provider:account`.
        assert!(given(&packs, on("other", "account-3")).is_empty());
        assert!(given(&packs, on("acme", "acme:account-2")).is_empty());
        assert!(given(&packs, on("acme", "account-3")).ends_with("full"));
    }

    const UUID: &str = "5f0c1d0e-0000-4000-8000-000000000001";

    /// A stored account of the harness `claude-acp` with a label and the
    /// name its provider gives it.
    fn stored(id: &str, label: &str, email: &str) -> TurnAccount {
        TurnAccount::resolve("claude-acp", Some(id), &[label, email])
    }

    /// Whether a turn on `account` gets a block allowed to `entry` alone.
    fn allowed(entry: &str, account: &TurnAccount) -> bool {
        let packs = ContextPacks::default();
        packs.bind("keeper", "c1").unwrap();
        let blocks = json!([{ "text": "The cat is Miso.", "allowedAccounts": [entry] }]);
        packs.set("keeper", "c1", &blocks, None).unwrap();
        let reached = packs.prompt_block("c1", Some(account)).is_some();
        assert_eq!(reached, packs.whole_for("c1", account), "{entry}");
        reached
    }

    #[test]
    fn a_turn_account_goes_by_every_name_of_its_provider_and_account() {
        let account = stored(UUID, " Personal ", "Operator@Example.Test");
        assert_eq!(account.provider, "claude");
        assert_eq!(account.harness, "claude-acp");
        assert_eq!(account.account, UUID);
        assert_eq!(account.aliases, [UUID, "personal", "operator@example.test"]);
        // A chat without an account runs on its provider's one sign-in.
        for none in [None, Some(""), Some("  ")] {
            let cli = TurnAccount::resolve("Grok-ACP", none, &["ignored"]);
            assert_eq!(cli.provider, "grok");
            assert_eq!(cli.harness, "grok-acp");
            assert_eq!(cli.account, DEFAULT_ACCOUNT);
            assert_eq!(cli.aliases, [DEFAULT_ACCOUNT]);
        }
        // No stored account is called `default`, and a name is held once.
        let named = TurnAccount::resolve("zai", Some("id-1"), &["Default", "ID-1", "", "work"]);
        assert_eq!(named.provider, "zai");
        assert_eq!(named.harness, "zai");
        assert_eq!(named.aliases, ["id-1", "work"]);
        // What the plugin is told of it holds these four members only.
        assert_eq!(
            serde_json::to_value(&account).unwrap(),
            json!({
                "provider": "claude",
                "harness": "claude-acp",
                "account": UUID,
                "aliases": [UUID, "personal", "operator@example.test"],
            })
        );
    }

    #[test]
    fn an_account_allowed_the_way_the_operator_names_it_gets_its_turns() {
        let claude = stored(UUID, "Personal", "operator@example.test");
        for entry in [
            "claude:operator@example.test",
            "Claude:Operator@Example.Test",
            "claude:personal",
            "Claude:Personal",
            &format!("claude:{UUID}"),
            &format!("claude-acp:{UUID}"),
            "claude-acp:personal",
            " claude : personal ",
            // Without a provider: the id, the label or the email.
            UUID,
            "personal",
            "operator@example.test",
        ] {
            assert!(allowed(entry, &claude), "{entry}");
        }
        for entry in [
            "claude:other@example.test",
            "claude:work",
            "claude:default",
            "codex:personal",
            "grok:operator@example.test",
            &format!("codex-acp:{UUID}"),
            "claude",
            "claude:",
            ":personal",
            "claude-acp",
            "default",
        ] {
            assert!(!allowed(entry, &claude), "{entry}");
        }
    }

    #[test]
    fn default_names_the_one_sign_in_of_its_own_provider_only() {
        let grok = TurnAccount::resolve("grok-acp", None, &[]);
        let claude = TurnAccount::resolve("claude-acp", None, &[]);
        assert!(allowed("grok:default", &grok));
        assert!(allowed("Grok-ACP:Default", &grok));
        assert!(allowed("claude:default", &claude));
        // `default` of one provider is not `default` of another.
        assert!(!allowed("grok:default", &claude));
        assert!(!allowed("claude:default", &grok));
        // Alone it names no account: every provider has one.
        for account in [&grok, &claude] {
            assert!(!allowed("default", account));
            assert!(!allowed("Default", account));
        }
        // Nor is a stored account reached by it, whatever it is labelled.
        let labelled = TurnAccount::resolve("claude-acp", Some(UUID), &["default"]);
        assert!(!allowed("default", &labelled));
        assert!(!allowed("claude:default", &labelled));
        assert!(allowed(&format!("claude:{UUID}"), &labelled));
    }

    #[test]
    fn an_account_of_no_known_provider_is_named_by_nothing() {
        for harness in ["", "  "] {
            let unknown = TurnAccount::resolve(harness, Some("account-1"), &["personal"]);
            for entry in ["account-1", "personal", ":account-1", ":personal"] {
                assert!(!allowed(entry, &unknown), "{harness:?} {entry}");
            }
            let cli = TurnAccount::resolve(harness, None, &[]);
            for entry in ["default", ":default"] {
                assert!(!allowed(entry, &cli), "{harness:?} {entry}");
            }
        }
        // A block that names no account still reaches such a turn.
        let packs = ContextPacks::default();
        packs.bind("keeper", "c1").unwrap();
        packs
            .set("keeper", "c1", &json!([{ "text": "kept" }]), None)
            .unwrap();
        let unknown = TurnAccount::resolve("", None, &[]);
        assert!(packs.prompt_block("c1", Some(&unknown)).is_some());
        assert!(packs.whole_for("c1", &unknown));
        // A chat nobody keeps withholds nothing.
        assert!(packs.whole_for("c2", &unknown));
    }

    #[test]
    fn withdrawing_one_account_withholds_from_it_and_not_from_the_other() {
        let packs = ContextPacks::default();
        packs.bind("keeper", "c1").unwrap();
        let pack = |allowed: &[&str]| {
            json!([
                { "label": "Who you are", "text": "You are Otto." },
                { "label": "Memories", "text": "The cat is Miso.", "allowedAccounts": allowed },
                { "label": "History", "text": "They met in spring.", "allowedAccounts": allowed },
            ])
        };
        let one = TurnAccount::resolve(
            "claude-acp",
            Some("account-1"),
            &["Personal", "one@example.test"],
        );
        let two = TurnAccount::resolve(
            "claude-acp",
            Some("account-2"),
            &["Work", "two@example.test"],
        );
        let text = |account: &TurnAccount| {
            packs.prompt_block("c1", Some(account)).unwrap()["text"]
                .as_str()
                .unwrap()
                .to_string()
        };
        // Both are allowed, each the way the operator names it.
        packs
            .set(
                "keeper",
                "c1",
                &pack(&["claude:one@example.test", "claude:Work"]),
                None,
            )
            .unwrap();
        for account in [&one, &two] {
            assert!(text(account).contains("[Memories]\nThe cat is Miso."));
            assert!(text(account).contains("[History]\nThey met in spring."));
            assert!(packs.whole_for("c1", account));
        }
        // Account 1 is withdrawn and account 2 stays.
        packs
            .set("keeper", "c1", &pack(&["claude:Work"]), None)
            .unwrap();
        let withdrawn = text(&one);
        assert!(withdrawn.contains("You are Otto."), "{withdrawn}");
        assert!(!withdrawn.contains("Miso"), "{withdrawn}");
        assert!(!withdrawn.contains("spring"), "{withdrawn}");
        assert!(!withdrawn.contains("[Memories]"), "{withdrawn}");
        assert!(!withdrawn.contains("[History]"), "{withdrawn}");
        assert!(!packs.whole_for("c1", &one));
        let kept = text(&two);
        assert!(kept.contains("You are Otto."), "{kept}");
        assert!(kept.contains("[Memories]\nThe cat is Miso."), "{kept}");
        assert!(kept.contains("[History]\nThey met in spring."), "{kept}");
        assert!(packs.whole_for("c1", &two));
    }

    #[test]
    fn accounts_a_block_names_are_a_bounded_list_of_single_lines() {
        let packs = ContextPacks::default();
        packs.bind("keeper", "c1").unwrap();
        packs
            .set("keeper", "c1", &json!([{ "text": "kept" }]), None)
            .unwrap();
        let block = |accounts: Value| json!([{ "text": "t", "allowedAccounts": accounts }]);
        let refused = [
            block(json!("acme:account-1")),
            block(json!({ "acme": "account-1" })),
            block(json!([5])),
            block(json!([""])),
            block(json!(["  "])),
            block(json!(["two\nlines"])),
            block(json!(["a".repeat(MAX_ACCOUNT_CHARS + 1)])),
            block(Value::Array(vec![json!("a"); MAX_ALLOWED_ACCOUNTS + 1])),
        ];
        for blocks in &refused {
            assert!(packs.set("keeper", "c1", blocks, None).is_err(), "{blocks}");
        }
        // What was refused replaced nothing.
        assert!(given(&packs, None).ends_with("\n\nkept"));
        // The bounds themselves, no list and an empty one are allowed.
        let allowed = [
            block(Value::Null),
            block(json!([])),
            block(json!(["a".repeat(MAX_ACCOUNT_CHARS)])),
            block(Value::Array(vec![json!("a"); MAX_ALLOWED_ACCOUNTS])),
        ];
        for blocks in &allowed {
            assert_eq!(packs.set("keeper", "c1", blocks, None), Ok(1), "{blocks}");
        }
    }
}
