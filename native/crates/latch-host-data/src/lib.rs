//! What a native player keeps between runs, where the app has its browser's databases: Store's
//! values ([`values()`]) and what characters remember ([`Memories`]).
//!
//! ```text
//! <folder>/
//!   store.json                 values every flow shares
//!   flows/<flow>/store.json    a flow's own
//!   flows/<flow>/memories/     its characters' memories, one file each
//! ```
//!
//! A flow's folder is all there is of it, so deleting the flow deletes that. Without a folder,
//! everything lasts as long as the player.

mod memories;
mod memory;
mod table;
mod values;

pub use memories::Memories;
pub use values::values;

use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

/// The folder of a show that names none, by its flow: `latch-shows/<flow>` where this system keeps
/// what programs keep, or in `LATCH_DATA`. It's the flow's and not the program's, so a new export of
/// a flow goes on where the last one was; and it's the flow's alone, so a flow someone sends you finds
/// nothing of yours.
pub fn folder_for(flow: &str) -> Option<PathBuf> {
    Some(shows_folder()?.join(folder_name(flow)))
}

/// Where shows keep what they do: `LATCH_DATA`, else `latch-shows` in this system's place for it.
pub fn shows_folder() -> Option<PathBuf> {
    let var = |name: &str| std::env::var_os(name).filter(|v| !v.is_empty()).map(PathBuf::from);
    var("LATCH_DATA").or_else(|| {
        Some(if cfg!(target_os = "macos") {
            var("HOME")?.join("Library/Application Support/latch-shows")
        } else if cfg!(windows) {
            var("APPDATA")?.join("latch-shows")
        } else {
            var("XDG_DATA_HOME").or_else(|| Some(var("HOME")?.join(".local/share")))?.join("latch-shows")
        })
    })
}

/// What `flow` keeps, under `folder`.
fn of_flow(folder: &Path, flow: &str) -> PathBuf {
    folder.join("flows").join(folder_name(flow))
}

/// `flow`'s folder's name. An id of the app's own making is one as it is: the desktop app deletes the
/// folder with the flow (`src/main/player.ts`).
fn folder_name(flow: &str) -> String {
    let plain =
        (16..=64).contains(&flow.len()) && flow.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if plain { flow.to_owned() } else { format!("x-{}", digest(flow)) }
}

/// A name for `text` any system takes, no two the same.
fn digest(text: &str) -> String {
    Sha256::digest(text).iter().take(12).map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_flow_s_folder_never_leaves_the_others() {
        let at = |flow: &str| of_flow(Path::new("/data"), flow);
        assert_eq!(at("V1StGXR8_Z5jdHi6B-myT"), Path::new("/data/flows/V1StGXR8_Z5jdHi6B-myT"));
        for odd in ["../../../../etc/passwd", "a", "CON", "", "flow with spaces, and more"] {
            let folder = at(odd);
            assert_eq!(folder.parent(), Some(Path::new("/data/flows")), "{odd}");
            assert!(folder.file_name().unwrap().to_string_lossy().starts_with("x-"), "{odd}");
        }
        assert_ne!(at("a"), at("A"));
    }
}
