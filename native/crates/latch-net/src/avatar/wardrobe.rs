//! `@hackbuild/avatar`'s wardrobe (`wardrobe.js`, `three/wardrobe.js`): a character's meshes as
//! parts in groups (clothing, accessories, hair, the base body) that show and hide together.

use latch_core::three::{Three, id_of};
use latch_value::Value;
use latch_value::number::to_js_string;

const SLOT_LABELS: [&str; 17] = [
    "eyewear",
    "headwear",
    "hairAccessory",
    "neck",
    "ear",
    "hand",
    "prop",
    "outerwear",
    "onepiece",
    "top",
    "bottom",
    "legwear",
    "footwear",
    "underwear",
    "hair",
    "face",
    "body",
];

fn group_of(label: &str) -> &'static str {
    match label {
        "eyewear" | "headwear" | "hairAccessory" | "neck" | "ear" | "hand" | "prop" => "accessory",
        "outerwear" | "onepiece" | "top" | "bottom" | "legwear" | "footwear" | "underwear" => "clothing",
        "hair" => "hair",
        _ => "base",
    }
}

fn keywords(label: &str) -> &'static [&'static str] {
    match label {
        "eyewear" => &["glasses", "megane", "goggles", "sunglasses", "eyepatch", "spectacles"],
        "headwear" => {
            &["hat", "cap", "helmet", "hood", "beret", "crown", "tiara", "bonnet", "beanie", "boushi", "veil"]
        }
        "hairAccessory" => {
            &["hairpin", "kanzashi", "scrunchie", "hairclip", "hairband", "headband", "kamikazari", "hairtie"]
        }
        "neck" => &["necklace", "choker", "scarf", "necktie", "tie", "collar", "muffler", "pendant", "bowtie"],
        "ear" => &["earring", "earrings", "piercing", "mimikazari", "earcuff"],
        "hand" => &["glove", "gloves", "ring", "bracelet", "tebukuro", "watch", "wristband"],
        "prop" => &["sword", "staff", "wand", "bag", "umbrella", "weapon", "gun", "book", "phone", "katana", "shield"],
        "outerwear" => {
            &["coat", "jacket", "haori", "cardigan", "hoodie", "parka", "cape", "cloak", "blazer", "vest", "outer"]
        }
        "onepiece" => {
            &["dress", "onepiece", "kimono", "yukata", "robe", "gown", "jumpsuit", "overall", "overalls", "leotard"]
        }
        "top" => &["top", "tops", "shirt", "tshirt", "blouse", "sweater", "tank", "camisole", "sailor", "uwagi"],
        "bottom" => &["pants", "trousers", "shorts", "skirt", "hakama", "jeans", "bottoms", "bottom", "zubon"],
        "legwear" => &[
            "socks",
            "sock",
            "stocking",
            "stockings",
            "tights",
            "leggings",
            "kneesocks",
            "thighhighs",
            "kutsushita",
            "pantyhose",
        ],
        "footwear" => &[
            "shoe", "shoes", "boot", "boots", "sneaker", "sneakers", "sandal", "sandals", "heels", "geta", "kutsu",
            "zori", "loafers",
        ],
        "underwear" => &["bra", "panties", "underwear", "shitagi", "bikini", "lingerie"],
        "hair" => &[
            "hair",
            "kami",
            "bangs",
            "fringe",
            "ponytail",
            "twintail",
            "ahoge",
            "braid",
            "maegami",
            "ushirogami",
            "yokogami",
        ],
        "face" => &[
            "face",
            "head",
            "eye",
            "eyes",
            "eyelash",
            "eyelashes",
            "brow",
            "eyebrow",
            "teeth",
            "tongue",
            "mouth",
            "iris",
            "hitomi",
            "matsuge",
            "kao",
        ],
        _ => &["body", "skin", "torso", "karada", "base"],
    }
}

/// JavaScript's whitespace for `trim` and `\s`.
fn js_space(c: char) -> bool {
    c.is_whitespace() || c == '\u{feff}'
}

/// `s.replace(/\s*\(instance\)\s*/gi, "")`.
fn strip_instance(s: &str) -> String {
    const WORD: &str = "(instance)";
    let chars: Vec<char> = s.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < chars.len() {
        // The first match from here: spaces, the word, spaces.
        let mut j = i;
        while j < chars.len() && js_space(chars[j]) {
            j += 1;
        }
        let word: Vec<char> = WORD.chars().collect();
        let fits = j + word.len() <= chars.len()
            && chars[j..j + word.len()].iter().zip(&word).all(|(a, b)| a.to_ascii_lowercase() == *b);
        if fits {
            let mut k = j + word.len();
            while k < chars.len() && js_space(chars[k]) {
                k += 1;
            }
            i = k;
        } else {
            out.push(chars[i]);
            i += 1;
        }
    }
    out
}

