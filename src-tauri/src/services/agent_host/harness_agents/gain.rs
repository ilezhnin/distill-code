//! What a look at an agent's record adds to its chat, in the updates an
//! ordinary turn leaves.

use serde_json::{json, Value};

use super::{HarnessAgent, Outcome};
use crate::services::agent_host::store::message_snippet;

/// The files the app shows an image of by their path alone
/// (`acpToolCallContent.ts`).
const IMAGE_FILES: [&str; 8] = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif"];

/// What a part of an agent's record adds to its chat.
#[derive(Debug, Default)]
pub(super) struct Gain {
    /// `session/update` params, each with when it happened.
    pub events: Vec<(String, Value)>,
    pub messages: i64,
    pub snippet: Option<String>,
    pub last_at: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
}

impl Gain {
    /// The agent was given the message `id`: what it does from now on
    /// answers it.
    pub(super) fn begin(&mut self, agent: &mut HarnessAgent, id: &str, at: &str) {
        agent.message_id = Some(id.to_string());
        agent.outcome = None;
        agent.failure = None;
        self.messages += 1;
        self.last_at = Some(at.to_string());
    }

    /// Text of the message the agent was given.
    pub(super) fn told(&mut self, agent: &HarnessAgent, at: &str, text: &str) {
        self.shown(text);
        let block = json!({ "type": "text", "text": text });
        self.push(agent, at, told(block));
    }

    /// Words of the agent. `message_id` is the harness's own id for the
    /// message they are of: pieces of two in a row are two paragraphs.
    pub(super) fn said(
        &mut self,
        agent: &HarnessAgent,
        at: &str,
        text: &str,
        message_id: Option<&str>,
    ) {
        if !text.is_empty() {
            self.shown(text);
            self.push(agent, at, chunk("agent_message_chunk", text, message_id));
        }
    }

    /// Thoughts of the agent; for `message_id` see [`Self::said`].
    pub(super) fn thought(
        &mut self,
        agent: &HarnessAgent,
        at: &str,
        text: &str,
        message_id: Option<&str>,
    ) {
        if !text.is_empty() {
            self.push(agent, at, chunk("agent_thought_chunk", text, message_id));
        }
    }

    /// The agent's answer to its latest message ended; `failure` is why, when
    /// it failed and the record says so.
    pub(super) fn end(
        &mut self,
        agent: &mut HarnessAgent,
        at: &str,
        outcome: Outcome,
        failure: Option<String>,
    ) {
        if outcome == Outcome::Answered && agent.outcome != Some(outcome) {
            self.messages += 1;
        }
        agent.outcome = Some(outcome);
        agent.failure = failure;
        self.last_at = Some(at.to_string());
    }

    /// Add an update of the agent's current turn, with the stamps the host
    /// puts on every update of a turn (`router/events.rs`).
    pub(super) fn push(&mut self, agent: &HarnessAgent, at: &str, mut update: Value) {
        if let Some(message_id) = &agent.message_id {
            let mut stamp = json!({
                "messageId": message_id,
                "runId": run_id(message_id),
                "created": at,
            });
            if update["sessionUpdate"] != "user_message_chunk" {
                stamp["assistantMessageId"] = json!(format!("agent-reply:{message_id}"));
            }
            update["_meta"]["distill"] = stamp;
        }
        self.add(&agent.session_id, at, update);
    }

    /// Record that the agent failed and why; what an ordinary turn that fails
    /// after producing something leaves (`turn_failed_update`).
    pub(super) fn fail(&mut self, session_id: &str, at: &str, reason: &str) {
        let update = json!({
            "sessionUpdate": "session_info_update",
            "_meta": { "activeRunId": Value::Null, "turnFailed": { "reason": reason } },
        });
        self.add(session_id, at, update);
    }

    fn add(&mut self, session_id: &str, at: &str, update: Value) {
        let event = json!({ "sessionId": session_id, "update": update });
        self.events.push((at.to_string(), event));
        self.last_at = Some(at.to_string());
    }

    /// `text` is what the list of chats shows of this one from now on.
    pub(super) fn shown(&mut self, text: &str) {
        self.snippet = message_snippet(text).or(self.snippet.take());
    }
}

/// The run the app is told of while an agent answers `message_id`.
pub(super) fn run_id(message_id: &str) -> String {
    format!("agent-run:{message_id}")
}

/// A block of the message the agent was given.
pub(super) fn told(block: Value) -> Value {
    json!({ "sessionUpdate": "user_message_chunk", "content": block })
}

fn chunk(kind: &str, text: &str, message_id: Option<&str>) -> Value {
    let mut update = json!({
        "sessionUpdate": kind,
        "content": { "type": "text", "text": text },
    });
    if let Some(id) = message_id {
        update["messageId"] = json!(id);
    }
    update
}

/// Text in the content of a tool call.
pub(super) fn text_content(text: &str) -> Value {
    json!({ "type": "content", "content": { "type": "text", "text": text } })
}

/// An image file in the content of a tool call. Its bytes are not kept a
/// second time: agents that compare screenshots read gigabytes.
pub(super) fn image_file(path: &str, mime_type: &Value) -> Value {
    json!({ "type": "image", "mimeType": mime_type, "uri": path })
}

/// A `file:` address as the path it names; anything else as it is.
pub(super) fn local_path(address: &str) -> String {
    url::Url::parse(address)
        .ok()
        .filter(|url| url.scheme() == "file")
        .and_then(|url| url.to_file_path().ok())
        .map_or_else(
            || address.to_string(),
            |path| path.to_string_lossy().into_owned(),
        )
}

pub(super) fn is_image_file(path: &str) -> bool {
    let path = std::path::Path::new(path);
    path.is_absolute()
        && path
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| IMAGE_FILES.contains(&extension.to_ascii_lowercase().as_str()))
}

pub(super) fn blocks(content: &Value) -> impl Iterator<Item = &Value> {
    content.as_array().into_iter().flatten()
}

/// The text of a message's content: a string, or its text blocks.
pub(super) fn text_of(content: &Value) -> String {
    match content {
        Value::String(text) => text.clone(),
        content => blocks(content)
            .filter(|block| block["type"] == "text")
            .filter_map(|block| block["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n"),
    }
}
