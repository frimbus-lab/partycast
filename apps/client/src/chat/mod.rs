//! The stage's conversation view: the demo channel's messages in a virtualised list,
//! the selection over them, and the composer under them.

mod clock;
mod item;
mod keys;
mod pointer;
mod runs;
#[cfg(test)]
mod tests;

use std::cell::RefCell;
use std::rc::Rc;

use gpui::{
    Context, Entity, FocusHandle, FontWeight, ListAlignment, ListState, Role, SharedString,
    Subscription, Window, div, list, prelude::*, px,
};
use partycast_client_core::chat::{Channel, Place, Selection};
use partycast_client_core::theme::Role as Token;

pub use clock::Clock;
pub use keys::bindings;
pub use runs::mark;

use crate::composer::{Composer, Submitted};
use crate::style::{color, text as text_size, theme};
use keys::WithKeys as _;
use pointer::Painted;

/// How far beyond the visible area the list lays out messages, so scrolling does
/// not show them appearing.
const OVERDRAW: f32 = 800.0;

pub struct Conversation {
    channel: Channel,
    list: ListState,
    focus: FocusHandle,
    /// The message the keyboard is on, which the screen reader hears as focused.
    current: usize,
    selection: Option<Selection>,
    dragging: bool,
    /// Where the pointer went down on a character, for telling a click from a drag.
    pressed: Option<Place>,
    /// The text blocks laid out in the last frame, for hit-testing the pointer.
    painted: Rc<RefCell<Vec<Painted>>>,
    composer: Entity<Composer>,
    clock: Clock,
    _composer_events: Subscription,
}

impl Conversation {
    pub fn new(
        channel: Channel,
        clock: Clock,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let composer = cx.new(|cx| Composer::new(window, cx));
        let events = cx.subscribe_in(
            &composer,
            window,
            |this, _, event: &Submitted, window, cx| {
                this.send(&event.0, window, cx);
            },
        );
        let count = channel.len();
        Self {
            list: ListState::new(count, ListAlignment::Bottom, px(OVERDRAW)),
            current: count.saturating_sub(1),
            channel,
            focus: cx.focus_handle().tab_stop(true),
            selection: None,
            dragging: false,
            pressed: None,
            painted: Rc::default(),
            composer,
            clock,
            _composer_events: events,
        }
    }

    pub fn channel(&self) -> &Channel {
        &self.channel
    }

    pub fn list_state(&self) -> &ListState {
        &self.list
    }

    #[cfg(test)]
    pub fn composer(&self) -> &Entity<Composer> {
        &self.composer
    }

    /// Lays every message out again, after the theme changed sizes or fonts.
    pub fn remeasure(&mut self, cx: &mut Context<Self>) {
        self.list.remeasure();
        cx.notify();
    }

    /// Adds what the composer submitted as a message from "You" and shows it.
    fn send(&mut self, content: &str, window: &mut Window, cx: &mut Context<Self>) {
        let Some(index) = self.channel.send(content, self.clock.now()) else {
            return;
        };
        self.list.splice(index..index, 1);
        self.list.scroll_to_reveal_item(index);
        self.current = index;
        window.refresh();
        cx.notify();
    }

    fn label(&self) -> SharedString {
        format!("Messages in {}", self.channel.name).into()
    }
}

impl Render for Conversation {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        self.painted.borrow_mut().clear();
        let theme = theme(cx).clone();
        let focused = self.focus.is_focused(window);
        div()
            .id("conversation")
            .size_full()
            .flex()
            .flex_col()
            .bg(color(&theme, Token::BackgroundMain))
            .child(
                div()
                    .px_4()
                    .py_2()
                    .border_b_1()
                    .border_color(color(&theme, Token::BackgroundLine))
                    .font_weight(FontWeight::BOLD)
                    .child(gpui::text!(
                        id = "demo-notice",
                        "Demo channel: generated messages, nothing is sent"
                    )),
            )
            .child(self.messages(focused, cx))
            .child(
                div()
                    .p_3()
                    .text_size(text_size(theme.sizes.md))
                    .child(self.composer.clone()),
            )
    }
}

impl Conversation {
    fn messages(&self, focused: bool, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let theme = theme(cx).clone();
        let items = list(
            self.list.clone(),
            cx.processor(move |this, index, window, cx| this.item(index, focused, window, cx)),
        )
        .size_full();
        div()
            .id("messages")
            .role(Role::List)
            .aria_label(self.label())
            .track_focus(&self.focus)
            .key_context("MessageList")
            .flex_1()
            .min_h_0()
            .border_2()
            .border_color(gpui::transparent_black())
            .when(focused, |list| {
                list.border_color(color(&theme, Token::AccentFocus))
            })
            .on_mouse_down(gpui::MouseButton::Left, cx.listener(Self::pointer_down))
            .with_keys(cx)
            .child(items)
            .child(pointer::tracker(cx.entity()))
    }
}
