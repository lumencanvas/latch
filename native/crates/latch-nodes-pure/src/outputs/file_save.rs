//! `file-save` (registry/outputs/file-save/node.ts): Data written each time Save fires, in place
//! to the file picked with Choose file… where the browser saves in place, else as a download.
//! The file chosen and the latest Data are the place's ([`crate::file_access::Files`]): kept
//! across Stop.
//!
//! Choose file… is the app's action, run before the frame; natively it's a press of the same
//! name, or the host's pick at the node's first frame ([`Net::file_picked_up_front`]). A save is
//! written after the frame's outputs, as the app's (not awaited) is: Saved, or the error, shows in
//! the next frame.

use crate::file_access::{Files, Format, Place, Target, name_of, to_bytes};
use latch_core::net::Net;
use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
use latch_value::number::{js_trim, to_js_string};

const DEFAULT_NAME: &str = "latch-data.json";

/// The node's state (`fileSaveState`): whether a save finished since the last frame, and the
/// last one's error.
#[derive(Default)]
pub struct FileSave {
    done: bool,
    error: Option<String>,
}

/// The `choose` action: with no Data yet, only pick the file (`chooseTarget`); with Data, pick
/// and save it there at once (`chooseAndSave`), or download it where nothing saves in place.
/// Cancelled or failed, nothing is chosen (the app shows a failure on the button).
fn choose(files: &mut Files, net: &mut dyn Net, place: &Place, file_name: &Value, format: &Value) {
    let name = name_of(file_name, DEFAULT_NAME);
    let format = Format::of(&if format.is_nullish() { "auto".to_owned() } else { to_js_string(format) });
    let in_place = net.file_saves_in_place(&place.1);
    let Some(cur) = files.latest.get(place) else {
        if in_place && let Ok(Some(picked)) = net.file_save_pick(&place.1, &name) {
            files.targets.insert(place.clone(), Target { handle: true, name: picked });
        }
        return;
    };
    let bytes = to_bytes(&cur.data, format);
    if !in_place {
        net.save_file(&name, &bytes);
        files.targets.insert(place.clone(), Target { handle: false, name });
    } else if let Ok(Some(picked)) = net.file_save_pick(&place.1, &name)
        && net.file_write(&place.1, &picked, &bytes, false).is_ok()
    {
        files.targets.insert(place.clone(), Target { handle: true, name: picked });
    }
}

impl Node for FileSave {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let place: Option<Place> = ctx.place().map(|(f, n)| (f.to_owned(), n.to_owned()));
        let (name_control, format_control) = (ctx.control("fileName").clone(), ctx.control("format").clone());
        let pressed = ctx.take_press("choose");
        let file_name = match js_trim(&ctx.str("fileName", DEFAULT_NAME)) {
            "" => DEFAULT_NAME.to_owned(),
            n => n.to_owned(),
        };
        let format = Format::of(&ctx.str("format", "auto"));
        let data = ctx.input("data").clone();
        let save = ctx.trig("save");
        let (files, mut net, _) = ctx.shared_net::<Files>();
        if let (Some(place), Some(net)) = (place.as_ref(), net.as_deref_mut()) {
            let up_front = net.file_picked_up_front(&place.1) && !files.targets.contains_key(place);
            if pressed || up_front {
                choose(files, net, place, &name_control, &format_control);
            }
        }
        if let Some(place) = place.as_ref() {
            files.remember(place, &data, &file_name, format);
        }
        // What a save writes is read now (`latestSave`, then `toBlob`); where it goes, as it's written.
        let write = save.then(|| {
            let cur = place.as_ref().and_then(|p| files.latest.get(p));
            let bytes = to_bytes(cur.map_or(&Value::Undefined, |c| &c.data), cur.map_or(Format::Auto, |c| c.format));
            (bytes, cur.map_or_else(|| file_name.clone(), |c| c.file_name.clone()))
        });
        let in_place = net.as_deref().is_some_and(|n| n.file_saves_in_place(place.as_ref().map_or("", |p| &p.1)));
        let target = place.as_ref().and_then(|p| files.targets.get(p)).cloned();
        let out = outputs([
            ("done", Value::Num(if std::mem::take(&mut self.done) { 1.0 } else { 0.0 })),
            (
                "file",
                Value::from(match &target {
                    Some(t) => t.name.clone(),
                    None if in_place => "choose a file".to_owned(),
                    None => format!("{file_name} (downloads)"),
                }),
            ),
            ("error", Value::from(self.error.as_deref().unwrap_or(""))),
        ]);
        // `saveTo`: in place to the file chosen, else (where nothing saves in place) a download.
        if let Some((bytes, name)) = write {
            let written = match (&target, net) {
                (Some(t), Some(net)) if t.handle => {
                    net.file_write(&place.as_ref().expect("a target is a place's").1, &t.name, &bytes, true)
                }
                _ if in_place => Err("press Choose file… first (this browser saves in place)".to_owned()),
                (_, Some(net)) => {
                    net.save_file(&name, &bytes);
                    Ok(())
                }
                (_, None) => Ok(()),
            };
            match written {
                Ok(()) => {
                    self.done = true;
                    self.error = None;
                }
                Err(e) => self.error = Some(e),
            }
        }
        Ok(out)
    }
}

pub const NODES: &[Ported] = &[Ported::new::<FileSave>("file-save")];
