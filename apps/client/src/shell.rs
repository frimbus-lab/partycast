//! The app's one window: the server rail, the sidebar and the stage, as the Electron
//! client lays them out. In this preview the sidebar lists the built-in themes and
//! the stage shows the demo channel's conversation.

use gpui::{
    Context, Entity, FocusHandle, FontWeight, KeyBinding, OperatingSystem, Role, SharedString,
    Stateful, Toggled, Window, actions, div, prelude::*, px, text,
};
use partycast_client_core::chat::Channel;
use partycast_client_core::theme::{Library, Role as Token, Theme};
use partycast_client_core::{PRODUCT_NAME, VERSION};

use crate::chat::{Clock, Conversation};
use crate::style::{ThemeInUse, color, radius, text as text_size};

actions!(shell, [FocusNext, FocusPrevious]);

/// Every key binding of the app, for the operating system `os`.
pub fn bindings(os: OperatingSystem) -> Vec<KeyBinding> {
    let mut bindings = vec![
        KeyBinding::new("tab", FocusNext, None),
        KeyBinding::new("shift-tab", FocusPrevious, None),
    ];
    bindings.extend(crate::chat::bindings(os));
    bindings.extend(crate::composer::bindings(os));
    bindings
}

/// The platform's shortcut: `mac` on macOS, where Command is the modifier for
/// copy and paste, and `other` elsewhere, where Control is.
pub fn platform_key(os: OperatingSystem, mac: &'static str, other: &'static str) -> &'static str {
    if os == OperatingSystem::Mac {
        mac
    } else {
        other
    }
}

pub struct Shell {
    library: Library,
    /// The index of the theme in use, always one the library has.
    chosen: usize,
    focus: FocusHandle,
    conversation: Entity<Conversation>,
}

impl Shell {
    pub fn new(
        library: Library,
        channel: Channel,
        clock: Clock,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let focus = cx.focus_handle();
        window.focus(&focus, cx);
        cx.set_global(ThemeInUse(library.themes()[0].clone()));
        let conversation = cx.new(|cx| Conversation::new(channel, clock, window, cx));
        Self {
            library,
            chosen: 0,
            focus,
            conversation,
        }
    }

    pub fn conversation(&self) -> &Entity<Conversation> {
        &self.conversation
    }

    fn theme(&self) -> &Theme {
        &self.library.themes()[self.chosen]
    }

    fn choose(&mut self, index: usize, cx: &mut Context<Self>) {
        if index < self.library.themes().len() {
            self.chosen = index;
            cx.set_global(ThemeInUse(self.theme().clone()));
            // Sizes and fonts may differ between themes, and so may message heights.
            self.conversation.update(cx, Conversation::remeasure);
            cx.notify();
        }
    }

    fn sidebar(&self, theme: &Theme, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let choices = self.library.themes().iter().enumerate();
        div()
            .id("themes")
            .role(Role::RadioGroup)
            .aria_label("Theme")
            .w(px(240.0))
            .h_full()
            .flex()
            .flex_col()
            .gap_1()
            .p_3()
            .overflow_y_scroll()
            .bg(color(theme, Token::BackgroundSidebar))
            .child(heading("themes-heading", 2, "Themes", theme))
            .children(
                choices
                    .map(|(index, choice)| self.choice(index, choice, theme, cx))
                    .collect::<Vec<_>>(),
            )
            .child(about(theme))
    }

    fn choice(
        &self,
        index: usize,
        choice: &Theme,
        theme: &Theme,
        cx: &mut Context<Self>,
    ) -> Stateful<gpui::Div> {
        let chosen = index == self.chosen;
        let focus = color(theme, Token::AccentFocus);
        div()
            .id(("theme", index))
            .focusable()
            .tab_stop(true)
            .role(Role::RadioButton)
            .aria_label(SharedString::from(choice.name.clone()))
            .aria_toggled(if chosen {
                Toggled::True
            } else {
                Toggled::False
            })
            .px_3()
            .py_1()
            .rounded(radius(theme.radii.sm))
            .border_2()
            .border_color(gpui::transparent_black())
            .focus_visible(move |style| style.border_color(focus))
            .cursor_pointer()
            .when(chosen, |row| {
                row.bg(color(theme, Token::AccentSoft))
                    .text_color(color(theme, Token::TextAccent))
            })
            .on_click(cx.listener(move |shell, _, _, cx| shell.choose(index, cx)))
            .child(gpui::Text::new_inaccessible(choice.name.clone().into()))
    }
}

