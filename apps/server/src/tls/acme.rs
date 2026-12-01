//! Obtains and renews the certificate from an ACME CA, Let's Encrypt by
//! default, answering its TLS-ALPN-01 challenge on the TLS port itself, so
//! that a host opens 443/tcp and nothing else for HTTPS.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use anyhow::{Context, bail, ensure};
use instant_acme::{
    Account, AuthorizationStatus, ChallengeType, Identifier, NewAccount, NewOrder, Order,
    OrderStatus, RetryPolicy,
};
use rcgen::{CertificateParams, CustomExtension, KeyPair};
use rustls::sign::CertifiedKey;
use rustls_pki_types::{PrivateKeyDer, PrivatePkcs8KeyDer};
use tokio::task::JoinHandle;

use super::client::AcmeHttp;
use super::listener::Certificates;
use super::store::{Store, Stored};
use super::x509::Validity;
use crate::db::unix_time;

/// Let's Encrypt's production directory.
pub const LETS_ENCRYPT: &str = "https://acme-v02.api.letsencrypt.org/directory";

/// How long to wait for the CA to validate, and to issue.
const ORDER_TIMEOUT: Duration = Duration::from_secs(120);
/// The longest wait between checks of the certificate.
const MAX_CHECK_INTERVAL: Duration = Duration::from_hours(12);
/// After a failure: the first retry, doubling up to the last.
const RETRY_MIN: Duration = Duration::from_mins(2);
const RETRY_MAX: Duration = Duration::from_hours(6);

/// One hostname's certificate, from one ACME directory.
#[derive(Debug, Clone)]
pub struct Acme {
    pub host: String,
    pub directory: String,
    pub email: Option<String>,
    /// An extra CA to trust for the directory, such as a private ACME CA's.
    pub ca_file: Option<PathBuf>,
    pub store: Store,
    pub certificates: Arc<Certificates>,
}

/// Keeps `acme`'s certificate current: obtains one now if there is none,
/// then renews it when a third of its lifetime remains.
pub fn spawn(acme: Acme) -> JoinHandle<()> {
    tokio::spawn(async move {
        let mut retry = RETRY_MIN;
        loop {
            let wait = match acme.renew_if_due().await {
                Ok(wait) => {
                    retry = RETRY_MIN;
                    wait
                }
                Err(error) => {
                    tracing::error!(
                        host = acme.host,
                        error = format!("{error:#}"),
                        ?retry,
                        "cannot obtain a TLS certificate; `partycast-server doctor` checks DNS \
                         and port 443",
                    );
                    let wait = retry;
                    retry = (retry * 2).min(RETRY_MAX);
                    wait
                }
            };
            tokio::time::sleep(wait).await;
        }
    })
}

/// When a certificate valid over `validity` should be renewed: once a third
/// of its lifetime remains, as Let's Encrypt advises.
pub fn renewal_time(validity: Validity) -> i64 {
    validity.not_after - (validity.not_after - validity.not_before) / 3
}

/// How long to wait at `now` before looking at a certificate again.
pub fn wait_until_renewal(validity: Validity, now: i64) -> Duration {
    let seconds = u64::try_from(renewal_time(validity) - now).unwrap_or(0);
    Duration::from_secs(seconds).clamp(Duration::from_mins(1), MAX_CHECK_INTERVAL)
}

impl Acme {
    /// Serves the stored certificate, obtaining a new one when it is
    /// missing or due. Returns how long to wait before the next look.
    async fn renew_if_due(&self) -> anyhow::Result<Duration> {
        let now = unix_time();
        if let Some(stored) = self.store.load()? {
            if !self.certificates.has_current() {
                self.certificates.set_current(Arc::clone(&stored.key));
            }
            if renewal_time(stored.validity) > now {
                return Ok(wait_until_renewal(stored.validity, now));
            }
        }
        tracing::info!(
            host = self.host,
            directory = self.directory,
            "requesting a TLS certificate"
        );
        let stored = self.obtain().await?;
        self.certificates.set_current(Arc::clone(&stored.key));
        tracing::info!(
            host = self.host,
            not_after = stored.validity.not_after,
            "obtained a TLS certificate"
        );
        Ok(wait_until_renewal(stored.validity, unix_time()))
    }

