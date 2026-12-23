//! Version history (#240): what a document was at each save, kept in the app's data folder and
//! never in the document, so a file sent to someone else carries none of its past.
//!
//! `<root>/<document>/<time>-<content>-<place>[-named].quirez` is one version: a ZIP with the
//! `document.json` and `results.json` of that save and `version.json` (when, why, the file it was
//! saved to, its name). Everything pruning needs is in the file's name, and there is no index to
//! lose or to disagree with the files. Images are beside them once, in `assets/`, by their hash.
//!
//! A document is known by its `meta.id`. A copy of the file has the same id, so versions also
//! say which file they are of: a file's history is its own versions and those of files that are
//! gone (it was renamed or moved), not those of another copy still in use.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value as Json;
use sha2::{Digest, Sha256};

use crate::{Result, ServiceError, assets, bundle_dir, canonical_text, open_json, results_text};

const EXT: &str = "quirez";
const HOUR: u64 = 3_600_000;
const DAY: u64 = 24 * HOUR;
/// Notes save themselves every few seconds: one version is kept for this much work (ms).
const AUTOSAVE_SPAN: u64 = 5 * 60_000;
/// The versions of one document take at most this much room; the oldest without a name go first.
const MAX_BYTES: u64 = 50 << 20;
/// The longest name a version can be given, in characters.
const MAX_NAME: usize = 120;

/// Why a version was kept.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Reason {
    /// The document was saved.
    Save,
    /// A note saved itself.
    Autosave,
    /// The document as it was before an older version was put back.
    Restore,
    /// The document as it was before a lot of it was deleted.
    Delete,
    /// A revision of the document was issued (`review.rs`).
    Revision,
}

/// `version.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Info {
    time: u64,
    reason: Reason,
    path: PathBuf,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    name: Option<String>,
}

/// One version, as the Version History dialog lists it.
#[derive(Debug, Clone, Serialize)]
pub struct Version {
    /// What [`open`] and [`name`] know it by.
    pub key: String,
    /// When, in milliseconds since 1970.
    pub time: u64,
    pub reason: Reason,
    pub name: Option<String>,
}

/// A version's document as the editor holds it, and its results as they were shown then: a newer
/// Quire may work them out differently.
#[derive(Debug, Serialize)]
pub struct VersionDocument {
    pub doc: Json,
    pub results: Json,
}

/// What a version's file name says.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Stamp {
    time: u64,
    content: String,
    place: String,
    named: bool,
}

impl Stamp {
    fn parse(file: &str) -> Option<Stamp> {
        let stem = file.strip_suffix(EXT)?.strip_suffix('.')?;
        let mut parts = stem.split('-');
        let stamp = Stamp {
            time: parts.next()?.parse().ok()?,
            content: parts.next()?.to_string(),
            place: parts.next()?.to_string(),
            named: match parts.next() {
                None => false,
                Some("named") => true,
                Some(_) => return None,
            },
        };
        let hex = |s: &str| s.len() == 16 && s.bytes().all(|b| b.is_ascii_hexdigit());
        (parts.next().is_none() && hex(&stamp.content) && hex(&stamp.place)).then_some(stamp)
    }

    fn file(&self) -> String {
        let named = if self.named { "-named" } else { "" };
        format!("{:013}-{}-{}{named}.{EXT}", self.time, self.content, self.place)
    }
}

fn short_hash(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().take(8).map(|b| format!("{b:02x}")).collect()
}

/// The folder of the document `id`. The id comes from a file, which may be anyone's: it is
/// hashed, so it can't name another folder.
fn folder(root: &Path, id: &str) -> Result<PathBuf> {
    if id.trim().is_empty() {
        return Err(ServiceError("this document has no version history yet".into()));
    }
    Ok(root.join(short_hash(id.as_bytes())))
}

fn place_of(path: &Path) -> (PathBuf, String) {
    let place = bundle_dir(path);
    let place = std::fs::canonicalize(&place).unwrap_or(place);
    let hash = short_hash(place.to_string_lossy().as_bytes());
    (place, hash)
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

/// The versions in `dir`, oldest first.
fn stamps(dir: &Path) -> Vec<Stamp> {
    let mut out: Vec<Stamp> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| Stamp::parse(&e.file_name().to_string_lossy()))
        .collect();
    out.sort_by(|a, b| (a.time, &a.content).cmp(&(b.time, &b.content)));
    out
}

