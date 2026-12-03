//! What one connection may receive (ADR 0024). A new member sees only the
//! welcome channel: no events about other channels, and no voice. When what a
//! member may see changes, because they were approved, made a new member, or
//! the welcome channel changed, their connection closes with `ACCESS_CHANGED`
//! and the client reconnects into a stream that does not resume, refetching
//! what it shows.

use std::borrow::Cow;

use partycast_protocol::{Device, Member, Role, ServerFrame, close};
use rusqlite::Connection;

use super::hub::Event;
use crate::server_profile;

/// Who is on a connection, and what they may see, as when it opened.
#[derive(Debug, Clone, Copy)]
pub struct Access {
    pub member_id: u64,
    /// The id of the key the connection signed in with.
    pub key_id: u64,
    pub new_member: bool,
    pub welcome: Option<u64>,
}

impl Access {
    /// The access of a connection `member` opens now. Read while holding the
    /// database, with the connection subscribing before it is let go, so no
    /// change to what they see falls between the read and the subscription.
    ///
    /// # Errors
    /// Fails on a database error.
    pub fn read(connection: &Connection, member: &Member, key_id: u64) -> rusqlite::Result<Self> {
        let welcome = server_profile::welcome_channel(connection)?;
        Ok(Self::new((member.id, key_id), member.role, welcome))
    }

    pub fn new((member_id, key_id): (u64, u64), role: Role, welcome: Option<u64>) -> Self {
        Self {
            member_id,
            key_id,
            new_member: role == Role::NewMember,
            welcome,
        }
    }

    /// Whether the member sees channel `channel_id`, such as to type in it.
    pub fn sees_channel(&self, channel_id: u64) -> bool {
        !self.new_member || self.welcome == Some(channel_id)
    }

    /// Whether the connection receives `event`.
    pub fn sees(&self, event: &Event) -> bool {
        event.is_for(self.member_id)
            && event.key.is_none_or(|key_id| key_id == self.key_id)
            && (!self.new_member || self.sees_frame(&event.frame))
    }

    /// The frame as this connection receives it: a device list marks the
    /// connection's own key as `current`, and a recovery phrase says whether
    /// that key may approve its pending change.
    pub fn tailor<'a>(&self, event: &'a Event) -> Cow<'a, ServerFrame> {
        match &event.frame {
            ServerFrame::DevicesUpdated { seq, devices } => {
                let devices = (devices.iter())
                    .map(|device| Device {
                        current: device.id == self.key_id,
                        ..device.clone()
                    })
                    .collect();
                Cow::Owned(ServerFrame::DevicesUpdated { seq: *seq, devices })
            }
            ServerFrame::RecoveryUpdated { seq, recovery } => {
                let mut recovery = recovery.clone();
                if let Some(pending) = &mut recovery.pending {
                    pending.approvable = event.approvers.contains(&self.key_id);
                }
                Cow::Owned(ServerFrame::RecoveryUpdated {
                    seq: *seq,
                    recovery,
                })
            }
            frame => Cow::Borrowed(frame),
        }
    }

    /// The close code that ends the connection after `event`, if any.
    pub fn closing(&self, event: &Event) -> Option<u16> {
        let changed = self.changes_access(&event.frame);
        (event.closing(self.member_id, self.key_id)).or(changed.then_some(close::ACCESS_CHANGED))
    }

    /// What a new member sees: frames about the welcome channel, and every
    /// frame that is about no channel (members, presence, the server).
    fn sees_frame(&self, frame: &ServerFrame) -> bool {
        let welcome = |channel_id: u64| self.sees_channel(channel_id);
        match frame {
            ServerFrame::MessageCreated { message, .. }
            | ServerFrame::MessageUpdated { message, .. } => welcome(message.channel_id),
            ServerFrame::ChannelCreated { channel, .. }
            | ServerFrame::ChannelUpdated { channel, .. } => welcome(channel.id),
            ServerFrame::MessageDeleted { channel_id, .. }
            | ServerFrame::ChannelDeleted { channel_id, .. }
            | ServerFrame::Typing { channel_id, .. } => welcome(*channel_id),
            ServerFrame::VoiceJoined { .. }
            | ServerFrame::VoiceUpdated { .. }
            | ServerFrame::VoiceLeft { .. } => false,
            _ => true,
        }
    }

    /// Whether `frame` changes what this connection's member may see.
    fn changes_access(&self, frame: &ServerFrame) -> bool {
        match frame {
            ServerFrame::MemberUpdated { member, .. } if member.id == self.member_id => {
                (member.role == Role::NewMember) != self.new_member
            }
            ServerFrame::ServerUpdated { server, .. } => {
                self.new_member && server.welcome_channel_id != self.welcome
            }
            _ => false,
        }
    }
}

#[cfg(test)]
mod tests;
