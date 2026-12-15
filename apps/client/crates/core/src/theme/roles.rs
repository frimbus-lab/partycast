//! The colour roles of a theme, in one table: the names a theme file uses for them
//! and, for a role added after themes were first written, the role it takes its
//! value from when a theme leaves it out. `docs/themes.md` says what each colours.

use super::color::Color;

macro_rules! roles {
    ($($variant:ident = $group:literal, $name:literal $(, from $from:ident)?;)+) => {
        /// A colour role: one thing in the interface a theme gives a colour to.
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
        pub enum Role {
            $($variant,)+
        }

        impl Role {
            /// Every role, in the order of `docs/themes.md`.
            pub const ALL: &'static [Role] = &[$(Role::$variant,)+];

            /// The group a theme file puts this role under, such as `background`.
            pub const fn group(self) -> &'static str {
                match self {
                    $(Role::$variant => $group,)+
                }
            }

            /// The role's key inside its group, such as `sidebar`.
            pub const fn name(self) -> &'static str {
                match self {
                    $(Role::$variant => $name,)+
                }
            }

            /// The role whose value this one takes in a theme that leaves it out.
            pub const fn inherits(self) -> Option<Role> {
                match self {
                    $(Role::$variant => roles!(@from $($from)?),)+
                }
            }
        }
    };
    (@from) => { None };
    (@from $from:ident) => { Some(Role::$from) };
}

roles! {
    BackgroundApp = "background", "app";
    BackgroundSidebar = "background", "sidebar";
    BackgroundMain = "background", "main";
    BackgroundRaised = "background", "raised";
    BackgroundLine = "background", "line";
    BackgroundRail = "background", "rail", from BackgroundApp;
    BackgroundVideo = "background", "video";
    TextNormal = "text", "normal";
    TextMuted = "text", "muted";
    TextAccent = "text", "accent";
    TextOnAccent = "text", "onAccent";
    AccentFill = "accent", "fill";
    AccentIndicator = "accent", "indicator";
    AccentOnIndicator = "accent", "onIndicator";
    AccentFocus = "accent", "focus";
    AccentSoft = "accent", "soft", from BackgroundRaised;
    FieldBorder = "field", "border";
    StatusOnline = "status", "online";
    StatusDanger = "status", "danger";
    StatusDangerSurface = "status", "dangerSurface";
    StatusWarning = "status", "warning", from StatusDanger;
    StatusLive = "status", "live", from StatusDanger;
    MentionSurface = "mention", "surface";
    MentionMessage = "mention", "message";
    MentionHighlight = "mention", "highlight";
    PillBackground = "pill", "background";
    PillText = "pill", "text";
    CodeSurface = "code", "surface";
    CodeKeyword = "code", "keyword";
    CodeString = "code", "string";
    CodeNumber = "code", "number";
    CodeComment = "code", "comment";
    CodeTitle = "code", "title";
    CodeType = "code", "type";
    CodeAttribute = "code", "attribute";
    CodeMeta = "code", "meta";
    CodeAddition = "code", "addition";
    CodeDeletion = "code", "deletion";
    TitleBarBackground = "titleBar", "background";
    TitleBarSymbol = "titleBar", "symbol";
}

impl Role {
    /// The role as a theme's errors name it: `group.role`.
    pub fn path(self) -> String {
        format!("{}.{}", self.group(), self.name())
    }

    /// The role a theme file names with `group` and `name`.
    pub fn find(group: &str, name: &str) -> Option<Role> {
        Self::ALL
            .iter()
            .copied()
            .find(|role| role.group() == group && role.name() == name)
    }

    const fn index(self) -> usize {
        self as usize
    }
}

/// A colour for every role.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Palette([Color; Role::ALL.len()]);

impl Palette {
    /// The palette `color_of` gives; `None` for a role fails with that role.
    pub(super) fn from_fn(mut color_of: impl FnMut(Role) -> Option<Color>) -> Result<Self, Role> {
        let mut colors = [Color::rgb(0, 0, 0); Role::ALL.len()];
        for &role in Role::ALL {
            colors[role.index()] = color_of(role).ok_or(role)?;
        }
        Ok(Self(colors))
    }

    pub fn get(&self, role: Role) -> Color {
        self.0[role.index()]
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::Role;

    #[test]
    fn every_role_has_its_own_path_and_place() {
        let paths: HashSet<String> = Role::ALL.iter().map(|role| role.path()).collect();
        assert_eq!(paths.len(), Role::ALL.len());
        for (index, &role) in Role::ALL.iter().enumerate() {
            assert_eq!(role.index(), index);
            assert_eq!(Role::find(role.group(), role.name()), Some(role));
        }
        assert_eq!(Role::find("background", "nowhere"), None);
    }

    /// Resolution fills inherited roles in one pass, after every other role.
    #[test]
    fn a_role_never_inherits_from_one_that_inherits() {
        for role in Role::ALL {
            if let Some(from) = role.inherits() {
                assert_eq!(from.inherits(), None, "{}", role.path());
            }
        }
    }
}
