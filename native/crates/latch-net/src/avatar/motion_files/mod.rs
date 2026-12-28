//! Motion files where the host doesn't read them, onto the humanoid by his retarget crate
//! (`@hackbuild/retarget`'s wasm is built from it). A BVH or a VMD is all there once it's fetched. A
//! VRMA, GLB, glTF or FBX (an avatar's own file among them) is read as 3D Model reads it, then each
//! clip is played on its own skeleton ([`sample`]) and measured, so any rig's clips fit any avatar.
//! Either way the measuring is work for beside the frame ([`Measure`]): a file of many clips would
//! hold the picture for a good part of a second.

mod sample;

use crate::model::files::{Built, Held, Models, Reader};
use crate::model::gltf;
use latch_core::host::MotionClip;
use latch_core::model_file::ModelFormat;
use latch_core::net::Net;
use latch_core::three::Three;
use latch_value::jsstr::{text_decode, to_lower};
use latch_value::number::{is_js_space, js_trim};
use latch_value::{Map, Value};
use retarget::floor::settle_on_floor;
use retarget::rest_frame::{rest_from_first_frame, rest_from_pose};
use retarget::retarget::RetargetError;
use retarget::vmd::{MMD_UNIT, VmdFile};
use retarget::{Clip, HumanoidMotion, Rig, Skeleton};
use rig::bones::ALL;
use std::collections::HashMap;

type Motions = Result<Vec<MotionClip>, String>;

/// The motions of a file whose parts are all here, to be made on any thread.
pub(super) type Measure = Box<dyn FnOnce() -> Motions + Send>;

/// A motion file, by what it takes to read it.
pub(super) enum Sorted {
    /// All there.
    Alone(Measure),
    /// A model's, read with 3D Model's loads ([`open`]), then finished ([`finish`]).
    Of(Vec<u8>, Reader, Model),
}

/// A model's file whose clips are wanted.
pub(super) enum Model {
    /// A glTF, a GLB, a VRM or an FBX: each clip a motion.
    Clips,
    /// A VRMA: its first clip, named so.
    Vrma(String),
}

/// `motionFormat(bytes, name)`.
fn motion_format(bytes: &[u8], name: Option<&str>) -> &'static str {
    let head = text_decode(&bytes[..bytes.len().min(32)]);
    if head.trim_start_matches(is_js_space).starts_with("HIERARCHY") {
        return "bvh";
    }
    if head.starts_with("Vocaloid Motion Data") {
        return "vmd";
    }
    let f = super::files::sniff(bytes, name.unwrap_or(""));
    if f != "unknown" {
        return f;
    }
    let ext = |e: &str| name.is_some_and(|n| to_lower(n).ends_with(e));
    if ext(".bvh") {
        return "bvh";
    }
    if ext(".vmd") {
        return "vmd";
    }
    "unknown"
}

/// `stem(name)`: the file's name without its folders and its extension, or `Motion`.
fn stem(name: Option<&str>) -> String {
    let Some(n) = name else { return "Motion".into() };
    // `/^.*[\\/]/`: `.` stops at a line break.
    let line = n.find(['\n', '\r', '\u{2028}', '\u{2029}']).unwrap_or(n.len());
    let n = match n[..line].rfind(['\\', '/']) {
        Some(i) => &n[i + 1..],
        None => n,
    };
    // `/\.[^.]+$/`.
    let n = match n.rfind('.') {
        Some(i) if i + 1 < n.len() => &n[..i],
        _ => n,
    };
    if n.is_empty() { "Motion".into() } else { n.to_owned() }
}

/// The binding's `err(e)`: what `new RetargetRig` throws.
fn rig_error(e: RetargetError) -> String {
    match e {
        RetargetError::Missing(b) => {
            let names: Vec<&str> = b.iter().map(|x| x.name()).collect();
            format!("missing humanoid bones: {}", names.join(", "))
        }
        RetargetError::NoRestFrame => "rest pose needs the hips, the head and both arms".into(),
        RetargetError::NotOrdered => "joints must list parents before children".into(),
    }
}

/// `named(motion, name)`, as `fromWasmMotion` hands the motion over.
fn named(m: &HumanoidMotion, name: String) -> MotionClip {
    let frames = m.times.len();
    let rotations = ALL
        .iter()
        .filter(|&&b| m.has(b))
        .map(|&b| {
            let r = (0..frames)
                .flat_map(|f| {
                    let q = m.rotation(b, f);
                    [q.x, q.y, q.z, q.w]
                })
                .collect();
            (b.name().to_owned(), r)
        })
        .collect();
    let hips =
        m.hips.as_ref().map(|h| h.iter().flat_map(|v| [v.x, v.y, v.z]).collect::<Vec<f64>>()).filter(|h| !h.is_empty());
    let duration = if frames > 1 { m.times[frames - 1] - m.times[0] } else { 0.0 };
    MotionClip { name, times: m.times.clone(), rotations, hips, duration }
}

