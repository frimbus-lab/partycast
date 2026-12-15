//! The composer's editing keys, as GPUI's `input` example has them, plus Enter to
//! send and Shift+Enter for a new line.

use gpui::{
    ClipboardItem, Context, Div, KeyBinding, MouseButton, MouseDownEvent, MouseMoveEvent,
    MouseUpEvent, OperatingSystem, Stateful, Window, actions, prelude::*,
};
use unicode_segmentation::UnicodeSegmentation;

use super::Composer;
use crate::shell::platform_key;

actions!(
    composer,
    [
        Backspace,
        Delete,
        Left,
        Right,
        SelectLeft,
        SelectRight,
        SelectAll,
        Home,
        End,
        Paste,
        Cut,
        Copy,
        Send,
        Newline,
    ]
);

/// The composer's key bindings.
pub fn bindings(os: OperatingSystem) -> Vec<KeyBinding> {
    let composer = Some("Composer");
    vec![
        KeyBinding::new("backspace", Backspace, composer),
        KeyBinding::new("delete", Delete, composer),
        KeyBinding::new("left", Left, composer),
        KeyBinding::new("right", Right, composer),
        KeyBinding::new("shift-left", SelectLeft, composer),
        KeyBinding::new("shift-right", SelectRight, composer),
        KeyBinding::new(platform_key(os, "cmd-a", "ctrl-a"), SelectAll, composer),
        KeyBinding::new("home", Home, composer),
        KeyBinding::new("end", End, composer),
        KeyBinding::new(platform_key(os, "cmd-v", "ctrl-v"), Paste, composer),
        KeyBinding::new(platform_key(os, "cmd-x", "ctrl-x"), Cut, composer),
        KeyBinding::new(platform_key(os, "cmd-c", "ctrl-c"), Copy, composer),
        KeyBinding::new("enter", Send, composer),
        KeyBinding::new("shift-enter", Newline, composer),
    ]
}

impl Composer {
    fn previous_boundary(&self, offset: usize) -> usize {
        self.content
            .grapheme_indices(true)
            .rev()
            .find_map(|(index, _)| (index < offset).then_some(index))
            .unwrap_or(0)
    }

    fn next_boundary(&self, offset: usize) -> usize {
        self.content
            .grapheme_indices(true)
            .find_map(|(index, _)| (index > offset).then_some(index))
            .unwrap_or(self.content.len())
    }

    pub(super) fn move_to(&mut self, offset: usize, window: &Window, cx: &mut Context<Self>) {
        self.selected = offset..offset;
        self.reversed = false;
        window.notify_text_selection_changed(&self.focus);
        cx.notify();
    }

    pub(super) fn select_to(&mut self, offset: usize, window: &Window, cx: &mut Context<Self>) {
        if self.reversed {
            self.selected.start = offset;
        } else {
            self.selected.end = offset;
        }
        if self.selected.end < self.selected.start {
            self.reversed = !self.reversed;
            self.selected = self.selected.end..self.selected.start;
        }
        window.notify_text_selection_changed(&self.focus);
        cx.notify();
    }

    fn left(&mut self, _: &Left, window: &mut Window, cx: &mut Context<Self>) {
        let to = if self.selected.is_empty() {
            self.previous_boundary(self.caret())
        } else {
            self.selected.start
        };
        self.move_to(to, window, cx);
    }

    fn right(&mut self, _: &Right, window: &mut Window, cx: &mut Context<Self>) {
        let to = if self.selected.is_empty() {
            self.next_boundary(self.caret())
        } else {
            self.selected.end
        };
        self.move_to(to, window, cx);
    }

    fn select_left(&mut self, _: &SelectLeft, window: &mut Window, cx: &mut Context<Self>) {
        self.select_to(self.previous_boundary(self.caret()), window, cx);
    }

    fn select_right(&mut self, _: &SelectRight, window: &mut Window, cx: &mut Context<Self>) {
        self.select_to(self.next_boundary(self.caret()), window, cx);
    }

    fn select_all(&mut self, _: &SelectAll, window: &mut Window, cx: &mut Context<Self>) {
        self.move_to(0, window, cx);
        self.select_to(self.content.len(), window, cx);
    }

