//! The realtime WebSocket: everything that changes on the server, pushed to
//! every connected client, plus presence and typing.

mod access;
mod check;
mod hub;
mod presence;
mod send;
mod socket;

pub use hub::Hub;
pub use socket::routes;
