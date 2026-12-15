//! `PartyCast` Client Rust, a developer preview (ADR 0039): the `PartyCast` client on
//! GPUI. This first build opens the shell and applies the built-in themes; it does
//! not connect to a server yet.

mod shell;
mod style;

use std::process::ExitCode;

use gpui::{
    App, Bounds, KeyBinding, TitlebarOptions, WindowBounds, WindowOptions, prelude::*, px, size,
};
use gpui_platform::application;
use partycast_client_core::PRODUCT_NAME;
use partycast_client_core::theme::Library;

use crate::shell::{FocusNext, FocusPrevious, Shell};

fn main() -> ExitCode {
    let library = match Library::built_in() {
        Ok(library) => library,
        Err(error) => {
            eprintln!("{PRODUCT_NAME}: {error}");
            return ExitCode::FAILURE;
        }
    };
    application().run(move |cx: &mut App| {
        cx.bind_keys([
            KeyBinding::new("tab", FocusNext, None),
            KeyBinding::new("shift-tab", FocusPrevious, None),
        ]);
        // Closing the window ends the preview; the tray comes with voice.
        cx.on_window_closed(|cx, _| {
            if cx.windows().is_empty() {
                cx.quit();
            }
        })
        .detach();
        cx.open_window(window_options(cx), |window, cx| {
            cx.new(|cx| Shell::new(library, window, cx))
        })
        .detach_and_log_err(cx);
        cx.activate(true);
    });
    ExitCode::SUCCESS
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
