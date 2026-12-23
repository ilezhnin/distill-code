use reqwest::{Method, Url};
use serde_json::{json, Map, Value};

use super::Client;

#[derive(Clone, Copy)]
enum Kind {
    Id,
    Ids,
    Text,
    Boolean,
    Date,
    NullableDate,
    Position,
    Integer(i64, i64),
    Choice(&'static [&'static str]),
    WebUrl,
    Number,
}

impl Kind {
    fn schema(self) -> Value {
        match self {
            Self::Id => json!({"type":"string", "pattern":"^[A-Za-z0-9_-]{1,128}$"}),
            Self::Ids => json!({"type":"array", "items":Self::Id.schema(), "maxItems":1000}),
            Self::Text => json!({"type":"string"}),
            Self::Boolean => json!({"type":"boolean"}),
            Self::Date => json!({"type":"string", "format":"date-time"}),
            Self::NullableDate => json!({"type":["string","null"], "format":"date-time"}),
            Self::Position => {
                json!({"anyOf":[{"type":"number"},{"type":"string","enum":["top","bottom"]}]})
            }
            Self::Integer(min, max) => json!({"type":"integer", "minimum":min, "maximum":max}),
            Self::Choice(values) => json!({"type":"string", "enum":values}),
            Self::WebUrl => json!({"type":"string", "format":"uri"}),
            Self::Number => json!({"type":"number"}),
        }
    }

    fn accepts(self, value: &Value) -> bool {
        match self {
            Self::Id => value.as_str().is_some_and(|id| {
                !id.is_empty()
                    && id.len() <= 128
                    && id
                        .bytes()
                        .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
            }),
            Self::Ids => value.as_array().is_some_and(|items| {
                items.len() <= 1000 && items.iter().all(|item| Self::Id.accepts(item))
            }),
            Self::Text => value.is_string(),
            Self::Boolean => value.is_boolean(),
            Self::Date => value.as_str().is_some_and(|date| !date.is_empty()),
            Self::NullableDate => value.is_null() || Self::Date.accepts(value),
            Self::Position => value.is_number() || matches!(value.as_str(), Some("top" | "bottom")),
            Self::Integer(min, max) => value
                .as_i64()
                .is_some_and(|number| (min..=max).contains(&number)),
            Self::Choice(values) => value
                .as_str()
                .is_some_and(|choice| values.contains(&choice)),
            Self::WebUrl => value
                .as_str()
                .and_then(|raw| Url::parse(raw).ok())
                .is_some_and(|url| {
                    matches!(url.scheme(), "http" | "https")
                        && url.has_host()
                        && url.username().is_empty()
                        && url.password().is_none()
                }),
            Self::Number => value.is_number(),
        }
    }
}

use Kind::{Boolean, Choice, Date, Id, Ids, Integer, NullableDate, Number, Position, Text, WebUrl};

#[derive(Clone, Copy)]
struct Field {
    name: &'static str,
    wire: &'static str,
    kind: Kind,
    required: bool,
    description: &'static str,
}

impl Field {
    const fn wire(self, wire: &'static str) -> Self {
        Self { wire, ..self }
    }
}

const fn required(name: &'static str, kind: Kind, description: &'static str) -> Field {
    Field {
        name,
        wire: name,
        kind,
        required: true,
        description,
    }
}

const fn optional(name: &'static str, kind: Kind, description: &'static str) -> Field {
    Field {
        required: false,
        ..required(name, kind, description)
    }
}

