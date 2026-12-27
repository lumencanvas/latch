//! An HTTP connection: services/connections/adapters/HttpAdapter.ts (`request`,
//! `executeTemplate`), as functions a host calls. They turn a node's call into the request to
//! send, or the error the adapter would throw before sending, and turn how the request ended into
//! what the node gets. The host only carries the request; tests/unit/vectors/adapters.test.ts
//! records the adapter so the replay can check these.

use latch_core::net::{Fetched, Request};
use latch_value::number::{to_js_string, to_number};
use latch_value::{Map, Value, json, object};

/// The own enumerable keys and values a spread (`{ ...v }`), `Object.entries(v)` or
/// `Object.assign(_, v)` sees: an object's entries, an array's or a string's indices; nothing for
/// anything else.
pub fn own_entries(v: &Value) -> Vec<(String, Value)> {
    match v {
        Value::Object(m) => m.iter().map(|(k, v)| (k.clone(), v.clone())).collect(),
        Value::Array(items) => items.iter().enumerate().map(|(i, v)| (i.to_string(), v.clone())).collect(),
        Value::Str(s) => latch_value::jsstr::units(s)
            .into_iter()
            .enumerate()
            .map(|(i, u)| (i.to_string(), Value::Str(String::from_utf16_lossy(&[u]))))
            .collect(),
        _ => Vec::new(),
    }
}

/// `v.replace(...)` on something that may not be a string: the string, or the TypeError.
fn replaceable<'v>(v: &'v Value, name: &str) -> Result<&'v str, String> {
    match v {
        Value::Str(s) => Ok(s),
        Value::Undefined => Err("Cannot read properties of undefined (reading 'replace')".into()),
        Value::Null => Err("Cannot read properties of null (reading 'replace')".into()),
        _ => Err(format!("{name}.replace is not a function")),
    }
}

/// `params[key]` as a template reads it. An object's inherited members (`constructor`,
/// `toString`, ...) are what `Object.prototype` gives; arrays' and strings' own prototypes are not
/// modelled (a `{{map}}` placeholder over array params reads empty here, not the function).
fn param(params: &Value, key: &str) -> Value {
    let own = object::get(params, key).into_owned();
    match (&own, params) {
        (Value::Undefined, Value::Object(_)) => object::inherited(key).map_or(Value::Undefined, |text| {
            // Every member is a function (String() of it) except `__proto__`, an object.
            Value::Str(text.into())
        }),
        _ => own,
    }
}

/// A template's own values for its parameters, by name (`parameters[].default`).
type Defaults = Vec<(String, Value)>;

/// The template's `parameters`: their own values, or what's thrown for a required one with none.
fn defaults(template: &Value, params: &Value) -> Result<Defaults, String> {
    let mut found = Defaults::new();
    let Value::Array(parameters) = object::get(template, "parameters").into_owned() else { return Ok(found) };
    for p in parameters.iter() {
        let name = to_js_string(&object::get(p, "name"));
        let own = object::get(p, "default").into_owned();
        if object::get(p, "required").truthy() {
            let given = param(params, &name);
            let value = if given.is_nullish() { &own } else { &given };
            if value.is_nullish() || matches!(value, Value::Str(s) if s.is_empty()) {
                return Err(format!("The template needs \"{name}\""));
            }
        }
        found.push((name, own));
    }
    Ok(found)
}

/// `resolveTemplate`: each `{{word}}` replaced by its parameter, or the template's own value for one
/// not given (`''` for neither, JSON for an object, `String()` otherwise).
fn resolve(template: &Value, params: &Value, defaults: &Defaults) -> Result<String, String> {
    let s = replaceable(template, "template")?;
    let b = s.as_bytes();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    let mut copied = 0;
    while i + 1 < b.len() {
        if b[i] == b'{' && b[i + 1] == b'{' {
            let start = i + 2;
            let end = start + b[start..].iter().take_while(|c| c.is_ascii_alphanumeric() || **c == b'_').count();
            if end > start && b[end..].starts_with(b"}}") {
                out.push_str(&s[copied..i]);
                let key = &s[start..end];
                let mut value = param(params, key);
                if value.is_nullish() {
                    // The last of two with one name, as a Map keeps it.
                    value = defaults.iter().rev().find(|(name, _)| name == key).map_or(value, |(_, own)| own.clone());
                }
                match &value {
                    Value::Undefined | Value::Null => {}
                    Value::Object(_) | Value::Array(_) => out.push_str(&json::stringify(&value).unwrap_or_default()),
                    other => out.push_str(&to_js_string(other)),
                }
                i = end + 2;
                copied = i;
                continue;
            }
        }
        i += 1;
    }
    out.push_str(&s[copied..]);
    Ok(out)
}

