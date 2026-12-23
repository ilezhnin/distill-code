//! JSON operations outside the named tools, pinned to Trello's v1 origin.
//! Never proxy credentials, batch URLs, headers, or download redirects.
use reqwest::Method;
use serde::Deserialize;
use serde_json::{json, Map, Value};

use super::Client;

pub(super) const NAME: &str = "trello_rest";

pub(super) fn definition() -> Value {
    json!({
        "name":NAME,
        "description":"Call a Trello REST v1 JSON endpoint for additional operations such as workspaces, member profiles, notifications or reactions. Use named tools when available. No credentials, webhooks, batch, or binary endpoints.",
        "inputSchema":{
            "type":"object","additionalProperties":false,
            "properties":{
                "method":{"type":"string","enum":["GET","POST","PUT","DELETE"]},
                "path":{"type":"string","description":"Resource path under /1, e.g. organizations/myteam/boards. No host or query string."},
                "query":{"type":"object","description":"Trello query parameters. Values must be strings, numbers or booleans."},
                "body":{"type":"object","description":"Trello JSON request body for POST or PUT."}
            },
            "required":["method","path"]
        },
        "annotations":{"readOnlyHint":false,"destructiveHint":true,"openWorldHint":true}
    })
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    method: String,
    path: String,
    #[serde(default)]
    query: Map<String, Value>,
    body: Option<Map<String, Value>>,
}

fn sensitive(key: &str) -> bool {
    let key = key.to_ascii_lowercase();
    key.contains("token")
        || key.contains("secret")
        || key.contains("authorization")
        || matches!(
            key.as_str(),
            "key" | "apikey" | "calendarkey" | "emailkey" | "oauth" | "password"
        )
}

fn check_body(value: &Value) -> bool {
    match value {
        Value::Object(fields) => fields
            .iter()
            .all(|(key, value)| !sensitive(key) && check_body(value)),
        Value::Array(items) => items.iter().all(check_body),
        _ => true,
    }
}

fn segments(path: &str) -> Result<Vec<&str>, String> {
    let path = path.strip_prefix('/').unwrap_or(path);
    let path = path.strip_prefix("1/").unwrap_or(path);
    let parts = path.trim_end_matches('/').split('/').collect::<Vec<_>>();
    if !matches!(
        parts[0],
        "actions"
            | "boards"
            | "cards"
            | "checklists"
            | "customFields"
            | "emoji"
            | "enterprises"
            | "labels"
            | "lists"
            | "members"
            | "notifications"
            | "organizations"
            | "plugins"
            | "search"
    ) || parts.iter().any(|part| {
        part.is_empty()
            || sensitive(part)
            || part.eq_ignore_ascii_case("webhooks")
            || part.eq_ignore_ascii_case("download")
            || !part
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b','))
    }) {
        return Err(
            "Use a Trello v1 resource path without authentication or download routes.".into(),
        );
    }
    Ok(parts)
}

pub(super) async fn call(client: &Client, args: Map<String, Value>) -> Result<Value, String> {
    let request: Request = serde_json::from_value(Value::Object(args))
        .map_err(|_| "Expected method, path and optional query and body objects.")?;
    let method = match request.method.as_str() {
        "GET" => Method::GET,
        "POST" => Method::POST,
        "PUT" => Method::PUT,
        "DELETE" => Method::DELETE,
        _ => return Err("Unsupported Trello request method.".into()),
    };
    let path = segments(&request.path)?;
    let mut query = Vec::new();
    for (key, value) in request.query {
        if sensitive(&key)
            || !key
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'/'))
        {
            return Err("Invalid Trello query parameter.".into());
        }
        let text = match value {
            Value::String(text) => text,
            Value::Number(_) | Value::Bool(_) => value.to_string(),
            _ => return Err("Expected a string, number or boolean query value.".into()),
        };
        query.push((key, text));
    }
    let body = request.body.map(Value::Object);
    if body
        .as_ref()
        .is_some_and(|value| !matches!(method, Method::POST | Method::PUT) || !check_body(value))
    {
        return Err("Only POST and PUT accept a JSON body without credentials.".into());
    }
    client.json(method, &path, &query, body).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_trello_resource_paths_can_be_requested() {
        assert_eq!(
            segments("/1/organizations/example/boards").unwrap(),
            ["organizations", "example", "boards"]
        );
        for path in [
            "https://example.org",
            "//example.org",
            "members/me/tokens",
            "members/me/ToKeNs",
            "batch",
            "webhooks",
            "members/me/webhooks",
            "boards/../tokens",
            "cards/%2f",
            "cards/X?key=x",
            "cards/x/attachments/y/download/n",
        ] {
            assert!(segments(path).is_err(), "{path}");
        }
        assert!(!check_body(&json!({"options":[{"token":"example"}]})));
    }
}
