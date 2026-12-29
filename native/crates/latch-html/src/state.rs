//! What the state pseudo-classes match in a page `DOMParser` made, where nothing has been typed,
//! clicked or scripted: the HTML standard's rules, and Chrome's where it differs (each checked in
//! `native/defs/html-select.json`). Buttons are `:optional`, as in Chrome; a `select` picks its
//! default option as the standard says; a control's form comes from [`Dom::form_owner`].

use html5ever::ns;
use unicode_bidi::{BidiClass, bidi_class};

use crate::dom::{DOCUMENT, Dom, Id};

/// An input's type, as its `type` attribute reads (ASCII case-insensitively; missing or unknown is
/// text).
pub fn input_type(dom: &Dom, id: Id) -> &'static str {
    const TYPES: [&str; 22] = [
        "hidden",
        "text",
        "search",
        "tel",
        "url",
        "email",
        "password",
        "date",
        "month",
        "week",
        "time",
        "datetime-local",
        "number",
        "range",
        "color",
        "checkbox",
        "radio",
        "file",
        "submit",
        "image",
        "reset",
        "button",
    ];
    let t = dom.attr(id, "type").unwrap_or("");
    TYPES.iter().find(|k| k.eq_ignore_ascii_case(t)).copied().unwrap_or("text")
}

fn is_input(dom: &Dom, id: Id, types: &[&str]) -> bool {
    dom.is_html(id, "input") && types.contains(&input_type(dom, id))
}

fn has(dom: &Dom, id: Id, attr: &str) -> bool {
    dom.attr(id, attr).is_some()
}

/// `a` and `area` with an `href`, and SVG's `a` with either `href`.
pub fn link(dom: &Dom, id: Id) -> bool {
    let Some(e) = dom.element(id) else { return false };
    if e.name.ns == ns!(html) {
        return matches!(&*e.name.local, "a" | "area") && has(dom, id, "href");
    }
    e.name.ns == ns!(svg)
        && &*e.name.local == "a"
        && e.attrs.iter().any(|a| &*a.name.local == "href" && (a.name.ns == ns!() || a.name.ns == ns!(xlink)))
}

/// A radio button's group: its form and name, or none when it has no name.
fn radio_group(dom: &Dom, id: Id) -> Option<(Option<Id>, &str)> {
    let name = dom.attr(id, "name").filter(|n| !n.is_empty())?;
    Some((dom.form_owner(id), name))
}

/// The radio buttons in `id`'s group, itself included, in tree order.
fn radios_with(dom: &Dom, id: Id) -> Vec<Id> {
    match radio_group(dom, id) {
        None => vec![id],
        Some(group) => dom
            .elements()
            .iter()
            .copied()
            .filter(|&r| is_input(dom, r, &["radio"]) && radio_group(dom, r) == Some(group))
            .collect(),
    }
}

/// `:checked`: a checked checkbox, the last radio checked in its group, a selected option.
pub fn checked(dom: &Dom, id: Id) -> bool {
    if is_input(dom, id, &["checkbox"]) {
        return has(dom, id, "checked");
    }
    if is_input(dom, id, &["radio"]) {
        return has(dom, id, "checked")
            && radios_with(dom, id).into_iter().rfind(|&r| has(dom, r, "checked")) == Some(id);
    }
    dom.is_html(id, "option") && option_selected(dom, id)
}

/// The `select` an option belongs to: its parent, or its `optgroup` parent's.
fn option_select(dom: &Dom, id: Id) -> Option<Id> {
    let p = dom.parent_element(id)?;
    if dom.is_html(p, "select") {
        return Some(p);
    }
    let g = dom.parent_element(p).filter(|_| dom.is_html(p, "optgroup"))?;
    dom.is_html(g, "select").then_some(g)
}

/// A select's list of options: its option children and its optgroups' option children.
fn select_options(dom: &Dom, select: Id) -> Vec<Id> {
    let mut out = Vec::new();
    for c in dom.element_children(select) {
        if dom.is_html(c, "option") {
            out.push(c);
        } else if dom.is_html(c, "optgroup") {
            out.extend(dom.element_children(c).filter(|&o| dom.is_html(o, "option")));
        }
    }
    out
}

/// The rules for parsing non-negative integers.
fn non_negative_integer(s: &str) -> Option<u64> {
    let s = s.trim_start_matches(['\t', '\n', '\x0C', '\r', ' ']);
    let s = s.strip_prefix('+').unwrap_or(s);
    let digits = s.bytes().take_while(u8::is_ascii_digit).count();
    if digits == 0 {
        return None;
    }
    Some(s[..digits].bytes().fold(0u64, |n, d| n.saturating_mul(10).saturating_add(u64::from(d - b'0'))))
}

