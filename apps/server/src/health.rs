//! `partycast-server healthcheck`: asks the running server for `/healthz`, for
//! container health checks in an image without curl or wget. Plain `std::net`,
//! so the probe needs no HTTP client and starts no runtime.

use std::io::{self, Read, Write};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream};
use std::time::{Duration, Instant};

use anyhow::{Context, bail};

/// The whole check, from connecting to reading the status line.
pub const TIMEOUT: Duration = Duration::from_secs(2);

/// Longest status line read before giving up on the response.
const MAX_STATUS_LINE: usize = 1024;

/// Where to reach a server that listens on `listen`: the loopback address of
/// the same family when it listens on every address (`0.0.0.0` or `::`),
/// which cannot be connected to; otherwise `listen` itself.
pub fn probe_address(listen: SocketAddr) -> SocketAddr {
    let ip = match listen.ip() {
        IpAddr::V4(ip) if ip.is_unspecified() => IpAddr::V4(Ipv4Addr::LOCALHOST),
        IpAddr::V6(ip) if ip.is_unspecified() => IpAddr::V6(Ipv6Addr::LOCALHOST),
        ip => ip,
    };
    SocketAddr::new(ip, listen.port())
}

/// Sends `GET /healthz` to `address` and expects `200` within [`TIMEOUT`].
///
/// # Errors
/// Fails if the server cannot be reached, answers with another status, or
/// does not answer in time.
pub fn check(address: SocketAddr) -> anyhow::Result<()> {
    get(address, "/healthz")
}

/// Sends `GET path` to `address` over plain HTTP and expects `200` within
/// [`TIMEOUT`]. `doctor` asks LiveKit the same way.
///
/// # Errors
/// As [`check`].
pub fn get(address: SocketAddr, path: &str) -> anyhow::Result<()> {
    let deadline = Instant::now() + TIMEOUT;
    let mut stream = TcpStream::connect_timeout(&address, TIMEOUT)
        .with_context(|| format!("cannot connect to {address}"))?;
    stream.set_write_timeout(Some(remaining(deadline)?))?;
    let request = format!("GET {path} HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n\r\n");
    stream.write_all(request.as_bytes())?;
    let line = read_status_line(&mut stream, deadline)
        .with_context(|| format!("no response to {path}"))?;
    match status(&line) {
        Some(200) => Ok(()),
        Some(code) => bail!("{path} answered {code}"),
        None => bail!("{path} answered something other than HTTP"),
    }
}

/// Reads until the end of the first line, the deadline, or the size limit.
fn read_status_line(stream: &mut TcpStream, deadline: Instant) -> io::Result<Vec<u8>> {
    let mut line = Vec::new();
    let mut buffer = [0_u8; 256];
    while !line.contains(&b'\n') && line.len() < MAX_STATUS_LINE {
        stream.set_read_timeout(Some(remaining(deadline)?))?;
        let read = stream.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        line.extend_from_slice(&buffer[..read]);
    }
    Ok(line)
}

fn remaining(deadline: Instant) -> io::Result<Duration> {
    deadline
        .checked_duration_since(Instant::now())
        .filter(|left| !left.is_zero())
        .ok_or_else(|| io::Error::from(io::ErrorKind::TimedOut))
}

/// The status code of an `HTTP/1.x <code> <reason>` status line.
fn status(response: &[u8]) -> Option<u16> {
    let line = response.split(|&byte| byte == b'\n').next()?;
    let mut parts = std::str::from_utf8(line).ok()?.split_ascii_whitespace();
    if !parts.next()?.starts_with("HTTP/1.") {
        return None;
    }
    parts.next()?.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn probes_loopback_when_listening_everywhere() {
        let probe = |listen: &str| probe_address(listen.parse().unwrap()).to_string();
        assert_eq!(probe("0.0.0.0:8480"), "127.0.0.1:8480");
        assert_eq!(probe("[::]:8480"), "[::1]:8480");
        assert_eq!(probe("127.0.0.1:9000"), "127.0.0.1:9000");
        assert_eq!(probe("10.0.0.5:8480"), "10.0.0.5:8480");
    }

    #[test]
    fn reads_the_status_code() {
        assert_eq!(
            status(b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\n"),
            Some(200)
        );
        assert_eq!(status(b"HTTP/1.0 503 Service Unavailable\r\n"), Some(503));
        assert_eq!(status(b"HTTP/1.1 404"), Some(404));
        assert_eq!(status(b"SSH-2.0-OpenSSH\r\n"), None);
        assert_eq!(status(b"HTTP/1.1 abc\r\n"), None);
        assert_eq!(status(b""), None);
        assert_eq!(status(&[0xff, 0xfe]), None);
    }

    #[test]
    fn a_passed_deadline_times_out() {
        let error = remaining(Instant::now()).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::TimedOut);
    }
}
