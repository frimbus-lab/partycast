//! A STUN Binding request (RFC 8489): asks a STUN server which address and
//! port a UDP packet from this machine arrived from. `setup` and `doctor`
//! use it to learn the public address, and `doctor` to check that a
//! LiveKit's TURN port answers.

use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, ToSocketAddrs, UdpSocket};
use std::time::Duration;

use anyhow::{Context, bail};

const BINDING_REQUEST: u16 = 0x0001;
const BINDING_SUCCESS: u16 = 0x0101;
const MAGIC_COOKIE: u32 = 0x2112_a442;
const MAPPED_ADDRESS: u16 = 0x0001;
const XOR_MAPPED_ADDRESS: u16 = 0x0020;
const HEADER: usize = 20;

/// Public STUN servers, run by different operators, as LiveKit's own
/// `use_external_ip` uses. Asking two shows whether the NAT keeps one
/// mapping for both.
pub const PUBLIC_SERVERS: [&str; 2] = ["stun.cloudflare.com:3478", "stun.l.google.com:19302"];

/// How long to wait for each answer.
pub const TIMEOUT: Duration = Duration::from_secs(3);

/// A Binding request with transaction id `id`.
pub fn request(id: [u8; 12]) -> [u8; HEADER] {
    let mut packet = [0_u8; HEADER];
    packet[..2].copy_from_slice(&BINDING_REQUEST.to_be_bytes());
    packet[4..8].copy_from_slice(&MAGIC_COOKIE.to_be_bytes());
    packet[8..].copy_from_slice(&id);
    packet
}

/// The address a Binding success answer to transaction `id` reports, or
/// `None` if `packet` is not one.
pub fn mapped_address(packet: &[u8], id: [u8; 12]) -> Option<SocketAddr> {
    let header = packet.get(..HEADER)?;
    let kind = u16::from_be_bytes([header[0], header[1]]);
    let length = usize::from(u16::from_be_bytes([header[2], header[3]]));
    if kind != BINDING_SUCCESS || header[4..8] != MAGIC_COOKIE.to_be_bytes() || header[8..] != id {
        return None;
    }
    let mut attributes = packet.get(HEADER..HEADER + length)?;
    let mut plain = None;
    while attributes.len() >= 4 {
        let kind = u16::from_be_bytes([attributes[0], attributes[1]]);
        let size = usize::from(u16::from_be_bytes([attributes[2], attributes[3]]));
        let value = attributes.get(4..4 + size)?;
        match kind {
            XOR_MAPPED_ADDRESS => return address(value, Some(id)),
            MAPPED_ADDRESS => plain = address(value, None),
            _ => {}
        }
        // Attributes are padded to four bytes.
        attributes = attributes
            .get((4 + size).next_multiple_of(4)..)
            .unwrap_or_default();
    }
    plain
}

/// A (XOR-)MAPPED-ADDRESS value; `xor` holds the transaction id for the
/// XOR form.
fn address(value: &[u8], xor: Option<[u8; 12]>) -> Option<SocketAddr> {
    let cookie = MAGIC_COOKIE.to_be_bytes();
    let mut mask = [0_u8; 16];
    if let Some(id) = xor {
        mask[..4].copy_from_slice(&cookie);
        mask[4..].copy_from_slice(&id);
    }
    let port = u16::from_be_bytes([value.get(2)? ^ mask[0], value.get(3)? ^ mask[1]]);
    let ip = match (value.get(1)?, value.len()) {
        (0x01, 8) => {
            let bytes: [u8; 4] = std::array::from_fn(|i| value[4 + i] ^ mask[i]);
            IpAddr::V4(Ipv4Addr::from(bytes))
        }
        (0x02, 20) => {
            let bytes: [u8; 16] = std::array::from_fn(|i| value[4 + i] ^ mask[i]);
            IpAddr::V6(Ipv6Addr::from(bytes))
        }
        _ => return None,
    };
    Some(SocketAddr::new(ip, port))
}

/// Sends a Binding request to `server` from `socket` and returns the
/// address the server saw it come from.
///
/// # Errors
/// Fails if the name does not resolve to an IPv4 address, or no valid
/// answer arrives within [`TIMEOUT`].
pub fn ask(socket: &UdpSocket, server: &str) -> anyhow::Result<SocketAddr> {
    let target = server
        .to_socket_addrs()
        .with_context(|| format!("cannot resolve {server}"))?
        .find(SocketAddr::is_ipv4)
        .with_context(|| format!("{server} has no IPv4 address"))?;
    let id = transaction_id()?;
    socket.set_read_timeout(Some(TIMEOUT))?;
    for _ in 0..2 {
        socket.send_to(&request(id), target)?;
        let mut buffer = [0_u8; 512];
        while let Ok((read, from)) = socket.recv_from(&mut buffer) {
            if from == target
                && let Some(mapped) = mapped_address(&buffer[..read], id)
            {
                return Ok(mapped);
            }
        }
    }
    bail!("{server} did not answer over UDP")
}

