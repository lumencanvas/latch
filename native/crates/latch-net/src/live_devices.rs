//! A camera or microphone a flow asks for that isn't here: said once for each, since its node asks
//! again and again.

use std::collections::HashSet;
use std::sync::{Mutex, PoisonError};

#[derive(Default)]
pub(crate) struct Missing {
    said: Mutex<HashSet<String>>,
}

impl Missing {
    /// `what` (`camera`, `microphone`) `asked` for isn't among `here`; `instead` is what's used.
    pub fn say(&self, what: &str, asked: &str, here: &[&str], instead: Option<&str>) {
        if !self.said.lock().unwrap_or_else(PoisonError::into_inner).insert(asked.to_owned()) {
            return;
        }
        let which = if latch_core::net::is_browser_device(asked) {
            format!("the {what} picked in the browser")
        } else {
            format!("the {what} '{asked}'")
        };
        let here = here.iter().map(|n| format!("'{n}'")).collect::<Vec<_>>().join(", ");
        let instead = instead.map(|i| format!("; using {i}")).unwrap_or_default();
        eprintln!("latch: can't tell {which} among those here ({here}){instead}");
    }
}
