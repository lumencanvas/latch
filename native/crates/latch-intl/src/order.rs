//! Text in a locale's order, as `Intl.Collator` compares it.

use latch_core::host::Collation;
use latch_core::net::Net;

/// `texts` sorted (stably) as `by` compares them in `locale`: their indices.
#[cfg(not(target_arch = "wasm32"))]
#[must_use]
pub fn order(_net: Option<&mut dyn Net>, locale: &str, by: Collation, descending: bool, texts: &[&str]) -> Vec<usize> {
    let mut at: Vec<usize> = (0..texts.len()).collect();
    if let Ok(locale) = crate::resolve("", locale) {
        let collator = match by {
            Collation::Plain => crate::collate::Collator::new(&locale, false),
            Collation::Natural => crate::collate::Collator::new(&locale, true),
            Collation::Numeric => crate::collate::Collator::numeric(&locale),
        };
        at.sort_by(|&a, &b| {
            let order = collator.compare(texts[a], texts[b]);
            if descending { order.reverse() } else { order }
        });
    }
    at
}

/// `texts` sorted (stably) as `by` compares them in the page's locale: their indices.
#[cfg(target_arch = "wasm32")]
#[must_use]
pub fn order(net: Option<&mut dyn Net>, _locale: &str, by: Collation, descending: bool, texts: &[&str]) -> Vec<usize> {
    match net.and_then(|n| n.script_host()) {
        Some(s) => s.order(texts, by, descending),
        None => (0..texts.len()).collect(),
    }
}
