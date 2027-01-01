//! Versioned members inside the descriptors of a package, and the
//! values a field of a form can have.
//!
//! [`check`] refuses a package that gets one of these members wrong, before
//! anything of it is installed. [`agreed`] then leaves in a descriptor what
//! counts in the version both sides agreed on: a package that agreed on an
//! older one has none of these members, whatever it wrote.

use serde_json::{json, Map, Value};

use super::manifest::is_arg_key;
use super::types::{is_slug, ApiVersion};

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
/// A list of things the plugin keeps, which the app lets people browse.
pub const COLLECTION: &str = "collection";
/// The version that brought collections, options a command answers, number
/// controls, group options and the binding of an item section.
pub const WORKBENCH_SINCE: ApiVersion = ApiVersion(1, 7);
pub const MAX_COLLECTIONS: usize = 4;
pub const MAX_COLLECTION_ACTIONS: usize = 6;
const MAX_INLINE_ACTIONS: usize = 2;
const MAX_QUICK_ACTIONS: usize = 4;
const MAX_FIXED_ARGS: usize = 4;
const MAX_FIXED_ARG_CHARS: usize = 120;
const MAX_GROUP_OPTIONS: usize = 16;
/// The most characters of a value a command answers as an option.
const MAX_OPTION_VALUE_CHARS: usize = 200;
const MAX_UNIT_CHARS: usize = 16;
const MAX_SHORT_LABEL_CHARS: usize = 40;
const MAX_LABEL_CHARS: usize = 60;
const MAX_TEXT_CHARS: usize = 200;
/// The members of a field that only count beside `optionsCommand`.
const OPTIONS_MEMBERS: [&str; 7] = [
    "allowEmpty",
    "emptyLabel",
    "emptyStateText",
    "saveCommand",
    "saveArgKey",
    "saveFixedArgs",
    "manageCollectionId",
];
/// Those of them a command's field has not.
const SETTING_MEMBERS: [&str; 4] = [
    "saveCommand",
    "saveArgKey",
    "saveFixedArgs",
    "manageCollectionId",
];
const NUMBER_MEMBERS: [&str; 3] = ["control", "displayFormat", "unit"];
const COMMAND_MEMBERS: [&str; 2] = ["hidden", "inlineResult"];
const SECTION_MEMBERS: [&str; 3] = ["binding", "quickActions", "manageLink"];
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
        Some("select") => match field["options"].as_array() {
            Some(options) => options.iter().any(|option| option["value"] == *value),
            // Only the command knows which options there are.
            None if has_dynamic_options(field) => value.as_str().is_some_and(|value| {
                value.chars().count() <= MAX_OPTION_VALUE_CHARS
                    && !value.chars().any(char::is_control)
                    && (!value.is_empty() || field["allowEmpty"] == true)
            }),
            None => false,
        },
        _ => false,
    }
}

/// Whether a command answers the options of the field `field`.
pub fn has_dynamic_options(field: &Value) -> bool {
    field["type"] == "select" && field["optionsCommand"].is_string()
}

