//! A show inside the signed player's app, for a Mac.
//!
//! A Mac app's signature covers every file in it but a few. `Contents/PkgInfo` is one: eight letters
//! from before macOS, which nothing reads any more. Here the show follows them, as a zip. So the
//! release signs and notarizes one app, `LATCH Player.app` (`native/player-app.sh`), and an exported
//! show is a copy of it: it opens like any app of a registered developer's, with nothing signed where
//! it's made.
//!
//! What that costs: the signature says who made the player, not the show, and macOS takes every show
//! for the same app, so a camera one may use the next may too. The player makes up for both: before it
//! plays a show for the first time it asks the person at the computer, and says which devices it uses.

use latch_core::flow::Flow;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

/// What every `PkgInfo` starts with: an app, by nobody in particular.
const HEAD: &[u8; 8] = b"APPL????";
/// How long an unpacked show that nobody opens is kept.
const KEPT: Duration = Duration::from_secs(30 * 24 * 60 * 60);
/// The largest flow read before the person is asked.
const MOST_FLOW: u64 = 256 << 20;

type Show = ZipArchive<File>;

/// Puts the show at `show` (its folder) in `app`. Whoever made it needn't be asked on this computer.
pub fn pack(show: &Path, app: &Path) -> Result<(), String> {
    let at = app.join("Contents/PkgInfo");
    let packed = || -> io::Result<()> {
        let mut out = File::create(&at)?;
        out.write_all(HEAD)?;
        let mut zip = ZipWriter::new(out);
        put(&mut zip, show, "")?;
        zip.finish()?.flush()
    };
    packed().map_err(|e| format!("{}: {e}", at.display()))?;
    allow(&key(&at)?);
    Ok(())
}

/// What's in `folder`, stored as it is, under `under`.
fn put(zip: &mut ZipWriter<File>, folder: &Path, under: &str) -> io::Result<()> {
    let mut inside = fs::read_dir(folder)?.collect::<io::Result<Vec<_>>>()?;
    inside.sort_by_key(fs::DirEntry::file_name);
    for entry in inside {
        let name = format!("{under}{}", entry.file_name().to_string_lossy());
        if entry.path().is_dir() {
            put(zip, &entry.path(), &format!("{name}/"))?;
            continue;
        }
        let mut file = File::open(entry.path())?;
        let large = file.metadata()?.len() >= u64::from(u32::MAX);
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Stored).large_file(large);
        zip.start_file(name, options)?;
        io::copy(&mut file, zip)?;
    }
    Ok(())
}

/// The show in this program's app, if there's one.
pub fn here() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let at = exe.parent()?.parent()?.join("PkgInfo");
    fs::metadata(&at).is_ok_and(|m| m.len() > HEAD.len() as u64).then_some(at)
}

/// The show in `file`, in a folder of its own. `ask` is told what the show uses when it's new to this
/// computer, and says whether to play it: None when not.
pub fn open(file: &Path, ask: impl FnOnce(&str) -> bool) -> Result<Option<PathBuf>, String> {
    let key = key(file)?;
    let broken = |e: &dyn std::fmt::Display| format!("the show in it is damaged: {e}");
    let mut show = File::open(file).map_err(|e| broken(&e)).and_then(|f| ZipArchive::new(f).map_err(|e| broken(&e)))?;
    if !allowed(&key) {
        if !ask(&uses(&mut show)?) {
            return Ok(None);
        }
        allow(&key);
    }
    unpack(&mut show, &key).map(Some).map_err(|e| format!("the show can't be unpacked: {e}"))
}

