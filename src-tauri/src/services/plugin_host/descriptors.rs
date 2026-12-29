//! Versioned members inside the descriptors of a package, and the
//! values a field of a form can have.
//!
//! [`check`] refuses a package that gets one of these members wrong, before
//! anything of it is installed. [`agreed`] then leaves in a descriptor what
//! counts in the version both sides agreed on: a package that agreed on an
//! older one has none of these members, whatever it wrote.

use serde_json::{json, Map, Value};

use super::types::ApiVersion;

/// A button the plugin adds to a message.
pub const MESSAGE_ACTION: &str = "message.action";
pub const DECORATION: &str = "decoration.pack";
/// The fields of a plugin's settings.
pub const SETTINGS: &str = "settings.schema";
/// A command the plugin runs on request.
pub const COMMAND: &str = "command";

pub const SIDEBAR_VIEW: &str = "sidebar.view";
pub const SIDEBAR_ITEM_SECTION: &str = "sidebar.itemSection";
pub const ITEM_COMMANDS: [&str; 4] = [
    "detailCommand",
    "avatarCommand",
    "primaryCommand",
    "deleteCommand",
];
pub const ITEM_FORMS_SINCE: ApiVersion = ApiVersion(1, 5);
/// The version that brought action labels and form rules.
const SINCE: ApiVersion = ApiVersion(1, 3);
const MAX_ACTION_LABEL_CHARS: usize = 60;
/// The most characters of the name fields and commands are grouped under.
pub const MAX_GROUP_CHARS: usize = 40;
/// The most values one rule may name.
const MAX_RULE_VALUES: usize = 16;
/// The glyphs this app has for a button whose action runs.
const ACTIVE_ICONS: [&str; 1] = ["stop"];
/// The members of a message action that start with [`SINCE`].
const ACTION_MEMBERS: [&str; 3] = ["activeLabel", "activeIcon", "requiresChatOn"];

/// Whether `value` is one the field `field` of a form takes.
pub fn takes(field: &Value, value: &Value) -> bool {
    match field["type"].as_str() {
        Some("boolean") => value.is_boolean(),
        Some("string") => value.is_string(),
        Some("number") => value.as_f64().is_some_and(|number| {
            field["min"].as_f64().is_none_or(|min| number >= min)
                && field["max"].as_f64().is_none_or(|max| number <= max)
        }),
        Some("select") => field["options"]
            .as_array()
            .is_some_and(|options| options.iter().any(|option| option["value"] == *value)),
        _ => false,
    }
}

/// Holds the contribution `id` of the type `kind` to what `api` says about
/// its members, or says which one is wrong.
pub fn check(api: ApiVersion, kind: &str, id: &str, descriptor: &Value) -> Result<(), String> {
    if api.includes(ITEM_FORMS_SINCE) && matches!(kind, COMMAND | SETTINGS) {
        for field in fields(descriptor) {
            check_input(kind, field)
                .map_err(|reason| format!("{kind} {id:?}: field {}: {reason}", field["key"]))?;
        }
    }
    if !api.includes(SINCE) {
        return Ok(());
    }
    match kind {
        DECORATION => {
            if descriptor["format"] != "DecorationPack/1"
                || descriptor.get("optional").is_some_and(|flag| flag != false)
                || !descriptor.as_object().is_some_and(|members| {
                    members
                        .keys()
                        .all(|key| matches!(key.as_str(), "format" | "id" | "optional"))
                })
                || super::types::PluginId::parse(id).is_none()
            {
                return Err("Expected a required DecorationPack/1 with a file-safe id".into());
            }
            Ok(())
        }
        MESSAGE_ACTION => check_action(descriptor),
        SETTINGS => check_settings(descriptor),
        COMMAND => check_command(descriptor),
        _ => Ok(()),
    }
    .map_err(|reason| format!("{kind} {id:?}: {reason}"))
}

fn check_input(kind: &str, field: &Value) -> Result<(), &'static str> {
    let multiline = field.get("multiline");
    let extensions = field.get("fileExtensions");
    if multiline.is_none() && extensions.is_none() {
        return Ok(());
    }
    if kind != COMMAND || field["type"] != "string" {
        return Err("multiline and fileExtensions require a string field of a command");
    }
    if let Some(multiline) = multiline {
        if extensions.is_some() {
            return Err("multiline and fileExtensions cannot be combined");
        }
        if !multiline.is_boolean() {
            return Err("multiline is true or false");
        }
    }
    if let Some(extensions) = extensions {
        let valid = extensions.as_array().is_some_and(|list| {
            (1..=16).contains(&list.len())
                && list.iter().enumerate().all(|(index, value)| {
                    !list[..index].contains(value)
                        && value.as_str().is_some_and(|ext| {
                            (1..=16).contains(&ext.len())
                                && ext
                                    .bytes()
                                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
                        })
                })
        });
        if !valid {
            return Err("fileExtensions needs 1 to 16 distinct extensions of 1 to 16 lowercase ASCII letters or digits");
        }
    }
    Ok(())
}

