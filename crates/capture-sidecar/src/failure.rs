//! Why a capture could not start or go on, as the helper reports it in a `failure`
//! frame (`docs/spec/capture.md`). The app turns each into a plain-language message.

/// A reason the capture stopped, with its wire code.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum Failure {
    /// This system cannot capture one process's sound (not Windows, or before 10 2004).
    #[error("capturing one application's sound is not supported here")]
    Unsupported,
    /// The helper was started with arguments it does not understand.
    #[error("bad arguments")]
    BadArguments,
    /// The shared window no longer exists, or belongs to no process.
    #[error("the window is gone")]
    WindowNotFound,
    /// The window's process tree holds PartyCast itself, whose voice would be captured.
    #[error("the window belongs to PartyCast's own process tree")]
    OwnProcess,
    /// Windows refused: the process is elevated or protected.
    #[error("access denied")]
    AccessDenied,
    /// Windows could not start the capture.
    #[error("the capture could not start")]
    ActivationFailed,
    /// The capture stopped working while it ran.
    #[error("the capture stopped")]
    StreamFailed,
    /// The application quit.
    #[error("the application exited")]
    TargetExited,
}

const ALL: [Failure; 8] = [
    Failure::Unsupported,
    Failure::BadArguments,
    Failure::WindowNotFound,
    Failure::OwnProcess,
    Failure::AccessDenied,
    Failure::ActivationFailed,
    Failure::StreamFailed,
    Failure::TargetExited,
];

impl Failure {
    /// The code a `failure` frame carries.
    pub fn code(self) -> u16 {
        match self {
            Failure::Unsupported => 1,
            Failure::BadArguments => 2,
            Failure::WindowNotFound => 3,
            Failure::OwnProcess => 4,
            Failure::AccessDenied => 5,
            Failure::ActivationFailed => 6,
            Failure::StreamFailed => 7,
            Failure::TargetExited => 8,
        }
    }

    /// The failure a code names, if any.
    pub fn from_code(code: u16) -> Option<Failure> {
        ALL.into_iter().find(|failure| failure.code() == code)
    }

    /// Every failure, in code order.
    pub fn all() -> [Failure; 8] {
        ALL
    }

    /// The helper's exit status after reporting it: 2 for bad arguments, else 1.
    pub fn exit_code(self) -> u8 {
        if self == Failure::BadArguments { 2 } else { 1 }
    }
}
