//! The landing page's languages, negotiated from `Accept-Language`.

/// A language the landing page is written in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Locale {
    En,
    PtBr,
}

impl Locale {
    #[cfg(test)]
    pub const ALL: [Self; 2] = [Self::En, Self::PtBr];

    /// The BCP 47 tag, for the page's `lang` attribute.
    pub const fn tag(self) -> &'static str {
        match self {
            Self::En => "en",
            Self::PtBr => "pt-BR",
        }
    }

    /// The text for `key`, or `None` if the page has no such text.
    pub fn text(self, key: &str) -> Option<&'static str> {
        let table = match self {
            Self::En => EN,
            Self::PtBr => PT_BR,
        };
        table
            .iter()
            .find_map(|&(name, text)| (name == key).then_some(text))
    }

    /// The locale for a language range such as `pt-BR`, `en` or `*`. Any
    /// Portuguese gets Brazilian Portuguese.
    fn matching(range: &str) -> Option<Self> {
        let primary = range.split('-').next()?;
        if primary.eq_ignore_ascii_case("en") {
            Some(Self::En)
        } else if primary.eq_ignore_ascii_case("pt") {
            Some(Self::PtBr)
        } else {
            None
        }
    }
}

/// The supported locale the client prefers most (RFC 9110 §12.5.4), or
/// English. Of equally preferred locales the first listed wins; malformed
/// entries are skipped.
pub fn negotiate(accept_language: Option<&str>) -> Locale {
    let mut best: Option<(u16, Locale)> = None;
    for entry in accept_language.unwrap_or_default().split(',') {
        let mut parts = entry.split(';');
        let range = parts.next().unwrap_or_default().trim();
        let weight = parts
            .map(str::trim)
            .find_map(|parameter| {
                parameter
                    .strip_prefix("q=")
                    .or(parameter.strip_prefix("Q="))
            })
            .map_or(Some(1000), quality);
        if let (Some(weight), Some(locale)) = (weight, Locale::matching(range))
            && weight > 0
            && best.is_none_or(|(top, _)| weight > top)
        {
            best = Some((weight, locale));
        }
    }
    best.map_or(Locale::En, |(_, locale)| locale)
}

/// A `q` value in thousandths: `0` to `1` with up to three decimals.
fn quality(value: &str) -> Option<u16> {
    let (whole, fraction) = value.split_once('.').unwrap_or((value, ""));
    if fraction.len() > 3 || !fraction.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let thousandths: u16 = format!("{fraction:0<3}").parse().ok()?;
    match whole {
        "0" => Some(thousandths),
        "1" if thousandths == 0 => Some(1000),
        _ => None,
    }
}

const EN: &[(&str, &str)] = &[
    ("invited", "You’re invited to join"),
    (
        "lede",
        "Talk, chat and stream your games with this community on PartyCast.",
    ),
    ("open", "Open in PartyCast"),
    (
        "broken",
        "This link is incomplete: the part after # is missing or changed. \
         Ask whoever invited you to send the whole link again.",
    ),
    (
        "noscript",
        "Opening the app from this page needs JavaScript. Install PartyCast \
         below, then paste this page’s full address into the app.",
    ),
    ("get_app", "New to PartyCast?"),
    (
        "get_app_hint",
        "Install the app, then come back here and open the invitation.",
    ),
    ("detected", "Your system"),
    ("have_app", "Already have the app?"),
    ("paste", "Paste this link into PartyCast to join."),
    ("link_label", "Invitation link"),
    ("copy", "Copy"),
    ("copied", "Link copied."),
    (
        "copy_failed",
        "The link is selected: copy it with Ctrl+C or ⌘C.",
    ),
    (
        "footer",
        "PartyCast is free and open source. This page loads nothing from other sites.",
    ),
    ("recovery_invited", "Recover your membership of"),
    (
        "recovery_lede",
        "An admin of this community made this link so you can use it again on this \
         computer, as the member you were.",
    ),
    (
        "recovery_broken",
        "This link is incomplete: the part after # is missing or changed. \
         Ask the admin who made it to send the whole link again.",
    ),
    (
        "recovery_get_app_hint",
        "Install the app, then come back here and open the link.",
    ),
    (
        "recovery_paste",
        "Paste this link into PartyCast to recover your membership.",
    ),
    ("recovery_link_label", "Recovery link"),
    ("not_found_title", "This isn’t an invitation link"),
    (
        "not_found_body",
        "The address is incomplete or mistyped. Ask whoever invited you to send \
         the whole link again.",
    ),
];

const PT_BR: &[(&str, &str)] = &[
    ("invited", "Você recebeu um convite para"),
    (
        "lede",
        "Converse por voz e texto e transmita seus jogos com esta comunidade no PartyCast.",
    ),
    ("open", "Abrir no PartyCast"),
    (
        "broken",
        "Este link está incompleto: a parte depois do # está faltando ou foi \
         alterada. Peça a quem convidou você para enviar o link inteiro de novo.",
    ),
    (
        "noscript",
        "Abrir o app por esta página precisa de JavaScript. Instale o PartyCast \
         abaixo e depois cole no app o endereço completo desta página.",
    ),
    ("get_app", "Primeira vez no PartyCast?"),
    (
        "get_app_hint",
        "Instale o app e depois volte aqui para abrir o convite.",
    ),
    ("detected", "Seu sistema"),
    ("have_app", "Já tem o app?"),
    ("paste", "Cole este link no PartyCast para entrar."),
    ("link_label", "Link do convite"),
    ("copy", "Copiar"),
    ("copied", "Link copiado."),
    (
        "copy_failed",
        "O link está selecionado: copie com Ctrl+C ou ⌘C.",
    ),
    (
        "footer",
        "O PartyCast é livre e de código aberto. Esta página não carrega nada de outros sites.",
    ),
    ("recovery_invited", "Recupere sua participação em"),
    (
        "recovery_lede",
        "Um administrador desta comunidade criou este link para você voltar a \
         usá-la neste computador, como o membro que você era.",
    ),
    (
        "recovery_broken",
        "Este link está incompleto: a parte depois do # está faltando ou foi \
         alterada. Peça ao administrador que o criou para enviar o link inteiro de novo.",
    ),
    (
        "recovery_get_app_hint",
        "Instale o app e depois volte aqui para abrir o link.",
    ),
    (
        "recovery_paste",
        "Cole este link no PartyCast para recuperar sua participação.",
    ),
    ("recovery_link_label", "Link de recuperação"),
    ("not_found_title", "Este não é um link de convite"),
    (
        "not_found_body",
        "O endereço está incompleto ou foi digitado errado. Peça a quem \
         convidou você para enviar o link inteiro de novo.",
    ),
];

#[cfg(test)]
mod tests;
