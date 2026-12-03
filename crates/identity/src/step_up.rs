use std::fmt;
use std::str::FromStr;

use ed25519_dalek::{Signature, Signer, SigningKey};

use crate::auth::{AuthContext, MAX_ISSUED_AT, verify};
use crate::encoding::{decode_base64url, lines};
use crate::{IdentityError, PublicKey, RecoveryCommitment, decode_signature, encode_signature};

const STEP_UP_CONTEXT: &str = "partycast-step-up-v1";
/// The subject of a request that removes the recovery phrase (identity §12).
const NO_COMMITMENT: &str = "-";

/// The action a step-up proof authorizes, with its subject (identity §12).
///
/// Built only through its constructors, so a subject always has the line
/// structure the specification gives it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StepUp {
    action: &'static str,
    subject: String,
}

impl StepUp {
    /// Creating a device invitation; the subject is empty.
    pub fn device_invitation() -> Self {
        Self::new("deviceInvitation", String::new())
    }

    /// Revoking the device whose key id on this server is `key_id`.
    ///
    /// # Errors
    /// [`IdentityError::MalformedKeyId`] if `key_id` exceeds 2^53 - 1.
    pub fn revoke_device(key_id: u64) -> Result<Self, IdentityError> {
        Ok(Self::new("revokeDevice", key_id_text(key_id)?))
    }

    /// Renaming a device; the subject is its key id, `LF`, and the new label.
    ///
    /// # Errors
    /// [`IdentityError::MalformedKeyId`] as for [`StepUp::revoke_device`], and
    /// [`IdentityError::MalformedLabel`] if `label` contains a line feed.
    pub fn rename_device(key_id: u64, label: &str) -> Result<Self, IdentityError> {
        if label.contains('\n') {
            return Err(IdentityError::MalformedLabel);
        }
        Ok(Self::new(
            "renameDevice",
            format!("{}\n{label}", key_id_text(key_id)?),
        ))
    }

    /// Setting or replacing the phrase with `commitment`, or removing it with `None`.
    pub fn recovery(commitment: Option<&RecoveryCommitment>) -> Self {
        let subject = commitment.map_or(NO_COMMITMENT, RecoveryCommitment::as_str);
        Self::new("recovery", subject.to_owned())
    }

    /// Approving the pending first phrase whose commitment is `commitment`.
    pub fn approve_recovery(commitment: &RecoveryCommitment) -> Self {
        Self::new("approveRecovery", commitment.as_str().to_owned())
    }

    fn new(action: &'static str, subject: String) -> Self {
        Self { action, subject }
    }

    pub const fn action(&self) -> &'static str {
        self.action
    }

    pub fn subject(&self) -> &str {
        &self.subject
    }
}

fn key_id_text(key_id: u64) -> Result<String, IdentityError> {
    if key_id > MAX_ISSUED_AT {
        return Err(IdentityError::MalformedKeyId);
    }
    Ok(key_id.to_string())
}

/// Bytes the session's member key signs to authorize `step_up`.
pub fn step_up_message(context: &AuthContext, step_up: &StepUp) -> Vec<u8> {
    lines(&[
        STEP_UP_CONTEXT,
        context.origin().as_str(),
        context.server().as_str(),
        context.server_nonce(),
        context.client_nonce(),
        &context.issued_at().to_string(),
        step_up.action,
        &step_up.subject,
    ])
}

pub fn sign_step_up(member: &SigningKey, context: &AuthContext, step_up: &StepUp) -> Signature {
    member.sign(&step_up_message(context, step_up))
}

/// Verifies a step-up signature with the session's member key.
///
/// # Errors
/// Returns [`IdentityError::BadSignature`] if the signature does not verify.
pub fn verify_step_up(
    member: &PublicKey,
    context: &AuthContext,
    step_up: &StepUp,
    signature: &Signature,
) -> Result<(), IdentityError> {
    verify(member, &step_up_message(context, step_up), signature)
}

/// The value of a `PartyCast-Proof` header: `<server_nonce> <signature>`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StepUpProof {
    server_nonce: String,
    signature: Signature,
}

impl StepUpProof {
    /// # Errors
    /// Returns [`IdentityError::MalformedNonce`] unless `server_nonce` is a nonce.
    pub fn new(server_nonce: &str, signature: Signature) -> Result<Self, IdentityError> {
        decode_base64url::<32>(server_nonce).ok_or(IdentityError::MalformedNonce)?;
        Ok(Self {
            server_nonce: server_nonce.to_owned(),
            signature,
        })
    }

    pub fn server_nonce(&self) -> &str {
        &self.server_nonce
    }

    pub const fn signature(&self) -> &Signature {
        &self.signature
    }
}

impl fmt::Display for StepUpProof {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let signature = encode_signature(&self.signature);
        write!(f, "{} {signature}", self.server_nonce)
    }
}

impl FromStr for StepUpProof {
    type Err = IdentityError;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        let (nonce, signature) = text.split_once(' ').ok_or(IdentityError::MalformedProof)?;
        let signature = decode_signature(signature).map_err(|_| IdentityError::MalformedProof)?;
        Self::new(nonce, signature).map_err(|_| IdentityError::MalformedProof)
    }
}
