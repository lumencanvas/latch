//! Motion files where the host doesn't read them. A BVH goes through his retarget crate
//! (`@hackbuild/retarget`'s wasm is built from it): parsed, its rest found, mapped onto the humanoid
//! and settled on the floor. VMD (its Shift-JIS names), VRMA, FBX and glTF clips (an avatar's own
//! among them) say they aren't loaded natively yet.

use latch_core::host::MotionClip;
use latch_value::Value;
use latch_value::jsstr::{text_decode, to_lower};
use latch_value::number::is_js_space;
use retarget::floor::settle_on_floor;
use retarget::rest_frame::{rest_from_first_frame, rest_from_pose};
use retarget::retarget::RetargetError;
use retarget::{HumanoidMotion, Rig};
use rig::bones::ALL;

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

/// `loadMotions(buffer, name)`.
pub(super) fn read(bytes: &[u8], name: Option<&str>) -> Result<Vec<MotionClip>, String> {
    match motion_format(bytes, name) {
        "bvh" => {
            let (skel, clip) = retarget::bvh::parse_bvh(&text_decode(bytes)).map_err(|e| e.0)?;
            // `restForRetarget`: the first frame as the rest, a rest built from the clip, or the file's.
            let (skel, clip) = match rest_from_first_frame(&skel, &clip) {
                Some(r) => r,
                None => match rest_from_pose(&skel, &clip) {
                    Some(built) => (built, clip),
                    None => (skel, clip),
                },
            };
            let rig = Rig::new(skel, None).map_err(rig_error)?;
            let mut m = rig.to_humanoid(&clip);
            m.start_at_origin();
            settle_on_floor(&mut m);
            Ok(vec![named(&m, stem(name))])
        }
        "vmd" => Err("VMD motions aren't loaded natively yet".into()),
        "vrma" => Err("VRMA motions aren't loaded natively yet".into()),
        "fbx" => Err("FBX motions aren't loaded natively yet".into()),
        "glb" | "gltf" | "vrm" => match super::files::gltf_json(bytes).map(|j| j.get("animations").cloned()) {
            Some(Some(Value::Array(a))) if !a.is_empty() => Err("glTF motions aren't loaded natively yet".into()),
            Some(_) => Err("the file has no animations".into()),
            None => Err("glTF motions aren't loaded natively yet".into()),
        },
        _ => Err("not a motion file (BVH, VMD, VRMA, FBX or GLB)".into()),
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
