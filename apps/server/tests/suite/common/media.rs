//! A real LiveKit in a container, shared by PartyCast servers in the test,
//! and participants that join it with LiveKit's own CLI (ADR 0009).
//!
//! Every container uses the host's network so that LiveKit, the CLI and the
//! servers under test reach each other on loopback. Signaling binds to
//! loopback; LiveKit's media port binds every interface, on a free port the
//! host firewall leaves closed. Containers are removed when dropped.

use std::fmt::Write as _;
use std::fs::{self, File};
use std::hash::{BuildHasher, RandomState};
use std::net::{SocketAddr, TcpListener, UdpSocket};
use std::ops::Range;
use std::time::Duration;

use partycast_server::livekit::{Credentials, LiveKit};
use testcontainers::core::WaitFor;
use testcontainers::runners::AsyncRunner;
use testcontainers::{ContainerAsync, ContainerRequest, GenericImage, ImageExt};

use super::credentials;

/// `livekit/livekit-server`, pinned by digest: the version in `mise.toml`.
const SERVER_IMAGE: (&str, &str) = (
    "livekit/livekit-server",
    "v1.13.11@sha256:25cd902de7cacbd5f1f779f6a6ac1eae20ba8f56b0935934ce6b0ab80d1e3d20",
);
/// `livekit/livekit-cli`, pinned by digest.
const CLI_IMAGE: (&str, &str) = (
    "livekit/livekit-cli",
    "v2.20.1@sha256:3955b4e52a4c73acc2cf2b039b7bc68d8a40e3fd4ffbdca6ec6a5cb93073eaed",
);
/// The key LiveKit signs webhooks with, shared by every server in a test.
pub const WEBHOOK_KEY: &str = "livekit-webhooks";

/// A LiveKit, on a signaling port reserved before it starts so that the
/// servers it posts webhooks to can be configured with its URL first.
pub struct MediaServer {
    // Fields drop in order: the container goes before its ports are released.
    container: Option<ContainerAsync<GenericImage>>,
    signaling: Lease,
    media: Option<Lease>,
}

impl MediaServer {
    pub fn reserve() -> Self {
        Self {
            container: None,
            signaling: Lease::tcp(),
            media: None,
        }
    }

    pub fn url(&self) -> String {
        format!("http://127.0.0.1:{}", self.signaling.port)
    }

    /// Where LiveKit's signaling listens.
    pub fn signaling(&self) -> SocketAddr {
        SocketAddr::from(([127, 0, 0, 1], self.signaling.port))
    }

    /// What LiveKit has logged so far.
    pub async fn logs(&self) -> String {
        let container = self.container.as_ref().expect("LiveKit started");
        let mut logs = container.stdout_to_vec().await.unwrap();
        logs.extend(container.stderr_to_vec().await.unwrap());
        String::from_utf8_lossy(&logs).into_owned()
    }

    /// How a PartyCast server with API key `key` reaches this LiveKit.
    pub fn for_server(&self, key: &str) -> LiveKit {
        LiveKit {
            url: self.url(),
            api: credentials(key),
            webhook: credentials(WEBHOOK_KEY),
        }
    }

    /// Starts LiveKit with an API key for each of `keys` and webhooks to
    /// each of `webhooks`, signed with [`WEBHOOK_KEY`].
    pub async fn start(&mut self, keys: &[&str], webhooks: &[SocketAddr]) {
        let media = self.media.insert(Lease::udp());
        let config = config(self.signaling.port, media.port, keys, webhooks);
        let container = GenericImage::new(SERVER_IMAGE.0, SERVER_IMAGE.1)
            .with_wait_for(WaitFor::message_on_either_std("starting LiveKit server"))
            .with_network("host")
            .with_env_var("LIVEKIT_CONFIG", config)
            .with_startup_timeout(Duration::from_secs(120))
            .start()
            .await
            .expect("Docker runs LiveKit; `mise run test:livekit` needs Docker");
        self.container = Some(container);
    }
}

/// LiveKit's configuration: loopback signaling, media on `udp`, no TCP or
/// TURN, throwaway keys.
fn config(signaling: u16, udp: u16, keys: &[&str], webhooks: &[SocketAddr]) -> String {
    let mut yaml = format!(
        "port: {signaling}\nbind_addresses: [\"127.0.0.1\"]\n\
         rtc:\n  tcp_port: 0\n  udp_port: {udp}\n  node_ip: 127.0.0.1\n  use_external_ip: false\n\
         keys:\n"
    );
    for key in keys.iter().copied().chain([WEBHOOK_KEY]) {
        let Credentials { key, secret } = credentials(key);
        writeln!(yaml, "  {key}: {}", secret.expose()).unwrap();
    }
    let urls: Vec<String> = (webhooks.iter())
        .map(|address| format!("\"http://{address}/livekit/webhook\""))
        .collect();
    writeln!(
        yaml,
        "webhook:\n  api_key: {WEBHOOK_KEY}\n  urls: [{}]",
        urls.join(", ")
    )
    .unwrap();
    yaml
}

/// A participant that LiveKit's CLI keeps in a room until stopped.
pub struct Participant {
    container: ContainerAsync<GenericImage>,
}

