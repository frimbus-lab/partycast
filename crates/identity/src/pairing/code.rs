use std::fmt;
use std::str::FromStr;

use crate::{Fingerprint, IdentityError, Origin, crockford};

const SLOT_BYTES: usize = 5;
const APP_LINK_PREFIX: &str = "partycast://";
const LINK_PATH: &str = "/link/";

/// A pairing slot on a relay server (identity §15.1): `c32` of 5 random bytes,
/// written as 8 uppercase characters.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub struct PairingSlot([u8; SLOT_BYTES]);

impl PairingSlot {
    pub const fn from_bytes(bytes: [u8; SLOT_BYTES]) -> Self {
        Self(bytes)
    }

    pub const fn to_bytes(&self) -> [u8; SLOT_BYTES] {
        self.0
    }
}

impl fmt::Display for PairingSlot {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&crockford::encode(&self.0))
    }
}

impl fmt::Debug for PairingSlot {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "PairingSlot({self})")
    }
}

impl FromStr for PairingSlot {
    type Err = IdentityError;

    /// Decodes `c32` leniently: any case, `I` and `L` as `1`, `O` as `0`, and
    /// `-` and spaces ignored.
    fn from_str(text: &str) -> Result<Self, Self::Err> {
        crockford::decode(text)
            .map(Self)
            .ok_or(IdentityError::MalformedSlot)
    }
}

/// Where a guest device joins a pairing: the relay's origin and slot, and the
/// relay's fingerprint when the guest was given the app link.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PairingInvite {
    relay: Origin,
    slot: PairingSlot,
    server: Option<Fingerprint>,
}

impl PairingInvite {
    pub const fn new(relay: Origin, slot: PairingSlot, server: Option<Fingerprint>) -> Self {
        Self {
            relay,
            slot,
            server,
        }
    }

    pub const fn relay(&self) -> &Origin {
        &self.relay
    }

    pub const fn slot(&self) -> PairingSlot {
        self.slot
    }

    /// The fingerprint to pin, present only for an invite read from an app link.
    pub const fn server(&self) -> Option<&Fingerprint> {
        self.server.as_ref()
    }

    /// `slot[0..4] "-" slot[4..8] "@" host [":" port]`, or `None` for an `https`
    /// origin on a loopback host, which a short code cannot name.
    pub fn short_code(&self) -> Option<String> {
        let slot = self.slot.to_string();
        let authority = self.relay.authority();
        self.relay
            .has_app_authority()
            .then(|| format!("{}-{}@{authority}", &slot[..4], &slot[4..]))
    }

    /// `partycast://host[:port]/link/<slot>#<fingerprint>`, given the relay's fingerprint.
    pub fn app_link(&self, server: &Fingerprint) -> Option<String> {
        let authority = self.relay.authority();
        let slot = self.slot;
        self.relay
            .has_app_authority()
            .then(|| format!("{APP_LINK_PREFIX}{authority}{LINK_PATH}{slot}#{server}"))
    }
}

impl FromStr for PairingInvite {
    type Err = IdentityError;

    /// Parses a short code, whose slot is decoded leniently and whose host may be in any
    /// case, or an app link, which must be exactly in canonical form.
    fn from_str(text: &str) -> Result<Self, Self::Err> {
        let malformed = |_| IdentityError::MalformedPairingCode;
        if let Some(link) = text.strip_prefix(APP_LINK_PREFIX) {
            let (link, server) = link
                .split_once('#')
                .ok_or(IdentityError::MalformedPairingCode)?;
            let (authority, slot) = link
                .split_once(LINK_PATH)
                .ok_or(IdentityError::MalformedPairingCode)?;
            let slot = canonical_slot(slot).ok_or(IdentityError::MalformedPairingCode)?;
            let relay = Origin::from_app_authority(authority).map_err(malformed)?;
            return Ok(Self::new(
                relay,
                slot,
                Some(server.parse().map_err(malformed)?),
            ));
        }
        let (slot, authority) = text
            .split_once('@')
            .ok_or(IdentityError::MalformedPairingCode)?;
        // People type short codes, so the host is read in any ASCII case.
        let relay =
            Origin::from_app_authority(&authority.to_ascii_lowercase()).map_err(malformed)?;
        Ok(Self::new(relay, slot.parse().map_err(malformed)?, None))
    }
}

/// A slot in an app link, which carries it exactly as written: 8 canonical characters.
fn canonical_slot(text: &str) -> Option<PairingSlot> {
    let slot: PairingSlot = text.parse().ok()?;
    (slot.to_string() == text).then_some(slot)
}