/// Sends a Binding request over a stream, such as TURN over TLS, and
/// returns the address the server saw. On a stream each STUN message is
/// framed by the length in its own header.
///
/// # Errors
/// Fails if the stream fails or times out, or the answer is not a Binding
/// success for this request.
pub fn ask_stream(stream: &mut (impl Read + Write)) -> anyhow::Result<SocketAddr> {
    let id = transaction_id()?;
    stream.write_all(&request(id))?;
    stream.flush()?;
    let mut packet = vec![0_u8; HEADER];
    stream.read_exact(&mut packet)?;
    let length = usize::from(u16::from_be_bytes([packet[2], packet[3]]));
    packet.resize(HEADER + length, 0);
    stream.read_exact(&mut packet[HEADER..])?;
    mapped_address(&packet, id).context("the answer is not a STUN Binding success")
}

fn transaction_id() -> anyhow::Result<[u8; 12]> {
    let mut id = [0_u8; 12];
    getrandom::fill(&mut id).map_err(|error| anyhow::anyhow!("no system randomness: {error}"))?;
    Ok(id)
}

/// A Binding success answer to transaction `id` reporting `mapped`, as a
/// STUN server writes it.
#[cfg(test)]
pub fn success(id: [u8; 12], mapped: SocketAddr) -> Vec<u8> {
    tests::answer(id, mapped, true)
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;

    /// A Binding success answer, as a STUN server writes it.
    pub(super) fn answer(id: [u8; 12], mapped: SocketAddr, xor: bool) -> Vec<u8> {
        let mut value = vec![0, if mapped.is_ipv4() { 1 } else { 2 }];
        let mut mask = MAGIC_COOKIE.to_be_bytes().to_vec();
        mask.extend_from_slice(&id);
        let key = |i: usize| if xor { mask[i] } else { 0 };
        let port = mapped.port().to_be_bytes();
        value.extend([port[0] ^ key(0), port[1] ^ key(1)]);
        let ip = match mapped.ip() {
            IpAddr::V4(ip) => ip.octets().to_vec(),
            IpAddr::V6(ip) => ip.octets().to_vec(),
        };
        value.extend(ip.iter().enumerate().map(|(i, byte)| byte ^ key(i)));
        // An unknown attribute with padding first, as servers add SOFTWARE.
        let mut attributes = vec![0x80, 0x22, 0, 5, b'h', b'e', b'l', b'l', b'o', 0, 0, 0];
        let kind = if xor {
            XOR_MAPPED_ADDRESS
        } else {
            MAPPED_ADDRESS
        };
        attributes.extend(kind.to_be_bytes());
        attributes.extend(u16::try_from(value.len()).unwrap().to_be_bytes());
        attributes.extend(value);
        let mut packet = BINDING_SUCCESS.to_be_bytes().to_vec();
        packet.extend(u16::try_from(attributes.len()).unwrap().to_be_bytes());
        packet.extend(MAGIC_COOKIE.to_be_bytes());
        packet.extend(id);
        packet.extend(attributes);
        packet
    }

    #[test]
    fn a_request_is_an_empty_binding() {
        let packet = request([9; 12]);
        assert_eq!(&packet[..8], &[0, 1, 0, 0, 0x21, 0x12, 0xa4, 0x42]);
        assert_eq!(&packet[8..], &[9; 12]);
    }

    #[test]
    fn ignores_other_transactions_and_garbage() {
        let mapped: SocketAddr = "203.0.113.7:40000".parse().unwrap();
        let packet = answer([1; 12], mapped, true);
        assert_eq!(mapped_address(&packet, [2; 12]), None);
        assert_eq!(mapped_address(&packet[..10], [1; 12]), None);
        assert_eq!(mapped_address(b"", [1; 12]), None);
    }

    /// Answers the Binding request read from `request` like a STUN server
    /// on a stream, then leaves what it wrote in `answer`.
    struct Duplex {
        written: Vec<u8>,
        answer: std::io::Cursor<Vec<u8>>,
        mapped: SocketAddr,
    }

    impl Write for Duplex {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            self.written.extend_from_slice(buf);
            if self.written.len() >= HEADER {
                let id: [u8; 12] = self.written[8..20].try_into().unwrap();
                self.answer = std::io::Cursor::new(answer(id, self.mapped, true));
            }
            Ok(buf.len())
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    impl Read for Duplex {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            self.answer.read(buf)
        }
    }

    #[test]
    fn asks_over_a_stream() {
        let mapped: SocketAddr = "198.51.100.4:5349".parse().unwrap();
        let mut stream = Duplex {
            written: Vec::new(),
            answer: std::io::Cursor::new(Vec::new()),
            mapped,
        };
        assert_eq!(ask_stream(&mut stream).unwrap(), mapped);
        assert_eq!(&stream.written[..2], &[0, 1]);
        let mut silent = std::io::Cursor::new(Vec::new());
        assert!(ask_stream(&mut silent).is_err());
    }

    proptest! {
        #[test]
        fn reads_the_address_the_server_wrote(
            ip in any::<IpAddr>(), port in any::<u16>(), id in any::<[u8; 12]>(), xor in any::<bool>()
        ) {
            let mapped = SocketAddr::new(ip, port);
            prop_assert_eq!(mapped_address(&answer(id, mapped, xor), id), Some(mapped));
        }

        #[test]
        fn never_panics(packet in proptest::collection::vec(any::<u8>(), 0..64), id in any::<[u8; 12]>()) {
            let _ = mapped_address(&packet, id);
        }
    }
}
