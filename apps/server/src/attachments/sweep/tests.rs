use std::fs::File;
use std::path::Path;

use super::*;
use crate::blobs::FsBlobStore;
use crate::blobs::records::{BlobKind, BlobRecord};
use crate::db::Database;

/// Makes the blob `digest` in `data_dir` look `by` old.
fn age(data_dir: &Path, digest: &str, by: Duration) {
    let path = data_dir.join(format!(
        "blobs/sha256/{}/{}/{digest}",
        &digest[..2],
        &digest[2..4]
    ));
    let file = File::options().append(true).open(path).unwrap();
    file.set_modified(SystemTime::now() - by).unwrap();
}

fn avatar(digest: &str) -> BlobRecord {
    BlobRecord {
        digest: digest.to_owned(),
        kind: BlobKind::Avatar,
        media_type: "image/png".into(),
        size: 1,
        dimensions: Some((1, 1)),
    }
}

#[tokio::test]
async fn removes_old_files_without_a_record_and_keeps_the_rest() {
    let dir = tempfile::tempdir().unwrap();
    let db = Database::open(dir.path()).unwrap();
    let store = FsBlobStore::in_data_dir(dir.path());
    let old = store.put(b"left by a crash").unwrap();
    let fresh = store.put(b"being recorded now").unwrap();
    let kept = store.put(b"a recorded picture").unwrap();
    age(dir.path(), &old, ORPHAN_GRACE);
    age(dir.path(), &kept, ORPHAN_GRACE * 2);
    let record = avatar(&kept);
    let (sweeper, now) = (store.clone(), SystemTime::now());
    let swept = db
        .call(move |connection| {
            connection.execute(
                "INSERT INTO members (id, nickname, role, joined_at) VALUES (1, 'Ana', 'member', 0)",
                [],
            )?;
            blob_records::record(connection, &record, Some(1), 0)?;
            sweep(connection, &sweeper, now)
        })
        .await
        .unwrap();
    assert_eq!(swept.files, 1);
    assert_eq!(swept.records, 0, "a member's unused upload is theirs");
    assert_eq!(store.get(&old).unwrap(), None);
    assert!(store.get(&fresh).unwrap().is_some());
    assert!(store.get(&kept).unwrap().is_some());
}

#[tokio::test]
async fn an_avatar_nobody_owns_or_shows_is_forgotten() {
    let dir = tempfile::tempdir().unwrap();
    let db = Database::open(dir.path()).unwrap();
    let store = FsBlobStore::in_data_dir(dir.path());
    let digest = store.put(b"a picture a crash left").unwrap();
    let record = avatar(&digest);
    let sweeper = store.clone();
    let swept = db
        .call(move |connection| {
            blob_records::record(connection, &record, None, 0)?;
            sweep(connection, &sweeper, SystemTime::now())
        })
        .await
        .unwrap();
    assert_eq!(
        swept,
        Swept {
            pending: 0,
            records: 1,
            files: 0
        }
    );
    assert_eq!(store.get(&digest).unwrap(), None);
}
