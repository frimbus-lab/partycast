//! The client core against a real `partycast-server` in the same process:
//! joining, signing in, chat, resuming after a drop, and the pinned
//! fingerprint. Every wait has a generous timeout that only a failing test
//! reaches; time that decides behaviour moves only on the device's manual
//! clock.

mod chat;
mod harness;
mod join;
mod resume;
mod trust;