/// `restForRetarget`: the first frame as the rest, a rest built from the clip, or the file's.
fn at_rest(skeleton: Skeleton, clip: Clip) -> (Skeleton, Clip) {
    if let Some(first) = rest_from_first_frame(&skeleton, &clip) {
        return first;
    }
    match rest_from_pose(&skeleton, &clip) {
        Some(built) => (built, clip),
        None => (skeleton, clip),
    }
}

/// `rig.toHumanoid(clip, { settle: true, startAtOrigin: true })`, on a rig made for the clip.
fn measure(skeleton: Skeleton, clip: &Clip, unit: Option<f64>) -> Result<HumanoidMotion, String> {
    let mut m = travel(skeleton, clip, unit)?;
    settle_on_floor(&mut m);
    Ok(m)
}

/// The same, not settled on the floor.
fn travel(skeleton: Skeleton, clip: &Clip, unit: Option<f64>) -> Result<HumanoidMotion, String> {
    let mut m = Rig::new(skeleton, unit).map_err(rig_error)?.to_humanoid(clip);
    m.start_at_origin();
    Ok(m)
}

/// `loadMotions(buffer, name)`, as far as the file alone goes. Work for beside the frame too: a glTF
/// is told by its JSON, parsed whole.
pub(super) fn sort(bytes: Vec<u8>, name: Option<&str>) -> Sorted {
    match motion_format(&bytes, name) {
        "bvh" => {
            let name = stem(name);
            Sorted::Alone(Box::new(move || bvh(&bytes, name)))
        }
        "vmd" => {
            let name = stem(name);
            Sorted::Alone(Box::new(move || vmd(&bytes, name)))
        }
        "vrma" => Sorted::Of(bytes, Reader::Gltf, Model::Vrma(stem(name))),
        "fbx" => Sorted::Of(bytes, Reader::Three(ModelFormat::Fbx), Model::Clips),
        "glb" | "gltf" | "vrm" => Sorted::Of(bytes, Reader::Gltf, Model::Clips),
        _ => Sorted::Alone(Box::new(|| Err("not a motion file (BVH, VMD, VRMA, FBX or GLB)".into()))),
    }
}

/// A model's file handed to 3D Model's loads.
pub(super) fn open(models: &mut Models, bytes: Vec<u8>, reader: Reader) -> Held {
    // (`parse(buffer, '')`: what a file names beside it is looked for beside the page)
    models.open(reader, bytes, String::new())
}

fn bvh(bytes: &[u8], name: String) -> Motions {
    let (skeleton, clip) = retarget::bvh::parse_bvh(&text_decode(bytes)).map_err(|e| e.0)?;
    let (skeleton, clip) = at_rest(skeleton, clip);
    Ok(vec![named(&measure(skeleton, &clip, None)?, name)])
}

/// `parseVmd`: its names are Shift-JIS, as `TextDecoder('shift_jis')` reads them.
fn vmd(bytes: &[u8], name: String) -> Motions {
    let file = VmdFile::parse(bytes).ok_or("not a VMD motion file")?;
    let decode = |raw: &Vec<u8>| {
        let (text, _) = encoding_rs::SHIFT_JIS.decode_without_bom_handling(raw);
        js_trim(&text).to_owned()
    };
    let names: Vec<String> = file.names.iter().map(decode).collect();
    let (skeleton, clip) = file.to_clip(&names);
    Ok(vec![named(&measure(skeleton, &clip, Some(MMD_UNIT))?, name)])
}

/// `loadMotions` once a model's file is read: it's built where nobody sees it, for its clips.
pub(super) fn finish(built: Built, model: Model, net: &mut dyn Net) -> Measure {
    let mut three = Three::default();
    match (built, model) {
        (Built::Gltf(doc, have, pictures), Model::Vrma(name)) => Box::new(move || {
            let parts = gltf::build_vrm(&mut three, &doc, &have, &pictures)?;
            let bones = human_bones(doc.json())?;
            Ok(vec![named(&vrma(&mut three, &parts, &bones)?, name)])
        }),
        (Built::Gltf(doc, have, pictures), Model::Clips) => Box::new(move || {
            let root = gltf::build(&mut three, &doc, &have, &pictures)?;
            clips(&mut three, root)
        }),
        (Built::Parsed(parsed), _) => {
            let parsed = parsed.without_pictures(net);
            Box::new(move || {
                let root = parsed.build_bare(&mut three)?;
                clips(&mut three, root)
            })
        }
    }
}