const BOARD: Field = required("boardId", Id, "Board ID or short link");
const LIST: Field = required("listId", Id, "List ID");
const CARD: Field = required("cardId", Id, "Card ID or short link");
const MEMBER: Field = required("memberId", Id, "Trello member ID");
const LABEL: Field = required("labelId", Id, "Label ID");
const CHECKLIST: Field = required("checklistId", Id, "Checklist ID");
const ITEM: Field = required("itemId", Id, "Checklist item ID");
const ACTION: Field = required("actionId", Id, "Action ID");
const COMMENT: Field = required("commentId", Id, "Comment action ID");
const ATTACHMENT: Field = required("attachmentId", Id, "Attachment ID");
const CUSTOM_FIELD: Field = required("customFieldId", Id, "Custom field definition ID");
const NAME: Field = required("name", Text, "Name");
const NEW_NAME: Field = optional("name", Text, "New name");
const DESC: Field = optional("desc", Text, "Description in Trello Markdown");
const POS: Field = optional("pos", Position, "Position as top, bottom, or a number");
const CLOSED: Field = optional(
    "closed",
    Boolean,
    "True to archive or close, false to reopen",
);
const ROLE: Field = required(
    "type",
    Choice(&["admin", "normal", "observer"]),
    "Board member role",
);
const COMMENT_TEXT: Field = required("text", Text, "Comment text in Trello Markdown");
const DUE: Field = optional(
    "due",
    NullableDate,
    "Due date in ISO 8601 format, or null to clear",
);
const BEFORE: Field = optional(
    "before",
    Text,
    "Return older actions before an action ID or ISO 8601 date",
);
const ACTION_LIMIT: Field = optional(
    "limit",
    Integer(1, 1000),
    "Maximum actions to return, default 50",
);
const CARD_FILTER: Field = optional(
    "filter",
    Choice(&["all", "closed", "complete", "incomplete", "open", "visible"]),
    "Card status filter",
);

struct Tool {
    name: &'static str,
    description: &'static str,
    method: Method,
    path: &'static str,
    fields: &'static [Field],
    query_defaults: &'static [(&'static str, &'static str)],
    json_payload: bool,
    body_defaults: &'static [(&'static str, &'static str)],
    require_update: bool,
}

macro_rules! tool {
    ($name:ident, $method:ident, $path:literal, [$($field:expr),* $(,)?], $description:literal) => {
        Tool {
            name: concat!("trello_", stringify!($name)),
            description: $description,
            method: Method::$method,
            path: $path,
            fields: &[$($field),*],
            query_defaults: &[],
            json_payload: false,
            body_defaults: &[],
            require_update: false,
        }
    };
}

impl Tool {
    const fn query_defaults(mut self, defaults: &'static [(&'static str, &'static str)]) -> Self {
        self.query_defaults = defaults;
        self
    }

    const fn body(mut self, defaults: &'static [(&'static str, &'static str)]) -> Self {
        self.json_payload = true;
        self.body_defaults = defaults;
        self
    }

    const fn update(mut self) -> Self {
        self.require_update = true;
        self
    }

    fn definition(&self) -> Value {
        let mut properties = Map::new();
        let mut required = Vec::new();
        for field in self.fields {
            let mut schema = field.kind.schema();
            schema["description"] = json!(field.description);
            properties.insert(field.name.into(), schema);
            if field.required {
                required.push(field.name);
            }
        }
        let read_only = self.method == Method::GET;
        json!({
            "name": self.name,
            "description": self.description,
            "inputSchema": {
                "type": "object",
                "properties": properties,
                "required": required,
                "additionalProperties": false
            },
            "annotations": {
                "readOnlyHint": read_only,
                "destructiveHint": self.method == Method::DELETE || self.method == Method::PUT,
                "idempotentHint": read_only,
                "openWorldHint": true
            }
        })
    }

