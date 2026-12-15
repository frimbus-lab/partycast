//! The checks a client makes before signing in (discovery.md, "Client
//! checks"): the server presents the expected fingerprint, its key hashes to
//! that fingerprint, and the two sides share a protocol version.

use partycast_identity::{Fingerprint, Origin, PublicKey};
use partycast_protocol::{DISCOVERY_PATH, Discovery, PROTOCOL, ProtocolRange};

use super::error::SignInError;
use super::http::{self, Request, RequestError};
use super::net::Network;

/// Why the two sides share no protocol version: which of them needs an update.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum Incompatible {
    #[error("this app is too old for the server: update the app")]
    AppTooOld,
    #[error("the server is too old for this app: the host needs to update it")]
    ServerTooOld,
}

/// A server whose discovery document passed the checks.
#[derive(Debug, Clone)]
pub struct Trusted {
    pub origin: Origin,
    pub fingerprint: Fingerprint,
    pub key: PublicKey,
    pub discovery: Discovery,
}

/// What the client expects the server to present.
#[derive(Debug, Clone, Copy)]
pub(crate) enum Expected<'a> {
    /// The fingerprint pinned when the server was joined.
    Pinned(&'a Fingerprint),
    /// The fingerprint of an invitation link or one the person typed.
    Given(&'a Fingerprint),
    /// Nothing yet: the person confirms the fingerprint presented.
    Unknown,
}

/// Fetches the discovery document of `origin` and checks it.
pub(crate) async fn discover(
    network: &Network,
    origin: &Origin,
    expected: Expected<'_>,
) -> Result<Trusted, SignInError> {
    let request = Request::get(DISCOVERY_PATH);
    let discovery: Discovery = match http::json(network, origin, request).await {
        Err(RequestError::Unexpected { .. } | RequestError::Server { .. }) => {
            return Err(SignInError::NotPartyCast);
        }
        other => other?,
    };
    check(origin, discovery, expected)
}

/// The checks themselves, on a document already fetched.
pub(crate) fn check(
    origin: &Origin,
    discovery: Discovery,
    expected: Expected<'_>,
) -> Result<Trusted, SignInError> {
    let presented: Fingerprint = discovery
        .server
        .fingerprint
        .parse()
        .map_err(|_| SignInError::NotPartyCast)?;
    matches(expected, &presented)?;
    let key: PublicKey = discovery
        .server
        .key
        .parse()
        .map_err(|_| SignInError::KeyMismatch)?;
    if key.fingerprint() != presented {
        return Err(SignInError::KeyMismatch);
    }
    // Protocol v1 is the only version: nothing depends on the one chosen yet.
    negotiate(PROTOCOL, discovery.protocol)?;
    Ok(Trusted {
        origin: origin.clone(),
        fingerprint: presented,
        key,
        discovery,
    })
}

/// Refuses a fingerprint other than the one expected.
fn matches(expected: Expected<'_>, presented: &Fingerprint) -> Result<(), SignInError> {
    match expected {
        Expected::Pinned(pinned) if pinned != presented => Err(SignInError::FingerprintChanged {
            pinned: pinned.clone(),
            presented: presented.clone(),
        }),
        Expected::Given(given) if given != presented => Err(SignInError::FingerprintMismatch {
            expected: given.clone(),
            presented: presented.clone(),
        }),
        _ => Ok(()),
    }
}

/// The highest version in both ranges, or which side is too old.
///
/// # Errors
/// [`Incompatible`] when the ranges do not overlap.
pub fn negotiate(ours: ProtocolRange, theirs: ProtocolRange) -> Result<u16, Incompatible> {
    let highest = ours.max.min(theirs.max);
    let lowest = ours.min.max(theirs.min);
    if highest >= lowest {
        Ok(highest)
    } else if theirs.max < ours.min {
        Err(Incompatible::ServerTooOld)
    } else {
        Err(Incompatible::AppTooOld)
    }
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;

    fn ranges() -> impl Strategy<Value = ProtocolRange> {
        (1..20_u16, 0..5_u16).prop_map(|(min, width)| ProtocolRange {
            min,
            max: min + width,
        })
    }

    proptest! {
        #[test]
        fn the_version_chosen_is_the_highest_both_speak(ours in ranges(), theirs in ranges()) {
            let both: Vec<u16> = (ours.min..=ours.max)
                .filter(|v| (theirs.min..=theirs.max).contains(v))
                .collect();
            match negotiate(ours, theirs) {
                Ok(version) => prop_assert_eq!(Some(&version), both.iter().max()),
                Err(Incompatible::ServerTooOld) => {
                    prop_assert!(both.is_empty() && theirs.max < ours.min);
                }
                Err(Incompatible::AppTooOld) => {
                    prop_assert!(both.is_empty() && ours.max < theirs.min);
                }
            }
        }
    }
}
