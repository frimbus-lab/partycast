//! The built-in themes: the files in `apps/desktop/themes`, compiled in and checked
//! like any other theme. `PartyCast` Dark and Light are complete, so they are the base
//! the other themes of their scheme resolve against.

use super::{BaseThemes, Theme, ThemeError};

macro_rules! files {
    ($($id:literal),+ $(,)?) => {
        &[$(($id, include_str!(concat!("../../../../../desktop/themes/", $id, ".json")))),+]
    };
}

/// `PartyCast`'s own themes first, then the rest by name.
const FILES: &[(&str, &str)] = files![
    "partycast-classic",
    "partycast-dark",
    "partycast-light",
    "high-contrast",
    "catppuccin-latte",
    "catppuccin-mocha",
    "nord",
    "one-dark",
    "one-light",
    "rose-pine",
    "rose-pine-dawn",
    "solarized-dark",
    "solarized-light",
    "tokyo-night",
    "tokyo-night-day",
];

/// The themes a person can choose from.
#[derive(Clone, Debug)]
pub struct Library {
    themes: Vec<Theme>,
}

impl Library {
    /// The built-in themes, in the order they are offered.
    ///
    /// # Errors
    ///
    /// When a built-in file does not check out, which stops the app and its tests,
    /// so none ships broken.
    pub fn built_in() -> Result<Self, ThemeError> {
        let bases = BaseThemes {
            dark: base("partycast-dark")?,
            light: base("partycast-light")?,
        };
        let themes = FILES
            .iter()
            .map(|&(id, text)| built_in(id, Theme::parse(text, Some(&bases))))
            .collect::<Result<_, _>>()?;
        Ok(Self { themes })
    }

    pub fn themes(&self) -> &[Theme] {
        &self.themes
    }

    /// The theme a new install starts with: the first, `PartyCast` Classic. A library
    /// is never empty.
    pub fn default_theme(&self) -> &Theme {
        &self.themes[0]
    }
}

fn base(id: &'static str) -> Result<Theme, ThemeError> {
    let text = FILES
        .iter()
        .find(|(file, _)| *file == id)
        .map(|(_, text)| *text);
    built_in(id, Theme::parse(text.unwrap_or_default(), None))
}

/// `parsed`, which must be the theme the file `id` is named after.
fn built_in(id: &'static str, parsed: Result<Theme, ThemeError>) -> Result<Theme, ThemeError> {
    let wrap = |source| ThemeError::BuiltIn {
        id,
        source: Box::new(source),
    };
    let theme = parsed.map_err(wrap)?;
    if theme.id == id {
        Ok(theme)
    } else {
        Err(wrap(ThemeError::invalid("id", "the name of its file")))
    }
}
