//! A theme file resolved into a complete theme: what it leaves out comes from the
//! base theme of its scheme, or, for a role added later that inherits another, from
//! that role in the same theme. So a theme written for an older version keeps working
//! as roles are added (ADR 0011).

use std::collections::{BTreeMap, HashMap};

use super::document::{FontsDocument, RadiiDocument, SizesDocument};
use super::{Color, Fonts, Palette, Radii, Role, Theme, ThemeError, TypeScale};

const COLOR_RULE: &str = "a colour: #rrggbb, #rgb or rgb(r, g, b)";
const MISSING_RULE: &str = "a base theme sets everything";

/// Each text size's name and the rem it may take, smallest first.
const SIZE_RULES: [(&str, f32, f32); 5] = [
    ("xs", 0.6, 1.0),
    ("sm", 0.7, 1.1),
    ("md", 0.8, 1.3),
    ("lg", 1.0, 1.8),
    ("xl", 1.4, 3.0),
];

/// Each radius's name and the most pixels it may take.
const RADIUS_RULES: [(&str, u8); 3] = [("sm", 12), ("md", 20), ("lg", 32)];

/// A font list holds one to this many families.
const MAX_FAMILIES: usize = 8;

/// `written`, or the base theme's value, or an error that names `key`.
pub(super) fn or_base<T>(key: &str, written: Option<T>, base: Option<T>) -> Result<T, ThemeError> {
    written
        .or(base)
        .ok_or_else(|| ThemeError::invalid(key, MISSING_RULE))
}

pub(super) fn colors(
    written: &BTreeMap<String, BTreeMap<String, String>>,
    base: Option<&Theme>,
) -> Result<Palette, ThemeError> {
    let written = written_colors(written)?;
    let own = |role: Role| written.get(&role).copied();
    // A role that inherits takes the other role's value in this theme, not the base's.
    let settled = |role: Role| match role.inherits() {
        Some(from) => own(role).or_else(|| own(from).or(base.map(|base| base.colors.get(from)))),
        None => own(role).or(base.map(|base| base.colors.get(role))),
    };
    Palette::from_fn(settled)
        .map_err(|role| ThemeError::invalid(format!("colors.{}", role.path()), MISSING_RULE))
}

fn written_colors(
    written: &BTreeMap<String, BTreeMap<String, String>>,
) -> Result<HashMap<Role, Color>, ThemeError> {
    let mut colors = HashMap::new();
    for (group, roles) in written {
        if !Role::ALL.iter().any(|role| role.group() == group) {
            return Err(ThemeError::invalid(
                "colors",
                format!("unknown key {group}"),
            ));
        }
        for (name, text) in roles {
            let key = format!("colors.{group}");
            let role = Role::find(group, name)
                .ok_or_else(|| ThemeError::invalid(key, format!("unknown key {name}")))?;
            let color = written_color(text).ok_or_else(|| {
                ThemeError::invalid(format!("colors.{}", role.path()), COLOR_RULE)
            })?;
            colors.insert(role, color);
        }
    }
    Ok(colors)
}

/// A colour as a theme file may write it: exactly, with no space around it and
/// `rgb` in lower case.
fn written_color(text: &str) -> Option<Color> {
    let exact = text.trim() == text && (text.starts_with('#') || text.starts_with("rgb("));
    exact.then(|| Color::parse(text)).flatten()
}

pub(super) fn fonts(written: FontsDocument, base: Option<&Theme>) -> Result<Fonts, ThemeError> {
    let list = |key: &str, written: Option<Vec<String>>, base: Option<&Vec<String>>| {
        let families = or_base(key, written, base.cloned())?;
        if families.is_empty() || families.len() > MAX_FAMILIES {
            return Err(ThemeError::invalid(
                key,
                format!("1 to {MAX_FAMILIES} font families"),
            ));
        }
        Ok(families)
    };
    Ok(Fonts {
        ui: list("fonts.ui", written.ui, base.map(|base| &base.fonts.ui))?,
        code: list(
            "fonts.code",
            written.code,
            base.map(|base| &base.fonts.code),
        )?,
    })
}

pub(super) fn sizes(
    written: &SizesDocument,
    base: Option<&Theme>,
) -> Result<TypeScale, ThemeError> {
    let written = [written.xs, written.sm, written.md, written.lg, written.xl];
    let base = base
        .map(|base| base.sizes)
        .map(|s| [s.xs, s.sm, s.md, s.lg, s.xl]);
    let mut steps = [0.0; 5];
    for (index, (name, least, most)) in SIZE_RULES.into_iter().enumerate() {
        let key = format!("type.{name}");
        if written[index].is_some_and(|size| !(least..=most).contains(&size)) {
            return Err(ThemeError::invalid(key, format!("from {least} to {most}")));
        }
        steps[index] = or_base(&key, written[index], base.map(|base| base[index]))?;
    }
    if steps.windows(2).any(|pair| pair[1] <= pair[0]) {
        return Err(ThemeError::invalid(
            "type",
            "Text sizes must grow: xs < sm < md < lg < xl",
        ));
    }
    let [xs, sm, md, lg, xl] = steps;
    Ok(TypeScale { xs, sm, md, lg, xl })
}

pub(super) fn radii(written: &RadiiDocument, base: Option<&Theme>) -> Result<Radii, ThemeError> {
    let written = [written.sm, written.md, written.lg];
    let base = base.map(|base| base.radii).map(|r| [r.sm, r.md, r.lg]);
    let mut pixels = [0; 3];
    for (index, (name, most)) in RADIUS_RULES.into_iter().enumerate() {
        let key = format!("radii.{name}");
        if written[index].is_some_and(|radius| radius > most) {
            return Err(ThemeError::invalid(key, format!("from 0 to {most}")));
        }
        pixels[index] = or_base(&key, written[index], base.map(|base| base[index]))?;
    }
    let [sm, md, lg] = pixels;
    Ok(Radii { sm, md, lg })
}