impl Participant {
    /// Joins `room` as member `identity`, whose session key has tag `tag`
    /// (as PartyCast's voice tokens carry it), through `url`, with a token
    /// the CLI signs with `key`; `camera` also publishes a looping test video.
    pub async fn join(
        url: &str,
        key: &str,
        room: &str,
        (identity, tag): (u64, &str),
        camera: bool,
    ) -> Self {
        let mut options = vec!["--identity".to_owned(), identity.to_string()];
        options.extend(["--metadata".to_owned(), tag.to_owned()]);
        if camera {
            options.push("--publish-demo".to_owned());
        }
        Self::start(url, key, room, options, "connected to room").await
    }

    /// Joins `room` as `identity`, which is no member's, and returns once
    /// LiveKit has removed it. The server may remove it before the CLI
    /// reports joining, so this waits for the removal rather than the join.
    pub async fn join_as_stranger(url: &str, key: &str, room: &str, identity: &str) -> Self {
        let options = vec!["--identity".to_owned(), identity.to_owned()];
        Self::start(url, key, room, options, "server initiated leave").await
    }

    /// Joins `room` through `url`, with the CLI's `options`, once it logs
    /// `ready`. The CLI signs its own token with `key`, which a
    /// [`super::token_proxy::TokenProxy`] at `url` may replace.
    pub async fn start(
        url: &str,
        key: &str,
        room: &str,
        options: Vec<String>,
        ready: &str,
    ) -> Self {
        let image = GenericImage::new(CLI_IMAGE.0, CLI_IMAGE.1)
            .with_wait_for(WaitFor::message_on_either_std(ready));
        let container = cli(image, (url, key, room), options)
            .start()
            .await
            .expect("the participant joins");
        Self { container }
    }

    /// Starts joining `room` like [`Participant::start`], without waiting
    /// for anything: for a join that LiveKit refuses.
    pub async fn spawn(url: &str, key: &str, room: &str, options: Vec<String>) -> Self {
        let image = GenericImage::new(CLI_IMAGE.0, CLI_IMAGE.1);
        let container = cli(image, (url, key, room), options)
            .start()
            .await
            .expect("the participant starts");
        Self { container }
    }

    /// What the CLI has logged so far.
    pub async fn logs(&self) -> String {
        let mut logs = self.container.stdout_to_vec().await.unwrap();
        logs.extend(self.container.stderr_to_vec().await.unwrap());
        String::from_utf8_lossy(&logs).into_owned()
    }

    /// Leaves the room the way a client does when it closes.
    pub async fn leave(self) {
        self.container.stop_with_timeout(Some(10)).await.unwrap();
    }
}

/// LiveKit's CLI joining `room` through `url` with `options`, signing its
/// own token with `key`.
fn cli(
    image: GenericImage,
    (url, key, room): (&str, &str, &str),
    options: Vec<String>,
) -> ContainerRequest<GenericImage> {
    let Credentials { key, secret } = credentials(key);
    let mut command = vec!["--url".to_owned(), url.to_owned(), "room".to_owned()];
    command.push("join".to_owned());
    command.extend(options);
    command.push(room.to_owned());
    image
        .with_network("host")
        .with_env_var("LIVEKIT_API_KEY", key)
        .with_env_var("LIVEKIT_API_SECRET", secret.expose())
        .with_cmd(command)
        .with_startup_timeout(Duration::from_secs(120))
}

/// Ports for LiveKit, below the ephemeral range (Linux: 32768 and up) from
/// which the kernel gives outgoing connections their local ports. A port
/// found by binding port 0 comes from that range, and between releasing it
/// and LiveKit binding it, one of the tests' own connections can take it.
/// Below 30000 too, where a PartyCast host's TURN relay range starts
/// (docs/architecture.md), since the media port binds every interface.
const PORTS: Range<u16> = 10_000..30_000;

/// A port in [`PORTS`] that this test process alone hands to LiveKit, for as
/// long as the lease lives. Tests run in parallel processes, each choosing
/// ports at random and checking that they are unused; two of them could
/// choose the same port before either LiveKit binds it. A lock on a file
/// named after the port, which the system releases when the process ends,
/// keeps every other process off it.
struct Lease {
    port: u16,
    _lock: File,
}

impl Lease {
    fn tcp() -> Self {
        Self::unused(|port| TcpListener::bind(("127.0.0.1", port)).is_ok())
    }

    fn udp() -> Self {
        Self::unused(|port| UdpSocket::bind(("0.0.0.0", port)).is_ok())
    }

    /// A random port in [`PORTS`] that no other process holds and that
    /// `free` finds unused.
    fn unused(free: impl Fn(u16) -> bool) -> Self {
        let state = RandomState::new();
        let span = u64::from(PORTS.end - PORTS.start);
        (0..1000_u64)
            .map(|n| PORTS.start + u16::try_from(state.hash_one(n) % span).unwrap())
            .find_map(|port| {
                let lock = claim(port)?;
                free(port).then_some(Self { port, _lock: lock })
            })
            .expect("an unused port below the ephemeral range")
    }
}

/// The lock on `port`, unless another process holds it.
fn claim(port: u16) -> Option<File> {
    let dir = std::env::temp_dir().join("partycast-test-ports");
    fs::create_dir_all(&dir).unwrap();
    let file = File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open(dir.join(port.to_string()))
        .unwrap();
    file.try_lock().ok().map(|()| file)
}

/// Waits up to 20 seconds for `check` to pass.
pub async fn eventually<F, Fut>(what: &str, mut check: F)
where
    F: FnMut() -> Fut,
    Fut: Future<Output = bool>,
{
    for _ in 0..100 {
        if check().await {
            return;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    panic!("{what} did not happen within 20 seconds");
}
