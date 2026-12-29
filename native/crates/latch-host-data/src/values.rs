//! Store's values, a file for each flow's own and one for those every flow shares: IndexedDB's
//! `store` table (services/data/store.ts), whose rows a Store reads and writes through
//! [`latch_core::host::StoreHost`].

use crate::of_flow;
use crate::table::Table;
use latch_core::host::StoreHost;
use latch_value::Value;
use latch_value::tagged::{decode, encode};
use serde_json::{Map, Value as Json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

struct Values {
    folder: PathBuf,
    /// The files opened so far, by scope (a flow's id, or `*`).
    files: HashMap<String, (Table, Map<String, Json>)>,
}

/// The values kept in `folder`; for as long as this lasts, without one.
pub fn values(folder: Option<&Path>) -> Box<dyn StoreHost> {
    match folder {
        Some(folder) => Box::new(Values { folder: folder.to_owned(), files: HashMap::new() }),
        None => Box::new(HashMap::<String, Value>::new()),
    }
}

impl Values {
    /// The file `id`'s row is in, and the row's name there.
    fn file<'a>(&mut self, id: &'a str) -> (&mut (Table, Map<String, Json>), &'a str) {
        let (scope, name) = id.split_once('\u{1f}').unwrap_or(("*", id));
        let file = self.files.entry(scope.to_owned()).or_insert_with(|| {
            let folder = if scope == "*" { self.folder.clone() } else { of_flow(&self.folder, scope) };
            Table::open(folder.join("store.json"))
        });
        (file, name)
    }
}

impl StoreHost for Values {
    fn get(&mut self, id: &str) -> Option<Value> {
        let ((_, rows), name) = self.file(id);
        decode(rows.get(name)?).ok()
    }

    fn put(&mut self, id: &str, value: &Value) {
        let ((table, rows), name) = self.file(id);
        let value = encode(value);
        rows.insert(name.to_owned(), value.clone());
        table.set(name, Some(value));
    }

    fn delete(&mut self, id: &str) {
        let ((table, rows), name) = self.file(id);
        rows.shift_remove(name);
        table.set(name, None);
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// An empty folder, removed when dropped.
    pub struct Folder(pub PathBuf);

    impl Folder {
        pub fn new(name: &str) -> Folder {
            let at = std::env::temp_dir().join(format!("latch-data-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&at);
            std::fs::create_dir_all(&at).unwrap();
            Folder(at)
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn a_value_is_there_the_next_time_and_only_where_it_was_put() {
        let folder = Folder::new("values");
        let mut s = values(Some(&folder.0));
        s.put("flow-a\u{1f}visitors", &Value::Num(41.0));
        s.put("flow-a\u{1f}visitors", &Value::Num(42.0));
        s.put("*\u{1f}photo", &Value::bytes(vec![0, 255]));
        s.put("*\u{1f}old", &Value::Bool(true));
        s.delete("*\u{1f}old");
        // Its own writes are there at once.
        assert_eq!(s.get("flow-a\u{1f}visitors"), Some(Value::Num(42.0)));
        drop(s);
        let mut s = values(Some(&folder.0));
        assert_eq!(s.get("flow-a\u{1f}visitors"), Some(Value::Num(42.0)));
        assert_eq!(s.get("*\u{1f}photo"), Some(Value::bytes(vec![0, 255])));
        for none in ["flow-b\u{1f}visitors", "*\u{1f}visitors", "*\u{1f}old"] {
            assert_eq!(s.get(none), None, "{none:?}");
        }
    }
}
