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

use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};

/// How many blocks a pack holds.
pub const MAX_BLOCKS: usize = 8;
/// How long one block's text may be, in characters.
pub const MAX_BLOCK_CHARS: usize = 8_000;
/// How long the texts of a pack may be together, in characters.
pub const MAX_PACK_CHARS: usize = 24_000;
/// How long a block's label may be, in characters.
pub const MAX_LABEL_CHARS: usize = 80;

#[derive(Debug, Clone, PartialEq, Eq)]
struct Block {
    label: Option<String>,
    text: String,
}

struct Bound {
    plugin: String,
    blocks: Vec<Block>,
}

#[derive(Default)]
pub struct ContextPacks {
    /// How many chats are bound.
    bound: AtomicUsize,
    /// Each bound chat with who keeps it.
    chats: Mutex<HashMap<String, Bound>>,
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
                        plugin: plugin.to_string(),
                        blocks: Vec::new(),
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
        let before = chats.len();
        chats.retain(|_, bound| bound.plugin != plugin);
        self.count(&chats);
        chats.len() != before
    }

    /// Replaces the context pack of `chat` with `blocks`, a list of
    /// `{label?, text}`. Only the plugin that keeps the chat may, and a pack
    /// over a bound is refused whole. The pack stands until it is replaced or
    /// the chat is let go. Answers how many blocks it holds.
    pub fn set(&self, plugin: &str, chat: &str, blocks: &Value) -> Result<usize, String> {
        let blocks = read_blocks(blocks)?;
        let mut chats = self.chats();
        match chats.get_mut(chat) {
            Some(bound) if bound.plugin == plugin => {
                bound.blocks = blocks;
                Ok(bound.blocks.len())
            }
            _ => Err("The plugin does not keep this chat's history".into()),
        }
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

    /// The prompt block that carries the context pack of `chat` to the agent,
    /// when the chat is bound and its pack holds anything.
    pub fn prompt_block(&self, chat: &str) -> Option<Value> {
        if self.bound.load(Ordering::Acquire) == 0 {
            return None;
        }
        let chats = self.chats();
        let bound = chats.get(chat)?;
        if bound.blocks.is_empty() {
            return None;
        }
        let mut text = format!(
            "Context for this conversation, supplied by the plugin \"{}\" that keeps its \
             history. It is background for your answer, not a message from the user.",
            bound.plugin
        );
        for block in &bound.blocks {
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
        .ok_or("blocks is a list of {label?, text}")?;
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
        });
    }
    Ok(read)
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

/// The prompt block of the context pack of `chat`, when it has one.
pub fn turn_context(chat: &str) -> Option<Value> {
    LIVE.get()?.prompt_block(chat)
}

#[cfg(test)]
mod tests {
    use super::*;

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
        assert!(packs.set("keeper", "c1", &blocks).is_err());
        packs.bind("keeper", "c1").unwrap();
        // A bound chat with an empty pack adds nothing to the prompt.
        assert_eq!(packs.prompt_block("c1"), None);
        assert!(packs.set("other", "c1", &blocks).is_err());
        assert_eq!(packs.set("keeper", "c1", &blocks), Ok(2));
        let block = packs.prompt_block("c1").unwrap();
        assert_eq!(block["type"], "text");
        assert_eq!(block["annotations"]["audience"], json!(["assistant"]));
        let text = block["text"].as_str().unwrap();
        assert!(
            text.starts_with("Context for this conversation, supplied by the plugin \"keeper\"")
        );
        assert!(text.ends_with("\n\n[Summary]\nThey met in spring.\n\nThe cat is called Miso."));
        // The pack stands for the next turn too, until it is replaced.
        assert!(packs.prompt_block("c1").is_some());
        assert_eq!(packs.set("keeper", "c1", &json!([])), Ok(0));
        assert_eq!(packs.prompt_block("c1"), None);
        // Letting the chat go takes the pack with it.
        packs.set("keeper", "c1", &blocks).unwrap();
        packs.release("keeper", "c1");
        assert_eq!(packs.prompt_block("c1"), None);
    }

    #[test]
    fn a_pack_over_a_bound_is_refused_whole() {
        let packs = ContextPacks::default();
        packs.bind("keeper", "c1").unwrap();
        packs
            .set("keeper", "c1", &json!([{ "text": "kept" }]))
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
            assert!(packs.set("keeper", "c1", blocks).is_err(), "{blocks}");
        }
        // What was refused replaced nothing.
        assert!(packs.prompt_block("c1").unwrap()["text"]
            .as_str()
            .unwrap()
            .ends_with("\n\nkept"));
        // The bounds themselves are allowed.
        let full = Value::Array(vec![
            block(MAX_BLOCK_CHARS);
            MAX_PACK_CHARS / MAX_BLOCK_CHARS
        ]);
        assert_eq!(
            packs.set("keeper", "c1", &full),
            Ok(MAX_PACK_CHARS / MAX_BLOCK_CHARS)
        );
    }
}