fn check_action(action: &Value) -> Result<(), String> {
    if let Some(label) = action.get("activeLabel") {
        check_line("activeLabel", label, MAX_ACTION_LABEL_CHARS)?;
    }
    if let Some(icon) = action.get("activeIcon") {
        if !icon
            .as_str()
            .is_some_and(|icon| ACTIVE_ICONS.contains(&icon))
        {
            return Err(format!("this app has no activeIcon {icon}"));
        }
        if action.get("activeLabel").is_none() {
            return Err("activeIcon needs an activeLabel".into());
        }
    }
    match action.get("requiresChatOn") {
        None | Some(Value::Bool(_)) => Ok(()),
        Some(_) => Err("requiresChatOn is true or false".into()),
    }
}

fn check_settings(schema: &Value) -> Result<(), String> {
    let fields = fields(schema);
    for (at, field) in fields.iter().enumerate() {
        let key = &field["key"];
        if let Some(group) = field.get("group") {
            check_line("group", group, MAX_GROUP_CHARS)
                .map_err(|reason| format!("field {key}: {reason}"))?;
        }
        if let Some(rule) = field.get("visibleWhen") {
            check_rule(rule, &fields[..at], "an earlier field", false)
                .map_err(|reason| format!("field {key}: visibleWhen {reason}"))?;
        }
    }
    Ok(())
}

fn check_command(command: &Value) -> Result<(), String> {
    let fields = fields(command);
    if let Some(field) = fields
        .iter()
        .find(|field| field["visibleWhen"] != json!(null))
    {
        return Err(format!(
            "field {}: a command's field has no visibleWhen",
            field["key"]
        ));
    }
    match command.get("requiresChatOn") {
        None | Some(Value::Bool(true)) => Ok(()),
        Some(rule @ Value::Object(_)) => check_rule(rule, &fields, "a field of this command", true)
            .map_err(|reason| format!("requiresChatOn {reason}")),
        Some(_) => Err("requiresChatOn is true or a rule { key, is }".into()),
    }
}

fn fields(descriptor: &Value) -> Vec<&Value> {
    descriptor["fields"]
        .as_array()
        .into_iter()
        .flatten()
        .collect()
}

/// One line of 1 to `limit` characters, without blanks around it.
pub(super) fn check_line(member: &str, text: &Value, limit: usize) -> Result<(), String> {
    let fits = text.as_str().is_some_and(|text| {
        (1..=limit).contains(&text.chars().count())
            && text == text.trim()
            && !text.chars().any(char::is_control)
    });
    if fits {
        Ok(())
    } else {
        Err(format!("{member} is one line of 1 to {limit} characters"))
    }
}

/// Holds `rule` to its one spelling: `key` names one of `fields`, `which`
/// they are, and `is` a value that field can have, or a list of them. With
/// `empty` a field may also be named as left empty: `""`.
fn check_rule(rule: &Value, fields: &[&Value], which: &str, empty: bool) -> Result<(), String> {
    let members = rule.as_object().filter(|members| members.len() == 2);
    let (Some(key), Some(is)) = (
        members.and_then(|members| members.get("key")?.as_str()),
        members.and_then(|members| members.get("is")),
    ) else {
        return Err("has key and is, and nothing else".into());
    };
    let field = fields
        .iter()
        .find(|field| field["key"] == key)
        .ok_or_else(|| format!("names {key:?}, which is not {which}"))?;
    let values = match is {
        Value::Array(values) => values.as_slice(),
        one => std::slice::from_ref(one),
    };
    if !(1..=MAX_RULE_VALUES).contains(&values.len()) {
        return Err(format!("names 1 to {MAX_RULE_VALUES} values"));
    }
    match values
        .iter()
        .find(|value| !(takes(field, value) || empty && **value == ""))
    {
        None => Ok(()),
        Some(value) => Err(format!("names {value}, which {key:?} cannot have")),
    }
}