/// A model's clips' handles.
fn animations(three: &Three, root: u32) -> Vec<Value> {
    match three.get(root).map(|i| i.get("animations")) {
        Some(Value::Array(clips)) => clips.to_vec(),
        _ => Vec::new(),
    }
}

/// Each clip of a model, a motion.
fn clips(three: &mut Three, root: u32) -> Motions {
    let clips = animations(three, root);
    if clips.is_empty() {
        return Err("the file has no animations".into());
    }
    let mut out = Vec::new();
    for (i, clip) in clips.iter().enumerate() {
        let scene = sample::skeleton(three, root);
        let sampled = sample::sample(three, root, &scene, clip)?;
        let (skeleton, sampled) = at_rest(scene.skeleton, sampled);
        let name = three.clip(clip).map(|c| c.name.clone()).filter(|n| !n.is_empty());
        out.push(named(&measure(skeleton, &sampled, None)?, name.unwrap_or_else(|| format!("Clip {}", i + 1))));
    }
    Ok(out)
}

/// A VRMA's own table: each humanoid bone's node.
fn human_bones(json: &Map) -> Result<Vec<(String, Value)>, String> {
    let at = |m: Option<&Map>, k: &str| m.and_then(|m| gltf::obj(gltf::field(m, k))).cloned();
    let ext = at(at(Some(json), "extensions").as_ref(), "VRMC_vrm_animation");
    at(at(ext.as_ref(), "humanoid").as_ref(), "humanBones")
        .map(|bones| {
            let node = |b: &Value| gltf::obj(b).map_or(Value::Undefined, |b| gltf::field(b, "node").clone());
            bones.iter().map(|(name, b)| (name.to_string(), node(b))).collect()
        })
        .ok_or_else(|| "no VRMC_vrm_animation humanoid in this file. it may be a model, not a vrma.".into())
}

/// `readVrma`: each humanoid node named as its bone is, and its tracks with it, so any node names
/// work.
fn vrma(three: &mut Three, parts: &gltf::Plain, bones: &[(String, Value)]) -> Result<HumanoidMotion, String> {
    let first = animations(three, parts.scene).first().and_then(|clip| three.clip(clip));
    let mut clip = (*first.ok_or("this vrma holds no animation")?).clone();
    let mut renamed = HashMap::new();
    for (bone, node) in bones {
        let node = gltf::index(node).and_then(|i| parts.nodes.get(i).copied().flatten());
        let Some(item) = node.and_then(|n| three.get_mut(n)) else {
            return Err("a bone of this vrma isn't in its scene".into());
        };
        if let Value::Str(old) = item.get("name") {
            renamed.insert(old.clone(), bone.clone());
        }
        item.set("name", Value::Str(bone.clone()));
    }
    for t in &mut clip.tracks {
        if let Some(dot) = t.name.rfind('.')
            && let Some(bone) = renamed.get(&t.name[..dot])
        {
            t.name = format!("{bone}{}", &t.name[dot..]);
        }
    }
    let clip = three.add_clip(clip);
    let scene = sample::skeleton(three, parts.scene);
    let sampled = sample::sample(three, parts.scene, &scene, &clip)?;
    travel(scene.skeleton, &sampled, None)
}

/// `loadMotions` to its end without a node, for the replay of its recordings: none for a file that
/// waits on others.
#[doc(hidden)]
pub fn read_now(bytes: Vec<u8>, name: Option<&str>, net: &mut dyn Net) -> Option<Motions> {
    let mut models = Models::default();
    match sort(bytes, name) {
        Sorted::Alone(measure) => Some(measure()),
        Sorted::Of(bytes, reader, model) => {
            let held = open(&mut models, bytes, reader);
            // Read, then its pictures looked at.
            let end = (0..4).find_map(|_| {
                models.pump(net);
                models.take(&held, Some(net))
            })?;
            Some(end.and_then(|built| finish(built, model, net)()))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stems_are_the_names_without_folders_or_extensions() {
        assert_eq!(stem(Some("/a/b/wave.bvh")), "wave");
        assert_eq!(stem(Some("C:\\x\\run.final.bvh")), "run.final");
        assert_eq!(stem(Some("dot.")), "dot.");
        assert_eq!(stem(Some(".bvh")), "Motion");
        assert_eq!(stem(None), "Motion");
    }
}
