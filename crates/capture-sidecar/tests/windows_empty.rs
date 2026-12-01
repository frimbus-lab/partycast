//! Windows only: a test binary that does nothing and links nothing of the helper's, to
//! tell a fault in the helper's code from one in any Windows test process (bisecting the
//! heap corruption `windows_loopback` showed).
#![cfg(windows)]

#[test]
fn an_empty_windows_test_passes() {}
