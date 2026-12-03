//! The periodic check of a connection's session (realtime.md §3): one whose
//! session ended closes with `UNAUTHORIZED`, or with `DEVICE_REVOKED` when it
//! ended because its key was revoked.

use partycast_protocol::close;

use super::send::{End, removal_reason};
use crate::db::unix_time;
use crate::http::AppState;
use crate::{devices, sessions};

/// Checks that the session behind `token`, signed in with key `key_id`, is
/// still live; otherwise returns how the connection closes.
pub async fn session(state: &AppState, token: &str, key_id: u64) -> Result<(), End> {
    let token = token.to_owned();
    let ended = state
        .db
        .call(move |connection| {
            if sessions::authenticate(connection, &token, unix_time())?.is_some() {
                return Ok(None);
            }
            let revoked = devices::is_revoked_id(connection, key_id)?;
            Ok::<_, anyhow::Error>(Some(revoked))
        })
        .await;
    match ended {
        Ok(None) => Ok(()),
        Ok(Some(true)) => {
            let code = close::DEVICE_REVOKED;
            Err(Some((code, removal_reason(code))))
        }
        Ok(Some(false)) | Err(_) => Err(Some((close::UNAUTHORIZED, "session ended"))),
    }
}
