//! The wire to a plugin's backend: JSON-RPC 2.0, one message per line. What a
//! message is allowed to do is decided elsewhere.
//!
//! The types here and in the broker that hold what a backend sent have `Debug`
//! in tests only, so that none of it can be printed into a log by accident.

use serde::{Deserialize, Deserializer};
use serde_json::{Map, Value};

use super::types::Object;

/// An id is kept for as long as its request is open and sent back with the
/// answer, so its length is bounded apart from the line's.
const MAX_ID_BYTES: usize = 64;

/// Cuts the bytes a pipe delivers into lines, however the reads fall. It never
/// holds more than one line of `limit` bytes; a longer one breaks the pipe for
/// good, because nothing after it can be trusted to start where it seems to.
pub struct Lines {
    partial: Vec<u8>,
    limit: usize,
    broken: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub struct LineTooLong;

impl Lines {
    pub fn new(limit: usize) -> Self {
        Self {
            partial: Vec::new(),
            limit,
            broken: false,
        }
    }

    /// Takes the next whole line off the front of `bytes`, without its
    /// newline. `None` when `bytes` is used up and the line is still open: it
    /// goes on with the next read, and is never returned if there is none.
    pub fn take_line(&mut self, bytes: &mut &[u8]) -> Result<Option<Vec<u8>>, LineTooLong> {
        let end = bytes.iter().position(|byte| *byte == b'\n');
        let length = end.unwrap_or(bytes.len());
        if self.broken || length > self.limit - self.partial.len() {
            self.broken = true;
            self.partial = Vec::new();
            return Err(LineTooLong);
        }
        self.partial.extend_from_slice(&bytes[..length]);
        *bytes = &bytes[end.map_or(length, |end| end + 1)..];
        Ok(end.map(|_| std::mem::take(&mut self.partial)))
    }
}

/// The id of a request, as the side that sent it chose it.
#[derive(Clone, PartialEq, Eq, Hash, Deserialize)]
#[cfg_attr(test, derive(Debug))]
#[serde(try_from = "Value")]
pub enum Id {
    Number(u64),
    Text(String),
}

impl TryFrom<Value> for Id {
    type Error = &'static str;

    fn try_from(value: Value) -> Result<Self, Self::Error> {
        match value {
            Value::Number(number) => number.as_u64().map(Self::Number),
            Value::String(text) if text.len() <= MAX_ID_BYTES => Some(Self::Text(text)),
            _ => None,
        }
        .ok_or("an id is a whole number or a short string")
    }
}

impl From<Id> for Value {
    fn from(id: Id) -> Self {
        match id {
            Id::Number(number) => number.into(),
            Id::Text(text) => text.into(),
        }
    }
}

/// One message, checked for shape only.
#[cfg_attr(test, derive(Debug, PartialEq))]
pub enum Message {
    Request {
        id: Id,
        method: String,
        params: Map<String, Value>,
    },
    Notification {
        method: String,
        params: Map<String, Value>,
    },
    Response {
        id: Id,
        result: Result<Value, Value>,
    },
}

/// Every member a message may have. An unknown or repeated one makes the
/// message unreadable, so nothing is served on a guess.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    jsonrpc: String,
    #[serde(default, deserialize_with = "present")]
    id: Option<Id>,
    #[serde(default, deserialize_with = "present")]
    method: Option<String>,
    #[serde(default, deserialize_with = "present")]
    params: Option<Map<String, Value>>,
    #[serde(default, deserialize_with = "present")]
    result: Option<Box<serde_json::value::RawValue>>,
    #[serde(default, deserialize_with = "present")]
    error: Option<Value>,
}

/// Keeps a member that is `null` apart from one that is missing: a `null`
/// result is an answer, a `null` id is a mistake.
fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(
    deserializer: D,
) -> Result<Option<T>, D::Error> {
    T::deserialize(deserializer).map(Some)
}

