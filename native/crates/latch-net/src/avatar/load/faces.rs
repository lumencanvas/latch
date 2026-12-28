//! `resolveExpressions` (`@hackbuild/rig/expressions`): which of VRM's faces a model's morph targets
//! can make, by their names. Which they are is all `toVrm` shows of it on a VRM 0.x, whose own faces
//! play.

/// VRM 1.0's faces in the table's order; the names one morph target goes by for each, the first that
/// matches; and the ARKit shapes that make it together.
const FACES: [(&str, &[&str], &[&str]); 18] = [
    (
        "happy",
        &["happy", "joy", "fun", "smile", "vrc.smile", "笑い", "にっこり", "喜び"],
        &[
            "mouthSmileLeft",
            "mouthSmileRight",
            "cheekSquintLeft",
            "cheekSquintRight",
            "eyeSquintLeft",
            "eyeSquintRight",
        ],
    ),
    (
        "angry",
        &["angry", "anger", "mad", "怒り"],
        &["browDownLeft", "browDownRight", "noseSneerLeft", "noseSneerRight", "mouthPressLeft", "mouthPressRight"],
    ),
    (
        "sad",
        &["sad", "sorrow", "frown", "困る", "悲しい"],
        &["browInnerUp", "mouthFrownLeft", "mouthFrownRight", "mouthShrugLower"],
    ),
    (
        "relaxed",
        &["relaxed", "relax", "calm", "なごみ"],
        &["mouthSmileLeft", "mouthSmileRight", "eyeSquintLeft", "eyeSquintRight"],
    ),
    (
        "surprised",
        &["surprised", "surprise", "shock", "びっくり", "驚き"],
        &["browInnerUp", "browOuterUpLeft", "browOuterUpRight", "eyeWideLeft", "eyeWideRight", "jawOpen"],
    ),
    ("aa", &["aa", "a", "vrc.v_aa", "viseme_aa", "あ"], &["jawOpen", "mouthLowerDownLeft", "mouthLowerDownRight"]),
    (
        "ih",
        &["ih", "i", "vrc.v_ih", "viseme_i", "い"],
        &["jawOpen", "mouthSmileLeft", "mouthSmileRight", "mouthStretchLeft", "mouthStretchRight"],
    ),
    ("ou", &["ou", "u", "vrc.v_ou", "viseme_u", "う"], &["mouthPucker", "jawOpen"]),
    ("ee", &["ee", "e", "vrc.v_e", "viseme_e", "え"], &["mouthStretchLeft", "mouthStretchRight", "jawOpen"]),
    ("oh", &["oh", "o", "vrc.v_oh", "viseme_o", "お"], &["mouthFunnel", "jawOpen"]),
    ("blink", &["blink", "blinkboth", "vrc.blink", "eyesclosed", "まばたき"], &["eyeBlinkLeft", "eyeBlinkRight"]),
    ("blinkLeft", &["blinkleft", "blink_l", "vrc.blink_left", "winkleft", "ウィンク"], &["eyeBlinkLeft"]),
    ("blinkRight", &["blinkright", "blink_r", "vrc.blink_right", "winkright", "ウィンク右"], &["eyeBlinkRight"]),
    ("lookUp", &["lookup"], &["eyeLookUpLeft", "eyeLookUpRight"]),
    ("lookDown", &["lookdown"], &["eyeLookDownLeft", "eyeLookDownRight"]),
    ("lookLeft", &["lookleft"], &["eyeLookOutLeft", "eyeLookInRight"]),
    ("lookRight", &["lookright"], &["eyeLookInLeft", "eyeLookOutRight"]),
    ("neutral", &["neutral"], &[]),
];

/// `norm(s)`: its letters and digits, in lower case.
fn norm(s: &str) -> String {
    s.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect()
}

/// The faces the morph targets called `names` make. One morph target stands for one face.
pub fn found(names: &[String]) -> Vec<&'static str> {
    let mut by_norm: Vec<(String, &str)> = Vec::new();
    for n in names {
        let key = norm(n);
        if !by_norm.iter().any(|(k, _)| *k == key) {
            by_norm.push((key, n));
        }
    }
    let called = |s: &str| by_norm.iter().find(|(k, _)| *k == norm(s)).map(|(_, n)| *n);
    let mut claimed: Vec<&str> = Vec::new();
    let mut out = Vec::new();
    for (face, aliases, shapes) in FACES {
        let one = std::iter::once(face)
            .chain(aliases.iter().copied())
            .filter_map(called)
            .find(|morph| !claimed.contains(morph));
        if let Some(morph) = one {
            claimed.push(morph);
            out.push(face);
        } else if !shapes.is_empty() && shapes.iter().all(|s| called(s).is_some()) || spoken(face, &called) {
            out.push(face);
        }
    }
    out
}

/// `OCULUS_COMPOSITES`: a vowel by its viseme, though another face has claimed it.
fn spoken<'a>(face: &str, called: &impl Fn(&str) -> Option<&'a str>) -> bool {
    let viseme = match face {
        "aa" => "viseme_aa",
        "ih" => "viseme_I",
        "ou" => "viseme_U",
        "ee" => "viseme_E",
        "oh" => "viseme_O",
        _ => return false,
    };
    called(viseme).is_some()
}

#[cfg(test)]
mod tests {
    use super::found;

    fn faces(names: &[&str]) -> Vec<&'static str> {
        found(&names.iter().map(|n| (*n).to_owned()).collect::<Vec<_>>())
    }

    #[test]
    fn a_face_is_found_by_its_name_an_alias_or_the_shapes_that_make_it() {
        assert_eq!(faces(&["A", "Smile", "O", "E"]), ["happy", "aa", "ee", "oh"]);
        assert_eq!(faces(&["Blink", "Blink_L", "Blink_R"]), ["blink", "blinkLeft", "blinkRight"]);
        assert_eq!(faces(&["eyeBlinkLeft", "eyeBlinkRight"]), ["blink", "blinkLeft", "blinkRight"]);
        assert_eq!(faces(&["eyeBlinkLeft"]), ["blinkLeft"]);
        assert_eq!(faces(&["笑い", "あ", "まばたき"]), ["happy", "aa", "blink"]);
        assert_eq!(faces(&["viseme_aa", "viseme_I"]), ["aa", "ih"]);
        assert!(faces(&["Fcl_ALL_Joy"]).is_empty());
    }
}
