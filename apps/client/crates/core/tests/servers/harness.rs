//! A real `partycast-server` in the test process, behind a loopback proxy the
//! test controls: it can cut every open connection, as a network does, or
//! hand the origin to another server, as a host who replaced the server's
//! key would. Ports are the operating system's choice and data lives in a
//! temporary directory, so tests never touch a server running on this host.

use std::future::Future;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

use partycast_client_core::ports::{ManualClock, MemoryRegistryStore, MemorySigner};
use partycast_client_core::servers::{
    ConnectionState, Invitation, JoinedServer, Realtime, Servers,
};
use partycast_identity::Origin;
use partycast_protocol::{AccessMode, Role, ServerFrame};
use partycast_server::client_ip::AddressSet;
use partycast_server::config::{AttachmentsConfig, BackupConfig, Unparsed};
use partycast_server::db::Database;
use partycast_server::http::AppState;
use partycast_server::invitations::NewInvitation;
use partycast_server::media::MediaConfig;
use partycast_server::{Config, keys};
use tokio::net::{TcpListener, TcpStream};
use tokio::task::JoinHandle;

/// How long a test waits for something that should happen at once. It only
/// runs out when the test is already failing.
pub const PATIENCE: Duration = Duration::from_secs(30);

/// Awaits `future`, failing the test if `what` takes longer than [`PATIENCE`].
pub async fn within<F: Future>(what: &str, future: F) -> F::Output {
    tokio::time::timeout(PATIENCE, future)
        .await
        .unwrap_or_else(|_| panic!("{what} did not happen within {PATIENCE:?}"))
}

/// A nickname no other test member has.
pub fn nickname() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    format!("Member {}", NEXT.fetch_add(1, Ordering::Relaxed))
}

pub struct TestServer {
    pub origin: Origin,
    proxy: Proxy,
    running: Running,
}

/// One server behind the proxy: its data, its configuration and its task.
struct Running {
    config: Config,
    _dir: tempfile::TempDir,
    task: JoinHandle<()>,
}

impl Drop for Running {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl TestServer {
    pub async fn start() -> Self {
        let proxy = Proxy::bind().await;
        let origin: Origin = format!("http://{}", proxy.address).parse().unwrap();
        let (running, upstream) = Running::start(&origin).await;
        proxy.forward_to(upstream);
        Self {
            origin,
            proxy,
            running,
        }
    }

    /// An invitation link, made the way `partycast-server invite create` does.
    pub async fn invite(
        &self,
        role: Role,
        max_uses: Option<u32>,
        expires_at: Option<i64>,
    ) -> Invitation {
        let invitation = NewInvitation {
            role,
            max_uses,
            expires_at,
        };
        let link = partycast_server::invite(&self.running.config, invitation)
            .await
            .unwrap();
        link.parse().unwrap()
    }

    /// An invitation for a full member that never runs out.
    pub async fn invitation(&self) -> Invitation {
        self.invite(Role::Member, None, None).await
    }

    /// Cuts every connection open through the proxy, from both sides.
    pub fn drop_connections(&self) {
        self.proxy.drop_connections();
    }

    /// Puts a new server, with a new key and no data, at the same origin.
    pub async fn replace_key(&mut self) {
        let (running, upstream) = Running::start(&self.origin).await;
        self.proxy.forward_to(upstream);
        self.drop_connections();
        self.running = running;
    }

    /// How many connections the proxy has accepted.
    pub fn accepted(&self) -> usize {
        self.proxy.accepted.load(Ordering::SeqCst)
    }
}

impl Running {
    async fn start(origin: &Origin) -> (Self, SocketAddr) {
        let dir = tempfile::tempdir().unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let config = config(origin, address, dir.path());
        let key = keys::load_or_create(dir.path()).unwrap();
        let db = Database::open(dir.path()).unwrap();
        let state = AppState::new(&config, key, db, None);
        let service = partycast_server::http::router(state)
            .into_make_service_with_connect_info::<SocketAddr>();
        let task = tokio::spawn(async move { axum::serve(listener, service).await.unwrap() });
        let running = Self {
            config,
            _dir: dir,
            task,
        };
        (running, address)
    }
}

/// A chat-only server that members join by invitation.
fn config(origin: &Origin, listen: SocketAddr, data_dir: &std::path::Path) -> Config {
    Config {
        listen,
        origin: origin.clone(),
        data_dir: data_dir.to_path_buf(),
        backup: BackupConfig::default(),
        tls: None,
        server_name: "Os Amigos".into(),
        media: MediaConfig::default(),
        livekit: Unparsed::default(),
        access: vec![AccessMode::Invite],
        client_ip_header: None,
        trusted_proxies: AddressSet::private(),
        client_ip_header_sources: None,
        download_url: None,
        update_check: false,
        attachments: AttachmentsConfig::default(),
    }
}

/// Forwards each connection to the current upstream.
struct Proxy {
    address: SocketAddr,
    upstream: Arc<Mutex<Option<SocketAddr>>>,
    connections: Arc<Mutex<Vec<JoinHandle<()>>>>,
    accepted: Arc<AtomicUsize>,
    task: JoinHandle<()>,
}

impl Drop for Proxy {
    fn drop(&mut self) {
        self.task.abort();
        self.drop_connections();
    }
}

impl Proxy {
    async fn bind() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let upstream = Arc::new(Mutex::new(None));
        let connections = Arc::new(Mutex::new(Vec::new()));
        let accepted = Arc::new(AtomicUsize::new(0));
        let task = tokio::spawn(accept(
            listener,
            Arc::clone(&upstream),
            Arc::clone(&connections),
            Arc::clone(&accepted),
        ));
        Self {
            address,
            upstream,
            connections,
            accepted,
            task,
        }
    }

