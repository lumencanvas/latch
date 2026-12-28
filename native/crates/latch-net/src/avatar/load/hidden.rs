//! `@hackbuild/avatar`'s `visibility.ts`: the meshes an FBX file stores switched off, which
//! FBXLoader shows. A model is hidden by a `Visibility` of 0 or a `Show` of false among its
//! properties, in the binary format as length-prefixed strings and a typed value, in the text one
//! as `P: "Visibility", "Visibility", "", "A",0`.

use super::meshes_under;
use latch_core::three::Three;
use latch_core::three::animation::sanitize_node_name;
use latch_value::Value;
use latch_value::number::to_js_string;

/// What follows a model's name in the binary format.
const MODEL: &[u8] = b"\0\x01Model";
const PROPERTIES: [&str; 2] = ["Visibility", "Show"];

fn find(bytes: &[u8], what: &[u8], from: usize) -> Option<usize> {
    bytes.get(from..)?.windows(what.len()).position(|w| w == what).map(|i| i + from)
}

fn u32_at(bytes: &[u8], at: usize) -> Option<usize> {
    bytes.get(at..at + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize)
}

/// `TextDecoder('latin1')`, for the characters names are written in.
fn latin1(bytes: &[u8]) -> String {
    bytes.iter().map(|&b| char::from(b)).collect()
}

/// `modelName`: the name before [`MODEL`] at `at`, in one string property with it.
fn model_name(bytes: &[u8], at: usize) -> Option<String> {
    (0..256).take_while(|len| at >= len + 5).find_map(|len| {
        let start = at - len;
        (bytes[start - 5] == b'S' && u32_at(bytes, start - 4) == Some(len + MODEL.len()))
            .then(|| latin1(&bytes[start..at]))
    })
}

/// `binaryHidden`: whether the model whose record is `bytes[at..end]` is switched off.
fn binary_hidden(bytes: &[u8], at: usize, end: usize) -> bool {
    PROPERTIES.iter().any(|prop| {
        let key = [&b"S"[..], &(prop.len() as u32).to_le_bytes(), prop.as_bytes()].concat();
        let Some(mut i) = find(&bytes[..end], &key, at).map(|i| i + key.len()) else { return false };
        // The other three strings of the property's record.
        for _ in 0..3 {
            if i < end && bytes[i] == b'S' {
                i += 5 + u32_at(bytes, i + 1).unwrap_or(0);
            }
        }
        let value = |n: usize| bytes.get(i + 1..i + 1 + n);
        match bytes[..end].get(i) {
            Some(b'D') => value(8).is_some_and(|b| f64::from_le_bytes(b.try_into().expect("eight")) == 0.0),
            Some(b'I') => value(4).is_some_and(|b| b == [0; 4]),
            Some(b'C') => value(1).is_some_and(|b| b == [0]),
            _ => false,
        }
    })
}

/// A text file's `P:` line that switches its model off.
fn switches_off(line: &str) -> bool {
    let Some(rest) =
        PROPERTIES.iter().find_map(|p| line.find(&format!("P: \"{p}\", \"")).map(|i| &line[i + p.len() + 7..]))
    else {
        return false;
    };
    // The type, the label and the flags, then the value.
    let mut rest = rest;
    for i in 0..3 {
        let Some(open) = rest.strip_prefix('"') else { return false };
        let Some(end) = open.find('"') else { return false };
        let Some(next) = open[end + 1..].strip_prefix(',') else { return false };
        rest = if i < 2 { next.strip_prefix(' ').unwrap_or("") } else { next.trim_start() };
    }
    let value = rest.trim_end();
    value == "0" || value.strip_prefix("0.").is_some_and(|z| !z.is_empty() && z.bytes().all(|b| b == b'0'))
}

/// `hiddenInFile(bytes)`: the names of the models the file switches off.
pub fn hidden_in_file(bytes: &[u8]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    if bytes.starts_with(b"Kaydara FBX Binary") {
        let mut at = find(bytes, MODEL, 0);
        while let Some(i) = at {
            let next = find(bytes, MODEL, i + MODEL.len());
            if let Some(name) = model_name(bytes, i)
                && !name.is_empty()
                && binary_hidden(bytes, i, next.unwrap_or(bytes.len()))
            {
                out.push(name);
            }
            at = next;
        }
        return out;
    }
    // `Model: <id>, "Model::<name>", "Mesh" {` to the brace that closes it, a tab in.
    let text = latin1(bytes);
    let mut rest = text.as_str();
    while let Some(i) = rest.find("Model: ") {
        rest = &rest[i + 7..];
        let line = &rest[..rest.find('\n').unwrap_or(rest.len())];
        let name = line.split_once(", \"Model::").and_then(|(id, more)| {
            let (name, kind) = more.split_once('"')?;
            (!id.is_empty() && !id.contains(',') && kind.starts_with(", \"Mesh\" {")).then(|| name.to_owned())
        });
        let Some(name) = name else { continue };
        let Some(end) = rest.find("\n\t}") else { break };
        if rest[..end].lines().any(switches_off) {
            out.push(name);
        }
        rest = &rest[end..];
    }
    out
}

/// `applyStartingVisibility(root, hidden)`: whether any mesh was hidden.
pub fn hide(three: &mut Three, root: u32, hidden: &[String]) -> bool {
    let mut any = false;
    for mesh in meshes_under(three, root) {
        let Some(item) = three.get_mut(mesh) else { continue };
        let name = to_js_string(item.get("name"));
        // FBXLoader names a node as animation bindings need it.
        if hidden.iter().any(|h| *h == name || sanitize_node_name(h) == name) {
            item.set("visible", Value::Bool(false));
            any = true;
        }
    }
    any
}

#[cfg(test)]
mod tests {
    use super::hidden_in_file;

    #[test]
    fn a_text_file_says_which_meshes_start_hidden() {
        let model = |name: &str, kind: &str, line: &str| {
            format!(
                "\tModel: 12, \"Model::{name}\", \"{kind}\" {{\n\t\tProperties70:  {{\n\t\t\t{line}\n\t\t}}\n\t}}\n"
            )
        };
        let text = [
            model("Cape", "Mesh", "P: \"Visibility\", \"Visibility\", \"\", \"A\",0"),
            model("Hat", "Mesh", "P: \"Visibility\", \"Visibility\", \"\", \"A\",1"),
            model("Mask", "Mesh", "P: \"Show\", \"bool\", \"\", \"\",0.0"),
            model("Bone", "LimbNode", "P: \"Show\", \"bool\", \"\", \"\",0"),
        ]
        .concat();
        assert_eq!(hidden_in_file(text.as_bytes()), ["Cape", "Mask"]);
    }
}
