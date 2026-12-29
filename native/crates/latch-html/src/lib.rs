//! HTML Select (`registry/data/html-select`): text or an attribute out of a web page, by CSS
//! selector. The app reads the page with Chrome's `DOMParser` and matches with its
//! `querySelectorAll`; natively the page is read by html5ever ([`dom`]), the HTML standard's
//! parser as Chrome follows it, and matched by Servo's `selectors` ([`select`], with what the state
//! pseudo-classes match in [`state`]).
//!
//! The truth is Chrome's, not happy-dom's: `native/defs/html-select.json` holds what Chrome
//! returned for the cases in `tests/chrome/htmlSelectCases.ts` (recorded by
//! `tests/chrome/htmlSelect.ts`), and `tests/chrome.rs` checks every one. What differs, and why,
//! is listed there. In a page the browser reads and matches it ([`latch_core::host::ScriptHost`]).

#[cfg(not(target_arch = "wasm32"))]
pub mod dom;
#[cfg(not(target_arch = "wasm32"))]
pub mod select;
#[cfg(not(target_arch = "wasm32"))]
pub mod state;

use latch_core::registry::Ported;
use latch_core::{Ctx, Node, NodeError, Outputs, outputs};
use latch_value::Value;
#[cfg(not(target_arch = "wasm32"))]
use latch_value::number::js_trim;

/// `selectHtml(html, selector, attribute)` (`services/data/formats.ts`): each match's trimmed
/// `textContent`, or its `getAttribute(attribute)` (`''` when missing); for an invalid selector,
/// the error `selectHtml` gives.
#[cfg(not(target_arch = "wasm32"))]
pub fn select_html(html: &str, selector: &str, attribute: &str) -> Result<Vec<String>, String> {
    if js_trim(selector).is_empty() {
        return Ok(Vec::new());
    }
    let list = select::parse(selector)?;
    let page = dom::parse(html);
    let attribute = js_trim(attribute);
    let value = |id| match attribute {
        "" => js_trim(&page.text_content(id)).to_owned(),
        name => page.get_attribute(id, name).unwrap_or("").to_owned(),
    };
    Ok(select::select(&page, &list).into_iter().map(value).collect())
}

#[cfg(not(target_arch = "wasm32"))]
fn select_in(_ctx: &mut Ctx<'_>, html: &str, selector: &str, attribute: &str) -> Result<Vec<String>, String> {
    select_html(html, selector, attribute)
}

#[cfg(target_arch = "wasm32")]
fn select_in(ctx: &mut Ctx<'_>, html: &str, selector: &str, attribute: &str) -> Result<Vec<String>, String> {
    let scripts = ctx.net().and_then(|n| n.script_host()).ok_or(latch_core::host::NO_SCRIPTS)?;
    scripts.select_html(html, selector, attribute)
}

/// `html-select`: the last selection, redone only when the page, selector or attribute changes.
#[derive(Default)]
pub struct HtmlSelect {
    last: Option<([String; 3], Value, Value)>,
}

impl Node for HtmlSelect {
    fn run(&mut self, ctx: &mut Ctx<'_>) -> Result<Outputs, NodeError> {
        let html = ctx.str("html", "");
        let keys = [html, ctx.str("selector", "h1"), ctx.str("attribute", "")];
        let (all, error) = match &self.last {
            _ if keys[0].is_empty() => (Value::array(Vec::new()), Value::from("")),
            Some((k, all, error)) if *k == keys => (all.clone(), error.clone()),
            _ => {
                let (all, error) = match select_in(ctx, &keys[0], &keys[1], &keys[2]) {
                    Ok(v) => (Value::array(v.into_iter().map(Value::from).collect()), Value::from("")),
                    Err(e) => (Value::array(Vec::new()), Value::from(e)),
                };
                self.last = Some((keys, all.clone(), error.clone()));
                (all, error)
            }
        };
        let (first, count) = match &all {
            Value::Array(a) => (a.first().cloned().unwrap_or_else(|| Value::from("")), a.len()),
            _ => (Value::from(""), 0),
        };
        Ok(outputs([("first", first), ("all", all), ("count", Value::Num(count as f64)), ("error", error)]))
    }
}

pub const NODES: &[Ported] = &[Ported::new::<HtmlSelect>("html-select")];

/// Every ported node of this crate.
pub fn ported() -> impl Iterator<Item = &'static Ported> {
    NODES.iter()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_and_attributes_come_out_in_tree_order() {
        let html = r#"<ul><li><a href="/1">A</a></li><li><a href="/2"> B </a></li></ul>"#;
        assert_eq!(select_html(html, "li a", ""), Ok(vec!["A".to_owned(), "B".to_owned()]));
        assert_eq!(select_html(html, "a, li", "href"), Ok(vec!["".into(), "/1".into(), "".into(), "/2".into()]));
        assert_eq!(select_html(html, "  ", ""), Ok(vec![]));
        assert_eq!(select_html(html, "a[", ""), Err("'a[' isn't a valid CSS selector".into()));
    }

    #[test]
    fn unported_validation_pseudo_classes_say_so() {
        assert_eq!(
            select_html("<input required>", "input:is(:invalid)", ""),
            Err("':invalid' can't be matched outside the browser".into())
        );
    }
}