/// `partLabel(raw)`: exporter decoration stripped.
pub fn part_label(raw: &str) -> String {
    let s = strip_instance(raw);
    let mut s = s.trim_matches(js_space).to_owned();
    // `/^N\d+_\d+_\d+_/`.
    let b = s.as_bytes();
    if b.first() == Some(&b'N') {
        let mut i = 1;
        let mut ok = true;
        for part in 0..3 {
            let start = i;
            while i < b.len() && b[i].is_ascii_digit() {
                i += 1;
            }
            if i == start || b.get(i) != Some(&b'_') {
                ok = false;
                break;
            }
            i += 1;
            let _ = part;
        }
        if ok {
            s = s[i..].to_owned();
        }
    }
    // `/_(CLOTH|SKIN|HAIR|FACE|EYE)$/i`.
    for suffix in ["_cloth", "_skin", "_hair", "_face", "_eye"] {
        if s.len() >= suffix.len() && s.is_char_boundary(s.len() - suffix.len()) {
            let tail = &s[s.len() - suffix.len()..];
            if tail.eq_ignore_ascii_case(suffix) {
                s.truncate(s.len() - suffix.len());
                break;
            }
        }
    }
    // `/\.\d{3}$/`.
    let b = s.as_bytes();
    if b.len() >= 4 && b[b.len() - 4] == b'.' && b[b.len() - 3..].iter().all(u8::is_ascii_digit) {
        s.truncate(s.len() - 4);
    }
    // `/_\d{2}$/`.
    let b = s.as_bytes();
    if b.len() >= 3 && b[b.len() - 3] == b'_' && b[b.len() - 2..].iter().all(u8::is_ascii_digit) {
        s.truncate(s.len() - 3);
    }
    if s.is_empty() { raw.to_owned() } else { s }
}

/// `tokens(name)`: lowercase words, split at camel case and anything not a–z.
pub fn tokens(name: &str) -> Vec<String> {
    let chars: Vec<char> = name.chars().collect();
    let mut spaced = String::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c.is_ascii_lowercase() && chars.get(i + 1).is_some_and(char::is_ascii_uppercase) {
            spaced.push(c);
            spaced.push(' ');
            spaced.push(chars[i + 1]);
            i += 2;
        } else {
            spaced.push(c);
            i += 1;
        }
    }
    spaced
        .to_lowercase()
        .split(|c: char| !c.is_ascii_lowercase())
        .filter(|t| !t.is_empty())
        .map(str::to_owned)
        .collect()
}

/// `categorize(name)`: the best slot's label and group, or none.
pub fn categorize(name: &str) -> Option<(&'static str, &'static str)> {
    let toks = tokens(&part_label(name));
    let joined: String = toks.concat();
    let mut best: Option<(&'static str, &'static str, u32)> = None;
    for label in SLOT_LABELS {
        let mut score = 0;
        for key in keywords(label) {
            if toks.iter().any(|t| t == key) {
                score = score.max(3);
            } else if key.len() >= 4 && (toks.iter().any(|t| t.contains(key)) || joined == *key) {
                score = score.max(1);
            }
        }
        if score > 0 && best.is_none_or(|b| score > b.2) {
            best = Some((label, group_of(label), score));
        }
    }
    best.map(|(l, g, _)| (l, g))
}

const ALT_SUFFIX: [&str; 10] = ["down", "up", "on", "off", "open", "closed", "alt", "leg", "rolled", "tucked"];
const SIDE: [&str; 4] = ["l", "r", "left", "right"];

/// `alternates(names)`: the names that are another's other state (`Shorts_down` beside
/// `Shorts`), and `No_…` ones.
pub fn alternates(names: &[String]) -> Vec<String> {
    let key = |n: &str| -> Vec<String> {
        tokens(&part_label(n)).into_iter().filter(|t| !SIDE.contains(&t.as_str())).collect()
    };
    let keys: Vec<Vec<String>> = names.iter().map(|n| key(n)).collect();
    let mut out: Vec<String> = Vec::new();
    for (i, n) in names.iter().enumerate() {
        let k = &keys[i];
        if k.first().is_some_and(|t| t == "no") && k.len() > 1 {
            if !out.contains(n) {
                out.push(n.clone());
            }
            continue;
        }
        let alt = keys.iter().enumerate().any(|(j, o)| {
            j != i
                && !o.is_empty()
                && o.len() < k.len()
                && o.iter().enumerate().all(|(x, t)| k[x] == *t)
                && k[o.len()..].iter().all(|t| ALT_SUFFIX.contains(&t.as_str()))
        });
        if alt && !out.contains(n) {
            out.push(n.clone());
        }
    }
    out
}

const GROUP_ORDER: [&str; 4] = ["clothing", "accessory", "hair", "base"];

/// A part: a mesh, or one named material of a mesh that carries several.
#[derive(Debug, Clone)]
pub struct Part {
    pub id: String,
    pub name: String,
    pub group: &'static str,
    pub label: Option<&'static str>,
    pub meshes: Vec<u32>,
    pub material: Option<u32>,
    pub visible: bool,
}

/// `Wardrobe`.
#[derive(Debug, Clone, Default)]
pub struct Wardrobe {
    pub parts: Vec<Part>,
}

