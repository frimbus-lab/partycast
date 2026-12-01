//! The ACME client's HTTP: the server's own hyper and rustls with ring,
//! trusting the system's CA certificates and, optionally, one more CA.

use std::future::Future;
use std::path::Path;
use std::pin::Pin;
use std::time::Duration;

use anyhow::Context;
use hyper::body::Bytes;
use hyper_rustls::HttpsConnector;
use hyper_util::client::legacy::Client;
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::rt::TokioExecutor;
use instant_acme::{BodyWrapper, BytesResponse, HttpClient};
use rustls::RootCertStore;
use rustls_pki_types::CertificateDer;
use rustls_pki_types::pem::PemObject;

/// Each request to the CA, from connecting to the end of the answer's headers.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

pub struct AcmeHttp {
    client: Client<HttpsConnector<HttpConnector>, BodyWrapper<Bytes>>,
}

impl std::fmt::Debug for AcmeHttp {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("AcmeHttp")
    }
}

impl AcmeHttp {
    /// A client for https:// only.
    ///
    /// # Errors
    /// Fails if the system's CA certificates or `extra_ca` cannot be read.
    pub fn new(extra_ca: Option<&Path>) -> anyhow::Result<Self> {
        let roots = roots(extra_ca)?;
        let provider = std::sync::Arc::new(rustls::crypto::ring::default_provider());
        let tls = rustls::ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()?
            .with_root_certificates(roots)
            .with_no_client_auth();
        let mut http = HttpConnector::new();
        http.set_connect_timeout(Some(Duration::from_secs(10)));
        http.enforce_http(false);
        let https = hyper_rustls::HttpsConnectorBuilder::new()
            .with_tls_config(tls)
            .https_only()
            .enable_http1()
            .wrap_connector(http);
        Ok(Self {
            client: Client::builder(TokioExecutor::new()).build(https),
        })
    }
}

/// The system's CA certificates, and `extra` if given.
fn roots(extra: Option<&Path>) -> anyhow::Result<RootCertStore> {
    let mut roots = RootCertStore::empty();
    let native = rustls_native_certs::load_native_certs();
    roots.add_parsable_certificates(native.certs);
    if let Some(extra) = extra {
        let certificates: Vec<CertificateDer<'static>> = CertificateDer::pem_file_iter(extra)
            .and_then(Iterator::collect)
            .with_context(|| format!("cannot read the CA certificate {}", extra.display()))?;
        roots.add_parsable_certificates(certificates);
    }
    anyhow::ensure!(
        !roots.is_empty(),
        "no CA certificates are installed on this system"
    );
    Ok(roots)
}

impl HttpClient for AcmeHttp {
    fn request(
        &self,
        request: hyper::Request<BodyWrapper<Bytes>>,
    ) -> Pin<Box<dyn Future<Output = Result<BytesResponse, instant_acme::Error>> + Send>> {
        let response = self.client.request(request);
        Box::pin(async move {
            match tokio::time::timeout(REQUEST_TIMEOUT, response).await {
                Ok(Ok(response)) => Ok(BytesResponse::from(response)),
                Ok(Err(error)) => Err(instant_acme::Error::Other(Box::new(error))),
                Err(_) => Err(instant_acme::Error::Str(
                    "the ACME CA did not answer in time",
                )),
            }
        })
    }
}