fn option_disabled(dom: &Dom, id: Id) -> bool {
    has(dom, id, "disabled")
        || dom.parent_element(id).is_some_and(|p| dom.is_html(p, "optgroup") && has(dom, p, "disabled"))
}

/// An option's selectedness after parsing: its `selected` attribute, settled by its select (the
/// last selected wins in a single select; with none, a select showing one row selects its first
/// option that isn't disabled).
fn option_selected(dom: &Dom, id: Id) -> bool {
    let Some(select) = option_select(dom, id) else { return has(dom, id, "selected") };
    if has(dom, select, "multiple") {
        return has(dom, id, "selected");
    }
    let options = select_options(dom, select);
    if let Some(&last) = options.iter().rfind(|&&o| has(dom, o, "selected")) {
        return last == id;
    }
    let size = dom.attr(select, "size").and_then(non_negative_integer).filter(|&n| n > 0).unwrap_or(1);
    size == 1 && options.into_iter().find(|&o| !option_disabled(dom, o)) == Some(id)
}

fn is_submit_button(dom: &Dom, id: Id) -> bool {
    if dom.is_html(id, "button") {
        let t = dom.attr(id, "type").unwrap_or("");
        return !t.eq_ignore_ascii_case("reset") && !t.eq_ignore_ascii_case("button");
    }
    is_input(dom, id, &["submit", "image"])
}

/// `:default`: checkboxes and radios checked by markup, options selected by it, and each form's
/// first submit button.
pub fn default(dom: &Dom, id: Id) -> bool {
    if is_input(dom, id, &["checkbox", "radio"]) {
        return has(dom, id, "checked");
    }
    if dom.is_html(id, "option") {
        return has(dom, id, "selected");
    }
    if !is_submit_button(dom, id) {
        return false;
    }
    let Some(form) = dom.form_owner(id) else { return false };
    dom.elements().iter().copied().find(|&b| is_submit_button(dom, b) && dom.form_owner(b) == Some(form)) == Some(id)
}

/// `:indeterminate`: a radio whose group has none checked, a progress with no value.
pub fn indeterminate(dom: &Dom, id: Id) -> bool {
    if is_input(dom, id, &["radio"]) {
        return !radios_with(dom, id).into_iter().any(|r| has(dom, r, "checked"));
    }
    dom.is_html(id, "progress") && !has(dom, id, "value")
}

/// Whether `id` sits in a disabled fieldset, outside that fieldset's first legend.
fn in_disabled_fieldset(dom: &Dom, id: Id) -> bool {
    let mut child = id;
    while let Some(p) = dom.parent_element(child) {
        if dom.is_html(p, "fieldset") && has(dom, p, "disabled") {
            let first_legend = dom.element_children(p).find(|&c| dom.is_html(c, "legend"));
            if first_legend != Some(child) {
                return true;
            }
        }
        child = p;
    }
    false
}

/// For `:disabled` and `:enabled`: whether a form element is disabled, or `None` for the
/// elements neither applies to.
pub fn disabled(dom: &Dom, id: Id) -> Option<bool> {
    if dom.is_html_any(id, &["button", "input", "select", "textarea", "fieldset"]) {
        Some(has(dom, id, "disabled") || in_disabled_fieldset(dom, id))
    } else if dom.is_html(id, "optgroup") {
        Some(has(dom, id, "disabled"))
    } else if dom.is_html(id, "option") {
        Some(option_disabled(dom, id))
    } else {
        None
    }
}

/// For `:required` and `:optional`: whether a control is required, or `None` for the elements
/// neither applies to.
pub fn required(dom: &Dom, id: Id) -> Option<bool> {
    const TAKE_REQUIRED: [&str; 15] = [
        "text",
        "search",
        "url",
        "tel",
        "email",
        "password",
        "date",
        "month",
        "week",
        "time",
        "datetime-local",
        "number",
        "checkbox",
        "radio",
        "file",
    ];
    if dom.is_html(id, "input") {
        Some(has(dom, id, "required") && TAKE_REQUIRED.contains(&input_type(dom, id)))
    } else if dom.is_html_any(id, &["select", "textarea"]) {
        Some(has(dom, id, "required"))
    } else if dom.is_html(id, "button") {
        Some(false)
    } else {
        None
    }
}

/// The input types that take `readonly`.
const TAKE_READONLY: [&str; 12] =
    ["text", "search", "url", "tel", "email", "password", "date", "month", "week", "time", "datetime-local", "number"];