/// `/^https?:\/\//i.test(path)`.
fn is_absolute(path: &str) -> bool {
    let lower = path.get(..8).unwrap_or(path).to_ascii_lowercase();
    lower.starts_with("http://") || lower.starts_with("https://")
}

/// `sameOrigin`: both parse as URLs with the same origin.
fn same_origin(a: &str, b: &str) -> bool {
    match (url::Url::parse(a), url::Url::parse(b)) {
        (Ok(a), Ok(b)) => a.origin().ascii_serialization() == b.origin().ascii_serialization(),
        _ => false,
    }
}

/// `AbortSignal.timeout(ms)` takes an `unsigned long long` and throws outside it. (Chrome's
/// message; the recording runs in Node, whose wording differs, so no vector holds this one.)
fn enforce_range(timeout: &Value) -> Result<(), String> {
    let n = to_number(timeout);
    if !n.is_finite() || n.trunc() < 0.0 || n.trunc() > 9_007_199_254_740_991.0 {
        return Err(
            "Failed to execute 'timeout' on 'AbortSignal': Value is outside the 'unsigned long long' value range."
                .into(),
        );
    }
    Ok(())
}

/// `request({ method, path, headers, body })` on a connection with `config` (the app's
/// `HttpConnectionConfig`): the request to send, or what it throws first.
pub fn request(
    config: &Value,
    connected: bool,
    method: &Value,
    path: &Value,
    headers: &Value,
    body: &Value,
) -> Result<Request, String> {
    if !connected {
        return Err("Not connected".into());
    }
    let undefined_or = |v: &Value, d: Value| if matches!(v, Value::Undefined) { d } else { v.clone() };
    let method = undefined_or(method, Value::Str("GET".into()));
    let path = undefined_or(path, Value::Str(String::new()));
    let headers = undefined_or(headers, Value::object(Map::new()));
    let timeout = match object::get(config, "timeout").into_owned() {
        v if v.is_nullish() => Value::Num(30000.0),
        v => v,
    };

    let path_text = to_js_string(&path);
    let absolute = is_absolute(&path_text);
    let base_url = object::get(config, "baseUrl").into_owned();
    let url = if absolute {
        path_text.clone()
    } else {
        let base = replaceable(&base_url, "this.httpConfig.baseUrl")?;
        let path = replaceable(&path, "path")?;
        format!("{}/{}", base.strip_suffix('/').unwrap_or(base), path.strip_prefix('/').unwrap_or(path))
    };

    // The connection's own headers go only to its own server.
    let mut merged = Map::new();
    let base_text = match &base_url {
        Value::Str(s) => s.clone(),
        other => to_js_string(other),
    };
    if !absolute || same_origin(&path_text, &base_text) {
        for (k, v) in own_entries(&object::get(config, "headers")) {
            object::set(&mut merged, k, v);
        }
    }
    for (k, v) in own_entries(&headers) {
        object::set(&mut merged, k, v);
    }
    if body.truthy() && !merged.get("Content-Type").is_some_and(Value::truthy) {
        object::set(&mut merged, "Content-Type".into(), Value::Str("application/json".into()));
    }

    enforce_range(&timeout)?;
    let body = (body.truthy() && !latch_value::strict_eq(&method, &Value::Str("GET".into()))).then(|| match body {
        Value::Str(s) => s.clone(),
        other => json::stringify(other).unwrap_or_default(),
    });
    Ok(Request { url, method, headers: Value::object(merged), body, timeout })
}

