//! A model's `.model3.json`, read as the browser's runtime reads it (through the Framework's
//! settings reader): JSON parsed by `JSON.parse` (V8's key order and messages), every field
//! optional, a field that isn't there read as the browser reads it.

use latch_value::Value;

/// A motion the settings name: its file and the fades they give it (−1 where they give none).
#[derive(Debug, Clone, PartialEq)]
pub struct MotionRef {
    pub file: String,
    pub fade_in: f64,
    pub fade_out: f64,
}

/// What the runtime reads from a `.model3.json`.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Settings {
    /// `FileReferences.Moc` ('' where it names none).
    pub moc: String,
    /// `FileReferences.Textures`, in order ('' for an entry that isn't a name).
    pub textures: Vec<String>,
    /// `FileReferences.Expressions`: each one's `Name` and `File`.
    pub expressions: Vec<(String, String)>,
    /// `FileReferences.Motions`: each group, in the file's order, with its motions.
    pub motions: Vec<(String, Vec<MotionRef>)>,
    /// `FileReferences.Physics` and `.Pose` ('' where they name none).
    pub physics: String,
    pub pose: String,
    /// The `Groups` named `EyeBlink` and `LipSync`: their parameter ids.
    pub eye_blink: Vec<String>,
    pub lip_sync: Vec<String>,
    /// `Layout`, in the file's order.
    pub layout: Vec<(String, f64)>,
}

/// A field that's missing reads as the Framework's null value does, `"NullValue"`; a name that
/// isn't a string as its other values do.
const NULL: &str = "NullValue";

fn field<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    match v {
        Value::Object(m) => m.get(key).filter(|v| !matches!(v, Value::Null)),
        _ => None,
    }
}

fn at(v: &Value, i: usize) -> Option<&Value> {
    match v {
        Value::Array(a) => a.get(i).filter(|v| !matches!(v, Value::Null)),
        _ => None,
    }
}

/// `getRawString()`.
fn raw(v: Option<&Value>) -> String {
    match v {
        None => NULL.into(),
        Some(Value::Str(s)) => s.clone(),
        Some(Value::Bool(b)) => b.to_string(),
        // The Framework's number value gives a NUL for its string (and loses its number).
        Some(Value::Num(_)) => "\0".into(),
        Some(_) => String::new(),
    }
}

/// `getSize()`: an array's length, an object's key count, 0 for anything else.
fn size(v: Option<&Value>) -> usize {
    match v {
        Some(Value::Array(a)) => a.len(),
        Some(Value::Object(m)) => m.len(),
        _ => 0,
    }
}

/// `toFloat()`: a number's value, 0 for anything else.
fn float(v: Option<&Value>) -> f64 {
    match v {
        Some(Value::Num(n)) => *n,
        _ => 0.0,
    }
}

/// The ids of the first group called `name`.
fn group_ids(root: &Value, name: &str) -> Vec<String> {
    let Some(groups) = field(root, "Groups") else { return Vec::new() };
    for i in 0..size(Some(groups)) {
        let Some(g) = at(groups, i) else { continue };
        if raw(field(g, "Name")) == name {
            let ids = field(g, "Ids");
            return (0..size(ids)).map(|k| raw(ids.and_then(|ids| at(ids, k)))).collect();
        }
    }
    Vec::new()
}

/// `new CubismModelSettingJson(bytes)`: the settings, or what `JSON.parse` (or the decoding
/// before it) threw.
pub fn read(bytes: &[u8]) -> Result<Settings, String> {
    // The Framework decodes the bytes with `decodeURIComponent`, which refuses what isn't UTF-8.
    let text = std::str::from_utf8(bytes).map_err(|_| "URI malformed".to_owned())?;
    let root = latch_value::json::parse(text)?;
    Ok(of(&root))
}