/// Leaves in `descriptor` of the type `kind` what counts in `api`. A rule
/// that stays lists its values, also when the package wrote a single one.
pub fn agreed(api: ApiVersion, kind: &str, descriptor: &mut Map<String, Value>) {
    if !api.includes(ITEM_FORMS_SINCE) {
        match kind {
            SIDEBAR_VIEW => {
                for member in ITEM_COMMANDS {
                    descriptor.remove(member);
                }
            }
            SETTINGS | COMMAND => {
                if let Some(Value::Array(fields)) = descriptor.get_mut("fields") {
                    for field in fields.iter_mut().filter_map(Value::as_object_mut) {
                        field.remove("multiline");
                        field.remove("fileExtensions");
                    }
                }
            }
            _ => {}
        }
    }
    let known = api.includes(SINCE);
    match kind {
        MESSAGE_ACTION if !known => {
            for member in ACTION_MEMBERS {
                descriptor.remove(member);
            }
        }
        SETTINGS => {
            let fields = descriptor.get_mut("fields").and_then(Value::as_array_mut);
            for field in fields
                .into_iter()
                .flatten()
                .filter_map(Value::as_object_mut)
            {
                if !known {
                    field.remove("group");
                }
                agreed_rule(known, field, "visibleWhen");
            }
        }
        COMMAND => agreed_rule(known, descriptor, "requiresChatOn"),
        _ => {}
    }
}

fn agreed_rule(known: bool, members: &mut Map<String, Value>, name: &str) {
    if !known {
        members.remove(name);
        return;
    }
    let is = members.get_mut(name).and_then(|rule| rule.get_mut("is"));
    if let Some(is) = is.filter(|is| !is.is_array()) {
        *is = json!([is.take()]);
    }
}

