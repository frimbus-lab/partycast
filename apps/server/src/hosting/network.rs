//! The network as this machine sees it: its outbound address, what public
//! STUN servers see, and what a name resolves to.

use std::net::{IpAddr, SocketAddr, ToSocketAddrs, UdpSocket};

use super::nat::Observation;
use super::stun;

/// Questions only the real network can answer; tests use a fake.
pub trait Network {
    /// The local address outbound UDP leaves from, and what public STUN
    /// servers saw, or `None` when this machine has no IPv4 route.
    fn observe(&self) -> Option<Observation>;
    /// The addresses `host` resolves to through the system's resolver.
    ///
    /// # Errors
    /// Fails if the name does not resolve.
    fn resolve(&self, host: &str) -> anyhow::Result<Vec<IpAddr>>;
}

/// The real network.
#[derive(Debug, Clone, Copy, Default)]
pub struct RealNetwork;

impl Network for RealNetwork {
    fn observe(&self) -> Option<Observation> {
        let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
        let local = SocketAddr::new(outbound_ip()?, socket.local_addr().ok()?.port());
        let mapped = stun::PUBLIC_SERVERS
            .iter()
            .filter_map(|server| stun::ask(&socket, server).ok())
            .collect();
        Some(Observation { local, mapped })
    }

    fn resolve(&self, host: &str) -> anyhow::Result<Vec<IpAddr>> {
        let mut found: Vec<IpAddr> = (host, 443).to_socket_addrs()?.map(|a| a.ip()).collect();
        found.sort();
        found.dedup();
        Ok(found)
    }
}

/// The address the default IPv4 route leaves from. Connecting a UDP
/// socket sends nothing; it only picks the route.
pub fn outbound_ip() -> Option<IpAddr> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    // A documentation address: any routable one picks the default route.
    socket.connect("192.0.2.1:9").ok()?;
    Some(socket.local_addr().ok()?.ip())
}