    fn request<'a>(&self, args: &'a Map<String, Value>) -> Result<Request<'a>, String> {
        if args
            .keys()
            .any(|key| !self.fields.iter().any(|field| field.name == key))
        {
            return Err("Unexpected Trello tool argument.".into());
        }
        let mut query: Vec<_> = self
            .query_defaults
            .iter()
            .map(|&(key, value)| (key.into(), value.into()))
            .collect();
        let mut body: Map<_, _> = self
            .body_defaults
            .iter()
            .map(|&(key, value)| (key.into(), json!(value)))
            .collect();
        let path_parameters = self
            .path
            .split('/')
            .filter_map(|part| part.strip_prefix(':'))
            .collect::<Vec<_>>();
        let mut updates = 0;
        for field in self.fields {
            let Some(value) = args.get(field.name) else {
                if field.required {
                    return Err(format!("Missing Trello tool argument '{}'.", field.name));
                }
                continue;
            };
            if !field.kind.accepts(value) {
                return Err(format!("Invalid Trello tool argument '{}'.", field.name));
            }
            if path_parameters.contains(&field.name) {
                continue;
            }
            updates += 1;
            if self.json_payload {
                put_body_value(&mut body, field.wire, value);
            } else {
                query.retain(|(key, _): &(String, String)| key != field.wire);
                query.push((field.wire.into(), query_value(value)));
            }
        }
        if updates == 0 && self.require_update {
            return Err("Provide at least one field to update.".into());
        }
        if self.name == "trello_set_custom_field_value" && updates != 1 {
            return Err("Provide one value matching the custom field type.".into());
        }
        let path = self
            .path
            .split('/')
            .map(|part| {
                if let Some(key) = part.strip_prefix(':') {
                    args.get(key)
                        .and_then(Value::as_str)
                        .ok_or_else(|| format!("Missing Trello tool argument '{key}'."))
                } else {
                    Ok(part)
                }
            })
            .collect::<Result<Vec<_>, _>>()?;
        Ok(Request {
            path,
            query,
            body: self.json_payload.then_some(Value::Object(body)),
        })
    }
}

struct Request<'a> {
    path: Vec<&'a str>,
    query: Vec<(String, String)>,
    body: Option<Value>,
}

fn query_value(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Array(values) => values.iter().map(query_value).collect::<Vec<_>>().join(","),
        _ => value.to_string(),
    }
}

fn put_body_value(body: &mut Map<String, Value>, key: &str, value: &Value) {
    if let Some((parent, child)) = key.split_once('.') {
        let nested = body.entry(parent).or_insert_with(|| json!({}));
        nested[child] = json!(query_value(value));
    } else {
        body.insert(key.into(), value.clone());
    }
}

