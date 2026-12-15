//! Themes (ADR 0011): typed design tokens in a JSON file, never CSS. A theme file may
//! leave out roles and settings; resolved against the built-in theme of its scheme
//! it becomes a [`Theme`], complete, which is all a shell ever draws with. The format
//! is that of `docs/themes.md`, and the built-in themes are the files the Electron
//! client ships.
//!
//! This reads the built-in themes only. Importing a person's own file also needs
//! the rules for its id, name and font names and the contrast report, which are not
//! here yet.

mod builtin;
pub mod color;
mod document;
mod resolve;
pub mod roles;

use serde::Deserialize;

pub use builtin::Library;
pub use color::Color;
pub use roles::{Palette, Role};

/// The version of the theme format this build reads.
pub const FORMAT: u32 = 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Scheme {
    Dark,
    Light,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Density {
    Cozy,
    Compact,
}

/// Font family names, most preferred first; generic families such as `sans-serif` too.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Fonts {
    pub ui: Vec<String>,
    pub code: Vec<String>,
}

/// Text sizes in rem, growing from `xs` to `xl`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TypeScale {
    pub xs: f32,
    pub sm: f32,
    pub md: f32,
    pub lg: f32,
    pub xl: f32,
}

/// Corner radii in pixels.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Radii {
    pub sm: u8,
    pub md: u8,
    pub lg: u8,
}

/// A complete, checked theme.
#[derive(Clone, Debug, PartialEq)]
pub struct Theme {
    /// Lower-case letters, digits and hyphens; it names the theme's file.
    pub id: String,
    pub name: String,
    pub scheme: Scheme,
    pub author: Option<String>,
    /// Where its colours come from and their license, for themes based on others.
    pub credit: Option<String>,
    pub colors: Palette,
    pub fonts: Fonts,
    pub sizes: TypeScale,
    pub density: Density,
    pub radii: Radii,
}

/// The complete theme of each scheme, which other themes of that scheme resolve
/// against.
#[derive(Clone, Debug)]
pub struct BaseThemes {
    pub dark: Theme,
    pub light: Theme,
}

impl BaseThemes {
    fn of(&self, scheme: Scheme) -> &Theme {
        match scheme {
            Scheme::Dark => &self.dark,
            Scheme::Light => &self.light,
        }
    }
}

/// Why a theme file is refused. It names the key, as `colors.text.normal`, and says
/// what that key takes.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum ThemeError {
    #[error("Not a theme file: {0}")]
    Document(String),
    #[error("{key}: {problem}")]
    Invalid { key: String, problem: String },
    #[error("Built-in theme {id}: {source}")]
    BuiltIn {
        id: &'static str,
        source: Box<ThemeError>,
    },
}

impl ThemeError {
    fn invalid(key: impl Into<String>, problem: impl Into<String>) -> Self {
        Self::Invalid {
            key: key.into(),
            problem: problem.into(),
        }
    }
}

impl Theme {
    /// The theme `text` describes. What it leaves out comes from the theme of its
    /// scheme in `bases`; without `bases` it must leave nothing out, as a base theme
    /// itself must.
    ///
    /// # Errors
    ///
    /// When `text` is not JSON of the theme format, has a key the format does not
    /// know, or gives a key a value it does not take.
    pub fn parse(text: &str, bases: Option<&BaseThemes>) -> Result<Self, ThemeError> {
        let document: document::Document =
            serde_json::from_str(text).map_err(|error| ThemeError::Document(error.to_string()))?;
        if document.format != FORMAT {
            return Err(ThemeError::invalid(
                "format",
                format!("this build reads format {FORMAT}"),
            ));
        }
        let base = bases.map(|bases| bases.of(document.scheme));
        Ok(Self {
            colors: resolve::colors(&document.colors, base)?,
            fonts: resolve::fonts(document.fonts, base)?,
            sizes: resolve::sizes(&document.sizes, base)?,
            density: resolve::or_base("density", document.density, base.map(|base| base.density))?,
            radii: resolve::radii(&document.radii, base)?,
            id: document.id,
            name: document.name,
            scheme: document.scheme,
            author: document.author,
            credit: document.credit,
        })
    }
}

#[cfg(test)]
mod tests;
