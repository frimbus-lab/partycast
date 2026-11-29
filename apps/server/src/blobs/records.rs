//! What each blob is, kept in the `blobs` table: what it is for, media type,
//! size, image dimensions, and who uploaded it.

use rusqlite::{Connection, OptionalExtension, params};

/// What a blob is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BlobKind {
    /// A member's picture: a square PNG.
    Avatar,
}

impl BlobKind {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Avatar => "avatar",
        }
    }

    fn from_name(name: &str) -> Option<Self> {
        (name == "avatar").then_some(Self::Avatar)
    }
}

/// A blob's record.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BlobRecord {
    pub digest: String,
    pub kind: BlobKind,
    pub media_type: String,
    pub size: u64,
    /// Width and height in pixels, for images.
    pub dimensions: Option<(u32, u32)>,
}

/// Records a stored blob; recording one already known changes nothing.
///
/// # Errors
/// Fails on a database error.
pub fn record(
    connection: &Connection,
    blob: &BlobRecord,
    uploaded_by: Option<u64>,
    now: i64,
) -> rusqlite::Result<()> {
    let (width, height) = blob.dimensions.unzip();
    connection.execute(
        "INSERT INTO blobs (digest, kind, media_type, size, width, height, uploaded_by, created_at) \
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) ON CONFLICT (digest) DO NOTHING",
        params![
            blob.digest,
            blob.kind.as_str(),
            blob.media_type,
            blob.size,
            width,
            height,
            uploaded_by,
            now
        ],
    )?;
    Ok(())
}

/// The record of `digest`, if a blob of a kind this server knows has it.
///
/// # Errors
/// Fails on a database error.
pub fn get(connection: &Connection, digest: &str) -> rusqlite::Result<Option<BlobRecord>> {
    let record = connection
        .query_row(
            "SELECT digest, kind, media_type, size, width, height FROM blobs WHERE digest = ?1",
            [digest],
            |row| {
                let kind: String = row.get(1)?;
                let width: Option<u32> = row.get(4)?;
                let height: Option<u32> = row.get(5)?;
                let Some(kind) = BlobKind::from_name(&kind) else {
                    return Ok(None);
                };
                Ok(Some(BlobRecord {
                    digest: row.get(0)?,
                    kind,
                    media_type: row.get(2)?,
                    size: row.get(3)?,
                    dimensions: width.zip(height),
                }))
            },
        )
        .optional()?;
    Ok(record.flatten())
}

/// An avatar blob nothing shows: no member's picture and not the server's
/// icon (ADR 0022). `blobs.digest` is the blob in question.
const UNSHOWN: &str = "blobs.kind = 'avatar' \
     AND NOT EXISTS (SELECT 1 FROM members WHERE members.avatar = blobs.digest) \
     AND NOT EXISTS (SELECT 1 FROM server_profile WHERE server_profile.icon = blobs.digest)";

/// How many avatars `member` uploaded that nothing shows.
///
/// # Errors
/// Fails on a database error.
pub fn unused_uploads(connection: &Connection, member: u64) -> rusqlite::Result<u32> {
    connection.query_row(
        &format!("SELECT count(*) FROM blobs WHERE uploaded_by = ?1 AND {UNSHOWN}"),
        [member],
        |row| row.get(0),
    )
}

/// Forgets the avatar `digest` if nothing shows it, and says whether it did:
/// its bytes can then be removed from the store.
///
/// # Errors
/// Fails on a database error.
pub fn forget_unused_avatar(connection: &Connection, digest: &str) -> rusqlite::Result<bool> {
    let removed = connection.execute(
        &format!("DELETE FROM blobs WHERE digest = ?1 AND {UNSHOWN}"),
        [digest],
    )?;
    Ok(removed > 0)
}

/// Forgets every avatar `member` uploaded that nothing shows, before they are
/// deleted: nobody could show those afterwards. Returns their digests, whose
/// bytes can then be removed from the store.
///
/// # Errors
/// Fails on a database error.
pub fn forget_unused_uploads(
    connection: &Connection,
    member: u64,
) -> rusqlite::Result<Vec<String>> {
    let mut statement = connection.prepare(&format!(
        "DELETE FROM blobs WHERE uploaded_by = ?1 AND {UNSHOWN} RETURNING digest"
    ))?;
    statement.query_map([member], |row| row.get(0))?.collect()
}