/// Reads one line. `None` says only that it is no message: the reason would
/// quote the line, and what a backend prints must not reach a log.
#[cfg(test)]
fn decode(line: &[u8]) -> Option<Message> {
    decode_for(line, |_| false)
}

pub fn decode_for(line: &[u8], resolving: impl FnOnce(&Id) -> bool) -> Option<Message> {
    let Object(envelope) = serde_json::from_slice::<Object<Envelope>>(line).ok()?;
    if envelope.jsonrpc != "2.0" {
        return None;
    }
    let Envelope {
        id,
        method,
        params,
        result,
        error,
        ..
    } = envelope;
    match (method, id, params, result, error) {
        (Some(method), Some(id), params, None, None) => Some(Message::Request {
            id,
            method,
            params: params.unwrap_or_default(),
        }),
        (Some(method), None, params, None, None) => Some(Message::Notification {
            method,
            params: params.unwrap_or_default(),
        }),
        (None, Some(id), None, Some(result), None) => {
            // Correlate first. Only this method has a limit on the original
            // bytes of the result and rejects duplicate nested members.
            let raw = result.get();
            let result = if resolving(&id) && (raw.len() > 2048 || !unique_members(raw.as_bytes()))
            {
                Err(serde_json::json!({"code":-32602,"message":"Invalid decoration result"}))
            } else {
                Ok(serde_json::from_str(raw).ok()?)
            };
            Some(Message::Response { id, result })
        }
        (None, Some(id), None, None, Some(error)) if is_error(&error) => Some(Message::Response {
            id,
            result: Err(error),
        }),
        _ => None,
    }
}

/// Check decoded member names before a JSON map can overwrite one. Use
/// serde_json's normal recursion limit, Unicode and numeric checks.
pub(super) fn unique_members(bytes: &[u8]) -> bool {
    use serde::de::{Error, MapAccess, SeqAccess, Visitor};
    struct Check;
    impl<'de> Deserialize<'de> for Check {
        fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
            d.deserialize_any(Self)
        }
    }
    impl<'de> Visitor<'de> for Check {
        type Value = Self;
        fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str("unique JSON members")
        }
        fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self, A::Error> {
            let mut names = std::collections::BTreeSet::new();
            while let Some(key) = map.next_key::<String>()? {
                // serde_json reserves these names for its internal numeric
                // and raw representations. They are not protocol members.
                if key.starts_with("$serde_json::private::") || !names.insert(key) {
                    return Err(A::Error::custom("duplicate member"));
                }
                map.next_value::<Check>()?;
            }
            Ok(self)
        }
        fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self, A::Error> {
            while seq.next_element::<Check>()?.is_some() {}
            Ok(self)
        }
        fn visit_unit<E>(self) -> Result<Self, E> {
            Ok(self)
        }
        fn visit_bool<E>(self, _: bool) -> Result<Self, E> {
            Ok(self)
        }
        fn visit_i64<E>(self, _: i64) -> Result<Self, E> {
            Ok(self)
        }
        fn visit_u64<E>(self, _: u64) -> Result<Self, E> {
            Ok(self)
        }
        fn visit_f64<E>(self, _: f64) -> Result<Self, E> {
            Ok(self)
        }
        fn visit_str<E>(self, _: &str) -> Result<Self, E> {
            Ok(self)
        }
    }
    serde_json::from_slice::<Check>(bytes).is_ok()
}

