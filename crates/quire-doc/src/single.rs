//! `.quirez`: the same bundle tree in one ZIP file, for email and messaging (§2).
//! JSON is deflated; images are stored as they are, since they are compressed already.

use std::fs::File;
use std::io::{Cursor, Read, Seek, Write};
use std::path::{Path, PathBuf};

use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::DocError;

pub const SINGLE_FILE_EXT: &str = "quirez";

/// How much a `.quirez` may hold, so a damaged or hostile file (a ZIP bomb: a few kilobytes
/// that inflate to gigabytes) fails with a message instead of exhausting memory or disk.
#[derive(Debug, Clone, Copy)]
pub struct Limits {
    /// Entries in the archive.
    pub entries: usize,
    /// Uncompressed bytes of any one entry.
    pub entry_bytes: u64,
    /// Uncompressed bytes of all entries together.
    pub total_bytes: u64,
}

impl Default for Limits {
    fn default() -> Self {
        Limits { entries: 10_000, entry_bytes: 256 << 20, total_bytes: 1 << 30 }
    }
}

const TOO_LARGE: &str = "this file is too large or damaged";

/// Read an entry whole, never more than `limit` bytes. The size the entry declares is not
/// trusted, for allocating or for stopping: the bytes actually inflated are counted.
fn read_limited(entry: &mut impl Read, limit: u64) -> Result<Vec<u8>, String> {
    let mut data = Vec::new();
    entry.take(limit.saturating_add(1)).read_to_end(&mut data).map_err(|e| e.to_string())?;
    if data.len() as u64 > limit {
        return Err(TOO_LARGE.to_string());
    }
    Ok(data)
}

/// A file of a document that may come from anyone, whole: [`Limits::entry_bytes`] at most, and
/// only a file (a link in a shared folder may lead to a device that never ends).
pub fn read_file(path: &Path) -> std::io::Result<Vec<u8>> {
    read_file_with(path, Limits::default().entry_bytes)
}

/// [`read_file`] with another limit, in bytes.
pub fn read_file_with(path: &Path, limit: u64) -> std::io::Result<Vec<u8>> {
    if !std::fs::metadata(path)?.is_file() {
        return Err(std::io::Error::other("this is not a file"));
    }
    read_limited(&mut File::open(path)?, limit).map_err(|e| {
        if e == TOO_LARGE {
            std::io::Error::other(format!("{TOO_LARGE} (more than {} MB)", limit >> 20))
        } else {
            std::io::Error::other(e)
        }
    })
}

/// What a `.quirez` holds, as a short number: its entries' names, sizes and checksums, from the
/// directory at the end of the ZIP, so nothing is unpacked. `None` when it isn't one.
pub fn fingerprint(path: &Path) -> Option<u64> {
    let mut zip = ZipArchive::new(File::open(path).ok()?).ok()?;
    check_count(zip.len(), &Limits::default()).ok()?;
    // FNV-1a: only to tell contents apart
    let mut hash = 0xcbf2_9ce4_8422_2325_u64;
    let mut add = |bytes: &[u8]| {
        for b in bytes {
            hash = (hash ^ u64::from(*b)).wrapping_mul(0x0100_0000_01b3);
        }
    };
    for i in 0..zip.len() {
        let entry = zip.by_index_raw(i).ok()?;
        add(entry.name_raw());
        add(&entry.size().to_le_bytes());
        add(&entry.crc32().to_le_bytes());
    }
    Some(hash)
}

fn check_count(zip_len: usize, limits: &Limits) -> Result<(), String> {
    if zip_len > limits.entries { Err(TOO_LARGE.to_string()) } else { Ok(()) }
}

/// A unique temporary name beside `target`, so two saves (or a crash) never share one.
pub fn temp_beside(target: &Path) -> PathBuf {
    static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let n = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let name = target.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    target.with_file_name(format!(".{name}.{}-{n}.tmp", std::process::id()))
}

/// A new temporary file beside `target`. It is always made here, never one that was there: a link
/// waiting under that name would send what is written to wherever it leads.
fn create_temp(target: &Path) -> std::io::Result<(PathBuf, File)> {
    let mut tries = 0;
    loop {
        let tmp = temp_beside(target);
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp) {
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && tries < 1000 => tries += 1,
            r => return r.map(|f| (tmp, f)),
        }
    }
}