fn read_info(dir: &Path, stamp: &Stamp) -> Option<Info> {
    let bytes = quire_doc::read_entry(&dir.join(stamp.file()), "version.json").ok()??;
    serde_json::from_slice(&bytes).ok()
}

/// Keep `doc`, just saved to `path`, as a version: what it could not keep, in words. The document
/// itself is saved by now, so this is a warning beside it, never a save that failed.
pub fn record_saved(root: &Path, path: &Path, doc: &Json, autosave: bool) -> Option<String> {
    let reason = if autosave { Reason::Autosave } else { Reason::Save };
    record(root, path, doc, reason).err().map(|e| format!("the version history could not be kept: {e}"))
}

/// Keep `doc`, open from `path`, as a version. Nothing is kept when it is what the newest
/// version of this file already holds, or when the document has no `meta.id`.
pub fn record(root: &Path, path: &Path, doc: &Json, reason: Reason) -> Result<()> {
    record_at(root, path, doc, reason, now())
}

fn record_at(root: &Path, path: &Path, doc: &Json, reason: Reason, time: u64) -> Result<()> {
    let Some(id) = doc.pointer("/meta/id").and_then(Json::as_str) else { return Ok(()) };
    let dir = folder(root, id)?;
    let text = canonical_text(doc);
    let (place, place_hash) = place_of(path);
    let mut stamp = Stamp { time, content: short_hash(text.as_bytes()), place: place_hash, named: false };
    let before = stamps(&dir);
    let last = before.iter().rev().find(|s| s.place == stamp.place);
    if last.is_some_and(|l| l.content == stamp.content) {
        return Ok(());
    }
    // versions are in the order they were made, even when the clock was set back
    if let Some(newest) = before.last() {
        stamp.time = stamp.time.max(newest.time + 1);
    }
    std::fs::create_dir_all(&dir)?;
    keep_images(&dir, path, doc)?;
    let info = Info { time: stamp.time, reason, path: place, name: None };
    let mut entries = vec![
        ("document.json".to_string(), text.into_bytes()),
        ("version.json".to_string(), serde_json::to_vec(&info)?),
    ];
    if let Some(results) = results_text(doc) {
        entries.push(("results.json".to_string(), results.into_bytes()));
    }
    quire_doc::write_atomic(&dir.join(stamp.file()), &quire_doc::write_bytes(entries)?)?;
    // the same stretch of work on a note that saves itself is one version, its latest
    if let Some(l) = last.filter(|l| reason == Reason::Autosave && !l.named)
        && l.time / AUTOSAVE_SPAN == stamp.time / AUTOSAVE_SPAN
        && read_info(&dir, l).is_some_and(|i| i.reason == Reason::Autosave)
    {
        let _ = std::fs::remove_file(dir.join(l.file()));
    }
    prune(&dir, stamp.time);
    Ok(())
}

/// Copy the images `doc` uses to the history folder, those it doesn't hold yet.
fn keep_images(dir: &Path, path: &Path, doc: &Json) -> Result<()> {
    for src in assets::referenced(doc) {
        let Ok(name) = crate::checked_asset(&src) else { continue };
        let target = dir.join(name);
        if assets::is_regular(&target) {
            continue;
        }
        // an image that can't be read is missing from the document itself, which says so
        let Some(bytes) = crate::asset_bytes(path, name).ok() else { continue };
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)?;
        }
        quire_doc::write_atomic(&target, &bytes)?;
    }
    Ok(())
}

/// Which of the unnamed versions made at `times` (oldest first) go, `now` being the newest: all
/// of the last day stay, then the last of each hour for a week, of each day for a month and of
/// each week for a year.
fn thinned(times: &[u64], now: u64) -> Vec<bool> {
    let slot = |t: u64| match now.saturating_sub(t) {
        age if age <= DAY => Some((0, t)),
        age if age <= 7 * DAY => Some((1, t / HOUR)),
        age if age <= 30 * DAY => Some((2, t / DAY)),
        age if age <= 365 * DAY => Some((3, t / (7 * DAY))),
        _ => None,
    };
    let mut gone = vec![false; times.len()];
    let mut kept = BTreeSet::new();
    for (g, t) in gone.iter_mut().zip(times).rev() {
        *g = slot(*t).is_none_or(|s| !kept.insert(s));
    }
    gone
}