// Each command lists its exact route and accepted arguments. Provider-supplied
// arguments never select a hostname, request method, header, or arbitrary field.
static TOOLS: &[Tool] = &[
    tool!(list_boards, GET, "members/me/boards", [
        optional("filter", Choice(&["all","closed","members","open","organization","public","starred"]), "Board filter, defaults to all")
    ], "List boards accessible to the connected Trello member.")
        .query_defaults(&[("filter","all")]),
    tool!(get_board, GET, "boards/:boardId", [BOARD], "Get a Trello board, including its settings and archive status."),
    tool!(create_board, POST, "boards/", [
        NAME, DESC,
        optional("idOrganization", Id, "Workspace ID"),
        optional("defaultLists", Boolean, "Create Trello's default lists"),
        optional("defaultLabels", Boolean, "Create Trello's default labels"),
        optional("permissionLevel", Choice(&["private","org","public"]), "Board visibility").wire("prefs_permissionLevel")
    ], "Create a Trello board."),
    tool!(update_board, PUT, "boards/:boardId", [
        BOARD, NEW_NAME, DESC, CLOSED,
        optional("idOrganization", Id, "Move the board to this Workspace ID"),
        optional("permissionLevel", Choice(&["private","org","public"]), "Board visibility").wire("prefs/permissionLevel")
    ], "Update, close (archive), or reopen a board.").update(),

    tool!(list_lists, GET, "boards/:boardId/lists", [
        BOARD,
        optional("filter", Choice(&["all","closed","open"]), "Filter lists by status, defaults to all")
    ], "List a board's lists, including archived lists by default.").query_defaults(&[("filter","all")]),
    tool!(get_list, GET, "lists/:listId", [LIST], "Get a Trello list."),
    tool!(create_list, POST, "lists", [
        BOARD.wire("idBoard"), NAME, POS,
        optional("idListSource", Id, "Existing list to copy")
    ], "Create a list on a board."),
    tool!(update_list, PUT, "lists/:listId", [
        LIST, NEW_NAME, POS, CLOSED,
        optional("idBoard", Id, "Move the list to this board ID")
    ], "Rename, move, reorder, archive, or reopen a list.").update(),

    tool!(list_labels, GET, "boards/:boardId/labels", [BOARD,
        optional("limit", Integer(1, 1000), "Maximum labels to return, default 1000")
    ], "List available labels on a board.").query_defaults(&[("limit","1000")]),
    tool!(get_label, GET, "labels/:labelId", [LABEL], "Get a Trello label."),
    tool!(create_label, POST, "labels", [
        BOARD.wire("idBoard"), NAME, required("color", Text, "Trello color name or null as text for no color")
    ], "Create a board label."),
    tool!(update_label, PUT, "labels/:labelId", [
        LABEL, NEW_NAME, optional("color", Text, "New Trello color name or null as text for no color")
    ], "Update a label's name or color.").update(),
    tool!(delete_label, DELETE, "labels/:labelId", [LABEL],
        "Permanently delete a board label and remove it from cards. Trello labels have no archive state."),

    tool!(list_board_members, GET, "boards/:boardId/members", [BOARD], "List a board's Trello members."),
    tool!(list_board_memberships, GET, "boards/:boardId/memberships", [BOARD],
        "List board memberships and roles. Includes each member's ID.")
        .query_defaults(&[("filter","all")]),
    tool!(get_member, GET, "members/:memberId", [
        required("memberId", Id, "Member ID, username, or me for the connected account")
    ], "Get a member's Trello profile.")
        .query_defaults(&[("fields","id,username,fullName,initials,bio,url,avatarUrl")]),
    tool!(invite_board_member, PUT, "boards/:boardId/members", [
        BOARD, required("email", Text, "Invitee's email address"), ROLE
    ], "Invite someone to a board by email."),
    tool!(add_board_member, PUT, "boards/:boardId/members/:memberId", [
        BOARD, MEMBER, ROLE,
        optional("allowBillableGuest", Boolean, "Allow a membership that may increase the board's bill")
    ], "Add an existing Trello member to a board.").query_defaults(&[("allowBillableGuest","false")]),
    tool!(update_board_membership, PUT, "boards/:boardId/memberships/:membershipId", [
        BOARD, required("membershipId", Id, "Membership ID from trello_list_board_memberships"), ROLE
    ], "Change an existing board member's role."),
    tool!(remove_board_member, DELETE, "boards/:boardId/members/:memberId", [BOARD, MEMBER],
        "Remove a member's access to a board."),

    tool!(list_custom_fields, GET, "boards/:boardId/customFields", [BOARD],
        "List custom field definitions and dropdown options on a board."),
    tool!(get_custom_field, GET, "customFields/:customFieldId", [CUSTOM_FIELD],
        "Get a custom field definition, including dropdown options."),
    tool!(create_custom_field, POST, "customFields", [
        BOARD.wire("idModel"), NAME, POS,
        required("type", Choice(&["checkbox","date","list","number","text"]), "Custom field type"),
        optional("displayOnCardFront", Boolean, "Show values on card fronts").wire("display_cardFront")
    ], "Create a custom field definition for a board. Add dropdown choices to a list field after creating it.")
        .body(&[("modelType","board"),("pos","bottom")]),
    tool!(update_custom_field, PUT, "customFields/:customFieldId", [
        CUSTOM_FIELD, NEW_NAME, POS,
        optional("displayOnCardFront", Boolean, "Show values on card fronts").wire("display/cardFront")
    ], "Update a custom field definition.").body(&[]).update(),
    tool!(delete_custom_field, DELETE, "customFields/:customFieldId", [CUSTOM_FIELD],
        "Permanently delete a custom field definition and its values on all cards. Trello custom fields have no archive state."),
    tool!(add_custom_field_option, POST, "customFields/:customFieldId/options", [
        CUSTOM_FIELD, required("text", Text, "Dropdown option text").wire("value.text"),
        optional("color", Text, "Trello option color"), POS
    ], "Add a dropdown option to a list custom field.").body(&[]),
    tool!(delete_custom_field_option, DELETE, "customFields/:customFieldId/options/:optionId", [
        CUSTOM_FIELD, required("optionId", Id, "Dropdown option ID")
    ], "Permanently remove a custom field dropdown option."),
    tool!(list_custom_field_values, GET, "cards/:cardId/customFieldItems", [CARD],
        "List custom field values on a card."),
    tool!(set_custom_field_value, PUT, "cards/:cardId/customField/:customFieldId/item", [
        CARD, CUSTOM_FIELD,
        optional("optionId", Id, "Dropdown option ID for a list field").wire("idValue"),
        optional("text", Text, "Value for a text field").wire("value.text"),
        optional("number", Number, "Value for a number field").wire("value.number"),
        optional("checked", Boolean, "Value for a checkbox field").wire("value.checked"),
        optional("date", Date, "Value for a date field, in ISO 8601 format").wire("value.date")
    ], "Set a custom field value on a card. Supply exactly one of optionId, text, number, checked, or date.").body(&[]),
    tool!(clear_custom_field_value, PUT, "cards/:cardId/customField/:customFieldId/item", [CARD, CUSTOM_FIELD],
        "Clear a custom field value on one card.")
        .body(&[("idValue",""),("value","")]),

    tool!(search_cards, GET, "search", [
        required("query", Text, "Trello search query, including search operators"),
        optional("boardIds", Ids, "Restrict search to these board IDs").wire("idBoards"),
        optional("limit", Integer(1, 1000), "Number of cards per page, defaults to 50").wire("cards_limit"),
        optional("page", Integer(0, 100), "Zero-based page number").wire("cards_page"),
        optional("partial", Boolean, "Include partial word matches")
    ], "Search Trello cards by text, board, status, or other Trello search operators.")
        .query_defaults(&[("modelTypes","cards"),("cards_limit","50")]),
    tool!(list_board_cards, GET, "boards/:boardId/cards", [BOARD, CARD_FILTER], "List cards on a board."),
    tool!(list_list_cards, GET, "lists/:listId/cards", [LIST, CARD_FILTER], "List cards in a Trello list."),
    tool!(get_card, GET, "cards/:cardId", [
        CARD, optional("commentLimit", Integer(1, 1000), "Maximum recent comments to include, default 100").wire("actions_limit")
    ], "Get a full Trello card with description, labels, members, due date and completion, checklists, recent comments, attachments, and custom field values.")
        .query_defaults(&[
            ("fields","all"),("members","true"),("checklists","all"),("checkItemStates","true"),
            ("actions","commentCard"),("actions_limit","100"),("attachments","true"),("customFieldItems","true")
        ]),
    tool!(create_card, POST, "cards", [
        required("idList", Id, "Destination list ID"), NAME, DESC, DUE, POS,
        optional("dueComplete", Boolean, "Mark the due date complete"),
        optional("idMembers", Ids, "Member IDs to assign at creation"),
        optional("idLabels", Ids, "Label IDs to attach at creation")
    ], "Create a Trello card with optional assignees, labels, due date, and position.").body(&[]),
    tool!(update_card, PUT, "cards/:cardId", [
        CARD, NEW_NAME, DESC, DUE, POS, CLOSED,
        optional("idList", Id, "Destination list ID"),
        optional("idBoard", Id, "Destination board ID for a cross-board move"),
        optional("dueComplete", Boolean, "True to mark the due date complete, false to mark it incomplete")
    ], "Edit a card, move it between lists or boards, mark its due date complete or incomplete, or archive or reopen it.")
        .body(&[]).update(),
    tool!(add_card_member, POST, "cards/:cardId/idMembers", [CARD, MEMBER.wire("value")],
        "Assign a member to a card without replacing other assignees."),
    tool!(remove_card_member, DELETE, "cards/:cardId/idMembers/:memberId", [CARD, MEMBER],
        "Unassign one member from a card."),
    tool!(add_card_label, POST, "cards/:cardId/idLabels", [CARD, LABEL.wire("value")],
        "Apply a board label to a card."),
    tool!(remove_card_label, DELETE, "cards/:cardId/idLabels/:labelId", [CARD, LABEL],
        "Remove a label from a card."),

    tool!(list_checklists, GET, "cards/:cardId/checklists", [CARD], "List a card's checklists and items."),
    tool!(get_checklist, GET, "checklists/:checklistId", [CHECKLIST], "Get a checklist and its items."),
    tool!(create_checklist, POST, "checklists", [
        CARD.wire("idCard"), NAME, POS,
        optional("idChecklistSource", Id, "Existing checklist ID to copy")
    ], "Create a checklist on a card."),
    tool!(update_checklist, PUT, "checklists/:checklistId", [CHECKLIST, NEW_NAME, POS],
        "Rename or reorder a checklist.").update(),
    tool!(delete_checklist, DELETE, "checklists/:checklistId", [CHECKLIST],
        "Permanently delete a checklist and its items."),
    tool!(add_checklist_item, POST, "checklists/:checklistId/checkItems", [
        CHECKLIST, NAME, POS, DUE,
        optional("checked", Boolean, "Whether the new item is complete"),
        optional("idMember", Id, "Member ID to assign where advanced checklists are available")
    ], "Add a checklist item."),
    tool!(update_checklist_item, PUT, "cards/:cardId/checkItem/:itemId", [
        CARD, ITEM, NEW_NAME, POS, DUE,
        optional("state", Choice(&["complete","incomplete"]), "Check or uncheck the item"),
        optional("idChecklist", Id, "Move the item to this checklist ID"),
        optional("idMember", Id, "Assign this member where advanced checklists are available")
    ], "Edit a checklist item, including checking it complete or unchecking it.").update(),
    tool!(delete_checklist_item, DELETE, "checklists/:checklistId/checkItems/:itemId", [CHECKLIST, ITEM],
        "Permanently delete one item from a checklist."),

    tool!(list_comments, GET, "cards/:cardId/actions", [CARD, ACTION_LIMIT, BEFORE],
        "List a card's comments, newest first. Pass the last action ID as before to page back.")
        .query_defaults(&[("filter","commentCard")]),
    tool!(list_card_actions, GET, "cards/:cardId/actions", [
        CARD, ACTION_LIMIT, BEFORE,
        optional("filter", Text, "Comma-separated Trello action types, defaults to all")
    ], "List the activity history for a card.").query_defaults(&[("filter","all")]),
    tool!(list_board_actions, GET, "boards/:boardId/actions", [
        BOARD, ACTION_LIMIT, BEFORE,
        optional("filter", Text, "Comma-separated Trello action types, defaults to all")
    ], "List the activity history for a board.").query_defaults(&[("filter","all")]),
    tool!(get_action, GET, "actions/:actionId", [ACTION], "Get a Trello action, such as a comment."),
    tool!(add_comment, POST, "cards/:cardId/actions/comments", [CARD, COMMENT_TEXT],
        "Post a comment on a card.").body(&[]),
    tool!(edit_comment, PUT, "cards/:cardId/actions/:commentId/comments", [CARD, COMMENT, COMMENT_TEXT],
        "Edit a comment on a card.").body(&[]),
    tool!(delete_comment, DELETE, "cards/:cardId/actions/:commentId/comments", [CARD, COMMENT],
        "Permanently delete a comment on a card."),

    tool!(list_attachments, GET, "cards/:cardId/attachments", [CARD],
        "List attachment metadata for a card. Use the attachment download tool to save uploaded files locally."),
    tool!(get_attachment, GET, "cards/:cardId/attachments/:attachmentId", [CARD, ATTACHMENT],
        "Get attachment metadata, including its filename, media type, and whether Trello hosts the file."),
    tool!(attach_url, POST, "cards/:cardId/attachments", [
        CARD, optional("name", Text, "Display name"),
        required("url", WebUrl, "HTTP or HTTPS link without embedded credentials"),
        optional("setCover", Boolean, "Use the attachment as the card cover when Trello supports it")
    ], "Attach a link to a Trello card."),
    tool!(delete_attachment, DELETE, "cards/:cardId/attachments/:attachmentId", [CARD, ATTACHMENT],
        "Permanently remove an attachment from a card."),
];

