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

use std::collections::{BTreeSet, HashMap};
use std::sync::{Mutex, MutexGuard, PoisonError};

/// Why a plugin's text did not reach the message box.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DraftRefusal {
    /// The chat's message box is not on screen.
    NotOpen,
    /// The operator changed the text, or another capture took over.
    Stale,
    Delivery,
}

impl DraftRefusal {
    /// The code a program reads and the sentence a plugin's author reads.
    pub fn text(self) -> (&'static str, &'static str) {
        match self {
            Self::Delivery => ("delivery_failed", "The draft did not reach the chat window"),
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
    /// The views that show the box, each by its window and the id of its
    /// mount there. One chat may be open in several at once; the box is on
    /// screen while one is left.
    views: BTreeSet<(String, String)>,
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

    /// The operator changed the text of `chat`'s message box in `view` of
    /// `window`, or the box came on screen there. Whatever capture wrote
    /// there is over.
    pub fn operator_changed(&self, chat: &str, window: &str, view: &str) -> u64 {
        let mut chats = self.chats();
        let draft = chats.entry(chat.to_string()).or_insert(Draft {
            views: BTreeSet::new(),
            revision: 0,
            capture: None,
        });
        draft.views.insert((window.to_string(), view.to_string()));
        draft.revision += 1;
        draft.capture = None;
        draft.revision
    }

    /// `view` of `window` no longer shows the message box of `chat`. While
    /// another view shows it, the box stays on screen and its capture goes
    /// on. With the last view gone the capture is over; the count of
    /// revisions stays.
    pub fn closed(&self, chat: &str, window: &str, view: &str) {
        if let Some(draft) = self.chats().get_mut(chat) {
            draft.views.remove(&(window.to_string(), view.to_string()));
            if draft.views.is_empty() {
                draft.capture = None;
            }
        }
    }

    /// The page of `window` loads anew, or the window is gone: none of the
    /// views it showed is on screen any more. A page that is torn down says
    /// no `closed` for its views, so without this they would stand for ever
    /// and a plugin would write into a box nobody sees.
    pub fn window_left(&self, window: &str) {
        for draft in self.chats().values_mut() {
            let shown = draft.views.len();
            draft.views.retain(|(of, _)| of != window);
            if draft.views.len() != shown && draft.views.is_empty() {
                draft.capture = None;
            }
        }
    }

    /// A plugin writes the text of `capture` into `chat`'s box, with the
    /// revision it was last told: `None` on the first call of a capture, which
    /// takes the box over from any other. Answers the text's new revision.
    #[cfg(test)]
    pub fn write(
        &self,
        chat: &str,
        capture: &str,
        revision: Option<u64>,
    ) -> Result<u64, DraftRefusal> {
        self.deliver(chat, capture, revision, |_| Ok(()))
    }

    pub(super) fn deliver(
        &self,
        chat: &str,
        capture: &str,
        revision: Option<u64>,
        send: impl FnOnce(u64) -> Result<(), String>,
    ) -> Result<u64, DraftRefusal> {
        let mut chats = self.chats();
        let draft = chats
            .get_mut(chat)
            .filter(|draft| !draft.views.is_empty())
            .ok_or(DraftRefusal::NotOpen)?;
        match revision {
            None if draft.capture.as_deref() == Some(capture) => return Err(DraftRefusal::Stale),
            None => (),
            Some(known) => {
                if draft.capture.as_deref() != Some(capture) || draft.revision != known {
                    return Err(DraftRefusal::Stale);
                }
            }
        }
        // The synchronous event enqueue and revision commit are one edit.
        send(draft.revision + 1).map_err(|_| DraftRefusal::Delivery)?;
        draft.capture = Some(capture.to_string());
        draft.revision += 1;
        Ok(draft.revision)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn audit_native_12_failed_delivery_preserves_revision() {
        let drafts = Drafts::default();
        drafts.operator_changed("c", "w", "v");
        let first = drafts.write("c", "a", None).unwrap();
        assert_eq!(
            drafts.deliver("c", "a", Some(first), |_| Err("closed".into())),
            Err(DraftRefusal::Delivery)
        );
        assert_eq!(drafts.write("c", "a", Some(first)), Ok(first + 1));
    }

    #[test]
    fn audit_native_12_control() {
        let drafts = Drafts::default();
        // No box on screen: nothing to write to.
        assert_eq!(drafts.write("c1", "k1", None), Err(DraftRefusal::NotOpen));
        drafts.operator_changed("c1", "main", "v1");
        let first = drafts.write("c1", "k1", None).unwrap();
        let second = drafts.write("c1", "k1", Some(first)).unwrap();
        assert_eq!(second, first + 1);
        // A revision it was told before is late, and so is no revision's
        // successor: each write names the one before it.
        assert_eq!(
            drafts.write("c1", "k1", Some(first)),
            Err(DraftRefusal::Stale)
        );
        // The operator typed: the capture's next text is refused.
        let typed = drafts.operator_changed("c1", "main", "v1");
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
        drafts.operator_changed("c1", "main", "v1");
        drafts.operator_changed("c2", "main", "v1");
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
        drafts.closed("c1", "main", "v1");
        assert_eq!(
            drafts.write("c1", "k2", Some(other)),
            Err(DraftRefusal::NotOpen)
        );
        assert_ne!(DraftRefusal::NotOpen.text().0, DraftRefusal::Stale.text().0);
    }

    #[test]
    fn revisions_go_on_after_the_box_left_the_screen_and_came_back() {
        let drafts = Drafts::default();
        drafts.operator_changed("c1", "main", "v1");
        let before = drafts.write("c1", "k1", None).unwrap();
        drafts.closed("c1", "main", "v1");
        // Off screen, neither the old capture nor a new one is let in.
        assert_eq!(
            drafts.write("c1", "k1", Some(before)),
            Err(DraftRefusal::NotOpen)
        );
        assert_eq!(drafts.write("c1", "k2", None), Err(DraftRefusal::NotOpen));

        let reopened = drafts.operator_changed("c1", "main", "v1");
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
        drafts.closed("c2", "main", "v1");
        assert_eq!(drafts.write("c2", "k1", None), Err(DraftRefusal::NotOpen));
    }

    #[test]
    fn a_chat_open_in_two_views_stays_open_until_both_closed() {
        let drafts = Drafts::default();
        let one = drafts.operator_changed("c1", "main", "v1");
        let two = drafts.operator_changed("c1", "main", "v2");
        assert!(two > one);
        let first = drafts.write("c1", "k1", None).unwrap();

        // One view closes: the other still shows the box, and the capture
        // that writes there goes on with the revision it was told.
        drafts.closed("c1", "main", "v1");
        let second = drafts.write("c1", "k1", Some(first)).unwrap();
        assert!(second > first);
        // A view that closes twice, or one that never showed the box, takes
        // nothing from the view that is left.
        drafts.closed("c1", "main", "v1");
        drafts.closed("c1", "main", "v9");
        let third = drafts.write("c1", "k1", Some(second)).unwrap();

        // Typing in the view that is left ends the capture as before.
        let typed = drafts.operator_changed("c1", "main", "v2");
        assert!(typed > third);
        assert_eq!(
            drafts.write("c1", "k1", Some(third)),
            Err(DraftRefusal::Stale)
        );
        let fourth = drafts.write("c1", "k2", None).unwrap();

        // The last view closes: the box is off screen and the capture over.
        drafts.closed("c1", "main", "v2");
        assert_eq!(
            drafts.write("c1", "k2", Some(fourth)),
            Err(DraftRefusal::NotOpen)
        );
        assert_eq!(drafts.write("c1", "k3", None), Err(DraftRefusal::NotOpen));
        // A view that comes back goes on counting where the chat was.
        assert!(drafts.operator_changed("c1", "main", "v1") > fourth);
    }

    #[test]
    fn typing_in_either_of_two_views_ends_the_capture_for_both() {
        let drafts = Drafts::default();
        drafts.operator_changed("c1", "main", "v1");
        drafts.operator_changed("c1", "main", "v2");
        let heard = drafts.write("c1", "k1", None).unwrap();
        // The same view may say so many times: it is one view still.
        let typed = drafts.operator_changed("c1", "main", "v1");
        assert!(drafts.operator_changed("c1", "main", "v1") > typed);
        assert_eq!(
            drafts.write("c1", "k1", Some(heard)),
            Err(DraftRefusal::Stale)
        );
        drafts.closed("c1", "main", "v1");
        // One close answers every change that view made.
        assert!(drafts.write("c1", "k2", None).is_ok());
        drafts.closed("c1", "main", "v2");
        assert_eq!(drafts.write("c1", "k2", None), Err(DraftRefusal::NotOpen));
    }

    #[test]
    fn a_view_whose_page_went_without_closing_keeps_no_box_open() {
        let drafts = Drafts::default();
        // The page shows the chat, a capture writes, and the page reloads:
        // its view never says that it closed.
        drafts.operator_changed("c1", "main", "before-reload");
        let heard = drafts.write("c1", "k1", None).unwrap();
        drafts.window_left("main");
        assert_eq!(
            drafts.write("c1", "k1", Some(heard)),
            Err(DraftRefusal::NotOpen)
        );
        assert_eq!(drafts.write("c1", "k2", None), Err(DraftRefusal::NotOpen));

        // The new page shows the chat and leaves it: the box is closed, as
        // if the view of the page before had never been.
        let reopened = drafts.operator_changed("c1", "main", "after-reload");
        assert!(reopened > heard);
        assert!(drafts.write("c1", "k2", None).is_ok());
        drafts.closed("c1", "main", "after-reload");
        assert_eq!(drafts.write("c1", "k3", None), Err(DraftRefusal::NotOpen));
    }

    #[test]
    fn a_window_that_reloads_takes_only_its_own_views() {
        let drafts = Drafts::default();
        drafts.operator_changed("c1", "main", "v1");
        drafts.operator_changed("c1", "chat-2", "v1");
        drafts.operator_changed("c2", "main", "v2");
        let heard = drafts.write("c1", "k1", None).unwrap();
        // The other window still shows the chat: its capture goes on.
        drafts.window_left("main");
        let next = drafts.write("c1", "k1", Some(heard)).unwrap();
        assert_eq!(drafts.write("c2", "k1", None), Err(DraftRefusal::NotOpen));
        // A window that showed nothing takes nothing.
        drafts.window_left("settings");
        assert!(drafts.write("c1", "k1", Some(next)).is_ok());
        drafts.window_left("chat-2");
        assert_eq!(drafts.write("c1", "k2", None), Err(DraftRefusal::NotOpen));
    }
}
