//! What a member may see (ADR 0023): new members see only the welcome channel,
//! so every request about a channel or a message checks it first. A channel a
//! member cannot see is `not_found`, as if it did not exist.

use partycast_protocol::{Channel, Role};
use rusqlite::Connection;

use super::{ApiError, current_role};
use crate::{channels, messages, permissions, server_profile};

/// What member `member_id` may see now: their role and the welcome channel.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Sight {
    pub role: Role,
    pub welcome: Option<u64>,
}

impl Sight {
    pub(crate) fn of(connection: &Connection, member_id: u64) -> Result<Self, ApiError> {
        Ok(Self {
            role: current_role(connection, member_id)?,
            welcome: server_profile::welcome_channel(connection)?,
        })
    }

    pub(crate) fn sees(self, channel_id: u64) -> bool {
        permissions::sees_channel(self.role, self.welcome, channel_id)
    }
}

/// Channel `channel_id`, if member `member_id` sees it.
pub(crate) fn visible_channel(
    connection: &Connection,
    member_id: u64,
    channel_id: u64,
) -> Result<Channel, ApiError> {
    let channel = channels::get(connection, channel_id)?;
    match channel {
        Some(channel) if Sight::of(connection, member_id)?.sees(channel_id) => Ok(channel),
        _ => Err(ApiError::missing("channel")),
    }
}

/// The channel and author of message `id`, if member `member_id` sees it.
pub(crate) fn visible_message(
    connection: &Connection,
    member_id: u64,
    id: u64,
) -> Result<(u64, Option<u64>), ApiError> {
    match messages::locate(connection, id)? {
        Some(located) if Sight::of(connection, member_id)?.sees(located.0) => Ok(located),
        _ => Err(ApiError::missing("message")),
    }
}
