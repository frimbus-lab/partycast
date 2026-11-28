//! Release versions: semantic versions from release tags, compared with
//! this build's. Pre-releases are never offered as updates.

use semver::Version;

/// This build's version, from `Cargo.toml`.
pub const CURRENT: &str = env!("CARGO_PKG_VERSION");

/// This build's version, parsed.
pub fn current() -> Version {
    // Cargo accepts only semantic versions, so this cannot fail.
    Version::parse(CURRENT).unwrap_or_else(|_| Version::new(0, 0, 0))
}

/// The stable version a release tag names, such as `v1.4.0` or `1.4.0`, or
/// `None` for a pre-release (`v1.5.0-rc.1`) or anything else. Build
/// metadata is ignored.
pub fn stable_from_tag(tag: &str) -> Option<Version> {
    let text = tag.strip_prefix('v').unwrap_or(tag);
    let mut version = Version::parse(text).ok()?;
    if !version.pre.is_empty() {
        return None;
    }
    version.build = semver::BuildMetadata::EMPTY;
    Some(version)
}

/// Whether `candidate` is a stable release newer than `current`. A
/// pre-release build compares below its release, so `1.5.0-rc.1` is offered
/// `1.5.0`.
pub fn is_update(current: &Version, candidate: &Version) -> bool {
    candidate.pre.is_empty() && candidate > current
}

#[cfg(test)]
mod tests {
    use super::*;

    fn version(text: &str) -> Version {
        Version::parse(text).unwrap()
    }

    #[test]
    fn tags_name_stable_versions_only() {
        assert_eq!(stable_from_tag("v1.4.0"), Some(version("1.4.0")));
        assert_eq!(stable_from_tag("1.4.0"), Some(version("1.4.0")));
        assert_eq!(stable_from_tag("v1.4.0+build.7"), Some(version("1.4.0")));
        for tag in ["v1.5.0-rc.1", "v1.4", "latest", "", "vv1.4.0", "v01.4.0"] {
            assert_eq!(stable_from_tag(tag), None, "{tag}");
        }
    }

    #[test]
    fn newer_stable_releases_are_updates() {
        let current = version("0.2.3");
        for newer in ["0.2.4", "0.3.0", "1.0.0", "0.10.0"] {
            assert!(is_update(&current, &version(newer)), "{newer}");
        }
        for older in ["0.2.3", "0.2.2", "0.1.9", "0.0.1"] {
            assert!(!is_update(&current, &version(older)), "{older}");
        }
    }

    #[test]
    fn pre_releases_are_never_updates_but_their_release_is() {
        assert!(!is_update(&version("0.2.3"), &version("0.3.0-rc.1")));
        assert!(is_update(&version("0.3.0-rc.1"), &version("0.3.0")));
        assert!(!is_update(&version("0.3.0-rc.1"), &version("0.2.9")));
    }

    #[test]
    fn this_build_has_a_version() {
        assert_eq!(current().to_string(), CURRENT);
    }
}
