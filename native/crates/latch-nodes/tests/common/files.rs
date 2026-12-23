//! Picked files as tests/helpers/fakeFiles.ts scripts them, played back: what the Open picker
//! hands over (`pick`), what each file on the disk holds (`disk`), whether the browser saves in
//! place (`inPlace`) and what the Save picker answers (`savePick`). Each is as the story left it.
//! Calls are logged as the fake logs them; a file read gets the next `blob:latch/<n>` URL.

use latch_core::net::{FILE_GONE, PickedFile};
use latch_value::Value;
use serde_json::Value as J;
use std::collections::HashMap;
use std::sync::Arc;

#[derive(Clone)]
enum Disk {
    File { bytes: Arc<Vec<u8>>, size: Option<f64> },
    Error(String),
}

enum Pick {
    File { name: String, bytes: Arc<Vec<u8>>, size: Option<f64>, handle: bool },
    Error(String),
}

#[derive(Default)]
pub struct ReplayFiles {
    pick: Option<Pick>,
    save_pick: Option<String>,
    pub in_place: bool,
    disk: HashMap<String, Disk>,
    urls: u64,
    scripts: u64,
    pictures: u64,
}

/// A `FileBody`'s bytes: `bytes`, or `text` as UTF-8.
fn bytes_of(body: &J) -> Arc<Vec<u8>> {
    Arc::new(match body.get("bytes") {
        Some(b) => b.as_array().expect("bytes").iter().map(|n| n.as_u64().expect("a byte") as u8).collect(),
        None => body.get("text").and_then(J::as_str).unwrap_or("").as_bytes().to_vec(),
    })
}

fn byte_array(bytes: &[u8]) -> Value {
    Value::array(bytes.iter().map(|&b| Value::Num(f64::from(b))).collect())
}

impl ReplayFiles {
    /// A story's file event; false for any other.
    pub fn apply(&mut self, e: &J) -> bool {
        if let Some(p) = e.get("pick") {
            self.pick = if p.is_null() {
                None
            } else if let Some(err) = p.get("error") {
                Some(Pick::Error(err.as_str().expect("an error's message").to_owned()))
            } else {
                let name = p["name"].as_str().expect("a picked file's name").to_owned();
                let (bytes, size) = (bytes_of(p), p.get("size").and_then(J::as_f64));
                self.disk.insert(name.clone(), Disk::File { bytes: bytes.clone(), size });
                Some(Pick::File { name, bytes, size, handle: p.get("handle") != Some(&J::Bool(false)) })
            };
        } else if let Some(d) = e.get("disk") {
            let name = d[0].as_str().expect("a file's name").to_owned();
            let body = &d[1];
            if body.is_null() {
                self.disk.remove(&name);
            } else if let Some(err) = body.get("error") {
                self.disk.insert(name, Disk::Error(err.as_str().expect("an error's message").to_owned()));
            } else {
                self.disk
                    .insert(name, Disk::File { bytes: bytes_of(body), size: body.get("size").and_then(J::as_f64) });
            }
        } else if let Some(on) = e.get("inPlace") {
            self.in_place = on.as_bool().expect("inPlace is a boolean");
        } else if let Some(name) = e.get("savePick") {
            self.save_pick = name.as_str().map(str::to_owned);
        } else {
            return false;
        }
        true
    }

    fn file(&mut self, name: &str, bytes: Arc<Vec<u8>>, size: Option<f64>, handle: bool) -> PickedFile {
        self.urls += 1;
        let size = size.unwrap_or(bytes.len() as f64);
        PickedFile {
            name: name.to_owned(),
            mime: String::new(),
            size,
            bytes,
            handle,
            url: format!("blob:latch/{}", self.urls),
        }
    }

    pub fn open(&mut self, calls: &mut Vec<Value>, extensions: &[String]) -> Result<Option<PickedFile>, String> {
        let exts = Value::array(extensions.iter().map(|e| Value::from(e.as_str())).collect());
        calls.push(Value::array(vec!["fileOpen".into(), exts]));
        match &self.pick {
            None => Ok(None),
            Some(Pick::Error(e)) => Err(e.clone()),
            Some(Pick::File { name, bytes, size, handle }) => {
                let (name, bytes, size, handle) = (name.clone(), bytes.clone(), *size, *handle);
                Ok(Some(self.file(&name, bytes, size, handle)))
            }
        }
    }

    /// `handle.getFile()`, logged.
    fn get(&mut self, calls: &mut Vec<Value>, name: &str) -> Result<(Arc<Vec<u8>>, Option<f64>), String> {
        calls.push(Value::array(vec!["fileRead".into(), name.into()]));
        match self.disk.get(name) {
            None => Err(FILE_GONE.into()),
            Some(Disk::Error(e)) => Err(e.clone()),
            Some(Disk::File { bytes, size }) => Ok((bytes.clone(), *size)),
        }
    }

    pub fn read(&mut self, calls: &mut Vec<Value>, name: &str) -> Result<PickedFile, String> {
        let (bytes, size) = self.get(calls, name)?;
        Ok(self.file(name, bytes, size, true))
    }

    pub fn save_pick(&mut self, calls: &mut Vec<Value>, suggested: &str) -> Result<Option<String>, String> {
        calls.push(Value::array(vec!["savePick".into(), suggested.into()]));
        let Some(name) = self.save_pick.clone() else { return Ok(None) };
        self.disk.entry(name.clone()).or_insert_with(|| Disk::File { bytes: Arc::new(Vec::new()), size: None });
        Ok(Some(name))
    }

    pub fn write(&mut self, calls: &mut Vec<Value>, name: &str, bytes: &[u8], check: bool) -> Result<(), String> {
        if check {
            self.get(calls, name)?;
        }
        if let Some(Disk::Error(e)) = self.disk.get(name) {
            return Err(e.clone());
        }
        calls.push(Value::array(vec!["fileWrite".into(), name.into(), byte_array(bytes)]));
        self.disk.insert(name.to_owned(), Disk::File { bytes: Arc::new(bytes.to_vec()), size: None });
        Ok(())
    }

    /// `URL.createObjectURL(blob)` as the fake makes it: a script's and a picture's their own
    /// numbers, anything else the next `blob:latch/<n>`.
    pub fn object_url(&mut self, mime: &str) -> String {
        if mime == "text/javascript" {
            self.scripts += 1;
            format!("blob:script/{}", self.scripts)
        } else if mime.starts_with("image/") {
            self.pictures += 1;
            format!("blob:image/{}", self.pictures)
        } else {
            self.urls += 1;
            format!("blob:latch/{}", self.urls)
        }
    }

    pub fn revoke(&mut self, calls: &mut Vec<Value>, url: &str) {
        if url.starts_with("blob:latch/") {
            calls.push(Value::array(vec!["urlRevoke".into(), url.into()]));
        }
    }
}
