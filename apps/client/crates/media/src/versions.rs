//! The versions of the media stack this build links, for reports. A test holds
//! them to the lock file, so they cannot drift from what is built.

/// The `livekit` crate, the LiveKit Rust SDK.
pub const LIVEKIT: &str = "0.13.0";
/// The `libwebrtc` crate, the SDK's safe bindings to WebRTC.
pub const LIBWEBRTC: &str = "0.5.0";
/// The `webrtc-sys` crate, which links the prebuilt WebRTC library.
pub const WEBRTC_SYS: &str = "0.4.0";
/// The `webrtc-sys-build` crate, which downloads that library at build time.
pub const WEBRTC_SYS_BUILD: &str = "0.3.22";
/// The prebuilt WebRTC library `webrtc-sys-build` downloads (its `WEBRTC_TAG`),
/// built from WebRTC milestone 150 with LiveKit's patches.
pub const WEBRTC_BUILD: &str = "webrtc-a6e4448 (m150)";

#[cfg(test)]
mod tests {
    use super::*;

    /// The version of `name` in the client workspace's lock file.
    fn locked(name: &str) -> String {
        let lock = include_str!("../../../Cargo.lock");
        let entry = format!("name = \"{name}\"\nversion = \"");
        let start = lock.find(&entry).expect("the crate is in the lock file") + entry.len();
        let rest = &lock[start..];
        rest[..rest.find('"').unwrap()].to_owned()
    }

    #[test]
    fn the_versions_are_the_locked_ones() {
        assert_eq!(locked("livekit"), LIVEKIT);
        assert_eq!(locked("libwebrtc"), LIBWEBRTC);
        assert_eq!(locked("webrtc-sys"), WEBRTC_SYS);
        assert_eq!(locked("webrtc-sys-build"), WEBRTC_SYS_BUILD);
    }
}
