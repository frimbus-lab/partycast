use jiff::tz::TimeZone;
use partycast_protocol::markdown::{self, Block as Tree, Inline, TimeStyle};
use proptest::prelude::*;

use super::demo::{self, FIRST_MESSAGE_AT, KINDS};
use super::{
    Block, BlockKind, Channel, GROUP_WINDOW_SECONDS, HIDDEN_SPOILER, Place, SPOKEN_SPOILER,
    Selection, SpanKind, Times,
};

/// UTC, one day after the first demo message.
fn times() -> Times {
    Times::new(
        TimeZone::UTC,
        i64::try_from(FIRST_MESSAGE_AT).unwrap() + 86_400,
    )
}

/// The names of the inline nodes in `nodes`, recursively.
fn inline_kinds(nodes: &[Inline], kinds: &mut Vec<&'static str>) {
    for node in nodes {
        let (kind, children) = match node {
            Inline::Text { .. } => ("text", None),
            Inline::LineBreak => ("lineBreak", None),
            Inline::Bold { children } => ("bold", Some(children)),
            Inline::Italic { children } => ("italic", Some(children)),
            Inline::Strikethrough { children } => ("strikethrough", Some(children)),
            Inline::Spoiler { children } => ("spoiler", Some(children)),
            Inline::Code { .. } => ("code", None),
            Inline::Link { .. } => ("link", None),
            Inline::Mention { .. } => ("mention", None),
            Inline::Time { .. } => ("time", None),
        };
        kinds.push(kind);
        if let Some(children) = children {
            inline_kinds(children, kinds);
        }
    }
}

fn node_kinds(content: &str) -> Vec<&'static str> {
    let mut kinds = Vec::new();
    for block in markdown::parse(content) {
        match block {
            Tree::Paragraph { children } => {
                kinds.push("paragraph");
                inline_kinds(&children, &mut kinds);
            }
            Tree::Quote { children } => {
                kinds.push("quote");
                inline_kinds(&children, &mut kinds);
            }
            Tree::CodeBlock { language, .. } => {
                kinds.push(if language.is_some() {
                    "codeBlock+language"
                } else {
                    "codeBlock"
                });
            }
        }
    }
    kinds
}

fn spans_cover_the_text(block: &Block) -> bool {
    let mut at = 0;
    block.spans.iter().all(|span| {
        let ok = span.range.start == at && span.range.end > span.range.start;
        at = span.range.end;
        ok
    }) && at == block.text.len()
}

