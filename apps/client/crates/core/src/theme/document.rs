//! A theme file as written: every role and setting may be left out, and a key the
//! format does not know is an error, so a theme can carry nothing but tokens.

use std::collections::BTreeMap;

use serde::Deserialize;

use super::{Density, Scheme};

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Document {
    /// Where editors find the JSON Schema; the app does not read it.
    #[serde(rename = "$schema")]
    _schema: Option<String>,
    pub format: u32,
    pub id: String,
    pub name: String,
    pub scheme: Scheme,
    pub author: Option<String>,
    pub credit: Option<String>,
    /// Colours by group and role, as written; `resolve` knows the roles.
    #[serde(default)]
    pub colors: BTreeMap<String, BTreeMap<String, String>>,
    #[serde(default)]
    pub fonts: FontsDocument,
    #[serde(default, rename = "type")]
    pub sizes: SizesDocument,
    pub density: Option<Density>,
    #[serde(default)]
    pub radii: RadiiDocument,
}

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct FontsDocument {
    pub ui: Option<Vec<String>>,
    pub code: Option<Vec<String>>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct SizesDocument {
    pub xs: Option<f32>,
    pub sm: Option<f32>,
    pub md: Option<f32>,
    pub lg: Option<f32>,
    pub xl: Option<f32>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RadiiDocument {
    pub sm: Option<u8>,
    pub md: Option<u8>,
    pub lg: Option<u8>,
}