/// Remove the versions that are no longer kept, each file's on its own; never one with a name,
/// nor the newest of a file.
fn prune(dir: &Path, now: u64) {
    prune_to(dir, now, MAX_BYTES);
}

fn prune_to(dir: &Path, now: u64, max_bytes: u64) {
    let all = stamps(dir);
    let places: BTreeSet<&str> = all.iter().map(|s| s.place.as_str()).collect();
    let mut gone: Vec<&Stamp> = Vec::new();
    // what may still go for room, oldest first
    let mut spare: Vec<&Stamp> = Vec::new();
    for place in places {
        let mine: Vec<&Stamp> = all.iter().filter(|s| s.place == place).collect();
        let newest = mine.last().copied();
        let unnamed: Vec<&Stamp> = mine.into_iter().filter(|s| !s.named).collect();
        let times: Vec<u64> = unnamed.iter().map(|s| s.time).collect();
        for (s, out) in unnamed.into_iter().zip(thinned(&times, now)) {
            if Some(s) == newest {
                continue;
            }
            if out { gone.push(s) } else { spare.push(s) }
        }
    }
    let size = |s: &Stamp| std::fs::metadata(dir.join(s.file())).map_or(0, |m| m.len());
    let mut total: u64 = all.iter().filter(|s| !gone.contains(s)).map(size).sum();
    spare.sort_by_key(|s| s.time);
    for s in spare {
        if total <= max_bytes {
            break;
        }
        total = total.saturating_sub(size(s));
        gone.push(s);
    }
    if gone.is_empty() {
        return;
    }
    for s in &gone {
        let _ = std::fs::remove_file(dir.join(s.file()));
    }
    drop_images(dir);
}

/// Remove the images no version uses any more. If a version can't be read, all of them stay.
fn drop_images(dir: &Path) {
    let Ok(images) = std::fs::read_dir(dir.join("assets")) else { return };
    let mut used = BTreeSet::new();
    for s in stamps(dir) {
        let Some(doc) = quire_doc::read_entry(&dir.join(s.file()), "document.json")
            .ok()
            .flatten()
            .and_then(|b| serde_json::from_slice::<Json>(&b).ok())
        else {
            return;
        };
        used.extend(assets::referenced(&doc));
    }
    for image in images.flatten() {
        if !used.contains(&format!("assets/{}", image.file_name().to_string_lossy())) {
            let _ = std::fs::remove_file(image.path());
        }
    }
}

/// The versions of document `id` saved at `path`, newest first.
pub fn list(root: &Path, id: &str, path: &Path) -> Vec<Version> {
    let Ok(dir) = folder(root, id) else { return Vec::new() };
    let (_, here) = place_of(path);
    let mut out: Vec<Version> = stamps(&dir)
        .iter()
        .filter_map(|s| {
            let info = read_info(&dir, s)?;
            // a version that can't say where it was saved is shown rather than hidden
            let mine = s.place == here || !info.path.exists();
            mine.then(|| Version { key: s.file(), time: s.time, reason: info.reason, name: info.name })
        })
        .collect();
    out.reverse();
    out
}

fn version_file(root: &Path, id: &str, key: &str) -> Result<(PathBuf, Stamp)> {
    let dir = folder(root, id)?;
    match Stamp::parse(key).filter(|s| s.file() == key && assets::is_regular(&dir.join(key))) {
        Some(stamp) => Ok((dir, stamp)),
        None => Err(ServiceError("this version is no longer kept".into())),
    }
}

/// Version `key` of document `id`. Its images are staged, so they show, and are written with the
/// document if it is put back and saved, whatever has become of the ones in its file.
pub fn open(root: &Path, id: &str, key: &str) -> Result<VersionDocument> {
    let (dir, stamp) = version_file(root, id, key)?;
    let file = dir.join(stamp.file());
    let text = quire_doc::read_entry(&file, "document.json")?
        .ok_or_else(|| ServiceError("this version has no document".into()))?;
    let doc = open_json(&serde_json::from_slice(&text)?)?;
    for src in assets::referenced(&doc) {
        if let Ok(name) = crate::checked_asset(&src)
            && !assets::is_staged(name)
            && assets::is_regular(&dir.join(name))
        {
            assets::stage_named(name, quire_doc::read_file(&dir.join(name))?)?;
        }
    }
    let results = quire_doc::read_entry(&file, "results.json")
        .ok()
        .flatten()
        .and_then(|b| serde_json::from_slice::<Json>(&b).ok())
        .and_then(|r| r.get("results").cloned())
        .unwrap_or_else(|| Json::Object(serde_json::Map::new()));
    Ok(VersionDocument { doc, results })
}