proptest! {
    #[test]
    fn the_demo_is_the_same_for_the_same_seed(seed: u64, count in 0usize..300) {
        let first = Channel::demo(seed, count);
        let second = Channel::demo(seed, count);
        prop_assert_eq!(first.messages(), second.messages());
        prop_assert_eq!(first.len(), count);
    }

    #[test]
    fn the_demo_shows_every_node_in_any_run_of_templates(seed: u64, start in 0usize..50) {
        let channel = Channel::demo(seed, start + KINDS);
        let mut seen: Vec<&str> = channel.messages()[start..]
            .iter()
            .flat_map(|message| node_kinds(&message.content))
            .collect();
        seen.sort_unstable();
        seen.dedup();
        let every = [
            "bold", "code", "codeBlock", "codeBlock+language", "italic", "lineBreak", "link",
            "mention", "paragraph", "quote", "spoiler", "strikethrough", "text", "time",
        ];
        prop_assert_eq!(seen, every.to_vec());
    }

    #[test]
    fn every_demo_message_parses_into_blocks_that_cover_their_text(seed: u64) {
        let channel = Channel::demo(seed, KINDS * 2);
        for index in 0..channel.len() {
            let blocks = channel.blocks(index, &times());
            prop_assert!(!blocks.is_empty());
            for block in &blocks {
                prop_assert!(spans_cover_the_text(block), "{block:?}");
            }
        }
    }

    #[test]
    fn demo_times_only_grow_and_mentions_are_members(seed: u64) {
        let channel = Channel::demo(seed, 200);
        let members: Vec<u64> = demo::members().iter().map(|member| member.id).collect();
        for pair in channel.messages().windows(2) {
            prop_assert!(pair[0].created_at < pair[1].created_at);
        }
        for message in channel.messages() {
            prop_assert!(message.mentions.iter().all(|id| members.contains(id)));
        }
    }

    #[test]
    fn a_message_starts_a_group_exactly_when_the_rule_says(seed: u64) {
        let channel = Channel::demo(seed, 300);
        let messages = channel.messages();
        prop_assert!(channel.starts_group(0));
        for index in 1..messages.len() {
            let (previous, message) = (&messages[index - 1], &messages[index]);
            let joins = previous.author == message.author
                && message.created_at - previous.created_at <= GROUP_WINDOW_SECONDS;
            prop_assert_eq!(channel.starts_group(index), !joins);
        }
    }

    #[test]
    fn hidden_spoilers_never_reach_copied_or_spoken_text(secret in "[a-z]{12}") {
        let mut channel = Channel::demo(0, 0);
        let index = channel.send(&format!("antes ||{secret}|| depois"), FIRST_MESSAGE_AT).unwrap();
        let blocks = channel.blocks(index, &times());
        let copied = blocks[0].copy_text(0..blocks[0].text.len(), HIDDEN_SPOILER);
        prop_assert_eq!(copied, format!("antes {HIDDEN_SPOILER} depois"));
        let spoken = channel.spoken(index, &times());
        prop_assert!(!spoken.contains(&secret));
        let ending = format!("antes {SPOKEN_SPOILER} depois");
        prop_assert!(spoken.ends_with(&ending));
        channel.reveal(index, 0);
        prop_assert!(channel.spoken(index, &times()).contains(&secret));
    }

    #[test]
    fn a_selection_inside_one_block_copies_that_slice(
        text in "[a-zàãéçô][a-zàãéçô ]{0,39}",
        a in 0usize..40,
        b in 0usize..40,
    ) {
        let mut channel = Channel::demo(0, 0);
        let index = channel.send(&text, FIRST_MESSAGE_AT).unwrap();
        let shown = channel.blocks(index, &times())[0].text.clone();
        let boundary = |offset: usize| (0..=offset.min(shown.len())).rev().find(|at| shown.is_char_boundary(*at)).unwrap();
        let (a, b) = (boundary(a), boundary(b));
        let place = |offset| Place { message: index, block: 0, offset };
        let forward = Selection { anchor: place(a), head: place(b) };
        let backward = Selection { anchor: place(b), head: place(a) };
        let expected = shown[a.min(b)..a.max(b)].to_owned();
        prop_assert_eq!(channel.selected_text(&forward, &times()), expected.clone());
        prop_assert_eq!(channel.selected_text(&backward, &times()), expected);
    }

    #[test]
    fn a_selection_over_whole_messages_copies_each_block_on_its_own_line(
        seed: u64,
        first in 0usize..30,
        extra in 0usize..10,
    ) {
        let channel = Channel::demo(seed, 40);
        let last = first + extra;
        let blocks_of_last = channel.blocks(last, &times());
        let selection = Selection {
            anchor: Place { message: first, block: 0, offset: 0 },
            head: Place { message: last, block: blocks_of_last.len() - 1, offset: usize::MAX },
        };
        let expected: Vec<String> = (first..=last)
            .flat_map(|index| channel.blocks(index, &times()))
            .filter(|block| !block.text.is_empty())
            .map(|block| block.copy_text(0..block.text.len(), HIDDEN_SPOILER))
            .collect();
        prop_assert_eq!(channel.selected_text(&selection, &times()), expected.join("\n"));
    }
}

