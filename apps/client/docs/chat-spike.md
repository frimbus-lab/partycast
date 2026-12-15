# Chat spike: what to check by hand

The chat spike (R0 spike 4 of `docs/research/rust-client-plan.md`) puts a demo
channel of 10,000 generated messages on the stage. Its headless tests cover the
logic, the keyboard, a drag across messages and the accessibility tree, but GPUI's
test helpers do not reach native input methods, real fonts, the GPU or screen
readers. This list is for a person at each of Windows, macOS and Linux.

## Get the build

1. Open the pull request, then **Checks**, then the **Client preview** run, then
   its **Summary** page. Under **Artifacts** download the zip for your system:
   - Windows: `partycast-client-rust-preview-windows-x64` (`partycast-client.exe`).
   - macOS (Apple silicon): `partycast-client-rust-preview-macos-arm64`. It is not
     signed: `xattr -d com.apple.quarantine partycast-client && chmod +x partycast-client`.
   - Linux: `partycast-client-rust-preview-linux-x64`; `chmod +x partycast-client`.
     It needs Wayland or X11 and a Vulkan or OpenGL driver.
2. Run it from a terminal, in a folder you can write to: `--bench-scroll` writes
   its report to the working directory.

Artifacts are kept for 14 days. Note your system, keyboard layout, display refresh
rate, processor and graphics card with your results.

## Checklist

Each step says what to do, then what a pass looks like.

1. **Start.** Run `partycast-client`. Pass: the window says "Demo channel:
   generated messages, nothing is sent", the list shows the newest messages at the
   bottom, and the theme list on the left still changes the colours.
2. **Scroll and resize.** Scroll with the wheel or trackpad from the bottom to the
   top and back. Then make the window much narrower and wider. Pass: no blank
   gaps, no jumps, no stutter you would notice in a browser; on resize the message
   at the top of the list stays at the top.
3. **Formatting.** Find one of each: bold, italic, struck-through text; a grey
   spoiler bar; inline code and a code block (code font, code background, the
   label `rust`); a quote with a bar on its left; an underlined link; a mention
   such as `@Ana Beatriz` on a highlighted background, while `<@999>` stays as
   written; times such as `2 January 2026 03:12`; an Arabic and Hebrew line laid
   out right to left; emoji (❤️, a family 👨‍👩‍👧, a flag 🇧🇷, a hand with skin
   tone 👋🏽). Pass: each looks like itself and nothing overlaps.
4. **Dead keys.** Click the composer at the bottom. With a Brazilian (ABNT2)
   layout, or US-International, type `~` then `a`, space, `´` then `e`, space, `ç`
   (ABNT2) or `´` then `c` (US-International), space, `^` then `o`, space, `` ` ``
   then `a`. Pass: the composer shows `ã é ç ô à` with no stray `~` or `´`. Press
   Shift+Enter, type `segunda linha`, press Enter. Pass: a message from "You"
   with both lines appears at the bottom and the composer is empty.
5. **Input method**, if one is installed (Windows: Microsoft IME for Japanese;
   macOS: Japanese Romaji; Linux: fcitx5 or IBus with Mozc or Pinyin). Type
   `nihongo`. Pass: the composing text is underlined; the candidate window opens
   next to the caret, not in a corner of the screen; choosing a candidate puts it
   in the composer; Enter while composing commits the text and does not send.
6. **Selection and copy.** Press inside one message and drag to the middle of a
   message three or four below; press Ctrl+C (Cmd+C on macOS); paste into a text
   editor. Pass: the highlight covers what you dragged over, and the pasted text
   is what the screen shows, one line per paragraph, quote or code block, with a
   hidden spoiler pasted as `▒▒▒▒▒`. Known limit: dragging past the top or
   bottom of the list does not scroll it; scroll with the wheel while dragging.
7. **Spoilers.** Click a grey bar. Pass: its text appears. Then by keyboard: Tab
   to the list, move with the Up arrow to a message with a bar, press Enter (or
   Space). Pass: that message's spoilers appear.
8. **Links.** Click a link. Pass: it opens in your default browser, and only
   after the click.
9. **Keyboard.** From a fresh start press Tab repeatedly. Pass: focus visibly
   goes through the theme choices, then the message list (a ring round the list
   and a bar beside the current message), then the composer; Shift+Tab goes
   back. In the list, Up, Down, Page Up, Page Down, Home and End move the current
   message and scroll to it. Known limit: links in messages cannot be reached
   with the keyboard yet.
10. **Screen reader.** NVDA or Narrator on Windows, VoiceOver on macOS (Cmd+F5),
    Orca on Linux. Tab to the list, then press Down a few times; Tab to the
    composer and type a word, then move the caret with Left and Right. Pass, and
    write down what is spoken for each: the list is announced as a list named
    "Messages in Demo channel"; each message as its author, time and text
    ("Ana Beatriz, 01/01/2026 00:12: Bom dia, pessoal!…"), with "(spoiler)" for
    a hidden spoiler; the composer as an editable multi-line field named "Message
    Demo channel" with what you typed. Expected gap: the reader may not speak the
    letters as the caret moves in the composer (see the pull request).
11. **Scroll benchmark.** Close the app and run `partycast-client --bench-scroll`.
    The list scrolls from the oldest message to the newest over 600 frames and
    the app closes. Send back the `chat-bench-<date>T<time>Z.json` it wrote, and
    the same with `--bench-scroll --demo-messages 100000`.
12. **Memory with 10,000 messages.** Start `partycast-client`, wait ten seconds,
    scroll to the top and back. Read the memory: Windows Task Manager, Details,
    `partycast-client.exe`, "Memory (active private working set)"; macOS Activity
    Monitor, Memory column; Linux `ps -o rss= -p "$(pgrep -n partycast-client)"`
    (kilobytes). Repeat with `--demo-messages 100000`. When the media probe's
    `measure` command exists, use it instead and send its file.

## What to send back

One line per step and system: step number, pass or fail, and what you saw or
heard when it failed, plus the benchmark files and the memory figures.
