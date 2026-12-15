//! The conversation view driven headlessly, by keyboard and pointer events GPUI
//! simulates. These do not exercise native input methods or screen readers; the
//! runbook (`docs/chat-spike.md`) covers those.

use gpui::{
    Bounds, Entity, EntityInputHandler, Modifiers, MouseButton, Pixels, TestAppContext,
    VisualTestContext, point, px,
};
use partycast_client_core::chat::SPOKEN_SPOILER;
use serde_json::Value;

use super::Conversation;
use crate::composer::Composer;
use crate::shell::Shell;
use crate::testing::open;

fn conversation(shell: &Entity<Shell>, cx: &VisualTestContext) -> Entity<Conversation> {
    shell.read_with(cx, |shell, _| shell.conversation().clone())
}

fn composer(shell: &Entity<Shell>, cx: &VisualTestContext) -> Entity<Composer> {
    let conversation = conversation(shell, cx);
    conversation.read_with(cx, |conversation, _| conversation.composer().clone())
}

fn messages(shell: &Entity<Shell>, cx: &VisualTestContext) -> Vec<String> {
    let conversation = conversation(shell, cx);
    conversation.read_with(cx, |conversation, _| {
        let messages = conversation.channel().messages();
        messages
            .iter()
            .map(|message| message.content.clone())
            .collect()
    })
}

/// Focuses the composer the way a person would: Shift+Tab from the window goes to
/// the last control, which is the composer.
fn focus_composer(shell: &Entity<Shell>, cx: &mut VisualTestContext) {
    cx.simulate_keystrokes("shift-tab");
    let composer = composer(shell, cx);
    let focused = cx.update(|window, cx| composer.read(cx).focus().is_focused(window));
    assert!(focused, "Shift+Tab from the window reaches the composer");
}

#[gpui::test]
async fn typing_and_pressing_enter_adds_a_message_and_shift_enter_a_line(cx: &mut TestAppContext) {
    let (shell, mut cx) = open(cx, 20).await;
    focus_composer(&shell, &mut cx);
    cx.simulate_input("Olá, **mundo**");
    cx.simulate_keystrokes("shift-enter");
    cx.simulate_input("coração e maçã");
    cx.simulate_keystrokes("enter");
    let sent = messages(&shell, &cx);
    assert_eq!(sent.len(), 21);
    assert_eq!(sent[20], "Olá, **mundo**\ncoração e maçã");
    let composer = composer(&shell, &cx);
    assert_eq!(
        composer.read_with(&cx, |composer, _| composer.content().to_owned()),
        ""
    );
    cx.simulate_keystrokes("enter");
    assert_eq!(
        messages(&shell, &cx).len(),
        21,
        "an empty composer sends nothing"
    );
}

#[gpui::test]
async fn a_dead_key_composes_one_letter_and_enter_while_composing_does_not_send(
    cx: &mut TestAppContext,
) {
    let (shell, mut cx) = open(cx, 5).await;
    focus_composer(&shell, &mut cx);
    let composer = composer(&shell, &cx);
    // What an input method sends for `~` then `a`: the tilde as marked text, then
    // the composed letter in its place.
    composer.update_in(&mut cx, |composer, window, cx| {
        composer.replace_and_mark_text_in_range(None, "~", Some(1..1), window, cx);
        assert_eq!(composer.marked_text_range(window, cx), Some(0..1));
        composer.replace_text_in_range(None, "ã", window, cx);
        assert_eq!(composer.marked_text_range(window, cx), None);
        composer.replace_and_mark_text_in_range(None, "´", Some(1..1), window, cx);
    });
    cx.simulate_keystrokes("enter");
    assert_eq!(
        messages(&shell, &cx).len(),
        5,
        "Enter committed the composition"
    );
    let content = composer.read_with(&cx, |composer, _| composer.content().to_owned());
    assert_eq!(content, "ã´");
}

/// The index of the newest demo message with a spoiler.
fn newest_with_spoiler(shell: &Entity<Shell>, cx: &VisualTestContext) -> usize {
    let contents = messages(shell, cx);
    contents
        .iter()
        .rposition(|content| content.contains("||"))
        .unwrap()
}

#[gpui::test]
async fn a_spoiler_is_revealed_with_the_keyboard(cx: &mut TestAppContext) {
    let (shell, mut cx) = open(cx, 40).await;
    let target = newest_with_spoiler(&shell, &cx);
    // From the window, Shift+Tab reaches the composer and again the list, which
    // starts on the newest message.
    cx.simulate_keystrokes("shift-tab shift-tab");
    for _ in target..39 {
        cx.simulate_keystrokes("up");
    }
    let conversation = conversation(&shell, &cx);
    let spoken = |cx: &mut VisualTestContext| {
        conversation.read_with(cx, |conversation, _| {
            conversation
                .channel()
                .spoken(target, &conversation.clock.times())
        })
    };
    assert!(spoken(&mut cx).contains(SPOKEN_SPOILER));
    cx.simulate_keystrokes("enter");
    assert!(!spoken(&mut cx).contains(SPOKEN_SPOILER));
}

/// Where block 0 of message `message` was drawn in the last frame.
fn block_bounds(
    conversation: &Entity<Conversation>,
    message: usize,
    cx: &VisualTestContext,
) -> Bounds<Pixels> {
    conversation.read_with(cx, |conversation, _| {
        let painted = conversation.painted.borrow();
        painted
            .iter()
            .find(|block| block.place == (message, 0))
            .unwrap()
            .bounds
    })
}

