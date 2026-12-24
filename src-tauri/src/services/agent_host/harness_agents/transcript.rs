//! What an agent's record says, as the updates an ordinary turn leaves.

use std::borrow::Cow;

use serde_json::{json, Value};

use super::{HarnessAgent, Outcome};
use crate::services::agent_host::protocol::now_iso;
use crate::services::agent_host::store::message_snippet;

/// What the CLI writes where a stop cut an agent short.
const INTERRUPTED: &str = "[Request interrupted by user";
/// Around what a forked agent is told before its task.
pub(super) const FORK_BOILERPLATE: &str = "<fork-boilerplate>";
const FORK_BOILERPLATE_END: &str = "</fork-boilerplate>";
const FORK_DIRECTIVE: &str = "Your directive: ";
/// Around the task a workflow gives an agent, which it indents.
const WORKFLOW_FRAME: &str = "[Workflow harness — computed task]";
const WORKFLOW_FRAME_END: &str = "The computed task text follows:\n";
const WORKFLOW_INDENT: &str = "  ";
/// Around a message another agent sent to one at work.
const COORDINATOR_OPENING: &str = "The coordinator sent a message while you were working:\n";
const COORDINATOR_CLOSING: &str = "\n\nAddress this before completing your current task.";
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
}

impl Gain {
    /// Add an update of the agent's current turn, with the stamps the host
    /// puts on every update of a turn (`router/events.rs`).
    fn push(&mut self, agent: &HarnessAgent, at: &str, mut update: Value) {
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
}

/// The run the app is told of while an agent answers `message_id`.
pub(super) fn run_id(message_id: &str) -> String {
    format!("agent-run:{message_id}")
}

impl HarnessAgent {
    /// Take one line of the agent's record.
    pub(super) fn take(&mut self, line: &str, gain: &mut Gain) {
        // Most of a record is what the CLI notes for itself, some of it
        // megabytes to a line.
        if !line.contains(r#""type":"assistant""#) && !line.contains(r#""type":"user""#) {
            return;
        }
        let record: Value = match serde_json::from_str(line) {
            Ok(record) => record,
            Err(error) => {
                log::warn!(
                    "[agent-host] unreadable line in agent record {}: {error}",
                    self.record_path
                );
                return;
            }
        };
        let at = record["timestamp"]
            .as_str()
            .map(str::to_string)
            .or_else(|| gain.last_at.clone())
            .unwrap_or_else(now_iso);
        match record["type"].as_str() {
            Some("assistant") => self.take_reply(&record, &at, gain),
            Some("user") => self.take_input(&record, &at, gain),
            _ => {}
        }
    }

    fn take_reply(&mut self, record: &Value, at: &str, gain: &mut Gain) {
        if self.message_id.is_none() {
            // A record that begins with the agent's own words.
            self.message_id = record["uuid"].as_str().map(str::to_string);
        }
        let message = &record["message"];
        if record["isApiErrorMessage"] == json!(true) {
            self.outcome = Some(Outcome::Failed);
            self.failure = Some(text_of(&message["content"])).filter(|text| !text.is_empty());
            gain.last_at = Some(at.to_string());
            return;
        }
        if let Some(model) = message["model"].as_str().filter(|id| *id != "<synthetic>") {
            gain.model = Some(model.to_string());
        }
        for block in blocks(&message["content"]) {
            let update = match block["type"].as_str() {
                Some("text") => said("agent_message_chunk", &block["text"], &message["id"]),
                Some("thinking") => said("agent_thought_chunk", &block["thinking"], &message["id"]),
                Some("tool_use") => self.call(block),
                _ => None,
            };
            let Some(update) = update else { continue };
            if block["type"] == "text" {
                gain.snippet = block["text"].as_str().and_then(message_snippet);
            }
            gain.push(self, at, update);
        }
        let ended = !matches!(message["stop_reason"].as_str(), None | Some("tool_use"));
        if ended && self.outcome != Some(Outcome::Answered) {
            gain.messages += 1;
        }
        self.outcome = ended.then_some(Outcome::Answered);
        self.failure = None;
    }

