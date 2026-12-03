use std::fmt;
use std::str::FromStr;

use sha2::{Digest, Sha256};

use crate::encoding::{BASE32_LOWER_NOPAD, decode_base32_lower};
use crate::{Fingerprint, IdentityError, Origin};

const CODE_BYTES: usize = 16;
const RECOVERY_PATH: &str = "/r/";
const APP_LINK_PREFIX: &str = "partycast://";

/// The code of a device invitation or a recovery link (identity §13): `b32l` of
/// 16 random bytes, 26 characters.
///
/// Codes are case-insensitive and kept in lowercase. A code is a bearer
/// secret, so `Debug` never prints it.
#[derive(Clone, PartialEq, Eq, Hash)]
pub struct EnrollmentCode(String);

impl EnrollmentCode {
    /// The code for 16 bytes from a secure random source.
    pub fn from_bytes(bytes: &[u8; CODE_BYTES]) -> Self {
        Self(BASE32_LOWER_NOPAD.encode(bytes))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// What a server stores instead of the code: `SHA-256` of its 26 lowercase
    /// ASCII characters, as for invitation codes.
    pub fn hash(&self) -> [u8; 32] {
        Sha256::digest(self.0.as_bytes()).into()
    }
}

impl fmt::Debug for EnrollmentCode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("EnrollmentCode(<redacted>)")
    }
}

impl FromStr for EnrollmentCode {
    type Err = IdentityError;

    /// Accepts the code in any case, as long as it is canonical `b32l` of 16 bytes.
    fn from_str(text: &str) -> Result<Self, Self::Err> {
        let lower = text.to_ascii_lowercase();
        decode_base32_lower::<CODE_BYTES>(&lower).ok_or(IdentityError::MalformedCode)?;
        Ok(Self(lower))
    }
}

/// A recovery link: `<origin>/r/<code>#<fingerprint>`, or its app link
/// `partycast://<host>[:<port>]/r/<code>#<fingerprint>` (identity §13).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecoveryLink {
    origin: Origin,
    code: EnrollmentCode,
    server: Fingerprint,
}

impl RecoveryLink {
    pub const fn new(origin: Origin, code: EnrollmentCode, server: Fingerprint) -> Self {
        Self {
            origin,
            code,
            server,
        }
    }

    pub const fn origin(&self) -> &Origin {
        &self.origin
    }

    pub const fn code(&self) -> &EnrollmentCode {
        &self.code
    }

    pub const fn server(&self) -> &Fingerprint {
        &self.server
    }

    /// The web link, `<origin>/r/<code>#<fingerprint>`.
    pub fn web_link(&self) -> String {
        format!("{}{}", self.origin, self.tail())
    }

    /// The app link, or `None` for an `https` origin on a loopback host, which
    /// an app link cannot name: app links read a loopback host as `http`.
    pub fn app_link(&self) -> Option<String> {
        let authority = self.origin.authority();
        self.origin
            .has_app_authority()
            .then(|| format!("{APP_LINK_PREFIX}{authority}{}", self.tail()))
    }

    fn tail(&self) -> String {
        format!("{RECOVERY_PATH}{}#{}", self.code.as_str(), self.server)
    }
}

impl FromStr for RecoveryLink {
    type Err = IdentityError;

    /// Parses either form. Only links already in canonical form are accepted:
    /// nothing is normalized except the case of the code.
    fn from_str(text: &str) -> Result<Self, Self::Err> {
        let malformed = |_| IdentityError::MalformedLink;
        let (link, server) = text.split_once('#').ok_or(IdentityError::MalformedLink)?;
        let (origin, code) = split_path(link).ok_or(IdentityError::MalformedLink)?;
        let origin = match origin.strip_prefix(APP_LINK_PREFIX) {
            Some(authority) => Origin::from_app_authority(authority),
            None => origin.parse(),
        };
        Ok(Self {
            origin: origin.map_err(malformed)?,
            code: code.parse().map_err(malformed)?,
            server: server.parse().map_err(malformed)?,
        })
    }
}

/// Splits `scheme://authority/r/code` into `scheme://authority` and `code`.
fn split_path(link: &str) -> Option<(&str, &str)> {
    let authority_start = link.find("://")? + "://".len();
    let path_start = authority_start + link[authority_start..].find('/')?;
    let code = link[path_start..].strip_prefix(RECOVERY_PATH)?;
    Some((&link[..path_start], code))
}