/// Renaming a new file over an old one replaces the file itself: the old one's permissions
/// (read-only, a shared group's write bit) are put on the new one first. Extended attributes
/// (Finder tags, quarantine marks) are not carried over; docs/02-file-format.md says so.
fn keep_permissions(old: &Path, new: &Path) {
    if let Ok(meta) = std::fs::metadata(old) {
        let _ = std::fs::set_permissions(new, meta.permissions());
    }
}

/// Write `bytes` to `path` so a reader sees the old file or the new one, never half of one:
/// to a unique temporary name beside it, flushed to disk, then renamed over it. The temporary
/// file is removed when anything fails.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let (tmp, f) = create_temp(path)?;
    let result = (|| {
        // closed before the rename (Windows can't rename an open file)
        {
            let mut f = f;
            f.write_all(bytes)?;
            f.sync_all()?;
        }
        keep_permissions(path, &tmp);
        std::fs::rename(&tmp, path)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    result
}

/// Whether `path` names a single-file document (by extension; it may not exist yet).
pub fn is_single_file(path: &Path) -> bool {
    path.extension().is_some_and(|e| e.eq_ignore_ascii_case(SINGLE_FILE_EXT))
}

fn err(path: &Path, e: impl std::fmt::Display) -> DocError {
    DocError(format!("{}: {e}", path.display()))
}

/// One file from inside a `.quirez`, or `None` when it isn't there.
pub fn read_entry(path: &Path, name: &str) -> Result<Option<Vec<u8>>, DocError> {
    let limits = Limits::default();
    let file = File::open(path).map_err(|e| err(path, e))?;
    let mut zip = ZipArchive::new(file).map_err(|e| err(path, e))?;
    check_count(zip.len(), &limits).map_err(|e| err(path, e))?;
    let mut entry = match zip.by_name(name) {
        Ok(e) => e,
        Err(zip::result::ZipError::FileNotFound) => return Ok(None),
        Err(e) => return Err(err(path, e)),
    };
    let bytes = read_limited(&mut entry, limits.entry_bytes).map_err(|e| err(path, e))?;
    Ok(Some(bytes))
}

/// Extract a `.quirez` into `dir` (entries that would land outside it are refused).
pub fn unpack(path: &Path, dir: &Path) -> Result<(), DocError> {
    unpack_with(path, dir, &Limits::default())
}

/// [`unpack`] with other [`Limits`].
pub fn unpack_with(path: &Path, dir: &Path, limits: &Limits) -> Result<(), DocError> {
    let file = File::open(path).map_err(|e| err(path, e))?;
    let mut zip = ZipArchive::new(file).map_err(|e| err(path, e))?;
    check_count(zip.len(), limits).map_err(|e| err(path, e))?;
    let mut total = 0u64;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| err(path, e))?;
        let Some(rel) = entry.enclosed_name() else {
            return Err(err(path, format!("unsafe entry name in entry {i}")));
        };
        let target = dir.join(rel);
        if entry.is_dir() {
            std::fs::create_dir_all(&target).map_err(|e| err(&target, e))?;
            continue;
        }
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|e| err(parent, e))?;
        }
        let data = read_limited(
            &mut entry,
            limits.entry_bytes.min(limits.total_bytes - total.min(limits.total_bytes)),
        )
        .map_err(|e| err(path, e))?;
        total += data.len() as u64;
        std::fs::write(&target, data).map_err(|e| err(&target, e))?;
    }
    Ok(())
}

fn files(dir: &Path, base: &Path, out: &mut Vec<PathBuf>, skipped: &mut Vec<String>) -> std::io::Result<()> {
    for entry in std::fs::read_dir(dir)? {
        let path = entry?.path();
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if name.starts_with('.') {
            continue; // .DS_Store, temporary files
        }
        let kind = std::fs::symlink_metadata(&path)?.file_type();
        if kind.is_symlink() {
            // a link could pull a file from elsewhere on the disk into a document that is mailed
            skipped.push(format!("{} is a link and was left out of the file", name));
            continue;
        }
        if kind.is_dir() {
            files(&path, base, out, skipped)?;
        } else {
            let rel = path.strip_prefix(base).map_err(std::io::Error::other)?;
            out.push(rel.to_path_buf());
        }
    }
    Ok(())
}

/// Write the bundle directory `dir` as the single file `path` (replaced atomically).
pub fn pack(dir: &Path, path: &Path) -> Result<(), DocError> {
    pack_reporting(dir, path).map(|_| ())
}

