//! `file-open` (registry/inputs/file-open/node.ts): a file picked with Open file…, given out as
//! text, JSON, bytes and a URL; Reload reads it again. The file is the place's
//! ([`crate::file_access::Files`]), so it stays open across Stop and Loaded fires again after.
//!
//! The button is the app's action, run before the frame; natively it's a press of the same name,
//! or the host's pick at the node's first frame ([`Net::file_picked_up_front`]). Reload reads after
//! the frame's outputs, as the app's (not awaited) does, so the new file shows in the next frame.
//!
//! Where the app is around the flow (a page), the file is the app's ([`Net::file_service`]): the
//! node gives out what it has.

use crate::file_access::{Files, Opened, Place, parse_extensions};
use latch_core::host::{FileService, OpenFile};
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::to_js_string;

/// The node's state (`fileOpenState`): the file version last announced.
#[derive(Default)]
pub struct FileOpen {
    version: u64,
    /// The app's file of that version.
    file: Option<OpenFile>,
}

/// What the node gives out of a file.
struct Shown<'a> {
    text: &'a str,
    json: &'a Value,
    bytes: &'a Value,
    url: &'a str,
    name: &'a str,
    size: f64,
    error: Option<&'a str>,
}

impl Default for Shown<'_> {
    fn default() -> Self {
        Shown { text: "", json: &Value::Null, bytes: &Value::Null, url: "", name: "", size: 0.0, error: None }
    }
}

impl Shown<'_> {
    fn outputs(&self, fresh: bool) -> Outputs {
        outputs([
            ("text", Value::from(self.text)),
            ("json", self.json.clone()),
            ("bytes", self.bytes.clone()),
            ("url", Value::from(self.url)),
            ("name", Value::from(self.name)),
            ("size", Value::Num(self.size)),
            ("loaded", Value::Num(if fresh { 1.0 } else { 0.0 })),
            ("error", Value::from(self.error.unwrap_or(""))),
        ])
    }
}

/// `openFile(nodeId, accept)`: ask, and keep what was picked. A cancelled or failed picker
/// changes nothing (the app shows the failure on the button).
fn open(files: &mut Files, net: &mut dyn Net, place: &Place, accept: &Value) {
    let accept = if accept.is_nullish() { String::new() } else { to_js_string(accept) };
    if let Ok(Some(f)) = net.file_open(&place.1, &parse_extensions(&accept)) {
        let f = files.read(f);
        files.keep(net, place, f);
    }
}

impl FileOpen {
    /// The app's file.
    fn follow(&mut self, app: &mut dyn FileService, node: &str, reload: bool) -> Outputs {
        if reload {
            app.reload(node);
        }
        let Some((version, error)) = app.opened(node) else { return Shown::default().outputs(false) };
        let fresh = version != self.version;
        if fresh {
            self.version = version;
            self.file = app.file(node);
        }
        let shown = self.file.as_ref().map_or_else(Shown::default, |f| Shown {
            text: &f.text,
            json: &f.json,
            bytes: &f.bytes,
            url: &f.url,
            name: &f.name,
            size: f.size,
            error: error.as_deref(),
        });
        shown.outputs(fresh)
    }
}

impl Node for FileOpen {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let place: Option<Place> = ctx.place().map(|(f, n)| (f.to_owned(), n.to_owned()));
        let accept = ctx.control("accept").clone();
        let pressed = ctx.take_press("open");
        let reload = ctx.trig("reload");
        let node = ctx.node_id.to_owned();
        if let Some(app) = ctx.net().and_then(|n| n.file_service()) {
            return Ok(self.follow(app, &node, reload));
        }
        let (files, net, _) = ctx.shared_net::<Files>();
        let mut read_again = false;
        if let (Some(place), Some(net)) = (place.as_ref(), net) {
            let up_front = net.file_picked_up_front(&place.1) && !files.opened.contains_key(place);
            if pressed || up_front {
                open(files, net, place, &accept);
            }
            // `reloadFile`: with no handle it says so at once; with one it reads after the frame.
            if reload && let Some(cur) = files.opened.get_mut(place) {
                if cur.handle {
                    read_again = true;
                } else {
                    cur.error = Some("this browser can't read a file again: open it once more".into());
                }
            }
        }
        let f: Option<&Opened> = place.as_ref().and_then(|p| files.opened.get(p));
        let fresh = f.is_some_and(|f| f.version != self.version);
        if let Some(f) = f {
            self.version = f.version;
        }
        let shown = f.map_or_else(Shown::default, |f| Shown {
            text: &f.text,
            json: &f.json,
            bytes: &f.bytes,
            url: &f.url,
            name: &f.name,
            size: f.size,
            error: f.error.as_deref(),
        });
        let out = shown.outputs(fresh);
        if read_again {
            let (files, net, _) = ctx.shared_net::<Files>();
            let (place, net) = (place.expect("read only in a place"), net.expect("read only with a host"));
            let name = files.opened[&place].name.clone();
            match net.file_read(&place.1, &name) {
                Ok(f) => {
                    let f = files.read(f);
                    files.keep(net, &place, f);
                }
                Err(e) => {
                    if let Some(cur) = files.opened.get_mut(&place) {
                        cur.error = Some(format!("couldn't read it again: {e}"));
                    }
                }
            }
        }
        Ok(out)
    }
}

pub const NODES: &[Ported] = &[Ported::new::<FileOpen>("file-open")];
