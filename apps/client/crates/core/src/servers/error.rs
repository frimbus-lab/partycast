//! Why joining or signing in failed, one variant for each case the
//! specification gives a client to handle, so callers match on variants and
//! never on text.

use std::time::Duration;

use partycast_identity::{Fingerprint, Origin};
use partycast_protocol::ErrorCode;

use super::discovery::Incompatible;
use super::http::RequestError;
use super::registry::RegistryError;
use crate::ports::{SignerError, StoreError};

#[derive(Debug, Clone, thiserror::Error)]
pub enum SignInError {
    /// The origin is not a server this device joined.
    #[error("{0} is not a server this device joined")]
    NotJoined(Origin),
    /// The origin is pinned to another fingerprint; forgetting the server is
    /// the person's way out (joining §4).
    #[error("{origin} is pinned to {pinned}, but {presented} was given")]
    PinConflict {
        origin: Origin,
        pinned: Fingerprint,
        presented: Fingerprint,
    },
    /// A joined server presents another fingerprint than the one pinned when
    /// it was joined: its key changed, or another server answers there.
    #[error("the server's identity changed: pinned {pinned}, presented {presented}")]
    FingerprintChanged {
        pinned: Fingerprint,
        presented: Fingerprint,
    },
    /// The server does not present the fingerprint of the invitation link.
    #[error("the server is not the one the link names: expected {expected}, presented {presented}")]
    FingerprintMismatch {
        expected: Fingerprint,
        presented: Fingerprint,
    },
    #[error("the server's key does not match its fingerprint")]
    KeyMismatch,
    #[error("the server could not prove its identity")]
    ServerProofInvalid,
    /// The server rejected this device's proof (`authentication_failed`).
    #[error("the server did not accept this device's sign-in")]
    AuthenticationFailed,
    #[error("this is not a PartyCast server")]
    NotPartyCast,
    #[error(transparent)]
    Incompatible(#[from] Incompatible),
    /// The invitation is unknown, expired, revoked or used up; the server
    /// does not say which (joining §2).
    #[error("the invitation is no longer valid")]
    InvitationInvalid,
    /// The server takes neither requests nor a password: only an invitation.
    #[error("this server needs an invitation")]
    InvitationRequired,
    /// The server takes its password, and none was given.
    #[error("this server needs its password")]
    PasswordRequired,
    #[error("the password is not this server's")]
    PasswordIncorrect,
    /// Another member's nickname matches this one; ask for another.
    #[error("another member has this nickname")]
    NicknameTaken,
    #[error("the nickname breaks the server's rules")]
    InvalidNickname,
    #[error("this device is banned from the server")]
    Banned,
    /// The key was revoked from its member: the device was signed out.
    #[error("this device was signed out of the server")]
    DeviceRevoked,
    /// The key belongs to no member, for example after leaving.
    #[error("this device is not a member of the server")]
    NotAMember,
    #[error("too many attempts; try again later")]
    RateLimited { retry_after: Option<Duration> },
    #[error("the server is busy; try again later")]
    Busy { retry_after: Option<Duration> },
    #[error(transparent)]
    Request(RequestError),
    #[error(transparent)]
    Signer(#[from] SignerError),
    #[error(transparent)]
    Store(#[from] StoreError),
}

impl SignInError {
    /// How long the server asked to be left alone (`Retry-After`).
    pub const fn retry_after(&self) -> Option<Duration> {
        match self {
            Self::RateLimited { retry_after } | Self::Busy { retry_after } => *retry_after,
            Self::Request(error) => error.retry_after(),
            _ => None,
        }
    }

    /// Whether trying again later may succeed with nothing changed here.
    pub const fn is_transient(&self) -> bool {
        match self {
            Self::RateLimited { .. } | Self::Busy { .. } | Self::NotPartyCast => true,
            Self::Request(error) => error.is_transient(),
            _ => false,
        }
    }
}

impl From<RequestError> for SignInError {
    fn from(error: RequestError) -> Self {
        let RequestError::Server {
            code, retry_after, ..
        } = error
        else {
            return Self::Request(error);
        };
        match code {
            ErrorCode::AuthenticationFailed => Self::AuthenticationFailed,
            ErrorCode::InvitationInvalid => Self::InvitationInvalid,
            ErrorCode::PasswordIncorrect => Self::PasswordIncorrect,
            ErrorCode::NicknameTaken => Self::NicknameTaken,
            ErrorCode::InvalidNickname => Self::InvalidNickname,
            ErrorCode::Banned => Self::Banned,
            ErrorCode::DeviceRevoked => Self::DeviceRevoked,
            ErrorCode::NotAMember => Self::NotAMember,
            ErrorCode::RateLimited => Self::RateLimited { retry_after },
            ErrorCode::Busy => Self::Busy { retry_after },
            _ => Self::Request(error),
        }
    }
}

impl From<RegistryError> for SignInError {
    fn from(error: RegistryError) -> Self {
        match error {
            RegistryError::PinConflict {
                origin,
                pinned,
                presented,
            } => Self::PinConflict {
                origin,
                pinned,
                presented,
            },
            RegistryError::Store(error) => Self::Store(error),
        }
    }
}
