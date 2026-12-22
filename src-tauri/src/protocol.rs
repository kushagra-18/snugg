//! `snugg://` hands decrypted previews to the webview without going through
//! IPC. It serves only types that can't run script, only while unlocked.

use std::io::{Read, Seek, SeekFrom};

use snugg_core::drive::Drive;
use snugg_core::{Error, Result, crypto, media, sync};
use tauri::http::{Request, Response, StatusCode, header};
use tauri::{AppHandle, Manager};

use crate::state::App;

const SLICE: u64 = 4 * 1024 * 1024;
const WHOLE: u64 = 512 * 1024 * 1024;

pub fn respond(handle: &AppHandle, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let built = Response::builder()
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::CONTENT_SECURITY_POLICY, "default-src 'none'; style-src 'unsafe-inline'");
    // The canvas that draws video posters needs same-origin-style access.
    let origin = request.headers().get(header::ORIGIN).and_then(|o| o.to_str().ok());
    let built = match origin {
        Some(origin) if is_ours(origin) => {
            built.header(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin)
        }
        _ => built,
    };
    let range = request.headers().get(header::RANGE).and_then(|r| r.to_str().ok());
    let reply = match serve(handle, request.uri().path(), range) {
        Ok(reply) => reply,
        Err(error) => {
            let status = match error {
                Error::Locked => StatusCode::FORBIDDEN,
                Error::NotFound | Error::NotDownloaded => StatusCode::NOT_FOUND,
                _ => StatusCode::INTERNAL_SERVER_ERROR,
            };
            return built.status(status).body(Vec::new()).expect("a valid response");
        }
    };
    let built = built
        .header(header::CONTENT_TYPE, reply.mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, reply.body.len());
    let built = match reply.range {
        Some((from, total)) => {
            let to = from + reply.body.len() as u64 - 1;
            built
                .status(StatusCode::PARTIAL_CONTENT)
                .header(header::CONTENT_RANGE, format!("bytes {from}-{to}/{total}"))
        }
        None => built,
    };
    built.body(reply.body).expect("a valid response")
}

fn is_ours(origin: &str) -> bool {
    matches!(origin, "tauri://localhost" | "http://tauri.localhost" | "https://tauri.localhost")
        || (cfg!(debug_assertions) && origin == "http://localhost:1420")
}

struct Reply {
    mime: String,
    body: Vec<u8>,
    range: Option<(u64, u64)>,
}

fn serve(handle: &AppHandle, path: &str, range: Option<&str>) -> Result<Reply> {
    let app = handle.state::<App>();
    let vault = app.vault()?;
    let mut parts = path.trim_start_matches('/').split('/');
    let (kind, id) = (parts.next().unwrap_or_default(), parts.next().unwrap_or_default());
    if !crypto::is_id(id) {
        return Err(Error::NotFound);
    }
    let row = vault.row(id)?;
    let (object, mime) = match kind {
        "thumb" => (row.thumb.ok_or(Error::NotFound)?, "image/jpeg".to_owned()),
        "file" if media::is_previewable(&row.mime) => {
            (row.object.ok_or(Error::NotFound)?, row.mime)
        }
        _ => return Err(Error::NotFound),
    };
    if !vault.has_object(&object) && sync::enabled(&vault)? {
        sync::fetch(&vault, &Drive::new(app.session(), vault.id())?, &object)?;
    }
    if range.is_some() {
        app.touch(); // Watching a film counts as being here.
    }
    let mut reader = vault.open_object(&object)?;
    let total = reader.len();
    let Some((from, to)) = range.and_then(|r| parse_range(r, total)) else {
        if total > WHOLE {
            return Err(Error::Invalid("That file is too large to preview whole.".into()));
        }
        return Ok(Reply { mime, body: reader.read_all()?, range: None });
    };
    reader.seek(SeekFrom::Start(from))?;
    let mut body = Vec::new();
    reader.take((to - from + 1).min(SLICE)).read_to_end(&mut body).map_err(crypto::unwrap_io)?;
    Ok(Reply { mime, body, range: Some((from, total)) })
}

/// A single satisfiable range, inclusive at both ends.
fn parse_range(text: &str, total: u64) -> Option<(u64, u64)> {
    let (from, to) = text.strip_prefix("bytes=")?.split_once('-')?;
    let last = total.checked_sub(1)?;
    let (from, to) = if from.is_empty() {
        (total.saturating_sub(to.parse().ok()?), last)
    } else {
        (from.parse().ok()?, to.parse().unwrap_or(last).min(last))
    };
    (from <= to).then_some((from, to))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges() {
        assert_eq!(parse_range("bytes=0-1", 10), Some((0, 1)));
        assert_eq!(parse_range("bytes=4-", 10), Some((4, 9)));
        assert_eq!(parse_range("bytes=4-99", 10), Some((4, 9)));
        assert_eq!(parse_range("bytes=-3", 10), Some((7, 9)));
        assert_eq!(parse_range("bytes=10-", 10), None);
        assert_eq!(parse_range("bytes=0-", 0), None);
        assert_eq!(parse_range("items=0-1", 10), None);
    }

    #[test]
    fn other_origins_are_strangers() {
        assert!(is_ours("tauri://localhost"));
        assert!(!is_ours("https://example.com"));
        assert!(!is_ours("null"));
    }
}
