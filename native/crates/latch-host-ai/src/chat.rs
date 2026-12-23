//! A tokenizer's chat template (`apply_chat_template(messages, { tokenize: false, … })`): the
//! Jinja in `tokenizer_config.json`, rendered as @huggingface/jinja renders it (blocks trimmed and
//! left-stripped, Python's string methods, `raise_exception`, `strftime_now`) with the messages,
//! `add_generation_prompt` and the special tokens.

use minijinja::{Environment, Error, ErrorKind, Value as Jinja};
use serde_json::Value as Json;

/// `get_chat_template()`: the one template, or the `default` of several.
fn template(config: &Json) -> Result<String, String> {
    match &config["chat_template"] {
        Json::String(s) => Ok(s.clone()),
        Json::Array(list) => list
            .iter()
            .find(|t| t["name"] == "default")
            .and_then(|t| t["template"].as_str())
            .map(str::to_owned)
            .ok_or_else(|| "This model has multiple chat templates with no default specified!".into()),
        _ => Err("Cannot use apply_chat_template() because tokenizer.chat_template is not set".into()),
    }
}

/// `getTokenFromConfig(config, key)`: a token's text, written plainly or as an `AddedToken`.
fn token(config: &Json, key: &str) -> Option<String> {
    match &config[key] {
        Json::String(s) if !s.is_empty() => Some(s.clone()),
        Json::Object(o) if o.get("__type").and_then(Json::as_str) == Some("AddedToken") => {
            o.get("content").and_then(Json::as_str).map(str::to_owned)
        }
        _ => None,
    }
}

pub fn render(config: &Json, messages: &Json, add_generation_prompt: bool) -> Result<String, String> {
    let source = template(config)?;
    let mut env = Environment::new();
    env.set_trim_blocks(true);
    env.set_lstrip_blocks(true);
    env.set_unknown_method_callback(minijinja_contrib::pycompat::unknown_method_callback);
    env.add_function("raise_exception", |message: String| -> Result<Jinja, Error> {
        Err(Error::new(ErrorKind::InvalidOperation, message))
    });
    env.add_function("strftime_now", |format: String| -> String { strftime_now(&format) });
    env.add_template("chat", &source).map_err(|e| format!("The chat template doesn't parse: {e}"))?;
    let mut ctx = serde_json::Map::new();
    ctx.insert("messages".into(), messages.clone());
    ctx.insert("add_generation_prompt".into(), Json::Bool(add_generation_prompt));
    ctx.insert("tools".into(), Json::Null);
    ctx.insert("documents".into(), Json::Null);
    for key in ["bos_token", "eos_token", "unk_token", "sep_token", "pad_token", "cls_token", "mask_token"] {
        if let Some(t) = token(config, key) {
            ctx.insert(key.into(), Json::String(t));
        }
    }
    let tmpl = env.get_template("chat").map_err(|e| e.to_string())?;
    tmpl.render(Jinja::from_serialize(&ctx)).map_err(|e| format!("The chat template failed: {e}"))
}

/// `strftime_now(format)` for the formats chat templates use (a date: `%d %b %Y`, `%Y-%m-%d`…),
/// in UTC.
fn strftime_now(format: &str) -> String {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64);
    let days = secs.div_euclid(86_400);
    // Howard Hinnant's civil-from-days.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const FULL: [&str; 12] = [
        "January",
        "February",
        "March",
        "April",
        "May",
        "June",
        "July",
        "August",
        "September",
        "October",
        "November",
        "December",
    ];
    let m = (month - 1) as usize;
    let mut out = String::new();
    let mut chars = format.chars();
    while let Some(c) = chars.next() {
        if c != '%' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some('d') => out.push_str(&format!("{day:02}")),
            Some('m') => out.push_str(&format!("{month:02}")),
            Some('Y') => out.push_str(&year.to_string()),
            Some('b') => out.push_str(MONTHS[m]),
            Some('B') => out.push_str(FULL[m]),
            Some('%') => out.push('%'),
            Some(other) => {
                out.push('%');
                out.push(other);
            }
            None => out.push('%'),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_zephyr_template_renders_as_the_browser_s() {
        // TinyLlama-1.1B-Chat-v1.0's template.
        let config = serde_json::json!({
            "chat_template": "{% for message in messages %}\n{% if message['role'] == 'user' %}\n{{ '<|user|>\\n' + message['content'] + eos_token }}\n{% elif message['role'] == 'system' %}\n{{ '<|system|>\\n' + message['content'] + eos_token }}\n{% elif message['role'] == 'assistant' %}\n{{ '<|assistant|>\\n'  + message['content'] + eos_token }}\n{% endif %}\n{% if loop.last and add_generation_prompt %}\n{{ '<|assistant|>' }}\n{% endif %}\n{% endfor %}",
            "eos_token": "</s>",
        });
        let messages = serde_json::json!([{ "role": "user", "content": "Hi" }]);
        assert_eq!(render(&config, &messages, true).unwrap(), "<|user|>\nHi</s>\n<|assistant|>\n");
    }

    #[test]
    fn python_methods_and_raise_exception_work() {
        let config = serde_json::json!({
            "chat_template": "{% if messages[0]['role'] != 'user' %}{{ raise_exception('user first') }}{% endif %}{{ messages[0]['content'].strip() }}",
        });
        assert_eq!(render(&config, &serde_json::json!([{ "role": "user", "content": "  x " }]), false).unwrap(), "x");
        let e = render(&config, &serde_json::json!([{ "role": "system", "content": "" }]), false).unwrap_err();
        assert!(e.contains("user first"), "{e}");
        assert_eq!(strftime_now("100%%").len(), 4);
    }
}
