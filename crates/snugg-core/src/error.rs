use thiserror::Error;

#[derive(Debug, Error)]
pub enum Error {
    #[error("That password doesn't match this vault.")]
    WrongPassword,
    #[error("That recovery key doesn't match this vault.")]
    WrongRecoveryKey,
    #[error(
        "That doesn't look like a complete recovery key. Check for a missing or mistyped character."
    )]
    MalformedRecoveryKey,
    #[error("Choose a stronger password. {0}")]
    WeakPassword(String),
    #[error("This data failed its integrity check. It may be damaged or altered.")]
    Tampered,
    #[error("This vault was made by a newer version of Snugg.")]
    UnsupportedVersion,
    #[error("The vault is locked.")]
    Locked,
    #[error("That item no longer exists.")]
    NotFound,
    #[error("This file hasn't been downloaded to this device yet.")]
    NotDownloaded,
    #[error("{0}")]
    Invalid(String),
    #[error("Google Drive isn't connected.")]
    NotConnected,
    #[error("Google Drive access has expired. Connect again to keep syncing.")]
    AuthExpired,
    #[error("Can't reach the internet right now.")]
    Offline,
    #[error("Your Google Drive is full.")]
    QuotaExceeded,
    #[error("Google Drive reported a problem: {0}")]
    Remote(String),
    #[error("Cancelled.")]
    Cancelled,
    #[error("A file couldn't be read or written: {0}")]
    Io(#[from] std::io::Error),
    #[error("The vault database reported a problem: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("The vault contains data Snugg can't read: {0}")]
    Json(#[from] serde_json::Error),
}

impl Error {
    pub fn invalid(message: impl Into<String>) -> Self {
        Self::Invalid(message.into())
    }
}

pub type Result<T> = std::result::Result<T, Error>;
