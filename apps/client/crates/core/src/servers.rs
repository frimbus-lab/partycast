//! Joining servers and talking to them: invitation links and addresses,
//! discovery and the pinned fingerprint, sign-in through the device's
//! [`Signer`], the HTTP API, and the realtime connection.
//!
//! Every connection is opened by one function, which allows only the servers
//! in the [`Registry`] and one the person is inspecting before joining it
//! (ADR 0008).

mod api;
mod conversation;
mod discovery;
mod error;
mod http;
mod link;
mod net;
mod realtime;
mod registry;
mod session;
mod sign_in;

use std::sync::Arc;
use std::time::SystemTime;

use partycast_identity::{Fingerprint, Origin};
use partycast_protocol::{AccessMode, JoinRequest, Member, Role, Session};

pub use api::{Api, CallError, MAX_PAGE, Page};
pub use conversation::Conversation;
pub use discovery::{Incompatible, negotiate};
pub use error::SignInError;
pub use http::RequestError;
pub use link::{Invitation, LinkError, parse_address};
pub use net::{Inspection, Network};
pub use realtime::{
    BACKOFF_BASE, BACKOFF_CAP, BACKOFF_FLOOR, ConnectionState, OfflineReason, Realtime,
    backoff_delay,
};
pub use registry::{Registry, RegistryError};
pub use sign_in::join_without_invitation;

use crate::ports::{Clock, RegistryStore, ServerRecord, Signer, StoreError};
use discovery::{Expected, Trusted, discover};
use session::SessionKeeper;

/// What every server connection uses: the network gate, the device's keys
/// and the clock.
#[derive(Debug, Clone)]
pub(crate) struct Context {
    pub network: Network,
    pub signer: Arc<dyn Signer>,
    pub clock: Arc<dyn Clock>,
}

/// The servers this device joined, and the way to join more.
#[derive(Debug)]
pub struct Servers {
    registry: Arc<Registry>,
    context: Context,
}

impl Servers {
    /// The servers `store` holds, reached with `signer`'s keys.
    ///
    /// # Errors
    /// Fails if the store cannot be read.
    pub fn new(
        store: Arc<dyn RegistryStore>,
        signer: Arc<dyn Signer>,
        clock: Arc<dyn Clock>,
    ) -> Result<Self, StoreError> {
        let registry = Arc::new(Registry::open(store)?);
        let network = Network::new(Arc::clone(&registry));
        Ok(Self {
            registry,
            context: Context {
                network,
                signer,
                clock,
            },
        })
    }

    pub fn registry(&self) -> &Registry {
        &self.registry
    }

    /// Joins the server of `invitation` as `nickname`, pinning its
    /// fingerprint, or signs in if this device is already a member there.
    ///
    /// # Errors
    /// A [`SignInError`] for each way joining can fail: the server is not the
    /// one the link names, the invitation is no longer valid, the nickname is
    /// taken, and so on.
    pub async fn join(
        &self,
        invitation: &Invitation,
        nickname: &str,
    ) -> Result<JoinedServer, SignInError> {
        let origin = invitation.origin();
        let pinned = self.check_pin(origin, Some(invitation.fingerprint()))?;
        let _allowed = self.context.network.inspect(origin);
        let expected = pinned
            .as_ref()
            .map_or(Expected::Given(invitation.fingerprint()), |pinned| {
                Expected::Pinned(&pinned.fingerprint)
            });
        let trusted = discover(&self.context.network, origin, expected).await?;
        let join = JoinRequest {
            invitation: Some(invitation.code().to_owned()),
            password: None,
            nickname: nickname.to_owned(),
        };
        self.complete(&trusted, join).await
    }

    /// Fetches and checks the discovery document of a server the person
    /// named by its address, with the fingerprint they were given if any.
    /// The server stays reachable while the inspection lives, so the person
    /// can confirm its name and fingerprint before joining (joining §4).
    ///
    /// # Errors
    /// A pin conflict, a fingerprint that does not match, or a server that
    /// cannot be reached or is not PartyCast.
    pub async fn inspect(
        &self,
        origin: &Origin,
        fingerprint: Option<&Fingerprint>,
    ) -> Result<ServerInspection, SignInError> {
        let pinned = self.check_pin(origin, fingerprint)?;
        let allowed = self.context.network.inspect(origin);
        let expected = match (&pinned, fingerprint) {
            (Some(pinned), _) => Expected::Pinned(&pinned.fingerprint),
            (None, Some(given)) => Expected::Given(given),
            (None, None) => Expected::Unknown,
        };
        let trusted = discover(&self.context.network, origin, expected).await?;
        Ok(ServerInspection {
            trusted,
            _allowed: allowed,
        })
    }

