//! Everything Snugg does that isn't drawing a window.

pub mod crypto;
pub mod drive;
pub mod error;
pub mod library;
pub mod media;
pub mod oauth;
#[cfg(test)]
mod properties;
pub mod recovery;
pub mod remote;
pub mod search;
pub mod store;
pub mod sync;
pub mod vault;

pub use error::{Error, Result};
pub use vault::Vault;