/// Call version `key` `name`: one with a name is always kept. An empty name takes it away.
pub fn name(root: &Path, id: &str, key: &str, name: &str) -> Result<()> {
    let (dir, stamp) = version_file(root, id, key)?;
    let old = dir.join(stamp.file());
    let name: String = name.trim().chars().filter(|c| !c.is_control()).take(MAX_NAME).collect();
    let mut entries = quire_doc::read_bytes(&quire_doc::read_file(&old)?)?;
    let info = entries.iter_mut().find(|(n, _)| n == "version.json");
    let Some((_, bytes)) = info else { return Err(ServiceError("this version is damaged".into())) };
    let mut said: Info = serde_json::from_slice(bytes)?;
    said.name = (!name.is_empty()).then_some(name);
    *bytes = serde_json::to_vec(&said)?;
    let new = dir.join(Stamp { named: said.name.is_some(), ..stamp }.file());
    quire_doc::write_atomic(&new, &quire_doc::write_bytes(entries)?)?;
    if new != old {
        std::fs::remove_file(&old)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::TempDir;

    type Test = std::result::Result<(), Box<dyn std::error::Error>>;

    const T0: u64 = 1_800_000_000_000 / (7 * DAY) * (7 * DAY);

    fn doc(expr: &str) -> Json {
        json!({
            "format": "quire/1",
            "meta": { "id": "../../evil" },
            "regions": [{ "id": "a", "kind": "math", "at": [0, 0], "expr": expr, "show": "value" }],
        })
    }

    fn save(dir: &Path, file: &str, expr: &str, reason: Reason, time: u64) -> Result<PathBuf> {
        let path = dir.join(file);
        crate::save(&path, &doc(expr), None)?;
        record_at(&dir.join("history"), &path, &doc(expr), reason, time)?;
        Ok(path)
    }

    #[test]
    fn versions_are_kept_listed_opened_and_named() -> Test {
        let tmp = TempDir::new("history")?;
        let root = tmp.0.join("history");
        let id = "../../evil";
        let path = save(&tmp.0, "a.quirez", "1 + 1", Reason::Save, T0)?;
        save(&tmp.0, "a.quirez", "1 + 1", Reason::Save, T0 + 10)?; // nothing changed
        save(&tmp.0, "a.quirez", "1 + 2", Reason::Save, T0 - 50)?; // the clock was set back
        let found = list(&root, id, &path);
        assert_eq!(found.iter().map(|v| v.time).collect::<Vec<_>>(), [T0 + 1, T0]);
        // the id names no folder outside
        assert!(std::fs::read_dir(&tmp.0)?.flatten().all(|e| e.file_name() != "evil"));
        let old = found.last().ok_or("no version")?;
        let opened = open(&root, id, &old.key)?;
        assert_eq!(opened.doc.pointer("/regions/0/expr"), Some(&json!("1 + 1")));
        assert_eq!(opened.results, json!({ "a": "2" }));

        name(&root, id, &old.key, "  Sent to\nthe client ")?;
        let named = list(&root, id, &path).pop().ok_or("no version")?;
        assert_eq!(named.name.as_deref(), Some("Sent tothe client"));
        assert!(open(&root, id, &old.key).is_err());
        name(&root, id, &named.key, "")?;
        assert_eq!(list(&root, id, &path).pop().ok_or("no version")?.key, old.key);
        for bad in ["../a.quirez", "", "0-0-0.quirez", "x"] {
            assert!(open(&root, id, bad).is_err(), "{bad}");
        }
        Ok(())
    }

    #[test]
    fn a_renamed_file_keeps_its_history_and_a_copy_has_its_own() -> Test {
        let tmp = TempDir::new("history")?;
        let root = tmp.0.join("history");
        let id = "../../evil";
        let a = save(&tmp.0, "a.quirez", "1", Reason::Save, T0)?;
        let copy = save(&tmp.0, "copy.quirez", "2", Reason::Save, T0 + 10)?;
        assert_eq!((list(&root, id, &a).len(), list(&root, id, &copy).len()), (1, 1));
        let moved = tmp.0.join("moved.quirez");
        std::fs::rename(&a, &moved)?;
        assert_eq!(list(&root, id, &moved).len(), 1);
        Ok(())
    }

    #[test]
    fn a_note_that_saves_itself_keeps_one_version_for_a_stretch_of_work() -> Test {
        let tmp = TempDir::new("history")?;
        let root = tmp.0.join("history");
        let mut path = PathBuf::new();
        for i in 0..12 {
            path = save(&tmp.0, "n.quirez", &format!("{i}"), Reason::Autosave, T0 + i * 60_000)?;
        }
        let times: Vec<u64> =
            list(&root, "../../evil", &path).iter().map(|v| (v.time - T0) / 60_000).collect();
        assert_eq!(times, [11, 9, 4]);
        Ok(())
    }

    #[test]
    fn old_versions_are_thinned_out() {
        let now = T0 + 400 * DAY;
        let kept = |ages: &[u64]| -> Vec<u64> {
            let times: Vec<u64> = ages.iter().map(|a| now - a).collect();
            let gone = thinned(&times, now);
            ages.iter().zip(gone).filter(|(_, g)| !g).map(|(a, _)| *a).collect()
        };
        let min = 60_000;
        // all of a day
        assert_eq!(kept(&[23 * HOUR, 2 * min, min, 0]).len(), 4);
        // the last of each hour, day and week
        assert_eq!(kept(&[2 * DAY + 59 * min, 2 * DAY + 9 * min, 2 * DAY]), [2 * DAY + 9 * min, 2 * DAY]);
        assert_eq!(kept(&[10 * DAY - HOUR, 10 * DAY - 2 * HOUR]), [10 * DAY - 2 * HOUR]);
        assert_eq!(kept(&[100 * DAY - HOUR, 100 * DAY - 2 * HOUR]), [100 * DAY - 2 * HOUR]);
        assert!(kept(&[366 * DAY]).is_empty());
        assert!(thinned(&[], now).is_empty());
    }

    #[test]
    fn a_name_and_the_newest_are_safe_from_age_and_from_the_size_limit() -> Test {
        let tmp = TempDir::new("history")?;
        let root = tmp.0.join("history");
        let id = "../../evil";
        let path = save(&tmp.0, "a.quirez", "1", Reason::Save, T0)?;
        name(&root, id, &list(&root, id, &path).pop().ok_or("no version")?.key, "Rev A")?;
        save(&tmp.0, "a.quirez", "2", Reason::Save, T0 + 10)?;
        save(&tmp.0, "a.quirez", "3", Reason::Save, T0 + 500 * DAY)?;
        let names = || list(&root, id, &path).into_iter().map(|v| v.name).collect::<Vec<_>>();
        assert_eq!(names(), [None, Some("Rev A".to_string())]);
        save(&tmp.0, "a.quirez", "4", Reason::Save, T0 + 500 * DAY + 10)?;
        assert_eq!(names().len(), 3);
        prune_to(&folder(&root, id)?, T0 + 500 * DAY + 10, 0);
        assert_eq!(names(), [None, Some("Rev A".to_string())]);
        Ok(())
    }

    #[test]
    fn images_are_kept_once_and_come_back_with_their_version() -> Test {
        let tmp = TempDir::new("history")?;
        let root = tmp.0.join("history");
        let src = assets::stage(b"\x89PNG\r\n\x1a\nhistory".to_vec(), "png")?;
        let mut with = doc("1");
        if let Some(regions) = with.get_mut("regions").and_then(Json::as_array_mut) {
            regions.push(json!({ "id": "i", "kind": "image", "at": [0, 50], "src": src }));
        }
        let path = tmp.0.join("a.quirez");
        crate::save(&path, &with, None)?;
        record_at(&root, &path, &with, Reason::Save, T0)?;
        let dir = folder(&root, "../../evil")?;
        assert!(dir.join(&src).is_file());
        save(&tmp.0, "a.quirez", "2", Reason::Save, T0 + 10)?;
        assert!(dir.join(&src).is_file());
        // the version with the image goes, and the image with it
        save(&tmp.0, "a.quirez", "3", Reason::Save, T0 + 500 * DAY)?;
        assert!(!dir.join(&src).exists());
        Ok(())
    }
}
