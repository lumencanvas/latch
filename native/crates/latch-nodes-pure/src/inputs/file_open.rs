//! `file-open` (registry/inputs/file-open/node.ts): a file picked with Open file…, given out as
//! text, JSON, bytes and a URL; Reload reads it again. The file is the place's
//! ([`crate::file_access::Files`]), so it stays open across Stop and Loaded fires again after.
//!
//! The button is the app's action, run before the frame; natively it's a press of the same name,
//! or the host's pick at the node's first frame ([`Net::file_picked_up_front`]). Reload reads after
//! the frame's outputs, as the app's (not awaited) does, so the new file shows in the next frame.

use crate::file_access::{Files, Opened, Place, parse_extensions};
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::to_js_string;

/// The node's state (`fileOpenState`): the file version last announced.
#[derive(Default)]
pub struct FileOpen {
    version: u64,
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

impl Node for FileOpen {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let place: Option<Place> = ctx.place().map(|(f, n)| (f.to_owned(), n.to_owned()));
        let accept = ctx.control("accept").clone();
        let pressed = ctx.take_press("open");
        let reload = ctx.trig("reload");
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
        let out = match f {
            Some(f) => outputs([
                ("text", Value::from(f.text.as_str())),
                ("json", f.json.clone()),
                ("bytes", f.bytes.clone()),
                ("url", Value::from(f.url.as_str())),
                ("name", Value::from(f.name.as_str())),
                ("size", Value::Num(f.size)),
                ("loaded", Value::Num(if fresh { 1.0 } else { 0.0 })),
                ("error", Value::from(f.error.as_deref().unwrap_or(""))),
            ]),
            None => outputs([
                ("text", Value::from("")),
                ("json", Value::Null),
                ("bytes", Value::Null),
                ("url", Value::from("")),
                ("name", Value::from("")),
                ("size", Value::Num(0.0)),
                ("loaded", Value::Num(0.0)),
                ("error", Value::from("")),
            ]),
        };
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