/// `executeTemplate(templateId, params, overrides)`: the template's request, or what it throws.
pub fn execute_template(
    config: &Value,
    connected: bool,
    template_id: &Value,
    params: &Value,
    overrides: &Value,
) -> Result<Request, String> {
    let params = if matches!(params, Value::Undefined) { Value::object(Map::new()) } else { params.clone() };
    let templates = match object::get(config, "templates").into_owned() {
        v if v.is_nullish() => Vec::new(),
        Value::Array(items) => items.iter().cloned().collect(),
        _ => return Err("this.getTemplates(...).find is not a function".into()),
    };
    let mut found = None;
    for t in &templates {
        if t.is_nullish() {
            let what = if matches!(t, Value::Null) { "null" } else { "undefined" };
            return Err(format!("Cannot read properties of {what} (reading 'id')"));
        }
        if latch_value::strict_eq(&object::get(t, "id"), template_id) {
            found = Some(t);
            break;
        }
    }
    let Some(template) = found else {
        return Err(format!("Template not found: {}", to_js_string(template_id)));
    };

    let defaults = defaults(template, &params)?;
    let path = resolve(&object::get(template, "path"), &params, &defaults)?;
    let mut headers = Map::new();
    let template_headers = object::get(template, "headers");
    if template_headers.truthy() {
        for (k, v) in own_entries(&template_headers) {
            let resolved = resolve(&v, &params, &defaults)?;
            object::set(&mut headers, k, Value::Str(resolved));
        }
    }
    let override_headers = object::get(overrides, "headers");
    if override_headers.truthy() {
        for (k, v) in own_entries(&override_headers) {
            object::set(&mut headers, k, v);
        }
    }
    let mut body = object::get(overrides, "body").into_owned();
    let body_template = object::get(template, "bodyTemplate");
    if matches!(body, Value::Undefined) && body_template.truthy() {
        let text = resolve(&body_template, &params, &defaults)?;
        body = json::parse(&text).unwrap_or(Value::Str(text));
    }
    request(config, connected, &object::get(template, "method"), &Value::Str(path), &Value::object(headers), &body)
}

/// What `request` resolves with, or the message it rejects with, once the request ended.
pub fn reply(fetched: Fetched) -> Result<Value, String> {
    match fetched {
        Fetched::Response { status, content_type, body } => {
            let text = latch_core::net::body_text(&body);
            if !(200.0..=299.0).contains(&status) {
                return Err(format!("HTTP {}: {text}", to_js_string(&Value::Num(status))));
            }
            if content_type.contains("application/json") { json::parse(&text) } else { Ok(Value::Str(text)) }
        }
        Fetched::Failed(message) => Err(message),
        // AbortSignal.timeout's reason, as Chrome words it.
        Fetched::TimedOut => Err("signal timed out".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &str) -> Value {
        Value::Str(v.into())
    }

    #[test]
    fn placeholders_are_words_in_double_braces() {
        let resolve = |t: &Value, p: &Value| resolve(t, p, &Defaults::new());
        let params = json::parse(r#"{"a":1,"b":"x","o":{"k":[1]},"n":null}"#).unwrap();
        assert_eq!(
            resolve(&s("/{{a}}/{{b}}?q={{o}}&n={{n}}&m={{missing}}"), &params).unwrap(),
            r#"/1/x?q={"k":[1]}&n=&m="#
        );
        assert_eq!(resolve(&s("{{{a}}} {{ a }} {{}} {{a-b}} {{"), &params).unwrap(), "{1} {{ a }} {{}} {{a-b}} {{");
        assert_eq!(resolve(&s("{a}} x{a}} {{a}"), &params).unwrap(), "{a}} x{a}} {{a}");
        assert_eq!(resolve(&s("ends with {"), &params).unwrap(), "ends with {");
        assert_eq!(resolve(&s("{{toString}}"), &params).unwrap(), "function toString() { [native code] }");
        assert_eq!(resolve(&s("{{length}}{{1}}"), &s("abc")).unwrap(), "3b");
        assert_eq!(resolve(&Value::Num(1.0), &params).unwrap_err(), "template.replace is not a function");
    }

    #[test]
    fn timeouts_are_an_unsigned_long_long_as_abort_signal_takes_them() {
        for ok in
            [Value::Num(0.0), Value::Num(5000.0), Value::Num(-0.5), s("2500"), Value::Num(9_007_199_254_740_991.0)]
        {
            assert_eq!(enforce_range(&ok), Ok(()), "{ok:?}");
        }
        for bad in [Value::Num(-1.0), s("abc"), Value::Num(f64::INFINITY), Value::Num(9_007_199_254_740_992.0)] {
            assert!(enforce_range(&bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn absolute_paths_ignore_case_and_need_the_slashes() {
        assert!(is_absolute("HTTPS://x") && is_absolute("http://"));
        assert!(!is_absolute("https:/x") && !is_absolute("/https://x") && !is_absolute("ftp://x"));
    }
}