/// A show by all of it: another version of one is another show.
fn key(file: &Path) -> Result<String, String> {
    let mut hash = Sha256::new();
    let read = File::open(file).and_then(|mut f| {
        f.seek(SeekFrom::Start(HEAD.len() as u64))?;
        io::copy(&mut f, &mut hash)
    });
    read.map_err(|e| format!("{}: {e}", file.display()))?;
    Ok(hash.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

/// Where the shows this person plays are listed.
fn list() -> Option<PathBuf> {
    Some(latch_host_data::shows_folder()?.join("allowed"))
}

fn allowed(key: &str) -> bool {
    list().and_then(|at| fs::read_to_string(at).ok()).is_some_and(|text| text.lines().any(|l| l == key))
}

/// One that can't be written down is asked about again.
fn allow(key: &str) {
    let Some(at) = list().filter(|_| !allowed(key)) else { return };
    let _ = fs::create_dir_all(at.parent().unwrap_or(Path::new("")));
    let _ = fs::OpenOptions::new().create(true).append(true).open(at).and_then(|mut f| writeln!(f, "{key}"));
}

/// What macOS asks about once for every show, and the nodes that use it.
const DEVICES: &[(&str, &[&str])] = &[
    ("the camera", &["webcam", "webcam-snapshot"]),
    ("the microphone", &["audio-input"]),
    ("what’s on the screen", &["screen-capture"]),
    ("where this computer is", &["location"]),
    (
        "Bluetooth devices",
        &["ble", "ble-characteristic", "ble-device", "ble-scanner", "muse-eeg", "neosensory-buzz", "thermal-printer"],
    ),
];

/// The devices the show's flow uses, in words: empty when it uses none.
fn uses(show: &mut Show) -> Result<String, String> {
    let mut text = String::new();
    let flow = show.by_name("flow.latch").map_err(|e| format!("the show in it has no flow: {e}"))?;
    flow.take(MOST_FLOW).read_to_string(&mut text).map_err(|e| format!("the show’s flow can’t be read: {e}"))?;
    let doc = Flow::parse_text(&text).map_err(|e| format!("the show’s flow: {e}"))?;
    let (flow, subflows) = Flow::from_file(&doc).map_err(|e| format!("the show’s flow: {e}"))?;
    let nodes: Vec<&str> =
        std::iter::once(&flow).chain(&subflows).flat_map(|f| &f.nodes).map(|n| n.ty.as_str()).collect();
    let used: Vec<&str> =
        DEVICES.iter().filter(|(_, by)| by.iter().any(|n| nodes.contains(n))).map(|(device, _)| *device).collect();
    Ok(match used.as_slice() {
        [] => String::new(),
        [one] => (*one).to_owned(),
        [most @ .., last] => format!("{} and {last}", most.join(", ")),
    })
}

/// The show's files, in the cache under its key: once for each show.
fn unpack(show: &mut Show, key: &str) -> io::Result<PathBuf> {
    let shows = latch_cache::cache_dir().join("shows");
    let at = shows.join(key);
    if at.is_dir() {
        // Opened today.
        let _ = File::open(&at).and_then(|f| f.set_modified(SystemTime::now()));
        return Ok(at);
    }
    clear_old(&shows);
    let part = shows.join(format!("{key}.{}.part", std::process::id()));
    let unpacked = (0..show.len()).try_for_each(|i| {
        let mut file = show.by_index(i)?;
        if file.is_dir() {
            return Ok(());
        }
        // Never outside the folder, and never a link to somewhere that is.
        let name = file.enclosed_name().filter(|_| !file.is_symlink());
        let to = part.join(name.ok_or_else(|| io::Error::other(format!("{} isn’t a file of a show’s", file.name())))?);
        fs::create_dir_all(to.parent().unwrap_or(&part))?;
        io::copy(&mut file, &mut File::create(to)?).map(|_| ())
    });
    // Another of it, opened at the same moment, may have been first.
    match unpacked.and_then(|()| fs::rename(&part, &at).or_else(|e| if at.is_dir() { Ok(()) } else { Err(e) })) {
        Ok(()) => {
            let _ = fs::remove_dir_all(&part);
            Ok(at)
        }
        Err(e) => {
            let _ = fs::remove_dir_all(&part);
            Err(e)
        }
    }
}

/// Removes what's in `shows` that hasn't been opened for [`KEPT`].
fn clear_old(shows: &Path) {
    for entry in fs::read_dir(shows).into_iter().flatten().flatten() {
        let old = entry.metadata().and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|e| e > KEPT));
        if old && entry.path().is_dir() {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn flow(nodes: &[&str]) -> String {
        let nodes: Vec<_> = nodes
            .iter()
            .enumerate()
            .map(|(i, n)| serde_json::json!({ "id": format!("n{i}"), "type": n, "controls": {} }))
            .collect();
        let doc = serde_json::json!({ "format": "latch-flow", "formatVersion": 2,
            "flow": { "id": "f", "name": "f", "nodes": nodes, "edges": [] } });
        doc.to_string()
    }

    /// A zip of `files` in a `PkgInfo`, its offsets from its own start, as a browser packs one.
    fn package(at: &Path, files: &[(&str, &str)]) -> PathBuf {
        let mut zip = ZipWriter::new(io::Cursor::new(Vec::new()));
        for (name, text) in files {
            let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
            zip.start_file(*name, stored).unwrap();
            zip.write_all(text.as_bytes()).unwrap();
        }
        let file = at.join("PkgInfo");
        fs::write(&file, [HEAD.as_slice(), &zip.finish().unwrap().into_inner()].concat()).unwrap();
        file
    }

    fn opened(file: &Path) -> Show {
        ZipArchive::new(File::open(file).unwrap()).unwrap()
    }

    /// One test, since where shows are kept is this process's environment.
    #[test]
    fn a_show_is_asked_about_once_then_opened() {
        let at = std::env::temp_dir().join(format!("latch-packed-{}", std::process::id()));
        fs::create_dir_all(&at).unwrap();
        // SAFETY: no other test of this crate's reads these two.
        unsafe {
            std::env::set_var("LATCH_DATA", at.join("data"));
            std::env::set_var("LATCH_CACHE", at.join("cache"));
        }
        let text = flow(&["webcam", "lfo", "audio-input", "thermal-printer"]);
        let file = package(&at, &[("flow.latch", &text), ("assets/a b.png", "a picture"), ("show.json", "{}")]);

        // No, and it's asked again: nothing was unpacked.
        assert_eq!(open(&file, |_| false), Ok(None));
        assert!(!at.join("cache").exists());
        let mut said = String::new();
        let show = open(&file, |uses| {
            said = uses.into();
            true
        });
        let show = show.unwrap().unwrap();
        assert_eq!(said, "the camera, the microphone and Bluetooth devices");
        assert_eq!(fs::read_to_string(show.join("flow.latch")).unwrap(), text);
        assert_eq!(fs::read_to_string(show.join("assets/a b.png")).unwrap(), "a picture");
        // Yes, and never again.
        assert_eq!(open(&file, |_| panic!("asked again")), Ok(Some(show.clone())));

        // Another version of it is another show, and a plain one uses nothing worth a word.
        let other = package(&at, &[("flow.latch", &flow(&["lfo"]))]);
        assert_eq!(open(&other, |uses| !uses.is_empty()), Ok(None));

        // What was made here isn't asked about, and the first is cleared once it's old.
        fs::create_dir_all(at.join("made/Contents")).unwrap();
        pack(&show, &at.join("made")).unwrap();
        let long_ago = SystemTime::now() - KEPT - Duration::from_secs(60);
        File::open(&show).unwrap().set_modified(long_ago).unwrap();
        let again = open(&at.join("made/Contents/PkgInfo"), |_| panic!("its maker was asked")).unwrap().unwrap();
        assert_eq!(fs::read_to_string(again.join("assets/a b.png")).unwrap(), "a picture");
        assert!(!show.exists() && again.is_dir());

        // Nothing gets out of the folder.
        for name in ["../out", "/tmp/latch-out", "a/../../out"] {
            let bad = package(&at, &[("flow.latch", &flow(&[])), (name, "x")]);
            let left = open(&bad, |_| true).unwrap_or_default();
            assert!(!at.join("cache/out").exists() && !at.join("cache/shows/out").exists());
            assert!(left.is_none_or(|l| l.starts_with(at.join("cache/shows"))), "{name}");
        }
        fs::write(&file, b"APPL????not a zip").unwrap();
        assert!(open(&file, |_| true).unwrap_err().contains("damaged"));
        fs::remove_dir_all(&at).unwrap();
    }

    #[test]
    fn every_node_that_uses_a_device_exists() {
        for node in DEVICES.iter().flat_map(|(_, nodes)| *nodes) {
            assert!(latch_defs::get(node).is_some(), "no node is called {node}");
        }
        let at = std::env::temp_dir().join(format!("latch-uses-{}", std::process::id()));
        fs::create_dir_all(&at).unwrap();
        assert_eq!(uses(&mut opened(&package(&at, &[("flow.latch", &flow(&["webcam"]))]))).unwrap(), "the camera");
        assert!(uses(&mut opened(&package(&at, &[("show.json", "{}")]))).unwrap_err().contains("no flow"));
        fs::remove_dir_all(&at).unwrap();
    }
}