    async fn obtain(&self) -> anyhow::Result<Stored> {
        let account = self.account().await?;
        let identifiers = [Identifier::Dns(self.host.clone())];
        let mut order = account.new_order(&NewOrder::new(&identifiers)).await?;
        let answered = self.answer_challenges(&mut order).await;
        let ready = match answered {
            Ok(()) => order.poll_ready(&retry_policy()).await.map_err(Into::into),
            Err(error) => Err(error),
        };
        self.certificates.set_challenge(None);
        let status = ready?;
        ensure!(
            status == OrderStatus::Ready,
            "the CA did not validate {}: the order is {status:?}; check that the name resolves \
             to this machine and that port 443 reaches it",
            self.host
        );
        let key = order.finalize().await?;
        let chain = order.poll_certificate(&retry_policy()).await?;
        self.store.save(&chain, &key)
    }

    async fn answer_challenges(&self, order: &mut Order) -> anyhow::Result<()> {
        let mut authorizations = order.authorizations();
        while let Some(authorization) = authorizations.next().await {
            let mut authorization = authorization?;
            match authorization.status {
                AuthorizationStatus::Valid => continue,
                AuthorizationStatus::Pending => {}
                other => bail!("the CA's authorization for {} is {other:?}", self.host),
            }
            let mut challenge = authorization
                .challenge(ChallengeType::TlsAlpn01)
                .context("the CA does not offer the tls-alpn-01 challenge")?;
            let digest = challenge.key_authorization().digest();
            self.certificates
                .set_challenge(Some(challenge_certificate(&self.host, digest.as_ref())?));
            challenge.set_ready().await?;
        }
        Ok(())
    }

    /// The stored account, or a new one, which is then stored.
    async fn account(&self) -> anyhow::Result<Account> {
        let http = AcmeHttp::new(self.ca_file.as_deref())?;
        let builder = Account::builder_with_http(Box::new(http));
        if let Some(json) = self.store.account() {
            let credentials = serde_json::from_str(&json)
                .with_context(|| format!("{} is damaged", self.store.account_path().display()))?;
            return Ok(builder.from_credentials(credentials).await?);
        }
        let contact = self.email.as_ref().map(|email| format!("mailto:{email}"));
        let contacts: Vec<&str> = contact.iter().map(String::as_str).collect();
        let new = NewAccount {
            contact: &contacts,
            terms_of_service_agreed: true,
            only_return_existing: false,
        };
        let (account, credentials) = builder.create(&new, self.directory.clone(), None).await?;
        self.store
            .save_account(&serde_json::to_string(&credentials)?)?;
        Ok(account)
    }
}

fn retry_policy() -> RetryPolicy {
    RetryPolicy::new()
        .initial_delay(Duration::from_secs(1))
        .timeout(ORDER_TIMEOUT)
}

/// The self-signed certificate that answers a TLS-ALPN-01 challenge for
/// `host`: it carries the SHA-256 of the key authorization (RFC 8737 §3).
///
/// # Errors
/// Fails only if a key or certificate cannot be generated.
pub fn challenge_certificate(host: &str, digest: &[u8]) -> anyhow::Result<Arc<CertifiedKey>> {
    let mut params = CertificateParams::new(vec![host.to_owned()])?;
    params.custom_extensions = vec![CustomExtension::new_acme_identifier(digest)];
    let key = KeyPair::generate()?;
    let certificate = params.self_signed(&key)?;
    let der = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key.serialize_der()));
    let signing = rustls::crypto::ring::sign::any_supported_type(&der)?;
    Ok(Arc::new(CertifiedKey::new(
        vec![certificate.der().clone()],
        signing,
    )))
}
