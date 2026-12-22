//! Everything Snugg does that isn't drawing a window.

pub mod crypto;
pub mod error;
pub mod media;
pub mod store;
pub mod vault;

pub use error::{Error, Result};
pub use vault::Vault;