    fn forward_to(&self, upstream: SocketAddr) {
        *self.upstream.lock().unwrap() = Some(upstream);
    }

    fn drop_connections(&self) {
        for connection in self.connections.lock().unwrap().drain(..) {
            connection.abort();
        }
    }
}

async fn accept(
    listener: TcpListener,
    upstream: Arc<Mutex<Option<SocketAddr>>>,
    connections: Arc<Mutex<Vec<JoinHandle<()>>>>,
    accepted: Arc<AtomicUsize>,
) {
    loop {
        let (mut client, _) = listener.accept().await.unwrap();
        accepted.fetch_add(1, Ordering::SeqCst);
        let target = upstream.lock().unwrap().expect("the proxy has a server");
        let connection = tokio::spawn(async move {
            let mut server = TcpStream::connect(target).await.unwrap();
            // Either side closing ends the copy; nothing to report.
            let _ = tokio::io::copy_bidirectional(&mut client, &mut server).await;
        });
        connections.lock().unwrap().push(connection);
    }
}

/// One device: its keys, its list of servers and its clock.
pub struct Device {
    pub servers: Servers,
    pub clock: ManualClock,
    store: Arc<MemoryRegistryStore>,
    signer: Arc<MemorySigner>,
}

impl Device {
    pub fn new() -> Self {
        let store = Arc::new(MemoryRegistryStore::default());
        let signer = Arc::new(MemorySigner::generate().unwrap());
        // Any start works: the sessions the server issues last a day from its
        // own time, and the tests move this clock by whole days.
        let clock = ManualClock::starting_at(SystemTime::now());
        Self::assemble(store, signer, clock)
    }

    /// The same device started again: the same keys and servers, new
    /// connections and no session.
    pub fn restarted(&self) -> Self {
        Self::assemble(
            Arc::clone(&self.store),
            Arc::clone(&self.signer),
            self.clock.clone(),
        )
    }

    /// Joins with a new nickname, failing the test if that fails.
    pub async fn join(&self, invitation: &Invitation) -> JoinedServer {
        let name = nickname();
        within("joining", self.servers.join(invitation, &name))
            .await
            .unwrap()
    }

    fn assemble(
        store: Arc<MemoryRegistryStore>,
        signer: Arc<MemorySigner>,
        clock: ManualClock,
    ) -> Self {
        let servers = Servers::new(store.clone(), signer.clone(), Arc::new(clock.clone())).unwrap();
        Self {
            servers,
            clock,
            store,
            signer,
        }
    }
}

/// Waits until the connection's state matches `wanted`.
pub async fn until(
    realtime: &Realtime,
    what: &str,
    wanted: impl Fn(&ConnectionState) -> bool,
) -> ConnectionState {
    let mut states = realtime.states();
    let state = within(what, states.wait_for(|state| wanted(state))).await;
    state.expect("the connection is running").clone()
}

/// The next frame about messages, skipping presence and the like, which
/// arrive at times a test does not control.
pub async fn next_message_frame(realtime: &mut Realtime) -> ServerFrame {
    loop {
        let frame = within("a realtime frame", realtime.next())
            .await
            .expect("the connection is running");
        if matches!(
            frame,
            ServerFrame::Ready { .. }
                | ServerFrame::MessageCreated { .. }
                | ServerFrame::MessageUpdated { .. }
                | ServerFrame::MessageDeleted { .. }
        ) {
            return frame;
        }
    }
}
