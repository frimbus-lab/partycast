//! The realtime WebSocket: everything that changes on the server, pushed to
//! every connected client, plus presence and typing.

mod hub;
mod socket;

pub use hub::Hub;
pub use socket::upgrade;
