//! Image assets: content-addressed files inside a bundle (`assets/<sha256:16>.<ext>`).
//! Images added to a document are staged in memory until it is saved, because an
//! unsaved document has no bundle directory yet.

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use base64::Engine;
use serde_json::Value as Json;
use sha2::{Digest, Sha256};

use crate::{Result, ServiceError};

/// An image in memory, and its hash when that isn't the one it is named after.
struct Staged {
    bytes: Vec<u8>,
    altered: Option<String>,
}

static STAGED: Mutex<BTreeMap<String, Staged>> = Mutex::new(BTreeMap::new());

/// Set by a process that serves several editors at once (`quire serve`, one per browser tab):
/// there, one editor opening a document must not drop the images another has staged but not
/// saved yet, so staged images are kept until the process ends.
static SHARED: AtomicBool = AtomicBool::new(false);

/// This process serves several editors at once: keep every staged image (see [`SHARED`]).
pub fn serve_many_editors() {
    SHARED.store(true, Ordering::Relaxed);
}

/// The staging area. A poisoned lock (a panic while another thread held it) still holds
/// complete map entries, so its data is recovered rather than crashing the caller.
fn staging() -> std::sync::MutexGuard<'static, BTreeMap<String, Staged>> {
    STAGED.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

pub(crate) const IMAGE_TYPES: &[(&str, &str)] = &[
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("gif", "image/gif"),
    ("svg", "image/svg+xml"),
    ("webp", "image/webp"),
];

const MAX_IMAGE_BYTES: usize = 50 << 20;

pub(crate) fn mime(src: &str) -> Option<&'static str> {
    let ext = src.rsplit('.').next()?.to_ascii_lowercase();
    IMAGE_TYPES.iter().find(|(e, _)| *e == ext).map(|(_, m)| *m)
}

/// Stage image bytes; returns the asset path to reference from the document.
pub fn stage(bytes: Vec<u8>, ext: &str) -> Result<String> {
    let ext = ext.trim_start_matches('.').to_ascii_lowercase();
    let ext = if ext == "jpeg" { "jpg".to_string() } else { ext };
    if mime(&format!("x.{ext}")).is_none() {
        return Err(ServiceError(format!("unsupported image type .{ext} (use PNG, JPEG, GIF, SVG or WebP)")));
    }
    if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
        return Err(ServiceError("the image is empty or larger than 50 MB".into()));
    }
    let name = format!("assets/{}.{ext}", short_hash(&bytes));
    staging().insert(name.clone(), Staged { bytes, altered: None });
    Ok(name)
}

/// What an image is called after: the first 8 bytes of its SHA-256.
fn short_hash(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().take(8).map(|b| format!("{b:02x}")).collect()
}

/// The hash of an image that isn't the one its name was made from (someone put another picture
/// in its place), `None` when it is.
fn altered(src: &str, bytes: &[u8]) -> Option<String> {
    let named = src.strip_prefix("assets/").and_then(|f| f.split_once('.')).map(|(hash, _)| hash);
    Some(short_hash(bytes)).filter(|hash| !named.is_some_and(|n| n.eq_ignore_ascii_case(hash)))
}

/// The images of `doc` whose content isn't what their name says, with the hash of what they hold.
/// Images that can't be read (a link leaves them out) are not among them: the page shows they
/// are missing. Those on disk, in the document at `bundle`, are read once until they change.
pub(crate) fn altered_in(doc: &Json, bundle: Option<&Path>) -> BTreeMap<String, String> {
    type Read = BTreeMap<(std::path::PathBuf, String), (String, Option<String>)>;
    static READ: Mutex<Read> = Mutex::new(BTreeMap::new());
    let bundle = bundle.filter(|b| !b.as_os_str().is_empty());
    let one = |src: &str| -> Option<String> {
        if let Some(staged) = staging().get(src) {
            return staged.altered.clone();
        }
        let bundle = bundle?;
        let file = if quire_doc::is_single_file(bundle) {
            bundle.into()
        } else {
            crate::bundle_dir(bundle).join(src)
        };
        let meta = std::fs::metadata(&file).ok()?;
        let stamp = format!("{:?} {}", meta.modified().ok(), meta.len());
        let key = (bundle.to_path_buf(), src.to_string());
        let mut read = READ.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some((_, found)) = read.get(&key).filter(|(s, _)| *s == stamp) {
            return found.clone();
        }
        let found = altered(src, &crate::asset_bytes(bundle, src).ok()?);
        // another document's images are not asked about again
        read.retain(|(b, _), _| b == bundle);
        read.insert(key, (stamp, found.clone()));
        found
    };
    referenced(doc)
        .into_iter()
        .filter(|src| crate::checked_asset(src).is_ok())
        .filter_map(|src| one(&src).map(|hash| (src, hash)))
        .collect()
}