fn name_of(three: &Three, id: u32) -> String {
    three.get(id).map(|i| i.get("name")).filter(|v| v.truthy()).map(to_js_string).unwrap_or_default()
}

fn visible(three: &Three, id: u32) -> bool {
    three.get(id).is_none_or(|i| i.get("visible").truthy())
}

impl Wardrobe {
    /// `Wardrobe.from(root)`.
    pub fn from(three: &mut Three, meshes: &[u32]) -> Wardrobe {
        let mut w = Wardrobe::default();
        let mut n = 0;
        for &mesh in meshes {
            let mats: Vec<u32> = match three.get(mesh).map(|i| i.get("material").clone()) {
                Some(Value::Array(ms)) => ms.iter().filter_map(id_of).collect(),
                Some(v) => id_of(&v).into_iter().collect(),
                None => Vec::new(),
            };
            let named: Vec<u32> = mats.iter().copied().filter(|&m| !name_of(three, m).is_empty()).collect();
            let mesh_name = name_of(three, mesh);
            let mesh_cat = categorize(&mesh_name);
            if mats.len() > 1 && named.len() == mats.len() && mesh_cat.is_none_or(|c| c.1 == "base") {
                for &m in &mats {
                    let mname = name_of(three, m);
                    let c = categorize(&mname);
                    w.parts.push(Part {
                        id: format!("p{n}"),
                        name: part_label(&mname),
                        label: c.map(|c| c.0),
                        group: c.map_or("other", |c| c.1),
                        meshes: vec![mesh],
                        material: Some(m),
                        visible: visible(three, m),
                    });
                    n += 1;
                }
            } else {
                let first = named.first().map(|&m| name_of(three, m));
                let c = mesh_cat.or_else(|| first.as_deref().and_then(categorize));
                let id = format!("p{n}");
                n += 1;
                let raw = if !mesh_name.is_empty() {
                    mesh_name.clone()
                } else {
                    first.clone().filter(|s| !s.is_empty()).unwrap_or_else(|| format!("mesh {n}"))
                };
                w.parts.push(Part {
                    id,
                    name: part_label(&raw),
                    label: c.map(|c| c.0),
                    group: c.map_or("other", |c| c.1),
                    meshes: vec![mesh],
                    material: None,
                    visible: visible(three, mesh),
                });
            }
        }
        let alt = alternates(&w.parts.iter().map(|p| p.name.clone()).collect::<Vec<_>>());
        let hide: Vec<String> = w.parts.iter().filter(|p| alt.contains(&p.name)).map(|p| p.id.clone()).collect();
        for id in hide {
            w.set_visible(three, &id, false);
        }
        let rank = |g: &str| -> f64 {
            if g == "other" {
                GROUP_ORDER.len() as f64 - 0.5
            } else {
                GROUP_ORDER.iter().position(|x| *x == g).map_or(-1.0, |i| i as f64)
            }
        };
        w.parts.sort_by(|a, b| rank(a.group).total_cmp(&rank(b.group)));
        w
    }

    /// `setVisible(id, on)`.
    pub fn set_visible(&mut self, three: &mut Three, id: &str, on: bool) {
        let Some(p) = self.parts.iter_mut().find(|p| p.id == id) else { return };
        p.visible = on;
        let targets = match p.material {
            Some(m) => vec![m],
            None => p.meshes.clone(),
        };
        for t in targets {
            if let Some(item) = three.get_mut(t) {
                item.set("visible", Value::Bool(on));
            }
        }
    }

    /// `snapshot()`: each part's visibility by id.
    pub fn snapshot(&self) -> Vec<(String, bool)> {
        self.parts.iter().map(|p| (p.id.clone(), p.visible)).collect()
    }

    /// `restore(snapshot)`.
    pub fn restore(&mut self, three: &mut Three, shown: &[(String, bool)]) {
        for (id, v) in shown {
            self.set_visible(three, id, *v);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_lose_their_exporter_decoration() {
        assert_eq!(part_label("N00_000_00_Hair_01_HAIR (Instance)"), "Hair");
        assert_eq!(part_label("Shoes.001"), "Shoes");
        assert_eq!(part_label("Top_12"), "Top");
        assert_eq!(part_label(" (instance) "), " (instance) ");
    }

    #[test]
    fn names_fall_into_slots() {
        assert_eq!(categorize("Hat"), Some(("headwear", "accessory")));
        assert_eq!(categorize("earring_L"), Some(("ear", "accessory")));
        assert_eq!(categorize("Antenna"), None);
        assert_eq!(categorize("BodySkin"), Some(("body", "base")));
        assert_eq!(tokens("leftEyeIris2"), vec!["left", "eye", "iris"]);
    }

    #[test]
    fn other_states_of_a_garment_are_alternates() {
        let names: Vec<String> = ["Shorts", "Shorts_down", "No_stocking_L", "stocking_L"].map(String::from).to_vec();
        assert_eq!(alternates(&names), vec!["Shorts_down".to_owned(), "No_stocking_L".to_owned()]);
    }
}
