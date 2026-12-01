//! Where the TLS certificate and the ACME account live: `<data_dir>/keys/`,
//! owner-only like the server key, so that a backup or an export carries them
//! and a restored server keeps its certificate (`docs/spec/data.md` §1).

use std::path::{Path, PathBuf};
use std::sync::Arc;

use anyhow::Context;
use rustls::sign::CertifiedKey;
use rustls_pki_types::pem::PemObject;
use rustls_pki_types::{CertificateDer, PrivateKeyDer};

use super::x509;
use crate::keys::replace_private;

/// The files of one data directory's certificate and ACME account.
#[derive(Debug, Clone)]
pub struct Store {
    keys: PathBuf,
}

/// A certificate chain and its key, as PEM, with when it expires.
#[derive(Debug)]
pub struct Stored {
    pub key: Arc<CertifiedKey>,
    pub validity: x509::Validity,
}

impl Store {
    pub fn new(data_dir: &Path) -> Self {
        Self {
            keys: data_dir.join("keys"),
        }
    }

    /// `keys/tls-certificate.pem`: the certificate, then its chain.
    pub fn certificate_path(&self) -> PathBuf {
        self.keys.join("tls-certificate.pem")
    }

    /// `keys/tls-key.pem`: the certificate's private key.
    pub fn key_path(&self) -> PathBuf {
        self.keys.join("tls-key.pem")
    }

    /// `keys/acme-account.json`: the ACME account's URL and private key.
    pub fn account_path(&self) -> PathBuf {
        self.keys.join("acme-account.json")
    }

    /// The stored certificate, or `None` when there is none yet.
    ///
    /// # Errors
    /// Fails if the files exist but cannot be read or do not hold a usable
    /// certificate and key.
    pub fn load(&self) -> anyhow::Result<Option<Stored>> {
        let (certificate, key) = (self.certificate_path(), self.key_path());
        if !certificate.exists() || !key.exists() {
            return Ok(None);
        }
        let chain = std::fs::read(&certificate)
            .with_context(|| format!("cannot read {}", certificate.display()))?;
        let key_pem =
            std::fs::read(&key).with_context(|| format!("cannot read {}", key.display()))?;
        parse(&chain, &key_pem)
            .with_context(|| format!("{} is not a usable certificate", certificate.display()))
            .map(Some)
    }

    /// Replaces the stored certificate with `chain` and its `key`, as PEM.
    ///
    /// # Errors
    /// Fails if they are not a usable certificate and key, or cannot be
    /// written.
    pub fn save(&self, chain: &str, key: &str) -> anyhow::Result<Stored> {
        let stored = parse(chain.as_bytes(), key.as_bytes())?;
        replace_private(&self.key_path(), key.as_bytes())?;
        replace_private(&self.certificate_path(), chain.as_bytes())?;
        Ok(stored)
    }

    /// The ACME account's credentials, as JSON, if one was created.
    pub fn account(&self) -> Option<String> {
        std::fs::read_to_string(self.account_path()).ok()
    }

    /// Keeps the ACME account's credentials.
    ///
    /// # Errors
    /// Fails if the file cannot be written.
    pub fn save_account(&self, json: &str) -> anyhow::Result<()> {
        replace_private(&self.account_path(), json.as_bytes())
            .with_context(|| format!("cannot write {}", self.account_path().display()))
    }
}

/// A certificate chain and key from PEM.
///
/// # Errors
/// Fails without a certificate, without a key, or with a key rustls cannot use.
pub fn parse(chain: &[u8], key: &[u8]) -> anyhow::Result<Stored> {
    let chain: Vec<CertificateDer<'static>> = CertificateDer::pem_slice_iter(chain)
        .collect::<Result<_, _>>()
        .context("the certificate is not PEM")?;
    let leaf = chain.first().context("the file holds no certificate")?;
    let validity = x509::validity(leaf).context("the certificate cannot be read")?;
    let key = PrivateKeyDer::from_pem_slice(key).context("the key is not a PEM private key")?;
    let signing = rustls::crypto::ring::sign::any_supported_type(&key)
        .context("the key's type is not supported")?;
    Ok(Stored {
        key: Arc::new(CertifiedKey::new(chain, signing)),
        validity,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn self_signed() -> (String, String) {
        let key = rcgen::KeyPair::generate().unwrap();
        let params = rcgen::CertificateParams::new(vec!["chat.example.com".into()]).unwrap();
        (params.self_signed(&key).unwrap().pem(), key.serialize_pem())
    }

    #[test]
    fn saves_and_loads_a_certificate() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        assert!(store.load().unwrap().is_none());
        let (chain, key) = self_signed();
        let saved = store.save(&chain, &key).unwrap();
        let loaded = store.load().unwrap().unwrap();
        assert_eq!(saved.validity, loaded.validity);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(store.key_path())
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(mode & 0o777, 0o600);
        }
    }

    #[test]
    fn refuses_a_certificate_without_a_key() {
        let (chain, _) = self_signed();
        assert!(parse(chain.as_bytes(), b"").is_err());
        assert!(parse(b"", b"").is_err());
    }

    #[test]
    fn keeps_the_account() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        assert_eq!(store.account(), None);
        store.save_account("{}").unwrap();
        assert_eq!(store.account().as_deref(), Some("{}"));
    }
}
