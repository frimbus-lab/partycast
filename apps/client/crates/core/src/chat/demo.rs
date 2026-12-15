//! The demo channel's generated messages: plain data that exercises every node of the
//! message formatting (`docs/spec/chat.md` §6), with Portuguese, right-to-left text,
//! emoji and long lines. Deterministic from a seed; nothing here reads a clock.

use partycast_protocol::markdown;

use super::random::Seeded;
use super::{Member, Message};

/// The member id of the person using the app, who writes as "You".
pub const YOU: u64 = 1;

/// When the first demo message was written: 2026-01-01 00:00:00 UTC.
pub const FIRST_MESSAGE_AT: u64 = 1_767_225_600;

/// The demo channel's members. Their names cover accents, right-to-left script and
/// a combining character, so name rendering is exercised as well.
pub fn members() -> Vec<Member> {
    [
        (YOU, "You"),
        (2, "Ana Beatriz"),
        (3, "João Pedro"),
        (4, "Maria Clara"),
        (5, "Luís Gustavo"),
        (6, "Yasmin"),
        (7, "Kenji 健二"),
        (8, "مريم"),
        (9, "Zoë"),
        (10, "Thiago"),
    ]
    .into_iter()
    .map(|(id, name)| Member {
        id,
        name: name.to_owned(),
    })
    .collect()
}

/// What a template may refer to: another member to mention and the message's time.
struct Scene {
    other: u64,
    at: u64,
}

type Template = fn(&Scene) -> String;

/// One template per kind of content. Message `i` of a channel uses template
/// `(i + offset) % TEMPLATES.len()`, so every run of that many messages shows each.
const TEMPLATES: [Template; 16] = [
    |_| "Bom dia, pessoal! Alguém joga hoje à noite? Eu levo o pão de queijo.".to_owned(),
    |_| "Isso é **muito** bom, mas *não* exagera. E _isto_ também é itálico.".to_owned(),
    |s| {
        format!(
            "~~Cancelado~~ remarcado para <t:{}:f>, combinado?",
            s.at + 86_400
        )
    },
    |_| "Spoiler do episódio: ||o **João** é o vilão|| e ninguém percebeu.".to_owned(),
    |_| "Usa `cargo run --release`, fica bem mais rápido que `cargo run`.".to_owned(),
    |_| "```rust\nfn main() {\n    println!(\"olá, mundo\");\n}\n```".to_owned(),
    |_| "> Quem chegar primeiro abre a sala.\n> E avisa no grupo.\nConcordo com isso.".to_owned(),
    |_| {
        "Olha isso: https://partycast.example/notas?id=42 (muito bom) e https://example.org/a_(b)"
            .to_owned()
    },
    |s| {
        format!(
            "<@{}> você viu isso? E <@999> não é ninguém daqui.",
            s.other
        )
    },
    |_| "مرحبا بالجميع، كيف حالكم اليوم؟ שלום לכולם".to_owned(),
    |_| format!("Linha longa: {}", "palavra ".repeat(60).trim_end()),
    |_| "linha um\nlinha dois\nlinha três, com acentuação: ação, coração, avô, à toa".to_owned(),
    |_| "***Negrito e itálico*** e \\*escapado\\* e ||segredo com `código`||".to_owned(),
    |_| "Coração ❤️ família 👨‍👩‍👧 bandeira 🇧🇷 e mãos 👋🏽".to_owned(),
    |s| {
        format!(
            "Começa <t:{}:R>, às <t:{}:t> de <t:{}:D>.",
            s.at + 3_600,
            s.at,
            s.at
        )
    },
    |_| {
        format!(
            "```\nsem linguagem, linha muito longa: {}\n```",
            "x".repeat(200)
        )
    },
];

/// The number of templates, which is the run length that shows every kind of content.
pub const KINDS: usize = TEMPLATES.len();

/// `count` messages for the channel `members` describes, from `seed`.
pub fn messages(seed: u64, count: usize, members: &[Member]) -> Vec<Message> {
    let mut random = Seeded::new(seed);
    let offset = random.index(KINDS);
    let mut author = members[random.index(members.len())].id;
    let mut at = FIRST_MESSAGE_AT;
    (0..count)
        .map(|index| {
            let continues = random.chance(55);
            if !continues {
                author = members[random.index(members.len())].id;
            }
            at += if continues && random.chance(80) {
                10 + random.below(290)
            } else {
                600 + random.below(20_000)
            };
            let other = members[random.index(members.len())].id;
            let content = TEMPLATES[(index + offset) % KINDS](&Scene { other, at });
            message(index, author, at, content, members)
        })
        .collect()
}

/// A message as the server would store it: `mentions` are the ids its content
/// mentions that belong to members.
pub fn message(index: usize, author: u64, at: u64, content: String, members: &[Member]) -> Message {
    let mentions = markdown::mentions(&content)
        .into_iter()
        .filter(|id| members.iter().any(|member| member.id == *id))
        .collect();
    Message {
        id: u64::try_from(index).unwrap_or(u64::MAX).saturating_add(1),
        author,
        created_at: at,
        content,
        mentions,
    }
}