fn is_error(error: &Value) -> bool {
    error.get("code").is_some_and(Value::is_i64)
        && error.get("message").is_some_and(Value::is_string)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn decoration_results_count_raw_utf8_and_compare_decoded_member_names() {
        let accepted = |result: &str, strict: bool| {
            let line = format!(r#"{{"jsonrpc":"2.0","result":{result},"id":35}}"#);
            matches!(
                decode_for(line.as_bytes(), |id| strict && id == &Id::Number(35)),
                Some(Message::Response { result: Ok(_), .. })
            )
        };
        let duplicate = r#"{"key":{"revision":"31","rev\u0069sion":"31"}}"#;
        assert!(!accepted(duplicate, true));
        assert!(accepted(duplicate, false));
        let exact = format!(r#"{{"x":{}"a"}}"#, " ".repeat(2039));
        assert_eq!(exact.len(), 2048);
        assert!(accepted(&exact, true));
        assert!(!accepted(&exact.replace("a", "aa"), true));
        assert!(accepted(&exact.replace("a", "aa"), false));
        assert!(!unique_members(br#"[{"x":[{"a":null,"a":null}]}]"#));
        assert!(unique_members(br#"[{"a":null},{"a":false}]"#));
    }

    /// Everything `reads` deliver, line by line.
    fn cut(limit: usize, reads: &[&[u8]]) -> Result<Vec<Vec<u8>>, LineTooLong> {
        let mut lines = Lines::new(limit);
        let mut whole = Vec::new();
        for read in reads {
            let mut rest = *read;
            while let Some(line) = lines.take_line(&mut rest)? {
                whole.push(line);
            }
            assert!(rest.is_empty());
        }
        Ok(whole)
    }

    #[test]
    fn lines_do_not_depend_on_where_the_reads_fall() {
        let bytes = "{\"a\":\"строка\"}\r\n\n{\"b\":2}\nunfinished".as_bytes();
        let expected = vec![
            "{\"a\":\"строка\"}\r".as_bytes().to_vec(),
            Vec::new(),
            b"{\"b\":2}".to_vec(),
        ];
        for first in 0..=bytes.len() {
            for second in first..=bytes.len() {
                let reads = [&bytes[..first], &bytes[first..second], &bytes[second..]];
                assert_eq!(
                    cut(64, &reads).unwrap(),
                    expected,
                    "cut at {first}, {second}"
                );
            }
        }
        let single: Vec<&[u8]> = bytes.chunks(1).collect();
        assert_eq!(cut(64, &single).unwrap(), expected);
    }

    #[test]
    fn a_line_over_the_limit_breaks_the_pipe_before_it_is_stored() {
        assert_eq!(cut(4, &[b"1234\n"]).unwrap(), [b"1234".to_vec()]);
        assert_eq!(cut(4, &[b"12", b"34", b"\n"]).unwrap(), [b"1234".to_vec()]);
        for reads in [
            [b"12345\n".as_slice(), b""],
            [b"12345", b"\n"],
            [b"1234", b"5\n"],
            [b"1", b"2345"],
        ] {
            assert_eq!(cut(4, &reads), Err(LineTooLong), "{reads:?}");
        }

        // The line before it was whole and still counts.
        let mut lines = Lines::new(4);
        let mut rest = b"ok\n123".as_slice();
        assert_eq!(lines.take_line(&mut rest), Ok(Some(b"ok".to_vec())));
        assert_eq!(lines.take_line(&mut rest), Ok(None));
        assert_eq!(lines.take_line(&mut b"45\n".as_slice()), Err(LineTooLong));
        assert_eq!(lines.partial.capacity(), 0);
        // What follows is not read, however good it looks.
        assert_eq!(lines.take_line(&mut b"ok\n".as_slice()), Err(LineTooLong));
    }

    #[test]
    fn each_kind_of_message_is_read() {
        let read = |text: &str| decode(text.as_bytes()).unwrap();
        let params = |value: Value| value.as_object().unwrap().clone();
        assert_eq!(
            read(r#"{"jsonrpc":"2.0","id":7,"method":"ui.setState","params":{"on":true}}"#),
            Message::Request {
                id: Id::Number(7),
                method: "ui.setState".into(),
                params: params(json!({ "on": true })),
            }
        );
        let longest_id = "i".repeat(MAX_ID_BYTES);
        assert_eq!(
            read(&format!(
                "{{\"jsonrpc\":\"2.0\",\"id\":\"{longest_id}\",\"method\":\"ping\"}}\r"
            )),
            Message::Request {
                id: Id::Text(longest_id),
                method: "ping".into(),
                params: Map::new(),
            }
        );
        assert_eq!(
            read(r#"{"jsonrpc":"2.0","method":"$/cancel","params":{"id":7}}"#),
            Message::Notification {
                method: "$/cancel".into(),
                params: params(json!({ "id": 7 })),
            }
        );
        // `null` is an answer like any other.
        assert_eq!(
            read(r#"{"jsonrpc":"2.0","id":7,"result":null}"#),
            Message::Response {
                id: Id::Number(7),
                result: Ok(Value::Null),
            }
        );
        let error = json!({ "code": -1, "message": "no", "data": [1] });
        assert_eq!(
            read(&json!({ "jsonrpc": "2.0", "id": 7, "error": error }).to_string()),
            Message::Response {
                id: Id::Number(7),
                result: Err(error),
            }
        );
    }

    #[test]
    fn a_line_that_is_not_exactly_one_message_is_not_read() {
        let deep = format!(
            r#"{{"jsonrpc":"2.0","id":1,"method":"m","params":{{"a":{}{}}}}}"#,
            "[".repeat(200),
            "]".repeat(200)
        );
        let long_id = format!(
            r#"{{"jsonrpc":"2.0","id":"{}","method":"m"}}"#,
            "i".repeat(MAX_ID_BYTES + 1)
        );
        for line in [
            "",
            "plain text",
            "null",
            "[]",
            r#"{"jsonrpc":"2.0","id":1,"method":"m""#,
            r#"{"jsonrpc":"2.0","id":1,"method":"m"} {}"#,
            // A batch, and a message spelled as an array by position.
            r#"[{"jsonrpc":"2.0","id":1,"method":"m"}]"#,
            r#"["2.0",1,"m",{}]"#,
            r#"{"id":1,"method":"m"}"#,
            r#"{"jsonrpc":"1.0","id":1,"method":"m"}"#,
            r#"{"jsonrpc":2.0,"id":1,"method":"m"}"#,
            r#"{"jsonrpc":"2.0"}"#,
            r#"{"jsonrpc":"2.0","id":1}"#,
            r#"{"jsonrpc":"2.0","id":null,"method":"m"}"#,
            r#"{"jsonrpc":"2.0","id":-1,"method":"m"}"#,
            r#"{"jsonrpc":"2.0","id":1.5,"method":"m"}"#,
            r#"{"jsonrpc":"2.0","id":true,"method":"m"}"#,
            r#"{"jsonrpc":"2.0","id":{},"method":"m"}"#,
            r#"{"jsonrpc":"2.0","id":1,"method":null}"#,
            r#"{"jsonrpc":"2.0","id":1,"method":"m","params":null}"#,
            r#"{"jsonrpc":"2.0","id":1,"method":"m","params":[1]}"#,
            r#"{"jsonrpc":"2.0","id":1,"method":"m","result":1}"#,
            r#"{"jsonrpc":"2.0","id":1,"method":"m","pluginId":"echo"}"#,
            r#"{"jsonrpc":"2.0","id":1,"method":"m","method":"n"}"#,
            r#"{"jsonrpc":"2.0","id":1,"id":2,"method":"m"}"#,
            r#"{"jsonrpc":"2.0","result":1}"#,
            r#"{"jsonrpc":"2.0","id":1,"result":1,"params":{}}"#,
            r#"{"jsonrpc":"2.0","id":1,"result":1,"error":{"code":1,"message":""}}"#,
            r#"{"jsonrpc":"2.0","id":1,"error":null}"#,
            r#"{"jsonrpc":"2.0","id":1,"error":{"message":"no code"}}"#,
            r#"{"jsonrpc":"2.0","id":1,"error":{"code":1}}"#,
            &deep,
            &long_id,
        ] {
            assert_eq!(decode(line.as_bytes()), None, "{line}");
        }
        assert_eq!(
            decode(b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"\xff\"}"),
            None
        );
    }
}