/// [`pack`], and what it left out, in words: symbolic links are never put into the file.
pub fn pack_reporting(dir: &Path, path: &Path) -> Result<Vec<String>, DocError> {
    let mut names = Vec::new();
    let mut skipped = Vec::new();
    files(dir, dir, &mut names, &mut skipped).map_err(|e| err(dir, e))?;
    let mut entries = Vec::with_capacity(names.len());
    for rel in names {
        let name = rel.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/");
        let bytes = std::fs::read(dir.join(&rel)).map_err(|e| err(&dir.join(&rel), e))?;
        entries.push((name, bytes));
    }
    let (tmp, file) = create_temp(path).map_err(|e| err(path, e))?;
    let written = (|| -> Result<(), DocError> {
        {
            let file = file;
            write_zip(&file, entries).map_err(|e| err(path, e))?;
            file.sync_all().map_err(|e| err(&tmp, e))?;
        }
        keep_permissions(path, &tmp);
        std::fs::rename(&tmp, path).map_err(|e| err(path, e))
    })();
    if written.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    written?;
    Ok(skipped)
}

/// Every file of a `.quirez` held in memory, as `(name, bytes)`: the browser has no files.
pub fn read_bytes(bytes: &[u8]) -> Result<Vec<(String, Vec<u8>)>, DocError> {
    read_bytes_with(bytes, &Limits::default())
}

/// [`read_bytes`] with other [`Limits`].
pub fn read_bytes_with(bytes: &[u8], limits: &Limits) -> Result<Vec<(String, Vec<u8>)>, DocError> {
    let fail = |e: &dyn std::fmt::Display| DocError(format!("not a Quire document: {e}"));
    let mut zip = ZipArchive::new(Cursor::new(bytes)).map_err(|e| fail(&e))?;
    check_count(zip.len(), limits).map_err(|e| fail(&e))?;
    let mut out = Vec::new();
    let mut total = 0u64;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| fail(&e))?;
        if entry.is_dir() {
            continue;
        }
        let Some(name) = entry.enclosed_name().map(|p| p.to_string_lossy().replace('\\', "/")) else {
            return Err(fail(&format!("unsafe entry name in entry {i}")));
        };
        let room = limits.total_bytes.saturating_sub(total);
        let data = read_limited(&mut entry, limits.entry_bytes.min(room)).map_err(|e| fail(&e))?;
        total += data.len() as u64;
        out.push((name, data));
    }
    Ok(out)
}

/// A `.quirez` in memory from `(name, bytes)` entries.
pub fn write_bytes(entries: Vec<(String, Vec<u8>)>) -> Result<Vec<u8>, DocError> {
    let mut out = Cursor::new(Vec::new());
    write_zip(&mut out, entries).map_err(|e| DocError(e.to_string()))?;
    Ok(out.into_inner())
}

fn write_zip<W: Write + Seek>(w: W, mut entries: Vec<(String, Vec<u8>)>) -> zip::result::ZipResult<()> {
    // document.json first, so a reader can find it without the central directory
    entries.sort_by(|a, b| (a.0 != "document.json", &a.0).cmp(&(b.0 != "document.json", &b.0)));
    let mut zip = ZipWriter::new(w);
    for (name, bytes) in entries {
        let method =
            if name.ends_with(".json") { CompressionMethod::Deflated } else { CompressionMethod::Stored };
        zip.start_file(name, SimpleFileOptions::default().compression_method(method))?;
        zip.write_all(&bytes)?;
    }
    zip.finish()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_in_memory_with_the_document_first() -> Result<(), Box<dyn std::error::Error>> {
        let entries = vec![
            ("assets/0123456789abcdef.png".to_string(), vec![1, 2, 3]),
            ("document.json".to_string(), b"{\"format\":1}".to_vec()),
        ];
        let bytes = write_bytes(entries)?;
        let back = read_bytes(&bytes)?;
        let [first, second] = back.as_slice() else {
            return Err(format!("expected 2 entries, found {}", back.len()).into());
        };
        assert_eq!(first, &("document.json".to_string(), b"{\"format\":1}".to_vec()));
        assert_eq!(second, &("assets/0123456789abcdef.png".to_string(), vec![1, 2, 3]));
        assert!(read_bytes(b"not a zip").err().is_some_and(|e| e.0.starts_with("not a Quire document")));
        Ok(())
    }
}
