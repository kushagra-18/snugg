//! File types and thumbnails.

use std::io::{BufRead, Cursor, Seek};

use image::{DynamicImage, ImageDecoder, ImageReader, Limits};

const THUMB_EDGE: u32 = 480;

pub fn mime_for(name: &str) -> &'static str {
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "heic" | "heif" => "image/heic",
        "bmp" => "image/bmp",
        "tif" | "tiff" => "image/tiff",
        "svg" => "image/svg+xml",
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "avi" => "video/x-msvideo",
        "mp3" => "audio/mpeg",
        "m4a" | "aac" => "audio/mp4",
        "wav" => "audio/wav",
        "flac" => "audio/flac",
        "ogg" | "opus" => "audio/ogg",
        "pdf" => "application/pdf",
        "txt" | "log" => "text/plain",
        "md" | "markdown" => "text/markdown",
        "csv" => "text/csv",
        "html" | "htm" => "text/html",
        "json" => "application/json",
        "xml" => "application/xml",
        "yaml" | "yml" | "toml" | "ini" | "conf" | "env" | "sh" | "rs" | "ts" | "tsx" | "js"
        | "jsx" | "py" | "go" | "c" | "h" | "cpp" | "java" | "rb" | "css" | "sql" | "pem"
        | "pub" | "key" => "text/x-source",
        "doc" | "docx" | "odt" | "rtf" | "pages" => "application/x-document",
        "xls" | "xlsx" | "ods" | "numbers" => "application/x-spreadsheet",
        "ppt" | "pptx" | "odp" | "key-presentation" => "application/x-presentation",
        "zip" | "tar" | "gz" | "7z" | "rar" | "xz" | "bz2" => "application/x-archive",
        _ => "application/octet-stream",
    }
}

/// Types a webview may render directly. Anything that can carry script (HTML,
/// XML) is left out and only ever shown as text.
pub fn is_previewable(mime: &str) -> bool {
    mime == "application/pdf"
        || ["image/", "video/", "audio/"].iter().any(|prefix| mime.starts_with(prefix))
}

pub fn is_text(mime: &str) -> bool {
    mime.starts_with("text/") || matches!(mime, "application/json" | "application/xml")
}

/// A small upright JPEG, or `None` when the image can't be decoded safely.
pub fn thumbnail<R: BufRead + Seek>(source: R) -> Option<Vec<u8>> {
    let mut reader = ImageReader::new(source).with_guessed_format().ok()?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(30_000);
    limits.max_image_height = Some(30_000);
    limits.max_alloc = Some(768 * 1024 * 1024);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().ok()?;
    let orientation = decoder.orientation().ok()?;
    let mut image = DynamicImage::from_decoder(decoder).ok()?;
    if image.width() > THUMB_EDGE || image.height() > THUMB_EDGE {
        image = image.thumbnail(THUMB_EDGE, THUMB_EDGE);
    }
    image.apply_orientation(orientation);
    encode(image)
}

fn encode(image: DynamicImage) -> Option<Vec<u8>> {
    // JPEG has no transparency, so settle the image on warm paper first.
    let mut flat = image::RgbImage::new(image.width(), image.height());
    for (to, from) in flat.pixels_mut().zip(image.to_rgba8().pixels()) {
        let alpha = from[3] as u32;
        for (c, paper) in [0xF4u32, 0xF0, 0xE9].into_iter().enumerate() {
            to[c] = ((from[c] as u32 * alpha + paper * (255 - alpha)) / 255) as u8;
        }
    }
    let mut out = Vec::new();
    let encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(Cursor::new(&mut out), 82);
    flat.write_with_encoder(encoder).ok()?;
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn thumbnails_shrink_images_and_reject_junk() {
        let mut png = Vec::new();
        DynamicImage::new_rgba8(1200, 600)
            .write_to(&mut Cursor::new(&mut png), image::ImageFormat::Png)
            .unwrap();
        let thumb = image::load_from_memory(&thumbnail(Cursor::new(png)).unwrap()).unwrap();
        assert_eq!((thumb.width(), thumb.height()), (480, 240));
        assert!(thumbnail(Cursor::new(b"not an image")).is_none());
    }

    #[test]
    fn script_bearing_types_are_never_previewed() {
        assert!(!is_previewable(mime_for("page.HTML")));
        assert!(!is_previewable(mime_for("feed.xml")));
        assert!(is_previewable(mime_for("Photo.JPG")));
        assert_eq!(mime_for("no-extension"), "application/octet-stream");
    }
}
