//! A session on one joined server: the token, kept current by signing in
//! again when the clock says it has expired or the server rejects it.

use std::fmt;
use std::sync::PoisonError;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use partycast_identity::{Fingerprint, Origin};
use partycast_protocol::{Member, Session};
use tokio::sync::Mutex;

use super::Context;
use super::discovery::{Expected, discover};
use super::error::SignInError;
use super::sign_in::sign_in;

/// A token is renewed this long before the server says it expires, so a
/// request never leaves with a token about to lapse.
pub const RENEW_BEFORE: Duration = Duration::from_secs(60);

/// A session token: a bearer secret, so `Debug` never prints it.
#[derive(Clone, PartialEq, Eq)]
pub struct SessionToken(String);

impl SessionToken {
    pub(crate) const fn new(token: String) -> Self {
        Self(token)
    }

    /// The token itself, for the `Authorization` header and `hello`.
    pub(crate) fn expose(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for SessionToken {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("SessionToken(<redacted>)")
    }
}

#[derive(Debug, Clone)]
struct Held {
    token: SessionToken,
    expires_at: SystemTime,
}

/// Keeps a session on one server, signing in again when it lapses.
#[derive(Debug)]
pub struct SessionKeeper {
    origin: Origin,
    fingerprint: Fingerprint,
    context: Context,
    held: Mutex<Option<Held>>,
    member: std::sync::Mutex<Member>,
}

impl SessionKeeper {
    pub(crate) fn new(
        origin: Origin,
        fingerprint: Fingerprint,
        context: Context,
        session: Session,
    ) -> Self {
        let held = held(&session);
        Self {
            origin,
            fingerprint,
            context,
            held: Mutex::new(Some(held)),
            member: std::sync::Mutex::new(session.member),
        }
    }

    pub const fn origin(&self) -> &Origin {
        &self.origin
    }

    pub(crate) const fn context(&self) -> &Context {
        &self.context
    }

    /// The signed-in member, as of the latest sign-in or `ready`.
    pub fn member(&self) -> Member {
        self.member
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    pub(crate) fn set_member(&self, member: Member) {
        *self.member.lock().unwrap_or_else(PoisonError::into_inner) = member;
    }

    /// When the current token expires, if there is one.
    pub async fn expires_at(&self) -> Option<SystemTime> {
        self.held.lock().await.as_ref().map(|held| held.expires_at)
    }

    /// A token that has not expired, signing in again if needed.
    pub(crate) async fn token(&self) -> Result<SessionToken, SignInError> {
        let mut held = self.held.lock().await;
        let now = self.context.clock.now();
        match held.as_ref() {
            Some(current) if now + RENEW_BEFORE < current.expires_at => Ok(current.token.clone()),
            _ => self.renew_locked(&mut held).await,
        }
    }

    /// A new token after the server rejected `rejected`. If another task
    /// already replaced it, that token is used instead of signing in twice.
    pub(crate) async fn renew(&self, rejected: &SessionToken) -> Result<SessionToken, SignInError> {
        let mut held = self.held.lock().await;
        match held.as_ref() {
            Some(current) if current.token != *rejected => Ok(current.token.clone()),
            _ => self.renew_locked(&mut held).await,
        }
    }

    async fn renew_locked(&self, held: &mut Option<Held>) -> Result<SessionToken, SignInError> {
        *held = None;
        let expected = Expected::Pinned(&self.fingerprint);
        let Context {
            network, signer, ..
        } = &self.context;
        let trusted = discover(network, &self.origin, expected).await?;
        let session = sign_in(network, &**signer, &trusted, None).await?;
        let renewed = held.insert(self::held(&session));
        self.set_member(session.member);
        Ok(renewed.token.clone())
    }
}

fn held(session: &Session) -> Held {
    Held {
        token: SessionToken::new(session.token.clone()),
        expires_at: UNIX_EPOCH + Duration::from_secs(session.expires_at),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_token_is_never_printed() {
        let token = SessionToken::new("very-secret".to_owned());
        assert_eq!(format!("{token:?}"), "SessionToken(<redacted>)");
    }
}