/// `:read-write`: text fields that are neither read-only nor disabled, and editable content. Only
/// HTML elements are either `:read-write` or `:read-only` in Chrome.
pub fn read_write(dom: &Dom, id: Id) -> bool {
    if !dom.is_html_element(id) {
        return false;
    }
    let mutable = || !has(dom, id, "readonly") && disabled(dom, id) != Some(true);
    if dom.is_html(id, "input") {
        return TAKE_READONLY.contains(&input_type(dom, id)) && mutable();
    }
    if dom.is_html(id, "textarea") {
        return mutable();
    }
    for e in dom.ancestors_or_self(id) {
        let html = dom.is_html_element(e);
        let Some(v) = dom.attr(e, "contenteditable").filter(|_| html) else { continue };
        match v.to_ascii_lowercase().as_str() {
            "" | "true" | "plaintext-only" => return true,
            "false" => return false,
            _ => {}
        }
    }
    false
}

/// `:placeholder-shown`: a text field with a placeholder and no value.
pub fn placeholder_shown(dom: &Dom, id: Id) -> bool {
    if !has(dom, id, "placeholder") {
        return false;
    }
    if dom.is_html(id, "textarea") {
        return dom.children(id).all(|c| dom.text_content_of_text(c).is_none_or(str::is_empty));
    }
    if !is_input(dom, id, &["text", "search", "url", "tel", "email", "password", "number"]) {
        return false;
    }
    let raw = dom.attr(id, "value").unwrap_or("");
    let value: String = raw.chars().filter(|c| !matches!(c, '\n' | '\r')).collect();
    match input_type(dom, id) {
        "url" | "email" => value.trim_matches(['\t', '\n', '\x0C', '\r', ' ']).is_empty(),
        "number" => !valid_float(&value),
        _ => value.is_empty(),
    }
}

/// A valid floating-point number, as HTML writes them.
fn valid_float(s: &str) -> bool {
    let s = s.strip_prefix('-').unwrap_or(s);
    let (mantissa, exponent) = match s.find(['e', 'E']) {
        Some(i) => (&s[..i], Some(&s[i + 1..])),
        None => (s, None),
    };
    let digits = |d: &str| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit());
    let mantissa_ok = match mantissa.split_once('.') {
        Some((int, frac)) => (int.is_empty() || digits(int)) && digits(frac),
        None => digits(mantissa),
    };
    mantissa_ok && exponent.is_none_or(|e| digits(e.strip_prefix('+').or_else(|| e.strip_prefix('-')).unwrap_or(e)))
}

/// `:defined`: every element but those that would be custom: an HTML element with a custom
/// element's name or an `is` attribute (no definitions exist in a parsed page).
pub fn defined(dom: &Dom, id: Id) -> bool {
    let Some(e) = dom.element(id) else { return false };
    e.name.ns != ns!(html) || (!has(dom, id, "is") && !valid_custom_element_name(&e.name.local))
}

/// The HTML standard's valid custom element name.
fn valid_custom_element_name(name: &str) -> bool {
    const RESERVED: [&str; 8] = [
        "annotation-xml",
        "color-profile",
        "font-face",
        "font-face-src",
        "font-face-uri",
        "font-face-format",
        "font-face-name",
        "missing-glyph",
    ];
    let pcen = |c: char| {
        matches!(c, '-' | '.' | '0'..='9' | '_' | 'a'..='z' | '\u{B7}' | '\u{C0}'..='\u{D6}' | '\u{D8}'..='\u{F6}'
            | '\u{F8}'..='\u{37D}' | '\u{37F}'..='\u{1FFF}' | '\u{200C}'..='\u{200D}' | '\u{203F}'..='\u{2040}'
            | '\u{2070}'..='\u{218F}' | '\u{2C00}'..='\u{2FEF}' | '\u{3001}'..='\u{D7FF}' | '\u{F900}'..='\u{FDCF}'
            | '\u{FDF0}'..='\u{FFFD}' | '\u{10000}'..='\u{EFFFF}')
    };
    name.starts_with(|c: char| c.is_ascii_lowercase())
        && name.contains('-')
        && name.chars().all(pcen)
        && !RESERVED.contains(&name)
}

/// `:open`: details and dialogs with `open` (pickers are never open in a parsed page).
pub fn open(dom: &Dom, id: Id) -> bool {
    dom.is_html_any(id, &["details", "dialog"]) && has(dom, id, "open")
}

