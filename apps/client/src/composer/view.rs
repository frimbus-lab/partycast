//! How the composer looks, and how it registers with the platform's text input.

use gpui::{
    App, Bounds, Context, CursorStyle, ElementInputHandler, Entity, FocusHandle, Hsla, Role,
    SharedString, StyledText, TextLayout, TextRun, UnderlineStyle, Window, div, fill, prelude::*,
    px, size,
};
use partycast_client_core::theme::{Role as Token, Theme};

use super::edit::WithEditing as _;
use super::{Composer, accessible};
use crate::chat::mark;
use crate::style::{color, faded, radius, theme, ui_font};
use crate::text::LaidOutText;

/// The composer's name for screen readers and its placeholder.
pub const LABEL: &str = "Message Demo channel";

impl Render for Composer {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = theme(cx).clone();
        let focused = self.focus.is_focused(window);
        div()
            .id("composer")
            .role(Role::MultilineTextInput)
            .aria_label(LABEL)
            .aria_value(SharedString::from(self.content.clone()))
            .aria_placeholder(LABEL)
            .a11y_synthetic_children(self.accessible_text())
            .track_focus(&self.focus)
            .key_context("Composer")
            .cursor(CursorStyle::IBeam)
            .with_editing(cx)
            .w_full()
            .px_3()
            .py_2()
            .rounded(radius(theme.radii.md))
            .border_2()
            .border_color(color(&theme, Token::FieldBorder))
            .when(focused, |field| {
                field.border_color(color(&theme, Token::AccentFocus))
            })
            .bg(color(&theme, Token::BackgroundRaised))
            .child(self.text(&theme, cx))
    }
}

impl Composer {
    /// Adds the content's text runs and the selection to the accessibility tree.
    fn accessible_text(&self) -> impl FnOnce(&mut gpui::A11ySubtreeBuilder) + 'static {
        let (content, selected, reversed) =
            (self.content.clone(), self.selected.clone(), self.reversed);
        move |builder| accessible::add_text(builder, &content, &selected, reversed)
    }

    /// The content, or the placeholder, with the selection and the composition
    /// marked, and the caret painted over it.
    fn text(&self, theme: &Theme, cx: &mut Context<Self>) -> LaidOutText {
        let (shown, runs) = if self.content.is_empty() {
            let muted = color(theme, Token::TextMuted).into();
            (LABEL.to_owned(), vec![run(LABEL.len(), muted, theme)])
        } else {
            (self.content.clone(), self.runs(theme))
        };
        let caret = (self.selected.is_empty()).then(|| self.caret());
        let entity = cx.entity();
        let focus = self.focus.clone();
        let caret_color = color(theme, Token::TextNormal).into();
        LaidOutText::new(StyledText::new(shown).with_runs(runs)).after_paint(
            move |layout, bounds, window, cx| {
                register(&entity, &focus, layout, bounds, window, cx);
                if let Some(caret) = caret.filter(|_| focus.is_focused(window)) {
                    paint_caret(layout, caret, caret_color, window);
                }
            },
        )
    }

    fn runs(&self, theme: &Theme) -> Vec<TextRun> {
        let normal = color(theme, Token::TextNormal).into();
        let mut runs = vec![run(self.content.len(), normal, theme)];
        if let Some(marked) = &self.marked {
            runs = mark(runs, marked, faded(theme, Token::AccentSoft, 1.0));
            underline(&mut runs, marked, normal);
        }
        if !self.selected.is_empty() {
            runs = mark(
                runs,
                &self.selected,
                faded(theme, Token::AccentIndicator, 0.35),
            );
        }
        runs
    }
}

fn run(len: usize, color: Hsla, theme: &Theme) -> TextRun {
    TextRun {
        len,
        font: ui_font(theme),
        color,
        background_color: None,
        underline: None,
        strikethrough: None,
    }
}

/// Underlines the runs inside `range`, as input methods expect composed text to be.
fn underline(runs: &mut [TextRun], range: &std::ops::Range<usize>, color: Hsla) {
    let mut start = 0;
    for run in runs {
        if start >= range.start && start + run.len <= range.end {
            run.underline = Some(UnderlineStyle {
                color: Some(color),
                thickness: px(1.0),
                wavy: false,
            });
        }
        start += run.len;
    }
}

/// Hands the platform this frame's input handler and keeps the layout for hit-tests.
fn register(
    entity: &Entity<Composer>,
    focus: &FocusHandle,
    layout: &TextLayout,
    bounds: Bounds<gpui::Pixels>,
    window: &mut Window,
    cx: &mut App,
) {
    window.handle_input(focus, ElementInputHandler::new(bounds, entity.clone()), cx);
    let layout = layout.clone();
    entity.update(cx, |composer, _| composer.layout = Some((layout, bounds)));
}

fn paint_caret(layout: &TextLayout, caret: usize, color: Hsla, window: &mut Window) {
    if let Some(origin) = layout.position_for_index(caret) {
        let height = layout.line_height();
        window.paint_quad(fill(Bounds::new(origin, size(px(2.0), height)), color));
    }
}
