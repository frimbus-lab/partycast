//! `PartyCast` Client Rust, a developer preview (ADR 0039): the `PartyCast` client on
//! GPUI. This build opens the shell over a demo channel of generated messages; it
//! does not connect to a server yet.

mod bench;
mod chat;
mod composer;
mod shell;
mod style;
#[cfg(test)]
mod testing;
mod text;

use std::process::ExitCode;
use std::time::Instant;

use gpui::{App, Bounds, TitlebarOptions, WindowBounds, WindowOptions, prelude::*, px, size};
use gpui_platform::application;
use partycast_client_core::PRODUCT_NAME;
use partycast_client_core::chat::Channel;
use partycast_client_core::launch::Options;
use partycast_client_core::theme::Library;

use crate::chat::Clock;
use crate::shell::Shell;

/// The seed of the demo channel, so every run shows the same messages.
const DEMO_SEED: u64 = 2026;

fn main() -> ExitCode {
    let started = Instant::now();
    let options = match Options::parse(std::env::args().skip(1)) {
        Ok(options) => options,
        Err(error) => {
            eprintln!("{PRODUCT_NAME}: {error}");
            return ExitCode::FAILURE;
        }
    };
    let library = match Library::built_in() {
        Ok(library) => library,
        Err(error) => {
            eprintln!("{PRODUCT_NAME}: {error}");
            return ExitCode::FAILURE;
        }
    };
    application().run(move |cx: &mut App| launch(cx, library, options, started));
    ExitCode::SUCCESS
}

fn launch(cx: &mut App, library: Library, options: Options, started: Instant) {
    cx.bind_keys(shell::bindings(cx.platform_info().os));
    // Closing the window ends the preview; the tray comes with voice.
    cx.on_window_closed(|cx, _| {
        if cx.windows().is_empty() {
            cx.quit();
        }
    })
    .detach();
    let channel = Channel::demo(DEMO_SEED, options.demo_messages);
    let opening = cx.open_window(window_options(cx), |window, cx| {
        cx.new(|cx| Shell::new(library, channel, Clock::system(), window, cx))
    });
    cx.spawn(async move |cx| {
        let window = opening.await?;
        if options.bench_scroll {
            window.update(cx, |shell, window, _| {
                bench::start(started, shell.conversation().clone(), window);
            })?;
        }
        anyhow::Ok(())
    })
    .detach_and_log_err(cx);
    cx.activate(true);
}

fn window_options(cx: &App) -> WindowOptions {
    let bounds = Bounds::centered(None, size(px(1080.0), px(720.0)), cx);
    WindowOptions {
        window_bounds: Some(WindowBounds::Windowed(bounds)),
        window_min_size: Some(size(px(720.0), px(480.0))),
        titlebar: Some(TitlebarOptions {
            title: Some(format!("{PRODUCT_NAME} (developer preview)").into()),
            ..Default::default()
        }),
        app_id: Some("partycast-client-rust".to_owned()),
        ..Default::default()
    }
}
