//! What Claude Code's record of an agent says, as the updates an ordinary
//! turn leaves.

use std::borrow::Cow;

use serde_json::{json, Value};

use super::super::gain::{blocks, image_file, is_image_file, text_content, text_of, told, Gain};
use super::super::records::parse;
use super::super::{HarnessAgent, Outcome};
use crate::services::agent_host::protocol::now_iso;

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

/// Take one line of the agent's record.
pub(super) fn take(agent: &mut HarnessAgent, line: &str, gain: &mut Gain) {
    // Most of a record is what the CLI notes for itself, some of it megabytes
    // to a line.
    if !line.contains(r#""type":"assistant""#) && !line.contains(r#""type":"user""#) {
        return;
    }
    let Some(record) = parse(&agent.record_path, line) else {
        return;
    };
    let at = record["timestamp"]
        .as_str()
        .map(str::to_string)
        .or_else(|| gain.last_at.clone())
        .unwrap_or_else(now_iso);
    match record["type"].as_str() {
        Some("assistant") => take_reply(agent, &record, &at, gain),
        Some("user") => take_input(agent, &record, &at, gain),
        _ => {}
    }
}

fn take_reply(agent: &mut HarnessAgent, record: &Value, at: &str, gain: &mut Gain) {
    if agent.message_id.is_none() {
        // A record that begins with the agent's own words.
        agent.message_id = record["uuid"].as_str().map(str::to_string);
    }
    let message = &record["message"];
    if record["isApiErrorMessage"] == json!(true) {
        let reason = Some(text_of(&message["content"])).filter(|text| !text.is_empty());
        gain.end(agent, at, Outcome::Failed, reason);
        return;
    }
    if let Some(model) = message["model"].as_str().filter(|id| *id != "<synthetic>") {
        gain.model = Some(model.to_string());
    }
    let id = message["id"].as_str();
    for block in blocks(&message["content"]) {
        let text = |key: &str| block[key].as_str().unwrap_or_default();
        match block["type"].as_str() {
            Some("text") => gain.said(agent, at, text("text"), id),
            Some("thinking") => gain.thought(agent, at, text("thinking"), id),
            Some("tool_use") => {
                if let Some(call) = call(agent, block) {
                    gain.push(agent, at, call);
                }
            }
            _ => {}
        }
    }
    if matches!(message["stop_reason"].as_str(), None | Some("tool_use")) {
        agent.outcome = None;
        agent.failure = None;
    } else {
        gain.end(agent, at, Outcome::Answered, None);
    }
}

fn take_input(agent: &mut HarnessAgent, record: &Value, at: &str, gain: &mut Gain) {
    if record["isCompactSummary"] == json!(true) {
        return;
    }
    let content = &record["message"]["content"];
    // A forked agent is told its task beside the results of the calls it was
    // forked at, which are not its own.
    if agent.message_id.is_some() {
        let results: Vec<Value> = blocks(content)
            .filter(|block| block["type"] == "tool_result")
            .filter_map(|block| result(agent, block))
            .collect();
        if !results.is_empty() {
            for update in results {
                gain.push(agent, at, update);
            }
            agent.outcome = None;
            return;
        }
    }
    let text = text_of(content);
    if text.starts_with(INTERRUPTED) {
        gain.end(agent, at, Outcome::Interrupted, None);
        return;
    }
    let text = if record["isMeta"] == json!(true) {
        // The CLI's own notes to the agent; only a message from another agent
        // is part of the conversation.
        match record["origin"]["kind"].as_str() {
            Some("coordinator" | "peer") => coordinator_message(&text).into(),
            _ => return,
        }
    } else {
        task(&text)
    };
    let text = Some(text).filter(|text| !text.trim().is_empty());
    let images: Vec<Value> = blocks(content).filter_map(image).collect();
    let Some(id) = record["uuid"]
        .as_str()
        .filter(|_| text.is_some() || !images.is_empty())
    else {
        return;
    };
    gain.begin(agent, id, at);
    if let Some(text) = text {
        gain.told(agent, at, &text);
    }
    for image in images {
        gain.push(agent, at, told(image));
    }
}

/// A call as Claude's bridge shows it, in one update: the record holds a call
/// only once its input is complete.
fn call(agent: &mut HarnessAgent, block: &Value) -> Option<Value> {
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
    // What a file changed from and to is the content of the call; its input
    // does not hold the text a second time.
    let mut content = Vec::new();
    if let (Some(path), Some(fields)) = (&path, input.as_object_mut()) {
        let (old, new) = match name {
            "Write" => (None, fields.remove("content")),
            "Edit" => (fields.remove("old_string"), fields.remove("new_string")),
            _ => (None, None),
        };
        if let Some(new) = new {
            content.push(json!({ "type": "diff", "path": path, "oldText": old, "newText": new }));
        }
        if name == "Read" && is_image_file(path) {
            agent.open_calls.insert(id.to_string(), path.clone());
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

fn result(agent: &mut HarnessAgent, result: &Value) -> Option<Value> {
    let id = result["tool_use_id"].as_str()?;
    let file = agent.open_calls.remove(id);
    let content: Vec<Value> = match &result["content"] {
        Value::String(content) => vec![text_content(content)],
        content => blocks(content)
            .filter_map(|block| match block["type"].as_str() {
                Some("text") => block["text"].as_str().map(text_content),
                Some("tool_reference") => block["tool_name"].as_str().map(text_content),
                // The bytes of an image file the agent read are in that file.
                _ => image(block).map(|image| {
                    let shown = match &file {
                        Some(file) => image_file(file, &image["mimeType"]),
                        None => image,
                    };
                    json!({ "type": "content", "content": shown })
                }),
            })
            .collect(),
    };
    let failed = result["is_error"] == json!(true);
    Some(json!({
        "sessionUpdate": "tool_call_update",
        "toolCallId": id,
        "status": if failed { "failed" } else { "completed" },
        "content": content,
    }))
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

fn image(block: &Value) -> Option<Value> {
    let source = &block["source"];
    (block["type"] == "image" && source["type"] == "base64").then(
        || json!({ "type": "image", "data": source["data"], "mimeType": source["media_type"] }),
    )
}
