//! The composer: one multi-line text input under the messages, built on GPUI's
//! `EntityInputHandler` as its `input` example is, so the operating system's input
//! methods work: dead keys, composition with marked text, and the candidate window
//! placed at the caret. Enter sends, Shift+Enter starts a new line. Selection, the
//! clipboard and editing keys are what that example gives; this is not an editor.

mod accessible;
mod edit;
mod input;
mod view;

use std::ops::Range;

use gpui::{Bounds, Context, EventEmitter, FocusHandle, Focusable, Pixels, TextLayout, Window};

pub use edit::bindings;

/// The text of a message the reader sent with Enter.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Submitted(pub String);

pub struct Composer {
    focus: FocusHandle,
    content: String,
    /// Byte range in `content`; empty for a caret.
    selected: Range<usize>,
    /// The caret is at the start of `selected` rather than its end.
    reversed: bool,
    /// Text an input method is composing, not yet committed.
    marked: Option<Range<usize>>,
    /// The text as laid out in the last frame, and where.
    layout: Option<(TextLayout, Bounds<Pixels>)>,
    selecting: bool,
}

impl EventEmitter<Submitted> for Composer {}

impl Focusable for Composer {
    fn focus_handle(&self, _: &gpui::App) -> FocusHandle {
        self.focus.clone()
    }
}

impl Composer {
    pub fn new(_window: &mut Window, cx: &mut Context<Self>) -> Self {
        Self {
            focus: cx.focus_handle().tab_stop(true),
            content: String::new(),
            selected: 0..0,
            reversed: false,
            marked: None,
            layout: None,
            selecting: false,
        }
    }

    #[cfg(test)]
    pub fn content(&self) -> &str {
        &self.content
    }

    #[cfg(test)]
    pub fn focus(&self) -> &FocusHandle {
        &self.focus
    }

    fn caret(&self) -> usize {
        if self.reversed {
            self.selected.start
        } else {
            self.selected.end
        }
    }

    /// Sends what was typed, unless an input method is still composing it: then
    /// Enter belongs to the input method, which commits the composition.
    fn submit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.marked.is_some() {
            self.marked = None;
            window.notify_text_input_changed(&self.focus);
            cx.notify();
            return;
        }
        if self.content.trim().is_empty() {
            return;
        }
        let content = std::mem::take(&mut self.content);
        self.selected = 0..0;
        self.reversed = false;
        window.notify_text_input_changed(&self.focus);
        cx.emit(Submitted(content));
        cx.notify();
    }

    /// Replaces `range` with `text`, leaving the caret after it.
    fn replace(
        &mut self,
        range: Range<usize>,
        text: &str,
        window: &Window,
        cx: &mut Context<Self>,
    ) {
        self.content.replace_range(range.clone(), text);
        let caret = range.start + text.len();
        self.selected = caret..caret;
        self.reversed = false;
        self.marked = None;
        window.notify_text_input_changed(&self.focus);
        cx.notify();
    }
}
