//! Receiving an upload: the body is streamed to a staged file while it is
//! hashed, counted and typed, so a file is never held whole in memory, and
//! the upload stops as soon as it passes the size limit or the quota.

use std::io::{BufReader, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::body::{Body, Bytes};
use http_body_util::BodyExt;
use sha2::{Digest, Sha256};
use tokio::sync::mpsc;

use super::dimensions;
use super::sniff::{self, HEAD, TextCheck};
use crate::blobs::BlobStore;

/// Chunks waiting between the request and the file, at most: the memory one
/// upload holds is about this many network frames.
const QUEUE: usize = 8;

/// A received file, staged until it is adopted into the store or discarded.
#[derive(Debug)]
pub struct Received {
    pub staged: PathBuf,
    pub digest: String,
    pub size: u64,
    pub media_type: &'static str,
    pub dimensions: Option<(u32, u32)>,
}

/// Why an upload was not taken.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// Larger than the limit for one file.
    TooLarge,
    /// Would pass the quota for all attachments.
    StorageFull,
    /// No bytes at all.
    Empty,
    /// The request broke off.
    BrokeOff,
}

#[derive(Debug)]
pub enum Failure {
    Refused(Refusal),
    Failed(anyhow::Error),
}

/// How many bytes an upload may have: the file limit, and the room the
/// quota leaves.
#[derive(Debug, Clone, Copy)]
pub struct Budget {
    pub max_file: u64,
    pub room: u64,
}

/// Streams `body` into a staged file of `store`.
///
/// # Errors
/// Refuses an upload over the budget, an empty one and one that breaks off,
/// leaving nothing behind; fails when the file cannot be written.
pub async fn receive(
    store: Arc<dyn BlobStore>,
    body: Body,
    budget: Budget,
) -> Result<Received, Failure> {
    let (sender, chunks) = mpsc::channel::<Bytes>(QUEUE);
    let writer = tokio::task::spawn_blocking(move || write(&*store, chunks));
    let fed = feed(body, &sender, budget).await;
    drop(sender);
    let file = writer
        .await
        .map_err(|error| Failure::Failed(error.into()))?
        .map_err(Failure::Failed)?;
    let refusal = match fed {
        Err(refusal) => Some(refusal),
        Ok(()) if file.size == 0 => Some(Refusal::Empty),
        Ok(()) => None,
    };
    match refusal {
        Some(refusal) => {
            discard(&file.staged);
            Err(Failure::Refused(refusal))
        }
        None => Ok(file),
    }
}

/// Removes a staged file that will not be adopted. A failure only leaves a
/// file that the next start removes.
pub fn discard(staged: &Path) {
    if let Err(error) = std::fs::remove_file(staged) {
        tracing::warn!(%error, "could not remove a staged upload");
    }
}

async fn feed(mut body: Body, sender: &mpsc::Sender<Bytes>, budget: Budget) -> Result<(), Refusal> {
    let mut total: u64 = 0;
    while let Some(frame) = body.frame().await {
        let frame = frame.map_err(|_| Refusal::BrokeOff)?;
        let Ok(data) = frame.into_data() else {
            continue;
        };
        total += data.len() as u64;
        if total > budget.max_file {
            return Err(Refusal::TooLarge);
        }
        if total > budget.room {
            return Err(Refusal::StorageFull);
        }
        if sender.send(data).await.is_err() {
            // The writer stopped; its error is the one reported.
            return Ok(());
        }
    }
    Ok(())
}

/// Writes every chunk to a staged file, then types it.
fn write(store: &dyn BlobStore, receiver: mpsc::Receiver<Bytes>) -> anyhow::Result<Received> {
    let (file, staged) = store.stage()?;
    let written = write_to(file, &staged, receiver);
    if written.is_err() {
        discard(&staged);
    }
    written
}

fn write_to(
    mut file: std::fs::File,
    staged: &Path,
    mut receiver: mpsc::Receiver<Bytes>,
) -> anyhow::Result<Received> {
    let mut hasher = Sha256::new();
    let mut head = Vec::with_capacity(HEAD);
    let mut text = TextCheck::default();
    let mut size = 0u64;
    while let Some(chunk) = receiver.blocking_recv() {
        hasher.update(&chunk);
        text.feed(&chunk);
        let wanted = HEAD.saturating_sub(head.len()).min(chunk.len());
        head.extend_from_slice(&chunk[..wanted]);
        file.write_all(&chunk)?;
        size += chunk.len() as u64;
    }
    file.sync_all()?;
    drop(file);
    let media_type = sniff::media_type(&head, &text);
    let mut reader = BufReader::new(std::fs::File::open(staged)?);
    let dimensions = dimensions::read(&mut reader, media_type)?;
    Ok(Received {
        staged: staged.to_path_buf(),
        digest: data_encoding::HEXLOWER.encode(&hasher.finalize()),
        size,
        media_type,
        dimensions,
    })
}
