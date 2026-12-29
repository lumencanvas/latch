//! `resolveExpressions` (`@hackbuild/rig/expressions`): which of VRM's faces a model's morph targets
//! can make, by their names, and which of them make each, at what weight.

/// A face by VRM 1.0's name, and the morph targets that make it: each one's name and weight.
#[derive(Debug, PartialEq)]
pub struct Face {
    pub name: &'static str,
    pub morphs: Vec<(String, f64)>,
}

/// VRM 1.0's faces in the table's order; the names one morph target goes by for each, the first that
/// matches; and the ARKit shapes that make it together, each at its weight.
type Row = (&'static str, &'static [&'static str], &'static [(&'static str, f64)]);
const FACES: [Row; 18] = [
    (
        "happy",
        &["happy", "joy", "fun", "smile", "vrc.smile", "笑い", "にっこり", "喜び"],
        &[
            ("mouthSmileLeft", 0.8),
            ("mouthSmileRight", 0.8),
            ("cheekSquintLeft", 0.35),
            ("cheekSquintRight", 0.35),
            ("eyeSquintLeft", 0.2),
            ("eyeSquintRight", 0.2),
        ],
    ),
    (
        "angry",
        &["angry", "anger", "mad", "怒り"],
        &[
            ("browDownLeft", 0.9),
            ("browDownRight", 0.9),
            ("noseSneerLeft", 0.4),
            ("noseSneerRight", 0.4),
            ("mouthPressLeft", 0.4),
            ("mouthPressRight", 0.4),
        ],
    ),
    (
        "sad",
        &["sad", "sorrow", "frown", "困る", "悲しい"],
        &[("browInnerUp", 0.8), ("mouthFrownLeft", 0.7), ("mouthFrownRight", 0.7), ("mouthShrugLower", 0.3)],
    ),
    (
        "relaxed",
        &["relaxed", "relax", "calm", "なごみ"],
        &[("mouthSmileLeft", 0.35), ("mouthSmileRight", 0.35), ("eyeSquintLeft", 0.15), ("eyeSquintRight", 0.15)],
    ),
    (
        "surprised",
        &["surprised", "surprise", "shock", "びっくり", "驚き"],
        &[
            ("browInnerUp", 0.8),
            ("browOuterUpLeft", 0.8),
            ("browOuterUpRight", 0.8),
            ("eyeWideLeft", 0.7),
            ("eyeWideRight", 0.7),
            ("jawOpen", 0.3),
        ],
    ),
    (
        "aa",
        &["aa", "a", "vrc.v_aa", "viseme_aa", "あ"],
        &[("jawOpen", 0.7), ("mouthLowerDownLeft", 0.2), ("mouthLowerDownRight", 0.2)],
    ),
    (
        "ih",
        &["ih", "i", "vrc.v_ih", "viseme_i", "い"],
        &[
            ("jawOpen", 0.25),
            ("mouthSmileLeft", 0.25),
            ("mouthSmileRight", 0.25),
            ("mouthStretchLeft", 0.2),
            ("mouthStretchRight", 0.2),
        ],
    ),
    ("ou", &["ou", "u", "vrc.v_ou", "viseme_u", "う"], &[("mouthPucker", 0.85), ("jawOpen", 0.15)]),
    (
        "ee",
        &["ee", "e", "vrc.v_e", "viseme_e", "え"],
        &[("mouthStretchLeft", 0.55), ("mouthStretchRight", 0.55), ("jawOpen", 0.2)],
    ),
    ("oh", &["oh", "o", "vrc.v_oh", "viseme_o", "お"], &[("mouthFunnel", 0.7), ("jawOpen", 0.45)]),
    (
        "blink",
        &["blink", "blinkboth", "vrc.blink", "eyesclosed", "まばたき"],
        &[("eyeBlinkLeft", 1.0), ("eyeBlinkRight", 1.0)],
    ),
    ("blinkLeft", &["blinkleft", "blink_l", "vrc.blink_left", "winkleft", "ウィンク"], &[("eyeBlinkLeft", 1.0)]),
    ("blinkRight", &["blinkright", "blink_r", "vrc.blink_right", "winkright", "ウィンク右"], &[("eyeBlinkRight", 1.0)]),
    ("lookUp", &["lookup"], &[("eyeLookUpLeft", 1.0), ("eyeLookUpRight", 1.0)]),
    ("lookDown", &["lookdown"], &[("eyeLookDownLeft", 1.0), ("eyeLookDownRight", 1.0)]),
    ("lookLeft", &["lookleft"], &[("eyeLookOutLeft", 1.0), ("eyeLookInRight", 1.0)]),
    ("lookRight", &["lookright"], &[("eyeLookInLeft", 1.0), ("eyeLookOutRight", 1.0)]),
    ("neutral", &["neutral"], &[]),
];

/// `norm(s)`: its letters and digits, in lower case.
fn norm(s: &str) -> String {
    s.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect()
}

/// The faces the morph targets called `names` make. A morph target that is one face isn't another.
pub fn found(names: &[String]) -> Vec<Face> {
    let mut by_norm: Vec<(String, &str)> = Vec::new();
    for n in names {
        let key = norm(n);
        if !by_norm.iter().any(|(k, _)| *k == key) {
            by_norm.push((key, n));
        }
    }
    let called = |s: &str| by_norm.iter().find(|(k, _)| *k == norm(s)).map(|(_, n)| *n);
    // An ARKit shape by its own name first.
    let shape = |s: &str| names.iter().find(|n| *n == s).map(String::as_str).or_else(|| called(s));
    let mut claimed: Vec<&str> = Vec::new();
    let mut out = Vec::new();
    for (name, aliases, shapes) in FACES {
        let one = std::iter::once(name)
            .chain(aliases.iter().copied())
            .filter_map(called)
            .find(|morph| !claimed.contains(morph));
        let morphs = if let Some(morph) = one {
            claimed.push(morph);
            Some(vec![(morph.to_owned(), 1.0)])
        } else {
            let made: Option<Vec<(String, f64)>> =
                shapes.iter().map(|(s, weight)| Some((shape(s)?.to_owned(), *weight))).collect();
            // `OCULUS_COMPOSITES`: a vowel by its viseme, though another face has claimed it.
            made.filter(|m| !m.is_empty())
                .or_else(|| viseme(name).and_then(called).map(|morph| vec![(morph.to_owned(), 1.0)]))
        };
        if let Some(morphs) = morphs {
            out.push(Face { name, morphs });
        }
    }
    out
}

/// The Oculus viseme a vowel is.
fn viseme(face: &str) -> Option<&'static str> {
    Some(match face {
        "aa" => "viseme_aa",
        "ih" => "viseme_I",
        "ou" => "viseme_U",
        "ee" => "viseme_E",
        "oh" => "viseme_O",
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::found;

    fn faces(names: &[&str]) -> Vec<&'static str> {
        found(&names.iter().map(|n| (*n).to_owned()).collect::<Vec<_>>()).into_iter().map(|f| f.name).collect()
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

    #[test]
    fn a_face_says_which_morph_targets_make_it() {
        let names = ["EyeBlinkLeft", "eyeBlinkRight", "Smile"].map(str::to_owned);
        let blink = |m: &str| (m.to_owned(), 1.0);
        let face = |name, morphs| super::Face { name, morphs };
        assert_eq!(
            found(&names),
            [
                face("happy", vec![blink("Smile")]),
                face("blink", vec![blink("EyeBlinkLeft"), blink("eyeBlinkRight")]),
                face("blinkLeft", vec![blink("EyeBlinkLeft")]),
                face("blinkRight", vec![blink("eyeBlinkRight")]),
            ]
        );
    }
}