#[gpui::test]
async fn a_selection_dragged_across_messages_is_copied_as_text(cx: &mut TestAppContext) {
    let (shell, mut cx) = open(cx, 20).await;
    focus_composer(&shell, &mut cx);
    for line in ["primeira mensagem", "||segredo|| à vista"] {
        cx.simulate_input(line);
        cx.simulate_keystrokes("enter");
    }
    cx.run_until_parked();
    let conversation = conversation(&shell, &cx);
    let first = block_bounds(&conversation, 20, &cx);
    let second = block_bounds(&conversation, 21, &cx);
    let start = first.origin + point(px(0.5), px(1.0));
    let below_the_end = point(second.left(), second.bottom() + px(2.0));
    cx.simulate_mouse_down(start, MouseButton::Left, Modifiers::none());
    cx.simulate_mouse_move(below_the_end, MouseButton::Left, Modifiers::none());
    cx.simulate_mouse_up(below_the_end, MouseButton::Left, Modifiers::none());
    cx.simulate_keystrokes("secondary-c");
    let copied = cx.read_from_clipboard().and_then(|item| item.text());
    let expected = "primeira mensagem\n▒▒▒▒▒ à vista";
    assert_eq!(copied.as_deref(), Some(expected));
}

/// The nodes of the window's last accessibility tree.
fn accessibility_nodes(cx: &mut VisualTestContext) -> Vec<Value> {
    cx.simulate_accessibility_activation();
    cx.run_until_parked();
    let json = cx
        .update(|window, _| window.debug_a11y_tree_json())
        .unwrap();
    let tree: Value = serde_json::from_str(&json).unwrap();
    tree["nodes"]
        .as_object()
        .unwrap()
        .values()
        .cloned()
        .collect()
}

fn with_role<'a>(nodes: &'a [Value], role: &str) -> Vec<&'a Value> {
    nodes
        .iter()
        .filter(|node| node["aria"]["role"] == role)
        .collect()
}

#[gpui::test]
async fn a_screen_reader_finds_a_named_list_of_messages_and_a_named_composer(
    cx: &mut TestAppContext,
) {
    let (shell, mut cx) = open(cx, 30).await;
    let nodes = accessibility_nodes(&mut cx);
    let lists = with_role(&nodes, "List");
    assert!(
        lists
            .iter()
            .any(|list| list["aria"]["label"] == "Messages in Demo channel")
    );
    let conversation = conversation(&shell, &cx);
    let newest = conversation.read_with(&cx, |conversation, _| {
        conversation
            .channel()
            .spoken(29, &conversation.clock.times())
    });
    let items = with_role(&nodes, "ListItem");
    assert!(
        items
            .iter()
            .any(|item| item["aria"]["label"] == newest.as_str())
    );
    assert!(items.iter().all(|item| item["aria"]["size_of_set"] == 30));
    let inputs = with_role(&nodes, "MultilineTextInput");
    assert_eq!(inputs.len(), 1);
    assert_eq!(inputs[0]["aria"]["label"], "Message Demo channel");
}

fn painted_messages(conversation: &Entity<Conversation>, cx: &VisualTestContext) -> Vec<usize> {
    conversation.read_with(cx, |conversation, _| {
        let painted = conversation.painted.borrow();
        painted.iter().map(|block| block.place.0).collect()
    })
}

#[gpui::test]
async fn the_list_starts_at_the_newest_message_and_keeps_its_place_on_resize(
    cx: &mut TestAppContext,
) {
    let (shell, mut cx) = open(cx, 300).await;
    let conversation = conversation(&shell, &cx);
    assert!(painted_messages(&conversation, &cx).contains(&299));
    cx.simulate_keystrokes("shift-tab shift-tab");
    for _ in 0..12 {
        cx.simulate_keystrokes("pageup");
    }
    let top = |cx: &mut VisualTestContext| {
        conversation.read_with(cx, |conversation, _| {
            conversation.list.logical_scroll_top().item_ix
        })
    };
    let before = top(&mut cx);
    assert!(painted_messages(&conversation, &cx).contains(&179));
    for width in [640.0, 1400.0] {
        cx.simulate_resize(gpui::size(px(width), px(700.0)));
        cx.run_until_parked();
        assert_eq!(top(&mut cx), before, "at {width} pixels wide");
        assert!(painted_messages(&conversation, &cx).contains(&179));
    }
}

#[gpui::test]
async fn the_composer_exposes_its_text_as_lines_for_a_screen_reader(cx: &mut TestAppContext) {
    let (shell, mut cx) = open(cx, 3).await;
    focus_composer(&shell, &mut cx);
    cx.simulate_input("bom dia");
    cx.simulate_keystrokes("shift-enter");
    cx.simulate_input("ação");
    let nodes = accessibility_nodes(&mut cx);
    let runs: Vec<&str> = with_role(&nodes, "TextRun")
        .iter()
        .filter_map(|run| run["aria"]["value"].as_str())
        .collect();
    assert_eq!(runs, ["bom dia\n", "ação"]);
    let inputs = with_role(&nodes, "MultilineTextInput");
    assert_eq!(inputs[0]["aria"]["value"], "bom dia\nação");
}
