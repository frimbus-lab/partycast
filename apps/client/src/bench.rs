//! `--bench-scroll`: once the window has drawn, scroll the demo list from its first
//! message to its last over a fixed number of frames, write how long the frames
//! took to `chat-bench-<UTC time>.json` in the working directory, and quit. It runs
//! on the owner's computers; nothing asserts on its numbers.

use std::time::{Duration, Instant};

use gpui::{App, Entity, ListOffset, Window, px};
use partycast_client_core::bench::{Report, file_name};

use crate::chat::Conversation;

/// Frames the scroll takes from the first message to the last.
const FRAMES: usize = 600;

struct Run {
    started: Instant,
    frames: Vec<Duration>,
    conversation: Entity<Conversation>,
}

/// Starts the benchmark; `started` is when the process started.
pub fn start(started: Instant, conversation: Entity<Conversation>, window: &mut Window) {
    let run = Run {
        started,
        frames: Vec::with_capacity(FRAMES + 1),
        conversation,
    };
    next_frame(run, window);
}

/// Records a frame, then scrolls one step further, until the last message is in view.
fn next_frame(mut run: Run, window: &mut Window) {
    window.on_next_frame(move |window, cx| {
        run.frames.push(run.started.elapsed());
        let frame = run.frames.len();
        let count = run.conversation.read(cx).channel().len();
        if frame > FRAMES {
            finish(&run, count, cx);
            return;
        }
        let item_ix = count * frame / FRAMES;
        run.conversation
            .read(cx)
            .list_state()
            .scroll_to(ListOffset {
                item_ix,
                offset_in_item: px(0.0),
            });
        window.refresh();
        next_frame(run, window);
    });
}

fn finish(run: &Run, count: usize, cx: &mut App) {
    let first = run.frames.first().copied().unwrap_or_default();
    let report = Report::new(count, first, &run.frames);
    let name = file_name(jiff::Timestamp::now().as_second());
    let written = serde_json::to_string_pretty(&report)
        .map_err(std::io::Error::other)
        .and_then(|json| std::fs::write(&name, json));
    match written {
        Ok(()) => println!("Wrote {name}"),
        Err(error) => eprintln!("Could not write {name}: {error}"),
    }
    cx.quit();
}