#[test]
fn time_tokens_are_shown_in_the_zone_given() {
    let times = times();
    let at = FIRST_MESSAGE_AT + 16 * 3600 + 20 * 60 + 30;
    assert_eq!(times.token(at, TimeStyle::ShortTime), "16:20");
    assert_eq!(times.token(at, TimeStyle::LongTime), "16:20:30");
    assert_eq!(times.token(at, TimeStyle::ShortDate), "01/01/2026");
    assert_eq!(times.token(at, TimeStyle::LongDate), "1 January 2026");
    assert_eq!(
        times.token(at, TimeStyle::ShortDateTime),
        "1 January 2026 16:20"
    );
    assert_eq!(
        times.token(at, TimeStyle::LongDateTime),
        "Thursday, 1 January 2026 16:20"
    );
    assert_eq!(times.token(at, TimeStyle::Relative), "7 hours ago");
    assert_eq!(
        times.token(FIRST_MESSAGE_AT + 2 * 86_400, TimeStyle::Relative),
        "in 1 day"
    );
    assert_eq!(
        times.token(999_999_999_999, TimeStyle::ShortTime),
        "<t:999999999999:t>"
    );
    let sao_paulo = Times::new(TimeZone::fixed(jiff::tz::offset(-3)), 0);
    assert_eq!(sao_paulo.token(at, TimeStyle::ShortTime), "13:20");
}

const EVERY_NODE: &str =
    "**b** *i* ~~s~~ `c` https://example.org <@2> <@999> <t:0:t>\n> quoted\n```rust\nlet x;\n```";

fn every_node_blocks() -> Vec<Block> {
    let mut channel = Channel::demo(0, 0);
    let index = channel.send(EVERY_NODE, FIRST_MESSAGE_AT).unwrap();
    channel.blocks(index, &times())
}

#[test]
fn every_block_gets_its_kind() {
    let kinds: Vec<_> = every_node_blocks()
        .into_iter()
        .map(|block| block.kind)
        .collect();
    let code = BlockKind::Code {
        language: Some("rust".to_owned()),
    };
    assert_eq!(kinds, [BlockKind::Paragraph, BlockKind::Quote, code]);
    assert_eq!(every_node_blocks()[2].text, "let x;");
}

#[test]
fn every_inline_node_gets_the_look_it_needs() {
    let paragraph = every_node_blocks().remove(0);
    let shown = "b i s c https://example.org @Ana Beatriz <@999> 00:00";
    assert_eq!(paragraph.text, shown);
    let look = |needle: &str| {
        let offset = paragraph.text.find(needle).unwrap();
        paragraph.span_at(offset).unwrap().clone()
    };
    assert!(look("b ").emphasis.bold);
    assert!(look("i ").emphasis.italic);
    assert!(look("s ").emphasis.strikethrough);
    assert_eq!(look("c ").kind, SpanKind::Code);
    let url = "https://example.org".to_owned();
    assert_eq!(look("https").kind, SpanKind::Link { url });
    assert_eq!(look("@Ana").kind, SpanKind::Mention);
    assert_eq!(look("<@999>").kind, SpanKind::Text);
    assert_eq!(look("00:00").kind, SpanKind::Time);
}

#[test]
fn whitespace_alone_is_not_sent() {
    let mut channel = Channel::demo(0, 3);
    assert_eq!(channel.send(" \n\t", FIRST_MESSAGE_AT), None);
    assert_eq!(channel.len(), 3);
    assert_eq!(channel.send("olá", FIRST_MESSAGE_AT), Some(3));
    assert_eq!(channel.name_of(channel.messages()[3].author), "You");
}

#[test]
fn revealing_every_spoiler_reports_whether_any_was_hidden() {
    let mut channel = Channel::demo(0, 0);
    let index = channel.send("||um|| e ||dois||", FIRST_MESSAGE_AT).unwrap();
    assert!(channel.reveal_all(index, &times()));
    assert!(!channel.reveal_all(index, &times()));
    let place = |offset| Place {
        message: index,
        block: 0,
        offset,
    };
    let everything = Selection {
        anchor: place(0),
        head: place(99),
    };
    assert_eq!(channel.selected_text(&everything, &times()), "um e dois");
}