    fn home(&mut self, _: &Home, window: &mut Window, cx: &mut Context<Self>) {
        self.move_to(0, window, cx);
    }

    fn end(&mut self, _: &End, window: &mut Window, cx: &mut Context<Self>) {
        self.move_to(self.content.len(), window, cx);
    }

    fn backspace(&mut self, _: &Backspace, window: &mut Window, cx: &mut Context<Self>) {
        if self.selected.is_empty() {
            let caret = self.caret();
            self.selected = self.previous_boundary(caret)..caret;
        }
        self.replace(self.selected.clone(), "", window, cx);
    }

    fn delete(&mut self, _: &Delete, window: &mut Window, cx: &mut Context<Self>) {
        if self.selected.is_empty() {
            let caret = self.caret();
            self.selected = caret..self.next_boundary(caret);
        }
        self.replace(self.selected.clone(), "", window, cx);
    }

    fn paste(&mut self, _: &Paste, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(text) = cx.read_from_clipboard().and_then(|item| item.text()) {
            self.replace(self.selected.clone(), &text, window, cx);
        }
    }

    fn copy(&mut self, _: &Copy, _: &mut Window, cx: &mut Context<Self>) {
        if !self.selected.is_empty() {
            let text = self.content[self.selected.clone()].to_owned();
            cx.write_to_clipboard(ClipboardItem::new_string(text));
        }
    }

    fn cut(&mut self, _: &Cut, window: &mut Window, cx: &mut Context<Self>) {
        if !self.selected.is_empty() {
            let text = self.content[self.selected.clone()].to_owned();
            cx.write_to_clipboard(ClipboardItem::new_string(text));
            self.replace(self.selected.clone(), "", window, cx);
        }
    }

    fn send(&mut self, _: &Send, window: &mut Window, cx: &mut Context<Self>) {
        self.submit(window, cx);
    }

    fn newline(&mut self, _: &Newline, window: &mut Window, cx: &mut Context<Self>) {
        self.replace(self.selected.clone(), "\n", window, cx);
    }

    fn mouse_down(&mut self, event: &MouseDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        self.selecting = true;
        window.focus(&self.focus, cx);
        window.request_virtual_keyboard();
        let offset = self.offset_at(event.position);
        if event.modifiers.shift {
            self.select_to(offset, window, cx);
        } else {
            self.move_to(offset, window, cx);
        }
    }

    fn mouse_up(&mut self, _: &MouseUpEvent, _: &mut Window, _: &mut Context<Self>) {
        self.selecting = false;
    }

    fn mouse_move(&mut self, event: &MouseMoveEvent, window: &mut Window, cx: &mut Context<Self>) {
        if self.selecting {
            self.select_to(self.offset_at(event.position), window, cx);
        }
    }
}

/// Registers the composer's key and pointer handlers on its element.
pub(super) trait WithEditing {
    fn with_editing(self, cx: &mut Context<Composer>) -> Self;
}

impl WithEditing for Stateful<Div> {
    fn with_editing(self, cx: &mut Context<Composer>) -> Self {
        self.on_action(cx.listener(Composer::backspace))
            .on_action(cx.listener(Composer::delete))
            .on_action(cx.listener(Composer::left))
            .on_action(cx.listener(Composer::right))
            .on_action(cx.listener(Composer::select_left))
            .on_action(cx.listener(Composer::select_right))
            .on_action(cx.listener(Composer::select_all))
            .on_action(cx.listener(Composer::home))
            .on_action(cx.listener(Composer::end))
            .on_action(cx.listener(Composer::paste))
            .on_action(cx.listener(Composer::cut))
            .on_action(cx.listener(Composer::copy))
            .on_action(cx.listener(Composer::send))
            .on_action(cx.listener(Composer::newline))
            .on_mouse_down(MouseButton::Left, cx.listener(Composer::mouse_down))
            .on_mouse_up(MouseButton::Left, cx.listener(Composer::mouse_up))
            .on_mouse_up_out(MouseButton::Left, cx.listener(Composer::mouse_up))
            .on_mouse_move(cx.listener(Composer::mouse_move))
    }
}
