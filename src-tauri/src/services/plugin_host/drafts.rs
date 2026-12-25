//! The text in a chat's message box, as far as a plugin may write it.
//!
//! A plugin that takes dictation writes what it heard into the box and may
//! send it as the operator. The box stays the operator's: every change they
//! make gives its text a new revision, and a plugin's call passes only with
//! the revision it was last told, for the capture that is going on. Text that
//! was heard before the operator typed, or in a capture that is over, is late
//! and is refused.
//!
//! The text itself is not kept here: the app's window has it.

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard, PoisonError};

/// Why a plugin's text did not reach the message box.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DraftRefusal {
    /// The chat's message box is not on screen.
    NotOpen,
    /// The operator changed the text, or another capture took over.
    Stale,
}

impl DraftRefusal {
    /// The code a program reads and the sentence a plugin's author reads.
    pub fn text(self) -> (&'static str, &'static str) {
        match self {
            Self::NotOpen => (
                "draft_not_open",
                "This chat's message box is not open in the app",
            ),
            Self::Stale => (
                "stale_draft",
                "The operator changed the message, or another capture took over",
            ),
        }
    }
}

/// The message box of one chat.
struct Draft {
    /// Whether the box is on screen.
    open: bool,
    /// Grows with every change to the text, whoever made it. It goes on from
    /// where it was when the box comes back on screen, so a revision names one
    /// text of the chat for as long as the app runs.
    revision: u64,
    /// The capture whose text the box takes. `None` once the operator typed.
    capture: Option<String>,
}

/// The message boxes that are or were on screen, by chat.
#[derive(Default)]
pub struct Drafts {
    chats: Mutex<HashMap<String, Draft>>,
}

impl Drafts {
    fn chats(&self) -> MutexGuard<'_, HashMap<String, Draft>> {
        // Every statement that holds the lock leaves the map whole.
        self.chats.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The operator changed the text of `chat`'s message box, or the box came
    /// on screen. Whatever capture wrote there is over.
    pub fn operator_changed(&self, chat: &str) -> u64 {
        let mut chats = self.chats();
        let draft = chats.entry(chat.to_string()).or_insert(Draft {
            open: true,
            revision: 0,
            capture: None,
        });
        draft.open = true;
        draft.revision += 1;
        draft.capture = None;
        draft.revision
    }

    /// The message box of `chat` left the screen. Whatever capture wrote there
    /// is over; the count of revisions stays.
    pub fn closed(&self, chat: &str) {
        if let Some(draft) = self.chats().get_mut(chat) {
            draft.open = false;
            draft.capture = None;
        }
    }

    /// A plugin writes the text of `capture` into `chat`'s box, with the
    /// revision it was last told: `None` on the first call of a capture, which
    /// takes the box over from any other. Answers the text's new revision.
    pub fn write(
        &self,
        chat: &str,
        capture: &str,
        revision: Option<u64>,
    ) -> Result<u64, DraftRefusal> {
        let mut chats = self.chats();
        let draft = chats
            .get_mut(chat)
            .filter(|draft| draft.open)
            .ok_or(DraftRefusal::NotOpen)?;
        match revision {
            None => draft.capture = Some(capture.to_string()),
            Some(known) => {
                if draft.capture.as_deref() != Some(capture) || draft.revision != known {
                    return Err(DraftRefusal::Stale);
                }
            }
        }
        draft.revision += 1;
        Ok(draft.revision)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_capture_writes_until_the_operator_types() {
        let drafts = Drafts::default();
        // No box on screen: nothing to write to.
        assert_eq!(drafts.write("c1", "k1", None), Err(DraftRefusal::NotOpen));
        drafts.operator_changed("c1");
        let first = drafts.write("c1", "k1", None).unwrap();
        let second = drafts.write("c1", "k1", Some(first)).unwrap();
        assert!(second > first);
        // A revision it was told before is late, and so is no revision's
        // successor: each write names the one before it.
        assert_eq!(
            drafts.write("c1", "k1", Some(first)),
            Err(DraftRefusal::Stale)
        );
        // The operator typed: the capture's next text is refused.
        let typed = drafts.operator_changed("c1");
        assert!(typed > second);
        assert_eq!(
            drafts.write("c1", "k1", Some(second)),
            Err(DraftRefusal::Stale)
        );
        assert_eq!(
            drafts.write("c1", "k1", Some(typed)),
            Err(DraftRefusal::Stale)
        );
        // A new capture starts without a revision and goes on with its own.
        let third = drafts.write("c1", "k2", None).unwrap();
        assert_eq!(
            drafts.write("c1", "k1", Some(third)),
            Err(DraftRefusal::Stale)
        );
        drafts.write("c1", "k2", Some(third)).unwrap();
    }

    #[test]
    fn one_capture_at_a_time_writes_to_a_box_and_each_chat_has_its_own() {
        let drafts = Drafts::default();
        drafts.operator_changed("c1");
        drafts.operator_changed("c2");
        let first = drafts.write("c1", "k1", None).unwrap();
        // Another capture takes the box over: the first one is late.
        let other = drafts.write("c1", "k2", None).unwrap();
        assert_eq!(
            drafts.write("c1", "k1", Some(other)),
            Err(DraftRefusal::Stale)
        );
        assert_eq!(
            drafts.write("c1", "k1", Some(first)),
            Err(DraftRefusal::Stale)
        );
        // The other chat's box knows nothing of either.
        assert_eq!(
            drafts.write("c2", "k2", Some(other)),
            Err(DraftRefusal::Stale)
        );
        drafts.closed("c1");
        assert_eq!(
            drafts.write("c1", "k2", Some(other)),
            Err(DraftRefusal::NotOpen)
        );
        assert_ne!(DraftRefusal::NotOpen.text().0, DraftRefusal::Stale.text().0);
    }

    #[test]
    fn revisions_go_on_after_the_box_left_the_screen_and_came_back() {
        let drafts = Drafts::default();
        drafts.operator_changed("c1");
        let before = drafts.write("c1", "k1", None).unwrap();
        drafts.closed("c1");
        // Off screen, neither the old capture nor a new one is let in.
        assert_eq!(
            drafts.write("c1", "k1", Some(before)),
            Err(DraftRefusal::NotOpen)
        );
        assert_eq!(drafts.write("c1", "k2", None), Err(DraftRefusal::NotOpen));

        let reopened = drafts.operator_changed("c1");
        assert!(reopened > before, "{reopened} is not after {before}");
        // The capture of the earlier visit is over, whatever it names.
        for known in [before, reopened] {
            assert_eq!(
                drafts.write("c1", "k1", Some(known)),
                Err(DraftRefusal::Stale)
            );
        }
        assert!(drafts.write("c1", "k2", None).unwrap() > reopened);

        // A box that was never on screen is not opened by its closing.
        drafts.closed("c2");
        assert_eq!(drafts.write("c2", "k1", None), Err(DraftRefusal::NotOpen));
    }
}
