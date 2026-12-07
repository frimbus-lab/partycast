//! Embeds the watch page (`apps/watch`) in the binary when `WATCH_PAGE_DIST`
//! names its build output, as `mise run watch:build` writes it to
//! `apps/watch/dist`. Without it the server carries a placeholder that says
//! this build has no watch page, so `cargo build` and `cargo test` work on a
//! machine that has never run Node.js: this script never runs it.
//!
//! The variable is not `PARTYCAST_*`, which the server reads as configuration.
//! A relative path is resolved against the workspace root. Release builds and
//! images set it, and fail here when the directory is not a complete build;
//! the release checks then request `/watch` from the binary they ship
//! (`scripts/check-watch-page.sh`).

use std::fmt::Write as _;
use std::fs;
use std::path::{Path, PathBuf};

const VARIABLE: &str = "WATCH_PAGE_DIST";

fn main() {
    println!("cargo::rerun-if-env-changed={VARIABLE}");
    let out = PathBuf::from(std::env::var_os("OUT_DIR").expect("cargo sets OUT_DIR"));
    let code = match std::env::var_os(VARIABLE) {
        Some(dist) => embed(&resolve(Path::new(&dist))),
        None => "pub static PAGE: Option<super::Built> = None;\n".to_owned(),
    };
    fs::write(out.join("watch_page.rs"), code).expect("OUT_DIR is writable");
}

/// `dist` as given when absolute, or else under the workspace root.
fn resolve(dist: &Path) -> PathBuf {
    let manifest = PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").expect("cargo sets it"));
    let root = manifest.join("../..");
    let path = if dist.is_absolute() {
        dist.to_owned()
    } else {
        root.join(dist)
    };
    path.canonicalize()
        .unwrap_or_else(|error| panic!("{VARIABLE}={}: {error}", dist.display()))
}

/// Rust source that includes every file of the built page in `dist`.
fn embed(dist: &Path) -> String {
    println!("cargo::rerun-if-changed={}", dist.display());
    let index = required(dist, "index.html");
    let notices = required(dist, "third-party-notices.txt");
    check_root(dist);
    let mut assets = String::new();
    for (name, path) in assets_of(&dist.join("assets")) {
        writeln!(assets, "        ({name:?}, include_bytes!({path:?})),").expect("in memory");
    }
    format!(
        "pub static PAGE: Option<super::Built> = Some(super::Built {{\n    \
         index: include_bytes!({index:?}),\n    \
         notices: include_bytes!({notices:?}),\n    \
         assets: &[\n{assets}    ],\n}});\n"
    )
}

/// The path of `name` in `dist`, which a complete build has.
fn required(dist: &Path, name: &str) -> String {
    let path = dist.join(name);
    assert!(
        path.is_file(),
        "{} has no {name}: it is not a build of apps/watch (mise run watch:build)",
        dist.display()
    );
    path.to_str().expect("a UTF-8 path").to_owned()
}

/// Fails on a file at the top of `dist` that the server would not serve.
fn check_root(dist: &Path) {
    for entry in fs::read_dir(dist).expect("dist is readable") {
        let name = entry.expect("dist is readable").file_name();
        let name = name.to_string_lossy();
        assert!(
            matches!(&*name, "index.html" | "third-party-notices.txt" | "assets"),
            "{} has {name}, which the server does not serve; only index.html, \
             third-party-notices.txt and assets/",
            dist.display()
        );
    }
}

/// Each asset's file name and path, by name. Every name must carry a content
/// hash, since the server lets browsers cache assets for a year.
fn assets_of(dir: &Path) -> Vec<(String, String)> {
    let mut assets: Vec<_> = fs::read_dir(dir)
        .unwrap_or_else(|error| panic!("{}: {error}", dir.display()))
        .map(|entry| {
            let path = entry.expect("assets are readable").path();
            let name = path
                .file_name()
                .expect("a file")
                .to_string_lossy()
                .into_owned();
            assert!(path.is_file(), "{} is not a file", path.display());
            assert!(is_hashed(&name), "{name} has no content hash in its name");
            assert!(
                is_known(&name),
                "{name}: the server has no content type for it"
            );
            (name, path.to_str().expect("a UTF-8 path").to_owned())
        })
        .collect();
    assets.sort();
    assets
}

/// Whether the server knows the content type of `name`
/// (`src/watch_page/files.rs`).
fn is_known(name: &str) -> bool {
    let extension = name.rsplit_once('.').map_or("", |(_, extension)| extension);
    matches!(extension, "js" | "css" | "svg" | "png" | "woff2")
}

/// Whether `name` is `<name>.<hash>.<extension>`, as `apps/watch/vite.config.ts`
/// names its output: a hash of at least 8 letters, digits, `_` and `-`.
fn is_hashed(name: &str) -> bool {
    let Some((stem, _extension)) = name.rsplit_once('.') else {
        return false;
    };
    stem.rsplit_once('.').is_some_and(|(_, hash)| {
        hash.len() >= 8
            && (hash.bytes())
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
    })
}
