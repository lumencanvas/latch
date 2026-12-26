//! What a flow from someone else may not do through its controls: services/security/flowTrust.ts
//! (`CODE_NODE_TYPES`, `NOT_A_CONTROL`, `safeDynamicControls`), utils/secretControls.ts
//! (`isSecretControl`) and utils/presets.ts (`isPresettable`). A scene, a preset or a control write
//! must never carry code, an internal key or a secret. `native/defs/scene-trust.json` holds the
//! app's answers over every definition's controls and controls a node carries itself; the tests
//! below check these against it.

use latch_value::Value;

/// Node data flag that blocks a code node from running its source (`CODE_DISABLED_KEY`).
pub const CODE_DISABLED_KEY: &str = "_codeDisabled";

/// What a node whose code is disabled outputs as its error (`CODE_DISABLED_MESSAGE`).
pub const CODE_DISABLED_MESSAGE: &str =
    "Code disabled: this node came from an imported file. Review the code, then enable it (or edit it) to run.";

/// `NOT_A_CONTROL`: keys a node's own controls may never name (what makes a node what it is, and
/// its internal data). Not every `_` id: a Subflow node's parameters are its port ids, nanoids,
/// which can start with `_`.
pub const NOT_A_CONTROL: [&str; 9] = [
    "nodeType",
    "label",
    "definition",
    "_codeDisabled",
    "_dynamicControls",
    "_dynamicInputs",
    "_dynamicOutputs",
    "_unknownType",
    "_savedVersion",
];

/// `isInternalKey`.
pub fn is_internal_key(id: &str) -> bool {
    NOT_A_CONTROL.contains(&id)
}

/// The control holding a code node's source (`codeKeyOf`); `None` for any other type.
pub fn code_key_of(ty: &str) -> Option<&'static str> {
    match ty {
        "function" | "audio-code" => Some("code"),
        "expression" => Some("expression"),
        // Not JavaScript, but its goal steers an AI that changes the flow.
        "agent" => Some("goal"),
        _ => None,
    }
}

/// `SECRET_ID_RE.test(id)`, `/pass(word|phrase)|token(?![a-z])|secret|api[-_]?key|private[-_]?key/i`.
/// Without the `u` flag, `i` folds ASCII letters only (a non-ASCII letter never folds to ASCII).
pub fn is_secret_id(id: &str) -> bool {
    let s = id.to_ascii_lowercase();
    let b = s.as_bytes();
    let at = |i: usize, word: &str| b.get(i..i + word.len()) == Some(word.as_bytes());
    (0..b.len()).any(|i| {
        let keyed = |prefix: &str| {
            at(i, prefix) && {
                let j = i + prefix.len();
                at(j, "key") || (matches!(b.get(j), Some(b'-' | b'_')) && at(j + 1, "key"))
            }
        };
        at(i, "password")
            || at(i, "passphrase")
            || at(i, "secret")
            || (at(i, "token") && !b.get(i + 5).is_some_and(u8::is_ascii_lowercase))
            || keyed("api")
            || keyed("private")
    })
}

/// `isPresettable(c, nodeType)`: not code, not internal, not a secret, not a code node's source.
/// `ty` is the control's type as given; `password`, whether its props' type is `'password'`.
pub fn is_presettable(node_type: &str, id: &str, ty: &Value, password: bool) -> bool {
    if matches!(ty, Value::Str(t) if t == "code") || is_internal_key(id) || is_secret_id(id) || password {
        return false;
    }
    // `!(nodeType && codeKeyOf(nodeType) === c.id)`.
    node_type.is_empty() || code_key_of(node_type) != Some(id)
}

/// `(c.props as { type? })?.type === 'password'` for a control a node carries itself.
pub fn props_password(props: &Value) -> bool {
    match props {
        Value::Object(o) => o.get("type") == Some(&Value::Str("password".into())),
        _ => false,
    }
}

/// `safeDynamicControls(nodeType, list)`: the records of a node's own controls with a string id
/// that is neither internal nor its type's code key.
pub fn safe_dynamic_controls<'a>(node_type: &Value, list: &'a Value) -> Vec<&'a latch_value::Map> {
    let Value::Array(list) = list else { return Vec::new() };
    let code = match node_type {
        Value::Str(t) => code_key_of(t),
        _ => None,
    };
    list.iter()
        .filter_map(|c| match c {
            Value::Object(o) => match o.get("id") {
                Some(Value::Str(id)) if Some(id.as_str()) != code && !is_internal_key(id) => Some(&**o),
                _ => None,
            },
            _ => None,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use latch_value::tagged::decode;
    use serde_json::Value as J;

    fn table() -> Vec<J> {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../defs/scene-trust.json");
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    /// Every control the app was asked about, definitions' and crafted, answered as the app does.
    #[test]
    fn presettable_is_the_apps() {
        let mut checked = 0;
        for line in table().iter().filter(|l| l.get("presettable").is_some()) {
            let c = decode(&line["control"]).unwrap();
            let get = |k: &str| latch_value::object::get(&c, k).into_owned();
            let Value::Str(id) = get("id") else { panic!("{line}") };
            let got = is_presettable(line["node"].as_str().unwrap(), &id, &get("type"), props_password(&get("props")));
            assert_eq!(got, line["presettable"].as_bool().unwrap(), "{line}");
            checked += 1;
        }
        assert!(checked > 5000, "{checked}");
    }

    /// The definitions' password flag is what the rules read for a definition's control.
    #[test]
    fn a_definitions_password_flag_is_its_props_type() {
        for line in table().iter().filter(|l| l.get("presettable").is_some() && l.get("own").is_none()) {
            let def = latch_defs::get(line["node"].as_str().unwrap()).unwrap();
            let c = decode(&line["control"]).unwrap();
            let Value::Str(id) = latch_value::object::get(&c, "id").into_owned() else { continue };
            let props = latch_value::object::get(&c, "props").into_owned();
            assert_eq!(def.control(&id).unwrap().password, props_password(&props), "{line}");
        }
    }

    #[test]
    fn dynamic_controls_are_the_apps() {
        let mut checked = 0;
        for line in table().iter().filter(|l| l.get("kept").is_some()) {
            let list = decode(&line["list"]).unwrap();
            let kept: Vec<String> = safe_dynamic_controls(&decode(&line["dynamicNode"]).unwrap(), &list)
                .iter()
                .map(|o| match o.get("id") {
                    Some(Value::Str(s)) => s.clone(),
                    _ => unreachable!(),
                })
                .collect();
            let want: Vec<String> =
                line["kept"].as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_owned()).collect();
            assert_eq!(kept, want, "{line}");
            checked += 1;
        }
        assert!(checked > 30, "{checked}");
    }
}
