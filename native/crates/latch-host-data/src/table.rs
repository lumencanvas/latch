//! A table in a file: a JSON object, one row a line, changed a row at a time.
//!
//! Changes are written on a thread of their own, together, at most once a second and as the table
//! closes. Each write reads the file again under a lock and puts the changed rows in, so two players
//! on one folder keep each other's; and it replaces the file whole, on the disk before the old one
//! goes, so pulling an installation's plug leaves one or the other.

use indexmap::IndexMap;
use serde_json::{Map, Value as Json};
use std::fs::{self, File};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

/// The least time between two writes.
const EVERY: Duration = Duration::from_secs(1);

/// A row's name, and what it is now (`None`: gone).
type Change = (String, Option<Json>);

pub struct Table {
    path: PathBuf,
    writer: Option<(Sender<Change>, JoinHandle<()>)>,
}

impl Table {
    /// The table at `path`, and its rows as they are now. One that isn't there yet has none.
    pub fn open(path: PathBuf) -> (Table, Map<String, Json>) {
        let rows = read(&path);
        (Table { path, writer: None }, rows)
    }

    pub fn set(&mut self, row: impl Into<String>, value: Option<Json>) {
        let (changes, _) = self.writer.get_or_insert_with(|| {
            let (changes, waiting) = channel();
            let path = self.path.clone();
            (changes, std::thread::spawn(move || write_as_they_come(&path, &waiting)))
        });
        let _ = changes.send((row.into(), value));
    }

    /// The table and its file, gone.
    pub fn delete(mut self) {
        self.finish();
        let _ = fs::remove_file(&self.path);
    }

    /// Everything set is in the file.
    fn finish(&mut self) {
        if let Some((changes, writer)) = self.writer.take() {
            drop(changes);
            let _ = writer.join();
        }
    }
}

impl Drop for Table {
    fn drop(&mut self) {
        self.finish();
    }
}

fn write_as_they_come(path: &Path, waiting: &Receiver<Change>) {
    let (mut wrote, mut failed) = (None::<Instant>, false);
    while let Ok(first) = waiting.recv() {
        let mut changes = IndexMap::from([first]);
        loop {
            let left = wrote.map_or(Duration::ZERO, |at| EVERY.saturating_sub(at.elapsed()));
            // Nothing more yet, or the table closes: what there is goes now.
            let Ok((row, value)) = waiting.recv_timeout(left) else { break };
            changes.insert(row, value);
        }
        if let Err(e) = put(path, changes)
            && !std::mem::replace(&mut failed, true)
        {
            eprintln!("latch: {} can't be written, so it's forgotten when this ends: {e}", path.display());
        }
        wrote = Some(Instant::now());
    }
}

/// `changes`, in the file with what's there.
fn put(path: &Path, changes: IndexMap<String, Option<Json>>) -> std::io::Result<()> {
    let folder = path.parent().unwrap_or(Path::new("."));
    make_folder(folder)?;
    let lock = File::create(folder.join("lock"))?;
    // A disk without locks: one player at a time is up to the person.
    let _ = lock.lock();
    let mut rows = read(path);
    for (row, value) in changes {
        match value {
            Some(value) => rows.insert(row, value),
            None => rows.shift_remove(&row),
        };
    }
    replace(path, &text(&rows))
}

fn text(rows: &Map<String, Json>) -> String {
    let lines: Vec<String> = rows.iter().map(|(row, value)| format!("{}: {value}", Json::from(row.as_str()))).collect();
    format!("{{\n{}\n}}\n", lines.join(",\n"))
}

/// The rows in `path`: none when it isn't there. One that can't be read is set aside, never written over.
fn read(path: &Path) -> Map<String, Json> {
    let text = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(e) if e.kind() == ErrorKind::NotFound => return Map::new(),
        Err(e) => return set_aside(path, &e),
    };
    serde_json::from_str(&text).unwrap_or_else(|e| set_aside(path, &e))
}

fn set_aside(path: &Path, why: &dyn std::fmt::Display) -> Map<String, Json> {
    let aside = path.with_extension("unreadable");
    let _ = fs::rename(path, &aside);
    eprintln!("latch: {} can't be read ({why}): it's now {}", path.display(), aside.display());
    Map::new()
}

/// `text` as the whole of `path`, which only this user can read: it's what people said and did.
fn replace(path: &Path, text: &str) -> std::io::Result<()> {
    let part = path.with_extension("part");
    let mut options = File::options();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(&part)?;
    file.write_all(text.as_bytes())?;
    file.sync_all()?;
    drop(file);
    fs::rename(&part, path)
}

pub fn make_folder(folder: &Path) -> std::io::Result<()> {
    let mut make = fs::DirBuilder::new();
    make.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut make, 0o700);
    make.create(folder)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::values::tests::Folder;

    #[test]
    fn rows_are_there_the_next_time() {
        let folder = Folder::new("rows");
        let path = folder.0.join("a/b/t.json");
        let (mut t, rows) = Table::open(path.clone());
        assert!(rows.is_empty());
        for n in 0..50 {
            t.set("n", Some(n.into()));
        }
        t.set("name", Some("Ada".into()));
        t.set("gone", Some(1.into()));
        t.set("gone", None);
        drop(t);
        assert_eq!(fs::read_to_string(&path).unwrap(), "{\n\"n\": 49,\n\"name\": \"Ada\"\n}\n");
        let (t, rows) = Table::open(path.clone());
        assert_eq!((rows.len(), &rows["n"]), (2, &Json::from(49)));
        t.delete();
        assert!(!path.exists());
    }

    #[test]
    fn two_players_keep_each_other_s_rows() {
        let folder = Folder::new("two");
        let path = folder.0.join("t.json");
        let (mut a, _) = Table::open(path.clone());
        let (mut b, _) = Table::open(path.clone());
        a.set("a", Some(1.into()));
        b.set("b", Some(2.into()));
        drop((a, b));
        assert_eq!(Table::open(path).1.len(), 2);
    }

    #[test]
    fn a_file_that_can_t_be_read_is_set_aside() {
        let folder = Folder::new("aside");
        let path = folder.0.join("t.json");
        fs::write(&path, "{ \"n\": 4").unwrap();
        let (mut t, rows) = Table::open(path.clone());
        assert!(rows.is_empty());
        t.set("n", Some(1.into()));
        drop(t);
        assert_eq!(fs::read_to_string(path.with_extension("unreadable")).unwrap(), "{ \"n\": 4");
        assert_eq!(Table::open(path).1["n"], 1);
    }
}