/// Stage an asset under the name it already has inside a bundle (a `.quirez` opened in memory).
pub(crate) fn stage_named(name: &str, bytes: Vec<u8>) -> Result<()> {
    crate::checked_asset(name)?;
    let altered = altered(name, &bytes);
    staging().insert(name.to_string(), Staged { bytes, altered });
    Ok(())
}

pub fn stage_file(path: &Path) -> Result<String> {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_string();
    stage(quire_doc::read_file_with(path, MAX_IMAGE_BYTES as u64)?, &ext)
}

pub fn stage_base64(data: &str, ext: &str) -> Result<String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data.trim())
        .map_err(|e| ServiceError(format!("invalid image data: {e}")))?;
    stage(bytes, ext)
}

pub(crate) fn staged(src: &str) -> Option<Vec<u8>> {
    staging().get(src).map(|s| s.bytes.clone())
}

/// Whether `src` is an image added since the document was opened (it has no bundle yet).
pub fn is_staged(src: &str) -> bool {
    staging().contains_key(src)
}

/// Forget the staged images not named in `keep` (the assets the document now shown uses).
/// Called when the editor switches to another document. A process serving several editors
/// keeps them all: another editor may still need its own.
pub fn release_unreferenced(keep: &BTreeSet<String>) {
    if SHARED.load(Ordering::Relaxed) {
        return;
    }
    staging().retain(|name, _| keep.contains(name));
}

/// Whether a file on disk is an image a document can hold, by its extension.
pub fn is_image(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| mime(&format!("x.{e}")).is_some())
}

/// Every asset path the document references (images, page backgrounds, legacy blobs): any
/// string value that starts with `assets/`, whatever its key, so an asset a newer version
/// refers to under another name is still kept.
pub(crate) fn referenced(doc: &Json) -> BTreeSet<String> {
    fn walk(v: &Json, out: &mut BTreeSet<String>) {
        match v {
            Json::Object(m) => m.values().for_each(|x| walk(x, out)),
            Json::Array(a) => a.iter().for_each(|x| walk(x, out)),
            Json::String(s) if s.starts_with("assets/") => {
                out.insert(s.clone());
            }
            _ => {}
        }
    }
    let mut out = BTreeSet::new();
    walk(doc, &mut out);
    out
}

/// `assets/<name>` with nothing that climbs out of the folder: safe to join to a bundle path.
fn is_plain_path(src: &str) -> bool {
    src.split('/').all(|c| !c.is_empty() && c != "." && c != ".." && !c.contains(['\\', ':']))
        && !src.is_empty()
}

/// A regular file (not a link to one, not a folder).
pub(crate) fn is_regular(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_file())
}

/// The bytes of `src` inside the bundle folder `from`, when it is a regular file that is
/// not reached through a link. A link is refused with a warning (it could name any file on
/// the disk), the same as when reading an asset for display.
fn read_from(from: &Path, src: &str, warnings: &mut Vec<String>) -> Option<Vec<u8>> {
    let path = from.join(src);
    let meta = std::fs::symlink_metadata(&path).ok()?;
    let linked_dir = std::fs::symlink_metadata(from.join("assets")).is_ok_and(|m| m.file_type().is_symlink());
    if meta.file_type().is_symlink() || linked_dir {
        warnings.push(format!("{src} is a link and was not copied"));
        return None;
    }
    if !meta.file_type().is_file() {
        return None;
    }
    if meta.len() > MAX_IMAGE_BYTES as u64 * 2 {
        warnings.push(format!("{src} is too large and was not copied"));
        return None;
    }
    match std::fs::read(&path) {
        Ok(b) => Some(b),
        Err(e) => {
            warnings.push(format!("{src} could not be read and was not copied: {e}"));
            None
        }
    }
}

