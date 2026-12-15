//! Invitation links and server addresses (joining §1 and §4). Origins and
//! fingerprints are parsed by `partycast-identity`; this module only finds
//! them in the text a person pastes or types.

use std::fmt;
use std::str::FromStr;

use partycast_identity::{Fingerprint, Origin};

/// Longer input is refused unread; real links are under 200 characters.
pub const MAX_LINK_LENGTH: usize = 2048;
/// Longer addresses are refused unread; real ones are far shorter.
pub const MAX_ADDRESS_LENGTH: usize = 300;
/// The longest invitation code (joining §1).
pub const MAX_CODE_LENGTH: usize = 64;

const APP_LINK_PREFIX: &str = "partycast://";
const INVITATION_PATH: &str = "/i/";

/// Why a link or an address was refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum LinkError {
    #[error("this is not an invitation link")]
    NotALink,
    #[error("the link's server address is not valid")]
    Origin,
    #[error("the link's invitation code is not valid")]
    Code,
    #[error("the link's server fingerprint is not valid")]
    Fingerprint,
    #[error("this is not a server address")]
    NotAnAddress,
}

/// An invitation: `<origin>/i/<code>#<fingerprint>`, or the app link
/// `partycast://<host>[:<port>]/i/<code>#<fingerprint>`.
#[derive(Clone, PartialEq, Eq)]
pub struct Invitation {
    origin: Origin,
    code: String,
    fingerprint: Fingerprint,
}

impl Invitation {
    /// The origin every request for this invitation goes to.
    pub const fn origin(&self) -> &Origin {
        &self.origin
    }

    /// The invitation code, as written in the link.
    pub fn code(&self) -> &str {
        &self.code
    }

    /// The fingerprint to pin before signing in.
    pub const fn fingerprint(&self) -> &Fingerprint {
        &self.fingerprint
    }

    /// The web link, the form the specification and the server use.
    pub fn web_link(&self) -> String {
        format!("{}{}", self.origin, self.tail())
    }

    /// The app link, or `None` for an `https` origin on a loopback host,
    /// which an app link cannot name: app links read a loopback host as `http`.
    pub fn app_link(&self) -> Option<String> {
        let authority = authority(&self.origin);
        let names_origin = Origin::from_app_authority(authority).is_ok_and(|o| o == self.origin);
        names_origin.then(|| format!("{APP_LINK_PREFIX}{authority}{}", self.tail()))
    }

    fn tail(&self) -> String {
        format!("{INVITATION_PATH}{}#{}", self.code, self.fingerprint)
    }
}

/// An invitation code is a bearer secret until it is used, so it is not printed.
impl fmt::Debug for Invitation {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Invitation")
            .field("origin", &self.origin)
            .field("code", &"<redacted>")
            .field("fingerprint", &self.fingerprint)
            .finish()
    }
}

impl FromStr for Invitation {
    type Err = LinkError;

    /// Parses either form. Only canonical links are accepted: a link with user
    /// information, a query, or any path other than `/i/<code>` is refused.
    fn from_str(text: &str) -> Result<Self, Self::Err> {
        let plain = text.len() <= MAX_LINK_LENGTH && text.bytes().all(|b| b.is_ascii_graphic());
        if !plain || text.contains(['?', '@']) {
            return Err(LinkError::NotALink);
        }
        let (link, fingerprint) = text.split_once('#').ok_or(LinkError::NotALink)?;
        let (origin, code) = split_invitation_path(link).ok_or(LinkError::NotALink)?;
        let origin = match origin.strip_prefix(APP_LINK_PREFIX) {
            Some(authority) => Origin::from_app_authority(authority),
            None => origin.parse(),
        };
        Ok(Self {
            origin: origin.map_err(|_| LinkError::Origin)?,
            code: parse_code(code)?,
            fingerprint: fingerprint.parse().map_err(|_| LinkError::Fingerprint)?,
        })
    }
}

/// Splits `scheme://authority/i/code` into `scheme://authority` and `code`.
fn split_invitation_path(link: &str) -> Option<(&str, &str)> {
    let authority_start = link.find("://")? + "://".len();
    let path_start = authority_start + link[authority_start..].find('/')?;
    let code = link[path_start..].strip_prefix(INVITATION_PATH)?;
    Some((&link[..path_start], code))
}

/// One to 64 ASCII letters and digits, kept as written.
fn parse_code(code: &str) -> Result<String, LinkError> {
    let valid = (1..=MAX_CODE_LENGTH).contains(&code.len())
        && code.bytes().all(|b| b.is_ascii_alphanumeric());
    valid.then(|| code.to_owned()).ok_or(LinkError::Code)
}

/// The `host[:port]` of an origin.
pub(crate) fn authority(origin: &Origin) -> &str {
    origin
        .as_str()
        .split_once("://")
        .map_or("", |(_, authority)| authority)
}

/// The origin a person names by typing a server's address (joining §4):
/// `host`, `host:port`, or either with `https://`, or `http://` for a
/// loopback host, with at most a trailing `/`.
///
/// Typing is forgiving where the result is still one origin: letters may be
/// in either case and the scheme's default port may be written. Anything
/// else that is not an origin alone is refused.
///
/// # Errors
/// Returns [`LinkError::NotAnAddress`] unless the text names an origin and
/// nothing else.
pub fn parse_address(text: &str) -> Result<Origin, LinkError> {
    let typed = text.trim();
    let visible = typed.bytes().all(|b| b.is_ascii_graphic());
    if typed.is_empty() || typed.len() > MAX_ADDRESS_LENGTH || !visible {
        return Err(LinkError::NotAnAddress);
    }
    if typed.contains(['?', '#', '@']) {
        return Err(LinkError::NotAnAddress);
    }
    let lower = typed.to_ascii_lowercase();
    let with_scheme = if lower.contains("://") {
        lower
    } else {
        format!("https://{lower}")
    };
    let bare = with_scheme.strip_suffix('/').unwrap_or(&with_scheme);
    without_default_port(bare)
        .parse()
        .map_err(|_| LinkError::NotAnAddress)
}

/// `bare` without `:443` after `https` or `:80` after `http`.
fn without_default_port(bare: &str) -> &str {
    let default = if bare.starts_with("https://") {
        ":443"
    } else {
        ":80"
    };
    bare.strip_suffix(default).unwrap_or(bare)
}

#[cfg(test)]
#[path = "link/tests.rs"]
mod tests;