pub(super) fn definitions() -> Vec<Value> {
    TOOLS.iter().map(Tool::definition).collect()
}

pub(super) async fn call(
    client: &Client,
    name: &str,
    args: Map<String, Value>,
) -> Result<Value, String> {
    let tool = TOOLS
        .iter()
        .find(|tool| tool.name == name)
        .ok_or("Unknown Trello tool.")?;
    let request = tool.request(&args)?;
    client
        .json(
            tool.method.clone(),
            &request.path,
            &request.query,
            request.body,
        )
        .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request<'a>(name: &str, args: &'a Value) -> Result<Request<'a>, String> {
        TOOLS
            .iter()
            .find(|tool| tool.name == name)
            .unwrap()
            .request(args.as_object().unwrap())
    }

    #[test]
    fn tool_definitions_have_unique_names_and_require_path_fields() {
        let mut names = std::collections::HashSet::new();
        for tool in TOOLS {
            assert!(names.insert(tool.name));
            let schema = tool.definition();
            for segment in tool
                .path
                .split('/')
                .filter_map(|segment| segment.strip_prefix(':'))
            {
                assert!(schema["inputSchema"]["required"]
                    .as_array()
                    .unwrap()
                    .contains(&json!(segment)));
                assert!(matches!(
                    tool.fields
                        .iter()
                        .find(|field| field.name == segment)
                        .unwrap()
                        .kind,
                    Id
                ));
            }
        }
    }

    #[test]
    fn creation_includes_members_labels_due_and_position_in_one_post() {
        let args = json!({
            "idList":"list123", "name":"Review replay", "desc":"Check the finish",
            "idMembers":["member1","member2"], "idLabels":["label1"],
            "due":"2026-12-25T00:00:00.000Z", "dueComplete":false, "pos":"top"
        });
        let request = request("trello_create_card", &args).unwrap();
        assert_eq!(request.path, ["cards"]);
        assert_eq!(request.body, Some(args));
    }

    #[test]
    fn card_mutations_target_only_the_specified_resource() {
        let args = json!({"cardId":"abc", "memberId":"member1"});
        let assignment = request("trello_add_card_member", &args).unwrap();
        assert_eq!(assignment.path, ["cards", "abc", "idMembers"]);
        assert_eq!(assignment.query, [("value".into(), "member1".into())]);
        let args = json!({"checklistId":"check123","itemId":"item123"});
        assert_eq!(
            request("trello_delete_checklist_item", &args).unwrap().path,
            ["checklists", "check123", "checkItems", "item123"]
        );
        let args = json!({"cardId":"abc", "idList":"otherList", "due":null, "dueComplete":true, "closed":false});
        assert_eq!(
            request("trello_update_card", &args).unwrap().body,
            Some(json!({"idList":"otherList", "due":null, "dueComplete":true, "closed":false}))
        );
    }

    #[test]
    fn full_card_requests_nested_data_and_overrides_comment_limit() {
        let args = json!({"cardId":"abc","commentLimit":250});
        let request = request("trello_get_card", &args).unwrap();
        let query = request
            .query
            .into_iter()
            .collect::<std::collections::HashMap<_, _>>();
        assert_eq!(query["checklists"], "all");
        assert_eq!(query["attachments"], "true");
        assert_eq!(query["customFieldItems"], "true");
        assert_eq!(query["actions"], "commentCard");
        assert_eq!(query["actions_limit"], "250");
    }

    #[test]
    fn rejects_unknown_arguments_and_unsafe_paths_or_urls() {
        for value in [
            json!({"cardId":".."}),
            json!({"cardId":"a%2fb"}),
            json!({"cardId":"abc","key":"unexpected"}),
        ] {
            assert!(request("trello_get_card", &value).is_err());
        }
        assert!(request("trello_update_card", &json!({"cardId":"abc"})).is_err());
        for url in [
            "file:///tmp/example",
            "https://alice:example@example.com/resource",
        ] {
            assert!(request("trello_attach_url", &json!({"cardId":"abc","url":url})).is_err());
        }
    }

    #[test]
    fn custom_fields_use_the_api_value_envelope() {
        let args = json!({"cardId":"abc","customFieldId":"xyz","checked":true});
        assert_eq!(
            request("trello_set_custom_field_value", &args)
                .unwrap()
                .body,
            Some(json!({"value":{"checked":"true"}}))
        );
        let args = json!({"cardId":"abc","customFieldId":"xyz","text":"abc","optionId":"option1"});
        assert!(request("trello_set_custom_field_value", &args).is_err());
    }
}