/// Whether the command `command`, run with `args`, works in a chat the plugin
/// is switched on for: always, or while its rule holds. A field left empty
/// counts as its default, and as `""` without one.
pub fn needs_chat(command: &Value, args: Option<&Map<String, Value>>) -> bool {
    let rule = match &command["requiresChatOn"] {
        Value::Bool(always) => return *always,
        Value::Object(rule) => rule,
        _ => return false,
    };
    let key = rule["key"].as_str().unwrap_or_default();
    let empty = json!("");
    let value = args
        .and_then(|args| args.get(key))
        .filter(|value| **value != empty)
        .or_else(|| {
            fields(command)
                .into_iter()
                .find(|field| field["key"] == key)?
                .get("default")
        })
        .unwrap_or(&empty);
    rule["is"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|is| match (is.as_f64(), value.as_f64()) {
            // 1 and 1.0 are the same number in a form.
            (Some(is), Some(value)) => is == value,
            _ => is == value,
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    const V1_2: ApiVersion = ApiVersion(1, 2);

    #[test]
    fn command_input_hints_need_api_1_5_and_a_string() {
        let extensions: Vec<_> = (0..16).map(|index| format!("{index:016}")).collect();
        let command = json!({"requiresChatOn": true, "fields": [
            {"key": "text", "type": "string", "multiline": true},
            {"key": "line", "type": "string", "multiline": false},
            {"key": "path", "type": "string", "fileExtensions": ["a", "png", "mp3"]},
            {"key": "more", "type": "string", "fileExtensions": extensions},
        ]});
        let mut kept = command.clone();
        check(ITEM_FORMS_SINCE, COMMAND, "edit", &command).unwrap();
        agreed(ITEM_FORMS_SINCE, COMMAND, kept.as_object_mut().unwrap());
        assert_eq!(kept, command);
        for kind in [COMMAND, SETTINGS] {
            for minor in [0, 2, 3, 4] {
                let api = ApiVersion(1, minor);
                let mut old = command.clone();
                check(api, kind, "edit", &old).unwrap();
                agreed(api, kind, old.as_object_mut().unwrap());
                for field in old["fields"].as_array().unwrap() {
                    assert!(field.get("multiline").is_none());
                    assert!(field.get("fileExtensions").is_none());
                }
                if kind == COMMAND {
                    assert_eq!(old.get("requiresChatOn").is_some(), minor >= 3);
                }
            }
        }
        for field in [
            json!({"type": "string", "multiline": 1}),
            json!({"type": "string", "multiline": null}),
            json!({"type": "string", "multiline": false, "fileExtensions": ["txt"]}),
            json!({"type": "number", "multiline": true}),
            json!({"type": "select", "fileExtensions": ["txt"]}),
        ] {
            let form = json!({"fields": [field]});
            assert!(check(ITEM_FORMS_SINCE, COMMAND, "edit", &form).is_err());
        }
        for field in command["fields"].as_array().unwrap() {
            let form = json!({"fields": [field]});
            assert!(check(ITEM_FORMS_SINCE, SETTINGS, "edit", &form).is_err());
        }
    }

    #[test]
    fn only_bounded_distinct_plain_extensions_are_allowed() {
        let many: Vec<_> = (0..17).map(|i| i.to_string()).collect();
        for extensions in [
            json!(many),
            json!(null),
            json!("txt"),
            json!([]),
            json!([1]),
            json!([""]),
            json!(["x".repeat(17)]),
            json!(["txt", "txt"]),
            json!(["PNG"]),
            json!([".png"]),
            json!(["p.ng"]),
            json!(["p/ng"]),
            json!(["p\\ng"]),
            json!(["*"]),
            json!(["a?"]),
            json!(["é"]),
        ] {
            let form = json!({"fields": [{"key": "path", "type": "string", "fileExtensions": extensions}]});
            let error = check(ITEM_FORMS_SINCE, COMMAND, "pick", &form).unwrap_err();
            assert!(
                error.contains("fileExtensions") && error.contains("path"),
                "{error}"
            );
        }
    }

    fn refused(kind: &str, descriptor: Value) -> String {
        // An older agreement never looks at these members.
        assert_eq!(check(V1_2, kind, "x", &descriptor), Ok(()), "{descriptor}");
        let reason = check(SINCE, kind, "x", &descriptor).unwrap_err();
        assert!(reason.starts_with(&format!("{kind} \"x\": ")), "{reason}");
        reason
    }

    #[test]
    fn an_action_that_runs_has_a_label_and_a_glyph_this_app_has() {
        for action in [
            json!({ "id": "x" }),
            json!({ "id": "x", "activeLabel": "Stop it" }),
            json!({ "id": "x", "activeLabel": "é".repeat(60), "activeIcon": "stop", "requiresChatOn": true }),
            json!({ "id": "x", "requiresChatOn": false }),
        ] {
            assert_eq!(
                check(SINCE, MESSAGE_ACTION, "x", &action),
                Ok(()),
                "{action}"
            );
        }
        assert_eq!(
            refused(
                MESSAGE_ACTION,
                json!({ "activeLabel": "Stop it", "activeIcon": "pause" })
            ),
            "message.action \"x\": this app has no activeIcon \"pause\""
        );
        for (action, named) in [
            (json!({ "activeIcon": "stop" }), "activeLabel"),
            (
                json!({ "activeLabel": "Stop", "activeIcon": 1 }),
                "activeIcon",
            ),
            (json!({ "activeLabel": "" }), "activeLabel"),
            (json!({ "activeLabel": " Stop" }), "activeLabel"),
            (json!({ "activeLabel": "Stop\nit" }), "activeLabel"),
            (json!({ "activeLabel": "s".repeat(61) }), "activeLabel"),
            (json!({ "activeLabel": null }), "activeLabel"),
            (json!({ "requiresChatOn": "yes" }), "requiresChatOn"),
        ] {
            let reason = refused(MESSAGE_ACTION, action);
            assert!(reason.contains(named), "{reason}");
        }
    }

    fn schema(field: Value) -> Value {
        json!({ "fields": [
            { "key": "engine", "type": "select", "options": [{ "value": "a" }, { "value": "b" }] },
            field,
            { "key": "later", "type": "boolean" },
        ] })
    }

    #[test]
    fn a_setting_is_shown_by_a_rule_over_an_earlier_field() {
        for field in [
            json!({ "key": "f", "group": "Reading" }),
            json!({ "key": "f", "visibleWhen": { "key": "engine", "is": "a" } }),
            json!({ "key": "f", "visibleWhen": { "key": "engine", "is": ["a", "b"] } }),
        ] {
            assert_eq!(check(SINCE, SETTINGS, "x", &schema(field)), Ok(()));
        }
        let many: Vec<&str> = std::iter::repeat_n("a", 17).collect();
        for (field, named) in [
            (json!({ "group": "" }), "group"),
            (json!({ "group": "g".repeat(41) }), "group"),
            (
                json!({ "visibleWhen": { "key": "engine", "in": ["a"] } }),
                "nothing else",
            ),
            (
                json!({ "visibleWhen": { "key": "engine", "is": "a", "in": ["a"] } }),
                "nothing else",
            ),
            (
                json!({ "visibleWhen": [{ "key": "engine", "is": "a" }] }),
                "nothing else",
            ),
            (
                json!({ "visibleWhen": { "key": "later", "is": true } }),
                "an earlier field",
            ),
            (
                json!({ "key": "f", "visibleWhen": { "key": "f", "is": "a" } }),
                "an earlier field",
            ),
            (
                json!({ "visibleWhen": { "key": "engine", "is": "c" } }),
                "cannot have",
            ),
            (
                json!({ "visibleWhen": { "key": "engine", "is": null } }),
                "cannot have",
            ),
            (
                json!({ "visibleWhen": { "key": "engine", "is": [] } }),
                "1 to 16",
            ),
            (
                json!({ "visibleWhen": { "key": "engine", "is": many } }),
                "1 to 16",
            ),
        ] {
            let reason = refused(SETTINGS, schema(field));
            assert!(reason.contains(named), "{reason}");
        }
    }

    #[test]
    fn a_command_needs_a_chat_always_or_by_a_rule() {
        let command = |rule: Value| {
            let mut command = json!({ "requiresChatOn": rule, "fields": [
                { "key": "to", "type": "select", "default": "chat",
                  "options": [{ "value": "chat" }, { "value": "rest" }] },
                { "key": "who", "type": "string" },
                { "key": "count", "type": "number", "max": 3 },
            ] });
            assert_eq!(check(SINCE, COMMAND, "x", &command), Ok(()), "{command}");
            agreed(SINCE, COMMAND, command.as_object_mut().unwrap());
            command
        };
        let args = |args: Value| args.as_object().unwrap().clone();
        assert!(needs_chat(&command(json!(true)), None));
        let to = command(json!({ "key": "to", "is": "chat" }));
        assert_eq!(to["requiresChatOn"]["is"], json!(["chat"]));
        assert!(needs_chat(&to, None), "the default counts");
        assert!(needs_chat(&to, Some(&args(json!({ "to": "chat" })))));
        assert!(!needs_chat(&to, Some(&args(json!({ "to": "rest" })))));
        let who = command(json!({ "key": "who", "is": "" }));
        assert!(needs_chat(&who, None));
        assert!(needs_chat(&who, Some(&args(json!({ "who": "" })))));
        assert!(!needs_chat(&who, Some(&args(json!({ "who": "Mira" })))));
        let count = command(json!({ "key": "count", "is": [1, 2] }));
        assert!(needs_chat(&count, Some(&args(json!({ "count": 1.0 })))));
        assert!(!needs_chat(&count, Some(&args(json!({ "count": 3 })))));
        // Without the member it needs none, and an older agreement has none.
        assert!(!needs_chat(&json!({ "id": "x" }), None));
        let mut older = json!({ "requiresChatOn": true });
        agreed(V1_2, COMMAND, older.as_object_mut().unwrap());
        assert!(!needs_chat(&older, None));

        for (command, named) in [
            (json!({ "requiresChatOn": false }), "requiresChatOn"),
            (json!({ "requiresChatOn": "to" }), "requiresChatOn"),
            (
                json!({ "requiresChatOn": { "key": "to", "is": "chat" } }),
                "a field of this command",
            ),
            (json!({ "requiresChatOn": { "key": "to" } }), "nothing else"),
            (
                json!({ "fields": [{ "key": "f", "visibleWhen": { "key": "g", "is": 1 } }] }),
                "visibleWhen",
            ),
        ] {
            let reason = refused(COMMAND, command);
            assert!(reason.contains(named), "{reason}");
        }
    }

    #[test]
    fn an_older_agreement_leaves_none_of_the_members() {
        let kept = |api, kind, mut descriptor: Value| {
            agreed(api, kind, descriptor.as_object_mut().unwrap());
            descriptor
        };
        let action = json!({ "id": "x", "label": "Go", "activeLabel": "Stop", "activeIcon": "stop",
            "requiresChatOn": true });
        assert_eq!(kept(SINCE, MESSAGE_ACTION, action.clone()), action);
        assert_eq!(
            kept(V1_2, MESSAGE_ACTION, action),
            json!({ "id": "x", "label": "Go" })
        );
        let page = schema(
            json!({ "key": "f", "group": "G", "visibleWhen": { "key": "engine", "is": "a" } }),
        );
        assert_eq!(
            kept(SINCE, SETTINGS, page.clone())["fields"][1],
            json!({ "key": "f", "group": "G", "visibleWhen": { "key": "engine", "is": ["a"] } })
        );
        assert_eq!(
            kept(V1_2, SETTINGS, page)["fields"][1],
            json!({ "key": "f" })
        );
    }
}