    /// Joins an inspected server without an invitation, with its password
    /// or as a request, as its `access` allows (joining §4).
    ///
    /// # Errors
    /// [`SignInError::PasswordRequired`] or [`SignInError::InvitationRequired`]
    /// when the server takes neither way in, and otherwise as [`Self::join`].
    pub async fn join_inspected(
        &self,
        inspection: ServerInspection,
        nickname: &str,
        password: Option<&str>,
    ) -> Result<JoinedServer, SignInError> {
        let access = &inspection.trusted.discovery.access;
        let join = join_without_invitation(access, nickname, password)?;
        self.complete(&inspection.trusted, join).await
    }

    /// Signs in again to a server this device joined.
    ///
    /// # Errors
    /// [`SignInError::NotJoined`] for any other origin, before connecting,
    /// and [`SignInError::FingerprintChanged`] if the server no longer
    /// presents the pinned fingerprint.
    pub async fn sign_in(&self, origin: &Origin) -> Result<JoinedServer, SignInError> {
        let record = self
            .registry
            .get(origin)
            .ok_or_else(|| SignInError::NotJoined(origin.clone()))?;
        let expected = Expected::Pinned(&record.fingerprint);
        let trusted = discover(&self.context.network, origin, expected).await?;
        let session =
            sign_in::sign_in(&self.context.network, &*self.context.signer, &trusted, None).await?;
        Ok(self.joined(record, session))
    }

    /// The pin of `origin`, refusing a given fingerprint that differs from it.
    fn check_pin(
        &self,
        origin: &Origin,
        given: Option<&Fingerprint>,
    ) -> Result<Option<ServerRecord>, SignInError> {
        let pinned = self.registry.get(origin);
        match (&pinned, given) {
            (Some(pinned), Some(given)) if pinned.fingerprint != *given => {
                Err(SignInError::PinConflict {
                    origin: origin.clone(),
                    pinned: pinned.fingerprint.clone(),
                    presented: given.clone(),
                })
            }
            _ => Ok(pinned),
        }
    }

    /// Signs in with `join`, then pins the server.
    async fn complete(
        &self,
        trusted: &Trusted,
        join: JoinRequest,
    ) -> Result<JoinedServer, SignInError> {
        let session = sign_in::sign_in(
            &self.context.network,
            &*self.context.signer,
            trusted,
            Some(join),
        )
        .await?;
        let record = ServerRecord {
            origin: trusted.origin.clone(),
            fingerprint: trusted.fingerprint.clone(),
            name: trusted.discovery.server.name.clone(),
        };
        self.registry.pin(record.clone())?;
        Ok(self.joined(record, session))
    }

    fn joined(&self, record: ServerRecord, session: Session) -> JoinedServer {
        let keeper = SessionKeeper::new(
            record.origin.clone(),
            record.fingerprint.clone(),
            self.context.clone(),
            session,
        );
        JoinedServer {
            record,
            keeper: Arc::new(keeper),
        }
    }
}

/// A server's checked discovery document, shown to the person before they
/// join it. While this lives, the server may be reached.
#[derive(Debug)]
pub struct ServerInspection {
    trusted: Trusted,
    _allowed: Inspection,
}

impl ServerInspection {
    /// The community's name.
    pub fn name(&self) -> &str {
        &self.trusted.discovery.server.name
    }

    pub const fn origin(&self) -> &Origin {
        &self.trusted.origin
    }

    /// The fingerprint the server presented, to show for confirmation.
    pub const fn fingerprint(&self) -> &Fingerprint {
        &self.trusted.fingerprint
    }

    /// The ways the server lets people join.
    pub fn access(&self) -> &[AccessMode] {
        &self.trusted.discovery.access
    }
}

/// A server this device is signed in to.
#[derive(Debug, Clone)]
pub struct JoinedServer {
    record: ServerRecord,
    keeper: Arc<SessionKeeper>,
}

impl JoinedServer {
    pub const fn origin(&self) -> &Origin {
        &self.record.origin
    }

    pub const fn fingerprint(&self) -> &Fingerprint {
        &self.record.fingerprint
    }

    /// The community's name.
    pub fn name(&self) -> &str {
        &self.record.name
    }

    /// The signed-in member, as of the latest sign-in or `ready`.
    pub fn member(&self) -> Member {
        self.keeper.member()
    }

    /// Whether the member waits in the welcome channel for approval
    /// (chat.md §1): they see only that channel until a moderator approves.
    pub fn awaiting_approval(&self) -> bool {
        self.member().role == Role::NewMember
    }

    /// When the session expires; it is renewed by signing in again.
    pub async fn session_expires_at(&self) -> Option<SystemTime> {
        self.keeper.expires_at().await
    }

    /// The server's HTTP API, on this session.
    pub fn api(&self) -> Api {
        Api::new(Arc::clone(&self.keeper))
    }

    /// Opens the realtime connection, which resumes by itself after a drop.
    /// Must be called inside a tokio runtime.
    pub fn connect(&self) -> Realtime {
        Realtime::start(Arc::clone(&self.keeper))
    }
}
