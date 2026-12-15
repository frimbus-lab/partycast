//! One message of the list: its group's header when it starts one, then its blocks.

use gpui::{
    AnyElement, Context, FontWeight, Role, SharedString, StyledText, Text, Window, div, prelude::*,
    px,
};
use partycast_client_core::chat::{Block, BlockKind, Times};
use partycast_client_core::theme::{Role as Token, Theme};

use super::Conversation;
use super::pointer::Painted;
use super::runs::runs;
use crate::style::{color, faded, radius, text as text_size, theme};
use crate::text::LaidOutText;

impl Conversation {
    pub(super) fn item(
        &mut self,
        index: usize,
        focused: bool,
        _window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let theme = theme(cx).clone();
        let times = self.clock.times();
        let current = index == self.current;
        let head = self.channel.starts_group(index);
        let blocks = self.channel.blocks(index, &times);
        div()
            .id(("message", index))
            .role(Role::ListItem)
            .aria_label(SharedString::from(self.channel.spoken(index, &times)))
            .aria_position_in_set(index + 1)
            .aria_size_of_set(self.channel.len())
            .when(current, StatefulInteractiveElement::aria_active_descendant)
            .px_4()
            .pt(px(if head { 12.0 } else { 2.0 }))
            .pb(px(2.0))
            .border_l_2()
            .border_color(gpui::transparent_black())
            .when(current && focused, |item| {
                item.border_color(color(&theme, Token::AccentFocus))
                    .bg(faded(&theme, Token::AccentSoft, 0.6))
            })
            .when(head, |item| item.child(self.header(index, &times, &theme)))
            .children(
                blocks
                    .into_iter()
                    .enumerate()
                    .map(|(number, block)| self.block(index, number, block, &theme)),
            )
            .into_any_element()
    }

    fn header(&self, index: usize, times: &Times, theme: &Theme) -> impl IntoElement + use<> {
        let message = &self.channel.messages()[index];
        let author = SharedString::from(self.channel.name_of(message.author).to_owned());
        let time = SharedString::from(times.message(message.created_at));
        div()
            .flex()
            .gap_2()
            .items_baseline()
            .child(
                div()
                    .font_weight(FontWeight::BOLD)
                    .child(Text::new_inaccessible(author)),
            )
            .child(
                div()
                    .text_size(text_size(theme.sizes.xs))
                    .text_color(color(theme, Token::TextMuted))
                    .child(Text::new_inaccessible(time)),
            )
    }

    fn block(&self, message: usize, number: usize, block: Block, theme: &Theme) -> AnyElement {
        let selected = self
            .selection
            .and_then(|selection| selection.range_in(message, number, block.text.len()));
        let painted = self.painted.clone();
        let styled = StyledText::new(block.text.clone()).with_runs(runs(&block, selected, theme));
        let text = LaidOutText::new(styled).after_prepaint(move |layout, bounds, _, _| {
            painted.borrow_mut().push(Painted {
                place: (message, number),
                layout: layout.clone(),
                bounds,
            });
        });
        match block.kind {
            BlockKind::Paragraph => div().child(text).into_any_element(),
            BlockKind::Quote => div()
                .my_1()
                .pl_3()
                .border_l(px(3.0))
                .border_color(color(theme, Token::FieldBorder))
                .child(text)
                .into_any_element(),
            BlockKind::Code { language } => code_block(language, text, theme),
        }
    }
}

/// A code block: plain, on the code surface, with its language as a label.
fn code_block(language: Option<String>, text: LaidOutText, theme: &Theme) -> AnyElement {
    div()
        .my_1()
        .px_3()
        .py_2()
        .rounded(radius(theme.radii.sm))
        .border_1()
        .border_color(color(theme, Token::BackgroundLine))
        .bg(color(theme, Token::CodeSurface))
        .when_some(language, |block, language| {
            block.child(
                div()
                    .text_size(text_size(theme.sizes.xs))
                    .text_color(color(theme, Token::TextMuted))
                    .child(Text::new_inaccessible(language.into())),
            )
        })
        .child(text)
        .into_any_element()
}
