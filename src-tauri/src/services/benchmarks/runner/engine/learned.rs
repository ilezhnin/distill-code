//! What a run learned while it runs, kept in memory by one owner: when its
//! accounts first refused for quota, which of them are exhausted or held and
//! until when, which wait for a sign-in, how many turns the infrastructure
//! ended in a row, what waits for the operator, and how long its cases last.
//! A restart forgets it, and the operator's resume drops it whole
//! ([`forget`]), so everything of the run asks again.
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, LazyLock, Mutex, PoisonError};

/// The last time an account's usage limit refused the run.
#[derive(Clone, Debug, PartialEq)]
pub(super) struct Refusal {
    pub(super) account: String,
    /// The model that was asked for: some limits are a model's own.
    pub(super) model: String,
    pub(super) at: i64,
    /// How often the run took the account up again on a usage read's word
    /// since a turn of that model last landed there.
    pub(super) taken_up: u32,
}

/// One run's entries, each keyed by what it speaks for: a provider, an
/// account (its quota scope) or a cell.
#[derive(Default)]
pub(super) struct Learned {
    /// When an account first refused for quota, while the run waits on it.
    pub(super) quota_since: HashMap<String, i64>,
    /// Accounts whose usage limit ran out, until their reset.
    pub(super) exhausted: HashMap<String, i64>,
    /// Accounts a usage limit refused, which a later usage read may show
    /// refilled.
    pub(super) refusals: HashMap<String, Refusal>,
    /// Providers and accounts whose cells are held until a time.
    pub(super) holds: HashMap<String, i64>,
    /// Turns of an account an infrastructure failure ended in a row.
    pub(super) streaks: HashMap<String, u32>,
    /// Accounts and cells left for the operator.
    pub(super) left: HashSet<String>,
    /// Accounts waiting for a sign-in, until one test is admitted. During
    /// the hold their queued tests may follow the first to a spare account.
    pub(super) sign_in_waits: HashMap<String, Option<Arc<super::RenewalHandoff>>>,
    /// How long the run's cases last beside its repository turns, once read
    /// from history.
    pub(super) lengths: Option<Arc<super::Lengths>>,
}

static RUNS: LazyLock<Mutex<HashMap<String, Learned>>> = LazyLock::new(Default::default);

/// Reads or changes what `run_id` learned, as one step.
pub(super) fn of<R>(run_id: &str, with: impl FnOnce(&mut Learned) -> R) -> R {
    let mut runs = RUNS.lock().unwrap_or_else(PoisonError::into_inner);
    // Read on every dispatch: a run already known costs no allocation.
    if !runs.contains_key(run_id) {
        runs.insert(run_id.to_owned(), Learned::default());
    }
    with(runs.get_mut(run_id).expect("the run's entry"))
}

/// Drops everything `run_id` learned.
pub(super) fn forget(run_id: &str) {
    RUNS.lock()
        .unwrap_or_else(PoisonError::into_inner)
        .remove(run_id);
}

/// Until when `key` is in `until`, while that time is ahead of `now`; an
/// entry whose time passed is dropped.
pub(super) fn ahead(until: &mut HashMap<String, i64>, key: &str, now: i64) -> Option<i64> {
    match until.get(key) {
        Some(time) if *time > now => Some(*time),
        Some(_) => {
            until.remove(key);
            None
        }
        None => None,
    }
}
