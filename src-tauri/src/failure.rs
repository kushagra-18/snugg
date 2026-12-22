use serde::Serialize;
use snugg_core::Error;

/// What the interface learns about a failure: a stable code and a sentence.
#[derive(Debug, Serialize)]
pub struct Failure {
    code: &'static str,
    message: String,
}

pub type Outcome<T> = Result<T, Failure>;

impl From<Error> for Failure {
    fn from(error: Error) -> Self {
        let code = match error {
            Error::WrongPassword => "wrong-password",
            Error::WrongRecoveryKey | Error::MalformedRecoveryKey => "wrong-recovery-key",
            Error::WeakPassword(_) => "weak-password",
            Error::Locked => "locked",
            Error::Cancelled => "cancelled",
            Error::NotFound => "not-found",
            Error::NotDownloaded => "not-downloaded",
            Error::NotConnected | Error::AuthExpired => "not-connected",
            Error::Offline => "offline",
            _ => "other",
        };
        Self { code, message: error.to_string() }
    }
}