    fn take_input(&mut self, record: &Value, at: &str, gain: &mut Gain) {
        if record["isCompactSummary"] == json!(true) {
            return;
        }
        let content = &record["message"]["content"];
        // A forked agent is told its task beside the results of the calls it
        // was forked at, which are not its own.
        if self.message_id.is_some() {
            let results: Vec<Value> = blocks(content)
                .filter(|block| block["type"] == "tool_result")
                .filter_map(|result| self.result(result))
                .collect();
            if !results.is_empty() {
                for update in results {
                    gain.push(self, at, update);
                }
                self.outcome = None;
                return;
            }
        }
        let text = text_of(content);
        if text.starts_with(INTERRUPTED) {
            self.outcome = Some(Outcome::Interrupted);
            gain.last_at = Some(at.to_string());
            return;
        }
        let text = if record["isMeta"] == json!(true) {
            // The CLI's own notes to the agent; only a message from another
            // agent is part of the conversation.
            match record["origin"]["kind"].as_str() {
                Some("coordinator" | "peer") => coordinator_message(&text).into(),
                _ => return,
            }
        } else {
            task(&text)
        };
        let said: Vec<Value> = (!text.trim().is_empty())
            .then(|| json!({ "type": "text", "text": text }))
            .into_iter()
            .chain(blocks(content).filter_map(image))
            .collect();
        let Some(id) = record["uuid"].as_str().filter(|_| !said.is_empty()) else {
            return;
        };
        self.message_id = Some(id.to_string());
        self.outcome = None;
        self.failure = None;
        gain.messages += 1;
        gain.snippet = message_snippet(&text).or(gain.snippet.take());
        for block in said {
            let update = json!({ "sessionUpdate": "user_message_chunk", "content": block });
            gain.push(self, at, update);
        }
    }

    /// A call as Claude's bridge shows it, in one update: the record holds a
    /// call only once its input is complete.
    fn call(&mut self, block: &Value) -> Option<Value> {
        let (id, name) = (block["id"].as_str()?, block["name"].as_str()?);
        let mut input = block["input"].clone();
        let field = |key: &str| input[key].as_str().map(str::to_string);
        let path = field("file_path").or_else(|| field("notebook_path"));
        let of_path = |verb: &str| path.as_ref().map(|path| format!("{verb} {path}"));
        let searched = field("path")
            .map(|path| format!(" {path}"))
            .unwrap_or_default();
        let (kind, title) = match name {
            "Bash" | "PowerShell" => ("execute", field("command")),
            "Read" => ("read", of_path("Read")),
            "Write" => ("edit", of_path("Write")),
            "Edit" | "MultiEdit" | "NotebookEdit" => ("edit", of_path("Edit")),
            "Glob" => (
                "search",
                field("pattern").map(|glob| format!("Find{searched} {glob}")),
            ),
            "Grep" => (
                "search",
                field("pattern").map(|pattern| format!("grep \"{pattern}\"{searched}")),
            ),
            "WebFetch" => ("fetch", field("url").map(|url| format!("Fetch {url}"))),
            "WebSearch" => (
                "fetch",
                field("query").map(|query| format!("Search \"{query}\"")),
            ),
            "Agent" | "Task" => ("think", field("description")),
            _ => ("other", None),
        };
        // What a file changed from and to is the content of the call; its
        // input does not hold the text a second time.
        let mut content = Vec::new();
        if let (Some(path), Some(fields)) = (&path, input.as_object_mut()) {
            let (old, new) = match name {
                "Write" => (None, fields.remove("content")),
                "Edit" => (fields.remove("old_string"), fields.remove("new_string")),
                _ => (None, None),
            };
            if let Some(new) = new {
                content
                    .push(json!({ "type": "diff", "path": path, "oldText": old, "newText": new }));
            }
            if name == "Read" && is_image_file(path) {
                self.image_reads.insert(id.to_string(), path.clone());
            }
        }
        let mut update = json!({
            "sessionUpdate": "tool_call",
            "toolCallId": id,
            "name": name,
            "title": title.unwrap_or_else(|| name.to_string()),
            "kind": kind,
            "status": "in_progress",
            "rawInput": input,
            "content": content,
            "_meta": { "claudeCode": { "toolName": name } },
        });
        if let Some(path) = path {
            update["locations"] = json!([{ "path": path }]);
        }
        Some(update)
    }

