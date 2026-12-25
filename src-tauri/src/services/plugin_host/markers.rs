//! The annotation an agent may put first in a reply (Host API 1.2).
//!
//! Grammar, which `src/shared/lib/protocolFences.ts` reads the same way:
//!
//! ```text
//! marker = "[[annotation:" key "=" value "]]" whitespace*
//! ```
//!
//! at byte 0 of a message and nowhere else, once. The only key is `emotion`
//! and its values are the slugs of [`EMOTIONS`]. Anything else that looks
//! like a marker is ordinary text and is passed as it was written.
//!
//! The marker and the whitespace after it are cut from what a plugin hears
//! and what the operator sees. The stored transcript keeps the text as the
//! agent wrote it.

use serde_json::{json, Value};

const OPENING: &str = "[[annotation:";
const CLOSING: &str = "]]";

/// The values of `emotion`.
pub const EMOTIONS: [&str; 6] = ["neutral", "warm", "excited", "serious", "sad", "playful"];

/// The keys a marker may carry, each with its values.
const KEYS: [(&str, &[&str]); 1] = [("emotion", &EMOTIONS)];

/// The longest `key=value` a marker can hold.
const MAX_BODY_BYTES: usize = 32;

/// One `key=value` a reply opened with.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Annotation {
    pub key: &'static str,
    pub value: &'static str,
}

impl Annotation {
    pub fn json(&self) -> Value {
        json!({ "key": self.key, "value": self.value })
    }
}

/// What the start of a reply says, as far as it was written.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Lead<'a> {
    /// More text has to come before this can be told.
    Undecided,
    /// The reply opens with no marker: all of it is text.
    Plain,
    /// The reply opens with a marker, and `text` is what follows it.
    Marked {
        annotation: Annotation,
        text: &'a str,
    },
}

/// Reads the start of a reply that may still be growing. A marker whose
/// following text has not begun is [`Lead::Undecided`]: the whitespace after
/// it may go on in the next piece.
pub fn lead(text: &str) -> Lead<'_> {
    if text.len() < OPENING.len() {
        return if OPENING.starts_with(text) {
            Lead::Undecided
        } else {
            Lead::Plain
        };
    }
    let Some(body) = text.strip_prefix(OPENING) else {
        return Lead::Plain;
    };
    let Some(end) = body.find(CLOSING) else {
        // A lone `]` may be the first half of the closing.
        let written = body.strip_suffix(']').unwrap_or(body);
        let may_grow = written.len() <= MAX_BODY_BYTES
            && written
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte == b'=');
        return if may_grow {
            Lead::Undecided
        } else {
            Lead::Plain
        };
    };
    let Some(annotation) = annotation(&body[..end]) else {
        return Lead::Plain;
    };
    let text = body[end + CLOSING.len()..].trim_start();
    if text.is_empty() {
        return Lead::Undecided;
    }
    Lead::Marked { annotation, text }
}

/// Reads the start of a reply that is whole: its annotations and the text
/// without the marker.
pub fn strip(text: &str) -> (Vec<Annotation>, &str) {
    let marked = text
        .strip_prefix(OPENING)
        .and_then(|body| body.split_once(CLOSING))
        .and_then(|(body, rest)| Some((annotation(body)?, rest.trim_start())));
    match marked {
        Some((annotation, rest)) => (vec![annotation], rest),
        None => (Vec::new(), text),
    }
}

fn annotation(body: &str) -> Option<Annotation> {
    let (key, value) = body.split_once('=')?;
    let (key, values) = KEYS.into_iter().find(|(known, _)| *known == key)?;
    let value = values.iter().copied().find(|known| *known == value)?;
    Some(Annotation { key, value })
}

/// The `annotations` member of an event or a read message.
pub fn annotations_json(annotations: &[Annotation]) -> Value {
    annotations.iter().map(Annotation::json).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn emotion(value: &'static str) -> Annotation {
        Annotation {
            key: "emotion",
            value,
        }
    }

    #[test]
    fn every_emotion_is_read_and_cut_with_the_space_after_it() {
        for slug in EMOTIONS {
            let text = format!("[[annotation:emotion={slug}]] \n Hello [[there]]");
            assert_eq!(strip(&text), (vec![emotion(slug)], "Hello [[there]]"));
            assert_eq!(
                lead(&text),
                Lead::Marked {
                    annotation: emotion(slug),
                    text: "Hello [[there]]"
                }
            );
        }
    }

    #[test]
    fn text_that_is_no_marker_stays_as_it_was_written() {
        for text in [
            "Hello",
            " [[annotation:emotion=warm]] late",
            "[[annotation:emotion=angry]] unknown value",
            "[[annotation:mood=warm]] unknown key",
            "[[annotation:emotion=Warm]] upper case",
            "[[annotation:emotion=warm] one bracket",
            "[[annotation:emotion= warm]] space inside",
            "[[note]] other brackets",
        ] {
            assert_eq!(strip(text), (Vec::new(), text), "{text}");
            assert_eq!(lead(text), Lead::Plain, "{text}");
        }
    }

    #[test]
    fn only_the_first_marker_is_one() {
        let text = "[[annotation:emotion=sad]][[annotation:emotion=warm]] twice";
        assert_eq!(
            strip(text),
            (vec![emotion("sad")], "[[annotation:emotion=warm]] twice")
        );
    }

    #[test]
    fn a_growing_reply_is_undecided_until_its_text_begins() {
        let whole = "[[annotation:emotion=playful]]\n";
        for end in 0..=whole.len() {
            assert_eq!(lead(&whole[..end]), Lead::Undecided, "{:?}", &whole[..end]);
        }
        assert_eq!(
            lead("[[annotation:emotion=playful]]\nHi"),
            Lead::Marked {
                annotation: emotion("playful"),
                text: "Hi"
            }
        );
        // The end of a reply settles what a growing one could not.
        assert_eq!(strip(whole), (vec![emotion("playful")], ""));
        assert_eq!(strip("[[annot"), (Vec::new(), "[[annot"));
    }

    #[test]
    fn a_start_that_cannot_become_a_marker_is_plain_at_once() {
        for text in [
            "[x",
            "[[b",
            "[[annotation:Emotion",
            "[[annotation:emotion=warm x",
            "[[annotation:emotion=warm]x",
            "[[annotation:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        ] {
            assert_eq!(lead(text), Lead::Plain, "{text}");
        }
    }

    #[test]
    fn annotations_are_written_as_key_and_value() {
        assert_eq!(
            annotations_json(&[emotion("warm")]),
            json!([{ "key": "emotion", "value": "warm" }])
        );
    }
}
