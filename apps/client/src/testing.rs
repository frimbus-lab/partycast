//! What the headless tests share: a window with the shell over a demo channel of a
//! given size, at a fixed time in UTC, and a key press that GPUI sees whole.

use gpui::{
    AppContext, Entity, KeyUpEvent, Keystroke, TestAppContext, VisualTestContext, WindowOptions,
};
use jiff::tz::TimeZone;
use partycast_client_core::chat::Channel;
use partycast_client_core::chat::demo::FIRST_MESSAGE_AT;
use partycast_client_core::theme::Library;

use crate::chat::Clock;
use crate::shell::{Shell, bindings};

/// The seed of the tests' demo channel.
pub const SEED: u64 = 7;

/// The shell in a test window, over `messages` demo messages from [`SEED`].
pub async fn open(cx: &mut TestAppContext, messages: usize) -> (Entity<Shell>, VisualTestContext) {
    cx.update(|cx| cx.bind_keys(bindings(cx.platform_info().os)));
    let library = Library::built_in().unwrap();
    let channel = Channel::demo(SEED, messages);
    let now = i64::try_from(FIRST_MESSAGE_AT).unwrap() + 30 * 86_400;
    let clock = Clock::fixed(TimeZone::UTC, now);
    let window = cx
        .update(|cx| {
            cx.open_window(WindowOptions::default(), |window, cx| {
                cx.new(|cx| Shell::new(library, channel, clock, window, cx))
            })
        })
        .await
        .unwrap();
    let mut cx = VisualTestContext::from_window(window.into(), cx);
    let shell = window.root(&mut cx).unwrap();
    cx.run_until_parked();
    (shell, cx)
}

/// A key pressed and let go: GPUI clicks the focused control when the key comes up.
pub fn press(cx: &mut VisualTestContext, key: &'static str) {
    cx.simulate_keystrokes(key);
    cx.simulate_event(KeyUpEvent {
        keystroke: Keystroke::parse(key).unwrap(),
    });
}