/// An element's language: its own or nearest ancestor's `xml:lang` or `lang`, else the page's
/// `<meta http-equiv="content-language">`.
pub fn language(dom: &Dom, id: Id) -> &str {
    for e in dom.ancestors_or_self(id) {
        let el = dom.element(e).expect("an element");
        if let Some(a) = el.attrs.iter().find(|a| a.name.ns == ns!(xml) && &*a.name.local == "lang") {
            return &a.value;
        }
        if let Some(v) = dom.attr(e, "lang") {
            return v;
        }
    }
    dom.content_language.get_or_init(|| content_language(dom))
}

/// `:lang(range)`: the language is the range, or starts with it and a `-`, ASCII
/// case-insensitively (Chrome's prefix matching, not extended filtering).
pub fn lang_matches(language: &str, range: &str) -> bool {
    let (l, r) = (language.as_bytes(), range.as_bytes());
    !l.is_empty()
        && l.len() >= r.len()
        && l[..r.len()].eq_ignore_ascii_case(r)
        && (l.len() == r.len() || l[r.len()] == b'-')
}

/// The pragma-set default language: the last `<meta http-equiv="content-language">` whose content
/// is one language.
fn content_language(dom: &Dom) -> String {
    let mut out = String::new();
    for &e in dom.elements() {
        if !dom.is_html(e, "meta")
            || !dom.attr(e, "http-equiv").is_some_and(|v| v.eq_ignore_ascii_case("content-language"))
        {
            continue;
        }
        let Some(content) = dom.attr(e, "content").filter(|c| !c.contains(',')) else { continue };
        let ws = ['\t', '\n', '\x0C', '\r', ' '];
        let lang = content.trim_start_matches(ws).split(ws).next().unwrap_or("");
        if !lang.is_empty() {
            lang.clone_into(&mut out);
        }
    }
    out
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Dir {
    Ltr,
    Rtl,
}

/// An element's directionality.
pub fn direction(dom: &Dom, id: Id) -> Dir {
    let parent = || dom.parent_element(id).map_or(Dir::Ltr, |p| direction(dom, p));
    let html = dom.is_html_element(id);
    if !html {
        return parent();
    }
    let dir = dom.attr(id, "dir").unwrap_or("");
    if dir.eq_ignore_ascii_case("ltr") {
        Dir::Ltr
    } else if dir.eq_ignore_ascii_case("rtl") {
        Dir::Rtl
    } else if dir.eq_ignore_ascii_case("auto") || dom.is_html(id, "bdi") {
        auto_direction(dom, id).unwrap_or_else(parent)
    } else if is_input(dom, id, &["tel"]) {
        Dir::Ltr
    } else {
        parent()
    }
}

/// `dir=auto`: the first strong character's direction, in a text field's value or in the
/// element's text (leaving out what sets its own direction, and script, style and textarea).
fn auto_direction(dom: &Dom, id: Id) -> Option<Dir> {
    if dom.is_html(id, "textarea") {
        return Some(strong(&dom.text_content(id)).unwrap_or(Dir::Ltr));
    }
    if is_input(dom, id, &["text", "search", "tel", "url", "email"]) {
        return Some(strong(dom.attr(id, "value").unwrap_or("")).unwrap_or(Dir::Ltr));
    }
    first_strong_under(dom, id)
}

fn first_strong_under(dom: &Dom, id: Id) -> Option<Dir> {
    for c in dom.children(id) {
        if let Some(t) = dom.text_content_of_text(c) {
            if let Some(d) = strong(t) {
                return Some(d);
            }
            continue;
        }
        let Some(e) = dom.element(c) else { continue };
        let skip = (e.name.ns == ns!(html)
            && (matches!(&*e.name.local, "bdi" | "script" | "style" | "textarea")
                || dom
                    .attr(c, "dir")
                    .is_some_and(|d| ["ltr", "rtl", "auto"].iter().any(|k| k.eq_ignore_ascii_case(d)))))
            || e.name.ns == ns!(svg) && &*e.name.local == "script";
        if !skip && let Some(d) = first_strong_under(dom, c) {
            return Some(d);
        }
    }
    None
}

fn strong(text: &str) -> Option<Dir> {
    text.chars().find_map(|c| match bidi_class(c) {
        BidiClass::L => Some(Dir::Ltr),
        BidiClass::R | BidiClass::AL => Some(Dir::Rtl),
        _ => None,
    })
}

/// Whether `id` is the document's root element.
pub fn root(dom: &Dom, id: Id) -> bool {
    dom.nodes[id].parent == Some(DOCUMENT)
}