/// Whether the file at `target` already holds `bytes`: same length first, then the content.
fn holds(target: &Path, bytes: &[u8]) -> bool {
    let Ok(meta) = std::fs::symlink_metadata(target) else { return false };
    meta.file_type().is_file()
        && meta.len() == bytes.len() as u64
        && std::fs::read(target).is_ok_and(|have| have == bytes)
}

/// Make sure every referenced asset exists in `dir` with the right content: write staged ones
/// and copy the rest from the bundle folder the document was opened from (Save As).
///
/// Each file is written to a temporary name and renamed into place, so a crash leaves the old
/// file or the new one, never half an image under its final name; and a file that is already
/// there is compared with the bytes it should hold and rewritten when it differs (a half-written
/// image from an earlier crash is repaired by the next save). Links are never followed: what
/// can't be copied is reported in `warnings` and the save carries on.
pub(crate) fn write_into(
    dir: &Path,
    doc: &Json,
    from: Option<&Path>,
    warnings: &mut Vec<String>,
) -> Result<()> {
    // saving in place: the source files are the targets, there is nothing to copy
    let from = from.filter(|f| !crate::same_place(f, dir));
    for src in referenced(doc) {
        if !is_plain_path(&src) {
            continue;
        }
        let target = dir.join(&src);
        let bytes = match staged(&src) {
            Some(b) => Some(b),
            None => from.and_then(|f| read_from(f, &src, warnings)),
        };
        let Some(bytes) = bytes else {
            // nothing to write from: a file already in place stays as it is
            if std::fs::symlink_metadata(&target).is_ok_and(|m| m.file_type().is_symlink()) {
                warnings.push(format!("{src} is a link and cannot be used"));
            }
            continue;
        };
        if holds(&target, &bytes) {
            continue;
        }
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)?;
        }
        if std::fs::symlink_metadata(&target).is_ok_and(|m| m.file_type().is_symlink()) {
            std::fs::remove_file(&target)?; // replaced by a real file, never written through
        }
        quire_doc::write_atomic(&target, &bytes)?;
    }
    Ok(())
}

/// Remove files in `dir/assets` the document no longer references: what an older document
/// saved over this folder left behind. Links are removed as links, never followed.
pub(crate) fn remove_stale(dir: &Path, doc: &Json) {
    let keep = referenced(doc);
    let Ok(entries) = std::fs::read_dir(dir.join("assets")) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || keep.contains(&format!("assets/{name}")) {
            continue;
        }
        if std::fs::symlink_metadata(entry.path()).is_ok_and(|m| !m.file_type().is_dir()) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// Tests share the staging area, and releasing clears it, so each test that stages images or
/// opens or makes documents holds this guard for its whole run.
#[cfg(test)]
pub(crate) fn test_guard() -> std::sync::MutexGuard<'static, ()> {
    static TESTS: Mutex<()> = Mutex::new(());
    TESTS.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn images_are_known_by_their_extension() {
        assert!(is_image(Path::new("/photos/Beam.JPG")));
        assert!(is_image(Path::new("diagram.svg")));
        assert!(!is_image(Path::new("/home/me/.ssh/id_ed25519")));
        assert!(!is_image(Path::new("notes.png.txt")));
    }

    #[test]
    fn only_staged_images_count_as_staged() -> Result<()> {
        let _guard = test_guard();
        let src = stage(b"\x89PNG\r\n\x1a\nstaged-check".to_vec(), "png")?;
        assert!(is_staged(&src));
        assert!(!is_staged("assets/0000000000000000.png"));
        Ok(())
    }

    #[test]
    fn releasing_keeps_only_the_images_named() -> Result<()> {
        let _guard = test_guard();
        let kept = stage(b"\x89PNG\r\n\x1a\nkept-by-document".to_vec(), "png")?;
        let dropped = stage(b"\x89PNG\r\n\x1a\nused-by-old-document".to_vec(), "png")?;
        release_unreferenced(&BTreeSet::from([kept.clone()]));
        assert!(is_staged(&kept));
        assert!(!is_staged(&dropped));
        // leave the area empty for the next test
        release_unreferenced(&BTreeSet::new());
        assert!(!is_staged(&kept));
        Ok(())
    }
}
