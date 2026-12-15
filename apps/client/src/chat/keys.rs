//! The list's keyboard: the arrows, Page Up and Page Down, Home and End move between
//! messages and scroll the list, as the Electron client's feed does; Enter or Space
//! reveals the current message's spoilers; the platform's copy shortcut copies the
//! selection.

use gpui::{Context, Div, KeyBinding, OperatingSystem, Stateful, Window, actions, prelude::*};

use super::Conversation;
use crate::shell::platform_key;

actions!(
    chat,
    [
        PreviousMessage,
        NextMessage,
        PageUp,
        PageDown,
        FirstMessage,
        LastMessage,
        Activate,
        CopySelection,
    ]
);

/// How many messages Page Up and Page Down move.
const PAGE: usize = 10;

/// The list's key bindings.
pub fn bindings(os: OperatingSystem) -> Vec<KeyBinding> {
    let list = Some("MessageList");
    vec![
        KeyBinding::new("up", PreviousMessage, list),
        KeyBinding::new("down", NextMessage, list),
        KeyBinding::new("pageup", PageUp, list),
        KeyBinding::new("pagedown", PageDown, list),
        KeyBinding::new("home", FirstMessage, list),
        KeyBinding::new("end", LastMessage, list),
        KeyBinding::new("enter", Activate, list),
        KeyBinding::new("space", Activate, list),
        KeyBinding::new(platform_key(os, "cmd-c", "ctrl-c"), CopySelection, list),
    ]
}

impl Conversation {
    fn move_to(&mut self, index: usize, cx: &mut Context<Self>) {
        let Some(last) = self.channel.len().checked_sub(1) else {
            return;
        };
        self.current = index.min(last);
        self.list.scroll_to_reveal_item(self.current);
        cx.notify();
    }

    pub(super) fn previous(&mut self, _: &PreviousMessage, _: &mut Window, cx: &mut Context<Self>) {
        self.move_to(self.current.saturating_sub(1), cx);
    }

    pub(super) fn next(&mut self, _: &NextMessage, _: &mut Window, cx: &mut Context<Self>) {
        self.move_to(self.current.saturating_add(1), cx);
    }

    pub(super) fn page_up(&mut self, _: &PageUp, _: &mut Window, cx: &mut Context<Self>) {
        self.move_to(self.current.saturating_sub(PAGE), cx);
    }

    pub(super) fn page_down(&mut self, _: &PageDown, _: &mut Window, cx: &mut Context<Self>) {
        self.move_to(self.current.saturating_add(PAGE), cx);
    }

    pub(super) fn first(&mut self, _: &FirstMessage, _: &mut Window, cx: &mut Context<Self>) {
        self.move_to(0, cx);
    }

    pub(super) fn last(&mut self, _: &LastMessage, _: &mut Window, cx: &mut Context<Self>) {
        self.move_to(usize::MAX, cx);
    }

    /// Reveals the current message's hidden spoilers.
    pub(super) fn activate(&mut self, _: &Activate, _: &mut Window, cx: &mut Context<Self>) {
        if self.channel.reveal_all(self.current, &self.clock.times()) {
            cx.notify();
        }
    }
}

/// Registers the list's key handlers on the list's element.
pub(super) trait WithKeys {
    fn with_keys(self, cx: &mut Context<Conversation>) -> Self;
}

impl WithKeys for Stateful<Div> {
    fn with_keys(self, cx: &mut Context<Conversation>) -> Self {
        self.on_action(cx.listener(Conversation::previous))
            .on_action(cx.listener(Conversation::next))
            .on_action(cx.listener(Conversation::page_up))
            .on_action(cx.listener(Conversation::page_down))
            .on_action(cx.listener(Conversation::first))
            .on_action(cx.listener(Conversation::last))
            .on_action(cx.listener(Conversation::activate))
            .on_action(cx.listener(Conversation::copy))
    }
}
