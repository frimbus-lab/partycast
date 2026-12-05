use super::*;

fn passphrase() -> Passphrase {
    Passphrase::new("throwaway-test-passphrase".into())
        .unwrap()
        .with_work_factor(2)
}

/// An archive of a new server: a key and an empty database.
fn archive() -> Vec<u8> {
    let data = tempfile::tempdir().unwrap();
    crate::keys::load_or_create(data.path()).unwrap();
    drop(crate::db::Database::open(data.path()).unwrap());
    let mut bytes = Vec::new();
    super::super::export_to(data.path(), &mut bytes, &passphrase()).unwrap();
    bytes
}

#[test]
fn a_new_servers_archive_verifies_and_leaves_nothing_behind() {
    let scratch = tempfile::tempdir().unwrap();
    let verified = verify(archive().as_slice(), &passphrase(), scratch.path()).unwrap();
    assert_eq!(verified.members, Some(0));
    assert_eq!(
        verified.manifest.schema_version,
        crate::db::schema_version()
    );
    assert_eq!(std::fs::read_dir(scratch.path()).unwrap().count(), 0);
}

#[test]
fn a_missing_scratch_directory_is_unreadable() {
    let scratch = tempfile::tempdir().unwrap();
    let missing = scratch.path().join("missing");
    let problem = verify(&b""[..], &passphrase(), &missing).unwrap_err();
    assert!(matches!(problem, Problem::Unreadable(_)), "{problem:?}");
    assert!(problem.to_string().contains("cannot read"), "{problem}");
}

#[cfg(unix)]
#[test]
fn the_scratch_directory_is_owner_only() {
    use std::os::unix::fs::PermissionsExt;
    let scratch = tempfile::tempdir().unwrap();
    let dir = private_dir(scratch.path()).unwrap();
    let mode = std::fs::metadata(dir.path()).unwrap().permissions().mode();
    assert_eq!(mode & 0o777, 0o700);
}

fn watched(bytes: &[u8]) -> Watch {
    let watch = Rc::new(Watch::default());
    let mut reader = Watched {
        inner: bytes,
        watch: Rc::clone(&watch),
    };
    // Small reads, as a buffered reader may make them.
    let mut buffer = [0_u8; 7];
    while reader.read(&mut buffer).unwrap() > 0 {}
    drop(reader);
    Rc::try_unwrap(watch).unwrap()
}

#[test]
fn the_watch_counts_bytes_and_recognises_ages_magic() {
    let age = watched(b"age-encryption.org/v1\n-> scrypt");
    assert_eq!(age.bytes.get(), 31);
    assert!(age.at_end.get() && age.starts_like_age());
    assert!(watched(b"age-enc").starts_like_age());
    assert!(watched(b"").starts_like_age());
    assert!(!watched(b"plain text, not an archive").starts_like_age());
}

#[test]
fn reading_errors_are_told_apart() {
    let watch = Watch::default();
    let error = || anyhow::anyhow!("e");
    let eof = Some(io::ErrorKind::UnexpectedEof);
    assert!(matches!(reading(error(), eof, &watch), Problem::Truncated));
    let invalid = Some(io::ErrorKind::InvalidData);
    assert!(matches!(
        reading(error(), invalid, &watch),
        Problem::Damaged(_)
    ));
    assert!(matches!(
        reading(error(), None, &watch),
        Problem::Contents(_)
    ));
    watch.at_end.set(true);
    assert!(matches!(
        reading(error(), invalid, &watch),
        Problem::Truncated
    ));
}
