//! The sign-in handshake (identity §7, joining §2): a challenge the server
//! proves its key with, then the member's signature, through the [`Signer`].

use data_encoding::BASE64URL_NOPAD;
use hyper::Method;
use partycast_identity::{AuthContext, decode_signature, encode_signature, verify_server_proof};
use partycast_protocol::{
    API_V1, AccessMode, Challenge, ChallengeRequest, JoinRequest, Session, SessionRequest,
};

use super::discovery::Trusted;
use super::error::SignInError;
use super::http::{self, Request};
use super::net::Network;
use crate::ports::{Signer, SignerError};

/// Signs in to a trusted server, joining it with `join` if the key is not a
/// member yet.
pub(crate) async fn sign_in(
    network: &Network,
    signer: &dyn Signer,
    server: &Trusted,
    join: Option<JoinRequest>,
) -> Result<Session, SignInError> {
    let context = challenge(network, server).await?;
    let session = SessionRequest {
        key: signer.member_key(&server.fingerprint).await?.to_string(),
        server_nonce: context.server_nonce().to_owned(),
        signature: encode_signature(&signer.sign_member_auth(&context).await?),
        join,
        enroll: None,
        label: None,
    };
    let request = Request::new(Method::POST, format!("{API_V1}/auth/session")).with_json(&session);
    Ok(http::json(network, &server.origin, request).await?)
}

/// Requests a challenge and checks the server's proof with the pinned key
/// before anything else is sent (joining §2).
async fn challenge(network: &Network, server: &Trusted) -> Result<AuthContext, SignInError> {
    let client_nonce = nonce()?;
    let body = ChallengeRequest {
        client_nonce: client_nonce.clone(),
    };
    let request = Request::new(Method::POST, format!("{API_V1}/auth/challenge")).with_json(&body);
    let challenge: Challenge = http::json(network, &server.origin, request).await?;
    let context = AuthContext::new(
        server.origin.clone(),
        server.fingerprint.clone(),
        &challenge.server_nonce,
        &client_nonce,
        challenge.issued_at,
    )
    .map_err(|_| SignInError::ServerProofInvalid)?;
    let proof = decode_signature(&challenge.proof).map_err(|_| SignInError::ServerProofInvalid)?;
    verify_server_proof(&server.key, &context, &proof)
        .map_err(|_| SignInError::ServerProofInvalid)?;
    Ok(context)
}

/// A fresh nonce: `b64u` of 32 random bytes.
fn nonce() -> Result<String, SignerError> {
    let mut bytes = [0_u8; 32];
    getrandom::fill(&mut bytes).map_err(|error| SignerError::Unavailable(error.to_string()))?;
    Ok(BASE64URL_NOPAD.encode(&bytes))
}

/// The join a person makes without an invitation, from what discovery's
/// `access` lists (joining §4): the password where it is listed and given,
/// or a nickname alone where requests are taken.
///
/// # Errors
/// [`SignInError::PasswordRequired`] where the password is the only way in
/// and none was given, and [`SignInError::InvitationRequired`] where the
/// server takes neither.
pub fn join_without_invitation(
    access: &[AccessMode],
    nickname: &str,
    password: Option<&str>,
) -> Result<JoinRequest, SignInError> {
    let takes = |mode| access.contains(&mode);
    let password = password.filter(|_| takes(AccessMode::Password));
    if password.is_none() && !takes(AccessMode::Request) {
        return Err(if takes(AccessMode::Password) {
            SignInError::PasswordRequired
        } else {
            SignInError::InvitationRequired
        });
    }
    Ok(JoinRequest {
        invitation: None,
        password: password.map(str::to_owned),
        nickname: nickname.to_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_join_without_an_invitation_follows_what_the_server_takes() {
        let both = [AccessMode::Password, AccessMode::Request];
        let join = join_without_invitation(&both, "Ana", Some("secret password")).unwrap();
        assert_eq!(join.password.as_deref(), Some("secret password"));
        let join = join_without_invitation(&both, "Ana", None).unwrap();
        assert_eq!(join.password, None);
        let join = join_without_invitation(&[AccessMode::Request], "Ana", Some("ignored")).unwrap();
        assert_eq!(join.password, None);
    }

    #[test]
    fn a_join_without_a_way_in_says_what_is_missing() {
        let password = join_without_invitation(&[AccessMode::Password], "Ana", None);
        assert!(matches!(password, Err(SignInError::PasswordRequired)));
        let invite = join_without_invitation(&[AccessMode::Invite], "Ana", Some("secret"));
        assert!(matches!(invite, Err(SignInError::InvitationRequired)));
        let closed = join_without_invitation(&[], "Ana", None);
        assert!(matches!(closed, Err(SignInError::InvitationRequired)));
    }
}