/// The settings in a parsed `.model3.json`.
pub fn of(root: &Value) -> Settings {
    let refs = field(root, "FileReferences");
    let file = |key: &str| refs.and_then(|r| field(r, key));
    let named = |v: Option<&Value>| if v.is_some() { raw(v) } else { String::new() };
    let textures = file("Textures");
    let expressions = file("Expressions");
    let motions = file("Motions");
    let mut s = Settings {
        moc: named(file("Moc")),
        textures: (0..size(textures)).map(|i| named(textures.and_then(|t| at(t, i)))).collect(),
        expressions: (0..size(expressions))
            .map(|i| {
                let e = expressions.and_then(|e| at(e, i));
                (raw(e.and_then(|e| field(e, "Name"))), raw(e.and_then(|e| field(e, "File"))))
            })
            .collect(),
        physics: named(file("Physics")),
        pose: named(file("Pose")),
        eye_blink: group_ids(root, "EyeBlink"),
        lip_sync: group_ids(root, "LipSync"),
        ..Settings::default()
    };
    if let Some(Value::Object(groups)) = motions {
        for (name, list) in groups.iter() {
            let list = Some(list).filter(|v| !matches!(v, Value::Null));
            let refs = (0..size(list))
                .map(|i| {
                    let m = list.and_then(|l| at(l, i));
                    let fade = |key| m.and_then(|m| field(m, key)).map_or(-1.0, |v| float(Some(v)));
                    MotionRef {
                        file: raw(m.and_then(|m| field(m, "File"))),
                        fade_in: fade("FadeInTime"),
                        fade_out: fade("FadeOutTime"),
                    }
                })
                .collect();
            s.motions.push((name.clone(), refs));
        }
    }
    if let Some(Value::Object(layout)) = field(root, "Layout") {
        s.layout = layout.iter().map(|(k, v)| (k.clone(), float(Some(v)))).collect();
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_the_browser_reads() {
        let s = read(
            br#"{"Version":3,"FileReferences":{"Moc":"a.moc3","Textures":["t0.png",7],
            "Physics":"a.physics3.json","Expressions":[{"Name":"Smile","File":"e/smile.exp3.json"},{"Name":"NoFile"}],
            "Motions":{"TapBody":[{"File":"m/tap.motion3.json","FadeInTime":0.5}],"Idle":[{"File":"m/idle.motion3.json"}],"2":[]}},
            "Groups":[{"Target":"Parameter","Name":"LipSync","Ids":["ParamMouthOpenY"]},{"Target":"Parameter","Name":"EyeBlink","Ids":["L","R"]}],
            "Layout":{"x":0.5,"width":2}}"#,
        )
        .unwrap();
        assert_eq!(s.moc, "a.moc3");
        assert_eq!(s.textures, ["t0.png", "\0"]);
        assert_eq!(s.expressions, [("Smile".into(), "e/smile.exp3.json".into()), ("NoFile".into(), NULL.into())]);
        // V8's key order: an index-like key first.
        let groups: Vec<&str> = s.motions.iter().map(|(g, _)| g.as_str()).collect();
        assert_eq!(groups, ["2", "TapBody", "Idle"]);
        assert_eq!(s.motions[1].1, [MotionRef { file: "m/tap.motion3.json".into(), fade_in: 0.5, fade_out: -1.0 }]);
        assert_eq!((s.physics.as_str(), s.pose.as_str()), ("a.physics3.json", ""));
        assert_eq!(
            (s.eye_blink, s.lip_sync),
            (vec!["L".to_owned(), "R".to_owned()], vec!["ParamMouthOpenY".to_owned()])
        );
        assert_eq!(s.layout, [("x".to_owned(), 0.5), ("width".to_owned(), 2.0)]);
        assert_eq!(read(&[0xff]).unwrap_err(), "URI malformed");
        assert!(read(b"{").unwrap_err().starts_with("Expected property name"), "{:?}", read(b"{"));
        assert_eq!(read(b"[]").unwrap(), Settings::default());
    }
}