impl Render for Shell {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let theme = self.theme().clone();
        div()
            .id("shell")
            .role(Role::Application)
            .aria_label(PRODUCT_NAME)
            .track_focus(&self.focus)
            .on_action(cx.listener(|_, _: &FocusNext, window, cx| window.focus_next(cx)))
            .on_action(cx.listener(|_, _: &FocusPrevious, window, cx| window.focus_prev(cx)))
            .size_full()
            .flex()
            .bg(color(&theme, Token::BackgroundApp))
            .text_color(color(&theme, Token::TextNormal))
            .text_size(text_size(theme.sizes.md))
            .child(rail(&theme))
            .child(self.sidebar(&theme, cx))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .h_full()
                    .child(self.conversation.clone()),
            )
    }
}

/// The server rail, with the one token this preview has: its own.
fn rail(theme: &Theme) -> impl IntoElement {
    div()
        .w(px(72.0))
        .h_full()
        .flex()
        .flex_col()
        .items_center()
        .py_3()
        .bg(color(theme, Token::BackgroundRail))
        .child(
            div()
                .size(px(48.0))
                .flex()
                .items_center()
                .justify_center()
                .rounded(radius(theme.radii.lg))
                .bg(color(theme, Token::AccentFill))
                .text_color(color(theme, Token::TextOnAccent))
                .font_weight(FontWeight::BOLD)
                .child(gpui::Text::new_inaccessible("P".into())),
        )
}

/// What this build is, under the theme list.
fn about(theme: &Theme) -> impl IntoElement {
    let credit = theme.credit.clone().unwrap_or_default();
    div()
        .mt_4()
        .flex()
        .flex_col()
        .gap_1()
        .text_size(text_size(theme.sizes.xs))
        .text_color(color(theme, Token::TextMuted))
        .child(text!(format!(
            "{PRODUCT_NAME}, developer preview {VERSION}."
        )))
        .child(text!(credit))
}

fn heading(id: &'static str, level: usize, label: &'static str, theme: &Theme) -> impl IntoElement {
    let size = if level == 1 {
        theme.sizes.xl
    } else {
        theme.sizes.sm
    };
    div()
        .id(id)
        .role(Role::Heading)
        .aria_level(level)
        .aria_label(label)
        .text_size(text_size(size))
        .font_weight(FontWeight::BOLD)
        .child(gpui::Text::new_inaccessible(label.into()))
}

#[cfg(test)]
mod tests {
    use gpui::{Entity, TestAppContext, VisualTestContext};

    use super::Shell;
    use crate::testing::{open, press};

    fn theme_in_use(shell: &Entity<Shell>, cx: &VisualTestContext) -> String {
        shell.read_with(cx, |shell, _| shell.theme().id.clone())
    }

    #[gpui::test]
    async fn the_shell_opens_with_the_default_theme(cx: &mut TestAppContext) {
        let (shell, cx) = open(cx, 20).await;
        cx.run_until_parked();
        assert_eq!(theme_in_use(&shell, &cx), "partycast-classic");
    }

    #[gpui::test]
    async fn a_theme_is_chosen_with_the_keyboard_alone(cx: &mut TestAppContext) {
        let (shell, mut cx) = open(cx, 20).await;
        cx.simulate_keystrokes("tab tab");
        press(&mut cx, "enter");
        assert_eq!(theme_in_use(&shell, &cx), "partycast-dark");
        cx.simulate_keystrokes("shift-tab");
        press(&mut cx, "space");
        assert_eq!(theme_in_use(&shell, &cx), "partycast-classic");
    }

    #[gpui::test]
    async fn a_theme_the_library_does_not_have_is_not_chosen(cx: &mut TestAppContext) {
        let (shell, mut cx) = open(cx, 20).await;
        shell.update(&mut cx, |shell, cx| shell.choose(usize::MAX, cx));
        assert_eq!(theme_in_use(&shell, &cx), "partycast-classic");
    }
}