    fn result(&mut self, result: &Value) -> Option<Value> {
        let id = result["tool_use_id"].as_str()?;
        let file = self.image_reads.remove(id);
        let text = |text: &str| json!({ "type": "text", "text": text });
        let shown: Vec<Value> = match &result["content"] {
            Value::String(content) => vec![text(content)],
            content => blocks(content)
                .filter_map(|block| match block["type"].as_str() {
                    Some("text") => block["text"].as_str().map(text),
                    Some("tool_reference") => block["tool_name"].as_str().map(text),
                    // The bytes of an image file the agent read are in that
                    // file. Kept here too they would be most of the history:
                    // agents that compare screenshots read gigabytes.
                    _ => image(block).map(|image| match &file {
                        Some(file) => json!({
                            "type": "image",
                            "mimeType": image["mimeType"],
                            "uri": file,
                        }),
                        None => image,
                    }),
                })
                .collect(),
        };
        let content: Vec<Value> = shown
            .into_iter()
            .map(|block| json!({ "type": "content", "content": block }))
            .collect();
        let failed = result["is_error"] == json!(true);
        Some(json!({
            "sessionUpdate": "tool_call_update",
            "toolCallId": id,
            "status": if failed { "failed" } else { "completed" },
            "content": content,
        }))
    }
}

fn blocks(content: &Value) -> impl Iterator<Item = &Value> {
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

/// An agent's task without what the CLI tells every fork, or every agent of a
/// workflow, before it; any other message as it is.
fn task(text: &str) -> Cow<'_, str> {
    let after = |opening, closing| {
        let (_, task) = text.strip_prefix(opening)?.split_once(closing)?;
        Some(task)
    };
    if let Some(task) = after(FORK_BOILERPLATE, FORK_BOILERPLATE_END) {
        let task = task.trim_start();
        return task.strip_prefix(FORK_DIRECTIVE).unwrap_or(task).into();
    }
    if let Some(task) = after(WORKFLOW_FRAME, WORKFLOW_FRAME_END) {
        let lines = task
            .split('\n')
            .map(|line| line.strip_prefix(WORKFLOW_INDENT).unwrap_or(line));
        return lines.collect::<Vec<_>>().join("\n").into();
    }
    text.into()
}

fn coordinator_message(text: &str) -> &str {
    let text = text.strip_prefix(COORDINATOR_OPENING).unwrap_or(text);
    text.strip_suffix(COORDINATOR_CLOSING).unwrap_or(text)
}

fn said(kind: &str, text: &Value, message_id: &Value) -> Option<Value> {
    let text = text.as_str().filter(|text| !text.is_empty())?;
    let mut update = json!({
        "sessionUpdate": kind,
        "content": { "type": "text", "text": text },
    });
    // The provider's own id for the message: pieces of two messages in a row
    // are two paragraphs.
    if let Some(id) = message_id.as_str() {
        update["messageId"] = json!(id);
    }
    Some(update)
}

fn image(block: &Value) -> Option<Value> {
    let source = &block["source"];
    (block["type"] == "image" && source["type"] == "base64").then(
        || json!({ "type": "image", "data": source["data"], "mimeType": source["media_type"] }),
    )
}

fn is_image_file(path: &str) -> bool {
    let path = std::path::Path::new(path);
    path.is_absolute()
        && path
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| IMAGE_FILES.contains(&extension.to_ascii_lowercase().as_str()))
}
