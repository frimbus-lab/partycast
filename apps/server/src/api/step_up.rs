//! Step-up proofs (identity §12): a fresh signature by the session's own
//! member key over the action a request takes, sent in `PartyCast-Proof`.
//! Requests that change a member's devices or recovery phrase carry one, so
//! that a session token alone cannot.

use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use partycast_identity::{PublicKey, StepUp, StepUpProof, verify_step_up};

use super::{ApiError, Authenticated};
use crate::http::AppState;

/// The header that carries a step-up proof.
pub const HEADER: &str = "PartyCast-Proof";

/// A request's `PartyCast-Proof`, read but not yet checked. A missing or
/// malformed header is refused as a wrong proof is: `authentication_failed`.
#[derive(Debug)]
pub struct Proof(StepUpProof);

impl<S: Send + Sync> FromRequestParts<S> for Proof {
    type Rejection = ApiError;

    fn from_request_parts(
        parts: &mut Parts,
        _: &S,
    ) -> impl Future<Output = Result<Self, ApiError>> + Send {
        let proof = parts
            .headers
            .get(HEADER)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.parse().ok())
            .map(Self)
            .ok_or_else(ApiError::authentication_failed);
        std::future::ready(proof)
    }
}

impl Proof {
    /// Checks that the session's key signed `step_up` over a challenge this
    /// server issued. The challenge is taken whether or not the check
    /// passes, so a proof works once. The message is rebuilt from the
    /// server's own origin and fingerprint and the values stored with the
    /// challenge, never the client's.
    ///
    /// # Errors
    /// `authentication_failed` for any failure.
    pub fn verify(
        &self,
        state: &AppState,
        session: &Authenticated,
        step_up: &StepUp,
    ) -> Result<(), ApiError> {
        self.check(state, session, step_up)
            .ok_or_else(ApiError::authentication_failed)
    }

    fn check(&self, state: &AppState, session: &Authenticated, step_up: &StepUp) -> Option<()> {
        let nonce = self.0.server_nonce();
        let pending = state.challenges.take(nonce)?;
        let key: PublicKey = session.key.public_key.parse().ok()?;
        let context = state
            .identity
            .context(nonce, &pending.client_nonce, pending.issued_at)
            .ok()?;
        verify_step_up(&key, &context, step_up, self.0.signature()).ok()
    }
}
