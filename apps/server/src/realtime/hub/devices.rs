//! Events about a member's own devices: their device list and the sibling
//! messages between them (chat.md §11, §13).

use std::sync::Arc;

use partycast_protocol::{Device, InboxMessage, ServerFrame, close};

use super::{Closes, Event, Hub};

impl Hub {
    /// Sends a member's devices to their own connections, then closes the
    /// connections of the key `revoked`, if any, with `DEVICE_REVOKED`.
    pub fn devices_updated(&self, member_id: u64, devices: Vec<Device>, revoked: Option<u64>) {
        let mut state = self.lock();
        let frame = |seq| ServerFrame::DevicesUpdated { seq, devices };
        let closes = revoked.map(|key_id| Closes::Key(key_id, close::DEVICE_REVOKED));
        self.publish_event(&mut state, (Some(member_id), closes), true, frame);
    }

    /// Sends a member's devices to their own connections, then closes all of
    /// them with `DEVICE_REVOKED`: a recovery link signed out every key but
    /// one that has no connection yet.
    pub fn devices_signed_out(&self, member_id: u64, devices: Vec<Device>) {
        let mut state = self.lock();
        let frame = |seq| ServerFrame::DevicesUpdated { seq, devices };
        let closes = Closes::Member(member_id, close::DEVICE_REVOKED);
        self.publish_event(&mut state, (Some(member_id), Some(closes)), true, frame);
    }

    /// Sends a sibling message to the connections of its recipient key, key
    /// `key_id` of member `member_id`. Not replayed: clients list their
    /// inbox after every `ready`, and a replay buffer of sealed messages
    /// would hold too much.
    pub fn inbox(&self, (member_id, key_id): (u64, u64), message: InboxMessage) {
        let mut state = self.lock();
        state.seq += 1;
        let seq = state.seq;
        let event = Arc::new(Event {
            seq,
            audience: Some(member_id),
            key: Some(key_id),
            frame: ServerFrame::Inbox { seq, message },
            closes: None,
        });
        // Fails only when nobody is connected, which is fine.
        let _ = self.sender.send(event);
    }
}