/// Whether a command keeps the setting `field`, and no settings file does.
pub fn is_command_backed(field: &Value) -> bool {
    field.get("saveCommand").is_some()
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
    let mut older;
    let descriptor = if api.includes(WORKBENCH_SINCE) {
        check_workbench(kind, descriptor).map_err(|reason| format!("{kind} {id:?}: {reason}"))?;
        descriptor
    } else {
        // A rule must not rest on a member that does not count.
        older = descriptor.clone();
        if let Some(members) = older.as_object_mut() {
            strip_workbench(kind, members);
        }
        &older
    };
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

/// Checks the members [`WORKBENCH_SINCE`] brought. Whether a command or a
/// collection they name exists is for the manifest to say, which has read
/// every contribution.
fn check_workbench(kind: &str, descriptor: &Value) -> Result<(), String> {
    match kind {
        SETTINGS | COMMAND => {
            for field in fields(descriptor) {
                check_options(kind, field)
                    .and_then(|()| check_number(field))
                    .map_err(|reason| format!("field {}: {reason}", field["key"]))?;
            }
            if kind == SETTINGS {
                return check_group_options(descriptor);
            }
            for member in COMMAND_MEMBERS {
                check_flag(descriptor, member)?;
            }
            if descriptor["inlineResult"] == true && !fields(descriptor).is_empty() {
                return Err("inlineResult needs a command without fields".into());
            }
            Ok(())
        }
        COLLECTION => check_collection(descriptor),
        SIDEBAR_ITEM_SECTION => check_item_section(descriptor),
        _ => Ok(()),
    }
}

fn check_options(kind: &str, field: &Value) -> Result<(), String> {
    let has = |member: &str| field.get(member).is_some();
    if !has("optionsCommand") {
        return match OPTIONS_MEMBERS.into_iter().find(|member| has(member)) {
            Some(member) => Err(format!("{member} needs an optionsCommand")),
            None => Ok(()),
        };
    }
    if field["type"] != "select" {
        return Err("optionsCommand needs a select field".into());
    }
    check_id(field, "optionsCommand")?;
    for other in ["options", "setupCommand"] {
        if has(other) {
            return Err(format!("optionsCommand and {other} cannot be combined"));
        }
    }
    check_flag(field, "allowEmpty")?;
    if has("emptyLabel") {
        check_line("emptyLabel", &field["emptyLabel"], MAX_LABEL_CHARS)?;
        let may_be_empty =
            field["allowEmpty"] == true || kind == COMMAND && field["required"] != true;
        if !may_be_empty {
            return Err("emptyLabel needs a field that can be left empty".into());
        }
    }
    check_optional_line(field, "emptyStateText", 120)?;
    if kind != SETTINGS {
        return match SETTING_MEMBERS.into_iter().find(|member| has(member)) {
            Some(member) => Err(format!("{member} belongs to a setting")),
            None => Ok(()),
        };
    }
    if has("saveCommand") {
        check_id(field, "saveCommand")?;
        check_key(field, "saveArgKey")?;
        check_fixed_args(field, "saveFixedArgs")?;
        if has("default") {
            return Err("saveCommand field cannot declare default".into());
        }
    } else if let Some(member) = ["saveArgKey", "saveFixedArgs"]
        .into_iter()
        .find(|member| has(member))
    {
        return Err(format!("{member} needs a saveCommand"));
    }
    if has("manageCollectionId") {
        check_id(field, "manageCollectionId")?;
    }
    Ok(())
}

fn check_number(field: &Value) -> Result<(), String> {
    if field["type"] != "number" {
        return match NUMBER_MEMBERS
            .into_iter()
            .find(|member| field.get(member).is_some())
        {
            Some(member) => Err(format!("{member} needs a number field")),
            None => Ok(()),
        };
    }
    check_choice(field, "control", &["slider", "input"])?;
    check_choice(
        field,
        "displayFormat",
        &["number", "percent", "multiplier", "signed"],
    )?;
    check_optional_line(field, "unit", MAX_UNIT_CHARS)?;
    if field["control"] == "slider" {
        let finite = |member: &str| field[member].as_f64().filter(|number| number.is_finite());
        let range = match (finite("min"), finite("max")) {
            (Some(min), Some(max)) if min < max => max - min,
            _ => return Err("a slider needs a min below its max".into()),
        };
        if field.get("step").is_some()
            && !finite("step").is_some_and(|step| step > 0.0 && step <= range)
        {
            return Err("the step of a slider is above 0 and within its range".into());
        }
    }
    Ok(())
}

fn check_group_options(schema: &Value) -> Result<(), String> {
    let Some(options) = schema.get("groupOptions") else {
        return Ok(());
    };
    let groups = options
        .as_object()
        .filter(|groups| groups.len() <= MAX_GROUP_OPTIONS)
        .ok_or_else(|| {
            format!("groupOptions is an object of at most {MAX_GROUP_OPTIONS} groups")
        })?;
    for (name, group) in groups {
        check_line("group", &json!(name), MAX_GROUP_CHARS)
            .map_err(|reason| format!("groupOptions {name:?}: {reason}"))?;
        if !fields(schema).iter().any(|field| field["group"] == **name) {
            return Err(format!("groupOptions names {name:?}, which no field uses"));
        }
        check_members(group, &["collapsible", "defaultOpen", "summaryLabel"])
            .and_then(|()| check_flag(group, "collapsible"))
            .and_then(|()| check_flag(group, "defaultOpen"))
            .and_then(|()| check_optional_line(group, "summaryLabel", MAX_SHORT_LABEL_CHARS))
            .map_err(|reason| format!("groupOptions {name:?}: {reason}"))?;
    }
    Ok(())
}

fn check_collection(collection: &Value) -> Result<(), String> {
    check_members(
        collection,
        &[
            "id",
            "optional",
            "label",
            "singularLabel",
            "description",
            "emptyTitle",
            "emptyDescription",
            "itemArg",
            "listCommand",
            "createCommand",
            "createLabel",
            "createPromptChild",
            "deleteCommand",
            "deleteConfirm",
            "actions",
            "children",
        ],
    )?;
    for member in ["label", "singularLabel"] {
        check_line(member, &collection[member], MAX_SHORT_LABEL_CHARS)?;
    }
    for (member, limit) in [
        ("description", MAX_TEXT_CHARS),
        ("emptyTitle", MAX_LABEL_CHARS),
        ("emptyDescription", MAX_TEXT_CHARS),
        ("createLabel", MAX_SHORT_LABEL_CHARS),
    ] {
        check_optional_line(collection, member, limit)?;
    }
    check_key(collection, "itemArg")?;
    check_id(collection, "listCommand")?;
    for member in ["createCommand", "deleteCommand"] {
        check_optional_id(collection, member)?;
    }
    check_flag(collection, "createPromptChild")?;
    check_confirm(collection, "deleteConfirm")?;
    if let Some(actions) = collection.get("actions") {
        check_collection_actions(actions)?;
    }
    match collection.get("children") {
        Some(children) => check_children(children).map_err(|reason| format!("children: {reason}")),
        None => Ok(()),
    }
}

fn check_collection_actions(actions: &Value) -> Result<(), String> {
    let actions = actions
        .as_array()
        .filter(|actions| actions.len() <= MAX_COLLECTION_ACTIONS)
        .ok_or_else(|| format!("actions is a list of at most {MAX_COLLECTION_ACTIONS}"))?;
    for (at, action) in actions.iter().enumerate() {
        check_collection_action(action)
            .map_err(|reason| format!("action {}: {reason}", action["id"]))?;
        if actions[..at]
            .iter()
            .any(|known| known["id"] == action["id"])
        {
            return Err(format!("two actions have the id {}", action["id"]));
        }
    }
    let inline = actions
        .iter()
        .filter(|action| action["placement"] == "inline");
    if inline.count() > MAX_INLINE_ACTIONS {
        return Err(format!("at most {MAX_INLINE_ACTIONS} actions are inline"));
    }
    Ok(())
}

fn check_collection_action(action: &Value) -> Result<(), String> {
    check_members(
        action,
        &[
            "id",
            "label",
            "command",
            "argKey",
            "fixedArgs",
            "placement",
            "mode",
            "destructive",
            "confirm",
            "requiresChat",
            "whenFlag",
            "seedTitleArg",
        ],
    )?;
    check_id(action, "id")?;
    check_line("label", &action["label"], MAX_SHORT_LABEL_CHARS)?;
    check_id(action, "command")?;
    for member in ["argKey", "seedTitleArg"] {
        check_optional_key(action, member)?;
    }
    check_fixed_args(action, "fixedArgs")?;
    check_choice(action, "placement", &["inline", "menu"])?;
    check_choice(action, "mode", &["dialog", "instant"])?;
    for member in ["destructive", "requiresChat"] {
        check_flag(action, member)?;
    }
    check_confirm(action, "confirm")?;
    if action["destructive"] == true && action.get("confirm").is_none() {
        return Err("a destructive action needs a confirm".into());
    }
    match action.get("whenFlag") {
        Some(flag)
            if !flag
                .as_str()
                .is_some_and(|flag| is_arg_key(flag.strip_prefix('!').unwrap_or(flag))) =>
        {
            Err("whenFlag is the name of a flag, or ! and the name".into())
        }
        _ => Ok(()),
    }
}

fn check_children(children: &Value) -> Result<(), String> {
    check_members(
        children,
        &[
            "label",
            "singularLabel",
            "emptyText",
            "listCommand",
            "parentArg",
            "cursorArg",
            "createCommand",
            "createLabel",
            "deleteCommand",
            "deleteArg",
            "deleteConfirm",
            "previewCommand",
            "previewArg",
        ],
    )?;
    for member in ["label", "singularLabel"] {
        check_line(member, &children[member], MAX_SHORT_LABEL_CHARS)?;
    }
    check_optional_line(children, "emptyText", 160)?;
    check_optional_line(children, "createLabel", MAX_SHORT_LABEL_CHARS)?;
    check_id(children, "listCommand")?;
    check_key(children, "parentArg")?;
    check_optional_key(children, "cursorArg")?;
    check_optional_id(children, "createCommand")?;
    for (command, arg) in [
        ("deleteCommand", "deleteArg"),
        ("previewCommand", "previewArg"),
    ] {
        check_optional_id(children, command)?;
        check_optional_key(children, arg)?;
        if children.get(command).is_some() && children.get(arg).is_none() {
            return Err(format!("{command} needs a {arg}"));
        }
    }
    check_confirm(children, "deleteConfirm")
}

fn check_item_section(section: &Value) -> Result<(), String> {
    if section.get("binding").is_none() && section.get("commands").is_none() {
        return Err("needs a binding or commands".into());
    }
    if let Some(binding) = section.get("binding") {
        check_binding(binding).map_err(|reason| format!("binding: {reason}"))?;
    }
    if let Some(actions) = section.get("quickActions") {
        let actions = actions
            .as_array()
            .filter(|actions| actions.len() <= MAX_QUICK_ACTIONS)
            .ok_or_else(|| format!("quickActions is a list of at most {MAX_QUICK_ACTIONS}"))?;
        for action in actions {
            check_quick_action(action).map_err(|reason| format!("quickActions: {reason}"))?;
        }
    }
    if let Some(link) = section.get("manageLink") {
        check_members(link, &["label", "collectionId"])
            .and_then(|()| check_line("label", &link["label"], MAX_LABEL_CHARS))
            .and_then(|()| check_optional_id(link, "collectionId"))
            .map_err(|reason| format!("manageLink: {reason}"))?;
    }
    Ok(())
}

fn check_binding(binding: &Value) -> Result<(), String> {
    check_members(
        binding,
        &[
            "label",
            "description",
            "optionsCommand",
            "valueKey",
            "saveCommand",
            "saveArgKey",
            "fixedArgs",
            "allowEmpty",
            "emptyLabel",
            "requiresChatOn",
        ],
    )?;
    check_line("label", &binding["label"], MAX_LABEL_CHARS)?;
    check_optional_line(binding, "description", MAX_TEXT_CHARS)?;
    check_optional_line(binding, "emptyLabel", MAX_LABEL_CHARS)?;
    for member in ["optionsCommand", "saveCommand"] {
        check_id(binding, member)?;
    }
    for member in ["valueKey", "saveArgKey"] {
        check_key(binding, member)?;
    }
    check_fixed_args(binding, "fixedArgs")?;
    for member in ["allowEmpty", "requiresChatOn"] {
        check_flag(binding, member)?;
    }
    Ok(())
}

fn check_quick_action(action: &Value) -> Result<(), String> {
    check_members(
        action,
        &[
            "command",
            "label",
            "variant",
            "requiresSelection",
            "bindArgKey",
            "selectCreated",
            "createdIdKey",
        ],
    )?;
    check_id(action, "command")?;
    check_line("label", &action["label"], MAX_SHORT_LABEL_CHARS)?;
    check_choice(action, "variant", &["outline", "ghost"])?;
    for member in ["requiresSelection", "selectCreated"] {
        check_flag(action, member)?;
    }
    for member in ["bindArgKey", "createdIdKey"] {
        check_optional_key(action, member)?;
    }
    Ok(())
}

/// The question asked before something is done that cannot be undone.
fn check_confirm(owner: &Value, member: &str) -> Result<(), String> {
    let Some(confirm) = owner.get(member) else {
        return Ok(());
    };
    check_members(confirm, &["title", "description", "confirmLabel"])
        .and_then(|()| check_line("title", &confirm["title"], 80))
        .and_then(|()| check_line("description", &confirm["description"], 240))
        .and_then(|()| check_optional_line(confirm, "confirmLabel", MAX_SHORT_LABEL_CHARS))
        .map_err(|reason| format!("{member}: {reason}"))
}

/// An object with none but the members `known`.
fn check_members(object: &Value, known: &[&str]) -> Result<(), String> {
    let members = object.as_object().ok_or("is not an object")?;
    match members.keys().find(|name| !known.contains(&name.as_str())) {
        Some(name) => Err(format!("has no member {name:?}")),
        None => Ok(()),
    }
}

fn check_flag(owner: &Value, member: &str) -> Result<(), String> {
    match owner.get(member) {
        None | Some(Value::Bool(_)) => Ok(()),
        Some(_) => Err(format!("{member} is true or false")),
    }
}

fn check_choice(owner: &Value, member: &str, choices: &[&str]) -> Result<(), String> {
    match owner.get(member) {
        Some(value) if !choices.iter().any(|choice| value == choice) => {
            Err(format!("{member} is one of {}", choices.join(", ")))
        }
        _ => Ok(()),
    }
}

fn check_optional_line(owner: &Value, member: &str, limit: usize) -> Result<(), String> {
    match owner.get(member) {
        Some(text) => check_line(member, text, limit),
        None => Ok(()),
    }
}

/// The id of a contribution, or of an action of a collection.
fn check_id(owner: &Value, member: &str) -> Result<(), String> {
    if owner[member].as_str().is_some_and(is_slug) {
        Ok(())
    } else {
        Err(format!("{member} is not an id"))
    }
}

fn check_optional_id(owner: &Value, member: &str) -> Result<(), String> {
    match owner.get(member) {
        Some(_) => check_id(owner, member),
        None => Ok(()),
    }
}

fn check_key(owner: &Value, member: &str) -> Result<(), String> {
    if owner[member].as_str().is_some_and(is_arg_key) {
        Ok(())
    } else {
        Err(format!("{member} is not a valid argument key"))
    }
}

fn check_optional_key(owner: &Value, member: &str) -> Result<(), String> {
    match owner.get(member) {
        Some(_) => check_key(owner, member),
        None => Ok(()),
    }
}

fn check_fixed_args(owner: &Value, member: &str) -> Result<(), String> {
    let Some(args) = owner.get(member) else {
        return Ok(());
    };
    let plain = |value: &Value| match value {
        Value::Bool(_) => true,
        Value::Number(number) => number.as_f64().is_some_and(f64::is_finite),
        Value::String(text) => {
            text.chars().count() <= MAX_FIXED_ARG_CHARS && !text.chars().any(char::is_control)
        }
        _ => false,
    };
    let fits = args.as_object().is_some_and(|args| {
        args.len() <= MAX_FIXED_ARGS
            && args
                .iter()
                .all(|(key, value)| is_arg_key(key) && plain(value))
    });
    if fits {
        Ok(())
    } else {
        Err(format!(
            "{member} has at most {MAX_FIXED_ARGS} argument keys, each with true, false, a number or a text of at most {MAX_FIXED_ARG_CHARS} characters"
        ))
    }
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
            let earlier = &fields[..at];
            if earlier
                .iter()
                .any(|known| known["key"] == rule["key"] && has_dynamic_options(known))
            {
                return Err(format!(
                    "field {key}: visibleWhen names {}, whose options a command answers",
                    rule["key"]
                ));
            }
            check_rule(rule, earlier, "an earlier field", false)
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
    if !api.includes(WORKBENCH_SINCE) {
        strip_workbench(kind, descriptor);
    }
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

/// Removes the members [`WORKBENCH_SINCE`] brought.
fn strip_workbench(kind: &str, descriptor: &mut Map<String, Value>) {
    let members: &[&str] = match kind {
        SETTINGS => &["groupOptions"],
        COMMAND => &COMMAND_MEMBERS,
        SIDEBAR_ITEM_SECTION => &SECTION_MEMBERS,
        _ => &[],
    };
    for member in members {
        descriptor.remove(*member);
    }
    if !matches!(kind, SETTINGS | COMMAND) {
        return;
    }
    let fields = descriptor.get_mut("fields").and_then(Value::as_array_mut);
    for field in fields
        .into_iter()
        .flatten()
        .filter_map(Value::as_object_mut)
    {
        for member in ["optionsCommand"]
            .iter()
            .chain(&OPTIONS_MEMBERS)
            .chain(&NUMBER_MEMBERS)
        {
            field.remove(*member);
        }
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

    const V1_6: ApiVersion = ApiVersion(1, 6);

    /// `base` with the member `pointer` ends in set to `value`.
    fn with(base: &Value, pointer: &str, value: Value) -> Value {
        let mut changed = base.clone();
        let (owner, member) = pointer.rsplit_once('/').unwrap();
        let owner = changed.pointer_mut(owner).unwrap();
        owner.as_object_mut().unwrap().insert(member.into(), value);
        changed
    }

    fn without(base: &Value, pointer: &str) -> Value {
        let mut changed = base.clone();
        let (owner, member) = pointer.rsplit_once('/').unwrap();
        let owner = changed.pointer_mut(owner).unwrap();
        owner.as_object_mut().unwrap().remove(member).unwrap();
        changed
    }

    fn taken_by_1_7(kind: &str, descriptor: &Value) {
        assert_eq!(
            check(WORKBENCH_SINCE, kind, "x", descriptor),
            Ok(()),
            "{descriptor}"
        );
    }

    /// Host API 1.7 refuses `descriptor` with a reason that has `named` in
    /// it, and 1.6, which has none of the members, does not look at them.
    fn refused_by_1_7(kind: &str, descriptor: &Value, named: &str) {
        assert_eq!(check(V1_6, kind, "x", descriptor), Ok(()), "{descriptor}");
        let Err(reason) = check(WORKBENCH_SINCE, kind, "x", descriptor) else {
            panic!("{named}: {descriptor} was taken");
        };
        assert!(reason.starts_with(&format!("{kind} \"x\": ")), "{reason}");
        assert!(reason.contains(named), "{named}: {reason}");
    }

    fn form(field: Value) -> Value {
        json!({ "fields": [field] })
    }

    /// A setting with every member a field with dynamic options can have.
    fn kept_setting() -> Value {
        form(json!({
            "key": "pick", "type": "select", "optionsCommand": "options", "allowEmpty": true,
            "emptyLabel": "None", "emptyStateText": "Nothing to choose yet",
            "saveCommand": "save", "saveArgKey": "item", "manageCollectionId": "items",
            "saveFixedArgs": { "to": "default", "on": true, "count": 1.5, "empty": "" },
        }))
    }

    #[test]
    fn a_command_can_answer_the_options_of_a_select() {
        let setting = kept_setting();
        taken_by_1_7(SETTINGS, &setting);
        let bare = form(json!({ "key": "pick", "type": "select", "optionsCommand": "options" }));
        for kind in [SETTINGS, COMMAND] {
            taken_by_1_7(kind, &bare);
            taken_by_1_7(kind, &with(&bare, "/fields/0/default", json!("a")));
        }
        for (member, value) in [
            ("optionsCommand", json!(null)),
            ("optionsCommand", json!("Not An Id")),
            (
                "optionsCommand",
                json!({ "plugin": "other", "id": "options" }),
            ),
            ("options", json!([{ "value": "a" }])),
            ("setupCommand", json!("setup")),
            ("type", json!("string")),
            ("allowEmpty", json!("yes")),
            ("emptyLabel", json!("")),
            ("emptyLabel", json!("e".repeat(61))),
            ("emptyStateText", json!("e".repeat(121))),
            ("emptyStateText", json!("two\nlines")),
            ("saveCommand", json!(1)),
            ("saveArgKey", json!("a.b")),
            ("saveFixedArgs", json!([])),
            ("saveFixedArgs", json!({ "a b": 1 })),
            ("saveFixedArgs", json!({ "a": null })),
            ("saveFixedArgs", json!({ "a": ["b"] })),
            ("saveFixedArgs", json!({ "a": "v".repeat(121) })),
            ("saveFixedArgs", json!({ "a": "two\nlines" })),
            (
                "saveFixedArgs",
                json!({ "a": 1, "b": 1, "c": 1, "d": 1, "e": 1 }),
            ),
            ("manageCollectionId", json!("Items")),
        ] {
            let named = if member == "type" {
                "optionsCommand"
            } else {
                member
            };
            let wrong = with(&setting, &format!("/fields/0/{member}"), value);
            refused_by_1_7(SETTINGS, &wrong, named);
        }
        refused_by_1_7(
            SETTINGS,
            &without(&setting, "/fields/0/saveArgKey"),
            "saveArgKey",
        );
        refused_by_1_7(
            SETTINGS,
            &without(&setting, "/fields/0/allowEmpty"),
            "emptyLabel",
        );
        for member in ["saveArgKey", "saveFixedArgs"] {
            let lone = with(
                &bare,
                &format!("/fields/0/{member}"),
                setting["fields"][0][member].clone(),
            );
            refused_by_1_7(SETTINGS, &lone, member);
        }
        // None of them means anything beside fixed options.
        let fixed = form(json!({ "key": "pick", "type": "select", "options": [{ "value": "a" }] }));
        for member in OPTIONS_MEMBERS {
            let value = setting["fields"][0][member].clone();
            let wrong = with(&fixed, &format!("/fields/0/{member}"), value.clone());
            refused_by_1_7(SETTINGS, &wrong, member);
            // And a command saves nothing and links to no collection.
            let of_command = with(&bare, &format!("/fields/0/{member}"), value);
            if SETTING_MEMBERS.contains(&member) {
                refused_by_1_7(COMMAND, &of_command, member);
            } else {
                taken_by_1_7(COMMAND, &of_command);
            }
        }
        // A command's field that need not be filled in can be left empty.
        let required = with(&bare, "/fields/0/emptyLabel", json!("None"));
        let required = with(&required, "/fields/0/required", json!(true));
        refused_by_1_7(COMMAND, &required, "emptyLabel");
        taken_by_1_7(
            COMMAND,
            &with(&required, "/fields/0/allowEmpty", json!(true)),
        );
    }

    #[test]
    fn a_dynamic_select_takes_one_bounded_opaque_line() {
        let field = json!({ "type": "select", "optionsCommand": "options" });
        for value in [json!("a"), json!("é".repeat(200)), json!(" spaced ")] {
            assert!(takes(&field, &value), "{value}");
        }
        for value in [
            json!(""),
            json!("v".repeat(201)),
            json!("two\nlines"),
            json!(1),
            json!(true),
            json!(null),
            json!(["a"]),
        ] {
            assert!(!takes(&field, &value), "{value}");
        }
        let mut empty = field.clone();
        empty["allowEmpty"] = json!(true);
        assert!(takes(&empty, &json!("")));
        empty["allowEmpty"] = json!(false);
        assert!(!takes(&empty, &json!("")));
        // Fixed options stay the only ones, and no options are none.
        let fixed =
            json!({ "type": "select", "options": [{ "value": "a" }], "optionsCommand": "options" });
        assert!(takes(&fixed, &json!("a")));
        assert!(!takes(&fixed, &json!("b")));
        assert!(!takes(&json!({ "type": "select" }), &json!("a")));
    }

    #[test]
    fn a_setting_a_command_keeps_has_no_default_and_no_rule_rests_on_varying_options() {
        let setting = kept_setting();
        for default in [json!("a"), json!(""), json!(null)] {
            refused_by_1_7(
                SETTINGS,
                &with(&setting, "/fields/0/default", default),
                "saveCommand field cannot declare default",
            );
        }
        let page = |target: Value| {
            json!({ "fields": [
                target,
                { "key": "later", "type": "boolean", "visibleWhen": { "key": "pick", "is": "a" } },
            ] })
        };
        taken_by_1_7(
            SETTINGS,
            &page(json!({ "key": "pick", "type": "select", "options": [{ "value": "a" }] })),
        );
        let dynamic = page(setting["fields"][0].clone());
        let reason = check(WORKBENCH_SINCE, SETTINGS, "x", &dynamic).unwrap_err();
        assert!(
            reason.contains("visibleWhen") && reason.contains("a command answers"),
            "{reason}"
        );
        // An older agreement sees a select without options, which no rule fits.
        let reason = check(V1_6, SETTINGS, "x", &dynamic).unwrap_err();
        assert!(reason.contains("cannot have"), "{reason}");
        // Whether a command needs a chat may depend on such a field.
        let mut command = json!({ "requiresChatOn": { "key": "pick", "is": ["", "a"] },
            "fields": [{ "key": "pick", "type": "select", "optionsCommand": "options" }] });
        taken_by_1_7(COMMAND, &command);
        command["requiresChatOn"]["is"] = json!("two\nlines");
        assert!(check(WORKBENCH_SINCE, COMMAND, "x", &command).is_err());
    }

    #[test]
    fn a_number_says_how_it_is_set_and_shown() {
        let number = form(
            json!({ "key": "gain", "type": "number", "min": -12, "max": 12,
            "step": 0.5, "control": "slider", "displayFormat": "signed", "unit": "dB" }),
        );
        for kind in [SETTINGS, COMMAND] {
            taken_by_1_7(kind, &number);
            taken_by_1_7(kind, &without(&number, "/fields/0/step"));
            taken_by_1_7(kind, &with(&number, "/fields/0/step", json!(24)));
            taken_by_1_7(kind, &form(json!({ "type": "number", "control": "input" })));
            for format in ["number", "percent", "multiplier", "signed"] {
                taken_by_1_7(
                    kind,
                    &with(&number, "/fields/0/displayFormat", json!(format)),
                );
            }
            for (member, value, named) in [
                ("control", json!("knob"), "control"),
                ("control", json!(null), "control"),
                ("displayFormat", json!("db"), "displayFormat"),
                ("displayFormat", json!(1), "displayFormat"),
                ("unit", json!(""), "unit"),
                ("unit", json!("u".repeat(17)), "unit"),
                ("min", json!(12), "min below its max"),
                ("min", json!("0"), "min below its max"),
                ("max", json!(-13), "min below its max"),
                ("step", json!(0), "step"),
                ("step", json!(-1), "step"),
                ("step", json!(24.5), "step"),
                ("step", json!("1"), "step"),
            ] {
                let wrong = with(&number, &format!("/fields/0/{member}"), value);
                refused_by_1_7(kind, &wrong, named);
            }
            for member in ["min", "max"] {
                let open = without(&number, &format!("/fields/0/{member}"));
                refused_by_1_7(kind, &open, "min below its max");
            }
            for (member, value) in [
                ("control", "slider"),
                ("displayFormat", "percent"),
                ("unit", "s"),
            ] {
                let wrong = form(json!({ "key": "f", "type": "string", member: value }));
                refused_by_1_7(kind, &wrong, member);
            }
        }
    }

    #[test]
    fn options_of_a_group_name_a_group_of_the_page() {
        let page = json!({
            "groupOptions": {
                "Days": { "collapsible": true, "defaultOpen": false, "summaryLabel": "Days off" },
                "Rest": {},
            },
            "fields": [
                { "key": "a", "type": "boolean", "group": "Days" },
                { "key": "b", "type": "boolean", "group": "Rest" },
            ],
        });
        taken_by_1_7(SETTINGS, &page);
        taken_by_1_7(SETTINGS, &with(&page, "/groupOptions", json!({})));
        for (pointer, value, named) in [
            ("/groupOptions", json!([]), "groupOptions"),
            ("/groupOptions", json!(null), "groupOptions"),
            ("/groupOptions/Other", json!({}), "no field uses"),
            ("/groupOptions/ Days", json!({}), "one line"),
            ("/groupOptions/Days", json!(true), "not an object"),
            ("/groupOptions/Days/open", json!(true), "no member \"open\""),
            ("/groupOptions/Days/collapsible", json!(1), "collapsible"),
            ("/groupOptions/Days/defaultOpen", json!("no"), "defaultOpen"),
            (
                "/groupOptions/Days/summaryLabel",
                json!("s".repeat(41)),
                "summaryLabel",
            ),
        ] {
            refused_by_1_7(SETTINGS, &with(&page, pointer, value), named);
        }
        let groups = |count: usize| {
            let names: Vec<String> = (0..count).map(|at| format!("g{at}")).collect();
            let options: Map<String, Value> =
                names.iter().map(|name| (name.clone(), json!({}))).collect();
            let fields: Vec<Value> = names
                .iter()
                .map(|name| json!({ "key": name, "type": "boolean", "group": name }))
                .collect();
            json!({ "groupOptions": options, "fields": fields })
        };
        taken_by_1_7(SETTINGS, &groups(16));
        refused_by_1_7(SETTINGS, &groups(17), "at most 16");
    }

    #[test]
    fn a_command_is_hidden_or_answers_in_place() {
        for command in [
            json!({ "hidden": true, "fields": [{ "key": "a", "type": "string" }] }),
            json!({ "inlineResult": true }),
            json!({ "inlineResult": true, "fields": [] }),
            json!({ "inlineResult": false, "fields": [{ "key": "a", "type": "string" }] }),
        ] {
            taken_by_1_7(COMMAND, &command);
        }
        for (command, named) in [
            (json!({ "hidden": "yes" }), "hidden"),
            (json!({ "inlineResult": 1 }), "inlineResult"),
            (
                json!({ "inlineResult": true, "fields": [{ "key": "a", "type": "string" }] }),
                "without fields",
            ),
        ] {
            refused_by_1_7(COMMAND, &command, named);
        }
    }

    /// A collection with every member there is.
    fn items() -> Value {
        let confirm = json!({ "title": "Delete {title}?", "description": "{count} go with it.",
            "confirmLabel": "Delete" });
        json!({
            "id": "items", "optional": true, "label": "Items", "singularLabel": "item",
            "description": "What is kept.", "emptyTitle": "None yet",
            "emptyDescription": "Add the first one.", "itemArg": "item", "listCommand": "list",
            "createCommand": "create", "createLabel": "Add", "createPromptChild": true,
            "deleteCommand": "delete", "deleteConfirm": confirm,
            "actions": [
                { "id": "rename", "label": "Rename", "command": "rename", "seedTitleArg": "name",
                  "placement": "inline" },
                { "id": "default", "label": "Use by default", "command": "save", "argKey": "item",
                  "fixedArgs": { "to": "default" }, "mode": "instant", "whenFlag": "!isDefault",
                  "placement": "inline", "requiresChat": false },
                { "id": "clear", "label": "Clear", "command": "clear", "destructive": true,
                  "confirm": confirm, "placement": "menu", "mode": "dialog" },
            ],
            "children": {
                "label": "Parts", "singularLabel": "part", "emptyText": "No parts",
                "listCommand": "parts", "parentArg": "item", "cursorArg": "after",
                "createCommand": "add-part", "createLabel": "Add a part",
                "deleteCommand": "delete-part", "deleteArg": "part", "deleteConfirm": confirm,
                "previewCommand": "preview", "previewArg": "part",
            },
        })
    }

    #[test]
    fn a_collection_is_held_to_its_members_and_bounds() {
        let items = items();
        taken_by_1_7(COLLECTION, &items);
        taken_by_1_7(
            COLLECTION,
            &json!({ "id": "items", "label": "Items", "singularLabel": "item",
                "itemArg": "item", "listCommand": "list" }),
        );
        for pointer in [
            "/label",
            "/singularLabel",
            "/itemArg",
            "/listCommand",
            "/actions/0/id",
            "/actions/0/label",
            "/actions/0/command",
            "/children/label",
            "/children/singularLabel",
            "/children/listCommand",
            "/children/parentArg",
            "/children/deleteArg",
            "/children/previewArg",
            "/deleteConfirm/title",
            "/deleteConfirm/description",
        ] {
            let (_, member) = pointer.rsplit_once('/').unwrap();
            refused_by_1_7(COLLECTION, &without(&items, pointer), member);
        }
        for (pointer, limit) in [
            ("/label", 40),
            ("/singularLabel", 40),
            ("/description", 200),
            ("/emptyTitle", 60),
            ("/emptyDescription", 200),
            ("/createLabel", 40),
            ("/actions/0/label", 40),
            ("/children/label", 40),
            ("/children/singularLabel", 40),
            ("/children/emptyText", 160),
            ("/children/createLabel", 40),
            ("/deleteConfirm/title", 80),
            ("/deleteConfirm/description", 240),
            ("/deleteConfirm/confirmLabel", 40),
            ("/actions/2/confirm/title", 80),
            ("/children/deleteConfirm/title", 80),
        ] {
            let (_, member) = pointer.rsplit_once('/').unwrap();
            taken_by_1_7(COLLECTION, &with(&items, pointer, json!("é".repeat(limit))));
            for text in [json!("t".repeat(limit + 1)), json!(""), json!("a\nb")] {
                refused_by_1_7(COLLECTION, &with(&items, pointer, text), member);
            }
        }
        for (pointer, value) in [
            ("/itemArg", json!("a.b")),
            ("/listCommand", json!("other:list")),
            ("/createCommand", json!(null)),
            ("/deleteCommand", json!(["delete"])),
            ("/createPromptChild", json!("yes")),
            ("/actions", json!({})),
            ("/actions/0/id", json!("Not A Slug")),
            ("/actions/0/argKey", json!("")),
            ("/actions/0/seedTitleArg", json!("a b")),
            ("/actions/0/fixedArgs", json!({ "a": {} })),
            ("/actions/0/placement", json!("top")),
            ("/actions/0/mode", json!("later")),
            ("/actions/0/destructive", json!(1)),
            ("/actions/0/requiresChat", json!(null)),
            ("/actions/0/whenFlag", json!("")),
            ("/actions/0/whenFlag", json!("!")),
            ("/actions/0/whenFlag", json!("!!isDefault")),
            ("/actions/0/whenFlag", json!(true)),
            ("/children", json!([])),
            ("/children/cursorArg", json!("a b")),
            ("/children/deleteArg", json!(1)),
        ] {
            let (_, member) = pointer.rsplit_once('/').unwrap();
            refused_by_1_7(COLLECTION, &with(&items, pointer, value), member);
        }
        for owner in [
            "",
            "/deleteConfirm",
            "/actions/0",
            "/actions/2/confirm",
            "/children",
            "/children/deleteConfirm",
        ] {
            let more = with(&items, &format!("{owner}/surprise"), json!(1));
            refused_by_1_7(COLLECTION, &more, "no member \"surprise\"");
        }
        // The things of an item have no actions of their own.
        let nested = with(&items, "/children/actions", json!([]));
        refused_by_1_7(COLLECTION, &nested, "no member \"actions\"");
    }

    #[test]
    fn what_destroys_asks_first_and_a_row_has_room_for_few_actions() {
        let items = items();
        refused_by_1_7(
            COLLECTION,
            &without(&items, "/actions/2/confirm"),
            "needs a confirm",
        );
        let harmless = with(&items, "/actions/2/destructive", json!(false));
        taken_by_1_7(COLLECTION, &without(&harmless, "/actions/2/confirm"));
        refused_by_1_7(
            COLLECTION,
            &with(&items, "/actions/2/placement", json!("inline")),
            "at most 2 actions are inline",
        );
        refused_by_1_7(
            COLLECTION,
            &with(&items, "/actions/1/id", json!("rename")),
            "two actions",
        );
        let many = |count: usize| {
            let actions: Vec<Value> = (0..count)
                .map(|at| json!({ "id": format!("a{at}"), "label": "Do", "command": "do" }))
                .collect();
            with(&items, "/actions", json!(actions))
        };
        taken_by_1_7(COLLECTION, &many(0));
        taken_by_1_7(COLLECTION, &many(MAX_COLLECTION_ACTIONS));
        refused_by_1_7(COLLECTION, &many(MAX_COLLECTION_ACTIONS + 1), "actions");
    }

    /// A section of an item with every member host API 1.7 brought.
    fn section() -> Value {
        json!({
            "id": "tab", "title": "Tab", "detailCommand": "detail",
            "binding": { "label": "Item", "description": "What is used here.",
                "optionsCommand": "options", "valueKey": "item", "saveCommand": "save",
                "saveArgKey": "item", "fixedArgs": { "to": "chat" }, "allowEmpty": true,
                "emptyLabel": "The default", "requiresChatOn": true },
            "quickActions": [{ "command": "create", "label": "New item", "variant": "ghost",
                "requiresSelection": false, "bindArgKey": "item", "selectCreated": true,
                "createdIdKey": "item" }],
            "manageLink": { "label": "All items", "collectionId": "items" },
        })
    }

    #[test]
    fn an_item_section_binds_a_value_or_lists_commands() {
        let bound = section();
        taken_by_1_7(SIDEBAR_ITEM_SECTION, &bound);
        taken_by_1_7(
            SIDEBAR_ITEM_SECTION,
            &with(&bound, "/commands", json!(["create"])),
        );
        taken_by_1_7(
            SIDEBAR_ITEM_SECTION,
            &json!({ "title": "Tab", "commands": ["create"] }),
        );
        taken_by_1_7(
            SIDEBAR_ITEM_SECTION,
            &without(&bound, "/manageLink/collectionId"),
        );
        refused_by_1_7(
            SIDEBAR_ITEM_SECTION,
            &without(&bound, "/binding"),
            "a binding or commands",
        );
        for pointer in [
            "/binding/label",
            "/binding/optionsCommand",
            "/binding/valueKey",
            "/binding/saveCommand",
            "/binding/saveArgKey",
            "/quickActions/0/command",
            "/quickActions/0/label",
            "/manageLink/label",
        ] {
            let (_, member) = pointer.rsplit_once('/').unwrap();
            refused_by_1_7(SIDEBAR_ITEM_SECTION, &without(&bound, pointer), member);
        }
        for (pointer, value) in [
            ("/binding", json!(null)),
            ("/binding/label", json!("l".repeat(61))),
            ("/binding/description", json!("d".repeat(201))),
            ("/binding/emptyLabel", json!("e".repeat(61))),
            ("/binding/optionsCommand", json!("other:options")),
            ("/binding/valueKey", json!("a.b")),
            ("/binding/saveArgKey", json!("")),
            ("/binding/fixedArgs", json!({ "a": null })),
            ("/binding/allowEmpty", json!(1)),
            ("/binding/requiresChatOn", json!({ "key": "a", "is": 1 })),
            ("/quickActions", json!({})),
            ("/quickActions/0/label", json!("l".repeat(41))),
            ("/quickActions/0/variant", json!("solid")),
            ("/quickActions/0/requiresSelection", json!("yes")),
            ("/quickActions/0/selectCreated", json!("yes")),
            ("/quickActions/0/bindArgKey", json!("a b")),
            ("/quickActions/0/createdIdKey", json!("")),
            ("/manageLink", json!("items")),
            ("/manageLink/label", json!("l".repeat(61))),
            ("/manageLink/collectionId", json!("Items")),
        ] {
            let (_, member) = pointer.rsplit_once('/').unwrap();
            refused_by_1_7(SIDEBAR_ITEM_SECTION, &with(&bound, pointer, value), member);
        }
        for owner in ["/binding", "/quickActions/0", "/manageLink"] {
            let more = with(&bound, &format!("{owner}/surprise"), json!(1));
            refused_by_1_7(SIDEBAR_ITEM_SECTION, &more, "no member \"surprise\"");
        }
        let many = |count: usize| {
            let action = bound["quickActions"][0].clone();
            with(&bound, "/quickActions", json!(vec![action; count]))
        };
        taken_by_1_7(SIDEBAR_ITEM_SECTION, &many(4));
        refused_by_1_7(SIDEBAR_ITEM_SECTION, &many(5), "quickActions");
    }

    #[test]
    fn an_agreement_before_1_7_leaves_none_of_its_members() {
        let kept = |api, kind, descriptor: &Value| {
            let mut descriptor = descriptor.clone();
            agreed(api, kind, descriptor.as_object_mut().unwrap());
            descriptor
        };
        let number = json!({ "key": "n", "type": "number", "min": 0, "max": 1,
            "control": "slider", "displayFormat": "percent", "unit": "%" });
        let mut page = kept_setting();
        page["fields"].as_array_mut().unwrap().push(number.clone());
        page["fields"][0]["group"] = json!("G");
        page["groupOptions"] = json!({ "G": {} });
        let plain = json!({ "key": "n", "type": "number", "min": 0, "max": 1 });
        let command = json!({ "id": "c", "hidden": true, "inlineResult": false, "fields": [
            { "key": "pick", "type": "select", "optionsCommand": "options", "allowEmpty": true,
              "emptyLabel": "None", "emptyStateText": "Nothing" },
            number,
        ] });
        let section = with(&section(), "/commands", json!(["create"]));
        for (kind, written) in [
            (SETTINGS, &page),
            (COMMAND, &command),
            (SIDEBAR_ITEM_SECTION, &section),
        ] {
            taken_by_1_7(kind, written);
            assert_eq!(&kept(WORKBENCH_SINCE, kind, written), written);
        }
        for api in [ApiVersion(1, 5), V1_6] {
            assert_eq!(
                kept(api, SETTINGS, &page),
                json!({ "fields": [{ "key": "pick", "type": "select", "group": "G" }, plain] })
            );
            assert_eq!(
                kept(api, COMMAND, &command),
                json!({ "id": "c", "fields": [{ "key": "pick", "type": "select" }, plain] })
            );
            assert_eq!(
                kept(api, SIDEBAR_ITEM_SECTION, &section),
                json!({ "id": "tab", "title": "Tab", "detailCommand": "detail",
                    "commands": ["create"] })
            );
        }
    }
}
